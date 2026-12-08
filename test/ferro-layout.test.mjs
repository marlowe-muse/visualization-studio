import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const C = require('../www/core/ferro.js')

// 2026-11-28 (v0.18.1, task-1311) The ferro window on a portrait phone with Pads view on (the player’s S24 Ultra,
// 360 × 780 CSS px): the top bar ends at 84 px, the pad grid (the bottom 48 %) starts at 406 px
// (tools/ferro-view-probe.mjs measured both). The fluid rests at the window's bottom, so in 0.18.0 it sat
// entirely behind the pads.
const PHONE = { aspect: 360 / 780, top: 84 / 780, bottom: 406 / 780 }

function restBlob(preset) {
  const f = Object.assign(C.ferroDefaults(), { on: true, trigger: 'hits' }); C.applyFerroPreset(f, preset)
  const F = new C.Ferro(); for (let i = 0; i < 60 * 8; i++) F.step(1 / 60, f)   // 8 s, no pulse: it sinks and pools
  const u = F.uniforms(); let y0 = 1e9, y1 = -1e9
  for (let i = 0; i < F.n; i++) { const y = u[i * 4 + 1], r = u[i * 4 + 3]; y0 = Math.min(y0, y - r); y1 = Math.max(y1, y + r) }
  // the backlit window clips the ink at its rim
  return { y0: Math.max(y0, -C.FERRO_WINDOW_R), y1: Math.min(y1, C.FERRO_WINDOW_R) }
}

test('nothing covering the window: the same centred window as before (PC, render tool)', () => {
  assert.deepEqual(C.ferroWindowLayout(1280 / 720), { cy: 0, r: .9, fit: false })
  const p = C.ferroWindowLayout(PHONE.aspect); assert.equal(p.cy, 0); assert.ok(Math.abs(p.r - .92 * PHONE.aspect) < 1e-9)
  // a top bar alone does not move it
  assert.equal(C.ferroWindowLayout(1280 / 720, .08, 1).fit, false)
})

test('portrait phone with pads: the resting fluid of every preset is on screen with a visible body', () => {
  const lay = C.ferroWindowLayout(PHONE.aspect, PHONE.top, PHONE.bottom), old = { cy: 0, r: .92 * PHONE.aspect }
  assert.equal(lay.fit, true)
  for (const id of C.ferroPresetIds()) {
    const b = restBlob(id)
    // 0.18.0: the whole blob was below the top of the pads (hidden)
    assert.ok(C.ferroScreenShareY(b.y1, old) > PHONE.bottom, id + ': the old layout hid it behind the pads')
    const top = C.ferroScreenShareY(b.y1, lay), bottom = C.ferroScreenShareY(b.y0, lay)
    assert.ok(top > PHONE.top && bottom < PHONE.bottom, id + ': the blob is between the top bar and the pads (' + top.toFixed(3) + '–' + bottom.toFixed(3) + ')')
    assert.ok(bottom - top > .04, id + ': a body at least 4 % of the screen height tall (' + (bottom - top).toFixed(3) + ')')
  }
  // the whole window fits in the free strip
  assert.ok(.5 - (lay.cy + lay.r) / 2 >= PHONE.top - 1e-9 && .5 - (lay.cy - lay.r) / 2 <= PHONE.bottom + 1e-9)
})

test('a touch maps to the magnet in the moved window', () => {
  const lay = C.ferroWindowLayout(PHONE.aspect, PHONE.top, PHONE.bottom)
  assert.deepEqual(C.magnetFromNdc(0, lay.cy, PHONE.aspect, lay.r, lay.cy), { x: 0, y: 0 })
  const m = C.magnetFromNdc(0, lay.cy + lay.r * .5, PHONE.aspect, lay.r, lay.cy); assert.ok(Math.abs(m.y - .5) < 1e-9)
})
