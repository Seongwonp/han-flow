import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadGenerator, loadTypeScriptModule, publicFixtureRoot } from './corpus_runtime.mjs'
import { installTextMeasure, loadRhwp } from './hwp_to_hwpx_spike.mjs'
import { generateCorpusFixture } from './public_corpus.mjs'
import { readManifest, REAL_CORPUS_ROOT } from './real_corpus.mjs'

// rhwp와 Han-Flow 열기 벤치마크(장기 계획 4.3절 묶음 A 열기, 묶음 C 큰 문서). Electron 없이 Node에서 잰다.
// rhwp: `new HwpDocument(bytes)` 시간·쪽 수, 첫 쪽 SVG 시간, 모든 쪽 SVG 시간(쪽 수·시간 상한), `exportHwpx()` 시간.
// Han-Flow: `.hwpx`는 HwpxSourcePackage.open + decodeViewerDocument(+ paginate) 시간. `.hwp`는 rhwp가 내보낸 HWPX를 열고
//   변환(exportHwpx) 시간과 열기 시간을 따로 적는다. 엔진마다 process 메모리(rss·heapUsed·arrayBuffers) 증가량도 적는다.
// Node에는 canvas가 없어 rhwp 글자 너비가 근사(installTextMeasure)이므로 rhwp 쪽 수는 브라우저 값과 다를 수 있다.
// 보고서·console에는 익명 id·형식·종류·수치만 남긴다(문서 글·파일 이름은 남기지 않는다).
//
// 사용:
//   node --expose-gc scripts/corpus/rhwp_open_bench.mjs [--bundle A|C|AC] [--out <report.json>]
//     [--real [--kind <종류>]... [--exclude-kind <종류>]...] [<a.hwp|a.hwpx> ...]
//     [--largest <N>] [--largest-by size|pages] [--no-public-large]
//     [--max-pages <N>] [--render-budget-ms <ms>] [--work <dir>] [--no-warmup]
// 묶음 A: 입력 전부. 묶음 C: 입력 가운데 가장 큰 N개(기본 3, 크기 또는 rhwp 쪽 수 기준) + 공개 generator `large-progressive`.
// `--expose-gc`가 있으면 엔진 단계마다 gc를 돌려 메모리 증가량의 흔들림을 줄인다.

const DEFAULTS = { bundle: 'A', largest: 3, largestBy: 'size', maxPages: 200, renderBudgetMs: 60000, publicLarge: true, warmup: true }
const PUBLIC_LARGE_ID = 'large-progressive'

const message = (error) => String(error instanceof Error ? error.message : error).slice(0, 160)
const round = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.round(value * 10) / 10 : value)
const now = () => performance.now()

export function parseArgs(argv) {
  const options = { ...DEFAULTS, kinds: [], excludeKinds: [], files: [], real: false }
  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]
    if (argument === '--bundle') options.bundle = String(argv[++index]).toUpperCase()
    else if (argument === '--out') options.out = argv[++index]
    else if (argument === '--real') options.real = true
    else if (argument === '--kind') options.kinds.push(argv[++index])
    else if (argument === '--exclude-kind') options.excludeKinds.push(argv[++index])
    else if (argument === '--largest') options.largest = Number(argv[++index])
    else if (argument === '--largest-by') options.largestBy = argv[++index]
    else if (argument === '--no-public-large') options.publicLarge = false
    else if (argument === '--no-warmup') options.warmup = false
    else if (argument === '--max-pages') options.maxPages = Number(argv[++index])
    else if (argument === '--render-budget-ms') options.renderBudgetMs = Number(argv[++index])
    else if (argument === '--work') options.work = argv[++index]
    else if (argument.startsWith('--')) throw new Error(`알 수 없는 flag: ${argument}`)
    else options.files.push(argument)
  }
  if (!['A', 'C', 'AC', 'CA'].includes(options.bundle)) throw new Error('--bundle은 A, C, AC 가운데 하나입니다.')
  if (!['size', 'pages'].includes(options.largestBy)) throw new Error('--largest-by는 size 또는 pages입니다.')
  for (const key of ['largest', 'maxPages', 'renderBudgetMs']) {
    if (!Number.isFinite(options[key]) || options[key] < 0) throw new Error(`--${key}는 0 이상의 수여야 합니다.`)
  }
  return options
}

/** 정렬한 값의 중앙값(짝수 개면 가운데 두 값의 평균). 값이 없으면 null. */
export function median(values) {
  const sorted = values.filter((value) => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b)
  if (!sorted.length) return null
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** nearest-rank 백분위수(p는 0–100). 값이 없으면 null. */
export function percentile(values, p) {
  const sorted = values.filter((value) => typeof value === 'number' && Number.isFinite(value)).sort((a, b) => a - b)
  if (!sorted.length) return null
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length))
  return sorted[Math.min(sorted.length, rank) - 1]
}

/** 수치 목록의 n·중앙값·p95·최대. */
export function stats(values) {
  const numbers = values.filter((value) => typeof value === 'number' && Number.isFinite(value))
  return { n: numbers.length, median: round(median(numbers)), p95: round(percentile(numbers, 95)), max: numbers.length ? round(Math.max(...numbers)) : null }
}

/** manifest 문서를 종류로 거른다. `kinds`가 있으면 그 가운데 하나를 가진 문서만, `excludeKinds`에 걸리는 문서는 뺀다. */
export function filterByKind(documents, kinds = [], excludeKinds = []) {
  return documents.filter((document) => {
    const own = document.kinds ?? []
    if (kinds.length && !own.some((kind) => kinds.includes(kind))) return false
    return !own.some((kind) => excludeKinds.includes(kind))
  })
}

/** 큰 순서로 N개. `key`는 비교할 수(크기·쪽 수)를 돌려준다. 같으면 id 순. */
export function selectLargest(items, count, key) {
  return [...items]
    .filter((item) => typeof key(item) === 'number')
    .sort((a, b) => key(b) - key(a) || String(a.id).localeCompare(String(b.id)))
    .slice(0, count)
}

// 엔진별로 요약할 수치(경로 → 보고서 key).
const METRICS = {
  rhwp: {
    parseMs: (r) => r.rhwp?.parseMs,
    pages: (r) => r.rhwp?.pages,
    firstPageSvgMs: (r) => r.rhwp?.firstPageSvgMs,
    allPagesSvgMs: (r) => (r.rhwp?.renderTruncated ? undefined : r.rhwp?.allPagesSvgMs),
    svgMsPerPage: (r) => r.rhwp?.svgMsPerPage,
    exportHwpxMs: (r) => r.rhwp?.exportHwpxMs,
    rssDeltaMb: (r) => r.rhwp?.memory?.rssDeltaMb,
    heapDeltaMb: (r) => r.rhwp?.memory?.heapUsedDeltaMb
  },
  hanflow: {
    conversionMs: (r) => r.hanflow?.conversionMs,
    openMs: (r) => r.hanflow?.openMs,
    decodeMs: (r) => r.hanflow?.decodeMs,
    openDecodeMs: (r) => r.hanflow?.openDecodeMs,
    paginateMs: (r) => r.hanflow?.paginateMs,
    pages: (r) => r.hanflow?.pages,
    rssDeltaMb: (r) => r.hanflow?.memory?.rssDeltaMb,
    heapDeltaMb: (r) => r.hanflow?.memory?.heapUsedDeltaMb
  }
}

/** 결과 하나가 들어갈 무리 이름들: all, format:<형식>, kind:<종류>(종류가 여럿이면 각각). */
export function groupKeys(result) {
  const keys = ['all']
  if (result.format) keys.push(`format:${result.format}`)
  for (const kind of result.kinds ?? []) keys.push(`kind:${kind}`)
  return keys
}

/** 무리별·엔진별 성공 수와 수치 통계(중앙값·p95·최대). */
export function summarizeResults(results) {
  const groups = new Map()
  for (const result of results) {
    for (const key of groupKeys(result)) {
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(result)
    }
  }
  const summary = {}
  for (const [key, rows] of groups) {
    const entry = { documents: rows.length }
    for (const [engine, metrics] of Object.entries(METRICS)) {
      const ok = rows.filter((row) => row[engine]?.ok)
      entry[engine] = { ok: ok.length, failed: rows.filter((row) => row[engine] && !row[engine].ok).length }
      for (const [name, read] of Object.entries(metrics)) entry[engine][name] = stats(ok.map(read))
    }
    summary[key] = entry
  }
  return summary
}

async function settleMemory() {
  if (typeof globalThis.gc === 'function') {
    globalThis.gc()
    await new Promise((done) => setImmediate(done))
    globalThis.gc()
  }
  return process.memoryUsage()
}

const mb = (bytes) => round(bytes / 1048576)
function memoryDelta(before, after) {
  return {
    rssDeltaMb: mb(after.rss - before.rss),
    heapUsedDeltaMb: mb(after.heapUsed - before.heapUsed),
    arrayBuffersDeltaMb: mb(after.arrayBuffers - before.arrayBuffers),
    rssAfterMb: mb(after.rss)
  }
}

/** rhwp: 열기·쪽 수·첫 쪽/모든 쪽 SVG·exportHwpx. `.hwp`면 HWPX 변환본 bytes도 돌려준다. */
async function measureRhwp(rhwp, bytes, { maxPages, renderBudgetMs, wantHwpx }) {
  const result = { ok: false }
  const before = await settleMemory()
  let document
  let hwpx
  try {
    let started = now()
    document = new rhwp.HwpDocument(bytes)
    result.parseMs = round(now() - started)
    result.pages = document.pageCount()
    if (result.pages > 0) {
      started = now()
      document.renderPageSvg(0)
      result.firstPageSvgMs = round(now() - started)
      // 모든 쪽: 첫 쪽부터 다시 그린다(첫 쪽 cache 효과가 있으면 그대로 반영된다). 쪽 수·시간 상한에서 멈춘다.
      const limit = Math.min(result.pages, maxPages)
      let rendered = 0
      started = now()
      for (let page = 0; page < limit; page++) {
        document.renderPageSvg(page)
        rendered += 1
        if (now() - started > renderBudgetMs) break
      }
      const elapsed = now() - started
      result.pagesRendered = rendered
      result.renderTruncated = rendered < result.pages
      result.allPagesSvgMs = round(elapsed)
      result.svgMsPerPage = rendered ? round(elapsed / rendered) : null
    }
    started = now()
    hwpx = document.exportHwpx()
    result.exportHwpxMs = round(now() - started)
    result.exportHwpxBytes = hwpx.length
    result.memory = memoryDelta(before, process.memoryUsage())
    result.ok = true
  } catch (error) {
    result.error = message(error)
  } finally {
    document?.free?.()
  }
  return { result, hwpx: wantHwpx ? hwpx : undefined }
}

let core
function loadCore() {
  core ??= {
    HwpxSourcePackage: loadTypeScriptModule('src/core/parser/source_package.ts').HwpxSourcePackage,
    decodeViewerDocument: loadTypeScriptModule('src/core/parser/viewer_decoder.ts').decodeViewerDocument,
    paginateViewerDocument: loadTypeScriptModule('src/core/layout/pagination.ts').paginateViewerDocument
  }
  return core
}

/** Han-Flow: HWPX 파일을 열고 decode·paginate. */
async function measureHanFlow(path, conversionMs) {
  const { HwpxSourcePackage, decodeViewerDocument, paginateViewerDocument } = loadCore()
  const result = { ok: false, ...(conversionMs !== undefined ? { conversionMs } : {}) }
  const before = await settleMemory()
  try {
    let started = now()
    const sourcePackage = await HwpxSourcePackage.open(path)
    result.openMs = round(now() - started)
    started = now()
    const document = await decodeViewerDocument(sourcePackage)
    result.decodeMs = round(now() - started)
    result.openDecodeMs = round(result.openMs + result.decodeMs)
    started = now()
    result.pages = paginateViewerDocument(document).length
    result.paginateMs = round(now() - started)
    result.memory = memoryDelta(before, process.memoryUsage())
    result.ok = true
  } catch (error) {
    result.error = `${error?.name ?? 'Error'}: ${message(error)}`
  }
  return result
}

async function measureInput(rhwp, input, options) {
  const bytes = await readFile(input.path)
  const format = extname(input.path).toLowerCase().slice(1)
  const row = { id: input.id, bundles: input.bundles, format, kinds: input.kinds ?? [], sizeBytes: bytes.length }
  if (input.packageAdjusted) row.packageAdjusted = input.packageAdjusted
  const { result, hwpx } = await measureRhwp(rhwp, new Uint8Array(bytes), { ...options, wantHwpx: format === 'hwp' })
  row.rhwp = result
  if (format === 'hwpx') {
    row.hanflow = await measureHanFlow(input.path)
  } else if (format === 'hwp') {
    if (!hwpx) {
      row.hanflow = { ok: false, error: 'rhwp HWPX 변환 실패' }
    } else {
      const converted = join(options.work, `${input.id}.hwpx`)
      await writeFile(converted, hwpx)
      row.hanflow = await measureHanFlow(converted, result.exportHwpxMs)
      await rm(converted, { force: true })
    }
  }
  return row
}

/** rhwp 쪽 수만 빠르게 센다(묶음 C `--largest-by pages`). */
async function countPages(rhwp, path) {
  let document
  try {
    document = new rhwp.HwpDocument(new Uint8Array(await readFile(path)))
    return document.pageCount()
  } catch {
    return undefined
  } finally {
    document?.free?.()
  }
}

/** `Contents/sectionN.xml` 경로를 N 순서로 늘어놓은 최소 OPF(`Contents/content.hpf`). */
export function minimalContentHpf(paths) {
  const sections = paths
    .filter((path) => /^Contents\/section\d+\.xml$/u.test(path))
    .sort((a, b) => Number(/\d+/u.exec(a)[0]) - Number(/\d+/u.exec(b)[0]))
  const items = sections.map((path, index) => `<opf:item id="section${index}" href="${path}" media-type="application/xml"/>`).join('')
  const spine = sections.map((_, index) => `<opf:itemref idref="section${index}"/>`).join('')
  return '<?xml version="1.0" encoding="UTF-8"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf/"><opf:manifest>' +
    `<opf:item id="header" href="Contents/header.xml" media-type="application/xml"/>${items}</opf:manifest><opf:spine>${spine}</opf:spine></opf:package>`
}

/**
 * 공개 generator package를 rhwp도 열 수 있게 고친다: `Contents/content.hpf`가 없으면 최소 OPF를 보태고, `mimetype`(저장 방식)을
 * 맨 앞에 둔다. 본문 entry는 그대로다.
 */
export function rhwpCompatiblePackage(bytes) {
  const AdmZip = createRequire(import.meta.url)('adm-zip')
  const { writeZip } = loadTypeScriptModule('src/core/parser/zip_writer.ts')
  const { crc32 } = createRequire(import.meta.url)('node:zlib')
  const entries = new AdmZip(bytes).getEntries().map((entry) => ({
    path: entry.entryName,
    type: entry.isDirectory ? 'directory' : 'file',
    compressionMethod: entry.entryName === 'mimetype' || entry.isDirectory ? 0 : 8,
    bytes: entry.isDirectory ? Buffer.alloc(0) : entry.getData(),
    crc32: entry.header.crc
  }))
  if (!entries.some((entry) => entry.path === 'Contents/content.hpf')) {
    const hpf = Buffer.from(minimalContentHpf(entries.map((entry) => entry.path)))
    entries.push({ path: 'Contents/content.hpf', type: 'file', compressionMethod: 8, bytes: hpf, crc32: crc32(hpf) })
  }
  entries.sort((a, b) => Number(b.path === 'mimetype') - Number(a.path === 'mimetype'))
  return writeZip(entries)
}

async function publicLargeInput(work) {
  const manifest = JSON.parse(await readFile(join(publicFixtureRoot, 'hwpx_corpus_manifest.json'), 'utf8'))
  const fixture = manifest.fixtures.find((candidate) => candidate.id === PUBLIC_LARGE_ID)
  if (!fixture) throw new Error(`공개 fixture ${PUBLIC_LARGE_ID}를 찾을 수 없습니다.`)
  const directory = join(work, 'public')
  await mkdir(directory, { recursive: true })
  const path = generateCorpusFixture(loadGenerator(), directory, fixture)
  // generator package에는 `Contents/content.hpf`가 없고 adm-zip이 entry를 이름 순으로 써서 `mimetype`이 맨 앞이 아니다.
  // rhwp는 이런 package를 HWPX로 알아보지 못하므로(UNSUPPORTED_FILE_FORMAT) 최소 OPF를 보태고 순서를 고친다. 두 엔진이 같은 bytes를 연다.
  await writeFile(path, rhwpCompatiblePackage(await readFile(path)))
  return { id: `P-${PUBLIC_LARGE_ID}`, path, kinds: ['공개생성'], packageAdjusted: 'content.hpf 보탬·mimetype 맨 앞' }
}

async function collectInputs(rhwp, options) {
  let base
  if (options.real) {
    const documents = filterByKind((await readManifest()).documents, options.kinds, options.excludeKinds)
    base = documents.map((document) => ({ id: document.id, path: join(REAL_CORPUS_ROOT, document.file), kinds: document.kinds, sizeBytes: document.sizeBytes }))
  } else {
    base = options.files.map((file, index) => ({ id: `F${String(index + 1).padStart(2, '0')}`, path: resolve(file), kinds: [] }))
  }
  const wantA = options.bundle.includes('A')
  const wantC = options.bundle.includes('C')
  const byId = new Map()
  const add = (input, bundle) => {
    const existing = byId.get(input.id) ?? { ...input, bundles: [] }
    if (!existing.bundles.includes(bundle)) existing.bundles.push(bundle)
    byId.set(input.id, existing)
  }
  if (wantA) for (const input of base) add(input, 'A')
  if (wantC) {
    if (options.largestBy === 'pages') {
      for (const input of base) input.pages = await countPages(rhwp, input.path)
    } else {
      for (const input of base) input.sizeBytes ??= (await readFile(input.path)).length
    }
    const key = options.largestBy === 'pages' ? (input) => input.pages : (input) => input.sizeBytes
    for (const input of selectLargest(base, options.largest, key)) add(input, 'C')
    if (options.publicLarge) add(await publicLargeInput(options.work), 'C')
  }
  return [...byId.values()]
}

function line(row) {
  const r = row.rhwp ?? {}
  const h = row.hanflow ?? {}
  const rhwpText = r.ok
    ? `rhwp 열기 ${r.parseMs}ms · ${r.pages}쪽 · 첫 쪽 ${r.firstPageSvgMs ?? '-'}ms · SVG ${r.pagesRendered ?? 0}쪽 ${r.allPagesSvgMs ?? '-'}ms${r.renderTruncated ? '(잘림)' : ''} · export ${r.exportHwpxMs}ms`
    : `rhwp 실패(${r.error ?? '-'})`
  const hanText = h.ok
    ? `Han-Flow ${h.conversionMs !== undefined ? `변환 ${h.conversionMs}ms + ` : ''}열기 ${h.openMs}ms + decode ${h.decodeMs}ms · ${h.pages}쪽 · paginate ${h.paginateMs}ms`
    : `Han-Flow 실패(${h.error ?? '-'})`
  return `${row.id} [${row.bundles.join('')}] ${row.format} ${Math.round(row.sizeBytes / 1024)}KB · ${rhwpText} · ${hanText}`
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  if (!options.real && !options.files.length && !(options.bundle.includes('C') && options.publicLarge)) {
    throw new Error('입력이 없습니다: --real 또는 파일을 주세요.')
  }
  installTextMeasure()
  const { rhwp, version } = await loadRhwp()
  const ownWork = !options.work
  options.work = options.work ? resolve(options.work) : await mkdtemp(join(tmpdir(), 'hanflow-open-bench-'))
  await mkdir(options.work, { recursive: true })
  try {
    const inputs = await collectInputs(rhwp, options)
    // 첫 문서가 wasm·JIT 준비 시간을 떠안지 않게 가장 작은 입력을 한 번 열어 두고 버린다.
    if (options.warmup && inputs.length) {
      const smallest = selectLargest(inputs.map((input) => ({ ...input, size: -statSync(input.path).size })), 1, (input) => input.size)[0]
      await measureInput(rhwp, { ...smallest, id: 'warmup' }, { ...options, maxPages: 1 })
    }
    console.log(`입력 ${inputs.length}개 · 묶음 ${options.bundle} · gc ${typeof globalThis.gc === 'function' ? '있음' : '없음(--expose-gc 권장)'}`)
    const results = []
    for (const input of inputs) {
      let row
      try {
        row = await measureInput(rhwp, input, options)
      } catch (error) {
        row = { id: input.id, bundles: input.bundles, format: extname(input.path).toLowerCase().slice(1), kinds: input.kinds ?? [], error: message(error) }
      }
      results.push(row)
      console.log(row.error ? `${row.id} 오류 ${row.error}` : line(row))
    }
    const bundles = {}
    for (const bundle of ['A', 'C']) {
      const rows = results.filter((row) => row.bundles?.includes(bundle))
      if (rows.length) bundles[bundle] = summarizeResults(rows)
    }
    const report = {
      schemaVersion: 1,
      measuredAt: new Date().toISOString(),
      rhwpVersion: version,
      node: process.version,
      gc: typeof globalThis.gc === 'function',
      options: { bundle: options.bundle, real: options.real, kinds: options.kinds, excludeKinds: options.excludeKinds, largest: options.largest, largestBy: options.largestBy, maxPages: options.maxPages, renderBudgetMs: options.renderBudgetMs, publicLarge: options.publicLarge, warmup: options.warmup },
      textMeasure: 'node-approx',
      summary: bundles,
      results
    }
    if (options.out) {
      await mkdir(dirname(resolve(options.out)), { recursive: true })
      await writeFile(resolve(options.out), `${JSON.stringify(report, null, 2)}\n`)
    }
    for (const [bundle, summary] of Object.entries(bundles)) {
      const all = summary.all
      console.log(
        `묶음 ${bundle} 문서 ${all.documents} · rhwp 성공 ${all.rhwp.ok} 열기 중앙값 ${all.rhwp.parseMs.median}ms p95 ${all.rhwp.parseMs.p95}ms · ` +
          `첫 쪽 SVG 중앙값 ${all.rhwp.firstPageSvgMs.median}ms · Han-Flow 성공 ${all.hanflow.ok} 열기+decode 중앙값 ${all.hanflow.openDecodeMs.median}ms ` +
          `p95 ${all.hanflow.openDecodeMs.p95}ms · rss 증가 중앙값 rhwp ${all.rhwp.rssDeltaMb.median}MB / Han-Flow ${all.hanflow.rssDeltaMb.median}MB`
      )
    }
    if (options.out) console.log(`보고서: ${resolve(options.out)}`)
  } finally {
    if (ownWork) await rm(options.work, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
