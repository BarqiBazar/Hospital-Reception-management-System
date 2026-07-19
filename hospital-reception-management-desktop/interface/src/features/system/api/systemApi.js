import { apiClient } from '../../../utils/api/apiClient';

/**
 * System administration API (Super Admin surface, Phase 11).
 */
export const systemApi = {
  getInfo: async () => {
    const response = await apiClient.get('system/info');
    return response.data;
  },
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

  // Cloud / VPS CouchDB sync
  getCloud: async () => (await apiClient.get('system/cloud')).data,
  saveCloud: async (cloudSyncUrl) => (await apiClient.post('system/cloud', { cloudSyncUrl })).data,
  testCloud: async (url) => (await apiClient.post('system/cloud/test', { url })).data,
  syncCloud: async () => (await apiClient.post('system/cloud/sync', {})).data,
};
