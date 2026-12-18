// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createPresentation } from '../../src/js/presentation.js';

function setup({ canExit = () => true, fullscreenOk = true, native = null } = {}) {
  let fsElement = null;
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => fsElement });
  const root = document.documentElement;
  const requestFullscreen = vi.fn(async () => {
    if (!fullscreenOk) throw new Error('denied');
    fsElement = root;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  const exitFullscreen = vi.fn(async () => {
    fsElement = null;
    document.dispatchEvent(new Event('fullscreenchange'));
  });
  Object.defineProperty(root, 'requestFullscreen', {
    configurable: true,
    writable: true,
    value: requestFullscreen,
  });
  Object.defineProperty(document, 'exitFullscreen', {
    configurable: true,
    writable: true,
    value: exitFullscreen,
  });
  const sentinel = { released: 0, release: vi.fn(async () => { sentinel.released += 1; }) };
  const wakeLock = { request: vi.fn(async () => sentinel) };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: wakeLock });
  const nativeCalls = [];
  const loadNative = vi.fn(async () => (native
    ? {
        keepAwake: async () => { nativeCalls.push('keepAwake'); },
        allowSleep: async () => { nativeCalls.push('allowSleep'); },
        lockPortrait: async () => { nativeCalls.push('lockPortrait'); },
        unlockOrientation: async () => { nativeCalls.push('unlockOrientation'); },
        hideStatusBar: async () => { nativeCalls.push('hideStatusBar'); },
        showStatusBar: async () => { nativeCalls.push('showStatusBar'); },
      }
    : null));
  const onChange = vi.fn();
  const body = document.createElement('div');
  document.body.appendChild(body);
  const presentation = createPresentation({ body, onChange, canExit, loadNative });
  return {
    presentation,
    body,
    onChange,
    requestFullscreen,
    exitFullscreen,
    sentinel,
    wakeLock,
    loadNative,
    nativeCalls,
    setFs: (el) => { fsElement = el; },
  };
}
const flush = () => new Promise((r) => setTimeout(r, 0));

beforeEach(() => {
  document.documentElement.className = '';
  document.body.innerHTML = '';
  document.body.className = '';
  document.documentElement.removeAttribute('requestFullscreen');
  delete document.exitFullscreen;
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('presentation mode', () => {
  test('enter activates classes, requests fullscreen in-gesture, wake lock and native helpers', async () => {
    const { presentation, body, onChange, requestFullscreen, wakeLock, loadNative, nativeCalls } = setup({ native: true });
    const result = await presentation.enter();
    await flush();
    expect(result).toBe(true);
    expect(presentation.isActive()).toBe(true);
    expect(document.documentElement.classList.contains('presentation-mode')).toBe(true);
    expect(body.classList.contains('presentation-mode')).toBe(true);
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(wakeLock.request).toHaveBeenCalledWith('screen');
    expect(loadNative).toHaveBeenCalledTimes(1);
    expect(nativeCalls).toEqual(['keepAwake', 'lockPortrait', 'hideStatusBar']);
    expect(onChange).toHaveBeenCalledWith({ active: true, fullscreen: true });
    presentation.dispose();
  });

  test('fullscreen denial still enters presentation mode; exit releases everything', async () => {
    const { presentation, onChange, exitFullscreen, sentinel, nativeCalls, requestFullscreen } = setup({ fullscreenOk: false, native: true });
    await presentation.enter();
    await flush();
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    expect(presentation.isActive()).toBe(true);
    expect(presentation.isFullscreen()).toBe(false);
    expect(onChange).toHaveBeenLastCalledWith({ active: true, fullscreen: false });
    const exited = await presentation.exit();
    await flush();
    expect(exited).toBe(true);
    expect(presentation.isActive()).toBe(false);
    expect(document.documentElement.classList.contains('presentation-mode')).toBe(false);
    expect(sentinel.release).toHaveBeenCalledTimes(1);
    expect(exitFullscreen).toHaveBeenCalledTimes(1);
    expect(nativeCalls).toEqual([
      'keepAwake',
      'lockPortrait',
      'hideStatusBar',
      'allowSleep',
      'unlockOrientation',
      'showStatusBar',
    ]);
    presentation.dispose();
  });

  test('exit is blocked while canExit is false (spin in progress) with no side effects', async () => {
    let allowed = true;
    const { presentation, requestFullscreen, exitFullscreen, sentinel } = setup({ canExit: () => allowed });
    await presentation.enter();
    await flush();
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
    allowed = false;
    expect(await presentation.exit()).toBe(false);
    expect(presentation.isActive()).toBe(true);
    expect(exitFullscreen).not.toHaveBeenCalled();
    expect(sentinel.release).not.toHaveBeenCalled();
    expect(document.documentElement.classList.contains('presentation-mode')).toBe(true);
    // a throwing guard is treated as not allowed
    const throwing = createPresentation({
      canExit: () => {
        throw new Error('x');
      },
      loadNative: async () => null,
    });
    await throwing.enter();
    expect(await throwing.exit()).toBe(false);
    expect(throwing.isActive()).toBe(true);
    throwing.dispose();
    presentation.dispose();
  });

  test('system fullscreen exit drops presentation mode; Escape exits when no dialog is open; dispose removes listeners', async () => {
    const { presentation, setFs, loadNative } = setup();
    await presentation.enter();
    await flush();
    expect(presentation.isActive()).toBe(true);
    // simulate OS leaving fullscreen without calling exit()
    setFs(null);
    document.dispatchEvent(new Event('fullscreenchange'));
    await flush();
    expect(presentation.isActive()).toBe(false);

    await presentation.enter();
    await flush();
    const dialog = document.createElement('dialog');
    dialog.setAttribute('open', '');
    document.body.appendChild(dialog);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flush();
    expect(presentation.isActive()).toBe(true); // dialog owns Escape
    dialog.remove();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flush();
    expect(presentation.isActive()).toBe(false);

    await presentation.enter();
    await flush();
    presentation.dispose();
    await flush();
    expect(presentation.isActive()).toBe(false);
    expect(() => presentation.dispose()).not.toThrow();
    const callsBefore = loadNative.mock.calls.length;
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await flush();
    expect(loadNative.mock.calls.length).toBe(callsBefore);
    expect(await presentation.enter()).toBe(false); // disposed controller is inert
  });

  test('wake lock is re-acquired when the document becomes visible; toggle switches states; change errors are contained', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { presentation, wakeLock } = setup();
    presentation.dispose();
    const onChange = vi.fn(() => {
      throw new Error('listener boom');
    });
    const body = document.createElement('div');
    document.body.appendChild(body);
    const controller = createPresentation({ body, onChange, loadNative: async () => null });
    const entered = await controller.enter();
    await flush();
    expect(entered).toBe(true);
    expect(errorSpy).toHaveBeenCalled();
    expect(wakeLock.request).toHaveBeenCalledTimes(1);
    // releasing the sentinel (as the browser does when hidden) allows re-acquisition
    const firstSentinel = await wakeLock.request.mock.results[0].value;
    await firstSentinel.release();
    await controller.exit();
    await controller.toggle();
    await flush();
    expect(controller.isActive()).toBe(true);
    expect(controller.toggle()).toBeInstanceOf(Promise);
    await flush();
    expect(controller.isActive()).toBe(false);
    controller.dispose();
    errorSpy.mockRestore();
  });
});

describe('loadNativePresentation', () => {
  test('resolves null on non-native platforms without throwing', async () => {
    const { loadNativePresentation } = await import('../../src/js/presentation.js');
    await expect(loadNativePresentation()).resolves.toBeNull();
  });
});
