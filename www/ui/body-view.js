(function (root) {
  'use strict'
  // v0.7 body overlay: the skeleton drawn over the cloud ("cover"-fitted like the camera frame),
  // each limb in the colour of the mapping it drives (unmapped limbs dim), a label at the joint
  // with the live value (or the pad it fires, with a ring that flashes on each hit), a gauge per
  // modulation on the right edge, the mapping list in words, the status line (camera fps, detect
  // time, capture → effect time, calibration), and the calibration prompts big in the middle.
  // Shares the camera-hands canvas / status / preview elements: the two never run together.
  const C = root.VizCore
  const PALETTE = ['#ffc857', '#5ee7ff', '#ff6fb5', '#9dff8a', '#b69cff', '#ff9f5a', '#7ab8ff', '#f4f19c', '#ff7a7a', '#7affd4', '#e0a3ff', '#c8d6e5']
  const colourOf = i => PALETTE[i % PALETTE.length]
  function create(app) {
    const canvas = document.getElementById('hands-view'), video = document.getElementById('hands-video'), statusEl = document.getElementById('hands-status')
    const ctx = canvas.getContext('2d')
    const flashes = new Map() // map index → time it last fired (ms)
    let shown = false, lostSince = 0
    function size() {
      const dpr = Math.min(devicePixelRatio || 1, 2), w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h }
      return dpr
    }
    function show(on) {
      shown = !!on; const cfg = app.state.body
      canvas.hidden = !on || !cfg.overlay; statusEl.hidden = !on
      video.hidden = !on || !cfg.preview || app.body?.camera.stats.test
      video.classList.toggle('mirrored', cfg.facing === 'user' && cfg.mirror)
      if (!on) { ctx.clearRect(0, 0, canvas.width, canvas.height); statusEl.textContent = ''; flashes.clear() }
    }
    function status(text) { statusEl.hidden = false; statusEl.textContent = text }
    function mapper(frame, mirror, W, H) {
      const fw = frame?.width || 640, fh = frame?.height || 480, s = Math.max(W / fw, H / fh), ox = (W - fw * s) / 2, oy = (H - fh * s) / 2
      return p => [ox + (mirror ? 1 - p.x : p.x) * fw * s, oy + p.y * fh * s]
    }
    const short = m => m.action === 'trigger' ? '' : C.modParams[m.param].name.replace(/ \(.*\)$/, '')
    function draw(last) {
      if (!shown) return
      const cfg = app.state.body, dpr = size(), W = canvas.width, H = canvas.height, now = last.t || performance.now()
      ctx.clearRect(0, 0, W, H)
      video.hidden = !cfg.preview || app.body?.camera.stats.test
      video.classList.toggle('mirrored', cfg.facing === 'user' && cfg.mirror)
      canvas.hidden = !cfg.overlay
      for (const f of last.fired || []) flashes.set(f.index, now)
      // Which mapping colours each limb (the first mapping on it wins).
      const limbCol = {}
      cfg.maps.forEach((m, i) => { for (const l of C.controlSource(m.source)?.limbs || []) if (!limbCol[l]) limbCol[l] = colourOf(i) })
      // Labels placed so far (the list first, then the joint labels nudge around them).
      const placed = []
      // Gauges: one per modulation, right edge (bottom = 0, top = 1).
      let gx = W - 22 * dpr
      const fires = [], bends = []
      cfg.maps.forEach((m, i) => {
        const src = C.controlSource(m.source), col = colourOf(i), who = src ? src.name : m.source
        if (m.action === 'trigger') {
          const pad = m.pad < 0 ? app.state.kit.selected : m.pad, fx = C.effects.find(e => e.id === app.state.kit.pads[pad]?.effect)
          fires.push([col, who.replace(/ \(.*\)$/, '') + ' → ' + String(pad + 1).padStart(2, '0') + ' ' + (fx ? fx.name : '')])
          return
        }
        const st = app.body?.modState.get(i) || app.body?.control.perform.get(i), raw = last.values?.[m.source], v = st?.current ?? C.modNeutral(m.param)
        bends.push([col, who.replace(/ \(.*\)$/, '').replace(/: height$/, ' up') + ' → ' + short(m) + ' ' + C.formatMod(m.param, v) + (raw == null ? ' (not seen)' : '')])
        const top = H * .2, bot = H * .78
        ctx.globalAlpha = .35; ctx.strokeStyle = col; ctx.lineWidth = 6 * dpr; ctx.beginPath(); ctx.moveTo(gx, top); ctx.lineTo(gx, bot); ctx.stroke()
        if (raw != null) { ctx.globalAlpha = .95; ctx.fillStyle = col; ctx.beginPath(); ctx.arc(gx, bot - (bot - top) * C.calibrate(raw, m.lo, m.hi, m.invert), 8 * dpr, 0, 7); ctx.fill() }
        gx -= 18 * dpr
      })
      ctx.globalAlpha = 1; ctx.font = Math.round(12 * dpr) + 'px system-ui, sans-serif'
      const sr = statusEl.hidden ? null : statusEl.getBoundingClientRect(), y0 = (sr && sr.height ? sr.bottom + 6 : 14) * dpr
      // The mapping list, compact: wrapped rows of coloured items (what fires, then what bends).
      let row = 0
      if (cfg.list !== false) for (const group of [fires, bends]) {
        let x = 10 * dpr
        if (!group.length) continue
        for (const [col, text] of group) {
          const w = ctx.measureText(text).width + 14 * dpr
          if (x > 10 * dpr && x + w > W * .62) { row++; x = 10 * dpr }
          const y = y0 + row * 18 * dpr
          placed.push([x, y, w, 17 * dpr]); ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(x, y, w - 2 * dpr, 17 * dpr); ctx.fillStyle = col; ctx.fillText(text, x + 6 * dpr, y + 13 * dpr)
          x += w
        }
        row++
      }
      const lm = last.pose?.lm
      if (lm) {
        lostSince = 0
        const toScreen = mapper(last.frame, last.mirror, W, H), seen = i => lm[i] && (lm[i].visibility == null || lm[i].visibility >= .5)
        const pts = lm.map(toScreen)
        ctx.lineCap = 'round'
        for (const [limb, bones] of Object.entries(C.POSE_LIMBS)) {
          const col = limbCol[limb]
          ctx.globalAlpha = col ? .9 : .35; ctx.strokeStyle = col || '#dfe8f0'; ctx.lineWidth = (col ? 6 : 3) * dpr
          ctx.beginPath(); for (const [a, b] of bones) if (seen(a) && seen(b)) { ctx.moveTo(pts[a][0], pts[a][1]); ctx.lineTo(pts[b][0], pts[b][1]) } ctx.stroke()
        }
        ctx.globalAlpha = .9; ctx.fillStyle = '#ffffff'
        for (const i of C.POSE_JOINTS) if (seen(i)) { ctx.beginPath(); ctx.arc(pts[i][0], pts[i][1], 3.5 * dpr, 0, 7); ctx.fill() }
        if (seen(0)) { ctx.globalAlpha = .5; ctx.strokeStyle = '#dfe8f0'; ctx.lineWidth = 2 * dpr; ctx.beginPath(); ctx.arc(pts[0][0], pts[0][1], 14 * dpr, 0, 7); ctx.stroke() }
        // A label per mapping at its joint(s), nudged down until it clears the labels already placed.
        ctx.font = '600 ' + Math.round(12 * dpr) + 'px system-ui, sans-serif'
        cfg.maps.forEach((m, i) => {
          const src = C.controlSource(m.source), joints = (src?.joints || []).filter(seen); if (!joints.length) return
          const x = joints.reduce((s, j) => s + pts[j][0], 0) / joints.length, y = joints.reduce((s, j) => s + pts[j][1], 0) / joints.length
          const col = colourOf(i), lx = x + 14 * dpr
          let text
          if (m.action === 'trigger') {
            const pad = m.pad < 0 ? app.state.kit.selected : m.pad, fx = C.effects.find(e => e.id === app.state.kit.pads[pad]?.effect)
            text = '→ ' + String(pad + 1).padStart(2, '0') + ' ' + (fx ? fx.name : '')
            const age = now - (flashes.get(i) ?? -1e9)
            if (age < 350) { const k = age / 350; ctx.globalAlpha = 1 - k; ctx.strokeStyle = col; ctx.lineWidth = 4 * dpr; ctx.beginPath(); ctx.arc(x, y, (18 + 50 * k) * dpr, 0, 7); ctx.stroke() }
          } else {
            const st = app.body?.modState.get(i) || app.body?.control.perform.get(i), v = st?.current ?? C.modNeutral(m.param)
            text = short(m) + ' ' + C.formatMod(m.param, v)
          }
          const w = ctx.measureText(text).width, hgt = 24 * dpr
          let ly = y - 10 * dpr
          for (let k = 0; k < 12 && placed.some(r => lx < r[0] + r[2] && r[0] < lx + w + 8 * dpr && ly - 13 * dpr < r[1] + r[3] && r[1] < ly - 13 * dpr + hgt); k++) ly += hgt
          placed.push([lx - 4 * dpr, ly - 13 * dpr, w + 8 * dpr, hgt])
          if (m.action !== 'trigger') {
            const raw = last.values?.[m.source]
            // The source's 0..1 position under the label.
            if (raw != null) { const bw = 60 * dpr; ctx.globalAlpha = .35; ctx.fillStyle = col; ctx.fillRect(lx, ly + 5 * dpr, bw, 4 * dpr); ctx.globalAlpha = .95; ctx.fillRect(lx, ly + 5 * dpr, bw * C.calibrate(raw, m.lo, m.hi, m.invert), 4 * dpr) }
          }
          ctx.globalAlpha = .6; ctx.fillStyle = '#000'; ctx.fillRect(lx - 4 * dpr, ly - 13 * dpr, w + 8 * dpr, 17 * dpr)
          ctx.globalAlpha = 1; ctx.fillStyle = col; ctx.fillText(text, lx, ly)
        })
      } else if (!lostSince) lostSince = now
      // Big centre prompts: calibration, or where the body went.
      const cal = last.calib && !last.calib.done ? last.calib : null
      let big = null, small = null, progress = null
      if (cal && cal.text) { big = cal.text + (cal.seconds ? ' · ' + cal.seconds : ''); small = 'Calibration ' + cal.step + ' / ' + cal.steps; progress = cal.progress }
      else if (!lm && lostSince && now - lostSince > 800) { big = 'Step into view'; small = 'Head to feet in the camera, a few metres away' }
      if (big) {
        ctx.textAlign = 'center'; ctx.font = '700 ' + Math.round(26 * dpr) + 'px system-ui, sans-serif'
        const w = Math.max(ctx.measureText(big).width, 240 * dpr) + 40 * dpr, cx = W / 2, cy = H * .45
        ctx.globalAlpha = .7; ctx.fillStyle = '#000'; ctx.fillRect(cx - w / 2, cy - 40 * dpr, w, 78 * dpr)
        ctx.globalAlpha = 1; ctx.fillStyle = '#fff'; ctx.fillText(big, cx, cy)
        ctx.font = Math.round(13 * dpr) + 'px system-ui, sans-serif'; ctx.fillStyle = '#cfe'; ctx.fillText(small, cx, cy + 22 * dpr)
        if (progress != null) { ctx.fillStyle = '#ffc857'; ctx.fillRect(cx - w / 2, cy + 32 * dpr, w * progress, 4 * dpr) }
        ctx.textAlign = 'left'
      }
      const s = app.body.stats, cs = app.body.camera.stats, cb = cfg.calib.at
      statusEl.textContent = '🕺 ' + (cs.test ? 'test photo' : cs.facing === 'user' ? 'front cam' : 'back cam') + ' ' + Math.round(cs.fps) + ' fps · ' + s.delegate + ' detect ' + s.detectMs.toFixed(0) + ' ms · ' + (s.pipeFrom === 'capture' ? 'capture → effect ' : 'frame → effect ') + s.pipeMs.toFixed(0) + ' ms · ' + (lm ? 'body seen' : 'no body') + ' · ' + (cb ? 'calibrated' : 'not calibrated')
    }
    addEventListener('resize', () => { if (shown) size() })
    return { show, status, draw, colourOf }
  }
  root.VizBodyView = { create, PALETTE }
})(window)
