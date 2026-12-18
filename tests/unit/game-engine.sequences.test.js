// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { ANIMATION_INTENSITIES, SPIN_DURATIONS, TAU } from '../../src/js/constants.js';
import { createSpinEasing, normalizeAngle, segmentIndexAtPointer } from '../../src/js/wheel-math.js';
import { createGameEngine } from '../../src/js/game-engine.js';

function makeScheduler(start = 0) {
  let time = start;
  let nextId = 1;
  const queue = new Map();
  return {
    now: () => time,
    raf: (cb) => {
      const id = nextId++;
      queue.set(id, cb);
      return id;
    },
    caf: (id) => {
      queue.delete(id);
    },
    step(ms) {
      time += ms;
      const batch = [...queue.values()];
      queue.clear();
      batch.forEach((cb) => cb(time));
    },
    pending: () => queue.size,
  };
}
function makeEngine(callbacks = {}) {
  const scheduler = makeScheduler(500);
  const engine = createGameEngine({
    easing: createSpinEasing(),
    now: scheduler.now,
    raf: scheduler.raf,
    caf: scheduler.caf,
    ...callbacks,
  });
  return { engine, scheduler };
}
function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled(rng, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function rngPrizes(rng, count) {
  const set = new Set();
  while (set.size < count) set.add(1 + Math.floor(rng() * 9_999_999));
  return shuffled(rng, [...set]);
}

describe('randomized consecutive spin sequences', () => {
  test('500 spins always land on the lowest prize, start from the previous rest angle, and leave no pending frames', () => {
    const rng = mulberry32(0xc0ffee);
    const { engine, scheduler } = makeEngine();
    let previousRotation = engine.getRotation();
    for (let i = 0; i < 500; i += 1) {
      const count = 2 + Math.floor(rng() * 15);
      const prizes = rngPrizes(rng, count);
      const durationMs = SPIN_DURATIONS[Math.floor(rng() * SPIN_DURATIONS.length)];
      const intensity = ANIMATION_INTENSITIES[Math.floor(rng() * ANIMATION_INTENSITIES.length)];
      const reducedMotion = rng() < 0.1;
      const res = engine.spin({ prizes, durationMs, intensity, reducedMotion });
      expect(res.accepted, `spin ${i}`).toBe(true);
      expect(res.plan.rotationStart, `spin ${i}`).toBe(previousRotation);
      const step = 25;
      const effective = reducedMotion ? Math.min(durationMs, 1500) : durationMs;
      let elapsed = 0;
      while (engine.isSpinning() && elapsed < effective + 1000) {
        scheduler.step(step);
        elapsed += step;
      }
      expect(engine.isSpinning(), `spin ${i}`).toBe(false);
      const result = engine.getLastResult();
      const expectedIndex = prizes.indexOf(Math.min(...prizes));
      expect(result.winnerIndex, `spin ${i}`).toBe(expectedIndex);
      expect(result.winnerAmount, `spin ${i}`).toBe(Math.min(...prizes));
      expect(segmentIndexAtPointer(result.rotation, count), `spin ${i}`).toBe(expectedIndex);
      expect(result.rotation, `spin ${i}`).toBe(normalizeAngle(result.plan.targetRotation));
      expect(engine.getRotation(), `spin ${i}`).toBe(result.rotation);
      expect(scheduler.pending(), `spin ${i}`).toBe(0);
      previousRotation = result.rotation;
    }
  });
});

describe('engine edge cases', () => {
  test('repeated concurrent spin requests are rejected while the first plan completes untouched', () => {
    const starts = [];
    const completes = [];
    const { engine, scheduler } = makeEngine({
      onStart: (e) => starts.push(e),
      onComplete: (r) => completes.push(r),
    });
    const first = engine.spin({ prizes: [100, 200, 300, 400], durationMs: 5000, intensity: 'high' });
    expect(first.accepted).toBe(true);
    for (let i = 0; i < 5; i += 1) {
      expect(engine.spin({ prizes: [1, 2, 3, 4, 5, 6, 7, 8], durationMs: 10000, intensity: 'low' })).toEqual({
        accepted: false,
        reason: 'already-spinning',
      });
    }
    expect(starts).toHaveLength(1);
    scheduler.step(5000);
    expect(completes).toHaveLength(1);
    expect(completes[0].winnerAmount).toBe(100);
    expect(completes[0].segmentCount).toBe(4);
  });

  test('a huge late frame completes at the exact target with the original winner', () => {
    const { engine, scheduler } = makeEngine();
    const res = engine.spin({ prizes: [900, 200, 50, 700, 1000], durationMs: 15000 });
    scheduler.step(100);
    scheduler.step(3_600_000);
    expect(engine.isSpinning()).toBe(false);
    const result = engine.getLastResult();
    expect(result.winnerAmount).toBe(50);
    expect(result.winnerIndex).toBe(2);
    expect(result.rotation).toBe(normalizeAngle(res.plan.targetRotation));
    expect(segmentIndexAtPointer(result.rotation, 5)).toBe(2);
    expect(scheduler.pending()).toBe(0);
  });

  test('reduced motion never extends beyond 1500 ms while keeping the winner', () => {
    for (const durationMs of SPIN_DURATIONS) {
      const { engine, scheduler } = makeEngine();
      engine.spin({ prizes: [300, 700, 100], durationMs, reducedMotion: true, intensity: 'high' });
      const expected = Math.min(durationMs, 1500);
      scheduler.step(expected - 1);
      expect(engine.isSpinning()).toBe(true);
      scheduler.step(1);
      expect(engine.isSpinning()).toBe(false);
      const result = engine.getLastResult();
      expect(result.durationMs).toBe(expected);
      expect(result.configuredDurationMs).toBe(durationMs);
      expect(result.turns).toBe(2);
      expect(result.winnerIndex).toBe(2);
      expect(result.rotation).toBe(normalizeAngle(result.plan.targetRotation));
    }
  });

  test('dispose during a spin cancels rAF, emits one cancel, and later ticks/callbacks are silent', () => {
    const events = { frame: vi.fn(), complete: vi.fn(), cancel: vi.fn() };
    const { engine, scheduler } = makeEngine({
      onFrame: events.frame,
      onComplete: events.complete,
      onCancel: events.cancel,
    });
    engine.spin({ prizes: [100, 200], durationMs: 5000 });
    scheduler.step(16);
    engine.dispose();
    engine.dispose();
    expect(events.cancel).toHaveBeenCalledTimes(1);
    expect(scheduler.pending()).toBe(0);
    const frameCalls = events.frame.mock.calls.length;
    scheduler.step(10000);
    expect(events.frame.mock.calls.length).toBe(frameCalls);
    expect(events.complete).not.toHaveBeenCalled();
  });

  test('resting rotation normalized target is reachable and continues to satisfy the pointer invariant at TAU boundaries', () => {
    const { engine, scheduler } = makeEngine();
    engine.setRotation(-1e-9);
    engine.spin({ prizes: [500, 300, 100, 700], durationMs: 5000 });
    scheduler.step(5000);
    const result = engine.getLastResult();
    expect(result.rotation).toBeGreaterThanOrEqual(0);
    expect(result.rotation).toBeLessThan(TAU);
    // rotation is the normalized target; rotationRaw keeps every full turn
    expect(normalizeAngle(result.rotation - result.rotationRaw)).toBeCloseTo(0, 9);
    expect(segmentIndexAtPointer(result.rotation, 4)).toBe(2);
    expect(result.plan.totalDistance).toBeGreaterThan(0);
  });
});
