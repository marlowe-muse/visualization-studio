(function (root) {
  'use strict'
  // 2026-11-28 (v0.17.0, task-1306) The video render tool's pure half (tools/render-video.mjs): the scripted
  // control track (timed parameter changes, pulses, effect hits, a magnet / spot path), the fixed-timestep
  // schedule (frame i is the picture at exactly i / fps, so a slow machine still renders correct 30 fps), and
  // the audio bands the tool feeds the page from a sound file. Shared with the Node tests.
  //
  // Track JSON:
  //   { "seconds": 10, "fps": 30, "preRoll": 2, "particles": 131072, "ferroPreset": "I",
  //     "state": { "ferro.trigger": "hits", "look.trails": 0 },           // set before t = 0 (paths → values)
  //     "events": [ { "t": 0, "pulse": 1, "x": -.7, "y": .66, "hold": .6 }, // magnet pulse (accent: true = a smaller lift; hold s)
  //                 { "t": 2.2, "set": { "ferro.spikiness": .5 } },       // parameter changes
  //                 { "t": 4, "fire": "wobble", "intensity": .8, "hold": .5 }, // an effect hit (held for hold s)
  //                 { "t": 5, "magnet": [.2, .9] }, { "t": 6, "spot": [0, .3] },
  //                 { "t": 7, "pull": 13, "hold": .8 }, { "t": 8, "pull": [-.5, .2], "id": "a", "hold": 2 },  // Ferro Sim pull spots (v0.19.0)
  //                 { "t": 9, "ferro": "split-lr", "intensity": 1 } ],                    // a Ferro FX (v0.19.0)
  //     "magnetPath": [[0, -.7, .66], [10, .7, .66]], "spotPath": [[t, x, y], …] }  // linear between points
  const finite = Number.isFinite
  const FERRO_FX = ['push', 'spikes', 'spikes-soft', 'split-lr', 'split-ud', 'orbit-cw', 'orbit-ccw', 'squeeze', 'let-go', 'letgo', 'swirl', 'stir', 'shake', 'pulse1', 'pulse2', 'flip', 'fresh']
  function num(v, name, lo, hi) {
    if (!finite(v)) throw new Error(name + ' must be a number')
    if ((lo != null && v < lo) || (hi != null && v > hi)) throw new Error(name + ' must be within ' + lo + ' … ' + hi)
    return v
  }
  function pathOf(list, name) {
    if (list == null) return []
    if (!Array.isArray(list)) throw new Error(name + ' must be a list of [t, x, y]')
    return list.map((p, i) => {
      if (!Array.isArray(p) || p.length < 3) throw new Error(name + '[' + i + '] must be [t, x, y]')
      return [num(p[0], name + '[' + i + '].t', 0), num(p[1], name + '[' + i + '].x', -1, 1), num(p[2], name + '[' + i + '].y', -1, 1)]
    }).sort((a, b) => a[0] - b[0])
  }
  function parseTrack(input) {
    const src = typeof input === 'string' ? JSON.parse(input) : (input || {})
    if (typeof src !== 'object' || Array.isArray(src)) throw new Error('a track is a JSON object')
    const tr = {
      seconds: src.seconds == null ? 10 : num(src.seconds, 'seconds', .1, 600),
      fps: src.fps == null ? 30 : num(src.fps, 'fps', 1, 120),
      preRoll: src.preRoll == null ? 2 : num(src.preRoll, 'preRoll', 0, 30),
      particles: src.particles == null ? null : [16384, 32768, 65536, 131072].includes(src.particles) ? src.particles : (() => { throw new Error('particles must be 16384, 32768, 65536 or 131072') })(),
      ferroPreset: src.ferroPreset == null ? null : String(src.ferroPreset),
      state: {}, events: [], magnetPath: pathOf(src.magnetPath, 'magnetPath'), spotPath: pathOf(src.spotPath, 'spotPath'), name: typeof src.name === 'string' ? src.name : ''
    }
    if (src.state != null) { if (typeof src.state !== 'object' || Array.isArray(src.state)) throw new Error('state must be an object of path: value'); tr.state = Object.assign({}, src.state) }
    const list = src.events == null ? [] : src.events
    if (!Array.isArray(list)) throw new Error('events must be a list')
    list.forEach((e, i) => {
      const at = 'events[' + i + ']'
      if (!e || typeof e !== 'object') throw new Error(at + ' must be an object')
      const t = num(e.t, at + '.t', 0)
      if (e.pulse != null) tr.events.push({ t, kind: 'pulse', strength: num(e.pulse, at + '.pulse', 0, 1.5), accent: !!e.accent, x: e.x == null ? null : num(e.x, at + '.x', -1, 1), y: e.y == null ? null : num(e.y, at + '.y', -1, 1), hold: e.hold == null ? null : num(e.hold, at + '.hold', .02, 4) })
      else if (e.set != null) { if (typeof e.set !== 'object' || Array.isArray(e.set)) throw new Error(at + '.set must be an object'); tr.events.push({ t, kind: 'set', values: Object.assign({}, e.set) }) }
      else if (e.fire != null) {
        const id = String(e.fire), intensity = e.intensity == null ? .8 : num(e.intensity, at + '.intensity', 0, 1), hold = e.hold == null ? 0 : num(e.hold, at + '.hold', 0, 60)
        tr.events.push({ t, kind: 'fire', id, intensity, hold: hold > 0 })
        if (hold > 0) tr.events.push({ t: t + hold, kind: 'release', id })
      } else if (e.magnet != null || e.spot != null) {
        const k = e.magnet != null ? 'magnet' : 'spot', v = e[k]
        if (!Array.isArray(v) || v.length < 2) throw new Error(at + '.' + k + ' must be [x, y]')
        tr.events.push({ t, kind: k, x: num(v[0], at + '.' + k + '[0]', -1, 1), y: num(v[1], at + '.' + k + '[1]', -1, 1) })
      } else if (e.pull != null) {
        // v0.19.0 Ferro Sim: a pull spot, by Ferro pull pad (1–16) or [x, y]; hold s (0 = a tap: fsim.padHold); id pairs it with its release
        const id = e.id != null ? String(e.id) : 'p' + i, intensity = e.intensity == null ? .8 : num(e.intensity, at + '.intensity', 0, 1), hold = e.hold == null ? 0 : num(e.hold, at + '.hold', 0, 60)
        let ev
        if (Array.isArray(e.pull)) { if (e.pull.length < 2) throw new Error(at + '.pull must be a pad 1–16 or [x, y]'); ev = { t, kind: 'pull', id, index: null, x: num(e.pull[0], at + '.pull[0]', -1, 1), y: num(e.pull[1], at + '.pull[1]', -1, 1), intensity, hold: hold > 0 } }
        else { const n = num(e.pull, at + '.pull', 1, 16); if (n !== Math.round(n)) throw new Error(at + '.pull must be a whole pad number 1–16'); ev = { t, kind: 'pull', id, index: n - 1, x: null, y: null, intensity, hold: hold > 0 } }
        tr.events.push(ev)
        if (hold > 0) tr.events.push({ t: t + hold, kind: 'unpull', id })
      } else if (e.touch != null) {
        // v0.20.0 (task-1315) Ferro Sim: a FINGER (the same pull as a real touch, ring and all): touch [x, y] held for
        // hold s, or a swipe [[x0, y0], [x1, y1]] over dur s (moves every 1/30 s), then still until hold; id names it.
        const id = e.id != null ? String(e.id) : 'touch' + i, hold = e.hold == null ? 1 : num(e.hold, at + '.hold', .02, 60), dur = e.dur == null ? 0 : num(e.dur, at + '.dur', 0, 60)
        const two = Array.isArray(e.touch[0]), a = two ? e.touch[0] : e.touch, b = two ? e.touch[1] : e.touch
        if (!Array.isArray(a) || a.length < 2 || !Array.isArray(b) || b.length < 2) throw new Error(at + '.touch must be [x, y] or [[x0, y0], [x1, y1]]')
        const p0 = [num(a[0], at + '.touch x', -1, 1), num(a[1], at + '.touch y', -1, 1)], p1 = [num(b[0], at + '.touch x', -1, 1), num(b[1], at + '.touch y', -1, 1)]
        tr.events.push({ t, kind: 'touch', id, x: p0[0], y: p0[1] })
        if (dur > 0) for (let k = 1, n = Math.max(1, Math.round(dur * 30)); k <= n; k++) tr.events.push({ t: t + dur * k / n, kind: 'touchmove', id, x: p0[0] + (p1[0] - p0[0]) * k / n, y: p0[1] + (p1[1] - p0[1]) * k / n })
        tr.events.push({ t: t + Math.max(hold, dur), kind: 'untouch', id })
      } else if (e.ferro != null) {
        // v0.19.0 Ferro FX: push, spikes, spikes-soft, split-lr, split-ud, orbit-cw, orbit-ccw, squeeze, let-go, swirl, stir, shake, pulse1, pulse2, flip, fresh
        const name = String(e.ferro)
        if (!FERRO_FX.includes(name)) throw new Error(at + '.ferro must be one of ' + FERRO_FX.join(', '))
        const id = e.id != null ? String(e.id) : 'f' + i, intensity = e.intensity == null ? .8 : num(e.intensity, at + '.intensity', 0, 1), hold = e.hold == null ? 0 : num(e.hold, at + '.hold', 0, 60)
        tr.events.push({ t, kind: 'ffx', id, name, intensity, hold: hold > 0, x: e.x == null ? null : num(e.x, at + '.x', -1, 1), y: e.y == null ? null : num(e.y, at + '.y', -1, 1) })
        if (hold > 0) tr.events.push({ t: t + hold, kind: 'unffx', id })
      } else throw new Error(at + ' needs one of pulse, set, fire, magnet, spot, pull, ferro')
    })
    // Stable sort: same-time events keep their order (a release after its own fire).
    tr.events = tr.events.map((e, i) => [e, i]).sort((a, b) => a[0].t - b[0].t || a[1] - b[1]).map(x => x[0])
    return tr
  }
  // Events due in (t0, t1]; the first frame passes t0 = -Infinity so t = 0 events fire.
  function eventsBetween(track, t0, t1) { return track.events.filter(e => e.t > t0 && e.t <= t1) }
  // A path's (x, y) at t: linear between points, held before the first and after the last; null when empty.
  function pathAt(path, t) {
    if (!path || !path.length) return null
    if (t <= path[0][0]) return { x: path[0][1], y: path[0][2] }
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i]
      if (t <= b[0]) { const k = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 1; return { x: a[1] + (b[1] - a[1]) * k, y: a[2] + (b[2] - a[2]) * k } }
    }
    const z = path[path.length - 1]; return { x: z[1], y: z[2] }
  }
  // The fixed timestep: frame i shows the picture at exactly i / fps (computed, never accumulated, so 300
  // frames never drift); each frame is reached in `substeps` equal simulation steps.
  function schedule(fps, seconds, substeps = 2) {
    const frames = Math.max(1, Math.round(seconds * fps)), sub = Math.max(1, Math.round(substeps))
    return { frames, sub, dt: 1 / (fps * sub), frameTime: i => i / fps, subTimes(i) { const out = []; if (i <= 0) return out; const a = (i - 1) / fps; for (let k = 1; k <= sub; k++) out.push(a + k / (fps * sub)); return out } }
  }
  // Audio → per-frame bands for 🎤-style triggers (mono float samples). bass = low-passed (≈150 Hz) RMS over
  // the frame, normalised by the loudest frame; onset = the bass jumps above 1.6 × its slow average (and > .25).
  function audioBands(samples, rate, fps, frames) {
    const n = frames == null ? Math.ceil(samples.length / rate * fps) : frames, out = []
    const a = 1 - Math.exp(-2 * Math.PI * 150 / rate)
    let lp = 0, i = 0
    const raw = new Float64Array(n)
    for (let f = 0; f < n; f++) {
      const end = Math.min(samples.length, Math.round((f + 1) * rate / fps)); let e = 0, c = 0
      for (; i < end; i++) { lp += (samples[i] - lp) * a; e += lp * lp; c++ }
      raw[f] = c ? Math.sqrt(e / c) : 0
    }
    let max = 1e-9; for (const v of raw) max = Math.max(max, v)
    let slow = 0
    for (let f = 0; f < n; f++) {
      const bass = raw[f] / max, onset = bass > .25 && bass > slow * 1.6 && (f === 0 || bass > raw[f - 1] / max) ? 1 : 0
      out.push({ bass: +bass.toFixed(4), mid: 0, high: 0, level: +bass.toFixed(4), onset })
      slow += (bass - slow) * .15
    }
    return out
  }
  const api = { parseTrack, eventsBetween, pathAt, renderSchedule: schedule, audioBands }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
