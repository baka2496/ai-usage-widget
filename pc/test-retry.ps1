# 測試：逾時會結束程式並寫成錯誤、哪些錯誤會重試、重試不會超過排程時間上限、不用很慢的背景工作。
# 用法：powershell -ExecutionPolicy Bypass -File pc\test-retry.ps1
# 2026-12-08：claude.exe 偶爾超過 90 秒沒回應（電腦記憶體只剩 0.8 GB），手機就顯示 ⚠。
# 實際原因之一：用 Start-Job 啟動時，光啟動背景工作就要 50 秒以上。

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'push-agy-usage.ps1')

$node = (Get-Command node).Source
$fail = 0
function Check($name, $ok) {
    $mark = if ($ok) { 'PASS' } else { 'FAIL' }
    Write-Output "$mark  $name"
    if (-not $ok) { $script:fail++ }
}
# 用 node 假裝成 CLI：等 $sec 秒後印出 $text
function Fake($sec, $text) {
    $js = "setTimeout(()=>process.stdout.write(Buffer.from('$([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($text)))','base64')),$($sec*1000))"
    return @{ exe = $node; args = '-e "' + $js + '"'; dir = $env:TEMP }
}

$JOB_TIMEOUT = 3
$t0 = Get-Date
$out = Invoke-UsageCommand (Fake 30 'late')
$sec = ((Get-Date) - $t0).TotalSeconds
Check "卡住 30 秒的程式 → 3 秒後就放棄（實際 $([math]::Round($sec,1)) 秒）" ($null -eq $out -and $sec -lt 8)

$claudeJson = '{"is_error":false,"local_command":"usage","result":"Current session: 23% used · resets Dec 9, 12:20am (Etc/GMT-8)\nCurrent week (all models): 32% used · resets Dec 13, 10am (Etc/GMT-8)"}'
$codexJson = '{"ok":true,"plan":"free","rows":[{"label":"每月","mins":43200,"used":100,"reset":"2026-12-16T08:38:27Z"}]}'

$script:fake = @{ claude = (Fake 30 $claudeJson) }
function Get-UsageCommand($kind, $cfg, $dir) { return $script:fake[$kind] }
$r = Invoke-Usage 'claude' $null $null
Check 'claude 卡住 → 錯誤寫「claude.exe 超過 3 秒沒有回應」' ($r.error -eq 'claude.exe 超過 3 秒沒有回應')

$script:fake = @{ claude = (Fake 0 $claudeJson); codex = (Fake 0 $codexJson) }
$t0 = Get-Date
$r = Invoke-Usage 'claude' $null $null
$sec = ((Get-Date) - $t0).TotalSeconds
Check "claude 正常 → 讀到 5 小時 23%、每週 32%（$([math]::Round($sec,1)) 秒）" ($r.value[0].used -eq 23 -and $r.value[1].used -eq 32 -and -not $r.error)
$r = Invoke-Usage 'codex' $null $null
Check 'codex 正常 → 讀到「每月」100%（中文沒變亂碼）' ($r.value.rows[0].used -eq 100 -and $r.value.rows[0].label -eq '每月')

Check '逾時 → 會重試' (Test-Retryable 'claude.exe 超過 90 秒沒有回應')
Check '讀不懂輸出 → 會重試' (Test-Retryable '讀不到 Claude 額度（輸出開頭：x）')
Check '登入過期 → 不重試（再試也沒用）' (-not (Test-Retryable 'Google 登入過期（執行 gemini-login.ps1 重新登入）'))
$JOB_TIMEOUT = 90
Check '才跑 60 秒 → 還有時間重試' (Test-RetryBudget 60)
Check '已經跑了 200 秒 → 不重試，免得被排程 5 分鐘上限砍掉、整次都沒上傳' (-not (Test-RetryBudget 200))

$src = Get-Content (Join-Path $PSScriptRoot 'push-agy-usage.ps1') -Raw -Encoding UTF8
Check '上傳程式沒有用 Start-Job（電腦忙時啟動要 50 秒以上）' (@($src -split "`n" | Where-Object { $_ -match 'Start-Job' -and $_ -notmatch '^\s*#' }).Count -eq 0)

if ($fail) { Write-Output "$fail 項失敗"; exit 1 } else { Write-Output '全部通過' }
