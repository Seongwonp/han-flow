import { HwpxSourcePackage } from '../parser/source_package'
import {
  assertXmlCharacters,
  collapseElementToSelfClosing,
  createSourceElement,
  createSourceText,
  decodeXmlEntities,
  elementCloseTag,
  elementOpenTag,
  escapeXmlAttribute,
  findDescendantSourceElements,
  findSourceElements,
  getSourceAttribute,
  parseSourceFragment,
  rawTextOffset,
  replaceElementChildren,
  serializeSourceNode,
  SourceElement,
  SourceNode,
  SourceTree,
  spliceSourceChildren,
  textRaw
} from './source_tree'
import {
  EMPTY_PARAGRAPH_BLOCKING_CONTROLS,
  EMPTY_PARAGRAPH_RUN_CONTROLS,
  besideCaretAnchorId,
  emptyParagraphAnchorId,
  parseBesideCaretAnchorId,
  parseEmptyParagraphAnchorId,
  TableCaretSide
} from './empty_paragraph_anchor'
import { besideCaretTarget, OBJECT_CARET_ELEMENTS, TableCaretAccess, TableCaretTarget } from './table_caret'
import { buildLossReport, HwpxEditConflictError, isSurrogateBoundarySafe } from './xml_scan'
import {
  forgetPackageTrees,
  packageEntryTree,
  putPackageTrees,
  takePackageTrees,
  withSerializedTree
} from './package_trees'

export { HwpxEditConflictError }

export interface HwpxTextAnchor {
  sectionPath: string
  textNodeId: string
  ordinal: number
  text: string
}

/**
 * `hp:t`가 없는 빈 문단, 표만 든 문단의 표 앞·뒤, 개체만 든 문단의 개체 앞·뒤 합성 caret anchor(`empty_paragraph_anchor.ts`). text는 언제나
 * 빈 문자열이고, 첫 입력이 `hp:t`를 만든다.
 */
export interface HwpxEmptyParagraphAnchor {
  sectionPath: string
  textNodeId: string
  /** section 안 모든 `hp:p`의 문서 순서 번호 */
  paragraphOrdinal: number
  /** 첫 입력 글자가 쓸 `charPrIDRef`: 글자를 넣을 run의 값, run이 없으면 문단 style(`hh:style`)의 값 */
  charStyleId: string
  text: ''
  /** 표 앞·뒤 caret이면 그 쪽. 빈 문단 anchor면 없다. */
  tableSide?: TableCaretSide
  /** 개체(수식·그림 등)만 든 문단의 개체 앞·뒤 caret이면 그 쪽. */
  objectSide?: TableCaretSide
}

/** 편집 command가 caret으로 받는 anchor: 실제 `hp:t` 또는 빈 문단의 합성 anchor. */
export type HwpxCaretAnchor =
  | (HwpxTextAnchor & { emptyParagraph?: undefined })
  | (HwpxEmptyParagraphAnchor & { emptyParagraph: true })

export interface ReplaceTextCommand {
  type: 'replace-text'
  revision: number
  sectionPath: string
  textNodeId: string
  from: number
  to: number
  insert: string
  /**
   * inverse 전용. 적용 결과 text가 비면 `hp:t`를 이 자기 닫힘 tag 원문(`<hp:t/>` 등)으로 되돌린다.
   * 빈 `<hp:t/>`에 글자를 넣은 편집을 실행 취소할 때 원본 bytes를 그대로 복원하기 위해 쓴다.
   */
  restoreSelfClosingTag?: string
  /**
   * inverse 전용. `insert`를 기본 escape 대신 이 원문 XML 표기(text·entity·`hp:lineBreak`/`hp:tab` element)로
   * 넣는다. 지운 범위가 attribute 있는 `<hp:tab .../>`, 비표준 entity, 원문 CR/LF처럼 기본 표기가 아니었을 때
   * 실행 취소가 원래 bytes를 그대로 복원하도록 쓴다. 해석한 논리 text는 `insert`와 같아야 한다.
   */
  insertSource?: string
  /**
   * inverse 전용. 빈 문단에 처음 입력하며 만든 `hp:t`를 지운다. text 전체를 지우는 command에만 붙는다.
   * `createdRunTag`가 있으면 `hp:t`를 담으려고 새로 만든 run(이 여는 tag)까지 지운다. `restoreSelfClosingTag`가 있으면
   * 지운 뒤 비게 되는 부모(run 또는 문단)를 이 자기 닫힘 tag 원문으로 되돌린다. 결과는 원래 빈 문단 bytes와 같다.
   */
  removeCreatedText?: { createdRunTag?: string; restoreSelfClosingTag?: string }
}

export interface HwpxLossReport {
  preservedEntries: string[]
  modifiedEntries: string[]
  regeneratedEntries: string[]
  omittedEntries: Array<{ path: string; reason: string }>
  unsupportedFeatures: Array<{
    code: string
    location?: string
    policy: 'preserved' | 'blocked' | 'removed'
  }>
  previewStatus: 'current' | 'stale' | 'omitted'
}

export interface ReplaceTextResult {
  package: HwpxSourcePackage
  inverse: ReplaceTextCommand
  anchor: HwpxTextAnchor
  lossReport: HwpxLossReport
}

const SELF_CLOSING_END = /\s*\/\s*>$/
const LINE_BREAK_TAG = '<hp:lineBreak/>'

/** 자기 닫힘 `<hp:t .../>`를 같은 attribute의 여는 tag `<hp:t ...>`로 바꾼다. */
function expandSelfClosingTag(tag: string): string {
  return tag.replace(SELF_CLOSING_END, '>')
}

function isSelfClosingTextTag(tag: string): boolean {
  return /^<\s*hp:t(?=[\s/])/.test(tag) && SELF_CLOSING_END.test(tag)
}

/**
 * `hp:t` 안의 자기 닫힘 inline control과 그 논리 글자. 묶음 빈칸(`hp:nbSpace`)은 줄을 나누지 않는 빈칸(U+00A0), 고정폭 빈칸
 * (`hp:fwSpace`)은 숫자 폭 빈칸(U+2007)이다. 지우지 않은 control은 원문 element 그대로 남고, 새로 넣는 U+00A0·U+2007은 글자로 쓴다.
 */
export const INLINE_TEXT_CONTROLS: Readonly<Record<string, string>> = {
  'hp:lineBreak': '\n',
  'hp:tab': '\t',
  'hp:nbSpace': '\u00a0',
  'hp:fwSpace': '\u2007'
}

export function escapeXmlText(text: string): string {
  assertXmlCharacters(text)
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/\t/g, '&#9;')
    .replace(/\n/g, '&#10;')
    .replace(/\r/g, '&#13;')
}

/** HWPX hp:t의 논리 텍스트를 OWPML 혼합 콘텐츠로 직렬화한다. */
export function encodeHwpxTextContent(text: string): string {
  return escapeXmlText(text).replace(/&#10;/g, LINE_BREAK_TAG)
}

/**
 * `hp:t` 논리 텍스트를 source tree 자식 node로 만든다. 결과를 직렬화하면
 * {@link encodeHwpxTextContent}와 같은 문자열이 나온다(줄바꿈은 `<hp:lineBreak/>` element).
 */
function hwpxTextContentNodes(text: string): SourceNode[] {
  const nodes: SourceNode[] = []
  escapeXmlText(text)
    .split('&#10;')
    .forEach((segment, index) => {
      if (index > 0) nodes.push(createSourceElement('hp:lineBreak', LINE_BREAK_TAG, true))
      if (segment) nodes.push(createSourceText(segment))
    })
  return nodes
}

/**
 * `hp:t` element의 논리 텍스트. text와 자기 닫힘 inline control(`INLINE_TEXT_CONTROLS`)만 있어야 하고,
 * 그 밖의 자식(comment·CDATA·PI·다른 element)이나 해석할 수 없는 entity가 있으면 undefined다.
 */
function hwpxTextValue(tree: SourceTree, element: SourceElement): string | undefined {
  let text = ''
  for (const child of element.children) {
    if (child.kind === 'text') {
      try {
        text += decodeXmlEntities(textRaw(tree, child))
      } catch {
        return undefined
      }
    } else if (child.kind === 'element' && child.sourceSelfClosing && child.selfClosing) {
      const control = INLINE_TEXT_CONTROLS[child.name]
      if (control === undefined) return undefined
      text += control
    } else {
      return undefined
    }
  }
  return text
}

/** 자기 닫힘 inline control element(`INLINE_TEXT_CONTROLS`)는 논리 text 한 글자다. 그 밖의 node는 0. */
function inlineControlLength(node: SourceNode): number {
  return node.kind === 'element' && node.selfClosing && INLINE_TEXT_CONTROLS[node.name] !== undefined ? 1 : 0
}

/** {@link rawTextOffset}을 편집 충돌 오류로 감싼다(surrogate 경계 검사가 앞서 entity 중간을 막는다). */
function rawOffsetOf(raw: string, logicalOffset: number): number {
  try {
    return rawTextOffset(raw, logicalOffset)
  } catch (error) {
    throw new HwpxEditConflictError((error as Error).message)
  }
}

/** 이어진 text node를 하나로 합친다. 원문 표기를 이어 붙이므로 직렬화 결과는 같다. */
function mergeAdjacentText(tree: SourceTree, nodes: SourceNode[]): SourceNode[] {
  const merged: SourceNode[] = []
  for (const node of nodes) {
    const previous = merged[merged.length - 1]
    if (node.kind === 'text' && previous?.kind === 'text') {
      merged[merged.length - 1] = createSourceText(textRaw(tree, previous) + textRaw(tree, node))
    } else {
      merged.push(node)
    }
  }
  return merged
}

interface TextChildSplice {
  children: SourceNode[]
  /** 지운 논리 범위의 원문 표기(entity·inline control element 포함) */
  removedSource: string
}

/**
 * `hp:t` 자식 가운데 논리 범위 [from, to)에 걸친 node만 바꾼다. 범위 밖 text 원문·`hp:tab`(attribute 포함)·
 * `hp:lineBreak` node는 그대로 두고, 범위 경계에 걸친 text node는 원문 표기를 잘라 앞뒤 조각으로 남긴다.
 * 범위 안의 inline control element는 지운다.
 */
function spliceTextChildren(
  tree: SourceTree,
  element: SourceElement,
  from: number,
  to: number,
  insertNodes: SourceNode[]
): TextChildSplice {
  const before: SourceNode[] = []
  const after: SourceNode[] = []
  let prefix = ''
  let suffix = ''
  let removedSource = ''
  let position = 0
  for (const child of element.children) {
    let length: number
    let raw: string | undefined
    if (child.kind === 'text') {
      raw = textRaw(tree, child)
      length = decodeXmlEntities(raw).length
    } else {
      length = inlineControlLength(child)
      if (!length) throw new HwpxEditConflictError('지원하지 않는 hp:t 혼합 콘텐츠가 있습니다.')
    }
    const start = position
    const end = position + length
    position = end
    if (end <= from) {
      before.push(child)
      continue
    }
    if (start >= to) {
      after.push(child)
      continue
    }
    if (raw === undefined) {
      // 범위 안에 온전히 든 inline control. 원문 표기(attribute 포함)를 inverse용으로 모은다.
      removedSource += serializeSourceNode(tree, child)
      continue
    }
    const cutStart = rawOffsetOf(raw, Math.max(0, from - start))
    const cutEnd = rawOffsetOf(raw, Math.min(length, to - start))
    if (start < from) prefix = raw.slice(0, cutStart)
    if (end > to) suffix = raw.slice(cutEnd)
    removedSource += raw.slice(cutStart, cutEnd)
  }
  const middle: SourceNode[] = []
  if (prefix) middle.push(createSourceText(prefix))
  middle.push(...insertNodes)
  if (suffix) middle.push(createSourceText(suffix))
  // 경계의 text node를 합쳐 연속 입력이 text node를 잘게 쪼개지 않게 한다(원문 표기를 이어 붙이므로 bytes는 같다).
  return { children: mergeAdjacentText(tree, [...before, ...middle, ...after]), removedSource }
}

/**
 * inverse의 `insertSource`를 `hp:t` 자식 node로 만든다. text와 자기 닫힘 inline control(`INLINE_TEXT_CONTROLS`)만 받고,
 * 해석한 논리 text가 `insert`와 다르면 거부한다.
 */
function insertSourceNodes(insertSource: string, insert: string): SourceNode[] {
  const mismatch = (): HwpxEditConflictError =>
    new HwpxEditConflictError('되돌릴 hp:t 원문 표기가 삽입할 text와 일치하지 않습니다.')
  let nodes: SourceNode[]
  try {
    nodes = parseSourceFragment(insertSource)
  } catch {
    throw mismatch()
  }
  const holder = createSourceElement('hp:t', '<hp:t>', false)
  holder.children = nodes
  const value = hwpxTextValue(EMPTY_TREE, holder)
  if (value !== insert) throw mismatch()
  try {
    assertXmlCharacters(value)
  } catch {
    throw mismatch()
  }
  for (const node of nodes) node.parent = undefined
  return nodes
}

/** 새로 만든 node만 직렬화할 때 쓰는 빈 tree(새 node는 원문 범위를 참조하지 않는다). */
const EMPTY_TREE: SourceTree = { source: '', children: [] }

/**
 * @internal `hp:t` 내용을 논리 offset에서 둘로 나눈 원문 표기. text node는 entity 경계에서 원문을 자르고,
 * inline `hp:tab`(attribute 포함)·`hp:lineBreak`·원문 CR/LF·entity 표기는 byte 그대로 앞 또는 뒤 조각에 남는다.
 * offset 위치의 inline control은 뒤 조각에 속한다. 문단 분할·여러 문단 치환이 쓴다.
 */
export function splitHwpxTextContent(
  tree: SourceTree,
  element: SourceElement,
  offset: number
): { before: string; after: string } {
  let before = ''
  let after = ''
  let position = 0
  for (const child of element.children) {
    if (child.kind !== 'text') {
      const length = inlineControlLength(child)
      if (!length) throw new HwpxEditConflictError('지원하지 않는 hp:t 혼합 콘텐츠가 있습니다.')
      if (position < offset) before += serializeSourceNode(tree, child)
      else after += serializeSourceNode(tree, child)
      position += length
      continue
    }
    const raw = textRaw(tree, child)
    const length = decodeXmlEntities(raw).length
    if (position + length <= offset) before += raw
    else if (position >= offset) after += raw
    else {
      const cut = rawOffsetOf(raw, offset - position)
      before += raw.slice(0, cut)
      after += raw.slice(cut)
    }
    position += length
  }
  if (offset < 0 || offset > position) throw new HwpxEditConflictError(`text 범위가 올바르지 않습니다: ${offset}`)
  return { before, after }
}

/**
 * @internal `hp:t` element를 주어진 원문 내용(escape된 XML 혼합 콘텐츠)으로 다시 쓴 XML 표기.
 * 자기 닫힘 `<hp:t/>`는 내용이 비면 원문 tag 그대로 두고, 아니면 같은 attribute의 열린 tag로 펼친다.
 */
export function hwpxTextElementSource(tree: SourceTree, element: SourceElement, content: string): string {
  const openTag = elementOpenTag(tree, element)
  if (element.selfClosing) {
    if (!isSelfClosingTextTag(openTag)) throw new HwpxEditConflictError('hp:t tag 형식이 올바르지 않습니다.')
    return content ? `${expandSelfClosingTag(openTag)}${content}</hp:t>` : openTag
  }
  return openTag + content + elementCloseTag(tree, element)
}

// ---------------------------------------------------------------------------
// section별 `hp:t` 색인

/**
 * section source tree 하나의 `hp:t` 목록.
 * `elements[N]`이 anchor `${sectionPath}#hp:t:N`의 element이고(자기 닫힘 포함, 문서 순서),
 * `anchors`는 편집 가능한 것만 ordinal 순서로 담은 고정 배열이다.
 */
interface SectionTextState {
  tree: SourceTree
  elements: SourceElement[]
  anchors: readonly HwpxTextAnchor[]
  /** element → ordinal. 문단 command가 처음 쓸 때 만든다. */
  ordinals?: Map<SourceElement, number>
  /** 빈 문단 합성 anchor. 처음 조회할 때 만든다(문단 style을 읽으려고 header.xml이 필요할 수 있다). */
  empty?: EmptyParagraphState
}

/** 빈 문단에 글자를 넣을 위치. `run`이 없으면 `charPrIDRef`로 새 run을 만든다. */
interface EmptyParagraphTarget {
  paragraph: SourceElement
  run?: SourceElement
  charPrIDRef: string
}

interface EmptyParagraphState {
  /** section 안 모든 `hp:p`(문서 순서). 번호가 합성 anchor의 paragraphOrdinal이다. */
  paragraphs: SourceElement[]
  anchors: readonly HwpxEmptyParagraphAnchor[]
  targets: Map<number, EmptyParagraphTarget>
  /** 표만 든 최상위 문단의 표 앞·뒤 caret(`table_caret.ts`). */
  tableAnchors: readonly HwpxEmptyParagraphAnchor[]
  /** 개체만 든 본문·표 셀 문단의 개체 앞·뒤 caret. */
  objectAnchors: readonly HwpxEmptyParagraphAnchor[]
  /** 표·개체 앞뒤 caret 대상(문단 순서 번호별, `kind`로 구분한다). */
  tableTargets: Map<number, TableCaretTarget<SourceElement>>
  /** `hp:p` element → 문단 순서 번호. 처음 쓸 때 만든다({@link hwpxParagraphCaret}). */
  ordinals?: Map<SourceElement, number>
}

/**
 * source tree별 `hp:t` 색인. tree 자체는 package별 cache(`package_trees.ts`)에 있고, tree를 고친 command가 cache를
 * 새 package로 옮기면 색인도 함께 따라간다. `hp:t` 개수·순서를 바꾸는 tree 연산(글자 run 분할 등)은
 * {@link invalidateHwpxTextIndex}로 색인을 버리고, 다음 조회가 다시 parse하지 않고 tree에서 새로 만든다.
 */
const textIndexes = new WeakMap<SourceTree, SectionTextState>()

function freezeAnchor(anchor: HwpxTextAnchor): HwpxTextAnchor {
  return Object.freeze(anchor)
}

function buildSectionTextState(sectionPath: string, tree: SourceTree): SectionTextState {
  const elements = findSourceElements(tree, 'hp:t')
  const anchors: HwpxTextAnchor[] = []
  elements.forEach((element, ordinal) => {
    // 한/글은 빈 입력 칸을 `<hp:t/>`로 저장한다. 빈 anchor로 노출하고 첫 입력 때 열린 tag로 펼친다.
    // 사용자 정의 entity나 알 수 없는 inline control은 안전하게 복원할 수 없으므로 노출하지 않는다.
    const text = element.selfClosing ? '' : hwpxTextValue(tree, element)
    if (text === undefined) return
    anchors.push(freezeAnchor({ sectionPath, textNodeId: `${sectionPath}#hp:t:${ordinal}`, ordinal, text }))
  })
  return { tree, elements, anchors: Object.freeze(anchors) }
}

function sectionTextState(sourcePackage: HwpxSourcePackage, sectionPath: string): SectionTextState {
  const tree = packageEntryTree(sourcePackage, sectionPath)
  let state = textIndexes.get(tree)
  if (!state) {
    state = buildSectionTextState(sectionPath, tree)
    textIndexes.set(tree, state)
  }
  return state
}

/** @internal tree 연산이 `hp:t` 개수·순서를 바꾸었을 때 그 tree의 색인을 버린다. */
export function invalidateHwpxTextIndex(tree: SourceTree): void {
  textIndexes.delete(tree)
}

// ---------------------------------------------------------------------------
// 빈 문단 합성 anchor

const HEADER_PATH = 'Contents/header.xml'
const WHITESPACE = /^[ \t\r\n]*$/

/** header.xml의 문단 style id → 글자 모양(`charPrIDRef`). header가 없거나 읽을 수 없으면 빈 Map. */
function paragraphStyleCharacterIds(sourcePackage: HwpxSourcePackage): Map<string, string> {
  const ids = new Map<string, string>()
  let header: SourceTree
  try {
    header = packageEntryTree(sourcePackage, HEADER_PATH)
  } catch {
    return ids
  }
  for (const style of findSourceElements(header, 'hh:style')) {
    const id = getSourceAttribute(header, style, 'id')
    const charPrIDRef = getSourceAttribute(header, style, 'charPrIDRef')
    if (id !== undefined && charPrIDRef !== undefined && !ids.has(id)) ids.set(id, charPrIDRef)
  }
  return ids
}

function isWhitespaceText(tree: SourceTree, node: SourceNode): boolean {
  return node.kind === 'text' && WHITESPACE.test(textRaw(tree, node))
}

/**
 * 문단이 빈 문단이면 글자를 넣을 위치를 돌려준다. 규칙은 viewer decoder(`emptyParagraphCaret`)와 같다.
 * - 문단 자식은 `hp:run`·`hp:linesegarray`와 공백 text뿐이다.
 * - run 자식은 `hp:secPr`·`hp:ctrl`(필드 시작·끝 제외)과 공백 text뿐이다(`hp:t`·표·그림 등이 없다).
 * - 자식 element가 없는 run이 있으면 마지막 그것에, 없으면 마지막 run(구역 정의·control 뒤)에 글자를 넣는다.
 *   한/글은 구역 첫 문단의 글자를 `hp:secPr`·`hp:ctrl`과 같은 run 뒤쪽에 저장한다.
 * - run이 없으면 문단 style의 `charPrIDRef`로 새 run을 만든다. style을 찾지 못하면 빈 문단으로 보지 않는다.
 */
function emptyParagraphTarget(
  tree: SourceTree,
  paragraph: SourceElement,
  styleCharacterIds: () => Map<string, string>
): EmptyParagraphTarget | undefined {
  const runs: SourceElement[] = []
  for (const child of paragraph.children) {
    if (child.kind === 'element') {
      if (child.name === 'hp:run') runs.push(child)
      else if (child.name !== 'hp:linesegarray') return undefined
    } else if (!isWhitespaceText(tree, child)) {
      return undefined
    }
  }
  for (const run of runs) {
    for (const child of run.children) {
      if (child.kind !== 'element') {
        if (!isWhitespaceText(tree, child)) return undefined
        continue
      }
      if (!EMPTY_PARAGRAPH_RUN_CONTROLS.has(child.name)) return undefined
      if (
        child.name === 'hp:ctrl' &&
        [...EMPTY_PARAGRAPH_BLOCKING_CONTROLS].some((name) => findDescendantSourceElements(child, name).length)
      ) {
        return undefined
      }
    }
  }
  if (runs.length) {
    const plain = runs.filter((run) => !run.children.some((child) => child.kind === 'element'))
    const run = plain[plain.length - 1] ?? runs[runs.length - 1]
    return { paragraph, run, charPrIDRef: getSourceAttribute(tree, run, 'charPrIDRef') ?? '0' }
  }
  const charPrIDRef = styleCharacterIds().get(getSourceAttribute(tree, paragraph, 'styleIDRef') ?? '0')
  return charPrIDRef === undefined ? undefined : { paragraph, charPrIDRef }
}

function emptyParagraphState(sourcePackage: HwpxSourcePackage, sectionPath: string): { state: SectionTextState; empty: EmptyParagraphState } {
  const state = sectionTextState(sourcePackage, sectionPath)
  if (!state.empty) {
    const paragraphs = findSourceElements(state.tree, 'hp:p')
    let styles: Map<string, string> | undefined
    const styleCharacterIds = () => (styles ??= paragraphStyleCharacterIds(sourcePackage))
    const anchors: HwpxEmptyParagraphAnchor[] = []
    const targets = new Map<number, EmptyParagraphTarget>()
    const tableAnchors: HwpxEmptyParagraphAnchor[] = []
    const objectAnchors: HwpxEmptyParagraphAnchor[] = []
    const tableTargets = new Map<number, TableCaretTarget<SourceElement>>()
    const access = sourceTableCaretAccess(state.tree)
    paragraphs.forEach((paragraph, paragraphOrdinal) => {
      // 표 caret은 `hs:sec` 직속 문단, 개체 caret은 그 문단과 표 셀 문단(`hp:tc > hp:subList > hp:p`)에서 연다. viewer decoder와 같은 범위다.
      const topLevel = paragraph.parent?.name === 'hs:sec'
      const cell = paragraph.parent?.name === 'hp:subList' && paragraph.parent.parent?.name === 'hp:tc'
      if (topLevel || cell) {
        const target = besideCaretTarget<SourceNode>(paragraph, access, { table: topLevel, objects: true }) as
          TableCaretTarget<SourceElement> | undefined
        if (target) {
          tableTargets.set(paragraphOrdinal, target)
          for (const side of ['before', 'after'] as const) {
            if (!target[side]) continue
            const run = side === 'before' ? target.run : target.lastRun
            ;(target.kind === 'table' ? tableAnchors : objectAnchors).push(Object.freeze({
              sectionPath,
              textNodeId: besideCaretAnchorId(sectionPath, paragraphOrdinal, side, target.kind),
              paragraphOrdinal,
              charStyleId: getSourceAttribute(state.tree, run, 'charPrIDRef') ?? '0',
              text: '' as const,
              ...(target.kind === 'table' ? { tableSide: side } : { objectSide: side })
            }))
          }
          return
        }
      }
      const target = emptyParagraphTarget(state.tree, paragraph, styleCharacterIds)
      if (!target) return
      targets.set(paragraphOrdinal, target)
      anchors.push(Object.freeze({
        sectionPath,
        textNodeId: emptyParagraphAnchorId(sectionPath, paragraphOrdinal),
        paragraphOrdinal,
        charStyleId: target.charPrIDRef,
        text: '' as const
      }))
    })
    state.empty = {
      paragraphs,
      anchors: Object.freeze(anchors),
      targets,
      tableAnchors: Object.freeze(tableAnchors),
      objectAnchors: Object.freeze(objectAnchors),
      tableTargets
    }
  }
  return { state, empty: state.empty }
}

/** 편집 source tree용 {@link TableCaretAccess}. */
function sourceTableCaretAccess(tree: SourceTree): TableCaretAccess<SourceNode> {
  return {
    elementName: (node) => node.kind === 'element' ? node.name : undefined,
    children: (node) => node.kind === 'element' ? node.children : [],
    isBlank: (node) => isWhitespaceText(tree, node)
  }
}

/** section의 표 앞·뒤 합성 caret anchor(`hs:sec` 직속 표 anchor 문단만, 문서 순서). */
export function listHwpxTableCaretAnchors(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string
): readonly HwpxEmptyParagraphAnchor[] {
  listHwpxTextAnchors(sourcePackage, sectionPath)
  return emptyParagraphState(sourcePackage, sectionPath).empty.tableAnchors
}

/** section의 개체 앞·뒤 합성 caret anchor(글자 칸 없이 수식·그림 같은 개체만 든 본문·표 셀 문단, 문서 순서). */
export function listHwpxObjectCaretAnchors(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string
): readonly HwpxEmptyParagraphAnchor[] {
  listHwpxTextAnchors(sourcePackage, sectionPath)
  return emptyParagraphState(sourcePackage, sectionPath).empty.objectAnchors
}

/**
 * @internal 표·개체 앞·뒤 합성 anchor의 문단·caret 대상(run·첫 개체·마지막 개체). 없으면 undefined.
 */
export function locateHwpxBesideCaret(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string,
  textNodeId: string
): { tree: SourceTree; paragraph: SourceElement; target: TableCaretTarget<SourceElement>; anchor: HwpxEmptyParagraphAnchor; side: TableCaretSide } | undefined {
  const parsed = parseBesideCaretAnchorId(textNodeId)
  if (!parsed || parsed.sectionPath !== sectionPath) return undefined
  const { state, empty } = emptyParagraphState(sourcePackage, sectionPath)
  const target = empty.tableTargets.get(parsed.paragraphOrdinal)
  if (!target || target.kind !== parsed.kind || !target[parsed.side]) return undefined
  const anchor = (parsed.kind === 'table' ? empty.tableAnchors : empty.objectAnchors)
    .find((candidate) => candidate.textNodeId === textNodeId)!
  return { tree: state.tree, paragraph: empty.paragraphs[parsed.paragraphOrdinal], target, anchor, side: parsed.side }
}

/** section의 빈 문단 합성 anchor. 표 셀·머리말·글상자 안 문단도 포함한다(편집 노출 여부는 capability가 정한다). */
export function listHwpxEmptyParagraphAnchors(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string
): readonly HwpxEmptyParagraphAnchor[] {
  listHwpxTextAnchors(sourcePackage, sectionPath)
  return emptyParagraphState(sourcePackage, sectionPath).empty.anchors
}

/**
 * @internal 빈 문단 합성 anchor의 문단과 글자를 넣을 run. 없으면 undefined. 문단 style command가 쓴다.
 */
export function locateHwpxEmptyParagraph(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string,
  textNodeId: string
): { tree: SourceTree; paragraph: SourceElement; run?: SourceElement; anchor: HwpxEmptyParagraphAnchor } | undefined {
  const parsed = parseEmptyParagraphAnchorId(textNodeId)
  if (!parsed || parsed.sectionPath !== sectionPath) return undefined
  const { state, empty } = emptyParagraphState(sourcePackage, sectionPath)
  const target = empty.targets.get(parsed.paragraphOrdinal)
  if (!target) return undefined
  const anchor = empty.anchors.find((candidate) => candidate.paragraphOrdinal === parsed.paragraphOrdinal)!
  return { tree: state.tree, paragraph: target.paragraph, run: target.run, anchor }
}

/**
 * @internal 합성 caret anchor(빈 문단·표 앞뒤·개체 앞뒤)가 가리키는 문단(`hp:p`)과 section tree. 없으면 undefined.
 * 표 구조 command가 글자 없는 셀의 caret으로 표를 찾을 때 쓴다.
 */
export function locateHwpxCaretParagraph(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string,
  textNodeId: string
): { tree: SourceTree; paragraph: SourceElement } | undefined {
  const located = parseEmptyParagraphAnchorId(textNodeId)
    ? locateHwpxEmptyParagraph(sourcePackage, sectionPath, textNodeId)
    : locateHwpxBesideCaret(sourcePackage, sectionPath, textNodeId)
  return located && { tree: located.tree, paragraph: located.paragraph }
}

/**
 * @internal `hp:p` element의 section 안 문단 순서 번호(합성 anchor의 paragraphOrdinal, tree에 없으면 -1)와 그 문단의 첫 합성
 * caret 접미사(빈 문단 `:empty`, 표·개체 앞(없으면 뒤) `:table-before`·`:object-after` 등. 합성 caret이 없으면 undefined).
 */
export function hwpxParagraphCaret(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string,
  paragraph: SourceElement
): { ordinal: number; suffix?: string } {
  const { empty } = emptyParagraphState(sourcePackage, sectionPath)
  if (!empty.ordinals) empty.ordinals = new Map(empty.paragraphs.map((candidate, ordinal) => [candidate, ordinal]))
  const ordinal = empty.ordinals.get(paragraph) ?? -1
  if (ordinal < 0) return { ordinal }
  if (empty.targets.has(ordinal)) return { ordinal, suffix: ':empty' }
  const beside = empty.tableTargets.get(ordinal)
  if (beside && (beside.before || beside.after)) return { ordinal, suffix: `:${beside.kind}-${beside.before ? 'before' : 'after'}` }
  return { ordinal }
}

/**
 * caret anchor 조회: `#hp:t:N`이면 편집 가능한 `hp:t` anchor, `#hp:p:N:empty`면 빈 문단 합성 anchor,
 * `#hp:p:N:table-before|after`·`#hp:p:N:object-before|after`면 표·개체 앞·뒤 합성 anchor. 없으면 undefined.
 */
export function resolveHwpxCaretAnchor(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string,
  textNodeId: string
): HwpxCaretAnchor | undefined {
  const anchors = listHwpxTextAnchors(sourcePackage, sectionPath)
  if (parseEmptyParagraphAnchorId(textNodeId)) {
    const located = locateHwpxEmptyParagraph(sourcePackage, sectionPath, textNodeId)
    return located ? { ...located.anchor, emptyParagraph: true } : undefined
  }
  if (parseBesideCaretAnchorId(textNodeId)) {
    const located = locateHwpxBesideCaret(sourcePackage, sectionPath, textNodeId)
    return located ? { ...located.anchor, emptyParagraph: true } : undefined
  }
  const state = sectionTextState(sourcePackage, sectionPath)
  const index = findAnchorIndex(state, sectionPath, textNodeId)
  return index < 0 ? undefined : anchors[index]
}

/** 편집 가능한 anchor 목록에서 ordinal의 위치(없으면 -1). 목록은 ordinal 오름차순이다. */
function anchorIndex(anchors: readonly HwpxTextAnchor[], ordinal: number): number {
  let low = 0
  let high = anchors.length - 1
  while (low <= high) {
    const middle = (low + high) >>> 1
    const value = anchors[middle].ordinal
    if (value === ordinal) return middle
    if (value < ordinal) low = middle + 1
    else high = middle - 1
  }
  return -1
}

function findAnchorIndex(state: SectionTextState, sectionPath: string, textNodeId: string): number {
  const prefix = `${sectionPath}#hp:t:`
  if (!textNodeId.startsWith(prefix)) return -1
  const ordinal = Number(textNodeId.slice(prefix.length))
  if (!Number.isSafeInteger(ordinal) || ordinal < 0 || `${prefix}${ordinal}` !== textNodeId) return -1
  return anchorIndex(state.anchors, ordinal)
}

/** test 전용: cache를 비운 것과 같은 결과를 얻으려고 package의 tree cache를 지운다. */
export function forgetHwpxTextTree(sourcePackage: HwpxSourcePackage): void {
  forgetPackageTrees(sourcePackage)
}

/**
 * @internal 편집 가능한 anchor의 `hp:t` element와 그 section tree. 없으면 undefined.
 * style command가 section을 다시 parse하지 않고 run·문단을 찾는 데 쓴다.
 */
export function locateHwpxTextElement(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string,
  textNodeId: string
): { tree: SourceTree; element: SourceElement; anchor: HwpxTextAnchor } | undefined {
  const state = sectionTextState(sourcePackage, sectionPath)
  const index = findAnchorIndex(state, sectionPath, textNodeId)
  if (index < 0) return undefined
  const anchor = state.anchors[index]
  return { tree: state.tree, element: state.elements[anchor.ordinal], anchor }
}

/**
 * @internal `hp:t` element의 anchor ordinal(section 안 문서 순서, 편집 불가 `hp:t` 포함). tree에 없으면 -1.
 * 문단 command가 인접 문단의 첫 `hp:t`를 anchor id로 바꿀 때 쓴다.
 */
export function hwpxTextOrdinal(sourcePackage: HwpxSourcePackage, sectionPath: string, element: SourceElement): number {
  const state = sectionTextState(sourcePackage, sectionPath)
  if (!state.ordinals) state.ordinals = new Map(state.elements.map((candidate, ordinal) => [candidate, ordinal]))
  return state.ordinals.get(element) ?? -1
}

// ---------------------------------------------------------------------------
// 공개 API

/** section XML에 있는 모든 `hp:t`의 ordinal을 source tree 기준 문서 순서대로 돌려준다(교차 parser 검증용). */
export function listHwpxTextOrdinals(sourcePackage: HwpxSourcePackage, sectionPath: string): number[] {
  return sectionTextState(sourcePackage, sectionPath).elements.map((_element, ordinal) => ordinal)
}

/** section의 편집 가능한 `hp:t` anchor. 반환 배열과 원소는 고정(frozen)되어 있고 package마다 cache된다. */
export function listHwpxTextAnchors(sourcePackage: HwpxSourcePackage, sectionPath: string): readonly HwpxTextAnchor[] {
  if (!/^Contents\/section\d+\.xml$/.test(sectionPath)) {
    throw new Error(`HWPX section 경로가 아닙니다: ${sectionPath}`)
  }
  return sectionTextState(sourcePackage, sectionPath).anchors
}

function assertTextBoundary(text: string, offset: number): void {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) {
    throw new HwpxEditConflictError(`text 범위가 올바르지 않습니다: ${offset}`)
  }
  if (!isSurrogateBoundarySafe(text, offset)) {
    throw new HwpxEditConflictError('Unicode surrogate pair 중간은 편집할 수 없습니다.')
  }
}

type TextElementEdit =
  | { kind: 'none' }
  | { kind: 'content'; children: SourceNode[] }
  | { kind: 'collapse'; tag: string }

/**
 * `hp:t` 하나의 text 범위를 바꾼다. section source tree에서 ordinal로 `hp:t`를 찾아 범위에 걸친 자식 node만
 * 바꾸고, 바뀐 node만 다시 쓰는 serializer로 새 section XML을 만든다. 범위 밖 text의 entity 표기·inline
 * `hp:tab`(attribute 포함)·`hp:lineBreak`·원문 CR/LF는 byte 그대로이고, 빈 편집은 입력과 같은 bytes를 만든다.
 * inverse는 지운 범위의 원문 표기를 `insertSource`로 들고 있어 실행 취소가 원래 bytes를 복원한다.
 */
export function applyReplaceTextCommand(
  sourcePackage: HwpxSourcePackage,
  command: ReplaceTextCommand
): ReplaceTextResult {
  if (command.type !== 'replace-text') throw new Error('지원하지 않는 HWPX 편집 command입니다.')
  if (command.revision !== sourcePackage.revision) {
    throw new HwpxEditConflictError(
      `문서 revision이 변경되었습니다: expected ${command.revision}, actual ${sourcePackage.revision}`
    )
  }

  if (parseEmptyParagraphAnchorId(command.textNodeId)) return applyEmptyParagraphText(sourcePackage, command)
  if (parseBesideCaretAnchorId(command.textNodeId)) return applyTableCaretText(sourcePackage, command)
  const state = sectionTextState(sourcePackage, command.sectionPath)
  const index = findAnchorIndex(state, command.sectionPath, command.textNodeId)
  if (index < 0) throw new HwpxEditConflictError(`text anchor를 찾을 수 없습니다: ${command.textNodeId}`)
  const sourceAnchor = state.anchors[index]
  assertTextBoundary(sourceAnchor.text, command.from)
  assertTextBoundary(sourceAnchor.text, command.to)
  if (command.from > command.to) throw new HwpxEditConflictError('text 범위의 시작이 끝보다 큽니다.')
  if (command.removeCreatedText) return applyRemoveCreatedText(sourcePackage, command, state, sourceAnchor)

  const removed = sourceAnchor.text.slice(command.from, command.to)
  const nextText = sourceAnchor.text.slice(0, command.from) + command.insert + sourceAnchor.text.slice(command.to)
  const element = state.elements[sourceAnchor.ordinal]
  const openTag = elementOpenTag(state.tree, element)

  // tree를 고치기 전에 모든 검증과 escape를 끝낸다. 도중 실패가 cache된 tree를 망가뜨리지 않게 한다.
  // 새로 넣는 text는 기본 escape(`\t` → `&#9;`, `\n` → `<hp:lineBreak/>`)로 쓰고, inverse는 지운 범위의 원문 표기를
  // `insertSource`로 넘겨 받아 그대로 되살린다.
  const insertNodes =
    command.insertSource !== undefined
      ? insertSourceNodes(command.insertSource, command.insert)
      : hwpxTextContentNodes(command.insert)
  let edit: TextElementEdit
  let restoreSelfClosingTag: string | undefined
  let removedSource = ''
  if (element.selfClosing) {
    // `<hp:t/>` → `<hp:t>…</hp:t>`로 펼친다. inverse가 빈 text로 되돌릴 때 원래 tag bytes를 다시 쓴다.
    if (!isSelfClosingTextTag(openTag)) throw new HwpxEditConflictError('hp:t tag 형식이 올바르지 않습니다.')
    edit = nextText ? { kind: 'content', children: insertNodes } : { kind: 'none' }
    if (nextText) restoreSelfClosingTag = openTag
  } else {
    // 바뀐 범위에 걸친 자식 node만 바꾼다. 범위 밖 원문 표기(attribute 있는 `hp:tab`, entity 표기, CR/LF)는 그대로다.
    const splice = spliceTextChildren(state.tree, element, command.from, command.to, insertNodes)
    removedSource = splice.removedSource
    if (command.restoreSelfClosingTag !== undefined && nextText === '') {
      if (
        !isSelfClosingTextTag(command.restoreSelfClosingTag) ||
        expandSelfClosingTag(command.restoreSelfClosingTag) !== openTag
      ) {
        throw new HwpxEditConflictError('되돌릴 빈 hp:t tag가 현재 원문과 일치하지 않습니다.')
      }
      edit = { kind: 'collapse', tag: command.restoreSelfClosingTag }
    } else {
      edit = { kind: 'content', children: splice.children }
    }
  }
  // 지운 범위가 기본 표기가 아니면(원문 `hp:tab` attribute, 비표준 entity, CR/LF 등) inverse가 원문 표기를 들고 간다.
  const insertSource = removedSource !== encodeHwpxTextContent(removed) ? removedSource : undefined

  let nextPackage = sourcePackage
  const anchor: HwpxTextAnchor = freezeAnchor({
    sectionPath: sourceAnchor.sectionPath,
    textNodeId: sourceAnchor.textNodeId,
    ordinal: sourceAnchor.ordinal,
    text: nextText
  })
  if (edit.kind !== 'none') {
    // tree를 제자리에서 고치므로 먼저 원래 package에서 떼어 낸다. 이후 실패하면 cache는 그냥 버려진다.
    const trees = takePackageTrees(sourcePackage)
    if (edit.kind === 'content') replaceElementChildren(state.tree, element, edit.children)
    else collapseElementToSelfClosing(element, edit.tag)
    nextPackage = withSerializedTree(sourcePackage, command.sectionPath, state.tree)
    const anchors = state.anchors.slice()
    anchors[index] = anchor
    state.anchors = Object.freeze(anchors)
    // 다른 entry tree는 바뀌지 않았으므로 함께 옮긴다.
    putPackageTrees(nextPackage, trees)
  }

  return {
    package: nextPackage,
    inverse: {
      type: 'replace-text',
      revision: nextPackage.revision,
      sectionPath: command.sectionPath,
      textNodeId: command.textNodeId,
      from: command.from,
      to: command.from + command.insert.length,
      insert: removed,
      ...(restoreSelfClosingTag !== undefined ? { restoreSelfClosingTag } : {}),
      ...(insertSource !== undefined ? { insertSource } : {})
    },
    anchor: { ...anchor },
    lossReport: buildLossReport(sourcePackage, [command.sectionPath])
  }
}

/**
 * 빈 문단 합성 anchor(`#hp:p:N:empty`)에 첫 글자를 넣는다. 대상 run 안 control 뒤에 `<hp:t>…</hp:t>`를 붙이고, run이
 * 없으면 `<hp:run charPrIDRef="X"><hp:t>…</hp:t></hp:run>`을 문단 맨 앞(`hp:linesegarray` 앞)에 넣는다. 자기 닫힘
 * run·문단은 같은 attribute의 여는·닫는 tag로 펼친다. 결과 anchor는 새 `hp:t`의 `#hp:t:N`이고, inverse는 그 `hp:t`
 * text 전체를 지우며 만든 node를 떼고 펼친 tag를 원래 자기 닫힘 tag로 되돌린다(원래 bytes 복원).
 */
function applyEmptyParagraphText(sourcePackage: HwpxSourcePackage, command: ReplaceTextCommand): ReplaceTextResult {
  listHwpxTextAnchors(sourcePackage, command.sectionPath)
  const located = locateHwpxEmptyParagraph(sourcePackage, command.sectionPath, command.textNodeId)
  if (!located) throw new HwpxEditConflictError(`text anchor를 찾을 수 없습니다: ${command.textNodeId}`)
  assertTextBoundary('', command.from)
  assertTextBoundary('', command.to)
  const emptyAnchor: HwpxTextAnchor = {
    sectionPath: command.sectionPath,
    textNodeId: command.textNodeId,
    ordinal: -1,
    text: ''
  }
  if (command.removeCreatedText || command.restoreSelfClosingTag !== undefined) {
    throw new HwpxEditConflictError('빈 문단 anchor에는 복원 전용 option을 쓸 수 없습니다.')
  }
  if (!command.insert) {
    return {
      package: sourcePackage,
      inverse: { ...command, revision: sourcePackage.revision, insert: '' },
      anchor: emptyAnchor,
      lossReport: buildLossReport(sourcePackage, [])
    }
  }
  const { tree, paragraph, run, anchor } = located
  const insertNodes =
    command.insertSource !== undefined
      ? insertSourceNodes(command.insertSource, command.insert)
      : hwpxTextContentNodes(command.insert)
  const textElement = createSourceElement('hp:t', '<hp:t>', false)
  textElement.children = insertNodes
  for (const node of insertNodes) node.parent = textElement

  let container: SourceElement
  let position: number
  let inserted: SourceElement
  let createdRunTag: string | undefined
  if (run) {
    container = run
    let lastElement = -1
    run.children.forEach((child, index) => {
      if (child.kind === 'element') lastElement = index
    })
    position = lastElement >= 0 ? lastElement + 1 : run.children.length
    inserted = textElement
  } else {
    container = paragraph
    const lineSegments = paragraph.children.findIndex(
      (child) => child.kind === 'element' && child.name === 'hp:linesegarray'
    )
    position = lineSegments >= 0 ? lineSegments : paragraph.children.length
    createdRunTag = `<hp:run charPrIDRef="${escapeXmlAttribute(anchor.charStyleId)}">`
    inserted = createSourceElement('hp:run', createdRunTag, false)
    inserted.children = [textElement]
    textElement.parent = inserted
  }
  const restoreSelfClosingTag = container.selfClosing ? elementOpenTag(tree, container) : undefined

  const trees = takePackageTrees(sourcePackage)
  spliceSourceChildren(tree, container, position, 0, [inserted])
  invalidateHwpxTextIndex(tree)
  const nextPackage = withSerializedTree(sourcePackage, command.sectionPath, tree)
  putPackageTrees(nextPackage, trees)
  const ordinal = hwpxTextOrdinal(nextPackage, command.sectionPath, textElement)
  if (ordinal < 0) throw new Error('새 hp:t ordinal을 찾을 수 없습니다.')
  const textNodeId = `${command.sectionPath}#hp:t:${ordinal}`
  return {
    package: nextPackage,
    inverse: {
      type: 'replace-text',
      revision: nextPackage.revision,
      sectionPath: command.sectionPath,
      textNodeId,
      from: 0,
      to: command.insert.length,
      insert: '',
      removeCreatedText: {
        ...(createdRunTag !== undefined ? { createdRunTag } : {}),
        ...(restoreSelfClosingTag !== undefined ? { restoreSelfClosingTag } : {})
      }
    },
    anchor: freezeAnchor({ sectionPath: command.sectionPath, textNodeId, ordinal, text: command.insert }),
    lossReport: buildLossReport(sourcePackage, [command.sectionPath])
  }
}

/**
 * 표·개체 앞·뒤 합성 anchor(`#hp:p:N:table-before|after`, `#hp:p:N:object-before|after`)에 첫 글자를 넣는다. 표(개체 문단은
 * 첫 개체)가 든 run 안 그 개체 바로 앞, 또는 마지막 개체가 든 run 안 그 개체 바로 뒤에 `<hp:t>…</hp:t>`를 넣는다. 개체는 그대로다.
 * 결과 anchor는 새 `hp:t`의 `#hp:t:N`이고, inverse는 빈 문단과 같은 `removeCreatedText`로 그 `hp:t`를 떼어 원래 bytes로 되돌린다.
 */
function applyTableCaretText(sourcePackage: HwpxSourcePackage, command: ReplaceTextCommand): ReplaceTextResult {
  listHwpxTextAnchors(sourcePackage, command.sectionPath)
  const located = locateHwpxBesideCaret(sourcePackage, command.sectionPath, command.textNodeId)
  if (!located) throw new HwpxEditConflictError(`text anchor를 찾을 수 없습니다: ${command.textNodeId}`)
  assertTextBoundary('', command.from)
  assertTextBoundary('', command.to)
  if (command.removeCreatedText || command.restoreSelfClosingTag !== undefined) {
    throw new HwpxEditConflictError('표·개체 앞·뒤 anchor에는 복원 전용 option을 쓸 수 없습니다.')
  }
  if (!command.insert) {
    return {
      package: sourcePackage,
      inverse: { ...command, revision: sourcePackage.revision, insert: '' },
      anchor: { sectionPath: command.sectionPath, textNodeId: command.textNodeId, ordinal: -1, text: '' },
      lossReport: buildLossReport(sourcePackage, [])
    }
  }
  const { tree, target, side } = located
  const insertNodes =
    command.insertSource !== undefined
      ? insertSourceNodes(command.insertSource, command.insert)
      : hwpxTextContentNodes(command.insert)
  const textElement = createSourceElement('hp:t', '<hp:t>', false)
  textElement.children = insertNodes
  for (const node of insertNodes) node.parent = textElement
  const run = side === 'before' ? target.run : target.lastRun
  const objectIndex = run.children.indexOf(side === 'before' ? target.table : target.last)
  if (objectIndex < 0) throw new Error('개체 run에서 개체를 찾을 수 없습니다.')
  const position = side === 'before' ? objectIndex : objectIndex + 1

  const trees = takePackageTrees(sourcePackage)
  spliceSourceChildren(tree, run, position, 0, [textElement])
  invalidateHwpxTextIndex(tree)
  const nextPackage = withSerializedTree(sourcePackage, command.sectionPath, tree)
  putPackageTrees(nextPackage, trees)
  const ordinal = hwpxTextOrdinal(nextPackage, command.sectionPath, textElement)
  if (ordinal < 0) throw new Error('새 hp:t ordinal을 찾을 수 없습니다.')
  const textNodeId = `${command.sectionPath}#hp:t:${ordinal}`
  return {
    package: nextPackage,
    inverse: {
      type: 'replace-text',
      revision: nextPackage.revision,
      sectionPath: command.sectionPath,
      textNodeId,
      from: 0,
      to: command.insert.length,
      insert: '',
      removeCreatedText: {}
    },
    anchor: freezeAnchor({ sectionPath: command.sectionPath, textNodeId, ordinal, text: command.insert }),
    lossReport: buildLossReport(sourcePackage, [command.sectionPath])
  }
}

/**
 * 문단 run 자식 가운데 element가 처음 나오는 개체(표·{@link OBJECT_CARET_ELEMENTS})보다 앞이면 true, 뒤면 false. 문단 run에
 * 개체가 없으면 undefined.
 */
function precedesFirstObject(paragraph: SourceElement, element: SourceElement): boolean | undefined {
  let objectSeen = false
  let before: boolean | undefined
  for (const run of paragraph.children) {
    if (run.kind !== 'element' || run.name !== 'hp:run') continue
    for (const child of run.children) {
      if (child === element) before ??= !objectSeen
      else if (child.kind === 'element' && (child.name === 'hp:tbl' || OBJECT_CARET_ELEMENTS.has(child.name))) objectSeen = true
    }
  }
  return objectSeen ? before : undefined
}

/**
 * {@link applyEmptyParagraphText}의 inverse: 빈 문단에 만든 `hp:t`(와 새 run)를 떼어 원래 빈 문단 bytes로 되돌린다.
 * text 전체를 지우는 command만 받고, 지울 node가 만든 모양 그대로(`<hp:t>`, 새 run이면 그 여는 tag와 `hp:t` 하나)인지
 * 확인한다. 결과 anchor는 다시 생긴 빈 문단 합성 anchor이고, inverse는 같은 text를 그 anchor에 다시 넣는다.
 */
function applyRemoveCreatedText(
  sourcePackage: HwpxSourcePackage,
  command: ReplaceTextCommand,
  state: SectionTextState,
  sourceAnchor: HwpxTextAnchor
): ReplaceTextResult {
  const option = command.removeCreatedText!
  const conflict = () => new HwpxEditConflictError('빈 문단에 만든 hp:t가 변경되어 안전하게 되돌릴 수 없습니다.')
  if (command.from !== 0 || command.to !== sourceAnchor.text.length || command.insert !== '' || !sourceAnchor.text) {
    throw conflict()
  }
  const { tree } = state
  const element = state.elements[sourceAnchor.ordinal]
  if (element.selfClosing || elementOpenTag(tree, element) !== '<hp:t>' || elementCloseTag(tree, element) !== '</hp:t>') {
    throw conflict()
  }
  let removed: SourceElement = element
  if (option.createdRunTag !== undefined) {
    const run = element.parent
    if (
      !run ||
      run.name !== 'hp:run' ||
      elementOpenTag(tree, run) !== option.createdRunTag ||
      elementCloseTag(tree, run) !== '</hp:run>' ||
      run.children.length !== 1
    ) {
      throw conflict()
    }
    removed = run
  }
  const container = removed.parent
  if (!container || container.name !== (option.createdRunTag !== undefined ? 'hp:p' : 'hp:run')) throw conflict()
  const paragraph = option.createdRunTag !== undefined ? container : container.parent
  if (!paragraph || paragraph.name !== 'hp:p') throw conflict()
  const restoreTag = option.restoreSelfClosingTag
  if (
    restoreTag !== undefined &&
    (container.children.length !== 1 ||
      !/^<\s*hp:(?:run|p)(?=[\s/])/.test(restoreTag) ||
      !SELF_CLOSING_END.test(restoreTag) ||
      expandSelfClosingTag(restoreTag) !== elementOpenTag(tree, container))
  ) {
    throw conflict()
  }
  // 지운 범위의 원문 표기가 기본 표기가 아니면 redo가 그대로 다시 쓰도록 들고 간다.
  const removedSource = element.children.map((child) => serializeSourceNode(tree, child)).join('')
  const insertSource = removedSource !== encodeHwpxTextContent(sourceAnchor.text) ? removedSource : undefined

  // 표·개체 anchor 문단에 만든 `hp:t`면 개체 앞·뒤 어느 쪽인지 지우기 전에 정한다(지운 뒤 그 쪽 합성 caret이 다시 열린다).
  const tableBefore = precedesFirstObject(paragraph, removed)

  const trees = takePackageTrees(sourcePackage)
  if (restoreTag !== undefined) collapseElementToSelfClosing(container, restoreTag)
  else spliceSourceChildren(tree, container, container.children.indexOf(removed), 1, [])
  invalidateHwpxTextIndex(tree)
  const nextPackage = withSerializedTree(sourcePackage, command.sectionPath, tree)
  putPackageTrees(nextPackage, trees)
  const { empty } = emptyParagraphState(nextPackage, command.sectionPath)
  const paragraphOrdinal = empty.paragraphs.indexOf(paragraph)
  const tableTarget = empty.tableTargets.get(paragraphOrdinal)
  const tableSide: TableCaretSide | undefined =
    tableTarget && tableBefore !== undefined ? (tableBefore ? 'before' : 'after') : undefined
  if (paragraphOrdinal < 0 || (!empty.targets.has(paragraphOrdinal) && !(tableSide && tableTarget?.[tableSide]))) {
    throw new Error('되돌린 문단이 빈 문단·표/개체 앞뒤 anchor 규칙과 맞지 않습니다.')
  }
  const textNodeId = tableSide && tableTarget
    ? besideCaretAnchorId(command.sectionPath, paragraphOrdinal, tableSide, tableTarget.kind)
    : emptyParagraphAnchorId(command.sectionPath, paragraphOrdinal)
  return {
    package: nextPackage,
    inverse: {
      type: 'replace-text',
      revision: nextPackage.revision,
      sectionPath: command.sectionPath,
      textNodeId,
      from: 0,
      to: 0,
      insert: sourceAnchor.text,
      ...(insertSource !== undefined ? { insertSource } : {})
    },
    anchor: freezeAnchor({ sectionPath: command.sectionPath, textNodeId, ordinal: -1, text: '' }),
    lossReport: buildLossReport(sourcePackage, [command.sectionPath])
  }
}
