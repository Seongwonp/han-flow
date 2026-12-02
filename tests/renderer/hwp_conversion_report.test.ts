import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createHwpConversionReport, parseContentLoss } from '../../src/core/document/hwp_conversion'
import {
  HWP_CONVERSION_NOTE_MESSAGES,
  hwpConversionReportSections,
  viewEditPageCountNotice
} from '../../src/renderer/src/hwp_conversion_report'
import { HwpConversionReportPanel, ViewerStatusBar } from '../../src/renderer/src/ViewerShell'

// 문서 글자는 담지 않고 수치만 담은 보고서 fixture.
const report = createHwpConversionReport({
  rhwpVersion: '0.9.1',
  sourceBytes: 2048,
  outputBytes: 4096,
  exportMs: 37,
  exportOk: true,
  reloadOk: true,
  pagesBefore: 3,
  pagesAfter: 3,
  characters: {
    before: 120,
    after: 120,
    missing: 0,
    extra: 0,
    pages: [
      { before: 40, after: 41, missing: 0, extra: 1 },
      { before: 40, after: 39, missing: 1, extra: 0 },
      { before: 40, after: 40, missing: 0, extra: 0 }
    ]
  },
  contentLoss: parseContentLoss(JSON.stringify({
    schemaVersion: 1,
    outputFormat: 'hwpx',
    count: 2,
    losses: [{ code: 'metadataReduced' }, { code: 'metadataReduced' }]
  })),
  hanflow: { ok: true, diagnostics: 2, placeholderDiagnostics: 2, characters: 118 }
}, { characterCheck: 'document' })

const statusBarBase = {
  hasDocument: true,
  title: '',
  pageCount: 3,
  formatLabel: 'HWPX',
  editing: { sessionId: 's1', revision: 0, savedRevision: 0, canUndo: false, canRedo: false, isDirty: false },
  editingStatusText: '편집 중',
  editingStatusClass: '',
  editingSelectionNotice: null,
  backgroundError: null,
  hasEffectiveDocument: true,
  substitutionCount: 0,
  overflowPages: [],
  virtualized: false,
  pdfStatus: null
}

describe('변환 보고서', () => {
  test('우리 점검을 먼저, 알림은 쉬운 말로, rhwp 자체 보고는 마지막에 참고용으로 보여 준다', () => {
    expect(report.verdict).toBe('ok')
    const sections = hwpConversionReportSections(report, 4)
    expect(sections.map((section) => section.heading)).toEqual([
      'Han-Flow 점검',
      '알림',
      'rhwp 자체 보고 (참고용 · 내용이 빠지지 않았다는 증거가 아닙니다)'
    ])
    const [own, notes, rhwp] = sections
    expect(own.lines).toEqual([
      '쪽 수: 원본 보기 3쪽 → 변환본 3쪽 · Han-Flow 편집 4쪽',
      '빠진 글자: 0 / 120자 (공백 제외)',
      'Han-Flow 열기: 열림 · 진단 2건',
      '자리 표시 개체: 2개',
      'Han-Flow가 센 글자: 118자 (변환본과 차이 -2)'
    ])
    expect(notes.lines).toEqual([
      HWP_CONVERSION_NOTE_MESSAGES.PAGE_CHARACTERS_SHIFTED,
      HWP_CONVERSION_NOTE_MESSAGES.CHARACTER_COUNT_DIFFERS,
      HWP_CONVERSION_NOTE_MESSAGES.RHWP_METADATA_REDUCED,
      // 조판을 잰 뒤 쪽 수가 다르면 보고서에도 같은 알림이 붙는다(code 순서).
      HWP_CONVERSION_NOTE_MESSAGES.VIEW_EDIT_PAGE_COUNT_DIFFERS,
      HWP_CONVERSION_NOTE_MESSAGES.HANFLOW_PLACEHOLDERS
    ])
    expect(rhwp.lines).toEqual([
      'rhwp 판: 0.9.1',
      '변환 시간: 37ms',
      'rhwp가 알린 항목: 2건 (그림·첨부 비움 0 · 개체 뺌 0 · 보조 정보 줄임 2 · 모르는 항목 0)'
    ])
    // 알림 문구는 code를 사용자에게 보이지 않는다.
    for (const line of notes.lines) expect(line).not.toMatch(/[A-Z_]{6,}/)
  })

  test('조판 전이거나 측정이 없으면 모르는 값은 확인 못 함으로 둔다', () => {
    const bare = createHwpConversionReport({
      rhwpVersion: '0.9.1',
      sourceBytes: 1,
      outputBytes: 1,
      exportMs: null,
      exportOk: true,
      reloadOk: true,
      pagesBefore: 1,
      pagesAfter: 1,
      characters: null,
      contentLoss: null,
      hanflow: null
    })
    const [own, notes, rhwp] = hwpConversionReportSections(bare)
    expect(own.lines).toEqual([
      '쪽 수: 원본 보기 1쪽 → 변환본 1쪽',
      '빠진 글자: 확인 못 함',
      'Han-Flow 열기: 열지 못함',
      '자리 표시 개체: 0개'
    ])
    expect(notes.lines).toContain(HWP_CONVERSION_NOTE_MESSAGES.CONTENT_LOSS_UNREADABLE)
    expect(rhwp.lines).toEqual(['rhwp 판: 0.9.1', '변환 시간: 확인 못 함', 'rhwp 손실 보고서: 읽지 못함'])
  })

  test('panel은 보고서 수치를 목록으로 그리고 닫기 단추를 둔다', () => {
    const markup = renderToStaticMarkup(createElement(HwpConversionReportPanel, {
      report,
      layoutPages: 3,
      onClose: () => undefined
    }))
    expect(markup).toContain('변환 보고서')
    expect(markup).toContain('빠진 글자: 0 / 120자 (공백 제외)')
    expect(markup).toContain('rhwp 자체 보고 (참고용')
    expect(markup).toContain('닫기')
    // rhwp 자체 보고는 우리 점검 뒤에 나온다.
    expect(markup.indexOf('Han-Flow 점검')).toBeLessThan(markup.indexOf('rhwp 자체 보고'))
    expect(markup).not.toContain(HWP_CONVERSION_NOTE_MESSAGES.VIEW_EDIT_PAGE_COUNT_DIFFERS)
  })
})

describe('보기·편집 쪽 수 알림', () => {
  test('조판을 잰 뒤 Han-Flow 쪽 수가 rhwp 보기 쪽 수와 다를 때만 한 줄로 알린다', () => {
    expect(viewEditPageCountNotice(report, undefined)).toBeNull()
    expect(viewEditPageCountNotice(report, 3)).toBeNull()
    expect(viewEditPageCountNotice(report, 4)).toEqual({
      code: 'VIEW_EDIT_PAGE_COUNT_DIFFERS',
      text: '쪽 수 다름 · 보기 3쪽 → 편집 4쪽'
    })
  })

  test('상태 막대는 변환 보고서 단추와 쪽 수 알림을 보여 준다', () => {
    const markup = renderToStaticMarkup(createElement(ViewerStatusBar, {
      ...statusBarBase,
      conversionReportAvailable: true,
      onShowConversionReport: () => undefined,
      conversionPageNotice: viewEditPageCountNotice(report, 4)
    }))
    expect(markup).toContain('>변환 보고서</button>')
    expect(markup).toContain('쪽 수 다름 · 보기 3쪽 → 편집 4쪽')
    expect(markup).toContain('data-note="VIEW_EDIT_PAGE_COUNT_DIFFERS"')

    const plain = renderToStaticMarkup(createElement(ViewerStatusBar, statusBarBase))
    expect(plain).not.toContain('변환 보고서')
    expect(plain).not.toContain('쪽 수 다름')
  })
})
