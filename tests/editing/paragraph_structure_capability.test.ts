import { mkdtempSync, readdirSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ViewerDocument, ViewerParagraph, ViewerText } from '../../src/core/document/viewer_document'
import {
  editingCapabilities,
  listEditingAnchorContexts,
  topLevelParagraphStructure
} from '../../src/core/editing/editing_capability'
import { planMergeParagraph, planSplitParagraph } from '../../src/core/editing/paragraph_patch'
import { applyReplaceTextCommand } from '../../src/core/editing/text_patch'
import { EditorSelection } from '../../src/core/editing/transaction'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { ParagraphView, TableView } from '../../src/renderer/src/App'
import { editingCapabilityStatus } from '../../src/renderer/src/editing_error_status'
import {
  createInlineObjectHwpx,
  createListMarkerHwpx,
  createReportTocHwpx,
  createRoundTripHwpx,
  createTableColumnHwpx,
  INLINE_OBJECT_TEXTS
} from '../fixtures/public/create_synthetic_hwpx'
import { openCellStructureSource } from './cell_structure_fixture'

const sectionPath = 'Contents/section0.xml'
const externalDirectory = join(__dirname, '../fixtures/public/external')
const noop = () => undefined

const caret = (textNodeId: string, offset = 0): EditorSelection => ({
  sectionPath,
  anchorTextNodeId: textNodeId,
  anchorOffset: offset,
  focusTextNodeId: textNodeId,
  focusOffset: offset
})

function allParagraphs(document: ViewerDocument): ViewerParagraph[] {
  const visit = (paragraph: ViewerParagraph): ViewerParagraph[] => [
    paragraph,
    ...paragraph.content.flatMap((item) => item.type === 'table'
      ? item.rows.flatMap((row) => row.cells.flatMap((cell) => cell.paragraphs.flatMap(visit)))
      : [])
  ]
  return document.sections.flatMap((section) => section.blocks.flatMap(visit))
}

function paragraphWith(document: ViewerDocument, text: string): ViewerParagraph {
  const found = allParagraphs(document).find((paragraph) =>
    paragraph.content.some((item) => item.type === 'text' && item.text === text))
  if (!found) throw new Error(`문단을 찾을 수 없습니다: ${text}`)
  return found
}

function anchorOf(paragraph: ViewerParagraph, text: string): string {
  const item = paragraph.content.find((candidate): candidate is ViewerText => candidate.type === 'text' && candidate.text === text)
  if (!item?.sourceAnchor) throw new Error(`anchor가 없습니다: ${text}`)
  return item.sourceAnchor.textNodeId
}

/** renderer markup의 입력 surface마다 [anchor id, Enter gate(`open`·`blocked`)]. */
function surfaceSplits(markup: string): Array<[string, string]> {
  return [...markup.matchAll(/<span[^>]*data-source-text-node-id="([^"]+)"[^>]*data-paragraph-split="(open|blocked)"/g)]
    .map((match) => [match[1], match[2]])
}

const attempt = (action: () => unknown): string | undefined => {
  try {
    action()
    return undefined
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

describe('개체가 든 문단의 문단 구조 capability', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-inline-object-'))
  const fixture = createInlineObjectHwpx(directory)

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  test('개체 문단은 caret hp:t마다 Enter를 열고(2단계 B), 경계 병합은 개체가 없는 끝 글자에서만, 여러 문단 범위는 계속 막는다', async () => {
    const source = await HwpxSourcePackage.open(fixture)
    const document = await decodeViewerDocument(source)
    const equation = paragraphWith(document, INLINE_OBJECT_TEXTS.equationLead)
    const textBox = paragraphWith(document, INLINE_OBJECT_TEXTS.textBoxLead)
    const cellEquation = paragraphWith(document, INLINE_OBJECT_TEXTS.cellEquationLead)
    for (const paragraph of [equation, textBox, cellEquation]) {
      expect(paragraph.structureBlock).toBe('PARAGRAPH_HAS_OBJECT')
      expect(paragraph.content.some((item) => item.type === 'object-placeholder')).toBe(true)
    }
    expect(paragraphWith(document, INLINE_OBJECT_TEXTS.middle).structureBlock).toBeUndefined()

    for (const [paragraph, text] of [
      [equation, INLINE_OBJECT_TEXTS.equationLead],
      [equation, INLINE_OBJECT_TEXTS.equationTail],
      [textBox, INLINE_OBJECT_TEXTS.textBoxLead],
      [cellEquation, INLINE_OBJECT_TEXTS.cellEquationLead]
    ] as const) {
      const id = anchorOf(paragraph, text)
      const capabilities = editingCapabilities(document, caret(id, 1))
      expect(capabilities.text.available).toBe(true)
      expect(capabilities.characterStyle.available).toBe(true)
      expect(capabilities.paragraphStyle.available).toBe(true)
      expect(capabilities.paragraphStructure).toEqual({ available: true })
      // capability가 연 Enter는 편집 코어도 받는다. 개체 원문은 앞·뒤 문단 가운데 한쪽에 그대로 들어간다.
      const split = planSplitParagraph(source, caret(id, 1))
      const objectSource = source.readEntry(sectionPath).toString('utf8')
        .match(paragraph === textBox ? /<hp:rect [\s\S]*?<\/hp:rect>/ : /<hp:equation [\s\S]*?<\/hp:equation>/g)!
      for (const object of objectSource) {
        if (split.command.expectedFragment.includes(object)) expect(split.command.replacementFragment.split(object)).toHaveLength(2)
      }
    }

    // 개체 문단과 이웃 일반 문단의 경계 병합: 개체 문단 쪽이 글자로 끝나거나(앞 문단) 글자로 시작하면(뒤 문단) 받는다.
    const structure = topLevelParagraphStructure(document)
    const before = paragraphWith(document, INLINE_OBJECT_TEXTS.before)
    const middle = paragraphWith(document, INLINE_OBJECT_TEXTS.middle)
    expect(structure.get(before.id)?.gate).toEqual({})
    expect(structure.get(middle.id)?.gate).toEqual({})
    const middleId = anchorOf(middle, INLINE_OBJECT_TEXTS.middle)
    expect(attempt(() => planSplitParagraph(source, caret(middleId, 2)))).toBeUndefined()
    expect(attempt(() => planMergeParagraph(source, caret(middleId, 0), 'previous'))).toBeUndefined()
    const contextOf = (text: string) => listEditingAnchorContexts(document).find((context) => context.text === text)!
    // 수식 앞 글자는 맨 앞 Backspace만, 수식 뒤 글자는 맨 끝 Delete만 병합한다(수식 옆 Backspace·Delete는 수식 지우기 자리).
    expect(contextOf(INLINE_OBJECT_TEXTS.equationLead).structureGate).toEqual({ mergeNext: 'PARAGRAPH_HAS_OBJECT' })
    expect(contextOf(INLINE_OBJECT_TEXTS.equationTail).structureGate).toEqual({ mergePrevious: 'PARAGRAPH_HAS_OBJECT' })
    const equationLead = anchorOf(equation, INLINE_OBJECT_TEXTS.equationLead)
    expect(attempt(() => planMergeParagraph(source, caret(equationLead, 0), 'previous'))).toBeUndefined()
    expect(attempt(() => planMergeParagraph(source, caret(equationLead, INLINE_OBJECT_TEXTS.equationLead.length), 'next')))
      .toBe('다음 문단 병합은 문단 맨 끝에서만 지원합니다.')
    // 글상자로 끝나는 문단은 맨 끝 Delete를 막는다.
    expect(contextOf(INLINE_OBJECT_TEXTS.textBoxLead).structureGate).toEqual({ mergeNext: 'PARAGRAPH_HAS_OBJECT' })
    const cellPlain = paragraphWith(document, INLINE_OBJECT_TEXTS.cellPlain)
    const cellContext = listEditingAnchorContexts(document).find((context) => context.paragraphId === cellPlain.id)!
    expect(cellContext.structureGate).toBeUndefined()

    // 개체 문단을 사이에 둔 여러 문단 범위는 같은 범위 scope가 아니어서 열리지 않는다.
    const range: EditorSelection = {
      sectionPath,
      anchorTextNodeId: anchorOf(before, INLINE_OBJECT_TEXTS.before),
      anchorOffset: 1,
      focusTextNodeId: middleId,
      focusOffset: 1
    }
    expect(editingCapabilities(document, range).text).toEqual({ available: false, reason: 'CROSS_STRUCTURE_SELECTION' })
    expect(editingCapabilityStatus('문단 나눔·병합', 'PARAGRAPH_HAS_OBJECT')).toContain('개체')
  })

  test('renderer 본문 문단도 capability와 같은 문단 구조 gate와 범위 scope를 쓴다', async () => {
    const document = await decodeViewerDocument(await HwpxSourcePackage.open(fixture))
    const structure = topLevelParagraphStructure(document)
    const consoleError = jest.spyOn(console, 'error').mockImplementation((message: unknown, ...rest: unknown[]) => {
      if (String(message).includes('useLayoutEffect does nothing on the server')) return
      throw new Error([message, ...rest].map(String).join(' '))
    })
    const render = (paragraph: ViewerParagraph) => renderToStaticMarkup(createElement(ParagraphView as any, {
      paragraph,
      document,
      editing: {
        pending: false,
        allowMultipleRuns: true,
        allowParagraphRange: true,
        allowParagraphStructure: true,
        structureOf: (id: string) => structure.get(id),
        onCommit: noop,
        onComposingChange: noop,
        onSelectionChange: noop,
        onEditorSelectionChange: noop,
        onRangeCommit: noop,
        onSplitParagraph: noop,
        onMergeParagraph: noop,
        onParagraphStructureUnavailable: noop,
        onTableCellSelectionChange: noop
      }
    }))
    try {
      const equation = paragraphWith(document, INLINE_OBJECT_TEXTS.equationLead)
      const markup = render(equation)
      expect(markup).toContain('data-paragraph-structure-block="PARAGRAPH_HAS_OBJECT"')
      expect(markup).toContain(`data-editor-range-scope="${sectionPath}:paragraph:${equation.id}"`)
      // 글자 입력 surface는 그대로 둔다(수식 앞·뒤 글자 칸 2개).
      expect(markup.match(/class="viewer-editable-text"/g)).toHaveLength(2)
      // 입력 surface마다 Enter gate가 capability와 같다(2단계 B: 수식 앞·뒤 글자 모두 Enter를 받는다).
      expect(surfaceSplits(markup)).toEqual([
        [anchorOf(equation, INLINE_OBJECT_TEXTS.equationLead), 'open'],
        [anchorOf(equation, INLINE_OBJECT_TEXTS.equationTail), 'open']
      ])
      for (const paragraph of document.sections[0].blocks) {
        for (const [id, state] of surfaceSplits(render(paragraph))) {
          expect([id, state]).toEqual([id, editingCapabilities(document, caret(id)).paragraphStructure.available ? 'open' : 'blocked'])
        }
      }
      const middle = paragraphWith(document, INLINE_OBJECT_TEXTS.middle)
      const middleMarkup = render(middle)
      expect(middleMarkup).not.toContain('data-paragraph-structure-block')
      const contexts = listEditingAnchorContexts(document)
      expect(middleMarkup).toContain(`data-editor-range-scope="${contexts.find((context) => context.paragraphId === middle.id)!.rangeScope}"`)
    } finally {
      consoleError.mockRestore()
    }
  })

  test('공개 corpus 전체에서 Enter capability와 편집 코어의 수락·거부가 같다', async () => {
    const paths = [
      fixture,
      createRoundTripHwpx(directory),
      createListMarkerHwpx(directory),
      createTableColumnHwpx(directory),
      createReportTocHwpx(directory),
      ...readdirSync(externalDirectory).filter((name) => name.endsWith('.hwpx')).map((name) => join(externalDirectory, name))
    ]
    let checked = 0
    let blocked = 0
    for (const path of paths) {
      const source = await HwpxSourcePackage.open(path)
      const document = await decodeViewerDocument(source)
      const contexts = listEditingAnchorContexts(document).filter((context) => context.sectionPath === sectionPath)
      for (const context of contexts) {
        const capability = editingCapabilities(document, caret(context.textNodeId))
        // 표 셀 문단도 셀 종류와 상관없이 함께 비교한다(2단계 A1~A3부터 `TABLE_CELL_STRUCTURE`로 건너뛰지 않는다).
        if (capability.paragraphStructure.reason === 'EMPTY_PARAGRAPH') continue
        expect(capability.paragraphStructure.reason).not.toBe('TABLE_CELL_STRUCTURE')
        const core = attempt(() => planSplitParagraph(source, caret(context.textNodeId)))
        checked += 1
        if (!capability.paragraphStructure.available) blocked += 1
        expect({ path, id: context.textNodeId, available: capability.paragraphStructure.available, core: core === undefined })
          .toEqual({ path, id: context.textNodeId, available: core === undefined, core: core === undefined })
        // 경계 병합: capability가 연 방향은 코어도 받아야 한다(인접 문단이 없는 끝 문단은 코어가 적용 없음으로 끝낸다).
        if (!capability.paragraphStructure.available) continue
        const paragraphStart = contexts.find((candidate) => candidate.paragraphId === context.paragraphId)
        if (!context.structureGate?.mergePrevious && paragraphStart?.textNodeId === context.textNodeId) {
          const merged = attempt(() => planMergeParagraph(source, caret(context.textNodeId), 'previous'))
          if (merged !== undefined) expect([path, context.textNodeId, merged]).toEqual([path, context.textNodeId, '병합할 인접 문단이 없습니다.'])
        }
      }
    }
    expect(checked).toBeGreaterThan(100)
    expect(blocked).toBeGreaterThan(0)
  })
})

describe('표 셀 문단 구조 capability(2단계 A1~A3)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-cell-structure-'))
  const fixture = createRoundTripHwpx(directory)

  afterAll(() => {
    rmSync(directory, { recursive: true, force: true })
  })

  async function open() {
    const source = await openCellStructureSource(fixture)
    const document = await decodeViewerDocument(source)
    const contexts = listEditingAnchorContexts(document)
    const context = (text: string) => {
      const found = contexts.find((candidate) => candidate.text === text)
      if (!found) throw new Error(`context가 없습니다: ${text}`)
      return found
    }
    return { source, document, context }
  }

  test('안쪽 표(깊이 2)·병합 셀 문단은 Enter를 열고 셀 모양·여러 문단 범위는 계속 닫는다', async () => {
    const { source, document, context } = await open()
    for (const text of ['깊은 하나', '깊은 둘', '가로 병합']) {
      const target = context(text)
      const capability = editingCapabilities(document, caret(target.textNodeId, 1))
      expect([text, capability.paragraphStructure]).toEqual([text, { available: true }])
      expect([text, capability.cellStyle]).toEqual([text, { available: false, reason: 'TABLE_CELL_STRUCTURE' }])
      expect(target).toMatchObject({ structure: 'TABLE_CELL_TEXT', cellStructureEditable: false })
      expect(target.rangeScope).toContain(`:paragraph:${target.paragraphId}`)
      expect(attempt(() => planSplitParagraph(source, caret(target.textNodeId, 1)))).toBeUndefined()
    }
    // 같은 안쪽 셀의 두 문단은 범위 scope가 달라 여러 문단 선택이 되지 않는다.
    expect(context('깊은 하나').rangeScope).not.toBe(context('깊은 둘').rangeScope)
    expect(context('깊은 둘').structureGate).toBeUndefined()
    expect(attempt(() => planMergeParagraph(source, caret(context('깊은 둘').textNodeId), 'previous'))).toBeUndefined()
  })

  test('한 셀의 [일반, 여러 run, 빈 문단, 수식 문단, 일반] 문단은 문단마다 gate를 받고 코어와 같다', async () => {
    const { source, document, context } = await open()
    const reasonOf = (text: string, offset = 0) => editingCapabilities(document, caret(context(text).textNodeId, offset)).paragraphStructure
    expect(reasonOf('보통', 1)).toEqual({ available: true })
    expect(reasonOf('앞', 1)).toEqual({ available: true })
    expect(reasonOf('뒤')).toEqual({ available: true })
    expect(reasonOf('식')).toEqual({ available: true })
    expect(reasonOf('끝')).toEqual({ available: true })
    const empty = listEditingAnchorContexts(document).find((candidate) =>
      candidate.emptyParagraph && candidate.rangeScope.includes('table-cell'))!
    // 빈 문단 Enter는 뒤에 빈 문단을 넣는다(2단계 B).
    expect(editingCapabilities(document, caret(empty.textNodeId)).paragraphStructure).toEqual({ available: true })
    // 이웃 빈 문단은 경계 병합이 지운다(2026-12-14). 수식 문단은 글자로 시작·끝나면 이웃과 합친다.
    expect(context('보통').structureGate).toBeUndefined()
    expect(context('뒤').structureGate).toBeUndefined()
    // `식`은 수식 뒤 글자라 문단 맨 앞이 아니다(수식 바로 뒤 Backspace는 병합이 아니다).
    expect(context('식').structureGate).toEqual({ mergePrevious: 'PARAGRAPH_HAS_OBJECT' })
    expect(attempt(() => planMergeParagraph(source, caret(context('뒤').textNodeId, 1), 'next'))).toBeUndefined()
    expect(attempt(() => planMergeParagraph(source, caret(context('식').textNodeId), 'previous'))).toBe('이전 문단 병합은 문단 맨 앞에서만 지원합니다.')
    expect(context('끝').structureGate).toBeUndefined()
    // 코어도 같다.
    expect(attempt(() => planSplitParagraph(source, caret(context('앞').textNodeId, 1)))).toBeUndefined()
    expect(attempt(() => planSplitParagraph(source, caret(context('식').textNodeId)))).toBeUndefined()
    expect(attempt(() => planSplitParagraph(source, caret(empty.textNodeId)))).toBeUndefined()
    expect(attempt(() => planMergeParagraph(source, caret(context('보통').textNodeId, 2), 'next'))).toBeUndefined()
    expect(attempt(() => planMergeParagraph(source, caret(context('끝').textNodeId), 'previous'))).toBeUndefined()
    // 여러 run·개체 문단이 있는 셀이라 셀 모양·행열은 닫혀 있다.
    expect(editingCapabilities(document, caret(context('보통').textNodeId)).cellStyle).toEqual({ available: false, reason: 'TABLE_CELL_STRUCTURE' })
  })

  test('renderer 표 셀도 capability와 같은 문단 구조 gate를 쓴다', async () => {
    const { document } = await open()
    const consoleError = jest.spyOn(console, 'error').mockImplementation((message: unknown, ...rest: unknown[]) => {
      if (String(message).includes('useLayoutEffect does nothing on the server')) return
      throw new Error([message, ...rest].map(String).join(' '))
    })
    try {
      const host = paragraphWith(document, '보통')
      const tables = document.sections[0].blocks.flatMap((block) => block.content.filter((item) => item.type === 'table'))
      const mixed = tables.find((table) => table.rows[0].cells[0].paragraphs.includes(host))!
      const nested = tables[tables.indexOf(mixed) - 1]
      const render = (table: unknown) => renderToStaticMarkup(createElement(TableView as any, {
        table,
        document,
        editing: {
          pending: false,
          allowMultipleRuns: true,
          allowParagraphRange: true,
          allowParagraphStructure: true,
          onCommit: noop,
          onComposingChange: noop,
          onSelectionChange: noop,
          onEditorSelectionChange: noop,
          onRangeCommit: noop,
          onSplitParagraph: noop,
          onMergeParagraph: noop,
          onParagraphStructureUnavailable: noop,
          onTableCellSelectionChange: noop
        }
      }))
      const markup = render(mixed)
      expect(markup.match(/data-paragraph-structure-block="[A-Z_]+"/g)).toEqual([
        'data-paragraph-structure-block="EMPTY_PARAGRAPH"',
        'data-paragraph-structure-block="PARAGRAPH_HAS_OBJECT"'
      ])
      // 여러 run 문단도 run마다 입력 칸을 둔다(보통, 앞, 뒤, 빈 문단, 식, 끝).
      expect(markup.match(/class="viewer-editable-text"/g)).toHaveLength(6)
      // 입력 surface마다 Enter gate가 capability와 같다(빈 문단·수식 문단도 2단계 B부터 Enter를 받는다).
      const splits = surfaceSplits(markup)
      expect(splits).toHaveLength(6)
      for (const [id, state] of splits) {
        expect([id, state]).toEqual([id, editingCapabilities(document, caret(id)).paragraphStructure.available ? 'open' : 'blocked'])
      }
      expect(splits.every(([, state]) => state === 'open')).toBe(true)
      const nestedMarkup = render(nested)
      expect(nestedMarkup).not.toContain('data-paragraph-structure-block')
      expect(nestedMarkup).toContain('data-source-text-node-id')
    } finally {
      consoleError.mockRestore()
    }
  })
})
