import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { hides, placeSlip, slipLine } from '../../lib/slip.js';

export type Rect = { x: number; y: number; width: number; height: number };

export interface SlipView {
  /** The part of the view nothing floats over, in screen pixels from this sketch's top left. */
  free: () => Rect;
  /** Changes when that part does for another reason than panning: the window or the comment list. */
  key: string;
  /** What the box should not hide if it can help it, in canvas units from the frame's top left: the elements a comment names, in any sketch. */
  avoid: Rect[];
}

interface SlipProps {
  /** Its name as a dialog. Left out when what it holds is one already. */
  label?: string;
  /** What it is about, in canvas units from the frame's top left. Null for the whole sketch. */
  anchor: Rect | null;
  /** With no anchor: the comment's pin on the sketch's edge, in screen pixels, for the line to start from. */
  pin?: Rect;
  frame: { width: number; height: number };
  zoom: number;
  view: SlipView;
  /** It keeps its place while this stays the same, however the element under it changes. */
  placeKey: string;
  /** The element is known but not yet where it is: hold on a moment before showing. */
  waiting?: boolean;
  width?: number;
  children: React.ReactNode;
}

/**
 * The box that opens beside what was clicked, joined to it by a red line. It
 * lives in the sketch, so it pans with it, but is drawn at a constant size and
 * placed where the view has room (lib/slip.js).
 */
export const Slip: React.FC<SlipProps> = ({ label, anchor, pin, frame, zoom, view, placeKey, waiting = false, width = 288, children }) => {
  const ref = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<ReturnType<typeof placeSlip> | null>(null);
  const [size, setSize] = useState({ width, height: 0 });
  const [maxHeight, setMaxHeight] = useState<number>();
  const scaled = (r: Rect): Rect => ({ x: r.x * zoom, y: r.y * zoom, width: r.width * zoom, height: r.height * zoom });
  const whole = { x: 0, y: 0, width: Math.max(frame.width * zoom, pin ? pin.x + pin.width : 0), height: frame.height * zoom };
  const target = anchor ? scaled(anchor) : whole;

  const viewRef = useRef(view);
  viewRef.current = view;
  const placeRef = useRef<() => void>(() => {});
  placeRef.current = () => {
    const el = ref.current;
    if (!el) return;
    const free = viewRef.current.free();
    const now = { width: el.offsetWidth, height: el.offsetHeight };
    setMaxHeight(Math.max(200, free.height));
    setSize(now);
    setAt(placeSlip({ anchor: target, frame: { width: frame.width * zoom, height: frame.height * zoom }, free, size: now, avoid: viewRef.current.avoid.map(scaled) }));
  };
  const place = useCallback(() => placeRef.current(), []);

  // A frame later, once the canvas has applied the scroll that goes with a new zoom.
  useLayoutEffect(() => {
    if (waiting) {
      const timer = window.setTimeout(place, 250);
      return () => window.clearTimeout(timer);
    }
    const id = requestAnimationFrame(place);
    return () => cancelAnimationFrame(id);
  }, [place, placeKey, waiting, zoom, frame.width, frame.height, view.key]);

  // Something named since then: it moves only if it is in the way.
  const avoidKey = view.avoid.map((r) => [r.x, r.y, r.width, r.height].map(Math.round).join()).join(' ');
  useEffect(() => {
    const el = ref.current;
    if (!el || !at || !hides({ x: at.x, y: at.y, width: el.offsetWidth, height: el.offsetHeight }, view.avoid.map(scaled))) return;
    place();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [avoidKey]);

  // Growing (a longer comment, an opened row) only ever moves it up, back into view.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      const next = { width: el.offsetWidth, height: el.offsetHeight };
      setSize(next);
      setAt((prev) => {
        if (!prev) return prev;
        const free = viewRef.current.free();
        const y = Math.max(free.y, Math.min(prev.y, free.y + free.height - next.height));
        return y < prev.y ? { ...prev, y } : prev;
      });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // About the whole sketch, the line runs from its edge, level with the pin or the sketch's name.
  const beside = at?.side === 'right' || at?.side === 'left';
  const from = anchor || !beside ? target : { ...whole, y: pin?.y ?? 0, height: pin?.height ?? 40 * zoom };
  const line = at ? slipLine({ anchor: from, at, size }) : null;
  return (
    <div
      className="absolute left-0 top-0 z-50"
      style={{ transform: `scale(${1 / zoom})`, transformOrigin: '0 0' }}
      // React sends events up through the sketch: keep them out of its drag and select.
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {line && (
        <svg className="pointer-events-none absolute left-0 top-0 h-px w-px overflow-visible" aria-hidden="true" data-testid="slip-line">
          <polyline points={line.map((p) => p.join(',')).join(' ')} fill="none" stroke="rgb(var(--app-point-line))" strokeWidth={2.5} strokeLinejoin="round" />
        </svg>
      )}
      <div
        ref={ref}
        {...(label ? { role: 'dialog', 'aria-label': label } : {})}
        className={`box absolute flex cursor-default flex-col ${at ? 'slip-in' : 'opacity-0'}`}
        style={{ width, maxWidth: 'calc(100vw - 24px)', maxHeight, left: at?.x ?? 0, top: at?.y ?? 0 }}
      >
        {children}
      </div>
    </div>
  );
};
