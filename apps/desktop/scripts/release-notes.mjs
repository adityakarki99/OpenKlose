#!/usr/bin/env node
// Prints the notes of a desktop release: the install lines, direct links for
// each platform, and the prompts to try first (the same three the app and the
// CLI suggest):
//
//   node scripts/release-notes.mjs <owner/repo> <tag>
//
// A file of its own, not a script inside the workflow: there, one apostrophe
// in the text ended the shell's quotes, and only a real release ran it.
import { SUGGESTED_PROMPTS } from '../../../server/prompts.js';

const [repo, tag] = process.argv.slice(2);
if (!repo || !tag) {
  console.error('Usage: node scripts/release-notes.mjs <owner/repo> <tag>');
  process.exit(1);
}
const latest = `https://github.com/${repo}/releases/latest/download`;
const here = `https://github.com/${repo}/releases/download/${tag}`;

console.log(`## Install

**macOS** — paste into Terminal:

\`\`\`sh
curl -fsSL ${latest}/install.sh | sh
\`\`\`

**Windows** — paste into PowerShell:

\`\`\`powershell
irm ${latest}/install.ps1 | iex
\`\`\`

Either one fetches the right build, checks it against \`SHA256SUMS\`, installs it and opens it. Or download it yourself: [Mac (Apple Silicon)](${here}/Klose-mac-apple-silicon.dmg) · [Mac (Intel)](${here}/Klose-mac-intel.dmg) · [Windows](${here}/Klose-windows-setup.exe). Not sure which Mac you have? Apple menu → About This Mac: a chip called Apple M-something is Apple Silicon. If macOS says the app can't be checked, right-click Klose.app → Open, once.

Already installed? Klose updates itself.

## Then, in Claude Code

Setup opens on first launch and takes a minute. After that, in a repo you use Claude Code in, try one of:

${SUGGESTED_PROMPTS.map((p) => `- \`${p.prompt}\` — ${p.hint}`).join('\n')}`);
