import { win32 } from 'path'
import { hwpConversionNoticeDialog } from '../../src/main/hwp_conversion_messages'

describe('.hwp 변환 편집 안내', () => {
  test('원본은 바뀌지 않고 <이름>.hwpx로 저장한다고 알리며 [변환해 편집][취소]를 둔다', () => {
    const dialog = hwpConversionNoticeDialog('C:\\문서\\2026 예산(안).hwp', win32)
    expect(dialog.message).toBe('이 문서는 HWPX로 바꿔서 편집합니다. 원본 .hwp는 바뀌지 않습니다.')
    expect(dialog.detail).toContain('원본: 2026 예산(안).hwp')
    expect(dialog.detail).toContain('저장하면 2026 예산(안).hwpx로 따로 저장합니다.')
    expect(dialog.buttons).toEqual(['변환해 편집', '취소'])
    expect(dialog.defaultId).toBe(0)
    expect(dialog.cancelId).toBe(1)
  })

  test('경로를 모르면 이름 없이 안내한다', () => {
    const dialog = hwpConversionNoticeDialog(undefined)
    expect(dialog.detail).not.toContain('원본:')
    expect(dialog.detail).toContain('<이름>.hwpx')
  })
})
