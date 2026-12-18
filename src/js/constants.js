export const STORAGE_KEYS = Object.freeze({
  prizes: 'rnn.v1.prizes',
  settings: 'rnn.v1.settings',
  history: 'rnn.v1.history',
});

export const DEFAULT_PRIZES = Object.freeze([100, 200, 300, 500, 1000, 2000]);
export const MIN_PRIZES = 2;
export const MAX_PRIZES = 16;
export const MAX_PRIZE_AMOUNT = 9_999_999;

export const SPIN_DURATIONS = Object.freeze([5000, 10000, 15000, 20000, 30000]);

export const DEFAULT_SETTINGS = Object.freeze({
  spinDurationMs: 15000,
  soundEnabled: true,
  masterVolume: 0.8,
  musicVolume: 0.5,
  sfxVolume: 0.8,
  vibrationEnabled: true,
  animationIntensity: 'high',
});

export const ANIMATION_INTENSITIES = Object.freeze(['low', 'medium', 'high']);
export const MAX_HISTORY_RECORDS = 500;

export const TAU = Math.PI * 2;
export const POINTER_ANGLE = -Math.PI / 2; // 12 o'clock in canvas coordinates (y down)
