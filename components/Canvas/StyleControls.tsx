import React, { useEffect, useRef, useState } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Check } from 'lucide-react';
import { classFor, type Choice, type StyleRow, type Theme } from '../../lib/styleEdit.js';
import { splitClass } from '../../server/tokens.js';
import { colorName, firstColors, scaleFor, type Look } from '../../lib/styleWords.js';

interface ControlProps {
  row: StyleRow;
  /** What it is called for a screen reader: the label, and when it applies. */
  name: string;
  choices: Choice[];
  theme: Theme;
  /** How the element looked on screen when it was clicked. */
  look?: Look;
  /** The class it had when the element was clicked. */
  was: string | null;
  onChange: (to: string | null) => void;
  /** Shows a class without choosing it; `undefined` takes that back. */
  onTry: (to: string | null | undefined) => void;
}

const LABEL = 'text-sm font-medium text-app-primary';
const VALUE = 'min-w-0 truncate text-[13px] text-app-muted';

/** The colours as dots, the likely ones first. Pointing at one shows it on the element. */
const ColorRow: React.FC<ControlProps> = ({ row, name, choices, look, was, onChange, onTry }) => {
  const [all, setAll] = useState(false);
  const [considered, setConsidered] = useState<string | null>(null);
  const current = choices.find((c) => classFor(row, c) === row.class);
  // A colour that isn't a token keeps its place, chosen or not: there is no other way back to it.
  const isToken = (cls: string | null) => choices.some((c) => classFor(row, c) === cls);
  const own = row.class && !current ? row.class : was && !isToken(was) ? was : null;
  const ownName = own && colorName(splitClass(own).utility.slice(row.property.length + 1).replace(/^\[|\]$/g, ''));
  const first = firstColors(row, choices, own ? 5 : 6);
  const seen = look && (row.property === 'bg' ? look.background : row.property === 'text' ? look.color : look.border);
  const none = row.property === 'bg' ? 'None' : row.property === 'text' ? 'Same as around it' : 'Usual';
  const value = considered ?? (current ? colorName(current.label) : own && own === row.class ? `${ownName}, not one of yours` : none);
  const consider = (to: string | null, called: string) => ({
    // Moved onto, not only under the pointer: undo can shift what lies there.
    onPointerMove: (e: React.PointerEvent) => {
      if (e.pointerType === 'touch' || considered === called) return;
      setConsidered(called);
      onTry(to);
    },
    onClick: () => {
      setConsidered(null);
      onChange(to);
    },
  });
  const dot = 'grid h-7 w-7 flex-shrink-0 place-items-center rounded-full border border-app-frame';
  const ring = 'outline-2 outline-offset-2 outline-solid outline-app-primary';
  return (
    <div className="flex flex-col gap-1.5 py-1.5">
      <div className="flex items-baseline justify-between gap-3">
        <span className={LABEL}>{row.label}</span>
        <span className={VALUE} title={row.class ?? undefined}>{value}</span>
      </div>
      {choices.length === 0 && <p className="text-[13px] leading-snug text-app-muted">Your project has no colours set up as tokens yet.</p>}
      <div
        role="group"
        aria-label={name}
        className={`flex flex-wrap ${all ? 'gap-1' : 'gap-1.5'} px-0.5 py-1`}
        onPointerLeave={() => {
          setConsidered(null);
          onTry(undefined);
        }}
      >
        {own && (
          <button type="button" aria-pressed={own === row.class} aria-label={ownName!} title={own} {...consider(own, ownName!)} className={`${dot} ${own === row.class ? ring : ''}`} style={{ backgroundColor: seen }} />
        )}
        {(row.class || row.property === 'bg') && (
          <button type="button" aria-pressed={!row.class} aria-label={none} title={none} {...consider(null, none)} className={`${dot} relative overflow-hidden bg-app-surface ${row.class ? '' : ring}`}>
            <span className="absolute h-[1.5px] w-9 -rotate-45 bg-app-frame" aria-hidden="true" />
          </button>
        )}
        {(all ? choices : first).map((choice) => {
          const to = classFor(row, choice);
          const on = to === row.class;
          const called = colorName(choice.label);
          const shared = { type: 'button' as const, 'aria-pressed': on, title: `${called} (${to})`, ...consider(to, called) };
          return all ? (
            <button key={choice.utility} {...shared} className={`flex min-h-7 items-center gap-1.5 rounded-md border px-1.5 text-[13px] text-app-primary ${on ? 'border-app-primary font-semibold' : 'border-app-border hover:border-app-border-strong'}`}>
              <span className="h-4 w-4 rounded-full border border-app-frame" style={{ backgroundColor: choice.swatch ?? undefined }} />
              {called}
              {on && <Check size={13} aria-hidden="true" />}
            </button>
          ) : (
            <button key={choice.utility} {...shared} aria-label={called} className={`${dot} ${on ? ring : ''}`} style={{ backgroundColor: choice.swatch ?? undefined }} />
          );
        })}
        {choices.length > first.length && (
          <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="min-h-7 rounded-md px-1.5 text-[13px] font-medium text-app-secondary hover:bg-app-surface-soft hover:text-app-primary">
            {all ? 'Fewer' : `All ${choices.length}`}
          </button>
        )}
      </div>
    </div>
  );
};

/** From less to more. The element follows the handle, and the code changes once it is let go. */
const SizeRow: React.FC<ControlProps> = ({ row, name, choices, theme, look, was, onChange, onTry }) => {
  const { stops, at } = scaleFor(row, choices, theme, row.class === was ? look?.size : undefined);
  const [moved, setMoved] = useState<number | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const commit = useRef<() => void>(() => {});
  useEffect(() => setMoved(null), [row.class]);
  const shown = stops[moved ?? at] ?? stops[0];
  // The browser's own `change`: once per drag, and once per arrow key. React's fires all the way along.
  commit.current = () => {
    const to = stops[Number(input.current!.value)].to;
    if (to === row.class) {
      setMoved(null);
      onTry(undefined);
    } else onChange(to);
  };
  useEffect(() => {
    const el = input.current;
    const listen = () => commit.current();
    el?.addEventListener('change', listen);
    return () => el?.removeEventListener('change', listen);
  }, []);
  const last = Math.max(1, stops.length - 1);
  const before = stops.findIndex((s) => s.to === was || (was === null && row.kind !== 'text' && s.size === 0));
  return (
    <label className="grid min-h-9 grid-cols-[7.75rem_1fr_3.75rem] items-center gap-2">
      <span className={LABEL}>{row.label}</span>
      <span className="relative flex items-center">
        {before >= 0 && before !== (moved ?? at) && (
          <span className="absolute bottom-0 h-1 w-1 -translate-x-1/2 rounded-full bg-app-muted" style={{ left: `calc(9px + (100% - 18px) * ${before / last})` }} aria-hidden="true" data-testid="slider-was" />
        )}
        <input
          ref={input}
          type="range"
          className="slider"
          min={0}
          max={stops.length - 1}
          step={1}
          value={moved ?? at}
          aria-label={name}
          aria-valuetext={shown.name}
          title={shown.to ?? undefined}
          style={{ '--at': (moved ?? at) / last } as React.CSSProperties}
          onChange={(e) => {
            const next = Number(e.target.value);
            setMoved(next);
            onTry(stops[next].to);
          }}
        />
      </span>
      <span className={`${VALUE} text-right tabular-nums`}>{shown.name}</span>
    </label>
  );
};

const WEIGHTS: Record<string, { name: string; size: string }> = {
  normal: { name: 'Regular', size: '400' },
  medium: { name: 'Medium', size: '500' },
  semibold: { name: 'Semibold', size: '600' },
  bold: { name: 'Bold', size: '700' },
};
const ALIGNS: Record<string, { name: string; icon: React.ReactNode }> = {
  left: { name: 'Left', icon: <AlignLeft size={16} /> },
  center: { name: 'Middle', icon: <AlignCenter size={16} /> },
  right: { name: 'Right', icon: <AlignRight size={16} /> },
};

/** A few choices side by side, each drawn as what it does. */
const PickRow: React.FC<ControlProps> = ({ row, name, choices, look, was, onChange, onTry }) => {
  const isOn = (choice: Choice) => {
    if (row.class) return classFor(row, choice) === row.class;
    if (row.kind === 'weight') return WEIGHTS[choice.label]?.size === (was ? undefined : look?.weight);
    return row.kind === 'align' && choice.label === look?.align.replace('start', 'left').replace('end', 'right');
  };
  return (
    <div className="grid min-h-9 grid-cols-[7.75rem_1fr] items-center gap-2">
      <span className={LABEL}>{row.label}</span>
      <div role="group" aria-label={name} className="flex flex-wrap gap-0.5" onPointerLeave={() => onTry(undefined)}>
        {choices.map((choice) => {
          const to = classFor(row, choice);
          const on = isOn(choice);
          const called = WEIGHTS[choice.label]?.name ?? ALIGNS[choice.label]?.name ?? colorName(choice.label);
          return (
            <button
              key={choice.utility}
              type="button"
              aria-pressed={on}
              aria-label={called}
              title={`${called} (${to})`}
              onPointerMove={(e) => { if (e.pointerType !== 'touch') onTry(to); }}
              onClick={() => (on ? onTry(undefined) : onChange(to))}
              className={`grid h-8 min-w-9 flex-1 place-items-center rounded-md px-1.5 text-[15px] ${on ? 'bg-app-primary text-app-surface-elevated' : 'text-app-primary hover:bg-app-surface-soft'}`}
              style={row.kind === 'weight' ? { fontWeight: Number(WEIGHTS[choice.label].size) } : undefined}
            >
              {row.kind === 'weight' ? 'Aa' : ALIGNS[choice.label]?.icon ?? <span className="text-[13px]">{called}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
};

export const StyleControl: React.FC<ControlProps> = (props) =>
  props.row.kind === 'color' ? <ColorRow {...props} /> : ['weight', 'align', 'font'].includes(props.row.kind) ? <PickRow {...props} /> : <SizeRow {...props} />;
