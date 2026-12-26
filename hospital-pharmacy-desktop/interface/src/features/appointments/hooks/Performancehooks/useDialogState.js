
// hooks/useDialogState.js
import { useState, useCallback } from 'react';

export const useDialogState = () => {
  const [dialogs, setDialogs] = useState({
    treatment: false,
    view: false,
    edit: false,
    delete: false
  });

  const openDialog = useCallback((dialogName) => {
    setDialogs(prev => ({ ...prev, [dialogName]: true }));
  }, []);

  const closeDialog = useCallback((dialogName) => {
    setDialogs(prev => ({ ...prev, [dialogName]: false }));
  }, []);

  const closeAllDialogs = useCallback(() => {
    setDialogs({
      treatment: false,
      view: false,
      edit: false,
      delete: false
    });
  }, []);

  return {
    dialogs,
    openDialog,
    closeDialog,
    closeAllDialogs
  };
};
