#!/usr/bin/env node
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync, openSync, readFileSync } from 'node:fs';
import os from 'node:os';
import { spawn, spawnSync } from 'node:child_process';
import * as store from '../server/store.js';
import { createKloseServer } from '../server/http.js';
import { scanComponents, filterComponents } from '../server/scanner.js';
import { rankComponents, JEV_DEFAULT_BASE_URL, MAX_CANDIDATES } from '../server/jev.js';
import { loadTheme } from '../server/theme.js';
import { resolveRoot } from '../server/root.js';
import { installSkills } from '../server/skills.js';
import { KLOSE_GITIGNORE, isValidId } from '../server/storeCore.js';
import { flowStatus, isFlowNode, planNodes, planProblems } from '../server/flow.js';
import { randomUUID } from 'node:crypto';
import { withVariants } from '../server/variants.js';
import { exportProject } from '../server/export.js';
import { HarnessError, acceptPendingSketches, blockedCards, ensureHarness, initHarness, loadHarnessConfig, pendingSketches, readAllProjects, syncRegistry, takeAutoSetupNotices, takeHarnessProblems } from '../server/harness.js';
import { harnessSetting, sketchSetting, writeSettings } from '../server/settings.js';
import * as share from '../server/share.js';
import { DEFAULT_MAP_PROJECT, defaultDevServer, detectRouters, discoverRoutes, harnessPathOf, planMap } from '../server/routes.js';
import { openOnline } from '../server/open.js';
import { STAGE_FILE, routeParams } from '../server/stageCore.js';
import { readFlowGraph } from '../server/flowGraph.js';
import { checkFlow, matchRoute, pathBetween } from '../server/links.js';
import { recordingsOf, stepsBetween, stepsText } from '../server/recording.js';
import { StageError, initStage, loadStage, resetStage, runStage, stageInfo, stageLogFile, stageRequests, stageStatus, startStage, stopStage } from '../server/stage.js';
import {
  defaultHubOptions,
  findHub,
  kloseHome,
  listRepos,
  rememberRepo,
  removeHubInfo,
  removeHubInfoSync,
  repoUrl,
  writeHubInfo,
} from '../server/hub.js';
import { buildTray, findTray, hasClang, removeTrayInfo, trayBinary } from '../server/tray.js';
import { classifyRepo, enrichedIndex, jevFromEnv, rankAcrossRepos } from '../server/componentIndex.js';
import { classifyProject, lintNode, triageProject } from '../server/insights.js';
import { lintFiles } from '../server/lint.js';
import { SUGGESTED_PROMPTS } from '../server/prompts.js';
import { JevError } from '../server/jev.js';
import { claudeHome, readLiveSessions, readRecentCwds } from '../server/sessions.js';
import {
  DEFAULT_PORT,
  displayUrl,
  findServer,
  probe,
  removeServerInfo,
  removeServerInfoSync,
  writeServerInfo,
} from '../server/instance.js';

const __filename = fileURLToPath(import.meta.url);
const packageRoot = path.join(path.dirname(__filename), '..');
const VERSION = JSON.parse(readFileSync(path.join(packageRoot, 'package.json'), 'utf-8')).version;
const invokedFrom = process.cwd();

// Set in main(): the repo this command acts on (see server/root.js).
let root = invokedFrom;

const HELP = `Klose ${VERSION} — a local design canvas for your coding agent.

Usage: klose <command> [options]

Getting started
  open          Open or resume an online workspace (local repo or GitHub)
  setup         Set up Klose for every repo on this machine: install /klose,
                start the hub (and the macOS menu bar app), open the welcome page
  init          Install the /klose skills and local storage in this repo
  serve         Start this repo's canvas server
  status        Check whether this repo's canvas is running
  stop          Stop this repo's canvas server

One canvas for every repo
  hub           Start (or check, stop) a machine-wide canvas that finds your
                repos from Claude Code's sessions — nothing to set up per repo
  tray          Put the hub in the macOS menu bar: a dot when an agent is
                working or feedback is waiting, and a popover of your repos

Canvas data
  project       List, create, read and edit projects and their sketches
  feedback      Read pending comments as JSON
  resolve       Mark comments as addressed, so the canvas shows them done
  comment       Leave a comment of your own on a sketch or an element of it,
                or answer one of the user's
  variant       Put other versions of a design on the same card, as tabs the
                user flips through and picks from
  flow          Lay a whole user flow out, every step and state, and build
                only the frames the user approved
  share         Put a project at a link the user can open anywhere, for when
                you (the agent) run somewhere their browser can't reach
  components    Search this repo's real components
  theme         Show the design tokens previews are rendered with
  harness       Render real built components on the canvas through your dev
                server, and sketches with their real imports (on by default;
                auto on|off, sketches real|sandbox, accept, init, sync)
  stage         Run the real app for the canvas with stand-ins for its data,
                login and services, so its pages can be used without touching
                anything real (Vite, Next.js, or a command you give)
  lint          Audit real source files: literal colours, radii and shadows
                where the repo has a token for them
  routes        List the app's routes (expo-router, Next.js, React Router)
  map           Put every page of the app on the canvas as a live card, one
                project that grows as the app does

Maintenance
  update        Upgrade klose and refresh the installed skills
  cleanup       Remove built sketches and empty projects

Run "klose help <command>" for its options. Commands run from a subfolder act
on the nearest parent with a .klose/ or .git.`;

const COMMAND_HELP = {
  stage: `Usage: klose stage up [--json]
       klose stage status | down | reset [--json]
       klose stage requests [--refused] [--json]
       klose stage init

Runs this repo's real app for the canvas, with everything it reaches for
outside itself answered by stand-ins from ${STAGE_FILE}. Its pages can then
be opened, clicked through and commented on without a database, a login or a
real email going out. Vite and Next.js apps start by themselves; for anything
else give "command".

  up        Starts it in the background (and writes ${STAGE_FILE} the
            first time), then says where it is. This runs the repo's own code,
            as "npm run dev" does.
  status    Whether it is running, and how many requests nothing answered.
  requests  Every request so far and who answered it: a stand-in, the app
            itself, a host in "allow", or nobody (refused). --refused lists
            only the last: they are the stand-ins still to write. A link that
            leaves the app, mail links included, is held back.
  reset     Puts all stand-in data back to how the file has it, the login too.
  down      Stops it.
  init      Only writes the first ${STAGE_FILE}.

${STAGE_FILE}, all optional but "port":
  "requests": { "GET /api/me": { "body": { "name": "Ada" } },
                "POST https://api.mail.com/send": { "status": 202 } }
            An answer has status, body, headers, delay (ms). ":id" is one part
            of a path, a last "*" the rest. A list of answers changes over
            time: { "after": "POST /api/venues/:id/select", "body": … } counts
            from when that request was made.
  "data":     { "/api/events": [ { "id": "1", "name": "Launch" } ] }
            A list that behaves like an API: GET it or one of it, POST adds,
            PATCH and PUT change, DELETE removes. { "items": […], "key": "id",
            "wrap": "events" } when the answer is { "events": […] }.
  "answers":  "klose.stage/answers.mjs", for what lists can't imitate:
            export default { "POST /api/events/:id/venues":
              ({ params, body, query, data }) => ({ status: 201, body: … }) }
            "data" holds the lists above, and keeps what you change in them.
            Return nothing to let the entries above answer.
  "localStorage", "sessionStorage", "cookies": what the browser starts with,
            for an app that keeps its login there.
  "env":      variables for the dev server, over the ones in .env files.
  "modules":  { "@/lib/db": "klose.stage/db.ts" } swaps what the app imports
            for a file you write: a package, an alias or a file in the repo.
            Not with "command".
  "allow":    hosts it may really reach. Google Fonts always may. Pictures,
            scripts and frames from anywhere else don't load: list a host
            that only serves pictures here, and leave analytics out.
  "states":   { "empty": { "data": { "/api/events": [] } } } the same app with
            something different. A card with that "state" shows it.
  "command":  "npm run dev -- --port {port}"
  "port":     where the stage itself is.

The file is read again when it changes; a new "port" needs down, then up. The app can't connect to any other
machine from Node; it still can to programs on this one, such as a local
database, so give a page that writes to one a stand-in module.`,
  routes: `Usage: klose routes [--json]

Lists the app's routes, read off its files (nothing is run): expo-router
(app/ or src/app/), Next.js (app/ and pages/, with or without src/), and React
Router, best effort, from "path" literals in files that import it.

Every route is printed in one syntax whatever the router: /users/[id] for a
param, /docs/[...rest] for a catch-all. Layouts and API routes are listed with
their kind; only pages are mapped by "klose map". --json prints
[{ path, file, params, framework, kind }].`,
  map: `Usage: klose map [--dev-server=URL] [--project=ID] [--param name=value ...] [--json]

Puts every page of the app on the canvas: one live card per page route, in a
project named "${DEFAULT_MAP_PROJECT}" (or --project). On an empty canvas they stand in the
order one gets to them, read off the links in the code; select a page there to
see where it leads.

  --dev-server=URL     Where the app is running. Defaults to devServer in
                       klose.config.json, else the router's usual port
                       (Expo 8081, Next.js 3000, Vite 5173). Localhost only.
                       With a stage (klose stage), pages come from there.
  --param name=value   A value for a dynamic segment, e.g. --param id=42 for
                       /users/[id]. Repeatable; with a stage, the stand-in
                       data gives them. A route whose params have no
                       value gets a card without a frame, and a note saying
                       what it needs.

Safe to run again: new routes get new cards below the ones already there, and
cards you have are never moved or rewritten (they are matched on their "route"
field). A route the app no longer has is reported; its cards are left for you
to delete. Run /klose-map to have your agent add each route's states.`,
  harness: `Usage: klose harness auto [on|off] [--json]
       klose harness sketches [real|sandbox] [--json]
       klose harness accept <project> [<sketch id> | --all] [--json]
       klose harness init [--dev-server=URL] [--harness-path=/path] [--providers=FILE] [--force] [--json]
       klose harness sync [--force] [--json]

Lets the canvas render the real component behind a built card, and a sketch
with its real imports, inside your app's own providers, through your dev
server (Expo with expo-router, Next.js, and Vite + React apps).

It is on by default: "klose init", and the first card marked built, set it up
without being asked, and say which files they wrote.

  auto   Shows whether that is on, or turns it on or off for this repo
         (.klose/settings.json, meant to be committed). Off also stops the
         canvas using a harness that is already set up: built cards show
         their sketch. KLOSE_HARNESS=off does the same for one machine.
  sketches
         Shows or sets how sketches are drawn. "real" (the default): a
         sketch is also written into the repo (klose.sketches/<id>.tsx, or
         "sketchDir" in klose.config.json) and drawn by your own bundler, so
         it can import your real components. "sandbox": sketches are only
         drawn in the sandbox, and the files written for them are removed.
         KLOSE_SKETCHES does the same for one machine.
  accept Only code written on this machine (by your agent, or on the local
         canvas) is written into the repo. A sketch that came from a shared
         canvas, an online workspace or a pulled project file stays in the
         sandbox until you accept it here: read its code first, because once
         accepted it runs in your app, with everything your app can reach.
         Without a sketch id, lists the sketches waiting.
  init   Writes klose.config.json (if missing), klose.harness.tsx, the
         generated klose.registry.ts and the page your dev server serves:
         with expo-router the route app/__klose.tsx, with Vite __klose.html,
         with Next.js a page per component under app/klose-harness/ (or
         pages/), which answers 404 in a production build.
         Safe to run again: files you have edited are left alone unless you
         pass --force. An Expo project without expo-router needs this run by
         hand, because the route has to be added to your navigator.
  sync   Regenerates klose.registry.ts from the project's built cards
         (builtFilePath + exportName), the "components" list in
         klose.config.json and the sketch files, which it also brings up to
         date. It also runs by itself whenever a card or a sketch changes.
         In a Next.js app one page that doesn't compile stops every page in
         development, so a card with a broken import is left out, and sync
         says why.

klose.config.json: { "framework": "expo" | "vite" | "next", "devServer":
"http://localhost:8081", "harnessPath": "/__klose", "providers":
"src/Providers.tsx" }. devServer must be on localhost. Add "props" to a card
(klose project update-node) to show a component in a given state.`,
  open: `Usage: klose open --online [--repo owner/name] [--branch main] [--project id] [--host URL] [--json]

Opens or resumes one online workspace. From a repo, omit --repo. With --repo,
imports a bounded set of GitHub context files and a project overview, cached by
commit under ~/.klose/online. Repeating the command returns the same board.
Private GitHub repos use GH_TOKEN or GITHUB_TOKEN from the environment; tokens
are only sent to api.github.com. No repo code or install scripts are executed.

The workspace and design tokens are uploaded encrypted. Anyone with the link
can view and edit it. The share expires after 30 days without a write. GitHub
source is read-only: opening and autosaving never commits code.
--online is required to explicitly choose an upload. --json includes the local
workspace path: run subsequent klose project/feedback commands from there.`,
  setup: `Usage: klose setup [--no-open] [--no-tray] [--port=N]

Sets Klose up once for the whole machine, so no repo needs its own init:

  1. Checks for Claude Code (~/.claude) and says what it found there.
  2. Installs the /klose skills for every repo (~/.claude/skills).
  3. Starts the hub in the background, if it isn't running.
  4. On macOS, starts the menu bar app (skip with --no-tray).
  5. Opens the welcome page, where you pick the repos and finish setup
     (skip with --no-open; the URL is printed either way).

Safe to run again: anything already done is left as it is.`,
  init: `Usage: klose init [options]

Installs the /klose, /klose-flow, /klose-map, /klose-update and /klose-cleanup skills into
.claude/skills/, creates .klose/ storage, and reports what Klose found in the
repo (design tokens, components).

Options
  --no-demo           Don't seed a demo project
  --ignore-projects   Keep sketches out of git (adds projects/ to .klose/.gitignore)
  --wire-claude-md    Add a note to CLAUDE.md so the agent suggests /klose on its own
  --force             Overwrite skill files you've edited (the old copy is kept as SKILL.md.bak)
  --no-skills         Skip the skill files: for repos where /klose comes from the
                      Klose plugin (/plugin install klose), so there is one copy
  --here              Install in this folder instead of the repo root
  --global            Install the skills for every repo (~/.claude/skills) and
                      nothing else — pair it with "klose hub" so no repo needs
                      its own init`,
  serve: `Usage: klose serve [options]

Starts the canvas for this repo on 127.0.0.1. If it is already running, says
where instead of starting a second one. If the default port is taken, the next
free one is used.

Options
  --detach       Run in the background (logs go to .klose/server.log)
  --open         Open the canvas in your browser
  --port=N       Use exactly port N (default ${DEFAULT_PORT}, or $KLOSE_PORT; 0 = any free port)`,
  status: `Usage: klose status [--port=N] [--json]

Reports whether this repo's canvas server is running and at which URL. Also
says when the hosted canvas (the Klose web page given this repo's folder) has
the repo open, since then no server is needed. Exits 1 when neither, including
when a Klose server for a different repo holds the port.`,
  hub: `Usage: klose hub [start] [--port=N] [--open] [--detach]
       klose hub status [--json]
       klose hub stop
       klose hub add [path]

Runs one canvas for every repo on this machine instead of one per repo. The
hub reads Claude Code's own session files (~/.claude/sessions and the
transcripts under ~/.claude/projects) to see which repos have an agent in
them or were used recently, and serves each one's .klose/ at
  http://localhost:<port>/r/<repo-id>/projects

It only reads ~/.claude. It writes ~/.klose/ (its own bookkeeping) and a
repo's .klose/ once you sketch there — never before. It listens on 127.0.0.1.

  start    (default) Start the hub. --detach runs it in the background.
  status   Whether the hub is running, and the repos it sees.
  stop     Stop the hub.
  add      List a repo the hub hasn't noticed (default: the current one).

While the hub is up, "klose status" and "klose serve" in any repo point at it
instead of starting a second server. "klose init --global" installs the
/klose skill for every repo, so there is nothing left to do per repo.`,
  tray: `Usage: klose tray [start] [--open] [--port=N]
       klose tray status [--json]
       klose tray stop

Puts Klose in the macOS menu bar. The icon carries a dot — blue while an agent
is working, amber when comments are waiting in a repo no agent is busy in —
and clicking it opens a popover of your repos; clicking a repo opens its
canvas in your browser. Right-click for Open Canvas, Start at Login and Quit.

  start    (default) Start the hub if it isn't running, then the menu bar app.
           The first run compiles the app (a few seconds; needs Apple's
           command line tools: xcode-select --install). --open shows the
           popover straight away.
  status   Whether the menu bar app and the hub are running.
  stop     Quit the menu bar app. The hub keeps running; stop it with
           "klose hub stop".

The app is a thin shell: everything it shows comes from the hub, and it
restarts the hub if it finds it down. macOS only for now — the hub itself
("klose hub") works everywhere.`,
  stop: `Usage: klose stop

Stops this repo's canvas server, whether it was started with --detach or not.`,
  update: `Usage: klose update [--force]

Upgrades the klose devDependency (npm, yarn or pnpm, detected from the lockfile)
and refreshes the installed skills. Skill files you've edited are left alone
unless --force, which keeps the old copy as SKILL.md.bak.`,
  cleanup: `Usage: klose cleanup [--built] [--empty-projects] [--yes] [--json]

Removes sketches already built into real files and/or empty projects. With
neither filter, does both. Dry run unless --yes.`,
  components: `Usage: klose components [query] [--json]
       klose components "<what you want to build>" --rank [--all-repos] [--top=N] [--json]
       klose components --classify [--json]

Searches every exported .tsx/.jsx component in the repo by name, file, props
and doc comment. Components Jev has classified show their role (primitive,
composite, screen, provider) and kind (input, navigation, overlay, …).

Options
  --rank       Rank components by how well they fit a plain-language need, using
               Jev (TypeSafe AI). Opt-in: needs TYPESAFE_API_KEY, and sends each
               component's name, path, category, prop names and doc comment (no
               source code) to api.typesafe.ai. Says whether anything fits:
               reuse, partial or new. Falls back to the text search on any error.
  --all-repos  With --rank: search every repo the hub knows about (see
               "klose hub status"), not just this one — for "didn't I build this
               somewhere already?". Doesn't need the hub to be running.
  --classify   Ask Jev what each component is, and remember the answers on this
               machine (~/.klose/index/). One request per component it hasn't
               seen, sending the same metadata as --rank; later runs only pay
               for new or changed components. Also reports primitives that look
               like duplicates of each other.
  --top=N      How many ranked components to show (default 5)
  --json       Machine-readable output`,
  theme: `Usage: klose theme [--json | --css]

Shows the design tokens found in this repo (Tailwind config, @theme blocks,
:root custom properties) that every preview is rendered with. --css prints the
exact stylesheet the sandbox receives.`,
  feedback: `Usage: klose feedback [--project=<id>] [--all] [--triage [--force]]

Prints open comments as structured JSON. Each has a status: "new" (the user
hasn't copied it for an agent yet), "sent", or "agent" (you answered last and
it waits on the user). "replies" is the conversation under it. A comment you
left yourself only shows once the user has answered it. --all includes the
rest, and resolved ones.

"chosen" lists versions of a real page or component the user picked for you to
build (see "klose help variant").

--triage first asks Jev (TypeSafe AI; needs TYPESAFE_API_KEY) what each open
comment asks for — kind: copy, visual, layout, behaviour or scope — and how
much work it is — effort: quick, moderate or rethink — and prints each
comment with that "triage". One request per sketch, covering only comments
not triaged yet (--force asks again); the comment's text, the sketch's name
and description and the targeted element's tag and text are sent. Do the
quick ones first; raise the rethinks with the user before doing them.`,
  resolve: `Usage: klose resolve <projectId> <nodeId> [commentId...] [--note="what changed"]

Marks comments on a sketch as addressed. With no comment ids, resolves every
open comment on that sketch but your own the user hasn't answered. The canvas
shows them as resolved (the user can
reopen one), and they drop out of "klose feedback" and out of what the canvas
copies for the agent. --note is shown to the user next to each comment.`,
  comment: `Usage: klose comment add <projectId> <nodeId> "<text>" [--on="<its text>"] [--tag=<tag>] [--variant=<id>]
       klose comment reply <projectId> <nodeId> <commentId> "<text>"

Speaks to the user on the canvas, where the thing is. "add" pins a comment:
say what you changed and why, or ask what you need to know. --on pins it to
the element with that text (add --tag=button when several share it). The text
isn't checked, so copy it from the design: one that isn't there leaves the
comment on the whole sketch. Without --on the comment is about the whole sketch. --variant puts it on one
version of the design (see "klose help variant").

"reply" answers a comment without resolving it, for a question. The user can
answer yours right there; their answer comes back in "klose feedback" with the
whole conversation. Prints the comment as JSON.`,
  variant: `Usage: klose variant add <projectId> <nodeId> <json|@file.json>
       klose variant list <projectId> [<nodeId>]
       klose variant update <projectId> <nodeId> <variantId> <json|@file.json>
       klose variant remove <projectId> <nodeId> <variantId...>
       klose variant keep <projectId> <nodeId> <variantId|original>
       klose variant built <projectId> <nodeId>

Versions of one design on the same card. The card keeps its original as tab A;
each version is a tab beside it. The user flips through them, comments on any
of them, and keeps one.

  add       One version or a list: { "name": "Denser rows", "note": "What is
            different and why", "code": "…", "exportName": "…" }. The code
            follows the same rules as a sketch's. At most 8 on a card.
  list      The versions waiting to be built because the user picked them, or
            every version on one card (with their code).
  update    Rewrites a version, after a comment on it.
  keep      Only when the user told you which one: on the canvas they do this
            themselves. On a sketch it becomes the sketch and the others go.
            On a built card or a live page it is marked as chosen, for you to
            build into the real files.
  built     Say this once the chosen version is in the real files: the tabs go
            and the card shows the real thing.`,
  flow: `Usage: klose flow create "<name>" <json|@plan.json> [--json]
       klose flow status <project> [--json]
       klose flow approve <project> <nodeId|step:state>... | --all [--json]
       klose flow unapprove <project> <nodeId|step:state>... | --all [--json]
       klose flow links [<page> [<page>]] [--json]
       klose flow check <project> [--json]
       klose flow recorded [<project>] [--json]

A flow is one project holding a frame for every step of a user flow and every
state of each step. <project> is a project id or its exact name.

  create     Reads a plan and puts one sketch per step and state on the
             canvas: steps left to right, a step's states stacked under it.
             The plan:
               { "description": "…",
                 "steps": [ { "name": "Enter email", "description": "…", "route": "/sign-up",
                              "states": [ { "state": "default", "code": "…" },
                                          { "state": "error", "notes": "…", "code": "…" } ] } ] }
             A step's "route" is the page it is on: "klose flow check" uses it.
             A state may also carry name, description, width and height. Every
             problem with the plan is reported at once, and nothing is created
             until it is valid.
  status     Each frame's approval, open comments and built file, plus
             "ready" (approved, not built, no open comments: build these) and
             "blocked" (with the reason: not approved yet, changes requested,
             or open comments).
  approve    Records the user's approval from the terminal. They normally
  unapprove  approve on the canvas; use this only when they told you to.
  links      How the app's pages lead to each other, read off its source: what
             is pressed, on which page, in which file. With one page, what
             leads there and from there; with two, the shortest way between.
  check      Holds a flow against that: whether each step's page exists, and
             whether something leads from each step to the next. Best effort:
             an address put together at run time can't always be read.
  recorded   Flows the user recorded on the canvas by using the app: every
             screen, and what they did on it.

Changing a frame's code clears its approval: an approval is of what was seen.`,
  share: `Usage: klose share <projectId> [--host=<url>] [--json]
       klose share list [--json]
       klose share pull|push [projectId] [--json]
       klose share join <link> [--json]
       klose share leave <projectId>

Shares a project as a link the user opens in any browser, on any device:
<host>/canvas/#/s/<id>/<key>. For a coding agent that runs where the user's
browser can't reach (a cloud session, a container, a VM): the user sees the
sketches rendered live, comments on the exact element, and the comments come
back here.

The project (and the design tokens "klose theme" found, so previews render in
the repo's colours) is encrypted with a key that lives only in the link, then
uploaded to the share host. The host stores ciphertext it cannot read; the key
never leaves the URL fragment, which browsers don't send. Anyone with the link
can view and comment.

Once shared, the project stays in sync on its own: "klose feedback" and
"klose project get" pull first, and "klose project update|add-node|update-node"
and "klose resolve" push afterwards. pull and push do one round by hand.

  share <projectId>   Share it (or print the existing link and sync)
  list                The shared projects of this checkout
  pull / push         One sync round now (both directions; the name says
                      which way matters to you)
  join <link>         Attach a link made elsewhere to this checkout: the
                      project is written to .klose/projects/ and synced
  leave <projectId>   Forget the link here (the host keeps the blob until it
                      expires; the project stays on disk)

Options
  --host=<url>   The share host (default: $KLOSE_SHARE_HOST, else
                 ${share.DEFAULT_SHARE_HOST}). Any deployment of the Klose
                 site works; the link opens that site's canvas.
  --json         Machine-readable output

The link and key are kept in .klose/shares/, which .klose/.gitignore lists:
a link is a capability, and a public repo must not publish one. Shares expire
on the host after 30 days without a write.`,
  lint: `Usage: klose lint <file|folder>... [--jev] [--json]

Audits the app's own source — what "/klose audit every page" runs — against
the design tokens "klose theme" found. For each file it lists the stock
Tailwind palette colours (bg-indigo-600), arbitrary values (text-[#1e293b],
rounded-[6px]) and stock radius/shadow steps used where the repo has tokens of
that kind, with the lines they are on. A folder is walked (build output,
dependencies and sketches saved into the repo are skipped); a file is read
whatever its extension.

  klose lint src/app                 every page and component under src/app
  klose lint src/app/pricing/page.tsx

Options
  --jev          With TYPESAFE_API_KEY set, ask Jev which token each literal
                 should become (one request per file with findings)
  --json         Machine-readable output, one entry per file

Only class names and token names leave the machine, and only with --jev. The
same check runs on a sketch's preview with "klose project lint".`,
  project: `Usage: klose project <subcommand>

  list                                       List projects
  create <name>                              Create a project
  get <id>                                   Read a project (nodes, comments, notes)
  update <id> <json|@file.json>              Merge fields into a project
  delete <id>                                Delete a project
  add-node <id> <json|@file.json>            Add a sketch to a project's canvas
  update-node <id> <nodeId> <json|@file.json>   Update a sketch (code, comments, status)
  export <id> [--out=<dir>] [--json]         Write the sketches into the repo as files
  lint <id> <nodeId> [--no-jev] [--json]     Literal colours/radii/shadows in a sketch's preview
                                             code where the repo has a token for them
  classify <id> [--force] [--json]           Ask Jev what each sketch is (role, kind), and which of
                                             the repo's primitives it looks like a second copy of

Any <json> argument can be @path/to/file.json instead — easier for multi-line
preview code than a shell argument.

A node can show a page running on this machine instead of preview code:

  klose project add-node <id> '{"name":"Home","status":"built","url":"http://localhost:8081/__klose?c=Home"}'

url must be http(s) on localhost, 127.0.0.1, [::1] or *.localhost (any port, no
credentials); anything else is refused. An optional snapshot (PNG data URL, up
to 2 MB) is shown when the page can't be reached.

export writes one .tsx per sketch (its preview code, with a header naming the
sketch and project) plus a README.md carrying descriptions, notes, status and
pending comments — a planning doc you can commit and build from. Defaults to
the folder it was last exported to, else docs/klose/<project-slug>/; --out is
relative to where you run the command. The canvas shows each project as Exported,
Changed since, or not in the repo yet, and its "Export to repo" does the same.

lint reads the preview code's class names and the tokens "klose theme" found
(never the code or the repo's source) and lists the stock palette colours,
arbitrary values and stock radius/shadow steps the sketch uses where the repo
has tokens of that kind. With TYPESAFE_API_KEY set it asks Jev, in one
request, which token each should become, and prints the replacement class
(--no-jev skips that). Fix the "replace" ones; "maybe" is worth a look.

classify sends each sketch's name, description and notes (not its code) to
Jev, once per sketch until they change, and stores the answer on the sketch
("classification": role, kind, overlaps). A sketch that is a primitive of a
kind the repo already has classified primitives of is flagged with them: run
"klose components --classify" first so there is something to compare with.`,
};

function printJson(value) {
  process.stdout.write(JSON.stringify(value, null, 2) + '\n');
}

function fail(message) {
  process.stderr.write(`klose: ${message}\n`);
  process.exit(1);
}

function hasFlag(args, ...names) {
  return names.some((n) => args.includes(n));
}

// Accepts either inline JSON or, prefixed with '@', a path to a JSON file to
// read instead (e.g. `@/tmp/node.json`). Multi-line fields like `code` are
// painful and easy to mis-escape as a shell argument — write them to a file
// and pass `@path` instead. Relative paths resolve against where the command
// was typed, not the repo root, because that's what the user meant.
async function parseJsonArg(value) {
  let raw = value;
  let label = 'the JSON argument';
  if (value.startsWith('@')) {
    const filePath = path.resolve(invokedFrom, value.slice(1));
    label = filePath;
    try {
      raw = await readFile(filePath, 'utf-8');
    } catch (err) {
      fail(`could not read ${filePath}: ${err.code === 'ENOENT' ? 'no such file' : err.message}`);
    }
  }
  try {
    return JSON.parse(raw);
  } catch (err) {
    fail(`invalid JSON in ${label}: ${err.message}`);
  }
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'start' : 'xdg-open';
  try {
    const child = spawn(cmd, [url], { detached: true, stdio: 'ignore', shell: process.platform === 'win32' });
    child.on('error', () => {});
    child.unref();
  } catch {
    // Best-effort only — printing the URL is enough if this fails.
  }
}

function portFromArgs(args) {
  const portArg = args.find((a) => a.startsWith('--port='));
  const raw = portArg ? portArg.split('=')[1] : process.env.KLOSE_PORT;
  if (raw === undefined || raw === '') return { port: DEFAULT_PORT, explicit: false };
  const port = Number(raw);
  // 0 asks the OS for any free port (used by the tests).
  if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`invalid port "${raw}"`);
  return { port, explicit: true };
}

function relToRoot(file) {
  return path.relative(invokedFrom, path.join(root, file)) || '.';
}

// ---------------------------------------------------------------- init

const CLAUDE_MD_MARKER = '<!-- klose:workflow -->';

// Opt-in (`--wire-claude-md`) because editing the user's CLAUDE.md is more
// invasive than dropping a skill file. Idempotent: re-running `init` won't
// duplicate the section, and an existing mention of Klose is left alone.
async function wireClaudeMd(targetRoot) {
  const claudeMdPath = path.join(targetRoot, 'CLAUDE.md');
  let existing = '';
  try {
    existing = await readFile(claudeMdPath, 'utf-8');
  } catch {
    // No CLAUDE.md yet — we'll create one.
  }

  if (existing.includes(CLAUDE_MD_MARKER)) return false;

  const section = `${CLAUDE_MD_MARKER}
## Design ideation

This repo has Klose installed (\`.claude/skills/klose/\`) — a local canvas for sketching UI ideas
against the project's real design system before building them for real. Reach for \`/klose\` when
the user describes a new UI component, screen, or visual change, rather than writing it blind.
${CLAUDE_MD_MARKER}
`;

  const updated = existing ? `${existing.trimEnd()}\n\n${section}` : section;
  await writeFile(claudeMdPath, updated, 'utf-8');
  return true;
}

// .klose/.gitignore keeps per-machine files out of git no matter what the
// user decides about committing their sketches.
async function writeKloseGitignore(targetRoot, ignoreProjects) {
  const file = path.join(targetRoot, '.klose', '.gitignore');
  let lines = [];
  try {
    lines = (await readFile(file, 'utf-8')).split('\n').map((l) => l.trim()).filter(Boolean);
  } catch {
    // Not there yet.
  }
  const wanted = [...KLOSE_GITIGNORE, ...(ignoreProjects ? ['projects/'] : [])];
  const missing = wanted.filter((l) => !lines.includes(l));
  if (missing.length) {
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, [...lines, ...missing].join('\n') + '\n', 'utf-8');
  }
  return lines.includes('projects/') || ignoreProjects;
}

function printSkillReport(report) {
  const list = (names) => names.map((n) => `/${n}`).join(', ');
  const changed = [...report.installed, ...report.updated];
  if (changed.length) console.log(`  ✓ Skills       ${list(changed)} → ${relToRoot('.claude/skills')}/`);
  if (report.unchanged.length && !changed.length) console.log(`  ✓ Skills       ${list(report.unchanged)} (already up to date)`);
  for (const name of report.backedUp) {
    console.log(`  ! /${name}: your previous SKILL.md was saved as SKILL.md.bak`);
  }
  for (const name of report.skipped) {
    console.log(`  ! /${name}: you've edited this skill, so it was left alone (re-run with --force to replace it)`);
  }
}

async function printRepoReport() {
  const [theme, components] = await Promise.all([loadTheme(root, { force: true }), scanComponents(root, { force: true })]);
  console.log('\nWhat Klose found in this repo');
  if (theme.sources.length) {
    for (const s of theme.sources) {
      const what = s.kind === 'tailwind-config' ? 'Tailwind config' : 'CSS tokens';
      console.log(`  ✓ ${what.padEnd(15)} ${s.file} (${s.count} token${s.count === 1 ? '' : 's'})`);
    }
  } else {
    console.log('  – Design tokens   none found. Previews will use stock Tailwind until you add a');
    console.log('                    tailwind.config, an @theme block, or :root CSS variables —');
    console.log("                    or pin your brand in the project's design-system notes.");
  }
  for (const w of theme.warnings) console.log(`  ! ${w}`);
  if (components.count) {
    const dirs = [...new Set(components.components.map((c) => path.dirname(c.file)))].slice(0, 3);
    console.log(`  ✓ Components      ${components.count} exported component${components.count === 1 ? '' : 's'} (${dirs.join(', ')}${dirs.length === 3 ? ', …' : ''})`);
  } else {
    console.log('  – Components      none found yet — the agent will sketch from scratch.');
  }
}

// Installs the skills for every repo (~/.claude/skills) and nothing else: no
// .klose/ here, no demo project. With the hub running, that is all the setup
// any repo needs.
async function initGlobal(args) {
  const home = os.homedir();
  const report = await installSkills(packageRoot, home, { force: hasFlag(args, '--force') });
  const list = (names) => names.map((n) => `/${n}`).join(', ');
  const changed = [...report.installed, ...report.updated];
  console.log(`Klose ${VERSION} skills are installed for every repo on this machine\n`);
  if (changed.length) console.log(`  ✓ Skills       ${list(changed)} → ${path.join(home, '.claude', 'skills')}/`);
  else if (report.unchanged.length) console.log(`  ✓ Skills       ${list(report.unchanged)} (already up to date)`);
  for (const name of report.backedUp) console.log(`  ! /${name}: your previous SKILL.md was saved as SKILL.md.bak`);
  for (const name of report.skipped) console.log(`  ! /${name}: you've edited this skill, so it was left alone (re-run with --force to replace it)`);
  const hub = await findHub();
  console.log(hub.state === 'running' ? `\nThe hub is running at ${hub.url}.` : '\nNext: start the hub with\n  npx klose hub --detach --open');
  console.log("If /klose isn't in Claude Code's command list yet, restart Claude Code.");
}

async function cmdInit(args) {
  if (hasFlag(args, '--global')) return initGlobal(args);
  const skipSkills = hasFlag(args, '--no-skills');
  const report = skipSkills ? null : await installSkills(packageRoot, root, { force: hasFlag(args, '--force') });
  await mkdir(path.join(root, '.klose', 'projects'), { recursive: true });
  const projectsIgnored = await writeKloseGitignore(root, hasFlag(args, '--ignore-projects'));

  let seeded = false;
  if (!hasFlag(args, '--no-demo') && (await store.listProjects(root)).length === 0) {
    await store.seedDemoProject(root);
    seeded = true;
  }

  console.log(`Klose ${VERSION} is set up in ${root}\n`);
  if (skipSkills) console.log('  ✓ Skills       left to the Klose plugin (--no-skills)');
  else printSkillReport(report);
  console.log(`  ✓ Storage      ${relToRoot('.klose')}/${seeded ? ' (with a demo project, so the canvas isn\'t empty)' : ''}`);

  // On by default (klose harness auto off): built cards render the real component.
  const harness = await ensureHarness(root, store);
  takeAutoSetupNotices();
  if (harness) {
    console.log(`  ✓ Harness      ${wroteFiles(harness).join(', ')}`);
    console.log(`                 Built cards render your real components through ${harness.config.devServer}.`);
    console.log('                 To turn this off: npx klose harness auto off');
  }

  if (hasFlag(args, '--wire-claude-md')) {
    const wired = await wireClaudeMd(root);
    console.log(wired ? '  ✓ CLAUDE.md    added a note so the agent reaches for /klose on its own' : '  ✓ CLAUDE.md    already mentions Klose — left alone');
  }

  await printRepoReport();

  console.log(
    projectsIgnored
      ? '\nSketches in .klose/projects/ are git-ignored and stay on this machine.'
      : '\nSketches in .klose/projects/ are plain JSON and will be committed with the repo as design\n' +
          'history. To keep them local instead, run: npx klose init --ignore-projects'
  );

  console.log('\nNext: in Claude Code, try one of');
  for (const p of SUGGESTED_PROMPTS) console.log(`  ${p.prompt}`);
  console.log('The skill starts the canvas for you (or run "npx klose serve --open" yourself).');
  console.log("If /klose isn't in Claude Code's command list yet, restart Claude Code.");
}

// --------------------------------------------------- serve / status / stop

function listenOnce(server, port) {
  return new Promise((resolve, reject) => {
    const onError = (err) => {
      server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      server.off('error', onError);
      resolve();
    };
    server.once('error', onError);
    server.once('listening', onListening);
    // Loopback only: the API reads and writes this repo, so it must not be
    // reachable from other machines on the network.
    server.listen(port, '127.0.0.1');
  });
}

async function listen(server, basePort, explicit) {
  const attempts = explicit ? 1 : 20;
  for (let port = basePort; port < basePort + attempts; port++) {
    try {
      await listenOnce(server, port);
      return server.address().port;
    } catch (err) {
      if (err.code !== 'EADDRINUSE') throw err;
      if (explicit) {
        const health = await probe(port);
        fail(
          health
            ? `port ${port} is used by ${health.hub ? 'the Klose hub' : `the Klose canvas for ${health.root}`}. Pick another with --port=N.`
            : `port ${port} is already in use by another program. Pick another with --port=N.`
        );
      }
    }
  }
  fail(`ports ${basePort}–${basePort + attempts - 1} are all in use. Pick one with --port=N.`);
}

async function startDetached(args, open) {
  const logFile = path.join(root, '.klose', 'server.log');
  await mkdir(path.dirname(logFile), { recursive: true });
  const log = openSync(logFile, 'a');
  const childArgs = args.filter((a) => a !== '--detach' && a !== '--open');
  const child = spawn(process.execPath, [__filename, 'serve', ...childArgs], {
    cwd: root,
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  let exited = null;
  child.on('exit', (code) => {
    exited = code ?? 1;
  });
  child.unref();

  const { port } = portFromArgs(args);
  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && exited === null) {
    const found = await findServer(root, port);
    if (found.state === 'running' && found.pid === child.pid) {
      console.log(`Klose is running at ${found.url} (in the background, pid ${found.pid})`);
      console.log('Stop it with: npx klose stop');
      if (open) openBrowser(found.url);
      return;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const tail = readFileSync(logFile, 'utf-8').trim().split('\n').slice(-5).join('\n');
  fail(`the background server didn't start. Last lines of ${relToRoot('.klose/server.log')}:\n${tail}`);
}

async function cmdServe(args) {
  const { port: basePort, explicit } = portFromArgs(args);
  const open = hasFlag(args, '--open');

  const existing = await findServer(root, basePort);
  if (existing.state === 'running') {
    console.log(`Klose is already running for this repo at ${existing.url}`);
    if (open) openBrowser(existing.url);
    return;
  }

  // A hub already serves every repo, this one included — a second server
  // would only give the same canvas a second address.
  const onHub = await hubUrlForRepo();
  if (onHub) {
    console.log(`The Klose hub is running — this repo's canvas is at ${onHub}`);
    if (open) openBrowser(onHub);
    return;
  }

  if (hasFlag(args, '--detach')) return startDetached(args, open);

  const publicDir = path.join(packageRoot, 'web', 'dist');
  const hasUi = existsSync(path.join(publicDir, 'index.html'));
  const server = createKloseServer({ cwd: root, publicDir: hasUi ? publicDir : undefined, version: VERSION });
  const port = await listen(server, basePort, explicit);
  const url = displayUrl(port);

  await writeServerInfo(root, { pid: process.pid, port, url, root, version: VERSION, startedAt: new Date().toISOString() });
  process.on('exit', () => removeServerInfoSync(root, process.pid));
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0));

  if (port !== basePort && basePort !== 0) console.log(`Port ${basePort} is busy, so Klose is using ${port} instead.`);
  console.log(`klose serving ${root} at ${url}`);
  if (!hasUi) {
    console.log('Note: the canvas UI isn\'t built in this install (web/dist is missing) — only the API is available.');
    console.log('      Reinstall klose from npm, or run "npm run build" if you\'re working on Klose itself.');
  }
  if (open) openBrowser(url);
}

// The hosted canvas (a web page given the repo folder, no server) leaves
// .klose/canvas.json while it has the repo open, touched every minute. A
// note from the last couple of minutes means the user is looking at the
// canvas right now, and nothing needs starting.
const HOSTED_CANVAS_FRESH_MS = 2 * 60 * 1000;

async function hostedCanvasFor(targetRoot) {
  try {
    const marker = JSON.parse(await readFile(path.join(targetRoot, '.klose', 'canvas.json'), 'utf-8'));
    const seenAt = Date.parse(marker.seenAt);
    if (marker.canvas !== 'hosted' || !Number.isFinite(seenAt) || Date.now() - seenAt > HOSTED_CANVAS_FRESH_MS) return null;
    return { url: typeof marker.url === 'string' ? marker.url : null, seenAt: marker.seenAt };
  } catch {
    return null;
  }
}

// Unlike `klose project ...`, which reads/writes .klose/ on disk directly and
// so always "succeeds" whether or not the server is running, this checks for a
// live server — and that it's serving *this* repo, not another one that
// happens to hold the port.
async function cmdStatus(args) {
  const shares = await share.listShares(root).catch(() => []);
  if (shares.length && !hasFlag(args, '--json')) {
    for (const s of shares) console.log(`Project ${s.projectId} is shared at ${s.url}`);
  }
  // Only there when there is something to say: the JSON shape stays what it was for everyone else.
  const shared = shares.length ? { shares } : {};
  const found = await findServer(root, portFromArgs(args).port);
  const running = found.state === 'running';
  const onHub = running ? null : await hubUrlForRepo();
  if (onHub) {
    if (hasFlag(args, '--json')) return printJson({ running: true, hub: true, url: onHub, root, ...shared });
    return console.log(`klose is running for this repo on the hub at ${onHub}`);
  }
  const hosted = running ? null : await hostedCanvasFor(root);
  if (hosted) {
    if (hasFlag(args, '--json')) return printJson({ running: false, hosted: true, url: hosted.url, seenAt: hosted.seenAt, root, ...shared });
    console.log(`The hosted canvas has this repo open${hosted.url ? ` at ${hosted.url}` : ''} (no server needed).`);
    return console.log('Sketches you add with "klose project" show up there within a second or two.');
  }
  if (hasFlag(args, '--json')) {
    return printJson({ running, url: found.url, port: found.port, root, ...shared, ...(found.pid ? { pid: found.pid } : {}), ...(found.otherRoot ? { otherRoot: found.otherRoot } : {}) });
  }
  if (running) return console.log(`klose is running for this repo at ${found.url}`);
  if (found.state === 'other') {
    console.log(`klose on port ${found.port} is serving a different repo (${found.otherRoot}).`);
  } else {
    console.log(`klose is not running for this repo.`);
  }
  if (shares.length) return console.log('The shared canvas above needs no server: the user opens the link.');
  console.log('Start it with: npx klose serve --detach');
  console.log('Or, if the user cannot reach this machine\u2019s browser: npx klose share <projectId>');
  process.exit(1);
}

async function cmdStop(args) {
  const found = await findServer(root, portFromArgs(args).port);
  if (found.state !== 'running') {
    await removeServerInfo(root);
    console.log('klose is not running for this repo.');
    return;
  }
  try {
    process.kill(found.pid, 'SIGTERM');
  } catch (err) {
    fail(`could not stop pid ${found.pid}: ${err.message}`);
  }
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && (await probe(found.port, 300))) {
    await new Promise((r) => setTimeout(r, 100));
  }
  await removeServerInfo(root);
  console.log(`Stopped klose at ${found.url}`);
}


// ----------------------------------------------------------------- setup

const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

// One command for the whole machine, in the order a new user needs it. The
// choices (which repos, start at login) are made on the welcome page, which
// the hub serves — so the terminal never asks a question.
async function cmdSetup(args) {
  console.log(`Klose ${VERSION} — setting up this machine\n`);

  const claudeDir = claudeHome();
  if (existsSync(claudeDir)) {
    const [sessions, recent] = await Promise.all([readLiveSessions(claudeDir), readRecentCwds(claudeDir)]);
    const open = sessions.length ? `${plural(sessions.length, 'session')} open, ` : '';
    console.log(`  ✓ Claude Code  found ${claudeDir.replace(os.homedir(), '~')} (${open}${plural(recent.length, 'folder')} used in the last 2 weeks)`);
  } else {
    console.log(`  ! Claude Code  not found at ${claudeDir}. Klose works alongside it — install it from`);
    console.log('                 https://claude.com/claude-code, then open it in a repo.');
  }

  const report = await installSkills(packageRoot, os.homedir());
  const changed = [...report.installed, ...report.updated];
  const names = (list) => list.map((n) => `/${n}`).join(', ');
  const skillsDir = path.join(os.homedir(), '.claude', 'skills').replace(os.homedir(), '~');
  console.log(changed.length ? `  ✓ Skills       ${names(changed)} → ${skillsDir}/` : `  ✓ Skills       ${names(report.unchanged)} (already up to date)`);
  for (const name of report.skipped) console.log(`  ! /${name}: you've edited this skill, so it was left alone (klose init --global --force replaces it)`);
  for (const name of report.backedUp) console.log(`  ! /${name}: your previous SKILL.md was saved as SKILL.md.bak`);

  let hub = await findHub();
  if (hub.state === 'running') {
    console.log(`  ✓ Hub          already running at ${hub.url}`);
  } else {
    hub = await startHubDetached(args.filter((a) => a !== '--no-open' && a !== '--no-tray'), false, { quiet: true });
    console.log(`  ✓ Hub          running at ${hub.url} (in the background)`);
  }

  if (process.platform === 'darwin' && !hasFlag(args, '--no-tray')) {
    if ((await findTray()).state === 'running') {
      console.log('  ✓ Menu bar     already running');
    } else if (!hasClang()) {
      console.log("  – Menu bar     skipped: it needs Apple's command line tools (xcode-select --install),");
      console.log('                 then run: npx klose tray');
    } else {
      // Its own process, so a failure here can't stop setup from finishing.
      const result = spawnSync(process.execPath, [__filename, 'tray'], { encoding: 'utf-8', timeout: 60000 });
      console.log(result.status === 0 ? '  ✓ Menu bar     Klose is up by the clock' : `  ! Menu bar     didn't start: ${(result.stderr || '').replace(/^klose: /, '').trim()}`);
    }
  }

  const welcome = `${hub.url}/welcome`;
  console.log(`\nNext: pick your repos and finish on the welcome page:\n  ${welcome}`);
  if (!hasFlag(args, '--no-open')) openBrowser(welcome);
  console.log('\nThen, in Claude Code, try one of');
  for (const p of SUGGESTED_PROMPTS) console.log(`  ${p.prompt}`);
  console.log("If /klose isn't in Claude Code's command list yet, restart Claude Code.");
}

// ------------------------------------------------------------------- hub

// If a hub is running, the URL of this repo's canvas on it — and make sure
// the hub lists the repo, since someone just asked about it here.
async function hubUrlForRepo() {
  const hub = await findHub();
  if (hub.state !== 'running') return null;
  await rememberRepo(root);
  return repoUrl(hub.url, root);
}

function isRepo(dir) {
  return dir !== os.homedir() && (existsSync(path.join(dir, '.git')) || existsSync(path.join(dir, '.klose')));
}

async function startHubDetached(args, open, { quiet = false } = {}) {
  const home = kloseHome();
  const logFile = path.join(home, 'hub.log');
  await mkdir(home, { recursive: true });
  const log = openSync(logFile, 'a');
  const childArgs = args.filter((a) => a !== '--detach' && a !== '--open');
  const child = spawn(process.execPath, [__filename, 'hub', ...childArgs], {
    cwd: invokedFrom,
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
  });
  let exited = null;
  child.on('exit', (code) => {
    exited = code ?? 1;
  });
  child.unref();

  const deadline = Date.now() + 10000;
  while (Date.now() < deadline && exited === null) {
    const found = await findHub();
    if (found.state === 'running' && found.pid === child.pid) {
      if (!quiet) {
        console.log(`The Klose hub is running at ${found.url} (in the background, pid ${found.pid})`);
        console.log('Stop it with: npx klose hub stop');
      }
      if (open) openBrowser(found.url);
      return found;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  const tail = readFileSync(logFile, 'utf-8').trim().split('\n').slice(-5).join('\n');
  fail(`the hub didn't start. Last lines of ${logFile}:\n${tail}`);
}

async function hubStart(args) {
  const { port: basePort, explicit } = portFromArgs(args);
  const open = hasFlag(args, '--open');

  const existing = await findHub();
  if (existing.state === 'running') {
    console.log(`The Klose hub is already running at ${existing.url}`);
    if (open) openBrowser(existing.url);
    return;
  }

  // Started from inside a repo: list it even if no agent has been there yet.
  if (isRepo(root)) await rememberRepo(root);

  if (hasFlag(args, '--detach')) return startHubDetached(args, open);

  const publicDir = path.join(packageRoot, 'web', 'dist');
  const hasUi = existsSync(path.join(publicDir, 'index.html'));
  // packageRoot and cli let the hub's setup page install the skills and start the menu bar app.
  const hub = { ...defaultHubOptions(), packageRoot, version: VERSION, cli: __filename };
  const server = createKloseServer({ hub, publicDir: hasUi ? publicDir : undefined, version: VERSION });
  const port = await listen(server, basePort, explicit);
  const url = displayUrl(port);

  await writeHubInfo({ pid: process.pid, port, url, version: VERSION, startedAt: new Date().toISOString() });
  process.on('exit', () => removeHubInfoSync(process.pid));
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, () => process.exit(0));

  if (port !== basePort && basePort !== 0) console.log(`Port ${basePort} is busy, so the hub is using ${port} instead.`);
  const repos = await listRepos();
  console.log(`klose hub serving ${repos.length} repo${repos.length === 1 ? '' : 's'} at ${url}`);
  if (!hasUi) {
    console.log('Note: the canvas UI isn\'t built in this install (web/dist is missing) — only the API is available.');
    console.log('      Reinstall klose from npm, or run "npm run build" if you\'re working on Klose itself.');
  }
  if (open) openBrowser(url);
}

async function hubStatus(args) {
  const hub = await findHub();
  const running = hub.state === 'running';
  const repos = await listRepos();
  if (hasFlag(args, '--json')) {
    return printJson({
      running,
      ...(running ? { url: hub.url, port: hub.port, pid: hub.pid } : {}),
      repos: repos.map((r) => ({ ...r, ...(running ? { url: repoUrl(hub.url, r.root) } : {}) })),
    });
  }
  console.log(running ? `The Klose hub is running at ${hub.url}` : 'The Klose hub is not running. Start it with: npx klose hub --detach');
  if (!repos.length) {
    console.log('\nNo repos found yet — open Claude Code in one, or run "klose hub add" inside it.');
  } else {
    console.log(`\n${repos.length} repo${repos.length === 1 ? '' : 's'}:`);
    for (const r of repos) {
      const agent = r.agent === 'working' ? 'agent working' : r.agent === 'idle' ? 'agent idle' : 'no agent';
      const counts = r.files ? `${r.files} file${r.files === 1 ? '' : 's'}, ${r.sketches} sketch${r.sketches === 1 ? '' : 'es'}${r.comments ? `, ${r.comments} comment${r.comments === 1 ? '' : 's'} waiting` : ''}` : 'no Klose files yet';
      console.log(`  ${r.name.padEnd(22)} ${agent.padEnd(14)} ${counts}`);
      console.log(`  ${' '.repeat(22)} ${running ? repoUrl(hub.url, r.root) : r.path}`);
    }
  }
  if (!running) process.exit(1);
}

async function hubStop() {
  const hub = await findHub();
  if (hub.state !== 'running') {
    await removeHubInfo();
    console.log('The Klose hub is not running.');
    return;
  }
  try {
    process.kill(hub.pid, 'SIGTERM');
  } catch (err) {
    fail(`could not stop pid ${hub.pid}: ${err.message}`);
  }
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && (await probe(hub.port, 300))) {
    await new Promise((r) => setTimeout(r, 100));
  }
  await removeHubInfo();
  console.log(`Stopped the Klose hub at ${hub.url}`);
}

async function hubAdd(args) {
  const target = args.find((a) => !a.startsWith('--'));
  const dir = target ? resolveRoot(path.resolve(invokedFrom, target)) : root;
  if (!existsSync(dir)) fail(`no such folder: ${dir}`);
  if (dir === os.homedir()) fail('your home directory is not a repo — run this inside a project, or pass its path');
  const added = await rememberRepo(dir);
  const hub = await findHub();
  console.log(added ? `Added ${dir} to the hub.` : `${dir} is already on the hub.`);
  console.log(hub.state === 'running' ? `Its canvas: ${repoUrl(hub.url, dir)}` : 'Start the hub with: npx klose hub --detach');
}

// ------------------------------------------------------------------ tray

async function trayStart(args) {
  if (process.platform !== 'darwin') {
    fail('the menu bar app is macOS-only for now. The hub works everywhere: npx klose hub --detach --open');
  }
  const running = await findTray();
  if (running.state === 'running') {
    console.log(`The Klose menu bar app is already running (pid ${running.pid}).`);
    return;
  }

  // The app shows the hub; bring that up first so its first look succeeds.
  const showPopover = hasFlag(args, '--open');
  if ((await findHub()).state !== 'running') await startHubDetached(args.filter((a) => a !== '--open'), false);

  let built;
  try {
    const alreadyBuilt = existsSync(trayBinary(packageRoot, VERSION));
    if (!alreadyBuilt) console.log('Building the menu bar app (first run only, a few seconds)…');
    built = await buildTray(packageRoot, VERSION);
  } catch (err) {
    fail(err.message);
  }

  const home = kloseHome();
  const log = openSync(path.join(home, 'tray.log'), 'a');
  const appArgs = ['--home', home, '--node', process.execPath, '--cli', __filename, ...(showPopover ? ['--show'] : [])];
  const child = spawn(built.binary, appArgs, {
    detached: true,
    stdio: ['ignore', log, log],
  });
  let exited = null;
  child.on('exit', (code) => {
    exited = code ?? 1;
  });
  child.unref();

  const deadline = Date.now() + 8000;
  while (Date.now() < deadline && exited === null) {
    const found = await findTray();
    if (found.state === 'running' && found.pid === child.pid) {
      console.log(`Klose is in your menu bar (pid ${found.pid}). Right-click it for Start at Login and Quit.`);
      console.log('Stop it with: npx klose tray stop');
      return;
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  fail(`the menu bar app didn't start. See ${path.join(home, 'tray.log')}`);
}

async function trayStatus(args) {
  const [tray, hub] = await Promise.all([findTray(), findHub()]);
  const running = tray.state === 'running';
  if (hasFlag(args, '--json')) {
    return printJson({
      running,
      ...(running ? { pid: tray.pid } : {}),
      hub: hub.state === 'running' ? { running: true, url: hub.url } : { running: false },
    });
  }
  console.log(running ? `The Klose menu bar app is running (pid ${tray.pid}).` : 'The Klose menu bar app is not running. Start it with: npx klose tray');
  console.log(hub.state === 'running' ? `The hub is running at ${hub.url}` : 'The hub is not running.');
  if (!running) process.exit(1);
}

async function trayStop() {
  const tray = await findTray();
  if (tray.state !== 'running') {
    await removeTrayInfo();
    console.log('The Klose menu bar app is not running.');
    return;
  }
  try {
    process.kill(tray.pid, 'SIGTERM');
  } catch (err) {
    fail(`could not stop pid ${tray.pid}: ${err.message}`);
  }
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline && (await findTray()).state === 'running') {
    await new Promise((r) => setTimeout(r, 100));
  }
  // SIGTERM doesn't give the app a chance to tidy up after itself.
  await removeTrayInfo();
  console.log('Quit the Klose menu bar app. The hub is still running; stop it with: npx klose hub stop');
}

async function cmdTray(args) {
  const sub = args.find((a) => !a.startsWith('--'));
  const rest = args.filter((a) => a !== sub);
  if (!sub || sub === 'start') return trayStart(rest);
  if (sub === 'status') return trayStatus(rest);
  if (sub === 'stop') return trayStop();
  fail(`unknown tray subcommand "${sub}"\n\n${COMMAND_HELP.tray}`);
}

async function cmdHub(args) {
  const sub = args.find((a) => !a.startsWith('--'));
  const rest = args.filter((a) => a !== sub);
  if (!sub || sub === 'start') return hubStart(rest);
  if (sub === 'status') return hubStatus(rest);
  if (sub === 'stop') return hubStop();
  if (sub === 'add') return hubAdd(rest);
  fail(`unknown hub subcommand "${sub}"\n\n${COMMAND_HELP.hub}`);
}

// --------------------------------------------------------------- update

function detectPackageManager(dir) {
  if (existsSync(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (existsSync(path.join(dir, 'yarn.lock'))) return 'yarn';
  return 'npm';
}

// Upgrades the `klose` devDependency, then re-copies the skill files from the
// freshly installed package — this process's own `packageRoot` is the OLD
// version once the install completes, so skills are read from
// node_modules/klose fresh rather than from `packageRoot`.
async function cmdUpdate(args) {
  const pm = detectPackageManager(root);
  const installArgs = pm === 'npm' ? ['install', '-D', 'klose@latest'] : ['add', '-D', 'klose@latest'];

  console.log(`Updating klose via ${pm} ${installArgs.join(' ')}...`);
  const result = spawnSync(pm, installArgs, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.error || result.status !== 0) fail('update failed — see output above');

  const newPackageRoot = path.join(root, 'node_modules', 'klose');
  let after = VERSION;
  try {
    after = JSON.parse(await readFile(path.join(newPackageRoot, 'package.json'), 'utf-8')).version;
  } catch {
    fail('installed, but could not find node_modules/klose to read its new version or refresh skills');
  }

  const report = await installSkills(newPackageRoot, root, { force: hasFlag(args, '--force') });
  console.log(`klose updated: ${VERSION} -> ${after}`);
  printSkillReport(report);
  if (VERSION !== after) {
    console.log('Instructions may have changed — expect a slightly different /klose flow next time.');
    const running = await findServer(root, DEFAULT_PORT);
    if (running.state === 'running') console.log('Restart the canvas to pick up the new version: npx klose stop && npx klose serve --detach');
  }
}

// -------------------------------------------------------------- cleanup

// Removes built sketches (the real component already lives in the repo, so
// the canvas copy is just clutter) and/or empty projects. Defaults to a dry
// run so the agent/user can see what would go before anything is deleted.
async function cmdCleanup(args) {
  const apply = hasFlag(args, '--yes', '-y');
  const filterFlags = args.filter((a) => a.startsWith('--') && a !== '--yes' && a !== '--json');
  const built = filterFlags.length === 0 || filterFlags.includes('--built');
  const emptyProjects = filterFlags.length === 0 || filterFlags.includes('--empty-projects');

  const report = await store.cleanup(root, { built, emptyProjects, apply });

  if (hasFlag(args, '--json')) return printJson({ apply, ...report });

  if (report.removedNodes.length === 0 && report.removedProjects.length === 0) {
    console.log('Nothing to clean up.');
    return;
  }
  for (const n of report.removedNodes) {
    console.log(`${apply ? 'Removed' : 'Would remove'} built sketch "${n.name}" from project "${n.projectName}"`);
  }
  for (const p of report.removedProjects) {
    console.log(`${apply ? 'Removed' : 'Would remove'} empty project "${p.projectName}" (${p.projectId})`);
  }
  if (!apply) {
    console.log('\nDry run — nothing changed. Re-run with --yes to apply.');
  }
}

// -------------------------------------------------------- data commands

// A project shared at a link (server/share.js) is kept in step around the
// commands that read or write it: what the user did on the shared canvas is
// pulled in before a read, what the agent wrote is pushed out after a write.
// Best effort — a share host that can't be reached is a warning, never a
// failure of the command itself.
async function syncShared(projectId) {
  let results;
  try {
    results = await share.syncAll(root, { projectId });
  } catch (err) {
    return process.stderr.write(`klose: could not sync the shared canvas: ${err.message}\n`);
  }
  for (const r of results) if (r.error) process.stderr.write(`klose: could not sync the shared canvas for ${r.projectId}: ${r.error}\n`);
}

/** Runs `work` on a project with its share pulled first (reads) and pushed after (writes). */
async function withShare(projectId, work, { pullFirst = true, pushAfter = true } = {}) {
  if (pullFirst) await syncShared(projectId);
  const result = await work();
  if (pushAfter) await syncShared(projectId);
  return result;
}

async function cmdShare(args) {
  const json = hasFlag(args, '--json');
  const hostArg = args.find((a) => a.startsWith('--host='));
  const host = hostArg ? hostArg.slice('--host='.length) : share.shareHostFromEnv();
  const positional = args.filter((a) => !a.startsWith('--'));
  const [first, second] = positional;
  const sub = ['list', 'pull', 'push', 'join', 'leave'].includes(first) ? first : first ? 'share' : null;
  const printLink = (r) => {
    if (json) return printJson(r);
    if (r.created) console.log(`Shared. Give the user this link (any browser, any device):\n\n  ${r.url}\n`);
    else if (r.joined) console.log(`Joined the share: project ${r.projectId} is now synced with\n\n  ${r.url}\n`);
    else console.log(`Already shared at\n\n  ${r.url}\n`);
    if (r.pulled) console.log('Pulled changes from the shared canvas.');
    if (r.pushed && !r.created) console.log('Pushed this checkout\u2019s version to the shared canvas.');
    if (!r.pulled && !r.pushed && !r.created) console.log('Already in sync.');
    if (r.created) console.log('From now on "klose feedback" pulls their comments and "klose project ..." pushes your sketches.');
  };
  try {
    switch (sub) {
      case 'share':
        return printLink(await share.createShare(root, first, { host }));
      case 'list': {
        const shares = await share.listShares(root);
        if (json) return printJson({ shares });
        if (!shares.length) return console.log('No shared projects in this checkout. Share one with: klose share <projectId>');
        for (const s of shares) console.log(`${s.projectId}  ${s.url}`);
        return;
      }
      case 'pull':
      case 'push': {
        const results = await share.syncAll(root, { projectId: second });
        if (!results.length) fail(second ? `project ${second} is not shared from this checkout` : 'no shared projects in this checkout');
        if (json) return printJson({ results });
        for (const r of results) {
          if (r.error) console.error(`${r.projectId}: ${r.error}`);
          else console.log(`${r.projectId}: ${r.pulled ? 'pulled' : ''}${r.pulled && r.pushed ? ' and ' : ''}${r.pushed ? 'pushed' : ''}${!r.pulled && !r.pushed ? 'in sync' : ''}  ${r.url}`);
        }
        if (results.some((r) => r.error)) process.exit(1);
        return;
      }
      case 'join':
        if (!second) fail('usage: klose share join <link>');
        return printLink({ ...(await share.joinShare(root, second)), joined: true });
      case 'leave': {
        if (!second) fail('usage: klose share leave <projectId>');
        const left = await share.leaveShare(root, second);
        if (json) return printJson({ ok: left });
        return console.log(left ? `Forgot the share for ${second}. The project is still in .klose/projects/.` : `Project ${second} was not shared from this checkout.`);
      }
      default:
        fail(`share needs a project id or a subcommand\n\n${COMMAND_HELP.share}`);
    }
  } catch (err) {
    if (err instanceof share.ShareError || err.code === 'PROJECT_NOT_FOUND' || err.code === 'INVALID_PROJECT_ID') fail(err.message);
    throw err;
  }
}

async function cmdProject(args) {
  const [sub, ...rest] = args;
  switch (sub) {
    case 'list':
      await syncShared();
      return printJson(await store.listProjects(root));
    case 'create':
      return printJson(await store.createProject(root, rest[0]));
    case 'get':
      if (!rest[0]) fail('usage: klose project get <id>');
      return printJson(await withShare(rest[0], () => store.getProject(root, rest[0]), { pushAfter: false }));
    case 'update': {
      const [id, json] = rest;
      if (!id || !json) fail('usage: klose project update <id> <json|@file.json>');
      const updates = await parseJsonArg(json);
      return printJson(await withShare(id, () => store.updateProject(root, id, updates)));
    }
    case 'delete':
      if (!rest[0]) fail('usage: klose project delete <id>');
      await store.deleteProject(root, rest[0]);
      await share.leaveShare(root, rest[0]);
      return printJson({ ok: true });
    case 'add-node': {
      const [id, json] = rest;
      if (!id || !json) fail('usage: klose project add-node <id> <json|@file.json>');
      const node = await parseJsonArg(json);
      return printJson(await withShare(id, () => store.addNode(root, id, node)));
    }
    case 'update-node': {
      const [id, nodeId, json] = rest;
      if (!id || !nodeId || !json) fail('usage: klose project update-node <id> <nodeId> <json|@file.json>');
      const updates = await parseJsonArg(json);
      return printJson(await withShare(id, () => store.updateNode(root, id, nodeId, updates)));
    }
    case 'lint': {
      const [id, nodeId] = rest.filter((a) => !a.startsWith('--'));
      if (!id || !nodeId) fail('usage: klose project lint <id> <nodeId> [--no-jev] [--json]');
      const result = await lintNode(root, id, nodeId, { jev: jevFromEnv(), useJev: !hasFlag(rest, '--no-jev') });
      if (hasFlag(rest, '--json')) return printJson(result);
      return printLint(result);
    }
    case 'classify': {
      const id = rest.find((a) => !a.startsWith('--'));
      if (!id) fail('usage: klose project classify <id> [--force] [--json]');
      let result;
      try {
        result = await classifyProject(root, id, { home: kloseHome(), jev: jevFromEnv(), force: hasFlag(rest, '--force') });
      } catch (err) {
        if (err instanceof JevError) fail(`could not classify: ${err.message}`);
        throw err;
      }
      if (hasFlag(rest, '--json')) return printJson(result);
      return printSketchClassification(result);
    }
    case 'export': {
      const id = rest.find((a) => !a.startsWith('--'));
      if (!id) fail('usage: klose project export <id> [--out=<dir>] [--json]');
      const outArg = rest.find((a) => a.startsWith('--out='));
      const outDir = outArg ? path.resolve(invokedFrom, outArg.slice('--out='.length)) : undefined;
      const result = await exportProject(root, id, outDir);
      const rel = path.relative(invokedFrom, result.dir) || '.';
      if (hasFlag(rest, '--json')) return printJson({ ...result, dir: rel });
      const n = result.files.length - 1;
      console.log(`Exported ${n} sketch${n === 1 ? '' : 'es'} to ${rel}/`);
      for (const f of result.files) console.log(`  ${f}`);
      return;
    }
    default:
      fail(`${sub ? `unknown project subcommand "${sub}"` : 'missing project subcommand'}\n\n${COMMAND_HELP.project}`);
  }
}

function printLint(result) {
  const { name, findings, tokens, jev } = result;
  const tokenLine = Object.entries(tokens).map(([k, n]) => `${n} ${k}`).join(', ') || 'none';
  if (!result.hasCode) return console.log(`"${name}" has no preview code to lint.`);
  console.log(`"${name}": ${result.classes} classes, ${findings.length} literal value${findings.length === 1 ? '' : 's'} (repo tokens: ${tokenLine})`);
  for (const f of findings) {
    const what = f.kind === 'palette' ? 'stock palette' : f.kind === 'arbitrary' ? 'arbitrary value' : 'stock scale';
    let tail = `${what}, ${f.candidates} ${f.namespace} token${f.candidates === 1 ? '' : 's'} available`;
    if (f.suggestion) {
      const pct = Math.round(f.suggestion.confidence * 100);
      tail = f.verdict === 'keep' ? `keep (no token fits, ${pct}% for the closest)` : `${f.verdict === 'replace' ? '→' : '?→'} ${f.suggestion.replacement} (${f.suggestion.token}, ${pct}%)`;
    }
    console.log(`  ${f.class.padEnd(28)} ${tail}`);
  }
  if (result.truncated) console.log(`  … more; showing the first ${findings.length}`);
  if (jev.error) console.error(`Jev couldn't suggest replacements: ${jev.error}. The findings above are from the local check.`);
  else if (!jev.asked && findings.some((f) => f.candidates > 0)) console.error('Set TYPESAFE_API_KEY to have Jev suggest which token each should become.');
}

const wroteFiles = (setup) => setup.files.filter((f) => f.result === 'created' || f.result === 'updated').map((f) => f.file);

// Automatic harness setup during any other command (marking a card built) is
// reported on stderr, so a --json answer on stdout stays valid JSON.
function reportAutoSetup() {
  for (const setup of takeAutoSetupNotices()) {
    process.stderr.write(
      `klose: set up the component harness (${wroteFiles(setup).join(', ')}), so built cards render your real components ` +
        `through ${setup.config.devServer}. To turn this off: klose harness auto off\n`
    );
  }
  for (const { id, name, problem } of takeHarnessProblems()) {
    process.stderr.write(`klose: "${name || 'Untitled sketch'}" (${id}) is not drawn by your dev server: ${problem}. Fix that and it will be.\n`);
  }
}

async function cmdHarness(args) {
  const [sub, ...rest] = args;
  const flag = (name) => {
    const hit = rest.find((a) => a === name || a.startsWith(`${name}=`));
    return hit && hit.includes('=') ? hit.slice(name.length + 1) : undefined;
  };
  const json = hasFlag(rest, '--json');
  const force = hasFlag(rest, '--force');
  try {
    if (sub === 'auto') {
      const want = rest.find((a) => !a.startsWith('--'));
      if (want !== undefined && want !== 'on' && want !== 'off') fail('usage: klose harness auto [on|off]');
      let setup = null;
      if (want) {
        await writeSettings(root, { harness: want === 'on' ? 'auto' : 'off' });
        if ((await harnessSetting(root)).value === 'auto') setup = await ensureHarness(root, store);
        takeAutoSetupNotices();
      }
      const { value, source } = await harnessSetting(root);
      if (json) return printJson({ harness: value, source, ...(setup ? { files: setup.files, config: setup.config } : {}) });
      console.log(`Component harness: ${value === 'auto' ? 'on' : 'off'}${source === 'env' ? ' (KLOSE_HARNESS overrides .klose/settings.json)' : source === 'default' ? ' (the default)' : ''}`);
      if (setup) {
        console.log(`Set up: ${wroteFiles(setup).join(', ')}`);
        console.log(`Start your dev server (${setup.config.devServer}); built cards then render your real components.`);
      }
      return;
    }
    if (sub === 'sketches') {
      const want = rest.find((a) => !a.startsWith('--'));
      if (want !== undefined && want !== 'real' && want !== 'sandbox') fail('usage: klose harness sketches [real|sandbox]');
      if (want) {
        await writeSettings(root, { sketches: want });
        await ensureHarness(root, store);
        takeAutoSetupNotices();
      }
      const { value, source } = await sketchSetting(root);
      const config = (await harnessSetting(root)).value === 'off' ? null : await loadHarnessConfig(root);
      const real = value === 'real' && !!config;
      const pending = real ? await pendingSketches(root, await readAllProjects(store, root), config) : [];
      if (json) return printJson({ sketches: value, source, real, sketchDir: real ? config.sketchDir || 'klose.sketches' : null, pending });
      const where = source === 'env' ? ' (KLOSE_SKETCHES overrides .klose/settings.json)' : source === 'default' ? ' (the default)' : '';
      if (real) console.log(`Sketches: drawn by your bundler, with real imports${where}. Their files are in ${config.sketchDir || 'klose.sketches'}/.`);
      else if (value === 'real') console.log(`Sketches: drawn in the sandbox, because this repo has no component harness in use (klose harness init)${where}.`);
      else console.log(`Sketches: drawn in the sandbox only${where}.`);
      if (pending.length) console.log(`${plural(pending.length, 'sketch', 'sketches')} came from somewhere else and ${pending.length === 1 ? 'stays' : 'stay'} in the sandbox until accepted: klose harness accept <project>`);
      return;
    }
    if (sub === 'accept') {
      const [ref, nodeRef] = rest.filter((a) => !a.startsWith('--'));
      if (!ref) fail('usage: klose harness accept <project> [<sketch id> | --all]');
      const config = await loadHarnessConfig(root);
      if (!config) fail('No klose.config.json here. Run "klose harness init" first.');
      const project = await findProject(ref);
      const projects = await readAllProjects(store, root);
      const waiting = new Set(await pendingSketches(root, projects, config));
      const pending = withVariants(project.nodes).filter((n) => waiting.has(n.id));
      const all = hasFlag(rest, '--all');
      if (!nodeRef && !all) {
        if (json) return printJson({ pending: pending.map((n) => ({ id: n.id, name: n.name })) });
        if (!pending.length) return console.log(`No sketch in "${project.name}" is waiting to be accepted.`);
        console.log(`Waiting in "${project.name}" (their code did not come from this machine):`);
        for (const n of pending) console.log(`  ${n.id}  ${n.name || 'Untitled sketch'}`);
        console.log('\nRead the code ("klose project get"), then: klose harness accept <project> <sketch id>, or --all');
        return;
      }
      const chosen = all ? pending : pending.filter((n) => n.id === nodeRef);
      if (!all && !chosen.length) fail(`no sketch ${JSON.stringify(nodeRef)} is waiting in "${project.name}" (run "klose harness accept ${ref}" to list them)`);
      const accepted = await acceptPendingSketches(root, chosen, projects);
      if (json) return printJson({ accepted });
      console.log(`Accepted ${plural(accepted.length, 'sketch', 'sketches')}. ${accepted.length === 1 ? 'It is' : 'They are'} now written into the repo and drawn by your bundler.`);
      return;
    }
    if (sub === 'init') {
      if ((await harnessSetting(root)).value === 'off') process.stderr.write('klose: the harness is turned off for this repo, so the canvas will not use it until you run "klose harness auto on".\n');
      const projects = await readAllProjects(store, root);
      const result = await initHarness(root, {
        force,
        devServer: flag('--dev-server'),
        harnessPath: flag('--harness-path'),
        providers: flag('--providers'),
        projects,
      });
      if (json) return printJson(result);
      for (const { file, result: what } of result.files) console.log(`${what.padEnd(9)} ${file}`);
      if (result.files.some((f) => f.result === 'skipped')) console.log('Some generated files were edited by hand and left alone. Use --force to regenerate them.');
      if (result.manual) console.log(`\n${result.manual}`);
      console.log(`\nStart your dev server (${result.config.devServer}), then mark a card built: it appears in klose.registry.ts and renders on the canvas.`);
      return;
    }
    if (sub === 'sync') {
      const projects = await readAllProjects(store, root);
      const { result, keys, sketches, pages, blocked } = await syncRegistry(root, projects, { force });
      const left = blockedCards(projects, await loadHarnessConfig(root), blocked);
      if (json) return printJson({ result, components: keys, sketches, pages, blocked: left });
      console.log(`${result}: klose.registry.ts (${keys.length} component${keys.length === 1 ? '' : 's'}${sketches.keys.length ? `, ${sketches.keys.length} of them sketches` : ''})`);
      if (result === 'skipped') console.log('klose.registry.ts was edited by hand and left alone. Use --force to regenerate it.');
      for (const f of [...sketches.files, ...pages]) if (f.result !== 'unchanged') console.log(`${f.result.padEnd(9)} ${f.file}`);
      for (const [id, why] of Object.entries(left)) console.log(`left out  ${id}: ${why}`);
      if (sketches.pending.length) console.log(`${plural(sketches.pending.length, 'sketch', 'sketches')} waiting to be accepted (klose harness accept <project>).`);
      return;
    }
  } catch (err) {
    if (err instanceof HarnessError) fail(err.message);
    throw err;
  }
  fail('usage: klose harness <auto|sketches|accept|init|sync> (see "klose help harness")');
}

async function cmdRoutes(args) {
  const routes = await discoverRoutes(root, { harnessPath: await harnessPathOf(root) });
  if (hasFlag(args, '--json')) return printJson(routes);
  if (!routes.length) {
    const routers = await detectRouters(root);
    return console.log(routers.length ? `No routes found for ${routers.join(', ')}.` : 'No router found: klose routes reads expo-router, Next.js and React Router projects.');
  }
  const width = Math.max(...routes.map((r) => r.path.length));
  for (const r of routes) console.log(`${r.path.padEnd(width)}  ${r.kind.padEnd(6)}  ${r.file}`);
  const pages = routes.filter((r) => r.kind === 'page').length;
  console.log(`\n${plural(pages, 'page')} of ${plural(routes.length, 'route')}. "klose map" puts the pages on the canvas.`);
}

async function cmdMap(args) {
  const json = hasFlag(args, '--json');
  const options = { params: {} };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--json') continue;
    const [flag, inline] = args[i].split(/=(.*)/s);
    if (!['--dev-server', '--project', '--param'].includes(flag)) fail(`unknown map option: ${args[i]}\n\n${COMMAND_HELP.map}`);
    const value = inline ?? args[++i];
    if (!value || value.startsWith('--')) fail(`${flag} needs a value`);
    if (flag === '--param') {
      const eq = value.indexOf('=');
      if (eq < 1) fail(`--param takes name=value, got ${JSON.stringify(value)}`);
      options.params[value.slice(0, eq)] = value.slice(eq + 1);
    } else {
      options[flag === '--project' ? 'project' : 'devServer'] = value;
    }
  }

  const routers = await detectRouters(root);
  const routes = await discoverRoutes(root, { harnessPath: await harnessPathOf(root), routers });
  if (!routes.some((r) => r.kind === 'page')) {
    fail(routers.length ? `no page routes found for ${routers.join(', ')}` : 'no router found: klose map reads expo-router, Next.js and React Router projects');
  }
  // An app set up with stand-ins is shown from there, and its parameters come from the stand-in data.
  let stage = null;
  try {
    stage = options.devServer ? null : await loadStage(root);
  } catch (err) {
    process.stderr.write(`klose: ${STAGE_FILE} can't be used: ${err.message}\n`);
  }
  const devServer = options.devServer || (stage && (await stageInfo(root)).devServer) || (stage ? `http://localhost:${stage.port}` : await defaultDevServer(root, routers));
  const graph = await readFlowGraph(root);

  let project;
  if (options.project) {
    project = await store.getProject(root, options.project);
  } else {
    const existing = (await store.listProjects(root)).find((p) => p.name === DEFAULT_MAP_PROJECT);
    project = existing ? await store.getProject(root, existing.id) : null;
  }
  let plan;
  try {
    plan = planMap({ routes, nodes: project?.nodes || [], devServer, params: options.params, graph, ...(stage ? { paramsFor: (route) => routeParams(route, stage) } : {}) });
  } catch (err) {
    fail(err.message);
  }
  const created = !project;
  if (!project) project = await store.createProject(root, DEFAULT_MAP_PROJECT);

  const result = await withShare(project.id, async () => {
    const added = [];
    for (const node of plan.add) added.push(await store.addNode(root, project.id, node));
    for (const { id, updates } of plan.fill) await store.updateNode(root, project.id, id, updates);
    return {
      projectId: project.id,
      projectName: project.name,
      created,
      devServer: devServer.replace(/\/+$/, ''),
      added: added.map((n) => ({ id: n.id, route: n.route, url: n.url || null })),
      filled: plan.fill.map((f) => ({ id: f.id, route: f.route, url: f.updates.url })),
      kept: plan.kept,
      needParams: plan.needParams,
      missing: plan.missing,
    };
  }, { pullFirst: false });
  if (json) return printJson(result);

  console.log(`${created ? 'Created' : 'Updated'} "${result.projectName}" (${result.projectId}) against ${result.devServer}`);
  console.log(`  ${plural(result.added.length, 'route')} added, ${result.kept.length} already on the canvas${result.filled.length ? `, ${result.filled.length} given a frame` : ''}`);
  for (const n of result.added) console.log(`  + ${n.route}${n.url ? '' : '  (no frame yet)'}`);
  for (const n of result.needParams) console.log(`  ? ${n.route} needs ${n.params.map((p) => `--param ${p}=<value>`).join(' ')}`);
  for (const m of result.missing) console.log(`  - ${m.route} is no longer a route (${plural(m.nodeIds.length, 'card')} left on the canvas)`);
  console.log('\nRun /klose-map to have your agent add the states of each route.');
}

async function cmdLint(args) {
  const inputs = args.filter((a) => !a.startsWith('--'));
  if (!inputs.length) fail(`lint needs a file or folder\n\n${COMMAND_HELP.lint}`);
  const useJev = hasFlag(args, '--jev');
  const result = await lintFiles(root, inputs, { cwd: invokedFrom, jev: jevFromEnv(), useJev });
  for (const m of result.missing) process.stderr.write(`klose: no file or folder at ${m}\n`);
  if (hasFlag(args, '--json')) return printJson(result);
  return printFileLint(result, useJev);
}

function printFileLint(result, useJev) {
  const { files, tokens, jev } = result;
  const tokenLine = Object.entries(tokens).map(([k, n]) => `${n} ${k}`).join(', ') || 'none';
  if (!files.length) return console.log(`Nothing to lint${result.missing.length ? '' : ' (no source files found)'}.`);
  if (!Object.keys(tokens).length) {
    console.log('This repo has no design tokens Klose can find (run "klose theme"), so there is nothing to check literals against.');
    return;
  }
  for (const f of files) {
    if (!f.findings.length) continue;
    console.log(`${f.file}: ${f.findings.length} literal value${f.findings.length === 1 ? '' : 's'} in ${f.classes} classes`);
    for (const x of f.findings) {
      const where = x.lines.length ? `line${x.lines.length === 1 ? '' : 's'} ${x.lines.join(', ')}` : '';
      const what = x.kind === 'palette' ? 'stock palette' : x.kind === 'arbitrary' ? 'arbitrary value' : 'stock scale';
      let tail = `${what}, ${x.candidates} ${x.namespace} token${x.candidates === 1 ? '' : 's'} available`;
      if (x.suggestion) {
        const pct = Math.round(x.suggestion.confidence * 100);
        tail = x.verdict === 'keep' ? `keep (no token fits, ${pct}% for the closest)` : `${x.verdict === 'replace' ? '→' : '?→'} ${x.suggestion.replacement} (${x.suggestion.token}, ${pct}%)`;
      }
      console.log(`  ${x.class.padEnd(28)} ${where.padEnd(14)} ${tail}`);
    }
    if (f.truncated) console.log(`  … more; showing the first ${f.findings.length}`);
  }
  const clean = result.scanned - result.withFindings;
  const summary = [`${result.scanned} file${result.scanned === 1 ? '' : 's'}`, `${result.findings} literal value${result.findings === 1 ? '' : 's'} in ${result.withFindings} file${result.withFindings === 1 ? '' : 's'}`];
  if (clean) summary.push(`${clean} clean`);
  console.log(`${summary.join(', ')} (repo tokens: ${tokenLine})`);
  if (result.truncated) console.error(`klose: stopped after ${result.scanned} files — point lint at a smaller folder`);
  if (result.skipped) console.error(`klose: skipped ${result.skipped} file${result.skipped === 1 ? '' : 's'} that could not be read or were too large`);
  for (const e of new Set(jev.errors)) console.error(`Jev couldn't suggest replacements: ${e}. The findings above are from the local check.`);
  if (useJev && !jev.asked && result.findings && !jevFromEnv().apiKey) console.error('Set TYPESAFE_API_KEY to have Jev suggest which token each should become.');
}

function printSketchClassification({ summary, sketches }) {
  for (const s of sketches) {
    const c = s.classification;
    if (!c) {
      console.log(`${s.name || 'Untitled sketch'}: not classified`);
      continue;
    }
    const pct = c.roleConfidence != null ? ` (${Math.round(c.roleConfidence * 100)}%)` : '';
    console.log(`${s.name || 'Untitled sketch'}: ${c.role} · ${c.kind}${pct}`);
    for (const o of s.overlaps) console.log(`  looks like a second ${c.kind} primitive: ${o.name} (${o.file})`);
  }
  const parts = [`${summary.classified} classified`, `${summary.cached} cached`];
  if (summary.failed) parts.push(`${summary.failed} failed`);
  console.log(parts.join(', '));
  if (summary.error) console.error(`Jev: ${summary.error}`);
  if (!summary.classifiedPrimitives) console.error('No classified primitives in the repo to compare with — run "klose components --classify" first.');
}

// Search the host repo's real components — so the agent can reuse what already
// exists instead of re-sketching it. `--json` for machine output; default is a
// short human-readable list. `--rank` asks Jev which component fits a need.
async function cmdComponents(args) {
  const flags = args.filter((a) => a.startsWith('--'));
  const query = args.filter((a) => !a.startsWith('--')).join(' ');
  const json = flags.includes('--json');
  const home = kloseHome();

  if (flags.includes('--classify')) await classifyOrFail(json);
  const data = await enrichedIndex(root, { home, force: true });

  if (flags.includes('--rank')) {
    const ranking = flags.includes('--all-repos')
      ? await rankAllOrWarn(query, flags)
      : await rankOrWarn(data.components, query, flags);
    if (ranking) return printRanking(data, query, ranking, flags);
  }

  const components = filterComponents(data.components, query);
  if (json) {
    return printJson({ ...data, count: components.length, components });
  }

  const where = `${data.repo.name}${data.repo.branch ? ` (${data.repo.branch})` : ''} — ${data.repo.root}`;
  if (components.length === 0) {
    console.log(`Repo: ${where}`);
    console.log(query ? `No components match "${query}".` : 'No components found in this repo.');
    return;
  }
  console.log(`Repo: ${where}`);
  console.log(`${components.length} component${components.length === 1 ? '' : 's'}${query ? ` matching "${query}"` : ''}:\n`);
  for (const c of components) printComponent(c);
  printDuplicates(data.duplicates);
}

// Runs before listing, so the listing shows the answers. Asked for explicitly,
// so a missing key or a failed run is an error, not a quiet fallback.
async function classifyOrFail(json) {
  const jev = jevFromEnv();
  if (!jev.apiKey) fail('--classify needs TYPESAFE_API_KEY (from https://typesafe.ai). Without it, the plain index still works.');
  process.stderr.write('klose: asking Jev what each new component is (names, paths, props and doc comments; no source code)…\n');
  let last = 0;
  const summary = await classifyRepo(root, {
    home: kloseHome(),
    jev,
    onProgress: ({ done, of }) => {
      if (json || (done !== of && Date.now() - last < 1000)) return;
      last = Date.now();
      process.stderr.write(`klose:   ${done}/${of}\n`);
    },
  });
  const parts = [`${summary.classified} classified`, `${summary.cached} already known`];
  if (summary.failed) parts.push(`${summary.failed} failed`);
  process.stderr.write(`klose: ${parts.join(', ')}${summary.error ? ` (first error: ${summary.error})` : ''}\n`);
  if (summary.failed && !summary.classified && !summary.cached) fail(`Jev couldn't classify any component: ${summary.error}`);
}

function printDuplicates(duplicates = []) {
  if (!duplicates.length) return;
  console.log('\nPrimitives that may do the same job (worth a look before adding another):');
  for (const d of duplicates) console.log(`  ${d.kind.padEnd(11)} ${d.components.map((c) => c.name).join(', ')}`);
}

// --all-repos: every repo the hub would list, plus this one.
async function rankAllOrWarn(query, flags) {
  const repos = await listRepos();
  if (!repos.some((r) => r.root === root)) repos.push({ id: 'here', name: path.basename(root), root });
  const fallback = (why) => {
    process.stderr.write(`klose: --rank skipped (${why}); showing text matches in this repo instead.\n`);
    return null;
  };
  const jev = jevFromEnv();
  if (!jev.apiKey) return fallback('TYPESAFE_API_KEY is not set');
  if (!query.trim()) return fallback('describe what you want to build');
  process.stderr.write(`klose: asking Jev to rank components across ${repos.length} repo${repos.length === 1 ? '' : 's'} (names, paths, props and doc comments; no source code)…\n`);
  try {
    return await rankAcrossRepos(repos, query, { jev });
  } catch (err) {
    return fallback(`Jev: ${err.message}`);
  }
}

function printComponent(c, prefix = '') {
  const props = c.props.length ? `  props: ${c.props.map((p) => p.name + (p.optional ? '?' : '')).join(', ')}` : '';
  const tag = c.role ? `  [${c.role} · ${c.kind}]` : '';
  const where = c.repo ? `${c.repo.name}: ` : '';
  console.log(`  ${prefix}${c.name}  —  ${where}${c.file}:${c.line}${tag}`);
  if (c.description) console.log(`    ${' '.repeat(prefix.length)}${c.description}`);
  if (props) console.log(`${' '.repeat(prefix.length)}${props}`);
}

// Returns the Jev ranking, or null after explaining on stderr why the plain
// text search is shown instead — ranking is a speed-up, never a hard dependency.
async function rankOrWarn(components, query, flags) {
  const apiKey = process.env.TYPESAFE_API_KEY;
  const fallback = (why) => {
    process.stderr.write(`klose: --rank skipped (${why}); showing text matches instead.\n`);
    return null;
  };
  if (!apiKey) return fallback('TYPESAFE_API_KEY is not set');
  if (!query.trim()) return fallback('describe what you want to build, e.g. klose components "pricing table with a monthly/annual toggle" --rank');
  if (!components.length) return null;
  process.stderr.write(`klose: asking Jev to rank ${Math.min(components.length, MAX_CANDIDATES)} components (names, paths, props and doc comments; no source code)…\n`);
  try {
    return await rankComponents(components, query, {
      apiKey,
      baseUrl: process.env.TYPESAFE_BASE_URL || JEV_DEFAULT_BASE_URL,
    });
  } catch (err) {
    return fallback(`Jev: ${err.message}`);
  }
}

const VERDICT_TEXT = {
  reuse: 'an existing component fits — reuse or extend the top match',
  partial: 'partial fit — check the top matches before sketching something new',
  new: 'nothing here does this job — sketch a new component',
};

function printRanking(data, query, ranking, flags) {
  const topArg = flags.find((f) => f.startsWith('--top='));
  const top = Math.max(1, Number.parseInt(topArg?.slice('--top='.length), 10) || 5);
  const json = flags.includes('--json');
  const shown = ranking.ranked.slice(0, top);
  if (json) {
    return printJson({
      ...data,
      query,
      ranking: {
        source: 'jev',
        model: ranking.model,
        exists: ranking.exists,
        verdict: ranking.verdict,
        considered: ranking.considered,
        total: ranking.total,
      },
      count: shown.length,
      components: shown,
    });
  }
  const acrossRepos = ranking.ranked.some((c) => c.repo);
  const where = `${data.repo.name}${data.repo.branch ? ` (${data.repo.branch})` : ''} — ${data.repo.root}`;
  console.log(acrossRepos ? `Across every repo the hub knows (${new Set(ranking.ranked.map((c) => c.repo.name)).size})` : `Repo: ${where}`);
  console.log(`Ranked by Jev for "${query}"`);
  console.log(`Fit: ${ranking.exists.toFixed(2)} — ${VERDICT_TEXT[ranking.verdict]}`);
  if (ranking.considered < ranking.total) {
    console.log(`(ranked the ${ranking.considered} of ${ranking.total} components that best matched the query's words)`);
  }
  console.log('');
  for (const c of shown) printComponent(c, `${c.relevance.toFixed(2)}  `);
}

async function cmdTheme(args) {
  const theme = await loadTheme(root, { force: true });
  if (hasFlag(args, '--json')) return printJson(theme);
  if (hasFlag(args, '--css')) return process.stdout.write(theme.css + '\n');
  if (!theme.sources.length) {
    console.log('No design tokens found — previews render with stock Tailwind.');
  } else {
    console.log(`${theme.tokenCount} token${theme.tokenCount === 1 ? '' : 's'} applied to every preview:`);
    for (const s of theme.sources) console.log(`  ${s.file}  (${s.count})`);
  }
  for (const w of theme.warnings) console.log(`! ${w}`);
}

async function cmdFeedback(args) {
  const projectArg = args.find((arg) => arg.startsWith('--project='));
  const projectId = projectArg ? projectArg.slice('--project='.length) : undefined;
  if (hasFlag(args, '--triage')) {
    let result;
    try {
      result = await triageProject(root, { projectId: projectId || null, jev: jevFromEnv(), force: hasFlag(args, '--force') });
    } catch (err) {
      if (err instanceof JevError) fail(`could not triage: ${err.message}`);
      throw err;
    }
    if (result.summary.error) console.error(`Jev: ${result.summary.error}`);
    return printJson({ count: result.feedback.length, triage: result.summary, feedback: result.feedback });
  }
  await syncShared(projectId);
  const feedback = await store.listFeedback(root, { projectId, includeResolved: hasFlag(args, '--all') });
  // JSON is the default: this command is primarily an agent integration
  // surface, and stable structured output is safer than parsing prose.
  const chosen = await store.listChosen(root, { projectId });
  return printJson({ count: feedback.length, feedback, ...(chosen.length ? { chosen } : {}) });
}

async function cmdResolve(args) {
  const noteArg = args.find((arg) => arg.startsWith('--note='));
  const note = noteArg ? noteArg.slice('--note='.length).trim() : undefined;
  const [projectId, nodeId, ...commentIds] = args.filter((arg) => !arg.startsWith('--'));
  if (!projectId || !nodeId) fail(`resolve needs a project id and a node id\n\n${COMMAND_HELP.resolve}`);
  const result = await withShare(projectId, () => store.resolveComments(root, projectId, nodeId, commentIds, { note }));
  return printJson(result);
}

const flagValue = (args, name) => args.find((a) => a.startsWith(`${name}=`))?.slice(name.length + 1);

async function cmdComment(args) {
  const [sub, ...given] = args.filter((a) => a !== '--json'); // it always prints JSON
  // `--on "Save"` as well as `--on="Save"`.
  const rest = [];
  for (let i = 0; i < given.length; i++) rest.push(/^--(on|tag|variant)$/.test(given[i]) && i + 1 < given.length ? `${given[i]}=${given[++i]}` : given[i]);
  const [projectId, nodeId, ...words] = rest.filter((a) => !/^--(on|tag|variant)=/.test(a));
  if (sub === 'add') {
    const [text] = words;
    if (!projectId || !nodeId || !text?.trim() || words.length > 1) fail(`comment add needs a project id, a node id and the text (in quotes)\n\n${COMMAND_HELP.comment}`);
    const on = flagValue(rest, '--on')?.trim().replace(/\s+/g, ' ');
    const tagName = flagValue(rest, '--tag')?.toLowerCase();
    if (tagName && !on) fail('--tag goes with --on="<the element\'s text>"');
    // A clicked element keeps the first 100 characters of its text (lib/elementInfo.js).
    const element = on ? (tagName ? { text: on.slice(0, 100), tagName } : { text: on }) : undefined;
    return printJson(await withShare(projectId, () => store.addComment(root, projectId, nodeId, { text: text.trim(), element, variant: flagValue(rest, '--variant') })));
  }
  if (sub === 'reply') {
    const [commentId, text] = words;
    if (!projectId || !nodeId || !commentId || !text?.trim() || words.length > 2) fail(`comment reply needs a project id, a node id, a comment id and the text (in quotes)\n\n${COMMAND_HELP.comment}`);
    return printJson(await withShare(projectId, () => store.replyToComment(root, projectId, nodeId, commentId, { text: text.trim() })));
  }
  fail(`${sub ? `unknown comment subcommand "${sub}"` : 'missing comment subcommand'}\n\n${COMMAND_HELP.comment}`);
}

async function cmdVariant(args) {
  const [sub, projectId, nodeId, ...rest] = args.filter((a) => a !== '--json');
  const usage = () => fail(`${sub ? `klose variant ${sub} is missing something` : 'missing variant subcommand'}\n\n${COMMAND_HELP.variant}`);
  if (!['add', 'list', 'update', 'remove', 'keep', 'built'].includes(sub)) fail(`${sub ? `unknown variant subcommand "${sub}"` : 'missing variant subcommand'}\n\n${COMMAND_HELP.variant}`);
  if (!projectId || (sub !== 'list' && !nodeId)) usage();
  if (sub === 'list') {
    await syncShared(projectId);
    if (!nodeId) return printJson({ chosen: await store.listChosen(root, { projectId }) });
    const node = (await store.getProject(root, projectId)).nodes?.find((n) => n.id === nodeId);
    if (!node) fail(`no sketch ${JSON.stringify(nodeId)} in that project`);
    return printJson({ variants: node.variants || [] });
  }
  if (sub === 'add') {
    if (!rest[0]) usage();
    const given = await parseJsonArg(rest[0]);
    const list = Array.isArray(given) ? given : [given];
    if (!list.length || !list.every((v) => v && typeof v === 'object' && typeof v.code === 'string' && v.code.trim())) fail('every variant needs "code"');
    return printJson(await withShare(projectId, () => store.addVariants(root, projectId, nodeId, list)));
  }
  if (sub === 'update') {
    if (!rest[1]) usage();
    const updates = await parseJsonArg(rest[1]);
    if (!updates || typeof updates !== 'object' || Array.isArray(updates)) fail('what to change must be a JSON object, e.g. {"name":"Quieter"}');
    return printJson(await withShare(projectId, () => store.updateVariant(root, projectId, nodeId, rest[0], updates)));
  }
  if (sub === 'remove') {
    if (!rest.length) usage();
    return printJson(await withShare(projectId, () => store.removeVariants(root, projectId, nodeId, rest)));
  }
  if (sub === 'built') return printJson(await withShare(projectId, () => store.markVariantBuilt(root, projectId, nodeId)));
  if (!rest[0]) usage();
  return printJson(await withShare(projectId, () => store.chooseVariant(root, projectId, nodeId, rest[0] === 'original' ? null : rest[0])));
}

// ------------------------------------------------------------------ flow

// A project by id, or by its exact name (flows are usually spoken of by name).
async function findProject(ref) {
  if (isValidId(ref)) return store.getProject(root, ref);
  const named = (await store.listProjects(root)).filter((p) => p.name.toLowerCase() === ref.toLowerCase());
  if (!named.length) fail(`no project with the id or name ${JSON.stringify(ref)} (see "klose project list")`);
  if (named.length > 1) fail(`${named.length} projects are named ${JSON.stringify(ref)}; use the id: ${named.map((p) => p.id).join(', ')}`);
  return store.getProject(root, named[0].id);
}

function printFlowStatus(status) {
  const { totals } = status;
  if (!status.isFlow) return console.log(`"${status.projectName}" has no flow frames (none of its sketches has a step). Create one with "klose flow create".`);
  console.log(`${status.projectName}: ${totals.steps} step${totals.steps === 1 ? '' : 's'}, ${totals.frames} frame${totals.frames === 1 ? '' : 's'} — ${totals.approved} approved, ${totals.built} built, ${totals.ready} ready to build, ${totals.blocked} blocked`);
  for (const step of status.steps) {
    console.log(`\n  Step ${step.step}`);
    for (const f of step.states) {
      const mark = f.status === 'built' ? '■' : f.approval === 'approved' ? '✓' : f.approval === 'changes' ? '!' : '·';
      const what =
        f.status === 'built'
          ? `built → ${f.builtFilePath || '(no file path recorded)'}`
          : status.blocked.find((b) => b.nodeId === f.nodeId)?.reason || 'ready to build';
      console.log(`    ${mark} ${f.state.padEnd(14)} ${what.padEnd(28)} ${f.nodeId}`);
    }
  }
  if (status.complete) console.log('\nEvery frame is built.');
  else if (totals.ready) console.log(`\nBuild the ${totals.ready} ready frame${totals.ready === 1 ? '' : 's'}; leave the rest until the user approves them.`);
  else console.log('\nNothing is ready to build: waiting on the user to approve frames on the canvas, or on open comments.');
}

const linkLine = (l) => `${l.from} → ${l.to}  ${l.how === 'redirect' ? '(redirect)' : l.label ? JSON.stringify(l.label) : ''}  ${l.file}${l.line ? `:${l.line}` : ''}${l.menu ? '  (menu)' : ''}`;
const unreadNote = (graph) => (graph.unread?.length ? ` The source of ${graph.unread.join(', ')} could not be read, so links from there are missing.` : '');

async function cmdFlow(args) {
  const [sub, ...rest] = args;
  const json = hasFlag(rest, '--json');
  const positional = rest.filter((a) => !a.startsWith('--'));
  switch (sub) {
    case 'create': {
      const [name, planArg] = positional;
      if (!name || !planArg) fail('usage: klose flow create "<name>" <json|@plan.json> [--json]');
      const plan = await parseJsonArg(planArg);
      const problems = planProblems(plan);
      if (problems.length) fail(`the flow plan has ${problems.length} problem${problems.length === 1 ? '' : 's'}:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
      const project = await store.createProject(root, name);
      const nodes = planNodes(plan, { newId: randomUUID });
      await store.updateProject(root, project.id, { description: typeof plan.description === 'string' ? plan.description.trim() : '', nodes });
      const result = {
        projectId: project.id,
        name: project.name,
        steps: plan.steps.length,
        frames: nodes.length,
        nodes: nodes.map((n) => ({ nodeId: n.id, name: n.name, step: n.step, state: n.state })),
      };
      if (json) return printJson(result);
      console.log(`Created the flow "${project.name}" (${project.id}): ${result.steps} step${result.steps === 1 ? '' : 's'}, ${result.frames} frame${result.frames === 1 ? '' : 's'}.`);
      console.log('Steps run left to right on the canvas; each step’s states are stacked under it.');
      console.log(`Ask the user to approve frames or comment on them there, then run: klose flow status ${project.id}`);
      return;
    }
    case 'status': {
      if (!positional[0]) fail('usage: klose flow status <project> [--json]');
      const first = await findProject(positional[0]);
      await syncShared(first.id);
      const status = flowStatus(await store.getProject(root, first.id));
      return json ? printJson(status) : printFlowStatus(status);
    }
    case 'approve':
    case 'unapprove': {
      const [ref, ...nodeRefs] = positional;
      const all = hasFlag(rest, '--all');
      if (!ref || (!all && !nodeRefs.length)) fail(`usage: klose flow ${sub} <project> <nodeId|step:state>... | --all [--json]`);
      const project = await findProject(ref);
      const frames = (project.nodes || []).filter(isFlowNode);
      const wanted = all
        ? frames
        : nodeRefs.map((nodeRef) => {
            const byStep = /^(\d+):(.+)$/.exec(nodeRef);
            const frame = frames.find((n) => n.id === nodeRef || (byStep && n.step === Number(byStep[1]) && (n.state || 'default').toLowerCase() === byStep[2].toLowerCase()));
            if (!frame) fail(`no flow frame ${JSON.stringify(nodeRef)} in "${project.name}" (see "klose flow status ${project.id}")`);
            return frame;
          });
      const approve = sub === 'approve';
      const changed = wanted.filter((n) => (approve ? n.approval?.status !== 'approved' : !!n.approval));
      const at = Date.now();
      await withShare(project.id, async () => {
        for (const n of changed) await store.updateNode(root, project.id, n.id, { approval: approve ? { status: 'approved', at } : null });
      });
      const result = {
        projectId: project.id,
        [approve ? 'approved' : 'unapproved']: changed.map((n) => ({ nodeId: n.id, name: n.name, step: n.step, state: n.state || 'default' })),
        unchanged: wanted.length - changed.length,
      };
      if (json) return printJson(result);
      console.log(`${approve ? 'Approved' : 'Cleared the approval of'} ${changed.length} frame${changed.length === 1 ? '' : 's'} in "${project.name}"${result.unchanged ? ` (${result.unchanged} already ${approve ? 'approved' : 'without one'})` : ''}.`);
      for (const n of changed) console.log(`  step ${n.step} · ${n.state || 'default'}  ${n.name}`);
      return;
    }
    case 'links': {
      const graph = await readFlowGraph(root);
      const [from, to] = positional.map((page) => {
        const route = graph.routes.includes(page) ? page : matchRoute(page.startsWith('/') ? page : `/${page}`, graph.routes);
        if (!route) fail(`the app has no page ${JSON.stringify(page)} (see "klose routes")`);
        return route;
      });
      if (to) {
        const way = pathBetween(graph, from, to);
        if (json) return printJson({ from, to, way });
        if (!way) return console.log(`Nothing in the code leads from ${from} to ${to}.${unreadNote(graph)}`);
        if (!way.length) return console.log('That is the same page.');
        return way.forEach((l) => console.log(linkLine(l)));
      }
      const links = from ? graph.links.filter((l) => l.from === from || l.to === from) : graph.links;
      if (json) return printJson({ ...(from ? { page: from } : { routes: graph.routes }), links, unread: graph.unread });
      if (!graph.routes.length) return console.log('No router found: klose flow links reads expo-router, Next.js and React Router projects.');
      if (!links.length) console.log(from ? `Nothing in the code leads to ${from} or away from it.` : 'No links found between the pages.');
      for (const l of links) console.log(linkLine(l));
      const note = unreadNote(graph);
      if (note) console.log(note.trim());
      return;
    }
    case 'check': {
      if (!positional[0]) fail('usage: klose flow check <project> [--json]');
      const project = await findProject(positional[0]);
      const { steps, moves } = checkFlow(project, await readFlowGraph(root));
      if (!steps.length) fail(`"${project.name}" has no flow frames (none of its sketches has a step)`);
      if (json) return printJson({ projectId: project.id, name: project.name, steps, moves });
      const said = {
        link: (m) => `press ${m.link.label ? JSON.stringify(m.link.label) : 'a link'} (${m.link.file}${m.link.line ? `:${m.link.line}` : ''})`,
        same: () => 'the same page',
        around: (m) => `only by way of ${m.way.slice(0, -1).map((l) => l.to).join(', ')}`,
        none: () => 'NOTHING IN THE CODE LEADS THERE',
        new: () => 'to be built',
        unknown: () => "can't tell: give the step's frames a \"route\", or its page couldn't be read",
      };
      steps.forEach((s, i) => {
        console.log(`  ${s.step}. ${s.name}  ${s.route ? `${s.route}${s.exists ? '' : '  (no such page yet)'}` : '(no route)'}`);
        if (moves[i]) console.log(`       ↓ ${said[moves[i].found](moves[i])}`);
      });
      return;
    }
    case 'recorded': {
      const projects = positional[0] ? [await findProject(positional[0])] : await store.listProjects(root);
      const flows = projects.flatMap((project) =>
        recordingsOf(project.nodes).map((flow) => ({
          projectId: project.id,
          name: flow.name,
          screens: flow.frames.map((n, i) => ({ nodeId: n.id, name: n.name, route: n.route || null, url: n.url, did: stepsText(stepsBetween(flow.frames[i - 1], n)) })),
        }))
      );
      if (json) return printJson(flows);
      if (!flows.length) return console.log('No recorded flows. On the canvas, select a page of the app and press "Record a flow".');
      for (const flow of flows) {
        console.log(`${flow.name} (project ${flow.projectId})`);
        flow.screens.forEach((s, i) => {
          for (const did of s.did) console.log(`       ${did}`);
          console.log(`  ${i + 1}. ${s.name}  ${s.route || s.url}  ${s.nodeId}`);
        });
      }
      return;
    }
    default:
      fail(`${sub ? `unknown flow subcommand "${sub}"` : 'missing flow subcommand'}\n\n${COMMAND_HELP.flow}`);
  }
}

// ----------------------------------------------------------------- stage

const WHO = { 'stand-in': 'stand-in', app: 'the app', allowed: 'really asked', refused: 'NO ANSWER', unanswered: 'NO ANSWER', held: 'held back' };

function printStage(status) {
  if (status.phase === 'stopped') return console.log('The stage is not running. Start it with: klose stage up');
  if (status.phase === 'failed') {
    console.log(`Your app didn't start. The end of its log (${path.relative(process.cwd(), stageLogFile(root))}):`);
    for (const line of status.log || []) console.log(`  ${line}`);
    return;
  }
  console.log(status.phase === 'ready' ? `Your app is on the stage at ${status.url}` : `Your app is starting at ${status.url}`);
  if (status.states.length) console.log(`States: ${status.states.join(', ')} (http://s-${status.states[0]}.localhost:${status.port})`);
  if (status.problem) console.log(`The last change to ${STAGE_FILE} was not taken in: ${status.problem}`);
  if (status.refused) console.log(`${status.refused} request${status.refused === 1 ? '' : 's'} had no stand-in: klose stage requests --refused`);
}

async function cmdStage(args) {
  const [sub, ...rest] = args;
  const json = hasFlag(rest, '--json');
  try {
    switch (sub) {
      case 'run':
        return await runStage(root, { bridgeFile: path.join(packageRoot, 'web', 'dist', 'klose-bridge.js') });
      case 'init': {
        const { created } = await initStage(root);
        return console.log(created ? `Wrote ${STAGE_FILE}.` : `${STAGE_FILE} is already here.`);
      }
      case 'up': {
        await writeKloseGitignore(root, false);
        const status = await startStage(root, { cli: __filename });
        if (json) printJson(status);
        else printStage(status);
        if (status.phase === 'failed') process.exitCode = 1;
        return;
      }
      case 'status': {
        const status = await stageStatus(root);
        if (json) printJson(status);
        else printStage(status);
        if (status.phase === 'stopped') process.exitCode = 1;
        return;
      }
      case 'down': {
        const was = await stopStage(root);
        return json ? printJson({ stopped: was }) : console.log(was ? 'The stage is stopped.' : 'The stage was not running.');
      }
      case 'reset': {
        const status = await resetStage(root);
        return json ? printJson(status) : console.log('All stand-in data is back to how it started. Reload the cards to see it.');
      }
      case 'requests': {
        const { requests } = await stageRequests(root);
        const list = hasFlag(rest, '--refused') ? requests.filter((r) => r.by === 'refused' || r.by === 'unanswered') : requests;
        if (json) return printJson({ requests: list });
        if (!list.length) return console.log(hasFlag(rest, '--refused') ? 'Everything the app asked for has an answer.' : 'The app has not asked for anything yet.');
        for (const r of list) console.log(`${WHO[r.by].padEnd(12)} ${String(r.status || '').padEnd(4)} ${r.method} ${r.url}${r.from === 'server' ? '  (from the server)' : ''}${r.count > 1 ? `  ×${r.count}` : ''}`);
        return;
      }
      default:
        fail(`${sub ? `unknown stage subcommand "${sub}"` : 'missing stage subcommand'}\n\n${COMMAND_HELP.stage}`);
    }
  } catch (err) {
    if (err instanceof StageError) fail(err.message);
    throw err;
  }
}

// ------------------------------------------------------------------ main

async function cmdOpen(args) {
  if (!args.includes('--online')) fail('Use --online to open an encrypted online workspace.');
  const options = {};
  for (let i = 0; i < args.length; i++) {
    if (['--online', '--json'].includes(args[i])) continue;
    const [flag, inline] = args[i].split(/=(.*)/s);
    if (!['--repo', '--branch', '--host', '--project'].includes(flag)) fail(`Unknown open option: ${flag}`);
    const value = inline ?? args[++i];
    if (!value || value.startsWith('--')) fail(`${flag} needs a value`);
    options[flag.slice(2)] = value;
  }
  const result = await openOnline({ ...options, cwd: root, home: kloseHome(), token: process.env.GH_TOKEN || process.env.GITHUB_TOKEN });
  if (args.includes('--json')) return printJson(result);
  console.log(`Online workspace: ${result.url}\nAgent workspace: ${result.workspace}\nSaved online. GitHub source is unchanged.`);
}

const COMMANDS = {
  open: cmdOpen,
  setup: cmdSetup,
  init: cmdInit,
  serve: cmdServe,
  status: cmdStatus,
  stop: cmdStop,
  hub: cmdHub,
  tray: cmdTray,
  update: cmdUpdate,
  cleanup: cmdCleanup,
  project: cmdProject,
  components: cmdComponents,
  theme: cmdTheme,
  harness: cmdHarness,
  lint: cmdLint,
  routes: cmdRoutes,
  map: cmdMap,
  feedback: cmdFeedback,
  resolve: cmdResolve,
  comment: cmdComment,
  variant: cmdVariant,
  flow: cmdFlow,
  share: cmdShare,
  stage: cmdStage,
};

async function main() {
  const [, , command, ...args] = process.argv;

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    const topic = command === 'help' ? args[0] : undefined;
    if (topic && !COMMAND_HELP[topic]) fail(`unknown command "${topic}"\n\n${HELP}`);
    return console.log(topic ? COMMAND_HELP[topic] : HELP);
  }
  if (command === '--version' || command === '-v' || command === 'version') return console.log(VERSION);

  const run = COMMANDS[command];
  if (!run) fail(`unknown command "${command}"\n\n${HELP}`);
  if (hasFlag(args, '--help', '-h')) return console.log(COMMAND_HELP[command]);

  root = command === 'init' && hasFlag(args, '--here') ? invokedFrom : resolveRoot(invokedFrom);
  // The hub and a global init aren't about this repo, so which root was picked is noise.
  const machineWide = command === 'hub' || command === 'tray' || command === 'setup' || (command === 'init' && hasFlag(args, '--global'));
  if (root !== invokedFrom && !machineWide) process.stderr.write(`klose: using repo root ${root}\n`);
  const result = await run(args);
  reportAutoSetup();
  return result;
}

main().catch((err) => fail(err.message || String(err)));
