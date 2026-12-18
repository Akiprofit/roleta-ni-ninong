import { describe, expect, test, vi } from 'vitest';
import { createStorage } from '../../src/js/storage.js';
import { createPrizeStore, parsePrizeAmount, validatePrizeList } from '../../src/js/prize-store.js';
import { createSettingsStore, sanitizeSettings } from '../../src/js/settings-store.js';
import { createHistoryStore } from '../../src/js/history-store.js';
import {
  DEFAULT_PRIZES,
  DEFAULT_SETTINGS,
  SPIN_DURATIONS,
  STORAGE_KEYS,
} from '../../src/js/constants.js';

function makeBackend(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}
const makeStorage = (initial) => createStorage(makeBackend(initial));

describe('storage', () => {
  test('returns fallback for missing/corrupt JSON and removes corrupt entry', () => {
    const backend = makeBackend({ 'rnn.v1.prizes': '{not json' });
    const storage = createStorage(backend);
    expect(storage.readJSON('rnn.v1.prizes', DEFAULT_PRIZES)).toEqual([...DEFAULT_PRIZES]);
    expect(backend.getItem('rnn.v1.prizes')).toBeNull();
  });

  test('falls back to memory when backend throws', () => {
    const broken = {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('quota');
      },
      removeItem() {
        throw new Error('denied');
      },
    };
    const storage = createStorage(broken);
    expect(storage.writeJSON('k', { a: 1 })).toBe(false);
    expect(storage.readJSON('k', null)).toEqual({ a: 1 });
  });

  test('memory copy cannot be mutated by callers', () => {
    const storage = createStorage(makeBackend());
    const fallback = { list: [1, 2] };
    storage.writeJSON('k', fallback);
    const first = storage.readJSON('k', null);
    first.list.push(3);
    expect(storage.readJSON('k', null)).toEqual({ list: [1, 2] });
    expect(storage.readJSON('missing', fallback)).toEqual({ list: [1, 2] });
  });
});

describe('parsePrizeAmount / validatePrizeList', () => {
  test.each([
    [100, 100],
    ['100', 100],
    ['₱1,000', 1000],
    [' PHP 2,500 ', 2500],
    [' 0500 ', 500],
    ['9999999', 9999999],
  ])('accepts %p', (input, expected) => expect(parsePrizeAmount(input)).toBe(expected));

  test.each([
    0,
    -100,
    1.5,
    '',
    '0',
    '-50',
    '₱0',
    'abc',
    '1e3',
    '12.5',
    '₱',
    NaN,
    Infinity,
    10_000_000,
    null,
    undefined,
    {},
    [],
  ])('rejects %p', (input) => expect(parsePrizeAmount(input)).toBeNull());

  test('validatePrizeList enforces count, uniqueness and range', () => {
    expect(validatePrizeList([...DEFAULT_PRIZES]).ok).toBe(true);
    expect(validatePrizeList([100]).ok).toBe(false);
    expect(validatePrizeList([100, 100]).ok).toBe(false);
    expect(validatePrizeList([0, 100]).ok).toBe(false);
    expect(validatePrizeList(Array.from({ length: 17 }, (_, i) => i + 1)).ok).toBe(false);
    expect(validatePrizeList('nope').ok).toBe(false);
    expect(validatePrizeList([1.5, 100]).ok).toBe(false);
    expect(validatePrizeList([100, 10_000_000]).ok).toBe(false);
  });
});

describe('prize store', () => {
  test('defaults, persistence, and lowest calculation', () => {
    const storage = makeStorage();
    const store = createPrizeStore(storage);
    expect(store.getPrizes()).toEqual([...DEFAULT_PRIZES]);
    expect(store.getLowestAmount()).toBe(100);
    expect(store.getLowestIndex()).toBe(0);
  });

  test('winner follows the numerical lowest through add/edit/remove/reorder/reset', () => {
    const storage = makeStorage();
    const store = createPrizeStore(storage);
    expect(store.removePrize(0)).toMatchObject({ ok: true });
    expect(store.getLowestAmount()).toBe(200);
    expect(store.getLowestIndex()).toBe(0);
    expect(store.updatePrize(0, '₱150').ok).toBe(true);
    expect(store.getLowestAmount()).toBe(150);
    expect(store.addPrize(50).ok).toBe(true);
    expect(store.getLowestAmount()).toBe(50);
    expect(store.getLowestIndex()).toBe(store.getPrizes().length - 1);
    // reorder moves the winner but not the winning amount
    const list = store.getPrizes();
    expect(store.movePrize(list.length - 1, -1).ok).toBe(true);
    expect(store.getLowestIndex()).toBe(store.getPrizes().indexOf(50));
    expect(store.getLowestAmount()).toBe(50);
    expect(store.resetToDefaults().prizes).toEqual([...DEFAULT_PRIZES]);
    // persisted across a new store instance ("restart")
    const again = createPrizeStore(storage);
    expect(again.getPrizes()).toEqual([...DEFAULT_PRIZES]);
  });

  test('rejects invalid mutations without mutating or notifying', () => {
    const storage = makeStorage();
    const store = createPrizeStore(storage);
    const listener = vi.fn();
    store.subscribe(listener);
    const before = store.getPrizes();
    expect(store.addPrize('abc').ok).toBe(false);
    expect(store.addPrize(0).ok).toBe(false);
    expect(store.addPrize(-5).ok).toBe(false);
    expect(store.addPrize(100)).toEqual({
      ok: false,
      error: 'That amount is already on the wheel.',
    });
    expect(store.updatePrize(1, 100).ok).toBe(false); // duplicate other
    expect(store.updatePrize(99, 500).ok).toBe(false);
    expect(store.movePrize(0, -1).ok).toBe(false);
    expect(store.getPrizes()).toEqual(before);
    expect(listener).not.toHaveBeenCalled();
    store.removePrize(0);
    store.removePrize(0);
    store.removePrize(0);
    store.removePrize(0);
    expect(store.getPrizes()).toHaveLength(2);
    expect(store.removePrize(0)).toEqual({ ok: false, error: 'The wheel needs at least 2 prizes.' });
    expect(store.getPrizes()).toHaveLength(2);
    expect(store.addPrize(10_000_000).ok).toBe(false);
    expect(store.getPrizes()).toEqual(before.slice(4));
  });

  test('enforces max 16 and repairs corrupted stored data', () => {
    const store = createPrizeStore(makeStorage());
    for (let v = 1001; store.getPrizes().length < 16; v += 1) {
      expect(store.addPrize(v).ok).toBe(true);
    }
    expect(store.getPrizes()).toHaveLength(16);
    expect(store.addPrize(99_999)).toEqual({
      ok: false,
      error: 'The wheel can hold up to 16 prizes.',
    });
    for (const corrupt of ['{"a":1}', '[100]', '[100,100]', '["x",200]', 'null', '[-1,5]']) {
      expect(createPrizeStore(makeStorage({ [STORAGE_KEYS.prizes]: corrupt })).getPrizes()).toEqual(
        [...DEFAULT_PRIZES],
      );
    }
  });

  test('getters and listener payloads are isolated copies', () => {
    const store = createPrizeStore(makeStorage());
    const snapshot = store.getPrizes();
    snapshot.push(999);
    expect(store.getPrizes()).toEqual([...DEFAULT_PRIZES]);
    const seen = [];
    const unsubscribe = store.subscribe((prizes) => {
      prizes.push(123456);
      seen.push(prizes.length);
    });
    store.addPrize(750);
    expect(seen).toEqual([8]);
    expect(store.getPrizes()).not.toContain(123456);
    unsubscribe();
    store.addPrize(751);
    expect(seen).toHaveLength(1);
    expect(store.getLowestIndex([900, 100, 100])).toBe(1);
    expect(store.getLowestIndex([])).toBe(-1);
  });

  test('listener errors are contained and serialization failures do not throw', () => {
    const storage = makeStorage();
    const store = createPrizeStore(storage);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    store.subscribe(() => {
      throw new Error('listener boom');
    });
    expect(() => store.addPrize(700)).not.toThrow();
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
    const failing = createStorage({
      getItem: () => null,
      setItem: () => {
        throw new Error('quota');
      },
      removeItem: () => {},
    });
    const memoryStore = createPrizeStore(failing);
    expect(memoryStore.addPrize(700).ok).toBe(true);
    expect(memoryStore.getPrizes()).toContain(700);
  });
});

describe('settings store', () => {
  test('defaults and sanitisation', () => {
    expect(sanitizeSettings(null)).toEqual({ ...DEFAULT_SETTINGS });
    expect(
      sanitizeSettings({
        spinDurationMs: 7000,
        masterVolume: 9,
        sfxVolume: -2,
        animationIntensity: 'ultra',
        soundEnabled: 'yes',
      }),
    ).toEqual({
      ...DEFAULT_SETTINGS,
      masterVolume: 1,
      sfxVolume: 0,
    });
    expect(sanitizeSettings({ masterVolume: 0.1234, musicVolume: NaN })).toEqual({
      ...DEFAULT_SETTINGS,
      masterVolume: 0.12,
    });
  });

  test('update persists valid keys, ignores invalid ones, reset restores defaults', () => {
    const storage = makeStorage();
    const store = createSettingsStore(storage);
    const updated = store.update({
      spinDurationMs: 30000,
      animationIntensity: 'low',
      masterVolume: 0.35,
      bogus: true,
    });
    expect(updated).toMatchObject({ spinDurationMs: 30000, animationIntensity: 'low', masterVolume: 0.35 });
    expect(createSettingsStore(storage).get()).toEqual(updated);
    store.update({ spinDurationMs: 1234, sfxVolume: 'loud', soundEnabled: false });
    expect(store.get().spinDurationMs).toBe(30000);
    expect(store.get().sfxVolume).toBe(0.8);
    expect(store.get().soundEnabled).toBe(false);
    for (const duration of SPIN_DURATIONS) {
      expect(store.update({ spinDurationMs: duration }).spinDurationMs).toBe(duration);
    }
    expect(store.reset()).toEqual({ ...DEFAULT_SETTINGS });
    expect(createSettingsStore(storage).get()).toEqual({ ...DEFAULT_SETTINGS });
  });

  test('notifies only on actual change and isolates copies', () => {
    const store = createSettingsStore(makeStorage());
    const listener = vi.fn();
    const unsubscribe = store.subscribe(listener);
    store.update({ spinDurationMs: 15000 });
    store.update({ bogus: 1 });
    expect(listener).not.toHaveBeenCalled();
    store.update({ vibrationEnabled: false });
    expect(listener).toHaveBeenCalledTimes(1);
    const snapshot = store.get();
    snapshot.masterVolume = 0.01;
    expect(store.get().masterVolume).toBe(0.8);
    unsubscribe();
    store.update({ vibrationEnabled: true });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.update(null)).toEqual({ ...DEFAULT_SETTINGS });
  });

  test('handles corrupted stored settings by sanitising field-by-field', () => {
    const store = createSettingsStore(
      makeStorage({
        [STORAGE_KEYS.settings]: JSON.stringify({
          spinDurationMs: 9999,
          masterVolume: 2,
          musicVolume: 0.333,
          animationIntensity: 'medium',
          unknown: 'drop me',
        }),
      }),
    );
    expect(store.get()).toEqual({
      ...DEFAULT_SETTINGS,
      masterVolume: 1,
      musicVolume: 0.33,
      animationIntensity: 'medium',
    });
  });
});

describe('history store', () => {
  test('records real spins with sequential numbers and persists', () => {
    let clock = new Date('2026-12-18T10:00:00.000Z');
    const storage = makeStorage();
    const store = createHistoryStore(storage, { now: () => clock });
    const a = store.add({ amount: 100, durationMs: 15000 });
    clock = new Date('2026-12-18T10:01:00.000Z');
    const b = store.add({ amount: 200, durationMs: 5000 });
    expect(a).toEqual({
      spinNumber: 1,
      amount: 100,
      timestamp: '2026-12-18T10:00:00.000Z',
      durationMs: 15000,
    });
    expect(b.spinNumber).toBe(2);
    const again = createHistoryStore(storage);
    expect(again.getAll().map((r) => r.spinNumber)).toEqual([1, 2]);
    expect(again.getAll()[1].amount).toBe(200);
    again.clear();
    expect(again.getAll()).toEqual([]);
    expect(again.add({ amount: 500, durationMs: 10000 }).spinNumber).toBe(1);
  });

  test('drops malformed records and handles corrupt documents', () => {
    const storage = makeStorage({
      [STORAGE_KEYS.history]: JSON.stringify({
        nextSpinNumber: 2,
        records: [
          { spinNumber: 1, amount: 100, timestamp: '2026-12-18T10:00:00.000Z', durationMs: 15000 },
          { spinNumber: 'x', amount: 100 },
          null,
          { spinNumber: 3, amount: -1, timestamp: 'nope', durationMs: 0 },
        ],
      }),
    });
    const store = createHistoryStore(storage);
    expect(store.getAll()).toHaveLength(1);
    expect(store.add({ amount: 100, durationMs: 1000 }).spinNumber).toBe(2);
    expect(createHistoryStore(makeStorage({ [STORAGE_KEYS.history]: '###' })).getAll()).toEqual([]);
    expect(createHistoryStore(makeStorage({ [STORAGE_KEYS.history]: '{"records":[]}' })).add({
      amount: 100,
      durationMs: 1000,
    }).spinNumber).toBe(1);
  });

  test('caps at 500 newest records and returns defensive copies', () => {
    const store = createHistoryStore(makeStorage(), { now: () => new Date('2026-12-18T10:00:00.000Z') });
    for (let i = 0; i < 505; i += 1) {
      store.add({ amount: 100 + i, durationMs: 1000 });
    }
    const all = store.getAll();
    expect(all).toHaveLength(500);
    expect(all[0].spinNumber).toBe(6);
    expect(all[0].amount).toBe(105);
    expect(all[499].spinNumber).toBe(505);
    all[0].amount = 1;
    expect(store.getAll()[0].amount).toBe(105);
  });

  test('validates inputs and resets numbering on clear', () => {
    const store = createHistoryStore(makeStorage());
    expect(() => store.add({ amount: 0, durationMs: 1000 })).toThrow(TypeError);
    expect(() => store.add({ amount: 10_000_000, durationMs: 1000 })).toThrow(TypeError);
    expect(() => store.add({ amount: 100, durationMs: 0 })).toThrow(TypeError);
    expect(() => store.add({ amount: 100, durationMs: Infinity })).toThrow(TypeError);
    expect(store.getAll()).toEqual([]);
    store.add({ amount: 100, durationMs: 1000 });
    store.clear();
    expect(store.add({ amount: 200, durationMs: 2000 }).spinNumber).toBe(1);
  });

  test('notifies subscribers with copies and contains listener failures', () => {
    const store = createHistoryStore(makeStorage());
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const seen = [];
    store.subscribe(() => {
      throw new Error('boom');
    });
    const unsubscribe = store.subscribe((records) => seen.push(records.length));
    expect(() => store.add({ amount: 100, durationMs: 1000 })).not.toThrow();
    expect(seen).toEqual([1]);
    expect(errorSpy).toHaveBeenCalled();
    errorSpy.mockRestore();
    unsubscribe();
    store.clear();
    expect(seen).toEqual([1]);
  });
});
