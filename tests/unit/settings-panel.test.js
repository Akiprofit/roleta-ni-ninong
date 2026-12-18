// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createStorage } from '../../src/js/storage.js';
import { createSettingsStore } from '../../src/js/settings-store.js';
import { DEFAULT_SETTINGS } from '../../src/js/constants.js';
import { createConfirmDialog } from '../../src/js/confirm.js';
import { createSettingsPanel } from '../../src/js/panels/settings-panel.js';

const confirmMarkup = `
  <dialog id="dialog-confirm"><h2 id="confirm-title"></h2><p id="confirm-message"></p>
  <button id="btn-confirm-cancel" type="button">Cancel</button><button id="btn-confirm-ok" type="button">Confirm</button></dialog>`;

function memoryBackend() {
  const data = new Map();
  return {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}
function setup({ canOpen = () => true } = {}) {
  document.body.innerHTML = `${confirmMarkup}<dialog id="dialog-settings"></dialog>`;
  for (const method of ['showModal', 'close']) {
    Object.defineProperty(HTMLDialogElement.prototype, method, {
      configurable: true,
      writable: true,
      value:
        method === 'showModal'
          ? function showModal() {
              this.setAttribute('open', '');
            }
          : function close() {
              this.removeAttribute('open');
              this.dispatchEvent(new Event('close'));
            },
    });
  }
  const storage = createStorage(memoryBackend());
  const store = createSettingsStore(storage);
  const confirm = createConfirmDialog(document.getElementById('dialog-confirm'));
  const onToggleFullscreen = vi.fn();
  const panel = createSettingsPanel({
    dialog: document.getElementById('dialog-settings'),
    store,
    confirm,
    onToggleFullscreen,
    canOpen,
  });
  return { storage, store, panel, onToggleFullscreen, dialog: document.getElementById('dialog-settings'), confirm };
}
const q = (sel) => document.querySelector(sel);

beforeEach(() => {
  vi.restoreAllMocks();
});

describe('confirm dialog', () => {
  test('resolves true on confirm, false on cancel', async () => {
    document.body.innerHTML = confirmMarkup;
    const confirm = createConfirmDialog(q('#dialog-confirm'));
    const first = confirm.ask({ title: 'T', message: 'M', confirmLabel: 'Yes', cancelLabel: 'No' });
    expect(q('#confirm-title').textContent).toBe('T');
    expect(q('#btn-confirm-ok').textContent).toBe('Yes');
    q('#btn-confirm-ok').click();
    await expect(first).resolves.toBe(true);
    expect(q('#dialog-confirm').hasAttribute('open')).toBe(false);
    const second = confirm.ask({ title: 'T2', message: 'M2' });
    q('#btn-confirm-cancel').click();
    await expect(second).resolves.toBe(false);
  });

  test('Escape, backdrop and a superseding ask resolve false; danger styling toggles', async () => {
    document.body.innerHTML = confirmMarkup;
    const dialog = q('#dialog-confirm');
    const confirm = createConfirmDialog(dialog);
    const a = confirm.ask({ title: 'A', message: 'm', danger: true });
    expect(q('#btn-confirm-ok').classList.contains('btn--danger')).toBe(true);
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    await expect(a).resolves.toBe(false);
    expect(dialog.hasAttribute('open')).toBe(false);

    const b = confirm.ask({ title: 'B', message: 'm', danger: false });
    expect(q('#btn-confirm-ok').classList.contains('btn--gold')).toBe(true);
    dialog.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
    await expect(b).resolves.toBe(false);

    const c = confirm.ask({ title: 'C', message: 'm' });
    const d = confirm.ask({ title: 'D', message: 'm' });
    await expect(c).resolves.toBe(false);
    expect(q('#confirm-title').textContent).toBe('D');
    confirm.close();
    await expect(d).resolves.toBe(false);
    expect(dialog.hasAttribute('open')).toBe(false);
    confirm.dispose();
    await expect(confirm.ask({ title: 'E', message: 'm' })).resolves.toBe(false);
  });

  test('is safe when the dialog is missing', async () => {
    const confirm = createConfirmDialog(null);
    await expect(confirm.ask({ title: 'x', message: 'y' })).resolves.toBe(false);
    expect(() => {
      confirm.close();
      confirm.dispose();
    }).not.toThrow();
  });
});

describe('settings panel', () => {
  test('reflects defaults when opened', () => {
    const { panel } = setup();
    expect(panel.open()).toBe(true);
    expect(q('[data-testid="duration-option"][data-ms="15000"]').getAttribute('aria-pressed')).toBe('true');
    expect(q('[data-testid="duration-option"][data-ms="5000"]').getAttribute('aria-pressed')).toBe('false');
    expect(q('#set-master').value).toBe('0.8');
    expect(q('#set-master-value').textContent).toBe('80%');
    expect(q('#set-music').value).toBe('0.5');
    expect(q('#set-sfx').value).toBe('0.8');
    expect(q('#set-sound').checked).toBe(true);
    expect(q('#set-vibration').checked).toBe(true);
    expect(q('[data-testid="intensity-option"][data-value="high"]').getAttribute('aria-pressed')).toBe('true');
    panel.dispose();
  });

  test('duration, intensity, sliders and toggles persist through the store', () => {
    const { panel, store, storage } = setup();
    panel.open();
    q('[data-testid="duration-option"][data-ms="30000"]').click();
    expect(store.get().spinDurationMs).toBe(30000);
    expect(q('[data-testid="duration-option"][data-ms="30000"]').getAttribute('aria-pressed')).toBe('true');
    q('[data-testid="duration-option"][data-ms="15000"]').click();
    expect(store.get().spinDurationMs).toBe(15000);
    q('[data-testid="intensity-option"][data-value="low"]').click();
    expect(store.get().animationIntensity).toBe('low');
    const master = q('#set-master');
    master.value = '0.35';
    master.dispatchEvent(new Event('input', { bubbles: true }));
    expect(store.get().masterVolume).toBe(0.35);
    expect(q('#set-master-value').textContent).toBe('35%');
    const music = q('#set-music');
    music.value = '0.2';
    music.dispatchEvent(new Event('input', { bubbles: true }));
    expect(store.get().musicVolume).toBe(0.2);
    expect(q('#set-music-value').textContent).toBe('20%');
    const sfx = q('#set-sfx');
    sfx.value = '1';
    sfx.dispatchEvent(new Event('input', { bubbles: true }));
    expect(store.get().sfxVolume).toBe(1);
    expect(q('#set-sfx-value').textContent).toBe('100%');
    const sound = q('#set-sound');
    sound.checked = false;
    sound.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.get().soundEnabled).toBe(false);
    const vibration = q('#set-vibration');
    vibration.checked = false;
    vibration.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.get().vibrationEnabled).toBe(false);
    // persisted ("restart")
    expect(createSettingsStore(storage).get()).toMatchObject({
      masterVolume: 0.35,
      soundEnabled: false,
      vibrationEnabled: false,
      animationIntensity: 'low',
    });
    panel.dispose();
  });

  test('reset asks for confirmation, restores defaults, and cancellation changes nothing', async () => {
    const { panel, store } = setup();
    panel.open();
    store.update({ spinDurationMs: 5000, masterVolume: 0.1 });
    q('#btn-settings-reset').click(); // confirm dialog now open
    expect(q('#dialog-confirm').hasAttribute('open')).toBe(true);
    q('#btn-confirm-cancel').click();
    await Promise.resolve();
    expect(store.get().spinDurationMs).toBe(5000);
    q('#btn-settings-reset').click();
    q('#btn-confirm-ok').click();
    await new Promise((r) => setTimeout(r, 0));
    expect(store.get()).toEqual({ ...DEFAULT_SETTINGS });
    expect(q('[data-testid="duration-option"][data-ms="15000"]').getAttribute('aria-pressed')).toBe('true');
    expect(q('#set-master').value).toBe('0.8');
    panel.dispose();
  });

  test('fullscreen button calls callback; close button, Escape and canOpen guard work; dispose unsubscribes', () => {
    let allowed = true;
    const { panel, onToggleFullscreen, store, dialog } = setup({ canOpen: () => allowed });
    panel.open();
    q('[data-testid="settings-fullscreen"]').click();
    expect(onToggleFullscreen).toHaveBeenCalledTimes(1);
    q('[data-testid="settings-done"]').click();
    expect(dialog.hasAttribute('open')).toBe(false);
    allowed = false;
    expect(panel.open()).toBe(false);
    expect(dialog.hasAttribute('open')).toBe(false);
    allowed = true;
    panel.open();
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(dialog.hasAttribute('open')).toBe(false);
    panel.open();
    panel.dispose();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(() => store.update({ masterVolume: 0.2 })).not.toThrow();
    expect(() => panel.dispose()).not.toThrow();
  });

  test('close control, backdrop click and inert fallback without dialog', () => {
    const { panel, dialog, store } = setup();
    panel.open();
    q('[data-testid="settings-close"]').click();
    expect(dialog.hasAttribute('open')).toBe(false);
    panel.open();
    dialog.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(dialog.hasAttribute('open')).toBe(false);
    // refresh reflects a store change even when invoked directly
    store.update({ spinDurationMs: 20000 });
    panel.refresh();
    expect(q('[data-testid="duration-option"][data-ms="20000"]').getAttribute('aria-pressed')).toBe('true');
    panel.dispose();

    const inert = createSettingsPanel({ dialog: null, store: null, confirm: null });
    expect(inert.open()).toBe(false);
    expect(() => {
      inert.close();
      inert.refresh();
      inert.dispose();
    }).not.toThrow();
  });
});
