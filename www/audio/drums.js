(function (root) {
  'use strict'
  // v0.2 drum kit playback: Web Audio, decoded buffers, one BufferSource per hit.
  // latencyHint 'interactive' asks Android for its low-latency output path. The
  // Capacitor WebView does not require a gesture for audio, so MIDI pad hits can start
  // it; in a desktop browser the first key, tap or click unlocks it.
  function create(app) {
    const C = root.VizCore, buffers = new Map(), chokes = new Map()
    let ctx = null, master = null, loading = null, failed = ''
    function context() {
      if (ctx) return ctx
      const Audio = root.AudioContext || root.webkitAudioContext
      if (!Audio) { failed = 'Web Audio is unavailable here'; return null }
      try { ctx = new Audio({ latencyHint: 'interactive' }) } catch (_) { ctx = new Audio() }
      master = ctx.createGain(); master.gain.value = app.state.kit.volume; master.connect(ctx.destination)
      return ctx
    }
    function load() {
      if (loading) return loading
      const c = context(); if (!c) return Promise.resolve()
      loading = Promise.all(C.sounds.map(async s => {
        try {
          const res = await fetch(s.file); if (!res.ok) throw new Error(res.status)
          const data = await res.arrayBuffer()
          buffers.set(s.id, await new Promise((ok, bad) => { const p = c.decodeAudioData(data, ok, bad); if (p && p.then) p.then(ok, bad) }))
        } catch (e) { failed = 'Could not load ' + s.name }
      })).then(() => { if (failed) app.notice(failed) })
      return loading
    }
    function unlock() { const c = context(); if (c && c.state === 'suspended') c.resume().catch(() => {}); load() }
    // velocity 0..1. A gentle curve so soft hits stay audible but clearly quieter.
    // level = the pad's Drum level (v0.3), × the velocity curve.
    function play(id, velocity, level = 1) {
      if (!app.state.kit.on) return false
      const c = context(); if (!c) return false
      if (c.state === 'suspended') c.resume().catch(() => {})
      const buffer = buffers.get(id); if (!buffer) { load(); return false }
      const sound = C.sounds.find(s => s.id === id)
      if (sound?.choke) { const prev = chokes.get(sound.choke); if (prev) { try { prev.gain.gain.setTargetAtTime(0, c.currentTime, .01); prev.src.stop(c.currentTime + .06) } catch (_) {} } }
      const src = c.createBufferSource(), gain = c.createGain(), v = Math.max(0, Math.min(1, velocity))
      src.buffer = buffer; gain.gain.value = (.12 + .88 * Math.pow(v, 1.4)) * (Number.isFinite(level) ? Math.max(0, level) : 1)
      src.connect(gain); gain.connect(master); src.start()
      if (sound?.choke) chokes.set(sound.choke, { src, gain })
      src.onended = () => { src.disconnect(); gain.disconnect(); if (sound?.choke && chokes.get(sound.choke)?.src === src) chokes.delete(sound.choke) }
      return true
    }
    function setVolume(v) { if (master) master.gain.setTargetAtTime(v, ctx.currentTime, .02) }
    function suspend() { if (ctx?.state === 'running') ctx.suspend().catch(() => {}) }
    function resume() { if (ctx?.state === 'suspended') ctx.resume().catch(() => {}) }
    return { play, unlock, load, setVolume, suspend, resume, get context() { return ctx }, get error() { return failed } }
  }
  root.VizDrums = { create }
})(window)
