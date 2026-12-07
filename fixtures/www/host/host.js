import {
  createBridgeSheetSource,
  formatRollMessage,
} from '/vendor/vtt-sdk.js';

const params = new URLSearchParams(window.location.search);
const roomId = params.get('room');
const role = params.get('role') ?? 'player';
const characterId = params.get('characterId') ?? 'character-a';
const withSheet = params.get('sheet') !== '0';

if (!roomId) throw new Error('room query parameter is required');

const statusElement = document.querySelector('[data-testid="connection-status"]');
const outboxElement = document.querySelector('[data-testid="outbox-count"]');
const card = document.querySelector('[data-testid="character-card"]');
const chat = document.querySelector('[data-testid="chat"]');
const iframe = document.querySelector('[data-testid="lss-sheet"]');
const outboxKey = `judge-outbox-${roomId}`;

let after = 0;
let outbox = readOutbox();
let flushing = false;
let source;

document.querySelector('[data-testid="role"]').textContent = role;
card.id = `character-card-${characterId}`;
card.dataset.characterId = characterId;
updateOutbox();

function readOutbox() {
  try {
    const value = JSON.parse(localStorage.getItem(outboxKey) ?? '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function updateOutbox() {
  localStorage.setItem(outboxKey, JSON.stringify(outbox));
  outboxElement.textContent = String(outbox.length);
}

async function fingerprint(value) {
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(hash)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function transmit(event) {
  const response = await fetch(`/api/rooms/${roomId}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
  });
  if (!response.ok) throw new Error(`Event POST failed: ${response.status}`);
  return response.json();
}

async function deliver(event) {
  try {
    await transmit(event);
    statusElement.textContent = 'online';
    return true;
  } catch {
    if (!outbox.some((item) => item.kind === event.kind && item.fingerprint === event.fingerprint)) {
      outbox.push(event);
      updateOutbox();
    }
    statusElement.textContent = 'offline';
    return false;
  }
}

async function flushOutbox() {
  if (flushing || outbox.length === 0) return;
  flushing = true;
  try {
    for (const event of [...outbox]) {
      try {
        await transmit(event);
        outbox = outbox.filter((item) => item !== event);
        updateOutbox();
      } catch {
        break;
      }
    }
  } finally {
    flushing = false;
  }
}

function applyEvent(event) {
  after = Math.max(after, event.id);
  if (event.characterId !== characterId) return;

  if (event.kind === 'health') {
    document.querySelector('[data-testid="hp-current"]').textContent = String(event.payload.current);
    document.querySelector('[data-testid="hp-max"]').textContent = String(event.payload.max);
    document.querySelector('[data-testid="hp-temp"]').textContent = String(event.payload.temp);
    return;
  }

  if (event.kind === 'roll' && !chat.querySelector(`[data-server-event-id="${event.id}"]`)) {
    const item = document.createElement('li');
    item.dataset.testid = 'chat-roll';
    item.dataset.serverEventId = String(event.id);
    item.dataset.rollEventId = event.fingerprint;
    item.textContent = formatRollMessage(event.payload);
    chat.append(item);
  }
}

async function poll() {
  try {
    const response = await fetch(`/api/rooms/${roomId}/events?after=${after}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`Polling failed: ${response.status}`);
    const data = await response.json();
    data.events.forEach(applyEvent);
    statusElement.textContent = 'online';
  } catch {
    statusElement.textContent = 'offline';
  } finally {
    window.setTimeout(poll, 120);
  }
}

async function initializeSheet() {
  if (!withSheet) {
    iframe.hidden = true;
    return;
  }

  iframe.src = `http://127.0.0.1:4174/?characterId=${encodeURIComponent(characterId)}`;
  source = createBridgeSheetSource({
    iframe,
    allowedOrigins: ['http://127.0.0.1:4174'],
  });

  source.onEvent((event) => {
    if (event.type !== 'dnd:health' || event.payload.characterId !== characterId) return;
    void fingerprint({
      characterId: event.payload.characterId,
      current: event.payload.current,
      max: event.payload.max,
      temp: event.payload.temp,
    }).then((hash) => deliver({
      kind: 'health',
      characterId,
      fingerprint: hash,
      payload: event.payload,
    }));
  });

  source.onRoll((roll) => {
    void fingerprint(roll).then((hash) => deliver({
      kind: 'roll',
      characterId: roll.characterId,
      fingerprint: hash,
      payload: roll,
    }));
  });
}

window.addEventListener('online', () => void flushOutbox());
window.setInterval(() => void flushOutbox(), 250);
window.addEventListener('beforeunload', () => source?.dispose());

await initializeSheet();
await poll();
