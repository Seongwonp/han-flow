import { basename, dirname } from 'path'
import {
  RECOVERY_JOURNAL_LIMITS,
  type RecoveryJournalCandidate,
  type RecoveryOriginalState,
  type RecoverySourceState
} from './recovery_journal'

/*
 * 복구 대화상자 문구(Electron에 의존하지 않는 순수 함수). 버튼 순서와 응답 번호는 여기서만 정한다.
 */

export type RecoveryChoice = 'recover' | 'discard' | 'later'

export interface RecoveryDialog {
  type: 'question' | 'warning' | 'error'
  title: string
  message: string
  detail: string
  buttons: string[]
  defaultId: number
  cancelId: number
  /** 버튼 index → 선택 */
  choices: RecoveryChoice[]
}

export type RecoveryPromptReason = 'startup' | 'open' | 'crash'

function formatTime(at: number): string {
  return new Date(at).toLocaleString('ko-KR', { hour12: false })
}

/** 변환 session 기록은 복구 폴더의 변환본이 아니라 사용자가 연 원본 `.hwp`의 이름·위치를 보여 준다. */
function documentLines(candidate: RecoveryJournalCandidate): string {
  const conversion = candidate.header.conversion
  if (conversion) {
    const original = conversion.originalPath
    return `문서: ${basename(original)} (HWPX로 변환해 편집)\n위치: ${dirname(original)}`
  }
  const path = candidate.header.sourcePath
  return `문서: ${basename(path)}\n위치: ${dirname(path)}`
}

/** 기록 크기(KiB·MiB). 편집 수는 전체 기록을 해석해야 알 수 있어 [복구] 뒤 상태 막대에 알린다. */
function formatJournalSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / 1024 / 1024).toLocaleString('ko-KR', { maximumFractionDigits: 1 })} MiB`
    : `${Math.max(1, Math.ceil(bytes / 1024)).toLocaleString('ko-KR')} KiB`
}

/**
 * 변환 session의 원본 `.hwp`가 바뀌었거나 없을 때 덧붙이는 안내. 편집 기록은 복구 폴더의 변환본에 묶여 있어 복구는 막지 않는다.
 */
export function conversionOriginalNote(state: RecoveryOriginalState | undefined): string | undefined {
  if (state === 'changed') {
    return '원본 .hwp 파일이 편집을 시작한 뒤 바뀌었습니다. 편집 기록은 그때 변환한 HWPX에 묶여 있어 그대로 복구하지만, 바뀐 원본 내용은 들어가지 않습니다.'
  }
  if (state === 'missing') {
    return '원본 .hwp 파일을 찾을 수 없습니다(옮겨졌거나 이름이 바뀌었거나 지워졌습니다). 편집 기록은 그때 변환한 HWPX에 묶여 있어 그대로 복구합니다.'
  }
  return undefined
}

/**
 * 원본이 그대로일 때: [복구] [버리기] [나중에]. 변환 session은 변환본이 그대로일 때이며, 원본 `.hwp`가 바뀌었거나 없으면
 * (`originalState`) 그 사실을 함께 알리고 복구는 그대로 권한다.
 */
export function recoveryOfferDialog(
  candidate: RecoveryJournalCandidate,
  reason: RecoveryPromptReason,
  originalState?: RecoveryOriginalState
): RecoveryDialog {
  const lead = reason === 'crash'
    ? '편집 엔진이 예기치 않게 종료되었습니다. '
    : ''
  const originalNote = candidate.header.conversion ? conversionOriginalNote(originalState) : undefined
  return {
    type: 'question',
    title: '편집 내용 복구',
    message: `${lead}저장하지 않은 편집 내용이 있습니다. 복구하시겠습니까?`,
    detail: [
      documentLines(candidate),
      `마지막 변경: ${formatTime(candidate.lastChangeAt)} · 편집 기록 ${formatJournalSize(candidate.journalBytes)}`,
      ...(originalNote ? ['', originalNote] : []),
      '',
      '복구하면 원본은 그대로 두고 편집 모드에서 변경 내용을 되살립니다. 확인한 뒤 다른 이름으로 저장하세요.',
      '[나중에]를 고르면 기록을 보관했다가 이 문서를 다시 열거나 앱을 다시 시작할 때 묻습니다.'
    ].join('\n'),
    buttons: ['복구', '버리기', '나중에'],
    defaultId: 0,
    cancelId: 2,
    choices: ['recover', 'discard', 'later']
  }
}

/** 원본이 바뀌었거나 없을 때: 복구할 수 없다. [나중에] [버리기] */
export function recoveryUnavailableDialog(
  candidate: RecoveryJournalCandidate,
  state: Exclude<RecoverySourceState, 'match'>
): RecoveryDialog {
  const changed = state === 'changed'
  if (candidate.header.conversion) {
    // 변환 session 기록은 복구 폴더의 변환본에 묶인다. 다시 변환한 문서는 bytes가 달라 기록을 적용하지 않는다.
    return {
      type: 'warning',
      title: '편집 내용 복구',
      message: changed
        ? '변환본이 바뀌어 저장하지 않은 편집 내용을 복구할 수 없습니다.'
        : '변환본을 찾을 수 없어 저장하지 않은 편집 내용을 복구할 수 없습니다.',
      detail: [
        documentLines(candidate),
        `마지막 변경: ${formatTime(candidate.lastChangeAt)} · 편집 기록 ${formatJournalSize(candidate.journalBytes)}`,
        '',
        changed
          ? '편집을 시작할 때 원본 .hwp를 변환해 복구 폴더에 둔 HWPX의 크기·수정 시각·내용이 달라졌습니다.'
          : '편집을 시작할 때 원본 .hwp를 변환해 복구 폴더에 둔 HWPX가 지워졌습니다.',
        '다시 변환한 문서에는 편집 기록을 적용하지 않습니다. 원본 .hwp는 바뀌지 않았습니다.'
      ].join('\n'),
      buttons: ['나중에', '버리기'],
      defaultId: 0,
      cancelId: 0,
      choices: ['later', 'discard']
    }
  }
  return {
    type: 'warning',
    title: '편집 내용 복구',
    message: changed
      ? '원본 문서가 바뀌어 저장하지 않은 편집 내용을 복구할 수 없습니다.'
      : '원본 문서를 찾을 수 없어 저장하지 않은 편집 내용을 복구할 수 없습니다.',
    detail: [
      documentLines(candidate),
      `마지막 변경: ${formatTime(candidate.lastChangeAt)} · 편집 기록 ${formatJournalSize(candidate.journalBytes)}`,
      '',
      changed
        ? '편집을 시작한 뒤 원본 파일의 크기·수정 시각·내용이 달라졌습니다. 다른 내용의 문서에는 편집 기록을 적용하지 않습니다.'
        : '원본 파일이 옮겨졌거나 이름이 바뀌었거나 지워졌습니다. 다른 위치의 파일에는 편집 기록을 적용하지 않습니다.',
      '원본을 원래 상태·위치로 되돌릴 수 있다면 [나중에]를 고른 뒤 다시 여세요.'
    ].join('\n'),
    buttons: ['나중에', '버리기'],
    defaultId: 0,
    cancelId: 0,
    choices: ['later', 'discard']
  }
}

/** replay 실패: 기록은 격리했다. [보관] [버리기] */
export function recoveryFailedDialog(message: string, quarantinePath: string | undefined): RecoveryDialog {
  return {
    type: 'error',
    title: '편집 내용 복구',
    message: '저장하지 않은 편집 내용을 복구하지 못했습니다.',
    detail: [
      message,
      '',
      quarantinePath
        ? `편집 기록은 다시 실행하지 않도록 격리해 보관했습니다: ${quarantinePath}`
        : '편집 기록은 그대로 보관했습니다.',
      '원본 문서는 바뀌지 않았습니다.'
    ].join('\n'),
    buttons: ['보관', '버리기'],
    defaultId: 0,
    cancelId: 0,
    choices: ['later', 'discard']
  }
}

/** E2E 환경 변수 값(recover·discard·later)을 선택으로 바꾼다. 모르는 값이면 undefined(대화상자를 띄운다). */
export function recoveryChoiceFromTestValue(value: string | undefined): RecoveryChoice | undefined {
  return value === 'recover' || value === 'discard' || value === 'later' ? value : undefined
}

/**
 * 편집 중 복구 기록이 멈췄을 때 상태 막대에 계속 띄우는 안내. 한도 초과(`oversized`)는 기록 파일을 지웠고,
 * 쓰기 실패는 이미 내린 앞부분만 남았으므로 둘 다 지금부터의 편집은 비정상 종료 때 되살릴 수 없다.
 */
export function recoveryJournalStoppedMessage(reason: unknown): string {
  const oversized = Boolean(reason && typeof reason === 'object' && (reason as { reason?: unknown }).reason === 'oversized')
  return oversized
    ? `복구 기록 중단 · 편집 기록이 복구 기록 한도(${RECOVERY_JOURNAL_LIMITS.maxBytes / 1024 / 1024} MiB·${RECOVERY_JOURNAL_LIMITS.maxRecords.toLocaleString('ko-KR')}건)를 넘었습니다. 비정상 종료 때 되살릴 수 없으니 지금 저장하세요.`
    : '복구 기록 중단 · 복구 기록을 디스크에 쓰지 못했습니다. 비정상 종료 때 되살릴 수 없으니 지금 저장하세요.'
}
