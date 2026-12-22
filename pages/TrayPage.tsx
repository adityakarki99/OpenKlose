import React, { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { KloseMark } from '../components/ui/KloseMark';
import { HubRepo, TrayState } from '../types';
import { agentLine, getTray } from '../services/hubService';
import { HUB_HOME, repoHref } from '../lib/repoScope';
import { AgentDot } from '../components/Hub/AgentDot';

const POLL_MS = 5000;
/** Repos without an agent shown under the live ones; the rest are one click away. */
const MAX_RECENT = 4;

function summary(tray: TrayState): string {
  const agents = tray.agents ? `${tray.agents} agent${tray.agents === 1 ? '' : 's'}` : 'No agents running';
  if (!tray.comments) return agents;
  return `${agents} · ${tray.comments} comment${tray.comments === 1 ? '' : 's'} waiting`;
}

const Row: React.FC<{ repo: HubRepo }> = ({ repo }) => (
  <a href={repoHref(repo.id)} className="flex items-center gap-3 px-3.5 py-2 hover:bg-app-surface-soft focus-visible:-outline-offset-3">
    <AgentDot agent={repo.agent} size="sm" />
    <div className="min-w-0 flex-1">
      <div className="flex items-baseline gap-2">
        <span className={`max-w-[60%] shrink-0 truncate text-[15px] font-semibold ${repo.agent ? 'text-app-primary' : 'text-app-secondary'}`}>{repo.name}</span>
        {repo.branch && <span className="min-w-0 truncate text-[13px] text-app-muted">{repo.branch}</span>}
      </div>
      <div className="truncate text-[13px] text-app-muted">{agentLine(repo)}</div>
    </div>
    {repo.comments > 0 && (
      <span
        className="flex shrink-0 items-center gap-1 text-sm font-bold tabular-nums text-app-primary"
        title={`${repo.comments} comment${repo.comments === 1 ? '' : 's'} waiting for the agent`}
      >
        <MessageSquare size={14} />
        {repo.comments}
      </span>
    )}
  </a>
);

/**
 * The menu bar popover: which repos have an agent, what is waiting for one,
 * and a way into each canvas. Served by the hub at /tray so any shell can
 * host it — the macOS menu bar app shows this page in its popover and opens
 * every link in the default browser.
 */
const TrayPage: React.FC = () => {
  const [tray, setTray] = useState<TrayState | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      getTray()
        .then((t) => {
          if (cancelled) return;
          setTray(t);
          setFailed(false);
        })
        .catch(() => !cancelled && setFailed(true));
    };
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  const live = tray?.repos.filter((r) => r.agent) || [];
  const recent = (tray?.repos.filter((r) => !r.agent) || []).slice(0, MAX_RECENT);
  const hidden = tray ? tray.repos.length - live.length - recent.length : 0;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-app-surface-elevated text-app-primary">
      <div className="flex items-center gap-2 border-b-[1.5px] border-app-border-strong px-3.5 py-2.5">
        <KloseMark size={20} />
        <span className="text-[15px] font-extrabold tracking-tight">Klose</span>
        <span className="truncate text-[13px] text-app-muted">{tray ? summary(tray) : failed ? 'Hub not reachable' : 'Loading…'}</span>
      </div>

      <div className="flex-1 overflow-y-auto py-1">
        {tray && tray.repos.length === 0 && (
          <p className="px-3.5 py-6 text-[15px] leading-snug text-app-secondary">
            No repos yet. Open Claude Code in one and it shows up here.
          </p>
        )}
        {live.map((r) => <Row key={r.id} repo={r} />)}
        {live.length > 0 && recent.length > 0 && (
          <div className="px-3.5 pb-0.5 pt-2.5 text-[13px] font-semibold text-app-muted">Recent</div>
        )}
        {recent.map((r) => <Row key={r.id} repo={r} />)}
      </div>

      <div className="flex items-center justify-between border-t-[1.5px] border-app-border px-3.5 py-2">
        <span className="text-[13px] text-app-muted">{hidden > 0 ? `+${hidden} more repo${hidden === 1 ? '' : 's'}` : 'Watching ~/.claude/sessions'}</span>
        <a href={HUB_HOME} className="btn-primary !min-h-8">
          Open canvas
        </a>
      </div>
    </div>
  );
};

export default TrayPage;
