import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, GitBranch, LayoutGrid } from 'lucide-react';
import { HubRepo } from '../../types';
import { getRepo, listRepos } from '../../services/hubService';
import { HUB_HOME, REPO_ID, repoHref } from '../../lib/repoScope';
import { AgentDot } from './AgentDot';

const POLL_MS = 5000;

const Item: React.FC<{ repo: HubRepo }> = ({ repo }) => {
  const current = repo.id === REPO_ID;
  return (
    <a
      href={repoHref(repo.id)}
      aria-current={current ? 'true' : undefined}
      className="mx-1.5 flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-[15px] hover:bg-app-surface-soft focus-visible:-outline-offset-2"
    >
      <AgentDot agent={repo.agent} size="sm" />
      <span className={`min-w-0 flex-1 truncate font-medium ${repo.agent ? 'text-app-primary' : 'text-app-muted'}`}>
        {repo.name}
        {repo.branch && <span className="ml-2 text-[13px] font-normal text-app-muted">{repo.branch}</span>}
      </span>
      {repo.comments > 0 && (
        <span className="shrink-0 text-[13px] font-semibold tabular-nums text-app-primary" title={`${repo.comments} comment${repo.comments === 1 ? '' : 's'} waiting for the agent`}>
          {repo.comments}
        </span>
      )}
      {current && <Check size={15} className="shrink-0" />}
    </a>
  );
};

const Section = ({ children }: { children: React.ReactNode }) => (
  <div className="px-4 pb-1 pt-2.5 text-[13px] font-semibold text-app-muted">{children}</div>
);

/**
 * On a hub, the navbar names the repo you're in and lets you jump to another.
 * Renders nothing on a per-repo server, where there is only one.
 */
export const RepoSwitcher: React.FC = () => {
  const [current, setCurrent] = useState<HubRepo | null>(null);
  const [repos, setRepos] = useState<HubRepo[] | null>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  // Keep the pill's agent dot current.
  useEffect(() => {
    if (!REPO_ID) return;
    let cancelled = false;
    const load = () => {
      getRepo(REPO_ID!).then((r) => !cancelled && setCurrent(r)).catch(() => {});
    };
    load();
    const timer = window.setInterval(() => document.visibilityState !== 'hidden' && load(), POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    listRepos().then(setRepos).catch(() => setRepos([]));
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  // ⌘K / Ctrl+K opens the switcher from anywhere on the page.
  useEffect(() => {
    if (!REPO_ID) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((v) => !v);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  if (!REPO_ID) return null;

  const q = query.trim().toLowerCase();
  const shown = (repos || []).filter((r) => !q || `${r.name} ${r.branch || ''}`.toLowerCase().includes(q));
  const live = shown.filter((r) => r.agent);
  const rest = shown.filter((r) => !r.agent);

  return (
    <div ref={rootRef} className="relative flex min-w-0 items-center">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="btn min-w-0 max-w-[260px]"
      >
        <AgentDot agent={current?.agent ?? null} size="sm" />
        <span className="truncate font-semibold text-app-primary">{current?.name || 'Repo'}</span>
        {current?.branch && (
          <span className="hidden min-w-0 items-center gap-1 text-[13px] font-normal text-app-muted md:flex">
            <GitBranch size={12} className="shrink-0" />
            <span className="max-w-[90px] truncate">{current.branch}</span>
          </span>
        )}
        <ChevronDown size={14} className="shrink-0" />
      </button>

      {open && (
        <div className="box slip-in absolute left-0 top-full z-50 mt-1.5 w-[320px] max-w-[calc(100vw-24px)] overflow-hidden">
          <input
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Switch to a repo"
            aria-label="Filter repos"
            className="w-full border-b-[1.5px] border-app-border bg-transparent px-4 py-2.5 text-[15px] text-app-primary placeholder:text-app-muted focus:outline-none"
          />
          <div className="max-h-[50vh] overflow-y-auto pb-1.5">
            {repos === null ? (
              <div className="px-4 py-3 text-[15px] text-app-muted">Loading…</div>
            ) : shown.length === 0 ? (
              <div className="px-4 py-3 text-[15px] text-app-muted">No repo matches.</div>
            ) : (
              <>
                {live.length > 0 && <Section>Live agents</Section>}
                {live.map((r) => <Item key={r.id} repo={r} />)}
                {rest.length > 0 && <Section>Recent</Section>}
                {rest.map((r) => <Item key={r.id} repo={r} />)}
              </>
            )}
          </div>
          <a
            href={HUB_HOME}
            className="flex min-h-10 items-center gap-2 border-t-[1.5px] border-app-border px-4 text-[15px] font-medium text-app-secondary hover:bg-app-surface-soft hover:text-app-primary focus-visible:-outline-offset-2"
          >
            <LayoutGrid size={15} />
            All repos
          </a>
        </div>
      )}
    </div>
  );
};

export default RepoSwitcher;
