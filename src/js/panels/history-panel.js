import { formatPeso } from '../wheel-math.js';

const DATE_FORMAT = new Intl.DateTimeFormat('en-PH', { month: 'short', day: 'numeric', year: 'numeric' });
const TIME_FORMAT = new Intl.DateTimeFormat('en-PH', { hour: 'numeric', minute: '2-digit' });

export function formatHistoryDate(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return 'Unknown date';
  try {
    return DATE_FORMAT.format(date);
  } catch {
    return 'Unknown date';
  }
}

export function formatHistoryTime(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '--';
  try {
    return TIME_FORMAT.format(date);
  } catch {
    return '--';
  }
}

export function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '--';
  if (ms % 1000 === 0) return `${Math.round(ms / 1000)}s`;
  return `${(ms / 1000).toFixed(1).replace(/\.0$/, '')}s`;
}

const PANEL_MARKUP = `
  <div class="panel__header">
    <h2 id="history-title" class="panel__title">Spin History</h2>
    <button class="panel__close" data-testid="history-close" aria-label="Close spin history" type="button">×</button>
  </div>
  <div class="panel__body">
    <p class="field__hint" id="history-summary" data-testid="history-summary">No spins yet.</p>
    <ol id="history-list" class="history-list" data-testid="history-list" aria-label="Previous spins, newest first"></ol>
  </div>
  <div class="panel__footer">
    <button id="btn-history-export" data-testid="history-export" class="btn btn--ghost" type="button">Export CSV</button>
    <button id="btn-history-copy" data-testid="history-copy" class="btn btn--ghost" type="button">Copy Summary</button>
    <button id="btn-history-clear" data-testid="history-clear" class="btn btn--danger" type="button">Clear History</button>
    <button id="btn-history-done" data-testid="history-done" class="btn btn--gold" type="button">Done</button>
  </div>
`;

const INERT = Object.freeze({ open: () => false, close() {}, refresh() {}, dispose() {} });
const EMPTY_SUMMARY = 'No spins yet. Hit SPIN to start the show.';

function focusEl(el) {
  if (el && typeof el.focus === 'function') {
    try {
      el.focus();
    } catch {
      /* ignore */
    }
  }
}

export function createHistoryPanel({ dialog, store, confirm, canOpen = () => true, onExportHistory = () => {}, onCopyHistory = async () => {} } = {}) {
  if (!dialog || !store || typeof store.getAll !== 'function') return { ...INERT };

  if (!dialog.firstElementChild) dialog.innerHTML = PANEL_MARKUP;

  const summaryEl = dialog.querySelector('#history-summary');
  const listEl = dialog.querySelector('#history-list');
  const clearBtn = dialog.querySelector('#btn-history-clear');
  const exportBtn = dialog.querySelector('[data-testid="history-export"]');
  const copyBtn = dialog.querySelector('[data-testid="history-copy"]');
  const doneBtn = dialog.querySelector('#btn-history-done');

  let disposed = false;
  let unsubscribe = null;

  function buildRow(record) {
    const li = document.createElement('li');
    li.className = 'history-row';
    li.dataset.testid = 'history-row';
    li.dataset.spinNumber = String(record.spinNumber);

    const num = document.createElement('span');
    num.className = 'history-row__num';
    num.textContent = `#${record.spinNumber}`;
    li.appendChild(num);

    const amount = document.createElement('strong');
    amount.className = 'history-row__amount';
    amount.dataset.testid = 'history-amount';
    amount.textContent = formatPeso(record.amount);
    li.appendChild(amount);

    const meta = document.createElement('span');
    meta.className = 'history-row__meta';
    const date = document.createElement('span');
    date.dataset.testid = 'history-date';
    date.textContent = formatHistoryDate(record.timestamp);
    const dot = document.createElement('span');
    dot.setAttribute('aria-hidden', 'true');
    dot.textContent = '·';
    const time = document.createElement('span');
    time.dataset.testid = 'history-time';
    time.textContent = formatHistoryTime(record.timestamp);
    meta.append(date, dot, time);
    li.appendChild(meta);

    const duration = document.createElement('span');
    duration.className = 'history-row__duration';
    duration.dataset.testid = 'history-duration';
    duration.textContent = formatDuration(record.durationMs);
    li.appendChild(duration);
    return li;
  }

  function refresh() {
    if (disposed) return;
    const records = [...store.getAll()];
    if (summaryEl) {
      summaryEl.textContent = records.length
        ? `${records.length} ${records.length === 1 ? 'spin' : 'spins'} recorded. Newest first.`
        : EMPTY_SUMMARY;
    }
    if (listEl) {
      const frag = document.createDocumentFragment();
      for (let i = records.length - 1; i >= 0; i -= 1) frag.appendChild(buildRow(records[i]));
      if (typeof listEl.replaceChildren === 'function') listEl.replaceChildren(frag);
      else {
        listEl.textContent = '';
        listEl.appendChild(frag);
      }
    }
    if (clearBtn) clearBtn.disabled = records.length === 0;
    if (exportBtn) exportBtn.disabled = records.length === 0;
    if (copyBtn) copyBtn.disabled = records.length === 0;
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
    focusEl(doneBtn ?? dialog.querySelector('[data-testid="history-close"]'));
    return true;
  }

  async function handleClearClick() {
    if (disposed || !clearBtn || clearBtn.disabled) return;
    if (store.getAll().length === 0) return;
    if (!confirm || typeof confirm.ask !== 'function') return;
    let ok;
    try {
      ok = await confirm.ask({
        title: 'Clear History?',
        message:
          'This permanently removes every recorded spin and restarts spin numbering at 1. This cannot be undone.',
        confirmLabel: 'Clear History',
        danger: true,
      });
    } catch {
      ok = false;
    }
    if (disposed || !ok) return;
    if (typeof store.clear === 'function') store.clear();
    else refresh();
    refresh();
    focusEl(doneBtn ?? dialog.querySelector('[data-testid="history-close"]'));
  }

  function handleExport() {
    if (disposed) return;
    try {
      onExportHistory(store.getAll());
    } catch (error) {
      console.error('[RNN] history export failed', error);
    }
  }

  async function handleCopy() {
    if (disposed) return;
    try {
      await onCopyHistory(store.getAll());
    } catch (error) {
      console.error('[RNN] history copy failed', error);
    }
  }

  function onClick(event) {
    if (disposed) return;
    const target = event.target;
    if (target === dialog) {
      close();
      return;
    }
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest('#btn-history-clear')) {
      void handleClearClick();
      return;
    }
    if (target.closest('[data-testid="history-export"]')) {
      handleExport();
      return;
    }
    if (target.closest('[data-testid="history-copy"]')) {
      void handleCopy();
      return;
    }
    const closer = target.closest('[data-testid="history-close"], [data-testid="history-done"]');
    if (closer && dialog.contains(closer)) close();
  }

  function onCancel(event) {
    if (disposed) return;
    event.preventDefault();
    close();
  }

  dialog.addEventListener('click', onClick);
  dialog.addEventListener('cancel', onCancel);

  if (typeof store.subscribe === 'function') {
    unsubscribe = store.subscribe(() => refresh());
  }

  refresh();

  function dispose() {
    if (disposed) return;
    disposed = true;
    dialog.removeEventListener('click', onClick);
    dialog.removeEventListener('cancel', onCancel);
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
