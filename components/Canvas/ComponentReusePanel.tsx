import React, { useEffect, useState } from 'react';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { inspectComponentReuse } from '../../lib/componentReuse.js';
import { listComponents } from '../../services/componentService';

type Result = {
  rows: ReturnType<typeof inspectComponentReuse>;
  truncated: boolean;
};

const groups = [
  ['reused', 'Already reused from the repo'],
  ['review', 'The repo may already have'],
  ['local', 'Made just for this sketch'],
  ['unverified', "Couldn't be checked"],
] as const;

export default function ComponentReusePanel({ code, onClose }: { code: string; onClose: () => void }) {
  const [state, setState] = useState<{ code: string; result?: Result; error?: string }>();
  useEffect(() => {
    let current = true;
    listComponents().then(({ components, truncated }) => {
      if (!current) return;
      setState({ code, result: { rows: inspectComponentReuse(code, components), truncated } });
    }).catch(() => {
      if (current) setState({ code, error: 'Could not check this sketch. Make sure the repo index is available and the sketch contains valid React source.' });
    });
    return () => { current = false; };
  }, [code]);
  const result = state?.code === code ? state.result : undefined;
  const error = state?.code === code ? state.error : undefined;
  return (
    <div role="dialog" aria-label="Component reuse" className="flex max-h-[55vh] w-[min(23rem,80vw)] flex-col gap-2 overflow-auto p-3 text-sm leading-snug text-app-muted">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[15px] font-bold text-app-primary">Components to reuse</h3>
        <button type="button" onClick={onClose} className="grid h-7 w-7 place-items-center rounded-md text-app-secondary hover:bg-app-surface-soft hover:text-app-primary" aria-label="Close component reuse">
          <X size={14} />
        </button>
      </div>
      <p>What this sketch draws that the repo may already have. Matched by name, not by looks.</p>
      {!result && !error && <p role="status" className="flex items-center gap-1.5"><Loader2 size={13} className="animate-spin" /> Checking…</p>}
      {error && <p role="alert" className="flex items-start gap-2 font-medium text-app-primary"><AlertTriangle size={15} className="mt-0.5 flex-shrink-0" aria-hidden="true" /> {error}</p>}
      {result?.truncated && <p>The repo index is incomplete, so some components may be missing.</p>}
      {result?.rows.length === 0 && <p>Nothing here matches a component in this repo.</p>}
      {result && groups.map(([kind, label]) => {
        const rows = result.rows.filter((row) => row.kind === kind);
        if (!rows.length) return null;
        return (
          <section key={kind} className="border-t border-app-border pt-2">
            <h4 className="font-semibold text-app-secondary">{label}</h4>
            <ul className="mt-1 space-y-1.5">
              {rows.map((row, index) => (
                <li key={index}>
                  <span className="break-all font-mono text-xs text-app-primary">{'<'}{row.tag}{'>'}</span>
                  {row.count > 1 && <span> ×{row.count}</span>}
                  {row.line && <span> · line {row.line}</span>}
                  <span className="block break-all font-mono text-xs">{row.file ? `${row.file}:${row.sourceLine}` : row.source}</span>
                  {row.candidates?.slice(0, 5).map((candidate) => (
                    <span key={`${candidate.file}#${candidate.name}`} className="block break-all">
                      <span className="font-medium text-app-secondary">{candidate.name}</span> · <span className="font-mono text-xs">{candidate.file}:{candidate.line}</span>
                    </span>
                  ))}
                  {row.candidates?.length > 5 && <span>… and {row.candidates.length - 5} more</span>}
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      {result && <p>Only direct imports can be checked, so a component that comes through another file may be missed.</p>}
    </div>
  );
}
