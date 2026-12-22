import React from 'react';
import { Check, MessageSquareWarning } from 'lucide-react';
import { ComponentNode } from '../../types';

/** "2 · error": where a flow frame sits (step) and which state of that step it shows. */
export const FlowChip: React.FC<{ node: ComponentNode }> = ({ node }) => {
  if (!node.step) return null;
  const state = node.state || 'default';
  return (
    <span
      className="flex-shrink-0 truncate rounded bg-app-surface-soft px-1.5 py-0.5 text-xs font-semibold text-app-primary"
      style={{ maxWidth: 140 }}
      title={`Step ${node.step} of the flow, ${state} state`}
    >
      {node.step} · {state}
    </span>
  );
};

interface FlowApprovalProps {
  node: ComponentNode;
  onUpdate: (id: string, updates: Partial<ComponentNode>) => void;
}

/**
 * The user's verdict on a flow frame: approve it, or ask for changes. Pressing
 * the active one again clears it. The agent reads it with `klose flow status`
 * and builds only approved frames; editing the frame's code clears it.
 */
export const FlowApproval: React.FC<FlowApprovalProps> = ({ node, onUpdate }) => {
  if (!node.step) return null;
  const current = node.approval?.status ?? null;
  const set = (status: 'approved' | 'changes') =>
    onUpdate(node.id, { approval: current === status ? undefined : { status, at: Date.now() } });
  const base = 'flex items-center gap-1 px-2 min-h-6';
  return (
    <div role="group" aria-label="Approve this frame or ask for changes" className="flex flex-shrink-0 overflow-hidden rounded-md border-[1.5px] border-app-border-strong text-xs font-semibold">
      <button
        type="button"
        aria-pressed={current === 'approved'}
        title={current === 'approved' ? 'Approved. Click to take the approval back.' : 'Approve this frame: the agent may build it'}
        onClick={(e) => {
          e.stopPropagation();
          set('approved');
        }}
        className={`${base} ${current === 'approved' ? 'bg-app-surface-soft text-app-built' : 'text-app-secondary hover:bg-app-surface-soft hover:text-app-primary'}`}
      >
        <Check size={11} aria-hidden="true" />
        {current === 'approved' ? 'Approved' : 'Approve'}
      </button>
      <button
        type="button"
        aria-pressed={current === 'changes'}
        title={current === 'changes' ? 'Changes requested. Click to clear.' : 'Ask for changes: the agent will not build this frame'}
        onClick={(e) => {
          e.stopPropagation();
          set('changes');
        }}
        className={`${base} border-l-[1.5px] border-app-border-strong ${current === 'changes' ? 'bg-app-primary text-app-surface-elevated' : 'text-app-secondary hover:bg-app-surface-soft hover:text-app-primary'}`}
      >
        <MessageSquareWarning size={11} aria-hidden="true" />
        Changes
      </button>
    </div>
  );
};
