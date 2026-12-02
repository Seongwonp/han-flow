import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { defaultAppBinary, electronLaunchArguments } from './app_binary.mjs'

/*
 * 패키지 앱 `.hwp` 변환 편집 E2E(공개 fixture만 쓴다).
 * 1. 안내 취소 → 보기 상태 그대로.
 * 2. 기본 판정(쪽 수 변화 막기) → blocked, 보기 상태 그대로, 상태 막대에 막은 이유, 원본 bytes 그대로.
 * 3. E2E 전용 `HAN_FLOW_E2E_HWP_PAGE_COUNT_CHANGE=note` → 편집 시작 → ASCII 입력 → Save As(test hook 경로) → 종료 뒤
 *    변환본 폴더 삭제 확인 → 저장본을 Han-Flow로 다시 열어 입력 글자·쪽 수 확인. 원본 SHA-256은 끝까지 같아야 한다.
 * 보고서에는 문서 글자를 넣지 않는다(입력한 test 글자 존재 여부·수치만).
 */

const root = resolve(import.meta.dirname, '..')
const fixture = resolve(process.argv[2] ?? resolve(root, 'tests/fixtures/public/synthetic-layout.hwp'))
const appArgument = process.argv.slice(3).find((argument) => !argument.startsWith('--'))
const appBinary = appArgument ? resolve(appArgument) : defaultAppBinary(root)
const expectedPages = Number(process.env.HAN_FLOW_VERIFY_EXPECTED_PAGES ?? 0)
const TYPED_TEXT = 'QZX7'
const LAUNCH_TIMEOUT_MS = 150_000

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** 복구 폴더 안 변환본(`<sessionId>/converted.hwpx`) 수 */
async function convertedFolders(userData) {
  const recovery = join(userData, 'recovery')
  const names = await readdir(recovery).catch(() => [])
  let count = 0
  for (const name of names) {
    const exists = await stat(join(recovery, name, 'converted.hwpx')).then(() => true, () => false)
    if (exists) count += 1
  }
  return { folders: names.length, converted: count }
}

function launch({ file, output, userData, environment }) {
  let standardError = ''
  let maxConverted = 0
  return new Promise((resolvePromise, reject) => {
    let settled = false
    const child = spawn(appBinary, electronLaunchArguments(), {
      env: {
        ...process.env,
        ELECTRON_ENABLE_LOGGING: '0',
        HAN_FLOW_E2E: '1',
        HAN_FLOW_VISUAL_TEST_FILE: file,
        HAN_FLOW_VISUAL_STATE_OUTPUT: output,
        HAN_FLOW_VISUAL_EXIT: '1',
        HAN_FLOW_VISUAL_CAPTURE_DELAY_MS: process.env.HAN_FLOW_VERIFY_DELAY_MS ?? '3000',
        HAN_FLOW_E2E_USER_DATA: userData,
        HAN_FLOW_DIRTY_ACTION: 'discard',
        ...environment
      },
      stdio: ['ignore', 'ignore', 'pipe']
    })
    child.stderr.setEncoding('utf8')
    child.stderr.on('data', (chunk) => { standardError += chunk })
    const poll = setInterval(async () => {
      const { converted } = await convertedFolders(userData)
      maxConverted = Math.max(maxConverted, converted)
    }, 100)
    const finish = async (error) => {
      if (settled) return
      settled = true
      clearInterval(poll)
      clearTimeout(timeout)
      if (error) {
        reject(error)
        return
      }
      try {
        const state = JSON.parse(await readFile(output, 'utf8'))
        resolvePromise({ state, maxConverted, afterExit: await convertedFolders(userData) })
      } catch (reason) {
        reject(reason)
      }
    }
    const timeout = setTimeout(() => {
      child.kill('SIGTERM')
      void finish(new Error('패키지 앱 변환 편집 검증 시간이 초과되었습니다.'))
    }, LAUNCH_TIMEOUT_MS)
    child.once('error', (error) => void finish(error))
    child.once('exit', (code, signal) => {
      if (code === 0) void finish()
      else {
        const phases = standardError.split('\n').filter((line) => line.startsWith('HAN_FLOW_E2E_PHASE ')).slice(-3)
        void finish(new Error(`Han-Flow가 ${signal ? `signal ${signal}` : `종료 코드 ${code}`}로 끝났습니다. ${phases.join(' / ')}`))
      }
    })
  })
}

function check(condition, message, failures) {
  if (!condition) failures.push(message)
}

const directory = await mkdtemp(join(tmpdir(), 'han-flow-hwp-conversion-'))
try {
  const originalHash = sha256(await readFile(fixture))
  const viewTitle = `${basename(fixture)} - Han-Flow`
  const convertCase = (name, environment) => launch({
    file: fixture,
    output: join(directory, `${name}-state.json`),
    userData: join(directory, `${name}-user-data`),
    environment: { HAN_FLOW_VISUAL_HWP_CONVERT: '1', ...environment }
  })
  const savePath = join(directory, 'converted-edited.hwpx')

  const cancel = await convertCase('cancel', { HAN_FLOW_E2E_HWP_CONVERSION_NOTICE: 'cancel' })
  const blocked = await convertCase('blocked', { HAN_FLOW_E2E_HWP_CONVERSION_NOTICE: 'accept' })
  const blockedHash = sha256(await readFile(fixture))
  const edited = await convertCase('edit', {
    HAN_FLOW_E2E_HWP_CONVERSION_NOTICE: 'accept',
    HAN_FLOW_E2E_HWP_PAGE_COUNT_CHANGE: 'note',
    HAN_FLOW_VISUAL_HWP_CONVERT_TEXT: TYPED_TEXT,
    HAN_FLOW_EDIT_SAVE_PATH: savePath
  })
  const editedHash = sha256(await readFile(fixture))
  const savedExists = await stat(savePath).then((stats) => stats.size > 0, () => false)
  const reopened = savedExists
    ? await launch({
      file: savePath,
      output: join(directory, 'reopen-state.json'),
      userData: join(directory, 'reopen-user-data'),
      environment: { HAN_FLOW_VISUAL_EXPECT_TEXT: TYPED_TEXT }
    })
    : undefined

  const failures = []
  const cancelProbe = cancel.state.hwpConversionProbe ?? {}
  check(!cancelProbe.probeError, `안내 취소 probe 오류: ${cancelProbe.probeError} (${cancelProbe.phase})`, failures)
  check(cancelProbe.outcome === 'cancelled', `안내 취소 결과 불일치: ${cancelProbe.outcome}`, failures)
  check(cancelProbe.editingBadge === false && cancelProbe.convertButtonVisible === true, '안내 취소 뒤 보기 상태가 아님', failures)
  check(cancel.state.windowTitle === viewTitle, '안내 취소 뒤 창 제목 불일치', failures)
  check(cancel.maxConverted === 0, '안내 취소인데 변환본 폴더가 생김', failures)

  const blockedProbe = blocked.state.hwpConversionProbe ?? {}
  check(!blockedProbe.probeError, `blocked probe 오류: ${blockedProbe.probeError} (${blockedProbe.phase})`, failures)
  check(blockedProbe.outcome === 'blocked', `기본 판정 결과가 blocked가 아님: ${blockedProbe.outcome}`, failures)
  check(blockedProbe.blockedPageCount === true, 'blocked 상태에 쪽 수 변화 이유가 없음', failures)
  check(blockedProbe.originalKeptNotice === true, 'blocked 상태에 원본 유지 안내가 없음', failures)
  check(blockedProbe.editingBadge === false && blockedProbe.convertButtonVisible === true, 'blocked 뒤 보기 상태가 아님', failures)
  check(blocked.state.windowTitle === viewTitle, 'blocked 뒤 창 제목 불일치', failures)
  check(blocked.afterExit.converted === 0 && blocked.afterExit.folders === 0, 'blocked 뒤 변환본 폴더가 남음', failures)
  check(blockedHash === originalHash, 'blocked 경로가 원본 .hwp를 바꿈', failures)

  const editProbe = edited.state.hwpConversionProbe ?? {}
  check(!editProbe.probeError, `변환 편집 probe 오류: ${editProbe.probeError} (${editProbe.phase})`, failures)
  check(editProbe.outcome === 'started', `note 판정인데 편집이 시작되지 않음: ${editProbe.outcome}`, failures)
  check(editProbe.editingBadge === true, '변환 뒤 편집 표시가 없음', failures)
  check(editProbe.conversionReportButton === true, '변환 보고서 단추가 없음', failures)
  check(editProbe.typedPresent === true, '입력 글자가 편집 화면에 없음', failures)
  check(editProbe.saveCompleted === true && editProbe.dirtyCleared === true, 'Save As 뒤 저장 상태 불일치', failures)
  check(edited.state.windowTitle?.includes('(변환본)'), '변환본 편집 창 제목에 (변환본)이 없음', failures)
  check(edited.maxConverted >= 1, '변환본 폴더가 만들어지지 않음', failures)
  check(edited.afterExit.converted === 0 && edited.afterExit.folders === 0, '편집 종료 뒤 변환본 폴더가 남음', failures)
  check(editedHash === originalHash, '변환 편집·저장이 원본 .hwp를 바꿈', failures)
  check(savedExists, 'Save As 목적지 파일이 생성되지 않음', failures)
  check(reopened?.state.errorVisible === false, '저장본 다시 열기 실패', failures)
  check(reopened?.state.expectedTextPresent === true, '저장본을 다시 열었을 때 입력 글자가 없음', failures)
  const reopenedPages = reopened?.state.totalPages ?? 0
  check(
    reopenedPages >= 1 && (!expectedPages || reopenedPages <= expectedPages * 2),
    `저장본 쪽 수가 비정상: ${reopenedPages}`,
    failures
  )
  check(!reopened?.state.overflowPages?.length, '저장본 page overflow', failures)

  const result = {
    fixture: basename(fixture),
    passed: failures.length === 0,
    cancel: { outcome: cancelProbe.outcome, convertedFolders: cancel.maxConverted },
    blocked: { outcome: blockedProbe.outcome, pageCountReason: blockedProbe.blockedPageCount, sourceUnchanged: blockedHash === originalHash },
    edit: {
      outcome: editProbe.outcome,
      editingPages: edited.state.totalPages,
      typedPresent: editProbe.typedPresent,
      saved: savedExists,
      convertedFoldersDuringRun: edited.maxConverted,
      convertedFoldersAfterExit: edited.afterExit.converted,
      sourceUnchanged: editedHash === originalHash
    },
    reopened: { pages: reopenedPages, textPresent: reopened?.state.expectedTextPresent },
    failures
  }
  console.log('HAN_FLOW_HWP_CONVERSION_VERIFY', JSON.stringify(result))
  if (failures.length) process.exitCode = 1
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
