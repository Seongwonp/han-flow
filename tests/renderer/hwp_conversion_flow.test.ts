import type { HwpConversionReport } from '../../src/core/document/hwp_conversion'
import { HWP_CONVERSION_BLOCKER_CODES } from '../../src/core/document/hwp_conversion'
import type {
  EditingPrepareHwpConversionResult,
  EditingStartConvertedRequest,
  EditingStartConvertedResult
} from '../../src/core/editing/editing_contract'
import { EditingErrorPayload, EditingIpcResult, unwrapEditingIpcResult } from '../../src/core/editing/editing_error'
import type { ViewerDocument } from '../../src/core/document/viewer_document'
import {
  HWP_CONVERSION_BLOCKER_MESSAGES,
  convertedDocumentLabel,
  hwpConversionBlockedStatus,
  hwpConversionRecoveryStatus,
  runHwpConversionEditing,
  type HwpConversionFlowDeps
} from '../../src/renderer/src/hwp_conversion_flow'
import type { RhwpConversionResult } from '../../src/renderer/src/rhwp_conversion_adapter'

const measurement = {
  rhwpVersion: '0.9.1',
  sourceBytes: 10,
  outputBytes: 4,
  exportMs: 5,
  exportOk: true,
  reloadOk: true,
  pagesBefore: 2,
  pagesAfter: 2,
  characters: { before: 10, after: 10, missing: 0, extra: 0 },
  contentLoss: null,
  hanflow: null
} satisfies RhwpConversionResult['measurement']

function report(blockers: HwpConversionReport['blockers']): HwpConversionReport {
  return {
    verdict: blockers.length ? 'blocked' : 'ok',
    blockers,
    notes: [],
    measurement,
    characterCountDifference: null
  }
}

const document = { sections: [] } as unknown as ViewerDocument

function startedResult(): EditingStartConvertedResult {
  return {
    outcome: 'started',
    report: report([]),
    sessionId: 's1',
    document,
    projectionId: 1,
    revision: 0,
    savedRevision: 0,
    canUndo: false,
    canRedo: false,
    isDirty: false
  } as EditingStartConvertedResult
}

function fakeDeps(overrides: Partial<HwpConversionFlowDeps> = {}) {
  const calls: string[] = []
  const statuses: string[] = []
  const startRequests: EditingStartConvertedRequest[] = []
  const deps: HwpConversionFlowDeps = {
    filePath: 'C:\\문서\\예산.hwp',
    noticeAccepted: false,
    confirmNotice: async () => { calls.push('notice'); return true },
    prepare: async (request) => {
      calls.push(`prepare:${request.filePath}`)
      return { token: 't1', bytes: new Uint8Array([1, 2, 3]) } satisfies EditingPrepareHwpConversionResult
    },
    convert: async (bytes) => {
      calls.push(`convert:${bytes.byteLength}`)
      return { hwpx: new Uint8Array([9, 9, 9, 9]), measurement }
    },
    startConverted: async (request) => {
      calls.push('start')
      startRequests.push(request)
      return startedResult()
    },
    onStatus: (status) => statuses.push(status),
    isCurrent: () => true,
    ...overrides
  }
  return { deps, calls, statuses, startRequests }
}

function transported(error: EditingErrorPayload): unknown {
  const result: EditingIpcResult<never> = { ok: false, error }
  try {
    unwrapEditingIpcResult(result)
  } catch (reason) {
    return reason
  }
}

describe('.hwp 변환해 편집하기 흐름', () => {
  test('안내에서 취소하면 변환하지 않고 보기 상태로 남는다', async () => {
    const { deps, calls } = fakeDeps({ confirmNotice: async () => false })
    const outcome = await runHwpConversionEditing(deps)
    expect(outcome).toEqual({ kind: 'cancelled', noticeAccepted: false, status: '편집 시작 취소' })
    expect(calls).toEqual([])
  })

  test('안내 확인 → 원본 읽기 → 변환 → 점검 순서로 상태를 알리고 started면 편집 결과를 돌려준다', async () => {
    const { deps, calls, statuses, startRequests } = fakeDeps()
    const outcome = await runHwpConversionEditing(deps)
    expect(calls).toEqual(['notice', 'prepare:C:\\문서\\예산.hwp', 'convert:3', 'start'])
    expect(statuses).toEqual([
      'HWPX로 변환 준비 중…',
      'HWPX로 변환 중…',
      '변환본 점검 중…'
    ])
    expect(startRequests[0]).toEqual({ token: 't1', hwpx: new Uint8Array([9, 9, 9, 9]), measurement })
    expect(outcome.kind).toBe('started')
    if (outcome.kind !== 'started') return
    expect(outcome.noticeAccepted).toBe(true)
    expect(outcome.result.sessionId).toBe('s1')
    expect(outcome.status).toBe('편집 중 · HWPX 변환본 · 저장하면 예산.hwpx로 따로 저장합니다(원본 .hwp는 그대로)')
  })

  test('같은 문서를 연 동안 이미 안내를 확인했으면 다시 묻지 않는다', async () => {
    const { deps, calls } = fakeDeps({ noticeAccepted: true, confirmNotice: async () => { throw new Error('다시 물음') } })
    const outcome = await runHwpConversionEditing(deps)
    expect(outcome.kind).toBe('started')
    expect(calls[0]).toBe('prepare:C:\\문서\\예산.hwp')
  })

  test('blocked면 보기 상태로 남고 사유 code를 쉬운 한국어로 알린다(code 문자열은 보이지 않는다)', async () => {
    const { deps } = fakeDeps({
      startConverted: async () => ({ outcome: 'blocked', report: report(['CHARACTERS_MISSING', 'HANFLOW_OPEN_FAILED']) })
    })
    const outcome = await runHwpConversionEditing(deps)
    expect(outcome.kind).toBe('blocked')
    if (outcome.kind !== 'blocked') return
    expect(outcome.noticeAccepted).toBe(true)
    expect(outcome.status).toBe(
      '편집을 열지 않았습니다 · 변환하면 글자가 빠집니다. Han-Flow가 변환본을 열지 못했습니다. 원본 .hwp는 그대로입니다.'
    )
    expect(outcome.status).not.toMatch(/[A-Z_]{5,}/u)
  })

  test('내보내기에 실패해 변환본이 없으면 main에 보내지 않고 막는다', async () => {
    const { deps, calls } = fakeDeps({
      convert: async () => ({ hwpx: null, measurement: { ...measurement, exportOk: false, outputBytes: null, reloadOk: false, pagesAfter: null } })
    })
    const outcome = await runHwpConversionEditing(deps)
    expect(calls).not.toContain('start')
    expect(outcome.kind).toBe('blocked')
    if (outcome.kind === 'blocked') expect(outcome.status).toContain('HWPX로 바꾸지 못했습니다')
  })

  test('변환 worker·main 오류는 편집 시작 오류로 알린다', async () => {
    const { deps } = fakeDeps({ convert: async () => { throw new Error('변환 Worker를 시작하지 못했습니다.') } })
    expect(await runHwpConversionEditing(deps)).toEqual({
      kind: 'failed',
      noticeAccepted: true,
      status: 'HWPX 변환 오류 · 변환 Worker를 시작하지 못했습니다.'
    })
    const invalid = fakeDeps({
      prepare: async () => { throw transported({ code: 'EDITING_INVALID_REQUEST', message: '지금 보는 문서가 아닙니다.', recoverable: true, recovery: 'preserve' }) }
    })
    expect((await runHwpConversionEditing(invalid.deps)).status).toBe('HWPX 변환 요청 오류 · 지금 보는 문서가 아닙니다.')
  })

  test('변환하는 동안 다른 문서를 열면 결과를 버린다', async () => {
    let current = true
    const { deps, calls } = fakeDeps({
      convert: async () => { current = false; return { hwpx: new Uint8Array([1]), measurement } },
      isCurrent: () => current
    })
    expect(await runHwpConversionEditing(deps)).toEqual({ kind: 'stale', noticeAccepted: true })
    expect(calls).not.toContain('start')

    // main이 session을 연 뒤에 문서가 바뀌었으면 호출한 쪽이 닫도록 알린다.
    let afterStart = true
    const late = fakeDeps({
      startConverted: async () => { afterStart = false; return startedResult() },
      isCurrent: () => afterStart
    })
    expect(await runHwpConversionEditing(late.deps)).toEqual({ kind: 'stale', noticeAccepted: true, abandonedSession: true })
  })

  test('모든 막는 code에 한국어 사유가 있다', () => {
    for (const code of HWP_CONVERSION_BLOCKER_CODES) {
      expect(HWP_CONVERSION_BLOCKER_MESSAGES[code]).toMatch(/[가-힣]/u)
    }
    expect(hwpConversionBlockedStatus(report([]))).toBe('편집을 열지 않았습니다 · 변환 점검을 통과하지 못했습니다. 원본 .hwp는 그대로입니다.')
  })

  test('변환본 이름 표시와 복구 안내', () => {
    expect(convertedDocumentLabel('C:\\문서\\예산.hwp')).toBe('예산.hwp (변환본)')
    expect(convertedDocumentLabel('/home/a/계획.v2.hwp')).toBe('계획.v2.hwp (변환본)')
    expect(hwpConversionRecoveryStatus(3, false, 'match')).toBe('편집 내용 복구 · 편집 3개 · 확인한 뒤 다른 이름으로 저장하세요')
    expect(hwpConversionRecoveryStatus(3, true, undefined)).toBe(
      '편집 내용 복구 · 편집 3개 (마지막 순간의 기록 일부는 끝까지 저장되지 않아 제외) · 확인한 뒤 다른 이름으로 저장하세요'
    )
    expect(hwpConversionRecoveryStatus(1, false, 'changed')).toBe(
      '편집 내용 복구 · 편집 1개 · 원본 .hwp가 편집을 시작한 뒤 바뀌었습니다(복구한 내용은 그때의 변환본 기준) · 확인한 뒤 다른 이름으로 저장하세요'
    )
    expect(hwpConversionRecoveryStatus(1, false, 'missing')).toBe(
      '편집 내용 복구 · 편집 1개 · 원본 .hwp를 찾을 수 없습니다(옮겨졌거나 지워짐) · 확인한 뒤 다른 이름으로 저장하세요'
    )
  })
})
