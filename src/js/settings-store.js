import {
  ANIMATION_INTENSITIES,
  DEFAULT_SETTINGS,
  SPIN_DURATIONS,
  STORAGE_KEYS,
} from './constants.js';

const clampVolume = (value) => {
  const clamped = Math.min(1, Math.max(0, value));
  return Math.round(clamped * 100) / 100;
};

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

export function sanitizeSettings(raw) {
  const next = { ...DEFAULT_SETTINGS };
  if (!isPlainObject(raw)) return next;
  if (SPIN_DURATIONS.includes(raw.spinDurationMs)) next.spinDurationMs = raw.spinDurationMs;
  if (typeof raw.soundEnabled === 'boolean') next.soundEnabled = raw.soundEnabled;
  if (typeof raw.masterVolume === 'number' && Number.isFinite(raw.masterVolume)) {
    next.masterVolume = clampVolume(raw.masterVolume);
  }
  if (typeof raw.musicVolume === 'number' && Number.isFinite(raw.musicVolume)) {
    next.musicVolume = clampVolume(raw.musicVolume);
  }
  if (typeof raw.sfxVolume === 'number' && Number.isFinite(raw.sfxVolume)) {
    next.sfxVolume = clampVolume(raw.sfxVolume);
  }
  if (typeof raw.vibrationEnabled === 'boolean') next.vibrationEnabled = raw.vibrationEnabled;
  if (ANIMATION_INTENSITIES.includes(raw.animationIntensity)) {
    next.animationIntensity = raw.animationIntensity;
  }
  return next;
}

export function createSettingsStore(storage) {
  let state = sanitizeSettings(storage.readJSON(STORAGE_KEYS.settings, DEFAULT_SETTINGS));
  const listeners = new Set();

  const notify = () => {
    for (const listener of [...listeners]) {
      try {
        listener({ ...state });
      } catch (error) {
        console.error('[RNN] settings listener failed', error);
      }
    }
  };

  function commit(next) {
    state = next;
    storage.writeJSON(STORAGE_KEYS.settings, state);
    notify();
    return { ...state };
  }

  function update(partial) {
    if (!isPlainObject(partial)) return { ...state };
    const candidate = { ...state };
    if (SPIN_DURATIONS.includes(partial.spinDurationMs)) candidate.spinDurationMs = partial.spinDurationMs;
    if (typeof partial.soundEnabled === 'boolean') candidate.soundEnabled = partial.soundEnabled;
    if (typeof partial.masterVolume === 'number' && Number.isFinite(partial.masterVolume)) {
      candidate.masterVolume = clampVolume(partial.masterVolume);
    }
    if (typeof partial.musicVolume === 'number' && Number.isFinite(partial.musicVolume)) {
      candidate.musicVolume = clampVolume(partial.musicVolume);
    }
    if (typeof partial.sfxVolume === 'number' && Number.isFinite(partial.sfxVolume)) {
      candidate.sfxVolume = clampVolume(partial.sfxVolume);
    }
    if (typeof partial.vibrationEnabled === 'boolean') candidate.vibrationEnabled = partial.vibrationEnabled;
    if (ANIMATION_INTENSITIES.includes(partial.animationIntensity)) {
      candidate.animationIntensity = partial.animationIntensity;
    }
    const changed = Object.keys(DEFAULT_SETTINGS).some((key) => candidate[key] !== state[key]);
    if (!changed) return { ...state };
    return commit(candidate);
  }

  function reset() {
    return commit({ ...DEFAULT_SETTINGS });
  }

  function replace(raw) {
    return commit(sanitizeSettings(raw));
  }

  function subscribe(listener) {
    if (typeof listener !== 'function') return () => {};
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return {
    get: () => ({ ...state }),
    update,
    reset,
    replace,
    subscribe,
  };
}
