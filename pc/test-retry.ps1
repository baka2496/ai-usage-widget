# 測試：逾時會結束程式並寫成錯誤、哪些錯誤會重試、重試不會超過排程時間上限、不用很慢的背景工作。
# 用法：powershell -ExecutionPolicy Bypass -File pc\test-retry.ps1
# 2026-12-08：claude.exe 偶爾超過 90 秒沒回應（電腦記憶體只剩 0.8 GB），手機就顯示 ⚠。
# 實際原因之一：用 Start-Job 啟動時，光啟動背景工作就要 50 秒以上。

$ErrorActionPreference = 'Stop'
. (Join-Path $PSScriptRoot 'push-agy-usage.ps1')
# 下面測 claude.exe 的部分：先把額度 API 關掉（假裝失敗），才會走到 claude.exe
function Invoke-ClaudeApi($t) { throw '測試：API 關掉' }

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
Check "卡住 30 秒的程式 → 3 秒後就放棄、結束程式不超過保留的 $KILL_RESERVE 秒（實際 $([math]::Round($sec,1)) 秒）" ($null -eq $out -and $sec -lt (3 + $KILL_RESERVE))

$claudeJson = '{"is_error":false,"local_command":"usage","result":"Current session: 23% used · resets Dec 9, 12:20am (Etc/GMT-8)\nCurrent week (all models): 32% used · resets Dec 13, 10am (Etc/GMT-8)"}'
$codexJson = '{"ok":true,"plan":"free","rows":[{"label":"每月","mins":43200,"used":100,"reset":"2026-12-16T08:38:27Z"}]}'

$script:fake = @{ claude = (Fake 30 $claudeJson) }
function Get-UsageCommand($kind, $cfg, $dir) { return $script:fake[$kind] }
$r = Invoke-Usage 'claude' $null $null 16
Check 'claude（API 失敗後改用 claude.exe）卡住 → 錯誤寫「claude.exe 超過 16 秒（扣掉試 API 的時間）沒有回應」' ($r.error -match '^claude\.exe 超過 1[456] 秒沒有回應$')

$JOB_TIMEOUT = 60   # 電腦很忙時光啟動 node 就要 10 秒，正常情況的測試給足時間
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
Check '跑了 130 秒 → 不重試（90＋30＋60 會超過 5 分鐘）' (-not (Test-RetryBudget 130))
Check '已經跑了 200 秒 → 不重試，免得被排程 5 分鐘上限砍掉、整次都沒上傳' (-not (Test-RetryBudget 200))

# 2026-12-19：電腦很忙，五家各等 90 秒加起來超過 5 分鐘，整次被排程砍掉、什麼都沒上傳
Check '剛開始 → 每家最多等 90 秒' ((Get-StepTimeout 0) -eq 90)
Check '已經跑了 190 秒 → 只剩 20 秒可等（留 30 秒結束程式、60 秒上傳）' ((Get-StepTimeout 190) -eq 20)
Check '已經跑了 200 秒 → 不讀了，沿用上次資料' ((Get-StepTimeout 200) -eq 0)
$worst = 0; foreach ($i in 1..5) { $w = Get-StepTimeout $worst; if ($w -gt 0) { $worst += $w + $KILL_RESERVE } }
Check "五家全部卡住的最壞情況：$worst 秒後還有 60 秒上傳（不會超過 5 分鐘）" (($worst + 60) -le $TASK_LIMIT)
$r = Invoke-Usage 'claude' $null $null 0
Check '沒時間 → 不執行、寫「沒時間」、不重試' ($r.error -eq $NO_TIME -and -not (Test-Retryable $r.error))
$JOB_TIMEOUT = 3
$script:fake = @{ codex = (Fake 30 $codexJson) }
$r = Invoke-Usage 'codex' $null $null 2
Check '只剩 2 秒 → 錯誤寫「超過 2 秒」' ($r.error -eq 'Codex 超過 2 秒沒有回應')
$JOB_TIMEOUT = 90

$src = Get-Content (Join-Path $PSScriptRoot 'push-agy-usage.ps1') -Raw -Encoding UTF8
Check '結束卡住的程式失敗時不會讓整次中斷（taskkill 包在 try 裡）' ($src -match '(?s)try \{\s*\$ErrorActionPreference = .Continue.\s*\$k = New-Object Diagnostics.ProcessStartInfo .taskkill\.exe.' -and $src -match 'WaitForExit\(10000\)')
Check '順序：Claude、Gemini 排最前面（時間不夠時先保住它們）' ($src.IndexOf("`$kinds += 'claude'") -lt $src.IndexOf("`$kinds += 'agy'") -and $src.IndexOf("`$kinds += 'gemini'") -lt $src.IndexOf("`$kinds += 'agy'"))
Check '上傳程式沒有用 Start-Job（電腦忙時啟動要 50 秒以上）' (@($src -split "`n" | Where-Object { $_ -match 'Start-Job' -and $_ -notmatch '^\s*#' }).Count -eq 0)

# 同時只能跑一份：真的開兩份，第二份要馬上跳過
$ps = (Get-Command powershell).Source
$m = New-Object Threading.Mutex($false, 'Global\AiUsageWidgetPush')
$own = $false; try { $own = $m.WaitOne(0) } catch [Threading.AbandonedMutexException] { $own = $true }   # 排程正在跑的話，鎖在它手上也一樣
$tmpLog = Join-Path $env:TEMP 'push-lock-test'
New-Item -ItemType Directory -Force $tmpLog | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'push-agy-usage.ps1') $tmpLog -Force
$t0 = Get-Date
$null = & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $tmpLog 'push-agy-usage.ps1')
$sec = ((Get-Date) - $t0).TotalSeconds
if ($own) { $m.ReleaseMutex() }
$logText = Get-Content (Join-Path $tmpLog 'push.log') -Raw -Encoding UTF8
Check "已經有一份在跑 → 新的一份寫 SKIP 並馬上結束（$([math]::Round($sec,1)) 秒，沒去讀任何一家）" ($logText -match 'SKIP 上一次還在跑' -and $logText -notmatch 'ERROR')
Remove-Item (Join-Path $tmpLog 'push.log'); Remove-Item (Join-Path $tmpLog 'push-agy-usage.ps1')

# ---------- Claude 額度 API（2026-12-19：claude.exe 要 711 秒才回答，改成先問 API）----------
$apiJson = '{"five_hour":{"utilization":28.0,"resets_at":"2026-12-18T20:30:00+00:00"},"seven_day":{"utilization":59.0,"resets_at":"2026-12-20T14:00:00+00:00"},"limits":[{"kind":"session","group":"session","percent":28,"resets_at":"2026-12-18T20:30:00+00:00","scope":null},{"kind":"weekly_all","group":"weekly","percent":59,"resets_at":"2026-12-20T14:00:00+00:00","scope":null}]}'
$rows = Get-ClaudeApiRows ($apiJson | ConvertFrom-Json)
Check 'API 回應 → 5 小時 28%（台灣 04:30 重設）、每週 59%（12/20 22:00 重設）' ($rows.Count -eq 2 -and $rows[0].kind -eq 'session' -and $rows[0].used -eq 28 -and $rows[0].reset -eq '2026-12-18T20:30:00Z' -and $rows[1].kind -eq 'weekly_all' -and $rows[1].used -eq 59 -and $rows[1].reset -eq '2026-12-20T14:00:00Z')
$rows = Get-ClaudeApiRows ('{"five_hour":{"utilization":10,"resets_at":"2026-12-18T20:30:00+00:00"},"seven_day":{"utilization":20,"resets_at":null}}' | ConvertFrom-Json)
Check 'API 沒有 limits 時改讀 five_hour / seven_day' ($rows.Count -eq 2 -and $rows[0].used -eq 10 -and $rows[1].used -eq 20 -and $null -eq $rows[1].reset)
$bad = $false; try { Get-ClaudeApiRows ('{"limits":[]}' | ConvertFrom-Json) | Out-Null } catch { $bad = $true }
Check 'API 回應裡沒有額度 → 當成失敗（會改用 claude.exe）' $bad
$script:apiRows = Get-ClaudeApiRows ($apiJson | ConvertFrom-Json)
function Invoke-ClaudeApi($t) { return , $script:apiRows }
$script:fake = @{ claude = (Fake 30 'should-not-run') }
$t0 = Get-Date
$r = Invoke-Usage 'claude' $null $null 90
$sec = ((Get-Date) - $t0).TotalSeconds
Check "API 成功 → 直接用，不啟動 claude.exe（$([math]::Round($sec,1)) 秒）" ($r.value[0].used -eq 28 -and -not $r.error -and $sec -lt 5)
function Invoke-ClaudeApi($t) { throw '401' }
$script:fake = @{ claude = (Fake 0 $claudeJson) }
$JOB_TIMEOUT = 60
$r = Invoke-Usage 'claude' $null $null 60
Check 'API 失敗 → 改用 claude.exe 讀到 23%' ($r.value[0].used -eq 23 -and -not $r.error -and $script:claudeApiErr -eq '401')
$JOB_TIMEOUT = 90
Check 'Gemini 剛開始可以等 180 秒（Claude 省下的時間給它）' ((Get-StepTimeout 0 'gemini') -eq 180)
Check 'Gemini 也不能超過剩下的時間（Claude 用了 20 秒 → 最多 180；用了 150 秒 → 只剩 60）' ((Get-StepTimeout 20 'gemini') -eq 180 -and (Get-StepTimeout 150 'gemini') -eq 60)

Check '上傳程式一開始就把自己調成一般優先權（排程預設低於一般，CPU 滿載時分不到 CPU）' ($src.Contains("(Get-Process -Id `$PID).PriorityClass = 'Normal'"))
Check '時間從 PowerShell 啟動那一刻算' ($src -match '\$startedAt = try \{ \(Get-Process -Id \$PID\)\.StartTime')
$inst = Get-Content (Join-Path $PSScriptRoot 'install.ps1') -Raw -Encoding UTF8
Check '安裝程式把排程設成一般優先權（-Priority 4）' ($inst -match '-Priority 4')

Check 'Gist 上傳失敗會再試一次，並把原因寫進記錄' ($src -match 'foreach \(\$try in 1, 2\)' -and $src -match 'gh gist edit 失敗 \(exit \$ghExit\)：\$ghOut')
foreach ($r in 'read-gemini-usage.js', 'read-muse-usage.js') {
    $js = Get-Content (Join-Path $PSScriptRoot $r) -Raw -Encoding UTF8
    Check "$r 等 Edge 啟動 60 秒（電腦忙時 20 秒不夠）" ($js -match 'const EDGE_START_MS = 60000;' -and $js -match 'waitPort\(profile, EDGE_START_MS\)')
}

if ($fail) { Write-Output "$fail 項失敗"; exit 1 } else { Write-Output '全部通過' }
