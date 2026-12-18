import { describe, expect, test, vi } from 'vitest';
import { DEFAULT_PRIZES, SPIN_DURATIONS, TAU } from '../../src/js/constants.js';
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

function makeEngine(overrides = {}) {
  const scheduler = makeScheduler(1000);
  const events = { start: [], frame: [], phase: [], tick: [], complete: [], cancel: [] };
  const engine = createGameEngine({
    easing: createSpinEasing(),
    now: scheduler.now,
    raf: scheduler.raf,
    caf: scheduler.caf,
    onStart: (e) => events.start.push(e),
    onFrame: (e) => events.frame.push(e),
    onPhase: (p) => events.phase.push(p),
    onTick: (e) => events.tick.push(e),
    onComplete: (r) => events.complete.push(r),
    onCancel: (e) => events.cancel.push(e),
    ...overrides,
  });
  return { engine, scheduler, events };
}

describe('spin lifecycle', () => {
  test('default prizes complete at exactly the selected duration with ₱100 under the pointer', () => {
    const { engine, scheduler, events } = makeEngine();
    const res = engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 15000, intensity: 'high' });
    expect(res.accepted).toBe(true);
    expect(engine.isSpinning()).toBe(true);
    expect(engine.getPhase()).toBe('accelerating');
    for (let t = 0; t < 14900; t += 100) scheduler.step(100); // t = 14900 ms elapsed
    expect(engine.isSpinning()).toBe(true);
    scheduler.step(90); // elapsed 14990 ms
    expect(engine.isSpinning()).toBe(true);
    expect(events.complete).toHaveLength(0);
    scheduler.step(10); // elapsed 15000 exactly
    expect(engine.isSpinning()).toBe(false);
    expect(engine.getPhase()).toBe('landed');
    expect(events.complete).toHaveLength(1);
    const result = engine.getLastResult();
    expect(result).toBe(events.complete[0]);
    expect(result.winnerIndex).toBe(0);
    expect(result.winnerAmount).toBe(100);
    expect(result.durationMs).toBe(15000);
    expect(result.rotation).toBe(engine.getRotation());
    expect(segmentIndexAtPointer(result.rotation, DEFAULT_PRIZES.length)).toBe(0);
    expect(result.rotationRaw).toBe(result.plan.targetRotation);
    // every reported frame moves forward and never exceeds the target
    let prev = result.plan.rotationStart;
    for (const f of events.frame) {
      expect(f.rotation).toBeGreaterThanOrEqual(prev);
      expect(f.rotation).toBeLessThanOrEqual(result.plan.targetRotation + 1e-9);
      prev = f.rotation;
    }
    expect([...new Set(events.phase)]).toEqual([
      'accelerating',
      'cruising',
      'decelerating',
      'near-stop',
      'landed',
    ]);
    expect(scheduler.pending()).toBe(0);
  });

  test('prevents simultaneous spins and continues from the resting rotation', () => {
    const { engine, scheduler, events } = makeEngine();
    const first = engine.spin({ prizes: [500, 100, 200, 300], durationMs: 5000 });
    expect(first.accepted).toBe(true);
    expect(engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 5000 })).toEqual({
      accepted: false,
      reason: 'already-spinning',
    });
    expect(events.start).toHaveLength(1);
    scheduler.step(5000);
    const r1 = engine.getLastResult();
    expect(r1.winnerIndex).toBe(1);
    expect(r1.winnerAmount).toBe(100);
    expect(segmentIndexAtPointer(r1.rotation, 4)).toBe(1);

    const second = engine.spin({ prizes: [500, 50, 100, 2000], durationMs: 5000 });
    expect(second.accepted).toBe(true);
    expect(second.plan.rotationStart).toBe(r1.rotation);
    scheduler.step(5000);
    const r2 = engine.getLastResult();
    expect(r2.winnerAmount).toBe(50);
    expect(r2.winnerIndex).toBe(1);
    expect(segmentIndexAtPointer(r2.rotation, 4)).toBe(1);
    expect(r2.rotation).not.toBe(r1.rotation);
  });

  test('lands on the lowest at any position and never hardcodes a winner', () => {
    const { engine, scheduler } = makeEngine();
    const cases = [
      { prizes: DEFAULT_PRIZES, index: 0, amount: 100 },
      { prizes: [5000, 2000, 700, 300], index: 3, amount: 300 },
      { prizes: [900, 800, 700, 600, 500, 400, 50, 300], index: 6, amount: 50 },
      { prizes: [2000, 10], index: 1, amount: 10 },
    ];
    for (const c of cases) {
      expect(engine.spin({ prizes: c.prizes, durationMs: 5000 }).accepted).toBe(true);
      scheduler.step(5000);
      const r = engine.getLastResult();
      expect(r.winnerIndex).toBe(c.index);
      expect(r.winnerAmount).toBe(c.amount);
      expect(segmentIndexAtPointer(r.rotation, c.prizes.length)).toBe(c.index);
      expect(c.prizes[segmentIndexAtPointer(engine.getRotation(), c.prizes.length)]).toBe(c.amount);
    }
  });

  test('emits throttled pointer ticks that slow toward the end', () => {
    const { engine, scheduler, events } = makeEngine();
    engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 15000, intensity: 'high' });
    for (let i = 0; i < 1500; i += 1) scheduler.step(10);
    expect(events.tick.length).toBeGreaterThan(60);
    expect(events.tick.length).toBeLessThan(events.tick.at(-1).crossings + 1); // coalesced per frame
    const maxStrength = Math.max(...events.tick.map((t) => t.strength));
    expect(maxStrength).toBeGreaterThan(0.8);
    expect(events.tick.at(-1).strength).toBeLessThan(maxStrength * 0.5);
    for (let i = 1; i < events.tick.length; i += 1) {
      expect(events.tick[i].crossings).toBeGreaterThan(events.tick[i - 1].crossings);
    }
    expect(events.tick.every((t) => t.crossings > 0 && t.strength >= 0 && t.strength <= 1)).toBe(true);
  });
});

describe('durations, reduced motion and guards', () => {
  test.each(SPIN_DURATIONS)('duration %i ms completes exactly at its deadline', (durationMs) => {
    const { engine, scheduler } = makeEngine();
    expect(engine.spin({ prizes: DEFAULT_PRIZES, durationMs }).accepted).toBe(true);
    scheduler.step(durationMs - 1);
    expect(engine.isSpinning()).toBe(true);
    scheduler.step(1);
    expect(engine.isSpinning()).toBe(false);
    const result = engine.getLastResult();
    expect(result.durationMs).toBe(durationMs);
    expect(engine.getRotation()).toBe(result.rotation);
    expect(segmentIndexAtPointer(engine.getRotation(), DEFAULT_PRIZES.length)).toBe(0);
  });

  test('reduced motion keeps the winner but shortens motion to ≤1500 ms and 2 turns', () => {
    const { engine, scheduler, events } = makeEngine();
    const res = engine.spin({ prizes: [300, 100, 200], durationMs: 30000, reducedMotion: true });
    expect(res.plan.durationMs).toBe(1500);
    expect(res.plan.turns).toBe(2);
    scheduler.step(1499);
    expect(engine.isSpinning()).toBe(true);
    scheduler.step(1);
    const result = engine.getLastResult();
    expect(result.winnerAmount).toBe(100);
    expect(result.winnerIndex).toBe(1);
    expect(result.reducedMotion).toBe(true);
    expect(result.configuredDurationMs).toBe(30000);
    expect(segmentIndexAtPointer(result.rotation, 3)).toBe(1);
    expect(events.complete).toHaveLength(1);
  });

  test('reduced motion does not lengthen a short configured duration', () => {
    const { engine, scheduler } = makeEngine();
    const res = engine.spin({ prizes: [300, 100, 200], durationMs: 1000, reducedMotion: true });
    expect(res.plan.durationMs).toBe(1000);
    expect(res.plan.turns).toBe(2);
    scheduler.step(1000);
    expect(engine.getLastResult().winnerAmount).toBe(100);
    expect(engine.getLastResult().winnerIndex).toBe(1);
    expect(engine.getLastResult().reducedMotion).toBe(true);
    expect(engine.getLastResult().durationMs).toBe(1000);
  });

  test('late frame after a long pause still completes deterministically at the target', () => {
    const { engine, scheduler } = makeEngine();
    engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 15000 });
    scheduler.step(16);
    scheduler.step(600000); // tab hidden for 10 minutes
    expect(engine.isSpinning()).toBe(false);
    const r = engine.getLastResult();
    expect(segmentIndexAtPointer(r.rotation, 6)).toBe(0);
    expect(r.rotation).toBe(normalizeAngle(r.plan.targetRotation));
    expect(TAU).toBeGreaterThan(0);
  });

  test('rejects invalid requests without changing state; setRotation only when idle', () => {
    const { engine, scheduler } = makeEngine();
    expect(engine.spin({ prizes: [], durationMs: 5000 })).toEqual({
      accepted: false,
      reason: 'invalid-prizes',
    });
    expect(engine.spin({ prizes: [100, NaN], durationMs: 5000 })).toEqual({
      accepted: false,
      reason: 'invalid-prizes',
    });
    expect(engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 0 })).toEqual({
      accepted: false,
      reason: 'invalid-duration',
    });
    expect(engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 5000, intensity: 'ultra' })).toEqual({
      accepted: false,
      reason: 'invalid-intensity',
    });
    expect(engine.isSpinning()).toBe(false);
    expect(engine.getLastResult()).toBeNull();
    expect(engine.setRotation(1.25)).toBe(true);
    expect(engine.getRotation()).toBe(1.25);
    expect(engine.setRotation(NaN)).toBe(false);
    engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 5000 });
    expect(engine.setRotation(2)).toBe(false);
    expect(engine.getRotation()).toBe(1.25);
    scheduler.step(5000);
    expect(engine.setRotation(0)).toBe(true);
  });

  test('spin without a request is rejected as invalid and starts cleanly from zero otherwise', () => {
    const { engine, scheduler } = makeEngine();
    expect(engine.spin()).toEqual({ accepted: false, reason: 'invalid-prizes' });
    expect(engine.spin({ prizes: DEFAULT_PRIZES })).toMatchObject({ accepted: true });
    scheduler.step(15000);
    expect(engine.getLastResult().winnerAmount).toBe(100);
  });

  test('dispose cancels the pending frame and silences every callback', () => {
    const { engine, scheduler, events } = makeEngine();
    engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 5000 });
    scheduler.step(1000);
    const framesBefore = events.frame.length;
    engine.dispose();
    expect(engine.isSpinning()).toBe(false);
    expect(events.cancel).toHaveLength(1);
    expect(events.cancel[0].reason).toBe('disposed');
    expect(scheduler.pending()).toBe(0);
    scheduler.step(10000);
    expect(events.frame.length).toBe(framesBefore);
    expect(events.complete).toHaveLength(0);
    expect(engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 5000 })).toEqual({
      accepted: false,
      reason: 'disposed',
    });
    expect(() => engine.dispose()).not.toThrow();
  });

  test('a throwing callback does not freeze the engine', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { engine, scheduler } = makeEngine({
      onFrame: () => {
        throw new Error('boom');
      },
    });
    expect(engine.spin({ prizes: DEFAULT_PRIZES, durationMs: 5000 }).accepted).toBe(true);
    scheduler.step(5000);
    expect(engine.isSpinning()).toBe(false);
    expect(engine.getLastResult().winnerAmount).toBe(100);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  test('result is frozen and state is complete before onComplete fires', () => {
    let observed = null;
    const { engine, scheduler } = makeEngine({
      onComplete: (result) => {
        observed = {
          resultFrozen: Object.isFrozen(result),
          spinning: engine.isSpinning(),
          rotationMatches: engine.getRotation() === result.rotation,
        };
      },
    });
    engine.spin({ prizes: [200, 50, 100], durationMs: 5000 });
    scheduler.step(5000);
    expect(observed).toEqual({ resultFrozen: true, spinning: false, rotationMatches: true });
    expect(Object.isFrozen(engine.getLastResult())).toBe(true);
  });
});
