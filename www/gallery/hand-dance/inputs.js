/* Hand Dance — the two hand inputs behind HandDance's one hand-pose interface (Eco, 2026-11-16, MIT).
 *  HandDanceInputs.camera()  → MediaPipe Hand Landmarker on the front camera (vendored in the lab,
 *                              Apache-2.0, ../../vendor/mediapipe/, loaded only when started).
 *  HandDanceInputs.xr(gl)    → WebXR hand tracking ('immersive-vr' / 'immersive-ar' + 'hand-tracking').
 * Both hand back HandFrames ({ t, source, hands }) built by HandDance.fromMediaPipe / fromXRJoints. */
(function (root) {
  'use strict'
  const HD = root.HandDance
  const BASE = new URL('../../vendor/mediapipe/', location.href).href

  function camera() {
    let video = null, stream = null, lm = null, delegate = '', lastTs = 0, last = [], lostAt = 0, detectMs = 0
    const cpu = document.createElement('canvas'), cpuG = cpu.getContext('2d', { willReadFrequently: true })
    async function loadModel() {
      const vision = await import(BASE + 'vision_bundle.js')
      const files = { wasmLoaderPath: BASE + 'wasm/vision_wasm_internal.js', wasmBinaryPath: BASE + 'wasm/vision_wasm_internal.wasm' }
      const opt = d => ({ baseOptions: { modelAssetPath: BASE + 'hand_landmarker.glb', delegate: d }, runningMode: 'VIDEO', numHands: 2, minHandDetectionConfidence: 0.5, minHandPresenceConfidence: 0.5, minTrackingConfidence: 0.5 })
      try { lm = await vision.HandLandmarker.createFromOptions(files, opt('GPU')); delegate = 'GPU' } catch (e) { lm = await vision.HandLandmarker.createFromOptions(files, opt('CPU')); delegate = 'CPU' }
    }
    async function start() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) throw new Error(window.isSecureContext ? 'no camera on this device' : 'plain http page: the camera needs the https address or the app')
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } }, audio: false })
      video = document.createElement('video'); video.muted = true; video.playsInline = true; video.srcObject = stream
      await video.play()
      if (!lm) await loadModel()
      return delegate
    }
    function stop() { if (stream) for (const t of stream.getTracks()) t.stop(); stream = null; video = null }
    /* → [{ landmarks, label }] this frame (the last ones are kept 0.3 s through a missed detection) */
    function read(nowS) {
      if (!lm || !video || video.readyState < 2) return null
      let input = video
      if (delegate === 'CPU') {
        const vw = video.videoWidth, vh = video.videoHeight; if (!vw || !vh) return null
        if (cpu.width !== vw) { cpu.width = vw; cpu.height = vh }
        cpuG.drawImage(video, 0, 0, vw, vh); input = cpuG.getImageData(0, 0, vw, vh)
      }
      const ts = Math.max(performance.now(), lastTs + 1); lastTs = ts
      let res = null
      const t0 = performance.now()
      try { res = lm.detectForVideo(input, ts) } catch (e) { return last }
      detectMs += (performance.now() - t0 - detectMs) * 0.1
      const hs = (res && res.landmarks) || [], hd = (res && (res.handedness || res.handednesses)) || []
      if (hs.length) { last = hs.map((h, i) => ({ landmarks: h, label: hd[i] && hd[i][0] ? hd[i][0].categoryName : '' })); lostAt = nowS }
      else if (nowS - lostAt > 0.3) last = []
      return last
    }
    return { start, stop, read, get on() { return !!stream }, get videoAspect() { return video && video.videoWidth ? video.videoWidth / video.videoHeight : 4 / 3 }, get delegate() { return delegate }, get detectMs() { return detectMs } }
  }

  function xr(gl) {
    const jointM = new Float32Array(25 * 16)
    let session = null, space = null, mode = ''
    async function supported() {
      const r = { secure: !!window.isSecureContext, webxr: !!navigator.xr, vr: false, ar: false }
      if (navigator.xr) {
        try { r.vr = await navigator.xr.isSessionSupported('immersive-vr') } catch (e) { r.vr = false }
        try { r.ar = await navigator.xr.isSessionSupported('immersive-ar') } catch (e) { r.ar = false }
      }
      return r
    }
    async function enter(m, onFrame, onEnd) {
      if (!navigator.xr) throw new Error('this browser has no WebXR')
      session = await navigator.xr.requestSession(m, { optionalFeatures: ['local-floor', 'hand-tracking'] })
      mode = m
      try {
        await gl.makeXRCompatible()
        session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl, { antialias: false }), depthNear: 0.02, depthFar: 30 })
        try { space = await session.requestReferenceSpace('local-floor') } catch (e) { space = await session.requestReferenceSpace('local') }
      } catch (e) { try { await session.end() } catch (_) {} session = null; throw e }
      session.addEventListener('end', () => { session = null; space = null; if (onEnd) onEnd() })
      const tick = (t, frame) => { if (!session) return; session.requestAnimationFrame(tick); onFrame(t, frame) }
      session.requestAnimationFrame(tick)
      return session
    }
    /* → HandFrame from the session's tracked hands (controllers are ignored: this is a hands experiment) */
    function readHands(frame, tS) {
      const out = { t: tS, source: 'xr', hands: [], headY: 1.5, controllersOnly: false }
      const pose = frame.getViewerPose(space)
      if (pose) out.headY = pose.transform.position.y
      for (const src of session.inputSources) {
        if (!src.hand) { if (src.gripSpace) out.controllersOnly = true; continue }
        let ok = false
        if (typeof frame.fillPoses === 'function') { try { ok = frame.fillPoses(src.hand.values(), space, jointM) } catch (e) { ok = false } }
        else {
          ok = true; let i = 0
          for (const joint of src.hand.values()) { const p = frame.getJointPose(joint, space); if (!p) { ok = false; break } jointM.set(p.transform.matrix, i * 16); i++ }
        }
        if (ok) { const h = HD.fromXRJoints(jointM, src.handedness, out.headY); if (h) out.hands.push(h) }
      }
      if (out.hands.length) out.controllersOnly = false
      return { frame: out, pose }
    }
    return { supported, enter, readHands, end: () => session && session.end(), get session() { return session }, get mode() { return mode }, get seeThrough() { return !!session && !!session.environmentBlendMode && session.environmentBlendMode !== 'opaque' } }
  }

  root.HandDanceInputs = { camera, xr }
})(window)
