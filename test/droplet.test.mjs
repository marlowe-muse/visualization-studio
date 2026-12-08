import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const require = createRequire(import.meta.url)
const C = Object.assign({}, require('../www/core/effects.js'), require('../www/core/keymap.js'), require('../www/core/kit.js'), require('../www/core/presets.js'), require('../www/core/live.js'), require('../www/core/engine.js'), require('../www/core/droplet.js'))

// 2026-11-04 Bank 7 · Droplet + the Water droplet shape + 🎤 Listen (a contributor’s idea).
const seeded = (s = 1) => () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646 }
const dir = (x, y, z) => { const n = Math.hypot(x, y, z); return [x / n, y / n, z / n] }

test('Bank 7 · Droplet: 16 drop-* effects in DROP_SLOTS order after Glitch, sized; Water droplet shape + Water palette exist', () => {
  const b = C.banks.find(b => b.id === 7)
  assert.equal(b.name, 'Droplet'); assert.deepEqual(b.effects, C.DROP_SLOTS)
  assert.equal(C.DROPLET_BASE, C.GLITCH_BASE + 16)
  C.DROP_SLOTS.forEach((id, i) => { const e = C.effects[C.DROPLET_BASE + i]; assert.equal(e.id, id); assert.equal(e.bank, 7); assert.ok(C.sizedEffects.includes(id)) })
  assert.equal(C.shapes[C.DROPLET_SHAPE], 'Water droplet'); assert.ok(C.palettes.includes('Water'))
  assert.equal(C.bankForKey({ code: 'Digit7', altKey: true }), 7); assert.equal(C.bankForKey({ code: 'Numpad7', ctrlKey: true }), 7)
  assert.equal(C.nextBank(6, 1), 7); assert.equal(C.nextBank(7, 1), 8)
  const k = C.defaultKeymap(7); assert.equal(k.KeyA.id, 'drop-hit'); assert.equal(k.KeyA.intensity, 1)
})

test('real spherical harmonics are orthonormal-consistent: the addition theorem gives an axisymmetric P_l bump', () => {
  const r = seeded(7)
  for (let l of [0, 2, 3, 4]) for (let trial = 0; trial < 20; trial++) {
    const n = dir(r() - .5, r() - .5, r() - .5), d = dir(r() - .5, r() - .5, r() - .5), a = new Float64Array(25)
    C.dropAddAxis(a, l, n, .2)
    const c = d[0] * n[0] + d[1] * n[1] + d[2] * n[2]
    assert.ok(Math.abs(C.dropDisplacement(a, d) - .2 * C.legendre(l, c)) < 1e-6, 'l=' + l)
  }
})

test('the GLSL basis in render/cloud.js uses the same constants as shBasis', () => {
  const src = readFileSync(new URL('../www/render/cloud.js', import.meta.url), 'utf8'), js = readFileSync(new URL('../www/core/droplet.js', import.meta.url), 'utf8')
  const glsl = src.slice(src.indexOf('float dropModes'), src.indexOf('// Ripples:'))
  for (const k of ['.282094792', '1.092548431', '.315391565', '.546274215', '.590043590', '2.890611442', '.457045799', '.373176333', '1.445305721', '2.503342942', '1.770130769', '.946174696', '.669046544', '.105785547', '.473087348', '.625835735']) { assert.ok(glsl.includes(k), k); assert.ok(js.includes(k), k) }
})

test('mode frequencies follow Rayleigh (√(l(l−1)(l+2))) and damping Lamb ((l−1)(2l+1)): higher modes ring faster and die sooner', () => {
  const w2 = C.dropModeOmega(2), w3 = C.dropModeOmega(3), w4 = C.dropModeOmega(4)
  assert.ok(Math.abs(w3 / w2 - Math.sqrt(30 / 8)) < 1e-9); assert.ok(Math.abs(w4 / w2 - 3) < 1e-9)
  assert.ok(C.dropModeGamma(2) < C.dropModeGamma(3) && C.dropModeGamma(3) < C.dropModeGamma(4))
})

test('a big hit wobbles oblate ↔ prolate at ~2 Hz and rings down within about two seconds', () => {
  const d = new C.Droplet(seeded(3)), up = [0, 1, 0]
  d.kick(2, up, .2)
  let crossings = 0, prev = d.surface(up), peak = 0, at1 = 0, at25 = 0
  for (let i = 1; i <= 300; i++) {
    d.step(1 / 100); const s = d.surface(up)
    if ((s > 0) !== (prev > 0)) crossings++
    prev = s; if (i <= 100) peak = Math.max(peak, Math.abs(s)); if (i > 100 && i <= 110) at1 = Math.max(at1, Math.abs(s)); if (i > 250) at25 = Math.max(at25, Math.abs(s))
  }
  assert.ok(peak > .12 && peak < .3, 'peak ' + peak)
  assert.ok(crossings >= 10 && crossings <= 15, 'zero crossings in 3 s: ' + crossings) // 2.1 Hz → ~12.6
  assert.ok(at25 < peak * .05, 'rings down: ' + at25)
  assert.ok(!d.active() || at25 < .01)
})

test('freeze holds the shape: the modes stop oscillating while frozen', () => {
  const d = new C.Droplet(seeded(4)), env = new Float32Array(16); env[12] = 1
  d.pluck(2, [0, 1, 0], .2)
  const s0 = d.surface([0, 1, 0]); for (let i = 0; i < 30; i++) d.step(1 / 60, { env })
  assert.ok(d.surface([0, 1, 0]) > s0 * .7, 'held ' + d.surface([0, 1, 0]))
  assert.ok(d.uniforms()[113] > .9) // uDropX.y = freeze
})

test('squash and stretch hold while their envelope holds (gate mode), and spring back with a jiggle on release', () => {
  const d = new C.Droplet(seeded(5)), env = new Float32Array(16)
  d.hit(4, 1, 1); env[4] = 1
  for (let i = 0; i < 120; i++) d.step(1 / 60, { env })
  const pole = d.squashAxis, held = d.surface(pole)
  assert.ok(held < -.12, 'squashed at the poles ' + held)
  env[4] = 0; let over = 0
  for (let i = 0; i < 40; i++) { d.step(1 / 60, { env }); over = Math.max(over, d.surface(pole)) }
  assert.ok(over > .02, 'overshoots past round: ' + over)
  const s = new C.Droplet(seeded(6)); s.hit(5, 1, 1); env.fill(0); env[5] = 1
  for (let i = 0; i < 120; i++) s.step(1 / 60, { env })
  assert.ok(s.surface(s.stretchAxis) > .15, 'stretched')
})

test('ripples travel away from the impact point, refocus past the far side and expire; at most 8 at once', () => {
  const d = new C.Droplet(seeded(8)), src = [0, 0, 1]
  d.ripple(src, .08, 12, 2.4, .45)
  d.step(.25); const front = d.ripples[0].speed * d.ripples[0].age
  const near = Math.abs(d.surface(dir(Math.sin(front), 0, Math.cos(front)))), far = Math.abs(d.surface([0, 0, -1]))
  assert.ok(near > far, 'the packet is at the front, not the antipode')
  for (let i = 0; i < 400; i++) d.step(1 / 60)
  assert.equal(d.ripples.length, 0)
  for (let i = 0; i < 20; i++) d.ripple(src, .05)
  assert.equal(d.ripples.length, C.DROP_NRIP)
})

test('pinch-off throws a satellite droplet that falls back and merges (with a jiggle where it lands)', () => {
  const d = new C.Droplet(seeded(9))
  d.hit(9, 1, 1)
  assert.equal(d.sats.length, 1)
  let maxDist = 0; for (let i = 0; i < 600 && d.sats.length; i++) { d.step(1 / 120); if (d.sats[0]) maxDist = Math.max(maxDist, d.sats[0].dist) }
  assert.ok(maxDist > 1.25, 'flew out to ' + maxDist); assert.equal(d.sats.length, 0, 'merged back')
  assert.ok(d.ripples.length > 0, 'the merge made a ripple')
  const m = new C.Droplet(seeded(10)); m.hit(15, 1, 1); assert.ok(m.sats[0].dist > 3 && m.sats[0].vel < 0)
  for (let i = 0; i < 400 && m.sats.length; i++) m.step(1 / 120)
  assert.equal(m.sats.length, 0)
})

test('every Bank 7 effect does something visible and stays bounded (no NaN, |a| ≤ 0.6) under hammering', () => {
  const r = seeded(11), d = new C.Droplet(r), env = new Float32Array(16), size = new Float32Array(16).fill(3)
  for (let slot = 0; slot < 16; slot++) {
    const one = new C.Droplet(seeded(slot + 20)), e = new Float32Array(16); e[slot] = 1
    one.hit(slot, 1, 1); for (let i = 0; i < 20; i++) one.step(1 / 60, { env: e })
    assert.ok(one.active(), C.DROP_SLOTS[slot] + ' does something')
  }
  for (let i = 0; i < 2000; i++) {
    if (i % 3 === 0) d.hit(Math.floor(r() * 16), 1.5, 3)
    env.fill(0); env[Math.floor(r() * 16)] = 2
    d.step(1 / 60, { env, size, idle: 1, audio: { bass: 1.5, mid: 1.5, high: 1.5, onset: 1.5 } })
  }
  const u = d.uniforms()
  assert.equal(u.length, C.DROP_UNIFORM_FLOATS)
  assert.ok(u.every(Number.isFinite)); assert.ok(Array.from(d.a).every(v => Math.abs(v) <= .6))
})

test('the idle wobble keeps a resting drop gently alive (small, never zero)', () => {
  const d = new C.Droplet(seeded(12))
  let m = 0; for (let i = 0; i < 600; i++) { d.step(1 / 60, { idle: 1 }); m = Math.max(m, Math.abs(d.surface([0, 1, 0]))) }
  assert.ok(m > .004 && m < .06, 'idle amplitude ' + m)
  const still = new C.Droplet(seeded(12)); for (let i = 0; i < 60; i++) still.step(1 / 60); assert.equal(still.active(), false)
})

test('hits of other banks: kick squashes (l = 2), snare / hat ripple; the drum sound decides, then the effect', () => {
  assert.equal(C.dropHitKind('kick', 'flash'), 'kick'); assert.equal(C.dropHitKind('hat', 'pulse'), 'hat'); assert.equal(C.dropHitKind('snare'), 'snare')
  assert.equal(C.dropHitKind(undefined, 'pulse'), 'kick'); assert.equal(C.dropHitKind(undefined, 'jitter'), 'hat'); assert.equal(C.dropHitKind(undefined, 'spike-urchin'), 'hat')
  const k = new C.Droplet(seeded(13)); k.strike('kick', 1); assert.ok(Math.hypot(...Array.from(k.v).slice(4, 9)) > .5);
  const h = new C.Droplet(seeded(14)); h.strike('hat', 1); assert.equal(h.ripples.length, 1); assert.ok(h.ripples[0].k > 15)
  const s = new C.Droplet(seeded(15)); s.strike('snare', 1); assert.equal(s.ripples.length, 1); assert.ok(s.ripples[0].k < 15)
})

// A fake analyser spectrum (dB per bin): tones at the given frequencies.
function spectrum(tones, rate = 48000, bins = 1024) {
  const db = new Float32Array(bins).fill(-100), hz = rate / 2 / bins
  for (const [f, dB] of tones) { const i = Math.round(f / hz); for (let k = -1; k <= 1; k++) if (db[i + k] !== undefined) db[i + k] = dB - Math.abs(k) * 6 }
  return db
}

test('mic bands: silence = nothing; bass → bass band; highs → high band; normalised to their own peaks; gain scales', () => {
  const a = new C.AudioBands()
  let b; for (let i = 0; i < 10; i++) b = a.update(spectrum([]), 48000, 1 / 60)
  assert.equal(b.bass, 0); assert.equal(b.mid, 0); assert.equal(b.high, 0); assert.equal(b.onset, 0)
  const bass = new C.AudioBands(); for (let i = 0; i < 30; i++) b = bass.update(spectrum([[60, -20]]), 48000, 1 / 60)
  assert.ok(b.bass > .8 && b.high === 0, JSON.stringify(b))
  const hi = new C.AudioBands(); for (let i = 0; i < 30; i++) b = hi.update(spectrum([[3000, -25], [5000, -25], [7000, -25]]), 48000, 1 / 60)
  assert.ok(b.high > .8 && b.bass === 0, JSON.stringify(b))
  const g = new C.AudioBands(); for (let i = 0; i < 30; i++) b = g.update(spectrum([[60, -20]]), 48000, 1 / 60, .5)
  assert.ok(Math.abs(b.bass - .5) < .05)
})

test('mic onsets: a sudden hit after quiet is an onset, a steady tone is not, and onsets are at most every 110 ms', () => {
  const a = new C.AudioBands(); let b, n = 0
  for (let i = 0; i < 60; i++) { b = a.update(spectrum([[300, -40]]), 48000, 1 / 60); if (i > 5) n += b.onset > 0 ? 1 : 0 }
  assert.equal(n, 0, 'steady tone')
  b = a.update(spectrum([[300, -40], [80, -10], [3000, -15], [6000, -18]]), 48000, 1 / 60)
  assert.ok(b.onset > 0, 'hit')
  b = a.update(spectrum([[300, -40], [80, -5], [3000, -10], [6000, -12]]), 48000, 1 / 60)
  assert.equal(b.onset, 0, 'refractory')
})

test('audio → drop: bass squashes and pumps, mids/highs make ripples (highs finer), onsets strike', () => {
  const zero = C.audioExcitation({ bass: 0, mid: 0, high: 0, onset: 0 })
  assert.equal(zero.squash, 0); assert.equal(zero.rippleRate, 0); assert.equal(zero.impact, 0)
  const bass = C.audioExcitation({ bass: 1, mid: 0, high: 0, onset: 0 }); assert.ok(bass.squash > 0 && bass.pump > 0 && bass.rippleRate === 0)
  const mids = C.audioExcitation({ bass: 0, mid: 1, high: 0 }), highs = C.audioExcitation({ bass: 0, mid: 0, high: 1 })
  assert.ok(mids.rippleRate > 0 && highs.rippleK > mids.rippleK)
  assert.ok(C.audioExcitation({ onset: 1 }).impact > 0)
  const d = new C.Droplet(seeded(16)); for (let i = 0; i < 60; i++) d.step(1 / 60, { audio: { bass: 0, mid: .8, high: .8, onset: 0 } })
  assert.ok(d.ripples.length > 0)
})

test('live link: bank 7 effects, the Water droplet shape, the Water palette, audio.listen and audio.gain are in the catalogue and settable', () => {
  const s = C.defaults(), cat = C.buildCatalogue(s, 'test')
  assert.equal(cat.effects.filter(e => e.bank === 7).length, 16)
  assert.ok(cat.effects.find(e => e.id === 'drop-hit').params.some(p => p.key === 'size'))
  assert.ok(cat.global.find(g => g.key === 'shape').options.includes('Water droplet'))
  assert.ok(cat.global.find(g => g.key === 'look.palette').options.includes('Water'))
  const listen = cat.global.find(g => g.key === 'audio.listen'); assert.equal(listen.type, 'bool'); assert.equal(listen.value, false)
  const gain = cat.global.find(g => g.key === 'audio.gain'); assert.equal(gain.min, .2); assert.equal(gain.max, 4)
  assert.deepEqual(C.planSet(s, 'global', { listen: true, 'mic sensitivity': 2, shape: 'water droplet', bank: 7 }).ops, [{ path: 'audio.listen', value: true }, { path: 'audio.gain', value: 2 }, { path: 'shape', value: 10 }, { path: 'bank', value: 7 }])
  assert.deepEqual(C.planSet(s, 'Rain on the drop', { sync: 1, size: 2 }).applied, { sync: 1, size: 2 })
})

test('presets: the mic sensitivity and Water palette persist; Listen itself never restores on load; old saves get defaults', () => {
  const s = C.defaults(); s.audio.gain = 2.5; s.audio.listen = true; s.look.palette = 'Water'; s.shape = C.DROPLET_SHAPE; s.bank = 7
  const back = C.parsePreset(C.serialize(s))
  assert.equal(back.audio.gain, 2.5); assert.equal(back.audio.listen, false); assert.equal(back.look.palette, 'Water'); assert.equal(back.shape, 10); assert.equal(back.bank, 7)
  const old = C.parsePreset(JSON.stringify({ state: { shape: 2 } })); assert.deepEqual(old.audio, { listen: false, gain: 1 })
  // Favourites, sync and gate work for the new bank like the others (generic effect state).
  assert.ok('favourite' in back.effects['drop-merge'] && 'sync' in back.effects['drop-breathe'])
  const e = new C.Engine(); e.setGate({ on: true, attackMs: 0, releaseMs: 0 }); e.trigger('drop-squash', 1, 0, 'k'); e.step(.05); assert.ok(e.amounts['drop-squash'] > .9); e.release('drop-squash', .05, 'k'); e.step(.1); assert.equal(e.amounts['drop-squash'] < .9, true)
})
