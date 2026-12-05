import type { HwpxSourcePackage } from '../parser/source_package'
import { isSyntheticCaretAnchorId } from './empty_paragraph_anchor'
import { textParagraph } from './paragraph_patch'
import { EditorSelection, normalizeEditorSelection } from './selection'
import { nearestSourceAncestor, type SourceElement } from './source_tree'
import { ApplyCharacterStyleCommand, characterStyleChanges, characterStyleTargetIssue } from './style_patch'
import { HwpxEditConflictError, listHwpxTextAnchors, locateHwpxTextElement } from './text_patch'
import { EditCommand, MAX_TRANSACTION_COMMANDS } from './transaction'
import {
  formatCharacterStyleSkips,
  type CharacterStyleSkipCounts,
  type CharacterStyleSkipReason,
  type CharacterStyleSummary
} from './character_style_summary'

export * from './character_style_summary'

/*
 * 여러 run·문단에 걸친 글자 모양. 범위 안 `hp:t`마다 `apply-character-style` command 하나를 만들어 transaction 하나로 묶는다
 * (복구 기록에는 지금과 같은 command 모양이 여럿 든 transaction으로 남으므로 기록 형식 version은 그대로다).
 *
 * - 첫 `hp:t`는 시작 offset부터 끝까지, 마지막 `hp:t`는 처음부터 끝 offset까지, 사이는 통째로 바꾼다. 그래서 run은 선택 경계
 *   (첫·마지막 `hp:t`)에서만 나뉜다. 비는 조각(시작이 `hp:t` 끝, 끝이 `hp:t` 처음, 빈 `hp:t`)은 command를 만들지 않는다.
 * - charPr는 command마다 `applyCharacterStyleCommand`가 고른다: 같은 정의가 있으면 그 ID를 쓰고, 없으면 header 끝에 하나 붙인다.
 *   먼저 붙인 정의는 뒤 command가 같은 정의로 다시 찾아 쓴다.
 * - 부분 선택 분할은 뒤 `hp:t` 순번을 밀므로 command는 문서 뒤쪽 `hp:t`부터 적용한다. inverse는 반대 순서(앞쪽부터)로 쌓여
 *   실행 취소가 원래 bytes로 돌아간다.
 * - 범위는 시작 문단과 같은 부모(구역·같은 셀·같은 각주 본문 등)의 문단에 직접 든 `hp:t`만 바꾼다. 그 문단 안 표·글상자 셀 글자는
 *   `OBJECT_TEXT`, 표가 든 문단 글자는 `PARAGRAPH_HAS_OBJECT`(capability의 `TABLE_PARAGRAPH`와 같다. 그림만 든 문단 글자는 바꾼다), 입력 칸이 없거나 글자 모양 규칙(`characterStyleTargetIssue`)을
 *   통과하지 못하는 `hp:t`는 `READ_ONLY`로 건너뛰고 요약에 센다. 각주·미주·메모 본문 글자는 범위로 보이지 않으므로 세지 않는다.
 */

export type CharacterStyleValues = Pick<
  ApplyCharacterStyleCommand,
  'bold' | 'italic' | 'underline' | 'strikeout' | 'height' | 'color' | 'fontId'
>

export interface CharacterStyleRangePlan {
  commands: EditCommand[]
  selectionAfter: EditorSelection
  summary: CharacterStyleSummary
}

/** 범위로 보이지 않는(쪽 아래·따로 그리는) 본문을 담는 element. 그 안 글자는 범위에 들지 않는다. */
const DETACHED_BODY_HOSTS: ReadonlySet<string> = new Set(['hp:footNote', 'hp:endNote', 'hp:fieldBegin'])

function hasTableRun(paragraph: SourceElement): boolean {
  return paragraph.children.some((child) =>
    child.kind === 'element' && child.name === 'hp:run' &&
    child.children.some((item) => item.kind === 'element' && item.name === 'hp:tbl'))
}

/** `element`에서 위로 올라가 `scope` 바로 아래 node. 사이에 각주·미주·메모 본문이 있거나 `scope` 밖이면 undefined. */
function scopeChildOf(element: SourceElement, scope: SourceElement): SourceElement | undefined {
  let node: SourceElement = element
  while (node.parent && node.parent !== scope) {
    if (DETACHED_BODY_HOSTS.has(node.name)) return undefined
    node = node.parent
  }
  return node.parent === scope ? node : undefined
}

/**
 * 여러 `hp:t`에 걸친 selection의 글자 모양 계획. selection 시작·끝이 같은 `hp:t`이면 이 함수를 쓰지 않는다(엔진의 단일 run 경로).
 * `editableIds`는 지금 projection에서 입력 칸이 있는 `hp:t`(`editableTextNodeIds`)이고, 없으면 검사하지 않는다.
 */
export function planCharacterStyleSelection(
  sourcePackage: HwpxSourcePackage,
  selection: EditorSelection,
  values: CharacterStyleValues,
  editableIds?: ReadonlySet<string>
): CharacterStyleRangePlan {
  if (isSyntheticCaretAnchorId(selection.anchorTextNodeId) || isSyntheticCaretAnchorId(selection.focusTextNodeId)) {
    throw new HwpxEditConflictError('빈 문단이나 표 앞·뒤 caret이 든 범위에는 글자 모양을 적용할 수 없습니다.')
  }
  const normalized = normalizeEditorSelection(sourcePackage, selection)
  const { sectionPath } = selection
  const anchors = listHwpxTextAnchors(sourcePackage, sectionPath)
  const startIndex = anchors.findIndex((anchor) => anchor.textNodeId === normalized.start.textNodeId)
  const endIndex = anchors.findIndex((anchor) => anchor.textNodeId === normalized.end.textNodeId)
  if (startIndex === endIndex) throw new Error('같은 글자 run 선택은 단일 run 글자 모양 경로를 써야 합니다.')
  const scope = textParagraph(sourcePackage, sectionPath, normalized.start.textNodeId).parent
  if (!scope || textParagraph(sourcePackage, sectionPath, normalized.end.textNodeId).parent !== scope) {
    throw new HwpxEditConflictError('서로 다른 구조(본문·표 셀·각주 등)에 걸친 범위에는 글자 모양을 적용할 수 없습니다.')
  }

  const reasons: CharacterStyleSkipCounts = {}
  let skipped = 0
  const skip = (reason: CharacterStyleSkipReason): void => {
    reasons[reason] = (reasons[reason] ?? 0) + 1
    skipped += 1
  }
  const targets: { textNodeId: string; from: number; to: number }[] = []
  for (let index = startIndex; index <= endIndex; index += 1) {
    const anchor = anchors[index]
    const from = index === startIndex ? normalized.start.offset : 0
    const to = index === endIndex ? normalized.end.offset : anchor.text.length
    if (from >= to) continue
    const located = locateHwpxTextElement(sourcePackage, sectionPath, anchor.textNodeId)
    if (!located) continue
    const scopeParagraph = scopeChildOf(located.element, scope)
    if (!scopeParagraph) continue
    if (scopeParagraph.name !== 'hp:p') {
      skip('READ_ONLY')
      continue
    }
    if (nearestSourceAncestor(located.element, 'hp:p') !== scopeParagraph) {
      skip('OBJECT_TEXT')
      continue
    }
    if (hasTableRun(scopeParagraph)) {
      skip('PARAGRAPH_HAS_OBJECT')
      continue
    }
    if ((editableIds && !editableIds.has(anchor.textNodeId)) || characterStyleTargetIssue(sourcePackage, sectionPath, anchor.textNodeId)) {
      skip('READ_ONLY')
      continue
    }
    targets.push({ textNodeId: anchor.textNodeId, from, to })
  }
  const summary: CharacterStyleSummary = { applied: targets.length, skipped, reasons }
  if (!targets.length) {
    const skips = formatCharacterStyleSkips(summary)
    throw new HwpxEditConflictError(`선택 범위에 글자 모양을 바꿀 수 있는 글자가 없습니다.${skips ? ` ${skips}` : ''}`)
  }
  if (targets.length > MAX_TRANSACTION_COMMANDS) {
    throw new HwpxEditConflictError(`선택 범위의 글자 run 수가 한 번에 바꿀 수 있는 수(${MAX_TRANSACTION_COMMANDS})를 넘습니다.`)
  }

  // 뒤 `hp:t`부터: 앞 command의 분할이 아직 적용하지 않은 command의 `#hp:t:N` 순번을 밀지 않는다.
  const commands: EditCommand[] = targets.reverse().map((target) => ({
    type: 'apply-character-style',
    sectionPath,
    textNodeId: target.textNodeId,
    ...values,
    from: target.from,
    to: target.to
  }))

  // 적용 뒤 selection. 사이 `hp:t`는 통째로 바뀌어 수가 그대로이고, 끝 `hp:t`의 오른쪽 분할은 끝보다 뒤라서, 시작 `hp:t`가
  // 왼쪽 조각과 선택 조각으로 나뉠 때만 뒤 순번이 하나 밀린다. 시작 조각이 이미 같은 모양이면 그 command는 바꾸지 않아 나뉘지 않는다.
  const startAnchor = anchors[startIndex]
  const endAnchor = anchors[endIndex]
  const startCommand = commands.find((command) => command.type === 'apply-character-style' && command.textNodeId === startAnchor.textNodeId)
  const startSplit = startCommand?.type === 'apply-character-style' && (startCommand.from ?? 0) > 0 &&
    characterStyleChanges(sourcePackage, startCommand)
  return {
    commands,
    selectionAfter: shiftedSelection(selection, normalized.backward, {
      start: startSplit
        ? { textNodeId: `${sectionPath}#hp:t:${startAnchor.ordinal + 1}`, offset: 0 }
        : normalized.start,
      end: {
        textNodeId: `${sectionPath}#hp:t:${endAnchor.ordinal + (startSplit ? 1 : 0)}`,
        offset: normalized.end.offset
      }
    }),
    summary
  }
}

function shiftedSelection(
  selection: EditorSelection,
  backward: boolean,
  points: { start: { textNodeId: string; offset: number }; end: { textNodeId: string; offset: number } }
): EditorSelection {
  const anchor = backward ? points.end : points.start
  const focus = backward ? points.start : points.end
  return {
    sectionPath: selection.sectionPath,
    anchorTextNodeId: anchor.textNodeId,
    anchorOffset: anchor.offset,
    focusTextNodeId: focus.textNodeId,
    focusOffset: focus.offset
  }
}
