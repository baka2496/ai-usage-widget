// 把新版手機程式放到私密 Gist（AI-Usage.widget.js），手機上的小工具下次執行就會自己更新。
// 用法：node tests/publish-widget.js
// 會先檢查：小工具測試、手機檔案（語法、編碼）全部通過，而且版本號比 Gist 上的大，否則不發佈。
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

const root = path.join(__dirname, "..");
const cfg = JSON.parse(fs.readFileSync(path.join(os.homedir(), "ai-usage-widget", "config.json"), "utf8").replace(/^﻿/, ""));
const gh = cfg.gh_path || "gh";
const run = (args) => execFileSync(process.execPath, args, { cwd: root, stdio: "inherit" });

// 1. 測試全部要過
run([path.join(__dirname, "widget.test.js")]);
run([path.join(__dirname, "make-mine.js")]);
run([path.join(__dirname, "phone-script.test.js")]);

// 2. 版本要比 Gist 上的新
const code = fs.readFileSync(path.join(root, "iphone", "AI-Usage.mine.js"), "utf8");
const ver = Number(code.match(/^const WIDGET_VERSION = (\d+);$/m)[1]);
const gist = JSON.parse(execFileSync(gh, ["api", `gists/${cfg.gist_id}`], { encoding: "utf8", maxBuffer: 20e6 }));
const cur = gist.files["AI-Usage.widget.js"];
const curVer = cur ? Number((cur.content.match(/^const WIDGET_VERSION = (\d+);$/m) || [0, 0])[1]) : 0;
if (ver <= curVer) {
  console.error(`版本 ${ver} 沒有比 Gist 上的 ${curVer} 新：先把 iphone/AI-Usage.js 的 WIDGET_VERSION 調大`);
  process.exit(1);
}

// 3. 上傳（檔名要一樣，手機才找得到）
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "ai-usage-publish-"));
const tmp = path.join(tmpDir, "AI-Usage.widget.js");
fs.writeFileSync(tmp, code, "utf8");
const args = cur ? ["gist", "edit", cfg.gist_id, "--filename", "AI-Usage.widget.js", tmp] : ["gist", "edit", cfg.gist_id, "--add", tmp];
execFileSync(gh, args, { stdio: "inherit" });
fs.unlinkSync(tmp);
fs.rmdirSync(tmpDir);
console.log(`已發佈版本 ${ver}（原本 ${curVer || "沒有"}）。手機上的小工具下次執行就會更新。`);
