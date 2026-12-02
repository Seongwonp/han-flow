import { posix } from 'path'
import {
  convertedSaveConfirmation,
  convertedSaveDialogTitle,
  convertedSavedNotice
} from '../../src/main/editing_save_messages'

describe('변환본 저장 문구', () => {
  test('저장 뒤에는 .hwpx로 저장했고 원본 .hwp는 그대로라고 알린다', () => {
    const notice = convertedSavedNotice()
    expect(notice).toContain('.hwpx로 저장')
    expect(notice).toContain('원본 .hwp는 그대로')
    expect(notice).toContain('한/글에서 다른 이름으로 저장')
  })

  test('저장 확인 창은 권하는 이름과 같은 이름 파일이 이미 있을 수 있음을 알린다(R5)', () => {
    const confirmation = convertedSaveConfirmation('/docs/보고서.hwp', '손실 안내', posix)
    expect(confirmation.message).toBe('변환본을 새 .hwpx 파일로 저장합니다. 원본 .hwp는 바뀌지 않습니다.')
    const lines = confirmation.detail.split('\n')
    expect(lines[0]).toBe('원본: 보고서.hwp · 권하는 이름: 보고서.hwpx')
    expect(lines[1]).toContain('보고서.hwpx가 이미 있으면')
    expect(lines[1]).toContain('바꿀지 먼저 묻습니다')
    expect(lines[2]).toContain('다른 창에서 열려 있으면')
    expect(lines[lines.length - 1]).toBe('손실 안내')
  })

  test('저장 위치 창 제목은 .hwpx로 저장한다는 것을 밝힌다', () => {
    expect(convertedSaveDialogTitle()).toBe('변환본을 .hwpx로 저장 (원본 .hwp는 그대로)')
  })
})
