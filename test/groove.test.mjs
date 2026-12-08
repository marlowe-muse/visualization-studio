import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'gate', 'keymap', 'engine', 'kit', 'presets', 'favourites', 'live', 'search', 'groove'].map(n => require('../www/core/' + n + '.js')))

// 2026-11-09 Bank 8 · Groove: the cloud dances, locked to the lab BPM and the bar.
const IDS = ['grv-bounce', 'grv-step', 'grv-pump', 'grv-and', 'grv-twist', 'grv-duck', 'grv-clap', 'grv-hat', 'grv-turn', 'grv-roll', 'grv-pop', 'grv-echo', 'grv-pose', 'grv-ghost', 'grv-build', 'grv-drop']
const GV = C.GV, near = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps

// The engine and the groove run together the way app.js runs them, at 120 BPM (beat = 2 t).
function sim({ bpm = 120, fps = 120, gate = false } = {}) {
  const e = new C.Engine(), g = new C.Groove(), env = new Float32Array(16), size = new Float32Array(16).fill(1), speed = new Float32Array(16).fill(1)
  e.tempoScale = 120 / bpm
  if (gate) e.setGate({ on: true, attackMs: 15, releaseMs: 15 })
  let t = 0
  const beat = () => t * bpm / 60
  return {
    e, g, size, speed, beat,
    hit(id, strength = 1, hold = false) { e.trigger(id, strength, t, 'k', hold); return g.hit(IDS.indexOf(id), strength, beat(), { gate: gate && hold }) },
    release(id) { e.release(id, t, 'k') },
    // Run frame by frame up to `to` beats; returns the pose of the last frame (a copy).
    to(to, inp = {}, each) {
      let o = g.out
      while (beat() < to - 1e-9) {
        t = Math.min(t + 1 / fps, to * 60 / bpm); e.step(t)
        for (let i = 0; i < 16; i++) env[i] = e.values[C.GROOVE_BASE + i]
        o = g.step(1 / fps, beat(), { env, size, speed, bank: !!inp.bank, ambient: inp.ambient || 0, look: inp.look || 0, bpm })
        if (each) each(o, beat())
      }
      return Float32Array.from(o)
    }
  }
}

test('Bank 8 · Groove: 16 grv-* effects in GROOVE_SLOTS order after Droplet, sized, tempo-scaled, snappy attack', () => {
  const b = C.banks.find(b => b.id === 8)
  assert.equal(b.name, 'Groove'); assert.deepEqual(b.effects, IDS); assert.deepEqual(C.GROOVE_SLOTS, IDS)
  assert.equal(C.banks.length, 8); assert.equal(C.GROOVE_BASE, C.DROPLET_BASE + 16); assert.equal(C.bankBase[8], C.GROOVE_BASE)
  IDS.forEach((id, i) => {
    const e = C.effects[C.GROOVE_BASE + i]
    assert.equal(e.id, id); assert.equal(e.bank, 8); assert.equal(e.index, C.GROOVE_BASE + i); assert.equal(e.tempo, true); assert.equal(e.sustain, .85)
    assert.ok(e.attack <= .005 && e.attack > 0); assert.ok(e.decay > 0); assert.ok(C.sizedEffects.includes(id)); assert.ok(C.effectParamList(id).includes('size'))
    assert.ok(e.name && e.description)
  })
  assert.equal(C.effects.length, 138); assert.equal(new Set(C.effectIds).size, 138); assert.equal(new Set(C.effects.map(e => e.name)).size, 138)
  assert.equal(new C.Engine().values.length, 138)
  // Banks 1–7 are where they were, and none of their effects is tempo-scaled.
  assert.deepEqual(C.banks.slice(0, 7).map(b => [b.id, b.name, b.effects.length]), [[1, 'Classic', 26], [2, 'Spikes', 16], [3, 'Flow', 16], [4, 'Swarm', 16], [5, 'Mirror', 16], [6, 'Glitch', 16], [7, 'Droplet', 16]])
  assert.equal(C.DROPLET_BASE, 106); assert.ok(C.effects.filter(e => e.bank !== 8).every(e => !e.tempo))
  assert.equal(C.effects.find(e => e.id === 'pulse').attack, .012); assert.equal(C.effects.find(e => e.id === 'pulse').sustain, .65)
})

test('Alt+8 / Ctrl+8 / Alt+Shift+8 / numpad 8 pick Bank 8; Shift + Mute / Solo cycle through all eight', () => {
  assert.equal(C.bankForKey({ code: 'Digit8', altKey: true }), 8); assert.equal(C.bankForKey({ code: 'Digit8', ctrlKey: true }), 8)
  assert.equal(C.bankForKey({ code: 'Digit8', altKey: true, shiftKey: true }), 8); assert.equal(C.bankForKey({ code: 'Numpad8', altKey: true }), 8); assert.equal(C.bankForKey({ code: 'Numpad8', ctrlKey: true }), 8)
  assert.equal(C.bankForKey({ code: 'Digit8' }), null); assert.equal(C.bankForKey({ code: 'Digit8', altKey: true, metaKey: true }), null)
  assert.equal(C.bankForKey({ code: 'Digit9', altKey: true }), null)
  for (let n = 1; n <= 7; n++) assert.equal(C.bankForKey({ code: 'Digit' + n, altKey: true }), n)
  let b = 1; const up = []; for (let i = 0; i < 8; i++) { b = C.nextBank(b, 1); up.push(b) }
  assert.deepEqual(up, [2, 3, 4, 5, 6, 7, 8, 1])
  const down = []; for (let i = 0; i < 8; i++) { b = C.nextBank(b, -1); down.push(b) }
  assert.deepEqual(down, [8, 7, 6, 5, 4, 3, 2, 1])
  assert.equal(C.bankName(8), 'Groove'); assert.deepEqual(C.bankIds(), [1, 2, 3, 4, 5, 6, 7, 8])
})

test('Bank 8 key map and pads: A S D F G H J K L Q W E R T Y U = the 16, the rest at half; saved with remaps; old saves get it', () => {
  const k = C.defaultKeymap(8)
  assert.equal(Object.keys(k).length, 36)
  'ASDFGHJKLQWERTYU'.split('').forEach((l, i) => { assert.equal(k['Key' + l].id, IDS[i]); assert.equal(k['Key' + l].intensity, 1) })
  assert.equal(k.KeyI.id, 'grv-bounce'); assert.equal(k.KeyI.intensity, .5); assert.equal(k.Digit1.intensity, .5)
  assert.ok(Object.values(k).every(x => x.id.startsWith('grv-')))
  assert.deepEqual(C.bankOrder(8), IDS) // Mikro pad n / LAN-XI channel n = the n-th effect
  const s = C.defaults(); assert.equal(s.bank, 1); s.bank = 8; assert.equal(C.activeKeymap(s).KeyA.id, 'grv-bounce')
  C.remap(C.keymapFor(s, 8), 'KeyA', 'KeyM')
  const back = C.parsePreset(C.serialize(s)); assert.equal(back.bank, 8); assert.equal(back.bankKeymaps[8].KeyM.id, 'grv-bounce'); assert.equal(back.keymap.KeyA.id, 'pulse')
  const old = C.parsePreset(JSON.stringify({ schema: 4, bank: 7, bankKeymaps: { 7: { KeyZ: { id: 'drop-hit' } } } }))
  assert.equal(old.bank, 7); assert.equal(old.bankKeymaps[8].KeyA.id, 'grv-bounce'); assert.equal(old.bankKeymaps[8].KeyU.id, 'grv-drop')
  assert.equal(C.parsePreset(JSON.stringify({ bank: 9 })).bank, 1)
  assert.equal(C.parsePreset(JSON.stringify({ bankKeymaps: { 8: { KeyA: { id: 'grv-nope' } } } })).bankKeymaps[8].KeyA.id, 'grv-bounce')
})

test("Bank 8's own settings: groove.ambient and groove.look have defaults, ranges, survive a save, and old saves get the defaults", () => {
  const s = C.defaults(); assert.deepEqual(s.groove, { ambient: .6, look: .85 })
  assert.deepEqual(C.params['groove.ambient'].slice(0, 2), [0, 1]); assert.deepEqual(C.params['groove.look'].slice(0, 2), [0, 1])
  s.groove.ambient = .2; s.groove.look = 0
  const back = C.parsePreset(C.serialize(s)); assert.equal(back.groove.ambient, .2); assert.equal(back.groove.look, 0)
  assert.deepEqual(C.parsePreset(JSON.stringify({ schema: 4 })).groove, { ambient: .6, look: .85 })
  assert.equal(C.parsePreset(JSON.stringify({ groove: { ambient: 9, look: -3 } })).groove.ambient, 1)
  // Nothing global moved: the lab's own defaults are what they were.
  assert.equal(s.morphTime, 2); assert.equal(s.decayScale, 1); assert.equal(s.look.palette, 'Spectrum'); assert.equal(s.look.trails, .5); assert.equal(s.metronome.bpm, 120); assert.equal(s.gate.attackMs, 15)
})

test('live link: every Bank 8 effect is in the catalogue with its params and ranges, settable by id or name; bank accepts 8', () => {
  const s = C.defaults(), cat = C.buildCatalogue(s, 't')
  assert.equal(cat.effects.length, 138); assert.deepEqual(cat.banks[7], { id: 8, name: 'Groove' })
  const list = cat.effects.filter(e => e.bank === 8); assert.deepEqual(list.map(e => e.id), IDS)
  for (const e of list) {
    assert.deepEqual(e.params.map(p => p.key), ['speed', 'intensity', 'size', 'colour', 'hold', 'amount', 'sync', 'syncIntensity', 'enabled', 'favourite'], e.id)
    const by = Object.fromEntries(e.params.map(p => [p.key, p]))
    assert.deepEqual([by.speed.min, by.speed.max, by.speed.value], [.25, 12, 1]); assert.deepEqual([by.size.min, by.size.max, by.size.value], [.3, 3, 1])
    assert.deepEqual([by.intensity.min, by.intensity.max], [0, 2]); assert.deepEqual([by.sync.min, by.sync.max, by.sync.value], [0, 16, 0]); assert.equal(by.hold.value, .85)
    assert.equal(e.favourite, false); assert.ok(e.description)
  }
  const bank = cat.global.find(g => g.key === 'bank'); assert.equal(bank.max, 8); assert.ok(/8 Groove/.test(bank.name))
  assert.deepEqual(C.planSet(s, 'global', { bank: 8 }).ops, [{ path: 'bank', value: 8 }])
  assert.equal(C.planSet(s, 'global', { bank: 12 }).ops[0].value, 8) // clamped to the banks that exist
  const p = C.planSet(s, 'grv-bounce', { speed: 2, size: 1.5, intensity: 1.2, sync: 4, hold: .5, colour: .3 })
  assert.deepEqual(p.errors, []); assert.equal(p.effect, 'grv-bounce')
  assert.deepEqual(p.ops, [{ path: 'effects.grv-bounce.tune.speed', value: 2 }, { path: 'effects.grv-bounce.tune.size', value: 1.5 }, { path: 'effects.grv-bounce.tune.amount', value: 1.2 }, { path: 'effects.grv-bounce.sync', value: 4 }, { path: 'effects.grv-bounce.tune.sustain', value: .5 }, { path: 'effects.grv-bounce.tune.colour', value: .3 }])
  for (const [name, id] of [['Two-step', 'grv-step'], ['Beat pump', 'grv-pump'], ['Drop on the one', 'grv-drop'], ['pop and lock', 'grv-pop'], ['Long exposure', 'grv-ghost']]) assert.equal(C.planSet(s, name, { sync: 1 }).effect, id)
  assert.equal(C.planSet(s, 'grv-hat', { speed: 99, size: 0 }).applied.speed, 12); assert.equal(C.planSet(s, 'grv-hat', { size: 0 }).applied.size, .3)
  assert.deepEqual(C.planSet(s, 'grv-echo', { wat: 1 }).errors, ['unknown parameter wat'])
  // The bank's own settings are global params (with spoken aliases).
  assert.ok(cat.global.some(g => g.key === 'groove.ambient' && g.min === 0 && g.max === 1 && g.value === .6)); assert.ok(cat.global.some(g => g.key === 'groove.look' && g.value === .85))
  assert.deepEqual(C.planSet(s, 'global', { 'idle groove': .2, 'groove colours': 0 }).ops, [{ path: 'groove.ambient', value: .2 }, { path: 'groove.look', value: 0 }])
  JSON.stringify(cat)
})

test('favourites and search work on Bank 8 effects', () => {
  const s = C.defaults()
  const star = C.planSet(s, 'grv-pose', { star: true }); assert.deepEqual(star.ops, [{ path: 'effects.grv-pose.favourite', value: true }])
  s.effects['grv-pose'].favourite = true
  const entry = C.favouriteLogEntry(s, 'grv-pose', true, 'key'); assert.equal(entry.bank, 8); assert.equal(entry.name, 'Vogue'); assert.equal(entry.params.size, 1); assert.equal(entry.lab.bpm, 120)
  C.appendFavouriteLog(s, entry); s.lastPlayed = { id: 'grv-pose', at: 'x', source: 'key' }
  const cat = C.buildCatalogue(s, 't'); assert.ok(cat.favourites.includes('grv-pose')); assert.equal(cat.lastPlayed.bank, 8); assert.equal(cat.favouritesLog.at(-1).id, 'grv-pose')
  assert.equal(C.favouriteToast('grv-pose', true), '★ Vogue (bank 8)')
  const back = C.parsePreset(C.serialize(s)); assert.equal(back.effects['grv-pose'].favourite, true); assert.equal(back.lastPlayed.id, 'grv-pose')
  const items = C.searchIndex(), names = q => C.searchItems(items, q).filter(r => r.kind === 'effect').map(r => r.name)
  assert.deepEqual(names('vogue'), ['Vogue']); assert.equal(names('groove').length, 16); assert.ok(names('bounce').includes('Bounce'))
})

test('the engine: a Bank 8 tail lasts the same number of beats at any tempo; banks 1–7 ignore the tempo', () => {
  const at = (id, scale, seconds, frames) => { const e = new C.Engine(); e.tempoScale = scale; e.trigger(id, 1, 0, 'k', false); let v; for (let i = 1; i <= frames; i++) v = e.step(seconds * i / frames)[id]; return v }
  const fast = at('grv-bounce', 1, 1, 120), slow = at('grv-bounce', 2, 2, 120) // 2 beats at 120 BPM, 2 beats at 60 BPM
  assert.ok(fast > .2 && fast < .9); assert.ok(Math.abs(fast - slow) < .02, fast + ' vs ' + slow)
  assert.ok(at('grv-bounce', 2, 1, 120) > fast + .1) // the same second is fewer beats at 60 BPM
  assert.equal(at('pulse', 2, .5, 60), at('pulse', 1, .5, 60)); assert.equal(at('spike-radial', .6, .5, 60), at('spike-radial', 1, .5, 60))
  // Gate mode holds a Bank 8 effect like any other.
  const g = new C.Engine(); g.setGate({ on: true, attackMs: 15, releaseMs: 15 }); g.trigger('grv-step', 1, 0, 'k', true)
  assert.ok(near(g.step(.015)['grv-step'], 1)); assert.ok(near(g.step(3)['grv-step'], 1)); g.release('grv-step', 3, 'k'); assert.equal(g.step(3.02)['grv-step'], 0)
})

test('beat shapes: kick on the beat, swell into it, arc between, accents by bar position, grids', () => {
  assert.equal(C.grooveKick(0), 1); assert.ok(C.grooveKick(.5, 5.5) < .07); assert.equal(C.grooveKick(-.1), 0)
  assert.equal(C.grooveSwell(0), 0); assert.equal(C.grooveSwell(1), 1); assert.ok(C.grooveSwell(.5) < .2)
  assert.equal(C.grooveArc(0), 0); assert.equal(C.grooveArc(.5), 1); assert.equal(C.grooveArc(1), 0)
  assert.ok(near(C.grooveSnapIn(0), 0)); assert.equal(C.grooveSnapIn(.22), 1); assert.equal(C.grooveSnapIn(.9), 1); assert.ok(C.grooveSnapIn(.15) > 1) // overshoot
  assert.deepEqual([0, 1, 2, 3, 4, 5.5, -1].map(C.grooveAccent), [1, .6, .8, .6, 1, .6, .6])
  assert.deepEqual([0, 3.99, 4, 9.5, -.5].map(C.grooveBarBeat), [0, 3, 0, 1, 3])
  assert.equal(C.grooveBarPhase(6), .5); assert.equal(C.groovePhrasePhase(20), .25); assert.equal(C.grooveSixteenth(1.25), 5); assert.equal(C.grooveSixteenth(4), 0)
  assert.equal(C.grooveNextGrid(8.1, 4), 8.25); assert.equal(C.grooveNextGrid(8.25, 4), 8.25); assert.equal(C.grooveNextGrid(8.26, 4), 8.5); assert.equal(C.grooveNextGrid(8.1, 1), 9); assert.equal(C.grooveNextGrid(8.1, 8), 8.125)
  // Speed → a musical division of the beat.
  assert.deepEqual([1, .3, .5, .7, 1.5, 2, 2.6, 3, 3.6, 12, NaN, 0].map(C.grooveRate), [1, .25, .5, .5, 2, 2, 3, 3, 4, 4, 1, 1])
})

test('the moves as pure functions of the beat: two-step, twist, clap, pop & lock, vogue, colours', () => {
  // Two-step: left on 1 and 3, right on 2 and 4; holds, then arrives exactly on the beat.
  assert.equal(C.grooveStepSway(0), -1); assert.equal(C.grooveStepSway(.5), -1); assert.ok(C.grooveStepSway(.8) > -1 && C.grooveStepSway(.8) < 0)
  assert.ok(near(C.grooveStepSway(1 - 1e-9), 1, 1e-6)); assert.equal(C.grooveStepSway(1), 1); assert.equal(C.grooveStepSway(1.5), 1); assert.equal(C.grooveStepSway(2), -1); assert.equal(C.grooveStepSway(3.2), 1)
  // Twist: the other way on every beat, done 22 % in, continuous across the line.
  assert.ok(near(C.grooveTwistPose(0), -1)); assert.equal(C.grooveTwistPose(.22), 1); assert.equal(C.grooveTwistPose(.9), 1); assert.ok(near(C.grooveTwistPose(1), 1)); assert.equal(C.grooveTwistPose(1.5), -1); assert.equal(C.grooveTwistPose(2.5), 1)
  // Clap: opening through 1 and 3, shut 7 % into 2 and 4.
  assert.equal(C.grooveClapOpen(0), 0); assert.ok(C.grooveClapOpen(.99) > .99); assert.equal(C.grooveClapOpen(1), 1); assert.equal(C.grooveClapOpen(1.07), 0); assert.equal(C.grooveClapOpen(1.6), 0); assert.ok(C.grooveClapOpen(2.5) > .7); assert.equal(C.grooveClapOpen(3.5), 0)
  // Pop & lock: locked on the one, one more slice per 8th, all flipped on the "and" of 4.
  const pop = c => Array.from(C.groovePopSlices(c, new Float64Array(6)))
  assert.deepEqual(pop(.2), [0, 0, 0, 0, 0, 0]); assert.deepEqual(pop(.75), [1, 0, 0, 0, 0, 0]); assert.deepEqual(pop(1.25), [1, 0, 0, 0, 0, -1])
  assert.deepEqual(pop(3.25), [1, 1, -1, 1, -1, -1]); assert.deepEqual(pop(3.75), [-1, -1, 1, -1, 1, 1]); assert.deepEqual(pop(4.2), [0, 0, 0, 0, 0, 0]); assert.deepEqual(pop(4.75), [1, 0, 0, 0, 0, 0])
  // Vogue: a held pose per beat; 8 poses, then it repeats.
  const pose = c => Array.from(C.groovePose(c, new Float64Array(6)))
  assert.deepEqual(pose(.5), pose(.9)); assert.notDeepEqual(pose(.5), pose(1.5)); assert.deepEqual(pose(.5), pose(8.5)); assert.equal(new Set([0, 1, 2, 3, 4, 5, 6, 7].map(k => pose(k + .5).join())).size, 8)
  // Colours: one chord per bar, four bars to the phrase.
  assert.notDeepEqual(C.grooveBarColours(0), C.grooveBarColours(4)); assert.deepEqual(C.grooveBarColours(3.99), C.grooveBarColours(0)); assert.deepEqual(C.grooveBarColours(16), C.grooveBarColours(0)); assert.equal(new Set([0, 4, 8, 12].map(b => C.grooveBarColours(b).join())).size, 4)
})

test('build, drop and echo plans: where they land', () => {
  // Build: the bar line nearest the hit + 4 bars.
  assert.equal(C.grooveBuildDrop(8), 24); assert.equal(C.grooveBuildDrop(8.3), 24); assert.equal(C.grooveBuildDrop(7.6), 24); assert.equal(C.grooveBuildDrop(10.1), 28); assert.equal(C.grooveBuildDrop(0), 16)
  for (const hb of [0, 1.9, 2.1, 5, 13.7]) { const d = C.grooveBuildDrop(hb); assert.equal(d % 4, 0); assert.ok(d - hb >= 14 && d - hb <= 18) }
  // The roll: quarters, 8ths, 16ths, 32nds as the drop comes.
  assert.deepEqual([16, 9, 8, 4.5, 4, 2.5, 2, .1].map(C.grooveBuildDiv), [1, 1, 2, 2, 4, 4, 8, 8])
  const mid = C.grooveBuildState(16, 8, 24); assert.equal(mid.q, .5); assert.equal(mid.div, 2); assert.equal(mid.pulse, 1); assert.ok(mid.after < 0)
  assert.ok(C.grooveBuildState(16.4, 8, 24).pulse < .25); assert.equal(C.grooveBuildState(24.5, 8, 24).after, .5); assert.equal(C.grooveBuildState(24.5, 8, 24).q, 1)
  // Drop: the next bar line; just after a one (≤ 0.2 beat) it slams at once.
  assert.equal(C.grooveDropTarget(9), 12); assert.equal(C.grooveDropTarget(11.9), 12); assert.equal(C.grooveDropTarget(12), 12); assert.equal(C.grooveDropTarget(12.1), 12.1); assert.equal(C.grooveDropTarget(12.3), 16); assert.equal(C.grooveDropTarget(.5), 4)
  // Echo: three answers a dotted eighth apart; at speed 2× half as far.
  assert.deepEqual(C.grooveEchoTimes(2), [2, 2.75, 3.5, 4.25]); assert.deepEqual(C.grooveEchoTimes(2, 2), [2, 2.375, 2.75, 3.125]); assert.deepEqual(C.GROOVE_ECHO_GAIN, [1, .6, .36, .2])
  // Where a ride may leave: any beat line, a half-bar for the two-beat moves, the bar for pop & lock.
  assert.equal(C.grooveExitGrid(0, 1), 1); assert.equal(C.grooveExitGrid(1, 1), .5); assert.equal(C.grooveExitGrid(6, 1), .5); assert.equal(C.grooveExitGrid(10, 1), .25); assert.equal(C.grooveExitGrid(2, 4), 1); assert.equal(C.grooveExitGrid(2, .5), .5)
})

test("the groove's own beat count: tap / downbeat anchor the bar without touching the lab clock; a metronome start keeps the count", () => {
  const c = new C.GrooveClock(); assert.equal(c.beat(10.37), 10.37)
  c.anchor(10.37, 3); assert.ok(near(c.beat(10.37), 11)) // "now is beat 4 of the bar": the nearest such beat
  c.anchor(10.37, 0); assert.ok(near(c.beat(10.37), 12)); assert.ok(near(c.beat(11.37), 13))
  const d = new C.GrooveClock(); for (const pos of [.1, 1.9, 2.2, 7.7, 100.49]) { d.anchor(pos, 0); assert.ok(near(C.grooveBarPhase(d.beat(pos)) % 1, 0, 1e-9) || near(C.grooveBarPhase(d.beat(pos)), 1, 1e-9)) }
  // The metronome starts (its position restarts at 0): the count carries on from the nearest whole beat.
  const m = new C.GrooveClock(); m.offset = .25; m.relock(10.3, 0); assert.equal(m.beat(0), 11); assert.equal(m.beat(1), 12)
  // The dancer's stored beats move with the count: an echo still lands at the same real moment.
  const g = new C.Groove(); g.hit(11, 1, 8); const at = g.echoes.map(e => e.at)
  g.anchor(8.5, 0); const delta = g.clock.offset; assert.deepEqual(g.echoes.map(e => e.at), at.map(x => x + delta)); assert.equal(g.clock.beat(8.5) % 4, 0)
})

test('Bounce: squashed ON the beat, in the air between, the "one" hops highest', () => {
  const s = sim(); s.hit('grv-bounce', 1, true)
  const on = s.to(9); assert.ok(on[GV.squash] > .15, 'squashed on the beat ' + on[GV.squash]); assert.ok(on[GV.y] < 0); assert.equal(on[GV.on], 1)
  const air = s.to(9.5); assert.ok(air[GV.y] > .2, 'in the air ' + air[GV.y]); assert.ok(air[GV.squash] < 0)
  const one = s.to(12.5)[GV.y], two = s.to(13.5)[GV.y]; assert.ok(one > two * 1.1, one + ' vs ' + two)
  // The hit itself answers at once (a landing squash on the very next frame), whatever the beat phase.
  const h = sim(); h.to(8.37); h.hit('grv-bounce', 1, false); const first = h.to(8.39); assert.ok(first[GV.squash] > .1 && first[GV.on] === 1, 'instant ' + first[GV.squash])
})

test('Beat pump is on the beat, Offbeat on the "and", Sidechain ducks on the beat and swells into the next', () => {
  const p = sim(); p.hit('grv-pump', 1, true)
  const one = p.to(12)[GV.pump], late = p.to(12.9)[GV.pump], two = p.to(13)[GV.pump]
  assert.ok(one > .2 && two > .15 && one > two, one + ' ' + two); assert.ok(late < .02, 'gone before the next beat ' + late)
  assert.ok(p.to(16)[GV.accRadial] > 10) // a physics kick with it
  const a = sim(); a.hit('grv-and', 1, true)
  const onBeat = a.to(12)[GV.squash], and = a.to(12.5)[GV.squash]; assert.ok(and > .12 && and > onBeat * 5, and + ' vs ' + onBeat)
  const d = sim(); d.hit('grv-duck', 1, true)
  const duck = d.to(12), before = d.to(12.98), intoOne = d.to(15.98)
  assert.ok(duck[GV.pump] < -.15 && duck[GV.dim] > .4); assert.ok(before[GV.pump] > .05 && before[GV.dim] < .05); assert.ok(intoOne[GV.pump] > before[GV.pump] * 1.5, 'biggest into the one')
})

test('Two-step, Hip twist and Backbeat clap land on their beats', () => {
  const s = sim(); s.hit('grv-step', 1, true)
  assert.ok(s.to(12)[GV.sway] < -.3); assert.ok(s.to(12.5)[GV.sway] < -.3); assert.ok(s.to(13)[GV.sway] > .3); assert.ok(s.to(13.5)[GV.sway] > .3); assert.ok(s.to(14)[GV.sway] < -.3)
  const t = sim(); t.hit('grv-twist', 1, true)
  assert.ok(t.to(12.4)[GV.twist] > .5); assert.ok(t.to(13.4)[GV.twist] < -.5); assert.ok(t.to(14.4)[GV.twist] > .5)
  const c = sim(); c.hit('grv-clap', 1, true)
  const open = c.to(12.98), clap = c.to(13.01), shut = c.to(13.2), one = c.to(14.01)
  assert.ok(open[GV.split] > .35 && open[GV.flash] < .05); assert.ok(clap[GV.flash] > .6 && clap[GV.white] > .2, 'flash on 2 ' + clap[GV.flash]); assert.equal(shut[GV.split], 0); assert.ok(one[GV.flash] < .05, 'no clap on 3')
  assert.ok(c.to(15.01)[GV.flash] > .6, 'flash on 4')
})

test('Sixteenths lands on the next 16th and steps on the grid; Step turn turns on the beat and stays turned', () => {
  const h = sim(); h.to(8.1); h.hit('grv-hat', 1, true)
  assert.equal(h.to(8.24)[GV.bandStr], 0); const landed = h.to(8.26); assert.ok(landed[GV.bandStr] > .3, 'on the 16th ' + landed[GV.bandStr])
  const p1 = h.to(9.05)[GV.bandPos], p2 = h.to(9.3)[GV.bandPos], p3 = h.to(9.55)[GV.bandPos], p4 = h.to(9.8)[GV.bandPos]; assert.ok(p1 < p2 && p2 < p3 && p3 < p4); assert.ok(near(h.to(10.05)[GV.bandPos], p1))
  assert.ok(h.to(11.01)[GV.bandStr] > h.to(11.26)[GV.bandStr]) // the beat's own 16th is the brightest
  const t = sim(); t.to(8); t.hit('grv-turn', 1, true); const a0 = t.g.turnTarget; assert.ok(near(a0, Math.PI / 4))
  t.to(8.9); assert.equal(t.g.turnTarget, a0); t.to(9.02); const a1 = t.g.turnTarget; assert.ok(a1 - a0 > .6)
  t.to(9.9); assert.equal(t.g.turnTarget, a1); assert.ok(Math.abs(t.g.out[GV.yaw] - a1) < .02, 'the turn is done before the next beat')
  t.to(11.02); const before = t.g.turnTarget; t.to(12.02); const stepOne = t.g.turnTarget - before; t.to(13.02); const stepTwo = t.g.turnTarget - before - stepOne
  assert.ok(near(stepOne, stepTwo * 2, .02), 'a quarter turn on the one')
  t.release('grv-turn'); t.to(24); const kept = t.g.out[GV.yaw]; assert.ok(Math.abs(kept - t.g.turnTarget) < 1e-3 && kept > .1 && t.g.slots[8].w === 0) // it never unwinds
})

test('Trigger mode: a tap answers at once, rides the groove, and leaves ON a beat line; gate mode follows the key', () => {
  for (const [id, grid] of [['grv-bounce', 1], ['grv-pump', 1], ['grv-twist', 1], ['grv-step', 2], ['grv-clap', 2], ['grv-pop', 4]]) {
    const s = sim(), slot = s.g.slots[IDS.indexOf(id)]; s.to(8.3); assert.equal(s.hit(id, 1, false), true)
    assert.equal(s.to(8.32)[GV.on], 1, id + ' is on at once')
    let left = null
    s.to(30, {}, (o, b) => { if (left == null && !slot.on) left = b })
    assert.ok(left != null && left > 9.3 && left < 20, id + ' left at ' + left)
    assert.ok(Math.abs(left / grid - Math.round(left / grid)) < .02 / grid + .02, id + ' leaves on a ' + grid + '-beat line: ' + left)
    assert.equal(slot.w, 0); assert.equal(s.g.out[GV.on], 0); assert.equal(s.g.out[GV.squash], 0); assert.equal(s.g.out[GV.sway], 0)
    // Just before it left it was still dancing at its floor level, not fizzling.
    const r = sim(), rs = r.g.slots[IDS.indexOf(id)]; r.to(8.3); r.hit(id, 1, false); r.to(left - .1); assert.ok(rs.on && rs.w >= C.GROOVE_RIDE_FLOOR - 1e-6, id + ' rides ' + rs.w)
  }
  const g = sim({ gate: true }); g.to(8.3); g.hit('grv-bounce', 1, true)
  assert.ok(g.to(8.4).some(v => v !== 0)); assert.equal(g.to(9.6)[GV.on], 1); g.release('grv-bounce')
  const after = g.to(9.7); assert.equal(after[GV.on], 0); assert.equal(after[GV.y], 0) // 50 ms after the release, no beat-line wait
})

test('Build: four bars of quickening roll, the drop on the one, then gone; a second tap calls it off', () => {
  const s = sim(); s.to(8.3); s.hit('grv-build', 1, false); const slot = s.g.slots[14]; assert.equal(slot.target, 24)
  const early = s.to(10), late = s.to(23.9)
  assert.ok(late[GV.white] > early[GV.white] + .2 && late[GV.pump] < -.1 && late[GV.y] > .3 && late[GV.hue] > .2, 'it rises')
  assert.ok(s.to(24.04)[GV.flash] > 1, 'the drop'); assert.ok(s.g.out[GV.burst] > .3 && s.g.out[GV.accRadial] > 30)
  assert.equal(s.to(26.3)[GV.on], 0)
  const c = sim(); c.to(8.3); c.hit('grv-build', 1, false); c.to(12); assert.equal(c.g.out[GV.on], 1); c.hit('grv-build', 1, false); assert.equal(c.to(12.3)[GV.on], 0); assert.equal(c.to(24.05)[GV.flash], 0)
  // Gate mode: it lives while the key is held; letting go before the drop cancels it.
  const g = sim({ gate: true }); g.to(8.3); g.hit('grv-build', 1, true); assert.equal(g.to(16)[GV.on], 1); g.release('grv-build'); assert.equal(g.to(16.2)[GV.on], 0)
})

test('Drop on the one: winds up to the bar line, slams on it, rides the bar out; Echo answers a dotted eighth later', () => {
  const s = sim(); s.to(9); s.hit('grv-drop', 1, false); assert.equal(s.g.slots[15].target, 12)
  const now = s.to(9.05); assert.ok(now[GV.pump] < -.05, 'pulls in at once ' + now[GV.pump])
  const wound = s.to(11.95); assert.ok(wound[GV.pump] < -.25 && wound[GV.dim] > .4 && wound[GV.flash] < .4)
  const slam = s.to(12.03); assert.ok(slam[GV.flash] > 1.2 && slam[GV.pump] > .4 && slam[GV.burst] > .3 && slam[GV.zoom] > .1, 'the slam ' + slam[GV.flash])
  assert.equal(s.to(15.9)[GV.on], 1); assert.equal(s.to(16.3)[GV.on], 0)
  const late = sim(); late.to(12.1); late.hit('grv-drop', 1, false); assert.ok(late.to(12.13)[GV.flash] > 1, 'a press just after the one slams at once')
  const e = sim(); e.to(8.1); e.hit('grv-echo', 1, false)
  assert.ok(e.to(8.12)[GV.flash] > .3); const quiet = e.to(8.84)[GV.flash], answer = e.to(8.86)[GV.flash]; assert.ok(answer > quiet + .2, quiet + ' → ' + answer)
  const quiet2 = e.to(9.59)[GV.flash], answer2 = e.to(9.61)[GV.flash]; assert.ok(answer2 > quiet2 + .1, quiet2 + ' → ' + answer2); assert.equal(e.to(13)[GV.on], 0)
})

test('Pop & lock, Vogue, Body roll and Long exposure reach the pose', () => {
  const p = sim(); p.hit('grv-pop', 1, true); const mid = p.to(15.25); assert.equal(mid[GV.sliceOn], 1); assert.ok([0, 1, 2, 3, 4, 5].every(j => Math.abs(mid[GV.slices + j]) > .2))
  const lock = p.to(16.2); assert.ok([0, 1, 2, 3, 4, 5].every(j => Math.abs(lock[GV.slices + j]) < 1e-6), 'locked on the one')
  const v = sim(); v.hit('grv-pose', 1, true); const a = v.to(12.5), held = v.to(12.8), next = v.to(13.5)
  for (const k of [GV.lean, GV.twist, GV.squash, GV.split]) assert.ok(near(a[k], held[k], 3e-3)); assert.ok([GV.lean, GV.twist, GV.squash, GV.split].some(k => Math.abs(a[k] - next[k]) > .1))
  const r = sim(); r.hit('grv-roll', 1, true); const w = r.to(12.5); assert.ok(w[GV.waveAmp] > .15); assert.ok(w[GV.wavePhase] >= 0 && w[GV.wavePhase] < 2 * Math.PI + 1e-6)
  const g = sim(); g.hit('grv-ghost', 1, true); assert.ok(g.to(12.5)[GV.trails] > .7); assert.equal(g.g.out[GV.wipe], 0); assert.ok(g.to(13.02)[GV.wipe] > .6, 'the beat wipes the exposure')
})

test('scoped to Bank 8: nothing reaches the renderer outside it; inside, the idle beat and the bar colours; leaving restores', () => {
  const s = sim()
  assert.ok(s.to(8).every(v => v === 0), 'banks 1–7 with no Bank 8 effect alive: an all-zero pose')
  const inB = { bank: true, ambient: .6, look: .85 }
  const on = s.to(12, inB), off = s.to(12.5, inB)
  assert.equal(on[GV.on], 1); assert.ok(on[GV.flash] > off[GV.flash] * 4 && on[GV.flash] > .05, 'the beat shows at rest'); assert.ok(on[GV.pump] > 0 && on[GV.y] < 0)
  assert.ok(on[GV.flash] > s.to(13, inB)[GV.flash] * 1.3, 'the one is the heaviest')
  assert.ok(on[GV.look] > .8); assert.equal(on[GV.morphBeats], 2)
  const bar4 = C.grooveBarColours(12), bar1 = C.grooveBarColours(16)
  assert.ok([0, 1, 2].every(j => near(on[GV.colA + j], bar4[0][j], 1e-5) && near(on[GV.colB + j], bar4[1][j], 1e-5)))
  const next = s.to(16.01, inB); assert.ok([0, 1, 2].every(j => near(next[GV.colA + j], bar1[0][j], 1e-5)), 'the colours change on the one')
  assert.equal(s.to(17, { bank: true, ambient: 0, look: 0 })[GV.on], 0) // both turned down = the plain lab, in Bank 8
  assert.ok(s.to(24).every(v => v === 0), 'left Bank 8: everything is back')
  // A Bank 8 effect fired from another bank (tempo sync, Eco) still dances, without the bank's look.
  const x = sim(); x.hit('grv-pump', 1, false); const o = x.to(1); assert.equal(o[GV.on], 1); assert.ok(o[GV.pump] > .05); assert.equal(o[GV.look], 0); assert.equal(o[GV.morphBeats], 0)
})

test('it stays finite and in range under hammering, at any tempo and speed', () => {
  let seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646 }
  for (const bpm of [40, 120, 200]) for (const gate of [false, true]) {
    const s = sim({ bpm, gate, fps: 60 }); for (let i = 0; i < 16; i++) { s.speed[i] = [.25, 1, 2, 3, 12][Math.floor(rnd() * 5)]; s.size[i] = .3 + rnd() * 2.7 }
    for (let b = 0; b < 48; b += .37) {
      const id = IDS[Math.floor(rnd() * 16)]; s.hit(id, rnd() * 1.5 + .01, rnd() > .5); if (rnd() > .6) s.release(IDS[Math.floor(rnd() * 16)])
      if (rnd() > .9) s.g.anchor(s.beat(), Math.floor(rnd() * 4))
      const o = s.to(b + .37, { bank: rnd() > .5, ambient: 1, look: 1 })
      assert.ok(o.every(Number.isFinite)); assert.ok(o[GV.pump] >= -.6 && o[GV.pump] <= 2 && o[GV.squash] >= -.5 && o[GV.squash] <= .6 && o[GV.dim] <= .9 && o[GV.flash] <= 2.5 && o[GV.wipe] <= 1 && o[GV.split] >= 0)
    }
    s.g.reset(); assert.ok(s.g.out.every(v => v === 0)); assert.ok(s.g.slots.every(x => !x.on && x.w === 0))
  }
})

test('wiring: the page loads core/groove.js, the shaders take the pose, and its layout matches', () => {
  const html = readFileSync(new URL('../www/index.html', import.meta.url), 'utf8'), cloud = readFileSync(new URL('../www/render/cloud.js', import.meta.url), 'utf8'), app = readFileSync(new URL('../www/app.js', import.meta.url), 'utf8')
  const at = n => html.indexOf('src="' + n + '"'); assert.ok(at('core/groove.js') > at('core/effects.js') && at('core/groove.js') < at('render/cloud.js') && at('core/groove.js') < at('app.js'))
  assert.ok(cloud.includes('uniform vec4 uGA,uGB,uGC,uGD;uniform float uGS[6],uGLook,uGAsp;')); assert.ok(cloud.includes('uniform vec4 uGAcc;'))
  // uGA…uGD are out[0..15] in this order; the slices follow.
  assert.deepEqual([GV.y, GV.squash, GV.sway, GV.lean, GV.twist, GV.pump, GV.split, GV.burst, GV.waveAmp, GV.wavePhase, GV.bandPos, GV.bandStr, GV.shimmy, GV.roll, GV.sliceOn, GV.on], [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15])
  assert.equal(GV.slices, 16); assert.ok(GV.colB + 3 <= C.GROOVE_FLOATS); assert.equal(new C.Groove().out.length, C.GROOVE_FLOATS)
  assert.ok(app.includes('if (e.bank === 8) groove.hit(')); assert.ok(app.includes('groove: pose'))
  assert.ok(readFileSync(new URL('../www/app.css', import.meta.url), 'utf8').includes('.bank-chip[data-bank="8"]'))
})
