import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = Object.assign({}, ...['effects', 'keymap', 'engine', 'midi', 'kit', 'strip', 'presets', 'live'].map(n => require('../www/core/' + n + '.js')))

// 2026-11-02: raised speed limits and Bank 2 · Spikes.
test('speed limits: pad speed 12×, motions 8×, decay × down to 0.05, morph time down to 0.1', () => {
  assert.equal(C.effectParams.speed.max, 12); assert.equal(C.effectParams.speed.min, .25)
  assert.equal(C.params['motions.swirl.speed'][1], 8); assert.equal(C.params.decayScale[0], .05); assert.equal(C.params.morphTime[0], .1)
  assert.equal(C.params['effects.pulse.tune.speed'][1], 12)
  // Saved values at the new extremes survive a save → load; old saves still load.
  const s = C.defaults(); s.decayScale = .05; s.morphTime = .1; s.motions.wave.speed = 8; s.effects.pulse.tune.speed = 12; s.kit.pads[0].speed = 12
  const back = C.parsePreset(C.serialize(s))
  assert.equal(back.decayScale, .05); assert.equal(back.morphTime, .1); assert.equal(back.motions.wave.speed, 8); assert.equal(back.effects.pulse.tune.speed, 12); assert.equal(back.kit.pads[0].speed, 12)
  assert.equal(C.parsePreset(JSON.stringify({ schema: 4, decayScale: .01, morphTime: 0 })).decayScale, .05)
})

test('envelopes stay visible at 12× speed and decay × 0.05 (never shorter than ~2½ frames, no NaN)', () => {
  const e = new C.Engine(); e.decayScale = .05
  e.trigger('pulse', 1, 0, 'k', false, { speed: 12 })
  const at1 = e.step(1 / 60).pulse
  assert.ok(at1 > .5, 'first frame after the hit still shows it: ' + at1)
  let t = 1 / 60; for (let i = 0; i < 60; i++) { t += 1 / 60; e.step(t) }
  assert.ok(e.amounts.pulse < .001)
  // A huge live mod on top cannot break it either.
  e.setMod('pulse', 'speed', 10); e.trigger('pulse', 1, t, 'k', false, { speed: 12 }); const v = e.step(t + 1 / 60).pulse
  assert.ok(Number.isFinite(v) && v > .4)
  assert.ok(e.values.every(Number.isFinite))
  // speed above the cap is clamped to 12
  e.trigger('flash', 1, t, 'k', false, { speed: 99 }); assert.equal(e.byId.flash.speed, 12)
})

test('two banks: bank 2 = 16 spike effects with their own ids, sized, after bank 1 in the index', () => {
  assert.deepEqual(C.banks.slice(0, 2).map(b => [b.id, b.name, b.effects.length]), [[1, 'Classic', 26], [2, 'Spikes', 16]])
  const spikes = C.effects.filter(e => e.bank === 2)
  assert.equal(C.SPIKE_BASE, 26); assert.equal(C.SPIKE_COUNT, 16)
  spikes.forEach((e, i) => { assert.ok(e.id.startsWith('spike-')); assert.equal(e.index, 26 + i); assert.ok(C.effectParamList(e.id).includes('size')) })
  assert.equal(new Set(C.effectIds).size, C.effects.length)
  assert.equal(new C.Engine().values.length, 138) // 26 + 6 × 16 since Bank 7 (2026-11-04)
})

test('bank 2 key map: the same rows, A S D F … = the 16 spikes, the rest at half intensity', () => {
  const k1 = C.defaultKeymap(), k2 = C.defaultKeymap(2)
  assert.equal(k1.KeyA.id, 'pulse'); assert.equal(k1.KeyQ.id, 'ripple') // bank 1 unchanged
  assert.equal(k2.KeyA.id, 'spike-radial'); assert.equal(k2.KeyS.id, 'spike-urchin'); assert.equal(k2.KeyK.id, 'spike-wave'); assert.equal(k2.KeyL.id, 'spike-anemone'); assert.equal(k2.KeyQ.id, 'spike-rings'); assert.equal(k2.KeyU.id, 'spike-crown')
  assert.equal(k2.KeyA.intensity, 1); assert.equal(k2.KeyI.id, 'spike-radial'); assert.equal(k2.KeyI.intensity, .5)
  assert.equal(Object.keys(k2).length, 36)
  const s = C.defaults()
  assert.equal(s.bank, 1); assert.equal(C.activeKeymap(s), s.keymap)
  s.bank = 2; assert.equal(C.activeKeymap(s).KeyA.id, 'spike-radial')
})

test('bank keys: Alt+1 / Alt+2 / Alt+Shift+2 / Ctrl+2, not plain digits or unknown banks', () => {
  assert.equal(C.bankForKey({ code: 'Digit2', altKey: true }), 2)
  assert.equal(C.bankForKey({ code: 'Digit1', altKey: true, shiftKey: true }), 1)
  assert.equal(C.bankForKey({ code: 'Digit2', ctrlKey: true }), 2)
  assert.equal(C.bankForKey({ code: 'Numpad2', altKey: true }), 2)
  assert.equal(C.bankForKey({ code: 'Digit2' }), null)
  assert.equal(C.bankForKey({ code: 'Digit9', altKey: true }), null) // banks 1–8 exist since 2026-11-09
  assert.equal(C.bankForKey({ code: 'Digit2', metaKey: true, altKey: true }), null)
  assert.equal(C.nextBank(1, 1), 2); assert.equal(C.nextBank(8, 1), 1); assert.equal(C.nextBank(1, -1), 8)
})

test('the active bank and bank 2 remaps are saved; old saves open on bank 1', () => {
  const s = C.defaults(); s.bank = 2; C.remap(C.keymapFor(s, 2), 'KeyA', 'KeyZ')
  const back = C.parsePreset(C.serialize(s))
  assert.equal(back.bank, 2); assert.equal(back.bankKeymaps[2].KeyZ.id, 'spike-radial'); assert.equal(back.keymap.KeyA.id, 'pulse')
  const old = C.parsePreset(JSON.stringify({ schema: 4, keymap: { KeyA: { id: 'rain' } } }))
  assert.equal(old.bank, 1); assert.equal(old.keymap.KeyA.id, 'rain'); assert.equal(old.bankKeymaps[2].KeyA.id, 'spike-radial')
  assert.equal(C.parsePreset(JSON.stringify({ bank: 9 })).bank, 1)
})

test('live link: spikes settable by name or id, bank settable as a global', () => {
  const s = C.defaults(), cat = C.buildCatalogue(s, 'x')
  const urchin = cat.effects.find(e => e.id === 'spike-urchin')
  assert.equal(urchin.bank, 2); assert.ok(urchin.params.some(p => p.key === 'size'))
  const p = C.planSet(s, 'Urchin', { speed: 8, size: 2, sync: 1 })
  assert.deepEqual(p.errors, []); assert.equal(p.effect, 'spike-urchin')
  assert.ok(p.ops.some(o => o.path === 'effects.spike-urchin.tune.speed' && o.value === 8))
  const b = C.planSet(s, 'global', { bank: 2 }); assert.deepEqual(b.ops, [{ path: 'bank', value: 2 }])
  assert.equal(C.planSet(s, 'global', { bank: 9 }).ops[0].value, 8) // clamped to the banks that exist
  assert.equal(C.planSet(s, 'Pulse', { speed: 20 }).applied.speed, 12)
})

// 2026-11-02 (J-1102-21): Bank 3 · Flow, Bank 4 · Swarm, Bank 5 · Mirror.
const NEW_BANKS = [[3, 'Flow', 'flow-', 'FLOW_BASE'], [4, 'Swarm', 'swarm-', 'SWARM_BASE'], [5, 'Mirror', 'mirror-', 'MIRROR_BASE']]
test('banks 3–5: 16 effects each, own id prefix, contiguous indices the GPU reads in order, sized', () => {
  assert.deepEqual(C.banks.map(b => [b.id, b.name]), [[1, 'Classic'], [2, 'Spikes'], [3, 'Flow'], [4, 'Swarm'], [5, 'Mirror'], [6, 'Glitch'], [7, 'Droplet'], [8, 'Groove']]) // Bank 8 2026-11-09
  for (const [id, name, prefix, base] of NEW_BANKS) {
    const list = C.effects.filter(e => e.bank === id)
    assert.equal(list.length, 16, name)
    assert.equal(C[base], C.bankBase[id]); assert.equal(C[base], 42 + (id - 3) * 16)
    list.forEach((e, i) => { assert.ok(e.id.startsWith(prefix), e.id); assert.equal(e.index, C[base] + i); assert.ok(C.effectParamList(e.id).includes('size')); assert.ok(e.decay > 0 && e.attack > 0) })
    assert.deepEqual(C.banks.find(b => b.id === id).effects, list.map(e => e.id))
  }
  assert.equal(new Set(C.effectIds).size, 138); assert.equal(new Set(C.effects.map(e => e.name)).size, 138)
  // Flow is the soft bank: slower attack than the drum banks.
  assert.ok(C.effects.find(e => e.id === 'flow-melt').attack > C.effects.find(e => e.id === 'pulse').attack)
})

test('banks 3–5 key maps: A S D F … = the 16 effects in order, the rest at half intensity', () => {
  for (const [id, , prefix] of NEW_BANKS) {
    const k = C.defaultKeymap(id), list = C.banks.find(b => b.id === id).effects
    assert.equal(Object.keys(k).length, 36)
    assert.equal(k.KeyA.id, list[0]); assert.equal(k.KeyS.id, list[1]); assert.equal(k.KeyQ.id, list[9]); assert.equal(k.KeyU.id, list[15])
    assert.equal(k.KeyI.id, list[0]); assert.equal(k.KeyI.intensity, .5)
    assert.ok(Object.values(k).every(b => b.id.startsWith(prefix)))
  }
  assert.equal(C.defaultKeymap(3).KeyA.id, 'flow-melt'); assert.equal(C.defaultKeymap(4).KeyA.id, 'swarm-murmur'); assert.equal(C.defaultKeymap(5).KeyA.id, 'mirror-k3')
})

test('Alt+3 / Alt+4 / Alt+5 and Ctrl+3/4/5 pick banks 3–5; Shift + Solo / Mute cycle through all five', () => {
  for (const n of [3, 4, 5]) {
    assert.equal(C.bankForKey({ code: 'Digit' + n, altKey: true }), n)
    assert.equal(C.bankForKey({ code: 'Digit' + n, ctrlKey: true }), n)
    assert.equal(C.bankForKey({ code: 'Numpad' + n, altKey: true, shiftKey: true }), n)
  }
  let b = 1; const seen = []; for (let i = 0; i < 8; i++) { b = C.nextBank(b, 1); seen.push(b) }
  assert.deepEqual(seen, [2, 3, 4, 5, 6, 7, 8, 1]) // Bank 7 · Droplet since 2026-11-04
  assert.equal(C.bankName(4), 'Swarm')
})

test('banks 3–5 are saved with their remaps; older saves (two banks) still load', () => {
  const s = C.defaults(); s.bank = 5; C.remap(C.keymapFor(s, 5), 'KeyA', 'KeyM'); C.remap(C.keymapFor(s, 3), 'KeyS', 'Digit9')
  const back = C.parsePreset(C.serialize(s))
  assert.equal(back.bank, 5); assert.equal(back.bankKeymaps[5].KeyM.id, 'mirror-k3'); assert.equal(back.bankKeymaps[3].Digit9.id, 'flow-drip')
  assert.equal(back.bankKeymaps[4].KeyA.id, 'swarm-murmur')
  // A J-1102-20 save: bank 2 and only a bank-2 key map.
  const old = C.parsePreset(JSON.stringify({ schema: 4, bank: 2, bankKeymaps: { 2: { KeyZ: { id: 'spike-urchin' } } } }))
  assert.equal(old.bank, 2); assert.equal(old.bankKeymaps[2].KeyZ.id, 'spike-urchin'); assert.equal(old.bankKeymaps[3].KeyA.id, 'flow-melt'); assert.equal(old.bankKeymaps[5].KeyU.id, 'mirror-prism')
  // An unknown effect id in a bank map is dropped, not loaded.
  assert.equal(C.parsePreset(JSON.stringify({ bankKeymaps: { 4: { KeyA: { id: 'swarm-nope' } } } })).bankKeymaps[4].KeyA.id, 'swarm-murmur')
})

test('live link: bank 3–5 effects are settable by name or id, catalogue carries their bank', () => {
  const s = C.defaults(), cat = C.buildCatalogue(s, 'x')
  for (const [id, prefix] of [[3, 'flow-'], [4, 'swarm-'], [5, 'mirror-']]) assert.equal(cat.effects.filter(e => e.bank === id && e.id.startsWith(prefix)).length, 16)
  const k = C.planSet(s, 'Kaleido 6', { sync: 1, size: 2 }); assert.deepEqual(k.errors, []); assert.equal(k.effect, 'mirror-k6')
  const m = C.planSet(s, 'swarm-murmur', { speed: 3 }); assert.deepEqual(m.errors, []); assert.ok(m.ops.some(o => o.path === 'effects.swarm-murmur.tune.speed' && o.value === 3))
  assert.deepEqual(C.planSet(s, 'global', { bank: 4 }).ops, [{ path: 'bank', value: 4 }])
})
