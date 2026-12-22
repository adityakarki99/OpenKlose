#!/usr/bin/env bash
# Renders docs/videos/hosted-canvas-demo.mp4: the hosted canvas, driven in
# headless Chromium against a stand-in repo folder styled with OnCue's tokens
# (the CueHost repo), with a synthesized voice-over and captions.
#
#   scripts/demo-video/run.sh [output.mp4]
#
# Needs: Node 18+, Playwright with Chromium (`npx playwright install chromium`),
# ffmpeg with libass, Python 3, a Gemini API key in GEMINI_API_KEY for the voice
# (about two US cents a run), and the CueHost repo next to this one (or
# DEMO_REPO=/path/to/CueHost).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
work="$here/.work"
mkdir -p "$work/audio" "$work/out"

if [ ! -f "$root/web/static/index.html" ]; then
  echo "Building the hosted canvas…"
  (cd "$root" && node scripts/build-static.mjs)
fi

echo "Speaking the narration…"
python3 "$here/voice.py"

echo "Recording…"
(cd "$here" && node record.mjs)

echo "Assembling…"
python3 "$here/assemble.py" "$@"
