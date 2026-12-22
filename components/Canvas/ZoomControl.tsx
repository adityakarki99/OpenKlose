import React from 'react';
import { Maximize, Minus, Plus } from 'lucide-react';
import { MOD } from './ShortcutsDialog';

interface ZoomControlProps {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  /** Back to 100%, keeping the centre of the view where it is. */
  onReset: () => void;
  /** Zoom so every sketch is in view. */
  onFit: () => void;
  canFit: boolean;
  className?: string;
}

const btn = 'btn-icon !min-h-8 !w-8';

/**
 * Zoom out / current zoom / zoom in / fit all. Each control names its shortcut
 * in its tooltip, since the shortcuts are how people end up using it.
 */
export default function ZoomControl({ zoom, onZoomIn, onZoomOut, onReset, onFit, canFit, className = '' }: ZoomControlProps) {
  return (
    <div
      role="group"
      aria-label="Zoom"
      className={`box flex items-center gap-0.5 p-1 ${className}`}
    >
      <button type="button" className={btn} onClick={onZoomOut} aria-label="Zoom out" title={`Zoom out (${MOD} −)`}>
        <Minus size={15} />
      </button>
      <button
        type="button"
        onClick={onReset}
        className="h-8 min-w-[50px] cursor-pointer rounded-lg px-1.5 text-sm font-semibold tabular-nums text-app-primary hover:bg-app-surface-soft"
        aria-label={`Zoom ${Math.round(zoom * 100)}%. Reset to 100%`}
        title={`Reset to 100% (${MOD} 0)`}
      >
        {Math.round(zoom * 100)}%
      </button>
      <button type="button" className={btn} onClick={onZoomIn} aria-label="Zoom in" title={`Zoom in (${MOD} +)`}>
        <Plus size={15} />
      </button>
      <span className="mx-0.5 h-5 w-px bg-app-border" aria-hidden="true" />
      <button type="button" className={btn} onClick={onFit} disabled={!canFit} aria-label="Fit all sketches" title="Fit all sketches (⇧ 1)">
        <Maximize size={14} />
      </button>
    </div>
  );
}
