import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import type { ThemeMode, UserSettings } from '../types';
import { getSettings, saveSettings } from '../services/settingsService';

interface SettingsContextType {
  settings: UserSettings;
  /** The theme on screen: the one picked, or else the computer's. */
  theme: ThemeMode;
  updateSettings: (updates: Partial<UserSettings>) => void;
}

const SettingsContext = createContext<SettingsContextType>({
  settings: getSettings(),
  theme: 'light',
  updateSettings: () => {},
});

const darkQuery = typeof window === 'undefined' ? undefined : window.matchMedia?.('(prefers-color-scheme: dark)');

export const useSettings = () => useContext(SettingsContext);

export const SettingsProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<UserSettings>(() => getSettings());
  const [systemDark, setSystemDark] = useState(!!darkQuery?.matches);
  useEffect(() => {
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    darkQuery?.addEventListener('change', onChange);
    return () => darkQuery?.removeEventListener('change', onChange);
  }, []);
  const theme = settings.themeMode ?? (systemDark ? 'dark' : 'light');

  useEffect(() => {
    document.documentElement.dir = settings.rtlDirection ? 'rtl' : 'ltr';
    document.documentElement.dataset.theme = theme;
    document.documentElement.style.colorScheme = theme;
    document.body.dataset.theme = theme;
  }, [settings.rtlDirection, theme]);

  const updateSettings = useCallback((updates: Partial<UserSettings>) => {
    setSettings((prev) => {
      const next = { ...prev, ...updates };
      saveSettings(next);
      return next;
    });
  }, []);

  return (
    <SettingsContext.Provider value={{ settings, theme, updateSettings }}>
      {children}
    </SettingsContext.Provider>
  );
};
