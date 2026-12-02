import {
  characterCensus,
  createHwpConversionReport,
  DEFAULT_HWP_CONVERSION_THRESHOLDS,
  diffCharacterCensus,
  evaluateHwpConversion,
  HwpConversionMeasurement,
  parseContentLoss
} from '../../src/core/document/hwp_conversion'

const lossJson = (losses: unknown[], extra: Record<string, unknown> = {}) =>
  JSON.stringify({ schemaVersion: 1, outputFormat: 'hwpx', count: losses.length, losses, ...extra })

const census = (...pages: string[]) => pages.map((page) => characterCensus(page))

/** 두 쪽, 글자 그대로, 손실 없음, Han-Flow도 진단 없이 연 변환. */
function measurement(overrides: Partial<HwpConversionMeasurement> = {}): HwpConversionMeasurement {
  const before = census('가나다', '라마')
  return {
    rhwpVersion: '0.9.1',
    sourceBytes: 1000,
    outputBytes: 2000,
    exportMs: 12,
    exportOk: true,
    reloadOk: true,
    pagesBefore: 2,
    pagesAfter: 2,
    characters: diffCharacterCensus(before, census('가나다', '라마')),
    contentLoss: parseContentLoss(lossJson([])),
    hanflow: { ok: true, diagnostics: 0, characters: 5 },
    ...overrides
  }
}

describe('글자 census', () => {
  test('공백은 세지 않고 글자마다 개수를 센다', () => {
    const counts = characterCensus(' 가 가\n나\t 다　')
    expect(Object.fromEntries(counts)).toEqual({ 가: 2, 나: 1, 다: 1 })
  })

  test('쪽마다 빠진 글자와 더 생긴 글자를 따로 세고 문서 전체는 쪽을 합쳐 비교한다', () => {
    const diff = diffCharacterCensus(census('가나다', '라마'), census('가나', '다라마바'))
    expect(diff.pages).toEqual([
      { before: 3, after: 2, missing: 1, extra: 0 },
      { before: 2, after: 4, missing: 0, extra: 2 }
    ])
    expect(diff).toMatchObject({ before: 5, after: 6, missing: 0, extra: 1 })
  })

  test('쪽 수가 다르면 없는 쪽은 빈 쪽으로 본다', () => {
    const diff = diffCharacterCensus(census('가나', '다'), census('', '가나', '다'))
    expect(diff.pages).toEqual([
      { before: 2, after: 0, missing: 2, extra: 0 },
      { before: 1, after: 2, missing: 1, extra: 2 },
      { before: 0, after: 1, missing: 0, extra: 1 }
    ])
    expect(diff).toMatchObject({ before: 3, after: 3, missing: 0, extra: 0 })
  })

  test('같은 글자가 여러 번이면 개수 차이만큼 센다', () => {
    const diff = diffCharacterCensus(census('가가가나'), census('가나나'))
    expect(diff.pages[0]).toEqual({ before: 4, after: 3, missing: 2, extra: 1 })
  })
})

describe('contentLoss 읽기', () => {
  test('손실 없는 보고서', () => {
    expect(parseContentLoss(lossJson([]))).toEqual({
      readable: true,
      schemaVersion: 1,
      count: 0,
      byCode: { binaryContentEmptied: 0, controlOmitted: 0, metadataReduced: 0 },
      unknownEntries: 0
    })
  })

  test('code별로 세고 문서 경로나 설명은 남기지 않는다', () => {
    const parsed = parseContentLoss(lossJson([
      { code: 'binaryContentEmptied', subject: 'binaryData', path: 'BinData/BIN0001.png', reason: 'resourceReadFailedOrLimitExceeded', resourceId: 1 },
      { code: 'metadataReduced', subject: 'fieldParameters', path: '비밀 문서 설명', reason: 'unsupportedByOutputFormat' },
      { code: 'metadataReduced', subject: 'fieldParameters', path: 'META-INF/rhwp-text-clips.json', reason: 'unsupportedByOutputFormat' }
    ]))
    expect(parsed).toMatchObject({ readable: true, count: 3, byCode: { binaryContentEmptied: 1, controlOmitted: 0, metadataReduced: 2 } })
    expect(JSON.stringify(parsed)).not.toContain('비밀')
    expect(JSON.stringify(parsed)).not.toContain('BinData')
  })

  test.each([
    ['JSON이 아님', '{not json'],
    ['빈 문자열', ''],
    ['객체가 아님', '[1,2]'],
    ['null', 'null'],
    ['모르는 schemaVersion', JSON.stringify({ schemaVersion: 2, outputFormat: 'hwpx', count: 0, losses: [] })],
    ['schemaVersion 없음', JSON.stringify({ outputFormat: 'hwpx', count: 0, losses: [] })],
    ['다른 출력 형식', JSON.stringify({ schemaVersion: 1, outputFormat: 'hwp', count: 0, losses: [] })],
    ['losses가 배열이 아님', JSON.stringify({ schemaVersion: 1, outputFormat: 'hwpx', count: 0, losses: {} })],
    ['count와 항목 수가 다름', JSON.stringify({ schemaVersion: 1, outputFormat: 'hwpx', count: 2, losses: [] })],
    ['항목이 객체가 아님', lossJson(['binaryContentEmptied'])],
    ['모르는 code', lossJson([{ code: 'textDropped' }])]
  ])('%s이면 예외 없이 읽을 수 없음으로 둔다', (_name, json) => {
    const parsed = parseContentLoss(json)
    expect(parsed.readable).toBe(false)
  })

  test('null·undefined도 읽을 수 없음으로 둔다', () => {
    expect(parseContentLoss(null).readable).toBe(false)
    expect(parseContentLoss(undefined).readable).toBe(false)
  })

  test('모르는 code가 섞여도 아는 code는 센다', () => {
    const parsed = parseContentLoss(lossJson([{ code: 'textDropped' }, { code: 'binaryContentEmptied' }]))
    expect(parsed).toMatchObject({ readable: false, unknownEntries: 1, byCode: { binaryContentEmptied: 1 } })
  })

  test('모르는 schemaVersion이어도 losses 안의 아는 code는 센다', () => {
    const parsed = parseContentLoss(JSON.stringify({ schemaVersion: 9, outputFormat: 'hwpx', count: 1, losses: [{ code: 'binaryContentEmptied' }] }))
    expect(parsed).toMatchObject({ readable: false, schemaVersion: 9, byCode: { binaryContentEmptied: 1 } })
  })
})

describe('변환 판정', () => {
  test('문제가 없으면 ok, blocker·note 없음', () => {
    expect(evaluateHwpConversion(measurement())).toEqual({ verdict: 'ok', blockers: [], notes: [] })
  })

  test('EXPORT_FAILED: 변환이 실패하면 다른 점검 없이 막는다', () => {
    const result = evaluateHwpConversion(measurement({
      exportOk: false, reloadOk: false, outputBytes: null, pagesAfter: null, characters: null, contentLoss: null, hanflow: null
    }))
    expect(result).toEqual({ verdict: 'blocked', blockers: ['EXPORT_FAILED'], notes: [] })
  })

  test('RELOAD_FAILED: 변환본을 rhwp로 다시 열지 못하면 막는다', () => {
    const result = evaluateHwpConversion(measurement({ reloadOk: false, pagesAfter: null, characters: null }))
    expect(result).toEqual({ verdict: 'blocked', blockers: ['RELOAD_FAILED'], notes: [] })
  })

  test('PAGE_COUNT_CHANGED: 쪽 수가 바뀌면 기본으로 막는다', () => {
    const result = evaluateHwpConversion(measurement({
      pagesAfter: 3,
      characters: diffCharacterCensus(census('가나다', '라마'), census('', '가나다', '라마'))
    }))
    expect(result.verdict).toBe('blocked')
    expect(result.blockers).toEqual(['PAGE_COUNT_CHANGED'])
  })

  test('쪽 수 변화를 note로 낮추면 글자가 다 있을 때 편집을 연다', () => {
    const result = evaluateHwpConversion(measurement({
      pagesAfter: 3,
      characters: diffCharacterCensus(census('가나다', '라마'), census('', '가나다', '라마'))
    }), { pageCountChange: 'note' })
    expect(result).toEqual({ verdict: 'ok', blockers: [], notes: ['PAGE_COUNT_CHANGED', 'PAGE_CHARACTERS_SHIFTED'] })
  })

  test('쪽 수 변화를 note로 낮춰도 문서 전체에서 글자가 빠지면 막는다', () => {
    const result = evaluateHwpConversion(measurement({
      pagesAfter: 3,
      characters: diffCharacterCensus(census('가나다', '라마'), census('', '가나', '라마'))
    }), { pageCountChange: 'note' })
    expect(result.blockers).toEqual(['CHARACTERS_MISSING'])
    expect(result.notes).toContain('PAGE_COUNT_CHANGED')
  })

  test('CHARACTERS_MISSING: 쪽 수가 같으면 쪽마다 빠진 글자를 본다', () => {
    const result = evaluateHwpConversion(measurement({
      characters: diffCharacterCensus(census('가나다', '라마'), census('가나', '다라마'))
    }))
    expect(result).toEqual({ verdict: 'blocked', blockers: ['CHARACTERS_MISSING'], notes: [] })
  })

  test('문서 전체로 보게 하면 쪽 사이 이동은 note만 남긴다', () => {
    const result = evaluateHwpConversion(measurement({
      characters: diffCharacterCensus(census('가나다', '라마'), census('가나', '다라마'))
    }), { characterCheck: 'document' })
    expect(result).toEqual({ verdict: 'ok', blockers: [], notes: ['PAGE_CHARACTERS_SHIFTED'] })
  })

  test('CHARACTERS_MISSING: 문서 전체에서 빠진 글자', () => {
    const result = evaluateHwpConversion(measurement({
      characters: diffCharacterCensus(census('가나다', '라마'), census('가나다', '라'))
    }), { characterCheck: 'document' })
    expect(result.blockers).toEqual(['CHARACTERS_MISSING'])
  })

  test('빠진 글자 허용치를 올리면 그만큼은 막지 않는다', () => {
    const result = evaluateHwpConversion(measurement({
      characters: diffCharacterCensus(census('가나다', '라마'), census('가나다', '라'))
    }), { thresholds: { maxMissingCharacters: 1 } })
    expect(result.verdict).toBe('ok')
  })

  test('글자 census가 없으면 CHARACTERS_MISSING으로 막는다', () => {
    expect(evaluateHwpConversion(measurement({ characters: null })).blockers).toEqual(['CHARACTERS_MISSING'])
  })

  test('BINARY_CONTENT_EMPTIED: 그림·OLE가 비면 막는다', () => {
    const result = evaluateHwpConversion(measurement({ contentLoss: parseContentLoss(lossJson([{ code: 'binaryContentEmptied' }])) }))
    expect(result).toEqual({ verdict: 'blocked', blockers: ['BINARY_CONTENT_EMPTIED'], notes: [] })
  })

  test('CONTROL_OMITTED: 빠진 개체가 보고되면 막는다', () => {
    const result = evaluateHwpConversion(measurement({ contentLoss: parseContentLoss(lossJson([{ code: 'controlOmitted' }])) }))
    expect(result.blockers).toEqual(['CONTROL_OMITTED'])
  })

  test('HANFLOW_OPEN_FAILED: Han-Flow가 열지 못하거나 열어 보지 않았으면 막는다', () => {
    expect(evaluateHwpConversion(measurement({ hanflow: { ok: false, diagnostics: 0, characters: 0 } })).blockers).toEqual(['HANFLOW_OPEN_FAILED'])
    expect(evaluateHwpConversion(measurement({ hanflow: null })).blockers).toEqual(['HANFLOW_OPEN_FAILED'])
  })

  test('HANFLOW_DIAGNOSTICS: 진단이 하나라도 있으면 막는다', () => {
    const result = evaluateHwpConversion(measurement({ hanflow: { ok: true, diagnostics: 2, characters: 5 } }))
    expect(result).toEqual({ verdict: 'blocked', blockers: ['HANFLOW_DIAGNOSTICS'], notes: [] })
  })

  test('HANFLOW_PLACEHOLDERS: 개체 자리 표시 진단만 있으면 막지 않고 알린다', () => {
    const only = evaluateHwpConversion(measurement({ hanflow: { ok: true, diagnostics: 3, placeholderDiagnostics: 3, characters: 5 } }))
    expect(only).toEqual({ verdict: 'ok', blockers: [], notes: ['HANFLOW_PLACEHOLDERS'] })
    const mixed = evaluateHwpConversion(measurement({ hanflow: { ok: true, diagnostics: 3, placeholderDiagnostics: 2, characters: 5 } }))
    expect(mixed).toEqual({ verdict: 'blocked', blockers: ['HANFLOW_DIAGNOSTICS'], notes: ['HANFLOW_PLACEHOLDERS'] })
  })

  test('CHARACTER_COUNT_DIFFERS: Han-Flow와 rhwp 글자 수 차이는 note', () => {
    const result = evaluateHwpConversion(measurement({ hanflow: { ok: true, diagnostics: 0, characters: 7 } }))
    expect(result).toEqual({ verdict: 'ok', blockers: [], notes: ['CHARACTER_COUNT_DIFFERS'] })
    expect(evaluateHwpConversion(measurement({ hanflow: { ok: true, diagnostics: 0, characters: 7 } }), {
      thresholds: { maxCharacterCountDifference: 2 }
    }).notes).toEqual([])
  })

  test('RHWP_METADATA_REDUCED: rhwp 내부 정보 축소는 note', () => {
    const result = evaluateHwpConversion(measurement({ contentLoss: parseContentLoss(lossJson([{ code: 'metadataReduced' }])) }))
    expect(result).toEqual({ verdict: 'ok', blockers: [], notes: ['RHWP_METADATA_REDUCED'] })
  })

  test('VIEW_EDIT_PAGE_COUNT_DIFFERS: 보기 쪽 수와 편집 조판 쪽 수가 다르면 note', () => {
    const result = evaluateHwpConversion(measurement({ hanflow: { ok: true, diagnostics: 0, characters: 5, layoutPages: 3 } }))
    expect(result).toEqual({ verdict: 'ok', blockers: [], notes: ['VIEW_EDIT_PAGE_COUNT_DIFFERS'] })
    expect(evaluateHwpConversion(measurement({ hanflow: { ok: true, diagnostics: 0, characters: 5, layoutPages: 2 } })).notes).toEqual([])
  })

  test('CONTENT_LOSS_UNREADABLE: 손실 보고서를 읽지 못하면 note', () => {
    expect(evaluateHwpConversion(measurement({ contentLoss: parseContentLoss('{broken') }))).toEqual({
      verdict: 'ok', blockers: [], notes: ['CONTENT_LOSS_UNREADABLE']
    })
    expect(evaluateHwpConversion(measurement({ contentLoss: null })).notes).toEqual(['CONTENT_LOSS_UNREADABLE'])
  })

  test('읽지 못한 보고서에 든 아는 손실 code도 막는다', () => {
    const result = evaluateHwpConversion(measurement({ contentLoss: parseContentLoss(lossJson([{ code: 'x' }, { code: 'binaryContentEmptied' }])) }))
    expect(result).toEqual({ verdict: 'blocked', blockers: ['BINARY_CONTENT_EMPTIED'], notes: ['CONTENT_LOSS_UNREADABLE'] })
  })

  test('여러 사유는 정해진 순서로 모두 남긴다', () => {
    const result = evaluateHwpConversion(measurement({
      pagesAfter: 3,
      characters: diffCharacterCensus(census('가나다', '라마'), census('', '가나다', '라')),
      contentLoss: parseContentLoss(lossJson([{ code: 'metadataReduced' }, { code: 'binaryContentEmptied' }])),
      hanflow: { ok: true, diagnostics: 1, characters: 9, layoutPages: 4 }
    }))
    expect(result.blockers).toEqual(['PAGE_COUNT_CHANGED', 'CHARACTERS_MISSING', 'BINARY_CONTENT_EMPTIED', 'HANFLOW_DIAGNOSTICS'])
    expect(result.notes).toEqual(['CHARACTER_COUNT_DIFFERS', 'RHWP_METADATA_REDUCED', 'VIEW_EDIT_PAGE_COUNT_DIFFERS'])
  })

  test('기본 허용치는 0이다', () => {
    expect(DEFAULT_HWP_CONVERSION_THRESHOLDS).toEqual({
      maxMissingCharacters: 0, maxHanflowDiagnostics: 0, maxCharacterCountDifference: 0
    })
  })
})

describe('변환 보고서', () => {
  test('측정값과 판정, 글자 수 차이를 함께 담고 문서 글자는 담지 않는다', () => {
    const report = createHwpConversionReport(measurement({ hanflow: { ok: true, diagnostics: 0, characters: 2 } }))
    expect(report).toMatchObject({ verdict: 'ok', notes: ['CHARACTER_COUNT_DIFFERS'], characterCountDifference: -3 })
    expect(report.measurement.rhwpVersion).toBe('0.9.1')
    expect(JSON.stringify(report)).not.toMatch(/[가-힣]/)
  })

  test('글자 수를 비교할 수 없으면 차이는 null', () => {
    expect(createHwpConversionReport(measurement({ hanflow: null })).characterCountDifference).toBeNull()
  })
})
