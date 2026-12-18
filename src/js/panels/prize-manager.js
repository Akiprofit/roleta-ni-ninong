import { createWheelRenderer } from '../wheel.js';
import { formatPeso } from '../wheel-math.js';

const PANEL_MARKUP = `
  <div class="panel__header">
    <h2 id="prizes-title" class="panel__title">Prizes</h2>
    <button class="panel__close" data-testid="prizes-close" aria-label="Close prize manager" type="button">×</button>
  </div>
  <div class="panel__body">
    <p class="field__hint">Arrange the prize amounts around the wheel.</p>
    <div class="prize-editor">
      <div class="prize-editor__preview">
        <canvas id="prize-preview-canvas" data-testid="prize-preview" role="img" aria-label="Live preview of the prize wheel"></canvas>
      </div>
      <div class="prize-editor__list-col">
        <ul id="prize-list" class="prize-list" data-testid="prize-list" aria-label="Prize amounts in wheel order"></ul>
        <p class="field__error" id="prize-error" data-testid="prize-error" role="alert"></p>
      </div>
    </div>
    <form id="prize-add-form" data-testid="prize-add-form" novalidate>
      <label class="field__label" for="prize-add-input">Add Prize (₱)</label>
      <div class="prize-add-row">
        <input class="input" id="prize-add-input" data-testid="prize-input" type="text" inputmode="numeric" autocomplete="off" placeholder="e.g. 250" aria-describedby="prize-add-error" />
        <button class="btn btn--gold" data-testid="prize-add-submit" type="submit">Add</button>
      </div>
      <p class="field__error" id="prize-add-error" data-testid="prize-add-error" role="alert"></p>
    </form>
  </div>
  <div class="panel__footer">
    <button id="btn-prizes-sort" data-testid="prizes-sort" class="btn btn--ghost" type="button">Sort by Amount</button>
    <button id="btn-prizes-shuffle" data-testid="prizes-shuffle" class="btn btn--ghost" type="button">Shuffle Order</button>
    <button id="btn-prizes-reset" data-testid="prizes-reset" class="btn btn--danger" type="button">Reset to Defaults</button>
    <button id="btn-prizes-done" data-testid="prizes-done" class="btn btn--gold" type="button">Done</button>
  </div>
`;

const INERT = Object.freeze({ open: () => false, close() {}, refresh() {}, dispose() {} });
const RESET_MESSAGE = 'This restores the default prizes: ₱100, ₱200, ₱300, ₱500, ₱1,000, ₱2,000.';

function makeButton({ testId, className = 'icon-btn', label, text, disabled = false }) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = className;
  btn.dataset.testid = testId;
  btn.setAttribute('aria-label', label);
  btn.textContent = text;
  btn.disabled = disabled;
  return btn;
}

function focusEl(el) {
  if (el && typeof el.focus === 'function') {
    try {
      el.focus();
    } catch {
      /* ignore */
    }
  }
}

export function createPrizeManager({
  dialog,
  store,
  confirm,
  canOpen = () => true,
  rendererFactory = createWheelRenderer,
} = {}) {
  if (!dialog || !store || typeof store.getPrizes !== 'function') return { ...INERT };

  if (!dialog.firstElementChild) dialog.innerHTML = PANEL_MARKUP;

  const listEl = dialog.querySelector('#prize-list');
  const errorEl = dialog.querySelector('#prize-error');
  const addInput = dialog.querySelector('#prize-add-input');
  const addErrorEl = dialog.querySelector('#prize-add-error');
  const previewCanvas = dialog.querySelector('#prize-preview-canvas');

  let editingIndex = null;
  let preview = null;
  let unsubscribe = null;
  let disposed = false;
  let rafId = null;
  let rafKind = null;

  function cancelScheduledPaint() {
    if (rafId === null) return;
    try {
      if (rafKind === 'raf' && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(rafId);
      } else {
        clearTimeout(rafId);
      }
    } catch {
      /* ignore */
    }
    rafId = null;
    rafKind = null;
  }

  function schedulePreviewPaint() {
    cancelScheduledPaint();
    const run = () => {
      rafId = null;
      rafKind = null;
      if (disposed || !preview) return;
      preview.resize();
      preview.render();
    };
    if (typeof globalThis.requestAnimationFrame === 'function') {
      rafKind = 'raf';
      rafId = globalThis.requestAnimationFrame(run);
    } else {
      rafKind = 'timeout';
      rafId = setTimeout(run, 16);
    }
  }

  function ensurePreview() {
    if (preview || !previewCanvas) return;
    preview = rendererFactory(previewCanvas);
  }

  function rowAt(index) {
    return listEl ? listEl.querySelector(`[data-testid="prize-row"][data-index="${index}"]`) : null;
  }

  function clearElement(el) {
    if (!el) return;
    if (typeof el.replaceChildren === 'function') el.replaceChildren();
    else el.textContent = '';
  }

  function buildViewRow(amount, index, count) {
    const formatted = formatPeso(amount);
    const li = document.createElement('li');
    li.className = 'prize-row';
    li.dataset.testid = 'prize-row';
    li.dataset.index = String(index);

    const order = document.createElement('span');
    order.className = 'prize-row__order';
    order.setAttribute('aria-hidden', 'true');
    order.textContent = String(index + 1);
    li.appendChild(order);

    const amountEl = document.createElement('span');
    amountEl.className = 'prize-row__amount';
    amountEl.dataset.testid = 'prize-amount';
    amountEl.textContent = formatted;
    li.appendChild(amountEl);

    const actions = document.createElement('span');
    actions.className = 'prize-row__actions';
    actions.appendChild(
      makeButton({ testId: 'prize-up', label: `Move ${formatted} earlier`, text: '↑', disabled: index === 0 }),
    );
    actions.appendChild(
      makeButton({ testId: 'prize-down', label: `Move ${formatted} later`, text: '↓', disabled: index === count - 1 }),
    );
    actions.appendChild(makeButton({ testId: 'prize-edit', label: `Edit ${formatted}`, text: 'Edit' }));
    actions.appendChild(
      makeButton({
        testId: 'prize-delete',
        className: 'icon-btn icon-btn--danger',
        label: `Delete ${formatted}`,
        text: 'Del',
      }),
    );
    li.appendChild(actions);
    return li;
  }

  function buildEditRow(amount, index) {
    const form = document.createElement('form');
    form.className = 'prize-row prize-row--editing prize-row__edit-form';
    form.dataset.testid = 'prize-row';
    form.dataset.index = String(index);
    form.noValidate = true;

    const order = document.createElement('span');
    order.className = 'prize-row__order';
    order.setAttribute('aria-hidden', 'true');
    order.textContent = String(index + 1);
    form.appendChild(order);

    const current = document.createElement('span');
    current.className = 'prize-row__edit-amount';
    current.textContent = formatPeso(amount);
    form.appendChild(current);

    const input = document.createElement('input');
    input.className = 'input';
    input.dataset.testid = 'prize-edit-input';
    input.type = 'text';
    input.inputMode = 'numeric';
    input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Edit prize amount');
    input.value = String(amount);
    form.appendChild(input);

    const save = document.createElement('button');
    save.type = 'submit';
    save.className = 'btn btn--gold';
    save.dataset.testid = 'prize-save';
    save.textContent = 'Save';
    form.appendChild(save);

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'btn btn--ghost';
    cancel.dataset.testid = 'prize-cancel';
    cancel.textContent = 'Cancel';
    form.appendChild(cancel);

    const error = document.createElement('p');
    error.className = 'field__error';
    error.dataset.testid = 'prize-edit-error';
    error.setAttribute('role', 'alert');
    form.appendChild(error);
    return form;
  }

  function renderList(prizes) {
    if (!listEl) return;
    clearElement(listEl);
    const frag = document.createDocumentFragment();
    prizes.forEach((amount, index) => {
      const row =
        editingIndex === index ? buildEditRow(amount, index) : buildViewRow(amount, index, prizes.length);
      frag.appendChild(row);
    });
    listEl.appendChild(frag);
  }

  function refresh() {
    if (disposed) return;
    const prizes = [...store.getPrizes()];
    if (editingIndex !== null && editingIndex >= prizes.length) editingIndex = null;
    renderList(prizes);
    if (preview) {
      preview.setPrizes(prizes);
      preview.setHighlight(null);
      preview.resize();
      preview.setRotation(0);
      preview.render();
    }
  }

  function close() {
    editingIndex = null;
    cancelScheduledPaint();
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
    ensurePreview();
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
    schedulePreviewPaint();
    focusEl(dialog.querySelector('[data-testid="prizes-done"]'));
    return true;
  }

  function setAddError(message) {
    if (addErrorEl) addErrorEl.textContent = message;
    if (message) addInput?.setAttribute('aria-invalid', 'true');
    else addInput?.removeAttribute('aria-invalid');
  }

  function setGeneralError(message) {
    if (errorEl) errorEl.textContent = message;
  }

  function focusRowControl(index, preferred) {
    const row = rowAt(index);
    for (const testId of preferred) {
      const el = row?.querySelector(`[data-testid="${testId}"]`);
      if (el && !el.disabled) {
        focusEl(el);
        return true;
      }
    }
    return false;
  }

  function startEdit(index) {
    editingIndex = index;
    refresh();
    const input = rowAt(index)?.querySelector('[data-testid="prize-edit-input"]');
    if (input) {
      focusEl(input);
      if (typeof input.select === 'function') {
        try {
          input.select();
        } catch {
          /* ignore */
        }
      }
    }
  }

  function cancelEdit(index) {
    editingIndex = null;
    refresh();
    focusRowControl(index, ['prize-edit', 'prize-delete']);
  }

  function handleAddSubmit(event) {
    event.preventDefault();
    if (!addInput) return;
    const result = store.addPrize(addInput.value);
    if (!result || !result.ok) {
      setAddError(result?.error ?? 'Unable to add that prize.');
      focusEl(addInput);
      return;
    }
    setAddError('');
    addInput.value = '';
    focusEl(addInput);
  }

  function handleListClick(event) {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') return;
    const button = target.closest('button');
    if (!button || !listEl?.contains(button)) return;
    const holder = button.closest('[data-index]');
    if (!holder) return;
    const index = Number(holder.dataset.index);
    if (!Number.isInteger(index)) return;
    const action = button.dataset.testid;

    if (action === 'prize-edit') {
      setGeneralError('');
      startEdit(index);
      return;
    }
    if (action === 'prize-cancel') {
      cancelEdit(index);
      return;
    }
    if (action === 'prize-up') {
      const result = store.movePrize(index, -1);
      if (result && result.ok) {
        setGeneralError('');
        focusRowControl(index - 1, ['prize-up', 'prize-down', 'prize-edit']);
      } else {
        setGeneralError(result?.error ?? 'Cannot move prize further.');
      }
      return;
    }
    if (action === 'prize-down') {
      const result = store.movePrize(index, 1);
      if (result && result.ok) {
        setGeneralError('');
        focusRowControl(index + 1, ['prize-down', 'prize-up', 'prize-edit']);
      } else {
        setGeneralError(result?.error ?? 'Cannot move prize further.');
      }
      return;
    }
    if (action === 'prize-delete') {
      const result = store.removePrize(index);
      if (result && result.ok) {
        editingIndex = null;
        setGeneralError('');
        const remaining = store.getPrizes().length;
        const nextIndex = Math.max(0, Math.min(index, remaining - 1));
        if (!focusRowControl(nextIndex, ['prize-delete'])) {
          focusRowControl(nextIndex, ['prize-edit', 'prize-down', 'prize-up']);
          if (!rowAt(nextIndex)) focusEl(addInput);
        }
      } else {
        setGeneralError(result?.error ?? 'Unable to delete that prize.');
      }
    }
  }

  function handleEditSubmit(event) {
    const form = event.target;
    if (!form || typeof form.closest !== 'function') return;
    event.preventDefault();
    const holder = form.closest('[data-index]');
    if (!holder) return;
    const index = Number(holder.dataset.index);
    if (!Number.isInteger(index)) return;
    const input = form.querySelector('[data-testid="prize-edit-input"]');
    const inlineError = form.querySelector('[data-testid="prize-edit-error"]');
    if (!input) return;
    const result = store.updatePrize(index, input.value);
    if (!result || !result.ok) {
      if (inlineError) inlineError.textContent = result?.error ?? 'Unable to update that prize.';
      input.setAttribute('aria-invalid', 'true');
      focusEl(input);
      return;
    }
    input.removeAttribute('aria-invalid');
    editingIndex = null;
    setGeneralError('');
    refresh();
    focusRowControl(index, ['prize-edit', 'prize-delete']);
  }

  async function handleResetClick() {
    if (disposed) return;
    if (!confirm || typeof confirm.ask !== 'function') return;
    let ok;
    try {
      ok = await confirm.ask({
        title: 'Reset Prizes?',
        message: RESET_MESSAGE,
        confirmLabel: 'Reset',
        danger: true,
      });
    } catch {
      ok = false;
    }
    if (disposed || !ok) return;
    editingIndex = null;
    setAddError('');
    setGeneralError('');
    if (typeof store.resetToDefaults === 'function') store.resetToDefaults();
    else refresh();
  }

  function handleSortClick() {
    if (disposed) return;
    if (typeof store.sortByAmount !== 'function') return;
    editingIndex = null;
    setGeneralError('');
    const result = store.sortByAmount('asc');
    if (result && result.ok === false) {
      setGeneralError(result.error || 'Unable to sort prizes.');
      return;
    }
    refresh();
  }

  function handleShuffleClick() {
    if (disposed) return;
    if (typeof store.shuffle !== 'function') return;
    const prizes = store.getPrizes();
    if (!Array.isArray(prizes) || prizes.length < 2) return;
    editingIndex = null;
    setGeneralError('');
    const result = store.shuffle();
    if (result && result.ok === false) {
      setGeneralError(result.error || 'Unable to shuffle prizes.');
      return;
    }
    refresh();
  }

  function onClick(event) {
    if (disposed) return;
    const target = event.target;
    if (target === dialog) {
      close();
      return;
    }
    if (!target || typeof target.closest !== 'function') return;
    if (target.closest('#prize-list')) {
      handleListClick(event);
      return;
    }
    const closer = target.closest('[data-testid="prizes-close"], [data-testid="prizes-done"]');
    if (closer && dialog.contains(closer)) {
      close();
      return;
    }
    const sortBtn = target.closest('[data-testid="prizes-sort"]');
    if (sortBtn && dialog.contains(sortBtn)) {
      handleSortClick();
      return;
    }
    const shuffleBtn = target.closest('[data-testid="prizes-shuffle"]');
    if (shuffleBtn && dialog.contains(shuffleBtn)) {
      handleShuffleClick();
      return;
    }
    const reset = target.closest('#btn-prizes-reset');
    if (reset && dialog.contains(reset)) {
      void handleResetClick();
    }
  }

  function onSubmit(event) {
    if (disposed) return;
    const form = event.target;
    if (!form) return;
    if (form.id === 'prize-add-form') {
      handleAddSubmit(event);
      return;
    }
    if (typeof form.closest === 'function' && form.classList?.contains('prize-row__edit-form')) {
      handleEditSubmit(event);
    }
  }

  function onInput(event) {
    if (disposed) return;
    const target = event.target;
    if (!target) return;
    if (target.id === 'prize-add-input' && addErrorEl && addErrorEl.textContent) {
      setAddError('');
    }
    if (target.matches?.('[data-testid="prize-edit-input"]')) {
      const form = target.closest('.prize-row__edit-form');
      const inlineError = form?.querySelector('[data-testid="prize-edit-error"]');
      if (inlineError && inlineError.textContent) inlineError.textContent = '';
      target.removeAttribute('aria-invalid');
    }
  }

  function onKeydown(event) {
    if (disposed) return;
    const target = event.target;
    if (event.key !== 'Escape' || !target?.matches?.('[data-testid="prize-edit-input"]')) return;
    event.preventDefault();
    event.stopPropagation();
    const holder = target.closest('[data-index]');
    const index = holder ? Number(holder.dataset.index) : editingIndex;
    if (Number.isInteger(index)) cancelEdit(index);
  }

  function onCancel(event) {
    if (disposed) return;
    event.preventDefault();
    close();
  }

  dialog.addEventListener('click', onClick);
  dialog.addEventListener('submit', onSubmit);
  dialog.addEventListener('input', onInput);
  dialog.addEventListener('keydown', onKeydown);
  dialog.addEventListener('cancel', onCancel);

  if (typeof store.subscribe === 'function') {
    unsubscribe = store.subscribe(() => refresh());
  }

  refresh();

  function dispose() {
    if (disposed) return;
    disposed = true;
    cancelScheduledPaint();
    dialog.removeEventListener('click', onClick);
    dialog.removeEventListener('submit', onSubmit);
    dialog.removeEventListener('input', onInput);
    dialog.removeEventListener('keydown', onKeydown);
    dialog.removeEventListener('cancel', onCancel);
    if (typeof unsubscribe === 'function') {
      try {
        unsubscribe();
      } catch {
        /* ignore */
      }
    }
    unsubscribe = null;
    if (preview && typeof preview.destroy === 'function') preview.destroy();
    preview = null;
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

  return { open, close, refresh, dispose };
}
