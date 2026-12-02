import {
  createHwpConversionReport,
  type HwpConversionBlockerCode,
  type HwpConversionReport
} from '../../core/document/hwp_conversion'
import type {
  EditingPrepareHwpConversionRequest,
  EditingPrepareHwpConversionResult,
  EditingStartConvertedRequest,
  EditingStartConvertedResult,
  EditingStartResult
} from '../../core/editing/editing_contract'
import { documentFileName } from './document_title'
import { editingErrorStatus } from './editing_error_status'
import type { RhwpConversionResult } from './rhwp_conversion_adapter'

/**
 * 보기 중인 `.hwp`를 HWPX로 변환해 편집하기(장기 계획 6.1 1-3단계)의 renderer 쪽 순서.
 * 안내(문서를 열 때마다 한 번) → main이 원본을 다시 읽음 → 변환 worker → main 점검 → 편집 시작.
 * React·Electron을 모르게 두어 test가 가짜 preload·adapter로 상태 전환을 확인한다. 문서 글자는 상태 문구에 넣지 않는다.
 */

/** 막는 code → 상태 막대 문구. code 문자열은 사용자에게 보이지 않는다. */
export const HWP_CONVERSION_BLOCKER_MESSAGES: Record<HwpConversionBlockerCode, string> = {
  EXPORT_FAILED: 'HWPX로 바꾸지 못했습니다.',
  RELOAD_FAILED: '바꾼 HWPX를 다시 열어 확인하지 못했습니다.',
  PAGE_COUNT_CHANGED: '변환하면 쪽 수가 달라집니다.',
  CHARACTERS_MISSING: '변환하면 글자가 빠집니다.',
  BINARY_CONTENT_EMPTIED: '변환하면 그림·첨부 개체가 비게 됩니다.',
  CONTROL_OMITTED: '변환하면 일부 개체가 빠집니다.',
  HANFLOW_OPEN_FAILED: 'Han-Flow가 변환본을 열지 못했습니다.',
  HANFLOW_DIAGNOSTICS: 'Han-Flow가 변환본에서 문제를 너무 많이 찾았습니다.'
}

export function hwpConversionBlockedStatus(report: Pick<HwpConversionReport, 'blockers'>): string {
  const reasons = report.blockers.map((code) => HWP_CONVERSION_BLOCKER_MESSAGES[code] ?? '변환 점검을 통과하지 못했습니다.')
  const unique = [...new Set(reasons.length ? reasons : ['변환 점검을 통과하지 못했습니다.'])]
  return `편집을 열지 않았습니다 · ${unique.join(' ')} 원본 .hwp는 그대로입니다.`
}

/** 상단 막대 이름. 창 제목은 main이 `<이름> (변환본) - Han-Flow`로 정한다. */
export function convertedDocumentLabel(originalPath: string): string {
  return `${documentFileName(originalPath)} (변환본)`
}

/** 변환본을 저장할 때 권하는 이름(main `suggestedSaveAsPath`와 같은 규칙). */
export function convertedSaveName(originalPath: string): string {
  const name = documentFileName(originalPath)
  const stem = name.replace(/\.[^.]*$/u, '') || name
  return `${stem}.hwpx`
}

/** 복구 뒤 원본 `.hwp` 상태. main `RecoveryOriginalState`와 같은 값이다. */
export type HwpConversionOriginalState = 'match' | 'changed' | 'missing' | 'unchecked'

/** 복구 완료 상태 문구. 변환 session이면 원본 `.hwp`가 바뀌었거나 없을 때 한 마디 덧붙인다. */
export function hwpConversionRecoveryStatus(
  recoveredEdits: number,
  tornTail: boolean,
  originalState: HwpConversionOriginalState | undefined
): string {
  const tornNote = tornTail ? ' (마지막 순간의 기록 일부는 끝까지 저장되지 않아 제외)' : ''
  const originalNote = originalState === 'changed'
    ? ' · 원본 .hwp가 편집을 시작한 뒤 바뀌었습니다(복구한 내용은 그때의 변환본 기준)'
    : originalState === 'missing'
      ? ' · 원본 .hwp를 찾을 수 없습니다(옮겨졌거나 지워짐)'
      : ''
  return `편집 내용 복구 · 편집 ${recoveredEdits}개${tornNote}${originalNote} · 확인한 뒤 다른 이름으로 저장하세요`
}

export interface HwpConversionFlowDeps {
  /** 지금 보고 있는 `.hwp` 경로. */
  filePath: string
  /** 이 문서를 연 뒤 이미 안내를 확인했는지(Q6: 문서를 열 때마다 한 번). */
  noticeAccepted: boolean
  /** "HWPX로 바꿔서 편집합니다. 원본 .hwp는 바뀌지 않습니다" 안내. 확인이면 true. */
  confirmNotice(): Promise<boolean>
  prepare(request: EditingPrepareHwpConversionRequest): Promise<EditingPrepareHwpConversionResult>
  convert(bytes: Uint8Array): Promise<RhwpConversionResult>
  startConverted(request: EditingStartConvertedRequest): Promise<EditingStartConvertedResult>
  onStatus(status: string): void
  /** 기다리는 동안 다른 문서를 열었으면 false. 그러면 결과를 버린다. */
  isCurrent(): boolean
}

export type HwpConversionFlowOutcome =
  | { kind: 'cancelled'; noticeAccepted: false; status: string }
  /** 기다리는 동안 다른 문서를 열었다. `abandonedSession`이면 main이 이미 변환 session을 열어 호출한 쪽이 닫아야 한다. */
  | { kind: 'stale'; noticeAccepted: boolean; abandonedSession?: true }
  | { kind: 'blocked'; noticeAccepted: true; status: string; report: HwpConversionReport }
  | { kind: 'failed'; noticeAccepted: true; status: string }
  | {
      kind: 'started'
      noticeAccepted: true
      status: string
      result: EditingStartResult & { report: HwpConversionReport }
    }

export async function runHwpConversionEditing(deps: HwpConversionFlowDeps): Promise<HwpConversionFlowOutcome> {
  if (!deps.noticeAccepted && !(await deps.confirmNotice())) {
    return { kind: 'cancelled', noticeAccepted: false, status: '편집 시작 취소' }
  }
  if (!deps.isCurrent()) return { kind: 'stale', noticeAccepted: true }
  let stage = 'HWPX 변환'
  try {
    deps.onStatus('HWPX로 변환 준비 중…')
    const prepared = await deps.prepare({ filePath: deps.filePath })
    if (!deps.isCurrent()) return { kind: 'stale', noticeAccepted: true }
    deps.onStatus('HWPX로 변환 중…')
    const converted = await deps.convert(prepared.bytes)
    if (!deps.isCurrent()) return { kind: 'stale', noticeAccepted: true }
    if (!converted.hwpx || converted.hwpx.byteLength === 0) {
      // 내보내기 실패는 측정값으로 온다. main에 보낼 변환본이 없으니 같은 판정 규칙으로 여기서 막는다.
      const report = createHwpConversionReport(converted.measurement)
      const blocked = report.blockers.length ? report : { ...report, blockers: ['EXPORT_FAILED' as const], verdict: 'blocked' as const }
      return { kind: 'blocked', noticeAccepted: true, status: hwpConversionBlockedStatus(blocked), report: blocked }
    }
    stage = '변환본 점검'
    deps.onStatus('변환본 점검 중…')
    const started = await deps.startConverted({
      token: prepared.token,
      hwpx: converted.hwpx,
      measurement: converted.measurement
    })
    if (!deps.isCurrent()) {
      return started.outcome === 'started'
        ? { kind: 'stale', noticeAccepted: true, abandonedSession: true }
        : { kind: 'stale', noticeAccepted: true }
    }
    if (started.outcome === 'blocked') {
      return { kind: 'blocked', noticeAccepted: true, status: hwpConversionBlockedStatus(started.report), report: started.report }
    }
    const { outcome: _outcome, ...result } = started
    return {
      kind: 'started',
      noticeAccepted: true,
      status: `편집 중 · HWPX 변환본 · 저장하면 ${convertedSaveName(deps.filePath)}로 따로 저장합니다(원본 .hwp는 그대로)`,
      result
    }
  } catch (reason) {
    return { kind: 'failed', noticeAccepted: true, status: editingErrorStatus(stage, reason) ?? `${stage} 취소` }
  }
}
