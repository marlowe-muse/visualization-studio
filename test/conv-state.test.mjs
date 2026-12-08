import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = require('../www/core/conv-state.js')

// 2026-11-04 Conversation visualizer: chunking, speaker mapping across chunks, stats, timeline, orbs.

test('resampler: 48 kHz → 16 kHz keeps length and a sine, continuous across buffers', () => {
  const r = new C.ConvResampler(48000), out = []
  for (let b = 0; b < 10; b++) { const x = new Float32Array(4096).map((_, i) => .5 * Math.sin(2 * Math.PI * 440 * (b * 4096 + i) / 48000)); out.push(...r.push(x)) }
  assert.ok(Math.abs(out.length - 40960 / 3) <= 2, String(out.length))
  let jump = 0; for (let i = 1; i < out.length; i++) jump = Math.max(jump, Math.abs(out[i] - out[i - 1]))
  assert.ok(jump < 32767 * .5 * 2 * Math.PI * 440 / 16000 * 1.1, 'no clicks: ' + jump)
})

test('WAV header and base64', () => {
  const w = C.convEncodeWav(new Int16Array([0, 1000, -1000]))
  assert.equal(String.fromCharCode(...w.subarray(0, 4)), 'RIFF'); assert.equal(w.length, 50)
  const v = new DataView(w.buffer); assert.equal(v.getUint32(24, true), 16000); assert.equal(v.getInt16(46, true), 1000)
  assert.equal(C.convBase64(new Uint8Array([104, 105])), 'aGk=')
})

test('chunker: cuts at a quiet moment after the target, or at the maximum', () => {
  const k = new C.ConvChunker(), sec = n => new Int16Array(C.CONV_RATE * n)
  k.push(sec(6.5), true); assert.equal(k.due(6, 10), false) // still talking
  k.push(sec(.3), false); assert.equal(k.due(6, 10), true)
  const a = k.take(); assert.equal(a.t0, 0); assert.ok(Math.abs(a.t1 - 6.8) < 1e-9); assert.ok(Math.abs(a.voiced - 6.5) < 1e-9)
  k.push(sec(10), true); assert.equal(k.due(6, 10), true)
  const b = k.take(); assert.ok(Math.abs(b.t0 - 6.8) < 1e-9)
})

const chunk = { t0: 30, t1: 36, pcm: new Int16Array(C.CONV_RATE * 6) }
test('mapSegments: known names map directly (the references keep identity across chunks)', () => {
  const m = C.convMapSegments([{ speaker: 'Robin', start: 0, end: 2, text: 'hi' }, { speaker: 'Avery', start: 2.5, end: 4, text: 'hey' }], chunk, { names: ['Avery', 'Robin'] })
  assert.deepEqual(m.map(x => x.speaker), [1, 0]); assert.equal(m[0].t0, 30); assert.equal(m[1].t1, 34)
})
test('mapSegments: per-chunk letters map by voice pitch to who each person sounded like', () => {
  // A low voice (pitch 0 = 100 Hz) and a high one (1 = 200 Hz); this chunk calls the HIGH one "A".
  const pitchOf = (t0) => (t0 < 32 ? 1 : 0)
  const m = C.convMapSegments([{ speaker: 'A', start: 0, end: 2, text: 'high' }, { speaker: 'B', start: 2, end: 4, text: 'low' }], chunk, { names: ['Avery', 'Robin'], pitchOf, speakerPitch: [0, 1] })
  assert.deepEqual(m.map(x => x.speaker), [1, 0])
  // Only one person known so far: a far-off voice becomes the other person.
  const m2 = C.convMapSegments([{ speaker: 'A', start: 0, end: 2, text: 'high' }], chunk, { names: ['Avery', 'Robin'], pitchOf, speakerPitch: [0, null] })
  assert.deepEqual(m2.map(x => x.speaker), [1])
  // One known name + one letter: the letter is the other person.
  const m3 = C.convMapSegments([{ speaker: 'Avery', start: 0, end: 2, text: 'a' }, { speaker: 'B', start: 2, end: 4, text: 'b' }], chunk, { names: ['Avery', 'Robin'] })
  assert.deepEqual(m3.map(x => x.speaker), [0, 1])
})
test('mapSegments: no labels (Groq) → the page\'s own frame-by-frame vote', () => {
  const m = C.convMapSegments([{ speaker: '', start: 0, end: 2, text: 'x' }, { speaker: '', start: 3, end: 5, text: 'y' }], chunk, { localVote: t0 => (t0 < 32 ? 1 : 0) })
  assert.deepEqual(m.map(x => x.speaker), [1, 0])
})
test('refCandidates: the longest clean stretch per person, never one that overlaps the other', () => {
  const mapped = [{ t0: 30, t1: 33, speaker: 0 }, { t0: 32.5, t1: 34, speaker: 1 }, { t0: 34, t1: 36, speaker: 1 }]
  const r = C.convRefCandidates(mapped, chunk)
  assert.equal(r[0], null) // overlaps B
  assert.equal(r[1].a, Math.round(4.05 * C.CONV_RATE)); assert.equal(r[1].b, Math.round(5.95 * C.CONV_RATE))
})

test('stats: talk share, turns, interruptions, overlap, lexical pick-up', () => {
  const segs = [
    { t0: 0, t1: 10, speaker: 0, text: 'I want to plan the camping trip to the lake next weekend' },
    { t0: 9.5, t1: 12, speaker: 1, text: 'the lake trip sounds great, camping by the lake' },
    { t0: 15, t1: 18, speaker: 0, text: 'my bike chain broke again' },
    { t0: 20, t1: 22, speaker: 1, text: 'what should we cook for dinner' },
  ]
  const s = C.convStats(segs, 22)
  assert.ok(Math.abs(s.talk[0] - 13) < 1e-9 && Math.abs(s.talk[1] - 4.5) < 1e-9)
  assert.equal(s.turns, 4); assert.ok(s.interruptsPerMin > 0); assert.ok(Math.abs(s.overlapSec - .5) < 1e-9)
  assert.ok(s.lexicalPickup > 0 && s.lexicalPickup < 1)
  const lines = C.convAnalyzeLines(segs, 22); assert.equal(lines.length, 4); assert.equal(lines[0].speaker, 0)
  assert.deepEqual(C.convStats([], 5).lexicalPickup, null)
})

test('timeline: the reading at a moment is the last one before it; ids and length', () => {
  const s = { frames: [{ t: 0 }, { t: .25 }, { t: .5 }], analyses: [{ t: 5, state: 1 }, { t: 10, state: 2 }], segments: [{ t0: 1, t1: 12 }] }
  assert.equal(C.convTimelineAt(s, 4).analysis, null); assert.equal(C.convTimelineAt(s, 7).analysis.state, 1); assert.equal(C.convTimelineAt(s, 99).analysis.state, 2)
  assert.equal(C.convTimelineAt(s, .3).frame.t, .25); assert.equal(C.convSessionSeconds(s), 12)
  assert.match(C.convNewSessionId(new Date(2026, 10, 4, 9, 5, 7)), /^conv-20261104-090507$/)
})

const st = (pair, sp = {}) => ({ pair: { valence: 0, tension: 0, warmth: .5, engagement: .5, pickup: .5, ...pair }, speakers: [{ valence: 0, arousal: .4, warmth: .5, engagement: .5, ...sp }, { valence: 0, arousal: .4, warmth: .5, engagement: .5, ...sp }], confidence: .8 })
const M = C.convDefaultMapping()
test('Robin\'s mapping: talking past = apart and drifting; engaged = together with threads', () => {
  const past = C.convTargets(st({ engagement: .05, pickup: .05 }), null, null, M), close = C.convTargets(st({ engagement: .95, pickup: .9 }), null, null, M)
  assert.ok(past.separation > 1.2 && close.separation < .15, past.separation + ' / ' + close.separation)
  assert.ok(past.wander > .8 && close.wander < .1)
  assert.ok(close.bridge > .7 && past.bridge === 0)
})
test('mapping: tension → spikes and red, sad → blue, warmth → soft and warm, talk share → size', () => {
  const calm = C.convTargets(st({ tension: 0, warmth: .9, valence: .6 }, { warmth: .9, valence: .6 }), null, null, M)
  const fight = C.convTargets(st({ tension: .95, warmth: .1, valence: -.5 }, { warmth: .1, valence: -.5, arousal: .9 }), null, null, M)
  const sad = C.convTargets(st({ valence: -.8, warmth: .4 }, { valence: -.8, arousal: .2, warmth: .4 }), null, null, M)
  assert.ok(fight.orbs[0].spike > .8 && calm.orbs[0].spike < .05)
  assert.ok(calm.orbs[0].soft > .7 && fight.orbs[0].soft < .1)
  assert.ok(fight.orbs[0].colour[0] > fight.orbs[0].colour[2], 'tense = red')
  assert.ok(sad.orbs[0].colour[2] > sad.orbs[0].colour[0] + .2, 'sad = blue')
  assert.ok(calm.orbs[0].colour[0] > calm.orbs[0].colour[2] + .1, 'warm = amber')
  const big = C.convTargets(null, { share: .8, lv: [0, 0] }, null, M)
  assert.ok(big.orbs[0].radius > big.orbs[1].radius * 1.5)
  const off = C.convTargets(st({ tension: .95 }), null, null, { ...M, spikeFromTension: 0, spikeFromInterrupts: 0 })
  assert.equal(off.orbs[0].spike, 0) // a slider at 0 switches the mapping off
  assert.deepEqual(C.convCleanMapping({ smoothing: 99, labMix: 'x', bogus: 1 }), { ...M, smoothing: 8 })
})
test('the living object glides (no jumps), packs 26 uniforms, keeps the orbs apart while disengaged', () => {
  const v = new C.ConvOrbVisual(), m = { ...M, smoothing: 2 }
  const a = C.convTargets(st({ tension: 0 }), null, null, m), b = C.convTargets(st({ tension: 1 }), null, null, m)
  v.step(a, 1 / 60, m); let prev = v.cur.orbs[0].spike
  for (let i = 0; i < 30; i++) { v.step(b, 1 / 60, m); assert.ok(v.cur.orbs[0].spike - prev < .05); prev = v.cur.orbs[0].spike }
  for (let i = 0; i < 60 * 12; i++) v.step(b, 1 / 60, m)
  assert.ok(Math.abs(v.cur.orbs[0].spike - b.orbs[0].spike) < .02)
  assert.equal(v.out.length, C.CONV_UNIFORM_FLOATS)
  const w = new C.ConvOrbVisual(), past = C.convTargets(st({ engagement: 0 }), null, null, M)
  let minD = 9; for (let i = 0; i < 60 * 60; i++) { const o = w.step(past, 1 / 60, M); if (i > 120) minD = Math.min(minD, Math.hypot(o[4] - o[8], o[5] - o[9])) }
  assert.ok(minD > .6, 'never pass through each other: ' + minD)
})
