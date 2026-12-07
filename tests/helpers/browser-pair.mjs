import { chromium, expect } from '@playwright/test';

const HOST_ORIGIN = 'http://127.0.0.1:4173';

export function roomUrl(roomId, role, characterId = 'character-a') {
  const params = new URLSearchParams({
    room: roomId,
    role,
    characterId,
    sheet: role === 'player' ? '1' : '0',
  });
  return `${HOST_ORIGIN}/?${params}`;
}

async function browserProcessId(browser) {
  const session = await browser.newBrowserCDPSession();
  try {
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    return processInfo.find((process) => process.type === 'browser')?.id;
  } finally {
    await session.detach();
  }
}

export async function launchBrowserPair(roomId) {
  const gmBrowser = await chromium.launch({ headless: true });
  let playerBrowser;
  try {
    playerBrowser = await chromium.launch({ headless: true });
    const gmContext = await gmBrowser.newContext();
    const playerContext = await playerBrowser.newContext();
    const gm = await gmContext.newPage();
    const player = await playerContext.newPage();

    await Promise.all([
      gm.goto(roomUrl(roomId, 'gm')),
      player.goto(roomUrl(roomId, 'player')),
    ]);
    await Promise.all([
      expect(gm.getByTestId('connection-status')).toHaveText('online'),
      expect(player.getByTestId('connection-status')).toHaveText('online'),
    ]);

    const [gmProcessId, playerProcessId] = await Promise.all([
      browserProcessId(gmBrowser),
      browserProcessId(playerBrowser),
    ]);

    return {
      gmBrowser,
      playerBrowser,
      gmContext,
      playerContext,
      gm,
      player,
      gmProcessId,
      playerProcessId,
      async close() {
        await Promise.allSettled([gmContext.close(), playerContext.close()]);
        await Promise.allSettled([gmBrowser.close(), playerBrowser.close()]);
      },
    };
  } catch (error) {
    await gmBrowser.close();
    if (playerBrowser) await playerBrowser.close();
    throw error;
  }
}

export async function getRoomState(roomId) {
  const response = await fetch(`${HOST_ORIGIN}/api/rooms/${roomId}/state`);
  if (!response.ok) throw new Error(`Room state failed: ${response.status}`);
  return response.json();
}
