import AdmZip from 'adm-zip'
import { join } from 'path'

const header = `<?xml version="1.0" encoding="UTF-8"?>
<hh:head xmlns:hh="http://www.hancom.co.kr/hwpml/2011/head" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hh:fontfaces><hh:fontface lang="HANGUL"><hh:font id="0" face="HanFlow Test Sans"/></hh:fontface></hh:fontfaces>
  <hh:charProperties><hh:charPr id="0" height="1000" textColor="#123456"><hh:fontRef hangul="0"/><hh:bold/></hh:charPr></hh:charProperties>
  <hh:numberings><hh:numbering id="1"><hh:paraHead level="1" numFormat="DIGIT">^1.</hh:paraHead></hh:numbering></hh:numberings>
  <hh:bullets><hh:bullet id="1" char="-"/></hh:bullets>
  <hh:paraProperties><hh:paraPr id="0"><hh:align horizontal="LEFT"/><hh:heading type="NONE" idRef="0" level="0"/><hh:lineSpacing value="160"/><hh:margin><hc:left value="0"/><hc:right value="0"/><hc:prev value="0"/><hc:next value="0"/></hh:margin></hh:paraPr><hh:paraPr id="1"><hh:heading type="BULLET" idRef="1" level="0"/><hh:margin><hc:left value="0"/><hc:right value="0"/><hc:prev value="0"/><hc:next value="0"/></hh:margin></hh:paraPr><hh:paraPr id="2"><hh:heading type="NUMBER" idRef="1" level="0"/><hh:margin><hc:left value="0"/><hc:right value="0"/><hc:prev value="0"/><hc:next value="0"/></hh:margin></hh:paraPr><hh:paraPr id="3"><hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar"><hh:margin><hc:left value="120"/><hc:right value="240"/><hc:prev value="360"/><hc:next value="480"/></hh:margin><hh:lineSpacing type="PERCENT" value="130"/></hp:case><hp:default><hh:margin><hc:left value="1200"/><hc:right value="2400"/><hc:prev value="3600"/><hc:next value="4800"/></hh:margin><hh:lineSpacing type="PERCENT" value="200"/></hp:default></hp:switch></hh:paraPr></hh:paraProperties>
  <hh:borderFills><hh:borderFill id="1"><hh:leftBorder type="SOLID" width="0.12" color="#000000"/><hh:rightBorder type="SOLID" width="0.12" color="#000000"/><hh:topBorder type="SOLID" width="0.12" color="#000000"/><hh:bottomBorder type="SOLID" width="0.12" color="#000000"/><hc:fillBrush><hc:winBrush faceColor="#EEEEEE"/></hc:fillBrush></hh:borderFill></hh:borderFills>
</hh:head>`

const cell = (row: number, height: number, label: string, headerCell = false) => `<hp:tr><hp:tc borderFillIDRef="1" header="${headerCell ? 1 : 0}"><hp:cellAddr colAddr="0" rowAddr="${row}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="6000" height="${height}"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList vertAlign="CENTER"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${label}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="${height}"/></hp:linesegarray></hp:p></hp:subList></hp:tc></hp:tr>`

const section0 = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:startNum page="0"/><hp:visibility hideFirstPageNum="0"/><hp:pagePr width="10000" height="10000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="-"/></hp:secPr><hp:header id="1" applyPageType="BOTH"><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>공개 머리말</hp:t></hp:run></hp:p></hp:subList></hp:header><hp:header id="4" applyPageType="EVEN"><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>짝수 쪽 머리말</hp:t></hp:run></hp:p></hp:subList></hp:header><hp:footer id="2" applyPageType="BOTH"><hp:subList><hp:p paraPrIDRef="1"><hp:run charPrIDRef="0"><hp:pic><hp:curSz width="200" height="200"/><hc:img xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core" binaryItemIDRef="image1"/></hp:pic><hp:t>공개 꼬리말</hp:t></hp:run></hp:p><hp:p paraPrIDRef="2"><hp:run charPrIDRef="0"><hp:t>첫 항목</hp:t></hp:run></hp:p><hp:p paraPrIDRef="2"><hp:run charPrIDRef="0"><hp:t>둘째 항목</hp:t></hp:run></hp:p></hp:subList></hp:footer><hp:tbl id="public-table" rowCnt="4" colCnt="1" pageBreak="CELL" repeatHeader="1"><hp:sz width="6000" height="8500"/>${cell(0, 1000, '공개 헤더', true)}${cell(1, 3000, '긴 설명')}${cell(2, 500, '다음 제목')}${cell(3, 4000, '다음 본문')}</hp:tbl></hp:run></hp:p>
</hs:sec>`

const section1 = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:startNum page="5"/><hp:pageNum pos="BOTTOM_RIGHT" formatType="DIGIT" sideChar=""/></hp:secPr><hp:header id="3" applyPageType="BOTH"><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>둘째 구역 머리말</hp:t></hp:run></hp:p></hp:subList></hp:header><hp:pic><hp:curSz width="1000" height="1000"/><hc:img binaryItemIDRef="image1"/></hp:pic><hp:t>이미지 뒤 텍스트</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
</hs:sec>`

const columnCell = (
  row: number,
  column: number,
  label: string,
  paragraphId: number,
  headerCell = false
) => `<hp:tc borderFillIDRef="1" header="${headerCell ? 1 : 0}"><hp:cellAddr colAddr="${column}" rowAddr="${row}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="2000" height="2000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList vertAlign="CENTER"><hp:p id="${paragraphId}" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${label}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="2000"/></hp:linesegarray></hp:p></hp:subList></hp:tc>`

const columnTableSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p id="1" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="12000" height="12000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr><hp:tbl id="column-table" rowCnt="3" colCnt="3" pageBreak="CELL" repeatHeader="1"><hp:sz width="6000" height="6000"/>
    <hp:tr>${columnCell(0, 0, 'H1', 100, true)}${columnCell(0, 1, 'H2', 101, true)}${columnCell(0, 2, 'H3', 102, true)}</hp:tr>
    <hp:tr>${columnCell(1, 0, 'A1', 110)}${columnCell(1, 1, 'A2', 111)}${columnCell(1, 2, 'A3', 112)}</hp:tr>
    <hp:tr>${columnCell(2, 0, 'B1', 120)}${columnCell(2, 1, 'B2', 121)}${columnCell(2, 2, 'B3', 122)}</hp:tr>
  </hp:tbl></hp:run></hp:p>
</hs:sec>`

const listMarkerSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p id="1" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="12000" height="12000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr><hp:t>목록 구조 회귀</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
  <hp:p id="2" paraPrIDRef="1"><hp:run charPrIDRef="0"><hp:t>글머리표 첫 항목</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="1000" vertsize="1000"/></hp:linesegarray></hp:p>
  <hp:p id="3" paraPrIDRef="1"><hp:run charPrIDRef="0"><hp:t>글머리표 둘째 항목</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="2000" vertsize="1000"/></hp:linesegarray></hp:p>
  <hp:p id="4" paraPrIDRef="2"><hp:run charPrIDRef="0"><hp:t>번호 첫 항목</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="3000" vertsize="1000"/></hp:linesegarray></hp:p>
  <hp:p id="5" paraPrIDRef="2"><hp:run charPrIDRef="0"><hp:t>번호 둘째 항목</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="4000" vertsize="1000"/></hp:linesegarray></hp:p>
</hs:sec>`

const multiColumnBody = [
  ['2', '3000', '두 단 문서의 둘째 문단', '0'],
  ['3', '6000', '명시적 단 나눔 뒤 첫 문단', '1'],
  ['4', '9000', '오른쪽 단 둘째 문단', '0'],
  ['5', '12000', '오른쪽 단 셋째 문단', '0'],
  ['6', '15000', '둘째 페이지 첫 문단', '0'],
  ['7', '18000', '둘째 페이지 둘째 문단', '0']
].map(([id, top, text, columnBreak]) =>
  `<hp:p id="${id}" paraPrIDRef="0" columnBreak="${columnBreak}"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="${top}" vertsize="3000"/></hp:linesegarray></hp:p>`
).join('\n  ')

const multiColumnSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p id="1" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="30000" height="12000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr><hp:ctrl><hp:colPr id="columns-2" type="NEWSPAPER" layout="LEFT" colCount="2" sameSz="1" sameGap="600"/></hp:ctrl><hp:t>두 단 문서의 첫 문단</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="3000"/></hp:linesegarray></hp:p>
  ${multiColumnBody}
</hs:sec>`

const transparentPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+X4nHCwAAAABJRU5ErkJggg==', 'base64')
const HWPX_MIMETYPE = 'application/hwp+zip'

function addMimetype(zip: AdmZip): void {
  const entry = zip.addFile('mimetype', Buffer.from(HWPX_MIMETYPE))
  entry.header.method = 0
}

const cellFragmentHeader = header.replace('height="1000"', 'height="500"')
const fragmentParagraphs = Array.from({ length: 15 }, (_, index) =>
  `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>P${String(index + 1).padStart(2, '0')}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="2000"/></hp:linesegarray></hp:p>`
).join('')

const cellFragmentSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="20000" height="21000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr><hp:tbl id="cell-fragment-table" rowCnt="2" colCnt="1" pageBreak="CELL" repeatHeader="1"><hp:sz width="12000" height="32200"/>${cell(0, 2000, 'H', true)}<hp:tr><hp:tc borderFillIDRef="1"><hp:cellAddr colAddr="0" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="30200"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList vertAlign="CENTER">${fragmentParagraphs}</hp:subList></hp:tc></hp:tr></hp:tbl></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="32200"/></hp:linesegarray></hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:tbl id="anchor-table" rowCnt="1" colCnt="1" pageBreak="CELL"><hp:sz width="12000" height="2000"/>${cell(0, 2000, 'A')}</hp:tbl></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="2000"/></hp:linesegarray></hp:p>
</hs:sec>`

const compatibilityImages = Array.from({ length: 12 }, (_, index) =>
  `<hp:pic><hp:curSz width="1000" height="1000"/><hc:img binaryItemIDRef="image${index + 1}"/></hp:pic>`
).join('')

const compatibilitySection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="20000" height="21000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr>${compatibilityImages}</hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1200"/></hp:linesegarray></hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:tbl id="merged-table" rowCnt="3" colCnt="2" pageBreak="CELL"><hp:sz width="12000" height="6000"/>
    <hp:tr><hp:tc borderFillIDRef="1" header="1"><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="6000" height="2000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>H1</hp:t></hp:run></hp:p></hp:subList></hp:tc><hp:tc borderFillIDRef="1" header="1"><hp:cellAddr colAddr="1" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="6000" height="2000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>H2</hp:t></hp:run></hp:p></hp:subList></hp:tc></hp:tr>
    <hp:tr><hp:tc borderFillIDRef="1"><hp:cellAddr colAddr="0" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="2"/><hp:cellSz width="6000" height="4000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList vertAlign="CENTER"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>R</hp:t></hp:run></hp:p></hp:subList></hp:tc><hp:tc borderFillIDRef="1"><hp:cellAddr colAddr="1" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="6000" height="2000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>A</hp:t></hp:run></hp:p></hp:subList></hp:tc></hp:tr>
    <hp:tr><hp:tc borderFillIDRef="1"><hp:cellAddr colAddr="1" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="6000" height="2000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>B</hp:t></hp:run></hp:p></hp:subList></hp:tc></hp:tr>
  </hp:tbl></hp:run><hp:linesegarray><hp:lineseg vertpos="1200" vertsize="6000"/></hp:linesegarray></hp:p>
</hs:sec>`

export interface SyntheticHwpxOptions {
  sectionCount?: number
  paragraphsPerExtraSection?: number
  imageBytes?: number
  firstSectionExtraParagraphs?: number
  firstSectionPageWidth?: number
  firstSectionPageHeight?: number
  firstSectionMargin?: number
  firstSectionTableWidth?: number
  fileName?: string
}

function paragraphs(sectionIndex: number, paragraphCount: number): string {
  return Array.from({ length: paragraphCount }, (_, paragraphIndex) =>
    `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>성능 측정 section ${sectionIndex} paragraph ${paragraphIndex}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>`
  ).join('')
}

function extraSection(sectionIndex: number, paragraphCount: number): string {
  return `<?xml version="1.0" encoding="UTF-8"?><hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">${paragraphs(sectionIndex, paragraphCount)}</hs:sec>`
}

export function createSyntheticHwpx(directory: string, options: SyntheticHwpxOptions = {}): string {
  const sectionCount = Math.max(options.sectionCount ?? 2, 2)
  const paragraphsPerExtraSection = options.paragraphsPerExtraSection ?? 1
  const path = join(directory, options.fileName ?? 'han-flow-public.hwpx')
  const zip = new AdmZip()
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section1.xml', Buffer.from(section1))
  const firstSectionPageWidth = options.firstSectionPageWidth ?? 10000
  const firstSectionPageHeight = options.firstSectionPageHeight ?? 10000
  const firstSectionMargin = options.firstSectionMargin ?? 1000
  const firstSectionTableWidth = options.firstSectionTableWidth ?? 6000
  const firstSection = section0
    .replace(
      '<hp:pagePr width="10000" height="10000">',
      `<hp:pagePr width="${firstSectionPageWidth}" height="${firstSectionPageHeight}">`
    )
    .replace(
      '<hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/>',
      `<hp:margin left="${firstSectionMargin}" right="${firstSectionMargin}" top="${firstSectionMargin}" bottom="${firstSectionMargin}" header="300" footer="300"/>`
    )
    .replace('<hp:sz width="6000" height="8500"/>', `<hp:sz width="${firstSectionTableWidth}" height="8500"/>`)
    .replaceAll('<hp:cellSz width="6000"', `<hp:cellSz width="${firstSectionTableWidth}"`)
    .replace('</hs:sec>', `${paragraphs(0, options.firstSectionExtraParagraphs ?? 0)}</hs:sec>`)
  zip.addFile('Contents/section0.xml', Buffer.from(firstSection))
  for (let sectionIndex = 2; sectionIndex < sectionCount; sectionIndex += 1) {
    zip.addFile(`Contents/section${sectionIndex}.xml`, Buffer.from(extraSection(sectionIndex, paragraphsPerExtraSection)))
  }
  const imageBytes = Math.max(options.imageBytes ?? transparentPng.length, transparentPng.length)
  zip.addFile('BinData/image1.png', Buffer.concat([transparentPng, Buffer.alloc(imageBytes - transparentPng.length)]))
  zip.writeZip(path)
  return path
}

export function createCellFragmentHwpx(directory: string, fileName = 'han-flow-cell-fragment.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip()
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(cellFragmentHeader))
  zip.addFile('Contents/section0.xml', Buffer.from(cellFragmentSection))
  zip.writeZip(path)
  return path
}

/**
 * 쪽을 넘는 한 열 바깥 표(직접 작성). 1행은 회색 구역 제목 행(머리글 아님), 2행 한 셀에 글자 문단 9개, 6열×5행 안쪽 표가 든 문단,
 * 글자 문단 3개가 차례로 든다. 측정 높이로 나누면 2행 셀이 안쪽 표 문단 앞에서 두 조각으로 나뉘어 뒤 조각에 안쪽 표가 간다.
 */
export const SPLIT_NESTED_TABLE_TEXTS = {
  heading: '구역 제목',
  before: Array.from({ length: 9 }, (_, index) => `앞 문단 ${index + 1}`),
  nested: Array.from({ length: 5 }, (_, row) => Array.from({ length: 6 }, (_, column) => `N${row + 1}${column + 1}`)),
  after: Array.from({ length: 3 }, (_, index) => `뒤 문단 ${index + 1}`)
}

export function createSplitNestedTableHwpx(directory: string, fileName = 'han-flow-split-nested-table.hwpx'): string {
  const texts = SPLIT_NESTED_TABLE_TEXTS
  const textParagraph = (text: string) => `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1500"/></hp:linesegarray></hp:p>`
  const nestedRows = texts.nested.map((cells, row) => `<hp:tr>${cells.map((text, column) =>
    `<hp:tc borderFillIDRef="1"><hp:cellAddr colAddr="${column}" rowAddr="${row}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="1900" height="1200"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hp:subList></hp:tc>`
  ).join('')}</hp:tr>`).join('')
  const nestedParagraph = `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:tbl id="nested-table" rowCnt="5" colCnt="6" pageBreak="NONE" repeatHeader="1"><hp:sz width="11400" height="6000"/><hp:pos treatAsChar="1" flowWithText="1" vertRelTo="PARA"/>${nestedRows}</hp:tbl></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="6000"/></hp:linesegarray></hp:p>`
  const body = [...texts.before.map(textParagraph), nestedParagraph, ...texts.after.map(textParagraph)].join('')
  const section = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="14000" height="21000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr><hp:tbl id="split-outer-table" rowCnt="2" colCnt="1" pageBreak="CELL" repeatHeader="1"><hp:sz width="12000" height="26200"/><hp:pos treatAsChar="1" flowWithText="1" vertRelTo="PARA"/><hp:tr><hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="1000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${texts.heading}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="800"/></hp:linesegarray></hp:p></hp:subList></hp:tc></hp:tr><hp:tr><hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="0" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="25200"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList vertAlign="TOP">${body}</hp:subList></hp:tc></hp:tr></hp:tbl></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="26200"/></hp:linesegarray></hp:p>
</hs:sec>`
  const path = join(directory, fileName)
  const zip = new AdmZip()
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(section))
  zip.writeZip(path)
  return path
}

/**
 * 한/글이 내용 때문에 키워 그린 셀(줄 배치가 선언 높이 `hp:cellSz`보다 길다)이 든 1행 4열 표. 셀마다:
 * 0 키운 셀(두 줄, 줄 배치 2000 + 여백 200 > 선언 1000), 1 글자를 지워 줄 배치가 낡은 셀(마지막 줄 시작 textpos 3 ≥ 글자 2),
 * 2 줄 배치 없는 셀(새로 만든 문단), 3 내용이 선언 높이보다 짧은 셀. `hp:sz` 높이는 한/글처럼 키운 크기(2200)다.
 */
export function createGrownCellTableHwpx(directory: string, fileName = 'han-flow-grown-cell-table.hwpx'): string {
  const twoLines = '<hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000"/><hp:lineseg textpos="3" vertpos="1000" vertsize="1000"/></hp:linesegarray>'
  const cellXml = (column: number, text: string, lineSegments: string) =>
    `<hp:tc borderFillIDRef="1"><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="3000" height="1000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run>${lineSegments}</hp:p></hp:subList></hp:tc>`
  const cells = [
    cellXml(0, '가나다라마바', twoLines),
    cellXml(1, '가나', twoLines),
    cellXml(2, '가나다라마바', ''),
    cellXml(3, '가', '<hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="600"/></hp:linesegarray>')
  ].join('')
  const section = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="14000" height="21000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr><hp:tbl id="grown-cell-table" rowCnt="1" colCnt="4" pageBreak="CELL" repeatHeader="1" noAdjust="1"><hp:sz width="12000" height="2200"/><hp:pos treatAsChar="1" flowWithText="1" vertRelTo="PARA"/><hp:tr>${cells}</hp:tr></hp:tbl></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="2200"/></hp:linesegarray></hp:p>
</hs:sec>`
  const path = join(directory, fileName)
  const zip = new AdmZip()
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(section))
  zip.writeZip(path)
  return path
}

export function createTableColumnHwpx(directory: string, fileName = 'han-flow-table-column.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(columnTableSection))
  zip.writeZip(path)
  return path
}

/**
 * 큰 단순 표 하나만 든 합성 문서(직접 작성). 첫 행은 반복 머리글, 나머지는 `R{행}C{열}` 글자를 담은 단순 텍스트 셀이다.
 * 기본값(120행×4열)은 표 원문이 약 200 KiB로, 표 구조 command의 history·복구 기록 크기 회귀에 쓴다.
 */
export function createLargeTableHwpx(
  directory: string,
  options: { rows?: number; columns?: number; fileName?: string } = {}
): string {
  const rows = options.rows ?? 120
  const columns = options.columns ?? 4
  const path = join(directory, options.fileName ?? 'han-flow-large-table.hwpx')
  const body = Array.from({ length: rows }, (_, row) =>
    `<hp:tr>${Array.from({ length: columns }, (_, column) =>
      columnCell(row, column, row === 0 ? `H${column + 1}` : `R${row}C${column + 1}`, 1000 + row * columns + column, row === 0)
    ).join('')}</hp:tr>`
  ).join('\n    ')
  const section = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p id="1" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="12000" height="12000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr><hp:tbl id="large-table" rowCnt="${rows}" colCnt="${columns}" pageBreak="CELL" repeatHeader="1"><hp:sz width="${columns * 2000}" height="${rows * 2000}"/>
    ${body}
  </hp:tbl></hp:run></hp:p>
</hs:sec>`
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(section))
  zip.writeZip(path)
  return path
}

export function createListMarkerHwpx(directory: string, fileName = 'han-flow-list-markers.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(listMarkerSection))
  zip.writeZip(path)
  return path
}

export function createMultiColumnHwpx(directory: string, fileName = 'han-flow-multi-column.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(multiColumnSection))
  zip.writeZip(path)
  return path
}

export function createParallelColumnHwpx(directory: string, fileName = 'han-flow-parallel-column.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(multiColumnSection.replace('type="NEWSPAPER"', 'type="PARALLEL"')))
  zip.writeZip(path)
  return path
}

export function createCompatibilityHwpx(directory: string, fileName = 'han-flow-compatibility.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip()
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(cellFragmentHeader))
  zip.addFile('Contents/section0.xml', Buffer.from(compatibilitySection))
  for (let index = 1; index <= 12; index += 1) {
    zip.addFile(`BinData/image${index}.png`, transparentPng)
  }
  zip.writeZip(path)
  return path
}

export function createInvalidHwpx(directory: string, fileName = 'han-flow-invalid.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip()
  addMimetype(zip)
  zip.addFile('Contents/section0.xml', Buffer.from(cellFragmentSection))
  zip.writeZip(path)
  return path
}

/**
 * 표지·목차·본문 3쪽짜리 공공기관 보고서 서식 구조(직접 작성한 합성 문서).
 * - 목차 표 첫 열의 `1.`·`2.`처럼 숫자로만 보이는 `hp:t`(XML 숫자 변환으로 `.`을 잃던 회귀)
 * - 한컴 문자표의 보충 사설 영역 글자 U+F03DA(키캡 글머리). 글꼴에 glyph가 없으면 PDF에서 글자로 추출되지 않는다.
 */
export const REPORT_TOC_PUA_MARKER = String.fromCodePoint(0xf03da)
export const REPORT_TOC_NUMERIC_TEXTS = ['1.', '2.', '3.', '4.', '007', '1e3', '0x10', ' 12 '] as const

const reportHeader = header
  .replace(
    '</hh:charProperties>',
    '<hh:charPr id="1" height="2400" textColor="#000000"><hh:fontRef hangul="0"/><hh:bold/></hh:charPr>' +
      '<hh:charPr id="2" height="1500" textColor="#000000"><hh:fontRef hangul="0"/></hh:charPr></hh:charProperties>'
  )
  .replace(
    '</hh:paraProperties>',
    '<hh:paraPr id="4"><hh:align horizontal="CENTER"/><hh:heading type="NONE" idRef="0" level="0"/><hh:lineSpacing value="160"/><hh:margin><hc:left value="0"/><hc:right value="0"/><hc:prev value="0"/><hc:next value="0"/></hh:margin></hh:paraPr>' +
      '<hh:paraPr id="5"><hh:align horizontal="RIGHT"/><hh:heading type="NONE" idRef="0" level="0"/><hh:lineSpacing value="160"/><hh:margin><hc:left value="0"/><hc:right value="500"/><hc:prev value="0"/><hc:next value="0"/></hh:margin></hh:paraPr></hh:paraProperties>'
  )

const reportCell = (row: number, column: number, width: number, height: number, text: string, paraPr = '0', charPr = '2') =>
  `<hp:tc borderFillIDRef="1"><hp:cellAddr colAddr="${column}" rowAddr="${row}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="${width}" height="${height}"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/><hp:subList vertAlign="CENTER"><hp:p paraPrIDRef="${paraPr}"><hp:run charPrIDRef="${charPr}">${text ? `<hp:t>${text}</hp:t>` : ''}</hp:run></hp:p></hp:subList></hp:tc>`

const reportParagraph = (text: string, options: { paraPr?: string; charPr?: string; pageBreak?: boolean } = {}) =>
  `<hp:p paraPrIDRef="${options.paraPr ?? '0'}"${options.pageBreak ? ' pageBreak="1"' : ''}><hp:run charPrIDRef="${options.charPr ?? '2'}"><hp:t>${text}</hp:t></hp:run></hp:p>`

const tocEntries: Array<[string, string, string]> = [
  ['1.', '추진 배경 및 목적', '1'],
  ['2.', '세부 추진 계획', '2'],
  ['3.', '', '3'],
  ['4.', '', '4']
]

const reportTocSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p paraPrIDRef="4"><hp:run charPrIDRef="1"><hp:secPr><hp:pagePr width="59528" height="84188"><hp:margin left="5102" right="5102" top="4252" bottom="4252" header="3600" footer="3600"/></hp:pagePr></hp:secPr><hp:t>합성 보고서 제목</hp:t></hp:run></hp:p>
  ${reportParagraph('2026. 10. 6.(화)', { paraPr: '4' })}
  ${reportParagraph('○○○○과', { paraPr: '4' })}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="2"><hp:tbl id="report-writer" rowCnt="1" colCnt="2" pageBreak="CELL"><hp:sz width="44000" height="1800"/><hp:tr>${reportCell(0, 0, 6000, 1800, '작 성 자', '4')}${reportCell(0, 1, 38000, 1800, '○○과장 ○○○ ☎000-0000')}</hp:tr></hp:tbl></hp:run></hp:p>
  ${reportParagraph('목    차', { paraPr: '4', charPr: '1', pageBreak: true })}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="2"><hp:tbl id="report-toc" rowCnt="${tocEntries.length}" colCnt="3" pageBreak="CELL"><hp:sz width="47450" height="${tocEntries.length * 3512}"/>${tocEntries.map(([number, title, page], row) =>
    `<hp:tr>${reportCell(row, 0, 3650, 3512, number, '5', '1')}${reportCell(row, 1, 39336, 3512, title)}${reportCell(row, 2, 4464, 3512, page, '4')}</hp:tr>`
  ).join('')}</hp:tbl></hp:run></hp:p>
  ${reportParagraph('1. 추진 배경', { charPr: '1', pageBreak: true })}
  ${reportParagraph('Ⅰ 개요')}
  ${reportParagraph(`${REPORT_TOC_PUA_MARKER} 둘째 수준 항목`)}
  ${reportParagraph('  ○ 셋째 수준 항목')}
  ${reportParagraph('    - 넷째 수준 항목')}
  ${reportParagraph(`  가. ${REPORT_TOC_PUA_MARKER} : 문자표 키캡 글머리`)}
  ${reportParagraph('  나. 숫자로만 된 글자 칸')}
  ${REPORT_TOC_NUMERIC_TEXTS.slice(4).map((text) => reportParagraph(text)).join('\n  ')}
</hs:sec>`

export function createReportTocHwpx(directory: string, fileName = 'han-flow-report-toc.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(reportHeader))
  zip.addFile('Contents/section0.xml', Buffer.from(reportTocSection))
  zip.writeZip(path)
  return path
}

/**
 * 공공기관 행사 계획 붙임 쪽의 내어쓰기 문단(직접 작성한 합성 문서).
 * 한/글은 음수 `hc:intent`(내어쓰기)를 첫 줄은 왼쪽 여백에서, 둘째 줄부터 `|intent|`만큼 들여 그린다.
 * 음수를 CSS `text-indent`로만 옮기면 첫 줄이 용지 왼쪽 밖으로 나가 PDF에서 잘린다.
 * 구역 첫 문단은 한/글 저장본처럼 `hp:secPr`만 든 빈 문단이다. 글자 칸이 없어 편집 시 합성 anchor
 * `#hp:p:0:empty`로 시작하고 첫 입력 뒤 새 `#hp:t:0` anchor로 바뀐다(편집 E2E가 이 전환을 따라가야 한다).
 */
const hangingIndentHeader = reportHeader.replace(
  '</hh:paraProperties>',
  '<hh:paraPr id="6"><hh:align horizontal="JUSTIFY"/><hh:heading type="NONE" idRef="0" level="0"/><hh:lineSpacing type="PERCENT" value="130"/><hh:margin><hc:intent value="-2620" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin></hh:paraPr>' +
    '<hh:paraPr id="7"><hh:align horizontal="JUSTIFY"/><hh:heading type="NONE" idRef="0" level="0"/><hh:lineSpacing type="PERCENT" value="160"/><hh:margin><hc:intent value="-15232" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin></hh:paraPr>' +
    '<hh:paraPr id="8"><hh:align horizontal="JUSTIFY"/><hh:heading type="NONE" idRef="0" level="0"/><hh:lineSpacing type="PERCENT" value="160"/><hh:margin><hc:intent value="-18704" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin></hh:paraPr>' +
    '<hh:paraPr id="9"><hh:align horizontal="LEFT"/><hh:heading type="BULLET" idRef="1" level="0"/><hh:lineSpacing type="PERCENT" value="140"/><hh:margin><hc:intent value="-4214" unit="HWPUNIT"/><hc:left value="1406" unit="HWPUNIT"/><hc:right value="458" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin></hh:paraPr>' +
    '<hh:paraPr id="10"><hh:align horizontal="CENTER"/><hh:heading type="NONE" idRef="0" level="0"/><hh:lineSpacing type="PERCENT" value="160"/><hh:margin><hc:intent value="-200" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin></hh:paraPr>' +
    '<hh:paraPr id="11"><hh:align horizontal="CENTER"/><hh:heading type="NONE" idRef="0" level="0"/><hh:lineSpacing type="PERCENT" value="160"/><hh:margin><hc:intent value="-4642" unit="HWPUNIT"/><hc:left value="0" unit="HWPUNIT"/><hc:right value="0" unit="HWPUNIT"/><hc:prev value="0" unit="HWPUNIT"/><hc:next value="0" unit="HWPUNIT"/></hh:margin></hh:paraPr></hh:paraProperties>'
).replace(
  '</hh:charProperties>',
  '<hh:charPr id="3" height="1000" textColor="#FF0000"><hh:fontRef hangul="0"/><hh:bold/></hh:charPr><hh:charPr id="4" height="1000" textColor="#000000"><hh:fontRef hangul="0"/><hh:bold/></hh:charPr></hh:charProperties>'
)

/**
 * 보도자료 머리 표의 좁은 셀: 가운데 정렬 문단에 셀 안쪽 폭(3251 - 2×510)보다 큰 내어쓰기(-4642, 실제 2321)가 있다.
 * 음수 text-indent를 그대로 쓰면 `배포`가 왼쪽 날짜 셀 끝과 겹친다.
 */
const pressCell = (column: number, width: number, text: string, paraPr: string, charPr: string) =>
  `<hp:tc borderFillIDRef="1"><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="${width}" height="2514"/><hp:cellMargin left="510" right="510" top="141" bottom="141"/><hp:subList vertAlign="CENTER"><hp:p paraPrIDRef="${paraPr}"><hp:run charPrIDRef="${charPr}"><hp:t>${text}</hp:t></hp:run></hp:p></hp:subList></hp:tc>`

export const PRESS_HEADER_CELL_TEXTS = ['보도시점', '2026.4.7.(화) 09:00', '배포', '2026.4.7.(화) 08:30'] as const

const pressHeaderTable = `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="2"><hp:tbl id="press-header" rowCnt="1" colCnt="4" pageBreak="CELL"><hp:sz width="31283" height="2514"/><hp:tr>${[
  pressCell(0, 4538, PRESS_HEADER_CELL_TEXTS[0], '10', '3'),
  pressCell(1, 12054, PRESS_HEADER_CELL_TEXTS[1], '4', '3'),
  pressCell(2, 3251, PRESS_HEADER_CELL_TEXTS[2], '11', '4'),
  pressCell(3, 11440, PRESS_HEADER_CELL_TEXTS[3], '4', '4')
].join('')}</hp:tr></hp:tbl></hp:run></hp:p>`

const hangingIndentSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="2"><hp:secPr><hp:pagePr width="59528" height="84188"><hp:margin left="5669" right="5669" top="2834" bottom="1417" header="1417" footer="1417"/></hp:pagePr></hp:secPr></hp:run></hp:p>
  ${reportParagraph('합성 행사 개최 계획', { paraPr: '4', charPr: '1' })}
  ${pressHeaderTable}
  ${reportParagraph('□ 행사 개요: 참여형 홍보 체계를 바탕으로 국민 참여 행사를 열고 지역 단위 활동 계획을 함께 공유하여 관심을 높인다', { paraPr: '6' })}
  ${reportParagraph('○ (일시) 2026. 4. 7.(화) 17:00 ~ 18:00', { paraPr: '7' })}
  ${reportParagraph('○ (참석) 정책국장, 진흥기관 부회장, 지역 담당 과장, 서포터즈 구성원, 관계 기관 담당자 등 약 15명이 참석하여 활동 계획을 함께 나눈다', { paraPr: '7' })}
  ${reportParagraph('※ 서포터즈: 교사, 창업가 등 이해도를 갖춘 관계자 10명 내외로 구성하고 분야별 활동 결과를 정리하여 공유한다', { paraPr: '8' })}
  ${reportParagraph('행사 뒤 활동 수기를 모아 우수 사례를 선정하고 영상 제작과 대외 홍보에 활용하며 활동자에게 포상한다', { paraPr: '9' })}
</hs:sec>`

export function createHangingIndentHwpx(directory: string, fileName = 'han-flow-hanging-indent.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(hangingIndentHeader))
  zip.addFile('Contents/section0.xml', Buffer.from(hangingIndentSection))
  zip.writeZip(path)
  return path
}

export const roundTripSentinels = {
  headerAttribute: 'han-flow-unknown-attribute',
  headerNode: 'han-flow-unknown-header-node',
  sectionAttribute: 'han-flow-unknown-section-attribute',
  sectionNode: 'han-flow-unknown-section-node',
  binary: Buffer.from([0x48, 0x46, 0x58, 0x00, 0xff, 0x10, 0x20])
} as const

export function createRoundTripHwpx(
  directory: string,
  fileName = 'han-flow-round-trip.hwpx'
): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)

  const roundTripHeader = header
    .replace(
      '<hh:head ',
      `<hh:head xmlns:hfx="urn:han-flow:unknown" hfx:sentinel="${roundTripSentinels.headerAttribute}" `
    )
    .replace(
      '</hh:head>',
      `<hfx:preserve>${roundTripSentinels.headerNode}</hfx:preserve></hh:head>`
    )
  const roundTripSection = section0
    .replace(
      '<hs:sec ',
      `<hs:sec xmlns:hfx="urn:han-flow:unknown" hfx:sentinel="${roundTripSentinels.sectionAttribute}" `
    )
    .replace(
      '</hs:sec>',
      `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t></hp:t></hp:run></hp:p><hfx:preserve>${roundTripSentinels.sectionNode}</hfx:preserve></hs:sec>`
    )

  zip.addFile('version.xml', Buffer.from('<?xml version="1.0"?><hv:HCFVersion xmlns:hv="urn:han-flow:version" version="1.4"/>'))
  zip.addFile('Contents/content.hpf', Buffer.from('<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf"/>'))
  zip.addFile('Contents/header.xml', Buffer.from(roundTripHeader))
  zip.addFile('Contents/section0.xml', Buffer.from(roundTripSection))
  zip.addFile('BinData/image1.png', transparentPng)
  zip.addFile('META-INF/container.xml', Buffer.from('<?xml version="1.0"?><container/>'))
  zip.addFile('Preview/PrvText.txt', Buffer.from('공개 round-trip fixture'))
  zip.addFile('Unknown/', Buffer.alloc(0))
  const unknownEntry = zip.addFile('Unknown/custom.bin', roundTripSentinels.binary)
  unknownEntry.header.method = 0
  zip.writeZip(path)
  return path
}

/**
 * 글자와 개체가 한 문단에 섞인 합성 문서(직접 작성, 개인정보 없음).
 * - 본문: 일반 문단 → 글자 + 글자처럼 취급한 수식 → 일반 문단 → 글자 + 글상자(`hp:rect`/`hp:drawText`) → 일반 문단
 * - 표 셀 하나: 글자 + 수식 문단, 일반 문단
 * 글자 입력은 되고 문단 나눔·병합·여러 문단 범위는 막혀야 하는 문단(capability `PARAGRAPH_HAS_OBJECT`)을 만든다.
 */
export const INLINE_OBJECT_TEXTS = {
  before: '앞 문단',
  equationLead: '수식 앞 ',
  equationTail: ' 수식 뒤',
  middle: '가운데 문단',
  textBoxLead: '글상자 앞 ',
  textBoxInner: '상자 안 글',
  after: '끝 문단',
  cellEquationLead: '셀 수식 앞 ',
  cellPlain: '셀 일반 문단'
} as const

const inlineEquation = (id: number) =>
  `<hp:equation id="${id}" zOrder="0" numberingType="EQUATION" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" version="Equation Version 60" baseLine="61" textColor="#000000" baseUnit="1000" lineMode="CHAR" font="HYhwpEQ"><hp:sz width="3000" widthRelTo="ABSOLUTE" height="1200" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="56" right="56" top="0" bottom="0"/><hp:script>a over b</hp:script></hp:equation>`
const inlineTextBox =
  `<hp:rect id="7001" zOrder="1" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" ratio="0"><hp:offset x="0" y="0"/><hp:orgSz width="4000" height="1600"/><hp:curSz width="4000" height="1600"/><hp:drawText lastWidth="4000" name="" editable="0"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${INLINE_OBJECT_TEXTS.textBoxInner}</hp:t></hp:run></hp:p></hp:subList><hp:textMargin left="100" right="100" top="100" bottom="100"/></hp:drawText><hp:sz width="4000" widthRelTo="ABSOLUTE" height="1600" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/></hp:rect>`
const inlineObjectParagraph = (runs: string) =>
  `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${runs}</hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1200"/></hp:linesegarray></hp:p>`
const inlineObjectSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="20000" height="20000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr></hp:run><hp:run charPrIDRef="0"><hp:t>구역 첫 문단</hp:t></hp:run></hp:p>
  ${inlineObjectParagraph(`<hp:t>${INLINE_OBJECT_TEXTS.before}</hp:t>`)}
  ${inlineObjectParagraph(`<hp:t>${INLINE_OBJECT_TEXTS.equationLead}</hp:t>${inlineEquation(7000)}<hp:t>${INLINE_OBJECT_TEXTS.equationTail}</hp:t>`)}
  ${inlineObjectParagraph(`<hp:t>${INLINE_OBJECT_TEXTS.middle}</hp:t>`)}
  ${inlineObjectParagraph(`<hp:t>${INLINE_OBJECT_TEXTS.textBoxLead}</hp:t>${inlineTextBox}`)}
  ${inlineObjectParagraph(`<hp:t>${INLINE_OBJECT_TEXTS.after}</hp:t>`)}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:tbl id="inline-object-table" rowCnt="1" colCnt="1"><hp:sz width="12000" height="3000"/><hp:tr><hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="12000" height="3000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${INLINE_OBJECT_TEXTS.cellEquationLead}</hp:t>${inlineEquation(7002)}</hp:run></hp:p><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${INLINE_OBJECT_TEXTS.cellPlain}</hp:t></hp:run></hp:p></hp:subList></hp:tc></hp:tr></hp:tbl></hp:run></hp:p>
</hs:sec>`

export function createInlineObjectHwpx(directory: string, fileName = 'han-flow-inline-objects.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(inlineObjectSection))
  zip.writeZip(path)
  return path
}

/**
 * 쪽보다 큰 개체·표 셀 안 글상자 합성 문서(직접 작성, 개인정보 없음). A4 쪽(본문 높이 72851 HWPUNIT).
 * - 선언 높이 100000인 글자처럼 취급한 수식
 * - 선언 높이 120000이고 글 60줄이 든 글상자(자리 차지)
 * - 1×2 표 왼쪽 셀 안 글자 + 셀보다 넓은 글자처럼 취급한 글상자
 * 자리 표시와 되살린 글이 쪽 본문을 넘지 않고(overflow 0), 화면과 PDF 글자 수가 같은지 verify:matrix가 확인한다.
 */
export const LONG_OBJECT_TEXTS = {
  before: '긴 개체 앞 문단',
  middle: '긴 수식 뒤 문단',
  tableLead: '셀 글상자 앞 ',
  boxInner: '셀 안 글상자 글',
  after: '끝 문단',
  boxLine: (index: number) => `쪽보다 긴 글상자 ${index + 1}번째 줄입니다`
} as const

const a4SecPr = '<hp:secPr><hp:pagePr width="59528" height="84189"><hp:margin left="5669" right="5669" top="5669" bottom="5669" header="2835" footer="2835"/></hp:pagePr></hp:secPr>'
const plainParagraph = (text: string) =>
  `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>`
const objectPos = (inline: boolean) =>
  `<hp:pos treatAsChar="${inline ? 1 : 0}" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>`
const textBox = (id: number, width: number, height: number, inline: boolean, paragraphs: string[]) =>
  `<hp:rect id="${id}" zOrder="${id}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" ratio="0"><hp:offset x="0" y="0"/><hp:orgSz width="${width}" height="${height}"/><hp:curSz width="${width}" height="${height}"/><hp:drawText lastWidth="${width}" name="" editable="0"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP">${paragraphs.map((text) => `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run></hp:p>`).join('')}</hp:subList><hp:textMargin left="283" right="283" top="283" bottom="283"/></hp:drawText><hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/>${objectPos(inline)}</hp:rect>`
const longObjectSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${a4SecPr}</hp:run><hp:run charPrIDRef="0"><hp:t>${LONG_OBJECT_TEXTS.before}</hp:t></hp:run></hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:equation id="8000" zOrder="0" numberingType="EQUATION" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" version="Equation Version 60" baseLine="86" textColor="#000000" baseUnit="1000" lineMode="CHAR" font="HYhwpEQ"><hp:sz width="40000" widthRelTo="ABSOLUTE" height="100000" heightRelTo="ABSOLUTE" protect="0"/>${objectPos(true)}<hp:script>sum from {i=1} to {n} i = {n(n+1)} over 2</hp:script></hp:equation></hp:run></hp:p>
  ${plainParagraph(LONG_OBJECT_TEXTS.middle)}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${textBox(8001, 46000, 120000, false, Array.from({ length: 60 }, (_, index) => LONG_OBJECT_TEXTS.boxLine(index)))}</hp:run></hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:tbl id="long-object-table" rowCnt="1" colCnt="2"><hp:sz width="40000" height="4000"/><hp:tr>${[0, 1].map((column) => `<hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="20000" height="4000"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/><hp:subList vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${column === 0 ? `<hp:t>${LONG_OBJECT_TEXTS.tableLead}</hp:t>${textBox(8002, 30000, 3000, true, [LONG_OBJECT_TEXTS.boxInner])}` : '<hp:t>오른쪽 셀</hp:t>'}</hp:run></hp:p></hp:subList></hp:tc>`).join('')}</hp:tr></hp:tbl></hp:run></hp:p>
  ${plainParagraph(LONG_OBJECT_TEXTS.after)}
</hs:sec>`

export function createLongObjectHwpx(directory: string, fileName = 'han-flow-long-objects.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(longObjectSection))
  zip.writeZip(path)
  return path
}

/**
 * 각주 40개(각 2~3줄)가 든 A4 합성 문서(직접 작성, 개인정보 없음). 각주를 모두 더하면 한 쪽보다 길어, 각주마다 번호 표시가
 * 놓인 쪽 아래에 놓이면서 본문이 각주 높이만큼 줄어 여러 쪽으로 나뉘어야 한다.
 */
export const FOOTNOTE_FLOW_COUNT = 40
const footnote = (index: number) =>
  `<hp:ctrl><hp:footNote number="${index + 1}" suffixChar="41" instId="${9000 + index}"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:ctrl><hp:autoNum num="${index + 1}" numType="FOOTNOTE"><hp:autoNumFormat type="DIGIT" suffixChar=")" supscript="0"/></hp:autoNum></hp:ctrl><hp:t>각주 ${index + 1}번 본문입니다. 구역 끝 각주 목록은 각주마다 나뉘어 쪽을 넘어 이어져야 합니다. 이 문장은 각주 하나가 여러 줄을 차지하도록 일부러 길게 적었습니다. 화면과 PDF의 글자 수가 같아야 합니다.</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hp:subList></hp:footNote></hp:ctrl>`
const footnoteFlowSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${a4SecPr}</hp:run><hp:run charPrIDRef="0"><hp:t>각주 40개 문서</hp:t></hp:run></hp:p>
  ${Array.from({ length: FOOTNOTE_FLOW_COUNT }, (_, index) =>
    `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>본문 ${index + 1}번 문단</hp:t>${footnote(index)}<hp:t/></hp:run><hp:linesegarray><hp:lineseg vertpos="${index * 1600}" vertsize="1000"/></hp:linesegarray></hp:p>`
  ).join('\n  ')}
</hs:sec>`

export function createFootnoteFlowHwpx(directory: string, fileName = 'han-flow-footnote-flow.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(footnoteFlowSection))
  zip.writeZip(path)
  return path
}

/**
 * 쪽 아래 각주 배치 검증용 A4 합성 문서(직접 작성, 개인정보 없음). 구역 정의에 한/글 기본 각주 모양(`hp:footNotePr`)을 둔다.
 * - 첫 본문 문단의 각주 1은 한 쪽보다 긴 문단 하나와 짧은 문단 하나로 되어 있어 쪽을 넘어 줄 단위로 나뉘어야 한다.
 * - 뒤 본문 문단 몇 개에 짧은 각주가 붙는다. 각주는 번호 표시가 놓인 쪽 아래(또는 이어지는 각주 다음)에서 시작해야 한다.
 * verify:matrix가 화면 overflow 0, 번호 표시와 각주 첫 조각의 쪽 일치, 화면과 PDF 글자 수, 긴 각주 편집·저장을 확인한다.
 */
export const LONG_FOOTNOTE_TEXTS = {
  title: '긴 각주 배치 시험 문서',
  longSentence: (index: number) => `긴 각주 ${index + 1}번째 문장은 쪽 아래 각주 영역이 한 쪽을 넘을 때 줄 단위로 나뉘어 다음 쪽으로 이어지는지 확인합니다. `,
  longTail: '긴 각주의 마지막 문단입니다.',
  body: (index: number) => `본문 ${index + 1}번 문단입니다. 쪽 아래 각주가 차지하는 높이만큼 본문이 줄어야 합니다.`,
  shortNote: (index: number) => `짧은 각주 ${index}번 본문입니다.`
} as const
export const LONG_FOOTNOTE_SENTENCES = 60
export const LONG_FOOTNOTE_BODY_PARAGRAPHS = 40
const LONG_FOOTNOTE_SHORT_ANCHORS = [6, 14, 22, 31]
const footNotePr = '<hp:footNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="-1" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="EACH_COLUMN" beneathText="0"/></hp:footNotePr>'
const flowNote = (number: number, paragraphs: string[]) =>
  `<hp:ctrl><hp:footNote number="${number}" suffixChar="41" instId="${9300 + number}"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP">${paragraphs.map((text, index) =>
    `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${index === 0 ? `<hp:ctrl><hp:autoNum num="${number}" numType="FOOTNOTE"><hp:autoNumFormat type="DIGIT" suffixChar=")" supscript="0"/></hp:autoNum></hp:ctrl>` : ''}<hp:t>${text}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>`
  ).join('')}</hp:subList></hp:footNote></hp:ctrl>`
const longFootnoteSection = () => {
  let number = 1
  const body = Array.from({ length: LONG_FOOTNOTE_BODY_PARAGRAPHS }, (_, index) => {
    const note = index === 0
      ? flowNote(number++, [Array.from({ length: LONG_FOOTNOTE_SENTENCES }, (_unused, sentence) => LONG_FOOTNOTE_TEXTS.longSentence(sentence)).join(''), LONG_FOOTNOTE_TEXTS.longTail])
      : LONG_FOOTNOTE_SHORT_ANCHORS.includes(index) ? flowNote(number, [LONG_FOOTNOTE_TEXTS.shortNote(number++)]) : ''
    return `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${LONG_FOOTNOTE_TEXTS.body(index)}</hp:t>${note}${note ? '<hp:t/>' : ''}</hp:run><hp:linesegarray><hp:lineseg vertpos="${(index + 1) * 1600}" vertsize="1000"/></hp:linesegarray></hp:p>`
  })
  return `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${a4SecPr.replace('</hp:secPr>', `${footNotePr}</hp:secPr>`)}</hp:run><hp:run charPrIDRef="0"><hp:t>${LONG_FOOTNOTE_TEXTS.title}</hp:t></hp:run></hp:p>
  ${body.join('\n  ')}
</hs:sec>`
}

export function createLongFootnoteHwpx(directory: string, fileName = 'han-flow-long-footnote.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(longFootnoteSection()))
  zip.writeZip(path)
  return path
}

/**
 * 편집 범위 확장 검증용 합성 문서(직접 작성, 개인정보 없음). A4 쪽 2쪽.
 * - 구역 첫 문단: 구역 정의와 머리말·꼬리말(양쪽 쪽에 같은 것이 나온다)
 * - 각주가 붙는 문단(각주 본문 앞에 자동 번호 control), 표만 든 문단(표 앞·뒤 글자 없음), 표 뒤 빈 `<hp:t/>` 문단
 * - 둘째 쪽(pageBreak) 문단에 미주
 * verify:matrix가 표 앞·뒤 글자·각주·미주 본문·머리말·꼬리말에 입력하고 저장한 뒤 다시 열어 글자를 확인한다.
 */
export const EDIT_SCOPE_TEXTS = {
  header: '편집 범위 머리말',
  footer: '편집 범위 꼬리말',
  title: '편집 범위 시험 문서',
  footnoteLead: '각주가 붙는 문장',
  footnoteBody: '각주 본문',
  tableCell: (row: number, column: number) => `표 ${row + 1}-${column + 1}`,
  afterTable: '표 뒤 문단',
  secondPage: '둘째 쪽 문단',
  endnoteBody: '미주 본문'
} as const

const scopeNote = (name: 'hp:footNote' | 'hp:endNote', number: number, text: string) =>
  `<hp:ctrl><${name} number="${number}" suffixChar="41" instId="${name === 'hp:footNote' ? 9100 : 9200}"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:ctrl><hp:autoNum num="${number}" numType="${name === 'hp:footNote' ? 'FOOTNOTE' : 'ENDNOTE'}"><hp:autoNumFormat type="DIGIT" suffixChar=")" supscript="0"/></hp:autoNum></hp:ctrl><hp:t>${text}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hp:subList></${name}></hp:ctrl>`
const scopeTable = (id: string) => `<hp:tbl id="${id}" rowCnt="1" colCnt="2" pageBreak="CELL" repeatHeader="0"><hp:sz width="40000" height="2000"/><hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:tr>${[0, 1].map((column) => `<hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="20000" height="2000"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/><hp:subList vertAlign="CENTER"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${EDIT_SCOPE_TEXTS.tableCell(0, column)}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hp:subList></hp:tc>`).join('')}</hp:tr></hp:tbl>`
const scopeLine = (top: number, height = 1000) => `<hp:linesegarray><hp:lineseg vertpos="${top}" vertsize="${height}"/></hp:linesegarray>`
const editScopeSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${a4SecPr}<hp:ctrl><hp:header id="1" applyPageType="BOTH"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${EDIT_SCOPE_TEXTS.header}</hp:t></hp:run></hp:p></hp:subList></hp:header></hp:ctrl><hp:ctrl><hp:footer id="2" applyPageType="BOTH"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="BOTTOM"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${EDIT_SCOPE_TEXTS.footer}</hp:t></hp:run></hp:p></hp:subList></hp:footer></hp:ctrl></hp:run><hp:run charPrIDRef="0"><hp:t>${EDIT_SCOPE_TEXTS.title}</hp:t></hp:run>${scopeLine(0)}</hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${EDIT_SCOPE_TEXTS.footnoteLead}</hp:t>${scopeNote('hp:footNote', 1, EDIT_SCOPE_TEXTS.footnoteBody)}<hp:t/></hp:run>${scopeLine(1600)}</hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${scopeTable('scope-table')}</hp:run>${scopeLine(3200, 2000)}</hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${scopeTable('scope-table-trailing')}<hp:t/></hp:run>${scopeLine(5400, 2000)}</hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${EDIT_SCOPE_TEXTS.afterTable}</hp:t></hp:run>${scopeLine(7600)}</hp:p>
  <hp:p paraPrIDRef="0" pageBreak="1"><hp:run charPrIDRef="0"><hp:t>${EDIT_SCOPE_TEXTS.secondPage}</hp:t>${scopeNote('hp:endNote', 1, EDIT_SCOPE_TEXTS.endnoteBody)}<hp:t/></hp:run>${scopeLine(0)}</hp:p>
</hs:sec>`

export function createEditScopeHwpx(directory: string, fileName = 'han-flow-edit-scope.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(editScopeSection))
  zip.writeZip(path)
  return path
}

/**
 * subList 편집 검증용 합성 문서(직접 작성, 개인정보 없음). A4 한 쪽, 모든 문단에 숫자 id가 있다(한/글 저장본과 같다).
 * - 구역 첫 문단: 구역 정의와 머리말·꼬리말, 제목
 * - 한/글 저장본처럼 번호(`hp:autoNum`)와 첫 글자를 한 run에 둔 각주(둘째 문단은 글자만 든 문단)
 * - 문단 기준 자리 차지 글상자(두 문단), 글자처럼 취급하는 글상자(한 문단), 메모가 붙은 문단, 표가 든 글상자(읽기 전용)
 * verify:matrix가 글상자·메모·각주에 입력(각주·글상자는 글자·문단 모양 probe 포함)·실행 취소·다시 실행한 뒤 저장하고 다시 열어 확인한다.
 */
export const SUBLIST_EDIT_TEXTS = {
  header: '하위 목록 머리말',
  footer: '하위 목록 꼬리말',
  title: '하위 목록 편집 시험 문서',
  footnoteLead: '각주가 붙는 본문',
  footnoteBody: '번호와 같은 run의 각주',
  footnoteSecond: '각주 둘째 문단',
  boxLead: '글상자가 놓인 문단',
  textBox: '글상자 첫 문단',
  textBoxSecond: '글상자 둘째 문단',
  inlineLead: '줄 안 글상자 앞 글',
  inlineTextBox: '줄 안 글상자',
  memoLead: '메모가 붙는 문단',
  memo: '메모 본문',
  objectBoxLead: '표가 든 글상자 문단',
  objectBoxText: '표 옆 상자 글',
  objectBoxCell: '상자 안 표'
} as const
const sublistLine = (top = 0) => `<hp:linesegarray><hp:lineseg vertpos="${top}" vertsize="1000"/></hp:linesegarray>`
const sublistParagraph = (id: number, runs: string, lineseg = true) =>
  `<hp:p id="${id}" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0">${runs}${lineseg ? sublistLine() : ''}</hp:p>`
const sublistRun = (text: string) => `<hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run>`
const sublistTextBox = (id: number, inline: boolean, body: string) =>
  `<hp:rect id="${id}" zOrder="${id}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" ratio="0"><hp:offset x="0" y="0"/><hp:orgSz width="24000" height="5000"/><hp:curSz width="24000" height="5000"/><hp:lineShape color="#1F4E79" width="57" style="SOLID"/><hc:fillBrush><hc:winBrush faceColor="#EAF1FB" hatchColor="#000000" alpha="0"/></hc:fillBrush><hp:drawText lastWidth="24000" name="" editable="0"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${body}</hp:subList><hp:textMargin left="283" right="283" top="283" bottom="283"/></hp:drawText><hp:sz width="24000" widthRelTo="ABSOLUTE" height="5000" heightRelTo="ABSOLUTE" protect="0"/>${inline ? '<hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>' : '<hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="COLUMN" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>'}<hp:outMargin left="0" right="0" top="0" bottom="283"/></hp:rect>`
const sublistFootnote = `<hp:ctrl><hp:footNote number="1" suffixChar="41" instId="9301"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${
  sublistParagraph(0, `<hp:run charPrIDRef="0"><hp:ctrl><hp:autoNum num="1" numType="FOOTNOTE"><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/></hp:autoNum></hp:ctrl><hp:t>${SUBLIST_EDIT_TEXTS.footnoteBody}</hp:t></hp:run>`)
}${sublistParagraph(1, sublistRun(SUBLIST_EDIT_TEXTS.footnoteSecond))}</hp:subList></hp:footNote></hp:ctrl>`
const sublistMemo = `<hp:ctrl><hp:fieldBegin id="9401" type="MEMO" name="" editable="1" dirty="0" zorder="1" fieldid="9402"><hp:parameters cnt="2" name=""><hp:stringParam name="ID">memo1</hp:stringParam><hp:integerParam name="Number">1</hp:integerParam></hp:parameters><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${
  sublistParagraph(0, sublistRun(SUBLIST_EDIT_TEXTS.memo), false)
}</hp:subList></hp:fieldBegin></hp:ctrl>`
const sublistObjectBox = sublistTextBox(9504, false, `${sublistParagraph(40, sublistRun(SUBLIST_EDIT_TEXTS.objectBoxText))}${sublistParagraph(41, `<hp:run charPrIDRef="0"><hp:tbl id="9505" rowCnt="1" colCnt="1" pageBreak="CELL" repeatHeader="0"><hp:sz width="10000" height="1500"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:tr><hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="10000" height="1500"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/><hp:subList vertAlign="CENTER">${sublistParagraph(42, sublistRun(SUBLIST_EDIT_TEXTS.objectBoxCell))}</hp:subList></hp:tc></hp:tr></hp:tbl></hp:run>`)}`)
const sublistEditSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p id="1" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0">${a4SecPr}<hp:ctrl><hp:header id="1" applyPageType="BOTH"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP">${sublistParagraph(10, sublistRun(SUBLIST_EDIT_TEXTS.header), false)}</hp:subList></hp:header></hp:ctrl><hp:ctrl><hp:footer id="2" applyPageType="BOTH"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="BOTTOM">${sublistParagraph(11, sublistRun(SUBLIST_EDIT_TEXTS.footer), false)}</hp:subList></hp:footer></hp:ctrl></hp:run>${sublistRun(SUBLIST_EDIT_TEXTS.title)}${sublistLine()}</hp:p>
  ${sublistParagraph(2, `<hp:run charPrIDRef="0"><hp:t>${SUBLIST_EDIT_TEXTS.footnoteLead}</hp:t>${sublistFootnote}<hp:t/></hp:run>`)}
  ${sublistParagraph(3, `<hp:run charPrIDRef="0"><hp:t>${SUBLIST_EDIT_TEXTS.boxLead}</hp:t>${sublistTextBox(9501, false, `${sublistParagraph(20, sublistRun(SUBLIST_EDIT_TEXTS.textBox))}${sublistParagraph(21, sublistRun(SUBLIST_EDIT_TEXTS.textBoxSecond))}`)}</hp:run>`)}
  ${sublistParagraph(4, `<hp:run charPrIDRef="0"><hp:t>${SUBLIST_EDIT_TEXTS.inlineLead}</hp:t>${sublistTextBox(9502, true, sublistParagraph(30, sublistRun(SUBLIST_EDIT_TEXTS.inlineTextBox)))}<hp:t/></hp:run>`)}
  ${sublistParagraph(5, `<hp:run charPrIDRef="0">${sublistMemo}<hp:t>${SUBLIST_EDIT_TEXTS.memoLead}</hp:t><hp:ctrl><hp:fieldEnd beginIDRef="9401" fieldid="9402"/></hp:ctrl><hp:t/></hp:run>`)}
  ${sublistParagraph(6, `<hp:run charPrIDRef="0"><hp:t>${SUBLIST_EDIT_TEXTS.objectBoxLead}</hp:t>${sublistObjectBox}</hp:run>`)}
</hs:sec>`

export function createSublistEditHwpx(directory: string, fileName = 'han-flow-sublist-edit.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  // 각주·글상자 글자 모양 probe가 굵게를 켜고 끄는 것이 보이도록 굵지 않은 글자 모양을 쓴다.
  zip.addFile('Contents/header.xml', Buffer.from(header.replace('<hh:bold/>', '')))
  zip.addFile('Contents/section0.xml', Buffer.from(sublistEditSection))
  zip.writeZip(path)
  return path
}

/**
 * 각주·미주 넣기·지우기 검증용 합성 문서(직접 작성, 개인정보 없음, 2026-10-20). A4 두 쪽, 모든 문단에 숫자 id가 있다.
 * - 구역 첫 문단: 구역 정의(각주·미주 번호 매기기 `numbering`, 기본 이어 매기기)·머리말·꼬리말, 제목
 * - 각주 하나·미주 하나가 붙은 본문 문단(한/글 저장본처럼 번호와 첫 글자를 한 run에 둔다)
 * - 표만 든 문단(1×2 표, 셀마다 글자 한 문단), 글자만 든 글상자가 놓인 문단
 * - 쪽 나눔 뒤 각주가 붙은 둘째 쪽 문단
 * verify:matrix가 본문·표 셀·글상자 caret에 [각주 넣기]·[미주 넣기] → 입력 → 실행 취소·다시 실행 → 번호 문단 Enter → 지우기 →
 * 실행 취소 → Save As → 재열기까지 확인한다. `numbering: 'ON_PAGE'`면 쪽마다 새로 매기는 각주 구역이다.
 */
export const NOTE_EDIT_TEXTS = {
  header: '각주 시험 머리말',
  footer: '각주 시험 꼬리말',
  title: '각주 미주 넣기 시험 문서',
  lead: '각주와 미주가 붙는 본문',
  footnoteBody: '기존 각주 본문',
  endnoteBody: '기존 미주 본문',
  cellLeft: '표 셀 왼쪽 글',
  cellRight: '표 셀 오른쪽 글',
  boxLead: '글상자가 놓인 문단',
  textBox: '글상자 안 글',
  secondPage: '둘째 쪽 본문',
  secondFootnote: '둘째 쪽 각주'
} as const
const noteEditNote = (name: 'hp:footNote' | 'hp:endNote', number: number, instId: number, text: string) =>
  `<hp:ctrl><${name} number="${number}" suffixChar="41" instId="${instId}"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${
    sublistParagraph(0, `<hp:run charPrIDRef="0"><hp:ctrl><hp:autoNum num="${number}" numType="${name === 'hp:footNote' ? 'FOOTNOTE' : 'ENDNOTE'}"><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/></hp:autoNum></hp:ctrl><hp:t>${text}</hp:t></hp:run>`)
  }</hp:subList></${name}></hp:ctrl>`
const noteEditTable = `<hp:tbl id="9601" zOrder="0" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" rowCnt="1" colCnt="2" pageBreak="CELL" repeatHeader="0"><hp:sz width="40000" widthRelTo="ABSOLUTE" height="2000" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="0" right="0" top="0" bottom="0"/><hp:tr>${
  [NOTE_EDIT_TEXTS.cellLeft, NOTE_EDIT_TEXTS.cellRight].map((text, column) => `<hp:tc borderFillIDRef="1" header="0"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER" linkListIDRef="0" linkListNextIDRef="0" textWidth="0" textHeight="0" hasTextRef="0" hasNumRef="0">${sublistParagraph(50 + column, sublistRun(text))}</hp:subList><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="20000" height="2000"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/></hp:tc>`).join('')
}</hp:tr></hp:tbl>`
const noteEditSection = (numbering: 'CONTINUOUS' | 'ON_PAGE') => `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p id="1" paraPrIDRef="0" styleIDRef="0" pageBreak="0" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="59528" height="84189"><hp:margin left="5669" right="5669" top="5669" bottom="5669" header="2835" footer="2835"/></hp:pagePr><hp:footNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="-1" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="283" belowLine="567" aboveLine="850"/><hp:numbering type="${numbering}" newNum="1"/><hp:placement place="EACH_COLUMN" beneathText="0"/></hp:footNotePr><hp:endNotePr><hp:autoNumFormat type="DIGIT" userChar="" prefixChar="" suffixChar=")" supscript="0"/><hp:noteLine length="14692344" type="SOLID" width="0.12 mm" color="#000000"/><hp:noteSpacing betweenNotes="0" belowLine="567" aboveLine="850"/><hp:numbering type="CONTINUOUS" newNum="1"/><hp:placement place="END_OF_DOCUMENT" beneathText="0"/></hp:endNotePr></hp:secPr><hp:ctrl><hp:header id="1" applyPageType="BOTH"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP">${sublistParagraph(10, sublistRun(NOTE_EDIT_TEXTS.header), false)}</hp:subList></hp:header></hp:ctrl><hp:ctrl><hp:footer id="2" applyPageType="BOTH"><hp:subList id="" textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="BOTTOM">${sublistParagraph(11, sublistRun(NOTE_EDIT_TEXTS.footer), false)}</hp:subList></hp:footer></hp:ctrl></hp:run>${sublistRun(NOTE_EDIT_TEXTS.title)}${sublistLine()}</hp:p>
  ${sublistParagraph(2, `<hp:run charPrIDRef="0"><hp:t>${NOTE_EDIT_TEXTS.lead}</hp:t>${noteEditNote('hp:footNote', 1, 9701, NOTE_EDIT_TEXTS.footnoteBody)}<hp:t>와 그 뒤</hp:t>${noteEditNote('hp:endNote', 1, 9702, NOTE_EDIT_TEXTS.endnoteBody)}<hp:t/></hp:run>`)}
  ${sublistParagraph(3, `<hp:run charPrIDRef="0">${noteEditTable}</hp:run>`)}
  ${sublistParagraph(4, `<hp:run charPrIDRef="0"><hp:t>${NOTE_EDIT_TEXTS.boxLead}</hp:t>${sublistTextBox(9603, false, sublistParagraph(60, sublistRun(NOTE_EDIT_TEXTS.textBox)))}</hp:run>`)}
  <hp:p id="5" paraPrIDRef="0" styleIDRef="0" pageBreak="1" columnBreak="0" merged="0"><hp:run charPrIDRef="0"><hp:t>${NOTE_EDIT_TEXTS.secondPage}</hp:t>${noteEditNote('hp:footNote', 2, 9703, NOTE_EDIT_TEXTS.secondFootnote)}<hp:t/></hp:run>${sublistLine()}</hp:p>
</hs:sec>`

export function createNoteEditHwpx(
  directory: string,
  fileName = 'han-flow-note-edit.hwpx',
  options: { numbering?: 'CONTINUOUS' | 'ON_PAGE' } = {}
): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header.replace('<hh:bold/>', '')))
  zip.addFile('Contents/section0.xml', Buffer.from(noteEditSection(options.numbering ?? 'CONTINUOUS')))
  zip.writeZip(path)
  return path
}

/**
 * 글자처럼 취급하지 않는 개체(`hp:pos treatAsChar="0"`) 합성 문서(직접 작성, 개인정보 없음). A4, 머리말·꼬리말 여백 2835.
 * - 1쪽: 용지 기준 글 앞 글상자(`textBox`), 쪽 아래·오른쪽 기준 자리 차지 그림(`picture`, 본문 아래 띠), 문단 기준 글 옆 그림,
 *   문단 기준 자리 차지 글상자(단 가운데), 쪽 가운데 글 뒤 사각형
 * - 쪽 나눔 문단(마지막 쪽): 쪽 위 가운데 기준 자리 차지 표(`table`, 셀 글 편집 가능, 본문 위 띠)
 * verify:matrix가 화면 개체 상자 위치를 아래 기대값(HWPUNIT, 용지 왼쪽 위 기준)과 비교하고 자리 차지 개체와 본문 글이 겹치지 않는지 본다.
 */
export const FLOATING_OBJECT_TEXTS = {
  title: '떠 있는 개체 시험 문서',
  textBoxInner: '용지 기준 글상자 글',
  bandBoxInner: '문단 기준 글상자 글',
  tableCell: '쪽 위 표 셀 글',
  body: (index: number) => `본문 ${index + 1}번 문단입니다. 원본 위치에 놓인 개체를 피해 흘러야 하는 글을 두 줄 넘게 이어 쓰려고 일부러 길게 적었습니다. 화면과 PDF의 글자 수가 같아야 합니다.`
} as const
export const FLOATING_OBJECT_PAGE = { width: 59528, height: 84188, left: 5669, right: 5669, top: 5669, bottom: 4252, header: 2835, footer: 2835 } as const
/** 쪽 본문 위 끝·아래 끝(용지 기준). 한/글처럼 위쪽 여백 + 머리말 여백 아래에서 시작해 꼬리말 여백 + 아래쪽 여백 위에서 끝난다. */
const FLOATING_BODY_TOP = FLOATING_OBJECT_PAGE.top + FLOATING_OBJECT_PAGE.header
const FLOATING_BODY_BOTTOM = FLOATING_OBJECT_PAGE.height - FLOATING_OBJECT_PAGE.bottom - FLOATING_OBJECT_PAGE.footer
/** 화면에서 기대하는 개체 상자(HWPUNIT, 용지 왼쪽 위 기준). */
export const FLOATING_OBJECT_EXPECTED = {
  // 용지 기준(왼쪽 30000, 위 40000).
  textBox: { page: 1, x: 30000, y: 40000, width: 20000, height: 6000 },
  // 쪽 본문 오른쪽 아래에서 안쪽으로 가로 1000·세로 2000.
  picture: { page: 1, x: 59528 - 5669 - 14000 - 1000, y: FLOATING_BODY_BOTTOM - 9000 - 2000, width: 14000, height: 9000 },
  // 쪽 본문 위 가운데.
  table: { x: 5669 + (59528 - 5669 * 2 - 30000) / 2, y: FLOATING_BODY_TOP, width: 30000 }
} as const

const floatingPos = (vertRelTo: string, horzRelTo: string, vertAlign: string, horzAlign: string, vertOffset: number, horzOffset: number) =>
  `<hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="0" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="${vertRelTo}" horzRelTo="${horzRelTo}" vertAlign="${vertAlign}" horzAlign="${horzAlign}" vertOffset="${vertOffset}" horzOffset="${horzOffset}"/>`
const floatingTextBox = (id: number, wrap: string, width: number, height: number, pos: string, text: string) =>
  `<hp:rect id="${id}" zOrder="${id}" numberingType="PICTURE" textWrap="${wrap}" textFlow="BOTH_SIDES" lock="0" ratio="0"><hp:offset x="0" y="0"/><hp:orgSz width="${width}" height="${height}"/><hp:curSz width="${width}" height="${height}"/><hp:lineShape color="#1F4E79" width="57" style="SOLID"/><hc:fillBrush><hc:winBrush faceColor="#EAF1FB" hatchColor="#000000" alpha="0"/></hc:fillBrush><hp:drawText lastWidth="${width}" name="" editable="0"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="CENTER"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run></hp:p></hp:subList><hp:textMargin left="283" right="283" top="283" bottom="283"/></hp:drawText><hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/>${pos}<hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:rect>`
const floatingPicture = (id: number, wrap: string, width: number, height: number, pos: string, outMargin = 0) =>
  `<hp:pic id="${id}" zOrder="${id}" numberingType="PICTURE" textWrap="${wrap}" textFlow="BOTH_SIDES" lock="0" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="${width}" height="${height}"/><hp:curSz width="${width}" height="${height}"/><hc:img binaryItemIDRef="image1"/><hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/>${pos}<hp:outMargin left="${outMargin}" right="${outMargin}" top="${outMargin}" bottom="${outMargin}"/></hp:pic>`
const floatingParagraph = (runs: string, pageBreak = false) =>
  `<hp:p paraPrIDRef="0"${pageBreak ? ' pageBreak="1"' : ''}><hp:run charPrIDRef="0">${runs}</hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>`
const floatingBody = (from: number, count: number) =>
  Array.from({ length: count }, (_, index) => floatingParagraph(`<hp:t>${FLOATING_OBJECT_TEXTS.body(from + index)}</hp:t>`)).join('\n  ')
const floatingSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="${FLOATING_OBJECT_PAGE.width}" height="${FLOATING_OBJECT_PAGE.height}"><hp:margin left="${FLOATING_OBJECT_PAGE.left}" right="${FLOATING_OBJECT_PAGE.right}" top="${FLOATING_OBJECT_PAGE.top}" bottom="${FLOATING_OBJECT_PAGE.bottom}" header="${FLOATING_OBJECT_PAGE.header}" footer="${FLOATING_OBJECT_PAGE.footer}"/></hp:pagePr></hp:secPr></hp:run><hp:run charPrIDRef="0"><hp:t>${FLOATING_OBJECT_TEXTS.title}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
  ${floatingParagraph(`<hp:t>${FLOATING_OBJECT_TEXTS.body(0)}</hp:t>${floatingTextBox(9501, 'IN_FRONT_OF_TEXT', 20000, 6000, floatingPos('PAPER', 'PAPER', 'TOP', 'LEFT', 40000, 30000), FLOATING_OBJECT_TEXTS.textBoxInner)}`)}
  ${floatingParagraph(`<hp:t>${FLOATING_OBJECT_TEXTS.body(1)}</hp:t>${floatingPicture(9502, 'TOP_AND_BOTTOM', 14000, 9000, floatingPos('PAGE', 'PAGE', 'BOTTOM', 'RIGHT', 2000, 1000), 283)}`)}
  ${floatingParagraph(`${floatingPicture(9503, 'SQUARE', 8000, 5000, floatingPos('PARA', 'COLUMN', 'TOP', 'RIGHT', 0, 0), 283)}<hp:t>${FLOATING_OBJECT_TEXTS.body(2)} ${FLOATING_OBJECT_TEXTS.body(3)}</hp:t>`)}
  ${floatingParagraph(`${floatingTextBox(9504, 'TOP_AND_BOTTOM', 24000, 3000, floatingPos('PARA', 'COLUMN', 'TOP', 'CENTER', 300, 0), FLOATING_OBJECT_TEXTS.bandBoxInner)}<hp:t>${FLOATING_OBJECT_TEXTS.body(4)}</hp:t>`)}
  ${floatingParagraph(`<hp:rect id="9505" zOrder="0" numberingType="PICTURE" textWrap="BEHIND_TEXT" textFlow="BOTH_SIDES" lock="0" ratio="0"><hp:offset x="0" y="0"/><hp:orgSz width="30000" height="8000"/><hp:curSz width="30000" height="8000"/><hp:lineShape color="#999999" width="33" style="SOLID"/><hc:fillBrush><hc:winBrush faceColor="#F2F2F2" hatchColor="#000000" alpha="0"/></hc:fillBrush><hp:sz width="30000" widthRelTo="ABSOLUTE" height="8000" heightRelTo="ABSOLUTE" protect="0"/>${floatingPos('PAGE', 'PAGE', 'CENTER', 'CENTER', 0, 0)}<hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:rect><hp:t>${FLOATING_OBJECT_TEXTS.body(5)}</hp:t>`)}
  ${floatingBody(6, 12)}
  ${floatingParagraph(`<hp:tbl id="floating-table" zOrder="9506" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" rowCnt="1" colCnt="1" pageBreak="NONE" repeatHeader="0"><hp:sz width="30000" widthRelTo="ABSOLUTE" height="3000" heightRelTo="ABSOLUTE" protect="0"/>${floatingPos('PAGE', 'PAGE', 'TOP', 'CENTER', 0, 0)}<hp:outMargin left="0" right="0" top="0" bottom="567"/><hp:tr><hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="30000" height="3000"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/><hp:subList vertAlign="CENTER"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${FLOATING_OBJECT_TEXTS.tableCell}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hp:subList></hp:tc></hp:tr></hp:tbl><hp:t>${FLOATING_OBJECT_TEXTS.body(18)}</hp:t>`, true)}
  ${floatingBody(19, 4)}
</hs:sec>`
// 2×2 파란 그림(위치 확인용).
const solidPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEklEQVR4nGPwqj3iVXuEAUIBAClaBi1M089YAAAAAElFTkSuQmCC', 'base64')

export function createFloatingObjectHwpx(directory: string, fileName = 'han-flow-floating-objects.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(floatingSection))
  zip.addFile('BinData/image1.png', solidPng)
  zip.writeZip(path)
  return path
}

/**
 * 쪽 본문보다 높은 그림 두 개가 든 A4 합성 문서(직접 작성, 개인정보 없음): 글자처럼 놓인 그림(30000×150000, 줄 배치도 그 높이)과
 * 문단 기준 자리 차지 그림(20000×140000). 자리 표시와 같은 규칙으로 너비·높이를 같은 비율로 줄여 한 쪽 안에 그려야 한다.
 */
export const LONG_PICTURE_TEXTS = { before: '긴 그림 앞 문단', middle: '긴 그림 사이 문단', after: '긴 그림 뒤 문단' } as const
export const LONG_PICTURE_SIZES = { inline: { width: 30000, height: 150000 }, positioned: { width: 20000, height: 140000 } } as const
const longPicture = (id: number, size: { width: number; height: number }, inline: boolean) =>
  `<hp:pic id="${id}" zOrder="${id}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="${size.width}" height="${size.height}"/><hp:curSz width="${size.width}" height="${size.height}"/><hc:img binaryItemIDRef="image1"/><hp:sz width="${size.width}" widthRelTo="ABSOLUTE" height="${size.height}" heightRelTo="ABSOLUTE" protect="0"/>${objectPos(inline)}<hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:pic>`
const longPictureSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${a4SecPr}</hp:run><hp:run charPrIDRef="0"><hp:t>${LONG_PICTURE_TEXTS.before}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${longPicture(9701, LONG_PICTURE_SIZES.inline, true)}</hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="${LONG_PICTURE_SIZES.inline.height}"/></hp:linesegarray></hp:p>
  ${plainParagraph(LONG_PICTURE_TEXTS.middle)}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${longPicture(9702, LONG_PICTURE_SIZES.positioned, false)}<hp:t>${LONG_PICTURE_TEXTS.after}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
</hs:sec>`

export function createLongPictureHwpx(directory: string, fileName = 'han-flow-long-pictures.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(longPictureSection))
  zip.addFile('BinData/image1.png', solidPng)
  zip.writeZip(path)
  return path
}

/**
 * 다단 배치 E2E용 합성 문서(직접 작성, 개인정보 없음). 쪽 30000×20000, 왼쪽·오른쪽·위·아래 여백 1500(본문 폭 27000). 구역마다:
 * - 구역 0(1쪽): 한 단 제목 → 문단 안 새 다단 정의(2단, 서로 다른 너비 9000·16500, 간격 1500, 실선 구분선) 6문단 → 다시 한 단.
 *   가운데 2단 영역은 같은 쪽 아래 한 단 영역이 이어지므로 단 높이를 맞춰 3문단씩 놓인다.
 * - 구역 1(2쪽): 오른쪽부터(`RIGHT`) 같은 너비 2단, 단 기준 가로 위치 그림(첫 단 왼쪽 끝), 각주, 단 나눔.
 * - 구역 2(3·4쪽): 맞쪽(`MIRROR`) 2단. 홀수 쪽은 왼쪽부터, 짝수 쪽은 오른쪽부터 놓인다.
 * - 구역 3(5쪽): 배분 다단(`BALANCED_NEWSPAPER`) 3단 6문단 → 구역 끝에서 2문단씩 놓인다.
 * - 구역 4(6쪽): 평행 다단(`PARALLEL`) 2단. 마지막 단의 단 나눔은 같은 쪽 아래 새 줄을 시작한다.
 * verify:matrix가 글자가 기대한 쪽·영역·단에 있고 단 가로 위치·구분선 위치가 기대값(HWPUNIT, 용지 왼쪽 기준)과 같은지 본다.
 */
export const COLUMN_LAYOUT_PAGE = { width: 30000, height: 20000, margin: 1500 } as const
const columnLayoutColPr = (attributes: string, children = '') => `<hp:ctrl><hp:colPr id="" ${attributes}>${children}</hp:colPr></hp:ctrl>`
const columnLayoutParagraph = (top: number, runs: string, flags = '') =>
  `<hp:p paraPrIDRef="0"${flags}><hp:run charPrIDRef="0">${runs}</hp:run><hp:linesegarray><hp:lineseg vertpos="${top}" vertsize="1000"/></hp:linesegarray></hp:p>`
const columnLayoutSection = (body: string) => `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  ${body}
</hs:sec>`
const columnLayoutSecPr = `<hp:secPr><hp:pagePr width="${COLUMN_LAYOUT_PAGE.width}" height="${COLUMN_LAYOUT_PAGE.height}"><hp:margin left="${COLUMN_LAYOUT_PAGE.margin}" right="${COLUMN_LAYOUT_PAGE.margin}" top="${COLUMN_LAYOUT_PAGE.margin}" bottom="${COLUMN_LAYOUT_PAGE.margin}" header="0" footer="0"/></hp:pagePr></hp:secPr>`
const columnLayoutPicture = `<hp:pic id="9601" zOrder="9601" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="3000" height="3000"/><hp:curSz width="3000" height="3000"/><hc:img binaryItemIDRef="image1"/><hp:sz width="3000" widthRelTo="ABSOLUTE" height="3000" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="0" affectLSpacing="0" flowWithText="0" allowOverlap="1" holdAnchorAndSO="0" vertRelTo="PAGE" horzRelTo="COLUMN" vertAlign="CENTER" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:pic>`
const columnLayoutFootnote = `<hp:ctrl><hp:footNote number="1" suffixChar="41" instId="9602"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:ctrl><hp:autoNum num="1" numType="FOOTNOTE"><hp:autoNumFormat type="DIGIT" suffixChar=")" supscript="0"/></hp:autoNum></hp:ctrl><hp:t>단 각주</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hp:subList></hp:footNote></hp:ctrl>`
const sameColumns = (type: string, layout: string, count: number, line = '') =>
  columnLayoutColPr(`type="${type}" layout="${layout}" colCount="${count}" sameSz="1" sameGap="1500"`, line)
const columnLayoutSections = [
  columnLayoutSection([
    columnLayoutParagraph(0, `${columnLayoutSecPr}${columnLayoutColPr('type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"')}<hp:t>다단 영역 시험</hp:t>`),
    columnLayoutParagraph(1600, `${columnLayoutColPr('type="NEWSPAPER" layout="LEFT" colCount="2" sameSz="0" sameGap="0"', '<hp:colLine type="SOLID" width="0.12 mm" color="#3355AA"/><hp:colSz width="9000" gap="1500"/><hp:colSz width="16500" gap="0"/>')}<hp:t>가운데단1</hp:t>`),
    ...[2, 3, 4, 5, 6].map((index) => columnLayoutParagraph(1600 * index, `<hp:t>가운데단${index}</hp:t>`)),
    columnLayoutParagraph(11200, `${columnLayoutColPr('type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"')}<hp:t>한단끝문단</hp:t>`)
  ].join('\n  ')),
  columnLayoutSection([
    columnLayoutParagraph(0, `${sameColumns('NEWSPAPER', 'RIGHT', 2, '<hp:colLine type="DASH" width="0.4 mm" color="#AA3333"/>')}<hp:t>오른쪽첫단1</hp:t>${columnLayoutPicture}`),
    columnLayoutParagraph(1600, `<hp:t>오른쪽첫단2</hp:t>${columnLayoutFootnote}<hp:t/>`),
    columnLayoutParagraph(3200, '<hp:t>오른쪽둘째단1</hp:t>', ' columnBreak="1"')
  ].join('\n  ')),
  columnLayoutSection([
    columnLayoutParagraph(0, `${sameColumns('NEWSPAPER', 'MIRROR', 2)}<hp:t>맞쪽홀1</hp:t>`),
    columnLayoutParagraph(1600, '<hp:t>맞쪽홀2</hp:t>', ' columnBreak="1"'),
    columnLayoutParagraph(3200, '<hp:t>맞쪽짝1</hp:t>', ' pageBreak="1"'),
    columnLayoutParagraph(4800, '<hp:t>맞쪽짝2</hp:t>', ' columnBreak="1"')
  ].join('\n  ')),
  columnLayoutSection([
    columnLayoutParagraph(0, `${sameColumns('BALANCED_NEWSPAPER', 'LEFT', 3)}<hp:t>배분1</hp:t>`),
    ...[2, 3, 4, 5, 6].map((index) => columnLayoutParagraph(1600 * (index - 1), `<hp:t>배분${index}</hp:t>`))
  ].join('\n  ')),
  columnLayoutSection([
    columnLayoutParagraph(0, `${sameColumns('PARALLEL', 'LEFT', 2)}<hp:t>평행가1</hp:t>`),
    columnLayoutParagraph(1600, '<hp:t>평행나1</hp:t>', ' columnBreak="1"'),
    columnLayoutParagraph(3200, '<hp:t>평행가2</hp:t>', ' columnBreak="1"'),
    columnLayoutParagraph(4800, '<hp:t>평행나2</hp:t>', ' columnBreak="1"')
  ].join('\n  '))
]

const columnLeft = COLUMN_LAYOUT_PAGE.margin
const sameWidth2 = (27000 - 1500) / 2
const sameWidth3 = (27000 - 3000) / 3
/** 글자마다 기대하는 쪽(1부터)·영역·단(흐름 순서)과 그 단의 용지 기준 왼쪽 끝·폭(HWPUNIT). */
export const COLUMN_LAYOUT_EXPECTED = {
  pages: 6,
  columns: [
    { text: '다단 영역 시험', page: 1, region: 0, column: 0, left: columnLeft, width: 27000 },
    ...[1, 2, 3].map((index) => ({ text: `가운데단${index}`, page: 1, region: 1, column: 0, left: columnLeft, width: 9000 })),
    ...[4, 5, 6].map((index) => ({ text: `가운데단${index}`, page: 1, region: 1, column: 1, left: columnLeft + 10500, width: 16500 })),
    { text: '한단끝문단', page: 1, region: 2, column: 0, left: columnLeft, width: 27000 },
    { text: '오른쪽첫단1', page: 2, region: 0, column: 0, left: columnLeft + 27000 - sameWidth2, width: sameWidth2 },
    { text: '오른쪽첫단2', page: 2, region: 0, column: 0, left: columnLeft + 27000 - sameWidth2, width: sameWidth2 },
    { text: '오른쪽둘째단1', page: 2, region: 0, column: 1, left: columnLeft, width: sameWidth2 },
    { text: '맞쪽홀1', page: 3, region: 0, column: 0, left: columnLeft, width: sameWidth2 },
    { text: '맞쪽홀2', page: 3, region: 0, column: 1, left: columnLeft + sameWidth2 + 1500, width: sameWidth2 },
    { text: '맞쪽짝1', page: 4, region: 0, column: 0, left: columnLeft + sameWidth2 + 1500, width: sameWidth2 },
    { text: '맞쪽짝2', page: 4, region: 0, column: 1, left: columnLeft, width: sameWidth2 },
    ...[1, 2, 3, 4, 5, 6].map((index) => ({ text: `배분${index}`, page: 5, region: 0, column: Math.floor((index - 1) / 2), left: columnLeft + Math.floor((index - 1) / 2) * (sameWidth3 + 1500), width: sameWidth3 })),
    { text: '평행가1', page: 6, region: 0, column: 0, left: columnLeft, width: sameWidth2 },
    { text: '평행나1', page: 6, region: 0, column: 1, left: columnLeft + sameWidth2 + 1500, width: sameWidth2 },
    { text: '평행가2', page: 6, region: 1, column: 0, left: columnLeft, width: sameWidth2 },
    { text: '평행나2', page: 6, region: 1, column: 1, left: columnLeft + sameWidth2 + 1500, width: sameWidth2 }
  ],
  /** 단 사이 구분선(간격 한가운데, 용지 기준). */
  rules: [
    { page: 1, region: 1, x: columnLeft + 9000 + 750 },
    { page: 2, region: 0, x: columnLeft + sameWidth2 + 750 }
  ],
  /** 단 기준(`horzRelTo="COLUMN"`) 왼쪽 맞춤 그림: 오른쪽부터 놓인 첫 단의 왼쪽 끝. */
  picture: { page: 2, x: columnLeft + 27000 - sameWidth2, width: 3000 }
} as const

export function createColumnLayoutHwpx(directory: string, fileName = 'han-flow-column-layout.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  columnLayoutSections.forEach((section, index) => zip.addFile(`Contents/section${index}.xml`, Buffer.from(section)))
  zip.addFile('BinData/image1.png', solidPng)
  zip.writeZip(path)
  return path
}

/**
 * 표 선언 높이·쪽 기준 글 옆 배치·칸 안 원본 위치 개체 합성 문서(직접 작성, 개인정보 없음). A4(`FLOATING_OBJECT_PAGE`와 같은 여백).
 * - 머리말: 용지 기준 위·왼쪽(가로 3000, 세로 1000) 자리 차지 그림 2000×1000
 * - 쪽 위 왼쪽 기준 자리 차지 표(40000×12000, 1행 2열, 셀 안쪽 여백 500). 셀 글은 한 줄이라 선언 높이 12000으로 그려야 한다.
 *   첫 셀에 쪽 아래·오른쪽 기준 자리 차지 그림 3000×2000(셀 안쪽 여백 안 오른쪽 아래 끝)
 * - 쪽 위·오른쪽 기준 글 옆 배치(`SQUARE`, 양쪽) 그림 15000×12000(쪽 본문 위 끝에서 18000): 본문 글이 그림 왼쪽으로 흐른다.
 * - 용지 기준 글 앞 글상자(가로 30000, 세로 60000, 20000×10000, 안쪽 여백 283) 안 쪽 기준 위·왼쪽(1000, 1000) 그림 2000×2000
 * verify:matrix가 화면 개체 상자를 아래 기대값(HWPUNIT, 용지 왼쪽 위 기준)과 비교하고, 글 옆 배치 그림 옆에 본문 글이 흐르는지 본다.
 */
export const OBJECT_LAYOUT_TEXTS = {
  title: '개체 배치 시험 문서',
  header: '개체 배치 머리말',
  firstCell: '첫 셀 글',
  secondCell: '둘째 셀 글',
  textBox: '글상자 안 글',
  body: (index: number) => `개체 배치 본문 ${index + 1}번 문단입니다. 쪽 기준 글 옆 배치 그림의 왼쪽 빈 곳으로 줄이 좁아져 흘러야 하는 글을 여러 줄 이어 쓰려고 일부러 길게 적었습니다.`
} as const
const OBJECT_LAYOUT_TABLE = { width: 40000, height: 12000, cellWidth: 20000, cellMargin: 500 } as const
/** 화면에서 기대하는 개체 상자(HWPUNIT, 용지 왼쪽 위 기준, 쪽 본문은 위쪽 여백 + 머리말 여백 아래에서 시작). */
export const OBJECT_LAYOUT_EXPECTED = {
  header: { x: 3000, y: 1000, width: 2000, height: 1000 },
  table: { x: 5669, y: FLOATING_BODY_TOP, width: OBJECT_LAYOUT_TABLE.width, height: OBJECT_LAYOUT_TABLE.height },
  // 셀(안쪽 여백 포함)을 용지로, 안쪽 여백 안을 쪽 본문으로 본다.
  cellPicture: {
    x: 5669 + OBJECT_LAYOUT_TABLE.cellWidth - OBJECT_LAYOUT_TABLE.cellMargin - 3000,
    y: FLOATING_BODY_TOP + OBJECT_LAYOUT_TABLE.height - OBJECT_LAYOUT_TABLE.cellMargin - 2000,
    width: 3000,
    height: 2000
  },
  squarePicture: { x: 59528 - 5669 - 15000, y: FLOATING_BODY_TOP + 18000, width: 15000, height: 12000 },
  // 글상자(용지 기준 세로 60000) 테두리(57)·안쪽 여백(283) 안에서 (1000, 1000).
  textBoxPicture: { x: 30000 + 57 + 283 + 1000, y: 60000 + 57 + 283 + 1000, width: 2000, height: 2000 }
} as const
const layoutPicture = (id: number, wrap: string, width: number, height: number, pos: string) =>
  `<hp:pic id="${id}" zOrder="${id}" numberingType="PICTURE" textWrap="${wrap}" textFlow="BOTH_SIDES" lock="0" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="${width}" height="${height}"/><hp:curSz width="${width}" height="${height}"/><hc:img binaryItemIDRef="image1"/><hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/>${pos}<hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:pic>`
const layoutCell = (column: number, runs: string) =>
  `<hp:tc borderFillIDRef="1" header="0"><hp:subList vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${runs}</hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hp:subList><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="${OBJECT_LAYOUT_TABLE.cellWidth}" height="${OBJECT_LAYOUT_TABLE.height}"/><hp:cellMargin left="${OBJECT_LAYOUT_TABLE.cellMargin}" right="${OBJECT_LAYOUT_TABLE.cellMargin}" top="${OBJECT_LAYOUT_TABLE.cellMargin}" bottom="${OBJECT_LAYOUT_TABLE.cellMargin}"/></hp:tc>`
const objectLayoutSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="${FLOATING_OBJECT_PAGE.width}" height="${FLOATING_OBJECT_PAGE.height}"><hp:margin left="${FLOATING_OBJECT_PAGE.left}" right="${FLOATING_OBJECT_PAGE.right}" top="${FLOATING_OBJECT_PAGE.top}" bottom="${FLOATING_OBJECT_PAGE.bottom}" header="${FLOATING_OBJECT_PAGE.header}" footer="${FLOATING_OBJECT_PAGE.footer}"/></hp:pagePr></hp:secPr><hp:ctrl><hp:header id="1" applyPageType="BOTH"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${layoutPicture(9601, 'TOP_AND_BOTTOM', 2000, 1000, floatingPos('PAPER', 'PAPER', 'TOP', 'LEFT', 1000, 3000))}<hp:t>${OBJECT_LAYOUT_TEXTS.header}</hp:t></hp:run></hp:p></hp:subList></hp:header></hp:ctrl></hp:run><hp:run charPrIDRef="0"><hp:t>${OBJECT_LAYOUT_TEXTS.title}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
  ${floatingParagraph(`<hp:tbl id="object-layout-table" zOrder="9602" numberingType="TABLE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" rowCnt="1" colCnt="2" pageBreak="NONE" repeatHeader="0"><hp:sz width="${OBJECT_LAYOUT_TABLE.width}" widthRelTo="ABSOLUTE" height="${OBJECT_LAYOUT_TABLE.height}" heightRelTo="ABSOLUTE" protect="0"/>${floatingPos('PAGE', 'PAGE', 'TOP', 'LEFT', 0, 0)}<hp:outMargin left="0" right="0" top="0" bottom="567"/><hp:tr>${layoutCell(0, `<hp:t>${OBJECT_LAYOUT_TEXTS.firstCell}</hp:t>${layoutPicture(9603, 'TOP_AND_BOTTOM', 3000, 2000, floatingPos('PAGE', 'PAGE', 'BOTTOM', 'RIGHT', 0, 0))}`)}${layoutCell(1, `<hp:t>${OBJECT_LAYOUT_TEXTS.secondCell}</hp:t>`)}</hp:tr></hp:tbl><hp:t>${OBJECT_LAYOUT_TEXTS.body(0)}</hp:t>`)}
  ${floatingParagraph(`${layoutPicture(9604, 'SQUARE', 15000, 12000, floatingPos('PAGE', 'PAGE', 'TOP', 'RIGHT', 18000, 0))}<hp:t>${OBJECT_LAYOUT_TEXTS.body(1)}</hp:t>`)}
  ${floatingParagraph(`<hp:rect id="9605" zOrder="9605" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0" ratio="0"><hp:offset x="0" y="0"/><hp:orgSz width="20000" height="10000"/><hp:curSz width="20000" height="10000"/><hp:lineShape color="#1F4E79" width="57" style="SOLID"/><hc:fillBrush><hc:winBrush faceColor="#EAF1FB" hatchColor="#000000" alpha="0"/></hc:fillBrush><hp:drawText lastWidth="20000" name="" editable="0"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${OBJECT_LAYOUT_TEXTS.textBox}</hp:t>${layoutPicture(9606, 'IN_FRONT_OF_TEXT', 2000, 2000, floatingPos('PAGE', 'PAGE', 'TOP', 'LEFT', 1000, 1000))}</hp:run></hp:p></hp:subList><hp:textMargin left="283" right="283" top="283" bottom="283"/></hp:drawText><hp:sz width="20000" widthRelTo="ABSOLUTE" height="10000" heightRelTo="ABSOLUTE" protect="0"/>${floatingPos('PAPER', 'PAPER', 'TOP', 'LEFT', 60000, 30000)}<hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:rect><hp:t>${OBJECT_LAYOUT_TEXTS.body(2)}</hp:t>`)}
  ${Array.from({ length: 10 }, (_, index) => floatingParagraph(`<hp:t>${OBJECT_LAYOUT_TEXTS.body(3 + index)}</hp:t>`)).join('\n  ')}
</hs:sec>`

export function createObjectLayoutHwpx(directory: string, fileName = 'han-flow-object-layout.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(objectLayoutSection))
  zip.addFile('BinData/image1.png', solidPng)
  zip.writeZip(path)
  return path
}

/**
 * 쪽 꾸밈·개체 회전·줄 단위 쪽 나눔 합성 문서(직접 작성, 개인정보 없음). A4(`FLOATING_OBJECT_PAGE`와 같은 여백, 머리말·꼬리말 여백 2835).
 * - 구역 1: 머리말·꼬리말·아래 가운데 쪽 번호. 용지 기준 글 앞 그림(8000×2000, 90도 회전), 서로 겹친 글 앞 글상자 둘(zOrder 20·10,
 *   문서 순서는 반대), 본문 문단 뒤 한 쪽보다 긴 문단 하나 → 쪽 사이에서 줄 단위로 나뉘어야 한다.
 * - 구역 2: 배분 다단(`BALANCED_NEWSPAPER`) 2단에 긴 문단 하나 → 두 단에 줄 단위로 나뉘어 높이를 맞춰야 한다.
 * verify:matrix가 쪽 번호가 꼬리말 띠 아래 끝(본문 밖)에 있고 본문과 겹치지 않는지, 회전 그림 상자, 쌓임 순서, 줄 단위 조각의 쪽,
 * 화면/PDF 글자 수와 나뉜 문단 앞 조각 편집→Save As→재열기를 본다.
 */
export const PAGE_FLOW_TEXTS = {
  title: '쪽 흐름 시험 문서',
  header: '쪽 흐름 머리말',
  footer: '쪽 흐름 꼬리말',
  front: '위 글상자',
  back: '아래 글상자',
  body: (index: number) => `쪽 흐름 본문 ${index + 1}번 문단입니다. 쪽 아래를 채우려고 두 줄 넘게 이어 쓴 글입니다. 화면과 PDF의 글자 수가 같아야 합니다.`,
  long: (index: number) => `긴 문단 ${index + 1}번째 문장은 쪽 아래에서 줄 단위로 나뉘어 다음 쪽 처음으로 이어져야 합니다.`,
  column: (index: number) => `배분 다단 ${index + 1}번째 문장은 두 단에 줄 단위로 나뉘어 높이가 맞아야 합니다.`
} as const
export const PAGE_FLOW_LONG_SENTENCES = 45
export const PAGE_FLOW_COLUMN_SENTENCES = 14
/** 화면에서 기대하는 상자(HWPUNIT, 용지 왼쪽 위 기준). */
export const PAGE_FLOW_EXPECTED = {
  /** 쪽 번호 상자 아래 끝: 꼬리말 띠 아래 끝(용지 높이 - 아래쪽 여백). 본문 아래 끝은 그보다 꼬리말 여백만큼 위다. */
  pageNumberBottom: FLOATING_OBJECT_PAGE.height - FLOATING_OBJECT_PAGE.bottom,
  bodyBottom: FLOATING_BODY_BOTTOM,
  /** 머리말 띠 위 끝(위쪽 여백)과 본문 위 끝. */
  headerTop: FLOATING_OBJECT_PAGE.top,
  bodyTop: FLOATING_BODY_TOP,
  /** 90도 회전 그림: 회전 중심(상자 가운데)은 그대로이고 화면 상자는 가로·세로가 바뀐다. */
  rotatedPicture: { page: 1, x: 30000 + 4000 - 1000, y: 15000 + 1000 - 4000, width: 2000, height: 8000 }
} as const
const pageFlowParagraph = (runs: string) =>
  `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${runs}</hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>`
const pageFlowTextBox = (id: number, zOrder: number, x: number, y: number, text: string, color: string) =>
  `<hp:rect id="${id}" zOrder="${zOrder}" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0" ratio="0"><hp:offset x="0" y="0"/><hp:orgSz width="12000" height="4000"/><hp:curSz width="12000" height="4000"/><hp:lineShape color="#1F4E79" width="57" style="SOLID"/><hc:fillBrush><hc:winBrush faceColor="${color}" hatchColor="#000000" alpha="0"/></hc:fillBrush><hp:drawText lastWidth="12000" name="" editable="0"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run></hp:p></hp:subList><hp:textMargin left="283" right="283" top="283" bottom="283"/></hp:drawText><hp:sz width="12000" widthRelTo="ABSOLUTE" height="4000" heightRelTo="ABSOLUTE" protect="0"/>${floatingPos('PAPER', 'PAPER', 'TOP', 'LEFT', y, x)}<hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:rect>`
const pageFlowRotatedPicture = `<hp:pic id="9702" zOrder="30" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="8000" height="2000"/><hp:curSz width="8000" height="2000"/><hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="90" centerX="4000" centerY="1000" rotateimage="1"/><hc:img binaryItemIDRef="image1"/><hp:sz width="8000" widthRelTo="ABSOLUTE" height="2000" heightRelTo="ABSOLUTE" protect="0"/>${floatingPos('PAPER', 'PAPER', 'TOP', 'LEFT', 15000, 30000)}<hp:outMargin left="0" right="0" top="0" bottom="0"/></hp:pic>`
const pageFlowSecPr = `<hp:secPr><hp:pagePr width="${FLOATING_OBJECT_PAGE.width}" height="${FLOATING_OBJECT_PAGE.height}"><hp:margin left="${FLOATING_OBJECT_PAGE.left}" right="${FLOATING_OBJECT_PAGE.right}" top="${FLOATING_OBJECT_PAGE.top}" bottom="${FLOATING_OBJECT_PAGE.bottom}" header="${FLOATING_OBJECT_PAGE.header}" footer="${FLOATING_OBJECT_PAGE.footer}"/></hp:pagePr></hp:secPr>`
const pageFlowSections = [
  `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${pageFlowSecPr}<hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="-"/></hp:ctrl><hp:ctrl><hp:header id="1" applyPageType="BOTH"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${PAGE_FLOW_TEXTS.header}</hp:t></hp:run></hp:p></hp:subList></hp:header></hp:ctrl><hp:ctrl><hp:footer id="2" applyPageType="BOTH"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${PAGE_FLOW_TEXTS.footer}</hp:t></hp:run></hp:p></hp:subList></hp:footer></hp:ctrl></hp:run><hp:run charPrIDRef="0"><hp:t>${PAGE_FLOW_TEXTS.title}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
  ${pageFlowParagraph(`${pageFlowRotatedPicture}${pageFlowTextBox(9703, 20, 6000, 30000, PAGE_FLOW_TEXTS.front, '#EAF1FB')}${pageFlowTextBox(9704, 10, 9000, 32000, PAGE_FLOW_TEXTS.back, '#FBEAEA')}<hp:t>${PAGE_FLOW_TEXTS.body(0)}</hp:t>`)}
  ${Array.from({ length: 13 }, (_, index) => pageFlowParagraph(`<hp:t>${PAGE_FLOW_TEXTS.body(index + 1)}</hp:t>`)).join('\n  ')}
  ${pageFlowParagraph(`<hp:t>${Array.from({ length: PAGE_FLOW_LONG_SENTENCES }, (_, index) => PAGE_FLOW_TEXTS.long(index)).join(' ')}</hp:t>`)}
  ${pageFlowParagraph(`<hp:t>${PAGE_FLOW_TEXTS.body(14)}</hp:t>`)}
</hs:sec>`,
  `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  ${pageFlowParagraph(`<hp:ctrl><hp:colPr id="" type="BALANCED_NEWSPAPER" layout="LEFT" colCount="2" sameSz="1" sameGap="1500"/></hp:ctrl><hp:t>${Array.from({ length: PAGE_FLOW_COLUMN_SENTENCES }, (_, index) => PAGE_FLOW_TEXTS.column(index)).join(' ')}</hp:t>`)}
</hs:sec>`
]

export function createPageFlowHwpx(directory: string, fileName = 'han-flow-page-flow.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  pageFlowSections.forEach((section, index) => zip.addFile(`Contents/section${index}.xml`, Buffer.from(section)))
  zip.addFile('BinData/image1.png', solidPng)
  zip.writeZip(path)
  return path
}

/**
 * 수식 여러 개가 든 A4 합성 문서(직접 작성, 개인정보 없음). 분수·근호·첨자·큰 연산자(from/to)·적분·lim·행렬·cases·그리스 문자·
 * 기호·괄호(left/right)·글꼴(rm/it)·색·글자 크기가 다른 글자처럼 취급한 수식과 원본 위치 수식(자리 차지) 하나, 그리고 이 해석기가
 * 그리지 못하는 명령(`longdiv`)이 든 수식 하나(script 글자 상자로 대체)를 둔다. verify:matrix가 그려 낸 수식 수, 안내 배너(대체한
 * 수식 1개만), 화면과 PDF 글자 수, PDF에서 수식 기호가 추출되는지 확인한다.
 */
export const EQUATION_FIXTURE_SCRIPTS = [
  { lead: '근의 공식: ', script: 'x = {-b pm sqrt {b^2 - 4ac}} over {2a}', width: 9200, height: 3600, baseLine: 64 },
  { lead: '합: ', script: 'sum from {k=1} to {n} k^2 = {n(n+1)(2n+1)} over 6', width: 14000, height: 4600, baseLine: 62 },
  { lead: '적분: ', script: 'int _{0} ^{1} x^2 dx = 1 over 3', width: 9000, height: 3800, baseLine: 64 },
  { lead: '극한: ', script: 'lim from {x -> 0} {sin x} over x = 1', width: 9000, height: 3600, baseLine: 58 },
  { lead: '행렬: ', script: 'A = pmatrix{1 & 2 # 3 & 4} TIMES bmatrix{x # y}', width: 11000, height: 3600, baseLine: 58 },
  { lead: '조건: ', script: 'f(x) = cases{x & (x >= 0) # -x & (x < 0)}', width: 11000, height: 3600, baseLine: 58 },
  { lead: '기호: ', script: 'alpha + beta ~ != ~ gamma cdot delta , ~ theta <= inf', width: 10000, height: 1400, baseLine: 80, color: '#C00000', baseUnit: 1200 },
  { lead: '거듭제곱근: ', script: 'root 3 of {x+1} + left ( a over b right )^2 + rm sin it theta', width: 13000, height: 3800, baseLine: 64 },
  { lead: '대체: ', script: 'longdiv {3} {12} {4}', width: 4000, height: 2000, baseLine: 70 }
] as const
export const EQUATION_FIXTURE_TEXTS = { title: '수식 시험 문서', block: '원본 위치 수식 뒤 문단', after: '끝 문단' } as const
/** 원본 위치(자리 차지) 수식의 script. */
export const EQUATION_FIXTURE_BLOCK_SCRIPT = 'E = mc^2 ~~ rm and it ~~ a_n = a_1 + (n-1)d'
/** 해석기가 그리지 못해 script 글자 상자로 남는 수식 수. */
export const EQUATION_FIXTURE_FALLBACKS = 1

const escapeXmlText = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const equationXml = (
  id: number,
  script: string,
  options: { width: number; height: number; baseLine: number; color?: string; baseUnit?: number; inline: boolean }
) =>
  `<hp:equation id="${id}" zOrder="${id}" numberingType="EQUATION" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" version="Equation Version 60" baseLine="${options.baseLine}" textColor="${options.color ?? '#000000'}" baseUnit="${options.baseUnit ?? 1000}" lineMode="CHAR" font="HYhwpEQ"><hp:sz width="${options.width}" widthRelTo="ABSOLUTE" height="${options.height}" heightRelTo="ABSOLUTE" protect="0"/>${objectPos(options.inline)}<hp:outMargin left="56" right="56" top="0" bottom="0"/><hp:shapeComment>수식입니다.</hp:shapeComment><hp:script>${escapeXmlText(script)}</hp:script></hp:equation>`
const equationSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${a4SecPr}</hp:run><hp:run charPrIDRef="0"><hp:t>${EQUATION_FIXTURE_TEXTS.title}</hp:t></hp:run></hp:p>
  ${EQUATION_FIXTURE_SCRIPTS.map((item, index) =>
    `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${item.lead}</hp:t>${equationXml(9100 + index, item.script, { ...item, inline: true })}<hp:t> 입니다.</hp:t></hp:run></hp:p>`
  ).join('\n  ')}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${equationXml(9199, EQUATION_FIXTURE_BLOCK_SCRIPT, { width: 16000, height: 1600, baseLine: 80, inline: false })}</hp:run></hp:p>
  ${plainParagraph(EQUATION_FIXTURE_TEXTS.block)}
  ${plainParagraph(EQUATION_FIXTURE_TEXTS.after)}
</hs:sec>`

export function createEquationHwpx(directory: string, fileName = 'han-flow-equations.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(equationSection))
  zip.writeZip(path)
  return path
}

/**
 * 구역마다 쪽 크기·방향·여백이 다른 합성 문서(직접 작성, 개인정보 없음). 구역 0은 A4 세로(2쪽), 구역 1은 A4 가로(1쪽, 한/글처럼
 * `landscape="NARROWLY"`에 세로 용지 크기를 쓴다), 구역 2는 B5 세로에 맞쪽 제본 여백(`gutterType="LEFT_RIGHT"`, 2쪽, 두 단)이다.
 * 가로 구역에는 세로 본문보다 넓은 표와 용지 오른쪽 아래 기준 글상자를 둔다. verify:matrix가 쪽마다 쪽 상자 크기·본문 여백·쪽 번호
 * 자리와 PDF 쪽마다 용지 크기를 확인하고, 문단을 고쳐 저장한 뒤 다시 열어도 같아야 한다.
 */
export const SECTION_PAGE_SETUPS = [
  { width: 59528, height: 84188, landscape: 'WIDELY', gutterType: 'LEFT_ONLY', left: 8504, right: 8504, top: 5668, bottom: 4252, header: 4252, footer: 4252, gutter: 0 },
  { width: 59528, height: 84188, landscape: 'NARROWLY', gutterType: 'LEFT_ONLY', left: 5669, right: 5669, top: 4252, bottom: 4252, header: 2835, footer: 2835, gutter: 0 },
  { width: 51591, height: 72850, landscape: 'WIDELY', gutterType: 'LEFT_RIGHT', left: 4252, right: 2835, top: 4252, bottom: 2835, header: 2835, footer: 2835, gutter: 1417 }
] as const
export const SECTION_PAGE_TEXTS = {
  portrait: (index: number) => `세로 구역 문단 ${index + 1}`,
  portraitSecond: '세로 구역 둘째 쪽',
  landscape: '가로 구역 첫 문단',
  landscapeHeader: '가로 구역 머리말',
  wideCell: (column: number) => `가로 넓은 표 칸 ${column + 1}`,
  corner: '용지 오른쪽 아래',
  b5: (page: number, column: number) => `B5 구역 ${page + 1}쪽 ${column + 1}단`
} as const
const hwpUnitToPoints = (value: number) => value * 72 / 7200
/** 쪽마다 기대 값(HWPUNIT, 용지 기준). 화면 쪽 순서는 구역 0(2쪽)·구역 1(1쪽)·구역 2(2쪽)다. */
export const SECTION_PAGE_EXPECTED = (() => {
  const pages = [0, 0, 1, 2, 2].map((sectionIndex, pageIndex) => {
    const setup = SECTION_PAGE_SETUPS[sectionIndex]
    const landscape = setup.landscape === 'NARROWLY'
    const width = landscape ? setup.height : setup.width
    const height = landscape ? setup.width : setup.height
    const left = setup.left + setup.gutter
    // 맞쪽 제본의 짝수 쪽(문서 쪽 순서)은 왼쪽·오른쪽 여백을 바꾼다.
    const mirrored = setup.gutterType === 'LEFT_RIGHT' && (pageIndex + 1) % 2 === 0
    return {
      page: pageIndex + 1,
      sectionIndex,
      width,
      height,
      padding: {
        top: setup.top + setup.header,
        bottom: setup.bottom + setup.footer,
        left: mirrored ? setup.right : left,
        right: mirrored ? left : setup.right
      },
      /** 쪽 번호 상자 아래 끝: 꼬리말 띠 아래 끝(용지 높이 - 아래쪽 여백). */
      pageNumberBottom: height - setup.bottom,
      /** 머리말 띠 위 끝(위쪽 여백). */
      headerTop: setup.top,
      /** PDF 용지 크기(pt). */
      pdf: { widthPoints: hwpUnitToPoints(width), heightPoints: hwpUnitToPoints(height) }
    }
  })
  const landscape = SECTION_PAGE_SETUPS[1]
  return {
    pages,
    /** 가로 구역 용지 오른쪽 아래 기준 글상자(용지 기준). */
    corner: { page: 3, x: landscape.height - 2000 - 12000, y: landscape.width - 2000 - 4000, width: 12000, height: 4000 }
  }
})()
const sectionPageSecPr = (setup: (typeof SECTION_PAGE_SETUPS)[number], extra = '') =>
  `<hp:secPr><hp:pagePr landscape="${setup.landscape}" width="${setup.width}" height="${setup.height}" gutterType="${setup.gutterType}"><hp:margin header="${setup.header}" footer="${setup.footer}" gutter="${setup.gutter}" left="${setup.left}" right="${setup.right}" top="${setup.top}" bottom="${setup.bottom}"/></hp:pagePr></hp:secPr>${extra}`
const sectionPageParagraph = (runs: string, pageBreak = false, columnBreak = false) =>
  `<hp:p paraPrIDRef="0"${pageBreak ? ' pageBreak="1"' : ''}${columnBreak ? ' columnBreak="1"' : ''}><hp:run charPrIDRef="0">${runs}</hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>`
const sectionPageWideTable = `<hp:tbl id="section-page-wide" rowCnt="1" colCnt="2" pageBreak="CELL" repeatHeader="0"><hp:sz width="70000" height="2000"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:tr>${[0, 1].map((column) => `<hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="35000" height="2000"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/><hp:subList vertAlign="CENTER"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${SECTION_PAGE_TEXTS.wideCell(column)}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hp:subList></hp:tc>`).join('')}</hp:tr></hp:tbl>`
const SECTION_XML_HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">'
const sectionPageSections = [
  `${SECTION_XML_HEAD}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${sectionPageSecPr(SECTION_PAGE_SETUPS[0])}<hp:ctrl><hp:pageNum pos="BOTTOM_CENTER" formatType="DIGIT" sideChar="-"/></hp:ctrl><hp:ctrl><hp:header id="1" applyPageType="BOTH"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>구역 쪽 머리말</hp:t></hp:run></hp:p></hp:subList></hp:header></hp:ctrl></hp:run><hp:run charPrIDRef="0"><hp:t>${SECTION_PAGE_TEXTS.portrait(0)}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
  ${Array.from({ length: 3 }, (_, index) => sectionPageParagraph(`<hp:t>${SECTION_PAGE_TEXTS.portrait(index + 1)}</hp:t>`)).join('\n  ')}
  ${sectionPageParagraph(`<hp:t>${SECTION_PAGE_TEXTS.portraitSecond}</hp:t>`, true)}
</hs:sec>`,
  `${SECTION_XML_HEAD}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${sectionPageSecPr(SECTION_PAGE_SETUPS[1])}<hp:ctrl><hp:header id="2" applyPageType="BOTH"><hp:subList textDirection="HORIZONTAL" lineWrap="BREAK" vertAlign="TOP"><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${SECTION_PAGE_TEXTS.landscapeHeader}</hp:t></hp:run></hp:p></hp:subList></hp:header></hp:ctrl></hp:run><hp:run charPrIDRef="0"><hp:t>${SECTION_PAGE_TEXTS.landscape}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
  ${sectionPageParagraph(`${floatingTextBox(9801, 'IN_FRONT_OF_TEXT', 12000, 4000, floatingPos('PAPER', 'PAPER', 'BOTTOM', 'RIGHT', 2000, 2000), SECTION_PAGE_TEXTS.corner)}${sectionPageWideTable}`)}
</hs:sec>`,
  `${SECTION_XML_HEAD}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${sectionPageSecPr(SECTION_PAGE_SETUPS[2], '<hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="2" sameSz="1" sameGap="1000"/></hp:ctrl>')}</hp:run><hp:run charPrIDRef="0"><hp:t>${SECTION_PAGE_TEXTS.b5(0, 0)}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
  ${sectionPageParagraph(`<hp:t>${SECTION_PAGE_TEXTS.b5(0, 1)}</hp:t>`, false, true)}
  ${sectionPageParagraph(`<hp:t>${SECTION_PAGE_TEXTS.b5(1, 0)}</hp:t>`, true)}
  ${sectionPageParagraph(`<hp:t>${SECTION_PAGE_TEXTS.b5(1, 1)}</hp:t>`, false, true)}
</hs:sec>`
]

export function createSectionPageHwpx(directory: string, fileName = 'han-flow-section-page.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  sectionPageSections.forEach((section, index) => zip.addFile(`Contents/section${index}.xml`, Buffer.from(section)))
  zip.writeZip(path)
  return path
}

/**
 * 도형·그림 자르기·겹침 허용 안 함·줄 간격 종류 합성 문서(직접 작성, 개인정보 없음). A4(`FLOATING_OBJECT_PAGE`) 한 쪽.
 * - 용지 기준 글 앞 도형: 호(보통·부채꼴·활꼴), 곡선(3차 Bézier), 연결선(끝 화살표), 묶음 도형(돌린 사각형·원형 그러데이션 타원·좌우
 *   대칭한 안쪽 묶음의 화살표 선), 자른 그림(`hp:imgClip`), 그림 회전 안 함(`rotateimage="0"`, 30도, 테두리), 줄 안 부채꼴.
 * - 겹침 허용 안 함(`allowOverlap="0"`) 자리 차지 사각형 둘(뒤 문단 사각형이 앞 사각형과 겹침 → 앞 사각형 아래로 밀림).
 * - 줄 간격 종류 문단: 고정 값 24pt(HwpUnitChar `hp:case`, `hp:default`는 2배), 여백만 지정 12pt, 최소 20pt, 최소 5pt(글자 10pt).
 * verify:matrix가 도형 SVG 요소·화살표·채우기와 path 상자, 자른 그림 자리, 밀린 사각형 위치, 줄 간격 종류별 줄 높이를 본다.
 */
export const SHAPE_FIXTURE_TEXTS = {
  title: '도형 시험 문서',
  shapes: '도형 문단에는 호와 곡선과 묶음 도형이 글 앞에 놓입니다.',
  overlapA: '겹침 앞 사각형 문단',
  overlapB: '겹침 뒤 사각형 문단',
  lineSpacing: (label: string) => `${label} 줄 간격 문단입니다. 이 문단은 세 줄 넘게 이어지도록 길게 쓴 글이며 줄과 줄 사이 높이가 줄 간격 종류에 맞아야 합니다. 화면과 PDF의 글자 수도 같아야 하고 쪽 나눔도 줄 높이를 따라야 합니다. 한 줄을 더 채우려고 덧붙인 문장입니다.`
} as const
/** 줄 간격 종류 문단(문단 모양 id, 종류, 값 HWPUNIT)과 글자 10pt에서 기대하는 줄 높이(HWPUNIT). */
export const SHAPE_LINE_SPACINGS = [
  { id: 20, label: '고정', type: 'FIXED', value: 2400, pitch: 2400 },
  { id: 21, label: '여백', type: 'BETWEEN_LINES', value: 1200, pitch: 2200 },
  { id: 22, label: '최소', type: 'AT_LEAST', value: 2000, pitch: 2000 },
  { id: 23, label: '작은 최소', type: 'AT_LEAST', value: 500, pitch: 1000 }
] as const
/** 화면에서 기대하는 상자(HWPUNIT). 도형 path 상자는 개체 상자 기준, 개체 위치는 용지 기준이다. */
export const SHAPE_FIXTURE_EXPECTED = {
  shapes: [
    { element: 'hp:arc', x: 8000, y: 14000, width: 8000, height: 6000, parts: [{ x: 0, y: 0, width: 8000, height: 6000 }], arrows: 1 },
    { element: 'hp:arc', x: 20000, y: 14000, width: 6000, height: 6000, parts: [{ x: 0, y: 0, width: 6000, height: 6000 }], fill: 'gradient' },
    { element: 'hp:arc', x: 30000, y: 14000, width: 6000, height: 6000, parts: [{ x: 0, y: 0, width: 6000, height: 6000 }], fill: 'hatch' },
    { element: 'hp:curve', x: 40000, y: 14000, width: 8000, height: 4000, parts: [{ x: 0, y: 1000, width: 8000, height: 3000 }], dashed: true },
    { element: 'hp:connectLine', x: 8000, y: 24000, width: 10000, height: 4000, parts: [{ x: 0, y: 0, width: 10000, height: 4000 }], arrows: 1 },
    {
      element: 'hp:container',
      x: 22000,
      y: 24000,
      width: 12000,
      height: 8000,
      // 90도 돌린 사각형, 원형 그러데이션 타원, 좌우 대칭한 안쪽 묶음의 선(끝 화살표).
      parts: [{ x: 1000, y: -1000, width: 4000, height: 6000 }, { x: 6000, y: 4000, width: 6000, height: 4000 }, { x: 0, y: 4000, width: 6000, height: 4000 }],
      arrows: 1,
      fill: 'gradient'
    }
  ],
  /** 자른 그림: 상자 10000×5000, 원본 그림(4000×4000) 가운데 가로 1/4~3/4, 세로 0~1/2만 보인다(그림은 상자 기준 위치·크기). */
  clippedPicture: { x: 38000, y: 24000, width: 10000, height: 5000, image: { x: -5000, y: 0, width: 20000, height: 10000 } },
  /** 그림 회전 안 함: 그림은 돌리지 않은 상자, 테두리 틀은 30도 돌린 상자. */
  uprightPicture: { x: 8000, y: 34000, width: 8000, height: 4000, rotation: 30 },
  /** 겹침 허용 안 함: 앞 사각형(y 68000)과 겹치는 뒤 사각형(원래 y 69000)은 앞 사각형 아래 끝(71000)으로 밀린다. */
  overlap: { first: { x: 10000, y: 68000, width: 12000, height: 3000 }, second: { x: 16000, y: 71000, width: 12000, height: 3000 }, nudge: 2000 }
} as const

const quadrantPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAPklEQVR42u3NMREAIAwEMOS8CEQgETmIQAQS8NC1ucuecZOy7Fk2xGKxWCwWixvFWbfsnZSJxWKxWCwWN4o/ODZsuZ4jSdgAAAAASUVORK5CYII=', 'base64')
const shapeParaMargin = '<hh:margin><hc:left value="0"/><hc:right value="0"/><hc:prev value="0"/><hc:next value="0"/></hh:margin>'
const shapeHeader = header.replace('</hh:paraProperties>', `${SHAPE_LINE_SPACINGS.map((item) => item.type === 'FIXED'
  ? `<hh:paraPr id="${item.id}"><hh:align horizontal="JUSTIFY"/><hp:switch><hp:case hp:required-namespace="http://www.hancom.co.kr/hwpml/2016/HwpUnitChar">${shapeParaMargin}<hh:lineSpacing type="FIXED" value="${item.value}" unit="HWPUNIT"/></hp:case><hp:default>${shapeParaMargin}<hh:lineSpacing type="FIXED" value="${item.value * 2}" unit="HWPUNIT"/></hp:default></hp:switch></hh:paraPr>`
  : `<hh:paraPr id="${item.id}"><hh:align horizontal="JUSTIFY"/>${shapeParaMargin}<hh:lineSpacing type="${item.type}" value="${item.value * 2}" unit="HWPUNIT"/></hh:paraPr>`).join('')}</hh:paraProperties>`)
const shapeCommon = (width: number, height: number, original = { width, height }) =>
  `<hp:offset x="0" y="0"/><hp:orgSz width="${original.width}" height="${original.height}"/><hp:curSz width="${width}" height="${height}"/><hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="0" centerX="${width / 2}" centerY="${height / 2}" rotateimage="1"/>`
const shapeTail = (width: number, height: number, pos: string) =>
  `<hp:sz width="${width}" widthRelTo="ABSOLUTE" height="${height}" heightRelTo="ABSOLUTE" protect="0"/>${pos}<hp:outMargin left="0" right="0" top="0" bottom="0"/>`
const shapeLine = (color: string, tailStyle = 'NORMAL', style = 'SOLID') =>
  `<hp:lineShape color="${color}" width="57" style="${style}" endCap="FLAT" headStyle="NORMAL" tailStyle="${tailStyle}" headfill="1" tailfill="1" headSz="MEDIUM_MEDIUM" tailSz="MEDIUM_MEDIUM" outlineStyle="NORMAL" alpha="0"/>`
const frontPos = (x: number, y: number) => floatingPos('PAPER', 'PAPER', 'TOP', 'LEFT', y, x)
const shapeArc = (id: number, type: string, x: number, y: number, width: number, height: number, line: string, fill = '', pos = frontPos(x, y), wrap = 'IN_FRONT_OF_TEXT') =>
  `<hp:arc id="${id}" zOrder="${id}" numberingType="PICTURE" textWrap="${wrap}" textFlow="BOTH_SIDES" lock="0" type="${type}">${shapeCommon(width, height)}${line}${fill}<hc:center x="0" y="${height}"/><hc:ax1 x="0" y="0"/><hc:ax2 x="${width}" y="${height}"/>${shapeTail(width, height, pos)}</hp:arc>`
const gradientFill = (type: string, from: string, to: string) =>
  `<hc:fillBrush><hc:gradation type="${type}" angle="90" centerX="50" centerY="50" step="255" colorNum="2" stepCenter="50" alpha="0"><hc:color value="${from}"/><hc:color value="${to}"/></hc:gradation></hc:fillBrush>`
const shapeCurve = `<hp:curve id="9904" zOrder="9904" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0">${shapeCommon(8000, 4000)}${shapeLine('#7030A0', 'NORMAL', 'DASH')}<hp:seg type="CURVE" x1="0" y1="4000" x2="2000" y2="0"/><hp:seg type="CURVE" x1="2000" y1="0" x2="6000" y2="0"/><hp:seg type="CURVE" x1="6000" y1="0" x2="8000" y2="4000"/>${shapeTail(8000, 4000, frontPos(40000, 14000))}</hp:curve>`
const shapeConnector = `<hp:connectLine id="9905" zOrder="9905" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0" type="STRAIGHT_ONEWAY">${shapeCommon(10000, 4000)}${shapeLine('#C00000')}<hp:startPt x="0" y="0" subjectIDRef="0" subjectIdx="0"/><hp:endPt x="10000" y="4000" subjectIDRef="0" subjectIdx="0"/>${shapeTail(10000, 4000, frontPos(8000, 24000))}</hp:connectLine>`
const groupChild = (offsetX: number, offsetY: number, width: number, height: number, angle = 0, flipHorizontal = false) =>
  `<hp:offset x="${offsetX}" y="${offsetY}"/><hp:orgSz width="${width}" height="${height}"/><hp:curSz width="${width}" height="${height}"/><hp:flip horizontal="${flipHorizontal ? 1 : 0}" vertical="0"/><hp:rotationInfo angle="${angle}" centerX="${width / 2}" centerY="${height / 2}" rotateimage="1"/>`
const shapeGroup = `<hp:container id="9906" zOrder="9906" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0">${shapeCommon(12000, 8000, { width: 6000, height: 4000 })}` +
  `<hp:rect id="0" zOrder="0" numberingType="NONE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" ratio="0">${groupChild(0, 0, 3000, 2000, 90)}${shapeLine('#1F4E79')}<hc:fillBrush><hc:winBrush faceColor="#4CAF50" hatchColor="#000000" alpha="0"/></hc:fillBrush><hc:pt0 x="0" y="0"/><hc:pt1 x="3000" y="0"/><hc:pt2 x="3000" y="2000"/><hc:pt3 x="0" y="2000"/></hp:rect>` +
  `<hp:ellipse id="0" zOrder="1" numberingType="NONE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" intervalDirty="0" hasArcPr="0" arcType="NORMAL">${groupChild(3000, 2000, 3000, 2000)}${shapeLine('#1F4E79')}${gradientFill('RADIAL', '#FFFFFF', '#1F4E79')}<hc:center x="1500" y="1000"/><hc:ax1 x="3000" y="1000"/><hc:ax2 x="1500" y="0"/></hp:ellipse>` +
  `<hp:container id="0" zOrder="2" numberingType="NONE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0">${groupChild(0, 2000, 3000, 2000, 0, true)}` +
  `<hp:line id="0" zOrder="3" numberingType="NONE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" isReverseHV="0">${groupChild(0, 0, 3000, 2000)}${shapeLine('#C00000', 'ARROW')}<hc:startPt x="0" y="0"/><hc:endPt x="3000" y="2000"/></hp:line></hp:container>` +
  `${shapeTail(12000, 8000, frontPos(22000, 24000))}</hp:container>`
const clippedPicture = `<hp:pic id="9907" zOrder="9907" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0" reverse="0">${shapeCommon(10000, 5000)}<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="10000" y="0"/><hc:pt2 x="10000" y="5000"/><hc:pt3 x="0" y="5000"/></hp:imgRect><hp:imgClip left="1000" right="3000" top="0" bottom="2000"/><hp:inMargin left="0" right="0" top="0" bottom="0"/><hp:imgDim dimwidth="4000" dimheight="4000"/><hc:img binaryItemIDRef="image1" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/><hp:effects/>${shapeTail(10000, 5000, frontPos(38000, 24000))}</hp:pic>`
const uprightPicture = `<hp:pic id="9908" zOrder="9908" numberingType="PICTURE" textWrap="IN_FRONT_OF_TEXT" textFlow="BOTH_SIDES" lock="0" reverse="0"><hp:offset x="0" y="0"/><hp:orgSz width="8000" height="4000"/><hp:curSz width="8000" height="4000"/><hp:flip horizontal="0" vertical="0"/><hp:rotationInfo angle="30" centerX="4000" centerY="2000" rotateimage="0"/>${shapeLine('#C00000')}<hp:imgRect><hc:pt0 x="0" y="0"/><hc:pt1 x="8000" y="0"/><hc:pt2 x="8000" y="4000"/><hc:pt3 x="0" y="4000"/></hp:imgRect><hp:imgClip left="0" right="4000" top="0" bottom="4000"/><hp:imgDim dimwidth="4000" dimheight="4000"/><hc:img binaryItemIDRef="image1" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/>${shapeTail(8000, 4000, frontPos(8000, 34000))}</hp:pic>`
const inlineArc = shapeArc(9909, 'PIE', 0, 0, 3000, 2000, shapeLine('#1F4E79'), '<hc:fillBrush><hc:winBrush faceColor="#FFC000" hatchColor="#000000" alpha="0"/></hc:fillBrush>', objectPos(true), 'TOP_AND_BOTTOM')
const overlapRect = (id: number, x: number, y: number) =>
  `<hp:rect id="${id}" zOrder="${id}" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" ratio="0">${shapeCommon(12000, 3000)}${shapeLine('#1F4E79')}<hc:fillBrush><hc:winBrush faceColor="#FBEAEA" hatchColor="#000000" alpha="0"/></hc:fillBrush><hc:pt0 x="0" y="0"/><hc:pt1 x="12000" y="0"/><hc:pt2 x="12000" y="3000"/><hc:pt3 x="0" y="3000"/>${shapeTail(12000, 3000, floatingPos('PAPER', 'PAPER', 'TOP', 'LEFT', y, x))}</hp:rect>`
const shapeParagraph = (runs: string, paraPrId = 0) =>
  `<hp:p paraPrIDRef="${paraPrId}"><hp:run charPrIDRef="0">${runs}</hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>`
const shapeSection = `${SECTION_XML_HEAD}
  <hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${pageFlowSecPr}</hp:run><hp:run charPrIDRef="0"><hp:t>${SHAPE_FIXTURE_TEXTS.title}</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>
  ${shapeParagraph(`${shapeArc(9901, 'NORMAL', 8000, 14000, 8000, 6000, shapeLine('#1F4E79', 'ARROW'))}${shapeArc(9902, 'PIE', 20000, 14000, 6000, 6000, shapeLine('#1F4E79'), gradientFill('LINEAR', '#FFFFFF', '#C00000'))}${shapeArc(9903, 'CHORD', 30000, 14000, 6000, 6000, shapeLine('#1F4E79'), '<hc:fillBrush><hc:winBrush faceColor="#FFFFFF" hatchColor="#1F4E79" hatchStyle="CROSS" alpha="0"/></hc:fillBrush>')}${shapeCurve}${shapeConnector}${shapeGroup}${clippedPicture}${uprightPicture}<hp:t>${SHAPE_FIXTURE_TEXTS.shapes}</hp:t>${inlineArc}`)}
  ${SHAPE_LINE_SPACINGS.map((item) => shapeParagraph(`<hp:t>${SHAPE_FIXTURE_TEXTS.lineSpacing(item.label)}</hp:t>`, item.id)).join('\n  ')}
  ${shapeParagraph(`${overlapRect(9910, SHAPE_FIXTURE_EXPECTED.overlap.first.x, SHAPE_FIXTURE_EXPECTED.overlap.first.y)}<hp:t>${SHAPE_FIXTURE_TEXTS.overlapA}</hp:t>`)}
  ${shapeParagraph(`${overlapRect(9911, SHAPE_FIXTURE_EXPECTED.overlap.second.x, SHAPE_FIXTURE_EXPECTED.overlap.second.y - SHAPE_FIXTURE_EXPECTED.overlap.nudge)}<hp:t>${SHAPE_FIXTURE_TEXTS.overlapB}</hp:t>`)}
</hs:sec>`

export function createShapeHwpx(directory: string, fileName = 'han-flow-shapes.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(shapeHeader))
  zip.addFile('Contents/section0.xml', Buffer.from(shapeSection))
  zip.addFile('BinData/image1.png', quadrantPng)
  zip.writeZip(path)
  return path
}

/**
 * 표·그림이 든 문단(개체 문단)의 글자 편집 검증용 합성 문서(직접 작성, 개인정보 없음, 장기 계획 1단계 S1). A4 한 쪽.
 * - 그림 앞·뒤 글자가 그림과 같은 run에 든 문단(한/글 저장 모양)
 * - 그림 뒤 빈 `<hp:t/>`만 든 문단
 * - 글자 run 둘(같은 묶음) 뒤에 그림이 있는 문단
 * - 표와 그림이 함께 든 문단(표 둘 이상·표+그림은 표 앞·뒤 caret 규칙 밖)
 * - 셀 문단에 글자·안쪽 표·글자가 든 셀과 글자·그림이 든 셀
 */
export const OBJECT_PARAGRAPH_TEXTS = {
  title: '개체 문단 시험 문서',
  imageLead: '그림 앞 글자',
  imageTail: '그림 뒤 글자',
  runFirst: '첫 run ',
  runSecond: '둘째 run',
  mixedLead: '표와 그림 앞',
  mixedTail: '표와 그림 뒤',
  outerCell: '바깥 셀',
  cellLead: '셀 표 앞',
  cellTail: '셀 표 뒤',
  innerCell: '안쪽 셀',
  cellImageLead: '셀 그림 앞'
} as const

const objectPicture = (id: number) =>
  `<hp:pic id="${id}" zOrder="0" numberingType="PICTURE" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0"><hp:curSz width="2000" height="1000"/><hp:sz width="2000" widthRelTo="ABSOLUTE" height="1000" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hc:img binaryItemIDRef="image1" bright="0" contrast="0" effect="REAL_PIC" alpha="0"/></hp:pic>`
const objectCell = (column: number, body: string, width = 15000) =>
  `<hp:tc borderFillIDRef="1" header="0"><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="${width}" height="2000"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/><hp:subList vertAlign="TOP">${body}</hp:subList></hp:tc>`
const objectTable = (id: string, cells: string, columns: number, width = 30000) =>
  `<hp:tbl id="${id}" rowCnt="1" colCnt="${columns}" pageBreak="CELL" repeatHeader="0"><hp:sz width="${width}" height="2000"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:tr>${cells}</hp:tr></hp:tbl>`
const objectParagraphXml = (runs: string, top: number, height = 1000) =>
  `<hp:p paraPrIDRef="0">${runs}<hp:linesegarray><hp:lineseg vertpos="${top}" vertsize="${height}"/></hp:linesegarray></hp:p>`
const innerObjectTable = objectTable('inner-object-table', objectCell(0, `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${OBJECT_PARAGRAPH_TEXTS.innerCell}</hp:t></hp:run></hp:p>`, 8000), 1, 8000)
const objectParagraphSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${a4SecPr}</hp:run><hp:run charPrIDRef="0"><hp:t>${OBJECT_PARAGRAPH_TEXTS.title}</hp:t></hp:run>`, 0)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0"><hp:t>${OBJECT_PARAGRAPH_TEXTS.imageLead}</hp:t>${objectPicture(8001)}<hp:t>${OBJECT_PARAGRAPH_TEXTS.imageTail}</hp:t></hp:run>`, 1600)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${objectPicture(8002)}<hp:t/></hp:run>`, 3200)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0"><hp:t>${OBJECT_PARAGRAPH_TEXTS.runFirst}</hp:t></hp:run><hp:run charPrIDRef="0"><hp:t>${OBJECT_PARAGRAPH_TEXTS.runSecond}</hp:t>${objectPicture(8003)}</hp:run>`, 4800)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0"><hp:t>${OBJECT_PARAGRAPH_TEXTS.mixedLead}</hp:t>${objectTable('mixed-object-table', objectCell(0, `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${OBJECT_PARAGRAPH_TEXTS.outerCell}</hp:t></hp:run></hp:p>`), 1, 15000)}${objectPicture(8004)}<hp:t>${OBJECT_PARAGRAPH_TEXTS.mixedTail}</hp:t></hp:run>`, 6400, 2000)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${objectTable('cell-object-table', objectCell(0, `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${OBJECT_PARAGRAPH_TEXTS.cellLead}</hp:t>${innerObjectTable}<hp:t>${OBJECT_PARAGRAPH_TEXTS.cellTail}</hp:t></hp:run></hp:p>`) + objectCell(1, `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${OBJECT_PARAGRAPH_TEXTS.cellImageLead}</hp:t>${objectPicture(8005)}</hp:run></hp:p>`), 2)}</hp:run>`, 8800, 2000)}
</hs:sec>`

export function createObjectParagraphHwpx(directory: string, fileName = 'han-flow-object-paragraph.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(objectParagraphSection))
  zip.addFile('BinData/image1.png', transparentPng)
  zip.writeZip(path)
  return path
}

/**
 * 글자 칸(`hp:t`) 없이 수식·그림만 든 문단의 개체 앞·뒤 caret 검증용 합성 문서(직접 작성, 개인정보 없음, 2단계 2026-12-14). A4 한 쪽.
 * 문단 순서 번호(`#hp:p:N`): 0 제목, 1 수식만 든 문단, 2 글자 문단, 3 그림만 든 문단, 4 수식 둘만 든 문단, 5 표 문단(셀 문단 6 글자,
 * 7 수식만 든 셀 문단), 8 끝 문단.
 */
export const OBJECT_ONLY_TEXTS = {
  title: '개체만 든 문단 시험 문서',
  middle: '수식 뒤 글자 문단',
  cell: '셀 글자',
  after: '끝 문단'
} as const

/** 개체만 든 문단의 `paragraphOrdinal`(위 설명 순서). */
export const OBJECT_ONLY_ORDINALS = { equation: 1, picture: 3, twoEquations: 4, cellEquation: 7 } as const

const objectOnlyEquation = (id: number, script: string) =>
  `<hp:equation id="${id}" zOrder="0" numberingType="EQUATION" textWrap="TOP_AND_BOTTOM" textFlow="BOTH_SIDES" lock="0" version="Equation Version 60" baseLine="61" textColor="#000000" baseUnit="1000" lineMode="CHAR" font="HYhwpEQ"><hp:sz width="3000" widthRelTo="ABSOLUTE" height="1200" heightRelTo="ABSOLUTE" protect="0"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/><hp:outMargin left="56" right="56" top="0" bottom="0"/><hp:script>${script}</hp:script></hp:equation>`
const objectOnlySection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${a4SecPr}</hp:run><hp:run charPrIDRef="0"><hp:t>${OBJECT_ONLY_TEXTS.title}</hp:t></hp:run>`, 0)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${objectOnlyEquation(8101, 'a over b')}</hp:run>`, 1600, 1200)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0"><hp:t>${OBJECT_ONLY_TEXTS.middle}</hp:t></hp:run>`, 3400)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${objectPicture(8102)}</hp:run>`, 5000)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${objectOnlyEquation(8103, 'x^2')}</hp:run><hp:run charPrIDRef="0">${objectOnlyEquation(8104, 'y^2')}</hp:run>`, 6600, 1200)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${objectTable('object-only-table', objectCell(0, `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>${OBJECT_ONLY_TEXTS.cell}</hp:t></hp:run></hp:p><hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${objectOnlyEquation(8105, 'c over d')}</hp:run></hp:p>`), 1, 15000)}</hp:run>`, 8400, 3000)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0"><hp:t>${OBJECT_ONLY_TEXTS.after}</hp:t></hp:run>`, 12000)}
</hs:sec>`

export function createObjectOnlyParagraphHwpx(directory: string, fileName = 'han-flow-object-only.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(objectOnlySection))
  zip.addFile('BinData/image1.png', transparentPng)
  zip.writeZip(path)
  return path
}

/**
 * 글자 칸(`hp:t`)이 하나도 없는 표의 행·열 편집 검증용 합성 문서(직접 작성, 개인정보 없음, 2단계 2026-12-15). A4 한 쪽.
 * 문단 순서 번호(`#hp:p:N`): 0 제목, 1 표 문단(2×2 표: 셀 문단 2 수식만, 3 빈 문단, 4 그림만, 5 빈 문단), 6 끝 문단.
 * 셀 caret은 수식·그림 앞뒤 합성 caret(`#hp:p:N:object-before|after`)과 빈 문단 합성 caret(`#hp:p:N:empty`)뿐이다.
 */
export const TEXTLESS_TABLE_TEXTS = { title: '글자 없는 표 시험 문서', after: '표 뒤 끝 문단' } as const

/** 글자 없는 표 셀 문단의 `paragraphOrdinal`(위 설명 순서). */
export const TEXTLESS_TABLE_ORDINALS = { equation: 2, firstEmpty: 3, picture: 4, secondEmpty: 5 } as const

const textlessCell = (row: number, column: number, body: string) =>
  `<hp:tc borderFillIDRef="1" header="0"><hp:subList vertAlign="TOP"><hp:p paraPrIDRef="0">${body}</hp:p></hp:subList><hp:cellAddr colAddr="${column}" rowAddr="${row}"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="15000" height="2000"/><hp:cellMargin left="141" right="141" top="141" bottom="141"/></hp:tc>`
const textlessTable = `<hp:tbl id="textless-table" rowCnt="2" colCnt="2" pageBreak="CELL" repeatHeader="0"><hp:sz width="30000" height="4000"/><hp:pos treatAsChar="1" affectLSpacing="0" flowWithText="1" allowOverlap="0" holdAnchorAndSO="0" vertRelTo="PARA" horzRelTo="PARA" vertAlign="TOP" horzAlign="LEFT" vertOffset="0" horzOffset="0"/>` +
  `<hp:tr>${textlessCell(0, 0, `<hp:run charPrIDRef="0">${objectOnlyEquation(8201, 'a over b')}</hp:run>`)}${textlessCell(0, 1, '<hp:run charPrIDRef="0"/>')}</hp:tr>` +
  `<hp:tr>${textlessCell(1, 0, `<hp:run charPrIDRef="0">${objectPicture(8202)}</hp:run>`)}${textlessCell(1, 1, '<hp:run charPrIDRef="0"/>')}</hp:tr></hp:tbl>`
const textlessTableSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${a4SecPr}</hp:run><hp:run charPrIDRef="0"><hp:t>${TEXTLESS_TABLE_TEXTS.title}</hp:t></hp:run>`, 0)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0">${textlessTable}</hp:run>`, 1600, 4000)}
  ${objectParagraphXml(`<hp:run charPrIDRef="0"><hp:t>${TEXTLESS_TABLE_TEXTS.after}</hp:t></hp:run>`, 6000)}
</hs:sec>`

export function createTextlessTableHwpx(directory: string, fileName = 'han-flow-textless-table.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(textlessTableSection))
  zip.addFile('BinData/image1.png', transparentPng)
  zip.writeZip(path)
  return path
}

/**
 * 빈 문단 Backspace·Delete와 그림·표 문단 경계 합치기 검증용 합성 문서(직접 작성, 개인정보 없음, 2단계 2026-12-14). A4 한 쪽.
 * 문단 순서 번호(`#hp:p:N`): 0 제목(구역 정의), 1 글자 가, 2 빈 문단, 3 글자 나, 4 그림만 든 문단, 5 글자 다, 6 표만 든 문단(셀 문단
 * 7 셀 첫, 8 빈 셀 문단, 9 셀 끝), 10 글자 라, 11 글자와 그림(그림으로 끝남), 12 글자 바, 13 쪽 나누기가 걸린 빈 문단, 14 글자 사,
 * 15 표만 든 문단(셀 문단 16), 17 표만 든 문단(셀 문단 18), 19 끝 문단. 이웃 문단끼리 문단 모양(`paraPrIDRef`)이 다르다.
 */
export const PARAGRAPH_MERGE_TEXTS = {
  title: '경계 병합 시험 문서',
  a: '가 문단',
  b: '나 문단',
  c: '다 문단',
  cellFirst: '셀 첫',
  cellLast: '셀 끝',
  d: '라 문단',
  objectLead: '마 그림 앞',
  e: '바 문단',
  f: '사 문단',
  cellOne: '표 하나',
  cellTwo: '표 둘',
  end: '아 끝 문단'
} as const

/** 경계 병합 문서의 `paragraphOrdinal`(위 설명 순서). */
export const PARAGRAPH_MERGE_ORDINALS = {
  empty: 2, picture: 4, table: 6, cellEmpty: 8, objectText: 11, pageBreakEmpty: 13, firstTable: 15, secondTable: 17
} as const

const mergeParagraph = (paraPr: number, runs: string, top: number, height = 1000, attributes = '') =>
  `<hp:p paraPrIDRef="${paraPr}"${attributes}>${runs}<hp:linesegarray><hp:lineseg vertpos="${top}" vertsize="${height}"/></hp:linesegarray></hp:p>`
const mergeText = (text: string) => `<hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run>`
const mergeCellParagraph = (body: string) => `<hp:p paraPrIDRef="0">${body}</hp:p>`
const T = PARAGRAPH_MERGE_TEXTS
const paragraphMergeSection = `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph" xmlns:hc="http://www.hancom.co.kr/hwpml/2011/core">
  ${mergeParagraph(0, `<hp:run charPrIDRef="0">${a4SecPr}</hp:run>${mergeText(T.title)}`, 0)}
  ${mergeParagraph(1, mergeText(T.a), 1600)}
  ${mergeParagraph(2, '<hp:run charPrIDRef="0"/>', 3200)}
  ${mergeParagraph(1, mergeText(T.b), 4800)}
  ${mergeParagraph(0, `<hp:run charPrIDRef="0">${objectPicture(8201)}</hp:run>`, 6400)}
  ${mergeParagraph(2, mergeText(T.c), 8000)}
  ${mergeParagraph(3, `<hp:run charPrIDRef="0">${objectTable('merge-table', objectCell(0, mergeCellParagraph(mergeText(T.cellFirst)) + mergeCellParagraph('<hp:run charPrIDRef="0"/>') + mergeCellParagraph(mergeText(T.cellLast))), 1, 15000)}</hp:run>`, 9600, 3000)}
  ${mergeParagraph(1, mergeText(T.d), 13200)}
  ${mergeParagraph(3, `<hp:run charPrIDRef="0"><hp:t>${T.objectLead}</hp:t>${objectPicture(8202)}</hp:run>`, 14800)}
  ${mergeParagraph(2, mergeText(T.e), 16400)}
  ${mergeParagraph(1, '<hp:run charPrIDRef="0"/>', 18000, 1000, ' pageBreak="1"')}
  ${mergeParagraph(2, mergeText(T.f), 19600)}
  ${mergeParagraph(0, `<hp:run charPrIDRef="0">${objectTable('merge-table-one', objectCell(0, mergeCellParagraph(mergeText(T.cellOne))), 1, 15000)}</hp:run>`, 21200, 3000)}
  ${mergeParagraph(0, `<hp:run charPrIDRef="0">${objectTable('merge-table-two', objectCell(0, mergeCellParagraph(mergeText(T.cellTwo))), 1, 15000)}</hp:run>`, 24800, 3000)}
  ${mergeParagraph(1, mergeText(T.end), 28400)}
</hs:sec>`

export function createParagraphMergeHwpx(directory: string, fileName = 'han-flow-paragraph-merge.hwpx'): string {
  const path = join(directory, fileName)
  const zip = new AdmZip(undefined, { noSort: true })
  addMimetype(zip)
  zip.addFile('Contents/header.xml', Buffer.from(header))
  zip.addFile('Contents/section0.xml', Buffer.from(paragraphMergeSection))
  zip.addFile('BinData/image1.png', transparentPng)
  zip.writeZip(path)
  return path
}
