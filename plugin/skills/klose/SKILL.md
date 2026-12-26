---
name: klose
description: Open the local Klose design-ideation canvas for this repo. Ideate a new UI component or feature against the project's real design system, render a live preview of it on the canvas, and build it as a real file once the user confirms; or audit the app's pages (every page, or one page and an interaction) against that design system and put the findings on the canvas. Use when the user says "/klose", asks to sketch/ideate a component visually, wants to design something before building it, asks for a design or design-system audit of pages or an interaction, or asks you to address feedback or comments left on the canvas.
---

# Klose: ideate on the canvas, build in the repo

Klose is a local, no-login canvas for placing component ideas ("sketches") on an infinite board — it
has no AI model of its own. You (the coding agent) do the ideation, write the sketch's preview code,
and do the eventual build; Klose gives the user a visual place to see sketches (rendered live, not
just as labeled boxes), rearrange them, and store per-project design notes.

## 1. Make sure the local server is running

Start by asking whether a canvas is already up for this repo:

```
npx klose status
```

**If that fails because the `klose` package can't be found** (npx reports a 404 or "could not
determine executable"), this skill came from the Klose plugin and the CLI isn't installed yet. The
plugin carries only these instructions; the canvas and its CLI are the `klose` package, which is
installed from GitHub (it isn't on npm). Install it once for the machine, from a temporary folder,
then rerun the command:

```
npm pack github:adityakarki99/OpenKlose    # builds klose-<version>.tgz
npm install -g ./klose-*.tgz
```

`npm install -g github:…` in one step looks like it works but leaves no `klose` command. Per-repo
works too, if the user prefers it in `devDependencies`: `npm install -D github:adityakarki99/OpenKlose`.

**If it says the repo is running "on the hub"**, you're done with this step: the user runs one
machine-wide Klose (`klose hub`) that serves every repo, this one included. Don't run `init` or
`serve` — the hub needs neither, and `.klose/` is created the first time you add a sketch. Tell the
user the URL it printed (it looks like `http://localhost:5171/r/<id>/projects`) and go to step 2.
Every `npx klose project …` command below works exactly the same either way.

**If it says "The hosted canvas has this repo open"**, the user opened the Klose web page
(Chrome or Edge, no install) and gave it this repo's folder: there is no server, and none is
needed. Don't run `init` or `serve`. The page reads `.klose/` straight from the folder, so every
`npx klose project …` command below shows up on it within a second or two. Tell the user the URL
it printed and go to step 2. (The component index, Jev, the token check and `project export` still
run through the CLI, as always.)

**If it says a project "is shared at" a link**, the user looks at this project through that link
(a shared canvas, see below); nothing needs starting. Every `npx klose project …`, `feedback` and
`resolve` command below syncs with it on its own. Go to step 2.

**If you are running where the user's browser can't reach this machine** — a cloud session
(Claude Code on the web, Codex, Devin, a CI job), a container, a VM, a remote box — a local server
is no use to them. Skip `serve`. Share the project instead, once you have one (step 2):

```
npx klose share <projectId>
```

It prints a link like `https://www.klosegrid.com/canvas/#/s/<id>/<key>`. Give the user the link
in your reply: it opens the canvas in any browser, on any device, with the sketches rendered live in
the repo's design tokens, and the comments they leave come back to you. From then on
`npx klose feedback` pulls their comments before answering and `project update|add-node|update-node`
and `resolve` push your changes, so the rest of this skill is unchanged. The project is encrypted
with a key that only the link carries; the share host stores ciphertext. Tell the user that too,
in a sentence, the first time. Not sure whether you are remote? If `npx klose serve --open` would
open a browser the user can't see, you are.

**Otherwise**, this repo runs its own canvas. (If the user would rather not run one, the hosted
canvas does the same job: open https://www.klosegrid.com/canvas/ in Chrome or Edge, choose
the repo folder, and `npx klose status` reports it from then on.) Check whether `.klose/` exists at
the repo root. If not, this is the first run:

```
npx klose init              # when this skill lives in the repo's .claude/skills/
npx klose init --no-skills  # when it came from the Klose plugin (you ran it as /klose:klose)
```

This copies this skill file into `.claude/skills/klose/` (already done if you're reading this from
there; skipped with `--no-skills`, so a plugin user doesn't end up with two copies), creates
`.klose/projects/`, and prints which design tokens and components it found — pass that summary on
to the user in a sentence.

Then make sure the canvas is up. `klose project ...` commands read `.klose/` directly on disk and
"succeed" with no server running, so they can't tell you whether the canvas is reachable — use
`klose status`, which also checks the server belongs to *this* repo:

```
npx klose status
# if it reports not running:
npx klose serve --detach --open
```

`--detach` returns as soon as the server is up and prints its URL (usually `http://localhost:5171`,
or the next free port). Don't background `klose serve` with `&` — the detached server records itself
in `.klose/server.json`, so `status` and `npx klose stop` can find it later. If the canvas is already
running, `serve` just prints where. Tell the user the URL so they can watch the canvas while you
work.

## 2. Pick or create a project

List existing projects (`npx klose project list`) and ask the user which one this work belongs to,
or default to a project named after the current repo/feature if this is clearly new work. Create one
if needed:

```
npx klose project create "<name>"
```

Note the returned project `id` — every subsequent command needs it.

Once you have it, check for open feedback: `npx klose feedback --project=<id>`. It lists every
comment not yet resolved, each with a `status` of `new` (the user hasn't sent it anywhere yet) or
`sent` (they copied it for an agent). If there is any, that's often *why* the user opened `/klose` —
lead with addressing that feedback rather than waiting to be asked. You don't need the user to paste
it: the comments are on disk.

**Triage first when there is a lot of it (optional, needs `TYPESAFE_API_KEY`).** With several
comments waiting, `npx klose feedback --project=<id> --triage` asks Jev what each one asks for and
how much work it is, and prints each comment with a `triage`: `kind` (`copy`, `visual`, `layout`,
`behaviour` or `scope`) and `effort` (`quick`, `moderate` or `rethink`). Do the `quick` ones in one
pass and resolve them together; take `moderate` ones one at a time; raise each `rethink` with the
user before changing anything — it is either ambiguous or a change of direction. The user may
already have triaged from the tray, in which case the plain `feedback` output carries the same
`triage` fields. Don't pass `--triage` when the key isn't set, and don't ask for one.

## Three ways people start

Most `/klose` requests are one of these. Each is the same loop (steps 3–6 below) with a
different starting point; the differences are spelled out here so the result is the same
whoever asks.

### A. "Audit every page against our design system"

An audit **reads** the app and reports; it changes no real file until the user asks.

1. Do steps 1–3 as usual. Create a project named for the audit (`Design audit`, or the area if
   the user named one).
2. **Find the pages.** Next.js: `app/**/page.{tsx,jsx}` or `pages/**`; React Router /
   TanStack: the route config or `routes/`; SvelteKit: `**/+page.svelte`; Nuxt/Vue:
   `pages/**`; Astro: `src/pages/**`. Tell the user how many you found and list the routes;
   if there are more than about fifteen, ask which area to start with instead of auditing them all
   at once.
3. **Run the token check on the real source**, not just the sketches:

   ```
   npx klose lint src/app            # or the pages folder; --json for structure
   ```

   It lists, per file and line, every stock Tailwind palette colour, arbitrary value and stock
   radius/shadow step used where the repo has a token of that kind. Then read each page for what
   lint can't see: a hand-rolled button, input or card where `npx klose components <name>` finds
   one; spacing and type that don't follow the scale; states that are missing (empty, loading,
   error); basic accessibility (labels, contrast, focus).
4. **One sketch per page**, left to right in route order, same frame size:
   - `name`: the route (`/pricing`); `description`: what the page is for and a one-line verdict.
   - `notes`: the findings, each with `file:line`, how serious it is, and the fix (which token
     or component to use).
   - `code`: a self-contained restatement of the page's key section (the top of the page, or the
     part with the most findings) **as it should look** in the repo's tokens and components, so
     the user can hold the canvas next to the real app. Keep `klose project lint` clean on it.

   Put a summary sketch first: a card per page with its finding count and the worst one.
5. Give the user the canvas URL and the totals (pages, findings, the most common one). Comments
   they leave are the fix list: on "fix it", edit the real files (step 6), mark the sketch
   `built` with the page's path, resolve the comments, and re-run `npx klose lint` on that file
   to show it clean.

### B. "Audit the <page> and <interaction>"

Audit A for one page, with its interaction opened up:

1. Read the page and the components the interaction goes through (the form, its fields, the
   submit handler, the toast or error it ends in). Run `npx klose lint` on those files.
2. **Walk the interaction as states**, and give each one a sketch, left to right in the order a
   user meets them: initial, hover/focus, in progress, validation error, server error, success,
   empty. Name them `<Page> — <state>` (`Checkout — card declined`). Each sketch's `notes` carry
   that state's findings with `file:line`; its `code` shows the state as it should look. Note
   the states the real code doesn't handle at all — those are usually the real findings.
3. The user points at elements and comments; on "fix it", change the real files, mark the
   sketches built and resolve the comments, as in A.

### C. "Ideate <feature> using only our existing components"

The main loop, with the constraint made explicit:

1. Steps 3 and 3b first, every time: `npx klose components <query>` (with `--rank` when the key
   is set, and roles if the repo is classified). List what you will build it from — the
   primitives and composites by name and path — before sketching anything.
2. Sketch it composed from those parts, in the repo's tokens. Run `npx klose project lint` and fix
   every `→` before showing it; a clean lint is what "without breaking the design system" means
   on the canvas. If the sketch's `classification` overlaps an existing primitive, it is a second
   button or input in the making: use the existing one.
3. If the feature genuinely needs a new primitive, say so and sketch it on its own, named as a
   primitive, so the user decides whether to add one to the system.
4. Build (step 6) imports the real components you listed in 1, not copies of them.

## 3. Ground yourself in the REAL design system

Before ideating, read the *host repository's* actual design system — do not invent generic tokens.
Look for, in this order of likely relevance:

- A Tailwind config (`tailwind.config.*`) — colors, spacing scale, font families, custom utilities.
- CSS custom properties (`:root { --... }` in global stylesheets) or a dedicated tokens file.
- An existing component library (`src/components/ui`, `components/`, a design-system package) —
  read a few representative components to learn naming conventions, prop patterns, and styling
  approach (CSS modules vs Tailwind vs styled-components, etc).
- The project's `.klose` project record itself: `npx klose project get <id>` returns
  `designSystemPrompt` (freeform notes the user pinned) and `projectContext` (brand/audience notes)
  — read and honor both.

If you find nothing (a brand-new project with no conventions yet), say so and ask the user for
direction rather than guessing.

## 3b. Reuse before you sketch — search the repo's real components

Klose indexes the *host repo's* actual components so you can reuse what already exists instead of
re-building it. Before ideating a new component, search for one that already does the job:

```
npx klose components <query>        # e.g. `npx klose components button`, `npx klose components pricing`
npx klose components --json         # full machine-readable index (name, file, line, props, description)
```

Each result gives the component's name, file path and line, its props, and a short doc comment. The
user can also browse this visually at the canvas server's **Components** tab (`/components`) and hit
"Copy for agent" to hand you a reuse note.

**Faster, meaning-based search (optional).** A text query misses a component whose name doesn't
contain your words (`pricing` won't find `PlanTier`). If `TYPESAFE_API_KEY` is set in the
environment, rank the index against a plain-language description of what you're about to build:

```
npx klose components "pricing table with a monthly/annual toggle" --rank --json
```

This asks Jev (TypeSafe AI) which component fits and whether *anything* does, sending only the
index's names, paths, props and doc comments — no source code. Act on `ranking.verdict`:

- `reuse` — open **only the top component's file** and build on it; don't browse for alternatives.
- `partial` — read the top two, then tell the user which is closest and ask whether to extend it or
  start fresh.
- `new` — nothing fits; go straight to sketching a new component instead of searching further.

Each component carries a `relevance` (0–1) for the ordering. If the key isn't set, or Jev is
unreachable, the command says so on stderr and returns the plain text matches instead — carry on
with those. Don't use `--rank` when the user hasn't set a key, and don't ask them for one.

Add `--all-repos` when the user works across several repos (the hub lists them) and might have
built this somewhere else — each result then carries a `repo`. Treat a match in *another* repo as a
reference for the look and API, not something this repo can import: say where it is, and build here.

**Roles, when classified.** If the user has run `klose components --classify` (or pressed
"Classify with Jev" on the Components page), each component in `--json` output also has a
`role` — `primitive`, `composite`, `screen` or `provider` — and a `kind` (`input`,
`navigation`, `overlay`, …). Use them: build new UI from the `primitive`s, extend a `composite`
rather than copying it, and never reuse a `screen` as a building block. The output's `duplicates`
lists primitives of the same kind (two button primitives); pick one and mention the other rather than
adding a third. Don't run `--classify` yourself unless the user asks — it's a request per component
on their key.

**Sketches get roles too.** `npx klose project classify <projectId>` asks Jev the same role/kind
question about each sketch (from its name, description and notes — never its code) and stores the
answer on the node as `classification`. A sketch that comes back a `primitive` of a kind the repo
already has classified primitives of is flagged with them (`overlaps`): that is a second button or
input in the making, so point at the existing one and extend it instead. Run it after adding
sketches when the key is set and the repo's components are classified; otherwise skip it — and never
run `components --classify` on the user's behalf, it costs a request per component.

- If a suitable component already exists, prefer **reusing/extending it** — read its file, then build
  on it (compose it, add a variant/prop) rather than sketching a duplicate. Tell the user you found
  an existing `<Name>` and are reusing it.
- Only sketch a genuinely new component when nothing fitting exists. When you do, still match the
  conventions of the components you found here.

## 4. Ideate with the user

Have the actual design conversation here, in chat — ask about purpose, states, data it displays,
interactions, edge cases. Keep it tight (a couple of focused questions, not an interrogation). This
replaces what used to be an AI "planning mode" inside the tool; now it's just you talking to the user
with real repo context loaded.

## 5. Put the sketch on the canvas, rendered live

Once the shape of the component is settled, write a **live-previewable sketch**, not just a labeled
box, so the user sees something real rather than a text card. First find out which of two ways this
repo draws a sketch, because it decides what the code may import:

```
npx klose harness sketches
```

- **"drawn by your bundler, with real imports"**: the repo has a component harness, so Klose also
  writes your sketch into the repo as a file and the repo's own dev server renders it. Compose the
  repo's **real components** (the ones step 3b found) instead of restating them. See "A sketch with
  real imports" below.
- **"drawn in the sandbox"**: the sketch is a self-contained React/TSX snippet the canvas renders in
  a sandboxed iframe, under the contract in the `code` bullet below.

Write the node as a JSON file (multi-line `code` is painful to pass as a shell argument) and pass it
with `@`:

```json
// /tmp/sketch.json
{
  "name": "Pricing card",
  "description": "3-tier pricing card, monthly/annual toggle, middle tier highlighted",
  "notes": "States: monthly vs annual pricing. Highlight tier needs a badge. No real data yet — use placeholders.",
  "code": "export default function PricingCard() {\n  return (\n    <div className=\"...\">...\n    </div>\n  );\n}"
}
```

```
npx klose project add-node <projectId> @/tmp/sketch.json
```

- `name` / `description` — short human labels for the canvas card.
- `notes` — the details from step 4 (states, interactions, data) — keep writing these; they matter
  for step 6 even though `code` now also exists.
- `code` — the live preview. **Ground it in what you read in step 3**: use the same color/spacing/
  radius language as the repo's real tokens, and mimic the visual style of its existing components —
  don't fall back to generic defaults when the repo already has a design language. Contract for this
  code (it runs in an isolated sandbox, not the real app):
  - A single self-contained file: one default-exported function component, no props required to render.
  - Only `react`, `lucide-react`, and `recharts` are available via `require(...)` / `import` — no other
    imports, no fetch/network calls (the sandbox blocks them).
  - Style with Tailwind utility classes. The sandbox compiles Tailwind locally and loads **the repo's
    own tokens** — its `tailwind.config.*` theme, `@theme` blocks and `:root` CSS variables — so use
    the repo's class names (`bg-primary`, `text-brand-500`, `rounded-card`) and `var(--...)`s rather
    than copying hex values. `npx klose theme` lists what the sandbox has; if it reports no tokens or
    a warning, fall back to literal values that match what you read in step 3.
  - Use realistic placeholder content, not lorem ipsum — actual-looking copy, prices, names, etc.
  - This is a visualization aid, not the deliverable — it doesn't need to match the real codebase's
    import paths or component-splitting conventions, just its *look*.
- `x`/`y`/`width`/`height` — optional; omit and let the user drag it into place, or place it
  sensibly near existing nodes if you know the layout.

### A sketch with real imports

When `npx klose harness sketches` says sketches are drawn by your bundler, the contract above changes
in one way: the code may import anything the app can.

- Import the repo's real components and hooks, and compose them: this is where "reuse before you
  sketch" pays off, because the user sees *their* `Button`, not your copy of it. Use the repo's path
  alias if it has one (`import { Button } from '@/components/ui/button'`), or name the file **from
  the repo root** (`import { Button } from './src/components/ui/Button'`); Klose points root-relative
  paths at the right place in the file it writes.
- Still one file with one component to render (the default export, or the one `exportName` names),
  and still no props required: pass the real components realistic placeholder props yourself.
- It renders inside the app's providers (`providers` in `klose.config.json`) with the app's own
  stylesheet, so theme, context and tokens are the real ones. It also runs with the app's network
  access, so do not call real endpoints from a sketch: placeholder data, as before.
- In a Next.js repo, start a sketch that uses hooks or event handlers with `'use client'`. An async
  component, or one that reads the database, renders on the server: leave `'use client'` off, and do
  not use hooks in that same sketch. A sketch that would not compile is left out, because it would
  stop the user's whole dev server; `add-node` and `update-node` then say on stderr what is wrong
  ("is not drawn by your dev server: it imports …"). Fix that and update the sketch.
- New things the repo does not have yet are still written inline in the sketch. Only what already
  exists is imported.
- Do not edit the generated file (`klose.sketches/<id>.tsx`, or `sketchDir` in `klose.config.json`);
  change the sketch with `update-node` and the file follows. Tell the user the folder appeared and
  that it is generated; they can commit it or not.
- **What the user sees when the dev server is not running:** the card's last snapshot if it has one,
  otherwise a notice that the sketch uses real components and needs the dev server. The sandbox
  cannot load the repo's modules, so there is no restatement behind it. If the user is on a shared
  or hosted canvas (which never reaches a dev server), write a self-contained sketch instead.
- A sketch whose code came from somewhere else (a shared canvas, a pulled project file) is not
  written into the repo until the user accepts it: `npx klose harness accept <project>` lists them.
  Never accept on the user's behalf; say that it is waiting and why.

The node is created with `status: "sketch"`. If the open canvas tab doesn't visually update within a
second or two, the server may not have picked up the file change — that's fine, a page refresh will
show it.

**Then check the tokens.** `npx klose project lint <projectId> <nodeId>` lists every stock Tailwind
palette colour (`bg-indigo-600`), arbitrary value (`text-[#1e293b]`, `rounded-[6px]`) and stock
radius/shadow step the preview uses where the repo has tokens of that kind — the literals step 3
told you not to write. With `TYPESAFE_API_KEY` set it also asks Jev, in one request, which repo
token each should become and prints the replacement class (`bg-indigo-600 → bg-brand-600`).
Replace the ones marked `→` with `update-node`, look at the `?→` ones, leave the rest; then run
lint again. A clean lint is what "grounded in the design system" means for the preview. Without a
key the list still tells you what to change, just not what to change it to. The user can run the
same check from the sketch's ⋯ menu ("Check it uses your tokens…") and paste the result to you. Iterating on a sketch's look (user asks for changes) is a normal `update-node` call with a
new `code` (same `@file.json` approach) — no need to touch the real repo for that. The user can also
change an element's classes themselves (**Style** on the canvas), which rewrites the sketch's `code`.
So start from the code `npx klose project get` returns now, not from what you wrote last, and keep
the tokens they picked.

## 6. Build it for real, on confirmation

When the user says to build it (or confirms your proposed plan), write the actual component file(s)
into the real project source tree using your normal file tools — following the design system and
conventions from step 3 (real import paths, the repo's actual component patterns), not the sandbox's
simplified contract from step 5. The preview code is a sketch, not something to copy-paste as-is.

Then mark the sketch as built so the canvas reflects reality:

```
npx klose project update-node <projectId> <nodeId> '{"status":"built","builtFilePath":"src/components/PricingCard.tsx"}'
```

**The component harness** lets the canvas show the real component instead of your restatement. It is
on by default and sets itself up: in an Expo (expo-router), Next.js or Vite + React repo, the first sketch you
mark `built` writes `klose.config.json`, `klose.harness.tsx`, `klose.registry.ts` and one page for the
dev server (`app/__klose.tsx`, `__klose.html`, or in Next.js one per component under
`app/klose-harness/`, which are 404 in production) at the repo root, and the command says so on stderr.
Tell the user those files appeared and what they are for; they are meant to be committed. If the user
does not want them, run `npx klose harness auto off` (and delete the files): built cards then keep
showing `code`. An Expo repo without expo-router is not set up automatically; `npx klose harness init`
prints the one manual step.

Marking the sketch `built` with `builtFilePath` and `exportName` registers it automatically; to be
sure, or after renaming files, run:

```
npx klose harness sync
```

Then give the card one `props` object (JSON only) for each state you want to show, so the user sees the
real component loading, empty, errored and so on, not just its default:

```
npx klose project update-node <projectId> <nodeId> '{"props":{"title":"Pro plan","loading":false}}'
```

Keep the `code` restatement on the card: it is the fallback when the dev server isn't running, and the
"Sketch" side of the card's Real / Sketch toggle. The repo's dev server must be
running for the real component to render (e.g. `npx expo start --web`, or `npm run dev` for Vite; the
address is `devServer` in `klose.config.json`, so correct it there if the port differs); if it isn't,
the card falls back to its snapshot, then to `code`. Without a harness (another framework, or turned
off), nothing changes: built cards keep showing `code`.

The same harness draws sketches with their real imports (step 5, "A sketch with real imports").
`npx klose harness sketches sandbox` keeps sketches in the sandbox for this repo and removes the
files written for them; `real` turns it back on.

If this build was in response to comments, **resolve** the ones you addressed, so the canvas shows
them as done instead of as stale feedback:

```
npx klose resolve <projectId> <nodeId> <commentId> [<commentId>...] --note="Widened the card, raised contrast"
npx klose resolve <projectId> <nodeId>                 # every open comment on that sketch
```

The note is shown to the user next to each resolved comment; keep it to what you changed. Don't
clear `comments` with `update-node` any more: resolving keeps the history, and the user can reopen
a comment you got wrong.

## Saving a project into the repo as files

When a project should outlive the canvas — as a planning doc, or so the preview code sits next to
the source it will become — export it:

```
npx klose project export <projectId>              # → docs/klose/<project-slug>/
npx klose project export <projectId> --out=plans/hub
```

This writes one `.tsx` per sketch (the preview code, with a header naming the sketch and project)
plus a `README.md` with each sketch's description, notes, status, built path and pending comments.
Re-run it after changing sketches; it overwrites the same files. Read the README first when you're
asked to build from an exported project — the notes are the spec, the `.tsx` is the look.

## Comments: the user's other way of talking to you

The feedback tray's "Copy feedback for agent" button formats `comments` (plus sketch names and the
project/node ids) as text for the user to paste into this chat — so a pasted block that starts with
"Feedback on the ... sketch" (one sketch) or "Feedback on N sketches" (a `## "name" (node id)`
section per sketch) is a comment dump, not a fresh request. Comment numbers count within each
sketch and match the pins the user sees on its preview. Treat it as feedback on those specific
sketches: read the sketch's current `code`/`notes` first, apply the feedback, update it
(step 5's `update-node`, or step 6 if it's ready to build), and resolve the addressed comments as
above. Each pasted comment ends with `[comment <id>]` — that is the id `klose resolve` takes.

A pasted comment may carry a `↳ triage:` line (`quick · visual`): Jev's read of how much work it is
and what kind — use it to order the work as described in step 2.

A comment can be **scoped to a specific element** the user clicked in the live preview. In that case
the pasted block carries a `↳ targets element:` line naming the element's tag, visible text, DOM
path, and Tailwind classes — use it to locate exactly which part of the preview `code` the feedback
is about, rather than guessing. On the stored node, such a comment has an `element` field with the
same info, plus a `locator` (an nth-child path the canvas uses to place the comment's pin). Keep
`element`, `refs`, `sentAt`, `resolvedAt` and `resolution` as they are if you ever rewrite a node's comments;
you never need to write a `locator` yourself.

A comment or a reply can also **name other elements**: "move this into @div". Each name has a
`↳ @div is: …` line in the pasted block, and an entry in `refs` in `klose feedback` and on the stored
comment (`name`, `element`, and `nodeId` when it is in another sketch, `variant` when it is in a version).
"This" is the targeted element; `@div` is exactly the element described there, not any div. Read the
other sketch when a reference points into one.

## Answer on the canvas, and show versions there

Talk about a design where it is, not only in chat:

- **Pin what you changed.** After changing a sketch, `npx klose comment add <projectId> <nodeId>
  "<what and why>" --on="<the element's text>"` puts a comment of yours on that element. One or two
  that matter, not one per edit.
- **Ask there.** A question about a comment goes under it: `npx klose comment reply <projectId>
  <nodeId> <commentId> "<question>"`. Don't resolve a comment you only have a question about. The
  user's answer comes back in `npx klose feedback`, with the conversation in `replies`.
- **"Show me options", "try it another way"** means versions on the same card, not new cards:

  ```
  npx klose variant add <projectId> <nodeId> @/tmp/versions.json
  ```

  with a list of `{ "name", "note", "code" }`: two or three that differ in something real (what comes
  first, how dense, what is left out), each `note` saying in a line what is different and why. The
  original stays as tab A. This works on built cards and live pages too: then `code` is that component
  or page as it would be, with the repo's real parts. A version of a whole page starts with a wrapper
  of `min-h-screen w-full`, or it is drawn in the middle of its frame.
- A comment with a `variant` is about that version: change it with `npx klose variant update`.
- **When the user keeps one** of a sketch, it is the sketch; nothing for you to do. On a built card or
  a live page they *choose* one for you to build: `npx klose feedback` lists it under `chosen` (and a
  pasted block names it, with the command that prints its code). Build it into the real files, then run `npx klose variant built
  <projectId> <nodeId>`.

## The app's real pages, with stand-ins

`npx klose stage up` runs the repo's own app for the canvas with its data, login and services
answered by stand-ins, so the user can open its pages there, click through them and point at things,
without a database or a login and without anything real being changed or sent. Vite and Next.js apps
start by themselves.

Use it when the user wants to work on a page of the app rather than on one component, and to see a
flow through several pages.

1. `npx klose stage up`, then `npx klose stage requests --refused`: what the pages asked for and
   nobody answered. Open the pages concerned first, or have the user do it.
2. Write what is missing into `klose.stage/stage.json` (`npx klose help stage` has the format). Read
   the app's types and API code for the real shape of each answer; make the data believable and give
   it a few records. Prefer `data` (a list that can be added to and changed) over fixed answers, so
   that a flow through the app works. The login goes where the app keeps it: `localStorage`,
   `cookies`, or a stand-in module for the auth package.
3. Pictures, fonts and scripts from other sites don't load until their host is in `allow`. Add one that
   only serves files, such as an image CDN; leave out analytics, chat widgets and payment scripts.
4. Pages that read a database on the server need a stand-in for the module that does it: `modules`.
5. `states` holds the same app with something different: nothing there yet, a failed request.
6. Reload the card and look again until `--refused` is empty for the pages you are working on.

Stand-ins are the only thing you write for this: never change the app so that it runs on the stage,
and never put a real key, password or person's data into `klose.stage/`. The stage runs the repo's
own code on the user's machine, as `npm run dev` does; it keeps the app's requests in, but a program
on the same machine, such as a local database, can still be reached.

Then "make this better", with a comment on something in a real page, means: find that element in the
source, change it there if it is small and clear, or `variant add` two versions of the page when it is
a matter of taste.

## Working through a shared canvas

When the project is shared (`npx klose share`, see step 1), the user's canvas is the link, not a
local page, and the sync is automatic: nothing in steps 2–6 changes. Two habits matter:

- Run `npx klose feedback --project=<id>` before deciding what to do next, not only when the user
  says there are comments: it pulls the shared canvas first, so it is how you learn what they did.
- After a batch of `project` commands, tell the user the sketches are on the link. The page they
  have open picks them up within a couple of seconds; they don't need to reload.

`npx klose share pull` and `npx klose share push` force one round by hand, and `npx klose share
list` shows the link again if you lost it. `npx klose share join <link>` attaches a link made on
another checkout. Shares expire a month after the last write. The link and key are per checkout, in
`.klose/shares/`, which stays out of git.

## Notes

- Never invent a design system when the repo already has one — read before you generate, for both
  the preview code (step 5) and the real build (step 6).
- A sketch is a completely normal, finished state on its own — not everything needs to be built
  immediately. Don't push to build unless asked.
- If the user is iterating on an existing sketch rather than starting fresh, read it first
  (`npx klose project get <projectId>` and find the node) so your edits build on their notes and
  existing preview code instead of overwriting them from scratch.
