import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ViewerTable } from '../../src/core/document/viewer_document'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import {
  assertShapeCoversGrid,
  createTableMergeHwpx,
  hancomCellAddress,
  orderedCells,
  planTableMergeJobs,
  TABLE_MERGE_SHAPES
} from '../fixtures/public/create_table_merge_fixtures'

// 병합이 선택 행·열에 걸친 표 한/글 기준 결과(`npm run corpus:table-reference`)용 합성 표와 작업 계획.
const directory = mkdtempSync(join(tmpdir(), 'han-flow-merge-reference-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))

async function onlyTable(path: string): Promise<ViewerTable> {
  const document = await decodeViewerDocument(await HwpxSourcePackage.open(path))
  const tables = document.sections.flatMap((section) => section.blocks.flatMap((block) => block.content)).filter((item): item is ViewerTable => item.type === 'table')
  expect(tables).toHaveLength(1)
  return tables[0]
}

describe('병합 표 한/글 기준 fixture', () => {
  it.each(TABLE_MERGE_SHAPES.map((shape) => [shape.id, shape] as const))('%s 모양을 Han-Flow parser가 그대로 읽는다', async (_id, shape) => {
    const table = await onlyTable(createTableMergeHwpx(directory, shape))
    expect([table.rowCount, table.columnCount]).toEqual([shape.rows, shape.cols])
    const cells = table.rows.flatMap((row) => row.cells).map((cell) => ({
      row: cell.row, col: cell.column, rowSpan: cell.rowSpan, colSpan: cell.columnSpan,
      label: cell.paragraphs.flatMap((paragraph) => paragraph.content.flatMap((item) => (item.type === 'text' ? [item.text] : []))).join('')
    }))
    expect(cells).toEqual(orderedCells(shape))
  })

  it('모양 검사는 겹침·빈 칸을 거부한다', () => {
    expect(() => assertShapeCoversGrid({ id: 'X', rows: 1, cols: 2, cells: [{ row: 0, col: 0, rowSpan: 1, colSpan: 1, label: 'a' }] })).toThrow('덮는 셀이 없습니다')
    expect(() => assertShapeCoversGrid({ id: 'X', rows: 1, cols: 2, cells: [
      { row: 0, col: 0, rowSpan: 1, colSpan: 2, label: 'a' }, { row: 0, col: 1, rowSpan: 1, colSpan: 1, label: 'b' }
    ] })).toThrow('겹칩니다')
  })

  it('한/글 셀 주소는 열 글자 + 1부터 행 번호', () => {
    expect([hancomCellAddress(0, 0), hancomCellAddress(1, 2), hancomCellAddress(9, 25), hancomCellAddress(0, 26)]).toEqual(['A1', 'C2', 'Z10', 'AA1'])
  })

  it('작업 계획: 병합이 닿는 셀·동작만, id는 겹치지 않는다', () => {
    const jobs = planTableMergeJobs()
    expect(jobs).toHaveLength(66)
    expect(new Set(jobs.map((job) => job.id)).size).toBe(jobs.length)
    expect(jobs.every((job) => job.touchesMerge)).toBe(true)
    expect(planTableMergeJobs({ all: true })).toHaveLength(126)
    // M33 가운데 세로 병합(0–1행) 사이에 행 넣기: 1행 셀 위·0행 셀 아래가 선을 가로지른다. 병합 셀 자체 아래 넣기는 가로지르지 않는다.
    const find = (id: string) => jobs.find((job) => job.id === id)
    expect(find('M33-R1C0-InsertUpperRow')).toMatchObject({ crossesLine: true, ordinal: 3, address: 'A2' })
    expect(find('M33-R0C0-InsertLowerRow')?.crossesLine).toBe(true)
    expect(find('M33-R0C1-InsertLowerRow')?.crossesLine).toBe(false)
    expect(find('H2-R1C1-InsertLeftColumn')).toMatchObject({ crossesLine: true, address: 'B2' })
    expect(find('M33-R2C0-InsertUpperRow')).toBeUndefined()
  })
})
