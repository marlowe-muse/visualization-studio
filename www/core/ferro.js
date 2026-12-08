(function (root) {
  'use strict'
  // 2026-11-28 (v0.17.0, task-1306) Ferrofluid mode.  (a real ferrofluid in a backlit round
  // window, yanked by an electromagnet in time with music: Instagram Cy0IBnFNIN6, round-1 doc
  // AGENTS/dev/visualizer-lab/docs/2026-11-28 video-eyes-round-1.md).
  //
  // The point cloud stays a point cloud: a small CPU simulation of ~22 fluid "beads" (cohesion with links
  // that stretch into necks and break into drops, short-range repulsion, gravity, viscosity, a sticky round
  // wall, and a MAGNET with a position and a pulsed strength) is handed to the GPU every frame. Each particle
  // belongs to one bead (by its volume share): it sits on the bead's surface, on a neck to a linked bead, or,
  // while the magnet pulses, on a Rosensweig spike. The particles spring to those places, so they lag like a
  // viscous fluid, and every other effect (and the Effect spot) acts on top of them.
  // Off by default (ferro.on); nothing else changes while it is off. Pure logic, shared with the Node tests.
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./effects.js')) : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const BEADS = 24, WINDOW_R = 1.6

  // Shared range table: validated by presets, Settings sliders, MIDI-learnable, live-link globals.
  const P = {
    'ferro.magnetX': [-1, 1, .01, 'Ferro: magnet left ↔ right (inside the window)'],
    'ferro.magnetY': [-1, 1, .01, 'Ferro: magnet down ↔ up'],
    'ferro.pulse': [0, 1.5, .01, 'Ferro: pulse strength (how hard a pulse yanks the fluid)'],
    'ferro.spikiness': [0, 1.5, .01, 'Ferro: spikiness (Rosensweig spikes on a pulse)'],
    'ferro.viscosity': [0, 1, .01, 'Ferro: viscosity (thick, slow fluid)'],
    'ferro.cohesion': [0, 1, .01, 'Ferro: cohesion (holds together; low = breaks into drops)'],
    'ferro.gravity': [0, 1, .01, 'Ferro: gravity (how fast it sags and sinks)'],
    'ferro.hold': [.05, 2, .01, 'Ferro: pulse hold (seconds the magnet stays on)'],
    'ferro.stick': [0, 1, .01, 'Ferro: stickiness (hangs on the rim and drips)'],
    'ferro.buoyancy': [0, 1, .01, 'Ferro: buoyancy (small drops float up)'],
    'ferro.spikeAlign': [0, 1, .01, 'Ferro: spikes along the surface (0) ↔ along the field (1)'],
    'ferro.spikeNoise': [0, 1, .01, 'Ferro: spike length noise'],
    'ferro.every': [1, 16, 1, 'Ferro: beat trigger every N beats'],
    'ferro.accentAt': [0, 1, .01, 'Ferro: accent at this share of the cycle (0 = none)'],
    'ferro.accentAmt': [0, 1, .01, 'Ferro: accent strength'],
    'ferro.accentX': [-1, 1, .01, 'Ferro: accent magnet left ↔ right'],
    'ferro.accentY': [-1, 1, .01, 'Ferro: accent magnet down ↔ up'],
    'ferro.spikeDecay': [.05, 1, .01, 'Ferro: spike decay (seconds)'],
    'ferro.ink': [.2, 3, .01, 'Ferro: ink (how black the backlit fluid is)'],
    'ferro.amount': [.3, 1.6, .01, 'Ferro: amount of fluid']
  }
  Object.assign(C.params, P)
  const PARAM_KEYS = Object.keys(P).map(k => k.slice(6))
  const TRIGGERS = [{ id: 'beat', name: 'Beat: every N beats at the lab BPM' }, { id: 'audio', name: '🎤 Listen: bass hits (at most every N beats)' }, { id: 'hits', name: 'Hits only: kick pads / A (Pulse) / ⚡' }]
  const SOURCES = [{ id: 'touch', name: 'Touch / mouse: drag on the window' }, { id: 'hand', name: 'Camera hands: a hand moves it' }, { id: 'strip', name: 'Touch strip: round the rim' }]
  const TRIGGER_IDS = TRIGGERS.map(t => t.id), SOURCE_IDS = SOURCES.map(s => s.id)

  // Presets: each built ONLY from its own source (the compare doc keeps the source → setting tables).
  // look = the backlit colours (window, panel, fluid, glint), straight from that source's palette words.
  const PRESETS = {
    I: {
      name: 'Ferro I', from: 'round-1 Answer I · Claude Fable 5.2 (frames)', bpm: 80,
      settings: { magnetX: -.7, magnetY: .66, pulse: 1, spikiness: .85, viscosity: .62, cohesion: .58, gravity: .42, hold: .55, stick: .55, buoyancy: 0, spikeAlign: 0, spikeNoise: .45, spikeDecay: .35, every: 4, accentAt: .75, accentAmt: .4, accentX: 0, accentY: .85, ink: 1.25, amount: 1 },
      look: { win: [.81, .9, .96], panel: [.66, .47, .36], fluid: [.04, .05, .08], glint: [.85, .92, 1] }
    },
    F: {
      name: 'Ferro F', from: 'round-1 Answer F · Gemini 4 Argon (native video)', bpm: 80,
      settings: { magnetX: -.68, magnetY: .7, pulse: 1.15, spikiness: 1, viscosity: .4, cohesion: .38, gravity: .5, hold: .4, stick: .45, buoyancy: .45, spikeAlign: .3, spikeNoise: 1, spikeDecay: .35, every: 4, accentAt: .667, accentAmt: .55, accentX: 0, accentY: 0, ink: 1.25, amount: 1 },
      look: { win: [.78, .93, .96], panel: [.95, .95, .93], fluid: [0, 0, 0], glint: [1, 1, 1] }
    },
    P1: {
      name: 'Ferro P1', from: 'round-2 plan 1 · Claude Fable 5.2 (frames)', bpm: 80,
      settings: { magnetX: -.72, magnetY: .62, pulse: 1.25, spikiness: .45, viscosity: .7, cohesion: .6, gravity: .22, hold: .62, stick: .6, buoyancy: .15, spikeAlign: .15, spikeNoise: .1, spikeDecay: .15, every: 4, accentAt: .75, accentAmt: .45, accentX: 0, accentY: -.5, ink: 1.25, amount: 1 },
      look: { win: [.81, .9, .96], panel: [.66, .47, .36], fluid: [.04, .05, .08], glint: [.85, .92, 1] }
    },
    P2: {
      name: 'Ferro P2', from: 'round-2 plan 2 · Claude Fable 5.2 (text only, from I + F)', bpm: 80,
      settings: { magnetX: -.7, magnetY: .66, pulse: .6, spikiness: .6, viscosity: .5, cohesion: .45, gravity: .5, hold: .75, stick: .5, buoyancy: .2, spikeAlign: .5, spikeNoise: .3, spikeDecay: .3, every: 4, accentAt: .75, accentAmt: .35, accentX: 0, accentY: .6, ink: 1.25, amount: 1 },
      look: { win: [.81, .9, .96], panel: [.85, .82, .78], fluid: [.04, .05, .08], glint: [.85, .92, 1] }
    }
  }
  const PRESET_IDS = () => Object.keys(PRESETS)
  function ferroDefaults() {
    return Object.assign({ on: false, preset: 'I', backlit: true, trigger: 'beat', source: 'touch' }, JSON.parse(JSON.stringify(PRESETS.I.settings)))
  }
  function normalizeFerro(src) {
    const s = ferroDefaults()
    if (!src || typeof src !== 'object') return s
    for (const k of ['on', 'backlit']) if (typeof src[k] === 'boolean') s[k] = src[k]
    if (TRIGGER_IDS.includes(src.trigger)) s.trigger = src.trigger
    if (SOURCE_IDS.includes(src.source)) s.source = src.source
    if (typeof src.preset === 'string' && (PRESETS[src.preset] || src.preset === 'custom')) s.preset = src.preset
    // numbers are clamped by presets.js's C.params loop
    return s
  }
  // Apply a preset's settings to state.ferro (keeps on / source / trigger). Returns the preset or null.
  function applyFerroPreset(ferro, id) {
    const p = PRESETS[id]; if (!p) return null
    Object.assign(ferro, JSON.parse(JSON.stringify(p.settings))); ferro.preset = id
    return p
  }
  function presetLook(id) { return (PRESETS[id] || PRESETS.I).look }

  // Magnet position (ferro.magnetX / Y, -1..1) → world x, y inside the window (it never leaves the glass).
  function magnetWorld(mx, my) {
    let x = clamp(mx, -1, 1), y = clamp(my, -1, 1); const d = Math.hypot(x, y)
    if (d > 1) { x /= d; y /= d }
    return [x * WINDOW_R * .97, y * WINDOW_R * .97]
  }
  // The touch strip in ferro mode moves the magnet round the rim: 0 = lower left, .5 = top, 1 = lower right.
  function magnetFromStrip(norm) { const a = Math.PI * (1.25 - 1.5 * clamp(norm, 0, 1)); return { x: +(Math.cos(a) * .95).toFixed(4), y: +(Math.sin(a) * .95).toFixed(4) } }
  // A pointer / hand position in normalised device coordinates → magnet x, y (the window spans winR of the
  // screen height in NDC, centred cy up from the screen centre; aspect = width / height).
  // (v0.20.1: ex, ey = how far the lab coordinates reach; a tall Ferro Sim box (portrait full screen) reaches past ±1.)
  function magnetFromNdc(x, y, aspect, winR, cy = 0, ex = 1, ey = 1) { const r = Math.max(.05, winR || 1); return { x: clamp(x * aspect / r, -ex, ex), y: clamp((y - (cy || 0)) / r, -ey, ey) } }

  // Pulse envelopes. field(t): attack 40 ms → hold → release (tau .22 s); spike: peaks at the onset and
  // smooths out (tau .35 s) while some spikiness stays as long as the field is strong.
  function fieldEnv(age, hold) { if (age < 0) return 0; if (age < .04) return age / .04; if (age < .04 + hold) return 1; return Math.exp(-(age - .04 - hold) / .22) }
  function spikeEnv(age, tau = .35) { if (age < 0) return 0; if (age < .03) return age / .03; return Math.exp(-(age - .03) / tau) }

  // Beat trigger: which pulses fall due between beat positions b0 (exclusive) and b1 (inclusive).
  // every = N beats per cycle; accentAt = share of the cycle for a smaller accent (0 = none).
  function beatPulses(b0, b1, every, accentAt) {
    const out = [], N = Math.max(1, Math.round(every))
    if (!(b1 > b0)) return out
    for (let k = Math.floor(b0 / N); k * N <= b1; k++) {
      const main = k * N
      if (main > b0 && main <= b1) out.push({ beat: main, accent: false })
      if (accentAt > 0 && accentAt < 1) { const a = main + accentAt * N; if (a > b0 && a <= b1) out.push({ beat: a, accent: true }) }
    }
    return out.sort((a, b) => a.beat - b.beat)
  }

  function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }

  class Ferro {
    constructor(seed = 11, n = 22) {
      this.n = Math.min(BEADS, n); this.seed = seed
      this.x = new Float64Array(BEADS); this.y = new Float64Array(BEADS); this.vx = new Float64Array(BEADS); this.vy = new Float64Array(BEADS)
      this.vol = new Float64Array(BEADS); this.r = new Float64Array(BEADS); this.contact = new Float64Array(BEADS)
      this.link = new Uint8Array(BEADS * BEADS); this.rest = new Float64Array(BEADS * BEADS); this.hangK = new Float64Array(BEADS); this.deg = new Int32Array(BEADS)
      this.time = 0; this.pulses = []; this.lastMain = -10; this.amount = 1
      this.mag = [0, 0]; this.field = 0; this.spike = 0
      this.reset()
    }
    reset() {
      const r = rng(this.seed), n = this.n
      // 17 equal beads + 5 small ones (the drops that pinch off first).
      for (let i = 0; i < n; i++) this.vol[i] = i < n - 5 ? 1 : .3
      this.setAmount(this.amount)
      for (let i = 0; i < n; i++) {
        const a = r() * Math.PI * 2, d = Math.sqrt(r()) * .55
        this.hangK[i] = i < n - 5 ? .5 + 1.5 * r() : .15 + .2 * r()
        this.x[i] = Math.cos(a) * d * 1.4; this.y[i] = -WINDOW_R + .62 + Math.sin(a) * d * .6; this.vx[i] = this.vy[i] = 0; this.contact[i] = 0
      }
      this.link.fill(0)
      this.deg.fill(0)
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (this.deg[i] < 3 && this.deg[j] < 3 && Math.hypot(this.x[i] - this.x[j], this.y[i] - this.y[j]) < (this.r[i] + this.r[j]) * 1.6) { this.deg[i]++; this.deg[j]++; this.link[i * BEADS + j] = 1; this.rest[i * BEADS + j] = (this.r[i] + this.r[j]) * .82 }
      this.pulses = []; this.time = 0; this.field = 0; this.spike = 0; this.lastMain = -10; this.anchor = null; this.released = 0
    }
    // Total fluid = one round blob of radius .72 × amount^(1/3) (world units; the window radius is 1.6).
    setAmount(a) {
      this.amount = clamp(a, .3, 1.6)
      let tv = 0; for (let i = 0; i < this.n; i++) tv += this.vol[i]
      const R0 = .72 * Math.cbrt(this.amount)
      for (let i = 0; i < this.n; i++) this.r[i] = R0 * Math.sqrt(this.vol[i] / tv)   // the beads lie in one layer: conserve area, not volume
    }
    // A pulse now: strength 0..1.5, accent = a smaller lift (no long hold); x, y = optional magnet place for it.
    pulse(strength = 1, opts = {}) {
      const p = { t: this.time, a: clamp(strength, 0, 1.5), accent: !!opts.accent, x: Number.isFinite(opts.x) ? opts.x : null, y: Number.isFinite(opts.y) ? opts.y : null, hold: Number.isFinite(opts.hold) ? clamp(opts.hold, .02, 4) : null }
      this.pulses.push(p); if (this.pulses.length > 12) this.pulses.shift()
      if (!p.accent) this.lastMain = this.time
      return p
    }
    // f = state.ferro. ctx (optional): { mx, my } magnet override (-1..1).
    step(dt, f, ctx = {}) {
      dt = clamp(dt, 0, .1)
      if (Math.abs((f.amount ?? 1) - this.amount) > 1e-6) this.setAmount(f.amount ?? 1)
      const subs = Math.max(1, Math.ceil(dt / (1 / 240))), h = dt / subs
      for (let s = 0; s < subs; s++) this._sub(h, f, ctx)
      return this
    }
    _env(f) {
      // Strongest live pulse: field env, spike env, and where it pulls.
      let field = 0, spike = 0, px = null, py = null, best = 0
      for (const p of this.pulses) {
        const age = this.time - p.t, hold = p.hold != null ? p.hold : p.accent ? Math.min(.12, f.hold) : f.hold
        const fe = fieldEnv(age, hold) * p.a * (p.accent ? .55 : 1), se = spikeEnv(age, f.spikeDecay ?? .35) * p.a * (p.accent ? .5 : 1)
        if (fe > field) field = fe
        if (se > spike) spike = se
        if (fe > best) { best = fe; px = p.x; py = p.y }   // the strongest pulse decides where it pulls (null = the magnet)
      }
      this.pulses = this.pulses.filter(p => this.time - p.t < 6)
      return { field, spike, px, py }
    }
    _sub(h, f, ctx) {
      this.time += h
      const n = this.n, X = this.x, Y = this.y, VX = this.vx, VY = this.vy, R = this.r, L = this.link
      const e = this._env(f)
      const mx0 = Number.isFinite(ctx.mx) ? ctx.mx : f.magnetX, my0 = Number.isFinite(ctx.my) ? ctx.my : f.magnetY
      const [Mx, My] = magnetWorld(e.px != null ? e.px : mx0, e.py != null ? e.py : my0)
      this.mag[0] = Mx; this.mag[1] = My
      this.field = e.field; this.spike = Math.max(e.spike, e.field * .35) * f.spikiness
      const S = e.field * f.pulse, g = 1.2 + f.gravity * 5
      const damp = Math.exp(-h * (.3 + f.viscosity * 2)), kc = 8 + f.cohesion * 34, breakK = 1.2 + f.cohesion * .8
      const linkVisc = 1 + f.viscosity * 6, flowRate = .25 + (1 - f.viscosity) * 1.6, tension = .15 + f.cohesion * .5, tensionK = 20 + f.cohesion * 60, hangT = .15 + f.stick * .9
      let vmax = 0; for (let i = 0; i < n; i++) vmax = Math.max(vmax, this.vol[i])
      const ax = new Float64Array(n), ay = new Float64Array(n)
      // Remanence: after a pulse the fluid stays held where it was yanked, each bead for its own time
      // (hangT × its hangK), so the lower, shorter-held beads sag first and draw necks that pinch off.
      if (e.field >= .15) { this.anchor = [Mx, My]; this.released = this.time }
      const age = this.anchor ? this.time - this.released : 99
      for (let i = 0; i < n; i++) {
        if (this.anchor && age < 6) {
          const k = f.stick * 7 * Math.exp(-age / (hangT * this.hangK[i]))
          if (k > .01) { const dx = this.anchor[0] - X[i], dy = this.anchor[1] - Y[i], d = Math.hypot(dx, dy) + .25; ax[i] += dx / d * k; ay[i] += dy / d * k }
        }
        // gravity (small drops float up with buoyancy) and the magnet: ∝ (M − p) / (d² + .12), saturating.
        const small = 1 - this.vol[i] / vmax
        ay[i] -= g * (1 - f.buoyancy * small * 1.7)
        const dx = Mx - X[i], dy = My - Y[i], d2 = dx * dx + dy * dy, k = S * 300 / (d2 + .3) * (.6 + .4 * this.vol[i] / vmax)
        ax[i] += dx * k; ay[i] += dy * k
      }
      const deg = this.deg; deg.fill(0); for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (L[i * BEADS + j]) { deg[i]++; deg[j]++ }
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
        const dx = X[j] - X[i], dy = Y[j] - Y[i], d = Math.hypot(dx, dy) + 1e-6, sum = R[i] + R[j], li = i * BEADS + j
        if (!L[li] && d < sum * .95 && deg[i] < 3 && deg[j] < 3) { L[li] = 1; this.rest[li] = sum * .82; deg[i]++; deg[j]++ }   // touching drops merge (at most 4 links each: a sparse web that can neck)
        const ux = dx / d, uy = dy / d
        let fmag = 0
        if (d < sum * .8) fmag -= (sum * .8 - d) * 140                  // short-range repulsion: it keeps a body
        else if (d < sum * 1.6) fmag += (sum * 1.6 - d) * (d - sum * .8) * tensionK   // surface tension: near beads draw together (a round body, not a puddle)
        if (L[li]) {
          // The neck flows: under steady pull its rest length creeps (a viscous fluid, not a spring), and
          // surface tension pulls it back round. Stretched past breakK it pinches off.
          const r0 = this.rest[li]
          this.rest[li] = r0 + h * ((d - r0) * flowRate - (r0 - sum * .82) * tension)
          const bk = breakK * (Math.min(this.vol[i], this.vol[j]) < 1 ? .62 : 1)   // the small beads are the drops: they pinch off first
          if (d > sum * bk || this.rest[li] > sum * bk * .8) { L[li] = 0; deg[i]--; deg[j]--; continue }
          fmag += (d - this.rest[li]) * kc                                // cohesion along the link
          const rv = (VX[j] - VX[i]) * ux + (VY[j] - VY[i]) * uy; fmag += rv * linkVisc   // viscosity along the neck
        }
        const wi = this.vol[j] / (this.vol[i] + this.vol[j]), wj = 1 - wi
        ax[i] += ux * fmag * wi * 2; ay[i] += uy * fmag * wi * 2; ax[j] -= ux * fmag * wj * 2; ay[j] -= uy * fmag * wj * 2
      }
      for (let i = 0; i < n; i++) {
        VX[i] = (VX[i] + ax[i] * h) * damp; VY[i] = (VY[i] + ay[i] * h) * damp
        X[i] += VX[i] * h; Y[i] += VY[i] * h
        // The round window: a sticky wall. A bead that touches it is held (adhesion that wears off over
        // hangT seconds) and slides slowly, so the fluid hangs on the rim, drips, and finally lets go.
        const d = Math.hypot(X[i], Y[i]) + 1e-9, lim = WINDOW_R - R[i] * .9
        if (d > lim - .015) {
          const nx = X[i] / d, ny = Y[i] / d
          if (d > lim) { X[i] = nx * lim; Y[i] = ny * lim; const vn = VX[i] * nx + VY[i] * ny; if (vn > 0) { VX[i] -= vn * nx * 1.3; VY[i] -= vn * ny * 1.3 } }
          const slide = Math.exp(-h * f.stick * 3); VX[i] *= slide; VY[i] *= slide
          // adhesion to the glass (upper part only), wearing off over hangT seconds of contact
          this.contact[i] += h
        } else this.contact[i] = Math.max(0, this.contact[i] - h * 2)
      }
    }
    // Beads a bead is linked to (up to 3, nearest first) and each neck's thinning (1 = full, → .15 stretched).
    links(i) {
      const out = []
      for (let j = 0; j < this.n; j++) {
        if (j === i) continue
        const a = Math.min(i, j), b = Math.max(i, j)
        if (!this.link[a * BEADS + b]) continue
        const d = Math.hypot(this.x[j] - this.x[i], this.y[j] - this.y[i]), sum = this.r[i] + this.r[j]
        out.push({ j, d, neck: clamp(Math.pow(sum * .9 / Math.max(d, 1e-6), 1.3), .14, 1) })
      }
      return out.sort((a, b) => a.d - b.d).slice(0, 3)
    }
    // Connected pieces of fluid (the main mass + drops), for tests and diagnostics.
    pieces() {
      const n = this.n, seen = new Int32Array(n).fill(-1); let k = 0
      for (let i = 0; i < n; i++) {
        if (seen[i] >= 0) continue
        const st = [i]; seen[i] = k
        while (st.length) { const a = st.pop(); for (let b = 0; b < n; b++) if (seen[b] < 0 && this.link[Math.min(a, b) * BEADS + Math.max(a, b)]) { seen[b] = k; st.push(b) } }
        k++
      }
      return k
    }
    centroid() { let sx = 0, sy = 0, sv = 0; for (let i = 0; i < this.n; i++) { sx += this.x[i] * this.vol[i]; sy += this.y[i] * this.vol[i]; sv += this.vol[i] } return [sx / sv, sy / sv] }
    // Packed for the shaders: [0, 96) uFB[24] = (x, y, 0, render radius); [96, 192) uFL[24] = up to 3 linked
    // beads, each as index + neck × .99 (neck: 1 = full, → .14 stretched thin; -1 = none), and the count;
    // [192, 216) uFC = cumulative volume share per bead (which particles belong to which bead; 2 = unused);
    // [216, 220) uFM = (on, magnet x, magnet y, spike amount).
    uniforms(out) {
      out = out || new Float32Array(FERRO_UNIFORM_FLOATS)
      out.fill(0)
      let tv = 0; for (let i = 0; i < this.n; i++) tv += this.vol[i]
      let cum = 0
      for (let i = 0; i < BEADS; i++) {
        const o = i * 4
        if (i < this.n) {
          out[o] = this.x[i]; out[o + 1] = this.y[i]; out[o + 2] = 0; out[o + 3] = this.r[i] * 1.38
          const ls = this.links(i)
          for (let k = 0; k < 3; k++) out[96 + o + k] = ls[k] ? ls[k].j + ls[k].neck * .99 : -1
          out[96 + o + 3] = ls.length
          cum += this.vol[i] / tv
          out[192 + i] = Math.min(1, cum)
        } else { for (let k = 0; k < 3; k++) out[96 + o + k] = -1; out[192 + i] = 2 }
      }
      out[192 + this.n - 1] = 1.0001
      out[216] = 1; out[217] = this.mag[0]; out[218] = this.mag[1]; out[219] = this.spike
      return out
    }
  }
  const FERRO_UNIFORM_FLOATS = 220

  // Where the window sits on screen: the camera looks straight at it from distance camR (fov .9), so its
  // radius in normalised device units (screen-height based) is WINDOW_R / (camR · tan .45).
  function windowNdcRadius(camR) { return WINDOW_R / (camR * Math.tan(.45)) }
  // 2026-11-28 (v0.18.1, task-1311) Where the round window goes on screen. top / bottom = the share of the canvas
  // height (from its top) covered by the top bar and where the pad grid starts (1 = nothing below). Returns
  // { cy, r }: the window centre's height in normalised device units (+ = up) and its radius in screen-height NDC
  // units. While nothing covers the window's lower half it is the old centred window (r = min(.9, .92 aspect)), so
  // the PC and the render tool look the same as before. On a portrait phone with Pads view on, the pad grid covers
  // the bottom 48 % of the screen and the fluid rests at the window's bottom, so it sat behind the pads (0.18.0):
  // then the window fits into the strip between the top bar and the pads.
  function windowLayout(aspect, top = 0, bottom = 1) {
    const r0 = Math.min(.9, .92 * aspect)
    const t = clamp(Number.isFinite(+top) ? +top : 0, 0, .8), b = clamp(Number.isFinite(+bottom) ? +bottom : 1, t + .1, 1)
    const yTop = 1 - 2 * t, yBot = 1 - 2 * b
    if (-r0 >= yBot - 1e-9) return { cy: 0, r: r0, fit: false }
    const half = (yTop - yBot) / 2
    return { cy: (yTop + yBot) / 2, r: Math.max(.15, Math.min(r0, .96 * half)), fit: true }
  }
  // A world point (window units: the window is the circle of radius FERRO_WINDOW_R round 0) → its height on the
  // canvas as a share from the top, for a layout { cy, r } (tests and diagnostics).
  function screenShareY(y, layout) { return .5 - (layout.cy + y / WINDOW_R * layout.r) / 2 }

  const api = { FERRO_BEADS: BEADS, FERRO_WINDOW_R: WINDOW_R, FERRO_PARAM_KEYS: PARAM_KEYS, FERRO_PRESETS: PRESETS, ferroPresetIds: PRESET_IDS, FERRO_TRIGGERS: TRIGGERS, FERRO_TRIGGER_IDS: TRIGGER_IDS, FERRO_SOURCES: SOURCES, FERRO_SOURCE_IDS: SOURCE_IDS, FERRO_UNIFORM_FLOATS, ferroDefaults, normalizeFerro, applyFerroPreset, ferroPresetLook: presetLook, magnetWorld, magnetFromStrip, magnetFromNdc, ferroFieldEnv: fieldEnv, ferroSpikeEnv: spikeEnv, ferroBeatPulses: beatPulses, ferroWindowNdcRadius: windowNdcRadius, ferroWindowLayout: windowLayout, ferroScreenShareY: screenShareY, Ferro }
  if (typeof module !== 'undefined') module.exports = Object.assign(api, { params: C.params })
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
