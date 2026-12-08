import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, require('../www/core/effects.js'), require('../www/core/keymap.js'), require('../www/core/midi.js'), require('../www/core/kit.js'), require('../www/core/favourites.js'), require('../www/core/presets.js'), require('../www/core/live.js'))

// 2026-11-03 favourites while playing: the favourite key stars the last effect played,
// and Eco sees favourites, the last effect played and the log in the live catalogue.

test('played sources: keys, pads, MIDI, legend and camera count; metronome, sync, tests, search and Eco do not', () => {
  for (const s of ['key:KeyA', 'midi:x:0:36', 'pad:1', 'legend:KeyA', 'hand:0', 'body:1', 'ball:0']) assert.ok(C.isPlayedSource(s), s)
  for (const s of ['beat', 'sync', 'test', 'search', 'eco', 'live', '', null, undefined]) assert.ok(!C.isPlayedSource(s), String(s))
})

test('favourite key: Alt+S, Ctrl+S (APK), Numpad *; plain S stays an effect key; no clash with banks or gate', () => {
  assert.ok(C.favouriteForKey({ code: 'KeyS', altKey: true }))
  assert.ok(C.favouriteForKey({ code: 'KeyS', ctrlKey: true }))
  assert.ok(C.favouriteForKey({ code: 'KeyS', altKey: true, shiftKey: true }))
  assert.ok(C.favouriteForKey({ code: 'NumpadMultiply' }))
  assert.ok(!C.favouriteForKey({ code: 'KeyS' }))
  assert.ok(!C.favouriteForKey({ code: 'KeyS', metaKey: true, altKey: true }))
  assert.ok(!C.favouriteForKey({ code: 'NumpadMultiply', altKey: true }))
  for (const code of ['KeyG', 'KeyQ', 'Digit1', 'Digit6', 'Numpad2']) assert.ok(!C.favouriteForKey({ code, altKey: true }), code)
  assert.equal(C.bankForKey({ code: 'KeyS', altKey: true }), null)
  assert.equal(C.bankForKey({ code: 'NumpadMultiply' }), null)
  assert.ok(!C.reserved.includes('NumpadMultiply') && !C.isEffectCode('NumpadMultiply'))
})

test('Mikro: Star (CC 21) is the favourite button, free of every other mapping', () => {
  assert.equal(C.effectControlCc.star, 21)
  const used = Object.entries(C.effectControlCc).filter(([k]) => k !== 'star').map(([, v]) => v)
  assert.ok(!used.includes(21))
  assert.ok(!C.paramButtons.some(b => b.cc === 21))
  assert.equal(C.presetAction(21, 127, true), null)
})

test('log entry carries the effect, its bank, the settings at that moment and the lab around it', () => {
  const s = C.defaults(); s.metronome.bpm = 120
  s.effects['spike-radial'].tune.speed = 3
  const e = C.favouriteLogEntry(s, 'spike-radial', true, 'key', '2026-11-03T21:30:00.000Z')
  assert.equal(e.id, 'spike-radial'); assert.equal(e.bank, 2); assert.equal(e.on, true); assert.equal(e.by, 'key')
  assert.equal(e.params.speed, 3); assert.ok('size' in e.params && 'sync' in e.params); assert.ok(!('favourite' in e.params) && !('enabled' in e.params))
  assert.equal(e.lab.bpm, 120); assert.equal(e.lab.shape, 'Sphere'); assert.equal(e.lab.gate, false)
  const kept = C.appendFavouriteLog(s, e)
  assert.equal(kept.name, 'Radial spikes'); assert.equal(s.favouritesLog.length, 1)
})

test('favourites, last played and the log survive a save, and junk is dropped', () => {
  const s = C.defaults()
  s.effects.pulse.favourite = true
  s.lastPlayed = { id: 'pulse', at: '2026-11-03T21:30:00.000Z', source: 'key' }
  C.appendFavouriteLog(s, C.favouriteLogEntry(s, 'pulse', true, 'key'))
  const back = C.parsePreset(C.serialize(s))
  assert.equal(back.effects.pulse.favourite, true)
  assert.deepEqual(back.lastPlayed, s.lastPlayed)
  assert.equal(back.favouritesLog.length, 1); assert.equal(back.favouritesLog[0].id, 'pulse'); assert.equal(back.favouritesLog[0].params.speed, s.favouritesLog[0].params.speed)
  const junk = C.normalize({ lastPlayed: { id: 'nope' }, favouritesLog: [{ id: 'nope' }, 5, { id: 'pulse', params: { speed: 2, 'bad key': 1, evil: {} } }] })
  assert.equal(junk.lastPlayed, null)
  assert.equal(junk.favouritesLog.length, 1); assert.deepEqual(junk.favouritesLog[0].params, { speed: 2 })
  const old = C.normalize({ schema: 4, effects: { pulse: { favourite: true } } }) // a v0.8.0 save
  assert.equal(old.lastPlayed, null); assert.deepEqual(old.favouritesLog, []); assert.equal(old.effects.pulse.favourite, true)
})

test('the log keeps the newest 200 entries', () => {
  const s = C.defaults()
  for (let i = 0; i < 230; i++) C.appendFavouriteLog(s, C.favouriteLogEntry(s, i % 2 ? 'pulse' : 'scatter', i % 3 !== 0, 'key', 'T' + i))
  assert.equal(s.favouritesLog.length, C.FAV_LOG_MAX); assert.equal(s.favouritesLog.at(-1).at, 'T229'); assert.equal(s.favouritesLog[0].at, 'T30')
})

test('catalogue: favourite per effect, the favourites list, lastPlayed and the log for Eco', () => {
  const s = C.defaults()
  s.effects['spike-radial'].favourite = true
  s.lastPlayed = { id: 'spike-radial', at: '2026-11-03T21:30:00.000Z', source: 'key' }
  C.appendFavouriteLog(s, C.favouriteLogEntry(s, 'spike-radial', true, 'key'))
  const cat = C.buildCatalogue(s, '0.9.0')
  const radial = cat.effects.find(e => e.id === 'spike-radial')
  assert.equal(radial.favourite, true); assert.equal(cat.effects.find(e => e.id === 'pulse').favourite, false)
  assert.equal(radial.params.find(p => p.key === 'favourite').value, true)
  assert.deepEqual(cat.favourites, ['spike-radial'])
  assert.deepEqual(cat.lastPlayed, { id: 'spike-radial', name: radial.name, bank: 2, favourite: true, at: '2026-11-03T21:30:00.000Z', source: 'key' })
  assert.equal(cat.favouritesLog.length, 1)
  assert.equal(C.buildCatalogue(C.defaults()).lastPlayed, null)
})

test('live link: {"effect":"<id>","params":{"favourite":true}} plans the favourite path (aliases too)', () => {
  const s = C.defaults()
  const p = C.planSet(s, 'spike-radial', { favourite: true })
  assert.deepEqual(p.errors, []); assert.deepEqual(p.ops, [{ path: 'effects.spike-radial.favourite', value: true }])
  assert.deepEqual(C.planSet(s, 'Pulse', { star: 'on' }).ops, [{ path: 'effects.pulse.favourite', value: true }])
  assert.deepEqual(C.planSet(s, 'pulse', { favorite: false }).ops, [{ path: 'effects.pulse.favourite', value: false }])
})

test('toast text names the effect and its bank', () => {
  assert.equal(C.favouriteToast('spike-radial', true), '★ ' + C.effects.find(e => e.id === 'spike-radial').name + ' (bank 2)')
  assert.equal(C.favouriteToast('pulse', false), '☆ Pulse removed')
})
