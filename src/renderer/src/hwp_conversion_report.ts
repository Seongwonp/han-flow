import {
  HWP_CONVERSION_NOTE_CODES,
  type HwpConversionNoteCode,
  type HwpConversionReport
} from '../../core/document/hwp_conversion'
import { HWP_CONVERSION_BLOCKER_MESSAGES } from './hwp_conversion_flow'

/**
 * `.hwp` 변환 session의 "변환 보고서" 내용(장기 계획 6.1 4단계). 수치와 정해 둔 문구만 쓰고 문서 글자는 쓰지 않는다.
 * 우리 점검을 먼저 보이고 rhwp `contentLoss`는 마지막에 rhwp 자체 보고로만 둔다(R4: 손실 0건을 증거로 보이지 않는다).
 */

/** note code → 사용자 문구. code 문자열은 보이지 않는다. */
export const HWP_CONVERSION_NOTE_MESSAGES: Record<HwpConversionNoteCode, string> = {
  PAGE_COUNT_CHANGED: '변환 앞뒤 쪽 수가 다릅니다.',
  PAGE_CHARACTERS_SHIFTED: '문서 전체 글자는 그대로지만 일부 글자가 다른 쪽으로 옮겨 갔습니다.',
  CHARACTER_COUNT_DIFFERS: 'Han-Flow가 센 글자 수가 변환본과 조금 다릅니다.',
  RHWP_METADATA_REDUCED: '변환 도구의 내부 보조 정보가 HWPX에 맞게 줄었습니다. 한/글에서 보이는 내용과는 관계없습니다.',
  VIEW_EDIT_PAGE_COUNT_DIFFERS: '보기 화면과 편집 화면의 쪽 수가 다릅니다. 저장한 파일의 쪽 나눔은 한/글에서 확인하세요.',
  CONTENT_LOSS_UNREADABLE: '변환 도구의 손실 보고서를 읽지 못했습니다.',
  HANFLOW_PLACEHOLDERS: 'Han-Flow가 그리지 못한 개체는 자리 표시로 보입니다. 원본 개체는 저장할 때 그대로 둡니다.'
}

export interface HwpConversionReportSection {
  heading: string
  lines: string[]
}

export const RHWP_OWN_REPORT_HEADING = 'rhwp 자체 보고 (참고용 · 내용이 빠지지 않았다는 증거가 아닙니다)'

/** 조판을 잰 뒤 Han-Flow 편집 쪽 수가 rhwp 보기 쪽 수와 다른지. 조판 전(`layoutPages` 없음)이면 모른다. */
function viewEditPagesDiffer(report: HwpConversionReport, layoutPages: number | undefined): boolean {
  return layoutPages !== undefined && layoutPages > 0 && layoutPages !== report.measurement.pagesBefore
}

/** 상태 막대 한 줄 알림(막지 않는다). 쪽 수가 같거나 아직 조판 전이면 null. */
export function viewEditPageCountNotice(
  report: HwpConversionReport | null,
  layoutPages: number | undefined
): { code: 'VIEW_EDIT_PAGE_COUNT_DIFFERS'; text: string } | null {
  if (!report || !viewEditPagesDiffer(report, layoutPages)) return null
  return {
    code: 'VIEW_EDIT_PAGE_COUNT_DIFFERS',
    text: `쪽 수 다름 · 보기 ${report.measurement.pagesBefore}쪽 → 편집 ${layoutPages}쪽`
  }
}

export function hwpConversionReportSections(
  report: HwpConversionReport,
  layoutPages?: number
): HwpConversionReportSection[] {
  const { measurement } = report
  const own: string[] = []
  const pagesAfter = measurement.pagesAfter === null ? '확인 못 함' : `${measurement.pagesAfter}쪽`
  own.push(`쪽 수: 원본 보기 ${measurement.pagesBefore}쪽 → 변환본 ${pagesAfter}${
    layoutPages !== undefined && layoutPages > 0 ? ` · Han-Flow 편집 ${layoutPages}쪽` : ''}`)
  own.push(measurement.characters
    ? `빠진 글자: ${measurement.characters.missing} / ${measurement.characters.before}자 (공백 제외)`
    : '빠진 글자: 확인 못 함')
  const hanflow = measurement.hanflow
  own.push(hanflow?.ok ? `Han-Flow 열기: 열림 · 진단 ${hanflow.diagnostics}건` : 'Han-Flow 열기: 열지 못함')
  own.push(`자리 표시 개체: ${hanflow?.ok ? Math.min(hanflow.placeholderDiagnostics ?? 0, hanflow.diagnostics) : 0}개`)
  if (report.characterCountDifference !== null && hanflow?.ok) {
    const difference = report.characterCountDifference
    own.push(`Han-Flow가 센 글자: ${hanflow.characters}자 (변환본과 차이 ${difference > 0 ? '+' : ''}${difference})`)
  }

  const notes = new Set<HwpConversionNoteCode>(report.notes)
  if (viewEditPagesDiffer(report, layoutPages)) notes.add('VIEW_EDIT_PAGE_COUNT_DIFFERS')
  const noteLines = [
    ...report.blockers.map((code) => HWP_CONVERSION_BLOCKER_MESSAGES[code]),
    ...HWP_CONVERSION_NOTE_CODES.filter((code) => notes.has(code)).map((code) => HWP_CONVERSION_NOTE_MESSAGES[code])
  ]

  const rhwp: string[] = [
    `rhwp 판: ${measurement.rhwpVersion}`,
    `변환 시간: ${measurement.exportMs === null ? '확인 못 함' : `${Math.round(measurement.exportMs)}ms`}`
  ]
  const loss = measurement.contentLoss
  if (!loss || !loss.readable) {
    rhwp.push('rhwp 손실 보고서: 읽지 못함')
  } else {
    rhwp.push(`rhwp가 알린 항목: ${loss.count}건 (그림·첨부 비움 ${loss.byCode.binaryContentEmptied} · 개체 뺌 ${
      loss.byCode.controlOmitted} · 보조 정보 줄임 ${loss.byCode.metadataReduced} · 모르는 항목 ${loss.unknownEntries})`)
  }

  return [
    { heading: 'Han-Flow 점검', lines: own },
    { heading: '알림', lines: noteLines.length ? noteLines : ['알릴 사항 없음'] },
    { heading: RHWP_OWN_REPORT_HEADING, lines: rhwp }
  ]
}
