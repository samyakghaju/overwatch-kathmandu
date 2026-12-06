/**
 * NEPAL soundscape — the life of the valley under the gunfire, synthesized in
 * Web Audio and fed into the game's own mixer (so master volume applies).
 *
 *   temple bells   inharmonic bell partials (1 : 2.76 : 5.4 : 8.93 : 13.3)
 *                  with a long exponential tail, low-passed by distance
 *   gong           Boudha only — a deep, slowly beating strike
 *   chanting       a bed of low voices: saws through moving vowel formants
 *                  ("om" -> "ma" -> "ni"), swelling and fading
 *   pigeons        cooing (a wobbling sine with a throat flutter) and the
 *                  clatter of a flock taking off
 *   street dogs    distant barks
 *   vendors        Kathmandu only — a sung two-note street call
 *   prayer wheels  Boudha only — small tinkling bells as the wheels turn
 *
 * Everything is placed at a random azimuth with a stereo panner and a
 * distance low-pass, so the city sounds like it surrounds the street.
 */

export class SoundscapeSystem {
  static id = 'soundscape';
  static deps = ['audio'];

  init(ctx) {
    this.ctx = ctx;
    this.map = ctx.config.map ?? 'kathmandu';
    this.vol = 0.5;
    this.timers = { bell: 3, coo: 5, dog: 14, vendor: 9, flock: 25, gong: 20, wheel: 2 };
    this.ready = false;
    ctx.events.on('audio:started', () => this._build());
  }

  setVolume(v) {
    this.vol = v;
    if (this.out) this.out.gain.setTargetAtTime(v * 0.9, this.ac.currentTime, 0.3);
  }

  _build() {
    if (this.ready) return;
    const audio = this.ctx.peek('audio');
    const ac = audio?.actx;
    const dest = audio?.mixer?.masterSum;
    if (!ac || !dest) return;
    this.ac = ac;
    this.out = ac.createGain();
    this.out.gain.value = this.vol * 0.9;
    this.out.connect(dest);
    this.ready = true;
    this._chant();
  }

  /** A voice routed through a random direction and distance. */
  _place(dist = 0.5) {
    const ac = this.ac;
    const pan = ac.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    const lp = ac.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 9000 * (1 - dist) + 900;
    const g = ac.createGain();
    g.gain.value = 1 - dist * 0.75;
    lp.connect(g).connect(pan).connect(this.out);
    return lp;
  }

  update(dt) {
    if (!this.ready || this.ac.state !== 'running') return;
    const T = this.timers;
    const boudha = this.map === 'boudha';
    const tick = (k, lo, hi, fn) => {
      T[k] -= dt;
      if (T[k] <= 0) {
        T[k] = lo + Math.random() * (hi - lo);
        fn();
      }
    };
    tick('bell', boudha ? 4 : 7, boudha ? 11 : 18, () => this._bell());
    tick('coo', 4, 10, () => this._coo());
    tick('dog', 18, 40, () => this._dog());
    tick('flock', 30, 70, () => this._flock());
    if (boudha) {
      tick('gong', 25, 50, () => this._gong());
      tick('wheel', 1.2, 4, () => this._wheelBells());
    } else {
      tick('vendor', 14, 32, () => this._vendor());
    }
  }

  /* ------------------------------------------------------------- voices -- */
  _bell(f0 = 560 + Math.random() * 380, dist = 0.3 + Math.random() * 0.5, len = 3.5) {
    const ac = this.ac;
    const t = ac.currentTime + 0.02;
    const dst = this._place(dist);
    const strikes = Math.random() < 0.4 ? 3 : 1;
    for (let s = 0; s < strikes; s++) {
      const ts = t + s * 0.55;
      [1, 2.76, 5.4, 8.93, 13.3].forEach((r, i) => {
        const o = ac.createOscillator();
        const g = ac.createGain();
        o.frequency.value = f0 * r * (1 + (Math.random() - 0.5) * 0.004);
        const a = 0.09 / (i + 1);
        g.gain.setValueAtTime(0.0001, ts);
        g.gain.exponentialRampToValueAtTime(a, ts + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0001, ts + len / (1 + i * 0.6));
        o.connect(g).connect(dst);
        o.start(ts);
        o.stop(ts + len);
      });
    }
  }

  _wheelBells() {
    this._bell(1500 + Math.random() * 900, 0.35 + Math.random() * 0.4, 1.2);
  }

  _gong() {
    const ac = this.ac;
    const t = ac.currentTime + 0.02;
    const dst = this._place(0.45);
    [1, 1.47, 2.09, 2.56, 3.2].forEach((r, i) => {
      const o = ac.createOscillator();
      const g = ac.createGain();
      o.frequency.value = 86 * r;
      o.detune.setValueAtTime(-20, t);
      o.detune.linearRampToValueAtTime(10, t + 4);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16 / (i + 1), t + 0.05);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 7);
      o.connect(g).connect(dst);
      o.start(t);
      o.stop(t + 7.2);
    });
  }

  _chant() {
    // a continuous low choir: four detuned voices, vowel formants drifting
    const ac = this.ac;
    const dst = this._place(this.map === 'boudha' ? 0.35 : 0.65);
    const bed = ac.createGain();
    bed.gain.value = this.map === 'boudha' ? 0.07 : 0.035;
    const f1 = ac.createBiquadFilter();
    f1.type = 'bandpass';
    f1.Q.value = 5;
    const f2 = ac.createBiquadFilter();
    f2.type = 'bandpass';
    f2.Q.value = 6;
    for (const [hz, det] of [[98, -6], [98, 7], [147, 3], [73.4, 0]]) {
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = hz;
      o.detune.value = det;
      o.connect(f1);
      o.connect(f2);
      o.start();
    }
    f1.connect(bed);
    f2.connect(bed);
    bed.connect(dst);
    // vowels o (450/800) -> m (250/700 closed) -> a (700/1150) -> i (300/2200), ~5 s phrase
    const vowels = [[450, 800], [260, 650], [700, 1150], [320, 2100], [450, 800]];
    const cycle = () => {
      if (!this.ready) return;
      const t = ac.currentTime;
      vowels.forEach(([a, b], i) => {
        f1.frequency.linearRampToValueAtTime(a, t + i * 1.2 + 0.6);
        f2.frequency.linearRampToValueAtTime(b, t + i * 1.2 + 0.6);
      });
      // phrase swell
      bed.gain.setTargetAtTime((this.map === 'boudha' ? 0.08 : 0.04) * (0.6 + Math.random() * 0.5), t, 1.2);
      setTimeout(cycle, 6000);
    };
    cycle();
  }

  _coo() {
    const ac = this.ac;
    const dst = this._place(0.2 + Math.random() * 0.5);
    let t = ac.currentTime + 0.02;
    const notes = Math.random() < 0.5 ? [0.32, 0.22, 0.5] : [0.28, 0.6];
    for (const d of notes) {
      const o = ac.createOscillator();
      const g = ac.createGain();
      const flutter = ac.createOscillator();
      const fg = ac.createGain();
      o.frequency.setValueAtTime(360, t);
      o.frequency.linearRampToValueAtTime(420, t + d * 0.4);
      o.frequency.linearRampToValueAtTime(330, t + d);
      flutter.frequency.value = 28;
      fg.gain.value = 0.5;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.05, t + 0.05);
      g.gain.linearRampToValueAtTime(0.0001, t + d);
      const am = ac.createGain();
      am.gain.value = 0.5;
      flutter.connect(fg).connect(am.gain);
      o.connect(am).connect(g).connect(dst);
      o.start(t);
      flutter.start(t);
      o.stop(t + d + 0.05);
      flutter.stop(t + d + 0.05);
      t += d + 0.08;
    }
  }

  _noise(len) {
    const ac = this.ac;
    const n = Math.floor(ac.sampleRate * len);
    const b = ac.createBuffer(1, n, ac.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    const s = ac.createBufferSource();
    s.buffer = b;
    return s;
  }

  _flock() {
    // a flock lifting off: a few hundred ms of fast wing claps
    const ac = this.ac;
    const dst = this._place(0.25 + Math.random() * 0.35);
    const t0 = ac.currentTime + 0.02;
    for (let i = 0; i < 26; i++) {
      const t = t0 + i * 0.045 + Math.random() * 0.03;
      const s = this._noise(0.05);
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900 + Math.random() * 900;
      bp.Q.value = 0.8;
      const g = ac.createGain();
      const a = 0.12 * (1 - i / 30);
      g.gain.setValueAtTime(a, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      s.connect(bp).connect(g).connect(dst);
      s.start(t);
    }
  }

  _dog() {
    const ac = this.ac;
    const dst = this._place(0.6 + Math.random() * 0.3);
    let t = ac.currentTime + 0.02;
    const barks = 1 + Math.floor(Math.random() * 3);
    for (let i = 0; i < barks; i++) {
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(380, t);
      o.frequency.exponentialRampToValueAtTime(240, t + 0.14);
      const bp = ac.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900;
      bp.Q.value = 1.4;
      const g = ac.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.16, t + 0.012);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      o.connect(bp).connect(g).connect(dst);
      o.start(t);
      o.stop(t + 0.2);
      t += 0.28 + Math.random() * 0.12;
    }
  }

  _vendor() {
    // a sung two-note street call, far down the lane
    const ac = this.ac;
    const dst = this._place(0.55 + Math.random() * 0.25);
    const base = 190 + Math.random() * 50;
    let t = ac.currentTime + 0.02;
    const notes = [[1.0, 0.45, [700, 1150]], [1.335, 0.9, [600, 1000]], [1.12, 0.6, [450, 800]]];
    for (const [r, d, [a, b]] of notes) {
      const o = ac.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(base * r * 0.96, t);
      o.frequency.linearRampToValueAtTime(base * r, t + 0.08);
      const vib = ac.createOscillator();
      const vg = ac.createGain();
      vib.frequency.value = 5.5;
      vg.gain.value = base * 0.012;
      vib.connect(vg).connect(o.frequency);
      const g = ac.createGain();
      for (const [f, q] of [[a, 6], [b, 8]]) {
        const bp = ac.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f;
        bp.Q.value = q;
        o.connect(bp).connect(g);
      }
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.11, t + 0.07);
      g.gain.setValueAtTime(0.1, t + d * 0.8);
      g.gain.linearRampToValueAtTime(0.0001, t + d);
      g.connect(dst);
      o.start(t);
      vib.start(t);
      o.stop(t + d + 0.05);
      vib.stop(t + d + 0.05);
      t += d + 0.04;
    }
  }

  dispose() {
    this.ready = false;
    this.out?.disconnect();
  }
}
