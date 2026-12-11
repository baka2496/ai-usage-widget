// 在電腦上畫出小工具的預覽圖（HTML），用來檢查排版。不是 iPhone 實機，大小是近似值。
// 用法：node tests/render-mockup.js <資料.json> <輸出.html> [尺寸:參數 ...]
//   例：node tests/render-mockup.js agy-usage.json out.html medium: medium:mcga small:cm large: accessoryRectangular:cgm
// 資料用電腦上傳的 agy-usage.json（真實數字）。
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "iphone", "AI-Usage.js"), "utf8");
// iPhone 15 / 16（6.1 吋）主畫面小工具大小（點）
const SIZE = { small: [158, 158], medium: [338, 158], large: [338, 354], accessoryRectangular: [172, 76], accessoryInline: [257, 22], accessoryCircular: [76, 76] };

function render(feed, family, param) {
  const mkNode = (type) => ({ type, children: [], dir: "h", align: "start" });
  const stackApi = (node) => new Proxy(node, {
    get(t, k) {
      if (k === "then") return undefined;
      if (k === "addStack") return () => { const s = mkNode("stack"); t.children.push(s); return stackApi(s); };
      if (k === "addText") return (x) => { const n = { type: "text", text: String(x), font: { size: 17, weight: 400 }, color: null }; t.children.push(n); return n; };
      if (k === "addImage") return (img) => { const n = { type: "image", img }; t.children.push(n); return n; };
      if (k === "addSpacer") return (len) => { t.children.push({ type: "spacer", len: len == null ? null : len }); };
      if (k === "layoutVertically") return () => { t.dir = "v"; };
      if (k === "layoutHorizontally") return () => { t.dir = "h"; };
      if (k === "centerAlignContent") return () => { t.align = "center"; };
      if (k === "topAlignContent") return () => { t.align = "start"; };
      if (k === "setPadding") return (a, b, c, d) => { t.padding = [a, b, c, d]; };
      if (k in t) return t[k];
      return () => {};
    },
    set(t, k, v) { t[k] = v; return true; },
  });
  const root = mkNode("stack"); root.dir = "v"; root.root = true;
  function Color(hex, alpha) { this.hex = hex; this.alpha = alpha == null ? 1 : alpha; }
  Color.dynamic = (light, dark) => dark;           // 用深色模式畫（跟實機截圖一樣）
  Color.white = () => new Color("#FFFFFF");
  const F = (weight, mono) => (size) => ({ size, weight, mono: !!mono });
  const Font = { systemFont: F(400), mediumSystemFont: F(500), semiboldSystemFont: F(600), boldSystemFont: F(700), boldMonospacedSystemFont: F(700, true) };
  function DrawContext() { this.ops = []; this.path = null; }
  DrawContext.prototype = {
    addPath(p) { this.path = p; },
    setFillColor(c) { this.fill = c; }, setStrokeColor(c) { this.stroke = c; }, setLineWidth() {},
    fillPath() { this.ops.push({ kind: "fill", w: this.path.rect ? this.path.rect.w : 0, color: this.fill }); },
    strokePath() { this.ops.push({ kind: "stroke", color: this.stroke }); },
    getImage() { return { w: this.size.w, h: this.size.h, ops: this.ops }; },
  };
  function Path() { this.addRoundedRect = (r) => { this.rect = r; }; this.addLines = () => {}; }
  function Size(w, h) { this.w = w; this.h = h; }
  function Rect(x, y, w, h) { this.w = w; this.h = h; }
  const store = {};
  const ctx = {
    console, Date, Math, JSON, Number, String, Array, Object, Error, Promise,
    ListWidget: function () { return stackApi(root); }, Color, Font, Size, Rect, Point: function () {}, Path, DrawContext,
    FileManager: { local: () => ({ documentsDirectory: () => "/d", joinPath: (a, b) => a + "/" + b, fileExists: (p) => p in store || p === "/d/ai-usage-widget", createDirectory() {}, readString: (p) => store[p], writeString: (p, s) => { store[p] = s; } }) },
    Request: function (url) { this.loadString = async () => { this.response = { statusCode: 200 }; return JSON.stringify({ owner: { login: "x" }, files: { "agy-usage.json": { truncated: false, content: JSON.stringify(feed) } } }); }; },
    config: { runsInWidget: true, widgetFamily: family }, args: { widgetParameter: param },
    Script: { setWidget() {}, complete() {} },
  };
  vm.createContext(ctx);
  const code = SRC.replace(/const FEED_URL = ".*";/, 'const FEED_URL = "0123456789abcdef0123456789abcdef";');
  return vm.runInContext("(async()=>{" + code + "\n})()", ctx).then(() => root);
}

const css = (c) => (c ? (c.alpha < 1 ? `rgba(${parseInt(c.hex.slice(1, 3), 16)},${parseInt(c.hex.slice(3, 5), 16)},${parseInt(c.hex.slice(5, 7), 16)},${c.alpha})` : c.hex) : "#F2F2F7");
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
function html(n, parentDir) {
  if (n.type === "spacer") return n.len == null ? `<div style="flex:1 1 0"></div>` : `<div style="flex:0 0 ${n.len}px"></div>`;
  if (n.type === "text") {
    const f = n.font || { size: 17, weight: 400 };
    return `<span style="font:${f.weight} ${f.size}px ${f.mono ? "ui-monospace,Consolas" : "-apple-system,'Segoe UI','Microsoft JhengHei'"};color:${css(n.textColor || n.color)};white-space:nowrap;line-height:1.2;align-self:${parentDir === "v" ? "flex-start" : "auto"};overflow:hidden;text-overflow:clip">${esc(n.text)}</span>`;
  }
  if (n.type === "image") {
    const im = n.img || {}; const sz = n.imageSize || { w: im.w, h: im.h };
    if (im.ops && im.ops.some((o) => o.kind === "stroke")) return `<div style="width:${sz.w}px;height:${sz.h}px;border-radius:50%;border:5px solid ${css(im.ops[im.ops.length - 1].color)}"></div>`;
    const [track, fill] = im.ops || [];
    return `<div style="flex:0 0 auto;align-self:flex-start;position:relative;width:${sz.w}px;height:${sz.h}px;border-radius:${sz.h / 2}px;background:${css(track && track.color)}">${fill ? `<div style="position:absolute;left:0;top:0;height:100%;width:${fill.w}px;border-radius:${sz.h / 2}px;background:${css(fill.color)}"></div>` : ""}</div>`;
  }
  const p = n.padding ? `padding:${n.padding[0]}px ${n.padding[3]}px ${n.padding[2]}px ${n.padding[1]}px;` : "";
  const dir = n.dir === "v" ? "column" : "row";
  // 直向 stack 裡的橫向 stack 會撐滿寬度（裡面的 addSpacer() 才能把右邊的字推到最右邊，跟 iPhone 一樣）
  const align = n.dir === "v" ? "stretch" : n.align === "center" ? "center" : "flex-start";
  return `<div style="display:flex;flex-direction:${dir};align-items:${align};${p}${n.root ? "height:100%;box-sizing:border-box;" : ""}">${n.children.map((c) => html(c, n.dir)).join("")}</div>`;
}

if (require.main === module) {
  const [, , dataFile, out, ...specs] = process.argv;
  const feed = JSON.parse(fs.readFileSync(dataFile, "utf8").replace(/^﻿/, ""));
  (async () => {
    const cards = [];
    for (const spec of specs) {
      const [family, param = ""] = spec.split(":");
      const root = await render(feed, family, param);
      const [w, h] = SIZE[family];
      const lock = family.startsWith("accessory");
      const bg = lock ? "transparent" : css(root.backgroundColor) || "#1C1C1E";
      cards.push(`<figure style="margin:0 24px 24px 0;display:inline-block;vertical-align:top"><div style="width:${w}px;height:${h}px;border-radius:${lock ? 8 : 22}px;background:${bg};overflow:hidden;${lock ? "outline:1px dashed #555;" : ""}">${html(root)}</div><figcaption style="color:#aaa;font:12px 'Microsoft JhengHei';margin-top:6px">${family}${param ? "　參數：" + esc(param) : "　（沒寫參數）"}</figcaption></figure>`);
    }
    fs.writeFileSync(out, `<meta charset=utf-8><body style="background:#000;margin:20px;color:#fff">${cards.join("")}</body>`);
  })();
}

module.exports = { render };
