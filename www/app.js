(function (root) {
  'use strict'
  const C = root.VizCore, storageKey = document.body.hasAttribute('data-globs-demo') ? 'vizlab.globs.current' : 'vizlab.current', presetsKey = 'vizlab.presets', seenKey = 'vizlab.legend.seen'
  const canvas = document.getElementById('cloud'), panelEl = document.getElementById('panel'), legendEl = document.getElementById('legend'), beatEl = document.getElementById('beat'), fpsEl = document.getElementById('fps')
  const phone = matchMedia('(pointer: coarse)').matches || innerWidth < 700
  let state = C.defaults(phone), saved = {}, storageError = '', seen = false, hadCurrent = false
  try {
    const current = localStorage.getItem(storageKey)
    if (current) { state = C.parsePreset(current, phone); hadCurrent = true }
    const presets = JSON.parse(localStorage.getItem(presetsKey) || '{}')
    if (presets && typeof presets === 'object' && !Array.isArray(presets)) saved = presets
    seen = localStorage.getItem(seenKey) === '1'
  } catch (_) { storageError = 'Some saved settings could not be read. Defaults are available.' }
  if (!hadCurrent && state.ferro.on && state.fsim.on) {
    if (state.ferro.backlit && state.look.trails > .2) state.look.trails = 0
    if (!C.isFerroBank(state.bank)) { state.fsim.bankBefore = state.bank || 1; state.bank = 9 }
  }
  const syncClock = new C.SyncClock(), engine = new C.Engine(), control = new C.KitControl(() => app.state), strip = new C.StripGesture(), metro = new C.Metronome(state.metronome.bpm), fx = new Float32Array(C.effects.length)
  let renderer, saveTimer, noticeTimer, audio, last = 0, request = 0, fpsTime = 0, fpsCount = 0, beatUntil = 0
  // 2026-11-04 Bank 7 · Droplet (a contributor’s idea): the drop's surface physics (core/droplet.js), fed by
  // every hit and the 🎤 mic, packed each frame for the draw shader. soundHint = the drum a pad hit
  // played (a bank-2+ pad keeps its drum), so a kick squashes the drop and a hat ripples it.
  const droplet = new C.Droplet(), dropU = new Float32Array(C.DROP_UNIFORM_FLOATS), dropEnv = new Float32Array(16), dropSize = new Float32Array(16)
  let soundHint = null
  // 2026-11-09 Bank 8 · Groove: the dancer (core/groove.js). Fed by every Bank 8 hit, stepped once a
  // frame on the lab's beat position, and handed to the renderer as a pose. tapCount / tapLast = the
  // run of tempo taps (the first tap of a run is the bar's "one").
  const groove = new C.Groove(), grvEnv = new Float32Array(16), grvSize = new Float32Array(16), grvSpeed = new Float32Array(16)
  let tapCount = 0, tapLast = -10
  // 2026-11-09 AUTO VJ (core/auto.js): the scheduler (pure: the groove beat in, events out), the ear
  // that turns 🎤 Listen into the room's energy, and a short log of what it did (tools/auto-smoke.mjs).
  // Its hits go through app.fire like a key's, from the sources 'auto' (a hit) and 'auto:bed' (a held bed).
  const auto = new C.AutoVJ(), autoEar = new C.AutoEar(), autoLog = []
  let autoShown = '', autoBar = -1, autoState = ''
  state.auto.on = false
  // v0.4 strip: stripPending = the latest Parameter-mode position (applied once per frame);
  // stripFade = the previous mode springing back after a mode change mid-gesture.
  let stripPending = null, stripFade = null, stripLedQ = -1, stripFx = C.stripNeutral()
  // 2026-11-28 (v0.17.0) render mode (?render=1, tools/render-video.mjs): no animation loop; the tool steps a
  // virtual clock a fixed timestep per video frame (app.render.step), so a slow machine still renders correct
  // 30 fps. Normal use is unchanged.
  const renderMode = /[?&]render=1(&|$)/.test(location.search)
  let vclock = 0, renderHeard = null
  const now = () => renderMode ? vclock : performance.now() / 1000
  // 2026-11-28 (v0.17.0, task-1306) Ferrofluid mode (core/ferro.js): the fluid sim, its packed uniforms, the
  // beat-trigger position and the last audio pulse.
  const ferro = new C.Ferro(), ferroU = new Float32Array(C.FERRO_UNIFORM_FLOATS)
  let ferroBeat = null, ferroAudioAt = -10, ferroMag = null
  // 2026-11-28 (v0.18.0, task-1308) Ferro Sim (core/ferro-sim.js + render/ferro-sim.js): the GPU particle fluid.
  // It shares Ferrofluid mode's magnet controls (ferro.magnetX / Y, Pulses on, Magnet moved by); pulses and
  // accents go to its two magnets instead of the bead model. fsimHold = a finger or pinch holding the magnet on.
  const fsimCtl = new C.FerroSim(), fsimU = new Float32Array(C.FSIM_UNIFORM_FLOATS), fsimM = new Float32Array(C.FSIM_MAG_FLOATS), fsimFx = {}
  // v0.19.0 (task-1313): fingers held on the window (pointerId → point id) and the pad / key / MIDI points (source → keys).
  const fsimTouch = new Map(), fsimPadKeys = new Map()
  // v0.20.0 (task-1315): the points' pull profiles (core FerroSim.magnets kinds) and the touch counters Settings →
  // Diagnostics and the live link show (since launch): fingers that reached the canvas, cancels, lost captures, ups.
  const fsimK = new Float32Array(C.FSIM_MAX_POINTS), touchStat = { down: 0, up: 0, cancel: 0, lost: 0, maxFingers: 0 }
  let fsimHold = 0, fsimReset = false, fsimHoldNow = null   // fsimHoldNow: Eco / the render tool holding the magnet (null = the finger / hand)
  // v0.21.0 (task-1329) quality: the Auto controller (core FsimQuality), the effective settings a frame runs with (his
  // fsim settings capped by the level; never written back), and whether the software-GPU notice has shown this launch.
  const fsimQ = new C.FsimQuality(), fsimEff = {}
  let fsimSoftNoticed = false, fsimQKey = ''
  const simOn = () => !!(app.state.ferro.on && app.state.fsim.on)
  const fz = () => simOn() ? fsimCtl : ferro
  const app = {
    state, phone, engine, control, strip, now, remapping: null, shift: false,
    changed() { clearTimeout(saveTimer); saveTimer = setTimeout(saveCurrent, 300) },
    notice(text) { clearTimeout(noticeTimer); document.getElementById('notice').textContent = text; noticeTimer = setTimeout(() => { document.getElementById('notice').textContent = '' }, 4500) },
    gesture() {
      app.drums?.unlock()
      if (app.state.metronome.click) {
        try { const Audio = root.AudioContext || root.webkitAudioContext; if (!audio && Audio) audio = new Audio(); if (audio?.state === 'suspended') audio.resume().catch(() => {}) } catch (_) { app.notice('Audio click is unavailable here') }
      }
    },
    // pad (optional): the kit pad whose settings this hit uses. Keys and the metronome
    // use the first kit pad that drives the same effect, so they feel the same.
    fire(id, intensity, source, hold = true, pad) {
      // v0.19.0: the Ferro pull / Ferro FX banks' pad actions (keymap.js isFerroPadId) are not engine effects.
      if (C.isFerroPadId(id)) return app.fsimPad(id, intensity, source, hold)
      const config = app.state.effects[id]
      if (!config?.enabled || intensity <= 0 || config.amount <= 0) return false
      const level = C.clamp(intensity, 0, 1)
      pad = pad || app.state.kit.pads.find(p => p.effect === id)
      // v0.8: an effect no kit pad drives uses its own settings (state.effects[id].tune).
      const options = C.triggerOptions(pad || Object.assign({ effect: id }, config.tune)), t = now()
      // Gate mode + quantize: a held hit's attack waits for the nearest 1/16 at the lab BPM.
      if (hold && app.state.gate.on && app.state.gate.quantize) options.gateAt = t + C.quantizeDelay(beatPos(t), app.state.metronome.bpm, 4)
      engine.trigger(id, level, t, source, hold, options)
      renderer?.hit(id); app.legend.flash(id)
      // The droplet: a Bank 7 effect strikes it on any shape; any other hit strikes it while the
      // Water droplet is showing (kick → squash-jiggle, snare → ripple, hat → small fast ripple).
      { const e = engine.byId[id].spec, k = e.index, strength = level * config.amount * engine.gains[k]
        if (e.bank === 7) droplet.hit(k - C.DROPLET_BASE, strength, engine.sizes[k])
        else if ((renderer?.dropLook?.() || 0) > .3) droplet.strike(C.dropHitKind(soundHint || pad?.sound, id), strength * .9)
        // Bank 8 · Groove: the hit goes to the dancer at the groove's beat position (gate = a held gate-mode key).
        if (e.bank === 8) groove.hit(k - C.GROOVE_BASE, strength, grooveBeat(t), { gate: !!(hold && app.state.gate.on), speed: engine.entries[k].speed * engine.mods.speed[k], size: engine.sizes[k] }) }
      // Ferrofluid: Pulse (A) and kick pads pulse the magnet; snare-like hits give a smaller lift.
      if (app.state.ferro.on && source !== 'sync') {
        const kind = C.dropHitKind(soundHint || pad?.sound, id), lv = level * config.amount
        if (id === 'pulse' || kind === 'kick') fz().pulse(lv)
        else if (kind === 'snare' && app.state.ferro.accentAmt > 0) fz().pulse(lv * app.state.ferro.accentAmt, { accent: true, x: app.state.ferro.accentX, y: app.state.ferro.accentY })
        // Ferro Sim: a Jitter / Glitch hit also jolts the cell once (its envelope keeps shaking while it sounds).
        if (simOn() && C.FSIM_EFFECT_FORCES[id] === 'shake') fsimCtl.shake(lv)
      }
      // 2026-11-03 favourites: remember the last effect the player played (keys, pads, MIDI, camera),
      // so the favourite key (Alt+S / Numpad * / Star on the Mikro) can star it.
      if (C.isPlayedSource(source)) {
        auto.manual()   // AUTO VJ: he is playing, it steps back at once
        const prev = app.state.lastPlayed?.id
        app.state.lastPlayed = { id, at: new Date().toISOString(), source: String(source).split(':')[0] }
        if (prev !== id) { app.changed(); app.midi?.leds() }
      }
      if (id === 'hue') { app.state.hueOffset = (app.state.hueOffset + level * config.amount * .23) % 1; app.changed() }
      if (id === 'morph') app.nextShape(1)
      return true
    },
    // A kit pad hit: drum sound + that pad's effect, and the pad becomes the selected one.
    // Returns the effect id it fired (for note-off), or null.
    hitPad(i, intensity, source, hold = true) {
      const pad = app.state.kit.pads[i]; if (!pad) return null
      app.drums?.play(pad.sound, intensity, pad.level)
      app.kitSelect(i, false)
      soundHint = pad.sound; try { return app.padEffect(pad, i, intensity, source, hold) } finally { soundHint = null }
    },
    // hitPad's effect half (soundHint is set while it runs).
    padEffect(pad, i, intensity, source, hold) {
      // Bank 2+: the pad keeps its drum but fires that bank's i-th effect, with the effect's own
      // settings (or a kit pad's, if one drives it), so the Mikro plays the Spikes too.
      if ((app.state.bank || 1) !== 1) { const id = C.bankOrder(app.state.bank)[i]; return id && app.fire(id, intensity, source, hold) ? id : null }
      return app.fire(pad.effect, intensity, source, hold, pad) ? pad.effect : null
    },
    // 2026-11-02 effect banks. Bank 1 = the original key map; 2 Spikes, 3 Flow, 4 Swarm, 5 Mirror.
    setBank(id, source = 'button') {
      id = Math.round(Number(id))
      if (!C.allBankIds().includes(id)) return false
      const before = app.state.bank || 1
      app.state.bank = id; bankChip()
      if (id !== before) { app.changed(); if (!legendEl.hidden) app.legend.render(); if (!panelEl.hidden) app.panel.render(); app.pads?.render(); if (C.isFerroBank(id) || C.isFerroBank(before)) fsimDotsShow() }
      // he picked a non-Ferro bank by hand while the sim runs: respect it (no restore when the sim goes off)
      if (simOn() && !C.isFerroBank(id) && source !== 'load' && source !== 'sim') app.state.fsim.bankBefore = 0
      if (C.isFerroBank(id) && !simOn() && source !== 'load' && source !== 'sim') app.notice(C.bankName(id) + ' plays the Ferro Sim: turn it on (☰ → Play → Ferro Sim, Alt+Shift+M)')
      // 2026-11-04: Bank 7 · Droplet morphs to the Water droplet in the Water palette (its effects
      // work on any shape; [ ] or the live link's shape picks another one afterwards).
      if (id === 7 && before !== 7) { if (app.state.shape !== C.DROPLET_SHAPE) app.setShape(C.DROPLET_SHAPE); if (app.state.look.palette !== 'Water') { app.state.look.palette = 'Water'; if (!panelEl.hidden) app.panel.render() } }
      bankToast(id)
      return true
    },
    bankStep(delta) { return app.setBank(bankNext(delta), 'mikro') },
    // 2026-11-03 gate mode: held keys / pads pop out in attackMs and back in releaseMs.
    // Alt+G (Ctrl+G in the APK), Shift + Note Repeat on the Mikro, the HUD chip, Settings, Eco.
    setGate(on, source = 'button') {
      on = !!on
      const before = app.state.gate.on
      app.state.gate.on = on; engine.setGate(app.state.gate); gateChip()
      if (on !== before) { app.changed(); if (!panelEl.hidden) app.panel.render(); app.midi?.leds(); if (!on) auto.lost() }   // (leaving gate mode closes every gate, auto's beds too: it puts them back on the next bar line)
      if (source !== 'load') gateToast()
      return true
    },
    toggleGate(source = 'button') { return app.setGate(!app.state.gate.on, source) },
    // 2026-11-09 AUTO VJ: the lab plays itself. Alt+A (Ctrl+A in the APK), Auto on the Mikro, the chip
    // under the top bar, ☰ → Play, Settings, Eco (auto.on). Never restored on load: always starts off.
    setAuto(on, source = 'button') {
      on = !!on
      const before = auto.on
      if (on && !before) { autoEar.reset(); autoRun(auto.start(grooveBeat(now()), autoCtx(), (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0)) }
      else if (!on && before) autoRun(auto.stop())
      app.state.auto.on = auto.on; autoChip()
      if (on !== before) { app.changed(); if (!legendEl.hidden) app.legend.render(); if (!panelEl.hidden) app.panel.render(); app.midi?.leds(); if (source !== 'load') autoToast() }
      return true
    },
    toggleAuto(source = 'button') { return app.setAuto(!auto.on, source) },
    // The Mikro's Auto light: bright while auto leads, dim while it follows what he plays.
    autoLed() { return !auto.on ? 0 : auto.state === 'follow' ? C.LED_DIM : C.LED_BRIGHT },
    autoChip: () => autoChip(),
    // Diagnostics + tools/auto-smoke.mjs: the scheduler, the ear and the last events it emitted.
    auto: { vj: auto, ear: autoEar, log: autoLog, info: () => auto.info() },
    // 2026-11-03 favourites while playing. setFavourite logs every change with the effect's
    // settings (state.favouritesLog, reported to Eco in the live catalogue).
    setFavourite(id, on, source = 'button') {
      const config = app.state.effects[id]; if (!config) return false
      on = !!on
      if (on !== !!config.favourite) { config.favourite = on; C.appendFavouriteLog(app.state, C.favouriteLogEntry(app.state, id, on, source)) }
      favouriteToast(id, on); app.menu?.refresh()
      app.changed(); if (!legendEl.hidden) app.legend.render(); if (!panelEl.hidden) app.panel.render(); app.midi?.leds()
      return true
    },
    // The favourite key / Star button: toggles ★ on the last effect played.
    toggleFavourite(source = 'key') {
      const id = app.state.lastPlayed?.id
      if (!id || !app.state.effects[id]) { app.notice('Play an effect first, then Alt+S (Numpad *, Star on the Mikro) stars it'); return false }
      return app.setFavourite(id, !app.state.effects[id].favourite, source)
    },
    // The Mikro's Star light: on while the last effect played is a favourite.
    favouriteLed() { const id = app.state.lastPlayed?.id; return id && app.state.effects[id]?.favourite ? 127 : 0 },
    // 2026-11-28 (v0.16.0, task-1297) Effect spot: the effects only show inside a spot the player moves
    // (drag on the cloud, camera hand A, the touch strip, Settings, Eco). Alt+P, ☰ → Play, spot.on.
    setSpot(on, source = 'button') {
      on = !!on
      const s = app.state.spot, before = s.on
      s.on = on
      if (!on && app.state.strip.mode === 'spot') app.setStripMode('morph', false)
      spotChip()
      if (on !== before) { app.changed(); if (!panelEl.hidden) app.panel.render(); app.menu?.refresh() }
      if (source !== 'load') spotToast(on ? 'Spot on · ' + spotHow() : 'Spot off · effects on the whole cloud')
      if (on && s.source === 'hand' && !app.hands?.on && source !== 'load') app.notice('The spot follows hand A: turn on ✋ Camera hands (☰ → Inputs)')
      return true
    },
    toggleSpot(source = 'button') { return app.setSpot(!app.state.spot.on, source) },
    setSpotSource(id) {
      if (!C.SPOT_SOURCE_IDS.includes(id)) return false
      app.state.spot.source = id; spotChip(); app.changed(); if (!panelEl.hidden) app.panel.render()
      if (id === 'strip' && app.state.spot.on && app.state.strip.mode !== 'spot') app.setStripMode('spot')
      if (id === 'hand' && !app.hands?.on) app.notice('The spot follows hand A: turn on ✋ Camera hands (☰ → Inputs)')
      return true
    },
    // x, y: normalised device coordinates (-1 … 1, y up). The ring follows on the next frame.
    setSpotPos(x, y, save = true) {
      const s = app.state.spot
      if (Number.isFinite(x)) s.x = C.clamp(x, -1, 1)
      if (Number.isFinite(y)) s.y = C.clamp(y, -1, 1)
      app.panel?.updateParam?.('spot.x'); app.panel?.updateParam?.('spot.y')
      if (save) app.changed()
    },
    // Follow hands: tracked hands pull / push the cloud and stir it. Alt+O, ☰ → Play, follow.on.
    setFollow(on, source = 'button') {
      on = !!on
      const before = app.state.follow.on
      app.state.follow.on = on; spotChip()
      if (on !== before) { app.changed(); if (!panelEl.hidden) app.panel.render(); app.menu?.refresh() }
      if (source !== 'load') spotToast(on ? 'Follow hands on' + (app.hands?.on ? '' : ' · turn on ✋ Camera hands') : 'Follow hands off')
      return true
    },
    toggleFollow(source = 'button') { return app.setFollow(!app.state.follow.on, source) },
    // 2026-11-28 (v0.17.0) Ferrofluid mode: Alt+M, ☰ → Play, Settings → Effects, Eco (ferro.on).
    setFerro(on, source = 'button') {
      on = !!on
      const f = app.state.ferro, before = f.on
      const simWas = simOn()
      f.on = on; if (!on || source === 'key' || source === 'button' || source === 'menu' || source === 'panel') { if (source !== 'sim') app.state.fsim.on = false } ferroChip()
      if (simWas && !simOn() && source !== 'sim' && source !== 'load') { fsimBankSwitch(false); fsimTouch.clear(); fsimPadKeys.clear() }
      if (simWas !== simOn()) resize()
      if (on && !before) { ferro.reset(); fsimCtl.reset(); ferroBeat = null; if (app.state.look.trails > .2 && f.backlit) app.state.look.trails = 0 }
      if (on !== before) { app.changed(); if (!panelEl.hidden) app.panel.render(); app.menu?.refresh() }
      if (source !== 'load' && source !== 'sim') spotToast(on ? 'Ferrofluid on · ' + (C.FERRO_PRESETS[f.preset]?.name || 'custom') + ' · drag moves the magnet, A / kick pulses it' : 'Ferrofluid off')
      return true
    },
    toggleFerro(source = 'button') { return app.setFerro(!app.state.ferro.on, source) },
    // 2026-11-28 (v0.18.0) Ferro Sim: Alt+Shift+M, ☰ → Play, Settings → Effects, Eco (fsim.on). Turns Ferrofluid
    // mode on with the particle simulation in place of the bead model (and off again).
    setFerroSim(on, source = 'button') {
      on = !!on
      const before = simOn()
      app.state.fsim.on = on
      // On: Ferrofluid mode with the sim; the magnet starts where the design puts it (upper left, window (.25, .9)).
      if (on) { if (!app.state.ferro.on) app.setFerro(true, 'sim'); if (!before) app.setMagnet(-.5, .8, false); fsimCtl.reset(); fsimReset = true; if (app.state.look.trails > .2) app.state.look.trails = 0 }
      else if (app.state.ferro.on) app.setFerro(false, 'sim')
      if (on !== before) qualityStart()   // v0.21.0: Auto starts over; the canvas takes (or leaves) the pixel budget
      if (on !== before && source !== 'load') fsimBankSwitch(on)
      if (!on) { fsimTouch.clear(); fsimPadKeys.clear() }
      ferroChip()
      if (on !== before) { app.changed(); if (!panelEl.hidden) app.panel.render(); app.menu?.refresh() }
      if (source !== 'load') spotToast(on ? 'Ferro Sim on · ' + Math.round(app.state.fsim.count / 1024) + 'k particles · fingers pull it (several at once), the pads are Ferro pull spots' : 'Ferro Sim off')
      return true
    },
    toggleFerroSim(source = 'button') { return app.setFerroSim(!simOn(), source) },
    // Ferro Sim triggers (buttons, keys, Eco, the render tool): the second magnet, a shake, a gravity flip, a fresh blob.
    fsimPulse2(strength = 1) { if (!simOn()) return false; fsimCtl.pulse(strength, { accent: true }); return true },
    fsimShake(strength = 1) { if (!simOn()) return false; fsimCtl.shake(strength); return true },
    fsimFlip() { if (!simOn()) return false; const up = fsimCtl.flipGravity(); spotToast(up ? 'Gravity flipped: it falls up' : 'Gravity back down'); return true },
    fsimResetFluid() { fsimCtl.reset(); fsimReset = true; fsimTouch.clear(); fsimPadKeys.clear(); return true },
    // ---- v0.19.0 (2026-11-28, task-1313) Ferro pull / Ferro FX pads, multi-touch, speed ----
    // A Ferro bank pad / key / MIDI note / legend tap: hold = released by app.release(id, source) (a tap = false:
    // it pulls for fsim.padHold). Velocity (intensity 0..1) → strength.
    fsimPad(id, intensity, source, hold = true) {
      if (!simOn()) return false
      const key = 'pad:' + source + ':' + id, a = C.clamp(.3 + .9 * C.clamp(intensity, 0, 1), 0, 1.3)
      const m = /^fpull-(\d+)$/.exec(id)
      auto.manual()
      if (m) { const sp = C.fsimPadSpot(+m[1], fsimCtl.geo); fsimCtl.press(key, sp.x, sp.y, a, { kind: 'pad', hold: !!hold, minHold: app.state.fsim.padHold, retrigger: true }) }
      else if (!app.fsimFx(id.slice(4), a, { key, hold: !!hold })) return false
      if (hold) fsimPadKeys.set(source + '|' + id, key)
      return true
    },
    fsimPadRelease(id, source) { const k = source + '|' + id, key = fsimPadKeys.get(k); fsimPadKeys.delete(k); if (!key) return false; fsimCtl.liftPrefix(key); return true },
    // One Ferro FX effect by name (Settings buttons, the live link, the render tool, the Ferro FX pads).
    // opts: { key, hold, x, y } (x, y in -1..1 of the window: where Push pushes from).
    fsimFx(name, a = 1, opts = {}) {
      if (!simOn()) return false
      const o = { key: opts.key, hold: !!opts.hold, minHold: opts.hold ? app.state.fsim.padHold : 0, x: opts.x, y: opts.y }
      switch (String(name).replace(/^ffx-/, '')) {
        case 'push': fsimCtl.push(a, o); break
        case 'squeeze': fsimCtl.squeeze(a, o); break
        case 'spikes': fsimCtl.spikes(a); break
        case 'spikes-soft': fsimCtl.spikes(a * .45); break
        case 'split-lr': fsimCtl.split('lr', a, o); break
        case 'split-ud': fsimCtl.split('ud', a, o); break
        case 'orbit-cw': fsimCtl.orbit(1, a, { bpm: app.state.metronome.bpm, key: o.key }); break
        case 'orbit-ccw': fsimCtl.orbit(-1, a, { bpm: app.state.metronome.bpm, key: o.key }); break
        case 'letgo': case 'let-go': app.fsimLetGo(o.hold && o.key ? o.key : null); break
        case 'swirl': fsimCtl.swirlKick(1, a); break
        case 'stir': fsimCtl.stirKick(a); break
        case 'shake': fsimCtl.shake(a); break
        case 'pulse1': fsimCtl.pulse(a); break
        case 'pulse2': fsimCtl.pulse(a, { accent: true }); break
        case 'flip': app.fsimFlip(); break
        case 'fresh': app.fsimResetFluid(); break
        default: return false
      }
      return true
    },
    // Let go: every magnet and held force drops at once (fingers still down stay let go until lifted).
    // v0.21.0 (task-1329): key = held (a pad, key, MIDI pad, Eco's fsim.letGoHold): everything stays dropped until
    // fsimLetGoRelease(key) (the pad's release lifts it through fsimPadRelease → FerroSim.liftPrefix); no key = a tap.
    fsimLetGo(key = null) { if (!simOn()) return false; fsimCtl.letGo(key); fsimHoldNow = null; fsimPadKeys.clear(); for (const k of fsimTouch.keys()) fsimTouch.set(k, null); engine.releaseAll(now()); return true },
    fsimLetGoRelease(key = null) { return key == null ? fsimCtl.letGoReleaseAll() : fsimCtl.letGoRelease(key) },
    fsimLetGoHeld() { return fsimCtl.letGoHeld() },
    // v0.21.0 (task-1329) Ferro Sim quality: 'auto' | 'high' | 'medium' | 'low' (Settings → Ferro Sim → Quality).
    setFsimQuality(id, source = 'panel') {
      if (!C.FSIM_QUALITY_IDS.includes(id)) return false
      app.state.fsim.quality = id; qualityStart(); app.changed()
      if (!panelEl.hidden && source !== 'panel') app.panel.render()
      if (source !== 'load') spotToast('Ferro Sim quality: ' + qualityLabel())
      return true
    },
    setFsimEngine(id, source = 'panel') {
      if (!C.FSIM_ENGINE_IDS.includes(id)) return false
      const changed = app.state.fsim.engine !== id
      app.state.fsim.engine = id
      if (changed) { fsimCtl.reset(); fsimReset = true }
      ferroChip(); app.changed()
      if (!panelEl.hidden && source !== 'panel') app.panel.render()
      app.menu?.refresh()
      if (source !== 'load' && changed) spotToast(id === 'globs' ? 'Ferro Sim: Liquid Globs 3D (lava-lamp droplets & necks)' : 'Ferro Sim: Classic (GPU particle fluid)')
      return true
    },
    // Each press keeps its direction through release, including multi-touch.
    repelTouches: false,
    setTouchRepel(on) {
      app.repelTouches = !!on
      const button = document.getElementById('globs-polarity')
      button.textContent = on ? 'Repel' : 'Attract'
      button.setAttribute('aria-pressed', String(!!on))
      button.title = on ? 'Push away from touch. Tap to attract.' : 'Pull toward touch. Tap to repel.'
    },
    fsimEngineNext() { return app.setFsimEngine(app.state.fsim.engine === 'globs' ? 'classic' : 'globs', 'menu') },
    fsimGlobsStats() { return renderer?.fsimGlobsStats?.() || null },
    fsimQuality() { const fs = app.state.fsim, c = C.fsimQualityCaps(fs, qualityLevel()); return { setting: fs.quality, level: c.level, caps: c, auto: fs.quality === 'auto', why: fsimQ.why, steps: fsimQ.steps, frameMs: +fsimQ.ema.toFixed(1), software: softwareGpu(), gpu: renderer?.glInfo?.()?.gpu || '', canvas: [canvas.width, canvas.height], label: qualityLabel() } },
    // A spot by pad index (0..15) or by x, y (-1..1 of the window): Eco's and the render tool's "finger".
    // hold: true = held until fsimSpotRelease(key); false = a tap (pulls for fsim.padHold).
    fsimSpot(at, opts = {}) {
      if (!simOn()) return false
      const sp = typeof at === 'number' ? C.fsimPadSpot(at, fsimCtl.geo) : at && Number.isFinite(at.x) && Number.isFinite(at.y) ? { x: C.clamp(at.x, -C.fsimExt(fsimCtl.geo)[0], C.fsimExt(fsimCtl.geo)[0]), y: C.clamp(at.y, -C.fsimExt(fsimCtl.geo)[1], C.fsimExt(fsimCtl.geo)[1]) } : null
      if (!sp) return false
      const key = opts.key || (typeof at === 'number' ? 'eco:spot:' + at : 'eco:xy:' + (++spotSeq))
      fsimCtl.press(key, sp.x, sp.y, Number.isFinite(opts.intensity) ? C.clamp(.3 + .9 * opts.intensity, 0, 1.3) : 1, { kind: 'pad', hold: !!opts.hold, minHold: app.state.fsim.padHold, retrigger: true })
      return key
    },
    fsimSpotRelease(key) { if (key === 'all') { let n = 0; for (const p of fsimCtl.pts.values()) if (p.id.startsWith('eco:') && p.held) { fsimCtl.lift(p.id); n++ } return n > 0 } return fsimCtl.lift(typeof key === 'number' ? 'eco:spot:' + key : key) },
    setFsimSpeed(v) { app.setParam('fsim.speed', +v); app.panel?.updateParam?.('fsim.speed'); return true },
    // v0.20.0 (task-1315) the container: 'round' | 'big' | 'obstacles' (+ the obstacle layout 'pegs' | 'bars' | 'mixed').
    // A change brings a fresh blob (spawned in free space). ☰ → Container pill cycles Round → Big → Pegs → Bars → Mixed.
    setFsimContainer(container, obstacles, source = 'panel') {
      const fs = app.state.fsim, c = C.FSIM_CONTAINER_IDS.includes(container) ? container : fs.container, o = C.FSIM_OBSTACLE_IDS.includes(obstacles) ? obstacles : fs.obstacles
      if (!C.FSIM_CONTAINER_IDS.includes(container) && !C.FSIM_OBSTACLE_IDS.includes(obstacles)) return false
      const changed = c !== fs.container || (c === 'obstacles' && o !== fs.obstacles)
      fs.container = c; fs.obstacles = o
      if (changed) { fsimCtl.reset(); fsimReset = true; fsimTouch.clear(); fsimPadKeys.clear(); dotsKey = '' }
      containerChip(); app.changed(); if (!panelEl.hidden && source !== 'panel') app.panel.render()
      if (source !== 'load' && changed) spotToast('Container: ' + containerLabel())
      return true
    },
    fsimContainerNext() { const i = FSIM_CONTAINER_STEPS.findIndex(([c, o]) => c === app.state.fsim.container && (c !== 'obstacles' || o === app.state.fsim.obstacles)), nx = FSIM_CONTAINER_STEPS[(i + 1) % FSIM_CONTAINER_STEPS.length]; return app.setFsimContainer(nx[0], nx[1], 'menu') },
    // v0.20.0 probe (tools/ferro-touch-probe.mjs): per active pull point, its place (lab units), signed strength, the
    // mean pull it exerts on the fluid now (Wh/s², from the particles read back and the same kernels as the GPU) and
    // the share of the fluid within r (lab units) of it; plus magnet 1's. Stalls the GPU: tools only.
    fsimProbe(r = .3) {
      const buf = renderer?.fsimRead?.(0); if (!buf) return null
      const f = app.state.fsim, M = new Float32Array(C.FSIM_MAG_FLOATS), K = new Float32Array(C.FSIM_MAX_POINTS); fsimCtl.magnets(f, M, K)
      const list = []; for (let k = 0; k < C.FSIM_MAX_POINTS; k++) if (M[k * 4 + 3] > 0) list.push({ x: M[k * 4], y: M[k * 4 + 1], a: M[k * 4 + 2], L: K[k] })
      list.push({ x: fsimCtl.mag1[0], y: fsimCtl.mag1[1], a: f.strength * fsimCtl.s1, L: 0, m1: true })
      const n = buf.length / 4, step = Math.max(1, Math.floor(n / 8192)), rs = r / 2
      for (const p of list) { let F = 0, near = 0, m = 0; for (let i = 0; i < n; i += step) { const dx = p.x - buf[i * 4], dy = p.y - buf[i * 4 + 1], d = Math.hypot(dx, dy) + 1e-5; F += p.a * (p.L > 0 ? C.fsimFingerKernel(d, p.L, f.fingerCore) : C.fsimSoftKernel(d, f.reach)); if (d < rs) near++; m++ }
        p.force = +(F / m).toFixed(3); p.near = +(near / m).toFixed(3); p.x = +((p.x - .5) * 2).toFixed(3); p.y = +((p.y - .5) * 2).toFixed(3); p.a = +p.a.toFixed(2) }
      return list
    },
    // v0.20.0 containment (tools/fsim-container-probe.mjs): every simulated particle against the container's φ.
    fsimContainment() {
      const buf = renderer?.fsimRead?.(0); if (!buf) return null
      const g = fsimCtl.geo || C.fsimGeometry('round'), n = buf.length / 4; let outside = 0, bad = 0, worst = -1
      for (let i = 0; i < n; i++) { const x = buf[i * 4], y = buf[i * 4 + 1]; if (!Number.isFinite(x) || !Number.isFinite(y)) { bad++; continue } const d = C.fsimSdf(g, x, y); if (d > worst) worst = d; if (d > 1e-4) outside++ }
      return { n, outside, nonFinite: bad, worst: +worst.toFixed(5), container: g.kind, key: g.key }
    },
    fsimTouchStats() { return Object.assign({ fingers: fsimTouch.size, points: fsimCtl.activePoints().length, held: fsimCtl._fingers().length }, touchStat) },
    fsimDots() { const on = fsimDotsShow(); dotsKey = ''; return on },
    fsimPoints() { return Array.from(fsimCtl.pts.values()).map(p => ({ id: p.id, kind: p.kind, x: +p.x.toFixed(3), y: +p.y.toFixed(3), s: +p.s.toFixed(3), sign: p.sign, held: p.held })) },
    // v0.20.0 the pack the GPU gets this frame: per pull point its sim place, signed strength (A·s·gain·fingerPull) and profile
    fsimPack() { const M = new Float32Array(C.FSIM_MAG_FLOATS), K = new Float32Array(C.FSIM_MAX_POINTS); fsimCtl.magnets(app.state.fsim, M, K); const out = []; for (let k = 0; k < C.FSIM_MAX_POINTS; k++) if (M[k * 4 + 3] > 0) out.push({ x: +M[k * 4].toFixed(4), y: +M[k * 4 + 1].toFixed(4), a: +M[k * 4 + 2].toFixed(3), s: +M[k * 4 + 3].toFixed(3), reach: K[k] }); return { s1: +fsimCtl.s1.toFixed(3), m1: fsimCtl.mag1.slice(), a1: +(app.state.fsim.strength * fsimCtl.s1).toFixed(3), points: out } },
    setFsimCount(n) { if (!C.FSIM_COUNTS.includes(+n)) return false; app.state.fsim.count = +n; fsimReset = true; app.changed(); if (!panelEl.hidden) app.panel.render(); return true },
    // A preset built from one source (Ferro I, Ferro F, …): its settings, its BPM, no trails, backlit.
    setFerroPreset(id, source = 'button') {
      const f = app.state.ferro, p = C.applyFerroPreset(f, id)
      if (!p) return false
      f.backlit = true; app.state.look.trails = 0
      if (p.bpm) app.setParam('metronome.bpm', p.bpm)
      ferroChip(); app.changed(); if (!panelEl.hidden) app.panel.render()
      if (source !== 'load') spotToast(p.name + ' · ' + p.from)
      return true
    },
    setFerroOption(key, value) {
      const f = app.state.ferro
      if (key === 'trigger' && C.FERRO_TRIGGER_IDS.includes(value)) f.trigger = value
      else if (key === 'source' && C.FERRO_SOURCE_IDS.includes(value)) { f.source = value; ferroChip() }
      else if (key === 'backlit') f.backlit = !!value
      else return false
      app.changed(); if (!panelEl.hidden) app.panel.render(); return true
    },
    // ⚡ / the live link / the render tool: a pulse now (strength 0..1.5; accent = a smaller lift; x, y = where it pulls).
    ferroPulse(strength = 1, opts = {}) { if (!app.state.ferro.on) return false; fz().pulse(strength, Object.assign({ place: true }, opts)); return true },
    // The magnet (x, y in -1..1 of the window), from a drag, a hand, the strip, Eco or the render tool.
    setMagnet(x, y, save = true) {
      const f = app.state.ferro
      const [ex, ey] = simOn() ? C.fsimExt(fsimCtl.geo) : [1, 1]   // v0.20.1: a tall Ferro Sim box reaches past ±1
      if (Number.isFinite(x)) f.magnetX = C.clamp(x, -ex, ex)
      if (Number.isFinite(y)) f.magnetY = C.clamp(y, -ey, ey)
      app.panel?.updateParam?.('ferro.magnetX'); app.panel?.updateParam?.('ferro.magnetY')
      if (save) app.changed()
    },
    ferro, ferroInfo() { return { on: app.state.ferro.on, preset: app.state.ferro.preset, sim: simOn(), field: ferro.field, spike: ferro.spike, magnet: ferro.mag.slice(), pieces: ferro.pieces(), centroid: ferro.centroid(), window: renderer?.ferroWindow?.() || null, fsim: simOn() ? Object.assign({ s1: +fsimCtl.s1.toFixed(3), s2: +fsimCtl.s2.toFixed(3), magnet: fsimCtl.mag1.slice(), magnet2: fsimCtl.mag2.slice(), flip: +fsimCtl.flip.toFixed(2), count: app.state.fsim.count, display: app.state.fsim.display, speed: app.state.fsim.speed, points: app.fsimPoints(), spikeBurst: +fsimCtl.spikeBurst.toFixed(3), relax: +fsimCtl.relax().toFixed(3), letGoHeld: fsimCtl.letGoHeld(), quality: qualityLevel(), container: app.state.fsim.container, obstacles: app.state.fsim.obstacles, geo: fsimCtl.geo, touch: app.fsimTouchStats(), kicked: fsimCtl.kicked }, renderer?.fsimInfo?.() || {}) : null } },
    // Ferro Sim diagnostics for tools: the fluid's pieces, centroid, spread and mean density from the GPU state.
    fsimStats() {
      const buf = renderer?.fsimRead?.(); if (!buf) return null
      const n = buf.length / 4, G = 64, occ = new Uint8Array(G * G); let sx = 0, sy = 0, sr = 0, minY = 1, maxY = 0
      for (let i = 0; i < n; i++) { const x = buf[i * 4], y = buf[i * 4 + 1]; sx += x; sy += y; sr += buf[i * 4 + 3]; minY = Math.min(minY, y); maxY = Math.max(maxY, y); const gx = Math.min(G - 1, Math.max(0, Math.floor(x * G))), gy = Math.min(G - 1, Math.max(0, Math.floor(y * G))); occ[gy * G + gx] = Math.min(255, occ[gy * G + gx] + 1) }
      // connected pieces of occupied cells (≥ 3 particles), 8-neighbour
      const seen = new Int32Array(G * G).fill(-1), sizes = []
      for (let c = 0; c < G * G; c++) { if (occ[c] < 3 || seen[c] >= 0) continue; const st = [c]; seen[c] = sizes.length; let k = 0
        while (st.length) { const q = st.pop(); k++; const qx = q % G, qy = (q / G) | 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const x2 = qx + dx, y2 = qy + dy; if (x2 < 0 || y2 < 0 || x2 >= G || y2 >= G) continue; const r = y2 * G + x2; if (occ[r] >= 3 && seen[r] < 0) { seen[r] = sizes.length; st.push(r) } } }
        sizes.push(k) }
      let area = 0; for (let c = 0; c < G * G; c++) if (occ[c] >= 3) area++
      const vb = renderer?.fsimRead?.(1); let v2 = 0, vmax = 0, surfN = 0; const sp = []
      if (vb) for (let i = 0; i < n; i++) { const q = vb[i * 4] * vb[i * 4] + vb[i * 4 + 1] * vb[i * 4 + 1]; v2 += q; vmax = Math.max(vmax, q); if (vb[i * 4 + 2] > .5) surfN++; if (i % 64 === 0) sp.push(Math.sqrt(q)) }
      sp.sort((a, b) => a - b)
      return { n, vRms: +Math.sqrt(v2 / n).toFixed(3), v90: sp.length ? +sp[Math.floor(sp.length * .9)].toFixed(3) : null, vMax: +Math.sqrt(vmax).toFixed(3), surfShare: +(surfN / n).toFixed(3), centroid: [+(sx / n).toFixed(4), +(sy / n).toFixed(4)], minY: +minY.toFixed(4), maxY: +maxY.toFixed(4), meanRho: +(sr / n).toFixed(3), pieces: sizes.length, pieceCells: sizes.sort((a, b) => b - a).slice(0, 8), areaShare: +(area / (G * G * Math.PI * .25)).toFixed(4) }
    },
    // Diagnostics + smoke: the spot, follow and the hands handed to the renderer last frame.
    spotInfo() { return { spot: Object.assign({}, app.state.spot), follow: Object.assign({}, app.state.follow), hands: followHands ? followHands.map(h => Object.assign({}, h)) : null, ring: ringShown } },
    setGateQuantize(on) { app.state.gate.quantize = !!on; gateChip(); app.changed(); if (!panelEl.hidden) app.panel.render(); app.notice('Gate quantize ' + (on ? 'on: attacks snap to the nearest 1/16 at ' + Math.round(app.state.metronome.bpm) + ' BPM' : 'off')) },
    // Diagnostics: input → frame latency of gated hits (ms), and the keyboard's press marks.
    latency: new C.LatencyLog(),
    // Called by the keyboard right after the hit / release, with the key event's own time stamp.
    markInput(id, ts, kind) { const e = engine.byId[id]; if (!app.state.gate.on || !e || !Number.isFinite(ts)) return; if (kind === 'release') app.latency.lift(id, ts); else if (e.glevel > 0) app.latency.press(id, ts, e.glevel) },
    gateStats() { return app.latency.stats() },
    // show = the big overlay (Shift+pad, Shift+◀/▶); a plain hit that moves the
    // selection only shows the small corner label, so drumming stays uncluttered.
    kitSelect(i, show = true) {
      i = ((i % C.KIT_PADS) + C.KIT_PADS) % C.KIT_PADS
      const before = app.state.kit.selected, d = control.select(i)
      if (before !== i) { app.pads.markSelected(i); app.panel.renderKit(); app.changed(); app.midi?.leds() }
      if (show) app.overlay.show(d); else if (before !== i) app.overlay.label(d)
      return d
    },
    kitShow() { app.overlay.show(control.describe('select')) },
    kitStep(delta) { const d = control.step(delta); app.overlay.show(d); app.panel.renderKit(); app.changed(); app.midi?.leds() },
    // v0.3: a parameter button picks what the encoder sets.
    kitPick(key) {
      const d = control.pick(key); if (!d) return
      if (d.missing) { app.overlay.show(d); app.notice(d.missingLabel + ' is not a parameter of ' + d.effect + '. Still on ' + d.label + '.'); return }
      app.overlay.show(d); app.panel.renderKit(); app.changed(); app.midi?.leds()
    },
    // v0.3: the encoder sets the selected parameter. Coalesced to one overlay draw per frame.
    kitTurn(delta) { const d = control.turn(delta, performance.now()); showSoon(d); if (d.changed) { app.panel.updateKitValue(); app.changed(); app.midi?.leds() } },
    kitEffect(delta) {
      const d = control.changeEffect(delta)
      syncPadMap(); app.overlay.show(d, 2600); app.pads.render(); app.panel.renderKit(); app.legend.render(); app.changed(); app.midi?.leds()
    },
    // now = already inside the animation frame (the coalesced strip path): draw at once.
    kitStrip(norm, now = false) { const d = control.strip(norm); now ? app.overlay.show(d) : showSoon(d); if (d.changed) { app.panel.updateKitValue(); app.changed(); app.midi?.leds() } },
    kitLift() { control.lift() },
    // v0.4 touch strip. Shift + touch = next mode (that touch performs nothing).
    stripTouch() {
      if (app.shift) { strip.touch(true); app.stripCycle(1); return }
      strip.touch()
    },
    // Called per MIDI message: only records the latest position; frame() applies it.
    stripMove(norm) {
      if (app.state.ferro.on && app.state.ferro.source === 'strip') { const m = C.magnetFromStrip(C.clamp(norm, 0, 1)); app.setMagnet(m.x, m.y, false); return }
      if (app.state.strip.mode === 'spot') { if (strip.blocked) return; if (!strip.touching) strip.touch(); stripPending = C.clamp(norm, 0, 1); return }
      if (app.state.strip.mode === 'parameter') { if (strip.blocked) return; if (!strip.touching) strip.touch(); stripPending = C.clamp(norm, 0, 1); return }
      strip.move(norm)
    },
    stripLift() {
      if (app.state.ferro.on && app.state.ferro.source === 'strip') { app.changed(); return }
      const mode = app.state.strip.mode
      if (mode === 'spot') { if (stripPending != null) { app.setSpotPos(C.spotStripX(stripPending), null); stripPending = null } strip.lift(performance.now(), false); return }
      if (mode === 'parameter') { if (stripPending != null) { app.kitStrip(stripPending); stripPending = null } strip.lift(performance.now(), false); control.lift(); return }
      strip.lift(performance.now(), C.stripSpringsBack(app.state.strip, mode))   // v0.21.0: "Slider stays where I leave it" wins
    },
    // v0.21.0 (task-1329) Settings → Touch strip / Ferro Sim → "Slider stays where I leave it" (state.strip.hold, saved).
    setStripHold(on, source = 'panel') {
      app.setParam('strip.hold', on ? 1 : 0); app.panel.renderStrip?.()
      if (!panelEl.hidden && source !== 'panel') app.panel.render()
      if (source !== 'load') spotToast(on ? 'Slider stays where you leave it (every strip mode)' : 'Slider springs back (each mode\'s own switch)')
      return true
    },
    stripCycle(delta) { app.setStripMode(C.nextStripModeSpot(app.state.strip.mode, delta, !!app.state.spot.on)) },
    setStripMode(mode, show = true) {
      const before = app.state.strip.mode
      if (!C.stripModeIds.includes(mode) && !(mode === 'spot' && app.state.spot.on)) return
      if (mode !== before) {
        // Whatever the old mode was doing springs back on its own; the new one starts at neutral.
        if (before !== 'parameter' && before !== 'spot' && strip.amount > 0) stripFade = { mode: before, from: strip.amount, t0: performance.now() }
        const touching = strip.touching, blocked = strip.blocked
        strip.reset(); strip.touching = touching; strip.blocked = blocked
        stripPending = null; control.lift(); app.state.strip.mode = mode
        stripChip(); app.panel.renderStrip(); if (!legendEl.hidden) app.legend.render(); app.changed(); app.midi?.leds()
      }
      if (show) app.overlay.showMode(mode, app.state.strip)
    },
    setStripSetting(key, value) { if (key === 'spring') Object.assign(app.state.strip.spring, value); else app.state.strip[key] = value; app.changed() },
    // The strip LED bar in a performance mode = the gesture amount (null in Parameter mode).
    stripLed() { return app.state.strip.mode === 'parameter' ? null : app.state.strip.mode === 'spot' ? (app.state.spot.x + 1) / 2 : strip.amount },
    stripInfo() { return { mode: app.state.strip.mode, amount: strip.amount, touching: strip.touching, fx: Object.assign({}, stripFx) } }, // diagnostics + smoke
    // Keyboard nudge: move the selected parameter by a fraction of its strip travel.
    kitNudge(step) { const p = control.pad(), k = control.param(p), d = control.setParam(k, C.paramFromNorm(k, C.paramToNorm(k, p[k]) + step)); app.overlay.show(d); app.panel.updateKitValue(); app.changed(); app.midi?.leds() },
    kitResetParam() { const d = control.resetParam(); app.overlay.show(d); app.panel.renderKit(); app.changed(); app.midi?.leds() },
    setPadEffect(i, id) { const pad = app.state.kit.pads[i]; if (!pad || !C.effectIds.includes(id)) return; Object.assign(pad, C.padDefaults(pad.sound, id)); syncPadMap(); app.pads.render(); app.legend.render(); app.changed() },
    setPadSound(i, id) { const pad = app.state.kit.pads[i]; if (!pad || !C.soundIds.includes(id)) return; pad.sound = id; app.pads.render(); app.changed() },
    resetKit() { const on = app.state.kit.on, volume = app.state.kit.volume; app.state.kit = C.defaultKit(); app.state.kit.on = on; app.state.kit.volume = volume; control.pickup.reset(); syncPadMap(); app.refresh(); app.changed(); app.notice('Kit reset: default sounds, effects and settings') },
    release(id, source) { if (C.isFerroPadId(id)) return app.fsimPadRelease(id, source); engine.release(id, now(), source) },
    resetEffects() { engine.reset(); engine.clearMods(); fx.fill(0); droplet.reset(); ferro.pulses = []; groove.reset(true); auto.lost(); app.state.hueOffset = 0; app.changed(); app.notice('Effects cleared') },
    setParam(path, value) {
      const spec = C.params[path]
      if (!spec || !Number.isFinite(value)) return
      value = C.clamp(value, spec[0], spec[1])
      if (spec[2] === 1) value = Math.round(value)
      C.setPath(app.state, path, value)
      if (path === 'decayScale') engine.decayScale = value
      if (path === 'fsim.speed') speedChip()
      if (path === 'fsim.dots') { fsimDotsShow(); dotsKey = '' }
      if (path.startsWith('gate.')) { engine.setGate(app.state.gate); gateChip() }
      if (path === 'kit.volume') app.drums?.setVolume(value)
      if (path.startsWith('kit.pads.')) control.pickup.reset()
      if (path === 'metronome.bpm') { const before = beatPos(now()); metro.setBpm(value, now()); if (metro.on) groove.relock(before, beatPos(now())); document.getElementById('bpm-chip').textContent = Math.round(value) + ' BPM' }
      app.panel.updateParam(path); app.changed()
    },
    setShape(k) {
      app.state.shape = (k + C.shapes.length) % C.shapes.length; renderer?.shape(app.state.shape)
      document.getElementById('shape-name').textContent = C.shapes[app.state.shape]
      const radio = panelEl.querySelector('input[name=shape][value="' + app.state.shape + '"]'); if (radio) radio.checked = true
      app.changed()
    },
    nextShape(direction) { app.setShape(app.state.shape + direction) },
    setParticles(count) { app.state.particles = count; try { renderer?.setCount(count) } catch (e) { showError(e) } app.changed() },
    toggleMetro(on = !app.state.metronome.on) {
      const before = beatPos(now()); app.state.metronome.on = on; metro.toggle(now(), on); if (on) groove.relock(before, 0); beatEl.setAttribute('aria-pressed', String(on))
      const cb = document.getElementById('metro-on'); if (cb) cb.checked = on; app.changed()
    },
    tap() {
      const t = now(), bpm = metro.tap(t); app.setParam('metronome.bpm', bpm); app.notice('Tap tempo: ' + Math.round(bpm) + ' BPM')
      // Bank 8 · Groove: the first tap of a run is the bar's "one" (tap 1 2 3 4 1 2 …). From the 4th
      // tap on (the tempo is known) every tap puts the groove's bar on it. Only the groove's own
      // count moves; the lab clock (metronome, tempo sync, banks 1–7) is not touched.
      tapCount = t - tapLast > 2 ? 1 : tapCount + 1; tapLast = t
      if (tapCount >= 4) groove.anchor(beatPos(now()), (tapCount - 1) % 4)
    },
    // Bank 8 · Groove: "this is the one" (Shift+Enter in Bank 8): the bar starts now, tempo unchanged.
    downbeat() { groove.anchor(beatPos(now()), 0); app.notice('Groove: the bar starts here (the "one")'); return true },
    groove, grooveBeat: () => grooveBeat(now()),
    togglePanel(open = panelEl.hidden) { if (open && app.fullscreen) app.setFullscreen(false, 'escape'); if (!open) app.panel?.clearSearch?.(); panelEl.hidden = !open; document.body.classList.toggle('panel-open', open); document.getElementById('panel-toggle').setAttribute('aria-expanded', String(open)); if (open) { app.menu?.close(); app.toggleLegend(false); app.panel.render() } document.activeElement?.blur() },
    toggleLegend(open = legendEl.hidden) { if (open && app.fullscreen) app.setFullscreen(false, 'escape'); legendEl.hidden = !open; document.getElementById('legend-toggle').setAttribute('aria-expanded', String(open)); if (open) { app.menu?.close(); panelEl.hidden = true; document.body.classList.remove('panel-open'); document.getElementById('panel-toggle').setAttribute('aria-expanded', 'false'); app.legend.render() } document.activeElement?.blur() },
    togglePads() { app.state.pads.visible = !app.state.pads.visible; app.pads.render(); document.getElementById('pads-toggle').setAttribute('aria-pressed', String(app.state.pads.visible)); app.changed() },
    close() { app.remapping = null; app.midi.learn.cancel(); app.menu?.close(); app.togglePanel(false); app.toggleLegend(false); app.notice('') },
    refresh() { stripChip(); bankChip(); gateChip(); autoChip(); spotChip(); ferroChip(); app.panel.render(); app.legend.render(); app.pads.render(); document.getElementById('shape-name').textContent = C.shapes[app.state.shape]; document.getElementById('bpm-chip').textContent = Math.round(app.state.metronome.bpm) + ' BPM'; fpsEl.hidden = !app.state.ui.fps; document.getElementById('pads-toggle').setAttribute('aria-pressed', String(app.state.pads.visible)) },
    applyState(value) {
      const priorCount = app.state.particles
      app.midi.releaseAll(); app.lanxi?.releaseAll(); app.hands?.remapped(); app.body?.remapped(); app.ball?.remapped(); app.pads.clear(); engine.reset(); engine.clearMods(); droplet.reset(); groove.reset(); ferro.reset(); ferroBeat = null; tapCount = 0; app.state = C.normalize(value, phone); app.state.audio.listen = !!app.listen?.on; app.state.auto.on = auto.on; auto.lost(); app.remapping = null; app.midi.learn.cancel()
      engine.decayScale = app.state.decayScale; engine.setGate(app.state.gate); metro.setBpm(app.state.metronome.bpm, now()); metro.toggle(now(), app.state.metronome.on)
      beatEl.setAttribute('aria-pressed', String(app.state.metronome.on))
      if (priorCount !== app.state.particles) app.setParticles(app.state.particles)
      control.pickup.reset(); app.drums?.setVolume(app.state.kit.volume); strip.reset(); stripPending = null; stripFade = null
      renderer?.shape(app.state.shape); app.refresh(); app.changed(); app.midi?.leds(true)
    },
    // v0.5 full screen / performance mode: only the visuals. Never saved: always starts windowed.
    fullscreen: false,
    setFullscreen(on, source = 'button') { setFullscreen(on, source) },
    toggleFullscreen(source = 'button') { setFullscreen(C.nextFullscreen(app.fullscreen, source), source) },
    applyFullscreenOverlay() { document.body.classList.toggle('fs-no-overlay', app.fullscreen && !app.state.ui.fsOverlay) },
    presetNames() { return Object.keys(saved).sort() },
    savePreset(name) {
      name = name.trim().slice(0, 80)
      if (!name) { app.notice('Enter a preset name first'); return false }
      Object.defineProperty(saved, name, { value: C.serialize(app.state), enumerable: true, writable: true, configurable: true })
      if (saveNamed()) { app.notice('Saved “' + name + '”'); return true } return false
    },
    loadPreset(name) { if (!Object.prototype.hasOwnProperty.call(saved, name)) return; try { app.applyState(C.parsePreset(typeof saved[name] === 'string' ? saved[name] : JSON.stringify(saved[name]), phone)); app.notice('Loaded “' + name + '”') } catch (e) { app.notice('Cannot load preset: ' + e.message) } },
    deletePreset(name) { if (Object.prototype.hasOwnProperty.call(saved, name)) { delete saved[name]; saveNamed(); app.notice('Deleted “' + name + '”') } }
  }
  // High-rate controls (encoder, strip) update the state at once but draw the overlay at
  // most once per animation frame.
  let overlayPending = null, overlayFrame = 0
  function showSoon(d) {
    overlayPending = d
    if (overlayFrame) return
    overlayFrame = requestAnimationFrame(() => { overlayFrame = 0; const p = overlayPending; overlayPending = null; if (p) overlayShow(p) })
  }
  // A direct overlay (a button, Shift + encoder, a strip mode change) cancels a coalesced draw
  // still waiting for its frame, so an older encoder/strip value never paints over it.
  let overlayShow = null
  function wrapOverlay(o) {
    overlayShow = o.show
    const showMode = o.showMode
    return Object.assign(o, { show(d, ms) { overlayPending = null; overlayShow(d, ms) }, showMode(m, st, ms) { overlayPending = null; showMode(m, st, ms) } })
  }
  let bankToastTimer = 0
  function bankChip() { const el = document.getElementById('bank-chip'), b = app.state.bank || 1; if (el) { el.textContent = 'Bank ' + b + ' · ' + C.bankName(b); el.dataset.bank = String(b); el.dataset.short = b + ' · ' + C.bankName(b); el.setAttribute('aria-label', 'Choose effect bank, current ' + C.bankName(b)); el.title = 'Effect bank: ' + C.banks.map(b => 'Alt+' + b.id + ' ' + b.name).join(' · ') + ' (tap to choose; Shift + Solo / Mute on the Mikro; all banks in the ☰ menu)' } app.menu?.refresh() }
  function bankToast(b) {
    const el = document.getElementById('bank-toast'); if (!el) return
    el.textContent = 'Bank ' + b + ' · ' + C.bankName(b); el.dataset.bank = String(b)
    el.hidden = app.fullscreen && !app.state.ui.fsOverlay; el.classList.remove('fading'); void el.offsetWidth
    clearTimeout(bankToastTimer); bankToastTimer = setTimeout(() => { el.classList.add('fading'); bankToastTimer = setTimeout(() => { el.hidden = true }, 450) }, 1300)
  }
  function gateChip() {
    const el = document.getElementById('gate-chip'), g = app.state.gate; if (!el) return
    el.textContent = g.on ? '⊓ Gate' + (g.quantize ? ' ·16' : '') : '⊓ Trigger'; el.setAttribute('aria-pressed', String(g.on)); el.dataset.on = g.on ? '1' : '0'
    el.title = g.on ? 'Gate mode: held keys and pads pop out in ' + g.attackMs + ' ms and back in ' + g.releaseMs + ' ms when released' + (g.quantize ? ', attacks snap to the 1/16 grid' : '') + '. Tap / Alt+G / Shift + Note Repeat = Trigger mode' : 'Trigger mode: each hit plays out on its own. Tap / Alt+G / Shift + Note Repeat = Gate mode'
    app.menu?.refresh()
  }
  function gateToast() {
    const el = document.getElementById('bank-toast'); if (!el) return
    const g = app.state.gate
    el.textContent = g.on ? 'Gate mode · ' + g.attackMs + ' / ' + g.releaseMs + ' ms' + (g.quantize ? ' · 1/16' : '') : 'Trigger mode'; el.dataset.bank = 'gate'
    el.hidden = app.fullscreen && !app.state.ui.fsOverlay; el.classList.remove('fading'); void el.offsetWidth
    clearTimeout(bankToastTimer); bankToastTimer = setTimeout(() => { el.classList.add('fading'); bankToastTimer = setTimeout(() => { el.hidden = true }, 450) }, 1300)
  }
  function favouriteToast(id, on) {
    const el = document.getElementById('bank-toast'); if (!el) return
    el.textContent = C.favouriteToast(id, on); el.dataset.bank = on ? 'fav' : 'unfav'
    el.hidden = app.fullscreen && !app.state.ui.fsOverlay; el.classList.remove('fading'); void el.offsetWidth
    clearTimeout(bankToastTimer); bankToastTimer = setTimeout(() => { el.classList.add('fading'); bankToastTimer = setTimeout(() => { el.hidden = true }, 450) }, 1300)
  }
  // AUTO VJ: the chip in the status line and the pill in ☰ → Play (AUTO · bar count while it runs).
  function autoChip() {
    const info = auto.info(), text = C.autoChipText(info), key = text + '|' + info.state
    if (key === autoShown) return
    autoShown = key
    for (const id of ['auto-chip', 'auto-pill']) {
      const el = document.getElementById(id); if (!el) continue
      el.textContent = id === 'auto-pill' && !info.on ? 'Auto off' : text; el.setAttribute('aria-pressed', String(info.on)); el.dataset.on = info.on ? '1' : '0'; el.dataset.state = info.state
      el.title = info.on ? 'AUTO VJ is playing' + (info.section ? ' (Bank ' + info.section.bank + ' · ' + C.bankName(info.section.bank) + ', bar ' + info.section.bar + ' of ' + info.section.bars + ')' : '') + (info.state === 'follow' ? ': following you, it steps back up after ' + app.state.auto.returnBars + ' quiet bars' : '') + '. Tap / Alt+A / Auto on the Mikro = off' : 'AUTO VJ: the lab plays itself. Tap / Alt+A / Auto on the Mikro = on; play anything to take over'
    }
  }
  function autoToast() {
    const el = document.getElementById('bank-toast'); if (!el) return
    el.textContent = auto.on ? 'AUTO on' : 'AUTO off'; el.dataset.bank = 'auto'
    el.hidden = app.fullscreen && !app.state.ui.fsOverlay; el.classList.remove('fading'); void el.offsetWidth
    clearTimeout(bankToastTimer); bankToastTimer = setTimeout(() => { el.classList.add('fading'); bankToastTimer = setTimeout(() => { el.hidden = true }, 450) }, 1300)
  }
  // Is the player holding a key or a pad right now? (auto stays under him for as long as he does)
  function playedHolding() { for (const e of engine.entries) { for (const h of e.holds) if (C.isPlayedSource(h.source)) return true; for (const h of e.gholds) if (C.isPlayedSource(h.source)) return true } return false }
  function autoCtx() {
    const a = app.state.auto
    return { bpm: app.state.metronome.bpm, energy: a.energy, variety: a.variety, favourites: a.favourites, returnBars: a.returnBars, flash: a.flash, heard: autoEar.active ? autoEar.energy : null, surge: autoEar.surge, holding: playedHolding(), world: () => C.autoWorld(app.state) }
  }
  // Play the scheduler's events: a hit is a tap, a bed is a held key, a level is its pressure.
  function autoRun(events) {
    const gi = app.state.globalIntensity, t = now(), lab = events.length ? grooveBeat(t) : 0
    for (const ev of events) {
      // t / lab = when it was really played (s, and the groove beat then); ev.beat = where it belongs.
      autoLog.push(Object.assign({ t, lab }, ev)); if (autoLog.length > 600) autoLog.splice(0, 200)
      const pad = ev.tune ? Object.assign({ effect: ev.id }, ev.tune) : undefined
      if (ev.type === 'hit') app.fire(ev.id, ev.vel * gi, 'auto', false, pad)
      else if (ev.type === 'hold') app.fire(ev.id, ev.level * gi, 'auto:bed', true, pad)
      else if (ev.type === 'level') engine.pressure(ev.id, C.clamp(ev.level * gi, 0, 1), 'auto:bed')
      else if (ev.type === 'release') app.release(ev.id, 'auto:bed')
      else if (ev.type === 'shape') app.setShape(ev.to)
      else if (ev.type === 'state') app.midi?.leds()
    }
  }
  // Beat position at time t: the metronome's while it runs, the free-running sync clock otherwise.
  function beatPos(t) { const bpm = app.state.metronome.bpm; return metro.on ? Math.max(0, t - metro.start) * bpm / 60 : syncClock.pos + (syncClock.last != null ? Math.max(0, t - syncClock.last) : 0) * bpm / 60 }
  // The groove's own beat count (Bank 8): the lab beat + the groove's bar offset (tap tempo / Shift+Enter).
  function grooveBeat(t) { return groove.clock.beat(beatPos(t)) }
  function stripChip() { const el = document.getElementById('strip-chip'); if (el) { el.textContent = '≋ ' + C.stripModeName(app.state.strip.mode); el.title = 'Touch strip: ' + C.stripModeName(app.state.strip.mode) + '. Tap, Shift + strip or Perform on the Mikro, or \\ on a keyboard = next mode' } }
  // 2026-11-28 Effect spot + Follow hands: the status-line badges, the ☰ pills, the toast, the ring.
  const ringEl = document.createElement('div'); ringEl.id = 'spot-ring'; ringEl.hidden = true; ringEl.setAttribute('aria-hidden', 'true'); ringEl.append(document.createElement('i')); document.body.append(ringEl)
  let ringKey = '', ringShown = false, followHands = null, handSeen = null
  const handPrev = { A: null, B: null }
  function spotHow() { const s = app.state.spot; return s.source === 'hand' ? 'hand A moves it' : s.source === 'strip' ? 'the touch strip moves it (Shift+drag orbits)' : 'drag on the cloud to move it (Shift+drag orbits)' }
  function spotChip() {
    const s = app.state.spot, f = app.state.follow
    const badge = document.getElementById('spot-badge'); if (badge) { badge.hidden = !s.on; badge.title = 'Effect spot is on: ' + spotHow() + ' (Alt+P = off)' }
    const fb = document.getElementById('follow-badge'); if (fb) { fb.hidden = !f.on; fb.dataset.live = f.on && app.hands?.on ? '1' : '0'; fb.title = 'Follow hands is on' + (app.hands?.on ? '' : ' (waiting for ✋ Camera hands)') + ' (Alt+O = off)' }
    for (const [id, on, label] of [['spot-pill', s.on, 'Spot'], ['follow-pill', f.on, 'Follow']]) { const el = document.getElementById(id); if (el) { el.textContent = label + (on ? ' on' : ' off'); el.dataset.on = on ? '1' : '0'; el.setAttribute('aria-pressed', String(on)) } }
  }
  function spotToast(text) {
    const el = document.getElementById('bank-toast'); if (!el) return
    el.textContent = text; el.dataset.bank = 'spot'
    el.hidden = app.fullscreen && !app.state.ui.fsOverlay; el.classList.remove('fading'); void el.offsetWidth
    clearTimeout(bankToastTimer); bankToastTimer = setTimeout(() => { el.classList.add('fading'); bankToastTimer = setTimeout(() => { el.hidden = true }, 450) }, 1600)
  }
  // Ferrofluid: the badge, the ☰ pill, the ⚡ Pulse chip.
  function ferroChip() {
    const f = app.state.ferro, fs = app.state.fsim
    const globs = simOn() && fs.engine === 'globs'
    document.getElementById('globs-polarity').hidden = !globs || f.source !== 'touch'
    const b = document.getElementById('ferro-badge'); if (b) { b.hidden = !f.on || (globs && f.source === 'touch'); b.textContent = '🧲 ' + (simOn() ? (fs.engine === 'globs' ? 'Globs 3D' : 'Ferro Sim') : C.FERRO_PRESETS[f.preset]?.name || 'Ferro') }
    const sp = document.getElementById('fsim-pill'); if (sp) { const on = simOn(); sp.textContent = on ? 'Sim on' : 'Sim off'; sp.dataset.on = on ? '1' : '0'; sp.setAttribute('aria-pressed', String(on)) }
    const pl = document.getElementById('ferro-pill'); if (pl) { pl.textContent = f.on ? 'Ferro on' : 'Ferro off'; pl.dataset.on = f.on ? '1' : '0'; pl.setAttribute('aria-pressed', String(f.on)) }
    const pu = document.getElementById('ferro-pulse'); if (pu) pu.hidden = !f.on
    engineChip(); speedChip(); fsimDotsShow(); containerChip()
  }
  function engineChip() {
    const el = document.getElementById('fsim-engine'); if (!el) return
    const gl = app.state.fsim.engine === 'globs'
    el.textContent = gl ? '🫧 Globs 3D' : '💧 Classic'
    el.dataset.on = simOn() && gl ? '1' : '0'
    el.title = 'Ferro Sim version: ' + (gl ? 'Liquid Globs 3D (lava-lamp droplets & necks)' : 'Classic (GPU particle fluid)') + ' (tap = switch)'
  }
  // v0.20.0 the ☰ → Container pill: Round → Big → Obstacles · Pegs → · Bars → · Mixed.
  const FSIM_CONTAINER_STEPS = [['round', 'pegs'], ['big', 'pegs'], ['obstacles', 'pegs'], ['obstacles', 'bars'], ['obstacles', 'mixed']]
  function containerLabel() { const f = app.state.fsim; return f.container === 'round' ? '◯ Round' : f.container === 'big' ? '▭ Big' : '⬚ ' + (f.obstacles === 'bars' ? 'Bars' : f.obstacles === 'mixed' ? 'Mixed' : 'Pegs') }
  function containerChip() { const el = document.getElementById('fsim-container'); if (!el) return; el.textContent = containerLabel(); el.dataset.on = simOn() ? '1' : '0'; el.title = 'Ferro Sim container: ' + containerLabel() + ' (tap = next: Round · Big · Pegs · Bars · Mixed)' }
  // v0.19.0 the speed chip (status line, while the sim runs): tap = the next speed in FSIM_SPEED_STEPS.
  const FSIM_SPEED_STEPS = [.2, .3, .4, .6, .8, 1]
  function speedChip() { const el = document.getElementById('fsim-speed'); if (!el) return; el.hidden = !simOn(); const v = app.state.fsim.speed; el.textContent = (v < .7 ? '🐢 ' : '🐇 ') + (+v.toFixed(2)) + '×'; el.title = 'Ferro Sim speed ' + (+v.toFixed(2)) + '× (tap = next: ' + FSIM_SPEED_STEPS.join(' · ') + '; Settings → Ferro Sim → speed)' }
  function speedNext() { const v = app.state.fsim.speed, nx = FSIM_SPEED_STEPS.find(x => x > v + 1e-6) ?? FSIM_SPEED_STEPS[0]; app.setFsimSpeed(nx); spotToast('Ferro Sim speed ' + nx + '×') }
  // v0.19.0 the bank chip / Mikro step: the effect banks, plus Ferro pull and Ferro FX while the sim runs.
  function bankNext(delta) { const ids = simOn() ? C.allBankIds() : C.bankIds(), i = ids.indexOf(app.state.bank || 1); return ids[((i < 0 ? 0 : i) + delta + ids.length * 4) % ids.length] }
  // Sim on → the pads become Ferro pull (the bank before is kept in fsim.bankBefore); sim off → back to it, unless
  // he picked a non-Ferro bank by hand meanwhile (then his pick stays).
  function fsimBankSwitch(on) {
    const fs = app.state.fsim, b = app.state.bank || 1
    if (on) { if (!C.isFerroBank(b)) { fs.bankBefore = b; app.setBank(9, 'sim') } }
    else { if (C.isFerroBank(b)) app.setBank(fs.bankBefore && !C.isFerroBank(fs.bankBefore) ? fs.bankBefore : 1, 'sim'); fs.bankBefore = 0 }
    app.changed()
  }
  // v0.19.0 the 16 Ferro pull spots as faint dots in the window (Settings → Ferro Sim → show the spots); a dot
  // lights while its spot pulls. Placed from the window's place on screen (cloud ferroWindow).
  let dotsEl = null, dotsKey = ''
  function fsimDotsShow() {
    const on = simOn() && (app.state.bank || 1) === 9 && app.state.fsim.dots >= .5
    if (!dotsEl) { dotsEl = document.getElementById('fsim-dots'); if (dotsEl && !dotsEl.children.length) for (let i = 0; i < 16; i++) { const d = document.createElement('i'); d.dataset.i = String(i); d.title = 'Ferro pull pad ' + (i + 1) + ': ' + C.fsimPadSpotLabel(i).name; dotsEl.append(d) } }
    if (dotsEl) dotsEl.hidden = !on
    if (!on) dotsKey = ''
    return on
  }
  function fsimDotsFrame() {
    if (!dotsEl || dotsEl.hidden) return
    const win = renderer?.ferroWindow?.(); if (!win || !win.on) return
    const r = canvas.getBoundingClientRect(), R = win.r * r.height / 2, cx = r.left + r.width / 2, cy = r.top + r.height / 2 - (win.cy || 0) * r.height / 2
    const key = [r.left, r.top, r.width, r.height, win.r, win.cy].map(v => Math.round(v * 100)).join(',') + (win.geo ? win.geo.key : '')
    if (key !== dotsKey) { dotsKey = key; for (const d of dotsEl.children) { const sp = C.fsimPadSpot(+d.dataset.i, win.geo); d.style.left = (cx + sp.x * R) + 'px'; d.style.top = (cy - sp.y * R) + 'px' } }
    const lit = new Float32Array(16)
    for (const p of fsimCtl.pts.values()) { const m = /fpull-(\d+)$/.exec(p.id); if (m) lit[+m[1]] = Math.max(lit[+m[1]], p.s) }
    for (const d of dotsEl.children) { const v = lit[+d.dataset.i]; d.classList.toggle('lit', v > .03); d.style.setProperty('--lit', Math.min(1, v).toFixed(2)) }
  }
  // v0.20.0 (task-1315) "Show touch points" (Settings → Ferro Sim, on by default in 0.20.0): a ring at every active
  // pull point (fingers, pads, Eco, Ferro FX), its size and brightness = how hard it pulls now (s × gain), so on the
  // phone each finger shows that it pulls where it touches, and how hard. Fingers white, pads amber, pushes red.
  let ringsEl = null
  const ringPool = []
  function fsimRingsFrame() {
    if (!ringsEl) ringsEl = document.getElementById('fsim-rings')
    if (!ringsEl) return
    const on = simOn() && app.state.fsim.rings >= .5
    const win = on ? renderer?.ferroWindow?.() : null
    if (!on || !win || !win.on) { if (!ringsEl.hidden) ringsEl.hidden = true; return }
    ringsEl.hidden = false
    const r = canvas.getBoundingClientRect(), R = win.r * r.height / 2, cx = r.left + r.width / 2, cy = r.top + r.height / 2 - (win.cy || 0) * r.height / 2
    const pts = fsimCtl.activePoints().filter(p => p.s > .02)
    while (ringPool.length < pts.length) { const el = document.createElement('i'); ringsEl.append(el); ringPool.push(el) }
    ringPool.forEach((el, i) => {
      const p = pts[i]; if (!p) { if (el.style.display !== 'none') el.style.display = 'none'; return }
      const q = C.fsimToSim(p.x, p.y, fsimCtl.geo), x = cx + (q[0] - .5) * 2 * R, y = cy - (q[1] - .5) * 2 * R, k = Math.min(1.5, p.s * (p.gain || 1)), d = 18 + 46 * k
      el.style.display = ''; el.className = p.sign < 0 ? 'push' : p.kind === 'touch' ? 'touch' : 'pad'
      el.style.transform = 'translate(' + (x - d / 2).toFixed(1) + 'px,' + (y - d / 2).toFixed(1) + 'px)'; el.style.width = el.style.height = d.toFixed(1) + 'px'; el.style.opacity = (.35 + .5 * Math.min(1, k)).toFixed(2)
    })
  }
  // Once per frame (ferro on): the magnet from a hand, the triggers (beat / 🎤 bass), the fluid step.
  function ferroFrame(t, dt, heard) {
    const f = app.state.ferro
    if (f.source === 'hand' && app.hands?.on && app.hands.last?.hands) {
      const h = app.hands.last.hands, useB = app.state.spot.on && app.state.spot.source === 'hand'
      const H = useB ? h.B : (h.A || h.B), p = H && C.spotFromHand(H), win = renderer?.ferroWindow?.()
      if (p && win) { const m = C.magnetFromNdc(p.x, p.y, canvas.width / Math.max(1, canvas.height), win.r, win.cy, ...winExt(win)); app.setMagnet(m.x, m.y, false) }
      // Ferro Sim: closing that hand holds the magnet on (pinch = full); hand B moves the second magnet.
      if (simOn()) {
        fsimHold = H ? (H.pinched ? 1 : C.clamp((.6 - (H.open ?? 1)) / .5, 0, 1)) : 0
        const H2 = useB ? h.A : h.B, p2 = H2 && H2 !== H && C.spotFromHand(H2)
        if (p2 && win) { const m2 = C.magnetFromNdc(p2.x, p2.y, canvas.width / Math.max(1, canvas.height), win.r, win.cy, ...winExt(win)); app.state.fsim.m2X = m2.x; app.state.fsim.m2Y = m2.y }
      }
    } else if (simOn() && f.source !== 'touch') fsimHold = 0
    const b = beatPos(t)
    if (f.trigger === 'beat') {
      if (ferroBeat != null && b > ferroBeat) for (const ev of C.ferroBeatPulses(ferroBeat, b, f.every, f.accentAt)) fz().pulse(ev.accent ? f.accentAmt : 1, ev.accent ? { accent: true, x: f.accentX, y: f.accentY } : {})
    } else if (f.trigger === 'audio' && heard && heard.onset > 0 && heard.bass > .3) {
      const since = (b - ferroAudioAt)
      if (since >= f.every * .9) { fz().pulse(C.clamp(heard.bass, .5, 1.3)); ferroAudioAt = b }
      else if (f.accentAmt > 0 && since >= .5) fz().pulse(f.accentAmt * C.clamp(heard.bass, .4, 1), { accent: true, x: f.accentX, y: f.accentY })
    }
    ferroBeat = b
    const ts = Number.isFinite(stripFx.timeScale) ? Math.max(0, Math.min(1, stripFx.timeScale)) : 1
    if (simOn()) return null
    ferro.step(dt * ts, f)
    return ferro.uniforms(ferroU)
  }
  // Ferro Sim, once per frame (after ferroFrame's magnet and triggers): the effects' levels → its forces, the
  // controller step, the uniform pack for the GPU (which integrates the particles in render/ferro-sim.js).
  function fsimFrame(dt, heard) {
    const fs = app.state.fsim
    for (const k of ['swirl', 'stir', 'wave', 'shake', 'pull', 'push', 'down', 'up']) fsimFx[k] = 0
    for (const [id, force] of Object.entries(C.FSIM_EFFECT_FORCES)) { const i = C.effectIds.indexOf(id); if (i >= 0) fsimFx[force] = Math.max(fsimFx[force], fx[i] || 0) }
    const ts = Number.isFinite(stripFx.timeScale) ? Math.max(0, Math.min(1, stripFx.timeScale)) : 1
    // (v0.19.0: a finger on the window is its own pull point, so touch no longer holds magnet 1 on; Eco / the render
    // tool (fsimHoldNow) and a closing camera hand still do)
    const hold = fsimHoldNow != null ? fsimHoldNow : app.state.ferro.source === 'touch' ? 0 : fsimHold
    // a finger point whose pointer is gone (no up / cancel arrived) lets go
    for (const p of fsimCtl.pts.values()) if (p.kind === 'touch' && p.held && !p.id.startsWith('render:') && !Array.from(fsimTouch.values()).includes(p.id)) fsimCtl.lift(p.id)
    // v0.20.0 the container this frame (the renderer fits it to the screen; null until its first frame = Round)
    { const g = renderer?.ferroWindow?.()?.geo || null; fsimCtl.geo = g && g.kind === fs.container ? g : fs.container === 'round' ? null : C.fsimGeometry(fs.container, fs.obstacles, canvas.width / Math.max(1, canvas.height), viewLast.top, viewLast.bottom) }
    fsimCtl.step(dt * ts, fs, app.state.ferro, { hold, audio: heard })
    // v0.21.0: the frame runs with his settings capped by the quality level (count, rate, display, substeps)
    const qc = C.fsimQualityCaps(fs, qualityLevel()); Object.assign(fsimEff, fs); fsimEff.count = qc.count; fsimEff.rate = qc.rate; fsimEff.display = qc.display
    const u = fsimCtl.uniforms(fsimEff, { fx: fsimFx }, fsimU)
    // (the renderer puts the Effect spot in: it knows where the window sits on screen)
    const out = { u, mags: fsimCtl.magnets(fs, fsimM, fsimK), kinds: fsimK, container: fs.container, obstacles: fs.obstacles, engine: fs.engine || 'classic', lavaLamp: fs.lavaLamp, globBreakup: fs.globBreakup, globGloss: fs.globGloss, audio: heard || null, simDt: fsimCtl.simDt, count: qc.count, fluid: fs.fluid, rate: qc.rate, display: qc.display, sub: qc.sub, quality: qc.level, spikes: fs.spikes, ink: fs.ink, reset: fsimReset || u[39] > 0 }
    fsimReset = false
    return out
  }
  // 2026-11-28 (v0.18.1, task-1311) What covers the canvas, as shares of its height from the top: the top bar
  // (and its chip row) and the pad grid. The ferro window fits between them (core ferroWindowLayout). Measured at
  // most every .4 s; nothing is measured in render mode or full screen (no bar, no pads there).
  let viewAt = -1e9, viewLast = { top: 0, bottom: 1 }, healthAt = -1e9, healthLast = null
  // ---- v0.21.0 (2026-11-30, task-1329) Ferro Sim quality ----------------------------------------------------------------
  function softwareGpu() { return C.fsimSoftwareGpu(renderer?.glInfo?.()?.gpu) }
  function qualityLevel() { const q = app.state.fsim.quality; return q === 'auto' || !C.FSIM_QUALITY[q] ? fsimQ.level : q }
  function qualityLabel() { const q = app.state.fsim.quality, lv = C.FSIM_QUALITY[qualityLevel()].name; return q === 'auto' ? 'Auto → ' + lv + (fsimQ.why ? ' (' + fsimQ.why + ')' : '') : lv }
  // Auto starts over at High, or at Low on a software GPU (with a one-time notice saying what to change in Chrome).
  function qualityStart() {
    const soft = softwareGpu()
    fsimQ.reset(soft ? 'low' : 'high', soft ? 'Chrome is drawing on the CPU (' + String(renderer?.glInfo?.()?.gpu || 'software').replace(/^ANGLE \(/, '').split(',').slice(0, 2).join(',').slice(0, 48) + ')' : '')
    qualityApplied(false)
    if (soft && simOn() && !fsimSoftNoticed) { fsimSoftNoticed = true; app.notice('Ferro Sim is slow here: Chrome is drawing without the graphics card (software rendering). Chrome → Settings → System → "Use graphics acceleration when available" on, then Relaunch. Running at Low quality until then.') }
  }
  // A level change: the canvas takes the new pixel budget; the count cap may bring a fresh blob (the GPU reseeds).
  function qualityApplied(stepped) {
    fsimQKey = qualityLevel() + '|' + simOn(); resize()
    if (stepped) { spotToast('Ferro Sim quality → ' + C.FSIM_QUALITY[qualityLevel()].name + ' (Auto: ' + fsimQ.why + ')'); if (!panelEl.hidden) app.panel.render() }
  }
  const shown = el => { if (!el || el.hidden) return null; const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') return null; const b = el.getBoundingClientRect(); return b.height > 0 && b.width > 0 ? b : null }
  function ferroView(t) {
    if (t - viewAt < .4 && t >= viewAt) return viewLast
    viewAt = t
    const r = canvas.getBoundingClientRect(); let top = 0, bottom = 1
    if (r.height > 0 && !renderMode && !app.fullscreen) {
      for (const el of document.querySelectorAll('.hud, .hud-status')) { const b = shown(el); if (b && b.top < r.top + r.height * .4) top = Math.max(top, (b.bottom - r.top) / r.height) }
      // v0.20.1 (task-1328): the first pad's top, not the pad section's: the section's top padding holds the phone's
      // status-bar inset (safe-top) + 12 px, ~49 CSS px on the S24 Ultra, which the Big container left empty.
      const pe = document.getElementById('pads'), b = shown(pe) && (shown(pe.firstElementChild) || shown(pe)); if (b && b.top > r.top + r.height * .3) bottom = Math.min(bottom, (b.top - r.top) / r.height)
    }
    viewLast = { top: +C.clamp(top, 0, .8).toFixed(4), bottom: +C.clamp(bottom, 0, 1).toFixed(4) }
    return viewLast
  }
  // Diagnostics (Settings → 15 / Diagnostics, the live link's catalogue): the GL this page got, the screen, the
  // ferro mode, its window, and the fluid's health sampled about once a second while a ferro mode is on.
  function diagnostics() {
    const gi = renderer?.glInfo?.() || null, win = renderer?.ferroWindow?.() || null, f = app.state.ferro
    return {
      version: root.VIZLAB_VERSION || '', apk: !/^https?:$/.test(location.protocol) || location.hostname === 'localhost', gl: gi,
      dpr: +(devicePixelRatio || 1).toFixed(2), css: [innerWidth, innerHeight], canvas: [canvas.width, canvas.height], particles: app.state.particles,
      mode: f.on ? (simOn() ? 'Ferro Sim ' + Math.round(app.state.fsim.count / 1024) + 'k' : 'Ferrofluid ' + (C.FERRO_PRESETS[f.preset]?.name || f.preset)) : 'off',
      shape: C.shapes[app.state.shape], bank: app.state.bank || 1, pads: !!app.state.pads.visible, trigger: f.trigger,
      window: win && f.on ? { r: +win.r.toFixed(3), cy: +(win.cy || 0).toFixed(3) } : null, view: f.on ? viewLast : null, cloud: healthLast,
      touch: simOn() ? app.fsimTouchStats() : null, container: simOn() ? containerLabel() : null,
      quality: simOn() ? { setting: app.state.fsim.quality, level: qualityLevel(), why: fsimQ.why, frameMs: +fsimQ.lastMs.toFixed(1), software: softwareGpu() } : null
    }
  }
  function diagLines(d = diagnostics()) {
    const g = d.gl || {}, c = d.cloud
    return [
      'Visualizer Lab ' + d.version + (d.apk ? ' (app)' : ' (web)') + ' · ' + (g.gpu || 'GPU ?'),
      'WebGL ' + (g.webgl || '?') + ' · float targets ' + (g.floatRT ? 'yes' : 'no') + ' · half-float ' + (g.halfRT ? 'yes' : 'no') + ' · float filter ' + (g.floatLinear ? 'yes' : 'no'),
      'Fragment precision: float high ' + (g.fsFloat?.high || '?') + ', medium ' + (g.fsFloat?.medium || '?') + ' · int high ' + (g.fsInt?.high || '?') + ', medium ' + (g.fsInt?.medium || '?') + ' (bits/range)',
      'Screen ' + d.css.join('×') + ' CSS px · DPR ' + d.dpr + ' · canvas ' + d.canvas.join('×') + ' · ' + d.particles + ' particles',
      'Mode: ' + d.mode + ' · shape ' + d.shape + ' · bank ' + d.bank + ' · pads ' + (d.pads ? 'on' : 'off') + (d.window ? ' · window r ' + d.window.r + ' at ' + d.window.cy + ' · free ' + d.view.top + '–' + d.view.bottom : ''),
      'Fluid: ' + (!c ? (d.mode === 'off' ? 'ferro off' : 'measuring…') : c.error ? 'readback failed: ' + c.error : 'spread ' + c.spread + ' · box ' + c.box.join(' ') + ' · on screen ' + Math.round(c.onScreen * 100) + ' % · n ' + c.n + (c.bad ? ' · ' + c.bad + ' bad' : '')),
      d.quality ? 'Quality: ' + qualityLabel() + (d.quality.frameMs ? ' · last frame ' + d.quality.frameMs + ' ms' : '') + (d.quality.software ? ' · SOFTWARE RENDERING: Chrome is drawing on the CPU, not the graphics card' : '') : 'Quality: (Ferro Sim off)',
      d.touch ? 'Touch: fingers down ' + d.touch.fingers + ' · pull points ' + d.touch.points + ' · container ' + d.container + ' · since launch: ' + d.touch.down + ' down, ' + d.touch.up + ' up, most at once ' + d.touch.maxFingers + ', pointercancel ' + d.touch.cancel + ', lostpointercapture ' + d.touch.lost : 'Touch: (Ferro Sim off)'
    ]
  }
  // One line (≤ 160 chars) for the live link's catalogue (the bridge keeps its `page` string).
  function diagCompact(d = diagnostics()) {
    const g = d.gl || {}, c = d.cloud
    return ['v' + d.version, g.gpu ? g.gpu.replace(/\s*\(TM\)/g, '').replace(/^ANGLE \(/, '').slice(0, 34) : 'gpu?', 'fi' + (g.fsInt?.medium || '?'), 'f32rt' + (g.floatRT ? 1 : 0), 'dpr' + d.dpr, d.canvas.join('x'), d.mode.replace(/^Ferrofluid Ferro /, 'fe:').replace(/^Ferro Sim /, 'sim:'),
      d.window ? 'w' + d.window.r + '@' + d.window.cy : '', d.quality ? 'q:' + d.quality.setting + '>' + d.quality.level + (d.quality.frameMs ? '@' + Math.round(d.quality.frameMs) + 'ms' : '') : '', d.touch ? 'f' + d.touch.fingers + 'p' + d.touch.points + 'c' + d.touch.cancel + 'l' + d.touch.lost + 'max' + d.touch.maxFingers : '', c && !c.error ? 'spread' + c.spread + ' on' + c.onScreen : c && c.error ? 'readback-err' : ''].filter(Boolean).join(' ').slice(0, 160)
  }
  function diagShow() { const el = document.getElementById('diag-lines'); if (el && el.offsetParent !== null) el.textContent = diagLines().join('\n') }
  function diagOpen() { const el = document.getElementById('diag-lines'); return !!(el && !panelEl.hidden && el.offsetParent !== null) }
  // the live link's 15 s report: one fresh fluid sample first (one small readback every 15 s)
  function refreshHealth() { if (app.state.ferro.on && renderer) healthLast = renderer.ferroHealth?.(app.state.ferro.on ? ferroView(-1e9) : null) || null; return healthLast }
  Object.assign(app, { diagnostics, diagLines, diagCompact, refreshHealth, ferroHealth: () => renderer?.ferroHealth?.(app.state.ferro.on ? ferroView(-1e9) : null) || null })
  // Ferrofluid: a drag on the window moves the magnet (touch source). With the spot on (touch) the spot goes too.
  let magDrag = null
  const magDragWanted = e => app.state.ferro.on && app.state.ferro.source === 'touch'
  function magPointer(e) { const p = C.spotFromPointer(e.clientX, e.clientY, canvas.getBoundingClientRect()), win = renderer?.ferroWindow?.(); if (!win) return; const m = C.magnetFromNdc(p.x, p.y, canvas.width / Math.max(1, canvas.height), win.r, win.cy, ...winExt(win)); app.setMagnet(m.x, m.y, false) }
  // v0.19.0 (task-1313) Ferro Sim: EVERY finger held on the window is its own pull point at that spot (); the first finger also moves magnet 1 (kick pulses fire
  // there). A mouse is one finger. Lifting lets that point fade with the release envelope; cancel, lost capture,
  // a hidden page and a pointer that vanished all let go (no stuck magnets).
  // v0.20.1 how far lab coordinates reach in the window (Ferro Sim's container; ±1 for Round and the bead mode)
  function winExt(win) { return simOn() && win && win.geo ? C.fsimExt(win.geo) : [1, 1] }
  function magAt(e) { const p = C.spotFromPointer(e.clientX, e.clientY, canvas.getBoundingClientRect()), win = renderer?.ferroWindow?.(); if (!win) return null; return C.magnetFromNdc(p.x, p.y, canvas.width / Math.max(1, canvas.height), win.r, win.cy, ...winExt(win)) }
  let spotSeq = 0
  function touchLift(id) { const k = fsimTouch.get(id); fsimTouch.delete(id); if (k) fsimCtl.lift(k) }
  // v0.20.0 (task-1315): every finger is an EQUAL, independent pull at exactly the spot under it. The first finger
  // still places magnet 1 (where ⚡ Pulse magnet 1 fires after the fingers lift), but while fingers are down the
  // beat / 🎤 kicks go to every finger alike (core FerroSim.pulse), so finger 1 no longer out-pulls finger 2.
  canvas.addEventListener('pointerdown', e => {
    if (!magDragWanted(e)) return
    if (simOn() && !e.shiftKey) {
      const m = magAt(e); if (!m) return
      const key = 'touch:' + e.pointerId + ':' + (++spotSeq)
      touchLift(e.pointerId); fsimCtl.press(key, m.x, m.y, 1, {
        kind: 'touch', hold: true, sign: app.state.fsim.engine === 'globs' && app.repelTouches ? -1 : 1
      }); fsimTouch.set(e.pointerId, key)
      touchStat.down++; touchStat.maxFingers = Math.max(touchStat.maxFingers, fsimTouch.size)
      try { canvas.setPointerCapture(e.pointerId) } catch (_) {}
      if (magDrag == null) { magDrag = e.pointerId; app.setMagnet(m.x, m.y, false) }
      return
    }
    if (e.pointerType === 'touch' && e.isPrimary === false) return
    magDrag = e.pointerId; try { canvas.setPointerCapture(e.pointerId) } catch (_) {} magPointer(e)
  })
  canvas.addEventListener('pointermove', e => {
    if (fsimTouch.has(e.pointerId)) { const k = fsimTouch.get(e.pointerId), m = magAt(e); if (k && m) fsimCtl.move(k, m.x, m.y); if (magDrag === e.pointerId && m) app.setMagnet(m.x, m.y, false); return }
    if (magDrag === e.pointerId) magPointer(e)
  })
  // up and cancel let go; a LOST capture no longer does (v0.20.0: it can fire while the finger is still down, and
  // the finger then stopped pulling): it is counted, and the window-level up / cancel / move below keep that finger.
  for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) canvas.addEventListener(n, e => {
    if (n === 'lostpointercapture') { if (fsimTouch.has(e.pointerId)) touchStat.lost++; return }
    if (fsimTouch.has(e.pointerId)) touchStat[n === 'pointercancel' ? 'cancel' : 'up']++
    touchLift(e.pointerId); if (magDrag === e.pointerId) { magDrag = null; app.changed() }
  })
  for (const n of ['pointerup', 'pointercancel']) window.addEventListener(n, e => { if (!fsimTouch.has(e.pointerId)) return; touchStat[n === 'pointercancel' ? 'cancel' : 'up']++; touchLift(e.pointerId); if (magDrag === e.pointerId) { magDrag = null; app.changed() } })
  window.addEventListener('pointermove', e => { if (e.target === canvas || !fsimTouch.has(e.pointerId)) return; const k = fsimTouch.get(e.pointerId), m = magAt(e); if (k && m) fsimCtl.move(k, m.x, m.y) })
  const touchLiftAll = () => { for (const id of Array.from(fsimTouch.keys())) touchLift(id); magDrag = null }
  window.addEventListener('blur', touchLiftAll)
  document.addEventListener('visibilitychange', () => { if (document.hidden) touchLiftAll() })
  // Once per frame: hand A moves the spot (hand B's pinch opening sets its radius), Follow hands gets the
  // hands' screen positions and speeds, and the ring is placed.
  function spotFrame(dt) {
    const s = app.state.spot, f = app.state.follow, last = app.hands?.on ? app.hands.last : null, h = last?.hands || null
    if (s.on && s.source === 'hand' && h) {
      const p = C.spotFromHand(h.A || h.B)
      if (p) app.setSpotPos(p.x, p.y, false)
      if (s.handRadius && h.A && h.B) { const r = C.radiusFromOpen(h.B.open); if (r != null) { s.radius = r; app.panel?.updateParam?.('spot.radius') } }
    }
    followHands = null
    if (f.on && h) {
      const fresh = last !== handSeen, t = performance.now() / 1000; handSeen = last
      const list = []
      for (const r of ['A', 'B']) {
        const H = h[r], p = H && C.spotFromHand(H)
        if (!p) { handPrev[r] = null; continue }
        let prev = handPrev[r]
        if (!prev) prev = handPrev[r] = { x: p.x, y: p.y, t, vx: 0, vy: 0 }
        else if (fresh && t > prev.t) { const k = Math.min(.25, t - prev.t), a = .5; prev.vx += ((p.x - prev.x) / Math.max(.016, k) - prev.vx) * a; prev.vy += ((p.y - prev.y) / Math.max(.016, k) - prev.vy) * a; prev.x = p.x; prev.y = p.y; prev.t = t }
        else { const d = Math.exp(-dt * 4); prev.vx *= d; prev.vy *= d }
        list.push({ x: p.x, y: p.y, vx: C.clamp(prev.vx, -6, 6), vy: C.clamp(prev.vy, -6, 6), grab: !!H.pinched })
      }
      followHands = list.length ? list : null
    } else { handPrev.A = handPrev.B = null }
    // The ring: a faint circle (outer = where the effect fades out, inner dotted = full strength).
    const show = s.on && s.ring && (!app.fullscreen || s.ringFs)
    ringShown = show
    if (!show) { if (!ringEl.hidden) { ringEl.hidden = true; ringKey = '' } return }
    const rect = canvas.getBoundingClientRect(), g = C.spotRing(s, rect.width, rect.height)
    const key = Math.round(g.cx) + ',' + Math.round(g.cy) + ',' + Math.round(g.r) + ',' + Math.round(g.inner)
    if (key === ringKey) return
    ringKey = key; ringEl.hidden = false
    ringEl.style.transform = 'translate(' + (rect.left + g.cx - g.r).toFixed(1) + 'px,' + (rect.top + g.cy - g.r).toFixed(1) + 'px)'
    ringEl.style.width = ringEl.style.height = (2 * g.r).toFixed(1) + 'px'
    const inner = ringEl.firstChild; inner.style.width = inner.style.height = (2 * g.inner).toFixed(1) + 'px'; inner.hidden = g.inner < 4
  }
  // Drag on the cloud moves the spot (while it is on and not on hand A); Shift+drag still orbits.
  let spotDrag = null
  const spotDragWanted = e => app.state.spot.on && app.state.spot.source !== 'hand' && !e.shiftKey
  function spotPointer(e) { const p = C.spotFromPointer(e.clientX, e.clientY, canvas.getBoundingClientRect()); app.setSpotPos(p.x, p.y, false) }
  canvas.addEventListener('pointerdown', e => { if (!spotDragWanted(e) || (e.pointerType === 'touch' && e.isPrimary === false)) return; spotDrag = e.pointerId; try { canvas.setPointerCapture(e.pointerId) } catch (_) {} spotPointer(e) })
  canvas.addEventListener('pointermove', e => { if (spotDrag === e.pointerId) spotPointer(e) })
  for (const n of ['pointerup', 'pointercancel']) canvas.addEventListener(n, e => { if (spotDrag === e.pointerId) { spotDrag = null; app.changed() } })
  // Once per animation frame: apply the latest strip input, glide / spring the gesture,
  // and turn it into the renderer's bend / warp / camera / time values.
  function stripFrame(nowMs) {
    const s = app.state.strip, mode = s.mode
    let amount = 0
    if (mode === 'parameter') { if (stripPending != null) { app.kitStrip(stripPending, true); stripPending = null } }
    else if (mode === 'spot') { if (stripPending != null) { app.setSpotPos(C.spotStripX(stripPending), null, false); stripPending = null } }
    else amount = strip.update(nowMs, s.springMs)
    const out = C.stripApply(C.stripNeutral(), mode, amount, s, app.state.shape)
    if (stripFade) { const v = C.springValue(stripFade.from, nowMs - stripFade.t0, s.springMs); if (v > 0) C.stripApply(out, stripFade.mode, v, s, app.state.shape); else stripFade = null }
    // v0.7: body / hand modulations mapped to a global gesture (Morph, Warp, Orbit, Zoom,
    // Slow time) add to the strip's.
    app.hands?.control.performFx(out, s, app.state.shape); app.body?.control.performFx(out, s, app.state.shape); app.ball?.control.performFx(out, s, app.state.shape); app.lanxi?.performFx(out, s, app.state.shape)
    stripFx = out
    const q = mode === 'parameter' ? -1 : mode === 'spot' ? Math.round((app.state.spot.x + 1) / 2 * 127) : Math.round(amount * 127)
    if (q !== stripLedQ) { stripLedQ = q; if (q >= 0) app.midi?.leds() }
  }
  // Full screen: hide every control (body.fs), Android immersive mode through VizNative
  // (sticky: a swipe shows the bars for a moment), the Fullscreen API on the web, and a
  // history entry so the browser's Back leaves it. Exit by Back, a double-tap or a two-finger
  // tap (TapExit; a single tap never exits), Lock on the Mikro, F11 or Escape.
  const tapExit = new C.TapExit(), fsButton = document.getElementById('fs-toggle'), fsHint = document.getElementById('fs-hint')
  let fsHistory = false, fsDoc = false, fsHintShown = false, fsHintTimer = 0
  function setFullscreen(on, source) {
    on = !!on
    if (on === app.fullscreen) return
    const native = app.midi?.native, body = document.body
    app.fullscreen = on
    if (on) {
      app.close(); app.pads.clear(); tapExit.reset(); body.classList.add('fs')
      if (native?.setImmersive) native.setImmersive({ on: true }).catch(() => {})
      else {
        try { const r = document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }); r?.catch?.(() => {}) } catch (_) {}
        try { history.pushState({ vizFullscreen: 1 }, ''); fsHistory = true } catch (_) {}
      }
      if (!fsHintShown) { fsHintShown = true; fsHint.textContent = C.FS_HINT; fsHint.hidden = false; clearTimeout(fsHintTimer); fsHintTimer = setTimeout(() => { fsHint.hidden = true }, C.FS_HINT_MS) }
    } else {
      body.classList.remove('fs'); tapExit.reset(); clearTimeout(fsHintTimer); fsHint.hidden = true
      if (native?.setImmersive) native.setImmersive({ on: false }).catch(() => {})
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {})
      fsDoc = false
      if (fsHistory) { fsHistory = false; if (source !== 'back') try { history.back() } catch (_) {} }
    }
    fsButton.setAttribute('aria-pressed', String(on)); app.applyFullscreenOverlay(); resize()
  }
  const fsPointer = kind => event => {
    if (!app.fullscreen) return
    const t = performance.now()
    if (kind === 'down') tapExit.pointerDown(event.pointerId, event.clientX, event.clientY, t)
    else if (kind === 'move') tapExit.pointerMove(event.pointerId, event.clientX, event.clientY)
    else if (kind === 'cancel') tapExit.cancel()
    else { const exit = tapExit.pointerUp(event.pointerId, event.clientX, event.clientY, t); if (exit) setFullscreen(false, exit) }
  }
  for (const [name, kind] of [['pointerdown', 'down'], ['pointermove', 'move'], ['pointerup', 'up'], ['pointercancel', 'cancel']]) window.addEventListener(name, fsPointer(kind), true)
  window.addEventListener('popstate', () => { if (app.fullscreen && fsHistory) { fsHistory = false; setFullscreen(false, 'back') } })
  document.addEventListener('fullscreenchange', () => { if (document.fullscreenElement) fsDoc = true; else if (fsDoc && app.fullscreen) { fsDoc = false; setFullscreen(false, 'system') } })
  function syncPadMap() { app.state.kit.pads.forEach((p, i) => { app.state.padMap[i] = p.effect }) }
  function saveNamed() { try { localStorage.setItem(presetsKey, JSON.stringify(saved)); return true } catch (_) { app.notice('Local storage is unavailable or full. Export JSON to keep your preset.'); return false } }
  function saveCurrent() { try { localStorage.setItem(storageKey, C.serialize(app.state)) } catch (_) { app.notice('Autosave unavailable. Export JSON to keep your settings.') } }
  function showError(error) { document.getElementById('error').hidden = false; document.getElementById('error-message').textContent = error.message || String(error); renderer?.dispose(); renderer = null }
  // v0.21.0 (task-1329): in Ferro Sim the backing store stays within the quality level's pixel budget (core
  // fsimCanvasScale; High = 2.4 MP: the phone's 0.75 MP and a 1080p laptop keep full sharpness).
  function resize() {
    const dpr = simOn() ? C.fsimCanvasScale(innerWidth, innerHeight, devicePixelRatio || 1, C.fsimQualityCaps(app.state.fsim, qualityLevel()).budget) : Math.min(devicePixelRatio || 1, 1.5)
    canvas.width = Math.max(1, Math.round(innerWidth * dpr)); canvas.height = Math.max(1, Math.round(innerHeight * dpr)); renderer?.resize(canvas.width, canvas.height)
  }
  function initRenderer() {
    renderer?.dispose()
    try { renderer = root.VizCloud.create(canvas, app.state.particles); renderer.blockOrbit?.(e => spotDragWanted(e) || magDragWanted(e)); renderer.shape(app.state.shape, true); resize(); document.getElementById('error').hidden = true } catch (error) { showError(error) }
  }
  function click(at) {
    if (!audio || audio.state !== 'running' || !app.state.metronome.click) return
    const oscillator = audio.createOscillator(), gain = audio.createGain(), time = audio.currentTime + Math.max(0, at - now())
    oscillator.frequency.value = 1000; gain.gain.setValueAtTime(.035, time); gain.gain.exponentialRampToValueAtTime(.0001, time + .035)
    oscillator.connect(gain); gain.connect(audio.destination); oscillator.start(time); oscillator.stop(time + .04)
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect() }
  }
  function frame(timestamp) {
    if (document.hidden && !renderMode) { request = 0; return }
    const t = timestamp / 1000, rawMs = last ? (t - last) * 1000 : 0, dt = last ? Math.min(.05, Math.max(0, t - last)) : 1 / 60; last = t
    // v0.21.0 Ferro Sim Auto quality: a slow stretch of frames steps it down one level (never in render mode)
    if (!renderMode && simOn() && app.state.fsim.quality === 'auto' && rawMs > 0) { const nl = fsimQ.update(rawMs); if (nl) qualityApplied(true) }
    engine.tempoScale = 120 / Math.max(40, app.state.metronome.bpm)   // Bank 8 rides last a number of beats
    engine.step(t); app.lanxi?.frame(timestamp, dt * 1000); stripFrame(timestamp)
    const due = metro.poll(t)
    if (due >= 0) {
      beatUntil = t + .09; click(due)
      if (app.state.metronome.fires) app.fire(app.state.metronome.effect, app.state.metronome.intensity, 'beat', false)
    }
    // v0.8 tempo sync: an effect with sync = N beats fires once per N beats, locked to the BPM
    // (and to the metronome's downbeat while it runs), so it goes out and in with the tempo.
    syncClock.step(t, app.state.metronome.bpm, metro.on, metro.start)
    for (const e of C.effects) { const c = app.state.effects[e.id]; if (syncClock.due(e.id, c.enabled ? c.sync : 0)) app.fire(e.id, c.syncIntensity, 'sync', false) }
    // 🎤 Listen is read once a frame: it moves the droplet and tells AUTO how much energy is in the room.
    const heard = renderMode ? renderHeard : app.listen?.read(dt)
    // AUTO VJ: step the scheduler on the groove beat (the bar the player tapped in) and play what fell due.
    if (auto.on) { autoEar.update(dt, heard || null, app.state.audio.gain); autoRun(auto.advance(groove.clock.beat(syncClock.pos), autoCtx())); if (auto.curBar !== autoBar || auto.state !== autoState) { autoBar = auto.curBar; autoState = auto.state; autoChip() } }
    beatEl.classList.toggle('beating', t < beatUntil)
    for (let i = 0; i < C.effects.length; i++) {
      const config = app.state.effects[C.effects[i].id]
      fx[i] = config.enabled ? Math.min(C.EFFECT_CLAMP, engine.values[i] * config.amount * engine.gains[i]) : 0
    }
    // Gate mode: right after a gate edge the particles snap to where the effect puts them, so a
    // spike is out (and back in) within a frame or two instead of riding the particle spring.
    // Bank 7 · Droplet: step the drop's surface (envelopes of the 16 droplet effects hold their
    // held part, the 🎤 mic drives it, the Water droplet shape keeps it gently alive).
    for (let i = 0; i < 16; i++) { dropEnv[i] = fx[C.DROPLET_BASE + i]; dropSize[i] = engine.sizes[C.DROPLET_BASE + i] }
    const ts = Number.isFinite(stripFx.timeScale) ? Math.max(0, Math.min(1, stripFx.timeScale)) : 1
    droplet.step(dt * ts, { env: dropEnv, size: dropSize, idle: renderer?.dropLook?.() || 0, audio: heard })
    // 2026-11-04 💬 Conversation visualizer: two orbs from the live / replayed conversation state.
    const conv = app.conversation?.frame(dt) || null
    // Bank 8 · Groove: step the dancer on the groove beat. Its idle beat and its colours only
    // while Bank 8 is selected; a Bank 8 effect fired from elsewhere (tempo sync, Eco) still dances.
    for (let i = 0; i < 16; i++) { const k = C.GROOVE_BASE + i; grvEnv[i] = fx[k]; grvSize[i] = engine.sizes[k]; grvSpeed[i] = engine.entries[k].speed * engine.mods.speed[k] }
    const pose = groove.step(dt, groove.clock.beat(syncClock.pos), { env: grvEnv, size: grvSize, speed: grvSpeed, bank: (app.state.bank || 1) === 8, ambient: app.state.groove.ambient, look: app.state.groove.look, bpm: app.state.metronome.bpm })
    spotFrame(dt)
    const extras = { snap: C.snapAmount(dt, t - engine.lastEdge, app.state.gate.on), beat: syncClock.pos, drop: droplet.uniforms(dropU), dropOn: droplet.active(), conv, groove: pose, hands: followHands, ferro: app.state.ferro.on ? ferroFrame(t, dt, heard) : null }
    if (simOn()) { extras.fsim = fsimFrame(dt, heard); fsimDotsFrame() }
    fsimRingsFrame()
    if (app.state.ferro.on) extras.ferroView = ferroView(t)
    if (renderer) { try { renderer.frame(app.state, fx, dt, engine, stripFx, extras) } catch (error) { showError(error) } }
    // (v0.21.0: only while Settings → Diagnostics is showing; the live link refreshes it before its 15 s report. Each
    // sample is a GPU readback, which stalls the pipeline: 0.20.1 read all 32k particles every second in normal use.)
    if (app.state.ferro.on && renderer && t - healthAt >= 1 && diagOpen()) { healthAt = t; healthLast = renderer.ferroHealth?.(extras.ferroView) || null; diagShow() } else if (!app.state.ferro.on) healthLast = null
    app.lanxi?.frameDone(performance.now())
    if (app.latency.pending.size) { const done = performance.now(); for (const id of Array.from(app.latency.pending.keys())) { const e = engine.byId[id]; if (e) app.latency.frame(id, e.gv, timestamp, done) } }
    if (app.state.ui.fps) {
      fpsCount++; if (t - fpsTime >= .5) { fpsEl.textContent = Math.round(fpsCount / (t - fpsTime)) + ' fps'; fpsCount = 0; fpsTime = t }
    } else { fpsTime = t; fpsCount = 0 }
    if (!renderMode) request = requestAnimationFrame(frame)
  }
  app.overlay = wrapOverlay(root.VizOverlay.create()); app.drums = root.VizDrums.create(app)
  app.legend = root.VizLegend.create(app); app.pads = root.VizPads.create(app); app.serial = root.VizSerial.create(app); app.panel = root.VizPanel.create(app); app.midi = root.VizMidiIO.create(app)
  // 2026-11-04 LAN-XI input: accelerometer taps from the LAN-XI DAQ app (input/lanxi.js).
  app.lanxi = root.VizLanxi.create(app)
  // v0.6 camera hands (shared camera in input/camera.js; MediaPipe loads on first use).
  // v0.7: one camera for the app; the hands and the whole-body tracker take turns on it.
  app.camera = root.VizCamera.create()
  app.handsView = root.VizHandsView.create(app); app.hands = root.VizHands.create(app)
  app.bodyView = root.VizBodyView.create(app); app.body = root.VizBody.create(app)
  // v0.8 squishy ball: colour-blob tracking, the third tracker taking turns on the camera.
  app.ballView = root.VizBallView.create(app); app.ball = root.VizBall.create(app)
  // 2026-11-04 🎤 Listen: the mic drives the droplet (input/listen.js); the drop itself, for tools.
  app.listen = root.VizListen.create(app); app.droplet = droplet; app.dropLook = () => renderer?.dropLook?.() || 0
  // 2026-11-04 💬 Conversation visualizer (the app’s idea): input/conversation.js + core/conv-state.js.
  app.conversation = root.VizConversation.create(app); app.convProject = (x, y) => renderer?.convProject?.(x, y) || null
  // 2026-11-04 (v0.13.0) the ☰ menu (ui/menu.js): inputs, banks, gate, view and settings.
  app.menu = root.VizMenu.create(app)
  app.refresh(); root.VizKeyboard.install(app)
  document.getElementById('panel-toggle').onclick = () => { app.gesture(); app.togglePanel() }
  document.getElementById('legend-toggle').onclick = () => { app.gesture(); app.toggleLegend() }
  document.getElementById('pads-toggle').onclick = () => { app.gesture(); app.togglePads(); document.activeElement?.blur() }
  beatEl.onclick = () => { app.gesture(); app.toggleMetro(); beatEl.blur() }
  document.getElementById('retry').onclick = initRenderer
  document.getElementById('hands-toggle').onclick = event => { app.gesture(); app.hands.toggle(); event.currentTarget.blur() }
  document.getElementById('body-toggle').onclick = event => { app.gesture(); app.body.toggle(); event.currentTarget.blur() }
  document.getElementById('ball-toggle').onclick = event => { app.gesture(); app.ball.toggle(); event.currentTarget.blur() }
  fsButton.onclick = () => { app.gesture(); app.toggleFullscreen('button'); fsButton.blur() }
  document.getElementById('strip-chip').onclick = () => { app.gesture(); app.stripCycle(1); document.activeElement?.blur() }
  document.getElementById('gate-chip').onclick = () => { app.gesture(); app.toggleGate('chip'); document.activeElement?.blur() }
  document.getElementById('auto-chip').onclick = () => { app.gesture(); app.toggleAuto('chip'); document.activeElement?.blur() }
  for (const [id, fn] of [['spot-pill', () => app.toggleSpot('menu')], ['follow-pill', () => app.toggleFollow('menu')], ['ferro-pill', () => app.toggleFerro('menu')], ['fsim-pill', () => app.toggleFerroSim('menu')], ['ferro-pulse', () => app.ferroPulse(1)]]) { const el = document.getElementById(id); if (el) el.onclick = event => { app.gesture(); fn(); event.currentTarget.blur() } }
  document.getElementById('globs-polarity').onclick = event => {
    app.setTouchRepel(!app.repelTouches)
    event.currentTarget.blur()
  }
  root.VizBankPicker.create(document.getElementById('bank-chip'), {
    ids: () => simOn() ? C.allBankIds() : C.bankIds(),
    current: () => app.state.bank || 1, name: C.bankName,
    beforeOpen: () => { app.gesture(); app.menu.close() },
    select: id => app.setBank(id, 'chip')
  })
  { const sc = document.getElementById('fsim-speed'); if (sc) sc.onclick = event => { app.gesture(); speedNext(); event.currentTarget.blur() } }
  { const ec = document.getElementById('fsim-engine'); if (ec) ec.onclick = event => { app.gesture(); app.fsimEngineNext(); event.currentTarget.blur() } }
  { const cc = document.getElementById('fsim-container'); if (cc) cc.onclick = event => { app.gesture(); app.fsimContainerNext(); event.currentTarget.blur() } }
  canvas.addEventListener('pointerdown', () => app.gesture())
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); showError(new Error('The GPU context was interrupted. Waiting to restore…')) })
  canvas.addEventListener('webglcontextrestored', initRenderer)
  window.addEventListener('resize', resize)
  window.addEventListener('orientationchange', resize)
  document.addEventListener('visibilitychange', () => {
    if (renderMode) return
    if (document.hidden) { cancelAnimationFrame(request); request = 0; engine.releaseAll(now()); auto.lost(); app.listen?.suspend(); app.pads.clear(); app.shift = false; strip.reset(); stripPending = null; stripFade = null; saveCurrent(); if (audio?.state === 'running') audio.suspend().catch(() => {}); app.drums.suspend(); tapExit.cancel() }
    else { last = 0; app.drums.resume(); app.listen?.resume(); if (app.fullscreen) app.midi?.native?.setImmersive?.({ on: true }).catch(() => {}); if (!request) request = requestAnimationFrame(frame) }
  })
  window.addEventListener('pagehide', saveCurrent)
  engine.decayScale = app.state.decayScale; engine.setGate(app.state.gate); metro.toggle(now(), app.state.metronome.on); beatEl.setAttribute('aria-pressed', String(app.state.metronome.on))
  app.overlay.label(control.describe('select'))
  initRenderer(); app.toggleLegend(!seen && !renderMode && !simOn())
  if (simOn()) qualityStart()   // v0.21.0: a saved Ferro Sim session starts its quality (and the software-GPU check) too
  try { localStorage.setItem(seenKey, '1') } catch (_) {}
  if (storageError) app.notice(storageError)
  if (app.midi.availableNative) { app.midi.start(); app.drums.load() }
  // The Android back gesture leaves full screen (VizNative consumes Back only while it is on).
  app.midi.native?.addListener?.('fullscreen', event => { if (!event.on && app.fullscreen) setFullscreen(false, 'back') })?.catch?.(() => {})
  app.syncClock = syncClock
  // v0.8 live link: Eco tunes this page over the bridge's /viz/live (off outside the bridge origin).
  app.live = root.VizLive.create(app)
  // GPU timing probe for tools/banks-smoke.mjs --gpu (gl.finish around the frame; off by default).
  app.gpuProbe = on => { renderer?.probe(on); return true }
  app.gpuStats = () => renderer?.stats() || null
  app.sampleRadius = () => renderer?.sampleRadius() ?? null
  // Render mode: the tool drives the frames. step(dt) advances the virtual clock and draws one frame;
  // heard(b) = this frame's audio bands (bass, mid, high, level, onset) for 🎤-style triggers.
  if (renderMode) {
    document.body.classList.add('render-mode')
    app.render = {
      step(dt) { vclock += Math.max(0, +dt || 0); frame(vclock * 1000); return vclock }, time: () => vclock, heard(b) { renderHeard = b || null },
      // One control-track event (core/render-track.js parseTrack): pulse, set, fire, release, magnet, spot.
      apply(ev) {
        if (ev.kind === 'pulse') return app.ferroPulse(ev.strength, { accent: ev.accent, x: ev.x == null ? undefined : ev.x, y: ev.y == null ? undefined : ev.y, hold: ev.hold == null ? undefined : ev.hold })
        if (ev.kind === 'fire') return app.fire(ev.id, ev.intensity, 'render', !!ev.hold)
        if (ev.kind === 'release') return app.release(ev.id, 'render')
        if (ev.kind === 'magnet') return app.setMagnet(ev.x, ev.y, false)
        if (ev.kind === 'spot') return app.setSpotPos(ev.x, ev.y, false)
        if (ev.kind === 'set') { for (const [k, v] of Object.entries(ev.values)) app.render.set(k, v); return true }
        // v0.19.0: a pull spot (pad index or x, y; held until its unpull, or a tap) and a Ferro FX effect
        if (ev.kind === 'pull') return app.fsimSpot(ev.index != null ? ev.index : { x: ev.x, y: ev.y }, { key: 'render:' + ev.id, hold: !!ev.hold, intensity: ev.intensity })
        if (ev.kind === 'unpull') return app.fsimSpotRelease('render:' + ev.id)
        // v0.20.0: a scripted finger (kind touch: the same pull, kicks and ring as a real one)
        if (ev.kind === 'touch') { if (!simOn()) return false; fsimCtl.press('render:touch:' + ev.id, ev.x, ev.y, 1, { kind: 'touch', hold: true }); return true }
        if (ev.kind === 'touchmove') return fsimCtl.move('render:touch:' + ev.id, ev.x, ev.y)
        if (ev.kind === 'untouch') return fsimCtl.lift('render:touch:' + ev.id)
        if (ev.kind === 'ffx') return app.fsimFx(ev.name, C.clamp(.3 + .9 * ev.intensity, 0, 1.3), { key: 'render:ffx:' + ev.id, hold: !!ev.hold, x: ev.x == null ? undefined : ev.x, y: ev.y == null ? undefined : ev.y })
        if (ev.kind === 'unffx') { fsimCtl.liftPrefix('render:ffx:' + ev.id); return true }
        return false
      },
      set(k, v) {
        if (k === 'ferro.on') return app.setFerro(!!v, 'load')
        if (k === 'fsim.on') return app.setFerroSim(!!v, 'load')
        if (k === 'fsim.engine') return app.setFsimEngine(v, 'load')
        if (k === 'fsim.count') return app.setFsimCount(+v)
        if (k === 'fsim.pulse2') return app.fsimPulse2(+v || 1)
        if (k === 'fsim.shakeNow') return app.fsimShake(+v || 1)
        if (k === 'fsim.flip') return app.fsimFlip()
        if (k === 'fsim.reset') return app.fsimResetFluid()
        if (k === 'fsim.holdNow') { fsimHoldNow = v == null || v === false ? null : C.clamp(+v, 0, 1); return true }
        if (k === 'bank') return app.setBank(+v, 'load')
        if (k === 'fsim.speed') return app.setFsimSpeed(+v)
        if (k === 'fsim.container') return app.setFsimContainer(v, null, 'load')
        if (k === 'fsim.obstacles') return app.setFsimContainer(null, v, 'load')
        if (k === 'ferro.preset') return app.setFerroPreset(v, 'load')
        if (k === 'ferro.trigger' || k === 'ferro.source' || k === 'ferro.backlit') return app.setFerroOption(k.slice(6), v)
        if (k === 'spot.on') return app.setSpot(!!v, 'load')
        if (k === 'shape') return app.setShape(+v)
        if (k === 'particles') return app.setParticles(+v)
        if (C.params[k]) return app.setParam(k, +v)
        C.setPath(app.state, k, v); return true
      }
    }
  }
  // v0.19.0: a saved sim that had switched the pads to Ferro pull gets it back (presets never save banks 9 / 10).
  if (simOn() && app.state.fsim.bankBefore > 0 && !C.isFerroBank(app.state.bank || 1)) app.setBank(9, 'load')
  root.VizApp = app // diagnostics + tools/smoke.mjs
  if (!renderMode) request = requestAnimationFrame(frame)
})(window)
