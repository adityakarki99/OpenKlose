import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Blocks, BookOpen, Check, Circle, CloudOff, FolderDown, Keyboard, Layers, Loader2, Moon, MoreHorizontal, Plus, Settings, Sun, X } from 'lucide-react';
import { ComponentNode, HubRepo, Project } from '../../types';
import type { SaveStatus } from '../../hooks/usePersistence';
import { useSettings } from '../../contexts/SettingsContext';
import { STATIC } from '../../lib/mode';
import { KloseMark } from '../ui/KloseMark';
import { Menu, MenuItem } from '../ui/Menu';
import { listProjects, saveProjectToRepo, canSaveToRepo } from '../../services/projectService';
import { agentLine, getRepo } from '../../services/hubService';
import { HUB_HOME, REPO_ID } from '../../lib/repoScope';
import { AgentDot } from '../Hub/AgentDot';
import { openComments } from '../../lib/feedback.js';

export const FILE_BAR_HEIGHT = 52;

// On a hub every repo shares one origin, so each keeps its own list of tabs.
const OPEN_FILES_KEY = REPO_ID ? `klose.openFiles.${REPO_ID}` : 'klose.openFiles';

const AGENT_POLL_MS = 5000;

/** Ids of the files left open as tabs. Remembered per browser and per repo. */
function readOpenFiles(): string[] {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(OPEN_FILES_KEY) || '[]');
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeOpenFiles(ids: string[]) {
  try {
    window.localStorage.setItem(OPEN_FILES_KEY, JSON.stringify(ids));
  } catch {
    // Storage can be unavailable (private mode); tabs just won't be remembered.
  }
}

const SAVE_SHORTCUT = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘S' : 'Ctrl+S';

interface FileBarProps {
  projectId: string;
  /** The open file's name as it is on the canvas right now (it may not be saved yet). */
  projectName: string;
  /** Bumped by the canvas whenever project data on disk may have changed. */
  refreshKey: number;
  /** Writes pending canvas edits to disk; awaited before saving to the repo or leaving. */
  onFlush: () => Promise<void>;
  onNavigate: (path: string) => void;
  nodes: ComponentNode[];
  onSelectNode: (id: string) => void;
  /** Changes save on their own: this shows how that is going, and saves now when pressed. */
  saveStatus: SaveStatus;
  isDirty: boolean;
  onSave: () => void;
  onOpenContext: () => void;
  onShowShortcuts: () => void;
  /** Takes the save status's place: a shared canvas says how its sync is going. */
  children?: React.ReactNode;
}

/**
 * The bar above the canvas: the way back to all files, this repo's open files
 * as tabs, and on the right the sketches on this one, whether it is saved, and
 * writing it into the repo. What is rarely needed is behind ⋯.
 */
export const FileBar: React.FC<FileBarProps> = ({ projectId, projectName, refreshKey, onFlush, onNavigate, nodes, onSelectNode, saveStatus, isDirty, onSave, onOpenContext, onShowShortcuts, children }) => {
  const { theme, updateSettings } = useSettings();
  const isLight = theme === 'light';
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [openIds, setOpenIds] = useState<string[]>(() => {
    const ids = readOpenFiles();
    return ids.includes(projectId) ? ids : [...ids, projectId];
  });
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => writeOpenFiles(openIds), [openIds]);

  // On a hub: which repo this canvas belongs to, and what its agent is doing.
  const [hubRepo, setHubRepo] = useState<HubRepo | null>(null);
  useEffect(() => {
    if (!REPO_ID) return;
    let cancelled = false;
    const load = () => {
      getRepo(REPO_ID!).then((r) => !cancelled && setHubRepo(r)).catch(() => {});
    };
    load();
    const timer = window.setInterval(() => document.visibilityState !== 'hidden' && load(), AGENT_POLL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  // Coalesced: one disk write can fire several change events.
  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      listProjects()
        .then((list) => {
          if (cancelled) return;
          setProjects(list);
          // Forget tabs for files that were deleted.
          setOpenIds((ids) => {
            const kept = ids.filter((id) => id === projectId || list.some((p) => p.id === id));
            return kept.length === ids.length ? ids : kept;
          });
        })
        .catch(() => {
          // Keep showing the last known state; the next refresh will catch up.
        });
    }, 150);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [refreshKey, projectId]);

  const tabs = useMemo(
    () =>
      openIds
        .map((id) => {
          const project = projects?.find((p) => p.id === id);
          if (!project && id !== projectId) return null;
          const comments = (project?.nodes || []).reduce((sum, n) => sum + openComments(n.comments).length, 0);
          return {
            id,
            name: id === projectId ? projectName : project!.name,
            comments,
            changed: project?.repo?.state === 'changed',
          };
        })
        .filter(Boolean) as { id: string; name: string; comments: number; changed: boolean }[],
    [openIds, projects, projectId, projectName]
  );

  const repo = projects?.find((p) => p.id === projectId)?.repo;
  const tabRefs = useRef<(HTMLDivElement | null)[]>([]);

  /** Arrow keys move between tabs, as a tablist should; Enter or Space opens one. */
  const handleTabKeyDown = (e: React.KeyboardEvent, index: number) => {
    const last = tabs.length - 1;
    const target =
      e.key === 'ArrowRight' ? (index === last ? 0 : index + 1)
      : e.key === 'ArrowLeft' ? (index === 0 ? last : index - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null;
    if (target !== null) {
      e.preventDefault();
      tabRefs.current[target]?.focus();
      return;
    }
    if ((e.key === 'Enter' || e.key === ' ') && tabs[index].id !== projectId) {
      e.preventDefault();
      onNavigate(`/canvas/${tabs[index].id}`);
    }
  };

  const handleClose = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const index = openIds.indexOf(id);
    const remaining = openIds.filter((other) => other !== id);
    setOpenIds(remaining);
    writeOpenFiles(remaining);
    if (id !== projectId) return;
    const next = remaining[Math.min(index, remaining.length - 1)];
    onNavigate(next ? `/canvas/${next}` : '/projects');
  };

  const handleSaveToRepo = useCallback(async () => {
    if (isSaving) return;
    setIsSaving(true);
    setError(null);
    try {
      await onFlush();
      // The hosted canvas has no export: ⌘S just makes sure the canvas is saved.
      if (!canSaveToRepo) return;
      const { repo: saved } = await saveProjectToRepo(projectId);
      setProjects((list) => list && list.map((p) => (p.id === projectId ? { ...p, repo: saved } : p)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Export failed');
    } finally {
      setIsSaving(false);
    }
  }, [isSaving, onFlush, projectId]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        handleSaveToRepo();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleSaveToRepo]);

  const exported = repo?.state === 'saved';
  const save = (() => {
    if (saveStatus === 'saving') return { icon: <Loader2 size={16} className="animate-spin" />, text: 'Saving', label: 'Saving…' };
    if (saveStatus === 'error') return { icon: <AlertTriangle size={16} />, text: 'Not saved', label: 'Save failed: click to retry' };
    if (saveStatus === 'offline') return { icon: <CloudOff size={16} />, text: 'Offline', label: 'Offline: changes are kept in this browser until the server is back' };
    if (isDirty) return { icon: <Circle size={9} fill="currentColor" />, text: 'Unsaved', label: 'Saves in a moment: click to save now' };
    return { icon: <Check size={16} />, text: 'Saved', label: 'All changes saved' };
  })();
  const saveTroubled = saveStatus === 'error' || saveStatus === 'offline';

  return (
    <header
      className="absolute inset-x-0 top-0 z-40 flex items-stretch gap-1 whitespace-nowrap border-b-[1.5px] border-app-border-strong bg-app-surface-elevated pl-2 pr-2.5 text-[15px]"
      style={{ height: FILE_BAR_HEIGHT }}
    >
      <button type="button" onClick={() => onNavigate('/projects')} aria-label="Back to all Klose files" title="All files" className="btn-icon self-center">
        <KloseMark />
      </button>
      {hubRepo && (
        <a href={HUB_HOME} title={`${hubRepo.path}: ${agentLine(hubRepo)}. Back to all repos.`} className="btn-quiet min-w-0 self-center max-lg:hidden">
          <AgentDot agent={hubRepo.agent} size="sm" />
          <span className="max-w-[140px] truncate">{hubRepo.name}</span>
        </a>
      )}
      <div className="flex min-w-0 items-stretch overflow-x-auto [scrollbar-width:none]" role="tablist" aria-label="Open Klose files">
        {tabs.map((tab, index) => {
          const active = tab.id === projectId;
          return (
            <div
              key={tab.id}
              ref={(el) => { tabRefs.current[index] = el; }}
              role="tab"
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              onClick={() => !active && onNavigate(`/canvas/${tab.id}`)}
              onKeyDown={(e) => handleTabKeyDown(e, index)}
              title={tab.changed ? `${tab.name} (changed since it was exported to the repo)` : tab.name}
              className={`group/tab relative flex min-w-20 items-center gap-1.5 pl-2.5 pr-1 focus-visible:-outline-offset-4 ${
                active ? 'font-bold text-app-primary' : 'cursor-pointer text-app-secondary hover:text-app-primary max-sm:hidden'
              }`}
            >
              <span className="max-w-[200px] truncate">{tab.name}</span>
              {tab.comments > 0 && !active && (
                <span className="text-xs font-semibold tabular-nums text-app-muted" title={`${tab.comments} open comment${tab.comments === 1 ? '' : 's'}`}>
                  {tab.comments}
                </span>
              )}
              <span className="relative flex h-6 w-6 shrink-0 items-center justify-center">
                {/* Like an editor's unsaved dot: the repo copy is behind the canvas. */}
                {tab.changed && (
                  <span role="img" className="h-2 w-2 rounded-full bg-app-primary group-hover/tab:hidden group-focus-within/tab:hidden" aria-label="Changed since exported to the repo" />
                )}
                <button
                  type="button"
                  onClick={(e) => handleClose(e, tab.id)}
                  aria-label={`Close ${tab.name}`}
                  tabIndex={-1}
                  className={`h-6 w-6 place-items-center rounded text-app-muted hover:bg-app-surface-soft hover:text-app-primary ${tab.changed ? 'hidden group-hover/tab:grid group-focus-within/tab:grid' : active ? 'grid' : 'grid opacity-0 focus-visible:opacity-100 group-hover/tab:opacity-100 group-focus-within/tab:opacity-100'}`}
                >
                  <X size={13} />
                </button>
              </span>
              {active && <span className="absolute inset-x-2 bottom-0 h-[3px] bg-app-action" aria-hidden="true" />}
            </div>
          );
        })}
      </div>
      <button type="button" onClick={() => onNavigate('/projects')} title="Open or make another file" aria-label="Open or make another file" className="btn-icon self-center max-sm:hidden">
        <Plus size={16} />
      </button>

      <div className="min-w-1 flex-1" />

      <div className="flex shrink-0 items-center gap-0.5">
        {children || (
          <button type="button" onClick={onSave} disabled={saveStatus === 'saving'} aria-label={save.label} title={save.label} className={`btn-quiet max-sm:px-2 ${saveTroubled ? '!font-bold !text-app-primary' : ''}`}>
            {save.icon} <span className={saveTroubled ? '' : 'max-lg:hidden'}>{save.text}</span>
          </button>
        )}
        <Menu
          label={`${nodes.length} sketch${nodes.length === 1 ? '' : 'es'}: jump to one`}
          buttonClass="btn-quiet max-sm:hidden"
          button={<><Layers size={16} /> <span><span className="tabular-nums">{nodes.length}</span><span className="max-lg:hidden"> sketch{nodes.length === 1 ? '' : 'es'}</span></span></>}
        >
          {nodes.length === 0 && <p className="px-2.5 py-2 text-[15px] text-app-muted">No sketches on this canvas yet.</p>}
          {nodes.map((node) => (
            <MenuItem key={node.id} onClick={() => onSelectNode(node.id)} hint={node.status === 'built' && <span className="flex items-center gap-1 font-semibold text-app-built"><Check size={13} strokeWidth={3} /> Built</span>}>
              {node.name || 'Untitled sketch'}
            </MenuItem>
          ))}
        </Menu>
        {/* The component index is scanned by the server; the hosted canvas has none. */}
        {!STATIC && (
          <button type="button" onClick={() => onNavigate('/components')} className="btn-quiet max-md:hidden" title="The components in this repo">
            <Blocks size={16} /> <span className="max-lg:hidden">Components</span>
          </button>
        )}
        {canSaveToRepo && (
          <span className="mx-1.5 flex min-w-0 items-center gap-2">
            {error && (
              <span className="flex max-w-[260px] items-center gap-1.5 text-sm font-semibold text-app-primary" title={error} role="alert">
                <AlertTriangle size={15} className="flex-shrink-0" /> <span className="truncate">Couldn't export: {error}</span>
              </span>
            )}
            <button
              type="button"
              onClick={handleSaveToRepo}
              disabled={isSaving}
              className="btn max-sm:px-2"
              title={
                exported
                  ? `Exported to ${repo.dir}/ and up to date (${SAVE_SHORTCUT} writes it again)`
                  : repo?.state === 'changed'
                    ? `The canvas changed since it was exported to ${repo.dir}/ (${SAVE_SHORTCUT})`
                    : `Write this file into the repo: a README plus one .tsx per sketch (${SAVE_SHORTCUT})`
              }
            >
              {isSaving ? <Loader2 size={16} className="animate-spin" /> : exported ? <Check size={16} /> : <FolderDown size={16} />}
              <span className="max-sm:sr-only">{isSaving ? 'Exporting…' : exported ? `Exported · ${repo.files} file${repo.files === 1 ? '' : 's'}` : repo?.state === 'changed' ? 'Export again' : 'Export to repo'}</span>
            </button>
          </span>
        )}
        <Menu label="More" button={<MoreHorizontal size={18} />}>
          <MenuItem icon={<BookOpen size={16} />} onClick={onOpenContext}>Notes for your agent</MenuItem>
          {!STATIC && <MenuItem icon={<Blocks size={16} />} className="md:hidden" onClick={() => onNavigate('/components')}>Components</MenuItem>}
          <MenuItem icon={<Keyboard size={16} />} hint="?" onClick={onShowShortcuts}>Keyboard shortcuts</MenuItem>
          <MenuItem icon={isLight ? <Moon size={16} /> : <Sun size={16} />} onClick={() => updateSettings({ themeMode: isLight ? 'dark' : 'light' })}>
            {isLight ? 'Switch to dark mode' : 'Switch to light mode'}
          </MenuItem>
          <MenuItem icon={<Settings size={16} />} onClick={() => onNavigate('/settings')}>Settings</MenuItem>
        </Menu>
      </div>
    </header>
  );
};

export default FileBar;
