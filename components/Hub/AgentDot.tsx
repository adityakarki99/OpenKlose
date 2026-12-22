import React from 'react';
import { HubRepo } from '../../types';

/**
 * The agent's state in a repo, as one dot: ink and pulsing while it
 * works, grey when it's idle, a hollow ring when no agent is there. Never
 * green: that is for things that are built.
 */
export const AgentDot: React.FC<{ agent: HubRepo['agent']; size?: 'sm' | 'md' }> = ({ agent, size = 'md' }) => {
  const box = size === 'sm' ? 'h-1.5 w-1.5' : 'h-2 w-2';
  if (agent === 'working') {
    return (
      <span role="img" className={`relative flex shrink-0 ${box}`} aria-label="Agent working">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-app-primary opacity-50" />
        <span className={`relative rounded-full bg-app-primary ${box}`} />
      </span>
    );
  }
  if (agent === 'idle') return <span role="img" className={`shrink-0 rounded-full bg-app-muted ${box}`} aria-label="Agent idle" />;
  return <span role="img" className={`shrink-0 rounded-full border-[1.5px] border-app-frame ${box}`} aria-label="No agent" />;
};

export default AgentDot;
