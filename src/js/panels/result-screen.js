import { formatPeso } from '../wheel-math.js';

const RESULT_MARKUP = `
  <div class="result">
    <div class="result__lights" aria-hidden="true"><span></span><span></span><span></span><span></span></div>
    <div class="result__content">
      <svg class="result__star" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 3l8.6 17.8 19.6 2.7-14.2 13.7 3.4 19.5L32 47.5 14.6 56.7l3.4-19.5L3.8 23.5l19.6-2.7z" fill="#f5c542" stroke="#fff3c4" stroke-width="2.5" stroke-linejoin="round"/></svg>
      <p class="result__kicker" id="result-title">CONGRATULATIONS!</p>
      <p class="result__subtitle" id="result-subtitle">ANG IYONG NAPILI AY...</p>
      <p class="result__amount" id="result-amount" data-testid="result-amount" aria-live="polite">₱100</p>
      <div class="result__actions">
        <button id="btn-spin-again" data-testid="btn-spin-again" class="btn btn--primary result__btn" type="button">SPIN AGAIN</button>
        <button id="btn-back-home" data-testid="btn-back-home" class="btn btn--gold result__btn" type="button">BACK TO HOME</button>
      </div>
    </div>
  </div>
`;

const INERT = Object.freeze({ show: () => false, hide() {}, isOpen: () => false, dispose() {} });

export function createResultPanel({
  dialog,
  confetti,
  announcer = typeof document !== 'undefined' ? document.getElementById('sr-announcer') : null,
  onSpinAgain = () => {},
  onBackHome = () => {},
  confettiCanvas = typeof document !== 'undefined' ? document.getElementById('confetti-canvas') : null,
} = {}) {
  if (!dialog) return { ...INERT };

  if (!dialog.firstElementChild) dialog.innerHTML = RESULT_MARKUP;

  if (confettiCanvas && confettiCanvas.parentNode !== dialog) {
    try {
      dialog.appendChild(confettiCanvas);
    } catch {
      /* ignore */
    }
  }

  const resultEl = dialog.querySelector('.result');
  const amountEl = dialog.querySelector('#result-amount');
  const spinAgainBtn = dialog.querySelector('#btn-spin-again');
  const backHomeBtn = dialog.querySelector('#btn-back-home');

  let disposed = false;

  function resolveAnnouncer() {
    if (announcer) return announcer;
    return typeof document !== 'undefined' ? document.getElementById('sr-announcer') : null;
  }

  function openDialog() {
    if (dialog.hasAttribute('open')) return;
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

  function closeDialog() {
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

  function show({ amount, intensity = 'high', reducedMotion = false } = {}) {
    if (disposed) return false;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      throw new RangeError('Result amount must be a positive finite number.');
    }
    const text = formatPeso(amount);
    if (amountEl) {
      amountEl.textContent = text;
      amountEl.dataset.size = text.length > 7 ? 'long' : text.length > 5 ? 'medium' : 'short';
    }
    if (resultEl) {
      resultEl.classList.remove('is-revealed');
      // Force a reflow so the reveal choreography restarts on repeated shows.
      void resultEl.offsetWidth;
      resultEl.classList.add('is-revealed');
    }
    openDialog();
    if (spinAgainBtn && typeof spinAgainBtn.focus === 'function') {
      try {
        spinAgainBtn.focus({ preventScroll: true });
      } catch {
        try {
          spinAgainBtn.focus();
        } catch {
          /* ignore */
        }
      }
    }
    const live = resolveAnnouncer();
    if (live) live.textContent = `Congrats! Ang iyong napili ay ${text}.`;
    if (confetti && typeof confetti.burst === 'function') {
      try {
        confetti.burst({ intensity, reducedMotion: Boolean(reducedMotion) });
      } catch (error) {
        console.error('[RNN] confetti burst failed', error);
      }
    }
    return true;
  }

  function hide() {
    if (resultEl) resultEl.classList.remove('is-revealed');
    if (confetti && typeof confetti.stop === 'function') {
      try {
        confetti.stop();
      } catch (error) {
        console.error('[RNN] confetti stop failed', error);
      }
    }
    closeDialog();
  }

  function isOpen() {
    return dialog.hasAttribute('open');
  }

  function runThenCallback(callback) {
    hide();
    try {
      callback();
    } catch (error) {
      console.error('[RNN] result action failed', error);
    }
  }

  function onDialogCancel(event) {
    event.preventDefault();
  }

  function onSpinAgainClick() {
    if (disposed) return;
    runThenCallback(onSpinAgain);
  }

  function onBackHomeClick() {
    if (disposed) return;
    runThenCallback(onBackHome);
  }

  dialog.addEventListener('cancel', onDialogCancel);
  spinAgainBtn?.addEventListener('click', onSpinAgainClick);
  backHomeBtn?.addEventListener('click', onBackHomeClick);

  function dispose() {
    if (disposed) return;
    disposed = true;
    dialog.removeEventListener('cancel', onDialogCancel);
    spinAgainBtn?.removeEventListener('click', onSpinAgainClick);
    backHomeBtn?.removeEventListener('click', onBackHomeClick);
    if (dialog.hasAttribute('open')) hide();
  }

  return { show, hide, isOpen, dispose };
}
