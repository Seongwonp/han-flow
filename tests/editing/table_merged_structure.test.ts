import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  applyReplaceTableFragmentCommand,
  planDeleteTableColumn,
  planDeleteTableRow,
  planInsertTableColumnAfter,
  planInsertTableRowAfter,
  PatchTableFragmentCommand
} from '../../src/core/editing/table_patch'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { editingCapabilities, tableStructureBlockers } from '../../src/core/editing/editing_capability'
import { EditorSelection } from '../../src/core/editing/selection'
import { listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { ViewerTable } from '../../src/core/document/viewer_document'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createRoundTripHwpx } from '../fixtures/public/create_synthetic_hwpx'

// 2단계 C3: 병합 셀이 있는 표도 병합이 선택 셀의 행·열에 걸치지 않으면 행·열을 추가·삭제한다. 선택 행을 덮는 셀은 모두 그 행에서
// 시작하는 rowSpan 1 셀(가로 병합은 된다), 선택 열을 덮는 셀은 모두 그 열에서 시작하는 colSpan 1 셀(세로 병합은 된다)이어야 한다.
// 다른 병합 셀의 span은 그대로 두고 뒤 셀 주소·행·열 수·표 크기만 고친다. 그 밖의 병합 표는 사유와 함께 거부한다.
const SECTION = 'Contents/section0.xml'
const MERGED_MESSAGE = '병합 셀이 선택한 행·열에 걸친'

const cell = (row: number, column: number, text: string, { rowSpan = 1, colSpan = 1, width = 3000 * colSpan, height = 1000 * rowSpan } = {}) =>
  `<hp:tc borderFillIDRef="3" header="0"><hp:subList vertAlign="CENTER"><hp:p id="${700 + row * 10 + column}" paraPrIDRef="0">` +
  `<hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run></hp:p></hp:subList>` +
  `<hp:cellAddr colAddr="${column}" rowAddr="${row}"/><hp:cellSpan colSpan="${colSpan}" rowSpan="${rowSpan}"/>` +
  `<hp:cellSz width="${width}" height="${height}"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/></hp:tc>`
const table = (id: string, rows: string[], colCnt: number, width = colCnt * 3000) =>
  `<hp:p id="690" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:tbl id="${id}" rowCnt="${rows.length}" colCnt="${colCnt}" pageBreak="CELL">` +
  `<hp:sz width="${width}" height="${rows.length * 1000}"/>` + rows.map((cells) => `<hp:tr>${cells}</hp:tr>`).join('') +
  '</hp:tbl></hp:run></hp:p>'

// merged: 4×3. [H0(가로 병합 0–1열) | H2], [A1 | B1 | C1], [A2 | B2 | 세로(2–3행 세로 병합)], [A3 | B3]
// C1은 1행(가로 병합 H0은 0행)과 2열(세로 병합은 그 열에서 시작하는 colSpan 1)에 걸친 병합이 없어 행·열 command를 연다.
const MERGED = table('merged-table', [
  cell(0, 0, 'H0', { colSpan: 2 }) + cell(0, 2, 'H2'),
  cell(1, 0, 'A1') + cell(1, 1, 'B1') + cell(1, 2, 'C1'),
  cell(2, 0, 'A2') + cell(2, 1, 'B2') + cell(2, 2, '세로', { rowSpan: 2 }),
  cell(3, 0, 'A3') + cell(3, 1, 'B3')
], 3)
// lonely: 3×2. [A0 | B0], [왼(1–2행 세로 병합) | B1], [B2]. B0 열을 지우면 2행에 셀이 남지 않는다.
const LONELY = table('lonely-table', [
  cell(0, 0, 'A0') + cell(0, 1, 'B0'),
  cell(1, 0, '왼', { rowSpan: 2 }) + cell(1, 1, 'B1'),
  cell(2, 1, 'B2')
], 2)
// overflow: colSpan이 colCnt를 넘는 표(변환본에서 본 모양). 표 칸과 맞지 않아 거부한다.
const OVERFLOW = table('overflow-table', [
  cell(0, 0, '넘침', { colSpan: 30, width: 6000 }),
  cell(1, 0, 'X1') + cell(1, 1, 'Y1')
], 2)
// uneven: 3×2. [U0 | V0], [세(1–2행 세로 병합) | V1(너비 다름)], [V2]. V0의 행·열에는 병합이 걸치지 않지만 열 너비가 달라
// capability가 닫고 코어도 열 추가를 거부한다(행 추가는 코어가 받는다. capability가 더 좁은 것은 불일치가 아니다).
const UNEVEN = table('uneven-table', [
  cell(0, 0, 'U0') + cell(0, 1, 'V0'),
  cell(1, 0, '세', { rowSpan: 2 }) + cell(1, 1, 'V1', { width: 2500 }),
  cell(2, 1, 'V2')
], 2)

async function openSource(directory: string, body: string): Promise<HwpxSourcePackage> {
  const source = await HwpxSourcePackage.open(createRoundTripHwpx(directory))
  const xml = source.readEntry(SECTION).toString('utf8')
  return source.withEntry(SECTION, Buffer.from(xml.replace('</hs:sec>', `${body}</hs:sec>`), 'utf8'))
}

function caretAt(source: HwpxSourcePackage, text: string): EditorSelection {
  const anchor = listHwpxTextAnchors(source, SECTION).find((item) => item.text === text)
  if (!anchor) throw new Error(`anchor 없음: ${text}`)
  return { sectionPath: SECTION, anchorTextNodeId: anchor.textNodeId, anchorOffset: 0, focusTextNodeId: anchor.textNodeId, focusOffset: 0 }
}

function textAt(source: HwpxSourcePackage, textNodeId: string): string | undefined {
  return listHwpxTextAnchors(source, SECTION).find((item) => item.textNodeId === textNodeId)?.text
}

function tableXml(source: HwpxSourcePackage, id: string): string {
  const xml = source.readEntry(SECTION).toString('utf8')
  const start = xml.indexOf(`<hp:tbl id="${id}"`)
  return xml.slice(start, xml.indexOf('</hp:tbl>', start) + '</hp:tbl>'.length)
}

/** 적용 → 다시 열기(Han-Flow parser) → 실행 취소가 원래 bytes인지, redo가 같은 결과인지. 다시 연 표를 돌려준다. */
async function applyAndCheck(source: HwpxSourcePackage, command: PatchTableFragmentCommand, id: string) {
  expect(() => assertReplayableTransaction({
    id: 't', baseRevision: source.revision, commands: [command], selectionBefore: undefined, selectionAfter: undefined,
    inputType: 'test', timestamp: 0
  } as never, source)).not.toThrow()
  const result = applyReplaceTableFragmentCommand(source, command)
  expect(result.changed).toBe(true)
  const restored = applyReplaceTableFragmentCommand(result.package, result.inverse!)
  expect(restored.package.readEntry(SECTION)).toEqual(source.readEntry(SECTION))
  const redone = applyReplaceTableFragmentCommand(restored.package, restored.inverse!)
  expect(redone.package.readEntry(SECTION)).toEqual(result.package.readEntry(SECTION))
  const document = await decodeViewerDocument(result.package)
  const found = findTable(document.sections[0].blocks.flatMap((block) => block.content), id)
  if (!found) throw new Error(`다시 연 표 없음: ${id}`)
  return { result, table: found, xml: tableXml(result.package, id) }
}

function findTable(content: readonly { type: string }[], id: string): ViewerTable | undefined {
  // 시험 표는 기본 fixture 표 뒤(section 끝)에 붙인 마지막 표다(id는 오류 message용).
  void id
  return content.filter((item): item is ViewerTable => item.type === 'table').at(-1)
}

/** 표 모양: 행마다 `[row,column,rowSpan×colSpan 글자]`. */
const shape = (table: ViewerTable) => table.rows.map((row) => row.cells.map((cell) => {
  const first = cell.paragraphs[0]?.content[0]
  return `${cell.row},${cell.column}:${cell.rowSpan}x${cell.columnSpan} ${first && first.type === 'text' ? first.text : ''}`
}))

describe('병합 표의 행·열(2단계 C3)', () => {
  let directory: string

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'han-flow-table-merged-'))
  })

  afterEach(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  test('병합이 걸치지 않은 행 아래에 행을 넣으면 뒤 행 주소만 옮기고 세로 병합 span은 그대로다', async () => {
    const source = await openSource(directory, MERGED)
    const selection = caretAt(source, 'C1')
    const plan = planInsertTableRowAfter(source, selection)
    expect(plan.selectionAfter).toEqual(selection)
    const { table, xml } = await applyAndCheck(source, plan.command, 'merged-table')
    expect(xml).toContain('rowCnt="5" colCnt="3"')
    expect(xml).toContain('<hp:sz width="9000" height="5000"/>')
    expect({ rowCount: table.rowCount, columnCount: table.columnCount }).toEqual({ rowCount: 5, columnCount: 3 })
    expect(shape(table)).toEqual([
      ['0,0:1x2 H0', '0,2:1x1 H2'],
      ['1,0:1x1 A1', '1,1:1x1 B1', '1,2:1x1 C1'],
      ['2,0:1x1 ', '2,1:1x1 ', '2,2:1x1 '],
      ['3,0:1x1 A2', '3,1:1x1 B2', '3,2:2x1 세로'],
      ['4,0:1x1 A3', '4,1:1x1 B3']
    ])
  })

  test('병합이 걸치지 않은 행을 지우면 뒤 행 주소만 옮긴다', async () => {
    const source = await openSource(directory, MERGED)
    const plan = planDeleteTableRow(source, caretAt(source, 'C1'))
    const { result, table, xml } = await applyAndCheck(source, plan.command, 'merged-table')
    expect(xml).toContain('rowCnt="3" colCnt="3"')
    expect(xml).toContain('<hp:sz width="9000" height="3000"/>')
    expect(shape(table)).toEqual([
      ['0,0:1x2 H0', '0,2:1x1 H2'],
      ['1,0:1x1 A2', '1,1:1x1 B2', '1,2:2x1 세로'],
      ['2,0:1x1 A3', '2,1:1x1 B3']
    ])
    expect(textAt(result.package, plan.selectionAfter.anchorTextNodeId)).toBe('A2')
  })

  test('세로 병합이 든 열 오른쪽에 열을 넣으면 그 병합 셀도 같은 span으로 복제하고 오른쪽 주소를 옮긴다', async () => {
    const source = await openSource(directory, MERGED)
    const selection = caretAt(source, 'C1')
    const plan = planInsertTableColumnAfter(source, selection)
    const { result, table, xml } = await applyAndCheck(source, plan.command, 'merged-table')
    expect(xml).toContain('rowCnt="4" colCnt="4"')
    expect(xml).toContain('<hp:sz width="12000" height="4000"/>')
    expect({ rowCount: table.rowCount, columnCount: table.columnCount }).toEqual({ rowCount: 4, columnCount: 4 })
    expect(shape(table)).toEqual([
      ['0,0:1x2 H0', '0,2:1x1 H2', '0,3:1x1 '],
      ['1,0:1x1 A1', '1,1:1x1 B1', '1,2:1x1 C1', '1,3:1x1 '],
      ['2,0:1x1 A2', '2,1:1x1 B2', '2,2:2x1 세로', '2,3:2x1 '],
      ['3,0:1x1 A3', '3,1:1x1 B3']
    ])
    // 선택 행 위(0행)에 빈 `hp:t` 하나가 끼어 selection id가 하나 밀린다.
    expect(textAt(result.package, plan.selectionAfter.anchorTextNodeId)).toBe('C1')
  })

  test('세로 병합이 든 열을 지우면 그 병합 셀도 지우고 가로 병합은 그대로다', async () => {
    const source = await openSource(directory, MERGED)
    const plan = planDeleteTableColumn(source, caretAt(source, 'C1'))
    const { result, table, xml } = await applyAndCheck(source, plan.command, 'merged-table')
    expect(xml).toContain('rowCnt="4" colCnt="2"')
    expect(xml).toContain('<hp:sz width="6000" height="4000"/>')
    expect(shape(table)).toEqual([
      ['0,0:1x2 H0'],
      ['1,0:1x1 A1', '1,1:1x1 B1'],
      ['2,0:1x1 A2', '2,1:1x1 B2'],
      ['3,0:1x1 A3', '3,1:1x1 B3']
    ])
    expect(textAt(result.package, plan.selectionAfter.anchorTextNodeId)).toBe('B1')
  })

  test('capability는 코어가 받는 셀만 연다', async () => {
    const source = await openSource(directory, MERGED)
    const document = await decodeViewerDocument(source)
    expect(editingCapabilities(document, caretAt(source, 'C1')).tableStructure).toEqual({ available: true })
    expect(editingCapabilities(document, caretAt(source, 'H2')).tableStructure).toEqual({ available: true })
    // A1·B1: 열에 가로 병합 H0이 걸친다. A2·B2: 행에 세로 병합이 걸친다. 세로·H0: 병합 셀 자신. 2단계 C4부터 일반 병합 경로가 받는다
    // (한/글 기준 결과와 맞춘 규칙은 `table_merge_reference.test.ts`).
    for (const text of ['A1', 'B1', 'A2', 'B2', 'A3', '세로', 'H0']) {
      expect({ text, state: editingCapabilities(document, caretAt(source, text)).tableStructure }).toEqual({ text, state: { available: true } })
      expect(() => planInsertTableRowAfter(source, caretAt(source, text))).not.toThrow()
      expect(() => planInsertTableColumnAfter(source, caretAt(source, text))).not.toThrow()
      expect(() => planDeleteTableRow(source, caretAt(source, text))).not.toThrow()
    }
    // H0(0–1열) 열을 지우면 3행(A3·B3)에 셀이 남지 않는다. 행 경계를 없애는 한/글 결과는 없어 거부한다.
    expect(() => planDeleteTableColumn(source, caretAt(source, 'H0'))).toThrow(MERGED_MESSAGE)
    const table = findTable(document.sections[0].blocks.flatMap((block) => block.content), 'merged-table')!
    const c1 = table.rows[1].cells[2]
    expect(tableStructureBlockers(table, c1)).toEqual([])
    expect(tableStructureBlockers(table, table.rows[1].cells[0])).toEqual([])
  })

  test('병합이 걸친 행에 행을 넣으면 가로지르는 세로 병합 span을 늘린다', async () => {
    const source = await openSource(directory, MERGED)
    const plan = planInsertTableRowAfter(source, caretAt(source, 'A2'))
    const { table, xml } = await applyAndCheck(source, plan.command, 'merged-table')
    expect(xml).toContain('rowCnt="5" colCnt="3"')
    expect(xml).toContain('<hp:sz width="9000" height="5000"/>')
    expect(shape(table)).toEqual([
      ['0,0:1x2 H0', '0,2:1x1 H2'],
      ['1,0:1x1 A1', '1,1:1x1 B1', '1,2:1x1 C1'],
      ['2,0:1x1 A2', '2,1:1x1 B2', '2,2:3x1 세로'],
      ['3,0:1x1 ', '3,1:1x1 '],
      ['4,0:1x1 A3', '4,1:1x1 B3']
    ])
    expect(xml).toContain('<hp:cellSz width="3000" height="3000"/>')
  })

  test('세로 병합의 시작 행을 지우면 병합 셀을 다음 행으로 옮기고 span을 줄인다', async () => {
    const source = await openSource(directory, MERGED)
    const plan = planDeleteTableRow(source, caretAt(source, 'A2'))
    const { result, table, xml } = await applyAndCheck(source, plan.command, 'merged-table')
    expect(xml).toContain('rowCnt="3" colCnt="3"')
    expect(shape(table)).toEqual([
      ['0,0:1x2 H0', '0,2:1x1 H2'],
      ['1,0:1x1 A1', '1,1:1x1 B1', '1,2:1x1 C1'],
      ['2,0:1x1 A3', '2,1:1x1 B3', '2,2:1x1 세로']
    ])
    expect(textAt(result.package, plan.selectionAfter.anchorTextNodeId)).toBe('A3')
  })

  test('열을 지우면 셀이 남지 않는 행이 생기는 표는 열 삭제를 거부하고 행·열 추가는 받는다', async () => {
    const source = await openSource(directory, LONELY)
    const selection = caretAt(source, 'B0')
    const document = await decodeViewerDocument(source)
    expect(editingCapabilities(document, selection).tableStructure).toEqual({ available: true })
    expect(() => planDeleteTableColumn(source, selection)).toThrow(MERGED_MESSAGE)
    const column = await applyAndCheck(source, planInsertTableColumnAfter(source, selection).command, 'lonely-table')
    expect(shape(column.table)).toEqual([
      ['0,0:1x1 A0', '0,1:1x1 B0', '0,2:1x1 '],
      ['1,0:2x1 왼', '1,1:1x1 B1', '1,2:1x1 '],
      ['2,1:1x1 B2', '2,2:1x1 ']
    ])
    const row = await applyAndCheck(source, planInsertTableRowAfter(source, selection).command, 'lonely-table')
    expect(shape(row.table)).toEqual([
      ['0,0:1x1 A0', '0,1:1x1 B0'],
      ['1,0:1x1 ', '1,1:1x1 '],
      ['2,0:2x1 왼', '2,1:1x1 B1'],
      ['3,1:1x1 B2']
    ])
  })

  test('span이 표 칸을 넘는 표와 너비가 다른 열은 capability·코어 모두 막는다', async () => {
    const overflow = await openSource(directory, OVERFLOW)
    const overflowDocument = await decodeViewerDocument(overflow)
    expect(editingCapabilities(overflowDocument, caretAt(overflow, 'X1')).tableStructure.available).toBe(false)
    expect(() => planInsertTableRowAfter(overflow, caretAt(overflow, 'X1'))).toThrow('표 칸과 맞지 않습니다')

    const uneven = await openSource(directory, UNEVEN)
    const unevenDocument = await decodeViewerDocument(uneven)
    expect(editingCapabilities(unevenDocument, caretAt(uneven, 'V0')).tableStructure.available).toBe(false)
    expect(() => planInsertTableColumnAfter(uneven, caretAt(uneven, 'V0'))).toThrow('행마다 너비가 다른 열')
  })
})
