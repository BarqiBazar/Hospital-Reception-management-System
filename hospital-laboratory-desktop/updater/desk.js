/**
 * Updating on a desk (reception client, laboratory desk). The desk asks the server PC, downloads in the background, and
 * installs when the person presses "Update now" on the sign-in screen: never in the middle of a patient.
 */
const { createController } = require("./controller");
const keys = require("./keys");

const EVERY_MS = 30 * 60 * 1000;

const registerDeskUpdates = ({ appName, packageName, electronApp, ipcMain, library, getServerUrl, log, ...rest }) => {
  const controller = createController({
    appName, packageName, electronApp, library, log,
    keys, direct: true,
    feedUrl: async () => {
      const server = String((await getServerUrl()) || "").trim().replace(/\/+$/, "");
      if (!server) return "";
      return `${/^https?:\/\//i.test(server) ? server : `http://${server}`}/updates`;
    },
    ...rest,
  });

  let looking = null;
  const look = () => {
    looking = looking || (async () => {
      const found = await controller.check();
      if (found.phase === "available") await controller.download();
    })().catch((e) => log(`[Update] ${e.message}`)).finally(() => { looking = null; });
    return looking;
  };

  ipcMain.handle("get-app-version", () => electronApp.getVersion());
  ipcMain.handle("updates:state", () => controller.state());
  ipcMain.handle("updates:look", () => { look(); return controller.state(); });
  ipcMain.handle("updates:install", () => controller.install());

  electronApp.whenReady().then(() => {
    setTimeout(look, 5000);
    setInterval(look, EVERY_MS);
  });

  return { look, controller };
};

module.exports = { registerDeskUpdates };
