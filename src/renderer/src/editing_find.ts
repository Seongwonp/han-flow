import type { EditingTextMatch } from '../../core/editing/editing_contract'

/*
 * HWPX 편집 문서 찾기의 화면 쪽. 찾기 자체는 편집 worker가 원본 `hp:t`에서 한다(`find_replace.ts`). 여기서는 찾은 곳을 입력 칸
 * (`[data-source-text-node-id]`) 글자 위에 CSS Custom Highlight로 칠하고, 지금 곳으로 화면을 옮긴다. 편집 selection은 건드리지
 * 않는다(입력 칸이 focus를 가져가면 찾기 막대에서 친 Enter가 문서에 들어간다).
 */

export const FIND_HIGHLIGHT = 'han-flow-find'
export const FIND_ACTIVE_HIGHLIGHT = 'han-flow-find-active'

export function stepMatchIndex(count: number, current: number, direction: number): number {
  if (count <= 0) return 0
  return ((current + direction) % count + count) % count
}

/** 새 찾기 결과에서 지금 곳 index. 바꾸기 하나 뒤에는 바꾼 곳이 목록에서 빠지므로 같은 index가 다음 곳이다. */
export function clampMatchIndex(count: number, current: number): number {
  if (count <= 0) return 0
  return current >= count ? 0 : Math.max(0, current)
}

/** 쪽(또는 아무 화면 모델) 안에 이 source anchor를 가진 글자가 있는지 찾는다. 가상화로 그리지 않은 쪽의 찾은 곳 위치를 정할 때 쓴다. */
export function pageIndexOfTextNode(pages: readonly unknown[], textNodeId: string): number {
  const seen = new WeakSet<object>()
  const contains = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return false
    if (seen.has(value)) return false
    seen.add(value)
    if (Array.isArray(value)) return value.some(contains)
    const record = value as Record<string, unknown>
    const anchor = record['sourceAnchor'] as { textNodeId?: unknown } | undefined
    if (anchor && anchor.textNodeId === textNodeId) return true
    return Object.values(record).some(contains)
  }
  return pages.findIndex((page) => contains(page))
}

function textPosition(element: HTMLElement, requested: number): [Node, number] | undefined {
  const walker = element.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  let remaining = Math.max(0, requested)
  let node = walker.nextNode()
  let last: Node | null = null
  while (node) {
    const length = node.textContent?.length ?? 0
    if (remaining <= length) return [node, remaining]
    remaining -= length
    last = node
    node = walker.nextNode()
  }
  return last ? [last, last.textContent?.length ?? 0] : undefined
}

function surfaces(host: ParentNode): Map<string, HTMLElement[]> {
  const result = new Map<string, HTMLElement[]>()
  for (const element of Array.from(host.querySelectorAll<HTMLElement>('[data-source-text-node-id]'))) {
    const id = element.dataset.sourceTextNodeId
    if (!id) continue
    const list = result.get(id)
    if (list) list.push(element)
    else result.set(id, [element])
  }
  return result
}

function matchRanges(elements: readonly HTMLElement[] | undefined, match: EditingTextMatch): Range[] {
  if (!elements) return []
  const ranges: Range[] = []
  for (const element of elements) {
    if ((element.textContent?.length ?? 0) < match.to) continue
    const start = textPosition(element, match.from)
    const end = textPosition(element, match.to)
    if (!start || !end) continue
    const range = element.ownerDocument.createRange()
    range.setStart(start[0], start[1])
    range.setEnd(end[0], end[1])
    ranges.push(range)
  }
  return ranges
}

interface HighlightRegistry {
  set(name: string, highlight: unknown): void
  delete(name: string): void
}

/** 그려진 입력 칸의 찾은 곳을 칠한다. CSS Custom Highlight가 없으면(test 환경 등) 아무것도 하지 않는다. */
export function paintFindHighlights(host: ParentNode, matches: readonly EditingTextMatch[], active: number): void {
  const registry = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS?.highlights
  const HighlightClass = (globalThis as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight
  if (!registry || !HighlightClass) return
  const byId = surfaces(host)
  const all: Range[] = []
  const current: Range[] = []
  matches.forEach((match, index) => {
    const ranges = matchRanges(byId.get(match.textNodeId), match)
    if (index === active) current.push(...ranges)
    else all.push(...ranges)
  })
  registry.set(FIND_HIGHLIGHT, new HighlightClass(...all))
  registry.set(FIND_ACTIVE_HIGHLIGHT, new HighlightClass(...current))
}

export function clearFindHighlights(): void {
  const registry = (globalThis as { CSS?: { highlights?: HighlightRegistry } }).CSS?.highlights
  registry?.delete(FIND_HIGHLIGHT)
  registry?.delete(FIND_ACTIVE_HIGHLIGHT)
}

/** 지금 곳이 그려져 있으면 화면 가운데로 옮기고 true. */
export function revealMatch(host: ParentNode, match: EditingTextMatch): boolean {
  const range = matchRanges(surfaces(host).get(match.textNodeId), match)[0]
  if (!range) return false
  const element = (range.startContainer.parentElement ?? range.startContainer) as Element
  element.scrollIntoView?.({ block: 'center', inline: 'nearest' })
  return true
}
