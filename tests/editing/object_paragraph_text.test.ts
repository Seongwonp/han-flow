import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { ViewerDocument, ViewerParagraph } from '../../src/core/document/viewer_document'
import { planCharacterStyleSelection } from '../../src/core/editing/character_style_range'
import {
  EditingAnchorContext,
  editingCapabilities,
  listEditingAnchorContexts,
  objectParagraphRangeScopes,
  objectParagraphTexts
} from '../../src/core/editing/editing_capability'
import { editableTextNodeIds, planReplaceAll } from '../../src/core/editing/find_replace'
import { HwpxEditHistory } from '../../src/core/editing/history'
import { planSplitParagraph } from '../../src/core/editing/paragraph_patch'
import { planReplaceSelection } from '../../src/core/editing/range_edit'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { createEditorSelection, EditorSelection } from '../../src/core/editing/selection'
import { applyCharacterStyleCommand } from '../../src/core/editing/style_patch'
import { HwpxEditConflictError } from '../../src/core/editing/text_patch'
import { applyEditTransaction, EditCommand, EditTransaction } from '../../src/core/editing/transaction'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createObjectParagraphHwpx, OBJECT_PARAGRAPH_TEXTS as T } from '../fixtures/public/create_synthetic_hwpx'

const sectionPath = 'Contents/section0.xml'

const caret = (textNodeId: string, offset = 0): EditorSelection => createEditorSelection(sectionPath, textNodeId, offset)
const range = (anchor: string, anchorOffset: number, focus: string, focusOffset: number): EditorSelection => ({
  sectionPath,
  anchorTextNodeId: anchor,
  anchorOffset,
  focusTextNodeId: focus,
  focusOffset
})

function transaction(source: HwpxSourcePackage, id: string, commands: EditCommand[], before: EditorSelection, after = before): EditTransaction {
  return { id, baseRevision: source.revision, commands, selectionBefore: before, selectionAfter: after, inputType: 'insertText', timestamp: 1 }
}

/** 그림 element 원문(문서 안 모든 `hp:pic`). 편집 전후 바이트가 같아야 한다. */
const pictures = (xml: string) => xml.match(/<hp:pic\b[\s\S]*?<\/hp:pic>/g) ?? []
const tables = (xml: string) => xml.match(/<hp:tbl id="inner-object-table"[\s\S]*?<\/hp:tbl>/g) ?? []

describe('표·그림이 든 문단의 글자 편집(S1)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-object-paragraph-'))
  const fixture = createObjectParagraphHwpx(directory)
  let source: HwpxSourcePackage
  let document: ViewerDocument
  let contexts: EditingAnchorContext[]
  const byText = (text: string) => {
    const context = contexts.find((candidate) => candidate.text === text)
    if (!context) throw new Error(`anchor 없음: ${text}`)
    return context
  }
  const block = (index: number): ViewerParagraph => document.sections[0].blocks[index]

  beforeAll(async () => {
    source = await HwpxSourcePackage.open(fixture)
    document = await decodeViewerDocument(source)
    contexts = listEditingAnchorContexts(document)
  })
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('decoder는 그림·표 옆 hp:t에 source anchor를 붙이고, 개체 문단 판정은 표·그림과 anchor 있는 글자만 받는다', () => {
    const image = block(1)
    expect(image.content.map((item) => item.type)).toEqual(['text', 'image', 'text'])
    expect(image.content.filter((item) => item.type === 'text').every((item) => item.type === 'text' && item.sourceAnchor)).toBe(true)
    expect(objectParagraphTexts(image)?.map((text) => text.text)).toEqual([T.imageLead, T.imageTail])
    expect(objectParagraphTexts(block(2))?.map((text) => text.text)).toEqual([''])
    expect(objectParagraphTexts(block(4))?.map((text) => text.text)).toEqual([T.mixedLead, T.mixedTail])
    // 개체가 없는 문단, anchor 없는 글자(탭 control)가 든 문단은 개체 문단이 아니다.
    expect(objectParagraphTexts(block(0))).toBeUndefined()
    expect(objectParagraphTexts({ ...image, content: [...image.content, { type: 'text', text: '\t', charStyleId: '0' }] })).toBeUndefined()
  })

  test('capability는 개체 문단 글자를 열고 개체를 사이에 둔 글자는 범위 scope를 나눈다', () => {
    const lead = byText(T.imageLead)
    const tail = byText(T.imageTail)
    // Enter는 caret마다 열고(2단계 B) 그림 문단의 경계 병합은 막는다.
    expect(lead).toMatchObject({ structure: 'TOP_LEVEL_TEXT', objectParagraph: true })
    expect(lead.structureGate).toEqual({ mergePrevious: 'PARAGRAPH_HAS_OBJECT', mergeNext: 'PARAGRAPH_HAS_OBJECT' })
    expect(lead.tableParagraph).toBeUndefined()
    expect(lead.rangeScope).toBe(`${sectionPath}:object-paragraph:${block(1).id}:0`)
    expect(tail.rangeScope).toBe(`${sectionPath}:object-paragraph:${block(1).id}:1`)
    // 그림 뒤 빈 hp:t도 입력 칸이다.
    const empty = contexts.find((context) => context.paragraphId === block(2).id)!
    expect(empty).toMatchObject({ text: '', objectParagraph: true })
    // 개체를 사이에 두지 않은 run 둘은 같은 scope(여러 run 범위 가능).
    expect(byText(T.runFirst).rangeScope).toBe(byText(T.runSecond).rangeScope)
    // 표와 그림이 함께 든 문단(표 앞·뒤 caret 규칙 밖)도 연다. 표가 들었으므로 표 문단 규칙이다.
    expect(byText(T.mixedLead)).toMatchObject({ tableParagraph: true })
    expect(byText(T.mixedLead).structureGate).toEqual({ mergePrevious: 'TABLE_PARAGRAPH', mergeNext: 'TABLE_PARAGRAPH' })
    expect(byText(T.mixedLead).rangeScope).not.toBe(byText(T.mixedTail).rangeScope)
    expect(byText(T.outerCell).structure).toBe('TABLE_CELL_TEXT')
    // 셀 문단에 든 안쪽 표·그림 옆 글자
    expect(byText(T.cellLead)).toMatchObject({ structure: 'TABLE_CELL_TEXT', tableParagraph: true, cellStructureEditable: false })
    expect(byText(T.cellLead).rangeScope).not.toBe(byText(T.cellTail).rangeScope)
    expect(byText(T.innerCell).structure).toBe('TABLE_CELL_TEXT')
    expect(byText(T.cellImageLead)).toMatchObject({ structure: 'TABLE_CELL_TEXT', objectParagraph: true })
    // capability와 renderer가 같은 함수로 scope를 얻는다.
    expect(objectParagraphRangeScopes(sectionPath, block(1))).toEqual([lead.rangeScope, tail.rangeScope])
  })

  test('그림 문단은 글자·글자 모양·문단 모양·Enter를 열고 각주·개체를 넘는 범위는 막는다', () => {
    const lead = byText(T.imageLead)
    const tail = byText(T.imageTail)
    const capabilities = editingCapabilities(document, caret(lead.textNodeId, 2))
    expect(capabilities.text.available).toBe(true)
    expect(capabilities.characterStyle.available).toBe(true)
    expect(capabilities.paragraphStyle.available).toBe(true)
    expect(capabilities.paragraphStructure).toEqual({ available: true })
    expect(capabilities.footnote).toEqual({ available: false, reason: 'FOOTNOTE_POSITION' })
    expect(editingCapabilities(document, range(lead.textNodeId, 1, tail.textNodeId, 1)).text)
      .toEqual({ available: false, reason: 'CROSS_STRUCTURE_SELECTION' })
    expect(editingCapabilities(document, range(byText(T.runFirst).textNodeId, 1, byText(T.runSecond).textNodeId, 1)).text.available).toBe(true)
    // 표가 든 문단(셀 포함)은 표 문단 규칙: 글자만, 글자 모양은 막는다.
    for (const text of [T.mixedLead, T.cellLead]) {
      const table = editingCapabilities(document, caret(byText(text).textNodeId, 1))
      expect(table.text.available).toBe(true)
      expect(table.characterStyle).toEqual({ available: false, reason: 'TABLE_PARAGRAPH' })
    }
    expect(editingCapabilities(document, caret(byText(T.cellImageLead).textNodeId, 1)).characterStyle.available).toBe(true)
  })

  test('그림 옆 글자 입력·지우기는 그림 원문을 바이트 그대로 두고 실행 취소하면 원래 bytes로 돌아간다', async () => {
    const original = source.readEntry(sectionPath)
    const originalXml = original.toString('utf8')
    const history = new HwpxEditHistory(source)
    const typed: EditTransaction[] = []
    const commit = (id: string, textNodeId: string, from: number, to: number, insert: string) => {
      const forward = transaction(history.package, id, [{ type: 'replace-text', sectionPath, textNodeId, from, to, insert }], caret(textNodeId, from), caret(textNodeId, from + insert.length))
      expect(() => assertReplayableTransaction(forward, history.package)).not.toThrow()
      typed.push(forward)
      history.setSelection(forward.selectionBefore)
      history.commit({ ...forward, timestamp: typed.length * 10_000 })
    }
    commit('lead', byText(T.imageLead).textNodeId, T.imageLead.length, T.imageLead.length, '가')
    commit('tail', byText(T.imageTail).textNodeId, 0, 2, '')
    commit('cell', byText(T.cellTail).textNodeId, 0, 0, '나')
    const emptyId = contexts.find((context) => context.paragraphId === block(2).id)!.textNodeId
    commit('empty', emptyId, 0, 0, '다')
    const edited = history.package.readEntry(sectionPath).toString('utf8')
    expect(pictures(edited)).toEqual(pictures(originalXml))
    expect(pictures(edited)).toHaveLength(5)
    expect(tables(edited)).toEqual(tables(originalXml))
    expect(edited).toContain(`<hp:t>${T.imageLead}가</hp:t><hp:pic id="8001"`)
    expect(edited).toContain(`</hp:pic><hp:t>${T.imageTail.slice(2)}</hp:t>`)
    expect(edited).toContain('</hp:pic><hp:t>다</hp:t>')
    const projected = await decodeViewerDocument(history.package)
    expect(projected.sections[0].blocks[1].content.map((item) => item.type)).toEqual(['text', 'image', 'text'])
    // 그림 앞 글자 사이 Enter(2단계 B): 그림은 뒤 문단으로 원문 그대로 옮기고 개수는 그대로다.
    const split = planSplitParagraph(history.package, caret(byText(T.imageLead).textNodeId, 1))
    expect(pictures(split.command.replacementFragment)).toEqual(pictures(split.command.expectedFragment))
    expect(pictures(split.command.replacementFragment)).toHaveLength(1)
    while (history.undo()) { /* 모두 되돌린다 */ }
    expect(history.package.readEntry(sectionPath)).toEqual(original)
  })

  test('개체 앞 같은 묶음 여러 run 범위 치환은 글자만 고치고 그림은 남긴다', () => {
    const first = byText(T.runFirst)
    const second = byText(T.runSecond)
    const selection = range(first.textNodeId, 1, second.textNodeId, 2)
    const plan = planReplaceSelection(source, selection, 'X')
    const result = applyEditTransaction(source, transaction(source, 'range', [...plan.commands], selection, plan.selectionAfter))
    const xml = result.package.readEntry(sectionPath).toString('utf8')
    expect(xml).toContain(`<hp:t>${T.runFirst.slice(0, 1)}X</hp:t></hp:run><hp:run charPrIDRef="0"><hp:t>${T.runSecond.slice(2)}</hp:t><hp:pic id="8003"`)
    expect(pictures(xml)).toEqual(pictures(source.readEntry(sectionPath).toString('utf8')))
    expect(applyEditTransaction(result.package, result.inverse!).package.readEntry(sectionPath)).toEqual(source.readEntry(sectionPath))
  })

  test('그림과 같은 run의 글자 모양은 run을 나눠 그림 원문을 그대로 두고 실행 취소하면 돌아간다', () => {
    const tail = byText(T.imageTail)
    const result = applyCharacterStyleCommand(source, { type: 'apply-character-style', sectionPath, textNodeId: tail.textNodeId, italic: true })
    expect(result.changed).toBe(true)
    const xml = result.package.readEntry(sectionPath).toString('utf8')
    const originalXml = source.readEntry(sectionPath).toString('utf8')
    expect(pictures(xml)).toEqual(pictures(originalXml))
    expect(xml).toMatch(new RegExp(`</hp:pic></hp:run><hp:run charPrIDRef="\\d+"><hp:t>${T.imageTail}</hp:t></hp:run>`))
    const inverse = transaction(result.package, 'undo', [result.inverse!], caret(tail.textNodeId))
    expect(applyEditTransaction(result.package, inverse).package.readEntry(sectionPath)).toEqual(source.readEntry(sectionPath))
  })

  test('찾아 바꾸기는 개체 문단 글자를 편집 가능으로 보고 건너뛰지 않는다', () => {
    const ids = editableTextNodeIds(document)
    for (const text of [T.imageLead, T.imageTail, T.mixedLead, T.cellLead, T.cellImageLead]) expect(ids.has(byText(text).textNodeId)).toBe(true)
    // '앞'은 그림 앞·표와 그림 앞·셀 표 앞·셀 그림 앞 네 곳이다.
    const plan = planReplaceAll(source, ids, '앞', '전')
    expect(plan.summary).toEqual({ found: 4, replaced: 4, skipped: 0, reasons: {} })
    const forward = transaction(source, 'replace', plan.commands, plan.selectionBefore, plan.selectionAfter)
    expect(() => assertReplayableTransaction(forward, source)).not.toThrow()
    const history = new HwpxEditHistory(source)
    history.commitSynchronized(forward)
    const xml = history.package.readEntry(sectionPath).toString('utf8')
    expect(xml).not.toContain('앞')
    expect(pictures(xml)).toEqual(pictures(source.readEntry(sectionPath).toString('utf8')))
    history.undo()
    expect(history.package.readEntry(sectionPath)).toEqual(source.readEntry(sectionPath))
  })

  test('여러 문단 글자 모양은 그림 문단 글자에 적용하고 표가 든 문단 글자는 건너뛴다', () => {
    const selection = range(byText(T.title).textNodeId, 0, byText(T.mixedTail).textNodeId, 2)
    const plan = planCharacterStyleSelection(source, selection, { italic: true }, editableTextNodeIds(document))
    // 제목·그림 앞·그림 뒤·첫 run·둘째 run. 그림 뒤 빈 hp:t는 바꿀 글자가 없어 세지 않는다.
    expect(plan.summary).toEqual({ applied: 5, skipped: 3, reasons: { OBJECT_TEXT: 1, PARAGRAPH_HAS_OBJECT: 2 } })
    const history = new HwpxEditHistory(source)
    history.commitSynchronized(transaction(source, 'style', plan.commands, selection, plan.selectionAfter))
    expect(pictures(history.package.readEntry(sectionPath).toString('utf8'))).toEqual(pictures(source.readEntry(sectionPath).toString('utf8')))
    history.undo()
    expect(history.package.readEntry(sectionPath)).toEqual(source.readEntry(sectionPath))
  })
})
