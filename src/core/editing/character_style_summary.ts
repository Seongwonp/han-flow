/* 여러 run 글자 모양 적용 결과 요약(renderer·main·코어가 함께 쓴다). 편집 코어 모듈을 끌어오지 않는다. */

export type CharacterStyleSkipReason = 'OBJECT_TEXT' | 'PARAGRAPH_HAS_OBJECT' | 'READ_ONLY'

/** 상태 막대에 쓰는 건너뛴 사유. 순서가 표시 순서다. */
export const CHARACTER_STYLE_SKIP_REASON_LABELS: Readonly<Record<CharacterStyleSkipReason, string>> = {
  OBJECT_TEXT: '표·글상자 안 글자',
  PARAGRAPH_HAS_OBJECT: '개체가 든 문단',
  READ_ONLY: '편집할 수 없는 곳'
}

export type CharacterStyleSkipCounts = Partial<Record<CharacterStyleSkipReason, number>>

export interface CharacterStyleSummary {
  /** 글자 모양 command를 만든 `hp:t` 수 */
  applied: number
  /** 건너뛴 `hp:t` 수 */
  skipped: number
  reasons: CharacterStyleSkipCounts
}

/** 예: `건너뜀 2(개체가 든 문단 1, 편집할 수 없는 곳 1)`. 건너뛴 것이 없으면 빈 문자열. */
export function formatCharacterStyleSkips(summary: Pick<CharacterStyleSummary, 'skipped' | 'reasons'>): string {
  if (!summary.skipped) return ''
  const reasons = (Object.keys(CHARACTER_STYLE_SKIP_REASON_LABELS) as CharacterStyleSkipReason[])
    .filter((reason) => (summary.reasons[reason] ?? 0) > 0)
    .map((reason) => `${CHARACTER_STYLE_SKIP_REASON_LABELS[reason]} ${summary.reasons[reason]}`)
    .join(', ')
  return `건너뜀 ${summary.skipped}${reasons ? `(${reasons})` : ''}`
}
