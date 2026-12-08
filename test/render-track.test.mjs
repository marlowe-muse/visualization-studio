// 2026-11-28 (v0.17.0, task-1306) The video render tool's pure half (www/core/render-track.js): the scripted
// control-track parser, the fixed-timestep clock, the path interpolation and the audio bands.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const R = require('../www/core/render-track.js')

test('track parser: defaults, events sorted by time, a held hit becomes hit + release', () => {
  const t = R.parseTrack('{}')
  assert.equal(t.seconds, 10); assert.equal(t.fps, 30); assert.equal(t.preRoll, 2); assert.deepEqual(t.events, [])
  const u = R.parseTrack({ seconds: 4, fps: 24, ferroPreset: 'I', state: { 'ferro.trigger': 'hits' }, events: [
    { t: 3, pulse: 1 }, { t: 0, pulse: .5, accent: true, x: -.7, y: .6 }, { t: 1, fire: 'wobble', intensity: .7, hold: .5 },
    { t: 1, set: { 'ferro.spikiness': .4 } }, { t: 2, magnet: [.2, .9] }, { t: 2, spot: [0, -.3] }] })
  assert.equal(u.seconds, 4); assert.equal(u.fps, 24); assert.equal(u.ferroPreset, 'I'); assert.deepEqual(u.state, { 'ferro.trigger': 'hits' })
  assert.deepEqual(u.events.map(e => e.t + ':' + e.kind), ['0:pulse', '1:fire', '1:set', '1.5:release', '2:magnet', '2:spot', '3:pulse'])
  assert.deepEqual(u.events[0], { t: 0, kind: 'pulse', strength: .5, accent: true, x: -.7, y: .6, hold: null })
  assert.deepEqual(u.events[1], { t: 1, kind: 'fire', id: 'wobble', intensity: .7, hold: true })
  assert.deepEqual(u.events[3], { t: 1.5, kind: 'release', id: 'wobble' })
})

test('track parser: bad input is refused with a message naming the field', () => {
  assert.throws(() => R.parseTrack('[]'), /JSON object/)
  assert.throws(() => R.parseTrack({ fps: 0 }), /fps/)
  assert.throws(() => R.parseTrack({ events: [{ t: -1, pulse: 1 }] }), /events\[0\]\.t/)
  assert.throws(() => R.parseTrack({ events: [{ t: 0, pulse: 3 }] }), /pulse/)
  assert.throws(() => R.parseTrack({ events: [{ t: 0 }] }), /needs one of/)
  assert.throws(() => R.parseTrack({ events: [{ t: 0, magnet: [2, 0] }] }), /magnet/)
  assert.throws(() => R.parseTrack({ magnetPath: [[0, 0]] }), /magnetPath\[0\]/)
  assert.throws(() => R.parseTrack({ particles: 1000 }), /particles/)
  assert.throws(() => R.parseTrack('{not json'))
})

test('events fire once each, in (t0, t1]; the first frame passes -Infinity so t = 0 fires', () => {
  const t = R.parseTrack({ events: [{ t: 0, pulse: 1 }, { t: .5, pulse: 1 }, { t: 1, pulse: 1 }] })
  const s = R.renderSchedule(30, 1.1, 2)
  let prev = -Infinity, seen = []
  for (let i = 0; i < s.frames; i++) for (const ts of (i === 0 ? [0] : s.subTimes(i))) { seen.push(...R.eventsBetween(t, prev, ts).map(e => e.t)); prev = ts }
  assert.deepEqual(seen, [0, .5, 1])
})

test('fixed timestep: frame i is exactly i / fps, substeps tile each frame, no drift over 10 s', () => {
  const s = R.renderSchedule(30, 10, 2)
  assert.equal(s.frames, 300); assert.equal(s.sub, 2); assert.ok(Math.abs(s.dt - 1 / 60) < 1e-15)
  assert.equal(s.frameTime(0), 0); assert.equal(s.frameTime(299), 299 / 30)
  assert.deepEqual(s.subTimes(0), [])
  const st = s.subTimes(300); assert.equal(st.length, 2); assert.ok(Math.abs(st[1] - 10) < 1e-12)
  // stepping dt substeps from frame to frame lands on every frame time (summed error stays tiny)
  let acc = 0; for (let i = 1; i < s.frames; i++) { for (let k = 0; k < s.sub; k++) acc += s.dt; assert.ok(Math.abs(acc - s.frameTime(i)) < 1e-9, 'frame ' + i) }
  assert.equal(R.renderSchedule(24, 2.5).frames, 60); assert.equal(R.renderSchedule(30, 10, 0).sub, 1)
})

test('paths: linear between points, held at both ends, null when empty', () => {
  const p = R.parseTrack({ magnetPath: [[2, 1, 0], [0, -1, 0], [4, 1, 1]] }).magnetPath
  assert.deepEqual(p.map(x => x[0]), [0, 2, 4])
  assert.deepEqual(R.pathAt(p, -1), { x: -1, y: 0 }); assert.deepEqual(R.pathAt(p, 1), { x: 0, y: 0 })
  assert.deepEqual(R.pathAt(p, 3), { x: 1, y: .5 }); assert.deepEqual(R.pathAt(p, 9), { x: 1, y: 1 })
  assert.equal(R.pathAt([], 1), null)
})

test('audio bands: a kick every 0.75 s gives one bass onset per kick, at the kick', () => {
  const rate = 22050, sec = 3, x = new Float32Array(rate * sec)
  for (let i = 0; i < x.length; i++) { const t = i / rate, ph = t % .75; x[i] = (ph < .12 ? Math.sin(2 * Math.PI * 60 * t) * Math.exp(-ph * 30) : 0) + .02 * Math.sin(2 * Math.PI * 3000 * t) }
  const b = R.audioBands(x, rate, 30)
  assert.equal(b.length, 90)
  const on = b.map((v, i) => v.onset ? i / 30 : null).filter(v => v != null)
  assert.equal(on.length, 4, on.join(' '))
  on.forEach((t, k) => assert.ok(Math.abs(t - k * .75) <= 1 / 30 + 1e-9, t + ' vs ' + k * .75))
  assert.ok(Math.max(...b.map(v => v.bass)) === 1)
})
