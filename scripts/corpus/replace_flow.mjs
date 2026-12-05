import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { loadTypeScriptModule } from './corpus_runtime.mjs'
import { installTextMeasure, loadRhwp, measureConversion } from './hwp_to_hwpx_spike.mjs'
import { compareHwpxBytes } from './lossless_diff.mjs'

// 1단계 찾아 바꾸기 완료 기준(`real_corpus.mjs replace`): 실제 문서마다 가장 흔한 두 글자 한글 낱말을 편집 코어로 모두 바꾸고
// (transaction 하나) 저장한 뒤 다시 연다. 확인하는 것:
// - 찾은 수 = 바꾼 수 + 건너뛴 수
// - 저장본 무손실 비교(N3): entry 더하거나 빠짐 없음, 바뀐 entry는 바꾼 곳이 든 section뿐, 바뀐 최상위 문단 수가 바꾼 곳이 든
//   최상위 문단 수와 같다(그 밖의 문단은 bytes 그대로)
// - 실행 취소 한 번이면 모든 entry가 원래 bytes
// `.hwp`는 rhwp로 변환한 HWPX(`hwp_flow.mjs`와 같은 변환)를, `.hwpx`는 원본을 쓴다.
// 보고서·console에는 익명 id와 수치·사유 code만 남긴다(찾은 낱말·문서 글은 남기지 않는다).

const message = (error) => String(error instanceof Error ? error.message : error).slice(0, 160)
const REPLACEMENTS = ['치환', '대체']

let core
function loadCore() {
  core ??= {
    HwpxSourcePackage: loadTypeScriptModule('src/core/parser/source_package.ts').HwpxSourcePackage,
    decodeViewerDocument: loadTypeScriptModule('src/core/parser/viewer_decoder.ts').decodeViewerDocument,
    findReplace: loadTypeScriptModule('src/core/editing/find_replace.ts'),
    listHwpxTextAnchors: loadTypeScriptModule('src/core/editing/text_patch.ts').listHwpxTextAnchors,
    HwpxEditHistory: loadTypeScriptModule('src/core/editing/history.ts').HwpxEditHistory,
    saveHwpxAs: loadTypeScriptModule('src/core/editing/save_as.ts').saveHwpxAs
  }
  return core
}

/** 문서 `hp:t` 글에서 가장 흔한 두 글자 한글 낱말(앞뒤가 한글이 아닌 두 음절). 같으면 먼저 나온 것. */
export function mostFrequentHangulWord(texts) {
  const counts = new Map()
  for (const text of texts) {
    for (const [word] of text.matchAll(/[가-힣]+/gu)) {
      if (word.length !== 2) continue
      counts.set(word, (counts.get(word) ?? 0) + 1)
    }
  }
  let best
  for (const [word, count] of counts) if (!best || count > best.count) best = { word, count }
  return best
}

/** 무손실 비교 요약: 바뀐 entry가 바꾼 section뿐이고 바뀐 최상위 문단 수가 기대(바꾼 곳이 든 최상위 문단 수)와 같은지. */
export function replaceLossless(diff, expectedParagraphs) {
  const expectedSections = new Set(expectedParagraphs.keys())
  const sections = diff.changedEntries.filter((entry) => entry.paragraphs)
  const removed = sections.reduce((sum, entry) => sum + entry.paragraphs.removed, 0)
  const added = sections.reduce((sum, entry) => sum + entry.paragraphs.added, 0)
  const expected = [...expectedParagraphs.values()].reduce((sum, set) => sum + set.size, 0)
  const extraEntries = diff.changedEntries.filter((entry) => !expectedSections.has(entry.path)).length
  const paragraphErrors = diff.changedEntries.filter((entry) => entry.paragraphsError).length
  const summary = {
    unchangedEntryPercent: diff.unchangedEntryPercent,
    changedEntries: diff.changedEntries.length,
    addedEntries: diff.addedEntries.length,
    removedEntries: diff.removedEntries.length,
    extraEntries,
    expectedParagraphs: expected,
    paragraphsRemoved: removed,
    paragraphsAdded: added,
    ...(paragraphErrors ? { paragraphErrors } : {})
  }
  summary.ok = !summary.addedEntries && !summary.removedEntries && !extraEntries && !paragraphErrors &&
    removed === expected && added === expected
  return summary
}

async function hwpxSource(rhwp, version, document, sourcePath, outDirectory) {
  if (document.format === 'hwpx') return { path: sourcePath }
  const converted = await measureConversion(rhwp, version, sourcePath, document.id, outDirectory, { keepHwpx: true })
  const verdict = converted.report?.verdict ?? 'blocked'
  if (verdict !== 'ok') return { error: `CONVERT_${verdict}` }
  return { path: join(outDirectory, `${document.id}.hwpx`) }
}

/** 문서 하나: (변환 →) 열기 → 가장 흔한 낱말 모두 바꾸기 → 실행 취소 확인 → 다시 실행 → 저장 → 다시 열기 → 무손실 비교. */
export async function runReplaceDocument(rhwp, version, document, sourcePath, outDirectory) {
  const entry = { id: document.id, kinds: document.kinds, format: document.format, stage: 'source' }
  const source = await hwpxSource(rhwp, version, document, sourcePath, outDirectory).catch((caught) => ({ error: message(caught) }))
  if (source.error) {
    entry.error = source.error
    return entry
  }
  const { HwpxSourcePackage, decodeViewerDocument, findReplace, listHwpxTextAnchors, HwpxEditHistory, saveHwpxAs } = loadCore()
  const savedPath = join(outDirectory, `${document.id}.replace.hwpx`)
  let history
  let original
  try {
    entry.stage = 'replace'
    original = await HwpxSourcePackage.open(source.path)
    const texts = findReplace.listHwpxSectionPaths(original).flatMap((sectionPath) =>
      listHwpxTextAnchors(original, sectionPath).map((anchor) => anchor.text))
    const word = mostFrequentHangulWord(texts)
    if (!word) {
      entry.error = 'NO_WORD'
      return entry
    }
    const replacement = REPLACEMENTS.find((candidate) => candidate !== word.word)
    const started = performance.now()
    const ids = findReplace.editableTextNodeIds(await decodeViewerDocument(original))
    const plan = findReplace.planReplaceAll(original, ids, word.word, replacement)
    entry.replace = { wordOccurrences: word.count, ...plan.summary, planMs: Math.round(performance.now() - started) }
    entry.countsOk = plan.summary.found === plan.summary.replaced + plan.summary.skipped
    if (!plan.commands.length) {
      entry.stage = 'nothing-replaced'
      return entry
    }
    const replacedMatches = plan.commands.map((command) => ({ sectionPath: command.sectionPath, textNodeId: command.textNodeId }))
    const expectedParagraphs = findReplace.topLevelParagraphsOf(original, replacedMatches)
    history = new HwpxEditHistory(original)
    history.commitSynchronized({
      id: 'corpus-replace-all', baseRevision: original.revision, commands: plan.commands,
      selectionBefore: plan.selectionBefore, selectionAfter: plan.selectionAfter, inputType: 'replaceAll', timestamp: 1
    })
    entry.undoEntries = history.stats().undoEntries
    history.undo()
    entry.undoIdentical = original.listEntries().every((item) =>
      item.type !== 'file' || history.package.readEntry(item.path).equals(original.readEntry(item.path)))
    history.redo()

    entry.stage = 'save'
    await saveHwpxAs(history.package, savedPath, { overwrite: true })
    entry.stage = 'reopen'
    const reopened = await HwpxSourcePackage.open(savedPath)
    await decodeViewerDocument(reopened)
    const remaining = findReplace.findHwpxTextMatches(reopened, findReplace.editableTextNodeIds(await decodeViewerDocument(reopened)), word.word)
    entry.remainingReplaceable = remaining.filter((match) => !match.skip).length
    entry.stage = 'lossless'
    entry.lossless = replaceLossless(compareHwpxBytes(await readFile(source.path), await readFile(savedPath)), expectedParagraphs)
    entry.ok = entry.countsOk && entry.undoEntries === 1 && entry.undoIdentical && entry.lossless.ok
    entry.stage = entry.ok ? 'passed' : 'failed'
  } catch (caught) {
    entry.error = `${entry.stage}: ${message(caught)}`
  }
  return entry
}

export function replaceLine(entry) {
  const replace = entry.replace
  const lossless = entry.lossless
  return [
    entry.id,
    entry.format,
    replace ? `찾음 ${replace.found} = 바꿈 ${replace.replaced} + 건너뜀 ${replace.skipped} ${JSON.stringify(replace.reasons)}` : '-',
    `실행취소 ${entry.undoIdentical ?? '-'}`,
    lossless ? `무손실 ${lossless.ok} 문단 ${lossless.paragraphsRemoved}/${lossless.paragraphsAdded}(기대 ${lossless.expectedParagraphs}) 다른 entry ${lossless.extraEntries}` : '-',
    entry.error ? `오류 ${entry.error}` : `단계 ${entry.stage}`
  ].join(' · ')
}

export function summarizeReplace(entries) {
  const total = (key) => entries.reduce((sum, entry) => sum + (entry.replace?.[key] ?? 0), 0)
  const reasons = {}
  for (const entry of entries) for (const [reason, count] of Object.entries(entry.replace?.reasons ?? {})) reasons[reason] = (reasons[reason] ?? 0) + count
  const passed = entries.filter((entry) => entry.ok).length
  return {
    documents: entries.length,
    passed,
    countsOk: entries.filter((entry) => entry.countsOk).length,
    found: total('found'),
    replaced: total('replaced'),
    skipped: total('skipped'),
    reasons,
    line: `모두 바꾸기 → 저장 무손실 통과 ${passed}/${entries.length} · 찾음 ${total('found')} = 바꿈 ${total('replaced')} + 건너뜀 ${total('skipped')}`
  }
}

/** `real_corpus.mjs replace`: manifest 문서마다 찾아 바꾸기 흐름을 돌린다. */
export async function runReplaceFlow({ documents, root, out, rhwpCore }) {
  installTextMeasure()
  const needsRhwp = documents.some((document) => document.format === 'hwp')
  const { rhwp, version } = needsRhwp ? await loadRhwp(rhwpCore) : {}
  const outDirectory = resolve(out)
  await mkdir(outDirectory, { recursive: true })
  const entries = []
  for (const [index, document] of documents.entries()) {
    const started = performance.now()
    entries.push(await runReplaceDocument(rhwp, version, document, join(root, document.file), outDirectory))
    process.stderr.write(`${index + 1}/${documents.length} ${document.id} ${Math.round(performance.now() - started)}ms\n`)
  }
  for (const entry of entries) console.log(replaceLine(entry))
  return { schemaVersion: 1, measuredAt: new Date().toISOString(), rhwpVersion: version ?? null, summary: summarizeReplace(entries), documents: entries }
}
