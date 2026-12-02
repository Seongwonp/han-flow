import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadTypeScriptModule } from './corpus_runtime.mjs'
import { summarizeViewerDocument } from './public_corpus.mjs'
import { measureEditingCoverage } from './editing_coverage.mjs'

// HWP → HWPX 변환 spike(docs/hwp_to_hwpx_spike.md).
// @rhwp/core의 exportHwpxWithReport 결과를 rhwp 재로드(쪽 수·쪽별 글자 분포)와 Han-Flow 열기로 재고,
// src/core/document/hwp_conversion.ts의 판정(evaluateHwpConversion)을 그대로 돌린다.
// 보고서에는 익명 id와 수치·사유 code·rhwp sidecar entry 이름만 남기고 문서 본문·파일 이름은 넣지 않는다.
//
// 사용: node scripts/corpus/hwp_to_hwpx_spike.mjs --out <dir> [--core <@rhwp/core 폴더>] [--keep-hwpx]
//         [--manifest <manifest.json> [--exclude-kind <kind>]] [--editing] [a.hwp ...]
// --manifest를 주면 manifest의 .hwp 문서를 manifest id로 잰다. 파일 인자는 D01, D02 ... id를 받는다.
// 변환본은 --keep-hwpx일 때만 <dir>/<id>.hwpx로 남긴다. 보고서는 <dir>/hwp_to_hwpx_spike.json.

const require = createRequire(import.meta.url)
const AdmZip = require('adm-zip')
const conversion = loadTypeScriptModule('src/core/document/hwp_conversion.ts')

// decodeHwpxMetrics와 같은 측정에 진단 code별 개수를 더한다(진단 message는 문서 유래 값이 들어갈 수 있어 버린다).
async function hanflowOpen(path) {
  const { HwpxSourcePackage } = loadTypeScriptModule('src/core/parser/source_package.ts')
  const { decodeViewerDocument } = loadTypeScriptModule('src/core/parser/viewer_decoder.ts')
  const { paginateViewerDocument } = loadTypeScriptModule('src/core/layout/pagination.ts')
  const document = await decodeViewerDocument(await HwpxSourcePackage.open(path))
  const diagnosticCodes = {}
  for (const diagnostic of document.diagnostics) diagnosticCodes[diagnostic.code] = (diagnosticCodes[diagnostic.code] ?? 0) + 1
  return { ...summarizeViewerDocument(document, paginateViewerDocument(document).length), diagnosticCodes }
}

function parseArgs(argv) {
  const options = { files: [], excludeKinds: [] }
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]
    if (argument === '--out') options.out = argv[++index]
    else if (argument === '--core') options.core = argv[++index]
    else if (argument === '--manifest') options.manifest = argv[++index]
    else if (argument === '--exclude-kind') options.excludeKinds.push(argv[++index])
    else if (argument === '--keep-hwpx') options.keepHwpx = true
    else if (argument === '--editing') options.editing = true
    else options.files.push(argument)
  }
  if (!options.out || (options.files.length === 0 && !options.manifest)) {
    throw new Error('사용: --out <dir> [--core <dir>] [--manifest <json> [--exclude-kind <kind>]] [a.hwp ...]')
  }
  return options
}

// Node에는 canvas가 없으므로 rhwp 조판용 글자 너비를 근사한다. 원본과 변환본에 같은 근사를 쓰므로
// 두 쪽 수의 비교에는 영향이 없지만 쪽 수 자체는 실제 한/글과 다를 수 있다.
export function installTextMeasure() {
  globalThis.measureTextWidth = (font, text) => {
    const size = Number(/([\d.]+)px/.exec(font)?.[1] ?? 16)
    let width = 0
    for (const character of text) width += /[\u0000-ÿ]/u.test(character) ? size * 0.55 : size
    return width
  }
}

export async function loadRhwp(coreDirectory) {
  const directory = coreDirectory
    ? resolve(coreDirectory)
    : dirname(require.resolve('@rhwp/core'))
  const rhwp = await import(pathToFileURL(join(directory, 'rhwp.js')).href)
  await rhwp.default({ module_or_path: await readFile(join(directory, 'rhwp_bg.wasm')) })
  const version = typeof rhwp.version === 'function'
    ? rhwp.version()
    : JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')).version
  return { rhwp, version }
}

const decodeEntities = (text) => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

// 쪽마다 SVG를 그려 공백 아닌 글자의 분포를 센다(본문은 메모리에서 비교만 하고 남기지 않는다).
export function pageCensus(document) {
  const pages = []
  for (let page = 0; page < document.pageCount(); page++) {
    let text = ''
    for (const match of document.renderPageSvg(page).matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) {
      text += decodeEntities(match[1].replace(/<[^>]+>/g, ''))
    }
    pages.push(conversion.characterCensus(text))
  }
  return pages
}

/** exportHwpxWithReport() 한 번: bytes와 contentLoss JSON을 돌려주고 export 객체를 해제한다. */
export function exportWithReport(document) {
  const exported = document.exportHwpxWithReport()
  try {
    const contentLoss = exported.contentLoss()
    const bytes = exported.takeBytes()
    return { bytes, contentLoss }
  } finally {
    exported.free?.()
  }
}

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

export function rhwpSidecarEntries(bytes) {
  return new AdmZip(Buffer.from(bytes)).getEntries()
    .map((entry) => entry.entryName)
    .filter((name) => name.startsWith('META-INF/rhwp-'))
    .sort()
}

const message = (error) => String(error instanceof Error ? error.message : error).slice(0, 160)

export async function measureConversion(rhwp, version, path, id, outDirectory, { keepHwpx = false, editing = false } = {}) {
  const result = { id }
  const documents = []
  const open = (bytes) => {
    const document = new rhwp.HwpDocument(bytes)
    documents.push(document)
    return document
  }
  const hwpxPath = join(outDirectory, `${id}.hwpx`)
  const measurement = {
    rhwpVersion: version,
    sourceBytes: 0,
    outputBytes: null,
    exportMs: null,
    exportOk: false,
    reloadOk: false,
    pagesBefore: 0,
    pagesAfter: null,
    characters: null,
    contentLoss: null,
    hanflow: null
  }
  try {
    const bytes = new Uint8Array(await readFile(path))
    measurement.sourceBytes = bytes.length
    const original = open(bytes)
    const before = pageCensus(original)
    measurement.pagesBefore = before.length

    let first
    const started = performance.now()
    try {
      first = exportWithReport(original)
    } catch (error) {
      result.exportError = message(error)
    }
    if (first) {
      measurement.exportMs = Math.round(performance.now() - started)
      measurement.exportOk = true
      measurement.outputBytes = first.bytes.length
      measurement.contentLoss = conversion.parseContentLoss(first.contentLoss)
      result.contentLossCodes = [...new Set((JSON.parse(first.contentLoss).losses ?? []).map((loss) => `${loss.code}/${loss.reason}`))].sort()
      const firstSha = sha256(first.bytes)
      try {
        const sameInstance = sha256(exportWithReport(original).bytes)
        const otherInstance = sha256(exportWithReport(open(bytes)).bytes)
        result.deterministic = { sameInstance: sameInstance === firstSha, twoInstances: otherInstance === firstSha }
      } catch (error) {
        result.deterministicError = message(error)
      }
      result.rhwpSidecars = rhwpSidecarEntries(first.bytes)

      try {
        const after = pageCensus(open(first.bytes))
        measurement.reloadOk = true
        measurement.pagesAfter = after.length
        measurement.characters = conversion.diffCharacterCensus(before, after)
      } catch (error) {
        result.rhwpReloadError = message(error)
      }

      await writeFile(hwpxPath, first.bytes)
      try {
        const metrics = await hanflowOpen(hwpxPath)
        measurement.hanflow = { ok: true, diagnostics: metrics.diagnostics, placeholderDiagnostics: Object.entries(metrics.diagnosticCodes ?? {}).filter(([code]) => code.startsWith('HWPX_OBJECT_PLACEHOLDER_')).reduce((sum, [, count]) => sum + count, 0), characters: metrics.nonWhitespaceCharacters }
        result.hanflowEstimatedPages = metrics.estimatedPages
        result.hanflowDiagnosticCodes = metrics.diagnosticCodes
      } catch (error) {
        measurement.hanflow = { ok: false, diagnostics: 0, characters: 0 }
        result.hanflowOpenError = error?.name ?? 'Error'
      }
      if (editing) {
        try {
          result.hanflowEditing = await measureEditingCoverage(hwpxPath)
        } catch (error) {
          result.hanflowEditingError = error?.name ?? 'Error'
        }
      }
    }
  } catch (error) {
    result.loadError = message(error)
  } finally {
    for (const document of documents) document.free?.()
    if (!keepHwpx) await rm(hwpxPath, { force: true })
  }
  result.measurement = measurement
  if (!result.loadError) {
    result.report = conversion.createHwpConversionReport(measurement)
    result.verdictPageNote = conversion.evaluateHwpConversion(measurement, { pageCountChange: 'note' })
  }
  return result
}

/** 예전 결과 모양(real_corpus.mjs가 읽는 필드)으로 잰다. Han-Flow 편집 범위까지 잰다. */
export async function measureFile(rhwp, path, id, outDirectory) {
  const entry = await measureConversion(rhwp, '', path, id, outDirectory, { editing: true })
  const m = entry.measurement
  return {
    id,
    sizeBytes: m.sourceBytes,
    ...(entry.loadError ? { loadError: entry.loadError } : {}),
    ...(entry.exportError ? { exportError: entry.exportError } : {}),
    ...(entry.rhwpReloadError ? { rhwpReloadError: entry.rhwpReloadError } : {}),
    ...(entry.hanflowOpenError ? { hanFlowOpenError: entry.hanflowOpenError } : {}),
    ...(entry.hanflowEditingError ? { hanFlowEditingError: entry.hanflowEditingError } : {}),
    ...(entry.loadError ? {} : { original: { pages: m.pagesBefore, characters: m.characters?.before } }),
    exportMs: m.exportMs,
    hwpxBytes: m.outputBytes,
    ...(m.characters ? {
      rhwpReload: { pages: m.pagesAfter, characters: m.characters.after, missing: m.characters.missing, extra: m.characters.extra }
    } : {}),
    hanFlowEditing: entry.hanflowEditing
  }
}

async function manifestTargets(manifestPath, excludeKinds) {
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  return manifest.documents
    .filter((entry) => entry.format === 'hwp' && !(entry.kinds ?? []).some((kind) => excludeKinds.includes(kind)))
    .map((entry) => ({ id: entry.id, path: resolve(dirname(manifestPath), entry.file) }))
}

export function summaryLine(entry) {
  const m = entry.measurement
  const characters = m.characters
  const missingPages = characters?.pages.filter((page) => page.missing > 0).length ?? '-'
  const error = entry.loadError ?? entry.exportError ?? entry.rhwpReloadError ?? entry.hanflowOpenError
  return [
    entry.id,
    `쪽 ${m.pagesBefore}→${m.pagesAfter ?? '-'}`,
    `글자 ${characters?.before ?? '-'}→${characters?.after ?? '-'} 누락 ${characters?.missing ?? '-'} 추가 ${characters?.extra ?? '-'} 누락쪽 ${missingPages}`,
    `손실 ${m.contentLoss?.count ?? '-'} [${(entry.contentLossCodes ?? []).join(',')}]`,
    `결정적 ${entry.deterministic ? `${entry.deterministic.sameInstance}/${entry.deterministic.twoInstances}` : '-'}`,
    `sidecar ${(entry.rhwpSidecars ?? []).map((name) => name.slice('META-INF/'.length)).join(',') || '-'}`,
    `Han-Flow 진단 ${m.hanflow?.diagnostics ?? '-'} {${Object.entries(entry.hanflowDiagnosticCodes ?? {}).map(([code, count]) => `${code}:${count}`).join(',')}} 글자 ${m.hanflow?.characters ?? '-'} 쪽 ${entry.hanflowEstimatedPages ?? '-'}`,
    `판정 ${entry.report?.verdict ?? '-'} [${(entry.report?.blockers ?? []).join(',')}] note [${(entry.report?.notes ?? []).join(',')}]`,
    `쪽변화 note일 때 ${entry.verdictPageNote?.verdict ?? '-'}`,
    `${m.exportMs ?? '-'}ms`,
    error ? `오류 ${error}` : ''
  ].join(' · ')
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  installTextMeasure()
  const { rhwp, version } = await loadRhwp(options.core)
  await mkdir(options.out, { recursive: true })
  const targets = [
    ...(options.manifest ? await manifestTargets(resolve(options.manifest), options.excludeKinds) : []),
    ...options.files.map((path, index) => ({ id: `D${String(index + 1).padStart(2, '0')}`, path }))
  ]
  const results = []
  for (const target of targets) {
    const entry = await measureConversion(rhwp, version, target.path, target.id, options.out, options)
    results.push(entry)
    console.log(summaryLine(entry))
  }
  const report = { schemaVersion: 2, rhwpVersion: version, measuredAt: new Date().toISOString(), results }
  await writeFile(join(options.out, 'hwp_to_hwpx_spike.json'), `${JSON.stringify(report, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
