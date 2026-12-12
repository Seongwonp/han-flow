import {
  EditingErrorPayload,
  EditingIpcResult,
  unwrapEditingIpcResult
} from '../../src/core/editing/editing_error'
import {
  editingCapabilityStatus,
  editingErrorCode,
  editingErrorStatus,
  editingSelectionProjectionStatus,
  editingStatusTone,
  isEditingEngineFailure,
  paragraphStructureActionLabel
} from '../../src/renderer/src/editing_error_status'

function transported(error: EditingErrorPayload): unknown {
  const result: EditingIpcResult<never> = { ok: false, error }
  try {
    unwrapEditingIpcResult(result)
  } catch (reason) {
    return reason
  }
}

describe('renderer 편집 오류 안내', () => {
  test('지원 제한은 문서가 손상된 것처럼 표시하지 않는다', () => {
    expect(editingErrorStatus('글자 모양', transported({
      code: 'EDITING_UNSUPPORTED',
      message: '여러 run 서식은 아직 지원하지 않습니다.',
      recoverable: true,
      recovery: 'preserve'
    }))).toBe('글자 모양 제한 · 여러 run 서식은 아직 지원하지 않습니다.')
  })

  test('conflict는 변경하지 않았음을 알리고 재시도를 안내할 근거를 보존한다', () => {
    const reason = transported({
      code: 'EDITING_CONFLICT',
      message: 'selection 기준 위치가 변경되었습니다.',
      recoverable: true,
      recovery: 'retry'
    })
    expect(editingErrorStatus('범위 편집', reason)).toBe(
      '범위 편집 충돌 · 변경하지 않았습니다. selection 기준 위치가 변경되었습니다.'
    )
    expect(editingErrorCode(reason)).toBe('EDITING_CONFLICT')
  })

  test('적용 대상이 없는 경계 동작은 사용자 오류를 표시하지 않는다', () => {
    expect(editingErrorStatus('문단 병합', transported({
      code: 'EDITING_NOT_APPLICABLE',
      message: '병합할 인접 문단이 없습니다.',
      recoverable: true,
      recovery: 'preserve'
    }))).toBeNull()
  })

  test('세션 종료와 알 수 없는 오류를 구분한다', () => {
    expect(editingErrorStatus('편집', transported({
      code: 'EDITING_SESSION_EXPIRED',
      message: '문서를 다시 열어 주세요.',
      recoverable: true,
      recovery: 'restart-session'
    }))).toBe('편집 세션 종료 · 문서를 다시 열어 주세요.')
    expect(editingErrorStatus('편집', new Error('일반 실패'))).toBe('편집 오류 · 일반 실패')
  })

  test('저장 실패는 변경 내용이 유지됐음을 알린다', () => {
    expect(editingErrorStatus('저장', transported({
      code: 'EDITING_SAVE_FAILED',
      message: '목적지와 파일 상태를 확인해 주세요.',
      recoverable: true,
      recovery: 'retry'
    }))).toBe('저장 실패 · 변경 내용은 유지했습니다. 목적지와 파일 상태를 확인해 주세요.')
  })

  test('상태바에서 제한과 실패를 서로 다른 톤으로 표시한다', () => {
    expect(editingStatusTone('글자 모양 제한 · 여러 run 선택')).toBe('warning')
    expect(editingStatusTone('저장 실패 · 변경 내용은 유지했습니다.')).toBe('error')
    expect(editingStatusTone('편집 준비 완료')).toBe('normal')
  })

  test('문단 구조 제한 문구는 Enter(나눔)와 경계 Backspace·Delete(병합)를 나눠 적는다', () => {
    expect(editingCapabilityStatus(paragraphStructureActionLabel('split'), 'PARAGRAPH_HAS_OBJECT')).toContain('문단 나눔(Enter)을 적용할 수 없습니다')
    expect(editingCapabilityStatus(paragraphStructureActionLabel('mergePrevious'), 'PARAGRAPH_HAS_OBJECT')).toContain('문단 병합(Backspace·Delete)을 적용할 수 없습니다')
    expect(paragraphStructureActionLabel('mergeNext')).toBe('문단 병합(Backspace·Delete)')
    expect(paragraphStructureActionLabel()).toBe('문단 나눔·병합')
  })

  test('표 셀 구조 제한과 stale selection 복구를 구체적으로 안내한다', () => {
    expect(editingCapabilityStatus('문단 나눔·병합', 'TABLE_CELL_STRUCTURE')).toBe(
      '현재 선택한 본문·표 셀 구조에는 문단 나눔·병합을 적용할 수 없습니다.'
    )
    expect(editingCapabilityStatus('글자 모양', 'EMPTY_PARAGRAPH')).toBe(
      '빈 문단에는 글자를 먼저 입력한 뒤 글자 모양을 적용할 수 있습니다.'
    )
    expect(editingSelectionProjectionStatus('COLLAPSED')).toContain('남아 있는 위치로 이동')
    expect(editingSelectionProjectionStatus('CLEARED')).toContain('다시 선택')
    expect(editingSelectionProjectionStatus('CURRENT')).toBeNull()
  })

  test('편집 엔진 timeout·crash·메모리 초과는 세션 종료로 안내하고 편집 모드를 닫게 한다', () => {
    const cases = [
      ['EDITING_ENGINE_TIMEOUT', '편집 시간 초과 · 편집 세션 종료 · '],
      ['EDITING_ENGINE_CRASHED', '편집 오류 · 편집 세션 종료 · '],
      ['EDITING_RESOURCE_EXHAUSTED', '편집 메모리 한도 초과 · 편집 세션 종료 · ']
    ] as const
    for (const [code, prefix] of cases) {
      const reason = transported({
        code,
        message: '보기 모드로 돌아갑니다.',
        recoverable: true,
        recovery: 'restart-session'
      })
      const status = editingErrorStatus('편집', reason)
      expect(status).toBe(`${prefix}보기 모드로 돌아갑니다.`)
      expect(editingStatusTone(status)).toBe('error')
      expect(editingErrorCode(reason)).toBe(code)
      expect(isEditingEngineFailure(reason)).toBe(true)
    }
    expect(isEditingEngineFailure(transported({
      code: 'EDITING_SESSION_EXPIRED',
      message: '편집 session이 종료되었습니다.',
      recoverable: true,
      recovery: 'restart-session'
    }))).toBe(false)
    expect(isEditingEngineFailure(new Error('IPC 실패'))).toBe(false)
  })
})
