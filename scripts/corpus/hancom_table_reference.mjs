import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadTypeScriptModule, repositoryRoot } from './corpus_runtime.mjs'
import { hancomBatch } from './hancom_roundtrip.mjs'

// 병합이 선택 행·열에 걸친 표의 행·열 추가·삭제 한/글 기준 결과를 만든다(2단계 C3 다음). 작업마다 한/글로 문서를 열어 표 n번째
// 셀에 caret을 두고 표 동작(TableInsertUpperRow·TableInsertLowerRow·TableInsertLeftColumn·TableInsertRightColumn·TableDeleteRow·
// TableDeleteColumn)을 한 뒤 HWPX로 저장하고, 그 저장본을 Han-Flow parser로 읽어 표 모양(행·열 수, 셀 주소·span)을 적는다.
//
// 기본 작업은 합성 표 4종(`tests/fixtures/public/create_table_merge_fixtures.ts`: M33·M32·V2·H2) × 병합이 선택 행·열에 닿는 셀·동작이다
// (`--all`이면 대조군까지 모든 셀 × 6동작). 합성 표 셀 글은 원래 자리(`R0C1` 꼴)라 결과 보고서에 셀 글도 남긴다. `--jobs <file.json>`로
// 다른 HWPX 작업([{ id?, input, table, row, col, action }], table은 본문 최상위 표 순번)을 줄 수 있고, 그때 보고서에는 셀 글을 남기지 않는다.
//
// 기본(dry)은 한/글 없이 작업 목록과 caret 계획(셀 순번·한/글 셀 주소·셀 글)만 Han-Flow parser로 검증해 `<out>/plan.json`에 쓴다.
// `--hancom`이면 한/글 process 하나로 모든 작업을 돌려(처음 한 번 "모두 허용") `<out>/results/<id>.hwpx`와 `<out>/table_reference.json`을 쓴다.
//
// 사용: node scripts/corpus/hancom_table_reference.mjs [--out <dir>] [--hancom] [--all] [--shape M33,V2] [--jobs <file.json>] [--timeout-ms 60000]

const DEFAULT_OUT = resolve(repositoryRoot, 'tests/fixtures/private/table_reference')
const TABLE_SCRIPT = resolve(repositoryRoot, 'scripts/hancom/table_action_batch.ps1')

let core
function loadCore() {
  core ??= {
    HwpxSourcePackage: loadTypeScriptModule('src/core/parser/source_package.ts').HwpxSourcePackage,
    decodeViewerDocument: loadTypeScriptModule('src/core/parser/viewer_decoder.ts').decodeViewerDocument,
    fixtures: loadTypeScriptModule('tests/fixtures/public/create_table_merge_fixtures.ts')
  }
  return core
}

const message = (error) => String(error instanceof Error ? error.message : error).slice(0, 160)

/** 본문 최상위 표(문서 순서). 안쪽 표는 넣지 않는다(한/글 HeadCtrl도 본문 최상위 개체만 돈다고 본다). */
function topLevelTables(document) {
  return document.sections.flatMap((section) => section.blocks.flatMap((block) => block.content)).filter((item) => item.type === 'table')
}

const cellText = (cell) => cell.paragraphs.flatMap((paragraph) => paragraph.content.filter((item) => item.type === 'text').map((item) => item.text)).join('')

/** 표 모양: 행·열 수와 셀(`hp:tc` 순서)마다 주소·span. `withText`면 셀 글도(합성 fixture만). */
function tableShape(table, withText) {
  const cells = table.rows.flatMap((row) => row.cells)
  return {
    rows: table.rowCount,
    cols: table.columnCount,
    cells: cells.map((cell) => ({ row: cell.row, col: cell.column, rowSpan: cell.rowSpan, colSpan: cell.columnSpan, ...(withText ? { text: cellText(cell) } : {}) }))
  }
}

async function readTables(path) {
  const { HwpxSourcePackage, decodeViewerDocument } = loadCore()
  const document = await decodeViewerDocument(await HwpxSourcePackage.open(path))
  return topLevelTables(document)
}

/** 작업 하나의 caret 계획을 입력 문서로 검증한다. 맞으면 { ok: true, plan }, 아니면 { ok: false, error }. */
export async function validateJob(job, { tablesCache = new Map() } = {}) {
  const { hancomCellAddress, TABLE_ACTIONS } = loadCore().fixtures
  if (!TABLE_ACTIONS.includes(job.action)) return { ok: false, error: `알 수 없는 동작 ${job.action}` }
  if (!String(job.input).toLowerCase().endsWith('.hwpx')) return { ok: false, error: 'HWPX 입력만 받는다' }
  if (!existsSync(job.input)) return { ok: false, error: '입력 파일 없음' }
  if (!tablesCache.has(job.input)) tablesCache.set(job.input, await readTables(job.input))
  const table = tablesCache.get(job.input)[job.table]
  if (!table) return { ok: false, error: `표 ${job.table} 없음` }
  const cells = table.rows.flatMap((row) => row.cells)
  const ordinal = cells.findIndex((cell) => cell.row <= job.row && job.row < cell.row + cell.rowSpan && cell.column <= job.col && job.col < cell.column + cell.columnSpan)
  if (ordinal < 0) return { ok: false, error: `셀 ${job.row},${job.col} 없음` }
  const cell = cells[ordinal]
  const address = hancomCellAddress(cell.row, cell.column)
  if (job.address && job.address !== address) return { ok: false, error: `셀 주소 ${job.address} ≠ ${address}` }
  if (job.ordinal !== undefined && job.ordinal !== ordinal) return { ok: false, error: `셀 순번 ${job.ordinal} ≠ ${ordinal}` }
  if (job.label !== undefined && cellText(cell) !== job.label) return { ok: false, error: '셀 글이 기대와 다름' }
  if (job.label !== undefined && cells.filter((other) => cellText(other) === job.label).length !== 1) return { ok: false, error: '셀 글이 표 안에서 하나가 아님' }
  return { ok: true, plan: { ordinal, address, row: cell.row, col: cell.column, rowSpan: cell.rowSpan, colSpan: cell.columnSpan, before: tableShape(table, job.synthetic) } }
}

async function syntheticJobs(out, { all, shapes }) {
  const { TABLE_MERGE_SHAPES, createTableMergeHwpx, planTableMergeJobs } = loadCore().fixtures
  const chosen = TABLE_MERGE_SHAPES.filter((shape) => !shapes || shapes.includes(shape.id))
  if (!chosen.length) throw new Error(`모양 없음: ${shapes}`)
  const inputs = resolve(out, 'inputs')
  await mkdir(inputs, { recursive: true })
  const paths = Object.fromEntries(chosen.map((shape) => [shape.id, createTableMergeHwpx(inputs, shape)]))
  return planTableMergeJobs({ all, shapes: chosen }).map((job) => ({ ...job, input: paths[job.shape], synthetic: true }))
}

async function customJobs(file) {
  const list = JSON.parse(await readFile(resolve(file), 'utf8'))
  if (!Array.isArray(list)) throw new Error('작업 파일은 배열이어야 한다')
  return list.map((job, index) => ({
    id: job.id ?? `J${String(index + 1).padStart(3, '0')}-${String(job.action).replace(/^Table/u, '')}`,
    input: resolve(job.input), table: Number(job.table ?? 0), row: Number(job.row), col: Number(job.col), action: job.action, synthetic: false
  }))
}

function parseArgs(argv) {
  const options = { out: DEFAULT_OUT, hancom: false, all: false, shapes: undefined, jobs: undefined, timeoutMs: 60_000 }
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--out') options.out = resolve(argv[++index])
    else if (arg === '--hancom') options.hancom = true
    else if (arg === '--all') options.all = true
    else if (arg === '--shape') options.shapes = argv[++index].split(',')
    else if (arg === '--jobs') options.jobs = argv[++index]
    else if (arg === '--timeout-ms') options.timeoutMs = Number(argv[++index])
    else throw new Error(`알 수 없는 인자 ${arg}`)
  }
  return options
}

/** 작업 목록을 만들고 검증한다. 보고서용 항목(경로 없음)과 한/글 작업을 돌려준다. */
export async function buildPlan(options) {
  const jobs = options.jobs ? await customJobs(options.jobs) : await syntheticJobs(options.out, options)
  const ids = new Set()
  const tablesCache = new Map()
  const entries = []
  for (const job of jobs) {
    if (ids.has(job.id)) throw new Error(`작업 id 겹침 ${job.id}`)
    ids.add(job.id)
    const checked = await validateJob(job, { tablesCache })
    const { input: _input, ...rest } = job
    entries.push({ ...rest, job, ...(checked.ok ? { plan: checked.plan } : { invalid: checked.error }) })
  }
  return entries
}

async function main() {
  const options = parseArgs(process.argv.slice(2))
  await mkdir(options.out, { recursive: true })
  const entries = await buildPlan(options)
  const invalid = entries.filter((entry) => entry.invalid)
  const report = (entry) => {
    const { job: _job, ...rest } = entry
    return rest
  }
  await writeFile(resolve(options.out, 'plan.json'), `${JSON.stringify({ schemaVersion: 1, jobs: entries.length, invalid: invalid.length, entries: entries.map(report) }, null, 2)}\n`)
  const byAction = {}
  for (const entry of entries) byAction[entry.action] = (byAction[entry.action] ?? 0) + 1
  console.log(`작업 ${entries.length}개 (검증 실패 ${invalid.length}) ${JSON.stringify(byAction)}`)
  for (const entry of invalid) console.log(`  ${entry.id}: ${entry.invalid}`)
  if (invalid.length) process.exitCode = 1
  if (!options.hancom) return
  if (process.platform !== 'win32') throw new Error('한/글 기준 결과는 Windows에서만 만든다.')
  if (invalid.length) throw new Error('검증 실패 작업이 있어 한/글을 돌리지 않는다.')

  const results = resolve(options.out, 'results')
  await mkdir(results, { recursive: true })
  const hancomJobs = []
  for (const entry of entries) {
    const save = resolve(results, `${entry.id}.hwpx`)
    await rm(save, { force: true })
    entry.save = save
    hancomJobs.push({
      input: entry.job.input, save, table: entry.job.table, ordinal: entry.plan.ordinal, address: entry.plan.address,
      ...(entry.job.synthetic ? { label: entry.job.label } : {}), action: entry.action
    })
  }
  const started = Date.now()
  const outcomes = await hancomBatch(hancomJobs, { perJobTimeoutMs: options.timeoutMs, script: TABLE_SCRIPT })
  const records = []
  for (const [index, entry] of entries.entries()) {
    const hancom = outcomes[index] ?? { error: 'NO_RESULT' }
    if (hancom.error) hancom.error = String(hancom.error).replaceAll(entry.job.input, '<input>').replaceAll(entry.save, '<save>').slice(0, 160)
    let after
    if (hancom.saved && existsSync(entry.save)) {
      try {
        const table = (await readTables(entry.save))[entry.job.table]
        after = table ? tableShape(table, entry.job.synthetic) : { error: '저장본에 표 없음' }
      } catch (error) {
        after = { error: message(error) }
      }
    }
    const delta = after && !after.error ? { rows: after.rows - entry.plan.before.rows, cols: after.cols - entry.plan.before.cols } : undefined
    records.push({ ...report(entry), save: entry.save ? `results/${entry.id}.hwpx` : undefined, hancom, ...(after ? { after } : {}), ...(delta ? { delta } : {}) })
    console.log(`${entry.id} caret ${hancom.caretOk ? hancom.caretMethod : `실패(${hancom.caretAddress || '-'})`} 동작 ${hancom.actionOk} 저장 ${hancom.saved}` +
      (delta ? ` 행 ${delta.rows >= 0 ? '+' : ''}${delta.rows} 열 ${delta.cols >= 0 ? '+' : ''}${delta.cols}` : '') + (hancom.error ? ` 오류 ${hancom.error}` : ''))
  }
  const ok = records.filter((record) => record.hancom.caretOk && record.hancom.actionOk && record.after && !record.after.error).length
  await writeFile(resolve(options.out, 'table_reference.json'), `${JSON.stringify({
    schemaVersion: 1, measuredAt: new Date().toISOString(), seconds: Math.round((Date.now() - started) / 1000), jobs: records.length, ok, records
  }, null, 2)}\n`)
  console.log(`완료 ${ok}/${records.length} (${Math.round((Date.now() - started) / 1000)}초)`)
  if (ok !== records.length) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
