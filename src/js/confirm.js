function safeText(el, text) {
  if (el) el.textContent = text;
}

export function createConfirmDialog(dialog = typeof document !== 'undefined' ? document.getElementById('dialog-confirm') : null) {
  let active = null;
  let disposed = false;

  function closeDialog() {
    if (!dialog) return;
    try {
      if (typeof dialog.close === 'function') {
        if (dialog.open || dialog.hasAttribute('open')) dialog.close();
      }
    } catch {
      /* fall through to attribute cleanup */
    }
    try {
      dialog.removeAttribute('open');
    } catch {
      /* ignore */
    }
  }

  function openDialog() {
    if (!dialog) return;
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
  }

  function ask({ title = '', message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = true } = {}) {
    if (disposed || !dialog) return Promise.resolve(false);
    if (active) active.cancel();

    safeText(dialog.querySelector('#confirm-title'), String(title));
    safeText(dialog.querySelector('#confirm-message'), String(message));
    const okBtn = dialog.querySelector('#btn-confirm-ok');
    const cancelBtn = dialog.querySelector('#btn-confirm-cancel');
    if (okBtn) {
      okBtn.textContent = String(confirmLabel);
      okBtn.classList.toggle('btn--danger', Boolean(danger));
      okBtn.classList.toggle('btn--gold', !danger);
    }
    if (cancelBtn) cancelBtn.textContent = String(cancelLabel);

    const session = { settled: false, cancel: null };

    return new Promise((resolve) => {
      const cleanup = () => {
        if (okBtn) okBtn.removeEventListener('click', onOk);
        if (cancelBtn) cancelBtn.removeEventListener('click', onCancel);
        dialog.removeEventListener('cancel', onDialogCancel);
        dialog.removeEventListener('pointerdown', onBackdrop);
        dialog.removeEventListener('click', onBackdrop);
      };
      const finish = (result) => {
        if (session.settled) return;
        session.settled = true;
        cleanup();
        if (active === session) active = null;
        closeDialog();
        resolve(result);
      };
      function onOk() {
        finish(true);
      }
      function onCancel() {
        finish(false);
      }
      function onDialogCancel(event) {
        if (event && typeof event.preventDefault === 'function') event.preventDefault();
        finish(false);
      }
      function onBackdrop(event) {
        if (event && event.target === dialog) finish(false);
      }
      session.cancel = () => finish(false);
      active = session;
      if (okBtn) okBtn.addEventListener('click', onOk);
      if (cancelBtn) cancelBtn.addEventListener('click', onCancel);
      dialog.addEventListener('cancel', onDialogCancel);
      dialog.addEventListener('pointerdown', onBackdrop);
      dialog.addEventListener('click', onBackdrop);
      openDialog();
    });
  }

  function close() {
    if (active) {
      active.cancel();
      return;
    }
    closeDialog();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (active) active.cancel();
    active = null;
  }

  return { ask, close, dispose };
}
