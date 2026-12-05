import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  editableTextNodeIds,
  findHwpxTextMatches,
  formatReplaceSummary,
  planReplaceAll,
  planReplaceOne
} from '../../src/core/editing/find_replace'
import { HwpxEditHistory } from '../../src/core/editing/history'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { EditTransaction, MAX_TRANSACTION_COMMANDS } from '../../src/core/editing/transaction'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { decodeViewerDocument } from '../../src/core/parser/viewer_decoder'
import { createRoundTripHwpx, createSublistEditHwpx } from '../fixtures/public/create_synthetic_hwpx'

const sectionPath = 'Contents/section0.xml'
const EMPTY_PARAGRAPH = '<hp:p paraPrIDRef="0"><hp:run charPrIDRef="0"><hp:t></hp:t></hp:run></hp:p>'

function transactionOf(source: HwpxSourcePackage, plan: ReturnType<typeof planReplaceAll>, id = 'replace-all'): EditTransaction {
  return {
    id,
    baseRevision: source.revision,
    commands: plan.commands,
    selectionBefore: plan.selectionBefore,
    selectionAfter: plan.selectionAfter,
    inputType: 'insertReplacementText',
    timestamp: 1
  }
}

describe('찾아 바꾸기 코어', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-find-replace-'))
  const roundTrip = createRoundTripHwpx(directory)
  const sublist = createSublistEditHwpx(directory)

  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  async function sourceWith(paragraphs: string): Promise<HwpxSourcePackage> {
    const source = await HwpxSourcePackage.open(roundTrip)
    const xml = source.readEntry(sectionPath).toString('utf8')
    expect(xml).toContain(EMPTY_PARAGRAPH)
    return source.withEntry(sectionPath, Buffer.from(xml.replace(EMPTY_PARAGRAPH, paragraphs)))
  }

  const paragraph = (runs: string) => `<hp:p paraPrIDRef="0">${runs}</hp:p>`
  const run = (text: string) => `<hp:run charPrIDRef="0"><hp:t>${text}</hp:t></hp:run>`

  async function editable(source: HwpxSourcePackage): Promise<Set<string>> {
    return editableTextNodeIds(await decodeViewerDocument(source))
  }

  test('한 run 안의 여러 곳을 한 transaction으로 바꾸고 실행 취소하면 원래 bytes로 돌아간다', async () => {
    // tab(attribute 포함)·entity가 찾은 곳 사이에 있어도 그 원문은 그대로여야 한다.
    const source = await sourceWith(
      paragraph(`<hp:run charPrIDRef="0"><hp:t>사과 &amp; 사과<hp:tab width="400" leader="0" type="1"/>배 사과</hp:t></hp:run>`) +
      paragraph(run('둘째 사과'))
    )
    const ids = await editable(source)
    const plan = planReplaceAll(source, ids, '사과', '포도나무')
    expect(plan.summary).toEqual({ found: 4, replaced: 4, skipped: 0, reasons: {} })
    expect(plan.commands).toHaveLength(4)
    // 같은 hp:t 안에서는 뒤에서부터.
    expect(plan.commands.slice(0, 3).map((command) => (command as { from: number }).from)).toEqual([10, 5, 0])

    const history = new HwpxEditHistory(source)
    const original = source.readEntry(sectionPath)
    history.commitSynchronized(transactionOf(source, plan))
    const replaced = history.package.readEntry(sectionPath).toString('utf8')
    expect(replaced).toContain('<hp:t>포도나무 &amp; 포도나무<hp:tab width="400" leader="0" type="1"/>배 포도나무</hp:t>')
    expect(replaced).toContain('<hp:t>둘째 포도나무</hp:t>')
    expect(history.stats().undoEntries).toBe(1)

    history.undo()
    expect(history.package.readEntry(sectionPath).equals(original)).toBe(true)
    expect(history.selection).toEqual(plan.selectionBefore)
    history.redo()
    expect(history.package.readEntry(sectionPath).toString('utf8')).toBe(replaced)
    // 복구 기록 replay 검사를 그대로 통과하는 모양이다(여러 replace-text command).
    expect(() => assertReplayableTransaction(transactionOf(source, plan), source)).not.toThrow()
  })

  test('여러 run에 걸친 곳과 편집할 수 없는 곳은 사유와 함께 건너뛰고 찾은 수 = 바꾼 수 + 건너뛴 수', async () => {
    const source = await sourceWith(
      paragraph(run('사과') + run('나무 사') + run('과일')) +
      paragraph(run('과일 사과')) +
      paragraph(`<hp:run charPrIDRef="0"><hp:t>개체 사과</hp:t><hp:ctrl><hp:colPr id="" type="NEWSPAPER" layout="LEFT" colCount="1" sameSz="1" sameGap="0"/></hp:ctrl></hp:run>`)
    )
    const ids = await editable(source)
    const anchors = listHwpxTextAnchors(source, sectionPath)
    const objectAnchor = anchors.find((anchor) => anchor.text === '개체 사과')!
    // 실제 문서에서 입력 칸이 없는 글자를 흉내 낸다(편집 가능 id에서 뺀다).
    const readOnly = new Set([...ids].filter((id) => id !== objectAnchor.textNodeId))
    const matches = findHwpxTextMatches(source, readOnly, '사과')
    expect(matches.map((match) => match.skip ?? 'ok')).toEqual(['ok', 'MULTI_RUN', 'ok', 'PARAGRAPH_HAS_OBJECT'])

    const plan = planReplaceAll(source, readOnly, '사과', '배')
    const { found, replaced, skipped, reasons } = plan.summary
    expect(found).toBe(replaced + skipped)
    expect(plan.summary).toEqual({ found: 4, replaced: 2, skipped: 2, reasons: { MULTI_RUN: 1, PARAGRAPH_HAS_OBJECT: 1 } })
    expect(formatReplaceSummary(plan.summary)).toBe('바꿈 2 · 건너뜀 2(여러 글자 묶음에 걸침 1, 개체가 든 문단 1)')
  })

  test('표가 든 글상자 안 글은 실제 편집 판정으로 건너뛴다', async () => {
    const source = await HwpxSourcePackage.open(sublist)
    const ids = await editable(source)
    const plan = planReplaceAll(source, ids, '상자', '박스')
    // '표 옆 상자 글'·'상자 안 표'는 입력 칸이 없는 글상자(표가 든) 안이다.
    expect(plan.summary.reasons).toEqual({ READ_ONLY: 2 })
    expect(plan.summary.found).toBe(plan.summary.replaced + plan.summary.skipped)
    expect(plan.summary.replaced).toBeGreaterThanOrEqual(5)
    const history = new HwpxEditHistory(source)
    const original = source.toBuffer()
    history.commitSynchronized(transactionOf(source, plan))
    history.undo()
    expect(history.package.toBuffer().equals(original)).toBe(true)
  })

  test('바꾸기 하나는 지금 바꿀 수 있는 곳만 받는다', async () => {
    const source = await sourceWith(paragraph(run('사과') + run('나무 사과')))
    const ids = await editable(source)
    const matches = findHwpxTextMatches(source, ids, '사과')
    const target = matches[1]
    const plan = planReplaceOne(source, ids, '사과', '감', target)
    expect(plan.commands).toEqual([{ type: 'replace-text', sectionPath, textNodeId: target.textNodeId, from: 3, to: 5, insert: '감' }])
    expect(plan.selectionAfter).toMatchObject({ anchorTextNodeId: target.textNodeId, anchorOffset: 4, focusOffset: 4 })
    expect(() => planReplaceOne(source, ids, '사과', '감', { ...target, from: 1 })).toThrow('맞지 않습니다')
    expect(() => planReplaceOne(source, new Set(), '사과', '감', target)).toThrow('바꿀 수 없습니다')
    expect(() => planReplaceAll(source, ids, '', '감')).toThrow('찾을 내용')
    expect(() => planReplaceAll(source, ids, '사과', '사과')).toThrow('같습니다')
  })

  test('transaction 제한을 넘는 곳은 한 번에 바꿀 수 있는 수 초과로 건너뛴다', async () => {
    const count = MAX_TRANSACTION_COMMANDS + 3
    const source = await sourceWith(paragraph(run('가'.repeat(count))))
    const plan = planReplaceAll(source, await editable(source), '가', '나')
    expect(plan.commands).toHaveLength(MAX_TRANSACTION_COMMANDS)
    expect(plan.summary).toEqual({ found: count, replaced: MAX_TRANSACTION_COMMANDS, skipped: 3, reasons: { TRANSACTION_LIMIT: 3 } })
  })

  test('찾은 곳이 없으면 command 없는 계획을 돌려준다', async () => {
    const source = await sourceWith(paragraph(run('사과')))
    const plan = planReplaceAll(source, await editable(source), '없는말', '바꿈')
    expect(plan.commands).toEqual([])
    expect(plan.summary).toEqual({ found: 0, replaced: 0, skipped: 0, reasons: {} })
  })
})
