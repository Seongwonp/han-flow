import AdmZip from 'adm-zip'
import { join } from 'path'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { createRoundTripHwpx } from '../fixtures/public/create_synthetic_hwpx'

// 2단계 A1~A3(표 셀 Enter) 시험용 표. 공개 round-trip fixture section 끝에 붙인다.
// - `nested-outer`: 바깥 셀(`바깥`)과, 안쪽 표 → 그 안 표(깊이 2)가 든 셀. 가장 안쪽 셀에 문단 둘(`깊은 하나`·`깊은 둘`)이 있다.
// - `cell-mixed`: 셀 하나에 [일반 `보통`, 여러 run `앞`+`뒤`, `hp:t` 없는 빈 문단, 수식과 글자 `식`, 일반 `끝`] 문단.
// - `cell-colspan`: colSpan 2 병합 셀(`가로 병합`) 하나.
export const CELL_STRUCTURE_SECTION = 'Contents/section0.xml'

const paragraph = (body: string) => `<hp:p paraPrIDRef="0">${body}</hp:p>`
const run = (text: string, charPr = 0) => `<hp:run charPrIDRef="${charPr}"><hp:t>${text}</hp:t></hp:run>`
const lineseg = '<hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000"/></hp:linesegarray>'
const cell = (column: number, paragraphs: string, { colSpan = 1, width = 3000 } = {}) =>
  `<hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="${colSpan}" rowSpan="1"/>` +
  `<hp:cellSz width="${width}" height="1000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList>${paragraphs}</hp:subList></hp:tc>`
const table = (id: string, colCnt: number, cells: string) =>
  `<hp:tbl id="${id}" rowCnt="1" colCnt="${colCnt}" pageBreak="CELL"><hp:sz width="${colCnt * 3000}" height="1000"/><hp:tr>${cells}</hp:tr></hp:tbl>`
const tableParagraph = (tbl: string) => `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${tbl}</hp:run></hp:p>`

const deepest = table('nested-deep', 1, cell(0, paragraph(run('깊은 하나') + lineseg) + paragraph(run('깊은 둘'))))
const inner = table('nested-inner', 1, cell(0, tableParagraph(deepest)))

export const CELL_STRUCTURE_TABLES =
  tableParagraph(table('nested-outer', 2, cell(0, paragraph(run('바깥'))) + cell(1, tableParagraph(inner)))) +
  tableParagraph(table('cell-mixed', 1, cell(0,
    paragraph(run('보통')) +
    paragraph(run('앞', 0) + run('뒤', 1)) +
    paragraph('<hp:run charPrIDRef="0"/>') +
    paragraph('<hp:run charPrIDRef="0"><hp:equation id="90"><hp:script>x</hp:script></hp:equation><hp:t>식</hp:t></hp:run>') +
    paragraph(run('끝'))
  ))) +
  tableParagraph(table('cell-colspan', 2, cell(0, paragraph(run('가로 병합')), { colSpan: 2, width: 6000 })))

/** 공개 round-trip fixture에 시험용 표를 붙인 파일(편집 엔진·복구 기록 시험용). */
export function createCellStructureHwpx(directory: string, fileName = 'han-flow-cell-structure.hwpx'): string {
  const base = createRoundTripHwpx(directory)
  const zip = new AdmZip(base)
  const xml = zip.readAsText(CELL_STRUCTURE_SECTION)
  zip.updateFile(CELL_STRUCTURE_SECTION, Buffer.from(xml.replace('</hs:sec>', `${CELL_STRUCTURE_TABLES}</hs:sec>`), 'utf8'))
  const path = join(directory, fileName)
  zip.writeZip(path)
  return path
}

/** 공개 round-trip fixture에 시험용 표를 붙인 package. */
export async function openCellStructureSource(fixture: string): Promise<HwpxSourcePackage> {
  const source = await HwpxSourcePackage.open(fixture)
  const xml = source.readEntry(CELL_STRUCTURE_SECTION).toString('utf8')
  return source.withEntry(CELL_STRUCTURE_SECTION, Buffer.from(xml.replace('</hs:sec>', `${CELL_STRUCTURE_TABLES}</hs:sec>`), 'utf8'))
}

/**
 * 나눈 문단(`fragment`)이 든 셀 `hp:subList` 밖 bytes가 그대로인지: subList 여는 tag까지와 닫는 tag부터가 같다. 그래서 셀
 * `hp:cellAddr`·`hp:cellSpan`·`hp:cellSz`와 다른 셀·바깥 표 bytes는 바뀌지 않았다.
 */
export function cellSubListBounds(before: string, fragment: string): { prefix: string; suffix: string } {
  const at = before.indexOf(fragment)
  if (at < 0) throw new Error('fragment를 찾을 수 없습니다.')
  const open = before.lastIndexOf('<hp:subList', at)
  const openEnd = before.indexOf('>', open) + 1
  return { prefix: before.slice(0, openEnd), suffix: before.slice(before.indexOf('</hp:subList>', at)) }
}
