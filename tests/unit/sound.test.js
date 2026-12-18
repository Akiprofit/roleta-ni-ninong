// @vitest-environment node
import { describe, expect, test, vi } from 'vitest';
import {
  computeEffectiveGains,
  createHaptics,
  createNativeHaptics,
  createSoundEngine,
} from '../../src/js/sound.js';

function makeParam(value = 0) {
  return {
    value,
    targets: [],
    setValueAtTime(v) {
      this.value = v;
    },
    linearRampToValueAtTime(v) {
      this.value = v;
    },
    exponentialRampToValueAtTime(v) {
      this.value = v;
    },
    setTargetAtTime(v) {
      this.value = v;
      this.targets.push(v);
    },
    cancelScheduledValues() {},
  };
}

function makeNode(ctx, kind) {
  return {
    kind,
    ctx,
    connected: [],
    disconnected: 0,
    connect(dest) {
      this.connected.push(dest);
      return dest;
    },
    disconnect() {
      this.disconnected += 1;
    },
  };
}

function makeFakeAudioContext() {
  const ctx = {
    state: 'suspended',
    currentTime: 0,
    sampleRate: 48000,
    destination: { name: 'destination' },
    nodes: [],
    gains: [],
    oscillators: [],
    resume: vi.fn(async () => {
      ctx.state = 'running';
    }),
    suspend: vi.fn(async () => {
      ctx.state = 'suspended';
    }),
    close: vi.fn(async () => {}),
    createGain() {
      const n = makeNode(ctx, 'gain');
      n.gain = makeParam(1);
      ctx.gains.push(n);
      ctx.nodes.push(n);
      return n;
    },
    createOscillator() {
      const n = makeNode(ctx, 'osc');
      n.frequency = makeParam(440);
      n.detune = makeParam(0);
      n.type = 'sine';
      n.start = vi.fn();
      n.stop = vi.fn(() => {
        if (n.onended) n.onended();
      });
      ctx.oscillators.push(n);
      ctx.nodes.push(n);
      return n;
    },
    createBufferSource() {
      const n = makeNode(ctx, 'bufferSource');
      n.buffer = null;
      n.loop = false;
      n.playbackRate = makeParam(1);
      n.start = vi.fn();
      n.stop = vi.fn(() => {
        if (n.onended) n.onended();
      });
      return n;
    },
    createBiquadFilter() {
      const n = makeNode(ctx, 'filter');
      n.frequency = makeParam(350);
      n.Q = makeParam(1);
      n.type = 'lowpass';
      n.gain = makeParam(0);
      return n;
    },
    createDynamicsCompressor() {
      const n = makeNode(ctx, 'compressor');
      return n;
    },
    createBuffer(channels, length) {
      return { channels, length, getChannelData: () => new Float32Array(length) };
    },
  };
  return ctx;
}

describe('computeEffectiveGains', () => {
  test('maps settings and mutes everything when sound is disabled', () => {
    expect(
      computeEffectiveGains({
        soundEnabled: true,
        masterVolume: 0.8,
        musicVolume: 0.5,
        sfxVolume: 0.6,
      }),
    ).toEqual({ master: 0.8, music: 0.5, sfx: 0.6 });
    expect(
      computeEffectiveGains({
        soundEnabled: false,
        masterVolume: 0.8,
        musicVolume: 0.5,
        sfxVolume: 0.6,
      }).master,
    ).toBe(0);
    expect(computeEffectiveGains({ masterVolume: 9, musicVolume: -3, sfxVolume: NaN })).toEqual({
      master: 1,
      music: 0,
      sfx: 0,
    });
    expect(computeEffectiveGains()).toEqual({ master: 0.8, music: 0.5, sfx: 0.8 });
  });
});

describe('sound engine', () => {
  test('degrades silently with no AudioContext', async () => {
    const engine = createSoundEngine({
      audioContextFactory: () => {
        throw new Error('no audio');
      },
    });
    await expect(engine.unlock()).resolves.toBe(false);
    expect(() => {
      engine.applySettings({
        soundEnabled: true,
        masterVolume: 0.8,
        musicVolume: 0.5,
        sfxVolume: 0.8,
      });
      engine.startSpin();
      engine.setTension(0.5);
      engine.tick(1);
      engine.land();
      engine.celebrate();
      engine.stopAll();
    }).not.toThrow();
    await expect(engine.suspend()).resolves.toBeUndefined();
    await expect(engine.resume()).resolves.toBeUndefined();
    expect(() => engine.dispose()).not.toThrow();
  });

  test('unlock, spin, ticks and landing use a running graph and apply settings', async () => {
    let created = null;
    const engine = createSoundEngine({
      audioContextFactory: () => (created = makeFakeAudioContext()),
    });
    await expect(engine.unlock()).resolves.toBe(true);
    expect(created.resume).toHaveBeenCalledTimes(1);
    expect(created.gains.length).toBeGreaterThanOrEqual(3); // master + music + sfx buses

    engine.applySettings({
      soundEnabled: true,
      masterVolume: 0.4,
      musicVolume: 0.3,
      sfxVolume: 0.9,
    });
    expect(created.gains[0].gain.value).toBeCloseTo(0.4, 6);

    engine.startSpin();
    const startedAfterSpin = created.oscillators.length;
    expect(startedAfterSpin).toBeGreaterThan(0);
    engine.setTension(0.8);
    engine.tick(1);
    engine.setTension(1);
    engine.land();
    engine.celebrate();
    expect(created.oscillators.length).toBeGreaterThan(startedAfterSpin);

    engine.applySettings({
      soundEnabled: false,
      masterVolume: 0.4,
      musicVolume: 0.3,
      sfxVolume: 0.9,
    });
    expect(created.gains[0].gain.value).toBe(0);
    engine.stopAll();
    engine.dispose();
    expect(created.close).toHaveBeenCalled();
    expect(() => engine.tick(1)).not.toThrow(); // disposed engine is inert
    await expect(engine.unlock()).resolves.toBe(false);
  });

  test('suspends and resumes an existing context', async () => {
    let created = null;
    const engine = createSoundEngine({
      audioContextFactory: () => (created = makeFakeAudioContext()),
    });
    await engine.resume();
    expect(created).toBeNull(); // no context yet
    await engine.unlock();
    await engine.suspend();
    expect(created.suspend).toHaveBeenCalledTimes(1);
    await engine.resume();
    expect(created.resume).toHaveBeenCalledTimes(2);
    engine.dispose();
    engine.dispose(); // idempotent
    expect(created.close).toHaveBeenCalledTimes(1);
  });
});

describe('haptics', () => {
  test('respects enabled flag and uses web patterns', () => {
    let enabled = true;
    let last = null;
    const haptics = createHaptics({
      isEnabled: () => enabled,
      vibrate: (p) => {
        last = p;
        return true;
      },
      now: () => 1000,
    });
    expect(haptics.tick(1)).toBe(true);
    expect(last).toBe(40);
    expect(haptics.tick(1)).toBe(false); // throttled at same timestamp
    haptics.success();
    expect(last).toEqual([0, 40, 35, 60, 30, 140]);
    enabled = false;
    haptics.vibrate(50);
    expect(last).toEqual([0, 40, 35, 60, 30, 140]); // unchanged when disabled
    enabled = true;
    haptics.cancel();
    expect(last).toBe(0);
  });

  test('prefers native adapter when present', async () => {
    const native = {
      vibrate: vi.fn(async () => {}),
      impact: vi.fn(async () => {}),
      success: vi.fn(async () => {}),
    };
    const web = vi.fn(() => true);
    const haptics = createHaptics({ native, vibrate: web, now: () => 5000 });
    haptics.tick(0.2);
    haptics.success();
    expect(native.vibrate).toHaveBeenCalledTimes(1);
    expect(native.vibrate).toHaveBeenCalledWith(19);
    expect(native.impact).not.toHaveBeenCalled();
    expect(native.success).toHaveBeenCalledTimes(1);
    expect(web).not.toHaveBeenCalled();
  });

  test('throttles ticks by time, handles errors, and falls back safely', () => {
    let time = 0;
    const patterns = [];
    const haptics = createHaptics({
      vibrate: (p) => {
        patterns.push(p);
        return true;
      },
      now: () => time,
    });
    expect(haptics.tick(0)).toBe(true);
    expect(patterns[0]).toBe(14);
    time = 69;
    expect(haptics.tick(1)).toBe(false);
    time = 70;
    expect(haptics.tick(0.5)).toBe(true);
    expect(patterns[1]).toBe(27);
    time = 140;
    expect(haptics.tick(5)).toBe(true);
    expect(patterns[2]).toBe(40);
    const broken = createHaptics({
      vibrate: () => {
        throw new Error('nope');
      },
    });
    expect(broken.vibrate(10)).toBe(false);
    expect(broken.tick(1)).toBe(false);
    expect(broken.success()).toBe(false);
    expect(broken.cancel()).toBe(false);
  });

  test('native adapter factory resolves null outside Capacitor', async () => {
    await expect(createNativeHaptics()).resolves.toBeNull();
  });
});
