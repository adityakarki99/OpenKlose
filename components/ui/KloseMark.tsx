import React from 'react';

/** The Klose mark: a frame around one picked piece. The same drawing as klosegrid.com. */
export const KloseMark: React.FC<{ size?: number; className?: string }> = ({ size = 28, className = '' }) => (
  <svg viewBox="4 4 24 24" width={size} height={size} className={`flex-shrink-0 ${className}`} aria-hidden="true">
    <path d="M8 13V8h5M19 8h5v5M24 19v5h-5M13 24H8v-5" stroke="currentColor" strokeWidth="2.8" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    <rect x="13.5" y="13.5" width="5" height="5" fill="currentColor" />
  </svg>
);

/** The mark and the name, at the top left of every screen that isn't a canvas. */
export const Brand: React.FC<{ size?: number }> = ({ size = 28 }) => (
  <span className="flex items-center gap-2 text-[19px] font-extrabold tracking-tight text-app-primary">
    <KloseMark size={size} /> Klose
  </span>
);
