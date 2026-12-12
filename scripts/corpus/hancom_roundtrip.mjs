import { execFile, spawn } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { decodeHwpxMetrics, repositoryRoot } from './corpus_runtime.mjs'

// 한/글 왕복(장기 계획 N2). Windows + 한/글(2022 이상, `HWPFrame.HwpObject` COM)이 있는 PC에서만 돈다.
// 문서마다: 한/글로 열기 → 쪽 수·공백 아닌 글자 수 → HWPX로 다른 이름 저장(원하면 PDF도) → 한/글이 저장한 HWPX를 Han-Flow로
// 다시 열기(진단 수·문단 수). 문서마다 한/글 process를 새로 띄우고, 시간 제한을 넘기면 그동안 새로 생긴 Hwp process를 끝낸다.
// 경고 창이 떴는지는 COM으로 알 수 없어 시간 초과로만 드러난다. 보고서에는 파일 이름 대신 순번과 수치만 남긴다.
//
// 사용: node scripts/corpus/hancom_roundtrip.mjs --out <dir> [--pdf] [--timeout-ms 90000] <a.hwpx> [b.hwp ...]

const execFileAsync = promisify(execFile)
const SCRIPT = resolve(repositoryRoot, 'scripts/hancom/roundtrip_one.ps1')
const BATCH_SCRIPT = resolve(repositoryRoot, 'scripts/hancom/roundtrip_batch.ps1')

async function hwpProcessIds() {
  try {
    const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-Command', '(Get-Process Hwp -ErrorAction SilentlyContinue).Id'], { windowsHide: true })
    return new Set(stdout.split(/\s+/u).filter(Boolean).map(Number))
  } catch {
    return new Set()
  }
}

async function killNew(before) {
  for (const id of await hwpProcessIds()) {
    if (before.has(id)) continue
    try { process.kill(id) } catch {}
  }
}

export async function hancomRoundtrip(path, { savePath, pdfPath, timeoutMs = 90_000 } = {}) {
  const before = await hwpProcessIds()
  const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-InputPath', path]
  if (savePath) args.push('-SavePath', savePath)
  if (pdfPath) args.push('-PdfPath', pdfPath)
  try {
    const { stdout } = await execFileAsync('powershell', args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 })
    const line = stdout.trim().split(/\r?\n/u).findLast((value) => value.startsWith('{'))
    if (!line) return { opened: false, error: 'NO_RESULT' }
    const { input: _input, ...result } = JSON.parse(line)
    return result
  } catch (error) {
    return { opened: false, error: error?.killed ? 'TIMEOUT' : String(error?.message ?? error).slice(0, 160) }
  } finally {
    await killNew(before)
  }
}

/**
 * 한/글 process 하나로 여러 작업을 차례로 한다(파일 접근 확인 창을 처음 한 번만 허용하면 된다). 한 작업이 `perJobTimeoutMs` 안에
 * 결과를 내지 않으면 그 process를 끝내고 그 작업을 TIMEOUT으로 적은 뒤 남은 작업을 새 process로 이어 한다.
 * `script`를 주면 같은 방식(작업 JSON 파일 → 작업마다 JSON 한 줄)의 다른 PowerShell 스크립트로 돈다.
 * @param {{ input: string, save?: string, pdf?: string }[]} jobs
 */
export async function hancomBatch(jobs, { perJobTimeoutMs = 180_000, script = BATCH_SCRIPT } = {}) {
  const results = new Array(jobs.length)
  let next = 0
  while (next < jobs.length) {
    const directory = await mkdtemp(join(tmpdir(), 'han-flow-hancom-'))
    const jobsPath = join(directory, 'jobs.json')
    const pending = jobs.slice(next)
    await writeFile(jobsPath, JSON.stringify(pending), 'utf8')
    const before = await hwpProcessIds()
    const offset = next
    const done = await new Promise((resolvePromise) => {
      const child = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, '-JobsPath', jobsPath], { windowsHide: true })
      let buffer = ''
      let finished = 0
      let timer
      const arm = () => {
        clearTimeout(timer)
        timer = setTimeout(() => { child.kill(); resolvePromise({ finished, timedOut: true }) }, perJobTimeoutMs)
      }
      arm()
      child.stdout.setEncoding('utf8')
      child.stdout.on('data', (chunk) => {
        buffer += chunk
        let newline
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).trim()
          buffer = buffer.slice(newline + 1)
          if (!line.startsWith('{')) continue
          const { index, ...result } = JSON.parse(line)
          results[offset + index] = result
          finished = index + 1
          arm()
        }
      })
      child.on('close', () => { clearTimeout(timer); resolvePromise({ finished, timedOut: false }) })
    })
    await killNew(before)
    await rm(directory, { recursive: true, force: true })
    next = offset + done.finished
    if (next < jobs.length && (done.timedOut || results[next] === undefined)) {
      results[next] = { opened: false, error: done.timedOut ? 'TIMEOUT' : 'NO_RESULT' }
      next += 1
    }
  }
  return results
}

async function main() {
  const argv = process.argv.slice(2)
  const files = []
  let out
  let pdf = false
  let timeoutMs = 90_000
  for (let index = 0; index < argv.length; index++) {
    if (argv[index] === '--out') out = argv[++index]
    else if (argv[index] === '--pdf') pdf = true
    else if (argv[index] === '--timeout-ms') timeoutMs = Number(argv[++index])
    else files.push(argv[index])
  }
  if (!out || !files.length) throw new Error('사용: hancom_roundtrip.mjs --out <dir> [--pdf] [--timeout-ms N] <files...>')
  if (process.platform !== 'win32') throw new Error('한/글 왕복은 Windows에서만 돈다.')
  await mkdir(resolve(out), { recursive: true })
  const results = []
  for (const [index, file] of files.entries()) {
    const id = `F${String(index + 1).padStart(2, '0')}`
    const savePath = resolve(out, `${id}.hancom.hwpx`)
    const pdfPath = pdf ? resolve(out, `${id}.hancom.pdf`) : undefined
    const hancom = await hancomRoundtrip(resolve(file), { savePath, pdfPath, timeoutMs })
    let reopen
    if (hancom.saved) {
      try {
        const metrics = await decodeHwpxMetrics(savePath)
        reopen = { ok: true, sections: metrics.sections, paragraphs: metrics.paragraphs, diagnostics: metrics.diagnostics }
      } catch (error) {
        reopen = { ok: false, error: `${error?.name}: ${String(error?.message ?? error).slice(0, 120)}` }
      }
    }
    const entry = { id, format: extname(file).slice(1).toLowerCase(), hancom, ...(reopen ? { hanFlowReopen: reopen } : {}) }
    results.push(entry)
    console.log(`${id} 열기 ${hancom.opened} 쪽 ${hancom.pages} 글자 ${hancom.nonWhitespaceCharacters} 저장 ${hancom.saved}` +
      (reopen ? ` Han-Flow 다시 열기 ${reopen.ok}` : '') + (hancom.error ? ` 오류 ${hancom.error}` : ''))
  }
  await writeFile(resolve(out, 'hancom_roundtrip.json'), `${JSON.stringify({ schemaVersion: 1, measuredAt: new Date().toISOString(), files: results.length, results }, null, 2)}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main()
