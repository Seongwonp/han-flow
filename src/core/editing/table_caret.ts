/**
 * 표만 든 최상위 문단(표 anchor 문단)의 표 앞·뒤 caret 규칙.
 *
 * 한/글은 본문에 표를 넣으면 표를 문단 하나의 run 자식(`hp:run > hp:tbl`)으로 저장하고, 그 문단에는 글자가 없거나
 * 표 뒤에 빈 `<hp:t/>`만 둔다. 이런 문단에서 표 앞·뒤에 글을 쓰면 같은 run 안에서 표 앞(또는 뒤)에 `hp:t`가 생긴다
 * (`<hp:run><hp:t>앞</hp:t><hp:tbl>…</hp:tbl><hp:t>뒤</hp:t></hp:run>`). 편집 코어(`text_patch.ts`, source tree)와
 * viewer decoder(`viewer_decoder.ts`, ordered XML)가 같은 함수로 같은 판정을 내리도록 node 접근자만 따로 받는다.
 *
 * 규칙:
 * 1. `hs:sec` 직속 문단이다(호출하는 쪽이 확인한다). 표 셀·머리말·글상자 안 문단은 대상이 아니다.
 * 2. 문단 자식은 `hp:run`·`hp:linesegarray`와 공백 text뿐이다.
 * 3. run 자식은 `hp:tbl`·`hp:t`·구역/쪽 정의(`hp:secPr`·`hp:ctrl`·run에 바로 둔 머리말·꼬리말 등)와 공백 text뿐이고,
 *    `hp:tbl`은 문단 전체에 정확히 하나다. 각주·미주·필드가 든 `hp:ctrl`이 있으면 글자 위치가 모호하므로 대상이 아니다.
 * 4. 표보다 앞에 `hp:t`가 없으면 표 앞 caret(`before`), 표보다 뒤에 `hp:t`가 없으면 표 뒤 caret(`after`)을 연다. 이미
 *    `hp:t`가 있는 쪽은 그 `hp:t`의 일반 anchor로 편집한다(빈 `<hp:t/>`도 일반 anchor다).
 *
 * 개체 anchor 문단(2026-12-14)은 같은 접근자로 {@link besideCaretTarget}가 정한다: 글자 칸 없이 수식·그림 같은 개체만 든 본문·표 셀
 * 문단의 첫 개체 앞·마지막 개체 뒤 caret(`#hp:p:N:object-before|after`). 첫 입력·Enter는 표 caret과 같은 길을 탄다.
 *
 * 경계 병합(2026-12-14)은 표 앞 caret Backspace·표 뒤 caret Delete로 이웃 글자 문단과 합친다(`paragraph_structure.ts`의
 * `paragraphMergeDecision`, 표가 든 두 문단은 합치지 않는다). Enter는 2단계 B부터 받는다: 표 앞·뒤 caret은 표 문단 앞·뒤에 빈 문단을 넣고(구역·쪽
 * 정의가 든 표 문단의 표 앞은 막는다), 표 옆 글자 caret은 표를 caret 쪽 문단으로 옮겨 나눈다(`paragraph_structure.ts`의 `paragraphSplitAnalysis`).
 * 이 module은 renderer도 쓸 수 있도록 순수 함수만 둔다.
 */

export interface TableCaretAccess<N> {
  /** element이면 이름, 아니면 undefined */
  elementName(node: N): string | undefined
  children(node: N): readonly N[]
  /** element가 아닌 node가 공백 text뿐이면 true */
  isBlank(node: N): boolean
}

export interface TableCaretTarget<N> {
  /** `table`: 표 하나만 든 문단, `object`: 글자 칸 없이 수식·그림 같은 개체만 든 문단 */
  kind: 'table' | 'object'
  /** 표(개체 문단이면 첫 개체)가 든 run */
  run: N
  /** 표. 개체 문단이면 첫 개체(앞 caret은 이 앞에 글자를 넣는다). */
  table: N
  /** 마지막 개체가 든 run(표 문단이면 `run`과 같다) */
  lastRun: N
  /** 마지막 개체(뒤 caret은 이 뒤에 글자를 넣는다). 표 문단이면 `table`과 같다. */
  last: N
  /** 표 앞에 `hp:t`가 없어 합성 caret을 연다. */
  before: boolean
  /** 표 뒤에 `hp:t`가 없어 합성 caret을 연다. */
  after: boolean
}

/**
 * 글자 칸이 없을 때 앞·뒤 합성 caret을 여는 개체(2단계, 2026-12-14). 문단 나눔이 원문 그대로 옮길 수 있는 개체
 * (`paragraph_structure.ts`의 `SPLIT_MOVABLE_OBJECTS`)에서 표를 뺀 것이다.
 */
export const OBJECT_CARET_ELEMENTS: ReadonlySet<string> = new Set([
  'hp:pic', 'hp:equation', 'hp:rect', 'hp:ellipse', 'hp:arc', 'hp:polygon', 'hp:curve', 'hp:line', 'hp:connectLine',
  'hp:container', 'hp:textart', 'hp:chart', 'hp:ole'
])

/** 어느 caret을 볼지. 표 caret은 `hs:sec` 직속 문단만, 개체 caret은 본문과 표 셀 문단에서 연다(호출하는 쪽이 정한다). */
export interface BesideCaretScope {
  table: boolean
  objects: boolean
}

/** run에 둘 수 있는 구역·쪽 정의(글자 위치와 무관한 제어). 보통 `hp:ctrl` 안에 있지만 run에 바로 두는 생성기도 있다. */
export const TABLE_CARET_RUN_CONTROLS: ReadonlySet<string> = new Set([
  'hp:secPr',
  'hp:ctrl',
  'hp:header',
  'hp:footer',
  'hp:colPr',
  'hp:pageNum',
  'hp:pageNumCtrl',
  'hp:pageHiding',
  'hp:newNum'
])

/** `hp:ctrl` 안에 있으면 표 앞·뒤 글자 위치가 각주 번호·필드 범위와 얽히므로 대상에서 빼는 control. */
export const TABLE_CARET_BLOCKING_CONTROLS: ReadonlySet<string> = new Set([
  'hp:footNote',
  'hp:endNote',
  'hp:fieldBegin',
  'hp:fieldEnd'
])

function containsBlockingControl<N>(node: N, access: TableCaretAccess<N>): boolean {
  for (const item of access.children(node)) {
    const name = access.elementName(item)
    if (name === undefined) continue
    if (TABLE_CARET_BLOCKING_CONTROLS.has(name) || containsBlockingControl(item, access)) return true
  }
  return false
}

/** 표 anchor 문단이면 표 run·표와 열 수 있는 caret 쪽을 돌려준다. 아니면 undefined. */
export function tableCaretTarget<N>(paragraph: N, access: TableCaretAccess<N>): TableCaretTarget<N> | undefined {
  return besideCaretTarget(paragraph, access, { table: true, objects: false })
}

/**
 * 표 anchor 문단(규칙 위)이나 개체 anchor 문단이면 caret 대상을 돌려준다. 아니면 undefined.
 *
 * 개체 anchor 문단(2단계, 2026-12-14): 표 규칙 2·3과 같되 `hp:tbl` 대신 {@link OBJECT_CARET_ELEMENTS}가 하나 이상 있고 `hp:t`가
 * 하나도 없는 문단. 첫 개체 앞(`before`)과 마지막 개체 뒤(`after`)에 합성 caret을 연다. 글자가 하나라도 생기면 그 문단은 일반
 * 개체 문단(글자 anchor로 편집)이 되고 합성 caret은 사라진다(실행 취소로 글자가 사라지면 다시 생긴다).
 */
export function besideCaretTarget<N>(
  paragraph: N,
  access: TableCaretAccess<N>,
  scope: BesideCaretScope
): TableCaretTarget<N> | undefined {
  let first: { run: N; node: N } | undefined
  let last: { run: N; node: N } | undefined
  let tables = 0
  let objects = 0
  let textBefore = false
  let textAfter = false
  for (const item of access.children(paragraph)) {
    const name = access.elementName(item)
    if (name === undefined) {
      if (!access.isBlank(item)) return undefined
      continue
    }
    if (name === 'hp:linesegarray') continue
    if (name !== 'hp:run') return undefined
    for (const runItem of access.children(item)) {
      const runItemName = access.elementName(runItem)
      if (runItemName === undefined) {
        if (!access.isBlank(runItem)) return undefined
        continue
      }
      if (runItemName === 'hp:tbl' || OBJECT_CARET_ELEMENTS.has(runItemName)) {
        if (runItemName === 'hp:tbl') tables += 1
        else objects += 1
        first ??= { run: item, node: runItem }
        last = { run: item, node: runItem }
      } else if (runItemName === 'hp:t') {
        if (first) textAfter = true
        else textBefore = true
      } else if (!TABLE_CARET_RUN_CONTROLS.has(runItemName)) {
        return undefined
      } else if (runItemName === 'hp:ctrl' && containsBlockingControl(runItem, access)) {
        return undefined
      }
    }
  }
  if (!first || !last) return undefined
  const target = { run: first.run, table: first.node, lastRun: last.run, last: last.node }
  if (tables === 1 && objects === 0) {
    return scope.table ? { kind: 'table', ...target, before: !textBefore, after: !textAfter } : undefined
  }
  if (tables === 0 && scope.objects && !textBefore && !textAfter) return { kind: 'object', ...target, before: true, after: true }
  return undefined
}
