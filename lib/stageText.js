/** What a page loads by itself, which a stand-in can't answer (server/stagePage.js). */
const LOADS = new Set(['IMAGE', 'SCRIPT', 'STYLE', 'FONT', 'FRAME', 'MEDIA', 'WORKER', 'LOAD']);

/**
 * What the agent gets about requests the stage had no answer for.
 * @param {{ method: string, url: string, from: string }[]} missing
 * @returns {string}
 */
export function missingText(missing) {
  const files = missing.filter((r) => LOADS.has(r.method));
  return [
    `The app is running on Klose's stage, and nothing answered ${missing.length === 1 ? 'this request' : `these ${missing.length} requests`}:`,
    '',
    ...missing.map((r) => `- ${r.method} ${r.url}${r.from === 'server' ? ' (made by the app\'s own server)' : ''}`),
    '',
    ...(files.length
      ? [`${[...LOADS].filter((k) => files.some((r) => r.method === k)).join(', ')}: a file the page loads from elsewhere. It has no stand-in: add its host to "allow" in klose.stage/stage.json if it only serves files, and leave analytics and the like out.`, '']
      : []),
    'Please write stand-ins for them in klose.stage/stage.json (`klose stage --help` says how), in the shape the code that makes each request expects. The file is read again when it changes; `klose stage requests --refused` lists what is still missing.',
  ].join('\n');
}
