// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: deep-gray; icon-glyph: tachometer-alt;

// ============================================================
//  AI 額度小工具：Claude + Gemini App + Antigravity CLI + Codex + Meta Muse
//  注意：Gemini App（gemini.google.com）和 Antigravity CLI 的額度是分開計算的。
//  電腦每 15 分鐘把各家用量上傳到私密 Gist，這裡只讀 Gist，手機不需要登入任何帳號。
//
//  ★ 自訂要顯示哪幾家：點一下小工具（或在 Scriptable 裡按 ▶），在設定畫面點選，照點的順序排
//    （也可以：長按小工具 → 編輯小工具 → Parameter，照順序寫字母；有寫 Parameter 的小工具以它為準）
//  ★ 會自己更新：電腦發佈新版到同一個私密 Gist 後，小工具下次執行就換成新版，不用再貼
//     c=Claude  g=Gemini  a=Antigravity  x=Codex  m=Muse（也可以寫名稱，例如 claude,muse）
//    小尺寸：最多 2 家（預設 cg；只寫一個字母時，第二家換成它）
//    中尺寸：最多 4 家，2×2，順序是 左上、右上、左下、右下（預設 cgxa）
//    大尺寸：最多 5 家，由上往下（預設全部）；加 all → Antigravity 也顯示「Claude 和 GPT」那組
//    鎖定畫面長方形：最多 3 家（預設 cga）；單行：幾家都可以（預設 cga）；圓形：第一家（預設 c）
// ============================================================

// ★ 把電腦 install.ps1 最後印出來的 Gist 代號（或完整網址）貼在這裡
//   只看其中的 32 碼代號，GitHub 帳號改名也不用重貼。
const FEED_URL = "";

// 版本（年月日＋當天第幾版）。發佈新版時一定要調大，手機才會更新（tests/publish-widget.js 會檢查）
const WIDGET_VERSION = 2026121901;
const CODE_FILE = "AI-Usage.widget.js"; // Gist 裡的新版程式

const STALE_MIN = 45;    // 資料超過這麼久沒更新 → 顯示「電腦離線」
const GRACE_MIN = 35;    // 只漏讀一次（資料 35 分鐘內）不顯示 ⚠：電腦每 15 分鐘讀一次，偶爾一次太忙沒讀到很正常
const EXPIRY_WARN_DAYS = 3; // Claude 登入剩幾天內開始提醒

const C_CLAUDE = new Color("#D97757");
const C_GEMINI = new Color("#4C8DF6"); // Gemini App
const C_AGY = new Color("#2FB39A");    // Antigravity
const C_CODEX = new Color("#A78BFA");  // Codex
const C_MUSE = new Color("#EC6FA0");   // Meta Muse
const C_WARN = new Color("#F5A623");
const C_DANGER = new Color("#E5484D");
const C_TRACK = Color.dynamic(new Color("#000000", 0.10), new Color("#FFFFFF", 0.16));
const C_TEXT = Color.dynamic(new Color("#1C1C1E"), new Color("#F2F2F7"));
const C_SUB = Color.dynamic(new Color("#6E6E73"), new Color("#98989F"));
const C_BG = Color.dynamic(new Color("#FFFFFF"), new Color("#1C1C1E"));

const fm = FileManager.local();
const CACHE_DIR = fm.joinPath(fm.documentsDirectory(), "ai-usage-widget");
if (!fm.fileExists(CACHE_DIR)) fm.createDirectory(CACHE_DIR, true);

// ------------------------------------------------------------
//  快取
// ------------------------------------------------------------
function readCache(name) {
  const p = fm.joinPath(CACHE_DIR, name + ".json");
  if (!fm.fileExists(p)) return null;
  try { return JSON.parse(fm.readString(p)); } catch { return null; }
}
function writeCache(name, obj) {
  fm.writeString(fm.joinPath(CACHE_DIR, name + ".json"), JSON.stringify(obj));
}

// ------------------------------------------------------------
//  讀 Gist（電腦每 15 分鐘上傳 Claude + Antigravity 的額度）
// ------------------------------------------------------------
const FEED_FILE = "agy-usage.json";

// 從 FEED_URL 取出 Gist 代號（32 碼英數）。貼代號或貼完整網址都可以。
function gistIdOf(s) {
  const m = String(s || "").match(/[0-9a-f]{32}/i);
  return m ? m[0].toLowerCase() : null;
}

async function fetchText(url) {
  const r = new Request(url);
  r.timeoutInterval = 15;
  r.headers = { Accept: "application/vnd.github+json", "User-Agent": "ai-usage-widget" };
  const text = await r.loadString();
  const code = r.response && r.response.statusCode;
  if (code && code !== 200) throw new Error("http" + code);
  return text;
}

function parseFeed(text) {
  const feed = JSON.parse(text);
  if (!feed || typeof feed !== "object" || !(feed.agy || feed.claude || feed.groups)) throw new Error("parse");
  return feed;
}

// 讀 Gist：先用 GitHub API（只靠 Gist 代號，帳號改名也不受影響）；
// API 失敗（例如每小時次數用完）時，改用上次記下的擁有者拼出 raw 網址再試一次。
async function getFeed() {
  const cache = readCache("feed");
  const id = gistIdOf(FEED_URL);
  if (!id) return { feed: cache ? cache.feed : null, error: "nourl" };
  let firstErr = null;
  try {
    const g = JSON.parse(await fetchText(`https://api.github.com/gists/${id}`));
    const f = g.files && g.files[FEED_FILE];
    if (!f) throw new Error("nofile");
    const feed = parseFeed(f.truncated ? await fetchText(f.raw_url) : f.content);
    writeCache("feed", { feed, owner: g.owner && g.owner.login });
    selfUpdate(g);
    return { feed, error: null };
  } catch (e) {
    firstErr = e.message || "network";
  }
  const owner = cache && cache.owner;
  if (owner) {
    try {
      const feed = parseFeed(await fetchText(`https://gist.githubusercontent.com/${owner}/${id}/raw/${FEED_FILE}?t=${Date.now()}`));
      writeCache("feed", { feed, owner });
      return { feed, error: null };
    } catch (e) { /* 兩種都失敗，回報第一個錯誤 */ }
  }
  return { feed: cache ? cache.feed : null, error: firstErr };
}

// ------------------------------------------------------------
//  自己更新：Gist 裡有更新版的程式，就覆蓋自己這個腳本（下次執行生效）
// ------------------------------------------------------------
let UPDATED_TO = null;
function selfUpdate(g) {
  try {
    const f = g && g.files && g.files[CODE_FILE];
    if (!f || f.truncated || typeof f.content !== "string") return;
    const m = f.content.match(/^const WIDGET_VERSION = (\d+);$/m);
    if (!m || Number(m[1]) <= WIDGET_VERSION) return; // 只會往新版更新
    // 確認是完整的程式（最後一行是 Script.complete();），不是半截或別的東西
    if (!/Script\.complete\(\);\s*$/.test(f.content) || !/^const FEED_URL = ".*";$/m.test(f.content)) return;
    if (typeof module === "undefined" || !module.filename) return;
    const code = f.content.replace(/^const FEED_URL = ".*";$/m, `const FEED_URL = ${JSON.stringify(FEED_URL)};`); // 保留自己的代號
    const sfm = /Mobile Documents/.test(module.filename) ? FileManager.iCloud() : FileManager.local();
    sfm.writeString(module.filename, code);
    UPDATED_TO = Number(m[1]);
  } catch (e) { /* 更新失敗就繼續用目前版本 */ }
}

// ------------------------------------------------------------
//  手機上的設定：每種尺寸要顯示哪幾家（照點的順序）
// ------------------------------------------------------------
const PROVIDERS = [["c", "Claude"], ["g", "Gemini"], ["a", "Antigravity"], ["x", "Codex"], ["m", "Muse"]];
const FAMILIES = [
  ["medium", "中尺寸", 4, "cgxa"], ["small", "小尺寸", 2, "cg"], ["large", "大尺寸", 5, "cgaxm"],
  ["accessoryRectangular", "鎖定畫面・長方形", 3, "cga"], ["accessoryInline", "鎖定畫面・單行", 5, "cga"],
  ["accessoryCircular", "鎖定畫面・圓形", 1, "c"],
];
function readSettings() { return readCache("settings") || {}; }
function savedLetters(family) {
  const s = readSettings()[family];
  return Array.isArray(s) ? s.filter((k) => PROVIDERS.some(([p]) => p === k)) : [];
}
// 參數 > 手機設定 > 預設
function chooseLetters(family, param) {
  const fromParam = paramLetters(param);
  return fromParam.length ? fromParam : savedLetters(family);
}
function describeLetters(ks) {
  return ks.map((k) => PROVIDERS.find(([p]) => p === k)[1]).join("、");
}

function parseClaude(feed) {
  const c = feed && feed.claude;
  if (!c || !c.rows) return { rows: [], at: null, error: "noclaude" };
  const rows = toArr(c.rows).map((r) => {
    if (r.kind === "session") return { label: "5 小時", used: clamp(r.used), reset: r.reset, order: 0 };
    if (r.kind === "weekly_all") return { label: "每週", used: clamp(r.used), reset: r.reset, order: 1 };
    return { label: `${r.model || "模型"} 週`, used: clamp(r.used), reset: r.reset, order: 2 };
  });
  rows.sort((a, b) => a.order - b.order);
  return {
    rows,
    at: c.fetched_at ? Date.parse(c.fetched_at) : null,
    error: c.error ? "pc" : null,
    expires: c.login_expires_at ? Date.parse(c.login_expires_at) : null,
  };
}

// Gemini App（gemini.google.com/usage）：「目前用量」和「每週上限」
function parseGeminiApp(feed) {
  const g = feed && feed.gemini_app;
  if (!g) return { rows: [], at: null, error: "nogemini" };
  const rows = [];
  // 用量頁寫「目前用量」，實際每 5 小時重設（2026-11-23→24 兩次重設時間差 20 小時＝4 個 5 小時）
  if (g.current) rows.push({ label: "5 小時", used: clamp(g.current.used), reset: g.current.reset || null });
  if (g.weekly) rows.push({ label: "每週", used: clamp(g.weekly.used), reset: g.weekly.reset || null });
  return { rows, at: g.fetched_at ? Date.parse(g.fetched_at) : null, error: g.error || null };
}

// Codex（codex app-server 的 account/rateLimits/read）：視窗長度依方案不同（免費版是每月）
function parseCodex(feed) {
  const c = feed && feed.codex;
  if (!c) return { rows: [], at: null, error: "nocodex" };
  const rows = toArr(c.rows).map((r) => ({ label: r.label || "額度", used: clamp(r.used), reset: r.reset || null }));
  return { rows, at: c.fetched_at ? Date.parse(c.fetched_at) : null, error: c.error || null, plan: c.plan || null };
}

// Meta Muse（muse.ai 設定 → 用量）：電腦整理成跟 Codex 一樣的 rows
function parseMuse(feed) {
  const m = feed && feed.muse;
  if (!m) return { rows: [], at: null, error: "nomuse" };
  // Muse 只寫重設「日期」不寫幾點（例如 12月17日）：顯示「12/17 重設」，不顯示猜出來的倒數
  const rows = toArr(m.rows).map((r) => ({ label: r.label || "額度", used: clamp(r.used), reset: r.reset || null, resetLabel: r.reset_label || null }));
  return { rows, at: m.fetched_at ? Date.parse(m.fetched_at) : null, error: m.error || null };
}

// 參數 → 要顯示哪幾家（照順序）：c=Claude、g=Gemini App、a=Antigravity、x=Codex、m=Muse
//   可以寫字母（"cgxm"）或名稱（"codex"、"claude,muse"），大小寫、空白、逗號都可以
function paramLetters(param) {
  const p = String(param || "").toLowerCase().replace(/\ball\b/g, "").trim();
  if (!p) return [];
  const NAMES = { claude: "c", gemini: "g", antigravity: "a", agy: "a", codex: "x", muse: "m", meta: "m" };
  const words = p.split(/[\s,，、]+/).filter(Boolean);
  if (words.every((w) => NAMES[w])) return [...new Set(words.map((w) => NAMES[w]))];
  const letters = p.replace(/[\s,，、]+/g, "");
  if (/^[cgaxm]{1,5}$/.test(letters)) return [...new Set(letters.split(""))];
  return [];
}

// 中尺寸的 2×2 順序：左上、右上、左下、右下
function mediumLayout(ks) {
  return { left: [ks[0], ks[2]].filter(Boolean), right: [ks[1], ks[3]].filter(Boolean) };
}

const SHORT = { "5 小時": "5h", "每週": "週", "每月": "月" };
function shortLabel(l) { return SHORT[l] || l; }

const AGY_GROUP_LABEL = {
  "Gemini Models": "Gemini",
  "Claude and GPT models": "Claude/GPT",
};

function agySource(feed) {
  if (!feed) return { groups: [], at: null, error: null };
  if (feed.agy) {
    return {
      groups: feed.agy.groups || [],
      at: feed.agy.fetched_at ? Date.parse(feed.agy.fetched_at) : null,
      error: feed.agy.error ? "pc" : null,
    };
  }
  // 舊版 (v1) 格式
  return { groups: feed.groups || [], at: feed.fetched_at ? Date.parse(feed.fetched_at) : null, error: null };
}

function parseAgy(groups, showAll) {
  const rows = [];
  for (const g of groups || []) {
    const isMain = g.name === "Gemini Models";
    const isThird = g.name === "Claude and GPT models";
    if (isThird && !showAll) continue;
    const prefix = AGY_GROUP_LABEL[g.name] || g.name.replace(/^Gemini\s+(\d+(\.\d+)?\s+)?/, "");
    for (const b of g.buckets || []) {
      if (b.disabled) continue; // 暫不適用的限制（例如 Claude/GPT 的 5 小時），不要顯示成 0%
      const win = b.window === "5h" ? "5 小時" : b.window === "weekly" ? "每週" : b.window;
      const label = isMain ? win : `${prefix} ${b.window === "5h" ? "5h" : "週"}`;
      const order = (isMain ? 0 : isThird ? 20 : 10) + (b.window === "5h" ? 0 : 1);
      rows.push({ label, used: clamp((1 - Number(b.remaining)) * 100), reset: b.reset || null, order });
    }
  }
  rows.sort((a, b) => a.order - b.order);
  return rows;
}

// ------------------------------------------------------------
//  工具函式
// ------------------------------------------------------------
// PowerShell 只有一筆資料時會存成單一物件而不是清單，兩種都要能讀
function toArr(x) { return Array.isArray(x) ? x : x ? [x] : []; }

function clamp(n) { return Math.max(0, Math.min(100, Math.round(n))); }

function colorFor(used, base) {
  if (used >= 90) return C_DANGER;
  if (used >= 70) return C_WARN;
  return base;
}

function untilText(iso) {
  if (!iso) return "";
  let ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "已重置";
  const m = Math.floor(ms / 60e3);
  const d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60), mm = m % 60;
  if (d > 0) return `${d}天${h}時`;
  if (h > 0) return `${h}時${mm}分`;
  return `${mm}分`;
}

// 鎖定畫面用的短倒數：不到 1 小時寫分鐘，不到 1 天寫小時（無條件捨去），其餘寫天
function lockUntil(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!Number.isFinite(ms)) return "";
  if (ms <= 0) return "已重置";
  const m = Math.floor(ms / 60e3);
  if (m < 60) return `${m}分`;
  if (m < 1440) return `${Math.floor(m / 60)}時`;
  return `${Math.floor(m / 1440)}天`;
}

function agoText(ts) {
  if (!ts) return "";
  const m = Math.floor((Date.now() - ts) / 60e3);
  if (m < 1) return "剛剛";
  if (m < 60) return `${m}分前`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}時前`;
  return `${Math.floor(h / 24)}天前`;
}

function barImage(w, h, pct, color) {
  const ctx = new DrawContext();
  ctx.size = new Size(w, h);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const r = h / 2;
  const track = new Path();
  track.addRoundedRect(new Rect(0, 0, w, h), r, r);
  ctx.addPath(track);
  ctx.setFillColor(C_TRACK);
  ctx.fillPath();
  if (pct > 0) {
    const fw = Math.max(h, (w * pct) / 100);
    const fill = new Path();
    fill.addRoundedRect(new Rect(0, 0, fw, h), r, r);
    ctx.addPath(fill);
    ctx.setFillColor(color);
    ctx.fillPath();
  }
  return ctx.getImage();
}

function ringImage(size, pct, color) {
  const ctx = new DrawContext();
  ctx.size = new Size(size, size);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const lw = size * 0.12, c = size / 2, rad = c - lw / 2;
  const arc = (from, to, col) => {
    const pts = [];
    const steps = Math.max(2, Math.ceil((to - from) * 60));
    for (let i = 0; i <= steps; i++) {
      const a = -Math.PI / 2 + 2 * Math.PI * (from + ((to - from) * i) / steps);
      pts.push(new Point(c + rad * Math.cos(a), c + rad * Math.sin(a)));
    }
    const p = new Path();
    p.addLines(pts);
    ctx.addPath(p);
    ctx.setStrokeColor(col);
    ctx.setLineWidth(lw);
    ctx.strokePath();
  };
  arc(0, 1, new Color("#FFFFFF", 0.25));
  if (pct > 0) arc(0, pct / 100, color);
  return ctx.getImage();
}

const ERR_TEXT = {
  nourl: "尚未設定 FEED_URL",
  http404: "找不到 Gist（代號錯了？）",
  http403: "GitHub 暫時限制讀取",
  http429: "GitHub 暫時限制讀取",
  nofile: "Gist 裡沒有額度資料",
  noclaude: "電腦尚未上傳 Claude 資料",
  nogemini: "電腦尚未上傳 Gemini 資料",
  nocodex: "電腦尚未上傳 Codex 資料",
  nomuse: "電腦尚未上傳 Muse 資料",
};

// ------------------------------------------------------------
//  畫面
// ------------------------------------------------------------
function addHeader(stack, title, color, note, noteColor) {
  const h = stack.addStack();
  h.centerAlignContent();
  const dot = h.addText("●");
  dot.font = Font.systemFont(8);
  dot.textColor = color;
  h.addSpacer(4);
  const t = h.addText(title);
  t.font = Font.boldSystemFont(12);
  t.textColor = C_TEXT;
  h.addSpacer();
  if (note) {
    const n = h.addText(note);
    n.font = Font.systemFont(9);
    n.textColor = noteColor || C_SUB;
    n.lineLimit = 1;
  }
}

function addRow(stack, row, base, width, compact) {
  const col = colorFor(row.used, base);
  const top = stack.addStack();
  top.centerAlignContent();
  const l = top.addText(row.label);
  l.font = Font.mediumSystemFont(compact ? 10 : 11);
  l.textColor = C_SUB;
  l.lineLimit = 1;
  top.addSpacer();
  // 重設倒數：所有尺寸都顯示（2026-11-24 使用者要求；精簡版字小一點）
  if (row.resetLabel || row.reset) {
    const r = top.addText((row.resetLabel ? row.resetLabel + " 重設" : untilText(row.reset)) + (compact ? " " : "  "));
    r.font = Font.systemFont(compact ? 8.5 : 9);
    r.textColor = C_SUB;
    r.lineLimit = 1;
  }
  const p = top.addText(row.used + "%");
  p.font = Font.boldMonospacedSystemFont(compact ? 11 : 12);
  p.textColor = col;
  stack.addSpacer(2);
  const img = stack.addImage(barImage(width, compact ? 4 : 5, row.used, col));
  img.imageSize = new Size(width, compact ? 4 : 5);
}

function addSection(stack, title, color, rows, note, noteColor, width, compact, errMsg) {
  addHeader(stack, title, color, note, noteColor);
  stack.addSpacer(compact ? 4 : 6);
  if (!rows || rows.length === 0) {
    const e = stack.addText(errMsg || "沒有資料");
    e.font = Font.systemFont(10);
    e.textColor = C_SUB;
    return;
  }
  rows.forEach((r, i) => {
    if (i > 0) stack.addSpacer(compact ? 4 : 6);
    addRow(stack, r, color, width, compact);
  });
}

// 右上角的小字：多久前更新、電腦離線、或電腦那邊讀取失敗
//   先判斷「手機讀不到 Gist」，再判斷「電腦太久沒上傳」，兩者不能混在一起
//   （2026-11-19 曾因帳號改名讀不到，卻誤顯示成電腦離線）
// 電腦最後一次上傳的時間（整份資料的 fetched_at）。用來分辨「電腦離線」和「只有某一家讀不到」
let FEED_AT = null;

function sourceNote(at, srcError, netError) {
  if (netError) return { text: "讀取失敗" + (at ? " · " + agoText(at) : ""), color: C_WARN };
  if (!at) return { text: "", color: C_SUB };
  if (Date.now() - at > STALE_MIN * 60e3) {
    // 電腦還有在上傳（其他家是新的），只是這一家讀不到：不能說電腦離線（2026-12-08 Claude 讀取失敗被誤顯示成電腦離線）
    const pcAlive = FEED_AT && Date.now() - FEED_AT <= STALE_MIN * 60e3;
    return { text: (pcAlive ? "讀取失敗 · " : "電腦離線 · ") + agoText(at), color: C_WARN };
  }
  // 2026-12-19：Muse 只有一次沒讀到（資料 20 分鐘前）就顯示「⚠ 20分前」，看起來像壞掉。現在超過 35 分鐘（連續漏讀）才提醒
  if (srcError && Date.now() - at > GRACE_MIN * 60e3) return { text: "⚠︎ " + agoText(at), color: C_WARN };
  return { text: agoText(at), color: C_SUB };
}

// Claude 登入快到期（剩 EXPIRY_WARN_DAYS 天內）或已過期時的提醒文字，否則 null
function expiryText(expires) {
  if (!expires || !Number.isFinite(expires)) return null;
  const ms = expires - Date.now();
  if (ms <= 0) return "需重新登入";
  if (ms > EXPIRY_WARN_DAYS * 86400e3) return null;
  return "登入剩 " + untilText(new Date(expires).toISOString());
}

function pick(rows, labels) {
  return (rows || []).filter((r) => labels.includes(r.label));
}

async function buildWidget(family, param) {
  const showAll = /\ball\b/i.test(param);
  const { feed, error: netErr } = await getFeed();
  FEED_AT = feed && feed.fetched_at ? Date.parse(feed.fetched_at) : null;
  const claude = parseClaude(feed);
  const agy = agySource(feed);
  const app = parseGeminiApp(feed);
  const codex = parseCodex(feed);
  const muse = parseMuse(feed);
  const noData = ERR_TEXT[netErr] || (netErr ? "讀取失敗" : null);
  const exp = expiryText(claude.expires);
  const loginNote = (src, who) => (src.error === "login" && !netErr ? { text: who + " 需重新登入", color: C_DANGER } : null);

  // 四家的資料整理成同一種格式
  const P = {
    c: { name: "Claude", lock: "Claude", short: "C", color: C_CLAUDE, rows: claude.rows, first: "5 小時",
         note: exp ? { text: exp, color: C_DANGER } : sourceNote(claude.at, claude.error === "pc", netErr),
         err: noData || ERR_TEXT[claude.error] || null },
    g: { name: "Gemini", lock: "Gemini", short: "G", color: C_GEMINI, rows: app.rows, first: "5 小時",
         note: loginNote(app, "Google") || sourceNote(app.at, app.error && app.error !== "nogemini", netErr),
         err: noData || (app.error === "nogemini" ? ERR_TEXT.nogemini : null) },
    a: { name: "Antigravity", lock: "Antigravity", short: "A", color: C_AGY, first: "5 小時",
         rows: pick(parseAgy(agy.groups, false), ["5 小時", "每週"]), allRows: parseAgy(agy.groups, true),
         note: sourceNote(agy.at, agy.error, netErr), err: noData },
    x: { name: "Codex", lock: "Codex", short: "Cx", color: C_CODEX, rows: codex.rows, first: null,
         note: loginNote(codex, "Codex") || sourceNote(codex.at, codex.error && codex.error !== "nocodex", netErr),
         err: noData || (codex.error === "nocodex" ? ERR_TEXT.nocodex : null) },
    m: { name: "Muse", lock: "Muse", short: "M", color: C_MUSE, rows: muse.rows, first: "5 小時",
         note: loginNote(muse, "Muse") || sourceNote(muse.at, muse.error && muse.error !== "nomuse", netErr),
         err: noData || (muse.error === "nomuse" ? ERR_TEXT.nomuse : null) },
  };
  // 各家在精簡版（小、中尺寸）顯示的兩列
  const shortRows = (k) => (k === "c" ? pick(P.c.rows, ["5 小時", "每週"]) : k === "a" ? P.a.rows : P[k].rows.slice(0, 2));
  const firstRow = (k) => (P[k].first ? pick(P[k].rows, [P[k].first])[0] : null) || P[k].rows[0];
  const pct = (r) => (r ? r.used + "%" : "—");
  const letters = chooseLetters(family, param);
  const section = (stack, k, rows, width, compact) =>
    addSection(stack, P[k].name, P[k].color, rows, P[k].note.text, P[k].note.color, width, compact, P[k].err);
  const two = (k) => P[k].rows.slice(0, 2);

  const w = new ListWidget();
  w.refreshAfterDate = new Date(Date.now() + 15 * 60e3);

  // ---------- 鎖定畫面 ----------
  if (family === "accessoryInline") {
    const ks = letters.length ? letters : ["c", "g", "a"];
    w.addText(ks.map((k) => `${P[k].short} ${pct(firstRow(k))}`).join(" · "));
    return w;
  }
  if (family === "accessoryCircular") {
    const k = letters[0] || "c";
    const r = firstRow(k);
    w.addAccessoryWidgetBackground = true;
    const s = w.addStack();
    s.layoutVertically();
    s.centerAlignContent();
    const img = s.addImage(ringImage(56, r ? r.used : 0, Color.white()));
    img.imageSize = new Size(44, 44);
    img.centerAlignImage();
    const t = s.addText(`${P[k].short} ${r ? r.used : "—"}`);
    t.font = Font.boldSystemFont(11);
    t.centerAlignText();
    return w;
  }
  if (family === "accessoryRectangular") {
    const ks = (letters.length ? letters : ["c", "g", "a"]).slice(0, exp ? 2 : 3); // 登入快到期的提醒比第三家重要
    for (const k of ks) {
      // 不寫「5h／週」，改放重設倒數（短的是 5 小時、長的是每週／每月）（2026-11-24 使用者要求）
      // 倒數只寫到小時或天：完整寫法（4時59分）最長要縮到 60%，超過 iPhone 的 70% 下限會被切掉
      const parts = two(k).map((r) => `${pct(r)} ${r.resetLabel || (r.reset ? lockUntil(r.reset) : "")}`.trim());
      const t = w.addText(`${P[k].lock} ${parts.length ? parts.join(" ") : "—"}`);
      t.font = Font.semiboldSystemFont(13);
      t.lineLimit = 1;
      t.minimumScaleFactor = 0.7;
    }
    if (exp) {
      const t = w.addText("⚠︎ Claude " + exp);
      t.font = Font.semiboldSystemFont(11);
    }
    return w;
  }

  // ---------- 主畫面 ----------
  w.backgroundColor = C_BG;

  if (family === "small") {
    // 預設 Claude + Gemini App；參數可換第二家（例如 codex），或指定兩家（例如 gx）
    const ks = letters.length >= 2 ? letters.slice(0, 2)
      : letters.length === 1 && letters[0] !== "c" ? ["c", letters[0]] : ["c", "g"];
    w.setPadding(10, 12, 10, 12);
    section(w, ks[0], shortRows(ks[0]), 128, true);
    if (ks[1]) {
      w.addSpacer();
      section(w, ks[1], shortRows(ks[1]), 128, true);
    }
    return w;
  }

  if (family === "large") {
    // 預設全部（還沒設定 Muse 的話不顯示 Muse）；參數可以選幾家、照順序（2026-12-11 使用者要求可自訂）
    const ks = letters.length ? letters : ["c", "g", "a", "x"].concat(feed && feed.muse ? ["m"] : []);
    const tight = ks.length >= 5; // 五家都放：每家都用精簡版才放得下
    w.setPadding(14, 16, 14, 16);
    const width = 290;
    ks.forEach((k, i) => {
      if (i > 0) w.addSpacer(tight ? 8 : 10);
      const rows = k === "a"
        ? (showAll ? P.a.allRows : P.a.allRows.filter((r) => !/^Claude\/GPT/.test(r.label)))
        : tight ? shortRows(k) : P[k].rows;
      section(w, k, rows, width, tight || k === "a" || k === "x" || k === "m");
    });
    w.addSpacer();
    return w;
  }

  // medium（預設）：2×2，順序是 左上、右上、左下、右下；預設 cgxa＝左 Claude / Codex，右 Gemini / Antigravity
  // 間距依 2026-11-24 實機截圖調整：原本上下兩組只隔 4 點，底下空了 24.5 點
  const GROUP_GAP = 14;
  w.setPadding(14, 14, 10, 14);
  const row = w.addStack();
  row.topAlignContent();
  const width = 138;
  const layout = mediumLayout(letters.length ? letters.slice(0, 4) : ["c", "g", "x", "a"]);
  [layout.left, layout.right].forEach((col, ci) => {
    if (ci > 0) row.addSpacer(16);
    const s = row.addStack();
    s.layoutVertically();
    col.forEach((k, i) => {
      if (i > 0) s.addSpacer(GROUP_GAP);
      section(s, k, shortRows(k), width, true);
    });
  });
  w.addSpacer();
  return w;
}

// 選某一種尺寸要顯示哪幾家：點一下加入（排在最後），再點一下拿掉。每點一次就存好。
async function pickProviders(family, label, max, def) {
  const t = new UITable();
  t.showSeparators = true;
  let sel = savedLetters(family);
  let msg = "";
  const save = () => {
    const s = readSettings();
    if (sel.length) s[family] = sel; else delete s[family];
    writeCache("settings", s);
  };
  const draw = () => {
    t.removeAllRows();
    const h = new UITableRow();
    h.isHeader = true;
    h.height = 88;
    const pos = family === "medium" ? "順序：1 左上、2 右上、3 左下、4 右下。" : family === "large" ? "由上往下排。" : "";
    h.addText(label, `最多 ${max} 家，照你點的順序排。${pos}\n點一下加入、再點一下拿掉，會自動存好。` + (msg ? "\n" + msg : ""));
    t.addRow(h);
    for (const [k, name] of PROVIDERS) {
      const r = new UITableRow();
      r.dismissOnSelect = false;
      r.height = 48;
      const i = sel.indexOf(k);
      r.addText((i >= 0 ? `${i + 1}.  ` : "      ") + name);
      const c = r.addText(i >= 0 ? "✓" : "");
      c.rightAligned();
      r.onSelect = () => {
        msg = "";
        if (i >= 0) sel.splice(i, 1);
        else if (sel.length >= max) msg = `⚠︎ 已經選滿 ${max} 家，先點掉一家再加。`;
        else sel.push(k);
        save(); draw(); t.reload();
      };
      t.addRow(r);
    }
    const reset = new UITableRow();
    reset.dismissOnSelect = false;
    reset.height = 48;
    reset.addText(`恢復預設（${describeLetters(def.split(""))}）`);
    reset.onSelect = () => { sel = []; msg = ""; save(); draw(); t.reload(); };
    t.addRow(reset);
  };
  draw();
  await t.present();
}

// 點小工具或在 App 裡按 ▶：設定畫面
async function settingsMenu() {
  while (true) {
    const a = new Alert();
    a.title = "AI 額度小工具";
    a.message = `版本 ${WIDGET_VERSION}\n要設定哪一種尺寸顯示哪幾家？\n（有在小工具 Parameter 寫字母的，以 Parameter 為準）\n改完後，主畫面的小工具要等 iPhone 下次重新整理（通常 15 分鐘內）才會變。` + (UPDATED_TO ? `\n\n已更新到新版 ${UPDATED_TO}，下次打開生效。` : "");
    a.addAction("預覽中尺寸");
    for (const [fam, label, , def] of FAMILIES) {
      const cur = savedLetters(fam);
      a.addAction(`${label}：${cur.length ? describeLetters(cur) : "預設（" + describeLetters(def.split("")) + "）"}`);
    }
    a.addCancelAction("完成");
    const i = await a.presentSheet();
    if (i === -1) return;
    if (i === 0) { const w = await buildWidget("medium", ""); await w.presentMedium(); continue; }
    const [fam, label, max, def] = FAMILIES[i - 1];
    await pickProviders(fam, label, max, def);
  }
}

if (config.runsInWidget) {
  const w = await buildWidget(config.widgetFamily || "medium", args.widgetParameter || "");
  Script.setWidget(w);
} else {
  await getFeed(); // 順便檢查有沒有新版
  await settingsMenu();
}
Script.complete();
