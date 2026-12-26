# Klose — Architecture & How It Works

## What Is This?

Klose is an npm package that installs a `/klose` skill into Claude Code (or any repo that wants it).
It gives you a local, no-login canvas for sketching component ideas — rendered live on an infinite
board, not just as labeled boxes — and grounds the coding agent's ideation in your project's *actual*
design system before it builds the real component into your repo.

Three things follow from that, and they are what the rest of this document explains:

- **Feedback carries a DOM path, not prose.** A comment can name the element it is about (tag, text,
  classes, path), because the preview runs in a sandbox this app controls. That is the loop chat
  cannot close — see [The Canvas UI](#the-canvas-ui).
- **Context comes from the host repo, not from the model.** Tokens, conventions and an index of the
  repo's real components are read off disk before anything is sketched — see
  [The Component Index](#the-component-index).
- **A sketch has a lifecycle.** `sketch` → `built`, and a built node keeps the path of the file it
  produced, so later comments edit real code.

Klose has no AI model of its own. It used to (an earlier version generated and live-rendered code via
Google Gemini behind a hosted Supabase-backed SaaS), and that hosted pipeline — auth, cloud database,
Gemini codegen — has been removed in favor of this local, agent-driven model. The live-preview
sandbox itself survived the rewrite in simplified form: it still renders component code in an
isolated iframe, but the code now comes from the coding agent (grounded in the real repo's design
system) instead of a server-proxied Gemini call.

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Canvas UI** | React 19 + TypeScript, React Router, Tailwind CSS, Vite |
| **CLI / local server** | Plain Node.js (`node:http`, `node:fs`) — no framework, no external deps |
| **Storage** | JSON files under `.klose/projects/` in the consuming repo — no database |
| **Distribution** | npm package (per-repo or global) that ships a pre-built static frontend; the skills also install as a Claude Code plugin from this repo |

---

## Package Layout

```
bin/klose.js           CLI entry point: init / serve / status / stop / project * / ...
server/root.js         Finds the repo root a command acts on (nearest .klose/ or .git)
server/store.js        File-based CRUD over .klose/projects/<id>.json
server/http.js         Node HTTP server: REST API + SSE + serves the built canvas UI
server/instance.js     .klose/server.json bookkeeping: is this repo's server running, and where
server/skills.js       Installs skill files without clobbering the user's edits
server/theme.js        Extracts the repo's design tokens for the preview sandbox
server/scanner.js      Indexes the repo's real components
server/nextApp.js      Next.js for the harness: where routes go, and whether a component would compile into one
server/routes.js       Finds the app's routes and plans the app-map cards (`klose routes`, `klose map`)
server/stage*.js       The stage: the real app with stand-ins (see The Stage)
server/flowGraph.js    How the app's pages lead to each other, read off its source
server/hub.js          The hub: one server for every repo, found from Claude Code's session files
server/setup.js        First-run setup for the hub (`klose setup`, the /welcome page)
server/tray.js         Builds the macOS menu bar app; its start-at-login LaunchAgent
plugin/                The Claude Code plugin: .claude-plugin/plugin.json plus skills/*/SKILL.md,
                       the one source of the /klose skills (the plugin loads them in place;
                       `klose init` copies them into consumer repos)
.claude-plugin/        marketplace.json: makes this repo a plugin marketplace with one entry, ./plugin
scripts/               smoke-pack.mjs (pack-and-install first-run test), prepare.mjs (git installs)
web/                    The canvas UI source (built to web/dist for packaging)
```

## What Happens On Install

`npx klose init` in a target repo (from anywhere inside it — every command resolves the nearest parent
holding a `.klose/` or `.git`, so a subfolder never gets a stray second `.klose/`):
1. Copies each `plugin/skills/*/SKILL.md` into `.claude/skills/`, so Claude Code picks them up as the
   `/klose`, `/klose-flow`, `/klose-map`, `/klose-update` and `/klose-cleanup` commands. `.klose/skills.json` records a hash of
   each file as written; a later `init` or `update` replaces only files that still match it, and
   leaves ones the user edited alone unless `--force` (which keeps a `.bak`).
2. Creates `.klose/projects/` for local project storage, seeded with a demo project, and a
   `.klose/.gitignore` for the per-machine files (plus `projects/` with `--ignore-projects`).
3. Reports the design tokens (`server/theme.js`) and components (`server/scanner.js`) it found, and
   the prompt to try first.

### As a plugin: `/plugin install klose --marketplace adityakarki99/OpenKlose`

The same skills ship as a Claude Code plugin, so no repo needs a copy. This repo is the
marketplace: `.claude-plugin/marketplace.json` lists one plugin, `klose`, whose source is the
`plugin/` directory. That directory holds `.claude-plugin/plugin.json` (name, version, metadata) and
`skills/`, which Claude Code loads in place under the plugin's namespace: `/klose:klose`,
`/klose:klose-flow`, `/klose:klose-map`, `/klose:klose-update`, `/klose:klose-cleanup`. The plugin's `version` pins users until it changes, so
it is bumped with `package.json` (`test/plugin.test.js` checks they agree).

The plugin is deliberately thin. It carries no code: the CLI, the server and the canvas are still the
`klose` npm package, which the skill calls with `npx klose …` exactly as it does from a copied skill.
The first `/klose:klose` in a repo without the package tells the agent to install it once (globally,
or as a devDependency). `klose init --no-skills` sets up `.klose/` for such a repo without writing a
second copy of the skills into `.claude/skills/`. Updates split along the same line: Claude Code
refreshes the plugin (`/plugin marketplace update openklose`), npm refreshes the package.

`plugin/` is a subdirectory rather than the repo root on purpose: a plugin's top-level `bin/` goes on
the agent's PATH and stops claude.ai from installing it, and the repo root has one. Only the skills
and the manifest are cloned into `~/.claude/plugins/`.

### Without a process: the hosted canvas

excalidraw.com has no login because, for one person, it has no server: the page is the app, the
browser holds the drawing, and a file on disk makes it portable. Klose's data was already files,
`.klose/projects/*.json` in the repo; what needed a process was only the transport between those
files and the canvas. The hosted canvas removes it.

`npm run build:static` (`scripts/build-static.mjs`) builds the same canvas with
`VITE_KLOSE_STATIC=1`, which sets `STATIC` in `lib/mode.ts`, into `web/static`, a folder any static
host can serve. klosegrid.com/canvas is a copy of it committed to the website's repo, so it changes
when that copy is rebuilt, not on a push here. In that build:

- `App.tsx` is `StaticApp`: hash routes (any static host serves them), the front door is
  `pages/OpenRepoPage.tsx`, and every other page needs an open folder (`RequireFolder`, which
  remembers where you were and sends you back there once a folder is open).
- The folder comes from the File System Access API (`showDirectoryPicker`, Chromium browsers).
  `lib/folderSession.ts` wraps the handle as a small `FolderFs` (list, read, write, remove over
  `.klose/`), remembers it in IndexedDB so the next visit is one click to re-grant, and keeps the
  open session for the hooks.
- `lib/folderStore.js` is `server/store.js` over that interface: the same records, the same
  placement of new sketches, the same demo project. The parts both need (`placeNode`,
  `nextUpdatedAt`, the demo sketch, what `.klose/.gitignore` lists) moved into
  `server/storeCore.js`, which has no Node imports and bundles into the canvas, so the CLI and the
  page can't drift apart. Writes go through `createWritable`, which swaps a temp file in on
  close, so the CLI never reads a half-written project.
- The services (`services/projectService.ts` and friends) check `STATIC` and answer from
  `lib/folderBackend.ts`. What needs a process next to the repo says so: the component index,
  Jev, the token check and "Export to repo" stay with the CLI, and the UI hides the buttons.
- Design tokens: the CSS half of `server/theme.js` moved to `server/themeParse.js`, also
  dependency-free, and `folderBackend.loadThemeCss` walks the folder for stylesheets and entry
  HTML the same way `theme.js` walks the disk. A Tailwind v3 `tailwind.config.js` is code the
  page can't run, so those tokens are the server's.
- Live refresh: `lib/changeSource.ts` is server-sent events on a server, and on the hosted canvas
  a look at the project files' `lastModified` every 1.5 s while the tab is visible, plus on focus,
  the way excalidraw.com re-reads its storage when its tab comes back. The result feeds the same
  merge (`lib/merge.js`) as before, so the agent's writes land without losing unsaved edits.
- `.klose/canvas.json`: while the hosted canvas has a repo open (and the repo already has a
  `.klose/`; opening a folder to look writes nothing), it leaves a note there, touched every
  minute. `klose status` reports it when fresh, and the `/klose` skill then knows not to start a
  server. It is in `.klose/.gitignore` next to `server.json`.
- `public/sw.js`: a network-first service worker, registered only by this build and only over
  https, so the page opens offline once it has loaded. The preview sandbox's opaque origin is
  outside any service worker's reach, so previews still want their bundle from the HTTP cache.

What it costs: Firefox and Safari don't implement the directory picker, so this is Chromium-only
(the page says so and points at `npx klose serve`). And two writers, the CLI and the page, share
the files without a process between them, which is the situation `klose serve` and the CLI were
already in.

### Without a machine in common: the shared canvas

The hosted canvas still needs the agent and the user on the same disk. An agent in a cloud session
(Claude Code on the web, Codex, a container) has the repo and the CLI, but no folder the user's
browser could be given. The shared canvas is excalidraw's other trick: the drawing at a link,
encrypted with a key the link carries in its fragment, on a host that stores ciphertext.

- `server/shareCore.js` is the whole protocol, dependency-free and shared by both ends: AES-GCM
  over Web Crypto (`globalThis.crypto`, which `server/share.js` sets from `node:crypto` on Node
  18), the payload shape a host checks (`isPayload`), the link format (`shareUrl`,
  `parseShareUrl`), the bundle (the project plus the design tokens as CSS and the repo's name,
  since only the CLI can read those), `mergeShared` and `syncShare`.
- The host is three small functions on the Klose site (`KloseGridman/api/share/`, over Vercel
  Blob): `POST` makes a share, `GET` reads it (304 on `If-None-Match`), `PUT` replaces it only if
  `If-Match` still holds and otherwise answers 412 with the current version. A daily cron sweeps
  shares a month past their last write. `test/helpers/shareHost.js` is the same contract in
  memory, which the tests on both sides run against.
- Both ends keep the version they last synced (ETag plus project) and run `syncShare`: pull, merge
  three ways against that version, push with `If-Match`, and on 412 merge again on what won.
  `mergeShared` is `lib/merge.js` (a field changed here keeps the local value, the rest take the
  incoming one, deletions stick, comments from both sides stay) plus one rule of its own: when both
  sides rewrote a sketch's code, the other version stays on the canvas as a copy. What the CLI
  writes back is merged once more with anything written locally while it was talking to the host.
- The CLI (`server/share.js`, `klose share`): `.klose/shares/<projectId>.json` holds the id, key,
  host and last synced version; `.klose/.gitignore` lists `shares/`, since the key is the
  capability. `klose feedback`, `project get` and `project list` pull first; `project update`,
  `add-node`, `update-node` and `resolve` push after, best effort with a 15 s timeout, so a host
  that is down is a warning on stderr and never a failed command. `klose status` names the link.
- The page (`lib/shareSession.ts`, route `#/s/<id>/<key>`): the project goes into
  `memoryFolder` from `lib/folderStore.js`, so every page, the store, `changeSource`'s polling
  and the canvas's own merge work unchanged over it. Writes the store makes are pushed after a
  short debounce; a pull runs every two seconds while the tab is visible and on focus, and what
  comes in is written to the memory folder like a sketch the agent wrote. The session is the
  `FolderSession` with `kind: 'share'`, and the link is kept in `sessionStorage` so a reload
  comes straight back. The share host is the page's own origin: a link opens the canvas of the
  site that stores the share.

What it costs: a backend, for the first time, though one that holds nothing readable; the link is
the whole access control (view and comment for whoever has it); one project per link.

### Machine-wide: `klose setup`

`klose setup` sets up every repo at once instead: it installs the skills into
`~/.claude/skills/` (the same installer as `init`, so hand edits are kept), starts the hub in the
background, starts the macOS menu bar app, and opens the hub's `/welcome` page. The page
(`pages/WelcomePage.tsx`) walks four steps — welcome, the repos found, the skill, ready — and reads
everything fresh from `GET /api/setup` (`server/setup.js`), so it never shows a stale step. Its
choices (menu bar, start at login) are applied only by the final `POST /api/setup/finish`, which
also records `onboardingCompletedAt` in `~/.klose/settings.json`; until then the hub's home page
redirects to `/welcome`. The flow follows antiburn's onboarding: draft choices until the last
click, system side effects only after it.

## What Happens On `/klose`

The skill (see `plugin/skills/klose/SKILL.md`) instructs the agent to:
1. Ensure the local server is running (`klose status`, then `klose serve --detach`) and share the URL.
2. Pick or create a `.klose` project.
3. **Read the host repo's real design system** — Tailwind config, CSS custom properties, existing
   component conventions — rather than inventing generic tokens.
4. Have the actual ideation conversation with the user, using that context.
5. Write the settled design to the canvas as a sketch node with live preview `code`
   (`klose project add-node`), grounded in the design system read in step 3, so the user sees a real
   rendered mockup and can reposition it.
6. On confirmation, write the real component file into the project using the agent's normal
   Read/Write/Edit tools — following real repo conventions, not the sandbox's simplified contract —
   then mark the sketch `built` with the resulting file path (`klose project update-node`).
7. Check sketches for `comments` at the start of a session (or when handed a "Copy for agent" text
   block) and address them, clearing the ones handled.

## Theme Tokens

`app.css` declares the palette in a Tailwind v4 `@theme` block (`--color-app-surface-elevated`,
`--color-app-border-strong`, …) whose values are the RGB tokens in `index.html`, redefined there for
the dark theme. Shared pieces (`.btn`, `.btn-primary`, `.box`, `.field`, `.chip`, `.point-tag`) are
classes in the same file. `DESIGN.md` says what each colour is for. The app's CSS is compiled at build time by `@tailwindcss/vite`; only the preview
sandbox still compiles Tailwind in the browser, since it styles code the agent writes on the fly.
Utilities must spell the token
exactly: `bg-app-surface-elevated`, not `bg-app-surfaceElevated`. A camelCase name generates no CSS at
all and the element silently renders with no background or border colour — which is what had happened
to every elevated surface on the canvas (the panels, the sketch frames, the bars).

## The Canvas UI

- **`/`** — a landing/home page (`pages/LandingPage.tsx`) that explains the sketch → preview →
  comment → build loop, with a picture of the canvas and ways into the app. Its "New file"
  button creates a project and opens its canvas.
- **`/projects`** — the list of files (create, rename, delete, export), backed by the local server's
  REST API instead of a cloud database.
- **`/canvas/:projectId`** — an infinite pannable/zoomable board of `SketchNode`s: a name, description,
  and freeform notes, plus a status (`sketch` or `built`) and, once built, the path of the real file
  the agent wrote. Drag, resize, undo/redo, and a project-context panel (brand notes + design-system
  notes the agent reads) all work exactly as before — none of that logic depended on AI.
- A node can optionally carry `code`: self-contained React/TSX written by the agent, rendered live in
  a sandboxed iframe (`components/Runtime/Preview.tsx` + `sandboxBootstrap.ts`) via Babel-in-browser
  transpilation, with only `react`, `lucide-react`, and `recharts` available inside the sandbox (all
  loaded from esm.sh inside the iframe — no dependency on Klose's own bundle). The sandbox runs with
  `sandbox="allow-scripts"` (no `allow-same-origin`) and a `connect-src 'none'` CSP, so agent-written
  code can't reach the parent page's storage or the network. A node with no `code` just shows its
  description text — a sketch doesn't require a preview to be useful.
- A frame's chrome carries the actions that need the live iframe: a **code toggle** (`CodeView`
  overlays the preview with its own source — the iframe stays mounted underneath, so toggling costs
  no reload), a **screenshot** button, and **fit to preview**, which resizes the frame to the size
  the sandbox reports for the rendered component (`contentSize` over postMessage).
- **Screenshots are taken inside the sandbox.** The parent cannot read a cross-origin frame's pixels,
  so `preview/screenshot.ts` clones the rendered DOM, inlines the document's stylesheets (including
  the Tailwind the sandbox compiled at runtime), wraps it in an `<svg><foreignObject>` and draws that
  into a canvas — the same technique as html2canvas's foreignObject renderer. The SVG is a `data:`
  URL, which is all the CSP's `img-src data: blob:` allows, so a capture still makes no network
  request. The PNG data URL comes back over postMessage and the canvas saves or copies it.
- **Drag/resize geometry lives in `lib/frameGeometry.js`** (plain ESM, so `node --test` can cover it):
  edge-based resizing where an untouched edge never moves, grid snapping applied to positions rather
  than to deltas (Alt bypasses it), Shift for ratio-locked corners, and clamping to the canvas and to
  the minimum frame size. The canvas drives it with pointer events coalesced onto animation frames,
  and switches every preview to `pointer-events: none` for the duration of a gesture — an interactive
  iframe otherwise swallows the moves the moment the cursor crosses it.
- A node can also carry `comments`: freeform feedback, written and read **beside the thing it is
  about**. `CommentSlip.tsx` holds the box for writing one and the card for reading one; `Slip.tsx`
  draws either next to the element with a red line between them, and `lib/slip.js` decides where it
  goes (the side with room, clear of the bars and of the element itself). `CommentList.tsx` is every
  comment by sketch, one click away in the bar. `ActionBar.tsx` is that bar: tools on the left, the
  count and "Copy for agent" on the right. Copying formats comments (with the sketch's name and the
  project/node ids) via `lib/feedback.js` as text meant to be pasted straight into the coding agent's
  chat. On screen an element goes by a plain name (`lib/elementWords.js`: Button “Save”); the copied
  text keeps its tag, path and classes. A sketch that is only described is copied with
  `buildDrawText`, for the agent to draw it on the same card.
- **Comments have a lifecycle**, derived from two optional timestamps (`lib/feedback.js`,
  `commentStatus`): *new* (neither set), *sent* (`sentAt`: a copy handed it to the agent) and
  *resolved* (`resolvedAt`, with an optional `resolution` note). A copy carries only new comments
  when there are any, else everything open, and stamps `sentAt` on what it carried. The agent
  resolves with `klose resolve` (`store.resolveComments`); resolved comments stay on the node but
  drop out of pins, counts, `klose feedback`, the copied text and the exported README. Pins, the
  list and the copied text all number comments by their place among the *open* ones.
- When the live-update stream brings in a version of the project this tab didn't write, the canvas
  merges it three ways (`lib/merge.js`) against the version it last knew was on disk (its load,
  last save, or last merge): a field edited here since keeps the local value, everything else takes
  the incoming one, comments are merged one by one, and autosave writes back only what was kept.
  Where both sides changed the same field, the toast says the local edit was kept. The merged state
  replaces the undo history, so ⌘Z can't quietly revert the agent's work and autosave the revert.
  `lib/changes.js` then diffs the result against what was on screen: new sketches, new
  code/notes/status, newly resolved comments. Moves and resizes don't count. Changed frames wear a
  badge for a few seconds and a toast says what happened, with a button to fit them into view.
- Autosave (`hooks/usePersistence.ts`) has no baseline until the page has loaded and called
  `markSaved`, so opening a file never writes it. A save sends only what changed since the baseline
  (`saveDelta`), with the changed sketches as they were in it (`baseNodes`); both stores merge that
  into what is on disk by then (`applySave`), and the canvas takes in the answer. So a save already
  on its way can't undo what the agent wrote meanwhile. One save runs at a time, a read that
  overlapped one is done again, and edits recovered from `localStorage` are merged the same way.
- Every change to a project file reads it, alters it and writes it back, so `server/store.js` gives
  each one the project to itself: a queue inside the process, and `<id>.json.lock` beside the file for
  the CLI, which is a process of its own. A lock older than 5 seconds is taken as left behind.
- **Viewport** math lives in `lib/viewport.js`: zoom steps, zooming around a point (⌘/Ctrl +
  wheel, pinch), and fitting a rect into view. A zoom change resizes the scroll content, so the
  canvas applies the matching scroll position in a layout effect after the new size is laid out.
  The bars, the comment list and the zoom control lie over the canvas, so `fitView` takes `insets` (what
  they cover) and a file opens, fits and jumps into the area left free (`freeArea`). `CANVAS_MARGIN`
  is scroll room before the canvas's top left, so a sketch at 0,0 can still clear the bars.
  `isEditableTarget` there decides when canvas shortcuts must leave a key to a text field. The selected sketch's name, status, description, notes and frame size live in a
  **toolbar above the frame** (`SketchToolbar.tsx`: screenshot, code, and a ⋯ menu with
  name and notes, checks, copy as a picture, duplicate and delete). It keeps its size on screen at any zoom, and grows to the
  left when it would run under the comment list. Frames take focus; Enter or Space selects one.
- **Style** (`StylePanel.tsx`, `lib/styleEdit.js`) changes one element's classes without a model.
  The preview reports the clicked element and its ancestors with their full class lists
  (`styleTargets` in `lib/elementInfo.js`); `locateElement` finds the one JSX tag in the sketch's code
  that can have drawn it, by tag, classes and text, or refuses, and `editClass` replaces the class in
  its string literal and leaves every other character alone. Refused elements
  go to the comment box. Token names and values come from the CSS previews render with, through
  `server/tokens.js`, which the token check shares. The panel remembers the element's classes for
  each version of the code it wrote, so undo and redo keep the pick; any other version (the agent's)
  drops it. `lib/styleWords.js` turns rows into what the panel shows: names for elements and tokens,
  the first few colours, and sizes as sorted stops (`scaleFor`). A choice being pointed at is only a
  `try` message: the sandbox sets the classes on that element, so the sketch isn't drawn again and the
  code isn't touched. A sketch drawn by a dev server shows a choice once it is made. The panel is a slip like a comment's, placed beside the element it changes. Not offered on built or `url` cards. The panel is a lazy chunk, because it brings
  `@babel/parser`.
- A comment can optionally carry an `element` (`SelectedElementInfo`): the sandbox reports the
  clicked element's tag/text/classes/DOM-path — plus a `locator`, its nth-child path from the preview
  root — via postMessage, and the next comment is scoped to it, so the agent knows exactly which part
  of the preview the feedback targets. **Element comments are drawn as numbered pins on the preview**
  (`CommentPins.tsx`): the canvas sends the selected sketch's commented elements to the sandbox
  (`locate`), and the sandbox answers with their boxes (`pins`) after every render, resize and
  scroll. It finds each element by its locator, or, for older comments without one, by the best
  text/classes/breadcrumb match (`lib/pins.js`, which refuses to pin on a breadcrumb match alone).
  Pin numbers match the list and the copied text. Clicking a pin opens its comment beside it. Comments on the whole sketch pin to
  the frame's right edge.
- **A comment or reply can name other elements** (`server/refs.js`, pure). The text holds `@div`; `refs` beside it
  holds `{ name, element, nodeId?, variant? }`, with `nodeId` only when the element is in another sketch. A
  reference counts while its name is in the text. "@" in `RefField` (`ElementRefs.tsx`) sets `pointing` in
  `CanvasPage`, which makes every preview accept one click for the text. While a comment is open, what it names is
  sent with `locate` like a pin's element and outlined with dashes. `Crumbs`, shared with Style, steps from the clicked element to what
  is around it. The field is a textarea over a hidden copy of its text that carries the marks. Each `SketchNode`
  reports where its named elements are (`onRefPlaces`), and `placeSlip` hides as little of them as it can. `buildFeedbackText` prints a `↳ @div is:` line for each, and `klose feedback` returns `refs`.
- **Comment and Style are tools, one at a time** (`tool` in `CanvasPage.tsx`; C and S, or the bar).
  While one is on, every sketch it can work on accepts a pick, and a click inside a preview reports the
  element. Comment opens the composer on it; Style opens the panel. The draft belongs to the sketch, so
  picking another element or looking elsewhere keeps it. Escape closes the slip, then the tool, then the
  selection.

## The Bridge (`klose-bridge.js`)

A `url` card frames a page running on this machine (see the live frame cards in the canvas). The canvas
cannot look inside a page on another port, so a page that wants element comments loads a small script
that answers `postMessage` requests for it. It mirrors what `preview.html` does for sketch code, without
the sandbox: the page is the user's own.

```html
<script src="http://localhost:<klose-port>/klose-bridge.js"></script>
```

`<klose-port>` is the port `klose serve` prints (the same server that serves the canvas; the hosted
canvas never frames local pages). The script is built from `preview/bridge.ts` into `web/dist/klose-bridge.js`
by the `klose-bridge` plugin in `vite.config.ts`, so it is a single dependency-free file. It shares its
element description and pin placement with the sandbox through `lib/elementInfo.js`, and its screenshots
use `preview/screenshot.ts`.

**Handshake.** After the frame loads, the canvas sends `klose:hello` with a random nonce (repeated for a few
seconds, because the script may load late). The page replies `klose:ready`, and from then on the card is
*bridged*. Every message in both directions carries that nonce, must come from the other window
(`event.source`) and from the origin recorded at the handshake (`event.origin`); everything else is ignored.
A new page load is a new handshake with a new nonce. The page only accepts a hello from a localhost-class
origin, because an element list or a screenshot is the page's content and must not go to a site that frames it.
The guards live in `lib/bridgeProtocol.js` (types in `lib/bridgeProtocol.d.ts`).

| Direction | Message | Purpose |
|---|---|---|
| canvas → page | `klose:hello { nonce }` | Handshake. |
| page → canvas | `klose:ready { version }` | Handshake reply. |
| canvas → page | `setInspecting { value }` | Start or stop picking an element. |
| page → canvas | `elementSelected { info, targets }` | The picked element (`SelectedElementInfo`, with its `locator`), and it and its ancestors as `StyleTarget[]` for the style panel. A page with an older bridge script sends no `targets`. |
| canvas → page | `locate { targets }` | Commented elements to place pins on. |
| page → canvas | `pins { pins }` | Where each is (`PinPosition[]`, in the page's pixels). |
| canvas → page | `capture { id, scale }` | Take a screenshot inside the page. |
| page → canvas | `captured { id, dataUrl \| message }` | The PNG, or why not. |
| canvas → page | `record { value }` | Start or stop recording what is done in the page. |
| page → canvas | `recorded { … }` | One thing done, or the screen it led to. |
| canvas → page | `act { id, step }` | Do a recorded step again. Only on the stage. |
| page → canvas | `acting { id }` | What it is done to was found, and it is being done: a page that loads after this finished the step. |
| page → canvas | `acted { id, … }` | It is done, or the element isn't there. |
| page → canvas | `contentSize { width, height }` | The page's size, for fitting the card. |

A bridged card behaves like a sketch card: element comments, pins, "fit to content" and screenshots. When the
bridge answers after a load, the card also refreshes its `snapshot` (the image shown when the dev server is
down), at most once every three minutes per card. A page without the bridge stays a plain frame: comments
attach to the whole card and the element-pick button is disabled with a hint.

## The Component Harness (Expo/Metro, Vite and Next.js)

A `built` card can show the real component instead of the `code` restatement. The repo's own dev server
renders it inside the app's real providers, and the canvas frames that page like any other live card
(`components/Runtime/LivePreview.tsx`, bridge included). A `sketch` card is drawn the same way, from a file
Klose writes for it, so a sketch can import the repo's real components: see
[Sketches drawn by the repo's bundler](#sketches-drawn-by-the-repos-bundler) below.

- **Config.** `klose.config.json` at the repo root: `{ framework, devServer, harnessPath, providers?, components?, sketchDir? }`.
  `devServer` must pass `isAllowedLiveUrl`, so it is localhost only. The schema is `server/harnessCore.js`
  (browser-safe, shared with the canvas); reading it and writing files is `server/harness.js`.
- **On by default.** The repo's `harness` setting (`.klose/settings.json`, `server/settings.js`; `auto` unless it says
  `off`, and `KLOSE_HARNESS=off|auto` wins over the file) decides two things. With `auto`, `autoSetupHarness` runs
  `initHarness` unasked from `klose init`, from the first store write that leaves a `built` node behind, and when the
  setting is turned on, provided there is no `klose.config.json` and the project is one init can finish alone (Expo with
  expo-router, Next.js, or Vite + React). It never throws and never fails the save; a CLI command reports what it wrote on
  stderr, so `--json` on stdout stays valid. With `off`, nothing is set up and `GET /api/harness` answers "no harness",
  so built cards show their sketch even where one exists. The setting is not in `.klose/.gitignore`: it is the team's.
  `klose harness auto [on|off]`, `PATCH /api/harness { setting }` and the toggle on the Settings page all write it.
- **`klose harness init`** writes the config if missing, `klose.harness.tsx` (the page: reads `c`, the export and `props`
  from its address, renders the component inside `providers`, loads `klose-bridge.js` from the framing canvas when that
  is on localhost), the generated `klose.registry.ts` and the page the dev server serves. Every generated file carries a
  header and a hash of its body: a file that no longer matches was edited by hand and is left alone without `--force`.
  - *Expo:* the registry is static `require`s, because Metro can't import a path chosen at runtime; with expo-router the
    page is the route `app/__klose.tsx`. Without expo-router init prints the manual step, and automatic setup skips it.
  - *Vite:* detected as `vite` + `react` + `react-dom` and an `index.html` at the repo root that loads a module script
    (frameworks that only build with Vite route requests themselves). The page is `__klose.html` next to `index.html`:
    Vite's dev server answers `/__klose` with it, with no change to `vite.config`, and it is not a build input. The
    registry is one dynamic `import()` per component. The harness imports the stylesheets the app's entry module imports
    for their side effect, so components look as they do in the app. `devServer` is the `port` in `vite.config.*`, else
    `http://localhost:5173`. Both generated modules carry `// @ts-nocheck`, so they can't break the repo's own `tsc`.
  - *Next.js:* detected as `next` + `react` and an `app` or `pages` folder. Each component gets a page of its own,
    `<harnessPath>/<slug>` (`pageSlug`; `/klose-harness` by default, because the app router treats a folder that starts
    with `_` as private), written by `syncNextPages` in every registry sync and removed with its card. The page sits
    inside the app's root layout, for its providers, fonts and stylesheet; `klose.harness.tsx` hides whatever the layout
    draws around it. With no layout at the top of the app folder (`app/[locale]/layout.tsx`) the harness writes its own,
    with that layout's stylesheets: name the providers in `klose.config.json` there. The pages are `.js`, since a `.tsx`
    route makes Next.js set TypeScript up in a JavaScript project. In a production build they answer 404 and the
    component is not in the bundle. `devServer` is the port in the `next dev` script, else 3000, plus a literal
    `basePath`. A proxy or middleware that redirects signed-out visitors has to let `/klose-harness` through.
- **The Next.js compile check** (`server/nextApp.js`). In `next dev` one page that fails to compile makes every page
  answer 500, with Turbopack and webpack alike, so a sketch with a misspelt import would stop the user's app.
  `planModule` reads a module before it gets a page, with the parser the repo's own Next.js ships: syntax, imports that
  don't resolve (tsconfig aliases included), names a module or a package's type declarations don't export, and hooks
  mixed with server-only code. It refuses only what it is sure of. It also decides the side: `client` pages import the
  component in the browser, `server` pages (an async component, `server-only`, `next/headers`, a database driver) render
  it on the server. A refused sketch gets no file either; the CLI says why on stderr, `GET /api/harness` in
  `blockedCards`, and the canvas on the card. That request also syncs first, and waits until a page just written is a
  second old, because `next dev` needs a moment to see a new route.
- **`klose harness sync`** regenerates the registry from the project's built cards (`builtFilePath` + `exportName`,
  default export when absent), the `components` list in the config and the sketch files, which it brings up to date
  first. The store runs it itself after any write to a project's nodes (`scheduleRegistrySync`, debounced, written
  only when the content changes, a no-op without a config), so the CLI and the HTTP API stay in step. File and export
  names are checked before they are written as code.
- **Address.** `<devServer><harnessPath>?c=<file>#<export>&props=<base64 json>`. The canvas learns the config and the
  registry from `GET /api/harness` (which also carries `setting` and `settingSource`), and only builds an address for
  components in the registry. In Next.js it is `<devServer><harnessPath>/<slug>?c=<file>&props=<base64 json>#<export>`: a
  server page can't see a fragment, so props only go there when they are too long for a query.
- **Fallback order.** Harness frame, then `snapshot`, then the sandboxed `code`, then the placeholder. Built cards
  that have both get a Real / Sketch toggle, sketches a Real / Sandbox one. Static, shared and online canvases never
  ask for a harness. Code that imports anything but `react`, `lucide-react` and `recharts` can't run in the sandbox
  (`repoImports`, `server/sketchImports.js`): where the sandbox would have drawn it, the card shows
  `components/Canvas/RealOnlyNotice.tsx` ("this sketch uses real components; start your dev server to see it") over
  the snapshot if there is one, not the sandbox's import error.
- **`props`** on a card is a JSON-only object (validated in every store, 64 KB at most) for showing a component in a given state.

### Sketches drawn by the repo's bundler

The sandbox compiles a sketch's `code` with Babel and the browser build of Tailwind, in an opaque origin, and can
import nothing from the repo, so a sandboxed sketch is a restatement. With a harness in use, Klose also writes each
sketch into the repo as a file ("materialises" it) and registers it, and the dev server renders it like a built
component: real imports, real providers, the real stylesheet, the repo's own compile path.

- **The file.** `<sketchDir>/<node id>.tsx` (`sketchFile`, `server/harnessCore.js`), with the generated header and
  hash, `/* eslint-disable */` and `// @ts-nocheck`, then the code (`sketchSource`). Two things are changed on the
  way: an `import React` is added when the code has none (the sandbox hands every sketch `React` as a global), and
  `./…` specifiers are read as relative to the repo root and rewritten for where the file lives, so a sketch says
  `./src/components/Button` wherever `sketchDir` is. Aliases (`@/…`) are left to the bundler.
- **The registry.** A sketch's key is `<its file>#<exportName or default>`. Its line calls `pickSketch`, which the
  registry defines when it lists any sketch: the named export, else the default export, else the first component the
  file exports, which is how the sandbox finds it too. The canvas builds the address with the same `harnessAddress`.
- **Lifecycle.** `syncSketches` runs inside every registry sync: the file is written when the code, name or export
  changes, and removed when the sketch is deleted, is marked built, loses its code, becomes a live `url` card, or its
  code changes to something this machine did not write. A file a person edited is never rewritten or removed.
- **Where.** `klose.sketches/` at the repo root by default, a visible folder, not `.klose/`. Tailwind decides this.
  v4 finds class names in every file that is not git-ignored (verified with its scanner: it reads dot-folders, and
  skips paths ignored by `.gitignore` or `.git/info/exclude`), so the folder works there as long as it is not
  ignored. v3 reads only what its `content` globs name, and no project's globs name `.klose/`: `chooseSketchDir`
  reads `tailwind.config.*` at init, and when the globs don't reach the root folder it puts the sketches inside the
  first folder they do reach that isn't a routes folder (`src/klose.sketches`), recording it as `sketchDir`. A repo
  whose globs can't be read that way sets `sketchDir` by hand.
- **Not git-ignored.** The files are derived from the project JSON, so ignoring them would be natural, but Tailwind
  v4 would then drop every class only a sketch uses, and a committed Expo registry would `require` files a teammate
  doesn't have. So they are treated like `klose.registry.ts`: generated, committed or not as the team prefers.
- **The setting.** `sketches` in `.klose/settings.json`: `real` (the default) or `sandbox`, with `KLOSE_SKETCHES`
  winning over the file. `sandbox`, or the harness being off, means no sketch has a file: the next sync removes the
  generated ones. `klose harness sketches [real|sandbox]`, `PATCH /api/harness { sketches }` and the Settings page
  write it; `GET /api/harness` carries `sketches`, `sketchesSource` and `pendingSketches`.

### The trust boundary

The sandbox exists because sketch code is untrusted. Code the dev server renders runs in the app's origin, with the
app's cookies and network. So the rule is narrow: **Klose writes a sketch into the repo only when its code was
written on this machine.**

- **Local writes** are the store's `addNode`, `updateNode` and `updateProject`: the CLI (the user's own agent, which
  already writes source files into this repo) and the local canvas over the HTTP API, which answers only to
  localhost and refuses foreign origins. Code such a write *changes or adds* is recorded as trusted
  (`noteLocalWrite`, `server/sketchTrust.js`). Code a write merely carries along unchanged is not: a canvas tab that
  saves the whole project, or an agent that round-trips a node it read, vouches for nothing.
- **Everything else** arrives through `putProject`: a merge from a shared canvas (`server/share.js`) and an online
  workspace built from GitHub (`server/open.js`). It records the code it brings as foreign (`noteForeignWrite`), so
  that exact text can't become trusted later by being saved back from a tab that still holds it. A project file that
  changes on disk by other means (a `git pull`, the hosted canvas writing into the folder) is simply never recorded.
- **The record** is `~/.klose/sketch-trust/<hash of the repo path>.json`: per node, the hash of the code written
  here and the hashes seen arriving from elsewhere. It is outside the repo on purpose. A field on the node, or a
  file under `.klose/`, is something a peer could set; nothing in the project JSON is read to decide trust. It is
  only kept in a repo that has a harness config.
- **Accepting.** A sketch that isn't trusted stays in the sandbox and is listed in `pendingSketches`. A person
  accepts it, as it is now, with `klose harness accept <project> [<id> | --all]` or the card's "Run in my app"
  (`POST /api/harness/accept`). New code from outside waits again. The skill tells the agent never to accept for
  the user.
- **One exception, deliberate.** A generated sketch file that is already in the repo, unedited, and matches its
  card's code counts as accepted: it arrived as source, by git, like every other file the dev server compiles. A
  share peer can't create it, because a share carries the project JSON and nothing else.
- **Unchanged:** sketch code never runs in the Klose server process. Materialising is writing a file; the user's
  dev server is what compiles and runs it.

## The App Map (`klose routes`, `klose map`)

`server/routes.js` reads the app's routes off its files (nothing is run) and plans the cards that put them on
the canvas. It imports only `node:fs` and `storeCore.js`.

- **Discovery.** `discoverRoutes(root)` returns `[{ path, file, params, framework, kind }]`. The router comes from
  `package.json`: expo-router (`app/` or `src/app/`), Next.js (`app/**/page.*` and `pages/**`, with or without `src/`)
  and React Router, best effort, from `path:` and `<Route path=` literals in files that import it, with nested
  paths joined to their parent. One pattern syntax whatever the router: `/users/[id]`, `/docs/[...rest]`. Route
  groups `(x)` are dropped; `kind` is `page`, `layout` or `api`; `+not-found`, `_`-prefixed files, a top-level `*`
  and the harness route (`harnessPath`, default `/__klose`) are left out.
- **Plan.** `planMap({ routes, nodes, devServer, params })` is pure: it returns the cards to add (one `url` card per
  page route, `url = devServer + path`, laid out below whatever the project already holds, a band per first path
  segment; on an empty canvas in columns by how many links away from the start a page is), the routes already on the canvas, the routes that have cards but no longer exist (reported, never
  deleted), and the dynamic routes still waiting for a `--param`. A card is matched on its `route` field, so
  running it again never moves or rewrites one; the only write to an existing card is giving a frameless one its
  `url` once its params have values.
- **`route` and `state`** are optional node fields (`mapFieldsProblem` in `server/storeCore.js`, checked by every
  store): the route pattern a card shows, and a short label for the state it shows. The route's own card has no
  `state`; the `/klose-map` skill has the agent read each route's file and add one card per real state beside it
  (through the harness with `props`, a live `url`, or a `code` restatement). The frame header shows both as a chip.

## The Stage (`klose stage`)

The repo's real app, run for the canvas with everything it reaches for outside itself answered by stand-ins.
`klose stage up` (or **Start** in the canvas's Pages panel) starts one background process per repo: a small proxy
on the port in `klose.stage/stage.json`, and behind it the app's own dev server on a free one.

| File | What it does |
|---|---|
| `server/stageCore.js` | Pure: checks `stage.json`, holds the worlds, answers requests, reads worlds out of host names |
| `server/stage.js` | The process: starts the dev server, forwards to it, answers `/__klose/*`, keeps the request log |
| `server/stagePage.js` | First script in every page: sends requests for other hosts to the proxy, starts the world's storage, holds back what leads out of the app |
| `server/stagePreload.cjs` | Preloaded into the dev server's Node process: the same for `fetch`, `http(s)` and sockets on the server side |
| `server/stageVite.mjs` | The repo's own Vite with its `vite.config`, plus stand-in modules, minus its `proxy` to a real backend |

- **Worlds.** A world is one set of stand-in data as it stands now, addressed by host name:
  `w-<id>.s-<state>.localhost:<port>`. The pages on a canvas share one, as they do in the app; every state and
  every recorded flow has its own. `*.localhost` gives each its own origin, so storage and cookies are apart too.
- **What an answer comes from**, first match wins: a function in the `answers` file, an entry in `requests` (the
  closest pattern), a list in `data`. Then the app itself, for its own host; a host in `allow`; otherwise 501, and
  the request is listed by `klose stage requests --refused`.
- **Login.** `localStorage` and `sessionStorage` are filled before the app's first script; `cookies` are there from
  the first request, so a page drawn on the server sees them. Cookies are rewritten `SameSite=None; Secure;
  Partitioned`, because the app sits in a frame of another site.
- **What keeps requests in.** In the page, the rerouting above and a `Content-Security-Policy` for what gets past
  it: pictures, scripts, frames and workers load only from the app and the hosts in `allow`, and the rest is listed.
  Links, `window.open` and scripts that lead out of the app are held back, and a redirect to another site ends on a
  page that says so (a request's redirect goes to the stand-ins). A browser without the Navigation API lets a script
  leave the page. On the server, the preload refuses connections to other machines, and an allowed host is only
  followed to other allowed hosts. Programs on the same machine can still be reached: a local database has to be
  swapped with `modules`, which works in the Vite and Next.js that Klose starts, not with `command`.
- **What keeps others out.** The stage is logged in, so it answers only its own pages (`Sec-Fetch-Site`, else
  `Origin`; sockets too). Another site can open a page of the app but not read it, send to it, or frame it: only pages
  on this machine may.
- **Restarts.** A change to `env`, `modules`, `allow` or `command` starts the dev server again, one start at a time;
  a change of `port` needs `down` and `up`.
- **The bridge** is added to every page, so pointing, pins and recording work without a script tag.

## How Pages Lead to Each Other, and Recorded Flows

- **`server/flowGraph.js`** reads `{ routes, links, unread }` off the source without running it: links, `navigate`
  and `router.push`, redirects, form actions, through the components a page renders. A link in a shared menu is
  marked `menu`. **`server/links.js`** (pure) works on the result: `matchRoute`, `pathBetween`, `depths` (the map's
  layout) and `checkFlow` (a designed flow held against the code). The canvas gets it from `GET /api/flow-graph`.
- **Recording.** `preview/recorder.ts` runs in the page, through the bridge. It reports each press, choice and
  finished piece of typing with the element's label, and never the value of a password, one-time code, card or token field
  (`preview/secret.ts`; a field that was a password's once stays one). Pictures show dots there, and tokens are taken
  out of the address.
  The canvas takes a picture per screen; `server/recording.js` turns the events into cards.
- **`recorded`** on a node is `{ flow, name, at, start, steps, leaves? }`: which flow, which screen of it, where it
  started and every step up to this screen. **Live** on such a card resets its own world, opens `start` and plays
  the steps, waiting for the page to settle, or for the next one to load, after each; if an element isn't there it stops and says at which step.
  Playback is accepted by the bridge only on the stage: on an ordinary dev server it would press real buttons.

## Versions and the Agent's Comments

- **`server/variants.js`** (pure): `node.variants` is a list of `{ id, name?, note?, code, exportName?, chosen?, … }`.
  A version is drawn as a sketch of its own (`variantNode`, id `<node>--<variant>`), so the sandbox, the bundler and
  the trust record treat it like any other code. Keeping one replaces a sketch's code; on what is real already
  (`isReal`) it is marked `chosen` and handed to the agent, and goes with `klose variant built`.
- **`server/thread.js`** (pure): a comment has `by: 'agent'` when the agent made it, and `replies`. It is feedback
  only while the last word is the user's (`isFeedback`). `mergeShared` merges replies by id.

## Local Server

`server/http.js` is a small Node `http` server (no Express) that:
- Serves a REST API (`/api/projects`, `/api/projects/:id`, `/api/projects/:id/nodes[/…]`) backed by
  `server/store.js`, which reads/writes `.klose/projects/<id>.json` under the repo root.
- Serves `/api/theme`: the repo's `tailwind.config.*` theme (converted to Tailwind v4 `@theme`
  variables), its `@theme` blocks and its `:root` custom properties. The canvas posts this CSS into
  every preview sandbox before rendering, so sketches written against the repo's own class names
  render with the repo's own values.
- Listens on `127.0.0.1` only, refuses any request whose `Host` isn't a loopback name (DNS
  rebinding), refuses `/api` requests carrying a non-localhost `Origin` (including the sandbox's
  `null`), and requires `application/json` on writes so a cross-site "simple" form post can't
  reach it.
- Reports `{ ok, root, version, pid }` on `/api/health`, and `klose serve` records the same in
  `.klose/server.json`. `klose status` / `stop` / a second `serve` confirm against the live health
  endpoint, so a server another repo started on the same port is never mistaken for this one.
- Watches `.klose/projects/` and pushes an SSE `update` event on any change, so an open canvas tab
  live-refreshes when the agent writes a new sketch from a separate CLI invocation.
- Serves the pre-built canvas UI (`web/dist/`) as static files, with an SPA fallback to `index.html`.

The CLI (`bin/klose.js`) calls the same `server/store.js` functions directly for `project *`
subcommands — it doesn't need the server running to read/write project data, but the server's
directory watch means changes made either way show up live in the browser.

---

## What Jev Says About a Project

`server/insights.js` is the Jev-backed layer for a project's *own* content, next to
`server/componentIndex.js` for the repo's components. Same rules as there: opt-in on
`TYPESAFE_API_KEY`, explicit (a flag or a button, never on a save), metadata not source, every
answer written back into the project file so the canvas (over SSE) and the agent (over `klose
project get` / `klose feedback`) read the same thing, and the plain path intact on any error.

- **Sketch classification** (`server/classify.js`, `classifySketches`) asks the same role/kind
  questions a component gets, of a sketch's name, description and notes, and stores the answer on
  the node as `classification` keyed by a hash of what was sent. `sketchOverlaps` names the repo's
  classified primitives of the same kind when the sketch is itself a primitive: a second button in
  the making. `klose project classify`, `POST /api/projects/:id/classify`, and **Classify with
  Jev** in the toolbar's ⋯ menu; the frame's header shows the role and an `≈ Button` hint.
- **Feedback triage** (`server/triage.js`) asks, per open comment, what kind of change it is and
  how much work it is (two Choice questions, one request per sketch, batched), and stores the
  answer on the comment as `triage` keyed the same way. `klose feedback --triage`,
  `POST /api/feedback/triage`, the comment list's **Triage** button; `lib/feedback.js` adds a `↳ triage:`
  line to the copied text and a `triageSummaryLine` for the list. This is the one Jev feature that
  sends text the user wrote.
- **Token lint** (`server/lint.js`) is local first: `extractClasses` pulls class names out of a
  sketch's `className` attributes (strings, `cn(...)` arguments, template literals and their holes),
  `tokensFromCss` reads the repo's tokens off the same CSS `klose theme` renders previews with, and
  `findLiterals` keeps the stock palette colours, arbitrary values and stock radius/shadow steps
  that the repo has a token namespace for. With a key, one request offers each finding the tokens
  of its namespace (plus `none`) and the answer becomes a replacement class with Jev's probability.
  `klose project lint`, `GET /api/projects/:id/nodes/:nodeId/lint`, **Check it uses your tokens…** in the ⋯
  menu, and `lib/lintText.js` for the copied text.

## Flows (`klose flow`, `/klose-flow`)

A flow starts from what the user is trying to do instead of from a component: one project holding a
frame for every step of a user flow and every state of each step, which the user approves frame by
frame before anything is built.

- **Fields.** A flow frame is an ordinary sketch with `step` (1-based position), `state` (a short
  label: `default`, `loading`, `error`, …) and, once the user has ruled on it,
  `approval: { status: 'approved' | 'changes', at }`. `flowNodeProblem` in `server/storeCore.js`
  validates them on every write, in both stores.
- **An approval is of what was seen.** `settleApproval` (same file) drops a frame's approval when its
  `code` changes, unless the write brings a new verdict. Both stores call it from `updateNode` and
  `updateProject`, the canvas applies it to its own edits, and `mergeShared` drops an approval whose
  side did not supply the merged code. So `approved` always means "approved as it looks now".
- **`server/flow.js`** (pure, no filesystem): `planProblems` reports every problem with a plan at
  once; `planNodes` places the frames, one column per step, states stacked, from the default frame
  size; `flowStatus` reports each frame, `ready` (approved, not built, no open comments) and
  `blocked` (with the reason).
- **CLI.** `klose flow links`, `flow check` and `flow recorded` read the app (see “How Pages Lead to Each Other”), `flow create "<name>" @plan.json`, `flow status <project>`,
  `flow approve|unapprove <project> <nodeId|step:state>… | --all`. A project is named by id or exact
  name.
- **Canvas.** A frame with `step` shows a `2 · error` chip and an Approve / Changes control in its
  header (`components/Canvas/FlowApproval.tsx`); an approved frame gets a green border. The verdict
  is saved with the project like any other node field, so there is no flow endpoint: the agent
  reads it with `klose flow status`.
- **The skill** (`plugin/skills/klose-flow/SKILL.md`) has the agent confirm the steps and states,
  create the flow, wait, and then loop on `flow status`: address comments, build only `ready`
  frames, and wire the steps together once all are built.

## The Component Index

`server/scanner.js` walks the *host* repo and indexes its real components, so both the Components tab
and the agent can reuse what already exists instead of sketching a duplicate. It is a deliberately
dependency-free heuristic scanner (Klose ships zero runtime deps), not a TypeScript parser:

- **What it walks** — `.tsx`/`.jsx` files under the repo root, skipping the usual build and vendor
  directories (`node_modules`, `dist`, `.next`, `.klose`, `web`, …), files over 256 KB, and anything
  past a 6000-file ceiling (the result carries `truncated: true` when that ceiling is hit).
- **What it matches** — exported component declarations by regex (`export function Name`,
  `export const Name =`, `export class Name`, `export default Name`), plus each one's props and its
  leading doc comment. `async` components and names in an `export { Button, Card as Panel }` list count
  too, at their declaration, which is how shadcn/ui files are written; constants, contexts and
  re-exports in such a list don't. Props are read from inline types as well as named ones, and
  `VariantProps<typeof x>` becomes the options of the `cva()` call it names. A `.tsx` file with no JSX and no React import is skipped, so plain utilities
  typed `.tsx` don't pollute the index.
- **Previewability** — a component that imports anything but React, `lucide-react` or `recharts` is
  flagged rather than executed, since nothing else resolves inside the isolated sandbox.
- **Repo identity** — `repoInfo()` reads `.git/HEAD` and `.git/config` directly for the name, branch
  and remote shown on the Components tab's badge, so a global install always says which repo it is
  looking at.
- **Caching** — results are memoized per root for 4s (`force: true` bypasses it), which keeps the
  Components tab responsive without the agent ever seeing a stale index between CLI calls.

Three surfaces read it: `GET /api/components[?q=]` (the Components tab), `klose components [query]`
(what the `/klose` skill runs before it sketches), and `readComponentSource()` for the detail view —
which resolves the requested path and rejects anything escaping the repo root or not a source file.

---

## What Changed From the Original (Ceko) Version

The previous version of this codebase was a hosted SaaS: Supabase auth and Postgres storage, a
Vercel Edge Function proxying Google Gemini, and a sandboxed iframe that transpiled and ran
AI-generated code live in the browser. Auth, the cloud database, and the Gemini codegen pipeline
(blueprint generation, planning-mode chat, component editing, image generation, smart-parts
classification) have been removed, along with the asset/pattern library — those depended on a
server-side model call Klose no longer makes. The live-preview sandbox survived in simplified form
(no animation tracking, no AI-driven part classification — see `components/Runtime/`), now fed by
code the coding agent writes instead of a Gemini response; its element inspection was later revived
to power element-scoped comments. What else remains is the parts that
were never AI-dependent: the canvas's drag/resize/pan/undo mechanics, the project browser, and the
settings/theme system — now serving a much smaller, local-first tool.
