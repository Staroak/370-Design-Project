// Star Tournaments · zero-dependency local server.
//   node ui/serve.mjs        then open http://localhost:5370
import '../tools/social/lib/env.mjs';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRouter } from './api/router.mjs';
import { registerSocialRoutes, setSchedulerStatus } from './api/social.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const PORT = process.env.PORT || 5370;
const schedulerOn = process.env.SOCIAL_SCHEDULER === '1';
const router = registerSocialRoutes(createRouter());

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

if (schedulerOn) {
  const { startScheduler } = await import('../tools/social/schedule.mjs');
  const handle = startScheduler({ intervalMs: 15 * 60 * 1000 });
  setSchedulerStatus(() => ({
    enabled: true,
    interval_minutes: handle.intervalMs / 60000,
    next_run_at: handle.nextRunAt().toISOString(),
    last_run_at: handle.lastRunAt()?.toISOString() ?? null,
  }));
  process.once('SIGINT', () => {
    handle.stop();
    process.exit(0);
  });
} else {
  setSchedulerStatus(() => ({ enabled: false, interval_minutes: null, next_run_at: null, last_run_at: null }));
}

createServer(async (req, res) => {
  try {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.startsWith('/api/')) {
      if (await router.handle(req, res)) return;
    }
    if (path === '/') path = '/index.html';
    const file = normalize(join(root, path));
    if (!file.startsWith(root)) { res.writeHead(403); return res.end(); }
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] || 'application/octet-stream' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
  }
}).listen(PORT, () => {
  console.log(`Star Tournaments running at http://localhost:${PORT}`);
  console.log(`api: /api/health · scheduler: ${schedulerOn ? 'on' : 'off'}`);
});
