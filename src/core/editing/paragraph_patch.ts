import { HwpxSourcePackage } from '../parser/source_package'
import { EditorSelection, normalizeEditorSelection } from './selection'
import { EditingOperationError } from './editing_error'
import {
  encodeHwpxTextContent,
  HwpxEditConflictError,
  HwpxLossReport,
  hwpxTextElementSource,
  hwpxTextOrdinal,
  invalidateHwpxTextIndex,
  listHwpxTextAnchors,
  locateHwpxEmptyParagraph,
  locateHwpxBesideCaret,
  locateHwpxTextElement,
  splitHwpxTextContent
} from './text_patch'
import { buildLossReport } from './xml_scan'
import {
  isNoteNumberControl,
  isPlainSubList,
  paragraphMergeSideAllowed,
  paragraphSplitAnalysis,
  ParagraphStructureAccess,
  paragraphStructureViolation
} from './paragraph_structure'
import {
  besideCaretAnchorId,
  emptyParagraphAnchorId,
  objectCaretAnchorId,
  parseBesideCaretAnchorId,
  parseEmptyParagraphAnchorId,
  tableCaretAnchorId
} from './empty_paragraph_anchor'
import { putPackageTrees, takePackageTrees, withSerializedTree } from './package_trees'
import {
  elementCloseTag,
  elementOpenTag,
  findDescendantSourceElements,
  findSourceElements,
  getSourceAttribute,
  nearestSourceAncestor,
  parseSourceFragment,
  readTagAttribute,
  serializeSourceNode,
  SourceElement,
  SourceNode,
  SourceTree,
  spliceSourceChildren,
  textRaw,
  writeTagAttribute
} from './source_tree'

/**
 * 문단 구조 command: 문단 분할(Enter), 경계 병합(문단 맨 앞 Backspace·맨 끝 Delete), 여러 문단 범위 치환.
 *
 * section source tree(`package_trees.ts` cache)에서 `hp:p`·`hp:run`·`hp:t` node를 찾아 교체 fragment를 만든다. 손대지 않는
 * run과 문단은 node의 현재 원문 표기를 그대로 쓰고, 분할·치환 경계의 `hp:t`는 {@link splitHwpxTextContent}로 원문 표기를
 * 잘라 남긴다. 따라서 지우지 않은 부분의 inline `hp:tab`(attribute 포함)·`hp:lineBreak`·entity 표기·원문 CR/LF는 byte
 * 그대로다. 새로 넣는 text만 기본 escape(`\t` → `&#9;`, `\n` → `<hp:lineBreak/>`)로 쓴다.
 *
 * command·inverse는 전과 같은 `replace-paragraph-fragment`(원문 fragment 교체)다. inverse가 바뀌기 전 fragment bytes를
 * 그대로 들고 있어 실행 취소는 언제나 원래 bytes를 복원한다. 적용은 tree에서 fragment에 해당하는 형제 node를 떼고
 * 교체 fragment를 조각 tree로 붙인 뒤 cache를 새 package로 옮긴다.
 *
 * `hp:linesegarray` 정책(전환 전과 같음): 분할·병합·범위 치환으로 새로 만든 문단에는 `hp:linesegarray`를 쓰지 않는다
 * (줄 배치 cache 무효화 — 한/글이 열 때 다시 계산한다). 영향받지 않은 문단의 `hp:linesegarray`는 그대로 두고, 실행 취소는
 * 원래 fragment와 함께 되살린다. 새로 만든 문단은 `hp:run`만 이어 쓰므로 문단 자식 사이·run 안 `hp:t` 앞뒤의 공백
 * text도 쓰지 않는다.
 *
 * 개체가 든 문단(2단계 B): 구조 규칙을 통과하지 못해도 개체 문단 규칙(`paragraphSplitAnalysis`, capability와 같은 함수)을 통과하면
 * caret run의 caret `hp:t` 앞 자식(수식·그림·표·control)은 앞 문단, 뒤 자식은 뒤 문단으로 원문 그대로 옮겨 나눈다. 빈 문단·표 앞뒤
 * 합성 anchor의 Enter는 원래 문단을 그대로 두고 빈 문단 하나를 앞(표 앞) 또는 뒤에 더한다. 이때 command locator는 합성 anchor이고,
 * 적용 결과의 inverse locator는 바뀐 첫 문단을 가리키도록 다시 정한다.
 */

export interface ReplaceParagraphFragmentCommand {
  type: 'replace-paragraph-fragment'
  sectionPath: string
  textNodeId: string
  expectedFragment: string
  replacementFragment: string
}

export interface SplitParagraphPlan {
  command: ReplaceParagraphFragmentCommand
  selectionAfter: EditorSelection
}

export type MergeParagraphDirection = 'previous' | 'next'

export interface MergeParagraphPlan {
  command: ReplaceParagraphFragmentCommand
  selectionAfter: EditorSelection
}

export interface ReplaceParagraphSelectionPlan {
  command: ReplaceParagraphFragmentCommand
  selectionAfter: EditorSelection
  affectedTextNodeIds: readonly string[]
}

export interface ParagraphPatchResult {
  package: HwpxSourcePackage
  inverse: ReplaceParagraphFragmentCommand
  lossReport: HwpxLossReport
  changed: true
}

interface ParagraphContext {
  tree: SourceTree
  textNode: SourceElement
  run: SourceElement
  paragraph: SourceElement
  scope: SourceElement
}

function locateParagraph(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string,
  textNodeId: string
): ParagraphContext {
  // section 경로 검사·오류 message를 전과 같게 하려고 anchor 목록을 먼저 조회한다(package별 cache).
  listHwpxTextAnchors(sourcePackage, sectionPath)
  const located = locateHwpxTextElement(sourcePackage, sectionPath, textNodeId)
  if (!located) throw new HwpxEditConflictError(`문단 anchor를 찾을 수 없습니다: ${textNodeId}`)
  const { tree, element: textNode } = located
  const run = nearestSourceAncestor(textNode, 'hp:run')
  const paragraph = nearestSourceAncestor(textNode, 'hp:p')
  if (!run || !paragraph || run.parent !== paragraph || !paragraph.parent) {
    throw new HwpxEditConflictError('지원하는 일반 텍스트 문단 구조를 찾을 수 없습니다.')
  }
  // 각주·미주·머리말·꼬리말·글자만 든 글상자 문단은 같은 subList 안 문단끼리만 나누고 합친다(문단 구조 규칙은 본문과 같다).
  // 표 셀 문단은 가장 가까운 `hp:tc`의 `hp:subList` 안 문단끼리만 나누고 합친다. 병합·머리글 셀과 셀 안에 다시 든 표(깊이 무관)의
  // 셀도 받는다(2단계 A1~A2). 나눔·병합은 셀 `hp:cellAddr`·`hp:cellSpan`·`hp:cellSz`를 건드리지 않으므로 주소 계산이 없다.
  const scope = assertStructureScope(paragraph)
  return { tree, textNode, run, paragraph, scope }
}

/**
 * 문단 구조 command를 받는 표 셀 밖 subList: 각주·미주·머리말·꼬리말, 글자만 든 글상자(`hp:drawText`, 글자만 든 각주·미주는
 * 품어도 된다 — viewer decoder의 `isPlainTextSubList`와 같은 규칙). 메모·필드 subList는 글자만 고친다.
 */
function isStructureSubList(scope: SourceElement): boolean {
  const host = scope.parent?.name
  if (host === 'hp:footNote' || host === 'hp:endNote' || host === 'hp:header' || host === 'hp:footer') return true
  if (host !== 'hp:drawText') return false
  return isPlainSubList<SourceNode>(scope, SOURCE_ELEMENT_ACCESS, true)
}

/** attribute 없이 이름·자식만 보는 접근자(글자만 든 subList 판정). 번호 control의 `numType`은 문단 구조 검사가 본다. */
const SOURCE_ELEMENT_ACCESS = {
  elementName: (node: SourceNode) => node.kind === 'element' ? node.name : undefined,
  children: (node: SourceNode) => node.kind === 'element' ? node.children : []
}

/** 각주·미주 본문 첫 문단인지(번호 control이 든 첫 run을 문단 구조 command에 받는다). */
export function isNoteNumberParagraph(paragraph: SourceElement): boolean {
  const scope = paragraph.parent
  const host = scope?.parent?.name
  return scope?.name === 'hp:subList' && (host === 'hp:footNote' || host === 'hp:endNote') &&
    scope.children.find((child) => child.kind === 'element' && child.name === 'hp:p') === paragraph
}

/** element가 아닌 형제(text·comment·CDATA·PI)가 공백 text뿐이면 true. */
function isBlankNode(tree: SourceTree, node: SourceNode): boolean {
  return node.kind === 'text' && !textRaw(tree, node).trim()
}

/** 편집 source tree용 {@link ParagraphStructureAccess}. */
export function sourceParagraphStructureAccess(tree: SourceTree): ParagraphStructureAccess<SourceNode> {
  return {
    elementName: (node) => node.kind === 'element' ? node.name : undefined,
    children: (node) => node.kind === 'element' ? node.children : [],
    isBlank: (node) => isBlankNode(tree, node),
    attribute: (node, name) => node.kind === 'element' ? getSourceAttribute(tree, node, name) : undefined
  }
}

/**
 * 문단이 `hp:run`(+ `hp:linesegarray`)만으로 되어 있고 각 run이 `hp:t` 하나(와 앞뒤 공백)만 가지는지 확인하고
 * run 목록을 돌려준다. 규칙은 capability와 함께 쓰는 {@link paragraphStructureViolation}이고, 오류 message는 전환 전과 같다.
 */
function assertSimpleParagraph(context: Pick<ParagraphContext, 'tree' | 'paragraph'>): SourceElement[] {
  const { tree, paragraph } = context
  const violation = paragraphStructureViolation<SourceNode>(paragraph, sourceParagraphStructureAccess(tree), {
    numberRun: isNoteNumberParagraph(paragraph)
  })
  if (violation) throw new HwpxEditConflictError(violation.message)
  return paragraphRuns(paragraph)
}

function paragraphRuns(paragraph: SourceElement): SourceElement[] {
  return paragraph.children.filter(
    (child): child is SourceElement => child.kind === 'element' && child.name === 'hp:run'
  )
}

/** 구조 규칙을 통과하는지(통과하면 개체 문단 규칙을 볼 필요가 없다). */
function isSimpleParagraph(tree: SourceTree, paragraph: SourceElement): boolean {
  return !paragraphStructureViolation<SourceNode>(paragraph, sourceParagraphStructureAccess(tree), {
    numberRun: isNoteNumberParagraph(paragraph)
  })
}

/**
 * Enter 분할을 caret `hp:t`에서 받는지 확인하고 run 목록을 돌려준다. 구조 규칙을 통과하면 그대로, 아니면 개체 문단 규칙
 * ({@link paragraphSplitAnalysis}, capability와 같은 함수)으로 caret `hp:t`마다 정한다. 막히면 구조 규칙의 message를 먼저 쓴다.
 */
function assertSplittableParagraph(context: ParagraphContext): SourceElement[] {
  const { tree, paragraph, textNode } = context
  const access = sourceParagraphStructureAccess(tree)
  const violation = paragraphStructureViolation<SourceNode>(paragraph, access, { numberRun: isNoteNumberParagraph(paragraph) })
  if (!violation) return paragraphRuns(paragraph)
  const analysis = paragraphSplitAnalysis<SourceNode>(paragraph, access)
  if (analysis.violation) throw new HwpxEditConflictError(violation.message)
  const caret = analysis.texts.find((text) => text.node === textNode)
  if (!caret) throw new HwpxEditConflictError(violation.message)
  if (caret.block) throw new HwpxEditConflictError(caret.block.message)
  return paragraphRuns(paragraph)
}

/**
 * 경계 병합의 한쪽 문단(`first` 앞·`second` 뒤)으로 받는지 확인하고 run 목록을 돌려준다. 구조 규칙을 통과하거나 개체 문단 병합
 * 조건({@link paragraphMergeSideAllowed})을 만족해야 한다.
 */
function assertMergeSide(tree: SourceTree, paragraph: SourceElement, side: 'first' | 'second'): SourceElement[] {
  const access = sourceParagraphStructureAccess(tree)
  const violation = paragraphStructureViolation<SourceNode>(paragraph, access, { numberRun: isNoteNumberParagraph(paragraph) })
  if (!violation) return paragraphRuns(paragraph)
  if (!paragraphMergeSideAllowed(paragraphSplitAnalysis<SourceNode>(paragraph, access), side)) {
    throw new HwpxEditConflictError(violation.message)
  }
  return paragraphRuns(paragraph)
}

/** 문단 run 직속 `hp:t`(문서 순서). 개체 안의 `hp:t`(글상자 글·표 셀 등)는 빼고 센다. */
function ownTextNodes(paragraph: SourceElement): SourceElement[] {
  return paragraphRuns(paragraph).flatMap((run) => run.children.filter(
    (child): child is SourceElement => child.kind === 'element' && child.name === 'hp:t'
  ))
}

/** 문단 run 직속 자식 element(문서 순서). */
function ownRunItems(paragraph: SourceElement): SourceElement[] {
  return paragraphRuns(paragraph).flatMap((run) => run.children.filter(
    (child): child is SourceElement => child.kind === 'element'
  ))
}

function nextParagraphOpenTag(tree: SourceTree, paragraph: SourceElement): string {
  let openTag = elementOpenTag(tree, paragraph)
  for (const name of ['pageBreak', 'columnBreak']) {
    if (readTagAttribute(openTag, name) !== undefined) openTag = writeTagAttribute(openTag, name, '0')
  }
  const id = readTagAttribute(openTag, 'id')
  if (id === undefined) return openTag
  if (!/^\d+$/.test(id)) throw new HwpxEditConflictError('숫자가 아닌 문단 ID는 아직 나누지 않습니다.')
  const ids = findSourceElements(tree, 'hp:p')
    .map((candidate) => getSourceAttribute(tree, candidate, 'id'))
    .filter((candidate): candidate is string => candidate !== undefined)
  if (ids.some((candidate) => !/^\d+$/.test(candidate))) {
    throw new HwpxEditConflictError('숫자가 아닌 문단 ID가 있는 section은 아직 나누지 않습니다.')
  }
  const numericIds = ids.map(Number)
  if (numericIds.some((candidate) => !Number.isSafeInteger(candidate))) {
    throw new HwpxEditConflictError('문단 ID가 안전한 정수 범위를 벗어났습니다.')
  }
  const nextId = numericIds.reduce((maximum, candidate) => Math.max(maximum, candidate), -1) + 1
  return writeTagAttribute(openTag, 'id', String(nextId))
}

/**
 * run 여는·닫는 tag 원문 사이에 `hp:t`를 주어진 원문 내용으로 다시 쓴 run(run 안 공백 text는 쓰지 않는다). `keepNumber`면
 * `hp:t` 앞 각주·미주 번호 control을 원문 그대로 앞에 둔다(번호 문단을 나눈 앞 조각·범위 치환 시작 run).
 */
function changedTextRun(context: ParagraphContext, content: string, keepNumber = false): string {
  const { tree, run, textNode } = context
  const access = sourceParagraphStructureAccess(tree)
  const numbers = keepNumber
    ? run.children.slice(0, run.children.indexOf(textNode)).filter((child) => isNoteNumberControl(child, access))
    : []
  return elementOpenTag(tree, run) + nodesSource(tree, numbers) + hwpxTextElementSource(tree, textNode, content) + elementCloseTag(tree, run)
}

function textNodeIdFor(sourcePackage: HwpxSourcePackage, sectionPath: string, element: SourceElement): string {
  const ordinal = hwpxTextOrdinal(sourcePackage, sectionPath, element)
  if (ordinal < 0) throw new HwpxEditConflictError('문단 text ordinal을 찾을 수 없습니다.')
  return `${sectionPath}#hp:t:${ordinal}`
}

/** 같은 부모의 `hp:p` 형제 목록. */
function scopedParagraphs(scope: SourceElement): SourceElement[] {
  return scope.children.filter(
    (child): child is SourceElement => child.kind === 'element' && child.name === 'hp:p'
  )
}

/** 같은 부모 안 `first`부터 `last`까지(양 끝 포함) 형제 node. */
function siblingRange(first: SourceElement, last: SourceElement): SourceNode[] {
  const siblings = first.parent!.children
  return siblings.slice(siblings.indexOf(first), siblings.indexOf(last) + 1)
}

/**
 * 문서 순서로 `first` 끝과 `second` 시작 사이의 원문 표기. 같은 부모의 형제가 아니면(한쪽이 다른 문단의 표 cell 안 문단 등)
 * 그 사이에 조상 element의 tag가 반드시 있으므로 비어 있지 않은 표시 문자열을 돌려준다(전환 전 문자열 slice와 같은 판정).
 */
function betweenSource(tree: SourceTree, first: SourceElement, second: SourceElement): string {
  if (!first.parent || first.parent !== second.parent) return '<nested>'
  return siblingRange(first, second)
    .slice(1, -1)
    .map((node) => serializeSourceNode(tree, node))
    .join('')
}

function nodesSource(tree: SourceTree, nodes: readonly SourceNode[]): string {
  return nodes.map((node) => serializeSourceNode(tree, node)).join('')
}

/** 문서 순서(여는 tag 위치)로 `left`가 `right`보다 뒤이면 양수. 조상은 자손보다 앞이다. */
/** @internal 같은 tree 안 두 element의 문서 순서(음수면 left가 앞). */
export function compareDocumentOrder(left: SourceElement, right: SourceElement): number {
  const path = (node: SourceElement): number[] => {
    const indexes: number[] = []
    for (let current: SourceElement | undefined = node; current?.parent; current = current.parent) {
      indexes.unshift(current.parent.children.indexOf(current))
    }
    return indexes
  }
  const leftPath = path(left)
  const rightPath = path(right)
  for (let index = 0; index < Math.min(leftPath.length, rightPath.length); index += 1) {
    if (leftPath[index] !== rightPath[index]) return leftPath[index] - rightPath[index]
  }
  return leftPath.length - rightPath.length
}

export function planSplitParagraph(
  sourcePackage: HwpxSourcePackage,
  selection: EditorSelection
): SplitParagraphPlan {
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  if (normalized.start.textNodeId !== normalized.end.textNodeId) {
    throw new HwpxEditConflictError('여러 run에 걸친 선택은 아직 문단 나눔을 지원하지 않습니다.')
  }
  if (parseEmptyParagraphAnchorId(normalized.start.textNodeId) || parseBesideCaretAnchorId(normalized.start.textNodeId)) {
    return planSyntheticSplit(sourcePackage, selection.sectionPath, normalized.start.textNodeId)
  }
  const context = locateParagraph(sourcePackage, selection.sectionPath, normalized.start.textNodeId)
  const runs = assertSplittableParagraph(context)
  const anchor = listHwpxTextAnchors(sourcePackage, selection.sectionPath).find(
    (candidate) => candidate.textNodeId === normalized.start.textNodeId
  )!
  const targetIndex = runs.indexOf(context.run)
  if (targetIndex < 0) throw new HwpxEditConflictError('문단의 대상 run을 찾을 수 없습니다.')

  const { tree, paragraph, run, textNode } = context
  const beforeRuns = nodesSource(tree, runs.slice(0, targetIndex))
  const afterRuns = nodesSource(tree, runs.slice(targetIndex + 1))
  // 선택 범위 [start, end)를 지우고 앞·뒤 원문 조각을 두 run에 나눠 담는다.
  const left = splitHwpxTextContent(tree, textNode, normalized.start.offset).before
  const right = splitHwpxTextContent(tree, textNode, normalized.end.offset).after
  // caret run의 caret `hp:t` 앞 자식(각주·미주 번호 control, 수식·그림·표 같은 개체)은 앞 run에, 뒤 자식은 뒤 run에 원문 그대로
  // 옮긴다. run 안 공백 text는 쓰지 않는다(전과 같음). 각주·미주 첫 문단을 나누면 번호 control은 앞 문단에 남는다(한/글과 같음).
  const caretIndex = run.children.indexOf(textNode)
  const kept = (nodes: readonly SourceNode[]) => nodes.filter((node) => !isBlankNode(tree, node))
  const runOpen = elementOpenTag(tree, run)
  const runClose = elementCloseTag(tree, run)
  const leftRun = runOpen + nodesSource(tree, kept(run.children.slice(0, caretIndex))) + hwpxTextElementSource(tree, textNode, left) + runClose
  const rightRun = runOpen + hwpxTextElementSource(tree, textNode, right) + nodesSource(tree, kept(run.children.slice(caretIndex + 1))) + runClose
  const paragraphClose = elementCloseTag(tree, paragraph)
  const firstParagraph = elementOpenTag(tree, paragraph) + beforeRuns + leftRun + paragraphClose
  const secondParagraph = nextParagraphOpenTag(tree, paragraph) + rightRun + afterRuns + paragraphClose
  const rightTextNodeId = `${selection.sectionPath}#hp:t:${anchor.ordinal + 1}`
  return {
    command: {
      type: 'replace-paragraph-fragment',
      sectionPath: selection.sectionPath,
      textNodeId: normalized.start.textNodeId,
      expectedFragment: serializeSourceNode(tree, paragraph),
      replacementFragment: firstParagraph + secondParagraph
    },
    selectionAfter: {
      sectionPath: selection.sectionPath,
      anchorTextNodeId: rightTextNodeId,
      anchorOffset: 0,
      focusTextNodeId: rightTextNodeId,
      focusOffset: 0
    }
  }
}

/** 표 셀·각주·글자만 든 글상자처럼 문단 구조 command를 받는 자리인지(`locateParagraph`와 같은 규칙). */
function assertStructureScope(paragraph: SourceElement): SourceElement {
  const scope = paragraph.parent
  if (!scope) throw new HwpxEditConflictError('지원하는 일반 텍스트 문단 구조를 찾을 수 없습니다.')
  if (scope.name === 'hp:subList' && !isStructureSubList(scope)) {
    const cell = nearestSourceAncestor(paragraph, 'hp:tc')
    if (!cell || scope.parent !== cell) {
      throw new HwpxEditConflictError('표 셀 문단이나 글자만 든 글상자 문단만 구조를 편집할 수 있습니다.')
    }
  } else if (scope.name !== 'hs:sec' && scope.name !== 'hp:subList') {
    throw new HwpxEditConflictError('최상위 문단, 표 셀 문단, 각주·미주·머리말·꼬리말·글상자 문단만 구조를 편집할 수 있습니다.')
  }
  return scope
}

/** section 안 `hp:p` 문서 순서 번호(빈 문단·표 앞뒤 합성 anchor의 `paragraphOrdinal`). */
function paragraphOrdinal(tree: SourceTree, paragraph: SourceElement): number {
  return findSourceElements(tree, 'hp:p').indexOf(paragraph)
}

/**
 * 글자 칸 없는 새 빈 문단: `source` 문단의 여는 tag를 새 id로 복제하고(쪽·단 나누기는 끈다) 글자 모양 `charPrIDRef`만 든 빈 run
 * 하나를 둔다. `charPrIDRef`가 없으면(run 없는 빈 문단) run 없이 문단 tag만 복제한다. `hp:linesegarray`는 쓰지 않는다.
 */
function newEmptyParagraph(tree: SourceTree, source: SourceElement, charPrIDRef: string | undefined): string {
  const openTag = nextParagraphOpenTag(tree, source)
  if (charPrIDRef === undefined) {
    return openTag.endsWith('/>') ? openTag : openTag + `</${source.name}>`
  }
  const open = openTag.endsWith('/>') ? `${openTag.slice(0, -2).trimEnd()}>` : openTag
  return `${open}<hp:run charPrIDRef="${charPrIDRef.replace(/[&"<]/g, '')}"/></${source.name}>`
}

/**
 * 합성 caret anchor의 Enter(2단계 B). 원래 문단은 byte 그대로 두고 빈 문단 하나를 더한다.
 * - 빈 문단(`#hp:p:N:empty`): 뒤에 같은 문단 모양·글자 모양의 빈 문단을 넣고 caret을 그리로 옮긴다.
 * - 표 뒤 caret(`table-after`): 표 문단 뒤에 빈 문단을 넣고 caret을 그리로 옮긴다.
 * - 표 앞 caret(`table-before`): 표 문단 앞에 빈 문단을 넣고 caret은 표 앞에 둔다. 구역·쪽 정의가 든 표 문단은 그 정의가 첫 문단에
 *   남아야 하므로 막는다.
 * - 개체 뒤·앞 caret(`object-after`·`object-before`, 수식·그림만 든 본문·표 셀 문단): 표와 같다. 개체 문단은 바이트 그대로 두고
 *   (개체를 쪼개거나 옮기지 않는다) 뒤나 앞에 빈 문단을 넣는다. 앞에 넣으면 caret은 다시 개체 앞에 둔다(한/글과 같다).
 * 새 문단은 `hp:t`를 만들지 않으므로 글자 anchor 번호는 바뀌지 않는다.
 */
function planSyntheticSplit(sourcePackage: HwpxSourcePackage, sectionPath: string, textNodeId: string): SplitParagraphPlan {
  let tree: SourceTree
  let paragraph: SourceElement
  let charPrIDRef: string | undefined
  let before = false
  let kind: 'table' | 'object' = 'table'
  if (parseEmptyParagraphAnchorId(textNodeId)) {
    const located = locateHwpxEmptyParagraph(sourcePackage, sectionPath, textNodeId)
    if (!located) throw new HwpxEditConflictError(`문단 anchor를 찾을 수 없습니다: ${textNodeId}`)
    ;({ tree, paragraph } = located)
    charPrIDRef = located.run ? getSourceAttribute(tree, located.run, 'charPrIDRef') ?? '0' : undefined
  } else {
    const located = locateHwpxBesideCaret(sourcePackage, sectionPath, textNodeId)
    if (!located) throw new HwpxEditConflictError(`문단 anchor를 찾을 수 없습니다: ${textNodeId}`)
    ;({ tree, paragraph } = located)
    kind = located.target.kind
    const analysis = paragraphSplitAnalysis<SourceNode>(paragraph, sourceParagraphStructureAccess(tree))
    if (analysis.violation) throw new HwpxEditConflictError(analysis.violation.message)
    before = located.side === 'before'
    if (before && analysis.stayLeft) {
      throw new HwpxEditConflictError(kind === 'table'
        ? '구역·쪽 설정이 든 표 문단 앞에는 아직 빈 문단을 넣을 수 없습니다.'
        : '구역·쪽 설정이 든 개체 문단 앞에는 아직 빈 문단을 넣을 수 없습니다.')
    }
    // 새 빈 문단은 caret 쪽 개체 run의 글자 모양을 쓴다(앞이면 첫 개체 run, 뒤면 마지막 개체 run).
    charPrIDRef = getSourceAttribute(tree, before ? located.target.run : located.target.lastRun, 'charPrIDRef') ?? '0'
  }
  assertStructureScope(paragraph)
  const ordinal = paragraphOrdinal(tree, paragraph)
  const original = serializeSourceNode(tree, paragraph)
  const inserted = newEmptyParagraph(tree, paragraph, charPrIDRef)
  // 새 빈 문단의 순서 번호: 앞에 넣으면 원래 문단 번호, 뒤에 넣으면 원래 문단과 그 안 문단(머리말·글상자 등) 다음 번호.
  const nested = findDescendantSourceElements(paragraph, 'hp:p').length
  const caret = before
    ? besideCaretAnchorId(sectionPath, ordinal + 1, 'before', kind)
    : emptyParagraphAnchorId(sectionPath, ordinal + 1 + nested)
  return {
    command: {
      type: 'replace-paragraph-fragment',
      sectionPath,
      textNodeId,
      expectedFragment: original,
      replacementFragment: before ? inserted + original : original + inserted
    },
    selectionAfter: { sectionPath, anchorTextNodeId: caret, anchorOffset: 0, focusTextNodeId: caret, focusOffset: 0 }
  }
}

export function planMergeParagraph(
  sourcePackage: HwpxSourcePackage,
  selection: EditorSelection,
  direction: MergeParagraphDirection
): MergeParagraphPlan {
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  if (
    normalized.start.textNodeId !== normalized.end.textNodeId ||
    normalized.start.offset !== normalized.end.offset
  ) {
    throw new HwpxEditConflictError('문단 병합은 접힌 caret에서만 지원합니다.')
  }
  const current = locateParagraph(sourcePackage, selection.sectionPath, normalized.start.textNodeId)
  const { tree } = current
  // 개체가 든 문단도 양쪽이 개체 문단 병합 조건을 만족하면 받는다(2단계 B). caret은 앞에 개체가 없는 첫 `hp:t` 맨 앞이거나
  // 뒤에 개체가 없는 마지막 `hp:t` 맨 끝이어야 한다(개체 바로 뒤 Backspace는 개체 지우기라 병합이 아니다).
  assertMergeSide(tree, current.paragraph, direction === 'previous' ? 'second' : 'first')
  const simpleCurrent = isSimpleParagraph(tree, current.paragraph)
  const currentTexts = ownTextNodes(current.paragraph)
  const currentItems = ownRunItems(current.paragraph)
  const currentAnchor = listHwpxTextAnchors(sourcePackage, selection.sectionPath).find(
    (candidate) => candidate.textNodeId === normalized.start.textNodeId
  )!
  if (
    direction === 'previous' &&
    (currentTexts[0] !== current.textNode || normalized.start.offset !== 0 || (!simpleCurrent && currentItems[0] !== current.textNode))
  ) {
    throw new HwpxEditConflictError('이전 문단 병합은 문단 맨 앞에서만 지원합니다.')
  }
  if (
    direction === 'next' &&
    (currentTexts[currentTexts.length - 1] !== current.textNode ||
      normalized.start.offset !== currentAnchor.text.length ||
      (!simpleCurrent && currentItems[currentItems.length - 1] !== current.textNode))
  ) {
    throw new HwpxEditConflictError('다음 문단 병합은 문단 맨 끝에서만 지원합니다.')
  }

  const paragraphs = scopedParagraphs(current.scope)
  const currentIndex = paragraphs.indexOf(current.paragraph)
  const neighborParagraph = paragraphs[currentIndex + (direction === 'previous' ? -1 : 1)]
  if (currentIndex < 0 || !neighborParagraph) {
    throw new EditingOperationError('EDITING_NOT_APPLICABLE', '병합할 인접 문단이 없습니다.')
  }
  const neighborTexts = findDescendantSourceElements(neighborParagraph, 'hp:t')
  if (!neighborTexts.length) throw new HwpxEditConflictError('인접 문단에 text anchor가 없습니다.')
  const neighborSide = direction === 'previous' ? 'first' : 'second'
  if (
    !isSimpleParagraph(tree, neighborParagraph) &&
    !paragraphMergeSideAllowed(paragraphSplitAnalysis<SourceNode>(neighborParagraph, sourceParagraphStructureAccess(tree)), neighborSide) &&
    nearestSourceAncestor(neighborTexts[0], 'hp:p') !== neighborParagraph
  ) {
    // 인접 문단 첫 글자가 표·글상자 같은 개체 안에 있다(전과 같은 message).
    throw new HwpxEditConflictError('두 문단 사이에 보존해야 할 콘텐츠가 있어 병합할 수 없습니다.')
  }
  if (!ownTextNodes(neighborParagraph).length) throw new HwpxEditConflictError('인접 문단에 text anchor가 없습니다.')
  assertMergeSide(tree, neighborParagraph, neighborSide)

  const first = direction === 'previous' ? neighborParagraph : current.paragraph
  const second = direction === 'previous' ? current.paragraph : neighborParagraph
  if (betweenSource(tree, first, second).trim()) {
    throw new HwpxEditConflictError('두 문단 사이에 보존해야 할 콘텐츠가 있어 병합할 수 없습니다.')
  }
  const firstRuns = paragraphRuns(first)
  const secondRuns = paragraphRuns(second)
  // run은 원문 표기 그대로 이어 붙인다(경계 `hp:t`의 inline `hp:tab`·entity 표기, 개체 원문도 그대로).
  const mergedFragment =
    elementOpenTag(tree, first) +
    nodesSource(tree, firstRuns) +
    nodesSource(tree, secondRuns) +
    elementCloseTag(tree, first)
  const locatorTextNodeId = textNodeIdFor(sourcePackage, selection.sectionPath, ownTextNodes(first)[0])
  return {
    command: {
      type: 'replace-paragraph-fragment',
      sectionPath: selection.sectionPath,
      textNodeId: locatorTextNodeId,
      expectedFragment: nodesSource(tree, siblingRange(first, second)),
      replacementFragment: mergedFragment
    },
    selectionAfter: { ...selection }
  }
}

export function selectionSpansParagraphs(
  sourcePackage: HwpxSourcePackage,
  selection: EditorSelection
): boolean {
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  if (normalized.start.textNodeId === normalized.end.textNodeId) return false
  // 문단 판정만 한다. 머리말·각주처럼 문단 구조를 편집하지 않는 문단 안 여러 run 선택도 같은 문단이면 text 범위 command로 간다.
  // 다른 문단이면 범위 치환 계획(`planReplaceParagraphSelection`)이 위치를 검사하고 거부한다.
  return textParagraph(sourcePackage, selection.sectionPath, normalized.start.textNodeId) !==
    textParagraph(sourcePackage, selection.sectionPath, normalized.end.textNodeId)
}

/** @internal anchor `hp:t`가 든 가장 가까운 `hp:p`. 문단 구조 위치 검사는 하지 않는다. */
export function textParagraph(sourcePackage: HwpxSourcePackage, sectionPath: string, textNodeId: string): SourceElement {
  listHwpxTextAnchors(sourcePackage, sectionPath)
  const located = locateHwpxTextElement(sourcePackage, sectionPath, textNodeId)
  const paragraph = located && nearestSourceAncestor(located.element, 'hp:p')
  if (!paragraph) throw new HwpxEditConflictError(`문단 anchor를 찾을 수 없습니다: ${textNodeId}`)
  return paragraph
}

export function planReplaceParagraphSelection(
  sourcePackage: HwpxSourcePackage,
  selection: EditorSelection,
  insert: string
): ReplaceParagraphSelectionPlan {
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  const start = locateParagraph(sourcePackage, selection.sectionPath, normalized.start.textNodeId)
  const end = locateParagraph(sourcePackage, selection.sectionPath, normalized.end.textNodeId)
  if (start.paragraph === end.paragraph) {
    throw new HwpxEditConflictError('같은 문단 선택은 text range command를 사용해야 합니다.')
  }
  if (compareDocumentOrder(start.paragraph, end.paragraph) > 0) {
    throw new HwpxEditConflictError('정규화된 문단 선택 순서가 올바르지 않습니다.')
  }
  if (start.scope !== end.scope) {
    throw new HwpxEditConflictError('서로 다른 문단 구조나 표 cell을 가로질러 편집할 수 없습니다.')
  }
  const paragraphs = scopedParagraphs(start.scope)
  const startParagraphIndex = paragraphs.indexOf(start.paragraph)
  const endParagraphIndex = paragraphs.indexOf(end.paragraph)
  if (startParagraphIndex < 0 || endParagraphIndex <= startParagraphIndex) {
    throw new HwpxEditConflictError('여러 문단 selection 범위를 찾을 수 없습니다.')
  }
  const contexts = paragraphs.slice(startParagraphIndex, endParagraphIndex + 1).map((paragraph) => {
    const text = findDescendantSourceElements(paragraph, 'hp:t')[0]
    if (!text) throw new HwpxEditConflictError('selection 문단에 text anchor가 없습니다.')
    const context = locateParagraph(
      sourcePackage,
      selection.sectionPath,
      textNodeIdFor(sourcePackage, selection.sectionPath, text)
    )
    assertSimpleParagraph(context)
    return context
  })
  const { tree } = start
  for (let index = 1; index < contexts.length; index += 1) {
    if (betweenSource(tree, contexts[index - 1].paragraph, contexts[index].paragraph).trim()) {
      throw new HwpxEditConflictError('선택 문단 사이에 보존해야 할 콘텐츠가 있습니다.')
    }
  }

  const startRuns = assertSimpleParagraph(start)
  const endRuns = assertSimpleParagraph(end)
  const startRunIndex = startRuns.indexOf(start.run)
  const endRunIndex = endRuns.indexOf(end.run)
  if (startRunIndex < 0 || endRunIndex < 0) {
    throw new HwpxEditConflictError('selection 경계 run을 찾을 수 없습니다.')
  }
  const anchors = listHwpxTextAnchors(sourcePackage, selection.sectionPath)
  const startAnchorIndex = anchors.findIndex((anchor) => anchor.textNodeId === normalized.start.textNodeId)
  const endAnchorIndex = anchors.findIndex((anchor) => anchor.textNodeId === normalized.end.textNodeId)
  const startAnchor = anchors[startAnchorIndex]
  const endAnchor = anchors[endAnchorIndex]
  if (!startAnchor || !endAnchor) throw new HwpxEditConflictError('selection text anchor를 찾을 수 없습니다.')

  // 시작 hp:t는 [0, start) 원문 조각 + 새 text, 끝 hp:t는 [end, …) 원문 조각만 남긴다.
  const changedStartRun = changedTextRun(
    start,
    splitHwpxTextContent(tree, start.textNode, normalized.start.offset).before + encodeHwpxTextContent(insert),
    true
  )
  const changedEndRun = changedTextRun(end, splitHwpxTextContent(tree, end.textNode, normalized.end.offset).after)
  const replacementFragment =
    elementOpenTag(tree, start.paragraph) +
    nodesSource(tree, startRuns.slice(0, startRunIndex)) +
    changedStartRun +
    changedEndRun +
    nodesSource(tree, endRuns.slice(endRunIndex + 1)) +
    elementCloseTag(tree, start.paragraph)
  return {
    command: {
      type: 'replace-paragraph-fragment',
      sectionPath: selection.sectionPath,
      textNodeId: normalized.start.textNodeId,
      expectedFragment: nodesSource(tree, siblingRange(start.paragraph, end.paragraph)),
      replacementFragment
    },
    selectionAfter: {
      sectionPath: selection.sectionPath,
      anchorTextNodeId: normalized.start.textNodeId,
      anchorOffset: normalized.start.offset + insert.length,
      focusTextNodeId: normalized.start.textNodeId,
      focusOffset: normalized.start.offset + insert.length
    },
    affectedTextNodeIds: anchors
      .slice(startAnchorIndex, endAnchorIndex + 1)
      .map((anchor) => anchor.textNodeId)
  }
}

function isSyntheticLocator(textNodeId: string): boolean {
  return parseEmptyParagraphAnchorId(textNodeId) !== undefined || parseBesideCaretAnchorId(textNodeId) !== undefined
}

/** 빈 문단·표/개체 앞뒤 합성 anchor가 가리키는 문단(문단 구조 command를 받는 자리여야 한다). */
function locateSyntheticParagraph(
  sourcePackage: HwpxSourcePackage,
  sectionPath: string,
  textNodeId: string
): { tree: SourceTree; paragraph: SourceElement } {
  listHwpxTextAnchors(sourcePackage, sectionPath)
  const located = parseEmptyParagraphAnchorId(textNodeId)
    ? locateHwpxEmptyParagraph(sourcePackage, sectionPath, textNodeId)
    : locateHwpxBesideCaret(sourcePackage, sectionPath, textNodeId)
  if (!located) throw new HwpxEditConflictError(`문단 anchor를 찾을 수 없습니다: ${textNodeId}`)
  assertStructureScope(located.paragraph)
  return { tree: located.tree, paragraph: located.paragraph }
}

/**
 * 문단을 가리키는 locator: 빈 문단이면 빈 문단 합성 anchor, 표·개체 문단이면 그 앞(없으면 뒤) 합성 anchor, 아니면 첫 run 직속
 * `hp:t` anchor. 합성 anchor locator command의 inverse가 쓴다.
 */
function paragraphLocator(sourcePackage: HwpxSourcePackage, sectionPath: string, tree: SourceTree, paragraph: SourceElement): string {
  const ordinal = paragraphOrdinal(tree, paragraph)
  const candidates = [
    emptyParagraphAnchorId(sectionPath, ordinal),
    tableCaretAnchorId(sectionPath, ordinal, 'before'),
    tableCaretAnchorId(sectionPath, ordinal, 'after'),
    objectCaretAnchorId(sectionPath, ordinal, 'before'),
    objectCaretAnchorId(sectionPath, ordinal, 'after')
  ]
  for (const candidate of candidates) {
    try {
      if (locateSyntheticParagraph(sourcePackage, sectionPath, candidate).paragraph === paragraph) return candidate
    } catch {
      // 다음 후보
    }
  }
  const text = ownTextNodes(paragraph)[0]
  if (!text) throw new HwpxEditConflictError('바뀐 문단을 가리킬 anchor를 찾을 수 없습니다.')
  return textNodeIdFor(sourcePackage, sectionPath, text)
}

/**
 * `textNodeId`가 든 문단부터 이어지는 형제 node의 원문이 `expectedFragment`와 node 경계에서 정확히 같으면 그 node들을
 * `replacementFragment`를 읽은 조각 node로 바꾼다. 바뀐 section tree와 cache는 새 package로 옮긴다.
 */
export function applyReplaceParagraphFragmentCommand(
  sourcePackage: HwpxSourcePackage,
  command: ReplaceParagraphFragmentCommand
): ParagraphPatchResult {
  if (command.type !== 'replace-paragraph-fragment') throw new Error('지원하지 않는 문단 command입니다.')
  const synthetic = isSyntheticLocator(command.textNodeId)
  const { tree, paragraph } = synthetic
    ? locateSyntheticParagraph(sourcePackage, command.sectionPath, command.textNodeId)
    : locateParagraph(sourcePackage, command.sectionPath, command.textNodeId)
  const parent = paragraph.parent!
  const startIndex = parent.children.indexOf(paragraph)
  let actual = ''
  let endIndex = startIndex
  while (actual.length < command.expectedFragment.length && endIndex < parent.children.length) {
    actual += serializeSourceNode(tree, parent.children[endIndex])
    endIndex += 1
  }
  if (actual !== command.expectedFragment) {
    throw new HwpxEditConflictError('문단 fragment가 변경되어 command를 적용할 수 없습니다.')
  }
  let replacement: SourceNode[]
  try {
    replacement = parseSourceFragment(command.replacementFragment)
  } catch {
    throw new HwpxEditConflictError('문단 fragment가 올바른 XML이 아니어서 command를 적용할 수 없습니다.')
  }

  // 검증을 모두 끝낸 뒤 cache를 떼어 내고 tree를 제자리에서 고친다.
  const trees = takePackageTrees(sourcePackage)
  spliceSourceChildren(tree, parent, startIndex, endIndex - startIndex, replacement)
  // 문단 구조가 바뀌어 `hp:t` 개수·순서가 달라졌다. 다음 조회가 tree에서 색인을 다시 만든다.
  invalidateHwpxTextIndex(tree)
  const nextPackage = withSerializedTree(sourcePackage, command.sectionPath, tree)
  putPackageTrees(nextPackage, trees)
  // 합성 anchor locator(빈 문단 Enter·표 앞뒤 Enter)는 문단 순서 번호를 쓰므로 바뀐 뒤 첫 문단을 가리키는 locator를 다시 정한다.
  const firstReplacement = replacement.find((node): node is SourceElement => node.kind === 'element' && node.name === 'hp:p')
  const inverseTextNodeId = synthetic && firstReplacement
    ? paragraphLocator(nextPackage, command.sectionPath, tree, firstReplacement)
    : command.textNodeId
  return {
    package: nextPackage,
    inverse: {
      ...command,
      textNodeId: inverseTextNodeId,
      expectedFragment: command.replacementFragment,
      replacementFragment: command.expectedFragment
    },
    lossReport: buildLossReport(sourcePackage, [command.sectionPath]),
    changed: true
  }
}
