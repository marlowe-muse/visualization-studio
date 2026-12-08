/* EcoCam — camera / body / hands source for Eco's round-2 camera gallery entries (Eco, 2026-11-05, MIT).
 * One small helper copied into each entry folder (entries stay self-contained, no shared edits).
 *   const cam = EcoCam.create(kit, { w: 160, h: 120, model: 'pose' | 'hand' | null, plain: false, label: '📷 Camera' })
 *   cam.update(a)  → draws the mirrored camera (or the synthetic dancer) into cam.canvas (w×h); returns true when live
 *   cam.pose       → 33 normalized landmarks {x,y} (mirrored) from MediaPipe, or the synthetic dancer's pose
 *   cam.hands      → [[21 {x,y}], …] from MediaPipe hands, or two synthetic hands (cam.pinch[k] 0..1 for the fake ones)
 *   cam.live / cam.tracking — real camera frames / real landmarks this frame
 * No camera (refused, no device, plain http, headless thumbnails) → the synthetic dancer, never throws.
 * MediaPipe Tasks Vision (Apache-2.0) is vendored in the lab at ../../vendor/mediapipe/, loaded only on demand. */
(function (root) {
  'use strict'
  const BASE = new URL('../../vendor/mediapipe/', location.href).href
  function demoPose(a, off) {
    off = off || 0
    const t = a.t, ph = ((a.phase + off) % 1 + 1) % 1, e = 0.6 + a.bass * 0.8, P = []
    for (let i = 0; i < 33; i++) P.push({ x: 0.5, y: 0.5 })
    const cx = 0.5 + Math.sin(t * 0.4) * 0.14 + Math.sin(t * 1.1) * 0.03, bob = Math.pow(1 - ph, 2) * 0.035 * e
    const lean = Math.sin(t * 0.9) * 0.03
    const sy = 0.34 + bob, hy = 0.58 + bob
    P[0] = { x: cx + lean * 1.6, y: sy - 0.1 }
    P[11] = { x: cx - 0.075 + lean, y: sy }; P[12] = { x: cx + 0.075 + lean, y: sy }
    P[23] = { x: cx - 0.05, y: hy }; P[24] = { x: cx + 0.05, y: hy }
    const seg = (sh, a1, a2, l) => { const el = { x: sh.x + Math.cos(a1) * l, y: sh.y + Math.sin(a1) * l * 1.33 }; return [el, { x: el.x + Math.cos(a1 + a2) * l, y: el.y + Math.sin(a1 + a2) * l * 1.33 }] }
    const s = t * 1.8, big = 1 + 0.5 * Math.sin(t * 0.23)
    ;[P[13], P[15]] = seg(P[11], Math.PI + Math.sin(s) * 1.4 * e * big - 0.4, Math.sin(s * 1.6 + 1) * 1.3, 0.1)
    ;[P[14], P[16]] = seg(P[12], -Math.sin(s * 0.9 + 2) * 1.4 * e * big + 0.4, Math.sin(s * 1.3) * 1.3, 0.1)
    const step = Math.sin((a.beatCount + off) * Math.PI / 2 + ph * Math.PI) * 0.5
    ;[P[25], P[27]] = seg(P[23], Math.PI / 2 + 0.2 + step * e, -0.2 + Math.abs(step) * 0.6, 0.1)
    ;[P[26], P[28]] = seg(P[24], Math.PI / 2 - 0.2 - step * e, 0.2 - Math.abs(step) * 0.6, 0.1)
    P[31] = { x: P[27].x - 0.02, y: P[27].y + 0.01 }; P[32] = { x: P[28].x + 0.02, y: P[28].y + 0.01 }
    return P
  }
  function demoHands(a) {
    const out = [], pinch = []
    for (let k = 0; k < 2; k++) {
      const sg = k ? 1 : -1, t = a.t * (k ? 0.83 : 1)
      const wx = 0.5 + sg * (0.18 + Math.sin(t * 0.7) * 0.1) + Math.sin(t * 1.9 + k) * 0.06
      const wy = 0.6 + Math.sin(t * 1.3 + k * 2) * 0.18 + Math.cos(t * 0.5) * 0.05
      const th = -Math.PI / 2 + sg * 0.3 + Math.sin(t * 1.7 + k) * 0.5, L = 0.16
      const pb = ((a.beatCount + k) % 2 === 0) ? Math.max(0, Math.sin(a.phase * Math.PI)) : 0     // pinch every other beat
      pinch.push(pb)
      const P = [{ x: wx, y: wy }]
      for (let f = 0; f < 5; f++) {
        const ang = th + (f - 1.6) * 0.38 * sg * (f === 0 ? 1.6 : 1), len = L * (f === 0 ? 0.8 : f === 2 ? 1.1 : 1) * (1 - (f > 1 ? 0.25 * Math.max(0, Math.sin(t * 2 + f)) : 0))
        for (let j = 1; j <= 4; j++) { const r = len * [0, 0.3, 0.55, 0.77, 0.97][j]; P.push({ x: wx + Math.cos(ang) * r, y: wy + Math.sin(ang) * r * 1.33 }) }
      }
      const mx = (P[4].x + P[8].x) / 2, my = (P[4].y + P[8].y) / 2
      for (const i of [3, 4, 7, 8]) { const w = pb * (i === 4 || i === 8 ? 1 : 0.5); P[i] = { x: P[i].x + (mx - P[i].x) * w, y: P[i].y + (my - P[i].y) * w } }
      out.push(P)
    }
    return { hands: out, pinch }
  }
  const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 31], [28, 32]]
  function drawFigure(g, P, W, H, top, legs) {
    g.lineCap = 'round'; g.lineJoin = 'round'
    const X = p => p.x * W, Y = p => p.y * H
    g.fillStyle = top; g.beginPath(); g.moveTo(X(P[11]), Y(P[11])); g.lineTo(X(P[12]), Y(P[12])); g.lineTo(X(P[24]), Y(P[24])); g.lineTo(X(P[23]), Y(P[23])); g.closePath(); g.fill()
    g.strokeStyle = top; g.lineWidth = H * 0.055
    g.beginPath(); for (const [p, q] of BONES.slice(0, 5)) { g.moveTo(X(P[p]), Y(P[p])); g.lineTo(X(P[q]), Y(P[q])) } g.stroke()
    g.strokeStyle = legs; g.lineWidth = H * 0.07
    g.beginPath(); for (const [p, q] of BONES.slice(8)) { g.moveTo(X(P[p]), Y(P[p])); g.lineTo(X(P[q]), Y(P[q])) } g.stroke()
    g.strokeStyle = top; g.lineWidth = H * 0.06; g.beginPath(); g.moveTo(X(P[11]), Y(P[11])); g.lineTo(X(P[23]), Y(P[23])); g.moveTo(X(P[12]), Y(P[12])); g.lineTo(X(P[24]), Y(P[24])); g.stroke()
    g.fillStyle = '#f2d2b6'; g.beginPath(); g.arc(X(P[0]), Y(P[0]) + H * 0.01, H * 0.058, 0, 6.283); g.fill()
    g.fillStyle = '#f2d2b6'; for (const i of [15, 16]) { g.beginPath(); g.arc(X(P[i]), Y(P[i]), H * 0.03, 0, 6.283); g.fill() }
  }
  function create(kit, o) {
    o = o || {}
    const W = o.w || 160, H = o.h || 120
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H
    const g = cv.getContext('2d', { willReadFrequently: true })
    const cpu = document.createElement('canvas'), cpuG = cpu.getContext('2d', { willReadFrequently: true })
    const fit = { x: 0, y: 0, w: W, h: H }
    const toCv = p => ({ x: (fit.x + (1 - p.x) * fit.w) / W, y: (fit.y + p.y * fit.h) / H, v: p.visibility == null ? 1 : p.visibility })
    let video = null, stream = null, lm = null, delegate = '', lastTs = 0, busy = false, lostAt = 0
    const self = { canvas: cv, g, W, H, live: false, tracking: false, pose: null, poses: [], hands: [], pinch: [0, 0], demoPose, demoHands, drawFigure, BONES, offset: 0 }
    const hud = document.querySelector('.vk-hud')
    const btn = document.createElement('button'); btn.textContent = o.label || '📷 Camera'; btn.title = 'Use the camera (falls back to the synthetic dancer)'
    if (hud) hud.insertBefore(btn, hud.querySelector('.vk-sp'))
    async function loadModel() {
      const vision = await import(BASE + 'vision_bundle.js')
      const fs = () => ({ wasmLoaderPath: BASE + 'wasm/vision_wasm_internal.js', wasmBinaryPath: BASE + 'wasm/vision_wasm_internal.wasm' })
      const opt = d => o.model === 'hand'
        ? { baseOptions: { modelAssetPath: BASE + 'hand_landmarker.glb', delegate: d }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 }
        : { baseOptions: { modelAssetPath: BASE + 'pose_landmarker_lite.glb', delegate: d }, runningMode: 'VIDEO', numPoses: o.poses || 1, minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5 }
      const Cls = o.model === 'hand' ? vision.HandLandmarker : vision.PoseLandmarker
      try { lm = await Cls.createFromOptions(fs(), opt('GPU')); delegate = 'GPU' } catch (e) { lm = await Cls.createFromOptions(fs(), opt('CPU')); delegate = 'CPU' }
    }
    async function on() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { kit.notice('No camera on this page (needs https or the app). The synthetic dancer stands in.'); return }
      if (busy) return
      busy = true; btn.textContent = '…'
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
        video = document.createElement('video'); video.muted = true; video.playsInline = true; video.srcObject = stream
        await video.play(); btn.classList.add('on')
        if (o.model && !lm) {
          kit.notice('Loading the ' + (o.model === 'hand' ? 'hand' : 'body') + ' model…')
          try { await loadModel(); kit.notice('Tracking (' + delegate + ')' + (o.hint ? ': ' + o.hint : '')) } catch (e) { kit.notice('Tracking model unavailable: the synthetic dancer stays in') }
        } else kit.notice(o.hint || '📷 Dance in front of the phone')
      } catch (e) { off(); kit.notice('Camera unavailable (' + ((e && (e.name || e.message)) || 'refused') + '): the synthetic dancer stands in') }
      busy = false; btn.textContent = o.label || '📷 Camera'
    }
    function off() {
      if (stream) for (const t of stream.getTracks()) t.stop()
      stream = null; video = null; btn.classList.remove('on')
    }
    btn.onclick = () => { if (stream) off(); else on().catch(() => off()) }
    self.on = on; self.off = off
    function detect() {
      if (!lm || !video) return false
      let input = video
      if (delegate === 'CPU') {
        const vw = video.videoWidth, vh = video.videoHeight; if (!vw || !vh) return false
        if (cpu.width !== vw) { cpu.width = vw; cpu.height = vh }
        cpuG.drawImage(video, 0, 0, vw, vh); input = cpuG.getImageData(0, 0, vw, vh)
      }
      const ts = Math.max(performance.now(), lastTs + 1); lastTs = ts
      let res = null
      try { res = lm.detectForVideo(input, ts) } catch (e) { return false }
      if (o.model === 'hand') {
        const hs = (res && res.landmarks) || []
        self.hands = hs.map(h => h.map(toCv)); self.pinch = [0, 0]
        return hs.length > 0
      }
      const all = (res && res.landmarks) || []
      self.poses = all.map(q => q.map(toCv))
      const p = all[0]
      if (p) { self.pose = self.poses[0]; return true }
      return false
    }
    function synth(a) {
      const P = demoPose(a, self.offset)
      if (o.plain) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H); drawFigure(g, P, W, H, '#fff', '#fff'); return P }
      const h = (a.t * 8) % 360
      const bgG = g.createLinearGradient(0, 0, 0, H); bgG.addColorStop(0, 'hsl(' + h + ',35%,16%)'); bgG.addColorStop(0.75, 'hsl(' + (h + 40) + ',30%,9%)'); bgG.addColorStop(0.76, 'hsl(' + (h + 40) + ',20%,22%)'); bgG.addColorStop(1, 'hsl(' + (h + 40) + ',20%,12%)')
      g.fillStyle = bgG; g.fillRect(0, 0, W, H)
      for (let i = 0; i < 4; i++) {        // stage lights drifting behind the dancer
        const x = W * (0.5 + 0.45 * Math.sin(a.t * (0.3 + i * 0.13) + i * 2)), y = H * (0.25 + 0.15 * Math.sin(a.t * 0.4 + i)), r = H * (0.16 + 0.06 * a.bass)
        const rg = g.createRadialGradient(x, y, 0, x, y, r); rg.addColorStop(0, 'hsla(' + (h + i * 90) + ',90%,65%,0.75)'); rg.addColorStop(1, 'hsla(' + (h + i * 90) + ',90%,50%,0)')
        g.fillStyle = rg; g.fillRect(x - r, y - r, r * 2, r * 2)
      }
      drawFigure(g, P, W, H, 'hsl(' + (h + 180) + ',80%,58%)', 'hsl(' + (h + 230) + ',55%,38%)')
      return P
    }
    self.update = function (a) {
      if (video && video.readyState >= 2) {
        self.live = true
        const vw = video.videoWidth || 4, vh = video.videoHeight || 3, sc = Math.min(W / vw, H / vh)
        fit.w = vw * sc; fit.h = vh * sc; fit.x = (W - fit.w) / 2; fit.y = (H - fit.h) / 2
        if (fit.w < W - 1 || fit.h < H - 1) { g.fillStyle = '#000'; g.fillRect(0, 0, W, H) }
        g.save(); g.translate(W, 0); g.scale(-1, 1); g.drawImage(video, fit.x, fit.y, fit.w, fit.h); g.restore()
        self.tracking = o.model ? detect() : false
        if (self.tracking) lostAt = a.t
        if (!self.tracking && o.model) {            // keep the last landmarks for a moment, then the demo
          if (a.t - lostAt > 1.5) { if (o.model === 'hand') { const d = demoHands(a); self.hands = []; self.pinch = d.pinch } else { self.pose = null; self.poses = [] } }
        }
        return true
      }
      self.live = false; self.tracking = false
      const P = synth(a)
      self.pose = P; self.poses = [P]
      if (o.model === 'hand') { const d = demoHands(a); self.hands = d.hands; self.pinch = d.pinch }
      return false
    }
    return self
  }
  // cover-fit a 4:3 frame onto a W×H screen: normalized {x,y} → pixels
  function cover(W, H, k) { const fw = k ? Math.min(Math.max(W, H * 4 / 3 * k), H * 4 / 3) : Math.max(W, H * 4 / 3), fh = fw * 3 / 4; return { fw, fh, ox: (W - fw) / 2, oy: (H - fh) / 2, X: p => (W - fw) / 2 + p.x * fw, Y: p => (H - fh) / 2 + p.y * fh } }
  root.EcoCam = { cover, create, demoPose, demoHands, drawFigure, BONES }
})(window)
