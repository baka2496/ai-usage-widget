// 背景（看不見的）Edge 共用工具：啟動、開分頁、透過除錯埠操作、關閉。
// Gemini 和 Muse 共用同一個專用設定檔，以前各開一次 Edge；電腦很忙時光啟動 Edge 就要 20～60 秒，
// 一次執行要付兩次（2026-12-19 Gemini 107 秒＋Muse 79 秒，Muse 來不及就顯示 ⚠）。
// 現在 read-edge-usage.js 只開一次 Edge，兩個分頁同時讀。
"use strict";
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 電腦 CPU 100% 時 Edge 要 20 秒以上才開得起來（2026-12-19「專用 Edge 沒有啟動」），等到 60 秒
const EDGE_START_MS = 60000;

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

// 啟動背景 Edge，回傳 { port, proc }
async function launchEdge(edge, profile) {
  try { fs.unlinkSync(path.join(profile, "DevToolsActivePort")); } catch {}
  const proc = spawn(edge, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--window-size=1280,900",
    // 兩個分頁同時讀：不讓 Edge 把「背景分頁」放慢或暫停（不加的話兩頁都讀不到）
    "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows",
    `--user-data-dir=${profile}`, "--remote-debugging-port=0", "about:blank",
  ], { stdio: "ignore", windowsHide: true });
  try {
    return { port: await waitPort(profile, EDGE_START_MS), proc };
  } catch (e) {
    try { proc.kill(); } catch {}
    throw e;
  }
}

// 開一個自己專用的新分頁，回傳已連上的 cdp 連線。
// 不能用「第幾個分頁」：Edge 的分頁清單順序會變，兩家同時讀時曾經連到同一個分頁、互相把對方的網址蓋掉，
// 兩家都讀不到（2026-12-19 實測）。
async function openPage(port) {
  // 新版 Edge 開新分頁要用 PUT；回傳的就是這個新分頁
  const r = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
  if (!r.ok) throw new Error("開不了 Edge 新分頁");
  const t = await r.json();
  const c = cdp(t.webSocketDebuggerUrl);
  await c.ready;
  // 兩個分頁都當成「正在看的那一頁」：背景分頁點按鈕沒反應（Muse 要點「設定」才讀得到）
  await c.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  return c;
}

// 關掉整個背景 Edge。只結束啟動的那個程序不夠：Edge 會交給別的程序，
// 每次都留下約 13 個在背景吃記憶體（2026-12-11 發現）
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

// 開 Edge → 做事 → 一定關掉
async function withEdge(edge, profile, fn) {
  const { port, proc } = await launchEdge(edge, profile);
  try { return await fn(port); } finally { await closeBrowser(port, proc); }
}

module.exports = { sleep, EDGE_START_MS, waitPort, cdp, launchEdge, openPage, closeBrowser, withEdge };
