// Runs the repo's own Vite for the stage: `node stageVite.mjs` from the repo,
// with KLOSE_STAGE set (server/stage.js). It is the app's vite.config, with
// three differences: imports with a stand-in resolve to it, the dev server's
// `proxy` to a real backend answers "no stand-in" instead of reaching it, and
// Vite's cache is kept apart from the one `npm run dev` uses.
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const settings = JSON.parse(process.env.KLOSE_STAGE);
const { root } = settings;
const { createServer } = await import(pathToFileURL(createRequire(path.join(root, 'package.json')).resolve('vite')).href).then((m) => (m.createServer ? m : m.default));

const slash = (p) => p.split(path.sep).join('/');
const bare = (id) => slash(id.split('?')[0]).replace(/\.(tsx?|jsx?|mjs|cjs)$/, '').replace(/\/index$/, '');
const modules = Object.entries(settings.modules).map(([from, to]) => ({ from, to: slash(path.join(root, to)), file: bare(path.join(root, from)) }));
const standIns = new Set(modules.map((m) => m.to));

const plugin = {
  name: 'klose-stage',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    // A stand-in may import the real thing it stands in for.
    if (!modules.length || (importer && standIns.has(slash(importer.split('?')[0])))) return null;
    const direct = modules.find((m) => m.from === source);
    if (direct) return direct.to;
    if (!importer || importer.includes('/node_modules/') || !/^[./@~#]/.test(source)) return null;
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    const hit = resolved && !resolved.external && modules.find((m) => m.file === bare(resolved.id));
    return hit ? hit.to : resolved;
  },
  configResolved(config) {
    const contexts = Object.keys(config.server.proxy || {});
    config.server.proxy = undefined;
    plugin.contexts = contexts;
  },
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const hit = plugin.contexts.find((c) => (c.startsWith('^') ? new RegExp(c).test(req.url) : req.url.startsWith(c)));
      if (!hit) return next();
      res.writeHead(501, { 'content-type': 'application/json', 'x-klose-unanswered': '1' });
      res.end(JSON.stringify({ error: `Klose stage: no stand-in for ${req.method} ${req.url}` }));
    });
  },
};

const server = await createServer({
  root,
  cacheDir: path.join(root, 'node_modules', '.vite-klose'),
  clearScreen: false,
  plugins: [plugin],
  server: { host: '127.0.0.1', port: settings.appPort, strictPort: true, open: false },
});
await server.listen();
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close().finally(() => process.exit(0)));
