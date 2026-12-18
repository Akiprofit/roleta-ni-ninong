// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import { createStorage } from '../../src/js/storage.js';
import { createPrizeStore } from '../../src/js/prize-store.js';
import { createSettingsStore, sanitizeSettings } from '../../src/js/settings-store.js';
import { createHistoryStore } from '../../src/js/history-store.js';
import { DEFAULT_PRIZES, DEFAULT_SETTINGS, MAX_HISTORY_RECORDS, STORAGE_KEYS } from '../../src/js/constants.js';

function memoryBackend(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}
const fixedNow = () => new Date('2026-12-18T08:30:00.000Z');

describe('storage corruption & failures', () => {
  test('null JSON, wrong JSON types and non-JSON values fall back cleanly', () => {
    const backend = memoryBackend({
      [STORAGE_KEYS.prizes]: 'null',
      [STORAGE_KEYS.settings]: '42',
      [STORAGE_KEYS.history]: '"text"',
    });
    const storage = createStorage(backend);
    expect(storage.readJSON(STORAGE_KEYS.prizes, DEFAULT_PRIZES)).toEqual([...DEFAULT_PRIZES]);
    expect(storage.readJSON(STORAGE_KEYS.settings, DEFAULT_SETTINGS)).toBe(42);
    expect(createPrizeStore(storage).getPrizes()).toEqual([...DEFAULT_PRIZES]);
    expect(createSettingsStore(storage).get()).toEqual({ ...DEFAULT_SETTINGS });
    expect(createHistoryStore(storage, { now: fixedNow }).getAll()).toEqual([]);
  });
  test('a quota-failing backend keeps working in memory for the session', () => {
    const backend = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    };
    const storage = createStorage(backend);
    const prizes = createPrizeStore(storage);
    expect(prizes.addPrize(50).ok).toBe(true);
    expect(prizes.getLowestAmount()).toBe(50);
    expect(prizes.getLowestIndex()).toBe(6);
    const settings = createSettingsStore(storage);
    settings.update({ spinDurationMs: 5000, soundEnabled: false });
    expect(settings.get()).toMatchObject({ spinDurationMs: 5000, soundEnabled: false });
    const history = createHistoryStore(storage, { now: fixedNow });
    history.add({ amount: 50, durationMs: 5000 });
    expect(history.getAll()).toHaveLength(1);
  });
});

describe('prize store corruption', () => {
  test.each([
    ['not json', '{oops'],
    ['object', JSON.stringify({ a: 1 })],
    ['string', JSON.stringify('100,200')],
    ['single item', JSON.stringify([100])],
    ['duplicate', JSON.stringify([100, 200, 100])],
    ['zero amount', JSON.stringify([0, 100])],
    ['decimal', JSON.stringify([10.5, 100])],
    ['string element', JSON.stringify(['100', '200'])],
    ['too many', JSON.stringify(Array.from({ length: 17 }, (_, i) => i + 1))],
    ['negative', JSON.stringify([-5, 100])],
    ['null element', JSON.stringify([null, 100])],
  ])('repairs corrupted prizes (%s) back to defaults', (_label, raw) => {
    const storage = createStorage(memoryBackend({ [STORAGE_KEYS.prizes]: raw }));
    const store = createPrizeStore(storage);
    expect(store.getPrizes()).toEqual([...DEFAULT_PRIZES]);
    expect(store.getLowestAmount()).toBe(100);
    expect(store.getLowestIndex()).toBe(0);
  });
  test('valid persisted data with an unusual winning position is honored', () => {
    const prizes = [9000, 8000, 7000, 6000, 5000, 4000, 3000, 2000, 1000, 500, 400, 300, 200, 100, 50, 25];
    const storage = createStorage(memoryBackend({ [STORAGE_KEYS.prizes]: JSON.stringify(prizes) }));
    const store = createPrizeStore(storage);
    expect(store.getPrizes()).toEqual(prizes);
    expect(store.getLowestIndex()).toBe(15);
    expect(store.getLowestAmount()).toBe(25);
  });
});

describe('settings store corruption', () => {
  test('sanitizeSettings repairs every invalid field and drops unknown keys', () => {
    const repaired = sanitizeSettings({
      spinDurationMs: 7000,
      soundEnabled: 'yes',
      masterVolume: 5,
      musicVolume: -2,
      sfxVolume: 'loud',
      vibrationEnabled: 0,
      animationIntensity: 'ultra',
      evil: '<script>',
    });
    // RNN-014 ticket fix: 5 / -2 are valid finite numbers and clamp to 1 / 0 per the RNN-002 volume rule
    expect(repaired).toEqual({ ...DEFAULT_SETTINGS, masterVolume: 1, musicVolume: 0 });
    expect('evil' in repaired).toBe(false);
    const clamped = sanitizeSettings({
      masterVolume: 5,
      musicVolume: -2,
      sfxVolume: 0.333,
      spinDurationMs: 30000,
      animationIntensity: 'low',
      soundEnabled: false,
      vibrationEnabled: false,
    });
    expect(clamped.masterVolume).toBe(1);
    expect(clamped.musicVolume).toBe(0);
    expect(clamped.sfxVolume).toBeCloseTo(0.33, 5);
    expect(clamped.spinDurationMs).toBe(30000);
    expect(clamped.animationIntensity).toBe('low');
    expect(clamped.soundEnabled).toBe(false);
    expect(clamped.vibrationEnabled).toBe(false);
  });
  test('update ignores invalid fields, does not notify when nothing changes, and reset restores defaults', () => {
    const storage = createStorage(memoryBackend());
    const store = createSettingsStore(storage);
    const listener = vi.fn();
    store.subscribe(listener);
    expect(store.update({ spinDurationMs: 12345, masterVolume: NaN, unknown: true })).toEqual(store.get());
    expect(listener).not.toHaveBeenCalled();
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    store.update({ spinDurationMs: 5000 });
    expect(listener).toHaveBeenCalledTimes(1);
    store.update({ spinDurationMs: 5000 });
    expect(listener).toHaveBeenCalledTimes(1);
    store.reset();
    expect(store.get()).toEqual(DEFAULT_SETTINGS);
    expect(listener).toHaveBeenCalledTimes(2);
    expect(createSettingsStore(storage).get()).toEqual(DEFAULT_SETTINGS);
  });
});

describe('history store corruption, cap & numbering', () => {
  test('filters malformed records and recomputes the next spin number', () => {
    const damaged = {
      nextSpinNumber: 'oops',
      records: [
        { spinNumber: 1, amount: 100, timestamp: '2026-12-18T08:00:00.000Z', durationMs: 5000 },
        { spinNumber: 0, amount: 100, timestamp: '2026-12-18T08:00:00.000Z', durationMs: 5000 },
        { spinNumber: 2, amount: -5, timestamp: '2026-12-18T08:00:00.000Z', durationMs: 5000 },
        { spinNumber: 3, amount: 100, timestamp: 'not-a-date', durationMs: 5000 },
        { spinNumber: 4, amount: 100, timestamp: '2026-12-18T08:00:00.000Z', durationMs: 0 },
        { spinNumber: 7, amount: 500, timestamp: '2026-12-18T08:01:00.000Z', durationMs: 15000 },
      ],
    };
    const storage = createStorage(memoryBackend({ [STORAGE_KEYS.history]: JSON.stringify(damaged) }));
    const store = createHistoryStore(storage, { now: fixedNow });
    expect(store.getAll().map((r) => r.spinNumber)).toEqual([1, 7]);
    const next = store.add({ amount: 200, durationMs: 5000 });
    expect(next.spinNumber).toBe(8);
    expect(next.timestamp).toBe('2026-12-18T08:30:00.000Z');
  });
  test('keeps only the newest 500 records and clear resets numbering to 1', () => {
    const storage = createStorage(memoryBackend());
    const store = createHistoryStore(storage, { now: fixedNow });
    for (let i = 0; i < MAX_HISTORY_RECORDS + 5; i += 1) store.add({ amount: 100 + i, durationMs: 5000 });
    const records = store.getAll();
    expect(records).toHaveLength(MAX_HISTORY_RECORDS);
    expect(records[0].spinNumber).toBe(6);
    expect(records[records.length - 1].spinNumber).toBe(MAX_HISTORY_RECORDS + 5);
    expect(records[records.length - 1].amount).toBe(100 + MAX_HISTORY_RECORDS + 4);
    store.clear();
    expect(store.getAll()).toEqual([]);
    expect(store.add({ amount: 100, durationMs: 5000 }).spinNumber).toBe(1);
  });
  test('add rejects programmer errors without mutating state', () => {
    const store = createHistoryStore(createStorage(memoryBackend()), { now: fixedNow });
    expect(() => store.add({ amount: 0, durationMs: 5000 })).toThrow(TypeError);
    expect(() => store.add({ amount: NaN, durationMs: 5000 })).toThrow(TypeError);
    expect(() => store.add({ amount: 100, durationMs: 0 })).toThrow(TypeError);
    expect(store.getAll()).toEqual([]);
  });
});
