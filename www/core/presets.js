(function (root) {
  'use strict'
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./effects.js'), require('./keymap.js'), require('./midi.js'), require('./kit.js'), require('./strip.js'), require('./sources.js'), require('./hands.js'), require('./body.js'), require('./ball.js'), require('./gate.js'), require('./favourites.js'), require('./lanxi.js'), require('./spot.js'), require('./ferro.js'), require('./ferro-sim.js')) : root.VizCore
  const copy = value => JSON.parse(JSON.stringify(value))
  const getPath = (o, path) => path.split('.').reduce((v, k) => v?.[k], o)
  function setPath(o, path, value) { const keys = path.split('.'); const last = keys.pop(); const parent = keys.reduce((v, k) => v[k], o); parent[last] = value }
  function defaults(phone = false) {
    const kit = C.defaultKit(), padMap = C.padOrder.slice()
    kit.pads.forEach((p, i) => { padMap[i] = p.effect })
    return {
      schema: 4, shape: 0, particles: phone ? 65536 : 131072, morphTime: 2, globalIntensity: .8, decayScale: 1, hueOffset: 0,
      motions: Object.fromEntries(Object.keys(C.motions).map(id => [id, { on: id === 'rotate' || id === 'swirl', speed: 1 }])),
      look: { hue: .05, hueDrift: .08, saturation: .9, pointSize: 1, brightness: 1, trails: .5, bloom: .9, pull: 1, palette: 'Spectrum' },
      effects: Object.fromEntries(C.effects.map(e => [e.id, { enabled: true, amount: 1, favourite: false, sync: 0, syncIntensity: .8, tune: C.tuneDefaults(e) }])),
      keymap: C.defaultKeymap(), padMap,
      // 2026-11-02 effect banks: bank 1 = keymap above; bank 2+ (Spikes) have their own key maps.
      bank: 1, bankKeymaps: Object.fromEntries(C.banks.filter(b => b.id !== 1).map(b => [b.id, C.defaultKeymap(b.id)])),
      // 2026-11-03 gate mode: off = Trigger mode (the one-shot envelope, as before).
      gate: C.normalizeGate(null),
      // 2026-11-03 favourites while playing: the last effect the player played (the favourite key
      // stars it) and the log of every star / unstar with the effect's settings at that moment.
      lastPlayed: null, favouritesLog: [],
      // 2026-11-04 🎤 Listen: the mic drives the droplet. listen is never restored on load (the
      // browser needs a tap and a permission), only the sensitivity is.
      audio: { listen: false, gain: 1 },
      // 2026-11-09 Bank 8 · Groove: the idle beat and the bank's own colours (only while Bank 8 is selected).
      groove: { ambient: .6, look: .85 },
      // 2026-11-09 AUTO VJ (core/auto.js). on is never restored on load: the app always starts with
      // auto off (like 🎤 Listen); the other settings are saved.
      auto: { on: false, energy: .6, variety: .5, favourites: .6, returnBars: 2, flash: false },
      metronome: { bpm: 120, on: false, fires: false, effect: 'pulse', intensity: .8, click: false },
      pads: { visible: false, count: 16, position: false }, midi: C.mikroDefaults(), kit, strip: C.stripDefaults(), camera: C.cameraDefaults(), body: C.bodyDefaults(), ball: C.ballDefaults(),
      // 2026-11-04 LAN-XI input: per channel the effect (auto = pad N of the bank) and level mapping.
      lanxi: C.lanxiDefaults(),
      // 2026-11-28 (v0.16.0) Effect spot + Follow hands (core/spot.js): both off by default.
      spot: C.spotDefaults(), follow: C.followDefaults(),
      // 2026-11-28 (v0.17.0) Ferrofluid mode (core/ferro.js): off by default.
      ferro: C.ferroDefaults(),
      // 2026-11-28 (v0.18.0) Ferro Sim (core/ferro-sim.js): the GPU particle fluid; off by default.
      fsim: C.fsimDefaults(),
      ui: { favourites: false, fps: false, fsOverlay: true }
    }
  }
  function normalize(input, phone = false) {
    const s = defaults(phone), src = input && typeof input === 'object' ? (input.state || input) : {}
    // Kit structure first (each pad's sound and effect), so the range loop below
    // validates the pad's numbers and its chosen parameter is checked against its effect.
    const kit = src.kit && typeof src.kit === 'object' ? src.kit : null
    if (kit) {
      if (typeof kit.on === 'boolean') s.kit.on = kit.on
      if (Number.isInteger(kit.selected) && kit.selected >= 0 && kit.selected < C.KIT_PADS) s.kit.selected = kit.selected
      if (Array.isArray(kit.pads)) kit.pads.slice(0, C.KIT_PADS).forEach((p, i) => {
        if (!p || typeof p !== 'object') return
        const pad = s.kit.pads[i]
        if (C.soundIds.includes(p.sound)) pad.sound = p.sound
        if (C.effectIds.includes(p.effect) && p.effect !== pad.effect) Object.assign(pad, C.padDefaults(pad.sound, p.effect))
      })
    }
    // v0.4 strip modes. A v0.3 save with "Touch strip also sets the value" ticked keeps the
    // strip as a value control (Parameter mode); any other old save gets Morph, the new default.
    s.strip = C.normalizeStrip(src.strip, src.midi?.stripControl === true)
    // v0.6 camera hands (older saves get the defaults: right-hand pinch fires, left height = speed).
    s.camera = C.normalizeCamera(src.camera)
    // v0.7 body tracking (older saves get the default body preset and calibration).
    s.body = C.normalizeBody(src.body)
    // v0.8 squishy ball (older saves get the defaults: stretch warps, tilt orbits, snap fires).
    s.ball = C.normalizeBall(src.ball)
    s.gate = C.normalizeGate(src.gate)
    s.lanxi = C.normalizeLanxi(src.lanxi)
    s.spot = C.normalizeSpot(src.spot); s.follow = C.normalizeFollow(src.follow)
    s.ferro = C.normalizeFerro(src.ferro)
    s.fsim = C.normalizeFsim(src.fsim)
    if (src.strip?.mode === 'spot' && s.spot.on) s.strip.mode = 'spot'   // the Spot strip mode exists only while the spot is on
    s.lastPlayed = C.normalizeLastPlayed(src.lastPlayed)
    s.favouritesLog = C.normalizeFavouritesLog(src.favouritesLog)
    for (const path of Object.keys(C.params)) {
      const n = getPath(src, path), r = C.params[path]
      if (Number.isFinite(n)) setPath(s, path, Math.max(r[0], Math.min(r[1], n)))
    }
    if (Number.isInteger(src.shape) && src.shape >= 0 && src.shape < C.shapes.length) s.shape = src.shape
    if ([16384, 32768, 65536, 131072].includes(src.particles)) s.particles = src.particles
    if (Number.isFinite(src.hueOffset)) s.hueOffset = ((src.hueOffset % 1) + 1) % 1
    for (const id of Object.keys(C.motions)) if (typeof src.motions?.[id]?.on === 'boolean') s.motions[id].on = src.motions[id].on
    for (const id of C.effectIds) for (const k of ['enabled', 'favourite']) if (typeof src.effects?.[id]?.[k] === 'boolean') s.effects[id][k] = src.effects[id][k]
    if (kit && Array.isArray(kit.pads)) kit.pads.slice(0, C.KIT_PADS).forEach((p, i) => { if (C.padParamKeys(s.kit.pads[i]).includes(p?.param)) s.kit.pads[i].param = p.param })
    if (C.palettes.includes(src.look?.palette)) s.look.palette = src.look.palette
    if (src.keymap && typeof src.keymap === 'object') {
      for (const code of Object.keys(src.keymap)) {
        const b = src.keymap[code]
        if (C.isEffectCode(code) && C.effectIds.includes(b?.id)) s.keymap[code] = { id: b.id, intensity: Number.isFinite(b.intensity) ? Math.max(0, Math.min(1, b.intensity)) : 1 }
      }
    }
    // Effect banks (additive, schema unchanged: older saves open on bank 1 with default maps).
    if (C.bankIds().includes(src.bank)) s.bank = src.bank   // (the Ferro Sim pad banks 9 / 10 are not saved: the sim brings Ferro pull back on load, v0.19.0)
    if (src.bankKeymaps && typeof src.bankKeymaps === 'object') for (const b of C.bankIds()) {
      const m = src.bankKeymaps[b]; if (b === 1 || !m || typeof m !== 'object') continue
      for (const code of Object.keys(m)) { const x = m[code]; if (C.isEffectCode(code) && C.effectIds.includes(x?.id)) s.bankKeymaps[b][code] = { id: x.id, intensity: Number.isFinite(x.intensity) ? Math.max(0, Math.min(1, x.intensity)) : 1 } }
    }
    if (Array.isArray(src.padMap)) src.padMap.slice(0, 24).forEach((id, i) => { if (C.effectIds.includes(id)) s.padMap[i] = id })
    // Pads 1–16 are the kit; padMap keeps only the extra on-screen pads 17–24 independent.
    s.kit.pads.forEach((p, i) => { s.padMap[i] = p.effect })
    for (const path of ['metronome.on', 'metronome.fires', 'metronome.click', 'pads.visible', 'pads.position', 'ui.favourites', 'ui.fps', 'ui.fsOverlay', 'auto.flash']) if (typeof getPath(src, path) === 'boolean') setPath(s, path, getPath(src, path))
    if (C.effectIds.includes(src.metronome?.effect)) s.metronome.effect = src.metronome.effect
    if ([16, 24].includes(src.pads?.count)) s.pads.count = src.pads.count
    const m = src.midi
    if (m) {
      // A saved empty CC table means the user deliberately unbound all knobs.
      if (m.cc && typeof m.cc === 'object') s.midi.cc = {}
      if (typeof m.preset === 'boolean') s.midi.preset = m.preset
      if (typeof m.effectControl === 'boolean') s.midi.effectControl = m.effectControl
      // v0.3's midi.stripControl became state.strip.mode in v0.4 (migrated above, not kept).
      if (Number.isInteger(m.baseNote)) s.midi.baseNote = Math.max(0, Math.min(112, m.baseNote))
      if (['linear', 'soft', 'hard'].includes(m.curve)) s.midi.curve = m.curve
      for (const cc of Object.keys(m.cc || {})) {
        const b = m.cc[cc]
        if (/^\d+$/.test(cc) && +cc < 128 && Object.prototype.hasOwnProperty.call(C.params, b?.param)) s.midi.cc[cc] = { param: b.param, relative: !!b.relative }
      }
      // v0.1 saved the Mikro preset's CC 14 → intensity and CC 16 → hue as bindings.
      // Drop exactly those so the encoder and strip reach the selected effect (v0.2).
      if (!(src.schema >= 2) && !(input?.schema >= 2)) for (const cc of [14, 16]) {
        const old = C.defaultCc(cc, true), b = s.midi.cc[cc]
        if (b && b.param === old.param && b.relative === old.relative) delete s.midi.cc[cc]
      }
      for (const n of Object.keys(m.notes || {})) if (/^\d+$/.test(n) && +n < 128 && C.effectIds.includes(m.notes[n])) s.midi.notes[n] = m.notes[n]
    }
    return s
  }
  function serialize(state) { return JSON.stringify({ app: 'Visualizer Lab', schema: 4, state: normalize(state) }, null, 2) }
  function parsePreset(json, phone = false) {
    const value = JSON.parse(json)
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected a preset object')
    return normalize(value, phone)
  }
  const api = { defaults, normalize, serialize, parsePreset, getPath, setPath, copy }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
