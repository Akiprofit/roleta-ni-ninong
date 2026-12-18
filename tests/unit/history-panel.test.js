// @vitest-environment jsdom
import { describe, expect, test, vi } from 'vitest';
import { createStorage } from '../../src/js/storage.js';
import { createHistoryStore } from '../../src/js/history-store.js';
import {
  createHistoryPanel,
  formatDuration,
  formatHistoryDate,
  formatHistoryTime,
} from '../../src/js/panels/history-panel.js';

const confirmMarkup = `<dialog id="dialog-confirm"><h2 id="confirm-title"></h2><p id="confirm-message"></p><button id="btn-confirm-cancel" type="button">Cancel</button><button id="btn-confirm-ok" type="button">Confirm</button></dialog>`;
const q = (sel) => document.querySelector(sel);
const qa = (sel) => [...document.querySelectorAll(sel)];

function memoryBackend() {
  const data = new Map();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}
function setup({ canOpen = () => true } = {}) {
  document.body.innerHTML = `${confirmMarkup}<dialog id="dialog-history"></dialog>`;
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    writable: true,
    value: function () {
      this.setAttribute('open', '');
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    writable: true,
    value: function () {
      this.removeAttribute('open');
    },
  });
  let clock = new Date('2026-12-18T10:00:00.000Z');
  const storage = createStorage(memoryBackend());
  const store = createHistoryStore(storage, { now: () => clock });
  const confirm = { ask: vi.fn(async () => true) };
  const dialog = q('#dialog-history');
  const panel = createHistoryPanel({ dialog, store, confirm, canOpen });
  return {
    dialog,
    store,
    confirm,
    panel,
    storage,
    setClock: (d) => {
      clock = d;
    },
  };
}

describe('formatters', () => {
  test('duration, date and time formatting', () => {
    expect(formatDuration(15000)).toBe('15s');
    expect(formatDuration(5000)).toBe('5s');
    expect(formatDuration(1500)).toBe('1.5s');
    expect(formatDuration(500)).toBe('0.5s');
    expect(formatDuration(0)).toBe('0s');
    expect(formatDuration(-1)).toBe('--');
    expect(formatDuration(NaN)).toBe('--');
    expect(formatDuration('15000')).toBe('--');
    const iso = '2026-12-18T10:42:00.000Z';
    const date = new Date(iso);
    expect(formatHistoryDate(iso)).toBe(
      new Intl.DateTimeFormat('en-PH', { month: 'short', day: 'numeric', year: 'numeric' }).format(date),
    );
    expect(formatHistoryTime(iso)).toBe(
      new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit' }).format(date),
    );
    expect(formatHistoryDate('not-a-date')).toBe('Unknown date');
    expect(formatHistoryTime('not-a-date')).toBe('--');
  });
});

describe('history panel', () => {
  test('shows an honest empty state with Clear disabled', () => {
    const { panel, dialog } = setup();
    expect(panel.open()).toBe(true);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(q('[data-testid="history-summary"]').textContent).toBe('No spins yet. Hit SPIN to start the show.');
    expect(qa('[data-testid="history-row"]')).toHaveLength(0);
    expect(q('#btn-history-clear').disabled).toBe(true);
    panel.dispose();
  });

  test('lists only real records, newest first, with amount, date, time and duration', () => {
    const { panel, store, setClock } = setup();
    store.add({ amount: 100, durationMs: 15000 });
    setClock(new Date('2026-12-18T10:05:00.000Z'));
    store.add({ amount: 200, durationMs: 5000 });
    setClock(new Date('2026-12-18T10:09:00.000Z'));
    store.add({ amount: 50, durationMs: 10000 });
    panel.open();
    const rows = qa('[data-testid="history-row"]');
    expect(rows).toHaveLength(3);
    expect(q('[data-testid="history-summary"]').textContent).toContain('3 spins recorded');
    expect(rows.map((r) => r.querySelector('[data-testid="history-amount"]').textContent)).toEqual([
      '₱50',
      '₱200',
      '₱100',
    ]);
    expect(rows.map((r) => r.querySelector('.history-row__num').textContent)).toEqual(['#3', '#2', '#1']);
    expect(rows.map((r) => r.querySelector('[data-testid="history-duration"]').textContent)).toEqual([
      '10s',
      '5s',
      '15s',
    ]);
    expect(rows[0].querySelector('[data-testid="history-date"]').textContent.length).toBeGreaterThan(3);
    expect(rows[0].querySelector('[data-testid="history-time"]').textContent.length).toBeGreaterThan(3);
    expect(q('#btn-history-clear').disabled).toBe(false);
    // live refresh through the store subscription (a real new spin appears without reopening)
    store.add({ amount: 300, durationMs: 15000 });
    expect(qa('[data-testid="history-row"]')).toHaveLength(4);
    expect(qa('[data-testid="history-row"]')[0].querySelector('[data-testid="history-amount"]').textContent).toBe(
      '₱300',
    );
    // rows are built purely from textContent (no injected HTML)
    const row = qa('[data-testid="history-row"]')[0];
    expect(row.querySelector('.history-row__num').textContent).toBe('#4');
    expect(row.querySelector('[data-testid="history-duration"]').textContent).toBe('15s');
    panel.dispose();
  });

  test('clear requires confirmation; cancel keeps records; confirm empties and resets numbering', async () => {
    const { panel, store, confirm, dialog } = setup();
    store.add({ amount: 100, durationMs: 15000 });
    store.add({ amount: 200, durationMs: 15000 });
    panel.open();
    confirm.ask.mockResolvedValueOnce(false);
    q('#btn-history-clear').click();
    expect(confirm.ask).toHaveBeenCalledWith(expect.objectContaining({ title: 'Clear History?', confirmLabel: 'Clear History' }));
    await new Promise((r) => setTimeout(r, 0));
    expect(qa('[data-testid="history-row"]')).toHaveLength(2);
    confirm.ask.mockResolvedValueOnce(true);
    q('#btn-history-clear').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(qa('[data-testid="history-row"]')).toHaveLength(0);
    expect(q('[data-testid="history-summary"]').textContent).toBe('No spins yet. Hit SPIN to start the show.');
    expect(q('#btn-history-clear').disabled).toBe(true);
    const next = store.add({ amount: 500, durationMs: 5000 });
    expect(next.spinNumber).toBe(1);
    expect(qa('[data-testid="history-row"]')[0].querySelector('.history-row__num').textContent).toBe('#1');
    dialog.dispatchEvent(new Event('cancel', { cancelable: true }));
    expect(dialog.hasAttribute('open')).toBe(false);
    panel.dispose();
  });

  test('canOpen guard, Done/close buttons and dispose cleanup', () => {
    let allowed = true;
    const { panel, store, dialog } = setup({ canOpen: () => allowed });
    panel.open();
    q('[data-testid="history-close"]').click();
    expect(dialog.hasAttribute('open')).toBe(false);
    allowed = false;
    expect(panel.open()).toBe(false);
    allowed = true;
    panel.open();
    q('[data-testid="history-done"]').click();
    expect(dialog.hasAttribute('open')).toBe(false);
    panel.open();
    panel.dispose();
    expect(dialog.hasAttribute('open')).toBe(false);
    store.add({ amount: 999, durationMs: 1000 });
    expect(qa('[data-testid="history-row"]')).toHaveLength(0); // unsubscribed: DOM not refreshed
    expect(() => panel.dispose()).not.toThrow();
  });

  test('single-record summary, backdrop click and inert fallback', async () => {
    const { panel, store, dialog, confirm } = setup();
    store.add({ amount: 100, durationMs: 15000 });
    expect(q('[data-testid="history-summary"]').textContent).toBe('1 spin recorded. Newest first.');
    panel.open();
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dialog.hasAttribute('open')).toBe(false);
    // a throwing confirm is treated as cancelled
    confirm.ask.mockRejectedValueOnce(new Error('nope'));
    panel.open();
    q('#btn-history-clear').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getAll()).toHaveLength(1);
    panel.dispose();

    const inert = createHistoryPanel({ dialog: null, store: null, confirm: null });
    expect(inert.open()).toBe(false);
    expect(() => {
      inert.close();
      inert.refresh();
      inert.dispose();
    }).not.toThrow();
  });
});
