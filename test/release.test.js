import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { SUGGESTED_PROMPTS } from '../server/prompts.js';

const at = (p) => fileURLToPath(new URL(`../${p}`, import.meta.url));

test('the desktop release notes link this release and suggest the prompts', () => {
  const run = spawnSync(process.execPath, [at('apps/desktop/scripts/release-notes.mjs'), 'o/r', 'klose-app-v9.9.9'], { encoding: 'utf-8' });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stdout, /curl -fsSL https:\/\/github\.com\/o\/r\/releases\/latest\/download\/install\.sh \| sh/);
  for (const file of ['Klose-mac-apple-silicon.dmg', 'Klose-mac-intel.dmg', 'Klose-windows-setup.exe']) {
    assert.ok(run.stdout.includes(`https://github.com/o/r/releases/download/klose-app-v9.9.9/${file}`), file);
  }
  for (const { prompt } of SUGGESTED_PROMPTS) assert.ok(run.stdout.includes(prompt), prompt);
});

// Some steps run only on a real release, so a stray quote in one shows up
// after the installers are built. This reads every `run: |` block.
test('every multi-line workflow step is valid shell', { skip: process.platform === 'win32' && 'needs bash' }, () => {
  let checked = 0;
  for (const file of readdirSync(at('.github/workflows'))) {
    const lines = readFileSync(at(`.github/workflows/${file}`), 'utf-8').split('\n');
    lines.forEach((line, i) => {
      const run = /^(\s*(?:- )?)run: \|\s*$/.exec(line);
      if (!run) return;
      const block = [];
      for (const next of lines.slice(i + 1)) {
        if (next.trim() && next.search(/\S/) <= run[1].length) break;
        block.push(next);
      }
      const script = block.join('\n').replace(/\$\{\{.*?\}\}/g, 'x');
      const bash = spawnSync('bash', ['-n'], { input: script, encoding: 'utf-8' });
      assert.equal(bash.status, 0, `${file}:${i + 1} ${bash.stderr}`);
      checked += 1;
    });
  }
  assert.ok(checked > 5, `only ${checked} steps found`);
});
