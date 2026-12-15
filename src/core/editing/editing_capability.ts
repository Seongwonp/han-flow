import {
  isObjectPlaceholder,
  ViewerDocument,
  ViewerParagraph,
  ViewerSection,
  ViewerTable,
  ViewerTableCell,
  ViewerText
} from '../document/viewer_document'
import { isEmptyParagraphAnchorId, isTableCaretAnchorId, parseBesideCaretAnchorId } from './empty_paragraph_anchor'
import { paragraphMergeDecision, type ParagraphMergeSide, type ParagraphStructureBlock } from './paragraph_structure'
import { EditorSelection } from './selection'
import { isSurrogateBoundarySafe } from './xml_scan'

/**
 * - `TOP_LEVEL_TEXT`: 구역 본문 문단(표·그림이 든 문단의 글자와 표 앞·뒤 합성 caret 포함, `objectParagraphTexts`)
 * - `TABLE_CELL_TEXT`: 표 셀 문단. 최상위 표의 셀과 셀 안에 다시 든 표(안쪽 표, 깊이 무관)의 셀. 안쪽 표·병합·머리글 셀도 글자 입력·삭제·치환,
 *   글자·문단 모양, 문단 구조 규칙을 통과한 문단의 Enter·경계 병합을 허용한다(셀 구조 command는 `cellStructureEditable` false, 범위는 문단 하나)
 * - `NOTE_TEXT`: 쪽 아래 각주와 구역 끝 미주 목록의 본문 문단
 * - `HEADER_FOOTER_TEXT`: 머리말·꼬리말 문단
 * - `TEXT_BOX_TEXT`: 글자만 든 글상자(도형 글 `hp:drawText`) 문단
 * - `MEMO_TEXT`: 글자만 든 메모 본문 문단
 * 각주·미주·머리말·꼬리말·글상자 문단은 글자 입력·삭제·치환, 글자·문단 모양, 문단 구조 규칙(`paragraph_structure.ts`)을 통과한
 * 문단의 Enter·경계 병합을 허용한다(각주·미주 첫 문단은 번호 control이 든 run도 나눈다). 범위 선택은 문단 하나 안이다. 메모 본문은
 * 글자 입력·삭제·치환과 글자·문단 모양만 허용한다(문단 나눔·병합은 막는다).
 */
export type EditingStructure = 'TOP_LEVEL_TEXT' | 'TABLE_CELL_TEXT' | SublistStructure
/** subList 문단 구조(각주·미주, 머리말·꼬리말, 글상자, 메모). 문단마다 범위 scope를 따로 둔다. */
export type SublistStructure = 'NOTE_TEXT' | 'HEADER_FOOTER_TEXT' | 'TEXT_BOX_TEXT' | 'MEMO_TEXT'
export type EditingCapabilityReason =
  | 'NO_SELECTION'
  | 'STALE_SELECTION'
  | 'CROSS_STRUCTURE_SELECTION'
  | 'MULTI_RUN_SELECTION'
  | 'MULTI_PARAGRAPH_SELECTION'
  | 'TABLE_CELL_STRUCTURE'
  | 'EMPTY_PARAGRAPH'
  /** 문단에 수식·글상자·그림·구역 정의·제어 같은 개체가 있어 문단 나눔·병합·여러 문단 범위를 할 수 없다. */
  | 'PARAGRAPH_HAS_OBJECT'
  /** 문단 run 구조(빈 run, run 하나에 글자 칸 여러 개 등)가 문단 나눔·병합·여러 문단 범위 규칙을 벗어난다. */
  | 'PARAGRAPH_COMPLEX_RUN'
  /** 표가 든 문단(본문·표 셀)의 글자. 글자 입력·삭제만 하고 글자 모양·문단 나눔은 막는다(표 앞·뒤 caret은 문단 모양도 막는다). */
  | 'TABLE_PARAGRAPH'
  /** 메모 본문 문단. 글자 입력·삭제·치환과 글자·문단 모양만 한다(문단 나눔·병합은 막는다). */
  | 'SUBLIST_TEXT'
  /**
   * 각주·미주는 본문 문단(표가 든 문단 제외)·표 셀 문단·글상자 문단 글자 사이의 접힌 caret에만 넣는다(각주·미주·메모 본문 안은 막는다).
   */
  | 'FOOTNOTE_POSITION'
  /** 머리말·꼬리말(그 안 글상자 포함)에는 각주·미주를 넣지 않는다(한/글도 막는다). */
  | 'NOTE_IN_HEADER_FOOTER'
  /**
   * 쪽을 넘어 나뉜 표 셀 조각(layout `splitTop`·`splitBottom`)의 쪽 경계. 조각 안 글자 입력·문단 나눔은 하지만 경계를 넘는 문단 병합은
   * 막는다(앞뒤 문단이 서로 다른 쪽에 있어 caret 복원을 검증하지 않았다).
   */
  | 'TABLE_CELL_FRAGMENT'

export interface EditingCapabilityState {
  available: boolean
  reason?: EditingCapabilityReason
}

export interface EditingAnchorContext {
  sectionPath: string
  textNodeId: string
  text: string
  charStyleId: string
  paraStyleId: string
  paragraphId: string
  rangeScope: string
  structure: EditingStructure
  cellStyleId?: string
  /**
   * 표 셀 text에서만 쓴다. true면 병합·분할·셀 style 같은 셀 구조 command와 여러 문단 범위 치환을 허용하는 셀이다.
   * false면 안쪽 표·병합·머리글 셀이거나 여러 run·빈 문단·개체 문단이 있는 셀이다(`cellStructureBlockers`). 문단 나눔·병합은
   * 이 값과 상관없이 `structureGate`가 정한다.
   */
  cellStructureEditable?: boolean
  /**
   * 표 셀 text에서만 쓴다. true면 이 셀을 기준으로 행·열 추가·삭제(`table_patch.ts`)를 연다. 셀 내용(여러 run·빈 문단·개체
   * 문단)과 상관없이 표 geometry로 정한다(`tableStructureBlockers`, 2단계 C1). 셀 병합·분할·셀 모양은 `cellStructureEditable`이다.
   */
  tableStructureEditable?: boolean
  /**
   * `hp:t`가 없는 빈 문단의 합성 anchor(`#hp:p:N:empty`)이면 true. text 입력과 문단 모양만 허용하고, 첫 입력이
   * `hp:t`를 만든 뒤에는 일반 anchor로 바뀐다.
   */
  emptyParagraph?: boolean
  /** 표가 든 문단(본문의 `table_caret.ts` 문단, 안쪽 표가 든 표 셀 문단 포함)의 글자 anchor이면 true. */
  tableParagraph?: boolean
  /** 표 없이 그림이 든 문단의 글자 anchor이면 true(글자 입력·삭제·글자·문단 모양·Enter, 문단 맨 앞·끝 경계 병합. 각주는 막는다). */
  objectParagraph?: boolean
  /** 쪽 아래 각주 본문 문단이면 그 각주 경로(`${sectionPath}#hp:footNote:K`). 각주 지우기 대상이다. */
  footnotePath?: string
  /** 구역 끝 미주 본문 문단이면 그 미주 경로(`${sectionPath}#hp:endNote:K`). 미주 지우기 대상이다. */
  endnotePath?: string
  /** 이 문단 caret에 각주·미주를 넣을 수 없는 이유(subList 문단). 본문·표 셀 문단은 `editingCapabilities`가 정한다. */
  noteBlock?: EditingCapabilityReason
  /** 그 가운데 글자가 아직 없는 표 앞·뒤 합성 anchor(`#hp:p:N:table-before|after`)이면 true. */
  tableCaret?: boolean
  /**
   * 글자 칸 없이 수식·그림 같은 개체만 든 본문·표 셀 문단의 개체 앞·뒤 합성 anchor(`#hp:p:N:object-before|after`)이면 true.
   * 첫 입력과 Enter만 받고 글자·문단 모양·각주·행열 command는 막는다(`PARAGRAPH_HAS_OBJECT`). 첫 입력 뒤에는 일반 개체 문단 글자다.
   */
  objectCaret?: boolean
  /**
   * 이 anchor가 든 문단의 문단 구조 command 차단 이유. `split`은 Enter 분할·여러 문단 범위, `mergePrevious`·`mergeNext`는
   * 문단 맨 앞 Backspace·맨 끝 Delete 병합(인접 문단 포함)이다. 편집 코어와 같은 규칙(`paragraph_structure.ts`)을 쓴다.
   */
  structureGate?: ParagraphStructureGate
}

export interface ParagraphStructureGate {
  split?: EditingCapabilityReason
  mergePrevious?: EditingCapabilityReason
  mergeNext?: EditingCapabilityReason
}

export interface EditingCapabilities {
  selection: EditingCapabilityState
  text: EditingCapabilityState
  characterStyle: EditingCapabilityState
  paragraphStyle: EditingCapabilityState
  paragraphStructure: EditingCapabilityState
  cellStyle: EditingCapabilityState
  /** 표 행·열 추가·삭제(`table_patch.ts`). 행·열 command는 셀 모양(`cellStyle`)과 따로 연다(2단계 C1). */
  tableStructure: EditingCapabilityState
  /** caret 자리에 각주 만들기(`footnote_patch.ts`). 지우기는 `focus.footnotePath`가 있는 각주 본문이나 번호 표시를 품은 범위에서 한다. */
  footnote: EditingCapabilityState
  /** caret 자리에 미주 만들기. 자리 규칙은 각주와 같고, 지우기는 `focus.endnotePath`가 있는 미주 본문에서 한다. */
  endnote: EditingCapabilityState
  focus?: EditingAnchorContext
}

export type EditingSelectionProjectionStatus =
  | 'CURRENT'
  | 'CLAMPED'
  | 'COLLAPSED'
  | 'CLEARED'

export interface EditingSelectionProjection {
  selection?: EditorSelection
  status: EditingSelectionProjectionStatus
}

function editableTexts(paragraph: ViewerParagraph): ViewerText[] | undefined {
  // 개체 자리 표시는 읽기 전용 표시일 뿐이라 같은 문단 글자 run의 편집 가능 여부에 끼지 않는다.
  const content = paragraph.content.filter((item) => !isObjectPlaceholder(item))
  if (!content.length) return undefined
  if (!content.every((item) => item.type === 'text' && Boolean(item.sourceAnchor))) {
    return undefined
  }
  return content as ViewerText[]
}

/**
 * 표·그림이 든 문단(개체 문단)의 글자 run. 본문 문단과 표 셀 문단(깊이 무관)에서 쓴다. 자리 표시를 뺀 content가 표·그림 하나
 * 이상과 source anchor가 있는 글자(표 앞·뒤 합성 caret 포함)뿐이어야 한다. 아니면 undefined.
 *
 * 개체 자체는 입력 칸이 아니고 바이트 그대로 남는다. 글자 run마다 입력 칸을 두고(여러 run 문단과 같은 방식), 개체를 사이에 둔
 * 글자끼리는 범위 scope를 나눠(`objectParagraphRangeScopes`) caret·범위가 개체 안이나 개체를 넘어가지 않게 한다. Enter와 경계 병합은
 * caret마다 `anchorStructureGate`가 연다(2단계 B, 병합은 2026-12-14부터 문단 맨 앞·맨 끝 caret). 막힌 이유는 표가 들면 `TABLE_PARAGRAPH`,
 * 그림만 들면 `PARAGRAPH_HAS_OBJECT`다.
 */
export function objectParagraphTexts(paragraph: ViewerParagraph): ViewerText[] | undefined {
  let objects = 0
  const texts: ViewerText[] = []
  for (const item of paragraph.content) {
    if (isObjectPlaceholder(item)) continue
    if (item.type === 'table' || item.type === 'image') objects += 1
    else if (item.type === 'text' && item.sourceAnchor) texts.push(item)
    else return undefined
  }
  return objects && texts.length ? texts : undefined
}

/** 개체 문단에 표가 들었는지(글자 모양·표 앞·뒤 caret 규칙이 다르다). */
export function objectParagraphHasTable(paragraph: ViewerParagraph): boolean {
  return paragraph.content.some((item) => item.type === 'table')
}

/** 개체 문단 글자 run 범위 scope. `segment`는 개체(표·그림)를 사이에 두고 나뉜 글자 묶음 순번이다. */
export function objectParagraphRangeScope(sectionPath: string, paragraphId: string, segment: number): string {
  return `${sectionPath}:object-paragraph:${paragraphId}:${segment}`
}

/**
 * 개체 문단 글자 run마다(`objectParagraphTexts` 순서) 범위 scope. 표·그림을 사이에 두지 않은 이웃 글자는 같은 scope라 여러 run
 * 범위를 쓸 수 있고, 개체를 넘는 범위는 만들지 않는다. capability와 renderer가 같은 함수로 같은 값을 얻는다.
 */
export function objectParagraphRangeScopes(sectionPath: string, paragraph: ViewerParagraph): string[] {
  const scopes: string[] = []
  let segment = 0
  let objectSeen = false
  for (const item of paragraph.content) {
    if (item.type === 'table' || item.type === 'image') {
      objectSeen = true
      continue
    }
    if (item.type !== 'text' || !item.sourceAnchor) continue
    if (objectSeen && scopes.length) segment += 1
    objectSeen = false
    scopes.push(objectParagraphRangeScope(sectionPath, paragraph.id, segment))
  }
  return scopes
}

/**
 * 개체 문단의 문단 구조 gate. 문단 단위로는 나눔을 막고(Enter는 anchor마다 `anchorStructureGate`가 다시 연다), 경계 병합은 이웃 문단과의
 * gate(`sibling`, `siblingStructure`)를 따른다(2026-12-14). `sibling`이 없으면 병합도 막는다.
 */
export function objectParagraphGate(paragraph: ViewerParagraph, sibling?: ParagraphStructureGate): ParagraphStructureGate {
  const reason: EditingCapabilityReason = objectParagraphHasTable(paragraph) ? 'TABLE_PARAGRAPH' : 'PARAGRAPH_HAS_OBJECT'
  if (!sibling) return { split: reason, mergePrevious: reason, mergeNext: reason }
  return {
    split: reason,
    ...(sibling.mergePrevious ? { mergePrevious: sibling.mergePrevious } : {}),
    ...(sibling.mergeNext ? { mergeNext: sibling.mergeNext } : {})
  }
}

/** 표 셀 문단 anchor에 붙이는 셀 단위 값. */
interface CellContextFlags {
  cellStyleId?: string
  cellStructureEditable: boolean
  tableStructureEditable: boolean
}

/** 개체 문단 글자 anchor context. 표가 들면 `tableParagraph`, 그림만 들면 `objectParagraph`를 붙인다. */
function objectParagraphContexts(
  paragraph: ViewerParagraph,
  texts: readonly ViewerText[],
  sectionPath: string,
  structure: EditingStructure,
  cell: CellContextFlags | undefined,
  sibling: ParagraphStructureGate
): EditingAnchorContext[] {
  const scopes = objectParagraphRangeScopes(sectionPath, paragraph)
  const gate = objectParagraphGate(paragraph, sibling)
  const table = objectParagraphHasTable(paragraph)
  return texts.flatMap((text, index) =>
    paragraphContexts(paragraph, [text], structure, scopes[index], cell, gate).map((context) => ({
      ...context,
      ...(table ? { tableParagraph: true } : { objectParagraph: true }),
      ...(isTableCaretAnchorId(context.textNodeId) ? { tableCaret: true } : {})
    }))
  )
}

const SUBLIST_SCOPE_NAMES: Readonly<Record<SublistStructure, string>> = {
  NOTE_TEXT: 'note',
  HEADER_FOOTER_TEXT: 'header-footer',
  TEXT_BOX_TEXT: 'text-box',
  MEMO_TEXT: 'memo'
}

/** 각주·미주·머리말·꼬리말·글상자·메모 문단의 범위 scope(문단 하나). */
export function sublistParagraphRangeScope(sectionPath: string, structure: SublistStructure, paragraphId: string): string {
  return `${sectionPath}:${SUBLIST_SCOPE_NAMES[structure]}:${paragraphId}`
}

/** 메모 본문 문단 gate: 글자만 고치고 문단 나눔·병합은 막는다. */
const MEMO_STRUCTURE_GATE: ParagraphStructureGate = { split: 'SUBLIST_TEXT', mergePrevious: 'SUBLIST_TEXT', mergeNext: 'SUBLIST_TEXT' }

/**
 * subList 하나(각주 하나, 머리말 하나, 글상자 하나, 메모 하나)의 문단마다 문단 구조 gate와 범위 scope. gate는 본문·표 셀과 같은
 * 규칙(`siblingStructure`: 개체가 든 문단·빈 문단은 자기와 인접 문단의 병합을 막는다)이고, 범위 scope는 문단마다 따로다(여러 문단
 * 범위 치환은 열지 않는다). 메모는 문단 구조 command를 모두 막는다.
 */
function sublistStructure(
  paragraphs: readonly ViewerParagraph[],
  sectionPath: string,
  structure: SublistStructure
): ParagraphStructureEntry[] {
  const scope = (paragraph: ViewerParagraph) => sublistParagraphRangeScope(sectionPath, structure, paragraph.id)
  if (structure === 'MEMO_TEXT') return paragraphs.map((paragraph) => ({ rangeScope: scope(paragraph), gate: MEMO_STRUCTURE_GATE }))
  // subList의 개체 문단은 읽기 전용이라(글자 anchor context를 열지 않는다) 경계 병합에서도 막는다.
  return siblingStructure(paragraphs, paragraphs.map(editableTexts), sectionPath, scope, true)
    .map((entry, index) => ({ rangeScope: scope(paragraphs[index]), gate: entry.gate }))
}

interface SublistGroup {
  structure: SublistStructure
  paragraphs: readonly ViewerParagraph[]
  /** 쪽 아래 각주면 그 각주 경로. */
  footnotePath?: string
  /** 구역 끝 미주면 그 미주 경로. */
  endnotePath?: string
  /** 이 subList 문단에 각주·미주를 넣을 수 없는 이유. 없으면 넣을 수 있다(본문·표 셀 안 글상자). */
  noteBlock?: EditingCapabilityReason
}

/**
 * 문단 목록 안의 subList 묶음을 문서 순서로 모은다: 각주 번호 표시의 본문, 글상자 글, 메모 본문. 표 셀(깊이 무관)·각주 본문·글상자
 * 글 안도 본다(글자만 든 글상자는 글자만 든 각주·미주를 품을 수 있다). 메모 안은 다시 보지 않는다(글자만 든 메모에는 개체가 없고,
 * 개체가 든 것은 decoder가 anchor를 붙이지 않는다). 미주는 구역 끝 목록 block에 있어 따로 모은다(`sectionSublistGroups`).
 * `noteBlock`은 이 문단들이 든 자리에서 물려받는 각주·미주 넣기 차단 이유(머리말·꼬리말·각주 안)다.
 */
function embeddedSublistGroups(
  paragraphs: readonly ViewerParagraph[],
  groups: SublistGroup[] = [],
  noteBlock?: EditingCapabilityReason
): SublistGroup[] {
  for (const paragraph of paragraphs) {
    for (const item of paragraph.content) {
      if (item.type === 'table') {
        for (const row of item.rows) for (const cell of row.cells) embeddedSublistGroups(cell.paragraphs, groups, noteBlock)
      } else if (item.type === 'object-placeholder') {
        if (item.note) {
          groups.push({ structure: 'NOTE_TEXT', paragraphs: item.note.paragraphs, footnotePath: item.note.sourcePath, noteBlock: 'FOOTNOTE_POSITION' })
          embeddedSublistGroups(item.note.paragraphs, groups, 'FOOTNOTE_POSITION')
        } else if (item.paragraphs?.length && item.kind === 'memo') {
          groups.push({ structure: 'MEMO_TEXT', paragraphs: item.paragraphs, noteBlock: 'FOOTNOTE_POSITION' })
        } else if (item.paragraphs?.length && item.kind === 'text-box') {
          groups.push({ structure: 'TEXT_BOX_TEXT', paragraphs: item.paragraphs, ...(noteBlock ? { noteBlock } : {}) })
          embeddedSublistGroups(item.paragraphs, groups, noteBlock)
        }
      }
    }
  }
  return groups
}

/**
 * section의 모든 subList 묶음. 구역 끝 미주 목록은 쪽 사이에서 나눌 수 있게 미주 문단마다 block이 따로라, 같은 미주(`sourcePath`)의
 * 문단을 다시 하나로 모아 문단 사이 gate를 정한다.
 */
function sectionSublistGroups(section: ViewerSection): SublistGroup[] {
  const groups: SublistGroup[] = []
  const endnotes = new Map<string, ViewerParagraph[]>()
  for (const block of section.blocks) {
    embeddedSublistGroups([block], groups)
    for (const item of block.content) {
      if (item.type !== 'note-list') continue
      for (const note of item.notes) {
        let paragraphs = endnotes.get(note.sourcePath)
        if (!paragraphs) {
          paragraphs = []
          endnotes.set(note.sourcePath, paragraphs)
          groups.push({ structure: 'NOTE_TEXT', paragraphs, endnotePath: note.sourcePath, noteBlock: 'FOOTNOTE_POSITION' })
        }
        paragraphs.push(...note.paragraphs)
        embeddedSublistGroups(note.paragraphs, groups, 'FOOTNOTE_POSITION')
      }
    }
  }
  for (const control of [...section.headers, ...section.footers]) {
    groups.push({ structure: 'HEADER_FOOTER_TEXT', paragraphs: control.paragraphs, noteBlock: 'NOTE_IN_HEADER_FOOTER' })
    embeddedSublistGroups(control.paragraphs, groups, 'NOTE_IN_HEADER_FOOTER')
  }
  return groups
}

function paragraphContexts(
  paragraph: ViewerParagraph,
  texts: readonly ViewerText[],
  structure: EditingStructure,
  rangeScope: string,
  cell?: CellContextFlags,
  structureGate?: ParagraphStructureGate
): EditingAnchorContext[] {
  return texts.map((text) => {
    const anchorGate = structureGate ? anchorStructureGate(paragraph, structureGate, text.sourceAnchor!.textNodeId) : undefined
    const gate = anchorGate && Object.keys(anchorGate).length ? { structureGate: anchorGate } : {}
    // 개체 앞·뒤 합성 caret은 글자가 없는 caret 하나라 쪽마다 범위 scope를 따로 둬 개체를 사이에 둔 범위를 만들지 않는다.
    const objectCaret = parseBesideCaretAnchorId(text.sourceAnchor!.textNodeId)
    const isObjectCaret = objectCaret?.kind === 'object'
    return {
    sectionPath: text.sourceAnchor!.sectionPath,
    textNodeId: text.sourceAnchor!.textNodeId,
    text: text.text,
    charStyleId: text.charStyleId,
    paraStyleId: paragraph.paraStyleId,
    paragraphId: paragraph.id,
    rangeScope: isObjectCaret ? `${rangeScope}:object-${objectCaret.side}` : rangeScope,
    structure,
    ...(cell ? { cellStyleId: cell.cellStyleId, cellStructureEditable: cell.cellStructureEditable, tableStructureEditable: cell.tableStructureEditable } : {}),
    ...(isEmptyParagraphAnchorId(text.sourceAnchor!.textNodeId) ? { emptyParagraph: true } : {}),
    ...(isObjectCaret ? { objectCaret: true } : {}),
    ...gate
    }
  })
}

/**
 * 문단 gate를 anchor 하나의 gate로 좁힌다(2단계 B). 구조 규칙을 통과하지 못한 문단(`gate.split`이 있다)이라도 decoder가 정한
 * `structureSplit`(편집 코어와 같은 `paragraphSplitAnalysis`)에 든 anchor는 Enter 분할을 연다. 경계 병합은 문단끼리 열렸어도 문단 맨 앞
 * caret(`startCaret`: 앞에 개체가 없는 첫 `hp:t`, 없으면 빈 문단·표/개체 앞 합성 caret)에서만 앞 문단과, 맨 끝 caret(`endCaret`)에서만
 * 뒤 문단과 합친다.
 * capability(`paragraphContexts`)와 renderer(문단 입력 surface마다)가 같은 함수를 쓴다.
 */
const OPENABLE_STRUCTURE_BLOCKS: ReadonlySet<EditingCapabilityReason> = new Set<EditingCapabilityReason>([
  'PARAGRAPH_HAS_OBJECT', 'PARAGRAPH_COMPLEX_RUN', 'EMPTY_PARAGRAPH', 'TABLE_PARAGRAPH'
])

export function anchorStructureGate(
  paragraph: ViewerParagraph,
  gate: ParagraphStructureGate,
  textNodeId: string
): ParagraphStructureGate {
  const split = paragraph.structureSplit
  const own = gate.split
  // 문단 자체의 구조 사유만 좁힌다(메모 본문 `SUBLIST_TEXT` 같은 자리 사유는 그대로 막는다).
  if (!split || !own || !OPENABLE_STRUCTURE_BLOCKS.has(own)) return gate
  const result: ParagraphStructureGate = {}
  if (!split.texts.includes(textNodeId)) result.split = own
  const previous = gate.mergePrevious ?? (split.startCaret === textNodeId ? undefined : own)
  const next = gate.mergeNext ?? (split.endCaret === textNodeId ? undefined : own)
  if (previous) result.mergePrevious = previous
  if (next) result.mergeNext = next
  return result
}

const isEmptyParagraphTexts = (texts: readonly ViewerText[] | undefined): boolean =>
  Boolean(texts?.some((text) => isEmptyParagraphAnchorId(text.sourceAnchor?.textNodeId)))

/** 문단 구조 command에서 이 문단 자체를 막는 이유(빈 문단·구조 규칙 위반). */
function ownStructureBlock(
  paragraph: ViewerParagraph,
  texts: readonly ViewerText[] | undefined
): EditingCapabilityReason | undefined {
  if (!texts) return 'PARAGRAPH_HAS_OBJECT'
  if (isEmptyParagraphTexts(texts)) return 'EMPTY_PARAGRAPH'
  const block: ParagraphStructureBlock | undefined = paragraph.structureBlock
  return block
}

/**
 * viewer 문단의 경계 병합 모양(편집 코어 `sourceMergeSide`와 같은 값). 구조 규칙을 통과한 문단은 글자 anchor 첫·마지막이 맨 앞·맨 끝
 * caret이고, 아니면 decoder가 채운 `structureSplit`(개체 문단 규칙)을 쓴다.
 */
function viewerMergeSide(
  paragraph: ViewerParagraph,
  texts: readonly ViewerText[] | undefined,
  block: EditingCapabilityReason | undefined,
  textOnly: boolean
): ParagraphMergeSide {
  const locator = paragraph.content.some((item) => item.type === 'text' && Boolean(item.sourceAnchor))
  const blocked = (reason: EditingCapabilityReason | undefined): ParagraphMergeSide => ({
    ok: false,
    violation: { block: reason === 'PARAGRAPH_COMPLEX_RUN' ? 'PARAGRAPH_COMPLEX_RUN' : 'PARAGRAPH_HAS_OBJECT', message: '' },
    removable: false, stayLeft: false, table: false, startText: false, endText: false, startCaret: false, endCaret: false, locator
  })
  if (textOnly && !texts) return blocked(block ?? 'PARAGRAPH_HAS_OBJECT')
  if (!paragraph.structureBlock) {
    // 글자 없는 `hp:t`만 든 문단은 빈 문단이다(쪽·단 나누기가 걸렸으면 지우지 않고 전처럼 합친다). 편집 코어 `sourceMergeSide`와 같다.
    const removable = Boolean(texts) && texts!.every((text) => text.text === '') && !paragraph.pageBreak && !paragraph.columnBreak
    return texts
      ? { ok: true, removable, stayLeft: false, table: false, startText: true, endText: true, startCaret: true, endCaret: true, locator }
      : blocked(block ?? 'PARAGRAPH_HAS_OBJECT')
  }
  const split = paragraph.structureSplit
  if (!split || !split.mergeFirst) return blocked(block ?? paragraph.structureBlock)
  return {
    ok: true,
    removable: split.removable === true,
    stayLeft: !split.mergeSecond,
    table: split.table === true,
    startText: split.leadingText !== undefined,
    endText: split.trailingText !== undefined,
    startCaret: split.startCaret !== undefined,
    endCaret: split.endCaret !== undefined,
    locator
  }
}

/**
 * 같은 부모(구역 본문 또는 표 셀) 안 문단 목록의 문단 구조 gate와 여러 문단 범위 scope.
 * 문단 구조 command를 받을 수 없는 문단(개체가 든 문단·빈 문단·표나 그림만 든 문단)은 여러 문단 범위를 끊는다:
 * 그 문단은 문단 하나 scope를 쓰고, 그 뒤의 문단은 새 구간 scope(`${baseScope}:${구간 번호}`, 첫 구간은 `baseScope`)를 쓴다.
 */
function siblingStructure(
  paragraphs: readonly ViewerParagraph[],
  paragraphTexts: ReadonlyArray<readonly ViewerText[] | undefined>,
  baseScope: string,
  ownScope: (paragraph: ViewerParagraph) => string,
  textOnly = false
): { rangeScope: string; gate: ParagraphStructureGate }[] {
  const blocks = paragraphs.map((paragraph, index) => ownStructureBlock(paragraph, paragraphTexts[index]))
  // 경계 병합은 편집 코어와 같은 결정(`paragraphMergeDecision`, 2026-12-14): 빈 문단 지우기, 표·그림·개체가 든 문단과 합치기.
  const sides = paragraphs.map((paragraph, index) => viewerMergeSide(paragraph, paragraphTexts[index], blocks[index], textOnly))
  const mergeReason = (firstIndex: number, direction: 'previous' | 'next'): EditingCapabilityReason | undefined => {
    const first = sides[firstIndex]
    const second = sides[firstIndex + 1]
    const decision = paragraphMergeDecision(first, second, direction)
    if (decision.kind !== 'blocked') return undefined
    const caretIndex = direction === 'previous' ? firstIndex + 1 : firstIndex
    const neighborIndex = direction === 'previous' ? firstIndex : firstIndex + 1
    if (!sides[caretIndex].ok) return blocks[caretIndex] ?? decision.block.block
    if (!sides[neighborIndex].ok && !sides[neighborIndex].removable) return blocks[neighborIndex] ?? decision.block.block
    return first.table && second.table ? 'TABLE_PARAGRAPH' : decision.block.block
  }
  let segment = 0
  let previousBlocked = false
  return paragraphs.map((paragraph, index) => {
    const block = blocks[index]
    const gate: ParagraphStructureGate = block ? { split: block } : {}
    const mergePrevious = index > 0 ? mergeReason(index - 1, 'previous') : block
    const mergeNext = index < paragraphs.length - 1 ? mergeReason(index, 'next') : block
    if (mergePrevious) gate.mergePrevious = mergePrevious
    if (mergeNext) gate.mergeNext = mergeNext
    if (block) {
      previousBlocked = true
      return { rangeScope: ownScope(paragraph), gate }
    }
    if (previousBlocked && index > 0) segment += 1
    previousBlocked = false
    return { rangeScope: segment ? `${baseScope}:${segment}` : baseScope, gate }
  })
}

/**
 * 셀이 구조 command 대상이 아닌 이유(`cellStructureBlockers`). 순서는 고정이다.
 * - `nested`: 셀 안에 다시 든 표(안쪽 표)의 셀
 * - `merged`: 행·열 병합 셀(rowSpan·colSpan이 1이 아님)
 * - `header`: 머리글 셀
 * - `multi-run`: 글자 run이 여러 개인 문단이 있다
 * - `empty-sibling`: `hp:t`가 없는 빈 문단(합성 anchor)이 있다
 * - `object-sibling`: 개체(표·그림·수식 등)가 들어 글자 anchor만으로 되지 않은 문단이 있다
 */
export type CellStructureBlocker = 'nested' | 'merged' | 'header' | 'multi-run' | 'empty-sibling' | 'object-sibling'

/**
 * 셀이 구조 command(병합·분할, 셀 style. 행·열 추가·삭제는 `tableStructureBlockers`)의 대상이 될 수 없는 이유 목록. 비었으면 대상이다.
 * text 입력은 이 조건과 무관하게 source anchor가 있는 run이면 허용한다. 편집 coverage 측정도 같은 함수로 사유를 센다.
 */
export function cellStructureBlockers(cell: ViewerTableCell, nested: boolean): CellStructureBlocker[] {
  const paragraphTexts = cell.paragraphs.map(editableTexts)
  const blockers: CellStructureBlocker[] = []
  if (nested) blockers.push('nested')
  if (cell.rowSpan !== 1 || cell.columnSpan !== 1) blockers.push('merged')
  if (cell.header) blockers.push('header')
  if (paragraphTexts.some((texts) => texts && texts.length > 1)) blockers.push('multi-run')
  // 빈 문단 합성 anchor가 있는 셀은 행열 command가 쓸 `hp:t`가 없으므로 text 전용으로 둔다.
  if (paragraphTexts.some((texts) => isEmptyParagraphTexts(texts))) blockers.push('empty-sibling')
  if (!paragraphTexts.length || paragraphTexts.some((texts) => !texts)) blockers.push('object-sibling')
  return blockers
}

/**
 * 표 행·열 command(추가·삭제)를 이 셀 기준으로 열 수 없는 이유(`tableStructureBlockers`). 순서는 고정이다.
 * - `merged-table`: 표 어딘가에 행·열 병합 셀(rowSpan·colSpan이 1이 아님)이 있고, 그 병합이 이 셀의 행·열에 걸친다
 *   (병합이 선택 행·열 밖에만 있으면 연다, {@link mergedTableCellOpen}, 2단계 C3)
 * - `header`: 머리글 셀
 * 셀 내용(여러 run·빈 문단·개체 문단, 2단계 C1)과 표 깊이(안쪽 표의 셀·안쪽 표가 든 바깥 표, 2단계 C2)는 보지 않는다. 편집
 * 코어(`table_patch.ts` `assertRectangularTable`)는 같은 geometry를 원문에서 다시 검사한다.
 */
export type TableStructureBlocker = 'merged-table' | 'header'

export function tableStructureBlockers(table: ViewerTable, cell: ViewerTableCell): TableStructureBlocker[] {
  const blockers: TableStructureBlocker[] = []
  if (
    table.rows.some((row) => row.cells.some((candidate) => candidate.rowSpan !== 1 || candidate.columnSpan !== 1)) &&
    !mergedTableCellOpen(table, cell)
  ) {
    blockers.push('merged-table')
  }
  if (cell.header) blockers.push('header')
  return blockers
}

/**
 * 병합 셀이 있는 표에서 이 셀 기준 행·열 command를 열 수 있는지(2단계 C3). 셀이 표 칸을 빈틈·겹침 없이 한 번씩 덮고(행 순서 =
 * `row`, 행 안 `column` 오름차순), 선택 셀은 1×1, 선택 행을 덮는 셀은 모두 그 행에서 시작하는 rowSpan 1 셀, 선택 열을 덮는 셀은
 * 모두 그 열에서 시작하는 colSpan 1 셀이고 너비가 같아야 한다. 편집 코어(`table_patch.ts` `assertMergedTable`)가 원문에서 같은
 * 조건을 다시 본다.
 */
function mergedTableCellOpen(table: ViewerTable, cell: ViewerTableCell): boolean {
  const rowCount = table.rows.length
  const columnCount = table.columnCount
  if (table.rowCount !== rowCount || !Number.isSafeInteger(columnCount) || columnCount < 1) return false
  const covered = new Uint8Array(rowCount * columnCount)
  const cells: ViewerTableCell[] = []
  for (const [rowIndex, row] of table.rows.entries()) {
    let previousColumn = -1
    for (const candidate of row.cells) {
      const { row: start, column, rowSpan, columnSpan } = candidate
      if (
        start !== rowIndex || ![column, rowSpan, columnSpan].every(Number.isSafeInteger) || column <= previousColumn ||
        rowSpan < 1 || columnSpan < 1 || start + rowSpan > rowCount || column + columnSpan > columnCount
      ) return false
      previousColumn = column
      for (let r = start; r < start + rowSpan; r += 1) {
        for (let c = column; c < column + columnSpan; c += 1) covered[r * columnCount + c] += 1
      }
      cells.push(candidate)
    }
  }
  if (covered.some((count) => count !== 1)) return false
  const rowCells = cells.filter((candidate) => candidate.row <= cell.row && cell.row < candidate.row + candidate.rowSpan)
  const columnCells = cells.filter((candidate) => candidate.column <= cell.column && cell.column < candidate.column + candidate.columnSpan)
  const clean = cell.rowSpan === 1 && cell.columnSpan === 1 &&
    rowCells.every((candidate) => candidate.row === cell.row && candidate.rowSpan === 1) &&
    columnCells.every((candidate) => candidate.column === cell.column && candidate.columnSpan === 1)
  if (clean) return columnCells.every((candidate) => candidate.width === cell.width)
  return mergedLineOpen(table, cells, cell)
}

/**
 * 병합이 선택 행·열에 걸친 셀(2단계 C4). 편집 코어 일반 병합 경로(`table_patch.ts` `planMergedLine`)가 이 셀 기준 행 아래 추가·열 오른쪽
 * 추가·행 삭제를 모두 받는지: 머리글 셀이 없는 표, 새 행·열에 만들 셀이 있고(기준 행·열을 덮는 셀이 모두 넣는 선을 가로지르지 않음),
 * 기준 열(선택 셀 끝 열)의 colSpan 1 셀 너비가 하나로 정해지며, 행을 지워도 행이 남는다. 열 삭제는 코어가 따로 거부할 수 있다(선택
 * 셀이 모든 열을 덮거나 셀이 남지 않는 행이 생길 때, 2단계 C3 열 삭제와 같다).
 */
function mergedLineOpen(table: ViewerTable, cells: readonly ViewerTableCell[], cell: ViewerTableCell): boolean {
  if (cells.some((candidate) => candidate.header)) return false
  const lastRow = cell.row + cell.rowSpan - 1
  const rowTemplates = cells.filter((candidate) => candidate.row <= lastRow && lastRow < candidate.row + candidate.rowSpan &&
    candidate.row + candidate.rowSpan - 1 === lastRow)
  const lastColumn = cell.column + cell.columnSpan - 1
  const columnTemplates = cells.filter((candidate) => candidate.column <= lastColumn && lastColumn < candidate.column + candidate.columnSpan &&
    candidate.column + candidate.columnSpan - 1 === lastColumn)
  const widths = new Set(cells.filter((candidate) => candidate.columnSpan === 1 && candidate.column === lastColumn).map((candidate) => candidate.width))
  return rowTemplates.length > 0 && columnTemplates.length > 0 && widths.size === 1 && cell.rowSpan < table.rows.length
}

function isStructureEditableCell(cell: ViewerTableCell, nested: boolean): boolean {
  return cellStructureBlockers(cell, nested).length === 0
}

/**
 * 표 셀 문단의 글자 anchor. 셀 문단에 든 안쪽 표는 그 문단 바로 뒤에 같은 규칙으로 센다(`nested`). 안쪽 표·병합·머리글 셀과
 * 여러 run·빈 문단·개체 문단이 있는 셀은 셀 구조 command(병합·분할·셀 모양)를 열지 않는다(`cellStructureEditable` false).
 *
 * 문단 구조(Enter·경계 병합)는 셀 종류와 상관없이 문단마다 정한다(2단계 A1~A3): 셀 안 문단 목록에 본문과 같은 규칙
 * (`cellParagraphStructure` → `siblingStructure`)을 걸어 개체가 든 문단·빈 문단은 자기와 이웃 문단의 나눔·병합만 막는다.
 * 편집 코어(`paragraph_patch.ts` `locateParagraph`)도 가장 가까운 `hp:tc`의 `hp:subList` 문단이면 병합·머리글·깊이와 상관없이 받는다.
 * 여러 문단 범위 치환은 셀 구조 편집이 되는 셀에서만 연다(다른 셀은 범위 scope가 문단 하나다).
 */
function tableContexts(table: ViewerTable, sectionPath: string, nested = false): EditingAnchorContext[] {
  return table.rows.flatMap((row) => row.cells.flatMap((cell) => {
    // 쪽을 넘어 나뉜 셀 조각은 layout 단계에서만 생기며 조각 사이 caret·선택 복원을 검증하지 않았으므로 제외한다.
    if (cell.splitTop || cell.splitBottom || !cell.paragraphs.length) return []
    const cellScope = `${sectionPath}:table-cell:${cell.sourceCellId ?? `${table.id}:r${cell.row}c${cell.column}`}`
    const paragraphTexts = cell.paragraphs.map(editableTexts)
    const cellStructureEditable = isStructureEditableCell(cell, nested)
    const tableStructureEditable = tableStructureBlockers(table, cell).length === 0
    const paragraphScope = (paragraph: ViewerParagraph) => `${cellScope}:paragraph:${paragraph.id}`
    // 개체가 든 문단·빈 문단은 문단 나눔·병합·여러 문단 범위에서 빠진다.
    const structure = cellParagraphStructure(cell.paragraphs, cellScope)
    return cell.paragraphs.flatMap((paragraph, index) => {
      const texts = paragraphTexts[index]
      const inner = paragraph.content.flatMap((item) => item.type === 'table' ? tableContexts(item, sectionPath, true) : [])
      if (!texts) {
        // 안쪽 표·그림이 든 셀 문단의 글자(S1). 이런 셀은 셀 구조 편집이 안 되는 셀(`cellStructureEditable` false)이다. Enter·경계 병합은 anchor마다 gate로 정한다.
        const objectTexts = objectParagraphTexts(paragraph)
        const own = objectTexts
          ? objectParagraphContexts(paragraph, objectTexts, sectionPath, 'TABLE_CELL_TEXT', { cellStyleId: cell.borderFillId, cellStructureEditable, tableStructureEditable }, structure[index].gate)
          : []
        return [...own, ...inner]
      }
      // 셀 구조 편집이 안 되는 셀은 여러 문단 범위 치환을 아직 열지 않으므로 선택 범위를 문단 하나로 묶는다.
      const rangeScope = cellStructureEditable ? structure[index].rangeScope : paragraphScope(paragraph)
      return [...paragraphContexts(paragraph, texts, 'TABLE_CELL_TEXT', rangeScope, {
        cellStyleId: cell.borderFillId,
        cellStructureEditable,
        tableStructureEditable
      }, structure[index].gate), ...inner]
    })
  }))
}

function paragraphSourcePath(paragraph: ViewerParagraph): string | undefined {
  for (const item of paragraph.content) {
    if (item.type === 'text' && item.sourceAnchor) return item.sourceAnchor.sectionPath
    if (item.type === 'note-list' || (item.type === 'object-placeholder' && item.note)) {
      for (const note of item.type === 'note-list' ? item.notes : [item.note!]) {
        for (const nested of note.paragraphs) {
          const path = paragraphSourcePath(nested)
          if (path) return path
        }
      }
    }
    if (item.type === 'object-placeholder' && item.paragraphs) {
      for (const nested of item.paragraphs) {
        const path = paragraphSourcePath(nested)
        if (path) return path
      }
    }
    if (item.type === 'table') {
      for (const row of item.rows) {
        for (const cell of row.cells) {
          for (const nested of cell.paragraphs) {
            const path = paragraphSourcePath(nested)
            if (path) return path
          }
        }
      }
    }
  }
  return undefined
}

function topLevelStructure(
  blocks: readonly ViewerParagraph[],
  blockTexts: ReadonlyArray<readonly ViewerText[] | undefined>,
  sectionPath: string
): { rangeScope: string; gate: ParagraphStructureGate }[] {
  return siblingStructure(blocks, blockTexts, `${sectionPath}:top-level`, (paragraph) =>
    isEmptyParagraphTexts(blockTexts[blocks.indexOf(paragraph)])
      ? `${sectionPath}:empty-paragraph:${paragraph.id}`
      : `${sectionPath}:paragraph:${paragraph.id}`
  )
}

type ParagraphStructureEntry = { rangeScope: string; gate: ParagraphStructureGate }

/**
 * section별 결과 cache. ViewerSection은 만든 뒤 바꾸지 않으므로(편집 projection patch는 바뀐 section만 새 object로 바꾼다)
 * 편집 뒤에는 바뀐 section만 다시 계산한다.
 */
const sectionStructures = new WeakMap<ViewerSection, ReadonlyArray<readonly [string, ParagraphStructureEntry]>>()
const sectionContexts = new WeakMap<ViewerSection, readonly EditingAnchorContext[]>()

function sectionSourcePath(section: ViewerSection): string | undefined {
  return [
    ...section.blocks,
    ...section.headers.flatMap((control) => control.paragraphs),
    ...section.footers.flatMap((control) => control.paragraphs)
  ].map(paragraphSourcePath).find((path): path is string => Boolean(path))
}

/**
 * subList 문단의 글자 anchor. 문단마다 범위 scope를 따로 두고 문단 구조 gate는 그 subList 안 규칙(`sublistStructure`)을 쓴다.
 * 개체가 든 글상자·메모처럼 decoder가 anchor를 붙이지 않는 문단과 표·그림이 든 문단(셀 포함)은 읽기 전용으로 남는다.
 */
function sublistContexts(group: SublistGroup, sectionPath: string): EditingAnchorContext[] {
  const structure = sublistStructure(group.paragraphs, sectionPath, group.structure)
  return group.paragraphs.flatMap((paragraph, index) => {
    const texts = editableTexts(paragraph)
    if (!texts) return []
    const contexts = paragraphContexts(paragraph, texts, group.structure, structure[index].rangeScope, undefined, structure[index].gate)
    const extra = {
      ...(group.footnotePath ? { footnotePath: group.footnotePath } : {}),
      ...(group.endnotePath ? { endnotePath: group.endnotePath } : {}),
      ...(group.noteBlock ? { noteBlock: group.noteBlock } : {})
    }
    return Object.keys(extra).length ? contexts.map((context) => ({ ...context, ...extra })) : contexts
  })
}

function sectionParagraphStructure(section: ViewerSection): ReadonlyArray<readonly [string, ParagraphStructureEntry]> {
  const cached = sectionStructures.get(section)
  if (cached) return cached
  const sectionPath = sectionSourcePath(section)
  const structure = sectionPath ? topLevelStructure(section.blocks, section.blocks.map(editableTexts), sectionPath) : []
  const result: Array<readonly [string, ParagraphStructureEntry]> = sectionPath
    ? section.blocks.map((paragraph, index) => [paragraph.id, structure[index]] as const)
    : []
  if (sectionPath) {
    for (const group of sectionSublistGroups(section)) {
      const entries = sublistStructure(group.paragraphs, sectionPath, group.structure)
      group.paragraphs.forEach((paragraph, index) => result.push([paragraph.id, entries[index]] as const))
    }
  }
  sectionStructures.set(section, result)
  return result
}

/**
 * 구역 본문 문단과 subList(각주·미주·머리말·꼬리말·글상자·메모) 문단 id → 문단 구조 gate·범위 scope. renderer가 문단 입력
 * surface의 Enter·Backspace·Delete와 범위 scope를 capability와 같게 정하는 데 쓴다(표 셀은 셀 안 문단만 보면 되므로 renderer가
 * 같은 규칙을 셀 안에서 쓴다). subList 문단의 범위 scope는 문단 하나다.
 */
export function topLevelParagraphStructure(
  document: ViewerDocument
): Map<string, ParagraphStructureEntry> {
  const result = new Map<string, ParagraphStructureEntry>()
  for (const section of document.sections) {
    for (const [id, entry] of sectionParagraphStructure(section)) result.set(id, entry)
  }
  return result
}

/**
 * 표 셀 문단 목록(셀 종류 무관)의 문단 구조 gate와 범위 scope. 범위 scope는 셀 구조 편집이 되는 셀에서만 쓴다. `cellScope`는 셀 범위 scope(`…:table-cell:…`)이고
 * capability(`tableContexts`)와 renderer가 같은 함수로 같은 값을 얻는다.
 */
export function cellParagraphStructure(
  paragraphs: readonly ViewerParagraph[],
  cellScope: string
): { rangeScope: string; gate: ParagraphStructureGate }[] {
  return siblingStructure(paragraphs, paragraphs.map(editableTexts), cellScope, (paragraph) => `${cellScope}:paragraph:${paragraph.id}`)
}

function sectionAnchorContexts(section: ViewerSection): readonly EditingAnchorContext[] {
  const cached = sectionContexts.get(section)
  if (cached) return cached
  const sectionPath = sectionSourcePath(section)
  let result: EditingAnchorContext[] = []
  if (sectionPath) {
    const blockTexts = section.blocks.map(editableTexts)
    // 빈 문단(`empty-paragraph`)·개체가 든 문단(`paragraph`)은 여러 문단 범위 치환에 끼지 않도록 문단마다 따로 scope를 둔다.
    const structure = topLevelStructure(section.blocks, blockTexts, sectionPath)
    result = section.blocks.flatMap((paragraph, index) => {
      const texts = blockTexts[index]
      const objectTexts = texts ? undefined : objectParagraphTexts(paragraph)
      const topLevel = texts
        ? paragraphContexts(paragraph, texts, 'TOP_LEVEL_TEXT', structure[index].rangeScope, undefined, structure[index].gate)
        : objectTexts
          ? objectParagraphContexts(paragraph, objectTexts, sectionPath, 'TOP_LEVEL_TEXT', undefined, structure[index].gate)
          : []
      const tables = paragraph.content.flatMap((item) => item.type === 'table' ? tableContexts(item, sectionPath) : [])
      return [...topLevel, ...tables]
    })
    // 각주 본문은 번호 표시가 놓인 쪽 아래에, 미주는 구역 끝 목록에 그리지만 원본 위치(번호 표시가 든 문단)에서 센다.
    // 글상자·메모 글은 개체가 놓인 문단에서 센다.
    result.push(...sectionSublistGroups(section).flatMap((group) => sublistContexts(group, sectionPath)))
  }
  sectionContexts.set(section, result)
  return result
}

export function listEditingAnchorContexts(document: ViewerDocument): EditingAnchorContext[] {
  return document.sections.flatMap((section) => sectionAnchorContexts(section))
}

function safeOffset(text: string, requested: number): number {
  let offset = Number.isFinite(requested) ? Math.floor(requested) : 0
  offset = Math.max(0, Math.min(offset, text.length))
  if (!isSurrogateBoundarySafe(text, offset)) offset -= 1
  return offset
}

export function reconcileEditingSelection(
  document: ViewerDocument,
  selection: EditorSelection | undefined
): EditingSelectionProjection {
  if (!selection) return { status: 'CLEARED' }
  const contexts = listEditingAnchorContexts(document).filter(
    (context) => context.sectionPath === selection.sectionPath
  )
  const anchor = contexts.find((context) => context.textNodeId === selection.anchorTextNodeId)
  const focus = contexts.find((context) => context.textNodeId === selection.focusTextNodeId)
  if (!anchor && !focus) return { status: 'CLEARED' }
  if (!anchor || !focus || anchor.rangeScope !== focus.rangeScope) {
    const survivor = focus ?? anchor!
    const requested = focus ? selection.focusOffset : selection.anchorOffset
    const offset = safeOffset(survivor.text, requested)
    return {
      status: 'COLLAPSED',
      selection: {
        sectionPath: survivor.sectionPath,
        anchorTextNodeId: survivor.textNodeId,
        anchorOffset: offset,
        focusTextNodeId: survivor.textNodeId,
        focusOffset: offset
      }
    }
  }
  const anchorOffset = safeOffset(anchor.text, selection.anchorOffset)
  const focusOffset = safeOffset(focus.text, selection.focusOffset)
  return {
    selection: { ...selection, anchorOffset, focusOffset },
    status:
      anchorOffset === selection.anchorOffset && focusOffset === selection.focusOffset
        ? 'CURRENT'
        : 'CLAMPED'
  }
}

const unavailable = (reason: EditingCapabilityReason): EditingCapabilityState => ({
  available: false,
  reason
})

export function editingCapabilities(
  document: ViewerDocument | null | undefined,
  selection: EditorSelection | undefined
): EditingCapabilities {
  if (!document || !selection) {
    const state = unavailable('NO_SELECTION')
    return {
      selection: state,
      text: state,
      characterStyle: state,
      paragraphStyle: state,
      paragraphStructure: state,
      cellStyle: state,
      tableStructure: state,
      footnote: state,
      endnote: state
    }
  }
  const contexts = listEditingAnchorContexts(document)
  const anchor = contexts.find((context) => context.textNodeId === selection.anchorTextNodeId)
  const focus = contexts.find((context) => context.textNodeId === selection.focusTextNodeId)
  if (!anchor || !focus) {
    const state = unavailable('STALE_SELECTION')
    return {
      selection: state,
      text: state,
      characterStyle: state,
      paragraphStyle: state,
      paragraphStructure: state,
      cellStyle: state,
      tableStructure: state,
      footnote: state,
      endnote: state
    }
  }
  if (anchor.rangeScope !== focus.rangeScope) {
    const state = unavailable('CROSS_STRUCTURE_SELECTION')
    return {
      selection: state,
      text: state,
      characterStyle: state,
      paragraphStyle: state,
      paragraphStructure: state,
      cellStyle: state,
      tableStructure: state,
      footnote: state,
      endnote: state,
      focus
    }
  }
  const projection = reconcileEditingSelection(document, selection)
  if (!projection.selection || projection.status !== 'CURRENT') {
    const state = unavailable('STALE_SELECTION')
    return {
      selection: state,
      text: state,
      characterStyle: state,
      paragraphStyle: state,
      paragraphStructure: state,
      cellStyle: state,
      tableStructure: state,
      footnote: state,
      endnote: state,
      focus
    }
  }
  const topLevel = anchor.structure === 'TOP_LEVEL_TEXT' && focus.structure === 'TOP_LEVEL_TEXT'
  const tableCell = anchor.structure === 'TABLE_CELL_TEXT' && focus.structure === 'TABLE_CELL_TEXT'
  // 같은 범위 scope 안이므로 anchor·focus의 구조는 같다.
  const memo = anchor.structure === 'MEMO_TEXT'
  const sublist = anchor.structure === 'NOTE_TEXT' || anchor.structure === 'HEADER_FOOTER_TEXT' || anchor.structure === 'TEXT_BOX_TEXT'
  const tableParagraph = anchor.tableParagraph === true || focus.tableParagraph === true
  const tableCaret = anchor.tableCaret === true || focus.tableCaret === true
  const objectParagraph = anchor.objectParagraph === true || focus.objectParagraph === true
  const objectCaret = anchor.objectCaret === true || focus.objectCaret === true
  const structuralCell = tableCell && anchor.cellStructureEditable === true && focus.cellStructureEditable === true
  const sameRun = anchor.textNodeId === focus.textNodeId
  const sameParagraph = anchor.paragraphId === focus.paragraphId
  const emptyParagraph = anchor.emptyParagraph === true || focus.emptyParagraph === true
  // 글자·문단 모양은 본문, 표 셀(병합·머리글 셀 포함), 각주·미주·머리말·꼬리말·글상자 문단 모두 같은 run·문단 조건만 본다.
  // 셀 안에 다시 든 표(안쪽 표)의 셀도 같다(모양 patch가 표 셀 문단을 깊이와 상관없이 받는다).
  // 빈 문단은 글자 run이 아직 없으므로 첫 입력 전에는 문단 모양만 연다. 메모 본문은 글자와 글자·문단 모양만,
  // 표가 든 문단은 글자와(표 앞·뒤 caret이 아니면) 문단 모양만 연다. 그림만 든 문단은 글자·글자 모양·문단 모양을 연다(글자 모양은
  // 그림이 든 run을 그림 쪽과 글자 쪽으로 나눈다, `style_patch.ts`의 `splitAroundSiblings`).
  const characterStyle = (): EditingCapabilityState => {
    if (!topLevel && !tableCell && !sublist && !memo) return unavailable('TABLE_CELL_STRUCTURE')
    if (tableParagraph) return unavailable('TABLE_PARAGRAPH')
    if (emptyParagraph) return unavailable('EMPTY_PARAGRAPH')
    // 개체 앞·뒤 합성 caret은 글자가 없으므로 첫 입력 뒤에 글자 모양을 연다.
    if (objectCaret) return unavailable('PARAGRAPH_HAS_OBJECT')
    // 같은 범위 scope 안 여러 run·문단도 연다. 사이 표·개체 문단 글자는 편집 코어가 건너뛰고 요약에 센다(`character_style_range.ts`).
    return { available: true }
  }
  const paragraphStyle = (): EditingCapabilityState => {
    if (!topLevel && !tableCell && !sublist && !memo) return unavailable('TABLE_CELL_STRUCTURE')
    if (tableCaret) return unavailable('TABLE_PARAGRAPH')
    if (objectCaret) return unavailable('PARAGRAPH_HAS_OBJECT')
    return sameParagraph ? { available: true } : unavailable('MULTI_PARAGRAPH_SELECTION')
  }
  const paragraphStructure = (): EditingCapabilityState => {
    if (memo) return unavailable('SUBLIST_TEXT')
    // 표·그림이 든 문단, 빈 문단, 표 앞·뒤 caret도 anchor마다 gate(`anchorStructureGate`)로 정한다(2단계 B).
    // 표 셀 문단은 셀 종류(안쪽 표·병합·머리글)와 상관없이 문단마다 gate(`structureGate`)로 정한다(2단계 A1~A3).
    if (!topLevel && !tableCell && !sublist) return unavailable('TABLE_CELL_STRUCTURE')
    if (focus.structureGate?.split) return unavailable(focus.structureGate.split)
    return sameRun ? { available: true } : unavailable('MULTI_RUN_SELECTION')
  }
  // 각주·미주는 본문·표 셀·글상자 문단 글자 사이의 접힌 caret에 넣는다(편집 코어 `noteHostViolation`과 같은 자리). 머리말·꼬리말과
  // 각주·미주·메모 본문 안은 막는다.
  const note = (): EditingCapabilityState => {
    if (focus.noteBlock) return unavailable(focus.noteBlock)
    if (!topLevel && !tableCell && anchor.structure !== 'TEXT_BOX_TEXT') return unavailable('FOOTNOTE_POSITION')
    return sameRun && selection.anchorOffset === selection.focusOffset && !tableParagraph && !objectParagraph && !emptyParagraph && !objectCaret
      ? { available: true }
      : unavailable('FOOTNOTE_POSITION')
  }
  return {
    selection: { available: true },
    text: { available: true },
    characterStyle: characterStyle(),
    paragraphStyle: paragraphStyle(),
    paragraphStructure: paragraphStructure(),
    cellStyle: !structuralCell || !focus.cellStyleId
      ? unavailable('TABLE_CELL_STRUCTURE')
      : { available: true },
    // 행·열 command는 셀 글자와 글자 없는 셀 문단의 합성 caret(빈 문단·수식·그림 앞뒤)에서 연다(2단계, 글자 없는 표). 편집 코어
    // (`table_patch.ts` `locateTable`)가 그 caret의 셀 문단으로 표를 찾는다. 표 앞뒤 caret은 표 바깥 문단이라 열지 않는다.
    tableStructure: tableCell && anchor.tableStructureEditable === true && focus.tableStructureEditable === true && !tableCaret
      ? { available: true }
      : unavailable('TABLE_CELL_STRUCTURE'),
    footnote: note(),
    endnote: note(),
    focus
  }
}

export function characterStyleCapability(
  selection: EditorSelection | undefined
): EditingCapabilityState {
  // 여러 run·문단 범위도 받는다(구조·scope 검사는 `editingCapabilities`와 편집 코어가 한다).
  if (!selection) return unavailable('NO_SELECTION')
  return { available: true }
}
