# Tests

```bash
npm test        # node --test test/*.test.js — no watch mode, no config, a few seconds
```

CI runs this on Node 18, 20 and 22 (`.github/workflows/ci.yml`). On 22 it also
runs `npm run typecheck`, `npm run build`, and the browser tests against the
build with Playwright + Chromium. All of it gates pull requests into `main`.

To run the browser tests locally: `npm run build`, then
`npm install --no-save playwright@1.56.1 next@16.5.3 && npx playwright install chromium`,
then `node --test test/browser-*.test.js`. Without both they skip.

This file exists because agents change this repo. If you are an agent adding or
editing a test, read the conventions below first — most of them are load-bearing
in ways a diff won't show you.

## What's here

| File | Covers |
| --- | --- |
| `scanner.test.js` | `server/scanner.js` — component detection, prop extraction, filtering, and the path/extension guards in `readComponentSource` |
| `store.test.js` | `server/store.js` — project CRUD, node updates, and project-id validation at the filesystem boundary |
| `http.test.js` | `server/http.js` — routing, status codes and the Host/Origin/content-type guards, driven over a real server on an ephemeral port |
| `theme.test.js` | `server/theme.js` — CSS token extraction and Tailwind v3 config → v4 variables |
| `root.test.js` | `server/root.js` — which folder a command run from a subfolder acts on |
| `skills.test.js` | `server/skills.js` — skill installs that replace Klose's own copies but not the user's edits |
| `cli.test.js` | `bin/klose.js` as a subprocess — help, `init` from a subfolder, `lint` over real files, and `serve --detach` / `status` / `stop`, which bind `--port=0` |
| `feedback.test.js` | `lib/feedback.js` — the text "Copy feedback for agent" produces, and the new → sent → resolved comment lifecycle |
| `viewport.test.js` | `lib/viewport.js` — zoom steps, zooming around a point, fit-to-view, and which key targets are text fields |
| `changes.test.js` | `lib/changes.js` — which differences from disk count as the agent changing a sketch, and how they're summarised |
| `pins.test.js` | `lib/pins.js` — element locators, and matching an older comment's element when it has none |
| `browser-preview.test.js` | The built sandbox in headless Chromium (skipped without Playwright and `web/dist`) |
| `browser-dev-server.test.js` | The canvas under `npm run dev` in headless Chromium: a sandboxed preview loads its scripts from Vite, and `/api` stays closed to a `null` origin. Needs Playwright, not `web/dist` |
| `browser-canvas.test.js` | The built canvas in headless Chromium: opening saves nothing, the agent's writes merge with unsaved edits and can't be undone, copy → sent → resolved, delete + Undo, zoom (keys, and a wheel over a preview), light-theme contrast. Same skip rule |
| `browser-canvas-ui.test.js` | How the canvas behaves in use: a file opens clear of the rail and tray, half-written comments are kept, Escape order, keyboard selection and menu, comment delete + Undo, a failed save and its retry, previews following the theme. Same skip rule |
| `style-edit.test.js` | `lib/styleEdit.js` — an element's classes as decisions, the tokens offered for each, finding the element in the sketch's code (and refusing when that is a guess), and changing one class in place |
| `browser-style.test.js` | The style panel in headless Chromium: a token applied to the preview and the code on disk, undo, the parent element, an element it can't place, the agent rewriting the sketch meanwhile |
| `next-app.test.js` | `server/nextApp.js` and the Next.js side of `server/harness.js` — the page each component gets, and the check that keeps one that would not compile out of the app |
| `browser-harness-next.test.js` | That harness in a real `next dev`: root layout, server components, a broken sketch that must not take the app down. Also skips without `next` |
| `merge.test.js` | `lib/merge.js` — merging the agent's version with edits not saved yet, field by field and comment by comment, and what a save sends |
| `flow.test.js` | `server/flow.js` and `klose flow` — plan validation (every problem at once), the step/state layout, `step`/`state`/`approval` through both stores, an approval cleared when the code changes (and in a shared-canvas merge), ready/blocked in `flow status`, approve/unapprove over the CLI. The header control itself is in `browser-canvas.test.js` |
| `lint.test.js` | `server/lint.js` and `lib/lintText.js` — class extraction, which classes are literal design values, the Jev request/answer for token replacements, the copied text, and `lintFiles` (what `klose lint <folder>` runs over real source: which files are walked, and the lines each finding is on) |
| `triage.test.js` | `server/triage.js` and `klose feedback --triage` — the per-sketch request, caching by key, stopping on a rejected key, and the stored `triage` reaching `klose feedback` over the CLI and HTTP |

`server/` and the CLI are covered. The React canvas under `components/` and `pages/` has
no component-level test runner: test it end to end in `browser-canvas.test.js`
or `browser-canvas-ui.test.js`,
and put logic worth testing on its own in `lib/` as plain JS (as `lib/merge.js`,
`lib/viewport.js` and `lib/feedback.js` are).

## Conventions

**Use `node:test` and `node:assert/strict`. Do not add a test dependency.**
The package ships with zero runtime dependencies and that is deliberate — it
installs into other people's repos as a Claude Code skill. Reaching for vitest or
jest to get a matcher you like is not a good enough reason to change that. If a
helper is genuinely missing, write it in the test file.

**Every test gets its own temp directory.** Both `scanner.test.js` and
`store.test.js` have a `withTempRepo()` helper that mkdtemps a directory, runs the
body, and removes it in a `finally`. Tests must not touch the repo's own `.klose/`
directory or each other's state, and must pass in any order. Copy the helper
rather than sharing one across files — they differ (the scanner one seeds files,
the store one doesn't), and a shared fixture module is how these start coupling.

**`http.test.js` binds port 0, never a fixed port.** `server.listen(0)` gets an
ephemeral port and the test reads it back off `server.address().port`. A hardcoded
port breaks under parallel runs and on a developer machine that happens to be
running Klose.

**Assert the status code and the `code` field, not the message text.** Error
messages are prose and will be reworded. `server/errors.js` exists so that
`HttpError` carries a `status` and a stable machine-readable `code` —
`INVALID_PROJECT_ID`, `PROJECT_NOT_FOUND`, `NODE_NOT_FOUND`, `PATH_ESCAPES_ROOT`,
`NOT_A_SOURCE_FILE`. Assert on those. The `assert.rejects(..., /Invalid project
id/)` regexes in `store.test.js` predate `errors.js` and are the older style; new
tests at the HTTP boundary should check `res.status` and `body.code`.

**Assert the happy path alongside the failure.** A validation change that turns a
working request into a 400 passes every negative test. `http.test.js` ends with a
happy-path test for exactly this reason. Keep it that way.

## Adding a new error case

When you add a validation or guard to `server/`:

1. Throw via `badRequest()` / `notFound()` from `server/errors.js` with a new
   `code`, not a bare `new Error`. A bare Error is a 500 — which is a lie if the
   caller caused it.
2. Add the unit-level case to `scanner.test.js` or `store.test.js`.
3. Add the HTTP-level case to `http.test.js` asserting the status and `code`, so
   the mapping is pinned end to end and not just the throw.

Step 3 is the one that gets skipped. The mapping from a thrown error to a
response code has already regressed once in this repo's history; the unit test
did not catch it because the throw was never the part that broke.

## Things that are deliberate, not oversights

- **`test('literal ../ segments are collapsed by the URL parser before routing')`
  asserts a 404, not a 400.** Node's `URL` parser normalizes `..` away before
  routing, so that request never reaches the store. Percent-encoded traversal
  does reach it and returns 400. Both are asserted on purpose — the pair
  documents why the explicit id check is needed despite the parser. Don't
  "fix" the 404 into a 400.
- **`listProjects` silently skips entries that aren't well-formed UUIDs.** Ids
  have always been `randomUUID()`, so anything else in the directory isn't a
  project this code wrote. That skip is intentional; a test asserting it throws
  would be asserting the wrong behavior.
- **Tests run against a real filesystem and a real HTTP server, not mocks.** The
  suite is fast enough (~1s) that mocking `fs` buys nothing and would stop the
  path-containment tests from testing anything real.
