/**
 * What the agent gets about requests the stage had no answer for.
 * @param {{ method: string, url: string, from: string }[]} missing
 * @returns {string}
 */
export function missingText(missing) {
  return [
    `The app is running on Klose's stage, and nothing answered ${missing.length === 1 ? 'this request' : `these ${missing.length} requests`}:`,
    '',
    ...missing.map((r) => `- ${r.method} ${r.url}${r.from === 'server' ? ' (made by the app\'s own server)' : ''}`),
    '',
    'Please write stand-ins for them in klose.stage/stage.json (`klose stage --help` says how), in the shape the code that makes each request expects. The file is read again when it changes; `klose stage requests --refused` lists what is still missing.',
  ].join('\n');
}
