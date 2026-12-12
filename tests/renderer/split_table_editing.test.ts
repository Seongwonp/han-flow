import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { ViewerDocument, ViewerParagraph, ViewerTable } from '../../src/core/document/viewer_document'
import { listEditingAnchorContexts } from '../../src/core/editing/editing_capability'
import { LayoutMeasurements, paginateViewerDocument } from '../../src/core/layout/pagination'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { fragmentBoundaryGate, ParagraphView, tableCellEditingMode } from '../../src/renderer/src/App'
import { editingCapabilityStatus } from '../../src/renderer/src/editing_error_status'
import { createSplitNestedTableHwpx } from '../fixtures/public/create_synthetic_hwpx'

const noop = () => undefined
const pageEditing = {
  pending: false,
  allowMultipleRuns: true,
  allowParagraphRange: true,
  allowParagraphStructure: true,
  allowObjectParagraph: true,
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

function render(paragraph: ViewerParagraph, document: ViewerDocument): string {
  const consoleError = jest.spyOn(console, 'error').mockImplementation((message: unknown, ...rest: unknown[]) => {
    if (String(message).includes('useLayoutEffect does nothing on the server')) return
    throw new Error([message, ...rest].map(String).join(' '))
  })
  try {
    return renderToStaticMarkup(createElement(ParagraphView, { paragraph, document, editing: pageEditing as any }))
  } finally {
    consoleError.mockRestore()
  }
}

/** 화면 측정 대신 decoder 줄 배치 높이를 셀 문단 높이로 준다(측정이 있어야 셀 안 문단 사이에서 나눈다). */
function decodedMeasurements(document: ViewerDocument): LayoutMeasurements {
  const blockHeights: Record<string, number> = {}
  const visit = (paragraphs: readonly ViewerParagraph[]) => paragraphs.forEach((paragraph) => {
    blockHeights[paragraph.id] = paragraph.layoutHeight
    paragraph.content.forEach((item) => {
      if (item.type === 'table') item.rows.forEach((row) => row.cells.forEach((cell) => visit(cell.paragraphs)))
    })
  })
  document.sections.forEach((section) => visit(section.blocks))
  return { blockHeights, tableRowHeights: {} }
}

const surfaceIds = (markup: string) => Array.from(markup.matchAll(/data-source-text-node-id="([^"]+)"/g), (match) => match[1])

describe('쪽을 넘어 나뉜 표 셀 편집', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-split-table-'))
  let document: ViewerDocument
  beforeAll(async () => {
    document = await decodeViewerDocument(await HwpxSourcePackage.open(createSplitNestedTableHwpx(directory)))
  })
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('셀이 나뉜 두 조각의 글자 문단과 안쪽 표 셀이 모두 입력 칸을 갖는다', () => {
    const pages = paginateViewerDocument(document, decodedMeasurements(document))
    const fragments = pages.flatMap((page) => page.blocks).filter((block) => block.id.startsWith('s0:p0:fragment'))
    expect(fragments).toHaveLength(2)
    const tables = fragments.map((block) => block.content.find((item): item is ViewerTable => item.type === 'table')!)
    const splitCells = tables.flatMap((table) => table.rows.flatMap((row) => row.cells)).filter((cell) => cell.splitTop || cell.splitBottom)
    expect(splitCells.map((cell) => [Boolean(cell.splitTop), Boolean(cell.splitBottom)])).toEqual([[false, true], [true, false]])
    // 안쪽 표 문단은 뒤 조각에 통째로 간다.
    expect(splitCells[1].paragraphs.some((paragraph) => paragraph.content.some((item) => item.type === 'table'))).toBe(true)
    splitCells.forEach((cell) => expect(tableCellEditingMode(cell)).toBe('text'))

    const rendered = fragments.map((block) => surfaceIds(render(block, document)))
    // 조각마다 입력 칸이 있고(구역 제목 + 앞 문단 9개 / 안쪽 표 30칸 + 뒤 문단 3개), 같은 anchor가 두 번 나오지 않는다.
    expect(rendered[0].length).toBeGreaterThanOrEqual(10)
    expect(rendered[1].length).toBeGreaterThanOrEqual(33)
    const all = rendered.flat()
    expect(new Set(all).size).toBe(all.length)
    // capability가 연 표 셀 글자 anchor가 모두 두 조각 어딘가에 입력 칸으로 그려진다.
    const cellAnchors = listEditingAnchorContexts(document)
      .filter((context) => context.structure === 'TABLE_CELL_TEXT')
      .map((context) => context.textNodeId)
    expect(cellAnchors.length).toBe(1 + 9 + 30 + 3)
    expect(cellAnchors.filter((id) => !all.includes(id))).toEqual([])
  })

  test('조각 경계 문단은 경계를 넘는 병합만 이유와 함께 막는다', () => {
    expect(fragmentBoundaryGate({ splitBottom: true }, {}, 2, 3)).toEqual({ mergeNext: 'TABLE_CELL_FRAGMENT' })
    expect(fragmentBoundaryGate({ splitTop: true }, {}, 0, 3)).toEqual({ mergePrevious: 'TABLE_CELL_FRAGMENT' })
    expect(fragmentBoundaryGate({ splitTop: true, splitBottom: true }, {}, 0, 1)).toEqual({ mergePrevious: 'TABLE_CELL_FRAGMENT', mergeNext: 'TABLE_CELL_FRAGMENT' })
    // 가운데 문단과 나뉘지 않은 셀은 그대로, 이미 있는 이유는 바꾸지 않는다.
    expect(fragmentBoundaryGate({ splitTop: true }, {}, 1, 3)).toEqual({})
    expect(fragmentBoundaryGate({}, undefined, 0, 1)).toBeUndefined()
    expect(fragmentBoundaryGate({ splitTop: true }, { mergePrevious: 'PARAGRAPH_HAS_OBJECT' }, 0, 2)).toEqual({ mergePrevious: 'PARAGRAPH_HAS_OBJECT' })
    expect(editingCapabilityStatus('문단 나눔·병합', 'TABLE_CELL_FRAGMENT')).toContain('쪽을 넘어 나뉜 표 셀')
  })
})
