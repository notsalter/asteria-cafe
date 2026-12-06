#!/usr/bin/env node
// Local UI preview: serve public/ and forward /api/* to a running runtime, so
// HTML/CSS/JS changes can be reviewed without building Rust or running MySQL.
//
//   node scripts/preview.mjs                       # against the deployed app
//   ASTERIA_API_BASE=http://127.0.0.1:8080 node scripts/preview.mjs
//   PORT=5173 ASTERIA_API_BASE=... node scripts/preview.mjs
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../public', import.meta.url)));
const apiBase = new URL(process.env.ASTERIA_API_BASE ?? 'https://xuc6qfywib01rdtpadzi4vjf.168.110.196.130.sslip.io');
const port = Number(process.env.PORT ?? 5173);

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

async function proxy(request, response) {
  const target = new URL(request.url, apiBase);
  const headers = { ...request.headers, host: target.host };
  delete headers.connection;

  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = chunks.length ? Buffer.concat(chunks) : undefined;

  const upstream = await fetch(target, {
    method: request.method,
    headers,
    body,
    redirect: 'manual'
  });

  const out = {};
  upstream.headers.forEach((value, key) => {
    if (key === 'content-encoding' || key === 'transfer-encoding') return;
    out[key] = value;
  });
  const setCookie = upstream.headers.getSetCookie?.() ?? [];
  if (setCookie.length) out['set-cookie'] = setCookie;

  response.writeHead(upstream.status, out);
  response.end(Buffer.from(await upstream.arrayBuffer()));
}

async function serveFile(pathname, response) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    response.writeHead(400).end('Bad request');
    return;
  }
  const relative = normalize(decoded).replace(/^(\.\.[/\\])+/, '');
  if (relative.includes('..')) {
    response.writeHead(404).end('Not found');
    return;
  }
  const file = join(root, relative === '/' ? 'index.html' : relative);
  if (!file.startsWith(root)) {
    response.writeHead(404).end('Not found');
    return;
  }
  try {
    const info = await stat(file);
    if (!info.isFile()) throw new Error('not a file');
    const payload = await readFile(file);
    response.writeHead(200, {
      'content-type': types[extname(file).toLowerCase()] ?? 'application/octet-stream',
      'cache-control': 'no-store'
    });
    response.end(payload);
  } catch {
    response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found');
  }
}

const server = createServer(async (request, response) => {
  try {
    if (request.url.startsWith('/api/')) return await proxy(request, response);
    return await serveFile(request.url.split('?')[0], response);
  } catch (error) {
    console.error(`${request.method} ${request.url}: ${error.message}`);
    response.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' }).end('API unavailable');
  }
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Preview http://127.0.0.1:${port}/  (API: ${apiBase.origin})`);
  console.log('Edits under public/ apply on reload; /api/* is proxied, so checkout writes reach that database.');
});
