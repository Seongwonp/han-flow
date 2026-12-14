import { existsSync, lstatSync, lutimesSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import {
  createRecoveryJournalHeader,
  decodeRecoveryJournal,
  decodeRecoveryJournalFor,
  decodeRecoveryJournalHeader,
  encodeRecoveryRecord,
  fingerprintFile,
  isLocalRecoverySourcePath,
  isRecoverySessionId,
  pruneRecoveryJournals,
  readRecoveryJournalBytes,
  readRecoveryJournalHeader,
  RECOVERY_JOURNAL_FILE,
  RECOVERY_JOURNAL_LIMITS,
  RECOVERY_RETENTION_MS,
  RecoveryJournalEntry,
  RecoveryJournalError,
  recoveryJournalDirectory,
  RecoveryJournalWriter,
  scanRecoveryJournals,
  verifyRecoverySource
} from '../../src/main/recovery_journal'

const SESSION = '0f8fad5b-d9cb-469f-a165-70867728950e'
const OTHER = '7c9e6679-7425-40de-944b-e07fc1f90ae7'

/**
 * 폴더 링크를 만든다. 관리자 권한·개발자 모드가 없는 Windows는 심볼릭 링크를 만들 권한이 없어(EPERM·EACCES) 권한이 필요 없는
 * junction으로 만든다. junction도 lstat에서 일반 폴더가 아닌 링크로 보이므로 같은 보안 성질(링크를 따라가지 않고 링크 자체를 격리)을
 * 확인할 수 있다. junction마저 만들 수 없는 Windows 파일 시스템이면 false를 돌려준다. 다른 OS는 실패를 그대로 올린다.
 */
function linkDirectory(target: string, path: string): boolean {
  try {
    symlinkSync(target, path, 'dir')
    return true
  } catch (reason) {
    const code = (reason as NodeJS.ErrnoException).code
    if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'EACCES')) throw reason
  }
  try {
    symlinkSync(target, path, 'junction')
    return true
  } catch (reason) {
    console.warn(`이 Windows 환경은 심볼릭 링크와 junction을 모두 만들 수 없어 링크 폴더 격리 확인을 건너뜁니다: ${(reason as Error).message}`)
    return false
  }
}

function commit(revision: number, insert: string): RecoveryJournalEntry {
  const selection = {
    sectionPath: 'Contents/section0.xml',
    anchorTextNodeId: 'Contents/section0.xml#hp:t:0',
    anchorOffset: 0,
    focusTextNodeId: 'Contents/section0.xml#hp:t:0',
    focusOffset: 0
  }
  return {
    type: 'commit',
    revision,
    at: 1_700_000_000_000 + revision,
    transaction: {
      id: `t${revision}`,
      baseRevision: revision - 1,
      commands: [{
        type: 'replace-text',
        sectionPath: selection.sectionPath,
        textNodeId: selection.anchorTextNodeId,
        from: 0,
        to: 0,
        insert
      }],
      selectionBefore: selection,
      selectionAfter: { ...selection, anchorOffset: insert.length, focusOffset: insert.length },
      inputType: 'insertText',
      timestamp: revision
    }
  }
}

describe('복구 기록 형식', () => {
  const directory = mkdtempSync(join(tmpdir(), 'han-flow-recovery-unit-'))
  const source = join(directory, 'source.hwpx')
  writeFileSync(source, 'source bytes')
  afterAll(() => rmSync(directory, { recursive: true, force: true }))

  const header = () => createRecoveryJournalHeader(source, { size: 12, mtimeMs: 1, sha256: 'a'.repeat(64) }, '1.0.0', 5)
  const journal = (entries: RecoveryJournalEntry[]) =>
    Buffer.concat([encodeRecoveryRecord(header()), ...entries.map(encodeRecoveryRecord)])

  test('record는 길이·CRC-32·JSON 한 줄이고 그대로 되읽힌다', () => {
    const record = encodeRecoveryRecord(commit(1, '가나'))
    expect(record.toString('utf8')).toMatch(/^\d+:[0-9a-f]{8}:\{.*\}\n$/)
    const decoded = decodeRecoveryJournal(journal([commit(1, '가나'), { type: 'undo', revision: 2, at: 3 }]))
    expect(decoded.header).toEqual(header())
    expect(decoded.entries).toEqual([commit(1, '가나'), { type: 'undo', revision: 2, at: 3 }])
    expect(decoded.tornTail).toBe(false)
  })

  test.each([
    ['중간에서 잘린 마지막 record', (bytes: Buffer) => bytes.subarray(0, bytes.length - 7)],
    ['줄바꿈만 빠진 마지막 record', (bytes: Buffer) => bytes.subarray(0, bytes.length - 1)],
    ['CRC가 틀린 마지막 record', (bytes: Buffer) => {
      const copy = Buffer.from(bytes)
      copy[copy.length - 3] ^= 0x01
      return copy
    }],
    ['0으로 채워진 꼬리', (bytes: Buffer) => Buffer.concat([bytes, Buffer.alloc(64)])]
  ])('%s는 끊긴 꼬리로 버리고 앞의 완전한 record는 모두 읽는다', (_label, tear) => {
    const complete = [commit(1, '가'), commit(2, '나')]
    const bytes = tear(journal([...complete, commit(3, '다')]))
    const decoded = decodeRecoveryJournal(bytes)
    expect(decoded.tornTail).toBe(true)
    expect(decoded.entries).toEqual(_label === '0으로 채워진 꼬리' ? [...complete, commit(3, '다')] : complete)
  })

  test('중간 record 손상은 끊긴 꼬리가 아니라 손상으로 거부한다', () => {
    const bytes = journal([commit(1, '가'), commit(2, '나'), commit(3, '다')])
    const second = bytes.indexOf(Buffer.from('"t2"'))
    bytes[second + 1] = 'x'.charCodeAt(0)
    expect(() => decodeRecoveryJournal(bytes)).toThrow(expect.objectContaining({ reason: 'malformed' }))
  })

  test('형식 version 1 기록도 읽되, version 1에 없던 표 변경 조각 command는 받지 않는다', () => {
    const table = (type: 'replace-table-fragment' | 'patch-table-fragment'): RecoveryJournalEntry => {
      const entry = commit(1, '가') as Extract<RecoveryJournalEntry, { type: 'commit' }>
      const base = { sectionPath: 'Contents/section0.xml', textNodeId: 'Contents/section0.xml#hp:t:0' }
      const command = type === 'replace-table-fragment'
        ? { type, ...base, expectedFragment: '<hp:tbl/>', replacementFragment: '<hp:tbl/>' }
        : { type, ...base, expectedLength: 9, expectedSha256: '0'.repeat(64), edits: [] }
      return { ...entry, transaction: { ...entry.transaction, commands: [command] } }
    }
    const v1 = { ...header(), version: 1 }
    expect(header().version).toBe(10)
    const legacy = decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(v1), encodeRecoveryRecord(table('replace-table-fragment'))]))
    expect(legacy.header.version).toBe(1)
    expect(legacy.entries).toHaveLength(1)
    expect(() => decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(v1), encodeRecoveryRecord(table('patch-table-fragment'))])))
      .toThrow(expect.objectContaining({ reason: 'malformed' }))
    // version 2~5는 두 형식을 모두 읽는다(version 1 기록을 복구해 이어 쓴 기록에는 이전 형식 command가 남는다).
    for (const version of [2, 3, 4, 5]) {
      for (const type of ['replace-table-fragment', 'patch-table-fragment'] as const) {
        expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version }), encodeRecoveryRecord(table(type))])).entries)
          .toHaveLength(1)
      }
    }
  })

  test('표 앞·뒤 합성 caret anchor는 version 3 기록에서만 받는다', () => {
    const caretId = 'Contents/section0.xml#hp:p:3:table-after'
    const entry = commit(1, '가') as Extract<RecoveryJournalEntry, { type: 'commit' }>
    const caret = (target: 'command' | 'selection'): RecoveryJournalEntry => ({
      ...entry,
      transaction: target === 'command'
        ? { ...entry.transaction, commands: entry.transaction.commands.map((command) => ({ ...command, textNodeId: caretId })) }
        : { ...entry.transaction, selectionBefore: { ...entry.transaction.selectionBefore, anchorTextNodeId: caretId, focusTextNodeId: caretId } }
    })
    for (const target of ['command', 'selection'] as const) {
      expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(header()), encodeRecoveryRecord(caret(target))])).entries)
        .toHaveLength(1)
      for (const version of [1, 2]) {
        expect(() => decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version }), encodeRecoveryRecord(caret(target))])))
          .toThrow(expect.objectContaining({ reason: 'malformed' }))
      }
    }
    // 각주·머리말 글자 편집처럼 일반 `#hp:t:N` anchor만 쓰는 version 2 기록은 그대로 읽는다.
    expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version: 2 }), encodeRecoveryRecord(entry)])).entries)
      .toHaveLength(1)
  })

  test('개체 앞·뒤 합성 caret anchor는 version 9 기록에서만 받는다', () => {
    const entry = commit(1, '가') as Extract<RecoveryJournalEntry, { type: 'commit' }>
    for (const caretId of ['Contents/section0.xml#hp:p:3:object-before', 'Contents/section0.xml#hp:p:3:object-after']) {
      const caret = (target: 'command' | 'selection'): RecoveryJournalEntry => ({
        ...entry,
        transaction: target === 'command'
          ? { ...entry.transaction, commands: entry.transaction.commands.map((command) => ({ ...command, textNodeId: caretId })) }
          : { ...entry.transaction, selectionAfter: { ...entry.transaction.selectionAfter, anchorTextNodeId: caretId, focusTextNodeId: caretId } }
      })
      for (const target of ['command', 'selection'] as const) {
        expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(header()), encodeRecoveryRecord(caret(target))])).entries)
          .toHaveLength(1)
        for (const version of [1, 2, 3, 4, 5, 6, 7, 8]) {
          expect(() => decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version }), encodeRecoveryRecord(caret(target))])))
            .toThrow(expect.objectContaining({ reason: 'malformed' }))
        }
      }
    }
    // 표 앞·뒤 anchor는 version 8 기록에서도 그대로 읽는다.
    const tableCaret = { ...entry, transaction: { ...entry.transaction, commands: entry.transaction.commands.map((command) => ({ ...command, textNodeId: 'Contents/section0.xml#hp:p:3:table-after' })) } }
    expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version: 8 }), encodeRecoveryRecord(tableCaret)])).entries)
      .toHaveLength(1)
  })

  test('각주 만들기·지우기 command는 version 4 기록에서만 받는다', () => {
    const entry = commit(1, '가') as Extract<RecoveryJournalEntry, { type: 'commit' }>
    const base = { sectionPath: 'Contents/section0.xml', textNodeId: 'Contents/section0.xml#hp:t:0' }
    const footnote = (command: Record<string, unknown>): RecoveryJournalEntry => ({ ...entry, transaction: { ...entry.transaction, commands: [command as never] } })
    for (const command of [
      { type: 'insert-footnote', ...base, offset: 1 },
      { type: 'delete-footnote', ...base, notePath: 'Contents/section0.xml#hp:footNote:0' }
    ]) {
      expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(header()), encodeRecoveryRecord(footnote(command))])).entries)
        .toHaveLength(1)
      for (const version of [1, 2, 3]) {
        expect(() => decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version }), encodeRecoveryRecord(footnote(command))])))
          .toThrow(expect.objectContaining({ reason: 'malformed' }))
      }
    }
    // inverse 전용 restore-footnote는 어느 version에서도 받지 않는다.
    expect(() => decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(header()), encodeRecoveryRecord(footnote({ type: 'restore-footnote', ...base }))])))
      .toThrow(expect.objectContaining({ reason: 'malformed' }))
    // 글상자·메모 글자처럼 일반 `#hp:t:N` anchor만 쓰는 version 3 기록은 그대로 읽는다.
    expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version: 3 }), encodeRecoveryRecord(entry)])).entries)
      .toHaveLength(1)
  })

  test('미주 만들기·지우기 command는 version 5 기록에서만 받는다', () => {
    const entry = commit(1, '가') as Extract<RecoveryJournalEntry, { type: 'commit' }>
    const base = { sectionPath: 'Contents/section0.xml', textNodeId: 'Contents/section0.xml#hp:t:0' }
    const endnote = (command: Record<string, unknown>): RecoveryJournalEntry => ({ ...entry, transaction: { ...entry.transaction, commands: [command as never] } })
    for (const command of [
      { type: 'insert-endnote', ...base, offset: 1 },
      { type: 'delete-endnote', ...base, notePath: 'Contents/section0.xml#hp:endNote:0' }
    ]) {
      expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(header()), encodeRecoveryRecord(endnote(command))])).entries)
        .toHaveLength(1)
      for (const version of [1, 2, 3, 4]) {
        expect(() => decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version }), encodeRecoveryRecord(endnote(command))])))
          .toThrow(expect.objectContaining({ reason: 'malformed' }))
      }
    }
    // 각주 command는 version 4 기록에서도 그대로 읽는다.
    expect(decodeRecoveryJournal(Buffer.concat([
      encodeRecoveryRecord({ ...header(), version: 4 }),
      encodeRecoveryRecord(endnote({ type: 'insert-footnote', ...base, offset: 1 }))
    ])).entries).toHaveLength(1)
  })

  test('version 6 header는 .hwp 변환 출처를 담아 되읽고, version 5 기록도 그대로 읽는다', () => {
    const conversion = {
      originalPath: join(directory, '원본.hwp'),
      originalSize: 4096,
      originalMtimeMs: 7,
      originalSha256: 'b'.repeat(64),
      converter: '@rhwp/core' as const,
      converterVersion: '0.9.1',
      convertedAt: 9
    }
    const converted = createRecoveryJournalHeader(source, { size: 12, mtimeMs: 1, sha256: 'a'.repeat(64) }, '1.0.0', 5, conversion)
    expect(converted).toMatchObject({ version: 10, conversion })
    const bytes = Buffer.concat([encodeRecoveryRecord(converted), encodeRecoveryRecord(commit(1, '가'))])
    expect(decodeRecoveryJournal(bytes).header).toEqual(converted)
    expect(decodeRecoveryJournalHeader(bytes)).toEqual(converted)
    expect(decodeRecoveryJournalFor(converted, bytes).entries).toEqual([commit(1, '가')])
    // 출처가 다르면 제안할 때 본 header와 다른 기록이다.
    expect(() => decodeRecoveryJournalFor({ ...converted, conversion: { ...conversion, converterVersion: '0.9.2' } }, bytes))
      .toThrow(expect.objectContaining({ reason: 'malformed' }))
    expect(() => decodeRecoveryJournalFor(header(), Buffer.concat([encodeRecoveryRecord({ ...header(), conversion }), encodeRecoveryRecord(commit(1, '가'))])))
      .toThrow(expect.objectContaining({ reason: 'malformed' }))
    // 출처 없는 version 10 header(보통 HWPX session)
    expect(header()).not.toHaveProperty('conversion')
    expect(decodeRecoveryJournal(journal([commit(1, '가')])).header).toEqual(header())

    // version 5 기록(출처 없음)은 그대로 읽고, version 5에 출처가 있으면 구조 오류다.
    const v5 = { ...header(), version: 5 }
    expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(v5), encodeRecoveryRecord(commit(1, '가'))])).header).toEqual(v5)
    expect(() => decodeRecoveryJournalHeader(encodeRecoveryRecord({ ...v5, conversion })))
      .toThrow(expect.objectContaining({ reason: 'malformed' }))

    // 출처 값 형식
    for (const broken of [
      { ...conversion, originalPath: '원본.hwp' },
      { ...conversion, originalSha256: 'z'.repeat(64) },
      { ...conversion, converter: 'other' },
      { ...conversion, converterVersion: '' },
      { ...conversion, converterVersion: '가' },
      { ...conversion, originalSize: -1 },
      { ...conversion, convertedAt: undefined },
      'conversion'
    ]) {
      expect(() => decodeRecoveryJournalHeader(encodeRecoveryRecord({ ...converted, conversion: broken as never })))
        .toThrow(expect.objectContaining({ reason: 'malformed' }))
    }
  })

  test('기록을 지울 때 같은 폴더의 변환본은 session이 끝날 때만 지운다', async () => {
    const root = join(directory, 'converted-sibling')
    const sessionDirectory = join(root, SESSION)
    mkdirSync(sessionDirectory, { recursive: true })
    const converted = join(sessionDirectory, 'converted.hwpx')
    writeFileSync(converted, 'converted bytes')
    const writer = new RecoveryJournalWriter(sessionDirectory, header(), { flushIntervalMs: 0 })
    writer.append([commit(1, '가')], true)
    await writer.flush()
    expect(existsSync(join(sessionDirectory, RECOVERY_JOURNAL_FILE))).toBe(true)
    // 처음 상태로 돌아가면 기록 파일만 지운다.
    writer.append([{ type: 'undo', revision: 2, at: 2 }], false)
    await writer.flush()
    expect(existsSync(join(sessionDirectory, RECOVERY_JOURNAL_FILE))).toBe(false)
    expect(existsSync(converted)).toBe(true)
    // 정상 종료는 폴더째 지운다.
    await writer.discard()
    expect(existsSync(sessionDirectory)).toBe(false)
  })

  test('다른 형식 version은 거부한다', () => {
    const bytes = Buffer.concat([encodeRecoveryRecord({ ...header(), version: 11 }), encodeRecoveryRecord(commit(1, '가'))])
    expect(() => decodeRecoveryJournal(bytes)).toThrow(expect.objectContaining({ reason: 'unsupported-version' }))
  })

  test('글자 없는 셀 합성 caret을 기준으로 한 표 command는 version 10 기록에서만 받는다', () => {
    const entry = commit(1, '가') as Extract<RecoveryJournalEntry, { type: 'commit' }>
    const table = (textNodeId: string, replacementTextNodeId?: string): RecoveryJournalEntry => ({
      ...entry,
      transaction: {
        ...entry.transaction,
        commands: [{
          type: 'patch-table-fragment', sectionPath: 'Contents/section0.xml', textNodeId,
          ...(replacementTextNodeId ? { replacementTextNodeId } : {}),
          expectedLength: 9, expectedSha256: '0'.repeat(64), edits: []
        } as never]
      }
    })
    const synthetic = [
      table('Contents/section0.xml#hp:p:3:empty'),
      table('Contents/section0.xml#hp:p:3:object-before'),
      table('Contents/section0.xml#hp:t:0', 'Contents/section0.xml#hp:p:5:empty')
    ]
    for (const record of synthetic) {
      expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(header()), encodeRecoveryRecord(record)])).entries).toHaveLength(1)
      for (const version of [2, 8, 9]) {
        expect(() => decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version }), encodeRecoveryRecord(record)])))
          .toThrow(expect.objectContaining({ reason: 'malformed' }))
      }
    }
    // 글자 칸 anchor 표 command는 version 9 기록에서도 그대로 읽는다.
    expect(decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord({ ...header(), version: 9 }), encodeRecoveryRecord(table('Contents/section0.xml#hp:t:0'))])).entries)
      .toHaveLength(1)
  })

  test('version 10(글자 없는 표 행·열) 기록을 되읽고, version 9·8·7·6 기록도 그대로 읽는다', () => {
    expect(header().version).toBe(10)
    const current = Buffer.concat([encodeRecoveryRecord(header()), encodeRecoveryRecord(commit(1, '가'))])
    expect(decodeRecoveryJournal(current)).toMatchObject({ header: header(), entries: [commit(1, '가')] })
    for (const version of [9, 8, 7, 6]) {
      const older = { ...header(), version }
      const legacy = decodeRecoveryJournal(Buffer.concat([encodeRecoveryRecord(older), encodeRecoveryRecord(commit(1, '가'))]))
      expect(legacy.header).toEqual(older)
      expect(legacy.entries).toEqual([commit(1, '가')])
    }
  })

  test('header·record 구조가 틀리면 거부한다', () => {
    expect(() => decodeRecoveryJournal(Buffer.from('garbage\n'))).toThrow(RecoveryJournalError)
    expect(() => decodeRecoveryJournal(encodeRecoveryRecord({ ...header(), sourcePath: 'relative.hwpx' }))).toThrow(
      expect.objectContaining({ reason: 'malformed' })
    )
    const badCommand = commit(1, '가') as Extract<RecoveryJournalEntry, { type: 'commit' }>
    const bytes = journal([
      { ...badCommand, transaction: { ...badCommand.transaction, commands: [{ type: 'run-script' }] } } as never,
      commit(2, '나')
    ])
    expect(() => decodeRecoveryJournal(bytes)).toThrow(expect.objectContaining({ reason: 'malformed' }))
  })

  test('inverse 전용 restore-* command는 forward commit으로 받지 않는다', () => {
    const base = commit(1, '가') as Extract<RecoveryJournalEntry, { type: 'commit' }>
    for (const type of ['restore-style', 'restore-character-run', 'restore-cell-style']) {
      const forged = {
        ...base,
        transaction: {
          ...base.transaction,
          commands: [{ type, sectionPath: 'Contents/section0.xml', textNodeId: 'Contents/section0.xml#hp:t:0' }]
        }
      }
      expect(() => decodeRecoveryJournal(journal([forged as never]))).toThrow(
        expect.objectContaining({ reason: 'malformed' })
      )
    }
    // 편집 엔진이 forward로 만드는 종류는 그대로 받는다.
    expect(decodeRecoveryJournal(journal([commit(1, '가')])).entries).toHaveLength(1)
  })

  test('크기·record 수 한도를 넘으면 거부한다', () => {
    const bytes = journal([commit(1, '가'), commit(2, '나'), commit(3, '다')])
    expect(() => decodeRecoveryJournal(bytes, { ...RECOVERY_JOURNAL_LIMITS, maxBytes: bytes.length - 1 })).toThrow(
      expect.objectContaining({ reason: 'oversized' })
    )
    expect(() => decodeRecoveryJournal(bytes, { ...RECOVERY_JOURNAL_LIMITS, maxRecords: 2 })).toThrow(
      expect.objectContaining({ reason: 'oversized' })
    )
  })

  test('기록 경로는 복구 폴더 바로 아래 UUID 이름만 허용한다', () => {
    expect(isRecoverySessionId(SESSION)).toBe(true)
    expect(recoveryJournalDirectory(directory, SESSION)).toBe(join(directory, SESSION))
    for (const id of ['..', '../x', `${SESSION}/..`, SESSION.toUpperCase(), 'session-1', '', `${SESSION}\0`]) {
      expect(isRecoverySessionId(id)).toBe(false)
      expect(() => recoveryJournalDirectory(directory, id)).toThrow(expect.objectContaining({ reason: 'invalid-path' }))
    }
  })

  test('원본 지문이 크기·수정 시각·SHA-256 중 하나라도 다르면 changed, 없으면 missing', async () => {
    const fingerprint = await fingerprintFile(source)
    const matching = createRecoveryJournalHeader(source, fingerprint, '1.0.0')
    expect(await verifyRecoverySource(matching)).toBe('match')
    expect(await verifyRecoverySource(matching, { hash: true })).toBe('match')
    // 제안 단계(기본)는 hash하지 않는다. 내용 비교는 [복구] 때 편집 worker가 원본을 읽은 bytes로 한다.
    expect(await verifyRecoverySource({ ...matching, sourceSha256: 'b'.repeat(64) })).toBe('match')
    expect(await verifyRecoverySource({ ...matching, sourceSha256: 'b'.repeat(64) }, { hash: true })).toBe('changed')
    expect(await verifyRecoverySource({ ...matching, sourceMtimeMs: matching.sourceMtimeMs + 1 })).toBe('changed')
    expect(await verifyRecoverySource({ ...matching, sourcePath: join(directory, 'moved.hwpx') })).toBe('missing')
  })

  test('남은 기록 목록: 손상 기록은 격리하고, 다른 version은 그대로 두고, 링크·잘못된 이름은 건너뛴다', async () => {
    const root = join(directory, 'scan')
    mkdirSync(join(root, SESSION), { recursive: true })
    writeFileSync(join(root, SESSION, RECOVERY_JOURNAL_FILE), journal([commit(1, '가')]))
    const broken = '9b2f5d0e-1c1a-4b9a-8c55-3f1f2e9c0a11'
    mkdirSync(join(root, broken))
    writeFileSync(join(root, broken, RECOVERY_JOURNAL_FILE), 'not a journal\nreally\n')
    const future = 'e4d1c0b2-8f7a-4c3b-9d2e-1a0b9c8d7e6f'
    mkdirSync(join(root, future))
    writeFileSync(join(root, future, RECOVERY_JOURNAL_FILE), encodeRecoveryRecord({ ...header(), version: 11 }))
    mkdirSync(join(root, 'not-a-session'))
    const linked = linkDirectory(join(root, SESSION), join(root, OTHER))
    // 링크(Windows junction 포함)는 일반 폴더로 보이면 안 된다. 이 전제가 깨지면 아래 격리 확인이 의미를 잃는다.
    if (linked) expect(lstatSync(join(root, OTHER)).isDirectory()).toBe(false)

    const scan = await scanRecoveryJournals(root)
    expect(scan.candidates.map((candidate) => candidate.sessionId)).toEqual([SESSION])
    const journalStats = statSync(join(root, SESSION, RECOVERY_JOURNAL_FILE))
    expect(scan.candidates[0]).toMatchObject({ journalBytes: journalStats.size, lastChangeAt: journalStats.mtimeMs })
    expect(scan.unsupported).toEqual([future])
    // 심볼릭 링크 session 폴더와 손상 기록은 실행하지 않고 격리한다.
    expect(scan.quarantined).toHaveLength(linked ? 2 : 1)
    const quarantined = readdirSync(root).filter((name) => name.startsWith('quarantine-'))
    expect(quarantined).toHaveLength(linked ? 2 : 1)
    expect(quarantined.some((name) => name.includes(broken))).toBe(true)
    if (linked) expect(quarantined.some((name) => name.includes(OTHER))).toBe(true)
    // 링크를 따라가지 않고 링크 자체를 옮겼으므로 원래 기록은 그대로다.
    expect(readdirSync(join(root, SESSION))).toEqual([RECOVERY_JOURNAL_FILE])
    expect((await scanRecoveryJournals(root, new Set([SESSION]))).candidates).toEqual([])
    await expect(readRecoveryJournalHeader(root, OTHER)).resolves.toBeUndefined()
  })

  test('제안 단계는 header만 읽는다: 큰 기록의 뒤쪽 손상은 목록에서 드러나지 않고 [복구] 때 전체 해석이 찾아낸다', async () => {
    const root = join(directory, 'header-only')
    mkdirSync(join(root, SESSION), { recursive: true })
    const journalPath = join(root, SESSION, RECOVERY_JOURNAL_FILE)
    // header 뒤에 8 MiB짜리 깨진 record와 정상 record를 둔다. 전체를 해석하면 중간 손상이다.
    const garbage = Buffer.alloc(8 * 1024 * 1024, 0x61)
    const body = Buffer.concat([
      encodeRecoveryRecord(header()),
      Buffer.from(`${garbage.length}:00000000:`), garbage, Buffer.from('\n'),
      encodeRecoveryRecord(commit(1, '가'))
    ])
    writeFileSync(journalPath, body)
    const scan = await scanRecoveryJournals(root)
    expect(scan.quarantined).toEqual([])
    expect(scan.candidates).toEqual([
      { sessionId: SESSION, header: header(), journalBytes: body.length, lastChangeAt: statSync(journalPath).mtimeMs }
    ])
    const read = (await readRecoveryJournalBytes(root, SESSION))!
    expect(read.bytes.equals(body)).toBe(true)
    expect(() => decodeRecoveryJournalFor(read.candidate.header, read.bytes)).toThrow(RecoveryJournalError)
  })

  test('header는 앞부분 bytes만으로 해석하고, 전체 해석은 제안 때 본 header와 같아야 한다', () => {
    const bytes = journal([commit(1, '가'), commit(2, '나')])
    const headerEnd = bytes.indexOf(0x0a) + 1
    expect(decodeRecoveryJournalHeader(bytes.subarray(0, headerEnd))).toEqual(header())
    // header 줄이 끝나지 않은 앞부분은 깨진 header다.
    expect(() => decodeRecoveryJournalHeader(bytes.subarray(0, headerEnd - 1))).toThrow(RecoveryJournalError)
    expect(decodeRecoveryJournalFor(header(), bytes).entries).toHaveLength(2)
    expect(() => decodeRecoveryJournalFor({ ...header(), sourceSha256: 'c'.repeat(64) }, bytes)).toThrow('제안할 때와 다릅니다')
  })

  test('header가 깨졌거나 한도를 넘는 기록은 header만 읽어도 격리한다', async () => {
    const root = join(directory, 'header-broken')
    mkdirSync(join(root, SESSION), { recursive: true })
    const bytes = journal([commit(1, '가')])
    bytes[15] = bytes[15] === 0x41 ? 0x42 : 0x41
    writeFileSync(join(root, SESSION, RECOVERY_JOURNAL_FILE), bytes)
    mkdirSync(join(root, OTHER))
    writeFileSync(join(root, OTHER, RECOVERY_JOURNAL_FILE), journal([commit(1, '가'), commit(2, '나')]))
    const limits = { ...RECOVERY_JOURNAL_LIMITS, maxBytes: journal([commit(1, '가')]).length + 1 }
    const scan = await scanRecoveryJournals(root, new Set(), limits)
    expect(scan.candidates).toEqual([])
    expect(scan.quarantined).toHaveLength(2)
  })

  test('복구 원본 경로: Windows는 local 드라이브 경로만, 다른 OS는 절대 경로만 받는다', () => {
    for (const path of ['C:\\문서\\보고서.hwpx', 'd:\\a.hwpx']) expect(isLocalRecoverySourcePath(path, 'win32')).toBe(true)
    for (const path of [
      '\\\\server\\share\\a.hwpx',
      '\\\\?\\C:\\a.hwpx',
      '\\\\.\\C:\\a.hwpx',
      '\\\\?\\UNC\\server\\share\\a.hwpx',
      '//server/share/a.hwpx',
      'C:a.hwpx',
      'C:/a.hwpx',
      'C:\\a.hwpx:stream',
      'C:\\a\\..\\b.hwpx',
      '\\a.hwpx',
      ''
    ]) {
      expect([path, isLocalRecoverySourcePath(path, 'win32')]).toEqual([path, false])
    }
    expect(isLocalRecoverySourcePath('/home/user/a.hwpx', 'linux')).toBe(true)
    expect(isLocalRecoverySourcePath('/Users/a/b.hwpx', 'darwin')).toBe(true)
    expect(isLocalRecoverySourcePath('relative.hwpx', 'linux')).toBe(false)
    expect(isLocalRecoverySourcePath('/a\0b.hwpx', 'linux')).toBe(false)
  })

  test('보관 기한이 지난 격리·[나중에]·다른 version 기록만 지우고 새 기록·사용 중 기록·다른 이름은 남긴다', async () => {
    const root = join(directory, 'retention')
    mkdirSync(root, { recursive: true })
    const now = Date.UTC(2026, 9, 18)
    const old = new Date(now - RECOVERY_RETENTION_MS - 60_000)
    const fresh = new Date(now - 60_000)
    const make = (name: string, when: Date, contents = journal([commit(1, '가')])) => {
      mkdirSync(join(root, name))
      writeFileSync(join(root, name, RECOVERY_JOURNAL_FILE), contents)
      utimesSync(join(root, name, RECOVERY_JOURNAL_FILE), when, when)
      utimesSync(join(root, name), when, when)
    }
    const later = '1b4e28ba-2fa1-41d2-883f-0016d3cca427'
    const unsupported = 'e4d1c0b2-8f7a-4c3b-9d2e-1a0b9c8d7e6f'
    const recent = '6fa459ea-ee8a-4ca4-894e-db77e160355e'
    const inUse = '16fd2706-8baf-433b-82eb-8c7fada847da'
    make(later, old)
    make(unsupported, old, encodeRecoveryRecord({ ...header(), version: 11 }))
    make(recent, fresh)
    make(inUse, old)
    // 격리 폴더: 이름의 격리 시각으로 센다(폴더 수정 시각이 새로워도 늦은 쪽).
    const oldQuarantine = `quarantine-${SESSION}-${old.getTime()}`
    const freshQuarantine = `quarantine-${OTHER}-${fresh.getTime()}`
    make(oldQuarantine, old)
    make(freshQuarantine, old)
    mkdirSync(join(root, 'not-a-session'))
    utimesSync(join(root, 'not-a-session'), old, old)
    // 기한이 지난 링크 격리 폴더는 링크만 지우고 대상은 남긴다.
    const linkTarget = join(directory, 'retention-link-target')
    mkdirSync(linkTarget, { recursive: true })
    writeFileSync(join(linkTarget, 'keep.txt'), 'keep')
    const linkName = `quarantine-${OTHER}-${old.getTime()}`
    const linked = linkDirectory(linkTarget, join(root, linkName))
    if (linked) lutimesSync(join(root, linkName), old, old)

    const removed = await pruneRecoveryJournals(root, { now, exclude: new Set([inUse]) })
    expect(removed.sort()).toEqual([later, unsupported, oldQuarantine, ...(linked ? [linkName] : [])].sort())
    expect(readdirSync(root).sort()).toEqual([freshQuarantine, inUse, 'not-a-session', recent].sort())
    expect(readFileSync(join(linkTarget, 'keep.txt'), 'utf8')).toBe('keep')
    // 다시 돌려도 남은 것은 그대로다.
    expect(await pruneRecoveryJournals(root, { now, exclude: new Set([inUse]) })).toEqual([])
    expect(await pruneRecoveryJournals(join(directory, 'missing-root'), { now })).toEqual([])
    expect(existsSync(join(root, recent, RECOVERY_JOURNAL_FILE))).toBe(true)
  })
})

describe('복구 기록 writer', () => {
  const root = mkdtempSync(join(tmpdir(), 'han-flow-recovery-writer-'))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const header = createRecoveryJournalHeader(join(root, 'a.hwpx'), { size: 1, mtimeMs: 1, sha256: 'c'.repeat(64) }, '1.0.0')
  const filePath = join(root, SESSION, RECOVERY_JOURNAL_FILE)

  test('dirty일 때만 파일을 만들고, clean이 되면 지우고, 다시 dirty가 되면 처음부터 다시 쓴다', async () => {
    const writer = new RecoveryJournalWriter(recoveryJournalDirectory(root, SESSION), header, { flushIntervalMs: 10_000 })
    writer.append([], false)
    await writer.flush()
    expect(() => statSync(filePath)).toThrow()

    writer.append([commit(1, '가')], true)
    await writer.flush()
    expect(decodeRecoveryJournal(readFileSync(filePath)).entries).toEqual([commit(1, '가')])
    if (process.platform !== 'win32') {
      expect(statSync(filePath).mode & 0o777).toBe(0o600)
      expect(statSync(join(root, SESSION)).mode & 0o777).toBe(0o700)
    }

    writer.append([{ type: 'saved', revision: 1, at: 2 }], false)
    await writer.flush()
    expect(() => statSync(join(root, SESSION))).toThrow()

    writer.append([commit(2, '나')], true)
    await writer.flush()
    expect(decodeRecoveryJournal(readFileSync(filePath)).entries).toEqual([
      commit(1, '가'),
      { type: 'saved', revision: 1, at: 2 },
      commit(2, '나')
    ])

    await writer.discard()
    expect(() => statSync(join(root, SESSION))).toThrow()
  })

  test('빠른 입력은 간격마다 한 번 내리고, 간격 안에서는 내리지 않는다', async () => {
    const writer = new RecoveryJournalWriter(recoveryJournalDirectory(root, OTHER), header, { flushIntervalMs: 300 })
    const path = join(root, OTHER, RECOVERY_JOURNAL_FILE)
    writer.append([commit(1, '가')], true)
    await new Promise((resolve) => setTimeout(resolve, 50))
    // 쉬고 있다가 들어온 첫 record는 바로 내린다.
    expect(decodeRecoveryJournal(readFileSync(path)).entries).toHaveLength(1)
    writer.append([commit(2, '나')], true)
    writer.append([commit(3, '다')], true)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(decodeRecoveryJournal(readFileSync(path)).entries).toHaveLength(1)
    await new Promise((resolve) => setTimeout(resolve, 400))
    expect(decodeRecoveryJournal(readFileSync(path)).entries).toHaveLength(3)
    // 비정상 종료 경로: 남은 record를 내리고 파일은 남긴다.
    writer.append([commit(4, '라')], true)
    await writer.retain()
    expect(decodeRecoveryJournal(readFileSync(path)).entries).toHaveLength(4)
    writer.append([commit(5, '마')], true)
    expect(decodeRecoveryJournal(readFileSync(path)).entries).toHaveLength(4)
  })

  test('한도를 넘으면 기록을 멈추고 최신 상태를 담지 못하는 파일을 지운다', async () => {
    const session = '3d6f4e2a-5b1c-4d7e-8f9a-0b1c2d3e4f5a'
    const stopped: Error[] = []
    const writer = new RecoveryJournalWriter(recoveryJournalDirectory(root, session), header, {
      limits: { ...RECOVERY_JOURNAL_LIMITS, maxRecords: 2 },
      onStopped: (reason) => stopped.push(reason)
    })
    writer.append([commit(1, '가'), commit(2, '나')], true)
    await writer.flush()
    writer.append([commit(3, '다')], true)
    await writer.flush()
    expect(stopped).toHaveLength(1)
    expect(writer.hasFile).toBe(false)
    expect(() => statSync(join(root, session))).toThrow()
  })
})
