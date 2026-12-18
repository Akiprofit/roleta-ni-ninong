// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
const bodyMatch = html.match(/<body[^>]*>([\s\S]*)<\/body>/i);
const bodyMarkup = (bodyMatch ? bodyMatch[1] : '').replace(/<script[\s\S]*?<\/script>/gi, '');

describe('startApp composition root', () => {
  let app;
  beforeEach(async () => {
    vi.resetModules();
    globalThis.__RNN_TEST__ = true;
    document.body.innerHTML = bodyMarkup;
    document.documentElement.dataset.intensity = 'high';
    window.localStorage.clear();
    HTMLCanvasElement.prototype.getContext = () => null;
    for (const [name, fn] of Object.entries({
      showModal() {
        this.setAttribute('open', '');
      },
      close() {
        this.removeAttribute('open');
        this.dispatchEvent(new Event('close'));
      },
    })) {
      Object.defineProperty(HTMLDialogElement.prototype, name, { configurable: true, writable: true, value: fn });
    }
    const { startApp } = await import('../../src/js/app.js');
    app = await startApp();
  });
  afterEach(() => {
    app?.dispose();
    delete window.__RNN__;
    globalThis.__RNN_TEST__ = false;
    vi.restoreAllMocks();
  });

  test('boots from empty storage with defaults, renders the prize strip and exposes a frozen snapshot', () => {
    const chips = [...document.querySelectorAll('#prize-strip .prize-chip')];
    expect(chips.map((c) => c.textContent)).toEqual(['₱100', '₱200', '₱300', '₱500', '₱1,000', '₱2,000']);
    expect(document.getElementById('hud-duration').textContent).toBe('15s');
    expect(document.documentElement.dataset.intensity).toBe('high');
    expect(document.getElementById('btn-exit-present').hidden).toBe(true);
    expect(document.getElementById('btn-present').textContent).toBe('Fullscreen');
    const snap = window.__RNN__.getSnapshot();
    expect(Object.isFrozen(snap)).toBe(true);
    expect(Object.isFrozen(snap.prizes)).toBe(true);
    expect(snap.prizes).toEqual([100, 200, 300, 500, 1000, 2000]);
    expect(snap.lowestIndex).toBe(0);
    expect(snap.lowestAmount).toBe(100);
    expect(snap.isSpinning).toBe(false);
    expect(snap.lastResult).toBeNull();
    expect(snap.settings.spinDurationMs).toBe(15000);
    expect(snap.segmentIndexAtPointer).toBe(Math.floor((Math.PI * 1.5) / ((Math.PI * 2) / 6)));
    expect(snap.historyCount).toBe(0);
  });

  test('wires top-bar buttons to panels and syncs HUD + snapshot when settings change', () => {
    document.querySelector('[data-testid="btn-settings"]').click();
    expect(document.getElementById('dialog-settings').hasAttribute('open')).toBe(true);
    document.querySelector('[data-testid="duration-option"][data-ms="5000"]').click();
    expect(document.getElementById('hud-duration').textContent).toBe('5s');
    expect(window.__RNN__.getSnapshot().settings.spinDurationMs).toBe(5000);
    document.querySelector('[data-testid="settings-done"]').click();
    expect(document.getElementById('dialog-settings').hasAttribute('open')).toBe(false);
    document.querySelector('[data-testid="btn-settings"]').click();
    expect(document.querySelector('[data-testid="duration-option"][data-ms="5000"]').getAttribute('aria-pressed')).toBe('true');
    document.querySelector('[data-testid="settings-done"]').click();
  });

  test('prize edits update strip, preview wheel data and the dynamic lowest index in the snapshot', () => {
    document.querySelector('[data-testid="btn-prizes"]').click();
    expect(document.getElementById('dialog-prizes').hasAttribute('open')).toBe(true);
    const input = document.querySelector('[data-testid="prize-input"]');
    input.value = '50';
    document.querySelector('[data-testid="prize-add-form"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    document.querySelector('[data-testid="prizes-done"]').click();
    const chips = [...document.querySelectorAll('#prize-strip .prize-chip')];
    expect(chips.map((c) => c.textContent)).toEqual(['₱100', '₱200', '₱300', '₱500', '₱1,000', '₱2,000', '₱50']);
    const snap = window.__RNN__.getSnapshot();
    expect(snap.lowestAmount).toBe(50);
    expect(snap.lowestIndex).toBe(6);
    expect(snap.prizes).toHaveLength(7);
  });

  test('opens and closes history, and dispose removes the bridge idempotently', () => {
    document.querySelector('[data-testid="btn-history"]').click();
    expect(document.getElementById('dialog-history').hasAttribute('open')).toBe(true);
    document.querySelector('[data-testid="history-close"]').click();
    expect(document.getElementById('dialog-history').hasAttribute('open')).toBe(false);
    app.dispose();
    expect(window.__RNN__).toBeUndefined();
    expect(() => app.dispose()).not.toThrow();
    app = null;
  });

  test('runs a full spin through the engine to a landed winner, records history and opens the result overlay', async () => {
    vi.useFakeTimers();
    let now = 0;
    let rafCb = null;
    let rafId = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('requestAnimationFrame', (cb) => {
      rafCb = cb;
      rafId += 1;
      return rafId;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    const appModule = await import('../../src/js/app.js');
    app.dispose();
    const fresh = await appModule.startApp();
    app = fresh;
    const lowestBefore = window.__RNN__.getSnapshot().lowestAmount;
    const spinBtn = document.getElementById('btn-spin');
    spinBtn.click();
    let snap = window.__RNN__.getSnapshot();
    expect(snap.isSpinning).toBe(true);
    expect(spinBtn.disabled).toBe(true);
    expect(document.getElementById('btn-present').disabled).toBe(true);
    expect(document.body.classList.contains('is-spinning')).toBe(true);
    expect(document.getElementById('wheel-stage').getAttribute('aria-busy')).toBe('true');
    expect(document.getElementById('btn-exit-present').getAttribute('aria-disabled')).toBe('true');
    expect(document.getElementById('btn-exit-present').classList.contains('is-blocked')).toBe(true);
    // panels cannot open during a spin
    document.getElementById('btn-settings').disabled = false; // force a click past the disabled attribute
    document.querySelector('[data-testid="btn-settings"]').click();
    expect(document.getElementById('dialog-settings').hasAttribute('open')).toBe(false);
    const duration = snap.settings.spinDurationMs;
    let guard = 0;
    while (rafCb && guard < 5000) {
      const cb = rafCb;
      rafCb = null;
      now += 50;
      cb(now);
      guard += 1;
      if (guard > 10 && !window.__RNN__.getSnapshot().isSpinning) break;
      if (now > duration + 2000) break;
    }
    snap = window.__RNN__.getSnapshot();
    expect(snap.isSpinning).toBe(false);
    expect(snap.lastResult).not.toBeNull();
    expect(snap.lastResult.winnerAmount).toBe(lowestBefore);
    expect(snap.lastResult.winnerIndex).toBe(snap.lowestIndex);
    expect(snap.segmentIndexAtPointer).toBe(snap.lastResult.winnerIndex);
    expect(snap.prizes[snap.segmentIndexAtPointer]).toBe(snap.lastResult.winnerAmount);
    expect(snap.historyCount).toBe(1);
    expect(snap.lastResult.reducedMotion).toBe(false);
    expect(document.getElementById('dialog-result').hasAttribute('open')).toBe(true);
    expect(document.getElementById('result-amount').textContent).toMatch(/^₱/);
    expect(spinBtn.disabled).toBe(false);
    expect(document.getElementById('btn-exit-present').getAttribute('aria-disabled')).toBe('false');
    document.getElementById('btn-spin-again').click();
    expect(document.getElementById('dialog-result').hasAttribute('open')).toBe(false);
    snap = window.__RNN__.getSnapshot();
    expect(snap.isSpinning).toBe(true);
    // finish the second spin too
    guard = 0;
    while (rafCb && guard < 5000) {
      const cb = rafCb;
      rafCb = null;
      now += 50;
      cb(now);
      guard += 1;
      if (guard > 10 && !window.__RNN__.getSnapshot().isSpinning) break;
      if (now > duration * 2 + 4000) break;
    }
    expect(window.__RNN__.getSnapshot().historyCount).toBe(2);
    document.getElementById('btn-back-home').click();
    expect(document.getElementById('dialog-result').hasAttribute('open')).toBe(false);
    expect(document.activeElement).toBe(spinBtn);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  test('presentation toggle updates chrome and respects the spin lock', async () => {
    const root = document.documentElement;
    Object.defineProperty(root, 'requestFullscreen', {
      configurable: true,
      writable: true,
      value: vi.fn(async () => {
        Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: root });
        document.dispatchEvent(new Event('fullscreenchange'));
      }),
    });
    Object.defineProperty(document, 'exitFullscreen', {
      configurable: true,
      writable: true,
      value: vi.fn(async () => {
        Object.defineProperty(document, 'fullscreenElement', { configurable: true, value: null });
        document.dispatchEvent(new Event('fullscreenchange'));
      }),
    });
    const presentBtn = document.getElementById('btn-present');
    presentBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    let snap = window.__RNN__.getSnapshot();
    expect(snap.presentationActive).toBe(true);
    expect(root.classList.contains('presentation-mode')).toBe(true);
    expect(document.body.classList.contains('presentation-mode')).toBe(true);
    expect(presentBtn.textContent).toBe('Exit Presentation');
    expect(presentBtn.getAttribute('aria-pressed')).toBe('true');
    const exitBtn = document.getElementById('btn-exit-present');
    expect(exitBtn.hidden).toBe(false);
    exitBtn.click();
    await new Promise((r) => setTimeout(r, 0));
    snap = window.__RNN__.getSnapshot();
    expect(snap.presentationActive).toBe(false);
    expect(presentBtn.textContent).toBe('Fullscreen');
    expect(exitBtn.hidden).toBe(true);
  });

  test('reduced motion passes through the engine and caps the spin at 1500 ms with the same winner', async () => {
    const appModule = await import('../../src/js/app.js');
    app.dispose();
    app = await appModule.startApp();
    const original = window.matchMedia;
    window.matchMedia = vi.fn((query) => ({ matches: query.includes('reduced-motion'), media: query }));
    vi.useFakeTimers();
    let now = 0;
    let rafCb = null;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    vi.stubGlobal('requestAnimationFrame', (cb) => {
      rafCb = cb;
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    document.getElementById('btn-spin').click();
    let guard = 0;
    while (rafCb && guard < 2000) {
      const cb = rafCb;
      rafCb = null;
      now += 50;
      cb(now);
      guard += 1;
      if (guard > 5 && !window.__RNN__.getSnapshot().isSpinning) break;
    }
    const snap = window.__RNN__.getSnapshot();
    expect(snap.lastResult.reducedMotion).toBe(true);
    expect(snap.lastResult.durationMs).toBeLessThanOrEqual(1500);
    expect(snap.lastResult.winnerAmount).toBe(snap.lowestAmount);
    window.matchMedia = original;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});
