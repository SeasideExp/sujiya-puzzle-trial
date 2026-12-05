/**
 * Game BGM Engine Bundle (UnisonFilterSynth + GameBgmPlayer)
 * Exported by: J-Fusion & Train BGM Studio Ver.0.19
 *
 * - ビルド不要 / file:// 直開き対応 / ES Modules 不使用
 * - 楽曲専用 .js (window.GAME_BGM_TRACK / window.GAME_BGM_TRACKS) をそのまま読み込んでループ再生できます。
 *
 * [API]
 *   const { GameBgmPlayer } = window.GameBgmEngine;
 *   const bgm = new GameBgmPlayer({ track: window.GAME_BGM_TRACK });
 *   await bgm.play();          // 再生開始（track を指定して play(trackData) も可）
 *   bgm.pause();               // 一時停止（位置保持）
 *   await bgm.resume();        // 再開
 *   bgm.stop();                // 停止（先頭に戻す）
 *   bgm.setVolume(0.5);        // 音量設定 (0.0 .. 1.0)
 *   bgm.setMuted(true / false);// ミュート切替
 *   bgm.setBpm(120);           // テンポ動的変更
 *   bgm.setUseSynth(true/false);// UnisonFilterSynth ON / Simple Osc OFF 切替
 *   bgm.setLeadEnabled(true/false); // LEAD ON / MUTE 切替
 */
(function (global) {
  'use strict';

  class UnisonFilterSynth {
    /**
     * @param {AudioContext} ctx
     * @param {AudioNode} [destination] 出力先（省略時は ctx.destination）
     * @param {object} [options]
     * @param {boolean} [options.offline=false] オフライン書き出し時は決定的ジッター＆onended切断省略
     */
    constructor(ctx, destination = ctx.destination, { offline = false } = {}) {
      this.ctx = ctx;
      this.destination = destination;
      this.offline = Boolean(offline);
      this.maxFreq = Math.min(20000, ctx.sampleRate * 0.45);
    }

    /**
     * MIDIノート番号を周波数(Hz)に変換
     */
    static midiToFreq(midi) {
      return 440 * Math.pow(2, (midi - 69) / 12);
    }

    /**
     * 非線形(pow 1.65)・非対称(+4% on positive side)のデチューン値(cent)とパン位置(-1..1)を生成
     */
    static computeUnisonLayout(voices, detuneSpread, stereoSpread) {
      if (voices <= 1) {
        return [{ detune: 0, pan: 0 }];
      }

      const layout = [];
      const mid = (voices - 1) / 2;

      for (let i = 0; i < voices; i++) {
        const norm = (i - mid) / mid;
        const sign = Math.sign(norm);
        const abs = Math.abs(norm);

        const asymmetry = sign > 0 ? 1.04 : 1.0;
        const detune = sign * Math.pow(abs, 1.65) * detuneSpread * asymmetry;
        const pan = norm * stereoSpread;

        layout.push({ detune, pan });
      }
      return layout;
    }

    /**
     * ノート発音を開始し、停止用ハンドル(release関数)を返す
     */
    noteOn(midi, preset, { velocity = 0.8, time = this.ctx.currentTime } = {}) {
      const ctx = this.ctx;
      const freq = UnisonFilterSynth.midiToFreq(midi);
      const vel = Math.max(0.01, Math.min(1.0, velocity));
      const t0 = Math.max(ctx.currentTime, time);

      const {
        voices = 3,
        wave = 'sawtooth',
        subOsc = { enabled: false, wave: 'square', gain: 0.35, octave: -1 },
        detuneSpread = 15,
        stereoSpread = 0.7,
        gain = 0.25,
        filter: fCfg,
        amp: aCfg,
      } = preset;

      // 1. ゲイン・フィルター・アンプ段の構築
      const preGain = ctx.createGain();
      const totalSources = voices + (subOsc?.enabled ? 1 : 0);
      preGain.gain.setValueAtTime(1 / Math.sqrt(totalSources), t0);

      const filterStages = fCfg.stages === 2 ? 2 : 1;
      const filters = [];
      const stageQ = filterStages === 2
        ? Math.max(0.7, Math.sqrt(fCfg.q ?? 1.0))
        : (fCfg.q ?? 1.0);

      for (let s = 0; s < filterStages; s++) {
        const lpf = ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.Q.setValueAtTime(stageQ, t0);
        filters.push(lpf);
      }

      const ampGain = ctx.createGain();
      ampGain.gain.setValueAtTime(0.0001, t0);

      let tailNode = preGain;
      for (const f of filters) {
        tailNode.connect(f);
        tailNode = f;
      }
      tailNode.connect(ampGain);
      ampGain.connect(this.destination);

      // 2. オシレーター群（ユニゾン＆ステレオ配置）
      const oscNodes = [];
      const auxNodes = [preGain, ...filters, ampGain];
      const layout = UnisonFilterSynth.computeUnisonLayout(voices, detuneSpread, stereoSpread);

      for (let i = 0; i < layout.length; i++) {
        const { detune, pan } = layout[i];
        const osc = ctx.createOscillator();
        osc.type = wave;
        osc.frequency.setValueAtTime(freq, t0);
        osc.detune.setValueAtTime(detune, t0);

        const jitter = i === 0 ? 0 : (this.offline ? 0 : Math.random() * 0.0015);

        if (stereoSpread > 0 && typeof ctx.createStereoPanner === 'function') {
          const panner = ctx.createStereoPanner();
          panner.pan.setValueAtTime(pan, t0);
          osc.connect(panner);
          panner.connect(preGain);
          auxNodes.push(panner);
        } else {
          osc.connect(preGain);
        }

        osc.start(t0 + jitter);
        oscNodes.push(osc);
      }

      // サブオシレーター（中央固定・octave対応）
      if (subOsc?.enabled) {
        const sub = ctx.createOscillator();
        const subGainNode = ctx.createGain();
        const octRatio = Math.pow(2, subOsc.octave ?? -1);

        sub.type = subOsc.wave ?? 'square';
        sub.frequency.setValueAtTime(freq * octRatio, t0);
        subGainNode.gain.setValueAtTime(subOsc.gain ?? 0.35, t0);

        sub.connect(subGainNode);
        subGainNode.connect(preGain);
        sub.start(t0);

        oscNodes.push(sub);
        auxNodes.push(subGainNode);
      }

      // 3. フィルターエンベロープ（キートラッキング＆ベロシティ連動）
      const clampFreq = (hz) => Math.max(25, Math.min(this.maxFreq, hz));
      const baseCutoff = clampFreq(freq * (fCfg.keyTrack ?? 1.0) + (fCfg.baseHz ?? 0));
      const velCurve = Math.pow(vel, fCfg.velSensitivity ?? 1.3);
      const peakCutoff = clampFreq(baseCutoff + (fCfg.envAmount ?? 3000) * velCurve);
      const sustainCutoff = clampFreq(baseCutoff + (peakCutoff - baseCutoff) * (fCfg.sustain ?? 0.2));

      const fAtk = Math.max(0.002, fCfg.attack ?? 0.01);
      const fDec = Math.max(0.01, fCfg.decay ?? 0.25);

      for (const lpf of filters) {
        lpf.frequency.setValueAtTime(baseCutoff, t0);
        lpf.frequency.exponentialRampToValueAtTime(peakCutoff, t0 + fAtk);
        lpf.frequency.setTargetAtTime(sustainCutoff, t0 + fAtk, fDec / 3);
      }

      // 4. アンプエンベロープ（指数減衰）
      const peakAmp = gain * vel;
      const sustainAmp = Math.max(0.0001, peakAmp * (aCfg.sustain ?? 0.7));
      const aAtk = Math.max(0.002, aCfg.attack ?? 0.01);
      const aDec = Math.max(0.01, aCfg.decay ?? 0.2);

      ampGain.gain.setValueAtTime(0.0001, t0);
      ampGain.gain.linearRampToValueAtTime(peakAmp, t0 + aAtk);
      ampGain.gain.setTargetAtTime(sustainAmp, t0 + aAtk, aDec / 3);

      // 5. リリース処理（フィルター先閉じ＆自動ノード切断）
      let released = false;
      const release = (releaseTime = ctx.currentTime) => {
        if (released) return;
        released = true;

        const tRel = Math.max(t0 + 0.005, releaseTime);
        const fRel = Math.max(0.01, fCfg.release ?? 0.3);
        const aRel = Math.max(0.015, aCfg.release ?? 0.5);

        for (const lpf of filters) {
          lpf.frequency.cancelScheduledValues(tRel);
          lpf.frequency.setTargetAtTime(baseCutoff, tRel, fRel / 3);
        }

        ampGain.gain.cancelScheduledValues(tRel);
        ampGain.gain.setTargetAtTime(0.0001, tRel, aRel / 3.5);

        const stopAt = tRel + aRel * 1.6 + 0.05;
        oscNodes.forEach((osc, idx) => {
          osc.stop(stopAt);
          if (idx === 0 && !this.offline) {
            osc.onended = () => {
              try {
                oscNodes.forEach((o) => o.disconnect());
                auxNodes.forEach((n) => n.disconnect());
              } catch (_) {}
            };
          }
        });
      };

      return { release };
    }

    /**
     * シーケンサー向け：開始時刻と音の長さ(duration)を指定して発音
     */
    playNote(midi, preset, { velocity = 0.8, time = this.ctx.currentTime, duration = 0.5 } = {}) {
      const voice = this.noteOn(midi, preset, { velocity, time });
      voice.release(time + duration);
      return voice;
    }
  }

  function buildAudioGraph(ctx, { volume, bpm, delayCfg, delayEnabled = true, withAnalyser = false, offline = false }) {
    const masterGain = ctx.createGain();
    masterGain.gain.value = volume;

    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -14;
    compressor.knee.value = 12;
    compressor.ratio.value = 4;
    compressor.attack.value = 0.004;
    compressor.release.value = 0.14;

    const delayNode = ctx.createDelay(1.5);
    delayNode.delayTime.value = Math.min(1.4, (60 / bpm) * 0.75);

    const delayFeedback = ctx.createGain();
    delayFeedback.gain.value = delayEnabled ? delayCfg.feedback : 0;

    const delayFilter = ctx.createBiquadFilter();
    delayFilter.type = 'lowpass';
    delayFilter.frequency.value = delayCfg.lpf;

    const delayWet = ctx.createGain();
    delayWet.gain.value = delayEnabled ? delayCfg.wet : 0;

    compressor.connect(masterGain);
    compressor.connect(delayNode);
    delayNode.connect(delayFilter);
    delayFilter.connect(delayFeedback);
    delayFeedback.connect(delayNode);
    delayFilter.connect(delayWet);
    delayWet.connect(masterGain);

    let analyser = null;
    if (withAnalyser) {
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.82;
      masterGain.connect(analyser);
      analyser.connect(ctx.destination);
    } else {
      masterGain.connect(ctx.destination);
    }

    const synth = new UnisonFilterSynth(ctx, compressor, { offline });

    const bufferSize = Math.floor(ctx.sampleRate * 0.5);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    if (offline) {
      let seed = 0x12345678;
      for (let i = 0; i < bufferSize; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        data[i] = (seed / 0x80000000) - 1;
      }
    } else {
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }
    }

    return {
      ctx,
      offline,
      masterGain,
      compressor,
      analyser,
      delayNode,
      delayFeedback,
      delayFilter,
      delayWet,
      synth,
      noiseBuffer,
    };
  }

  function normalizeMelody(melody) {
    if (!Array.isArray(melody)) return [];
    return melody.map((item) => {
      if (Array.isArray(item)) {
        return { step: item[0], midi: item[1], dur: item[2], vel: item[3] };
      }
      return item;
    });
  }

  class GameBgmPlayer {
    constructor({ ctx = null, track = null, initialVolume = null, onStep = null } = {}) {
      this.externalCtx = ctx;
      this.ctx = ctx || null;
      this.graph = null;
      this.track = null;
      this.melodyMap = new Map();

      this.bpm = 120;
      this.volume = typeof initialVolume === 'number' ? initialVolume : 0.5;
      this.muted = false;
      this.useSynth = true;
      this.partsEnabled = { lead: true, bass: true, chord: true, arp: true, drums: true };
      this.delayEnabled = true;

      this.isPlaying = false;
      this.paused = false;
      this.currentStep = 0;
      this.nextNoteTime = 0;
      this.timerId = null;
      this.onStep = onStep;

      if (track) {
        this.loadTrack(track);
      } else if (global.GAME_BGM_TRACK) {
        this.loadTrack(global.GAME_BGM_TRACK);
      }
    }

    loadTrack(trackData) {
      if (!trackData || !Array.isArray(trackData.chords) || trackData.chords.length === 0) {
        throw new Error('有効な楽曲データではありません。');
      }
      this.track = trackData;
      this.bpm = trackData.bpm || 120;
      if (typeof trackData.useSynth === 'boolean') this.useSynth = trackData.useSynth;
      if (trackData.partsEnabled && typeof trackData.partsEnabled === 'object') {
        this.partsEnabled = {
          lead: trackData.partsEnabled.lead !== false,
          bass: trackData.partsEnabled.bass !== false,
          chord: trackData.partsEnabled.chord !== false,
          arp: trackData.partsEnabled.arp !== false,
          drums: trackData.partsEnabled.drums !== false,
        };
      } else if (typeof trackData.leadEnabled === 'boolean') {
        this.partsEnabled.lead = trackData.leadEnabled;
      }
      if (typeof trackData.delayEnabled === 'boolean') this.delayEnabled = trackData.delayEnabled;
      if (typeof trackData.volume === 'number' && this.graph === null) {
        this.volume = trackData.volume;
      }

      this.melodyMap.clear();
      for (const n of normalizeMelody(trackData.melody)) {
        this.melodyMap.set(n.step, n);
      }

      this.currentStep = 0;
      this._syncDelay();
      this._syncGain();
      return this;
    }

    _initAudio() {
      if (this.graph) return;
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        this.ctx = new AudioCtx();
      }
      const delayCfg = (this.track && this.track.delayCfg) || { feedback: 0.22, lpf: 2600, wet: 0.16 };
      this.graph = buildAudioGraph(this.ctx, {
        volume: this.muted ? 0 : this.volume,
        bpm: this.bpm,
        delayCfg,
        delayEnabled: this.delayEnabled,
        withAnalyser: false,
      });
    }

    _syncGain() {
      if (!this.graph || !this.ctx) return;
      const target = this.muted ? 0 : this.volume;
      this.graph.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
    }

    _syncDelay() {
      if (!this.graph || !this.ctx || !this.track) return;
      const t = this.ctx.currentTime;
      const dotted8th = Math.min(1.4, (60 / this.bpm) * 0.75);
      const cfg = this.track.delayCfg || { feedback: 0.22, lpf: 2600, wet: 0.16 };
      this.graph.delayNode.delayTime.setTargetAtTime(dotted8th, t, 0.035);
      this.graph.delayFeedback.gain.setTargetAtTime(this.delayEnabled ? cfg.feedback : 0, t, 0.04);
      this.graph.delayFilter.frequency.setTargetAtTime(cfg.lpf, t, 0.04);
      this.graph.delayWet.gain.setTargetAtTime(this.delayEnabled ? cfg.wet : 0, t, 0.04);
    }

    async play(trackData = null) {
      if (trackData) {
        this.loadTrack(trackData);
      } else if (!this.track && global.GAME_BGM_TRACK) {
        this.loadTrack(global.GAME_BGM_TRACK);
      }
      if (!this.track) throw new Error('楽曲データがロードされていません。');

      this._initAudio();
      if (this.ctx.state !== 'running') {
        await this.ctx.resume();
      }
      this.paused = false;
      this.currentStep = 0;
      this._syncDelay();
      this._syncGain();
      if (!this.isPlaying) {
        this.isPlaying = true;
        this.nextNoteTime = this.ctx.currentTime + 0.05;
        this.timerId = setInterval(() => this._scheduler(), 25);
      }
      return true;
    }

    stop() {
      this.isPlaying = false;
      this.paused = false;
      this.currentStep = 0;
      if (this.timerId !== null) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
    }

    pause() {
      if (!this.isPlaying) return;
      this.isPlaying = false;
      this.paused = true;
      if (this.timerId !== null) {
        clearInterval(this.timerId);
        this.timerId = null;
      }
    }

    async resume() {
      if (!this.paused || !this.track) return false;
      this._initAudio();
      if (this.ctx.state !== 'running') {
        await this.ctx.resume();
      }
      this.paused = false;
      this.isPlaying = true;
      this.nextNoteTime = this.ctx.currentTime + 0.05;
      this.timerId = setInterval(() => this._scheduler(), 25);
      return true;
    }

    setVolume(val) {
      this.volume = Math.max(0, Math.min(1, Number(val)));
      this._syncGain();
    }

    setMuted(flag) {
      this.muted = Boolean(flag);
      this._syncGain();
    }

    setBpm(val) {
      this.bpm = Math.max(60, Math.min(180, Math.round(Number(val))));
      this._syncDelay();
    }

    setUseSynth(flag) {
      this.useSynth = Boolean(flag);
    }

    setPartEnabled(partKey, flag) {
      if (Object.prototype.hasOwnProperty.call(this.partsEnabled, partKey)) {
        this.partsEnabled[partKey] = Boolean(flag);
      }
    }

    setLeadEnabled(flag) {
      this.setPartEnabled('lead', flag);
    }

    setDelayEnabled(flag) {
      this.delayEnabled = Boolean(flag);
      this._syncDelay();
    }

    _scheduler() {
      if (!this.isPlaying || !this.track) return;
      const totalSteps = this.track.chords.length * 16;
      const stepDur = 60 / this.bpm / 4;
      const lookahead = 0.12;

      if (this.nextNoteTime < this.ctx.currentTime - 0.08) {
        this.nextNoteTime = this.ctx.currentTime + 0.02;
      }

      while (this.nextNoteTime < this.ctx.currentTime + lookahead) {
        const swingOffset = (this.track.swing > 0 && this.currentStep % 2 === 1)
          ? stepDur * this.track.swing
          : 0;
        this._scheduleStep(this.currentStep, this.nextNoteTime + swingOffset, stepDur);
        this.nextNoteTime += stepDur;
        this.currentStep = (this.currentStep + 1) % totalSteps;
      }
    }

    _isBarSectionB(bar) {
      if (this.track.sectionMode === 'B') return true;
      if (this.track.sectionMode === 'A') return false;
      return bar >= 8;
    }

    getActiveLeadPreset() {
      return this.track.synthPresets.lead;
    }

    _scheduleStep(step, time, stepDur) {
      const bar = Math.floor(step / 16);
      const localStep = step % 16;
      const isB = this._isBarSectionB(bar);
      const chord = this.track.chords[bar];

      if (typeof this.onStep === 'function') {
        this.onStep({ step, bar: bar + 1, isB, chordName: chord.name, bpm: this.bpm });
      }

      const cfg = {
        track: this.track,
        melodyMap: this.melodyMap,
        useSynth: this.useSynth,
        partsEnabled: { ...this.partsEnabled },
        leadPreset: this.track.synthPresets.lead,
      };
      this._scheduleStepAudio(this.graph, cfg, { step, bar, localStep, isB, chord, time, stepDur });
    }

    _scheduleStepAudio(graph, cfg, { step, localStep, isB, chord, time, stepDur }) {
      const { track, melodyMap, useSynth, partsEnabled, leadPreset } = cfg;
      const leadOn = partsEnabled ? partsEnabled.lead !== false : cfg.leadEnabled !== false;

      // 1. LEAD
      if (leadOn) {
        const mel = melodyMap.get(step);
        if (mel) {
          this._playPartNote(graph, track, 'lead', mel.midi, {
            velocity: mel.vel,
            time,
            duration: mel.dur * stepDur * (track.leadDurRatio ?? 0.92),
            useSynth,
            leadPreset,
          });
        }
      }

      // 2-5. Backing Parts
      if (track.backing) {
        this._playDeclarativeBacking(graph, track, {
          localStep,
          isB,
          chord,
          time,
          stepDur,
          useSynth,
          leadPreset,
          partsEnabled: partsEnabled || { lead: leadOn, bass: true, chord: true, arp: true, drums: true },
        });
      } else if (typeof track.scheduleBacking === 'function') {
        track.scheduleBacking(this, { step, localStep, isB, chord, time, stepDur });
      }
    }

    _playDeclarativeBacking(graph, track, { localStep, isB, chord, time, stepDur, useSynth, leadPreset, partsEnabled }) {
      const b = track.backing;
      const parts = partsEnabled || { bass: true, chord: true, arp: true, drums: true };

      // Bass
      if (parts.bass !== false && b.bass) {
        if (b.bass.mode === 'prog') {
          if (isB || localStep % 2 === 0 || localStep === 3 || localStep === 11 || localStep === 15) {
            const offset = b.bass.offsets[localStep] || 0;
            const vel = localStep % 4 === 0 ? 0.96 : (localStep % 2 === 0 ? 0.84 : 0.74);
            this._playPartNote(graph, track, 'bass', chord.root + offset, {
              velocity: vel, time, duration: stepDur * (isB ? 0.85 : 1.1), useSynth, leadPreset,
            });
          }
        } else if (b.bass.mode === 'pattern' && b.bass.pattern) {
          const hit = b.bass.pattern[localStep];
          if (hit) {
            this._playPartNote(graph, track, 'bass', chord.root + hit.offset, {
              velocity: hit.vel, time, duration: stepDur * hit.dur, useSynth, leadPreset,
            });
          }
        } else if (b.bass.mode === 'steam') {
          if (localStep % 2 === 0) {
            let bassMidi = chord.root;
            let bassVel = 0.9;
            if (localStep === 6 || localStep === 14) {
              bassMidi = chord.root + 7;
              bassVel = 0.78;
            } else if (localStep % 4 === 2) {
              bassMidi = chord.root + 12;
              bassVel = 0.8;
            }
            this._playPartNote(graph, track, 'bass', bassMidi, {
              velocity: bassVel, time, duration: stepDur * 1.45, useSynth, leadPreset,
            });
          }
        }
      }

      // Chord
      if (parts.chord !== false && b.chord) {
        const hits = isB ? b.chord.hitsB : b.chord.hitsA;
        const cHit = hits && hits.find((h) => h.s === localStep);
        if (cHit) {
          for (const noteMidi of chord.notes) {
            this._playPartNote(graph, track, 'chord', noteMidi, {
              velocity: cHit.vel, time, duration: cHit.dur * stepDur, useSynth, leadPreset,
            });
          }
        }
      }

      // Arp
      if (parts.arp !== false && b.arp) {
        if (b.arp.mode === 'neon') {
          if (localStep % 2 === 0 || localStep === 15) {
            const idx = (localStep >> 1) % chord.notes.length;
            const arpNote = chord.notes[idx] + (localStep >= 8 ? 12 : 0);
            this._playPartNote(graph, track, 'arp', arpNote, {
              velocity: localStep % 4 === 0 ? b.arp.velMain : b.arp.velSub,
              time,
              duration: stepDur * b.arp.durSteps,
              useSynth,
              leadPreset,
            });
          }
        } else if (b.arp.mode === 'ordered') {
          const order = b.arp.order;
          const idx = order[localStep % order.length];
          let oct = 12;
          if (b.arp.octMode === 'mod4_3') {
            oct = localStep % 4 === 3 ? 24 : 12;
          } else if (b.arp.octMode === 'ge4_high24') {
            oct = localStep % 8 >= 4 ? 24 : 12;
          }
          const arpNote = chord.notes[idx] + oct;
          this._playPartNote(graph, track, 'arp', arpNote, {
            velocity: localStep % 4 === 0 ? b.arp.velMain : b.arp.velSub,
            time,
            duration: stepDur * b.arp.durSteps,
            useSynth,
            leadPreset,
          });
        }
      }

      // Drums
      if (parts.drums !== false) {
        if (b.drums === 'prog') {
          this._playProgDrums(localStep, isB, time, graph, useSynth);
        } else if (b.drums === 'resort') {
          this._playResortDrums(localStep, isB, time, graph, useSynth);
        } else if (b.drums === 'jazzfunk') {
          this._playJazzFunkDrums(localStep, isB, time, graph, useSynth);
        } else if (b.drums === 'steam') {
          this._playSteamPercussion(localStep, time, graph, useSynth);
        } else if (b.drums === 'ballad') {
          this._playBalladDrums(localStep, isB, time, graph, useSynth);
        } else if (b.drums === 'rail') {
          this._playRailDrums(localStep, isB, time, graph, useSynth);
        }
      }
    }

    _playPartNote(graphOrPart, trackOrMidi, partKeyOrOpts, midiMaybe, optsMaybe) {
      if (typeof graphOrPart === 'string') {
        const partKey = graphOrPart;
        const midi = trackOrMidi;
        const opts = partKeyOrOpts;
        return this._playPartNote(this.graph, this.track, partKey, midi, {
          ...opts,
          useSynth: this.useSynth,
          leadPreset: this.getActiveLeadPreset(),
        });
      }

      const graph = graphOrPart;
      const track = trackOrMidi;
      const partKey = partKeyOrOpts;
      const midi = midiMaybe;
      const { velocity, time, duration, useSynth, leadPreset } = optsMaybe;

      if (useSynth) {
        const preset = partKey === 'lead'
          ? leadPreset
          : track.synthPresets[partKey];
        graph.synth.playNote(midi, preset, { velocity, time, duration });
      } else {
        this._playSimpleNote(graph, track, partKey, midi, { velocity, time, duration });
      }
    }

    _playSimpleNote(graph, track, partKey, midi, { velocity, time, duration }) {
      const ctx = graph.ctx;
      const cfg = track.simplePresets[partKey];
      const freq = UnisonFilterSynth.midiToFreq(midi);
      const t0 = Math.max(ctx.currentTime, time);

      const osc = ctx.createOscillator();
      const gainNode = ctx.createGain();
      osc.type = cfg.wave;
      osc.frequency.setValueAtTime(freq, t0);

      const peak = cfg.gain * velocity;
      const releaseStart = Math.max(t0 + cfg.attack + 0.01, t0 + duration);

      gainNode.gain.setValueAtTime(0.0001, t0);
      gainNode.gain.linearRampToValueAtTime(peak, t0 + cfg.attack);
      gainNode.gain.setTargetAtTime(peak * 0.72, t0 + cfg.attack, 0.08);
      gainNode.gain.setTargetAtTime(0.0001, releaseStart, cfg.release / 3.5);

      osc.connect(gainNode);
      gainNode.connect(graph.masterGain);

      osc.start(t0);
      osc.stop(releaseStart + cfg.release * 1.5 + 0.03);
      osc.onended = () => {
        try {
          osc.disconnect();
          gainNode.disconnect();
        } catch (_) {}
      };
    }

    _playProgDrums(localStep, isOverdrive, time, graph = this.graph, useSynth = this.useSynth) {
      const ctx = graph.ctx;
      const scale = useSynth ? 1.0 : 0.7;

      const kickSteps = isOverdrive ? [0, 2, 6, 8, 10, 14] : [0, 3, 6, 10, 14];
      if (kickSteps.includes(localStep)) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(160, time);
        osc.frequency.exponentialRampToValueAtTime(44, time + 0.075);
        gain.gain.setValueAtTime(0.34 * scale, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.11);
        osc.connect(gain);
        gain.connect(graph.masterGain);
        osc.start(time);
        osc.stop(time + 0.12);
        osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch (_) {} };
      }

      if (localStep === 4 || localStep === 12 || (isOverdrive && localStep === 15)) {
        const isFill = localStep === 15;
        const src = ctx.createBufferSource();
        src.buffer = graph.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(1600, time);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime((isFill ? 0.12 : 0.2) * scale, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + (isFill ? 0.06 : 0.1));
        src.connect(hp); hp.connect(gain); gain.connect(graph.masterGain);
        src.start(time); src.stop(time + 0.11);
        src.onended = () => { try { src.disconnect(); hp.disconnect(); gain.disconnect(); } catch (_) {} };

        const body = ctx.createOscillator();
        const bGain = ctx.createGain();
        body.type = 'triangle';
        body.frequency.setValueAtTime(240, time);
        body.frequency.exponentialRampToValueAtTime(125, time + 0.045);
        bGain.gain.setValueAtTime((isFill ? 0.1 : 0.16) * scale, time);
        bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.06);
        body.connect(bGain); bGain.connect(graph.masterGain);
        body.start(time); body.stop(time + 0.07);
        body.onended = () => { try { body.disconnect(); bGain.disconnect(); } catch (_) {} };
      }

      const isAccent = localStep % 4 === 0 || (isOverdrive && localStep === 14);
      const src = ctx.createBufferSource();
      src.buffer = graph.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(isAccent ? 7200 : 9200, time);
      const hGain = ctx.createGain();
      hGain.gain.setValueAtTime((isAccent ? 0.07 : 0.036) * scale, time);
      hGain.gain.exponentialRampToValueAtTime(0.001, time + (isAccent ? 0.08 : 0.028));
      src.connect(hp); hp.connect(hGain); hGain.connect(graph.masterGain);
      src.start(time); src.stop(time + 0.09);
      src.onended = () => { try { src.disconnect(); hp.disconnect(); hGain.disconnect(); } catch (_) {} };
    }

    _playResortDrums(localStep, isChorus, time, graph = this.graph, useSynth = this.useSynth) {
      const ctx = graph.ctx;
      const scale = useSynth ? 1.0 : 0.7;

      if (localStep === 0 || localStep === 6 || localStep === 10 || (isChorus && localStep === 14)) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(140, time);
        osc.frequency.exponentialRampToValueAtTime(42, time + 0.09);
        gain.gain.setValueAtTime(0.32 * scale, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.13);
        osc.connect(gain); gain.connect(graph.masterGain);
        osc.start(time); osc.stop(time + 0.14);
        osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch (_) {} };
      }

      const isMainSnare = localStep === 4 || localStep === 12;
      const isGhostSnare = localStep === 7 || localStep === 15;
      if (isMainSnare || isGhostSnare) {
        const src = ctx.createBufferSource();
        src.buffer = graph.noiseBuffer;
        const filter = ctx.createBiquadFilter();
        filter.type = 'highpass';
        filter.frequency.setValueAtTime(1400, time);
        const gain = ctx.createGain();
        const amp = (isMainSnare ? 0.17 : 0.055) * scale;
        const dur = isMainSnare ? 0.11 : 0.045;
        gain.gain.setValueAtTime(amp, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
        src.connect(filter); filter.connect(gain); gain.connect(graph.masterGain);
        src.start(time); src.stop(time + dur + 0.01);
        src.onended = () => { try { src.disconnect(); filter.disconnect(); gain.disconnect(); } catch (_) {} };

        if (isMainSnare) {
          const body = ctx.createOscillator();
          const bGain = ctx.createGain();
          body.type = 'triangle';
          body.frequency.setValueAtTime(210, time);
          body.frequency.exponentialRampToValueAtTime(115, time + 0.05);
          bGain.gain.setValueAtTime(0.14 * scale, time);
          bGain.gain.exponentialRampToValueAtTime(0.001, time + 0.07);
          body.connect(bGain); bGain.connect(graph.masterGain);
          body.start(time); body.stop(time + 0.08);
          body.onended = () => { try { body.disconnect(); bGain.disconnect(); } catch (_) {} };
        }
      }

      const isOpen = localStep === 14;
      const src = ctx.createBufferSource();
      src.buffer = graph.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(isOpen ? 6500 : 8200, time);
      const hGain = ctx.createGain();
      const hAmp = (isOpen ? 0.085 : (localStep % 2 === 0 ? 0.055 : 0.032)) * scale;
      const hDur = isOpen ? 0.16 : 0.035;
      hGain.gain.setValueAtTime(hAmp, time);
      hGain.gain.exponentialRampToValueAtTime(0.001, time + hDur);
      src.connect(hp); hp.connect(hGain); hGain.connect(graph.masterGain);
      src.start(time); src.stop(time + hDur + 0.01);
      src.onended = () => { try { src.disconnect(); hp.disconnect(); hGain.disconnect(); } catch (_) {} };
    }

    _playJazzFunkDrums(localStep, isBridge, time, graph = this.graph, useSynth = this.useSynth) {
      const ctx = graph.ctx;
      const scale = useSynth ? 1.0 : 0.7;

      if (localStep === 0 || localStep === 7 || localStep === 10 || (isBridge && localStep === 13)) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(125, time);
        osc.frequency.exponentialRampToValueAtTime(38, time + 0.11);
        gain.gain.setValueAtTime(0.32 * scale, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.15);
        osc.connect(gain); gain.connect(graph.masterGain);
        osc.start(time); osc.stop(time + 0.16);
        osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch (_) {} };
      }

      const isMain = localStep === 4 || localStep === 12;
      const isGhost = localStep === 9 || localStep === 15;
      if (isMain || isGhost) {
        const src = ctx.createBufferSource();
        src.buffer = graph.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(isMain ? 2400 : 3200, time);
        bp.Q.setValueAtTime(0.9, time);
        const gain = ctx.createGain();
        const amp = (isMain ? 0.16 : 0.05) * scale;
        const dur = isMain ? 0.12 : 0.04;
        gain.gain.setValueAtTime(amp, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
        src.connect(bp); bp.connect(gain); gain.connect(graph.masterGain);
        src.start(time); src.stop(time + dur + 0.01);
        src.onended = () => { try { src.disconnect(); bp.disconnect(); gain.disconnect(); } catch (_) {} };
      }

      const isOpen = localStep === 6 || localStep === 14;
      if (localStep % 2 === 0 || localStep === 3 || localStep === 11) {
        const src = ctx.createBufferSource();
        src.buffer = graph.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(isOpen ? 6200 : 8600, time);
        const hGain = ctx.createGain();
        const hAmp = (isOpen ? 0.075 : 0.042) * scale;
        const hDur = isOpen ? 0.14 : 0.032;
        hGain.gain.setValueAtTime(hAmp, time);
        hGain.gain.exponentialRampToValueAtTime(0.001, time + hDur);
        src.connect(hp); hp.connect(hGain); hGain.connect(graph.masterGain);
        src.start(time); src.stop(time + hDur + 0.01);
        src.onended = () => { try { src.disconnect(); hp.disconnect(); hGain.disconnect(); } catch (_) {} };
      }
    }

    _playSteamPercussion(localStep, time, graph = this.graph, useSynth = this.useSynth) {
      const ctx = graph.ctx;
      const levelScale = useSynth ? 1.0 : 0.72;

      if (localStep % 8 === 0) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(118, time);
        osc.frequency.exponentialRampToValueAtTime(38, time + 0.11);
        gain.gain.setValueAtTime(0.28 * levelScale, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
        osc.connect(gain); gain.connect(graph.masterGain);
        osc.start(time); osc.stop(time + 0.15);
        osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch (_) {} };
      }

      const steamPattern = [0.05, 0.025, 0.095, 0.035];
      const steamLevel = steamPattern[localStep % 4] * levelScale;
      const src = ctx.createBufferSource();
      src.buffer = graph.noiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(localStep % 4 === 2 ? 4200 : 6200, time);
      filter.Q.setValueAtTime(1.4, time);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(steamLevel, time);
      gain.gain.exponentialRampToValueAtTime(0.001, time + 0.055);

      src.connect(filter); filter.connect(gain); gain.connect(graph.masterGain);
      src.start(time); src.stop(time + 0.06);
      src.onended = () => { try { src.disconnect(); filter.disconnect(); gain.disconnect(); } catch (_) {} };

      if (localStep === 4 || localStep === 12) {
        [0, 0.055].forEach((offset, idx) => {
          const hitTime = time + offset;
          const rimOsc = ctx.createOscillator();
          const rimGain = ctx.createGain();
          rimOsc.type = 'triangle';
          rimOsc.frequency.setValueAtTime(idx === 0 ? 520 : 440, hitTime);
          rimOsc.frequency.exponentialRampToValueAtTime(130, hitTime + 0.04);
          rimGain.gain.setValueAtTime((idx === 0 ? 0.12 : 0.09) * levelScale, hitTime);
          rimGain.gain.exponentialRampToValueAtTime(0.001, hitTime + 0.045);
          rimOsc.connect(rimGain); rimGain.connect(graph.masterGain);
          rimOsc.start(hitTime); rimOsc.stop(hitTime + 0.05);
          rimOsc.onended = () => { try { rimOsc.disconnect(); rimGain.disconnect(); } catch (_) {} };
        });
      }
    }

    _playBalladDrums(localStep, isChorus, time, graph = this.graph, useSynth = this.useSynth) {
      const ctx = graph.ctx;
      const scale = useSynth ? 1.0 : 0.72;

      if (localStep === 0 || (isChorus && localStep === 10)) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(102, time);
        osc.frequency.exponentialRampToValueAtTime(36, time + 0.12);
        gain.gain.setValueAtTime(0.28 * scale, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
        osc.connect(gain); gain.connect(graph.masterGain);
        osc.start(time); osc.stop(time + 0.17);
        osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch (_) {} };
      }

      if (localStep === 4 || localStep === 12) {
        const src = ctx.createBufferSource();
        src.buffer = graph.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(isChorus ? 2200 : 1800, time);
        bp.Q.setValueAtTime(0.7, time);
        const gain = ctx.createGain();
        gain.gain.setValueAtTime((isChorus ? 0.11 : 0.075) * scale, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.14);
        src.connect(bp); bp.connect(gain); gain.connect(graph.masterGain);
        src.start(time); src.stop(time + 0.15);
        src.onended = () => { try { src.disconnect(); bp.disconnect(); gain.disconnect(); } catch (_) {} };
      }

      if (localStep % 2 === 0) {
        const isRide = localStep % 4 === 0;
        const src = ctx.createBufferSource();
        src.buffer = graph.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(isRide ? 5800 : 7600, time);
        const hGain = ctx.createGain();
        hGain.gain.setValueAtTime((isRide ? 0.045 : 0.024) * scale, time);
        hGain.gain.exponentialRampToValueAtTime(0.001, time + (isRide ? 0.14 : 0.05));
        src.connect(hp); hp.connect(hGain); hGain.connect(graph.masterGain);
        src.start(time); src.stop(time + 0.15);
        src.onended = () => { try { src.disconnect(); hp.disconnect(); hGain.disconnect(); } catch (_) {} };
      }
    }

    _playRailDrums(localStep, isChorus, time, graph = this.graph, useSynth = this.useSynth) {
      const ctx = graph.ctx;
      const scale = useSynth ? 1.0 : 0.72;

      if (localStep === 0 || localStep === 8 || (isChorus && localStep === 6)) {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(112, time);
        osc.frequency.exponentialRampToValueAtTime(39, time + 0.10);
        gain.gain.setValueAtTime(0.27 * scale, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + 0.13);
        osc.connect(gain); gain.connect(graph.masterGain);
        osc.start(time); osc.stop(time + 0.14);
        osc.onended = () => { try { osc.disconnect(); gain.disconnect(); } catch (_) {} };
      }

      // Railcar double joint click ("ガタン・ゴトン") on 2 & 4
      if (localStep === 4 || localStep === 12) {
        [0, 0.062].forEach((offset, idx) => {
          const hitTime = time + offset;
          const joint = ctx.createOscillator();
          const jGain = ctx.createGain();
          joint.type = 'triangle';
          joint.frequency.setValueAtTime(idx === 0 ? 410 : 330, hitTime);
          joint.frequency.exponentialRampToValueAtTime(110, hitTime + 0.045);
          jGain.gain.setValueAtTime((idx === 0 ? 0.11 : 0.085) * scale, hitTime);
          jGain.gain.exponentialRampToValueAtTime(0.001, hitTime + 0.05);
          joint.connect(jGain); jGain.connect(graph.masterGain);
          joint.start(hitTime); joint.stop(hitTime + 0.055);
          joint.onended = () => { try { joint.disconnect(); jGain.disconnect(); } catch (_) {} };
        });
      }

      if (localStep % 2 === 0 || localStep === 15) {
        const isAccent = localStep % 4 === 2;
        const src = ctx.createBufferSource();
        src.buffer = graph.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(isAccent ? 6600 : 8400, time);
        const hGain = ctx.createGain();
        hGain.gain.setValueAtTime((isAccent ? 0.05 : 0.028) * scale, time);
        hGain.gain.exponentialRampToValueAtTime(0.001, time + (isAccent ? 0.075 : 0.035));
        src.connect(hp); hp.connect(hGain); hGain.connect(graph.masterGain);
        src.start(time); src.stop(time + 0.085);
        src.onended = () => { try { src.disconnect(); hp.disconnect(); hGain.disconnect(); } catch (_) {} };
      }
    }
  }

  global.GameBgmEngine = {
    UnisonFilterSynth,
    GameBgmPlayer,
  };
})(window);
