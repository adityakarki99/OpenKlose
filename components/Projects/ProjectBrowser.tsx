import React, { useState, useEffect, useRef } from 'react';
import { Project, RepoSave } from '../../types';
import { listProjects, createProject, createExampleProject, deleteProject, saveProject, saveProjectToRepo, getRepoName, canSaveToRepo } from '../../services/projectService';
import { subscribeProjectChanges } from '../../lib/changeSource';
import { openComments } from '../../lib/feedback.js';
import { boundsOf } from '../../lib/viewport.js';
import { Plus, Trash2, Loader2, Pencil, Check, FileText, FolderDown, MoreHorizontal } from 'lucide-react';
import { Dialog } from '../ui/Dialog';
import { Menu, MenuItem } from '../ui/Menu';
import { Note } from '../ui/Note';

// One column template shared by the header and every row, so the numbers line up.
// A narrow window keeps the name and the menu; the rest is said under the name.
const COLUMNS = 'grid grid-cols-[minmax(0,1fr)_40px] items-center gap-x-4 md:grid-cols-[minmax(0,1fr)_64px_60px_88px_172px_72px_40px]';
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * The "In repo" cell: whether this file's folder in the repo matches the
 * canvas, and the one action that fixes it when it doesn't.
 */
const RepoCell = ({ repo, isSaving, onSave }: { repo?: RepoSave; isSaving: boolean; onSave: () => void }) => {
    // The hosted canvas leaves writing files into the repo to the CLI.
    if (!canSaveToRepo) return <span className="text-sm text-app-muted" title="Export to the repo with: npx klose project export">With the CLI</span>;
    if (repo?.state === 'saved' && !isSaving) {
        return (
            <span className="flex items-center gap-1.5 text-[15px] text-app-secondary" title={`Exported to ${repo.dir}`}>
                <Check size={15} /> Exported
            </span>
        );
    }
    return (
        <button
            type="button"
            onClick={onSave}
            disabled={isSaving}
            title={repo?.state === 'changed' ? `The canvas changed since it was exported to ${repo.dir}` : 'Write this file into the repo: a README plus one .tsx per sketch'}
            className="btn relative !min-h-8 !px-2.5"
        >
            {isSaving ? <Loader2 size={14} className="animate-spin" /> : <FolderDown size={14} />}
            {isSaving ? 'Exporting…' : repo?.state === 'changed' ? 'Export again' : 'Export to repo'}
        </button>
    );
};

/**
 * A tiny map of the file's canvas: where its sketches sit, built ones in green.
 * Enough to tell files apart at a glance without rendering any previews.
 */
const SketchThumb = ({ project }: { project: Project }) => {
    const W = 44;
    const H = 30;
    const nodes = project.nodes || [];
    const bounds = boundsOf(nodes);
    if (!bounds) {
        return (
            <span className="grid h-[30px] w-[44px] shrink-0 place-items-center rounded border-[1.5px] border-app-border text-app-muted" aria-hidden="true">
                <FileText size={13} />
            </span>
        );
    }
    const pad = 3;
    const scale = Math.min((W - pad * 2) / Math.max(1, bounds.width), (H - pad * 2) / Math.max(1, bounds.height));
    const ox = (W - bounds.width * scale) / 2;
    const oy = (H - bounds.height * scale) / 2;
    return (
        <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} className="shrink-0 rounded border-[1.5px] border-app-border bg-app-bg" aria-hidden="true">
            {nodes.map((n) => (
                <rect
                    key={n.id}
                    x={ox + (n.x - bounds.x) * scale}
                    y={oy + (n.y - bounds.y) * scale}
                    width={Math.max(2, n.width * scale)}
                    height={Math.max(2, n.height * scale)}
                    rx={1}
                    className={n.status === 'built' ? 'fill-app-built' : 'fill-app-frame'}
                />
            ))}
        </svg>
    );
};

interface FileRowProps {
    project: Project;
    onOpen: () => void;
    onDelete: () => void;
    onSaveToRepo: () => void;
    isSavingToRepo: boolean;
    timeAgo: string;
    isRenaming: boolean;
    renameValue: string;
    onRenameStart: () => void;
    onRenameChange: (val: string) => void;
    onRenameSubmit: () => void;
    onRenameCancel: () => void;
}

const FileRow = ({
    project,
    onOpen,
    onDelete,
    onSaveToRepo,
    isSavingToRepo,
    timeAgo,
    isRenaming,
    renameValue,
    onRenameStart,
    onRenameChange,
    onRenameSubmit,
    onRenameCancel
}: FileRowProps) => {
    const nodes = project.nodes || [];
    const built = nodes.filter(n => n.status === 'built').length;
    const comments = nodes.reduce((sum, n) => sum + openComments(n.comments).length, 0);
    const inRepo = project.repo && project.repo.state !== 'canvas';
    const inputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (isRenaming && inputRef.current) {
            inputRef.current.focus();
            inputRef.current.select();
        }
    }, [isRenaming]);

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            e.stopPropagation();
            onRenameSubmit();
        } else if (e.key === 'Escape') {
            e.preventDefault();
            e.stopPropagation();
            onRenameCancel();
        }
    };

    return (
        <li className={`${COLUMNS} group relative px-4 py-3 hover:bg-app-surface-soft`}>
            <div className="flex min-w-0 items-center gap-3">
                <SketchThumb project={project} />
                <div className="min-w-0 flex-1">
                    {isRenaming ? (
                        <input
                            ref={inputRef}
                            type="text"
                            aria-label={`New name for ${project.name}`}
                            value={renameValue}
                            onChange={(e) => onRenameChange(e.target.value)}
                            onKeyDown={handleKeyDown}
                            onBlur={() => onRenameSubmit()}
                            className="field relative max-w-xs !py-1 text-base font-semibold"
                        />
                    ) : (
                        <h2 className="truncate text-base font-semibold text-app-primary">
                            {/* The button covers the row, so anywhere on it opens the file. */}
                            <button type="button" onClick={onOpen} className="cursor-pointer after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-3 focus-visible:after:-outline-offset-3 focus-visible:after:outline-app-primary">
                                {project.name}
                            </button>
                        </h2>
                    )}
                    <p className="truncate text-sm text-app-muted">
                        <span className="md:hidden">{nodes.length} sketch{nodes.length === 1 ? '' : 'es'}{comments > 0 && `, ${plural(comments, 'comment')}`}, {timeAgo}</span>
                        <span className={`max-md:hidden ${inRepo ? 'font-mono text-[13px]' : ''}`}>{inRepo ? `${project.repo!.dir}/` : 'Not in the repo yet'}</span>
                    </p>
                </div>
            </div>

            <span className="text-right text-[15px] tabular-nums text-app-secondary max-md:hidden">{nodes.length}</span>
            <span className={`text-right text-[15px] tabular-nums max-md:hidden ${built > 0 ? 'font-semibold text-app-built' : 'text-app-muted'}`}>{built}</span>
            <span className={`text-right text-[15px] tabular-nums max-md:hidden ${comments > 0 ? 'font-semibold text-app-primary' : 'text-app-muted'}`}>{comments}</span>
            <span className="pl-6 max-md:hidden">
                <RepoCell repo={project.repo} isSaving={isSavingToRepo} onSave={onSaveToRepo} />
            </span>
            <span className="whitespace-nowrap text-right text-[15px] tabular-nums text-app-muted max-md:hidden">{timeAgo}</span>

            <Menu label={`More for ${project.name}`} button={<MoreHorizontal size={18} />}>
                <MenuItem icon={<Pencil size={16} />} onClick={onRenameStart}>Rename</MenuItem>
                {canSaveToRepo && <MenuItem icon={<FolderDown size={16} />} className="md:hidden" onClick={onSaveToRepo}>Export to repo</MenuItem>}
                <MenuItem icon={<Trash2 size={16} />} onClick={onDelete}>Delete…</MenuItem>
            </Menu>
        </li>
    );
};

interface ProjectBrowserProps {
    onOpenProject: (project: Project) => void;
}

const ProjectBrowser: React.FC<ProjectBrowserProps> = ({ onOpenProject }) => {
    const [projects, setProjects] = useState<Project[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isCreating, setIsCreating] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [repoName, setRepoName] = useState<string | null>(null);
    const [savingId, setSavingId] = useState<string | null>(null);

    // Create Modal State
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [createName, setCreateName] = useState('');

    // Delete confirmation: which file, and whether the delete is in flight.
    const [pendingDelete, setPendingDelete] = useState<Project | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);

    // Rename State
    const [renamingId, setRenamingId] = useState<string | null>(null);
    const [renameValue, setRenameValue] = useState('');

    const fetchProjects = async ({ quiet = false } = {}) => {
        try {
            if (!quiet) setIsLoading(true);
            setError(null);
            const data = await listProjects();
            setProjects(data);
        } catch (err) {
            setError("Couldn't load the files. Is Klose still running?");
            console.error(err);
        } finally {
            setIsLoading(false);
        }
    };

    useEffect(() => {
        fetchProjects();
        getRepoName().then(setRepoName).catch(() => { /* the heading still reads fine without it */ });
    }, []);

    // Files the agent creates or edits show up here without a reload.
    useEffect(() => subscribeProjectChanges(() => fetchProjects({ quiet: true })), []);

    const handleCreateSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setIsCreating(true);
            const project = await createProject(createName.trim() || 'Untitled Project');
            setShowCreateModal(false);
            setCreateName('');
            onOpenProject(project);
        } catch (err) {
            setError("Couldn't create the file");
            console.error(err);
        } finally {
            setIsCreating(false);
        }
    };

    const confirmDelete = async () => {
        if (!pendingDelete) return;
        try {
            setIsDeleting(true);
            await deleteProject(pendingDelete.id);
            setProjects(prev => prev.filter(p => p.id !== pendingDelete.id));
            setPendingDelete(null);
        } catch (err) {
            setError("Couldn't delete the file");
            console.error(err);
        } finally {
            setIsDeleting(false);
        }
    };

    const handleCreateExample = async () => {
        try {
            setIsCreating(true);
            onOpenProject(await createExampleProject());
        } catch (err) {
            setError("Couldn't create the example file");
            console.error(err);
        } finally {
            setIsCreating(false);
        }
    };

    const handleSaveToRepo = async (id: string) => {
        try {
            setSavingId(id);
            const { repo } = await saveProjectToRepo(id);
            setProjects(prev => prev.map(p => (p.id === id ? { ...p, repo } : p)));
        } catch (err) {
            setError(err instanceof Error ? `Couldn't export to the repo: ${err.message}` : "Couldn't export to the repo");
            console.error(err);
        } finally {
            setSavingId(null);
        }
    };

    const handleRenameStart = (project: Project) => {
        setRenamingId(project.id);
        setRenameValue(project.name);
    };

    const handleRenameSubmit = async () => {
        if (!renamingId) return;

        // An empty name would leave a row with nothing to press: it keeps the one it had.
        const name = renameValue.trim();
        const originalProject = projects.find(p => p.id === renamingId);
        if (!name || originalProject?.name === name) {
            setRenamingId(null);
            return;
        }

        try {
            // Optimistic update
            setProjects(prev => prev.map(p =>
                p.id === renamingId ? { ...p, name } : p
            ));

            await saveProject(renamingId, { name });
            setRenamingId(null);
        } catch (err) {
            console.error('Failed to rename file:', err);
            setError("Couldn't rename the file");
            fetchProjects(); // Revert on error
        }
    };

    const formatDate = (dateStr: string) => {
        const d = new Date(dateStr);
        const now = new Date();
        const diffMs = now.getTime() - d.getTime();
        const diffMins = Math.floor(diffMs / 60000);
        const diffHours = Math.floor(diffMs / 3600000);
        const diffDays = Math.floor(diffMs / 86400000);

        if (diffMins < 1) return 'just now';
        if (diffMins < 60) return `${diffMins}m ago`;
        if (diffHours < 24) return `${diffHours}h ago`;
        if (diffDays < 7) return `${diffDays}d ago`;
        return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    };

    return (
        <main className="h-full overflow-y-auto px-4 pb-16 pt-8 sm:px-8 md:pt-10">
            <div className="mx-auto max-w-5xl">
                <div className="mb-5 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
                    <div>
                        <h1 className="text-3xl font-extrabold tracking-tight">{repoName ? `Files in ${repoName}` : 'Files'}</h1>
                        <p className="mt-1 text-base text-app-secondary">One file is one canvas. Export one to the repo to keep it as a planning doc.</p>
                    </div>
                    {projects.length > 0 && (
                        <button type="button" className="btn-primary" onClick={() => setShowCreateModal(true)}>
                            <Plus size={16} /> New file
                        </button>
                    )}
                </div>

                {error && <Note className="mb-4" onDismiss={() => setError(null)}>{error}</Note>}

                {isLoading ? (
                    <div className="box divide-y-[1.5px] divide-app-border" role="status" aria-label="Loading files">
                        {[1, 2, 3].map(i => (
                            <div key={i} className="flex h-[66px] items-center gap-3 px-4">
                                <span className="h-[30px] w-11 animate-pulse rounded bg-app-surface-soft" />
                                <span className="h-4 w-48 animate-pulse rounded bg-app-surface-soft" />
                            </div>
                        ))}
                    </div>
                ) : projects.length === 0 ? (
                    <div className="box p-6 sm:p-8">
                        <h2 className="text-2xl font-bold">No files in this repo yet</h2>
                        <p className="mt-2 max-w-[60ch] text-base leading-relaxed text-app-secondary">
                            The quickest start is to run <code className="font-mono text-[15px] font-medium text-app-primary">/klose</code> in Claude Code and
                            describe a component. The agent creates the file, and its sketches show up here. Or look around an example first.
                        </p>
                        <div className="mt-5 flex flex-wrap gap-2.5">
                            <button type="button" className="btn-primary btn-lg" onClick={handleCreateExample} disabled={isCreating}>
                                {isCreating && <Loader2 size={16} className="animate-spin" />} Open an example
                            </button>
                            <button type="button" className="btn btn-lg" onClick={() => setShowCreateModal(true)} disabled={isCreating}>
                                <Plus size={16} /> Blank file
                            </button>
                        </div>
                    </div>
                ) : (
                    <>
                        <div className="box">
                            <div className={`${COLUMNS} border-b-[1.5px] border-app-border px-4 py-2 text-sm font-semibold text-app-muted max-md:hidden`} aria-hidden="true">
                                <span>File</span>
                                <span className="text-right">Sketches</span>
                                <span className="text-right">Built</span>
                                <span className="text-right">Comments</span>
                                <span className="pl-6">In the repo</span>
                                <span className="text-right">Edited</span>
                                <span />
                            </div>
                            <ul className="divide-y-[1.5px] divide-app-border [&>li:first-child]:rounded-t-[10px] [&>li:last-child]:rounded-b-[10px] md:[&>li:first-child]:rounded-t-none">
                                {projects.map(project => (
                                    <FileRow
                                        key={project.id}
                                        project={project}
                                        onOpen={() => onOpenProject(project)}
                                        onDelete={() => setPendingDelete(project)}
                                        onSaveToRepo={() => handleSaveToRepo(project.id)}
                                        isSavingToRepo={savingId === project.id}
                                        timeAgo={formatDate(project.updated_at)}
                                        isRenaming={renamingId === project.id}
                                        renameValue={renameValue}
                                        onRenameStart={() => handleRenameStart(project)}
                                        onRenameChange={setRenameValue}
                                        onRenameSubmit={handleRenameSubmit}
                                        onRenameCancel={() => setRenamingId(null)}
                                    />
                                ))}
                            </ul>
                        </div>
                        <p className="mt-4 max-w-[75ch] text-sm leading-relaxed text-app-secondary">
                            Your files save themselves, in <code className="font-mono">.klose/projects/</code>. Export is for a copy people can read
                            in the repo: a <code className="font-mono">README.md</code> with your notes and comments, and one{' '}
                            <code className="font-mono">.tsx</code> per sketch.
                        </p>
                    </>
                )}
            </div>

            {pendingDelete && (
                <Dialog alert title={`Delete "${pendingDelete.name}"?`} onClose={() => !isDeleting && setPendingDelete(null)}>
                    <div className="space-y-2 text-[15px] leading-snug text-app-secondary">
                        <p>
                            The canvas and its {(pendingDelete.nodes || []).length} sketch{(pendingDelete.nodes || []).length === 1 ? '' : 'es'} will be
                            removed from <code className="font-mono text-sm">.klose/projects/</code>. This can't be undone from Klose.
                        </p>
                        {pendingDelete.repo && pendingDelete.repo.state !== 'canvas' && (
                            <p>The copy exported to <code className="font-mono text-sm">{pendingDelete.repo.dir}/</code> stays in the repo.</p>
                        )}
                        {(pendingDelete.nodes || []).some((n) => n.builtFilePath) && <p>Components already built into your source tree are not touched.</p>}
                    </div>
                    <div className="mt-5 flex justify-end gap-2.5">
                        <button type="button" className="btn" onClick={() => setPendingDelete(null)} disabled={isDeleting} autoFocus>Cancel</button>
                        <button type="button" className="btn btn-ink" onClick={confirmDelete} disabled={isDeleting}>
                            {isDeleting && <Loader2 size={15} className="animate-spin" />} Delete file
                        </button>
                    </div>
                </Dialog>
            )}

            {showCreateModal && (
                <Dialog title="New file" onClose={() => setShowCreateModal(false)}>
                    <form onSubmit={handleCreateSubmit}>
                        <label className="block text-[15px] font-semibold">
                            File name
                            <input type="text" value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="Billing page" className="field mt-1.5 text-base font-normal" autoFocus />
                        </label>
                        <div className="mt-5 flex justify-end gap-2.5">
                            <button type="button" className="btn" onClick={() => setShowCreateModal(false)}>Cancel</button>
                            <button type="submit" className="btn-primary" disabled={isCreating}>
                                {isCreating && <Loader2 size={15} className="animate-spin" />} Create file
                            </button>
                        </div>
                    </form>
                </Dialog>
            )}
        </main>
    );
};

export default ProjectBrowser;
