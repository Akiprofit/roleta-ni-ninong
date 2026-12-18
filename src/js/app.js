import '../css/main.css';
import '../css/wheel.css';
import '../css/animations.css';
import { POINTER_ANGLE } from './constants.js';
import { createStorage } from './storage.js';
import { createPrizeStore } from './prize-store.js';
import { createSettingsStore } from './settings-store.js';
import { createHistoryStore } from './history-store.js';
import { createSpinEasing, formatPeso, normalizeAngle, segmentIndexAtPointer } from './wheel-math.js';
import { createGameEngine } from './game-engine.js';
import { createSoundEngine, createNativeHaptics, createHaptics } from './sound.js';
import { createWheelRenderer } from './wheel.js';
import { createConfetti } from './confetti.js';
import { createConfirmDialog } from './confirm.js';
import { createPresentation } from './presentation.js';
import { createPrizeManager } from './panels/prize-manager.js';
import { createSettingsPanel } from './panels/settings-panel.js';
import { createHistoryPanel } from './panels/history-panel.js';
import { createResultPanel } from './panels/result-screen.js';

const PHASE_LABELS = Object.freeze({
  accelerating: 'ACCELERATING',
  cruising: 'SPINNING',
  decelerating: 'SLOWING',
  'near-stop': 'NEAR STOP',
  landed: 'RESULT',
  idle: 'READY',
});

function prefersReducedMotion() {
  try {
    return Boolean(globalThis.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);
  } catch {
    return false;
  }
}

export async function startApp(overrides = {}) {
  const app = overrides.root ?? (typeof document !== 'undefined' ? document.getElementById('app') : null);
  if (!app) return { dispose() {} };

  const storage = createStorage();
  const prizeStore = createPrizeStore(storage);
  const settingsStore = createSettingsStore(storage);
  const historyStore = createHistoryStore(storage);

  const nativeHaptics = await createNativeHaptics().catch(() => null);
  const haptics = createHaptics({
    isEnabled: () => settingsStore.get().vibrationEnabled,
    native: nativeHaptics,
  });
  const sound = (overrides.createSound ?? createSoundEngine)();

  const canvas = document.getElementById('wheel-canvas');
  const pointerEl = document.getElementById('wheel-pointer');
  const renderer = createWheelRenderer(canvas ?? document.createElement('canvas'), { pointerEl });
  const confetti = createConfetti(document.getElementById('confetti-canvas'));
  const confirm = createConfirmDialog(document.getElementById('dialog-confirm'));

  const btnSpin = document.getElementById('btn-spin');
  const btnSpinLabel = document.getElementById('btn-spin-label');
  const btnShuffle = document.getElementById('btn-shuffle');
  const hudDuration = document.getElementById('hud-duration');
  const hudStatus = document.getElementById('hud-status');
  const prizeStrip = document.getElementById('prize-strip');
  const wheelStage = document.getElementById('wheel-stage');
  const btnHistory = document.getElementById('btn-history');
  const btnPrizes = document.getElementById('btn-prizes');
  const btnSettings = document.getElementById('btn-settings');
  const btnPresent = document.getElementById('btn-present');
  const exitPresentBtn = document.getElementById('btn-exit-present');
  const toastEl = document.getElementById('app-toast');

  let disposed = false;
  let engine = null;
  let presentation = null;
  let prizePanel = null;
  let settingsPanel = null;
  let historyPanel = null;
  let resultPanel = null;
  let shuffling = false;
  let spinningReducedMotion = false;
  let lastResult = null;
  let initialRafId = null;
  let initialRafKind = null;
  let unsubPrizes = null;
  let unsubSettings = null;
  let bridge = null;
  let toastTimer = null;

  function showToast(message, { tone = 'info', durationMs = 2200 } = {}) {
    if (!toastEl) return;
    toastEl.textContent = String(message || '');
    toastEl.dataset.tone = tone;
    toastEl.classList.toggle('is-visible', Boolean(message));
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    if (message) {
      toastTimer = setTimeout(() => {
        toastEl.classList.remove('is-visible');
        toastTimer = null;
      }, Math.max(800, durationMs));
    }
  }

  function downloadTextFile(filename, text, mimeType = 'application/json') {
    const blob = new Blob([text], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.rel = 'noopener';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  function exportAppData() {
    try {
      const payload = {
        format: 'roleta-ni-ninong-backup',
        version: 1,
        exportedAt: new Date().toISOString(),
        appVersion: '1.0.0',
        data: {
          prizes: prizeStore.getPrizes(),
          settings: settingsStore.get(),
        },
      };
      const stamp = new Date().toISOString().slice(0, 10);
      downloadTextFile(`roleta-ni-ninong-backup-${stamp}.json`, JSON.stringify(payload, null, 2));
      showToast('Backup exported.', { tone: 'success' });
      return { ok: true, message: 'Backup exported.' };
    } catch (error) {
      console.error('[RNN] export failed', error);
      showToast('Export failed.', { tone: 'error' });
      return { ok: false, error: 'Export failed.' };
    }
  }

  async function importAppData(file) {
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const data = parsed && typeof parsed === 'object' && parsed.data && typeof parsed.data === 'object' ? parsed.data : parsed;
      const prizes = Array.isArray(data?.prizes) ? data.prizes : null;
      const settings = data?.settings && typeof data.settings === 'object' ? data.settings : null;
      if (!prizes && !settings) {
        return { ok: false, error: 'Invalid backup file (missing prizes/settings).' };
      }
      if (prizes) {
        const result = prizeStore.setPrizes(prizes);
        if (!result || !result.ok) {
          return { ok: false, error: (result && result.error) || 'Invalid prizes in backup file.' };
        }
      }
      if (settings) {
        settingsStore.replace(settings);
      }
      showToast('Backup imported.', { tone: 'success' });
      return { ok: true, message: 'Backup imported successfully.' };
    } catch (error) {
      console.error('[RNN] import failed', error);
      return { ok: false, error: 'Could not read that backup file.' };
    }
  }

  function exportHistoryCsv(records) {
    const rows = Array.isArray(records) ? records : [];
    if (rows.length === 0) {
      showToast('No history to export yet.', { tone: 'info' });
      return;
    }
            const escape = (value) => {
      const str = String(value ?? '');
      return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
    };
    const header = ['spinNumber', 'amount', 'timestamp', 'durationMs'];
    const lines = [header.join(',')];
    for (const record of rows) {
      lines.push([record.spinNumber, record.amount, record.timestamp, record.durationMs].map(escape).join(','));
    }
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`roleta-spin-history-${stamp}.csv`, lines.join('\n'), 'text/csv;charset=utf-8');
    showToast('History CSV exported.', { tone: 'success' });
  }

  async function copyHistorySummary(records) {
    const rows = Array.isArray(records) ? records : [];
    if (rows.length === 0) {
      showToast('No history to copy yet.', { tone: 'info' });
      return;
    }
    const lines = rows
      .slice()
      .sort((a, b) => (b.spinNumber || 0) - (a.spinNumber || 0))
      .map((r) => `#${r.spinNumber} - ${formatPeso(r.amount)} - ${r.timestamp}`);
    const text = ['Roleta ni Ninong - Spin History', ...lines].join('\n');
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.position = 'absolute';
        ta.style.left = '-9999px';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast('History copied.', { tone: 'success' });
    } catch (error) {
      console.error('[RNN] copy history failed', error);
      showToast('Could not copy history.', { tone: 'error' });
    }
  }

  const canOpenPanel = () => !engine || !engine.isSpinning();

  prizePanel = createPrizeManager({
    dialog: document.getElementById('dialog-prizes'),
    store: prizeStore,
    confirm,
    canOpen: canOpenPanel,
  });

  settingsPanel = createSettingsPanel({
    dialog: document.getElementById('dialog-settings'),
    store: settingsStore,
    confirm,
    canOpen: canOpenPanel,
    getAppVersion: () => 'v1.0.0',
    onExportData: exportAppData,
    onImportData: importAppData,
    onToggleFullscreen: () => {
      settingsPanel.close();
      void presentation.toggle();
    },
  });

  historyPanel = createHistoryPanel({
    dialog: document.getElementById('dialog-history'),
    store: historyStore,
    confirm,
    canOpen: canOpenPanel,
    onExportHistory: exportHistoryCsv,
    onCopyHistory: copyHistorySummary,
  });

  resultPanel = createResultPanel({
    dialog: document.getElementById('dialog-result'),
    confetti,
    announcer: document.getElementById('sr-announcer'),
    onSpinAgain: () => {
      void requestSpin();
    },
    onBackHome: () => {
      renderer.setHighlight(lastResult?.winnerIndex ?? null);
      renderer.render();
      if (btnSpin && typeof btnSpin.focus === 'function') {
        try {
          btnSpin.focus();
        } catch {
          /* ignore */
        }
      }
    },
  });

  presentation = createPresentation({
    body: document.body,
    onChange: syncPresentationChrome,
    canExit: () => !engine || !engine.isSpinning(),
  });

  function setHudStatus(text) {
    if (hudStatus) hudStatus.textContent = text;
  }

  function setSpinLock(locked) {
    const value = Boolean(locked);
    if (btnSpin) btnSpin.disabled = value;
    if (btnShuffle) btnShuffle.disabled = value;
    for (const btn of [btnHistory, btnPrizes, btnSettings, btnPresent]) {
      if (btn) btn.disabled = value;
    }
    document.body.classList.toggle('is-spinning', value);
    if (wheelStage) wheelStage.setAttribute('aria-busy', String(value));
    if (exitPresentBtn) {
      exitPresentBtn.setAttribute('aria-disabled', String(value));
      exitPresentBtn.classList.toggle('is-blocked', value);
    }
  }

  function renderPrizeStrip(prizes) {
    if (!prizeStrip) return;
    const frag = document.createDocumentFragment();
    const chips = [];
    for (const amount of prizes) {
      const chip = document.createElement('span');
      chip.className = 'prize-chip';
      chip.dataset.amount = String(amount);
      chip.textContent = formatPeso(amount);
      chips.push(chip);
      frag.appendChild(chip);
    }
    if (typeof prizeStrip.replaceChildren === 'function') prizeStrip.replaceChildren(frag);
    else {
      prizeStrip.textContent = '';
      prizeStrip.appendChild(frag);
    }
    if (lastResult) {
      const idx = lastResult.winnerIndex;
      const chip = chips[idx];
      const livePrizes = prizeStore.getPrizes();
      if (chip && idx === prizeStore.getLowestIndex() && livePrizes[idx] === lastResult.winnerAmount) {
        chip.classList.add('is-winner');
      }
    }
  }

  function applySettings(settings = settingsStore.get()) {
    sound.applySettings(settings);
    document.documentElement.dataset.intensity = settings.animationIntensity;
    if (hudDuration) hudDuration.textContent = `${Math.round(settings.spinDurationMs / 1000)}s`;
  }

  function syncWheel() {
    const prizes = prizeStore.getPrizes();
    renderer.setPrizes(prizes);
    renderer.resize();
    renderer.setRotation(engine.getRotation());
    renderer.render();
  }

  function syncPresentationChrome(state = {}) {
    const active = Boolean(state.active);
    const fullscreen = Boolean(state.fullscreen);
    if (exitPresentBtn) {
      exitPresentBtn.hidden = !active;
      exitPresentBtn.textContent = fullscreen ? 'Exit Fullscreen' : 'Exit Presentation';
      if (!active) {
        exitPresentBtn.setAttribute('aria-disabled', 'false');
        exitPresentBtn.classList.remove('is-blocked');
      }
    }
    if (btnPresent) {
      btnPresent.textContent = active ? 'Exit Presentation' : 'Fullscreen';
      btnPresent.setAttribute('aria-pressed', String(active));
    }
  }

  function onStart({ plan } = {}) {
    lastResult = null;
    setSpinLock(true);
    setHudStatus('SPINNING');
    renderer.setHighlight(null);
    renderer.render();
    if (btnSpinLabel) btnSpinLabel.textContent = 'SPINNING…';
    prizeStrip?.querySelector('.prize-chip.is-winner')?.classList.remove('is-winner');
    sound.startSpin(plan);
  }

  function onFrame(frame = {}) {
    const rotation = frame.rotation;
    if (typeof rotation === 'number' && Number.isFinite(rotation)) {
      renderer.setRotation(rotation);
      renderer.render();
    }
    const speed = Number.isFinite(frame.speed) ? frame.speed : 0;
    sound.setTension(Math.min(1, Math.max(0, speed / 14)));
  }

  function onPhase(phase) {
    setHudStatus(PHASE_LABELS[phase] ?? 'SPINNING');
  }

  function onTick(tick = {}) {
    const strength = Number.isFinite(tick.strength) ? tick.strength : 0;
    sound.tick(strength);
    haptics.tick(strength);
    if (!spinningReducedMotion) renderer.nudgePointer(strength);
  }

  function onCancel(info = {}) {
    lastResult = null;
    spinningReducedMotion = false;
    setSpinLock(false);
    if (btnSpinLabel) btnSpinLabel.textContent = 'SPIN!';
    setHudStatus('READY');
    if (typeof info.rotation === 'number' && Number.isFinite(info.rotation)) {
      renderer.setRotation(info.rotation);
    }
    renderer.setHighlight(null);
    renderer.render();
    if (prizeStrip) renderPrizeStrip(prizeStore.getPrizes());
    sound.stopAll();
    haptics.cancel();
  }

  function finishSpin(result) {
    const spunPrizes = Array.isArray(result.prizes) ? [...result.prizes] : prizeStore.getPrizes();
    try {
      const pointerIndex = segmentIndexAtPointer(result.rotation, spunPrizes.length);
      if (pointerIndex !== result.winnerIndex || spunPrizes[pointerIndex] !== result.winnerAmount) {
        console.error('[RNN] landing invariant mismatch', {
          pointerIndex,
          winnerIndex: result.winnerIndex,
          pointerAmount: spunPrizes[pointerIndex],
          winnerAmount: result.winnerAmount,
        });
      }
    } catch (error) {
      console.error('[RNN] landing invariant check failed', error);
    }

    lastResult = result;
    setSpinLock(false);
    if (btnSpinLabel) btnSpinLabel.textContent = 'SPIN!';
    renderer.setPrizes(spunPrizes);
    renderer.setRotation(result.rotation);
    renderer.setHighlight(result.winnerIndex);
    renderer.render();
    setHudStatus('RESULT');

    renderPrizeStrip(prizeStore.getPrizes());
    if (prizeStrip) {
      const chips = [...prizeStrip.querySelectorAll('.prize-chip')];
      const chip = chips[result.winnerIndex];
      if (chip && prizeStore.getLowestIndex() === result.winnerIndex) chip.classList.add('is-winner');
    }

    try {
      historyStore.add({ amount: result.winnerAmount, durationMs: result.durationMs });
    } catch (error) {
      console.error('[RNN] failed to record history', error);
    }

    sound.land();
    sound.celebrate();
    haptics.success();
    resultPanel.show({
      amount: result.winnerAmount,
      intensity: settingsStore.get().animationIntensity,
      reducedMotion: spinningReducedMotion,
    });
  }

  async function requestSpin() {
    if (disposed) return false;
    try {
      if (shuffling || engine.isSpinning() || resultPanel.isOpen()) return false;
      const settings = settingsStore.get();
      const prizes = prizeStore.getPrizes();
      spinningReducedMotion = prefersReducedMotion();
      try {
        const pendingUnlock = sound.unlock();
        if (pendingUnlock && typeof pendingUnlock.catch === 'function') pendingUnlock.catch(() => {});
      } catch (error) {
        console.error('[RNN] audio unlock failed', error);
      }
      const accepted = engine.spin({
        prizes,
        durationMs: settings.spinDurationMs,
        intensity: settings.animationIntensity,
        reducedMotion: spinningReducedMotion,
      });
      if (!accepted || !accepted.accepted) {
        setHudStatus('READY');
        return false;
      }
      return true;
    } catch (error) {
      console.error('[RNN] spin request failed', error);
      setHudStatus('READY');
      return false;
    }
  }

  engine = (overrides.createEngine ?? createGameEngine)({
    easing: createSpinEasing(),
    onStart,
    onFrame,
    onPhase,
    onTick,
    onComplete: finishSpin,
    onCancel,
  });

  function onBtnSpinClick() {
    void requestSpin();
  }

  function swapTwo(values, aIndex, bIndex) {
    const out = [...values];
    if (out.length < 2) return out;
    let a = Number.isInteger(aIndex) ? aIndex : Math.floor(Math.random() * out.length);
    let b = Number.isInteger(bIndex) ? bIndex : Math.floor(Math.random() * (out.length - 1));
    a = ((a % out.length) + out.length) % out.length;
    b = ((b % out.length) + out.length) % out.length;
    if (b >= a) b += 1;
    if (b >= out.length) b = 0;
    if (a === b) b = (a + 1) % out.length;
    const tmp = out[a];
    out[a] = out[b];
    out[b] = tmp;
    return out;
  }

  async function onBtnShuffleClick() {
    if (disposed || shuffling) return;
    if ((engine && engine.isSpinning()) || (resultPanel && resultPanel.isOpen())) return;
    const prizes = prizeStore.getPrizes();
    if (prizes.length < 2) return;

    shuffling = true;
    if (btnShuffle) {
      btnShuffle.disabled = true;
      btnShuffle.classList.add('is-shuffling');
      btnShuffle.setAttribute('aria-busy', 'true');
    }
    if (prizeStrip) prizeStrip.classList.add('is-shuffling');
    if (wheelStage) wheelStage.classList.add('is-shuffling');

    const reduce = prefersReducedMotion();
    const swapSteps = reduce ? 3 : 8;
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    let current = [...prizes];
    try {
      for (let step = 0; step < swapSteps; step += 1) {
        if (disposed) return;
        // Real placement swaps (randomized): each step actually swaps two prize positions.
        // This is visual+state order only.
        current = swapTwo(current);
        renderer.setPrizes(current);
        renderer.setHighlight(null);
        renderer.render();
        renderPrizeStrip(current);
        if (step < swapSteps - 1) await wait(reduce ? 140 : 170);
      }

      // Ensure the final order is actually different, then persist the real placement.
      if (current.every((value, index) => value === prizes[index]) && current.length > 1) {
        current = swapTwo(current, 0, 1);
        renderer.setPrizes(current);
        renderer.setHighlight(null);
        renderer.render();
        renderPrizeStrip(current);
      }
      const result = prizeStore.setPrizes(current);
      if (!result?.ok) {
        throw new Error(result?.error || 'Failed to save shuffled prizes.');
      }
      showToast('Prizes shuffled.', { tone: 'success', durationMs: 1600 });
    } catch (error) {
      console.error('[RNN] shuffle failed', error);
      showToast('Shuffle failed.', { tone: 'error' });
      try {
        const fallback = prizeStore.getPrizes();
        renderer.setPrizes(fallback);
        renderer.setHighlight(null);
        renderer.render();
        renderPrizeStrip(fallback);
      } catch {
        // ignore fallback render errors
      }
    } finally {
      if (prizeStrip) prizeStrip.classList.remove('is-shuffling');
      if (wheelStage) wheelStage.classList.remove('is-shuffling');
      if (btnShuffle) {
        btnShuffle.classList.remove('is-shuffling');
        btnShuffle.removeAttribute('aria-busy');
        btnShuffle.disabled = Boolean(engine && engine.isSpinning());
      }
      shuffling = false;
    }
  }
  function onBtnHistoryClick() {
    historyPanel.open();
  }
  function onBtnPrizesClick() {
    prizePanel.open();
  }
  function onBtnSettingsClick() {
    settingsPanel.open();
  }
  function onBtnPresentClick() {
    if (engine.isSpinning()) return;
    void presentation.toggle();
  }
  function onExitPresentClick() {
    void presentation.exit();
  }
  function onFirstPointerDown() {
    try {
      const pendingUnlock = sound.unlock();
      if (pendingUnlock && typeof pendingUnlock.catch === 'function') pendingUnlock.catch(() => {});
    } catch (error) {
      console.error('[RNN] audio unlock failed', error);
    }
  }
  function onVisibilityChange() {
    if (disposed) return;
    try {
      if (document.hidden) {
        const pending = sound.suspend();
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      } else {
        const pending = sound.resume();
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
      }
    } catch (error) {
      console.error('[RNN] audio visibility handling failed', error);
    }
  }

  btnSpin?.addEventListener('click', onBtnSpinClick);
  btnShuffle?.addEventListener('click', () => {
    void onBtnShuffleClick();
  });
  btnHistory?.addEventListener('click', onBtnHistoryClick);
  btnPrizes?.addEventListener('click', onBtnPrizesClick);
  btnSettings?.addEventListener('click', onBtnSettingsClick);
  btnPresent?.addEventListener('click', onBtnPresentClick);
  exitPresentBtn?.addEventListener('click', onExitPresentClick);
  window.addEventListener('pointerdown', onFirstPointerDown, { once: true, passive: true });
  document.addEventListener('visibilitychange', onVisibilityChange);

  unsubPrizes = prizeStore.subscribe(() => {
    lastResult = null;
    renderer.setHighlight(null);
    renderPrizeStrip(prizeStore.getPrizes());
    renderer.setPrizes(prizeStore.getPrizes());
    renderer.render();
  });
  unsubSettings = settingsStore.subscribe(() => applySettings());

  applySettings();
  renderPrizeStrip(prizeStore.getPrizes());
  setHudStatus('READY');
  syncPresentationChrome({ active: false, fullscreen: false });
  syncWheel();
  if (typeof globalThis.requestAnimationFrame === 'function') {
    initialRafKind = 'raf';
    initialRafId = globalThis.requestAnimationFrame(() => {
      initialRafId = null;
      initialRafKind = null;
      if (!disposed) syncWheel();
    });
  } else {
    initialRafKind = 'timeout';
    initialRafId = setTimeout(() => {
      initialRafId = null;
      initialRafKind = null;
      if (!disposed) syncWheel();
    }, 0);
  }

  const getSnapshot = () => {
    const prizes = [...prizeStore.getPrizes()];
    const rotation = engine.getRotation();
    const last = lastResult;
    return Object.freeze({
      isSpinning: engine.isSpinning(),
      phase: engine.getPhase(),
      rotation,
      rotationNormalized: normalizeAngle(rotation),
      pointerAngle: POINTER_ANGLE,
      segmentIndexAtPointer: segmentIndexAtPointer(rotation, prizes.length),
      segmentCount: prizes.length,
      prizes: Object.freeze(prizes),
      lowestIndex: prizeStore.getLowestIndex(),
      lowestAmount: prizeStore.getLowestAmount(),
      settings: Object.freeze({ ...settingsStore.get() }),
      historyCount: historyStore.getAll().length,
      presentationActive: presentation.isActive(),
      lastResult: last
        ? Object.freeze({
            winnerIndex: last.winnerIndex,
            winnerAmount: last.winnerAmount,
            durationMs: last.durationMs,
            configuredDurationMs: last.configuredDurationMs,
            rotation: last.rotation,
            rotationRaw: last.rotationRaw,
            reducedMotion: last.reducedMotion,
            turns: last.turns,
          })
        : null,
    });
  };

  bridge = Object.freeze({ getSnapshot });
  window.__RNN__ = bridge;

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (initialRafId !== null) {
      try {
        if (initialRafKind === 'raf' && typeof globalThis.cancelAnimationFrame === 'function') {
          globalThis.cancelAnimationFrame(initialRafId);
        } else {
          clearTimeout(initialRafId);
        }
      } catch {
        /* ignore */
      }
      initialRafId = null;
    }
    btnSpin?.removeEventListener('click', onBtnSpinClick);
    btnHistory?.removeEventListener('click', onBtnHistoryClick);
    btnPrizes?.removeEventListener('click', onBtnPrizesClick);
    btnSettings?.removeEventListener('click', onBtnSettingsClick);
    btnPresent?.removeEventListener('click', onBtnPresentClick);
    exitPresentBtn?.removeEventListener('click', onExitPresentClick);
    window.removeEventListener('pointerdown', onFirstPointerDown);
    document.removeEventListener('visibilitychange', onVisibilityChange);

    try {
      engine?.dispose();
    } catch (error) {
      console.error('[RNN] engine dispose failed', error);
    }
    try {
      presentation?.dispose();
    } catch (error) {
      console.error('[RNN] presentation dispose failed', error);
    }
    prizePanel?.dispose();
    settingsPanel?.dispose();
    historyPanel?.dispose();
    resultPanel?.dispose();
    confirm.dispose();
    if (typeof unsubPrizes === 'function') unsubPrizes();
    if (typeof unsubSettings === 'function') unsubSettings();
    unsubPrizes = null;
    unsubSettings = null;
    confetti.dispose();
    renderer.destroy();
    sound.dispose();
    haptics.cancel();
    if (window.__RNN__ === bridge) delete window.__RNN__;
    bridge = null;
  }

  return { dispose };
}

if (typeof document !== 'undefined' && document.getElementById('app') && !globalThis.__RNN_TEST__) {
  startApp().catch((error) => {
    console.error('[RNN] failed to start', error);
  });
}
