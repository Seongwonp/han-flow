import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { defaultAppBinary, electronLaunchArguments } from '../app_binary.mjs'
import { hancomBatch } from './hancom_roundtrip.mjs'
import { comparePdfs } from './pdf_visual_diff.mjs'

// 실제 문서를 Han-Flow가 그린 PDF와 한/글이 그린 PDF를 쪽별로 비교한다. 문단 번호·사설 영역 글자·수식 같은 렌더링 규칙을
// 바꾸기 전과 후에 같은 폴더에서 돌려 수치를 비교한다. 결과에는 익명 id와 숫자만 남긴다(문서 본문·파일 이름은 남기지 않는다).
//
// 입력: rhwp 나란히 비교 결과 폴더(하위 폴더 R001…마다 start.hancom.hwpx 또는 start.hwpx, 한/글 PDF가 있으면 그 PDF).
// - 한/글 PDF가 없으면 한/글 한 번 호출로 모두 만든다(`--no-hancom`이면 만들지 않고 그 문서는 "기준 PDF 없음").
// - Han-Flow PDF는 패키지 앱으로 문서마다 차례로 내보낸다(verify_pdf.mjs와 같은 방식). `<id>/<stem>.hanflow.pdf`로 남긴다.
//
// 사용: node scripts/corpus/hanflow_render_diff.mjs <side_by_side 폴더> [Han-Flow 실행 파일] [--dpi 50] [--label 이름] [--no-hancom]

const execFileAsync = promisify(execFile)

function parseArguments(argv) {
  const options = { dpi: 50, label: '', hancom: true, positional: [] }
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--dpi') options.dpi = Number(argv[++index])
    else if (argv[index] === '--label') options.label = argv[++index] ?? ''
    else if (argv[index] === '--no-hancom') options.hancom = false
    else options.positional.push(argv[index])
  }
  return options
}

async function gitHead() {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], { windowsHide: true })
    return stdout.trim()
  } catch {
    return undefined
  }
}

async function pdfPageCount(pdfPath) {
  const { stdout } = await execFileAsync('pdfinfo', [pdfPath], { windowsHide: true })
  return Number(/^Pages:\s+(\d+)/mu.exec(stdout)?.[1] ?? 0)
}

/** 쪽별 공백 외 글자 수만 센다. 글자 자체는 버린다. */
async function pageTextCounts(pdfPath) {
  const pages = await pdfPageCount(pdfPath)
  const counts = []
  for (let page = 1; page <= pages; page++) {
    const { stdout } = await execFileAsync('pdftotext', ['-f', String(page), '-l', String(page), '-enc', 'UTF-8', pdfPath, '-'], { windowsHide: true, maxBuffer: 64 * 1024 * 1024, encoding: 'utf8' })
    counts.push([...stdout.replace(/\s+/gu, '')].length)
  }
  return counts
}

function runApp(binary, environment) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(binary, electronLaunchArguments(), { env: environment, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true })
    child.stderr.resume()
    child.once('error', reject)
    child.once('exit', (code) => code === 0 ? resolvePromise() : reject(new Error(`앱 종료 코드 ${code}`)))
  })
}

async function exportHanFlowPdf(binary, input, output) {
  const directory = await mkdtemp(join(tmpdir(), 'han-flow-render-diff-'))
  const pdfPath = join(directory, 'document.pdf')
  try {
    await runApp(binary, {
      ...process.env,
      HAN_FLOW_E2E: '1',
      HAN_FLOW_VISUAL_TEST_FILE: input,
      HAN_FLOW_VISUAL_STATE_OUTPUT: join(directory, 'visual-state.json'),
      HAN_FLOW_VISUAL_EXIT: '1',
      HAN_FLOW_VISUAL_CAPTURE_DELAY_MS: process.env.HAN_FLOW_PDF_VERIFY_DELAY_MS ?? '6000',
      HAN_FLOW_PDF_EXPORT_PATH: pdfPath,
      HAN_FLOW_E2E_USER_DATA: join(directory, 'user-data')
    })
    if (!(await stat(pdfPath)).size) throw new Error('빈 PDF')
    await copyFile(pdfPath, output)
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
  }
}

const round = (value) => Math.round(value * 100) / 100

async function main() {
  const options = parseArguments(process.argv.slice(2))
  if (!options.positional[0]) throw new Error('사용: hanflow_render_diff.mjs <side_by_side 폴더> [Han-Flow 실행 파일] [--dpi 50] [--label 이름] [--no-hancom]')
  const directory = resolve(options.positional[0])
  const binary = options.positional[1] ? resolve(options.positional[1]) : defaultAppBinary()

  const documents = []
  for (const entry of (await readdir(directory, { withFileTypes: true })).filter((item) => item.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const folder = join(directory, entry.name)
    const stem = ['start.hancom', 'start'].find((name) => existsSync(join(folder, `${name}.hwpx`)))
    if (!stem) continue
    // 한/글 PDF: 같은 이름의 PDF, 없으면 start.pdf(start.hancom.hwpx는 start.hwpx를 한/글로 저장한 것이라 같은 모양이다).
    const reference = [`${stem}.pdf`, 'start.pdf'].map((name) => join(folder, name)).find((path) => existsSync(path))
    documents.push({ id: entry.name, input: join(folder, `${stem}.hwpx`), reference, wantedReference: join(folder, `${stem}.pdf`), hanflowPdf: join(folder, `${stem}.hanflow.pdf`) })
  }

  const missing = documents.filter((document) => !document.reference)
  if (options.hancom && missing.length) {
    if (process.platform !== 'win32') throw new Error('한/글 PDF 만들기는 Windows에서만 돈다(--no-hancom으로 건너뛴다).')
    const results = await hancomBatch(missing.map((document) => ({ input: document.input, pdf: document.wantedReference })))
    missing.forEach((document, index) => {
      if (results[index]?.pdf && existsSync(document.wantedReference)) document.reference = document.wantedReference
    })
    console.log(`한/글 PDF ${missing.filter((document) => document.reference).length}/${missing.length}`)
  }

  const rows = []
  for (const document of documents) {
    const row = { id: document.id }
    try {
      await exportHanFlowPdf(binary, document.input, document.hanflowPdf)
      row.hanflowPages = await pdfPageCount(document.hanflowPdf)
      row.hanflowTextPerPage = await pageTextCounts(document.hanflowPdf)
    } catch (error) {
      row.error = `Han-Flow PDF 내보내기 실패: ${error.message}`
    }
    if (!document.reference) {
      row.error = row.error ?? 'no reference PDF'
      row.noReference = true
    } else if (!row.error) {
      const diff = await comparePdfs(document.reference, document.hanflowPdf, { dpi: options.dpi })
      const measured = diff.pages.map((page) => page.diffPercent ?? 100)
      row.hancomPages = diff.pagesA
      row.pageCountMismatch = diff.pagesA !== diff.pagesB
      row.maxDiffPercent = round(Math.max(0, ...measured))
      row.meanDiffPercent = round(measured.length ? measured.reduce((sum, value) => sum + value, 0) / measured.length : 0)
      row.pagesOver1Percent = measured.filter((value) => value > 1).length
      row.hancomTextPerPage = await pageTextCounts(document.reference)
      row.hancomText = row.hancomTextPerPage.reduce((sum, value) => sum + value, 0)
      row.hanflowText = row.hanflowTextPerPage.reduce((sum, value) => sum + value, 0)
    }
    rows.push(row)
    if (row.maxDiffPercent !== undefined) {
      console.log(`${row.id} 쪽 한/글 ${row.hancomPages} · Han-Flow ${row.hanflowPages} · 최대 ${row.maxDiffPercent}% · 평균 ${row.meanDiffPercent}% · 1% 넘는 쪽 ${row.pagesOver1Percent} · 글자 ${row.hancomText}/${row.hanflowText}`)
    } else {
      console.log(`${row.id} ${row.error}${row.hanflowPages !== undefined ? ` (Han-Flow ${row.hanflowPages}쪽)` : ''}`)
    }
  }

  const measured = rows.filter((row) => row.meanDiffPercent !== undefined)
  const total = {
    documents: rows.length,
    measured: measured.length,
    meanOfMeansPercent: round(measured.length ? measured.reduce((sum, row) => sum + row.meanDiffPercent, 0) / measured.length : 0),
    pageCountMismatches: measured.filter((row) => row.pageCountMismatch).length
  }
  console.log(`합계 비교 ${total.measured}/${total.documents} · 문서별 평균의 평균 ${total.meanOfMeansPercent}% · 쪽 수 불일치 ${total.pageCountMismatches}`)
  await writeFile(join(directory, 'hanflow_render_diff.json'), `${JSON.stringify({ schemaVersion: 1, label: options.label, head: await gitHead(), measuredAt: new Date().toISOString(), dpi: options.dpi, total, documents: rows }, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
