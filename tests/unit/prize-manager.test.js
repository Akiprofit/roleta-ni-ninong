// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createStorage } from '../../src/js/storage.js';
import { createPrizeStore } from '../../src/js/prize-store.js';
import { createPrizeManager } from '../../src/js/panels/prize-manager.js';
import { DEFAULT_PRIZES } from '../../src/js/constants.js';

const confirmMarkup = `<dialog id="dialog-confirm"><h2 id="confirm-title"></h2><p id="confirm-message"></p><button id="btn-confirm-cancel" type="button">Cancel</button><button id="btn-confirm-ok" type="button">Confirm</button></dialog>`;
const q = (sel, root = document) => root.querySelector(sel);
const qa = (sel, root = document) => [...root.querySelectorAll(sel)];

function memoryBackend() {
  const data = new Map();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}
function setup({ canOpen = () => true } = {}) {
  document.body.innerHTML = `${confirmMarkup}<dialog id="dialog-prizes"></dialog>`;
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
  HTMLCanvasElement.prototype.getContext = () => null; // inert preview renderer in jsdom
  const storage = createStorage(memoryBackend());
  const store = createPrizeStore(storage);
  const confirm = { ask: vi.fn(async () => true) };
  const dialog = q('#dialog-prizes');
  const panel = createPrizeManager({ dialog, store, confirm, canOpen });
  const rows = () => qa('[data-testid="prize-row"]', dialog);
  const amounts = () =>
    rows().map(
      (r) =>
        r.querySelector('.prize-row__amount')?.textContent ?? r.querySelector('.prize-row__edit-amount')?.textContent,
    );
  return { dialog, store, confirm, panel, rows, amounts };
}
const add = (value) => {
  q('[data-testid="prize-input"]').value = value;
  q('[data-testid="prize-add-form"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
};

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
});

describe('prize manager', () => {
  test('opens with defaults and rendered preview host', () => {
    const { panel, rows, dialog } = setup();
    expect(panel.open()).toBe(true);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(rows()).toHaveLength(6);
    expect(rows().map((r) => r.querySelector('.prize-row__amount').textContent)).toEqual([
      '₱100',
      '₱200',
      '₱300',
      '₱500',
      '₱1,000',
      '₱2,000',
    ]);
    expect(qa('[data-testid="prize-lowest-badge"]')).toHaveLength(0);
    expect(rows()[0].querySelector('[data-testid="prize-up"]').disabled).toBe(true);
    expect(rows()[5].querySelector('[data-testid="prize-down"]').disabled).toBe(true);
    expect(q('[data-testid="prize-preview"]', dialog)).not.toBeNull();
    panel.dispose();
  });

  test('adds valid prizes and rejects invalid/duplicate amounts', () => {
    const { panel, store, rows } = setup();
    panel.open();
    add('250');
    expect(store.getPrizes()).toEqual([...DEFAULT_PRIZES, 250]);
    expect(rows()).toHaveLength(7);
    expect(rows()[6].querySelector('.prize-row__amount').textContent).toBe('₱250');
    expect(q('[data-testid="prize-input"]').value).toBe('');
    add('abc');
    expect(q('[data-testid="prize-add-error"]').textContent).toContain('whole peso');
    expect(rows()).toHaveLength(7);
    add('250');
    expect(q('[data-testid="prize-add-error"]').textContent).toContain('already');
    add('-5');
    expect(q('[data-testid="prize-add-error"]').textContent).toContain('whole peso');
    add('0');
    expect(q('[data-testid="prize-add-error"]').textContent).toContain('whole peso');
    add('50');
    expect(rows()).toHaveLength(8);
    expect(q('[data-testid="prize-add-error"]').textContent).toBe('');
    expect(rows()[7].querySelector('.prize-row__amount').textContent).toBe('₱50');
    panel.dispose();
  });

  test('edits inline with validation, cancels, reorders, and deletes with minimum-two guard', () => {
    const { panel, store, rows } = setup();
    panel.open();
    // edit ₱200 → ₱1,500 (the list now holds [100, 1500, 300, 500, 1000, 2000])
    rows()[1].querySelector('[data-testid="prize-edit"]').click();
    let input = q('[data-testid="prize-edit-input"]');
    expect(input.value).toBe('200');
    input.value = '1,500';
    q('.prize-row__edit-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(store.getPrizes()[1]).toBe(1500);
    expect(rows()[1].querySelector('.prize-row__amount').textContent).toBe('₱1,500');
    // edit duplicate rejected inline (₱300 → duplicate 1500), cancel keeps the original value
    rows()[2].querySelector('[data-testid="prize-edit"]').click();
    input = q('[data-testid="prize-edit-input"]');
    input.value = '1500';
    q('.prize-row__edit-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(q('[data-testid="prize-edit-error"]').textContent).toContain('already');
    q('[data-testid="prize-cancel"]').click();
    expect(store.getPrizes()[2]).toBe(300);
    // move first prize later: order changes
    rows()[0].querySelector('[data-testid="prize-down"]').click();
    expect(store.getPrizes()[0]).toBe(1500);
    expect(store.getPrizes()[1]).toBe(100);
    expect(store.getLowestAmount()).toBe(100);
    expect(rows()[0].querySelector('[data-testid="prize-up"]').disabled).toBe(true);
    // delete down to the minimum of two; the next delete is rejected with a visible message
    const deleteAt = (i) => qa('[data-testid="prize-row"]')[i].querySelector('[data-testid="prize-delete"]').click();
    while (store.getPrizes().length > 2) deleteAt(store.getPrizes().length - 1);
    expect(rows()).toHaveLength(2);
    deleteAt(0);
    expect(store.getPrizes()).toHaveLength(2);
    expect(q('[data-testid="prize-error"]').textContent).toContain('at least 2');
    panel.dispose();
  });

  test('reset asks for confirmation and restores defaults; canOpen and dispose are respected', async () => {
    let allowed = true;
    const { panel, store, confirm, dialog, rows } = setup({ canOpen: () => allowed });
    panel.open();
    store.updatePrize(0, 999);
    expect(store.getLowestAmount()).toBe(200);
    q('#btn-prizes-reset').click();
    expect(confirm.ask).toHaveBeenCalledTimes(1);
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getPrizes()).toEqual([...DEFAULT_PRIZES]);
    confirm.ask.mockResolvedValueOnce(false);
    store.addPrize(50);
    q('#btn-prizes-reset').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.getLowestAmount()).toBe(50); // cancelled reset changes nothing
    q('[data-testid="prizes-done"]').click();
    expect(dialog.hasAttribute('open')).toBe(false);
    allowed = false;
    expect(panel.open()).toBe(false);
    allowed = true;
    panel.open();
    panel.dispose();
    expect(dialog.hasAttribute('open')).toBe(false);
    store.addPrize(77);
    expect(rows().every((r) => r.querySelector('.prize-row__amount')?.textContent !== '₱77')).toBe(true);
    expect(() => panel.dispose()).not.toThrow();
  });

  test('edit Escape cancels only the inline edit without closing the dialog; max 16 shows feedback', () => {
    const { panel, store, dialog, rows } = setup();
    panel.open();
    rows()[0].querySelector('[data-testid="prize-edit"]').click();
    const input = q('[data-testid="prize-edit-input"]');
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    input.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(q('[data-testid="prize-edit-input"]')).toBeNull();
    expect(rows()[0].querySelector('.prize-row__amount').textContent).toBe('₱100');

    for (let v = 1001; store.getPrizes().length < 16; v += 1) add(String(v));
    expect(store.getPrizes()).toHaveLength(16);
    add('5555');
    expect(q('[data-testid="prize-add-error"]').textContent).toContain('up to 16');
    expect(rows()).toHaveLength(16);
  });

  test('typing clears the add error; backdrop and cancel event close; inert without dialog', () => {
    const { panel, dialog } = setup();
    panel.open();
    add('oops');
    expect(q('[data-testid="prize-add-error"]').textContent).not.toBe('');
    const input = q('[data-testid="prize-input"]');
    input.value = '12';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    expect(q('[data-testid="prize-add-error"]').textContent).toBe('');
    expect(input.hasAttribute('aria-invalid')).toBe(false);
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dialog.hasAttribute('open')).toBe(false);
    panel.open();
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialog.hasAttribute('open')).toBe(false);
    panel.dispose();

    const inert = createPrizeManager({ dialog: null, store: null, confirm: null });
    expect(inert.open()).toBe(false);
    expect(() => {
      inert.close();
      inert.refresh();
      inert.dispose();
    }).not.toThrow();
  });

  test('injects markup once and tolerates a custom renderer factory', () => {
    document.body.innerHTML = '<dialog id="dialog-prizes"></dialog>';
    const storage = createStorage(memoryBackend());
    const store = createPrizeStore(storage);
    const factory = vi.fn(() => ({
      setPrizes: vi.fn(),
      setHighlight: vi.fn(),
      resize: vi.fn(() => true),
      setRotation: vi.fn(),
      render: vi.fn(),
      destroy: vi.fn(),
    }));
    const dialog = q('#dialog-prizes');
    const panel = createPrizeManager({ dialog, store, confirm: { ask: vi.fn() }, rendererFactory: factory });
    expect(dialog.querySelector('[data-testid="prizes-close"]')).not.toBeNull();
    expect(panel.open()).toBe(true);
    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory.mock.calls[0][0]).toBe(q('[data-testid="prize-preview"]'));
    const preview = factory.mock.results[0].value;
    store.addPrize(50);
    expect(preview.setPrizes).toHaveBeenLastCalledWith([...DEFAULT_PRIZES, 50]);
    expect(preview.setHighlight).toHaveBeenCalledWith(null);
    expect(preview.setRotation).toHaveBeenCalledWith(0);
    expect(preview.render).toHaveBeenCalled();
    panel.open(); // second open reuses the cached preview
    expect(factory).toHaveBeenCalledTimes(1);
    panel.dispose();
    expect(preview.destroy).toHaveBeenCalledTimes(1);
  });
});
