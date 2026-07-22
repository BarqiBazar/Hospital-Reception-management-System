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
    discoverServer: () => ipcRenderer.invoke("discover-server"),
    openExternal: (url) => ipcRenderer.invoke("open-external", url),
    relaunchApp: () => ipcRenderer.invoke("relaunch-app"),
});
