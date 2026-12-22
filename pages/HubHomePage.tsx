import React, { useEffect, useMemo, useState } from 'react';
import { GitBranch, Search, Settings2 } from 'lucide-react';
import { HubRepo } from '../types';
import { agentLine, getSetup, listRepos, sinceShort } from '../services/hubService';
import { repoHref } from '../lib/repoScope';
import { AgentDot } from '../components/Hub/AgentDot';
import { Brand } from '../components/ui/KloseMark';
import { Note } from '../components/ui/Note';
import { ThemeButton } from '../components/ui/ThemeButton';
import { SuggestedPrompts } from '../components/Hub/SuggestedPrompts';

const POLL_MS = 5000;

const COLUMNS = 'grid grid-cols-[12px_minmax(0,1fr)_52px] items-center gap-x-4 md:grid-cols-[12px_minmax(0,1fr)_56px_72px_88px_64px]';

const RepoRow: React.FC<{ repo: HubRepo }> = ({ repo }) => (
  <li className="hover:bg-app-surface-soft">
    <a href={repoHref(repo.id)} className={`${COLUMNS} px-4 py-3 focus-visible:-outline-offset-3`}>
      <AgentDot agent={repo.agent} />
      <span className="min-w-0">
        <span className="flex items-baseline gap-2.5">
          <span className="truncate text-base font-semibold text-app-primary">{repo.name}</span>
          {repo.branch && (
            <span className="flex min-w-0 items-center gap-1 text-sm text-app-muted">
              <GitBranch size={12} className="shrink-0" />
              <span className="truncate">{repo.branch}</span>
            </span>
          )}
        </span>
        <span className="block truncate text-sm text-app-muted">
          <span className={repo.agent ? 'font-medium text-app-primary' : ''}>{agentLine(repo)}</span>
          {repo.comments > 0 && <span className="font-semibold text-app-primary md:hidden">, {repo.comments} comment{repo.comments === 1 ? '' : 's'}</span>},{' '}
          <span className="font-mono text-[13px]">{repo.path}</span>
        </span>
      </span>
      <span className="text-right text-[15px] tabular-nums text-app-secondary max-md:hidden">{repo.files}</span>
      <span className="text-right text-[15px] tabular-nums text-app-secondary max-md:hidden">{repo.sketches}</span>
      <span className={`text-right text-[15px] tabular-nums max-md:hidden ${repo.comments > 0 ? 'font-bold text-app-primary' : 'text-app-muted'}`}>{repo.comments}</span>
      <span className="whitespace-nowrap text-right text-[15px] tabular-nums text-app-muted">{sinceShort(repo.lastActive)}</span>
    </a>
  </li>
);

const RepoList: React.FC<{ title: string; repos: HubRepo[] }> = ({ title, repos }) => (
  <section className="box mb-6">
    <div className={`${COLUMNS} border-b-[1.5px] border-app-border px-4 py-2 text-sm font-semibold text-app-muted`}>
      <h2 className="col-span-2 text-base font-bold text-app-primary">{title} <span className="ml-1 text-sm font-medium text-app-muted">{repos.length}</span></h2>
      <span className="text-right max-md:hidden">Files</span>
      <span className="text-right max-md:hidden">Sketches</span>
      <span className="text-right max-md:hidden">Comments</span>
      <span className="text-right">Active</span>
    </div>
    <ul className="divide-y-[1.5px] divide-app-border [&>li:last-child]:rounded-b-[10px]">{repos.map((r) => <RepoRow key={r.id} repo={r} />)}</ul>
  </section>
);

/**
 * The hub's front page: every repo Klose found on this machine, the ones with
 * a coding agent in them first. Nothing here is set up per repo — the list
 * comes from Claude Code's own session files.
 */
const HubHomePage: React.FC = () => {
  const [repos, setRepos] = useState<HubRepo[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');

  // Until setup is finished (or skipped), the hub's front door is setup.
  useEffect(() => {
    getSetup()
      .then((s) => {
        if (!s.onboarding.completed) window.location.replace('/welcome');
      })
      .catch(() => {});
  }, []);

  // Agent state changes on its own schedule, so this page asks again every
  // few seconds — but only while someone is looking at it.
  useEffect(() => {
    let cancelled = false;
    const load = () => {
      listRepos()
        .then((list) => {
          if (cancelled) return;
          setRepos(list);
          setError(null);
        })
        .catch((err) => {
          if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load repos');
        });
    };
    const poll = () => document.visibilityState !== 'hidden' && load();
    load();
    const timer = window.setInterval(poll, POLL_MS);
    document.addEventListener('visibilitychange', poll);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, []);

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (repos || []).filter((r) => !q || `${r.name} ${r.path} ${r.branch || ''} ${r.session?.name || ''}`.toLowerCase().includes(q));
  }, [repos, query]);
  const live = shown.filter((r) => r.agent);
  const rest = shown.filter((r) => !r.agent);

  return (
    <div className="flex h-screen flex-col text-app-primary">
      <header className="flex flex-shrink-0 items-center justify-between border-b-[1.5px] border-app-border-strong bg-app-surface-elevated px-3.5" style={{ height: 52 }}>
        <Brand />
        <div className="flex items-center gap-0.5">
          <a href="/welcome" className="btn-quiet" title="Run setup again"><Settings2 size={16} /> Setup</a>
          <ThemeButton />
        </div>
      </header>

      <main className="min-h-0 flex-1 overflow-y-auto px-4 pb-16 pt-8 sm:px-8 md:pt-10">
        <div className="mx-auto max-w-5xl">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <div>
              <h1 className="text-3xl font-extrabold tracking-tight">Repos on this machine</h1>
              <p className="mt-1 text-base text-app-secondary">Found from Claude Code sessions. Nothing to install per repo.</p>
            </div>
            <label className="relative w-60 max-sm:w-full">
              <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-app-muted" />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Filter repos" aria-label="Filter repos" className="field !pl-9 text-[15px]" />
            </label>
          </div>

          {error && <Note className="mb-4">{error}</Note>}

          {repos === null && !error ? (
            <div className="box divide-y-[1.5px] divide-app-border" role="status" aria-label="Looking for repos">
              {[1, 2, 3].map((i) => (
                <div key={i} className="flex h-[68px] items-center px-4"><span className="h-4 w-56 animate-pulse rounded bg-app-surface-soft" /></div>
              ))}
            </div>
          ) : repos && repos.length === 0 ? (
            <div className="box p-6 sm:p-8">
              <h2 className="text-2xl font-bold">No repos found yet</h2>
              <p className="mt-2 max-w-[60ch] text-base leading-relaxed text-app-secondary">
                Open Claude Code in a repo and it appears here on its own. To list one by hand, run{' '}
                <code className="font-mono text-[15px] font-medium text-app-primary">klose hub add</code> inside it.
              </p>
            </div>
          ) : shown.length === 0 ? (
            <p className="text-base text-app-secondary">No repo matches “{query}”.</p>
          ) : (
            <>
              {live.length > 0 && <RepoList title="With an agent running" repos={live} />}
              {rest.length > 0 && <RepoList title="Recent" repos={rest} />}
              <p className="max-w-[75ch] text-sm leading-relaxed text-app-secondary">
                Klose only reads <code className="font-mono">~/.claude</code> to build this list. It writes into a repo's{' '}
                <code className="font-mono">.klose/</code> once you sketch there, not before.
              </p>
            </>
          )}

          {repos !== null && (
            <section className="box mt-8 px-5 pb-1 pt-5">
              <h2 className="text-xl font-bold">Try in Claude Code</h2>
              <p className="mt-0.5 text-[15px] text-app-secondary">Open Claude Code in one of these repos and paste one of these.</p>
              <SuggestedPrompts compact />
            </section>
          )}
        </div>
      </main>
    </div>
  );
};

export default HubHomePage;
