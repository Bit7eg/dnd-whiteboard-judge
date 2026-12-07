import { test, expect } from '@playwright/test';
import { getRoomState, launchBrowserPair } from './helpers/browser-pair.mjs';

function sheet(player) {
  return player.frameLocator('[data-testid="lss-sheet"]');
}

async function withPair(roomId, run) {
  const pair = await launchBrowserPair(roomId);
  try {
    await run(pair);
  } finally {
    await pair.close();
  }
}

test('J-001: мастер и игрок работают в разных браузерных процессах', async () => {
  await withPair('j001', async ({ gm, player, gmProcessId, playerProcessId }) => {
    expect(gmProcessId).toBeDefined();
    expect(playerProcessId).toBeDefined();
    expect(gmProcessId).not.toBe(playerProcessId);

    await gm.evaluate(() => localStorage.setItem('judge-isolation', 'gm'));
    await player.evaluate(() => localStorage.setItem('judge-isolation', 'player'));
    expect(await gm.evaluate(() => localStorage.getItem('judge-isolation'))).toBe('gm');
    expect(await player.evaluate(() => localStorage.getItem('judge-isolation'))).toBe('player');

    await expect(gm.getByTestId('role')).toHaveText('gm');
    await expect(player.getByTestId('role')).toHaveText('player');
  });
});

test('J-008: HP из листа появляются у игрока и мастера', async () => {
  await withPair('j008', async ({ gm, player }) => {
    await expect(gm.getByTestId('hp-current')).toHaveText('7');
    await expect(player.getByTestId('hp-current')).toHaveText('7');
    await expect(gm.getByTestId('hp-max')).toHaveText('7');
    await expect(gm.getByTestId('hp-temp')).toHaveText('0');
    await expect(gm.locator('#character-card-character-a')).toHaveAttribute('data-character-id', 'character-a');

    await sheet(player).getByTestId('set-temp-3').click();
    await expect(gm.getByTestId('hp-temp')).toHaveText('3');
    await expect(player.getByTestId('hp-temp')).toHaveText('3');

    await sheet(player).getByTestId('damage-2').click();
    await expect(gm.getByTestId('hp-current')).toHaveText('5');
    await expect(player.getByTestId('hp-current')).toHaveText('5');

    const state = await getRoomState('j008');
    const healthEvents = state.events.filter((event) => event.kind === 'health');
    expect(healthEvents.at(-1).payload).toEqual({ characterId: 'character-a', current: 5, max: 7, temp: 3 });
  });
});

test('J-009: один бросок создаёт одно сообщение и не дублируется после reload', async () => {
  await withPair('j009', async ({ gm, player }) => {
    await sheet(player).getByTestId('roll-d20').click();
    await expect(gm.getByTestId('chat-roll')).toHaveCount(1);
    await expect(player.getByTestId('chat-roll')).toHaveCount(1);
    await expect(gm.getByTestId('chat-roll')).toContainText('13');

    const rollEventId = await gm.getByTestId('chat-roll').getAttribute('data-roll-event-id');
    expect(rollEventId).toMatch(/^[a-f0-9]{64}$/);

    await Promise.all([gm.reload(), player.reload()]);
    await Promise.all([
      expect(gm.getByTestId('connection-status')).toHaveText('online'),
      expect(player.getByTestId('connection-status')).toHaveText('online'),
    ]);
    await expect(gm.getByTestId('chat-roll')).toHaveCount(1);
    await expect(player.getByTestId('chat-roll')).toHaveCount(1);
  });
});

test('J-010: повторная доставка того же payload не создаёт второе сообщение', async () => {
  await withPair('j010', async ({ gm, player }) => {
    await sheet(player).getByTestId('roll-d20').click();
    await expect(gm.getByTestId('chat-roll')).toHaveCount(1);

    await sheet(player).getByTestId('duplicate-roll').click();
    await expect(gm.getByTestId('chat-roll')).toHaveCount(1);
    await expect(player.getByTestId('chat-roll')).toHaveCount(1);

    const state = await getRoomState('j010');
    expect(state.events.filter((event) => event.kind === 'roll')).toHaveLength(1);
  });
});

test('J-007a: повтор HP не порождает цикл событий в течение окна тишины', async () => {
  await withPair('j007a', async ({ gm, player }) => {
    await expect(gm.getByTestId('hp-current')).toHaveText('7');
    await sheet(player).getByTestId('damage-2').click();
    await expect(gm.getByTestId('hp-current')).toHaveText('5');

    const before = await getRoomState('j007a');
    const healthCount = before.events.filter((event) => event.kind === 'health').length;
    await sheet(player).getByTestId('duplicate-health').click();
    await player.waitForTimeout(5_000);

    const after = await getRoomState('j007a');
    expect(after.events.filter((event) => event.kind === 'health')).toHaveLength(healthCount);
    await expect(gm.getByTestId('hp-current')).toHaveText('5');
  });
});

test('J-011: offline outbox доставляет HP и бросок ровно один раз после reconnect', async () => {
  await withPair('j011', async ({ gm, player, playerContext }) => {
    await expect(gm.getByTestId('hp-current')).toHaveText('7');
    await playerContext.setOffline(true);

    await sheet(player).getByTestId('damage-2').click();
    await sheet(player).getByTestId('roll-d20').click();
    await expect(player.getByTestId('outbox-count')).toHaveText('2');
    await expect(gm.getByTestId('chat-roll')).toHaveCount(0);

    await playerContext.setOffline(false);
    await expect(player.getByTestId('outbox-count')).toHaveText('0');
    await expect(gm.getByTestId('hp-current')).toHaveText('5');
    await expect(player.getByTestId('hp-current')).toHaveText('5');
    await expect(gm.getByTestId('chat-roll')).toHaveCount(1);
    await expect(player.getByTestId('chat-roll')).toHaveCount(1);

    await Promise.all([gm.reload(), player.reload()]);
    await Promise.all([
      expect(gm.getByTestId('connection-status')).toHaveText('online'),
      expect(player.getByTestId('connection-status')).toHaveText('online'),
    ]);
    await expect(gm.getByTestId('hp-current')).toHaveText('5');
    await expect(gm.getByTestId('chat-roll')).toHaveCount(1);
    await expect(player.getByTestId('chat-roll')).toHaveCount(1);

    const state = await getRoomState('j011');
    expect(state.events.filter((event) => event.kind === 'roll')).toHaveLength(1);
  });
});
