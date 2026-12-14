import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { defaultAppBinary, electronLaunchArguments } from './app_binary.mjs'
import { hwpxSourceObjectCensus, objectCensusComparison } from './source_object_census.mjs'

const fixture = process.argv[2]
const RIBBON_TABS = ['파일', '편집', '서식', '표', '보기']
const expectedError = process.argv.includes('--expect-error')
const expectedErrorCode = process.env.HAN_FLOW_VERIFY_ERROR_CODE
const searchQuery = process.env.HAN_FLOW_VERIFY_SEARCH_QUERY
const editText = process.env.HAN_FLOW_VERIFY_EDIT_TEXT
const editMode = process.env.HAN_FLOW_VERIFY_EDIT_MODE
const editCell = process.env.HAN_FLOW_VERIFY_EDIT_CELL === '1'
// 편집 대상: table-caret·table-caret-after(표 앞·뒤 글자), object-caret·object-caret-after(수식·그림만 든 문단의 개체 앞·뒤 글자,
// 입력 전에 Enter·실행 취소, 빈 문단 Backspace·개체 경계 합치기·실행 취소), note·endnote(각주·미주 본문), header·footer(머리말·꼬리말),
// column(2단 영역 둘째 단의 본문 문단), line-split(쪽 사이에서 줄 단위로 나뉜 문단의 앞 조각), text-box(글자만 든 글상자 글), memo(메모 본문),
// footnote(본문 caret에 각주 넣기 → 새 각주에 입력 → 실행 취소·다시 실행 → 번호 문단 Enter·실행 취소 → 각주 지우기·실행 취소),
// endnote-insert(본문 caret에 미주), footnote-cell·footnote-text-box(표 셀·글상자 caret에 각주). 없으면 본문 문단(또는 표 셀).
const NOTE_INSERT_TARGETS = ['footnote', 'endnote-insert', 'footnote-cell', 'footnote-text-box']
const EDIT_TARGETS = ['table-caret', 'table-caret-after', 'object-caret', 'object-caret-after', 'note', 'endnote', 'header', 'footer', 'column', 'line-split', 'text-box', 'memo', ...NOTE_INSERT_TARGETS]
const editTarget = process.env.HAN_FLOW_VERIFY_EDIT_TARGET
const noteInsertTarget = NOTE_INSERT_TARGETS.includes(editTarget)
const styleProbe = process.env.HAN_FLOW_VERIFY_STYLE === '1'
// 표 구조 E2E: `1`은 글자 셀 표(행·열·셀 병합·분할), `textless`는 글자 칸 없는 표(수식·그림·빈 문단 셀 caret에서 행·열, 2단계).
const tableStructureMode = process.env.HAN_FLOW_VERIFY_TABLE_STRUCTURE
const textlessTable = tableStructureMode === 'textless'
const tableStructureProbe = tableStructureMode === '1' || textlessTable
// 찾아 바꾸기 E2E(JSON {query, replacement, expected?: {found, skipped}}): Ctrl+H → 모두 바꾸기 → 실행 취소 → 다시 실행.
const replaceProbe = process.env.HAN_FLOW_VERIFY_REPLACE ? JSON.parse(process.env.HAN_FLOW_VERIFY_REPLACE) : undefined
const editSave = process.env.HAN_FLOW_VERIFY_EDIT_SAVE === '1'
const configuredSaveDestination = process.env.HAN_FLOW_VERIFY_SAVE_DESTINATION
const closeDirtyAction = process.env.HAN_FLOW_VERIFY_CLOSE_DIRTY_ACTION
// 입력 직후 종료: 깨끗한 편집 문서의 문단 끝에 이 글자를 조합 입력하고 commit 전(음절 묶음 대기 중)에 바로 앱을 끝낸다.
// 닫기 순서가 남은 입력을 먼저 반영해 dirty 확인(HAN_FLOW_VERIFY_CLOSE_DIRTY_ACTION)을 거쳐야 한다. save면 저장본에 글자가 있어야 한다.
const closeAfterTyping = process.env.HAN_FLOW_VERIFY_CLOSE_AFTER_TYPING
// 편집 뒤 앱을 SIGKILL로 강제 종료하고 같은 user-data로 다시 띄워 복구 기록에서 편집을 되살린 뒤 Save As·재열기까지 확인한다.
const crashRecovery = process.env.HAN_FLOW_VERIFY_CRASH_RECOVERY === '1'
// 복구 기록 flush 간격(0.5초)보다 넉넉히 기다린 뒤 강제 종료한다.
const crashDelayMs = Number(process.env.HAN_FLOW_VERIFY_CRASH_DELAY_MS ?? 1500)
const forcedArchitecture = process.env.HAN_FLOW_VERIFY_ARCH
// 화면 자리 표시 종류별 개수 기대값(JSON, 예: {"equation":1}). 지정하면 정확히 같아야 한다.
const expectedPlaceholders = process.env.HAN_FLOW_VERIFY_EXPECT_PLACEHOLDERS
  ? JSON.parse(process.env.HAN_FLOW_VERIFY_EXPECT_PLACEHOLDERS)
  : undefined
const appArgument = process.argv.slice(3).find((argument) => !argument.startsWith('--'))
const appBinary = appArgument ? resolve(appArgument) : defaultAppBinary()
const deviceScale = process.env.HAN_FLOW_VERIFY_DEVICE_SCALE
const launchArguments = [
  ...electronLaunchArguments(),
  ...(deviceScale ? [`--force-device-scale-factor=${deviceScale}`] : [])
]

if (forcedArchitecture && !['arm64', 'x86_64'].includes(forcedArchitecture)) {
  console.error('HAN_FLOW_VERIFY_ARCH는 arm64 또는 x86_64여야 합니다.')
  process.exit(1)
}

/** 찾아 바꾸기 probe 결과 검사. 찾은 수 = 바꾼 수 + 건너뛴 수, 실행 취소 한 번으로 원래 글자, 다시 실행으로 바꾼 글자. */
function replaceProbeFailures(probe, expected) {
  if (!probe) return ['찾아 바꾸기 probe 결과가 없음']
  if (probe.probeError) return [`찾아 바꾸기 probe 오류: ${probe.probeError}`]
  return [
    probe.mode !== 'replace' ? '찾아 바꾸기 probe mode 불일치' : undefined,
    probe.found?.found !== probe.replaced + probe.skipped ? `찾은 수(${probe.found?.found}) ≠ 바꾼 수(${probe.replaced}) + 건너뛴 수(${probe.skipped})` : undefined,
    probe.found?.replaceable !== probe.replaced ? `바꿀 수 있던 수(${probe.found?.replaceable})와 바꾼 수(${probe.replaced})가 다름` : undefined,
    expected?.found !== undefined && probe.found?.found !== expected.found ? `찾은 수 ${probe.found?.found}(기대 ${expected.found})` : undefined,
    expected?.skipped !== undefined && probe.skipped !== expected.skipped ? `건너뛴 수 ${probe.skipped}(기대 ${expected.skipped})` : undefined,
    !probe.highlighted ? '지금 찾은 곳 강조가 없음' : undefined,
    !probe.replacedVisible ? '바꾼 글자가 화면에 없음' : undefined,
    probe.afterFind?.replaceable !== 0 ? '모두 바꾼 뒤에도 바꿀 곳이 남음' : undefined,
    !probe.undoRestored ? '모두 바꾸기 실행 취소 한 번으로 원래 글자로 돌아오지 않음' : undefined,
    probe.undoFind?.found !== probe.found?.found ? '실행 취소 뒤 찾은 수가 처음과 다름' : undefined,
    !probe.redoRestored ? '모두 바꾸기 다시 실행 결과 불일치' : undefined
  ].filter(Boolean)
}

if (editTarget && !EDIT_TARGETS.includes(editTarget)) {
  console.error(`HAN_FLOW_VERIFY_EDIT_TARGET는 ${EDIT_TARGETS.join('·')} 가운데 하나여야 합니다.`)
  process.exit(1)
}

if (crashRecovery && !editText) {
  console.error('HAN_FLOW_VERIFY_CRASH_RECOVERY는 HAN_FLOW_VERIFY_EDIT_TEXT와 함께 실행해야 합니다.')
  process.exit(1)
}

if (closeAfterTyping && (!closeDirtyAction || editText || crashRecovery || editSave)) {
  console.error('HAN_FLOW_VERIFY_CLOSE_AFTER_TYPING는 HAN_FLOW_VERIFY_CLOSE_DIRTY_ACTION과 함께, 다른 편집 probe 없이 실행해야 합니다.')
  process.exit(1)
}

if (!/\.(?:hwp|hwpx)$/iu.test(fixture ?? '')) {
  console.error('사용법: npm run verify:app -- <fixture.hwp|fixture.hwpx> [Han-Flow 실행 파일]')
  process.exit(1)
}

/**
 * HWPX 원문의 종류별 개체 수(`source_object_census.mjs`). HWP는 rhwp가 개체까지 고정 페이지로 그리므로 대상이 아니다.
 * ZIP·XML을 읽지 못하면 조용히 건너뛰지 않고 오류 message를 돌려 실패로 만든다.
 */
function sourceObjects(path) {
  if (!/\.hwpx$/iu.test(path)) return { counts: undefined }
  try {
    return { counts: hwpxSourceObjectCensus(path) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** 본문 글이 들어온 자리 차지·글 옆 배치 개체(`쪽:배치/배치 방식/종류`). */
function overlappingObjects(state) {
  return (state.positionedObjects ?? []).filter((item) => item.textOverlap).map((item) => `${item.page}쪽 ${item.placement}/${item.wrap}/${item.kind}`)
}

/** 본문 글·그림과 겹친 쪽 번호가 있는 쪽(쪽 번호는 본문 밖 머리말·꼬리말 띠에 놓여야 한다). */
function pageNumberOverlapPages(state) {
  return (state.pageDecorations ?? []).filter((item) => item.pageNumber?.overlap).map((item) => item.page)
}

/** 쪽 넘김 개체 census 시간 한도. 넘기면 확인한 쪽 수와 함께 실패로 알린다(합성 15,003쪽 문서는 이 안에 끝난다). */
const OBJECT_CENSUS_TIMEOUT_MS = Number(process.env.HAN_FLOW_VERIFY_OBJECT_CENSUS_TIMEOUT_MS ?? 180_000)

/** 원문 개체 비교가 필요한 실행(HWPX, 열기 오류를 기대하지 않음)인지. 쪽 virtualization 문서면 앱이 쪽을 넘기며 센다. */
function objectCensusRequested(path) {
  return /\.hwpx$/iu.test(path) && !expectedError
}

/** 기대 자리 표시 가운데 MathML로 그려 내지 못한 개체 수(모든 쪽이 mount된 작은 fixture에서 쓴다). */
function incompletePlaceholders(expected, state) {
  const total = Object.values(expected).reduce((sum, count) => sum + count, 0)
  return total - (state.renderedEquations ?? 0)
}

function placeholderKey(counts = {}) {
  return Object.keys(counts).sort().map((kind) => `${kind}=${counts[kind]}`).join(',') || '없음'
}

function hash(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

/** user-data의 복구 기록 파일(`recovery/<sessionId>/journal.hfj`) 크기 목록 */
async function recoveryJournals(userData) {
  const root = join(userData, 'recovery')
  const names = await readdir(root).catch(() => [])
  const journals = []
  for (const name of names.filter((entry) => /^[0-9a-f-]{36}$/u.test(entry))) {
    const size = await stat(join(root, name, 'journal.hfj')).then((stats) => stats.size, () => undefined)
    if (size !== undefined) journals.push({ sessionId: name, size })
  }
  return journals
}

async function launch(output, userData, options = {}) {
  const launchedFixture = options.fixture ?? fixture
  const interactive = options.interactive !== false
  // crash: 화면 상태를 쓴 뒤 종료하지 않고 기다리다가 복구 기록이 생긴 것을 확인하고 SIGKILL로 끝낸다.
  const crash = options.crash === true
  let standardError = ''
  let crashReport
  await new Promise((resolvePromise, reject) => {
    let settled = false
    let killing = false
    const child = spawn(forcedArchitecture ? 'arch' : appBinary, forcedArchitecture
      ? [`-${forcedArchitecture}`, appBinary, ...launchArguments]
      : launchArguments, {
      env: {
        ...process.env,
        HAN_FLOW_E2E: '1',
        HAN_FLOW_VISUAL_TEST_FILE: resolve(launchedFixture),
        HAN_FLOW_VISUAL_STATE_OUTPUT: output,
        // 쪽 virtualization 문서는 쪽을 끝까지 넘기며 원문 개체 비교용 자리 표시를 센다(`objectCensus`).
        ...(objectCensusRequested(launchedFixture)
          ? { HAN_FLOW_VISUAL_OBJECT_CENSUS: '1', HAN_FLOW_VISUAL_OBJECT_CENSUS_TIMEOUT_MS: String(OBJECT_CENSUS_TIMEOUT_MS) }
          : {}),
        ...(crash ? {} : { HAN_FLOW_VISUAL_EXIT: '1' }),
        HAN_FLOW_VISUAL_CAPTURE_DELAY_MS: process.env.HAN_FLOW_VERIFY_DELAY_MS ?? '3000',
        HAN_FLOW_E2E_USER_DATA: userData,
        HAN_FLOW_DIRTY_ACTION: options.dirtyAction ?? 'discard',
        ...(interactive && searchQuery ? { HAN_FLOW_VISUAL_SEARCH_QUERY: searchQuery } : {}),
        ...(interactive && editText ? { HAN_FLOW_VISUAL_EDIT_TEXT: editText } : {}),
        ...(interactive && editMode ? { HAN_FLOW_VISUAL_EDIT_MODE: editMode } : {}),
        ...(interactive && editCell ? { HAN_FLOW_VISUAL_EDIT_CELL: '1' } : {}),
        ...(interactive && editTarget ? { HAN_FLOW_VISUAL_EDIT_TARGET: editTarget } : {}),
        ...(interactive && styleProbe ? { HAN_FLOW_VISUAL_STYLE_PROBE: '1' } : {}),
        ...(interactive && tableStructureProbe ? { HAN_FLOW_VISUAL_TABLE_STRUCTURE_PROBE: tableStructureMode } : {}),
        ...(interactive && replaceProbe ? { HAN_FLOW_VISUAL_REPLACE_PROBE: JSON.stringify({ query: replaceProbe.query, replacement: replaceProbe.replacement }) } : {}),
        ...(interactive && options.saveDestination ? { HAN_FLOW_EDIT_SAVE_PATH: options.saveDestination } : {}),
        ...(interactive && options.autoSave ? { HAN_FLOW_VISUAL_AUTO_SAVE: '1' } : {}),
        ...(interactive && closeAfterTyping ? { HAN_FLOW_VISUAL_CLOSE_AFTER_TYPING: closeAfterTyping } : {}),
        ...(options.environment ?? {})
      },
      stdio: ['ignore', 'ignore', 'pipe']
    })
    child.stderr.on('data', (chunk) => { standardError += chunk.toString() })
    const finish = (error) => {
      if (settled) return
      settled = true
      clearInterval(outputPoll)
      clearTimeout(timeout)
      if (error) reject(error)
      else resolvePromise()
    }
    const outputPoll = setInterval(async () => {
      try {
        JSON.parse(await readFile(output, 'utf8'))
      } catch {
        // 화면 상태 파일이 완전히 기록될 때까지 기다린다.
        return
      }
      if (!crash || killing) return
      killing = true
      // 마지막 입력의 기록이 flush 간격 안에 디스크로 내려갈 시간을 준 뒤, 정리 기회 없이 process를 끝낸다.
      await new Promise((resolveDelay) => setTimeout(resolveDelay, crashDelayMs))
      crashReport = { journalsBeforeKill: await recoveryJournals(userData) }
      child.kill('SIGKILL')
    }, 100)
    const timeout = setTimeout(() => {
      child.kill('SIGTERM')
      finish(new Error(`패키지 앱 검증 시간이 초과되었습니다. ${standardError.trim()}`))
    }, 120_000 + (objectCensusRequested(launchedFixture) ? OBJECT_CENSUS_TIMEOUT_MS : 0))
    child.once('error', (error) => finish(error))
    child.once('exit', (code, signal) => {
      if (crash && killing && signal === 'SIGKILL') {
        crashReport.signal = signal
        finish()
      } else if (code === 0 && !crash) finish()
      else finish(new Error(
        `Han-Flow가 ${signal ? `signal ${signal}` : `종료 코드 ${code}`}로 끝났습니다. ${standardError.trim()}`
      ))
    })
  })
  const state = JSON.parse(await readFile(output, 'utf8'))
  // 입력 직후 종료 E2E: main이 닫기 순서에서 남긴 반영 전후 dirty(`HAN_FLOW_E2E_CLOSE {...}`).
  const closeReports = standardError.split('\n')
    .filter((line) => line.startsWith('HAN_FLOW_E2E_CLOSE '))
    .map((line) => JSON.parse(line.slice('HAN_FLOW_E2E_CLOSE '.length)))
  if (closeReports.length) state.closeReports = closeReports
  return crash ? { ...state, crashReport } : state
}

const directory = await mkdtemp(join(tmpdir(), 'han-flow-app-verify-'))
try {
  const resolvedFixture = resolve(fixture)
  const verifiesSavedFile = editSave || closeDirtyAction === 'save' || crashRecovery
  const sourceHashBefore = verifiesSavedFile ? hash(await readFile(resolvedFixture)) : undefined
  const saveDestination = verifiesSavedFile
    ? configuredSaveDestination
      ? resolve(configuredSaveDestination)
      : join(directory, 'han-flow-edited.hwpx')
    : undefined
  const state = await launch(
    join(directory, 'visual-state.json'),
    join(directory, 'user-data'),
    {
      saveDestination: crashRecovery ? undefined : saveDestination,
      autoSave: editSave && !crashRecovery,
      dirtyAction: closeDirtyAction ?? 'discard',
      crash: crashRecovery
    }
  )
  // 강제 종료한 앱을 같은 user-data로 다시 띄운다. 시작 문서에 남은 기록을 [복구]로 받아 편집 모드로 되살린 뒤 Save As한다.
  const recoveredState = crashRecovery
    ? await launch(
      join(directory, 'recovered-visual-state.json'),
      join(directory, 'user-data'),
      {
        interactive: false,
        environment: {
          HAN_FLOW_E2E_RECOVERY_ACTION: 'recover',
          HAN_FLOW_VISUAL_RECOVERY_TEXT: editText,
          HAN_FLOW_EDIT_SAVE_PATH: saveDestination,
          HAN_FLOW_VISUAL_AUTO_SAVE: '1'
        }
      }
    )
    : undefined
  const journalsAfterRecovery = crashRecovery ? await recoveryJournals(join(directory, 'user-data')) : undefined
  // 정상 종료(저장 또는 [저장하지 않음]) 뒤에는 복구 기록이 남으면 안 된다. 남으면 다음 실행이 버린 편집을 복구하겠느냐고 묻는다.
  const journalsAfterQuit = !crashRecovery && (editText || tableStructureProbe || closeAfterTyping)
    ? await recoveryJournals(join(directory, 'user-data'))
    : undefined
  const sourceUnchanged = verifiesSavedFile
    ? hash(await readFile(resolvedFixture)) === sourceHashBefore
    : undefined
  let savedState
  let savedFileExists = false
  if (saveDestination) {
    try {
      await readFile(saveDestination)
      savedFileExists = true
      savedState = await launch(
        join(directory, 'saved-visual-state.json'),
        join(directory, 'saved-user-data'),
        {
          fixture: saveDestination,
          interactive: false,
          // 강제 종료 복구와 편집 대상(표 앞·뒤·각주·머리말) 저장은 저장본을 다시 열어 입력 글자가 화면에 있는지 본다.
          environment: crashRecovery || (editTarget && editText)
            ? { HAN_FLOW_VISUAL_EXPECT_TEXT: editText }
            : closeAfterTyping ? { HAN_FLOW_VISUAL_EXPECT_TEXT: closeAfterTyping } : undefined
        }
      )
    } catch {
      savedFileExists = false
    }
  }
  const incompleteImages = state.images.filter((image) => !image.complete || image.naturalWidth <= 0).length
  const source = expectedError ? { counts: undefined } : sourceObjects(resolvedFixture)
  // 큰 문서는 보이는 페이지만 DOM에 있다. 그때는 visual state가 쪽을 끝까지 넘기며 센 자리 표시로 비교하고, 모든 쪽을
  // 확인하지 못했으면 건너뛰지 않고 실패로 알린다.
  const objectCensus = objectCensusComparison({ sourceCounts: source.counts, sourceError: source.error, state })
  const shortfalls = objectCensus.shortfalls
  const objectComparison = objectCensus.status
  const failures = (expectedError ? [
    state.errorVisible ? undefined : '예상한 사용자 오류가 표시되지 않음',
    state.errorMessageLength > 0 ? undefined : '오류 안내가 비어 있음',
    expectedErrorCode && state.errorCode !== expectedErrorCode
      ? `오류 코드 불일치: ${state.errorCode ?? '없음'}`
      : undefined,
    state.windowTitle === 'Han-Flow' ? undefined : `열기 실패 뒤 창 제목 불일치: ${state.windowTitle}`
  ] : [
    state.windowTitle === `${basename(fixture)} - Han-Flow` ? undefined : `창 제목 불일치: ${state.windowTitle}`,
    state.toolbarLayout?.overflowControls?.length ? `툴바 control 넘침(줄바꿈): ${state.toolbarLayout.overflowControls.join(', ')}` : undefined,
    state.toolbarLayout?.fileName?.title === basename(fixture) ? undefined : `파일 이름 tooltip 불일치: ${state.toolbarLayout?.fileName?.title}`,
    state.toolbarLayout?.fileName && !state.toolbarLayout.fileName.singleLine ? '파일 이름이 한 줄을 넘음' : undefined,
    state.toolbarLayout?.fileName && !state.toolbarLayout.fileName.ellipsis ? '파일 이름 말줄임 style이 없음' : undefined,
    state.errorVisible ? '예상하지 않은 사용자 오류가 표시됨' : undefined,
    state.totalPages > 0 ? undefined : '페이지가 생성되지 않음',
    state.mountedPages > 0 ? undefined : '페이지 DOM이 생성되지 않음',
    state.documentLoading ? '백그라운드 문서 로딩이 끝나지 않음' : undefined,
    state.overflowPages.length ? `페이지 overflow: ${state.overflowPages.join(', ')}` : undefined,
    state.outsidePageTextPages?.length ? `용지 밖으로 나간 글자: ${state.outsidePageTextPages.join(', ')}페이지` : undefined,
    state.cellOverflowTexts?.length ? `표 셀 밖으로 나간 글자: ${state.cellOverflowTexts.join(', ')}` : undefined,
    // 각주는 본문 번호 표시가 놓인 쪽 아래에서 시작해야 한다(이어지는 조각은 다음 쪽).
    state.footnotePlacement?.mismatched?.length ? `각주가 번호 표시와 다른 쪽에 있음: ${state.footnotePlacement.mismatched.join(', ')}` : undefined,
    // 원본 위치 개체(자리 차지·글 옆 배치)가 비운 자리에 본문 글이 들어오면 개체와 글이 겹쳐 보인다.
    overlappingObjects(state).length ? `본문 글과 겹치는 자리 차지 개체: ${overlappingObjects(state).join(', ')}` : undefined,
    pageNumberOverlapPages(state).length ? `본문과 겹치는 쪽 번호: ${pageNumberOverlapPages(state).join(', ')}쪽` : undefined,
    incompleteImages ? `decode 실패 이미지: ${incompleteImages}` : undefined,
    source.error ? `원본 개체 검사 실패: ${source.error}` : undefined,
    objectCensus.failure,
    // 회귀 방지: 원본 종류별 개체 수보다 화면 자리 표시가 적으면 개체가 조용히 사라진 것이다.
    shortfalls.length
      ? `원본 개체가 화면에서 사라짐: ${shortfalls.map(({ kind, source: count, screen }) => `${kind} 원본 ${count} / 화면 ${screen}`).join(', ')}`
      : undefined,
    expectedPlaceholders && placeholderKey(expectedPlaceholders) !== placeholderKey(state.placeholderCounts)
      ? `자리 표시 불일치: 기대 ${placeholderKey(expectedPlaceholders)}, 실제 ${placeholderKey(state.placeholderCounts)}`
      : undefined,
    // MathML로 그려 낸 수식은 안내 배너("화면에 완전히 표시되지 않는 개체")에서 빠진다. 그 밖의 자리 표시가 있으면 배너가 있어야 하고,
    // 그려 낸 수식만 있으면 배너가 없어야 한다.
    expectedPlaceholders && incompletePlaceholders(expectedPlaceholders, state) > 0 && !state.objectNotice
      ? '자리 표시 개체 안내 배너가 표시되지 않음'
      : undefined,
    expectedPlaceholders && Object.keys(expectedPlaceholders).length && incompletePlaceholders(expectedPlaceholders, state) <= 0 && state.objectNotice
      ? `그려 낸 수식만 있는데 안내 배너가 표시됨: ${state.objectNotice}`
      : undefined,
    searchQuery && !state.search?.open ? '검색 UI가 열리지 않음' : undefined,
    searchQuery && state.search?.occurrences < 1 ? '검색 결과가 없음' : undefined,
    searchQuery && state.search?.highlights < 1 ? '검색 강조가 표시되지 않음' : undefined,
    searchQuery && state.search?.activePages !== 1 ? '현재 검색 페이지 표시가 올바르지 않음' : undefined,
    searchQuery && state.selectionCharacters < 1 ? '텍스트 선택 layer가 동작하지 않음' : undefined,
    searchQuery && state.accessibility?.documentPages !== state.mountedPages ? '페이지 접근성 label이 누락됨' : undefined,
    searchQuery && state.accessibility?.hiddenImages !== state.mountedPages ? '장식 이미지가 접근성 트리에서 숨겨지지 않음' : undefined,
    searchQuery && state.accessibility?.labeledTextLayers !== state.mountedPages ? '텍스트 접근성 layer가 누락됨' : undefined,
    editText && !state.editingProbe ? '편집 probe 결과가 없음' : undefined,
    editText && state.editingProbe?.probeError ? `편집 probe 오류: ${state.editingProbe.probeError}` : undefined,
    editText && !state.editingProbe?.editedMatches ? 'IME 편집 결과 불일치' : undefined,
    editText && !state.editingProbe?.undoneMatches ? '실행 취소 결과 불일치' : undefined,
    editText && !state.editingProbe?.redoneMatches ? '다시 실행 결과 불일치' : undefined,
    editText && !state.editingProbe?.projectedSelectionMatches ? 'projection 후 selection 복원 불일치' : undefined,
    editText && !state.editingProbe?.undoSelectionMatches ? '실행 취소 selection 복원 불일치' : undefined,
    editText && !state.editingProbe?.redoSelectionMatches ? '다시 실행 selection 복원 불일치' : undefined,
    editText && !state.editingProbe?.immediateUndoMatches ? '입력 직후 첫 실행 취소가 마지막 입력을 되돌리지 않음' : undefined,
    noteInsertTarget && !state.editingProbe?.undoClickedBeforeCommit ? '각주·미주 E2E 실행 취소를 입력 반영 전에 누르지 못함' : undefined,
    editText && !state.editingUi?.ribbonVisible ? '편집 리본이 표시되지 않음' : undefined,
    (editText || tableStructureProbe) && JSON.stringify(state.editingUi?.tabs) !== JSON.stringify(RIBBON_TABS)
      ? `리본 탭 구성 불일치: ${JSON.stringify(state.editingUi?.tabs)}`
      : undefined,
    (editText || tableStructureProbe) && state.editingProbe?.activeTabAfterStart !== '서식'
      ? `편집 시작 뒤 서식 탭이 선택되지 않음: ${state.editingProbe?.activeTabAfterStart}`
      : undefined,
    editText && !state.editingUi?.groupLabels?.length ? '선택한 리본 탭에 group이 없음' : undefined,
    editText && state.editingUi?.toolbarHeight < 150 ? '편집 리본 높이가 사용성 기준보다 작음' : undefined,
    editText && state.editingUi?.minimumButtonHeight < 40 ? '편집 리본 버튼 높이가 사용성 기준보다 작음' : undefined,
    editCell && state.editingProbe?.surface !== 'table-cell' ? '표 셀 편집 surface 검증 불일치' : undefined,
    editTarget && state.editingProbe?.surface !== editTarget ? `편집 대상 surface 불일치: ${state.editingProbe?.surface}` : undefined,
    (editTarget === 'header' || editTarget === 'footer') && !(state.editingProbe?.decorationInstances >= 1)
      ? '머리말·꼬리말 입력 칸이 없음'
      : undefined,
    (editTarget === 'header' || editTarget === 'footer') && !state.editingProbe?.decorationSynced
      ? '머리말·꼬리말 편집이 같은 머리말을 쓰는 모든 쪽에 반영되지 않음'
      : undefined,
    (editTarget === 'header' || editTarget === 'footer') && !state.editingProbe?.navigationProbe?.passed
      ? `머리말·꼬리말 끝·처음의 방향 키가 그 쪽 칸 밖으로 caret을 옮김(${JSON.stringify(state.editingProbe?.navigationProbe)})`
      : undefined,
    (editTarget === 'note' || editTarget === 'endnote') && state.editingProbe?.noteKind !== (editTarget === 'note' ? 'footnote' : 'endnote')
      ? `각주·미주 종류 불일치: ${state.editingProbe?.noteKind}`
      : undefined,
    noteInsertTarget && state.editingProbe?.insertedMarkers?.length !== (state.editingProbe?.originalMarkers?.length ?? -2) + 1
      ? `각주 넣기 뒤 번호 표시 수 불일치: ${JSON.stringify(state.editingProbe?.originalMarkers)} → ${JSON.stringify(state.editingProbe?.insertedMarkers)}`
      : undefined,
    noteInsertTarget && !state.editingProbe?.insertUndone ? '각주·미주 넣기 실행 취소 불일치' : undefined,
    noteInsertTarget && !state.editingProbe?.deleted ? '각주·미주 지우기 결과 불일치' : undefined,
    noteInsertTarget && !state.editingProbe?.deleteUndone ? '각주·미주 지우기 실행 취소 불일치' : undefined,
    noteInsertTarget && !state.editingProbe?.numberSplit ? '번호가 든 각주·미주 첫 문단 Enter 결과 불일치' : undefined,
    noteInsertTarget && !state.editingProbe?.numberSplitUndone ? '번호가 든 각주·미주 첫 문단 Enter 실행 취소 불일치' : undefined,
    noteInsertTarget && state.editingProbe?.noteKind !== (editTarget === 'endnote-insert' ? 'endnote' : 'footnote')
      ? `넣은 각주·미주 종류 불일치: ${state.editingProbe?.noteKind}`
      : undefined,
    editTarget?.startsWith('object-caret') && !(state.editingProbe?.objectEnterProbe?.split && state.editingProbe.objectEnterProbe.objectKept)
      ? `개체 앞·뒤 caret Enter가 빈 문단을 더하지 못함(${JSON.stringify(state.editingProbe?.objectEnterProbe)})`
      : undefined,
    editTarget?.startsWith('object-caret') && !(state.editingProbe?.objectMergeProbe?.emptyRemoved && state.editingProbe.objectMergeProbe.joined)
      ? `빈 문단 지우기·개체 문단 경계 합치기가 검증되지 않음(${JSON.stringify(state.editingProbe?.objectMergeProbe)})`
      : undefined,
    (editTarget === 'text-box' || editTarget === 'memo') && state.editingProbe?.objectKind !== editTarget
      ? `글상자·메모 입력 칸이 그 개체 안에 있지 않음: ${state.editingProbe?.objectKind}`
      : undefined,
    editTarget && editSave && savedState && !savedState.expectedTextPresent ? '저장본을 다시 열었을 때 입력 글자가 없음' : undefined,
    styleProbe && !editText ? 'style probe는 HAN_FLOW_VERIFY_EDIT_TEXT와 함께 실행해야 함' : undefined,
    styleProbe && !state.editingProbe?.styleProbe ? 'style 편집 probe 결과가 없음' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.boldApplied ? '굵게 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.partialRunSplit ? '부분 선택 run 분할 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.alignApplied ? '문단 정렬 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.undoRestored ? 'style undo 원복 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.redoRestored ? 'style redo 복원 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.multiRunEditable ? '여러 run 문단 입력 surface 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.sizeApplied ? '글자 크기 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.colorApplied ? '글자 색상 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.italicApplied ? '기울임 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.underlineApplied ? '밑줄 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.strikeoutApplied ? '취소선 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.lineSpacingApplied ? '줄 간격 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.marginBeforeApplied ? '문단 앞 간격 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.marginAfterApplied ? '문단 뒤 간격 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.outdentApplied ? '첫 줄 내어쓰기 style 적용 불일치' : undefined,
    styleProbe && !state.editingProbe?.styleProbe?.indentApplied ? '첫 줄 들여쓰기 style 적용 불일치' : undefined,
    tableStructureProbe && !state.editingProbe ? '표 구조 probe 결과가 없음' : undefined,
    ...(replaceProbe ? replaceProbeFailures(state.editingProbe, replaceProbe.expected) : []),
    tableStructureProbe && state.editingProbe?.probeError ? `표 구조 probe 오류: ${state.editingProbe.probeError}` : undefined,
    tableStructureProbe && state.editingProbe?.mode !== (textlessTable ? 'table-structure-textless' : 'table-structure') ? '표 구조 probe mode 불일치' : undefined,
    tableStructureProbe && !state.editingProbe?.tableTabMarked ? '표 안 caret에서 표 탭 표시가 없거나 탭이 바뀜' : undefined,
    tableStructureProbe && !state.editingProbe?.rowInserted ? '표 행 추가 검증 불일치' : undefined,
    tableStructureProbe && !state.editingProbe?.rowDeleted ? '표 행 삭제 검증 불일치' : undefined,
    tableStructureProbe && !state.editingProbe?.columnInserted ? '표 열 추가 검증 불일치' : undefined,
    tableStructureProbe && !state.editingProbe?.columnDeleted ? '표 열 삭제 검증 불일치' : undefined,
    tableStructureProbe && !textlessTable && !state.editingProbe?.cellMerged ? '표 셀 병합 검증 불일치' : undefined,
    tableStructureProbe && !textlessTable && !state.editingProbe?.cellSplit ? '표 셀 분할 검증 불일치' : undefined,
    tableStructureProbe && !textlessTable && !state.editingProbe?.splitUndoRestoredMerge ? '표 셀 분할 undo 검증 불일치' : undefined,
    tableStructureProbe && !textlessTable && !state.editingProbe?.splitRedoRestored ? '표 셀 분할 redo 검증 불일치' : undefined,
    textlessTable && !state.editingProbe?.restored ? '글자 없는 표 실행 취소 뒤 행·열·caret 수가 원래와 다름' : undefined,
    textlessTable && !state.editingProbe?.emptyCellRowInserted ? '글자 없는 표 빈 셀 caret 행 추가 검증 불일치' : undefined,
    editSave && !crashRecovery && !state.editingProbe?.saveStatusMatches ? 'Save As 상태 표시 불일치' : undefined,
    editSave && !crashRecovery && !state.editingProbe?.dirtyCleared ? 'Save As 뒤 dirty 상태가 해제되지 않음' : undefined,
    crashRecovery && !state.crashReport?.journalsBeforeKill?.length ? '강제 종료 전 복구 기록이 디스크에 없음' : undefined,
    crashRecovery && state.crashReport?.signal !== 'SIGKILL' ? '앱을 SIGKILL로 강제 종료하지 못함' : undefined,
    crashRecovery && recoveredState?.recoveryProbe?.probeError ? `복구 probe 오류: ${recoveredState.recoveryProbe.probeError}` : undefined,
    crashRecovery && !recoveredState?.recoveryProbe?.recovered ? '다시 띄운 앱이 편집 내용을 복구하지 않음' : undefined,
    crashRecovery && !recoveredState?.recoveryProbe?.textPresent ? '복구한 편집 화면에 입력 글자가 없음' : undefined,
    crashRecovery && !recoveredState?.recoveryProbe?.dirty ? '복구한 편집이 dirty(저장 안 됨)로 표시되지 않음' : undefined,
    crashRecovery && !recoveredState?.recoveryProbe?.undoEnabled ? '복구한 편집의 실행 취소 기록이 없음' : undefined,
    crashRecovery && !recoveredState?.recoveryProbe?.saveStatusMatches ? '복구 뒤 Save As 상태 표시 불일치' : undefined,
    crashRecovery && !recoveredState?.recoveryProbe?.dirtyCleared ? '복구 뒤 Save As가 dirty를 해제하지 않음' : undefined,
    crashRecovery && recoveredState?.recoveryProbe?.journalsAfterSave !== 0 ? '복구 뒤 Save As 했는데 복구 기록이 남음' : undefined,
    crashRecovery && journalsAfterRecovery?.length ? `앱 종료 뒤 복구 기록이 남음: ${journalsAfterRecovery.length}개` : undefined,
    journalsAfterQuit?.length ? `정상 종료 뒤 복구 기록이 남음: ${journalsAfterQuit.length}개` : undefined,
    closeDirtyAction && !crashRecovery && !editSave && editText && !state.editingProbe?.dirtyAtEnd ? '닫기 전 편집이 dirty가 아니어서 dirty 종료를 확인하지 못함' : undefined,
    crashRecovery && savedState && !savedState.expectedTextPresent ? '복구 뒤 저장본을 다시 열었을 때 입력 글자가 없음' : undefined,
    closeAfterTyping && !state.closeAfterTypingProbe ? '입력 직후 종료 probe 결과가 없음' : undefined,
    closeAfterTyping && state.closeAfterTypingProbe?.probeError ? `입력 직후 종료 probe 오류: ${state.closeAfterTypingProbe.probeError}` : undefined,
    closeAfterTyping && state.closeAfterTypingProbe?.dirtyBefore ? '입력 직후 종료 전 문서가 이미 dirty임' : undefined,
    closeAfterTyping && state.closeAfterTypingProbe?.dirtyAfterTyping ? '입력 직후 종료 전에 글자가 이미 commit됨(대기 중 입력을 확인하지 못함)' : undefined,
    closeAfterTyping && state.closeReports?.length !== 1 ? `닫기 순서 기록 수 불일치: ${state.closeReports?.length ?? 0}` : undefined,
    closeAfterTyping && state.closeReports?.[0]?.flush !== 'replied' ? `닫기 전 입력 반영 요청에 renderer가 답하지 않음: ${state.closeReports?.[0]?.flush}` : undefined,
    closeAfterTyping && state.closeReports?.[0]?.dirtyBeforeFlush !== false ? '닫기 요청 때 main이 이미 dirty여서 대기 중 입력을 확인하지 못함' : undefined,
    closeAfterTyping && state.closeReports?.[0]?.dirtyAfterFlush !== true ? '닫기 전 입력 반영 뒤에도 dirty가 아님(마지막 글자 유실)' : undefined,
    closeAfterTyping && closeDirtyAction === 'save' && savedState && !savedState.expectedTextPresent ? '입력 직후 종료 저장본에 마지막 글자가 없음' : undefined,
    verifiesSavedFile && !sourceUnchanged ? 'Save As가 원본 파일을 변경함' : undefined,
    verifiesSavedFile && !savedFileExists ? 'Save As 목적지 파일이 생성되지 않음' : undefined,
    verifiesSavedFile && savedState?.errorVisible ? 'Save As 결과 재열기 실패' : undefined,
    verifiesSavedFile && savedState && savedState.totalPages < 1 ? 'Save As 결과 페이지가 생성되지 않음' : undefined,
    verifiesSavedFile && savedState?.overflowPages?.length ? `Save As 결과 page overflow: ${savedState.overflowPages.join(', ')}` : undefined,
    verifiesSavedFile && savedState && overlappingObjects(savedState).length ? `Save As 결과 본문 글과 겹치는 자리 차지 개체: ${overlappingObjects(savedState).join(', ')}` : undefined,
    verifiesSavedFile && savedState?.footnotePlacement?.mismatched?.length ? `Save As 결과 각주가 번호 표시와 다른 쪽에 있음: ${savedState.footnotePlacement.mismatched.join(', ')}` : undefined,
    verifiesSavedFile && tableStructureProbe && savedState?.tableTopologies?.[0]?.rows !== 3 ? '표 구조 저장본 행 수 불일치' : undefined,
    verifiesSavedFile && tableStructureProbe && savedState?.tableTopologies?.[0]?.columns !== (textlessTable ? 2 : 3) ? '표 구조 저장본 열 수 불일치' : undefined,
    verifiesSavedFile && tableStructureProbe && savedState?.tableTopologies?.[0]?.rowCellCounts?.[1] !== (textlessTable ? 2 : 3) ? '표 구조 저장본 분할 cell 수 불일치' : undefined,
    verifiesSavedFile && tableStructureProbe && savedState?.tableTopologies?.[0]?.columnSpans?.some((span) => span !== 1) ? '표 구조 저장본에 예상하지 않은 span이 남음' : undefined
  ]).filter(Boolean)
  const result = {
    fixture: basename(fixture),
    expectedError,
    passed: failures.length === 0,
    totalPages: state.totalPages,
    mountedPages: state.mountedPages,
    imageCount: state.images.length,
    overflowPages: state.overflowPages,
    outsidePageTextPages: state.outsidePageTextPages,
    cellOverflowTexts: state.cellOverflowTexts,
    columnCounts: state.columnCounts,
    columnTextCounts: state.columnTextCounts,
    columnLayouts: state.columnLayouts?.length ? state.columnLayouts : undefined,
    footnotePlacement: state.footnotePlacement,
    positionedObjects: state.positionedObjects,
    vectorShapes: state.vectorShapes,
    lineSplits: state.lineSplits?.length ? state.lineSplits : undefined,
    pageDecorations: state.pageDecorations?.some((item) => item.pageNumber || item.header || item.footer) ? state.pageDecorations : undefined,
    pageBoxes: state.pageBoxes?.length ? state.pageBoxes : undefined,
    errorCode: expectedError ? state.errorCode : undefined,
    windowTitle: state.windowTitle,
    deviceScale: deviceScale ? Number(deviceScale) : undefined,
    toolbarLayout: state.toolbarLayout,
    pageTextCounts: state.pageTextCounts,
    sourceObjects: source.counts ? Object.fromEntries(Object.entries(source.counts).filter(([, count]) => count > 0)) : undefined,
    sourceObjectComparison: objectComparison,
    objectCensusPages: objectCensus.pages,
    objectShortfalls: shortfalls,
    placeholderCounts: state.placeholderCounts,
    recoveredObjectCharacters: state.recoveredObjectCharacters,
    renderedEquations: state.renderedEquations,
    objectNotice: state.objectNotice,
    fittedObjects: state.fittedObjects,
    editingUi: editText || tableStructureProbe ? state.editingUi : undefined,
    search: searchQuery ? state.search : undefined,
    selectionCharacters: searchQuery ? state.selectionCharacters : undefined,
    accessibility: searchQuery ? state.accessibility : undefined,
    editingProbe: editText || tableStructureProbe ? state.editingProbe : undefined,
    saveAs: editSave ? {
      sourceUnchanged,
      savedFileExists,
      reopenedPages: savedState?.totalPages,
      reopenedImages: savedState?.images?.length,
      reopenedOverflowPages: savedState?.overflowPages,
      reopenedTableTopologies: savedState?.tableTopologies,
      reopenedTextPresent: editTarget ? savedState?.expectedTextPresent : undefined,
      reopenedTextPageCount: editTarget ? savedState?.expectedTextPageCount : undefined,
      reopenedPlaceholderCounts: editTarget ? savedState?.placeholderCounts : undefined,
      reopenedFootnotePlacement: editTarget ? savedState?.footnotePlacement : undefined,
      reopenedPositionedObjects: savedState?.positionedObjects,
      reopenedVectorShapes: savedState?.vectorShapes,
      reopenedLineSplits: savedState?.lineSplits?.length ? savedState.lineSplits : undefined,
      reopenedPageDecorations: savedState?.pageDecorations,
      reopenedColumnLayouts: savedState?.columnLayouts?.length ? savedState.columnLayouts : undefined,
      reopenedPageBoxes: savedState?.pageBoxes?.length ? savedState.pageBoxes : undefined
    } : undefined,
    crashRecovery: crashRecovery ? {
      journalsBeforeKill: state.crashReport?.journalsBeforeKill,
      signal: state.crashReport?.signal,
      recoveryProbe: recoveredState?.recoveryProbe,
      journalsAfterRecovery,
      sourceUnchanged,
      savedFileExists,
      reopenedPages: savedState?.totalPages,
      reopenedTextPresent: savedState?.expectedTextPresent
    } : undefined,
    journalsAfterQuit,
    dirtyClose: closeDirtyAction ? {
      action: closeDirtyAction,
      closeAfterTyping: closeAfterTyping ? {
        probe: state.closeAfterTypingProbe,
        closeReports: state.closeReports,
        reopenedTextPresent: savedState?.expectedTextPresent
      } : undefined,
      dirtyAtEnd: state.editingProbe?.dirtyAtEnd,
      sourceUnchanged,
      savedFileExists,
      reopenedPages: savedState?.totalPages,
      reopenedOverflowPages: savedState?.overflowPages
    } : undefined,
    failures
  }
  console.log('HAN_FLOW_APP_VERIFY', JSON.stringify(result))
  if (failures.length) process.exitCode = 1
} finally {
  await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
