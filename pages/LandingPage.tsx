import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check, Copy, Download, Loader2 } from 'lucide-react';
import { createProject, listProjects } from '../services/projectService';
import { SuggestedPrompts } from '../components/Hub/SuggestedPrompts';
import { Brand } from '../components/ui/KloseMark';
import { ThemeButton } from '../components/ui/ThemeButton';

const REPO_URL = 'https://github.com/adityakarki99/OpenKlose';
const INSTALL = 'npm install -D github:adityakarki99/OpenKlose && npx klose init';
// releases/latest/download/… always points at the newest published desktop release.
const DOWNLOAD_BASE = `${REPO_URL}/releases/latest/download/`;
const DOWNLOADS = [
  { label: 'Mac (Apple Silicon)', file: 'Klose-mac-apple-silicon.dmg' },
  { label: 'Mac (Intel)', file: 'Klose-mac-intel.dmg' },
  { label: 'Windows', file: 'Klose-windows-setup.exe' },
];

/** The canvas doing its one job, drawn with the canvas's own parts: a sketch, the piece pointed at, and the comment beside it. */
const CanvasPicture: React.FC = () => (
  <div className="w-full max-w-[500px] justify-self-center" role="img" aria-label="A pricing card on the canvas. Its Subscribe button is marked in red, joined by a line to a comment that says: make this the full width.">
    <div aria-hidden="true">
      <div className="box w-[360px] max-w-[88%]">
        <p className="border-b-[1.5px] border-app-border px-4 py-2.5 text-base font-bold">Pricing card</p>
        <div className="px-7 pb-8 pt-6">
          <p className="text-xl font-bold">Pro</p>
          <p className="mt-0.5 text-4xl font-extrabold tabular-nums">$29 <span className="text-base font-medium text-app-muted">a month</span></p>
          <p className="mt-2 text-base leading-snug text-app-secondary">Every seat, every project, one bill.</p>
          <div className="relative mt-10 flex w-fit">
            <span className="point-tag absolute bottom-full left-[-4px] mb-[3px]">button</span>
            <span className="rounded-md bg-app-primary px-5 py-2.5 text-base font-semibold text-app-surface-elevated outline-3 outline-offset-1 outline-app-point-line">Subscribe</span>
            {/* From the button's edge, over the card's padding, to the comment below. */}
            <span className="line-draw absolute right-5 top-[calc(100%+4px)] z-10 h-[52px] w-[2.5px] bg-app-point-line" />
          </div>
        </div>
      </div>
      <div className="box ml-auto mt-6 w-[calc(100%-72px)] max-w-[400px] p-3.5">
        <span className="point-tag">&lt;button&gt; "Subscribe"</span>
        <p className="mt-2 text-base leading-snug">Make this the full width.</p>
        <span className="btn-primary mt-3 w-full !cursor-default">Add comment</span>
      </div>
    </div>
  </div>
);

const STEPS = [
  { title: 'Sketch', body: 'Run /klose and talk it through. The agent reads your repo before it suggests anything, and draws a real, rendered mockup in your design system.' },
  { title: 'Point', body: 'Click the element that is wrong and say what should change. The agent gets its tag, text, classes and DOM path.' },
  { title: 'Hand over', body: 'Copy the comments to the agent in one click. It changes the sketch and marks each one resolved, with what it did.' },
  { title: 'Build', body: 'On your go-ahead, the agent writes the real component into your source tree. The sketch stays linked to that file.' },
];

const COMPARISON: { label: string; chat: string; klose: string }[] = [
  { label: 'Styling', chat: 'Generic defaults the model invents', klose: 'Your Tailwind config, tokens, and conventions' },
  { label: 'Knows your components', chat: 'No', klose: 'Yes, a searchable index the agent checks first' },
  { label: 'Feedback', chat: 'Describe it in prose', klose: 'Click the element; the agent gets its exact DOM path' },
  { label: 'Layout', chat: 'One thing at a time', klose: 'Variants, flows and edge states side by side' },
  { label: 'After the build', chat: 'Dead end; you copy and paste out', klose: 'The sketch stays linked to its file and keeps iterating' },
  { label: 'Where it runs', chat: 'Hosted', klose: 'Your machine; plain JSON in .klose/, to commit or ignore' },
];

const LandingPage: React.FC = () => {
  const navigate = useNavigate();
  const [creating, setCreating] = useState(false);
  const [projectCount, setProjectCount] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    listProjects()
      .then((p) => setProjectCount(p.length))
      .catch(() => setProjectCount(null));
  }, []);

  const handleNewProject = async () => {
    setCreating(true);
    try {
      const project = await createProject('Untitled file');
      navigate(`/canvas/${project.id}`);
    } catch (err) {
      console.error('Failed to create project:', err);
      setCreating(false);
      navigate('/projects');
    }
  };

  const copyInstall = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="h-screen overflow-y-auto overflow-x-hidden text-app-primary">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4 sm:px-8">
        <Brand size={32} />
        <nav aria-label="Main" className="flex items-center gap-1">
          <a href={`${REPO_URL}#readme`} target="_blank" rel="noreferrer" className="btn-quiet !text-[15px] max-sm:hidden">Docs</a>
          <a href={REPO_URL} target="_blank" rel="noreferrer" className="btn-quiet !text-[15px] max-sm:hidden">GitHub</a>
          <ThemeButton />
          <button type="button" onClick={() => navigate('/projects')} className="btn ml-1">Open files</button>
        </nav>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-x-14 gap-y-12 px-5 pb-20 pt-8 sm:px-8 md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] md:pt-14">
          <div>
            <h1 className="text-balance text-[clamp(2.75rem,6vw,5.25rem)] font-black leading-[0.96] tracking-[-0.035em]">Point at the piece that's wrong.</h1>
            <p className="mt-6 max-w-[52ch] text-lg leading-relaxed text-app-secondary">
              Klose is a canvas for your coding agent. It sketches UI in your project's real design system, you point at the exact element
              that should change, and the agent builds it into your repo.
            </p>
            <div className="mt-7 flex flex-wrap items-center gap-2.5">
              <button type="button" onClick={handleNewProject} disabled={creating} className="btn-primary btn-lg">
                {creating && <Loader2 size={17} className="animate-spin" />} New file
              </button>
              <button type="button" onClick={() => navigate('/projects')} className="btn btn-lg">
                {projectCount ? `Open your ${projectCount} file${projectCount === 1 ? '' : 's'}` : 'Browse files'}
              </button>
            </div>
            <p className="mt-5 text-base text-app-secondary">Runs on your machine. No login, no cloud, no API keys.</p>
          </div>
          <CanvasPicture />
        </section>

        <section className="border-y-[1.5px] border-app-border-strong bg-app-surface">
          <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8 md:py-20">
            <h2 className="max-w-[20ch] text-balance text-4xl font-extrabold leading-[1.04] tracking-[-0.02em] md:text-5xl">From an idea to a file in your repo</h2>
            <ol className="mt-10 grid gap-x-12 gap-y-9 sm:grid-cols-2">
              {STEPS.map((step, i) => (
                <li key={step.title} className="flex gap-5">
                  <span className="w-12 flex-shrink-0 text-7xl font-black leading-[0.8] tracking-tighter tabular-nums" aria-hidden="true">{i + 1}</span>
                  <div>
                    <h3 className="text-2xl font-extrabold leading-tight">{step.title}</h3>
                    <p className="mt-1.5 max-w-[46ch] text-base leading-relaxed text-app-secondary">{step.body}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-5 py-16 sm:px-8 md:py-20">
          <h2 className="text-balance text-4xl font-extrabold leading-[1.04] tracking-[-0.02em] md:text-5xl">What a chat window can't show you</h2>
          <p className="mt-4 max-w-[62ch] text-lg leading-relaxed text-app-secondary">
            Klose has no model of its own; your agent is the intelligence. A chat shows you a beautiful component. Klose shows you your component,
            next to the others you are considering, reusing what you already built.
          </p>
          <div className="box mt-8 overflow-hidden">
            <table className="w-full text-left text-base leading-snug max-md:block">
              <thead className="max-md:sr-only">
                <tr className="border-b-[1.5px] border-app-border-strong">
                  <td className="w-1/4 px-5 py-3.5" />
                  <th scope="col" className="px-5 py-3.5 font-semibold text-app-muted">In a chat</th>
                  <th scope="col" className="px-5 py-3.5 text-xl font-extrabold">In Klose</th>
                </tr>
              </thead>
              <tbody className="divide-y-[1.5px] divide-app-border max-md:block">
                {COMPARISON.map((row) => (
                  <tr key={row.label} className="max-md:block max-md:px-5 max-md:py-4">
                    <th scope="row" className="font-bold max-md:block md:px-5 md:py-3.5">{row.label}</th>
                    <td className="text-app-muted max-md:mt-1 max-md:block md:px-5 md:py-3.5"><span className="md:hidden">In a chat: </span>{row.chat}</td>
                    <td className="max-md:mt-1 max-md:block md:px-5 md:py-3.5"><span className="font-bold md:hidden">In Klose: </span>{row.klose}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* The closing page is the action colour, so everything on it is ink in both themes. */}
        <section className="border-t-[1.5px] border-app-on-action bg-app-action text-app-on-action">
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-x-14 gap-y-10 px-5 py-16 sm:px-8 md:grid-cols-2 md:py-20">
            <div>
              <h2 className="text-balance text-4xl font-extrabold leading-[1.04] tracking-[-0.02em] md:text-5xl">Put it in another repo</h2>
              <p className="mt-4 text-lg leading-relaxed">Two commands set it up. Then use it from your agent.</p>
              <div className="mt-5 flex items-center justify-between gap-3 rounded-lg border-[1.5px] border-app-on-action bg-white py-1.5 pl-3.5 pr-1.5">
                <code className="min-w-0 py-1 font-mono text-[15px] font-medium [overflow-wrap:anywhere]">{INSTALL}</code>
                <button type="button" onClick={copyInstall} className="btn-primary flex-shrink-0 focus-visible:!outline-app-on-action">
                  {copied ? <Check size={15} /> : <Copy size={15} />} <span aria-live="polite">{copied ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
              <h3 className="mt-9 text-2xl font-extrabold">Prefer an app?</h3>
              <p className="mt-1.5 text-base leading-relaxed">
                Klose for Mac and Windows needs no Node install. It lives in the menu bar or system tray, finds every repo you use Claude Code in, and updates itself.
              </p>
              <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1">
                {DOWNLOADS.map((d) => (
                  <li key={d.file}>
                    <a href={DOWNLOAD_BASE + d.file} className="inline-flex min-h-9 items-center gap-1.5 rounded text-base font-bold underline underline-offset-4 focus-visible:!outline-app-on-action"><Download size={16} /> {d.label}</a>
                  </li>
                ))}
              </ul>
            </div>
            <div className="box self-start px-5 pb-1 pt-5 text-app-primary">
              <h3 className="text-2xl font-extrabold">Then try one of these</h3>
              <SuggestedPrompts compact />
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-app-surface">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 sm:px-8">
          <Brand />
          <p className="flex gap-5 text-base font-semibold">
            <a href={REPO_URL} target="_blank" rel="noreferrer" className="rounded underline underline-offset-4">GitHub</a>
            <a href={`${REPO_URL}/blob/main/LICENSE`} target="_blank" rel="noreferrer" className="rounded underline underline-offset-4">AGPL-3.0</a>
          </p>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
