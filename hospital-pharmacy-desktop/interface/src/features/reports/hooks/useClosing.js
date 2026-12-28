import { useState } from 'react';
import { closingApi } from '../api/closingApi';

/**
 * Hook for the saved daily cash closing (load + save).
 */
export const useClosing = () => {
  const [isSaving, setIsSaving] = useState(false);

  const getClosing = async (date) => {
    try {
      const data = await closingApi.getClosing(date);
      return data?.closing || null;
    } catch (e) {
      console.log(e);
      return null;
    }
  };

  const saveClosing = async (payload) => {
    try {
      setIsSaving(true);
      return await closingApi.saveClosing(payload);
    } finally {
      setIsSaving(false);
    }
  };

  return { getClosing, saveClosing, isSaving };
};
