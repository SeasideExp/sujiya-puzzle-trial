(function (global) {
  'use strict';

  /* =========================================================================
   * Web Audio API 効果音 & BGM エンジン
   * - トップ画面マスターBGM音量: 50% (0.5)
   * - パズル画面マスターBGM音量: 25% (0.25)
   * ========================================================================= */
  const BGM_MASTER_VOLUME_TOP = 0.5;
  const BGM_MASTER_VOLUME_PUZZLE = 0.25;
  const BGM_MASTER_VOLUME = BGM_MASTER_VOLUME_TOP;

  let audioCtx = null;
  let soundEnabled = true;
  let bgmEnabled = true;
  let bgmPlayer = null;
  let bgmStartedOnce = false;
  let currentBgmVolume = BGM_MASTER_VOLUME_TOP;

  function ensureBgmPlayer() {
    if (bgmPlayer) return bgmPlayer;
    try {
      const Engine = global.GameBgmEngine;
      const track = global.GAME_BGM_TRACK;
      if (!Engine || !Engine.GameBgmPlayer || !track) return null;
      bgmPlayer = new Engine.GameBgmPlayer({
        track,
        initialVolume: currentBgmVolume
      });
      bgmPlayer.setVolume(currentBgmVolume);
      bgmPlayer.setMuted(!bgmEnabled);
      return bgmPlayer;
    } catch (_) {
      return null;
    }
  }

  function startBgmIfNeeded() {
    if (!bgmEnabled) return;
    try {
      const player = ensureBgmPlayer();
      if (!player) return;
      player.setVolume(currentBgmVolume);
      player.setMuted(false);
      if (player.isPlaying) return;
      if (bgmStartedOnce && player.paused) {
        Promise.resolve(player.resume()).catch(() => {});
      } else {
        bgmStartedOnce = true;
        Promise.resolve(player.play()).catch(() => {});
      }
    } catch (_) {}
  }

  function setEnabled(flag) {
    soundEnabled = !!flag;
  }

  function isEnabled() {
    return soundEnabled;
  }

  function setBgmEnabled(flag, { autoStart = true } = {}) {
    bgmEnabled = !!flag;
    try {
      if (!bgmPlayer && (!bgmEnabled || !autoStart)) return;
      const player = ensureBgmPlayer();
      if (!player) return;
      player.setVolume(currentBgmVolume);
      player.setMuted(!bgmEnabled);
      if (bgmEnabled) {
        if (autoStart) startBgmIfNeeded();
      } else if (player.isPlaying) {
        player.pause();
      }
    } catch (_) {}
  }

  function setBgmScene(scene) {
    currentBgmVolume = scene === 'puzzle' ? BGM_MASTER_VOLUME_PUZZLE : BGM_MASTER_VOLUME_TOP;
    try {
      if (bgmPlayer) {
        bgmPlayer.setVolume(currentBgmVolume);
      }
    } catch (_) {}
  }

  function isBgmEnabled() {
    return bgmEnabled;
  }

  function getBgmMasterVolume() {
    return currentBgmVolume;
  }

  function ensureAudio() {
    if (!soundEnabled) return null;
    try {
      if (!audioCtx) {
        const Ctx = global.AudioContext || global.webkitAudioContext;
        if (!Ctx) return null;
        audioCtx = new Ctx();
      }
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return audioCtx;
    } catch (_) {
      return null;
    }
  }

  function playTone(freq, dur, type = 'triangle', vol = 0.068, endFreq = null) {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
      gain.gain.setValueAtTime(vol, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + dur + 0.015);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + dur + 0.02);
    } catch (_) {}
  }

  function playClick(f = 620) {
    playTone(f, 0.04, 'triangle', 0.065, f * 1.14);
  }

  function playLockedBeep() {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(310, now);
      osc.frequency.setValueAtTime(240, now + 0.05);
      gain.gain.setValueAtTime(0.05, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
      osc.connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.12);
    } catch (_) {}
  }

  function playFocusPing() {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const now = ctx.currentTime;
      [740, 987.77].forEach((freq, i) => {
        const t = now + i * 0.055;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.07, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.15);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.17);
      });
    } catch (_) {}
  }

  function playOvertakeSE(isExpress = false) {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const now = ctx.currentTime;
      const freqs = isExpress ? [987.77, 1318.5, 1567.98, 1975.5] : [783.99, 1046.5, 1318.5];
      const step = isExpress ? 0.038 : 0.052;
      freqs.forEach((freq, i) => {
        const t = now + i * step;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = isExpress ? 'triangle' : 'sine';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.055, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.14);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.16);
      });
    } catch (_) {}
  }

  function playClearFanfare(isStar3) {
    try {
      const ctx = ensureAudio();
      if (!ctx) return;
      const now = ctx.currentTime;
      const notes = isStar3
        ? [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98]
        : [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, i) => {
        const t = now + i * 0.082;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, t);
        gain.gain.setValueAtTime(0.085, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
        osc.connect(gain).connect(ctx.destination);
        osc.start(t);
        osc.stop(t + 0.44);
      });
    } catch (_) {}
  }

  global.SujiyaSound = {
    BGM_MASTER_VOLUME,
    BGM_MASTER_VOLUME_TOP,
    BGM_MASTER_VOLUME_PUZZLE,
    setEnabled,
    isEnabled,
    setBgmEnabled,
    setBgmScene,
    isBgmEnabled,
    getBgmMasterVolume,
    startBgmIfNeeded,
    ensureAudio,
    playTone,
    playClick,
    playLockedBeep,
    playFocusPing,
    playOvertakeSE,
    playClearFanfare
  };
})(window);
