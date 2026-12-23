/**
 * Web Audio API sound engine for 2D Airport Tug.
 * Works offline with zero external audio files.
 */
(() => {
  "use strict";

  const STORAGE_KEY = "airport_tug_sound_v1";
  let enabled = true;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "0") enabled = false;
  } catch (_) {}

  let ctx = null;
  let engineOsc = null;
  let engineGain = null;
  let bgInterval = null;
  let bgStep = 0;

  function ensureContext() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
    }
    if (ctx.state === "suspended") {
      ctx.resume().catch(() => {});
    }
    return ctx;
  }

  function startEngine() {
    if (!enabled) return;
    const ac = ensureContext();
    if (!ac || engineOsc) return;

    engineOsc = ac.createOscillator();
    engineGain = ac.createGain();
    engineOsc.type = "sawtooth";
    engineOsc.frequency.value = 48;

    const filter = ac.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 180;

    engineGain.gain.value = 0.0;
    engineOsc.connect(filter);
    filter.connect(engineGain);
    engineGain.connect(ac.destination);
    engineOsc.start();
  }

  function updateEngine(speedRatio, isPlaying) {
    if (!enabled || !isPlaying) {
      if (engineGain && ctx) {
        engineGain.gain.setTargetAtTime(0, ctx.currentTime, 0.08);
      }
      return;
    }
    startEngine();
    if (!engineOsc || !engineGain || !ctx) return;

    const freq = 46 + Math.min(1, speedRatio) * 58;
    const vol = 0.015 + Math.min(1, speedRatio) * 0.03;
    engineOsc.frequency.setTargetAtTime(freq, ctx.currentTime, 0.06);
    engineGain.gain.setTargetAtTime(vol, ctx.currentTime, 0.08);
  }

  function startMusic() {
    if (!enabled || bgInterval) return;
    const notes = [196.0, 246.94, 293.66, 220.0, 174.61, 220.0, 261.63, 196.0];
    bgInterval = setInterval(() => {
      if (!enabled) return;
      const ac = ensureContext();
      if (!ac || ac.state !== "running") return;

      const osc = ac.createOscillator();
      const gain = ac.createGain();
      osc.type = "sine";
      osc.frequency.value = notes[bgStep % notes.length];
      bgStep++;

      gain.gain.setValueAtTime(0.0001, ac.currentTime);
      gain.gain.linearRampToValueAtTime(0.022, ac.currentTime + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + 0.65);

      osc.connect(gain);
      gain.connect(ac.destination);
      osc.start();
      osc.stop(ac.currentTime + 0.7);
    }, 680);
  }

  function stopMusic() {
    if (bgInterval) {
      clearInterval(bgInterval);
      bgInterval = null;
    }
  }

  function playTone(freq, duration, type = "sine", vol = 0.08, delay = 0) {
    if (!enabled) return;
    const ac = ensureContext();
    if (!ac) return;

    const t = ac.currentTime + delay;
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(vol, t + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    osc.connect(gain);
    gain.connect(ac.destination);
    osc.start(t);
    osc.stop(t + duration + 0.02);
  }

  function playHitch(attached) {
    if (attached) {
      playTone(320, 0.09, "square", 0.06, 0);
      playTone(520, 0.12, "triangle", 0.07, 0.07);
    } else {
      playTone(420, 0.08, "triangle", 0.06, 0);
      playTone(240, 0.1, "square", 0.05, 0.06);
    }
  }

  function playWarning() {
    playTone(660, 0.1, "square", 0.04, 0);
    playTone(660, 0.1, "square", 0.04, 0.14);
  }

  function playCollision() {
    if (!enabled) return;
    const ac = ensureContext();
    if (!ac) return;

    // Low impact thud
    playTone(95, 0.28, "sawtooth", 0.12, 0);
    playTone(55, 0.32, "sine", 0.14, 0.02);

    // Short noise burst
    const bufSize = Math.floor(ac.sampleRate * 0.2);
    const buffer = ac.createBuffer(1, bufSize, ac.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufSize);
    }
    const noise = ac.createBufferSource();
    noise.buffer = buffer;
    const gain = ac.createGain();
    gain.gain.value = 0.08;
    noise.connect(gain);
    gain.connect(ac.destination);
    noise.start();
  }

  function playLevelComplete() {
    playTone(523.25, 0.18, "triangle", 0.09, 0);
    playTone(659.25, 0.18, "triangle", 0.09, 0.14);
    playTone(783.99, 0.36, "triangle", 0.1, 0.28);
  }

  function unlock() {
    if (!enabled) return;
    ensureContext();
    startMusic();
  }

  function setEnabled(next) {
    enabled = Boolean(next);
    try {
      localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
    } catch (_) {}
    if (enabled) {
      ensureContext();
      startMusic();
    } else {
      stopMusic();
      if (engineGain && ctx) {
        engineGain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
      }
    }
    return enabled;
  }

  function toggle() {
    return setEnabled(!enabled);
  }

  window.TUG_AUDIO = {
    isEnabled: () => enabled,
    setEnabled,
    toggle,
    unlock,
    updateEngine,
    playHitch,
    playWarning,
    playCollision,
    playLevelComplete,
  };
})();
