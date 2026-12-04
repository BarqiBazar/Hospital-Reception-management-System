import { useState } from 'react';
import { systemApi } from '../api/systemApi';

/**
 * Hook for system administration (info + backup/restore).
 */
export const useSystem = () => {
  const [isLoading, setIsLoading] = useState(false);

  const getInfo = async () => {
    try {
      setIsLoading(true);
      return await systemApi.getInfo();
    } catch (error) {
      console.log(error);
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  const backup = async () => {
    try {
      setIsLoading(true);
      return await systemApi.backup();
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const restore = async (payload) => {
    try {
      setIsLoading(true);
      return await systemApi.restore(payload);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const getDevices = async () => { try { return await systemApi.getDevices(); } catch (e) { return null; } };
  const blockDevice = async (ip) => systemApi.blockDevice(ip);
  const unblockDevice = async (ip) => systemApi.unblockDevice(ip);
  const getCloud = async () => { try { return await systemApi.getCloud(); } catch (e) { return { configured: false, locked: false, urlHint: "" }; } };
  const saveCloud = async (payload) => systemApi.saveCloud(payload);
  const unlockCloud = async (password) => systemApi.unlockCloud(password);
  const testCloud = async (url) => systemApi.testCloud(url);
  const syncCloud = async () => { try { setIsLoading(true); return await systemApi.syncCloud(); } finally { setIsLoading(false); } };

  return { getInfo, backup, restore, getDevices, blockDevice, unblockDevice, getCloud, saveCloud, unlockCloud, testCloud, syncCloud, isLoading };
};
