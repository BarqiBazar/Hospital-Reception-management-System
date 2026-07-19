import { useState, useEffect } from 'react';
import { SettingsContext } from '@/context/SettingsContext';
import { settingsApi } from '../features/settings/api/settingApi';

const SettingsProvider = ({ children }) => {
  const [settings, setSettings] = useState(null);
  const [bookedAppointmentsCount, setBookedAppointmentsCount] = useState(0)
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    const fetchSettings = async () => {
      try {
        const response = await settingsApi.getAll();
        setSettings(response?.settings);
        setBookedAppointmentsCount(response?.bookedAppointmentsCount)
      } catch (error) {
        console.error('Failed to fetch settings:', error);
      } finally {
        setIsLoading(false);
      }
    };

    fetchSettings();
  }, []);

  return (
    <SettingsContext.Provider value={{ settings, isLoading, setSettings, bookedAppointmentsCount }}>
      {children}
    </SettingsContext.Provider>
  );
};

export default SettingsProvider;
