# Muse 或 Gemini 的登入掉了：跳出視窗問要不要現在登入。按「是」就打開專用的登入視窗。
# 用法：notify-login.ps1 -Service muse|gemini [-Force]
#   沒有 -Force 時，同一家同一天只會跳一次。
# 2026-12-23：Muse 被登出，過了三個多小時、使用者自己來問才發現。
# Muse 的登入最多 30 天，網站定的、不會自動延長，所以只能掉了馬上提醒。
param(
    [Parameter(Mandatory = $true)][ValidateSet('muse', 'gemini')][string]$Service,
    [switch]$Force
)
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$name = @{ muse = 'Muse'; gemini = 'Gemini' }[$Service]

# 上一個視窗還開著就不要再疊一個
$lock = New-Object Threading.Mutex($false, "Local\AiUsageLogin-$Service")
$got = $false
try { $got = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $got = $true }
if (-not $got) { return }

$stateFile = Join-Path $here "notify-login-$Service.txt"
$today = (Get-Date).ToString('yyyy-MM-dd')
if (-not $Force -and (Test-Path $stateFile) -and ((Get-Content $stateFile -Raw).Trim() -eq $today)) { return }
Set-Content -Path $stateFile -Value $today -Encoding ASCII

$title = "$name 需要重新登入"
$text = "$name 被登出了，iPhone 小工具的 $name 額度停止更新。`n`n要現在登入嗎？`n（會打開專用的 Edge 視窗，登入後把那個視窗關掉就好）"

$logFile = Join-Path $here 'notify.log'
function Write-NotifyLog($msg) { Add-Content -Path $logFile -Value ((Get-Date -Format 'yyyy-MM-dd HH:mm:ss') + '  ' + $msg) -Encoding UTF8 }

Write-NotifyLog "顯示登入視窗：$title"
try {
    # 跟 notify-renew.ps1 一樣：預設按鈕是「否」、不搶焦點，避免打字時按到 Enter 就打開登入
    # （test-notify.ps1 會檢查這兩點，不要拿掉）
    Add-Type -Namespace AiUsage -Name Native -MemberDefinition @'
[DllImport("user32.dll", CharSet = CharSet.Unicode)]
public static extern int MessageBoxW(System.IntPtr hWnd, string text, string caption, uint type);
'@
    $MB_FLAGS = 0x4 -bor 0x30 -bor 0x100 -bor 0x40000
    $ret = [AiUsage.Native]::MessageBoxW([IntPtr]::Zero, $text, $title, $MB_FLAGS)
} catch {
    Write-NotifyLog ('ERROR ' + $_.Exception.Message)
    throw
}
# IDYES = 6, IDNO = 7
Write-NotifyLog ("使用者選擇（$name）：" + $(switch ($ret) { 6 { '是' } 7 { '否' } default { "其他($ret)" } }))

if ($ret -eq 6) {
    Start-Process powershell.exe -ArgumentList @('-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $here "$Service-login.ps1") + '"'))
}
