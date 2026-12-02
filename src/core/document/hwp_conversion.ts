/**
 * `.hwp` → HWPX 변환(rhwp `exportHwpxWithReport()`) 점검의 측정값·판정.
 *
 * 장기 계획 6.2 "변환 점검" 표의 줄마다 code 하나를 둔다. 이 파일은 rhwp·Electron을 모르는 순수 코드다. 측정은 변환 worker와
 * main이 하고, 여기서는 수치만 받아 편집을 열지(`ok`) 막을지(`blocked`) 정한다. 보고서에는 개수와 code만 담고 문서 글자는 담지 않는다.
 */

/** 편집을 열지 않는 사유. */
export const HWP_CONVERSION_BLOCKER_CODES = [
  /** `exportHwpxWithReport()`가 예외로 끝났거나 bytes가 없다. */
  'EXPORT_FAILED',
  /** 변환본을 rhwp로 다시 열지 못했다. */
  'RELOAD_FAILED',
  /** 변환 앞뒤 rhwp 쪽 수가 다르다. `pageCountChange: 'note'`이면 note로 내려간다. */
  'PAGE_COUNT_CHANGED',
  /** 변환본에서 글자가 빠졌다(쪽별 또는 문서 전체, 공백 제외). */
  'CHARACTERS_MISSING',
  /** rhwp가 그림·OLE 같은 BinData를 빈 항목으로 썼다(`binaryContentEmptied`). */
  'BINARY_CONTENT_EMPTIED',
  /** rhwp가 개체를 빼고 썼다고 보고했다(`controlOmitted`, 0.9.1 HWPX 경로에서는 아직 나오지 않음). */
  'CONTROL_OMITTED',
  /** Han-Flow preflight·decoder가 변환본을 열지 못했거나 열어 보지 않았다. */
  'HANFLOW_OPEN_FAILED',
  /** Han-Flow가 변환본을 열었지만 진단이 허용치보다 많다. */
  'HANFLOW_DIAGNOSTICS'
] as const

/** 편집은 열되 "변환 보고서"에 수치로 알리는 사항. */
export const HWP_CONVERSION_NOTE_CODES = [
  /** 쪽 수 변화를 note로 낮춘 경우(Q1). */
  'PAGE_COUNT_CHANGED',
  /** 문서 전체 글자는 그대로지만 쪽 사이에서 글자가 옮겨 갔다. */
  'PAGE_CHARACTERS_SHIFTED',
  /** Han-Flow가 센 글자 수와 변환본 rhwp 글자 수가 다르다(수치만). */
  'CHARACTER_COUNT_DIFFERS',
  /** rhwp 내부 보조 정보가 HWPX에 맞게 줄었다(`metadataReduced`, 한/글에는 손실 아님). */
  'RHWP_METADATA_REDUCED',
  /** rhwp 보기 쪽 수와 Han-Flow 편집 조판 쪽 수가 다르다. */
  'VIEW_EDIT_PAGE_COUNT_DIFFERS',
  /** rhwp 손실 보고서가 없거나 모르는 형식·code다. */
  'CONTENT_LOSS_UNREADABLE',
  /** Han-Flow가 그리지 못해 자리 표시로 보여 주는 개체(글상자·도형·수식 등)가 있다. 원본 내용은 저장 때 그대로 둔다. */
  'HANFLOW_PLACEHOLDERS'
] as const

export type HwpConversionBlockerCode = typeof HWP_CONVERSION_BLOCKER_CODES[number]
export type HwpConversionNoteCode = typeof HWP_CONVERSION_NOTE_CODES[number]
export type HwpConversionCode = HwpConversionBlockerCode | HwpConversionNoteCode

/** 판정 허용치. W0 측정으로 정한다. 기본은 계획 6.2대로 모두 0. */
export interface HwpConversionThresholds {
  /** 빠져도 되는 글자 수(공백 제외). 쪽별 점검이면 한 쪽마다, 문서 전체 점검이면 합계에 적용한다. */
  maxMissingCharacters: number
  /** 허용하는 Han-Flow 진단 수. */
  maxHanflowDiagnostics: number
  /** note 없이 넘기는 Han-Flow·rhwp 글자 수 차이(절댓값). */
  maxCharacterCountDifference: number
}

export const DEFAULT_HWP_CONVERSION_THRESHOLDS: Readonly<HwpConversionThresholds> = Object.freeze({
  maxMissingCharacters: 0,
  maxHanflowDiagnostics: 0,
  maxCharacterCountDifference: 0
})

export interface HwpConversionOptions {
  thresholds?: Partial<HwpConversionThresholds>
  /** 쪽 수 변화를 막을지(`block`, 계획 6.2 기본) note로만 남길지(`note`, Q1 (b)). */
  pageCountChange?: 'block' | 'note'
  /**
   * 글자 누락을 쪽마다 볼지(`page`, 계획 6.2 기본) 문서 전체로 볼지(`document`, R2 제안).
   * 쪽 수가 다르면 쪽 맞춤이 의미 없으므로 어느 쪽이든 문서 전체로 본다.
   */
  characterCheck?: 'page' | 'document'
}

/** 한 쪽(또는 문서 전체)의 공백 아닌 글자 수 비교. */
export interface HwpCharacterCountDiff {
  before: number
  after: number
  /** 변환 전에 있었는데 변환 뒤 모자란 글자 수(글자별 개수 차이의 합). */
  missing: number
  /** 변환 뒤 더 생긴 글자 수. */
  extra: number
}

export interface HwpCharacterCensusDiff extends HwpCharacterCountDiff {
  /** 쪽 번호 순서. 쪽 수가 다르면 긴 쪽에 맞추고 없는 쪽은 빈 쪽으로 센다. */
  pages: HwpCharacterCountDiff[]
}

export type HwpContentLossCode = 'binaryContentEmptied' | 'controlOmitted' | 'metadataReduced'

/** rhwp `contentLoss()` JSON을 읽은 결과. 경로·설명 같은 문서 유래 문자열은 버리고 개수만 남긴다. */
export interface HwpContentLossSummary {
  /** 아는 schema(1)·출력 형식(hwpx)·code만 있고 개수가 맞으면 true. */
  readable: boolean
  schemaVersion: number | null
  /** 읽은 손실 항목 수(모르는 항목 포함). */
  count: number
  byCode: Record<HwpContentLossCode, number>
  unknownEntries: number
}

/** Han-Flow preflight·decoder로 변환본을 열어 본 결과. */
export interface HanflowOpenResult {
  ok: boolean
  diagnostics: number
  /** `diagnostics` 가운데 개체 자리 표시 진단(`HWPX_OBJECT_PLACEHOLDER_*`) 수. 변환 손실이 아니라 화면 한계라 막지 않고 알린다. */
  placeholderDiagnostics?: number
  /** Han-Flow가 센 공백 아닌 글자 수. */
  characters: number
  /** Han-Flow 편집 조판 쪽 수(조판을 잰 뒤에만). */
  layoutPages?: number
}

/** 변환 한 번의 측정값. 수치와 code만 담는다. */
export interface HwpConversionMeasurement {
  /** 변환에 쓴 `@rhwp/core` 판(`version()`). */
  rhwpVersion: string
  sourceBytes: number
  outputBytes: number | null
  exportMs: number | null
  exportOk: boolean
  reloadOk: boolean
  /** 원본 `.hwp`의 rhwp 쪽 수(보기 화면 쪽 수). */
  pagesBefore: number
  /** 변환본을 rhwp로 다시 연 쪽 수. */
  pagesAfter: number | null
  characters: HwpCharacterCensusDiff | null
  contentLoss: HwpContentLossSummary | null
  hanflow: HanflowOpenResult | null
}

export interface HwpConversionEvaluation {
  verdict: 'ok' | 'blocked'
  blockers: HwpConversionBlockerCode[]
  notes: HwpConversionNoteCode[]
}

export interface HwpConversionReport extends HwpConversionEvaluation {
  measurement: HwpConversionMeasurement
  /** Han-Flow 글자 수 - 변환본 rhwp 글자 수. 비교할 수 없으면 null. */
  characterCountDifference: number | null
}

const CONTENT_LOSS_CODES: readonly HwpContentLossCode[] = ['binaryContentEmptied', 'controlOmitted', 'metadataReduced']

/** 글자별 개수(공백 제외). 변환 worker 안에서만 쓰고 글자 자체는 밖으로 내보내지 않는다. */
export function characterCensus(text: string): Map<string, number> {
  const counts = new Map<string, number>()
  for (const character of text) {
    if (/\s/u.test(character)) continue
    counts.set(character, (counts.get(character) ?? 0) + 1)
  }
  return counts
}

function compareCensus(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): HwpCharacterCountDiff {
  let beforeTotal = 0
  let afterTotal = 0
  let missing = 0
  let extra = 0
  for (const [character, count] of before) {
    beforeTotal += count
    missing += Math.max(0, count - (after.get(character) ?? 0))
  }
  for (const [character, count] of after) {
    afterTotal += count
    extra += Math.max(0, count - (before.get(character) ?? 0))
  }
  return { before: beforeTotal, after: afterTotal, missing, extra }
}

function mergeCensus(pages: ReadonlyArray<ReadonlyMap<string, number>>): Map<string, number> {
  const merged = new Map<string, number>()
  for (const page of pages) {
    for (const [character, count] of page) merged.set(character, (merged.get(character) ?? 0) + count)
  }
  return merged
}

/** 변환 앞뒤 쪽별 글자 census를 비교해 개수만 돌려준다. */
export function diffCharacterCensus(
  before: ReadonlyArray<ReadonlyMap<string, number>>,
  after: ReadonlyArray<ReadonlyMap<string, number>>
): HwpCharacterCensusDiff {
  const empty = new Map<string, number>()
  const pages: HwpCharacterCountDiff[] = []
  for (let index = 0; index < Math.max(before.length, after.length); index += 1) {
    pages.push(compareCensus(before[index] ?? empty, after[index] ?? empty))
  }
  return { ...compareCensus(mergeCensus(before), mergeCensus(after)), pages }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * rhwp `DocumentExport.contentLoss()` JSON을 읽는다. 예외를 던지지 않는다. 모르는 schema·code나 깨진 JSON은
 * `readable: false`로 두되, 읽을 수 있는 항목의 아는 code는 센다(손실 신호를 버리지 않기 위해).
 */
export function parseContentLoss(json: string | null | undefined): HwpContentLossSummary {
  const summary: HwpContentLossSummary = {
    readable: false,
    schemaVersion: null,
    count: 0,
    byCode: { binaryContentEmptied: 0, controlOmitted: 0, metadataReduced: 0 },
    unknownEntries: 0
  }
  if (typeof json !== 'string') return summary
  let value: unknown
  try {
    value = JSON.parse(json)
  } catch {
    return summary
  }
  if (!isRecord(value)) return summary
  if (typeof value.schemaVersion === 'number') summary.schemaVersion = value.schemaVersion
  if (!Array.isArray(value.losses)) return summary
  for (const entry of value.losses) {
    summary.count += 1
    const code = isRecord(entry) ? entry.code : undefined
    if (typeof code === 'string' && (CONTENT_LOSS_CODES as readonly string[]).includes(code)) {
      summary.byCode[code as HwpContentLossCode] += 1
    } else {
      summary.unknownEntries += 1
    }
  }
  summary.readable = summary.schemaVersion === 1
    && value.outputFormat === 'hwpx'
    && value.count === value.losses.length
    && summary.unknownEntries === 0
  return summary
}

/** 측정값으로 편집을 열지 정한다. 사유는 code 목록 순서로 돌려준다. */
export function evaluateHwpConversion(
  measurement: HwpConversionMeasurement,
  options: HwpConversionOptions = {}
): HwpConversionEvaluation {
  const thresholds = { ...DEFAULT_HWP_CONVERSION_THRESHOLDS, ...options.thresholds }
  const blockers = new Set<HwpConversionBlockerCode>()
  const notes = new Set<HwpConversionNoteCode>()
  const finish = (): HwpConversionEvaluation => ({
    verdict: blockers.size > 0 ? 'blocked' : 'ok',
    blockers: HWP_CONVERSION_BLOCKER_CODES.filter((code) => blockers.has(code)),
    notes: HWP_CONVERSION_NOTE_CODES.filter((code) => notes.has(code))
  })

  if (!measurement.exportOk) {
    blockers.add('EXPORT_FAILED')
    return finish()
  }

  // rhwp로 다시 열어 쪽 수·글자 비교
  if (!measurement.reloadOk || measurement.pagesAfter === null) {
    blockers.add('RELOAD_FAILED')
  } else {
    const pagesEqual = measurement.pagesAfter === measurement.pagesBefore
    if (!pagesEqual) {
      if (options.pageCountChange === 'note') notes.add('PAGE_COUNT_CHANGED')
      else blockers.add('PAGE_COUNT_CHANGED')
    }
    const characters = measurement.characters
    if (characters === null) {
      blockers.add('CHARACTERS_MISSING')
    } else {
      const perPage = pagesEqual && (options.characterCheck ?? 'page') === 'page'
      const missing = perPage
        ? characters.pages.some((page) => page.missing > thresholds.maxMissingCharacters)
        : characters.missing > thresholds.maxMissingCharacters
      if (missing) blockers.add('CHARACTERS_MISSING')
      else if (characters.pages.some((page) => page.missing > 0 || page.extra > 0)) notes.add('PAGE_CHARACTERS_SHIFTED')
    }
  }

  // rhwp 손실 보고서
  const loss = measurement.contentLoss
  if (loss === null || !loss.readable) notes.add('CONTENT_LOSS_UNREADABLE')
  if (loss !== null) {
    if (loss.byCode.binaryContentEmptied > 0) blockers.add('BINARY_CONTENT_EMPTIED')
    if (loss.byCode.controlOmitted > 0) blockers.add('CONTROL_OMITTED')
    if (loss.byCode.metadataReduced > 0) notes.add('RHWP_METADATA_REDUCED')
  }

  // Han-Flow로 열어 보기
  const hanflow = measurement.hanflow
  if (hanflow === null || !hanflow.ok) {
    blockers.add('HANFLOW_OPEN_FAILED')
  } else {
    const placeholders = Math.min(hanflow.placeholderDiagnostics ?? 0, hanflow.diagnostics)
    if (hanflow.diagnostics - placeholders > thresholds.maxHanflowDiagnostics) blockers.add('HANFLOW_DIAGNOSTICS')
    if (placeholders > 0) notes.add('HANFLOW_PLACEHOLDERS')
    const difference = characterCountDifference(measurement)
    if (difference !== null && Math.abs(difference) > thresholds.maxCharacterCountDifference) notes.add('CHARACTER_COUNT_DIFFERS')
    if (hanflow.layoutPages !== undefined && hanflow.layoutPages !== measurement.pagesBefore) notes.add('VIEW_EDIT_PAGE_COUNT_DIFFERS')
  }

  return finish()
}

function characterCountDifference(measurement: HwpConversionMeasurement): number | null {
  if (!measurement.hanflow?.ok || measurement.characters === null) return null
  return measurement.hanflow.characters - measurement.characters.after
}

/** 측정값과 판정을 묶은 변환 보고서. */
export function createHwpConversionReport(
  measurement: HwpConversionMeasurement,
  options: HwpConversionOptions = {}
): HwpConversionReport {
  return {
    ...evaluateHwpConversion(measurement, options),
    measurement,
    characterCountDifference: characterCountDifference(measurement)
  }
}
