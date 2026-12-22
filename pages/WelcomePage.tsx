import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, FolderPlus, Loader2 } from 'lucide-react';
import { SetupState } from '../types';
import { addRepoFolder, finishSetup, getSetup, installSkills } from '../services/hubService';
import { HUB_HOME } from '../lib/repoScope';
import { AgentDot } from '../components/Hub/AgentDot';
import { Brand } from '../components/ui/KloseMark';
import { Note } from '../components/ui/Note';
import { Switch } from '../components/ui/Switch';
import { SuggestedPrompts } from '../components/Hub/SuggestedPrompts';

const STEPS = ['welcome', 'repos', 'skill', 'ready'] as const;
type Step = (typeof STEPS)[number];

/**
 * Set when the desktop app shows this page (it opens /welcome?shell=desktop).
 * The app is then the menu bar icon and owns its login item, so the last step
 * only asks about starting at login, and the app applies the answer.
 */
const IN_DESKTOP_APP = new URLSearchParams(window.location.search).get('shell') === 'desktop';

const plural = (n: number, word: string, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

const StatusLine: React.FC<{ ok: boolean; children: React.ReactNode }> = ({ ok, children }) => (
  <div className="flex items-start gap-2.5 text-[15px] leading-snug">
    {ok ? <Check size={18} strokeWidth={3} className="shrink-0 text-app-built" /> : <AlertTriangle size={18} className="shrink-0" />}
    <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
  </div>
);

const Title: React.FC<{ children: React.ReactNode }> = ({ children }) => <h1 className="text-3xl font-extrabold tracking-tight">{children}</h1>;
const Lead: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="mt-2 max-w-[60ch] text-base leading-relaxed text-app-secondary">{children}</p>;

// ---------------------------------------------------------------- steps

const WelcomeStep: React.FC = () => (
  <div>
    <h1 className="text-balance text-4xl font-extrabold leading-[1.04] tracking-tight sm:text-5xl">Point at the piece that's wrong.</h1>
    <Lead>Klose is a canvas for your coding agent. It draws UI in your repo's real design system, you point at what should change, and the agent builds it.</Lead>
    <ol className="mt-7 space-y-3.5">
      {[
        ['Sketch', 'Your agent puts rendered ideas on a canvas.'],
        ['Point', 'Click an element and say what to change.'],
        ['Build', 'The agent writes the real file in your repo.'],
      ].map(([title, body], i) => (
        <li key={title} className="flex items-baseline gap-4">
          <span className="w-7 flex-shrink-0 text-3xl font-black leading-none tabular-nums" aria-hidden="true">{i + 1}</span>
          <span className="text-base leading-snug text-app-secondary"><strong className="font-bold text-app-primary">{title}.</strong> {body}</span>
        </li>
      ))}
    </ol>
    <p className="mt-7 text-sm text-app-muted">Runs on this machine. No account, no cloud, no AI model of its own.</p>
  </div>
);

const ReposStep: React.FC<{ state: SetupState; onChange: (s: SetupState) => void }> = ({ state, onChange }) => {
  const [folder, setFolder] = useState('');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { claudeCode, repos } = state;

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    setError(null);
    setNotice(null);
    try {
      const result = await addRepoFolder(folder);
      onChange(result.state);
      const name = result.root.split(/[\\/]/).pop();
      setNotice(result.added ? `Added ${name}.` : `${name} is already listed.`);
      setFolder('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add that folder');
    } finally {
      setAdding(false);
    }
  };

  return (
    <div>
      <Title>Where you work</Title>
      <Lead>Klose finds your repos from Claude Code's own session files. Nothing is installed in them.</Lead>

      <div className="mt-5">
        {claudeCode.found ? (
          <StatusLine ok>
            Claude Code found at <code className="font-mono text-sm">{claudeCode.dir}</code>:{' '}
            {claudeCode.sessions ? `${plural(claudeCode.sessions, 'session')} open, ` : ''}
            {plural(claudeCode.recentFolders, 'folder')} used in the last 2 weeks
          </StatusLine>
        ) : (
          <StatusLine ok={false}>
            Claude Code isn't on this machine yet (looked in <code className="font-mono">{claudeCode.dir}</code>).{' '}
            <a href="https://claude.com/claude-code" target="_blank" rel="noreferrer" className="rounded font-semibold underline underline-offset-2">
              Install it
            </a>
            , or add a repo by hand below.
          </StatusLine>
        )}
      </div>

      <h2 className="mt-6 text-lg font-bold">Repos found <span className="ml-1 text-sm font-medium text-app-muted">{repos.length}</span></h2>
      <div className="mt-1 max-h-60 divide-y-[1.5px] divide-app-border overflow-y-auto border-y-[1.5px] border-app-border">
        {repos.length === 0 ? (
          <p className="py-4 text-[15px] text-app-secondary">
            Nothing yet. Repos show up once Claude Code has run in them, or add one below.
          </p>
        ) : (
          repos.map((r) => (
            <div key={r.id} className="flex items-center gap-3 py-2.5">
              <AgentDot agent={r.agent} size="sm" />
              <span className="truncate text-[15px] font-semibold">{r.name}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[13px] text-app-muted">{r.path}</span>
              {r.files > 0 && <span className="shrink-0 text-sm text-app-muted">{plural(r.files, 'file')}</span>}
            </div>
          ))
        )}
      </div>

      <form onSubmit={add} className="mt-4 flex gap-2">
        <input
          value={folder}
          onChange={(e) => setFolder(e.target.value)}
          placeholder="~/code/my-app"
          aria-label="Path of a repo to add"
          className="field flex-1 font-mono text-[15px]"
        />
        <button
          type="submit"
          disabled={!folder.trim() || adding}
          className="btn !min-h-10"
        >
          {adding ? <Loader2 size={14} className="animate-spin" /> : <FolderPlus size={14} />}
          Add repo
        </button>
      </form>
      {error && <Note className="mt-3">{error}</Note>}
      {notice && !error && <p role="status" className="mt-2 text-[15px] text-app-secondary">{notice}</p>}
    </div>
  );
};

const SkillStep: React.FC<{ state: SetupState; onChange: (s: SetupState) => void }> = ({ state, onChange }) => {
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { skills } = state;
  const edited = skills.list.filter((s) => s.state === 'edited');

  const install = async () => {
    setInstalling(true);
    setError(null);
    try {
      onChange(await installSkills());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Install failed');
    } finally {
      setInstalling(false);
    }
  };

  return (
    <div>
      <Title>Teach Claude Code /klose</Title>
      <Lead>
        One skill, installed once in <code className="font-mono text-[15px]">{skills.dir}</code>, works in every repo. It tells the agent how to put
        sketches on the canvas and read your comments.
      </Lead>

      <div className="mt-5 divide-y-[1.5px] divide-app-border border-y-[1.5px] border-app-border empty:hidden">
        {skills.list.map((s) => (
          <div key={s.name} className="flex items-center justify-between py-2.5">
            <code className="font-mono text-[15px] font-medium">/{s.name}</code>
            <span
              className={`text-[15px] ${s.state === 'current' ? 'font-semibold text-app-built' : s.state === 'edited' ? 'text-app-muted' : 'font-semibold'}`}
            >
              {{ current: 'Installed', edited: 'Installed (your edits kept)', outdated: 'Update available', missing: 'Not installed' }[s.state]}
            </span>
          </div>
        ))}
      </div>

      {skills.installed ? (
        <div className="mt-5 space-y-2">
          <StatusLine ok>Installed. Claude Code sessions you start from now on have /klose.</StatusLine>
          <p className="pl-7 text-sm text-app-muted">Sessions already open pick it up after a restart.</p>
        </div>
      ) : (
        <button
          type="button"
          onClick={install}
          disabled={installing}
          className="btn-primary btn-lg mt-5"
        >
          {installing && <Loader2 size={14} className="animate-spin" />}
          {skills.list.some((s) => s.state === 'outdated') ? 'Update the skills' : 'Install for every repo'}
        </button>
      )}
      {edited.length > 0 && (
        <p className="mt-3 text-sm text-app-muted">
          You've edited {edited.map((s) => `/${s.name}`).join(', ')}, so Klose leaves {edited.length === 1 ? 'it' : 'them'} alone.
        </p>
      )}
      {error && <Note className="mt-3">{error}</Note>}
    </div>
  );
};

const ReadyStep: React.FC<{
  state: SetupState;
  menuBar: boolean;
  startAtLogin: boolean;
  setMenuBar: (v: boolean) => void;
  setStartAtLogin: (v: boolean) => void;
}> = ({ state, menuBar, startAtLogin, setMenuBar, setStartAtLogin }) => {
  const { menuBar: mb } = state;

  return (
    <div>
      <Title>Ready</Title>
      <Lead>
        {plural(state.repos.length, 'repo')} on the canvas
        {state.skills.installed ? ', and /klose is installed for all of them.' : '. Install /klose from the last step whenever you like.'}
      </Lead>

      {IN_DESKTOP_APP && (
        <div className="mt-4 divide-y-[1.5px] divide-app-border border-y-[1.5px] border-app-border">
          <Switch
            checked={startAtLogin}
            onChange={setStartAtLogin}
            label="Start Klose at login"
            hint="Klose stays in your menu bar and starts the canvas for you."
          />
        </div>
      )}

      {mb.supported && !IN_DESKTOP_APP && (
        <div className="mt-4 divide-y-[1.5px] divide-app-border border-y-[1.5px] border-app-border">
          <Switch
            checked={menuBar}
            onChange={setMenuBar}
            disabled={!mb.canBuild && !mb.running}
            label="Keep Klose in the menu bar"
            hint={
              mb.canBuild || mb.running
                ? 'A dot when an agent is working or comments are waiting.'
                : "Needs Apple's command line tools: xcode-select --install"
            }
          />
          <Switch
            checked={startAtLogin}
            onChange={setStartAtLogin}
            disabled={!mb.canBuild}
            label="Start Klose at login"
            hint="The menu bar app starts the canvas for you."
          />
        </div>
      )}

      <h2 className="mt-6 text-lg font-bold">Try it in Claude Code</h2>
      <p className="mt-0.5 text-[15px] text-app-secondary">Open Claude Code in one of your repos and paste one of these.</p>
      <SuggestedPrompts />
    </div>
  );
};

// ---------------------------------------------------------------- page

/**
 * First-run setup, served by the hub at /welcome: `klose setup` opens it, and
 * the hub's home page sends you here until it's finished. Choices on the last
 * step are applied only when you finish, so leaving halfway changes nothing.
 */
const WelcomePage: React.FC = () => {
  const [state, setState] = useState<SetupState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>('welcome');
  const [menuBar, setMenuBar] = useState(true);
  const [startAtLogin, setStartAtLogin] = useState(true);
  const [finishing, setFinishing] = useState(false);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const headingRef = useRef<HTMLDivElement>(null);

  const load = () => {
    setLoadError(null);
    getSetup()
      .then((s) => {
        setState(s);
        // Defaults: on where they can work, kept as they are where already set.
        setMenuBar(s.menuBar.running || s.menuBar.canBuild);
        setStartAtLogin(IN_DESKTOP_APP || s.menuBar.startAtLogin || s.menuBar.canBuild);
      })
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'Klose could not load setup'));
  };
  useEffect(load, []);

  // Move focus to each step, so a screen reader announces it.
  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  const index = STEPS.indexOf(step);
  const back = () => setStep(STEPS[Math.max(0, index - 1)]);
  const next = () => setStep(STEPS[Math.min(STEPS.length - 1, index + 1)]);

  const finish = async (choices: Parameters<typeof finishSetup>[0]) => {
    setFinishing(true);
    setFinishError(null);
    try {
      const result = await finishSetup(choices);
      if (result.warnings.length) {
        setWarnings(result.warnings);
        setFinishing(false);
        return;
      }
      window.location.assign(HUB_HOME);
    } catch (err) {
      setFinishError(err instanceof Error ? err.message : 'Could not finish setup');
      setFinishing(false);
    }
  };
  const done = () =>
    finish(IN_DESKTOP_APP ? { startAtLogin, shell: 'desktop' as const } : state?.menuBar.supported ? { menuBar, startAtLogin } : {});

  if (loadError || !state) {
    return (
      <main className="grid h-screen place-items-center px-5 text-app-primary">
        {loadError ? (
          <div className="box max-w-md p-6">
            <h1 className="text-2xl font-bold">Klose could not start setup</h1>
            <p className="mt-1 text-base text-app-secondary" role="alert">{loadError}</p>
            <button type="button" onClick={load} className="btn-primary mt-4">Try again</button>
          </div>
        ) : (
          <p className="flex items-center gap-2 text-base" role="status"><Loader2 size={17} className="animate-spin" /> Preparing Klose…</p>
        )}
      </main>
    );
  }

  return (
    <div className="h-screen overflow-y-auto px-5 py-8 text-app-primary">
      <div className="mx-auto w-full max-w-2xl">
        <header className="flex items-center justify-between">
          <Brand />
          {step !== 'ready' && (
            <button type="button" onClick={() => finish({})} disabled={finishing} className="btn-quiet">Skip setup</button>
          )}
        </header>

        <div className="box mt-5">
          <main className="p-6 sm:p-8">
            <div ref={headingRef} tabIndex={-1} className="focus:outline-none" aria-live="polite">
              {step === 'welcome' && <WelcomeStep />}
              {step === 'repos' && <ReposStep state={state} onChange={setState} />}
              {step === 'skill' && <SkillStep state={state} onChange={setState} />}
              {step === 'ready' && (
                <ReadyStep state={state} menuBar={menuBar} startAtLogin={startAtLogin} setMenuBar={setMenuBar} setStartAtLogin={setStartAtLogin} />
              )}
            </div>

            {warnings.length > 0 && (
              <Note className="mt-5">
                {warnings.map((w) => <p key={w}>{w}</p>)}
                <p className="mt-1 text-app-secondary">Setup is finished anyway. You can change these from the menu bar later.</p>
              </Note>
            )}
            {finishError && <Note className="mt-4">{finishError}</Note>}
          </main>

          <footer className="flex items-center justify-between gap-3 border-t-[1.5px] border-app-border px-6 py-4 sm:px-8">
            <span className="text-[15px] font-medium tabular-nums text-app-muted">Step {index + 1} of {STEPS.length}</span>
            <span className="flex items-center gap-2.5">
              {index > 0 && <button type="button" onClick={back} className="btn btn-lg">Back</button>}
              {warnings.length > 0 ? (
                <a href={HUB_HOME} className="btn-primary btn-lg">Open Klose</a>
              ) : step === 'ready' ? (
                <button type="button" onClick={done} disabled={finishing} className="btn-primary btn-lg">
                  {finishing && <Loader2 size={16} className="animate-spin" />}
                  {finishing ? 'Finishing…' : 'Open Klose'}
                </button>
              ) : (
                <button type="button" onClick={next} className={`${step === 'skill' && !state.skills.installed ? 'btn' : 'btn-primary'} btn-lg`}>
                  {step === 'welcome' ? 'Get started' : step === 'skill' && !state.skills.installed ? 'Not now' : 'Continue'}
                </button>
              )}
            </span>
          </footer>
        </div>
      </div>
    </div>
  );
};

export default WelcomePage;
