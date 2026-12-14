import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { basename, dirname, join } from 'path'
import { listHwpxTextAnchors } from '../../src/core/editing/text_patch'
import { HwpxSourcePackage } from '../../src/core/parser/source_package'
import { DocumentImporter } from '../../src/main/document_importer'
import { EditingSessionManager } from '../../src/main/editing_session'
import {
  CONVERTED_HWPX_FILE,
  HwpConversionSessions,
  hanflowOpenResult,
  type HwpConversionSessionsOptions
} from '../../src/main/hwp_conversion_session'
import { readRecoveryJournalHeader, RECOVERY_JOURNAL_VERSION } from '../../src/main/recovery_journal'
import { createRoundTripHwpx } from '../fixtures/public/create_synthetic_hwpx'
import { writeDecoderWorkerShim } from './decoder_worker_shim'
import { writeEditingWorkerShim } from './ts_worker_shim'

const SENDER = 3

describe('.hwp 변환 편집 session(main)', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-hwp-conversion-'))
  const publicHwp = join(__dirname, '../fixtures/public/synthetic-layout.hwp')
  // 변환본 대신 쓰는 작은 공개 HWPX. main은 renderer가 보낸 bytes를 어디서 왔든 같은 점검으로 연다.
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

  const measurement = (overrides: Record<string, unknown> = {}) => ({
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
    // main이 직접 재므로 renderer가 보낸 값은 버린다.
    hanflow: { ok: true, diagnostics: 0, characters: 99_999 },
    ...overrides
  })

  /** 창마다 자기 원본 .hwp 사본·복구 폴더를 쓴다. */
  const setup = (overrides: Partial<HwpConversionSessionsOptions> = {}) => {
    counter += 1
    const root = join(directory, `case-${counter}`)
    const documents = join(root, 'documents')
    const recoveryDirectory = join(root, 'recovery')
    mkdirSync(documents, { recursive: true })
    const original = join(documents, '시험 문서.hwp')
    copyFileSync(publicHwp, original)
    const manager = new EditingSessionManager(undefined, {
      workerPath,
      recovery: { directory: recoveryDirectory, appVersion: 'test', flushIntervalMs: 0 }
    })
    managers.push(manager)
    let current: string | undefined = original
    const startConverted = jest.fn(manager.startConverted.bind(manager))
    const authorize = jest.fn(async () => undefined)
    const conversions = new HwpConversionSessions({
      directory: recoveryDirectory,
      startConverted,
      authorize,
      currentDocumentPath: () => current,
      openWithHanflow: (senderId, filePath) => importer.decodeForCheck(senderId, filePath),
      ...overrides
    })
    const sessionFolders = () => (existsSync(recoveryDirectory) ? readdirSync(recoveryDirectory) : [])
    return {
      original,
      recoveryDirectory,
      manager,
      conversions,
      startConverted,
      authorize,
      sessionFolders,
      setCurrent: (path: string | undefined) => { current = path }
    }
  }

  test('지금 보고 있는 .hwp만 준비하고 원본 bytes와 token을 준다', async () => {
    const { conversions, original, authorize, setCurrent } = setup()
    await expect(conversions.prepare(SENDER, join(dirname(original), 'other.hwp'))).rejects.toMatchObject({
      code: 'EDITING_INVALID_REQUEST'
    })
    await expect(conversions.prepare(SENDER, original.replace(/\.hwp$/u, '.hwpx'))).rejects.toMatchObject({
      code: 'EDITING_INVALID_REQUEST'
    })
    await expect(conversions.prepare(SENDER, 42)).rejects.toMatchObject({ code: 'EDITING_INVALID_REQUEST' })

    const prepared = await conversions.prepare(SENDER, original)
    expect(authorize).toHaveBeenCalledWith(SENDER, original)
    expect(Buffer.from(prepared.bytes).equals(readFileSync(original))).toBe(true)
    expect(typeof prepared.token).toBe('string')

    // 창이 다른 문서로 바뀌면 준비해 둔 token으로 시작할 수 없다.
    setCurrent(join(dirname(original), 'other.hwpx'))
    await expect(conversions.startConverted(SENDER, {
      token: prepared.token,
      hwpx: convertedBytes,
      measurement: measurement()
    })).rejects.toMatchObject({ code: 'EDITING_INVALID_REQUEST' })
  })

  test('경로 허용 확인이 실패하면 원본을 읽지 않는다', async () => {
    const denied = new Error('허용하지 않은 경로')
    const { conversions, original } = setup({ authorize: async () => { throw denied } })
    await expect(conversions.prepare(SENDER, original)).rejects.toBe(denied)
  })

  test('token은 그 창에서 한 번만 쓴다', async () => {
    const { conversions, original, startConverted, sessionFolders } = setup()
    const { token } = await conversions.prepare(SENDER, original)
    // 다른 창은 쓸 수 없고, 그 시도가 token을 없애지도 않는다.
    await expect(conversions.startConverted(SENDER + 1, { token, hwpx: convertedBytes, measurement: measurement() }))
      .rejects.toMatchObject({ code: 'EDITING_INVALID_REQUEST' })
    // 형식이 틀린 측정값은 거절하지만 token은 이미 썼다.
    await expect(conversions.startConverted(SENDER, { token, hwpx: convertedBytes, measurement: { rhwpVersion: 1 } }))
      .rejects.toMatchObject({ code: 'EDITING_INVALID_REQUEST' })
    await expect(conversions.startConverted(SENDER, { token, hwpx: convertedBytes, measurement: measurement() }))
      .rejects.toMatchObject({ code: 'EDITING_INVALID_REQUEST' })
    await expect(conversions.startConverted(SENDER, { token: 'unknown', hwpx: convertedBytes, measurement: measurement() }))
      .rejects.toMatchObject({ code: 'EDITING_INVALID_REQUEST' })
    await expect(conversions.startConverted(SENDER, { token })).rejects.toMatchObject({ code: 'EDITING_INVALID_REQUEST' })
    expect(startConverted).not.toHaveBeenCalled()
    expect(sessionFolders()).toEqual([])
  })

  test('준비가 만료된 token은 거절한다', async () => {
    let now = 1_000
    const { conversions, original } = setup({ now: () => now })
    const { token } = await conversions.prepare(SENDER, original)
    now += 11 * 60 * 1000
    await expect(conversions.startConverted(SENDER, { token, hwpx: convertedBytes, measurement: measurement() }))
      .rejects.toMatchObject({ code: 'EDITING_INVALID_REQUEST' })
  })

  test('변환본 크기 한도를 넘거나 비어 있으면 쓰지 않는다', async () => {
    const { conversions, original, sessionFolders } = setup({ maxHwpxBytes: convertedBytes.byteLength - 1 })
    for (const hwpx of [convertedBytes, new Uint8Array(0)]) {
      const { token } = await conversions.prepare(SENDER, original)
      await expect(conversions.startConverted(SENDER, { token, hwpx, measurement: measurement() }))
        .rejects.toMatchObject({ code: 'EDITING_UNSUPPORTED' })
    }
    expect(sessionFolders()).toEqual([])
  })

  test('준비 뒤 원본이 바뀌면 변환본으로 시작하지 않는다', async () => {
    const { conversions, original, startConverted, sessionFolders } = setup()
    const { token } = await conversions.prepare(SENDER, original)
    const changed = readFileSync(original)
    changed[changed.length - 1] ^= 0xff
    writeFileSync(original, changed)
    await expect(conversions.startConverted(SENDER, { token, hwpx: convertedBytes, measurement: measurement() }))
      .rejects.toMatchObject({ code: 'EDITING_UNSUPPORTED' })
    expect(startConverted).not.toHaveBeenCalled()
    expect(sessionFolders()).toEqual([])
  })

  test('판정이 blocked면 session 없이 보고서만 주고 변환본을 지운다', async () => {
    const { conversions, original, startConverted, sessionFolders, manager } = setup()
    const before = readFileSync(original)
    const { token } = await conversions.prepare(SENDER, original)
    const result = await conversions.startConverted(SENDER, {
      token,
      hwpx: convertedBytes,
      measurement: measurement({
        characters: {
          before: 10,
          after: 9,
          missing: 1,
          extra: 0,
          pages: [{ before: 6, after: 5, missing: 1, extra: 0 }, { before: 4, after: 4, missing: 0, extra: 0 }]
        }
      })
    })
    expect(result.outcome).toBe('blocked')
    expect(result.report).toMatchObject({ verdict: 'blocked', blockers: ['CHARACTERS_MISSING'] })
    expect(result.report.measurement.hanflow).toMatchObject({ ok: true })
    expect(startConverted).not.toHaveBeenCalled()
    expect(manager.currentSessionId(SENDER)).toBeUndefined()
    expect(sessionFolders()).toEqual([])
    expect(readFileSync(original).equals(before)).toBe(true)
  })

  test('Han-Flow가 변환본을 열지 못하면 blocked(HANFLOW_OPEN_FAILED)이고 변환본을 지운다', async () => {
    const { conversions, original, startConverted, sessionFolders } = setup()
    const { token } = await conversions.prepare(SENDER, original)
    const result = await conversions.startConverted(SENDER, {
      token,
      hwpx: Buffer.from('PK\u0003\u0004 not a package'),
      measurement: measurement()
    })
    expect(result.outcome).toBe('blocked')
    expect(result.report.blockers).toContain('HANFLOW_OPEN_FAILED')
    expect(result.report.measurement.hanflow).toEqual({ ok: false, diagnostics: 0, placeholderDiagnostics: 0, characters: 0 })
    expect(startConverted).not.toHaveBeenCalled()
    expect(sessionFolders()).toEqual([])
  })

  test('판정이 ok면 변환본으로 session을 열고 원본 .hwp를 지킨다', async () => {
    const { conversions, original, manager, recoveryDirectory, sessionFolders } = setup()
    const originalBytes = readFileSync(original)
    const { token } = await conversions.prepare(SENDER, original)
    const result = await conversions.startConverted(SENDER, { token, hwpx: convertedBytes, measurement: measurement() })
    if (result.outcome !== 'started') throw new Error(`변환 session을 열지 못했습니다: ${result.report.blockers.join(',')}`)
    expect(result.report.verdict).toBe('ok')
    // 측정값 가운데 Han-Flow 열기·크기는 main이 채운다.
    expect(result.report.measurement).toMatchObject({
      sourceBytes: originalBytes.byteLength,
      outputBytes: convertedBytes.byteLength
    })
    expect(result.report.measurement.hanflow?.characters).not.toBe(99_999)
    expect(result.report.measurement.hanflow?.diagnostics).toBe(0)
    expect(manager.currentSessionId(SENDER)).toBe(result.sessionId)
    expect(sessionFolders()).toEqual([result.sessionId])
    const convertedPath = join(recoveryDirectory, result.sessionId, CONVERTED_HWPX_FILE)
    expect(readFileSync(convertedPath).equals(convertedBytes)).toBe(true)

    // 출처·기본 저장 이름·보호 경로
    expect(manager.currentOrigin(SENDER)).toMatchObject({
      originalPath: original,
      originalSize: originalBytes.byteLength,
      converter: '@rhwp/core',
      converterVersion: '0.9.1'
    })
    expect(manager.suggestedSaveAsPath(SENDER, result.sessionId)).toBe(join(dirname(original), '시험 문서.hwpx'))
    expect(manager.protectedSourcePaths()).toEqual(expect.arrayContaining([original, convertedPath]))
    expect(await manager.saveAsDestinationDecision(SENDER, result.sessionId, original)).toBe('protected')

    // 편집하면 version 6 기록 header에 출처가 담긴다. 되돌려 기록 파일이 지워져도 변환본은 남는다.
    const anchor = listHwpxTextAnchors(await HwpxSourcePackage.open(convertedPath), 'Contents/section0.xml')
      .find((candidate) => candidate.text.length > 0)!
    const selection = {
      sectionPath: anchor.sectionPath,
      anchorTextNodeId: anchor.textNodeId,
      anchorOffset: 0,
      focusTextNodeId: anchor.textNodeId,
      focusOffset: 0
    }
    await manager.commit(SENDER, {
      sessionId: result.sessionId,
      transactionId: 'typing-1',
      sectionPath: anchor.sectionPath,
      textNodeId: anchor.textNodeId,
      from: 0,
      to: 0,
      insert: '가',
      selectionBefore: selection,
      selectionAfter: { ...selection, anchorOffset: 1, focusOffset: 1 },
      inputType: 'insertText',
      timestamp: 1
    })
    await manager.flushJournal(SENDER)
    const candidate = await readRecoveryJournalHeader(recoveryDirectory, result.sessionId)
    expect(candidate?.header).toMatchObject({
      version: RECOVERY_JOURNAL_VERSION,
      sourcePath: convertedPath,
      conversion: { originalPath: original, converter: '@rhwp/core', converterVersion: '0.9.1' }
    })
    expect(RECOVERY_JOURNAL_VERSION).toBe(10)
    await manager.undo(SENDER, result.sessionId)
    await manager.flushJournal(SENDER)
    expect(await readRecoveryJournalHeader(recoveryDirectory, result.sessionId)).toBeUndefined()
    expect(existsSync(convertedPath)).toBe(true)

    // 정상 종료하면 변환본과 폴더를 지우고, 원본 .hwp는 그대로다.
    await manager.stop(SENDER)
    expect(sessionFolders()).toEqual([])
    expect(readFileSync(original).equals(originalBytes)).toBe(true)
    expect(basename(original)).toBe('시험 문서.hwp')
  })

  test('session 시작이 실패하면 변환본을 지운다', async () => {
    const failure = new Error('시작 실패')
    const { conversions, original, sessionFolders } = setup({ startConverted: async () => { throw failure } })
    const { token } = await conversions.prepare(SENDER, original)
    await expect(conversions.startConverted(SENDER, { token, hwpx: convertedBytes, measurement: measurement() }))
      .rejects.toBe(failure)
    expect(sessionFolders()).toEqual([])
  })

  test('Han-Flow 열기 결과는 개체 자리 표시 진단을 따로 센다', () => {
    const paragraph = (text: string) => ({ id: 'p', paraStyleId: '0', pageBreak: false, content: [{ type: 'text', text }] })
    const result = hanflowOpenResult({
      sections: [{
        id: 's',
        blocks: [paragraph('가 나'), { ...paragraph(''), content: [{ type: 'table', rows: [{ cells: [{ paragraphs: [paragraph('다')] }] }] }] }],
        headers: [{ id: 'h', applyPageType: 'BOTH', paragraphs: [paragraph('라')] }],
        footers: []
      }],
      diagnostics: [
        { source: 'x', message: 'm', code: 'HWPX_OBJECT_PLACEHOLDER_TEXTBOX' },
        { source: 'x', message: 'm', code: 'HWPX_OTHER' },
        { source: 'x', message: 'm' }
      ]
    } as never)
    expect(result).toEqual({ ok: true, diagnostics: 3, placeholderDiagnostics: 1, characters: 4 })
  })
})
