import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { extname, join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import { repositoryRoot, decodeHwpxMetrics } from './corpus_runtime.mjs'
import { measureEditingCoverage } from './editing_coverage.mjs'
import { installTextMeasure, loadRhwp, measureFile } from './hwp_to_hwpx_spike.mjs'

// 비공개 실제 문서 corpus(장기 계획 4.1절 R). 문서와 manifest는 gitignore된 tests/fixtures/private/real/에만 둔다.
// manifest·보고서에는 익명 id(R001…)·sha256·형식·종류·수치·사유 code만 남기고 문서 본문·원래 파일 이름은 넣지 않는다.
//
// 사용:
//   node scripts/corpus/real_corpus.mjs add <file.hwp|file.hwpx> --kind <종류> [--kind ...]   문서 등록(복사)
//   node scripts/corpus/real_corpus.mjs list                                                 등록 목록(id·형식·종류·크기)
//   node scripts/corpus/real_corpus.mjs measure [--out <report.json>]                        전체 측정(N1 편집 가능 비율)
//   node scripts/corpus/real_corpus.mjs flow --out <dir> [--hancom] [--kind ..] [--exclude-kind ..]  .hwp 변환 → 한 글자 편집 → 저장
//     (→ 한/글 열기) 흐름(1단계 첫 완료 기준, scripts/corpus/hwp_flow.mjs). 보고서는 <dir>/hwp_flow.json
//   node scripts/corpus/real_corpus.mjs replace --out <dir> [--kind ..] [--exclude-kind ..]  가장 흔한 두 글자 낱말 모두 바꾸기 → 저장
//     → 무손실 비교(1단계 찾아 바꾸기 완료 기준, scripts/corpus/replace_flow.mjs). 보고서는 <dir>/replace_flow.json
// 종류: 공문·양식·시험지·보고서·표중심·긴문서·기타·미분류

export const REAL_CORPUS_ROOT = resolve(repositoryRoot, 'tests/fixtures/private/real')
const MANIFEST_PATH = join(REAL_CORPUS_ROOT, 'manifest.json')
export const KINDS = ['공문', '양식', '시험지', '보고서', '표중심', '긴문서', '기타', '미분류', 'rhwp샘플']
// 기능 시험용 공개 샘플(rhwp 저장소 samples). 실제 문서와 분포가 달라 합계(`total`)에서 빼고 종류 줄로만 보인다.
export const SAMPLE_KINDS = new Set(['rhwp샘플'])
const SUMMED = [
  'textRuns', 'textEditable', 'charStyleEditable', 'paragraphs', 'paraStyleEditable', 'paragraphStructureEditable',
  'paragraphStructureMismatch', 'noteInsertMismatch', 'tables', 'tableStructureEditable', 'tableRowEditable', 'tableColumnEditable', 'tableStructureMismatch',
  'tableCells', 'tableCellsEditable',
  'characters', 'editableCharacters'
]

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')

export async function readManifest() {
  if (!existsSync(MANIFEST_PATH)) return { schemaVersion: 1, documents: [] }
  return JSON.parse(await readFile(MANIFEST_PATH, 'utf8'))
}

async function writeManifest(manifest) {
  await mkdir(REAL_CORPUS_ROOT, { recursive: true })
  await writeFile(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`)
}

function nextId(manifest) {
  const numbers = manifest.documents.map((document) => Number(document.id.slice(1))).filter(Number.isFinite)
  return `R${String((numbers.length ? Math.max(...numbers) : 0) + 1).padStart(3, '0')}`
}

export async function addDocument(path, kinds) {
  const format = extname(path).toLowerCase().slice(1)
  if (format !== 'hwp' && format !== 'hwpx') throw new Error('hwp 또는 hwpx 파일만 등록합니다.')
  for (const kind of kinds) if (!KINDS.includes(kind)) throw new Error(`알 수 없는 종류: ${kind} (${KINDS.join('·')})`)
  const bytes = await readFile(path)
  const hash = sha256(bytes)
  const manifest = await readManifest()
  const existing = manifest.documents.find((document) => document.sha256 === hash)
  if (existing) return { id: existing.id, added: false }
  const id = nextId(manifest)
  const file = `${id}.${format}`
  await mkdir(REAL_CORPUS_ROOT, { recursive: true })
  await copyFile(path, join(REAL_CORPUS_ROOT, file))
  manifest.documents.push({
    id,
    file,
    format,
    kinds: kinds.length ? kinds : ['미분류'],
    sha256: hash,
    sizeBytes: bytes.length,
    addedAt: new Date().toISOString().slice(0, 10)
  })
  await writeManifest(manifest)
  return { id, added: true }
}

function pick(metrics) {
  return Object.fromEntries(SUMMED.map((key) => [key, metrics?.[key] ?? 0]))
}

function addInto(target, metrics) {
  for (const key of SUMMED) target[key] = (target[key] ?? 0) + (metrics[key] ?? 0)
}

const ratio = (numerator, denominator) => denominator ? Math.round((numerator / denominator) * 1000) / 10 : null

function withRatios(totals) {
  return {
    ...totals,
    textEditablePercent: ratio(totals.textEditable, totals.textRuns),
    characterWeightedPercent: ratio(totals.editableCharacters, totals.characters),
    charStylePercent: ratio(totals.charStyleEditable, totals.textRuns),
    paraStylePercent: ratio(totals.paraStyleEditable, totals.paragraphs),
    paragraphStructurePercent: ratio(totals.paragraphStructureEditable, totals.paragraphs),
    tableStructurePercent: ratio(totals.tableStructureEditable, totals.tables),
    tableRowPercent: ratio(totals.tableRowEditable, totals.tables),
    tableColumnPercent: ratio(totals.tableColumnEditable, totals.tables)
  }
}

function addReasons(target, reasons) {
  for (const [stage, histogram] of Object.entries(reasons ?? {})) {
    for (const [reason, count] of Object.entries(histogram)) {
      const key = `${stage} ${reason}`
      target[key] = (target[key] ?? 0) + count
    }
  }
}

/** 문서 하나를 잰다. `.hwp`는 rhwp `exportHwpx()`로 변환한 HWPX를, `.hwpx`는 원본을 Han-Flow 편집 경로로 잰다. */
async function measureDocument(rhwp, document, workDirectory) {
  const path = join(REAL_CORPUS_ROOT, document.file)
  const base = { id: document.id, format: document.format, kinds: document.kinds }
  if (document.format === 'hwp') {
    const result = await measureFile(rhwp, path, document.id, workDirectory)
    const error = result.loadError ?? result.exportError ?? result.rhwpReloadError ?? result.hanFlowOpenError ?? result.hanFlowEditingError
    return {
      ...base,
      conversion: {
        exportMs: result.exportMs,
        pages: result.original?.pages,
        reloadPages: result.rhwpReload?.pages,
        missingCharacters: result.rhwpReload?.missing,
        extraCharacters: result.rhwpReload?.extra
      },
      ...(error ? { error } : {}),
      metrics: pick(result.hanFlowEditing),
      reasons: result.hanFlowEditing?.rejectionReasons ?? {}
    }
  }
  try {
    const open = await decodeHwpxMetrics(path)
    const editing = await measureEditingCoverage(path)
    return { ...base, open: { sections: open.sections, paragraphs: open.paragraphs, tables: open.tables }, metrics: pick(editing), reasons: editing.rejectionReasons ?? {} }
  } catch (error) {
    return { ...base, error: `${error?.name}: ${String(error?.message ?? error).slice(0, 160)}`, metrics: pick({}), reasons: {} }
  }
}

// 종류로 고른다(예: 실제 문서만 `--exclude-kind rhwp샘플`). 샘플은 수가 많아 따로 재는 것이 빠르다.
export function filterDocuments(documents, { kinds = [], excludeKinds = [], formats = [], maxKb } = {}) {
  return documents.filter((document) =>
    (!kinds.length || document.kinds.some((kind) => kinds.includes(kind))) && !document.kinds.some((kind) => excludeKinds.includes(kind)) &&
    (!formats.length || formats.includes(document.format)) &&
    // 아주 큰 문서는 편집 범위 검사가 수십 분 걸린다. 묶음 C(큰 문서)로 따로 잰다.
    (!maxKb || document.sizeBytes <= maxKb * 1024))
}

export async function measureRealCorpus({ rhwpCore, kinds = [], excludeKinds = [], formats = [], maxKb } = {}) {
  const manifest = await readManifest()
  manifest.documents = filterDocuments(manifest.documents, { kinds, excludeKinds, formats, maxKb })
  installTextMeasure()
  const { rhwp, version } = await loadRhwp(rhwpCore)
  const workDirectory = join(tmpdir(), `han-flow-real-corpus-${process.pid}`)
  await mkdir(workDirectory, { recursive: true })
  const documents = []
  for (const [index, document] of manifest.documents.entries()) {
    const started = performance.now()
    documents.push(await measureDocument(rhwp, document, workDirectory))
    // 진행 표시(익명 id·시간만). 오래 걸리는 문서를 찾을 수 있게 stderr로 남긴다.
    process.stderr.write(`${index + 1}/${manifest.documents.length} ${document.id} ${Math.round(performance.now() - started)}ms${documents.at(-1).error ? ' 오류' : ''}\n`)
  }
  const total = {}
  const byKind = {}
  const byFormat = {}
  const reasons = {}
  // 실제 문서(샘플 제외)의 Enter 거부 사유 전체(하위 사유까지, 2026-12-05 A0). `topReasons`는 상위 20개만 남는다.
  const paragraphStructureReasons = {}
  // 표 구조(행·열 추가) 거부 사유 전체(2단계 C1).
  const tableStructureReasons = {}
  for (const result of documents) {
    if (!result.kinds.some((kind) => SAMPLE_KINDS.has(kind))) {
      addInto(total, result.metrics)
      for (const [reason, count] of Object.entries(result.reasons?.paragraphStructure ?? {})) {
        paragraphStructureReasons[reason] = (paragraphStructureReasons[reason] ?? 0) + count
      }
      for (const [reason, count] of Object.entries(result.reasons?.tableStructure ?? {})) {
        tableStructureReasons[reason] = (tableStructureReasons[reason] ?? 0) + count
      }
    }
    addReasons(reasons, result.reasons)
    for (const kind of result.kinds) addInto(byKind[kind] ??= {}, result.metrics)
    // .hwpx 원본은 변환 없이 바로 편집하는 경로라 종류와 따로 묶는다(샘플은 `rhwp샘플 hwpx`처럼 따로).
    const formatKey = `${result.kinds.some((kind) => SAMPLE_KINDS.has(kind)) ? 'rhwp샘플 ' : ''}${result.format}`
    addInto(byFormat[formatKey] ??= {}, result.metrics)
  }
  return {
    schemaVersion: 1,
    measuredAt: new Date().toISOString(),
    rhwpVersion: version,
    documentCount: documents.length,
    realDocumentCount: documents.filter((result) => !result.kinds.some((kind) => SAMPLE_KINDS.has(kind))).length,
    total: withRatios(total),
    byKind: Object.fromEntries(Object.entries(byKind).map(([kind, totals]) => [kind, withRatios(totals)])),
    byFormat: Object.fromEntries(Object.entries(byFormat).map(([format, totals]) => [format, withRatios(totals)])),
    topReasons: Object.entries(reasons).sort((left, right) => right[1] - left[1]).slice(0, 20),
    paragraphStructureReasons: Object.fromEntries(Object.entries(paragraphStructureReasons).sort((left, right) => right[1] - left[1])),
    tableStructureReasons: Object.fromEntries(Object.entries(tableStructureReasons).sort((left, right) => right[1] - left[1])),
    documents: documents.map(({ reasons: _reasons, ...rest }) => ({ ...rest, metrics: withRatios(rest.metrics) }))
  }
}

function formatSummary(report) {
  const line = (label, totals) => [
    label.padEnd(10),
    `run ${String(totals.textRuns).padStart(6)}`,
    `text ${totals.textEditablePercent ?? '-'}%`,
    `글자가중 ${totals.characterWeightedPercent ?? '-'}%`,
    `글자모양 ${totals.charStylePercent ?? '-'}%`,
    `문단모양 ${totals.paraStylePercent ?? '-'}%`,
    `Enter ${totals.paragraphStructurePercent ?? '-'}%`,
    `표구조 ${totals.tableStructureEditable}/${totals.tables}(행 ${totals.tableRowEditable ?? '-'}·열 ${totals.tableColumnEditable ?? '-'})`,
    `불일치 ${totals.paragraphStructureMismatch + totals.noteInsertMismatch}`,
    `표불일치 ${totals.tableStructureMismatch ?? '-'}`
  ].join(' · ')
  const lines = [`실제 문서 ${report.realDocumentCount ?? report.documentCount}종(전체 ${report.documentCount}종) · rhwp ${report.rhwpVersion}`, ...(report.realDocumentCount === 0 ? [] : [line('합계(샘플 제외)', report.total)])]
  for (const [kind, totals] of Object.entries(report.byKind)) lines.push(line(kind, totals))
  for (const [format, totals] of Object.entries(report.byFormat ?? {})) lines.push(line(`형식 ${format}`, totals))
  const failed = report.documents.filter((document) => document.error)
  if (failed.length) lines.push(`실패 ${failed.length}: ${failed.map((document) => `${document.id} ${document.error}`).join(' / ')}`)
  lines.push('상위 거부 사유:')
  for (const [reason, count] of report.topReasons.slice(0, 10)) lines.push(`  ${String(count).padStart(6)}  ${reason}`)
  return lines.join('\n')
}

async function main() {
  const [command, ...rest] = process.argv.slice(2)
  if (command === 'add') {
    const files = []
    const kinds = []
    for (let index = 0; index < rest.length; index++) {
      if (rest[index] === '--kind') kinds.push(rest[++index])
      else files.push(rest[index])
    }
    if (!files.length) throw new Error('등록할 파일을 주세요.')
    for (const file of files) {
      const { id, added } = await addDocument(resolve(file), kinds)
      console.log(added ? `${id} 등록` : `${id} 이미 등록됨(같은 sha256)`)
    }
    return
  }
  if (command === 'list') {
    const manifest = await readManifest()
    for (const document of manifest.documents) {
      console.log(`${document.id} ${document.format.padEnd(4)} ${document.kinds.join(',').padEnd(8)} ${Math.round(document.sizeBytes / 1024)}KB ${document.addedAt}`)
    }
    console.log(`${manifest.documents.length}종`)
    return
  }
  if (command === 'measure') {
    const outIndex = rest.indexOf('--out')
    const coreIndex = rest.indexOf('--core')
    const valuesOf = (flag) => rest.flatMap((value, index) => rest[index - 1] === flag ? [value] : [])
    const report = await measureRealCorpus({ rhwpCore: coreIndex >= 0 ? rest[coreIndex + 1] : undefined, kinds: valuesOf('--kind'), excludeKinds: valuesOf('--exclude-kind'), formats: valuesOf('--format'), maxKb: Number(valuesOf('--max-kb')[0]) || undefined })
    const out = outIndex >= 0
      ? resolve(rest[outIndex + 1])
      : join(REAL_CORPUS_ROOT, 'reports', `${report.measuredAt.slice(0, 10)}.json`)
    await mkdir(resolve(out, '..'), { recursive: true })
    await writeFile(out, `${JSON.stringify(report, null, 2)}\n`)
    console.log(formatSummary(report))
    console.log(`보고서: ${out}`)
    return
  }
  if (command === 'flow') {
    const valuesOf = (flag) => rest.flatMap((value, index) => rest[index - 1] === flag ? [value] : [])
    const out = valuesOf('--out')[0]
    if (!out) throw new Error('flow에는 --out <dir>이 필요합니다.')
    const hancom = rest.includes('--hancom')
    if (hancom && process.platform !== 'win32') throw new Error('한/글 열기는 Windows에서만 돈다.')
    const { runFlow } = await import('./hwp_flow.mjs')
    const manifest = await readManifest()
    const documents = filterDocuments(manifest.documents, { kinds: valuesOf('--kind'), excludeKinds: valuesOf('--exclude-kind'), formats: ['hwp'], maxKb: Number(valuesOf('--max-kb')[0]) || undefined })
    const report = await runFlow({ documents, root: REAL_CORPUS_ROOT, out, hancom, rhwpCore: valuesOf('--core')[0] })
    const reportPath = join(resolve(out), 'hwp_flow.json')
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}
`)
    console.log(report.summary.line)
    console.log(`보고서: ${reportPath}`)
    return
  }
  if (command === 'replace') {
    const valuesOf = (flag) => rest.flatMap((value, index) => rest[index - 1] === flag ? [value] : [])
    const out = valuesOf('--out')[0]
    if (!out) throw new Error('replace에는 --out <dir>이 필요합니다.')
    const { runReplaceFlow } = await import('./replace_flow.mjs')
    const manifest = await readManifest()
    const documents = filterDocuments(manifest.documents, { kinds: valuesOf('--kind'), excludeKinds: valuesOf('--exclude-kind'), formats: valuesOf('--format'), maxKb: Number(valuesOf('--max-kb')[0]) || undefined })
    const report = await runReplaceFlow({ documents, root: REAL_CORPUS_ROOT, out, rhwpCore: valuesOf('--core')[0] })
    const reportPath = join(resolve(out), 'replace_flow.json')
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}
`)
    console.log(report.summary.line)
    console.log(`보고서: ${reportPath}`)
    return
  }
  console.log('사용: real_corpus.mjs add <file> --kind <종류> | list | measure [--out <file>] [--core <@rhwp/core 폴더>] [--kind <종류>] [--exclude-kind <종류>] [--format hwp|hwpx] [--max-kb <크기>] | flow --out <dir> [--hancom] [--kind <종류>] [--exclude-kind <종류>] | replace --out <dir> [--kind <종류>] [--exclude-kind <종류>]')
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
