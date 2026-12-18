// @vitest-environment jsdom
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { clampDpr, createWheelRenderer, pickSegmentStyle } from '../../src/js/wheel.js';

function makeStubContext() {
  const texts = [];
  const gradient = { addColorStop() {} };
  const target = {
    texts,
    measureText: (t) => ({ width: String(t).length * 9 }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    fillText: (t) => {
      texts.push(String(t));
    },
  };
  return new Proxy(target, {
    get(obj, prop) {
      return prop in obj ? obj[prop] : () => {};
    },
    set(obj, prop, value) {
      obj[prop] = value;
      return true;
    },
  });
}

beforeEach(() => {
  HTMLCanvasElement.prototype.getContext = vi.fn(function getContext() {
    return makeStubContext();
  });
  HTMLCanvasElement.prototype.getBoundingClientRect = () => ({
    width: 400,
    height: 400,
    top: 0,
    left: 0,
    right: 400,
    bottom: 400,
  });
});

describe('pure helpers', () => {
  test('clampDpr caps at 2 and tolerates bad input', () => {
    expect(clampDpr(3)).toBe(2);
    expect(clampDpr(1.5)).toBe(1.5);
    expect(clampDpr(0)).toBe(1);
    expect(clampDpr(NaN)).toBe(1);
    expect(clampDpr(undefined)).toBe(1);
    expect(clampDpr(-2)).toBe(1);
    expect(clampDpr(Infinity)).toBe(1);
  });

  test('adjacent and wrap-around segments never share a fill for any count 2..16', () => {
    for (let count = 2; count <= 16; count += 1) {
      for (let i = 0; i < count; i += 1) {
        const current = pickSegmentStyle(i, count);
        const next = pickSegmentStyle((i + 1) % count, count);
        expect(current.fill).not.toBe(next.fill);
        expect(current.text).not.toBe(current.fill);
      }
    }
  });
});

describe('renderer', () => {
  test('inert without a 2D context and validates setters', () => {
    const canvas = document.createElement('canvas');
    canvas.getContext = () => null;
    const renderer = createWheelRenderer(canvas);
    expect(() => {
      renderer.resize();
      renderer.setPrizes([100, 200]);
      renderer.setHighlight(0);
      renderer.setRotation(1.2);
      renderer.render();
      renderer.nudgePointer(1);
      renderer.destroy();
      renderer.destroy();
    }).not.toThrow();
    expect(() => renderer.setPrizes([])).toThrow(TypeError);
    expect(() => renderer.setRotation(NaN)).toThrow(TypeError);
    expect(() => renderer.setHighlight(2)).toThrow(RangeError);
    expect(renderer.resize()).toBe(false);
  });

  test('sizes backing store by DPR, builds layers, renders labels and handles highlight/setters', () => {
    Object.defineProperty(window, 'devicePixelRatio', { value: 3, configurable: true });
    const canvas = document.createElement('canvas');
    document.body.appendChild(canvas);
    const renderer = createWheelRenderer(canvas);
    expect(renderer.resize()).toBe(true);
    expect(canvas.width).toBe(800); // 400 CSS px * clamped DPR 2
    expect(canvas.height).toBe(800);
    expect(renderer.resize()).toBe(false); // unchanged size

    renderer.setPrizes([100, 200, 300, 500, 1000, 2000]);
    renderer.setHighlight(0);
    renderer.setRotation(Math.PI / 3);
    renderer.render();
    expect(() => renderer.setHighlight(99)).toThrow(RangeError);
    expect(() => renderer.setHighlight(1.5)).toThrow(RangeError);
    expect(() => renderer.setPrizes([])).toThrow(TypeError);
    expect(() => renderer.setPrizes([100, 'x'])).toThrow(TypeError);
    renderer.setHighlight(null);
    renderer.setPrizes([500, 100]);
    renderer.setHighlight(1);

    const pointer = document.createElement('div');
    pointer.animate = vi.fn(() => ({ cancel: vi.fn() }));
    const renderer2 = createWheelRenderer(document.createElement('canvas'), { pointerEl: pointer });
    renderer2.resize();
    renderer2.nudgePointer(0.8);
    renderer2.nudgePointer(1);
    expect(pointer.animate).toHaveBeenCalledTimes(2);
    const frames = pointer.animate.mock.calls[0][0];
    expect(frames[0].transform).toContain('translateX(-50%)');
    expect(frames.at(-1).transform).toContain('rotate(0deg)');

    renderer.destroy();
    renderer2.destroy();
    expect(() => renderer.setRotation(2)).not.toThrow(); // destroyed renderer is inert
  });

  test('bakes peso labels and hub emblem once into the offscreen layer and supports empty prizes', () => {
    const contexts = [];
    HTMLCanvasElement.prototype.getContext = vi.fn(function getContext() {
      const c = makeStubContext();
      contexts.push(c);
      return c;
    });
    const canvas = document.createElement('canvas');
    const renderer = createWheelRenderer(canvas);
    renderer.setPrizes([100, 200, 300, 500, 1000, 2000]);
    renderer.resize();
    const layerCtx = contexts.at(-1);
    expect(layerCtx.texts).toContain('₱100');
    expect(layerCtx.texts).toContain('₱2,000');
    expect(layerCtx.texts).toContain('RNN');
    expect(layerCtx.texts).toContain('ROLETA');
    const textCount = layerCtx.texts.length;
    renderer.setRotation(1.25);
    renderer.render();
    renderer.setHighlight(0);
    renderer.render();
    expect(layerCtx.texts.length).toBe(textCount); // no per-frame text drawing
    expect(() => {
      renderer.setPrizes([1, 2]);
      renderer.setHighlight(1);
      renderer.setHighlight(null);
    }).not.toThrow();
    renderer.setPrizes([9_999_999, 100]);
    renderer.resize();
    renderer.destroy();
  });

  test('handles zero-size layout, preview use without pointer, and repeated rebuilds', () => {
    const originalRect = HTMLCanvasElement.prototype.getBoundingClientRect;
    HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ width: 0, height: 0 });
    const renderer = createWheelRenderer(document.createElement('canvas'));
    expect(renderer.resize()).toBe(false);
    HTMLCanvasElement.prototype.getBoundingClientRect = originalRect;
    expect(renderer.resize()).toBe(true);
    renderer.setPrizes([100, 200, 300]);
    renderer.nudgePointer(1); // no pointer element, no throw
    HTMLCanvasElement.prototype.getBoundingClientRect = () => ({ width: 300, height: 300 });
    expect(renderer.resize()).toBe(true);
    renderer.destroy();
  });

  test('nudgePointer clamps strength and tolerates throwing animate', () => {
    const pointer = { animate: vi.fn(() => ({ cancel: vi.fn() })) };
    const canvas = document.createElement('canvas');
    const renderer = createWheelRenderer(canvas, { pointerEl: pointer });
    renderer.nudgePointer(99);
    expect(pointer.animate).toHaveBeenCalledTimes(1);
    expect(pointer.animate.mock.calls[0][0][1].transform).toContain('rotate(-11deg)');
    pointer.animate = vi.fn(() => {
      throw new Error('unsupported');
    });
    expect(() => renderer.nudgePointer(0.5)).not.toThrow();
    renderer.destroy();
  });
});
