(function (root) {
  'use strict'
  // v0.8 squishy ball as a lever: colour-blob tracking on the shared camera (input/camera.js) →
  // core/ball.js sources → core/sources.js Router → the shared applier (input/control.js) → the
  // kit and the renderer. No model: each frame is drawn into a ~160-wide canvas and scanned for
  // the ball's colour (a few ms). Takes turns on the one camera with the hands and the body.
  // Settings → 11 / Squishy ball.
  const C = root.VizCore
  const GRID = 160
  function create(app) {
    const camera = app.camera || root.VizCamera.create()
    const tracker = new C.BallTracker(), router = new C.Router(), control = root.VizControl.create(app, 'ball')
    const small = document.createElement('canvas'), sctx = small.getContext('2d', { willReadFrequently: true })
    let on = false, view = null, pickNext = false
    const stats = { detectMs: 0, pipeMs: 0, pipeFrom: '', found: false, triggers: 0, lastTrigger: null, error: '', grid: '' }
    const ball = {
      camera, stats, control, tracker, get on() { return on },
      last: { ball: null, values: {}, events: [], actions: [], fired: [], view: null, grid: null },
      async start(opts = {}) {
        if (on) return true
        const cfg = app.state.ball
        if (app.hands?.on) { await app.hands.stop(); app.notice('Camera hands off: the camera is now for the ball') }
        if (app.body?.on) { await app.body.stop(); app.notice('Body tracking off: the camera is now for the ball') }
        stats.error = ''; app.ballView?.status('Starting the camera…')
        try {
          camera.owner = 'ball'
          await camera.start({ facing: cfg.facing, test: opts.test || testParam() })
          on = true; tracker.reset(); camera.addTracker(hook); app.ballView?.show(true); setButton(); app.panel?.renderBall?.()
          app.notice('Squishy ball on' + (cfg.colour.picked ? '' : ' · tip: Settings → 11 / Squishy ball → Pick the ball\'s colour'))
          return true
        } catch (e) {
          stats.error = e.message || String(e); if (camera.owner === 'ball') { await camera.stop(); camera.owner = null } on = false; setButton(); app.ballView?.show(false)
          app.notice('Squishy ball: ' + stats.error); app.panel?.renderBall?.(); return false
        }
      },
      async stop() {
        const mine = camera.owner === 'ball'
        if (!on && !mine) return
        on = false; camera.removeTracker(hook); if (mine) { await camera.stop(); camera.owner = null }
        releaseAll(); tracker.reset(); app.ballView?.show(false); setButton(); app.panel?.renderBall?.()
      },
      toggle() { return on ? ball.stop() : ball.start() },
      async flip() {
        app.state.ball.facing = app.state.ball.facing === 'user' ? 'environment' : 'user'; app.changed()
        if (!on || camera.owner !== 'ball') return
        releaseAll(); tracker.reset()
        try { await camera.start({ facing: app.state.ball.facing, test: testParam() }) } catch (e) { app.notice('Camera: ' + e.message); ball.stop() }
      },
      remapped() { releaseAll() },
      // The next frame's centre box sets the ball's colour ("hold the ball in the middle").
      async pickColour() { if (!on && !(await ball.start())) return; pickNext = true; app.notice('Hold the ball in the middle of the frame…') },
      setColour(h) { Object.assign(app.state.ball.colour, { h, tol: 18, sMin: .4, vMin: .25, picked: false }); tracker.reset(); app.changed() },
      // Calibration from the ball as it is now: relaxed (rest) or stretched as far as is comfortable (full).
      setRest() {
        const b = ball.last.ball; if (!b) { app.notice('Show the ball to the camera first'); return false }
        const c = app.state.ball.calib; c.aspectRest = Math.round(b.aspect * 100) / 100; c.sizeRest = Math.round(b.size * 1000) / 1000
        if (c.aspectFull < c.aspectRest + .15) c.aspectFull = Math.round((c.aspectRest + .8) * 100) / 100
        c.at = new Date().toISOString().slice(0, 16); app.changed(); app.notice('Rest set: the ball relaxed = stretch 0'); return true
      },
      setFull() {
        const b = ball.last.ball; if (!b) { app.notice('Show the ball to the camera first'); return false }
        const c = app.state.ball.calib
        if (b.aspect < c.aspectRest + .15) { app.notice('Stretch it further than at rest, then set full'); return false }
        c.aspectFull = Math.round(b.aspect * 100) / 100; c.at = new Date().toISOString().slice(0, 16); app.changed(); app.notice('Full stretch set = stretch 1'); return true
      },
      resetCalibration() { app.state.ball.calib = C.ballCalibDefaults(); app.changed(); app.notice('Ball calibration reset to the defaults') },
      summary: mappingSummary
    }
    function testParam() { try { return new URLSearchParams(location.search).get('balltest') ? 'ball' : '' } catch (_) { return '' } }
    function setButton() { const b = document.getElementById('ball-toggle'); if (b) { b.setAttribute('aria-pressed', String(on)); b.classList.toggle('on', on) } }
    const hook = {
      name: 'ball',
      process(el, frame) {
        if (!on) return
        const t0 = performance.now(), W0 = el.videoWidth || el.width, H0 = el.videoHeight || el.height
        if (!W0 || !H0) return
        const W = GRID, H = Math.max(2, Math.round(GRID * H0 / W0))
        if (small.width !== W || small.height !== H) { small.width = W; small.height = H; view = new Uint8Array(W * H) }
        sctx.drawImage(el, 0, 0, W, H)
        const img = sctx.getImageData(0, 0, W, H), cfg = app.state.ball
        if (pickNext) {
          pickNext = false
          const c = C.pickColour(img.data, W, H)
          if (c) { cfg.colour = c; tracker.reset(); app.changed(); app.notice('Ball colour set (hue ' + c.h + '°)'); app.panel?.renderBall?.() }
          else app.notice('No clear colour in the middle: hold the ball closer, in good light, and pick again')
        }
        const blob = C.findBlob(img.data, W, H, cfg.colour, Math.max(12, Math.round(W * H * .0008)), cfg.mask ? view : null)
        const t1 = performance.now()
        stats.lastDetectMs = t1 - t0; stats.detectMs = stats.detectMs ? stats.detectMs * .85 + (t1 - t0) * .15 : t1 - t0; stats.grid = W + '×' + H
        handle(blob, frame, t1, { W, H })
      }
    }
    // One blob (or null) → sources → router → kit. Also the diagnostics entry (ball.feed).
    function handle(blob, frame, t1, grid) {
      const cfg = app.state.ball, mirror = cfg.facing === 'user' ? cfg.mirror : false
      stats.found = !!blob
      const out = tracker.update(blob, { calib: cfg.calib, smoothing: cfg.smoothing, mirror }, t1)
      const actions = router.route(cfg.maps, out, cfg.velocityCurve)
      const fired = control.apply(actions, cfg.maps, t1, cfg.smoothing)
      for (const f of fired) { stats.triggers++; stats.lastTrigger = { t: t1, velocity: f.velocity, effect: f.effect, pad: f.pad, source: f.source } }
      const t2 = performance.now(), from = frame.captureTime || frame.t
      stats.pipeMs = stats.pipeMs ? stats.pipeMs * .85 + (t2 - from) * .15 : t2 - from; stats.pipeFrom = frame.captureTime ? 'capture' : 'frame'
      ball.last = { ball: out.ball, values: out.values, events: out.events, actions, fired, mirror, frame, t: t1, view: cfg.mask ? view : null, grid }
      app.ballView?.draw(ball.last)
    }
    // A synthetic blob through the same path as a camera frame (diagnostics / smoke).
    ball.feed = (blob, tMs = performance.now()) => { if (!on) { on = true; app.ballView?.show(true); setButton() } handle(blob || null, { t: performance.now(), captureTime: null, width: 640, height: 480 }, tMs, null); return ball.last }
    function releaseAll() { control.releaseAll(router) }
    function mappingSummary() {
      return app.state.ball.maps.map(m => {
        const s = C.controlSource(m.source), who = s ? s.name : m.source
        if (m.action === 'trigger') return who + ' → ' + (m.pad < 0 ? 'the selected pad' : 'pad ' + String(m.pad + 1).padStart(2, '0'))
        return who + ' → ' + C.modParams[m.param].name.toLowerCase()
      }).join(' · ') || 'no mappings'
    }
    ball.modState = control.modState
    document.addEventListener('visibilitychange', () => { if (document.hidden && on) ball.stop() })
    return ball
  }
  root.VizBall = { create }
})(window)
