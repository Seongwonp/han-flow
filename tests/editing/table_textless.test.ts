import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { editingCapabilities, listEditingAnchorContexts } from '../../src/core/editing/editing_capability'
import { emptyParagraphAnchorId, objectCaretAnchorId } from '../../src/core/editing/empty_paragraph_anchor'
import { HwpxEditHistory } from '../../src/core/editing/history'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { EditorSelection } from '../../src/core/editing/selection'
import { findFirstSourceElement, getSourceAttribute, nearestSourceAncestor } from '../../src/core/editing/source_tree'
import {
  applyReplaceTableFragmentCommand,
  planDeleteTableColumn,
  planDeleteTableRow,
  planInsertTableColumnAfter,
  planInsertTableColumnBefore,
  planInsertTableRowAfter,
  planInsertTableRowBefore,
  PatchTableFragmentCommand
} from '../../src/core/editing/table_patch'
import { listHwpxEmptyParagraphAnchors, locateHwpxCaretParagraph, resolveHwpxCaretAnchor } from '../../src/core/editing/text_patch'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createTextlessTableHwpx, TEXTLESS_TABLE_ORDINALS } from '../fixtures/public/create_synthetic_hwpx'
import { createRoundTripHwpx } from '../fixtures/public/create_synthetic_hwpx'

// 2단계: 글자 칸(`hp:t`)이 하나도 없는 표(셀이 빈 문단·수식·그림만)의 행·열. 셀 문단의 합성 caret(빈 문단 `#hp:p:N:empty`, 개체 앞뒤
// `#hp:p:N:object-before|after`)을 기준 anchor로 쓴다. capability가 연 caret은 편집 코어도 받고(불일치 0), 실행 취소는 원래 bytes다.
const SECTION = 'Contents/section0.xml'
const { equation, firstEmpty, picture, secondEmpty } = TEXTLESS_TABLE_ORDINALS

const caret = (id: string): EditorSelection => ({ sectionPath: SECTION, anchorTextNodeId: id, anchorOffset: 0, focusTextNodeId: id, focusOffset: 0 })

/** 셀 caret 이름 → [anchor id, 원래 셀 행, 열, 셀 내용 종류]. */
const CARETS = {
  '수식 앞': [objectCaretAnchorId(SECTION, equation, 'before'), 0, 0, 'hp:equation'],
  '수식 뒤': [objectCaretAnchorId(SECTION, equation, 'after'), 0, 0, 'hp:equation'],
  '첫 빈 셀': [emptyParagraphAnchorId(SECTION, firstEmpty), 0, 1, undefined],
  '그림 앞': [objectCaretAnchorId(SECTION, picture, 'before'), 1, 0, 'hp:pic'],
  '그림 뒤': [objectCaretAnchorId(SECTION, picture, 'after'), 1, 0, 'hp:pic'],
  '둘째 빈 셀': [emptyParagraphAnchorId(SECTION, secondEmpty), 1, 1, undefined]
} as const
type CaretName = keyof typeof CARETS

/** caret이 가리키는 셀 문단의 셀 주소와 개체 종류(`hp:equation`·`hp:pic`, 빈 문단이면 undefined). */
function caretCell(source: HwpxSourcePackage, id: string): { row: number; column: number; object?: string } {
  const located = locateHwpxCaretParagraph(source, SECTION, id)
  if (!located) throw new Error(`caret 없음: ${id}`)
  const cell = nearestSourceAncestor(located.paragraph, 'hp:tc')!
  const address = findFirstSourceElement(cell, 'hp:cellAddr')!
  const object = ['hp:equation', 'hp:pic'].find((name) => findFirstSourceElement(located.paragraph, name))
  return {
    row: Number(getSourceAttribute(located.tree, address, 'rowAddr')),
    column: Number(getSourceAttribute(located.tree, address, 'colAddr')),
    ...(object ? { object } : {})
  }
}

function tableAttributes(source: HwpxSourcePackage): string {
  return source.readEntry(SECTION).toString('utf8').match(/rowCnt="\d+" colCnt="\d+"/)![0]
}

function applyAndUndo(source: HwpxSourcePackage, command: PatchTableFragmentCommand): HwpxSourcePackage {
  expect(() => assertReplayableTransaction({
    id: 't', baseRevision: source.revision, commands: [command], selectionBefore: undefined, selectionAfter: undefined,
    inputType: 'test', timestamp: 0
  } as never, source)).not.toThrow()
  const result = applyReplaceTableFragmentCommand(source, command)
  expect(result.changed).toBe(true)
  // 실행 취소 command의 기준 anchor(편집 뒤 caret)도 새 문서에서 찾을 수 있어야 한다.
  expect(resolveHwpxCaretAnchor(result.package, SECTION, result.inverse!.textNodeId)).toBeDefined()
  const restored = applyReplaceTableFragmentCommand(result.package, result.inverse!)
  expect(restored.package.readEntry(SECTION)).toEqual(source.readEntry(SECTION))
  return result.package
}

describe('글자 없는 표의 행·열(2단계)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-table-textless-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))
  let source: HwpxSourcePackage
  beforeAll(async () => {
    source = await HwpxSourcePackage.open(createTextlessTableHwpx(directory))
  })

  test('표 셀 합성 caret마다 capability가 행·열 command를 열고 편집 코어도 받는다(불일치 0)', async () => {
    const document = await decodeViewerDocument(source)
    const contexts = listEditingAnchorContexts(document).filter((context) => context.structure === 'TABLE_CELL_TEXT')
    expect(contexts.map((context) => context.textNodeId).sort()).toEqual(Object.values(CARETS).map(([id]) => id).sort())
    for (const context of contexts) {
      const selection = caret(context.textNodeId)
      expect({ id: context.textNodeId, state: editingCapabilities(document, selection).tableStructure })
        .toEqual({ id: context.textNodeId, state: { available: true } })
      for (const plan of [planInsertTableRowAfter, planInsertTableRowBefore, planInsertTableColumnAfter, planInsertTableColumnBefore, planDeleteTableRow, planDeleteTableColumn]) {
        expect(() => plan(source, selection)).not.toThrow()
      }
    }
  })

  test.each(Object.keys(CARETS) as CaretName[])('%s caret: 행·열 넣기 뒤 selection은 같은 셀 caret이고 실행 취소는 원래 bytes다', (name) => {
    const [id, row, column, object] = CARETS[name]
    const cases = [
      [planInsertTableRowAfter, 'rowCnt="3" colCnt="2"', row, column],
      [planInsertTableRowBefore, 'rowCnt="3" colCnt="2"', row + 1, column],
      [planInsertTableColumnAfter, 'rowCnt="2" colCnt="3"', row, column],
      [planInsertTableColumnBefore, 'rowCnt="2" colCnt="3"', row, column + 1]
    ] as const
    for (const [plan, attributes, nextRow, nextColumn] of cases) {
      const planned = plan(source, caret(id))
      const after = applyAndUndo(source, planned.command)
      expect(tableAttributes(after)).toBe(attributes)
      const { anchorTextNodeId, focusTextNodeId } = planned.selectionAfter
      expect(anchorTextNodeId).toBe(focusTextNodeId)
      // 합성 caret 종류(접미사)는 그대로이고 번호만 앞에 끼운 문단 수만큼 밀린다.
      expect(anchorTextNodeId.replace(/:\d+:/, ':N:')).toBe(id.replace(/:\d+:/, ':N:'))
      expect(caretCell(after, anchorTextNodeId)).toEqual({ row: nextRow, column: nextColumn, ...(object ? { object } : {}) })
      expect(planned.command.replacementTextNodeId ?? planned.command.textNodeId).toBe(anchorTextNodeId)
    }
  })

  test('새 행·열 셀은 글자 칸 없는 빈 문단이라 빈 문단 caret을 받는다(원래 표에 없던 hp:t를 더하지 않는다)', () => {
    const after = applyAndUndo(source, planInsertTableRowAfter(source, caret(CARETS['그림 앞'][0])).command)
    const xml = after.readEntry(SECTION).toString('utf8')
    expect(xml).not.toMatch(/<hp:tbl id="textless-table"[^]*<hp:t[ />][^]*<\/hp:tbl>/)
    expect(listHwpxEmptyParagraphAnchors(after, SECTION)).toHaveLength(4)
    const added = listHwpxEmptyParagraphAnchors(after, SECTION).filter((anchor) => caretCell(after, anchor.textNodeId).row === 2)
    expect(added.map((anchor) => caretCell(after, anchor.textNodeId).column)).toEqual([0, 1])
  })

  test('행·열 지우기 뒤 selection은 남은 셀의 첫 합성 caret이다', () => {
    const rowDeleted = planDeleteTableRow(source, caret(CARETS['수식 앞'][0]))
    const afterRow = applyAndUndo(source, rowDeleted.command)
    expect(tableAttributes(afterRow)).toBe('rowCnt="1" colCnt="2"')
    // 아래 행(그림 셀)의 첫 caret = 그림 앞 caret이 한 행 위로 올라온다.
    expect(rowDeleted.selectionAfter.anchorTextNodeId).toBe(objectCaretAnchorId(SECTION, picture - 2, 'before'))
    expect(caretCell(afterRow, rowDeleted.selectionAfter.anchorTextNodeId)).toEqual({ row: 0, column: 0, object: 'hp:pic' })

    const columnDeleted = planDeleteTableColumn(source, caret(CARETS['그림 뒤'][0]))
    const afterColumn = applyAndUndo(source, columnDeleted.command)
    expect(tableAttributes(afterColumn)).toBe('rowCnt="2" colCnt="1"')
    // 같은 행 오른쪽 셀(빈 셀)로 옮긴다. 지운 왼쪽 열 문단 둘만큼 번호가 줄어든다.
    expect(columnDeleted.selectionAfter.anchorTextNodeId).toBe(emptyParagraphAnchorId(SECTION, secondEmpty - 2))
    expect(caretCell(afterColumn, columnDeleted.selectionAfter.anchorTextNodeId)).toEqual({ row: 1, column: 0 })

    const lastColumn = planDeleteTableColumn(source, caret(CARETS['둘째 빈 셀'][0]))
    const afterLast = applyAndUndo(source, lastColumn.command)
    // 오른쪽 셀이 없으면 왼쪽 셀(그림)의 첫 caret으로 옮긴다.
    expect(lastColumn.selectionAfter.anchorTextNodeId).toBe(objectCaretAnchorId(SECTION, picture - 1, 'before'))
    expect(caretCell(afterLast, lastColumn.selectionAfter.anchorTextNodeId)).toEqual({ row: 1, column: 0, object: 'hp:pic' })
  })

  test('편집 history로 넣고 지우기를 이어 해도 실행 취소·다시 실행이 bytes를 되돌린다', () => {
    const original = source.readEntry(SECTION)
    const history = new HwpxEditHistory(source)
    history.setSelection(caret(CARETS['첫 빈 셀'][0]))
    const commit = (plan: { command: PatchTableFragmentCommand; selectionAfter: EditorSelection }, id: string) => {
      history.commit({
        id, baseRevision: history.package.revision, commands: [plan.command], selectionBefore: history.selection!,
        selectionAfter: plan.selectionAfter, inputType: id, timestamp: 0
      })
    }
    commit(planInsertTableColumnBefore(history.package, history.selection!), 'column-before')
    commit(planInsertTableRowBefore(history.package, history.selection!), 'row-before')
    commit(planDeleteTableRow(history.package, history.selection!), 'row-delete')
    const edited = history.package.readEntry(SECTION)
    expect(tableAttributes(history.package)).toBe('rowCnt="2" colCnt="3"')
    while (history.canUndo) history.undo()
    expect(history.package.readEntry(SECTION)).toEqual(original)
    expect(history.selection).toEqual(caret(CARETS['첫 빈 셀'][0]))
    while (history.canRedo) history.redo()
    expect(history.package.readEntry(SECTION)).toEqual(edited)
  })

  test('셀 안에 든 글자 없는 안쪽 표도 그 셀 caret으로 행·열을 편집한다', async () => {
    const roundTrip = await HwpxSourcePackage.open(createRoundTripHwpx(directory))
    const picture = (id: number) => `<hp:pic id="${id}"><hp:curSz width="200" height="200"/></hp:pic>`
    const cell = (column: number, body: string) =>
      `<hp:tc borderFillIDRef="3" header="0"><hp:subList vertAlign="CENTER"><hp:p id="${950 + column}" paraPrIDRef="0">${body}</hp:p></hp:subList>` +
      `<hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="3000" height="1000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/></hp:tc>`
    const inner = `<hp:tbl id="inner-textless" rowCnt="1" colCnt="2" pageBreak="CELL"><hp:sz width="6000" height="1000"/><hp:tr>` +
      cell(0, `<hp:run charPrIDRef="0">${picture(97)}</hp:run>`) + cell(1, `<hp:run charPrIDRef="0">${picture(98)}</hp:run>`) + '</hp:tr></hp:tbl>'
    const holder = `<hp:tbl id="holder" rowCnt="1" colCnt="1" pageBreak="CELL"><hp:sz width="9000" height="2000"/><hp:tr>` +
      `<hp:tc borderFillIDRef="3" header="0"><hp:subList vertAlign="CENTER"><hp:p id="960" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>바깥</hp:t>${inner}</hp:run></hp:p></hp:subList>` +
      '<hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="9000" height="2000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/></hp:tc></hp:tr></hp:tbl>'
    const xml = roundTrip.readEntry(SECTION).toString('utf8')
    const nested = roundTrip.withEntry(SECTION, Buffer.from(xml.replace('</hs:sec>', `<hp:p id="970" paraPrIDRef="0"><hp:run charPrIDRef="0">${holder}</hp:run></hp:p></hs:sec>`), 'utf8'))
    const document = await decodeViewerDocument(nested)
    const innerCarets = listEditingAnchorContexts(document).filter((context) => context.objectCaret && context.structure === 'TABLE_CELL_TEXT')
    expect(innerCarets).toHaveLength(4)
    const selection = caret(innerCarets[3].textNodeId)
    expect(editingCapabilities(document, selection).tableStructure).toEqual({ available: true })
    const plan = planInsertTableColumnAfter(nested, selection)
    const after = applyAndUndo(nested, plan.command)
    const afterXml = after.readEntry(SECTION).toString('utf8')
    expect(afterXml).toContain('<hp:tbl id="inner-textless" rowCnt="1" colCnt="3"')
    expect(afterXml).toContain('<hp:tbl id="holder" rowCnt="1" colCnt="1"')
    expect(caretCell(after, plan.selectionAfter.anchorTextNodeId)).toEqual({ row: 0, column: 1, object: 'hp:pic' })
  })
})
