import { formatNoteNumber } from './note_number'

/**
 * 문단 머리 번호(개요·번호 문단) 계수기. 한/글은 번호 글자를 본문에 저장하지 않고 header의 번호 정의(`hh:numbering`의
 * 수준별 `hh:paraHead`)로 매번 펼친다. 규칙(rhwp 0.9 계열 `layout`·`utils`의 번호 계산과 한/글 PDF 대조로 확인):
 *
 * - 계수기 열쇠는 번호 정의 id 하나다. 개요 문단(구역의 개요 번호 정의)과 번호 문단이 같은 id를 가리키면 셈을 같이 쓴다.
 * - 한 수준을 세면 그보다 아래 수준은 처음부터 센다. 아직 세지 않은 위 수준은 1로 채운다.
 * - 처음 쓰는 번호 정의는 바로 앞에 센 번호 정의에서 지금 수준보다 위 수준의 셈을 물려받는다. 전에 쓴 정의로 돌아오면
 *   그때의 셈을 이어 간다.
 * - 번호 모양 글자의 `^1`~`^9`·`^:`(열째 수준)은 그 수준의 번호(그 수준 정의의 시작 번호·번호 모양)로, `^n`은 수준 경로
 *   (`1.2.3`, 늘 숫자), `^N`은 경로 뒤에 마침표를 붙인 것으로 바꾼다.
 * - 정의가 없는 개요는 한/글 기본 개요 모양(모든 수준 `^N`)을 쓴다.
 * - 번호 값 = 수준 정의의 시작 번호 − 1 + 셈.
 */

export const MAX_HEAD_LEVEL = 10

/** 번호 정의 한 수준. level은 1부터. */
export interface ParaHeadDefinition {
  level: number
  start: number
  format: string
  pattern: string
}

/** 번호 정의 id → 수준(1부터) → 정의. */
export type ParagraphNumberingDefinitions = Record<string, Record<number, ParaHeadDefinition>>

export interface ParagraphHeadingRef {
  type: string
  idRef: string
  /** 0부터. */
  level: number
}

export const DEFAULT_OUTLINE_KEY = '#default-outline'

const DEFAULT_OUTLINE: Record<number, ParaHeadDefinition> = Object.fromEntries(
  Array.from({ length: MAX_HEAD_LEVEL }, (_, index) => [index + 1, { level: index + 1, start: 1, format: 'DIGIT', pattern: '^N' }])
)

const CIRCLED_HANGUL_SYLLABLES = '㉮㉯㉰㉱㉲㉳㉴㉵㉶㉷㉸㉹㉺㉻'
const CIRCLED_HANGUL_JAMO = '㉠㉡㉢㉣㉤㉥㉦㉧㉨㉩㉪㉫㉬㉭'
const CIRCLED_LATIN_SMALL = 'ⓐⓑⓒⓓⓔⓕⓖⓗⓘⓙⓚⓛⓜⓝⓞⓟⓠⓡⓢⓣⓤⓥⓦⓧⓨⓩ'
const CIRCLED_LATIN_CAPITAL = 'ⒶⒷⒸⒹⒺⒻⒼⒽⒾⒿⓀⓁⓂⓃⓄⓅⓆⓇⓈⓉⓊⓋⓌⓍⓎⓏ'
const CIRCLED_IDEOGRAPHS = '㊀㊁㊂㊃㊄㊅㊆㊇㊈㊉'
// 실제 문서에 나오는 다른 이름: `CIRCLE_DIGIT`(오타), `IDEOGRAPH`(한자 숫자).
const FORMAT_ALIASES: Record<string, string> = { CIRCLE_DIGIT: 'CIRCLED_DIGIT', IDEOGRAPH: 'HANJA_DIGIT' }
const KNOWN_NOTE_FORMATS = new Set([
  'DIGIT', 'CIRCLED_DIGIT', 'ROMAN_CAPITAL', 'ROMAN_SMALL', 'LATIN_CAPITAL', 'LATIN_SMALL', 'HANGUL_SYLLABLE', 'HANGUL_JAMO', 'HANJA_DIGIT'
])

const cyclic = (characters: string, value: number) => {
  const list = [...characters]
  return list[(value - 1) % list.length]
}

/** 번호 하나를 번호 모양으로 쓴다. 모르는 모양은 숫자로 쓰고 known=false. */
export function formatParagraphNumber(format: string, value: number): { text: string; known: boolean } {
  const upper = (format || 'DIGIT').toUpperCase()
  const kind = FORMAT_ALIASES[upper] ?? upper
  if (!(value >= 1)) return { text: String(value), known: true }
  switch (kind) {
    case 'CIRCLED_HANGUL_SYLLABLE': return { text: cyclic(CIRCLED_HANGUL_SYLLABLES, value), known: true }
    case 'CIRCLED_HANGUL_JAMO': return { text: cyclic(CIRCLED_HANGUL_JAMO, value), known: true }
    case 'CIRCLED_LATIN_SMALL': return { text: cyclic(CIRCLED_LATIN_SMALL, value), known: true }
    case 'CIRCLED_LATIN_CAPITAL': return { text: cyclic(CIRCLED_LATIN_CAPITAL, value), known: true }
    case 'CIRCLED_IDEOGRAPH': return { text: value <= CIRCLED_IDEOGRAPHS.length ? [...CIRCLED_IDEOGRAPHS][value - 1] : String(value), known: true }
    case 'ROMAN_CAPITAL':
    case 'ROMAN_SMALL':
      return { text: formatNoteNumber(kind, Math.min(value, 3999)), known: true }
  }
  if (KNOWN_NOTE_FORMATS.has(kind)) return { text: formatNoteNumber(kind, value), known: true }
  return { text: String(value), known: false }
}

const LEVEL_TOKEN = /\^([1-9:nN])/gu

export class ParagraphNumbering {
  private readonly counts = new Map<string, number[]>()
  private last: number[] | undefined
  /** 모르는 번호 모양을 숫자로 쓴 횟수(진단용). */
  unknownFormats = 0

  constructor(private readonly definitions: ParagraphNumberingDefinitions) {}

  /**
   * 번호 문단 하나를 세고 번호 글자를 돌려준다. 글머리표·번호 없음·정의 없는 번호 문단은 undefined.
   * `outlineId`는 그 문단이 든 구역의 개요 번호 정의 id(`hp:secPr outlineShapeIDRef`).
   */
  next(heading: ParagraphHeadingRef | undefined, outlineId?: string): string | undefined {
    if (!heading) return undefined
    const type = heading.type.toUpperCase()
    let key: string
    let heads: Record<number, ParaHeadDefinition> | undefined
    if (type === 'OUTLINE') {
      const defined = outlineId !== undefined ? this.definitions[outlineId] : undefined
      const usable = defined && Object.keys(defined).length ? defined : undefined
      key = usable ? outlineId! : DEFAULT_OUTLINE_KEY
      heads = usable ?? DEFAULT_OUTLINE
    } else if (type === 'NUMBER') {
      key = heading.idRef
      heads = this.definitions[key]
      if (!heads || !Object.keys(heads).length) return undefined
    } else {
      return undefined
    }
    const level = Math.max(0, Math.min(Number.isFinite(heading.level) ? heading.level : 0, MAX_HEAD_LEVEL - 1))
    let counts = this.counts.get(key)
    if (!counts) {
      counts = new Array<number>(MAX_HEAD_LEVEL).fill(0)
      if (this.last) for (let upper = 0; upper < level; upper += 1) counts[upper] = this.last[upper]
      this.counts.set(key, counts)
    }
    counts[level] += 1
    for (let upper = 0; upper < level; upper += 1) if (counts[upper] === 0) counts[upper] = 1
    for (let lower = level + 1; lower < MAX_HEAD_LEVEL; lower += 1) counts[lower] = 0
    this.last = counts
    const head = heads[level + 1]
    if (!head?.pattern) return undefined
    const current = counts
    const number = (index: number, digits = false) => {
      const tokenHead = heads![index + 1]
      const start = tokenHead?.start ?? 1
      const result = formatParagraphNumber(digits || !tokenHead ? 'DIGIT' : tokenHead.format, start - 1 + Math.max(current[index], 1))
      if (!result.known) this.unknownFormats += 1
      return result.text
    }
    return head.pattern.replace(LEVEL_TOKEN, (_, token: string) => {
      if (token === 'n' || token === 'N') {
        const path = Array.from({ length: level + 1 }, (_, index) => number(index, true)).join('.')
        return token === 'N' ? `${path}.` : path
      }
      return number(token === ':' ? 9 : Number(token) - 1)
    })
  }
}
