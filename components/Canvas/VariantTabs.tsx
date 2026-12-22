import React from 'react';
import { Check } from 'lucide-react';
import type { ComponentNode } from '../../types';
import { chosenVariant, isReal, variantLetter } from '../../server/variants.js';

interface VariantTabsProps {
  node: ComponentNode;
  /** The version on show; null is the original. */
  viewing: string | null;
  onView: (variantId: string | null) => void;
  onKeep: (variantId: string | null) => void;
  /** Canvas zoom, so the tabs stay readable when it is small. */
  zoom: number;
}

/** The versions of a card's design, side by side as tabs: look at each, keep one. */
export const VariantTabs: React.FC<VariantTabsProps> = ({ node, viewing, onView, onKeep, zoom }) => {
  const tabs = [{ id: null as string | null, name: 'Original', note: '' }, ...(node.variants || []).map((v) => ({ id: v.id as string | null, name: v.name || `Version ${variantLetter(node, v.id)}`, note: v.note || '' }))];
  const chosen = chosenVariant(node);
  const at = Math.max(0, tabs.findIndex((t) => t.id === viewing));
  const current = tabs[at];
  const size = Math.min(24, Math.max(14, 12 / zoom));
  const isChosen = !!chosen && chosen.id === viewing;
  const step = (e: React.KeyboardEvent) => {
    const next = { ArrowRight: (at + 1) % tabs.length, ArrowLeft: (at - 1 + tabs.length) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    e.stopPropagation();
    onView(tabs[next].id);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="tab"]')[next]?.focus();
  };
  return (
    <div
      className="border-b-[1.5px] border-app-border"
      style={{ fontSize: size }}
      onClick={(e) => e.stopPropagation()}
      // The strip itself still drags the card; only its buttons don't (SketchNode).
    >
      <div className="flex items-center gap-2 pl-1.5 pr-2">
        <div role="tablist" aria-label={`Versions of ${node.name || 'this sketch'}`} onKeyDown={step} className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">
          {tabs.map((tab) => {
            const active = tab.id === current.id;
            return (
              <button
                key={tab.id ?? 'original'}
                type="button"
                role="tab"
                aria-selected={active}
                tabIndex={active ? 0 : -1}
                onClick={() => onView(tab.id)}
                title={tab.note || tab.name}
                className={`relative flex flex-shrink-0 items-center whitespace-nowrap px-[0.7em] py-[0.55em] leading-tight focus-visible:-outline-offset-2 ${active ? 'font-bold text-app-primary' : 'text-app-secondary hover:bg-app-surface-soft hover:text-app-primary'}`}
              >
                <span className="mr-[0.4em] font-bold">{variantLetter(node, tab.id)}</span>
                {tab.name}
                {tab.id && tab.id === chosen?.id && <Check size="1em" strokeWidth={3} className="ml-[0.4em]" aria-label="Chosen" />}
                {active && <span className="absolute inset-x-[0.5em] bottom-0 h-[3px] bg-app-action" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="my-[0.3em] flex-shrink-0 whitespace-nowrap rounded-lg border-[1.5px] border-app-border-strong bg-app-surface-elevated px-[0.7em] py-[0.25em] font-semibold leading-tight text-app-primary hover:bg-app-surface-soft disabled:border-app-border disabled:text-app-muted"
          style={{ fontSize: '0.93em' }}
          disabled={isChosen}
          onClick={() => onKeep(viewing)}
          title={
            isChosen ? 'Chosen. Copy it for your agent, which builds it into the real files.'
              : !viewing ? 'Keep the original and drop the other versions'
              : isReal(node) ? 'Pick this one for your agent to build into the real files'
              : 'Make this the sketch and drop the other versions'
          }
        >
          {isChosen ? 'Chosen' : isReal(node) && viewing ? 'Build this one' : 'Keep this one'}
        </button>
      </div>
      {current.note && <p className="px-3.5 pb-[0.6em] leading-snug text-app-secondary" style={{ fontSize: '0.93em' }}>{current.note}</p>}
    </div>
  );
};
