# 檢查提醒視窗的安全設定（2026-11-12 曾因預設按鈕是「是」，打字按 Enter 就意外啟動登入）
# 用法：powershell -ExecutionPolicy Bypass -File pc\test-notify.ps1
$dir = Split-Path -Parent $MyInvocation.MyCommand.Path
$fail = 0
function Check($name, $ok) { if ($ok) { Write-Host "PASS  $name" } else { Write-Host "FAIL  $name" -ForegroundColor Red; $script:fail++ } }

foreach ($f in 'notify-renew.ps1', 'notify-login.ps1') {
    $src = Get-Content (Join-Path $dir $f) -Raw -Encoding UTF8
    if ($src -notmatch '\$MB_FLAGS\s*=\s*(.+)') { Check "$f 有 MB_FLAGS" $false; continue }
    $flags = Invoke-Expression $Matches[1]
    Check "${f}：有「是/否」兩個按鈕 (MB_YESNO)"            (($flags -band 0xF) -eq 0x4)
    Check "${f}：預設按鈕是「否」(MB_DEFBUTTON2)"          (($flags -band 0xF00) -eq 0x100)
    Check "${f}：浮在最上層，勿擾模式也看得到 (MB_TOPMOST)" (($flags -band 0x40000) -ne 0)
    Check "${f}：不搶鍵盤焦點 (沒有 MB_SETFOREGROUND)"      (($flags -band 0x10000) -eq 0)
    Check "${f}：只有按「是」(IDYES=6) 才動作"              ($src -match 'if \(\$ret -eq 6\)')
    Check "${f}：同一天只跳一次"                            ($src -match '\(Get-Content \$stateFile -Raw\)\.Trim\(\) -eq \$today')
}

. (Join-Path $dir 'push-agy-usage.ps1')
Check 'Muse 登入掉了 → 提醒 Muse（2026-12-23 掉了三個多小時才發現）' (((Get-LoginAlerts 'Muse 登入過期（執行 muse-login.ps1 重新登入）' $null) -join ',') -eq 'muse')
Check 'Gemini 登入掉了 → 提醒 Gemini' (((Get-LoginAlerts $null 'Google 登入過期（執行 gemini-login.ps1 重新登入）') -join ',') -eq 'gemini')
Check '電腦太忙、逾時、都正常 → 不跳視窗' ((Get-LoginAlerts 'Muse 頁面太慢，沒打開設定視窗' 'Gemini 用量頁太慢，一直是空白').Count -eq 0 -and (Get-LoginAlerts $null $null).Count -eq 0)
foreach ($s in 'muse', 'gemini') { Check "按「是」要開的 $s-login.ps1 存在" (Test-Path (Join-Path $dir "$s-login.ps1")) }
Check '安裝程式會複製 notify-login.ps1' ((Get-Content (Join-Path $dir 'install.ps1') -Raw -Encoding UTF8) -match "'notify-login\.ps1'")

$m = Join-Path $env:TEMP "muse-renew-test-$PID.txt"
$null = try { Get-MuseUsage '{"ok":false,"error":"login","renewTried":true}' } catch {}
Update-RenewMarker $m $script:museRenewTried $null
Check '自動登入試過失敗 → 留下記號，之後不再按' ((Test-Path $m) -and $env:MUSE_NO_RENEW -eq '1')
$null = try { Get-MuseUsage '{"ok":false,"error":"login"}' } catch {}
Update-RenewMarker $m $script:museRenewTried $null
Check '還是沒登入 → 記號保留' (Test-Path $m)
Update-RenewMarker $m $false @{ rows = 1 }
Check '讀到用量 → 記號清掉，下次登出可以再試' (-not (Test-Path $m))

if ($fail) { exit 1 } else { Write-Host '全部通過' -ForegroundColor Green }
