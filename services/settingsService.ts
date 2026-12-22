import type { UserSettings } from '../types';

const STORAGE_KEY = 'klosa_settings';

/** Until the person picks a theme here, Klose follows the one their system uses. */
const systemTheme = (): UserSettings['themeMode'] => (window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');

export const DEFAULT_SETTINGS: UserSettings = {
  themeMode: systemTheme(),
  cssLogicalProperties: false,
  rtlDirection: false,
};

export function getSettings(): UserSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<UserSettings>;
    return { ...DEFAULT_SETTINGS, ...parsed };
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
