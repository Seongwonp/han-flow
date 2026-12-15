/**
 * 문단 구조 command(Enter 분할·경계 병합·여러 문단 범위 치환)가 다룰 수 있는 문단인지 판정하는 공통 규칙.
 *
 * 편집 코어(`paragraph_patch.ts`, 편집 source tree)와 viewer decoder(`viewer_decoder.ts`, ordered XML → capability가 읽는
 * `ViewerParagraph.structureBlock`)가 같은 함수를 쓴다. 두 tree의 node 모양이 달라 접근자만 따로 넘긴다.
 *
 * 규칙(코어의 검사 순서와 오류 message 그대로):
 * 1. 문단 element 자식은 `hp:run`·`hp:linesegarray`뿐이어야 한다.
 * 2. `hp:run`이 하나 이상 있어야 한다.
 * 3. 문단 안 element가 아닌 node는 공백 text뿐이어야 한다.
 * 4. 각 run은 직속 `hp:t`가 정확히 하나이고, 모든 자손 element가 `hp:t`·`hp:lineBreak`·`hp:tab`·`hp:nbSpace`·`hp:fwSpace`이어야 한다.
 * 5. run 안 `hp:t` 밖 node는 공백 text뿐이어야 한다.
 *
 * 수식·글상자·그림·표·각주·구역 정의(`hp:secPr`)·`hp:ctrl` 같은 element가 문단이나 run 안에 있으면 `PARAGRAPH_HAS_OBJECT`,
 * 그 밖의 위반(빈 run, `hp:t` 여러 개, 알 수 없는 글 node)은 `PARAGRAPH_COMPLEX_RUN`이다.
 * 주석·CDATA는 viewer XML parser가 버리므로 decoder 쪽에서는 보이지 않는다(코어는 계속 거부한다).
 *
 * 예외(`numberRun`, 2026-10-20): 각주·미주 본문 첫 문단은 한/글이 번호 control(`hp:ctrl/hp:autoNum numType="FOOTNOTE|ENDNOTE"`)과
 * 글자를 첫 run에 함께 둔다. 이 문단만 첫 run의 `hp:t` 앞 번호 control을 받는다(나눔은 번호를 앞 문단에 남긴다).
 */

export const PARAGRAPH_RUN_CONTENT: ReadonlySet<string> = new Set(['hp:t', 'hp:lineBreak', 'hp:tab', 'hp:nbSpace', 'hp:fwSpace'])

export type ParagraphStructureBlock = 'PARAGRAPH_HAS_OBJECT' | 'PARAGRAPH_COMPLEX_RUN'

export interface ParagraphStructureViolation {
  block: ParagraphStructureBlock
  /** 코어가 던지는 오류 message(전환 전과 같은 문구) */
  message: string
}

export interface ParagraphStructureAccess<N> {
  /** element이면 이름, 아니면 undefined */
  elementName(node: N): string | undefined
  /** element attribute 값(번호 control의 `numType`을 본다) */
  attribute?(node: N, name: string): string | undefined
  children(node: N): readonly N[]
  /** element가 아닌 node가 공백 text뿐이면 true(주석·CDATA·PI는 false) */
  isBlank(node: N): boolean
}

function hasForeignElement<N>(node: N, access: ParagraphStructureAccess<N>): boolean {
  for (const item of access.children(node)) {
    const name = access.elementName(item)
    if (name === undefined) continue
    if (!PARAGRAPH_RUN_CONTENT.has(name) || hasForeignElement(item, access)) return true
  }
  return false
}

const elementChildren = <N>(node: N, access: Pick<ParagraphStructureAccess<N>, 'elementName' | 'children'>): N[] =>
  access.children(node).filter((item) => access.elementName(item) !== undefined)

/**
 * 각주·미주 번호 control인지: `hp:ctrl` 안에 `hp:autoNum`(numType `FOOTNOTE`·`ENDNOTE`) 하나뿐이고 그 안은 `hp:autoNumFormat`뿐이다.
 * `numType`을 읽을 수 없는 접근자(`attribute` 없음)는 이름만 본다.
 */
export function isNoteNumberControl<N>(
  node: N,
  access: Pick<ParagraphStructureAccess<N>, 'elementName' | 'children'> & { attribute?(node: N, name: string): string | undefined }
): boolean {
  if (access.elementName(node) !== 'hp:ctrl') return false
  const items = elementChildren(node, access)
  if (items.length !== 1 || access.elementName(items[0]) !== 'hp:autoNum') return false
  const numType = access.attribute?.(items[0], 'numType')
  if (access.attribute && numType !== 'FOOTNOTE' && numType !== 'ENDNOTE') return false
  return elementChildren(items[0], access).every((item) => access.elementName(item) === 'hp:autoNumFormat' && !elementChildren(item, access).length)
}

/** run 맨 앞(공백 text 사이)의 번호 control. 번호 control 뒤에 처음 오는 element가 `hp:t`일 때만 돌려준다. */
function leadingNumberControls<N>(run: N, access: ParagraphStructureAccess<N>): N[] {
  const controls: N[] = []
  for (const item of access.children(run)) {
    const name = access.elementName(item)
    if (name === undefined) {
      if (access.isBlank(item)) continue
      return []
    }
    if (isNoteNumberControl(item, access)) {
      controls.push(item)
      continue
    }
    return name === 'hp:t' ? controls : []
  }
  return []
}

export interface ParagraphStructureOptions {
  /** 각주·미주 본문 첫 문단: 첫 run의 `hp:t` 앞 번호 control을 받는다. */
  numberRun?: boolean
}

/** 문단 구조 command가 거부할 이유. 통과하면 undefined. */
export function paragraphStructureViolation<N>(
  paragraph: N,
  access: ParagraphStructureAccess<N>,
  options: ParagraphStructureOptions = {}
): ParagraphStructureViolation | undefined {
  const items = access.children(paragraph)
  const elements = items.filter((item) => access.elementName(item) !== undefined)
  if (elements.some((item) => access.elementName(item) !== 'hp:run' && access.elementName(item) !== 'hp:linesegarray')) {
    return { block: 'PARAGRAPH_HAS_OBJECT', message: '제어·표·도형이 섞인 문단은 아직 나눌 수 없습니다.' }
  }
  const runs = elements.filter((item) => access.elementName(item) === 'hp:run')
  if (!runs.length) return { block: 'PARAGRAPH_COMPLEX_RUN', message: '텍스트 run이 없는 문단은 나눌 수 없습니다.' }
  if (items.some((item) => access.elementName(item) === undefined && !access.isBlank(item))) {
    return { block: 'PARAGRAPH_COMPLEX_RUN', message: '알 수 없는 문단 콘텐츠가 있어 나눌 수 없습니다.' }
  }
  for (const [index, run] of runs.entries()) {
    const numberControls = options.numberRun && index === 0 ? leadingNumberControls(run, access) : []
    const runItems = access.children(run).filter((item) => !numberControls.includes(item))
    const directTexts = runItems.filter((item) => access.elementName(item) === 'hp:t')
    const foreign = runItems.some((item) => {
      const name = access.elementName(item)
      return name !== undefined && (!PARAGRAPH_RUN_CONTENT.has(name) || hasForeignElement(item, access))
    })
    if (directTexts.length !== 1 || foreign) {
      return {
        block: foreign ? 'PARAGRAPH_HAS_OBJECT' : 'PARAGRAPH_COMPLEX_RUN',
        message: '복합 run이 있는 문단은 아직 나눌 수 없습니다.'
      }
    }
    if (runItems.some((item) => item !== directTexts[0] && !access.isBlank(item))) {
      return { block: 'PARAGRAPH_COMPLEX_RUN', message: '알 수 없는 run 콘텐츠가 있어 나눌 수 없습니다.' }
    }
  }
  return undefined
}

/**
 * 개체 문단 나눔 규칙(2단계 B, 2026-12-05). {@link paragraphStructureViolation}을 통과하지 못하는 문단 가운데 아래 모양이면
 * Enter 분할을 caret `hp:t`마다 따로 정한다. 개체는 쪼개지 않고 caret 앞이면 앞 문단, 뒤면 뒤 문단으로 원문 그대로 옮긴다.
 *
 * 1. 문단 element 자식은 `hp:run`·`hp:linesegarray`뿐이고 element가 아닌 node는 공백 text뿐이다.
 * 2. run 직속 자식은 `hp:t`(그 안은 {@link PARAGRAPH_RUN_CONTENT}뿐), 옮길 수 있는 개체({@link SPLIT_MOVABLE_OBJECTS}),
 *    구역·쪽 정의({@link SPLIT_STAY_LEFT_CONTROLS}), `hp:ctrl`과 공백 text뿐이다. `hp:ctrl` 자식은 각주·미주·책갈피·번호 같은
 *    옮길 수 있는 control({@link SPLIT_MOVABLE_CONTROLS}), 필드 시작·끝, 구역·쪽 정의뿐이다. 그 밖의 element가 하나라도 있으면
 *    문단 전체를 막는다(`PARAGRAPH_HAS_OBJECT`, 빈 run·`hp:t` 여러 개만 있으면 `PARAGRAPH_COMPLEX_RUN`이 아니라 이 규칙을 탄다).
 * 3. caret `hp:t`가 필드 시작·끝 사이에 있으면(문단 밖에서 시작했거나 문단 밖에서 끝나는 필드 포함) 막는다.
 * 4. caret `hp:t` 뒤에 구역·쪽 정의가 있으면 막는다(그 정의는 자기 문단에 남아야 한다. 보통 첫 run 맨 앞이라 앞 문단에 남는다).
 *
 * 경계 병합(맨 앞 Backspace·맨 끝 Delete)은 {@link paragraphMergeDecision}이 정한다(2026-12-14: 빈 문단 지우기, 표·그림·개체만 든
 * 문단과 합치기). caret은 문단 맨 앞(앞에 개체가 없는 첫 `hp:t`, 없으면 빈 문단·표/개체 앞 합성 caret)이나 맨 끝이어야 한다.
 */
export const SPLIT_MOVABLE_OBJECTS: ReadonlySet<string> = new Set([
  'hp:tbl', 'hp:pic', 'hp:equation', 'hp:rect', 'hp:ellipse', 'hp:arc', 'hp:polygon', 'hp:curve', 'hp:line', 'hp:connectLine',
  'hp:container', 'hp:textart', 'hp:chart', 'hp:ole'
])

/** 문단 나눔에서 자기 문단(앞 문단)에 남아야 하는 구역·쪽 정의. run에 바로 두거나 `hp:ctrl` 안에 둔다. */
export const SPLIT_STAY_LEFT_CONTROLS: ReadonlySet<string> = new Set([
  'hp:secPr', 'hp:colPr', 'hp:header', 'hp:footer', 'hp:pageNum', 'hp:pageNumCtrl', 'hp:pageHiding', 'hp:newNum'
])

/** `hp:ctrl` 안에서 개체처럼 통째로 옮길 수 있는 control. */
export const SPLIT_MOVABLE_CONTROLS: ReadonlySet<string> = new Set([
  'hp:footNote', 'hp:endNote', 'hp:bookmark', 'hp:autoNum', 'hp:indexmark'
])

export interface ParagraphSplitText<N> {
  node: N
  /** 이 `hp:t` 안 caret에서 나눌 수 없는 이유. 없으면 나눌 수 있다. */
  block?: ParagraphStructureViolation
}

export interface ParagraphSplitAnalysis<N> {
  /** 규칙 1·2 위반(모든 caret을 막는다). */
  violation?: ParagraphStructureViolation
  /** 문단 run 직속 `hp:t`(문서 순서)와 caret별 차단 이유. */
  texts: ParagraphSplitText<N>[]
  /** 구역·쪽 정의를 품었는지(경계 병합의 뒤 문단이 될 수 없다). */
  stayLeft: boolean
  /** 표를 품었는지(경계 병합 대상이 아니다). */
  table: boolean
  /** 앞에 run 자식 element가 없는 첫 `hp:t`. */
  leadingText?: N
  /** 뒤에 run 자식 element가 없는 마지막 `hp:t`. */
  trailingText?: N
  /** run 안에 element가 하나도 없다(빈 문단). */
  empty: boolean
  /** 문단 여는 tag에 쪽·단 나누기(`pageBreak`·`columnBreak` = 1)가 걸렸다. */
  breaks: boolean
}

const FIELD_BLOCK: ParagraphStructureViolation = {
  block: 'PARAGRAPH_HAS_OBJECT',
  message: '필드 안에서는 아직 문단을 나눌 수 없습니다.'
}
const STAY_LEFT_BLOCK: ParagraphStructureViolation = {
  block: 'PARAGRAPH_HAS_OBJECT',
  message: '구역·쪽 설정 앞에서는 문단을 나눌 수 없습니다.'
}
const SPLIT_OBJECT_BLOCK: ParagraphStructureViolation = {
  block: 'PARAGRAPH_HAS_OBJECT',
  message: '제어·표·도형이 섞인 문단은 아직 나눌 수 없습니다.'
}

type RunItemKind = 'text' | 'object' | 'stay-left' | 'field-begin' | 'field-end' | 'invalid'

function runItemKinds<N>(item: N, access: ParagraphStructureAccess<N>): RunItemKind[] {
  const name = access.elementName(item)!
  if (name === 'hp:t') return hasForeignElement(item, access) ? ['invalid'] : ['text']
  if (SPLIT_MOVABLE_OBJECTS.has(name)) return ['object']
  if (SPLIT_STAY_LEFT_CONTROLS.has(name)) return ['stay-left']
  if (name !== 'hp:ctrl') return ['invalid']
  const kinds: RunItemKind[] = []
  for (const control of access.children(item)) {
    const controlName = access.elementName(control)
    if (controlName === undefined) {
      if (!access.isBlank(control)) return ['invalid']
      continue
    }
    if (controlName === 'hp:fieldBegin') kinds.push('field-begin')
    else if (controlName === 'hp:fieldEnd') kinds.push('field-end')
    else if (SPLIT_STAY_LEFT_CONTROLS.has(controlName)) kinds.push('stay-left')
    else if (SPLIT_MOVABLE_CONTROLS.has(controlName)) kinds.push('object')
    else return ['invalid']
  }
  // 빈 `hp:ctrl`은 무엇인지 알 수 없으므로 받지 않는다.
  return kinds.length ? kinds : ['invalid']
}

/** 개체 문단 나눔·병합 규칙(위 설명). 편집 코어·viewer decoder·복구 기록 검사가 같은 함수를 쓴다. */
export function paragraphSplitAnalysis<N>(paragraph: N, access: ParagraphStructureAccess<N>): ParagraphSplitAnalysis<N> {
  const breaks = access.attribute?.(paragraph, 'pageBreak') === '1' || access.attribute?.(paragraph, 'columnBreak') === '1'
  const result: ParagraphSplitAnalysis<N> = { texts: [], stayLeft: false, table: false, empty: false, breaks }
  const fail = (): ParagraphSplitAnalysis<N> =>
    ({ violation: SPLIT_OBJECT_BLOCK, texts: [], stayLeft: false, table: false, empty: false, breaks })
  // 문서 순서 run 자식: text(`hp:t` node) 또는 control 종류.
  const sequence: Array<{ kind: RunItemKind; node: N }> = []
  for (const item of access.children(paragraph)) {
    const name = access.elementName(item)
    if (name === undefined) {
      if (!access.isBlank(item)) return fail()
      continue
    }
    if (name === 'hp:linesegarray') continue
    if (name !== 'hp:run') return fail()
    for (const runItem of access.children(item)) {
      if (access.elementName(runItem) === undefined) {
        if (!access.isBlank(runItem)) return fail()
        continue
      }
      if (access.elementName(runItem) === 'hp:tbl') result.table = true
      for (const kind of runItemKinds(runItem, access)) {
        if (kind === 'invalid') return fail()
        sequence.push({ kind, node: runItem })
      }
    }
  }
  // 필드 깊이: caret 앞까지의 깊이가 0이고 뒤에서 짝 없는 끝이 나오지 않아야 필드 밖이다.
  const depthBefore: number[] = []
  let depth = 0
  for (const entry of sequence) {
    depthBefore.push(depth)
    if (entry.kind === 'field-begin') depth += 1
    else if (entry.kind === 'field-end') depth -= 1
  }
  const minimumAfter: number[] = new Array(sequence.length).fill(0)
  let running = Infinity
  for (let index = sequence.length - 1; index >= 0; index -= 1) {
    minimumAfter[index] = running
    const after = depthBefore[index] + (sequence[index].kind === 'field-begin' ? 1 : sequence[index].kind === 'field-end' ? -1 : 0)
    running = Math.min(running, after)
  }
  let stayLeftAfter = false
  const stayLeftFrom: boolean[] = new Array(sequence.length).fill(false)
  for (let index = sequence.length - 1; index >= 0; index -= 1) {
    stayLeftFrom[index] = stayLeftAfter
    if (sequence[index].kind === 'stay-left') stayLeftAfter = true
  }
  result.stayLeft = stayLeftAfter
  // 글자 없는 `<hp:t/>`·`<hp:t></hp:t>`만 든 문단도 빈 문단이다(한/글이 이런 문단을 자주 저장한다).
  result.empty = sequence.every((entry) => entry.kind === 'text' && access.children(entry.node).length === 0)
  sequence.forEach((entry, index) => {
    if (entry.kind !== 'text') return
    const inField = depthBefore[index] !== 0 || minimumAfter[index] < depthBefore[index]
    const block = inField ? FIELD_BLOCK : stayLeftFrom[index] ? STAY_LEFT_BLOCK : undefined
    result.texts.push(block ? { node: entry.node, block } : { node: entry.node })
  })
  if (sequence[0]?.kind === 'text') result.leadingText = sequence[0].node
  if (sequence.length && sequence[sequence.length - 1].kind === 'text') result.trailingText = sequence[sequence.length - 1].node
  return result
}

/**
 * 경계 병합(맨 앞 Backspace·맨 끝 Delete)에서 문단 하나의 모양(2단계, 2026-12-14). 편집 코어(source tree)와 capability(viewer 문단)가
 * 각자 채워 {@link paragraphMergeDecision}에 넘긴다.
 */
export interface ParagraphMergeSide {
  /** 구조 규칙이나 개체 문단 규칙을 통과했다. 아니면 `violation`이 이유다. */
  ok: boolean
  violation?: ParagraphStructureViolation
  /** run 안에 아무것도 없는 빈 문단(쪽·단 나누기 없음). 병합 대신 이 문단을 통째로 지운다. */
  removable: boolean
  /** 구역·쪽 정의를 품었다(앞 문단과 합칠 수 없다). */
  stayLeft: boolean
  /** 표를 품었다. */
  table: boolean
  /** 문단 첫 run 항목이 `hp:t`다. */
  startText: boolean
  /** 문단 마지막 run 항목이 `hp:t`다. */
  endText: boolean
  /** 문단 맨 앞 caret(글자·빈 문단·표/개체 앞 합성 caret)이 있다. */
  startCaret: boolean
  /** 문단 맨 끝 caret(글자·빈 문단·표/개체 뒤 합성 caret)이 있다. */
  endCaret: boolean
  /** 편집 command가 이 문단을 가리킬 anchor가 있다. */
  locator: boolean
}

/**
 * 경계 병합 결과 종류.
 * - `remove-first`·`remove-second`: 빈 문단 하나를 지우고 다른 문단은 byte 그대로 둔다(한/글처럼 이웃 문단 모양을 바꾸지 않는다).
 * - `join`: 뒤 문단 run을 원문 그대로 앞 문단 끝에 옮긴다(앞 문단의 여는 tag·문단 모양을 쓴다). 개체는 쪼개거나 고치지 않는다.
 */
export type ParagraphMergeDecision =
  | { kind: 'remove-first' | 'remove-second' | 'join' }
  | { kind: 'blocked'; block: ParagraphStructureViolation }

const objectBlock = (message: string): { kind: 'blocked'; block: ParagraphStructureViolation } =>
  ({ kind: 'blocked', block: { block: 'PARAGRAPH_HAS_OBJECT', message } })

/**
 * 이웃한 두 문단(`first` 앞·`second` 뒤)의 경계 병합 결정. `direction`은 caret이 있는 쪽이다(`previous`: 뒤 문단 맨 앞 Backspace,
 * `next`: 앞 문단 맨 끝 Delete). 편집 코어와 capability가 같은 함수를 쓴다.
 *
 * 1. caret이 있는 문단이 빈 문단이면 그 문단을 지운다. caret은 이웃 문단 끝(Backspace)·맨 앞(Delete)으로 가므로 그 caret이 있어야 한다.
 * 2. 이웃 문단이 빈 문단이면 그 문단을 지운다(caret은 그대로).
 * 3. 아니면 합친다. 두 문단 모두 규칙을 통과하고, 뒤 문단에 구역·쪽 정의가 없고, 표가 양쪽에 다 있지 않고(한 문단에 표 둘을 만들지
 *    않는다), 경계 한쪽은 글자여야 한다(개체끼리 맞닿으면 합친 뒤 caret을 둘 자리가 없다).
 * 어느 경우든 앞 문단을 가리킬 anchor가 있어야 한다(command가 앞 문단부터 두 문단을 바꾼다).
 */
export function paragraphMergeDecision(
  first: ParagraphMergeSide,
  second: ParagraphMergeSide,
  direction: 'previous' | 'next'
): ParagraphMergeDecision {
  // caret이 있는 문단부터 규칙을 통과해야 한다(빈 문단은 통과한다).
  const caretSide = direction === 'previous' ? second : first
  if (!caretSide.ok) return { kind: 'blocked', block: caretSide.violation ?? SPLIT_OBJECT_BLOCK }
  // command는 앞 문단부터 두 문단을 바꾸므로 앞 문단을 가리킬 anchor가 있어야 한다.
  if (!first.locator) return objectBlock('앞 문단을 가리킬 자리가 없어 합칠 수 없습니다.')
  if (direction === 'previous' ? second.removable : first.removable) {
    if (direction === 'previous' ? !first.endCaret : !second.startCaret) {
      return objectBlock(direction === 'previous'
        ? '앞 문단 끝에 caret을 둘 자리가 없어 빈 문단을 지울 수 없습니다.'
        : '뒤 문단 앞에 caret을 둘 자리가 없어 빈 문단을 지울 수 없습니다.')
    }
    return { kind: direction === 'previous' ? 'remove-second' : 'remove-first' }
  }
  if (direction === 'previous' ? first.removable : second.removable) {
    return { kind: direction === 'previous' ? 'remove-first' : 'remove-second' }
  }
  if (!first.ok) return { kind: 'blocked', block: first.violation ?? SPLIT_OBJECT_BLOCK }
  if (!second.ok) return { kind: 'blocked', block: second.violation ?? SPLIT_OBJECT_BLOCK }
  if (second.stayLeft) return objectBlock('구역·쪽 설정이 든 문단은 앞 문단과 합칠 수 없습니다.')
  if (first.table && second.table) return objectBlock('표가 든 두 문단은 아직 합치지 않습니다.')
  if (!first.endText && !second.startText) return objectBlock('개체끼리 맞닿는 두 문단은 아직 합치지 않습니다.')
  return { kind: 'join' }
}

/** 빈 문단(쪽·단 나누기가 걸린 것)을 지우지 않는 이유. */
const BREAK_EMPTY_BLOCK: ParagraphStructureViolation = {
  block: 'PARAGRAPH_HAS_OBJECT',
  message: '쪽·단 나누기가 걸린 빈 문단은 아직 지우거나 합치지 않습니다.'
}

/** 개체 문단 규칙 분석에서 경계 병합 모양의 구조 부분(caret·locator 유무는 호출하는 쪽이 채운다). */
export function paragraphMergeShape<N>(
  analysis: ParagraphSplitAnalysis<N>
): Pick<ParagraphMergeSide, 'ok' | 'violation' | 'removable' | 'stayLeft' | 'table' | 'startText' | 'endText'> {
  if (analysis.violation) {
    return { ok: false, violation: analysis.violation, removable: false, stayLeft: false, table: false, startText: false, endText: false }
  }
  if (analysis.empty && analysis.breaks) {
    return { ok: false, violation: BREAK_EMPTY_BLOCK, removable: false, stayLeft: false, table: false, startText: false, endText: false }
  }
  return {
    ok: true,
    removable: analysis.empty,
    stayLeft: analysis.stayLeft,
    table: analysis.table,
    startText: analysis.leadingText !== undefined,
    endText: analysis.trailingText !== undefined
  }
}

/** 글자만 든 subList(글상자 글·메모 본문)가 가질 수 있는 element. viewer decoder와 편집 코어가 같은 규칙을 쓴다. */
export const PLAIN_SUBLIST_ELEMENTS: ReadonlySet<string> = new Set([
  'hp:p', 'hp:run', 'hp:t', 'hp:lineBreak', 'hp:tab', 'hp:nbSpace', 'hp:fwSpace', 'hp:linesegarray', 'hp:lineseg'
])

/**
 * subList가 글자만 든 문단으로 되어 있는지(`PLAIN_SUBLIST_ELEMENTS`). `allowNotes`면(글상자 글) 글자만 든 각주·미주
 * (`hp:ctrl` 안 `hp:footNote`·`hp:endNote` 하나 이상, 그 `hp:subList`도 글자와 첫 문단 번호 control뿐)도 받는다. 표·그림·도형·
 * 수식·필드·그 밖의 제어가 하나라도 있으면 false다.
 */
export function isPlainSubList<N>(
  subList: N,
  access: Pick<ParagraphStructureAccess<N>, 'elementName' | 'children'> & { attribute?(node: N, name: string): string | undefined },
  allowNotes = false
): boolean {
  const plain = (node: N, inNote: boolean): boolean => elementChildren(node, access).every((item) => {
    const name = access.elementName(item)!
    if (PLAIN_SUBLIST_ELEMENTS.has(name)) return plain(item, inNote)
    if (name !== 'hp:ctrl') return false
    if (inNote) return isNoteNumberControl(item, access)
    if (!allowNotes) return false
    const notes = elementChildren(item, access)
    return notes.length > 0 && notes.every((note) => {
      const noteName = access.elementName(note)
      const parts = elementChildren(note, access)
      return (noteName === 'hp:footNote' || noteName === 'hp:endNote') &&
        parts.length === 1 && access.elementName(parts[0]) === 'hp:subList' && plain(parts[0], true)
    })
  })
  return plain(subList, false)
}
