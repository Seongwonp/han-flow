import { randomUUID } from 'crypto'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import type { EditingCommitRequest } from '../../src/core/editing/editing_contract'
import { listHwpxTextAnchors, type HwpxTextAnchor } from '../../src/core/editing/text_patch'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { DocumentImporter } from '../../src/main/document_importer'
import { EditingSessionManager, RecoverySourceChangedError } from '../../src/main/editing_session'
import { CONVERTED_HWPX_FILE, HwpConversionSessions } from '../../src/main/hwp_conversion_session'
import {
  createRecoveryJournalHeader,
  encodeRecoveryRecord,
  isOwnConvertedSource,
  pruneRecoveryJournals,
  RECOVERY_JOURNAL_FILE,
  recoveryDocumentPath,
  scanRecoveryJournals,
  verifyConversionOriginal
} from '../../src/main/recovery_journal'
import { createRoundTripHwpx } from '../fixtures/public/create_synthetic_hwpx'
import { writeDecoderWorkerShim } from './decoder_worker_shim'
import { writeEditingWorkerShim } from './ts_worker_shim'
import { withoutZipTimestamps } from './zip_timestamps'

const SENDER = 4

/*
 * .hwp 변환 session 복구(stage 1 W4). 기록은 복구 폴더의 변환본(converted.hwpx) bytes에 묶이고, 복구는 그 변환본을 다시 열어
 * replay한다(다시 변환하지 않는다). 원본 .hwp가 바뀌었거나 없어도 복구하고, 변환본이 바뀌었거나 없으면 거절한다.
 */
describe('.hwp 변환 session 복구', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-hwp-recovery-'))
  const publicHwp = join(__dirname, '../fixtures/public/synthetic-layout.hwp')
  const convertedBytes = readFileSync(createRoundTripHwpx(directory, 'converted-source.hwpx'))
  const importer = new DocumentImporter(writeDecoderWorkerShim(directory))
  const workerPath = writeEditingWorkerShim(directory)
  const managers: EditingSessionManager[] = []
  let counter = 0

  afterAll(async () => {
    importer.cancel(SENDER)
    await Promise.all(managers.map((manager) => manager.dispose()))
    rmSync(directory, { recursive: true, force: true })
  })

  const measurement = {
    rhwpVersion: '0.9.1',
    sourceBytes: 0,
    outputBytes: 0,
    exportMs: 12,
    exportOk: true,
    reloadOk: true,
    pagesBefore: 2,
    pagesAfter: 2,
    characters: {
      before: 10,
      after: 10,
      missing: 0,
      extra: 0,
      pages: [{ before: 6, after: 6, missing: 0, extra: 0 }, { before: 4, after: 4, missing: 0, extra: 0 }]
    },
    contentLoss: {
      readable: true,
      schemaVersion: 1,
      count: 0,
      byCode: { binaryContentEmptied: 0, controlOmitted: 0, metadataReduced: 0 },
      unknownEntries: 0
    },
    hanflow: null
  }

  const newManager = (recoveryDirectory: string): EditingSessionManager => {
    const manager = new EditingSessionManager(undefined, {
      workerPath,
      recovery: { directory: recoveryDirectory, appVersion: 'test', flushIntervalMs: 0 }
    })
    managers.push(manager)
    return manager
  }

  const firstAnchor = async (path: string): Promise<HwpxTextAnchor> =>
    listHwpxTextAnchors(await HwpxSourcePackage.open(path), 'Contents/section0.xml').find((anchor) => anchor.text.length > 0)!

  const typing = (sessionId: string, anchor: HwpxTextAnchor, id: string, offset: number, insert: string): EditingCommitRequest => {
    const caret = (at: number) => ({
      sectionPath: anchor.sectionPath,
      anchorTextNodeId: anchor.textNodeId,
      anchorOffset: at,
      focusTextNodeId: anchor.textNodeId,
      focusOffset: at
    })
    return {
      sessionId,
      transactionId: id,
      sectionPath: anchor.sectionPath,
      textNodeId: anchor.textNodeId,
      from: offset,
      to: offset,
      insert,
      selectionBefore: caret(offset),
      selectionAfter: caret(offset + insert.length),
      inputType: 'insertText',
      timestamp: offset + 1
    }
  }

  /** 원본 .hwp 사본으로 변환 session을 열고 `edits`만큼 입력한다. `crash`면 기록을 지우지 않고 앱이 끝난 것처럼 멈춘다. */
  async function convertedSession(options: { edits?: string[]; crash?: boolean } = {}) {
    counter += 1
    const root = join(directory, `case-${counter}`)
    const documents = join(root, 'documents')
    const recoveryDirectory = join(root, 'recovery')
    mkdirSync(documents, { recursive: true })
    const original = join(documents, '시험 문서.hwp')
    copyFileSync(publicHwp, original)
    const manager = newManager(recoveryDirectory)
    const conversions = new HwpConversionSessions({
      directory: recoveryDirectory,
      startConverted: (senderId, convertedPath, sessionId, origin) =>
        manager.startConverted(senderId, convertedPath, sessionId, origin),
      authorize: async () => undefined,
      currentDocumentPath: () => original,
      openWithHanflow: (senderId, filePath) => importer.decodeForCheck(senderId, filePath)
    })
    const { token } = await conversions.prepare(SENDER, original)
    const started = await conversions.startConverted(SENDER, { token, hwpx: convertedBytes, measurement })
    if (started.outcome !== 'started') throw new Error('변환 session을 열지 못했습니다.')
    const sessionId = started.sessionId
    const convertedPath = join(recoveryDirectory, sessionId, CONVERTED_HWPX_FILE)
    const anchor = await firstAnchor(convertedPath)
    let offset = 0
    for (const [index, insert] of (options.edits ?? []).entries()) {
      await manager.commit(SENDER, typing(sessionId, anchor, `edit-${index}`, offset, insert))
      offset += insert.length
    }
    await manager.flushJournal(SENDER)
    if (options.crash) await manager.dispose()
    return { root, original, recoveryDirectory, manager, conversions, sessionId, convertedPath, anchor }
  }

  /** 같은 HWPX를 보통 편집 session으로 열어 같은 입력을 하고 저장한 bytes(복구 결과와 비교할 기대값). */
  async function expectedSavedBytes(root: string, edits: string[]): Promise<Buffer> {
    const source = join(root, 'reference.hwpx')
    writeFileSync(source, convertedBytes)
    const manager = newManager(join(root, 'reference-recovery'))
    const started = await manager.start(SENDER + 100, source)
    const anchor = await firstAnchor(source)
    let offset = 0
    for (const [index, insert] of edits.entries()) {
      await manager.commit(SENDER + 100, typing(started.sessionId, anchor, `edit-${index}`, offset, insert))
      offset += insert.length
    }
    const destination = join(root, 'reference-saved.hwpx')
    await manager.saveAs(SENDER + 100, started.sessionId, destination)
    await manager.stop(SENDER + 100)
    return readFileSync(destination)
  }

  test('편집 뒤 앱이 끝나면 변환본으로 다시 열어 replay하고, 저장 결과는 같은 편집을 한 보통 session과 같다', async () => {
    const edits = ['가', '나다']
    const { root, original, recoveryDirectory, sessionId, convertedPath } = await convertedSession({ edits, crash: true })
    const originalBytes = readFileSync(original)
    expect(readdirSync(join(recoveryDirectory, sessionId)).sort()).toEqual([CONVERTED_HWPX_FILE, RECOVERY_JOURNAL_FILE])

    // 남은 기록은 원본 .hwp 문서로 찾는다(변환본은 사용자가 여는 문서가 아니다).
    const scan = await scanRecoveryJournals(recoveryDirectory)
    expect(scan.candidates.map((candidate) => candidate.sessionId)).toEqual([sessionId])
    expect(recoveryDocumentPath(scan.candidates[0].header)).toBe(original)
    expect(isOwnConvertedSource(recoveryDirectory, sessionId, scan.candidates[0].header)).toBe(true)

    const manager = newManager(recoveryDirectory)
    const recovered = await manager.recover(SENDER, sessionId)
    expect(recovered).toMatchObject({
      recoveredEdits: 2,
      isDirty: true,
      conversion: { originalPath: original, originalState: 'match' }
    })
    // 되살린 session은 같은 폴더의 변환본·기록을 이어 쓴다(변환본을 지우거나 옮기지 않는다).
    expect(readdirSync(recoveryDirectory)).toEqual([sessionId])
    expect(readFileSync(convertedPath).equals(convertedBytes)).toBe(true)
    expect(manager.activeJournalIds().has(sessionId)).toBe(true)
    expect(manager.currentOrigin(SENDER)).toMatchObject({ originalPath: original })
    expect((await scanRecoveryJournals(recoveryDirectory, manager.activeJournalIds())).candidates).toEqual([])

    // 이어서 편집하고 다시 앱이 끝나도 같은 폴더에서 다시 복구할 수 있다.
    const anchor = await firstAnchor(convertedPath)
    await manager.commit(SENDER, typing(recovered.sessionId, anchor, 'after-recover', 3, '라'))
    await manager.flushJournal(SENDER)
    await manager.dispose()
    const again = newManager(recoveryDirectory)
    const second = await again.recover(SENDER, sessionId)
    expect(second.recoveredEdits).toBe(3)

    const destination = join(root, 'recovered.hwpx')
    await again.saveAs(SENDER, second.sessionId, destination)
    // Save As는 ZIP에 쓰는 시각(2초 단위)을 기록한다. 두 저장 사이에 2초 경계를 넘을 수 있으니 그 필드만 빼고 byte 단위로 비교한다.
    const expected = await expectedSavedBytes(root, [...edits, '라'])
    expect(withoutZipTimestamps(readFileSync(destination)).equals(withoutZipTimestamps(expected))).toBe(true)
    expect(readFileSync(original).equals(originalBytes)).toBe(true)

    // 정상 종료하면 변환본과 폴더를 지운다.
    await again.stop(SENDER)
    expect(readdirSync(recoveryDirectory)).toEqual([])
  }, 60_000)

  test('원본 .hwp가 바뀌었거나 없어도 변환본으로 복구하고 그 상태를 알린다', async () => {
    const { original, recoveryDirectory, sessionId } = await convertedSession({ edits: ['가'], crash: true })
    const changed = readFileSync(original)
    changed[changed.length - 1] ^= 0xff
    writeFileSync(original, changed)
    const scan = await scanRecoveryJournals(recoveryDirectory)
    expect(await verifyConversionOriginal(scan.candidates[0].header.conversion!)).toBe('changed')
    const manager = newManager(recoveryDirectory)
    await expect(manager.recover(SENDER, sessionId)).resolves.toMatchObject({
      recoveredEdits: 1,
      conversion: { originalPath: original, originalState: 'changed' }
    })
    await manager.dispose()

    rmSync(original)
    const later = newManager(recoveryDirectory)
    await expect(later.recover(SENDER, sessionId)).resolves.toMatchObject({
      recoveredEdits: 1,
      conversion: { originalState: 'missing' }
    })
  }, 60_000)

  test('변환본이 바뀌었으면 복구하지 않고 기록·변환본을 그대로 둔다', async () => {
    const { recoveryDirectory, sessionId, convertedPath } = await convertedSession({ edits: ['가'], crash: true })
    const tampered = Buffer.from(convertedBytes)
    tampered[tampered.length - 1] ^= 0xff
    writeFileSync(convertedPath, tampered)
    const manager = newManager(recoveryDirectory)
    const failure = await manager.recover(SENDER, sessionId).then(() => undefined, (reason: unknown) => reason)
    expect(failure).toBeInstanceOf(RecoverySourceChangedError)
    expect(failure).toMatchObject({ code: 'EDITING_RECOVERY_FAILED', state: 'changed', converted: true, sourceChanged: true })
    expect(manager.currentSessionId(SENDER)).toBeUndefined()
    expect(readdirSync(join(recoveryDirectory, sessionId)).sort()).toEqual([CONVERTED_HWPX_FILE, RECOVERY_JOURNAL_FILE])
  }, 60_000)

  test('크기·수정 시각을 맞춰 바꾼 변환본도 SHA-256으로 거절한다', async () => {
    const { recoveryDirectory, sessionId, convertedPath } = await convertedSession({ edits: ['가'], crash: true })
    const [candidate] = (await scanRecoveryJournals(recoveryDirectory)).candidates
    const tampered = Buffer.from(convertedBytes)
    tampered[tampered.length - 1] ^= 0xff
    writeFileSync(convertedPath, tampered)
    const mtime = candidate.header.sourceMtimeMs / 1000
    utimesSync(convertedPath, mtime, mtime)
    const manager = newManager(recoveryDirectory)
    await expect(manager.recover(SENDER, sessionId)).rejects.toMatchObject({
      code: 'EDITING_RECOVERY_FAILED',
      state: 'changed',
      converted: true
    })
  }, 60_000)

  test('변환본이 없으면 복구하지 않는다(다시 변환하지 않는다)', async () => {
    const { recoveryDirectory, sessionId, convertedPath } = await convertedSession({ edits: ['가'], crash: true })
    rmSync(convertedPath)
    const manager = newManager(recoveryDirectory)
    await expect(manager.recover(SENDER, sessionId)).rejects.toMatchObject({
      code: 'EDITING_RECOVERY_FAILED',
      state: 'missing',
      converted: true
    })
    expect(readdirSync(join(recoveryDirectory, sessionId))).toEqual([RECOVERY_JOURNAL_FILE])
  }, 60_000)

  test('다른 폴더의 파일을 가리키는 변환 기록은 열지 않고 격리한다', async () => {
    const { root, original, recoveryDirectory } = await convertedSession()
    const elsewhere = join(root, 'elsewhere.hwpx')
    writeFileSync(elsewhere, convertedBytes)
    const journalId = randomUUID()
    const fingerprint = { size: convertedBytes.byteLength, mtimeMs: 1, sha256: '0'.repeat(64) }
    const header = createRecoveryJournalHeader(elsewhere, fingerprint, 'test', 1, {
      originalPath: original,
      originalSize: 1,
      originalMtimeMs: 1,
      originalSha256: '1'.repeat(64),
      converter: '@rhwp/core',
      converterVersion: '0.9.1',
      convertedAt: 1
    })
    mkdirSync(join(recoveryDirectory, journalId), { recursive: true })
    writeFileSync(join(recoveryDirectory, journalId, RECOVERY_JOURNAL_FILE), encodeRecoveryRecord(header))
    expect(isOwnConvertedSource(recoveryDirectory, journalId, header)).toBe(false)
    const manager = newManager(recoveryDirectory)
    await expect(manager.recover(SENDER + 1, journalId)).rejects.toMatchObject({ code: 'EDITING_RECOVERY_FAILED' })
    expect(existsSync(join(recoveryDirectory, journalId))).toBe(false)
    expect(readdirSync(recoveryDirectory).some((name) => name.startsWith(`quarantine-${journalId}`))).toBe(true)
  }, 60_000)

  test('기록 없이 변환본만 남은 폴더는 찾을 때·보관 기한 정리 때 바로 지운다', async () => {
    const { recoveryDirectory, sessionId, manager } = await convertedSession()
    // 편집 전(기록 없음)이라도 열려 있는 session의 폴더는 건드리지 않는다.
    expect((await scanRecoveryJournals(recoveryDirectory, manager.activeJournalIds())).removed).toEqual([])
    expect(await pruneRecoveryJournals(recoveryDirectory, { exclude: manager.activeJournalIds() })).toEqual([])
    await manager.dispose()
    expect(readdirSync(join(recoveryDirectory, sessionId))).toEqual([CONVERTED_HWPX_FILE])

    const scan = await scanRecoveryJournals(recoveryDirectory)
    expect(scan).toMatchObject({ candidates: [], quarantined: [], removed: [sessionId] })
    expect(existsSync(join(recoveryDirectory, sessionId))).toBe(false)

    // 보관 기한 정리도 같은 폴더를 기한과 상관없이 지운다. 모르는 파일이 섞인 폴더는 건드리지 않는다.
    const orphan = randomUUID()
    mkdirSync(join(recoveryDirectory, orphan))
    writeFileSync(join(recoveryDirectory, orphan, CONVERTED_HWPX_FILE), convertedBytes)
    writeFileSync(join(recoveryDirectory, orphan, `.converted.hwpx.han-flow-${randomUUID()}.tmp`), 'x')
    const mixed = randomUUID()
    mkdirSync(join(recoveryDirectory, mixed))
    writeFileSync(join(recoveryDirectory, mixed, CONVERTED_HWPX_FILE), convertedBytes)
    writeFileSync(join(recoveryDirectory, mixed, 'note.txt'), 'x')
    expect(await pruneRecoveryJournals(recoveryDirectory)).toEqual([orphan])
    expect(readdirSync(recoveryDirectory)).toEqual([mixed])
  }, 60_000)

  test('변환본을 쓰고 점검하는 동안의 폴더는 사용 중으로 알려 지우지 않게 한다', async () => {
    counter += 1
    const root = join(directory, `case-${counter}`)
    const recoveryDirectory = join(root, 'recovery')
    mkdirSync(join(root, 'documents'), { recursive: true })
    const original = join(root, 'documents', '점검.hwp')
    copyFileSync(publicHwp, original)
    const manager = newManager(recoveryDirectory)
    let seen: { inFlight: string[]; removed: string[] } | undefined
    const conversions: HwpConversionSessions = new HwpConversionSessions({
      directory: recoveryDirectory,
      startConverted: (senderId, convertedPath, sessionId, origin) =>
        manager.startConverted(senderId, convertedPath, sessionId, origin),
      authorize: async () => undefined,
      currentDocumentPath: () => original,
      openWithHanflow: async (senderId, filePath) => {
        const inFlight = conversions.inFlightSessionIds()
        seen = { inFlight, removed: (await scanRecoveryJournals(recoveryDirectory, new Set(inFlight))).removed }
        return importer.decodeForCheck(senderId, filePath)
      }
    })
    const { token } = await conversions.prepare(SENDER + 2, original)
    const started = await conversions.startConverted(SENDER + 2, { token, hwpx: convertedBytes, measurement })
    if (started.outcome !== 'started') throw new Error('변환 session을 열지 못했습니다.')
    expect(seen).toEqual({ inFlight: [started.sessionId], removed: [] })
    expect(conversions.inFlightSessionIds()).toEqual([])
    expect(manager.activeJournalIds().has(started.sessionId)).toBe(true)
    await manager.stop(SENDER + 2)
  }, 60_000)

  test('[버리기]처럼 기록 폴더를 지우면 변환본도 함께 지운다', async () => {
    const { recoveryDirectory, sessionId } = await convertedSession({ edits: ['가'], crash: true })
    const { discardRecoveryJournal } = await import('../../src/main/recovery_journal')
    await discardRecoveryJournal(recoveryDirectory, sessionId)
    expect(readdirSync(recoveryDirectory)).toEqual([])
  }, 60_000)

  test('Save As 뒤에도 session은 변환본에 남아 이어지는 편집을 같은 기록으로 복구할 수 있다', async () => {
    const { root, recoveryDirectory, manager, sessionId, convertedPath, anchor } = await convertedSession({ edits: ['가'] })
    const destination = join(root, 'documents', '시험 문서.hwpx')
    expect(manager.suggestedSaveAsPath(SENDER, sessionId)).toBe(destination)
    await manager.saveAs(SENDER, sessionId, destination)
    expect(manager.isDirty(SENDER, sessionId)).toBe(false)
    await manager.flushJournal(SENDER)
    // 보통 Save As와 같다: session·원본(여기서는 변환본)은 그대로고, 저장 직후 기록 파일만 지운다.
    expect(manager.currentSessionId(SENDER)).toBe(sessionId)
    expect(readdirSync(join(recoveryDirectory, sessionId))).toEqual([CONVERTED_HWPX_FILE])
    expect((await scanRecoveryJournals(recoveryDirectory, manager.activeJournalIds())).removed).toEqual([])

    await manager.commit(SENDER, typing(sessionId, anchor, 'after-save', 1, '나'))
    await manager.flushJournal(SENDER)
    await manager.dispose()
    const later = newManager(recoveryDirectory)
    await expect(later.recover(SENDER, sessionId)).resolves.toMatchObject({ recoveredEdits: 2, isDirty: true })
    expect(readFileSync(convertedPath).equals(convertedBytes)).toBe(true)
    await later.stop(SENDER)
    expect(readdirSync(recoveryDirectory)).toEqual([])
  }, 60_000)
})
