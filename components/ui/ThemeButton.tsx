import React from 'react';
import { Moon, Sun } from 'lucide-react';
import { useSettings } from '../../contexts/SettingsContext';

export const ThemeButton: React.FC = () => {
  const { settings, updateSettings } = useSettings();
  const isLight = settings.themeMode === 'light';
  const label = isLight ? 'Switch to dark mode' : 'Switch to light mode';
  return (
    <button type="button" className="btn-icon" onClick={() => updateSettings({ themeMode: isLight ? 'dark' : 'light' })} aria-label={label} title={label}>
      {isLight ? <Moon size={17} /> : <Sun size={17} />}
    </button>
  );
};
