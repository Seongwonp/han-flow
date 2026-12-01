param([Parameter(Mandatory = $true)][string]$JobsPath)
# 한/글(HWPFrame.HwpObject COM) 하나로 여러 문서를 차례로 연다. 한/글의 파일 접근 확인 창은 process마다 묻기 때문에, 한 process로 돌면
# 처음 한 번만 허용하면 된다. 작업마다 쪽 수·공백 아닌 글자 수를 재고, 원하면 HWPX(save)·PDF(pdf)로 다른 이름 저장한다. 원본은 쓰지 않는다.
# 입력: [{ "input": "...", "save": "...", "pdf": "..." }] JSON 파일(UTF-8). 출력: 작업마다 JSON 한 줄(본문 없음).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$jobs = Get-Content -LiteralPath $JobsPath -Raw -Encoding UTF8 | ConvertFrom-Json
$hwp = New-Object -ComObject HWPFrame.HwpObject
try { [void]$hwp.RegisterModule('FilePathCheckDLL', 'FilePathCheckerModule') } catch {}
$hwp.XHwpWindows.Item(0).Visible = $false
$index = 0
foreach ($job in $jobs) {
  $result = [ordered]@{ index = $index; opened = $false; pages = -1; nonWhitespaceCharacters = -1; textSha256 = ''; saved = $false; pdf = $false; error = '' }
  try {
    $format = if ($job.input.ToLower().EndsWith('.hwpx')) { 'HWPX' } else { 'HWP' }
    $result.opened = [bool]$hwp.Open($job.input, $format, 'forceopen:true;suspendpassword:true;versionwarning:false')
    if ($result.opened) {
      $result.pages = [int]$hwp.PageCount
      $text = [string]$hwp.GetTextFile('TEXT', '')
      $compact = [regex]::Replace($text, '\s', '')
      $result.nonWhitespaceCharacters = $compact.Length
      # 본문 대신 공백을 뺀 한/글 텍스트의 SHA-256만 남겨 두 파일을 한/글이 같은 글로 읽는지 비교한다.
      $sha = [System.Security.Cryptography.SHA256]::Create()
      $result.textSha256 = ([System.BitConverter]::ToString($sha.ComputeHash([System.Text.Encoding]::UTF8.GetBytes($compact)))).Replace('-', '').ToLower()
      if ($job.save) { $result.saved = [bool]$hwp.SaveAs($job.save, 'HWPX', '') }
      if ($job.pdf) { $result.pdf = [bool]$hwp.SaveAs($job.pdf, 'PDF', '') }
    }
  } catch {
    $result.error = $_.Exception.Message
  } finally {
    try { [void]$hwp.Clear(1) } catch {}
  }
  Write-Output ($result | ConvertTo-Json -Compress)
  [Console]::Out.Flush()
  $index += 1
}
try { $hwp.Quit() } catch {}
