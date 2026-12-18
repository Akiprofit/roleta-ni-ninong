import { describe, expect, test } from 'vitest';
import {
  ANIMATION_INTENSITIES,
  DEFAULT_PRIZES,
  DEFAULT_SETTINGS,
  MAX_HISTORY_RECORDS,
  MAX_PRIZES,
  MAX_PRIZE_AMOUNT,
  MIN_PRIZES,
  POINTER_ANGLE,
  SPIN_DURATIONS,
  STORAGE_KEYS,
  TAU,
} from '../../src/js/constants.js';

describe('constants', () => {
  test('default prizes are the six unique whole-peso values in order', () => {
    expect([...DEFAULT_PRIZES]).toEqual([100, 200, 300, 500, 1000, 2000]);
    expect(new Set(DEFAULT_PRIZES).size).toBe(DEFAULT_PRIZES.length);
    expect(Math.min(...DEFAULT_PRIZES)).toBe(100);
  });

  test('default settings match the specification', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      spinDurationMs: 15000,
      soundEnabled: true,
      masterVolume: 0.8,
      musicVolume: 0.5,
      sfxVolume: 0.8,
      vibrationEnabled: true,
      animationIntensity: 'high',
    });
    expect([...SPIN_DURATIONS]).toEqual([5000, 10000, 15000, 20000, 30000]);
    expect(SPIN_DURATIONS).toContain(DEFAULT_SETTINGS.spinDurationMs);
    expect([...ANIMATION_INTENSITIES]).toEqual(['low', 'medium', 'high']);
    expect(MIN_PRIZES).toBe(2);
    expect(MAX_PRIZES).toBe(16);
    expect(MAX_PRIZE_AMOUNT).toBe(9_999_999);
    expect(MAX_HISTORY_RECORDS).toBe(500);
  });

  test("storage keys are namespaced and unique; pointer is at 12 o'clock", () => {
    expect(Object.values(STORAGE_KEYS).every((k) => k.startsWith('rnn.v1.'))).toBe(true);
    expect(new Set(Object.values(STORAGE_KEYS)).size).toBe(3);
    expect(POINTER_ANGLE).toBe(-Math.PI / 2);
    expect(TAU).toBeCloseTo(Math.PI * 2, 12);
  });

  test('shared constant objects and arrays are frozen', () => {
    expect(Object.isFrozen(STORAGE_KEYS)).toBe(true);
    expect(Object.isFrozen(DEFAULT_PRIZES)).toBe(true);
    expect(Object.isFrozen(SPIN_DURATIONS)).toBe(true);
    expect(Object.isFrozen(DEFAULT_SETTINGS)).toBe(true);
    expect(Object.isFrozen(ANIMATION_INTENSITIES)).toBe(true);
  });
});
