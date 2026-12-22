import React from 'react';

/** One setting that is on or off, with what it does. The whole row is the control. */
export const Switch: React.FC<{
  checked: boolean;
  onChange: (on: boolean) => void;
  label: string;
  hint: React.ReactNode;
  disabled?: boolean;
}> = ({ checked, onChange, label, hint, disabled }) => (
  <label className={`flex items-start justify-between gap-5 py-3.5 ${disabled ? 'cursor-not-allowed' : 'cursor-pointer'}`}>
    <span className="min-w-0">
      <span className={`block text-base font-semibold ${disabled ? 'text-app-muted' : 'text-app-primary'}`}>{label}</span>
      <span className="mt-0.5 block text-sm leading-snug text-app-muted">{hint}</span>
    </span>
    <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
    <span
      aria-hidden="true"
      className={`relative mt-0.5 h-6 w-11 flex-shrink-0 rounded-full border-[1.5px] transition-colors peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-app-primary ${
        checked ? 'border-app-primary bg-app-primary' : 'border-app-border-strong bg-app-surface'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      <span className={`absolute left-[3px] top-[3px] h-[15px] w-[15px] rounded-full transition-transform ${checked ? 'translate-x-5 bg-app-surface-elevated' : 'bg-app-primary'}`} />
    </span>
  </label>
);
