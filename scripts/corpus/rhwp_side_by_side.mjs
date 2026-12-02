import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadTypeScriptModule } from './corpus_runtime.mjs'
import { installTextMeasure, loadRhwp } from './hwp_to_hwpx_spike.mjs'
import { compareHwpxBytes } from './lossless_diff.mjs'
import { hancomBatch } from './hancom_roundtrip.mjs'
import { readManifest, REAL_CORPUS_ROOT } from './real_corpus.mjs'

// rhwp와 Han-Flow 나란히 비교(장기 계획 4.3절 묶음 B). 같은 HWPX에서 시작해 같은 문단의 같은 자리에 같은 편집을 하고 저장한 뒤
// (1) 무손실 비교(N3: 바뀌지 않은 ZIP entry 비율, 바뀐 최상위 문단 수) (2) 한/글 열기·쪽 수·글자 수 변화(N2 앞부분)를 잰다.
// `.hwp`의 공통 시작점은 `--start hancom`(기본)이면 한/글이 HWPX로 다른 이름 저장한 파일, `--start rhwp`면 rhwp `exportHwpx()` 변환본이다.
// rhwp 변환본에서 시작하면 rhwp가 자기 직렬화 결과를 다시 쓰는 셈이라 S0이 늘 같게 나와 rhwp에 유리하다. 공정한 비교는 한/글 저장본이다.
//
// 대상 고르기: Han-Flow 편집 anchor(`hp:t` 하나) 가운데 공백 아닌 글자가 4개 이상이고 공백 아닌 글자 두 개가 이어진 자리가 있는 것을
// 고른다. 편집 자리는 그 첫 자리다(앞 공백은 건너뛴다). 문단 글(anchor를 이어 붙인 글)이 rhwp 같은 문단 글과 같아야 하고, rhwp 쪽
// 자리는 앞 anchor 글 길이를 더한 offset이다. 본문 문단을 먼저 보고, 없으면 표 셀 문단(rhwp는 *InCellByPath API)을 쓴다.
//
// 시나리오:
//   S0 편집 없이 저장 · S1 편집 자리에 "가나" 넣기 · S2 편집 자리 글자 지우기 · S3 편집 자리부터 두 글자 기울임 · S4 가운데 정렬
//   S5 편집 자리 두 글자 뒤 Enter · S6 표 셀 문단 편집 자리에 "가나" 넣기 · S7 본문에 2번 이상 나오는 두 글자를 같은 길이 다른 글로 모두 바꾸기
// 문서가 할 수 없는 시나리오(대상 없음, Enter 막힌 문단, 표 없음, 알맞은 검색어 없음)는 실패가 아니라 "해당 없음"으로 적는다.
// 보고서·console에는 익명 id·수치만 남긴다(문서 글은 남기지 않는다).
//
// 사용: node scripts/corpus/rhwp_side_by_side.mjs --out <dir> [--hancom] [--start hancom|rhwp] [--real [--kind <종류>] [--exclude-kind <종류>] | <a.hwp|a.hwpx> ...]

const SCENARIOS = [
  { id: 'S0', label: '편집 없이 저장', characterDelta: 0 },
  { id: 'S1', label: '편집 자리에 두 글자 넣기', characterDelta: 2 },
  { id: 'S2', label: '편집 자리 글자 지우기', characterDelta: -1 },
  { id: 'S3', label: '두 글자 기울임', characterDelta: 0 },
  { id: 'S4', label: '가운데 정렬', characterDelta: 0 },
  { id: 'S5', label: '두 글자 뒤 Enter', characterDelta: 0 },
  { id: 'S6', label: '표 셀 문단에 두 글자 넣기', characterDelta: 2 },
  { id: 'S7', label: '찾아 모두 바꾸기(같은 길이)', characterDelta: 0 }
]

let core
function loadCore() {
  core ??= {
    HwpxSourcePackage: loadTypeScriptModule('src/core/parser/source_package.ts').HwpxSourcePackage,
    decodeViewerDocument: loadTypeScriptModule('src/core/parser/viewer_decoder.ts').decodeViewerDocument,
    listEditingAnchorContexts: loadTypeScriptModule('src/core/editing/editing_capability.ts').listEditingAnchorContexts,
    applyReplaceTextCommand: loadTypeScriptModule('src/core/editing/text_patch.ts').applyReplaceTextCommand,
    ...loadTypeScriptModule('src/core/editing/style_patch.ts'),
    planSplitParagraph: loadTypeScriptModule('src/core/editing/paragraph_patch.ts').planSplitParagraph,
    applyEditTransaction: loadTypeScriptModule('src/core/editing/transaction.ts').applyEditTransaction
  }
  return core
}

const message = (error) => String(error instanceof Error ? error.message : error).slice(0, 160)
const isInk = (character) => character !== undefined && !/\s/u.test(character)
const SURROGATE = /[\uD800-\uDFFF]/

/**
 * 편집 자리: 공백 아닌 글자 두 개가 이어진 첫 offset. 공백 아닌 글자가 4개 미만이거나 surrogate(UTF-16 offset이 엇갈릴 수 있음)가
 * 있으면 undefined.
 */
export function pickEditOffset(text) {
  if (typeof text !== 'string' || text.length > 2000 || SURROGATE.test(text)) return undefined
  let ink = 0
  for (const character of text) if (isInk(character)) ink += 1
  if (ink < 4) return undefined
  for (let index = 0; index + 1 < text.length; index++) if (isInk(text[index]) && isInk(text[index + 1])) return index
  return undefined
}

/** 겹치지 않게 왼쪽부터 센 출현 offset. */
export function occurrenceOffsets(text, query) {
  const offsets = []
  if (!query) return offsets
  for (let index = text.indexOf(query); index >= 0; index = text.indexOf(query, index + query.length)) offsets.push(index)
  return offsets
}

/**
 * 찾아 바꾸기 검색어 후보: 본문 anchor 글의 공백 아닌 서로 다른 두 글자. 2번 이상 나오는 것을 출현 수 많은 순(20번 이하 우선)으로.
 * `texts`는 모든 anchor 글, `bodyTexts`는 본문 anchor 글이다. 본문 밖(표 셀·머리말 등)에도 나오는 검색어는 뺀다.
 */
export function replaceQueryCandidates(bodyTexts, texts, limit = 30) {
  const seen = new Set()
  for (const text of bodyTexts) {
    for (let index = 0; index + 1 < text.length; index++) {
      const query = text.slice(index, index + 2)
      if (isInk(query[0]) && isInk(query[1]) && query[0] !== query[1] && !SURROGATE.test(query)) seen.add(query)
    }
  }
  const candidates = []
  for (const query of seen) {
    const body = bodyTexts.reduce((sum, text) => sum + occurrenceOffsets(text, query).length, 0)
    const all = texts.reduce((sum, text) => sum + occurrenceOffsets(text, query).length, 0)
    if (body >= 2 && body === all) candidates.push({ query, count: body })
  }
  const rank = (candidate) => (candidate.count <= 20 ? 0 : 1)
  candidates.sort((a, b) => rank(a) - rank(b) || b.count - a.count || (a.query < b.query ? -1 : a.query > b.query ? 1 : 0))
  return candidates.slice(0, limit)
}

/** 검색어와 겹치는 글자가 없는 같은 길이(2) 바꿀 글. */
export function replacementFor(query) {
  return ['가나', '다라', '마바'].find((candidate) => ![...candidate].some((character) => query.includes(character)))
}

/** 문단별 anchor 목록(문서 순서). 빈 문단·표 앞뒤 합성 anchor는 뺀다. */
function paragraphGroups(contexts) {
  const groups = new Map()
  for (const context of contexts) {
    if (context.emptyParagraph || context.tableCaret) continue
    const key = `${context.sectionPath}|${context.paragraphId}`
    const group = groups.get(key) ?? { structure: context.structure, paragraphId: context.paragraphId, contexts: [] }
    group.contexts.push(context)
    groups.set(key, group)
  }
  return [...groups.values()]
}

const rhwpJson = (value) => {
  try {
    return JSON.parse(value)
  } catch {
    return undefined
  }
}

/** rhwp 문단 글 안에서 Han-Flow anchor 자리를 찾는다. 문단 글 전체가 같아야 한다. */
function locateInParagraph(rhwpText, group, index, at) {
  const joined = group.contexts.map((context) => context.text).join('')
  if (rhwpText !== joined || SURROGATE.test(rhwpText)) return undefined
  const prefix = group.contexts.slice(0, index).reduce((sum, context) => sum + context.text.length, 0)
  return prefix + at
}

/** 본문 문단 `sN:pM` → rhwp (section, paragraph). */
function locateBody(rhwpDocument, group, index, at) {
  const match = /^s(\d+):p(\d+)$/u.exec(group.paragraphId)
  if (!match) return undefined
  const section = Number(match[1])
  const paragraph = Number(match[2])
  try {
    if (section >= rhwpDocument.getSectionCount() || paragraph >= rhwpDocument.getParagraphCount(section)) return undefined
    const length = rhwpDocument.getParagraphLength(section, paragraph)
    const offset = locateInParagraph(rhwpDocument.getTextRange(section, paragraph, 0, length), group, index, at)
    return offset === undefined ? undefined : { kind: 'body', section, paragraph, offset }
  } catch {
    return undefined
  }
}

/** 한 겹 표 셀 문단 `sN:pM:tblK:rRcC:pQ` → rhwp 셀 경로. 그 본문 문단의 표들 가운데 같은 칸 문단 번호·같은 글인 칸이 하나여야 한다. */
function locateCell(rhwpDocument, group, index, at) {
  const match = /^s(\d+):p(\d+):tbl\d+:r\d+c\d+:p(\d+)$/u.exec(group.paragraphId)
  if (!match) return undefined
  const [section, paragraph, cellParaIndex] = match.slice(1).map(Number)
  const found = []
  try {
    if (section >= rhwpDocument.getSectionCount() || paragraph >= rhwpDocument.getParagraphCount(section)) return undefined
    const controls = rhwpJson(rhwpDocument.getControlTextPositions(section, paragraph)) ?? []
    for (let controlIndex = 0; controlIndex < controls.length; controlIndex++) {
      let dimensions
      try {
        dimensions = rhwpJson(rhwpDocument.getTableDimensions(section, paragraph, controlIndex))
      } catch {
        continue
      }
      for (let cellIndex = 0; cellIndex < (dimensions?.cellCount ?? 0); cellIndex++) {
        if (rhwpDocument.getCellParagraphCount(section, paragraph, controlIndex, cellIndex) <= cellParaIndex) continue
        const length = rhwpDocument.getCellParagraphLength(section, paragraph, controlIndex, cellIndex, cellParaIndex)
        const text = rhwpDocument.getTextInCell(section, paragraph, controlIndex, cellIndex, cellParaIndex, 0, length)
        const offset = locateInParagraph(text, group, index, at)
        if (offset !== undefined) found.push({ controlIndex, cellIndex, offset })
      }
    }
  } catch {
    return undefined
  }
  if (found.length !== 1) return undefined
  const [{ controlIndex, cellIndex, offset }] = found
  return { kind: 'cell', section, paragraph, path: JSON.stringify([{ controlIndex, cellIndex, cellParaIndex }]), offset }
}

/** 문단 무리에서 rhwp가 같은 자리를 찾을 수 있는 첫 anchor. `wantSplit`이면 Enter가 열린 anchor만. */
function firstLocatable(rhwpDocument, groups, structure, wantSplit) {
  for (const group of groups) {
    if (group.structure !== structure) continue
    for (const [index, context] of group.contexts.entries()) {
      if (structure === 'TOP_LEVEL_TEXT' && context.tableParagraph) continue
      const at = pickEditOffset(context.text)
      if (at === undefined) continue
      const splitOk = !context.structureGate?.split && (structure !== 'TABLE_CELL_TEXT' || context.cellStructureEditable !== false)
      if (wantSplit && !splitOk) continue
      const rhwp = structure === 'TOP_LEVEL_TEXT' ? locateBody(rhwpDocument, group, index, at) : locateCell(rhwpDocument, group, index, at)
      if (rhwp) return { context, at, rhwp, splitOk }
    }
  }
  return undefined
}

/** 찾아 바꾸기 계획: Han-Flow anchor 안 출현 수, 문단 글 출현 수, rhwp 검색 수(셀 포함·제외)가 모두 같은 검색어. */
function planReplace(rhwpDocument, contexts, groups) {
  const real = contexts.filter((context) => !context.emptyParagraph && !context.tableCaret && context.text)
  const body = real.filter((context) => context.structure === 'TOP_LEVEL_TEXT')
  for (const { query, count } of replaceQueryCandidates(body.map((context) => context.text), real.map((context) => context.text))) {
    const replacement = replacementFor(query)
    if (!replacement) continue
    // anchor 경계에 걸친 출현이 있으면 Han-Flow anchor 단위 치환과 rhwp 문단 단위 치환이 어긋난다.
    const joinedCount = groups.reduce((sum, group) => sum + occurrenceOffsets(group.contexts.map((context) => context.text).join(''), query).length, 0)
    if (joinedCount !== count) continue
    let rhwpCount
    let rhwpBodyCount
    try {
      rhwpCount = rhwpJson(rhwpDocument.searchAllText(query, true, true))?.length
      rhwpBodyCount = rhwpJson(rhwpDocument.searchAllText(query, true, false))?.length
    } catch {
      continue
    }
    if (rhwpCount !== count || rhwpBodyCount !== count) continue
    const edits = body
      .map((context) => ({ context, offsets: occurrenceOffsets(context.text, query) }))
      .filter((edit) => edit.offsets.length)
    return { query, replacement, count, edits }
  }
  return undefined
}

/** Han-Flow·rhwp 양쪽 대상. 시작 HWPX 하나에서 본문(없으면 표 셀) 대상, 표 셀 대상, 찾아 바꾸기 계획을 고른다. */
async function planTargets(path, rhwpDocument) {
  const { HwpxSourcePackage, decodeViewerDocument, listEditingAnchorContexts } = loadCore()
  const sourcePackage = await HwpxSourcePackage.open(path)
  const document = await decodeViewerDocument(sourcePackage)
  const contexts = listEditingAnchorContexts(document)
  const groups = paragraphGroups(contexts)
  const main =
    firstLocatable(rhwpDocument, groups, 'TOP_LEVEL_TEXT', true) ??
    firstLocatable(rhwpDocument, groups, 'TOP_LEVEL_TEXT', false) ??
    firstLocatable(rhwpDocument, groups, 'TABLE_CELL_TEXT', true) ??
    firstLocatable(rhwpDocument, groups, 'TABLE_CELL_TEXT', false)
  const cell = main?.rhwp.kind === 'cell' ? main : firstLocatable(rhwpDocument, groups, 'TABLE_CELL_TEXT', false)
  const replace = planReplace(rhwpDocument, contexts, groups)
  return { sourcePackage, main, cell, replace }
}

/** 시나리오가 이 문서에 해당하지 않으면 그 까닭. */
function notApplicable(plan, scenario) {
  if (scenario.id === 'S0') return undefined
  if (scenario.id === 'S6') return plan.cell ? undefined : 'rhwp와 맞출 수 있는 표 셀 문단 없음'
  if (scenario.id === 'S7') return plan.replace ? undefined : '양쪽 출현 수가 같은 검색어 없음'
  if (!plan.main) return 'rhwp와 맞출 수 있는 대상 문단 없음'
  if (scenario.id === 'S5' && !plan.main.splitOk) return '대상 문단 Enter 막힘'
  return undefined
}

function rhwpOk(result) {
  try {
    const parsed = JSON.parse(result)
    return parsed.ok !== false
  } catch {
    return true
  }
}

/** rhwp 위치(본문 문단 또는 셀 경로)에 맞는 API를 부른다. */
function rhwpEdit(document, location) {
  const { section, paragraph, path } = location
  const cell = location.kind === 'cell'
  return {
    insert: (offset, text) => cell ? document.insertTextInCellByPath(section, paragraph, path, offset, text) : document.insertText(section, paragraph, offset, text),
    remove: (offset, count) => cell ? document.deleteTextInCellByPath(section, paragraph, path, offset, count) : document.deleteText(section, paragraph, offset, count),
    charFormat: (from, to, props) => cell
      ? document.applyCharFormatInCellByPath(section, paragraph, path, from, to, JSON.stringify(props))
      : document.applyCharFormat(section, paragraph, from, to, JSON.stringify(props)),
    paraFormat: (props) => cell
      ? document.applyParaFormatInCellByPath(section, paragraph, path, JSON.stringify(props))
      : document.applyParaFormat(section, paragraph, JSON.stringify(props)),
    split: (offset) => cell ? document.splitParagraphInCellByPath(section, paragraph, path, offset) : document.splitParagraph(section, paragraph, offset)
  }
}

function runRhwp(rhwp, startBytes, scenario, plan) {
  const document = new rhwp.HwpDocument(startBytes)
  try {
    const started = performance.now()
    const main = plan.main && rhwpEdit(document, plan.main.rhwp)
    const at = plan.main?.rhwp.offset
    const calls = {
      S0: () => 'null',
      S1: () => main.insert(at, '가나'),
      S2: () => main.remove(at, 1),
      S3: () => main.charFormat(at, at + 2, { italic: true }),
      S4: () => main.paraFormat({ alignment: 'center' }),
      S5: () => main.split(at + 2),
      S6: () => rhwpEdit(document, plan.cell.rhwp).insert(plan.cell.rhwp.offset, '가나'),
      S7: () => document.replaceAll(plan.replace.query, plan.replace.replacement, true)
    }
    const result = calls[scenario.id]()
    if (!rhwpOk(result)) return { applied: false, error: `rhwp 거부: ${String(result).slice(0, 120)}` }
    const replaced = scenario.id === 'S7' ? rhwpJson(result)?.count : undefined
    const bytes = Buffer.from(document.exportHwpx())
    return { applied: true, ms: Math.round(performance.now() - started), bytes, ...(typeof replaced === 'number' ? { replaced } : {}) }
  } catch (error) {
    return { applied: false, error: message(error) }
  } finally {
    document.free?.()
  }
}

async function runHanFlow(plan, scenario, outPath) {
  const { applyReplaceTextCommand, applyCharacterStyleCommand, applyParagraphStyleCommand, planSplitParagraph, applyEditTransaction } = loadCore()
  const { saveHwpxAs } = loadTypeScriptModule('src/core/editing/save_as.ts')
  const source = plan.sourcePackage
  const { sectionPath, textNodeId } = plan.main?.context ?? {}
  const at = plan.main?.at
  const caret = (offset) => ({ sectionPath, anchorTextNodeId: textNodeId, anchorOffset: offset, focusTextNodeId: textNodeId, focusOffset: offset })
  const replaceText = (target, context, from, to, insert) =>
    applyReplaceTextCommand(target, { type: 'replace-text', revision: target.revision, sectionPath: context.sectionPath, textNodeId: context.textNodeId, from, to, insert }).package
  try {
    const started = performance.now()
    let replaced
    const apply = {
      S0: () => source,
      S1: () => replaceText(source, plan.main.context, at, at, '가나'),
      S2: () => replaceText(source, plan.main.context, at, at + 1, ''),
      S3: () => applyCharacterStyleCommand(source, { type: 'apply-character-style', sectionPath, textNodeId, from: at, to: at + 2, italic: true }).package,
      S4: () => applyParagraphStyleCommand(source, { type: 'apply-paragraph-style', sectionPath, textNodeId, align: 'CENTER' }).package,
      S5: () => {
        const split = planSplitParagraph(source, caret(at + 2))
        return applyEditTransaction(source, {
          id: 'bench-split', baseRevision: source.revision, commands: [split.command], selectionBefore: caret(at + 2),
          selectionAfter: split.selectionAfter, inputType: 'insertParagraph', timestamp: 1
        }).package
      },
      S6: () => replaceText(source, plan.cell.context, plan.cell.at, plan.cell.at, '가나'),
      // 앱에 찾아 바꾸기 core API가 없어 anchor마다 replace-text를 잇달아 건다(같은 길이라 뒤 offset이 밀리지 않는다).
      S7: () => {
        let current = source
        replaced = 0
        for (const { context, offsets } of plan.replace.edits) {
          for (const offset of offsets) {
            current = replaceText(current, context, offset, offset + plan.replace.query.length, plan.replace.replacement)
            replaced += 1
          }
        }
        return current
      }
    }
    const edited = apply[scenario.id]()
    await saveHwpxAs(edited, outPath, { overwrite: true })
    return { applied: true, ms: Math.round(performance.now() - started), bytes: await readFile(outPath), ...(replaced !== undefined ? { replaced } : {}) }
  } catch (error) {
    return { applied: false, error: message(error) }
  }
}

function losslessSummary(startBytes, bytes) {
  try {
    const diff = compareHwpxBytes(startBytes, bytes)
    const sections = diff.changedEntries.filter((entry) => entry.paragraphs)
    return {
      entries: diff.entries,
      unchangedEntryPercent: diff.unchangedEntryPercent,
      changedEntries: diff.changedEntries.map((entry) => entry.path),
      addedEntries: diff.addedEntries.length,
      removedEntries: diff.removedEntries.length,
      paragraphsRemoved: sections.reduce((sum, entry) => sum + entry.paragraphs.removed, 0),
      paragraphsAdded: sections.reduce((sum, entry) => sum + entry.paragraphs.added, 0),
      paragraphsTotal: sections.reduce((sum, entry) => sum + entry.paragraphs.before, 0)
    }
  } catch (error) {
    return { error: message(error) }
  }
}

/** 보고서용 대상 요약(수치만). */
function describePlan(plan) {
  const where = (target) => target && { kind: target.rhwp.kind, textLength: target.context.text.length, offset: target.at }
  return {
    main: where(plan.main) ?? null,
    ...(plan.main ? { splitApplicable: plan.main.splitOk } : {}),
    cell: where(plan.cell) ?? null,
    replace: plan.replace ? { queryLength: plan.replace.query.length, occurrences: plan.replace.count, anchors: plan.replace.edits.length } : null
  }
}

async function measureDocument(rhwp, id, path, outDirectory, { start, hancomStarts }) {
  const directory = join(outDirectory, id)
  await mkdir(directory, { recursive: true })
  let startBytes = await readFile(path)
  if (extname(path).toLowerCase() === '.hwp' && start === 'hancom') {
    const savePath = join(directory, 'start.hancom.hwpx')
    if (!hancomStarts.get(path)?.saved) return { id, error: `한/글 HWPX 저장 실패: ${hancomStarts.get(path)?.error ?? ''}` }
    startBytes = await readFile(savePath)
  } else if (extname(path).toLowerCase() === '.hwp') {
    const document = new rhwp.HwpDocument(new Uint8Array(startBytes))
    try {
      startBytes = Buffer.from(document.exportHwpx())
    } finally {
      document.free?.()
    }
  }
  const startPath = join(directory, 'start.hwpx')
  await writeFile(startPath, startBytes)
  const rhwpStart = new rhwp.HwpDocument(new Uint8Array(startBytes))
  let plan
  try {
    plan = await planTargets(startPath, rhwpStart)
  } finally {
    rhwpStart.free?.()
  }
  const scenarios = []
  for (const scenario of SCENARIOS) {
    const reason = notApplicable(plan, scenario)
    if (reason) {
      scenarios.push({ scenario: scenario.id, applicable: false, reason })
      continue
    }
    const row = { scenario: scenario.id, applicable: true }
    for (const engine of ['rhwp', 'hanflow']) {
      const outPath = join(directory, `${scenario.id}.${engine}.hwpx`)
      const result = engine === 'rhwp'
        ? runRhwp(rhwp, new Uint8Array(startBytes), scenario, plan)
        : await runHanFlow(plan, scenario, outPath)
      const entry = {
        applied: result.applied,
        ...(result.error ? { error: result.error } : {}),
        ...(result.ms !== undefined ? { ms: result.ms } : {}),
        ...(result.replaced !== undefined ? { replaced: result.replaced } : {})
      }
      if (result.applied) {
        if (engine === 'rhwp') await writeFile(outPath, result.bytes)
        entry.lossless = losslessSummary(startBytes, result.bytes)
        entry.outPath = outPath
      }
      row[engine] = entry
    }
    scenarios.push(row)
  }
  return { id, startPath, target: describePlan(plan), scenarios }
}

/** 시작 파일과 모든 저장본을 한/글 process 하나로 열어 쪽 수·글자 수 변화를 적는다. */
async function checkWithHancom(documents) {
  const jobs = []
  for (const document of documents) {
    if (!document.scenarios) continue
    jobs.push({ input: document.startPath, owner: document, kind: 'start' })
    for (const row of document.scenarios) {
      for (const engine of ['rhwp', 'hanflow']) if (row[engine]?.outPath) jobs.push({ input: row[engine].outPath, owner: row[engine], row })
    }
  }
  const results = await hancomBatch(jobs.map((job) => ({ input: job.input })))
  const baselines = new Map()
  jobs.forEach((job, index) => { if (job.kind === 'start') baselines.set(job.owner, results[index]) })
  jobs.forEach((job, index) => {
    if (job.kind === 'start') return
    const document = documents.find((candidate) => candidate.scenarios?.includes(job.row))
    const baseline = baselines.get(document)
    const opened = results[index]
    const scenario = SCENARIOS.find((candidate) => candidate.id === job.row.scenario)
    if (!baseline?.opened) return
    job.owner.hancom = {
      opened: opened.opened,
      pagesSame: opened.pages === baseline.pages,
      characterDelta: opened.nonWhitespaceCharacters - baseline.nonWhitespaceCharacters,
      expectedDelta: scenario.characterDelta,
      // 편집 없이 저장(S0)이면 한/글이 읽은 글(공백 제외)이 시작 파일과 같아야 한다(본문 대신 SHA-256만 비교).
      ...(scenario.id === 'S0' ? { textSameAsStart: Boolean(opened.textSha256) && opened.textSha256 === baseline.textSha256 } : {}),
      ...(opened.error ? { error: opened.error } : {})
    }
    job.owner.hancom.pass = job.owner.hancom.opened && job.owner.hancom.pagesSame && job.owner.hancom.characterDelta === scenario.characterDelta
  })
  for (const document of documents) {
    const baseline = baselines.get(document)
    if (baseline) document.hancomBaseline = { opened: baseline.opened, pages: baseline.pages }
  }
}

export function summarize(documents) {
  const summary = {}
  for (const scenario of SCENARIOS) {
    const allRows = documents.flatMap((document) => document.scenarios ?? []).filter((row) => row.scenario === scenario.id)
    const applicableRows = allRows.filter((row) => row.applicable !== false)
    for (const engine of ['rhwp', 'hanflow']) {
      const rows = applicableRows.map((row) => row[engine]).filter(Boolean)
      const applied = rows.filter((row) => row.applied)
      const unchanged = applied.map((row) => row.lossless?.unchangedEntryPercent).filter((value) => value !== undefined).sort((a, b) => a - b)
      const key = `${scenario.id} ${engine}`
      summary[key] = {
        documents: allRows.length,
        applicable: applicableRows.length,
        notApplicable: allRows.length - applicableRows.length,
        applied: applied.length,
        unchangedEntryPercentMedian: unchanged.length ? unchanged[Math.floor(unchanged.length / 2)] : null,
        paragraphsRemoved: applied.reduce((sum, row) => sum + (row.lossless?.paragraphsRemoved ?? 0), 0),
        paragraphsTotal: applied.reduce((sum, row) => sum + (row.lossless?.paragraphsTotal ?? 0), 0),
        hancomPass: applied.filter((row) => row.hancom?.pass).length,
        hancomChecked: applied.filter((row) => row.hancom).length
      }
    }
  }
  return summary
}

async function main() {
  const argv = process.argv.slice(2)
  let out
  let hancom = false
  let real = false
  let start = 'hancom'
  const onlyKinds = []
  const excludeKinds = []
  const files = []
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--out') out = argv[++index]
    else if (argv[index] === '--hancom') hancom = true
    else if (argv[index] === '--real') real = true
    else if (argv[index] === '--start') start = argv[++index]
    else if (argv[index] === '--kind') onlyKinds.push(argv[++index])
    else if (argv[index] === '--exclude-kind') excludeKinds.push(argv[++index])
    else files.push(argv[index])
  }
  if (!out) throw new Error('사용: rhwp_side_by_side.mjs --out <dir> [--hancom] [--real | files...]')
  const inputs = real
    ? (await readManifest()).documents
      // 종류로 고른다(예: 실제 문서만 `--exclude-kind rhwp샘플`, 샘플만 `--kind rhwp샘플`).
      .filter((document) => (!onlyKinds.length || document.kinds.some((kind) => onlyKinds.includes(kind))) && !document.kinds.some((kind) => excludeKinds.includes(kind)))
      .map((document) => ({ id: document.id, path: join(REAL_CORPUS_ROOT, document.file) }))
    : files.map((file, index) => ({ id: `F${String(index + 1).padStart(2, '0')}`, path: resolve(file) }))
  installTextMeasure()
  const { rhwp, version } = await loadRhwp()
  await mkdir(resolve(out), { recursive: true })
  // .hwp를 한/글 저장본에서 시작하면 그 저장을 먼저 한 번에 한다(한/글 process 하나).
  const hancomStarts = new Map()
  if (start === 'hancom') {
    const hwpInputs = inputs.filter((input) => extname(input.path).toLowerCase() === '.hwp')
    for (const input of hwpInputs) await mkdir(join(resolve(out), input.id), { recursive: true })
    const saved = await hancomBatch(hwpInputs.map((input) => ({ input: input.path, save: join(resolve(out), input.id, 'start.hancom.hwpx') })))
    hwpInputs.forEach((input, index) => hancomStarts.set(input.path, saved[index]))
    console.log(`한/글 HWPX 시작점 ${saved.filter((result) => result?.saved).length}/${hwpInputs.length}`)
  }
  const documents = []
  for (const input of inputs) {
    let result
    try {
      result = await measureDocument(rhwp, input.id, input.path, resolve(out), { start, hancomStarts })
    } catch (error) {
      result = { id: input.id, error: message(error) }
    }
    documents.push(result)
    const applicable = result.scenarios?.filter((row) => row.applicable).map((row) => row.scenario).join(',')
    console.log(`${input.id} ${result.error ?? `ok · 해당 ${applicable}`}`)
  }
  if (hancom) await checkWithHancom(documents)
  const report = { schemaVersion: 2, measuredAt: new Date().toISOString(), rhwpVersion: version, hancom, start, scenarios: SCENARIOS, summary: summarize(documents), documents }
  await writeFile(resolve(out, 'rhwp_side_by_side.json'), `${JSON.stringify(report, null, 2)}\n`)
  for (const [key, value] of Object.entries(report.summary)) {
    console.log(`${key.padEnd(10)} 해당 ${value.applicable}/${value.documents} · 적용 ${value.applied}/${value.applicable} · 그대로인 entry 중앙값 ${value.unchangedEntryPercentMedian}% · ` +
      `바뀐 문단 ${value.paragraphsRemoved}/${value.paragraphsTotal}` + (hancom ? ` · 한/글 통과 ${value.hancomPass}/${value.hancomChecked}` : ''))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
