import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Search, Copy, Check, RefreshCw, Loader2, X, GitBranch, Eye, Plus, ChevronDown, Sparkles } from 'lucide-react';
import { Menu, MenuItem } from '../components/ui/Menu';
import { Note } from '../components/ui/Note';
import Preview from '../components/Runtime/Preview';
import { listComponents, getComponentSource, classifyComponents, rankComponents, rankAllRepos } from '../services/componentService';
import { listProjects, createProject, addNode } from '../services/projectService';
import { RepoComponent, ComponentIndex, ComponentRanking, ComponentRole, Project } from '../types';
import { REPO_ID } from '../lib/repoScope';

const ROLE_LABELS: Record<ComponentRole, string> = {
  primitive: 'Primitives',
  composite: 'Composites',
  screen: 'Screens',
  provider: 'Providers',
};

const VERDICTS: Record<ComponentRanking['verdict'], { title: string; body: string }> = {
  reuse: { title: 'Something here already does this', body: 'Reuse or extend the top match instead of sketching a new one.' },
  partial: { title: 'A partial fit', body: 'Check the top matches before deciding to build something new.' },
  new: { title: 'Nothing here does this job', body: 'Sketch a new component. The closest matches are below for reference.' },
};

/** "primitive · input" — what Jev said a component is. */
const RoleBadge: React.FC<{ component: RepoComponent }> = ({ component }) =>
  component.role ? (
    <span
      className="flex-shrink-0 whitespace-nowrap text-sm text-app-muted"
      title={component.roleConfidence != null ? `Jev: ${Math.round(component.roleConfidence * 100)}% sure of the role` : undefined}
    >
      {component.role}, {component.kind}
    </span>
  ) : null;

/** A ranked component from another repo lives on that repo's page; its id is "<repo id>:<component id>". */
function ownId(c: RepoComponent): string {
  return c.repo ? c.id.slice(c.repo.id.length + 1) : c.id;
}

function reuseNote(c: RepoComponent): string {
  const imp = c.isDefaultExport
    ? `import ${c.name} from '${c.importPath}';`
    : `import { ${c.name} } from '${c.importPath}';`;
  const props = c.props.length ? ` Props: ${c.props.map((p) => p.name + (p.optional ? '?' : '')).join(', ')}.` : '';
  return `Reuse the existing "${c.name}" component (${c.file}:${c.line}) instead of building a new one.\n${imp}${props}`;
}

const CopyButton: React.FC<{ text: string; label: string }> = ({ text, label }) => {
  const [copied, setCopied] = useState(false);
  return (
    <button
      onClick={async () => {
        try { await navigator.clipboard.writeText(text); setCopied(true); setTimeout(() => setCopied(false), 1800); } catch { /* blocked */ }
      }}
      type="button"
      className="btn !min-h-8 !px-2.5"
    >
      {copied ? <Check size={14} /> : <Copy size={14} />}
      <span aria-live="polite">{copied ? 'Copied' : label}</span>
    </button>
  );
};

// Adds the component to a project's canvas as a "built" node linking the real file.
const AddToCanvas: React.FC<{ component: RepoComponent; source: string | null }> = ({ component, source }) => {
  const navigate = useNavigate();
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    listProjects().then(setProjects).catch(() => setProjects([]));
  }, []);

  const nodeFor = (): Partial<RepoComponent> & Record<string, unknown> => ({
    name: component.name,
    description: component.description || `Reused from ${component.file}`,
    notes: `Existing component pulled from ${component.file}:${component.line}.` +
      (component.props.length ? ` Props: ${component.props.map((p) => p.name + (p.optional ? '?' : '')).join(', ')}.` : ''),
    status: 'built',
    builtFilePath: component.file,
    exportName: component.name,
    code: component.previewable ? (source || '') : '',
    x: 160 + Math.round(Math.random() * 120),
    y: 140 + Math.round(Math.random() * 120),
    width: 460,
    height: 360,
  });

  const addTo = async (projectId: string) => {
    setBusy(true);
    try {
      await addNode(projectId, nodeFor() as never);
      navigate(`/canvas/${projectId}`);
    } catch { setBusy(false); }
  };

  const addToNew = async () => {
    setBusy(true);
    try {
      const p = await createProject(`${component.name} from ${component.category}`);
      await addNode(p.id, nodeFor() as never);
      navigate(`/canvas/${p.id}`);
    } catch { setBusy(false); }
  };

  return (
    <Menu
      label="Add to a canvas"
      buttonClass="btn-primary"
      button={<>{busy ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />} Add to canvas <ChevronDown size={14} /></>}
    >
      <MenuItem icon={<Plus size={16} />} onClick={addToNew}>New file</MenuItem>
      {projects?.map((p) => (
        <MenuItem key={p.id} onClick={() => addTo(p.id)} hint={`${p.nodes?.length || 0}`}>{p.name}</MenuItem>
      ))}
    </Menu>
  );
};

const MIN_PREVIEW = 120;
const MAX_PREVIEW = 420;

/** As tall as the component asks for; one too big for the panel is drawn smaller, never cut off. */
const SizedPreview: React.FC<{ code: string; exportName: string }> = ({ code, exportName }) => {
  const ref = useRef<HTMLDivElement>(null);
  // Only ever grows: a component that fills whatever it is given must not chase its own size.
  const [size, setSize] = useState({ width: 0, height: MIN_PREVIEW });
  const room = ref.current?.offsetWidth || Infinity;
  const scale = Math.min(1, MAX_PREVIEW / size.height, room / (size.width || 1));
  return (
    <div ref={ref} className="overflow-hidden" style={{ height: size.height * scale }}>
      <div style={{ width: `${100 / scale}%`, height: size.height, transform: `scale(${scale})`, transformOrigin: '0 0' }}>
        <Preview
          code={code}
          exportName={exportName}
          interactive={false}
          onContentSize={(next) => setSize((prev) => (next.width > prev.width || next.height > prev.height ? { width: Math.max(prev.width, next.width), height: Math.max(prev.height, next.height) } : prev))}
        />
      </div>
    </div>
  );
};

const LivePreview: React.FC<{ component: RepoComponent; source: string | null }> = ({ component, source }) => {
  if (!component.previewable) {
    return <p className="text-[15px] leading-snug text-app-secondary">It can't be drawn on its own: this file imports modules that only resolve inside your app.</p>;
  }
  return (
    <>
      <div className="w-full rounded-lg border-[1.5px] border-app-border bg-app-surface p-3">
        {source ? <SizedPreview key={component.name} code={source} exportName={component.name} /> : <div className="grid h-40 place-items-center"><Loader2 size={18} className="animate-spin" /></div>}
      </div>
      <p className="mt-1.5 text-sm text-app-muted">Drawn with none of its props filled in, so it may look empty or unfinished.</p>
    </>
  );
};

const Section: React.FC<{ title: string; action?: React.ReactNode; children: React.ReactNode }> = ({ title, action, children }) => (
  <section>
    <div className="mb-2 flex min-h-8 items-center justify-between gap-3">
      <h3 className="text-base font-bold">{title}</h3>
      {action}
    </div>
    {children}
  </section>
);

const PropList: React.FC<{ props: RepoComponent['props'] }> = ({ props }) => {
  if (props.length === 0) return <p className="text-[15px] text-app-muted">No typed props found.</p>;
  return (
    <dl className="divide-y-[1.5px] divide-app-border border-y-[1.5px] border-app-border">
      {props.map((p) => (
        <div key={p.name} className="flex items-baseline gap-4 py-1.5 font-mono text-[13px]">
          <dt className="w-2/5 flex-shrink-0 font-semibold [overflow-wrap:anywhere]">{p.name}{p.optional ? '?' : ''}</dt>
          <dd className="min-w-0 text-app-secondary [overflow-wrap:anywhere]">{p.type}</dd>
        </div>
      ))}
    </dl>
  );
};

const Detail: React.FC<{ component: RepoComponent; onClose: () => void }> = ({ component, onClose }) => {
  const [source, setSource] = useState<string | null>(null);
  const [loadingSource, setLoadingSource] = useState(false);

  useEffect(() => {
    let alive = true;
    setSource(null); setLoadingSource(true);
    getComponentSource(component.file)
      .then((r) => { if (alive) setSource(r.source); })
      .catch(() => { if (alive) setSource('// Could not read source file.'); })
      .finally(() => { if (alive) setLoadingSource(false); });
    return () => { alive = false; };
  }, [component.file]);

  const importStmt = component.isDefaultExport
    ? `import ${component.name} from '${component.importPath}';`
    : `import { ${component.name} } from '${component.importPath}';`;

  const code = 'overflow-x-auto rounded-lg bg-app-surface-soft px-3.5 py-3 font-mono text-[13px] leading-relaxed';
  return (
    <div className="flex h-full flex-col">
      <div className="border-b-[1.5px] border-app-border py-4 pl-5 pr-3">
        <div className="flex items-start justify-between gap-3">
          <h2 className="min-w-0 text-2xl font-bold leading-tight [overflow-wrap:anywhere]">{component.name}</h2>
          <button type="button" onClick={onClose} className="btn-icon flex-shrink-0" aria-label="Close" title="Close"><X size={18} /></button>
        </div>
        <p className="mt-0.5 font-mono text-[13px] text-app-muted [overflow-wrap:anywhere]">{component.file}:{component.line}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2.5">
          <AddToCanvas component={component} source={source} />
          <CopyButton text={reuseNote(component)} label="Copy for agent" />
          <RoleBadge component={component} />
        </div>
      </div>

      <div className="flex-1 space-y-6 overflow-y-auto p-5">
        {component.description && <p className="text-base leading-relaxed text-app-secondary">{component.description}</p>}
        <Section title="Preview"><LivePreview component={component} source={source} /></Section>
        <Section title="Import" action={<CopyButton text={importStmt} label="Copy import" />}>
          <pre className={code}>{importStmt}</pre>
        </Section>
        <Section title="Props"><PropList props={component.props} /></Section>
        <Section title="Source">
          {loadingSource ? <Loader2 size={18} className="animate-spin" /> : <pre className={`${code} max-h-[40vh] overflow-y-auto`}>{source}</pre>}
        </Section>
      </div>
    </div>
  );
};

/** A row of filters that switch each other off. */
const Filters: React.FC<{ label: string; options: { id: string; name: string; count: number }[]; value: string | null; onChange: (id: string | null) => void }> = ({ label, options, value, onChange }) => (
  <div role="group" aria-label={label} className="flex flex-wrap items-center gap-1.5">
    <span className="w-14 text-sm font-semibold text-app-secondary">{label}</span>
    <button type="button" className="chip" aria-pressed={value === null} onClick={() => onChange(null)}>All</button>
    {options.map((o) => (
      <button key={o.id} type="button" className="chip" aria-pressed={value === o.id} onClick={() => onChange(value === o.id ? null : o.id)}>
        {o.name} <span className="tabular-nums">{o.count}</span>
      </button>
    ))}
  </div>
);

const ComponentsPage: React.FC = () => {
  const [index, setIndex] = useState<ComponentIndex | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [selected, setSelected] = useState<RepoComponent | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // Jev: classification (role filters, duplicates) and search by meaning.
  const [role, setRole] = useState<ComponentRole | null>(null);
  const [onlyIds, setOnlyIds] = useState<Set<string> | null>(null);
  const [classifying, setClassifying] = useState(false);
  const [classifyNote, setClassifyNote] = useState<string | null>(null);
  const [ranking, setRanking] = useState<ComponentRanking | null>(null);
  const [rankedFor, setRankedFor] = useState('');
  const [isRanking, setIsRanking] = useState(false);
  const [rankError, setRankError] = useState<string | null>(null);
  const [allRepos, setAllRepos] = useState(false);
  const jevAvailable = Boolean(index?.jev?.available);

  const load = async (refresh = false) => {
    try {
      refresh ? setRefreshing(true) : setIsLoading(true);
      setError(null);
      const data = await listComponents(undefined, refresh);
      setIndex(data);
    } catch (err) {
      setError('Could not scan this repo for components. Is `klose serve` running inside your project?');
      console.error(err);
    } finally {
      setIsLoading(false);
      setRefreshing(false);
    }
  };

  useEffect(() => { load(); }, []);

  // Arriving from another repo's search result: open the component it named.
  useEffect(() => {
    if (!index) return;
    const focus = new URLSearchParams(window.location.search).get('focus');
    const found = focus && index.components.find((c) => c.id === focus);
    if (found) setSelected(found);
  }, [index]);

  const classify = async () => {
    setClassifying(true);
    setClassifyNote(null);
    try {
      const summary = await classifyComponents();
      const failed = summary.failed ? ` ${summary.failed} failed${summary.error ? ` (${summary.error})` : ''}.` : '';
      setClassifyNote(`Classified ${summary.classified} new component${summary.classified === 1 ? '' : 's'}.${failed}`);
      await load();
    } catch (err) {
      setClassifyNote(err instanceof Error ? err.message : 'Classification failed');
    } finally {
      setClassifying(false);
    }
  };

  const askJev = async () => {
    const need = query.trim();
    if (!need || isRanking) return;
    setIsRanking(true);
    setRankError(null);
    try {
      setRanking(await (allRepos ? rankAllRepos(need) : rankComponents(need)));
      setRankedFor(need);
    } catch (err) {
      setRankError(err instanceof Error ? err.message : 'Search failed');
    } finally {
      setIsRanking(false);
    }
  };

  const clearRanking = () => {
    setRanking(null);
    setRankedFor('');
    setRankError(null);
  };

  const openResult = (c: RepoComponent) => {
    if (c.repo && c.repo.id !== REPO_ID) {
      window.location.assign(`/r/${c.repo.id}/components?focus=${encodeURIComponent(ownId(c))}`);
      return;
    }
    setSelected(index?.components.find((x) => x.id === ownId(c)) || c);
  };

  const roles = useMemo(() => {
    const counts = new Map<ComponentRole, number>();
    for (const c of index?.components || []) if (c.role) counts.set(c.role, (counts.get(c.role) || 0) + 1);
    return (Object.keys(ROLE_LABELS) as ComponentRole[]).filter((r) => counts.has(r)).map((r) => ({ role: r, count: counts.get(r)! }));
  }, [index]);

  const categories = useMemo(() => {
    if (!index) return [];
    const counts = new Map<string, number>();
    for (const c of index.components) counts.set(c.category, (counts.get(c.category) || 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count }));
  }, [index]);

  const filtered = useMemo(() => {
    if (!index) return [];
    // A ranking already answered the query, in its own order.
    if (ranking) {
      return ranking.ranked.slice(0, 12).filter((c) => (!role || c.role === role) && (!category || c.repo || c.category === category));
    }
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return index.components.filter((c) => {
      if (onlyIds && !onlyIds.has(c.id)) return false;
      if (role && c.role !== role) return false;
      if (category && c.category !== category) return false;
      if (terms.length === 0) return true;
      const hay = `${c.name} ${c.file} ${c.category} ${c.description} ${c.role || ''} ${c.kind || ''} ${c.props.map((p) => p.name).join(' ')}`.toLowerCase();
      return terms.every((t) => hay.includes(t));
    });
  }, [index, query, category, role, onlyIds, ranking]);

  const unclassified = index ? index.count - (index.classified || 0) : 0;

  return (
    <div className="flex h-full text-app-primary">
      <main className="min-w-0 flex-1 overflow-y-auto px-4 pb-16 pt-8 sm:px-8 md:pt-10">
        <div className="mx-auto max-w-5xl">
          <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <h1 className="text-3xl font-extrabold tracking-tight">Components</h1>
              <p className="mt-1 text-base text-app-secondary">
                {index ? (
                  <>
                    {index.count} in <span className="font-semibold text-app-primary" title={index.repo.root}>{index.repo.name}</span>
                    {index.repo.branch && <span className="ml-1.5 inline-flex items-center gap-1 text-sm"><GitBranch size={13} /> {index.repo.branch}</span>}
                    . Reuse one instead of rebuilding it.
                  </>
                ) : 'Your repo’s real components.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {jevAvailable && unclassified > 0 && (
                <button type="button" onClick={classify} disabled={classifying} className="btn" title={`Ask Jev what each of the ${unclassified} unclassified components is: one request each, sending names, paths, props and doc comments, no source code`}>
                  {classifying ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />}
                  {classifying ? `Classifying ${unclassified}…` : `Classify ${unclassified} with Jev`}
                </button>
              )}
              <button type="button" onClick={() => load(true)} disabled={refreshing} className="btn" title="Look through the repo again for new or changed components">
                <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} /> Refresh
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="relative min-w-60 flex-1">
              <Search size={17} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-app-muted" />
              <input
                type="search"
                aria-label="Search components"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (ranking) clearRanking();
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && jevAvailable) askJev();
                }}
                placeholder={jevAvailable ? 'A name, or what you need' : 'Name, file, prop or description'}
                className="field min-h-11 !pl-10 text-base"
              />
            </label>
            {jevAvailable && (
              <>
                {REPO_ID && (
                  <label className="flex min-h-11 cursor-pointer items-center gap-2 text-[15px]" title="Search every repo the hub knows about">
                    <input type="checkbox" checked={allRepos} onChange={(e) => { setAllRepos(e.target.checked); clearRanking(); }} className="h-4 w-4 accent-app-primary" />
                    All repos
                  </label>
                )}
                <button type="button" onClick={askJev} disabled={!query.trim() || isRanking} className="btn-primary btn-lg" title="Rank components by how well they fit what you described (one Jev request; no source code is sent)">
                  {isRanking ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />} Ask Jev
                </button>
              </>
            )}
          </div>
          {classifyNote && <p role="status" className="mt-2 text-sm text-app-secondary">{classifyNote}</p>}

          {!onlyIds && (roles.length > 0 || categories.length > 1) && (
            <div className="mt-4 space-y-2">
              {roles.length > 0 && <Filters label="Role" options={roles.map((r) => ({ id: r.role, name: ROLE_LABELS[r.role], count: r.count }))} value={role} onChange={(id) => setRole(id as ComponentRole | null)} />}
              {categories.length > 1 && <Filters label="Folder" options={categories.map((c) => ({ ...c, id: c.name }))} value={category} onChange={setCategory} />}
            </div>
          )}

          <div className="mt-5 space-y-4">
            {error && <Note>{error}</Note>}
            {rankError && <Note>Jev couldn't search: {rankError}</Note>}

            {ranking && (
              <div className="box flex items-start justify-between gap-3 py-3 pl-4 pr-2" role="status">
                <div className="min-w-0">
                  <h2 className="text-lg font-bold">{VERDICTS[ranking.verdict].title} <span className="ml-1 text-sm font-medium tabular-nums text-app-muted">{Math.round(ranking.exists * 100)}% fit</span></h2>
                  <p className="mt-0.5 text-[15px] leading-snug text-app-secondary">
                    {VERDICTS[ranking.verdict].body} Ranked for “{rankedFor}”{allRepos ? ' across every repo' : ''}
                    {ranking.considered < ranking.total ? ` (the ${ranking.considered} of ${ranking.total} components closest to its words)` : ''}.
                  </p>
                </div>
                <button type="button" onClick={clearRanking} className="btn-icon flex-shrink-0" aria-label="Clear the search"><X size={17} /></button>
              </div>
            )}

            {!ranking && index?.duplicates && index.duplicates.length > 0 && (
              <div className="box px-4 py-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold">Primitives that may do the same job</h2>
                  {onlyIds && <button type="button" onClick={() => setOnlyIds(null)} className="btn !min-h-8">Show all</button>}
                </div>
                <p className="mt-0.5 text-[15px] leading-snug text-app-secondary">Worth a look before adding another. It can also mean the design system has split.</p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {index.duplicates.map((d) => (
                    <button key={d.kind} type="button" onClick={() => setOnlyIds(new Set(d.components.map((c) => c.id)))} className="chip">
                      <span className="font-bold">{d.kind}</span> {d.components.map((c) => c.name).join(', ')}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {isLoading ? (
              <div className="box divide-y-[1.5px] divide-app-border" role="status" aria-label="Reading the repo's components">
                {[1, 2, 3, 4, 5].map((i) => <div key={i} className="flex h-[70px] items-center px-4"><span className="h-4 w-52 animate-pulse rounded bg-app-surface-soft" /></div>)}
              </div>
            ) : filtered.length === 0 ? (
              !error && (
                <div className="box p-6 sm:p-8">
                  <h2 className="text-2xl font-bold">{index && index.count === 0 ? 'No components in this repo yet' : 'No component matches'}</h2>
                  <p className="mt-2 max-w-[60ch] text-base leading-relaxed text-app-secondary">
                    {index && index.count === 0 ? 'Klose reads .tsx and .jsx files for exported components. Once your repo has some, they appear here.' : 'Try a different name or prop, or clear the filters.'}
                  </p>
                </div>
              )
            ) : (
              <ul className="box divide-y-[1.5px] divide-app-border overflow-hidden">
                {filtered.map((c) => {
                  const elsewhere = c.repo && c.repo.id !== REPO_ID;
                  const open = selected?.id === ownId(c) && !elsewhere;
                  return (
                    <li key={c.id}>
                      <button type="button" onClick={() => openResult(c)} aria-current={open ? 'true' : undefined} className={`flex w-full cursor-pointer items-start justify-between gap-5 px-4 py-3 text-left hover:bg-app-surface-soft focus-visible:-outline-offset-3 ${open ? 'bg-app-surface-soft' : ''}`}>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-baseline gap-2.5">
                            <span className="truncate text-base font-semibold">{c.name}</span>
                            <RoleBadge component={c} />
                          </span>
                          <span className="block truncate font-mono text-[13px] text-app-muted">{elsewhere ? `${c.repo!.name}: ` : ''}{c.file}</span>
                          {c.description && <span className="mt-1 line-clamp-2 max-w-[75ch] text-[15px] leading-snug text-app-secondary">{c.description}</span>}
                        </span>
                        <span className="flex flex-shrink-0 items-center gap-3 pt-0.5 text-sm tabular-nums text-app-muted">
                          {c.previewable && <Eye size={16} aria-label="Can be previewed" />}
                          {c.props.length > 0 && <span title={c.props.map((p) => p.name).join(', ')}>{c.props.length} prop{c.props.length === 1 ? '' : 's'}</span>}
                          {c.relevance != null && <span className="font-bold text-app-primary" title="How well Jev thinks this fits what you described">{Math.round(c.relevance * 100)}%</span>}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {!jevAvailable && index && index.count > 0 && (
              <p className="text-sm text-app-muted">
                To search by what you need instead of by name, set <code className="font-mono">TYPESAFE_API_KEY</code> before starting Klose. That turns on Jev.
              </p>
            )}
          </div>
        </div>
      </main>

      {selected && (
        <aside aria-label={`${selected.name} details`} className="bg-app-surface-elevated max-lg:fixed max-lg:inset-0 max-lg:z-50 lg:w-[460px] lg:flex-shrink-0 lg:border-l-[1.5px] lg:border-app-border-strong">
          <Detail component={selected} onClose={() => setSelected(null)} />
        </aside>
      )}
    </div>
  );
};

export default ComponentsPage;
