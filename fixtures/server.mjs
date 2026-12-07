import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOST_PORT = 4173;
const SHEET_PORT = 4174;
const fixtureDir = path.dirname(fileURLToPath(import.meta.url));
const judgeDir = path.resolve(fixtureDir, '..');
const rooms = new Map();

const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
};

function json(response, status, value) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(value));
}

function getRoom(roomId) {
  if (!rooms.has(roomId)) {
    rooms.set(roomId, {
      events: [],
      rollFingerprints: new Map(),
      healthFingerprints: new Map(),
      nextEventId: 1,
    });
  }
  return rooms.get(roomId);
}

function validRoomId(roomId) {
  return /^[a-zA-Z0-9-]{1,100}$/.test(roomId);
}

async function readJson(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error('Payload too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

async function serveFile(response, root, relativePath, fallback) {
  const requested = relativePath === '/' ? fallback : relativePath.slice(1);
  const filePath = path.resolve(root, requested);
  if (!filePath.startsWith(`${path.resolve(root)}${path.sep}`)) {
    json(response, 403, { error: 'Forbidden' });
    return;
  }
  try {
    const body = await readFile(filePath);
    response.writeHead(200, {
      'content-type': mimeTypes[path.extname(filePath)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    response.end(body);
  } catch {
    json(response, 404, { error: 'Not found' });
  }
}

async function handleHost(request, response) {
  const url = new URL(request.url, `http://${request.headers.host}`);
  if (url.pathname === '/health') {
    json(response, 200, { ok: true, sheetPort: SHEET_PORT });
    return;
  }
  if (url.pathname === '/vendor/vtt-sdk.js') {
    await serveFile(
      response,
      path.join(judgeDir, 'node_modules', '@longstoryshort', 'vtt-sdk', 'dist'),
      '/index.js',
      'index.js',
    );
    return;
  }

  const roomMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/(events|state)$/);
  if (roomMatch) {
    const [, roomId, operation] = roomMatch;
    if (!validRoomId(roomId)) {
      json(response, 400, { error: 'Invalid room id' });
      return;
    }
    const room = getRoom(roomId);

    if (request.method === 'GET' && operation === 'events') {
      const after = Number(url.searchParams.get('after') ?? 0);
      json(response, 200, {
        events: room.events.filter((event) => event.id > after),
      });
      return;
    }
    if (request.method === 'GET' && operation === 'state') {
      json(response, 200, { events: room.events });
      return;
    }
    if (request.method === 'POST' && operation === 'events') {
      const incoming = await readJson(request);
      if (!incoming || !['roll', 'health'].includes(incoming.kind) || typeof incoming.fingerprint !== 'string') {
        json(response, 400, { error: 'Invalid event' });
        return;
      }

      const dedupMap = incoming.kind === 'roll' ? room.rollFingerprints : room.healthFingerprints;
      const previousId = dedupMap.get(incoming.fingerprint);
      if (previousId !== undefined) {
        json(response, 200, {
          deduplicated: true,
          event: room.events.find((event) => event.id === previousId),
        });
        return;
      }

      const event = {
        id: room.nextEventId++,
        kind: incoming.kind,
        characterId: incoming.characterId,
        fingerprint: incoming.fingerprint,
        payload: incoming.payload,
      };
      room.events.push(event);
      dedupMap.set(incoming.fingerprint, event.id);
      json(response, 201, { deduplicated: false, event });
      return;
    }
  }

  await serveFile(response, path.join(fixtureDir, 'www', 'host'), url.pathname, 'index.html');
}

async function handleSheet(request, response) {
  const url = new URL(request.url, `http://${request.headers.host}`);
  if (url.pathname === '/health') {
    json(response, 200, { ok: true });
    return;
  }
  await serveFile(response, path.join(fixtureDir, 'www', 'sheet'), url.pathname, 'index.html');
}

const hostServer = http.createServer((request, response) => {
  handleHost(request, response).catch((error) => json(response, 500, { error: error.message }));
});
const sheetServer = http.createServer((request, response) => {
  handleSheet(request, response).catch((error) => json(response, 500, { error: error.message }));
});

hostServer.listen(HOST_PORT, '127.0.0.1', () => {
  console.log(`Judge host fixture: http://127.0.0.1:${HOST_PORT}`);
});
sheetServer.listen(SHEET_PORT, '127.0.0.1', () => {
  console.log(`Judge sheet fixture: http://127.0.0.1:${SHEET_PORT}`);
});

function shutdown() {
  hostServer.close();
  sheetServer.close();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
