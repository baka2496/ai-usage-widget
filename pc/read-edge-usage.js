// 只開一次背景 Edge，同時讀 Gemini 用量頁和 Muse 設定頁（兩個分頁一起跑），輸出一行 JSON：
//   {"gemini": {...read-gemini-usage.js 的結果...}, "muse": {...read-muse-usage.js 的結果...} 或 null}
// 用法：node read-edge-usage.js <Edge 路徑> <專用設定檔資料夾> [--muse]
//   --muse：也讀 Muse（有執行過 muse-login.ps1 才加）
// 為什麼合併：兩家共用同一個專用設定檔，以前各開一次 Edge。電腦很忙時光啟動 Edge 就要 20～60 秒，
// 一次執行要付兩次，Gemini、Muse 輪流來不及（2026-12-19 21:06 Muse 顯示 ⚠）。
"use strict";
const { openPage, withEdge } = require("./edge-lib.js");
const { readGeminiPage, geminiResult } = require("./read-gemini-usage.js");
const { readMusePage, museResult } = require("./read-muse-usage.js");

// 一家失敗不影響另一家
async function one(port, read, result) {
  let c = null;
  try {
    c = await openPage(port);
    return result(await read(c));
  } catch (e) {
    return { ok: false, error: e.message };
  } finally {
    if (c) c.close();
  }
}

async function readAll(edge, profile, withMuse) {
  try {
    return await withEdge(edge, profile, async (port) => {
      const [gemini, muse] = await Promise.all([
        one(port, readGeminiPage, geminiResult),
        withMuse ? one(port, readMusePage, museResult) : Promise.resolve(null),
      ]);
      return { gemini, muse };
    });
  } catch (e) {
    // Edge 開不起來：兩家都寫同一個原因
    const err = { ok: false, error: e.message };
    return { gemini: err, muse: withMuse ? err : null };
  }
}

module.exports = { readAll };

if (require.main === module) {
  const [, , edge, profile, flag] = process.argv;
  readAll(edge, profile, flag === "--muse").then((r) => console.log(JSON.stringify(r)));
}
