param([Parameter(Mandatory = $true)][string]$JobsPath)
# 한/글(HWPFrame.HwpObject COM) 하나로 표 행·열 동작 작업을 차례로 한다(파일 접근 확인 창은 process마다 한 번).
# 작업마다: 열기 → 본문 n번째 표(HeadCtrl 순서, CtrlID 'tbl')의 첫 셀로 들어가기(GetAnchorPos → SetPosBySet → FindCtrl →
# ShapeObjTableSelCell → Cancel) → 첫 셀 list id + 셀 순번으로 SetPos → 상태 표시줄(KeyIndicator) 셀 주소가 기대와 같은지 확인
# (다르면 TableRightCell/TableLowerCell로 걸어서 찾는다) → 기대 글(label)이 있으면 셀 블록 글과 비교 → 표 동작(HAction.Run) → HWPX 저장.
# 입력: [{ "input", "save", "table", "ordinal", "address", "label"?, "action" }] JSON(UTF-8). 출력: 작업마다 JSON 한 줄(셀 주소·성공 여부만, 본문 없음).
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$jobs = Get-Content -LiteralPath $JobsPath -Raw -Encoding UTF8 | ConvertFrom-Json
$allowed = @('TableInsertUpperRow', 'TableInsertLowerRow', 'TableInsertLeftColumn', 'TableInsertRightColumn', 'TableDeleteRow', 'TableDeleteColumn')
$hwp = New-Object -ComObject HWPFrame.HwpObject
$hwp.XHwpWindows.Item(0).Visible = $false
# 숨은 창에서 뜬 확인 창이 멈추지 않도록 자동으로 누른다: 확인(0x1), 확인/취소 → 확인(0x10), 예/아니오/취소 → 예(0x1000), 예/아니오 → 예(0x10000).
$messageBoxMode = 0x11011
try { [void]$hwp.SetMessageBoxMode($messageBoxMode) } catch {}

# COM [out] 인자를 받는 method(KeyIndicator·GetPos)를 IDispatch로 부른다. 인자 배열을 고쳐 돌려준다.
function Invoke-HwpByRef([object]$target, [string]$name, [object[]]$values) {
  $base = if ($target -is [System.Management.Automation.PSObject]) { $target.psobject.BaseObject } else { $target }
  # Hancom은 VARIANT* 인자를 바라므로 VariantWrapper로 감싸 VT_VARIANT|VT_BYREF로 넘긴다.
  for ($i = 0; $i -lt $values.Count; $i++) { $values[$i] = New-Object System.Runtime.InteropServices.VariantWrapper($values[$i]) }
  $modifier = New-Object System.Reflection.ParameterModifier($values.Count)
  for ($i = 0; $i -lt $values.Count; $i++) { $modifier[$i] = $true }
  [void][System.__ComObject].InvokeMember($name, [System.Reflection.BindingFlags]::InvokeMethod, $null, $base, $values, [System.Reflection.ParameterModifier[]]@($modifier), $null, $null)
  return , $values
}

# 상태 표시줄 셀 주소("(B2): ..." → "B2"). 표 밖이면 ''.
function Get-CellAddress {
  try {
  $values = Invoke-HwpByRef $hwp 'KeyIndicator' @([int]0, [int]0, [int]0, [int]0, [int]0, [int]0, [int]0, [string]'')
  $name = [string]$values[7]
  $match = [regex]::Match($name, '^\(([A-Z]+[0-9]+)\)')
  if ($match.Success) { return $match.Groups[1].Value }
  return ''
  } catch { return '?' }
}

function Get-ListId {
  # GetPosBySet은 [out] 인자 없이 위치 ParameterSet을 돌려준다.
  $set = $hwp.GetPosBySet()
  return [int]$set.Item('List')
}

function Find-Table([int]$index) {
  $ctrl = $hwp.HeadCtrl
  $seen = 0
  while ($ctrl) {
    if ([string]$ctrl.CtrlID -eq 'tbl') {
      if ($seen -eq $index) { return $ctrl }
      $seen += 1
    }
    $ctrl = $ctrl.Next
  }
  return $null
}

$index = 0
foreach ($job in $jobs) {
  $result = [ordered]@{
    index = $index; opened = $false; tableFound = $false; firstAddress = ''; firstList = -1; caretAddress = ''; caretMethod = ''
    caretOk = $false; labelChecked = $false; labelOk = $false; actionOk = $false; saved = $false; visited = @(); error = ''
  }
  try {
    if ($allowed -notcontains [string]$job.action) { throw "unknown action $($job.action)" }
    $format = if ($job.input.ToLower().EndsWith('.hwpx')) { 'HWPX' } else { 'HWP' }
    $result.opened = [bool]$hwp.Open($job.input, $format, 'forceopen:true;suspendpassword:true;versionwarning:false')
    if (-not $result.opened) { throw 'open failed' }
    $ctrl = Find-Table ([int]$job.table)
    if (-not $ctrl) { throw 'table not found' }
    $result.tableFound = $true
    [void]$hwp.SetPosBySet($ctrl.GetAnchorPos(0))
    [void]$hwp.FindCtrl()
    [void]$hwp.HAction.Run('ShapeObjTableSelCell')
    [void]$hwp.HAction.Run('Cancel')
    $result.firstAddress = Get-CellAddress
    $result.firstList = Get-ListId
    # KeyIndicator([out] 인자)는 PowerShell에서 DISP_E_TYPEMISMATCH가 나므로 셀 주소 대신 셀 글(label)로 caret을 확인한다.
    # 셀 list id는 첫 셀 id 근처에 있다고 보고, 순번 자리를 먼저 보고 아니면 첫 셀부터 차례로 본다.
    $target = [string]$job.address
    $result.caretMethod = 'label'
    $result.caretOk = $false
    $candidates = @($result.firstList + [int]$job.ordinal) + @(0..80 | ForEach-Object { $result.firstList + $_ })
    foreach ($list in $candidates) {
      if (-not [bool]$hwp.SetPos($list, 0, 0)) { continue }
      # TableCellBlock은 표 전체 글을 돌려주므로 셀 첫 문단 끝까지 선택해 읽는다.
      [void]$hwp.HAction.Run('MoveSelParaEnd')
      $text = [string]$hwp.GetTextFile('TEXT', 'saveblock:true')
      [void]$hwp.HAction.Run('Cancel')
      if ([regex]::Replace($text, '\s', '') -eq [string]$job.label) {
        [void]$hwp.SetPos($list, 0, 0)
        $result.caretList = $list
        $result.caretOk = $true
        $result.labelChecked = $true
        $result.labelOk = $true
        break
      }
    }
    if (-not $result.caretOk) { throw "caret not at $target (label)" }
    $result.actionOk = [bool]$hwp.HAction.Run([string]$job.action)
    if ($job.save) { $result.saved = [bool]$hwp.SaveAs($job.save, 'HWPX', '') }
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
