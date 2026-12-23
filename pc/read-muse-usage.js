// 讀取 Meta Muse 的用量（muse.ai → 設定 → 一般 → 使用量），輸出一行 JSON。
// 用法：node read-muse-usage.js <Edge 路徑> <專用設定檔資料夾> [--text]
//   --text：只印出設定視窗的文字（除錯用；不會讀聊天內容）
// 做法：用專用的 Edge 設定檔（已登入 Muse），在背景（不開視窗）開 muse.ai，
//       按 Ctrl+,（或點左下角「設定」）打開設定視窗，讀出「使用量」那一段。
// 這不是 Meta 官方介面：Meta 改版時，可能要更新 parseMuse()。
// 只讀設定視窗（[role=dialog]）裡的文字，不讀聊天內容。
"use strict";
const { sleep, openPage, withEdge } = require("./edge-lib.js");

const URL_HOME = "https://muse.ai/";

// ---------- 解析（純函式，有自動測試） ----------

// 「12月17日」「Dec 17」「December 17」→ 那天 00:00（電腦本地時間）的 ISO 字串。
// Muse 只寫日期、不寫幾點，所以另外回傳 reset_text 給手機顯示「12/17」，不顯示倒數。
function parseResetDate(text, now = new Date()) {
  if (!text) return null;
  let mon, day;
  let m = text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
  if (m) { mon = +m[1]; day = +m[2]; }
  else {
    const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
    m = text.match(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(\d{1,2})\b/i);
    if (!m) return null;
    mon = MON[m[1].slice(0, 3).toLowerCase()]; day = +m[2];
  }
  if (!mon || day < 1 || day > 31) return null;
  const d = new Date(now.getFullYear(), mon - 1, day, 0, 0, 0);
  if (d.getTime() < now.getTime() - 2 * 86400e3) d.setFullYear(d.getFullYear() + 1);
  return { iso: d.toISOString().replace(/\.\d+Z$/, "Z"), label: `${mon}/${day}` };
}

// 從設定視窗文字找出方案、每週已用 %、重設日期、額外符元。中英文介面都支援。
function parseMuse(text, now = new Date()) {
  if (!text) return null;
  const lines = text.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  const start = lines.findIndex((l) => /^(使用量|用量|Usage)$/i.test(l));
  if (start < 0) return null;
  const seg = lines.slice(start + 1, start + 14);
  const extraAt = seg.findIndex((l) => /^(額外符元|額外權杖|Additional tokens|Extra tokens)/i.test(l));
  const weeklySeg = extraAt >= 0 ? seg.slice(0, extraAt) : seg;
  const resetLine = weeklySeg.find((l) => /重設|重置|reset/i.test(l)) || null;
  const pctLine = weeklySeg.find((l) => /\d+(\.\d+)?\s*%/.test(l));
  if (!pctLine) return null;
  const used = Number(pctLine.match(/(\d+(?:\.\d+)?)\s*%/)[1]);
  const plan = weeklySeg.find((l) => /方案|plan/i.test(l) && !/%/.test(l)) || null;
  const r = parseResetDate(resetLine, now);
  const out = { plan, weekly: { used, reset: r ? r.iso : null, reset_label: r ? r.label : null, reset_text: resetLine } };
  if (extraAt >= 0) {
    const ex = seg.slice(extraAt + 1, extraAt + 4).find((l) => /\d+(\.\d+)?\s*%/.test(l));
    if (ex) out.extra = { used: Number(ex.match(/(\d+(?:\.\d+)?)\s*%/)[1]), text: ex };
  }
  return out;
}

// ---------- 讀頁面 ----------

// 在頁面裡執行：是不是「還沒登入」的畫面。登入後一定有「設定」按鈕；沒登入的首頁有「登入」按鈕。
// 2026-12-23：Muse 登出後的新首頁，「登入」是只有文字的按鈕（沒有連結、沒有 testid），
// 以前認不出來，整個下午都誤報「頁面太慢」，手機也沒提醒要重新登入。
const LOGGED_OUT_JS = `(() => {
  if (document.querySelector('[aria-label="設定"],[aria-label="Settings"]')) return false;
  if (document.querySelector('a[href*="login"],button[data-testid*=login]')) return true;
  return [...document.querySelectorAll('button,a,[role=button]')].some((e) => /^(登入|Log ?in|Sign ?in)$/i.test((e.innerText || '').trim()));
})()`;

// 被登出時，首頁有「以（你的帳號）的身分繼續」按鈕：Muse 記得的帳號，按一下有時就能登入，不用密碼；
// 有時 Muse 會改要寄到信箱的驗證碼（2026-12-23 實測：第一次直接登入，後兩次都要驗證碼），那就停手交給使用者。
// 使用者 2026-12-23 要求自動續登入。剛好只有一個記住的帳號才按，免得登入到別的帳號；
// 不碰密碼欄、不按「移除帳號」「使用其他帳號」。回傳按鈕位置或 null
const SAVED_ACCOUNT_JS = `(() => {
  const b = [...document.querySelectorAll('button[aria-label]')].filter((e) => /^(以.+的身[分份]|Continue as )/i.test(e.getAttribute('aria-label')));
  if (b.length !== 1) return null;
  const r = b[0].getBoundingClientRect();
  return r.width && r.height ? [r.x + r.width / 2, r.y + r.height / 2] : null;
})()`;

// 停在要驗證碼或密碼的畫面：不代填，回報登入過期
const NEEDS_CODE_JS = `[...document.querySelectorAll('button')].some((e) => /^(重發代碼|重新傳送代碼|改為使用密碼|Resend code|Use password instead)$/i.test((e.innerText || '').trim())) || !!document.querySelector('input[type=password],input[autocomplete="one-time-code"]')`;

// 在已經開好的分頁（cdp 連線 c）打開設定視窗，只讀視窗裡的文字（不讀聊天內容）。最多等 75 秒
async function readMusePage(c, timeoutMs = 75000) {
  const ev = async (expr) => { const r = await c.send("Runtime.evaluate", { expression: expr, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : null; };
  const clickAt = async (pos) => { await c.send("Page.bringToFront"); for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await c.send("Input.dispatchMouseEvent", { type, x: pos[0], y: pos[1], button: "left", clickCount: 1 }); };
  const dialogText = () => ev("[...document.querySelectorAll('[role=dialog]')].map(e=>e.innerText).join('\\n')");
  await c.send("Page.navigate", { url: URL_HOME });
  const end = Date.now() + timeoutMs;
  // stage：做到哪一步（讀不到時寫進記錄，才知道是頁面太慢還是 Meta 改版）
  let href = "", text = "", loginPage = false, opened = false, stage = "頁面載入中", waitDialog = 0, loggedOut = 0, renewTried = false;
  // 每次登出只試一次：每試一次 Muse 可能就寄一封驗證碼信，不能每 15 分鐘寄一封
  const mayRenew = process.env.MUSE_NO_RENEW !== "1";
  while (Date.now() < end) {
    await sleep(2000);
    href = (await ev("location.href")) || "";
    if (!href || href === "about:blank") continue; // 電腦很忙時還沒開始載入，不是登入頁
    if (renewTried && (await ev(NEEDS_CODE_JS))) { loginPage = true; stage = "Muse 要驗證碼"; break; }
    // 連續兩次都是沒登入才算（已登入時，首頁也可能先閃一下）
    loggedOut = !/^https:\/\/muse\.ai\//.test(href) || (await ev(LOGGED_OUT_JS)) ? loggedOut + 1 : 0;
    // 被登出：先自己按「以你的帳號繼續」，每次執行只試一次。按鈕會晚幾秒才出現，所以多等幾輪；
    // 按了還是沒登入（要密碼、驗證）才回報登入過期，讓電腦跳視窗找使用者
    if (loggedOut >= 2 && mayRenew && !renewTried) {
      const saved = await ev(SAVED_ACCOUNT_JS);
      if (saved) { stage = "自動重新登入"; renewTried = true; loggedOut = 0; await clickAt(saved); await sleep(4000); continue; }
    }
    loginPage = loggedOut >= (mayRenew ? 6 : 2);
    if (loginPage) break;
    // 左下角「設定」按鈕出現 = 頁面載好了
    const btn = await ev("(()=>{const e=document.querySelector('[aria-label=\"設定\"],[aria-label=\"Settings\"]');if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
    if (!btn) continue;
    if (!opened) {
      stage = "找到設定按鈕";
      await clickAt(btn); await sleep(1200);
      const item = await ev("(()=>{const e=[...document.querySelectorAll('[role=menuitem]')].find(x=>/^(設定|Settings)/.test((x.innerText||'').trim()));if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
      if (item) { await clickAt(item); opened = true; waitDialog = 0; stage = "點了選單裡的設定"; }
      continue;
    }
    text = (await dialogText()) || "";
    if (text) stage = "設定視窗已打開";
    if (parseMuse(text)) break;
    // 點了卻沒出現設定視窗（電腦很忙時點擊偶爾沒反應）：三次（約 6 秒）後重點一次
    if (!text && ++waitDialog >= 3) opened = false;
  }
  return { href, text, loginPage, stage, renewed: renewTried };
}

function museResult({ text, loginPage, stage, renewed }) {
  const u = parseMuse(text);
  if (u) return { ok: true, ...u, ...(renewed ? { renewed: true } : {}) };
  if (loginPage) return { ok: false, error: "login", ...(renewed ? { renewTried: true } : {}) };
  // 設定視窗根本沒打開＝頁面太慢，不是 Meta 改版（以前都寫成「看不懂」，2026-12-19 誤導）
  if (!String(text || "").trim()) return { ok: false, error: "slow", stage: stage || "頁面載入中", ...(renewed ? { renewTried: true } : {}) };
  // sample：設定視窗開頭的文字，只存在這台電腦的 muse-fail.txt 查原因，不上傳
  return { ok: false, error: "parse", stage, sample: String(text).slice(0, 600) };
}

module.exports = { parseMuse, parseResetDate, readMusePage, museResult, LOGGED_OUT_JS, SAVED_ACCOUNT_JS, NEEDS_CODE_JS };

if (require.main === module) {
  const [, , edge, profile, flag] = process.argv;
  withEdge(edge, profile, async (port) => {
    const c = await openPage(port);
    try { return await readMusePage(c); } finally { c.close(); }
  }).then((page) => {
    if (flag === "--text") { console.log(page.href + "\n----\n" + page.text); return; }
    console.log(JSON.stringify(museResult(page)));
  }).catch((e) => { console.log(JSON.stringify({ ok: false, error: e.message })); process.exitCode = 0; });
}
