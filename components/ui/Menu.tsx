import React, { useEffect, useRef, useState } from 'react';

interface MenuProps {
  /** What the menu holds, for the button's tooltip and screen readers. */
  label: string;
  button: React.ReactNode;
  buttonClass?: string;
  /** The menu's items, as `MenuItem`s. */
  children: React.ReactNode;
}

/** A button that opens a menu under it: arrow keys move, Escape or a click elsewhere closes. */
export const Menu: React.FC<MenuProps> = ({ label, button, buttonClass = 'btn-icon', children }) => {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = () => [...(root.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)') ?? [])];

  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    // Clicking into a preview's frame sends no event here, only takes the focus.
    const onBlur = () => setOpen(false);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [open]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (!open) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
      return;
    }
    if (e.key === 'Tab') return setOpen(false);
    const list = items();
    const at = list.indexOf(document.activeElement as HTMLElement);
    const next =
      e.key === 'ArrowDown' ? (at + 1) % list.length
      : e.key === 'ArrowUp' ? (at - 1 + list.length) % list.length
      : e.key === 'Home' ? 0
      : e.key === 'End' ? list.length - 1
      : null;
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    list[next]?.focus();
  };

  return (
    <div ref={root} className="relative flex-shrink-0" onKeyDown={onKeyDown}>
      <button ref={trigger} type="button" className={buttonClass} aria-label={label} title={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {button}
      </button>
      {open && (
        <div role="menu" aria-label={label} className="box slip-in absolute right-0 top-full z-50 mt-1.5 flex max-h-[70vh] w-64 max-w-[calc(100vw-24px)] flex-col overflow-y-auto p-1.5" onClick={() => setOpen(false)}>
          {children}
        </div>
      )}
    </div>
  );
};

export const MenuItem: React.FC<{
  icon?: React.ReactNode;
  /** Its shortcut, or a word about its state. */
  hint?: React.ReactNode;
  className?: string;
  onClick: () => void;
  children: React.ReactNode;
}> = ({ icon, hint, className = '', onClick, children }) => (
  <button type="button" role="menuitem" onClick={onClick} className={`flex min-h-9 w-full flex-shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-left text-[15px] text-app-primary hover:bg-app-surface-soft focus-visible:-outline-offset-2 ${className}`}>
    {icon}
    <span className="min-w-0 flex-1 truncate">{children}</span>
    {hint && <span className="flex-shrink-0 text-[13px] text-app-muted">{hint}</span>}
  </button>
);
