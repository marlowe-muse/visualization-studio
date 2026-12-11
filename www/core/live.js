(function (root) {
  'use strict'
  // v0.8 live link (2026-11-02): the pure half of Eco tuning an open lab page over the bridge.
  // The catalogue the page reports (every effect and lab setting Eco may set, with ranges and
  // the current values), the plan that turns one `set` into state paths, and the tempo-sync
  // clock that fires an effect every N beats. ui/live.js does the network and the pill.
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./effects.js'), require('./keymap.js'), require('./kit.js'), require('./presets.js'), require('./favourites.js'), require('./spot.js'), require('./ferro.js'), require('./ferro-sim.js')) : root.VizCore
  const r3 = v => Math.round(v * 1000) / 1000
  // Effect-level settings Eco may set. `pad` = a kit-pad key: written to every kit pad that
  // drives the effect (so keys and pads feel the same), or to the effect's own tune when none does.
  const EFFECT_PARAMS = [
    { key: 'speed', pad: 'speed', aliases: ['rate', 'tempo ×'], help: 'How fast it plays out and in (× normal)' },
    { key: 'intensity', pad: 'amount', aliases: ['gain', 'strength', 'power'], help: 'How big each hit is' },
    { key: 'size', pad: 'size', sizedOnly: true, aliases: ['scale', 'radius'], help: 'Spatial size (Shockwave, Ripple, Glitch, Vortex, Wobble)' },
    { key: 'colour', pad: 'colour', aliases: ['color', 'hue', 'tint'], help: '0 = palette; above 0 tints each hit toward that hue' },
    { key: 'hold', pad: 'sustain', aliases: ['sustain', 'hold level'], help: 'Level held while a key/pad is held down' },
    { key: 'level', pad: 'level', padOnly: true, aliases: ['drum level', 'drum', 'volume'], help: "The pad's drum loudness" },
    { key: 'amount', path: 'amount', name: 'Amount (mix)', aliases: ['mix', 'effect amount'], help: 'Overall amount of this effect in the mix (Settings → effects)' },
    { key: 'sync', path: 'sync', name: 'Sync (beats per cycle)', min: 0, max: 16, unit: 'beats', aliases: ['beats', 'loop', 'cycle', 'tempo sync', 'beats per cycle'], help: 'Fire every N beats, locked to the lab BPM (0 = off). 1 = out and in on every beat' },
    { key: 'syncIntensity', path: 'syncIntensity', name: 'Sync intensity', aliases: ['sync intensity', 'loop intensity'], help: 'Intensity of each synced hit (0–1)' },
    { key: 'enabled', path: 'enabled', type: 'bool', aliases: ['on'], help: 'Effect on/off' },
    // 2026-11-03: Eco can star / unstar an effect (logged in favouritesLog like the player’s own stars).
    { key: 'favourite', path: 'favourite', type: 'bool', name: 'Favourite (★)', aliases: ['favorite', 'fav', 'star', 'starred'], help: "the player’s favourite (★). Starring logs the effect's current settings in favouritesLog" }
  ]
  const GLOBAL_ALIASES = { 'metronome.bpm': ['bpm', 'tempo'], globalIntensity: ['intensity', 'master intensity'], 'metronome.intensity': ['beat intensity'], 'look.pointSize': ['point size'], 'look.trails': ['trails'], 'look.bloom': ['bloom'], 'look.brightness': ['brightness'], 'look.hue': ['hue'], 'look.saturation': ['saturation'], decayScale: ['decay'], morphTime: ['morph time'], 'audio.gain': ['mic gain', 'mic sensitivity', 'sensitivity', 'listen gain'], 'kit.volume': ['drum volume', 'volume'], 'gate.attackMs': ['attack', 'gate attack', 'attack ms'], 'gate.releaseMs': ['release', 'gate release', 'release ms'], 'groove.ambient': ['groove', 'idle groove', 'idle beat', 'ambient groove'], 'groove.look': ['groove look', 'groove colours', 'groove colors', 'groove palette'], 'auto.energy': ['auto energy', 'energy', 'vj energy'], 'auto.variety': ['auto variety', 'variety', 'vj variety'], 'auto.favourites': ['auto favourites', 'auto favorites', 'favourites weight', 'favorites weight'], 'auto.returnBars': ['auto return bars', 'return bars', 'quiet bars', 'hand back bars'], 'spot.x': ['spot x', 'spot left right', 'spot horizontal'], 'spot.y': ['spot y', 'spot up down', 'spot vertical', 'spot height'], 'spot.radius': ['spot radius', 'spot size'], 'spot.softness': ['spot softness', 'spot edge', 'spot falloff'], 'follow.force': ['follow force', 'follow pull', 'pull', 'push'], 'follow.radius': ['follow radius', 'follow reach', 'reach'], 'follow.stir': ['follow stir', 'stir'] }
  const palettes = C.palettes
  const padsFor = (state, id) => state.kit.pads.map((p, i) => p.effect === id ? i : -1).filter(i => i >= 0)
  function effectSpecs(id, state) {
    const pads = padsFor(state, id), sized = C.sizedEffects.includes(id), cfg = state.effects[id]
    return EFFECT_PARAMS.filter(p => !(p.sizedOnly && !sized) && !(p.padOnly && !pads.length)).map(p => {
      const out = { key: p.key, aliases: p.aliases, help: p.help, type: p.type || 'number' }
      if (p.pad) {
        const d = C.effectParams[p.pad]; out.name = d.name; out.min = d.min; out.max = d.max; if (d.unit) out.unit = d.unit
        out.value = r3(pads.length ? state.kit.pads[pads[0]][p.pad] : cfg.tune?.[p.pad] ?? d.def(C.effects.find(e => e.id === id)))
      } else if (p.type === 'bool') { out.name = p.name || 'Enabled'; out.value = !!cfg[p.path] } else {
        const spec = C.params['effects.' + id + '.' + p.path]; out.name = p.name; out.min = spec[0]; out.max = spec[1]; out.value = r3(cfg[p.path])
        if (p.unit) out.unit = p.unit
      }
      return out
    })
  }
  function globalSpecs(state) {
    const list = Object.keys(C.params).filter(p => !/^(effects\.|kit\.pads\.)/.test(p)).map(path => {
      const s = C.params[path]
      return { key: path, name: s[3], min: s[0], max: s[1], step: s[2], value: r3(C.getPath(state, path)), aliases: GLOBAL_ALIASES[path] || [] }
    })
    list.push({ key: 'metronome.on', name: 'Metronome running', type: 'bool', value: state.metronome.on, aliases: ['metronome', 'click track'] })
    list.push({ key: 'metronome.fires', name: 'Metronome fires an effect', type: 'bool', value: state.metronome.fires })
    list.push({ key: 'metronome.effect', name: 'Metronome effect', type: 'enum', options: C.effectIds.slice(), value: state.metronome.effect })
    list.push({ key: 'shape', name: 'Shape', type: 'enum', options: C.shapes.slice(), value: C.shapes[state.shape] })
    list.push({ key: 'bank', name: 'Effect bank (' + C.banks.map(b => b.id + ' ' + b.name).join(', ') + ')', type: 'number', min: 1, max: C.banks.length, step: 1, value: state.bank || 1, aliases: ['effect bank', 'key bank'] })
    // 2026-11-03 gate mode: every held key / pad is a synth key (attack / hold / release in ms).
    list.push({ key: 'gate.on', name: 'Gate mode (held keys and pads pop out and back in; off = Trigger mode)', type: 'bool', value: !!state.gate?.on, aliases: ['gate', 'gate mode', 'gated'] })
    list.push({ key: 'gate.quantize', name: 'Gate quantize (snap the attack to the nearest 1/16 at the lab BPM)', type: 'bool', value: !!state.gate?.quantize, aliases: ['quantize', 'gate quantize', 'snap to grid'] })
    // 2026-11-04 🎤 Listen: the room's sound (the mic) moves the droplet. Turning it on asks the
    // browser for the microphone, so it needs the https page (or the APK) and the player’s OK once.
    list.push({ key: 'audio.listen', name: '🎤 Listen: the mic drives the droplet (bass jiggles, mids/highs ripple, onsets strike)', type: 'bool', value: !!state.audio?.listen, aliases: ['listen', 'mic', 'microphone', 'audio input', 'audio listen'] })
    // 2026-11-09 AUTO VJ (core/auto.js): the lab plays itself, locked to the BPM and the bar; any key or
    // pad the player plays takes over at once. auto.flash lets strobes and the Glitch bank in (off by default).
    list.push({ key: 'auto.on', name: 'AUTO VJ: the lab plays itself in phrases at the lab BPM (anything the player plays takes over at once; it steps back up after auto.returnBars quiet bars)', type: 'bool', value: !!state.auto?.on, aliases: ['auto', 'auto mode', 'auto vj', 'vj auto', 'autopilot', 'auto pilot'] })
    list.push({ key: 'auto.flash', name: 'AUTO VJ may use strobes, flicker and the Glitch bank (off = no strobing, bright flashes rationed)', type: 'bool', value: !!state.auto?.flash, aliases: ['auto flash', 'auto strobe', 'auto strobes', 'allow flashing', 'allow strobes'] })
    // 2026-11-28 (v0.16.0) Effect spot + Follow hands (core/spot.js). spot.x / spot.y / spot.radius /
    // spot.softness and follow.force / follow.radius / follow.stir are numeric params (above).
    list.push({ key: 'spot.on', name: 'Effect spot: effects only show inside a spot (spot.x / spot.y = where, -1 … 1 across / up the screen; spot.radius = share of the screen height; spot.softness = how soft the edge is)', type: 'bool', value: !!state.spot?.on, aliases: ['spot', 'effect spot', 'localize', 'localise', 'local effects'] })
    list.push({ key: 'spot.source', name: 'What moves the spot: touch = drag on the cloud, hand = camera hand A (hand B\'s pinch opening = radius), strip = the touch strip', type: 'enum', options: C.SPOT_SOURCE_IDS.slice(), value: state.spot?.source || 'touch', aliases: ['spot source', 'spot control', 'spot input'] })
    list.push({ key: 'spot.ring', name: 'Show the spot ring', type: 'bool', value: state.spot?.ring !== false, aliases: ['spot ring', 'ring'] })
    list.push({ key: 'spot.ringFs', name: 'Show the spot ring in full screen', type: 'bool', value: !!state.spot?.ringFs, aliases: ['spot ring full screen', 'ring in full screen'] })
    // 2026-11-28 (v0.17.0) Ferrofluid mode (core/ferro.js); its numbers (ferro.magnetX …) are numeric params above.
    list.push({ key: 'ferro.on', name: 'Ferrofluid mode: the cloud becomes a fluid in a backlit round window that a magnet pulls (ferro.magnetX / Y = where, -1 … 1)', type: 'bool', value: !!state.ferro?.on, aliases: ['ferro', 'ferrofluid', 'ferro fluid', 'magnet mode'] })
    list.push({ key: 'ferro.preset', name: 'Ferrofluid preset (each built from one model\'s description of the reference video)', type: 'enum', options: C.ferroPresetIds(), value: state.ferro?.preset || 'I', aliases: ['ferro preset', 'ferrofluid preset'] })
    list.push({ key: 'ferro.trigger', name: 'What pulses the magnet: beat = every ferro.every beats at the lab BPM, audio = 🎤 bass hits, hits = only A / kick pads / ⚡', type: 'enum', options: C.FERRO_TRIGGER_IDS.slice(), value: state.ferro?.trigger || 'beat', aliases: ['ferro trigger', 'pulse trigger'] })
    list.push({ key: 'ferro.source', name: 'What moves the magnet: touch = drag on the window, hand = a camera hand, strip = the touch strip round the rim', type: 'enum', options: C.FERRO_SOURCE_IDS.slice(), value: state.ferro?.source || 'touch', aliases: ['magnet source', 'magnet control'] })
    list.push({ key: 'ferro.backlit', name: 'Ferrofluid backlit look (lit window, black glossy fluid); off = the lab\'s palettes', type: 'bool', value: state.ferro?.backlit !== false, aliases: ['backlit', 'backlight'] })
    // 2026-11-28 (v0.18.0) Ferro Sim (core/ferro-sim.js); its numbers (fsim.density …) are numeric params above.
    list.push({ key: 'fsim.on', name: 'Ferro Sim: a real particle simulation of a dense fluid floating in a lighter one; magnets and other forces push it (turns Ferrofluid mode on)', type: 'bool', value: !!(state.ferro?.on && state.fsim?.on), aliases: ['ferro sim', 'fluid sim', 'ferrofluid simulation', 'particle fluid'] })
    list.push({ key: 'fsim.engine', name: 'Ferro Sim version: classic = GPU particle fluid, globs = Liquid Globs 3D (smooth glossy 3D lava-lamp droplets & necks)', type: 'enum', options: C.FSIM_ENGINE_IDS.slice(), value: state.fsim?.engine || 'classic', aliases: ['sim version', 'ferro version', 'lava lamp', 'globs', 'liquid globs', 'droplets'] })
    list.push({ key: 'fsim.count', name: 'Ferro Sim: simulated particles', type: 'enum', options: C.FSIM_COUNTS.slice(), value: state.fsim?.count || 32768, aliases: ['sim particles', 'fluid particles'] })
    list.push({ key: 'fsim.pulse2', name: 'Ferro Sim: pulse the second magnet now (true = one pulse)', type: 'bool', value: false, aliases: ['second magnet', 'pulse magnet two'] })
    list.push({ key: 'fsim.shakeNow', name: 'Ferro Sim: shake the cell now (true = one jolt)', type: 'bool', value: false, aliases: ['shake', 'shake it'] })
    list.push({ key: 'fsim.flip', name: 'Ferro Sim: flip gravity (true = flip; again = back)', type: 'bool', value: false, aliases: ['flip gravity', 'gravity flip', 'upside down'] })
    // 2026-11-28 (v0.19.0, task-1313) Ferro Sim pull spots and the five Ferro FX (fsim.speed / fsim.padHold are numeric params above).
    // v0.20.0 (task-1315) the container and its obstacle layout
    list.push({ key: 'fsim.container', name: 'Ferro Sim container: round = the round window, big = a rounded rectangle filling the screen, obstacles = big with shapes inside (fsim.obstacles)', type: 'enum', options: C.FSIM_CONTAINER_IDS.slice(), value: state.fsim?.container || 'round', aliases: ['container', 'fluid container', 'tank shape'] })
    list.push({ key: 'fsim.obstacles', name: 'Ferro Sim obstacle layout (container obstacles): pegs, bars or mixed (a circle, a triangle, a square)', type: 'enum', options: C.FSIM_OBSTACLE_IDS.slice(), value: state.fsim?.obstacles || 'pegs', aliases: ['obstacles', 'obstacle layout'] })
    list.push({ key: 'fsim.bank', name: 'Ferro Sim pad bank: pull = Bank 9 · Ferro pull (the 16 pads pull at 16 spots), fx = Bank 10 · Ferro FX (Push, Spikes, Split, Orbit, Let go …); chosen by itself when the sim turns on', type: 'enum', options: ['pull', 'fx'], value: state.bank === 10 ? 'fx' : 'pull', aliases: ['ferro bank', 'ferro pull', 'ferro fx'] })
    list.push({ key: 'fsim.spot', name: 'Ferro Sim: pull at Ferro pull spot 1–16 once (a tap that pulls for fsim.padHold s; 1 = bottom-left … 16 = top-right, like the pads)', type: 'number', min: 0, max: 16, step: 1, value: 0, aliases: ['pull spot', 'tap spot', 'pull pad', 'hit spot'] })
    list.push({ key: 'fsim.spotHold', name: 'Ferro Sim: hold a pull at spot 1–16 until fsim.spotRelease (0 = release every spot Eco holds)', type: 'number', min: 0, max: 16, step: 1, value: 0, aliases: ['hold spot', 'hold pull'] })
    list.push({ key: 'fsim.spotRelease', name: 'Ferro Sim: release the held pull at spot 1–16', type: 'number', min: 1, max: 16, step: 1, value: 1, aliases: ['release spot', 'let go of spot'] })
    list.push({ key: 'fsim.tugX', name: 'Ferro Sim: pull at a free place: x (-1 … 1 across the window; send with fsim.tugY; fsim.tugHold = keep pulling)', type: 'number', min: -1, max: 1, step: .01, value: 0, aliases: ['tug x', 'pull x'] })
    list.push({ key: 'fsim.tugY', name: 'Ferro Sim: pull at a free place: y (-1 … 1 up the window)', type: 'number', min: -1, max: 1, step: .01, value: 0, aliases: ['tug y', 'pull y'] })
    // v0.21.0 (task-1329) a held Let go () and the quality level
    list.push({ key: 'fsim.letGoHold', name: 'Ferro Sim: hold Let go (true = every magnet, finger and force stays dropped until false; then it relaxes back to one blob)', type: 'bool', value: false, aliases: ['hold let go', 'keep it let go', 'let go and hold'] })
    list.push({ key: 'fsim.quality', name: 'Ferro Sim quality: auto (steps down by itself when frames stay slow), high (as set), medium, low (for a slow computer or software rendering)', type: 'enum', options: C.FSIM_QUALITY_IDS.slice(), value: state.fsim?.quality || 'auto', aliases: ['quality', 'sim quality', 'performance', 'make it faster', 'it is slow'] })
    list.push({ key: 'fsim.tugHold', name: 'Ferro Sim: the fsim.tugX / tugY pull is held (until fsim.spotHold = 0) instead of a tap', type: 'bool', value: false, aliases: ['tug hold'] })
    for (const [k, name, al] of [['push', 'Push: shove the fluid away from the window centre (or the finger that is down)', ['push it', 'repel']], ['spikesNow', 'Spikes: the whole surface bristles for a moment', ['spikes', 'bristle']], ['splitLR', 'Split left / right: two magnets tear the blob in two', ['split', 'split left right', 'tear it']], ['splitUD', 'Split up / down', ['split up down']], ['orbitCW', 'Orbit clockwise: a magnet drags the fluid once round the window (one bar)', ['orbit', 'orbit clockwise', 'spin it round']], ['orbitCCW', 'Orbit counter-clockwise', ['orbit counter clockwise', 'orbit anticlockwise']], ['squeeze', 'Squeeze: push in from all four edges', ['squeeze', 'push from the edges']], ['letGo', 'Let go: every magnet and held force drops; it relaxes back to one blob', ['let go', 'release all', 'drop it', 'relax']]])
      list.push({ key: 'fsim.' + k, name: 'Ferro Sim: ' + name + ' (true = now)', type: 'bool', value: false, aliases: al })
    list.push({ key: 'ferro.fire', name: 'Pulse the magnet now (true = one pulse)', type: 'bool', value: false, aliases: ['pulse the magnet', 'magnet pulse', 'ferro pulse'] })
    list.push({ key: 'spot.handRadius', name: 'Hand B\'s pinch opening sets the spot radius (spot.source = hand)', type: 'bool', value: state.spot?.handRadius !== false, aliases: ['hand radius'] })
    list.push({ key: 'follow.on', name: 'Follow hands: with Camera hands on, the cloud is pulled toward (follow.force > 0) or pushed from (< 0) the hands and stirred by their motion', type: 'bool', value: !!state.follow?.on, aliases: ['follow', 'follow hands', 'fluid follows hands', 'hands move the fluid'] })
    list.push({ key: 'look.palette', name: 'Palette', type: 'enum', options: palettes, value: state.look.palette, aliases: ['palette'] })
    for (const id of Object.keys(C.motions)) list.push({ key: 'motions.' + id + '.on', name: C.motions[id] + ' on', type: 'bool', value: state.motions[id].on })
    return list
  }
  function buildCatalogue(state, version) {
    return {
      version: version || '', page: typeof location !== 'undefined' ? location.href : '',
      bank: state.bank || 1, banks: C.banks.map(b => ({ id: b.id, name: b.name })),
      effects: C.effects.map(e => ({ id: e.id, name: e.name, bank: e.bank, favourite: !!state.effects[e.id]?.favourite, description: e.description, pads: padsFor(state, e.id).map(i => i + 1), params: effectSpecs(e.id, state) })),
      global: globalSpecs(state),
      // 2026-11-03 favourites for Eco: the starred ids, the last effect played, and the log of
      // every star / unstar with the effect's settings then ("make more like my favourites").
      favourites: C.favouriteIds(state),
      lastPlayed: lastPlayedInfo(state),
      favouritesLog: (state.favouritesLog || []).slice(-C.FAV_LOG_MAX)
    }
  }
  function lastPlayedInfo(state) {
    const lp = state.lastPlayed, e = lp && C.effects.find(x => x.id === lp.id)
    return e ? { id: e.id, name: e.name, bank: e.bank || 1, favourite: !!state.effects[e.id]?.favourite, at: lp.at || '', source: lp.source || '' } : null
  }
  // One favourites-log entry: the effect, on/off, who did it, its live-link values (speed,
  // intensity, size, colour, hold, sync…) and the lab around it (shape, palette, BPM, gate).
  function favouriteLogEntry(state, id, on, by, at) {
    const e = C.effects.find(x => x.id === id); if (!e) return null
    const params = {}
    for (const p of effectSpecs(id, state)) if (p.key !== 'favourite' && p.key !== 'enabled' && (typeof p.value === 'number' || typeof p.value === 'boolean')) params[p.key] = p.value
    return {
      id, name: e.name, bank: e.bank || 1, on: !!on, by: by || '', at: at || new Date().toISOString(), params,
      lab: { shape: C.shapes[state.shape], palette: state.look.palette, bpm: state.metronome.bpm, hue: r3(state.look.hue), globalIntensity: r3(state.globalIntensity), gate: !!state.gate?.on }
    }
  }
  const normKey = s => String(s ?? '').toLowerCase().replace(/[\s_\-·]+/g, '')
  function findSpec(specs, key) { const k = normKey(key); return specs.find(p => normKey(p.key) === k || normKey(p.name) === k || (p.aliases || []).some(a => normKey(a) === k)) }
  function findEffect(ref) { const r = normKey(ref); return C.effects.find(e => normKey(e.id) === r || normKey(e.name) === r) }
  const clampNum = (v, spec) => { let n = Number(v); if (!Number.isFinite(n)) return null; if (Number.isFinite(spec.min)) n = Math.max(spec.min, n); if (Number.isFinite(spec.max)) n = Math.min(spec.max, n); return n }
  // One `set` → [{path, value}] on the lab state, plus the applied params (canonical keys) and
  // what it refused. Re-validates on the page: the bridge may be ahead of or behind this build.
  function planSet(state, effectRef, params) {
    const ops = [], applied = {}, errors = []
    const global = ['global', 'lab', 'tempo', 'all', 'app'].includes(normKey(effectRef))
    const effect = global ? null : findEffect(effectRef)
    if (!global && !effect) return { ops, applied, errors: ['unknown effect ' + effectRef], effect: null, name: String(effectRef) }
    const specs = global ? globalSpecs(state) : effectSpecs(effect.id, state)
    for (const [key, raw] of Object.entries(params || {})) {
      const spec = findSpec(specs, key)
      if (!spec) { errors.push('unknown parameter ' + key); continue }
      let value
      if (spec.type === 'bool') value = raw === true || raw === 'true' || raw === 1 || raw === 'on'
      else if (spec.type === 'enum') { value = spec.options.find(o => normKey(o) === normKey(raw)) ?? (Number.isInteger(raw) ? spec.options[raw] : undefined); if (value === undefined) { errors.push(spec.key + ' must be one of ' + spec.options.join(', ')); continue } }
      else { value = clampNum(raw, spec); if (value == null) { errors.push(spec.key + ' must be a number'); continue } }
      applied[spec.key] = value
      if (global) { ops.push({ path: spec.key, value: spec.key === 'shape' ? C.shapes.indexOf(value) : spec.key === 'bank' ? Math.round(value) : value }); continue }
      const def = EFFECT_PARAMS.find(p => p.key === spec.key)
      if (def.pad) {
        const pads = padsFor(state, effect.id)
        if (pads.length) pads.forEach(i => ops.push({ path: 'kit.pads.' + i + '.' + def.pad, value }))
        if (def.pad !== 'level') ops.push({ path: 'effects.' + effect.id + '.tune.' + def.pad, value })
      } else ops.push({ path: 'effects.' + effect.id + '.' + def.path, value })
    }
    return { ops, applied, errors, effect: global ? 'global' : effect.id, name: global ? 'Lab' : effect.name }
  }
  const fmt = (key, v) => typeof v === 'boolean' ? (v ? 'on' : 'off') : typeof v === 'string' ? v
    : key === 'sync' ? (v ? (v === 1 ? 'every beat' : 'every ' + r3(v) + ' beats') : 'off')
    : /speed|size/.test(key) ? r3(v) + '×' : key === 'metronome.bpm' ? Math.round(v) + ' BPM' : String(r3(v))
  const label = key => key.replace(/^metronome\.bpm$/, 'tempo').replace(/^(look|metronome|motions)\./, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase()
  function describe(name, applied) { return name + ' · ' + Object.entries(applied).map(([k, v]) => label(k) + ' ' + fmt(k, v)).join(' · ') }
  // Tempo sync: beat position follows the metronome while it runs (so synced effects land on
  // its beats), and free-runs at the BPM otherwise. due() is true once per new cycle.
  class SyncClock {
    constructor() { this.pos = 0; this.last = null; this.cycles = Object.create(null) }
    step(t, bpm, metroOn, metroStart) {
      if (metroOn) this.pos = Math.max(0, t - metroStart) * bpm / 60
      else if (this.last != null) this.pos += Math.max(0, Math.min(.25, t - this.last)) * bpm / 60
      this.last = t
      return this.pos
    }
    due(id, beats) {
      if (!(beats > 0)) { delete this.cycles[id]; return false }
      const c = Math.floor(this.pos / beats + 1e-9), prev = this.cycles[id]
      this.cycles[id] = c
      return prev === undefined || c !== prev
    }
  }
  // Which way a `reload` lands: stylesheets swap in place; any script means a soft reload
  // (save state, reload, restore), since classic scripts hold the running app in closures.
  function reloadPlan(files) {
    const list = (files || []).filter(f => typeof f === 'string')
    if (!list.length) return { kind: 'reload', css: [] }
    const css = list.filter(f => /\.css$/i.test(f))
    const relevant = list.filter(f => /\.(js|html|css|json)$/i.test(f) && !/^(test|tools|android)\//.test(f) && !/(^|\/)gallery\//.test(f))   // 2026-11-05: gallery pages are separate; never reload the lab for them
    if (!relevant.length) return { kind: 'none', css: [] }
    return relevant.every(f => /\.css$/i.test(f)) ? { kind: 'css', css } : { kind: 'reload', css }
  }
  const api = { LIVE_EFFECT_PARAMS: EFFECT_PARAMS, buildCatalogue, favouriteLogEntry, planSet, describeLive: describe, SyncClock, reloadPlan, liveEffectSpecs: effectSpecs, liveGlobalSpecs: globalSpecs }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore, api)
})(typeof window !== 'undefined' ? window : null)
