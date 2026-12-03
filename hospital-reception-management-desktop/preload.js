const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    // Build identity — this is the SERVER station (hosts the backend + database). The client build
    // ships its own preload with appMode "client". The UI reads this to gate roles and label the station.
    appMode: "server",
    saveUserData: (userData) => {
        return ipcRenderer.invoke('save-user-data', userData);
    },
    getUserData: () => {
        return ipcRenderer.invoke('get-user-data');
    },
    savedLogins: {
      available: () => ipcRenderer.invoke("saved-logins:available"),
      match: (text) => ipcRenderer.invoke("saved-logins:match", text),
      password: (username) => ipcRenderer.invoke("saved-logins:password", username),
      save: (login) => ipcRenderer.invoke("saved-logins:save", login),
      forget: (username) => ipcRenderer.invoke("saved-logins:forget", username),
    },
    deleteUserData: () => {
        return ipcRenderer.invoke('delete-user-data');
    },
    saveClientSettings: (clientSettings) => {
        return ipcRenderer.invoke('save-client-settings', clientSettings);
    },
    getClientSettings: () => {
        return ipcRenderer.invoke('get-client-settings');
    },
    saveServerUrl: (serverIp) => ipcRenderer.invoke("save-server-url", serverIp),
    getServerUrl: () => ipcRenderer.invoke("get-server-url"),
    getPrinters: () => ipcRenderer.invoke("get-printers"),
    printHTML: (payload) => ipcRenderer.invoke("print-html", payload),
    // Raw ESC/POS straight to the print queue. The receipt printer runs on the Generic / Text Only
    // driver, which discards every graphic and has no cutter support, so slips are sent as printer
    // commands instead of HTML — the QR is drawn by the printer and the cut is a real command.
    printRaw: (payload) => ipcRenderer.invoke("print-raw", payload),
    // Full-page (A5/A4/Legal) print + PDF export — used by the government-form printer/paper picker,
    // distinct from the 80mm-roll printHTML above.
    printPage: (payload) => ipcRenderer.invoke("print-page", payload),
    savePDF: (payload) => ipcRenderer.invoke("save-pdf", payload),
    // Renderer -> main log line. The renderer console is invisible on a deployed desk, so anything
    // that silently ends a session must be recorded in the app log file instead.
    appLog: (level, message) => ipcRenderer.invoke("app-log", { level, message }),
    discoverServer: () => ipcRenderer.invoke("discover-server"),
    openExternal: (url) => ipcRenderer.invoke("open-external", url),
    relaunchApp: () => ipcRenderer.invoke("relaunch-app"),
    appVersion: () => ipcRenderer.invoke("get-app-version"),
    // Updating, from the server PC only. Every action carries the Super Admin's sign-in token, checked by the app.
    stationUpdates: (action, args) => (["status", "check", "download", "install", "allow-desks", "stop-desks"].includes(action)
        ? ipcRenderer.invoke(`updates:${action}`, args)
        : Promise.reject(new Error("unknown update action"))),
});
