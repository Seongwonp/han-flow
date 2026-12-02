import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { loadTypeScriptModule } from './corpus_runtime.mjs'
import { installTextMeasure, loadRhwp, measureConversion } from './hwp_to_hwpx_spike.mjs'
import { compareHwpxBytes } from './lossless_diff.mjs'
import { hancomBatch } from './hancom_roundtrip.mjs'

// 1단계 첫 완료 기준(변환 → 한 글자 편집 → 저장 → 한/글 열기)을 실제 문서 `.hwp`마다 잰다(`real_corpus.mjs flow`).
// 문서마다: rhwp 변환(spike와 같음) → W1 판정(기본 옵션: 쪽 수 변화는 막힘, 자리 표시 진단은 알림) → 통과하면 Han-Flow로 열어
// 첫 본문 글자 anchor 맨 앞에 "가" 넣기 → <out>/<id>.flow.hwpx로 다른 이름 저장 → Han-Flow로 다시 열기(진단 code별 개수가 변환본과
// 같아야 함) → 변환본 대비 무손실 비교(바뀐 최상위 문단 정확히 1개, entry 더하거나 빠짐 없음) → `--hancom`이면 한/글로 변환본과
// 저장본을 열어 쪽 수가 같고 공백 아닌 글자가 정확히 1 늘었는지.
// 보고서·console에는 익명 id와 수치·사유 code만 남긴다(문서 글·파일 이름은 남기지 않는다).

const message = (error) => String(error instanceof Error ? error.message : error).slice(0, 160)
const INSERT_TEXT = '가'

let core
function loadCore() {
  core ??= {
    HwpxSourcePackage: loadTypeScriptModule('src/core/parser/source_package.ts').HwpxSourcePackage,
    decodeViewerDocument: loadTypeScriptModule('src/core/parser/viewer_decoder.ts').decodeViewerDocument,
    listEditingAnchorContexts: loadTypeScriptModule('src/core/editing/editing_capability.ts').listEditingAnchorContexts,
    applyReplaceTextCommand: loadTypeScriptModule('src/core/editing/text_patch.ts').applyReplaceTextCommand,
    saveHwpxAs: loadTypeScriptModule('src/core/editing/save_as.ts').saveHwpxAs
  }
  return core
}

/**
 * 편집 대상: 글이 있는 첫 본문 anchor(빈 문단·표 앞뒤 합성 anchor·각주·미주 제외). 표가 든 본문 문단의 anchor는 뒤로 미루고,
 * 본문 anchor가 없으면 첫 표 셀 anchor. 맨 앞 offset 0에 넣으므로 surrogate 경계 문제는 없다.
 */
export function pickFlowTarget(contexts) {
  const usable = contexts.filter((context) =>
    !context.emptyParagraph && !context.tableCaret && !context.footnotePath && !context.endnotePath &&
    typeof context.text === 'string' && context.text.length > 0)
  return usable.find((context) => context.structure === 'TOP_LEVEL_TEXT' && !context.tableParagraph) ??
    usable.find((context) => context.structure === 'TOP_LEVEL_TEXT') ??
    usable.find((context) => context.structure === 'TABLE_CELL_TEXT')
}

const codeHistogram = (diagnostics) => {
  const codes = {}
  for (const diagnostic of diagnostics) codes[diagnostic.code] = (codes[diagnostic.code] ?? 0) + 1
  return codes
}

const sameHistogram = (left = {}, right = {}) => {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)])
  return [...keys].every((key) => (left[key] ?? 0) === (right[key] ?? 0))
}

/** 무손실 비교 요약: 바뀐 최상위 문단 수(사라진·새로 생긴 중 큰 쪽)와 entry 변화. */
export function flowLossless(diff) {
  const sections = diff.changedEntries.filter((entry) => entry.paragraphs)
  const removed = sections.reduce((sum, entry) => sum + entry.paragraphs.removed, 0)
  const added = sections.reduce((sum, entry) => sum + entry.paragraphs.added, 0)
  const paragraphErrors = diff.changedEntries.filter((entry) => entry.paragraphsError).length
  const summary = {
    entries: diff.entries,
    unchangedEntryPercent: diff.unchangedEntryPercent,
    changedEntries: diff.changedEntries.length,
    addedEntries: diff.addedEntries.length,
    removedEntries: diff.removedEntries.length,
    paragraphsRemoved: removed,
    paragraphsAdded: added,
    changedParagraphs: Math.max(removed, added),
    ...(paragraphErrors ? { paragraphErrors } : {})
  }
  summary.ok = summary.addedEntries === 0 && summary.removedEntries === 0 && removed === 1 && added === 1 && !paragraphErrors
  return summary
}

/** 문서 하나: 변환 → 판정 → 편집 → 저장 → 다시 열기 → 무손실 비교. 한/글 단계는 `checkFlowWithHancom`이 채운다. */
export async function runFlowDocument(rhwp, version, document, sourcePath, outDirectory) {
  const entry = { id: document.id, kinds: document.kinds, stage: 'convert' }
  const converted = await measureConversion(rhwp, version, sourcePath, document.id, outDirectory, { keepHwpx: true })
  const error = converted.loadError ?? converted.exportError
  entry.conversion = {
    pages: converted.measurement.pagesBefore,
    reloadPages: converted.measurement.pagesAfter,
    missingCharacters: converted.measurement.characters?.missing ?? null,
    verdict: converted.report?.verdict ?? 'blocked',
    blockers: converted.report?.blockers ?? [],
    notes: converted.report?.notes ?? [],
    ...(error ? { error } : {})
  }
  if (entry.conversion.verdict !== 'ok') return entry

  const convertedPath = join(outDirectory, `${document.id}.hwpx`)
  const savedPath = join(outDirectory, `${document.id}.flow.hwpx`)
  entry.convertedPath = convertedPath
  const { HwpxSourcePackage, decodeViewerDocument, listEditingAnchorContexts, applyReplaceTextCommand, saveHwpxAs } = loadCore()

  entry.stage = 'edit'
  let edited
  try {
    const sourcePackage = await HwpxSourcePackage.open(convertedPath)
    const viewer = await decodeViewerDocument(sourcePackage)
    const target = pickFlowTarget(listEditingAnchorContexts(viewer))
    if (!target) {
      entry.edit = { applied: false, error: 'NO_TARGET' }
      return entry
    }
    edited = applyReplaceTextCommand(sourcePackage, {
      type: 'replace-text', revision: sourcePackage.revision, sectionPath: target.sectionPath, textNodeId: target.textNodeId,
      from: 0, to: 0, insert: INSERT_TEXT
    }).package
    entry.edit = { applied: true, structure: target.structure, textLength: target.text.length }
  } catch (caught) {
    entry.edit = { applied: false, error: message(caught) }
    return entry
  }

  entry.stage = 'save'
  try {
    await saveHwpxAs(edited, savedPath, { overwrite: true })
    entry.save = { ok: true }
    entry.savedPath = savedPath
  } catch (caught) {
    entry.save = { ok: false, error: `${caught?.code ?? caught?.name ?? 'Error'}` }
    return entry
  }

  entry.stage = 'reopen'
  try {
    const reopened = await decodeViewerDocument(await HwpxSourcePackage.open(savedPath))
    const codes = codeHistogram(reopened.diagnostics)
    entry.reopen = { ok: true, diagnostics: reopened.diagnostics.length, diagnosticsSame: sameHistogram(converted.hanflowDiagnosticCodes, codes) }
  } catch (caught) {
    entry.reopen = { ok: false, error: caught?.name ?? 'Error' }
    return entry
  }
  if (!entry.reopen.diagnosticsSame) return entry

  entry.stage = 'lossless'
  try {
    entry.lossless = flowLossless(compareHwpxBytes(await readFile(convertedPath), await readFile(savedPath)))
  } catch (caught) {
    entry.lossless = { ok: false, error: message(caught) }
  }
  if (!entry.lossless.ok) return entry
  entry.stage = 'saved'
  return entry
}

/** 변환본과 저장본을 한/글 process 하나로 열어 쪽 수가 같고 공백 아닌 글자가 정확히 1 늘었는지 적는다. */
export async function checkFlowWithHancom(entries, batch = hancomBatch) {
  const targets = entries.filter((entry) => entry.stage === 'saved')
  if (!targets.length) return
  const results = await batch(targets.flatMap((entry) => [{ input: entry.convertedPath }, { input: entry.savedPath }]))
  targets.forEach((entry, index) => {
    const baseline = results[index * 2] ?? {}
    const opened = results[index * 2 + 1] ?? {}
    entry.hancom = {
      baselineOpened: Boolean(baseline.opened),
      opened: Boolean(opened.opened),
      pagesBefore: baseline.pages ?? null,
      pagesAfter: opened.pages ?? null,
      characterDelta: baseline.opened && opened.opened ? opened.nonWhitespaceCharacters - baseline.nonWhitespaceCharacters : null,
      ...(opened.error ? { error: String(opened.error).slice(0, 40) } : baseline.error ? { error: `baseline ${String(baseline.error).slice(0, 40)}` } : {})
    }
    entry.hancom.pass = entry.hancom.opened && entry.hancom.baselineOpened && entry.hancom.pagesBefore === entry.hancom.pagesAfter &&
      entry.hancom.characterDelta === INSERT_TEXT.length
    entry.stage = entry.hancom.pass ? 'hancom' : 'hancom-failed'
  })
}

/** 흐름 집계. `hancom`이면 한/글 통과까지, 아니면 저장 단계(무손실 포함)까지를 통과로 센다. */
export function summarizeFlow(entries, { hancom = false } = {}) {
  const count = (predicate) => entries.filter(predicate).length
  const savedOk = (entry) => ['saved', 'hancom', 'hancom-failed'].includes(entry.stage)
  const summary = {
    documents: entries.length,
    converted: count((entry) => entry.conversion?.verdict === 'ok'),
    edited: count((entry) => entry.edit?.applied),
    saved: count((entry) => entry.save?.ok),
    reopened: count((entry) => entry.reopen?.ok && entry.reopen.diagnosticsSame),
    lossless: count(savedOk),
    hancomChecked: hancom,
    hancomPassed: hancom ? count((entry) => entry.stage === 'hancom') : null,
    blockers: {}
  }
  for (const entry of entries) for (const code of entry.conversion?.blockers ?? []) summary.blockers[code] = (summary.blockers[code] ?? 0) + 1
  summary.passed = hancom ? summary.hancomPassed : summary.lossless
  summary.line = hancom
    ? `변환 → 한 글자 편집 → 저장 → 한/글 열기 통과 ${summary.passed}/${summary.documents}`
    : `변환 → 한 글자 편집 → 저장 통과 ${summary.passed}/${summary.documents} (한/글 열기는 아직)`
  return summary
}

/** console 한 줄(익명 id·수치·code). */
export function flowLine(entry) {
  const conversion = entry.conversion ?? {}
  return [
    entry.id,
    `쪽 ${conversion.pages ?? '-'}→${conversion.reloadPages ?? '-'}`,
    `판정 ${conversion.verdict ?? '-'} [${(conversion.blockers ?? []).join(',')}]`,
    `편집 ${entry.edit ? (entry.edit.applied ? entry.edit.structure : entry.edit.error) : '-'}`,
    `저장 ${entry.save ? entry.save.ok : '-'}`,
    `다시 열기 ${entry.reopen ? `${entry.reopen.ok} 진단같음 ${entry.reopen.diagnosticsSame ?? '-'}` : '-'}`,
    `무손실 ${entry.lossless ? `entry ${entry.lossless.unchangedEntryPercent}% 문단 ${entry.lossless.changedParagraphs ?? '-'}` : '-'}`,
    `한/글 ${entry.hancom ? `${entry.hancom.pass} 쪽 ${entry.hancom.pagesBefore}→${entry.hancom.pagesAfter} 글자 ${entry.hancom.characterDelta ?? '-'}` : '-'}`,
    `단계 ${entry.stage}`
  ].join(' · ')
}

/** `real_corpus.mjs flow`: manifest의 `.hwp` 문서마다 흐름을 돌린다. */
export async function runFlow({ documents, root, out, hancom = false, rhwpCore }) {
  installTextMeasure()
  const { rhwp, version } = await loadRhwp(rhwpCore)
  const outDirectory = resolve(out)
  await mkdir(outDirectory, { recursive: true })
  const entries = []
  for (const [index, document] of documents.entries()) {
    const started = performance.now()
    const entry = await runFlowDocument(rhwp, version, document, join(root, document.file), outDirectory)
    entries.push(entry)
    process.stderr.write(`${index + 1}/${documents.length} ${document.id} ${Math.round(performance.now() - started)}ms\n`)
  }
  if (hancom) await checkFlowWithHancom(entries)
  for (const entry of entries) console.log(flowLine(entry))
  const summary = summarizeFlow(entries, { hancom })
  return {
    schemaVersion: 1,
    measuredAt: new Date().toISOString(),
    rhwpVersion: version,
    summary,
    // 경로는 보고서에 남기지 않는다(익명 id 파일 이름뿐이지만 출력 폴더가 드러난다).
    documents: entries.map(({ convertedPath: _converted, savedPath: _saved, ...rest }) => rest)
  }
}
