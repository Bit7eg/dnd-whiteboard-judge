const params = new URLSearchParams(window.location.search);
const characterId = params.get('characterId') ?? 'character-a';
const hpStorageKey = `judge-mock-hp-${characterId}`;
const hostOrigin = 'http://127.0.0.1:4173';

let hp = readHp();
let lastRoll;

document.querySelector('[data-testid="sheet-character-id"]').textContent = characterId;
renderHp();

function readHp() {
  try {
    const stored = JSON.parse(localStorage.getItem(hpStorageKey) ?? 'null');
    if (stored && Number.isInteger(stored.current) && Number.isInteger(stored.max) && Number.isInteger(stored.temp)) {
      return stored;
    }
  } catch {
    // A malformed fixture value is replaced by the canonical initial state.
  }
  return { current: 7, max: 7, temp: 0 };
}

function send(event) {
  window.parent.postMessage({ __lssSheetSdk: 2, event }, hostOrigin);
}

function renderHp() {
  document.querySelector('[data-testid="sheet-hp-current"]').textContent = String(hp.current);
  document.querySelector('[data-testid="sheet-hp-max"]').textContent = String(hp.max);
  document.querySelector('[data-testid="sheet-hp-temp"]').textContent = String(hp.temp);
}

function sendHealth() {
  localStorage.setItem(hpStorageKey, JSON.stringify(hp));
  renderHp();
  send({
    type: 'dnd:health',
    payload: { characterId, ...hp },
  });
}

function roll() {
  lastRoll = {
    characterId,
    characterName: 'Эмрис',
    title: 'Проверка Ловкости',
    formula: '(1к20) + 5',
    breakdown: '(8) + 5',
    total: '13',
    isCrit: false,
    timestamp: Date.now(),
  };
  send({ type: 'lss:roll', payload: lastRoll });
}

document.querySelector('[data-testid="damage-2"]').addEventListener('click', () => {
  hp = { ...hp, current: Math.max(0, hp.current - 2) };
  sendHealth();
});
document.querySelector('[data-testid="set-temp-3"]').addEventListener('click', () => {
  hp = { ...hp, temp: 3 };
  sendHealth();
});
document.querySelector('[data-testid="duplicate-health"]').addEventListener('click', sendHealth);
document.querySelector('[data-testid="roll-d20"]').addEventListener('click', roll);
document.querySelector('[data-testid="duplicate-roll"]').addEventListener('click', () => {
  if (lastRoll) send({ type: 'lss:roll', payload: lastRoll });
});

window.addEventListener('message', (event) => {
  if (event.origin !== hostOrigin || event.source !== window.parent) return;
  const sheetEvent = event.data?.event;
  if (event.data?.__lssSheetSdk !== 2 || sheetEvent?.type !== 'lss:command') return;
  const operation = sheetEvent.payload;
  if (operation.capabilityId !== 'hp') return;
  if (operation.op === 'adjust') {
    hp = { ...hp, current: Math.max(0, Math.min(hp.max, hp.current + operation.delta)) };
    sendHealth();
  }
  if (operation.op === 'set') {
    hp = { ...hp, current: Math.max(0, Math.min(hp.max, Number(operation.value))) };
    sendHealth();
  }
});

send({
  type: 'lss:manifest',
  payload: {
    version: '1',
    sheetSystem: 'dnd5e',
    capabilities: [{ id: 'hp', operations: ['adjust', 'set'] }],
  },
});
sendHealth();
