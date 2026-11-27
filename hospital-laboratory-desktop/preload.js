const { contextBridge, ipcRenderer } = require("electron");

// Build identity "laboratory": the shared sign-in page reads it to accept only the Laboratory
// Technician and to show the Laboratory station card. Nothing else about the machine is exposed.
contextBridge.exposeInMainWorld("electronAPI", {
  appMode: "laboratory",
  saveUserData: (userData) => ipcRenderer.invoke("save-user-data", userData),
  getUserData: () => ipcRenderer.invoke("get-user-data"),
  deleteUserData: () => ipcRenderer.invoke("delete-user-data"),
  saveServerUrl: (serverIp) => ipcRenderer.invoke("save-server-url", serverIp),
  getServerUrl: () => ipcRenderer.invoke("get-server-url"),
  discoverServers: () => ipcRenderer.invoke("discover-servers"),
  appLog: (level, message) => ipcRenderer.invoke("app-log", { level, message }),
  openExternal: (url) => ipcRenderer.invoke("open-external", url),
  appVersion: () => ipcRenderer.invoke("get-app-version"),
  deskUpdates: {
    state: () => ipcRenderer.invoke("updates:state"),
    look: () => ipcRenderer.invoke("updates:look"),
    install: () => ipcRenderer.invoke("updates:install"),
  },
});
