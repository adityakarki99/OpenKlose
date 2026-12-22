import React, { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Brand } from '../components/ui/KloseMark';
import { openShare } from '../lib/shareSession';
import { getSession } from '../lib/folderSession';

/**
 * A share link's landing: `#/s/<id>/<key>`. Opens the share (fetch, decrypt,
 * start syncing) and goes to the project's canvas. There is nothing to click:
 * the link is the whole setup.
 */
const SharePage: React.FC = () => {
  const { id = '', key = '' } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const open = async () => {
      try {
        const current = getSession();
        const session = current?.kind === 'share' && current.share?.id === id && current.share.key === key ? current : await openShare(id, key);
        if (!cancelled) navigate(`/canvas/${session.share!.projectId}`, { replace: true });
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Could not open the share.');
      }
    };
    void open();
    return () => {
      cancelled = true;
    };
  }, [id, key, navigate]);

  return (
    <main className="h-screen overflow-y-auto px-5 py-10 text-app-primary">
      <div className="mx-auto w-full max-w-xl pt-[8vh]">
        <Brand />
        <div className="box mt-5 p-6 sm:p-7">
          {error ? (
            <>
              <h1 className="text-3xl font-extrabold tracking-tight">This link didn't open</h1>
              <p className="mt-2 text-base font-medium leading-snug" role="alert">{error}</p>
              <dl className="mt-6 space-y-4 border-t-[1.5px] border-app-border pt-5 text-base leading-snug">
                <div>
                  <dt className="font-bold">Check the link</dt>
                  <dd className="mt-0.5 text-app-secondary">
                    A share link ends in two long codes after <code className="font-mono text-[15px]">#/s/</code>. Paste the whole thing.
                  </dd>
                </div>
                <div>
                  <dt className="font-bold">Ask the agent again</dt>
                  <dd className="mt-0.5 text-app-secondary">
                    Shares expire a month after the last change. <code className="font-mono text-[15px]">npx klose share &lt;projectId&gt;</code> makes a fresh one.
                  </dd>
                </div>
              </dl>
            </>
          ) : (
            <>
              <h1 className="text-3xl font-extrabold tracking-tight">Opening the shared canvas…</h1>
              <p className="mt-2 text-base leading-snug text-app-secondary">Decrypting it in this tab. The key is in the link and never left it.</p>
            </>
          )}
        </div>
      </div>
    </main>
  );
};

export default SharePage;
