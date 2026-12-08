(function (root) {
  'use strict'
  // 2026-11-09 Bank 8 · Groove. .
  // The cloud is a dancer with a body clock. Everything here is pure beat maths: the lab's beat
  // position goes in, a POSE comes out (bounce, squash, sway, lean, twist, pump, split, a body
  // wave, slices, colour, camera, a few physics kicks). render/cloud.js applies the pose in the
  // draw shader, so it lands on the frame the beat does (not through the ~0.3 s particle spring).
  //
  // Every effect has two parts: the HIT (an instant answer to the key, timed from the key event)
  // and the RIDE (motion locked to the beat / the bar while the effect is alive). In Trigger mode
  // a ride never fizzles out: it keeps a floor level and leaves ON A BEAT LINE. In gate mode it
  // follows the held key exactly, as the other banks do.
  const SLOTS = ['grv-bounce', 'grv-step', 'grv-pump', 'grv-and', 'grv-twist', 'grv-duck', 'grv-clap', 'grv-hat', 'grv-turn', 'grv-roll', 'grv-pop', 'grv-echo', 'grv-pose', 'grv-ghost', 'grv-build', 'grv-drop']
  const BOUNCE = 0, STEP = 1, KICK = 2, AND = 3, TWIST = 4, DUCK = 5, CLAP = 6, HAT = 7, TURN = 8, ROLL = 9, POP = 10, ECHO = 11, POSE = 12, GHOST = 13, BUILD = 14, DROP = 15
  const BAR = 4, PHRASE = 16
  // Trigger-mode ride: the level it keeps (× the hit's strength) until it leaves on a beat line,
  // and how fast it lets go there (s). Punch = the hit's own instant accent (s).
  const RIDE_FLOOR = .25, EXIT_S = .06, PUNCH_S = .09
  // Build: lands on the bar line nearest the hit + 4 bars, then 2 beats of drop. Drop: winds up
  // to the next bar line (a press just after a "one" slams at once), then rides 4 beats.
  const BUILD_BARS = 4, BUILD_TAIL = 2, DROP_TAIL = 4, DROP_LATE = .2
  // Echo: the hit, then three answers a dotted eighth apart (¾ beat), each quieter.
  const ECHO_STEP = .75, ECHO_GAIN = [1, .6, .36, .2]
  const TURN_STEP = Math.PI / 4
  const FLOATS = 48
  // Where things sit in the packed pose (Groove.out). 0–15 = the draw shader's uGA…uGD,
  // 16–21 = the six slice offsets, the rest is applied by the renderer in JS.
  const GV = { y: 0, squash: 1, sway: 2, lean: 3, twist: 4, pump: 5, split: 6, burst: 7, waveAmp: 8, wavePhase: 9, bandPos: 10, bandStr: 11, shimmy: 12, roll: 13, sliceOn: 14, on: 15, slices: 16, pointSize: 22, flash: 24, dim: 25, hue: 26, white: 27, yaw: 28, zoom: 29, pitch: 30, trails: 31, wipe: 32, accRadial: 33, accUp: 34, accSwirl: 35, accRandom: 36, look: 37, colA: 38, colB: 41, morphBeats: 44, active: 45 }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const frac = x => x - Math.floor(x)
  const mod = (x, m) => ((x % m) + m) % m

  // ── beat shapes (phase 0…1 inside one beat, 0 = on the beat) ─────────────────────────────
  // kick: 1 ON the beat, gone before the next (a drum hit). Also used with x in beats.
  const kick = (ph, sharp = 5) => ph < 0 ? 0 : Math.exp(-sharp * ph)
  // swell: nothing after the beat, rises INTO the next one (anticipation).
  const swell = (ph, p = 3) => Math.pow(clamp(ph, 0, 1), p)
  // arc: a hop. On the floor on the beat, highest halfway.
  const arc = ph => 4 * ph * (1 - ph)
  // backOut: ease-out with a little overshoot. snapIn: the move is DONE k of a beat after the line.
  const backOut = t => { t = clamp(t, 0, 1) - 1; return 1 + 2.70158 * t * t * t + 1.70158 * t * t }
  const snapIn = (ph, k = .22) => backOut(ph / k)
  // The weight of each beat in a 4/4 bar: the "one" is the heaviest, the "three" next.
  const ACCENT = [1, .6, .8, .6]
  const barBeat = beat => Math.floor(mod(beat, BAR))
  const accent = beat => ACCENT[barBeat(beat)]
  const barPhase = beat => mod(beat, BAR) / BAR
  const phrasePhase = beat => mod(beat, PHRASE) / PHRASE
  const sixteenth = beat => Math.floor(mod(beat, BAR) * 4)
  // The next 1/div-of-a-beat grid line at or after `beat` (div 4 = the next 16th).
  const nextGrid = (beat, div = 4) => Math.ceil(beat * div - 1e-9) / div
  const crossed = (prev, beat, perBeat) => Math.floor(beat * perBeat + 1e-9) !== Math.floor(prev * perBeat + 1e-9)
  // The per-pad Speed is a musical division here: ¼ ½ 1 2 3 (triplets) 4 × the beat.
  const RATES = [.25, .5, 1, 2, 3, 4]
  function rateFor(speed) {
    if (!(speed > 0)) return 1
    let best = 1, d = Infinity
    for (const r of RATES) { const x = Math.abs(Math.log(speed / r)); if (x < d - 1e-12) { d = x; best = r } }
    return best
  }

  // ── the moves, as pure functions of the (rate-scaled) beat position ───────────────────────
  // Two-step: weight on the left on 1 and 3, on the right on 2 and 4. It holds the side, then
  // accelerates across and ARRIVES on the beat (a stomp), -1 = left … +1 = right.
  function stepSway(c) {
    const k = Math.floor(c), ph = c - k, side = mod(k, 2) === 0 ? -1 : 1, t = clamp((ph - .55) / .45, 0, 1)
    return side + (-side - side) * t * t * t
  }
  // Hip twist: flips direction on every beat, done within the first 22 % of it, with overshoot.
  function twistPose(c) { const k = Math.floor(c), dir = mod(k, 2) === 0 ? 1 : -1; return dir * (2 * snapIn(c - k) - 1) }
  // Backbeat clap: the halves open through beats 1 and 3 and are SHUT 7 % into 2 and 4. 0…1 open.
  function clapOpen(c) { const k = Math.floor(c), ph = c - k; return mod(k, 2) === 0 ? 1 - (1 - ph) * (1 - ph) : Math.max(0, 1 - ph / .07) }
  const isClapBeat = c => mod(Math.floor(c), 2) === 1
  // Pop & lock: six slices of the body. On the "one" everything locks to the centre; every 8th
  // after it one more slice pops out sideways; on the "and" of 4 they all flip (the fill).
  const POP_ORDER = [0, 5, 2, 3, 1, 4], POP_SIGN = [1, -1, -1, 1, 1, -1]
  function popState(step, out) {
    for (let j = 0; j < 6; j++) out[j] = 0
    const n = Math.min(step, 6)
    for (let i = 0; i < n; i++) out[POP_ORDER[i]] = POP_SIGN[i] * (step === 7 ? -1 : 1)
    return out
  }
  const popA = new Float64Array(6), popB = new Float64Array(6)
  function popSlices(c, out) {
    const s8 = Math.floor(c * 2 + 1e-9), ph = c * 2 - s8, step = mod(s8, 8), t = snapIn(clamp(ph, 0, 1), .3)
    popState(mod(step - 1, 8), popA); popState(step, popB)
    for (let j = 0; j < 6; j++) out[j] = popA[j] + (popB[j] - popA[j]) * t
    return out
  }
  // Vogue: a new held pose on every beat. [lean, twist, squash, split, roll, y]
  const POSES = [[0, 0, -.22, 0, 0, .1], [-.3, .25, .05, 0, -.12, 0], [.1, .8, .22, 0, .05, 0], [.3, -.25, .05, 0, .12, 0], [0, 0, .3, .32, 0, 0], [-.1, -.8, -.15, 0, -.05, .08], [-.22, .4, .28, .12, -.1, 0], [0, 0, -.12, .38, 0, .12]]
  const POSE_SEQ = [7, 1, 4, 3, 0, 6, 2, 5]
  const poseTmp = new Float64Array(6)
  function posePose(c, out = poseTmp) {
    const k = Math.floor(c), t = snapIn(c - k, .18), a = POSES[POSE_SEQ[mod(k - 1, 8)]], b = POSES[POSE_SEQ[mod(k, 8)]]
    for (let j = 0; j < 6; j++) out[j] = a[j] + (b[j] - a[j]) * t
    return out
  }
  // Build: the drop lands on the bar line nearest the hit, four bars later (3½ … 4½ bars away).
  const buildDrop = hitBeat => (Math.round(hitBeat / BAR) + BUILD_BARS) * BAR
  // The roll under a build: quarters, then 8ths, 16ths, 32nds as the drop comes (beats left → hits per beat).
  const buildDiv = left => left > 8 ? 1 : left > 4 ? 2 : left > 2 ? 4 : 8
  function buildState(beat, start, target) {
    const after = beat - target
    if (after >= 0) return { q: 1, div: 0, pulse: 0, alt: 1, after }
    const q = clamp((beat - start) / Math.max(.25, target - start), 0, 1), div = buildDiv(target - beat), c = beat * div
    return { q, div, pulse: kick(frac(c), 4), alt: mod(Math.floor(c), 2) ? 1 : -1, after }
  }
  // Drop on the one: the next bar line; a press just after a "one" (≤ DROP_LATE beat) slams at once.
  const dropTarget = hitBeat => mod(hitBeat, BAR) < DROP_LATE ? hitBeat : Math.ceil(hitBeat / BAR - 1e-9) * BAR
  // Echo: when the answers to a hit at `hitBeat` land.
  const echoTimes = (hitBeat, rate = 1) => ECHO_GAIN.map((g, j) => hitBeat + j * ECHO_STEP / rate)
  // The bank's own colours: one two-colour chord per bar, four bars to the phrase; it changes ON the one.
  const BAR_COLOURS = [[[1, .12, .5], [1, .68, .12]], [[.5, .18, 1], [.1, .88, 1]], [[1, .28, .08], [1, .86, .3]], [[.04, .82, .68], [.82, 1, .38]]]
  const barColours = beat => BAR_COLOURS[Math.floor(mod(beat, PHRASE) / BAR)]
  function hueRotate(c, turn, out, at) {
    const a = turn * 2 * Math.PI, co = Math.cos(a), si = Math.sin(a), k = (1 - co) / 3, s = si * .57735
    out[at] = clamp(c[0] * (co + k) + c[1] * (k - s) + c[2] * (k + s), 0, 1.5)
    out[at + 1] = clamp(c[0] * (k + s) + c[1] * (co + k) + c[2] * (k - s), 0, 1.5)
    out[at + 2] = clamp(c[0] * (k - s) + c[1] * (k + s) + c[2] * (co + k), 0, 1.5)
  }
  // Which beat line an effect may leave on (lines per beat): most on any beat, the two-beat
  // moves on a half-bar, pop & lock on the bar's one.
  const exitGrid = (slot, rate) => slot === STEP || slot === CLAP || slot === ROLL ? rate / 2 : slot === POP ? rate / 4 : Math.min(rate, 1)

  // ── the groove's own beat count ───────────────────────────────────────────────────────────
  // The lab's beat position (metronome / SyncClock) + an offset, so the groove's "one" can be
  // put where the music's is without touching the lab clock that banks 1–7 and tempo sync use.
  class GrooveClock {
    constructor() { this.offset = 0 }
    beat(pos) { return pos + this.offset }
    // "Now is bar beat `barBeat`" (0 = the one): moves the groove by less than half a bar.
    anchor(pos, barBeat = 0) {
      const cur = pos + this.offset, before = this.offset
      this.offset = barBeat + BAR * Math.round((cur - barBeat) / BAR) - pos
      return this.offset - before
    }
    // The lab clock jumped (the metronome started, or its BPM changed while it runs): keep the
    // count, and put whole groove beats on the metronome's clicks.
    relock(posBefore, posAfter) { const before = this.offset; this.offset = Math.round(posBefore + this.offset) - posAfter; return this.offset - before - (posBefore - posAfter) }
  }

  class Groove {
    constructor() {
      this.clock = new GrooveClock()
      this.out = new Float32Array(FLOATS)
      this.slots = SLOTS.map(() => ({ on: false, gated: false, w: 0, str: 0, hitBeat: 0, since: 1e3, land: 0, start: 0, target: 0, rate: 1 }))
      this.echoes = []
      this.turn = 0; this.turnTarget = 0; this.prev = null; this.presence = 0
      this.slices = new Float64Array(6)
    }
    reset(keepClock = false) {
      for (const s of this.slots) { s.on = s.gated = false; s.w = s.str = 0; s.since = 1e3 }
      this.echoes.length = 0; this.turnTarget = this.turn; this.prev = null; this.out.fill(0)
      if (!keepClock) this.clock.offset = 0
    }
    // The groove beat moved by `delta` (anchor / relock): every stored beat moves with it.
    shift(delta) {
      if (!delta) return
      for (const s of this.slots) { s.hitBeat += delta; s.land += delta; s.start += delta; s.target += delta }
      for (const e of this.echoes) e.at += delta
      if (this.prev != null) this.prev += delta
    }
    anchor(pos, barBeat = 0) { this.shift(this.clock.anchor(pos, barBeat)) }
    relock(posBefore, posAfter) { this.shift(this.clock.relock(posBefore, posAfter)) }
    // A hit on slot i at groove beat `beat`. strength = velocity × intensity (0…2).
    // opts: gate (a held gate-mode key: the level follows the key), speed, size.
    hit(slot, strength, beat, opts) {
      const s = this.slots[slot]
      if (!s || !(strength > 0) || !Number.isFinite(beat)) return false
      const gated = !!(opts && opts.gate), rate = rateFor(opts && opts.speed), size = clamp(opts && opts.size > 0 ? opts.size : 1, .3, 3)
      // Build: a second tap while it is still rising calls it off.
      if (slot === BUILD && s.on && !s.gated && !gated && beat < s.target) { s.on = false; return true }
      s.on = true; s.gated = gated; s.str = Math.min(2, strength); s.hitBeat = beat; s.since = 0; s.rate = rate
      if (slot === HAT) s.land = nextGrid(beat, 4 * rate)
      if (slot === BUILD) { s.start = beat; s.target = buildDrop(beat) }
      if (slot === DROP) { s.start = beat; s.target = dropTarget(beat) }
      if (slot === ECHO) { echoTimes(beat, rate).forEach((at, j) => this.echoes.push({ at, g: s.str * ECHO_GAIN[j], j, size })); if (this.echoes.length > 24) this.echoes.splice(0, this.echoes.length - 24) }
      if (slot === TURN) this.turnTarget += TURN_STEP * size * Math.min(1, s.str)
      return true
    }
    alive() { return this.out[GV.on] > 0 }
    // One frame. inp: env[16] (each effect's envelope × amount, from the engine), size[16],
    // speed[16], bank (Bank 8 is selected), ambient / look (0…1, the bank's idle groove and its
    // own colours), bpm. Returns the packed pose (this.out).
    step(dt, beat, inp) {
      const o = this.out, sl = this.slots, env = inp.env || [], prev = this.prev == null ? beat : this.prev
      o.fill(0); this.prev = beat
      if (!(dt >= 0)) dt = 0
      this.presence += ((inp.bank ? 1 : 0) - this.presence) * (1 - Math.exp(-dt / .3))
      if (!inp.bank && this.presence < .002) this.presence = 0
      let active = 0
      for (let i = 0; i < 16; i++) {
        const s = sl[i], e = Math.max(0, +env[i] || 0)
        s.since += dt; s.rate = rateFor(inp.speed ? inp.speed[i] : 1)
        let target
        if (s.gated) target = e
        else if (i === BUILD || i === DROP) {
          if (s.on && beat >= s.target + (i === BUILD ? BUILD_TAIL : DROP_TAIL)) s.on = false
          target = s.on ? s.str : 0
        } else {
          const floor = RIDE_FLOOR * s.str
          if (s.on && e < floor && crossed(prev, beat, exitGrid(i, s.rate))) s.on = false
          target = s.on ? Math.max(e, floor) : 0
        }
        // Gate mode follows the key exactly; a Trigger-mode ride lets go in EXIT_S once it leaves.
        s.w = s.gated || target >= s.w ? target : Math.max(target, s.w - dt / EXIT_S * Math.max(.25, s.str))
        if (s.w < .0005) s.w = 0
        if (s.w > 0) active++
      }
      const b = beat, size = i => clamp(inp.size && inp.size[i] > 0 ? inp.size[i] : 1, .3, 3), punch = s => s.w > 0 ? s.str * Math.exp(-s.since / PUNCH_S) : 0
      let y = 0, sq = 0, sway = 0, lean = 0, tw = 0, pump = 0, split = 0, burst = 0, wAmp = 0, wPh = 0, bandPos = 0, bandStr = 0, shim = 0, roll = 0, sliceOn = 0
      let flash = 0, dim = 0, hue = 0, white = 0, yaw = 0, zoom = 0, pitch = 0, trails = 0, wipe = 0, aR = 0, aU = 0, aN = 0, psize = 0
      const slices = this.slices; slices.fill(0)
      let s, A, z, ph, k1, p, c
      // A · Bounce: lands (squashed) ON every beat, in the air between; the "one" hops highest.
      s = sl[BOUNCE]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(BOUNCE); ph = frac(b * s.rate); p = punch(s); const ac = .7 + .3 * accent(b)
        y += A * z * (.42 * arc(ph) * ac - .07 * kick(ph, 7)) - .1 * p; sq += A * (.24 * kick(ph, 7) - .12 * arc(ph)) + .25 * p; flash += A * .12 * kick(ph, 9) }
      // S · Two-step: left on 1 and 3, right on 2 and 4, arriving on the beat with a stomp.
      s = sl[STEP]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(STEP); c = b * s.rate; ph = frac(c); const x = stepSway(c)
        sway += A * z * .46 * x; lean += A * .15 * x; roll += A * .06 * x; sq += A * .1 * kick(ph, 8); y -= A * .04 * kick(ph, 8) }
      // D · Beat pump: out ON every beat, back before the next; the "one" is the biggest.
      s = sl[KICK]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(KICK); ph = frac(b * s.rate); p = punch(s); k1 = kick(ph, 5.5); const ac = accent(b)
        pump += A * z * .3 * k1 * (.65 + .35 * ac) + .18 * p * z * (1 - k1); flash += A * .5 * k1 * ac + .2 * p; aR += A * 24 * kick(ph, 14) * ac; psize += A * .25 * k1
        if (barBeat(b) === 0 && s.rate <= 1) zoom += A * .07 * k1 }
      // F · Offbeat: answers on every "and" (wide, flat, a colour flick).
      s = sl[AND]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(AND); ph = frac(b * s.rate + .5); p = punch(s); k1 = kick(ph, 6)
        sq += A * .2 * k1; pump += A * z * .13 * k1 + .12 * p; hue += A * .1 * k1; flash += A * .28 * k1 + .15 * p; psize += A * .2 * k1 }
      // G · Hip twist: the body twists the other way on every beat.
      s = sl[TWIST]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(TWIST); c = b * s.rate; ph = frac(c)
        tw += A * z * .85 * twistPose(c); pump += A * .05 * kick(ph, 8); flash += A * .1 * kick(ph, 9) }
      // H · Sidechain: ducks ON the beat and swells back INTO the next; biggest into the "one".
      s = sl[DUCK]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(DUCK); ph = frac(b * s.rate); const d = kick(ph, 4.5), sw = swell(ph, 2.5) * (barBeat(b) === 3 ? 1 : .55)
        pump += A * z * (-.26 * d + .22 * sw); dim += A * .6 * d; flash += A * .4 * sw; psize += A * .3 * sw }
      // J · Backbeat clap: opens through 1 and 3, claps shut with a flash on 2 and 4.
      s = sl[CLAP]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(CLAP); c = b * s.rate; ph = frac(c); p = punch(s)
        split += A * z * .5 * clapOpen(c); flash += .35 * p
        if (isClapBeat(c)) { k1 = kick(ph, 7); flash += A * .9 * k1; white += A * .45 * kick(ph, 10); pump += A * z * .14 * k1; aR += A * 18 * kick(ph, 14) } }
      // K · Sixteenths: a band of light climbs the body one step per 16th; the hit lands on the next 16th.
      s = sl[HAT]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(HAT); flash += .2 * punch(s)
        if (b >= s.land - 1e-6) { c = b * 4 * s.rate; const st = Math.floor(c), q = mod(st, 4); ph = c - st
          bandPos = -1.15 + 2.3 * (q + .5) / 4; bandStr += A * (q === 0 ? 1.5 : 1) * kick(ph, 3.2); shim += A * z * .06 * (mod(st, 2) === 0 ? 1 : -1) * kick(ph, 3); psize += A * .2 * kick(ph, 4); flash += A * .06 * kick(ph, 5) } }
      // L · Step turn: an eighth of a turn on every beat (a quarter on the "one"), and it stays turned.
      s = sl[TURN]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(TURN); c = b * s.rate; ph = frac(c)
        if (s.on && crossed(prev, b, s.rate) && b > prev) this.turnTarget += TURN_STEP * z * Math.min(1, A) * (barBeat(b) === 0 && s.rate <= 1 ? 2 : 1)
        zoom += A * .04 * kick(ph, 6); flash += A * .1 * kick(ph, 9) }
      // Q · Body roll: a sideways wave climbs the body, its crest at the head on the beat.
      s = sl[ROLL]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(ROLL); ph = frac(b * s.rate)
        wAmp += A * z * .26 * (.7 + .3 * kick(ph, 3)); wPh = mod(Math.PI * b * s.rate + 1.29, 2 * Math.PI) }
      // W · Pop & lock: slices pop out on the 8ths, flip on the "and" of 4, lock on the "one".
      s = sl[POP]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(POP); c = b * s.rate; popSlices(c, popB)
        for (let j = 0; j < 6; j++) slices[j] += A * z * .34 * popB[j]
        sliceOn = 1; flash += A * (mod(Math.floor(c * 2 + 1e-9), 8) === 0 ? .32 : .14) * kick(frac(c * 2), 8) }
      // E · Echo: the hit now, then three answers a dotted eighth apart.
      if (this.echoes.length) { let E = 0, n = 0
        for (const e of this.echoes) { const x = b - e.at; if (x >= 2) continue; this.echoes[n++] = e; if (x >= 0) { const v = e.g * kick(x, 5); E += v; hue += .06 * e.j * v; pump += .3 * v * e.size; burst += .22 * v * e.size } }
        this.echoes.length = n; if (n) active++
        flash += .5 * E; psize += .3 * E }
      // R · Vogue: a new pose on every beat, snapped into and held.
      s = sl[POSE]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(POSE); c = b * s.rate; ph = frac(c); const P = posePose(c)
        lean += A * z * P[0]; tw += A * z * P[1]; sq += A * P[2]; split += A * z * P[3]; roll += A * P[4]; y += A * P[5]
        dim += A * .3 * swell(clamp((ph - .82) / .18, 0, 1), 1); flash += A * .22 * kick(ph, 10) }
      // T · Long exposure: each beat is one exposure. Trails smear a slow sweep; the beat wipes it.
      s = sl[GHOST]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(GHOST); c = b * s.rate; ph = frac(c)
        trails = Math.max(trails, Math.min(1, A)); if (ph < .1) wipe = Math.max(wipe, .85 * Math.min(1, A))
        yaw += A * z * .45 * (mod(Math.floor(c), 2) === 0 ? 1 : -1) * (ph - .5); pitch += A * .08 * Math.sin(ph * Math.PI); dim += .3 * Math.min(1, A) }
      // Y · Build: four bars of rising roll (quarters → 8ths → 16ths → 32nds), then the drop on the one.
      s = sl[BUILD]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(BUILD); const B = buildState(b, s.start, s.target)
        if (B.after < 0) { const q = B.q
          pump += A * (-.24 * q + .1 * B.pulse * (.4 + .6 * q) * z); y += A * .45 * q * q; sq -= A * .15 * q; flash += A * B.pulse * (.15 + .5 * q); white += A * .45 * q * q * q
          shim += A * .05 * q * B.alt * z; hue += A * .25 * q; trails = Math.max(trails, .5 * q * Math.min(1, A)); psize += A * .3 * q * B.pulse; this.turnTarget += dt * A * q * q * 5
        } else { const x = B.after
          pump += A * z * .6 * kick(x, 2.2); burst += A * z * .5 * kick(x, 1.8); flash += A * 1.3 * kick(x, 3); white += A * .8 * kick(x, 6); aR += A * 65 * kick(x, 10); aN += A * 30 * kick(x, 10); zoom += A * .15 * kick(x, 2.5) } }
      // U · Drop on the one: winds up until the next bar line, slams on it, rides the bar out.
      s = sl[DROP]; if (s.w > 0) { A = Math.min(1.5, s.w); z = size(DROP); p = punch(s)
        if (b < s.target) { const q = clamp((b - s.start) / Math.max(.05, s.target - s.start), 0, 1), w2 = .25 + .75 * Math.pow(q, 1.5)
          pump += A * -.32 * w2 - .08 * p; dim += A * .5 * q; sq += A * .18 * q; flash += A * .25 * swell(q, 4)
        } else { const x = b - s.target
          pump += A * z * (.7 * kick(x, 3.5) + .14 * kick(frac(b), 5) * Math.max(0, 1 - x / DROP_TAIL)); burst += A * z * .55 * kick(x, 2.5); flash += A * 1.5 * kick(x, 4); white += A * .9 * kick(x, 7)
          aR += A * 70 * kick(x, 12); aN += A * 25 * kick(x, 12); zoom += A * .18 * kick(x, 3) } }
      // The bank's idle groove (only while Bank 8 is selected): the beat is visible at rest.
      const amb = this.presence * clamp(+inp.ambient || 0, 0, 1)
      if (amb > 0) { ph = frac(b); const ac = accent(b)
        y -= amb * .05 * kick(ph, 6) * ac; pump += amb * .04 * kick(ph, 7) * ac; flash += amb * .16 * kick(ph, 7) * ac; psize += amb * .12 * kick(ph, 7) * ac; yaw += amb * .07 * Math.sin(Math.PI * b) }
      // The turn eases to its target in about a tenth of a beat and never unwinds.
      const bsec = 60 / (inp.bpm > 0 ? inp.bpm : 120)
      this.turn += (this.turnTarget - this.turn) * (1 - Math.exp(-dt / (.18 * bsec)))
      if (this.turn > 2 * Math.PI && this.turnTarget > 2 * Math.PI) { this.turn -= 2 * Math.PI; this.turnTarget -= 2 * Math.PI }
      yaw += this.turn
      const look = this.presence * clamp(+inp.look || 0, 0, 1)
      o[GV.y] = clamp(y, -1, 1.5); o[GV.squash] = clamp(sq, -.5, .6); o[GV.sway] = clamp(sway, -2, 2); o[GV.lean] = clamp(lean, -.8, .8)
      o[GV.twist] = clamp(tw, -3, 3); o[GV.pump] = clamp(pump, -.6, 2); o[GV.split] = clamp(split, 0, 2); o[GV.burst] = clamp(burst, 0, 2)
      o[GV.waveAmp] = clamp(wAmp, 0, 1.5); o[GV.wavePhase] = wPh; o[GV.bandPos] = bandPos; o[GV.bandStr] = clamp(bandStr, 0, 3)
      o[GV.shimmy] = clamp(shim, -.5, .5); o[GV.roll] = clamp(roll, -.5, .5); o[GV.sliceOn] = sliceOn
      for (let j = 0; j < 6; j++) o[GV.slices + j] = clamp(slices[j], -2, 2)
      o[GV.pointSize] = clamp(psize, -.5, 1.5); o[GV.flash] = clamp(flash, 0, 2.5); o[GV.dim] = clamp(dim, 0, .9); o[GV.hue] = hue; o[GV.white] = clamp(white, 0, .9)
      o[GV.yaw] = yaw; o[GV.zoom] = clamp(zoom, 0, .4); o[GV.pitch] = clamp(pitch, -.4, .4); o[GV.trails] = clamp(trails, 0, 1); o[GV.wipe] = clamp(wipe, 0, 1)
      o[GV.accRadial] = clamp(aR, 0, 120); o[GV.accUp] = aU; o[GV.accRandom] = clamp(aN, 0, 60)
      o[GV.look] = look
      if (look > 0) { const cols = barColours(b); hueRotate(cols[0], hue, o, GV.colA); hueRotate(cols[1], hue, o, GV.colB) }
      // While Bank 8 is selected a shape change takes two beats (tempo-locked) instead of morphTime.
      o[GV.morphBeats] = inp.bank ? 2 : 0
      o[GV.active] = active
      o[GV.on] = active > 0 || amb > 0 ? 1 : 0
      for (let i = 0; i < FLOATS; i++) if (!Number.isFinite(o[i])) o[i] = 0
      return o
    }
  }
  const api = {
    GROOVE_SLOTS: SLOTS, GROOVE_FLOATS: FLOATS, GV, GROOVE_BAR: BAR, GROOVE_PHRASE: PHRASE, GROOVE_RIDE_FLOOR: RIDE_FLOOR, GROOVE_BUILD_TAIL: BUILD_TAIL, GROOVE_DROP_TAIL: DROP_TAIL, GROOVE_ECHO_STEP: ECHO_STEP, GROOVE_ECHO_GAIN: ECHO_GAIN, GROOVE_ACCENT: ACCENT, GROOVE_RATES: RATES,
    grooveKick: kick, grooveSwell: swell, grooveArc: arc, grooveSnapIn: snapIn, grooveAccent: accent, grooveBarBeat: barBeat, grooveBarPhase: barPhase, groovePhrasePhase: phrasePhase, grooveSixteenth: sixteenth, grooveNextGrid: nextGrid, grooveRate: rateFor,
    grooveStepSway: stepSway, grooveTwistPose: twistPose, grooveClapOpen: clapOpen, groovePopSlices: popSlices, groovePose: posePose, grooveBuildDrop: buildDrop, grooveBuildDiv: buildDiv, grooveBuildState: buildState, grooveDropTarget: dropTarget, grooveEchoTimes: echoTimes, grooveBarColours: barColours, grooveExitGrid: exitGrid,
    GrooveClock, Groove
  }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
