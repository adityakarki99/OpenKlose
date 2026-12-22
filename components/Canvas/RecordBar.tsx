import React from 'react';
import { Loader2 } from 'lucide-react';

/** Takes the place of the canvas's bar while a flow is being recorded. */
export const RecordBar: React.FC<{
  page: string;
  /** How many screens there are so far, with the one on show. */
  screens: number;
  /** What was done last, in words. */
  last: string | null;
  name: string;
  onName: (name: string) => void;
  saving: boolean;
  onSave: () => void;
  onDiscard: () => void;
}> = ({ page, screens, last, name, onName, saving, onSave, onDiscard }) => (
  <form
    aria-label="Recording a flow"
    className="box flex max-w-full flex-wrap items-center gap-x-3 gap-y-2 p-1.5 pl-3.5"
    onSubmit={(e) => {
      e.preventDefault();
      if (screens > 1) onSave();
    }}
  >
    <span className="flex min-w-0 flex-col leading-tight">
      <span className="flex items-center gap-2 text-[15px] font-bold text-app-primary">
        <span className="h-2.5 w-2.5 flex-shrink-0 animate-pulse rounded-full bg-app-primary motion-reduce:animate-none" aria-hidden="true" />
        <span role="status">Recording, {screens} screen{screens === 1 ? '' : 's'}</span>
      </span>
      <span className="max-w-[280px] truncate text-[13px] text-app-secondary">{last || `Use ${page} the way someone would`}</span>
    </span>
    <input className="field w-[200px] text-[15px]" value={name} onChange={(e) => onName(e.target.value)} placeholder="Name this flow" aria-label="Name of the flow" />
    <span className="flex items-center gap-1">
      <button type="button" className="btn-quiet" onClick={onDiscard} disabled={saving}>Discard</button>
      <button type="submit" className="btn-primary" disabled={saving || screens < 2} title={screens < 2 ? 'Press something in the page first' : 'Put the screens on the canvas, in a row'}>
        {saving && <Loader2 size={15} className="animate-spin" aria-hidden="true" />} Save flow
      </button>
    </span>
  </form>
);
