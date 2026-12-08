(function (root) {
  'use strict'
  // v0.7 whole-body control surface ().
  // Pure gesture logic over MediaPipe Pose Landmarker output (33 points, x/y normalised to the RAW
  // camera frame, y down, `visibility` 0..1). The camera/MediaPipe plumbing is input/body.js; this
  // file turns one pose per frame into the control sources of core/sources.js, so the same
  // Router / mapping list / applier as the camera hands drive the kit.
  //
  // Every measure is in TORSO lengths (shoulder midpoint ↔ hip midpoint), so it does not change
  // with the distance to the camera, and a calibration ("stand in frame, arms down", then "arms up
  // and out wide") fits the 0..1 ranges to the player’s body. Left / right are the DANCER's own
  // (MediaPipe's pose labels are anatomical), and x values read as the dancer sees the room:
  // moving to his right = more.
  const S = typeof module !== 'undefined' ? require('./hands.js') : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const fin = Number.isFinite
  const LM = { nose: 0, shoulderL: 11, shoulderR: 12, elbowL: 13, elbowR: 14, wristL: 15, wristR: 16, hipL: 23, hipR: 24, kneeL: 25, kneeR: 26, ankleL: 27, ankleR: 28, heelL: 29, heelR: 30, footL: 31, footR: 32 }
  // Bones grouped by limb, so the overlay can colour a whole limb by the mapping it drives.
  const LIMBS = {
    torso: [[11, 12], [11, 23], [12, 24], [23, 24]],
    armL: [[11, 13], [13, 15]], armR: [[12, 14], [14, 16]],
    legL: [[23, 25], [25, 27], [27, 29], [29, 31], [27, 31]], legR: [[24, 26], [26, 28], [28, 30], [30, 32], [28, 32]],
    head: [[0, 11], [0, 12]]
  }
  const BODY_JOINTS = [0, 11, 12, 13, 14, 15, 16, 23, 24, 25, 26, 27, 28, 31, 32]
  const ENERGY_JOINTS = [0, 13, 14, 15, 16, 25, 26, 27, 28]
  const VIS = .5
  const seen = p => !!p && fin(p.x) && fin(p.y) && (p.visibility == null || p.visibility >= VIS)
  const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })

  // The calibration a fresh install starts with (typical adult proportions, in torso lengths).
  function calibDefaults() {
    return { wristRest: [-1, -1], wristTop: [1.3, 1.3], reachRest: .6, reachTop: 1.7, spreadRest: .7, spreadTop: 3, kneeRest: [-.9, -.9], legRatio: 1.7, energyFloor: .25, at: null }
  }
  function normalizeCalib(src) {
    const c = calibDefaults(); if (!src || typeof src !== 'object') return c
    const pair = (v, lo, hi) => Array.isArray(v) && v.length === 2 && v.every(fin) ? v.map(x => clamp(x, lo, hi)) : null
    c.wristRest = pair(src.wristRest, -3, 1) || c.wristRest; c.wristTop = pair(src.wristTop, -1, 4) || c.wristTop
    c.kneeRest = pair(src.kneeRest, -2, 0) || c.kneeRest
    for (const [k, lo, hi] of [['reachRest', 0, 2], ['reachTop', .3, 4], ['spreadRest', 0, 3], ['spreadTop', .5, 6], ['legRatio', .5, 3], ['energyFloor', 0, 2]]) if (fin(src[k])) c[k] = clamp(src[k], lo, hi)
    // A top that is not above its rest would divide by ~0: keep a sane span.
    for (let i = 0; i < 2; i++) if (c.wristTop[i] - c.wristRest[i] < .5) c.wristTop[i] = c.wristRest[i] + 2.3
    if (c.reachTop - c.reachRest < .4) c.reachTop = c.reachRest + 1.1
    if (c.spreadTop - c.spreadRest < .8) c.spreadTop = c.spreadRest + 2.3
    if (typeof src.at === 'string') c.at = src.at.slice(0, 40)
    return c
  }

  // One pose → raw measures (torso units; null where the landmarks are not seen).
  // aspect = frame width / height: landmark x is a fraction of the width, y of the height.
  function poseFeatures(lm, aspect = 4 / 3) {
    if (!Array.isArray(lm) || lm.length < 33) return null
    const P = i => seen(lm[i]) ? { x: lm[i].x * aspect, y: lm[i].y } : null
    const sL = P(11), sR = P(12), hL = P(23), hR = P(24)
    if (!sL || !sR || !hL || !hR) return null
    const sm = mid(sL, sR), hm = mid(hL, hR), torso = dist(sm, hm)
    if (!(torso > .02)) return null
    const center = mid(sm, hm), wL = P(15), wR = P(16), kL = P(25), kR = P(26), aL = P(27), aR = P(28)
    const f = { torso, aspect, center, hipMid: hm, shoulderMid: sm }
    f.wristY = [wL ? (sm.y - wL.y) / torso : null, wR ? (sm.y - wR.y) / torso : null]
    f.reach = [wL ? dist(wL, center) / torso : null, wR ? dist(wR, center) / torso : null]
    f.spread = wL && wR ? dist(wL, wR) / torso : null
    f.knee = [kL ? (hm.y - kL.y) / torso : null, kR ? (hm.y - kR.y) / torso : null]
    f.ankleY = [aL ? aL.y : null, aR ? aR.y : null]
    const ankles = [aL, aR].filter(Boolean)
    f.leg = ankles.length ? (ankles.reduce((s, a) => s + a.y, 0) / ankles.length - hm.y) / torso : null
    // Raw frame, dancer facing the camera: his right is the image's left, so the dancer's x is
    // the mirror of the image's. sway > 0 = hips shifted to his right over his feet.
    f.sway = ankles.length === 2 ? ((aL.x + aR.x) / 2 - hm.x) / torso : null
    f.x = clamp(1 - hm.x / aspect, 0, 1)
    f.full = !!(wL && wR && kL && kR && aL && aR)
    f.points = ENERGY_JOINTS.map(i => P(i))
    return f
  }

  // Rate of change over a short window (units per second), robust to uneven frame times.
  class Rate {
    constructor(windowMs = 120) { this.windowMs = windowMs; this.reset() }
    reset() { this.h = [] }
    push(t, v) {
      if (!fin(v)) { this.reset(); return 0 }
      const h = this.h; h.push([t, v]); while (h.length > 2 && t - h[0][0] > this.windowMs) h.shift()
      return this.rate()
    }
    rate() { const h = this.h; if (h.length < 2) return 0; const a = h[0], b = h[h.length - 1], dt = (b[0] - a[0]) / 1000; return dt > .005 ? (b[1] - a[1]) / dt : 0 }
  }
  // speed (units/s) → velocity 0.2..1 over a gate's useful range.
  const speedVelocity = (speed, lo, hi) => clamp(.2 + .8 * (Math.abs(speed) - lo) / Math.max(1e-3, hi - lo), .2, 1)

  // Gate thresholds (torso lengths, torso lengths per second, ms). Exposed so tests and the
  // README quote the same numbers.
  const GATES = {
    footUp: { on: .2, off: .08, otherMax: .1, minRate: .8, refractory: 150 },
    stomp: { landed: .06, liftedMin: .15, liftedWithin: 600, minRate: 1.2, refractory: 200 },
    thrust: { minRate: 3, minReach: .5, rearm: .4, refractory: 350 },
    clap: { close: .3, arm: .6, minRate: 1.5, refractory: 200 },
    jump: { on: .15, off: .06 }
  }

  // Body sources (registered once beside the hand sources). lo/hi = the default calibration
  // window a new mapping gets; limbs / joints = what the overlay highlights and labels.
  const SOURCES = [
    ['body.stomp', 'Stomp (either foot lands hard)', 'gate', 'A foot comes down fast after a lift. Velocity = how hard it lands.', ['legL', 'legR'], [27, 28]],
    ['body.footL.up', 'Left foot: quick lift', 'gate', 'Your left foot leaves the floor quickly (the right one stays down). Holds while it is up.', ['legL'], [27]],
    ['body.footR.up', 'Right foot: quick lift', 'gate', 'Your right foot leaves the floor quickly (the left one stays down). Holds while it is up.', ['legR'], [28]],
    ['body.thrustL', 'Left arm: thrust', 'gate', 'Punch or throw the left hand out from the body, fast. Velocity = how fast.', ['armL'], [15]],
    ['body.thrustR', 'Right arm: thrust', 'gate', 'Punch or throw the right hand out from the body, fast. Velocity = how fast.', ['armR'], [16]],
    ['body.clap', 'Clap (wrists together)', 'gate', 'Bring both wrists together fast from apart. Velocity = how fast they closed.', ['armL', 'armR'], [15, 16]],
    ['body.jump', 'Jump (both feet up)', 'gate', 'Both feet leave the floor.', ['legL', 'legR'], [27, 28]],
    ['body.present', 'Body comes in', 'gate', 'You step into view; it releases when you leave.', ['torso'], [23, 24]],
    ['body.wristL.y', 'Left wrist: height', 'value', 'Arm down (calibrated rest) = 0, straight up = 1.', ['armL'], [15]],
    ['body.wristR.y', 'Right wrist: height', 'value', 'Arm down (calibrated rest) = 0, straight up = 1.', ['armR'], [16]],
    ['body.wristL.reach', 'Left hand: distance from the body', 'value', 'Hand at your side = 0, arm stretched out = 1.', ['armL'], [15]],
    ['body.wristR.reach', 'Right hand: distance from the body', 'value', 'Hand at your side = 0, arm stretched out = 1.', ['armR'], [16]],
    ['body.arms.spread', 'Arm spread (wrists apart)', 'value', 'Arms down = 0, arms out wide = 1.', ['armL', 'armR'], [15, 16]],
    ['body.kneeL.lift', 'Left knee: lift', 'value', 'Standing = 0, knee up at hip height = 1.', ['legL'], [25]],
    ['body.kneeR.lift', 'Right knee: lift', 'value', 'Standing = 0, knee up at hip height = 1.', ['legR'], [26]],
    ['body.footL.lift', 'Left foot: height off the floor', 'value', 'On the floor = 0, ~0.6 torso up = 1.', ['legL'], [27]],
    ['body.footR.lift', 'Right foot: height off the floor', 'value', 'On the floor = 0, ~0.6 torso up = 1.', ['legR'], [28]],
    ['body.sway', 'Hip sway', 'value', 'Hips over your feet = 0.5; shifted to your left = 0, to your right = 1.', ['torso'], [23, 24]],
    ['body.x', 'Where you stand (left ↔ right)', 'value', 'Your position across the camera\'s view, as you see the room: your left = 0, your right = 1.', ['torso'], [23, 24]],
    ['body.crouch', 'Crouch depth', 'value', 'Standing tall (calibrated) = 0, a deep squat = 1.', ['legL', 'legR'], [23, 24]],
    ['body.energy', 'Body energy (overall speed)', 'value', 'Still = 0, moving hard = 1: how fast your hands, elbows, knees, feet and head move together.', ['torso', 'armL', 'armR', 'legL', 'legR', 'head'], [0]]
  ]
  for (const [id, name, kind, description, limbs, joints] of SOURCES) S.registerSource({ id, name, kind, group: 'body', description, limbs, joints, lo: 0, hi: 1 })
  const BODY_VALUE_IDS = SOURCES.filter(s => s[2] === 'value').map(s => s[0])

  // Raw features + calibration → the 0..1 value sources (before smoothing).
  function bodyValues(f, calib, energy = 0) {
    const c = calib || calibDefaults(), v = {}, n = (x, lo, hi) => x == null ? null : clamp((x - lo) / (hi - lo), 0, 1)
    for (const id of BODY_VALUE_IDS) v[id] = null
    if (!f) return v
    v['body.wristL.y'] = n(f.wristY[0], c.wristRest[0], c.wristTop[0]); v['body.wristR.y'] = n(f.wristY[1], c.wristRest[1], c.wristTop[1])
    v['body.wristL.reach'] = n(f.reach[0], c.reachRest, c.reachTop); v['body.wristR.reach'] = n(f.reach[1], c.reachRest, c.reachTop)
    v['body.arms.spread'] = n(f.spread, c.spreadRest, c.spreadTop)
    v['body.kneeL.lift'] = n(f.knee[0], c.kneeRest[0], 0); v['body.kneeR.lift'] = n(f.knee[1], c.kneeRest[1], 0)
    v['body.sway'] = f.sway == null ? null : clamp(.5 + f.sway / .7, 0, 1)
    v['body.x'] = f.x
    v['body.crouch'] = f.leg == null ? null : clamp((c.legRatio - f.leg) / (c.legRatio * .5), 0, 1)
    v['body.energy'] = clamp((energy - c.energyFloor) / 3, 0, 1)
    return v
  }

  // Per frame: one pose (landmarks or null) → { events, values, pose } for the Router.
  class BodyTracker {
    constructor() { this.filters = {}; this.reset() }
    reset() {
      this.present = false; this.floor = null; this.floorT = 0; this.torso = null; this.prevPts = null; this.prevT = 0; this.energy = 0; this.speed = 0
      this.rates = { footL: new Rate(), footR: new Rate(), reachL: new Rate(), reachR: new Rate(), spread: new Rate() }
      this.g = { footUp: [false, false], footUpT: [-1e9, -1e9], liftedT: [-1e9, -1e9], stompT: -1e9, thrustArmed: [true, true], thrustT: [-1e9, -1e9], clapArmed: false, clapT: -1e9, jumpArmed: true }
      this.lifts = [0, 0]; this.filters = {}
    }
    filt(key, v, tMs, smoothing) {
      if (v == null) { delete this.filters[key]; return null }
      let f = this.filters[key]; if (!f) f = this.filters[key] = new S.OneEuro()
      f.minCutoff = S.cutoffFor(smoothing)
      return clamp(f.filter(v, tMs), 0, 1)
    }
    // opts: { aspect, smoothing, calib }
    update(lm, opts = {}, tMs = 0) {
      const events = [], calib = opts.calib || calibDefaults(), smoothing = opts.smoothing ?? .5
      const fire = (source, velocity) => { events.push({ source, type: 'down', velocity }, { source, type: 'up' }) }
      const raw = lm ? poseFeatures(lm, opts.aspect || 4 / 3) : null
      if (!raw) {
        // Lost the body: release what it held, forget motion history (no stale rates later).
        for (let i = 0; i < 2; i++) if (this.g.footUp[i]) events.push({ source: i ? 'body.footR.up' : 'body.footL.up', type: 'up' })
        if (this.present) events.push({ source: 'body.present', type: 'up' })
        this.reset()
        const values = bodyValues(null, calib); values['body.energy'] = null
        return { events, values, pose: null, features: null }
      }
      if (!this.present) { this.present = true; events.push({ source: 'body.present', type: 'down', velocity: .8 }) }
      // A steadier torso length: every measure divides by it, so its jitter would be everyone's.
      this.torso = this.torso == null ? raw.torso : this.torso + (raw.torso - this.torso) * .25
      const T = this.torso, f = raw, scale = raw.torso / T
      for (const k of ['wristY', 'reach', 'knee']) f[k] = f[k].map(v => v == null ? null : v * scale)
      if (f.spread != null) f.spread *= scale
      if (f.leg != null) f.leg *= scale
      if (f.sway != null) f.sway *= scale
      // Energy: mean joint speed in torso lengths per second, fast attack, ~0.5 s release.
      const dt = this.prevT ? Math.max(.01, (tMs - this.prevT) / 1000) : 0
      if (dt && this.prevPts) {
        let sum = 0, n = 0
        f.points.forEach((p, i) => { const q = this.prevPts[i]; if (p && q) { sum += dist(p, q) / T / dt; n++ } })
        this.speed = n ? sum / n : 0
        const tau = this.speed > this.energy ? .06 : .5
        this.energy += (this.speed - this.energy) * (1 - Math.exp(-dt / tau))
      }
      this.prevPts = f.points; this.prevT = tMs
      f.speed = this.speed
      // The floor: the lowest ankle (largest y). It follows a foot going down at once and
      // creeps up slowly (~3 s), so lifting a foot or jumping does not move it but stepping
      // toward the camera does.
      const ankles = f.ankleY.filter(fin)
      if (ankles.length) {
        const low = Math.max(...ankles)
        if (this.floor == null || low > this.floor) this.floor = low
        else this.floor += (low - this.floor) * (1 - Math.exp(-Math.max(0, tMs - this.floorT) / 3000))
        this.floorT = tMs
      }
      const lift = f.ankleY.map(y => y == null || this.floor == null ? null : Math.max(0, (this.floor - y) / T))
      f.lift = lift
      const G = GATES, g = this.g
      for (let i = 0; i < 2; i++) {
        const side = i ? 'R' : 'L', l = lift[i], other = lift[1 - i], rate = this.rates['foot' + side].push(tMs, l)
        if (l == null) { if (g.footUp[i]) { g.footUp[i] = false; events.push({ source: 'body.foot' + side + '.up', type: 'up' }) } continue }
        if (l > G.stomp.liftedMin) g.liftedT[i] = tMs
        if (!g.footUp[i] && l > G.footUp.on && (other == null || other < G.footUp.otherMax) && rate > G.footUp.minRate && tMs - g.footUpT[i] > G.footUp.refractory) {
          g.footUp[i] = true; g.footUpT[i] = tMs; events.push({ source: 'body.foot' + side + '.up', type: 'down', velocity: speedVelocity(rate, G.footUp.minRate, 4) })
        } else if (g.footUp[i] && l < G.footUp.off) { g.footUp[i] = false; events.push({ source: 'body.foot' + side + '.up', type: 'up' }) }
        // Stomp: a recently lifted foot lands, coming down fast.
        if (l < G.stomp.landed && tMs - g.liftedT[i] < G.stomp.liftedWithin && rate < -G.stomp.minRate && tMs - g.stompT > G.stomp.refractory) {
          g.stompT = tMs; g.liftedT[i] = -1e9; fire('body.stomp', speedVelocity(rate, G.stomp.minRate, 5))
        }
      }
      if (lift[0] != null && lift[1] != null) {
        if (g.jumpArmed && lift[0] > G.jump.on && lift[1] > G.jump.on) { g.jumpArmed = false; fire('body.jump', speedVelocity((this.rates.footL.rate() + this.rates.footR.rate()) / 2, .8, 4)) }
        else if (!g.jumpArmed && lift[0] < G.jump.off && lift[1] < G.jump.off) g.jumpArmed = true
      }
      for (let i = 0; i < 2; i++) {
        const side = i ? 'R' : 'L', r = f.reach[i], rate = this.rates['reach' + side].push(tMs, r)
        if (r == null) continue
        const norm = (r - calib.reachRest) / Math.max(.1, calib.reachTop - calib.reachRest)
        if (g.thrustArmed[i] && rate > G.thrust.minRate && norm > G.thrust.minReach && tMs - g.thrustT[i] > G.thrust.refractory) { g.thrustArmed[i] = false; g.thrustT[i] = tMs; fire('body.thrust' + side, speedVelocity(rate, G.thrust.minRate, 9)) }
        else if (!g.thrustArmed[i] && norm < G.thrust.rearm) g.thrustArmed[i] = true
      }
      const sr = this.rates.spread.push(tMs, f.spread)
      if (f.spread != null) {
        if (!g.clapArmed && f.spread > G.clap.arm) g.clapArmed = true
        else if (g.clapArmed && f.spread < G.clap.close && sr < -G.clap.minRate && tMs - g.clapT > G.clap.refractory) { g.clapArmed = false; g.clapT = tMs; fire('body.clap', speedVelocity(sr, G.clap.minRate, 7)) }
      }
      const values = bodyValues(f, calib, this.energy)
      values['body.footL.lift'] = lift[0] == null ? null : clamp(lift[0] / .6, 0, 1)
      values['body.footR.lift'] = lift[1] == null ? null : clamp(lift[1] / .6, 0, 1)
      // Smoothed for modulation (the gates above read the unsmoothed pose: speed matters there).
      for (const id of Object.keys(values)) values[id] = this.filt(id, values[id], tMs, smoothing)
      return { events, values, pose: { lm, features: f }, features: f }
    }
  }

  // Calibration: "stand in frame, arms down" (3 s to get there, 1.2 s sampled), then "arms up and
  // out wide" (2 s, 1.5 s sampled). Feed it each frame's features (poseFeatures + speed); it
  // says what to show and finally returns a calibration for normalizeCalib.
  const CALIB_STEPS = [
    { phase: 'rest-wait', ms: 3000, text: 'Stand in frame, arms down' },
    { phase: 'rest', ms: 1200, text: 'Hold still, arms down' },
    { phase: 'reach-wait', ms: 2000, text: 'Now arms up and out wide' },
    { phase: 'reach', ms: 1500, text: 'Hold it, reach up and wide' }
  ]
  const median = a => { const s = a.filter(fin).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null }
  const pct = (a, p) => { const s = a.filter(fin).sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : null }
  class BodyCalibrator {
    constructor() { this.phase = 'idle'; this.result = null }
    get active() { return this.phase !== 'idle' && this.phase !== 'done' }
    start(tMs) { this.phase = 'rest-wait'; this.step = 0; this.t0 = tMs; this.rest = []; this.reach = []; this.result = null; return this.status(tMs) }
    cancel() { this.phase = 'idle' }
    status(tMs, extra = '') {
      if (!this.active) return { phase: this.phase, done: this.phase === 'done', result: this.result }
      const s = CALIB_STEPS[this.step], left = Math.max(0, s.ms - (tMs - this.t0))
      return { phase: s.phase, text: extra || s.text, seconds: Math.ceil(left / 1000), progress: clamp(1 - left / s.ms, 0, 1), step: this.step + 1, steps: CALIB_STEPS.length }
    }
    feed(f, tMs) {
      if (!this.active) return this.status(tMs)
      const s = CALIB_STEPS[this.step]
      // The rest pose needs the whole body: the timer waits until head to feet are in view.
      if ((s.phase === 'rest-wait' || s.phase === 'rest') && !(f && f.full)) { this.t0 = tMs; if (s.phase === 'rest') this.rest = []; return this.status(tMs, f ? 'Step back: wrists, knees and feet in view' : 'Step into the camera\'s view') }
      if (s.phase === 'rest') this.rest.push(f)
      if (s.phase === 'reach' && f) this.reach.push(f)
      if (tMs - this.t0 >= s.ms) {
        this.step++; this.t0 = tMs
        if (this.step >= CALIB_STEPS.length) { this.phase = 'done'; this.result = this.compute(); return { phase: 'done', done: true, result: this.result } }
        this.phase = CALIB_STEPS[this.step].phase
      }
      return this.status(tMs)
    }
    compute() {
      const R = this.rest, X = this.reach, d = calibDefaults(), c = calibDefaults()
      if (R.length >= 3) {
        c.wristRest = [0, 1].map(i => median(R.map(f => f.wristY[i])) ?? d.wristRest[i])
        c.kneeRest = [0, 1].map(i => median(R.map(f => f.knee[i])) ?? d.kneeRest[i])
        c.reachRest = median(R.flatMap(f => f.reach)) ?? d.reachRest
        c.spreadRest = median(R.map(f => f.spread)) ?? d.spreadRest
        c.legRatio = median(R.map(f => f.leg)) ?? d.legRatio
        c.energyFloor = clamp((pct(R.map(f => f.speed), .9) ?? 0) + .1, .05, 1.5)
      }
      // The reach step only counts if it really went up and out: otherwise keep the default span.
      if (X.length >= 3) {
        for (let i = 0; i < 2; i++) { const top = pct(X.map(f => f.wristY[i]), .9); if (top != null && top - c.wristRest[i] >= .6) c.wristTop[i] = top; else c.wristTop[i] = c.wristRest[i] + (d.wristTop[i] - d.wristRest[i]) }
        const reach = pct(X.flatMap(f => f.reach), .9); c.reachTop = reach != null && reach - c.reachRest >= .4 ? reach : c.reachRest + (d.reachTop - d.reachRest)
        const spread = pct(X.map(f => f.spread), .9); c.spreadTop = spread != null && spread - c.spreadRest >= .8 ? spread : c.spreadRest + (d.spreadTop - d.spreadRest)
      } else {
        c.wristTop = c.wristRest.map((r, i) => r + (d.wristTop[i] - d.wristRest[i])); c.reachTop = c.reachRest + (d.reachTop - d.reachRest); c.spreadTop = c.spreadRest + (d.spreadTop - d.spreadRest)
      }
      return normalizeCalib(c)
    }
  }

  // The default body preset: the body as a drum kit (feet, arms, clap, jump fire pads) plus
  // continuous modulation (arms and hips bend the whole cloud; the right arm sets the speed of
  // what the body just fired). Pads are the default kit's: 01 Kick 808 → Pulse, 02 Snare 808 →
  // Shockwave, 03 Clap 808 → Flash, 07 Tom 808 → Ripple, 16 Tambourine → Supernova.
  const MAX_BODY_MAPS = 12
  function bodyDefaultMaps() {
    const trig = (source, pad) => ({ source, action: 'trigger', pad, velocity: true, level: .8, hold: true })
    const mod = (source, param, depth = 1, lo = 0, hi = 1, extra = {}) => Object.assign({ source, action: 'mod', param, target: 'sounding', depth, lo, hi, invert: false }, extra)
    return [
      trig('body.stomp', 0), trig('body.thrustR', 1), trig('body.clap', 2), trig('body.thrustL', 6), trig('body.jump', 15),
      mod('body.wristR.y', 'speed', .6), mod('body.wristL.y', 'morph', 1, .1, .9), mod('body.arms.spread', 'warp', .8, .1, .9),
      mod('body.sway', 'orbit', .8), mod('body.crouch', 'time', .9, .15, .9), mod('body.energy', 'amount', .5)
    ]
  }
  function bodyDefaults() {
    return { facing: 'environment', mirror: true, preview: true, overlay: true, list: true, smoothing: .5, velocityCurve: 1, maps: bodyDefaultMaps(), calib: calibDefaults() }
  }
  // Like the hand config: the camera itself is never saved as "on".
  function normalizeBody(src) {
    const b = bodyDefaults(); if (!src || typeof src !== 'object') return b
    if (['user', 'environment'].includes(src.facing)) b.facing = src.facing
    for (const k of ['mirror', 'preview', 'overlay', 'list']) if (typeof src[k] === 'boolean') b[k] = src[k]
    if (fin(src.smoothing)) b.smoothing = clamp(src.smoothing, 0, 1)
    if (fin(src.velocityCurve)) b.velocityCurve = clamp(src.velocityCurve, .3, 3)
    if (Array.isArray(src.maps)) b.maps = src.maps.map(S.normalizeMap).filter(m => m && S.controlSource(m.source)?.group === 'body').slice(0, MAX_BODY_MAPS)
    b.calib = normalizeCalib(src.calib)
    return b
  }

  const api = { POSE: LM, POSE_LIMBS: LIMBS, POSE_JOINTS: BODY_JOINTS, BODY_GATES: GATES, BODY_VALUE_IDS, MAX_BODY_MAPS, poseFeatures, bodyValues, Rate, BodyTracker, BodyCalibrator, CALIB_STEPS, calibDefaults, normalizeCalib, bodyDefaultMaps, bodyDefaults, normalizeBody }
  if (typeof module !== 'undefined') module.exports = Object.assign({}, S, api)
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
