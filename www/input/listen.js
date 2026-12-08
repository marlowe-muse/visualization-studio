(function (root) {
  'use strict'
  // 2026-11-04 🎤 Listen: the room's sound drives the Water droplet (). getUserMedia audio → an AnalyserNode → core/droplet.js
  // AudioBands (bass / mid / high, onsets) every frame. The mic is never connected to the
  // speakers. Needs a secure page like the camera: the APK, localhost, or the https tailnet
  // address. In the APK, Capacitor's WebChromeClient turns the page's request into Android's
  // RECORD_AUDIO permission prompt (AndroidManifest.xml), the same way as the camera.
  const C = root.VizCore
  function create(app) {
    let stream = null, ctx = null, analyser = null, buf = null, on = false, starting = false
    const bands = new C.AudioBands(), btn = document.getElementById('listen-toggle')
    const stats = { level: 0, bass: 0, mid: 0, high: 0, onsets: 0, error: '', label: '', sampleRate: 0 }
    function setButton() { if (!btn) return; btn.classList.toggle('on', on); btn.setAttribute('aria-pressed', String(on)); if (!on) btn.style.removeProperty('--lvl') }
    function friendly(e) {
      const n = e && e.name
      if (n === 'NotAllowedError' || n === 'SecurityError') return 'Microphone permission was refused. Allow the microphone for this page (Android app: Settings → Apps → Visualizer Lab → Permissions → Microphone).'
      if (n === 'NotFoundError') return 'No microphone found.'
      if (n === 'NotReadableError') return 'The microphone is in use by another app.'
      return (e && e.message) || String(e)
    }
    const listen = {
      stats, get on() { return on },
      secure() { return root.isSecureContext !== false },
      available() { return !!navigator.mediaDevices?.getUserMedia },
      async start(source = 'button') {
        if (on || starting) return on
        stats.error = ''
        if (!listen.secure()) { stats.error = '🎤 Listen needs a secure page (the APK, localhost, or HTTPS). This page is plain http.'; app.notice(stats.error); app.panel?.render?.(); return false }
        if (!listen.available()) { stats.error = 'This browser has no microphone access (getUserMedia).'; app.notice(stats.error); return false }
        if (app.conversation?.live) { stats.error = '💬 The conversation visualizer is using the microphone. Stop it first.'; app.notice(stats.error); return false }
        starting = true
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: false })
          const Audio = root.AudioContext || root.webkitAudioContext
          ctx = new Audio(); if (ctx.state === 'suspended') await ctx.resume().catch(() => {})
          const src = ctx.createMediaStreamSource(stream)
          analyser = ctx.createAnalyser(); analyser.fftSize = 2048; analyser.smoothingTimeConstant = .35; analyser.minDecibels = -100; analyser.maxDecibels = -10
          src.connect(analyser) // never to ctx.destination: no feedback
          buf = new Float32Array(analyser.frequencyBinCount)
          stats.label = stream.getAudioTracks()[0]?.label || ''; stats.sampleRate = ctx.sampleRate
          on = true; app.state.audio.listen = true
          // The mic is for the drop: bring the Water droplet in if another shape is showing.
          if (app.state.shape !== C.DROPLET_SHAPE && source !== 'restore') app.setShape(C.DROPLET_SHAPE)
          app.notice('🎤 Listening: bass jiggles the drop, mids and highs ripple it, beats strike it (Settings → 04 / Effects → Mic sensitivity)')
        } catch (e) {
          stats.error = friendly(e); app.notice('🎤 ' + stats.error); await listen.stop(); starting = false; app.panel?.render?.(); return false
        }
        starting = false; setButton(); app.changed(); app.panel?.render?.(); app.live?.postCatalogue?.()
        return true
      },
      async stop() {
        const was = on
        on = false; app.state.audio.listen = false
        try { stream?.getTracks().forEach(t => t.stop()) } catch (_) {}
        try { await ctx?.close() } catch (_) {}
        stream = ctx = analyser = null; buf = null; stats.level = stats.bass = stats.mid = stats.high = 0
        setButton(); if (was) { app.changed(); app.panel?.render?.() }
      },
      toggle(source) { return on ? listen.stop() : listen.start(source) },
      set(v, source) { return v ? listen.start(source) : listen.stop() },
      // Once per frame from app.js: the current bands (× sensitivity), or null when off.
      read(dt) {
        if (!on || !analyser || !buf) return null
        analyser.getFloatFrequencyData(buf)
        const b = bands.update(buf, ctx.sampleRate, Math.max(1 / 240, dt), app.state.audio.gain)
        stats.level = b.level; stats.bass = b.bass; stats.mid = b.mid; stats.high = b.high; if (b.onset > 0) stats.onsets++
        if (btn) btn.style.setProperty('--lvl', Math.min(1, b.bass * .5 + b.mid * .3 + b.high * .2).toFixed(2))
        return b
      },
      suspend() { if (ctx?.state === 'running') ctx.suspend().catch(() => {}) },
      resume() { if (ctx?.state === 'suspended') ctx.resume().catch(() => {}) }
    }
    if (btn) btn.onclick = event => { app.gesture(); listen.toggle('button'); event.currentTarget.blur() }
    setButton()
    return listen
  }
  root.VizListen = { create }
})(window)
