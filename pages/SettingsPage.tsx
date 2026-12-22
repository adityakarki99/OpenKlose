import React, { useEffect, useState } from 'react';
import { useSettings } from '../contexts/SettingsContext';
import type { ThemeMode, UserSettings } from '../types';
import { Note } from '../components/ui/Note';
import { Switch } from '../components/ui/Switch';
import { getHarness, HARNESS_AVAILABLE, HarnessInfo, setHarnessSetting, setSketchSetting } from '../services/harnessService';

/** The on/off settings: the keys of UserSettings whose value is a boolean. */
type ToggleSetting = { [K in keyof UserSettings]: UserSettings[K] extends boolean ? K : never }[keyof UserSettings];

const SETTING_CONFIG: { key: ToggleSetting; label: string; description: string }[] = [
  { key: 'cssLogicalProperties', label: 'CSS logical properties', description: 'Use margin-inline-start and the like, for a layout that works right to left.' },
  { key: 'rtlDirection', label: 'Right-to-left layout', description: 'Set the document direction to right-to-left, as in Arabic or Hebrew.' },
];

const SettingsPage: React.FC = () => {
  const { settings, updateSettings } = useSettings();
  // The one setting that belongs to the repo, not this browser: it lives in
  // .klose/settings.json, so only a canvas served next to the repo can show it.
  const [harness, setHarness] = useState<HarnessInfo | null>(null);
  const [harnessError, setHarnessError] = useState<string | null>(null);
  useEffect(() => {
    if (HARNESS_AVAILABLE()) getHarness(true).then(setHarness);
  }, []);
  const toggleHarness = (on: boolean) => {
    setHarnessError(null);
    setHarnessSetting(on ? 'auto' : 'off').then(setHarness, (err: Error) => setHarnessError(err.message));
  };
  const harnessLocked = harness?.settingSource === 'env';
  const toggleSketches = (real: boolean) => {
    setHarnessError(null);
    setSketchSetting(real ? 'real' : 'sandbox').then(setHarness, (err: Error) => setHarnessError(err.message));
  };
  const sketchesLocked = harness?.sketchesSource === 'env';
  const sketchesIdle = harness?.setting === 'off';
  const themes: { value: ThemeMode; label: string }[] = [
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ];
  const waiting = harness?.pendingSketches?.length || 0;

  return (
    <main className="h-full overflow-y-auto px-4 pb-16 pt-8 sm:px-8 md:pt-10">
      <div className="mx-auto max-w-2xl">
        <h1 className="mb-5 text-3xl font-extrabold tracking-tight">Settings</h1>

        <div className="box divide-y-[1.5px] divide-app-border px-5">
          <section className="py-5">
            <h2 className="text-xl font-bold">Appearance</h2>
            <div role="group" aria-label="Theme" className="mt-3 flex gap-2">
              {themes.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={settings.themeMode === value} onClick={() => updateSettings({ themeMode: value })} className="chip !min-h-9 !px-4">
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-sm text-app-muted">Until you pick one, Klose follows this computer's setting. Sketches keep your project's own look.</p>
          </section>

          {harness?.setting && (
            <section className="py-5">
              <h2 className="text-xl font-bold">Your real code</h2>
              <p className="mt-1 text-sm text-app-muted">
                These belong to the repo, not this browser: they are saved in <code className="font-mono">.klose/settings.json</code>.
              </p>
              {harnessError && <Note className="mt-3">{harnessError}</Note>}
              <div className="mt-1 divide-y-[1.5px] divide-app-border">
                <Switch
                  checked={harness.setting === 'auto'}
                  disabled={harnessLocked}
                  onChange={toggleHarness}
                  label="Render built components from the real code"
                  hint={
                    harnessLocked
                      ? 'Set by KLOSE_HARNESS on this machine.'
                      : harness.config
                        ? `Through your dev server at ${harness.config.devServer}. Off shows each card's sketch instead.`
                        : harness.error || 'Klose sets up a harness page in this repo (Expo, Next.js or Vite + React).'
                  }
                />
                {harness.sketches && (
                  <Switch
                    checked={harness.sketches === 'real'}
                    disabled={sketchesLocked || sketchesIdle}
                    onChange={toggleSketches}
                    label="Draw sketches with your real components"
                    hint={
                      sketchesLocked
                        ? 'Set by KLOSE_SKETCHES on this machine.'
                        : sketchesIdle
                          ? 'Needs the setting above: sketches are drawn in the sandbox while it is off.'
                          : `Klose writes each sketch into ${harness.config?.sketchDir || 'klose.sketches'}/ so your bundler draws it with real imports. Off keeps sketches in the sandbox and removes those files.${
                              waiting ? ` ${waiting} sketch${waiting === 1 ? '' : 'es'} from elsewhere ${waiting === 1 ? 'is' : 'are'} waiting to be accepted on the canvas.` : ''
                            }`
                    }
                  />
                )}
              </div>
            </section>
          )}

          <section className="py-5">
            <h2 className="text-xl font-bold">Languages</h2>
            <div className="mt-1 divide-y-[1.5px] divide-app-border">
              {SETTING_CONFIG.map(({ key, label, description }) => (
                <Switch key={key} checked={settings[key]} onChange={(on) => updateSettings({ [key]: on })} label={label} hint={description} />
              ))}
            </div>
          </section>
        </div>
      </div>
    </main>
  );
};

export default SettingsPage;
