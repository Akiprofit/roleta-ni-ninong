const PANEL_MARKUP = `
  <div class="panel__header">
    <h2 id="settings-title" class="panel__title">Settings</h2>
    <button class="panel__close" type="button" data-testid="settings-close" aria-label="Close settings">×</button>
  </div>
  <div class="panel__body">
    <div class="field">
      <span class="field__label" id="duration-label">Spin Duration</span>
      <div class="segmented" role="group" aria-labelledby="duration-label">
        <button class="segmented__btn" type="button" data-testid="duration-option" data-ms="5000">5s</button>
        <button class="segmented__btn" type="button" data-testid="duration-option" data-ms="10000">10s</button>
        <button class="segmented__btn" type="button" data-testid="duration-option" data-ms="15000">15s</button>
        <button class="segmented__btn" type="button" data-testid="duration-option" data-ms="20000">20s</button>
        <button class="segmented__btn" type="button" data-testid="duration-option" data-ms="30000">30s</button>
      </div>
    </div>

    <div class="field">
      <label class="field__label" for="set-master">Master Volume <output id="set-master-value" for="set-master">80%</output></label>
      <input class="range" id="set-master" data-testid="set-master" type="range" min="0" max="1" step="0.05" />
    </div>
    <div class="field">
      <label class="field__label" for="set-music">Music Volume <output id="set-music-value" for="set-music">50%</output></label>
      <input class="range" id="set-music" data-testid="set-music" type="range" min="0" max="1" step="0.05" />
    </div>
    <div class="field">
      <label class="field__label" for="set-sfx">Sound Effects Volume <output id="set-sfx-value" for="set-sfx">80%</output></label>
      <input class="range" id="set-sfx" data-testid="set-sfx" type="range" min="0" max="1" step="0.05" />
    </div>

    <div>
      <div class="toggle-row"><span class="field__label" id="sound-label">Sound Effects (Mute All)</span>
        <input class="switch" id="set-sound" data-testid="set-sound" type="checkbox" aria-labelledby="sound-label" /></div>
      <div class="toggle-row"><span class="field__label" id="vibration-label">Vibration</span>
        <input class="switch" id="set-vibration" data-testid="set-vibration" type="checkbox" aria-labelledby="vibration-label" /></div>
    </div>

    <div class="field">
      <span class="field__label" id="intensity-label">Animation Intensity</span>
      <div class="segmented" role="group" aria-labelledby="intensity-label">
        <button class="segmented__btn" type="button" data-testid="intensity-option" data-value="low">Low</button>
        <button class="segmented__btn" type="button" data-testid="intensity-option" data-value="medium">Medium</button>
        <button class="segmented__btn" type="button" data-testid="intensity-option" data-value="high">High</button>
      </div>
    </div>

    <button id="btn-settings-fullscreen" data-testid="settings-fullscreen" class="btn btn--ghost" type="button">Toggle Fullscreen</button>

    <div class="field settings-data">
      <span class="field__label">Data &amp; Backup</span>
      <p class="field__hint">Export/import prizes and settings as a JSON file for reuse on another device.</p>
      <div class="settings-data__actions">
        <button id="btn-settings-export" data-testid="settings-export" class="btn btn--ghost" type="button">Export Data</button>
        <button id="btn-settings-import" data-testid="settings-import" class="btn btn--ghost" type="button">Import Data</button>
        <input id="settings-import-file" data-testid="settings-import-file" type="file" accept="application/json,.json" hidden />
      </div>
      <p class="settings-data__status" id="settings-data-status" data-testid="settings-data-status" role="status" aria-live="polite" hidden></p>
    </div>

    <details class="about-panel" data-testid="about-panel">
      <summary class="about-panel__summary">About / Help</summary>
      <div class="about-panel__body">
        <p class="about-panel__name">Roleta ni Ninong <span id="settings-app-version" class="about-panel__version"></span></p>
        <p class="field__hint">Offline party prize wheel for ninongs/ninangs. Add prizes, press SPIN, then reveal the result on the big screen.</p>
        <ul class="about-panel__list">
          <li><strong>Shuffle:</strong> shuffles the prize placement/order on the wheel.</li>
          <li><strong>Tips:</strong> use Presentation Mode for events, keep sound/haptics on for impact, and export data before switching devices.</li>
        </ul>
      </div>
    </details>
  </div>
  <div class="panel__footer">
    <button id="btn-settings-reset" data-testid="settings-reset" class="btn btn--danger" type="button">Reset Settings</button>
    <button id="btn-settings-done" data-testid="settings-done" class="btn btn--gold" type="button">Done</button>
  </div>
`;

const SLIDER_KEYS = Object.freeze({
  'set-master': 'masterVolume',
  'set-music': 'musicVolume',
  'set-sfx': 'sfxVolume',
});

const INERT = Object.freeze({ open: () => false, close() {}, refresh() {}, dispose() {} });

function percentText(value) {
  return `${Math.round(value * 100)}%`;
}

export function createSettingsPanel({
  dialog,
  store,
  confirm,
  onToggleFullscreen = () => {},
  onExportData = () => {},
  onImportData = async () => ({ ok: false, error: 'Import unavailable.' }),
  getAppVersion = () => '',
  canOpen = () => true,
} = {}) {
  if (!dialog || !store || typeof store.get !== 'function' || typeof store.update !== 'function') {
    return { ...INERT };
  }

  if (!dialog.firstElementChild) dialog.innerHTML = PANEL_MARKUP;

  const durationButtons = [...dialog.querySelectorAll('[data-testid="duration-option"]')];
  const intensityButtons = [...dialog.querySelectorAll('[data-testid="intensity-option"]')];
  const sliders = ['set-master', 'set-music', 'set-sfx']
    .map((id) => dialog.querySelector(`#${id}`))
    .filter(Boolean);
  const outputs = {
    'set-master': dialog.querySelector('#set-master-value'),
    'set-music': dialog.querySelector('#set-music-value'),
    'set-sfx': dialog.querySelector('#set-sfx-value'),
  };
  const soundToggle = dialog.querySelector('#set-sound');
  const vibrationToggle = dialog.querySelector('#set-vibration');
  const closeBtn = dialog.querySelector('[data-testid="settings-close"]');
  const doneBtn = dialog.querySelector('#btn-settings-done');
  const importFile = dialog.querySelector('[data-testid="settings-import-file"]');
  const dataStatus = dialog.querySelector('[data-testid="settings-data-status"]');
  const versionEl = dialog.querySelector('#settings-app-version');

  let disposed = false;

  function setDataStatus(message = '', isError = false) {
    if (!dataStatus) return;
    dataStatus.textContent = message;
    dataStatus.classList.toggle('is-error', Boolean(message) && Boolean(isError));
    dataStatus.classList.toggle('is-success', Boolean(message) && !isError);
    dataStatus.hidden = !message;
  }

  function refresh() {
    if (disposed) return;
    const s = store.get();
    for (const btn of durationButtons) {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.ms) === s.spinDurationMs));
    }
    for (const btn of intensityButtons) {
      btn.setAttribute('aria-pressed', String(btn.dataset.value === s.animationIntensity));
    }
    for (const slider of sliders) {
      const key = SLIDER_KEYS[slider.id];
      if (!key) continue;
      slider.value = String(s[key]);
      const out = outputs[slider.id];
      if (out) out.textContent = percentText(s[key]);
    }
    if (soundToggle) soundToggle.checked = Boolean(s.soundEnabled);
    if (vibrationToggle) vibrationToggle.checked = Boolean(s.vibrationEnabled);
    if (versionEl && !versionEl.textContent) {
      try {
        versionEl.textContent = String(getAppVersion() || '').trim();
      } catch {
        versionEl.textContent = '';
      }
    }
  }

  function close() {
    if (!dialog) return;
    try {
      if (typeof dialog.close === 'function') {
        if (dialog.open || dialog.hasAttribute('open')) dialog.close();
      }
    } catch {
      /* ignore */
    }
    try {
      dialog.removeAttribute('open');
    } catch {
      /* ignore */
    }
  }

  function open() {
    if (disposed) return false;
    let allowed;
    try {
      allowed = Boolean(canOpen());
    } catch {
      allowed = false;
    }
    if (!allowed) return false;
    refresh();
    try {
      if (typeof dialog.showModal === 'function') {
        if (!dialog.open) dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    } catch {
      try {
        dialog.setAttribute('open', '');
      } catch {
        /* ignore */
      }
    }
    const target = dialog.querySelector('[aria-pressed="true"]') ?? doneBtn ?? closeBtn;
    if (target && typeof target.focus === 'function') {
      try {
        target.focus();
      } catch {
        /* ignore */
      }
    }
    return true;
  }

  async function handleImportFile(file) {
    if (!file) return;
    setDataStatus('Importing data…', false);
    try {
      const result = await onImportData(file);
      if (result && result.ok) {
        setDataStatus(result.message || 'Data imported.', false);
      } else {
        setDataStatus((result && result.error) || 'Import failed.', true);
      }
    } catch (error) {
      console.error('[RNN] import failed', error);
      setDataStatus('Import failed. Please choose a valid backup file.', true);
    }
  }

  async function handleReset() {
    if (disposed) return;
    if (!confirm || typeof confirm.ask !== 'function') return;
    let ok;
    try {
      ok = await confirm.ask({
        title: 'Reset Settings?',
        message: 'This restores the default duration (15s), volumes, sound, vibration and High animation intensity.',
        confirmLabel: 'Reset',
        danger: true,
      });
    } catch {
      ok = false;
    }
    if (disposed || !ok) return;
    if (typeof store.reset === 'function') store.reset();
  }

  function onClick(event) {
    if (disposed) return;
    const target = event.target;
    if (!(target instanceof Element)) return;

    if (target.closest('[data-testid="settings-close"]') || target.closest('[data-testid="settings-done"]')) {
      close();
      return;
    }

    const durationBtn = target.closest('[data-testid="duration-option"]');
    if (durationBtn && dialog.contains(durationBtn)) {
      const ms = Number(durationBtn.getAttribute('data-ms'));
      if (Number.isFinite(ms)) store.update({ spinDurationMs: ms });
      return;
    }

    const intensityBtn = target.closest('[data-testid="intensity-option"]');
    if (intensityBtn && dialog.contains(intensityBtn)) {
      const value = intensityBtn.getAttribute('data-value');
      if (value) store.update({ animationIntensity: value });
      return;
    }

    const fullscreen = target.closest('#btn-settings-fullscreen');
    if (fullscreen && dialog.contains(fullscreen)) {
      try {
        onToggleFullscreen();
      } catch (error) {
        console.error('[RNN] fullscreen toggle failed', error);
      }
      return;
    }

    const exportAction = target.closest('[data-testid="settings-export"]');
    if (exportAction && dialog.contains(exportAction)) {
      try {
        const result = onExportData();
        if (result && result.ok === false) setDataStatus(result.error || 'Export failed.', true);
        else setDataStatus((result && result.message) || 'Data exported.', false);
      } catch (error) {
        console.error('[RNN] export failed', error);
        setDataStatus('Export failed.', true);
      }
      return;
    }

    const importAction = target.closest('[data-testid="settings-import"]');
    if (importAction && dialog.contains(importAction)) {
      if (importFile) {
        importFile.value = '';
        importFile.click();
      }
      return;
    }

    const reset = target.closest('#btn-settings-reset');
    if (reset && dialog.contains(reset)) {
      void handleReset();
      return;
    }

    if (target === dialog) close();
  }

  function onInput(event) {
    if (disposed) return;
    const input = event.target;
    if (!input || input.type !== 'range') return;
    const key = SLIDER_KEYS[input.id];
    if (!key) return;
    const value = Number(input.value);
    const out = outputs[input.id];
    if (out) out.textContent = percentText(Number.isFinite(value) ? value : 0);
    store.update({ [key]: value });
  }

  function onChange(event) {
    if (disposed) return;
    const input = event.target;
    if (!input) return;
    if (input.id === 'set-sound') store.update({ soundEnabled: Boolean(input.checked) });
    else if (input.id === 'set-vibration') store.update({ vibrationEnabled: Boolean(input.checked) });
  }

  function onCancel(event) {
    if (disposed) return;
    event.preventDefault();
    close();
  }

  function onImportChange(event) {
    const file = event.target && event.target.files ? event.target.files[0] : null;
    void handleImportFile(file);
  }

  dialog.addEventListener('click', onClick);
  dialog.addEventListener('input', onInput);
  dialog.addEventListener('change', onChange);
  dialog.addEventListener('cancel', onCancel);
  if (importFile) importFile.addEventListener('change', onImportChange);

  let unsubscribe = null;
  if (typeof store.subscribe === 'function') {
    unsubscribe = store.subscribe(() => refresh());
  }

  refresh();

  function dispose() {
    if (disposed) return;
    disposed = true;
    dialog.removeEventListener('click', onClick);
    dialog.removeEventListener('input', onInput);
    dialog.removeEventListener('change', onChange);
    dialog.removeEventListener('cancel', onCancel);
    if (importFile) importFile.removeEventListener('change', onImportChange);
    if (typeof unsubscribe === 'function') {
      try {
        unsubscribe();
      } catch {
        /* ignore */
      }
    }
    unsubscribe = null;
    close();
  }

  return { open, close, refresh, dispose };
}
