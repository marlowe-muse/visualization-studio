(function (root) {
  'use strict'
  // v0.8 squishy ball as a lever ().
  // Pure colour-blob tracking: one brightly coloured ball (or band, or any stretchy prop) is found
  // in a small downsampled camera frame by its colour, the largest connected blob wins, and its
  // shape (second moments → an ellipse) gives how stretched it is, which way it points, where it
  // is and how big it looks. No model to load, a few ms per frame. The camera plumbing is
  // input/ball.js; this file only sees RGBA pixels and turns them into core/sources.js sources,
  // so the same Router / mapping list / applier as the hands and the body drive the kit.
  const S = typeof module !== 'undefined' ? require('./sources.js') : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const fin = Number.isFinite

  function rgbToHsv(r, g, b) {
    const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min
    let h = 0
    if (d > 0) {
      if (max === r) h = ((g - b) / d) % 6
      else if (max === g) h = (b - r) / d + 2
      else h = (r - g) / d + 4
      h *= 60; if (h < 0) h += 360
    }
    return { h, s: max ? d / max : 0, v: max / 255 }
  }
  const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d }
  function matches(r, g, b, c) { const p = rgbToHsv(r, g, b); return p.s >= c.sMin && p.v >= c.vMin && hueDist(p.h, c.h) <= c.tol }

  // The largest 4-connected blob of ball-coloured pixels in an RGBA image (W×H, already small:
  // input/ball.js hands in ~160×120). Returns null when nothing big enough is there, else its
  // ellipse: centre (0..1 of the frame), length / width (full axes, in frame HEIGHTS), angle of
  // the long axis (radians, image coords: x right, y down), size (√area fraction).
  // `view`, when given (Uint8Array W×H), is filled for the overlay: 1 = ball colour, 2 = the blob.
  function findBlob(data, W, H, colour, minPixels = 12, view = null) {
    const n = W * H, mask = new Uint8Array(n)
    for (let i = 0; i < n; i++) { const o = i * 4; mask[i] = matches(data[o], data[o + 1], data[o + 2], colour) ? 1 : 0 }
    const seen = new Uint8Array(n), stack = new Int32Array(n), members = new Int32Array(n)
    let best = null, bestStart = 0, bestCount = 0, used = 0
    for (let i = 0; i < n; i++) {
      if (!mask[i] || seen[i]) continue
      let top = 0, count = 0, sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0
      const start = used
      stack[top++] = i; seen[i] = 1
      while (top) {
        const p = stack[--top], x = p % W, y = (p - x) / W
        members[used++] = p; count++; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y
        if (x > 0 && mask[p - 1] && !seen[p - 1]) { seen[p - 1] = 1; stack[top++] = p - 1 }
        if (x < W - 1 && mask[p + 1] && !seen[p + 1]) { seen[p + 1] = 1; stack[top++] = p + 1 }
        if (y > 0 && mask[p - W] && !seen[p - W]) { seen[p - W] = 1; stack[top++] = p - W }
        if (y < H - 1 && mask[p + W] && !seen[p + W]) { seen[p + W] = 1; stack[top++] = p + W }
      }
      if (!best || count > best.count) { best = { count, sx, sy, sxx, syy, sxy }; bestStart = start; bestCount = count }
    }
    if (view) { view.set(mask); for (let k = 0; k < bestCount; k++) view[members[bestStart + k]] = 2 }
    if (!best || best.count < minPixels) return null
    const c = best.count, mx = best.sx / c, my = best.sy / c
    const cxx = best.sxx / c - mx * mx, cyy = best.syy / c - my * my, cxy = best.sxy / c - mx * my
    const half = (cxx + cyy) / 2, disc = Math.sqrt(Math.max(0, (cxx - cyy) * (cxx - cyy) / 4 + cxy * cxy))
    const l1 = half + disc, l2 = Math.max(half - disc, 1 / 12) // a 1-pixel-wide line still has width
    // A solid ellipse with semi-axis a has variance a²/4 along it, so the full axis is 4·√λ.
    const length = 4 * Math.sqrt(l1) / H, width = 4 * Math.sqrt(l2) / H
    return { cx: (mx + .5) / W, cy: (my + .5) / H, length, width, aspect: length / width, angle: .5 * Math.atan2(2 * cxy, cxx - cyy), size: Math.sqrt(c / n), pixels: c }
  }

  // "Hold the ball in the middle of the frame": its colour from a centre box (circular mean hue
  // of the clearly coloured pixels). null when the box holds nothing colourful enough.
  function pickColour(data, W, H, box = { x: .38, y: .32, w: .24, h: .36 }) {
    let cs = 0, sn = 0, k = 0, total = 0
    const ss = [], vs = []
    const x0 = Math.floor(box.x * W), x1 = Math.ceil((box.x + box.w) * W), y0 = Math.floor(box.y * H), y1 = Math.ceil((box.y + box.h) * H)
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const o = (y * W + x) * 4, p = rgbToHsv(data[o], data[o + 1], data[o + 2]); total++
      if (p.s < .3 || p.v < .2) continue
      const a = p.h * Math.PI / 180; cs += Math.cos(a); sn += Math.sin(a); k++; ss.push(p.s); vs.push(p.v)
    }
    if (!total || k < total * .12) return null
    const med = a => a.sort((p, q) => p - q)[a.length >> 1]
    let h = Math.atan2(sn, cs) * 180 / Math.PI; if (h < 0) h += 360
    return { h: Math.round(h), tol: 18, sMin: Math.round(clamp(med(ss) * .55, .2, .6) * 100) / 100, vMin: Math.round(clamp(med(vs) * .45, .12, .5) * 100) / 100, picked: true }
  }

  const COLOURS = [
    { id: 'red', name: 'Red', h: 0 }, { id: 'orange', name: 'Orange', h: 25 }, { id: 'yellow', name: 'Yellow', h: 52 },
    { id: 'green', name: 'Green', h: 120 }, { id: 'blue', name: 'Blue', h: 215 }, { id: 'purple', name: 'Purple', h: 275 }, { id: 'pink', name: 'Pink', h: 325 }
  ]
  const colourDefaults = () => ({ h: 25, tol: 18, sMin: .4, vMin: .25, picked: false })
  function normalizeColour(src) {
    const c = colourDefaults(); if (!src || typeof src !== 'object') return c
    if (fin(src.h)) c.h = ((src.h % 360) + 360) % 360
    if (fin(src.tol)) c.tol = clamp(src.tol, 4, 60)
    if (fin(src.sMin)) c.sMin = clamp(src.sMin, .05, .9)
    if (fin(src.vMin)) c.vMin = clamp(src.vMin, .05, .9)
    c.picked = src.picked === true
    return c
  }
  // Rest = the ball relaxed (how round and how big it looks); full = stretched as far as is
  // comfortable. Stretch 0..1 is the long/short axis ratio between the two.
  const ballCalibDefaults = () => ({ aspectRest: 1.15, aspectFull: 2.4, sizeRest: .2, at: '' })
  function normalizeBallCalib(src) {
    const c = ballCalibDefaults(); if (!src || typeof src !== 'object') return c
    if (fin(src.aspectRest)) c.aspectRest = clamp(src.aspectRest, 1, 4)
    if (fin(src.aspectFull)) c.aspectFull = clamp(src.aspectFull, 1.05, 8)
    if (c.aspectFull < c.aspectRest + .15) c.aspectFull = c.aspectRest + .15
    if (fin(src.sizeRest)) c.sizeRest = clamp(src.sizeRest, .02, 1)
    if (typeof src.at === 'string') c.at = src.at.slice(0, 16)
    return c
  }

  // Sources: values are 0..1 (a mapping's lo/hi window and invert apply on top).
  const SOURCES = [
    ['ball.stretch', 'Ball stretch', 'value', 'How stretched the ball is: relaxed = 0, pulled as far as you set as full = 1.'],
    ['ball.tilt', 'Ball tilt', 'value', 'Which way the stretched ball points: level = the middle, tip the right end up = more. Holds still while the ball is round.'],
    ['ball.x', 'Ball left ↔ right', 'value', 'Where the ball is across the frame (left = 0).'],
    ['ball.y', 'Ball height', 'value', 'Where the ball is up the frame (bottom = 0).'],
    ['ball.size', 'Ball closer / bigger', 'value', 'How big the ball looks: as at rest = the middle, twice as big (closer) = 1.'],
    ['ball.stretchHit', 'Stretch past the line', 'gate', 'Fires when a stretch goes past about two thirds, harder the faster you pull; holds while it stays stretched.'],
    ['ball.snap', 'Snap back', 'gate', 'Fires when you let a stretch go fast (stretched → relaxed in a blink), harder the faster it snaps.'],
    ['ball.in', 'Ball comes in', 'gate', 'Fires when the ball comes into view; holds while it is seen.']
  ]
  for (const [id, name, kind, description] of SOURCES) S.registerSource({ id, name, kind, group: 'ball', description, lo: 0, hi: 1 })
  const BALL_VALUE_IDS = SOURCES.filter(s => s[2] === 'value').map(s => s[0])

  const LOST_MS = 150, HIT_ON = .65, HIT_OFF = .4, SNAP_FROM = .5, SNAP_TO = .2, SNAP_MS = 180
  // One blob per frame (or null) → smoothed features, the 0..1 values, and gate events:
  //   { ball, values: { [id]: number | null }, events: [{ source, type, velocity }] }
  class BallTracker {
    constructor() { this.reset() }
    reset() { this.f = null; this.t = 0; this.seenT = -Infinity; this.present = false; this.hit = false; this.hist = []; this.tilt = .5; this.snapT = -Infinity }
    update(blob, opts = {}, t = 0) {
      const calib = opts.calib || ballCalibDefaults(), events = [], values = {}
      if (blob) {
        // smoothing 0 = raw, 1 = a ~100 ms time constant
        const tau = clamp(opts.smoothing ?? .4, 0, 1) * 100, a = this.f && tau > 0 ? 1 - Math.exp(-Math.max(0, t - this.t) / tau) : 1
        const prev = this.f || blob, f = {}
        for (const k of ['cx', 'cy', 'length', 'width', 'size']) f[k] = prev[k] + (blob[k] - prev[k]) * a
        // The long axis flips between ±90°: smooth the doubled angle so it never spins the long way.
        // A round blob's angle is noise, so the direction only follows a frame where the ball
        // really is long (else a snap back would swing the tilt as the ball goes round).
        const pc = Math.cos(2 * prev.angle), ps = Math.sin(2 * prev.angle)
        const long = blob.aspect >= calib.aspectRest + .15 * (calib.aspectFull - calib.aspectRest)
        f.angle = !this.f || long ? .5 * Math.atan2(ps + (Math.sin(2 * blob.angle) - ps) * a, pc + (Math.cos(2 * blob.angle) - pc) * a) : prev.angle
        f.aspect = f.length / Math.max(f.width, 1e-6)
        this.f = f; this.t = t; this.seenT = t
      }
      const seen = !!this.f && t - this.seenT <= LOST_MS
      if (!seen) {
        if (this.f && t - this.seenT > LOST_MS) this.f = null
        for (const id of BALL_VALUE_IDS) values[id] = null
        if (this.present) { this.present = false; events.push({ source: 'ball.in', type: 'up' }) }
        if (this.hit) { this.hit = false; events.push({ source: 'ball.stretchHit', type: 'up' }) }
        this.hist = []
        return { ball: null, values, events }
      }
      const f = this.f, mirror = opts.mirror === true
      const stretch = clamp((f.aspect - calib.aspectRest) / Math.max(.05, calib.aspectFull - calib.aspectRest), 0, 1)
      // Screen-space tilt: image y points down, so "right end up" is a negative image angle; a
      // mirrored view flips left and right. Only trusted once the ball is visibly long.
      if (stretch > .15) { let tilt = -f.angle; if (mirror) tilt = -tilt; this.tilt = clamp(.5 + tilt / Math.PI, 0, 1) }
      values['ball.stretch'] = stretch
      values['ball.tilt'] = this.tilt
      values['ball.x'] = clamp(mirror ? 1 - f.cx : f.cx, 0, 1)
      values['ball.y'] = clamp(1 - f.cy, 0, 1)
      values['ball.size'] = clamp(f.size / (2 * calib.sizeRest), 0, 1)
      // Stretch speed over the last ~120 ms (per second), for velocities.
      this.hist.push([t, stretch]); while (this.hist.length > 2 && t - this.hist[0][0] > 400) this.hist.shift()
      const back = this.hist.find(([ht]) => t - ht <= 120) || this.hist[0], rate = t > back[0] ? (stretch - back[1]) * 1000 / (t - back[0]) : 0
      if (!this.present) { this.present = true; events.push({ source: 'ball.in', type: 'down', velocity: .8 }) }
      if (!this.hit && stretch >= HIT_ON) { this.hit = true; events.push({ source: 'ball.stretchHit', type: 'down', velocity: clamp(rate / 4, .2, 1) }) }
      else if (this.hit && stretch <= HIT_OFF) { this.hit = false; events.push({ source: 'ball.stretchHit', type: 'up' }) }
      // Snap: was stretched past SNAP_FROM within SNAP_MS and is now relaxed below SNAP_TO.
      if (stretch <= SNAP_TO && t - this.snapT > 300) {
        const from = this.hist.filter(([ht]) => t - ht <= SNAP_MS).reduce((m, [, s]) => Math.max(m, s), 0)
        if (from >= SNAP_FROM) { this.snapT = t; events.push({ source: 'ball.snap', type: 'down', velocity: clamp(-rate / 6, .3, 1) }, { source: 'ball.snap', type: 'up' }) }
      }
      return { ball: Object.assign({ stretch, tilt: this.tilt }, f), values, events }
    }
  }

  // Default: stretch warps the whole cloud, tilting the stretched ball orbits the camera, and
  // letting a stretch snap back fires pad 02 (Snare 808 → Shockwave).
  const MAX_BALL_MAPS = 8
  function ballDefaultMaps() {
    return [
      { source: 'ball.stretch', action: 'mod', param: 'warp', target: 'sounding', depth: 1, lo: .05, hi: .95, invert: false },
      { source: 'ball.tilt', action: 'mod', param: 'orbit', target: 'sounding', depth: .8, lo: 0, hi: 1, invert: false },
      { source: 'ball.snap', action: 'trigger', pad: 1, velocity: true, level: .8, hold: false }
    ]
  }
  function ballDefaults() {
    return { facing: 'user', mirror: true, preview: true, overlay: true, mask: true, smoothing: .4, velocityCurve: 1, colour: colourDefaults(), calib: ballCalibDefaults(), maps: ballDefaultMaps() }
  }
  // Like the hands and the body: the camera itself is never saved as "on".
  function normalizeBall(src) {
    const b = ballDefaults(); if (!src || typeof src !== 'object') return b
    if (['user', 'environment'].includes(src.facing)) b.facing = src.facing
    for (const k of ['mirror', 'preview', 'overlay', 'mask']) if (typeof src[k] === 'boolean') b[k] = src[k]
    if (fin(src.smoothing)) b.smoothing = clamp(src.smoothing, 0, 1)
    if (fin(src.velocityCurve)) b.velocityCurve = clamp(src.velocityCurve, .3, 3)
    b.colour = normalizeColour(src.colour); b.calib = normalizeBallCalib(src.calib)
    if (Array.isArray(src.maps)) b.maps = src.maps.map(S.normalizeMap).filter(m => m && S.controlSource(m.source)?.group === 'ball').slice(0, MAX_BALL_MAPS)
    return b
  }

  const api = { rgbToHsv, hueDist, findBlob, pickColour, BALL_COLOURS: COLOURS, BALL_VALUE_IDS, MAX_BALL_MAPS, BallTracker, colourDefaults, normalizeColour, ballCalibDefaults, normalizeBallCalib, ballDefaultMaps, ballDefaults, normalizeBall }
  if (typeof module !== 'undefined') module.exports = Object.assign({}, S, api)
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
