import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, require('../www/core/effects.js'), require('../www/core/keymap.js'), require('../www/core/kit.js'), require('../www/core/presets.js'), require('../www/core/live.js'), require('../www/core/engine.js'))

// 2026-11-03 Bank 6 · Glitch.
const IDS = ['glitch-slice', 'glitch-stutter', 'glitch-crush', 'glitch-rgb', 'glitch-tear', 'glitch-freeze', 'glitch-strobe', 'glitch-mosh', 'glitch-blocks', 'glitch-invert', 'glitch-shake', 'glitch-roll', 'glitch-noise', 'glitch-echo', 'glitch-mirror', 'glitch-bits']

test('Bank 6 · Glitch: 16 effects, glitch-* ids, contiguous after Mirror (the GPU reads uGl in this order), sized, instant attack', () => {
  const b = C.banks.find(b => b.id === 6)
  assert.equal(b.name, 'Glitch'); assert.deepEqual(b.effects, IDS)
  assert.equal(C.GLITCH_BASE, C.MIRROR_BASE + 16)
  IDS.forEach((id, i) => {
    const e = C.effects.find(e => e.id === id)
    assert.equal(e.index, C.GLITCH_BASE + i); assert.equal(e.bank, 6); assert.ok(e.attack <= .002); assert.ok(C.sizedEffects.includes(id))
  })
  assert.equal(C.effects.length, 138) // + Bank 7 · Droplet (2026-11-04)
})

test('Alt+6 / Ctrl+6 / numpad 6 pick Bank 6; the Mikro cycle reaches it and wraps to 1', () => {
  assert.equal(C.bankForKey({ code: 'Digit6', altKey: true }), 6); assert.equal(C.bankForKey({ code: 'Digit6', ctrlKey: true }), 6); assert.equal(C.bankForKey({ code: 'Numpad6', altKey: true }), 6)
  assert.equal(C.bankForKey({ code: 'Digit9', altKey: true }), null) // Bank 8 · Groove since 2026-11-09
  assert.equal(C.nextBank(5, 1), 6); assert.equal(C.nextBank(6, 1), 7); assert.equal(C.nextBank(7, 1), 8); assert.equal(C.nextBank(1, -1), 8) // Bank 7 since 2026-11-04
})

test('Bank 6 key map: A S D F … = the 16 glitches, the rest at half intensity; saved with remaps', () => {
  const k = C.defaultKeymap(6)
  assert.equal(k.KeyA.id, 'glitch-slice'); assert.equal(k.KeyU.id, 'glitch-bits'); assert.equal(k.KeyI.id, 'glitch-slice'); assert.equal(k.KeyI.intensity, .5)
  const s = C.defaults(); s.bank = 6; C.remap(C.keymapFor(s, 6), 'KeyA', 'KeyM')
  const back = C.parsePreset(C.serialize(s)); assert.equal(back.bank, 6); assert.equal(back.bankKeymaps[6].KeyM.id, 'glitch-slice')
})

test('live link: global bank 6 works, glitch effects are in the catalogue and settable by name or id', () => {
  const s = C.defaults(), cat = C.buildCatalogue(s, 't')
  assert.equal(cat.effects.filter(e => e.bank === 6).length, 16)
  assert.equal(cat.global.find(g => g.key === 'bank').max, 8) // Bank 7 since 2026-11-04
  assert.equal(C.planSet(s, 'global', { bank: 6 }).ops[0].value, 6)
  assert.equal(C.planSet(s, 'RGB split', { sync: 1 }).effect, 'glitch-rgb')
  assert.equal(C.planSet(s, 'glitch-freeze', { size: 2 }).effect, 'glitch-freeze')
})

test('every glitch fires in Trigger mode too and decays to zero', () => {
  const e = new C.Engine()
  e.step(0); for (const id of IDS) e.trigger(id, 1, 0, 'test', false)
  e.step(.02); for (const id of IDS) assert.ok(e.amounts[id] > .5, id)
  for (let t = .02; t < 4; t += 1 / 60) e.step(t)
  for (const id of IDS) assert.ok(e.amounts[id] < .01, id)
})
