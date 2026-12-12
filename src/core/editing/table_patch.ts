import { createHash } from 'crypto'
import { HwpxSourcePackage } from '../parser/source_package'
import { EditorSelection, normalizeEditorSelection } from './selection'
import { TableCellSelection } from './table_cell_selection'
import {
  HwpxEditConflictError,
  HwpxLossReport,
  hwpxTextOrdinal,
  invalidateHwpxTextIndex,
  listHwpxTextAnchors,
  locateHwpxTextElement
} from './text_patch'
import { buildLossReport } from './xml_scan'
import { putPackageTrees, takePackageTrees, withSerializedTree } from './package_trees'
import {
  applySourceEdits,
  findDescendantSourceElements,
  findFirstSourceElement,
  findSourceElements,
  getSourceAttribute,
  nearestSourceAncestor,
  parseSourceFragment,
  parseSourceTree,
  parseTagAttributes,
  replaceElementChildren,
  replaceSourceNode,
  serializeSourceNode,
  setSourceAttribute,
  SourceEdit,
  SourceElement,
  SourceNode,
  SourceTree,
  sourceTreeEdits,
  spliceSourceChildren,
  elementOpenTag
} from './source_tree'

/**
 * 표 구조 command: 행 추가(선택 행 아래)·삭제, 열 추가(선택 열 오른쪽)·삭제, 수평 1×2 셀 병합(오른쪽 셀)과 그 분할.
 *
 * section source tree(`package_trees.ts` cache)에서 anchor의 `hp:t`부터 부모를 따라 `hp:tc`·`hp:tr`·`hp:tbl`을 찾고,
 * topology 검사(병합 없는 직사각형 표, 반복 머리글, 고유 ID, 크기 attribute, 셀 병합·분할은 단순 텍스트 셀)를 tree node와
 * 따옴표를 인식하는 attribute API로 한다. 행·열 추가·삭제는 셀 내용(그림·수식·여러 run 등, 2단계 C1)과 안쪽 표(2단계 C2)를 보지
 * 않는다. 교체 fragment는 표 node를 작업용 tree로 복제해 tree 연산(attribute 변경, 자식 추가·삭제)으로 고친 뒤 직렬화한다.
 * 손대지 않은 셀·행은 원문 표기 그대로이고, 새로 만든 빈 행·열·분할 셀은 선택한 행·셀 원문을 복제해 `hp:t` 내용을 비우고
 * `hp:linesegarray`를 지우고 문단 ID를 새로 매긴 것이다. 복합 콘텐츠 셀을 복제한 새 셀은 빈 문단 하나로 줄인다.
 *
 * planner가 만드는 command·inverse는 `patch-table-fragment`다. 표 원문 전체 대신 바꾸기 전 표 원문의 길이·SHA-256과
 * 원문 대비 변경 조각(`[offset, 지울 길이, 넣을 원문]`, {@link sourceTreeEdits})만 담는다. 적용은 현재 표 원문이 길이·SHA-256과
 * 같을 때만 조각을 적용해 교체 fragment를 만들고, inverse는 그때 지운 원문을 담은 반대 조각이라 실행 취소는 언제나 원래
 * bytes를 복원한다. 큰 표에서 행 하나를 더해도 history·복구 기록에는 바뀐 tag·행만 남는다(전에는 표 원문 두 벌).
 *
 * 표 원문 두 벌을 담는 `replace-table-fragment`는 이전 형식(복구 기록 version 1)을 읽기 위해 적용만 지원한다.
 * 적용은 두 형식 모두 tree에서 표 node를 교체 fragment 조각 node로 바꾸고 cache를 새 package로 옮긴다.
 */

export interface ReplaceTableFragmentCommand {
  type: 'replace-table-fragment'
  sectionPath: string
  textNodeId: string
  expectedFragment: string
  replacementFragment: string
  replacementTextNodeId?: string
}

/** 표 원문 대비 변경 조각만 담는 표 교체. planner가 만드는 형식이다. */
export interface PatchTableFragmentCommand {
  type: 'patch-table-fragment'
  sectionPath: string
  textNodeId: string
  /** 바꾸기 전 표 원문의 UTF-16 길이 */
  expectedLength: number
  /** 바꾸기 전 표 원문(UTF-16LE)의 SHA-256 hex */
  expectedSha256: string
  /** 바꾸기 전 표 원문 기준 변경 조각(offset 순서, 겹치지 않음) */
  edits: readonly SourceEdit[]
  replacementTextNodeId?: string
}

export type TableFragmentCommand = ReplaceTableFragmentCommand | PatchTableFragmentCommand

export interface InsertTableRowPlan {
  command: PatchTableFragmentCommand
  selectionAfter: EditorSelection
}

export interface DeleteTableRowPlan {
  command: PatchTableFragmentCommand
  selectionAfter: EditorSelection
}

export interface InsertTableColumnPlan {
  command: PatchTableFragmentCommand
  selectionAfter: EditorSelection
}

export interface DeleteTableColumnPlan {
  command: PatchTableFragmentCommand
  selectionAfter: EditorSelection
}

export interface MergeTableCellRightPlan {
  command: PatchTableFragmentCommand
  selectionAfter: EditorSelection
}

export interface SplitTableCellPlan {
  command: PatchTableFragmentCommand
  selectionAfter: EditorSelection
}

export type TablePatchResult =
  | { package: HwpxSourcePackage; inverse: TableFragmentCommand; lossReport: HwpxLossReport; changed: true }
  | { package: HwpxSourcePackage; inverse?: undefined; lossReport: HwpxLossReport; changed: false }

interface TableContext {
  tree: SourceTree
  text: SourceElement
  cell: SourceElement
  row: SourceElement
  table: SourceElement
}

/** 단순 텍스트 셀의 `hp:subList` 안에 허용하는 element. */
const SIMPLE_CELL_CONTENT = new Set(['hp:p', 'hp:run', 'hp:t', 'hp:linesegarray', 'hp:lineseg'])

/** 새로 만든 조각 node는 여는·닫는 tag 원문을 직접 들고 있어 tree 원문이 필요 없다. */
const DETACHED: SourceTree = { source: '', children: [] }

function children(parent: SourceElement, name: string): SourceElement[] {
  return parent.children.filter(
    (child): child is SourceElement => child.kind === 'element' && child.name === name
  )
}

function firstChild(parent: SourceElement, name: string): SourceElement | undefined {
  return parent.children.find(
    (child): child is SourceElement => child.kind === 'element' && child.name === name
  )
}

function attr(tree: SourceTree, element: SourceElement, name: string): string | undefined {
  return getSourceAttribute(tree, element, name)
}

function numberAttr(tree: SourceTree, element: SourceElement | undefined, name: string): number {
  return element ? Number(attr(tree, element, name)) : Number.NaN
}

function everyDescendantElement(element: SourceElement, predicate: (element: SourceElement) => boolean): boolean {
  for (const child of element.children) {
    if (child.kind !== 'element') continue
    if (!predicate(child) || !everyDescendantElement(child, predicate)) return false
  }
  return true
}

function locateTable(sourcePackage: HwpxSourcePackage, sectionPath: string, textNodeId: string): TableContext {
  // section 경로 검사·오류 message를 전과 같게 하려고 anchor 목록을 먼저 조회한다(package별 cache).
  listHwpxTextAnchors(sourcePackage, sectionPath)
  const located = locateHwpxTextElement(sourcePackage, sectionPath, textNodeId)
  if (!located) throw new HwpxEditConflictError('표 anchor를 찾을 수 없습니다.')
  const { tree, element: text } = located
  const cell = nearestSourceAncestor(text, 'hp:tc')
  const row = cell && nearestSourceAncestor(cell, 'hp:tr')
  const table = row && nearestSourceAncestor(row, 'hp:tbl')
  if (!cell || !row || !table || row.parent !== table || cell.parent !== row) {
    throw new HwpxEditConflictError('표 행 추가는 일반 표 셀에서만 지원합니다.')
  }
  return { tree, text, cell, row, table }
}

function assertSameCell(start: TableContext, end: TableContext, message: string, compareCell = true): void {
  if (start.table !== end.table || start.row !== end.row || (compareCell && start.cell !== end.cell)) {
    throw new HwpxEditConflictError(message)
  }
}

interface SimpleTable {
  rows: SourceElement[]
  columnCount: number
  selectedRowIndex: number
  selectedColumnIndex: number
  selectedRowHeight: number
  selectedColumnWidth: number
  /**
   * 행(`hp:tr`)마다 선택 열에서 시작하는 셀(`colAddr` = 선택 열). 병합 없는 표는 행마다 그 열의 셀이고, 병합 표(2단계 C3)는
   * 위에서 내려온 세로 병합 셀이 그 열을 덮는 행이면 undefined다.
   */
  columnCells: (SourceElement | undefined)[]
}

/** 셀의 `hp:subList` 하나가 단순 텍스트 문단(run 하나·`hp:t` 하나)만 담는지 검사한다. 검사 순서·message는 전과 같다. */
function assertSimpleCellContent(
  subList: SourceElement,
  messages: { noParagraph: string; complexElement: string; complexRun: string }
): SourceElement[] {
  const paragraphs = children(subList, 'hp:p')
  if (!paragraphs.length) throw new HwpxEditConflictError(messages.noParagraph)
  if (!everyDescendantElement(subList, (element) => SIMPLE_CELL_CONTENT.has(element.name))) {
    throw new HwpxEditConflictError(messages.complexElement)
  }
  for (const paragraph of paragraphs) {
    const runs = children(paragraph, 'hp:run')
    const texts = runs.flatMap((run) => children(run, 'hp:t'))
    if (runs.length !== 1 || texts.length !== 1) throw new HwpxEditConflictError(messages.complexRun)
  }
  return paragraphs
}

/**
 * 행·열 command가 표를 받는 조건.
 * - `simpleContent`: true면 모든 셀이 단순 텍스트 문단(run 하나·`hp:t` 하나)만 담아야 한다(셀 병합). false면 셀 내용은 보지 않고
 *   geometry(주소·span·크기)만 본다(행·열 추가·삭제, 2단계 C1).
 * - `innerTables`: true면 셀 안에 다시 든 표(안쪽 표)가 있는 표도 받는다(행·열 추가·삭제, 2단계 C2). 새 행·열은 축소 복제
 *   ({@link reduceCellContent})라 안쪽 표를 복제하지 않는다.
 */
interface RectangularTableOptions {
  simpleContent: boolean
  innerTables: boolean
  /** true면 병합 셀이 있는 표도 선택 셀의 행·열에 병합이 걸치지 않을 때 받는다({@link assertMergedTable}, 2단계 C3). */
  mergedCells: boolean
}

const MERGE_TABLE_OPTIONS: RectangularTableOptions = { simpleContent: true, innerTables: false, mergedCells: false }
const ROW_COLUMN_TABLE_OPTIONS: RectangularTableOptions = { simpleContent: false, innerTables: true, mergedCells: true }

/** 병합 표에서 선택 셀의 행·열에 병합이 걸쳐 행·열 command를 열 수 없을 때의 message. */
const MERGED_TABLE_MESSAGE = '병합 셀이 선택한 행·열에 걸친 표에는 아직 행·열을 편집할 수 없습니다.'

function hasMergedCell(tree: SourceTree, rows: readonly SourceElement[]): boolean {
  return rows.some((row) => children(row, 'hp:tc').some((cell) => {
    const span = firstChild(cell, 'hp:cellSpan')
    return span !== undefined && (Number(attr(tree, span, 'rowSpan')) !== 1 || Number(attr(tree, span, 'colSpan')) !== 1)
  }))
}

interface MergedSlot {
  cell: SourceElement
  row: number
  column: number
  rowSpan: number
  columnSpan: number
  height: number
  width: number
}

/**
 * 병합 셀이 있는 표의 행·열 command 조건(2단계 C3). 셀이 표 칸(grid)을 빈틈·겹침 없이 한 번씩 덮어야 하고(주소·span이 범위 안,
 * 행 안 `colAddr` 오름차순, `rowAddr` = 행 순서), 선택 셀은 1×1이며, 선택 행을 덮는 셀은 모두 그 행에서 시작하는 `rowSpan` 1 셀
 * (가로 병합은 된다), 선택 열을 덮는 셀은 모두 그 열에서 시작하는 `colSpan` 1 셀(세로 병합은 된다)이어야 한다. 그러면 행·열을
 * 더하거나 지워도 다른 병합 셀의 span은 그대로이고 뒤 셀 주소만 옮기면 된다. 셀 영역 목록(`hp:cellzoneList`)이 있는 표는 받지
 * 않는다. capability(`editing_capability.ts` `tableStructureBlockers`)가 같은 조건(과 열 너비가 같은지)을 decode 결과에서 본다.
 */
function assertMergedTable(
  context: TableContext,
  rows: readonly SourceElement[],
  rowCount: number,
  columnCount: number
): SimpleTable {
  const { tree, row: selectedRow, cell: selectedCell, table } = context
  if (firstChild(table, 'hp:cellzoneList')) throw new HwpxEditConflictError(MERGED_TABLE_MESSAGE)
  const slots: MergedSlot[] = []
  const covered = new Uint8Array(rowCount * columnCount)
  rows.forEach((row, rowIndex) => {
    if (attr(tree, row, 'id') !== undefined) {
      throw new HwpxEditConflictError('고유 ID가 있는 행은 아직 복제할 수 없습니다.')
    }
    let previousColumn = -1
    for (const cell of children(row, 'hp:tc')) {
      if (attr(tree, cell, 'id') !== undefined) {
        throw new HwpxEditConflictError('고유 ID가 있는 셀은 아직 복제할 수 없습니다.')
      }
      const address = firstChild(cell, 'hp:cellAddr')
      const span = firstChild(cell, 'hp:cellSpan')
      const cellSize = firstChild(cell, 'hp:cellSz')
      if (!address || !span || !cellSize) throw new HwpxEditConflictError('병합 표의 셀 주소·span이 표 칸과 맞지 않습니다.')
      const slot: MergedSlot = {
        cell,
        row: Number(attr(tree, address, 'rowAddr')),
        column: Number(attr(tree, address, 'colAddr')),
        rowSpan: Number(attr(tree, span, 'rowSpan')),
        columnSpan: Number(attr(tree, span, 'colSpan')),
        height: Number(attr(tree, cellSize, 'height')),
        width: Number(attr(tree, cellSize, 'width'))
      }
      if (
        slot.row !== rowIndex || ![slot.column, slot.rowSpan, slot.columnSpan].every(Number.isSafeInteger) ||
        slot.column <= previousColumn || slot.rowSpan < 1 || slot.columnSpan < 1 ||
        slot.row + slot.rowSpan > rowCount || slot.column + slot.columnSpan > columnCount
      ) throw new HwpxEditConflictError('병합 표의 셀 주소·span이 표 칸과 맞지 않습니다.')
      if (!Number.isFinite(slot.height) || slot.height < 0) throw new HwpxEditConflictError('표 셀 높이가 올바르지 않습니다.')
      if (!Number.isFinite(slot.width) || slot.width < 0) throw new HwpxEditConflictError('표 셀 너비가 올바르지 않습니다.')
      if (children(cell, 'hp:subList').length !== 1) {
        throw new HwpxEditConflictError('문단 목록(subList)이 하나가 아닌 셀이 있는 표의 행·열은 아직 편집할 수 없습니다.')
      }
      if (cell === selectedCell && attr(tree, cell, 'header') === '1') {
        throw new HwpxEditConflictError('반복 머리글 행을 기준으로 행을 추가할 수 없습니다.')
      }
      previousColumn = slot.column
      for (let r = slot.row; r < slot.row + slot.rowSpan; r += 1) {
        for (let c = slot.column; c < slot.column + slot.columnSpan; c += 1) covered[r * columnCount + c] += 1
      }
      slots.push(slot)
    }
  })
  if (covered.some((count) => count !== 1)) throw new HwpxEditConflictError('병합 표의 셀이 표 칸을 빈틈·겹침 없이 덮지 않습니다.')
  const selected = slots.find((slot) => slot.cell === selectedCell)
  const selectedRowIndex = rows.indexOf(selectedRow)
  if (!selected || selectedRowIndex < 0) throw new HwpxEditConflictError('선택한 표 행을 찾을 수 없습니다.')
  const rowClean = slots
    .filter((slot) => slot.row <= selected.row && selected.row < slot.row + slot.rowSpan)
    .every((slot) => slot.row === selected.row && slot.rowSpan === 1)
  const columnClean = slots
    .filter((slot) => slot.column <= selected.column && selected.column < slot.column + slot.columnSpan)
    .every((slot) => slot.column === selected.column && slot.columnSpan === 1)
  if (selected.rowSpan !== 1 || selected.columnSpan !== 1 || !rowClean || !columnClean) {
    throw new HwpxEditConflictError(MERGED_TABLE_MESSAGE)
  }
  return {
    rows: [...rows],
    columnCount,
    selectedRowIndex,
    selectedColumnIndex: selected.column,
    selectedRowHeight: Math.max(...slots.filter((slot) => slot.row === selected.row).map((slot) => slot.height)),
    selectedColumnWidth: selected.width,
    columnCells: rows.map((row) => slots.find((slot) => slot.cell.parent === row && slot.column === selected.column)?.cell)
  }
}

function assertRectangularTable(context: TableContext, options: RectangularTableOptions): SimpleTable {
  const { tree, table, row: selectedRow, cell: selectedCell } = context
  const rowCount = Number(attr(tree, table, 'rowCnt'))
  const columnCount = Number(attr(tree, table, 'colCnt'))
  const rows = children(table, 'hp:tr')
  const tableSize = firstChild(table, 'hp:sz')
  const tableHeight = numberAttr(tree, tableSize, 'height')
  const tableWidth = numberAttr(tree, tableSize, 'width')
  if (!Number.isSafeInteger(rowCount) || rowCount !== rows.length || !Number.isSafeInteger(columnCount) || columnCount < 1) {
    throw new HwpxEditConflictError('표 행·열 개수와 실제 구조가 일치하지 않습니다.')
  }
  if (!Number.isFinite(tableHeight) || tableHeight < 0) {
    throw new HwpxEditConflictError('표 전체 높이가 올바르지 않습니다.')
  }
  if (!Number.isFinite(tableWidth) || tableWidth < 0) {
    throw new HwpxEditConflictError('표 전체 너비가 올바르지 않습니다.')
  }
  if (!options.innerTables && findFirstSourceElement(table, 'hp:tbl')) {
    throw new HwpxEditConflictError('중첩 표가 있는 표에는 아직 행을 추가할 수 없습니다.')
  }
  if (options.mergedCells && hasMergedCell(tree, rows)) return assertMergedTable(context, rows, rowCount, columnCount)
  let selectedRowHeight = 0
  let selectedColumnIndex = -1
  let selectedColumnWidth = 0
  rows.forEach((row, rowIndex) => {
    if (attr(tree, row, 'id') !== undefined) {
      throw new HwpxEditConflictError('고유 ID가 있는 행은 아직 복제할 수 없습니다.')
    }
    const cells = children(row, 'hp:tc')
    if (cells.length !== columnCount) throw new HwpxEditConflictError('직사각형 표에만 행을 추가할 수 있습니다.')
    cells.forEach((cell, columnIndex) => {
      if (attr(tree, cell, 'id') !== undefined) {
        throw new HwpxEditConflictError('고유 ID가 있는 셀은 아직 복제할 수 없습니다.')
      }
      const address = firstChild(cell, 'hp:cellAddr')
      const span = firstChild(cell, 'hp:cellSpan')
      const cellSize = firstChild(cell, 'hp:cellSz')
      if (
        !address || !span || !cellSize ||
        Number(attr(tree, address, 'rowAddr')) !== rowIndex ||
        Number(attr(tree, address, 'colAddr')) !== columnIndex ||
        Number(attr(tree, span, 'rowSpan')) !== 1 ||
        Number(attr(tree, span, 'colSpan')) !== 1
      ) throw new HwpxEditConflictError('병합·span 또는 불연속 주소가 있는 표에는 아직 행을 추가할 수 없습니다.')
      const cellHeight = Number(attr(tree, cellSize, 'height'))
      const cellWidth = Number(attr(tree, cellSize, 'width'))
      if (!Number.isFinite(cellHeight) || cellHeight < 0) {
        throw new HwpxEditConflictError('표 셀 높이가 올바르지 않습니다.')
      }
      if (!Number.isFinite(cellWidth) || cellWidth < 0) {
        throw new HwpxEditConflictError('표 셀 너비가 올바르지 않습니다.')
      }
      if (row === selectedRow) selectedRowHeight = Math.max(selectedRowHeight, cellHeight)
      if (cell === selectedCell) {
        selectedColumnIndex = columnIndex
        selectedColumnWidth = cellWidth
      }
      const subLists = children(cell, 'hp:subList')
      if (subLists.length !== 1) {
        throw new HwpxEditConflictError(options.simpleContent
          ? '단순 텍스트 셀로 이루어진 표에만 행을 추가할 수 있습니다.'
          : '문단 목록(subList)이 하나가 아닌 셀이 있는 표의 행·열은 아직 편집할 수 없습니다.')
      }
      if (options.simpleContent) {
        assertSimpleCellContent(subLists[0], {
          noParagraph: '빈 문단 구조가 없는 셀에는 행을 추가할 수 없습니다.',
          complexElement: '이미지·제어 문자 등 복합 콘텐츠가 있는 표에는 아직 행을 추가할 수 없습니다.',
          complexRun: '복합 콘텐츠가 있는 표에는 아직 행을 추가할 수 없습니다.'
        })
      }
      if (cell === selectedCell && attr(tree, cell, 'header') === '1') {
        throw new HwpxEditConflictError('반복 머리글 행을 기준으로 행을 추가할 수 없습니다.')
      }
    })
  })
  const selectedRowIndex = rows.indexOf(selectedRow)
  if (selectedRowIndex < 0) throw new HwpxEditConflictError('선택한 표 행을 찾을 수 없습니다.')
  if (selectedColumnIndex < 0) throw new HwpxEditConflictError('선택한 표 열을 찾을 수 없습니다.')
  // 선언 표 크기가 선택 행·열보다 작은 표(변환본 안쪽 표 등)도 추가는 받는다(크기를 더할 뿐이다). 삭제는 각 planner가 거부한다.
  const columnCells = rows.map((row) => children(row, 'hp:tc')[selectedColumnIndex])
  return { rows, columnCount, selectedRowIndex, selectedColumnIndex, selectedRowHeight, selectedColumnWidth, columnCells }
}

// ---------------------------------------------------------------------------
// 문단 ID·text ordinal

/** section의 숫자 문단 ID 최댓값 + 1. 숫자가 아닌 ID가 있으면 `message`로 거부한다. */
function nextParagraphId(tree: SourceTree, message: string): { next: number } {
  const ids: string[] = []
  const visit = (nodes: readonly SourceNode[]): void => {
    for (const node of nodes) {
      if (node.kind !== 'element') continue
      if (node.name === 'hp:p') {
        const id = attr(tree, node, 'id')
        if (id !== undefined) ids.push(id)
      }
      if (node.children.length) visit(node.children)
    }
  }
  visit(tree.children)
  if (ids.some((id) => !/^\d+$/.test(id))) throw new HwpxEditConflictError(message)
  return { next: ids.map(Number).reduce((maximum, id) => Math.max(maximum, id), -1) + 1 }
}

const ROW_PARAGRAPH_ID_MESSAGE = '숫자가 아닌 문단 ID가 있는 표에는 행을 추가할 수 없습니다.'
const STRUCTURE_PARAGRAPH_ID_MESSAGE = '숫자가 아닌 문단 ID가 있는 표의 구조는 편집할 수 없습니다.'

function ordinalOf(sourcePackage: HwpxSourcePackage, sectionPath: string, text: SourceElement): number {
  const ordinal = hwpxTextOrdinal(sourcePackage, sectionPath, text)
  if (ordinal < 0) throw new HwpxEditConflictError('표 anchor가 올바르지 않습니다.')
  return ordinal
}

function textNodeId(sectionPath: string, ordinal: number): string {
  return `${sectionPath}#hp:t:${ordinal}`
}

function shiftTextNodeId(sectionPath: string, id: string, delta: number): string {
  const prefix = `${sectionPath}#hp:t:`
  const ordinal = Number(id.slice(prefix.length))
  if (!id.startsWith(prefix) || !Number.isSafeInteger(ordinal) || ordinal < 0) {
    throw new HwpxEditConflictError('표 anchor가 올바르지 않습니다.')
  }
  return textNodeId(sectionPath, ordinal + delta)
}

function caret(sectionPath: string, id: string): EditorSelection {
  return { sectionPath, anchorTextNodeId: id, anchorOffset: 0, focusTextNodeId: id, focusOffset: 0 }
}

// ---------------------------------------------------------------------------
// 작업용 표 tree와 복제 template

/**
 * 표 node를 작업용 tree로 복제한다. 원래 section tree(cache)는 계획 단계에서 바꾸지 않는다. 원래 표의 node는
 * {@link TableDraft.map}으로 같은 위치의 작업용 node를 찾는다(같은 원문을 다시 parse했으므로 구조가 같다).
 */
interface TableDraft {
  tree: SourceTree
  map: (node: SourceElement) => SourceElement
}

function draftTable(context: TableContext): TableDraft {
  const tree = parseSourceTree(serializeSourceNode(context.tree, context.table))
  const root = tree.children.find((node): node is SourceElement => node.kind === 'element')!
  const map = (node: SourceElement): SourceElement => {
    const path: number[] = []
    let current = node
    while (current !== context.table) {
      const parent = current.parent
      if (!parent) throw new Error('표 바깥 node는 작업용 tree에 없습니다.')
      path.push(parent.children.indexOf(current))
      current = parent
    }
    let mapped: SourceElement = root
    for (let index = path.length - 1; index >= 0; index -= 1) mapped = mapped.children[path[index]] as SourceElement
    return mapped
  }
  return { tree, map }
}

function insertAfter(draft: TableDraft, node: SourceElement, inserted: SourceNode): void {
  const parent = node.parent!
  spliceSourceChildren(draft.tree, parent, parent.children.indexOf(node) + 1, 0, [inserted])
}

function removeNode(tree: SourceTree, node: SourceElement): void {
  replaceSourceNode(tree, node, [])
}

/** element 원문을 어느 tree에도 붙일 수 있는 조각 node로 복제한다. */
function cloneElement(tree: SourceTree, element: SourceElement): SourceElement {
  return parseSourceFragment(serializeSourceNode(tree, element)).find(
    (node): node is SourceElement => node.kind === 'element'
  )!
}

/** 복제한 template 안의 `hp:t` 내용을 비운다(자기 닫힘·빈 `hp:t`는 그대로). */
function emptyTexts(root: SourceElement): void {
  for (const text of findDescendantSourceElements(root, 'hp:t')) {
    if (text.children.length) replaceElementChildren(DETACHED, text, [])
  }
}

/** `root` 안의 `hp:linesegarray`를 모두 지운다. */
function removeLineSegments(tree: SourceTree, root: SourceElement): void {
  for (const lines of findDescendantSourceElements(root, 'hp:linesegarray')) removeNode(tree, lines)
}

function renumberParagraphs(paragraphs: readonly SourceElement[], paragraphId: { next: number }): void {
  for (const paragraph of paragraphs) {
    if (attr(DETACHED, paragraph, 'id') !== undefined) {
      setSourceAttribute(DETACHED, paragraph, 'id', String(paragraphId.next++))
    }
  }
}

/** 셀(`hp:tc`)이 단순 텍스트 문단(run 하나·`hp:t` 하나)만 담는지. 이런 셀은 전과 같이 문단을 모두 남긴 채 비워 복제한다. */
function isSimpleCell(cell: SourceElement): boolean {
  const subLists = children(cell, 'hp:subList')
  if (subLists.length !== 1) return false
  try {
    assertSimpleCellContent(subLists[0], { noParagraph: '', complexElement: '', complexRun: '' })
    return true
  } catch {
    return false
  }
}

/**
 * 복제한 셀(조각 node)의 내용을 빈 문단 하나로 줄인다(2단계 C1). 첫 문단의 여는 tag와 그 첫 run의 여는 tag만 남기고, 그 run에는
 * 첫 `hp:t`를 비워 두거나(없으면 `<hp:t/>`를 새로 둔다) 나머지 run·개체·제어·안쪽 표·`hp:linesegarray`와 나머지 문단은 모두
 * 버린다. 그래서 새 셀에는 원래 표에 없던 element가 생기지 않는다(`replay_guard`의 표 검사).
 */
function reduceCellContent(cell: SourceElement): void {
  const subList = firstChild(cell, 'hp:subList')
  const paragraph = subList && firstChild(subList, 'hp:p')
  const run = paragraph && firstChild(paragraph, 'hp:run')
  if (!subList || !paragraph || !run) {
    throw new HwpxEditConflictError('빈 셀로 복제할 문단·run이 없는 셀이 있어 표 행·열을 추가할 수 없습니다.')
  }
  const firstText = firstChild(run, 'hp:t')
  const text = firstText ?? parseSourceFragment('<hp:t/>').find(
    (node): node is SourceElement => node.kind === 'element'
  )!
  if (firstText?.children.length) replaceElementChildren(DETACHED, firstText, [])
  replaceElementChildren(DETACHED, run, [text])
  replaceElementChildren(DETACHED, paragraph, [run])
  replaceElementChildren(DETACHED, subList, [paragraph])
}

/**
 * 선택 행·열의 셀을 복제한 빈 셀. 단순 텍스트 셀은 전과 같이 `hp:t` 내용을 비우고 `hp:linesegarray`를 지운다. 그림·수식·
 * 여러 run·안쪽 표 같은 복합 콘텐츠 셀은 빈 문단 하나로 줄인다({@link reduceCellContent}). 셀 여는 tag·주소·span·크기·여백은
 * 원문 그대로다(주소는 호출한 쪽이 고친다).
 */
function cloneEmptyCellContent(tree: SourceTree, source: SourceElement): SourceElement {
  const cell = cloneElement(tree, source)
  if (isSimpleCell(source)) {
    emptyTexts(cell)
    removeLineSegments(DETACHED, cell)
  } else {
    reduceCellContent(cell)
  }
  return cell
}

/** 글자만 든 문단(run 안에 `hp:t`뿐)인지. 개체·제어·안쪽 표가 든 문단의 줄 높이는 빈 문단 높이로 쓸 수 없다. */
function isTextOnlyParagraph(paragraph: SourceElement): boolean {
  return children(paragraph, 'hp:run').every((run) => run.children.every(
    (node) => node.kind !== 'element' || node.name === 'hp:t'
  ))
}

/** 빈 줄 높이를 원래 셀에서 찾지 못했을 때 쓰는 줄 높이(10pt 글자, HWPUNIT). 한/글·Han-Flow 모두 내용이 길면 셀을 늘린다. */
const FALLBACK_LINE_HEIGHT = 1000

/** 구역 첫 쪽 모양(`hp:pagePr`)의 본문 높이(용지 높이 - 위·아래·머리말·꼬리말 여백). 모르면 undefined. */
function pageBodyHeight(tree: SourceTree): number | undefined {
  const page = findSourceElements(tree, 'hp:pagePr')[0]
  const margin = page && firstChild(page, 'hp:margin')
  if (!page || !margin) return undefined
  const height = numberAttr(tree, page, 'height') - ['top', 'bottom', 'header', 'footer']
    .reduce((sum, name) => sum + (numberAttr(tree, margin, name) || 0), 0)
  return Number.isFinite(height) && height > 0 ? height : undefined
}

/**
 * 내용을 빈 문단 하나로 줄인({@link reduceCellContent}) 셀의 새 높이(HWPUNIT). 원래 셀 높이가 쪽 본문보다 높을 때(쪽마다 나뉘어
 * 여러 쪽에 걸친 셀)만 셀 안쪽 위·아래 여백 + 빈 줄 높이로 줄이고, 아니면 원래 높이를 그대로 쓴다(전과 같다). 원래 높이를 그대로
 * 두면 빈 행이 그 높이를 최소 높이로 지켜 한/글에서 여러 쪽이 생긴다(R009 T2). 빈 줄 높이는 원래 셀에서 글자만 든 문단의 첫 줄
 * 높이(`hp:lineseg vertsize`, 남긴 run과 글자 모양이 같은 문단 우선)이고, 없으면 {@link FALLBACK_LINE_HEIGHT}다.
 */
function reducedCellHeight(tree: SourceTree, table: SourceElement, source: SourceElement): number {
  const sourceHeight = numberAttr(tree, firstChild(source, 'hp:cellSz'), 'height')
  const body = pageBodyHeight(tree)
  if (!Number.isFinite(sourceHeight) || body === undefined || sourceHeight <= body) return sourceHeight
  const margin = attr(tree, source, 'hasMargin') === '1'
    ? firstChild(source, 'hp:cellMargin')
    : firstChild(table, 'hp:inMargin')
  const vertical = Math.max(numberAttr(tree, margin, 'top') || 0, 0) + Math.max(numberAttr(tree, margin, 'bottom') || 0, 0)
  const subList = firstChild(source, 'hp:subList')
  const paragraphs = subList ? children(subList, 'hp:p') : []
  const keptCharStyle = paragraphs[0] && firstChild(paragraphs[0], 'hp:run')
    ? attr(tree, firstChild(paragraphs[0], 'hp:run')!, 'charPrIDRef')
    : undefined
  const lineHeight = (paragraph: SourceElement): number | undefined => {
    const lines = firstChild(paragraph, 'hp:linesegarray')
    const first = lines && firstChild(lines, 'hp:lineseg')
    const height = numberAttr(tree, first, 'vertsize')
    return Number.isFinite(height) && height > 0 ? height : undefined
  }
  const textOnly = paragraphs.filter(isTextOnlyParagraph)
  const sameStyle = textOnly.filter((paragraph) => {
    const run = firstChild(paragraph, 'hp:run')
    return run !== undefined && attr(tree, run, 'charPrIDRef') === keptCharStyle
  })
  const line = [...sameStyle, ...textOnly].map(lineHeight).find((height) => height !== undefined) ?? FALLBACK_LINE_HEIGHT
  return Math.min(sourceHeight, vertical + line)
}

/**
 * 선택 행을 복제한 빈 행: 셀마다 빈 셀 복제, 셀 주소 `rowAddr`, 새 문단 ID. 내용을 줄인 셀은 높이도 빈 문단 높이로 줄인다
 * ({@link reducedCellHeight}). `height`는 새 행 높이(셀 높이 최댓값)다.
 */
function cloneEmptyRow(context: TableContext, newRowIndex: number): { row: SourceElement; height: number } {
  const sourceCells = children(context.row, 'hp:tc')
  const row = cloneElement(context.tree, context.row)
  children(row, 'hp:tc').forEach((cell, index) => {
    const source = sourceCells[index]
    const clone = cloneEmptyCellContent(context.tree, source)
    if (!isSimpleCell(source)) {
      const size = firstChild(clone, 'hp:cellSz')
      if (size) setSourceAttribute(DETACHED, size, 'height', String(reducedCellHeight(context.tree, context.table, source)))
    }
    replaceSourceNode(DETACHED, cell, [clone])
  })
  let height = 0
  for (const cell of children(row, 'hp:tc')) {
    const address = firstChild(cell, 'hp:cellAddr')
    if (!address) throw new HwpxEditConflictError('복제할 표 셀 주소가 없습니다.')
    setSourceAttribute(DETACHED, address, 'rowAddr', String(newRowIndex))
    height = Math.max(height, numberAttr(DETACHED, firstChild(cell, 'hp:cellSz'), 'height') || 0)
  }
  renumberParagraphs(findDescendantSourceElements(row, 'hp:p'), nextParagraphId(context.tree, ROW_PARAGRAPH_ID_MESSAGE))
  return { row, height }
}

/** 선택 열의 셀을 복제한 빈 셀: 빈 셀 복제, `colAddr`, 새 문단 ID(표 전체에서 이어 매김). */
function cloneEmptyCell(
  context: TableContext,
  source: SourceElement,
  newColumnIndex: number,
  paragraphId: { next: number }
): SourceElement {
  const cell = cloneEmptyCellContent(context.tree, source)
  const address = firstChild(cell, 'hp:cellAddr')
  if (!address) throw new HwpxEditConflictError('복제할 표 셀 주소가 없습니다.')
  setSourceAttribute(DETACHED, address, 'colAddr', String(newColumnIndex))
  renumberParagraphs(findDescendantSourceElements(cell, 'hp:p'), paragraphId)
  return cell
}

/** 분할로 생기는 오른쪽 빈 셀: 병합 셀을 복제해 첫 문단만 남기고 비운 뒤 열 주소·span·너비를 바꾼다. */
function cloneEmptySplitCell(context: TableContext, column: number, width: number): SourceElement {
  const cell = cloneElement(context.tree, context.cell)
  const address = findFirstSourceElement(cell, 'hp:cellAddr')
  const cellSpan = findFirstSourceElement(cell, 'hp:cellSpan')
  const cellSize = findFirstSourceElement(cell, 'hp:cellSz')
  const subList = findFirstSourceElement(cell, 'hp:subList')
  const paragraphs = subList ? children(subList, 'hp:p') : []
  if (!address || !cellSpan || !cellSize || !subList || !paragraphs.length) {
    throw new HwpxEditConflictError('분할할 표 셀의 기본 구조가 없습니다.')
  }
  const paragraphId = nextParagraphId(context.tree, STRUCTURE_PARAGRAPH_ID_MESSAGE)
  setSourceAttribute(DETACHED, address, 'colAddr', String(column))
  setSourceAttribute(DETACHED, cellSpan, 'colSpan', '1')
  setSourceAttribute(DETACHED, cellSize, 'width', String(width))
  for (const paragraph of paragraphs.slice(1)) removeNode(DETACHED, paragraph)
  const [firstParagraph] = paragraphs
  renumberParagraphs([firstParagraph], paragraphId)
  emptyTexts(firstParagraph)
  removeLineSegments(DETACHED, cell)
  return cell
}

/** 여는 tag attribute 집합의 비교 표기(이름순, 원문 값). `omitted` 이름은 뺀다. */
function tagAttributes(tree: SourceTree, element: SourceElement, omitted: readonly string[] = []): string {
  const attributes = parseTagAttributes(elementOpenTag(tree, element))
    .filter((attribute) => !omitted.includes(attribute.name))
    .map((attribute) => [attribute.name, attribute.rawValue] as const)
    .sort(([left], [right]) => left.localeCompare(right))
  return JSON.stringify(attributes)
}

/** 표 원문 비교용 지문. lone surrogate도 구별하도록 UTF-16LE bytes를 hash한다. */
function fragmentSha256(fragment: string): string {
  return createHash('sha256').update(Buffer.from(fragment, 'utf16le')).digest('hex')
}

/** 작업용 표 tree(원문 = 바꾸기 전 표)의 변경 조각으로 command를 만든다. */
function fragmentCommand(
  sectionPath: string,
  locatorTextNodeId: string,
  draft: TableDraft,
  replacementTextNodeId?: string
): PatchTableFragmentCommand {
  const expected = draft.tree.source
  return {
    type: 'patch-table-fragment',
    sectionPath,
    textNodeId: locatorTextNodeId,
    ...(replacementTextNodeId === undefined ? {} : { replacementTextNodeId }),
    expectedLength: expected.length,
    expectedSha256: fragmentSha256(expected),
    edits: sourceTreeEdits(draft.tree)
  }
}

// ---------------------------------------------------------------------------
// 셀 분할·병합

export function planSplitTableCell(
  sourcePackage: HwpxSourcePackage,
  selection: TableCellSelection
): SplitTableCellPlan {
  const context = locateTable(sourcePackage, selection.sectionPath, selection.textNodeId)
  const { tree, table, row: selectedRow, cell: selectedCell } = context
  const rowCount = Number(attr(tree, table, 'rowCnt'))
  const columnCount = Number(attr(tree, table, 'colCnt'))
  const rows = children(table, 'hp:tr')
  if (
    !Number.isSafeInteger(rowCount) ||
    rowCount !== rows.length ||
    !Number.isSafeInteger(columnCount) ||
    columnCount < 2
  ) throw new HwpxEditConflictError('표 행·열 개수와 실제 구조가 일치하지 않습니다.')
  if (findFirstSourceElement(table, 'hp:tbl')) {
    throw new HwpxEditConflictError('중첩 표가 있는 셀은 아직 분할할 수 없습니다.')
  }
  const selectedRowIndex = rows.indexOf(selectedRow)
  const selectedAddress = firstChild(selectedCell, 'hp:cellAddr')
  const selectedSpan = firstChild(selectedCell, 'hp:cellSpan')
  const selectedSize = firstChild(selectedCell, 'hp:cellSz')
  const selectedSubList = firstChild(selectedCell, 'hp:subList')
  if (!selectedAddress || !selectedSpan || !selectedSize || !selectedSubList || selectedRowIndex < 0) {
    throw new HwpxEditConflictError('분할할 표 셀 구조를 찾을 수 없습니다.')
  }
  const selectedColumn = Number(attr(tree, selectedAddress, 'colAddr'))
  if (
    selection.row !== selectedRowIndex ||
    selection.column !== selectedColumn ||
    Number(attr(tree, selectedAddress, 'rowAddr')) !== selectedRowIndex
  ) throw new HwpxEditConflictError('선택한 표 셀 주소가 source와 일치하지 않습니다.')
  if (
    attr(tree, selectedCell, 'header') === '1' ||
    Number(attr(tree, selectedSpan, 'rowSpan')) !== 1 ||
    Number(attr(tree, selectedSpan, 'colSpan')) !== 2 ||
    selectedColumn < 0 ||
    selectedColumn + 1 >= columnCount
  ) throw new HwpxEditConflictError('수평 1×2 body 병합 셀만 분할할 수 있습니다.')
  if (attr(tree, selectedCell, 'id') !== undefined || attr(tree, selectedRow, 'id') !== undefined) {
    throw new HwpxEditConflictError('고유 ID가 있는 표 셀은 아직 분할할 수 없습니다.')
  }
  assertSimpleCellContent(selectedSubList, {
    noParagraph: '문단이 없는 표 셀은 분할할 수 없습니다.',
    complexElement: '복합 콘텐츠가 있는 표 셀은 아직 분할할 수 없습니다.',
    complexRun: '복합 콘텐츠가 있는 표 셀은 아직 분할할 수 없습니다.'
  })
  const evidence: Array<{ left: number; right: number }> = []
  rows.forEach((row, rowIndex) => {
    const cells = children(row, 'hp:tc')
    let nextColumn = 0
    for (const cell of cells) {
      const address = firstChild(cell, 'hp:cellAddr')
      const span = firstChild(cell, 'hp:cellSpan')
      const size = firstChild(cell, 'hp:cellSz')
      if (!address || !span || !size || attr(tree, cell, 'id') !== undefined) {
        throw new HwpxEditConflictError('불완전하거나 고유 ID가 있는 표는 아직 분할할 수 없습니다.')
      }
      const cellColumn = Number(attr(tree, address, 'colAddr'))
      const rowSpan = Number(attr(tree, span, 'rowSpan'))
      const columnSpan = Number(attr(tree, span, 'colSpan'))
      const expectedSpan = cell === selectedCell ? 2 : 1
      if (
        Number(attr(tree, address, 'rowAddr')) !== rowIndex ||
        cellColumn !== nextColumn ||
        rowSpan !== 1 ||
        columnSpan !== expectedSpan
      ) throw new HwpxEditConflictError('선택한 1×2 병합 외 span·불연속 주소가 있는 표는 분할할 수 없습니다.')
      nextColumn += columnSpan
    }
    if (nextColumn !== columnCount) throw new HwpxEditConflictError('표의 logical 열 주소가 완전하지 않습니다.')
    if (row === selectedRow) return
    const columnOf = (cell: SourceElement): number => Number(attr(tree, firstChild(cell, 'hp:cellAddr')!, 'colAddr'))
    const left = cells.find((cell) => columnOf(cell) === selectedColumn)
    const right = cells.find((cell) => columnOf(cell) === selectedColumn + 1)
    if (!left || !right) throw new HwpxEditConflictError('분할 너비를 확인할 대응 열이 없습니다.')
    evidence.push({
      left: numberAttr(tree, firstChild(left, 'hp:cellSz'), 'width'),
      right: numberAttr(tree, firstChild(right, 'hp:cellSz'), 'width')
    })
  })
  const widths = evidence[0]
  if (
    !widths ||
    !Number.isFinite(widths.left) || widths.left <= 0 ||
    !Number.isFinite(widths.right) || widths.right <= 0 ||
    evidence.some((item) => item.left !== widths.left || item.right !== widths.right)
  ) throw new HwpxEditConflictError('다른 행에서 일관된 분할 열 너비를 확인할 수 없습니다.')
  const selectedWidth = Number(attr(tree, selectedSize, 'width'))
  if (selectedWidth !== widths.left + widths.right) {
    throw new HwpxEditConflictError('병합 셀 너비와 대응 열 너비 합이 일치하지 않습니다.')
  }
  const firstText = findFirstSourceElement(selectedCell, 'hp:t')
  if (!firstText) throw new HwpxEditConflictError('분할 뒤 selection을 보존할 text가 없습니다.')
  const firstTextNodeId = textNodeId(selection.sectionPath, ordinalOf(sourcePackage, selection.sectionPath, firstText))
  const splitCell = cloneEmptySplitCell(context, selectedColumn + 1, widths.right)

  const draft = draftTable(context)
  const cell = draft.map(selectedCell)
  setSourceAttribute(draft.tree, draft.map(selectedSpan), 'colSpan', '1')
  setSourceAttribute(draft.tree, draft.map(selectedSize), 'width', String(widths.left))
  removeLineSegments(draft.tree, cell)
  insertAfter(draft, cell, splitCell)
  return {
    command: fragmentCommand(selection.sectionPath, selection.textNodeId, draft, firstTextNodeId),
    selectionAfter: caret(selection.sectionPath, firstTextNodeId)
  }
}

export function planMergeTableCellRight(
  sourcePackage: HwpxSourcePackage,
  selection: EditorSelection
): MergeTableCellRightPlan {
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  const context = locateTable(sourcePackage, selection.sectionPath, normalized.start.textNodeId)
  const endContext = locateTable(sourcePackage, selection.sectionPath, normalized.end.textNodeId)
  assertSameCell(context, endContext, '셀 병합은 하나의 표 셀에서만 실행할 수 있습니다.')
  const { rows, columnCount, selectedRowIndex, selectedColumnIndex } = assertRectangularTable(context, MERGE_TABLE_OPTIONS)
  if (selectedColumnIndex >= columnCount - 1) {
    throw new HwpxEditConflictError('오른쪽에 병합할 표 셀이 없습니다.')
  }
  const { tree } = context
  const cells = children(rows[selectedRowIndex], 'hp:tc')
  const leftCell = cells[selectedColumnIndex]
  const rightCell = cells[selectedColumnIndex + 1]
  if (
    attr(tree, leftCell, 'header') === '1' ||
    attr(tree, rightCell, 'header') === '1'
  ) throw new HwpxEditConflictError('반복 머리글 셀은 병합할 수 없습니다.')
  if (tagAttributes(tree, leftCell) !== tagAttributes(tree, rightCell)) {
    throw new HwpxEditConflictError('모양 속성이 다른 표 셀은 아직 병합할 수 없습니다.')
  }
  const leftSize = firstChild(leftCell, 'hp:cellSz')!
  const rightSize = firstChild(rightCell, 'hp:cellSz')!
  if (tagAttributes(tree, leftSize, ['width']) !== tagAttributes(tree, rightSize, ['width'])) {
    throw new HwpxEditConflictError('높이·geometry가 다른 표 셀은 아직 병합할 수 없습니다.')
  }
  const leftWidth = Number(attr(tree, leftSize, 'width'))
  const rightWidth = Number(attr(tree, rightSize, 'width'))
  if (!Number.isFinite(leftWidth) || leftWidth < 0 || !Number.isFinite(rightWidth) || rightWidth < 0) {
    throw new HwpxEditConflictError('병합할 표 셀 너비가 올바르지 않습니다.')
  }
  const leftMargin = firstChild(leftCell, 'hp:cellMargin')
  const rightMargin = firstChild(rightCell, 'hp:cellMargin')
  if (
    !leftMargin ||
    !rightMargin ||
    tagAttributes(tree, leftMargin) !== tagAttributes(tree, rightMargin)
  ) throw new HwpxEditConflictError('여백이 다른 표 셀은 아직 병합할 수 없습니다.')
  const leftSubList = firstChild(leftCell, 'hp:subList')!
  const rightSubList = firstChild(rightCell, 'hp:subList')!
  if (tagAttributes(tree, leftSubList) !== tagAttributes(tree, rightSubList)) {
    throw new HwpxEditConflictError('세로 정렬이 다른 표 셀은 아직 병합할 수 없습니다.')
  }
  const firstLeftText = findFirstSourceElement(leftCell, 'hp:t')
  if (!firstLeftText) throw new HwpxEditConflictError('병합 뒤 selection을 보존할 text가 없습니다.')
  const firstLeftTextNodeId = textNodeId(selection.sectionPath, ordinalOf(sourcePackage, selection.sectionPath, firstLeftText))
  // 오른쪽 셀 문단을 원문 표기 그대로(문단 사이 공백 text는 빼고) 옮기고 줄 배치 cache는 지운다.
  const movedParagraphs = children(rightSubList, 'hp:p').map((paragraph) => {
    const moved = cloneElement(tree, paragraph)
    removeLineSegments(DETACHED, moved)
    return moved
  })

  const draft = draftTable(context)
  const left = draft.map(leftCell)
  const leftList = draft.map(leftSubList)
  setSourceAttribute(draft.tree, draft.map(firstChild(leftCell, 'hp:cellSpan')!), 'colSpan', '2')
  setSourceAttribute(draft.tree, draft.map(leftSize), 'width', String(leftWidth + rightWidth))
  removeLineSegments(draft.tree, left)
  spliceSourceChildren(draft.tree, leftList, leftList.children.length, 0, movedParagraphs)
  removeNode(draft.tree, draft.map(rightCell))
  return {
    command: fragmentCommand(selection.sectionPath, normalized.start.textNodeId, draft, firstLeftTextNodeId),
    selectionAfter: caret(selection.sectionPath, firstLeftTextNodeId)
  }
}

// ---------------------------------------------------------------------------
// 열 추가·삭제

/** 선택 열의 셀 너비가 모든 행에서 같은지 확인하고 열의 셀 목록을 돌려준다. */
function uniformColumnCells(context: TableContext, table: SimpleTable, message: string): (SourceElement | undefined)[] {
  for (const cell of table.columnCells) {
    if (cell && numberAttr(context.tree, firstChild(cell, 'hp:cellSz'), 'width') !== table.selectedColumnWidth) {
      throw new HwpxEditConflictError(message)
    }
  }
  return table.columnCells
}

/** 행의 셀 가운데 `colAddr`가 `column`보다 큰 셀의 `colAddr`를 `delta`만큼 옮긴다(병합 표는 셀 순서와 열 번호가 다르다). */
function shiftColumnAddresses(draft: TableDraft, tree: SourceTree, row: SourceElement, column: number, delta: number): void {
  for (const cell of children(row, 'hp:tc')) {
    const address = firstChild(cell, 'hp:cellAddr')!
    const current = Number(attr(tree, address, 'colAddr'))
    if (current > column) setSourceAttribute(draft.tree, draft.map(address), 'colAddr', String(current + delta))
  }
}

export function planInsertTableColumnAfter(
  sourcePackage: HwpxSourcePackage,
  selection: EditorSelection
): InsertTableColumnPlan {
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  const context = locateTable(sourcePackage, selection.sectionPath, normalized.start.textNodeId)
  const endContext = locateTable(sourcePackage, selection.sectionPath, normalized.end.textNodeId)
  assertSameCell(context, endContext, '열 추가는 하나의 표 셀에서만 실행할 수 있습니다.')
  const simple = assertRectangularTable(context, ROW_COLUMN_TABLE_OPTIONS)
  const { rows, columnCount, selectedRowIndex, selectedColumnIndex, selectedColumnWidth } = simple
  const selectedCells = uniformColumnCells(context, simple, '행마다 너비가 다른 열은 아직 추가할 수 없습니다.')
  const paragraphId = nextParagraphId(context.tree, STRUCTURE_PARAGRAPH_ID_MESSAGE)
  // 병합 표에서 세로 병합 셀이 선택 열을 덮는 행은 복제할 셀이 없다(그 병합 셀의 복제본이 같은 span으로 덮는다).
  const clones = selectedCells.map((cell) => cell && cloneEmptyCell(context, cell, selectedColumnIndex + 1, paragraphId))
  // 선택 행 위에 새로 끼는 `hp:t`는 복제한 셀(복합 콘텐츠 셀은 빈 문단 하나로 줄였다) 기준으로 센다.
  const insertedTextsBeforeSelection = clones
    .slice(0, selectedRowIndex)
    .reduce((count, cell) => count + (cell ? findDescendantSourceElements(cell, 'hp:t').length : 0), 0)

  const { tree } = context
  const draft = draftTable(context)
  const tableSize = firstChild(context.table, 'hp:sz')!
  setSourceAttribute(draft.tree, draft.map(context.table), 'colCnt', String(columnCount + 1))
  setSourceAttribute(
    draft.tree,
    draft.map(tableSize),
    'width',
    String(Number(attr(tree, tableSize, 'width')) + selectedColumnWidth)
  )
  rows.forEach((row, rowIndex) => {
    shiftColumnAddresses(draft, tree, row, selectedColumnIndex, 1)
    const source = selectedCells[rowIndex]
    const clone = clones[rowIndex]
    if (source && clone) insertAfter(draft, draft.map(source), clone)
  })
  const shift = (id: string): string => shiftTextNodeId(selection.sectionPath, id, insertedTextsBeforeSelection)
  return {
    command: fragmentCommand(selection.sectionPath, normalized.start.textNodeId, draft, shift(normalized.start.textNodeId)),
    selectionAfter: {
      ...selection,
      anchorTextNodeId: shift(selection.anchorTextNodeId),
      focusTextNodeId: shift(selection.focusTextNodeId)
    }
  }
}

export function planDeleteTableColumn(
  sourcePackage: HwpxSourcePackage,
  selection: EditorSelection
): DeleteTableColumnPlan {
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  const context = locateTable(sourcePackage, selection.sectionPath, normalized.start.textNodeId)
  const endContext = locateTable(sourcePackage, selection.sectionPath, normalized.end.textNodeId)
  assertSameCell(context, endContext, '열 삭제는 하나의 표 셀에서만 실행할 수 있습니다.')
  const simple = assertRectangularTable(context, ROW_COLUMN_TABLE_OPTIONS)
  const { rows, columnCount, selectedRowIndex, selectedColumnIndex, selectedColumnWidth } = simple
  if (columnCount <= 1) {
    throw new HwpxEditConflictError('표에는 하나 이상의 열이 남아 있어야 합니다.')
  }
  const selectedCells = uniformColumnCells(context, simple, '행마다 너비가 다른 열은 아직 삭제할 수 없습니다.')
  const removedCells = selectedCells.filter((cell): cell is SourceElement => cell !== undefined)
  // 병합 표: 지운 뒤 셀이 하나도 남지 않는 행(`hp:tr`)은 만들지 않는다.
  if (rows.some((row) => children(row, 'hp:tc').every((cell) => removedCells.includes(cell)))) {
    throw new HwpxEditConflictError(MERGED_TABLE_MESSAGE)
  }
  const selectedRowCells = children(rows[selectedRowIndex], 'hp:tc')
  const selectedPosition = selectedRowCells.indexOf(context.cell)
  const targetCell = selectedRowCells[selectedPosition + 1] ?? selectedRowCells[selectedPosition - 1]
  const targetText = targetCell && findFirstSourceElement(targetCell, 'hp:t')
  if (!targetText) throw new HwpxEditConflictError('삭제 뒤 selection을 옮길 표 셀을 찾을 수 없습니다.')
  const { sectionPath } = selection
  const targetOriginalOrdinal = ordinalOf(sourcePackage, sectionPath, targetText)
  const deletedTextsBeforeTarget = removedCells.reduce(
    (count, cell) => count + findDescendantSourceElements(cell, 'hp:t').filter(
      (text) => ordinalOf(sourcePackage, sectionPath, text) < targetOriginalOrdinal
    ).length,
    0
  )
  const targetTextNodeId = textNodeId(sectionPath, targetOriginalOrdinal - deletedTextsBeforeTarget)
  const { tree } = context
  const tableSize = firstChild(context.table, 'hp:sz')!
  const tableWidth = Number(attr(tree, tableSize, 'width'))
  if (tableWidth <= selectedColumnWidth) {
    throw new HwpxEditConflictError('표 전체 너비가 삭제 후 남는 열 너비보다 작습니다.')
  }

  const draft = draftTable(context)
  setSourceAttribute(draft.tree, draft.map(context.table), 'colCnt', String(columnCount - 1))
  setSourceAttribute(draft.tree, draft.map(tableSize), 'width', String(tableWidth - selectedColumnWidth))
  rows.forEach((row, rowIndex) => {
    shiftColumnAddresses(draft, tree, row, selectedColumnIndex, -1)
    const removed = selectedCells[rowIndex]
    if (removed) removeNode(draft.tree, draft.map(removed))
  })
  return {
    command: fragmentCommand(sectionPath, normalized.start.textNodeId, draft, targetTextNodeId),
    selectionAfter: caret(sectionPath, targetTextNodeId)
  }
}

// ---------------------------------------------------------------------------
// 행 추가·삭제

/** `fromRow` 뒤 행들의 셀 주소 `rowAddr`를 `delta`만큼 옮긴다. */
function shiftRowAddresses(draft: TableDraft, rows: readonly SourceElement[], fromRow: number, delta: number): void {
  for (let index = fromRow + 1; index < rows.length; index += 1) {
    for (const cell of children(rows[index], 'hp:tc')) {
      setSourceAttribute(draft.tree, draft.map(firstChild(cell, 'hp:cellAddr')!), 'rowAddr', String(index + delta))
    }
  }
}

function setTableRows(draft: TableDraft, context: TableContext, rowCount: number, height: number): void {
  const tableSize = firstChild(context.table, 'hp:sz')!
  setSourceAttribute(draft.tree, draft.map(context.table), 'rowCnt', String(rowCount))
  setSourceAttribute(draft.tree, draft.map(tableSize), 'height', String(height))
}

function tableHeight(context: TableContext): number {
  return Number(attr(context.tree, firstChild(context.table, 'hp:sz')!, 'height'))
}

export function planInsertTableRowAfter(sourcePackage: HwpxSourcePackage, selection: EditorSelection): InsertTableRowPlan {
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  const context = locateTable(sourcePackage, selection.sectionPath, normalized.start.textNodeId)
  const endContext = locateTable(sourcePackage, selection.sectionPath, normalized.end.textNodeId)
  assertSameCell(context, endContext, '행 추가는 하나의 표 셀에서만 실행할 수 있습니다.')
  const { rows, selectedRowIndex } = assertRectangularTable(context, ROW_COLUMN_TABLE_OPTIONS)
  const { row: clone, height: newRowHeight } = cloneEmptyRow(context, selectedRowIndex + 1)

  const draft = draftTable(context)
  setTableRows(draft, context, rows.length + 1, tableHeight(context) + newRowHeight)
  shiftRowAddresses(draft, rows, selectedRowIndex, 1)
  insertAfter(draft, draft.map(rows[selectedRowIndex]), clone)
  return {
    command: fragmentCommand(selection.sectionPath, normalized.start.textNodeId, draft),
    selectionAfter: { ...selection }
  }
}

export function planDeleteTableRow(sourcePackage: HwpxSourcePackage, selection: EditorSelection): DeleteTableRowPlan {
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  const context = locateTable(sourcePackage, selection.sectionPath, normalized.start.textNodeId)
  const endContext = locateTable(sourcePackage, selection.sectionPath, normalized.end.textNodeId)
  assertSameCell(context, endContext, '행 삭제는 하나의 표 행에서만 실행할 수 있습니다.', false)
  const { rows, selectedRowIndex, selectedRowHeight } = assertRectangularTable(context, ROW_COLUMN_TABLE_OPTIONS)
  const { tree, row } = context
  const bodyRows = rows.filter((candidate) => children(candidate, 'hp:tc').every(
    (cell) => attr(tree, cell, 'header') !== '1'
  ))
  if (!bodyRows.includes(row)) {
    throw new HwpxEditConflictError('반복 머리글 행은 삭제할 수 없습니다.')
  }
  if (bodyRows.length <= 1) {
    throw new HwpxEditConflictError('표에는 하나 이상의 body 행이 남아 있어야 합니다.')
  }
  const selectedBodyIndex = bodyRows.indexOf(row)
  const targetRow = bodyRows[selectedBodyIndex + 1] ?? bodyRows[selectedBodyIndex - 1]
  const targetText = targetRow && findFirstSourceElement(targetRow, 'hp:t')
  if (!targetText) throw new HwpxEditConflictError('삭제 뒤 selection을 옮길 표 셀을 찾을 수 없습니다.')
  const { sectionPath } = selection
  const deletedTextCount = findDescendantSourceElements(row, 'hp:t').length
  const targetOriginalOrdinal = ordinalOf(sourcePackage, sectionPath, targetText)
  const targetTextNodeId = textNodeId(
    sectionPath,
    rows.indexOf(targetRow) > selectedRowIndex ? targetOriginalOrdinal - deletedTextCount : targetOriginalOrdinal
  )

  if (tableHeight(context) < selectedRowHeight) {
    throw new HwpxEditConflictError('표 전체 높이가 선택 행 높이보다 작습니다.')
  }

  const draft = draftTable(context)
  setTableRows(draft, context, rows.length - 1, tableHeight(context) - selectedRowHeight)
  shiftRowAddresses(draft, rows, selectedRowIndex, -1)
  removeNode(draft.tree, draft.map(row))
  return {
    command: fragmentCommand(sectionPath, normalized.start.textNodeId, draft, targetTextNodeId),
    selectionAfter: caret(sectionPath, targetTextNodeId)
  }
}

// ---------------------------------------------------------------------------
// 적용

/** 변경 조각을 현재 표에 맞춰 교체 전·후 원문으로 푼 결과. */
interface ResolvedTableFragment {
  context: TableContext
  expectedFragment: string
  replacementFragment: string
  /** patch command의 반대 조각(교체 뒤 원문 기준). 이전 형식이면 undefined. */
  inverseEdits?: SourceEdit[]
}

function resolveTableFragment(
  sourcePackage: HwpxSourcePackage,
  command: TableFragmentCommand
): ResolvedTableFragment {
  const context = locateTable(sourcePackage, command.sectionPath, command.textNodeId)
  const current = serializeSourceNode(context.tree, context.table)
  if (command.type === 'replace-table-fragment') {
    if (current !== command.expectedFragment) {
      throw new HwpxEditConflictError('표 구조가 변경되어 편집을 적용할 수 없습니다.')
    }
    return { context, expectedFragment: current, replacementFragment: command.replacementFragment }
  }
  if (
    current.length !== command.expectedLength ||
    typeof command.expectedSha256 !== 'string' ||
    fragmentSha256(current) !== command.expectedSha256
  ) {
    throw new HwpxEditConflictError('표 구조가 변경되어 편집을 적용할 수 없습니다.')
  }
  if (!Array.isArray(command.edits)) {
    throw new HwpxEditConflictError('표 변경 조각이 올바르지 않아 편집을 적용할 수 없습니다.')
  }
  let applied: ReturnType<typeof applySourceEdits>
  try {
    applied = applySourceEdits(current, command.edits)
  } catch {
    throw new HwpxEditConflictError('표 변경 조각이 올바르지 않아 편집을 적용할 수 없습니다.')
  }
  return { context, expectedFragment: current, replacementFragment: applied.result, inverseEdits: applied.inverse }
}

/**
 * 표 command가 지금 package에서 바꿀 표의 교체 전·후 원문. 현재 표가 command의 기준과 다르면 HwpxEditConflictError.
 * 복구 기록 replay 검사(`replay_guard.ts`)가 변경 조각을 적용한 결과 표를 확인할 때 쓴다.
 */
export function resolveTableFragmentCommand(
  sourcePackage: HwpxSourcePackage,
  command: TableFragmentCommand
): { expectedFragment: string; replacementFragment: string } {
  const { expectedFragment, replacementFragment } = resolveTableFragment(sourcePackage, command)
  return { expectedFragment, replacementFragment }
}

/**
 * `textNodeId`가 든 표의 현재 원문이 command의 기준(이전 형식은 `expectedFragment`, patch는 길이·SHA-256)과 같으면 표 node를
 * 교체 fragment를 읽은 조각 node로 바꾼다. 바뀐 section tree와 cache는 새 package로 옮긴다. inverse는 command와 같은 형식이다.
 */
export function applyReplaceTableFragmentCommand(
  sourcePackage: HwpxSourcePackage,
  command: TableFragmentCommand
): TablePatchResult {
  const { context, expectedFragment, replacementFragment, inverseEdits } = resolveTableFragment(sourcePackage, command)
  if (expectedFragment === replacementFragment) {
    return { package: sourcePackage, lossReport: buildLossReport(sourcePackage, [command.sectionPath]), changed: false }
  }
  let replacement: SourceNode[]
  try {
    replacement = parseSourceFragment(replacementFragment)
  } catch {
    throw new HwpxEditConflictError('표 fragment가 올바른 XML이 아니어서 편집을 적용할 수 없습니다.')
  }

  // 검증을 모두 끝낸 뒤 cache를 떼어 내고 tree를 제자리에서 고친다.
  const trees = takePackageTrees(sourcePackage)
  replaceSourceNode(context.tree, context.table, replacement)
  // 행·열·셀이 바뀌어 `hp:t` 개수·순서가 달라졌다. 다음 조회가 tree에서 색인을 다시 만든다.
  invalidateHwpxTextIndex(context.tree)
  const nextPackage = withSerializedTree(sourcePackage, command.sectionPath, context.tree)
  putPackageTrees(nextPackage, trees)
  const locators = {
    sectionPath: command.sectionPath,
    textNodeId: command.replacementTextNodeId ?? command.textNodeId,
    replacementTextNodeId: command.textNodeId
  }
  const inverse: TableFragmentCommand = command.type === 'patch-table-fragment'
    ? {
        type: 'patch-table-fragment',
        ...locators,
        expectedLength: replacementFragment.length,
        expectedSha256: fragmentSha256(replacementFragment),
        edits: inverseEdits!
      }
    : {
        type: 'replace-table-fragment',
        ...locators,
        expectedFragment: command.replacementFragment,
        replacementFragment: command.expectedFragment
      }
  return {
    package: nextPackage,
    inverse,
    lossReport: buildLossReport(sourcePackage, [command.sectionPath]),
    changed: true
  }
}
