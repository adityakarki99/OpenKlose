import OnlineWorkspaces from '../components/OnlineWorkspaces';
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { FolderOpen, FolderSync } from 'lucide-react';
import { Brand } from '../components/ui/KloseMark';
import { Note } from '../components/ui/Note';
import {
  DirHandleLike,
  ensurePermission,
  forgetFolder,
  isFolderApiSupported,
  openSession,
  pickFolder,
  rememberFolder,
  rememberedFolder,
  useFolderSession,
} from '../lib/folderSession';

/** Where a page sent here wanted to go once a folder is open (see App.tsx). */
export const NEXT_KEY = 'klose:next';

/**
 * The hosted canvas's front door: pick the repo folder. Nothing is installed
 * and nothing runs; the page reads and writes .klose/ in the folder, and the
 * browser remembers the folder so next time it is one click.
 */
const OpenRepoPage: React.FC = () => {
  const navigate = useNavigate();
  const session = useFolderSession();
  const supported = isFolderApiSupported();
  const [remembered, setRemembered] = useState<DirHandleLike | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!supported) return;
    rememberedFolder().then(setRemembered).catch(() => setRemembered(null));
  }, [supported]);

  const goOn = () => {
    let next = '/projects';
    try {
      next = sessionStorage.getItem(NEXT_KEY) || next;
      sessionStorage.removeItem(NEXT_KEY);
    } catch {
      // Nowhere to read it from: the files page is right anyway.
    }
    navigate(next, { replace: true });
  };

  const open = async (handle: DirHandleLike) => {
    if (!(await ensurePermission(handle))) {
      setError(`The browser didn't allow access to "${handle.name}". Choose the folder again to grant it.`);
      return;
    }
    openSession(handle);
    await rememberFolder(handle);
    goOn();
  };

  const choose = async () => {
    setBusy(true);
    setError(null);
    try {
      await open(await pickFolder());
    } catch (err) {
      // Dismissing the picker is not an error.
      if (!(err instanceof Error && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Could not open the folder.');
      }
    } finally {
      setBusy(false);
    }
  };

  const reopen = async () => {
    if (!remembered) return;
    setBusy(true);
    setError(null);
    try {
      await open(remembered);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reopen the folder.');
    } finally {
      setBusy(false);
    }
  };

  const forget = async () => {
    await forgetFolder();
    setRemembered(null);
  };

  const reopenable = remembered && !session;

  return (
    <main className="h-screen overflow-y-auto px-5 py-10 text-app-primary">
      <div className="mx-auto w-full max-w-2xl">
        <Brand />
        <div className="box mt-5 divide-y-[1.5px] divide-app-border">
          <section className="p-6 sm:p-8">
            <h1 className="text-3xl font-extrabold tracking-tight">Open a project</h1>
            <p className="mt-2 max-w-[65ch] text-base leading-relaxed text-app-secondary">
              Point this page at the repo you design in. It reads and writes the <code className="font-mono text-[15px] font-medium text-app-primary">.klose/</code> folder
              there, the same files your coding agent writes, so sketches show up here as the agent adds them. Local folders stay on your machine.
            </p>

            {!supported ? (
              <div className="mt-5 text-base leading-relaxed">
                <p className="font-bold">This browser can't open a folder</p>
                <p className="mt-1 text-app-secondary">
                  Opening a folder from a web page works in Chrome, Edge and other Chromium browsers. In this one, run Klose next to the repo instead:
                </p>
                <pre className="mt-3 overflow-x-auto rounded-lg bg-app-surface-soft px-3.5 py-3 font-mono text-[15px]">npx klose serve --open</pre>
              </div>
            ) : (
              <div className="mt-5 flex flex-wrap gap-2.5">
                {reopenable && (
                  <button type="button" className="btn-primary btn-lg" onClick={reopen} disabled={busy} data-testid="reopen-folder">
                    <FolderSync size={17} /> Reopen {remembered.name}
                  </button>
                )}
                <button type="button" className={`${reopenable ? 'btn' : 'btn-primary'} btn-lg`} onClick={choose} disabled={busy} data-testid="choose-folder">
                  <FolderOpen size={17} /> {remembered ? 'Choose another folder' : 'Choose the repo folder'}
                </button>
                {session && <button type="button" className="btn btn-lg" onClick={goOn}>Back to {session.name}</button>}
              </div>
            )}

            {error && <Note className="mt-4">{error}</Note>}

            {remembered && supported && (
              <p className="mt-3 text-sm text-app-muted">
                The browser remembers the folder between visits.{' '}
                <button type="button" onClick={forget} className="cursor-pointer rounded font-semibold text-app-primary underline underline-offset-2">Forget it</button>
              </p>
            )}

            <dl className="mt-7 grid gap-x-6 gap-y-4 text-[15px] leading-snug sm:grid-cols-3">
              <div>
                <dt className="font-bold">Only .klose/</dt>
                <dd className="mt-0.5 text-app-secondary">The page writes nothing else in the repo, and reads your stylesheets only to match your design tokens.</dd>
              </div>
              <div>
                <dt className="font-bold">Same files as the agent</dt>
                <dd className="mt-0.5 text-app-secondary"><code className="font-mono text-sm">/klose</code> keeps working through the CLI. New sketches appear here within a second or two.</dd>
              </div>
              <div>
                <dt className="font-bold">When you need it</dt>
                <dd className="mt-0.5 text-app-secondary">Close the tab when you are done. There is no process to stop and nothing to update.</dd>
              </div>
            </dl>
          </section>
          <OnlineWorkspaces />
        </div>
      </div>
    </main>
  );
};

export default OpenRepoPage;
