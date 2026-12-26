import React, { useEffect, useRef } from 'react';
import { X } from 'lucide-react';

const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
export const MOD = isMac ? '⌘' : 'Ctrl';

export const SHORTCUT_GROUPS: { title: string; items: [string[], string][] }[] = [
  {
    title: 'Canvas',
    items: [
      [['C'], 'Point at something and comment'],
      [['@'], 'Name another element in a comment'],
      [['S'], 'Style an element with your tokens'],
      [['N'], 'New sketch'],
      [['P'], 'Open a real page of your app'],
      [[MOD, 'Z'], 'Undo'],
      [[MOD, '⇧', 'Z'], 'Redo'],
      [['Drag'], 'Pan (on empty canvas)'],
      [['?'], 'Show shortcuts'],
    ],
  },
  {
    title: 'View',
    items: [
      [[MOD, 'scroll'], 'Zoom at the pointer (or pinch)'],
      [[MOD, '+'], 'Zoom in'],
      [[MOD, '−'], 'Zoom out'],
      [[MOD, '0'], 'Reset to 100%'],
      [['⇧', '1'], 'Fit all sketches'],
      [['⇧', '2'], 'Fit the selected sketch'],
      [['Double-click'], 'Zoom to a sketch (on its name)'],
    ],
  },
  {
    title: 'Selected sketch',
    items: [
      [[MOD, 'D'], 'Duplicate'],
      [['←', '↑', '→', '↓'], 'Nudge (⇧ for 10× the grid)'],
      [['Delete'], 'Delete (Undo from the toast)'],
      [['Esc'], 'Close the comment, then the tool, then deselect'],
    ],
  },
];

const Key: React.FC<{ k: string }> = ({ k }) => (
  <kbd className="min-w-6 rounded border-[1.5px] border-app-border-strong px-1.5 py-0.5 text-center text-[13px] font-semibold text-app-primary">{k}</kbd>
);

export const ShortcutsDialog: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      } else if (e.key === 'Tab') {
        // Close is the only stop in here; the canvas behind is out of reach.
        e.preventDefault();
        closeRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      before?.focus();
    };
  }, []);

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-app-bg/85 p-4" onPointerDown={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-title"
        className="max-h-[85vh] w-full max-w-lg box overflow-y-auto p-5"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <h2 id="shortcuts-title" className="text-xl font-bold text-app-primary">Keyboard shortcuts</h2>
          <button ref={closeRef} type="button" onClick={onClose} className="btn-icon" aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="grid gap-5">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title}>
              <h3 className="mb-2 text-[15px] font-bold text-app-primary">{group.title}</h3>
              <ul className="grid gap-1.5">
                {group.items.map(([keys, label]) => (
                  <li key={label} className="flex items-center justify-between gap-4 text-[15px] text-app-secondary">
                    <span>{label}</span>
                    <span className="flex flex-shrink-0 items-center gap-1">
                      {keys.map((k) => <Key key={k} k={k} />)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
};
