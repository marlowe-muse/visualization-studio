(function (root) {
  'use strict'
  // v0.8 squishy-ball overlay (shares the hands canvas, preview and status line): the found
  // blob as an ellipse with its long axis, the stretch read-out at the ball, a small mask
  // thumbnail (what the camera sees as ball colour: the ball bright, other matches dim) so the
  // colour can be tuned by eye, a gauge per modulation, the mapping list, and the status line.
  const C = root.VizCore
  function create(app) {
    const canvas = document.getElementById('hands-view'), video = document.getElementById('hands-video'), statusEl = document.getElementById('hands-status')
    const ctx = canvas.getContext('2d'), maskCanvas = document.createElement('canvas'), mctx = maskCanvas.getContext('2d')
    let shown = false, maskImg = null
    const colourOf = () => 'hsl(' + Math.round(app.state.ball.colour.h) + ',95%,62%)'
    function size() {
      const dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      return dpr
    }
    function show(on) {
      shown = !!on; const cfg = app.state.ball
      canvas.hidden = !on || !cfg.overlay; statusEl.hidden = !on
      video.hidden = !on || !cfg.preview || app.ball?.camera.stats.test
      video.classList.toggle('mirrored', cfg.facing === 'user' && cfg.mirror)
      if (!on) { ctx.clearRect(0, 0, canvas.width, canvas.height); statusEl.textContent = '' }
    }
    function status(text) { statusEl.hidden = false; statusEl.textContent = text }
    function mapper(frame, mirror, W, H) {
      const fw = frame?.width || 640, fh = frame?.height || 480, s = Math.max(W / fw, H / fh), ox = (W - fw * s) / 2, oy = (H - fh * s) / 2
      return { pt: (x, y) => [ox + (mirror ? 1 - x : x) * fw * s, oy + y * fh * s], unit: fh * s }
    }
    // The mask thumbnail, bottom-left above the camera preview.
    function drawMask(last, dpr, H) {
      const g = last.grid, v = last.view; if (!g || !v) return
      if (maskCanvas.width !== g.W || maskCanvas.height !== g.H) { maskCanvas.width = g.W; maskCanvas.height = g.H; maskImg = mctx.createImageData(g.W, g.H) }
      const d = maskImg.data, h = app.state.ball.colour.h / 360, rgb = hslToRgb(h, .95, .6)
      for (let i = 0; i < v.length; i++) {
        const o = i * 4, k = v[i]
        if (k === 2) { d[o] = rgb[0]; d[o + 1] = rgb[1]; d[o + 2] = rgb[2]; d[o + 3] = 255 } else if (k === 1) { d[o] = d[o + 1] = d[o + 2] = 150; d[o + 3] = 170 } else { d[o] = d[o + 1] = d[o + 2] = 0; d[o + 3] = 150 }
      }
      mctx.putImageData(maskImg, 0, 0)
      const w = Math.min(150, innerWidth * .28) * dpr, hh = w * g.H / g.W, vr = video.hidden ? null : video.getBoundingClientRect()
      const x = 12 * dpr, y = (vr && vr.height ? vr.top * dpr - 6 * dpr : H - 46 * dpr) - hh
      ctx.save(); ctx.globalAlpha = .9
      if (last.mirror) { ctx.translate(x + w, y); ctx.scale(-1, 1); ctx.drawImage(maskCanvas, 0, 0, w, hh) } else ctx.drawImage(maskCanvas, x, y, w, hh)
      ctx.restore()
      ctx.strokeStyle = '#2c3f52'; ctx.lineWidth = 1 * dpr; ctx.strokeRect(x, y, w, hh)
    }
    function hslToRgb(h, s, l) {
      const f = n => { const k = (n + h * 12) % 12, a = s * Math.min(l, 1 - l); return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1)))) }
      return [f(0), f(8), f(4)]
    }
    function draw(last) {
      if (!shown) return
      const cfg = app.state.ball, dpr = size(), W = canvas.width, H = canvas.height, col = colourOf()
      ctx.clearRect(0, 0, W, H)
      video.hidden = !cfg.preview || app.ball?.camera.stats.test
      video.classList.toggle('mirrored', cfg.facing === 'user' && cfg.mirror)
      canvas.hidden = !cfg.overlay
      if (cfg.mask) drawMask(last, dpr, H)
      const b = last.ball, m = mapper(last.frame, last.mirror, W, H)
      if (b) {
        const [x, y] = m.pt(b.cx, b.cy), rot = last.mirror ? -b.angle : b.angle, ra = b.length / 2 * m.unit, rb = b.width / 2 * m.unit
        ctx.globalAlpha = .85; ctx.strokeStyle = col; ctx.lineWidth = 3 * dpr
        ctx.beginPath(); ctx.ellipse(x, y, Math.max(ra, 4 * dpr), Math.max(rb, 4 * dpr), rot, 0, 7); ctx.stroke()
        // The long axis, brighter the more it is stretched.
        ctx.globalAlpha = .35 + .6 * b.stretch; ctx.lineWidth = 2 * dpr
        ctx.beginPath(); ctx.moveTo(x - Math.cos(rot) * ra, y - Math.sin(rot) * ra); ctx.lineTo(x + Math.cos(rot) * ra, y + Math.sin(rot) * ra); ctx.stroke()
        ctx.globalAlpha = 1; ctx.font = '600 ' + Math.round(13 * dpr) + 'px system-ui, sans-serif'; ctx.fillStyle = col
        ctx.fillText('stretch ' + b.stretch.toFixed(2), x + Math.max(ra, rb) + 10 * dpr, y)
        ctx.fillStyle = 'rgba(255,255,255,.15)'; ctx.fillRect(x + Math.max(ra, rb) + 10 * dpr, y + 6 * dpr, 80 * dpr, 5 * dpr)
        ctx.fillStyle = col; ctx.fillRect(x + Math.max(ra, rb) + 10 * dpr, y + 6 * dpr, 80 * dpr * b.stretch, 5 * dpr)
        for (const f of last.fired || []) { ctx.globalAlpha = .5; ctx.beginPath(); ctx.arc(x, y, Math.max(ra, rb) + 18 * dpr, 0, 7); ctx.stroke(); ctx.globalAlpha = 1 }
      }
      // One line per mapping and a gauge (right edge) for each modulation.
      const lines = []
      let gx = W - 22 * dpr
      cfg.maps.forEach((map, i) => {
        const src = C.controlSource(map.source), who = src ? src.name : map.source
        if (map.action === 'trigger') {
          const pad = map.pad < 0 ? app.state.kit.selected : map.pad, p = app.state.kit.pads[pad], fx = C.effects.find(e => e.id === p?.effect)
          lines.push(who + ' → pad ' + String(pad + 1).padStart(2, '0') + ' ' + (fx ? fx.name : ''))
        } else {
          const st = app.ball?.modState.get(i) || app.ball?.control?.perform.get(i), v = st?.current ?? C.modNeutral(map.param), live = st?.value != null
          lines.push(who + ' → ' + C.modParams[map.param].name + ' ' + C.formatMod(map.param, v) + (live ? '' : ' (waiting for the ball)'))
          const top = H * .2, bot = H * .78
          ctx.globalAlpha = .35; ctx.strokeStyle = col; ctx.lineWidth = 6 * dpr; ctx.beginPath(); ctx.moveTo(gx, top); ctx.lineTo(gx, bot); ctx.stroke()
          if (live) { ctx.globalAlpha = .95; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(gx, bot - (bot - top) * st.value, 8 * dpr, 0, 7); ctx.fill() }
          gx -= 18 * dpr
        }
      })
      ctx.globalAlpha = 1; ctx.font = Math.round(13 * dpr) + 'px system-ui, sans-serif'
      const sr = statusEl.hidden ? null : statusEl.getBoundingClientRect(), y0 = (sr && sr.height ? sr.bottom + 6 : 14) * dpr
      lines.forEach((text, i) => { ctx.fillStyle = 'rgba(0,0,0,.55)'; const w = ctx.measureText(text).width; ctx.fillRect(10 * dpr, y0 + i * 20 * dpr, w + 12 * dpr, 19 * dpr); ctx.fillStyle = col; ctx.fillText(text, 16 * dpr, y0 + i * 20 * dpr + 14 * dpr) })
      const s = app.ball.stats, cs = app.ball.camera.stats
      statusEl.textContent = '◍ ' + (cs.test ? 'test ball' : cs.facing === 'user' ? 'front cam' : 'back cam') + ' ' + Math.round(cs.fps) + ' fps · find ' + s.detectMs.toFixed(1) + ' ms (' + s.grid + ') · ' + (s.pipeFrom === 'capture' ? 'capture → effect ' : 'frame → effect ') + s.pipeMs.toFixed(0) + ' ms · ' + (b ? 'stretch ' + b.stretch.toFixed(2) + ' · tilt ' + Math.round((b.tilt - .5) * 180) + '°' : 'no ball (colour ' + Math.round(cfg.colour.h) + '°)')
    }
    addEventListener('resize', () => { if (shown) size() })
    return { show, status, draw, colourOf }
  }
  root.VizBallView = { create }
})(window)
