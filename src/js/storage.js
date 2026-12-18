export function createStorage(backend) {
  const memory = new Map();

  const resolveBackend = () => {
    if (backend !== undefined) return backend;
    try {
      const ls = globalThis.localStorage;
      const probe = '__rnn_probe__';
      ls.setItem(probe, '1');
      ls.removeItem(probe);
      return ls;
    } catch {
      return null;
    }
  };

  const store = resolveBackend();
  const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

  function remove(key) {
    memory.delete(key);
    if (store) {
      try {
        store.removeItem(key);
      } catch {
        /* ignore */
      }
    }
  }

  function readJSON(key, fallback) {
    let raw = memory.has(key) ? memory.get(key) : null;
    if (!memory.has(key) && store) {
      try {
        raw = store.getItem(key);
      } catch {
        raw = null;
      }
    }
    if (raw === null || raw === undefined) return clone(fallback);
    try {
      const parsed = JSON.parse(raw);
      return parsed === null || parsed === undefined ? clone(fallback) : parsed;
    } catch {
      remove(key);
      return clone(fallback);
    }
  }

  function writeJSON(key, value) {
    let raw;
    try {
      raw = JSON.stringify(value);
    } catch {
      return false;
    }
    memory.set(key, raw);
    if (!store) return true;
    try {
      store.setItem(key, raw);
      return true;
    } catch {
      return false;
    }
  }

  return { readJSON, writeJSON, remove };
}
