const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
    // Build identity — this is a RECEPTION DESK client (connects to the server over the LAN). The UI
    // reads this to restrict sign-in to Receptionist / Accountant and to label the station.
    appMode: "client",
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
    discoverServers: () => ipcRenderer.invoke("discover-servers"),
    openExternal: (url) => ipcRenderer.invoke("open-external", url),
});
