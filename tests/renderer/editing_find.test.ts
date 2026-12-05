import { createElement, createRef } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { formatReplaceSummary } from '../../src/core/editing/find_replace_summary'
import { clampMatchIndex, pageIndexOfTextNode, paintFindHighlights, stepMatchIndex } from '../../src/renderer/src/editing_find'
import { editingFindStatusText, ViewerToolbar } from '../../src/renderer/src/ViewerToolbar'

const noop = () => undefined

const toolbarProps = {
  fileName: 'sample.hwpx',
  editing: { sessionId: 'session', revision: 3, savedRevision: 2, canUndo: true, canRedo: false, isDirty: true },
  editingPending: 0,
  documentLoading: false,
  loading: false,
  hasDocument: true,
  printing: false,
  fixedDocument: false,
  canStartEditing: true,
  zoom: 1,
  searchOpen: true,
  searchQuery: '사과',
  searching: false,
  searchPageCount: 0,
  searchOccurrences: 0,
  searchInputRef: createRef<HTMLInputElement>(),
  characterStyleAvailable: false,
  paragraphStyleAvailable: false,
  cellStyleAvailable: false,
  tableCellSelectionAvailable: false,
  documentFonts: [],
  defaultRibbonTab: '편집' as const,
  shortcutPlatform: 'win32',
  onSearchQueryChange: noop,
  onSearchStep: noop,
  onSearchClose: noop,
  onSearchOpen: noop,
  onStartEditing: noop,
  onZoomStep: noop,
  onZoomReset: noop,
  onOpenNewWindow: noop,
  onExportPdf: noop,
  onChooseFile: noop,
  onSaveEditing: noop,
  onUndoEditing: noop,
  onRedoEditing: noop,
  onCharacterStyle: noop,
  onParagraphStyle: noop,
  onCellStyle: noop,
  onInsertTableRowAfter: noop,
  onDeleteTableRow: noop,
  onInsertTableColumnAfter: noop,
  onDeleteTableColumn: noop,
  onMergeTableCellRight: noop,
  onSplitTableCell: noop
}

describe('편집 문서 찾아 바꾸기 화면', () => {
  test('찾은 곳 이동 index는 처음·끝에서 돌고, 새 결과에서 범위 밖이면 처음으로 간다', () => {
    expect(stepMatchIndex(3, 2, 1)).toBe(0)
    expect(stepMatchIndex(3, 0, -1)).toBe(2)
    expect(stepMatchIndex(0, 0, 1)).toBe(0)
    expect(clampMatchIndex(4, 2)).toBe(2)
    expect(clampMatchIndex(2, 2)).toBe(0)
    expect(clampMatchIndex(0, 5)).toBe(0)
  })

  test('가상화로 그리지 않은 쪽의 찾은 곳 위치를 source anchor로 찾는다', () => {
    const text = (id: string) => ({ type: 'text', text: 'x', sourceAnchor: { sectionPath: 's', textNodeId: id } })
    const pages = [
      { blocks: [{ content: [text('a#hp:t:0')] }] },
      { blocks: [{ content: [{ type: 'table', rows: [{ cells: [{ paragraphs: [{ content: [text('a#hp:t:7')] }] }] }] }] }] }
    ]
    expect(pageIndexOfTextNode(pages, 'a#hp:t:7')).toBe(1)
    expect(pageIndexOfTextNode(pages, 'a#hp:t:9')).toBe(-1)
  })

  test('CSS Custom Highlight가 없는 환경에서는 칠하지 않고 넘어간다', () => {
    expect(() => paintFindHighlights({ querySelectorAll: () => [] } as unknown as ParentNode, [], 0)).not.toThrow()
  })

  test('상태 문구: 찾기 막대와 바꾸기 결과', () => {
    expect(editingFindStatusText({ found: 7, replaceable: 5, active: 1 })).toBe('2/5 · 찾음 7')
    expect(editingFindStatusText({ found: 2, replaceable: 0, active: 0 })).toBe('바꿀 곳 0 · 찾음 2')
    expect(editingFindStatusText({ found: 0, replaceable: 0, active: 0 })).toBe('찾음 0')
    expect(formatReplaceSummary({ replaced: 12, skipped: 3, reasons: { MULTI_RUN: 2, READ_ONLY: 1 } }))
      .toBe('바꿈 12 · 건너뜀 3(여러 글자 묶음에 걸침 2, 편집할 수 없는 곳 1)')
    expect(formatReplaceSummary({ replaced: 1, skipped: 0, reasons: {} })).toBe('바꿈 1 · 건너뜀 0')
  })

  test('편집 중 찾기 막대는 바꿀 내용 칸과 [바꾸기]·[모두 바꾸기]를, 편집 탭은 찾기·찾아 바꾸기 버튼을 보인다', () => {
    const markup = renderToStaticMarkup(createElement(ViewerToolbar, {
      ...toolbarProps,
      editingFind: { found: 7, replaceable: 5, skipped: 2, active: 0, searching: false },
      replaceOpen: true,
      replaceQuery: '배',
      replaceInputRef: createRef<HTMLInputElement>()
    }))
    expect(markup).toContain('aria-label="바꿀 내용"')
    expect(markup).toMatch(/<button aria-label="바꾸기"[^>]*>바꾸기<\/button>/)
    expect(markup).toMatch(/<button aria-label="모두 바꾸기"[^>]*>모두 바꾸기<\/button>/)
    expect(markup).toContain('data-search-found="7"')
    expect(markup).toContain('data-search-replaceable="5"')
    expect(markup).toContain('data-search-skipped="2"')
    expect(markup).toContain('1/5 · 찾음 7')
    expect(markup).toContain('aria-label="찾아 바꾸기" title="찾아 바꾸기 (Ctrl+H)"')

    // 바꿀 곳이 없으면 [바꾸기]는 끄고, [모두 바꾸기]는 건너뛴 수를 알리도록 켜 둔다.
    const none = renderToStaticMarkup(createElement(ViewerToolbar, {
      ...toolbarProps,
      editingFind: { found: 2, replaceable: 0, skipped: 2, active: 0, searching: false },
      replaceOpen: true,
      replaceQuery: '배'
    }))
    expect(none).toMatch(/<button aria-label="바꾸기"[^>]*disabled=""/)
    expect(none).not.toMatch(/<button aria-label="모두 바꾸기"[^>]*disabled=""/)

    // 찾기만 열었거나 HWP 보기면 바꾸기 줄이 없다.
    expect(renderToStaticMarkup(createElement(ViewerToolbar, {
      ...toolbarProps,
      editingFind: { found: 0, replaceable: 0, skipped: 0, active: 0, searching: false }
    }))).not.toContain('aria-label="바꿀 내용"')
  })
})
