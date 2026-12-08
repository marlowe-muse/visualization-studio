(function (root) {
  'use strict'
  // v0.5 full screen / performance mode (). Only the visuals stay; the Mikro,
  // the keyboard and audio keep working. Exit: Back, a double-tap or a two-finger tap, the Lock
  // button on the Mikro (which also enters it), F11 / Escape. A single tap never exits, because
  // it may be a mistaken pad hit. Nothing is remembered: the app always starts windowed.
  // Pure logic, shared by the app and the Node tests.
  const TAP_MS = 300, DOUBLE_MS = 350, DOUBLE_PX = 60, MOVE_PX = 24, TWO_MS = 450
  class TapExit {
    constructor() { this.reset() }
    reset() { this.down = new Map(); this.max = 0; this.t0 = 0; this.moved = false; this.last = null }
    // t in ms. Returns nothing; up() decides.
    pointerDown(id, x, y, t) {
      if (!this.down.size) { this.max = 0; this.t0 = t; this.moved = false }
      this.down.set(id, { x, y }); this.max = Math.max(this.max, this.down.size)
    }
    pointerMove(id, x, y) { const p = this.down.get(id); if (p && Math.hypot(x - p.x, y - p.y) > MOVE_PX) this.moved = true }
    cancel() { this.down.clear(); this.max = 0; this.last = null }
    // Returns 'double-tap' | 'two-finger' | null when the last finger lifts.
    pointerUp(id, x, y, t) {
      const p = this.down.get(id); if (!p) return null
      if (Math.hypot(x - p.x, y - p.y) > MOVE_PX) this.moved = true
      this.down.delete(id)
      if (this.down.size) return null
      const quick = !this.moved && t - this.t0 <= (this.max >= 2 ? TWO_MS : TAP_MS)
      if (this.max === 2 && quick) { this.last = null; return 'two-finger' }
      if (this.max !== 1 || !quick) { this.last = null; return null }
      const prev = this.last
      if (prev && t - prev.t <= DOUBLE_MS && Math.hypot(x - prev.x, y - prev.y) <= DOUBLE_PX) { this.last = null; return 'double-tap' }
      this.last = { t, x, y }; return null
    }
  }
  // Which way a command takes the mode: toggle sources flip it, exit sources only leave it.
  const toggles = ['button', 'mikro', 'key', 'panel']
  function nextFullscreen(active, source) {
    if (toggles.includes(source)) return !active
    return false // back, double-tap, two-finger, escape, system (the browser left fullscreen)
  }
  const FS_HINT = 'Double-tap or Back to exit', FS_HINT_MS = 2000
  const api = { TapExit, nextFullscreen, FS_HINT, FS_HINT_MS, FS_TAP: { TAP_MS, DOUBLE_MS, DOUBLE_PX, MOVE_PX, TWO_MS } }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
