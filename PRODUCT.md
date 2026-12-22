# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Developers who already work with a coding agent (Claude Code, Cursor, Codex, Copilot, Windsurf, or any agent with a shell) in a real repo. They have the canvas open beside the agent, and want to see and correct UI before the agent builds it.

## Product Purpose
Klose gives any developer a simple way to open a canvas and design with their own design system and their actual component code. The agent sketches UI as live previews in the repo's design tokens, the person comments on an exact element, and the agent builds the result into the source tree. The canvas succeeds when someone can look at a sketch, point at what is wrong, and hand that to the agent without explaining where it is.

## Positioning
Feedback lands on an exact element (tag, classes, DOM path) of a preview drawn in the repo's own tokens, and the build reuses the repo's own components.

## Operating Context
Runs from `/klose` in an agent, or the `npx klose` CLI. The canvas is served on 127.0.0.1, hosted as a static page (Chrome or Edge, picks a repo folder), or shared as an encrypted link with `klose share`. Mac and Windows desktop apps wrap the same UI. The agent writes to the same project files while the canvas is open.

The main job on the canvas is pointing and commenting. Comparing sketches and restyling an element with the repo's tokens come after it.

## Capabilities and Constraints
- Klose ships no model, cloud account or API key. Jev (triage, token suggestions) is optional and uses the person's own key.
- Sketches are JSON in `.klose/` in the repo. The canvas saves itself; "Export to repo" writes a planning doc.
- Previews must show the person's own design, so the app's styling never reaches inside them.
- Styling an element offers only the repo's own colours.
- Screens: canvas, Files, Components, Settings, home page.
- Terms: sketch, built, comment (new, sent, resolved), Klose file, export.

## Brand Commitments
The name Klose and its mark (four corner brackets around a point). The app belongs to the same family as the website at klosegrid.com: its colours, its lettering, and red only for the piece being pointed at. Plain, honest voice.

## Product Principles
- Pointing at the exact thing beats describing it.
- The sketches are the content; the app stays out of their way.
- Nothing the person or the agent wrote is ever lost.
- Say what the app can't do as plainly as what it can.

## Accessibility & Inclusion
Text meets WCAG AA contrast in both themes. Everything that can be done with a mouse should also work from the keyboard; picking an element inside a preview does not yet.
