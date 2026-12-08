(function (root) {
  'use strict'
  // 2026-11-04 Water droplet (.
  //
  // The pure half: a zero-gravity water drop's surface as
  //  • JIGGLE: the drop's shape oscillation modes, real spherical harmonics l = 2…4 (25
  //    coefficients incl. l = 0 breathe), each a damped oscillator with Rayleigh's frequencies
  //    ω_l ∝ √(l(l−1)(l+2)) and Lamb's viscous damping γ_l ∝ (l−1)(2l+1), so a big hit wobbles
  //    oblate ↔ prolate and rings down over a second or two while the higher modes die first
  //    (what ISS water-drop footage shows);
  //  • RIPPLES: travelling capillary wave packets from an impact point across the sphere
  //    (they refocus at the far pole);
  //  • satellites (pinch-off / merge), spin with its flattening, centre-of-mass drift, boil,
  //    freeze and glow;
  //  • the SOUND: drum hits from every bank (kick → squash-jiggle, snare → ripple, hat → small fast
  //    ripple) and the microphone (bass → jiggle, mids / highs → ripples, onsets → impacts).
  // render/cloud.js evaluates the same basis in the draw shader from the packed uniforms below.
  const TAU = Math.PI * 2, NCOEF = 25, NRIP = 8, NSAT = 4, UNIFORM_FLOATS = 28 + NRIP * 8 + NSAT * 4 + 8
  // Mode table. F2 = the l = 2 (squash ↔ stretch) frequency, G2 = its damping (1/s).
  const F2 = 2.1, G2 = 1.5
  const modeOmega = l => l === 0 ? TAU * 2.6 : l === 1 ? 0 : TAU * F2 * Math.sqrt(l * (l - 1) * (l + 2) / 8)
  const modeGamma = l => l === 0 ? 3.2 : l === 1 ? 0 : G2 * (l - 1) * (2 * l + 1) / 5
  const lOf = i => Math.floor(Math.sqrt(i))
  // Real orthonormal spherical harmonics, l = 0…4 at the unit vector (x, y, z); index l² + l + m.
  // The GLSL copy in render/cloud.js (dropSH) uses the same order and constants.
  function shBasis(x, y, z, out = new Float64Array(NCOEF)) {
    const x2 = x * x, y2 = y * y, z2 = z * z
    out[0] = .282094792
    out[1] = .488602512 * y; out[2] = .488602512 * z; out[3] = .488602512 * x
    out[4] = 1.092548431 * x * y; out[5] = 1.092548431 * y * z; out[6] = .315391565 * (3 * z2 - 1); out[7] = 1.092548431 * x * z; out[8] = .546274215 * (x2 - y2)
    out[9] = .590043590 * y * (3 * x2 - y2); out[10] = 2.890611442 * x * y * z; out[11] = .457045799 * y * (5 * z2 - 1); out[12] = .373176333 * z * (5 * z2 - 3)
    out[13] = .457045799 * x * (5 * z2 - 1); out[14] = 1.445305721 * z * (x2 - y2); out[15] = .590043590 * x * (x2 - 3 * y2)
    out[16] = 2.503342942 * x * y * (x2 - y2); out[17] = 1.770130769 * y * z * (3 * x2 - y2); out[18] = .946174696 * x * y * (7 * z2 - 1); out[19] = .669046544 * y * z * (7 * z2 - 3)
    out[20] = .105785547 * (35 * z2 * z2 - 30 * z2 + 3); out[21] = .669046544 * x * z * (7 * z2 - 3); out[22] = .473087348 * (x2 - y2) * (7 * z2 - 1)
    out[23] = 1.770130769 * x * z * (x2 - 3 * y2); out[24] = .625835735 * (x2 * x2 - 6 * x2 * y2 + y2 * y2)
    return out
  }
  // Legendre polynomial P_l(c).
  function legendre(l, c) { return l === 0 ? 1 : l === 1 ? c : l === 2 ? (3 * c * c - 1) / 2 : l === 3 ? (5 * c * c * c - 3 * c) / 2 : (35 * c ** 4 - 30 * c * c + 3) / 8 }
  const norm = v => { const n = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / n, v[1] / n, v[2] / n] }
  function randDir(rnd) { const u = rnd() * 2 - 1, a = rnd() * TAU, s = Math.sqrt(1 - u * u); return [Math.cos(a) * s, u, Math.sin(a) * s] }
  // By the addition theorem Σ_m Y_lm(d) Y_lm(n) = (2l+1)/(4π) P_l(d·n): writing amp·4π/(2l+1)·Y_lm(n)
  // into the l-th coefficients makes the displacement amp·P_l(d·n), an axisymmetric bump about n.
  const SCR = new Float64Array(NCOEF)
  function addAxis(target, l, dir, amp) {
    shBasis(dir[0], dir[1], dir[2], SCR); const k = amp * 4 * Math.PI / (2 * l + 1)
    for (let m = -l; m <= l; m++) target[l * l + l + m] += k * SCR[l * l + l + m]
  }
  // Displacement (fraction of the radius) at unit direction d from coefficients a.
  function displacement(a, d) { shBasis(d[0], d[1], d[2], SCR); let s = 0; for (let i = 0; i < NCOEF; i++) s += a[i] * SCR[i]; return s }
  // The 16 Bank 7 effects in effects.js order. kind: what a hit does (kick = velocity into the modes,
  // pluck = displacement, ripple, satellite …); the per-frame envelope drives the held part.
  const SLOTS = ['drop-hit', 'drop-ripple', 'drop-splash', 'drop-wobble', 'drop-squash', 'drop-stretch', 'drop-spin', 'drop-shiver', 'drop-rain', 'drop-pinch', 'drop-snap', 'drop-boil', 'drop-freeze', 'drop-glow', 'drop-breathe', 'drop-merge']
  // Drum sounds of other banks → how they strike the drop.
  const SOUND_KIND = { kick: 'kick', 'kick-acoustic': 'kick', 'sub-drop': 'kick', tom: 'kick', 'tom-acoustic': 'kick', snare: 'snare', 'snare-acoustic': 'snare', clap: 'snare', 'clap-acoustic': 'snare', conga: 'snare', bongo: 'snare', rim: 'hat', 'rim-acoustic': 'hat', hat: 'hat', openhat: 'hat', 'hat-acoustic': 'hat', 'openhat-acoustic': 'hat', shaker: 'hat', tambourine: 'hat', woodblock: 'hat', agogo: 'hat', perc: 'snare', 'perc-acoustic': 'snare', zap: 'snare' }
  const EFFECT_KIND = { pulse: 'kick', implode: 'kick', explode: 'kick', shock: 'kick', camera: 'kick', squash: 'kick', stretch: 'kick', scatter: 'snare', ripple: 'snare', wobble: 'kick', jitter: 'hat', glitch: 'hat', strobe: 'hat', flash: 'snare', twist: 'snare', spin: 'snare' }
  function hitKind(sound, effectId) { return SOUND_KIND[sound] || EFFECT_KIND[effectId] || (/^spike-|^glitch-/.test(effectId || '') ? 'hat' : 'snare') }

  class Droplet {
    constructor(rnd = Math.random) {
      this.rnd = rnd; this.time = 0
      this.a = new Float64Array(NCOEF); this.v = new Float64Array(NCOEF); this.eq = new Float64Array(NCOEF)
      this.center = [0, 0, 0]; this.cvel = [0, 0, 0]
      this.spin = 0; this.spinRate = 0
      this.ripples = []; this.sats = []
      this.boil = 0; this.freeze = 0; this.glow = 0
      this.squashAxis = [0, 1, 0]; this.stretchAxis = [0, 1, 0]; this.pinchAxis = [1, 0, 0]; this.shiverSeed = 0
      this.rainClock = 0; this.audioClock = 0; this.audioAxis = randDir(rnd); this.lastBass = 0; this.hits = 0
    }
    reset() { this.a.fill(0); this.v.fill(0); this.eq.fill(0); this.center = [0, 0, 0]; this.cvel = [0, 0, 0]; this.spinRate = 0; this.ripples = []; this.sats = []; this.boil = this.freeze = this.glow = 0 }
    // A velocity kick so the l-th mode along dir peaks near `peak` (a fraction of the radius).
    kick(l, dir, peak) { const tmp = new Float64Array(NCOEF); addAxis(tmp, l, dir, peak * (modeOmega(l) || 1)); for (let i = 0; i < NCOEF; i++) this.v[i] += tmp[i] }
    pluck(l, dir, amount) { addAxis(this.a, l, dir, amount) }
    // A travelling ring from dir: amp = height (fraction of radius), k = waves per radian,
    // speed = radians per second across the surface, width = packet width (radians).
    ripple(dir, amp, k = 12, speed = 2.4, width = .45) {
      if (!(amp > .0005)) return
      if (this.ripples.length >= NRIP) { let w = 0; for (let i = 1; i < this.ripples.length; i++) if (this.ripples[i].amp * this.ripples[i].fade < this.ripples[w].amp * this.ripples[w].fade) w = i; this.ripples.splice(w, 1) }
      this.ripples.push({ dir: norm(dir), amp: Math.min(.16, amp), k, speed, width, age: 0, fade: 1, decay: .9 + k * .05 })
    }
    // A satellite droplet: dist = centre distance (radii), vel = radial speed (radii / s),
    // radius = its own radius (radii). It is pulled back toward the drop and merges on contact.
    satellite(dir, dist, vel, radius, pull = 5) {
      if (this.sats.length >= NSAT) this.sats.shift()
      this.sats.push({ dir: norm(dir), dist, vel, radius: Math.max(.05, Math.min(.4, radius)), pull, age: 0 })
    }
    // A strike on the drop from anywhere (drum hits of other banks, mic onsets): kind = kick |
    // snare | hat | tap, strength 0…1.5, size = how big (the effect's Size).
    strike(kind, strength, size = 1, dir) {
      const s = Math.max(0, Math.min(1.5, strength)) * Math.max(.3, Math.min(3, size)), r = this.rnd
      dir = dir || randDir(r); this.hits++
      if (kind === 'kick') {
        const ax = norm([dir[0] * .35, 1, dir[2] * .35])
        this.kick(2, ax, -.11 * s); this.kick(0, ax, -.04 * s); this.kick(3, dir, .025 * s)
        this.cvel[1] -= .18 * s; this.ripple([ax[0], -ax[1], ax[2]], .03 * s, 7, 2.2, .6)
      } else if (kind === 'snare') { this.ripple(dir, .05 * s, 11, 2.6, .45); this.kick(3, dir, .03 * s); this.kick(4, dir, .02 * s) }
      else if (kind === 'hat') this.ripple(dir, .028 * s, 19, 3.4, .3)
      else { this.ripple(dir, .035 * s, 12, 2.6, .4); this.kick(2, dir, .03 * s) }
    }
    // A Bank 7 hit. slot = index in SLOTS, strength 0…1.5 (velocity × intensity), size = Size.
    hit(slot, strength, size = 1) {
      const s = Math.max(0, Math.min(1.5, strength)), z = Math.max(.3, Math.min(3, size)), r = this.rnd, d = randDir(r)
      this.hits++
      switch (SLOTS[slot]) {
        case 'drop-hit': this.kick(2, d, -.13 * s * z); this.kick(3, d, .05 * s * z); this.kick(4, d, .025 * s * z); this.ripple(d, .06 * s * z, 10, 2.4, .5); this.cvel = this.cvel.map((c, i) => c - d[i] * .12 * s * z); this.squashAxis = d; break
        case 'drop-ripple': this.ripple(d, .085 * s * Math.sqrt(z), 14 / Math.sqrt(z), 2.1, .55 * Math.sqrt(z)); break
        case 'drop-splash': {
          this.kick(2, d, -.16 * s * z); this.kick(4, d, .05 * s * z); this.ripple(d, .07 * s * z, 9, 2.8, .5)
          const n = 2 + Math.floor(r() * 2)
          for (let i = 0; i < n; i++) { const e = norm([d[0] + (r() - .5) * .9, d[1] + (r() - .5) * .9, d[2] + (r() - .5) * .9]); this.satellite(e, 1.05, (1.3 + r() * .8) * Math.sqrt(s * z), .1 + r() * .06, 7) }
          break
        }
        case 'drop-wobble': this.kick(2, d, .22 * s * z); this.kick(2, norm([-d[2], d[0], d[1]]), .08 * s * z); break
        case 'drop-squash': this.squashAxis = norm([d[0] * .25, 1, d[2] * .25]); this.kick(2, this.squashAxis, -.08 * s * z); break
        case 'drop-stretch': this.stretchAxis = norm([d[0] * .25, 1, d[2] * .25]); this.kick(2, this.stretchAxis, .07 * s * z); break
        case 'drop-spin': this.spinRate += 7 * s * z; this.kick(3, d, .04 * s * z); break
        case 'drop-shiver': this.shiverSeed = r() * 100; this.kick(4, d, .04 * s * z); break
        case 'drop-rain': this.ripple(d, .03 * s, 18, 3, .3); this.rainClock = 0; break
        case 'drop-pinch': this.pinchAxis = d; this.kick(2, d, .12 * s * z); this.satellite(d, 1.08, (1.6 + .6 * s) * Math.sqrt(z), .16 + .06 * s, 3.2); break
        case 'drop-snap': this.pluck(2, d, .3 * s * Math.min(z, 1.6)); this.pluck(4, d, .06 * s * z); this.ripple([-d[0], -d[1], -d[2]], .04 * s * z, 12, 2.6, .45); break
        case 'drop-boil': this.kick(4, d, .02 * s * z); break
        case 'drop-freeze': break
        case 'drop-glow': break
        case 'drop-breathe': break
        case 'drop-merge': this.satellite(d, 3.4 * Math.min(1.5, z), -2.6, .2 + .08 * s, 2.5); this.sats[this.sats.length - 1].merge = s * z; break
      }
    }
    // One frame. drive (all optional):
    //   env: Float32Array(16)  the Bank 7 envelopes (value × amount × gain, 0…2)
    //   size: Float32Array(16) their Size
    //   idle: 0…1             the drop's idle wobble (the Water droplet shape is showing)
    //   audio: { bass, mid, high, onset } from AudioBands (already × gain)
    step(dt, drive = {}) {
      dt = Math.max(0, Math.min(.1, dt)); this.time += dt
      const env = drive.env || [], size = drive.size || [], E = i => Math.max(0, Math.min(2, env[i] || 0)), Z = i => Math.max(.3, Math.min(3, size[i] || 1))
      const eq = this.eq; eq.fill(0)
      // Idle: slow incommensurate drift of the low modes, so the drop looks alive at rest.
      const idle = Math.max(0, Math.min(1, drive.idle || 0)), t = this.time
      if (idle > 0) {
        const k = .022 * idle
        eq[4] += k * Math.sin(t * .71); eq[5] += k * Math.sin(t * .53 + 1); eq[6] += k * 1.2 * Math.sin(t * .37 + 2); eq[7] += k * Math.sin(t * .61 + 3); eq[8] += k * Math.sin(t * .43 + 4)
        eq[11] += k * .5 * Math.sin(t * .97 + 1); eq[13] += k * .5 * Math.sin(t * 1.13 + 2)
      }
      // Held parts of the Bank 7 effects (gate mode holds them while the key is down).
      if (E(4) > 0) addAxis(eq, 2, this.squashAxis, -.2 * E(4) * Z(4))
      if (E(5) > 0) addAxis(eq, 2, this.stretchAxis, .26 * E(5) * Z(5))
      if (E(0) > 0) addAxis(eq, 2, this.squashAxis, -.05 * E(0) * Z(0))
      if (E(9) > 0) addAxis(eq, 2, this.pinchAxis, .1 * E(9) * Z(9))
      if (E(14) > 0) eq[0] += .2 * E(14) * Z(14) / .282094792
      if (E(7) > 0) { const sh = .035 * E(7) * Z(7); for (let i = 9; i < NCOEF; i++) eq[i] += sh * Math.sin(t * (31 + i * 3.7) + i * 1.7 + this.shiverSeed) }
      // Spin flattens the drop about its axis (y) and keeps a little l = 3 wobble going.
      if (this.spinRate) { addAxis(eq, 2, [0, 1, 0], -Math.min(.22, .0045 * this.spinRate * this.spinRate)); this.spin = (this.spin + this.spinRate * dt) % (TAU * 1000); this.spinRate *= Math.exp(-dt * .55); if (Math.abs(this.spinRate) < .01) this.spinRate = 0 }
      // Rain: little ripples land at a rate set by its envelope.
      if (E(8) > .02) { this.rainClock += dt * (5 + 14 * E(8)); while (this.rainClock >= 1) { this.rainClock -= 1; this.ripple(randDir(this.rnd), (.012 + .02 * this.rnd()) * Math.min(1.5, E(8)) * Math.sqrt(Z(8)), 16 + this.rnd() * 8, 3, .28) } }
      // Microphone.
      const au = drive.audio
      if (au) {
        const ex = audioExcitation(au)
        this.audioAxis = norm([this.audioAxis[0] + Math.sin(t * .3) * dt * .4, this.audioAxis[1] + Math.cos(t * .23) * dt * .4, this.audioAxis[2] + Math.sin(t * .17 + 1) * dt * .4])
        if (ex.squash > 0) addAxis(eq, 2, this.audioAxis, -ex.squash)
        eq[0] += ex.pump / .282094792
        const rise = au.bass - this.lastBass; this.lastBass = au.bass
        if (rise > .12) this.kick(2, this.audioAxis, -Math.min(.16, rise * .25))
        if (ex.rippleRate > 0) { this.audioClock += dt * ex.rippleRate; while (this.audioClock >= 1) { this.audioClock -= 1; this.ripple(randDir(this.rnd), ex.rippleAmp * (.6 + .8 * this.rnd()), ex.rippleK, 2.8, .35) } }
        if (ex.impact > 0) this.strike('snare', ex.impact)
      }
      this.boil = Math.min(1.5, E(11) * Z(11)); this.glow = Math.min(2, E(13)); this.freeze = Math.min(1, E(12) * 1.4)
      // Integrate the modes (semi-implicit, implicit damping, ≤ 1/480 s sub-steps: stable for ω4).
      const fz = 1 + 300 * this.freeze, n = Math.max(1, Math.ceil(dt * 480)), h = dt / n
      for (let i = 0; i < NCOEF; i++) {
        const l = lOf(i); if (l === 1) continue
        const w = modeOmega(l), g = modeGamma(l) * fz
        let x = this.a[i], v = this.v[i]
        for (let s = 0; s < n; s++) { v = (v - h * w * w * (x - eq[i])) / (1 + 2 * g * h); x += h * v }
        // A frozen drop holds its shape; amplitude is kept sane however it is driven.
        this.a[i] = Math.max(-.6, Math.min(.6, x)); this.v[i] = Math.max(-40, Math.min(40, v))
      }
      // Centre of mass: a soft spring back to the middle.
      for (let k = 0; k < 3; k++) { const w = TAU * .7; let v = this.cvel[k], x = this.center[k]; v = (v - dt * w * w * x) / (1 + 2 * 1.3 * dt); x += dt * v; this.cvel[k] = v; this.center[k] = Math.max(-.8, Math.min(.8, x)) }
      // Ripples travel and fade.
      for (const p of this.ripples) { p.age += dt; p.fade = Math.exp(-p.age * p.decay) }
      this.ripples = this.ripples.filter(p => p.fade * p.amp > .0015 && p.speed * p.age < Math.PI + 1.6)
      // Satellites fly out, are pulled back, and merge (a merge strikes the drop where it lands).
      for (const s of this.sats) {
        s.age += dt; s.vel -= s.pull * dt * (s.dist > 1 ? 1 / (s.dist * s.dist) : 1) * 1.6; s.dist += s.vel * dt
        if (s.dist > 5) s.vel = Math.min(s.vel, 0)
        if (s.dist <= 1 + s.radius * .4 && s.vel < 0 && s.age > .08) { s.done = true; const k = Math.min(1.5, (s.merge || 0) + Math.abs(s.vel) * s.radius * 1.6); this.kick(2, s.dir, -.1 * k); this.kick(3, s.dir, .04 * k); this.ripple(s.dir, .05 * k + .015, 10, 2.6, .45) }
        if (s.age > 6) s.done = true
      }
      this.sats = this.sats.filter(s => !s.done)
      return this
    }
    // Anything moving? (render/cloud.js skips the droplet maths when nothing is.)
    active() {
      if (this.ripples.length || this.sats.length || this.boil > .002 || this.freeze > .002 || this.glow > .002 || Math.abs(this.spinRate) > .01) return true
      for (let i = 0; i < NCOEF; i++) if (Math.abs(this.a[i]) > 1e-4 || Math.abs(this.v[i]) > 1e-3) return true
      return Math.hypot(...this.center) > 1e-4
    }
    // Packs everything the draw shader needs into `out` (UNIFORM_FLOATS floats):
    //   [0..27]   uDropA vec4[7]  the 25 mode coefficients
    //   [28..59]  uRipA vec4[8]   (dir.xyz, amplitude now)
    //   [60..91]  uRipB vec4[8]   (front angle, k, width, 0)
    //   [92..107] uSat vec4[4]    (centre.xyz in radii, radius; 0 = none)
    //   [108..111] uDropC vec4    (centre.xyz in radii, spin angle)
    //   [112..115] uDropX vec4    (boil, freeze, glow, time)
    uniforms(out = new Float32Array(UNIFORM_FLOATS)) {
      out.fill(0)
      for (let i = 0; i < NCOEF; i++) out[i] = this.a[i]
      this.ripples.slice(0, NRIP).forEach((p, i) => {
        const A = 28 + i * 4, B = 60 + i * 4
        out[A] = p.dir[0]; out[A + 1] = p.dir[1]; out[A + 2] = p.dir[2]; out[A + 3] = p.amp * p.fade * Math.min(1, p.age * 30)
        out[B] = p.speed * p.age; out[B + 1] = p.k; out[B + 2] = p.width
      })
      this.sats.slice(0, NSAT).forEach((s, i) => { const o = 92 + i * 4; out[o] = s.dir[0] * s.dist; out[o + 1] = s.dir[1] * s.dist; out[o + 2] = s.dir[2] * s.dist; out[o + 3] = s.radius })
      out[108] = this.center[0]; out[109] = this.center[1]; out[110] = this.center[2]; out[111] = this.spin % 1000
      out[112] = this.boil; out[113] = this.freeze; out[114] = this.glow; out[115] = this.time % 1000
      return out
    }
    // The displacement of the surface at a unit direction, the way the draw shader computes it
    // (modes + ripples), for tests and diagnostics.
    surface(d) {
      let s = displacement(this.a, d)
      for (const p of this.ripples) { const c = Math.max(-1, Math.min(1, d[0] * p.dir[0] + d[1] * p.dir[1] + d[2] * p.dir[2])), th = Math.acos(c), x = th - p.speed * p.age; s += p.amp * p.fade * Math.min(1, p.age * 30) * Math.cos(p.k * x) * Math.exp(-(x * x) / (p.width * p.width)) / Math.sqrt(Math.sin(th) + .25) }
      return s
    }
  }

  // ---- Microphone analysis (input/listen.js feeds it the AnalyserNode's dB spectrum) --------
  // bass 30–160 Hz, mid 160–2000 Hz, high 2000–9000 Hz. Each band is normalised against its own
  // slow peak follower (so a quiet room and a loud speaker both use the full range) above a
  // noise floor; onsets = spectral flux over an adaptive threshold, at most every 110 ms.
  const BANDS = { bass: [30, 160], mid: [160, 2000], high: [2000, 9000] }
  // A band's own peak never falls below MIN_PEAK (≈ −50 dBFS rms), so a quiet room stays quiet
  // instead of being normalised up to full scale; below GATE it reads as silence.
  const MIN_PEAK = .003, GATE = .0008
  class AudioBands {
    constructor() { this.peak = { bass: MIN_PEAK, mid: MIN_PEAK, high: MIN_PEAK }; this.prev = null; this.fluxAvg = null; this.sinceOnset = 1; this.out = { bass: 0, mid: 0, high: 0, onset: 0, flux: 0, level: 0 } }
    // db: Float32Array of the analyser's getFloatFrequencyData; gain: audio.gain (× sensitivity).
    update(db, sampleRate, dt, gain = 1) {
      const bins = db.length, hz = sampleRate / 2 / bins, out = this.out
      const lin = new Float32Array(bins)
      for (let i = 0; i < bins; i++) { const v = db[i]; lin[i] = Number.isFinite(v) && v > -110 ? Math.pow(10, v / 20) : 0 }
      let total = 0
      for (const band of Object.keys(BANDS)) {
        const [lo, hi] = BANDS[band], a = Math.max(1, Math.floor(lo / hz)), b = Math.min(bins - 1, Math.ceil(hi / hz))
        let e = 0; for (let i = a; i <= b; i++) e += lin[i] * lin[i]
        const rms = Math.sqrt(e / Math.max(1, b - a + 1)); total += rms
        this.peak[band] = Math.max(rms, this.peak[band] * Math.exp(-dt / 4), MIN_PEAK)
        const gated = rms < GATE ? 0 : rms / this.peak[band]
        out[band] = Math.max(0, Math.min(1.5, gated * gain))
      }
      out.level = total
      // Spectral flux up to 9 kHz.
      let flux = 0; const top = Math.min(bins, Math.ceil(9000 / hz))
      if (this.prev) for (let i = 1; i < top; i++) { const d = lin[i] - this.prev[i]; if (d > 0) flux += d }
      this.prev = lin
      // The threshold is the running average BEFORE this frame (a hit must stand out from it).
      const avg = this.fluxAvg == null ? flux : this.fluxAvg
      this.fluxAvg = avg + (flux - avg) * (1 - Math.exp(-dt / .45))
      this.sinceOnset += dt
      const thr = avg * 1.6 + .004
      out.flux = flux; out.onset = 0
      if (flux > thr && this.sinceOnset > .11 && total > .002) { out.onset = Math.max(0, Math.min(1.5, (flux / thr - 1) * 1.2 * gain)); this.sinceOnset = 0 }
      return out
    }
  }
  // Bands → what they do to the drop: bass squashes / pumps it (the jiggle), mids and highs set the
  // rate, height and fineness of the ripples, onsets strike it.
  function audioExcitation(b) {
    const bass = Math.max(0, b.bass || 0), mid = Math.max(0, b.mid || 0), high = Math.max(0, b.high || 0), onset = Math.max(0, b.onset || 0)
    const mh = mid + high
    return {
      squash: .1 * bass * bass, pump: .025 * bass,
      rippleRate: mh > .08 ? 2 + 10 * mh : 0, rippleAmp: .008 + .03 * Math.min(1.5, mid * .6 + high * .4), rippleK: 9 + 16 * (mh > 0 ? high / mh : 0),
      impact: onset > .05 ? Math.min(1.2, onset) : 0
    }
  }
  const api = { DROP_SLOTS: SLOTS, DROP_NCOEF: NCOEF, DROP_NRIP: NRIP, DROP_NSAT: NSAT, DROP_UNIFORM_FLOATS: UNIFORM_FLOATS, dropModeOmega: modeOmega, dropModeGamma: modeGamma, shBasis, legendre, dropAddAxis: addAxis, dropDisplacement: displacement, dropHitKind: hitKind, Droplet, AudioBands, audioExcitation, DROP_BANDS: BANDS }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
