import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

/** Something went wrong, or needs a look. Said in ink with an icon: red only ever points at a piece. */
export const Note: React.FC<{ className?: string; onDismiss?: () => void; children: React.ReactNode }> = ({ className = '', onDismiss, children }) => (
  <div role="alert" className={`flex items-start gap-2.5 rounded-lg border-[1.5px] border-app-border-strong bg-app-surface-elevated px-3.5 py-2.5 text-[15px] leading-snug text-app-primary ${className}`}>
    <AlertTriangle size={17} className="mt-px flex-shrink-0" aria-hidden="true" />
    <div className="min-w-0 flex-1">{children}</div>
    {onDismiss && (
      <button type="button" onClick={onDismiss} aria-label="Dismiss" className="-my-0.5 grid h-7 w-7 flex-shrink-0 cursor-pointer place-items-center rounded-md hover:bg-app-surface-soft">
        <X size={16} />
      </button>
    )}
  </div>
);
