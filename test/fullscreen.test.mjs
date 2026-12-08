import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const { TapExit, nextFullscreen, FS_HINT, FS_HINT_MS, FS_TAP } = require('../www/core/fullscreen.js')

const tap = (d, id, x, y, t, dur = 60) => { d.pointerDown(id, x, y, t); return d.pointerUp(id, x, y, t + dur) }
test('a single tap never exits full screen', () => {
  const d = new TapExit()
  assert.equal(tap(d, 1, 100, 100, 0), null)
  assert.equal(tap(d, 2, 100, 100, 2000), null) // far apart in time: two single taps
})
test('a double-tap exits; too slow, too far apart or a drag does not', () => {
  const d = new TapExit()
  assert.equal(tap(d, 1, 100, 100, 0), null); assert.equal(tap(d, 2, 110, 104, 200), 'double-tap')
  assert.equal(tap(d, 3, 100, 100, 1000), null); assert.equal(tap(d, 4, 100, 100, 1000 + 60 + FS_TAP.DOUBLE_MS + 10), null)
  assert.equal(tap(d, 5, 100, 100, 5000), null); assert.equal(tap(d, 6, 300, 100, 5200), null) // second tap elsewhere
  const e = new TapExit()
  e.pointerDown(1, 100, 100, 0); e.pointerMove(1, 180, 100); assert.equal(e.pointerUp(1, 180, 100, 80), null) // a drag (orbit)
  assert.equal(tap(e, 2, 180, 100, 200), null) // the drag was not the first tap
  assert.equal(tap(e, 3, 100, 100, 3000, 500), null); assert.equal(tap(e, 4, 100, 100, 3600), null) // long press is not a tap
  const f = new TapExit()
  assert.equal(tap(f, 1, 100, 100, 0), null); assert.equal(tap(f, 2, 100, 100, 150), 'double-tap'); assert.equal(tap(f, 3, 100, 100, 300), null) // a third tap starts over
})
test('a two-finger tap exits; two fingers held or moved, or three fingers, do not', () => {
  const d = new TapExit()
  d.pointerDown(1, 100, 100, 0); d.pointerDown(2, 200, 100, 20)
  assert.equal(d.pointerUp(1, 100, 100, 120), null); assert.equal(d.pointerUp(2, 200, 100, 140), 'two-finger')
  d.pointerDown(3, 100, 100, 1000); d.pointerDown(4, 200, 100, 1010); d.pointerUp(3, 100, 100, 1900); assert.equal(d.pointerUp(4, 200, 100, 1910), null) // held
  d.pointerDown(5, 100, 100, 3000); d.pointerDown(6, 200, 100, 3010); d.pointerMove(6, 260, 160); d.pointerUp(5, 100, 100, 3100); assert.equal(d.pointerUp(6, 260, 160, 3110), null) // pinch / drag
  d.pointerDown(7, 1, 1, 5000); d.pointerDown(8, 2, 2, 5001); d.pointerDown(9, 3, 3, 5002); d.pointerUp(7, 1, 1, 5050); d.pointerUp(8, 2, 2, 5060); assert.equal(d.pointerUp(9, 3, 3, 5070), null)
  d.pointerDown(10, 1, 1, 6000); d.cancel(); assert.equal(d.pointerUp(10, 1, 1, 6050), null) // cancelled (app hidden)
})
test('enter/exit sources: the button, Mikro, F11 and the panel toggle; Back, taps, Escape and the system only exit', () => {
  for (const s of ['button', 'mikro', 'key', 'panel']) { assert.equal(nextFullscreen(false, s), true); assert.equal(nextFullscreen(true, s), false) }
  for (const s of ['back', 'double-tap', 'two-finger', 'escape', 'system']) { assert.equal(nextFullscreen(true, s), false); assert.equal(nextFullscreen(false, s), false) }
  assert.equal(FS_HINT, 'Double-tap or Back to exit'); assert.equal(FS_HINT_MS, 2000)
})
