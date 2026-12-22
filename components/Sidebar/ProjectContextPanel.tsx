import React from 'react';
import { ProjectContext } from '../../types';

export interface ProjectContextPanelProps {
    projectContext: ProjectContext;
    onUpdateProjectContext: (ctx: ProjectContext) => void;
    designSystemPrompt: string;
    onSaveDesignSystem: (prompt: string) => void;
}

const field =
    'w-full resize-none rounded-lg border border-app-border bg-app-surface px-3 py-2.5 text-[13px] leading-relaxed text-app-primary placeholder:text-app-muted focus:border-blue-500 focus:outline-none';

/** What the agent should know about this project. Saved with the rest of the file as it is typed. */
export function ProjectContextPanel({
    projectContext,
    onUpdateProjectContext,
    designSystemPrompt,
    onSaveDesignSystem,
}: ProjectContextPanelProps) {
    return (
        <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4 custom-scrollbar">
            <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-app-muted">About the project</span>
                <textarea
                    autoFocus
                    value={projectContext.projectDescription || ''}
                    onChange={(e) => onUpdateProjectContext({ ...projectContext, projectDescription: e.target.value })}
                    placeholder="Describe your project here... (Target audience, brand voice, key features, design inspiration)"
                    className={`${field} h-52`}
                />
            </label>
            <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-app-muted">Design system notes</span>
                <textarea
                    value={designSystemPrompt}
                    onChange={(e) => onSaveDesignSystem(e.target.value)}
                    placeholder={`e.g.\nPrimary color: #FF5733\nFont family: Inter, sans-serif\nBorder radius: 8px\nSpacing scale: compact\nExisting components live in src/components/ui`}
                    className={`${field} h-40 font-mono text-xs`}
                />
            </label>
            <p className="text-xs leading-relaxed text-app-muted">
                Saved as you type. Your coding agent reads this when it builds a sketch, so be specific about the tokens and conventions to follow.
            </p>
        </div>
    );
}
