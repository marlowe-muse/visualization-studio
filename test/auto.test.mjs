import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import vm from 'node:vm'
const require = createRequire(import.meta.url)
// 2026-11-09 AUTO VJ (core/auto.js): the scheduler / chooser as a pure module, and the toggle paths.
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'sources', 'presets', 'fullscreen', 'favourites', 'lanxi', 'live', 'droplet', 'auto'].map(name => require('../www/core/' + name + '.js')))
const { AutoVJ, AutoEar, autoWorld, AUTO_ROLES: ROLE } = C
const bankOf = id => C.effects.find(e => e.id === id).bank
const www = path => readFileSync(new URL('../www/' + path, import.meta.url), 'utf8')

// Play `bars` bars at `fpb` frames per beat. opts.ctx(beat) may change the inputs over time;
// opts.each(vj, beat, events) runs after every frame (to play a "manual" hit, stop it, …).
function play(opts = {}) {
  const { seed = 7, bars = 64, fpb = 20, start = 0, state = C.defaults() } = opts
  const world = opts.world || autoWorld(state)
  const base = Object.assign({ bpm: 120, energy: .6, variety: .5, favourites: .6, returnBars: 2, flash: false, heard: null, surge: false, holding: false, world }, opts.set)
  const ctx = beat => Object.assign({}, base, opts.ctx ? opts.ctx(beat) : null)
  const vj = new AutoVJ(seed), events = vj.start(start, ctx(start))
  for (let f = 1; f < bars * 4 * fpb; f++) { const beat = start + f / fpb, got = vj.advance(beat, ctx(beat)); for (const e of got) events.push(e); if (opts.each) opts.each(vj, beat, got, events) }
  return { vj, events, hits: events.filter(e => e.type === 'hit'), of: type => events.filter(e => e.type === type) }
}
const strip = events => events.map(e => JSON.stringify(e))
const SEEDS = [1, 2, 3, 5, 8, 13, 21, 34]

test('the role table covers every effect; strobes and flicker are marked, freeze and morph never play', () => {
  for (const e of C.effects) { const r = ROLE[e.id]; assert.ok(r, e.id + ' has a role'); assert.ok('baxp'.includes(r.role) && [0, 1, 2].includes(r.heat) && ['', 'f', 's', 'g', '-'].includes(r.cls), e.id) }
  assert.equal(Object.keys(ROLE).length, C.effects.length)
  for (const id of ['strobe', 'glitch-strobe', 'glitch-invert', 'glitch-noise', 'grv-build', 'grv-clap']) assert.equal(ROLE[id].cls, 's', id)
  for (const id of ['flash', 'explode', 'invert', 'spike-starburst', 'grv-drop']) assert.equal(ROLE[id].cls, 'f', id)
  for (const e of C.effects.filter(e => e.bank === 6)) assert.ok(['g', 's'].includes(ROLE[e.id].cls), e.id + ' (Glitch bank) is spice or strobe')
  assert.equal(ROLE.freeze.cls, '-'); assert.equal(ROLE.morph.cls, '-')
  // Every bank can make a bed or borrow one; the drum banks have big hits for a drop.
  for (const b of [1, 2, 3, 4, 5, 7, 8]) assert.ok(C.effects.some(e => e.bank === b && ['b', 'x'].includes(ROLE[e.id].role)), 'bank ' + b + ' has a bed')
  assert.deepEqual(C.AUTO_DEFAULTS, { on: false, energy: .6, variety: .5, favourites: .6, returnBars: 2, flash: false })
})

test('deterministic: the same seed and inputs give the same set, event for event; another seed another set', () => {
  const a = play({ seed: 42, bars: 48 }), b = play({ seed: 42, bars: 48 }), c = play({ seed: 43, bars: 48 })
  assert.deepEqual(strip(a.events), strip(b.events))
  assert.notDeepEqual(strip(a.events), strip(c.events))
  // The frame rate does not change what is played (only when the frame notices it).
  const d = play({ seed: 42, bars: 48, fpb: 37 })
  assert.deepEqual(strip(a.events.filter(e => e.type !== 'level')), strip(d.events.filter(e => e.type !== 'level')))
  // Every event carries its place in auto's own count (at, in beats from bar 1) and the lab beat.
  for (const e of a.events) { assert.ok(Number.isFinite(e.at) && Number.isFinite(e.beat), e.type); assert.equal(e.beat, e.at) }
  const late = play({ seed: 42, bars: 8, start: 8 }); for (const e of late.events) assert.equal(e.beat, e.at + 8)
})

test('a known small case: one bed, one voice, energy .3 at 120 BPM → the bed is held at once and Pulse plays the pattern on the grid', () => {
  const state = C.defaults()
  for (const e of C.effects) state.effects[e.id].enabled = e.id === 'pulse' || e.id === 'trail'
  const r = play({ seed: 9, bars: 8, state, set: { energy: .3 } })
  const first = r.events.filter(e => e.at === 0).map(e => e.type + (e.id ? ':' + e.id : ''))
  assert.deepEqual(first.slice(0, 3), ['state', 'section', 'phrase'])
  assert.ok(first.includes('hold:trail') && first.includes('hit:pulse') && first.includes('bar'), first.join())
  assert.deepEqual([...new Set(r.hits.map(h => h.id))], ['pulse'])
  assert.deepEqual([...new Set(r.of('hold').map(h => h.id))], ['trail'])
  assert.equal(r.of('section')[0].bank, 1)
  // Tier 1 (sparse): the "one" of every bar, two to four hits a bar, all on 8th notes or coarser.
  const phrase = r.of('phrase')[0]; assert.equal(phrase.tier, 1); assert.deepEqual(phrase.beds, ['trail']); assert.deepEqual(phrase.voices, ['pulse'])
  for (let bar = 0; bar < 8; bar++) { const h = r.hits.filter(x => Math.floor(x.at / 4) === bar); assert.ok(h.some(x => x.at === bar * 4), 'bar ' + (bar + 1) + ' has its one'); assert.ok(h.length >= 2 && h.length <= 4, 'bar ' + (bar + 1) + ': ' + h.length) }
  for (const h of r.hits) assert.ok(Number.isInteger(h.at * 2), 'on an 8th: ' + h.at)
  // The "one" is the hardest hit of its bar, and every velocity is a sane 0…1.
  for (const h of r.hits) { assert.ok(h.vel > 0 && h.vel <= 1); if (h.at % 4 !== 0 && h.at % 4 < 2) assert.ok(h.vel <= r.hits.find(x => x.at === Math.floor(h.at / 4) * 4).vel) }
})

test('it thinks in phrases: bars on bar lines, phrases of 4 or 8 bars, sections of 16 or 32, a new bank only at a section', () => {
  for (const seed of SEEDS) {
    const r = play({ seed, bars: 132 }), bars = r.of('bar'), secs = r.of('section'), phrases = r.of('phrase').filter(p => !p.retier)
    assert.equal(bars.length, 132); bars.forEach((b, i) => { assert.equal(b.at, i * 4); assert.equal(b.bar, i + 1) })
    assert.ok(secs.length >= 4, 'several sections in 132 bars')
    let at = 0
    for (const s of secs) {
      assert.ok([16, 32].includes(s.bars) && [4, 8].includes(s.phraseBars)); assert.equal(s.at, at)
      const mine = phrases.filter(p => p.at >= at && p.at < at + s.bars * 4)
      if (at + s.bars * 4 <= 132 * 4) assert.equal(mine.length, s.bars / s.phraseBars)
      mine.forEach((p, k) => { assert.equal(p.at, at + k * s.phraseBars * 4); assert.equal(p.index, k) })
      at += s.bars * 4
    }
    // The bank changes at every section and never inside one.
    secs.forEach((s, i) => { if (i) assert.notEqual(s.bank, secs[i - 1].bank, 'seed ' + seed + ' section ' + i) })
    for (const b of bars) assert.equal(b.bank, secs.filter(s => s.at <= b.at).at(-1).bank)
    // Beds change only on a phrase boundary (their level may move on any beat).
    for (const e of r.events) if (e.type === 'hold' || e.type === 'release') assert.ok(phrases.some(p => p.at === e.at), e.type + ' ' + e.id + ' at ' + e.at)
  }
})

test('it changes little inside a phrase and more at its boundary: the pattern repeats, the last bar fills, the voices carry over', () => {
  let same = 0, pairs = 0, fills = 0, lastBars = 0, carried = 0, boundaries = 0
  for (const seed of SEEDS) {
    const r = play({ seed, bars: 96, set: { energy: .7 } }), secs = r.of('section'), phrases = r.of('phrase')
    const barHits = b => r.hits.filter(h => Math.floor(h.at / 4) === b).map(h => h.id + '@' + (h.at - b * 4)).join(' ')
    for (const s of secs) for (let p = s.at / 4; p + s.phraseBars <= Math.min(96, s.at / 4 + s.bars); p += s.phraseBars) {
      // Bars two apart inside a phrase are the same (patterns are one or two bars long), except the fill bar and a drop bar.
      for (let b = p + (p === s.at / 4 ? 1 : 0); b + 2 < p + s.phraseBars - 1; b++) { if (s.phraseBars === 8 && (b - p === 3 || b - p === 1)) continue; pairs++; if (barHits(b) === barHits(b + 2)) same++ }
      const last = p + s.phraseBars - 1; lastBars++
      // The fill: the last half-bar is busier than the same half of the bar before the fill.
      const half = b => r.hits.filter(h => h.at >= b * 4 + 2 && h.at < b * 4 + 4).length
      if (half(last) > half(last - 1)) fills++
    }
    phrases.filter(p => !p.retier).forEach((p, i, list) => { if (!i || p.index === 0) return; boundaries++; if (p.voices.some(v => list[i - 1].voices.includes(v))) carried++ })
  }
  assert.equal(same, pairs, 'inside a phrase the pattern repeats: ' + same + ' of ' + pairs)
  assert.ok(fills / lastBars > .8, 'the last bar of a phrase fills: ' + fills + ' of ' + lastBars)
  assert.ok(carried / boundaries > .8, 'voices carry across phrases of a section: ' + carried + ' of ' + boundaries)
})

test('not everything at once: at most two hits on a 16th, at most two beds, every hit on the 16th grid', () => {
  for (const seed of SEEDS) for (const energy of [.2, .6, 1]) {
    const r = play({ seed, bars: 64, set: { energy } }), count = {}
    for (const h of r.hits) { assert.ok(Number.isInteger(h.at * 4), 'on the grid ' + h.at); count[h.at] = (count[h.at] || 0) + 1 }
    assert.ok(Object.values(count).every(n => n <= 2))
    const held = new Set()
    for (const e of r.events) { if (e.type === 'hold') held.add(e.id); if (e.type === 'release') held.delete(e.id); assert.ok(held.size <= 2) }
    // A bed is never also a voice of the same phrase.
    for (const p of r.of('phrase')) assert.ok(!p.voices.some(v => p.beds.includes(v)), JSON.stringify(p))
    // At full energy it is busy but bounded: no more than 12 hits in any bar.
    for (let b = 0; b < 64; b++) assert.ok(r.hits.filter(h => Math.floor(h.at / 4) === b).length <= 12)
  }
})

test('safety: no strobe, flicker or Glitch-bank section by default; bright flashes at most one a bar and one every 2 s; one glitch spice a phrase at most', () => {
  let flashes = 0, spices = 0
  for (const bpm of [90, 120, 174, 200]) for (const seed of SEEDS) for (const energy of [.6, 1]) {
    const r = play({ seed: seed * 7 + bpm, bars: 96, set: { bpm, energy, variety: 1 } })
    const played = r.events.filter(e => e.type === 'hit' || e.type === 'hold')
    for (const e of played) { const c = ROLE[e.id].cls; assert.ok(c !== 's' && c !== '-', e.id + ' must not play'); assert.ok(ROLE[e.id].role !== 'p' || e.id === 'grv-drop', e.id) }
    for (const s of r.of('section')) assert.notEqual(s.bank, 6, 'Glitch never leads a section by default')
    for (const e of r.of('hold')) assert.equal(ROLE[e.id].cls, '', 'beds are never flashes or glitches: ' + e.id)
    // Flash times (Drop on the one is fired a beat early and slams on the bar line).
    const times = r.hits.filter(h => ROLE[h.id].cls === 'f').map(h => h.at + (h.id === 'grv-drop' ? 1 : 0)), gap = Math.max(4, 2 * bpm / 60)
    flashes += times.length
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= gap - 1e-6, bpm + ' BPM: flashes ' + times[i - 1] + ' and ' + times[i] + ' are closer than ' + gap + ' beats')
    assert.equal(C.autoFlashGap(bpm), gap)
    // Glitch: only as the one spice in a phrase's fill bar.
    const phrases = r.of('phrase').filter(p => !p.retier), g = r.hits.filter(h => ROLE[h.id].cls === 'g')
    spices += g.length
    for (let i = 0; i < phrases.length; i++) { const end = phrases[i + 1]?.at ?? Infinity, mine = g.filter(h => h.at >= phrases[i].at && h.at < end); assert.ok(mine.length <= 1); for (const h of mine) assert.equal(h.at % 4, 3.5) }
    for (let i = 1; i < phrases.length; i++) assert.ok(!(phrases[i].spice && phrases[i - 1].spice), 'never a spice in two phrases running')
  }
  assert.ok(flashes > 0 && spices > 0, 'flashes (' + flashes + ') and spices (' + spices + ') do happen, just rarely')
  // auto.flash lets strobes and the Glitch bank in; the flash ration still holds.
  let strobes = 0, glitchSections = 0
  for (const seed of SEEDS) {
    const r = play({ seed, bars: 128, set: { energy: 1, variety: 1, flash: true } })
    strobes += r.events.filter(e => (e.type === 'hit' || e.type === 'hold') && ROLE[e.id].cls === 's').length; glitchSections += r.of('section').filter(s => s.bank === 6).length
    const times = r.hits.filter(h => 'fs'.includes(ROLE[h.id].cls) && ROLE[h.id].cls).map(h => h.at + (h.id === 'grv-drop' ? 1 : h.id === 'grv-build' ? 4 : 0)).sort((a, b) => a - b)
    for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 4 - 1e-6)
    for (const e of r.events) if (e.id) assert.notEqual(ROLE[e.id].cls, '-')
  }
  assert.ok(strobes > 0 && glitchSections > 0, 'with auto.flash: ' + strobes + ' strobe events, ' + glitchSections + ' Glitch sections')
})

test('energy: 0 = only the bed breathing, more energy = more hits, harder hits and a higher bed', () => {
  const sum = energy => { let hits = 0, vel = 0, bed = 0, n = 0; for (const seed of SEEDS) { const r = play({ seed, bars: 64, set: { energy } }); hits += r.hits.length; vel += r.hits.reduce((a, h) => a + h.vel, 0); for (const h of r.of('hold')) { bed += h.level; n++ } } return { hits: hits / SEEDS.length / 64, vel: vel / Math.max(1, hits), bed: bed / n } }
  const calm = sum(0), low = sum(.3), mid = sum(.6), high = sum(1)
  assert.ok(calm.hits <= .75, 'energy 0: less than one hit a bar (' + calm.hits.toFixed(2) + ')')
  assert.ok(calm.hits < low.hits && low.hits < mid.hits && mid.hits < high.hits, [calm, low, mid, high].map(x => x.hits.toFixed(1)).join(' < '))
  assert.ok(high.hits >= 6 && high.hits <= 11, 'full energy: a driving 6–11 hits a bar (' + high.hits.toFixed(1) + ')')
  assert.ok(low.vel < mid.vel && mid.vel < high.vel); assert.ok(calm.bed < mid.bed && mid.bed < high.bed)
  // Tiers: only the bed · sparse · a groove · driving, with hysteresis at the thresholds.
  assert.deepEqual([0, .17, .19, .41, .43, .65, .67, 1].map(e => C.autoTier(e)), [0, 0, 1, 1, 2, 2, 3, 3])
  assert.equal(C.autoTier(.44, 1), 1); assert.equal(C.autoTier(.47, 1), 2); assert.equal(C.autoTier(.40, 2), 2); assert.equal(C.autoTier(.37, 2), 1)
  // With no 🎤 the dial is the level and the section's arc shapes it; with 🎤 the room is the level.
  assert.ok(Math.abs(C.autoEnergy({ energy: .6 }, 1) - .69) < 1e-9); assert.ok(Math.abs(C.autoEnergy({ energy: .6 }, 0) - .33) < 1e-9)
  assert.ok(C.autoEnergy({ energy: .6, heard: 1 }, 1) > .9); assert.ok(C.autoEnergy({ energy: .6, heard: .15 }, 1) < .18); assert.equal(C.autoEnergy({ energy: .6, heard: 0 }, 1), 0)
  // A section builds and releases: the bed leans in over its last two bars (levels rise beat by beat), then the new section starts lower.
  const r = play({ seed: 3, bars: 70, set: { energy: .8 } }), end = r.of('section')[1].at
  const rise = r.of('level').filter(e => e.at >= end - 8 && e.at < end)
  assert.ok(rise.length >= 6, 'a level step on most beats of the last two bars')
  const firstBed = rise[0].id, mine = rise.filter(e => e.id === firstBed).map(e => e.level)
  for (let i = 1; i < mine.length; i++) assert.ok(mine[i] > mine[i - 1], 'the bed rises into the boundary: ' + mine.join(' '))
  assert.ok(r.of('hold').filter(e => e.at === end).every(h => h.level < mine.at(-1) + .01))
})

test('the drop: a section that opens hot gets one big hit alone on its "one" (Drop on the one is fired a beat early)', () => {
  let drops = 0, own = 0, boundaries = 0
  for (const seed of SEEDS.concat([55, 89, 144])) {
    const r = play({ seed, bars: 100, set: { energy: 1 } })
    for (const s of r.of('section').slice(1)) {
      boundaries++
      const on = r.hits.filter(h => h.at === s.at), pre = r.hits.filter(h => h.at === s.at - 1 && h.id === 'grv-drop')
      if (pre.length) { own++; assert.ok(pre[0].big && pre[0].vel === 1); assert.equal(r.hits.filter(h => h.at > s.at - 1 && h.at < s.at).length, 0, 'nothing over the wind-up'); continue }
      const big = on.filter(h => h.big)
      if (big.length) { drops++; assert.equal(on.length, 1, 'the drop is alone on the one'); assert.equal(big[0].vel, 1); assert.equal(ROLE[big[0].id].heat, 2) }
    }
    assert.equal(r.hits.filter(h => h.big && h.at === 0).length, 0, 'no drop when it is switched on')
  }
  assert.ok(drops + own >= boundaries * .9, 'at full energy nearly every section opens with a drop: ' + (drops + own) + ' of ' + boundaries)
  assert.ok(drops > 0 && own > 0)
  // A calm set has none.
  for (const seed of SEEDS) assert.equal(play({ seed, bars: 100, set: { energy: .25 } }).hits.filter(h => h.big).length, 0)
})

test('🎤 Listen steers it: a quiet room is calm, a loud one drives, and a change is followed on the next bar line', () => {
  const quiet = play({ seed: 5, bars: 32, set: { heard: .1 } }), loud = play({ seed: 5, bars: 32, set: { heard: 1 } }), off = play({ seed: 5, bars: 32 })
  assert.ok(quiet.of('bar').every(b => b.tier === 0), 'a quiet room: only the bed')
  assert.ok(loud.of('bar').every(b => b.tier === 3), 'a loud room: driving')
  assert.ok(quiet.hits.length < off.hits.length / 3 && loud.hits.length > off.hits.length)
  assert.ok(quiet.of('hold').every(h => h.level < .4) && loud.of('hold').some(h => h.level > .6))
  // The music drops out at bar 6½ and comes back at bar 10½ (inside phrases): auto follows on the next bar line.
  const r = play({ seed: 5, bars: 16, ctx: beat => ({ heard: beat >= 22 && beat < 38 ? .08 : 1 }) })
  const tiers = r.of('bar').map(b => b.tier)
  assert.deepEqual(tiers.slice(0, 5), [3, 3, 3, 3, 3]); assert.deepEqual(tiers.slice(6, 9), [0, 0, 0]); assert.deepEqual(tiers.slice(10, 13), [3, 3, 3])
  const re = r.of('phrase').filter(p => p.retier)
  assert.deepEqual(re.map(p => [p.at, p.tier]), [[24, 0], [40, 3]])
  assert.ok(re[0].beds.length === 1 && re[0].voices.length === 1 && re[1].voices.length >= 3)
  const perBar = b => r.hits.filter(h => Math.floor(h.at / 4) === b).length
  assert.ok(perBar(7) <= 1 && perBar(4) >= 6 && perBar(11) >= 6, [perBar(4), perBar(7), perBar(11)].join())
  // The bed stays through the breakdown, lower; the dial still scales what it hears.
  assert.ok(r.of('level').some(e => e.at === 24) && !r.of('release').some(e => e.at === 24 && e.id === re[0].beds[0]))
  assert.ok(play({ seed: 5, bars: 16, set: { heard: 1, energy: .1 } }).hits.length < loud.hits.length / 2)
  // A surge (it suddenly got much louder: the track's own drop) is answered with a big hit on the next bar line.
  const s = play({ seed: 5, bars: 24, ctx: beat => ({ heard: 1, surge: beat >= 41 && beat < 42 }) })
  const big = s.hits.filter(h => h.big && h.at === 44); assert.equal(big.length, 1); assert.equal(s.hits.filter(h => h.at === 44).length, 1)
})

test('the ear: loudness against the loudest it has been lately → 0…1; a breakdown reads low, silence reads 0, a jump is a surge', () => {
  const ear = new AutoEar(), dt = 1 / 60
  assert.equal(ear.update(dt, null), null); assert.equal(ear.active, false)
  const feed = (level, seconds, onset = 0) => { let e; for (let i = 0; i < seconds * 60; i++) e = ear.update(dt, { level, onset: onset && i % 30 === 0 ? 1 : 0 }); return e }
  const loud = feed(.2, 8, 1); assert.ok(ear.active && loud > .9, 'loud ' + loud)
  const breakdown = feed(.04, 4); assert.ok(breakdown < .4, 'a breakdown 14 dB down reads ' + breakdown.toFixed(2))
  assert.ok(ear.ref > .15, 'it remembers how loud the room can be')
  feed(.04, 6); ear.update(dt, { level: .2, onset: 1 }); ear.update(dt, { level: .2, onset: 0 })
  assert.equal(ear.surge, false, 'not on a single loud frame (a clap, a shout)'); feed(.2, .8); assert.equal(ear.surge, true, 'the drop came in')
  feed(.2, 12); assert.equal(ear.surge, false, 'a steady loud passage is not a surge')
  assert.ok(feed(.001, 6) < .01, 'silence')
  // A quiet room with a little noise does not read as music; the mic sensitivity scales what it hears.
  const room = new AutoEar(); let e; for (let i = 0; i < 600; i++) e = room.update(dt, { level: .004, onset: 0 }); assert.equal(e, 0)
  const soft = new AutoEar(), gained = new AutoEar(); let a, b
  for (let i = 0; i < 600; i++) { a = soft.update(dt, { level: .012, onset: 0 }, 1); b = gained.update(dt, { level: .012, onset: 0 }, 4) }
  assert.ok(b > a + .2, a + ' → ' + b)
  ear.update(dt, null); assert.equal(ear.active, false); assert.equal(ear.surge, false)
})

test('it prefers what the player likes: starred effects play far more often, others still play, and a star\'s logged settings come with it', () => {
  const stars = ['shock', 'spike-thorns', 'flow-swell', 'swarm-murmur', 'grv-bounce', 'ripple']
  const liked = C.defaults(); for (const id of stars) liked.effects[id].favourite = true
  const share = (state, favourites) => { let fav = 0, all = 0; const ids = new Set(); for (const seed of SEEDS.concat([55, 89])) { const r = play({ seed, bars: 96, state, set: { favourites } }); for (const p of r.of('phrase')) for (const id of p.voices.concat(p.beds)) { all++; ids.add(id); if (stars.includes(id)) fav++ } } return { share: fav / all, ids } }
  const plain = share(C.defaults(), .6), leaning = share(liked, .6), ignoring = share(liked, 0), all = share(liked, 1)
  assert.ok(leaning.share > plain.share * 2.5, 'stars are chosen far more often: ' + plain.share.toFixed(3) + ' → ' + leaning.share.toFixed(3))
  assert.ok(Math.abs(ignoring.share - plain.share) < .02, 'auto.favourites 0 ignores the stars'); assert.ok(all.share > leaning.share)
  assert.ok(leaning.share < .6 && leaning.ids.size > 40, 'the others are still mixed in: ' + leaning.ids.size + ' different effects')
  assert.equal(C.autoFavouriteWeight('shock', autoWorld(liked), .6), 5.8); assert.equal(C.autoFavouriteWeight('pulse', autoWorld(liked), .6), 1); assert.equal(C.autoFavouriteWeight('shock', autoWorld(liked), 0), 1)
  // Sections lean toward the banks his stars are in.
  const swarm = C.defaults(); for (const e of C.effects.filter(e => e.bank === 4).slice(0, 6)) swarm.effects[e.id].favourite = true
  const count = state => { let n = 0, t = 0; for (const seed of SEEDS.concat([55, 89, 144, 233])) for (const s of play({ seed, bars: 200, state }).of('section')) { t++; if (s.bank === 4) n++ } return n / t }
  assert.ok(count(swarm) > count(C.defaults()) * 1.5, 'more Swarm sections when Swarm is starred')
  // The settings in favouritesLog: speed / intensity / size / colour / hold as they were when he starred it.
  const s = C.defaults(); s.effects.vortex.tune.speed = 2; s.effects.vortex.tune.size = 1.7; s.effects.vortex.tune.colour = .4; s.effects.vortex.favourite = true
  C.appendFavouriteLog(s, C.favouriteLogEntry(s, 'vortex', true, 'key', '2026-11-09T12:00:00Z'))
  s.effects.vortex.tune.speed = 1   // he changed it afterwards; the star remembers the setting he liked
  s.effects.pulse.favourite = true; C.appendFavouriteLog(s, C.favouriteLogEntry(s, 'pulse', true, 'key')); s.effects.pulse.favourite = false; C.appendFavouriteLog(s, C.favouriteLogEntry(s, 'pulse', false, 'key'))
  const w = autoWorld(s)
  assert.deepEqual(w.tunes.vortex, { speed: 2, amount: 1, size: 1.7, colour: .4, sustain: .65 }); assert.equal(w.tunes.pulse, undefined, 'unstarred: no tune')
  assert.ok(w.fav.vortex && !w.fav.pulse && w.favCount === 1 && w.likes.vortex === 1); assert.deepEqual(w.shapeLikes, { 0: 2 })
  for (const e of C.effects) s.effects[e.id].enabled = ['vortex', 'pulse', 'wobble'].includes(e.id)
  const r = play({ seed: 4, bars: 16, state: s, set: { energy: .7 } }), v = r.events.filter(e => e.id === 'vortex' && (e.type === 'hit' || e.type === 'hold'))
  assert.ok(v.length > 0); for (const e of v) assert.deepEqual(e.tune, { speed: 2, amount: 1, size: 1.7, colour: .4, sustain: .65 })
  assert.ok(r.events.filter(e => e.id === 'pulse' && e.type === 'hit').every(e => e.tune === undefined))
  // Disabled effects (or amount 0) never play; with nothing enabled it stays silent and does not throw.
  const few = C.defaults(); few.effects.shock.enabled = false; few.effects.pulse.amount = 0
  for (const seed of SEEDS) assert.ok(play({ seed, bars: 64, state: few, set: { energy: 1 } }).events.every(e => e.id !== 'shock' && e.id !== 'pulse'))
  const none = C.defaults(); for (const e of C.effects) none.effects[e.id].enabled = false
  assert.equal(play({ seed: 1, bars: 20, state: none }).events.filter(e => e.id).length, 0)
  // The world is read again at every phrase: a star given while it plays is picked up.
  let state = C.defaults(), seen = 0
  play({ seed: 6, bars: 40, set: { world: () => { seen++; return autoWorld(state) } } }); assert.ok(seen >= 5 && seen <= 30, 'read once a phrase, not once a frame: ' + seen)
})

test('handing back: his hit puts it in follow at once (no accents, the bed kept quietly), and it steps back up on a bar line after the quiet bars', () => {
  // He plays one hit at beat 9.3 (bar 3).
  const r = play({ seed: 7, bars: 12, each: (vj, beat) => { if (Math.abs(beat - 9.3) < 1e-9) vj.manual() } })
  const states = r.of('state'); assert.deepEqual(states.map(s => s.state), ['lead', 'follow', 'lead'])
  assert.ok(states[1].at > 9.3 && states[1].at <= 9.35 + 1e-9, 'on the very next frame: ' + states[1].at)
  // returnBars 2: bar lines at 12 (2.7 beats quiet) and 16 (6.7) are too soon; 20 is the first with two whole quiet bars.
  assert.equal(states[2].at, 20)
  assert.equal(r.hits.filter(h => h.at > 9.3 && h.at < 20).length, 0, 'no accents while he has the floor')
  assert.ok(r.hits.some(h => h.at <= 9.25) && r.hits.some(h => h.at === 20), 'it played before, and comes in on the one')
  // The bed: turned down to 45 % on that frame, not released, and back up with the step up.
  const levelsBefore = at => { const m = {}; for (const e of r.events) { if (e.at >= at) break; if (e.type === 'hold' || e.type === 'level') m[e.id] = e.level; if (e.type === 'release') delete m[e.id] } return m }
  const held = levelsBefore(states[1].at), down = r.of('level').filter(e => e.at === states[1].at), under = levelsBefore(20), up = r.of('level').filter(e => e.at === 20)
  assert.ok(down.length >= 1); assert.equal(down.length, Object.keys(held).length); for (const d of down) assert.ok(Math.abs(d.level - held[d.id] * C.AUTO_FOLLOW) < .002, d.id)
  assert.equal(r.of('release').filter(e => e.at > 9 && e.at < 12).length, 0, 'the bed is not let go')
  assert.equal(up.length, Object.keys(under).length); for (const u of up) assert.ok(Math.abs(u.level - under[u.id] / C.AUTO_FOLLOW) < .01, u.id + ' ' + under[u.id] + ' → ' + u.level)
  assert.deepEqual(r.of('bar').map(b => b.state), ['lead', 'lead', 'lead', 'follow', 'follow', 'lead', 'lead', 'lead', 'lead', 'lead', 'lead', 'lead'])
  // It steps up with one thinner bar (only the main voices, on the beats), then the full pattern.
  const full = play({ seed: 7, bars: 12 }), bar = (x, b) => x.hits.filter(h => Math.floor(h.at / 4) === b)
  assert.ok(bar(r, 5).length < bar(full, 5).length && bar(r, 5).every(h => Number.isInteger(h.at)), 'the re-entry bar is thinner')
  assert.deepEqual(bar(r, 6).map(h => h.id + h.at), bar(full, 6).map(h => h.id + h.at), 'then it is back in the same phrase as if he had not played')
  // While he keeps playing (or holds a key) it stays under him, for as long as it takes; the phrase goes on underneath.
  const long = play({ seed: 7, bars: 40, ctx: beat => ({ holding: beat >= 10 && beat < 100 }) })
  assert.equal(long.hits.filter(h => h.at > 10 && h.at < 108).length, 0); assert.deepEqual(long.of('state').map(s => [s.state, s.at]).slice(1), [['follow', 10], ['lead', 108]])
  const beneath = long.of('hold').filter(h => h.at > 10 && h.at < 100); assert.ok(beneath.length > 0, 'the bed still changes with the phrases'); assert.ok(beneath.every(h => h.level < .4), 'quietly')
  assert.equal(long.of('shape').filter(e => e.at > 10 && e.at < 108).length, 0, 'it does not change the shape under his hands')
  // auto.returnBars: 1 = the next but one bar line at the latest, 4 = four whole bars.
  const back = n => play({ seed: 7, bars: 16, set: { returnBars: n }, each: (vj, beat) => { if (Math.abs(beat - 9.3) < 1e-9) vj.manual() } }).of('state')[2].at
  assert.equal(back(1), 16); assert.equal(back(2), 20); assert.equal(back(4), 28)
  // Playing along: every hit he plays restarts the wait.
  const jam = play({ seed: 7, bars: 16, each: (vj, beat) => { if ([9.3, 14.1, 21.6].some(x => Math.abs(beat - x) < 1e-9)) vj.manual() } })
  assert.deepEqual(jam.of('state').map(s => s.state), ['lead', 'follow', 'lead']); assert.equal(jam.of('state')[2].at, 32)
  // manual() / lost() do nothing while it is off.
  const idle = new AutoVJ(1); idle.manual(); idle.lost(); assert.deepEqual(idle.advance(4, {}), []); assert.equal(idle.info().state, 'off')
})

test('switching on and off: on the "one" it hits at once; late in a bar the bed comes in and the next bar is bar 1; off releases every bed', () => {
  const ctx = { bpm: 120, energy: .7, variety: .5, favourites: .6, returnBars: 2, world: autoWorld(C.defaults()) }
  const one = new AutoVJ(3), ev = one.start(16.02, ctx)
  assert.ok(ev.some(e => e.type === 'hit' && e.at === 0 && e.beat === 16), 'pressed on the one: the one plays')
  assert.ok(ev.some(e => e.type === 'hold')); assert.equal(one.info().bar, 1); assert.equal(one.info().state, 'lead')
  // Pressed in the middle of bar: this bar is bar 1, what is already past is not played late.
  const mid = new AutoVJ(3), ev2 = mid.start(17.3, ctx)
  assert.equal(ev2.filter(e => e.type === 'hit').length, 0); assert.ok(ev2.some(e => e.type === 'hold' && e.beat === 17.3))
  const next = mid.advance(17.55, ctx).concat(mid.advance(18.01, ctx)); assert.ok(next.filter(e => e.type === 'hit').every(h => h.beat >= 17.5))
  assert.equal(mid.info().bar, 1); mid.advance(20.01, ctx); assert.equal(mid.info().bar, 2)
  // Pressed in the last beat and a half: a pick-up. Only the bed until the bar line, which is bar 1.
  const late = new AutoVJ(3), ev3 = late.start(18.9, ctx), until = []
  assert.ok(ev3.some(e => e.type === 'hold')); assert.equal(late.info().bar, 1)
  for (let b = 18.95; b < 20; b += .05) until.push(...late.advance(b, ctx))
  assert.equal(until.filter(e => e.type === 'hit' || e.type === 'bar').length, 0)
  const first = late.advance(20.01, ctx); assert.ok(first.some(e => e.type === 'bar' && e.bar === 1 && e.beat === 20) && first.some(e => e.type === 'hit' && e.beat === 20))
  // Off: beds released, then silence; on again starts a new set.
  const held = late.info().held.slice(), off = late.stop()
  assert.deepEqual(off.filter(e => e.type === 'release').map(e => e.id).sort(), held.sort()); assert.equal(off.at(-1).state, 'off')
  assert.equal(late.on, false); assert.deepEqual(late.advance(24, ctx), []); assert.deepEqual(late.info().held, [])
  assert.equal(C.autoChipText(late.info()), 'Auto')
  late.start(40, ctx); assert.equal(C.autoChipText(late.info()), 'AUTO · bar 1')
  for (let b = 40.05; b < 49; b += .05) late.advance(b, ctx)
  assert.equal(C.autoChipText(late.info()), 'AUTO · bar 3'); late.manual(); late.advance(49.05, ctx); assert.equal(C.autoChipText(late.info()), 'AUTO · bar 3 · with you')
})

test('the clock: a jump (metronome started, tab asleep) keeps the count and plays no burst; a slow frame drops old hits; a cleared engine gets its bed back', () => {
  const ctx = { bpm: 120, energy: 1, variety: .5, favourites: .6, returnBars: 2, world: autoWorld(C.defaults()) }
  const vj = new AutoVJ(11); vj.start(100, ctx)
  for (let b = 100.05; b < 113.5; b += .05) vj.advance(b, ctx)
  assert.equal(vj.info().bar, 4)
  // The metronome starts: the lab beat restarts near 0 (the groove count keeps whole beats; here a worst case).
  const jump = vj.advance(.6, ctx)
  assert.equal(jump.filter(e => e.type === 'hit').length, 0, 'nothing is played for the jump'); assert.ok([4, 5].includes(vj.info().bar))
  const after = []; for (let b = .65; b < 12; b += .05) after.push(...vj.advance(b, ctx))
  const bars = after.filter(e => e.type === 'bar'); assert.deepEqual(bars.map(b => b.beat), [4, 8]); assert.deepEqual(bars.map(b => b.bar), [vj.info().bar - 1, vj.info().bar])
  assert.ok(after.filter(e => e.type === 'hit').length > 8 && after.filter(e => e.type === 'hit').every(h => Number.isInteger(h.beat * 4)), 'and it plays on, on the new grid')
  // A tiny step back (the frame clock against the event clock) is ignored.
  assert.deepEqual(vj.advance(11.9, ctx), [])
  // A frame that took 3 beats: only the last beat's hits are played (late), nothing bunches up.
  const slow = new AutoVJ(11); slow.start(0, ctx); for (let b = .05; b < 4.02; b += .05) slow.advance(b, ctx)
  const burst = slow.advance(7.01, ctx).filter(e => e.type === 'hit'); assert.ok(burst.length > 0 && burst.every(h => h.at > 6), burst.map(h => h.at).join())
  const smooth = new AutoVJ(11), all = smooth.start(0, ctx).slice(); for (let b = .05; b < 7.02; b += .05) all.push(...smooth.advance(b, ctx))
  assert.ok(burst.length < all.filter(e => e.type === 'hit' && e.at > 4).length)
  // A sleep of minutes: no events, it carries on from there.
  assert.equal(slow.advance(7.01 + 480, ctx).filter(e => e.type === 'hit').length, 0)
  // Backspace / a preset / a hidden tab cleared the engine: the same beds are held again on the next bar line.
  const lost = new AutoVJ(11), held = lost.start(0, ctx).filter(e => e.type === 'hold').map(e => e.id)
  for (let b = .05; b < 5; b += .05) lost.advance(b, ctx)
  lost.lost(); const again = []; for (let b = 5; b < 8.06; b += .05) again.push(...lost.advance(b, ctx))
  assert.deepEqual(again.filter(e => e.type === 'hold').map(e => [e.id, e.at]), held.map(id => [id, 8]))
  // If that happens just before a phrase line, the old bed is still let go there (it may not have been cleared at all: leaving gate mode only closes gates).
  const edge = new AutoVJ(11), old = edge.start(0, Object.assign({}, ctx, { variety: 1 })).filter(e => e.type === 'hold').map(e => e.id), seen = []
  for (let b = .05; b < 40; b += .05) { if (Math.abs(b % 4 - 3.5) < .02) edge.lost(); seen.push(...edge.advance(b, Object.assign({}, ctx, { variety: 1 }))) }
  const now = edge.info().held; for (const id of old) assert.ok(now.includes(id) || seen.some(e => e.type === 'release' && e.id === id), id + ' was released')
  const live = new Set(old); for (const e of seen) { if (e.type === 'hold') live.add(e.id); if (e.type === 'release') live.delete(e.id) } assert.deepEqual([...live].sort(), now.slice().sort(), 'nothing is left held that it does not know about')
  // Garbage in: no throw, no events.
  assert.deepEqual(lost.advance(NaN, ctx), []); assert.doesNotThrow(() => new AutoVJ(1).start(NaN, {}))
})

test('settings: auto.* are saved (except on), clamped, and older saves get the defaults; no other default changed', () => {
  const s = C.defaults(); assert.deepEqual(s.auto, C.AUTO_DEFAULTS)
  Object.assign(s.auto, { on: true, energy: .9, variety: .2, favourites: 1, returnBars: 4, flash: true })
  const back = C.parsePreset(C.serialize(s))
  assert.deepEqual(back.auto, { on: false, energy: .9, variety: .2, favourites: 1, returnBars: 4, flash: true }, 'everything but "on" is restored')
  assert.equal(JSON.parse(C.serialize(s)).state.auto.on, false, 'a preset never stores auto as on')
  assert.deepEqual(C.parsePreset(JSON.stringify({ auto: { on: true, energy: 7, variety: -1, returnBars: 99, flash: 'yes' } })).auto, { on: false, energy: 1, variety: 0, favourites: .6, returnBars: 16, flash: false })
  assert.deepEqual(C.parsePreset(JSON.stringify({ shape: 2 })).auto, C.AUTO_DEFAULTS)
  for (const [path, range] of [['auto.energy', [0, 1]], ['auto.variety', [0, 1]], ['auto.favourites', [0, 1]], ['auto.returnBars', [1, 16]]]) assert.deepEqual(C.params[path].slice(0, 2), range)
  assert.equal(C.params['auto.returnBars'][2], 1)
  const d = C.defaults()
  assert.equal(d.morphTime, 2); assert.equal(d.globalIntensity, .8); assert.equal(d.decayScale, 1); assert.equal(d.metronome.bpm, 120); assert.equal(d.bank, 1); assert.equal(d.gate.on, false); assert.deepEqual(d.groove, { ambient: .6, look: .85 }); assert.equal(d.look.palette, 'Spectrum')
  // Auto's own hits are not "played by the player": they never become the last effect played.
  assert.equal(C.isPlayedSource('auto'), false); assert.equal(C.isPlayedSource('auto:bed'), false); assert.equal(C.isPlayedSource('key:KeyA'), true); assert.equal(C.isPlayedSource('midi:x:1:36'), true)
})

test('live link: auto.on / auto.flash / auto.energy / auto.variety / auto.favourites / auto.returnBars are global params with ranges; unknown ones are refused', () => {
  const s = C.defaults(), cat = C.buildCatalogue(s, 'test'), g = key => cat.global.find(p => p.key === key)
  assert.deepEqual([g('auto.on').type, g('auto.on').value, g('auto.flash').type, g('auto.flash').value], ['bool', false, 'bool', false])
  for (const [key, min, max, value] of [['auto.energy', 0, 1, .6], ['auto.variety', 0, 1, .5], ['auto.favourites', 0, 1, .6], ['auto.returnBars', 1, 16, 2]]) { const p = g(key); assert.deepEqual([p.min, p.max, p.value], [min, max, value], key); assert.ok(p.name.startsWith('Auto VJ')) }
  assert.equal(cat.global.filter(p => p.key.startsWith('auto.')).length, 6)
  const plan = C.planSet(s, 'global', { 'auto.on': true })
  assert.deepEqual(plan.ops, [{ path: 'auto.on', value: true }]); assert.deepEqual(plan.errors, []); assert.equal(C.describeLive(plan.name, plan.applied), 'Lab · auto.on on')
  assert.deepEqual(C.planSet(s, 'global', { auto: 'on', 'auto mode': false, autopilot: 1 }).ops.map(o => o.value), [true, false, true])
  const p2 = C.planSet(s, 'global', { 'auto.energy': 3, 'auto variety': .25, 'auto.returnBars': 0, 'auto.flash': true, 'auto.speed': 2, 'auto.': 1 })
  assert.deepEqual(p2.ops, [{ path: 'auto.energy', value: 1 }, { path: 'auto.variety', value: .25 }, { path: 'auto.returnBars', value: 1 }, { path: 'auto.flash', value: true }])
  assert.deepEqual(p2.errors, ['unknown parameter auto.speed', 'unknown parameter auto.'])
  assert.deepEqual(C.planSet(s, 'global', { 'auto.energy': 'loud' }).errors, ['auto.energy must be a number'])
  // The older aliases still land where they did.
  assert.equal(C.planSet(s, 'global', { intensity: .5 }).ops[0].path, 'globalIntensity'); assert.equal(C.planSet(s, 'global', { bpm: 128 }).ops[0].path, 'metronome.bpm'); assert.equal(C.planSet(s, 'global', { gate: true }).ops[0].path, 'gate.on')
  // The page applies auto.on through app.setAuto (ui/live.js), like gate.on and audio.listen.
  assert.ok(/op\.path === 'auto\.on'\) \{ app\.setAuto\(!!op\.value, 'eco'\)/.test(www('ui/live.js')))
})

// A small page for the real input scripts (keyboard.js, midi-io.js), as in input.test.mjs.
function harness() {
  const events = {}, elements = {}, calls = []
  class Element { constructor() { this.textContent = ''; this.hidden = false; this.classList = { add() {}, remove() {}, toggle() {} } } setAttribute(k, v) { this[k] = v } }
  const document = { hidden: false, activeElement: { blur() {} }, getElementById(id) { return elements[id] ||= new Element() }, createElement() { return new Element() }, addEventListener() {} }
  const window = { VizCore: C, addEventListener(name, fn) { (events[name] ||= []).push(fn) } }
  const state = C.defaults(), engine = new C.Engine()
  const app = { state, engine, shift: false, remapping: null, panel: { render() {}, updateMidi() {} }, gesture() {}, notice() {}, changed() {}, refresh() {}, now: () => 0, auto: false,
    fire(id, intensity, source, hold) { calls.push(['fire', id, source]); return engine.trigger(id, intensity, 0, source, hold) }, release(id, source) { engine.release(id, 0, source) },
    setParam(path, value) { calls.push(['param', path]); C.setPath(state, path, value) }, hitPad(i, v, source) { calls.push(['pad', i]); return 'pulse' }, kitSelect() {},
    toggleAuto(source) { calls.push(['auto', source]); this.auto = !this.auto; return true }, toggleFavourite(source) { calls.push(['favourite', source]) }, toggleGate(source) { calls.push(['gate', source]) }, setGateQuantize() {}, toggleFullscreen(s) { calls.push(['fs', s]) }, setBank(b) { calls.push(['bank', b]) }, bankStep() {}, stripCycle() {}, toggleMetro() { calls.push(['metro']) }, tap() {}, nextShape() {}, resetEffects() {}, close() {} }
  const context = vm.createContext({ window, document, navigator: {}, console, Array, Map, Set, setTimeout, clearTimeout, performance, Date })
  const load = path => vm.runInContext(www(path), context)
  const dispatch = (name, overrides = {}) => { const event = { code: 'KeyA', target: { tagName: 'BODY' }, repeat: false, prevented: false, preventDefault() { this.prevented = true }, ...overrides }; for (const fn of events[name] || []) fn(event); return event }
  return { app, calls, load, window, dispatch }
}

test('the key: Alt+A (Ctrl+A in the APK) toggles auto; plain A still fires; free of every other shortcut', () => {
  assert.equal(C.autoForKey({ code: 'KeyA', altKey: true }), true); assert.equal(C.autoForKey({ code: 'KeyA', ctrlKey: true }), true); assert.equal(C.autoForKey({ code: 'KeyA', altKey: true, shiftKey: true }), true)
  assert.equal(C.autoForKey({ code: 'KeyA' }), false); assert.equal(C.autoForKey({ code: 'KeyA', shiftKey: true }), false); assert.equal(C.autoForKey({ code: 'KeyA', altKey: true, metaKey: true }), false)
  for (const code of ['KeyS', 'KeyG', 'KeyQ', 'KeyC', 'Digit1', 'NumpadMultiply']) assert.equal(C.autoForKey({ code, altKey: true }), false, code)
  // No clash: the bank keys, the favourite key, gate (Alt+G), quantize (Alt+Q) and the conversation (Alt+C) are other keys.
  assert.equal(C.bankForKey({ code: 'KeyA', altKey: true }), null); assert.equal(C.favouriteForKey({ code: 'KeyA', altKey: true }), false)
  assert.ok(!C.reserved.includes('KeyA') && C.isEffectCode('KeyA'), 'A stays an effect key')
  const src = www('input/keyboard.js'); for (const other of ["code === 'KeyG' || code === 'KeyQ'", "event.code === 'KeyC'"]) assert.ok(src.includes(other))
  const h = harness(); h.load('input/keyboard.js'); h.window.VizKeyboard.install(h.app)
  const e = h.dispatch('keydown', { altKey: true }); assert.ok(e.prevented); assert.deepEqual(h.calls, [['auto', 'key']]); assert.equal(h.app.auto, true)
  h.dispatch('keydown', { altKey: true, repeat: true }); assert.equal(h.calls.length, 1, 'a held key does not flip it back')
  h.dispatch('keyup', { altKey: true }); h.dispatch('keydown', { ctrlKey: true }); assert.deepEqual(h.calls.at(-1), ['auto', 'key']); assert.equal(h.app.auto, false)
  assert.equal(h.calls.filter(c => c[0] === 'fire').length, 0, 'Alt+A / Ctrl+A do not play the A effect')
  // Not while typing in a field (Ctrl+A stays "select all" there); plain A is still Pulse.
  for (const target of [{ tagName: 'INPUT', type: 'text' }, { tagName: 'TEXTAREA' }]) { const t = h.dispatch('keydown', { ctrlKey: true, target }); assert.equal(t.prevented, false) }
  assert.equal(h.calls.filter(c => c[0] === 'auto').length, 2)
  h.dispatch('keydown'); assert.deepEqual(h.calls.at(-1), ['fire', 'pulse', 'key:KeyA'])
  // The other Alt shortcuts still go where they went.
  h.dispatch('keydown', { code: 'KeyG', altKey: true }); assert.deepEqual(h.calls.at(-1), ['gate', 'key'])
  h.dispatch('keydown', { code: 'KeyS', altKey: true }); assert.deepEqual(h.calls.at(-1), ['favourite', 'key'])
  h.dispatch('keydown', { code: 'Digit8', altKey: true }); assert.deepEqual(h.calls.at(-1), ['bank', 8])
})

test('the Mikro: Auto (CC 35) toggles auto on press only, with or without Shift; free of every other mapping; a learned CC still wins; its light', () => {
  assert.equal(C.effectControlCc.auto, 35)
  const others = Object.entries(C.effectControlCc).filter(([k]) => k !== 'auto').map(([, v]) => v)
  assert.ok(!others.includes(35)); assert.ok(!C.paramButtons.some(b => b.cc === 35)); assert.equal(C.presetAction(35, 127, true), null)
  assert.equal(new Set(Object.values(C.effectControlCc)).size, Object.values(C.effectControlCc).length, 'no two controls share a CC')
  const h = harness(); h.load('input/midi-io.js'); const io = h.window.VizMidiIO.create(h.app)
  io.receive([176, 35, 127], 'Maschine Bridge'); assert.deepEqual(h.calls, [['auto', 'mikro']])
  io.receive([176, 35, 0], 'Maschine Bridge'); assert.equal(h.calls.length, 1, 'the release does nothing')
  io.receive([176, 45, 127], 'Maschine Bridge'); io.receive([176, 35, 127], 'Maschine Bridge'); io.receive([176, 35, 0], 'Maschine Bridge'); io.receive([176, 45, 0], 'Maschine Bridge')
  assert.deepEqual(h.calls, [['auto', 'mikro'], ['auto', 'mikro']]); assert.equal(h.app.auto, false)
  // The neighbours are untouched: Lock (36) is full screen, Star (21) the favourite, Play (42) the metronome, a pad plays.
  io.receive([176, 36, 127], 'Maschine Bridge'); io.receive([176, 21, 127], 'Maschine Bridge'); io.receive([176, 42, 127], 'Maschine Bridge'); io.receive([144, 36, 100], 'Maschine Bridge')
  assert.deepEqual(h.calls.slice(2), [['fs', 'mikro'], ['favourite', 'mikro'], ['metro'], ['pad', 0]])
  // MIDI-learned onto a parameter, CC 35 drives that parameter instead (as for every other button).
  h.app.state.midi.cc[35] = { param: 'look.hue', relative: false }; io.receive([176, 35, 127], 'Maschine Bridge')
  assert.deepEqual(h.calls.at(-1), ['param', 'look.hue']); assert.equal(h.calls.filter(c => c[0] === 'auto').length, 2)
  // The light is sent on CC 35 from app.autoLed() (bright = it leads, dim = it follows him).
  const io2 = www('input/midi-io.js'); assert.ok(io2.includes('bytes.push(176, C.effectControlCc.auto, al)') && io2.includes('app.autoLed'))
  const appSrc = www('app.js'); assert.ok(/autoLed\(\) \{ return !auto\.on \? 0 : auto\.state === 'follow' \? C\.LED_DIM : C\.LED_BRIGHT \}/.test(appSrc))
})

test('wiring: the chip, the ☰ → Play row, the legend, the script order, and the app plays auto through app.fire', () => {
  const html = www('index.html'), app = www('app.js'), legend = www('ui/legend.js'), menu = www('ui/menu.js'), panel = www('ui/panel.js')
  assert.ok(/<button id="auto-chip" class="chip auto-chip" data-on="0" aria-pressed="false"[^>]*>Auto<\/button>/.test(html), 'the chip, off at start')
  assert.ok(html.indexOf('id="auto-chip"') > html.indexOf('class="hud-status"') && html.indexOf('id="auto-chip"') < html.indexOf('id="menu"'), 'in the status line under the top bar')
  const play = html.slice(html.indexOf('aria-label="Play"'), html.indexOf('aria-label="View"'))
  assert.ok(play.includes('data-for="auto-pill"') && play.includes('Auto VJ <kbd>Alt+A</kbd>') && play.includes('id="auto-pill"'), 'a row in ☰ → Play')
  assert.ok(html.indexOf('core/auto.js') > html.indexOf('core/groove.js') && html.indexOf('core/auto.js') < html.indexOf('app.js"'))
  assert.ok(legend.includes('Alt+A = AUTO VJ') && legend.includes('Auto = AUTO VJ on / off'))
  assert.ok(menu.includes("el('auto-pill').onclick") && panel.includes("range(effects, 'auto.energy')") && panel.includes('app.setAuto(value'))
  // The app: starts off, plays hits as taps and beds as held keys from its own sources, notices his hits, never restores "on".
  assert.ok(app.includes('state.auto.on = false'))
  assert.ok(app.includes("app.fire(ev.id, ev.vel * gi, 'auto', false, pad)") && app.includes("app.fire(ev.id, ev.level * gi, 'auto:bed', true, pad)") && app.includes("app.release(ev.id, 'auto:bed')"))
  assert.ok(/if \(C\.isPlayedSource\(source\)\) \{\s*auto\.manual\(\)/.test(app), 'a played hit hands back')
  assert.ok(app.includes('auto.advance(groove.clock.beat(syncClock.pos), autoCtx())'), 'stepped on the groove beat (the bar he tapped in)')
  assert.ok(app.includes("document.getElementById('auto-chip').onclick = () => { app.gesture(); app.toggleAuto('chip')"))
  assert.ok(!/setBank\([^)]*\)[^\n]*autoRun|autoRun[^\n]*setBank/.test(app), 'auto never changes his bank')
  // Listen is read once a frame and shared by the droplet and the ear.
  assert.equal(app.split('app.listen?.read(dt)').length - 1, 1)
})
