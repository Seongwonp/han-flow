import * as nodePath from 'path'

/**
 * 보기 중인 `.hwp`를 편집하려 할 때 한 번 보여 주는 안내(장기 계획 6.1 2단계). 확인을 겸한다(Q6: 문서를 열 때마다 한 번).
 * 원본 `.hwp`에는 쓰지 않고, 저장은 `<이름>.hwpx` Save As뿐이라는 것을 알린다.
 */
export function hwpConversionNoticeDialog(
  originalPath: string | undefined,
  pathApi: Pick<typeof nodePath, 'basename' | 'extname'> = nodePath
): Electron.MessageBoxOptions & { buttons: string[]; defaultId: number; cancelId: number } {
  const name = originalPath ? pathApi.basename(originalPath) : ''
  const stem = originalPath ? pathApi.basename(originalPath, pathApi.extname(originalPath)) : ''
  const saveName = stem ? `${stem}.hwpx` : '<이름>.hwpx'
  return {
    type: 'info',
    title: 'HWPX로 변환해 편집',
    message: '이 문서는 HWPX로 바꿔서 편집합니다. 원본 .hwp는 바뀌지 않습니다.',
    detail: [
      name ? `원본: ${name}` : undefined,
      `저장하면 ${saveName}로 따로 저장합니다. .hwp로 저장하는 기능은 없습니다.`,
      '변환한 뒤 글자·쪽 수를 점검하고, 내용이 빠질 것 같으면 편집을 열지 않습니다.'
    ].filter(Boolean).join('\n'),
    buttons: ['변환해 편집', '취소'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }
}
