(function (root) {
  'use strict'
  // Capacitor 8: a native plugin is reached through registerPlugin() (vendor/capacitor.js),
  // the same way Loop Studio reaches LoopNative; Capacitor.Plugins is only a fallback.
  function nativePlugin() {
    const cap = root.Capacitor
    if (!cap || typeof cap.isNativePlatform !== 'function' || !cap.isNativePlatform()) return cap?.Plugins?.VizNative || null
    try { return root.capacitorExports ? root.capacitorExports.registerPlugin('VizNative') : cap.Plugins?.VizNative || null } catch (e) { return cap.Plugins?.VizNative || null }
  }
  function create(app) {
    const C = root.VizCore, native = nativePlugin(), active = new Map(), learn = new C.MidiLearn()
    let access = null, starting = false, nativeReady = false, listeners = [], nativeDevices = []
    // v0.3 LED output to the Maschine Bridge "Maschine LEDs" port: diffed (only changed
    // lights) and throttled (one batch every LED_MIN_MS at most, latest state wins).
    const ledMirror = new C.ButtonLeds(C.paramButtons), LED_MIN_MS = 40
    let ledTimer = 0, ledLast = 0, ledFailed = false, gateLed = -1, starLed = -1, autoLed = -1
    function ledOutput(bytes) {
      if (!bytes.length) return
      if (native?.midiSend) { native.midiSend({ device: 'Maschine Bridge', data: bytes }).catch(e => { if (!ledFailed) { ledFailed = true; app.ledStatus = 'LEDs: ' + e.message } }); return }
      if (access?.outputs) for (const out of access.outputs.values()) if (/maschine/i.test(out.name || '')) { try { out.send(bytes) } catch (_) {} }
    }
    function flushLeds() {
      ledTimer = 0; ledLast = Date.now()
      if (!app.state.midi.effectControl || !(nativeReady || access)) return
      const d = app.control?.describe('leds')
      if (d && app.stripLed) { const n = app.stripLed(); if (n != null) d.stripNorm = n }
      const bytes = ledMirror.changes(d), gl = app.state.gate?.on ? 127 : 0
      if (gl !== gateLed) { gateLed = gl; bytes.push(176, C.effectControlCc.noteRepeat, gl) }
      const sl = app.favouriteLed ? app.favouriteLed() : 0
      if (sl !== starLed) { starLed = sl; bytes.push(176, C.effectControlCc.star, sl) }
      const al = app.autoLed ? app.autoLed() : 0
      if (al !== autoLed) { autoLed = al; bytes.push(176, C.effectControlCc.auto, al) }
      ledOutput(bytes)
    }
    function leds(force = false) {
      if (force) { ledMirror.reset(); gateLed = -1; starLed = -1; autoLed = -1 }
      if (ledTimer) return
      const wait = Math.max(0, LED_MIN_MS - (Date.now() - ledLast))
      ledTimer = setTimeout(flushLeds, wait)
    }
    function status(text) { document.getElementById('midi-status').textContent = text; app.midiStatus = text; app.panel?.updateMidi() }
    function releaseDevice(device) { if (!device) { app.shift = false; app.lanxi?.releaseAll() } for (const [key, id] of active) if (!device || key.startsWith(device + ':')) { app.release(id, 'midi:' + key); active.delete(key) } }
    function receive(data, device = 'MIDI input', identity = device, meta = null) {
      // 2026-11-04: the LAN-XI DAQ app's device (accelerometer taps) has its own input, not the
      // Mikro mapping: input/lanxi.js. It never reaches MIDI learn or the monitor (60 Hz levels).
      if (app.lanxi && C.isLanxiDevice?.(device)) { app.lanxi.receive(data, meta); return }
      const message = C.parseMidi(data, app.state.midi.curve)
      app.midiMonitor = device + ' · ' + Array.from(data).map(n => n.toString(16).padStart(2, '0')).join(' ') + (message ? ' · ' + message.type : '')
      app.panel?.updateMidi()
      if (!message) return
      if (learn.consume(message, app.state.midi)) { app.changed(); app.panel.render(); app.notice('MIDI binding saved'); return }
      if (message.type === 'cc') {
        const binding = app.state.midi.cc[message.cc], X = C.effectControlCc, v = message.value
        // Shift is a modifier: always tracked, even when another CC is learned onto it.
        if (message.cc === X.shift) app.shift = v >= 64
        if (binding) {
          const range = C.params[binding.param]
          if (range) app.setParam(binding.param, C.ccValue(binding, v, C.getPath(app.state, binding.param), range))
          return
        }
        // v0.4 touch strip: a performance gesture in Morph / Warp / Camera / Time mode, the
        // selected pad's value in Parameter mode. Shift + touching the strip, or Perform
        // (Shift: backwards), cycles the mode. Position messages only record the latest value;
        // the app applies it once per animation frame.
        if (message.cc === X.strip) { app.stripMove(v / 127); return }
        if (message.cc === X.stripTouch) { v >= 64 ? app.stripTouch() : app.stripLift(); return }
        if (message.cc === X.perform) { if (v === 127) app.stripCycle(app.shift ? -1 : 1); return }
        // v0.5: Lock (CC 36) toggles full screen (performance mode).
        if (message.cc === X.fullscreen) { if (v === 127) app.toggleFullscreen?.('mikro'); return }
        // 2026-11-02: Shift + Solo / Shift + Mute = previous / next effect bank.
        if (app.shift && (message.cc === X.solo || message.cc === X.mute)) { if (v === 127) app.bankStep(message.cc === X.mute ? 1 : -1); return }
        // 2026-11-03: Shift + Note Repeat = gate mode on / off, Shift + Fixed Vel = gate quantize.
        if (app.shift && message.cc === X.noteRepeat) { if (v === 127) app.toggleGate('mikro'); return }
        if (app.shift && message.cc === X.fixedVel) { if (v === 127) app.setGateQuantize(!app.state.gate.quantize); return }
        // 2026-11-03: Star (Favorites, CC 21), with or without Shift = star the last effect played.
        if (message.cc === X.star) { if (v === 127) app.toggleFavourite('mikro'); return }
        // 2026-11-09: Auto (CC 35), with or without Shift = AUTO VJ on / off.
        if (message.cc === X.auto && app.toggleAuto) { if (v === 127) app.toggleAuto('mikro'); return }
        if (app.state.midi.effectControl) {
          if (message.cc === X.shift) return
          // v0.3: the encoder sets the value; six buttons pick the parameter.
          if (message.cc === X.encoder) { const d = C.relativeDelta(v); if (d) app.shift ? app.kitEffect(d) : app.kitTurn(d); return }
          if (message.cc === X.encoderPush) { if (v === 127) app.shift ? app.kitShow() : app.kitResetParam(); return }
          const pick = C.buttonForCc(message.cc)
          if (pick) { if (v === 127) app.kitPick(pick.param); return }
          if (app.shift && (message.cc === X.left || message.cc === X.right)) { if (v === 127) app.kitSelect(app.state.kit.selected + (message.cc === X.right ? 1 : -1)); return }
        }
        const action = C.presetAction(message.cc, v, app.state.midi.preset)
        if (action === 'metronome') app.toggleMetro()
        if (action === 'tap') app.tap()
        if (action === 'previous') app.nextShape(-1)
        if (action === 'next') app.nextShape(1)
        if (action === 'reset') app.resetEffects()
        return
      }
      const key = identity + ':' + message.channel + ':' + message.note, source = 'midi:' + key
      if (message.type === 'off') { const id = active.get(key); if (id) app.release(id, source); active.delete(key); return }
      if (message.type === 'pressure') { const id = active.get(key); if (id) app.engine.pressure(id, message.intensity, source); return }
      if (active.has(key)) { app.release(active.get(key), source); active.delete(key) }
      // A pad of the kit (not MIDI-learned to an effect): play its drum, fire its effect
      // with its settings, select it. Shift + pad selects silently.
      const pad = message.note - app.state.midi.baseNote
      if (!app.state.midi.notes[message.note] && pad >= 0 && pad < C.KIT_PADS && app.hitPad) {
        if (app.shift) { app.kitSelect(pad); return }
        const id = app.hitPad(pad, message.intensity, source, true)
        if (id) active.set(key, id)
        return
      }
      const id = C.noteEffect(message.note, app.state.midi, app.state.padMap)
      active.set(key, id); app.fire(id, message.intensity, source, true)
    }
    function wireDesktop() {
      let count = 0
      for (const input of access.inputs.values()) {
        if (input.state === 'disconnected') continue
        count++; input.onmidimessage = event => receive(event.data, input.name || input.id, input.id)
        if (app.lanxi && C.isLanxiDevice?.(input.name)) app.lanxi.devices([input.name])
      }
      status('MIDI: ' + count + ' devices')
    }
    async function start() {
      if (starting) return
      starting = true
      try {
        if (native) {
          if (nativeReady) return
          listeners.push(await native.addListener('midi', event => receive(event.data, event.device || 'Android MIDI', undefined, event)))
          listeners.push(await native.addListener('midiDevices', event => {
            nativeDevices = Array.isArray(event.devices) ? event.devices : []
            releaseDevice(); status('MIDI: ' + nativeDevices.length + ' devices'); leds(true)
            const names = nativeDevices.map(d => typeof d === 'string' ? d : d.name || d.device || 'MIDI device')
            app.midiDevices = names.join(', '); app.panel?.updateMidi(); app.lanxi?.devices(names)
          }))
          listeners.push(await native.addListener('midiBle', event => { app.midiBle = event.name || event.device || event.status || JSON.stringify(event); app.panel?.updateMidi() }))
          const first = await native.midiStart(); nativeReady = true; status('MIDI: ' + nativeDevices.length + ' devices'); leds(true)
          app.lanxi?.devices((first?.devices || []).map(d => d.name || '')); app.lanxi?.syncClock(native)
        } else if (navigator.requestMIDIAccess) {
          access = access || await navigator.requestMIDIAccess({ sysex: false }); wireDesktop(); leds(true)
          access.onstatechange = event => { if (event.port.state === 'disconnected') releaseDevice(event.port.id); wireDesktop(); leds(true) }
        } else status('MIDI: not available here')
      } catch (error) {
        for (const listener of listeners) await listener.remove(); listeners = []
        status('MIDI: ' + error.message); app.notice('MIDI connection failed. Retry with Connect MIDI. Desktop Web MIDI needs localhost or HTTPS.')
      } finally { starting = false }
    }
    async function scan() {
      if (!native?.midiScanBle) { app.notice('Bluetooth MIDI scanning is available in the Android APK.'); return }
      try { await start(); await native.midiScanBle({ seconds: 10 }); app.notice('Scanning Bluetooth MIDI for 10 seconds…') } catch (e) { app.notice('Bluetooth MIDI: ' + e.message) }
    }
    function arm(kind, id) { learn.arm(kind, id); app.panel.render(); app.notice(kind === 'param' ? 'Move a MIDI knob to bind this parameter. Escape cancels.' : 'Hit a MIDI pad to bind this effect. Escape cancels.') }
    window.addEventListener('blur', () => releaseDevice())
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseDevice() })
    if (!native && !navigator.requestMIDIAccess) status('MIDI: not available here')
    return { start, scan, receive, arm, learn, leds, releaseAll: () => releaseDevice(), availableNative: !!native, native }
  }
  root.VizMidiIO = { create }
})(window)
