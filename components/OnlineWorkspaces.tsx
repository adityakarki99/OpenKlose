import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { githubContext, parseRepository, projectFromContext } from '../server/githubContext.js';
import { encryptBundle, makeBundle, newShareKey, parseShareUrl, shareApi, shareClient, shareUrl } from '../server/shareCore.js';
import { Note } from './ui/Note';
import { forgetWorkspace, recentWorkspaces, rememberWorkspace, publicContextCache } from '../lib/workspaceCache';

/** No GitHub credentials in the browser: public import here, private import via the agent CLI. */
export default function OnlineWorkspaces() {
  const navigate = useNavigate();
  const [repo, setRepo] = useState('');
  const [branch, setBranch] = useState('');
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [recent, setRecent] = useState(recentWorkspaces);
  const button = 'btn btn-lg';
  const input = 'field mt-1.5 min-h-11 text-base font-normal';
  const label = 'block text-[15px] font-semibold';
  const openGithub = async (event: React.FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const repository = parseRepository(repo);
      const context = await githubContext(repository, { branch: branch.trim() || undefined, cache: publicContextCache });
      const existing = recentWorkspaces().find((r) => {
        try {
          const source = JSON.parse(r.source || '{}');
          return source.repository?.toLowerCase() === repository.toLowerCase() && source.branch === context.branch;
        } catch {
          return false;
        }
      });
      if (existing) {
        navigate(`/s/${existing.id}/${existing.key}`);
        return;
      }
      const project = projectFromContext(context);
      const key = newShareKey();
      const client = shareClient(shareApi(location.origin));
      const { id } = await client.create(
        await encryptBundle(key, makeBundle(project, { themeCss: context.theme.css, repoName: context.repo })),
      );
      try {
        rememberWorkspace({
          id,
          key,
          host: location.origin,
          name: project.name,
          openedAt: Date.now(),
          source: JSON.stringify(project.source),
        });
      } catch {
        /* The link still opens when device storage is unavailable. */
      }
      navigate(`/s/${id}/${key}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open project.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="online-title" className="space-y-6 p-6 sm:p-8">
      <h2 id="online-title" className="text-2xl font-bold tracking-tight">
        Open online
      </h2>
      <form onSubmit={openGithub} className="space-y-4">
        <label className={label}>
          GitHub repository
          <input
            className={input}
            value={repo}
            onChange={(e) => setRepo(e.target.value)}
            placeholder="owner/repository"
            required
            disabled={busy}
          />
        </label>
        <label className={label}>
          Branch (optional)
          <input
            className={input}
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="Default branch"
            disabled={busy}
          />
        </label>
        <p className="max-w-[65ch] text-sm leading-relaxed text-app-secondary">
          Imports a public repo’s design notes, tokens and source inventory into an encrypted online board. Anyone with its link can edit.
          No code is committed to GitHub.
        </p>
        <button className={button} disabled={busy} type="submit">
          {busy ? 'Opening project…' : 'Open GitHub repo'}
        </button>
        <details className="text-[15px] text-app-secondary">
          <summary className="cursor-pointer rounded py-1 font-semibold text-app-primary">Private repo or coding agent?</summary>
          <p className="py-2">Run in your terminal with GH_TOKEN or GITHUB_TOKEN set for a private repo. Paste the resulting link below.</p>
          <pre className="overflow-x-auto rounded-lg bg-app-surface-soft px-3.5 py-3 font-mono text-sm text-app-primary">npx klose open --repo owner/repo --online</pre>
        </details>
      </form>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = parseShareUrl(link.trim());
          if (!parsed) {
            setError('Paste a complete Klose shared-board link.');
            return;
          }
          if (parsed.host !== location.origin) {
            setError('Open this link on the site that issued it.');
            return;
          }
          navigate(`/s/${parsed.id}/${parsed.key}`);
        }}
        className="space-y-3"
      >
        <label className={label}>
          Shared board link
          <input
            className={input}
            type="url"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="https://…/canvas/#/s/…"
            required
          />
        </label>
        <button className={button} type="submit">
          Open shared board
        </button>
      </form>
      {error && <Note>{error}</Note>}
      {recent.length > 0 && (
        <div>
          <h3 className="text-lg font-bold">Recent online projects</h3>
          <p className="mt-0.5 text-sm text-app-muted">Remembered on this browser. Links expire after 30 days without changes.</p>
          <ul className="mt-2 divide-y-[1.5px] divide-app-border">
            {recent.map((r) => (
              <li key={r.id} className="flex items-center justify-between gap-3 py-1.5">
                <a className="flex min-h-11 items-center rounded text-base font-semibold underline underline-offset-2" href={shareUrl(r.host, r.id, r.key)}>
                  {r.name}
                </a>
                <button
                  type="button"
                  className="btn-quiet"
                  onClick={() => {
                    forgetWorkspace(r.id);
                    setRecent(recentWorkspaces());
                  }}
                  aria-label={`Forget ${r.name}`}
                >
                  Forget
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
