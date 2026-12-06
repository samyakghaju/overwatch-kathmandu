/**
 * Menu music — a small Nepali folk loop synthesized live with Web Audio
 * (no audio files, like everything else in the game).
 *
 *   tanpura-style drone   D and A, slow-beating saws through a low-pass
 *   madal                 two-headed hand drum: a pitched bass head with a
 *                         falling pitch and a bright treble slap, playing an
 *                         eight-beat kaharwa-style pattern
 *   sarangi-style lead    bowed string: a saw through two formant band-passes,
 *                         slow bow attack, vibrato and slides between notes,
 *                         on an original pentatonic melody in D
 *
 * Starts on the first click in the menu (browsers need a gesture) and fades
 * out when the match loads.
 */

const BPM = 86;
const BEAT = 60 / BPM;
// D major pentatonic, semitones above D4
const D4 = 293.66;
const st = (n) => D4 * Math.pow(2, n / 12);
// melody: [semitones, beats]; null = rest. Four 8-beat phrases.
const MELODY = [
  [7, 1], [9, 1], [12, 2], [9, 1], [7, 1], [4, 2],
  [2, 1], [4, 1], [7, 1.5], [4, 0.5], [2, 2], [null, 2],
  [9, 1], [12, 1], [14, 2], [12, 1], [9, 1], [7, 2],
  [4, 1], [2, 1], [0, 1.5], [2, 0.5], [0, 2], [null, 2],
];
// madal: per eighth-note step, 'B' bass, 't' treble slap, 'b' soft bass, '.' rest
const MADAL = 'B.t.tb.tB.t.ttb.';

export class MenuMusic {
  constructor() {
    this.ctx = null;
    this.vol = 0.5;
  }

  start(volume = 0.5) {
    if (this.ctx) return;
    const AC = globalThis.AudioContext ?? globalThis.webkitAudioContext;
    if (!AC) return;
    const ctx = (this.ctx = new AC());
    this.vol = volume;
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.gain.setTargetAtTime(this.vol * 0.55, ctx.currentTime, 0.8);
    // a soft hall
    const rev = ctx.createConvolver();
    rev.buffer = this._impulse(2.6);
    const wet = ctx.createGain();
    wet.gain.value = 0.32;
    rev.connect(wet).connect(this.out);
    this.bus = ctx.createGain();
    this.bus.connect(this.out);
    this.bus.connect(rev);
    this.out.connect(ctx.destination);
    this._drone();
    this.t0 = ctx.currentTime + 0.15;
    this.nextStep = 0;
    this.nextNote = 0;
    this.noteTime = this.t0 + BEAT * 8; // drums lead in for a bar
    this._timer = setInterval(() => this._schedule(), 60);
  }

  setVolume(v) {
    this.vol = v;
    if (this.ctx) this.out.gain.setTargetAtTime(v * 0.55, this.ctx.currentTime, 0.2);
  }

  fadeOut(sec = 2) {
    if (this.ctx) this.out.gain.setTargetAtTime(0, this.ctx.currentTime, sec / 3);
  }

  stop() {
    clearInterval(this._timer);
    const c = this.ctx;
    this.ctx = null;
    if (c) setTimeout(() => c.close().catch(() => {}), 200);
  }

  /* ------------------------------------------------------------------ */
  _impulse(sec) {
    const c = this.ctx;
    const n = Math.floor(c.sampleRate * sec);
    const b = c.createBuffer(2, n, c.sampleRate);
    for (let ch = 0; ch < 2; ch++) {
      const d = b.getChannelData(ch);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, 3.2);
    }
    return b;
  }

  _drone() {
    const c = this.ctx;
    const lp = c.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    const g = c.createGain();
    g.gain.value = 0.05;
    lp.connect(g).connect(this.bus);
    for (const [f, det] of [[D4 / 2, -4], [D4 / 2, 5], [st(7) / 2, 0], [D4 / 4, 2]]) {
      const o = c.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = det;
      o.connect(lp);
      o.start();
    }
    // slow swell, like a tanpura's plucked cycle
    const lfo = c.createOscillator();
    const lg = c.createGain();
    lfo.frequency.value = 0.18;
    lg.gain.value = 0.018;
    lfo.connect(lg).connect(g.gain);
    lfo.start();
  }

  _schedule() {
    const c = this.ctx;
    if (!c) return;
    const ahead = c.currentTime + 0.25;
    // drums, eighth notes
    while (this.t0 + this.nextStep * (BEAT / 2) < ahead) {
      const t = this.t0 + this.nextStep * (BEAT / 2);
      const k = MADAL[this.nextStep % MADAL.length];
      if (k === 'B') this._bass(t, 1);
      else if (k === 'b') this._bass(t, 0.55);
      else if (k === 't') this._slap(t, this.nextStep % 4 === 2 ? 1 : 0.7);
      this.nextStep++;
    }
    // melody
    while (this.noteTime < ahead) {
      const [n, beats] = MELODY[this.nextNote % MELODY.length];
      const dur = beats * BEAT;
      if (n !== null) this._bow(this.noteTime, dur, st(n));
      this.noteTime += dur;
      this.nextNote++;
    }
  }

  _bass(t, v) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(118, t);
    o.frequency.exponentialRampToValueAtTime(68, t + 0.22);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.55 * v, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + 0.45);
  }

  _slap(t, v) {
    const c = this.ctx;
    // pitched skin ring
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = 'triangle';
    o.frequency.setValueAtTime(420, t);
    o.frequency.exponentialRampToValueAtTime(300, t + 0.08);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22 * v, t + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g).connect(this.bus);
    o.start(t);
    o.stop(t + 0.18);
    // palm noise
    const n = c.createBufferSource();
    const len = Math.floor(c.sampleRate * 0.05);
    const b = c.createBuffer(1, len, c.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    n.buffer = b;
    const bp = c.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2400;
    bp.Q.value = 1.2;
    const ng = c.createGain();
    ng.gain.value = 0.16 * v;
    n.connect(bp).connect(ng).connect(this.bus);
    n.start(t);
  }

  _bow(t, dur, f) {
    const c = this.ctx;
    const o = c.createOscillator();
    o.type = 'sawtooth';
    // slide up into the note, the way a sarangi player approaches it
    o.frequency.setValueAtTime(f * 0.97, t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.09);
    const vib = c.createOscillator();
    const vg = c.createGain();
    vib.frequency.value = 5.4;
    vg.gain.setValueAtTime(0, t);
    vg.gain.linearRampToValueAtTime(f * 0.012, t + Math.min(0.5, dur * 0.6));
    vib.connect(vg).connect(o.frequency);
    // two formants give the nasal, woody voice
    const f1 = c.createBiquadFilter();
    f1.type = 'bandpass';
    f1.frequency.value = 780;
    f1.Q.value = 2.2;
    const f2 = c.createBiquadFilter();
    f2.type = 'bandpass';
    f2.frequency.value = 1900;
    f2.Q.value = 3;
    const g = c.createGain();
    const peak = 0.34;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(peak, t + Math.min(0.16, dur * 0.3));
    g.gain.setValueAtTime(peak * 0.85, t + dur * 0.8);
    g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.12);
    o.connect(f1).connect(g);
    o.connect(f2).connect(g);
    g.connect(this.bus);
    o.start(t);
    vib.start(t);
    o.stop(t + dur + 0.15);
    vib.stop(t + dur + 0.15);
  }
}
