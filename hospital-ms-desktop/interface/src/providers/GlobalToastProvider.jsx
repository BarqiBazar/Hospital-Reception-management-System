import React, { createContext, useState, useRef, useEffect } from 'react';
import { Toast } from 'primereact/toast';

export const GlobalToastContext = createContext(null);

const GlobalToastProvider = ({ children }) => {
  const toastRef = useRef(null);
  const [toastOptions, setToastOptions] = useState(null);

  useEffect(() => {
    if (toastOptions) {
      toastRef.current.show(toastOptions);
    }
  }, [toastOptions]);

  const showGlobalToast = (options) => {
    setToastOptions(options);
  };

  return (
    <GlobalToastContext.Provider value={{ showGlobalToast }}>
      {children}
      <Toast ref={toastRef} position='top-center' />
    </GlobalToastContext.Provider>
  );
};

export default GlobalToastProvider;
