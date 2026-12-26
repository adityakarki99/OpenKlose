import React, { useEffect, useState } from 'react';
import { useSettings } from '../contexts/SettingsContext';
import type { ThemeMode } from '../types';
import { Note } from '../components/ui/Note';
import { Switch } from '../components/ui/Switch';
import { getHarness, HARNESS_AVAILABLE, HarnessInfo, setHarnessSetting, setSketchSetting } from '../services/harnessService';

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
  const themes: { value: ThemeMode | null; label: string }[] = [
    { value: null, label: 'Match this computer' },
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
            <div role="group" aria-label="Theme" className="mt-3 flex flex-wrap gap-2">
              {themes.map(({ value, label }) => (
                <button key={label} type="button" aria-pressed={settings.themeMode === value} onClick={() => updateSettings({ themeMode: value })} className="chip !min-h-9 !px-4">
                  {label}
                </button>
              ))}
            </div>
            <p className="mt-2 text-sm text-app-muted">This is only how Klose looks. Your sketches keep your project's own colours.</p>
            <Switch
              checked={settings.rtlDirection}
              onChange={(on) => updateSettings({ rtlDirection: on })}
              label="Lay Klose out from right to left"
              hint="As in Arabic or Hebrew. It turns Klose around, not your sketches."
            />
          </section>

          {harness?.setting && (
            <section className="py-5">
              <h2 className="text-xl font-bold">Your real code</h2>
              <p className="mt-1 text-sm text-app-muted">
                What cards on the canvas are drawn from. Saved with this repo, in <code className="font-mono">.klose/settings.json</code>, so it holds in every browser.
              </p>
              {harnessError && <Note className="mt-3">{harnessError}</Note>}
              <div className="mt-1 divide-y-[1.5px] divide-app-border">
                <Switch
                  checked={harness.setting === 'auto'}
                  disabled={harnessLocked}
                  onChange={toggleHarness}
                  label="Show built components as they really are"
                  hint={
                    harnessLocked
                      ? 'Set by KLOSE_HARNESS on this machine.'
                      : harness.config
                        ? `They come from your own app, running at ${harness.config.devServer}. When off, each card shows the sketch it was built from.`
                        : harness.error || 'They come from your own app. Klose adds a small page to this repo for that (Expo, Next.js, or Vite with React).'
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
                          ? 'Turn on the setting above first.'
                          : `Sketches can use the components in this repo. Klose keeps a copy of each in ${harness.config?.sketchDir || 'klose.sketches'}/, where your app can run it. When off, sketches are drawn on their own and those copies are removed.${
                              waiting ? ` ${waiting} sketch${waiting === 1 ? '' : 'es'} from elsewhere ${waiting === 1 ? 'is' : 'are'} waiting for you to press “Run in my app” on the canvas.` : ''
                            }`
                    }
                  />
                )}
              </div>
            </section>
          )}
        </div>
      </div>
    </main>
  );
};

export default SettingsPage;
