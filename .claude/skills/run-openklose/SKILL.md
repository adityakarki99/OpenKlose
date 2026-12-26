---
name: run-openklose
description: Build, run, and drive OpenKlose (the klose CLI, its local server, and the canvas web UI). Use when asked to start or run Klose, open the canvas, take a screenshot of its UI, click through it, check a change in the real app, or run its unit or browser tests.
---

Klose is a Node CLI (`bin/klose.js`) that serves a React canvas over a repo's
`.klose/` folder. Drive all of it with `.claude/skills/run-openklose/driver.mjs`:
it runs this checkout's CLI and server in a throwaway repo with its own `HOME`,
and scripts the canvas in headless Chromium from stdin.

Paths are relative to the repo root. The Tauri menu bar app in `apps/desktop/`
(macOS/Windows) is not covered here.

## Setup and build

Node 22 and Playwright with Chromium. No OS packages were needed.

```bash
npm install --no-audit --no-fund
```

The first install also builds `web/dist` (the `prepare` script). It does **not**
rebuild when `web/dist` exists, or when `CI` is set, so after editing UI code:

```bash
npm run build
```

`server/` and `bin/` have no build; run `driver.mjs up` again to restart on new code.

## Run (agent path)

```bash
node .claude/skills/run-openklose/driver.mjs up --fresh
```

This prints the scratch repo, the URL, and a demo project with one sketch,
"Welcome to Klose". Then pipe commands to the canvas. This is the core loop:
comment on an element, copy it for the agent, and read it from the CLI.

```bash
node .claude/skills/run-openklose/driver.mjs drive <<'EOS'
wait-for Welcome to Klose > button
select Welcome to Klose
click [data-tool="comment"]
click Welcome to Klose > button
fill #feedback-composer :: Make this button full width
press Enter
click button:has-text("for agent")
clipboard
saved
cli feedback
ss comment
errors
EOS
```

Screenshots go to `/tmp/klose-run/shots/`; look at them. A failed command exits 1
and leaves `failure.png`.

| `drive` command | what it does |
|---|---|
| `nav <path>` | go to `/projects`, `/components`, `/settings`, `/canvas/<id>` |
| `cards` | list the cards on the canvas: id, name, state |
| `select <card name>` | select a card by its header |
| `wait-for` / `click` / `text <selector>` | Playwright selector on the page |
| `… <card name> > <selector>` | the same, inside that card's preview frame |
| `fill <selector> :: <text>` | fill a field |
| `type <text>`, `press <key>` | raw keyboard |
| `saved` | wait until the canvas has written its changes to disk |
| `cli <args>` | run klose with the canvas open (split on spaces: pass JSON as `@file`) |
| `clipboard`, `eval <js>`, `errors` | clipboard text, page JS, console errors so far |
| `ss <name>` | screenshot |

`drive /components` starts on that route instead of the first project's canvas.
The page is new on every `drive`; the project on disk persists until `up --fresh`.

Any klose command, in the scratch repo:

```bash
node .claude/skills/run-openklose/driver.mjs cli components
```

HTTP API (the port is in the scratch repo's `.klose/server.json`):

```bash
curl -s "http://127.0.0.1:$(node -p 'require("/tmp/klose-run/repo/.klose/server.json").port')/api/projects"
```

Stop, and delete the scratch repo:

```bash
node .claude/skills/run-openklose/driver.mjs down --purge
```

`KLOSE_RUN_DIR` moves everything out of `/tmp/klose-run`, for a second instance.

## Run against the Vite dev server

Serves UI edits without `npm run build`. It proxies `/api` to port 5171, so the
server must be there:

```bash
node .claude/skills/run-openklose/driver.mjs up --port=5171
npx vite --cors --host 127.0.0.1 > /tmp/klose-vite.log 2>&1 &
timeout 30 bash -c 'until curl -sf http://localhost:5170 >/dev/null; do sleep 0.5; done'
KLOSE_URL=http://localhost:5170 node .claude/skills/run-openklose/driver.mjs drive <<'EOS'
wait-for Welcome to Klose > button
ss vite
errors
EOS
```

Stop it by its port:

```bash
lsof -ti:5170 -sTCP:LISTEN | xargs -r kill
```

## Direct invocation

Most changes touch `server/` or `lib/`, which are plain ES modules that take the
repo root as an argument (needs the scratch repo from `up`):

```bash
node --input-type=module -e '
import { scanComponents } from "./server/scanner.js";
import { loadTheme } from "./server/theme.js";
console.log(await scanComponents("/tmp/klose-run/repo"));
console.log(await loadTheme("/tmp/klose-run/repo"));'
```

## Test

```bash
npm run typecheck
npm test
```

`npm test` passes without Playwright by **skipping** the browser suites: read the
`skipped` count. To run them (82 tests, 1 to 2 minutes):

```bash
npm install --no-save --no-audit --no-fund next@16.5.3
ln -sfn "$(node -p 'path.dirname(require.resolve("playwright/package.json"))')" node_modules/playwright
npm run build:static
node --test test/browser-*.test.js
```

The symlink is for a machine with a global Playwright on `NODE_PATH`. Without
one, use the `npm install --no-save playwright@…` line in `test/README.md`.

## Gotchas

- **The browser tests skip even though `require('playwright')` works.** They use
  ESM `import('playwright')`, which ignores `NODE_PATH`. Hence the symlink; any
  later `npm install` can remove it.
- **`cli resolve` prints `"resolved": []` and exits 0 right after a comment.** The
  canvas autosaves after a pause and the CLI reads the disk. Run `saved` first.
- **Typed text loses its first letters.** The comment box takes focus a moment
  after the element is clicked. Use `fill #feedback-composer :: …`, not `type`.
- **A screenshot shows a dark card with a spinner.** The preview compiles in its
  own iframe after the page loads. `wait-for <card> > <selector>` first.
- **Under `npm run dev` every preview spins forever** ("Access to script …
  from origin 'null' has been blocked by CORS policy"). Previews are sandboxed
  iframes with a `null` origin, which Vite's default CORS policy refuses. Hence
  `--cors` above, kept to 127.0.0.1 because it lets any origin read the server.
  `errors` still lists an `allowTransparency` warning and a blocked websocket there;
  both are dev-server noise.
- **The copy button's label changes** ("Copy for agent", "Copy 1 new for agent",
  "Copy 1 again for agent", "Copied"). Match `button:has-text("for agent")`.
- **Don't run `node bin/klose.js init` or `serve` from this checkout.** They act on
  the repo you are in, and this one has a committed `.klose/`. Use `driver.mjs cli`.
