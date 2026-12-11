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
    return ["read-gemini-usage.js", "read-muse-usage.js"].every((f) => {
      const src = fs.readFileSync(require("path").join(__dirname, "..", "pc", f), "utf8");
      return src.includes('"Browser.close"') && /finally\s*\{\s*if \(port\) await closeBrowser\(port, proc\)/.test(src);
    });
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
