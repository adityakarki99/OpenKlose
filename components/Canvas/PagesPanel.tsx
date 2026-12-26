import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Copy, Check, Loader2, Play, RotateCcw, Square, X } from 'lucide-react';
import { AppPage, listPages, resetStage, stageRequests, StageRequest, startStage, stopStage, useStage } from '../../services/stageService';
import { matchRoute } from '../../server/links.js';
import { missingText } from '../../lib/stageText.js';

interface PagesPanelProps {
  onClose: () => void;
  /** Put a page on the canvas. */
  onOpen: (page: { route: string; file: string; url: string }) => void;
  /** Routes that already have a card here. */
  opened: Set<string>;
}

/** Fills a route in by hand, where the stand-in data had no value for a part of it. */
const RouteForm: React.FC<{ page: AppPage; onSubmit: (pathname: string) => void }> = ({ page, onSubmit }) => {
  const [values, setValues] = useState<Record<string, string>>(page.values);
  const ready = page.params.every((p) => values[p]?.trim());
  return (
    <form
      className="flex flex-col gap-2 px-2.5 pb-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        onSubmit(page.route.replace(/\[+(?:\.\.\.)?([^\]]+)\]+/g, (_, name) => values[name].trim().split('/').map(encodeURIComponent).join('/')));
      }}
    >
      {page.params.map((name) => (
        <label key={name} className="flex items-center gap-2 text-sm font-semibold text-app-primary">
          <span className="w-24 truncate font-mono text-[13px]" title={name}>{name}</span>
          <input className="field min-w-0 flex-1 text-sm" value={values[name] || ''} onChange={(e) => setValues({ ...values, [name]: e.target.value })} />
        </label>
      ))}
      <button type="submit" className="btn self-end" disabled={!ready}>Open page</button>
    </form>
  );
};

/** How the app is doing, and what it asked for that nothing answered. */
const StageStatus: React.FC = () => {
  const stage = useStage();
  const [busy, setBusy] = useState(false);
  const [showMissing, setShowMissing] = useState(false);
  const [missing, setMissing] = useState<StageRequest[]>([]);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!stage.refused) return setMissing([]);
    void stageRequests().then((all) => setMissing(all.filter((r) => r.by === 'refused' || r.by === 'unanswered')));
  }, [stage.refused, stage.epoch]);
  const run = (what: () => Promise<void>) => async () => {
    setBusy(true);
    await what().catch(() => {});
    setBusy(false);
  };
  const running = stage.phase === 'ready' || stage.phase === 'starting';
  return (
    <div className="flex flex-col gap-2 border-b-[1.5px] border-app-border px-4 pb-3">
      <div className="flex items-center gap-1">
        <p className="min-w-0 flex-1 text-[15px] leading-snug text-app-secondary" role="status">
          {stage.phase === 'ready' ? 'Your app is running with made-up data, so nothing real is changed.'
            : stage.phase === 'starting' ? 'Starting your app…'
            : stage.phase === 'failed' ? "Your app didn't start."
            : 'Open a page to start your app with made-up data, so nothing real is changed.'}
        </p>
        {stage.phase === 'ready' && (
          <button type="button" className="btn-icon" disabled={busy} onClick={run(() => resetStage())} aria-label="Reset the made-up data" title="Reset the made-up data to how it started">
            <RotateCcw size={16} />
          </button>
        )}
        <button type="button" className="btn-icon" disabled={busy || stage.phase === 'starting'} onClick={run(running ? stopStage : startStage)} aria-label={running ? 'Stop my app' : 'Start my app'} title={running ? 'Stop my app' : 'Start my app'}>
          {stage.phase === 'starting' ? <Loader2 size={16} className="animate-spin" /> : running ? <Square size={15} /> : <Play size={16} />}
        </button>
      </div>
      {stage.problem && <p role="alert" className="text-sm font-medium leading-snug text-app-primary">{stage.problem}</p>}
      {stage.phase === 'failed' && !!stage.log?.length && (
        <pre className="max-h-32 overflow-auto whitespace-pre-wrap rounded-lg bg-app-surface-soft px-3 py-2 font-mono text-xs text-app-primary">{stage.log.slice(-10).join('\n')}</pre>
      )}
      {missing.length > 0 && (
        <div>
          <div className="flex items-center gap-1">
            <button type="button" className="btn-quiet -ml-2 min-w-0 flex-1 !justify-start px-2" aria-expanded={showMissing} onClick={() => setShowMissing((v) => !v)}>
              {showMissing ? <ChevronDown size={15} /> : <ChevronRight size={15} />}
              {missing.length} thing{missing.length === 1 ? '' : 's'} your app asked for {missing.length === 1 ? 'has' : 'have'} no made-up data
            </button>
            <button
              type="button"
              className="btn-quiet px-2"
              title="Copy these, then paste them into the chat with your agent, which can make up the data"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(missingText(missing));
                } catch {
                  return;
                }
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1800);
              }}
            >
              {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? 'Copied' : 'Copy for agent'}
            </button>
          </div>
          {showMissing && (
            <ul className="mt-1 flex max-h-36 flex-col gap-1 overflow-y-auto rounded-lg bg-app-surface-soft px-3 py-2 font-mono text-xs text-app-primary">
              {missing.map((r) => <li key={`${r.method} ${r.url} ${r.from}`} className="break-all">{r.method} {r.url}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
};

/** The app's own pages, to put one on the canvas as it really is. */
export const PagesPanel: React.FC<PagesPanelProps> = ({ onClose, onOpen, opened }) => {
  const stage = useStage();
  const [data, setData] = useState<{ base: string | null; pages: AppPage[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [asking, setAsking] = useState<string | null>(null);
  const search = useRef<HTMLInputElement>(null);
  // Read again when the stand-ins change: a parameter may have a value now.
  useEffect(() => {
    listPages().then(setData, (err) => setError(err instanceof Error ? err.message : 'Could not read the pages'));
  }, [stage.epoch]);
  useEffect(() => search.current?.focus(), [data === null]);
  const pages = useMemo(() => (data?.pages || []).filter((p) => `${p.route} ${p.file}`.toLowerCase().includes(query.trim().toLowerCase())), [data, query]);
  const typed = query.trim().startsWith('/') && !pages.some((p) => p.pathname === query.trim() || p.route === query.trim()) ? query.trim() : null;

  const open = (route: string, file: string, pathname: string) => {
    const base = (data?.base || stage.url || '').replace(/\/+$/, '');
    if (!base) return setError('Klose could not tell where this app runs. Ask your agent to run "klose stage up".');
    if (stage.phase === 'stopped' || stage.phase === 'failed') void startStage();
    setAsking(null);
    onOpen({ route, file, url: `${base}${pathname}` });
  };

  return (
    <section
      aria-label="Pages of your app"
      className="box slip-in pointer-events-auto flex max-h-[min(60vh,560px)] w-[420px] max-w-full flex-col overflow-hidden text-left"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="flex items-center justify-between pb-1 pl-4 pr-2 pt-2.5">
        <h2 className="text-lg font-bold text-app-primary">Pages of your app</h2>
        <button type="button" onClick={onClose} className="btn-icon" aria-label="Close pages" title="Close (Esc)"><X size={16} /></button>
      </div>
      {stage.available && <StageStatus />}
      {error && <p role="alert" className="px-4 py-3 text-[15px] leading-snug text-app-primary">{error}</p>}
      {!data && !error && <p className="flex items-center gap-2 px-4 py-4 text-[15px] text-app-muted"><Loader2 size={15} className="animate-spin" /> Reading your app's pages</p>}
      {data && (
        <>
          <div className="px-3 pt-3">
            <input ref={search} className="field text-[15px]" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a page, or type an address like /events" aria-label="Find a page" />
          </div>
          <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {typed && (
              <li>
                <button type="button" onClick={() => open(matchRoute(typed.split(/[?#]/)[0], data.pages.map((p) => p.route)) ?? typed.split(/[?#]/)[0], '', typed)} className="flex min-h-9 w-full items-center gap-2 rounded-lg px-2.5 text-left text-[15px] text-app-primary hover:bg-app-surface-soft">
                  Open <span className="min-w-0 truncate font-mono text-[13px]">{typed}</span>
                </button>
              </li>
            )}
            {pages.map((page) => (
              <li key={page.route}>
                <button
                  type="button"
                  aria-expanded={page.pathname ? undefined : asking === page.route}
                  onClick={() => (page.pathname ? open(page.route, page.file, page.pathname) : setAsking(asking === page.route ? null : page.route))}
                  className="flex min-h-9 w-full items-center gap-3 rounded-lg px-2.5 text-left hover:bg-app-surface-soft focus-visible:-outline-offset-2"
                  title={page.file}
                >
                  <span className="min-w-0 flex-1 truncate font-mono text-[13px] font-medium text-app-primary">{page.route}</span>
                  <span className="flex-shrink-0 text-[13px] text-app-muted">
                    {!page.pathname ? `Needs ${page.params.filter((p) => !page.values[p]).join(', ')}` : opened.has(page.route) ? 'On the canvas' : ''}
                  </span>
                </button>
                {asking === page.route && !page.pathname && <RouteForm page={page} onSubmit={(pathname) => open(page.route, page.file, pathname)} />}
              </li>
            ))}
            {!pages.length && !typed && (
              <li className="px-2.5 py-3 text-[15px] leading-snug text-app-secondary">
                {data.pages.length ? 'No page matches that.' : "Klose didn't find any pages. It reads Next.js, React Router and Expo Router apps; for another, type an address that starts with a slash."}
              </li>
            )}
          </ul>
        </>
      )}
    </section>
  );
};

export default PagesPanel;
