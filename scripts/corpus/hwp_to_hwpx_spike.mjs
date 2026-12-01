import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
import { decodeHwpxMetrics } from './corpus_runtime.mjs'
import { measureEditingCoverage } from './editing_coverage.mjs'

// HWP → HWPX 변환 spike(docs/hwp_to_hwpx_spike.md).
// @rhwp/core의 exportHwpx 결과를 rhwp 재로드(쪽 수·글자 분포)와 Han-Flow 편집 경로(열기·편집 범위)로 잰다.
// 보고서에는 익명 id와 수치·사유 code만 남기고 문서 본문·파일 이름은 넣지 않는다.
//
// 사용: node scripts/corpus/hwp_to_hwpx_spike.mjs --out <dir> [--core <@rhwp/core 폴더>] <a.hwp> [b.hwp ...]
// 변환본은 <dir>/<id>.hwpx, 보고서는 <dir>/hwp_to_hwpx_spike.json에 쓴다.

function parseArgs(argv) {
  const options = { files: [] }
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--out') options.out = argv[++index]
    else if (argv[index] === '--core') options.core = argv[++index]
    else options.files.push(argv[index])
  }
  if (!options.out || options.files.length === 0) {
    throw new Error('사용: --out <dir> [--core <dir>] <a.hwp> [b.hwp ...]')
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
    : dirname(createRequire(import.meta.url).resolve('@rhwp/core'))
  const rhwp = await import(pathToFileURL(join(directory, 'rhwp.js')).href)
  await rhwp.default({ module_or_path: await readFile(join(directory, 'rhwp_bg.wasm')) })
  const version = JSON.parse(await readFile(join(directory, 'package.json'), 'utf8')).version
  return { rhwp, version }
}

const decodeEntities = (text) => text
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')

// 쪽마다 SVG를 그려 공백 아닌 글자의 분포를 센다(본문을 보고서에 남기지 않고 비교만 한다).
export function renderedCharacters(document) {
  const counts = new Map()
  const pages = document.pageCount()
  for (let page = 0; page < pages; page++) {
    for (const match of document.renderPageSvg(page).matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)) {
      for (const character of decodeEntities(match[1].replace(/<[^>]+>/g, ''))) {
        if (/\S/u.test(character)) counts.set(character, (counts.get(character) ?? 0) + 1)
      }
    }
  }
  return { pages, counts }
}

const total = (counts) => [...counts.values()].reduce((sum, value) => sum + value, 0)

function difference(before, after) {
  let missing = 0
  let extra = 0
  for (const [key, value] of before) missing += Math.max(0, value - (after.get(key) ?? 0))
  for (const [key, value] of after) extra += Math.max(0, value - (before.get(key) ?? 0))
  return { missing, extra }
}

const message = (error) => String(error instanceof Error ? error.message : error).slice(0, 160)

export async function measureFile(rhwp, path, id, outDirectory) {
  const result = { id }
  let original
  let reloaded
  try {
    const bytes = new Uint8Array(await readFile(path))
    result.sizeBytes = bytes.length
    original = new rhwp.HwpDocument(bytes)
    const before = renderedCharacters(original)
    result.original = { pages: before.pages, characters: total(before.counts) }
    let hwpx
    const started = performance.now()
    try {
      hwpx = original.exportHwpx()
    } catch (error) {
      result.exportError = message(error)
      return result
    }
    result.exportMs = Math.round(performance.now() - started)
    result.hwpxBytes = hwpx.length
    const hwpxPath = join(outDirectory, `${id}.hwpx`)
    await writeFile(hwpxPath, hwpx)
    try {
      reloaded = new rhwp.HwpDocument(hwpx)
      const after = renderedCharacters(reloaded)
      result.rhwpReload = { pages: after.pages, characters: total(after.counts), ...difference(before.counts, after.counts) }
    } catch (error) {
      result.rhwpReloadError = message(error)
    }
    try {
      result.hanFlowOpen = await decodeHwpxMetrics(hwpxPath)
    } catch (error) {
      result.hanFlowOpenError = `${error?.name}: ${message(error)}`
    }
    try {
      result.hanFlowEditing = await measureEditingCoverage(hwpxPath)
    } catch (error) {
      result.hanFlowEditingError = `${error?.name}: ${message(error)}`
    }
    return result
  } catch (error) {
    result.loadError = message(error)
    return result
  } finally {
    original?.free?.()
    reloaded?.free?.()
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  installTextMeasure()
  const { rhwp, version } = await loadRhwp(options.core)
  await mkdir(options.out, { recursive: true })
  const results = []
  for (const [index, path] of options.files.entries()) {
    results.push(await measureFile(rhwp, path, `D${String(index + 1).padStart(2, '0')}`, options.out))
  }
  const report = { schemaVersion: 1, rhwpVersion: version, measuredAt: new Date().toISOString(), results }
  await writeFile(join(options.out, 'hwp_to_hwpx_spike.json'), `${JSON.stringify(report, null, 2)}\n`)
  for (const entry of results) {
    const editing = entry.hanFlowEditing ?? {}
    const error = entry.loadError ?? entry.exportError ?? entry.rhwpReloadError ?? entry.hanFlowOpenError ?? entry.hanFlowEditingError
    console.log([
      entry.id,
      `쪽 ${entry.original?.pages ?? '-'}→${entry.rhwpReload?.pages ?? '-'}`,
      `글자 ${entry.original?.characters ?? '-'}→${entry.rhwpReload?.characters ?? '-'}`,
      `누락 ${entry.rhwpReload?.missing ?? '-'}`,
      `text 편집 ${editing.textEditable ?? '-'}/${editing.textRuns ?? '-'}`,
      error ? `오류 ${error}` : ''
    ].join(' · '))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
