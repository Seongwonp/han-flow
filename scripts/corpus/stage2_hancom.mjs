import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadTypeScriptModule } from './corpus_runtime.mjs'
import { summarizeViewerDocument } from './public_corpus.mjs'
import { installTextMeasure, loadRhwp } from './hwp_to_hwpx_spike.mjs'
import { compareHwpxBytes } from './lossless_diff.mjs'
import { hancomBatch } from './hancom_roundtrip.mjs'
import { readManifest, REAL_CORPUS_ROOT } from './real_corpus.mjs'

// 2단계 편집을 한/글로 확인한다. 실제 문서마다 Han-Flow만 하는 구조 편집을 앱과 같은 core patch API(capability 확인 → plan → transaction)로
// 걸어 시나리오마다 파일 하나를 저장하고, 기본(--dry)은 그 파일을 Han-Flow parser로 다시 열어 기대한 문단 수·표 모양·글자 수 변화를 확인한다.
// `--hancom`이면 시작 파일과 저장본을 한/글 process 하나로 열어(처음 한 번 "모두 허용") 쪽 수·공백 아닌 글자 수·글 SHA-256을 재고, 한/글이
// 다시 저장한 HWPX를 Han-Flow로 읽어 한/글이 본 문단 수·표 모양 변화도 비교한다.
//
// 입력 고르기는 `rhwp_side_by_side.mjs --real --exclude-kind rhwp샘플`과 같다. `.hwp` 시작점은 나란히 비교 결과 폴더(`--start-from`, 기본
// `tests/fixtures/private/real/side_by_side`)의 한/글 HWPX 저장본(`<id>/start.hancom.hwpx`)이 있으면 그것, 없으면 rhwp `exportHwpx()` 변환본이다.
//
// 시나리오(capability가 연 대상만 고른다. capability가 열었는데 core가 거부하거나 결과가 어긋나면 mismatch로 센다):
//   T1 표 셀 문단 두 글자 뒤 Enter(개체 없는 문단) — 글자 +0, 문단 +1
//   T2 표 첫 행 아래 행 추가 · T3 표 열 추가 · T4 3행 이상 표의 둘째 행 지우기(안쪽 표 없는 행)
//   (문서에 행·열이 열린 병합 표가 있으면 T2–T4는 그 표를 먼저 고르고 처음 열린 셀 기준으로 한다. 보고서 target.mergedTable, 2단계 C3)
//   O1 개체(그림·표)가 든 문단 Enter(`structureSplit`) — 글자 +0, 문단 +1
// 보고서·console에는 익명 id·수치만 남긴다(문서 글·파일 이름은 남기지 않는다).
//
// 사용: node scripts/corpus/stage2_hancom.mjs --out <dir> [--hancom] [--start-from <dir>] [--real [--kind K] [--exclude-kind K] | <a.hwp|a.hwpx> ...]
//       (--real도 파일도 없으면 `--real --exclude-kind rhwp샘플`)

const SCENARIOS = [
  { id: 'T1', label: '표 셀 문단 Enter', kind: 'split', characterDelta: 0, paragraphDelta: 1 },
  { id: 'T2', label: '표 첫 행 아래 행 추가', kind: 'table', characterDelta: 0, rowDelta: 1, columnDelta: 0 },
  { id: 'T3', label: '표 열 추가', kind: 'table', characterDelta: 0, rowDelta: 0, columnDelta: 1 },
  { id: 'T4', label: '표 행 지우기', kind: 'table', rowDelta: -1, columnDelta: 0 },
  { id: 'O1', label: '개체 든 문단 Enter', kind: 'split', characterDelta: 0, paragraphDelta: 1 }
]
// 한/글 쪽 수 변화 허용(편집한 줄·행이 쪽을 넘기거나 줄일 수 있다). 0이 아니면 보고서에 그대로 적는다.
const ALLOWED_PAGE_DELTA = { T1: [0, 1], T2: [0, 1], T3: [0, 1], T4: [0, -1], O1: [0, 1] }
const MAX_ATTEMPTS = 25
const DEFAULT_START_FROM = resolve(REAL_CORPUS_ROOT, 'side_by_side')

let core
function loadCore() {
  core ??= {
    HwpxSourcePackage: loadTypeScriptModule('src/core/parser/source_package.ts').HwpxSourcePackage,
    decodeViewerDocument: loadTypeScriptModule('src/core/parser/viewer_decoder.ts').decodeViewerDocument,
    paginateViewerDocument: loadTypeScriptModule('src/core/layout/pagination.ts').paginateViewerDocument,
    ...pick(loadTypeScriptModule('src/core/editing/editing_capability.ts'), ['listEditingAnchorContexts', 'editingCapabilities']),
    planSplitParagraph: loadTypeScriptModule('src/core/editing/paragraph_patch.ts').planSplitParagraph,
    ...pick(loadTypeScriptModule('src/core/editing/table_patch.ts'), ['planInsertTableRowAfter', 'planInsertTableColumnAfter', 'planDeleteTableRow']),
    applyEditTransaction: loadTypeScriptModule('src/core/editing/transaction.ts').applyEditTransaction,
    saveHwpxAs: loadTypeScriptModule('src/core/editing/save_as.ts').saveHwpxAs
  }
  return core
}

function pick(module, names) {
  return Object.fromEntries(names.map((name) => [name, module[name]]))
}

const message = (error) => String(error instanceof Error ? error.message : error).slice(0, 160)
const SURROGATE = /[\uD800-\uDFFF]/
const ink = (text) => (String(text ?? '').match(/\S/gu) ?? []).length

// 한/글 `GetTextFile('TEXT')`는 ANSI(CP949) 글로 내보내며 CP949에 없는 글자를 10진 문자 참조(`&#9747;` 꼴)로 쓰는 것으로 본다. R001 T4
// (병합 표 행 지우기)에서 지운 행의 U+2613 한 글자를 한/글 글자 수는 7(`&#9747;` 길이)로 셌다: 저장본 `hp:t`와 한/글 다시 저장본은
// 둘 다 그 행만 빠졌고(-14) 한/글 글자 수만 -20이었다. 그래서 한/글 글자 수 기대는 CP949에 없는 글자를 참조 길이로 센다.
// CP949 글자 집합은 WHATWG euc-kr(= windows-949) decoder로 두 byte 코드를 모두 풀어 만든다.
let cp949
function cp949Characters() {
  if (cp949) return cp949
  cp949 = new Set()
  const decoder = new TextDecoder('euc-kr')
  for (let lead = 0x81; lead <= 0xfe; lead++) {
    for (let trail = 0x41; trail <= 0xfe; trail++) {
      const text = decoder.decode(Uint8Array.of(lead, trail))
      if (text.length === 1 && text !== '�') cp949.add(text)
    }
  }
  return cp949
}

/** 한/글 TEXT 내보내기 기준 공백 아닌 글자 수(CP949에 없는 글자는 `&#<10진>;` 길이로 센다). */
export function hancomInk(text) {
  let sum = 0
  for (const character of String(text ?? '')) {
    if (/\s/u.test(character)) continue
    const code = character.codePointAt(0)
    sum += code < 0x80 || cp949Characters().has(character) ? 1 : `&#${code};`.length
  }
  return sum
}
const anchorKey = (sectionPath, textNodeId) => `${sectionPath}|${textNodeId}`

/**
 * 문서 모양: 문서 순서 표 목록(안쪽 표·글상자 안 표 포함, 행 수·열 수), 셀 글자 anchor → (표 번호, 행, 열), 행마다 공백 아닌 글자 수와
 * 안쪽 표 여부, 머리 글자(번호·글머리표, `marker`)가 붙은 문단의 글자 anchor 집합(`markedAnchors`).
 */
export function documentShape(document) {
  const tables = []
  const cellOf = new Map()
  const markedAnchors = new Set()
  const visitParagraphs = (paragraphs, cell, entry) => {
    for (const paragraph of paragraphs) {
      for (const item of paragraph.content) {
        if (item.type === 'text') {
          if (paragraph.marker && item.sourceAnchor) markedAnchors.add(anchorKey(item.sourceAnchor.sectionPath, item.sourceAnchor.textNodeId))
          if (cell && item.sourceAnchor) cellOf.set(anchorKey(item.sourceAnchor.sectionPath, item.sourceAnchor.textNodeId), cell)
          if (cell) {
            tables[cell.table].rowInk[cell.row] += ink(item.text)
            tables[cell.table].rowHancomInk[cell.row] += hancomInk(item.text)
            entry.ink += ink(item.text)
            entry.hancomInk += hancomInk(item.text)
          }
        } else if (item.type === 'table') {
          if (cell) tables[cell.table].rowNested[cell.row] = true
          visitTable(item)
        } else if (item.type === 'object-placeholder') {
          // 글상자 등 안쪽 문단이 든 행은 행 지우기 글자 수 기대를 셀 글만으로 셀 수 없으므로 안쪽 표처럼 뺀다.
          if (cell && (item.paragraphs || item.note)) tables[cell.table].rowNested[cell.row] = true
          if (item.paragraphs) visitParagraphs(item.paragraphs)
          if (item.note) visitParagraphs(item.note.paragraphs)
        } else if (item.type === 'note-list') {
          for (const note of item.notes) visitParagraphs(note.paragraphs)
        }
      }
    }
  }
  const visitTable = (table) => {
    const index = tables.length
    const merged = table.rows.some((row) => row.cells.some((cell) => cell.rowSpan !== 1 || cell.columnSpan !== 1))
    tables.push({ rows: table.rows.length, columns: table.columnCount, merged, rowInk: table.rows.map(() => 0), rowHancomInk: table.rows.map(() => 0), rowNested: table.rows.map(() => false), cells: [] })
    table.rows.forEach((row, rowIndex) => {
      for (const cell of row.cells) {
        const entry = { row: rowIndex, column: cell.column, rowSpan: cell.rowSpan, columnSpan: cell.columnSpan, ink: 0, hancomInk: 0 }
        tables[index].cells.push(entry)
        visitParagraphs(cell.paragraphs, { table: index, row: rowIndex, column: cell.column }, entry)
      }
    })
  }
  for (const section of document.sections) visitParagraphs(section.blocks)
  return { tables, cellOf, markedAnchors }
}

/** 열어서 수치를 잰다(Han-Flow parser). 진단 code 개수, 문단·글자 수, 표 모양, Han-Flow 쪽 수 추정. */
async function measureHwpx(path, { withDocument = false } = {}) {
  const { HwpxSourcePackage, decodeViewerDocument, paginateViewerDocument } = loadCore()
  const sourcePackage = await HwpxSourcePackage.open(path)
  const document = await decodeViewerDocument(sourcePackage)
  let pages
  try {
    pages = paginateViewerDocument(document).length
  } catch {
    pages = undefined
  }
  const summary = summarizeViewerDocument(document, pages)
  const codes = {}
  for (const diagnostic of document.diagnostics) {
    const code = diagnostic.code ?? 'UNCODED'
    codes[code] = (codes[code] ?? 0) + 1
  }
  const shape = documentShape(document)
  const metrics = {
    paragraphs: summary.paragraphs,
    characters: summary.nonWhitespaceCharacters,
    pages,
    diagnostics: codes,
    tables: shape.tables.map((table) => ({ rows: table.rows, columns: table.columns }))
  }
  return withDocument ? { metrics, sourcePackage, document, shape } : { metrics }
}

const sameHistogram = (left = {}, right = {}) => {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  return [...keys].every((key) => (left[key] ?? 0) === (right[key] ?? 0))
}

/**
 * 표 목록 변화가 기대와 맞는지. `target`이 없으면 표 모양이 모두 같아야 하고, 있으면 그 표만 행·열이 기대만큼 바뀌어야 한다.
 */
export function tableChangeOk(before, after, target, rowDelta = 0, columnDelta = 0) {
  if (before.length !== after.length) return false
  for (let index = 0; index < before.length; index++) {
    const expectRows = before[index].rows + (index === target ? rowDelta : 0)
    const expectColumns = before[index].columns + (index === target ? columnDelta : 0)
    if (after[index].rows !== expectRows || after[index].columns !== expectColumns) return false
  }
  return true
}

const caret = (context, offset) => ({
  sectionPath: context.sectionPath,
  anchorTextNodeId: context.textNodeId,
  anchorOffset: offset,
  focusTextNodeId: context.textNodeId,
  focusOffset: offset
})

const usableText = (context) => !context.emptyParagraph && !context.tableCaret && typeof context.text === 'string'

/** 시나리오 후보(문서 순서, 앞쪽 우선). 각 후보는 { context, offset, table?, row? }. */
function candidatesFor(scenarioId, contexts, shape) {
  const located = (context) => shape.cellOf.get(anchorKey(context.sectionPath, context.textNodeId))
  // 번호·글머리표 문단을 나누면 한/글도 새 문단에 머리 글자를 붙이고 뒤 번호를 다시 매긴다(한/글이 읽은 글이 바뀐다). 글자 수·글이
  // 그대로라는 Enter 기대(T1·O1)와 맞지 않으므로 머리 글자 없는 문단만 후보로 쓴다.
  const unmarked = (context) => !shape.markedAnchors.has(anchorKey(context.sectionPath, context.textNodeId))
  if (scenarioId === 'T1') {
    return contexts
      .filter((context) => context.structure === 'TABLE_CELL_TEXT' && usableText(context) && unmarked(context) && !context.tableParagraph && !context.objectParagraph &&
        !context.structureGate?.split && context.text.length >= 3 && !SURROGATE.test(context.text.slice(0, 3)))
      .map((context) => ({ context, offset: 2 }))
  }
  if (scenarioId === 'O1') {
    const objects = contexts.filter((context) => (context.objectParagraph || context.tableParagraph) && usableText(context) && unmarked(context) &&
      !context.structureGate?.split && context.text.length >= 1 && !SURROGATE.test(context.text))
    const ordered = [
      ...objects.filter((context) => context.structure === 'TOP_LEVEL_TEXT' && context.text.length >= 3),
      ...objects.filter((context) => context.structure !== 'TOP_LEVEL_TEXT' && context.text.length >= 3),
      ...objects.filter((context) => context.text.length < 3)
    ]
    return ordered.map((context) => ({ context, offset: context.text.length >= 3 ? 2 : context.text.length }))
  }
  // 표 command: `hp:t`가 있는 셀 글자, 표마다 한 번(앞 셀부터). 병합 표(2단계 C3)는 병합이 선택 행·열에 걸치지 않는 셀만 열리므로
  // 첫 행·둘째 행 조건 없이 처음 열린 셀을 쓴다(T4는 2행 이상, 안쪽 표 없는 행).
  const seen = new Set()
  const result = []
  for (const context of contexts) {
    if (context.structure !== 'TABLE_CELL_TEXT' || !usableText(context) || context.tableStructureEditable !== true) continue
    const cell = located(context)
    if (!cell || seen.has(cell.table)) continue
    const table = shape.tables[cell.table]
    const entry = table.cells.find((candidate) => candidate.row === cell.row && candidate.column === cell.column)
    if (table.merged) {
      if (scenarioId === 'T4' && (table.rows <= entry.rowSpan || table.rowNested.slice(cell.row, cell.row + entry.rowSpan).some(Boolean))) continue
    } else {
      if (scenarioId === 'T2' && cell.row !== 0) continue
      if (scenarioId === 'T4' && (table.rows < 3 || cell.row !== 1 || table.rowNested[1])) continue
    }
    seen.add(cell.table)
    result.push({ context, offset: 0, table: cell.table, row: cell.row, entry, merged: table.merged })
  }
  // 행 지우기는 글자 수 변화로도 확인하도록 글이 있는 행을 먼저 쓴다.
  if (scenarioId === 'T4') result.sort((a, b) => Number(shape.tables[b.table].rowInk[b.row] > 0) - Number(shape.tables[a.table].rowInk[a.row] > 0))
  // 문서에 열린 병합 표가 있으면 한/글 확인 대상으로 그 표를 먼저 쓴다(정렬은 안정적이라 나머지 순서는 그대로다).
  result.sort((a, b) => Number(b.merged) - Number(a.merged))
  return result
}

/** 후보가 없을 때 까닭(수치·종류만). */
function noCandidateReason(scenarioId, contexts, shape) {
  const cells = contexts.filter((context) => context.structure === 'TABLE_CELL_TEXT' && usableText(context))
  if (scenarioId === 'O1') {
    const objects = contexts.filter((context) => (context.objectParagraph || context.tableParagraph) && usableText(context))
    return objects.length ? '개체 든 문단에 Enter 열린 글자 자리 없음' : '글자와 개체가 함께 든 문단 없음'
  }
  if (!shape.tables.length) return '표 없음'
  if (scenarioId === 'T1') return cells.length ? 'Enter 열린 3글자 이상 셀 문단 없음' : '글자 있는 셀 없음'
  const open = cells.filter((context) => context.tableStructureEditable === true)
  if (!open.length) return '행·열 편집 열린 표 없음(병합·머리글 셀)'
  if (scenarioId === 'T2') return '첫 행이 열린 표 없음'
  if (scenarioId === 'T4') return '3행 이상이고 둘째 행이 열린 표 없음(안쪽 표·글상자 든 행 제외)'
  return '대상 후보 없음'
}

/** capability 확인 → core plan → transaction. capability가 막으면 undefined, core가 거부하면 throw. */
function applyScenario(scenarioId, sourcePackage, document, candidate) {
  const { editingCapabilities, planSplitParagraph, planInsertTableRowAfter, planInsertTableColumnAfter, planDeleteTableRow, applyEditTransaction } = loadCore()
  const selection = caret(candidate.context, candidate.offset)
  const capabilities = editingCapabilities(document, selection)
  const split = scenarioId === 'T1' || scenarioId === 'O1'
  const state = split ? capabilities.paragraphStructure : capabilities.tableStructure
  if (!state.available) return { blocked: state.reason ?? 'UNAVAILABLE' }
  const plans = {
    T1: [planSplitParagraph, 'insertParagraph'],
    O1: [planSplitParagraph, 'insertParagraph'],
    T2: [planInsertTableRowAfter, 'insertTableRowAfter'],
    T3: [planInsertTableColumnAfter, 'insertTableColumnAfter'],
    T4: [planDeleteTableRow, 'deleteTableRow']
  }
  const [planner, inputType] = plans[scenarioId]
  const plan = planner(sourcePackage, selection)
  const result = applyEditTransaction(sourcePackage, {
    id: `stage2-${scenarioId}`,
    baseRevision: sourcePackage.revision,
    commands: [plan.command],
    selectionBefore: selection,
    selectionAfter: plan.selectionAfter,
    inputType,
    timestamp: 1
  })
  return { package: result.package }
}

/** Han-Flow 다시 열기 결과가 시나리오 기대와 맞는지. */
/**
 * 행 지우기 기대(2단계 C4, 한/글 기준 결과와 같은 규칙): 선택 셀이 덮는 행을 모두 지우고, 그 안에만 있는 셀 글이 빠지며(걸친 병합 셀은
 * 남는다), 남은 셀이 하나도 시작하지 않는 열 경계는 없어진다. 병합 없는 표는 선택 행 하나와 그 행 글이다.
 */
export function deleteRowExpectation(table, entry) {
  const first = entry.row
  const last = entry.row + entry.rowSpan - 1
  const inside = (cell) => cell.row >= first && cell.row + cell.rowSpan - 1 <= last
  const removed = table.cells.filter(inside)
  const kept = table.cells.filter((cell) => !inside(cell))
  let collapsed = 0
  for (let column = 1; column < table.columns; column += 1) if (!kept.some((cell) => cell.column === column)) collapsed += 1
  return {
    characterDelta: -removed.reduce((sum, cell) => sum + cell.ink, 0),
    hancomCharacterDelta: -removed.reduce((sum, cell) => sum + cell.hancomInk, 0),
    rowDelta: -entry.rowSpan,
    columnDelta: -collapsed
  }
}

function expectationFor(scenario, start, candidate, shape) {
  const deleted = scenario.id === 'T4' ? deleteRowExpectation(shape.tables[candidate.table], candidate.entry) : undefined
  const characterDelta = deleted ? deleted.characterDelta : scenario.characterDelta
  // 한/글 글자 수 기대(TEXT 내보내기 기준, `hancomInk`). Han-Flow 다시 열기 기대(`characterDelta`)와 다를 때만 남긴다.
  const hancomCharacterDelta = deleted ? deleted.hancomCharacterDelta : characterDelta
  return {
    characterDelta,
    ...(hancomCharacterDelta !== characterDelta ? { hancomCharacterDelta } : {}),
    ...(scenario.paragraphDelta !== undefined ? { paragraphDelta: scenario.paragraphDelta } : {}),
    ...(candidate.table !== undefined ? {
      table: candidate.table, rowDelta: deleted ? deleted.rowDelta : scenario.rowDelta, columnDelta: deleted ? deleted.columnDelta : scenario.columnDelta
    } : {}),
    tablesBefore: start.tables.length
  }
}

function checkReopen(scenario, start, after, expected) {
  const characterDelta = after.characters - start.characters
  const paragraphDelta = after.paragraphs - start.paragraphs
  const tablesOk = tableChangeOk(start.tables, after.tables, expected.table, expected.rowDelta ?? 0, expected.columnDelta ?? 0)
  const checks = {
    diagnosticsSame: sameHistogram(start.diagnostics, after.diagnostics),
    characterDeltaOk: characterDelta === expected.characterDelta,
    paragraphDeltaOk: expected.paragraphDelta === undefined || paragraphDelta === expected.paragraphDelta,
    tablesOk
  }
  return {
    ok: Object.values(checks).every(Boolean),
    ...checks,
    characterDelta,
    paragraphDelta,
    hanflowPageDelta: start.pages !== undefined && after.pages !== undefined ? after.pages - start.pages : null
  }
}

function losslessSummary(startBytes, bytes) {
  try {
    const diff = compareHwpxBytes(startBytes, bytes)
    const sections = diff.changedEntries.filter((entry) => entry.paragraphs)
    return {
      unchangedEntryPercent: diff.unchangedEntryPercent,
      addedEntries: diff.addedEntries.length,
      removedEntries: diff.removedEntries.length,
      paragraphsRemoved: sections.reduce((sum, entry) => sum + entry.paragraphs.removed, 0),
      paragraphsAdded: sections.reduce((sum, entry) => sum + entry.paragraphs.added, 0)
    }
  } catch (error) {
    return { error: message(error) }
  }
}

/** 시작 HWPX: `.hwpx`는 원본, `.hwp`는 나란히 비교의 한/글 저장본(있으면) 아니면 rhwp 변환본. */
async function prepareStart(input, directory, startFrom, rhwpState) {
  const startPath = join(directory, 'start.hwpx')
  if (extname(input.path).toLowerCase() === '.hwpx') {
    await copyFile(input.path, startPath)
    return { startPath, origin: 'hwpx' }
  }
  const cached = join(startFrom, input.id, 'start.hancom.hwpx')
  if (existsSync(cached)) {
    await copyFile(cached, startPath)
    return { startPath, origin: 'hancom' }
  }
  rhwpState.loaded ??= (installTextMeasure(), await loadRhwp())
  const document = new rhwpState.loaded.rhwp.HwpDocument(new Uint8Array(await readFile(input.path)))
  try {
    await writeFile(startPath, Buffer.from(document.exportHwpx()))
  } finally {
    document.free?.()
  }
  return { startPath, origin: 'rhwp' }
}

async function runDocument(input, outDirectory, startFrom, rhwpState) {
  const directory = join(outDirectory, input.id)
  await mkdir(directory, { recursive: true })
  const { startPath, origin } = await prepareStart(input, directory, startFrom, rhwpState)
  const startBytes = await readFile(startPath)
  const opened = await measureHwpx(startPath, { withDocument: true })
  const start = opened.metrics
  const contexts = loadCore().listEditingAnchorContexts(opened.document)
  const scenarios = []
  for (const scenario of SCENARIOS) {
    const candidates = candidatesFor(scenario.id, contexts, opened.shape)
    const row = { scenario: scenario.id, candidates: candidates.length, blocked: 0, mismatches: [] }
    let chosen
    for (const candidate of candidates.slice(0, MAX_ATTEMPTS)) {
      let applied
      try {
        applied = applyScenario(scenario.id, opened.sourcePackage, opened.document, candidate)
      } catch (error) {
        // capability가 열었는데 core가 거부했다.
        row.mismatches.push({ stage: 'core', error: message(error) })
        continue
      }
      if (applied.blocked) {
        row.blocked += 1
        continue
      }
      chosen = { candidate, package: applied.package }
      break
    }
    if (!chosen) {
      scenarios.push({ ...row, applicable: false, reason: candidates.length ? 'capability가 연 대상 없음(또는 core 거부)' : noCandidateReason(scenario.id, contexts, opened.shape) })
      continue
    }
    const outPath = join(directory, `${scenario.id}.hwpx`)
    const expected = expectationFor(scenario, start, chosen.candidate, opened.shape)
    const target = {
      structure: chosen.candidate.context.structure,
      textLength: chosen.candidate.context.text.length,
      offset: chosen.candidate.offset,
      ...(chosen.candidate.table !== undefined ? { table: chosen.candidate.table, row: chosen.candidate.row } : {}),
      ...(chosen.candidate.merged ? { mergedTable: true } : {}),
      ...(chosen.candidate.context.tableParagraph ? { tableParagraph: true } : {}),
      ...(chosen.candidate.context.objectParagraph ? { objectParagraph: true } : {})
    }
    try {
      await loadCore().saveHwpxAs(chosen.package, outPath, { overwrite: true })
      const reopened = (await measureHwpx(outPath)).metrics
      const reopen = checkReopen(scenario, start, reopened, expected)
      if (!reopen.ok) row.mismatches.push({ stage: 'reopen' })
      scenarios.push({ ...row, applicable: true, target, expected, outPath, reopen, lossless: losslessSummary(startBytes, await readFile(outPath)) })
    } catch (error) {
      row.mismatches.push({ stage: 'save-or-reopen', error: message(error) })
      scenarios.push({ ...row, applicable: true, target, expected, error: message(error) })
    }
  }
  return { id: input.id, origin, startPath, start, scenarios }
}

/**
 * 한/글: 시작 파일과 저장본을 열어 쪽 수·글자 수·글 SHA-256을 재고, 다른 이름으로 저장한 HWPX를 Han-Flow로 읽어 문단 수·표 모양을 본다.
 */
async function checkWithHancom(documents) {
  const jobs = []
  for (const document of documents) {
    if (!document.scenarios) continue
    jobs.push({ document, input: document.startPath, save: document.startPath.replace(/\.hwpx$/u, '.hancom-resave.hwpx') })
    for (const row of document.scenarios) {
      if (row.outPath && row.reopen) jobs.push({ document, row, input: row.outPath, save: row.outPath.replace(/\.hwpx$/u, '.hancom.hwpx') })
    }
  }
  const started = performance.now()
  const results = await hancomBatch(jobs.map(({ input, save }) => ({ input, save })))
  const elapsedMs = Math.round(performance.now() - started)
  const resaved = new Map()
  for (const [index, job] of jobs.entries()) {
    const result = results[index] ?? { opened: false, error: 'NO_RESULT' }
    let shape
    if (result.saved) {
      try {
        shape = (await measureHwpx(job.save)).metrics
      } catch (error) {
        shape = { error: message(error) }
      }
    }
    resaved.set(job, { result, shape })
  }
  for (const job of jobs) {
    if (!job.row) {
      const { result } = resaved.get(job)
      job.document.hancomStart = { opened: result.opened, pages: result.pages, ...(result.error ? { error: result.error } : {}) }
      continue
    }
    const base = resaved.get(jobs.find((candidate) => candidate.document === job.document && !candidate.row))
    const { result, shape } = resaved.get(job)
    const scenario = SCENARIOS.find((candidate) => candidate.id === job.row.scenario)
    const hancom = { opened: Boolean(result.opened), ...(result.error ? { error: result.error } : {}) }
    if (!base?.result.opened) {
      job.row.hancom = { ...hancom, pass: false, reason: '시작 파일을 한/글이 못 엶' }
      continue
    }
    if (hancom.opened) {
      hancom.pageDelta = result.pages - base.result.pages
      hancom.characterDelta = result.nonWhitespaceCharacters - base.result.nonWhitespaceCharacters
      hancom.expectedCharacterDelta = job.row.expected.hancomCharacterDelta ?? job.row.expected.characterDelta
      hancom.pagesOk = ALLOWED_PAGE_DELTA[scenario.id].includes(hancom.pageDelta)
      hancom.charactersOk = hancom.characterDelta === hancom.expectedCharacterDelta
      // 글자 수가 그대로여야 하는 편집은 한/글이 읽은 글(공백 제외)도 시작 파일과 같아야 한다(본문 대신 SHA-256만 비교).
      if (job.row.expected.characterDelta === 0) hancom.textSameAsStart = Boolean(result.textSha256) && result.textSha256 === base.result.textSha256
      if (shape && !shape.error && base.shape && !base.shape.error) {
        hancom.paragraphDelta = shape.paragraphs - base.shape.paragraphs
        hancom.paragraphsOk = hancom.paragraphDelta === job.row.reopen.paragraphDelta
        hancom.tablesOk = tableChangeOk(base.shape.tables, shape.tables, job.row.expected.table, job.row.expected.rowDelta ?? 0, job.row.expected.columnDelta ?? 0)
      } else {
        hancom.structureError = shape?.error ?? base.shape?.error ?? 'HANCOM_SAVE_FAILED'
      }
    }
    hancom.pass = hancom.opened && hancom.pagesOk && hancom.charactersOk && hancom.textSameAsStart !== false &&
      hancom.paragraphsOk === true && hancom.tablesOk === true
    job.row.hancom = hancom
  }
  return { jobs: jobs.length, elapsedMs }
}

export function summarize(documents) {
  const summary = {}
  for (const scenario of SCENARIOS) {
    const rows = documents.flatMap((document) => document.scenarios ?? []).filter((row) => row.scenario === scenario.id)
    const applicable = rows.filter((row) => row.applicable)
    summary[scenario.id] = {
      documents: rows.length,
      applicable: applicable.length,
      reopenOk: applicable.filter((row) => row.reopen?.ok).length,
      mismatches: rows.reduce((sum, row) => sum + row.mismatches.length, 0),
      hancomChecked: applicable.filter((row) => row.hancom).length,
      hancomPass: applicable.filter((row) => row.hancom?.pass).length
    }
  }
  return summary
}

function reportLine(document, row, hancom) {
  const scenario = SCENARIOS.find((candidate) => candidate.id === row.scenario)
  if (!row.applicable) return `${document.id} ${row.scenario} 해당 없음(${row.reason}${row.mismatches.length ? `, 불일치 ${row.mismatches.length}` : ''})`
  if (row.error) return `${document.id} ${row.scenario} ${scenario.label} 실패: 저장·다시 열기 오류`
  const reopen = row.reopen
  let line = `${document.id} ${row.scenario} ${scenario.label}${row.target?.mergedTable ? '(병합 표)' : ''} · Han-Flow 다시 열기 ${reopen.ok ? '통과' : '실패'}(문단 ${signed(reopen.paragraphDelta)}, 글자 ${signed(reopen.characterDelta)})`
  if (hancom) {
    const h = row.hancom
    if (!h) line += ' · 한/글 확인 안 함'
    else if (!h.opened || h.pageDelta === undefined) line += ` · 한/글 ${h.pass ? '통과' : '실패'}(${h.reason ?? (h.opened ? '' : '열기 실패')})`
    else line += ` · 한/글 ${h.pass ? '통과' : '실패'}(쪽 ${signed(h.pageDelta)}, 글자 ${signed(h.characterDelta)}/${signed(h.expectedCharacterDelta)}` +
      `${h.paragraphDelta !== undefined ? `, 문단 ${signed(h.paragraphDelta)}` : ''}${h.tablesOk === false ? ', 표 모양 다름' : ''}` +
      `${h.textSameAsStart === false ? ', 글 다름' : ''}${h.structureError ? ', 구조 확인 못 함' : ''})`
  }
  return line
}

const signed = (value) => (typeof value === 'number' ? (value > 0 ? `+${value}` : String(value)) : '?')

async function main() {
  const argv = process.argv.slice(2)
  let out
  let hancom = false
  let real = false
  let startFrom = DEFAULT_START_FROM
  const onlyKinds = []
  const excludeKinds = []
  const files = []
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--out') out = argv[++index]
    else if (argv[index] === '--hancom') hancom = true
    else if (argv[index] === '--dry') hancom = false
    else if (argv[index] === '--real') real = true
    else if (argv[index] === '--start-from') startFrom = resolve(argv[++index])
    else if (argv[index] === '--kind') onlyKinds.push(argv[++index])
    else if (argv[index] === '--exclude-kind') excludeKinds.push(argv[++index])
    else files.push(argv[index])
  }
  if (!out) throw new Error('사용: stage2_hancom.mjs --out <dir> [--hancom] [--start-from <dir>] [--real [--kind K] [--exclude-kind K] | files...]')
  if (hancom && process.platform !== 'win32') throw new Error('한/글 확인은 Windows에서만 돈다.')
  if (!real && !files.length) {
    real = true
    if (!onlyKinds.length && !excludeKinds.length) excludeKinds.push('rhwp샘플')
  }
  const inputs = real
    ? (await readManifest()).documents
      .filter((document) => (!onlyKinds.length || document.kinds.some((kind) => onlyKinds.includes(kind))) && !document.kinds.some((kind) => excludeKinds.includes(kind)))
      .map((document) => ({ id: document.id, path: join(REAL_CORPUS_ROOT, document.file) }))
    : files.map((file, index) => ({ id: `F${String(index + 1).padStart(2, '0')}`, path: resolve(file) }))
  const outDirectory = resolve(out)
  await mkdir(outDirectory, { recursive: true })
  const started = performance.now()
  const rhwpState = {}
  const documents = []
  for (const input of inputs) {
    let result
    try {
      result = await runDocument(input, outDirectory, startFrom, rhwpState)
    } catch (error) {
      result = { id: input.id, error: message(error) }
    }
    documents.push(result)
    if (result.error) console.log(`${input.id} 오류: ${result.error}`)
  }
  const dryMs = Math.round(performance.now() - started)
  const hancomRun = hancom ? await checkWithHancom(documents) : undefined
  const summary = summarize(documents)
  const report = {
    schemaVersion: 1,
    measuredAt: new Date().toISOString(),
    hancom,
    dryMs,
    ...(hancomRun ? { hancomRun } : {}),
    scenarios: SCENARIOS.map(({ id, label }) => ({ id, label })),
    summary,
    // 경로는 보고서에 남기지 않는다(파일 이름 대신 id).
    documents: documents.map(({ startPath: _startPath, ...document }) => ({
      ...document,
      ...(document.scenarios ? { scenarios: document.scenarios.map(({ outPath: _outPath, ...row }) => row) } : {})
    }))
  }
  await writeFile(join(outDirectory, 'stage2_hancom.json'), `${JSON.stringify(report, null, 2)}\n`)
  for (const document of documents) {
    for (const row of document.scenarios ?? []) console.log(reportLine(document, row, hancom))
  }
  const totals = Object.values(summary)
  const applicable = totals.reduce((sum, value) => sum + value.applicable, 0)
  const reopenOk = totals.reduce((sum, value) => sum + value.reopenOk, 0)
  const mismatches = totals.reduce((sum, value) => sum + value.mismatches, 0)
  for (const [id, value] of Object.entries(summary)) {
    console.log(`${id} 해당 ${value.applicable}/${value.documents} · 다시 열기 통과 ${value.reopenOk}/${value.applicable} · 불일치 ${value.mismatches}` +
      (hancom ? ` · 한/글 통과 ${value.hancomPass}/${value.hancomChecked}` : ''))
  }
  console.log(`Han-Flow 다시 열기 통과 ${reopenOk}/${applicable} · capability 불일치 ${mismatches} · 파일 만들기 ${(dryMs / 1000).toFixed(1)}초`)
  if (hancom) {
    const pass = totals.reduce((sum, value) => sum + value.hancomPass, 0)
    const checked = totals.reduce((sum, value) => sum + value.hancomChecked, 0)
    console.log(`한/글 통과 ${pass}/${checked} · 한/글 ${hancomRun.jobs}개 파일 ${(hancomRun.elapsedMs / 1000).toFixed(1)}초`)
  }
  if (reopenOk !== applicable || mismatches) process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
