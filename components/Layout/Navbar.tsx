import React from 'react';
import { onlineLabels } from '../Canvas/OnlineStatus';
import { FILE_BAR_HEIGHT } from '../Canvas/FileBar';
import { useNavigate, useLocation } from 'react-router-dom';
import { FolderOpen, Settings, Blocks, FolderSync, Link2 } from 'lucide-react';
import { RepoSwitcher } from '../Hub/RepoSwitcher';
import { Brand } from '../ui/KloseMark';
import { ThemeButton } from '../ui/ThemeButton';
import { STATIC } from '../../lib/mode';
import { closeSession, useFolderSession } from '../../lib/folderSession';
import { useShareStatus } from '../../lib/shareSession';

/** On the hosted canvas: which folder is open, and the way to another one. On a share: the link's repo, and how the sync is doing. */
const FolderChip: React.FC = () => {
  const session = useFolderSession();
  const navigate = useNavigate();
  const status = useShareStatus();
  if (!session) return null;
  return (
    <div className="flex min-w-0 items-center gap-2">
      <span className="max-w-[220px] truncate text-[15px] font-semibold text-app-primary" title={session.name}>
        {session.name}
      </span>
      {session.kind === 'share' ? (
        <span className="flex items-center gap-1.5 whitespace-nowrap text-sm text-app-secondary" title="This canvas is a link your agent shared. What you do here reaches the agent; what it sketches shows up here." data-testid="share-status">
          <Link2 size={14} />
          {onlineLabels[status]}
        </span>
      ) : (
        <button
          type="button"
          onClick={() => {
            closeSession();
            navigate('/');
          }}
          className="btn-quiet"
          title="Open a different repo folder"
        >
          <FolderSync size={15} />
          <span className="max-sm:sr-only">Switch</span>
        </button>
      )}
    </div>
  );
};

/** The bar above every page that isn't a canvas: the same height and place as the canvas's own. */
const Navbar: React.FC = () => {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const pages = [
    { label: 'Files', path: '/projects', icon: FolderOpen },
    // The component index is scanned by the server; the hosted canvas has none.
    ...(STATIC ? [] : [{ label: 'Components', path: '/components', icon: Blocks }]),
  ];

  return (
    <header className="relative z-20 flex w-full flex-shrink-0 items-stretch gap-3 border-b-[1.5px] border-app-border-strong bg-app-surface-elevated pl-2.5 pr-2.5" style={{ height: FILE_BAR_HEIGHT }}>
      <button type="button" onClick={() => navigate('/projects')} aria-label="Klose, all files" className="cursor-pointer self-center rounded-lg px-1">
        <Brand />
      </button>
      <div className="flex min-w-0 items-center">{STATIC ? <FolderChip /> : <RepoSwitcher />}</div>
      <nav aria-label="Main" className="flex items-stretch sm:ml-2">
        {pages.map(({ label, path, icon: Icon }) => {
          const here = pathname === path;
          return (
            <button
              key={path}
              type="button"
              onClick={() => navigate(path)}
              aria-current={here ? 'page' : undefined}
              aria-label={label}
              className={`relative flex cursor-pointer items-center gap-2 px-3 text-[15px] focus-visible:-outline-offset-4 ${here ? 'font-bold text-app-primary' : 'text-app-secondary hover:text-app-primary'}`}
            >
              <Icon size={16} />
              <span className="max-sm:hidden">{label}</span>
              {here && <span className="absolute inset-x-2 bottom-0 h-[3px] bg-app-action" aria-hidden="true" />}
            </button>
          );
        })}
      </nav>
      <div className="flex-1" />
      <div className="flex items-center gap-0.5">
        <ThemeButton />
        {/* Klose has no accounts, so this is Settings rather than a user menu. */}
        <button type="button" onClick={() => navigate('/settings')} aria-current={pathname === '/settings' ? 'page' : undefined} className={`btn-icon ${pathname === '/settings' ? '!bg-app-surface-soft !text-app-primary' : ''}`} aria-label="Settings" title="Settings">
          <Settings size={17} />
        </button>
      </div>
    </header>
  );
};

export default Navbar;
