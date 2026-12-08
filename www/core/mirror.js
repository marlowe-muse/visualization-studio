/* Bank 5 · Mirror (2026-11-02): the screen-space maths the MIRROR shader in render/cloud.js
 * runs per pixel, kept here in plain JS so the Node tests can check it, plus the small bits of
 * per-frame state the renderer keeps (the strobe-clone count and the echo trail's weight).
 * q is a centred screen point in aspect units: x in [-aspect/2, aspect/2], y in [-1/2, 1/2]. */
(function (root) {
  'use strict'
  const TAU = Math.PI * 2
  const mod = (a, b) => a - b * Math.floor(a / b)
  // Kaleidoscope with n segments: fold the angle into the first half-wedge [0, π/n].
  function kaleido(q, n, phase = 0) {
    const r = Math.hypot(q[0], q[1]), w = TAU / n
    let a = mod(Math.atan2(q[1], q[0]) + phase, w); a = Math.min(a, w - a)
    return [Math.cos(a) * r, Math.sin(a) * r]
  }
  // Mirror across the line through the centre at angle `angle` (the rotating mirror).
  function foldPlane(q, angle) {
    const n = [Math.cos(angle), Math.sin(angle)], d = q[0] * n[0] + q[1] * n[1]
    return d < 0 ? [q[0] - 2 * d * n[0], q[1] - 2 * d * n[1]] : q.slice()
  }
  // Tiles: size 1 → 3 × 3; the count grows with size (size 0.3 → 1 × 1 … size 3 → 6 × 6).
  const tileCount = size => Math.floor(1.5 + size * 1.5)
  function tile(q, size, aspect) {
    const k = tileCount(size), c = [aspect, 1]
    return q.map((v, i) => (mod(v * k / c[i] + .5, 1) - .5) * c[i])
  }
  // Strobe clones: every hit adds one more clone, up to 4, then starts again at 1.
  const nextStrobe = n => n % 4 + 1
  // Echo trails fade at ×0.9 per 60 fps frame after the effect lets go, then the buffer is freed.
  function echoWeight(prev, value, dt) { return value > .002 ? Math.min(1, value * 1.6) : prev * Math.pow(.9, dt * 60) }
  // A fold's crossfade weight from its envelope (fully folded by value 0.625).
  const foldWeight = v => Math.max(0, Math.min(1, v * 1.6))
  const api = { kaleido, foldPlane, tile, tileCount, nextStrobe, echoWeight, foldWeight }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, { mirror: api })
})(typeof window !== 'undefined' ? window : null)
