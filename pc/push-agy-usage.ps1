# 讀取 Antigravity CLI (agy) 和 Claude Code CLI 的額度，上傳到私密 Gist 給 iPhone 小工具讀取。
# 由「工作排程器」每 15 分鐘執行一次（透過 run-hidden.vbs，不會跳出視窗）。
# `agy -p /usage` 和 `claude -p /usage` 都是內建指令，不會呼叫模型、不花 token。

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$logFile = Join-Path $here 'push.log'

function Write-Log($msg) {
    $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $msg
    Add-Content -Path $logFile -Value $line -Encoding UTF8
    $all = @(Get-Content $logFile -Encoding UTF8)
    if ($all.Count -gt 300) { $all[-300..-1] | Set-Content $logFile -Encoding UTF8 }
}

# ---------- 讀取四家，失敗的在時間允許時再試一次 ----------
# 2026-12-08：claude.exe 偶爾超過 90 秒沒回應（平常 10～15 秒；當時電腦記憶體只剩 0.8 GB、CPU 100%），
# 一次失敗手機就顯示 ⚠。現在失敗的會再讀一次，但整次執行不會超過工作排程的 5 分鐘上限。
$JOB_TIMEOUT = 90

# 要執行的程式和參數。直接啟動程式，不用 PowerShell 背景工作（Start-Job）：
# 電腦很忙時光是啟動一個背景工作就要 50 秒以上（2026-12-08 實測），等於吃掉大半的 90 秒。
function Get-UsageCommand($kind, $cfg, $dir) {
    $q = { param($s) '"' + $s + '"' }
    switch ($kind) {
        'agy'    { return @{ exe = $cfg.agy_path; args = '-p /usage --output-format json'; dir = $dir } }
        'claude' { return @{ exe = $cfg.claude_path; args = '-p /usage --output-format json'; dir = $dir } }
        'gemini' { return @{ exe = $cfg.node_path; args = ((& $q (Join-Path $here 'read-gemini-usage.js')), (& $q $cfg.edge_path), (& $q $cfg.gemini_profile)) -join ' '; dir = $here } }
        'codex'  { return @{ exe = $cfg.node_path; args = ((& $q (Join-Path $here 'read-codex-usage.js')), (& $q $cfg.codex_js)) -join ' '; dir = $here } }
        'muse'   { return @{ exe = $cfg.node_path; args = ((& $q (Join-Path $here 'read-muse-usage.js')), (& $q $cfg.edge_path), (& $q $cfg.gemini_profile)) -join ' '; dir = $here } }
        # Gemini＋Muse 一起讀：只開一次 Edge、兩個分頁同時讀
        'edge'   { return @{ exe = $cfg.node_path; args = (@((& $q (Join-Path $here 'read-edge-usage.js')), (& $q $cfg.edge_path), (& $q $cfg.gemini_profile)) + @(if ($script:edgeMuse) { '--muse' })) -join ' '; dir = $here } }
    }
}

# 執行程式，最多等 $JOB_TIMEOUT 秒；逾時就連同它開的子程式一起結束。回傳標準輸出（文字），逾時回傳 $null
# 啟動程式（不等它），回傳 @{ p; out; started }。好幾家可以同時跑
function Start-UsageCommand($cmd) {
    $psi = New-Object Diagnostics.ProcessStartInfo
    $psi.FileName = $cmd.exe
    $psi.Arguments = $cmd.args
    $psi.WorkingDirectory = $cmd.dir
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = New-Object Text.UTF8Encoding $false
    $psi.EnvironmentVariables['AGY_CLI_DISABLE_AUTO_UPDATE'] = 'true'
    $psi.EnvironmentVariables['DISABLE_AUTOUPDATER'] = '1'
    $started = Get-Date
    $p = [Diagnostics.Process]::Start($psi)
    $stdout = $p.StandardOutput.ReadToEndAsync()
    $null = $p.StandardError.ReadToEndAsync()   # 不讀的話錯誤訊息塞滿時程式會卡住
    return @{ p = $p; out = $stdout; started = $started }
}

# 最多再等 $timeoutSec 秒；逾時就連同它開的子程式一起結束，回傳 $null
function Wait-UsageCommand($h, $timeoutSec) {
    $p = $h.p
    if (-not $p.WaitForExit([int]([Math]::Max(0, $timeoutSec) * 1000))) {
        # 結束失敗（例如「處理程序無法終止」）不能讓整次執行中斷、什麼都沒上傳（2026-12-18 20:50、12-19 01:10 發生過）
        # taskkill 自己在電腦很忙時也可能要很久：最多等 10 秒，不能吃掉上傳的時間
        try {
            $ErrorActionPreference = 'Continue'
            $k = New-Object Diagnostics.ProcessStartInfo 'taskkill.exe', "/T /F /PID $($p.Id)"
            $k.UseShellExecute = $false; $k.CreateNoWindow = $true
            $k.RedirectStandardOutput = $true; $k.RedirectStandardError = $true
            $kp = [Diagnostics.Process]::Start($k)
            $null = $kp.WaitForExit(10000)
            try { $p.Kill() } catch {}
        } catch {}
        return $null
    }
    $p.WaitForExit()
    return $h.out.Result
}

function Invoke-UsageCommand($cmd, $timeoutSec = $JOB_TIMEOUT) { return Wait-UsageCommand (Start-UsageCommand $cmd) $timeoutSec }

$JOB_NAME = @{ agy = 'agy.exe'; claude = 'claude.exe'; gemini = 'Gemini 用量頁'; codex = 'Codex'; muse = 'Muse 設定頁'; edge = 'Gemini／Muse 網頁' }

# read-edge-usage.js 的輸出（{gemini:{…}, muse:{…}}）→ 兩家各自的 @{ value; error }
function Split-EdgeResult($raw, $timeoutSec) {
    if ($null -eq $raw) { $e = @{ value = $null; error = "$($JOB_NAME['edge']) 超過 $([int]$timeoutSec) 秒沒有回應" }; return @{ gemini = $e; muse = $e } }
    try { $j = $raw | ConvertFrom-Json } catch { $e = @{ value = $null; error = '讀 Gemini／Muse 網頁的輸出不是 JSON：' + $raw.Substring(0, [Math]::Min(200, $raw.Length)) }; return @{ gemini = $e; muse = $e } }
    $out = @{}
    foreach ($k in 'gemini', 'muse') {
        if ($null -eq $j.$k) { $out[$k] = $null; continue }
        $out[$k] = ConvertFrom-UsageRaw $k ($j.$k | ConvertTo-Json -Depth 8 -Compress) $timeoutSec
    }
    return $out
}

# 讀一家：回傳 @{ value; error }
function Invoke-Usage($kind, $cfg, $dir, $timeoutSec = $JOB_TIMEOUT) {
    if ($timeoutSec -le 0) { return @{ value = $null; error = $NO_TIME } }
    if ($kind -eq 'claude') {
        $t0 = Get-Date
        try { return @{ value = (Invoke-ClaudeApi $timeoutSec); error = $null; via = 'api' } }
        catch { $script:claudeApiErr = $_.Exception.Message }
        $timeoutSec -= ((Get-Date) - $t0).TotalSeconds
        if ($timeoutSec -lt 15) { return @{ value = $null; error = "額度 API 失敗（$script:claudeApiErr），也沒時間改用 claude.exe" } }
    }
    $raw = Invoke-UsageCommand (Get-UsageCommand $kind $cfg $dir) $timeoutSec
    return ConvertFrom-UsageRaw $kind $raw $timeoutSec
}

# 程式的輸出 → @{ value; error }（$raw 是 $null 表示逾時）
function ConvertFrom-UsageRaw($kind, $raw, $timeoutSec) {
    if ($null -eq $raw) { return @{ value = $null; error = "$($JOB_NAME[$kind]) 超過 $([int]$timeoutSec) 秒沒有回應" } }
    try {
        $v = switch ($kind) {
            'agy'    { Get-AgyUsage (ConvertFrom-CliJson $raw) }
            'claude' { Get-ClaudeUsage (ConvertFrom-CliJson $raw) }
            'gemini' { Get-GeminiAppUsage $raw }
            'codex'  { Get-CodexUsage $raw }
            'muse'   { Get-MuseUsage $raw }
        }
        return @{ value = $v; error = $null }
    } catch { return @{ value = $null; error = $_.Exception.Message } }
}

function ConvertFrom-CliJson($raw) {
    try { return ($raw | ConvertFrom-Json) } catch { throw ('輸出不是 JSON：' + $raw.Substring(0, [Math]::Min(200, $raw.Length))) }
}

# 登入過期這類錯誤再試也沒用，其他（逾時、讀不懂）再試一次
function Test-Retryable($msg) { return -not ($msg -match '登入|沒有設定|沒時間') }

# 工作排程 5 分鐘（300 秒）會強制結束；重試最多 $JOB_TIMEOUT 秒，再留 60 秒給上傳 Gist
$TASK_LIMIT = 300
function Test-RetryBudget($elapsedSec) { return ($elapsedSec + $JOB_TIMEOUT + $KILL_RESERVE + 60) -le $TASK_LIMIT }

# 第一輪每一家能等多久：最多 $JOB_TIMEOUT 秒，但整次加起來一定要留 60 秒上傳。
# 2026-12-19 01:35、01:47：電腦 CPU 100%，五家各等 90 秒加起來超過 5 分鐘，排程把整次砍掉，
# 連已經讀到的 Claude、Gemini 都沒上傳，手機就一直停在舊資料。剩不到 15 秒就跳過，沿用上次資料。
# 逾時後結束程式：taskkill 最多等 10 秒，但電腦很忙時光啟動 taskkill 也要好幾秒（實測 18～24 秒），保留 30 秒
$KILL_RESERVE = 30
$NO_TIME = '電腦太忙，這次沒時間讀（沿用上次資料）'
# Gemini 要開一個看不見的 Edge 讀網頁，電腦很忙時要 100 秒以上（2026-12-19 實測 >90 秒）。
# Claude 改用額度 API 只要幾秒，省下的時間給 Gemini 多等一點。
$KIND_TIMEOUT = @{ gemini = 180; edge = 200 }
function Get-StepTimeout($elapsedSec, $kind = $null) {
    $left = $TASK_LIMIT - 60 - $KILL_RESERVE - $elapsedSec
    if ($left -lt 15) { return 0 }
    $max = if ($kind -and $KIND_TIMEOUT.ContainsKey($kind)) { $KIND_TIMEOUT[$kind] } else { $JOB_TIMEOUT }
    return [Math]::Min($max, $left)
}
# 同時跑的程式還能再等幾秒：它自己的上限扣掉已經跑的時間，也不能超過整次的期限
function Get-WaitTimeout($procStarted, $kind, $elapsedSec) {
    $max = if ($KIND_TIMEOUT.ContainsKey($kind)) { $KIND_TIMEOUT[$kind] } else { $JOB_TIMEOUT }
    $own = $max - ((Get-Date) - $procStarted).TotalSeconds
    $left = $TASK_LIMIT - 60 - $KILL_RESERVE - $elapsedSec
    return [Math]::Max(0, [Math]::Min($own, $left))
}

# ---------- Antigravity ----------
function Get-AgyUsage($j) {
    if ($j.status -ne 'SUCCESS' -or $j.command.name -ne 'usage' -or -not $j.command.data.groups) {
        throw 'agy 回傳格式不對（在終端機執行 agy 重新登入）'
    }
    $groups = @()
    foreach ($g in $j.command.data.groups) {
        $buckets = @()
        foreach ($b in $g.buckets) {
            $buckets += [ordered]@{
                id        = [string]$b.id
                window    = [string]$b.window
                remaining = [double]$b.remaining_fraction
                reset     = [string]$b.reset_time
                # 例如每週額度用完時，5 小時限制會變成 disabled（暫不適用），不能當成「剩 100%」
                disabled  = [bool]$b.disabled
            }
        }
        $groups += [ordered]@{ name = [string]$g.name; buckets = $buckets }
    }
    return , $groups
}

# ---------- Claude ----------
$months = @{ Jan=1; Feb=2; Mar=3; Apr=4; May=5; Jun=6; Jul=7; Aug=8; Sep=9; Oct=10; Nov=11; Dec=12 }

# "Nov 10, 10:30pm" + "Etc/GMT-8" → ISO UTC 字串
function Convert-ClaudeReset($text, $tz) {
    if ($text -notmatch '^([A-Z][a-z]{2}) (\d{1,2}),? (\d{1,2})(?::(\d{2}))?\s*(am|pm)$') { return $null }
    $mon = $months[$Matches[1]]; if (-not $mon) { return $null }
    $day = [int]$Matches[2]; $h = [int]$Matches[3] % 12; if ($Matches[5] -eq 'pm') { $h += 12 }
    $min = if ($Matches[4]) { [int]$Matches[4] } else { 0 }
    if ($tz -match '^Etc/GMT([+-])(\d{1,2})$') {
        # Etc/GMT-8 代表 UTC+8（符號相反）
        $offset = [TimeSpan]::FromHours([int]$Matches[2] * $(if ($Matches[1] -eq '-') { 1 } else { -1 }))
    } else {
        $offset = [TimeZoneInfo]::Local.BaseUtcOffset
    }
    $now = [DateTimeOffset]::UtcNow
    $dt = New-Object DateTimeOffset ($now.Year, $mon, $day, $h, $min, 0, $offset)
    if ($dt -lt $now.AddDays(-2)) { $dt = $dt.AddYears(1) }
    return $dt.UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ssZ')
}

# ---------- Claude：先直接問額度 API（2 秒），不行才啟動 claude.exe ----------
# 2026-12-19：電腦開了三十幾個 Claude Code 工作階段、CPU 100%，claude.exe -p /usage 要 711 秒（約 12 分鐘）才回答，
# 工作排程只有 5 分鐘，Claude 額度就一直沒更新。改成用這台電腦上 Claude Code 自己的登入，直接問 Anthropic 的額度 API：
# 跟 /usage 拿的是同一份資料，不用啟動 claude.exe，電腦再忙也只要幾秒。登入只在這裡讀，不另外存、不上傳。
$CLAUDE_CRED = Join-Path $env:USERPROFILE '.claude\.credentials.json'
function ConvertTo-UtcText($v) {
    if (-not $v) { return $null }
    if ($v -is [DateTime]) { return $v.ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ') }
    return [DateTimeOffset]::Parse([string]$v, [Globalization.CultureInfo]::InvariantCulture).UtcDateTime.ToString('yyyy-MM-ddTHH:mm:ssZ')
}
# 額度 API 的回應 → 跟 /usage 一樣的列（kind、model、used、reset）
function Get-ClaudeApiRows($j) {
    $rows = @()
    foreach ($l in @($j.limits)) {
        if (-not $l -or $null -eq $l.percent) { continue }
        $kind = if ($l.kind -eq 'session' -or $l.kind -eq 'weekly_all') { [string]$l.kind } elseif ($l.group -eq 'weekly') { 'weekly_model' } else { continue }
        $rows += [ordered]@{
            kind  = $kind
            model = $(if ($kind -eq 'weekly_model') { $(if ($l.scope) { [string]$l.scope } else { [string]$l.kind }) } else { $null })
            used  = [double]$l.percent
            reset = (ConvertTo-UtcText $l.resets_at)
        }
    }
    # 舊格式（沒有 limits 時）：five_hour / seven_day
    if ($rows.Count -eq 0) {
        foreach ($p in @(@('five_hour', 'session'), @('seven_day', 'weekly_all'))) {
            $w = $j.($p[0])
            if ($w -and $null -ne $w.utilization) { $rows += [ordered]@{ kind = $p[1]; model = $null; used = [double]$w.utilization; reset = (ConvertTo-UtcText $w.resets_at) } }
        }
    }
    if ($rows.Count -eq 0) { throw '額度 API 的回應裡沒有 Claude 額度' }
    return , $rows
}
function Invoke-ClaudeApi($timeoutSec) {
    if (-not (Test-Path $CLAUDE_CRED)) { throw '找不到 Claude Code 的登入檔' }
    $o = (Get-Content $CLAUDE_CRED -Raw -Encoding UTF8 | ConvertFrom-Json).claudeAiOauth
    if (-not $o -or -not $o.accessToken) { throw 'Claude Code 登入檔裡沒有登入資料' }
    if ($o.expiresAt -and [DateTimeOffset]::FromUnixTimeMilliseconds([int64]$o.expiresAt) -lt [DateTimeOffset]::UtcNow.AddMinutes(1)) { throw 'Claude Code 的登入暫時過期（開著的 Claude Code 會自己更新）' }
    $r = Invoke-RestMethod -Uri 'https://api.anthropic.com/api/oauth/usage' -TimeoutSec ([int][Math]::Max(5, [Math]::Min(30, $timeoutSec))) -Headers @{
        Authorization = "Bearer $($o.accessToken)"; 'anthropic-beta' = 'oauth-2025-04-20'; 'User-Agent' = 'ai-usage-widget' }
    return Get-ClaudeApiRows $r
}

function Get-ClaudeUsage($j) {
    # 登入到期時間（/usage 的輸出裡就有，不用另外查）
    if ($j.credential_expires_at) { $script:claudeExpires = [string]$j.credential_expires_at }
    if ($j.is_error -or $j.local_command -ne 'usage' -or -not $j.result) {
        throw 'claude 回傳格式不對（在終端機執行 claude auth login 重新登入）'
    }
    $rows = @()
    foreach ($line in ($j.result -split "`r?`n")) {
        if ($line -notmatch '^Current (session|week \((.+?)\)):\s*(\d+(?:\.\d+)?)% used(?:.*?resets (.+?) \((.+?)\))?\s*$') { continue }
        $scope = if ($Matches[1] -eq 'session') { 'session' } elseif ($Matches[2] -eq 'all models') { 'weekly_all' } else { 'weekly_model' }
        $rows += [ordered]@{
            kind  = $scope
            model = $(if ($scope -eq 'weekly_model') { [string]$Matches[2] } else { $null })
            used  = [double]$Matches[3]
            reset = $(if ($Matches[4]) { Convert-ClaudeReset $Matches[4] $Matches[5] } else { $null })
        }
    }
    if ($rows.Count -eq 0) {
        # 保存原始輸出供查原因（只存在這台電腦，不上傳）。2026-12-08 01:49～02:19 曾連續失敗、當時沒留下輸出
        $dump = Join-Path $here 'claude-usage-fail.txt'
        $txt = "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`r`n$([string]$j.result)"
        [IO.File]::WriteAllText($dump, $txt.Substring(0, [Math]::Min(4000, $txt.Length)), (New-Object Text.UTF8Encoding $false))
        $first = (([string]$j.result) -split "`r?`n" | Where-Object { $_.Trim() } | Select-Object -First 1)
        throw "讀不到 Claude 額度（輸出開頭：$first；完整內容在 claude-usage-fail.txt）"
    }
    return , $rows
}

# ---------- Gemini App（gemini.google.com/usage） ----------
# 用專用的 Edge 設定檔在背景讀取網頁（不是官方介面）。登入過期時請執行 gemini-login.ps1。
function Get-GeminiAppUsage($raw) {
    try { $j = $raw | ConvertFrom-Json } catch { throw ('讀 Gemini 用量頁的輸出不是 JSON：' + $raw.Substring(0, [Math]::Min(200, $raw.Length))) }
    if (-not $j.ok) {
        if ($j.error -eq 'login') { throw 'Google 登入過期（執行 gemini-login.ps1 重新登入）' }
        if ($j.error -eq 'parse') { throw '看不懂 Gemini 用量頁（Google 可能改版了）' }
        if ($j.error -eq 'slow') { throw 'Gemini 用量頁太慢，一直是空白' }
        throw [string]$j.error
    }
    $pick = { param($x) if ($x) { [ordered]@{ used = [double]$x.used; reset = $(if ($x.reset) { [string]$x.reset } else { $null }) } } else { $null } }
    return [ordered]@{ current = (& $pick $j.current); weekly = (& $pick $j.weekly) }
}

# ---------- Codex ----------
# 透過 Codex 官方的 `codex app-server` 讀帳號額度（不呼叫模型、不花用量）
function Get-CodexUsage($raw) {
    try { $j = $raw | ConvertFrom-Json } catch { throw ('讀 Codex 額度的輸出不是 JSON：' + $raw.Substring(0, [Math]::Min(200, $raw.Length))) }
    if (-not $j.ok) {
        if ($j.error -eq 'login') { throw 'Codex 登入過期（在終端機執行 codex login）' }
        throw [string]$j.error
    }
    $rows = @()
    foreach ($r in $j.rows) {
        $rows += [ordered]@{ label = [string]$r.label; mins = $r.mins; used = [double]$r.used; reset = $(if ($r.reset) { [string]$r.reset } else { $null }) }
    }
    return [ordered]@{ plan = $j.plan; rows = $rows }
}

# ---------- Meta Muse ----------
# 用專用 Edge 在背景開 muse.ai → 設定 → 使用量（不是官方介面）。登入過期時請執行 muse-login.ps1。
function Get-MuseUsage($raw) {
    $script:museRenewTried = $false
    try { $j = $raw | ConvertFrom-Json } catch { throw ('讀 Muse 用量的輸出不是 JSON：' + $raw.Substring(0, [Math]::Min(200, $raw.Length))) }
    if (-not $j.ok) {
        if ($j.renewTried) { $script:museRenewTried = $true }
        if ($j.error -eq 'login') { throw 'Muse 登入過期（執行 muse-login.ps1 重新登入）' }
        if ($j.error -eq 'parse') {
            # 設定視窗的文字存在這台電腦查原因（不上傳）。2026-12-19 21:54 偶爾出現，要知道是內容還沒載完還是真的改版
            try { [IO.File]::WriteAllText((Join-Path $here 'muse-fail.txt'), "$(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')（停在：$($j.stage)）`r`n$([string]$j.sample)", (New-Object Text.UTF8Encoding $false)) } catch {}
            throw '看不懂 Muse 設定頁（Meta 可能改版了；內容在 muse-fail.txt）'
        }
        if ($j.error -eq 'slow') { throw "Muse 頁面太慢，沒打開設定視窗（停在：$($j.stage)）" }
        throw [string]$j.error
    }
    if ($j.renewed) { $script:museRenewed = $true }
    # Muse 只寫重設「日期」不寫幾點：reset_label（例如 12/17）給手機直接顯示，不算倒數
    $rows = @([ordered]@{ label = '每週'; used = [double]$j.weekly.used; reset = $j.weekly.reset; reset_label = $j.weekly.reset_label })
    return [ordered]@{ plan = [string]$j.plan; rows = $rows; extra = $(if ($j.extra) { [double]$j.extra.used } else { $null }) }
}

# ---------- 主程式 ----------
# 被測試程式用「. 檔名」載入時只載入函式，不執行（pc\test-retry.ps1）
# 哪幾家的登入掉了、要跳視窗提醒（只看登入錯誤；太忙、逾時不算）
function Get-LoginAlerts($museErr, $gemErr) {
    $out = @()
    if ($museErr -like 'Muse 登入過期*') { $out += 'muse' }
    if ($gemErr -like 'Google 登入過期*') { $out += 'gemini' }
    return , $out
}

# 自動重新登入「試過了」的記號：試過失敗就留下（之後不再按，免得一直寄驗證碼信），讀到用量才清掉
function Update-RenewMarker($file, $tried, $gotUsage) {
    if ($tried) { Set-Content $file (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') -Encoding ASCII; $env:MUSE_NO_RENEW = '1' }
    elseif ($gotUsage -and (Test-Path $file)) { Remove-Item $file }
}

if ($MyInvocation.InvocationName -eq '.') { return }
# 從 PowerShell 啟動那一刻開始算（電腦很忙時光啟動 PowerShell 就要好幾十秒，那也算在排程的 5 分鐘裡）
$startedAt = try { (Get-Process -Id $PID).StartTime } catch { Get-Date }
# 工作排程預設用「低於一般」優先權執行，電腦 CPU 100% 時幾乎分不到 CPU（2026-12-19 一次跑 13 分鐘）。
# 改成一般優先權；之後開的 claude.exe、Edge 也會跟著用一般優先權。
try { (Get-Process -Id $PID).PriorityClass = 'Normal' } catch {}
$script:timing = @()

# 同一時間只能有一份在跑。工作排程 5 分鐘到時只會結束外層的 wscript，裡面的 PowerShell 會繼續跑；
# 2026-12-19 凌晨同時有 3 份在跑，搶同一個 Edge、讓電腦更忙，結果每一份都逾時、都沒上傳。
$lock = New-Object Threading.Mutex($false, 'Global\AiUsageWidgetPush')
$got = $false
try { $got = $lock.WaitOne(0) } catch [Threading.AbandonedMutexException] { $got = $true }   # 上一份被強制結束：鎖算是我們的
if (-not $got) { Write-Log 'SKIP 上一次還在跑，這次跳過（電腦很忙）'; exit 0 }

try {
    $cfg = Get-Content (Join-Path $here 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $probeDir = Join-Path $here 'probe'
    New-Item -ItemType Directory -Force $probeDir | Out-Null
    $now = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')

    $script:claudeExpires = $null
    $script:claudeApiErr = $null
    $script:museRenewed = $false
    $res = @{}
    # 順序＝重要性：時間不夠時，排後面的先被跳過（Claude、Gemini 最常看）
    $kinds = @()
    if ($cfg.claude_path) { $kinds += 'claude' } else { $res['claude'] = @{ value = $null; error = '沒有設定 claude_path' } }
    if ($cfg.node_path -and $cfg.edge_path -and $cfg.gemini_profile -and (Test-Path $cfg.gemini_profile)) { $kinds += 'gemini' }
    else { $res['gemini'] = @{ value = $null; error = '沒有設定 Gemini App（執行 gemini-login.ps1）' } }
    $kinds += 'agy'
    if ($cfg.node_path -and $cfg.codex_js -and (Test-Path $cfg.codex_js)) { $kinds += 'codex' }
    else { $res['codex'] = @{ value = $null; error = '沒有設定 Codex（重跑 install.ps1）' } }
    # Muse 跟 Gemini 共用專用 Edge；登入過才讀（有 muse_enabled 或執行過 muse-login.ps1）
    if ($cfg.node_path -and $cfg.edge_path -and $cfg.gemini_profile -and (Test-Path (Join-Path $here 'read-muse-usage.js')) -and (Test-Path (Join-Path $here 'muse-enabled'))) { $kinds += 'muse' }
    else { $res['muse'] = @{ value = $null; error = '沒有設定 Muse（執行 muse-login.ps1）' } }

    # 同時讀（2026-12-19 起）。以前一家一家讀，前面的慢、後面的就沒時間，輪流顯示 ⚠。
    # Gemini＋Muse（一個 Edge）、Antigravity、Codex 各是一個程式，一起啟動；Claude 問 API 只要幾秒。
    # 註：2026-12-08 說「同時跑更慢」是因為當時用 Start-Job（光啟動就 50 秒），不是同時跑本身的問題。
    $round1 = @{}
    $script:timing = @()   # 每一家花幾秒，寫進 push.log
    $script:edgeMuse = $kinds -contains 'muse'
    # 自動重新登入每次登出只試一次：試過失敗就記下來，直到下次讀到用量才清掉（不然每 15 分鐘寄一封驗證碼信）
    $renewFile = Join-Path $here 'muse-renew-tried.txt'
    $env:MUSE_NO_RENEW = $(if (Test-Path $renewFile) { '1' } else { '0' })
    $procKinds = @(foreach ($k in 'edge', 'agy', 'codex') { if ($k -eq 'edge') { if (($kinds -contains 'gemini') -or ($kinds -contains 'muse')) { 'edge' } } elseif ($kinds -contains $k) { $k } })
    $h = @{}
    foreach ($k in $procKinds) { $h[$k] = Start-UsageCommand (Get-UsageCommand $k $cfg $probeDir) }
    if ($kinds -contains 'claude') {
        $t0 = Get-Date
        $round1['claude'] = Invoke-Usage 'claude' $cfg $probeDir (Get-StepTimeout ((Get-Date) - $startedAt).TotalSeconds 'claude')
        $script:timing += "claude $([int]((Get-Date) - $t0).TotalSeconds)"
    }
    foreach ($k in $procKinds) {
        $wait = Get-WaitTimeout $h[$k].started $k ((Get-Date) - $startedAt).TotalSeconds
        $raw = Wait-UsageCommand $h[$k] $wait
        # 實際跑了幾秒（程式結束的時間，不是收結果的時間）
        $took = if ($h[$k].p.HasExited) { ($h[$k].p.ExitTime - $h[$k].started).TotalSeconds } else { ((Get-Date) - $h[$k].started).TotalSeconds }
        $script:timing += "$k $([int]$took)"
        if ($k -eq 'edge') {
            $e = Split-EdgeResult $raw $took
            foreach ($x in 'gemini', 'muse') { if ($kinds -contains $x) { $round1[$x] = $e[$x] } }
        } else { $round1[$k] = ConvertFrom-UsageRaw $k $raw $took }
    }
    Update-RenewMarker $renewFile $script:museRenewTried ($round1['muse'] -and $round1['muse'].value)
    $retried = @()
    foreach ($k in $kinds) {
        $res[$k] = $round1[$k]
        if (-not $round1[$k].error -or -not (Test-Retryable $round1[$k].error)) { continue }
        # 還有時間才重試，整次執行不能超過工作排程的 5 分鐘上限
        if (-not (Test-RetryBudget ((Get-Date) - $startedAt).TotalSeconds)) { continue }
        $again = Invoke-Usage $k $cfg $probeDir (Get-StepTimeout ((Get-Date) - $startedAt).TotalSeconds $k)
        if (-not $again.error) { $res[$k] = $again; $retried += $k }
        else { $res[$k] = $again }
        if ($k -eq 'muse') { Update-RenewMarker $renewFile $script:museRenewTried $again.value }
    }
    $agy = $res['agy'].value;       $agyErr = $res['agy'].error
    $claude = $res['claude'].value; $claudeErr = $res['claude'].error
    $gem = $res['gemini'].value;    $gemErr = $res['gemini'].error
    $codex = $res['codex'].value;   $codexErr = $res['codex'].error
    $muse = $res['muse'].value;     $museErr = $res['muse'].error
    $museOn = $kinds -contains 'muse'

    if (-not $agy -and -not $claude -and -not $gem -and -not $codex -and -not $muse) { throw "全部失敗 — agy: $agyErr / claude: $claudeErr / gemini: $gemErr / codex: $codexErr" }

    # 某一邊失敗時，沿用上一次成功的資料，並標記錯誤
    $outFile = Join-Path $here 'agy-usage.json'
    $prev = $null
    if (Test-Path $outFile) { try { $prev = Get-Content $outFile -Raw -Encoding UTF8 | ConvertFrom-Json } catch {} }

    $prevExpires = if ($prev -and $prev.claude) { [string]$prev.claude.login_expires_at } else { '' }
    $expires = if ($script:claudeExpires) { $script:claudeExpires } elseif ($prevExpires) { $prevExpires } else { $null }

    # 清單一律用 @(...)：只有一筆時 PowerShell 會把它拆成單一物件，手機就讀不到（2026-11-24 Codex 只有「每月」一筆）
    $payload = [ordered]@{
        v          = 2
        fetched_at = $now
        agy        = [ordered]@{
            fetched_at = $(if ($agy) { $now } elseif ($prev -and $prev.agy) { $prev.agy.fetched_at } else { $null })
            error      = $agyErr
            groups     = @(if ($agy) { $agy } elseif ($prev -and $prev.agy) { $prev.agy.groups } else { @() })
        }
        claude     = [ordered]@{
            fetched_at = $(if ($claude) { $now } elseif ($prev -and $prev.claude) { $prev.claude.fetched_at } else { $null })
            error      = $claudeErr
            login_expires_at = $expires
            rows       = @(if ($claude) { $claude } elseif ($prev -and $prev.claude) { $prev.claude.rows } else { @() })
        }
        gemini_app = [ordered]@{
            fetched_at = $(if ($gem) { $now } elseif ($prev -and $prev.gemini_app) { $prev.gemini_app.fetched_at } else { $null })
            error      = $(if ($gemErr -and $gemErr -like 'Google 登入過期*') { 'login' } else { $gemErr })
            current    = $(if ($gem) { $gem.current } elseif ($prev -and $prev.gemini_app) { $prev.gemini_app.current } else { $null })
            weekly     = $(if ($gem) { $gem.weekly } elseif ($prev -and $prev.gemini_app) { $prev.gemini_app.weekly } else { $null })
        }
        codex      = [ordered]@{
            fetched_at = $(if ($codex) { $now } elseif ($prev -and $prev.codex) { $prev.codex.fetched_at } else { $null })
            error      = $(if ($codexErr -and $codexErr -like 'Codex 登入過期*') { 'login' } else { $codexErr })
            plan       = $(if ($codex) { $codex.plan } elseif ($prev -and $prev.codex) { $prev.codex.plan } else { $null })
            rows       = @(if ($codex) { $codex.rows } elseif ($prev -and $prev.codex) { $prev.codex.rows } else { @() })
        }
        muse       = $(if (-not $museOn) { $null } else { [ordered]@{
            fetched_at = $(if ($muse) { $now } elseif ($prev -and $prev.muse) { $prev.muse.fetched_at } else { $null })
            error      = $(if ($museErr -and $museErr -like 'Muse 登入過期*') { 'login' } else { $museErr })
            plan       = $(if ($muse) { $muse.plan } elseif ($prev -and $prev.muse) { $prev.muse.plan } else { $null })
            rows       = @(if ($muse) { $muse.rows } elseif ($prev -and $prev.muse) { $prev.muse.rows } else { @() })
        } })
    }
    $json = $payload | ConvertTo-Json -Depth 8 -Compress
    [IO.File]::WriteAllText($outFile, $json, (New-Object Text.UTF8Encoding $false))

    # 上傳失敗再試一次（2026-12-19 03:47 電腦很忙時失敗一次，手動重傳就成功）；失敗原因寫進 push.log
    $ghOut = ''
    foreach ($try in 1, 2) {
        $ErrorActionPreference = 'Continue'
        $ghOut = ((& $cfg.gh_path gist edit $cfg.gist_id --filename 'agy-usage.json' $outFile 2>&1) | ForEach-Object { "$_" }) -join ' '   # 只留訊息本身，記錄保持一行
        $ghExit = $LASTEXITCODE
        $ErrorActionPreference = 'Stop'
        if ($ghExit -eq 0) { break }
        if ($try -eq 1 -and ((Get-Date) - $startedAt).TotalSeconds -gt ($TASK_LIMIT - 30)) { break }
    }
    if ($ghExit -ne 0) { throw "gh gist edit 失敗 (exit $ghExit)：$ghOut" }

    $status = 'OK'
    if ($expires) {
        $status += " claude 登入到期 $expires"
        if ($prevExpires -and $expires -ne $prevExpires) {
            # 只差幾秒的變動是憑證更新時的誤差，不算延長
            $diffHours = ([DateTimeOffset]::Parse($expires) - [DateTimeOffset]::Parse($prevExpires)).TotalHours
            if ($diffHours -ge 1) { $status += " (已延長，原本 $prevExpires)" }
            elseif ($diffHours -le -1) { $status += " (提前了，原本 $prevExpires)" }
        }
    }
    if ($agyErr) { $status += " (agy 失敗: $agyErr)" }
    if ($claudeErr) { $status += " (claude 失敗: $claudeErr)" }
    if ($gem) { $status += " gemini $($gem.current.used)%/$($gem.weekly.used)%" }
    if ($gemErr) { $status += " (gemini 失敗: $gemErr)" }
    if ($codex) { $status += ' codex ' + (($codex.rows | ForEach-Object { "$($_.label) $($_.used)%" }) -join '/') }
    if ($codexErr) { $status += " (codex 失敗: $codexErr)" }
    if ($muse) { $status += " muse 每週 $($muse.rows[0].used)%" }
    if ($museOn -and $museErr) { $status += " (muse 失敗: $museErr)" }
    if ($script:museRenewed) { $status += ' (muse 被登出，已自動重新登入)' }
    if ($script:claudeApiErr) { $status += " (claude 額度 API 失敗，改用 claude.exe：$script:claudeApiErr)" }
    foreach ($k in $retried) { $status += " (${k} 重試後成功，第一次：$($round1[$k].error))" }
    $status += " [$([int]((Get-Date) - $startedAt).TotalSeconds) 秒：$($script:timing -join '、')]"
    Write-Log $status

    # Muse／Gemini 登入掉了：另開一個程序跳視窗，按「是」就打開登入頁
    foreach ($svc in (Get-LoginAlerts $museErr $gemErr)) {
        Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @(
            '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $here 'notify-login.ps1') + '"'),
            '-Service', $svc)
    }

    # Claude 登入剩 3 天內（或已過期）：另開一個程序跳出續期視窗，不卡住這次排程
    if ($expires -and ([DateTimeOffset]::Parse($expires) - [DateTimeOffset]::UtcNow).TotalDays -le 3) {
        Start-Process powershell.exe -WindowStyle Hidden -ArgumentList @(
            '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ('"' + (Join-Path $here 'notify-renew.ps1') + '"'),
            '-Expires', $expires)
    }
} catch {
    Write-Log ('ERROR ' + $_.Exception.Message + " [$([int]((Get-Date) - $startedAt).TotalSeconds) 秒：$($script:timing -join '、')]")
    exit 1
}
