(function (root) {
  'use strict'
  // 2026-11-09 AUTO VJ. .
  // A second pair of hands on the same instrument. It plays the lab's own effects the way a VJ
  // does: a BED (one or two held effects that carry the phrase), ACCENTS (a rhythm pattern of hits,
  // repeated bar after bar so it reads as a groove), a FILL into every phrase boundary, and at the
  // bigger boundary (a SECTION of 16 or 32 bars) a new bank, sometimes a new shape, and a drop on
  // the "one". Everything is counted in beats of the lab clock; nothing is timed in seconds.
  //
  // Pure: the beat position goes in, EVENTS come out (hit / hold / level / release / shape, plus
  // section / phrase / bar / state for the screen and the tests). app.js turns them into the same
  // app.fire() calls a key makes. Same seed + same inputs = the same set, event for event.
  //
  // Handing back: any hit the player plays (AutoVJ.manual) or holds puts it in FOLLOW at once: no
  // accents, the bed kept quietly under him. After `returnBars` whole bars without him it steps
  // back up on a bar line (LEAD), one thinner bar first.
  const C = typeof module !== 'undefined' ? require('./effects.js') : root.VizCore
  const BAR = 4, STEPS = 16
  const DEFAULTS = { on: false, energy: .6, variety: .5, favourites: .6, returnBars: 2, flash: false }
  // Energy 0…1 → tier 0 (only the bed) · 1 (sparse) · 2 (a groove) · 3 (driving).
  const TIERS = [.18, .42, .66], TIER_HYST = .04
  // While the player plays, the bed stays at this share of its level.
  const FOLLOW = .45
  // No two bright flashes closer than this (the larger of the two): at most one a bar, and never
  // more than one every two seconds at any tempo.
  const FLASH_BEATS = 4, FLASH_SECONDS = 2
  // A late frame still plays hits up to this many 16ths old; older ones are dropped, never bunched.
  const LATE_STEPS = 4
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const mod = (x, m) => ((x % m) + m) % m

  // ── what each effect is good for ─────────────────────────────────────────────────────────
  // role: b = a bed (held for bars) · a = an accent (a hit) · x = either · p = only as a planned
  //       move (Drop on the one is fired a beat early so it slams on the section's "one").
  // heat: 0 calm · 1 mid · 2 big.
  // class: f = a bright flash (rationed, see FLASH_*) · s = strobe / flicker (never, unless
  //        auto.flash) · g = glitch (one short spice per phrase at most, unless auto.flash) · - = never.
  const TABLE = [
    'pulse a1|implode a1|shock a2|scatter a2|twist a1|spin a1|flash a2f|hue a0|invert a2f|jitter a1|glitch a2g|ripple x0|squash a1|stretch a1|explode a2f|freeze a1-|vortex x1|rain a0|wobble x0|strobe a2s|shrink a0|grow a0|trail b0|split a1|camera a1|morph a1-',
    'spike-radial a1|spike-urchin a1|spike-thorns a2|spike-shards a1|spike-starburst a2f|spike-pulse a1|spike-helix x1|spike-wave x1|spike-anemone b0|spike-rings x1|spike-needles a1|spike-glitch a2g|spike-fractal a2|spike-side a1|spike-breathe b0|spike-crown a1',
    'flow-melt b0|flow-drip a0|flow-pour a0|flow-splash a1|flow-ripple x0|flow-unfurl b0|flow-honey b0|flow-swell b0|flow-ink b1|flow-ribbons b1|flow-breathe b0|flow-lava b0|flow-tension x0|flow-current x1|flow-bubbles x0|flow-whirlpool b1',
    'swarm-murmur b1|swarm-birds a1|swarm-magnet x1|swarm-repel a1|swarm-gravity a2|swarm-orbit b1|swarm-tornado b1|swarm-school b1|swarm-fireflies b0|swarm-predator a1|swarm-galaxy b0|swarm-bees x1|swarm-dandelion a0|swarm-flocks b1|swarm-migration b1|swarm-gnats b0',
    'mirror-k3 b1|mirror-k4 b1|mirror-k6 b1|mirror-k8 b1|mirror-lr b0|mirror-tb b0|mirror-quad b1|mirror-plane b1|mirror-tile b1|mirror-tunnel b1|mirror-echo b0|mirror-ring b1|mirror-slide a1|mirror-fractal b1|mirror-strobe a2|mirror-prism x1',
    'glitch-slice a2g|glitch-stutter a2g|glitch-crush a2g|glitch-rgb a2g|glitch-tear a2g|glitch-freeze a2g|glitch-strobe a2s|glitch-mosh a2g|glitch-blocks a2g|glitch-invert a2s|glitch-shake a2g|glitch-roll a2g|glitch-noise a2s|glitch-echo a2g|glitch-mirror a2g|glitch-bits a2g',
    'drop-hit a1|drop-ripple a0|drop-splash a2|drop-wobble a1|drop-squash a1|drop-stretch a1|drop-spin a1|drop-shiver x0|drop-rain b0|drop-pinch a1|drop-snap a2|drop-boil b1|drop-freeze b0|drop-glow b0|drop-breathe b0|drop-merge a2',
    'grv-bounce b1|grv-step b1|grv-pump b2|grv-and b1|grv-twist b1|grv-duck b0|grv-clap b1s|grv-hat b1|grv-turn b1|grv-roll b0|grv-pop b1|grv-echo a1|grv-pose b1|grv-ghost b0|grv-build p2s|grv-drop p2f'
  ]
  const ROLE = Object.create(null)
  for (const row of TABLE) for (const cell of row.split('|')) { const [id, tag] = cell.split(' '); ROLE[id] = { role: tag[0], heat: +tag[1], cls: tag[2] || '' } }
  const SPEC = Object.fromEntries(C.effects.map(e => [e.id, e]))
  // Which banks suit which energy (the centre of where each one sits), and how often each leads a section.
  const BANK_HEAT = { 1: .6, 2: .75, 3: .22, 4: .42, 5: .55, 6: .9, 7: .32, 8: .68 }
  const BANK_BASE = { 1: 1, 2: 1, 3: 1, 4: 1, 5: .8, 6: .6, 7: .7, 8: 1.2 }
  // Rhythm patterns per tier, one string per bar (a two-string pattern alternates): voice A B C D
  // and the 16th it lands on (0 = the "one", 4 = beat 2, 8 = beat 3, 12 = beat 4).
  const PATTERNS = [
    [['A0', ''], ['A0', 'A8']],
    [['A0 B8'], ['A0 A8 B12', 'A0 A8'], ['A0 B6 A8', 'A0 B6 A8 B14']],
    [['A0 A4 A8 A12 B6 B14'], ['A0 B4 A8 B12 C10', 'A0 B4 A8 B12 C10 C14'], ['A0 A6 A12 B10', 'A0 A6 A12 B8'], ['A0 B4 A7 A8 B12']],
    [['A0 A4 A8 A12 B4 B12 C2 C6 C10 C14'], ['A0 A6 A12 B4 B12 C3 C9 C14', 'A0 A6 A12 B4 B12 C3 C9 D14'], ['A0 B4 A8 B12 C2 C6 C10 C14 D7 D15'], ['A0 A3 A6 A8 A11 A14 B4 B12', 'A0 A3 A6 A8 A11 A14 B4 B12 C15']]
  ]
  // The last half-bar of a phrase (it replaces the pattern from beat 3), by tier.
  const FILLS = ['', 'B12 B14', 'A8 B10 B12 C14', 'A8 C10 B12 C13 B14 C15']
  const parsePattern = line => line ? line.split(' ').map(t => ({ voice: 'ABCD'.indexOf(t[0]), step: +t.slice(1) })) : []
  // How hard a step is played: the "one" hardest, then 3, then 2 and 4, the "and"s, the 16ths between.
  const stepAccent = st => st === 0 ? 1 : st === 8 ? .88 : st % 4 === 0 ? .8 : st % 2 === 0 ? .66 : .5
  // The shape of a section's energy, phrase by phrase (0…1).
  const ARCS = {
    rise: (k, K) => .35 + .65 * k / Math.max(1, K - 1),
    wave: k => k % 2 ? 1 : .55,
    late: (k, K) => k === K - 1 ? 1 : k >= K / 2 ? .75 : .5,
    dip: (k, K) => k === 0 ? .9 : .3 + .7 * (k - 1) / Math.max(1, K - 2),
    plateau: (k, K) => k === K - 1 ? 1 : .8
  }

  // ── a small seeded random source (mulberry32), keyed so a bar's plan depends only on its number ──
  function mix(a, b) { let h = (a ^ Math.imul((b | 0) + 0x9e3779b9, 0x85ebca6b)) >>> 0; h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15; return h >>> 0 }
  function rng(seed, a, b) {
    let s = mix(mix(seed >>> 0, a), b)
    return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296 }
  }
  function pick(r, items, weight) {
    let total = 0; const w = items.map(it => { const x = Math.max(0, weight ? weight(it) : 1); total += x; return x })
    if (!(total > 0)) return null
    let x = r() * total
    for (let i = 0; i < items.length; i++) { x -= w[i]; if (x < 0) return items[i] }
    return items[items.length - 1]
  }

  // ── what the player likes: the stars, and the settings each star was given (favouritesLog) ─────
  function tuneFrom(entry) {
    const e = SPEC[entry.id], out = C.tuneDefaults(e), p = entry.params || {}
    for (const [key, from] of [['speed', 'speed'], ['amount', 'intensity'], ['size', 'size'], ['colour', 'colour'], ['sustain', 'hold']]) {
      const d = C.effectParams[key]
      if (typeof p[from] === 'number' && Number.isFinite(p[from])) out[key] = clamp(p[from], d.min, d.max)
    }
    return out
  }
  // The scheduler's view of the lab state: which effects may play, which are starred, how each
  // starred one was set when he starred it, and the shapes he starred things on.
  function autoWorld(state) {
    const fav = {}, likes = {}, tunes = {}, off = {}, shapeLikes = {}
    let favCount = 0
    for (const e of C.effects) { const c = state?.effects?.[e.id]; if (!c || c.enabled === false || !(c.amount > 0)) off[e.id] = true; else if (c.favourite) { fav[e.id] = true; favCount++ } }
    for (const entry of state?.favouritesLog || []) {
      if (!entry || !SPEC[entry.id]) continue
      if (entry.on === false) { delete tunes[entry.id]; continue }
      likes[entry.id] = (likes[entry.id] || 0) + 1; tunes[entry.id] = tuneFrom(entry)
      const shape = entry.lab?.shape, k = typeof shape === 'string' ? C.shapes.indexOf(shape) : -1
      if (k >= 0) shapeLikes[k] = (shapeLikes[k] || 0) + 1
    }
    for (const id of Object.keys(tunes)) if (!fav[id]) delete tunes[id]
    return { fav, favCount, likes, tunes, off, shape: Number.isInteger(state?.shape) ? state.shape : 0, shapeLikes }
  }
  // How much more often a starred effect is chosen (1 = like any other).
  function favouriteWeight(id, world, amount) {
    if (!world.fav[id]) return 1
    return 1 + amount * (8 + Math.min(2, .5 * ((world.likes[id] || 1) - 1)))
  }
  const playable = (id, world) => !!ROLE[id] && !!SPEC[id] && !world.off[id]
  // Which classes may play: a strobe never, a glitch only as the phrase's one spice, unless auto.flash.
  const classOk = (cls, flash) => cls === '' || cls === 'f' || (flash && (cls === 's' || cls === 'g'))
  function pool(bank, kind, world, flash) {
    return C.banks.find(b => b.id === bank).effects.filter(id => { const r = ROLE[id]; return playable(id, world) && (r.role === kind || r.role === 'x') && classOk(r.cls, flash) })
  }
  function tierOf(E, cur) {
    let t = E < TIERS[0] ? 0 : E < TIERS[1] ? 1 : E < TIERS[2] ? 2 : 3
    if (cur == null || t === cur) return t
    // Hysteresis: a level sitting on a threshold does not flip the pattern every bar.
    if (t > cur && E < TIERS[cur] + TIER_HYST) return cur
    if (t < cur && E > TIERS[cur - 1] - TIER_HYST) return cur
    return t
  }
  // The energy a bar is played at: the dial × the section's arc; with 🎤 Listen, what the room
  // sounds like × the dial, and the arc only colours it.
  function energyFor(ctx, arc) {
    const dial = clamp(+ctx.energy || 0, 0, 1)
    if (ctx.heard != null && Number.isFinite(ctx.heard)) return clamp(clamp(ctx.heard, 0, 1) * (.4 + .9 * dial) * (.8 + .2 * arc), 0, 1)
    return clamp(dial * (.55 + .6 * arc), 0, 1)
  }
  const flashGap = bpm => Math.max(FLASH_BEATS, FLASH_SECONDS * (bpm > 0 ? bpm : 120) / 60)
  const isFlash = id => ROLE[id].cls === 'f' || ROLE[id].cls === 's'

  // ── 🎤 Listen → how much energy is in the room (0…1) ──────────────────────────────────────
  // Fed once a frame with the bands the droplet already uses (core/droplet.js AudioBands; `level`
  // is the raw loudness). Loudness is read against the loudest it has been lately (a slow peak,
  // ~40 s), so a breakdown reads as quiet in a loud room and a small speaker still fills the range.
  const EAR_FLOOR = .03, EAR_SILENCE = .006, EAR_RANGE_DB = 20
  class AutoEar {
    constructor() { this.reset() }
    reset() { this.fast = 0; this.slow = 0; this.ref = EAR_FLOOR; this.energy = 0; this.active = false; this.surge = false; this.onsets = 0 }
    update(dt, bands, gain = 1) {
      if (!bands || !(dt > 0)) { if (!bands) { this.active = false; this.surge = false } return this.active ? this.energy : null }
      const x = Math.max(0, +bands.level || 0) * (gain > 0 ? gain : 1)
      this.fast += (x - this.fast) * (1 - Math.exp(-dt / .35)); this.slow += (x - this.slow) * (1 - Math.exp(-dt / 6))
      this.ref = Math.max(this.fast, this.ref * Math.exp(-dt / 40), EAR_FLOOR)
      // Onsets per second, smoothed: a busy passage reads a little hotter than a held chord as loud.
      this.onsets += ((bands.onset > 0 ? 1 / dt : 0) - this.onsets) * (1 - Math.exp(-dt / 2))
      let e = this.fast < EAR_SILENCE ? 0 : clamp(1 + 20 * Math.log10(this.fast / this.ref) / EAR_RANGE_DB, 0, 1)
      e = clamp(e * (.85 + .15 * Math.min(1, this.onsets / 4)), 0, 1)
      this.energy += (e - this.energy) * (1 - Math.exp(-dt / .6))
      // A surge: it just got much louder than it has been for the last bars (the drop came in).
      this.surge = this.slow > EAR_SILENCE && this.fast > this.slow * 1.6 && this.energy > .5
      this.active = true
      return this.energy
    }
  }

  class AutoVJ {
    constructor(seed = 1) { this.seed = seed >>> 0; this.reset() }
    reset() {
      this.on = false; this.state = 'lead'; this.origin = 0; this.off = 0; this.last = 0; this.g = -1; this.curBar = -1
      this.sec = null; this.secIdx = -1; this.secStart = 0; this.nextSec = null; this.prevBanks = []
      this.ph = null; this.phIdx = -1; this.phStart = 0; this.phCount = 0
      this.hits = []; this.held = {}; this.boost = 0; this.recent = {}
      this.manualFlag = false; this.manualPos = -1e9; this.reentry = 0; this.lostFlag = false; this.rehold = false
      this.lastFlash = -1e9; this.lastDropBar = -1e9; this.lastSpice = -1e9; this.built = false; this.surge = false
      this.world = null; this.E = 0
    }
    // Switch on at lab beat `beat`. The bar it is pressed in is bar 1 of the first phrase (pressed
    // in the bar's last beat and a half: the next bar is, and only the bed comes in until then).
    start(beat, ctx, seed) {
      this.reset(); if (seed != null) this.seed = seed >>> 0
      if (!Number.isFinite(beat)) beat = 0
      const ph = mod(beat, BAR), ev = []
      this.on = true; this.origin = beat - ph + (ph < 2.5 ? 0 : BAR); this.last = beat
      const rel = beat - this.origin
      this.g = Math.floor(rel * 4 + 1e-6)
      this.world = this.readWorld(ctx)
      ev.push({ type: 'state', state: 'lead', at: rel })
      this.enterSection(0, ctx, ev); this.enterPhrase(0, ctx, ev)
      if (rel >= 0) { this.curBar = 0; this.planBar(0, ctx); if (rel * 4 - this.g < .5) this.emitStep(this.g, ctx, ev) }
      this.reconcile(ev, rel)
      if (rel >= 0) ev.push({ type: 'bar', bar: 1, tier: this.ph.tier, energy: Math.round(this.E * 1000) / 1000, state: this.state, bank: this.sec.bank, at: 0 })
      return this.stamp(ev)
    }
    // Switch off: every bed is let go. Hits already ringing play out on their own envelope.
    stop() {
      const ev = [], at = this.last - this.origin
      for (const id of Object.keys(this.held)) ev.push({ type: 'release', id, at })
      ev.push({ type: 'state', state: 'off', at })
      this.stamp(ev); this.reset()
      return ev
    }
    // the player played something (a key, a pad, a hand): the next advance() steps back at once.
    manual() { if (this.on) this.manualFlag = true }
    // The engine was cleared under it (Backspace, a preset, the tab was hidden): the beds may be
    // gone. They are held again on the next bar line (and one it no longer wants is still let go).
    lost() { if (this.on) this.lostFlag = true }
    readWorld(ctx) { const w = typeof ctx?.world === 'function' ? ctx.world() : ctx?.world; return w || this.world || autoWorld(null) }
    stamp(ev) { for (const e of ev) { e.at = Math.round(e.at * 1e6) / 1e6; e.beat = Math.round((e.at + this.origin - this.off) * 1e6) / 1e6 } return ev }
    // One frame: the lab beat position now → the events that fell due since the last call.
    advance(beat, ctx) {
      const ev = []
      if (!this.on || !Number.isFinite(beat)) return ev
      let pos = beat + this.off, jumped = false
      const d = pos - this.last
      // The lab clock jumped (the metronome started, the tab slept): keep the bar count, take the
      // clock's new bar phase, and play nothing for the gap.
      if (d < -.5 || d > 16) { this.off += BAR * Math.round((this.last - pos) / BAR); pos = beat + this.off; jumped = true }
      else if (d < 0) pos = this.last
      this.last = pos
      const rel = pos - this.origin
      if (this.manualFlag || ctx.holding) {
        this.manualFlag = false; this.manualPos = pos
        if (this.state === 'lead') { this.state = 'follow'; ev.push({ type: 'state', state: 'follow', at: rel }); this.reconcile(ev, rel) }
      }
      if (ctx.surge) this.surge = true   // answered on the next bar line
      const g = Math.floor(rel * 4 + 1e-6)
      if (jumped) { const b = Math.floor(g / STEPS); if (b >= 0 && b !== this.curBar) this.barLine(b, ctx, ev); this.g = g; return this.stamp(ev) }
      for (let s = this.g + 1; s <= g; s++) {
        const b = Math.floor(s / STEPS), st = s - b * STEPS
        if (b < 0) continue
        if (st === 0) this.barLine(b, ctx, ev)
        if (st % 4 === 0) this.beatLine(b, st, ev)
        if (g - s < LATE_STEPS) this.emitStep(s, ctx, ev)
      }
      if (g > this.g) this.g = g
      return this.stamp(ev)
    }
    // ── a section: 16 or 32 bars on one bank ──
    planSection(index, ctx) {
      const r = rng(this.seed, 1, index), world = this.world, flash = !!ctx.flash, variety = clamp(+ctx.variety || 0, 0, 1), favAmt = clamp(+ctx.favourites || 0, 0, 1)
      const E = energyFor(ctx, .8), prev = this.prevBanks
      const banks = C.banks.map(b => b.id).filter(b => (b !== 6 || flash) && (pool(b, 'a', world, flash).length + pool(b, 'b', world, flash).length) > 0)
      const favIn = b => world.favCount ? C.banks.find(x => x.id === b).effects.filter(id => world.fav[id] && !world.off[id]).length / world.favCount : 0
      const bank = pick(r, banks, b => (b === prev[0] && banks.length > 1 ? 0 : 1) * (b === prev[1] ? .5 : 1) * BANK_BASE[b] * (1 - Math.min(.95, Math.abs(E - BANK_HEAT[b]) * 1.8)) * (1 + 3 * favAmt * favIn(b))) || 1
      const bars = r() < .2 + .6 * variety ? 16 : 32
      const phraseBars = r() < (E > .5 ? .65 : .3) ? 4 : 8, K = bars / phraseBars
      const arcName = pick(r, Object.keys(ARCS)), arc = Array.from({ length: K }, (_, k) => clamp(ARCS[arcName](k, K), 0, 1))
      const sec = { index, bank, bars, phraseBars, arcName, arc, shape: null, drop: null }
      if (index > 0) {
        // A drop on the section's "one" when it opens hot enough. Bank 8's own Drop on the one is
        // fired a beat early (it winds up and slams on the bar line by itself).
        if (tierOf(energyFor(ctx, arc[0])) >= 2) {
          const big = pool(bank, 'a', world, flash).filter(id => ROLE[id].heat === 2 && ROLE[id].cls !== 'g')
          const list = big.length ? big : pool(1, 'a', world, flash).filter(id => ROLE[id].heat === 2 && ROLE[id].cls !== 'g')
          const own = playable('grv-drop', world) && r() < (bank === 8 ? .8 : .2)
          const id = own ? 'grv-drop' : pick(r, list, id => favouriteWeight(id, world, favAmt) * (ROLE[id].cls === '' ? 1 : .5))
          if (id) sec.drop = { id, alt: list.find(x => !isFlash(x)) || null, done: false }
        }
        // Sometimes a new shape with the new section (the shapes he starred things on come up more).
        if (r() < .25 + .5 * variety) {
          const max = Math.max(1, ...Object.values(world.shapeLikes))
          const to = pick(r, C.shapes.map((_, i) => i).filter(i => i !== world.shape), i => (1 + 2 * favAmt * (world.shapeLikes[i] || 0) / max) * (bank === 7 && i === C.DROPLET_SHAPE ? 4 : 1))
          if (to != null) sec.shape = to
        }
      }
      return sec
    }
    enterSection(b, ctx, ev) {
      const sec = this.nextSec && this.nextSec.index === this.secIdx + 1 ? this.nextSec : this.planSection(this.secIdx + 1, ctx)
      this.nextSec = null; this.sec = sec; this.secIdx = sec.index; this.secStart = b; this.boost = 0; this.phIdx = -1; this.ph = null
      this.prevBanks = [sec.bank, this.prevBanks[0]]
      // A Build (auto.flash only) lands its own drop on this bar line: no second one on top.
      if (this.built) { this.built = false; if (sec.drop) sec.drop.done = true }
      ev.push({ type: 'section', index: sec.index, bank: sec.bank, bars: sec.bars, phraseBars: sec.phraseBars, arc: sec.arcName, at: b * BAR })
      if (sec.shape != null && this.state === 'lead') ev.push({ type: 'shape', to: sec.shape, at: b * BAR })
    }
    // ── a phrase: 4 or 8 bars with one bed, one set of voices and one pattern ──
    chooseBed(r, bank, tier, world, ctx, not) {
      const favAmt = clamp(+ctx.favourites || 0, 0, 1)
      let list = pool(bank, 'b', world, !!ctx.flash).filter(id => !not.includes(id))
      if (!list.length) list = pool(8, 'b', world, !!ctx.flash).filter(id => !not.includes(id))
      return pick(r, list, id => { const h = ROLE[id].heat; return favouriteWeight(id, world, favAmt) * (h <= tier ? 1 : .12) * (tier >= 2 && h === 0 ? .5 : 1) * (this.recent[id] ? .3 : 1) })
    }
    chooseVoice(r, i, tier, world, ctx, not) {
      const flash = !!ctx.flash, favAmt = clamp(+ctx.favourites || 0, 0, 1), bank = this.sec.bank
      const want = tier === 0 ? 0 : i === 0 ? 1 : i === 1 ? (tier >= 2 ? 2 : 1) : i === 2 ? 0 : 1
      // A flash voice only answers on B (2 and 4 at most), and only once the phrase is a groove.
      const ok = id => { const c = ROLE[id].cls; return !not.includes(id) && (!isFlash(id) || ((i === 1 || (c === 's' && i === 3)) && tier >= (c === 's' ? 3 : 2))) && (c !== 'g' || tier >= 2) }
      let list = pool(bank, 'a', world, flash).filter(ok)
      // A bank with few hits of its own (Flow, Mirror) borrows Classic's: Mirror multiplies them.
      const own = list.length
      if (own < 4 && bank !== 1) list = list.concat(pool(1, 'a', world, flash).filter(id => ok(id) && !list.includes(id)))
      return pick(r, list, id => { const dh = Math.abs(ROLE[id].heat - want), k = list.indexOf(id); return favouriteWeight(id, world, favAmt) * (dh === 0 ? 3 : dh === 1 ? 1 : .4) * (k < own ? 1 : .5) * (isFlash(id) ? .35 : 1) * (this.recent[id] === 2 ? .12 : this.recent[id] ? .35 : 1) })
    }
    voiceCount(r, tier, variety) { return tier === 0 ? 1 : tier === 1 ? 2 : tier === 2 ? 3 : r() < .5 + .5 * variety ? 4 : 3 }
    tuned(id) { const t = this.world.tunes[id]; return t ? Object.assign({}, t) : null }
    bedLevels(ph, E) { const L = clamp(.3 + .5 * E, 0, .85); ph.beds.forEach((bed, i) => { bed.level = i === 0 ? L : L * .7 }) }
    enterPhrase(b, ctx, ev) {
      const sec = this.sec, world = this.world, variety = clamp(+ctx.variety || 0, 0, 1), flash = !!ctx.flash
      const k = this.phIdx + 1, prev = this.ph, r = rng(this.seed, 2, this.phCount++)
      const E = energyFor(ctx, sec.arc[Math.min(k, sec.arc.length - 1)]), tier = tierOf(E)
      for (const id of Object.keys(this.recent)) if (--this.recent[id] <= 0) delete this.recent[id]
      const ph = { index: k, tier, E, beds: [], voices: [], template: null, spice: null }
      // The bed: kept across phrases of a section more often than not; a second layer once there
      // is a groove (a Bank 8 ride under another bank, a mirror over it, two rides in Bank 8).
      const keep = prev && prev.beds[0] && playable(prev.beds[0].id, world) && r() < .8 - .6 * variety
      const bed1 = keep ? prev.beds[0].id : this.chooseBed(r, sec.bank, tier, world, ctx, [])
      if (bed1) ph.beds.push({ id: bed1 })
      if (bed1 && tier >= 1) {
        const x = r(), over = sec.bank === 8 ? (tier >= 2 && x < .7 ? 8 : x > 1 - .25 * variety ? 5 : 0) : (x < (tier >= 2 ? .6 : .3) ? 8 : sec.bank !== 5 && x > 1 - (.15 + .3 * variety) ? 5 : 0)
        const bed2 = over ? this.chooseBed(r, over, Math.min(tier, 1 + (over === 8 ? 1 : 0)), world, ctx, [bed1]) : null
        if (bed2 && ROLE[bed2] && pool(over, 'b', world, flash).includes(bed2)) ph.beds.push({ id: bed2 })
      }
      this.bedLevels(ph, E)
      // The voices: the same hands through a section, one swapped now and then.
      const n = this.voiceCount(r, tier, variety)
      // A flash voice lasts one phrase; it has to be chosen again to come back.
      if (prev) ph.voices = prev.voices.filter(id => playable(id, world) && !isFlash(id)).slice(0, n)
      if (prev && ph.voices.length > 1 && r() < .3 + .6 * variety) ph.voices.splice(r() < .3 ? 0 : 1 + Math.floor(r() * (ph.voices.length - 1)), 1)
      this.fillVoices(r, ph, n, world, ctx)
      ph.template = prev && prev.tier === tier && r() > .15 + .6 * variety ? prev.template : pick(r, PATTERNS[tier])
      // One glitch spice in the fill, not in two phrases running (auto.flash: glitch is a voice like any other).
      if (!flash && tier >= 2 && this.phCount - this.lastSpice > 1 && r() < .2 + .3 * variety) {
        const spice = pick(r, C.effects.map(e => e.id).filter(id => ROLE[id].cls === 'g' && playable(id, world)), id => favouriteWeight(id, world, clamp(+ctx.favourites || 0, 0, 1)))
        if (spice) { ph.spice = spice; this.lastSpice = this.phCount }
      }
      for (const id of ph.voices) this.recent[id] = 2
      for (const bed of ph.beds) this.recent[bed.id] = 2
      this.ph = ph; this.phIdx = k; this.phStart = b; this.E = E
      ev.push({ type: 'phrase', index: k, tier, energy: Math.round(E * 1000) / 1000, beds: ph.beds.map(x => x.id), voices: ph.voices.slice(), spice: ph.spice, at: b * BAR })
    }
    // Fill the voice list up to n, each seat (A B C D) with an effect that suits it. A flash may
    // only sit on B, so the seats stay in order.
    fillVoices(r, ph, n, world, ctx) {
      for (let i = 0; i < ph.voices.length; i++) if (isFlash(ph.voices[i]) && i !== 1 && !(ROLE[ph.voices[i]].cls === 's' && i === 3)) { ph.voices.splice(i, 1); i-- }
      const beds = ph.beds.map(b => b.id)   // an effect is the bed or a voice, not both
      ph.voices = ph.voices.filter(id => !beds.includes(id))
      while (ph.voices.length < n) { const id = this.chooseVoice(r, ph.voices.length, ph.tier, world, ctx, ph.voices.concat(beds)); if (!id) break; ph.voices.push(id) }
    }
    // Inside a phrase only the level may move it: when the energy crosses into another tier (the
    // music dropped out, or came back) the pattern and the bed follow on the next bar line.
    retier(b, ctx, ev) {
      const ph = this.ph, E = energyFor(ctx, this.sec.arc[Math.min(ph.index, this.sec.arc.length - 1)]), tier = tierOf(E, ph.tier)
      this.E = E
      if (tier === ph.tier) { if (Math.abs(E - ph.E) > .08) { ph.E = E; this.bedLevels(ph, E) } return }
      const r = rng(this.seed, 4, b), variety = clamp(+ctx.variety || 0, 0, 1)
      ph.tier = tier; ph.E = E; ph.template = pick(r, PATTERNS[tier])
      if (tier === 0) ph.beds.length = Math.min(1, ph.beds.length)
      const n = this.voiceCount(r, tier, variety)
      ph.voices = ph.voices.filter(id => !isFlash(id) || tier >= 2).slice(0, n); this.fillVoices(r, ph, n, this.world, ctx)
      if (tier < 2) ph.spice = null
      this.bedLevels(ph, E)
      ev.push({ type: 'phrase', index: ph.index, tier, energy: Math.round(E * 1000) / 1000, beds: ph.beds.map(x => x.id), voices: ph.voices.slice(), spice: ph.spice, retier: true, at: b * BAR })
    }
    barLine(b, ctx, ev) {
      this.curBar = b
      let fresh = false
      if (b >= this.secStart + this.sec.bars) { this.world = this.readWorld(ctx); this.enterSection(b, ctx, ev); fresh = true }
      if (fresh || b >= this.phStart + this.sec.phraseBars) { if (!fresh) this.world = this.readWorld(ctx); this.enterPhrase(b, ctx, ev) }
      else this.retier(b, ctx, ev)
      // Stepping back up: `returnBars` whole bars with nothing from him, then one thinner bar.
      const quiet = this.origin + b * BAR - this.manualPos, need = clamp(Math.round(+ctx.returnBars || DEFAULTS.returnBars), 1, 16) * BAR
      if (this.state === 'follow' && quiet >= need - 1e-3) { this.state = 'lead'; this.reentry = 1; ev.push({ type: 'state', state: 'lead', at: b * BAR }) }
      if (b === this.secStart + this.sec.bars - 1) { this.world = this.readWorld(ctx); this.nextSec = this.planSection(this.secIdx + 1, ctx) }
      this.planBar(b, ctx)
      if (this.lostFlag) { this.lostFlag = false; this.rehold = true }
      this.reconcile(ev, b * BAR)
      ev.push({ type: 'bar', bar: b + 1, tier: this.ph.tier, energy: Math.round(this.E * 1000) / 1000, state: this.state, bank: this.sec.bank, at: b * BAR })
    }
    // The last two bars of a section lean in: the bed rises a little on every beat.
    beatLine(b, st, ev) {
      const left = (this.secStart + this.sec.bars - b) * BAR - st / 4
      const boost = this.ph.tier >= 1 && left <= 8 ? .3 * (1 - left / 8) : 0
      if (Math.abs(boost - this.boost) > .01) { this.boost = boost; this.reconcile(ev, b * BAR + st / 4) }
    }
    // The hits of bar b: the phrase's pattern, the fill in its last bar, the drop on a section's one.
    planBar(b, ctx) {
      const sec = this.sec, ph = this.ph, j = b - this.phStart, s0 = b * STEPS, r = rng(this.seed, 3, b)
      const lastOfPhrase = j === sec.phraseBars - 1, lastOfSection = b === this.secStart + sec.bars - 1
      const tpl = ph.template || [''], E = ph.E
      let steps = parsePattern(tpl[j % tpl.length])
      let fillFrom = 99
      if (lastOfPhrase && ph.tier > 0) { fillFrom = 8; steps = steps.filter(h => h.step < 8).concat(parsePattern(FILLS[Math.min(3, ph.tier + (lastOfSection ? 1 : 0))])) }
      else if (sec.phraseBars === 8 && j === 3 && ph.tier >= 2 && !steps.some(h => h.step === 14)) steps.push({ voice: 1, step: 14 })
      if (this.reentry > 0) { steps = steps.filter(h => h.voice < 2 && h.step % 4 === 0) }
      const hits = []
      for (const h of steps) {
        const id = ph.voices[Math.min(h.voice, ph.voices.length - 1)]; if (!id) continue
        // A fill climbs into the boundary, and never flashes.
        const inFill = h.step >= fillFrom, climb = inFill ? .6 + .4 * (h.step - 8) / 7 : stepAccent(h.step)
        const use = inFill && isFlash(id) ? ph.voices[0] : id
        if (hits.filter(x => x.s === s0 + h.step).length >= 2 || hits.some(x => x.s === s0 + h.step && x.id === use)) continue
        hits.push({ s: s0 + h.step, id: use, vel: clamp(climb * (.45 + .55 * E), .05, 1), alt: ph.voices[0] })
      }
      if (lastOfPhrase && ph.spice && this.reentry <= 0) { const k = hits.findIndex(x => x.s === s0 + 14); if (k >= 0) hits.splice(k, 1); hits.push({ s: s0 + 14, id: ph.spice, vel: clamp(.5 + .4 * E, 0, 1), alt: null }) }
      // The section's "one": the drop alone, nothing else on that step.
      const dropNow = (b === this.secStart && sec.drop && !sec.drop.done) || (this.surge && this.state === 'lead' && ph.tier >= 2 && b - this.lastDropBar >= 8 && b > this.secStart)
      this.surge = false
      if (dropNow) {
        let drop = b === this.secStart ? sec.drop : null
        if (!drop) { const big = pool(sec.bank, 'a', this.world, !!ctx.flash).filter(id => ROLE[id].heat === 2 && ROLE[id].cls !== 'g'); const id = pick(r, big.length ? big : ph.voices); drop = id ? { id, alt: big.find(x => !isFlash(x)) || ph.voices[0] } : null }
        if (drop && drop.id !== 'grv-drop') { for (let k = hits.length - 1; k >= 0; k--) if (hits[k].s === s0) hits.splice(k, 1); hits.push({ s: s0, id: drop.id, vel: 1, alt: drop.alt, big: true }) }
        if (drop) { drop.done = true; this.lastDropBar = b }
      }
      if (lastOfSection && this.nextSec?.drop && this.nextSec.drop.id === 'grv-drop' && !this.built) {
        for (let k = hits.length - 1; k >= 0; k--) if (hits[k].s >= s0 + 12) hits.splice(k, 1)
        hits.push({ s: s0 + 12, id: 'grv-drop', vel: 1, alt: null, slam: 4, big: true, pre: true })
      }
      // auto.flash only: Bank 8's Build, four bars before the section ends; its drop lands on the boundary.
      if (ctx.flash && sec.bars >= 16 && b === this.secStart + sec.bars - 4 && ph.tier >= 2 && playable('grv-build', this.world) && r() < .5) { hits.push({ s: s0, id: 'grv-build', vel: .9, alt: null, slam: 16, big: true, pre: true }); this.built = true }
      if (this.reentry > 0) this.reentry--
      hits.sort((a, c) => a.s - c.s)
      this.hits = hits
    }
    emitStep(s, ctx, ev) {
      if (this.state !== 'lead') return
      const pos = this.origin + s / 4, gap = flashGap(ctx.bpm)
      for (const h of this.hits) {
        if (h.s !== s) continue
        let id = h.id
        if (!playable(id, this.world)) continue
        if (isFlash(id)) {
          // The flash ration. A flash too close to the last one is played by a plain voice instead.
          const when = pos + (h.slam || 0) / 4
          if (when - this.lastFlash < gap - 1e-6) { if (!h.alt || isFlash(h.alt) || !playable(h.alt, this.world)) continue; id = h.alt } else this.lastFlash = when
        }
        if (h.pre && id === 'grv-drop' && this.nextSec?.drop) { this.nextSec.drop.done = true; this.lastDropBar = Math.floor(s / STEPS) + 1 }
        const out = { type: 'hit', id, vel: Math.round(h.vel * 1000) / 1000, at: s / 4 }
        const tune = this.tuned(id); if (tune) out.tune = tune
        if (h.big) out.big = true
        ev.push(out)
      }
    }
    // Hold / release / level events so that what is held matches the phrase's bed, at the level
    // the moment calls for (quiet under his hands, leaning in before a section ends).
    reconcile(ev, at) {
      const want = {}, follow = this.state !== 'lead'
      if (this.ph) for (const bed of this.ph.beds) if (playable(bed.id, this.world)) want[bed.id] = Math.round(clamp(follow ? bed.level * FOLLOW : bed.level + this.boost * (bed.level / .85), .05, 1) * 1000) / 1000
      for (const id of Object.keys(this.held)) if (!(id in want)) { delete this.held[id]; ev.push({ type: 'release', id, at }) }
      for (const id of Object.keys(want)) {
        if (!(id in this.held) || this.rehold) { const out = { type: 'hold', id, level: want[id], at }, tune = this.tuned(id); if (tune) out.tune = tune; ev.push(out); this.held[id] = want[id] }
        else if (Math.abs(this.held[id] - want[id]) > .02) { this.held[id] = want[id]; ev.push({ type: 'level', id, level: want[id], at }) }
      }
      this.rehold = false
    }
    // For the chip and the tools. bar = the bar it is in, counted from switching on (1-based).
    info() {
      const sec = this.sec, ph = this.ph
      return { on: this.on, state: this.on ? this.state : 'off', bar: Math.max(1, this.curBar + 1), tier: ph ? ph.tier : 0, energy: this.E,
        section: sec ? { index: sec.index, bank: sec.bank, bars: sec.bars, bar: this.curBar - this.secStart + 1 } : null,
        phrase: ph ? { index: ph.index, bars: sec.phraseBars, bar: this.curBar - this.phStart + 1, beds: ph.beds.map(b => b.id), voices: ph.voices.slice() } : null,
        held: Object.keys(this.held) }
    }
  }
  // The AUTO key: Alt+A (A for Auto), Ctrl+A where it arrives (the APK), Shift allowed. Plain A stays an effect key.
  function autoForKey(event) { return (event?.code === 'KeyA') && !!(event.altKey || event.ctrlKey) && !event.metaKey }
  const autoChipText = info => !info?.on ? 'Auto' : 'AUTO · bar ' + info.bar + (info.state === 'follow' ? ' · with you' : '')
  const api = { AUTO_DEFAULTS: DEFAULTS, AUTO_ROLES: ROLE, AUTO_PATTERNS: PATTERNS, AUTO_FILLS: FILLS, AUTO_TIERS: TIERS, AUTO_FOLLOW: FOLLOW, AUTO_FLASH_BEATS: FLASH_BEATS, AUTO_FLASH_SECONDS: FLASH_SECONDS, AutoVJ, AutoEar, autoWorld, autoEnergy: energyFor, autoTier: tierOf, autoFavouriteWeight: favouriteWeight, autoFlashGap: flashGap, autoIsFlash: isFlash, autoForKey, autoChipText, autoRng: rng }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
