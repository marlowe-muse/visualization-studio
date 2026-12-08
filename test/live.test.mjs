import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { defaults, parsePreset, serialize, getPath } = require('../www/core/presets.js')
const { buildCatalogue, planSet, describeLive, SyncClock, reloadPlan } = require('../www/core/live.js')

test('catalogue lists every effect with ranges and current values, plus the lab settings', () => {
  const s = defaults(); s.kit.pads[0].speed = 2
  const cat = buildCatalogue(s, '0.7.0')
  assert.equal(cat.effects.length, 138); assert.equal(cat.effects.filter(e => e.bank === 2).length, 16); assert.deepEqual(cat.banks.map(b => b.name), ['Classic', 'Spikes', 'Flow', 'Swarm', 'Mirror', 'Glitch', 'Droplet', 'Groove']) // banks 3–5 added 2026-11-02, Bank 6 2026-11-03
  const pulse = cat.effects.find(e => e.id === 'pulse')
  assert.deepEqual(pulse.pads, [1])
  const keys = pulse.params.map(p => p.key)
  assert.deepEqual(keys, ['speed', 'intensity', 'colour', 'hold', 'level', 'amount', 'sync', 'syncIntensity', 'enabled', 'favourite']) // favourite added 2026-11-03
  assert.equal(pulse.params[0].value, 2); assert.equal(pulse.params[0].min, .25); assert.equal(pulse.params[0].max, 12)
  const sync = pulse.params.find(p => p.key === 'sync'); assert.equal(sync.value, 0); assert.equal(sync.max, 16)
  // An effect on no pad: no drum level; a sized one has size.
  const stretch = cat.effects.find(e => e.id === 'stretch'); assert.deepEqual(stretch.pads, []); assert.ok(!stretch.params.some(p => p.key === 'level'))
  assert.ok(cat.effects.find(e => e.id === 'vortex').params.some(p => p.key === 'size'))
  const bpm = cat.global.find(p => p.key === 'metronome.bpm'); assert.equal(bpm.value, 120); assert.ok(bpm.aliases.includes('bpm'))
  assert.ok(!cat.global.some(p => p.key.startsWith('effects.') || p.key.startsWith('kit.pads.')))
  assert.deepEqual(cat.global.find(p => p.key === 'shape').options.slice(0, 2), ['Sphere', 'Torus'])
  JSON.stringify(cat) // serialisable
})

test('"Pulse out and in at 120 BPM" = one global set + one effect set', () => {
  const s = defaults(); s.metronome.bpm = 100
  const g = planSet(s, 'global', { bpm: 120 })
  assert.deepEqual(g.ops, [{ path: 'metronome.bpm', value: 120 }]); assert.equal(g.effect, 'global')
  const p = planSet(s, 'Pulse', { sync: 1, speed: 2 })
  assert.deepEqual(p.ops, [{ path: 'effects.pulse.sync', value: 1 }, { path: 'kit.pads.0.speed', value: 2 }, { path: 'effects.pulse.tune.speed', value: 2 }])
  assert.equal(describeLive(p.name, p.applied), 'Pulse · sync every beat · speed 2×')
  assert.equal(describeLive(g.name, g.applied), 'Lab · tempo 120 BPM')
})

test('planSet writes to every pad on the effect, else to its tune; clamps and refuses unknowns', () => {
  const s = defaults(); s.kit.pads[5].effect = 'pulse'
  const p = planSet(s, 'pulse', { gain: 1.5, colour: 9, wat: 1 })
  assert.deepEqual(p.ops.map(o => o.path), ['kit.pads.0.amount', 'kit.pads.5.amount', 'effects.pulse.tune.amount', 'kit.pads.0.colour', 'kit.pads.5.colour', 'effects.pulse.tune.colour'])
  assert.equal(p.applied.colour, 1); assert.deepEqual(p.errors, ['unknown parameter wat'])
  const t = planSet(s, 'Stretch', { speed: 3, level: 1 })
  assert.deepEqual(t.ops, [{ path: 'effects.stretch.tune.speed', value: 3 }]); assert.deepEqual(t.errors, ['unknown parameter level'])
  assert.deepEqual(planSet(s, 'nope', { speed: 1 }).errors, ['unknown effect nope'])
  assert.deepEqual(planSet(s, 'global', { shape: 'torus', palette: 'Ice', metronome: 'on' }).ops, [{ path: 'shape', value: 1 }, { path: 'look.palette', value: 'Ice' }, { path: 'metronome.on', value: true }])
  assert.deepEqual(planSet(s, 'shock', { enabled: false }).ops, [{ path: 'effects.shock.enabled', value: false }])
})

test('sync, syncIntensity and tune persist through the saved state and are validated', () => {
  const s = defaults(); s.effects.pulse.sync = 1; s.effects.pulse.syncIntensity = .6; s.effects.stretch.tune.speed = 3
  const back = parsePreset(serialize(s))
  assert.equal(back.effects.pulse.sync, 1); assert.equal(back.effects.pulse.syncIntensity, .6); assert.equal(back.effects.stretch.tune.speed, 3)
  const bad = parsePreset(JSON.stringify({ effects: { pulse: { sync: 99, tune: { speed: 50 } } } }))
  assert.equal(bad.effects.pulse.sync, 16); assert.equal(bad.effects.pulse.tune.speed, 12) // max raised 4 → 12 on 2026-11-02
  const old = parsePreset(JSON.stringify({ effects: { pulse: { amount: .5 } } }))
  assert.equal(old.effects.pulse.sync, 0); assert.equal(old.effects.pulse.syncIntensity, .8); assert.equal(getPath(old, 'effects.pulse.tune.sustain'), .65)
})

test('SyncClock fires once per cycle, locked to the BPM and to the metronome downbeat', () => {
  const c = new SyncClock(), fires = []
  // free-running at 120 BPM, 1 beat per cycle: one fire per 0.5 s.
  for (let i = 0; i <= 120; i++) { const t = 10 + i / 60; c.step(t, 120, false, 0); if (c.due('pulse', 1)) fires.push(+t.toFixed(3)) }
  assert.equal(fires.length, 5) // t=10 (enable), 10.5, 11, 11.5, 12
  assert.ok(Math.abs(fires[1] - 10.5) < .02 && Math.abs(fires[4] - 12) < .02)
  // 2 beats per cycle at 120 BPM over 2 s = 1 per second.
  const c2 = new SyncClock(); let n = 0
  for (let i = 0; i <= 120; i++) { c2.step(i / 60, 120, true, 0); if (c2.due('x', 2)) n++ }
  assert.equal(n, 3) // 0, 1, 2 s
  assert.equal(c2.due('x', 0), false); assert.equal(c2.due('x', 2), true) // re-enabled fires at once
  // a stalled frame does not fire a burst
  const c3 = new SyncClock(); c3.step(0, 120, false, 0); c3.due('p', 1); c3.step(30, 120, false, 0); assert.equal(c3.due('p', 1), false)
})

test('reloadPlan: css swaps in place, scripts soft-reload, tests/tools ignored', () => {
  assert.deepEqual(reloadPlan(['app.css']), { kind: 'css', css: ['app.css'] })
  assert.equal(reloadPlan(['core/engine.js', 'app.css']).kind, 'reload')
  assert.equal(reloadPlan(['sounds/kit/x.wav']).kind, 'none')
  assert.equal(reloadPlan([]).kind, 'reload')
  // 2026-11-05: the Gallery lives under www/gallery/ and must never reload the lab
  assert.equal(reloadPlan(['gallery/xy-scope/index.html', 'gallery/entries.js', 'gallery/shared/viz-kit.css']).kind, 'none')
  assert.equal(reloadPlan(['www/gallery/milkdrop/index.html']).kind, 'none')
  assert.equal(reloadPlan(['gallery/entries.js', 'core/engine.js']).kind, 'reload')
})
