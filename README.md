# AI 額度小工具（Claude ＋ Gemini App ＋ Antigravity CLI ＋ Codex ＋ Meta Muse）

![iOS Scriptable](https://img.shields.io/badge/iPhone-Scriptable_Widget-000000?logo=apple&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-排程自動同步-0078D6?logo=windows&logoColor=white)
![Node.js](https://img.shields.io/badge/Node.js-JavaScript-339933?logo=nodedotjs&logoColor=white)
![Zero Token Cost](https://img.shields.io/badge/模型額度消耗-0_Token-10B981)

> **直接在 iPhone 主畫面與鎖定畫面一眼掌握 5 家 AI 工具的剩餘額度與重設倒數，不用輪流開網頁或終端機查；電腦端每 15 分鐘平行讀取、不呼叫模型不花額度，手機免登入任何帳號！**

![AI 額度小工具 iPhone 各尺寸預覽（使用範例資料透過專案內建 render-mockup.js 產生）](docs/widget-preview.png)

## 支援的 5 家 AI 服務

| AI 服務 | 顯示內容 | 讀取方式（皆不花模型額度） |
| --- | --- | --- |
| **Claude** | 5 小時、每週、各模型每週已用 % 與到期續期提醒 | 直接詢問額度 API（沿用本機 Claude Code 登入，失敗退回 `claude -p /usage`） |
| **Gemini App** | `gemini.google.com/usage` 目前用量與每週上限 | 專用背景 Edge 設定檔讀取頁面文字（與 Antigravity 分開計算） |
| **Antigravity CLI** | 5 小時／每週、Argon 每週、Claude／GPT 額度 | 呼叫內建 `agy -p /usage --output-format json` |
| **Codex** | 方案額度視窗（免費版每月；付費版 5 小時＋每週） | 透過官方 `codex app-server`（`account/rateLimits`）讀取 |
| **Meta Muse** | 每週已用 % 與重設日期（例如 `12/28 重設`） | 與 Gemini 共用同一個專用背景 Edge 讀取設定頁，不讀聊天內容 |

> **顏色警示**：數字一律為**已使用 %**，達到 70% 變黃色、90% 以上變紅色；電腦離線超過 45 分鐘顯示「電腦離線」，連續漏讀才顯示 ⚠。

## 同步架構

```mermaid
flowchart LR
    subgraph PC["Windows 電腦（每 15 分鐘平行讀取）"]
        C["Claude API / CLI"]
        A["Antigravity CLI"]
        X["Codex app-server"]
        E["共用專用 Edge 背景分頁
(Gemini App + Meta Muse)"]
    end
    PC -->|"僅上傳百分比與重設時間
不含帳號或 Token"| GIST[("私密 GitHub Gist")]
    GIST -->|"API 讀取＋自動檢查新版程式"| PHONE["iPhone Scriptable
主畫面 / 鎖定畫面小工具"]
```

### Meta Muse 用量怎麼讀（非官方）

Meta 沒有提供讀取 Muse 用量的官方介面。電腦用跟 Gemini 同一個專用 Edge，在背景打開 muse.ai、點開「設定」，只讀設定視窗裡「使用量」那一段（`pc/read-muse-usage.js`），**不讀聊天內容**。

- 第一次：執行 `%USERPROFILE%\ai-usage-widget\muse-login.ps1`，在跳出的 Edge 視窗登入 Muse，看到聊天畫面後關掉視窗。
- 不想再讀 Muse：刪掉 `%USERPROFILE%\ai-usage-widget\muse-enabled` 這個檔案。
- Meta 改版時可能讀不到（push.log 會寫「看不懂 Muse 設定頁」），需要更新 `parseMuse()`。

### Gemini App 用量怎麼讀（非官方）

Google 沒有提供讀取 Gemini App 用量的官方介面。電腦用一個**專用的 Edge 設定檔**（`%USERPROFILE%\ai-usage-widget\gemini-profile`，跟你平常的 Edge 分開）在背景打開用量頁、讀出頁面上的文字（`pc/read-gemini-usage.js`）。

- 第一次安裝會跳出這個專用 Edge 視窗，登入 Google、看到用量頁後關掉視窗即可。
- Google 登入過期時，小工具會顯示紅字「Google 需重新登入」，執行 `%USERPROFILE%\ai-usage-widget\gemini-login.ps1` 重新登入。
- 登入狀態只存在這台電腦，不會上傳；Gist 裡只有百分比和重設時間。
- Google 改版時可能讀不到（push.log 會寫「看不懂 Gemini 用量頁」），需要更新 `parseUsage()`。
- 需要 Node.js（`node` 指令）和 Microsoft Edge。

- 兩個 `/usage` 都是內建指令，**不會呼叫模型、不花 token**。
- 手機不需要登入任何帳號。電腦關機或睡眠時數字不會更新，小工具會顯示「電腦離線 · X前」。
- 其中一邊讀取失敗時，會先自動重試一次；還是失敗就沿用上次成功的數字，右上角顯示 ⚠︎。
- Gist 只有百分比和重置時間，沒有帳號或 token。私密 Gist 不會出現在搜尋結果或你的公開頁面，但拿到網址的人就能看到。

## 一、電腦端（Windows）

需要：
- `agy` 已登入（在終端機跑過 `agy`）
- Claude Code CLI 已登入（`claude auth login`）
- `gh` 已登入

1. 在 PowerShell 執行：
   ```powershell
   powershell -ExecutionPolicy Bypass -File pc\install.ps1
   ```
   它會：
   - 把腳本複製到 `%USERPROFILE%\ai-usage-widget`
   - 建立私密 Gist（已經有的話沿用同一個）
   - 註冊工作排程「AI Usage Widget - agy push」（登入時，以及之後每 15 分鐘）
   - 立刻上傳一次，最後**印出 Gist 代號**（32 碼英數）
2. 如果建立 Gist 失敗，多半是 `gh` 沒有 gist 權限：先執行 `gh auth refresh -s gist`，再跑一次 install。
3. 執行紀錄在 `%USERPROFILE%\ai-usage-widget\push.log`。

> 不要裝到 `%LOCALAPPDATA%`：從 Claude 桌面 app 裡寫進那裡的檔案會被 Windows 導到 app 的私有空間，工作排程看不到。

移除：`powershell -ExecutionPolicy Bypass -File pc\uninstall.ps1`。它只會移除排程；`%USERPROFILE%\ai-usage-widget` 資料夾和 Gist 不會自動刪，需要的話自己刪。

## Claude 登入會不會自己延長？

**不會。** 實測（2026-11-10 登入，觀察到 11-12）：Claude Code 大約每 8 小時會自動換一次短期憑證，但登入的最終到期日固定不變（2026-12-08 19:00 UTC，台灣時間 12/9 凌晨 3 點），只會有一兩秒的誤差。到期前 3 天會同時：

- iPhone 小工具的 Claude 欄顯示紅字「登入剩 …」
- 電腦跳出對話視窗「Claude 登入快到期，要現在續期嗎？」（每天最多一次；用視窗而不是通知，勿擾模式也擋不住）。按「是」會自動執行 `claude auth login` 並打開瀏覽器，你只要按「授權」，接著立刻更新手機資料。按「否」就隔天再提醒。預設按鈕是「否」、視窗不搶鍵盤焦點，打字時誤按 Enter 不會開始登入（`pc\test-notify.ps1` 會檢查這些設定）。每次跳窗和你的選擇記在 `notify.log`。

也可以隨時手動執行 `%USERPROFILE%\ai-usage-widget\renew.ps1` 續期。

**為什麼不用一年期的 `claude setup-token`？** 它的權限只有 `user:inference`（只能呼叫模型），讀額度需要 `user:profile`，會被拒絕（HTTP 403）。官方文件寫它「只能發送模型請求」，相關問題 [anthropics/claude-code#11985](https://github.com/anthropics/claude-code/issues/11985) 至今仍未修正（2026-11 查證）。

## 二、iPhone 端

1. 從 App Store 安裝 **Scriptable**（免費）。
2. 在 Scriptable 新增一個腳本，把 `iphone/AI-Usage.js` 整份貼進去，命名為 `AI Usage`。
3. （自己的電腦上也可以執行 `node tests/make-mine.js`，直接產生填好代號的 `iphone/AI-Usage.mine.js`，整份貼上即可。）把電腦安裝時印出的 Gist 代號貼到最上面的 `FEED_URL = ""` 引號裡（貼完整的 Gist 網址也可以，小工具只取裡面的代號）。小工具透過 GitHub API 用代號讀取，所以 GitHub 帳號改名也不會壞；API 每小時 60 次的免登入額度用完時，會自動改用 raw 網址。
4. 按 ▶ 執行一次，會出現中尺寸預覽。
5. 回主畫面長按 → 加入小工具 → Scriptable → 選尺寸 → 長按小工具「編輯」→ Script 選 `AI Usage`。

### 尺寸與參數

小工具上的「Gemini」就是 Gemini App 的額度。

**自訂要顯示哪幾家（推薦）**：點一下小工具（或在 Scriptable 裡按 ▶）→ 選尺寸 → 依序點要顯示的幾家（照你點的順序排，再點一下拿掉，會自動存好）。每種尺寸各自設定，同尺寸的小工具都會套用。

**單一個小工具要不一樣**：長按小工具 → 編輯小工具 → Parameter，照順序寫字母（有寫的話以它為準）：`c`＝Claude、`g`＝Gemini、`a`＝Antigravity、`x`＝Codex、`m`＝Muse（也可以寫名稱，例如 `claude, muse`）。每個小工具可以各寫各的。

| 位置 | 預設顯示 | 自訂（Parameter 例子） |
|---|---|---|
| 小 | Claude、Gemini | 最多 2 家：`cm`＝Claude＋Muse；只寫一個字母（例如 `m`）＝第二家換成它 |
| 中（推薦） | 2×2：`cgxa`＝左上 Claude、右上 Gemini、左下 Codex、右下 Antigravity | 最多 4 家，順序是左上、右上、左下、右下：`cgxm`＝右下換成 Muse；`mcga`＝左上 Muse… 只寫 3 家也可以 |
| 大 | 全部（有設定 Muse 就五家） | 最多 5 家、由上往下：`mx`＝只看 Muse 和 Codex；加 `all`＝Antigravity 也顯示 Claude/GPT 那組 |
| 鎖定畫面・長方形 | `cga`：每家一行「已用 % + 重設倒數」，前面是 5 小時、後面是每週（Muse 寫重設日期，例如 `Muse 14% 12/17`） | 最多 3 家：`cgm`（Claude 登入快到期時，第三行改成提醒） |
| 鎖定畫面・圓形 | Claude | 第一家：`m`、`gemini`… |
| 鎖定畫面・單行 | `C 16% · G 0% · A 22%`（Codex 是 `Cx`、Muse 是 `M`） | `cgm`；太多家會被 iPhone 切掉，建議 3 家以內 |

數字都是**已使用 %**，70% 以上變黃、90% 以上變紅。

### 自動更新

手機上的小工具每次讀 Gist 時，會順便看 Gist 裡的 `AI-Usage.widget.js` 有沒有比較新的版本（`WIDGET_VERSION`），有就覆蓋自己，下次執行生效，不用再手動貼。發佈新版：

```bash
node tests/publish-widget.js   # 先跑測試、檢查版本號有調大，才上傳到 Gist
```

只會往新版更新；Gist 裡的程式不完整（沒有以 `Script.complete();` 結尾）時不會更新。

## 疑難排解

### Muse／Gemini 登入掉了

**Muse 會自己重新登入**：被登出時，程式按 Muse 首頁上「以你的帳號繼續」試一次，成功時記錄寫「muse 被登出，已自動重新登入」。Muse 有時會改要寄到信箱的驗證碼（2026-12-23 實測三次只有第一次直接成功），那就停手、不代填，每次登出只試一次。

自動登入不成功、或是 Gemini 登入掉了：電腦會跳視窗「Muse（Gemini）需要重新登入」，按「是」就打開登入頁，登入後把視窗關掉就恢復（同一家同一天只跳一次）。手機同時顯示紅字「需重新登入」。Muse 的登入最多 30 天（網站定的，2026-12-23 查到），不會自動延長，所以大約每個月至少要登入一次。

### 電腦很忙時（CPU 100%）Claude、Gemini 一直不更新

2026-12-19 凌晨：電腦開了三十幾個 Claude Code 工作階段（每個再帶 telegram、agentcad 小程式），CPU 一直 100%。
`claude.exe -p /usage` 要 711 秒才回答，看不見的 Edge 連 Gemini 頁面都畫不出來，工作排程 5 分鐘到了就把整次砍掉，什麼都沒上傳。現在：

- **Claude 改成直接問額度 API**（用這台電腦上 Claude Code 的登入，跟 `/usage` 同一份資料），電腦再忙也只要幾秒；API 不行才改用 claude.exe。
- 排程改成**一般優先權**（原本「低於一般」，CPU 滿載時幾乎分不到 CPU），程式自己也會調高。
- **五家同時讀**（2026-12-19 起）：Antigravity、Codex、Gemini＋Muse 各是一個程式，一起啟動；Claude 問 API 只要幾秒。以前一家一家讀，前面的慢、後面的就沒時間，輪流顯示 ⚠。
- **Gemini 和 Muse 只開一次 Edge**（`read-edge-usage.js`，兩個分頁同時讀）：電腦很忙時光啟動 Edge 就要 20～60 秒，以前一次執行要付兩次。
- 整次一定在 5 分鐘內結束並上傳，來不及的那家沿用上次資料。
- **手機只漏讀一次不顯示 ⚠**：資料 35 分鐘內只顯示「幾分前」；連續漏讀（超過 35 分鐘）才顯示 ⚠。
- 讀不到時記錄會寫清楚原因：「頁面太慢（停在哪一步）」和「看不懂（可能改版，內容存在 muse-fail.txt）」分開。
- 同時只會有一份在跑（上一份還沒結束，新的一份寫 `SKIP` 跳過）。
- `push.log` 每行最後會寫每一家花幾秒，例如 `[247 秒：claude 16、gemini 154、…]`。

Gemini 要開 Edge 讀網頁，CPU 滿載時還是可能讀不到；關掉用不到的 Claude Code 工作階段就會恢復。

- **每一家都顯示「讀取失敗」**：手機讀不到 Gist（網路斷了、代號貼錯、GitHub 暫時限制）。電腦那邊可能是正常的。
- **只有其中一家顯示「讀取失敗 · X前」**：電腦有在上傳，但那一家讀不到（沿用 X 前的數字）。看 `push.log` 的「… 失敗」那行；Claude 讀不懂時，原始輸出會存在 `%USERPROFILE%\ai-usage-widget\claude-usage-fail.txt`。
- **顯示「電腦離線」**：手機讀得到 Gist，但電腦超過 45 分鐘沒上傳：電腦關機、睡眠，或排程失敗。看 `push.log`。

## 自動測試

```bash
node tests/widget.test.js                                   # 小工具：讀取方式、錯誤顯示、各尺寸
node tests/gemini-parse.test.js                             # Gemini 用量頁的解析（用真實頁面文字）
node tests/codex-parse.test.js                              # Codex 額度的解析（用真實回應）
node tests/muse-parse.test.js                               # Muse 設定頁的解析（用真實畫面文字）、背景 Edge 有關乾淨
node tests/render-mockup.js 資料.json 輸出.html medium: medium:cgxm   # 在電腦上畫小工具預覽（近似）
node tests/phone-script.test.js                             # 要貼到手機的檔案：語法、編碼、是不是最新版
powershell -ExecutionPolicy Bypass -File pc\test-notify.ps1  # 續期視窗的安全設定
powershell -ExecutionPolicy Bypass -File pc\test-retry.ps1   # 逾時、重試、不超過排程 5 分鐘上限
```
- **push.log 出現「超過 90 秒沒有回應」**：多半是電腦太忙（記憶體快用完、CPU 滿載），不是登入問題。上傳程式會在時間允許時自動重試一次（push.log 會寫「重試後成功」）；常常發生的話，關掉用不到的程式或重開機。
- **push.log 出現「claude 失敗」（其他原因）**：在終端機執行 `claude auth login` 重新登入。
- **push.log 出現「agy 失敗」**：在終端機執行 `agy` 重新登入。
- **push.log 出現「codex 失敗」**：在終端機執行 `codex login` 重新登入。
- **push.log 出現「Google 登入過期」**：執行 `gemini-login.ps1`。
- **push.log 出現「Muse 登入過期」**：執行 `muse-login.ps1`。
- **push.log 出現「專用 Edge 沒有啟動」**：登入用的那個 Edge 視窗還開著，關掉就好。
- **iOS 小工具更新頻率**由系統決定（通常 15～30 分鐘一次）。
