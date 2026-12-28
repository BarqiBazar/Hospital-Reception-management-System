const { contextBridge, ipcRenderer } = require("electron");

// Build identity "laboratory": the shared sign-in page reads it to accept only the Laboratory
// Technician and to show the Laboratory station card. Nothing else about the machine is exposed.
contextBridge.exposeInMainWorld("electronAPI", {
  appMode: "laboratory",
  saveUserData: (userData) => ipcRenderer.invoke("save-user-data", userData),
  getUserData: () => ipcRenderer.invoke("get-user-data"),
  savedLogins: {
    available: () => ipcRenderer.invoke("saved-logins:available"),
    match: (text) => ipcRenderer.invoke("saved-logins:match", text),
    password: (username) => ipcRenderer.invoke("saved-logins:password", username),
    save: (login) => ipcRenderer.invoke("saved-logins:save", login),
    forget: (username) => ipcRenderer.invoke("saved-logins:forget", username),
  },
  deleteUserData: () => ipcRenderer.invoke("delete-user-data"),
  saveServerUrl: (serverIp) => ipcRenderer.invoke("save-server-url", serverIp),
  getServerUrl: () => ipcRenderer.invoke("get-server-url"),
  discoverServers: () => ipcRenderer.invoke("discover-servers"),
  // Per-machine printer preferences (default printer, roll width, slip format…) — read by every
  // print helper in src/utils/printReceipt.js to decide the silent-print vs OS-dialog path.
  saveClientSettings: (clientSettings) => ipcRenderer.invoke("save-client-settings", clientSettings),
  getClientSettings: () => ipcRenderer.invoke("get-client-settings"),
  getPrinters: () => ipcRenderer.invoke("get-printers"),
  // Silent print of inline-styled HTML to a chosen printer, sized to the 80mm/58mm thermal roll.
  printHTML: (payload) => ipcRenderer.invoke("print-html", payload),
  // Raw ESC/POS straight to the print queue (receipt printers bound to the Generic / Text Only driver).
  printRaw: (payload) => ipcRenderer.invoke("print-raw", payload),
  // Full-page (A5/A4/Legal) print + PDF export, distinct from the 80mm-roll printHTML above.
  printPage: (payload) => ipcRenderer.invoke("print-page", payload),
  savePDF: (payload) => ipcRenderer.invoke("save-pdf", payload),
  appLog: (level, message) => ipcRenderer.invoke("app-log", { level, message }),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  appVersion: () => ipcRenderer.invoke("get-app-version"),
  deskUpdates: {
    state: () => ipcRenderer.invoke("updates:state"),
    look: () => ipcRenderer.invoke("updates:look"),
    install: () => ipcRenderer.invoke("updates:install"),
  },
});
