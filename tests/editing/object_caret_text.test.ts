import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ViewerDocument, ViewerParagraph } from '../../src/core/document/viewer_document'
import { editingCapabilities, listEditingAnchorContexts } from '../../src/core/editing/editing_capability'
import {
  emptyParagraphAnchorId,
  isBesideCaretAnchorId,
  isObjectCaretAnchorId,
  isSyntheticCaretAnchorId,
  isTableCaretAnchorId,
  objectCaretAnchorId,
  parseBesideCaretAnchorId,
  parseTableCaretAnchorId
} from '../../src/core/editing/empty_paragraph_anchor'
import { HwpxEditHistory } from '../../src/core/editing/history'
import { planSplitParagraph } from '../../src/core/editing/paragraph_patch'
import { planReplaceSelection } from '../../src/core/editing/range_edit'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { createEditorSelection, EditorSelection } from '../../src/core/editing/selection'
import { applyCharacterStyleCommand, applyParagraphStyleCommand } from '../../src/core/editing/style_patch'
import { parseSourceTree } from '../../src/core/editing/source_tree'
import { besideCaretTarget, tableCaretTarget } from '../../src/core/editing/table_caret'
import { planInsertTableRowAfter } from '../../src/core/editing/table_patch'
import {
  applyReplaceTextCommand,
  HwpxEditConflictError,
  listHwpxObjectCaretAnchors,
  listHwpxTableCaretAnchors,
  resolveHwpxCaretAnchor
} from '../../src/core/editing/text_patch'
import { applyEditTransaction, EditTransaction } from '../../src/core/editing/transaction'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createObjectOnlyParagraphHwpx, OBJECT_ONLY_ORDINALS } from '../fixtures/public/create_synthetic_hwpx'

const sectionPath = 'Contents/section0.xml'

function caret(textNodeId: string, offset = 0): EditorSelection {
  return createEditorSelection(sectionPath, textNodeId, offset)
}

function typing(source: HwpxSourcePackage, id: string, textNodeId: string, offset: number, insert: string, timestamp = 1): EditTransaction {
  return {
    id,
    baseRevision: source.revision,
    commands: [{ type: 'replace-text', sectionPath, textNodeId, from: offset, to: offset, insert }],
    selectionBefore: caret(textNodeId, offset),
    selectionAfter: caret(textNodeId, offset + insert.length),
    inputType: 'insertText',
    timestamp
  }
}

/** 본문·표 셀(깊이 무관) 문단 가운데 이 anchor를 품은 문단. */
function paragraphWith(document: ViewerDocument, textNodeId: string): ViewerParagraph | undefined {
  const visit = (paragraphs: readonly ViewerParagraph[]): ViewerParagraph | undefined => {
    for (const paragraph of paragraphs) {
      if (paragraph.content.some((item) => item.type === 'text' && item.sourceAnchor?.textNodeId === textNodeId)) return paragraph
      for (const item of paragraph.content) {
        if (item.type !== 'table') continue
        for (const row of item.rows) for (const cell of row.cells) {
          const found = visit(cell.paragraphs)
          if (found) return found
        }
      }
    }
    return undefined
  }
  return visit(document.sections[0].blocks)
}

const shape = (paragraph: ViewerParagraph) =>
  paragraph.content.map((item) => item.type === 'text' ? (item.text || item.sourceAnchor!.textNodeId.split(':').pop()) : item.type)

const access = (tree: ReturnType<typeof parseSourceTree>) => ({
  elementName: (node: (typeof tree.children)[number]) => node.kind === 'element' ? node.name : undefined,
  children: (node: (typeof tree.children)[number]) => node.kind === 'element' ? node.children : [],
  isBlank: () => true
})

const OBJECT_SOURCE = /<hp:(?:equation|pic) id="\d+"[\s\S]*?<\/hp:(?:equation|pic)>/g

describe('수식·그림만 든 문단의 개체 앞·뒤 합성 caret(2단계)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-object-caret-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('합성 anchor id는 표·빈 문단·hp:t anchor와 겹치지 않는 고정 형식이다', () => {
    const id = objectCaretAnchorId(sectionPath, 4, 'before')
    expect(id).toBe('Contents/section0.xml#hp:p:4:object-before')
    expect(parseBesideCaretAnchorId(objectCaretAnchorId(sectionPath, 4, 'after'))).toEqual({ sectionPath, paragraphOrdinal: 4, side: 'after', kind: 'object' })
    expect(parseTableCaretAnchorId(id)).toBeUndefined()
    expect(isTableCaretAnchorId(id)).toBe(false)
    expect(isObjectCaretAnchorId(id)).toBe(true)
    expect(isObjectCaretAnchorId(`${sectionPath}#hp:p:4:table-before`)).toBe(false)
    expect(isObjectCaretAnchorId(`${sectionPath}#hp:p:04:object-before`)).toBe(false)
    expect(isObjectCaretAnchorId(`${sectionPath}#hp:p:4:object-middle`)).toBe(false)
    expect(isBesideCaretAnchorId(id)).toBe(true)
    expect(isSyntheticCaretAnchorId(id)).toBe(true)
  })

  test.each([
    ['수식만 든 run', '<hp:p><hp:run><hp:equation/></hp:run><hp:linesegarray/></hp:p>'],
    ['그림만 든 run', '<hp:p><hp:run><hp:pic/></hp:run></hp:p>'],
    ['run 둘에 나뉜 수식·그림', '<hp:p><hp:run><hp:equation/></hp:run><hp:run><hp:pic/></hp:run></hp:p>'],
    ['구역 정의 뒤 수식', '<hp:p><hp:run><hp:secPr/><hp:ctrl><hp:colPr/></hp:ctrl><hp:equation/></hp:run></hp:p>']
  ])('규칙: %s는 개체 anchor 문단이다', (_label, xml) => {
    const tree = parseSourceTree(xml)
    expect(besideCaretTarget(tree.children[0], access(tree), { table: true, objects: true })).toMatchObject({ kind: 'object', before: true, after: true })
    // 표 caret만 보는 규칙(기존 `tableCaretTarget`)은 개체 문단을 보지 않는다.
    expect(tableCaretTarget(tree.children[0], access(tree))).toBeUndefined()
    expect(besideCaretTarget(tree.children[0], access(tree), { table: true, objects: false })).toBeUndefined()
  })

  test.each([
    ['수식 앞 글자', '<hp:p><hp:run><hp:t>앞</hp:t><hp:equation/></hp:run></hp:p>'],
    ['그림 뒤 빈 hp:t', '<hp:p><hp:run><hp:pic/><hp:t/></hp:run></hp:p>'],
    ['표와 수식', '<hp:p><hp:run><hp:tbl/><hp:equation/></hp:run></hp:p>'],
    ['각주 control', '<hp:p><hp:run><hp:equation/><hp:ctrl><hp:footNote/></hp:ctrl></hp:run></hp:p>'],
    ['필드 control', '<hp:p><hp:run><hp:ctrl><hp:fieldBegin/></hp:ctrl><hp:pic/></hp:run></hp:p>'],
    ['문단 직속 수식', '<hp:p><hp:equation/></hp:p>'],
    ['모르는 개체', '<hp:p><hp:run><hp:video/></hp:run></hp:p>']
  ])('규칙: %s는 개체 anchor 문단이 아니다', (_label, xml) => {
    const tree = parseSourceTree(xml)
    expect(besideCaretTarget(tree.children[0], access(tree), { table: true, objects: true })).toBeUndefined()
  })

  test('개체만 든 본문·셀 문단에 앞·뒤 caret을 열고 decoder와 편집 코어 목록·글자 모양이 같다', async () => {
    const source = await HwpxSourcePackage.open(createObjectOnlyParagraphHwpx(directory))
    const anchors = listHwpxObjectCaretAnchors(source, sectionPath)
    const { equation, picture, twoEquations, cellEquation } = OBJECT_ONLY_ORDINALS
    expect(anchors.map((anchor) => [anchor.paragraphOrdinal, anchor.objectSide])).toEqual([
      [equation, 'before'], [equation, 'after'], [picture, 'before'], [picture, 'after'],
      [twoEquations, 'before'], [twoEquations, 'after'], [cellEquation, 'before'], [cellEquation, 'after']
    ])
    expect(anchors.every((anchor) => anchor.charStyleId === '0' && anchor.text === '' && anchor.tableSide === undefined)).toBe(true)
    // 표만 든 본문 문단(5)은 그대로 표 caret이다.
    expect(listHwpxTableCaretAnchors(source, sectionPath).map((anchor) => anchor.paragraphOrdinal)).toEqual([5, 5])

    const document = await decodeViewerDocument(source)
    const decoded = new Map<string, string>()
    const visit = (paragraph: ViewerParagraph): void => {
      for (const item of paragraph.content) {
        if (item.type === 'text' && isObjectCaretAnchorId(item.sourceAnchor?.textNodeId)) decoded.set(item.sourceAnchor!.textNodeId, item.charStyleId)
        if (item.type === 'table') item.rows.forEach((row) => row.cells.forEach((cell) => cell.paragraphs.forEach(visit)))
      }
    }
    document.sections[0].blocks.forEach(visit)
    expect(decoded).toEqual(new Map(anchors.map((anchor) => [anchor.textNodeId, anchor.charStyleId])))

    const at = (ordinal: number) => paragraphWith(document, objectCaretAnchorId(sectionPath, ordinal, 'before'))!
    expect(shape(at(equation))).toEqual(['object-before', 'object-placeholder', 'object-after'])
    expect(shape(at(picture))).toEqual(['object-before', 'image', 'object-after'])
    expect(shape(at(twoEquations))).toEqual(['object-before', 'object-placeholder', 'object-placeholder', 'object-after'])
    expect(shape(at(cellEquation))).toEqual(['object-before', 'object-placeholder', 'object-after'])
    // Enter를 받는 anchor(`structureSplit`)에 두 caret이 모두 든다.
    expect(at(equation).structureSplit?.texts).toEqual([objectCaretAnchorId(sectionPath, equation, 'before'), objectCaretAnchorId(sectionPath, equation, 'after')])
  })

  test('capability는 첫 입력·Enter만 열고 글자·문단 모양·각주·행열은 막으며, 연 것은 편집 코어도 받는다(불일치 0)', async () => {
    const source = await HwpxSourcePackage.open(createObjectOnlyParagraphHwpx(directory, 'capability.hwpx'))
    const document = await decodeViewerDocument(source)
    const contexts = listEditingAnchorContexts(document).filter((context) => context.objectCaret)
    expect(contexts.map((context) => [context.textNodeId.split('#')[1], context.structure])).toEqual([
      ['hp:p:1:object-before', 'TOP_LEVEL_TEXT'], ['hp:p:1:object-after', 'TOP_LEVEL_TEXT'],
      ['hp:p:3:object-before', 'TOP_LEVEL_TEXT'], ['hp:p:3:object-after', 'TOP_LEVEL_TEXT'],
      ['hp:p:4:object-before', 'TOP_LEVEL_TEXT'], ['hp:p:4:object-after', 'TOP_LEVEL_TEXT'],
      ['hp:p:7:object-before', 'TABLE_CELL_TEXT'], ['hp:p:7:object-after', 'TABLE_CELL_TEXT']
    ])
    // 개체 앞·뒤 caret은 범위 scope가 따로라 개체를 사이에 둔 범위를 만들지 않는다.
    expect(new Set(contexts.slice(0, 2).map((context) => context.rangeScope)).size).toBe(2)
    for (const context of contexts) {
      const capability = editingCapabilities(document, caret(context.textNodeId))
      expect(capability.text).toEqual({ available: true })
      expect(capability.paragraphStructure).toEqual({ available: true })
      expect(capability.characterStyle).toEqual({ available: false, reason: 'PARAGRAPH_HAS_OBJECT' })
      expect(capability.paragraphStyle).toEqual({ available: false, reason: 'PARAGRAPH_HAS_OBJECT' })
      expect(capability.footnote.available).toBe(false)
      // 표 셀 개체 caret은 표 행·열 command의 기준이 된다(글자 없는 표, 2단계). 연 것은 편집 코어도 받는다.
      expect(capability.tableStructure.available).toBe(context.structure === 'TABLE_CELL_TEXT')
      if (capability.tableStructure.available) expect(() => planInsertTableRowAfter(source, caret(context.textNodeId))).not.toThrow()
      expect(() => applyReplaceTextCommand(source, { type: 'replace-text', revision: source.revision, sectionPath, textNodeId: context.textNodeId, from: 0, to: 0, insert: '가' }))
        .not.toThrow()
      expect(() => planSplitParagraph(source, caret(context.textNodeId))).not.toThrow()
    }
    // 앞·뒤 caret을 잇는 범위는 capability도 코어도 받지 않는다.
    const range = { sectionPath, anchorTextNodeId: contexts[0].textNodeId, anchorOffset: 0, focusTextNodeId: contexts[1].textNodeId, focusOffset: 0 }
    expect(editingCapabilities(document, range).text.available).toBe(false)
    expect(() => planReplaceSelection(source, range, '가')).toThrow(HwpxEditConflictError)
  })

  test.each([
    ['수식 앞', OBJECT_ONLY_ORDINALS.equation, 'before'],
    ['수식 뒤', OBJECT_ONLY_ORDINALS.equation, 'after'],
    ['그림 앞', OBJECT_ONLY_ORDINALS.picture, 'before'],
    ['그림 뒤', OBJECT_ONLY_ORDINALS.picture, 'after'],
    ['수식 둘 앞', OBJECT_ONLY_ORDINALS.twoEquations, 'before'],
    ['수식 둘 뒤', OBJECT_ONLY_ORDINALS.twoEquations, 'after'],
    ['셀 수식 앞', OBJECT_ONLY_ORDINALS.cellEquation, 'before'],
    ['셀 수식 뒤', OBJECT_ONLY_ORDINALS.cellEquation, 'after']
  ] as const)('%s caret 입력은 개체 옆에 hp:t를 만들고 개체는 그대로 두며 undo·redo가 bytes를 되돌린다', async (_label, ordinal, side) => {
    const source = await HwpxSourcePackage.open(createObjectOnlyParagraphHwpx(directory, `type-${ordinal}-${side}.hwpx`))
    const original = source.readEntry(sectionPath)
    const objects = original.toString('utf8').match(OBJECT_SOURCE)!
    const target = objectCaretAnchorId(sectionPath, ordinal, side)
    expect(resolveHwpxCaretAnchor(source, sectionPath, target)).toMatchObject({ text: '', emptyParagraph: true, objectSide: side })
    const history = new HwpxEditHistory(source)
    history.setSelection(caret(target))
    const first = history.commit(typing(source, 'type-1', target, 0, '식'))
    const moved = history.selection!
    expect(moved.focusTextNodeId).toMatch(/#hp:t:\d+$/)
    expect(moved).toEqual(first.selectionAfter)
    history.commit(typing(history.package, 'type-2', moved.focusTextNodeId, 1, ' 설명', 2))
    // 첫 입력과 이어 친 입력은 한 번에 되돌린다.
    expect(history.stats().undoEntries).toBe(1)
    const edited = history.package.readEntry(sectionPath).toString('utf8')
    expect(edited.length).toBe(original.toString('utf8').length + '<hp:t>식 설명</hp:t>'.length)
    // 개체 원문은 하나도 바뀌지 않고, 새 글자는 첫 개체 바로 앞(또는 마지막 개체 바로 뒤)에 있다.
    expect(edited.match(OBJECT_SOURCE)).toEqual(objects)
    const paragraphObjects = ordinal === OBJECT_ONLY_ORDINALS.twoEquations
      ? objects.filter((object) => /id="810[34]"/.test(object))
      : objects.filter((object) => object.includes(`id="${{ 1: 8101, 3: 8102, 7: 8105 }[ordinal as 1 | 3 | 7]}"`))
    expect(edited).toContain(side === 'before'
      ? `<hp:t>식 설명</hp:t>${paragraphObjects[0]}`
      : `${paragraphObjects[paragraphObjects.length - 1]}<hp:t>식 설명</hp:t>`)

    // 새 글자는 일반 개체 문단 글자: 합성 caret은 사라지고(이 문단에 글자가 생겼다) Enter는 계속 받는다.
    const projected = await decodeViewerDocument(history.package)
    const paragraph = paragraphWith(projected, moved.focusTextNodeId)!
    expect(paragraph.content.some((item) => item.type === 'text' && isObjectCaretAnchorId(item.sourceAnchor?.textNodeId))).toBe(false)
    const capability = editingCapabilities(projected, caret(moved.focusTextNodeId, 4))
    expect(capability.focus?.objectCaret).toBeUndefined()
    expect(capability.paragraphStructure).toEqual({ available: true })
    expect(() => planSplitParagraph(history.package, caret(moved.focusTextNodeId, 4))).not.toThrow()

    const undone = history.undo()!
    expect(history.package.readEntry(sectionPath)).toEqual(original)
    expect(undone.selection).toEqual(caret(target))
    history.redo()
    expect(history.package.readEntry(sectionPath).toString('utf8')).toBe(edited)
    history.undo()
    expect(history.package.readEntry(sectionPath)).toEqual(original)
  })

  test.each([
    [OBJECT_ONLY_ORDINALS.equation, 'before'],
    [OBJECT_ONLY_ORDINALS.equation, 'after'],
    [OBJECT_ONLY_ORDINALS.picture, 'after'],
    [OBJECT_ONLY_ORDINALS.twoEquations, 'before'],
    [OBJECT_ONLY_ORDINALS.cellEquation, 'before'],
    [OBJECT_ONLY_ORDINALS.cellEquation, 'after']
  ] as const)('문단 %s의 개체 %s caret Enter는 개체 문단을 바이트 그대로 두고 빈 문단 하나를 더하며 undo·redo가 bytes를 되돌린다', async (ordinal, side) => {
    const source = await HwpxSourcePackage.open(createObjectOnlyParagraphHwpx(directory, `enter-${ordinal}-${side}.hwpx`))
    const original = source.readEntry(sectionPath)
    const target = objectCaretAnchorId(sectionPath, ordinal, side)
    const plan = planSplitParagraph(source, caret(target))
    const paragraph = plan.command.expectedFragment
    expect(paragraph).toMatch(/<hp:(?:equation|pic) id=/)
    const inserted = side === 'before'
      ? plan.command.replacementFragment.slice(0, -paragraph.length)
      : plan.command.replacementFragment.slice(paragraph.length)
    expect(plan.command.replacementFragment).toBe(side === 'before' ? inserted + paragraph : paragraph + inserted)
    // 새 문단: 문단 모양은 그대로, 새 id, 개체 run 글자 모양의 빈 run 하나, 줄 배치 cache 없음. 개체는 복제하지 않는다.
    expect(inserted).toMatch(/^<hp:p [^>]*><hp:run charPrIDRef="0"\/><\/hp:p>$/)
    // 앞에 넣으면 caret은 다시 개체 앞(문단 번호 +1), 뒤에 넣으면 새 빈 문단이다.
    expect(plan.selectionAfter).toEqual(caret(side === 'before'
      ? objectCaretAnchorId(sectionPath, ordinal + 1, 'before')
      : emptyParagraphAnchorId(sectionPath, ordinal + 1)))
    const history = new HwpxEditHistory(source)
    history.setSelection(caret(target))
    const transaction: EditTransaction = { id: 'enter', baseRevision: source.revision, commands: [plan.command], selectionBefore: caret(target), selectionAfter: plan.selectionAfter, inputType: 'insertParagraph', timestamp: 1 }
    // 개체 문단 fragment는 복구 기록 version 8부터 받는다(지금 version 9).
    expect(() => assertReplayableTransaction(transaction, source, 9)).not.toThrow()
    history.commit(transaction)
    const edited = history.package.readEntry(sectionPath).toString('utf8')
    expect(edited.length).toBe(original.toString('utf8').length + inserted.length)
    expect(edited).toContain(paragraph)
    expect(resolveHwpxCaretAnchor(history.package, sectionPath, plan.selectionAfter.focusTextNodeId)).toBeDefined()
    // 새 caret에서 이어 친 글자도 받는다.
    const next = applyEditTransaction(history.package, typing(history.package, 'after-enter', plan.selectionAfter.focusTextNodeId, 0, '가'))
    expect(next.package.readEntry(sectionPath).toString('utf8')).toContain('<hp:t>가</hp:t>')
    expect(history.undo()?.selection).toEqual(caret(target))
    expect(history.package.readEntry(sectionPath)).toEqual(original)
    history.redo()
    expect(history.package.readEntry(sectionPath).toString('utf8')).toBe(edited)
    history.undo()
    expect(history.package.readEntry(sectionPath)).toEqual(original)
  })

  test('개체 caret은 0 위치 caret만 받고 글자·문단 모양을 거부하며, 글자가 있는 개체 문단에는 열지 않는다', async () => {
    const source = await HwpxSourcePackage.open(createObjectOnlyParagraphHwpx(directory, 'reject.hwpx'))
    const target = objectCaretAnchorId(sectionPath, OBJECT_ONLY_ORDINALS.equation, 'after')
    expect(() => applyEditTransaction(source, { ...typing(source, 'bad', target, 0, '가'), selectionBefore: caret(target, 1) }))
      .toThrow(HwpxEditConflictError)
    expect(() => applyCharacterStyleCommand(source, { type: 'apply-character-style', sectionPath, textNodeId: target, bold: true }))
      .toThrow(HwpxEditConflictError)
    expect(() => applyParagraphStyleCommand(source, { type: 'apply-paragraph-style', sectionPath, textNodeId: target, align: 'CENTER' }))
      .toThrow(HwpxEditConflictError)
    // 글자 문단·표 문단의 개체 caret id와 표 caret id를 개체 문단에 쓴 것은 찾지 못한다.
    expect(resolveHwpxCaretAnchor(source, sectionPath, objectCaretAnchorId(sectionPath, 2, 'before'))).toBeUndefined()
    expect(resolveHwpxCaretAnchor(source, sectionPath, objectCaretAnchorId(sectionPath, 5, 'before'))).toBeUndefined()
    expect(resolveHwpxCaretAnchor(source, sectionPath, `${sectionPath}#hp:p:1:table-before`)).toBeUndefined()
    expect(planReplaceSelection(source, caret(target), '가').commands).toEqual([
      { type: 'replace-text', sectionPath, textNodeId: target, from: 0, to: 0, insert: '가' }
    ])
  })

  test('복구 기록 replay 검사는 개체 앞·뒤 anchor 글자 command를 받고 실행 취소 전용 option·다른 section anchor는 거부한다', async () => {
    const source = await HwpxSourcePackage.open(createObjectOnlyParagraphHwpx(directory, 'replay.hwpx'))
    const target = objectCaretAnchorId(sectionPath, OBJECT_ONLY_ORDINALS.picture, 'before')
    const transaction = typing(source, 'replay', target, 0, '가')
    expect(() => assertReplayableTransaction(transaction, source)).not.toThrow()
    const command = transaction.commands[0] as Extract<EditTransaction['commands'][number], { type: 'replace-text' }>
    for (const forged of [
      { ...command, removeCreatedText: {} },
      { ...command, insertSource: '가' },
      { ...command, restoreSelfClosingTag: '<hp:t/>' },
      { ...command, textNodeId: 'Contents/section1.xml#hp:p:3:object-before' },
      { ...command, textNodeId: `${sectionPath}#hp:p:3:object-middle` }
    ]) {
      expect(() => assertReplayableTransaction({ ...transaction, commands: [forged] }, source)).toThrow(HwpxEditConflictError)
    }
  })
})
