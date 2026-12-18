import { clampDpr } from './wheel.js';
import { TAU } from './constants.js';

const DURATION_MS = 3600;
const FADE_MS = 900;
const COUNTS = Object.freeze({ low: 40, medium: 90, high: 160 });
const COLORS = Object.freeze([
  '#f5c542',
  '#ffe89a',
  '#c8102e',
  '#ff2d4b',
  '#ffffff',
  '#5b1a9c',
  '#7a1fa2',
  '#1b2a6b',
]);
const SHAPES = Object.freeze(['rect', 'ribbon', 'circle']);

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

export function createConfetti(
  canvas,
  {
    now = () => performance.now(),
    raf = (cb) => requestAnimationFrame(cb),
    caf = (id) => cancelAnimationFrame(id),
  } = {},
) {
  let ctx = null;
  if (canvas && typeof canvas.getContext === 'function') {
    try {
      ctx = canvas.getContext('2d');
    } catch {
      ctx = null;
    }
  }
  if (!canvas || !ctx) {
    return {
      burst: () => 0,
      stop() {},
      dispose() {},
    };
  }

  let particles = [];
  let rafId = 0;
  let running = false;
  let disposed = false;
  let lastTime = 0;
  let elapsed = 0;
  let width = 0;
  let height = 0;

  function clearSurface() {
    try {
      ctx.clearRect(0, 0, width, height);
    } catch {
      /* ignore */
    }
  }

  function resize() {
    const dpr = clampDpr(globalThis.devicePixelRatio);
    width = Math.max(1, typeof window !== 'undefined' ? window.innerWidth || 1 : 1);
    height = Math.max(1, typeof window !== 'undefined' ? window.innerHeight || 1 : 1);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    try {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    } catch {
      /* ignore */
    }
  }

  function makeParticle(origin, scale) {
    const shape = pick(SHAPES);
    return {
      x: origin.x,
      y: origin.y,
      vx: origin.vx,
      vy: origin.vy,
      rotation: randomBetween(0, TAU),
      vr: randomBetween(-0.22, 0.22),
      size: randomBetween(6, 14) * scale,
      shape,
      color: pick(COLORS),
      wobble: randomBetween(0, TAU),
      wobbleSpeed: randomBetween(0.08, 0.2),
    };
  }

  function seedParticles(count) {
    const scale = Math.max(0.75, Math.min(1.5, height / 800));
    const list = [];
    const leftCount = Math.round(count * 0.3);
    const rightCount = Math.round(count * 0.3);
    const showerCount = Math.max(0, count - leftCount - rightCount);
    for (let i = 0; i < leftCount; i += 1) {
      list.push(
        makeParticle(
          {
            x: width * 0.08 + randomBetween(-10, 10),
            y: height * 0.62 + randomBetween(-14, 14),
            vx: randomBetween(2.6, 8.2) * scale,
            vy: randomBetween(-9.5, -4.2) * scale,
          },
          scale,
        ),
      );
    }
    for (let i = 0; i < rightCount; i += 1) {
      list.push(
        makeParticle(
          {
            x: width * 0.92 + randomBetween(-10, 10),
            y: height * 0.62 + randomBetween(-14, 14),
            vx: randomBetween(-8.2, -2.6) * scale,
            vy: randomBetween(-9.5, -4.2) * scale,
          },
          scale,
        ),
      );
    }
    for (let i = 0; i < showerCount; i += 1) {
      list.push(
        makeParticle(
          {
            x: randomBetween(0, width),
            y: randomBetween(-height * 0.25, height * 0.05),
            vx: randomBetween(-1.6, 1.6) * scale,
            vy: randomBetween(1.2, 3.6) * scale,
          },
          scale,
        ),
      );
    }
    return list;
  }

  function stop() {
    running = false;
    if (rafId) {
      try {
        caf(rafId);
      } catch {
        /* ignore */
      }
    }
    rafId = 0;
    particles = [];
    if (width > 0 && height > 0) clearSurface();
  }

  function draw(time) {
    if (!running || disposed) return;
    rafId = 0;
    const current = typeof time === 'number' ? time : now();
    const dt = Math.max(0, Math.min(50, current - lastTime));
    lastTime = current;
    elapsed += dt;
    const f = dt / 16.67;
    const remaining = DURATION_MS - elapsed;
    const alpha = remaining < FADE_MS ? Math.max(0, remaining / FADE_MS) : 1;

    clearSurface();

    const alive = [];
    for (const p of particles) {
      p.vy += 0.28 * f;
      p.vx *= 0.992;
      p.vy *= 0.988;
      p.wobble += p.wobbleSpeed * f;
      p.x += p.vx * f + Math.sin(p.wobble) * 0.45 * f;
      p.y += p.vy * f;
      p.rotation += p.vr * f;
      if (p.y > height + 40) continue;
      alive.push(p);
      try {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rotation);
        ctx.fillStyle = p.color;
        if (p.shape === 'circle') {
          ctx.beginPath();
          ctx.arc(0, 0, p.size / 2, 0, TAU);
          ctx.fill();
        } else if (p.shape === 'ribbon') {
          ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
        } else {
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.62);
        }
        ctx.restore();
      } catch {
        /* keep the loop resilient */
      }
    }
    particles = alive;

    if (elapsed >= DURATION_MS || particles.length === 0) {
      stop();
      return;
    }
    rafId = raf(draw);
  }

  function burst({ intensity = 'high', reducedMotion = false } = {}) {
    stop();
    if (disposed || reducedMotion) return 0;
    const count = Number.isInteger(COUNTS[intensity]) ? COUNTS[intensity] : COUNTS.high;
    resize();
    particles = seedParticles(count);
    elapsed = 0;
    lastTime = now();
    running = true;
    rafId = raf(draw);
    return particles.length;
  }

  function dispose() {
    if (disposed) return;
    stop();
    disposed = true;
  }

  return { burst, stop, dispose };
}
