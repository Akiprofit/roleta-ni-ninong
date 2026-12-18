import { DEFAULT_PRIZES, MAX_PRIZES, MAX_PRIZE_AMOUNT, MIN_PRIZES, STORAGE_KEYS } from './constants.js';

const PARSE_ERROR = 'Enter a whole peso amount from ₱1 to ₱9,999,999.';
const DUPLICATE_ERROR = 'That amount is already on the wheel.';
const NOT_FOUND_ERROR = 'Prize not found.';
const MIN_ERROR = 'The wheel needs at least 2 prizes.';
const MAX_ERROR = 'The wheel can hold up to 16 prizes.';

export function parsePrizeAmount(raw) {
  if (typeof raw === 'number') {
    return Number.isSafeInteger(raw) && raw >= 1 && raw <= MAX_PRIZE_AMOUNT ? raw : null;
  }
  if (typeof raw !== 'string') return null;
  const text = raw
    .trim()
    .replace(/^(?:₱|php\s*)/i, '')
    .replace(/[\s,]/g, '');
  if (text === '' || !/^\d+$/.test(text)) return null;
  const value = Number(text);
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_PRIZE_AMOUNT ? value : null;
}

export function validatePrizeList(list) {
  const errors = [];
  if (!Array.isArray(list)) return { ok: false, errors: ['Prizes must be a list.'], value: null };
  if (list.length < MIN_PRIZES) errors.push(`At least ${MIN_PRIZES} prizes are required.`);
  if (list.length > MAX_PRIZES) errors.push(`At most ${MAX_PRIZES} prizes are allowed.`);
  const seen = new Set();
  for (const item of list) {
    if (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 1 || item > MAX_PRIZE_AMOUNT) {
      errors.push('Every prize must be a whole peso amount from ₱1 to ₱9,999,999.');
      break;
    }
    if (seen.has(item)) {
      errors.push('Prize amounts must be unique.');
      break;
    }
    seen.add(item);
  }
  return errors.length === 0
    ? { ok: true, errors, value: [...list] }
    : { ok: false, errors, value: null };
}

export function createPrizeStore(storage) {
  const loaded = storage.readJSON(STORAGE_KEYS.prizes, DEFAULT_PRIZES);
  const validation = validatePrizeList(loaded);
  let state = validation.ok ? validation.value : [...DEFAULT_PRIZES];
  const listeners = new Set();

  const notify = () => {
    for (const listener of [...listeners]) {
      try {
        listener([...state]);
      } catch (error) {
        console.error('[RNN] prize listener failed', error);
      }
    }
  };

  function commit(next) {
    state = next;
    storage.writeJSON(STORAGE_KEYS.prizes, state);
    notify();
    return { ok: true, prizes: [...state] };
  }

  function getLowestIndex(prizes = state) {
    if (!Array.isArray(prizes) || prizes.length === 0) return -1;
    return prizes.reduce((bestIndex, value, index, list) => (value < list[bestIndex] ? index : bestIndex), 0);
  }

  function getLowestAmount() {
    return state[getLowestIndex()];
  }

  function addPrize(raw) {
    const value = parsePrizeAmount(raw);
    if (value === null) return { ok: false, error: PARSE_ERROR };
    if (state.includes(value)) return { ok: false, error: DUPLICATE_ERROR };
    if (state.length >= MAX_PRIZES) return { ok: false, error: MAX_ERROR };
    return commit([...state, value]);
  }

  function updatePrize(index, raw) {
    if (!Number.isInteger(index) || index < 0 || index >= state.length) {
      return { ok: false, error: NOT_FOUND_ERROR };
    }
    const value = parsePrizeAmount(raw);
    if (value === null) return { ok: false, error: PARSE_ERROR };
    if (state.some((existing, i) => i !== index && existing === value)) {
      return { ok: false, error: DUPLICATE_ERROR };
    }
    return commit(state.map((existing, i) => (i === index ? value : existing)));
  }

  function removePrize(index) {
    if (!Number.isInteger(index) || index < 0 || index >= state.length) {
      return { ok: false, error: NOT_FOUND_ERROR };
    }
    if (state.length <= MIN_PRIZES) return { ok: false, error: MIN_ERROR };
    return commit(state.filter((_, i) => i !== index));
  }

  function movePrize(index, direction) {
    if (direction !== -1 && direction !== 1) return { ok: false, error: 'Cannot move prize further.' };
    if (!Number.isInteger(index) || index < 0 || index >= state.length) {
      return { ok: false, error: NOT_FOUND_ERROR };
    }
    const target = index + direction;
    if (target < 0 || target >= state.length) {
      return { ok: false, error: 'Cannot move prize further.' };
    }
    const next = [...state];
    [next[index], next[target]] = [next[target], next[index]];
    return commit(next);
  }

  function resetToDefaults() {
    return commit([...DEFAULT_PRIZES]);
  }

  function setPrizes(nextPrizes) {
    const validation = validatePrizeList(nextPrizes);
    if (!validation.ok) {
      return { ok: false, error: validation.errors[0] || 'Invalid prize list.', errors: validation.errors };
    }
    return commit(validation.value);
  }

  function sortByAmount(direction = 'asc') {
    const sorted = [...state].sort((a, b) => (direction === 'desc' ? b - a : a - b));
    const same = sorted.every((value, index) => value === state[index]);
    if (same) return { ok: true, prizes: [...state], unchanged: true };
    return commit(sorted);
  }

  function shuffle() {
    const out = [...state];
    for (let i = out.length - 1; i > 0; i -= 1) {
      // Cosmetic-only randomization of placement/order.
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = out[i];
      out[i] = out[j];
      out[j] = tmp;
    }
    if (out.length > 1 && out.every((value, index) => value === state[index])) {
      out.push(out.shift());
    }
    return commit(out);
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    getPrizes: () => [...state],
    getLowestIndex,
    getLowestAmount,
    addPrize,
    updatePrize,
    removePrize,
    movePrize,
    setPrizes,
    sortByAmount,
    shuffle,
    resetToDefaults,
    subscribe,
  };
}
