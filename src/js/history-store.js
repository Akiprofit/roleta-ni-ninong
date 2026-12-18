import { MAX_HISTORY_RECORDS, MAX_PRIZE_AMOUNT, STORAGE_KEYS } from './constants.js';

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

function isValidRecord(record) {
  if (!isPlainObject(record)) return false;
  if (!Number.isInteger(record.spinNumber) || record.spinNumber < 1) return false;
  if (!Number.isSafeInteger(record.amount) || record.amount < 1 || record.amount > MAX_PRIZE_AMOUNT) return false;
  if (typeof record.timestamp !== 'string' || !Number.isFinite(Date.parse(record.timestamp))) return false;
  if (typeof record.durationMs !== 'number' || !Number.isFinite(record.durationMs) || record.durationMs <= 0) return false;
  return true;
}

function loadDocument(raw) {
  if (!isPlainObject(raw) || !Array.isArray(raw.records)) {
    return { nextSpinNumber: 1, records: [] };
  }
  const records = raw.records
    .filter(isValidRecord)
    .map((record) => ({
      spinNumber: record.spinNumber,
      amount: record.amount,
      timestamp: record.timestamp,
      durationMs: record.durationMs,
    }))
    .slice(-MAX_HISTORY_RECORDS);
  const maxSpin = records.reduce((max, record) => Math.max(max, record.spinNumber), 0);
  const validNext = Number.isInteger(raw.nextSpinNumber) && raw.nextSpinNumber >= 1 ? raw.nextSpinNumber : 1;
  return { nextSpinNumber: Math.max(validNext, maxSpin + 1, 1), records };
}

export function createHistoryStore(storage, { now = () => new Date() } = {}) {
  let documentState = loadDocument(storage.readJSON(STORAGE_KEYS.history, null));
  const listeners = new Set();

  const copyRecord = (record) => ({ ...record });

  const notify = () => {
    for (const listener of [...listeners]) {
      try {
        listener(documentState.records.map(copyRecord));
      } catch (error) {
        console.error('[RNN] history listener failed', error);
      }
    }
  };

  function persist() {
    storage.writeJSON(STORAGE_KEYS.history, documentState);
  }

  function getAll() {
    return documentState.records.map(copyRecord);
  }

  function add({ amount, durationMs } = {}) {
    if (!Number.isSafeInteger(amount) || amount < 1 || amount > MAX_PRIZE_AMOUNT) {
      throw new TypeError('amount must be a valid whole-peso prize');
    }
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
      throw new TypeError('durationMs must be a positive finite number');
    }
    const record = {
      spinNumber: documentState.nextSpinNumber,
      amount,
      timestamp: now().toISOString(),
      durationMs,
    };
    const records = [...documentState.records, record].slice(-MAX_HISTORY_RECORDS);
    documentState = { nextSpinNumber: documentState.nextSpinNumber + 1, records };
    persist();
    notify();
    return copyRecord(record);
  }

  function clear() {
    documentState = { nextSpinNumber: 1, records: [] };
    persist();
    notify();
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { getAll, add, clear, subscribe };
}
