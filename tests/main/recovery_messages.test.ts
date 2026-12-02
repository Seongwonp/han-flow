import { RecoveryJournalError, type RecoveryJournalCandidate } from '../../src/main/recovery_journal'
import {
  recoveryChoiceFromTestValue,
  recoveryFailedDialog,
  recoveryJournalStoppedMessage,
  recoveryOfferDialog,
  recoveryUnavailableDialog
} from '../../src/main/recovery_messages'

const candidate: RecoveryJournalCandidate = {
  sessionId: '0f8fad5b-d9cb-469f-a165-70867728950e',
  header: {
    type: 'header',
    format: 'han-flow-recovery-journal',
    version: 1,
    appVersion: '1.0.0',
    sourcePath: '/문서/보고서.hwpx',
    sourceSize: 10,
    sourceMtimeMs: 1,
    sourceSha256: 'a'.repeat(64),
    startedAt: 1
  },
  journalBytes: 3 * 1024 * 1024 + 512 * 1024,
  lastChangeAt: Date.UTC(2026, 9, 9, 3, 4, 5)
}

describe('복구 대화상자 문구', () => {
  test('원본이 그대로면 [복구][버리기][나중에]와 마지막 변경 시각·기록 크기를 보여 준다', () => {
    const dialog = recoveryOfferDialog(candidate, 'startup')
    expect(dialog.message).toBe('저장하지 않은 편집 내용이 있습니다. 복구하시겠습니까?')
    expect(dialog.buttons).toEqual(['복구', '버리기', '나중에'])
    expect(dialog.choices).toEqual(['recover', 'discard', 'later'])
    expect(dialog.choices[dialog.cancelId]).toBe('later')
    expect(dialog.detail).toContain('보고서.hwpx')
    // 편집 수는 전체 기록을 해석해야 알 수 있어 제안 단계에서는 기록 크기만 보여 준다(편집 수는 [복구] 뒤 상태 막대).
    expect(dialog.detail).toContain('편집 기록 3.5 MiB')
    expect(recoveryOfferDialog({ ...candidate, journalBytes: 300 }, 'startup').detail).toContain('편집 기록 1 KiB')
    expect(dialog.detail).toContain('마지막 변경: 2026')
    expect(recoveryOfferDialog(candidate, 'crash').message).toContain('편집 엔진이 예기치 않게 종료되었습니다.')
  })

  test('원본이 바뀌었거나 없으면 복구 단추 없이 [나중에][버리기]만 준다', () => {
    for (const state of ['changed', 'missing'] as const) {
      const dialog = recoveryUnavailableDialog(candidate, state)
      expect(dialog.choices).toEqual(['later', 'discard'])
      expect(dialog.choices).not.toContain('recover')
      expect(dialog.message).toContain('복구할 수 없습니다')
    }
    expect(recoveryUnavailableDialog(candidate, 'changed').message).toContain('바뀌어')
    expect(recoveryUnavailableDialog(candidate, 'missing').message).toContain('찾을 수 없어')
  })

  test('replay 실패는 격리 위치를 알리고 [보관][버리기]를 준다', () => {
    const dialog = recoveryFailedDialog('복구 기록 3/9번째 단계를 적용하지 못했습니다', '/data/recovery/quarantine-x')
    expect(dialog.choices).toEqual(['later', 'discard'])
    expect(dialog.detail).toContain('/data/recovery/quarantine-x')
  })

  test('복구 기록 중단 안내는 한도 초과와 쓰기 실패를 구분하고 저장을 권한다', () => {
    const oversized = recoveryJournalStoppedMessage(new RecoveryJournalError('oversized', '한도'))
    expect(oversized).toContain('복구 기록 중단')
    expect(oversized).toContain('64 MiB')
    expect(oversized).toContain('100,000건')
    expect(oversized).toContain('저장하세요')
    const failed = recoveryJournalStoppedMessage(Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }))
    expect(failed).toContain('디스크에 쓰지 못했습니다')
    expect(failed).toContain('저장하세요')
  })

  test('E2E 답은 recover·discard·later만 받는다', () => {
    expect(recoveryChoiceFromTestValue('recover')).toBe('recover')
    expect(recoveryChoiceFromTestValue('save')).toBeUndefined()
    expect(recoveryChoiceFromTestValue(undefined)).toBeUndefined()
  })
})

describe('.hwp 변환 session 복구 문구', () => {
  const converted: RecoveryJournalCandidate = {
    ...candidate,
    header: {
      ...candidate.header,
      version: 6,
      sourcePath: '/앱/recovery/0f8fad5b-d9cb-469f-a165-70867728950e/converted.hwpx',
      conversion: {
        originalPath: '/문서/계획서.hwp',
        originalSize: 20,
        originalMtimeMs: 2,
        originalSha256: 'b'.repeat(64),
        converter: '@rhwp/core',
        converterVersion: '0.9.1',
        convertedAt: 3
      }
    }
  }

  test('제안은 복구 폴더의 변환본이 아니라 원본 .hwp 이름·위치를 보여 준다', () => {
    const dialog = recoveryOfferDialog(converted, 'open', 'match')
    expect(dialog.choices).toEqual(['recover', 'discard', 'later'])
    expect(dialog.detail).toContain('문서: 계획서.hwp (HWPX로 변환해 편집)')
    expect(dialog.detail).not.toContain('converted.hwpx')
    expect(dialog.detail).not.toContain('원본 .hwp 파일이')
  })

  test('원본 .hwp가 바뀌었거나 없어도 복구를 권하고 그 사실을 알린다', () => {
    const changed = recoveryOfferDialog(converted, 'startup', 'changed')
    expect(changed.choices[changed.defaultId]).toBe('recover')
    expect(changed.detail).toContain('원본 .hwp 파일이 편집을 시작한 뒤 바뀌었습니다.')
    const missing = recoveryOfferDialog(converted, 'startup', 'missing')
    expect(missing.choices[missing.defaultId]).toBe('recover')
    expect(missing.detail).toContain('원본 .hwp 파일을 찾을 수 없습니다')
    expect(recoveryOfferDialog(converted, 'startup', 'unchecked').detail).not.toContain('원본 .hwp 파일')
    // 일반 HWPX 기록에는 원본 상태 안내를 붙이지 않는다.
    expect(recoveryOfferDialog(candidate, 'startup', 'changed').detail).not.toContain('원본 .hwp 파일')
  })

  test('변환본이 바뀌었거나 없으면 다시 변환한 문서에 적용하지 않는다고 알린다', () => {
    const changed = recoveryUnavailableDialog(converted, 'changed')
    expect(changed.message).toBe('변환본이 바뀌어 저장하지 않은 편집 내용을 복구할 수 없습니다.')
    expect(changed.choices).toEqual(['later', 'discard'])
    expect(changed.detail).toContain('다시 변환한 문서에는 편집 기록을 적용하지 않습니다.')
    expect(changed.detail).toContain('계획서.hwp')
    expect(recoveryUnavailableDialog(converted, 'missing').message).toBe(
      '변환본을 찾을 수 없어 저장하지 않은 편집 내용을 복구할 수 없습니다.'
    )
  })
})
