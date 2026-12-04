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

  // Environment selection (Local / Production) + target health.
  // The destructive actions (setEnv, resetLocal) are gated behind a confirmation dialog.
  getEnvConfig: async () => (await apiClient.get('system/env')).data,
  setEnv: async (env) => (await apiClient.post('system/env', { env })).data,
  getEnvHealth: async () => (await apiClient.get('system/env/health')).data,
  resetLocal: async () => (await apiClient.post('system/env/reset-local', {})).data,

  // Cloud / VPS CouchDB sync - locked the same way as the Laboratory module's patient e-mail settings
  // (first save chooses a lock password; after that the saved value is write-only from this screen).
  getCloud: async () => (await apiClient.get('system/cloud')).data,
  saveCloud: async ({ cloudSyncUrl, password, newPassword } = {}) => (await apiClient.post('system/cloud', { cloudSyncUrl, password, newPassword })).data,
  unlockCloud: async (password) => (await apiClient.post('system/cloud/unlock', { password })).data,
  testCloud: async (url) => (await apiClient.post('system/cloud/test', { url })).data,
  syncCloud: async () => (await apiClient.post('system/cloud/sync', {})).data,
};
