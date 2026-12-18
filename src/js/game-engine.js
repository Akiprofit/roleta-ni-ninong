import { ANIMATION_INTENSITIES, TAU } from './constants.js';
import {
  createSpinEasing,
  createSpinPlan,
  normalizeAngle,
  phaseAt,
  rotationAt,
  segmentIndexAtPointer,
} from './wheel-math.js';

function defaultNow() {
  return globalThis.performance?.now?.() ?? Date.now();
}

function defaultRaf(callback) {
  return typeof globalThis.requestAnimationFrame === 'function' ? globalThis.requestAnimationFrame(callback) : 0;
}

function defaultCaf(id) {
  if (typeof globalThis.cancelAnimationFrame === 'function') globalThis.cancelAnimationFrame(id);
}

export function createGameEngine({
  easing = createSpinEasing(),
  now = defaultNow,
  raf = defaultRaf,
  caf = defaultCaf,
  onStart = () => {},
  onFrame = () => {},
  onPhase = () => {},
  onTick = () => {},
  onComplete = () => {},
  onCancel = () => {},
} = {}) {
  let rotation = 0;
  let spinning = false;
  let disposed = false;
  let phase = 'idle';
  let currentPlan = null;
  let lastResult = null;
  let startTime = 0;
  let rafId = 0;
  let frameCrossings = 0;
  let activeConfiguredDuration = 0;
  let activeReducedMotion = false;

  function emit(fn, ...args) {
    try {
      fn(...args);
    } catch (error) {
      console.error('[RNN] engine callback failed', error);
    }
  }

  function spin(request = {}) {
    if (disposed) return { accepted: false, reason: 'disposed' };
    if (spinning) return { accepted: false, reason: 'already-spinning' };
    const { prizes, durationMs = 15000, intensity = 'high', reducedMotion = false } = request || {};
    if (
      !Array.isArray(prizes) ||
      prizes.length === 0 ||
      prizes.some((value) => typeof value !== 'number' || !Number.isFinite(value))
    ) {
      return { accepted: false, reason: 'invalid-prizes' };
    }
    if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs <= 0) {
      return { accepted: false, reason: 'invalid-duration' };
    }
    if (!ANIMATION_INTENSITIES.includes(intensity)) {
      return { accepted: false, reason: 'invalid-intensity' };
    }

    const reduced = Boolean(reducedMotion);
    const effectiveDuration = reduced ? Math.min(durationMs, 1500) : durationMs;
    let plan;
    try {
      plan = createSpinPlan({
        rotationStart: rotation,
        prizes,
        durationMs: effectiveDuration,
        intensity,
        ...(reduced ? { turns: 2 } : {}),
      });
    } catch {
      return { accepted: false, reason: 'invalid-prizes' };
    }

    spinning = true;
    currentPlan = plan;
    phase = 'accelerating';
    startTime = now();
    frameCrossings = 0;
    activeConfiguredDuration = durationMs;
    activeReducedMotion = reduced;
    emit(onStart, { plan });
    emit(onPhase, phase, { elapsedMs: 0, u: 0 });
    rafId = raf(tick);
    return { accepted: true, plan };
  }

  function tick() {
    rafId = 0;
    if (disposed || !spinning || !currentPlan) return;
    const plan = currentPlan;
    const elapsedMs = Math.max(0, now() - startTime);
    const u = Math.min(1, elapsedMs / plan.durationMs);
    const currentRotation = rotationAt(plan, elapsedMs, easing);
    const speed = easing.velocity(u);

    const segment = TAU / plan.segmentCount;
    const crossings = Math.floor((currentRotation - plan.rotationStart) / segment);
    if (crossings > frameCrossings) {
      frameCrossings = crossings;
      emit(onTick, {
        strength: Math.min(1, Math.max(0, speed / 1.5)),
        crossings,
        rotation: currentRotation,
        u,
      });
    }

    const nextPhase = u >= 1 ? 'landed' : phaseAt(u, easing);
    if (nextPhase !== phase) {
      phase = nextPhase;
      emit(onPhase, phase, { elapsedMs, u });
    }

    emit(onFrame, {
      rotation: currentRotation,
      elapsedMs,
      durationMs: plan.durationMs,
      u,
      speed,
      phase,
      winnerIndex: plan.winnerIndex,
    });

    if (elapsedMs >= plan.durationMs) {
      rotation = normalizeAngle(plan.targetRotation);
      spinning = false;
      phase = 'landed';
      if (segmentIndexAtPointer(rotation, plan.segmentCount) !== plan.winnerIndex) {
        throw new Error('Engine landing invariant violated');
      }
      const result = Object.freeze({
        winnerIndex: plan.winnerIndex,
        winnerAmount: plan.winnerAmount,
        rotation,
        rotationRaw: plan.targetRotation,
        durationMs: plan.durationMs,
        configuredDurationMs: activeConfiguredDuration,
        turns: plan.turns,
        segmentCount: plan.segmentCount,
        reducedMotion: activeReducedMotion,
        prizes: plan.prizes,
        plan,
      });
      lastResult = result;
      currentPlan = null;
      emit(onComplete, result);
      return;
    }

    rafId = raf(tick);
  }

  function getRotation() {
    return rotation;
  }

  function setRotation(rad) {
    if (disposed || spinning || !Number.isFinite(rad)) return false;
    rotation = rad;
    return true;
  }

  function isSpinning() {
    return spinning;
  }

  function getPhase() {
    return phase;
  }

  function getLastResult() {
    return lastResult;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (rafId) {
      try {
        caf(rafId);
      } catch {
        /* ignore */
      }
      rafId = 0;
    }
    const wasSpinning = spinning;
    spinning = false;
    currentPlan = null;
    if (wasSpinning) {
      phase = 'idle';
      emit(onCancel, { reason: 'disposed', rotation });
    }
  }

  return { spin, getRotation, setRotation, isSpinning, getPhase, getLastResult, dispose };
}
