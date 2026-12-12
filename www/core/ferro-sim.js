(function (root) {
  'use strict'
  // 2026-11-28 (v0.18.0, task-1308) Ferro Sim: a real particle simulation of a dense liquid floating in a lighter
  // one. 
  //
  // Built from the model-written design AGENTS/dev/visualizer-lab/docs/2026-11-28 ferro-sim-design.md (bake-off
  // round 3 winner, Claude Fable 5.2 with Eco's marked changes). The points ARE the fluid particles, simulated on
  // the GPU (render/ferro-sim.js): reduced gravity (buoyancy-corrected), carrier drag, one-sided pressure from a
  // splatted density grid, surface tension (curvature) and cohesion, PIC viscosity, a round cell, two pulsed
  // dipole magnets, field-gated spike repulsion, and extra forces the player triggers (swirl, carrier stir, a pressure
  // wave, shake, pull / push at a point, gravity tilt and flip).
  //
  // This file is the pure half (shared with the Node tests): the parameters, the magnet pulse envelopes, the
  // triggers, and the uniform pack the GPU step reads. Units are the design's: Wh = window height = 1, seconds.
  // The window is the circle of radius .5 Wh round (.5, .5); magnets use the lab's -1..1 window coordinates.
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./effects.js'), require('./keymap.js')) : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  // v0.19.0 (task-1313): the default time scale. Measured in docs/2026-11-28 ferro-sim-build.md §0.19.0.
  const SPEED_DEFAULT = .4

  // Shared range table (Settings sliders, MIDI-learnable, live link, presets). Defaults = the design's
  // "Starting parameters" table where it gives one; [mine] where it does not.
  const P = {
    'fsim.density': [.5, 8, .01, 'Ferro Sim: density difference (g′, how fast it sinks in the carrier; Wh/s²)'],
    'fsim.drag': [3, 20, .1, 'Ferro Sim: carrier drag k_d (thick carrier = slow, 1/s)'],
    'fsim.viscosity': [2, 40, .1, 'Ferro Sim: viscosity ν/τ (stringy, slow-flowing fluid, 1/s)'],
    'fsim.tension': [0, .08, .001, 'Ferro Sim: surface tension σ (rounds blobs, pinches necks)'],
    'fsim.cohesion': [0, 20, .1, 'Ferro Sim: cohesion γ (holds together; low = breaks into drops)'],
    'fsim.stiffness': [1, 150, .5, 'Ferro Sim: pressure stiffness k_p (keeps its volume)'],
    'fsim.strength': [0, 400, 1, 'Ferro Sim: magnet strength A (Wh/s²)'],
    'fsim.reach': [.15, .8, .01, 'Ferro Sim: magnet depth behind the glass d (its reach; falloff)'],
    'fsim.falloff': [0, 1, 1, 'Ferro Sim: magnet falloff 0 = soft (reaches the whole window) · 1 = physical 1/r⁷ (snaps near the magnet)'],
    'fsim.holdLevel': [0, 1, .01, 'Ferro Sim: pulse hold level (share of the peak the magnet keeps)'],
    'fsim.holdTime': [0, 3, .01, 'Ferro Sim: pulse hold time T_h (s)'],
    'fsim.decay': [.1, 2, .01, 'Ferro Sim: pulse decay τ_r (s)'],
    'fsim.attack': [.01, .1, .005, 'Ferro Sim: pulse attack (s)'],
    'fsim.spikes': [0, 2, .01, 'Ferro Sim: spike strength K (field-gated repulsion + glints)'],
    'fsim.spacing': [.02, .08, .001, 'Ferro Sim: spike spacing λ_s (Wh)'],
    'fsim.fluid': [.05, .3, .005, 'Ferro Sim: amount of fluid (share of the window area)'],
    'fsim.m2X': [-1, 1, .01, 'Ferro Sim: second magnet left ↔ right'],
    'fsim.m2Y': [-1, 1, .01, 'Ferro Sim: second magnet down ↔ up'],
    'fsim.m2Strength': [0, 400, 1, 'Ferro Sim: second magnet strength'],
    'fsim.m2Polarity': [-1, 1, 2, 'Ferro Sim: second magnet pulls (+1) or pushes (−1, a repelling pole)'],
    'fsim.touchHold': [0, 1, .01, 'Ferro Sim: magnet level while a finger / pinch holds it (0 = holding does nothing)'],
    'fsim.bassDrive': [0, 1.5, .01, 'Ferro Sim: magnet follows the 🎤 bass level (the real display: coil current follows a band)'],
    'fsim.swirl': [-40, 40, .5, 'Ferro Sim: swirl, a rotating field (1/s²; sign = direction)'],
    'fsim.stir': [0, .4, .005, 'Ferro Sim: stir the carrier (curl-noise current, Wh/s)'],
    'fsim.wave': [0, 30, .1, 'Ferro Sim: pressure wave from the 🎤 bass (Wh/s²)'],
    'fsim.gravityAngle': [-180, 180, 1, 'Ferro Sim: gravity direction (° from down; tilt)'],
    'fsim.shake': [0, 40, .5, 'Ferro Sim: shake strength (Jitter hit / Shake button, Wh/s²)'],
    'fsim.pushPull': [-30, 30, .5, 'Ferro Sim: pull (+) / push (−) at the force point (Wh/s²)'],
    'fsim.forceRadius': [.08, .6, .01, 'Ferro Sim: reach of swirl / pull / push round the force point (Wh)'],
    'fsim.xsph': [0, .3, .01, 'Ferro Sim: XSPH smoothing (stringier necks)'],
    'fsim.display': [1, 16, 1, 'Ferro Sim: points drawn per simulated particle'],
    'fsim.rate': [120, 960, 60, 'Ferro Sim: simulation steps per second (design: 180 = 3 per 60 fps frame; more = stiffer and steadier, slower)'],
    'fsim.pressureBlur': [0, 1, .01, 'Ferro Sim: pressure from the fine (0) ↔ smooth (1) density (smooth = steadier, softer necks)'],
    'fsim.nearK': [0, 200, 1, 'Ferro Sim: near repulsion k_n (stops particles clumping; fine scale)'],
    'fsim.nearAt': [1, 3, .01, 'Ferro Sim: near repulsion starts at this fine density (ρ/ρ0)'],
    'fsim.ink': [.2, 3, .01, 'Ferro Sim: ink (how black the backlit fluid is)'],
    // 2026-11-28 (v0.19.0, task-1313) . A real time scale:
    // simulated seconds per real second (the substep size never grows; slower = fewer / shorter substeps).
    'fsim.speed': [.1, 1.5, .05, 'Ferro Sim: speed, the fluid\'s time scale (lower = slower, heavier liquid; 1 = v0.18 time)'],
    // A pad / drum-pad / key tap on the Ferro pull bank pulls for at least this long (drum pads send very short notes).
    'fsim.padHold': [0, 2, .05, 'Ferro Sim: a pad tap pulls for at least this long (s; drum pads send very short notes)'],
    'fsim.dots': [0, 1, 1, 'Ferro Sim: show the 16 Ferro pull spots in the window (1 = on)'],
    // 2026-11-28 (v0.20.0, task-1315) . Fingers and pull pads
    // now use their own pull profile (fingerKernel below): strongest right under the finger, falling off slowly, so
    // the NEARER finger always wins and two fingers pull the blob apart (the soft dipole kernel rose up to d/2 = .3 Wh,
    // so a farther finger out-pulled a near one and two fingers squeezed the fluid toward their middle).
    'fsim.fingerPull': [0, 4, .05, 'Ferro Sim: finger / pull-pad strength (× magnet strength; every finger pulls the same)'],
    'fsim.fingerReach': [.05, .5, .01, 'Ferro Sim: finger reach (Wh; how slowly a finger\'s pull fades with distance: bigger = a far finger pulls harder)'],
    'fsim.fingerCore': [.01, .2, .005, 'Ferro Sim: finger grip size (Wh; the pull fades to nothing right under the finger inside this, so the fluid gathers round it instead of being crushed to a point)'],
    'fsim.rings': [0, 1, 1, 'Ferro Sim: show a ring at every pull point (fingers, pads), sized by how hard it pulls (1 = on)'],
    // 2026-12-10 Liquid Globs 3D engine (core/ferro-globs.js, render/ferro-globs.js)
    'fsim.lavaLamp': [0, 1.5, .05, 'Ferro Sim (Globs 3D): lava-lamp buoyancy (0 = heavy suspended ferrofluid, higher = warm rising & cool sinking globs)'],
    'fsim.globBreakup': [0, 1, .02, 'Ferro Sim (Globs 3D): droplet breakup (low = stays one cohesive mass, high = readily necks & pinches into droplets)'],
    'fsim.globGloss': [.2, 1.5, .05, 'Ferro Sim (Globs 3D): liquid 3D gloss & studio sheen']
  }
  Object.assign(C.params, P)
  const PARAM_KEYS = Object.keys(P).map(k => k.slice(5))
  // Simulated particle counts (the GPU state texture is pw × ph). The design starts at 32k (16k–65k).
  const COUNTS = [4096, 8192, 16384, 32768, 65536]
  const DIMS = { 4096: [64, 64], 8192: [128, 64], 16384: [128, 128], 32768: [256, 128], 65536: [256, 256] }
  const GRID = 256
  const MAX_TALL = 2.5   // v0.20.1: the tallest sim domain (sim units; 2.5 × 256 = 640 grid rows)

  // ---- v0.21.0 (2026-11-30, task-1329) Quality: Auto / High / Medium / Low ---------------------------------------------
  // . Measured (tools/fsim-perf-probe.mjs, build doc §0.21.0): his page reported the GPU "ANGLE (Microsoft,
  // Microsoft Basic Render Driver …)", Chrome drawing on the CPU (Direct3D WARP), where 0.20.1 ran 1.3 fps on the PC;
  // and on a real GPU a big desktop canvas (2560 × 1349 at DPR 1.5 = 7.8 megapixels) halved the frame rate. A level caps
  // what a frame costs; it never rewrites his saved settings (count, rate, display stay as he set them):
  //   budget = the canvas backing store's pixel budget (Ferro Sim only; High's 2.4 MP keeps the phone's 0.75 MP and
  //   a 1080p laptop at full sharpness), count / rate / display = caps on fsim.count, fsim.rate, fsim.display, sub = the
  //   most sim substeps a frame (0 = the v0.18 rule, max(6, rate / 30)): a slow frame then runs the fluid in slow
  //   motion instead of piling up more substeps (0.20.1 ran 8 a frame at 1.3 fps: a spiral).
  const QUALITY_IDS = ['auto', 'high', 'medium', 'low']
  const QUALITY_LEVELS = ['high', 'medium', 'low']
  const ENGINES = [{ id: 'classic', name: 'Classic (GPU particle fluid)' }, { id: 'globs', name: 'Liquid Globs 3D (lava-lamp droplets & necks)' }]
  const ENGINE_IDS = ENGINES.map(e => e.id)
  const QUALITY = {
    high: { name: 'High', budget: 2.4e6, count: 65536, rate: 960, display: 16, sub: 0 },
    medium: { name: 'Medium', budget: 1.1e6, count: 16384, rate: 240, display: 2, sub: 2 },
    // Low: one substep a frame (on WARP the substeps are most of the frame: 2 → 1 took it from 14 to 22 fps) at the
    // slider's lowest rate, 120 (at 60 fps and speed .4 one 1/120 s substep is the whole frame, so the fluid keeps its
    // speed on a real GPU; on a software renderer it runs slower than real time instead of crawling).
    low: { name: 'Low', budget: .45e6, count: 8192, rate: 120, display: 1, sub: 1 }
  }
  const QUALITY_CHOICES = [{ id: 'auto', name: 'Auto (steps down by itself when frames stay slow)' }, { id: 'high', name: 'High (as set: the phone\'s full sharpness)' }, { id: 'medium', name: 'Medium (16k particles, softer picture)' }, { id: 'low', name: 'Low (8k particles, for a slow computer)' }]
  // Chrome / Android drawing WebGL on the CPU: WARP ("Microsoft Basic Render Driver"), SwiftShader, Mesa llvmpipe.
  const isSoftwareGpu = name => /basic render|swiftshader|llvmpipe|softpipe|software|\bwarp\b|microsoft basic/i.test(String(name || ''))
  // The level a frame runs at, and what it caps: { level, budget, count, rate, display, sub }.
  function qualityCaps(fs, level) {
    const q = QUALITY[level] || QUALITY.high, count = COUNTS.filter(n => n <= Math.min(fs.count || 32768, q.count)).pop() || COUNTS[0]
    return { level: QUALITY[level] ? level : 'high', budget: q.budget, count, rate: Math.min(Number.isFinite(fs.rate) ? fs.rate : 360, q.rate), display: Math.max(1, Math.min(Number.isFinite(fs.display) ? fs.display : 4, q.display)), sub: q.sub }
  }
  // The canvas backing store's scale (device px per CSS px): the v0.5 rule min(DPR, 1.5), lowered so the canvas stays
  // within `budget` pixels (never below .35: the picture would turn to mush).
  function canvasScale(cssW, cssH, dpr, budget) {
    const s0 = Math.min(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, 1.5), px = Math.max(1, cssW * cssH)
    if (!(budget > 0) || px * s0 * s0 <= budget) return s0
    return Math.max(.35, Math.sqrt(budget / px))
  }
  // Auto: watch the real frame interval; when it stays over SLOW_MS (≈ 36 fps) for HOLD_MS, step down one level. It
  // never steps back up by itself (a 60 Hz screen hides the headroom, and stepping up and down would keep re-seeding the
  // blob); a reload, turning the sim on again or choosing a level starts over. A software GPU starts at Low.
  const AUTO = { slowMs: 28, holdMs: 2500, warmMs: 1200, ignoreMs: 2000 }
  class FsimQuality {
    constructor() { this.reset('high') }
    reset(start = 'high', why = '') { this.level = QUALITY[start] ? start : 'high'; this.ema = 0; this.n = 0; this.slowFor = 0; this.warm = AUTO.warmMs; this.why = why; this.steps = 0; this.lastMs = 0 }
    // dtMs: the real time since the last frame (ms). Returns the new level when it steps down, else null.
    update(dtMs) {
      if (!(dtMs > 0) || dtMs > AUTO.ignoreMs) return null   // a hidden tab, a debugger pause
      this.lastMs = dtMs
      if (this.warm > 0) { this.warm -= dtMs; return null }   // shaders compiling, a fresh blob seeding
      this.n++; this.ema = this.n === 1 ? dtMs : this.ema + (dtMs - this.ema) * (1 - Math.exp(-dtMs / 500))
      if (this.ema > AUTO.slowMs) this.slowFor += dtMs; else this.slowFor = Math.max(0, this.slowFor - 2 * dtMs)
      if (this.slowFor < AUTO.holdMs || this.level === 'low') return null
      const was = this.ema
      this.level = QUALITY_LEVELS[QUALITY_LEVELS.indexOf(this.level) + 1]; this.steps++
      this.why = 'frames took ' + Math.round(was) + ' ms (' + Math.round(1000 / was) + ' fps)'
      this.ema = 0; this.n = 0; this.slowFor = 0; this.warm = AUTO.warmMs
      return this.level
    }
  }

  function fsimDefaults() {
    return {
      on: true, count: 32768,
      density: 2.8, drag: 8, viscosity: 12, tension: .02, cohesion: 9, stiffness: 3, strength: 90, reach: .6, falloff: 0,   // v0.19.0: strength 300 → 90, cohesion 6 → 9 (slower, heavier; build doc §0.19.0)
      holdLevel: .4, holdTime: 1.5, decay: .5, attack: .03, spikes: .5, spacing: .04, fluid: .12,
      m2X: 0, m2Y: -.5, m2Strength: 30, m2Polarity: 1, touchHold: .45, bassDrive: 0,
      swirl: 0, stir: 0, wave: 0, gravityAngle: 0, shake: 18, pushPull: 0, forceRadius: .25, xsph: .1, display: 4, ink: 1, rate: 360, pressureBlur: 0, nearK: 0, nearAt: 1.8,
      speed: SPEED_DEFAULT, padHold: .5, dots: 1, bankBefore: 0,
      fingerPull: 1, fingerReach: .15, fingerCore: .025, rings: 1, container: 'round', obstacles: 'pegs',   // v0.20.0 (build doc §0.20.0)
      quality: 'auto',   // v0.21.0 (task-1329): Auto / High / Medium / Low (QUALITY below)
      engine: 'classic', lavaLamp: .45, globBreakup: .55, globGloss: 1   // 2026-12-10: selectable Liquid Globs 3D engine
    }
  }
  function normalizeFsim(src) {
    const s = fsimDefaults()
    if (!src || typeof src !== 'object') return s
    if (typeof src.on === 'boolean') s.on = src.on
    if (COUNTS.includes(src.count)) s.count = src.count
    // the bank he had before the sim switched to Ferro pull (restored when it goes off); 0 = none
    if (Number.isInteger(src.bankBefore) && src.bankBefore >= 0 && src.bankBefore <= 16) s.bankBefore = src.bankBefore
    if (CONTAINER_IDS.includes(src.container)) s.container = src.container
    if (OBSTACLE_IDS.includes(src.obstacles)) s.obstacles = src.obstacles
    if (QUALITY_IDS.includes(src.quality)) s.quality = src.quality
    if (ENGINE_IDS.includes(src.engine)) s.engine = src.engine
    // numbers are clamped by presets.js's C.params loop
    return s
  }

  // The magnet pulse envelope (design force 6): attack to the peak, a fast relax (.08 s, mine: the design's
  // "yank" phase) down to the hold level, hold for T_h, then exponential decay τ_r.
  function pulseEnv(age, peak, f, hold) {
    if (!(age >= 0)) return 0
    const at = Math.max(.005, f.attack), H = hold != null ? hold : f.holdTime, lvl = clamp(f.holdLevel, 0, 1) * peak
    if (age < at) return peak * age / at
    const a = age - at
    if (a < H) return lvl + (peak - lvl) * Math.exp(-a / .08)
    const atEnd = lvl + (peak - lvl) * Math.exp(-H / .08)
    return atEnd * Math.exp(-(a - H) / Math.max(.05, f.decay))
  }
  // Design force 6: soft dipole-gradient kernel; per unit A·s it peaks at r = d/2 with .2862.
  function softKernel(r, d) { return r * d * d * d * d / Math.pow(r * r + d * d, 2.5) }
  const SOFT_PEAK = .5 / Math.pow(1.25, 2.5)   // softKernel(d/2, d) for any d (= .2862)
  // Eco's option B (physical 1/r⁷): ∝ s² r / (r² + d²)⁴, normalised to the same peak as the soft one so the
  // strength slider means the same pull at the sweet spot (mine).
  function physKernel(r, d) { const pk = (d / Math.sqrt(7)) / Math.pow(8 / 7 * d * d, 4); return SOFT_PEAK * (r / Math.pow(r * r + d * d, 4)) / pk }
  // The magnet acceleration magnitude at distance r (Wh) for strength A and envelope s.
  function magnetAccel(r, A, s, d, falloff) { return falloff >= .5 ? A * s * s * physKernel(r, d) : A * s * softKernel(r, d) }
  // v0.20.0 (task-1315): the finger / pull-pad profile. r/√(r² + c²) rises to ~1 within c = .025 Wh of the finger (no
  // singularity under it), then L / (L + r) fades slowly (L = fsim.fingerReach): it always DECREASES with distance
  // beyond the core, so of two fingers the nearer one wins and the fluid between them is torn toward each. Peak ≈ .66
  // at r ≈ .05; .33 at r = .3 (≈ the soft kernel's peak, so one finger on Round feels about the same); .16 at r = .8
  // (1.5× the soft kernel's .104 there: a finger far from the blob still draws it in).
  const FINGER_CORE = .025
  function fingerKernel(r, L, c = FINGER_CORE) { L = Math.max(.01, L || .15); c = Math.max(.005, c || FINGER_CORE); return r / Math.sqrt(r * r + c * c) * L / (L + r) }

  // ---- v0.20.0 (task-1315): container shapes -------------------------------------------------------------------------
  // . ONE boundary for every container: a signed distance φ(x) in sim units (≤ 0 =
  // free space) = max(container SDF, −obstacle SDFs). Round = the circle r .5 round (.5, .5) (unchanged); Big = a
  // rounded box that fills the free screen (between the top bar and the pads), its LONGER side = 1 sim unit, so the
  // sim keeps its scale and the lab's -1..1 coordinates (= .5 sim) still reach every wall; Obstacles = Big plus a
  // layout of solid shapes. The same φ walls the particles (GPU update), mirrors their density (splat), draws the
  // glass (cloud.js composite) and keeps pad spots, fingers and the spawned blob in free space (here).
  const CONTAINERS = [{ id: 'round', name: 'Round (the round window)' }, { id: 'big', name: 'Big (a rounded rectangle that fills the screen)' }, { id: 'obstacles', name: 'Obstacles (Big with shapes inside)' }]
  const OBSTACLES = [{ id: 'pegs', name: 'Pegs (a staggered grid of round pegs)' }, { id: 'bars', name: 'Bars (three slanted shelves)' }, { id: 'mixed', name: 'Mixed (a circle, a triangle and a square)' }]
  const CONTAINER_IDS = CONTAINERS.map(c => c.id), OBSTACLE_IDS = OBSTACLES.map(o => o.id)
  const MAX_OBS = 8, GEO_FLOATS = 4 + MAX_OBS * 8   // uCt (kind, bx, by, corner) + uOb[16] (two vec4 an obstacle)
  // Obstacle layouts in box-normalised units (u, v ∈ -1..1 across the box); sizes in units of min(bx, by).
  // c = circle (u, v, r) · b = rotated rounded box (u, v, half w, half h, angle °) · t = triangle (3 corners u, v).
  const LAYOUTS = {
    pegs: [['c', -.55, .05, .17], ['c', 0, .05, .17], ['c', .55, .05, .17], ['c', -.27, -.32, .17], ['c', .27, -.32, .17], ['c', -.55, -.68, .15], ['c', 0, -.68, .15], ['c', .55, -.68, .15]],
    // (0.20.0: each shelf stops ≥ 12 % of the box short of the side wall, so the fluid can pour past its end; touching
    // the wall made a wedge where one projection pushed particles into the other surface: the GPU probe caught 109)
    bars: [['b', -.3, .12, .55, .07, -16], ['b', .32, -.3, .55, .07, 18], ['b', -.25, -.72, .45, .07, -8]],
    mixed: [['c', -.45, .02, .3], ['t', .2, -.05, .75, -.12, .45, .32], ['b', -.08, -.6, .24, .24, 20]]
  }
  function ferroLayout(aspect, top, bottom) {
    if (C.ferroWindowLayout) return C.ferroWindowLayout(aspect, top, bottom)
    return require('./ferro.js').ferroWindowLayout(aspect, top, bottom)
  }
  // The container for a screen of `aspect` (width / height) and the free strip top..bottom (shares of the height
  // from the top; ferroView). Returns { kind, layout: { cy, r } (the camera fit: sim .5 ↔ r screen-height NDC units,
  // the box centre at cy), bx, by (half sizes, sim), rc (corner radius), obs: [shapes in sim units], ex, ey (the
  // box's half sizes in the lab's -1..1 units), key }.
  function geometry(container, obstacles, aspect, top = 0, bottom = 1) {
    const kind = CONTAINER_IDS.includes(container) ? container : 'round'
    aspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1
    if (kind === 'round') { const lay = ferroLayout(aspect, top, bottom); return { kind, layout: { cy: lay.cy, r: lay.r }, bx: .5, by: .5, rc: .5, obs: [], ex: 1, ey: 1, key: 'round', area: Math.PI * .25, fluidArea: Math.PI * .25, grid: gridFor(.5, .5) } }
    const t = clamp(Number.isFinite(+top) ? +top : 0, 0, .8), b = clamp(Number.isFinite(+bottom) ? +bottom : 1, t + .1, 1)
    const yTop = 1 - 2 * t, yBot = 1 - 2 * b, m = .05 * Math.min(1, aspect)   // a margin of 2.5 % of the short side
    const W = Math.max(.1, aspect - m), Hh = Math.max(.1, (yTop - yBot) / 2 - m)
    // v0.20.1 (task-1328): 1 sim unit = the box's WIDTH (it was its LONGER side). A box wider than tall is unchanged;
    // a TALL box (portrait full screen) no longer squeezes into the unit square and gets magnified ~2.2× on screen
    // (the 256-cell grid, the particle spacing and every smoothing length with it:  fluid, 2026-11-30).
    // It gets a taller sim domain instead (fsimGrid: more grid rows), so the fluid keeps the normal view's scale.
    // Capped at FSIM_MAX_TALL sim units tall (then the unit grows past the width, a little coarser).
    const r = Math.max(W, Hh / MAX_TALL), bx = .5 * W / r, by = .5 * Hh / r, s = Math.min(bx, by)
    const lay = { cy: (yTop + yBot) / 2, r }
    const obs = []
    if (kind === 'obstacles') for (const o of LAYOUTS[OBSTACLE_IDS.includes(obstacles) ? obstacles : 'pegs']) {
      const P = (u, v) => [.5 + u * bx, .5 + v * by]
      if (o[0] === 'c') { const c = P(o[1], o[2]); obs.push({ t: 'c', x: c[0], y: c[1], r: o[3] * s }) }
      else if (o[0] === 'b') { const c = P(o[1], o[2]); obs.push({ t: 'b', x: c[0], y: c[1], hw: o[3] * bx, hh: Math.max(.022, o[4] * s), a: o[5] * Math.PI / 180 }) }
      else { const a = P(o[1], o[2]), q = P(o[3], o[4]), c = P(o[5], o[6]); obs.push({ t: 't', p: [a, q, c] }) }
    }
    const rc = Math.min(.06, s * .5)
    // free area (sim units²): the box minus its rounded corners minus the obstacles; fsim.fluid is a share of it
    let area = 4 * bx * by - (4 - Math.PI) * rc * rc
    for (const o of obs) area -= o.t === 'c' ? Math.PI * o.r * o.r : o.t === 'b' ? 4 * o.hw * o.hh : Math.abs((o.p[1][0] - o.p[0][0]) * (o.p[2][1] - o.p[0][1]) - (o.p[2][0] - o.p[0][0]) * (o.p[1][1] - o.p[0][1])) / 2
    area = Math.max(.05, area)
    // fluidArea: what fsim.fluid is a share of (the blob's size, rho0). The free area, but at most one square sim unit
    // (a box wider than tall never reaches it, so it is unchanged): a tall box gets a little more fluid than the
    // normal view's box, not 3× more spread over the same particles (which would make it coarse again).
    return { kind, layout: lay, bx, by, rc, obs, ex: bx * 2, ey: by * 2, area, fluidArea: Math.min(area, 1), grid: gridFor(bx, by), key: [kind, kind === 'obstacles' ? obstacles : '', bx.toFixed(4), by.toFixed(4)].join(':') }
  }
  // v0.20.1 The sim domain and its density grid for a container: x 0..max(1, 2bx), y centred on .5, max(1, 2by) tall;
  // cells stay 1/256 sim unit (all the GPU's smoothing lengths are in cells), rows rounded up to a multiple of 8.
  // { dims: [cols, rows], origin: [x0, y0] (sim coords of the grid's corner) }. Round / a box ≤ 1 unit: 256², (0, 0).
  function gridFor(bx, by) {
    const dx = Math.max(1, 2 * (bx || .5)), dy = Math.max(1, 2 * (by || .5))
    const cols = Math.ceil(GRID * dx / 8) * 8, rows = Math.ceil(GRID * dy / 8) * 8
    return { dims: [cols, rows], origin: [.5 - cols / GRID / 2, .5 - rows / GRID / 2] }
  }
  function fsimGrid(g) { return g && g.grid ? g.grid : { dims: [GRID, GRID], origin: [0, 0] } }
  function sdBox(px, py, hx, hy, rr) { const qx = Math.abs(px) - hx + rr, qy = Math.abs(py) - hy + rr; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr }
  function sdTri(px, py, p) {
    // Inigo Quilez's triangle SDF
    const [a, b, c] = p, e0 = [b[0] - a[0], b[1] - a[1]], e1 = [c[0] - b[0], c[1] - b[1]], e2 = [a[0] - c[0], a[1] - c[1]]
    const v0 = [px - a[0], py - a[1]], v1 = [px - b[0], py - b[1]], v2 = [px - c[0], py - c[1]]
    const pq = (v, e) => { const h = clamp((v[0] * e[0] + v[1] * e[1]) / (e[0] * e[0] + e[1] * e[1]), 0, 1); return [v[0] - e[0] * h, v[1] - e[1] * h] }
    const q0 = pq(v0, e0), q1 = pq(v1, e1), q2 = pq(v2, e2), sg = Math.sign(e0[0] * e2[1] - e0[1] * e2[0])
    const d0 = [q0[0] * q0[0] + q0[1] * q0[1], sg * (v0[0] * e0[1] - v0[1] * e0[0])], d1 = [q1[0] * q1[0] + q1[1] * q1[1], sg * (v1[0] * e1[1] - v1[1] * e1[0])], d2 = [q2[0] * q2[0] + q2[1] * q2[1], sg * (v2[0] * e2[1] - v2[1] * e2[0])]
    const dd = Math.min(d0[0], d1[0], d2[0]), ss = Math.min(d0[1], d1[1], d2[1])
    return -Math.sqrt(dd) * Math.sign(ss)
  }
  function sdObstacle(o, x, y) {
    if (o.t === 'c') return Math.hypot(x - o.x, y - o.y) - o.r
    if (o.t === 'b') { const dx = x - o.x, dy = y - o.y, ca = Math.cos(o.a), sa = Math.sin(o.a); return sdBox(dx * ca + dy * sa, -dx * sa + dy * ca, o.hw, o.hh, Math.min(.012, o.hh * .5)) }
    return sdTri(x, y, o.p)
  }
  function sdContainer(g, x, y) { return g.kind === 'round' ? Math.hypot(x - .5, y - .5) - .5 : sdBox(x - .5, y - .5, g.bx, g.by, g.rc) }
  // φ: ≤ 0 in free space (inside the container, outside every obstacle); its magnitude ≈ the distance to the boundary.
  function sdf(g, x, y) { let d = sdContainer(g || ROUND, x, y); if (g) for (const o of g.obs) d = Math.max(d, -sdObstacle(o, x, y)); return d }
  function sdfGrad(g, x, y, e = 1e-3) { const gx = sdf(g, x + e, y) - sdf(g, x - e, y), gy = sdf(g, x, y + e) - sdf(g, x, y - e), l = Math.hypot(gx, gy) || 1; return [gx / l, gy / l] }
  // Move a sim point into free space with at least `margin` clearance (a few projection steps along −∇φ).
  function pushFree(g, x, y, margin = 0) {
    for (let i = 0; i < 24; i++) { const d = sdf(g, x, y) + margin; if (d <= 0) break; const n = sdfGrad(g, x, y); x -= n[0] * (d + 1e-4); y -= n[1] * (d + 1e-4) }
    return [x, y]
  }
  const ROUND = { kind: 'round', bx: .5, by: .5, rc: .5, obs: [], ex: 1, ey: 1, key: 'round', area: Math.PI * .25, fluidArea: Math.PI * .25, layout: { cy: 0, r: .9 } }
  // The GPU pack: uCt = (kind 0 round / 1 box, bx, by, corner), then per obstacle two vec4:
  // circle (0, x, y, r)(0) · box (1, x, y, angle)(hw, hh, round, 0) · triangle (2, ax, ay, bx)(by, cx, cy, 0); type −1 = none.
  function geoPack(g, out) {
    out = out || new Float32Array(GEO_FLOATS); out.fill(0); g = g || ROUND
    out.set([g.kind === 'round' ? 0 : 1, g.bx, g.by, g.rc], 0)
    for (let i = 0; i < MAX_OBS; i++) {
      const o = g.obs[i], k = 4 + i * 8
      if (!o) { out[k] = -1; continue }
      if (o.t === 'c') out.set([0, o.x, o.y, o.r], k)
      else if (o.t === 'b') out.set([1, o.x, o.y, o.a, o.hw, o.hh, Math.min(.012, o.hh * .5), 0], k)
      else out.set([2, o.p[0][0], o.p[0][1], o.p[1][0], o.p[1][1], o.p[2][0], o.p[2][1], 0], k)
    }
    return out
  }
  // The fresh blob: `n` positions in a disc of the fluid's area, centred a little above the middle (Round: (.5, .62),
  // as before), every one in free space (rejection; a sample that lands in an obstacle or the wall is drawn again,
  // then pushed free). Shared by the GPU seed and the tests.
  function seedPositions(n, fluid, g, seed = 12345) {
    g = g || ROUND
    const R = Math.sqrt(Math.max(.01, fluid) * fluidArea(g) / Math.PI), cx = .5, cy = .5 + .24 * g.by
    let a = seed | 0
    const rnd = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 }
    const out = new Float32Array(n * 2)
    for (let i = 0; i < n; i++) {
      let x = .5, y = .5, ok = false
      for (let k = 0; k < 24 && !ok; k++) { const r = R * Math.sqrt(rnd()) * (1 + k * .08), t = rnd() * Math.PI * 2; x = cx + Math.cos(t) * r; y = cy + Math.sin(t) * r; ok = sdf(g, x, y) < -.008 }
      if (!ok) [x, y] = pushFree(g, x, y, .008)
      out[i * 2] = x; out[i * 2 + 1] = y
    }
    return out
  }
  // Lab magnet coordinates (-1..1 of the window radius) ↔ sim coordinates (Wh, window = circle r .5 round .5, .5).
  // v0.20.0: with a container g the point is kept inside it (Big's corners reach past the unit circle); without one,
  // the round window as before.
  // (v0.20.1: lab coordinates reach ±ex, ±ey: a tall box's ends sit past ±1, at ±2by.)
  function toSim(mx, my, g) {
    const [ex, ey] = extOf(g)
    let x = clamp(mx, -ex, ex), y = clamp(my, -ey, ey)
    if (g && g.kind !== 'round') { const q = [.5 + x * .5, .5 + y * .5]; return sdContainer(g, q[0], q[1]) > -.004 ? pushFreeC(g, q[0], q[1]) : q }
    const d = Math.hypot(x, y); if (d > 1) { x /= d; y /= d } return [.5 + x * .5, .5 + y * .5]
  }
  // The lab-unit half sizes a point may take in container g (Round and boxes ≤ 1 unit: 1, 1; a tall box: up to 2by).
  function extOf(g) { return g && g.kind !== 'round' ? [Math.max(1, g.ex || 1), Math.max(1, g.ey || 1)] : [1, 1] }
  function fluidArea(g) { return g ? g.fluidArea || Math.min(g.area || Math.PI * .25, 1) : Math.PI * .25 }
  function pushFreeC(g, x, y) { for (let i = 0; i < 8; i++) { const d = sdContainer(g, x, y) + .004; if (d <= 0) break; const e = 1e-3, gx = sdContainer(g, x + e, y) - sdContainer(g, x - e, y), gy = sdContainer(g, x, y + e) - sdContainer(g, x, y - e), l = Math.hypot(gx, gy) || 1; x -= gx / l * (d + 1e-4); y -= gy / l * (d + 1e-4) } return [x, y] }
  // v0.20.0: area = the container's free area (sim units²; Round = π/4, as before): fsim.fluid stays "the share of
  // the container the fluid fills", so the blob keeps its share of a Big or Obstacles container.
  function rho0(count, fluid, area = Math.PI * .25) { return count / (clamp(fluid, .01, 1) * area * GRID * GRID) }
  // Stream function of the stirring current (a few drifting sines; its curl is divergence-free).
  // A Shake: the container jolts side to side, ~8 Hz, decaying over .35 s, in a random direction per hit.
  function shakeAccel(age, amp, angle) { if (!(age >= 0) || age > 1.2) return [0, 0]; const e = Math.exp(-age / .35) * Math.sin(2 * Math.PI * 8 * age) * amp; return [Math.cos(angle) * e, Math.sin(angle) * e] }

  function rng(seed) { let a = seed >>> 0; return () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 } }

  // Which lab effects trigger which force while Ferro Sim is on (their envelope is the force's level; the
  // Effect spot localises them). id → force.
  const EFFECT_FORCES = { spin: 'swirl', vortex: 'swirl', twist: 'swirl', wobble: 'stir', ripple: 'stir', shock: 'wave', jitter: 'shake', glitch: 'shake', implode: 'pull', scatter: 'push', explode: 'push', rain: 'down', squash: 'down', stretch: 'up' }
  const FORCES = [
    { id: 'swirl', name: 'Swirl: a rotating field round the force point (Spin kick, Vortex, Twist)' },
    { id: 'stir', name: 'Stir: a curl-noise current in the carrier (Wobble, Ripple)' },
    { id: 'wave', name: 'Pressure wave: rings from the force point (Shockwave; 🎤 bass)' },
    { id: 'shake', name: 'Shake: the cell jolts (Jitter, Glitch, the Shake button)' },
    { id: 'pull', name: 'Pull to the force point (Implode)' },
    { id: 'push', name: 'Push from the force point (Scatter, Supernova)' },
    { id: 'flip', name: 'Gravity flip: the fluid "falls" up (the Flip button; Stretch lifts, Rain / Squash press down)' }
  ]

  // ---- v0.19.0 (2026-11-28, task-1313): pull points, the Ferro pull spots, the Ferro FX effects -----------------
  // . Every finger, pad spot and Ferro FX force is a POINT:
  // a magnet at a place (lab coords -1..1 of the window) with a signed strength and its own envelope. The GPU
  // takes the 8 strongest each frame (uniform vec4 uMg[8]: sim x, y, signed A·s, s), beside magnets 1 and 2.
  const MAX_POINTS = 8, MAG_FLOATS = MAX_POINTS * 4
  // The 16 Ferro pull spots: a 4 × 4 grid like the pads (pad 0 = bottom-left), fitted inside the window so the
  // corners (√2 · .56 = .79 of the radius) stay where the fluid can reach them.
  const PULL_GRID = .56
  // v0.20.0: with a container g, the grid spans 75 % of the box each way, and a spot that would sit in (or within
  // .03 Wh of) an obstacle is moved to the nearest free place, so every pad tugs where the fluid can go.
  function padSpot(i, g) {
    i = Math.max(0, Math.min(15, Math.floor(i))); const col = i % 4, row = Math.floor(i / 4)
    if (!g || g.kind === 'round') return { x: (col - 1.5) / 1.5 * PULL_GRID, y: (row - 1.5) / 1.5 * PULL_GRID }
    let x = .5 + (col - 1.5) / 1.5 * .75 * g.bx, y = .5 + (row - 1.5) / 1.5 * .75 * g.by
    if (g.obs.length) [x, y] = pushFree(g, x, y, .03)
    return { x: (x - .5) * 2, y: (y - .5) * 2 }
  }
  const ROW_WORDS = ['bottom', 'lower', 'upper', 'top'], COL_WORDS = ['left', 'mid-left', 'mid-right', 'right']
  function padSpotLabel(i) {
    const col = i % 4, row = Math.floor(i / 4), h = col === 0 ? -1 : col === 3 ? 1 : 0, v = row === 0 ? -1 : row === 3 ? 1 : 0
    const arrow = { '-1,1': '↖', '0,1': '↑', '1,1': '↗', '-1,0': '←', '0,0': '•', '1,0': '→', '-1,-1': '↙', '0,-1': '↓', '1,-1': '↘' }[h + ',' + v]
    return { short: arrow, name: ROW_WORDS[row] + ' ' + COL_WORDS[col] }
  }
  // The Ferro FX bank (keymap.js FERRO_FX_ORDER = pad order): short label, name, what it does.
  const FX = {
    'ffx-push': ['Push', 'Push', 'Shoves the fluid away from a spot (the window centre, or your finger while one is down)'],
    'ffx-spikes': ['Spikes', 'Spikes', 'A field burst: the whole surface bristles, then settles'],
    'ffx-spikes-soft': ['Spikes ·', 'Soft spikes', 'A gentle bristle'],
    'ffx-letgo': ['Let go', 'Let go', 'Every magnet and held force drops at once; the fluid relaxes back to one blob'],
    'ffx-split-lr': ['Split ↔', 'Split left / right', 'Two magnets left and right tear the blob in two'],
    'ffx-split-ud': ['Split ↕', 'Split up / down', 'Two magnets top and bottom tear the blob in two'],
    'ffx-orbit-cw': ['Orbit ↻', 'Orbit clockwise', 'A magnet travels once round the window (one bar) dragging the fluid round'],
    'ffx-orbit-ccw': ['Orbit ↺', 'Orbit counter-clockwise', 'The same orbit the other way'],
    'ffx-squeeze': ['Squeeze', 'Push from the edges', 'Pushes in from all four edges: the fluid is squeezed to the middle'],
    'ffx-swirl': ['Swirl', 'Swirl', 'A rotating field spins the fluid'],
    'ffx-stir': ['Stir', 'Carrier stir', 'Stirs the liquid around it (a curl-noise current)'],
    'ffx-shake': ['Shake', 'Shake', 'The cell jolts'],
    'ffx-pulse1': ['Mag 1', 'Pulse magnet 1', 'Pulses magnet 1 (where you last dragged)'],
    'ffx-pulse2': ['Mag 2', 'Pulse magnet 2', 'Pulses magnet 2'],
    'ffx-flip': ['Flip', 'Gravity flip', 'The fluid "falls" up (again = back down)'],
    'ffx-fresh': ['Fresh', 'Fresh blob', 'A new round blob']
  }
  // Tuning per effect (gain = × fsim.strength; hold = the shortest pull in s). Recorded in the build doc §0.19.0.
  const FX_TUNE = { push: { gain: 1, hold: .45 }, squeeze: { gain: 1.1, hold: .7 }, split: { gain: 1.25, hold: 1.1, at: .82 }, orbit: { gain: 1.3, r: .62 }, spikes: { boost: 6, add: 1.2, floor: 1, decay: 1.2 }, swirl: { omega: 26, decay: 1.4 }, stir: { amp: .3, decay: 1.6 }, letGo: { relax: 2.5 } }
  function fxInfo(id) { if (/^fpull-\d+$/.test(id)) { const i = +id.slice(6), l = padSpotLabel(i); return { id, short: l.short, name: 'Pull ' + l.name, description: 'Pulls the fluid toward the ' + l.name + ' spot' } } const f = FX[id]; return f ? { id, short: f[0], name: f[1], description: f[2] } : null }
  // A simple decaying envelope (attack .04 s, then exp decay) for the kick lists.
  function kickEnv(age, a, decay) { if (!(age >= 0)) return 0; if (age < .04) return a * age / .04; return a * Math.exp(-(age - .04) / Math.max(.05, decay)) }

  class FerroSim {
    constructor(seed = 5) { this.seed = seed; this.reset() }
    reset() {
      this.time = 0; this.simTime = 0; this.simDt = 0; this.speed = 1; this.m1 = []; this.m2 = []; this.shakes = []; this.s1 = 0; this.s2 = 0
      this.flip = 0; this.flipTarget = 0; this.bass = 0; this.high = 0; this.holding = 0; this.holdBlock = false; this.rand = rng(this.seed)
      this.mag1 = [.25, .9]; this.mag2 = [.5, .25]; this.centre = [.5, .5]; this.resetPending = true
      this.pts = new Map(); this.seq = 0; this.spk = []; this.swirls = []; this.stirs = []; this.relaxAt = -10; this.spikeBurst = 0
      this.geo = this.geo || null; this.kicked = 0   // v0.20.0: the container (core geometry; null = Round) and beat kicks sent to fingers
      this.letGoKeys = new Set()   // v0.21.0: the Let go pads / keys / Eco holds now down (held Let go)
    }
    // A pulse now. strength 0..1.5 = the peak; accent = fire the SECOND magnet (the design's ~2.2 s event)
    // at x, y if given; hold (s) overrides T_h for this pulse.
    pulse(strength = 1, opts = {}) {
      const p = { t: this.time, a: clamp(strength, 0, 1.5), hold: Number.isFinite(opts.hold) ? clamp(opts.hold, 0, 4) : null }
      // v0.20.0 (task-1315): while fingers are down, magnet 1's kick goes to EVERY held finger equally (before, magnet 1
      // sat under the first finger and the beat kept it on at the hold level, so finger 1 pulled about twice as hard as
      // finger 2 and the blob followed finger 1: measured, build doc §0.20.0).
      if (!opts.accent && !opts.magnet1) { const fs = this._fingers(); if (fs.length) { for (const f of fs) { f.kicks = (f.kicks || []).filter(k => this.time - k.t < 3); f.kicks.push({ t: this.time, a: p.a }) } this.kicked++; return p } }
      // (x, y move the second magnet only when placed on purpose: opts.place, from ⚡ / Eco / the render tool; the
      // Ferrofluid accent place is the bead model's and is not used here)
      if (opts.accent) { if (opts.place && Number.isFinite(opts.x) && Number.isFinite(opts.y)) this.m2Pos = [opts.x, opts.y]; this.m2.push(p); if (this.m2.length > 8) this.m2.shift() }
      else { this.m1.push(p); if (this.m1.length > 8) this.m1.shift() }
      return p
    }
    shake(strength = 1) { this.shakes.push({ t: this.time, a: clamp(strength, 0, 1.5), ang: this.rand() * Math.PI * 2 }); if (this.shakes.length > 6) this.shakes.shift() }
    flipGravity() { this.flipTarget = this.flipTarget > .5 ? 0 : 1; return this.flipTarget }
    // ---- points (v0.19.0) ----
    // press: a pull (sign +1) or push (-1) point at x, y (lab -1..1) with peak a (0..1.5). opts: { sign, gain,
    // hold: true = held until lift(id) (a finger, a pad, a key), minHold (s, the shortest pull once lifted),
    // kind ('touch' | 'pad' | 'fx'), path: t ↦ [x, y] (an orbit), level: the held level (share of the peak) }.
    press(id, x, y, a = 1, opts = {}) {
      id = id == null ? 'p' + (++this.seq) : String(id)
      const old = this.pts.get(id)
      const [ex, ey] = extOf(this.geo)
      const p = { id, x: clamp(+x || 0, -ex, ex), y: clamp(+y || 0, -ey, ey), a: clamp(a, 0, 1.5), sign: opts.sign < 0 ? -1 : 1, gain: Number.isFinite(opts.gain) ? opts.gain : 1, kind: opts.kind || 'pad',
        t0: this.time, held: opts.hold !== false, rel: opts.hold === false ? this.time : Infinity, minHold: Math.max(0, +opts.minHold || 0), path: opts.path || null, level: Number.isFinite(opts.level) ? clamp(opts.level, 0, 1) : null, s: 0 }
      if (old && old.held && opts.retrigger !== true) { old.x = p.x; old.y = p.y; return old }
      this.pts.set(id, p); return p
    }
    move(id, x, y) { const p = this.pts.get(String(id)); if (!p) return false; const [ex, ey] = extOf(this.geo); p.x = clamp(+x || 0, -ex, ex); p.y = clamp(+y || 0, -ey, ey); return true }
    // lift: the point's pull lets go (after its minimum hold), fading with the release envelope (fsim.decay).
    lift(id) { const p = this.pts.get(String(id)); if (!p || !p.held) return false; p.held = false; p.rel = this.time; return true }
    // lift every point whose id is `prefix` or starts with `prefix:` (Squeeze and Split are 4 / 2 points under one key)
    liftPrefix(prefix) { if (this.letGoKeys && this.letGoKeys.has(String(prefix))) { this.letGoRelease(prefix); return true } let n = 0; for (const p of this.pts.values()) if ((p.id === prefix || p.id.startsWith(prefix + ':')) && p.held) { p.held = false; p.rel = this.time; n++ } return n > 0 }
    liftAll(kind) { let n = 0; for (const p of this.pts.values()) if ((!kind || p.kind === kind) && p.held) { p.held = false; p.rel = this.time; n++ } return n }
    // The envelope of a point at the controller's time: attack, a quick relax from the peak to the held level,
    // held until it is lifted (but at least minHold), then exponential decay.
    _ptEnv(p, f) {
      const at = Math.max(.005, f.attack), lvl = p.level != null ? p.level : clamp(f.touchHold, 0, 1)
      const held = age => age < at ? p.a * age / at : p.a * (lvl + (1 - lvl) * Math.exp(-(age - at) / .12))
      const end = p.held ? Infinity : Math.max(p.rel, p.t0 + p.minHold), age = this.time - p.t0
      let kick = 0; if (p.kicks) for (const k of p.kicks) kick += kickEnv(this.time - k.t, k.a * (1 - lvl), .35)
      if (this.time < end) return held(age) + kick
      return held(end - p.t0) * Math.exp(-(this.time - end) / Math.max(.05, f.decay))
    }
    activePoints() { return Array.from(this.pts.values()).filter(p => p.s > .004) }
    // The magnet pack the GPU reads beside the 48 uniforms: the 8 strongest points, vec4 (sim x, y, signed A·s, s).
    // v0.20.0: kinds (optional, 8 floats, same order) = the pull profile of each: fsim.fingerReach for a finger or a
    // pull pad (fingerKernel; strength × fsim.fingerPull), 0 for the Ferro FX points (the soft dipole kernel, as 0.19.0).
    magnets(f, out, kinds) {
      out = out || new Float32Array(MAG_FLOATS); out.fill(0); if (kinds) kinds.fill(0)
      const fp = Number.isFinite(f.fingerPull) ? f.fingerPull : 1, L = Number.isFinite(f.fingerReach) ? f.fingerReach : .15
      const fin = p => p.kind === 'touch' || p.kind === 'pad'
      const list = Array.from(this.pts.values()).filter(p => p.s > .004).sort((a, b) => b.s * b.gain * (fin(b) ? fp : 1) - a.s * a.gain * (fin(a) ? fp : 1)).slice(0, MAX_POINTS)
      list.forEach((p, k) => { const q = toSim(p.x, p.y, this.geo); out.set([q[0], q[1], p.sign * f.strength * p.gain * p.s * (fin(p) ? fp : 1), p.s], k * 4); if (kinds) kinds[k] = fin(p) ? L : 0 })
      if (kinds) {
        kinds.core = Number.isFinite(f.fingerCore) ? f.fingerCore : FINGER_CORE
        // The CPU Globs solver needs touch velocities in the same order as the
        // sorted magnets. Keep the packed floats for Classic and pads unchanged.
        if (f.engine === 'globs') {
          const motion = kinds.motion || (kinds.motion = [])
          motion.length = list.length
          for (let k = 0; k < list.length; k++) motion[k] = list[k].held ? list[k].stroke : null
        } else if (kinds.motion) kinds.motion.length = 0
      }
      return out
    }
    // The lab-unit half sizes of the container (Round: 1, 1).
    _ext() { const g = this.geo; return g && g.kind !== 'round' ? [g.ex, g.ey] : [1, 1] }
    // ---- Ferro FX (v0.19.0). Each returns the point(s) it made; held = a pad still down (lift it with its key). ----
    _fingers() { const out = []; for (const p of this.pts.values()) if (p.kind === 'touch' && p.held) out.push(p); return out }
    // The newest held finger, if any (Push pushes from there).
    _finger() { let best = null; for (const p of this.pts.values()) if (p.kind === 'touch' && p.held && (!best || p.t0 > best.t0)) best = p; return best }
    push(a = 1, opts = {}) {
      const fg = this._finger(), x = Number.isFinite(opts.x) ? opts.x : fg ? fg.x : 0, y = Number.isFinite(opts.y) ? opts.y : fg ? fg.y : 0
      return this.press(opts.key || null, x, y, a, { sign: -1, gain: FX_TUNE.push.gain, hold: !!opts.hold, minHold: Math.max(FX_TUNE.push.hold, opts.minHold || 0), kind: 'fx', level: .6, retrigger: true })
    }
    squeeze(a = 1, opts = {}) {
      const k = opts.key || 'sq' + (++this.seq)
      const [ex, ey] = this._ext()
      return [[.95 * ex, 0], [-.95 * ex, 0], [0, .95 * ey], [0, -.95 * ey]].map(([x, y], i) => this.press(k + ':' + i, x, y, a, { sign: -1, gain: FX_TUNE.squeeze.gain, hold: !!opts.hold, minHold: Math.max(FX_TUNE.squeeze.hold, opts.minHold || 0), kind: 'fx', level: .75, retrigger: true }))
    }
    split(axis = 'lr', a = 1, opts = {}) {
      const k = opts.key || 'sp' + (++this.seq), d = FX_TUNE.split.at, [ex, ey] = this._ext(), pts = axis === 'ud' ? [[0, d * ey], [0, -d * ey]] : [[d * ex, 0], [-d * ex, 0]]
      return pts.map(([x, y], i) => this.press(k + ':' + i, x, y, a, { gain: FX_TUNE.split.gain, hold: !!opts.hold, minHold: Math.max(FX_TUNE.split.hold, opts.minHold || 0), kind: 'fx', level: .8, retrigger: true }))
    }
    // One trip round the window in `period` s (one bar at the lab BPM), starting below the centre (where gravity
    // keeps the fluid), or at magnet 1 when it is on.
    orbit(dir = 1, a = 1, opts = {}) {
      const bpm = Number.isFinite(opts.bpm) && opts.bpm > 20 ? opts.bpm : 0, period = Number.isFinite(opts.period) ? opts.period : bpm ? 4 * 60 / bpm : 2
      const m = this.s1 > .05 ? [(this.mag1[0] - .5) * 2, (this.mag1[1] - .5) * 2] : [0, -1], th0 = Math.atan2(m[1], m[0]), R = FX_TUNE.orbit.r, t0 = this.time, sg = dir < 0 ? 1 : -1, [ex, ey] = this._ext()
      const path = t => { const k = clamp((t - t0) / period, 0, 1), th = th0 + sg * 2 * Math.PI * k; return [Math.cos(th) * R * ex, Math.sin(th) * R * ey] }
      const p0 = path(t0)
      return this.press(opts.key || null, p0[0], p0[1], a, { gain: FX_TUNE.orbit.gain, hold: false, minHold: period, kind: 'fx', level: .85, path, retrigger: true })
    }
    spikes(a = 1) { this.spk.push({ t: this.time, a: clamp(a, 0, 1.5) }); if (this.spk.length > 6) this.spk.shift() }
    swirlKick(dir = 1, a = 1) { this.swirls.push({ t: this.time, a: clamp(a, 0, 1.5) * (dir < 0 ? -1 : 1) }); if (this.swirls.length > 6) this.swirls.shift() }
    stirKick(a = 1) { this.stirs.push({ t: this.time, a: clamp(a, 0, 1.5) }); if (this.stirs.length > 6) this.stirs.shift() }
    // Let go: every magnet, point and held force drops at once (a finger still down stays let go until it lifts),
    // gravity back down, and a short relax (more drag and cohesion) so it settles into one blob.
    // v0.21.0 (task-1329) . key = a held Let go (a pad, key, MIDI pad or Eco's fsim.letGoHold): while
    // any key is down everything stays dropped (step() drops whatever a pad, finger, beat or effect adds; relax stays 1);
    // letGoRelease(key) of the last one starts the relax (FX_TUNE.letGo.relax s), so a quick tap is the old one-shot.
    letGo(key = null) {
      this._drop(); this.relaxAt = this.time
      if (key != null) this.letGoKeys.add(String(key))
      return true
    }
    _drop() {
      this.pts.clear(); this.m1 = []; this.m2 = []; this.m2Pos = null; this.shakes = []; this.spk = []; this.swirls = []; this.stirs = []
      this.holding = 0; this.holdBlock = true; this.s1 = 0; this.s2 = 0; this.flipTarget = 0; this.spikeBurst = 0
    }
    letGoRelease(key) { if (!this.letGoKeys.delete(String(key))) return false; if (!this.letGoKeys.size) this.relaxAt = this.time; return true }
    letGoReleaseAll() { const n = this.letGoKeys.size; if (n) { this.letGoKeys.clear(); this.relaxAt = this.time } return n > 0 }
    letGoHeld() { return this.letGoKeys.size > 0 }
    // hold: 0..1, a finger / pinch holding the magnet on (× fsim.touchHold); audio: { bass, high } 0..1.
    _env(list, f) { let s = 0; for (const p of list) s = Math.max(s, pulseEnv(this.time - p.t, p.a, f, p.hold)); return s }
    // Advance the controller by dt real seconds (the GPU integrates the particles over simDt = dt × fsim.speed).
    // f = state.fsim, fe = state.ferro (magnet place), ctx = { hold, audio, fx: {force: level}, tiltAngle, spot }.
    // The envelopes (pulses, pads, fingers, orbit) run in real time: they follow the music and the hands.
    step(dt, f, fe, ctx = {}) {
      dt = clamp(dt, 0, .1); this.time += dt
      // v0.21.0 a held Let go: whatever arrived since the last frame (a pad, a finger, a beat pulse, an effect) drops too
      const lg = this.letGoKeys.size > 0
      if (lg) { this._drop(); this.relaxAt = this.time }
      this.speed = Number.isFinite(f.speed) ? clamp(f.speed, .05, 2) : 1; this.simDt = dt * this.speed; this.simTime += this.simDt
      const drop = l => l.filter(p => this.time - p.t < 12)
      this.m1 = drop(this.m1); this.m2 = drop(this.m2); this.shakes = this.shakes.filter(s => this.time - s.t < 1.2)
      this.spk = this.spk.filter(s => this.time - s.t < 8); this.swirls = this.swirls.filter(s => this.time - s.t < 10); this.stirs = this.stirs.filter(s => this.time - s.t < 10)
      const au = ctx.audio || null, k = 1 - Math.exp(-dt / .05)
      this.bass += ((au ? au.bass || 0 : 0) - this.bass) * k; this.high += ((au ? au.high || 0 : 0) - this.high) * k
      const hin = clamp(ctx.hold || 0, 0, 1); if (hin < .01) this.holdBlock = false
      this.holding += ((this.holdBlock ? 0 : hin) - this.holding) * (1 - Math.exp(-dt / Math.max(.005, f.attack))); if (lg) this.holding = 0
      // v0.20.0: while fingers are down magnet 1 (which the first finger placed) fades out in ~.15 s, so its leftover
      // pulse does not add to finger 1; the kicks go to every finger instead (pulse). It comes back when they lift.
      const fing = this._fingers().length > 0; this.m1Gate = (this.m1Gate == null ? 1 : this.m1Gate) + ((fing ? 0 : 1) - (this.m1Gate == null ? 1 : this.m1Gate)) * (1 - Math.exp(-dt / .15))
      this.s1 = (Math.max(this._env(this.m1, f), this.holding * f.touchHold) + f.bassDrive * this.bass) * this.m1Gate
      this.s2 = this._env(this.m2, f)
      this.flip += (this.flipTarget - this.flip) * (1 - Math.exp(-dt / .25))
      this.mag1 = toSim(fe ? fe.magnetX : -.5, fe ? fe.magnetY : .8, this.geo)
      this.mag2 = this.m2Pos && this.s2 > .01 ? toSim(this.m2Pos[0], this.m2Pos[1], this.geo) : toSim(f.m2X, f.m2Y, this.geo)
      if (this.s2 <= .01) this.m2Pos = null
      for (const [id, p] of this.pts) {
        if (p.path) { const q = p.path(this.time); p.x = q[0]; p.y = q[1] }
        if (p.kicks && p.kicks.length && this.time - p.kicks[p.kicks.length - 1].t > 3) p.kicks = null
        p.s = this._ptEnv(p, f)
        if (f.engine === 'globs' && p.kind === 'touch' && dt > 0) {
          // Track the individual finger, never the magnet slot (which changes
          // when another finger becomes stronger). Speeds are window widths/s.
          const [x, y] = toSim(p.x, p.y, this.geo)
          const m = p.stroke || (p.stroke = { x, y, vx: 0, vy: 0 })
          if (p.held) {
            const a = 1 - Math.exp(-dt / .042)
            m.vx += ((x - m.x) / dt - m.vx) * a
            m.vy += ((y - m.y) / dt - m.vy) * a
            m.x = x; m.y = y
          } else {
            // A flick opens the grip quickly. A tap or paused hand still
            // releases with the musician's normal decay setting.
            const flick = clamp((Math.hypot(m.vx, m.vy) - .32) / .5, 0, 1)
            p.s *= Math.exp(-45 * flick * (this.time - p.rel))
          }
        }
        if (!p.held && this.time > Math.max(p.rel, p.t0 + p.minHold) && p.s < .004) this.pts.delete(id)
      }
      let b = 0; for (const s of this.spk) b += kickEnv(this.time - s.t, s.a, FX_TUNE.spikes.decay); this.spikeBurst = Math.min(1.5, b)
      const sp = ctx.spot && ctx.spot.on ? ctx.spot : null
      this.centre = sp ? [sp.x, sp.y] : this.mag1.slice()
      return this
    }
    // Let go's relax level (1 → 0 over FX_TUNE.letGo.relax s).
    // (v0.21.0: 1 while a Let go is held; the relax time runs from its release)
    relax() { if (this.letGoKeys && this.letGoKeys.size) return 1; const a = this.time - this.relaxAt, R = FX_TUNE.letGo.relax; return a >= 0 && a < R ? 1 - a / R : 0 }
    // The packed uniforms for the GPU step (render/ferro-sim.js): 12 vec4 = 48 floats. fx = the effects' force
    // levels { swirl, stir, wave, shake, pull, push, down, up } (0..1.5), spot = { on, x, y, r, soft } in sim units.
    uniforms(f, ctx = {}, out) {
      out = out || new Float32Array(48); out.fill(0)
      const fx = ctx.fx || {}, lv = id => clamp(fx[id] || 0, 0, 1.5)
      const ang = (f.gravityAngle + (ctx.tiltAngle || 0)) * Math.PI / 180 + this.flip * Math.PI
      const up = lv('up') - lv('down')
      let gx = Math.sin(ang), gy = -Math.cos(ang)
      const g = f.density * (1 - 1.6 * up)
      let sx = 0, sy = 0
      for (const s of this.shakes) { const a = shakeAccel(this.time - s.t, f.shake * s.a, s.ang); sx += a[0]; sy += a[1] }
      if (lv('shake') > .002) { const t = this.time; sx += Math.sin(t * 2 * Math.PI * 8.3) * f.shake * lv('shake'); sy += Math.cos(t * 2 * Math.PI * 6.1) * f.shake * lv('shake') * .7 }
      const r0 = rho0(f.count, f.fluid, this.geo ? fluidArea(this.geo) : undefined), rl = this.relax(), burst = this.spikeBurst
      let swk = 0; for (const s of this.swirls) swk += kickEnv(this.time - s.t, s.a, FX_TUNE.swirl.decay)
      let stk = 0; for (const s of this.stirs) stk += kickEnv(this.time - s.t, s.a, FX_TUNE.stir.decay)
      // u0 (g′, k_d, k_p, σ) · u1 (γ, ν/τ, A1·s1, d) · u2 (m1.xy, m2.xy) · u3 (A2·s2·polarity, K, λ_s, falloff)
      out.set([g, f.drag * (1 + 1.5 * rl), f.stiffness, f.tension], 0)
      out.set([f.cohesion * (1 + rl), f.viscosity, f.strength * this.s1, f.reach], 4)
      out.set([this.mag1[0], this.mag1[1], this.mag2[0], this.mag2[1]], 8)
      out.set([f.m2Strength * this.s2 * (f.m2Polarity < 0 ? -1 : 1), f.spikes * (1 + 1.5 * this.high) * (1 + FX_TUNE.spikes.boost * burst) + FX_TUNE.spikes.add * burst, f.spacing, f.falloff >= .5 ? 1 : 0], 12)
      // u4 (gravity dir xy, shake xy) · u5 (swirl Ω, stir amp, wave amp, sim time) · u6 (force centre xy, pull/push, radius)
      out.set([gx, gy, sx, sy], 16)
      out.set([f.swirl + 30 * (lv('swirl')) + FX_TUNE.swirl.omega * swk, f.stir + .3 * lv('stir') + FX_TUNE.stir.amp * stk, f.wave * this.bass + 22 * lv('wave'), this.simTime], 20)
      out.set([this.centre[0], this.centre[1], f.pushPull + 25 * lv('pull') - 25 * lv('push'), f.forceRadius], 24)
      // u7 (ρ0, peak field for normalising s_i, XSPH, display points) · u8 spot (on, x, y, r) · u9 (softness, s1, s2, reset)
      out.set([r0, Math.max(1e-3, SOFT_PEAK), f.xsph, f.display], 28)
      const sp = ctx.spot || null
      out.set(sp && sp.on ? [1, sp.x, sp.y, sp.r] : [0, 0, 0, 0], 32)
      out.set([sp && sp.on ? sp.soft : 0, this.s1, this.s2, this.resetPending ? 1 : 0], 36)
      out.set([f.ink, f.pressureBlur, f.nearK, f.nearAt], 40)
      // u11 (v0.19.0) (spike field floor: Spikes opens the spike gating everywhere, relax, active points, speed)
      out.set([Math.min(1, burst) * FX_TUNE.spikes.floor, rl, this.activePoints().length, this.speed], 44)
      this.resetPending = false
      return out
    }
  }

  // ---- A small CPU reference of the forces (v0.19.0) -------------------------------------------------------------
  // NOT the fluid: a few hundred particles with gravity, carrier drag, the magnets (1, 2 and the 8 points, same
  // kernels as the shader), swirl and push / pull round the force point, shake, a short-range pressure and a
  // weak cohesion, inside the round wall. It reads the same 48 uniforms + magnet pack the GPU reads, so the Node
  // tests can check each control (speed, several magnets, the Ferro FX) moves the fluid the right way and stays
  // finite. The real look is measured on the GPU (tools/fsim-probe.mjs, the render tool).
  class FsimCpu {
    constructor(n = 400, fluid = .12, seed = 7, centre = [.5, .3], geo = null) {
      this.geo = geo && geo.kind !== 'round' ? geo : null
      const R = Math.sqrt(Math.max(.01, fluid) * fluidArea(this.geo) / Math.PI), r = rng(seed)
      this.n = n; this.h = Math.sqrt(Math.PI * R * R / n) * 2.2
      this.p = new Float64Array(n * 2); this.v = new Float64Array(n * 2)
      for (let i = 0; i < n; i++) { const rr = R * Math.sqrt(r()), t = r() * Math.PI * 2; this.p[i * 2] = centre[0] + Math.cos(t) * rr; this.p[i * 2 + 1] = centre[1] + Math.sin(t) * rr }
      if (this.geo) for (let i = 0; i < n; i++) { const q = pushFree(this.geo, this.p[i * 2], this.p[i * 2 + 1], .006); this.p[i * 2] = q[0]; this.p[i * 2 + 1] = q[1] }
    }
    // dt = simulated seconds (the GPU's simDt); substeps of at most 1/180 s.
    // K (optional) = the points' pull profiles (FerroSim.magnets kinds): > 0 = the finger kernel with that reach.
    step(dt, U, M, K) {
      const k = Math.max(1, Math.ceil(dt * 180 - 1e-9)), h = dt / k
      for (let i = 0; i < k; i++) this._sub(h, U, M, K)
    }
    _sub(h, U, M, K) {
      const n = this.n, P = this.p, V = this.v, H = this.h, cs = H * 2, G = Math.ceil(1 / cs), grid = new Map()
      for (let i = 0; i < n; i++) { const key = Math.floor(P[i * 2] / cs) * 4096 + Math.floor(P[i * 2 + 1] / cs); let l = grid.get(key); if (!l) grid.set(key, l = []); l.push(i) }
      const d = U[7], phys = U[15] >= .5, kp = 60, kc = 2.5
      const mags = [[U[8], U[9], U[6], U[37]], [U[10], U[11], U[12], U[38]]]
      if (M) for (let q = 0; q < M.length / 4; q++) if (M[q * 4 + 3] > 0) mags.push([M[q * 4], M[q * 4 + 1], M[q * 4 + 2], M[q * 4 + 3], K ? K[q] : 0])
      const A = new Float64Array(n * 2)
      for (let i = 0; i < n; i++) {
        const x = P[i * 2], y = P[i * 2 + 1]
        let ax = U[16] * U[0] + U[18], ay = U[17] * U[0] + U[19]
        for (const m of mags) { if (!(m[3] > 0) && !m[2]) continue; const dx = m[0] - x, dy = m[1] - y, r = Math.hypot(dx, dy) + 1e-5; const kk = m[4] > 0 ? fingerKernel(r, m[4], K && K.core) : phys ? physKernel(r, d) : softKernel(r, d), a = m[2] * (phys && !(m[4] > 0) ? m[3] : 1) * kk; ax += dx / r * a; ay += dy / r * a }
        const cx = x - U[24], cy = y - U[25], R2 = Math.max(U[27], .02) ** 2, fall = Math.exp(-(cx * cx + cy * cy) / R2), dl = Math.hypot(cx, cy) + 1e-5
        ax += (U[20] * -cy + U[26] * -cx / (dl + .03)) * fall; ay += (U[20] * cx + U[26] * -cy / (dl + .03)) * fall
        const gx = Math.floor(x / cs), gy = Math.floor(y / cs)
        for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) { const l = grid.get((gx + ox) * 4096 + gy + oy); if (!l) continue
          for (const j of l) { if (j === i) continue; const dx = x - P[j * 2], dy = y - P[j * 2 + 1], r = Math.hypot(dx, dy); if (r >= cs || r < 1e-7) continue
            if (r < H) { const w = (1 - r / H) * (1 - r / H) * kp; ax += dx / r * w; ay += dy / r * w } else { const w = kc * U[4] / 6 * (1 - (r - H) / H); ax -= dx / r * w; ay -= dy / r * w } } }
        const al = Math.hypot(ax, ay); if (al > 150) { ax *= 150 / al; ay *= 150 / al }
        A[i * 2] = ax; A[i * 2 + 1] = ay
      }
      const kd = U[1]
      for (let i = 0; i < n; i++) {
        let vx = (V[i * 2] + h * A[i * 2]) / (1 + h * kd), vy = (V[i * 2 + 1] + h * A[i * 2 + 1]) / (1 + h * kd)
        const vl = Math.hypot(vx, vy); if (vl > 4) { vx *= 4 / vl; vy *= 4 / vl }
        let x = P[i * 2] + vx * h, y = P[i * 2 + 1] + vy * h
        if (this.geo) {
          // the same φ wall as the GPU: up to three samples along the step (no tunnelling through a thin bar)
          const ox = P[i * 2], oy = P[i * 2 + 1]
          for (let s2 = 1; s2 <= 3; s2++) { const tx = ox + (x - ox) * s2 / 3, ty = oy + (y - oy) * s2 / 3; if (sdf(this.geo, tx, ty) > -.004) { x = tx; y = ty; break } }
          let d = sdf(this.geo, x, y) + .004
          if (d > 0) { let nn = sdfGrad(this.geo, x, y); for (let it = 0; it < 3 && d > 0; it++) { nn = sdfGrad(this.geo, x, y); x -= nn[0] * d; y -= nn[1] * d; d = sdf(this.geo, x, y) + .004 } const vn = vx * nn[0] + vy * nn[1]; if (vn > 0) { vx -= 1.1 * vn * nn[0]; vy -= 1.1 * vn * nn[1] } const tx = vx - (vx * nn[0] + vy * nn[1]) * nn[0], ty = vy - (vx * nn[0] + vy * nn[1]) * nn[1], fr = Math.min(1, .2 * h * 60); vx -= tx * fr; vy -= ty * fr }
          P[i * 2] = x; P[i * 2 + 1] = y; V[i * 2] = vx; V[i * 2 + 1] = vy; continue
        }
        const cx = x - .5, cy = y - .5, cr = Math.hypot(cx, cy) + 1e-9
        if (cr > .496) { const nx = cx / cr, ny = cy / cr; x = .5 + nx * .496; y = .5 + ny * .496; const vn = vx * nx + vy * ny; if (vn > 0) { vx -= 1.1 * vn * nx; vy -= 1.1 * vn * ny } }
        P[i * 2] = x; P[i * 2 + 1] = y; V[i * 2] = vx; V[i * 2 + 1] = vy
      }
    }
    // centroid, spread (RMS distance from it, and along x / y), pieces (connected 32² cells with ≥ 2 particles),
    // the farthest particle from the window centre, and whether every number is finite.
    stats() {
      const n = this.n, P = this.p; let sx = 0, sy = 0, far = 0, finite = true
      for (let i = 0; i < n; i++) { sx += P[i * 2]; sy += P[i * 2 + 1]; if (!Number.isFinite(P[i * 2]) || !Number.isFinite(P[i * 2 + 1]) || !Number.isFinite(this.v[i * 2])) finite = false; far = Math.max(far, Math.hypot(P[i * 2] - .5, P[i * 2 + 1] - .5)) }
      const cx = sx / n, cy = sy / n; let vx = 0, vy = 0
      for (let i = 0; i < n; i++) { vx += (P[i * 2] - cx) ** 2; vy += (P[i * 2 + 1] - cy) ** 2 }
      const Gd = 32, occ = new Uint8Array(Gd * Gd)
      for (let i = 0; i < n; i++) { const gx = clamp(Math.floor(P[i * 2] * Gd), 0, Gd - 1), gy = clamp(Math.floor(P[i * 2 + 1] * Gd), 0, Gd - 1); occ[gy * Gd + gx] = Math.min(255, occ[gy * Gd + gx] + 1) }
      const seen = new Uint8Array(Gd * Gd); let pieces = 0
      for (let c = 0; c < Gd * Gd; c++) { if (occ[c] < 2 || seen[c]) continue; pieces++; const st = [c]; seen[c] = 1
        while (st.length) { const q = st.pop(), qx = q % Gd, qy = (q / Gd) | 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const x2 = qx + dx, y2 = qy + dy; if (x2 < 0 || y2 < 0 || x2 >= Gd || y2 >= Gd) continue; const r = y2 * Gd + x2; if (occ[r] >= 2 && !seen[r]) { seen[r] = 1; st.push(r) } } } }
      // v0.20.0: worst φ over the particles (≤ 0 = all in free space) and how many sit in a wall or an obstacle
      let worst = -1, outside = 0; for (let i = 0; i < n; i++) { const d = sdf(this.geo || ROUND, P[i * 2], P[i * 2 + 1]); if (d > worst) worst = d; if (d > 1e-4) outside++ }
      return { centroid: [cx, cy], spread: Math.sqrt((vx + vy) / n), spreadX: Math.sqrt(vx / n), spreadY: Math.sqrt(vy / n), pieces, far, finite, worst, outside }
    }
    // mean distance of the particles from a sim point
    distFrom(x, y) { let s = 0; for (let i = 0; i < this.n; i++) s += Math.hypot(this.p[i * 2] - x, this.p[i * 2 + 1] - y); return s / this.n }
  }
  const FSIM_UNIFORM_FLOATS = 48

  const api = { FSIM_PARAM_KEYS: PARAM_KEYS, FSIM_COUNTS: COUNTS, FSIM_DIMS: DIMS, FSIM_GRID: GRID, FSIM_FORCES: FORCES, FSIM_EFFECT_FORCES: EFFECT_FORCES, FSIM_UNIFORM_FLOATS, FSIM_SOFT_PEAK: SOFT_PEAK, fsimDefaults, normalizeFsim, fsimPulseEnv: pulseEnv, fsimSoftKernel: softKernel, fsimPhysKernel: physKernel, fsimMagnetAccel: magnetAccel, fsimToSim: toSim, fsimRho0: rho0, fsimShakeAccel: shakeAccel, FerroSim, FsimCpu, FSIM_MAX_POINTS: MAX_POINTS, FSIM_MAG_FLOATS: MAG_FLOATS, FSIM_PULL_GRID: PULL_GRID, fsimPadSpot: padSpot, fsimPadSpotLabel: padSpotLabel, fsimFxInfo: fxInfo, FSIM_FX_TUNE: FX_TUNE, FSIM_SPEED_DEFAULT: SPEED_DEFAULT,
    fsimFingerKernel: fingerKernel, FSIM_CONTAINERS: CONTAINERS, FSIM_CONTAINER_IDS: CONTAINER_IDS, FSIM_OBSTACLES: OBSTACLES, FSIM_OBSTACLE_IDS: OBSTACLE_IDS, FSIM_MAX_OBS: MAX_OBS, FSIM_GEO_FLOATS: GEO_FLOATS,
    fsimGeometry: geometry, fsimSdf: sdf, fsimSdfGrad: sdfGrad, fsimPushFree: pushFree, fsimGeoPack: geoPack, fsimSeedPositions: seedPositions,
    fsimGrid, fsimExt: extOf, fsimFluidArea: fluidArea, FSIM_MAX_TALL: MAX_TALL,
    FSIM_QUALITY: QUALITY, FSIM_QUALITY_IDS: QUALITY_IDS, FSIM_QUALITY_LEVELS: QUALITY_LEVELS, FSIM_QUALITY_CHOICES: QUALITY_CHOICES, FSIM_AUTO: AUTO, FsimQuality, fsimQualityCaps: qualityCaps, fsimCanvasScale: canvasScale, fsimSoftwareGpu: isSoftwareGpu,
    FSIM_ENGINES: ENGINES, FSIM_ENGINE_IDS: ENGINE_IDS }
  if (typeof module !== 'undefined') module.exports = Object.assign(api, { params: C.params })
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
