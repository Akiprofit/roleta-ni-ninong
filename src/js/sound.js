const clamp01 = (value) => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

export function computeEffectiveGains(settings = {}) {
  const enabled = settings.soundEnabled !== false;
  return {
    master: enabled ? clamp01(settings.masterVolume ?? 0.8) : 0,
    music: clamp01(settings.musicVolume ?? 0.5),
    sfx: clamp01(settings.sfxVolume ?? 0.8),
  };
}

const MIN_GAIN = 0.0001;

export function createSoundEngine({ audioContextFactory } = {}) {
  let ctx = null;
  let master = null;
  let musicBus = null;
  let sfxBus = null;
  let noiseBuffer = null;
  let music = null;
  let tension = 0;
  let settings = null;
  let disposed = false;
  let available = true;
  let tickBias = 0;
  let lastTickMs = -Infinity;
  const activeVoices = new Set();

  const now = () => (ctx ? ctx.currentTime : 0);

  function setParam(param, value, time = now(), timeConstant = 0.02) {
    if (!param) return;
    try {
      if (typeof param.setTargetAtTime === 'function') param.setTargetAtTime(value, time, timeConstant);
      else param.value = value;
    } catch {
      try {
        param.value = value;
      } catch {
        /* ignore */
      }
    }
  }

  function buildNoise() {
    try {
      const length = Math.max(1, Math.floor((ctx.sampleRate || 48000) * 1));
      const buffer = ctx.createBuffer(1, length, ctx.sampleRate || 48000);
      const data = buffer.getChannelData(0);
      let seed = 0x1234567;
      for (let i = 0; i < length; i += 1) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        data[i] = (seed / 0xffffffff) * 2 - 1;
      }
      return buffer;
    } catch {
      return null;
    }
  }

  function applyGains() {
    if (!ctx || !master) return;
    const gains = computeEffectiveGains(settings ?? {});
    setParam(master.gain, gains.master);
    if (musicBus) setParam(musicBus.gain, gains.music);
    if (sfxBus) setParam(sfxBus.gain, gains.sfx);
  }

  function ensureContext() {
    if (ctx) return ctx;
    if (disposed || !available) return null;
    try {
      let created;
      if (typeof audioContextFactory === 'function') {
        created = audioContextFactory();
      } else {
        const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext;
        if (!Ctor) throw new Error('Web Audio unavailable');
        created = new Ctor();
      }
      if (!created) throw new Error('No AudioContext');
      ctx = created;
      master = ctx.createGain();
      master.gain.value = 1;
      const compressor = typeof ctx.createDynamicsCompressor === 'function' ? ctx.createDynamicsCompressor() : null;
      if (compressor) {
        master.connect(compressor);
        compressor.connect(ctx.destination);
      } else {
        master.connect(ctx.destination);
      }
      musicBus = ctx.createGain();
      sfxBus = ctx.createGain();
      musicBus.connect(master);
      sfxBus.connect(master);
      noiseBuffer = buildNoise();
      applyGains();
      return ctx;
    } catch {
      available = false;
      ctx = null;
      master = null;
      musicBus = null;
      sfxBus = null;
      return null;
    }
  }

  function cleanupVoice(source, nodes) {
    activeVoices.delete(source);
    for (const node of nodes) {
      try {
        node.disconnect();
      } catch {
        /* ignore */
      }
    }
  }

  function tone({
    type = 'sine',
    freq = 440,
    freqEnd = null,
    duration = 0.2,
    gain = 0.1,
    attack = 0.005,
    when = 0,
    bus = null,
    detune = 0,
    filterType = null,
    filterFreq = null,
    filterQ = 1,
  } = {}) {
    if (!ctx || disposed) return null;
    if (activeVoices.size >= 24) return null;
    try {
      const t0 = ctx.currentTime + when;
      const osc = ctx.createOscillator();
      const amp = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(1, freq), t0);
      if (freqEnd !== null && freqEnd !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(1, freqEnd), t0 + duration);
      }
      if (osc.detune && detune) osc.detune.setValueAtTime(detune, t0);
      let filter = null;
      if (filterType && typeof ctx.createBiquadFilter === 'function') {
        filter = ctx.createBiquadFilter();
        filter.type = filterType;
        filter.frequency.setValueAtTime(filterFreq ?? 1000, t0);
        filter.Q.value = filterQ;
        osc.connect(filter);
        filter.connect(amp);
      } else {
        osc.connect(amp);
      }
      amp.connect(bus || sfxBus || master);
      amp.gain.setValueAtTime(MIN_GAIN, t0);
      amp.gain.linearRampToValueAtTime(Math.max(MIN_GAIN, gain), t0 + Math.min(attack, duration / 3));
      amp.gain.exponentialRampToValueAtTime(MIN_GAIN, t0 + duration);
      osc.start(t0);
      osc.stop(t0 + duration + 0.02);
      activeVoices.add(osc);
      osc.onended = () => cleanupVoice(osc, filter ? [osc, filter, amp] : [osc, amp]);
      return osc;
    } catch {
      return null;
    }
  }

  function noise({
    duration = 0.2,
    gain = 0.1,
    when = 0,
    attack = 0.005,
    filterType = 'highpass',
    filterFreq = 1000,
    filterFreqEnd = null,
    filterQ = 1,
    bus = null,
    loop = false,
  } = {}) {
    if (!ctx || !noiseBuffer || disposed) return null;
    if (activeVoices.size >= 24) return null;
    try {
      const t0 = ctx.currentTime + when;
      const src = ctx.createBufferSource();
      src.buffer = noiseBuffer;
      src.loop = loop;
      const filter = ctx.createBiquadFilter();
      filter.type = filterType;
      filter.frequency.setValueAtTime(filterFreq, t0);
      if (filterFreqEnd !== null) filter.frequency.exponentialRampToValueAtTime(Math.max(1, filterFreqEnd), t0 + duration);
      filter.Q.value = filterQ;
      const amp = ctx.createGain();
      src.connect(filter);
      filter.connect(amp);
      amp.connect(bus || sfxBus || master);
      amp.gain.setValueAtTime(MIN_GAIN, t0);
      amp.gain.linearRampToValueAtTime(Math.max(MIN_GAIN, gain), t0 + Math.min(attack, duration / 3));
      amp.gain.exponentialRampToValueAtTime(MIN_GAIN, t0 + duration);
      src.start(t0);
      src.stop(t0 + duration + 0.02);
      activeVoices.add(src);
      src.onended = () => cleanupVoice(src, [src, filter, amp]);
      return src;
    } catch {
      return null;
    }
  }

  function startMusic() {
    if (!ctx || music || disposed) return;
    try {
      const t0 = ctx.currentTime;
      const out = ctx.createGain();
      const filter = ctx.createBiquadFilter();
      const oscA = ctx.createOscillator();
      const oscB = ctx.createOscillator();
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      out.gain.setValueAtTime(MIN_GAIN, t0);
      setParam(out.gain, 0.05 + 0.13 * tension, t0, 0.15);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(260 + 1500 * tension * tension, t0);
      filter.Q.value = 0.8;
      oscA.type = 'sawtooth';
      oscA.frequency.setValueAtTime(73.42, t0);
      oscA.detune.setValueAtTime(-6, t0);
      oscB.type = 'sawtooth';
      oscB.frequency.setValueAtTime(110, t0);
      oscB.detune.setValueAtTime(6, t0);
      lfo.type = 'sine';
      lfo.frequency.setValueAtTime(0.7, t0);
      lfoGain.gain.setValueAtTime(0.015, t0);
      oscA.connect(filter);
      oscB.connect(filter);
      filter.connect(out);
      out.connect(musicBus);
      lfo.connect(lfoGain);
      lfoGain.connect(out.gain);
      oscA.start(t0);
      oscB.start(t0);
      lfo.start(t0);
      music = { out, filter, oscA, oscB, lfo, lfoGain };
      oscA.onended = () => {
        if (music && music.oscA === oscA) music = null;
        for (const node of [oscA, oscB, lfo, filter, out, lfoGain]) {
          try {
            node.disconnect();
          } catch {
            /* ignore */
          }
        }
      };
    } catch {
      music = null;
    }
  }

  function stopMusic(fade = 0.12) {
    const current = music;
    music = null;
    if (!current || !ctx) return;
    try {
      const t0 = ctx.currentTime;
      setParam(current.out.gain, MIN_GAIN, t0, Math.max(0.01, fade / 3));
      const stopAt = t0 + fade + 0.03;
      for (const osc of [current.oscA, current.oscB, current.lfo]) {
        try {
          osc.stop(stopAt);
        } catch {
          /* already stopped */
        }
      }
    } catch {
      /* ignore */
    }
  }

  function unlock() {
    if (disposed) return Promise.resolve(false);
    const c = ensureContext();
    if (!c) return Promise.resolve(false);
    return (async () => {
      try {
        if (c.state === 'suspended') await c.resume();
        return c.state === 'running';
      } catch {
        return false;
      }
    })();
  }

  function applySettings(next) {
    try {
      settings = { ...(next || {}) };
      applyGains();
      if (settings.soundEnabled === false) stopMusic(0.05);
    } catch {
      /* ignore */
    }
  }

  function startSpin() {
    try {
      const c = ensureContext();
      if (!c) return;
      if (c.state === 'suspended') {
        c.resume().catch(() => {});
      }
      startMusic();
      noise({ duration: 1.0, gain: 0.35, attack: 0.32, filterType: 'bandpass', filterFreq: 350, filterFreqEnd: 2200, filterQ: 1.2 });
      tone({ type: 'sine', freq: 110, freqEnd: 45, duration: 0.35, gain: 0.3, attack: 0.01 });
    } catch {
      /* ignore */
    }
  }

  function setTension(t) {
    try {
      tension = clamp01(t);
      if (music && ctx) {
        setParam(music.filter.frequency, 260 + 1500 * tension * tension, ctx.currentTime, 0.15);
        setParam(music.out.gain, 0.05 + 0.13 * tension, ctx.currentTime, 0.15);
      }
      tickBias = tension * 90;
    } catch {
      /* ignore */
    }
  }

  function tick(strength = 1) {
    if (!ctx || disposed) return;
    try {
      const ms = ctx.currentTime * 1000;
      if (ms - lastTickMs < 18) return;
      lastTickMs = ms;
      const s = clamp01(Number.isFinite(strength) ? strength : 0);
      const freq = 1500 + 500 * s + tickBias;
      tone({ type: 'triangle', freq, freqEnd: freq * 0.75, duration: 0.028, gain: 0.06 + 0.14 * s, attack: 0.002 });
      noise({ duration: 0.012, gain: 0.05, attack: 0.002, filterType: 'highpass', filterFreq: 2400 });
    } catch {
      /* ignore */
    }
  }

  function land() {
    try {
      stopMusic(0.12);
      lastTickMs = -Infinity;
      if (!ctx || disposed) return;
      tone({ type: 'sine', freq: 95, freqEnd: 42, duration: 0.28, gain: 0.5, attack: 0.004 });
      tone({ type: 'triangle', freq: 1568, duration: 0.7, gain: 0.3, attack: 0.004 });
      tone({ type: 'triangle', freq: 2093, duration: 0.7, gain: 0.26, attack: 0.004 });
    } catch {
      /* ignore */
    }
  }

  function celebrate() {
    try {
      if (!ctx || disposed) return;
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.5];
      notes.forEach((freq, index) => {
        const when = index * 0.11;
        tone({ type: 'triangle', freq, duration: 0.45, gain: 0.14, attack: 0.006, when });
        tone({ type: 'sawtooth', freq, duration: 0.45, gain: 0.045, attack: 0.006, when, filterType: 'lowpass', filterFreq: 2400 });
      });
      for (const freq of [261.63, 329.63, 392.0]) {
        tone({ type: 'sine', freq, duration: 1.0, gain: 0.045, attack: 0.12, when: 0.1 });
      }
      noise({ duration: 0.9, gain: 0.08, attack: 0.15, when: 0.12, filterType: 'highpass', filterFreq: 3500, filterFreqEnd: 7000 });
    } catch {
      /* ignore */
    }
  }

  function stopAll() {
    try {
      stopMusic(0.05);
      for (const source of [...activeVoices]) {
        try {
          source.onended = null;
          source.stop();
        } catch {
          /* ignore */
        }
        try {
          source.disconnect();
        } catch {
          /* ignore */
        }
      }
      activeVoices.clear();
    } catch {
      /* ignore */
    }
  }

  async function suspend() {
    if (!ctx || disposed) return undefined;
    try {
      await ctx.suspend();
    } catch {
      /* ignore */
    }
    return undefined;
  }

  async function resume() {
    if (!ctx || disposed) return undefined;
    try {
      await ctx.resume();
    } catch {
      /* ignore */
    }
    return undefined;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopAll();
    if (ctx) {
      try {
        const closing = ctx.close();
        if (closing && typeof closing.catch === 'function') closing.catch(() => {});
      } catch {
        /* ignore */
      }
    }
    ctx = null;
    master = null;
    musicBus = null;
    sfxBus = null;
    noiseBuffer = null;
    music = null;
    activeVoices.clear();
  }

  return {
    unlock,
    applySettings,
    startSpin,
    setTension,
    tick,
    land,
    celebrate,
    stopAll,
    suspend,
    resume,
    dispose,
  };
}

export async function createNativeHaptics() {
  try {
    const { Capacitor } = await import('@capacitor/core');
    if (!Capacitor.isNativePlatform()) return null;
    const { Haptics, ImpactStyle, NotificationType } = await import('@capacitor/haptics');
    return {
      vibrate: (pattern) => {
        const duration = Array.isArray(pattern)
          ? pattern.reduce((total, part) => total + Math.max(0, Number(part) || 0), 0)
          : Number(pattern) || 0;
        return Haptics.vibrate({ duration: Math.max(1, Math.round(duration)) });
      },
      impact: (strength) => {
        const s = typeof strength === 'number' ? strength : 0;
        const style = s > 0.75 ? ImpactStyle.Heavy : s > 0.35 ? ImpactStyle.Medium : ImpactStyle.Light;
        return Haptics.impact({ style });
      },
      success: () => Haptics.notification({ type: NotificationType.Success }),
    };
  } catch {
    return null;
  }
}

export function createHaptics({
  isEnabled = () => true,
  native = null,
  vibrate = (pattern) => {
    try {
      return Boolean(globalThis.navigator?.vibrate?.(pattern));
    } catch {
      return false;
    }
  },
  now = () => Date.now(),
  minTickGapMs = 70,
} = {}) {
  let lastTickAt = -Infinity;

  function enabled() {
    try {
      return Boolean(isEnabled());
    } catch {
      return false;
    }
  }

  function vibratePattern(pattern) {
    if (!enabled()) return false;
    try {
      if (native && typeof native.vibrate === 'function') {
        const result = native.vibrate(pattern);
        if (result && typeof result.then === 'function') return result.then(() => true, () => false);
        return true;
      }
      return Boolean(vibrate(pattern));
    } catch {
      return false;
    }
  }

  function tick(strength = 1) {
    try {
      if (!enabled()) return false;
      const time = now();
      if (time - lastTickAt < minTickGapMs) return false;
      lastTickAt = time;
      const s = clamp01(Number.isFinite(strength) ? strength : 0);
      const duration = Math.min(40, Math.max(14, Math.round(14 + 26 * s)));
      if (native && typeof native.vibrate === 'function') {
        const result = native.vibrate(duration);
        if (result && typeof result.catch === 'function') result.catch(() => {});
        return true;
      }
      if (native && typeof native.impact === 'function') {
        const result = native.impact(s);
        if (result && typeof result.catch === 'function') result.catch(() => {});
        return true;
      }
      return Boolean(vibrate(duration));
    } catch {
      return false;
    }
  }

  function success() {
    if (!enabled()) return false;
    try {
      if (native && typeof native.success === 'function') {
        const result = native.success();
        if (result && typeof result.catch === 'function') result.catch(() => {});
        return true;
      }
      return Boolean(vibrate([0, 40, 35, 60, 30, 140]));
    } catch {
      return false;
    }
  }

  function cancel() {
    try {
      if (native) return false;
      return Boolean(vibrate(0));
    } catch {
      return false;
    }
  }

  return { vibrate: vibratePattern, tick, success, cancel };
}
