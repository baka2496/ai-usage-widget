// Meta Muse 設定頁「使用量」的解析測試。用法：node tests/muse-parse.test.js
"use strict";
const { parseMuse, parseResetDate } = require("../pc/read-muse-usage.js");

// 2026-12-11 實際從 muse.ai → 設定 → 一般 讀到的文字（設定視窗，沒有聊天內容）
const REAL = `設定
一般
瀏覽器
連接器
數位錢包
安全儲存空間
權限
訊息頻道
裝置
資料控制項
使用說明和支援
法律資訊
登出
一般
Meta 帳號
密碼、帳號安全、個人資料
使用量
免費方案
每週上限會於 12月17日重設
已使用 13%
額外符元
永不過期
已使用 0%（剩餘 40 億個符元）
升級
語言
外觀
模式
主題色彩`;

const NOW = new Date(2026, 11, 11, 16, 0, 0); // 2026-12-11 16:00（電腦本地時間）

const cases = [
  ["真實畫面：免費方案、每週已用 13%", () => {
    const u = parseMuse(REAL, NOW);
    return u.plan === "免費方案" && u.weekly.used === 13;
  }],
  ["真實畫面：重設日期 12/17（只有日期，手機顯示「12/17」）", () => {
    const u = parseMuse(REAL, NOW);
    return u.weekly.reset_label === "12/17" && new Date(u.weekly.reset).getDate() === 17 && u.weekly.reset_text === "每週上限會於 12月17日重設";
  }],
  ["額外符元的 0% 不會被當成每週用量", () => {
    const u = parseMuse(REAL, NOW);
    return u.weekly.used === 13 && u.extra && u.extra.used === 0;
  }],
  ["跨年：12 月底看到「1月2日」→ 明年", () => parseResetDate("每週上限會於 1月2日重設", new Date(2026, 11, 30)).iso.startsWith("2027-01-0")],
  ["英文介面：Weekly limit resets on Dec 17 / 37% used", () => {
    const u = parseMuse("Settings\nUsage\nFree plan\nWeekly limit resets on Dec 17\n37% used\nAdditional tokens\nNever expires\n0% used", NOW);
    return u && u.weekly.used === 37 && u.weekly.reset_label === "12/17" && u.extra.used === 0;
  }],
  ["沒有「使用量」那段（例如登入頁、還沒打開設定）→ null，不會亂填 0%", () =>
    parseMuse("登入\n使用 Facebook 繼續", NOW) === null && parseMuse("", NOW) === null],
  // 2026-12-11：只結束啟動的程序，每次會留下約 13 個背景 Edge 吃記憶體
  ["Gemini、Muse 讀完都會關掉整個背景 Edge（Browser.close），不是只結束啟動的那個程序", () => {
    const fs = require("fs");
    const src = (f) => fs.readFileSync(require("path").join(__dirname, "..", "pc", f), "utf8");
    const lib = src("edge-lib.js");
    // 共用工具：Browser.close，而且 withEdge 一定在 finally 關掉
    const libOk = lib.includes('"Browser.close"') && /try \{ return await fn\(port\); \} finally \{ await closeBrowser\(port, proc\); \}/.test(lib);
    // 三個讀取程式都只透過 withEdge 開 Edge，自己不 spawn
    const users = ["read-gemini-usage.js", "read-muse-usage.js", "read-edge-usage.js"].every((f) => { const s = src(f); return s.includes("withEdge(") && !s.includes("spawn("); });
    return libOk && users;
  }],
  ["每一家開自己的新分頁（不用「第幾個分頁」：清單順序會變，兩家曾連到同一頁、都讀不到）", () => {
    const lib = require("fs").readFileSync(require("path").join(__dirname, "..", "pc", "edge-lib.js"), "utf8");
    return /async function openPage\(port\) \{/.test(lib) && lib.includes("/json/new?about:blank") && !lib.includes("/json/list");
  }],
  ["Muse 在不是最前面的分頁也點得到「設定」（focus 模擬＋點之前拉到最前面）", () => {
    const fs = require("fs"), p = (f) => require("path").join(__dirname, "..", "pc", f);
    return fs.readFileSync(p("edge-lib.js"), "utf8").includes('"Emulation.setFocusEmulationEnabled", { enabled: true }') &&
      /clickAt = async \(pos\) => \{ await c\.send\("Page\.bringToFront"\)/.test(fs.readFileSync(p("read-muse-usage.js"), "utf8"));
  }],
  ["Muse 設定視窗沒打開（頁面太慢）→ 寫「slow」和停在哪一步，不能說 Meta 改版", () => {
    const { museResult } = require("../pc/read-muse-usage.js");
    const r = museResult({ text: "", loginPage: false, stage: "找到設定按鈕" });
    return r.ok === false && r.error === "slow" && r.stage === "找到設定按鈕";
  }],
  ["Muse 設定視窗打開了但內容看不懂 → 才寫「parse」（可能改版）", () => {
    const { museResult } = require("../pc/read-muse-usage.js");
    return museResult({ text: "一般\n主題\n深色", loginPage: false, stage: "設定視窗已打開" }).error === "parse";
  }],
  ["Gemini 頁面空白 → 「slow」；被導去登入頁 → 「login」", () => {
    const { geminiResult } = require("../pc/read-gemini-usage.js");
    return geminiResult({ href: "https://gemini.google.com/usage", text: "  " }).error === "slow" &&
      geminiResult({ href: "https://accounts.google.com/x", text: "" }).error === "login";
  }],
  ["Muse 還在 about:blank（電腦忙、還沒開始載入）不能當成登入頁；點了沒反應會重點", () => {
    const s = require("fs").readFileSync(require("path").join(__dirname, "..", "pc", "read-muse-usage.js"), "utf8");
    return s.includes('if (!href || href === "about:blank") continue;') && s.includes("if (!text && ++waitDialog >= 3) opened = false;");
  }],
  ["被登出的新首頁（只有文字的「登入」按鈕）→ 認得出要重新登入；已登入、還在載入都不誤判（2026-12-23）", () => {
    const { LOGGED_OUT_JS } = require("../pc/read-muse-usage.js");
    const check = (buttons, settings) => require("vm").runInNewContext(LOGGED_OUT_JS, { document: {
      querySelector: (s) => (s.includes("aria-label") && settings ? {} : null),
      querySelectorAll: () => buttons.map((innerText) => ({ innerText })) } });
    return check(["下載應用程式", "登入", "使用其他帳號"], false) === true && check(["Log in"], false) === true &&
      check(["登入"], true) === false && check([], false) === false && check(["怎麼登入 Google 帳號"], false) === false;
  }],
  ["Gemini、Muse 只開一次 Edge、兩個分頁同時讀（電腦忙時啟動 Edge 要 20～60 秒，以前一次執行要付兩次）", () => {
    const s = require("fs").readFileSync(require("path").join(__dirname, "..", "pc", "read-edge-usage.js"), "utf8");
    return /Promise\.all\(\[\s*one\(port, readGeminiPage/.test(s) && /one\(port, readMusePage/.test(s) && (s.match(/withEdge\(/g) || []).length === 1;
  }],
];

let fail = 0;
for (const [name, fn] of cases) {
  let ok = false, err = "";
  try { ok = fn(); } catch (e) { err = " — " + e.message; }
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${err}`);
  if (!ok) fail++;
}
console.log(fail ? `\n${fail} 項失敗` : `\n全部 ${cases.length} 項通過`);
process.exit(fail ? 1 : 0);
