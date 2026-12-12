import AdmZip from 'adm-zip'
import { join, resolve } from 'path'

// 병합이 선택 행·열에 걸친 표의 행·열 추가·삭제를 한/글 결과와 맞추기 위한 합성 표(직접 작성, 개인정보 없음).
// 한/글이 열 수 있도록 한/글이 저장한 공개 HWPX(`external/ext-pyhwpx-merge-3x3.hwpx`, Apache-2.0)를 바탕으로 쓰고 그 안 표 하나만
// 아래 모양으로 바꾼다. 셀 글은 원래 자리(`R<행>C<열>`)라 한/글이 셀 내용을 어디로 옮겼는지 저장본에서 읽을 수 있다.
// - M33: 3×3, 가운데 셀이 0–1행 세로 병합, 맨 아래 행이 3열 가로 병합(실제 문서 31개 표 모양)
// - M32: 3×2, 가운데 행이 2열 가로 병합(실제 문서 9개 표 모양)
// - V2: 3×2, 0열 0–1행 세로 병합(그 사이에 행 넣기·빼기)
// - H2: 2×3, 0행 0–1열 가로 병합(그 사이에 열 넣기·빼기)

export interface MergeShapeCell { row: number; col: number; rowSpan: number; colSpan: number; label: string }
export interface MergeShape { id: string; rows: number; cols: number; cells: MergeShapeCell[] }

export const TABLE_ACTIONS = [
  'TableInsertUpperRow',
  'TableInsertLowerRow',
  'TableDeleteRow',
  'TableInsertLeftColumn',
  'TableInsertRightColumn',
  'TableDeleteColumn'
] as const
export type TableAction = (typeof TABLE_ACTIONS)[number]
const ROW_ACTIONS: readonly TableAction[] = ['TableInsertUpperRow', 'TableInsertLowerRow', 'TableDeleteRow']

const c = (row: number, col: number, rowSpan = 1, colSpan = 1): MergeShapeCell => ({ row, col, rowSpan, colSpan, label: `R${row}C${col}` })

export const TABLE_MERGE_SHAPES: readonly MergeShape[] = [
  { id: 'M33', rows: 3, cols: 3, cells: [c(0, 0), c(0, 1, 2), c(0, 2), c(1, 0), c(1, 2), c(2, 0, 1, 3)] },
  { id: 'M32', rows: 3, cols: 2, cells: [c(0, 0), c(0, 1), c(1, 0, 1, 2), c(2, 0), c(2, 1)] },
  { id: 'V2', rows: 3, cols: 2, cells: [c(0, 0, 2), c(0, 1), c(1, 1), c(2, 0), c(2, 1)] },
  { id: 'H2', rows: 2, cols: 3, cells: [c(0, 0, 1, 2), c(0, 2), c(1, 0), c(1, 1), c(1, 2)] }
]

export const TABLE_MERGE_BASE = resolve(__dirname, 'external/ext-pyhwpx-merge-3x3.hwpx')
const SECTION = 'Contents/section0.xml'
const COLUMN_WIDTH = 12000
const ROW_HEIGHT = 1000

/** 한/글 셀 주소(열 글자 + 1부터 행 번호, 예: B1). */
export function hancomCellAddress(row: number, col: number): string {
  let letters = ''
  for (let value = col + 1; value > 0; value = Math.floor((value - 1) / 26)) letters = String.fromCharCode(65 + ((value - 1) % 26)) + letters
  return `${letters}${row + 1}`
}

/** 모양이 표 칸을 빈틈·겹침 없이 덮는지. 어긋나면 이유를 던진다. */
export function assertShapeCoversGrid(shape: MergeShape): void {
  const grid: string[][] = Array.from({ length: shape.rows }, () => new Array<string>(shape.cols).fill(''))
  for (const cell of shape.cells) {
    for (let row = cell.row; row < cell.row + cell.rowSpan; row++) {
      for (let col = cell.col; col < cell.col + cell.colSpan; col++) {
        if (row >= shape.rows || col >= shape.cols) throw new Error(`${shape.id}: ${cell.label}이 표 밖으로 나갑니다.`)
        if (grid[row][col]) throw new Error(`${shape.id}: ${cell.label}과 ${grid[row][col]}이 겹칩니다.`)
        grid[row][col] = cell.label
      }
    }
  }
  const hole = grid.flatMap((cells, row) => cells.map((label, col) => (label ? '' : `${row},${col}`))).find(Boolean)
  if (hole) throw new Error(`${shape.id}: ${hole} 칸을 덮는 셀이 없습니다.`)
}

/** 셀을 행 → 열 순(한/글·HWPX `hp:tc` 순서)으로. */
export function orderedCells(shape: MergeShape): MergeShapeCell[] {
  return [...shape.cells].sort((left, right) => left.row - right.row || left.col - right.col)
}

const cellXml = (cell: MergeShapeCell) =>
  '<hp:tc name="" header="0" hasMargin="0" protect="0" editable="0" dirty="0" borderFillIDRef="2">' +
  '<hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">' +
  `<hp:p id="0" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:t>${cell.label}</hp:t></hp:run></hp:p></hp:subList>` +
  `<hp:cellAddr colAddr="${cell.col}" rowAddr="${cell.row}"/><hp:cellSpan colSpan="${cell.colSpan}" rowSpan="${cell.rowSpan}"/>` +
  `<hp:cellSz width="${COLUMN_WIDTH * cell.colSpan}" height="${ROW_HEIGHT * cell.rowSpan}"/><hp:cellMargin left="510" right="510" top="141" bottom="141"/></hp:tc>`

/** 바탕 문서 표 여는 tag의 속성은 두고 행·열 수만 바꾼 `hp:tbl` XML. */
export function tableMergeXml(shape: MergeShape, openTag: string): string {
  assertShapeCoversGrid(shape)
  const open = openTag.replace(/rowCnt="\d+"/u, `rowCnt="${shape.rows}"`).replace(/colCnt="\d+"/u, `colCnt="${shape.cols}"`)
  const rows = Array.from({ length: shape.rows }, (_, row) =>
    `<hp:tr>${orderedCells(shape).filter((cell) => cell.row === row).map(cellXml).join('')}</hp:tr>`).join('')
  return `${open}<hp:sz width="${COLUMN_WIDTH * shape.cols}" widthRelTo="ABSOLUTE" height="${ROW_HEIGHT * shape.rows}" heightRelTo="ABSOLUTE" protect="0"/>` +
    '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>' +
    '<hp:outMargin left="283" right="283" top="283" bottom="283"/><hp:inMargin left="510" right="510" top="141" bottom="141"/>' +
    `${rows}</hp:tbl>`
}

/** 바탕 문서의 표 하나를 `shape` 표로 바꾼 HWPX를 `directory/<shape.id>.hwpx`로 쓴다. 표는 문서에 하나뿐이다. */
export function createTableMergeHwpx(directory: string, shape: MergeShape, basePath = TABLE_MERGE_BASE): string {
  const zip = new AdmZip(basePath)
  const xml = zip.readAsText(SECTION)
  const start = xml.indexOf('<hp:tbl ')
  const end = xml.indexOf('</hp:tbl>', start)
  if (start < 0 || end < 0 || xml.indexOf('<hp:tbl ', start + 1) >= 0) throw new Error('바탕 문서에 표가 정확히 하나 있어야 합니다.')
  const openTag = xml.slice(start, xml.indexOf('>', start) + 1)
  const replaced = xml.slice(0, start) + tableMergeXml(shape, openTag) + xml.slice(end + '</hp:tbl>'.length)
  zip.updateFile(SECTION, Buffer.from(replaced, 'utf8'))
  const path = join(directory, `${shape.id}.hwpx`)
  zip.writeZip(path)
  return path
}

export interface MergeJobPlan {
  id: string
  shape: string
  action: TableAction
  /** 문서 본문 최상위 표 순번(0부터). 합성 fixture는 표가 하나라 0. */
  table: number
  row: number
  col: number
  rowSpan: number
  colSpan: number
  /** 표 안 셀 순번(`hp:tc` 순서, 0부터). 한/글 첫 셀 list id에 더해 caret을 옮긴다. */
  ordinal: number
  /** 한/글 상태 표시줄 셀 주소(기대값). */
  address: string
  label: string
  /** 선택 행(행 동작)·열(열 동작)에 병합 셀이 닿는지(지금 Han-Flow가 닫는 경우). */
  touchesMerge: boolean
  /** 넣는 선·지우는 줄을 병합 셀이 가로지르는지(셀 안쪽 경계 기준). */
  crossesLine: boolean
}

function touchesMerge(shape: MergeShape, cell: MergeShapeCell, action: TableAction): boolean {
  if (ROW_ACTIONS.includes(action)) {
    return shape.cells.some((other) => other.rowSpan > 1 && other.row <= cell.row + cell.rowSpan - 1 && other.row + other.rowSpan - 1 >= cell.row)
  }
  return shape.cells.some((other) => other.colSpan > 1 && other.col <= cell.col + cell.colSpan - 1 && other.col + other.colSpan - 1 >= cell.col)
}

function crossesLine(shape: MergeShape, cell: MergeShapeCell, action: TableAction): boolean {
  const insideRow = (line: number) => shape.cells.some((other) => other.row < line && line < other.row + other.rowSpan)
  const insideCol = (line: number) => shape.cells.some((other) => other.col < line && line < other.col + other.colSpan)
  switch (action) {
    case 'TableInsertUpperRow': return insideRow(cell.row)
    case 'TableInsertLowerRow': return insideRow(cell.row + cell.rowSpan)
    case 'TableInsertLeftColumn': return insideCol(cell.col)
    case 'TableInsertRightColumn': return insideCol(cell.col + cell.colSpan)
    case 'TableDeleteRow': return touchesMerge(shape, cell, action)
    case 'TableDeleteColumn': return touchesMerge(shape, cell, action)
  }
}

/** 모양마다 셀 × 동작 작업. 기본은 병합이 선택 행·열에 닿는 작업만, `all`이면 전부(대조군 포함). */
export function planTableMergeJobs({ all = false, shapes = TABLE_MERGE_SHAPES }: { all?: boolean; shapes?: readonly MergeShape[] } = {}): MergeJobPlan[] {
  const jobs: MergeJobPlan[] = []
  for (const shape of shapes) {
    assertShapeCoversGrid(shape)
    orderedCells(shape).forEach((cell, ordinal) => {
      for (const action of TABLE_ACTIONS) {
        const touches = touchesMerge(shape, cell, action)
        if (!all && !touches) continue
        jobs.push({
          id: `${shape.id}-${cell.label}-${action.replace(/^Table/u, '')}`,
          shape: shape.id, action, table: 0,
          row: cell.row, col: cell.col, rowSpan: cell.rowSpan, colSpan: cell.colSpan,
          ordinal, address: hancomCellAddress(cell.row, cell.col), label: cell.label,
          touchesMerge: touches, crossesLine: crossesLine(shape, cell, action)
        })
      }
    })
  }
  return jobs
}
