// 讀取 Meta Muse 的用量（muse.ai → 設定 → 一般 → 使用量），輸出一行 JSON。
// 用法：node read-muse-usage.js <Edge 路徑> <專用設定檔資料夾> [--text]
//   --text：只印出設定視窗的文字（除錯用；不會讀聊天內容）
// 做法：用專用的 Edge 設定檔（已登入 Muse），在背景（不開視窗）開 muse.ai，
//       按 Ctrl+,（或點左下角「設定」）打開設定視窗，讀出「使用量」那一段。
// 這不是 Meta 官方介面：Meta 改版時，可能要更新 parseMuse()。
// 只讀設定視窗（[role=dialog]）裡的文字，不讀聊天內容。
"use strict";
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const URL_HOME = "https://muse.ai/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const EDGE_START_MS = 60000;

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

async function waitPort(profile, ms) {
  const f = path.join(profile, "DevToolsActivePort");
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const port = fs.readFileSync(f, "utf8").split(/\r?\n/)[0].trim(); if (port) return port; } catch {}
    await sleep(300);
  }
  throw new Error("專用 Edge 沒有啟動（登入用的視窗還開著的話，關掉就好）");
}

function cdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); }
  };
  const ready = new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error("連不上 Edge 除錯埠")); });
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  return { ready, send, close: () => ws.close() };
}

// 關掉整個背景 Edge。只結束啟動的那個程序不夠：Edge 會交給別的程序，留下一堆在背景（2026-12-11 發現）
async function closeBrowser(port, proc) {
  try {
    const v = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json();
    const b = cdp(v.webSocketDebuggerUrl);
    await b.ready;
    await Promise.race([b.send("Browser.close"), sleep(3000)]);
    b.close();
  } catch {}
  try { proc.kill(); } catch {}
}

async function settingsText(edge, profile, timeoutMs = 45000) {
  try { fs.unlinkSync(path.join(profile, "DevToolsActivePort")); } catch {}
  const proc = spawn(edge, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--window-size=1280,900",
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  let port = null;
  try {
    // 電腦 CPU 100% 時 Edge 要 20 秒以上才開得起來（2026-12-19「專用 Edge 沒有啟動」），等到 60 秒
    port = await waitPort(profile, EDGE_START_MS);
    const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    const page = list.find((t) => t.type === "page");
    if (!page) throw new Error("找不到 Edge 分頁");
    const c = cdp(page.webSocketDebuggerUrl);
    await c.ready;
    const ev = async (expr) => { const r = await c.send("Runtime.evaluate", { expression: expr, returnByValue: true }); return r.result && r.result.result ? r.result.result.value : null; };
    const clickAt = async (pos) => { for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await c.send("Input.dispatchMouseEvent", { type, x: pos[0], y: pos[1], button: "left", clickCount: 1 }); };
    const dialogText = () => ev("[...document.querySelectorAll('[role=dialog]')].map(e=>e.innerText).join('\\n')");
    await c.send("Page.navigate", { url: URL_HOME });
    const end = Date.now() + timeoutMs;
    let href = "", text = "", loginPage = false, opened = false;
    while (Date.now() < end) {
      await sleep(2000);
      href = (await ev("location.href")) || "";
      loginPage = !/^https:\/\/muse\.ai\//.test(href) || !!(await ev("!!document.querySelector('a[href*=\"login\"],button[data-testid*=login]') && !document.querySelector('[aria-label=\"設定\"],[aria-label=\"Settings\"]')"));
      if (loginPage) break;
      // 左下角「設定」按鈕出現 = 頁面載好了
      const btn = await ev("(()=>{const e=document.querySelector('[aria-label=\"設定\"],[aria-label=\"Settings\"]');if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
      if (!btn) continue;
      if (!opened) {
        await clickAt(btn); await sleep(1200);
        const item = await ev("(()=>{const e=[...document.querySelectorAll('[role=menuitem]')].find(x=>/^(設定|Settings)/.test((x.innerText||'').trim()));if(!e)return null;const r=e.getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
        if (item) { await clickAt(item); opened = true; }
        continue;
      }
      text = (await dialogText()) || "";
      if (parseMuse(text)) break;
    }
    c.close();
    return { href, text, loginPage };
  } finally {
    if (port) await closeBrowser(port, proc); else { try { proc.kill(); } catch {} }
  }
}

module.exports = { parseMuse, parseResetDate };

if (require.main === module) {
  const [, , edge, profile, flag] = process.argv;
  (async () => {
    const { href, text, loginPage } = await settingsText(edge, profile);
    if (flag === "--text") { console.log(href + "\n----\n" + text); return; }
    const u = parseMuse(text);
    if (u) { console.log(JSON.stringify({ ok: true, ...u })); return; }
    console.log(JSON.stringify({ ok: false, error: loginPage ? "login" : "parse" }));
  })().catch((e) => { console.log(JSON.stringify({ ok: false, error: e.message })); process.exitCode = 0; });
}
