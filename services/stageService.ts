import { useEffect, useState } from 'react';
import { API_BASE } from '../lib/repoScope';
import { STATIC } from '../lib/mode';
import { currentShare } from '../lib/shareSession';

/** The repo's app run with stand-ins (server/stage.js), as the canvas knows it. */
export interface StageInfo {
  phase: 'stopped' | 'starting' | 'ready' | 'failed';
  /** Whether there is an app here Klose could start. */
  available: boolean;
  url?: string;
  port?: number;
  /** The address the app is usually at: its pages are drawn from the stage while that runs. */
  devServer?: string | null;
  framework?: string | null;
  states: string[];
  /** Changes when all stand-in data was put back or stage.json changed: pages load again. */
  epoch?: string;
  /** How many requests nothing answered. */
  refused?: number;
  /** Why stage.json, or a change to it, could not be used. */
  problem?: string;
  /** The end of the dev server's output, when it didn't start. */
  log?: string[];
}

export interface StageRequest {
  method: string;
  url: string;
  by: 'stand-in' | 'app' | 'allowed' | 'refused' | 'unanswered' | 'held';
  from: 'page' | 'server';
  count: number;
  status?: number;
}

export interface AppPage {
  route: string;
  file: string;
  params: string[];
  /** Values for its parameters, taken from the stand-in data. */
  values: Record<string, string>;
  /** Its address with those filled in, or null while one is missing. */
  pathname: string | null;
}

const NONE: StageInfo = { phase: 'stopped', available: false, states: [] };
const STARTING_POLL_MS = 700;
const POLL_MS = 4000;

let current: StageInfo = NONE;
let timer: number | undefined;
const listeners = new Set<(info: StageInfo) => void>();

function publish(info: StageInfo) {
  if (JSON.stringify(info) === JSON.stringify(current)) return;
  current = info;
  listeners.forEach((listener) => listener(info));
}

async function refresh() {
  window.clearTimeout(timer);
  if (document.visibilityState !== 'hidden') {
    try {
      const res = await fetch(`${API_BASE}/stage`);
      if (res.ok) publish(await res.json());
    } catch {
      // Klose's own server is away: keep the last answer.
    }
  }
  window.clearTimeout(timer);
  if (listeners.size) timer = window.setTimeout(refresh, current.phase === 'starting' ? STARTING_POLL_MS : POLL_MS);
}

/** The stage as it is now. Only a canvas next to the repo has one. */
export function useStage(): StageInfo {
  const [info, setInfo] = useState(current);
  useEffect(() => {
    if (STATIC || currentShare()) return;
    listeners.add(setInfo);
    setInfo(current);
    if (listeners.size === 1) void refresh();
    return () => {
      listeners.delete(setInfo);
    };
  }, []);
  return info;
}

async function act(body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${API_BASE}/stage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await res.json().catch(() => null);
  if (!res.ok) throw new Error(answer?.error || `The stage didn't answer (${res.status})`);
  publish(answer);
  void refresh();
}

/** Starts the repo's app with its stand-ins. Runs the repo's own code. */
export const startStage = () => {
  publish({ ...current, phase: 'starting' });
  return act({ action: 'up' }).catch((err) => {
    publish({ ...current, phase: 'failed', log: [err instanceof Error ? err.message : String(err)] });
  });
};
export const stopStage = () => act({ action: 'down' });
/** Puts the stand-in data back: all of it, or only what one card has of its own. */
export const resetStage = (world?: string) => act({ action: 'reset', ...(world ? { world } : {}) });

export async function stageRequests(): Promise<StageRequest[]> {
  const res = await fetch(`${API_BASE}/stage/requests`);
  if (!res.ok) return [];
  return (await res.json()).requests;
}

/** The app's pages, read off its files. */
export async function listPages(): Promise<{ base: string | null; pages: AppPage[] }> {
  const res = await fetch(`${API_BASE}/pages`);
  if (!res.ok) throw new Error(`Could not read the app's pages (${res.status})`);
  return res.json();
}

export interface FlowLink {
  from: string;
  to: string;
  /** What is pressed, when the source says. */
  label: string;
  how: 'link' | 'form' | 'redirect';
  file: string;
  line?: number;
  /** One that nearly every page has. */
  menu?: boolean;
}

/** How the app's pages lead to each other (server/flowGraph.js). */
export interface FlowGraph {
  routes: string[];
  links: FlowLink[];
  unread: string[];
}

/** Read when `wanted`, and again when the window comes back to the front: the code may have changed meanwhile. */
export function useFlowGraph(wanted: boolean): FlowGraph | null {
  const [graph, setGraph] = useState<FlowGraph | null>(null);
  useEffect(() => {
    if (!wanted || STATIC || currentShare()) return;
    let live = true;
    const load = () =>
      fetch(`${API_BASE}/flow-graph`)
        .then((res) => (res.ok ? res.json() : null))
        .then((next) => live && next && setGraph(next))
        .catch(() => {});
    void load();
    window.addEventListener('focus', load);
    return () => {
      live = false;
      window.removeEventListener('focus', load);
    };
  }, [wanted]);
  return graph;
}
