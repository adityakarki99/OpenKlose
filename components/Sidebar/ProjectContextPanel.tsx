import React from 'react';
import { ProjectContext } from '../../types';

export interface ProjectContextPanelProps {
    projectContext: ProjectContext;
    onUpdateProjectContext: (ctx: ProjectContext) => void;
    designSystemPrompt: string;
    onSaveDesignSystem: (prompt: string) => void;
}

const field = 'field resize-none text-[15px]';

/** What the agent should know about this project. Saved with the rest of the file as it is typed. */
export function ProjectContextPanel({
    projectContext,
    onUpdateProjectContext,
    designSystemPrompt,
    onSaveDesignSystem,
}: ProjectContextPanelProps) {
    return (
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
            <label className="flex flex-col gap-1.5">
                <span className="text-[15px] font-semibold text-app-primary">About the project</span>
                <textarea
                    autoFocus
                    value={projectContext.projectDescription || ''}
                    onChange={(e) => onUpdateProjectContext({ ...projectContext, projectDescription: e.target.value })}
                    placeholder="Who is it for? What should it feel like? Which sites or apps do you like the look of?"
                    className={`${field} h-52`}
                />
            </label>
            <label className="flex flex-col gap-1.5">
                <span className="text-[15px] font-semibold text-app-primary">Design system notes</span>
                <textarea
                    value={designSystemPrompt}
                    onChange={(e) => onSaveDesignSystem(e.target.value)}
                    placeholder={`e.g.\nPrimary color: #FF5733\nFont family: Inter, sans-serif\nBorder radius: 8px\nSpacing scale: compact\nExisting components live in src/components/ui`}
                    className={`${field} h-40 font-mono text-[13px]`}
                />
            </label>
            <p className="text-sm leading-snug text-app-muted">
                Saved as you type, for every sketch in this file. Your agent reads it before it draws or builds.
            </p>
        </div>
    );
}
