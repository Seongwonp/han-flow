import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { loadGenerator, publicFixtureRoot } from '../corpus/corpus_runtime.mjs'
import { prepareCorpusFixture } from '../corpus/public_corpus.mjs'
import {
  aggregateCoverage,
  capabilityStructureReason,
  measureEditingCoverage,
  normalizeRejection
} from '../corpus/editing_coverage.mjs'

const AdmZip = createRequire(import.meta.url)('adm-zip')

async function manifestFixture(id) {
  const manifest = JSON.parse(await readFile(join(publicFixtureRoot, 'hwpx_corpus_manifest.json'), 'utf8'))
  return manifest.fixtures.find((fixture) => fixture.id === id)
}

function sectionTexts(path) {
  return new AdmZip(path).getEntries()
    .filter((entry) => /^Contents\/section\d+\.xml$/.test(entry.entryName))
    .flatMap((entry) => [...entry.getData().toString('utf8').matchAll(/<hp:t>([^<]+)<\/hp:t>/g)].map((match) => match[1]))
    .filter((text) => text.trim().length >= 2)
}

const COUNT_KEYS = [
  'textRuns', 'anchored', 'textEditable', 'charStyleEditable', 'paragraphs', 'paraStyleEditable',
  'noTextParagraphs', 'noTextParagraphsEditable',
  'tableCells', 'tableCellsEditable', 'tableCellStyleEditable', 'tables', 'tableStructureEditable',
  'tableCaretAnchors', 'tableCaretEditable',
  'characters', 'editableCharacters'
]
// 셀 사유 합성 fixture의 Enter 거부 사유와 행·열 추가 수. 2단계 A1~A3부터 안쪽 표·병합·머리글·여러 run·빈 문단·개체 문단이
// 있는 셀의 글자 문단도 Enter를 받아(A0 때는 `TABLE_CELL_STRUCTURE:<사유>` 6건) 셀 gate 거부가 없다. 구역 정의가 든 첫 문단은
// `PARAGRAPH_HAS_OBJECT`, 글자와 안쪽 표가 든 셀 문단은 `capability: TABLE_PARAGRAPH`, 표만 든 본문 문단 7개는 `TABLE_PARAGRAPH`,
// run만 있는 빈 셀 문단은 `EMPTY_PARAGRAPH`, 수식만 든 셀 문단은 `NO_TEXT_OBJECT`다.
// 2단계 B부터 머리 문단(구역 정의 뒤 글자)·표만 든 문단 7개(표 뒤 caret)·글자와 안쪽 표가 든 셀 문단·빈 셀 문단도 Enter를 받는다.
// 2단계 개체 caret(2026-12-14)부터 수식만 든 셀 문단도 개체 앞·뒤 합성 caret으로 Enter를 받아 거부가 없다.
const CELL_FIXTURE_REASONS = {}
// 행·열 추가는 셀 내용(2단계 C1)·표 깊이(C2)와 상관없이 표 geometry로 정한다: 일반·안쪽 표가 든 표·안쪽 표·여러 run·빈 문단·
// 수식 문단 표 6개가 받는다. 병합 표·머리글 셀만 있는 표는 capability가 셀을 열지 않는다(`NO_SAFE_CELL_SELECTION:<이유>`).
const CELL_FIXTURE_TABLES = { row: 6, column: 6, both: 6 }
const CELL_FIXTURE_TABLE_REASONS = {
  'NO_SAFE_CELL_SELECTION:header': 1,
  'NO_SAFE_CELL_SELECTION:merged-table': 1
}

const pick = (metrics) => Object.fromEntries(COUNT_KEYS.map((key) => [key, metrics[key]]))

test('편집 coverage는 합성 fixture 2종의 개수와 거부 사유를 정확히 센다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'han-flow-editing-coverage-test-'))
  try {
    const generator = loadGenerator()
    const options = { generator, directory, publicRoot: publicFixtureRoot }
    const baselinePath = prepareCorpusFixture(await manifestFixture('baseline'), options)
    const listPath = prepareCorpusFixture(await manifestFixture('list-markers'), options)
    const baseline = await measureEditingCoverage(baselinePath)
    const list = await measureEditingCoverage(listPath)

    // 머리글 셀(4자)은 text·글자·문단 모양만 편집할 수 있다: 셀 style·표 구조 대상은 아니다.
    // 표 셀 4개의 run·문단은 모두 글자·문단 모양 대상이다. 머리말·꼬리말 글자 문단 5개도 글자·문단 모양 대상이다
    // (2026-10-20부터, 그림이 든 꼬리말 첫 문단은 읽기 전용). 그림이 든 본문 문단 글자는 2026-12-05(S1)부터 편집할 수 있다.
    assert.deepEqual(pick(baseline), {
      textRuns: 11,
      anchored: 11,
      textEditable: 10,
      charStyleEditable: 10,
      paragraphs: 12,
      paraStyleEditable: 10,
      // 표만 든 첫 문단은 hp:t가 없고, 표 앞·뒤 합성 caret이 첫 입력을 받는다(문단 모양은 글자를 넣은 뒤).
      noTextParagraphs: 1,
      noTextParagraphsEditable: 1,
      tableCells: 4,
      tableCellsEditable: 4,
      tableCellStyleEditable: 3,
      tables: 1,
      tableStructureEditable: 1,
      tableCaretAnchors: 2,
      tableCaretEditable: 2,
      characters: 52,
      editableCharacters: 47
    })
    assert.deepEqual(baseline.byContainer.headerFooter, { textRuns: 6, textEditable: 5 })
    assert.deepEqual(baseline.rejectionReasons.text, {
      NOT_LISTED_HEADER_FOOTER_PARAGRAPH_HAS_IMAGE: 1
    })
    assert.deepEqual(baseline.rejectionReasons.charStyle, {})
    assert.equal(baseline.rejectionReasons.paraStyle['capability: TABLE_PARAGRAPH'], 1)
    assert.deepEqual(baseline.rejectionReasons.tableCaret, {})
    assert.deepEqual(baseline.nonEditableCharactersByReason, {
      NOT_LISTED_HEADER_FOOTER_PARAGRAPH_HAS_IMAGE: 5
    })

    assert.deepEqual(pick(list), {
      textRuns: 5,
      anchored: 5,
      textEditable: 5,
      charStyleEditable: 5,
      paragraphs: 5,
      paraStyleEditable: 5,
      noTextParagraphs: 0,
      noTextParagraphsEditable: 0,
      tableCells: 0,
      tableCellsEditable: 0,
      tableCellStyleEditable: 0,
      tables: 0,
      tableStructureEditable: 0,
      tableCaretAnchors: 0,
      tableCaretEditable: 0,
      characters: 32,
      editableCharacters: 32
    })
    assert.deepEqual(list.rejectionReasons.charStyle, {})

    const total = aggregateCoverage([baseline, list])
    assert.equal(total.textRuns, 16)
    assert.equal(total.ratios.characterWeighted, Math.round((79 / 84) * 10000) / 10000)

    const serialized = JSON.stringify({ baseline, list, total })
    const texts = [...sectionTexts(baselinePath), ...sectionTexts(listPath)]
    assert.ok(texts.length >= 10)
    for (const text of texts) assert.ok(!serialized.includes(text), '보고서에 hp:t 본문이 들어가면 안 됩니다.')
    assert.ok(!serialized.includes(directory))
    assert.ok(!serialized.includes('Contents/section'))
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('편집 coverage는 hp:t 없는 빈 문단·셀을 합성 anchor 첫 입력으로 센다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'han-flow-editing-coverage-empty-'))
  try {
    const path = prepareCorpusFixture(await manifestFixture('ext-pyhwpx-fill-image'), {
      generator: loadGenerator(),
      directory,
      publicRoot: publicFixtureRoot
    })
    const metrics = await measureEditingCoverage(path)
    // run 없는 자기 닫힘 `<hp:p/>` 7개(본문 1, 표 셀 6)가 모두 첫 입력·문단 모양을 받는다. 표 옆 `<hp:t/>` 문단은 그 빈 칸이
    // 일반 anchor로 입력·문단 모양을 받고(글자 모양은 표와 같은 run이라 막는다) 표 앞 합성 caret이 하나 더 열린다.
    assert.deepEqual(pick(metrics), {
      textRuns: 1,
      anchored: 1,
      textEditable: 1,
      charStyleEditable: 0,
      paragraphs: 8,
      paraStyleEditable: 8,
      noTextParagraphs: 7,
      noTextParagraphsEditable: 7,
      tableCells: 6,
      tableCellsEditable: 6,
      tableCellStyleEditable: 0,
      tables: 1,
      tableStructureEditable: 0,
      tableCaretAnchors: 1,
      tableCaretEditable: 1,
      characters: 0,
      editableCharacters: 0
    })
    assert.deepEqual(metrics.rejectionReasons.tableCell, {})
    assert.deepEqual(metrics.rejectionReasons.text, {})
    assert.deepEqual(metrics.rejectionReasons.charStyle, { 'capability: TABLE_PARAGRAPH': 1 })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

// 셀이 닫힌 이유(`TABLE_CELL_STRUCTURE` 하위 사유)를 하나씩 담은 합성 section. 글자는 사유 이름이 아닌 한 글자다.
const cellParagraph = (body) => `<hp:p paraPrIDRef="0">${body}</hp:p>`
const textRun = (text) => `<hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run>`
const tableCell = (column, paragraphs, { colSpan = 1, header = false, width = 3000 } = {}) =>
  `<hp:tc borderFillIDRef="1" header="${header ? 1 : 0}"><hp:cellAddr colAddr="${column}" rowAddr="0"/><hp:cellSpan colSpan="${colSpan}" rowSpan="1"/>` +
  `<hp:cellSz width="${width}" height="1000"/><hp:cellMargin left="100" right="100" top="100" bottom="100"/><hp:subList>${paragraphs.join('')}</hp:subList></hp:tc>`
const tableXml = (id, colCnt, cells) =>
  `<hp:tbl id="${id}" rowCnt="1" colCnt="${colCnt}" pageBreak="CELL"><hp:sz width="${colCnt * 3000}" height="1000"/><hp:tr>${cells.join('')}</hp:tr></hp:tbl>`
const tableParagraph = (table) => `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${table}</hp:run></hp:p>`

function cellReasonSection() {
  const nested = tableXml('inner', 1, [tableCell(0, [cellParagraph(textRun('다'))])])
  const tables = [
    // 행·열 추가가 되는 일반 표
    tableXml('plain', 1, [tableCell(0, [cellParagraph(textRun('하'))])]),
    // 일반 셀과,글자와 안쪽 표가 든 문단만 있는 셀(object-sibling). 안쪽 표 셀은 nested.
    tableXml('plain-and-nested', 2, [
      tableCell(0, [cellParagraph(textRun('가'))]),
      tableCell(1, [cellParagraph(`<hp:run charPrIDRef="0"><hp:t>나</hp:t>${nested}</hp:run>`)])
    ]),
    tableXml('merged', 2, [tableCell(0, [cellParagraph(textRun('라'))], { colSpan: 2, width: 6000 })]),
    tableXml('header', 1, [tableCell(0, [cellParagraph(textRun('마'))], { header: true })]),
    tableXml('multi-run', 1, [tableCell(0, [cellParagraph(textRun('바') + textRun('사'))])]),
    tableXml('empty-sibling', 1, [tableCell(0, [cellParagraph(textRun('아')), cellParagraph('<hp:run charPrIDRef="0"/>')])]),
    tableXml('object-sibling', 1, [tableCell(0, [
      cellParagraph(textRun('자')),
      cellParagraph('<hp:run charPrIDRef="0"><hp:equation id="90"><hp:script>x</hp:script></hp:equation></hp:run>')
    ])])
  ]
  return `<?xml version="1.0" encoding="UTF-8"?>
<hs:sec xmlns:hs="http://www.hancom.co.kr/hwpml/2011/section" xmlns:hp="http://www.hancom.co.kr/hwpml/2011/paragraph">
  <hp:p id="1" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:secPr><hp:pagePr width="20000" height="20000"><hp:margin left="1000" right="1000" top="1000" bottom="1000" header="300" footer="300"/></hp:pagePr></hp:secPr><hp:t>머리</hp:t></hp:run></hp:p>
  ${tables.map(tableParagraph).join('\n  ')}
</hs:sec>`
}

async function cellReasonFixture(directory) {
  const base = prepareCorpusFixture(await manifestFixture('list-markers'), { generator: loadGenerator(), directory, publicRoot: publicFixtureRoot })
  const zip = new AdmZip(base)
  zip.updateFile('Contents/section0.xml', Buffer.from(cellReasonSection(), 'utf8'))
  const path = join(directory, 'cell-reasons.hwpx')
  zip.writeZip(path)
  return path
}

test('편집 coverage는 Enter 셀 gate 하위 사유·글자 없는 문단·행/열 추가를 따로 센다', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'han-flow-editing-coverage-cells-'))
  try {
    const metrics = await measureEditingCoverage(await cellReasonFixture(directory))
    const reasons = metrics.rejectionReasons.paragraphStructure
    assert.deepEqual(reasons, CELL_FIXTURE_REASONS)
    // 하위 사유까지 모든 Enter 거부를 세므로 합은 (문단 - Enter 가능 문단)이다.
    assert.equal(Object.values(reasons).reduce((sum, value) => sum + value, 0), metrics.paragraphs - metrics.paragraphStructureEditable)
    assert.equal(metrics.paragraphStructureMismatch, 0)
    // 일반 셀 2 + 셀 gate가 풀린 셀 문단 6(안쪽 표·병합·머리글·여러 run·빈 문단 옆·수식 문단 옆) + 2단계 B: 머리 문단 1, 표만 든
    // 문단 7, 글자와 안쪽 표가 든 셀 문단 1, 빈 셀 문단 1 + 개체 caret: 수식만 든 셀 문단 1
    assert.equal(metrics.paragraphStructureEditable, 19)
    assert.deepEqual({ anchors: metrics.objectCaretAnchors, editable: metrics.objectCaretEditable }, { anchors: 2, editable: 2 })
    assert.deepEqual(metrics.rejectionReasons.objectCaret, {})
    assert.equal(metrics.tables, 8)
    assert.deepEqual(
      { row: metrics.tableRowEditable, column: metrics.tableColumnEditable, both: metrics.tableStructureEditable },
      CELL_FIXTURE_TABLES
    )
    assert.deepEqual(metrics.rejectionReasons.tableStructure, CELL_FIXTURE_TABLE_REASONS)
    assert.equal(metrics.tableStructureMismatch, 0)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('셀 gate 거부 사유는 셀이 닫힌 이유를 고정 순서로 붙인다', () => {
  assert.equal(capabilityStructureReason('TABLE_CELL_STRUCTURE', ['nested', 'multi-run']), 'TABLE_CELL_STRUCTURE:nested+multi-run')
  assert.equal(capabilityStructureReason('TABLE_CELL_STRUCTURE', []), 'TABLE_CELL_STRUCTURE:unknown')
  assert.equal(capabilityStructureReason('PARAGRAPH_HAS_OBJECT', ['nested']), 'PARAGRAPH_HAS_OBJECT')
})

test('거부 사유는 가변 anchor·tag 정보를 버리고 첫 문장만 남긴다', () => {
  assert.equal(
    normalizeRejection('text_patch', new Error('text anchor를 찾을 수 없습니다: Contents/section0.xml#hp:t:3')),
    'text_patch: text anchor를 찾을 수 없습니다'
  )
  assert.equal(
    normalizeRejection('table_patch', new Error('직사각형 표에만 행을 추가할 수 있습니다. 추가 설명')),
    'table_patch: 직사각형 표에만 행을 추가할 수 있습니다.'
  )
})
