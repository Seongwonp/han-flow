param(
  [Parameter(Mandatory = $true)][string]$InputPath,
  [string]$SavePath = '',
  [string]$PdfPath = ''
)
# 한/글(HWPFrame.HwpObject COM)로 문서 하나를 연다. 쪽 수와 공백 아닌 글자 수를 재고, 원하면 HWPX(-SavePath)·PDF(-PdfPath)로
# 다른 이름 저장한다. 원본은 쓰지 않는다. 결과는 JSON 한 줄(본문 없음). 호출자(hancom_roundtrip.mjs)가 시간 제한과 process 정리를 맡는다.
$ErrorActionPreference = 'Stop'
$result = [ordered]@{ input = $InputPath; opened = $false; pages = -1; nonWhitespaceCharacters = -1; saved = $false; pdf = $false; error = '' }
$hwp = $null
try {
  $hwp = New-Object -ComObject HWPFrame.HwpObject
  try { [void]$hwp.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModule') } catch {}
  $hwp.XHwpWindows.Item(0).Visible = $false
  $format = if ($InputPath.ToLower().EndsWith('.hwpx')) { 'HWPX' } else { 'HWP' }
  $result.opened = [bool]$hwp.Open($InputPath, $format, 'forceopen:true;suspendpassword:true;versionwarning:false')
  if ($result.opened) {
    $result.pages = [int]$hwp.PageCount
    $text = [string]$hwp.GetTextFile('TEXT', '')
    $result.nonWhitespaceCharacters = ([regex]::Replace($text, '\s', '')).Length
    if ($SavePath) { $result.saved = [bool]$hwp.SaveAs($SavePath, 'HWPX', '') }
    if ($PdfPath) { $result.pdf = [bool]$hwp.SaveAs($PdfPath, 'PDF', '') }
  }
} catch {
  $result.error = $_.Exception.Message
} finally {
  if ($hwp) { try { [void]$hwp.Clear(1) } catch {}; try { $hwp.Quit() } catch {} }
}
Write-Output ($result | ConvertTo-Json -Compress)
