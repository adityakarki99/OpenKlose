import React, { useEffect } from 'react';
import { AlertTriangle, X } from 'lucide-react';

export interface ToastMessage {
  id: number;
  message: string;
  /** An error stays until it is dealt with or dismissed. */
  tone?: 'default' | 'agent' | 'error';
  action?: { label: string; onClick: () => void };
}

interface ToastProps {
  toast: ToastMessage | null;
  onDismiss: () => void;
  /** How long it stays before going away on its own. */
  duration?: number;
}

/**
 * One transient message at the bottom of the canvas, with an optional action
 * such as Undo. A new toast replaces the current one.
 */
export const Toast: React.FC<ToastProps> = ({ toast, onDismiss, duration = 6000 }) => {
  useEffect(() => {
    if (!toast || toast.tone === 'error') return;
    const timer = window.setTimeout(onDismiss, duration);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss, duration]);

  if (!toast) return null;
  return (
    <div
      role="status"
      aria-live="polite"
      className="slip-in pointer-events-auto flex max-w-[min(560px,calc(100vw-32px))] items-center gap-3 rounded-xl bg-app-primary py-1.5 pl-4 pr-1.5 text-[15px] text-app-surface-elevated"
    >
      {toast.tone === 'error' && <AlertTriangle size={17} className="flex-shrink-0" aria-hidden="true" />}
      <span className="min-w-0 flex-1">{toast.message}</span>
      {toast.action && (
        <button
          type="button"
          onClick={() => {
            toast.action!.onClick();
            onDismiss();
          }}
          className="min-h-8 flex-shrink-0 cursor-pointer rounded-lg px-2.5 font-bold underline underline-offset-4 hover:bg-app-surface-elevated/15 focus-visible:-outline-offset-2 focus-visible:outline-app-surface-elevated"
        >
          {toast.action.label}
        </button>
      )}
      <button type="button" onClick={onDismiss} className="grid h-8 w-8 flex-shrink-0 cursor-pointer place-items-center rounded-lg hover:bg-app-surface-elevated/15 focus-visible:-outline-offset-2 focus-visible:outline-app-surface-elevated" aria-label="Dismiss">
        <X size={16} />
      </button>
    </div>
  );
};
