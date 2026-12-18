import { describe, expect, test } from 'vitest';
import { DEFAULT_PRIZES, POINTER_ANGLE, SPIN_DURATIONS, TAU } from '../../src/js/constants.js';
import {
  computeTargetRotation,
  computeTurns,
  createSpinEasing,
  createSpinPlan,
  findLowestIndex,
  formatPeso,
  normalizeAngle,
  phaseAt,
  rotationAt,
  segmentAngle,
  segmentIndexAtPointer,
  segmentMidLocalAngle,
} from '../../src/js/wheel-math.js';

// Deterministic PRNG for reproducible property tests (never used to pick winners)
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

describe('angles & segments', () => {
  test('normalizeAngle maps into [0, TAU)', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(TAU)).toBe(0);
    expect(normalizeAngle(-TAU)).toBe(0);
    expect(normalizeAngle(-Math.PI / 2)).toBeCloseTo((3 * Math.PI) / 2, 12);
    expect(normalizeAngle(5 * TAU + 1)).toBeCloseTo(1, 12);
    expect(normalizeAngle(-1e-20)).toBeLessThan(TAU);
    expect(() => normalizeAngle(Infinity)).toThrow(TypeError);
    expect(() => normalizeAngle(NaN)).toThrow(TypeError);
  });

  test('segment helpers validate input', () => {
    expect(segmentAngle(4)).toBeCloseTo(Math.PI / 2, 12);
    expect(segmentMidLocalAngle(0, 4)).toBeCloseTo(Math.PI / 4, 12);
    expect(segmentMidLocalAngle(3, 4)).toBeCloseTo((7 * Math.PI) / 4, 12);
    expect(() => segmentAngle(0)).toThrow(RangeError);
    expect(() => segmentAngle(2.5)).toThrow(RangeError);
    expect(() => segmentMidLocalAngle(4, 4)).toThrow(RangeError);
    expect(() => segmentIndexAtPointer(0, 0)).toThrow(RangeError);
  });

  test('segment under pointer for centered segments', () => {
    for (const count of [2, 3, 4, 5, 6, 7, 8, 9, 11, 12, 13, 16]) {
      for (let i = 0; i < count; i += 1) {
        const rotation = POINTER_ANGLE - segmentMidLocalAngle(i, count);
        expect(segmentIndexAtPointer(rotation, count)).toBe(i);
        expect(segmentIndexAtPointer(rotation + 7 * TAU, count)).toBe(i);
        expect(segmentIndexAtPointer(rotation - 3 * TAU, count)).toBe(i);
      }
    }
  });

  test('rotation 0 with 6 segments puts segment 4 under the pointer', () => {
    expect(segmentIndexAtPointer(0, 6)).toBe(4);
  });

  test('segments just after a boundary map to the new segment', () => {
    const count = 6;
    const seg = segmentAngle(count);
    for (let i = 0; i < count; i += 1) {
      const justInside = POINTER_ANGLE - i * seg + 1e-9;
      expect(segmentIndexAtPointer(justInside, count)).toBe((i + count - 1) % count);
      const wellInside = POINTER_ANGLE - (i + 0.25) * seg;
      expect(segmentIndexAtPointer(wellInside, count)).toBe(i);
    }
  });
});

describe('lowest prize selection', () => {
  test('default prizes → ₱100 segment', () => {
    expect(findLowestIndex(DEFAULT_PRIZES)).toBe(0);
    const plan = createSpinPlan({ rotationStart: 0.3, prizes: DEFAULT_PRIZES, durationMs: 15000 });
    expect(plan.winnerAmount).toBe(100);
    expect(plan.winnerIndex).toBe(0);
    expect(segmentIndexAtPointer(plan.targetRotation, DEFAULT_PRIZES.length)).toBe(0);
  });

  test('follows the numerical minimum regardless of order', () => {
    expect(findLowestIndex([500, 100, 300])).toBe(1);
    expect(findLowestIndex([2000, 1000, 500, 10])).toBe(3);
    expect(findLowestIndex([7])).toBe(0);
    expect(findLowestIndex([])).toBe(-1);
    expect(findLowestIndex([100, 100, 50, 50])).toBe(2);
    expect(() => findLowestIndex([100, NaN])).toThrow(TypeError);
  });

  test('formatPeso renders peso amounts', () => {
    expect(formatPeso(100)).toBe('₱100');
    expect(formatPeso(1000)).toBe('₱1,000');
    expect(formatPeso(2000)).toBe('₱2,000');
    expect(() => formatPeso(Infinity)).toThrow(TypeError);
  });
});

describe('turns & easing', () => {
  test('computeTurns is deterministic across durations and intensities', () => {
    expect(computeTurns({ durationMs: 5000, intensity: 'high' })).toBe(10);
    expect(computeTurns({ durationMs: 15000, intensity: 'high' })).toBe(30);
    expect(computeTurns({ durationMs: 30000, intensity: 'high' })).toBe(60);
    expect(computeTurns({ durationMs: 15000, intensity: 'medium' })).toBe(23);
    expect(computeTurns({ durationMs: 15000, intensity: 'low' })).toBe(15);
    expect(computeTurns({ durationMs: 5000, intensity: 'low' })).toBe(6);
    expect(() => computeTurns({ durationMs: 0 })).toThrow(RangeError);
    expect(() => computeTurns({ durationMs: 5000, intensity: 'ultra' })).toThrow(RangeError);
  });

  test('easing starts at 0, ends at 1, is monotonic, and stops smoothly', () => {
    const easing = createSpinEasing();
    expect(easing.progress(0)).toBe(0);
    expect(easing.progress(1)).toBe(1);
    expect(easing.velocity(0)).toBe(0);
    expect(easing.velocity(1)).toBe(0);
    let prev = 0;
    for (let i = 1; i <= 2000; i += 1) {
      const p = easing.progress(i / 2000);
      expect(p).toBeGreaterThanOrEqual(prev);
      expect(p).toBeLessThanOrEqual(1);
      prev = p;
    }
    expect(easing.progress(0.5)).toBeGreaterThan(0.5); // momentum carries past half distance mid-spin
    expect(easing.velocity(0.5)).toBeGreaterThan(easing.velocity(0.97)); // dramatic slow tail
    expect(phaseAt(0.05, easing)).toBe('accelerating');
    expect(phaseAt(0.3, easing)).toBe('cruising');
    expect(phaseAt(0.7, easing)).toBe('decelerating');
    expect(phaseAt(0.95, easing)).toBe('near-stop');
    expect(phaseAt(1, easing)).toBe('landed');
    expect(() => createSpinEasing({ accelEnd: 0.6, cruiseEnd: 0.5 })).toThrow(RangeError);
    expect(() => createSpinEasing({ decelPower: 1 })).toThrow(RangeError);
  });

  test('rotationAt hits exact endpoints regardless of duration', () => {
    const easing = createSpinEasing();
    for (const durationMs of SPIN_DURATIONS) {
      const plan = createSpinPlan({ prizes: DEFAULT_PRIZES, durationMs, rotationStart: 1.234 });
      expect(rotationAt(plan, -50, easing)).toBe(plan.rotationStart);
      expect(rotationAt(plan, 0, easing)).toBe(plan.rotationStart);
      expect(rotationAt(plan, durationMs, easing)).toBe(plan.targetRotation);
      expect(rotationAt(plan, durationMs * 10, easing)).toBe(plan.targetRotation);
      expect(rotationAt(plan, durationMs * 0.5, easing)).toBeGreaterThan(plan.rotationStart);
      expect(rotationAt(plan, durationMs * 0.5, easing)).toBeLessThan(plan.targetRotation);
      expect(plan.turns).toBe(computeTurns({ durationMs, intensity: 'high' }));
    }
  });

  test('computeTargetRotation and createSpinPlan validate bad input', () => {
    expect(() =>
      computeTargetRotation({ rotationStart: 0, winnerIndex: 0, count: 6, turns: 0 }),
    ).toThrow(RangeError);
    expect(() => createSpinPlan({ prizes: [], durationMs: 15000 })).toThrow(TypeError);
    expect(() => createSpinPlan({ prizes: [100, NaN], durationMs: 15000 })).toThrow(TypeError);
    expect(() => createSpinPlan({ prizes: DEFAULT_PRIZES, durationMs: 0 })).toThrow(RangeError);
    expect(() =>
      createSpinPlan({ prizes: DEFAULT_PRIZES, durationMs: 15000, intensity: 'ultra' }),
    ).toThrow(RangeError);
    expect(() =>
      createSpinPlan({ prizes: DEFAULT_PRIZES, durationMs: 15000, rotationStart: NaN }),
    ).toThrow(TypeError);
  });
});

describe('spin plan invariants across counts, arrangements and durations', () => {
  test('all counts 2..16, every winner index, many starts', () => {
    const easing = createSpinEasing();
    for (let count = 2; count <= 16; count += 1) {
      const base = Array.from({ length: count }, (_, i) => (i + 1) * 100);
      for (let winnerIndex = 0; winnerIndex < count; winnerIndex += 1) {
        const prizes = [...base]; // move ₱100 to winnerIndex so the lowest sits at every position
        if (winnerIndex !== 0) [prizes[0], prizes[winnerIndex]] = [prizes[winnerIndex], prizes[0]];
        for (const rotationStart of [0, -0.4, 1.1, 100.75, -55.3, 1234.567]) {
          const plan = createSpinPlan({ rotationStart, prizes, durationMs: 15000, turns: 12 });
          expect(plan.winnerIndex).toBe(winnerIndex);
          expect(plan.winnerAmount).toBe(100);
          expect(plan.targetRotation).toBe(
            computeTargetRotation({ rotationStart, winnerIndex, count, turns: 12 }),
          );
          expect(segmentIndexAtPointer(plan.targetRotation, count)).toBe(winnerIndex);
          const remainder = plan.targetRotation - rotationStart - 12 * TAU;
          expect(remainder).toBeGreaterThanOrEqual(0);
          expect(remainder).toBeLessThan(TAU + 1e-9);
          expect(rotationAt(plan, plan.durationMs, easing)).toBe(plan.targetRotation);
        }
      }
    }
  });

  test('randomized stress: 2000 spins land on the minimum with the pointer at segment center', () => {
    const rand = mulberry32(20261218);
    const easing = createSpinEasing();
    for (let iter = 0; iter < 2000; iter += 1) {
      const count = 2 + Math.floor(rand() * 15); // 2..16
      const values = new Set();
      while (values.size < count) values.add(1 + Math.floor(rand() * 50000));
      const prizes = [...values].sort(() => rand() - 0.5);
      const durationMs = SPIN_DURATIONS[Math.floor(rand() * SPIN_DURATIONS.length)];
      const intensity = ['low', 'medium', 'high'][Math.floor(rand() * 3)];
      const rotationStart = (rand() - 0.5) * 400;
      const plan = createSpinPlan({ rotationStart, prizes, durationMs, intensity });
      const expectedMin = Math.min(...prizes);
      const expectedIndex = prizes.indexOf(expectedMin);

      expect(plan.winnerAmount).toBe(expectedMin);
      expect(plan.winnerIndex).toBe(expectedIndex);
      expect(plan.targetRotation).toBeGreaterThan(rotationStart);
      expect(plan.targetRotation - rotationStart).toBeGreaterThanOrEqual(plan.turns * TAU);
      expect(plan.targetRotation - rotationStart).toBeLessThan((plan.turns + 1) * TAU + 1e-9);
      expect(segmentIndexAtPointer(plan.targetRotation, count)).toBe(expectedIndex);

      const base = normalizeAngle(POINTER_ANGLE - segmentMidLocalAngle(expectedIndex, count));
      const rawDiff = Math.abs(normalizeAngle(plan.targetRotation) - base);
      expect(Math.min(rawDiff, TAU - rawDiff)).toBeLessThan(1e-9);

      // terminal rotation is exact and the segment under the pointer at rest is the winner
      const finalRotation = rotationAt(plan, durationMs, easing);
      expect(finalRotation).toBe(plan.targetRotation);
      expect(prizes[segmentIndexAtPointer(finalRotation, count)]).toBe(expectedMin);

      // sampled animation is strictly forward and never exceeds the target
      let prev = rotationStart;
      for (let s = 1; s <= 40; s += 1) {
        const rot = rotationAt(plan, (durationMs * s) / 41, easing);
        expect(rot).toBeGreaterThan(prev);
        expect(rot).toBeLessThanOrEqual(plan.targetRotation);
        prev = rot;
      }
    }
  });

  test('plan is immutable and independent from caller arrays', () => {
    const prizes = [500, 100, 300];
    const plan = createSpinPlan({ prizes, durationMs: 15000 });
    expect(Object.isFrozen(plan)).toBe(true);
    expect(Object.isFrozen(plan.prizes)).toBe(true);
    prizes[1] = 999999;
    expect(plan.prizes[1]).toBe(100);
    expect(plan.winnerAmount).toBe(100);
  });
});
