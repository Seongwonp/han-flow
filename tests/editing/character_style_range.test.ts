import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { planCharacterStyleSelection } from '../../src/core/editing/character_style_range'
import { editableTextNodeIds } from '../../src/core/editing/find_replace'
import { HwpxEditHistory } from '../../src/core/editing/history'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { HwpxEditConflictError, listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { EditorSelection, EditTransaction } from '../../src/core/editing/transaction'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createSyntheticHwpx } from '../fixtures/public/create_synthetic_hwpx'

const sectionPath = 'Contents/section0.xml'
const headerPath = 'Contents/header.xml'
const id = (ordinal: number) => `${sectionPath}#hp:t:${ordinal}`

const cell = '<hp:tr><hp:tc borderFillIDRef="1"><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/>' +
  '<hp:cellSz width="3000" height="1000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/>' +
  '<hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>셀</hp:t></hp:run></hp:p></hp:subList></hp:tc></hp:tr>'

// hp:t 순번: 0 머리, 1 가나다, 2 라마바, 3 둘째문단, 4 셀(표 안), 5 표옆(표가 든 문단), 6 넷째
const section = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="20000" height="20000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr><hp:t>머리</hp:t></hp:run><hp:run charPrIDRef="0"><hp:t>가나다</hp:t></hp:run><hp:run charPrIDRef="0"><hp:t>라마바</hp:t></hp:run></hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>둘째문단</hp:t></hp:run></hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:tbl id="t1" rowCnt="1" colCnt="1"><hp:sz width="3000" height="1000"/>${cell}</hp:tbl><hp:t>표옆</hp:t></hp:run></hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>넷째</hp:t></hp:run></hp:p>
</hs:sec>`

function range(anchor: number, anchorOffset: number, focus: number, focusOffset: number): EditorSelection {
  return { sectionPath, anchorTextNodeId: id(anchor), anchorOffset, focusTextNodeId: id(focus), focusOffset }
}

function transactionOf(selection: EditorSelection, plan: ReturnType<typeof planCharacterStyleSelection>, revision: number): EditTransaction {
  return {
    id: 'style-range',
    baseRevision: revision,
    commands: plan.commands,
    selectionBefore: selection,
    selectionAfter: plan.selectionAfter,
    inputType: 'formatItalic',
    timestamp: 1
  }
}

/** selection이 가리키는 글자(문서 순서로 이은 것). */
function selectedText(source: HwpxSourcePackage, selection: EditorSelection): string {
  const anchors = listHwpxTextAnchors(source, sectionPath)
  const index = (textNodeId: string) => anchors.findIndex((anchor) => anchor.textNodeId === textNodeId)
  let [start, startOffset, end, endOffset] = [index(selection.anchorTextNodeId), selection.anchorOffset, index(selection.focusTextNodeId), selection.focusOffset]
  if (start > end || (start === end && startOffset > endOffset)) [start, startOffset, end, endOffset] = [end, endOffset, start, startOffset]
  return anchors.slice(start, end + 1).map((anchor, offset) =>
    anchor.text.slice(offset === 0 ? startOffset : 0, start + offset === end ? endOffset : undefined)).join('')
}

describe('여러 run·문단 글자 모양', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-style-range-'))
  const fixture = createSyntheticHwpx(directory)

  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  async function source(): Promise<HwpxSourcePackage> {
    const base = await HwpxSourcePackage.open(fixture)
    const header = base.readEntry(headerPath).toString('utf8').replace('<hh:charProperties>', '<hh:charProperties itemCnt="1">')
    return base.withEntry(headerPath, Buffer.from(header)).withEntry(sectionPath, Buffer.from(section))
  }

  test('같은 문단 여러 run은 선택 경계에서만 나누고 charPr 하나를 재사용하며 실행 취소가 원래 bytes로 돌아간다', async () => {
    const original = await source()
    const selection = range(1, 1, 2, 2)
    const plan = planCharacterStyleSelection(original, selection, { italic: true })
    expect(plan.summary).toEqual({ applied: 2, skipped: 0, reasons: {} })
    // 뒤 hp:t부터 적용한다(앞 분할이 뒤 순번을 밀지 않게).
    expect(plan.commands.map((command) => 'textNodeId' in command && command.textNodeId)).toEqual([id(2), id(1)])
    const transaction = transactionOf(selection, plan, original.revision)
    expect(() => assertReplayableTransaction(transaction, original)).not.toThrow()

    const history = new HwpxEditHistory(original)
    history.commitSynchronized(transaction)
    const edited = history.package
    const header = edited.readEntry(headerPath).toString('utf8')
    expect(header).toContain('<hh:charProperties itemCnt="2">')
    expect(header.match(/<hh:charPr\b/g)).toHaveLength(2)
    expect(edited.readEntry(sectionPath).toString('utf8')).toContain(
      '<hp:run charPrIDRef="0"><hp:t>가</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>나다</hp:t></hp:run>' +
      '<hp:run charPrIDRef="1"><hp:t>라마</hp:t></hp:run><hp:run charPrIDRef="0"><hp:t>바</hp:t></hp:run>'
    )
    expect(history.selection).toEqual(range(2, 0, 3, 2))
    expect(selectedText(edited, history.selection!)).toBe('나다라마')
    const projected = await decodeViewerDocument(edited)
    expect(projected.charStyles['1']?.italic).toBe(true)

    history.undo()
    expect(history.package.readEntry(headerPath)).toEqual(original.readEntry(headerPath))
    expect(history.package.readEntry(sectionPath)).toEqual(original.readEntry(sectionPath))
    expect(history.selection).toEqual(selection)
    history.redo()
    expect(history.package.readEntry(headerPath)).toEqual(edited.readEntry(headerPath))
    expect(history.package.readEntry(sectionPath)).toEqual(edited.readEntry(sectionPath))
  })

  test('문단을 넘는 범위는 표 안 글자와 표가 든 문단을 건너뛰어 세고, 거꾸로 선택한 방향을 유지한다', async () => {
    const original = await source()
    const document = await decodeViewerDocument(original)
    const selection = range(6, 1, 2, 1)
    const plan = planCharacterStyleSelection(original, selection, { bold: false }, editableTextNodeIds(document))
    expect(plan.summary).toEqual({ applied: 3, skipped: 2, reasons: { OBJECT_TEXT: 1, PARAGRAPH_HAS_OBJECT: 1 } })
    expect(plan.commands.map((command) => 'textNodeId' in command && [command.textNodeId, command.from, command.to]))
      .toEqual([[id(6), 0, 1], [id(3), 0, 4], [id(2), 1, 3]])

    const history = new HwpxEditHistory(original)
    history.commitSynchronized(transactionOf(selection, plan, original.revision))
    const xml = history.package.readEntry(sectionPath).toString('utf8')
    expect(xml).toContain('<hp:run charPrIDRef="0"><hp:t>라</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>마바</hp:t></hp:run>')
    expect(xml).toContain('<hp:run charPrIDRef="1"><hp:t>둘째문단</hp:t></hp:run>')
    expect(xml).toContain('<hp:t>셀</hp:t></hp:run></hp:p></hp:subList>')
    expect(xml).toContain('<hp:run charPrIDRef="0"><hp:tbl')
    expect(xml).toContain('<hp:run charPrIDRef="1"><hp:t>넷</hp:t></hp:run><hp:run charPrIDRef="0"><hp:t>째</hp:t></hp:run>')
    expect(history.selection).toEqual(range(7, 1, 3, 0))
    expect(selectedText(history.package, history.selection!)).toBe('마바둘째문단셀표옆넷')

    history.undo()
    expect(history.package.readEntry(headerPath)).toEqual(original.readEntry(headerPath))
    expect(history.package.readEntry(sectionPath)).toEqual(original.readEntry(sectionPath))
  })

  test('이미 같은 모양인 시작 조각은 나누지 않고 selection 순번을 그대로 둔다', async () => {
    const original = await source()
    const first = range(1, 1, 2, 2)
    const history = new HwpxEditHistory(original)
    history.commitSynchronized(transactionOf(first, planCharacterStyleSelection(original, first, { italic: true }), original.revision))
    // 지금: 1 가, 2 나다(기울임), 3 라마(기울임), 4 바
    const selection = range(2, 1, 4, 1)
    const plan = planCharacterStyleSelection(history.package, selection, { italic: true })
    expect(plan.selectionAfter).toEqual(selection)
    history.commitSynchronized({ ...transactionOf(selection, plan, history.package.revision), id: 'second' })
    expect(history.package.readEntry(sectionPath).toString('utf8')).toContain(
      '<hp:run charPrIDRef="1"><hp:t>나다</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>라마</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>바</hp:t></hp:run>'
    )
    expect(selectedText(history.package, history.selection!)).toBe('다라마바')
    history.undo()
    history.undo()
    expect(history.package.readEntry(headerPath)).toEqual(original.readEntry(headerPath))
    expect(history.package.readEntry(sectionPath)).toEqual(original.readEntry(sectionPath))
  })

  test('서로 다른 charPr run은 각자 새 정의를 붙이고 실행 취소가 붙인 순서의 반대로 header를 되돌린다', async () => {
    const base = await source()
    const header = base.readEntry(headerPath).toString('utf8')
      .replace('<hh:charProperties itemCnt="1">', '<hh:charProperties itemCnt="2">')
      .replace('</hh:charPr></hh:charProperties>', '</hh:charPr><hh:charPr id="1" height="1000" textColor="#000000"><hh:fontRef hangul="0"/></hh:charPr></hh:charProperties>')
    const original = base
      .withEntry(headerPath, Buffer.from(header))
      .withEntry(sectionPath, Buffer.from(section.replace('<hp:run charPrIDRef="0"><hp:t>라마바', '<hp:run charPrIDRef="1"><hp:t>라마바')))
    const selection = range(1, 0, 2, 3)
    const plan = planCharacterStyleSelection(original, selection, { height: 1500 })
    const history = new HwpxEditHistory(original)
    history.commitSynchronized(transactionOf(selection, plan, original.revision))
    const edited = history.package.readEntry(headerPath).toString('utf8')
    expect(edited).toContain('<hh:charProperties itemCnt="4">')
    expect(history.package.readEntry(sectionPath).toString('utf8')).toContain(
      '<hp:run charPrIDRef="3"><hp:t>가나다</hp:t></hp:run><hp:run charPrIDRef="2"><hp:t>라마바</hp:t></hp:run>'
    )
    expect(history.selection).toEqual(selection)
    history.undo()
    expect(history.package.readEntry(headerPath)).toEqual(original.readEntry(headerPath))
    expect(history.package.readEntry(sectionPath)).toEqual(original.readEntry(sectionPath))
  })

  test('바꿀 수 있는 글자가 없으면 건너뛴 사유와 함께 거부한다', async () => {
    const original = await source()
    const document = await decodeViewerDocument(original)
    const attempt = () => planCharacterStyleSelection(original, range(3, 4, 5, 2), { italic: true }, editableTextNodeIds(document))
    expect(attempt).toThrow(HwpxEditConflictError)
    expect(attempt).toThrow('선택 범위에 글자 모양을 바꿀 수 있는 글자가 없습니다. 건너뜀 2(표·글상자 안 글자 1, 개체가 든 문단 1)')
  })
})
