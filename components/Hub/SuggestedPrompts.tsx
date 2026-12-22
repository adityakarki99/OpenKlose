import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { SUGGESTED_PROMPTS } from '../../server/prompts.js';

/**
 * The three prompts people most often start with, each copied to the
 * clipboard with a click. The list itself lives in server/prompts.js so the
 * CLI prints the same ones after `init` and `setup`.
 */
export const SuggestedPrompts: React.FC<{ compact?: boolean }> = ({ compact }) => {
  const [copied, setCopied] = useState<string | null>(null);
  const copy = (id: string, prompt: string) => {
    navigator.clipboard?.writeText(prompt).then(() => {
      setCopied(id);
      window.setTimeout(() => setCopied((c) => (c === id ? null : c)), 1800);
    });
  };
  return (
    <ul className="divide-y-[1.5px] divide-app-border">
      {SUGGESTED_PROMPTS.map((p) => (
        <li key={p.id} className="flex items-center justify-between gap-4 py-3">
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold text-app-primary">{p.title}</span>
            <code className="block break-words font-mono text-sm text-app-secondary">{p.prompt}</code>
            {!compact && <span className="mt-0.5 block text-sm text-app-muted">{p.hint}</span>}
          </span>
          <button type="button" onClick={() => copy(p.id, p.prompt)} aria-label={`Copy "${p.prompt}"`} className="btn flex-shrink-0">
            {copied === p.id ? <Check size={15} /> : <Copy size={15} />}
            <span aria-live="polite">{copied === p.id ? 'Copied' : 'Copy'}</span>
          </button>
        </li>
      ))}
    </ul>
  );
};
