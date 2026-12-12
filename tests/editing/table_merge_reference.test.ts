import { mkdtempSync, readFileSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  applyReplaceTableFragmentCommand,
  planDeleteTableColumn,
  planDeleteTableRow,
  planInsertTableColumnAfter,
  planInsertTableColumnBefore,
  planInsertTableRowAfter,
  planInsertTableRowBefore
} from '../../src/core/editing/table_patch'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { editingCapabilities } from '../../src/core/editing/editing_capability'
import { EditorSelection } from '../../src/core/editing/selection'
import { listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { ViewerTable } from '../../src/core/document/viewer_document'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createTableMergeHwpx, TABLE_MERGE_SHAPES } from '../fixtures/public/create_table_merge_fixtures'

// 2단계 C4: 병합이 선택 행·열에 걸친 표의 행·열 추가·삭제를 한/글 결과와 맞춘다. 한/글로 만든 기준 결과(합성 표 4종 × 66작업,
// `npm run corpus:table-reference -- --hancom`)를 공개 golden(`table_merge_reference.json`)으로 두고, 작업마다 같은 셀에서 Han-Flow
// planner를 돌려 표 모양(행·열 수, 셀 주소·span, 셀 글 자리)이 같은지, 실행 취소가 원래 bytes인지 본다. 한/글이 거부한 작업은 Han-Flow도 거부한다.
const SECTION = 'Contents/section0.xml'
type Cell = [number, number, number, number, string]
interface ReferenceJob { id: string; shape: string; action: string; label: string; refused?: true; after?: { rows: number; cols: number; cells: Cell[] } }
const reference = JSON.parse(readFileSync(join(__dirname, '../fixtures/public/table_merge_reference.json'), 'utf8')) as { jobs: ReferenceJob[] }

const PLANNERS = {
  TableInsertUpperRow: planInsertTableRowBefore,
  TableInsertLowerRow: planInsertTableRowAfter,
  TableDeleteRow: planDeleteTableRow,
  TableInsertLeftColumn: planInsertTableColumnBefore,
  TableInsertRightColumn: planInsertTableColumnAfter,
  TableDeleteColumn: planDeleteTableColumn
} as const

const directory = mkdtempSync(join(tmpdir(), 'han-flow-merge-replay-'))
afterAll(() => rmSync(directory, { recursive: true, force: true }))
const paths = new Map(TABLE_MERGE_SHAPES.map((shape) => [shape.id, createTableMergeHwpx(directory, shape)]))

function caretAt(source: HwpxSourcePackage, text: string): EditorSelection {
  const anchor = listHwpxTextAnchors(source, SECTION).find((item) => item.text === text)
  if (!anchor) throw new Error(`anchor 없음: ${text}`)
  return { sectionPath: SECTION, anchorTextNodeId: anchor.textNodeId, anchorOffset: 0, focusTextNodeId: anchor.textNodeId, focusOffset: 0 }
}

const textAt = (source: HwpxSourcePackage, id: string) => listHwpxTextAnchors(source, SECTION).find((item) => item.textNodeId === id)?.text

async function onlyTable(source: HwpxSourcePackage): Promise<ViewerTable> {
  const document = await decodeViewerDocument(source)
  const tables = document.sections.flatMap((section) => section.blocks.flatMap((block) => block.content)).filter((item): item is ViewerTable => item.type === 'table')
  expect(tables).toHaveLength(1)
  return tables[0]
}

const shapeOf = (table: ViewerTable) => ({
  rows: table.rowCount,
  cols: table.columnCount,
  cells: table.rows.flatMap((row) => row.cells).map((cell): Cell => [
    cell.row, cell.column, cell.rowSpan, cell.columnSpan,
    cell.paragraphs.flatMap((paragraph) => paragraph.content.flatMap((item) => (item.type === 'text' ? [item.text] : []))).join('')
  ])
})

describe('병합이 걸친 표 행·열: 한/글 기준 결과와 같다(2단계 C4)', () => {
  it('golden은 66작업(한/글 거부 2)', () => {
    expect(reference.jobs).toHaveLength(66)
    expect(reference.jobs.filter((job) => job.refused).map((job) => job.id)).toEqual(['M33-R2C0-DeleteColumn', 'M32-R1C0-DeleteColumn'])
  })

  it.each(reference.jobs.map((job) => [job.id, job] as const))('%s', async (_id, job) => {
    const source = await HwpxSourcePackage.open(paths.get(job.shape)!)
    const selection = caretAt(source, job.label)
    const planner = PLANNERS[job.action as keyof typeof PLANNERS]
    if (job.refused) {
      expect(() => planner(source, selection)).toThrow('하나 이상의 열')
      return
    }
    const plan = planner(source, selection)
    expect(() => assertReplayableTransaction({
      id: 't', baseRevision: source.revision, commands: [plan.command], selectionBefore: undefined, selectionAfter: undefined,
      inputType: 'test', timestamp: 0
    } as never, source)).not.toThrow()
    const result = applyReplaceTableFragmentCommand(source, plan.command)
    expect(result.changed).toBe(true)
    const restored = applyReplaceTableFragmentCommand(result.package, result.inverse!)
    expect(restored.package.readEntry(SECTION)).toEqual(source.readEntry(SECTION))
    expect(shapeOf(await onlyTable(result.package))).toEqual(job.after)
    // caret: 넣기는 같은 셀 글, 지우기는 남은 셀 글을 가리킨다.
    const after = textAt(result.package, plan.selectionAfter.anchorTextNodeId)
    if (job.action.startsWith('TableInsert')) expect(after).toBe(job.label)
    else expect(job.after!.cells.map((cell) => cell[4])).toContain(after)
  })

  it('capability가 연 셀은 행 아래 추가·열 오른쪽 추가·행 삭제를 코어도 받는다', async () => {
    let opened = 0
    for (const shape of TABLE_MERGE_SHAPES) {
      const source = await HwpxSourcePackage.open(paths.get(shape.id)!)
      const document = await decodeViewerDocument(source)
      for (const cell of shape.cells) {
        const selection = caretAt(source, cell.label)
        if (!editingCapabilities(document, selection).tableStructure.available) continue
        opened += 1
        for (const planner of [planInsertTableRowAfter, planInsertTableColumnAfter, planDeleteTableRow]) {
          expect(() => planner(source, selection)).not.toThrow()
        }
      }
    }
    // 합성 표 21개 셀 모두 연다.
    expect(opened).toBe(TABLE_MERGE_SHAPES.reduce((sum, shape) => sum + shape.cells.length, 0))
  })
})
