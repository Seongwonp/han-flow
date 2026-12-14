import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ViewerDocument, ViewerNoteList, ViewerObjectPlaceholder } from '../../src/core/document/viewer_document'
import { listEditingAnchorContexts, topLevelParagraphStructure } from '../../src/core/editing/editing_capability'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { FootnoteAreaView, HeaderFooterView, NoteListView, ObjectPlaceholderView, objectTextEditing, ParagraphView, sublistParagraphEditing, TextBoxView } from '../../src/renderer/src/App'
import { sectionFootnoteSettings } from '../../src/core/layout/footnote_layout'
import { paginateViewerDocument } from '../../src/core/layout/pagination'
import { createEditScopeHwpx, createObjectOnlyParagraphHwpx, createObjectParagraphHwpx, createSublistEditHwpx, OBJECT_PARAGRAPH_TEXTS, SUBLIST_EDIT_TEXTS } from '../fixtures/public/create_synthetic_hwpx'

const noop = () => undefined

function pageEditing(extra: Record<string, unknown> = {}) {
  return {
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
    onTableCellSelectionChange: noop,
    ...extra
  }
}

/** 입력 surface는 useLayoutEffect를 쓰므로 server render 경고만 걸러 낸다. */
function render(element: ReturnType<typeof createElement>): string {
  const consoleError = jest.spyOn(console, 'error').mockImplementation((message: unknown, ...rest: unknown[]) => {
    if (String(message).includes('useLayoutEffect does nothing on the server')) return
    throw new Error([message, ...rest].map(String).join(' '))
  })
  try {
    return renderToStaticMarkup(element)
  } finally {
    consoleError.mockRestore()
  }
}

const count = (markup: string, text: string) => markup.split(text).length - 1

describe('편집 범위 확장 화면', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-edit-scope-view-'))
  let document: ViewerDocument
  beforeAll(async () => {
    document = await decodeViewerDocument(await HwpxSourcePackage.open(createEditScopeHwpx(directory)))
  })
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('표만 든 본문 문단은 편집 중 표 앞·뒤 caret 입력 칸과 셀 입력 칸을 함께 그린다', () => {
    const paragraph = document.sections[0].blocks[2]
    const markup = render(createElement(ParagraphView, { paragraph, document, editing: pageEditing({ allowObjectParagraph: true }) as any }))
    expect(count(markup, 'aria-label="HWPX 표 앞뒤 글자 편집"')).toBe(2)
    expect(markup).toContain('viewer-table-caret viewer-table-caret-before')
    expect(markup).toContain('viewer-table-caret viewer-table-caret-after')
    expect(markup).toContain('data-source-text-node-id="Contents/section0.xml#hp:p:5:table-before"')
    // 표 앞·뒤 칸은 서로 다른 범위 scope를 쓴다.
    expect(markup).toContain('data-editor-range-scope="Contents/section0.xml:object-paragraph:s0:p2:0"')
    expect(markup).toContain('data-editor-range-scope="Contents/section0.xml:object-paragraph:s0:p2:1"')
    expect(count(markup, 'aria-label="HWPX 표 셀 편집"')).toBe(2)
    // 표 앞 caret은 표보다 먼저 나온다.
    expect(markup.indexOf('viewer-table-caret-before')).toBeLessThan(markup.indexOf('<table'))
    expect(markup.indexOf('viewer-table-caret-after')).toBeGreaterThan(markup.indexOf('</table>'))
  })

  test('표 문단 편집을 주지 않는 곳(측정·보기)에서는 표 앞·뒤 caret 입력 칸을 그리지 않는다', () => {
    const paragraph = document.sections[0].blocks[2]
    expect(render(createElement(ParagraphView, { paragraph, document, editing: pageEditing() as any }))).not.toContain('HWPX 표 앞뒤 글자 편집')
    expect(render(createElement(ParagraphView, { paragraph, document }))).not.toContain('viewer-editable-text')
    expect(render(createElement(ParagraphView, { paragraph, document, measurable: true, editing: pageEditing({ allowObjectParagraph: true }) as any })))
      .not.toContain('viewer-editable-text')
  })

  test('쪽 아래 각주 영역과 구역 끝 미주 목록은 편집 중 본문 문단에 입력 칸을 하나씩 둔다', () => {
    const pages = paginateViewerDocument(document)
    // 각주는 번호 표시가 든 첫 쪽 아래에 있다.
    expect(pages.map((page) => page.footnotes?.[0]?.length ?? 0)).toEqual([1, 0])
    const settings = sectionFootnoteSettings(document.sections[0].footnoteSettings)
    const footnotes = render(createElement(FootnoteAreaView, { footnotes: pages[0].footnotes![0], settings, columnWidth: 48190, document, editing: pageEditing({ allowObjectParagraph: true }) as any }))
    expect(count(footnotes, 'aria-label="HWPX 각주·미주 편집"')).toBe(1)
    expect(footnotes).toContain('data-note-kind="footnote"')
    expect(footnotes).toContain('data-editor-range-scope="Contents/section0.xml:note:')
    const lists = document.sections[0].blocks
      .flatMap((block) => block.content.filter((item): item is ViewerNoteList => item.type === 'note-list'))
    const markup = lists.map((item) => render(createElement(NoteListView, { item, document, editing: pageEditing({ allowObjectParagraph: true }) as any }))).join('')
    expect(count(markup, 'aria-label="HWPX 각주·미주 편집"')).toBe(1)
    expect(markup).toContain('data-note-kind="endnote"')
    expect(lists.map((item) => render(createElement(NoteListView, { item, document }))).join('')).not.toContain('viewer-editable-text')
    expect(render(createElement(FootnoteAreaView, { footnotes: pages[0].footnotes![0], settings, columnWidth: 48190, document }))).not.toContain('viewer-editable-text')
  })

  test('머리말 편집 props는 active 쪽에만 selection 복원을 넘기고 문서 문단 구조 gate를 쓴다(메모는 문단 구조를 막는다)', () => {
    const selection = { sectionPath: 'Contents/section0.xml', anchorTextNodeId: 'x', anchorOffset: 0, focusTextNodeId: 'x', focusOffset: 0 }
    const structure = topLevelParagraphStructure(document)
    const documentStructureOf = (id: string) => structure.get(id)
    const base = pageEditing({ allowObjectParagraph: true, desiredSelection: selection, documentStructureOf }) as any
    const active = sublistParagraphEditing(base, 'HEADER_FOOTER_TEXT', 'HWPX 머리말 편집', selection)!
    const inactive = sublistParagraphEditing(base, 'HEADER_FOOTER_TEXT', 'HWPX 머리말 편집', undefined)!
    expect(active.desiredSelection).toBe(selection)
    expect(inactive.desiredSelection).toBeUndefined()
    expect(active).toMatchObject({ allowParagraphStructure: true, allowObjectParagraph: false, allowParagraphRange: false })
    expect(active.structureGate).toBeUndefined()
    expect(active.structureOf).toBe(documentStructureOf)
    expect(structure.get(document.sections[0].headers[0].paragraphs[0].id)).toEqual({
      rangeScope: 'Contents/section0.xml:header-footer:s0:header0:p0',
      gate: {}
    })
    const memo = sublistParagraphEditing(base, 'MEMO_TEXT', 'HWPX 메모 편집', selection)!
    expect(memo).toMatchObject({ allowParagraphStructure: false, structureOf: undefined })
    expect(memo.structureGate).toEqual({ split: 'SUBLIST_TEXT', mergePrevious: 'SUBLIST_TEXT', mergeNext: 'SUBLIST_TEXT' })
    expect(sublistParagraphEditing(undefined, 'HEADER_FOOTER_TEXT', 'x', undefined)).toBeUndefined()
    const header = document.sections[0].headers[0].paragraphs[0]
    const markup = render(createElement(ParagraphView, { paragraph: header, document, editing: active }))
    expect(markup).toContain('aria-label="HWPX 머리말 편집"')
    expect(markup).toContain('data-editor-range-scope="Contents/section0.xml:header-footer:s0:header0:p0"')
  })

  test('머리말 칸은 focus event가 없어도(창이 OS focus를 잃음) 입력·조합·키·마우스로 그 쪽을 활성화한다', () => {
    const onActivate = jest.fn()
    const control = document.sections[0].headers[0]
    const view = (editing?: unknown) => (HeaderFooterView({ control, kind: 'header', document: document as any, offset: 0, editing: editing as any, onActivate }) as any)
      .props.children[0].props
    const props = view(pageEditing({ allowObjectParagraph: true }))
    for (const handler of ['onFocusCapture', 'onCompositionStartCapture', 'onInputCapture', 'onKeyDownCapture', 'onMouseUpCapture']) {
      expect(props[handler]).toBe(onActivate)
    }
    expect(view(undefined).onInputCapture).toBeUndefined()
  })
})

describe('글상자·메모 편집 화면', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-object-text-view-'))
  let document: ViewerDocument
  beforeAll(async () => {
    document = await decodeViewerDocument(await HwpxSourcePackage.open(createSublistEditHwpx(directory)))
  })
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  const placeholderIn = (blockIndex: number, kind: ViewerObjectPlaceholder['kind']) =>
    document.sections[0].blocks[blockIndex].content.find((item): item is ViewerObjectPlaceholder => item.type === 'object-placeholder' && item.kind === kind)!

  test('글자만 든 글상자는 편집 중 문단마다 입력 칸을 두고, 보기·측정에서는 읽기 전용이다', () => {
    const structure = topLevelParagraphStructure(document)
    const editing = pageEditing({ documentStructureOf: (id: string) => structure.get(id) }) as any
    const box = placeholderIn(2, 'text-box')
    const markup = render(createElement(TextBoxView, { item: box, document, editing }))
    expect(count(markup, 'aria-label="HWPX 글상자 편집"')).toBe(2)
    expect(markup).toContain(`data-editor-range-scope="Contents/section0.xml:text-box:${box.paragraphs![0].id}"`)
    expect(render(createElement(TextBoxView, { item: box, document }))).not.toContain('viewer-editable-text')
    // 줄 안 글상자(자리 표시 상자)도 같은 입력 칸을 둔다.
    const inline = placeholderIn(3, 'text-box')
    expect(count(render(createElement(ObjectPlaceholderView, { item: inline, document, editing })), 'aria-label="HWPX 글상자 편집"')).toBe(1)
    // 표가 든 글상자는 편집 중에도 읽기 전용이다.
    const objectBox = placeholderIn(5, 'text-box')
    expect(objectTextEditing(objectBox, editing)).toBeUndefined()
    expect(render(createElement(TextBoxView, { item: objectBox, document, editing }))).not.toContain('viewer-editable-text')
  })

  test('메모는 편집 중 줄 안 본문 글 자리에 메모 입력 칸을 두고 문단 나눔을 막는다', () => {
    const editing = pageEditing() as any
    const memo = placeholderIn(4, 'memo')
    const markup = render(createElement(ObjectPlaceholderView, { item: memo, document, editing }))
    expect(count(markup, 'aria-label="HWPX 메모 편집"')).toBe(1)
    expect(markup).toContain('viewer-memo-body')
    expect(objectTextEditing(memo, editing)).toMatchObject({ allowParagraphStructure: false })
    const view = render(createElement(ObjectPlaceholderView, { item: memo, document }))
    expect(view).not.toContain('viewer-editable-text')
    expect(view).toContain(SUBLIST_EDIT_TEXTS.memo)
    // 메모가 든 본문 문단은 본문 입력 칸과 메모 입력 칸을 함께 그린다.
    const paragraph = render(createElement(ParagraphView, { paragraph: document.sections[0].blocks[4], document, editing }))
    expect(count(paragraph, 'aria-label="HWPX 메모 편집"')).toBe(1)
    expect(count(paragraph, 'aria-label="HWPX 문단 편집"')).toBe(2)
  })
})

describe('표·그림이 든 문단의 글자 입력 칸(S1)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-object-paragraph-view-'))
  let document: ViewerDocument
  beforeAll(async () => {
    document = await decodeViewerDocument(await HwpxSourcePackage.open(createObjectParagraphHwpx(directory)))
  })
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  const surfaces = (markup: string) => [...markup.matchAll(/<span class="viewer-editable-text"[^>]*data-source-text-node-id="([^"]+)" data-editor-range-scope="([^"]+)"[^>]*><\/span>/g)]
    .map((match) => ({ id: match[1], scope: match[2], index: match.index! }))

  test('그림은 입력 칸 밖에 그대로 그리고 그림 앞·뒤 글자는 범위 scope가 다른 입력 칸이다(capability와 같은 scope)', () => {
    const paragraph = document.sections[0].blocks[1]
    const markup = render(createElement(ParagraphView, { paragraph, document, editing: pageEditing({ allowObjectParagraph: true }) as any }))
    const found = surfaces(markup)
    expect(found).toHaveLength(2)
    expect(count(markup, 'aria-label="HWPX 그림 옆 글자 편집"')).toBe(2)
    // 입력 칸은 비어 있는 contentEditable span(글자는 effect가 넣는다)이라 그림은 어느 입력 칸 안에도 들지 않고 두 칸 사이에 있다.
    const image = markup.indexOf('<img class="viewer-image"')
    expect(image).toBeGreaterThan(found[0].index)
    expect(image).toBeLessThan(found[1].index)
    expect(found[0].scope).not.toBe(found[1].scope)
    const contexts = listEditingAnchorContexts(document)
    for (const surface of found) expect(contexts.find((context) => context.textNodeId === surface.id)?.rangeScope).toBe(surface.scope)
    // 문단 나눔은 그림 문단 gate로 막는다.
    expect(markup).toContain('data-paragraph-structure-block="PARAGRAPH_HAS_OBJECT"')
  })

  test('개체 문단 편집을 주지 않는 곳(머리말 등 subList·측정)에서는 그림 문단에 입력 칸을 두지 않는다', () => {
    const paragraph = document.sections[0].blocks[1]
    expect(render(createElement(ParagraphView, { paragraph, document, editing: pageEditing() as any }))).not.toContain('viewer-editable-text')
    expect(render(createElement(ParagraphView, { paragraph, document, measurable: true, editing: pageEditing({ allowObjectParagraph: true }) as any })))
      .not.toContain('viewer-editable-text')
    expect(render(createElement(ParagraphView, { paragraph, document }))).toContain('<img class="viewer-image"')
  })

  test('개체를 사이에 두지 않은 run은 같은 scope, 표 셀 안 안쪽 표·그림 옆 글자도 입력 칸이다', () => {
    const runs = surfaces(render(createElement(ParagraphView, { paragraph: document.sections[0].blocks[3], document, editing: pageEditing({ allowObjectParagraph: true }) as any })))
    expect(runs).toHaveLength(2)
    expect(runs[0].scope).toBe(runs[1].scope)
    const markup = render(createElement(ParagraphView, { paragraph: document.sections[0].blocks[5], document, editing: pageEditing({ allowObjectParagraph: true }) as any }))
    const contexts = listEditingAnchorContexts(document)
    const expected = [OBJECT_PARAGRAPH_TEXTS.cellLead, OBJECT_PARAGRAPH_TEXTS.innerCell, OBJECT_PARAGRAPH_TEXTS.cellTail, OBJECT_PARAGRAPH_TEXTS.cellImageLead]
      .map((text) => contexts.find((context) => context.text === text)!)
    // 바깥 표만 든 본문 문단의 표 앞·뒤 합성 caret 칸 둘은 빼고 본다.
    const found = surfaces(markup).filter((surface) => !surface.id.includes(':table-'))
    expect(found.map((surface) => surface.id)).toEqual(expected.map((context) => context.textNodeId))
    // 개체 문단 글자 칸은 capability와 같은 scope다(안쪽 표 셀 칸은 글자 전용 셀의 기존 문단 scope를 쓴다).
    const objectSurfaces = found.filter((_, index) => expected[index].tableParagraph || expected[index].objectParagraph)
    expect(objectSurfaces).toHaveLength(3)
    for (const surface of objectSurfaces) expect(contexts.find((context) => context.textNodeId === surface.id)!.rangeScope).toBe(surface.scope)
    expect(count(markup, 'aria-label="HWPX 표 앞뒤 글자 편집"')).toBe(4)
    expect(count(markup, 'aria-label="HWPX 그림 옆 글자 편집"')).toBe(1)
  })
})

describe('수식·그림만 든 문단의 개체 앞·뒤 caret 화면', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-object-caret-view-'))
  let document: ViewerDocument
  beforeAll(async () => {
    document = await decodeViewerDocument(await HwpxSourcePackage.open(createObjectOnlyParagraphHwpx(directory)))
  })
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test.each([[1, '<math'], [3, '<img']])('문단 %s는 편집 중 개체 앞·뒤에 좁은 입력 칸을 그리고 범위 scope가 capability와 같다', (ordinal, objectTag) => {
    const paragraph = document.sections[0].blocks[ordinal]
    const markup = render(createElement(ParagraphView, { paragraph, document, editing: pageEditing({ allowObjectParagraph: true }) as any }))
    expect(count(markup, 'viewer-object-caret viewer-object-caret-before')).toBe(1)
    expect(count(markup, 'viewer-object-caret viewer-object-caret-after')).toBe(1)
    const surfaces = Array.from(markup.matchAll(/data-source-text-node-id="([^"]+)"[^>]*data-editor-range-scope="([^"]+)"|data-editor-range-scope="([^"]+)"[^>]*data-source-text-node-id="([^"]+)"/g))
      .map((match) => ({ id: match[1] ?? match[4], scope: match[2] ?? match[3] }))
    expect(surfaces.map((surface) => surface.id)).toEqual([
      `Contents/section0.xml#hp:p:${ordinal}:object-before`,
      `Contents/section0.xml#hp:p:${ordinal}:object-after`
    ])
    const contexts = listEditingAnchorContexts(document)
    for (const surface of surfaces) expect(contexts.find((context) => context.textNodeId === surface.id)!.rangeScope).toBe(surface.scope)
    // 앞 칸은 개체보다 먼저, 뒤 칸은 개체 뒤에 온다.
    const object = markup.indexOf(objectTag)
    expect(object).toBeGreaterThan(-1)
    expect(markup.indexOf('viewer-object-caret-before')).toBeLessThan(object)
    expect(markup.indexOf('viewer-object-caret-after')).toBeGreaterThan(object)
  })

  test('편집하지 않는 화면(보기·측정)에는 개체 caret 칸이 없다', () => {
    for (const ordinal of [1, 3]) {
      const paragraph = document.sections[0].blocks[ordinal]
      for (const markup of [
        render(createElement(ParagraphView, { paragraph, document })),
        render(createElement(ParagraphView, { paragraph, document, measurable: true, editing: pageEditing({ allowObjectParagraph: true }) as any }))
      ]) {
        expect(markup).not.toContain('viewer-object-caret')
        expect(markup).not.toContain('viewer-editable-text')
      }
    }
  })
})
