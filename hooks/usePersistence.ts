import { useState, useEffect, useRef, useCallback } from 'react';
import { saveProject } from '../services/projectService';
import { writeWAL, readWAL, clearWAL } from '../services/localCacheService';
import { saveDelta } from '../lib/merge.js';
import { ComponentNode, Project, ProjectContext } from '../types';

export type SaveStatus = 'idle' | 'saving' | 'saved' | 'error' | 'offline';

export interface PersistenceData {
  name: string;
  nodes: ComponentNode[];
  designSystemPrompt: string;
  projectContext: ProjectContext;
}

interface UsePersistenceOptions {
  projectId: string | null;
  data: PersistenceData;
  enabled: boolean;
  /** Called after each successful save, with what was sent and what the store then held: the two differ when someone else had written meanwhile. */
  onSaved?: (sent: PersistenceData, stored: Project) => void;
}

/**
 * Writes back edits a closed or crashed tab never got to save, before the page
 * loads the project. They were kept with the version they were made on, so the
 * store merges them into whatever has been written since.
 */
export async function recoverUnsaved(projectId: string): Promise<void> {
  const wal = readWAL(projectId);
  if (!wal) return;
  try {
    await saveProject(projectId, wal.data as Parameters<typeof saveProject>[1]);
    clearWAL(projectId);
  } catch (err) {
    // Left for the next time the file is opened.
    console.error('Could not recover unsaved edits:', err);
  }
}

export function usePersistence({ projectId, data, enabled, onSaved }: UsePersistenceOptions) {
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [lastSavedAt, setLastSavedAt] = useState<number | null>(null);

  // What this tab last knew to be on disk: its load, its last save, or the last
  // version it took in from the agent. Saves send the difference from it.
  const baseRef = useRef<PersistenceData | null>(null);
  const lastSavedSnapshotRef = useRef<string>('');
  /** The save on its way, if any. One at a time: a second would start from a base the first is about to move. */
  const savingRef = useRef<Promise<void> | null>(null);
  /** Counts saves, so a read that overlapped one can tell. */
  const savesRef = useRef(0);
  const readsRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const savedFeedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCountRef = useRef(0);
  const isMountedRef = useRef(true);
  const dataRef = useRef(data);
  dataRef.current = data;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const currentSnapshot = enabled && projectId ? JSON.stringify(data) : '';
  // No baseline yet means the page hasn't loaded: nothing to save.
  const isDirty =
    currentSnapshot !== '' && lastSavedSnapshotRef.current !== '' && currentSnapshot !== lastSavedSnapshotRef.current;

  const setBase = useCallback((saved: PersistenceData) => {
    baseRef.current = saved;
    lastSavedSnapshotRef.current = JSON.stringify(saved);
  }, []);

  const saveOnce = useCallback(async () => {
    const base = baseRef.current;
    if (!projectId || !isMountedRef.current || !base) return;
    const sent = dataRef.current;
    const delta = saveDelta(base, sent);

    setSaveStatus('saving');
    try {
      if (delta) {
        writeWAL(projectId, delta);
        const stored = await saveProject(projectId, delta);
        // Even if the page has gone: the save landed, so there is nothing to recover.
        clearWAL(projectId);
        if (!isMountedRef.current) return;
        setBase(sent);
        onSavedRef.current?.(sent, stored);
      }
      setLastSavedAt(Date.now());
      retryCountRef.current = 0;
      setSaveStatus('saved');

      if (savedFeedbackTimerRef.current) clearTimeout(savedFeedbackTimerRef.current);
      savedFeedbackTimerRef.current = setTimeout(() => {
        if (isMountedRef.current) setSaveStatus('idle');
      }, 2000);
    } catch (err) {
      if (!isMountedRef.current) return;
      console.error('Save failed:', err);
      setSaveStatus(navigator.onLine ? 'error' : 'offline');

      if (retryCountRef.current < 5) {
        const delay = Math.min(2000 * Math.pow(2, retryCountRef.current), 30000);
        retryCountRef.current++;
        retryTimerRef.current = setTimeout(() => void persistRef.current(), delay);
      }
    }
  }, [projectId, setBase]);

  /** Saves what's on screen once any save already on its way is done. */
  const persistData = useCallback(async () => {
    while (savingRef.current) await savingRef.current;
    savesRef.current++;
    const run = saveOnce().finally(() => {
      savesRef.current++;
      savingRef.current = null;
    });
    savingRef.current = run;
    await run;
  }, [saveOnce]);
  const persistRef = useRef(persistData);
  persistRef.current = persistData;

  /**
   * Reads the project with `read` and hands it to `take`, but only when no save
   * overlapped the read: what it saw may be from before the save, and taking
   * that in would undo it on screen.
   */
  const readBetweenSaves = useCallback(async (read: () => Promise<Project>, take: (project: Project) => void) => {
    const turn = ++readsRef.current;
    for (;;) {
      while (savingRef.current) await savingRef.current;
      const saves = savesRef.current;
      const project = await read();
      // A read asked for later sees at least as much; answers can come back out of order.
      if (!isMountedRef.current || readsRef.current !== turn) return;
      if (savesRef.current === saves) return take(project);
    }
  }, []);

  /**
   * Records `saved` as what's on disk without writing it, e.g. after the page
   * loads or takes in a version the agent wrote. Only what differs from it
   * is then autosaved.
   */
  const markSaved = setBase;

  // Manual save — exposed for the save button
  const saveNow = useCallback(async () => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    retryCountRef.current = 0;
    await persistData();
  }, [persistData]);

  // Debounced auto-save on data changes
  useEffect(() => {
    if (!enabled || !projectId || !isDirty) return;

    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    debounceTimerRef.current = setTimeout(() => {
      persistData();
    }, 2000);

    return () => {
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
    };
  }, [currentSnapshot, projectId, enabled, isDirty, persistData]);

  // beforeunload — prevent data loss on tab close
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (!projectId) return;
      // Recompute dirty inline — refs may be stale in event handlers
      const snap = JSON.stringify(dataRef.current);
      if (!baseRef.current || snap === lastSavedSnapshotRef.current) return;
      const delta = saveDelta(baseRef.current, dataRef.current);
      if (delta) writeWAL(projectId, delta);
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [projectId]);

  // visibilitychange — save when tab goes hidden
  useEffect(() => {
    const handler = () => {
      if (document.visibilityState !== 'hidden' || !projectId) return;
      const snap = JSON.stringify(dataRef.current);
      if (!lastSavedSnapshotRef.current || snap === lastSavedSnapshotRef.current) return;
      persistData();
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, [projectId, persistData]);

  // Online/offline detection
  useEffect(() => {
    const handleOnline = () => {
      if (!projectId) return;
      const snap = JSON.stringify(dataRef.current);
      if (lastSavedSnapshotRef.current && snap !== lastSavedSnapshotRef.current) {
        retryCountRef.current = 0;
        persistData();
      }
    };
    const handleOffline = () => {
      if (isMountedRef.current) setSaveStatus('offline');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [projectId, persistData]);

  // The page's own load (markSaved) sets the real baseline; until then nothing
  // is dirty, because nothing has loaded.
  useEffect(() => {
    baseRef.current = null;
    lastSavedSnapshotRef.current = '';
  }, [projectId]);

  // Cleanup
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (savedFeedbackTimerRef.current) clearTimeout(savedFeedbackTimerRef.current);
    };
  }, []);

  return { saveStatus, saveNow, markSaved, readBetweenSaves, baseRef, lastSavedAt, isDirty };
}
