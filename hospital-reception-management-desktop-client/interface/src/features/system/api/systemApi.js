import { apiClient } from '../../../utils/api/apiClient';

/**
 * System administration API (Super Admin surface, Phase 11).
 */
export const systemApi = {
  getInfo: async () => {
    const response = await apiClient.get('system/info');
    return response.data;
  },
  getReadiness: async () => (await apiClient.get('system/readiness')).data,
  backup: async () => {
    const response = await apiClient.get('system/backup');
    return response.data;
  },
  restore: async (payload) => {
    const response = await apiClient.post('system/restore', payload);
    return response.data;
  },

  // Automated backups
  getBackupConfig: async () => (await apiClient.get('system/backup-config')).data,
  saveBackupConfig: async (config) => (await apiClient.post('system/backup-config', config)).data,
  backupNow: async () => (await apiClient.post('system/backup-now', {})).data,
  listBackups: async () => (await apiClient.get('system/backups')).data,

  // LAN devices + access control
  getDevices: async () => (await apiClient.get('system/devices')).data,
  blockDevice: async (ip) => (await apiClient.post('system/devices/block', { ip })).data,
  unblockDevice: async (ip) => (await apiClient.post('system/devices/unblock', { ip })).data,

  // Live CouchDB replication status (active/paused, target, synced vs pending)
  getSyncStatus: async () => (await apiClient.get('system/sync')).data,

  // Environment selection (Local / Test / Production) + target health + copy Production -> Test.
  // The destructive actions (setEnv, copyProdToTest, resetLocal) require the danger-zone passkey.
  getEnvConfig: async () => (await apiClient.get('system/env')).data,
  setEnv: async (env, passkey) => (await apiClient.post('system/env', { env, passkey })).data,
  getEnvHealth: async () => (await apiClient.get('system/env/health')).data,
  copyProdToTest: async (passkey) => (await apiClient.post('system/env/copy', { passkey })).data,
  resetLocal: async (passkey) => (await apiClient.post('system/env/reset-local', { passkey })).data,
  changePasskey: async (current, next) => (await apiClient.post('system/passkey', { current, next })).data,

  // Cloud / VPS CouchDB sync
  getCloud: async () => (await apiClient.get('system/cloud')).data,
  saveCloud: async (cloudSyncUrl) => (await apiClient.post('system/cloud', { cloudSyncUrl })).data,
  testCloud: async (url) => (await apiClient.post('system/cloud/test', { url })).data,
  syncCloud: async () => (await apiClient.post('system/cloud/sync', {})).data,
};
