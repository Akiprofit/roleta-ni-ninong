import { ANIMATION_INTENSITIES, POINTER_ANGLE, TAU } from './constants.js';

export { POINTER_ANGLE, TAU };

const TURN_MULTIPLIERS = Object.freeze({ low: 0.5, medium: 0.75, high: 1 });

export function normalizeAngle(angle) {
  if (typeof angle !== 'number' || !Number.isFinite(angle)) {
    throw new TypeError('Angle must be a finite number.');
  }
  const r = angle % TAU;
  const p = r < 0 ? r + TAU : r;
  return p >= TAU || p === 0 ? 0 : p;
}

export function segmentAngle(count) {
  if (!Number.isInteger(count) || count < 1) {
    throw new RangeError('Segment count must be an integer >= 1.');
  }
  return TAU / count;
}

export function segmentMidLocalAngle(index, count) {
  segmentAngle(count);
  if (!Number.isInteger(index) || index < 0 || index >= count) {
    throw new RangeError('Segment index out of range.');
  }
  return (index + 0.5) * segmentAngle(count);
}

export function segmentIndexAtPointer(rotation, count) {
  const seg = segmentAngle(count);
  const local = normalizeAngle(POINTER_ANGLE - rotation);
  return Math.min(count - 1, Math.floor(local / seg));
}

export function findLowestIndex(prizes) {
  if (!Array.isArray(prizes) || prizes.length === 0) return -1;
  let lowestIndex = 0;
  for (let i = 0; i < prizes.length; i += 1) {
    if (typeof prizes[i] !== 'number' || !Number.isFinite(prizes[i])) {
      throw new TypeError('Prize values must be finite numbers.');
    }
  }
  for (let i = 1; i < prizes.length; i += 1) {
    if (prizes[i] < prizes[lowestIndex]) lowestIndex = i;
  }
  return lowestIndex;
}

export function computeTurns({ durationMs, intensity = 'high' } = {}) {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    throw new RangeError('durationMs must be a positive finite number.');
  }
  if (!ANIMATION_INTENSITIES.includes(intensity)) {
    throw new RangeError(`Unknown intensity: ${intensity}`);
  }
  const turns = Math.round((durationMs / 1000) * 2.0 * TURN_MULTIPLIERS[intensity]);
  return Math.min(80, Math.max(6, turns));
}

export function computeTargetRotation({ rotationStart, winnerIndex, count, turns }) {
  const base = normalizeAngle(POINTER_ANGLE - segmentMidLocalAngle(winnerIndex, count));
  if (typeof rotationStart !== 'number' || !Number.isFinite(rotationStart)) {
    throw new TypeError('rotationStart must be a finite number.');
  }
  if (!Number.isInteger(turns) || turns < 1) {
    throw new RangeError('turns must be an integer >= 1.');
  }
  const offset = normalizeAngle(base - normalizeAngle(rotationStart));
  return rotationStart + turns * TAU + offset;
}

export function createSpinPlan({
  rotationStart = 0,
  prizes,
  durationMs,
  intensity = 'high',
  turns,
} = {}) {
  if (!Array.isArray(prizes) || prizes.length === 0) {
    throw new TypeError('prizes must be a non-empty array of finite numbers.');
  }
  for (const value of prizes) {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw new TypeError('prizes must contain only finite numbers.');
    }
  }
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
    throw new RangeError('durationMs must be a positive finite number.');
  }
  if (typeof rotationStart !== 'number' || !Number.isFinite(rotationStart)) {
    throw new TypeError('rotationStart must be a finite number.');
  }
  if (!ANIMATION_INTENSITIES.includes(intensity)) {
    throw new RangeError(`Unknown intensity: ${intensity}`);
  }
  const count = prizes.length;
  const winnerIndex = findLowestIndex(prizes);
  const resolvedTurns = turns === undefined ? computeTurns({ durationMs, intensity }) : turns;
  const targetRotation = computeTargetRotation({ rotationStart, winnerIndex, count, turns: resolvedTurns });
  if (segmentIndexAtPointer(targetRotation, count) !== winnerIndex) {
    throw new Error('Spin plan invariant violated');
  }
  return Object.freeze({
    rotationStart,
    targetRotation,
    totalDistance: targetRotation - rotationStart,
    winnerIndex,
    winnerAmount: prizes[winnerIndex],
    segmentCount: count,
    durationMs,
    turns: resolvedTurns,
    prizes: Object.freeze([...prizes]),
    intensity,
  });
}

export function createSpinEasing({ accelEnd = 0.12, cruiseEnd = 0.58, decelPower = 1.8 } = {}) {
  const a = accelEnd;
  const c = cruiseEnd;
  const k = decelPower;
  if (typeof a !== 'number' || typeof c !== 'number' || !(a > 0 && a < c && c < 1)) {
    throw new RangeError('Easing requires 0 < accelEnd < cruiseEnd < 1.');
  }
  if (typeof k !== 'number' || !Number.isFinite(k) || k <= 1) {
    throw new RangeError('Easing requires decelPower > 1.');
  }
  const d = 1 - c;
  const area = a / 2 + (c - a) + d / (k + 1);
  const peak = 1 / area;

  function progress(u) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    if (u < a) return peak * (u / 2 - (a / (2 * Math.PI)) * Math.sin((Math.PI * u) / a));
    if (u < c) return peak * (a / 2 + (u - a));
    const s = (u - c) / d;
    return peak * (a / 2 + (c - a) + (d / (k + 1)) * (1 - Math.pow(1 - s, k + 1)));
  }

  function velocity(u) {
    if (u <= 0 || u >= 1) return 0;
    if (u < a) return peak * Math.sin((Math.PI * u) / (2 * a)) ** 2;
    if (u < c) return peak;
    return peak * Math.pow(1 - (u - c) / d, k);
  }

  return { progress, velocity, options: Object.freeze({ accelEnd: a, cruiseEnd: c, decelPower: k }) };
}

export function rotationAt(plan, elapsedMs, easing) {
  if (elapsedMs <= 0) return plan.rotationStart;
  if (elapsedMs >= plan.durationMs) return plan.targetRotation;
  return plan.rotationStart + plan.totalDistance * easing.progress(elapsedMs / plan.durationMs);
}

export function phaseAt(u, easing) {
  const clamped = Math.min(1, Math.max(0, u));
  if (clamped >= 1) return 'landed';
  if (clamped < easing.options.accelEnd) return 'accelerating';
  if (clamped < easing.options.cruiseEnd) return 'cruising';
  if (clamped < 0.9) return 'decelerating';
  return 'near-stop';
}

export function formatPeso(amount) {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new TypeError('Amount must be a finite number.');
  }
  return `₱${Math.round(amount).toLocaleString('en-US')}`;
}
