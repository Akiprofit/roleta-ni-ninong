import { test, expect } from '@playwright/test';

const LOCAL_ORIGINS = new Set(['http://localhost:4173', 'http://127.0.0.1:4173']);
const DEFAULT_DURATION = 15_000;

async function openApp(page, { clock = true } = {}) {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  if (clock) {
    await page.clock.install({ time: new Date('2026-12-18T10:00:00.000Z') });
    await page.clock.pauseAt(new Date('2026-12-18T10:00:00.000Z'));
  }
  await page.goto('/');
  await expect(page.getByTestId('btn-spin')).toBeVisible();
  await expect(page.getByTestId('hud-duration')).toHaveText('15s');
  return pageErrors;
}
const snapshot = (page) => page.evaluate(() => window.__RNN__.getSnapshot());

async function runSpin(page, ms = DEFAULT_DURATION) {
  await page.getByTestId('btn-spin').click();
  await page.clock.runFor(ms - 50);
  await expect(page.getByTestId('result-screen')).toBeHidden();
  expect((await snapshot(page)).isSpinning).toBe(true);
  await page.clock.runFor(100);
  await expect(page.getByTestId('result-screen')).toBeVisible();
  return snapshot(page);
}
async function closeResultToHome(page) {
  await page.getByTestId('btn-back-home').click();
  await expect(page.getByTestId('result-screen')).toBeHidden();
}
async function setDuration(page, ms) {
  await page.getByTestId('btn-settings').click();
  await page.locator(`[data-testid="duration-option"][data-ms="${ms}"]`).click();
  await page.getByTestId('settings-done').click();
  await expect(page.getByTestId('hud-duration')).toHaveText(`${ms / 1000}s`);
}
async function assertPointerInvariant(snap) {
  expect(snap.segmentIndexAtPointer).toBe(snap.lastResult.winnerIndex);
  expect(snap.prizes[snap.segmentIndexAtPointer]).toBe(snap.lastResult.winnerAmount);
  expect(snap.lastResult.winnerAmount).toBe(Math.min(...snap.prizes));
}

test.describe('spin outcome & predetermined winner', () => {
  test('default prizes land on ₱100 under the pointer with the required result overlay copy', async ({ page }) => {
    const pageErrors = await openApp(page);
    const before = await snapshot(page);
    expect(before.prizes).toEqual([100, 200, 300, 500, 1000, 2000]);
    expect(before.lowestAmount).toBe(100);
    expect(before.lastResult).toBeNull();

    await page.getByTestId('btn-spin').click();
    await expect(page.getByTestId('btn-spin')).toBeDisabled();
    expect((await snapshot(page)).isSpinning).toBe(true);

    await page.clock.runFor(DEFAULT_DURATION - 50);
    await expect(page.getByTestId('result-screen')).toBeHidden();
    await page.clock.runFor(100);
    await expect(page.getByTestId('result-screen')).toBeVisible();

    await expect(page.getByText('CONGRATULATIONS!')).toBeVisible();
    await expect(page.getByText('ANG IYONG NAPILI AY...')).toBeVisible();
    await expect(page.getByTestId('result-amount')).toHaveText('Ã¢â€šÂ±100');

    const snap = await snapshot(page);
    expect(snap.isSpinning).toBe(false);
    expect(snap.lastResult.winnerIndex).toBe(0);
    expect(snap.lastResult.winnerAmount).toBe(100);
    expect(snap.lastResult.durationMs).toBe(DEFAULT_DURATION);
    expect(snap.historyCount).toBe(1);
    await assertPointerInvariant(snap);

    await closeResultToHome(page);
    const home = await snapshot(page);
    expect(home.rotation).toBe(snap.rotation);
    expect(home.segmentIndexAtPointer).toBe(0);
    await expect(page.locator('#prize-strip .prize-chip.is-winner')).toHaveText('Ã¢â€šÂ±100');
    expect(pageErrors).toEqual([]);
  });

  test('editing prizes changes the winner and shows it on the result screen', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-prizes').click();
    await expect(page.locator('#dialog-prizes')).toHaveAttribute('open', '');
    const firstRow = page.getByTestId('prize-row').first();
    await firstRow.getByTestId('prize-edit').click();
    await page.getByTestId('prize-edit-input').fill('5000');
    await page.getByTestId('prize-save').click();
    await expect(page.getByTestId('prize-row').first().getByTestId('prize-amount')).toHaveText('Ã¢â€šÂ±5,000');

    await page.getByTestId('prize-input').fill('50');
    await page.getByTestId('prize-add-submit').click();
    await expect(page.getByTestId('prize-row')).toHaveCount(7);
    await page.getByTestId('prizes-done').click();
    await expect(page.getByTestId('prize-strip')).toContainText('Ã¢â€šÂ±50');

    const snap = await runSpin(page);
    await expect(page.getByTestId('result-amount')).toHaveText('Ã¢â€šÂ±50');
    expect(snap.prizes[6]).toBe(50);
    expect(snap.lastResult.winnerIndex).toBe(6);
    expect(snap.lastResult.winnerAmount).toBe(50);
    expect(snap.segmentIndexAtPointer).toBe(6);
    await assertPointerInvariant(snap);
  });

  test('prize manager rejects invalid and duplicate amounts with visible errors and no mutation', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-prizes').click();
    const input = page.getByTestId('prize-input');
    for (const [raw, message] of [
      ['abc', 'whole peso'],
      ['100', 'already on the wheel'],
      ['0', 'whole peso'],
      ['-50', 'whole peso'],
      ['1.5', 'whole peso'],
    ]) {
      await input.fill(raw);
      await page.getByTestId('prize-add-submit').click();
      await expect(page.getByTestId('prize-add-error')).toContainText(message);
    }
    await expect(page.getByTestId('prize-row')).toHaveCount(6);
    await expect(page.getByTestId('prize-row').first().getByTestId('prize-amount')).toHaveText('Ã¢â€šÂ±100');
  });

  test('result overlay cannot be dismissed with Escape; SPIN AGAIN re-spins from the landed rotation', async ({ page }) => {
    await openApp(page);
    const first = await runSpin(page);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('result-screen')).toBeVisible();
    await page.getByTestId('btn-spin-again').click();
    await expect(page.getByTestId('result-screen')).toBeHidden();
    expect((await snapshot(page)).isSpinning).toBe(true);
    await page.clock.runFor(3000);
    const mid = await snapshot(page);
    expect(mid.isSpinning).toBe(true);
    // RNN-015 ticket fix: getSnapshot().rotation is the engine's resting rotation while
    // spinning (onFrame drives the visual wheel), so confirm active progress via phase.
    expect(mid.phase).toBe('cruising');
    expect(mid.rotation).toBe(first.rotation);
    await page.clock.runFor(DEFAULT_DURATION + 200);
    await expect(page.getByTestId('result-screen')).toBeVisible();
    const second = await snapshot(page);
    expect(second.lastResult.winnerIndex).toBe(0);
    expect(second.segmentIndexAtPointer).toBe(0);
    // The winner stays centered, so the normalized rest angle returns to the same value.
    expect(second.rotation).toBe(first.rotation);
    expect(second.historyCount).toBe(2);
    await assertPointerInvariant(second);
  });
});

test.describe('locking, durations & real-time', () => {
  test('spin locks SPIN and top-bar entries until the result appears, then unlocks them', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-spin').click();
    for (const id of ['btn-spin', 'btn-history', 'btn-prizes', 'btn-settings', 'btn-present']) {
      await expect(page.getByTestId(id)).toBeDisabled();
    }
    await page.locator('#btn-settings').dispatchEvent('click');
    expect(await page.locator('#dialog-settings').evaluate((el) => el.open)).toBe(false);
    await page.locator('#btn-prizes').dispatchEvent('click');
    expect(await page.locator('#dialog-prizes').evaluate((el) => el.open)).toBe(false);
    await page.keyboard.press('Enter');
    expect((await snapshot(page)).isSpinning).toBe(true);
    await page.clock.runFor(DEFAULT_DURATION + 200);
    await expect(page.getByTestId('result-screen')).toBeVisible();
    await closeResultToHome(page);
    for (const id of ['btn-spin', 'btn-history', 'btn-prizes', 'btn-settings', 'btn-present']) {
      await expect(page.getByTestId(id)).toBeEnabled();
    }
  });

  test('every configured duration completes at its deadline with the same predetermined winner', async ({ page }) => {
    test.setTimeout(150_000);
    await openApp(page);
    for (const ms of [5000, 10000, 15000, 20000, 30000]) {
      await setDuration(page, ms);
      const snap = await runSpin(page, ms);
      expect(snap.lastResult.durationMs).toBe(ms);
      expect(snap.lastResult.configuredDurationMs).toBe(ms);
      expect(snap.lastResult.winnerAmount).toBe(100);
      expect(snap.segmentIndexAtPointer).toBe(0);
      await closeResultToHome(page);
    }
  });

  test('real-time 5 s spin locks controls and finishes with a pointer-aligned result', async ({ page }) => {
    test.skip(test.info().project.name !== 'desktop-chromium', 'real-time spin is covered once on desktop');
    await openApp(page, { clock: false });
    await setDuration(page, 5000);
    const started = Date.now();
    await page.getByTestId('btn-spin').click();
    await expect(page.getByTestId('btn-spin')).toBeDisabled();
    await expect(page.getByTestId('result-screen')).toBeVisible({ timeout: 12_000 });
    const elapsed = Date.now() - started;
    expect(elapsed).toBeGreaterThanOrEqual(4500);
    expect(elapsed).toBeLessThan(12_000);
    const snap = await snapshot(page);
    expect(snap.lastResult.durationMs).toBe(5000);
    expect(snap.lastResult.winnerAmount).toBe(100);
    expect(snap.lastResult.reducedMotion).toBe(false);
    await assertPointerInvariant(snap);
  });
});

test.describe('persistence, history & resets', () => {
  test('prizes, settings and history persist across a full reload', async ({ page }) => {
    await openApp(page);
    await setDuration(page, 5000);
    await page.getByTestId('btn-prizes').click();
    await page.getByTestId('prize-input').fill('75');
    await page.getByTestId('prize-add-submit').click();
    await page.getByTestId('prizes-done').click();
    await page.getByTestId('btn-spin').click();
    await page.clock.runFor(5000 + 200);
    await expect(page.getByTestId('result-amount')).toHaveText('Ã¢â€šÂ±75');
    await closeResultToHome(page);

    await page.reload();
    await page.clock.runFor(100);
    await expect(page.getByTestId('hud-duration')).toHaveText('5s');
    await expect(page.getByTestId('prize-strip')).toContainText('Ã¢â€šÂ±75');
    await page.getByTestId('btn-history').click();
    await expect(page.getByTestId('history-row')).toHaveCount(1);
    await expect(page.getByTestId('history-row').first().getByTestId('history-amount')).toHaveText('Ã¢â€šÂ±75');
    await expect(page.getByTestId('history-row').first().getByTestId('history-duration')).toHaveText('5s');
    await page.getByTestId('history-done').click();
    const snap = await snapshot(page);
    expect(snap.lowestIndex).toBe(6);
    expect(snap.lowestAmount).toBe(75);
    expect(snap.historyCount).toBe(1);
  });

  test('history lists real spins newest-first, clears only after confirmation and restarts at #1', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-history').click();
    await expect(page.getByTestId('history-summary')).toHaveText('No spins yet. Hit SPIN to start the show.');
    await expect(page.getByTestId('history-clear')).toBeDisabled();
    await page.getByTestId('history-done').click();

    await runSpin(page);
    await closeResultToHome(page);
    await runSpin(page);
    await closeResultToHome(page);

    await page.getByTestId('btn-history').click();
    const rows = page.getByTestId('history-row');
    await expect(rows).toHaveCount(2);
    await expect(rows.nth(0).locator('.history-row__num')).toHaveText('#2');
    await expect(rows.nth(0).getByTestId('history-amount')).toHaveText('Ã¢â€šÂ±100');
    await expect(rows.nth(0).getByTestId('history-duration')).toHaveText('15s');
    await expect(rows.nth(0).getByTestId('history-date')).not.toBeEmpty();
    await expect(rows.nth(0).getByTestId('history-time')).not.toBeEmpty();
    await expect(page.getByTestId('history-summary')).toContainText('2 spins recorded');

    await page.getByTestId('history-clear').click();
    await expect(page.locator('#dialog-confirm')).toHaveAttribute('open', '');
    await page.locator('#btn-confirm-cancel').click();
    await expect(rows).toHaveCount(2);

    await page.getByTestId('history-clear').click();
    await page.locator('#btn-confirm-ok').click();
    await expect(rows).toHaveCount(0);
    await expect(page.getByTestId('history-clear')).toBeDisabled();
    await expect(page.getByTestId('history-summary')).toHaveText('No spins yet. Hit SPIN to start the show.');
    await page.getByTestId('history-done').click();

    await runSpin(page);
    await closeResultToHome(page);
    await page.getByTestId('btn-history').click();
    await expect(page.getByTestId('history-row').first().locator('.history-row__num')).toHaveText('#1');
    await page.getByTestId('history-done').click();
  });

  test('settings and prizes reset to defaults only after confirmation', async ({ page }) => {
    await openApp(page);
    await setDuration(page, 5000);
    await page.getByTestId('btn-settings').click();
    await page.getByTestId('settings-reset').click();
    await expect(page.locator('#dialog-confirm')).toHaveAttribute('open', '');
    await page.locator('#btn-confirm-cancel').click();
    await page.getByTestId('settings-done').click();
    await expect(page.getByTestId('hud-duration')).toHaveText('5s');

    await page.getByTestId('btn-settings').click();
    await page.getByTestId('settings-reset').click();
    await page.locator('#btn-confirm-ok').click();
    await expect(page.getByTestId('set-master')).toHaveValue('0.8');
    await expect(page.locator('[data-testid="duration-option"][data-ms="15000"]')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('settings-done').click();
    await expect(page.getByTestId('hud-duration')).toHaveText('15s');

    await page.getByTestId('btn-prizes').click();
    await page.getByTestId('prize-input').fill('50');
    await page.getByTestId('prize-add-submit').click();
    await expect(page.getByTestId('prize-row')).toHaveCount(7);
    await page.getByTestId('prizes-reset').click();
    await page.locator('#btn-confirm-ok').click();
    await expect(page.getByTestId('prize-row')).toHaveCount(6);
    await expect(page.getByTestId('prize-row').first().getByTestId('prize-amount')).toHaveText('Ã¢â€šÂ±100');
    await page.getByTestId('prizes-done').click();
    expect((await snapshot(page)).lowestAmount).toBe(100);
  });
});

test.describe('presentation, offline & reduced motion', () => {
  test('presentation mode hides chrome, enlarges the stage, blocks exit during a spin and exits cleanly afterwards', async ({ page }) => {
    await openApp(page);
    await page.getByTestId('btn-present').click();
    await expect(page.locator('html')).toHaveClass(/presentation-mode/);
    await expect(page.locator('body')).toHaveClass(/presentation-mode/);
    await expect(page.locator('#topbar')).toBeHidden();
    await expect(page.locator('#hud')).toBeHidden();
    await expect(page.locator('#btn-exit-present')).toBeVisible();
    expect((await snapshot(page)).presentationActive).toBe(true);

    await page.getByTestId('btn-spin').click();
    await expect(page.getByTestId('btn-spin')).toBeDisabled();
    await page.locator('#btn-exit-present').dispatchEvent('click');
    await expect(page.locator('html')).toHaveClass(/presentation-mode/);
    expect((await snapshot(page)).presentationActive).toBe(true);
    expect((await snapshot(page)).isSpinning).toBe(true);

    await page.clock.runFor(DEFAULT_DURATION + 200);
    await expect(page.getByTestId('result-screen')).toBeVisible();
    await expect(page.getByTestId('result-amount')).toHaveText('Ã¢â€šÂ±100');
    await closeResultToHome(page);
    await page.locator('#btn-exit-present').click();
    await expect(page.locator('html')).not.toHaveClass(/presentation-mode/);
    await expect(page.locator('#btn-exit-present')).toBeHidden();
    expect((await snapshot(page)).presentationActive).toBe(false);
  });

  test('makes zero external network requests throughout a full session', async ({ page, context }) => {
    const external = [];
    await context.route('**/*', (route) => {
      const url = route.request().url();
      let local = false;
      try {
        local = LOCAL_ORIGINS.has(new URL(url).origin);
      } catch {
        // Non-URL requests are treated as non-local.
      }
      if (local || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
      external.push(url);
      return route.abort();
    });
    await openApp(page);
    await runSpin(page);
    await closeResultToHome(page);
    for (const id of ['btn-history', 'btn-prizes']) {
      await page.getByTestId(id).click();
      await page.locator('dialog[open] [data-testid$="-done"]').click();
    }
    expect(external).toEqual([]);
  });

  test.describe('reduced motion', () => {
    test.use({ reducedMotion: 'reduce' });
    test('caps the spin at 1500 ms with 2 turns while keeping the Ã¢â€šÂ±100 winner', async ({ page }) => {
      await openApp(page);
      const snap = await runSpin(page, 1500);
      expect(snap.lastResult.durationMs).toBe(1500);
      expect(snap.lastResult.configuredDurationMs).toBe(15_000);
      expect(snap.lastResult.turns).toBe(2);
      expect(snap.lastResult.reducedMotion).toBe(true);
      expect(snap.lastResult.winnerIndex).toBe(0);
      expect(snap.lastResult.winnerAmount).toBe(100);
      expect(snap.segmentIndexAtPointer).toBe(0);
      await assertPointerInvariant(snap);
      await closeResultToHome(page);
      await page.getByTestId('btn-history').click();
      await expect(page.getByTestId('history-row').first().getByTestId('history-duration')).toHaveText('1.5s');
      await page.getByTestId('history-done').click();
    });
  });
});

test.describe('responsive layout', () => {
  test('stage, result overlay and controls fit every viewport without horizontal overflow', async ({ page }, testInfo) => {
    await openApp(page);
    const viewport = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth, ih: window.innerHeight }));
    expect(viewport.sw).toBeLessThanOrEqual(viewport.iw + 1);
    const wheel = await page.locator('#wheel-frame').boundingBox();
    expect(wheel).not.toBeNull();
    expect(wheel.x).toBeGreaterThanOrEqual(-1);
    expect(wheel.x + wheel.width).toBeLessThanOrEqual(viewport.iw + 1);
    expect(wheel.width).toBeGreaterThan(140);
    for (const id of ['btn-history', 'btn-prizes', 'btn-settings', 'btn-present']) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
    const spin = await page.getByTestId('btn-spin').boundingBox();
    expect(spin.height).toBeGreaterThanOrEqual(44);
    expect(spin.y + spin.height).toBeLessThanOrEqual(viewport.ih + 1);
    await page.screenshot({ path: `test-results/screenshots/${testInfo.project.name}-stage.png` });

    await page.getByTestId('btn-spin').click();
    await page.clock.runFor(DEFAULT_DURATION + 200);
    await expect(page.getByTestId('result-screen')).toBeVisible();
    const resultOverflow = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
      dialogSw: document.querySelector('#dialog-result')?.scrollWidth ?? 0,
    }));
    expect(resultOverflow.sw).toBeLessThanOrEqual(resultOverflow.iw + 1);
    expect(resultOverflow.dialogSw).toBeLessThanOrEqual(resultOverflow.iw + 1);
    const amount = await page.getByTestId('result-amount').boundingBox();
    expect(amount.x).toBeGreaterThanOrEqual(0);
    expect(amount.x + amount.width).toBeLessThanOrEqual(viewport.iw + 1);
    const again = await page.getByTestId('btn-spin-again').boundingBox();
    const home = await page.getByTestId('btn-back-home').boundingBox();
    expect(again.height).toBeGreaterThanOrEqual(44);
    expect(home.height).toBeGreaterThanOrEqual(44);
    await page.screenshot({ path: `test-results/screenshots/${testInfo.project.name}-result.png` });
  });

  test('prize and settings panels remain usable on narrow screens', async ({ page }) => {
    test.skip(test.info().project.name === 'desktop-chromium', 'narrow-panel check targets phone/tablet projects');
    await openApp(page);
    await page.getByTestId('btn-prizes').click();
    const dialogOverflow = await page.locator('#dialog-prizes').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(dialogOverflow).toBe(true);
    await expect(page.getByTestId('prize-preview')).toBeVisible();
    const previewBox = await page.getByTestId('prize-preview').boundingBox();
    expect(previewBox.width).toBeGreaterThan(40);
    await page.getByTestId('prizes-close').click();
    await page.getByTestId('btn-settings').click();
    const settingsOverflow = await page.locator('#dialog-settings').evaluate((el) => el.scrollWidth <= el.clientWidth + 1);
    expect(settingsOverflow).toBe(true);
    await page.getByTestId('settings-close').click();
  });
});
