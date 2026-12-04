#!/usr/bin/env node
/**
 * Headless entry point — starts the HMS server with no Electron window, no display, no desktop
 * session. Meant to be run by the systemd unit in packaging/linux/, via the installed app's own
 * Electron binary in ELECTRON_RUN_AS_NODE=1 mode (so native modules load against the same build
 * they were packaged for — see packaging/linux/README.md) — but it is plain Node: a real
 * `node standalone.js` works too, since every native dependency here (leveldown) ships N-API
 * prebuilds, which are ABI-stable across Node and Electron builds.
 *
 * index.js already supports running outside Electron (see its own `electronApp` detection) — this
 * file only adds the bits a background service needs: actually calling startServer(), logging
 * failures to stderr with a non-zero exit (so systemd's Restart=on-failure fires), and shutting
 * down cleanly on SIGTERM/SIGINT (systemd sends SIGTERM on `systemctl stop`).
 */
const { startServer, stopServer } = require("./index.js");

let shuttingDown = false;

const shutdown = (signal) => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Standalone] ${signal} received — shutting down...`);
  Promise.resolve(stopServer())
    .catch((e) => console.error(`[Standalone] Error during shutdown: ${e.message}`))
    .finally(() => process.exit(0));
  // Don't hang forever if stopServer() never resolves (e.g. a stuck DB handle).
  setTimeout(() => process.exit(0), 10000).unref();
};

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

process.on("uncaughtException", (err) => {
  console.error("[Standalone] Uncaught exception:", err?.stack || err);
  process.exit(1);
});
process.on("unhandledRejection", (reason) => {
  console.error("[Standalone] Unhandled rejection:", reason);
});

console.log("[Standalone] Starting HMS server (headless, no GUI)...");
startServer()
  .then(() => console.log("[Standalone] Server is up."))
  .catch((err) => {
    console.error("[Standalone] Failed to start server:", err?.stack || err);
    process.exit(1);
  });
