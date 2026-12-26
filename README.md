<div align="center">

# Klose

**The visual surface your coding agent is missing.**

A local, no-login design canvas that lives inside your coding agent. Sketch UI ideas as live
previews grounded in your project's *real* design system, point at the exact element that's wrong,
and let the agent build it into your repo — as a real file, on a real path.

<p>
  <img alt="License: AGPL-3.0" src="https://img.shields.io/badge/license-AGPL--3.0-blue.svg">
  <img alt="Local &amp; private" src="https://img.shields.io/badge/local-no%20login%20%C2%B7%20no%20cloud%20%C2%B7%20no%20API%20keys-0b7">
  <img alt="Node >= 18" src="https://img.shields.io/badge/node-%3E%3D18-informational">
</p>

<img src="docs/images/hero.png" alt="The Klose home page: a sketch with one button marked in red and a comment about it" width="920">

</div>

## Download

Klose is a small app that lives in your menu bar (macOS) or system tray (Windows). It needs no
Node install, finds every repo you use Claude Code in, and updates itself.

<p align="center">
  <a href="https://github.com/adityakarki99/OpenKlose/releases/latest/download/Klose-mac-apple-silicon.dmg"><img alt="Download for Mac (Apple Silicon)" src="https://img.shields.io/badge/Download_for_Mac-Apple_Silicon-111827?style=for-the-badge&logo=apple&logoColor=white"></a>&nbsp;
  <a href="https://github.com/adityakarki99/OpenKlose/releases/latest/download/Klose-mac-intel.dmg"><img alt="Download for Mac (Intel)" src="https://img.shields.io/badge/Download_for_Mac-Intel-111827?style=for-the-badge&logo=apple&logoColor=white"></a>&nbsp;
  <a href="https://github.com/adityakarki99/OpenKlose/releases/latest/download/Klose-windows-setup.exe"><img alt="Download for Windows" src="https://img.shields.io/badge/Download_for-Windows-111827?style=for-the-badge"></a>
</p>

Or paste one line into a terminal. It fetches the right build for your computer, checks it against
the release's checksums, installs it and opens it:

```bash
# macOS (Terminal)
curl -fsSL https://github.com/adityakarki99/OpenKlose/releases/latest/download/install.sh | sh
```

```powershell
# Windows (PowerShell)
irm https://github.com/adityakarki99/OpenKlose/releases/latest/download/install.ps1 | iex
```

The first launch walks you through setup in about a minute. Then open Claude Code in one of your
repos and try one of these:

| Try | What you get |
| :--- | :--- |
| `/klose audit every page against our design system` | One sketch per page: what is off-system, in which file and line, and what it should be. |
| `/klose audit the checkout page and what happens when the form fails` | Every state of that interaction side by side, so you can point at the exact element that is wrong. |
| `/klose ideate a notifications panel using only our existing components` | A new feature composed from the components you already have, in your tokens, checked before it is written. |

<details>
<summary>Which Mac do I have? And what if macOS won't open it?</summary>

Apple menu → **About This Mac**. A chip called *Apple M1*, *M2*, *M3*… is **Apple Silicon**; an
Intel processor is **Intel**. The terminal command picks the right one for you.

If a `.dmg` downloaded in the browser opens to *"Klose can't be checked for malicious software"*,
right-click **Klose.app → Open** once. The app is ad-hoc signed until there is a Developer ID
certificate; the terminal command verifies the download itself and skips that prompt. On Windows,
SmartScreen may ask once for the same reason — choose **More info → Run anyway**.

Already have Node and prefer the terminal for everything? See [Install](#install) below.

</details>

---

## Table of contents

- [Download](#download)

- [What is Klose?](#what-is-klose)
- [The loop](#the-loop-sketch--preview--comment--build)
- [What makes Klose different](#what-makes-klose-different)
- [Klose vs. a chat artifact](#klose-vs-a-chat-artifact)
- [Install](#install)
- [Guided walkthrough](#guided-walkthrough)
- [Use cases](#use-cases)
- [Features](#features)
- [CLI reference](#cli-reference)
- [How `/klose` works](#how-klose-works)
- [Architecture](#architecture)
- [FAQ & troubleshooting](#faq--troubleshooting)
- [Local development](#local-development-working-on-klose-itself)
- [Contributing](#contributing)
- [License](#license)

---

## What is Klose?

Coding agents are great at *building* UI, but the loop is clumsy: you describe a component in chat,
the agent writes a file, you run the app to see it, you describe a change, repeat. There's no shared
visual surface — no place to *see* an idea, arrange a few of them, and point at exactly what's wrong.

**Klose is that surface.** It installs into any repo as a `/klose` skill for
[Claude Code](https://claude.com/claude-code) and opens a local canvas in your browser where:

- component ideas live as **sketches** — rendered live previews, not just labeled boxes;
- every preview is **grounded in your project's real design system** (your Tailwind config, tokens,
  and existing components), so it looks like *your* app, not a generic template;
- you leave **comments** right on a design — or click a specific element to scope feedback to it —
  and copy that feedback straight back to the agent;
- when you're happy, the agent **builds the real component** into your source tree, and the sketch
  stays linked to the file it produced.

Klose has **no AI model of its own**. It's a visual scratchpad and a place to keep design notes; the
coding agent does the thinking and the building. That's why there's no login, no cloud backend, and
no API keys — everything is a local server and plain JSON files under `.klose/` in your repo.

---

## The loop: Sketch → Preview → Comment → Build

<div align="center">
<img src="docs/images/canvas.png" alt="The Klose canvas: sketches side by side, with numbered comments and one bar of tools at the bottom" width="900">
</div>

| Step | What happens |
| :--- | :--- |
| **1. Ideate** | Run `/klose`. The agent reads your repo's design system, searches your existing components for something to reuse, then talks through purpose, states, data, and interactions with you. |
| **2. Preview** | The settled design lands on the canvas as a **live, rendered mockup** — styled to your design system, not a generic default. |
| **3. Comment** | Leave feedback on a sketch, or **point at an exact element** in the preview. One click copies it back to the agent. Swap a colour or some padding yourself with **Style**. |
| **4. Build** | On your go-ahead, the agent writes the real component into your source tree and marks the sketch **built**, with the file path. |

The whole loop stays in your editor — no context-switching to a separate design tool, no copy-pasting
between apps, no re-explaining your design system every time.

---

## What makes Klose different

Seven things you don't get from generating a component in a chat window.

### 1. Element-scoped feedback — the loop nothing else closes

This is the wedge. Click the **target** button on a frame, then click the actual button in the live
preview. The agent receives the exact tag, text, classes and DOM path. "Make this bigger" becomes
unambiguous — no more *"the CTA in the pricing card, third one down."* **Copy for agent** formats it,
you paste it, the agent acts, and the comments it handled get cleared.

### 2. Grounded in *your* design system, not a generic one

Before it sketches anything, the `/klose` skill makes the agent read your `tailwind.config.*`, your
`:root` custom properties, your `components/ui`, plus the per-project **design-system notes** and
**project brief** you pinned. The preview looks like your app because it was written against your
tokens — so "does this match our product?" is answered on the canvas, not in PR review.

### 3. Reuse before you build — enforced

`npx klose components <query>` indexes every exported `.tsx`/`.jsx` component in the repo with its
props, file path, and doc comment, and the skill makes the agent search it **before** sketching. A
chat window has no idea your `<Button>` already exists, so it cheerfully hands you a fourth one.

### 4. Sketches stay linked to real code

A sketch carries a status — amber **sketch**, green **built** with the file path it produced. That's
a lifecycle a one-off generated component doesn't have. Leave a comment on a *built* node and the
agent edits the real file and re-previews it. The canvas keeps pointing at your source tree instead
of becoming a dead end you copy-paste out of.

### 5. A board, not a conversation

Chat is linear — one component at a time, buried in scrollback. Klose is an infinite canvas: three
variants of a card side by side, a whole sign-up flow left to right, all four edge states
(empty / loading / error / success) visible at once. Composition is something you *see*, and a
transcript can't show it to you.

### 6. Local, private, versionable, keyless

Plain JSON under `.klose/projects/`. Commit it as design history or `.gitignore` it — your call. No
login, no cloud, no API keys; Klose ships no model at all, because your agent is the intelligence.
Screenshots are captured inside the sandbox, so nothing leaves your machine. If you can't paste your
product's UI into a hosted tool, that isn't a nice-to-have — it's the whole thing.

### 7. No context-switch, no re-explaining

The design conversation happens in the same session that already has your repo loaded. You never
re-describe your design system, and the thing that designed it is the thing that writes the file.

---

## Klose vs. a chat artifact

Generating a component in a chat window (a Claude artifact, or any similar preview pane) and using
Klose solve different halves of the problem. A chat artifact is a place to **generate something to
look at**. Klose is a place to **decide what to build, in the repo you're building it in**.

| | Chat artifact | **Klose** |
| :--- | :--- | :--- |
| **Styling** | Generic defaults the model invents | **Your** Tailwind config, tokens, and conventions |
| **Knows your components** | No | Yes — a searchable index the agent must check first |
| **Feedback precision** | Describe it in prose | **Click the element**; agent gets tag, text, classes, DOM path |
| **Layout** | One thing at a time, linear | Infinite board — variants, flows, and edge states side by side |
| **After the build** | Dead end; you copy-paste out | Sketch stays linked to its file; comments re-edit the real component |
| **Where it runs** | Hosted | Your machine; JSON in your repo |
| **Design history** | Chat scrollback | Committed files you can diff and review |

### Where a chat artifact is genuinely better

Worth being straight about, because the pitch is stronger without overclaiming:

- **Zero setup, no repo needed.** Artifacts work from nothing. Klose wants Node ≥ 18, an install, and
  a repo worth grounding in.
- **Sharing.** An artifact is a URL you send to your PM. Klose is `localhost` by default; a
  shared canvas (`klose share`) is a link too, but one project at a time and no multiplayer
  cursors. "Async handoff" there means the comments they leave reach the agent.
- **A model is included.** An artifact iterates from a blank prompt on its own. Klose is deliberately
  inert without an agent driving it.
- **Preview fidelity depends on your stack.** In an Expo (expo-router), Next.js or Vite + React repo, a
  sketch is written into the repo and drawn by your own dev server, so it imports and composes your
  real components, inside your providers, and a **built** card renders the real file. That is set up
  for you by default (`klose harness auto off` and `klose harness sketches sandbox` turn it off).
  Anywhere else (another framework, a shared or hosted canvas, the dev server stopped) a sketch is a
  self-contained sandboxed snippet: a faithful *restatement* in your tokens, not your component tree
  running, and a sketch that imports repo modules shows its last snapshot and says what it needs.

**The one-line version:** a chat artifact shows you a beautiful component. Klose shows you *your*
component — next to the other five you're considering, in your tokens, reusing what you already
built, with a comment pinned to the exact element that's wrong, and a path to a real file in your
repo.

---

## Install

**The desktop app** (macOS and Windows) is the easiest way in: it puts Klose in your menu bar or
system tray, bundles everything it needs (no Node install required), walks you through setup on
first launch, and keeps itself up to date. The buttons and one-line installers are under
[Download](#download) at the top; [apps/desktop](apps/desktop/README.md) explains how it works and
what the install scripts do.

**Once for the whole machine, from the terminal.** Klose isn't on npm yet, so the first command builds
it from GitHub into a `klose-<version>.tgz` in the current folder, and the second installs that file:

```bash
npm pack github:adityakarki99/OpenKlose
npm install -g ./klose-*.tgz       # on Windows, write the file's full name
klose setup
```

`klose setup` installs `/klose` for every repo, starts the hub, puts Klose in the macOS menu bar, and
opens a short welcome page where you check which repos it found and choose whether it starts at login.
It's safe to run again; anything already done is left as it is. The welcome page lives at
`http://localhost:<port>/welcome` on the hub (the hub's home page sends you there until setup is
finished or skipped), and its **Setup** button runs it again.

**Or as a Claude Code plugin**, which gives every repo the `/klose` skills without writing a file
into any of them. Inside Claude Code:

```
/plugin install klose --marketplace adityakarki99/OpenKlose
```

(Claude Code 2.1.275 or later. Older versions take it in two steps: `/plugin marketplace add
adityakarki99/OpenKlose`, then `/plugin install klose@openklose`.) The plugin carries only the
skills; the canvas and its CLI are still the `klose` npm package, so install that once with
install it with the first two commands above, and the skill does the rest.
The skills run as `/klose:klose`, `/klose:klose-flow`, `/klose:klose-map`, `/klose:klose-update` and `/klose:klose-cleanup`, and Claude
Code keeps them current through `/plugin marketplace update openklose`. If you also `klose init` a
repo, pass `--no-skills` so it doesn't get a second copy.

**Or nothing at all: the hosted canvas.** Open
[klosegrid.com/canvas](https://www.klosegrid.com/canvas/) in Chrome or Edge,
click **Choose the repo folder**, and pick the repo. That is the whole install. The page reads and
writes `.klose/` in the folder you picked, the same files the agent's CLI writes, so a sketch the
agent adds shows up within a second or two, and the browser remembers the folder so next time it is
one click. Close the tab when you are done: there is no process to stop and nothing to update. The
skill still needs the `klose` CLI (installed for the machine or in the repo, as above and below); `npx klose status`
then reports that the hosted canvas has the repo open. What stays with the CLI, since a web page
can't scan or run anything: the component index, Jev, the token check and "Export to repo"
(`npx klose project export`). Firefox and Safari can't open a folder from a web page; there, run
`npx klose serve --open` instead.

<a href="docs/videos/hosted-canvas-demo.mp4"><img src="docs/videos/hosted-canvas-demo.png" alt="Watch the hosted canvas demo: OnCue's sketches on the canvas, with no server" width="720"></a>

*[Watch the hosted canvas in a minute and a half](docs/videos/hosted-canvas-demo.mp4)* (made by `scripts/demo-video/run.sh`).

**Or, when the agent isn't on your machine: a shared canvas.** An agent in a cloud session
(Claude Code on the web, Codex, Devin, a CI job) can't show you `localhost`. It runs
`npx klose share <projectId>` instead and hands you a link like
`https://www.klosegrid.com/canvas/#/s/<id>/<key>`. Open it in any browser, on any device: the
sketches render live in your repo's tokens, you comment on the exact element, and the comments
reach the agent on its next `npx klose feedback`. The project is encrypted in the agent's checkout
with a key that lives only in the link (after the `#`, which browsers never send), so the share
host stores ciphertext it can't read. Anyone with the link can view and comment; shares expire a
month after the last change. The `/klose` skill does this on its own when it finds itself somewhere
remote. See `klose help share`.

**Or per repo**, from the root of the repo you want to design in:

```bash
npm install -D github:adityakarki99/OpenKlose    # npm builds the canvas as part of the install
npx klose init                                   # runs the copy that was just installed
```

`klose init` installs the `/klose`, `/klose-flow`, `/klose-map`, `/klose-update`, and `/klose-cleanup` skills into
`.claude/skills/`, creates local storage at `.klose/` (seeded with a demo sketch so the canvas isn't
empty), and then tells you what it found in your repo:

```
Klose 0.2.0 is set up in /code/acme-web

  ✓ Skills       /klose, /klose-cleanup, /klose-flow, /klose-map, /klose-update → .claude/skills/
  ✓ Storage      .klose/ (with a demo project, so the canvas isn't empty)

What Klose found in this repo
  ✓ Tailwind config tailwind.config.ts (18 tokens)
  ✓ CSS tokens      app/globals.css (34 tokens)
  ✓ Components      23 exported components (components/ui, app/(marketing), …)

Sketches in .klose/projects/ are plain JSON and will be committed with the repo as design
history. To keep them local instead, run: npx klose init --ignore-projects

Next: in Claude Code, try one of
  /klose audit every page against our design system
  /klose audit the checkout page and what happens when the form fails
  /klose ideate a notifications panel using only our existing components
```

Then, in Claude Code:

```
/klose a pricing card for our billing page
```

The skill starts the canvas for you. To run it yourself:

```bash
npx klose serve --open        # foreground; Ctrl-C to stop
npx klose serve --detach      # background; stop with `npx klose stop`
```

Run from a subfolder, every command still acts on the repo root (the nearest parent with a `.klose/`
or `.git`). Running `serve` when the canvas is already up just tells you where it is, and if port
5171 is taken by something else, the next free port is used.

> **Requirements:** Node.js ≥ 18. Klose runs entirely on your machine — no account, no cloud service,
> no API keys. The server listens on `127.0.0.1` only.

Optional flags for `klose init`:

```bash
npx klose init --no-demo          # skip the demo project
npx klose init --ignore-projects  # keep sketches out of git
npx klose init --wire-claude-md   # add a short note to CLAUDE.md so the agent suggests /klose on its own
```

Later, `npx klose update` upgrades the package and refreshes the installed skill files in one step
(skills you've edited are left alone — `--force` replaces them and keeps a `.bak`), and
`npx klose cleanup` clears out sketches already built into real files and empty projects (dry run by
default — pass `--yes` to apply). `npx klose help` lists everything.

---

## Guided walkthrough

A first run, end to end.

### 1. Install and initialize

```bash
npm install -D github:adityakarki99/OpenKlose
npx klose init
```

You'll get the `/klose`, `/klose-flow`, `/klose-map`, `/klose-update` and `/klose-cleanup` skills in `.claude/skills/`, a
`.klose/projects/` folder holding a demo project, and a short report of the design tokens and
components Klose found. If `/klose` doesn't show up in Claude Code's command list, restart Claude
Code.

### 2. Open Klose and pick a project

Run `/klose` in Claude Code (or `npx klose serve --open`). The home screen explains the loop and lets
you create or open a project. Projects are just workspaces — one per feature, screen, or exploration.

<div align="center">
<img src="docs/images/projects.png" alt="The Files page: each canvas with its sketches, comments and whether it is exported to the repo" width="820">
</div>

### 3. Ideate — and a sketch appears

Tell the agent what you want ("a pricing card for our billing page"). It reads your design system,
searches your existing components for something to reuse, asks a couple of focused questions, then
writes a **live preview** onto the canvas. Every sketch carries a status, **sketch** (an
idea) or, in green, **built** (a real file exists) — plus its description and any notes the agent should
keep in mind.

### 4. Leave feedback

Press **Comment** in the bar at the bottom (or **C**), click the button or heading that is wrong, and
say what should change in the box that opens beside it. Click a sketch's empty space to comment on
the whole sketch. Each comment is **New** until you hand it to the agent: run `/klose` and it reads
open comments straight from the repo, or press **Copy for agent** in the same bar and paste them into
the chat, which marks them **Sent**. When the agent addresses one it runs `klose resolve`, and the canvas badges the
sketch it changed, tells you what happened, and moves the comment to **Resolved** with the agent's
note. Reopen it if the fix isn't right.

<div align="center">
<img src="docs/images/inspector.png" alt="A button in a sketch marked in red, joined by a line to the box where its comment is written" width="900">
</div>

### 5. Build it for real

When you say "build it," the agent writes the actual component into your repo — following the design
system it read, using your real import paths and conventions — then marks the sketch **built** with
the file path. The sketch on the canvas now points at real code, and further comments on it edit that
file.

---

## Use cases

Klose fits anywhere you'd otherwise jump between chat, a design tool, and your editor. The three
things people ask for most often, each a prompt the `/klose` skill knows how to carry out:

| | Ask | What the agent does |
| :--- | :--- | :--- |
| **1** | `/klose audit every page against our design system` | Finds the app's pages, runs `klose lint` over their source (every stock palette colour, arbitrary value and stock radius/shadow step where your repo has a token, with file and line), reads each page for what lint can't see (a hand-rolled button where `<Button>` exists, missing states), and puts one sketch per page on the canvas: the findings in its notes, the page as it *should* look in its preview. Your comments are the fix list. |
| **2** | `/klose audit the checkout page and what happens when the form fails` | The same for one page, with the interaction opened up: one sketch per state (initial, in progress, validation error, server error, success, empty) left to right, so the states the code doesn't handle stand out and you can point at the exact element that is wrong. |
| **3** | `/klose ideate a notifications panel using only our existing components` | The normal loop with the constraint made explicit: search the component index first and name what it will build from, compose the sketch from those parts in your tokens, keep the token check clean, and import those same components in the build. A feature that needs a new primitive gets it proposed as its own sketch, not slipped in. |

More ways people use it:

**Building & iterating**
- **New component from scratch** — "a notification toast with success/error variants." See it before
  it's written; adjust; then build.
- **Redesign an existing component** — drop your current component's look on the canvas, describe the
  new direction, compare side by side, then have the agent restyle the real file.
- **Explore variations** — spin up three takes on the same card (compact / spacious / bordered) as
  separate sketches and pick the winner before any code is written.
- **Iterate on a built component** — a sketch stays linked to its file. Leave a comment, and the
  agent edits the real component and re-previews.

**Whole screens & flows**
- **Prototype a screen** — lay out a header, a stat row, a table, and an empty state as sketches on
  one board to feel the composition before building any of it.
- **Design a multi-step flow** — one sketch per step (sign-up → verify → welcome), arranged left to
  right, so the whole journey is visible at once.
- **Cover the edge states** — empty, loading, error, and success states as their own sketches, so the
  states you usually forget get designed on purpose.

**Design systems & consistency**
- **Onboard a design system** — pin your tokens and conventions in the project's design-system notes;
  every sketch and every build the agent produces respects them.
- **Keep new work on-brand** — because previews are grounded in your real config, "does this match our
  app?" is answered on the canvas, not after the PR.
- **Build a visual reference** — a project full of your team's approved patterns, each a live preview,
  as a living style reference you can point new teammates at.

**Review & collaboration**
- **Element-precise design review** — click the exact button that's too small and comment on *it*,
  instead of writing "the CTA in the pricing card, third one down."
- **Async handoff** — leave a stack of comments on a sketch and hand the "Copy for agent" text to a
  teammate (or your own agent later) to act on.
- **Turn a reference into a component** — describe a screenshot or a site you like; the agent proposes
  a sketch grounded in *your* system, then builds it.

**Responsiveness & polish**
- **Eyeball layouts** — resize a sketch on the canvas to sanity-check how a component holds up at
  different widths before committing to it.
- **Quick "what if"** — try a bolder color or a tighter density as a throwaway sketch; keep it or
  delete it, no code touched.

---

## Features

### Your app's real pages, safely

Press **Pages** in the bar. Klose starts your own app (Vite or Next.js) and puts any page of it on the
board, live: click through it, fill in its forms, point at something and say "make this better".

It runs on a **stage**: whatever the app reaches for outside itself (its API, its login, email,
payments) is answered by stand-ins from `klose.stage/stage.json`, which your agent writes and you can
read. Requests nobody answers are refused and listed, and so are pictures and scripts from other
sites until you allow their host, so nothing real is changed or sent while you play with it. Lists in the stand-in data behave like an API: create something and it is there on the
next page. The same page can be shown in another state, such as empty or signed out.

The stage runs your code on your machine, just as `npm run dev` does. It keeps the app's requests to
other machines in; a program on your own machine, such as a local database, can still be reached.

### Flows: read, recorded or described

- **Read from the code.** `klose map` lays the pages out in the order one gets to them. Select one and
  arrows show where it leads and what is pressed to get there.
- **Recorded.** Select a page, press **Record a flow** and use the app. Every screen becomes a linked
  card with a picture; **Live** plays the steps up to it again, in the real app. What is typed into
  password, card and code fields is never kept, in the steps or in the pictures.
- **Described.** `/klose-flow` turns a description into frames for every step and state, and checks
  them against the pages and links that exist.

### Versions side by side, and an agent that answers

Ask for options and they come as **tabs on the same card**: flip through A, B and C, comment on any of
them, keep one. On something that is built already, the one you pick goes to your agent to build.

The agent can also leave comments of its own, on the element it changed, saying what and why. Answer
right there; your answer goes back with the next **Copy for agent**.

### Change styles with your tokens

Small visual changes don't need the agent. Press **Style** in the bar at the bottom (or **S**) and
click what you want to change. Colours are dots, sizes are sliders from less to more, and weight and
alignment are buttons. Pointing at a choice shows it on the element; clicking, or letting go of the
slider, keeps it. Every choice is one of **your repo's tokens** where it has them, is saved in the
sketch's code, and undoes like any other edit. **Put it back** undoes everything since you clicked.

The panel starts with what people change on that kind of element. The rest, and how it looks under the
pointer or on wider screens, is under **More options**. The path at the top (`Section › Row › Button`)
moves to what is around it; hovering a step outlines it first. When a background changes, its hover
colour and the text colour your tokens pair with it (`primary` and `primary-foreground`) change too.

No AI model is called. Klose changes a class only where the sketch's code writes it for that element.
When it can't be sure, for example because a component draws the element or the class comes from a
variable, it says so, and offers what is around it or a comment for the agent. Colours are only ever
your tokens; Tailwind's own steps are offered for spacing, and for radius, shadow and type where your
repo defines none. Built cards and live pages can't be styled here, because they show your real
files, which the agent edits.

### Find components to reuse

On a sketch in a local canvas, open **More actions → Find components to reuse**. Klose reads the sketch source and compares its direct JSX imports with the current repo's component index. It shows indexed imports with their source paths, local definitions, and possible repo equivalents for inline controls such as `<button>`.

The check is read-only and does not call an AI model. Suggestions use component names, not visual similarity. An unverified import may still be valid: custom aliases, barrel re-exports, indirect runtime uses, and components missing from the index are not resolved. The check does not inspect URL-only previews or built-file cards.

### Live, grounded previews

Sketches render **real component code** (written by the agent) inside a sandboxed iframe, styled with
your design system — so a preview looks like it belongs in your app. A sketch doesn't *need* code to
be useful, but when it has it, you see the actual thing, interactive.

### Resize, screenshot, and read the code

Drag any frame handle to resize a sketch — edges snap to the grid, **Shift** on a corner keeps the
ratio, **Alt** ignores the grid, and a live readout shows the exact size. A small size panel floats
off the selected sketch's top-left corner with exact width and height, common sizes by name (Phone, Tablet,
Desktop, Card) and **Fit**, which snaps the frame to the size its preview actually wants. Name,
description and notes live under **Name and notes…** in the toolbar's ⋯ menu.

A new sketch (**N**) starts as a description: say what it should be, press **Copy for agent to draw**
and paste that into your agent.

**Screenshot** in the toolbar saves a 2× PNG of the preview (**Copy as a picture** in the ⋯ menu,
or **Alt** with the button, copies it instead) — taken inside the sandbox, so nothing leaves your machine. **Code** flips
the frame to the preview's source: the exact code the sandbox renders, with a copy button.

### Comments & "Copy for agent"

<div align="center">
<img src="docs/images/comments.png" alt="The list of every open comment on the canvas, beside the sketches they belong to" width="900">
</div>

Comments stay where they were made: each is a numbered **pin** on its element, or on the frame's edge
when it is about the whole sketch. Click a pin to read it in place. The comment count in the bar opens
the full list, by sketch, with the ones the agent has resolved and its notes at the end.

**Copy for agent** in the bar formats the comments, with names and IDs, into a block you paste into
your agent. It carries only the comments the agent hasn't had yet and marks them **Sent**; with nothing
new, it copies everything still open once more. Each comment also has its own **Copy**, and each sketch
in the list one for all of its comments. The agent resolves what it fixes (`klose resolve`), and those
stop being copied. A half-written comment stays with its sketch while you look at another.

### Canvas navigation

⌘/Ctrl + scroll (or a trackpad pinch) zooms at the pointer; ⌘ + / ⌘ − / ⌘ 0 step and reset; ⇧1 fits
every sketch and ⇧2 the selected one. The zoom bar in the corner does the same, and a minimap appears
once there's more than one sketch. With a sketch selected, arrows nudge it, **C** starts a comment,
**S** opens Style, ⌘D duplicates and Delete removes it (with **Undo** in the toast). Press **?** for the full list.

### Element-scoped comments

Press **Comment** or **C**, then click an element in any sketch. The box that opens beside it is joined
to it by a red line, and the agent gets the exact tag, text, classes and DOM path, so "make this
bigger" is unambiguous. Clicked the wrong thing? Click another element and the box moves to it with
what you wrote; ✕ on the element makes the comment about the whole sketch. **Style** in the same box
swaps to changing that element yourself, with your tokens.

A comment can name other elements too: "move this into **@div**". Type **@** and click the one you mean,
in this sketch or any other. Each name is a real reference, outlined on the canvas and handed to the agent
with its own tag, text, classes and path. A box is usually covered by what is in it, so click anything
inside and pick the box from the path under the text (`div › section › h2`); hovering a step outlines it
first. Click a name in an open comment to go to its element. Replies work the same way.

### Grounded in your design system

<div align="center">
<img src="docs/images/context.png" alt="The project context and design-system notes panel" width="820">
</div>

Each project keeps free-text **design-system notes** and a **project brief**. Combined with the repo
files the agent reads (Tailwind config, token files, existing components), every preview and every
build speaks your design language.

### Find & reuse existing components

<div align="center">
<img src="docs/images/components.png" alt="The Components page: a searchable list of the repo's real components" width="900">
</div>

The **Components** tab indexes your repo's *real* components — every exported `.tsx`/`.jsx` component,
with its props, file path, and doc comment — so you can search what already exists before building
something new. A repo badge (name, branch, path) shows exactly *which* project you're looking at, so a
global install stays unambiguous. Click a component to see its props, a copy-paste import, its full
source, and a **live preview** rendered in an isolated sandbox (best-effort — self-contained components
render; ones that import repo-local modules are flagged instead). **Add to canvas** drops it onto any
project's board as a *built* node linking the real file, so found components sit alongside your sketches.

<div align="center">
<img src="docs/images/components-detail.png" alt="A component's details: Add to canvas, a live preview, its import line and its props" width="900">
</div>

The agent uses the same index. Before it sketches anything, `/klose` runs `npx klose components <query>`
to check for a component it can reuse or extend — and the detail view's **"Copy for agent"** hands it a
ready-made reuse note.

### Local, private, multi-project

No login, no cloud, no keys. Projects are plain JSON under `.klose/projects/` in your repo — commit
them as design history or `.gitignore` them; your call. Manage as many projects as you like.

### Klose files: many per repo, exported as planning docs

A repo can hold as many canvases as you like. The **Files** page lists them like files — sketches,
how many are built, pending comments, and whether each one's copy in the repo is up to date — and
the canvas keeps the ones you have open as tabs.

**Export to repo** (the button, `⌘S` / `Ctrl+S` on a canvas, or `klose project export <id>`) writes
the file into `docs/klose/<name>/`: a `README.md` with every sketch's description, notes, status
and pending feedback, plus one `.tsx` per sketch holding its preview code. Commit that folder and
the plan travels with the code — readable in review, and something the agent can be pointed at later
("build the sketches in `docs/klose/billing/`"). Klose tracks each file as **Exported**, **Changed**
(the canvas moved on since the last export) or not in the repo yet; rearranging sketches on the board
doesn't count as a change. Exported sketches are marked so your type-checker, linter and Klose's own
component index skip them.

### One hub for every repo

Running a canvas per repo gets old when you work in several. `klose hub` runs **one** canvas for
the whole machine and finds your repos by itself:

```bash
klose setup                # once: /klose for every repo, the hub, the menu bar, a welcome page
```

That needs `klose` [installed for the whole machine](#install). It is the same as running these two yourself:

```bash
klose init --global        # install the /klose skill for every repo (~/.claude/skills)
klose hub --detach --open  # one canvas for every repo; stop with `klose hub stop`
```

The hub's home page lists every repo that has a Claude Code session open (with a dot showing
whether the agent is working or idle) and the ones you used recently, each with its Klose files,
sketches and comments still waiting for the agent. Open one and you're on that repo's canvas at
`/r/<id>/…`; the navbar's repo switcher (`⌘K`) jumps between them.

How it knows: Claude Code already records its sessions in `~/.claude/sessions` and its
transcripts in `~/.claude/projects`. The hub only **reads** those. It writes its own bookkeeping to
`~/.klose/`, and a repo's `.klose/` the first time you sketch there — never before, so a repo you
only looked at stays untouched. Nothing is installed in any repo, and it still listens on
`127.0.0.1` only.

While the hub is up, `klose status` and `klose serve` inside any repo point at it instead of
starting a second server, so `/klose` works in a repo that has never seen `klose init`. A repo the
hub hasn't noticed (no agent has been there) can be listed with `klose hub add`. Per-repo
`klose serve` keeps working exactly as before if you'd rather not run a hub.

### In the menu bar (macOS)

```bash
npx klose tray        # starts the hub if needed, then puts Klose in the menu bar
```

The icon carries a dot: **blue** while an agent is working, **amber** when comments are waiting in a
repo no agent is busy in — feedback someone has to hand over. Click it for a popover of your repos
(agents first, with their waiting comments); clicking a repo opens its canvas in your browser.
Right-click for **Open Canvas**, **Start at Login** and **Quit**.

The app is a thin shell around the hub: everything it shows comes from the hub's `/tray` page and
`/api/tray`, and it restarts the hub if it finds it down. It ships as one Objective-C file and is
compiled on your machine the first time you run `klose tray` (a few seconds; needs Apple's command
line tools — `xcode-select --install`). **Start at Login** adds a LaunchAgent at
`~/Library/LaunchAgents/dev.klose.tray.plist`; turning it off removes it. `npx klose tray stop`
quits the app and leaves the hub running.

macOS only for now. On other platforms the same popover is a page — `http://localhost:<port>/tray`
on the hub — and the hub itself works everywhere.

---

## CLI reference

Everything the `/klose` skill does is a plain CLI call you can run yourself. `klose help <command>`
shows each command's options.

```
klose setup [--no-open] [--no-tray] [--port=N]     Set up every repo on this machine and open the welcome page
klose init [--no-demo] [--ignore-projects] [--wire-claude-md] [--force] [--no-skills] [--here]
                                                  Install the klose skills and local storage in this repo
                                                  (--no-skills when /klose comes from the plugin)
klose serve [--port=N] [--open] [--detach]        Start this repo's canvas (default port 5171)
klose status [--port=N] [--json]                  Check whether this repo's canvas is running
klose stop                                        Stop this repo's canvas
klose hub [--port=N] [--open] [--detach]          Start one canvas for every repo on this machine
klose hub status [--json]                         Whether the hub is running, and the repos it sees
klose hub stop                                    Stop the hub
klose hub add [path]                              List a repo the hub hasn't noticed (default: this one)
klose init --global                               Install the klose skills for every repo (~/.claude/skills)
klose tray [--open]                               macOS: put the hub in the menu bar (starts the hub if needed)
klose tray status [--json]                        Whether the menu bar app and the hub are running
klose tray stop                                   Quit the menu bar app (the hub keeps running)
klose update [--force]                            Upgrade the klose package and refresh installed skill files
klose cleanup [--built] [--empty-projects] [--yes]   Remove built sketches / empty projects (dry run unless --yes)
klose components [query] [--json]                 Search the repo's real components (name, file, props)
klose components "<need>" --rank [--top=N] [--json]   Rank components by fit using Jev (optional, needs TYPESAFE_API_KEY)
klose components "<need>" --rank --all-repos      The same, across every repo the hub knows
klose components --classify [--json]              Have Jev label each component's role and kind (cached per machine)
klose theme [--json | --css]                      Show the design tokens previews are rendered with
klose lint <file|folder>... [--jev] [--json]      Audit real source files: literal colours, radii and shadows where the repo has a token, with lines
klose harness auto [on|off]                       Real components on built cards through your dev server: on by default, set up automatically
klose harness sketches [real|sandbox]             Draw sketches with your own bundler and real imports (the default), or only in the sandbox
klose harness accept <project> [<id>|--all]       Let a sketch whose code came from elsewhere (a shared canvas, a pulled file) run in your app
klose harness init | sync                         Set the harness up by hand, or regenerate its component registry and sketch files
klose comment add <id> <nodeId> "<text>" [--on="<its text>"]   A comment by the agent, on an element or the whole sketch
klose comment reply <id> <nodeId> <commentId> "<text>"   Answer a comment without resolving it
klose variant add|update|remove|list|keep|built <id> <nodeId> …   Versions of a design as tabs on its card
klose stage up | status | down | reset            Run the real app for the canvas with stand-ins (klose.stage/stage.json)
klose stage requests [--refused]                  What the app asked for and who answered; --refused: what still needs a stand-in
klose routes [--json]                             List the app's routes (expo-router, Next.js, React Router)
klose map [--dev-server=URL] [--param id=42]      Put every page on the canvas as a live card; /klose-map adds each route's states
klose project list                                List projects
klose project create <name>                       Create a project
klose project get <id>                            Read a project (nodes, comments, notes)
klose project update <id> <json|@file.json>       Merge fields into a project
klose project delete <id>                         Delete a project
klose project add-node <id> <json|@file.json>     Add a sketch node to a project's canvas
klose project update-node <id> <nodeId> <json|@file.json>   Update a sketch node (its code, comments, or mark it built)
klose project export <id> [--out=<dir>] [--json]  Export a project into the repo as files (README + one .tsx per sketch)
klose feedback [--project=<id>] [--all]           Read open feedback as structured JSON (--all adds resolved)
klose feedback --triage [--project=<id>]          The same, after Jev says what each comment asks for and how much work it is
klose project lint <id> <nodeId> [--no-jev]       Literal colours/radii/shadows in a sketch's preview where the repo has a token
klose project classify <id> [--force]             Ask Jev what each sketch is, and which repo primitives it looks like a copy of
klose resolve <id> <nodeId> [commentId...] [--note=…]   Mark comments addressed (all open ones if no ids)
klose flow create "<name>" @plan.json             Lay a user flow out: one sketch per step and state, steps left to right
klose flow status <project> [--json]              Each frame's approval, open comments and built file; what is ready to build, what is blocked
klose flow approve|unapprove <project> <nodeId|step:state>... | --all   Record (or take back) the user's approval from the terminal
klose flow links [<page> [<page>]] [--json]       How the app's pages lead to each other, read off its source
klose flow check <project> [--json]               Whether a flow's steps and the ways between them exist in the app
klose flow recorded [<project>] [--json]          The flows recorded on the canvas: every screen and what was done on it
klose share <id> [--host=<url>]                   Put the project at a link the user opens anywhere (for an agent
                                                  the user's browser can't reach); the project then syncs on its own
klose share list | pull | push | join <link> | leave <id>   The shares of this checkout, one sync round, attach a link made elsewhere
```

Any `<json>` argument can instead be `@path/to/file.json` — handy for a sketch's multi-line preview
`code`, which is painful to pass as a shell argument.

---

## How `/klose` works

The `/klose` skill (installed at `.claude/skills/klose/SKILL.md`, or loaded from the Klose plugin
as `/klose:klose`) tells the agent to:

1. **Ensure the local server is running** and share the canvas URL.
2. **Pick or create a project**, and check its sketches for pending comments to address.
3. **Read your real design system** — Tailwind config, CSS custom properties, existing components —
   rather than inventing generic tokens.
4. **Search the component index first** (`klose components <query>`) and reuse or extend what already
   exists instead of sketching a duplicate.
5. **Ideate with you** in chat, using that context.
6. **Write the sketch to the canvas** with live-preview code grounded in step 3.
7. **Build the real component** on confirmation, then mark the sketch built with its file path.

The skill also spells out the three most common starting points — audit every page, audit one page
and an interaction, ideate a feature from existing components — as variations of that loop, so
"audit" means the same thing whoever asks (see [Use cases](#use-cases)).

It's all driven through the CLI above, so nothing is a black box — you can inspect or script any of it.

---

## Architecture

```
your-repo/
├── .claude/skills/klose/SKILL.md   The /klose skill (copied in by `klose init`)
└── .klose/
    ├── projects/<id>.json          One JSON file per project — sketches, comments, design notes
    ├── skills.json                 Hashes of the installed skills, so updates don't clobber your edits
    └── server.json                 Where this repo's canvas is running (git-ignored)

klose package (also the plugin marketplace)
├── .claude-plugin/marketplace.json   The catalog: one plugin, "klose", sourced from ./plugin
├── bin/klose.js         CLI (init / serve / status / stop / project * / ...)
├── server/store.js      File-based project storage over .klose/projects/*.json
├── server/storeCore.js  The store's pure parts (ids, placement, the demo sketch), shared with the hosted canvas
├── server/http.js       Local HTTP server: REST API + SSE live-refresh + serves the built canvas UI
├── server/theme.js      Reads the repo's design tokens for the preview sandbox
├── server/themeParse.js The token parsing itself, shared with the hosted canvas
├── server/scanner.js    Indexes the repo's real components
├── lib/folderStore.js   The same store over a folder the browser was given (the hosted canvas)
├── lib/folderSession.ts Opening and remembering that folder (File System Access API)
├── server/shareCore.js  A shared canvas: encryption, three-way merge and sync, shared by the CLI and the page
├── server/share.js      The CLI's side of it: .klose/shares/, `klose share`, the sync around commands
├── lib/shareSession.ts  The page's side: a share link opened as an in-memory folder that syncs
├── plugin/              The Claude Code plugin: what `/plugin install klose` clones
│   ├── .claude-plugin/plugin.json   Name, version, metadata
│   └── skills/klose/    Source of the skill — the plugin loads it here, klose init copies it
└── web/               The canvas UI (React + Vite): built to web/dist for the server and the
                       package, and by `npm run build:static` to web/static as the hosted canvas
                       (served at klosegrid.com/canvas)
```

The hosted canvas is the same UI with no process behind it: `lib/mode.ts` is set at build time, and
the services (`services/*.ts`) answer from `lib/folderBackend.ts`, which reads and writes `.klose/`
through the folder handle instead of calling the API. Live refresh (`lib/changeSource.ts`) is
server-sent events on a server and a look at the project files' timestamps every second or two on
the hosted canvas.

The canvas UI has no AI dependency — it's a projects list and an infinite board of
draggable/resizable sketch nodes, persisted through the local server's REST API. All the "smart"
behavior lives in the coding agent via the `/klose` skill. See
[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full picture.

---

## FAQ & troubleshooting

**How is this different from having Claude generate a component in chat?**
See [Klose vs. a chat artifact](#klose-vs-a-chat-artifact). Short version: chat generates something
generic to look at once; Klose grounds it in your tokens and your existing components, lets you point
at the exact element that's wrong, keeps every variant on one board, and links the result to a real
file in your source tree.

**Do I need an API key or an account?**
No. Klose runs a local server and stores JSON files. The "intelligence" is your coding agent, which
you're already running.

The one optional exception is [Jev](https://docs.typesafe.ai) (TypeSafe AI), used for a few things
when `TYPESAFE_API_KEY` is set in the environment Klose starts in:

- **Search by meaning** — `klose components "<need>" --rank`, or **Ask Jev** on the Components page:
  which existing component fits a plain-language description, and whether anything does, so reuse
  candidates turn up even when their names don't match your words. `--all-repos` (or **All repos**
  on the hub) searches every repo the hub knows at once. One request per search.
- **Classification** — `klose components --classify`, or **Classify with Jev**: what each component
  is (a primitive, a composite, a screen, a provider) and what kind of UI (input, navigation,
  overlay…). The Components page can then filter by role, and flags primitives that look like
  duplicates of each other. One request per component the first time; the answers are cached on
  your machine in `~/.klose/index/`, so later runs only pay for new or changed components.

- **Sketch classification** — `klose project classify <id>`, or **Classify with Jev** in a sketch's
  ⋯ menu: the same role and kind for each sketch on the canvas, from its name, description and notes.
  A sketch that is a primitive of a kind the repo already has primitives of (a second button, a
  second text field) is flagged on its frame with the existing ones, so the duplicate is caught
  before it is built. One request per sketch, until its name, description or notes change.
- **Feedback triage** — `klose feedback --triage`, or **Triage** in the comment list: what each open
  comment asks for (copy, visual, layout, behaviour, scope) and how much work it is (quick, moderate,
  rethink), shown on each comment and summed up above the list, and handed to the agent with the
  feedback so it does the quick ones first and raises the rethinks with you. One request per sketch,
  until a comment changes.
- **Token suggestions** — `klose project lint <id> <nodeId>`, or **Check it uses your tokens…** in a sketch's ⋯
  menu: the check itself is local (which stock palette colours, arbitrary values and stock
  radius/shadow steps a preview uses where your repo has tokens of that kind); with a key, Jev also
  says which of your tokens each should become, as a replacement class. One request per check.

All of these only run when you ask. Search, classification and sketch classification send names,
paths, props, doc comments, descriptions and notes — never source code. The token check sends class
names and your token names and values, not the preview code. Triage is the one feature that sends
text you wrote: the comment itself, with the sketch's name and description and the targeted
element's tag and text. Everything goes to `api.typesafe.ai`, and every feature leaves the plain
path working on any error. Without a key, nothing leaves your machine.

**Where does my data live?**
In `.klose/projects/*.json` at the root of the repo you ran `klose init` in. Commit it to keep design
history, or run `npx klose init --ignore-projects` to keep it local-only. Machine-specific files
(`server.json`, `server.log`) are always git-ignored.

**Does it work with agents other than Claude Code?**
The `/klose` skill targets Claude Code, but the `klose` CLI and server are agent-agnostic — any agent
that can run shell commands can drive the canvas via `klose project …`.

**Can I share a canvas with a teammate?**
Not over the network — Klose is deliberately local, so there are no links or multiplayer sessions.
Commit `.klose/` and your teammate gets the whole board (sketches, comments, notes) on their next
pull.

**Is the local server safe to leave running?**
It listens on `127.0.0.1` only, so nothing else on your network can reach it. It also refuses
requests addressed to any host other than `localhost` (DNS rebinding) and API calls from any page that
isn't the canvas itself, so a website open in another tab can't read or edit your projects.

**Can I run the token check on my real code, not just sketches?**
Yes: `npx klose lint src/app` (a folder or files) lists every stock palette colour, arbitrary value
and stock radius/shadow step used where your repo has a token of that kind, with the lines they are
on. It is what "/klose audit every page" runs. Add `--jev` (with `TYPESAFE_API_KEY`) to have Jev
say which token each should become.

**My preview doesn't use my brand colors.**
Run `npx klose theme` to see which tokens Klose found. Previews get your `tailwind.config.*` theme,
any `@theme` blocks, and `:root` custom properties from your CSS. A TypeScript config needs Node
22.18 or newer to load; on older Node, `klose theme` says so and previews fall back to stock Tailwind
plus your CSS variables.

**`klose status` says a different repo's canvas is running.**
Each repo gets its own server. Run `npx klose serve --detach` here — it picks the next free port.

**The canvas tab didn't update after the agent added a sketch.**
The server pushes live updates over SSE, but if a change doesn't appear within a second or two, just
refresh the tab.

**A preview shows a spinner or stays blank.**
Live previews use the React, Babel, Tailwind, icon, and chart runtimes bundled with Klose; they do not
need internet access. Rebuild or reinstall Klose if the local runtime fails to load. Repo components
with relative imports are intentionally not executed in isolation: use a self-contained sketch until
safe project-aware bundling is available.

**What does the AGPL license mean for me?**
You can use, study, share, and modify Klose freely. The AGPL's network clause only matters if you host
a *modified* Klose as a service for others — ordinary local use on your own machine carries no extra
obligation. See [LICENSE](LICENSE).

---

## Local development (working on Klose itself)

```bash
npm install
npm run dev      # Vite dev server for the canvas UI, proxies /api to localhost:5171
npm run build    # Builds the canvas UI into web/dist for packaging
npm test         # node --test over test/*.test.js — covers server/ and the CLI, a few seconds
npm run smoke    # npm pack, install the tarball into an empty repo, and walk a first run
```

Tests cover the local server (`server/`) and the CLI: the component scanner, the
project store, theme extraction, the HTTP routing/status codes and request
guards, and the serve/status/stop lifecycle. CI runs `npm test` on Node 18, 20
and 22, and `npm run build` plus the pack-and-install smoke test on 22, for every
pull request against `main`.

**Releasing.** Bump the version and push the tag — `npm version patch && git push
--follow-tags`. The Release workflow tests, builds, smoke-tests and publishes to
npm; it needs an `NPM_TOKEN` repository secret.

**Adding or changing a test — including as an AI agent?** Read
[`test/README.md`](./test/README.md) first. It documents the conventions the
suite relies on (no test dependencies, per-test temp directories, ephemeral
ports, asserting error `code`s rather than message text) and lists the behaviors
that look like bugs but are deliberate.

To exercise the CLI/server against this checkout without publishing:

```bash
npm run build
node bin/klose.js init      # run from inside some other test repo
node bin/klose.js serve --open
```

---

## Contributing

1. Fork the repository
2. Create a feature branch: `git checkout -b feature/my-feature`
3. Commit your changes with a descriptive message
4. Push and open a Pull Request against `main`

CI (`npm test` on Node 18/20/22; `npm run build` and `npm run smoke` on 22) must be green before a
PR merges. Run `npm test` locally first — it takes a few seconds.

Please keep PRs focused. One feature or fix per PR makes review faster.

---

## License

[GNU AGPL-3.0-or-later](./LICENSE). Klose is free software: you can use, study, share, and modify it
under the terms of the GNU Affero General Public License. Because the AGPL's network clause (section
13) applies, anyone who runs a modified version as a network service must offer that version's source
to its users. Klose runs as a local server on your own machine, so ordinary local use carries no
extra obligation — the clause matters only if you host a modified Klose for others.

## Online workspaces

The hosted canvas can open a public GitHub repository directly: choose **Open
online**, enter `owner/repository` and an optional branch. It imports bounded
read-only context (design notes, CSS tokens and a source inventory) and creates an
initial overview sketch. It does not execute the repository's application.
Repeated opens in the same browser reuse its remembered board for that branch;
source context is cached by commit. The browser imports public repositories only.

Agents can use the same workflow from the CLI:

```bash
klose open --online --repo owner/repository --branch main --json
# Or open a board from the current local repository:
klose open --online
# Select explicitly when the local repository has multiple boards:
klose open --online --project <project-id>
```

For a private GitHub repository, set `GH_TOKEN` or `GITHUB_TOKEN` in the CLI
process environment. The token is sent only to GitHub. The command prints the
board URL and the persistent local workspace directory to use for subsequent
`project get`, `project update-node` and `sync` commands. It reuses the same board
on subsequent calls, including after a failed initial upload. GitHub imports
fetch at most 12 context files of at most 128 KiB each; they do not clone or build
the repository. `KLOSE_SKIP_BUILD=1` skips the package's prepare build for CLI-only
source installs; local canvas serving still requires a built `web/dist`.

Online design edits do **not** commit changes to GitHub. The existing encrypted
share protocol stores the board, while the browser shows **Saved online**,
**Syncing**, or **Offline — changes queued**. Recent projects are remembered on
that browser. Details provides retry, link copying, and recovery of the last ten
saved revisions on that device. Concurrent edits to different sketch fields
merge; competing code edits retain the incoming version as a conflict-copy sketch.

Recovery records are encrypted in IndexedDB with the link key. Recent links
(including their keys) remain in browser storage, so this is recovery from network
failure, not protection against someone with access to that browser profile.
Clearing browser data removes recovery and recent links. This does not add an
offline PWA: reopening still needs the site's application assets available.

Anyone with a board link can view and edit it. Online copies expire after 30 days
without changes. When an expired board has a recovery copy, the canvas can reopen
it and create a new link; CLI reopening can renew it from its local project.
Keep the new link when renewing. Forgetting a recent entry does not revoke its
link or erase its recovery records.
