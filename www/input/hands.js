(function (root) {
  'use strict'
  // v0.6 camera hands: MediaPipe Hand Landmarker (two hands, GPU → CPU fallback) on the
  // shared camera (input/camera.js) → core/hands.js sources → core/sources.js Router →
  // the kit. Default mapping: hand A (your right) pinch = hit the selected pad (drum + effect,
  // velocity from how fast you pinch, hold the pinch = sustain); hand B (your left) height =
  // the sounding effect's speed. Everything else is Settings → 09 / Camera hands.
  // MediaPipe is vendored (www/vendor/mediapipe, tasks-vision 1.1.1) and loaded on first use
  // with a dynamic import, so the classic-script app pays nothing until the camera is on.
  const C = root.VizCore
  const BASE = 'vendor/mediapipe/'
  function create(app) {
    // v0.7: one camera for the app, shared with the body tracker (app.camera.owner says who
    // runs it; the two take turns). The kit side is the shared applier (input/control.js).
    const camera = app.camera || root.VizCamera.create()
    const sources = new C.HandSources(), router = new C.Router(), control = root.VizControl.create(app, 'hand')
    let landmarker = null, loading = null, delegate = '', on = false, lastFrameT = 0
    const cpuCanvas = document.createElement('canvas'), cpuCtx = cpuCanvas.getContext('2d', { willReadFrequently: true })
    const stats = { delegate: '', detectMs: 0, pipeMs: 0, pipeFrom: '', hands: 0, triggers: 0, lastTrigger: null, error: '' }
    const hands = {
      camera, stats, get on() { return on }, last: { hands: {}, values: {}, actions: [] },
      async start(opts = {}) {
        if (on) return true
        const cfg = app.state.camera
        if (app.body?.on) { await app.body.stop(); app.notice('Body tracking off: the camera is now for the hands') }
        if (app.ball?.on) { await app.ball.stop(); app.notice('Squishy ball off: the camera is now for the hands') }
        stats.error = ''; app.handsView?.status('Starting the camera…')
        try {
          camera.owner = 'hands'
          await camera.start({ facing: cfg.facing, test: opts.test || testParam() })
          app.handsView?.status('Loading the hand model…')
          await load()
          on = true; sources.reset(); camera.addTracker(tracker); app.handsView?.show(true); setButton(); app.panel?.renderCamera?.()
          app.notice('Camera hands on: ' + mappingSummary())
          return true
        } catch (e) {
          stats.error = e.message || String(e); if (camera.owner === 'hands') { await camera.stop(); camera.owner = null } on = false; setButton(); app.handsView?.show(false)
          app.notice('Camera hands: ' + stats.error); app.panel?.renderCamera?.(); return false
        }
      },
      async stop() {
        const mine = camera.owner === 'hands'
        if (!on && !mine) return
        on = false; camera.removeTracker(tracker); if (mine) { await camera.stop(); camera.owner = null } releaseAll(); sources.reset()
        app.handsView?.show(false); setButton(); app.panel?.renderCamera?.()
      },
      toggle() { return on ? hands.stop() : hands.start() },
      async flip() {
        app.state.camera.facing = app.state.camera.facing === 'user' ? 'environment' : 'user'; app.changed()
        if (!on || camera.owner !== 'hands') return
        releaseAll(); sources.reset()
        try { await camera.start({ facing: app.state.camera.facing, test: testParam() }) } catch (e) { app.notice('Camera: ' + e.message); hands.stop() }
      },
      // A mapping list change from Settings: release anything held by the old list.
      remapped() { releaseAll() },
      summary: mappingSummary
    }
    function testParam() { try { return new URLSearchParams(location.search).get('handtest') || '' } catch (_) { return '' } }
    function setButton() { const b = document.getElementById('hands-toggle'); if (b) { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on) } }
    async function load() {
      if (landmarker) return landmarker
      if (loading) return loading
      loading = (async () => {
        const base = new URL(BASE, location.href).href
        const vision = await import(base + 'vision_bundle.js')
        // Explicit fileset: the SIMD build only (every Android WebView and desktop Chrome has it).
        const fileset = () => ({ wasmLoaderPath: base + 'wasm/vision_wasm_internal.js', wasmBinaryPath: base + 'wasm/vision_wasm_internal.wasm' })
        const opts = d => ({ baseOptions: { modelAssetPath: base + 'hand_landmarker.glb', delegate: d }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: .5, minHandPresenceConfidence: .5, minTrackingConfidence: .5 })
        let cpuOnly = false; try { cpuOnly = new URLSearchParams(location.search).get('cpu') === '1' } catch (_) {}
        if (!cpuOnly) {
          try { landmarker = await vision.HandLandmarker.createFromOptions(fileset(), opts('GPU')); delegate = 'GPU' } catch (e) { console.warn('Hand Landmarker GPU delegate failed, using CPU', e) }
        }
        // A fresh wasm instance for the CPU try: a failed GPU graph can leave the first unusable.
        if (!landmarker) { landmarker = await vision.HandLandmarker.createFromOptions(fileset(), opts('CPU')); delegate = 'CPU' }
        stats.delegate = delegate
        return landmarker
      })()
      try { return await loading } catch (e) { loading = null; throw new Error('Hand model failed to load: ' + (e.message || e)) }
    }
    const tracker = {
      name: 'hands',
      process(el, frame) {
        if (!on || !landmarker) return
        const t0 = performance.now()
        let input = el
        if (delegate === 'CPU') {
          // CPU delegate: hand MediaPipe raw pixels, so no WebGL upload is needed.
          const W = el.videoWidth || el.width, H = el.videoHeight || el.height
          if (!W || !H) return
          if (cpuCanvas.width !== W || cpuCanvas.height !== H) { cpuCanvas.width = W; cpuCanvas.height = H }
          cpuCtx.drawImage(el, 0, 0, W, H); input = cpuCtx.getImageData(0, 0, W, H)
        }
        let res
        try { res = landmarker.detectForVideo(input, Math.max(t0, lastFrameT + 1)) } catch (e) { stats.error = e.message || String(e); return }
        lastFrameT = Math.max(t0, lastFrameT + 1)
        const t1 = performance.now()
        stats.lastDetectMs = t1 - t0; stats.detects = (stats.detects || 0) + 1
        stats.detectMs = stats.detectMs ? stats.detectMs * .85 + (t1 - t0) * .15 : t1 - t0
        const dets = (res?.landmarks || []).map((lm, i) => ({ landmarks: lm, label: res.handedness?.[i]?.[0]?.categoryName || '', score: res.handedness?.[i]?.[0]?.score ?? 1 }))
        handle(dets, frame, t1)
      }
    }
    // Detections → sources → router → kit. Also the diagnostics / smoke entry (hands.feed).
    function handle(dets, frame, t1) {
    const cfg = app.state.camera
    stats.hands = dets.length
    const mirror = cfg.facing === 'user' ? cfg.mirror : false
    const out = sources.update(dets, { hands: cfg.hands, swap: cfg.swap, mirror, smoothing: cfg.smoothing }, t1)
    const actions = router.route(cfg.maps, out, cfg.velocityCurve)
    for (const f of control.apply(actions, cfg.maps, t1, cfg.smoothing)) { stats.triggers++; stats.lastTrigger = { t: t1, velocity: f.velocity, effect: f.effect, pad: f.pad } }
    // Pipeline latency: camera capture (when the browser reports it) → actions applied.
    const t2 = performance.now(), from = frame.captureTime || frame.t
    stats.lastPipeMs = t2 - from
    stats.pipeMs = stats.pipeMs ? stats.pipeMs * .85 + (t2 - from) * .15 : t2 - from; stats.pipeFrom = frame.captureTime ? 'capture' : 'frame'
    hands.last = { hands: out.hands, values: out.values, actions, mirror, frame }
    app.handsView?.draw(hands.last)
    }
    // Synthetic detections ([{ landmarks, label, score }], MediaPipe's shape) through the same
    // path as a camera frame: tools/smoke.mjs drives pinch → hit → modulate with it.
    hands.feed = (dets, tMs = performance.now()) => { if (!on) { on = true; app.handsView?.show(true) } handle(dets || [], { t: performance.now(), captureTime: null, width: 640, height: 480 }, tMs); return hands.last }
    function releaseAll() { control.releaseAll(router) }
    function mappingSummary() {
      return app.state.camera.maps.map(m => {
        const s = C.controlSource(m.source), who = s ? s.name.replace(/ \((trigger|other) hand\)/, '') : m.source
        if (m.action === 'trigger') return who + ' → ' + (m.pad < 0 ? 'the selected pad' : 'pad ' + String(m.pad + 1).padStart(2, '0'))
        return who + ' → ' + C.modParams[m.param].name.toLowerCase()
      }).join(' · ') || 'no mappings'
    }
    hands.control = control
    hands.modState = control.modState
    hands.sounding = () => control.sounding
    document.addEventListener('visibilitychange', () => { if (document.hidden && on) hands.stop() })
    return hands
  }
  root.VizHands = { create }
})(window)
