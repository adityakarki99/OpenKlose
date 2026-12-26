import type { UserSettings } from '../types';

const STORAGE_KEY = 'klosa_settings';

const DEFAULT_SETTINGS: UserSettings = {
  themeMode: null,
  rtlDirection: false,
};

export function getSettings(): UserSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') as Partial<UserSettings>;
    return {
      themeMode: saved.themeMode === 'light' || saved.themeMode === 'dark' ? saved.themeMode : null,
      rtlDirection: saved.rtlDirection === true,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: UserSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch (e) {
    console.warn('Failed to save settings:', e);
  }
}
