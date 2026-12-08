import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const require = createRequire(import.meta.url)
const C = require('../www/core/conversation.js')

// 2026-11-04 Conversation mode: pitch, voice activity, the two-speaker split, stats.
const SR = 48000, N = 2048
const seeded = (s = 7) => () => { s = (s * 16807) % 2147483647; return (s - 1) / 2147483646 }
// A voiced frame: a few harmonics of f0 with a little jitter (like a vowel), at amplitude amp.
function voice(f0, amp = .2, rnd = seeded(), phase = { p: 0 }) {
  const out = new Float32Array(N)
  for (let i = 0; i < N; i++) {
    const t = phase.p + i / SR
    out[i] = amp * (Math.sin(2 * Math.PI * f0 * t) + .6 * Math.sin(4 * Math.PI * f0 * t) + .35 * Math.sin(6 * Math.PI * f0 * t) + .2 * Math.sin(8 * Math.PI * f0 * t)) / 2.15 + (rnd() - .5) * .002
  }
  phase.p += N / SR
  return out
}
function noise(amp = .001, rnd = seeded(3)) { const out = new Float32Array(N); for (let i = 0; i < N; i++) out[i] = (rnd() - .5) * 2 * amp; return out }
const DT = 1 / 60
function run(conv, frames) { const events = []; for (const fr of frames) { const r = conv.update(C.convFrameFeatures(fr, null, SR), DT); events.push(...r.events) } return events }
const repeat = (n, make) => Array.from({ length: n }, make)

test('pitch: finds 110 / 220 / 180 Hz voices within 3 %, no pitch in noise', () => {
  for (const f of [110, 220, 180, 95, 320]) { const p = C.convPitch(voice(f), SR); assert.ok(Math.abs(p.f0 - f) / f < .03, f + ' → ' + p.f0); assert.ok(p.clarity > .8) }
  assert.equal(C.convPitch(noise(.05), SR).f0, 0)
  assert.equal(C.convPitch(new Float32Array(N), SR).f0, 0)
})

test('centroid: a brighter spectrum has a higher centroid', () => {
  const dull = new Float32Array(1024).map((_, i) => i < 30 ? -20 : -90), bright = new Float32Array(1024).map((_, i) => i > 60 && i < 120 ? -20 : -90)
  assert.ok(C.convCentroid(bright, SR) > C.convCentroid(dull, SR) * 2)
})

test('voice activity: quiet room stays quiet, speech turns on within ~100 ms, short gaps hang on, pauses end it', () => {
  const v = new C.ConvVad()
  for (let i = 0; i < 300; i++) assert.equal(v.update(-70 + Math.sin(i) * 2, DT), false)
  let on = -1; for (let i = 0; i < 30; i++) if (v.update(-25, DT) && on < 0) on = i
  assert.ok(on >= 0 && on <= 6, 'on after ' + on + ' frames')
  for (let i = 0; i < 10; i++) assert.equal(v.update(-70, DT), true, 'a 160 ms gap is not a pause')
  for (let i = 0; i < 30; i++) v.update(-70, DT)
  assert.equal(v.on, false)
})

test('two voices an octave apart: talk time splits by who talks, turns counted, quick switch vs pause', () => {
  const conv = new C.Conversation(), ra = seeded(11), rb = seeded(12), pa = { p: 0 }, pb = { p: 0 }
  const A = n => repeat(n, () => voice(110, .2, ra, pa)), B = n => repeat(n, () => voice(220, .15, rb, pb)), S = n => repeat(n, () => noise())
  run(conv, S(120))
  // A talks 6 s, a 0.6 s gap, B talks 3 s, B → A with no gap (talking over), A 3 s, 3 s silence.
  const ev = run(conv, [...A(360), ...S(36), ...B(180), ...A(180), ...S(180)])
  const s = conv.summary()
  assert.ok(Math.abs(s.talk[0] - 9) < .9, 'A ' + s.talk[0]); assert.ok(Math.abs(s.talk[1] - 3) < .6, 'B ' + s.talk[1])
  assert.ok(s.share > .68 && s.share < .8, 'share ' + s.share)
  assert.deepEqual(s.turns, [2, 1])
  assert.equal(s.quick, 1, 'B → A with no silence is a quick switch')
  assert.equal(s.longPauses, 1)
  assert.deepEqual(ev.map(e => e.type), ['start', 'turn', 'quick', 'pause'])
  assert.equal(s.split, 'good'); assert.ok(Math.abs(s.pitch[0] - 110) < 8 && Math.abs(s.pitch[1] - 220) < 15, s.pitch.join())
  assert.ok(s.longest[0] > 5)
})

test('A = the first voice heard until taught; a held "B is talking" teaches the split and wins over auto', () => {
  const conv = new C.Conversation(), ra = seeded(21), pa = { p: 0 }, pb = { p: 0 }
  const lo = n => repeat(n, () => voice(120, .2, ra, pa)), hi = n => repeat(n, () => voice(200, .2, ra, pb)), S = n => repeat(n, () => noise())
  run(conv, S(60))
  conv.setManual(1); run(conv, lo(120)); conv.setManual(-1) // teach: the LOW voice is B
  run(conv, S(30)); conv.setManual(0); run(conv, hi(120)); conv.setManual(-1)
  conv.talk = [0, 0]; run(conv, S(30)); run(conv, lo(180))
  const s = conv.summary()
  assert.ok(s.talk[1] > 2.5 && s.talk[0] < .4, 'low voice counted for B after teaching: ' + s.talk.join())
  assert.deepEqual(s.taught.map(n => n > 50), [true, true])
})

test('one stray frame never flips the speaker; same-pitch voices report a poor split', () => {
  const conv = new C.Conversation(), r = seeded(31), pa = { p: 0 }, pb = { p: 0 }
  run(conv, repeat(60, () => noise()))
  run(conv, repeat(60, () => voice(110, .2, r, pa))); run(conv, repeat(60, () => voice(220, .2, r, pb))); run(conv, repeat(30, () => noise()))
  run(conv, repeat(120, () => voice(110, .2, r, pa)))
  const before = conv.speaker; run(conv, [voice(220, .2, r, pb)]); assert.equal(conv.speaker, before)
  const same = new C.Conversation(); run(same, repeat(60, () => noise()))
  for (let i = 0; i < 400; i++) run(same, [voice(150 + (r() - .5) * 20, .2, r, pa)])
  assert.notEqual(same.summary().split, 'good')
})

test('the visual: cap area = talk share; the page only talks to the bridge (/conv/ routes) and asks consent', () => {
  const conv = new C.Conversation(), vis = new C.ConversationVisual()
  conv.talk = [30, 10]; for (let i = 0; i < 400; i++) vis.update(conv, DT)
  assert.ok(Math.abs(vis.shareA - .75) < .01); assert.ok(Math.abs((1 - vis.boundary()) / 2 - .75) < .01)
  conv.talk = [0, 0]; assert.equal(conv.share(), .5)
  assert.equal(C.convFormatTime(125.7), '2:05')
  // Privacy: the page talks only to the bridge's /conv/ routes; no provider host or key is in it.
  const src = readFileSync(new URL('../www/core/conversation.js', import.meta.url), 'utf8') + readFileSync(new URL('../www/core/conv-state.js', import.meta.url), 'utf8') + readFileSync(new URL('../www/input/conversation.js', import.meta.url), 'utf8')
  for (const bad of ['api.openai.com', 'api.groq.com', 'api.anthropic.com', 'sk-', 'Bearer', 'MediaRecorder', 'sendBeacon']) assert.ok(!src.includes(bad), bad)
  for (const m of src.matchAll(/fetch\(apiBase\(\) \+ '([^']+)'/g)) assert.ok(m[1].startsWith('/conv/'), m[1])
  assert.ok(src.includes('We both agree to be recorded'), 'consent is asked')
})
