import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  applyReplaceTableFragmentCommand,
  planDeleteTableColumn,
  planDeleteTableRow,
  planInsertTableColumnAfter,
  planInsertTableRowAfter,
  planMergeTableCellRight,
  PatchTableFragmentCommand
} from '../../src/core/editing/table_patch'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { editingCapabilities, listEditingAnchorContexts } from '../../src/core/editing/editing_capability'
import { EditorSelection } from '../../src/core/editing/selection'
import { listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createRoundTripHwpx } from '../fixtures/public/create_synthetic_hwpx'

// 2단계 C1·C2: 셀 내용(그림·수식·여러 run·`hp:fwSpace`·빈 문단·안쪽 표)과 상관없이 병합 없는 표의 행·열을 추가·삭제한다.
// 새 행·열의 셀은 선택 행·열 셀의 셀 tag·주소·span·크기·여백을 복제하고 내용은 빈 문단 하나로 줄인다(단순 텍스트 셀은 전과 같다).
const SECTION = 'Contents/section0.xml'

const paragraph = (id: number, body: string, lineseg = false) =>
  `<hp:p id="${id}" paraPrIDRef="0">${body}${lineseg ? '<hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000"/></hp:linesegarray>' : ''}</hp:p>`
const run = (text: string, charPr = 0) => `<hp:run charPrIDRef="${charPr}"><hp:t>${text}</hp:t></hp:run>`
const cell = (row: number, column: number, paragraphs: string, header = false) =>
  `<hp:tc borderFillIDRef="${column + 3}" header="${header ? 1 : 0}"><hp:subList vertAlign="CENTER">${paragraphs}</hp:subList>` +
  `<hp:cellAddr colAddr="${column}" rowAddr="${row}"/><hp:cellSpan colSpan="1" rowSpan="1"/>` +
  `<hp:cellSz width="3000" height="${1000 + row * 500}"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/></hp:tc>`
const table = (id: string, rows: string[], colCnt = 2) =>
  `<hp:tbl id="${id}" rowCnt="${rows.length}" colCnt="${colCnt}" pageBreak="CELL">` +
  `<hp:sz width="${colCnt * 3000}" height="${rows.reduce((sum, _row, index) => sum + 1000 + index * 500, 0)}"/>` +
  rows.map((cells) => `<hp:tr>${cells}</hp:tr>`).join('') + '</hp:tbl>'
const tableParagraph = (id: number, tbl: string) => `<hp:p id="${id}" paraPrIDRef="0"><hp:run charPrIDRef="0">${tbl}</hp:run></hp:p>`

const EQUATION = '<hp:equation id="91" version="Equation Version 60"><hp:script>x^2</hp:script></hp:equation>'
const PICTURE = '<hp:pic id="92"><hp:curSz width="200" height="200"/></hp:pic>'

// complex: 2×2. [제목 | 수식+`식`], [`앞`+`뒤`(fwSpace) | 그림만 든 문단 + `그림 뒤` + 빈 문단]
const COMPLEX = table('complex-table', [
  cell(0, 0, paragraph(901, run('제목'), true)) +
  cell(0, 1, paragraph(902, `<hp:run charPrIDRef="1">${EQUATION}<hp:t>식</hp:t></hp:run>`, true)),
  cell(1, 0, paragraph(903, run('앞', 0) + `<hp:run charPrIDRef="2"><hp:t>뒤<hp:fwSpace/>끝</hp:t></hp:run>`, true)) +
  cell(1, 1, paragraph(904, `<hp:run charPrIDRef="3">${PICTURE}</hp:run>`) + paragraph(905, run('그림 뒤')) + paragraph(906, '<hp:run charPrIDRef="0"/>'))
])
// holder: 1×2 바깥 표. [바깥 | 안쪽 표(1×1 `안쪽`)가 든 문단 + `꼬리`]
const INNER = table('inner-table', [cell(0, 0, paragraph(911, run('안쪽')))], 1)
const HOLDER = table('holder-table', [
  cell(0, 0, paragraph(912, run('바깥'))) + cell(0, 1, tableParagraph(913, INNER) + paragraph(914, run('꼬리')))
])

async function openSource(directory: string, body: string): Promise<HwpxSourcePackage> {
  const source = await HwpxSourcePackage.open(createRoundTripHwpx(directory))
  const xml = source.readEntry(SECTION).toString('utf8')
  return source.withEntry(SECTION, Buffer.from(xml.replace('</hs:sec>', `${body}</hs:sec>`), 'utf8'))
}

function caretAt(source: HwpxSourcePackage, text: string): EditorSelection {
  const anchors = listHwpxTextAnchors(source, SECTION)
  const anchor = anchors.find((item) => item.text === text) ?? anchors.find((item) => item.text.startsWith(text))
  if (!anchor) throw new Error(`anchor 없음: ${text}`)
  return { sectionPath: SECTION, anchorTextNodeId: anchor.textNodeId, anchorOffset: 0, focusTextNodeId: anchor.textNodeId, focusOffset: 0 }
}

function textAt(source: HwpxSourcePackage, textNodeId: string): string | undefined {
  return listHwpxTextAnchors(source, SECTION).find((item) => item.textNodeId === textNodeId)?.text
}

function tableXml(source: HwpxSourcePackage, id: string): string {
  const xml = source.readEntry(SECTION).toString('utf8')
  const start = xml.indexOf(`<hp:tbl id="${id}"`)
  let depth = 0
  for (let at = start; at < xml.length;) {
    const open = xml.indexOf('<hp:tbl ', at)
    const close = xml.indexOf('</hp:tbl>', at)
    if (open >= 0 && open < close) {
      depth += 1
      at = open + 1
    } else {
      depth -= 1
      at = close + '</hp:tbl>'.length
      if (depth === 0) return xml.slice(start, at)
    }
  }
  throw new Error('표 끝을 찾을 수 없습니다.')
}

const count = (xml: string, pattern: RegExp) => (xml.match(pattern) ?? []).length

function applyAndUndo(source: HwpxSourcePackage, command: PatchTableFragmentCommand): HwpxSourcePackage {
  // 복구 기록 replay 검사도 통과해야 한다(새 셀은 원래 표에 있던 element만 쓴다).
  expect(() => assertReplayableTransaction({
    id: 't', baseRevision: source.revision, commands: [command], selectionBefore: undefined, selectionAfter: undefined,
    inputType: 'test', timestamp: 0
  } as never, source)).not.toThrow()
  const result = applyReplaceTableFragmentCommand(source, command)
  expect(result.changed).toBe(true)
  const restored = applyReplaceTableFragmentCommand(result.package, result.inverse!)
  expect(restored.package.readEntry(SECTION)).toEqual(source.readEntry(SECTION))
  return result.package
}

describe('복합 콘텐츠 셀이 있는 표의 행·열(2단계 C1)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-table-complex-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('행 추가: 새 행 셀은 빈 문단 하나이고 개체를 복제하지 않으며 원래 행 bytes는 그대로다', async () => {
    const source = await openSource(directory, tableParagraph(900, COMPLEX))
    const before = tableXml(source, 'complex-table')
    const selection = caretAt(source, '그림 뒤')
    const plan = planInsertTableRowAfter(source, selection)
    expect(plan.selectionAfter).toEqual(selection)
    const after = applyAndUndo(source, plan.command)
    const xml = tableXml(after, 'complex-table')

    expect(xml).toContain('rowCnt="3" colCnt="2"')
    // 새 행은 빈 줄 하나 높이(표 안쪽 여백 없음 + 원래 셀 첫 줄 높이 1000)다(d1, `emptyCellHeight`).
    expect(xml).toContain(`<hp:sz width="6000" height="${1000 + 1500 + 1000}"/>`)
    // 원래 두 행은 한 글자도 바뀌지 않았다.
    const rows = before.match(/<hp:tr>.*?<\/hp:tr>/g)!
    expect(rows).toHaveLength(2)
    for (const row of rows) expect(xml).toContain(row)
    // 새 행: 선택 행 셀 tag·주소(rowAddr 2)·너비·여백, 높이는 빈 줄 하나, 셀마다 빈 문단 하나(첫 run tag + 빈 hp:t).
    const added = xml.match(/<hp:tr>.*?<\/hp:tr>/g)![2]
    expect(added).toBe(
      '<hp:tr>' +
      '<hp:tc borderFillIDRef="3" header="0"><hp:subList vertAlign="CENTER"><hp:p id="907" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t></hp:t></hp:run></hp:p></hp:subList>' +
      '<hp:cellAddr colAddr="0" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="3000" height="1000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/></hp:tc>' +
      '<hp:tc borderFillIDRef="4" header="0"><hp:subList vertAlign="CENTER"><hp:p id="908" paraPrIDRef="0"><hp:run charPrIDRef="3"><hp:t/></hp:run></hp:p></hp:subList>' +
      '<hp:cellAddr colAddr="1" rowAddr="2"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="3000" height="1000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/></hp:tc>' +
      '</hp:tr>'
    )
    expect(count(xml, /<hp:pic /g)).toBe(1)
    expect(count(xml, /<hp:equation /g)).toBe(1)
    expect(count(xml, /<hp:fwSpace\/>/g)).toBe(1)

    const document = await decodeViewerDocument(after)
    const viewer = document.sections[0].blocks.flatMap((block) => block.content)
      .find((item) => item.type === 'table' && item.rowCount === 3)
    expect(viewer).toMatchObject({ type: 'table', rowCount: 3, columnCount: 2 })
  })

  test('열 추가: 새 셀은 빈 문단 하나이고 selection은 위 행에 끼운 hp:t 수만큼 밀린다', async () => {
    const source = await openSource(directory, tableParagraph(900, COMPLEX))
    const selection = caretAt(source, '그림 뒤')
    const plan = planInsertTableColumnAfter(source, selection)
    const after = applyAndUndo(source, plan.command)
    expect(textAt(after, plan.selectionAfter.focusTextNodeId)).toBe('그림 뒤')
    expect(textAt(after, plan.selectionAfter.anchorTextNodeId)).toBe('그림 뒤')
    const xml = tableXml(after, 'complex-table')
    expect(xml).toContain('rowCnt="2" colCnt="3"')
    expect(xml).toContain('<hp:sz width="9000"')
    // 수식 셀 복제: 첫 run tag + 비운 첫 hp:t(수식 없음). 그림 셀 복제: 첫 run tag + 새 빈 hp:t.
    expect(xml).toContain('<hp:p id="907" paraPrIDRef="0"><hp:run charPrIDRef="1"><hp:t></hp:t></hp:run></hp:p>')
    expect(xml).toContain('<hp:p id="908" paraPrIDRef="0"><hp:run charPrIDRef="3"><hp:t/></hp:run></hp:p>')
    expect(count(xml, /colAddr="2"/g)).toBe(2)
    expect(count(xml, /<hp:pic /g)).toBe(1)
    expect(count(xml, /<hp:equation /g)).toBe(1)
  })

  test('행·열 삭제: 개체가 든 행·열을 지우고 실행 취소는 원래 bytes를 돌려준다', async () => {
    const source = await openSource(directory, tableParagraph(900, COMPLEX))
    const rowPlan = planDeleteTableRow(source, caretAt(source, '앞'))
    const rowDeleted = applyAndUndo(source, rowPlan.command)
    expect(tableXml(rowDeleted, 'complex-table')).toContain('rowCnt="1" colCnt="2"')
    expect(textAt(rowDeleted, rowPlan.selectionAfter.focusTextNodeId)).toBe('제목')
    expect(tableXml(rowDeleted, 'complex-table')).not.toContain('<hp:pic ')

    const columnPlan = planDeleteTableColumn(source, caretAt(source, '식'))
    const columnDeleted = applyAndUndo(source, columnPlan.command)
    const xml = tableXml(columnDeleted, 'complex-table')
    expect(xml).toContain('rowCnt="2" colCnt="1"')
    expect(xml).not.toContain('<hp:equation ')
    expect(textAt(columnDeleted, columnPlan.selectionAfter.focusTextNodeId)).toBe('제목')
  })

  test('셀 병합은 전처럼 단순 텍스트 셀 표에서만 한다', async () => {
    const source = await openSource(directory, tableParagraph(900, COMPLEX))
    expect(() => planMergeTableCellRight(source, caretAt(source, '제목'))).toThrow('복합 콘텐츠')
  })

  test('capability는 셀 내용과 상관없이 병합 없는 표의 셀 글자에서 행·열 command를 연다', async () => {
    const source = await openSource(directory, tableParagraph(900, COMPLEX))
    const document = await decodeViewerDocument(source)
    for (const text of ['제목', '식', '앞', '뒤', '그림 뒤']) {
      const capabilities = editingCapabilities(document, caretAt(source, text))
      expect({ text, tableStructure: capabilities.tableStructure }).toEqual({ text, tableStructure: { available: true } })
    }
    // 셀 모양·병합(셀 구조)은 단순 텍스트 셀에서만 연다.
    expect(editingCapabilities(document, caretAt(source, '그림 뒤')).cellStyle.available).toBe(false)
    // 셀 안 빈 문단 합성 anchor도 표 anchor로 쓴다(글자 없는 표, 2단계). capability가 열면 편집 코어도 받는다.
    const empty = listEditingAnchorContexts(document).find((context) => context.emptyParagraph && context.tableStructureEditable)
    expect(empty).toBeDefined()
    const emptyCaret = {
      sectionPath: SECTION, anchorTextNodeId: empty!.textNodeId, anchorOffset: 0, focusTextNodeId: empty!.textNodeId, focusOffset: 0
    }
    expect(editingCapabilities(document, emptyCaret).tableStructure).toEqual({ available: true })
    expect(() => planInsertTableRowAfter(source, emptyCaret)).not.toThrow()
    expect(() => planInsertTableColumnAfter(source, emptyCaret)).not.toThrow()
  })
})

describe('안쪽 표와 안쪽 표가 든 표의 행·열(2단계 C2)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-table-nested-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('안쪽 표에 행을 더하면 바깥 표는 안쪽 표 원문 밖 bytes가 그대로다', async () => {
    const source = await openSource(directory, tableParagraph(900, HOLDER))
    const before = source.readEntry(SECTION).toString('utf8')
    const innerBefore = tableXml(source, 'inner-table')
    const plan = planInsertTableRowAfter(source, caretAt(source, '안쪽'))
    const after = applyAndUndo(source, plan.command)
    const xml = after.readEntry(SECTION).toString('utf8')
    const innerAfter = tableXml(after, 'inner-table')
    expect(innerAfter).toContain('rowCnt="2" colCnt="1"')
    // 안쪽 표 원문만 바뀌었다(바깥 표 크기·셀 크기는 한/글이 다시 배치한다).
    const at = before.indexOf(innerBefore)
    expect(xml.slice(0, at)).toBe(before.slice(0, at))
    expect(xml.slice(at + innerAfter.length)).toBe(before.slice(at + innerBefore.length))
  })

  test('안쪽 표의 열 추가·행 삭제·열 삭제', async () => {
    const source = await openSource(directory, tableParagraph(900, HOLDER))
    const column = planInsertTableColumnAfter(source, caretAt(source, '안쪽'))
    const widened = applyAndUndo(source, column.command)
    expect(tableXml(widened, 'inner-table')).toContain('rowCnt="1" colCnt="2"')
    expect(textAt(widened, column.selectionAfter.focusTextNodeId)).toBe('안쪽')
    // 하나뿐인 행·열은 지우지 않는다.
    expect(() => planDeleteTableRow(source, caretAt(source, '안쪽'))).toThrow('body 행')
    expect(() => planDeleteTableColumn(source, caretAt(source, '안쪽'))).toThrow('하나 이상의 열')
  })

  test('안쪽 표가 든 바깥 표: 새 열은 안쪽 표를 복제하지 않은 빈 셀이고 selection·실행 취소가 맞다', async () => {
    const source = await openSource(directory, tableParagraph(900, HOLDER))
    const plan = planInsertTableColumnAfter(source, caretAt(source, '바깥'))
    const after = applyAndUndo(source, plan.command)
    const xml = tableXml(after, 'holder-table')
    expect(xml).toContain('rowCnt="1" colCnt="3"')
    expect(count(xml, /<hp:tbl /g)).toBe(2)
    expect(textAt(after, plan.selectionAfter.focusTextNodeId)).toBe('바깥')

    // 안쪽 표가 든 셀 열을 기준으로 추가해도 안쪽 표는 복제하지 않는다(첫 문단 첫 run tag + 빈 hp:t).
    const right = planInsertTableColumnAfter(source, caretAt(source, '꼬리'))
    const rightXml = tableXml(applyAndUndo(source, right.command), 'holder-table')
    expect(count(rightXml, /<hp:tbl /g)).toBe(2)
    expect(rightXml).toContain('<hp:p id="915" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t/></hp:run></hp:p>')
    expect(textAt(applyReplaceTableFragmentCommand(source, right.command).package, right.selectionAfter.focusTextNodeId)).toBe('꼬리')

    // 안쪽 표가 든 열 삭제: 안쪽 표 hp:t도 함께 빠지므로 selection은 앞 셀 글자다.
    const removed = planDeleteTableColumn(source, caretAt(source, '꼬리'))
    const removedPackage = applyAndUndo(source, removed.command)
    expect(count(tableXml(removedPackage, 'holder-table'), /<hp:tbl /g)).toBe(1)
    expect(textAt(removedPackage, removed.selectionAfter.focusTextNodeId)).toBe('바깥')
  })

  test('capability: 안쪽 표 셀과 바깥 표 셀 모두 행·열 command를 연다', async () => {
    const source = await openSource(directory, tableParagraph(900, HOLDER))
    const document = await decodeViewerDocument(source)
    for (const text of ['바깥', '안쪽', '꼬리']) {
      expect({ text, state: editingCapabilities(document, caretAt(source, text)).tableStructure })
        .toEqual({ text, state: { available: true } })
    }
  })
})

describe('선언 표 크기가 행·열보다 작은 표', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-table-small-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('추가는 선언 크기에 더하고, 삭제는 음수 크기가 되므로 거부한다', async () => {
    const small = table('small-table', [cell(0, 0, paragraph(921, run('작은'))) + cell(0, 1, paragraph(922, run('표'))),
      cell(1, 0, paragraph(923, run('둘'))) + cell(1, 1, paragraph(924, run('째')))])
      .replace(/<hp:sz width="6000" height="2500"\/>/, '<hp:sz width="6000" height="700"/>')
    const source = await openSource(directory, tableParagraph(920, small))
    const plan = planInsertTableRowAfter(source, caretAt(source, '둘'))
    const after = applyAndUndo(source, plan.command)
    // 선언 높이 700 + 새 행(빈 줄 하나 1000, d1).
    expect(tableXml(after, 'small-table')).toContain('<hp:sz width="6000" height="1700"/>')
    expect(() => planDeleteTableRow(source, caretAt(source, '둘'))).toThrow('표 전체 높이가 선택 행 높이보다 작습니다.')
  })
})

describe('쪽 본문보다 높은(여러 쪽에 걸친) 셀 행 추가', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-table-tall-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  // R009 T2 재현: 쪽마다 나뉘는 바깥 표(1×1)의 셀이 쪽 본문(7400)보다 높다(30000). 셀 높이를 그대로 복제하면 빈 새 행이 그 높이를
  // 최소 높이로 지켜 한/글에서 여러 쪽이 늘었다. 새 행은 여백 + 빈 줄 높이(글자만 든 같은 글자 모양 문단의 첫 줄)로 줄인다.
  const tallCell = (inner: string) =>
    '<hp:tc borderFillIDRef="3" header="0" hasMargin="1"><hp:subList vertAlign="CENTER">' +
    tableParagraph(931, inner) + paragraph(932, run('긴 셀 설명'), true).replace('vertsize="1000"', 'vertsize="1200"') +
    '</hp:subList><hp:cellAddr colAddr="0" rowAddr="0"/><hp:cellSpan colSpan="1" rowSpan="1"/>' +
    '<hp:cellSz width="6000" height="30000"/><hp:cellMargin left="100" right="100" top="100" bottom="150"/></hp:tc>'
  const TALL = `<hp:tbl id="tall-table" rowCnt="1" colCnt="1" pageBreak="CELL"><hp:sz width="6000" height="7000"/>` +
    `<hp:inMargin left="50" right="50" top="50" bottom="50"/><hp:tr>${tallCell(table('tall-inner', [cell(0, 0, paragraph(933, run('안쪽 칸')))], 1))}</hp:tr></hp:tbl>`

  test('새 행 셀 높이는 원래 셀 높이가 아니라 여백 + 빈 줄 높이이고 표 높이도 그만큼만 는다', async () => {
    const source = await openSource(directory, tableParagraph(930, TALL))
    const plan = planInsertTableRowAfter(source, caretAt(source, '긴 셀 설명'))
    const xml = tableXml(applyAndUndo(source, plan.command), 'tall-table')
    expect(xml).toContain('rowCnt="2" colCnt="1"')
    expect(xml).toContain(`<hp:sz width="6000" height="${7000 + 100 + 150 + 1200}"/>`)
    expect(xml).toContain('<hp:cellAddr colAddr="0" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="6000" height="1450"/>')
    expect(count(xml, /height="30000"/g)).toBe(1)
  })

  test('빈 줄 높이를 원래 셀에서 못 찾으면 기본 줄 높이를 쓰고, 셀 여백이 없으면 표 안쪽 여백을 쓴다', async () => {
    // 글자 문단 대신 그림과 글자가 함께 든 문단(글자만 든 문단 없음), 셀 여백 대신 표 안쪽 여백(50 + 50).
    const noText = TALL.replace(' hasMargin="1"', ' hasMargin="0"')
      .replace(/<hp:p id="932"[\s\S]*?<\/hp:p>/, paragraph(932, `<hp:run charPrIDRef="0">${PICTURE}<hp:t>그림 글</hp:t></hp:run>`, true))
    const source = await openSource(directory, tableParagraph(930, noText))
    const plan = planInsertTableRowAfter(source, caretAt(source, '그림 글'))
    const xml = tableXml(applyAndUndo(source, plan.command), 'tall-table')
    expect(xml).toContain(`<hp:sz width="6000" height="${7000 + 50 + 50 + 1000}"/>`)
    expect(xml).toContain('<hp:cellAddr colAddr="0" rowAddr="1"/><hp:cellSpan colSpan="1" rowSpan="1"/><hp:cellSz width="6000" height="1100"/>')
  })
})
