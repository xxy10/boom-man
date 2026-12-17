// Fully procedural WebAudio sound design — no audio files.
import { RNG } from './rng.js';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.sfxBus = null;
    this.musicBus = null;
    this.reverb = null;
    this.muted = false;
    this.musicOn = false;
    this._musicTimer = null;
    this._nextStep = 0;
    this._step = 0;
    this._rng = new RNG(Math.floor(Math.random() * 1e9));
    this._noiseBuf = null;
    this._lastBeep = 0;
  }

  ensure() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(ctx.destination);

    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 24;
    comp.ratio.value = 6;
    comp.attack.value = 0.003;
    comp.release.value = 0.22;
    comp.connect(this.master);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.9;
    this.sfxBus.connect(comp);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.5;
    this.musicBus.connect(comp);

    // cheap procedural reverb (noise impulse, exponential decay)
    const len = Math.floor(ctx.sampleRate * 1.35);
    const ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const data = ir.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 3.2) * (i < 200 ? i / 200 : 1);
      }
    }
    const conv = ctx.createConvolver();
    conv.buffer = ir;
    this.reverb = ctx.createGain();
    this.reverb.gain.value = 0.16;
    this.reverb.connect(conv);
    conv.connect(comp);

    // shared noise buffer
    const nlen = Math.floor(ctx.sampleRate * 1.2);
    const nb = ctx.createBuffer(1, nlen, ctx.sampleRate);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nlen; i++) nd[i] = Math.random() * 2 - 1;
    this._noiseBuf = nb;
  }

  setMuted(m) {
    this.muted = m;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(m ? 0 : 0.85, t, 0.05);
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  _tone(o) {
    if (!this.ctx) return;
    const ctx = this.ctx, t0 = ctx.currentTime + (o.delay || 0);
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = o.type || 'sine';
    osc.frequency.setValueAtTime(o.freq, t0);
    if (o.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.freqEnd), t0 + o.dur);
    const peak = o.gain ?? 0.1;
    const atk = o.attack ?? 0.004;
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + atk);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    osc.connect(g);
    let out = g;
    if (o.filter) {
      const f = ctx.createBiquadFilter();
      f.type = o.filter;
      f.frequency.setValueAtTime(o.filterFreq || 1200, t0);
      if (o.filterEnd) f.frequency.exponentialRampToValueAtTime(o.filterEnd, t0 + o.dur);
      f.Q.value = o.q ?? 1;
      g.connect(f);
      out = f;
    }
    if (o.pan !== undefined && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      out.connect(p);
      out = p;
    }
    out.connect(this.sfxBus);
    if (o.reverb) {
      const send = ctx.createGain();
      send.gain.value = o.reverb;
      out.connect(send);
      send.connect(this.reverb);
    }
    osc.start(t0);
    osc.stop(t0 + o.dur + 0.05);
  }

  _noise(o) {
    if (!this.ctx || !this._noiseBuf) return;
    const ctx = this.ctx, t0 = ctx.currentTime + (o.delay || 0);
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuf;
    src.loop = true;
    src.playbackRate.value = o.rate || 1;
    const f = ctx.createBiquadFilter();
    f.type = o.filter || 'lowpass';
    f.frequency.setValueAtTime(o.freq || 1400, t0);
    if (o.freqEnd) f.frequency.exponentialRampToValueAtTime(Math.max(20, o.freqEnd), t0 + o.dur);
    f.Q.value = o.q ?? 0.8;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(o.gain ?? 0.2, t0 + (o.attack ?? 0.005));
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + o.dur);
    src.connect(f);
    f.connect(g);
    let out = g;
    if (o.pan !== undefined && ctx.createStereoPanner) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      out.connect(p);
      out = p;
    }
    out.connect(this.sfxBus);
    if (o.reverb) {
      const send = ctx.createGain();
      send.gain.value = o.reverb;
      out.connect(send);
      send.connect(this.reverb);
    }
    src.start(t0);
    src.stop(t0 + o.dur + 0.05);
  }

  play(name, opts = {}) {
    if (!this.ctx || this.muted) return;
    const pan = opts.pan ?? 0;
    switch (name) {
      case 'place':
        this._tone({ freq: 150, freqEnd: 52, type: 'sine', dur: 0.22, gain: 0.28, pan });
        this._noise({ dur: 0.1, freq: 900, freqEnd: 200, gain: 0.1, pan });
        break;
      case 'beep':
        this._tone({ freq: opts.pitch || 700, type: 'square', dur: 0.05, gain: 0.035, pan });
        break;
      case 'explosion': {
        const p = (this._rng.float(-0.25, 0.25)) + pan;
        this._noise({ dur: opts.big ? 1.1 : 0.62, freq: 2400, freqEnd: 90, gain: opts.big ? 0.55 : 0.36, q: 0.7, reverb: 0.5, pan: p, rate: this._rng.float(0.8, 1.15) });
        this._tone({ freq: 110, freqEnd: 28, type: 'sine', dur: opts.big ? 0.75 : 0.42, gain: opts.big ? 0.4 : 0.24, pan: p });
        this._tone({ freq: 68, freqEnd: 34, type: 'triangle', dur: 0.3, gain: 0.18, pan: p, delay: 0.02 });
        break;
      }
      case 'blockBreak':
        this._noise({ dur: 0.34, freq: 1500, freqEnd: 180, gain: 0.22, q: 1.2, pan, reverb: 0.12 });
        this._tone({ freq: 190, freqEnd: 60, type: 'triangle', dur: 0.2, gain: 0.1, pan });
        break;
      case 'pickup':
        this._tone({ freq: 880, type: 'triangle', dur: 0.09, gain: 0.09, pan });
        this._tone({ freq: 1320, type: 'triangle', dur: 0.13, gain: 0.085, pan, delay: 0.055 });
        break;
      case 'coin':
        this._tone({ freq: 1180, type: 'square', dur: 0.05, gain: 0.035, pan });
        this._tone({ freq: 1760, type: 'square', dur: 0.1, gain: 0.03, pan, delay: 0.045 });
        break;
      case 'heal':
        [523, 659, 784].forEach((f, i) => this._tone({ freq: f, type: 'sine', dur: 0.35, gain: 0.07, delay: i * 0.06, pan }));
        break;
      case 'hurt':
        this._tone({ freq: 240, freqEnd: 70, type: 'sawtooth', dur: 0.3, gain: 0.16, filter: 'lowpass', filterFreq: 1400, filterEnd: 300, pan });
        this._noise({ dur: 0.18, freq: 1000, freqEnd: 200, gain: 0.14, pan });
        break;
      case 'enemyDie':
        this._tone({ freq: 420, freqEnd: 90, type: 'square', dur: 0.22, gain: 0.05, pan, filter: 'lowpass', filterFreq: 1800 });
        this._noise({ dur: 0.22, freq: 1200, freqEnd: 150, gain: 0.12, pan });
        break;
      case 'shoot':
        this._tone({ freq: 900, freqEnd: 320, type: 'square', dur: 0.14, gain: 0.05, pan, filter: 'lowpass', filterFreq: 2400 });
        break;
      case 'portal':
        [392, 523, 659, 784, 1046].forEach((f, i) => this._tone({ freq: f, type: 'sine', dur: 0.7, gain: 0.05, delay: i * 0.09, reverb: 0.6, pan }));
        break;
      case 'levelClear':
        [523, 659, 784, 1046, 1318].forEach((f, i) => this._tone({ freq: f, type: 'triangle', dur: 0.55, gain: 0.075, delay: i * 0.1, reverb: 0.5 }));
        break;
      case 'select':
        this._tone({ freq: 660, type: 'triangle', dur: 0.1, gain: 0.06, pan });
        this._tone({ freq: 990, type: 'sine', dur: 0.16, gain: 0.05, delay: 0.05, pan });
        break;
      case 'upgrade':
        [659, 880, 1174].forEach((f, i) => this._tone({ freq: f, type: 'triangle', dur: 0.4, gain: 0.07, delay: i * 0.07, reverb: 0.4 }));
        break;
      case 'boss':
        this._tone({ freq: 58, freqEnd: 42, type: 'sawtooth', dur: 1.4, gain: 0.22, filter: 'lowpass', filterFreq: 180, q: 4, reverb: 0.4 });
        this._noise({ dur: 1.2, freq: 300, freqEnd: 60, gain: 0.14, q: 2, reverb: 0.4 });
        break;
      case 'bossShoot':
        this._tone({ freq: 300, freqEnd: 90, type: 'sawtooth', dur: 0.25, gain: 0.09, filter: 'lowpass', filterFreq: 900, pan });
        break;
      case 'charge':
        this._noise({ dur: 0.5, freq: 300, freqEnd: 1500, gain: 0.08, filter: 'bandpass', q: 1.4, pan });
        break;
      case 'dash':
        this._noise({ dur: 0.25, freq: 1800, freqEnd: 300, gain: 0.14, filter: 'bandpass', q: 2, pan });
        break;
      case 'kick':
        this._tone({ freq: 130, freqEnd: 260, type: 'triangle', dur: 0.1, gain: 0.07, pan });
        break;
      case 'gameover':
        [392, 330, 262, 196].forEach((f, i) => this._tone({ freq: f, type: 'sine', dur: 1.1, gain: 0.1, delay: i * 0.22, reverb: 0.5 }));
        break;
      case 'hurtBlocked':
        this._tone({ freq: 900, freqEnd: 1400, type: 'sine', dur: 0.16, gain: 0.07 });
        this._noise({ dur: 0.12, freq: 4000, gain: 0.04, filter: 'highpass' });
        break;
      default:
        break;
    }
  }

  // ── generative ambience ──────────────────────────────────────────────────
  startMusic() {
    if (!this.ctx || this.musicOn) return;
    this.musicOn = true;
    this._step = 0;
    this._nextStep = this.ctx.currentTime + 0.1;
    this._musicTimer = setInterval(() => this._scheduleMusic(), 120);
    this._startDrone();
  }

  _startDrone() {
    if (!this.ctx || this._drone) return;
    const ctx = this.ctx;
    const g = ctx.createGain();
    g.gain.value = 0;
    g.gain.setTargetAtTime(0.05, ctx.currentTime, 2.0);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 210;
    f.Q.value = 2.5;
    const o1 = ctx.createOscillator();
    const o2 = ctx.createOscillator();
    o1.type = 'sawtooth'; o1.frequency.value = 55;
    o2.type = 'sine'; o2.frequency.value = 82.4;
    const g2 = ctx.createGain(); g2.gain.value = 0.4;
    o1.connect(f); o2.connect(g2); g2.connect(f);
    f.connect(g); g.connect(this.musicBus);
    o1.start(); o2.start();
    this._drone = { o1, o2, g, f };
  }

  _scheduleMusic() {
    if (!this.ctx || !this.musicOn) return;
    const ctx = this.ctx;
    const stepDur = 0.62;
    while (this._nextStep < ctx.currentTime + 0.35) {
      this._musicStep(this._step, this._nextStep);
      this._step = (this._step + 1) % 32;
      this._nextStep += stepDur;
    }
  }

  _musicStep(step, t) {
    const ctx = this.ctx;
    const scale = [55, 65.4, 73.4, 82.4, 98, 110, 130.8];
    // sparse pluck
    if (step % 2 === 0 && Math.random() < 0.42) {
      const f = scale[Math.floor(Math.random() * scale.length)] * (Math.random() < 0.35 ? 2 : 1);
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const filt = ctx.createBiquadFilter();
      filt.type = 'lowpass'; filt.frequency.value = 900;
      o.type = 'triangle';
      o.frequency.value = f * 2;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.035, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.9);
      o.connect(filt); filt.connect(g); g.connect(this.musicBus);
      // echo
      const d = ctx.createDelay(); d.delayTime.value = 0.62;
      const dg = ctx.createGain(); dg.gain.value = 0.28;
      g.connect(d); d.connect(dg); dg.connect(this.musicBus);
      o.start(t); o.stop(t + 1.0);
    }
    // slow pad every 8 steps
    if (step % 8 === 0) {
      const roots = [55, 49, 58.3, 65.4];
      const root = roots[(step / 8) % roots.length];
      [1, 1.5, 2.25].forEach((mult, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        const f = ctx.createBiquadFilter();
        f.type = 'lowpass';
        f.frequency.value = 380 + i * 140;
        o.type = i === 0 ? 'sine' : 'triangle';
        o.frequency.value = root * mult * 2;
        o.detune.value = (Math.random() - 0.5) * 8;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.018, t + 1.6);
        g.gain.linearRampToValueAtTime(0.0001, t + 4.6);
        o.connect(f); f.connect(g); g.connect(this.reverb);
        g.connect(this.musicBus);
        o.start(t); o.stop(t + 4.8);
      });
    }
  }

  stopMusic() {
    this.musicOn = false;
    if (this._musicTimer) clearInterval(this._musicTimer);
    this._musicTimer = null;
    if (this._drone) {
      try {
        const t = this.ctx.currentTime;
        this._drone.g.gain.setTargetAtTime(0, t, 0.4);
        this._drone.o1.stop(t + 1.5);
        this._drone.o2.stop(t + 1.5);
      } catch (e) { /* noop */ }
      this._drone = null;
    }
  }
}
