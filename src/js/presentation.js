export async function loadNativePresentation() {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return null;
    const [wakeMod, orientationMod, statusBarMod] = await Promise.all([
      import('@capacitor-community/keep-awake').catch(() => null),
      import('@capacitor/screen-orientation').catch(() => null),
      import('@capacitor/status-bar').catch(() => null),
    ]);
    const wake = wakeMod?.KeepAwake;
    const orientation = orientationMod?.ScreenOrientation;
    const statusBar = statusBarMod?.StatusBar;
    if (!wake && !orientation && !statusBar) return null;
    return {
      keepAwake: () => wake?.keepAwake?.(),
      allowSleep: () => wake?.allowSleep?.(),
      lockPortrait: () => orientation?.lock?.({ orientation: 'portrait' }),
      unlockOrientation: () => orientation?.unlock?.(),
      hideStatusBar: () => statusBar?.hide?.(),
      showStatusBar: () => statusBar?.show?.(),
    };
  } catch {
    return null;
  }
}

export function createPresentation({
  body = typeof document !== 'undefined' ? document.body : null,
  onChange = () => {},
  canExit = () => true,
  loadNative = loadNativePresentation,
} = {}) {
  const root = typeof document !== 'undefined' ? document.documentElement : null;

  let active = false;
  let disposed = false;
  let deactivating = false;
  let wakeLock = null;
  let native = null;
  let nativeLoading = null;

  function isFullscreen() {
    try {
      return Boolean(typeof document !== 'undefined' && document.fullscreenElement);
    } catch {
      return false;
    }
  }

  function notify() {
    try {
      onChange(Object.freeze({ active, fullscreen: isFullscreen() }));
    } catch (error) {
      console.error('[RNN] presentation onChange failed', error);
    }
  }

  function setActive(next) {
    const value = Boolean(next);
    if (active === value) return active;
    active = value;
    try {
      root?.classList.toggle('presentation-mode', active);
    } catch {
      /* ignore */
    }
    try {
      body?.classList.toggle('presentation-mode', active);
    } catch {
      /* ignore */
    }
    notify();
    return active;
  }

  async function requestFullscreen() {
    if (isFullscreen() || !root || typeof root.requestFullscreen !== 'function') return false;
    try {
      await root.requestFullscreen();
      return true;
    } catch {
      return false;
    }
  }

  async function exitFullscreen() {
    if (typeof document === 'undefined' || typeof document.exitFullscreen !== 'function') return false;
    try {
      await document.exitFullscreen();
      return true;
    } catch {
      return false;
    }
  }

  async function requestWakeLock() {
    if (disposed || !active || wakeLock) return false;
    try {
      const manager = typeof navigator !== 'undefined' ? navigator.wakeLock : null;
      if (!manager || typeof manager.request !== 'function') return false;
      const sentinel = await manager.request('screen');
      if (!sentinel) return false;
      if (!active || disposed || wakeLock) {
        try {
          await Promise.resolve(typeof sentinel.release === 'function' ? sentinel.release() : undefined);
        } catch {
          /* ignore */
        }
        return false;
      }
      wakeLock = sentinel;
      if (typeof sentinel.addEventListener === 'function') {
        try {
          sentinel.addEventListener('release', () => {
            if (wakeLock === sentinel) wakeLock = null;
          });
        } catch {
          /* ignore */
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  async function releaseWakeLock() {
    const held = wakeLock;
    wakeLock = null;
    if (!held) return false;
    try {
      await Promise.resolve(typeof held.release === 'function' ? held.release() : undefined);
      return true;
    } catch {
      return false;
    }
  }

  function loadNativeOnce() {
    if (!nativeLoading) {
      nativeLoading = Promise.resolve()
        .then(() => (typeof loadNative === 'function' ? loadNative() : null))
        .then((value) => {
          native = value || null;
          return native;
        })
        .catch(() => {
          native = null;
          return null;
        });
    }
    return nativeLoading;
  }

  async function callNative(fn) {
    if (typeof fn !== 'function') return false;
    try {
      await Promise.resolve(fn());
      return true;
    } catch {
      return false;
    }
  }

  async function activateNative(handle) {
    if (!handle) return;
    await callNative(handle.keepAwake);
    await callNative(handle.lockPortrait);
    await callNative(handle.hideStatusBar);
  }

  async function restoreNative() {
    const handle = native;
    if (!handle) return;
    await callNative(handle.allowSleep);
    await callNative(handle.unlockOrientation);
    await callNative(handle.showStatusBar);
  }

  async function enter() {
    if (disposed) return false;
    if (!active) {
      setActive(true);
      // Start fullscreen synchronously so the call stays inside the user gesture.
      const fsPromise = requestFullscreen();
      void requestWakeLock();
      void loadNativeOnce()
        .then((handle) => (handle && active && !disposed ? activateNative(handle) : null))
        .catch(() => {});
      await fsPromise;
      if (!disposed && active) notify();
    }
    return true;
  }

  async function deactivate({ force = false } = {}) {
    if (!active || deactivating) return false;
    if (!force) {
      let allowed;
      try {
        allowed = Boolean(canExit());
      } catch {
        allowed = false;
      }
      if (!allowed) return false;
    }
    deactivating = true;
    try {
      await exitFullscreen();
      await releaseWakeLock();
      await restoreNative();
      if (active) setActive(false);
      notify();
      return true;
    } finally {
      deactivating = false;
    }
  }

  function exit() {
    return deactivate();
  }

  function toggle() {
    return active ? exit() : enter();
  }

  function onFullscreenChange() {
    if (disposed) return;
    if (!isFullscreen() && active) {
      if (!deactivating) void deactivate({ force: true });
      return;
    }
    notify();
  }

  function onVisibilityChange() {
    if (disposed || typeof document === 'undefined') return;
    if (!document.hidden && active) void requestWakeLock();
  }

  function onKeyDown(event) {
    if (disposed || !active || !event || event.key !== 'Escape') return;
    if (typeof document !== 'undefined' && document.querySelector('dialog[open]')) return;
    void deactivate();
  }

  if (typeof document !== 'undefined') {
    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('visibilitychange', onVisibilityChange);
    document.addEventListener('keydown', onKeyDown);
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    if (typeof document !== 'undefined') {
      document.removeEventListener('fullscreenchange', onFullscreenChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      document.removeEventListener('keydown', onKeyDown);
    }
    void deactivate({ force: true });
  }

  return {
    isActive: () => active,
    isFullscreen,
    enter,
    exit,
    toggle,
    dispose,
  };
}
