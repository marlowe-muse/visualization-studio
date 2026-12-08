(function (root) {
  'use strict'
  // v0.6 shared camera source. One camera stream, any number of trackers: the hand tracker
  // today, a whole-body pose tracker next, each a { name, process(source, frame) } object.
  // Frames are delivered once each (requestVideoFrameCallback where the browser has it, so a
  // tracker never re-processes the same frame; a rAF loop on currentTime otherwise).
  //   frame = { t (performance.now() at delivery), captureTime (ms, same clock, when the
  //             browser reports it), width, height, mirror }
  // Test source: start({ test: 'hands' | 'body' }) feeds a moving still photo (two hands / a whole body) instead of
  // the camera (headless smoke on the PC, and a check without camera permission).
  function create(opts = {}) {
    const video = opts.video || document.getElementById('hands-video')
    const trackers = []
    let stream = null, facing = 'user', running = false, loopId = 0, testCanvas = null, testTimer = 0, lastVideoTime = -1
    const stats = { fps: 0, frames: 0, since: performance.now(), width: 0, height: 0, label: '', facing, test: false }
    const cam = {
      video, stats, get running() { return running }, get facing() { return facing }, get stream() { return stream },
      // The element trackers read pixels from (the video, or the test canvas).
      get element() { return testCanvas || video },
      addTracker(t) { if (t && !trackers.includes(t)) trackers.push(t); return t },
      removeTracker(t) { const i = trackers.indexOf(t); if (i >= 0) trackers.splice(i, 1) },
      available() { return !!navigator.mediaDevices?.getUserMedia },
      secure() { return root.isSecureContext !== false },
      async start(o = {}) {
        await cam.stop()
        facing = o.facing === 'environment' ? 'environment' : 'user'; stats.facing = facing
        if (o.test === 'ball') { startTest(); return cam }
        if (o.test) throw new Error('Camera photo fixtures are unavailable. Use a live camera.')
        if (!cam.secure()) throw new Error('The camera needs a secure page (the APK, localhost, or HTTPS). ')
        if (!cam.available()) throw new Error('This browser has no camera access (getUserMedia).')
        const constraints = { audio: false, video: { facingMode: { ideal: facing }, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 60, max: 60 } } }
        try { stream = await navigator.mediaDevices.getUserMedia(constraints) } catch (e) {
          if (e && (e.name === 'OverconstrainedError' || e.name === 'NotReadableError')) stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: facing } })
          else throw friendly(e)
        }
        video.srcObject = stream; video.muted = true; video.playsInline = true
        await video.play().catch(() => {})
        const track = stream.getVideoTracks()[0], s = track?.getSettings?.() || {}
        stats.width = s.width || video.videoWidth; stats.height = s.height || video.videoHeight; stats.label = track?.label || ''; stats.test = false
        running = true; lastVideoTime = -1; loop()
        return cam
      },
      async stop() {
        running = false; cancelLoop(); clearInterval(testTimer); testTimer = 0; testCanvas = null
        if (stream) { for (const t of stream.getTracks()) t.stop(); stream = null }
        try { video.pause(); video.srcObject = null } catch (_) {}
      },
      async flip() { return cam.start({ facing: facing === 'user' ? 'environment' : 'user' }) }
    }
    function friendly(e) {
      const n = e && e.name
      if (n === 'NotAllowedError' || n === 'SecurityError') return new Error('Camera permission was refused. Allow the camera for Visualizer Lab (Android: Settings → Apps → Visualizer Lab → Permissions).')
      if (n === 'NotFoundError') return new Error('No camera found.')
      return e instanceof Error ? e : new Error(String(e))
    }
    function cancelLoop() { if (!loopId) return; if (video.cancelVideoFrameCallback && !testCanvas) try { video.cancelVideoFrameCallback(loopId) } catch (_) {} cancelAnimationFrame(loopId); loopId = 0 }
    function deliver(frame) {
      stats.frames++
      const now = frame.t
      if (now - stats.since >= 1000) { stats.fps = stats.frames * 1000 / (now - stats.since); stats.frames = 0; stats.since = now }
      for (const t of trackers) { try { t.process(cam.element, frame) } catch (e) { console.warn('tracker ' + t.name + ' failed', e) } }
    }
    function loop() {
      if (!running) return
      if (video.requestVideoFrameCallback && !testCanvas) {
        loopId = video.requestVideoFrameCallback((now, meta) => {
          if (!running) return
          // captureTime is on the performance.now() clock for camera frames (Chrome/WebView).
          deliver({ t: performance.now(), captureTime: Number.isFinite(meta?.captureTime) && meta.captureTime > 0 ? meta.captureTime : null, width: meta?.width || video.videoWidth, height: meta?.height || video.videoHeight, mediaTime: meta?.mediaTime })
          loop()
        })
      } else {
        loopId = requestAnimationFrame(() => {
          if (!running) return
          const src = cam.element, vt = testCanvas ? performance.now() : video.currentTime
          if (vt !== lastVideoTime && (testCanvas || video.readyState >= 2)) { lastVideoTime = vt; deliver({ t: performance.now(), captureTime: null, width: src.videoWidth || src.width, height: src.videoHeight || src.height }) }
          loop()
        })
      }
    }
    // Synthetic camera input for testing the ball tracker.
    function startTest() {
      testCanvas = document.createElement('canvas'); testCanvas.width = 640; testCanvas.height = 480
      const c = testCanvas.getContext('2d', { willReadFrequently: true }), t0 = performance.now()
      // v0.8: ?balltest / start({ test: 'ball' }) = an orange ball that stretches for ~3 s, snaps
      // back, and tilts, beside a blue ball that must be ignored.
      const drawBall = () => {
        const t = (performance.now() - t0) / 1000, phase = (t % 4) / 4, sf = phase < .75 ? phase / .75 : 0
        c.fillStyle = '#1c1e22'; c.fillRect(0, 0, 640, 480)
        c.fillStyle = 'rgb(40,80,220)'; c.beginPath(); c.arc(520, 110, 46, 0, 7); c.fill()
        c.fillStyle = 'rgb(235,120,30)'; c.beginPath()
        c.ellipse(300 + Math.sin(t * .5) * 60, 260 + Math.sin(t * .8) * 40, 48 * (1 + 1.6 * sf), 48 / (1 + .5 * sf), Math.sin(t * .7) * .6, 0, 7); c.fill()
      }
      drawBall(); testTimer = setInterval(drawBall, 33)
      stats.width = 640; stats.height = 480; stats.label = 'test: ball'; stats.test = true
      running = true; loop()
    }
    return cam
  }
  root.VizCamera = { create }
})(window)
