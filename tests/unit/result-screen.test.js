// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createConfetti } from '../../src/js/confetti.js';
import { createResultPanel } from '../../src/js/panels/result-screen.js';

function fakeCtx() {
  const calls = { fillRect: 0, clearRect: 0, fill: 0 };
  const target = {
    calls,
    setTransform() {},
    clearRect() {
      calls.clearRect += 1;
    },
    fillRect() {
      calls.fillRect += 1;
    },
    fill() {
      calls.fill += 1;
    },
    beginPath() {},
    arc() {},
    save() {},
    restore() {},
    translate() {},
    rotate() {},
    measureText: () => ({ width: 10 }),
  };
  return new Proxy(target, {
    get: (o, p) => (p in o ? o[p] : () => {}),
    set: (o, p, v) => {
      o[p] = v;
      return true;
    },
  });
}
function stubDialog() {
  return {
    showModal: vi.fn(function () {
      this.setAttribute('open', '');
    }),
    close: vi.fn(function () {
      this.removeAttribute('open');
    }),
  };
}
beforeEach(() => {
  document.body.innerHTML = `<div id="app"></div><dialog id="dialog-result" class="result-dialog"></dialog><canvas id="confetti-canvas" class="confetti-canvas"></canvas><div id="sr-announcer"></div>`;
  HTMLDialogElement.prototype.showModal = stubDialog().showModal;
  HTMLDialogElement.prototype.close = stubDialog().close;
});

describe('confetti', () => {
  function mountCanvas() {
    const canvas = document.getElementById('confetti-canvas');
    const ctx = fakeCtx();
    canvas.getContext = () => ctx;
    return { canvas, ctx };
  }
  test('respects reduced motion and stays inert without 2D context', () => {
    const { canvas, ctx } = mountCanvas();
    const raf = vi.fn(() => 1);
    const confetti = createConfetti(canvas, { raf, caf: vi.fn(), now: () => 0 });
    expect(confetti.burst({ intensity: 'high', reducedMotion: true })).toBe(0);
    expect(raf).not.toHaveBeenCalled();
    expect(ctx.calls.fillRect).toBe(0);
    const bare = document.createElement('canvas');
    bare.getContext = () => null;
    const inert = createConfetti(bare);
    expect(inert.burst({})).toBe(0);
    expect(() => {
      inert.stop();
      inert.dispose();
      inert.dispose();
    }).not.toThrow();
  });
  test('burst schedules frames, draws particles, and auto-stops after its lifetime', () => {
    const { canvas, ctx } = mountCanvas();
    let time = 0;
    let id = 1;
    const queue = new Map();
    const raf = (cb) => {
      const key = id++;
      queue.set(key, cb);
      return key;
    };
    const caf = (key) => queue.delete(key);
    const confetti = createConfetti(canvas, { now: () => time, raf, caf });
    expect(confetti.burst({ intensity: 'high' })).toBe(160);
    expect(queue.size).toBe(1);
    for (let i = 0; i < 5; i += 1) {
      time += 16;
      const batch = [...queue.values()];
      queue.clear();
      batch.forEach((cb) => cb(time));
    }
    expect(ctx.calls.fillRect + ctx.calls.fill).toBeGreaterThan(0);
    // stop mid-flight cancels the pending animation frame
    confetti.stop();
    expect(queue.size).toBe(0);
    expect(confetti.burst({ intensity: 'low' })).toBe(40);
    confetti.dispose();
    expect(queue.size).toBe(0);
  });
  test('medium and unknown intensities map to the documented counts and run to auto-stop', () => {
    const { canvas, ctx } = mountCanvas();
    let time = 0;
    let id = 1;
    const queue = new Map();
    const raf = (cb) => {
      const key = id++;
      queue.set(key, cb);
      return key;
    };
    const caf = (key) => queue.delete(key);
    const confetti = createConfetti(canvas, { now: () => time, raf, caf });
    expect(confetti.burst({ intensity: 'medium' })).toBe(90);
    expect(confetti.burst({ intensity: 'bogus' })).toBe(160);
    // advance time in 50 ms chunks past the 3600 ms lifetime (dt clamps at 50)
    let guard = 0;
    while (queue.size > 0 && guard < 200) {
      time += 50;
      const batch = [...queue.values()];
      queue.clear();
      batch.forEach((cb) => cb(time));
      guard += 1;
    }
    expect(queue.size).toBe(0);
    expect(ctx.calls.clearRect).toBeGreaterThan(0);
    // further frames after stop do nothing
    const before = ctx.calls.fillRect;
    confetti.stop();
    expect(ctx.calls.fillRect).toBe(before);
    confetti.dispose();
    expect(confetti.burst({ intensity: 'high' })).toBe(0);
  });
});

describe('result panel', () => {
  function setup() {
    const dialog = document.getElementById('dialog-result');
    const confetti = { burst: vi.fn(), stop: vi.fn() };
    const onSpinAgain = vi.fn();
    const onBackHome = vi.fn();
    const panel = createResultPanel({ dialog, confetti, onSpinAgain, onBackHome });
    return { dialog, confetti, onSpinAgain, onBackHome, panel };
  }
  test('shows required copy, formats the given amount, triggers confetti and focuses SPIN AGAIN', () => {
    const { dialog, confetti, panel } = setup();
    expect(document.querySelector('#result-title').textContent).toBe('CONGRATULATIONS!');
    expect(document.querySelector('#result-subtitle').textContent).toBe('ANG IYONG NAPILI AY...');
    expect(dialog.contains(document.getElementById('confetti-canvas'))).toBe(true); // top-layer canvas
    expect(panel.show({ amount: 100, intensity: 'high' })).toBe(true);
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(panel.isOpen()).toBe(true);
    expect(document.getElementById('result-amount').textContent).toBe('₱100');
    expect(document.querySelector('.result').classList.contains('is-revealed')).toBe(true);
    expect(confetti.burst).toHaveBeenCalledWith({ intensity: 'high', reducedMotion: false });
    expect(document.getElementById('sr-announcer').textContent).toContain('₱100');
    // SPIN AGAIN has focus
    expect(document.activeElement).toBe(document.getElementById('btn-spin-again'));
    panel.show({ amount: 9999999, intensity: 'low', reducedMotion: true });
    expect(document.getElementById('result-amount').textContent).toBe('₱9,999,999');
    expect(document.getElementById('result-amount').dataset.size).toBe('long');
    expect(confetti.burst).toHaveBeenLastCalledWith({ intensity: 'low', reducedMotion: true });
    expect(() => panel.show({ amount: 0 })).toThrow(RangeError);
    expect(() => panel.show({ amount: NaN })).toThrow(RangeError);
    panel.show({ amount: 1000 });
    expect(document.getElementById('result-amount').dataset.size).toBe('medium');
    panel.show({ amount: 50 });
    expect(document.getElementById('result-amount').dataset.size).toBe('short');
    panel.dispose();
  });
  test('Escape cannot dismiss; SPIN AGAIN and BACK TO HOME hide then invoke callbacks; dispose cleans up', () => {
    const { dialog, confetti, onSpinAgain, onBackHome, panel } = setup();
    panel.show({ amount: 2000 });
    const cancel = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(cancel);
    expect(cancel.defaultPrevented).toBe(true);
    expect(panel.isOpen()).toBe(true);
    document.getElementById('btn-spin-again').click();
    expect(panel.isOpen()).toBe(false);
    expect(confetti.stop).toHaveBeenCalled();
    expect(onSpinAgain).toHaveBeenCalledTimes(1);
    expect(confetti.stop.mock.invocationCallOrder[0]).toBeLessThan(onSpinAgain.mock.invocationCallOrder[0]);
    panel.show({ amount: 500 });
    document.getElementById('btn-back-home').click();
    expect(panel.isOpen()).toBe(false);
    expect(onBackHome).toHaveBeenCalledTimes(1);
    panel.show({ amount: 500 });
    panel.dispose();
    onSpinAgain.mockClear();
    onBackHome.mockClear();
    document.getElementById('btn-spin-again').click();
    document.getElementById('btn-back-home').click();
    expect(onSpinAgain).not.toHaveBeenCalled();
    expect(onBackHome).not.toHaveBeenCalled();
    expect(() => panel.dispose()).not.toThrow();
  });
  test('callback errors are logged and do not leave the overlay open; missing dialog is inert', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    document.body.innerHTML = `<dialog id="dialog-result"></dialog><canvas id="confetti-canvas"></canvas><div id="sr-announcer"></div>`;
    const dialog = document.getElementById('dialog-result');
    const confetti = { burst: vi.fn(), stop: vi.fn() };
    const panel = createResultPanel({
      dialog,
      confetti,
      onSpinAgain: () => {
        throw new Error('boom');
      },
      onBackHome: () => {},
    });
    panel.show({ amount: 100 });
    expect(() => document.getElementById('btn-spin-again').click()).not.toThrow();
    expect(panel.isOpen()).toBe(false);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
    panel.dispose();

    const inert = createResultPanel({ dialog: null, confetti: null });
    expect(inert.show({ amount: 100 })).toBe(false);
    expect(inert.isOpen()).toBe(false);
    expect(() => {
      inert.hide();
      inert.dispose();
    }).not.toThrow();
  });
});
