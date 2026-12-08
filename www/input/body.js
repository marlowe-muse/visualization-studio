(function (root) {
  'use strict'
  // v0.7 whole-body control surface: MediaPipe Pose Landmarker (lite, one person, GPU → CPU
  // fallback) on the shared camera (input/camera.js, the back camera by default, phone propped a
  // few metres away) → core/body.js sources → core/sources.js Router → the shared applier
  // (input/control.js) → the kit and the renderer. Separate from the camera hands (close-range
  // pinches): the two take turns on the one camera. Settings → 10 / Body tracking.
  const C = root.VizCore
  const BASE = 'vendor/mediapipe/'
  function create(app) {
    const camera = app.camera || root.VizCamera.create()
    const tracker = new C.BodyTracker(), router = new C.Router(), control = root.VizControl.create(app, 'body'), calibrator = new C.BodyCalibrator()
    let landmarker = null, loading = null, delegate = '', on = false, lastFrameT = 0
    const cpuCanvas = document.createElement('canvas'), cpuCtx = cpuCanvas.getContext('2d', { willReadFrequently: true })
    const stats = { delegate: '', detectMs: 0, pipeMs: 0, pipeFrom: '', bodies: 0, triggers: 0, lastTrigger: null, error: '', detects: 0 }
    const body = {
      camera, stats, control, tracker, calibrator, get on() { return on },
      last: { pose: null, values: {}, events: [], actions: [], fired: [] },
      async start(opts = {}) {
        if (on) return true
        const cfg = app.state.body
        if (app.hands?.on) { await app.hands.stop(); app.notice('Camera hands off: the camera is now for the body') }
        if (app.ball?.on) { await app.ball.stop(); app.notice('Squishy ball off: the camera is now for the body') }
        stats.error = ''; app.bodyView?.status('Starting the camera…')
        try {
          camera.owner = 'body'
          await camera.start({ facing: cfg.facing, test: opts.test || testParam() })
          app.bodyView?.status('Loading the body model…')
          await load()
          on = true; tracker.reset(); camera.addTracker(trackerHook); app.bodyView?.show(true); setButton(); app.panel?.renderBody?.()
          app.notice('Body tracking on' + (cfg.calib.at ? '' : ' · tip: Settings → 10 / Body tracking → Calibrate'))
          return true
        } catch (e) {
          stats.error = e.message || String(e); if (camera.owner === 'body') { await camera.stop(); camera.owner = null } on = false; setButton(); app.bodyView?.show(false)
          app.notice('Body tracking: ' + stats.error); app.panel?.renderBody?.(); return false
        }
      },
      async stop() {
        const mine = camera.owner === 'body'
        if (!on && !mine) return
        on = false; camera.removeTracker(trackerHook); if (mine) { await camera.stop(); camera.owner = null }
        calibrator.cancel(); releaseAll(); tracker.reset(); app.bodyView?.show(false); setButton(); app.panel?.renderBody?.()
      },
      toggle() { return on ? body.stop() : body.start() },
      async flip() {
        app.state.body.facing = app.state.body.facing === 'user' ? 'environment' : 'user'; app.changed()
        if (!on || camera.owner !== 'body') return
        releaseAll(); tracker.reset()
        try { await camera.start({ facing: app.state.body.facing, test: testParam() }) } catch (e) { app.notice('Camera: ' + e.message); body.stop() }
      },
      remapped() { releaseAll() },
      // "Stand in frame, arms down", then "arms up and out wide". Starts the tracker if needed.
      async calibrate() {
        if (!on && !(await body.start())) return false
        calibrator.start(performance.now()); app.notice('Calibrating: ' + C.CALIB_STEPS[0].text); return true
      },
      cancelCalibration() { calibrator.cancel(); app.bodyView?.draw(body.last) },
      resetCalibration() { app.state.body.calib = C.calibDefaults(); app.changed(); app.notice('Body calibration reset to the defaults') },
      summary: mappingSummary
    }
    function testParam() { try { return new URLSearchParams(location.search).get('bodytest') || '' } catch (_) { return '' } }
    function setButton() { const b = document.getElementById('body-toggle'); if (b) { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on) } }
    async function load() {
      if (landmarker) return landmarker
      if (loading) return loading
      loading = (async () => {
        const base = new URL(BASE, location.href).href
        const vision = await import(base + 'vision_bundle.js')
        const fileset = () => ({ wasmLoaderPath: base + 'wasm/vision_wasm_internal.js', wasmBinaryPath: base + 'wasm/vision_wasm_internal.wasm' })
        const opts = d => ({ baseOptions: { modelAssetPath: base + 'pose_landmarker_lite.glb', delegate: d }, runningMode: 'VIDEO', numPoses: 1, minPoseDetectionConfidence: .5, minPosePresenceConfidence: .5, minTrackingConfidence: .5, outputSegmentationMasks: false })
        let cpuOnly = false; try { cpuOnly = new URLSearchParams(location.search).get('cpu') === '1' } catch (_) {}
        if (!cpuOnly) {
          try { landmarker = await vision.PoseLandmarker.createFromOptions(fileset(), opts('GPU')); delegate = 'GPU' } catch (e) { console.warn('Pose Landmarker GPU delegate failed, using CPU', e) }
        }
        if (!landmarker) { landmarker = await vision.PoseLandmarker.createFromOptions(fileset(), opts('CPU')); delegate = 'CPU' }
        stats.delegate = delegate
        return landmarker
      })()
      try { return await loading } catch (e) { loading = null; throw new Error('Body model failed to load: ' + (e?.message || (e?.type ? e.type + ' loading ' + (e.target?.src || 'a model file') : String(e))) + '. Check the connection and press 🕺 again.') }
    }
    const trackerHook = {
      name: 'body',
      process(el, frame) {
        if (!on || !landmarker) return
        const t0 = performance.now()
        let input = el
        if (delegate === 'CPU') {
          const W = el.videoWidth || el.width, H = el.videoHeight || el.height
          if (!W || !H) return
          if (cpuCanvas.width !== W || cpuCanvas.height !== H) { cpuCanvas.width = W; cpuCanvas.height = H }
          cpuCtx.drawImage(el, 0, 0, W, H); input = cpuCtx.getImageData(0, 0, W, H)
        }
        let res
        try { res = landmarker.detectForVideo(input, Math.max(t0, lastFrameT + 1)) } catch (e) { stats.error = e.message || String(e); return }
        lastFrameT = Math.max(t0, lastFrameT + 1)
        const t1 = performance.now()
        stats.lastDetectMs = t1 - t0; stats.detects++
        stats.detectMs = stats.detectMs ? stats.detectMs * .85 + (t1 - t0) * .15 : t1 - t0
        handle(res?.landmarks?.[0] || null, frame, t1)
      }
    }
    // One pose (or null) → sources → router → kit. Also the diagnostics / smoke entry (body.feed).
    function handle(lm, frame, t1) {
      const cfg = app.state.body
      stats.bodies = lm ? 1 : 0
      const aspect = (frame.width || 640) / (frame.height || 480)
      const out = tracker.update(lm, { aspect, smoothing: cfg.smoothing, calib: cfg.calib }, t1)
      let calib = null
      if (calibrator.active) {
        calib = calibrator.feed(out.features, t1)
        if (calib.done) { cfg.calib = calib.result; cfg.calib.at = new Date().toISOString().slice(0, 16); app.changed(); app.notice('Calibrated to your body: arms down = 0, arms up and wide = 1'); app.panel?.renderBody?.() }
      }
      const actions = router.route(cfg.maps, out, cfg.velocityCurve)
      const fired = control.apply(actions, cfg.maps, t1, cfg.smoothing)
      for (const f of fired) { stats.triggers++; stats.lastTrigger = { t: t1, velocity: f.velocity, effect: f.effect, pad: f.pad, source: f.source } }
      const t2 = performance.now(), from = frame.captureTime || frame.t
      stats.lastPipeMs = t2 - from
      stats.pipeMs = stats.pipeMs ? stats.pipeMs * .85 + (t2 - from) * .15 : t2 - from; stats.pipeFrom = frame.captureTime ? 'capture' : 'frame'
      const mirror = cfg.facing === 'user' ? cfg.mirror : false
      body.last = { pose: out.pose, values: out.values, events: out.events, actions, fired, mirror, frame, calib, t: t1 }
      app.bodyView?.draw(body.last)
    }
    // Synthetic poses (33 landmarks, MediaPipe's shape) through the same path as a camera frame:
    // tools/smoke.mjs drives stomp → hit → modulate with it.
    body.feed = (lm, tMs = performance.now()) => { if (!on) { on = true; app.bodyView?.show(true); setButton() } handle(lm || null, { t: performance.now(), captureTime: null, width: 640, height: 480 }, tMs); return body.last }
    function releaseAll() { control.releaseAll(router) }
    function mappingSummary() {
      return app.state.body.maps.map(m => {
        const s = C.controlSource(m.source), who = s ? s.name : m.source
        if (m.action === 'trigger') return who + ' → ' + (m.pad < 0 ? 'the selected pad' : 'pad ' + String(m.pad + 1).padStart(2, '0'))
        return who + ' → ' + C.modParams[m.param].name.toLowerCase()
      }).join(' · ') || 'no mappings'
    }
    body.modState = control.modState
    body.sounding = () => control.sounding
    document.addEventListener('visibilitychange', () => { if (document.hidden && on) body.stop() })
    return body
  }
  root.VizBody = { create }
})(window)
