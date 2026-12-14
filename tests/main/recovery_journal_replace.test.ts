import { mkdtempSync, rmSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { HwpxEditHistory } from '../../src/core/editing/history'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { EditingEngine } from '../../src/main/editing_engine'
import {
  createRecoveryJournalHeader,
  decodeRecoveryJournal,
  encodeRecoveryRecord,
  RECOVERY_JOURNAL_VERSION
} from '../../src/main/recovery_journal'
import { createSublistEditHwpx } from '../fixtures/public/create_synthetic_hwpx'

// 찾아 바꾸기(바꾸기 하나·모두 바꾸기)를 편집 엔진으로 한 뒤 복구 기록을 bytes로 되읽어 새 엔진에서 replay한다. 모두 바꾸기는 여러
// `replace-text` command transaction 하나라 기록 형식(version 6)을 바꾸지 않고, 이전 형식(version 1) header로 읽어도 replay된다.

const sectionPath = 'Contents/section0.xml'

function historyOf(engine: EditingEngine): HwpxEditHistory {
  return (engine as unknown as { history: HwpxEditHistory }).history
}

describe('찾아 바꾸기 편집 엔진과 복구 기록', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-recovery-replace-'))
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  test('찾기 → 바꾸기 하나 → 모두 바꾸기 → 실행 취소 한 번 → 다시 실행, 기록 replay', async () => {
    const source = createSublistEditHwpx(directory)
    const original = await HwpxSourcePackage.open(source)
    const { engine } = await EditingEngine.open(source)
    const sectionBytes = () => historyOf(engine).package.readEntry(sectionPath)
    let timestamp = 1
    const base = () => ({ sessionId: 'replace', transactionId: `t${timestamp}`, timestamp: (timestamp += 2_000) })

    const found = await engine.findText({ sessionId: 'replace', query: '상자' })
    expect(found.found).toBe(found.replaceable + found.skipped)
    expect(found.reasons).toEqual({ READ_ONLY: 2 })
    expect(found.matches).toHaveLength(found.replaceable)

    const one = await engine.replaceText({ ...base(), query: '상자', replacement: '박스', mode: 'one', target: found.matches[0] })
    expect(one.replace).toEqual({ found: 1, replaced: 1, skipped: 0, reasons: {} })
    expect(one.selection).toMatchObject({ anchorTextNodeId: found.matches[0].textNodeId, anchorOffset: found.matches[0].from + 2 })
    const afterOne = sectionBytes()

    const all = await engine.replaceText({ ...base(), query: '상자', replacement: '박스', mode: 'all' })
    expect(all.replace.replaced).toBe(found.replaceable - 1)
    expect(all.replace.found).toBe(all.replace.replaced + all.replace.skipped)
    expect(all.replace.reasons).toEqual({ READ_ONLY: 2 })
    const afterAll = sectionBytes()
    expect((await engine.findText({ sessionId: 'replace', query: '상자' })).replaceable).toBe(0)
    await expect(engine.replaceText({ ...base(), query: '상자', replacement: '박스', mode: 'all' })).rejects.toThrow('바꿈 0 · 건너뜀 2')

    await engine.undo()
    expect(sectionBytes().equals(afterOne)).toBe(true)
    await engine.redo()
    expect(sectionBytes().equals(afterAll)).toBe(true)

    const entries = engine.takeJournal()
    const commits = entries.flatMap((entry) => entry.type === 'commit' ? [entry.transaction] : [])
    expect(commits.map((transaction) => [transaction.inputType, transaction.commands.length]))
      .toEqual([['insertReplacementText', 1], ['replaceAll', found.replaceable - 1]])
    const header = createRecoveryJournalHeader(source, { size: 1, mtimeMs: 1, sha256: 'a'.repeat(64) }, 'test')
    expect(header.version).toBe(RECOVERY_JOURNAL_VERSION)
    expect(RECOVERY_JOURNAL_VERSION).toBe(10)
    for (const version of [RECOVERY_JOURNAL_VERSION, 1]) {
      const decoded = decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header, version }), ...entries.map(encodeRecoveryRecord)]))
      const replayed = (await EditingEngine.open(source)).engine
      await replayed.replay(decoded.entries, decoded.header.version)
      expect(historyOf(replayed).package.readEntry(sectionPath).equals(afterAll)).toBe(true)
      while (replayed.status().canUndo) await replayed.undo()
      expect(historyOf(replayed).package.readEntry(sectionPath).equals(original.readEntry(sectionPath))).toBe(true)
    }
  })

  test('바꾸기 하나는 찾은 곳이 바뀌었으면 충돌로 거부한다', async () => {
    const source = createSublistEditHwpx(directory, 'replace-conflict.hwpx')
    const { engine } = await EditingEngine.open(source)
    const found = await engine.findText({ sessionId: 'replace', query: '상자' })
    await expect(engine.replaceText({
      sessionId: 'replace', transactionId: 'x', timestamp: 1, query: '상자', replacement: '박스', mode: 'one',
      target: { ...found.matches[0], from: found.matches[0].from + 1 }
    })).rejects.toThrow('맞지 않습니다')
    expect(engine.status().revision).toBe(0)
  })
})
