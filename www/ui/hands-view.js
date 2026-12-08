(function (root) {
  'use strict'
  // v0.6 camera-hands overlay: both hands drawn over the cloud (hand A gold, hand B cyan,
  // scaled to cover the screen like the camera frame), the pinch ring, a gauge for each
  // modulation, the active mapping in words, a small live camera preview, and the measured
  // camera fps / detect time / capture → effect latency. Drawn once per camera frame.
  const C = root.VizCore
  const COL = { A: '#ffc857', B: '#5ee7ff' }
  function create(app) {
    const canvas = document.getElementById('hands-view'), video = document.getElementById('hands-video'), statusEl = document.getElementById('hands-status')
    const ctx = canvas.getContext('2d')
    let shown = false
    function size() {
      const dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      return dpr
    }
    function show(on) {
      shown = !!on; canvas.hidden = !on || !app.state.camera.overlay; statusEl.hidden = !on
      const cfg = app.state.camera
      video.hidden = !on || !cfg.preview || app.hands?.camera.stats.test
      video.classList.toggle('mirrored', cfg.facing === 'user' && cfg.mirror)
      if (!on) { ctx.clearRect(0, 0, canvas.width, canvas.height); statusEl.textContent = '' }
    }
    function status(text) { statusEl.hidden = false; statusEl.textContent = text }
    // Camera frame → screen, "cover" fit (the frame fills the screen, the excess is cropped).
    function mapper(frame, mirror, W, H) {
      const fw = frame?.width || 640, fh = frame?.height || 480, s = Math.max(W / fw, H / fh), ox = (W - fw * s) / 2, oy = (H - fh * s) / 2
      return p => [ox + (mirror ? 1 - p.x : p.x) * fw * s, oy + p.y * fh * s]
    }
    function draw(last) {
      if (!shown) return
      const cfg = app.state.camera, dpr = size(), W = canvas.width, H = canvas.height
      ctx.clearRect(0, 0, W, H)
      video.hidden = !cfg.preview || app.hands?.camera.stats.test
      video.classList.toggle('mirrored', cfg.facing === 'user' && cfg.mirror)
      canvas.hidden = !cfg.overlay
      const toScreen = mapper(last.frame, last.mirror, W, H)
      const lines = []
      for (const r of ['A', 'B']) {
        const h = last.hands?.[r]; if (!h) continue
        const pts = h.lm.map(toScreen)
        ctx.globalAlpha = .75; ctx.strokeStyle = COL[r]; ctx.lineWidth = 2.5 * dpr; ctx.lineCap = 'round'
        ctx.beginPath(); for (const [a, b] of C.HAND_BONES) { ctx.moveTo(pts[a][0], pts[a][1]); ctx.lineTo(pts[b][0], pts[b][1]) } ctx.stroke()
        ctx.fillStyle = COL[r]; for (const p of pts) { ctx.beginPath(); ctx.arc(p[0], p[1], 3 * dpr, 0, 7); ctx.fill() }
        // The pinch: a ring between thumb and index tips, filled while pinched.
        const mx = (pts[4][0] + pts[8][0]) / 2, my = (pts[4][1] + pts[8][1]) / 2, rad = Math.max(10 * dpr, Math.hypot(pts[4][0] - pts[8][0], pts[4][1] - pts[8][1]) / 2)
        ctx.globalAlpha = h.pinched ? .9 : .5; ctx.lineWidth = 3 * dpr; ctx.beginPath(); ctx.arc(mx, my, rad, 0, 7); ctx.stroke()
        if (h.pinched) { ctx.globalAlpha = .35; ctx.fill() }
        ctx.globalAlpha = 1; ctx.font = (600 * 1) + ' ' + Math.round(13 * dpr) + 'px system-ui, sans-serif'; ctx.fillStyle = COL[r]
        ctx.fillText(r === 'A' ? 'A' : 'B', pts[0][0] + 8 * dpr, pts[0][1] + 18 * dpr)
      }
      // One line per mapping, in its hand's colour; a gauge for each modulation.
      let gx = W - 22 * dpr
      cfg.maps.forEach((m, i) => {
        const src = C.controlSource(m.source), role = /^hand([AB])/.exec(m.source)?.[1] || 'A', col = COL[role] || '#fff'
        const who = src ? src.name.replace(/ \((trigger|other) hand\)/, '') : m.source
        if (m.action === 'trigger') {
          const pad = m.pad < 0 ? app.state.kit.selected : m.pad, p = app.state.kit.pads[pad], fx = C.effects.find(e => e.id === p?.effect)
          lines.push([col, who + ' → pad ' + String(pad + 1).padStart(2, '0') + ' ' + (fx ? fx.name : '') + (m.hold ? ' (hold = sustain)' : '')])
        } else {
          const st = app.hands?.modState.get(i) || app.hands?.control?.perform.get(i), v = st?.current ?? C.modNeutral(m.param), live = st?.value != null
          lines.push([col, who + ' → ' + C.modParams[m.param].name + ' ' + C.formatMod(m.param, v) + (st?.effect ? ' on ' + (C.effects.find(e => e.id === st.effect)?.name || st.effect) : '') + (live ? '' : ' (waiting for the hand)')])
          // Gauge: right edge, bottom = 0, top = 1, the dot = this frame's position.
          const top = H * .2, bot = H * .78
          ctx.globalAlpha = .35; ctx.strokeStyle = col; ctx.lineWidth = 6 * dpr; ctx.beginPath(); ctx.moveTo(gx, top); ctx.lineTo(gx, bot); ctx.stroke()
          if (live) { ctx.globalAlpha = .95; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(gx, bot - (bot - top) * st.value, 8 * dpr, 0, 7); ctx.fill() }
          gx -= 18 * dpr
        }
      })
      ctx.globalAlpha = 1; ctx.font = Math.round(13 * dpr) + 'px system-ui, sans-serif'
      // The mapping lines sit under the status line (top-left), clear of the pads and the preview.
      const sr = statusEl.hidden ? null : statusEl.getBoundingClientRect(), y0 = (sr && sr.height ? sr.bottom + 6 : 14) * dpr
      lines.forEach(([col, text], i) => { ctx.fillStyle = 'rgba(0,0,0,.55)'; const w = ctx.measureText(text).width; ctx.fillRect(10 * dpr, y0 + i * 20 * dpr, w + 12 * dpr, 19 * dpr); ctx.fillStyle = col; ctx.fillText(text, 16 * dpr, y0 + i * 20 * dpr + 14 * dpr) })
      const s = app.hands.stats, cs = app.hands.camera.stats
      statusEl.textContent = '✋ ' + (cs.test ? 'test photo' : cs.facing === 'user' ? 'front cam' : 'back cam') + ' ' + Math.round(cs.fps) + ' fps · ' + s.delegate + ' detect ' + s.detectMs.toFixed(0) + ' ms · ' + (s.pipeFrom === 'capture' ? 'capture → effect ' : 'frame → effect ') + s.pipeMs.toFixed(0) + ' ms · ' + s.hands + (s.hands === 1 ? ' hand' : ' hands')
    }
    addEventListener('resize', () => { if (shown) size() })
    return { show, status, draw }
  }
  root.VizHandsView = { create }
})(window)
