import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { dirname, extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

// Serves tests/e2e/fixtures/sites/<hostname>/<path>, falling back to sites/shared/<path>.
// Browsers reach it as an HTTP proxy, so pages keep their real host names
// (www.tapemotion.com, player.test, ads.test, other.test) without any network access.
const SITES_DIR = join(dirname(fileURLToPath(import.meta.url)), '../fixtures/sites');
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function resolveInside(root, ...parts) {
  const path = normalize(join(root, ...parts));
  return path.startsWith(root + sep) ? path : null;
}

async function readIfExists(path) {
  if (!path) return null;
  try {
    return await readFile(path);
  } catch {
    return null;
  }
}

async function respond(req, res) {
  // A proxied request carries an absolute URL; a direct one only a path.
  const url = new URL(req.url, `http://${req.headers.host ?? 'localhost'}`);
  if (url.pathname === '/redirect') {
    // ?delay=ms holds the answer back, like a slow hop through a tracking server.
    const delay = Math.min(Number(url.searchParams.get('delay')) || 0, 20_000);
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    res.writeHead(302, {
      location: url.searchParams.get('to') ?? '/',
      'cache-control': 'no-store',
    });
    res.end();
    return;
  }
  const pathname = url.pathname === '/' ? '/index.html' : url.pathname;
  const body =
    (await readIfExists(resolveInside(SITES_DIR, url.hostname, pathname))) ??
    (await readIfExists(resolveInside(SITES_DIR, 'shared', pathname)));
  if (!body) {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end('not found');
    return;
  }
  res.writeHead(200, {
    'content-type': CONTENT_TYPES[extname(pathname)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  res.end(body);
}

export async function startFixtureServer() {
  const server = http.createServer((req, res) => {
    req.resume();
    respond(req, res).catch((error) => {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(String(error));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    proxy: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      }),
  };
}
