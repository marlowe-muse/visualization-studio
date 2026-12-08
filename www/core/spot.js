(function (root) {
  'use strict'
  // 2026-11-28 (v0.16.0, task-1297) Effect spot + Follow hands. .
  //
  // Spot: when on, every effect is weighted by how close it is to a spot on the screen: full strength
  // inside, a smooth falloff to nothing at the radius. The spot is a column through the cloud (it is where
  // he sees it), measured in screen-height units so it is round on any screen. The particle effects are
  // weighted per particle at its resting place in the shape (render/cloud.js UPDATE / DRAW), the
  // screen-space passes (Mirror, Echo, Glitch, trails, bloom) per pixel, with the same formula as here.
  // Follow hands: tracked hands pull (or push) the cloud near them and stir it with their motion.
  // Pure logic, shared by the app and the Node tests.
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./effects.js'), require('./strip.js')) : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const SOURCES = [
    { id: 'touch', name: 'Touch / mouse: drag on the cloud' },
    { id: 'hand', name: 'Camera hands: hand A moves it' },
    { id: 'strip', name: 'Touch strip: left ↔ right' }
  ]
  const SOURCE_IDS = SOURCES.map(s => s.id)
  // Shared range table: validated by presets, a Settings slider each, MIDI-learnable, live-link globals.
  C.params['spot.x'] = [-1, 1, .01, 'Spot left ↔ right']
  C.params['spot.y'] = [-1, 1, .01, 'Spot down ↔ up']
  C.params['spot.radius'] = [.03, 1, .01, 'Spot radius (share of screen height)']
  C.params['spot.softness'] = [0, 1, .01, 'Spot softness (0 = hard edge)']
  C.params['follow.force'] = [-1, 1, .01, 'Follow hands: pull (+) or push (−)']
  C.params['follow.radius'] = [.05, 1, .01, 'Follow hands: reach (share of screen height)']
  C.params['follow.stir'] = [0, 1, .01, 'Follow hands: stir (the hand\'s speed drags the fluid)']
  function spotDefaults() { return { on: false, x: 0, y: 0, radius: .28, softness: .5, source: 'touch', ring: true, ringFs: false, handRadius: true } }
  function followDefaults() { return { on: false, force: .6, radius: .3, stir: .5 } }
  function normalizeSpot(src) {
    const s = spotDefaults()
    if (src && typeof src === 'object') {
      for (const k of ['on', 'ring', 'ringFs', 'handRadius']) if (typeof src[k] === 'boolean') s[k] = src[k]
      if (SOURCE_IDS.includes(src.source)) s.source = src.source
    }
    return s
  }
  function normalizeFollow(src) {
    const s = followDefaults()
    if (src && typeof src === 'object' && typeof src.on === 'boolean') s.on = src.on
    return s
  }
  // The falloff, the same formula as the shaders' spotW(): d = distance from the spot in screen-height
  // units (dx, dy in normalised device coordinates, -1..1; aspect = width / height).
  // 1 inside radius × (1 − softness), smooth to 0 at the radius.
  function spotWeight(dx, dy, aspect, radius, softness) {
    const d = Math.hypot(dx * aspect, dy) * .5, r = Math.max(1e-4, radius), inner = r * (1 - clamp(softness, 0, 1))
    if (d <= inner) return 1
    if (d >= r) return 0
    const t = (d - inner) / Math.max(1e-6, r - inner)
    return 1 - t * t * (3 - 2 * t)
  }
  // The shaders get (on, x, y, radius) + (softness, aspect): packed once per frame.
  function spotUniform(spot, aspect, out) {
    out = out || new Float32Array(8)
    const on = spot && spot.on ? 1 : 0
    out[0] = on; out[1] = on ? spot.x : 0; out[2] = on ? spot.y : 0; out[3] = on ? spot.radius : 1
    out[4] = on ? spot.softness : .5; out[5] = aspect || 1; out[6] = 0; out[7] = 0
    return out
  }
  // A pointer on the canvas → the spot's x, y (normalised device coordinates, y up).
  function spotFromPointer(clientX, clientY, rect) {
    const w = Math.max(1, rect.width), h = Math.max(1, rect.height)
    return { x: clamp((clientX - rect.left) / w * 2 - 1, -1, 1), y: clamp(1 - (clientY - rect.top) / h * 2, -1, 1) }
  }
  // A tracked hand (core/hands.js features: x 0..1 left → right as he sees it, y 0..1 bottom → top).
  function spotFromHand(hand) {
    if (!hand || !Number.isFinite(hand.x) || !Number.isFinite(hand.y)) return null
    return { x: clamp(hand.x * 2 - 1, -1, 1), y: clamp(hand.y * 2 - 1, -1, 1) }
  }
  // The other hand's pinch opening (0 closed .. 1 wide) → the spot radius.
  function radiusFromOpen(open) { return Number.isFinite(open) ? +(.06 + .64 * clamp(open, 0, 1)).toFixed(3) : null }
  // The touch strip in Spot mode: left → right across the screen (it stays where the finger leaves it).
  function spotStripX(norm) { return clamp(norm * 2 - 1, -1, 1) }
  // Where the ring is drawn, in CSS pixels of a w × h canvas: centre, outer radius, inner (full-strength) radius.
  function spotRing(spot, w, h) {
    const r = spot.radius * h
    return { cx: (spot.x + 1) / 2 * w, cy: (1 - spot.y) / 2 * h, r, inner: r * (1 - clamp(spot.softness, 0, 1)) }
  }
  // Keys: Alt+P = Spot on / off, Alt+O = Follow hands on / off (Ctrl+P / Ctrl+O where the browser lets
  // them through, the APK). P and O stay effect keys without a modifier.
  const spotForKey = e => !!e && e.code === 'KeyP' && !!(e.altKey || e.ctrlKey) && !e.metaKey && !e.shiftKey
  const followForKey = e => !!e && e.code === 'KeyO' && !!(e.altKey || e.ctrlKey) && !e.metaKey && !e.shiftKey
  // The touch-strip mode list with Spot added (only while the spot is on, so the five-mode cycle is
  // unchanged when it is off). Spot is a placement, not a gesture: it never springs back.
  const SPOT_STRIP_MODE = { id: 'spot', name: 'Spot', description: 'Move the effect spot left ↔ right (stays where you leave it)' }
  function stripModesWithSpot(spotOn) { return spotOn ? (C.stripModes || []).concat([SPOT_STRIP_MODE]) : (C.stripModes || []).slice() }
  function nextStripModeSpot(id, delta, spotOn) {
    const ids = stripModesWithSpot(spotOn).map(m => m.id), at = Math.max(0, ids.indexOf(id)), n = ids.length
    return ids[(((at + Math.sign(delta || 1)) % n) + n) % n]
  }
  // What the spot does to each kind of effect (the report, the help text and the tests read this).
  const LOCALIZED = {
    particles: 'Banks 1–4 shape and physics effects (Pulse, Wobble, Ripple, Shockwave, Vortex, Scatter, Spikes, Flow, Swarm…), Bank 7 Droplet surface, Bank 8 Groove pose: per particle, at its place in the shape',
    colour: 'Flash, Supernova white, Complement, Strobe, pad colour tints, Fireflies, Shrink / Bloom points: per particle',
    screen: 'Bank 5 Mirror, Echo trails, Bank 6 Glitch, Smear trails and the flash bloom: per pixel, inside the same circle on screen',
    global: 'Colour shift (a lasting hue step), Camera kick (moves the camera), Morph kick (changes the shape), the Groove camera roll and Bank 8 bar colours, and the 💬 Conversation orbs stay whole-screen'
  }
  const api = { SPOT_SOURCES: SOURCES, SPOT_SOURCE_IDS: SOURCE_IDS, SPOT_STRIP_MODE, SPOT_LOCALIZED: LOCALIZED, spotDefaults, followDefaults, normalizeSpot, normalizeFollow, spotWeight, spotUniform, spotFromPointer, spotFromHand, radiusFromOpen, spotStripX, spotRing, spotForKey, followForKey, stripModesWithSpot, nextStripModeSpot }
  if (typeof module !== 'undefined') module.exports = api
  if (root) {
    Object.assign(root.VizCore, api)
    // In the page the strip chip, the legend and the overlay name the Spot strip mode too.
    const name = root.VizCore.stripModeName
    if (name) root.VizCore.stripModeName = id => id === 'spot' ? SPOT_STRIP_MODE.name : name(id)
  }
})(typeof window !== 'undefined' ? window : null)
