import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { HwpxEditHistory } from '../../src/core/editing/history'
import { assertReplayableTransaction } from '../../src/core/editing/replay_guard'
import { createEditorSelection } from '../../src/core/editing/selection'
import { listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { EditingEngine } from '../../src/main/editing_engine'
import {
  createRecoveryJournalHeader,
  decodeRecoveryJournal,
  encodeRecoveryRecord,
  RECOVERY_JOURNAL_VERSION
} from '../../src/main/recovery_journal'
import { CELL_STRUCTURE_SECTION, createCellStructureHwpx } from '../editing/cell_structure_fixture'

// 2단계 A1~A3: 안쪽 표(깊이 2)·병합·여러 run 셀 문단의 Enter·경계 병합을 편집 엔진으로 한 뒤 복구 기록(version 7)을 bytes로
// 되읽어 새 엔진에서 replay하면 live 편집과 같은 bytes·revision이고, 실행 취소를 끝까지 하면 원본 bytes로 돌아오는지 본다.

const sectionPath = CELL_STRUCTURE_SECTION

function historyOf(engine: EditingEngine): HwpxEditHistory {
  return (engine as unknown as { history: HwpxEditHistory }).history
}

describe('표 셀 문단 구조 편집의 복구 기록', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-recovery-cell-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('안쪽 표·병합·여러 run 셀 Enter와 병합을 version 7 기록으로 replay하면 같은 문서이고 실행 취소로 원본에 돌아온다', async () => {
    const source = createCellStructureHwpx(directory)
    const original = await HwpxSourcePackage.open(source)
    const { engine } = await EditingEngine.open(source)
    const current = () => historyOf(engine).package
    const anchor = (text: string) => {
      const found = listHwpxTextAnchors(current(), sectionPath).find((candidate) => candidate.text === text)
      if (!found) throw new Error(`anchor 없음: ${text}`)
      return found
    }
    let timestamp = 1
    const base = () => ({ sessionId: 'cell', transactionId: `c${timestamp}`, timestamp: (timestamp += 2_000) })
    const caret = (text: string, offset: number) => createEditorSelection(sectionPath, anchor(text).textNodeId, offset)

    await engine.splitParagraph({ ...base(), selectionBefore: caret('깊은 하나', 2) })
    await engine.splitParagraph({ ...base(), selectionBefore: caret('가로 병합', 2) })
    await engine.splitParagraph({ ...base(), selectionBefore: caret('뒤', 0) })
    await engine.mergeParagraph({ ...base(), selectionBefore: caret('깊은 둘', 0), direction: 'previous', inputType: 'deleteContentBackward' })

    const entries = engine.takeJournal()
    const commits = entries.flatMap((entry) => entry.type === 'commit' ? [entry.transaction] : [])
    expect(commits.map((transaction) => transaction.commands.map((command) => command.type))).toEqual([
      ['replace-paragraph-fragment'], ['replace-paragraph-fragment'], ['replace-paragraph-fragment'], ['replace-paragraph-fragment']
    ])
    const header = createRecoveryJournalHeader(source, { size: 1, mtimeMs: 1, sha256: 'a'.repeat(64) }, 'test')
    const decoded = decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(header), ...entries.map(encodeRecoveryRecord)]))
    expect(decoded.header.version).toBe(RECOVERY_JOURNAL_VERSION)
    expect(RECOVERY_JOURNAL_VERSION).toBe(7)
    // replay 검사는 셀 종류를 따로 보지 않는다(fragment 모양이 본문·일반 셀과 같다).
    for (const transaction of commits) expect(() => assertReplayableTransaction(transaction)).not.toThrow()

    const replayed = (await EditingEngine.open(source)).engine
    await replayed.replay(decoded.entries)
    expect(replayed.status()).toMatchObject({ revision: engine.status().revision, isDirty: true })
    expect(historyOf(replayed).package.readEntry(sectionPath).equals(current().readEntry(sectionPath))).toBe(true)
    while (replayed.status().canUndo) await replayed.undo()
    expect(historyOf(replayed).package.readEntry(sectionPath).equals(original.readEntry(sectionPath))).toBe(true)
  })
})
