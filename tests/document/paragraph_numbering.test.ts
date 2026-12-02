import {
  DEFAULT_OUTLINE_KEY,
  formatParagraphNumber,
  ParagraphNumbering,
  ParagraphNumberingDefinitions
} from '../../src/core/document/paragraph_numbering'

const heads = (...patterns: Array<[string, string?, number?]>) =>
  Object.fromEntries(patterns.map(([pattern, format = 'DIGIT', start = 1], index) => [index + 1, { level: index + 1, start, format, pattern }]))

describe('문단 번호 모양', () => {
  test('번호 모양마다 한/글과 같은 글자를 쓴다', () => {
    expect(formatParagraphNumber('DIGIT', 12)).toEqual({ text: '12', known: true })
    expect(formatParagraphNumber('CIRCLED_DIGIT', 3).text).toBe('③')
    expect(formatParagraphNumber('CIRCLE_DIGIT', 3).text).toBe('③')
    expect(formatParagraphNumber('HANGUL_SYLLABLE', 15).text).toBe('가')
    expect(formatParagraphNumber('CIRCLED_HANGUL_SYLLABLE', 2).text).toBe('㉯')
    expect(formatParagraphNumber('CIRCLED_HANGUL_JAMO', 1).text).toBe('㉠')
    expect(formatParagraphNumber('CIRCLED_LATIN_SMALL', 27).text).toBe('ⓐ')
    expect(formatParagraphNumber('CIRCLED_LATIN_CAPITAL', 2).text).toBe('Ⓑ')
    expect(formatParagraphNumber('IDEOGRAPH', 4).text).toBe('四')
    expect(formatParagraphNumber('CIRCLED_IDEOGRAPH', 10).text).toBe('㊉')
    expect(formatParagraphNumber('CIRCLED_IDEOGRAPH', 11).text).toBe('11')
    expect(formatParagraphNumber('ROMAN_SMALL', 4).text).toBe('iv')
    expect(formatParagraphNumber('NO_SUCH_FORMAT', 5)).toEqual({ text: '5', known: false })
  })
})

describe('문단 번호 계수기', () => {
  const definitions: ParagraphNumberingDefinitions = {
    '1': heads(['^1.'], ['^1.^2.'], ['(^3)', 'HANGUL_SYLLABLE']),
    '2': heads(['^1)', 'CIRCLED_DIGIT', 3])
  }

  test('같은 수준을 이어 세고 상위 수준이 바뀌면 하위 수준을 처음부터 센다', () => {
    const numbering = new ParagraphNumbering(definitions)
    const next = (level: number) => numbering.next({ type: 'NUMBER', idRef: '1', level })
    expect([next(0), next(1), next(1), next(2), next(2), next(0), next(1), next(2)])
      .toEqual(['1.', '1.1.', '1.2.', '(가)', '(나)', '2.', '2.1.', '(가)'])
  })

  test('건너뛴 상위 수준은 1로 채운다', () => {
    const numbering = new ParagraphNumbering(definitions)
    expect(numbering.next({ type: 'NUMBER', idRef: '1', level: 1 })).toBe('1.1.')
  })

  test('수준 정의의 시작 번호와 번호 모양을 쓴다', () => {
    const numbering = new ParagraphNumbering(definitions)
    expect(numbering.next({ type: 'NUMBER', idRef: '2', level: 0 })).toBe('③)')
    expect(numbering.next({ type: 'NUMBER', idRef: '2', level: 0 })).toBe('④)')
  })

  test('개요와 번호 문단이 같은 번호 정의를 가리키면 계수기 하나를 같이 쓴다', () => {
    const numbering = new ParagraphNumbering(definitions)
    expect(numbering.next({ type: 'OUTLINE', idRef: '0', level: 0 }, '1')).toBe('1.')
    expect(numbering.next({ type: 'NUMBER', idRef: '1', level: 0 })).toBe('2.')
    expect(numbering.next({ type: 'OUTLINE', idRef: '0', level: 1 }, '1')).toBe('2.1.')
  })

  test('처음 쓰는 번호 정의는 바로 앞 번호의 상위 수준 셈을 물려받는다', () => {
    const numbering = new ParagraphNumbering({ ...definitions, '3': heads(['^1.'], ['^1-^2']) })
    numbering.next({ type: 'NUMBER', idRef: '1', level: 0 })
    numbering.next({ type: 'NUMBER', idRef: '1', level: 0 })
    expect(numbering.next({ type: 'NUMBER', idRef: '3', level: 1 })).toBe('2-1')
  })

  test('^n은 수준 경로, ^N은 경로 뒤에 마침표를 붙인다', () => {
    const numbering = new ParagraphNumbering({ '4': heads(['^N'], ['^n', 'HANGUL_SYLLABLE'], ['^N']) })
    const next = (level: number) => numbering.next({ type: 'NUMBER', idRef: '4', level })
    expect([next(0), next(1), next(2), next(1)]).toEqual(['1.', '1.1', '1.1.1.', '1.2'])
  })

  test('정의가 없는 개요는 한/글 기본 개요 모양(^N)으로 센다', () => {
    const numbering = new ParagraphNumbering({})
    expect(numbering.next({ type: 'OUTLINE', idRef: '0', level: 0 })).toBe('1.')
    expect(numbering.next({ type: 'OUTLINE', idRef: '0', level: 1 }, '9')).toBe('1.1.')
    expect(numbering.next({ type: 'OUTLINE', idRef: '0', level: 0 })).toBe('2.')
    expect(DEFAULT_OUTLINE_KEY).toBe('#default-outline')
  })

  test('정의가 없는 번호 문단과 번호 모양 글자가 빈 수준은 번호를 쓰지 않는다', () => {
    const numbering = new ParagraphNumbering({ '5': heads(['^1.'], ['']) })
    expect(numbering.next({ type: 'NUMBER', idRef: '99', level: 0 })).toBeUndefined()
    expect(numbering.next({ type: 'NUMBER', idRef: '5', level: 1 })).toBeUndefined()
    expect(numbering.next({ type: 'NONE', idRef: '0', level: 0 })).toBeUndefined()
  })

  test('^: 는 열째 수준이다', () => {
    const tenth = Object.fromEntries(Array.from({ length: 10 }, (_, index) => [index + 1, { level: index + 1, start: 1, format: 'DIGIT', pattern: '^:' }]))
    const numbering = new ParagraphNumbering({ '6': tenth })
    expect(numbering.next({ type: 'NUMBER', idRef: '6', level: 9 })).toBe('1')
  })

  test('모르는 번호 모양은 숫자로 쓰고 개수를 센다', () => {
    const numbering = new ParagraphNumbering({ '7': heads(['^1.', 'SOMETHING_NEW']) })
    expect(numbering.next({ type: 'NUMBER', idRef: '7', level: 0 })).toBe('1.')
    expect(numbering.unknownFormats).toBe(1)
  })
})
