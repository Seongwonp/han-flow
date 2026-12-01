import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadTypeScriptModule } from './corpus_runtime.mjs'
import { installTextMeasure, loadRhwp } from './hwp_to_hwpx_spike.mjs'
import { compareHwpxBytes } from './lossless_diff.mjs'
import { hancomBatch } from './hancom_roundtrip.mjs'
import { readManifest, REAL_CORPUS_ROOT } from './real_corpus.mjs'

// rhwp와 Han-Flow 나란히 비교(장기 계획 4.3절 묶음 B). 같은 HWPX에서 시작해 같은 본문 문단의 같은 자리에 같은 편집을 하고 저장한 뒤
// (1) 무손실 비교(N3: 바뀌지 않은 ZIP entry 비율, 바뀐 최상위 문단 수) (2) 한/글 열기·쪽 수·글자 수 변화(N2 앞부분)를 잰다.
// `.hwp`의 공통 시작점은 `--start hancom`(기본)이면 한/글이 HWPX로 다른 이름 저장한 파일, `--start rhwp`면 rhwp `exportHwpx()` 변환본이다.
// rhwp 변환본에서 시작하면 rhwp가 자기 직렬화 결과를 다시 쓰는 셈이라 S0이 늘 같게 나와 rhwp에 유리하다. 공정한 비교는 한/글 저장본이다.
//
// 시나리오(본문 문단 하나, 글자 run 하나로 된 4글자 이상 문단을 양쪽에서 글자가 같은 것으로 찾는다):
//   S0 편집 없이 저장 · S1 맨 앞에 "가나" 넣기 · S2 맨 앞 글자 지우기 · S3 앞 2글자 기울임 · S4 가운데 정렬 · S5 2글자 뒤 Enter
// 표 셀·찾아 바꾸기 시나리오는 위치 대응을 아직 만들지 않아 "비교 불가"다.
// 보고서에는 익명 id·수치만 남긴다.
//
// 사용: node scripts/corpus/rhwp_side_by_side.mjs --out <dir> [--hancom] [--start hancom|rhwp] [--real | <a.hwp|a.hwpx> ...]

const SCENARIOS = [
  { id: 'S0', label: '편집 없이 저장', characterDelta: 0 },
  { id: 'S1', label: '맨 앞에 두 글자 넣기', characterDelta: 2 },
  { id: 'S2', label: '맨 앞 글자 지우기', characterDelta: -1 },
  { id: 'S3', label: '앞 두 글자 기울임', characterDelta: 0 },
  { id: 'S4', label: '가운데 정렬', characterDelta: 0 },
  { id: 'S5', label: '두 글자 뒤 Enter', characterDelta: 0 }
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
const PLAIN = /^[^\n\t  ]{4,200}$/u

/** Han-Flow 쪽 대상: 글자 run 하나로 된 본문 문단 가운데 Enter가 열린 첫 문단. */
async function hanFlowTarget(path) {
  const { HwpxSourcePackage, decodeViewerDocument, listEditingAnchorContexts } = loadCore()
  const sourcePackage = await HwpxSourcePackage.open(path)
  const document = await decodeViewerDocument(sourcePackage)
  const contexts = listEditingAnchorContexts(document)
  const byParagraph = new Map()
  for (const context of contexts) {
    if (context.structure !== 'TOP_LEVEL_TEXT' || context.tableParagraph || context.emptyParagraph) continue
    const list = byParagraph.get(context.paragraphId) ?? []
    list.push(context)
    byParagraph.set(context.paragraphId, list)
  }
  for (const list of byParagraph.values()) {
    if (list.length !== 1) continue
    const [context] = list
    if (!PLAIN.test(context.text) || context.structureGate?.split) continue
    const sameText = [...byParagraph.values()].filter((other) => other.length === 1 && other[0].text === context.text)
    return { sourcePackage, context, duplicateIndex: sameText.indexOf(list) }
  }
  return undefined
}

/** rhwp 쪽 대상: 같은 글자를 가진 본문 문단(같은 글자 문단이 여럿이면 같은 순번). */
function rhwpTarget(rhwpDocument, text, duplicateIndex) {
  let seen = 0
  for (let section = 0; section < rhwpDocument.getSectionCount(); section++) {
    for (let paragraph = 0; paragraph < rhwpDocument.getParagraphCount(section); paragraph++) {
      if (rhwpDocument.getParagraphLength(section, paragraph) !== text.length) continue
      if (rhwpDocument.getTextRange(section, paragraph, 0, text.length) !== text) continue
      if (seen === duplicateIndex) return { section, paragraph }
      seen += 1
    }
  }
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

function runRhwp(rhwp, startBytes, scenario, target) {
  const document = new rhwp.HwpDocument(startBytes)
  try {
    const started = performance.now()
    const { section, paragraph } = target
    const calls = {
      S0: () => 'null',
      S1: () => document.insertText(section, paragraph, 0, '가나'),
      S2: () => document.deleteText(section, paragraph, 0, 1),
      S3: () => document.applyCharFormat(section, paragraph, 0, 2, JSON.stringify({ italic: true })),
      S4: () => document.applyParaFormat(section, paragraph, JSON.stringify({ alignment: 'center' })),
      S5: () => document.splitParagraph(section, paragraph, 2)
    }
    const result = calls[scenario.id]()
    if (!rhwpOk(result)) return { applied: false, error: `rhwp 거부: ${String(result).slice(0, 120)}` }
    const bytes = Buffer.from(document.exportHwpx())
    return { applied: true, ms: Math.round(performance.now() - started), bytes }
  } catch (error) {
    return { applied: false, error: message(error) }
  } finally {
    document.free?.()
  }
}

async function runHanFlow(target, scenario, outPath) {
  const { applyReplaceTextCommand, applyCharacterStyleCommand, applyParagraphStyleCommand, planSplitParagraph, applyEditTransaction } = loadCore()
  const { saveHwpxAs } = loadTypeScriptModule('src/core/editing/save_as.ts')
  const source = target.sourcePackage
  const { sectionPath, textNodeId } = target.context
  const caret = (offset) => ({ sectionPath, anchorTextNodeId: textNodeId, anchorOffset: offset, focusTextNodeId: textNodeId, focusOffset: offset })
  try {
    const started = performance.now()
    const apply = {
      S0: () => source,
      S1: () => applyReplaceTextCommand(source, { type: 'replace-text', revision: source.revision, sectionPath, textNodeId, from: 0, to: 0, insert: '가나' }).package,
      S2: () => applyReplaceTextCommand(source, { type: 'replace-text', revision: source.revision, sectionPath, textNodeId, from: 0, to: 1, insert: '' }).package,
      S3: () => applyCharacterStyleCommand(source, { type: 'apply-character-style', sectionPath, textNodeId, from: 0, to: 2, italic: true }).package,
      S4: () => applyParagraphStyleCommand(source, { type: 'apply-paragraph-style', sectionPath, textNodeId, align: 'CENTER' }).package,
      S5: () => {
        const plan = planSplitParagraph(source, caret(2))
        return applyEditTransaction(source, {
          id: 'bench-split', baseRevision: source.revision, commands: [plan.command], selectionBefore: caret(2),
          selectionAfter: plan.selectionAfter, inputType: 'insertParagraph', timestamp: 1
        }).package
      }
    }
    const edited = apply[scenario.id]()
    await saveHwpxAs(edited, outPath, { overwrite: true })
    return { applied: true, ms: Math.round(performance.now() - started), bytes: await readFile(outPath) }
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
  const target = await hanFlowTarget(startPath)
  if (!target) return { id, error: 'Han-Flow 대상 문단 없음' }
  const rhwpStart = new rhwp.HwpDocument(new Uint8Array(startBytes))
  const rhwpPosition = rhwpTarget(rhwpStart, target.context.text, target.duplicateIndex)
  rhwpStart.free?.()
  if (!rhwpPosition) return { id, error: 'rhwp 대상 문단을 찾지 못함' }
  const scenarios = []
  for (const scenario of SCENARIOS) {
    const row = { scenario: scenario.id }
    for (const engine of ['rhwp', 'hanflow']) {
      const outPath = join(directory, `${scenario.id}.${engine}.hwpx`)
      const result = engine === 'rhwp'
        ? runRhwp(rhwp, new Uint8Array(startBytes), scenario, rhwpPosition)
        : await runHanFlow(target, scenario, outPath)
      const entry = { applied: result.applied, ...(result.error ? { error: result.error } : {}), ...(result.ms !== undefined ? { ms: result.ms } : {}) }
      if (result.applied) {
        if (engine === 'rhwp') await writeFile(outPath, result.bytes)
        entry.lossless = losslessSummary(startBytes, result.bytes)
        entry.outPath = outPath
      }
      row[engine] = entry
    }
    scenarios.push(row)
  }
  return { id, startPath, target: { textLength: target.context.text.length }, scenarios }
}

/** 시작 파일과 모든 저장본을 한/글 process 하나로 열어 쪽 수·글자 수 변화를 적는다. */
async function checkWithHancom(documents) {
  const jobs = []
  for (const document of documents) {
    if (!document.scenarios) continue
    jobs.push({ input: document.startPath, owner: document, kind: 'start' })
    for (const row of document.scenarios) {
      for (const engine of ['rhwp', 'hanflow']) if (row[engine].outPath) jobs.push({ input: row[engine].outPath, owner: row[engine], row })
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

function summarize(documents) {
  const summary = {}
  for (const scenario of SCENARIOS) {
    for (const engine of ['rhwp', 'hanflow']) {
      const rows = documents.flatMap((document) => document.scenarios ?? []).filter((row) => row.scenario === scenario.id).map((row) => row[engine])
      const applied = rows.filter((row) => row.applied)
      const unchanged = applied.map((row) => row.lossless?.unchangedEntryPercent).filter((value) => value !== undefined).sort((a, b) => a - b)
      const key = `${scenario.id} ${engine}`
      summary[key] = {
        documents: rows.length,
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
  const files = []
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--out') out = argv[++index]
    else if (argv[index] === '--hancom') hancom = true
    else if (argv[index] === '--real') real = true
    else if (argv[index] === '--start') start = argv[++index]
    else files.push(argv[index])
  }
  if (!out) throw new Error('사용: rhwp_side_by_side.mjs --out <dir> [--hancom] [--real | files...]')
  const inputs = real
    ? (await readManifest()).documents.map((document) => ({ id: document.id, path: join(REAL_CORPUS_ROOT, document.file) }))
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
    console.log(`${input.id} ${result.error ?? 'ok'}`)
  }
  if (hancom) await checkWithHancom(documents)
  const report = { schemaVersion: 1, measuredAt: new Date().toISOString(), rhwpVersion: version, hancom, start, scenarios: SCENARIOS, summary: summarize(documents), documents }
  await writeFile(resolve(out, 'rhwp_side_by_side.json'), `${JSON.stringify(report, null, 2)}\n`)
  for (const [key, value] of Object.entries(report.summary)) {
    console.log(`${key.padEnd(10)} 적용 ${value.applied}/${value.documents} · 그대로인 entry 중앙값 ${value.unchangedEntryPercentMedian}% · ` +
      `바뀐 문단 ${value.paragraphsRemoved}/${value.paragraphsTotal}` + (hancom ? ` · 한/글 통과 ${value.hancomPass}/${value.hancomChecked}` : ''))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
