import type { ViewerDocument } from '../document/viewer_document'
import type { HwpxSourcePackage } from '../parser/source_package'
import { isEmptyParagraphAnchorId, isTableCaretAnchorId } from './empty_paragraph_anchor'
import { listEditingAnchorContexts } from './editing_capability'
import { PARAGRAPH_RUN_CONTENT } from './paragraph_structure'
import { createEditorSelection, EditorSelection } from './selection'
import { nearestSourceAncestor, type SourceElement } from './source_tree'
import { listHwpxTextAnchors, locateHwpxTextElement, type HwpxTextAnchor } from './text_patch'
import { EditCommand, MAX_TRANSACTION_COMMANDS } from './transaction'
import { HwpxEditConflictError, isSurrogateBoundarySafe } from './xml_scan'
import {
  MAX_FIND_QUERY_LENGTH,
  REPLACE_SKIP_REASON_LABELS,
  type ReplaceSkipCounts,
  type ReplaceSkipReason,
  type ReplaceSummary
} from './find_replace_summary'

export * from './find_replace_summary'

/*
 * 찾아 바꾸기. 찾기는 원본 `hp:t` 논리 글자(편집 command가 쓰는 offset 그대로)에서 하고, 같은 문단(`hp:p`)에 직접 든 `hp:t`를
 * 이어 붙여 run 경계에 걸친 것도 "찾은 것"으로 센다. 바꾸기는 편집 가능한 `hp:t` 하나 안에 통째로 든 것만 `replace-text` command로
 * 한다(편집 가능 여부는 `listEditingAnchorContexts`, 곧 입력 칸이 있는 글자). 나머지는 사유와 함께 건너뛴다.
 *
 * - 모두 바꾸기는 transaction 하나다. 한 `hp:t` 안 여러 곳은 뒤에서부터 바꾸어 앞 offset이 그대로 맞는다. command 하나가 바꾸는 범위는
 *   찾은 글자뿐이라 사이에 있는 `hp:tab`(attribute 포함)·entity 원문은 그대로다. 실행 취소는 history가 만든 inverse로 원래 bytes를 되살린다.
 * - transaction command 수 제한(`MAX_TRANSACTION_COMMANDS`)을 넘는 곳은 `TRANSACTION_LIMIT`로 건너뛴다(다시 모두 바꾸면 이어서 바꾼다).
 * - 복구 기록에는 여러 `replace-text` command transaction으로 남는다(범위 치환과 같은 모양이라 기록 형식 version은 그대로다).
 */

export interface HwpxTextMatch {
  sectionPath: string
  /** 찾은 글자가 시작하는 `hp:t` anchor */
  textNodeId: string
  /** 시작 `hp:t` 안 논리 offset */
  from: number
  /** 시작 `hp:t` 안에서 끝나면 그 안 offset, 여러 `hp:t`에 걸치면 시작 `hp:t` 끝 */
  to: number
  /** 바꿀 수 없으면 사유 */
  skip?: ReplaceSkipReason
}

export interface ReplacePlan {
  commands: EditCommand[]
  selectionBefore: EditorSelection
  selectionAfter: EditorSelection
  summary: ReplaceSummary
}

export function assertFindQuery(query: unknown): asserts query is string {
  if (typeof query !== 'string' || !query.length || query.length > MAX_FIND_QUERY_LENGTH) {
    throw new HwpxEditConflictError(`찾을 내용은 1–${MAX_FIND_QUERY_LENGTH}자여야 합니다.`)
  }
}

/** 편집 가능한(입력 칸이 있는) 실제 `hp:t` anchor id. 빈 문단·표 앞뒤 합성 anchor는 글자가 없으므로 뺀다. */
export function editableTextNodeIds(document: ViewerDocument): Set<string> {
  const ids = new Set<string>()
  for (const context of listEditingAnchorContexts(document)) {
    if (isEmptyParagraphAnchorId(context.textNodeId) || isTableCaretAnchorId(context.textNodeId)) continue
    ids.add(context.textNodeId)
  }
  return ids
}

export function listHwpxSectionPaths(sourcePackage: HwpxSourcePackage): string[] {
  return sourcePackage
    .listEntries()
    .map((entry) => entry.path)
    .filter((path) => /^Contents\/section\d+\.xml$/.test(path))
    .sort((a, b) => Number(a.match(/\d+/)?.[0]) - Number(b.match(/\d+/)?.[0]))
}

/** 편집 불가 `hp:t`의 사유. 문단이나 그 run에 글자·줄바꿈·탭 밖의 element(그림·표·수식·제어 등)가 있으면 개체가 든 문단이다. */
function readOnlyReason(paragraph: SourceElement | undefined): ReplaceSkipReason {
  if (!paragraph) return 'READ_ONLY'
  for (const child of paragraph.children) {
    if (child.kind !== 'element') continue
    if (child.name === 'hp:linesegarray') continue
    if (child.name !== 'hp:run') return 'PARAGRAPH_HAS_OBJECT'
    for (const item of child.children) {
      if (item.kind === 'element' && !PARAGRAPH_RUN_CONTENT.has(item.name)) return 'PARAGRAPH_HAS_OBJECT'
    }
  }
  return 'READ_ONLY'
}

interface ParagraphRun {
  paragraph: SourceElement | undefined
  anchors: HwpxTextAnchor[]
}

/** section의 `hp:t`를 직접 든 문단별로 묶는다(문서 순서, 각주 본문처럼 다른 문단 사이에 끼어도 같은 문단끼리). */
function paragraphRuns(sourcePackage: HwpxSourcePackage, sectionPath: string): ParagraphRun[] {
  const groups: ParagraphRun[] = []
  const byParagraph = new Map<SourceElement, ParagraphRun>()
  for (const anchor of listHwpxTextAnchors(sourcePackage, sectionPath)) {
    const located = locateHwpxTextElement(sourcePackage, sectionPath, anchor.textNodeId)
    const paragraph = located ? nearestSourceAncestor(located.element, 'hp:p') : undefined
    let group = paragraph ? byParagraph.get(paragraph) : undefined
    if (!group) {
      group = { paragraph, anchors: [] }
      groups.push(group)
      if (paragraph) byParagraph.set(paragraph, group)
    }
    group.anchors.push(anchor)
  }
  return groups
}

/**
 * 문서 순서로 찾은 곳 전부. 한 문단 안에서는 겹치지 않게 왼쪽부터 찾는다. `skip`이 없는 것만 바꿀 수 있다
 * (편집 가능한 `hp:t` 하나 안에 통째로 들고, 경계가 surrogate pair 중간이 아니다).
 */
export function findHwpxTextMatches(
  sourcePackage: HwpxSourcePackage,
  editableIds: ReadonlySet<string>,
  query: string
): HwpxTextMatch[] {
  assertFindQuery(query)
  const matches: HwpxTextMatch[] = []
  for (const sectionPath of listHwpxSectionPaths(sourcePackage)) {
    for (const { paragraph, anchors } of paragraphRuns(sourcePackage, sectionPath)) {
      const joined = anchors.map((anchor) => anchor.text).join('')
      if (joined.length < query.length) continue
      const starts: number[] = []
      let offset = 0
      for (const anchor of anchors) {
        starts.push(offset)
        offset += anchor.text.length
      }
      let reason: ReplaceSkipReason | undefined
      let reasonComputed = false
      for (let index = joined.indexOf(query); index >= 0; index = joined.indexOf(query, index + query.length)) {
        // 시작 글자가 든 anchor(빈 anchor는 건너뛴다).
        let anchorIndex = 0
        while (anchorIndex + 1 < anchors.length && starts[anchorIndex + 1] <= index) anchorIndex += 1
        const anchor = anchors[anchorIndex]
        const from = index - starts[anchorIndex]
        const end = from + query.length
        const single = end <= anchor.text.length
        const to = single ? end : anchor.text.length
        let skip: ReplaceSkipReason | undefined
        if (!single) skip = 'MULTI_RUN'
        else if (!editableIds.has(anchor.textNodeId)) {
          if (!reasonComputed) {
            reason = readOnlyReason(paragraph)
            reasonComputed = true
          }
          skip = reason
        } else if (!isSurrogateBoundarySafe(anchor.text, from) || !isSurrogateBoundarySafe(anchor.text, to)) {
          skip = 'READ_ONLY'
        }
        matches.push({ sectionPath, textNodeId: anchor.textNodeId, from, to, ...(skip ? { skip } : {}) })
      }
    }
  }
  return matches
}

export function summarizeMatches(matches: readonly HwpxTextMatch[], replaced: number): ReplaceSummary {
  const reasons: ReplaceSkipCounts = {}
  let skipped = 0
  for (const match of matches) {
    if (!match.skip) continue
    reasons[match.skip] = (reasons[match.skip] ?? 0) + 1
    skipped += 1
  }
  return { found: matches.length, replaced, skipped, reasons }
}

function matchSelection(match: HwpxTextMatch): EditorSelection {
  return {
    sectionPath: match.sectionPath,
    anchorTextNodeId: match.textNodeId,
    anchorOffset: match.from,
    focusTextNodeId: match.textNodeId,
    focusOffset: match.to
  }
}

function assertReplacement(query: string, replacement: unknown): asserts replacement is string {
  if (typeof replacement !== 'string' || replacement.length > MAX_FIND_QUERY_LENGTH) {
    throw new HwpxEditConflictError(`바꿀 내용은 ${MAX_FIND_QUERY_LENGTH}자 이하여야 합니다.`)
  }
  if (replacement === query) throw new HwpxEditConflictError('바꿀 내용이 찾을 내용과 같습니다.')
}

/**
 * 모두 바꾸기 계획. 바꿀 곳이 없으면 command가 빈 계획(summary만 쓴다)을 돌려준다. selection은 바꾼 첫 곳 기준이다
 * (실행 취소하면 그 찾은 글자가 선택된다).
 */
export function planReplaceAll(
  sourcePackage: HwpxSourcePackage,
  editableIds: ReadonlySet<string>,
  query: string,
  replacement: string
): ReplacePlan {
  assertFindQuery(query)
  assertReplacement(query, replacement)
  const matches = findHwpxTextMatches(sourcePackage, editableIds, query)
  let accepted = 0
  const chosen: HwpxTextMatch[] = []
  const counted = matches.map((match) => {
    if (match.skip) return match
    if (accepted >= MAX_TRANSACTION_COMMANDS) return { ...match, skip: 'TRANSACTION_LIMIT' as const }
    accepted += 1
    chosen.push(match)
    return match
  })
  const summary = summarizeMatches(counted, chosen.length)
  if (!chosen.length) {
    const empty = createEditorSelection(matches[0]?.sectionPath ?? 'Contents/section0.xml', matches[0]?.textNodeId ?? '', 0)
    return { commands: [], selectionBefore: empty, selectionAfter: empty, summary }
  }
  // 같은 `hp:t` 안에서는 뒤에서부터(앞 offset이 그대로 맞게). anchor 사이 순서는 문서 순서 그대로다.
  const commands: EditCommand[] = []
  for (let start = 0; start < chosen.length;) {
    let end = start
    while (end + 1 < chosen.length && chosen[end + 1].textNodeId === chosen[start].textNodeId) end += 1
    for (let index = end; index >= start; index -= 1) {
      const match = chosen[index]
      commands.push({
        type: 'replace-text',
        sectionPath: match.sectionPath,
        textNodeId: match.textNodeId,
        from: match.from,
        to: match.to,
        insert: replacement
      })
    }
    start = end + 1
  }
  const first = chosen[0]
  return {
    commands,
    selectionBefore: matchSelection(first),
    selectionAfter: createEditorSelection(first.sectionPath, first.textNodeId, first.from + replacement.length),
    summary
  }
}

/** 바꾸기 하나. `target`이 지금 바꿀 수 있는 찾은 곳이어야 한다(아니면 충돌 오류). */
export function planReplaceOne(
  sourcePackage: HwpxSourcePackage,
  editableIds: ReadonlySet<string>,
  query: string,
  replacement: string,
  target: { sectionPath: string; textNodeId: string; from: number }
): ReplacePlan {
  assertFindQuery(query)
  assertReplacement(query, replacement)
  const match = findHwpxTextMatches(sourcePackage, editableIds, query).find((candidate) =>
    candidate.sectionPath === target.sectionPath &&
    candidate.textNodeId === target.textNodeId &&
    candidate.from === target.from
  )
  if (!match) throw new HwpxEditConflictError('바꿀 곳이 더 이상 찾을 내용과 맞지 않습니다.')
  if (match.skip) {
    throw new HwpxEditConflictError(`이 곳은 바꿀 수 없습니다(${REPLACE_SKIP_REASON_LABELS[match.skip]}).`)
  }
  return {
    commands: [{
      type: 'replace-text',
      sectionPath: match.sectionPath,
      textNodeId: match.textNodeId,
      from: match.from,
      to: match.to,
      insert: replacement
    }],
    selectionBefore: matchSelection(match),
    selectionAfter: createEditorSelection(match.sectionPath, match.textNodeId, match.from + replacement.length),
    summary: { found: 1, replaced: 1, skipped: 0, reasons: {} }
  }
}

/**
 * 찾은 곳이 든 최상위 문단(구역 root 바로 아래 `hp:p`) 번호를 section별로 모은다. 저장본 무손실 비교(`corpus:real replace`)가
 * "바꾼 문단 밖은 그대로"를 확인하는 데 쓴다.
 */
export function topLevelParagraphsOf(
  sourcePackage: HwpxSourcePackage,
  matches: readonly Pick<HwpxTextMatch, 'sectionPath' | 'textNodeId'>[]
): Map<string, Set<number>> {
  const result = new Map<string, Set<number>>()
  for (const match of matches) {
    const located = locateHwpxTextElement(sourcePackage, match.sectionPath, match.textNodeId)
    let paragraph: SourceElement | undefined = located ? nearestSourceAncestor(located.element, 'hp:p') : undefined
    for (let outer = paragraph && nearestSourceAncestor(paragraph, 'hp:p'); outer; outer = nearestSourceAncestor(outer, 'hp:p')) paragraph = outer
    const root = paragraph?.parent
    if (!paragraph || !root) continue
    const index = root.children.filter((child) => child.kind === 'element' && child.name === 'hp:p').indexOf(paragraph)
    if (index < 0) continue
    const set = result.get(match.sectionPath) ?? new Set<number>()
    set.add(index)
    result.set(match.sectionPath, set)
  }
  return result
}
