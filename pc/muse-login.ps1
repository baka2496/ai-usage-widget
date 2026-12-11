# 打開專用的 Edge 視窗，讓你登入 Meta Muse（muse.ai）。跟 Gemini 共用同一個專用 Edge 設定檔。
# 第一次使用、或 push.log 出現「Muse 登入過期」時執行：
#   powershell -ExecutionPolicy Bypass -File "%USERPROFILE%\ai-usage-widget\muse-login.ps1"
# 這個 Edge 設定檔跟你平常用的 Edge 分開，登入狀態只存在這台電腦。

$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$cfg = Get-Content (Join-Path $here 'config.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$profileDir = if ($cfg.gemini_profile) { $cfg.gemini_profile } else { Join-Path $here 'gemini-profile' }
New-Item -ItemType Directory -Force $profileDir | Out-Null

# 背景讀取用的 Edge 還開著的話，先等它結束（同一個設定檔一次只能開一個）
while (Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like "*$profileDir*" }) { Start-Sleep 2 }

Write-Host '已打開專用的 Edge 視窗。請登入 Muse，看到聊天畫面後，把那個視窗關掉。'
$p = Start-Process $cfg.edge_path -ArgumentList @("--user-data-dir=`"$profileDir`"", '--no-first-run', '--no-default-browser-check', 'https://muse.ai/') -PassThru
$p.WaitForExit()
while (Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like "*$profileDir*" }) { Start-Sleep 2 }

# 記下「已設定 Muse」，之後每 15 分鐘都會讀 Muse 用量（刪掉 muse-enabled 這個檔案就停止）
Set-Content -Path (Join-Path $here 'muse-enabled') -Value (Get-Date -Format 'yyyy-MM-dd HH:mm:ss') -Encoding UTF8

Write-Host '視窗已關閉，正在更新手機資料…'
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $here 'push-agy-usage.ps1')
Write-Host ((Get-Content (Join-Path $here 'push.log') -Encoding UTF8 -Tail 1))
Start-Sleep 10
