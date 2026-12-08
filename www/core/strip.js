(function (root) {
  'use strict'
  // v0.4 touch-strip performance modes ()
  // Morph / Warp / Camera / Time are gestures that spring back to neutral when the finger lifts,
  // like a pitch bend; Parameter is v0.3's alternate value control (soft takeover, no spring).
  // Pure logic, shared by the app and the Node tests.
  const C = typeof module !== 'undefined' ? require('./effects.js') : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const modes = [
    { id: 'morph', name: 'Morph', description: 'Blend the shape into the next one' },
    { id: 'warp', name: 'Warp', description: 'Twist and turbulence through the whole cloud' },
    { id: 'camera', name: 'Camera', description: 'Orbit and/or zoom the camera' },
    { id: 'time', name: 'Time', description: 'Slow time down to a freeze' },
    { id: 'parameter', name: 'Parameter', description: 'Set the selected pad\'s parameter (soft takeover)' }
  ]
  const modeIds = modes.map(m => m.id)
  const gestureIds = ['morph', 'warp', 'camera', 'time']
  const cameraModes = [{ id: 'orbit', name: 'Orbit' }, { id: 'zoom', name: 'Zoom' }, { id: 'both', name: 'Orbit + zoom' }]
  const modeName = id => (modes.find(m => m.id === id) || modes[0]).name
  function nextMode(id, delta = 1) {
    const at = Math.max(0, modeIds.indexOf(id)), n = modeIds.length
    return modeIds[(((at + Math.sign(delta || 1)) % n) + n) % n]
  }
  function defaults() {
    // v0.21.0 (task-1329) hold: 1 = "Slider stays where I leave it" in every mode (no spring-back); absent / 0 = each
    // mode's own spring switch (the default, unchanged; the key is only written once it is on, so an older save and the
    // saved block's shape stay as they were). .
    return { mode: 'morph', springMs: 300, spring: { morph: true, warp: true, camera: true, time: true }, morphTarget: -1, camera: 'orbit' }
  }
  // Shared range table: validated by presets, rendered as a panel slider, MIDI-learnable.
  C.params['strip.springMs'] = [100, 800, 10, 'Strip spring-back (ms)']
  C.params['strip.hold'] = [0, 1, 1, 'Touch strip: the slider stays where I leave it, every mode (1 = on; 0 = each mode\'s spring-back switch)']
  // Validate a saved strip block onto a defaults() copy. legacyParameter = a v0.3 save
  // that had "Touch strip also sets the value" ticked: keep that choice as Parameter mode.
  function normalize(src, legacyParameter = false) {
    const s = defaults()
    if (src && typeof src === 'object') {
      if (modeIds.includes(src.mode)) s.mode = src.mode
      if (Number.isFinite(src.springMs)) s.springMs = clamp(Math.round(src.springMs), 100, 800)
      for (const id of gestureIds) if (typeof src.spring?.[id] === 'boolean') s.spring[id] = src.spring[id]
      if (Number.isInteger(src.morphTarget) && src.morphTarget >= -1 && src.morphTarget < C.shapes.length) s.morphTarget = src.morphTarget
      if (cameraModes.some(m => m.id === src.camera)) s.camera = src.camera
      if (src.hold === true || src.hold === 1) s.hold = 1
    } else if (legacyParameter) s.mode = 'parameter'
    return s
  }
  const easeOutCubic = t => { t = clamp(t, 0, 1); return 1 - Math.pow(1 - t, 3) }
  // The spring-back curve: from `from` to 0 over durMs, eased (fast start, soft landing).
  const springValue = (from, elapsedMs, durMs) => durMs > 0 && elapsedMs < durMs ? from * (1 - easeOutCubic(elapsedMs / durMs)) : 0
  // The gesture: the strip only records the latest finger position (move() is cheap, called
  // per MIDI message); update() runs once per animation frame and glides the amount toward the
  // finger (one-pole, smoothMs) so a touch landing mid-strip never jumps, and springs it back
  // when the finger lifts.
  class StripGesture {
    constructor() { this.reset() }
    reset() { this.touching = false; this.blocked = false; this.target = 0; this.amount = 0; this.springFrom = null; this.springT0 = 0; this.last = null }
    // blocked = this touch was a gesture (Shift + touch = next mode), not a performance.
    touch(blocked = false) { this.touching = true; this.blocked = blocked; if (!blocked && this.springFrom != null) { this.target = this.amount; this.springFrom = null } }
    // A position without a touch message (a generic controller) counts as a touch; it then
    // springs back on the next lift.
    move(norm) { if (this.blocked || !Number.isFinite(norm)) return false; if (!this.touching) this.touch(); this.target = clamp(norm, 0, 1); return true }
    lift(nowMs, spring = true) {
      const wasPerforming = this.touching && !this.blocked
      this.touching = false; this.blocked = false
      if (!wasPerforming) return
      if (spring) { this.springFrom = this.amount; this.springT0 = nowMs; this.target = 0 }
    }
    update(nowMs, springMs = 300, smoothMs = 45) {
      const dt = this.last == null ? 16 : clamp(nowMs - this.last, 0, 250); this.last = nowMs
      if (this.springFrom != null) {
        this.amount = springValue(this.springFrom, nowMs - this.springT0, springMs)
        if (this.amount === 0) this.springFrom = null
        return this.amount
      }
      this.amount += (this.target - this.amount) * (1 - Math.exp(-dt / smoothMs))
      if (Math.abs(this.target - this.amount) < 5e-4) this.amount = this.target
      return this.amount
    }
    get active() { return this.amount > 0 || this.touching }
  }
  // Mode + amount → what the renderer applies. Neutral = { bend 0, warp 0, yaw 0, pitch 0, zoom 0, timeScale 1 }.
  const neutral = () => ({ bend: 0, bendShape: -1, warp: 0, yaw: 0, pitch: 0, zoom: 0, timeScale: 1 })
  function bendShape(current, target, count = C.shapes.length) {
    if (Number.isInteger(target) && target >= 0 && target < count && target !== current) return target
    return (current + 1) % count
  }
  function apply(out, mode, amount, settings, currentShape = 0) {
    amount = clamp(amount || 0, 0, 1)
    if (!(amount > 0)) return out
    if (mode === 'morph') { out.bend = Math.max(out.bend, amount); out.bendShape = bendShape(currentShape, settings.morphTarget) }
    if (mode === 'warp') out.warp += amount
    if (mode === 'camera') {
      if (settings.camera !== 'zoom') { out.yaw += amount * Math.PI; out.pitch += amount * .35 }
      if (settings.camera !== 'orbit') out.zoom += amount
    }
    // Quadratic-ish ease into the freeze, so the slow end has room to play; full = 0.
    if (mode === 'time') out.timeScale *= amount >= .999 ? 0 : Math.pow(1 - amount, 1.6)
    return out
  }
  // Does the strip spring back when the finger lifts in `mode`? (Parameter and Spot never do.)
  const springsBack = (settings, mode) => !(settings && settings.hold >= .5) && mode !== 'parameter' && mode !== 'spot' && !(settings && settings.spring && settings.spring[mode] === false)
  const api = { stripSpringsBack: springsBack, stripModes: modes, stripModeIds: modeIds, stripGestureIds: gestureIds, cameraModes, stripModeName: modeName, nextStripMode: nextMode, stripDefaults: defaults, normalizeStrip: normalize, easeOutCubic, springValue, StripGesture, stripNeutral: neutral, stripApply: apply, stripBendShape: bendShape }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
