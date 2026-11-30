/**
 * The installed app runs server/index.js from app.asar, where only the DESKTOP package's dependencies can be found. A plain
 * require of a package that only server/package.json lists works from the project folder and crashes the installed app at
 * start ("Cannot find module"). Such packages must be loaded with requireFromBase.
 */
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { builtinModules } = require("module");

test("server/index.js plain-requires only Node, Electron and the desktop app's own dependencies", () => {
  const source = fs.readFileSync(path.join(__dirname, "..", "index.js"), "utf8");
  const desktop = require("../../package.json");
  const available = new Set([...builtinModules, "electron", ...Object.keys(desktop.dependencies || {})]);
  const plain = [...source.matchAll(/(?<![\w.])require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  assert.ok(plain.includes("express"), "the scan sees the file's requires");
  assert.deepEqual(plain.filter((name) => !available.has(name.replace(/^node:/, ""))), []);
});
