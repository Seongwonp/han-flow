import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { ViewerTable } from '../../src/core/document/viewer_document'
import { cellMinimumHeight } from '../../src/core/layout/cell_fragment'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createGrownCellTableHwpx } from '../fixtures/public/create_synthetic_hwpx'

describe('한/글이 내용 때문에 키운 표 셀 높이', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-grown-cell-'))
  let table: ViewerTable
  beforeAll(async () => {
    const document = await decodeViewerDocument(await HwpxSourcePackage.open(createGrownCellTableHwpx(directory)))
    table = document.sections[0].blocks.flatMap((block) => block.content).find((item): item is ViewerTable => item.type === 'table')!
  })
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('줄 배치가 선언 높이보다 길면 한/글처럼 키운 높이(줄 배치 + 위아래 여백)를 둔다', () => {
    const [grown, stale, noLineSegments, short] = table.rows[0].cells
    expect(grown.height).toBe(1000)
    expect(grown.layoutHeight).toBe(2200)
    // 표 전체 선언 크기(`hp:sz`)는 한/글이 키운 크기와 같다.
    expect(table.height).toBe(2200)
    // 글자를 지워 줄 배치가 낡은 셀, 줄 배치가 없는 셀(새 문단), 내용이 짧은 셀은 선언 높이만 쓴다.
    expect(stale.layoutHeight).toBeUndefined()
    expect(noLineSegments.layoutHeight).toBeUndefined()
    expect(short.layoutHeight).toBeUndefined()
  })

  test('셀 최소 높이는 선언 높이와 한/글 줄 배치 높이 가운데 큰 값이고 쪽 한도로 줄인다', () => {
    const [grown, stale] = table.rows[0].cells
    expect(cellMinimumHeight(grown)).toBe(2200)
    expect(cellMinimumHeight(stale)).toBe(1000)
    expect(cellMinimumHeight(grown, 1500)).toBe(1500)
    expect(cellMinimumHeight({ ...grown, splitTop: true })).toBeUndefined()
  })
})
