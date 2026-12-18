// @vitest-environment node
import { describe, expect, test } from 'vitest';
import { ANIMATION_INTENSITIES, POINTER_ANGLE, SPIN_DURATIONS, TAU } from '../../src/js/constants.js';
import {
  createSpinEasing,
  createSpinPlan,
  findLowestIndex,
  normalizeAngle,
  phaseAt,
  rotationAt,
  segmentAngle,
  segmentIndexAtPointer,
} from '../../src/js/wheel-math.js';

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
const int = (rng, min, max) => min + Math.floor(rng() * (max - min + 1));
function shuffled(rng, list) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}
function randomPrizes(rng, count) {
  const values = new Set();
  while (values.size < count) values.add(int(rng, 1, 9_999_999));
  return shuffled(rng, [...values]);
}

describe('randomized spin-plan stress (10,000 cases)', () => {
  test('every plan lands the wheel center exactly under the pointer on the numerical minimum', () => {
    const rng = mulberry32(0x5eed1234);
    const easing = createSpinEasing();
    for (let iteration = 0; iteration < 10_000; iteration += 1) {
      const count = int(rng, 2, 16);
      const prizes = randomPrizes(rng, count);
      const reducedMotion = rng() < 0.15;
      const configuredDurationMs = SPIN_DURATIONS[int(rng, 0, SPIN_DURATIONS.length - 1)];
      const durationMs = reducedMotion ? Math.min(configuredDurationMs, 1500) : configuredDurationMs;
      const intensity = ANIMATION_INTENSITIES[int(rng, 0, ANIMATION_INTENSITIES.length - 1)];
      const rotationStart = (rng() - 0.5) * 240;
      const plan = createSpinPlan({
        rotationStart,
        prizes,
        durationMs,
        intensity,
        ...(reducedMotion ? { turns: 2 } : {}),
      });
      const expectedIndex = findLowestIndex(prizes);
      const expectedAmount = prizes[expectedIndex];
      const seg = segmentAngle(count);
      const context = `iteration ${iteration}: N=${count} winner=${expectedIndex} duration=${durationMs} intensity=${intensity}`;

      expect(plan.winnerIndex, context).toBe(expectedIndex);
      expect(plan.winnerAmount, context).toBe(expectedAmount);
      expect(plan.segmentCount, context).toBe(count);
      expect(plan.targetRotation, context).toBeGreaterThan(rotationStart);
      expect(plan.targetRotation - rotationStart, context).toBeGreaterThanOrEqual(plan.turns * TAU - 1e-9);
      expect(segmentIndexAtPointer(plan.targetRotation, count), context).toBe(expectedIndex);
      const centered = normalizeAngle(POINTER_ANGLE - (expectedIndex + 0.5) * seg);
      // circular distance so targets that normalize to ~TAU are recognized as equal to ~0
      const normalizedTarget = normalizeAngle(plan.targetRotation);
      const angularDelta = Math.abs(normalizeAngle(normalizedTarget - centered));
      const angularDistance = Math.min(angularDelta, TAU - angularDelta);
      expect(angularDistance, context).toBeLessThan(1e-9);
      const extra = plan.targetRotation - rotationStart - plan.turns * TAU;
      expect(extra, context).toBeGreaterThanOrEqual(-1e-9);
      expect(extra, context).toBeLessThan(TAU);
      if (reducedMotion) expect([plan.turns, plan.durationMs], context).toEqual([2, durationMs]);

      expect(rotationAt(plan, 0, easing), context).toBe(rotationStart);
      expect(rotationAt(plan, plan.durationMs, easing), context).toBe(plan.targetRotation);
      expect(rotationAt(plan, plan.durationMs + 10_000, easing), context).toBe(plan.targetRotation);
      let previous = rotationStart;
      for (let k = 1; k <= 12; k += 1) {
        const t = (plan.durationMs * k) / 12;
        const r = rotationAt(plan, t, easing);
        expect(r, context).toBeGreaterThanOrEqual(previous - 1e-9);
        expect(r, context).toBeLessThanOrEqual(plan.targetRotation + 1e-9);
        previous = r;
      }
    }
  }, 30_000);
});

describe('exhaustive winner-position matrix', () => {
  test('moving the lowest amount to every index lands on that index for every duration and intensity', () => {
    const easing = createSpinEasing();
    for (let count = 2; count <= 16; count += 1) {
      const base = Array.from({ length: count }, (_, i) => 100 + i * 10);
      base[0] = 100;
      for (let winnerIndex = 0; winnerIndex < count; winnerIndex += 1) {
        const prizes = [...base];
        [prizes[0], prizes[winnerIndex]] = [prizes[winnerIndex], prizes[0]];
        expect(findLowestIndex(prizes)).toBe(winnerIndex);
        for (const durationMs of SPIN_DURATIONS) {
          for (const intensity of ANIMATION_INTENSITIES) {
            const plan = createSpinPlan({ rotationStart: 0, prizes, durationMs, intensity });
            expect(plan.winnerIndex).toBe(winnerIndex);
            expect(plan.winnerAmount).toBe(100);
            expect(segmentIndexAtPointer(plan.targetRotation, count)).toBe(winnerIndex);
            expect(segmentIndexAtPointer(rotationAt(plan, durationMs, easing), count)).toBe(winnerIndex);
          }
        }
      }
    }
  });
});

describe('easing & phase properties', () => {
  test('easing is monotonic, bounded, starts still and ends still', () => {
    for (const options of [
      {},
      { accelEnd: 0.08, cruiseEnd: 0.5, decelPower: 2.4 },
      { accelEnd: 0.2, cruiseEnd: 0.7, decelPower: 1.4 },
    ]) {
      const easing = createSpinEasing(options);
      expect(easing.progress(0)).toBe(0);
      expect(easing.progress(1)).toBe(1);
      const samples = 5000;
      let prev = 0;
      for (let i = 1; i <= samples; i += 1) {
        const u = i / samples;
        const p = easing.progress(u);
        expect(p).toBeGreaterThanOrEqual(prev - 1e-12);
        expect(p).toBeLessThanOrEqual(1);
        expect(easing.velocity(u)).toBeGreaterThanOrEqual(0);
        prev = p;
      }
      expect(easing.velocity(0)).toBe(0);
      expect(easing.velocity(1)).toBeCloseTo(0, 12);
      expect(() => createSpinEasing({ accelEnd: 0.6, cruiseEnd: 0.5 })).toThrow(RangeError);
      expect(() => createSpinEasing({ decelPower: 1 })).toThrow(RangeError);
    }
  });

  test('phaseAt walks accelerating → cruising → decelerating → near-stop → landed', () => {
    const easing = createSpinEasing();
    expect(phaseAt(0, easing)).toBe('accelerating');
    expect(phaseAt(easing.options.accelEnd, easing)).toBe('cruising');
    expect(phaseAt(easing.options.cruiseEnd, easing)).toBe('decelerating');
    expect(phaseAt(0.7, easing)).toBe('decelerating');
    expect(phaseAt(0.92, easing)).toBe('near-stop');
    expect(phaseAt(0.95, easing)).toBe('near-stop');
    expect(phaseAt(1, easing)).toBe('landed');
    expect(phaseAt(1.5, easing)).toBe('landed');
    expect(phaseAt(-1, easing)).toBe('accelerating');
  });
});
