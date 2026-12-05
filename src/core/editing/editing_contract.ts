import type { HwpConversionMeasurement, HwpConversionReport } from '../document/hwp_conversion'
import { ViewerDocument } from '../document/viewer_document'
import type { ViewerDocumentPatch } from '../document/viewer_document_patch'
import { EditorSelection } from './transaction'
import type { ParagraphAlignment } from './style_patch'
import type { CellBorderType } from './cell_style_patch'
import type { HwpxSaveLossPolicy } from './loss_policy'
import type { TableCellSelection } from './table_cell_selection'
import type { ReplaceSummary } from './find_replace_summary'
import type { CharacterStyleSummary } from './character_style_summary'

export interface EditingHistoryStatus {
  revision: number
  savedRevision: number
  canUndo: boolean
  canRedo: boolean
  isDirty: boolean
}

export interface EditingStartRequest {
  filePath: string
}

export interface EditingStartResult extends EditingHistoryStatus {
  sessionId: string
  document: ViewerDocument
  /** 이 문서 projection의 번호. 뒤이은 편집 결과의 patch는 이 번호부터 이어진다. */
  projectionId: number
}

/** 보기 중인 `.hwp`를 변환해 편집하기 1단계: main이 원본을 다시 읽어 bytes와 한 번만 쓰는 token을 준다. */
export interface EditingPrepareHwpConversionRequest {
  filePath: string
}

export interface EditingPrepareHwpConversionResult {
  /** `editing:startConverted`에 한 번만 쓸 수 있다. */
  token: string
  /** main이 방금 다시 읽은 원본 `.hwp` bytes. renderer 변환 worker에 넘긴다. */
  bytes: Uint8Array
}

/** 2단계: renderer 변환 worker가 만든 HWPX bytes와 측정값. main은 bytes를 믿지 않고 전체 preflight·decoder로 다시 연다. */
export interface EditingStartConvertedRequest {
  token: string
  hwpx: Uint8Array
  /** `hanflow`는 main이 채운다(renderer 값은 무시한다). */
  measurement: HwpConversionMeasurement
}

/** 판정이 `ok`면 변환본으로 편집 session을 시작하고, `blocked`면 변환본을 지우고 보고서만 돌려준다. */
export type EditingStartConvertedResult =
  | ({ outcome: 'started'; report: HwpConversionReport } & EditingStartResult)
  | { outcome: 'blocked'; report: HwpConversionReport }

export interface EditingCommitRequest {
  sessionId: string
  transactionId: string
  sectionPath: string
  textNodeId: string
  from: number
  to: number
  insert: string
  selectionBefore: EditorSelection
  selectionAfter: EditorSelection
  inputType?: string
  compositionId?: string
  timestamp: number
}

export interface EditingRangeCommitRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  insert: string
  inputType?: string
  timestamp: number
}

export interface EditingSplitParagraphRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  timestamp: number
}

export interface EditingMergeParagraphRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  direction: 'previous' | 'next'
  inputType: 'deleteContentBackward' | 'deleteContentForward'
  timestamp: number
}

export interface EditingInsertTableRowRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  timestamp: number
}

export interface EditingDeleteTableRowRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  timestamp: number
}

export interface EditingInsertTableColumnRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  timestamp: number
}

export interface EditingDeleteTableColumnRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  timestamp: number
}

export interface EditingMergeTableCellRightRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  timestamp: number
}

/** caret 자리에 각주(`noteKind: 'endnote'`면 미주)를 넣는다(`footnote_patch.ts`). */
export interface EditingInsertFootnoteRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  /** 없으면 각주. */
  noteKind?: 'footnote' | 'endnote'
  timestamp: number
}

/**
 * 각주 하나(`${sectionPath}#hp:footNote:K`) 또는 미주 하나(`${sectionPath}#hp:endNote:K`)를 지운다. selection은 그 각주(미주) 본문에
 * 있다.
 */
export interface EditingDeleteFootnoteRequest {
  sessionId: string
  transactionId: string
  selectionBefore: EditorSelection
  notePath: string
  timestamp: number
}

/** 편집 문서에서 글자 찾기(`find_replace.ts`). 문서를 바꾸지 않는다. */
export interface EditingFindRequest {
  sessionId: string
  query: string
}

/** 바꿀 수 있는 찾은 곳 하나(편집 가능한 `hp:t` 하나 안). */
export interface EditingTextMatch {
  sectionPath: string
  textNodeId: string
  from: number
  to: number
}

/** 찾기 결과. `matches`는 바꿀 수 있는 곳만 문서 순서로 담고(`MAX_EDITING_FIND_MATCHES`까지), 수는 전체를 센다. */
export interface EditingFindResult {
  found: number
  replaceable: number
  skipped: number
  reasons: ReplaceSummary['reasons']
  matches: EditingTextMatch[]
}

export const MAX_EDITING_FIND_MATCHES = 10_000

/** 찾아 바꾸기. `one`은 `target`(지금 찾은 곳) 하나, `all`은 바꿀 수 있는 곳 전부를 transaction 하나로 바꾼다. */
export interface EditingReplaceRequest {
  sessionId: string
  transactionId: string
  query: string
  replacement: string
  mode: 'one' | 'all'
  target?: { sectionPath: string; textNodeId: string; from: number }
  timestamp: number
}

export type EditingReplaceResult = EditingActionResult & { replace: ReplaceSummary }

/** 글자 모양 결과. 여러 run·문단 범위(`character_style_range.ts`)면 적용·건너뛴 run 요약이 붙는다. */
export type EditingCharacterStyleResult = EditingActionResult & { characterStyle?: CharacterStyleSummary }

export interface EditingSplitTableCellRequest {
  sessionId: string
  transactionId: string
  selection: TableCellSelection
  timestamp: number
}

interface EditingStyleRequestBase {
  sessionId: string
  transactionId: string
  sectionPath: string
  textNodeId: string
  selection: EditorSelection
  timestamp: number
}

export interface EditingCharacterStyleRequest extends EditingStyleRequestBase {
  bold?: boolean
  italic?: boolean
  underline?: boolean
  strikeout?: boolean
  height?: number
  color?: string
  fontId?: string
}

export interface EditingParagraphStyleRequest extends EditingStyleRequestBase {
  align?: ParagraphAlignment
  lineSpacing?: number
  indent?: number
  marginBefore?: number
  marginAfter?: number
}

/**
 * 편집 결과의 문서 projection. 보통은 바로 앞 projection에 대한 증분(`patch`: 바뀐 section과, header.xml이 바뀌었으면
 * style map)이고, session 시작·refresh·전체 다시 해석 fallback(`viewer_projection.ts`)이면 전체 문서다.
 */
export type EditingProjection =
  | { document: ViewerDocument; projectionId: number; patch?: undefined }
  | { patch: ViewerDocumentPatch; document?: undefined; projectionId?: undefined }

export type EditingActionResult = EditingHistoryStatus & EditingProjection & {
  selection?: EditorSelection
}

export interface EditingSavedResult extends EditingHistoryStatus {
  destinationPath: string
  entryCount: number
  previewStatus: 'current' | 'stale' | 'omitted'
  lossPolicy: HwpxSaveLossPolicy
}

export interface EditingCellStyleRequest extends EditingStyleRequestBase {
  backgroundColor?: string
  borderColor?: string
  borderWidth?: number
  borderType?: CellBorderType
}

export type EditingSaveAsDialogResult =
  | { outcome: 'cancelled' }
  /** `savedNotice`: `.hwp` 변환 session이면 main이 붙이는 저장 뒤 안내(원본 .hwp는 그대로). */
  | ({ outcome: 'saved'; savedNotice?: string } & EditingSavedResult)

export type EditingResolveDirtyResult =
  | { outcome: 'cancelled' }
  | { outcome: 'discarded' }
  | ({ outcome: 'saved' } & EditingSavedResult)
