# Hosted canvas demo video

`run.sh` renders [`docs/videos/hosted-canvas-demo.mp4`](../../docs/videos/hosted-canvas-demo.mp4):
a minute-and-a-half walkthrough of the hosted canvas, with a voice-over and captions.

It is the real thing, recorded: the hosted canvas (`npm run build:static`) runs in headless
Chromium with no server, and is handed an in-memory stand-in for the repo folder (the same
File System Access shim as `test/browser-folder.test.js`) seeded with OnCue's real `index.css`,
so every preview is rendered with OnCue's tokens. The "agent" is the script writing
`.klose/projects/<id>.json` from outside the page, which is what the CLI does.

| Scene | What it shows |
| :--- | :--- |
| Intro | Title card. |
| Front door | Choose the repo folder; nothing else to install. |
| Files | The repo's Klose file, written there by the agent. |
| Canvas | Three OnCue sketches (a Plan card, the run sheet, Cue's suggestions) as live previews in OnCue's tokens. |
| Agent | A fourth sketch appears within a second or two of the agent writing it. |
| Comment | Comment, then a click on the run sheet's "Running late" button: the box opens beside it with a line to the button. The note is copied for the agent. |
| Resolve | The agent updates the sketch, resolves the comment and marks the Plan card built, with its file path. |
| Outro | The URL, klosegrid.com/canvas. |

## Files

- `sketches.mjs`: the OnCue sketches (self-contained TSX against `rgb(var(--token))`, the way
  the `/klose` skill writes them) and the project file they live in.
- `narration.json`: the voice-over, one entry per scene. `assemble.py` turns it into captions
  too, and spells URLs and commands properly there.
- `pages/`: the intro and outro cards, in Klose's own look (`card.css`, after `DESIGN.md`).
- `harness.mjs`: the static host, the folder shim, a drawn cursor and the agent's writes.
- `voice.py`: speaks the narration with Gemini and notes when each sentence starts. It says the
  name as "close".
- `record.mjs`: the choreography, paced to those sentences.
- `assemble.py`: mixes the narration at each scene's start, burns captions, encodes the MP4
  and a poster PNG.

## Requirements

Node 18+, Playwright with Chromium (`npx playwright install chromium`), ffmpeg built with libass,
Python 3, and the [CueHost](https://github.com/adityakarki99/CueHost) repo checked out next to this
one (or `DEMO_REPO=/path/to/CueHost`). For the type to match, install Manrope and Fraunces (OnCue's)
and Gabarito (Klose's, for the captions) on the machine, all on Google Fonts; the preview sandbox
can't load web fonts.

The voice is Gemini 3.8 Flash TTS, so `voice.py` needs a [Gemini API key](https://aistudio.google.com/apikey)
in `GEMINI_API_KEY`; a run costs about two US cents. `GEMINI_VOICE` picks another voice (the video
uses Achird). Each run is a new take, and the recording follows whatever pace it has.

```bash
scripts/demo-video/run.sh                 # → docs/videos/hosted-canvas-demo.mp4 (+ .png poster)
scripts/demo-video/run.sh /tmp/demo.mp4   # elsewhere
```

`SNAPS=<dir>` on `record.mjs` also saves a still at the end of each scene, to check the framing.

Intermediate files (voice, audio, the raw recording, captions) stay in `scripts/demo-video/.work/`,
which is git-ignored.
