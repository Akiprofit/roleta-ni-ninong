import { TAU } from './constants.js';
import { formatPeso } from './wheel-math.js';

const PALETTE = Object.freeze([
  Object.freeze({ fill: '#c8102e', text: '#fff7e0', light: false }), // crimson
  Object.freeze({ fill: '#f5c542', text: '#140a05', light: true }), // gold
  Object.freeze({ fill: '#5b1a9c', text: '#fff7e0', light: false }), // royal purple
  Object.freeze({ fill: '#1b2a6b', text: '#fff7e0', light: false }), // deep royal blue
  Object.freeze({ fill: '#ffd98a', text: '#140a05', light: true }), // champagne gold
  Object.freeze({ fill: '#8e1bb0', text: '#fff7e0', light: false }), // violet
]);

const DISPLAY_FONT = "'Arial Black', 'Segoe UI Black', 'Roboto Black', Impact, system-ui, sans-serif";
const BODY_FONT = "system-ui, 'Segoe UI', Roboto, Arial, sans-serif";

export function pickSegmentStyle(index, count) {
  const safeIndex = Number.isInteger(index) && index >= 0 ? index : 0;
  const safeCount = Number.isInteger(count) && count > 0 ? count : 1;
  let style = PALETTE[safeIndex % PALETTE.length];
  if (safeIndex === safeCount - 1 && safeCount > 1 && style.fill === PALETTE[0].fill) {
    style = PALETTE[2];
  }
  return { ...style };
}

export function clampDpr(dpr) {
  return Number.isFinite(dpr) && dpr > 0 ? Math.min(2, Math.max(1, dpr)) : 1;
}

function isFiniteList(list) {
  return Array.isArray(list) && list.length > 0 && list.every((v) => typeof v === 'number' && Number.isFinite(v));
}

export function createWheelRenderer(canvas, { pointerEl = null } = {}) {
  let ctx = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    ctx = null;
  }

  let prizes = [];
  let rotation = 0;
  let highlight = null;
  let layer = null;
  let size = 0;
  let dpr = clampDpr(globalThis.devicePixelRatio);
  let destroyed = false;
  let pointerAnim = null;
  let resizeObserver = null;
  let resizeHandle = null;

  function render() {
    if (destroyed || !ctx || !size || !layer) return;
    const c = size / 2;
    try {
      ctx.clearRect(0, 0, size, size);
      ctx.save();
      ctx.translate(c, c);
      ctx.rotate(rotation);
      ctx.drawImage(layer, -c, -c, size, size);
      ctx.restore();
      if (highlight !== null) drawHighlight(c);
    } catch {
      /* keep rendering resilient on hostile canvases */
    }
  }

  function drawHighlight(c) {
    if (!ctx || prizes.length === 0) return;
    const R = c * 0.985;
    const seg = TAU / prizes.length;
    const angle = rotation + (highlight + 0.5) * seg;
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, R * 0.965, -seg / 2, seg / 2);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 240, 180, 0.26)';
    ctx.fill();
    ctx.lineWidth = Math.max(3, R * 0.012);
    ctx.strokeStyle = '#ffe89a';
    ctx.shadowColor = '#ffe89a';
    ctx.shadowBlur = R * 0.05;
    ctx.stroke();
    ctx.restore();
  }

  function buildLayer() {
    if (!layer || !size) return;
    const lctx = layer.getContext('2d');
    if (!lctx) return;
    const c = size / 2;
    const R = c * 0.985;
    const N = prizes.length;
    const seg = N > 0 ? TAU / N : TAU;

    try {
      lctx.clearRect(0, 0, size, size);
      lctx.fillStyle = '#0a0716';
      lctx.beginPath();
      lctx.arc(c, c, c, 0, TAU);
      lctx.fill();

      if (N > 0) {
        // Wedges
        for (let i = 0; i < N; i += 1) {
          const style = pickSegmentStyle(i, N);
          lctx.beginPath();
          lctx.moveTo(c, c);
          lctx.arc(c, c, R * 0.965, i * seg, (i + 1) * seg);
          lctx.closePath();
          lctx.fillStyle = style.fill;
          lctx.fill();
          lctx.lineWidth = Math.max(1, R * 0.006);
          lctx.strokeStyle = 'rgba(20, 10, 5, 0.35)';
          lctx.stroke();
        }

        // Rim ring
        lctx.beginPath();
        lctx.arc(c, c, R * 0.9825, 0, TAU);
        lctx.lineWidth = Math.max(2, R * 0.035);
        lctx.strokeStyle = '#2b1a07';
        lctx.stroke();
        lctx.beginPath();
        lctx.arc(c, c, R * 0.965, 0, TAU);
        lctx.lineWidth = Math.max(1, R * 0.008);
        lctx.strokeStyle = '#f5c542';
        lctx.stroke();

        // Gold dividers between wedges
        const goldWidth = Math.max(2, R * 0.008);
        for (let i = 0; i < N; i += 1) {
          const a = i * seg;
          const x0 = c + Math.cos(a) * R * 0.2;
          const y0 = c + Math.sin(a) * R * 0.2;
          const x1 = c + Math.cos(a) * R * 0.965;
          const y1 = c + Math.sin(a) * R * 0.965;
          lctx.beginPath();
          lctx.moveTo(x0, y0);
          lctx.lineTo(x1, y1);
          lctx.lineWidth = goldWidth + 2;
          lctx.strokeStyle = '#7a5410';
          lctx.stroke();
          lctx.beginPath();
          lctx.moveTo(x0, y0);
          lctx.lineTo(x1, y1);
          lctx.lineWidth = goldWidth;
          lctx.strokeStyle = '#ffe89a';
          lctx.stroke();
        }

        // Radial labels
        const countCap = 0.476 * Math.sin(Math.PI / Math.max(2, N));
        const baseFont = Math.max(11, R * Math.min(0.115, countCap));
        for (let i = 0; i < N; i += 1) {
          const style = pickSegmentStyle(i, N);
          const label = formatPeso(prizes[i]);
          lctx.save();
          lctx.translate(c, c);
          lctx.rotate((i + 0.5) * seg);
          lctx.textAlign = 'right';
          lctx.textBaseline = 'middle';
          lctx.fillStyle = style.text;
          let fs = baseFont;
          lctx.font = `900 ${fs}px ${DISPLAY_FONT}`;
          while (lctx.measureText(label).width > R * 0.6 && fs > 8) {
            fs -= 1;
            lctx.font = `900 ${fs}px ${DISPLAY_FONT}`;
          }
          lctx.fillText(label, R * 0.88, 0);
          lctx.restore();
        }

        // Bulb rim highlights
        const bulbs = 20;
        for (let b = 0; b < bulbs; b += 1) {
          const a = (b / bulbs) * TAU;
          const bx = c + Math.cos(a) * R * 0.985;
          const by = c + Math.sin(a) * R * 0.985;
          lctx.beginPath();
          lctx.arc(bx, by, Math.max(1.5, R * 0.016), 0, TAU);
          lctx.fillStyle = b % 2 === 0 ? '#fff3c4' : '#ffd98a';
          lctx.fill();
        }
      }

      // Hub emblem
      lctx.beginPath();
      lctx.arc(c, c, R * 0.215, 0, TAU);
      const hubGrad = lctx.createRadialGradient(c - R * 0.05, c - R * 0.06, R * 0.02, c, c, R * 0.215);
      hubGrad.addColorStop(0, '#1b0b3a');
      hubGrad.addColorStop(1, '#05030f');
      lctx.fillStyle = hubGrad;
      lctx.fill();
      lctx.lineWidth = Math.max(3, R * 0.028);
      lctx.strokeStyle = '#f5c542';
      lctx.stroke();
      lctx.beginPath();
      lctx.arc(c, c, R * 0.17, 0, TAU);
      lctx.lineWidth = Math.max(1, R * 0.008);
      lctx.strokeStyle = '#ffe89a';
      lctx.stroke();

      lctx.textAlign = 'center';
      lctx.textBaseline = 'middle';
      lctx.fillStyle = '#fff7e0';
      lctx.font = `700 ${Math.max(8, R * 0.034)}px ${BODY_FONT}`;
      lctx.fillText('ROLETA', c, c - R * 0.105);
      lctx.fillStyle = '#ffe89a';
      lctx.font = `900 ${Math.max(12, R * 0.105)}px ${DISPLAY_FONT}`;
      lctx.fillText('RNN', c, c + R * 0.005);
      lctx.fillStyle = '#fff7e0';
      lctx.font = `700 ${Math.max(8, R * 0.03)}px ${BODY_FONT}`;
      lctx.fillText('NI NINONG', c, c + R * 0.108);
    } catch {
      /* keep layer build defensive */
    }
  }

  function resize() {
    if (destroyed || !ctx) return false;
    dpr = clampDpr(globalThis.devicePixelRatio);
    let rect;
    try {
      rect = canvas.getBoundingClientRect();
    } catch {
      return false;
    }
    if (!rect) return false;
    const cssSize = Math.min(rect.width, rect.height);
    if (!(cssSize > 0)) return false;
    const pixelSize = Math.max(1, Math.round(cssSize * dpr));
    if (pixelSize === size && layer) return false;
    size = pixelSize;
    canvas.width = size;
    canvas.height = size;
    layer = document.createElement('canvas');
    layer.width = size;
    layer.height = size;
    buildLayer();
    render();
    return true;
  }

  function scheduleResize() {
    if (destroyed || !ctx || resizeHandle !== null) return;
    const run = () => {
      resizeHandle = null;
      resize();
    };
    if (typeof globalThis.requestAnimationFrame === 'function') {
      resizeHandle = { type: 'raf', id: globalThis.requestAnimationFrame(run) };
    } else {
      resizeHandle = { type: 'timeout', id: setTimeout(run, 16) };
    }
  }

  function cancelScheduledResize() {
    if (resizeHandle === null) return;
    try {
      if (resizeHandle.type === 'raf' && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(resizeHandle.id);
      } else if (resizeHandle.type === 'timeout') {
        clearTimeout(resizeHandle.id);
      }
    } catch {
      /* ignore */
    }
    resizeHandle = null;
  }

  if (ctx) {
    if (typeof ResizeObserver !== 'undefined') {
      try {
        resizeObserver = new ResizeObserver(scheduleResize);
        resizeObserver.observe(canvas);
      } catch {
        resizeObserver = null;
      }
    }
    if (!resizeObserver && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('resize', scheduleResize);
    }
  }

  function setPrizes(list) {
    if (!isFiniteList(list)) throw new TypeError('Prizes must be a non-empty array of finite numbers.');
    prizes = [...list];
    if (highlight !== null && highlight >= prizes.length) highlight = null;
    if (!destroyed && size && layer) {
      buildLayer();
      render();
    }
  }

  function setHighlight(index) {
    if (index === null || index === undefined) {
      highlight = null;
      render();
      return;
    }
    if (!Number.isInteger(index) || index < 0 || index >= prizes.length) {
      throw new RangeError('Highlight index is out of range.');
    }
    highlight = index;
    render();
  }

  function setRotation(rad) {
    if (typeof rad !== 'number' || !Number.isFinite(rad)) {
      throw new TypeError('Rotation must be a finite number.');
    }
    rotation = rad;
    render();
  }

  function nudgePointer(strength = 1) {
    if (destroyed || !pointerEl || typeof pointerEl.animate !== 'function') return;
    const raw = typeof strength === 'number' && Number.isFinite(strength) ? strength : 0;
    const s = Math.min(1, Math.max(0, raw));
    try {
      if (pointerAnim && typeof pointerAnim.cancel === 'function') pointerAnim.cancel();
      pointerAnim = pointerEl.animate(
        [
          { transform: 'translateX(-50%) rotate(0deg)' },
          { transform: `translateX(-50%) rotate(${-11 * s}deg)` },
          { transform: `translateX(-50%) rotate(${3 * s}deg)` },
          { transform: 'translateX(-50%) rotate(0deg)' },
        ],
        { duration: 90 + 45 * s, easing: 'ease-out' },
      );
    } catch {
      pointerAnim = null;
    }
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelScheduledResize();
    if (resizeObserver) {
      try {
        resizeObserver.disconnect();
      } catch {
        /* ignore */
      }
      resizeObserver = null;
    } else if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('resize', scheduleResize);
    }
    if (pointerAnim && typeof pointerAnim.cancel === 'function') {
      try {
        pointerAnim.cancel();
      } catch {
        /* ignore */
      }
    }
    pointerAnim = null;
    layer = null;
    try {
      canvas.width = 0;
      canvas.height = 0;
    } catch {
      /* ignore */
    }
    ctx = null;
  }

  return { setPrizes, setHighlight, setRotation, render, resize, nudgePointer, destroy };
}
