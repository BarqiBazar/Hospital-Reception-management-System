/**
 * Updating THIS app: check, download, install. Used by all three apps; only the address differs (a desk asks the server
 * PC, the server app asks its own server, which holds what it downloaded from the website).
 *
 * Nothing happens by itself: autoDownload and autoInstallOnAppQuit stay off, and the file is fingerprinted again
 * immediately before it is run.
 */
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const { createProviderClass } = require("./provider");
const { sha512Of } = require("./download");
const linux = require("./linux");

/** How this copy was installed, which decides how it can be updated. */
const installKind = ({ platform, env, resourcesPath, execPath, packaged, readdir = fs.readdirSync, read = fs.readFileSync }) => {
  const no = (reason) => ({ kind: "", reason });
  if (!packaged) return no("This is a development run, which does not update itself.");
  if (platform === "win32") {
    let names = [];
    try { names = readdir(path.dirname(execPath)); } catch (e) { /* treated as not installed */ }
    return names.some((n) => /^Uninstall .+\.exe$/i.test(n))
      ? { kind: "nsis", reason: "" }
      : no("This is a copy that was not installed with the installer. Install it with the setup file to get updates.");
  }
  if (platform === "linux") {
    if (env.APPIMAGE) return { kind: "appimage", reason: "" };          // first: an AppImage can carry a package-type file
    try { if (String(read(path.join(resourcesPath, "package-type"))).trim() === "deb") return { kind: "deb", reason: "" }; }
    catch (e) { /* not a package install */ }
    return no("This copy cannot update itself. Install the .deb package or use the AppImage.");
  }
  return no("Updating is not available on this system.");
};

const CLASSES = { nsis: "NsisUpdater", appimage: "AppImageUpdater", deb: "DebUpdater" };

const createController = ({
  appName, electronApp, library, keys, feedUrl, log, packageName,
  beforeInstall = async () => {}, direct = false,
  platform = process.platform, env = process.env, resourcesPath = process.resourcesPath, execPath = process.execPath,
}) => {
  const lib = () => library || require("electron-updater");          // loaded only when first needed
  const how = installKind({ platform, env, resourcesPath, execPath, packaged: electronApp.isPackaged });
  const reason = how.reason || (keys.length ? "" : "Updating is not set up in this copy of the app (no update key).");
  const state = { phase: reason ? "unsupported" : "idle", supported: !reason, reason, version: "", percent: 0, message: reason, kind: how.kind };
  const set = (change) => Object.assign(state, change);
  const say = (text) => log(`[Update] ${text}`);

  let updater = null;
  let offered = null;
  let downloaded = "";
  let lastError = null;

  const library_ = () => {
    if (updater) return updater;
    updater = new (lib()[CLASSES[how.kind]])();
    updater.logger = { info: say, warn: say, error: say, debug: () => {} };
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = false;
    updater.autoRunAppAfterInstall = true;
    updater.disableDifferentialDownload = true;
    updater.allowDowngrade = false;
    updater.on("error", (e) => { lastError = e; say(`error: ${e?.message || e}`); });
    updater.on("download-progress", (p) => set({ percent: Math.floor(p.percent || 0) }));
    // Desks reach the server on the hospital network: a system proxy must not get in between.
    if (direct) Promise.resolve(updater.netSession?.setProxy({ mode: "direct" })).catch(() => {});
    return updater;
  };

  const busy = () => ["checking", "downloading", "installing"].includes(state.phase);

  const check = async () => {
    if (!state.supported || busy() || state.phase === "ready") return { ...state };
    set({ phase: "checking", message: "" });
    try {
      const url = await feedUrl();
      if (!url) throw new Error("The server address is not known yet.");
      const u = library_();
      u.setFeedURL({ provider: "custom", updateProvider: createProviderClass(lib().Provider), url, app: appName, kind: how.kind, keys });
      const result = await u.checkForUpdates();
      offered = result?.isUpdateAvailable ? result.updateInfo : null;
      set(offered ? { phase: "available", version: offered.version } : { phase: "current", version: "" });
    } catch (e) {
      // 404: the server has nothing for this desk (nothing downloaded, or not allowed yet). That is normal.
      if (e?.statusCode === 404) set({ phase: "current", version: "" });
      else set({ phase: "error", message: e.message });
    }
    return { ...state };
  };

  const download = async () => {
    if (state.phase !== "available" || !offered) return { ...state };
    set({ phase: "downloading", percent: 0, message: "" });
    try {
      const files = await library_().downloadUpdate();
      downloaded = files[0];
      set({ phase: "ready", percent: 100 });
    } catch (e) {
      set({ phase: "error", message: e.message });
    }
    return { ...state };
  };

  const quitForUpdate = () => { electronApp.releaseSingleInstanceLock(); };
  // The old version is still installed: open it again.
  const reopen = () => { say("the update was not installed; reopening the current version"); electronApp.relaunch(); electronApp.exit(0); };

  const install = async () => {
    if (state.phase !== "ready" || !downloaded) return { ...state };
    set({ phase: "installing", message: "" });
    let stopped = false;
    try {
      if ((await sha512Of(downloaded)) !== offered.files[0].sha512) {
        downloaded = "";
        throw new Error("The downloaded file changed after it was checked. Download it again.");
      }
      if (how.kind === "appimage") {
        const problem = linux.appImageProblem(env.APPIMAGE);
        if (problem) throw new Error(problem);
      }
      if (how.kind === "deb") {
        const problem = linux.debProblem({ file: downloaded, packageName });
        if (problem) throw new Error(problem);
      }

      stopped = true;
      await beforeInstall();

      if (how.kind === "appimage") {
        const target = linux.replaceAppImage({ downloaded, target: env.APPIMAGE });
        quitForUpdate();
        spawn(target, ["--no-sandbox"], { detached: true, stdio: "ignore" }).unref();
        electronApp.quit();
        return { ...state };
      }
      lastError = null;
      quitForUpdate();
      library_().quitAndInstall(true, true);                    // reports a failed or cancelled install through "error"
      if (lastError) throw lastError;
    } catch (e) {
      set({ phase: downloaded ? "ready" : "error", message: e.message });
      say(`install failed: ${e.message}`);
      if (stopped) reopen();
    }
    return { ...state };
  };

  return { state: () => ({ ...state }), check, download, install };
};

module.exports = { createController, installKind };
