/* 찾아 바꾸기 결과 요약(renderer·main·코어가 함께 쓴다). 편집 코어 모듈을 끌어오지 않는다. */

export type ReplaceSkipReason = 'MULTI_RUN' | 'PARAGRAPH_HAS_OBJECT' | 'READ_ONLY' | 'TRANSACTION_LIMIT'

/** 상태 막대에 쓰는 건너뛴 사유. 순서가 표시 순서다. */
export const REPLACE_SKIP_REASON_LABELS: Readonly<Record<ReplaceSkipReason, string>> = {
  MULTI_RUN: '여러 글자 묶음에 걸침',
  PARAGRAPH_HAS_OBJECT: '개체가 든 문단',
  READ_ONLY: '편집할 수 없는 곳',
  TRANSACTION_LIMIT: '한 번에 바꿀 수 있는 수 초과'
}

export const MAX_FIND_QUERY_LENGTH = 1_000

export type ReplaceSkipCounts = Partial<Record<ReplaceSkipReason, number>>

export interface ReplaceSummary {
  found: number
  replaced: number
  skipped: number
  reasons: ReplaceSkipCounts
}

/** 건너뛴 사유 목록. 예: `여러 글자 묶음에 걸침 2, 개체가 든 문단 1` */
export function formatSkipReasons(reasons: ReplaceSkipCounts): string {
  return (Object.keys(REPLACE_SKIP_REASON_LABELS) as ReplaceSkipReason[])
    .filter((reason) => (reasons[reason] ?? 0) > 0)
    .map((reason) => `${REPLACE_SKIP_REASON_LABELS[reason]} ${reasons[reason]}`)
    .join(', ')
}

/** 상태 막대 문구. 예: `바꿈 3 · 건너뜀 2(여러 글자 묶음에 걸침 2)` */
export function formatReplaceSummary(summary: Pick<ReplaceSummary, 'replaced' | 'skipped' | 'reasons'>): string {
  const reasons = formatSkipReasons(summary.reasons)
  return `바꿈 ${summary.replaced} · 건너뜀 ${summary.skipped}${reasons ? `(${reasons})` : ''}`
}
