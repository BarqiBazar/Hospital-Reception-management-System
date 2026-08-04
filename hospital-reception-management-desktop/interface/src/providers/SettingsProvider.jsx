import { useState, useEffect, useCallback, useRef } from 'react';
import { SettingsContext } from '@/context/SettingsContext';
import { settingsApi } from '../features/settings/api/settingApi';
import { useLiveRefresh } from '@/hooks/useLiveRefresh';

/** Dispatched by the login screen (and on sign-out) so settings reload for the new session. */
export const AUTH_CHANGED_EVENT = 'hrms:auth-changed';

/**
 * Hospital settings — fees, patient categories and their billing, print text.
 *
 * These decide what every desk CHARGES, so a stale copy is a money bug: a desk opened in the morning
 * used to keep yesterday's prices until the app was restarted. It reloads whenever the Super Admin
 * saves ("settings" on the live event stream) and whenever the window regains focus.
 *
 * IT ALSO HAS TO SURVIVE BEING MOUNTED BEFORE ANYONE IS LOGGED IN. This provider wraps the router, so
 * on a cold start it fetches while there is still no session: the request 401s, `settings` stays null,
 * and with a mount-only fetch nothing ever tried again. The registration desk then showed no patient
 * types — until the user reloaded the app, by which point a token existed at mount and the fetch
 * happened to work. Hence two recoveries below: an explicit signal at login, and a short retry loop
 * that runs until settings actually arrive (which also covers any sign-in path that forgets to
 * announce itself).
 */
const SettingsProvider = ({ children }) => {
  const [settings, setSettings] = useState(null);
  const [bookedAppointmentsCount, setBookedAppointmentsCount] = useState(0)
  const [isLoading, setIsLoading] = useState(true);
  // `settings` is captured by the retry effect's closure; a ref reads the CURRENT value instead.
  const loadedRef = useRef(false);

  const fetchSettings = useCallback(async () => {
    try {
      const response = await settingsApi.getAll();
      if (response?.settings) {
        setSettings(response.settings);
        setBookedAppointmentsCount(response?.bookedAppointmentsCount);
        loadedRef.current = true;
      }
    } catch (error) {
      // Before login this is an expected 401, not a fault worth shouting about; the retry below
      // picks it up as soon as there is a session.
      if (error?.response?.status !== 401) console.error('Failed to fetch settings:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => { fetchSettings(); }, [fetchSettings]);

  // Pushed the moment the Super Admin saves, on every connected desk.
  useLiveRefresh('settings', fetchSettings);

  // Signing in (or out) changes whose settings these are — reload immediately rather than waiting.
  useEffect(() => {
    const onAuthChanged = () => { loadedRef.current = false; fetchSettings(); };
    window.addEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
    return () => window.removeEventListener(AUTH_CHANGED_EVENT, onAuthChanged);
  }, [fetchSettings]);

  // Self-healing: keep trying until settings are actually in hand. Stops the moment they arrive, so a
  // normal start costs nothing, and no screen is left without fees or patient categories because the
  // one fetch happened a second too early.
  useEffect(() => {
    if (loadedRef.current) return undefined;
    let attempts = 0;
    const id = setInterval(() => {
      if (loadedRef.current || attempts >= 20) { clearInterval(id); return; }
      attempts += 1;
      fetchSettings();
    }, 2000);
    return () => clearInterval(id);
  }, [fetchSettings, settings]);

  // A desk that missed the push (asleep, stream reconnecting) catches up on focus.
  useEffect(() => {
    const onFocus = () => fetchSettings();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [fetchSettings]);

  return (
    <SettingsContext.Provider value={{ settings, isLoading, setSettings, bookedAppointmentsCount }}>
      {children}
    </SettingsContext.Provider>
  );
};

export default SettingsProvider;
