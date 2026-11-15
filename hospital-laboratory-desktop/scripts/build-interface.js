#!/usr/bin/env node
/**
 * Build the Laboratory interface from THIS project's own src/ (no HMS source is used any more).
 * Equivalent to `npm run build-interface`; output goes to ./interface-dist, which main.js loads.
 */
const { spawnSync } = require("child_process");
const path = require("path");

const root = path.resolve(__dirname, "..");
const vite = path.join(root, "node_modules", "vite", "bin", "vite.js");
const r = spawnSync(process.execPath, [vite, "build"], { cwd: root, stdio: "inherit" });
process.exit(r.status === null ? 1 : r.status);
