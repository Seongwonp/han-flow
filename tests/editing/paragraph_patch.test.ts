import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { HwpxEditHistory } from '../../src/core/editing/history'
import {
  applyReplaceParagraphFragmentCommand,
  planMergeParagraph,
  planReplaceParagraphSelection,
  planSplitParagraph
} from '../../src/core/editing/paragraph_patch'
import { createEditorSelection } from '../../src/core/editing/selection'
import { listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { EditTransaction } from '../../src/core/editing/transaction'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { createRoundTripHwpx } from '../fixtures/public/create_synthetic_hwpx'
import { CELL_STRUCTURE_SECTION, cellSubListBounds, openCellStructureSource } from './cell_structure_fixture'

describe('HWPX paragraph split', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-paragraph-split-'))
  const fixture = createRoundTripHwpx(directory)
  const sectionPath = 'Contents/section0.xml'

  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  async function sourceWithEditableParagraph(): Promise<HwpxSourcePackage> {
    const source = await HwpxSourcePackage.open(fixture)
    const xml = source.readEntry(sectionPath).toString('utf8').replace(
      '</hs:sec>',
      '<hp:p id="10" paraPrIDRef="0" pageBreak="0" columnBreak="0"><hp:run charPrIDRef="0"><hp:t>앞 run</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>가나<hp:lineBreak/>다라</hp:t></hp:run><hp:run charPrIDRef="2"><hp:t>뒤 run</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hs:sec>'
    )
    return source.withEntry(sectionPath, Buffer.from(xml, 'utf8'))
  }

  async function sourceWithAdjacentParagraphs(): Promise<HwpxSourcePackage> {
    const source = await sourceWithEditableParagraph()
    const xml = source.readEntry(sectionPath).toString('utf8').replace(
      '</hs:sec>',
      '<hp:p id="20" paraPrIDRef="1"><hp:run charPrIDRef="3"><hp:t>다음 앞</hp:t></hp:run><hp:run charPrIDRef="4"><hp:t>다음 뒤</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hs:sec>'
    )
    return source.withEntry(sectionPath, Buffer.from(xml, 'utf8'))
  }

  async function sourceWithThreeParagraphs(): Promise<HwpxSourcePackage> {
    const source = await sourceWithAdjacentParagraphs()
    const xml = source.readEntry(sectionPath).toString('utf8').replace(
      '</hs:sec>',
      '<hp:p id="21" paraPrIDRef="2"><hp:run charPrIDRef="5"><hp:t>마지막 앞</hp:t></hp:run><hp:run charPrIDRef="6"><hp:t>마지막 뒤</hp:t></hp:run><hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p></hs:sec>'
    )
    return source.withEntry(sectionPath, Buffer.from(xml, 'utf8'))
  }

  async function sourceWithTableCellParagraphs(): Promise<HwpxSourcePackage> {
    const source = await HwpxSourcePackage.open(fixture)
    const firstParagraph =
      '<hp:t>긴 설명</hp:t></hp:run><hp:linesegarray>' +
      '<hp:lineseg vertpos="0" vertsize="3000"/></hp:linesegarray></hp:p>'
    const extraParagraphs =
      '<hp:p id="40" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>셀 둘째</hp:t></hp:run>' +
      '<hp:linesegarray><hp:lineseg vertpos="3000" vertsize="1000"/></hp:linesegarray></hp:p>' +
      '<hp:p id="41" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>셀 셋째</hp:t></hp:run>' +
      '<hp:linesegarray><hp:lineseg vertpos="4000" vertsize="1000"/></hp:linesegarray></hp:p>'
    const xml = source.readEntry(sectionPath).toString('utf8')
    expect(xml).toContain(firstParagraph)
    return source.withEntry(
      sectionPath,
      Buffer.from(xml.replace(firstParagraph, firstParagraph + extraParagraphs))
    )
  }

  test('선택 범위를 제거하며 여러 run 문단을 둘로 나누고 layout cache를 버린다', async () => {
    const source = await sourceWithEditableParagraph()
    const anchor = listHwpxTextAnchors(source, sectionPath).find(
      (candidate) => candidate.text === '가나\n다라'
    )!
    const selection = createEditorSelection(sectionPath, anchor.textNodeId, 1, 4)
    const plan = planSplitParagraph(source, selection)
    const result = applyReplaceParagraphFragmentCommand(source, plan.command)
    const xml = result.package.readEntry(sectionPath).toString('utf8')

    expect(xml).toContain('<hp:p id="10" paraPrIDRef="0" pageBreak="0" columnBreak="0"><hp:run charPrIDRef="0"><hp:t>앞 run</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>가</hp:t></hp:run></hp:p>')
    expect(xml).toContain('<hp:p id="11" paraPrIDRef="0" pageBreak="0" columnBreak="0"><hp:run charPrIDRef="1"><hp:t>라</hp:t></hp:run><hp:run charPrIDRef="2"><hp:t>뒤 run</hp:t></hp:run></hp:p>')
    expect(plan.command.replacementFragment).not.toContain('hp:linesegarray')
    expect(plan.selectionAfter).toEqual(
      createEditorSelection(sectionPath, `${sectionPath}#hp:t:${anchor.ordinal + 1}`, 0)
    )
    expect(listHwpxTextAnchors(result.package, sectionPath).find(
      (candidate) => candidate.textNodeId === plan.selectionAfter.focusTextNodeId
    )?.text).toBe('라')
  })

  test('split을 한 history 단위로 undo/redo하고 원문 section bytes를 복원한다', async () => {
    const source = await sourceWithEditableParagraph()
    const original = source.readEntry(sectionPath)
    const anchor = listHwpxTextAnchors(source, sectionPath).find(
      (candidate) => candidate.text === '가나\n다라'
    )!
    const selection = createEditorSelection(sectionPath, anchor.textNodeId, 2)
    const plan = planSplitParagraph(source, selection)
    const transaction: EditTransaction = {
      id: 'split-paragraph',
      baseRevision: source.revision,
      commands: [plan.command],
      selectionBefore: selection,
      selectionAfter: plan.selectionAfter,
      inputType: 'insertParagraph',
      timestamp: 1
    }
    const history = new HwpxEditHistory(source)
    history.setSelection(selection)
    history.commit(transaction)

    expect(history.selection).toEqual(plan.selectionAfter)
    expect(history.undo()?.selection).toEqual(selection)
    expect(history.package.readEntry(sectionPath)).toEqual(original)
    expect(history.redo()?.selection).toEqual(plan.selectionAfter)
    expect(history.package.readEntry(sectionPath)).not.toEqual(original)
  })

  test('빈 자기 닫힘 <hp:t/> 문단도 나누며 빈 쪽은 원래 tag를 유지하고 글자가 있는 쪽만 펼친다', async () => {
    const source = await HwpxSourcePackage.open(fixture)
    const xml = source.readEntry(sectionPath).toString('utf8').replace(
      '</hs:sec>',
      '<hp:p id="30" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t/></hp:run></hp:p></hs:sec>'
    )
    const guarded = source.withEntry(sectionPath, Buffer.from(xml, 'utf8'))
    const anchors = listHwpxTextAnchors(guarded, sectionPath)
    const empty = anchors[anchors.length - 1]
    expect(empty.text).toBe('')

    const split = applyReplaceParagraphFragmentCommand(
      guarded,
      planSplitParagraph(guarded, createEditorSelection(sectionPath, empty.textNodeId, 0)).command
    )
    expect(split.package.readEntry(sectionPath).toString('utf8')).toContain(
      '<hp:p id="30" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t/></hp:run></hp:p>' +
      '<hp:p id="31" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t/></hp:run></hp:p>'
    )

    const replaced = applyReplaceParagraphFragmentCommand(
      split.package,
      planReplaceParagraphSelection(split.package, {
        sectionPath,
        anchorTextNodeId: empty.textNodeId,
        anchorOffset: 0,
        focusTextNodeId: `${sectionPath}#hp:t:${empty.ordinal + 1}`,
        focusOffset: 0
      }, '입력').command
    )
    expect(replaced.package.readEntry(sectionPath).toString('utf8')).toContain(
      '<hp:p id="30" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>입력</hp:t></hp:run><hp:run charPrIDRef="0"><hp:t/></hp:run></hp:p>'
    )
  })

  test('제어가 섞인 run과 여러 run 선택은 fail-closed한다', async () => {
    const source = await sourceWithEditableParagraph()
    const anchors = listHwpxTextAnchors(source, sectionPath)
    const first = anchors.find((candidate) => candidate.text === '앞 run')!
    const second = anchors.find((candidate) => candidate.text === '가나\n다라')!
    expect(() => planSplitParagraph(source, {
      sectionPath,
      anchorTextNodeId: first.textNodeId,
      anchorOffset: 1,
      focusTextNodeId: second.textNodeId,
      focusOffset: 1
    })).toThrow('여러 run')

    const xml = source.readEntry(sectionPath).toString('utf8').replace(
      '<hp:t>앞 run</hp:t>',
      '<hp:ctrl/><hp:t>앞 run</hp:t>'
    )
    const complex = source.withEntry(sectionPath, Buffer.from(xml, 'utf8'))
    const complexAnchor = listHwpxTextAnchors(complex, sectionPath).find(
      (candidate) => candidate.text === '앞 run'
    )!
    expect(() => planSplitParagraph(
      complex,
      createEditorSelection(sectionPath, complexAnchor.textNodeId, 1)
    )).toThrow('복합 run')
  })

  test('문단 시작 Backspace와 문단 끝 Delete가 같은 인접 문단 merge를 계획한다', async () => {
    const source = await sourceWithAdjacentParagraphs()
    const anchors = listHwpxTextAnchors(source, sectionPath)
    const previousEnd = anchors.find((candidate) => candidate.text === '뒤 run')!
    const nextStart = anchors.find((candidate) => candidate.text === '다음 앞')!
    const backward = planMergeParagraph(
      source,
      createEditorSelection(sectionPath, nextStart.textNodeId, 0),
      'previous'
    )
    const forward = planMergeParagraph(
      source,
      createEditorSelection(sectionPath, previousEnd.textNodeId, previousEnd.text.length),
      'next'
    )

    expect(backward.command).toEqual(forward.command)
    const result = applyReplaceParagraphFragmentCommand(source, backward.command)
    const xml = result.package.readEntry(sectionPath).toString('utf8')
    expect(backward.command.replacementFragment).not.toContain('hp:linesegarray')
    expect(xml).toContain(
      '<hp:p id="10" paraPrIDRef="0" pageBreak="0" columnBreak="0"><hp:run charPrIDRef="0"><hp:t>앞 run</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>가나<hp:lineBreak/>다라</hp:t></hp:run><hp:run charPrIDRef="2"><hp:t>뒤 run</hp:t></hp:run><hp:run charPrIDRef="3"><hp:t>다음 앞</hp:t></hp:run><hp:run charPrIDRef="4"><hp:t>다음 뒤</hp:t></hp:run></hp:p>'
    )
    expect(listHwpxTextAnchors(result.package, sectionPath).find(
      (candidate) => candidate.textNodeId === nextStart.textNodeId
    )?.text).toBe('다음 앞')
  })

  test('merge를 한 history 단위로 undo/redo하고 원문 bytes를 복원한다', async () => {
    const source = await sourceWithAdjacentParagraphs()
    const original = source.readEntry(sectionPath)
    const anchor = listHwpxTextAnchors(source, sectionPath).find(
      (candidate) => candidate.text === '다음 앞'
    )!
    const selection = createEditorSelection(sectionPath, anchor.textNodeId, 0)
    const plan = planMergeParagraph(source, selection, 'previous')
    const history = new HwpxEditHistory(source)
    history.setSelection(selection)
    history.commit({
      id: 'merge-paragraph',
      baseRevision: source.revision,
      commands: [plan.command],
      selectionBefore: selection,
      selectionAfter: plan.selectionAfter,
      inputType: 'deleteContentBackward',
      timestamp: 1
    })

    expect(history.selection).toEqual(selection)
    expect(history.undo()?.selection).toEqual(selection)
    expect(history.package.readEntry(sectionPath)).toEqual(original)
    expect(history.redo()?.selection).toEqual(selection)
    expect(history.package.readEntry(sectionPath)).not.toEqual(original)
  })

  test('문단 내부 caret과 중간 XML 요소가 있는 인접 문단 merge를 거부한다', async () => {
    const source = await sourceWithAdjacentParagraphs()
    const next = listHwpxTextAnchors(source, sectionPath).find(
      (candidate) => candidate.text === '다음 앞'
    )!
    expect(() => planMergeParagraph(
      source,
      createEditorSelection(sectionPath, next.textNodeId, 1),
      'previous'
    )).toThrow('맨 앞')

    const xml = source.readEntry(sectionPath).toString('utf8').replace(
      '</hp:p><hp:p id="20"',
      '</hp:p><hfx:keep/><hp:p id="20"'
    )
    const separated = source.withEntry(sectionPath, Buffer.from(xml, 'utf8'))
    const separatedNext = listHwpxTextAnchors(separated, sectionPath).find(
      (candidate) => candidate.text === '다음 앞'
    )!
    expect(() => planMergeParagraph(
      separated,
      createEditorSelection(sectionPath, separatedNext.textNodeId, 0),
      'previous'
    )).toThrow('보존해야 할 콘텐츠')
  })

  test('여러 문단 선택을 시작 문단 하나로 치환하고 양 끝 run 서식을 보존한다', async () => {
    const source = await sourceWithThreeParagraphs()
    const anchors = listHwpxTextAnchors(source, sectionPath)
    const start = anchors.find((candidate) => candidate.text === '가나\n다라')!
    const end = anchors.find((candidate) => candidate.text === '마지막 앞')!
    const selection = {
      sectionPath,
      anchorTextNodeId: start.textNodeId,
      anchorOffset: 1,
      focusTextNodeId: end.textNodeId,
      focusOffset: 2
    }
    const plan = planReplaceParagraphSelection(source, selection, '교체\n')
    const result = applyReplaceParagraphFragmentCommand(source, plan.command)
    const xml = result.package.readEntry(sectionPath).toString('utf8')

    expect(plan.command.replacementFragment).not.toContain('hp:linesegarray')
    expect(xml).toContain(
      '<hp:p id="10" paraPrIDRef="0" pageBreak="0" columnBreak="0"><hp:run charPrIDRef="0"><hp:t>앞 run</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>가교체<hp:lineBreak/></hp:t></hp:run><hp:run charPrIDRef="5"><hp:t>막 앞</hp:t></hp:run><hp:run charPrIDRef="6"><hp:t>마지막 뒤</hp:t></hp:run></hp:p>'
    )
    expect(xml).not.toContain('<hp:p id="20"')
    expect(xml).not.toContain('<hp:p id="21"')
    expect(plan.selectionAfter).toEqual(
      createEditorSelection(sectionPath, start.textNodeId, 4)
    )
    expect(plan.affectedTextNodeIds[0]).toBe(start.textNodeId)
    expect(plan.affectedTextNodeIds.at(-1)).toBe(end.textNodeId)
  })

  test('역방향 여러 문단 치환을 undo/redo하고 원문 bytes·selection을 복원한다', async () => {
    const source = await sourceWithThreeParagraphs()
    const original = source.readEntry(sectionPath)
    const anchors = listHwpxTextAnchors(source, sectionPath)
    const start = anchors.find((candidate) => candidate.text === '가나\n다라')!
    const end = anchors.find((candidate) => candidate.text === '마지막 앞')!
    const backward = {
      sectionPath,
      anchorTextNodeId: end.textNodeId,
      anchorOffset: 2,
      focusTextNodeId: start.textNodeId,
      focusOffset: 1
    }
    const plan = planReplaceParagraphSelection(source, backward, '문단범위')
    const history = new HwpxEditHistory(source)
    history.setSelection(backward)
    history.commit({
      id: 'replace-paragraph-range',
      baseRevision: source.revision,
      commands: [plan.command],
      selectionBefore: backward,
      selectionAfter: plan.selectionAfter,
      inputType: 'insertText',
      timestamp: 1
    })

    expect(history.selection).toEqual(plan.selectionAfter)
    expect(history.undo()?.selection).toEqual(backward)
    expect(history.package.readEntry(sectionPath)).toEqual(original)
    expect(history.redo()?.selection).toEqual(plan.selectionAfter)
  })

  test('같은 일반 표 cell 안에서 문단 범위 치환과 inverse를 수행한다', async () => {
    const source = await sourceWithTableCellParagraphs()
    const original = source.readEntry(sectionPath)
    const anchors = listHwpxTextAnchors(source, sectionPath)
    const start = anchors.find((candidate) => candidate.text === '긴 설명')!
    const end = anchors.find((candidate) => candidate.text === '셀 셋째')!
    const selection = {
      sectionPath,
      anchorTextNodeId: start.textNodeId,
      anchorOffset: 2,
      focusTextNodeId: end.textNodeId,
      focusOffset: 2
    }
    const plan = planReplaceParagraphSelection(source, selection, '셀 범위')
    const result = applyReplaceParagraphFragmentCommand(source, plan.command)
    const xml = result.package.readEntry(sectionPath).toString('utf8')

    expect(xml).toContain(
      '<hp:run charPrIDRef="0"><hp:t>긴 셀 범위</hp:t></hp:run>' +
      '<hp:run charPrIDRef="0"><hp:t>셋째</hp:t></hp:run>'
    )
    expect(xml).not.toContain('<hp:p id="40"')
    expect(xml).not.toContain('<hp:p id="41"')
    expect(xml).toContain('<hp:t>공개 헤더</hp:t>')
    const restored = applyReplaceParagraphFragmentCommand(result.package, result.inverse)
    expect(restored.package.readEntry(sectionPath)).toEqual(original)
  })

  test('일반 표 cell 문단을 Enter로 나누고 경계에서 다시 병합한다', async () => {
    const source = await sourceWithTableCellParagraphs()
    const anchor = listHwpxTextAnchors(source, sectionPath).find(
      (candidate) => candidate.text === '셀 둘째'
    )!
    const split = planSplitParagraph(
      source,
      createEditorSelection(sectionPath, anchor.textNodeId, 2)
    )
    const splitResult = applyReplaceParagraphFragmentCommand(source, split.command)
    const splitTexts = listHwpxTextAnchors(splitResult.package, sectionPath)
    expect(splitTexts.map((candidate) => candidate.text)).toEqual(
      expect.arrayContaining(['셀 ', '둘째', '셀 셋째'])
    )
    const right = splitTexts.find((candidate) => candidate.text === '둘째')!
    const merge = planMergeParagraph(
      splitResult.package,
      createEditorSelection(sectionPath, right.textNodeId, 0),
      'previous'
    )
    const merged = applyReplaceParagraphFragmentCommand(splitResult.package, merge.command)
    expect(listHwpxTextAnchors(merged.package, sectionPath).map((candidate) => candidate.text))
      .toEqual(expect.arrayContaining(['셀 ', '둘째', '셀 셋째']))
    expect(merged.package.readEntry(sectionPath).toString('utf8')).toContain(
      '<hp:t>셀 </hp:t></hp:run><hp:run charPrIDRef="0"><hp:t>둘째</hp:t>'
    )
  })

  test('서로 다른 표 cell을 가로지르는 문단 구조 편집은 거부한다', async () => {
    const source = await sourceWithTableCellParagraphs()
    const anchors = listHwpxTextAnchors(source, sectionPath)
    const start = anchors.find((candidate) => candidate.text === '셀 둘째')!
    const otherCell = anchors.find((candidate) => candidate.text === '다음 제목')!
    expect(() => planReplaceParagraphSelection(source, {
      sectionPath,
      anchorTextNodeId: start.textNodeId,
      anchorOffset: 0,
      focusTextNodeId: otherCell.textNodeId,
      focusOffset: 1
    }, '차단')).toThrow('서로 다른 문단 구조나 표 cell')
  })
})

describe('표 셀 문단 Enter(2단계 A1~A3): 안쪽 표·병합·여러 run 셀', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-cell-paragraph-'))
  const fixture = createRoundTripHwpx(directory)
  const sectionPath = CELL_STRUCTURE_SECTION

  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  const anchorText = (source: HwpxSourcePackage, text: string) => {
    const found = listHwpxTextAnchors(source, sectionPath).find((candidate) => candidate.text === text)
    if (!found) throw new Error(`anchor가 없습니다: ${text}`)
    return found
  }

  test.each([
    ['깊이 2 안쪽 표 셀', '깊은 하나', 2],
    ['colSpan 병합 셀', '가로 병합', 2]
  ])('%s 문단을 나누고 합치며 셀 subList 밖 bytes는 그대로, undo는 원래 bytes다', async (_label, text, offset) => {
    const source = await openCellStructureSource(fixture)
    const original = source.readEntry(sectionPath)
    const anchor = anchorText(source, text)
    const selection = createEditorSelection(sectionPath, anchor.textNodeId, offset)
    const split = planSplitParagraph(source, selection)
    const { prefix, suffix } = cellSubListBounds(original.toString('utf8'), split.command.expectedFragment)
    const history = new HwpxEditHistory(source)
    history.setSelection(selection)
    history.commit({
      id: 'split', baseRevision: source.revision, commands: [split.command], selectionBefore: selection,
      selectionAfter: split.selectionAfter, inputType: 'insertParagraph', timestamp: 1
    })
    const edited = history.package.readEntry(sectionPath).toString('utf8')
    expect(edited.startsWith(prefix) && edited.endsWith(suffix)).toBe(true)
    // 새 문단 caret은 앞쪽 글자 칸 바로 뒤 ordinal이고, 새로 만든 문단에는 줄 배치 cache를 쓰지 않는다.
    expect(split.selectionAfter).toEqual(createEditorSelection(sectionPath, `${sectionPath}#hp:t:${anchor.ordinal + 1}`, 0))
    expect(split.command.replacementFragment).not.toContain('hp:linesegarray')
    expect(listHwpxTextAnchors(history.package, sectionPath)
      .find((candidate) => candidate.textNodeId === split.selectionAfter.focusTextNodeId)?.text).toBe(text.slice(offset))

    const merge = planMergeParagraph(history.package, split.selectionAfter, 'previous')
    history.commit({
      id: 'merge', baseRevision: history.package.revision, commands: [merge.command], selectionBefore: split.selectionAfter,
      selectionAfter: merge.selectionAfter, inputType: 'deleteContentBackward', timestamp: 2
    })
    const merged = history.package.readEntry(sectionPath).toString('utf8')
    expect(merged.startsWith(prefix) && merged.endsWith(suffix)).toBe(true)
    expect(history.undo()?.selection).toEqual(split.selectionAfter)
    expect(history.undo()?.selection).toEqual(selection)
    expect(history.package.readEntry(sectionPath)).toEqual(original)
  })

  test('여러 run 셀 문단을 caret run에서 나누고 앞뒤 run 서식을 지킨다', async () => {
    const source = await openCellStructureSource(fixture)
    const anchor = anchorText(source, '뒤')
    const split = planSplitParagraph(source, createEditorSelection(sectionPath, anchor.textNodeId, 1))
    expect(split.command.replacementFragment).toBe(
      '<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>앞</hp:t></hp:run><hp:run charPrIDRef="1"><hp:t>뒤</hp:t></hp:run></hp:p>' +
      '<hp:p paraPrIDRef="0"><hp:run charPrIDRef="1"><hp:t></hp:t></hp:run></hp:p>'
    )
    expect(split.selectionAfter.focusTextNodeId).toBe(`${sectionPath}#hp:t:${anchor.ordinal + 1}`)
    const result = applyReplaceParagraphFragmentCommand(source, split.command)
    expect(applyReplaceParagraphFragmentCommand(result.package, result.inverse).package.readEntry(sectionPath))
      .toEqual(source.readEntry(sectionPath))
  })

  test('수식이 든 셀 문단도 caret에서 나누고(수식은 앞 문단에 그대로), 이웃 일반 문단과 합친다(2단계 B)', async () => {
    const source = await openCellStructureSource(fixture)
    const equation = '<hp:equation id="90"><hp:script>x</hp:script></hp:equation>'
    const split = planSplitParagraph(source, createEditorSelection(sectionPath, anchorText(source, '식').textNodeId, 0))
    expect(split.command.replacementFragment).toBe(
      `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${equation}<hp:t></hp:t></hp:run></hp:p>` +
      '<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>식</hp:t></hp:run></hp:p>'
    )
    const splitResult = applyReplaceParagraphFragmentCommand(source, split.command)
    expect(applyReplaceParagraphFragmentCommand(splitResult.package, splitResult.inverse).package.readEntry(sectionPath))
      .toEqual(source.readEntry(sectionPath))

    const merge = planMergeParagraph(source, createEditorSelection(sectionPath, anchorText(source, '끝').textNodeId, 0), 'previous')
    expect(merge.command.replacementFragment).toBe(
      `<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0">${equation}<hp:t>식</hp:t></hp:run><hp:run charPrIDRef="0"><hp:t>끝</hp:t></hp:run></hp:p>`
    )
    const mergeResult = applyReplaceParagraphFragmentCommand(source, merge.command)
    expect(applyReplaceParagraphFragmentCommand(mergeResult.package, mergeResult.inverse).package.readEntry(sectionPath))
      .toEqual(source.readEntry(sectionPath))
  })
})

describe('개체가 든 문단의 Enter·경계 병합(2단계 B)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-object-paragraph-'))
  const fixture = createRoundTripHwpx(directory)
  const sectionPath = 'Contents/section0.xml'
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  const equation = (id: number) => `<hp:equation id="${id}" zOrder="0"><hp:sz width="3000" height="1200"/><hp:script>a over b</hp:script></hp:equation>`
  const picture = '<hp:pic id="77"><hp:sz width="1000" height="1000"/><hc:img binaryItemIDRef="image1"/></hp:pic>'
  const field = (inner: string) =>
    `<hp:ctrl><hp:fieldBegin id="5" type="HYPERLINK" name="" editable="1"/></hp:ctrl>${inner}<hp:ctrl><hp:fieldEnd beginIDRef="5"/></hp:ctrl>`
  const paragraphs: Record<string, string> = {
    between: `<hp:p id="60" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>가</hp:t>${equation(91)}<hp:t>나다</hp:t>${equation(92)}<hp:t>라</hp:t></hp:run><hp:linesegarray><hp:lineseg vertpos="0" vertsize="1000"/></hp:linesegarray></hp:p>`,
    picture: `<hp:p id="61" paraPrIDRef="0"><hp:run charPrIDRef="1"><hp:t>그림 앞</hp:t></hp:run><hp:run charPrIDRef="2">${picture}</hp:run><hp:run charPrIDRef="1"><hp:t>그림 뒤</hp:t></hp:run></hp:p>`,
    field: `<hp:p id="62" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>필드 앞</hp:t>${field('<hp:t>필드 안</hp:t>')}<hp:t>필드 뒤</hp:t></hp:run></hp:p>`,
    stayLeft: `<hp:p id="63" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>단 앞</hp:t><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="2" sameSz="1" sameGap="0"/></hp:ctrl><hp:t>단 뒤</hp:t></hp:run></hp:p>`,
    unknown: `<hp:p id="64" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>모름 앞</hp:t><hp:dutmal><hp:mainText>x</hp:mainText></hp:dutmal></hp:run></hp:p>`
  }

  async function open(): Promise<HwpxSourcePackage> {
    const source = await HwpxSourcePackage.open(fixture)
    const xml = source.readEntry(sectionPath).toString('utf8').replace('</hs:sec>', `${Object.values(paragraphs).join('')}</hs:sec>`)
    return source.withEntry(sectionPath, Buffer.from(xml, 'utf8'))
  }
  const anchorOf = (source: HwpxSourcePackage, text: string) => {
    const found = listHwpxTextAnchors(source, sectionPath).find((candidate) => candidate.text === text)
    if (!found) throw new Error(`anchor가 없습니다: ${text}`)
    return found
  }
  const roundTrip = (source: HwpxSourcePackage, command: Parameters<typeof applyReplaceParagraphFragmentCommand>[1]) => {
    const result = applyReplaceParagraphFragmentCommand(source, command)
    expect(applyReplaceParagraphFragmentCommand(result.package, result.inverse).package.readEntry(sectionPath))
      .toEqual(source.readEntry(sectionPath))
    return result
  }

  test('두 수식 사이 글자에서 나누면 앞 수식은 앞 문단, 뒤 수식은 뒤 문단에 원문 그대로 가고 caret은 다음 글자 칸이다', async () => {
    const source = await open()
    const anchor = anchorOf(source, '나다')
    const plan = planSplitParagraph(source, createEditorSelection(sectionPath, anchor.textNodeId, 1))
    expect(plan.command.expectedFragment).toBe(paragraphs.between)
    expect(plan.command.replacementFragment).toBe(
      `<hp:p id="60" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>가</hp:t>${equation(91)}<hp:t>나</hp:t></hp:run></hp:p>` +
      `<hp:p id="${/id="(\d+)"/.exec(plan.command.replacementFragment.split('</hp:p>')[1])![1]}" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>다</hp:t>${equation(92)}<hp:t>라</hp:t></hp:run></hp:p>`
    )
    expect(plan.selectionAfter.focusTextNodeId).toBe(`${sectionPath}#hp:t:${anchor.ordinal + 1}`)
    const result = roundTrip(source, plan.command)
    expect(listHwpxTextAnchors(result.package, sectionPath).find((candidate) => candidate.textNodeId === plan.selectionAfter.focusTextNodeId)?.text).toBe('다')
  })

  test('수식 바로 앞(글자 끝)과 바로 뒤(글자 처음)에서 나누면 수식은 각각 뒤·앞 문단으로 간다', async () => {
    const source = await open()
    const before = planSplitParagraph(source, createEditorSelection(sectionPath, anchorOf(source, '가').textNodeId, 1))
    const [left] = before.command.replacementFragment.split('</hp:p>')
    expect(left).not.toContain('hp:equation')
    expect(before.command.replacementFragment.split('<hp:equation id="91"')).toHaveLength(2)
    roundTrip(source, before.command)
    const after = planSplitParagraph(source, createEditorSelection(sectionPath, anchorOf(source, '나다').textNodeId, 0))
    expect(after.command.replacementFragment.split('</hp:p>')[0]).toContain(`${equation(91)}<hp:t></hp:t>`)
    roundTrip(source, after.command)
  })

  test('그림 run은 통째로 뒤 문단으로 옮기고 run 서식을 지킨다', async () => {
    const source = await open()
    const plan = planSplitParagraph(source, createEditorSelection(sectionPath, anchorOf(source, '그림 앞').textNodeId, 2))
    expect(plan.command.replacementFragment).toContain(`<hp:run charPrIDRef="1"><hp:t> 앞</hp:t></hp:run><hp:run charPrIDRef="2">${picture}</hp:run><hp:run charPrIDRef="1"><hp:t>그림 뒤</hp:t></hp:run></hp:p>`)
    roundTrip(source, plan.command)
  })

  test('필드 안 caret, 구역·쪽 정의 앞 caret, 알 수 없는 개체 문단은 거부하고 필드 밖·정의 뒤 caret은 받는다', async () => {
    const source = await open()
    const split = (text: string, offset = 1) => () => planSplitParagraph(source, createEditorSelection(sectionPath, anchorOf(source, text).textNodeId, offset))
    expect(split('필드 안')).toThrow('필드 안에서는')
    expect(split('필드 앞')).not.toThrow()
    expect(split('필드 뒤')).not.toThrow()
    expect(split('단 앞')).toThrow('구역·쪽 설정 앞에서는')
    expect(split('단 뒤')).not.toThrow()
    expect(split('모름 앞')).toThrow('복합 run')
  })

  test('경계 병합은 개체 문단이 글자로 시작·끝나는 쪽에서만 받고, 구역·쪽 정의가 든 문단은 뒤 문단이 될 수 없다', async () => {
    const source = await open()
    const merge = (text: string, offset: number, direction: 'previous' | 'next') =>
      () => planMergeParagraph(source, createEditorSelection(sectionPath, anchorOf(source, text).textNodeId, offset), direction)
    // '가'는 앞에 개체가 없는 첫 글자, '라'는 뒤에 개체가 없는 마지막 글자다.
    expect(merge('나다', 0, 'previous')).toThrow('이전 문단 병합은 문단 맨 앞에서만')
    expect(merge('나다', 2, 'next')).toThrow('다음 문단 병합은 문단 맨 끝에서만')
    // 그림 문단(뒤) ← 수식 문단(앞): 그림은 표가 아니므로 받는다.
    const plan = planMergeParagraph(source, createEditorSelection(sectionPath, anchorOf(source, '라').textNodeId, 1), 'next')
    expect(plan.command.replacementFragment).toBe(
      `<hp:p id="60" paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t>가</hp:t>${equation(91)}<hp:t>나다</hp:t>${equation(92)}<hp:t>라</hp:t></hp:run>` +
      `<hp:run charPrIDRef="1"><hp:t>그림 앞</hp:t></hp:run><hp:run charPrIDRef="2">${picture}</hp:run><hp:run charPrIDRef="1"><hp:t>그림 뒤</hp:t></hp:run></hp:p>`
    )
    roundTrip(source, plan.command)
    // 단 정의가 든 문단은 앞 문단과 합치지 않는다(정의가 다른 문단으로 옮겨 간다).
    expect(merge('단 앞', 0, 'previous')).toThrow()
  })
})
