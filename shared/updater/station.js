/**
 * Updating from the server PC, the only computer that reaches the website. The Super Admin decides: check, download,
 * install on the server, then allow the desks. These actions exist only inside the server app (they are not offered over
 * the network) and each one checks the administrator's sign-in.
 */
const path = require("path");
const { createStore } = require("./store");
const { createController } = require("./controller");
const { websiteUrl } = require("./config");
const keys = require("./keys");

const WARNING_SECONDS = 60;

const registerStationUpdates = ({
  packageName, electronApp, ipcMain, library, log, dataDir, port, fetch,
  getBackend, shutdownBackend, spaceProblem,
  releaseKeys = keys, website = websiteUrl(), warningSeconds = WARNING_SECONDS,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)), controllerOptions = {},
}) => {
  const current = electronApp.getVersion();
  const store = createStore({ dir: path.join(dataDir, "updates"), keys: releaseKeys, website, fetch });
  let offer = null;
  let working = "";                       // "check" | "download" | "install"
  let progress = null;
  let message = "";

  const controller = createController({
    appName: "server", packageName, electronApp, library, log, keys: releaseKeys,
    feedUrl: () => `http://127.0.0.1:${port}/updates`,
    beforeInstall: async () => {
      // Desks show a notice and the people at them can finish what they are doing.
      getBackend()?.announce?.("server-update", { seconds: warningSeconds });
      await sleep(warningSeconds * 1000);
      await shutdownBackend();
    },
    ...controllerOptions,
  });

  const status = () => {
    const saved = store.state();
    const setUp = !releaseKeys.length ? "Updating is not set up in this copy of the app (no update key)."
      : !website ? "The update website address is not set in this copy of the app." : "";
    return {
      current,
      problem: setUp || controller.state().reason,
      working,
      message,
      progress,
      offer: offer && { version: offer.version, available: offer.available, newer: !!offer.newer, downloaded: !!offer.downloaded, bytes: offer.bytes || 0 },
      downloaded: saved.downloaded,
      allowed: saved.allowed === current ? saved.allowed : "",
      deskFilesReady: !!store.stored(current),
      deskKinds: saved.seen,
      install: controller.state(),
    };
  };

  // One thing at a time; the screen follows `status()`.
  const task = async (name, run) => {
    if (working) throw new Error("Please wait: another update step is still running.");
    working = name;
    message = "";
    try { await run(); }
    catch (e) { message = e.message; log(`[Update] ${name} failed: ${e.message}`); }
    finally { working = ""; }
  };

  const look = async (deskKinds) => {
    offer = await store.check({ current, serverKind: controller.state().kind || (process.platform === "win32" ? "nsis" : "deb"), deskKinds });
  };

  const actions = {
    "updates:status": async () => {},
    "updates:check": ({ deskKinds = [] }) => task("check", () => look(deskKinds)),
    // Not awaited: a large download outlives the call, and the screen polls for progress.
    "updates:download": ({ deskKinds = [] }) => {
      task("download", async () => {
        await look(deskKinds);
        if (!offer.available) return;
        progress = { done: 0, total: offer.bytes, file: "" };
        await store.download(offer, { onProgress: (p) => { progress = p; } });
        offer = { ...offer, downloaded: true };
      }).finally(() => { progress = null; });
    },
    "updates:install": () => {
      task("install", async () => {
        if (!controller.state().supported) throw new Error(controller.state().reason);
        if (controller.state().phase !== "ready") {
          const found = await controller.check();
          if (found.phase !== "available") throw new Error(found.message || "There is no downloaded version newer than this one.");
          const got = await controller.download();
          if (got.phase !== "ready") throw new Error(got.message);
        }
        const problem = await spaceProblem?.();
        if (problem) throw new Error(problem);
        const result = await controller.install();
        if (result.message) throw new Error(result.message);
      });
    },
    "updates:allow-desks": async () => { store.allowDesks({ current }); },
    "updates:stop-desks": async () => { store.stopDesks(); },
  };

  for (const [channel, action] of Object.entries(actions)) {
    ipcMain.handle(channel, async (_event, args = {}) => {
      if (!(await getBackend()?.isAdminToken?.(args.token))) return { ...status(), denied: true, message: "Only the Super Admin can manage updates." };
      try { await action(args); } catch (e) { message = e.message; }
      return status();
    });
  }
  ipcMain.handle("get-app-version", () => current);

  /** Once the server is running: let it serve the downloaded files to desks. */
  const attach = () => {
    getBackend()?.setUpdateStore?.(store);
    try { store.tidy({ current }); } catch (e) { log(`[Update] could not remove old downloads: ${e.message}`); }
  };

  return { attach, store, controller, status };
};

module.exports = { registerStationUpdates };
