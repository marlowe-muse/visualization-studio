/* Hand Dance — renderer (Eco, 2026-11-16, MIT). One WebGL2 particle system in world space (metres),
 * drawn once on the flat screen or once per eye in the headset. Fingertips leave light trails,
 * a pinch bursts a shell of sparks, palms are joined by a filament when both hands are in view.
 *   const R = HandDanceRender.create(gl, { max: 16000 })
 *   R.update(dt, result, audio)   // result = mapper.step(...) → { params, bursts, hands }
 *   R.draw(projMatrix, viewMatrix, viewportHeight)
 *   R.hit(strength)               // a pad / key / MIDI hit: a burst in front of the viewer */
(function (root) {
  'use strict'
  const HD = root.HandDance
  const VS = `#version 300 es
  precision highp float;
  layout(location=0) in vec3 aPos; layout(location=1) in vec4 aCol; layout(location=2) in float aSize;
  uniform mat4 uProj, uView; uniform float uPx;
  out vec4 vCol;
  void main(){ vec4 p = uProj * uView * vec4(aPos, 1.0); gl_Position = p; vCol = aCol;
    gl_PointSize = clamp(aSize * uPx / max(p.w, 0.02), 1.0, 96.0); }`
  const FS = `#version 300 es
  precision mediump float; in vec4 vCol; uniform float uLine; out vec4 o;
  void main(){ float a = 1.0;
    if (uLine < 0.5) { vec2 d = gl_PointCoord - 0.5; float r = dot(d, d) * 4.0; if (r > 1.0) discard; a = exp(-r * 3.2); }
    o = vec4(vCol.rgb * vCol.a * a, vCol.a * a); }`

  function create(gl, opt) {
    opt = opt || {}
    const MAX = opt.max || 16000, F = 8          // floats per vertex: pos3 col4 size1
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s }
    const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(prog)
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog))
    const U = n => gl.getUniformLocation(prog, n), uProj = U('uProj'), uView = U('uView'), uPx = U('uPx'), uLine = U('uLine')
    function vaoFor(n) {
      const vao = gl.createVertexArray(), buf = gl.createBuffer()
      gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, n * F * 4, gl.DYNAMIC_DRAW)
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, F * 4, 0)
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, F * 4, 12)
      gl.enableVertexAttribArray(2); gl.vertexAttribPointer(2, 1, gl.FLOAT, false, F * 4, 28)
      gl.bindVertexArray(null)
      return { vao, buf, data: new Float32Array(n * F), n: 0 }
    }
    const pts = vaoFor(MAX + 64), lines = vaoFor(512)
    // particle state (structure of arrays, ring buffer: the oldest spark is reused first)
    const px = new Float32Array(MAX * 3), pv = new Float32Array(MAX * 3), life = new Float32Array(MAX), life0 = new Float32Array(MAX)
    const pc = new Float32Array(MAX * 3), ps = new Float32Array(MAX)
    let head = 0, time = 0
    const lastTip = { left: [], right: [] }
    let params = { size: 1, hue: 200, energy: 0, pulse: 0, sat: 0.85 }, hands = []

    function spawn(x, y, z, vx, vy, vz, l, rgb, size) {
      const i = head; head = (head + 1) % MAX
      px[i * 3] = x; px[i * 3 + 1] = y; px[i * 3 + 2] = z; pv[i * 3] = vx; pv[i * 3 + 1] = vy; pv[i * 3 + 2] = vz
      life[i] = life0[i] = l; pc[i * 3] = rgb[0]; pc[i * 3 + 1] = rgb[1]; pc[i * 3 + 2] = rgb[2]; ps[i] = size
    }
    function burst(pos, strength, hue) {
      const n = Math.round(160 + 260 * strength), sp = (0.35 + 0.9 * strength) * params.size
      for (let k = 0; k < n; k++) {
        // even shell directions (Fibonacci sphere) with a little jitter
        const u = (k + 0.5) / n, phi = Math.acos(1 - 2 * u), th = k * 2.39996 + Math.random() * 0.3
        const s = sp * (0.6 + Math.random() * 0.5)
        const rgb = HD.hsl(hue + (Math.random() - 0.5) * 50, params.sat, 0.55 + Math.random() * 0.2)
        spawn(pos[0], pos[1], pos[2], Math.sin(phi) * Math.cos(th) * s, Math.cos(phi) * s, Math.sin(phi) * Math.sin(th) * s, 0.9 + Math.random() * 0.9, rgb, 0.006 + 0.008 * strength)
      }
    }
    function hit(strength) { burst([(Math.random() - 0.5) * 0.3, (Math.random() - 0.5) * 0.2 + (opt.hitY || 0), opt.hitZ || -0.6], strength || 0.8, params.hue + Math.random() * 60) }

    function update(dt, result, audio) {
      time += dt
      params = result.params; hands = result.hands
      const e = params.energy, size = params.size
      // trails: every fingertip drops sparks along the path it travelled this frame
      const per = Math.round(2 + e * 4)
      const handSides = {}
      for (const h of hands) {
        handSides[h.side] = true
        const prev = lastTip[h.side], baseHue = params.hue + (h.side === 'left' ? 0 : 150)
        h.tips.forEach((tp, f) => {
          const q = prev[f]
          if (q && Math.hypot(tp[0] - q[0], tp[1] - q[1], tp[2] - q[2]) < 0.4) {
            const rgb = HD.hsl(baseHue + f * 22, params.sat, 0.5 + 0.2 * e)
            const n = f === 1 ? per + 2 : per          // the index finger draws a little brighter
            for (let k = 0; k < n; k++) {
              const a = (k + Math.random()) / n, j = 0.002 + 0.01 * e
              spawn(q[0] + (tp[0] - q[0]) * a + (Math.random() - 0.5) * j, q[1] + (tp[1] - q[1]) * a + (Math.random() - 0.5) * j, q[2] + (tp[2] - q[2]) * a + (Math.random() - 0.5) * j,
                (Math.random() - 0.5) * 0.04 * (1 + 3 * e), (Math.random() - 0.5) * 0.04 * (1 + 3 * e) + 0.01, (Math.random() - 0.5) * 0.04 * (1 + 3 * e),
                0.6 + 0.9 * (1 - e * 0.4) + Math.random() * 0.3, rgb, (0.0035 + 0.003 * e) * size)
            }
          }
          prev[f] = tp
        })
        // a beat in the room makes every fingertip spit a few sparks
        if (params.pulse > 0.4 && audio && audio.onset) for (const tp of h.tips) burstSmall(tp, baseHue)
      }
      for (const s of ['left', 'right']) if (!handSides[s]) lastTip[s] = []
      for (const b of result.bursts) burst(b.pos, b.strength, params.hue + (b.side === 'left' ? 0 : 150) + 30)
      // move: damping, a slow curl so trails swirl, more turbulence with energy
      const damp = Math.exp(-dt * 1.4), tw = 0.05 + 0.25 * e
      for (let i = 0; i < MAX; i++) {
        if (life[i] <= 0) continue
        life[i] -= dt
        const o = i * 3, x = px[o], y = px[o + 1], z = px[o + 2]
        pv[o] = pv[o] * damp + Math.sin(y * 9 + time * 1.3) * tw * dt
        pv[o + 1] = pv[o + 1] * damp + Math.sin(z * 9 + time * 1.1) * tw * dt + 0.006 * dt
        pv[o + 2] = pv[o + 2] * damp + Math.sin(x * 9 + time * 0.9) * tw * dt
        px[o] = x + pv[o] * dt; px[o + 1] = y + pv[o + 1] * dt; px[o + 2] = z + pv[o + 2] * dt
      }
    }
    function burstSmall(p, hue) {
      for (let k = 0; k < 10; k++) {
        const a = Math.random() * 6.283, b = Math.random() * 2 - 1, s = 0.2 + Math.random() * 0.3, r = Math.sqrt(1 - b * b)
        spawn(p[0], p[1], p[2], Math.cos(a) * r * s, b * s, Math.sin(a) * r * s, 0.5 + Math.random() * 0.4, HD.hsl(hue + Math.random() * 40, 0.9, 0.65), 0.005)
      }
    }

    function pack() {
      const d = pts.data; let n = 0
      const flash = 1 + params.pulse * 0.8
      for (let i = 0; i < MAX; i++) {
        if (life[i] <= 0) continue
        const k = life[i] / life0[i], a = Math.min(1, k * 1.6) * k, o = n * F, q = i * 3
        d[o] = px[q]; d[o + 1] = px[q + 1]; d[o + 2] = px[q + 2]
        d[o + 3] = pc[q] * flash; d[o + 4] = pc[q + 1] * flash; d[o + 5] = pc[q + 2] * flash; d[o + 6] = a * 0.9; d[o + 7] = ps[i] * (0.6 + 0.4 * k)
        n++
      }
      // hand joints: dim dots so the player sees where the tracker thinks the hands are
      for (const h of hands) for (const p of [h.wrist, h.palm].concat(h.tips)) {
        if (n >= MAX + 64) break
        const o = n * F; d[o] = p[0]; d[o + 1] = p[1]; d[o + 2] = p[2]; d[o + 3] = 0.8; d[o + 4] = 0.85; d[o + 5] = 1; d[o + 6] = 0.22; d[o + 7] = 0.012; n++
      }
      pts.n = n
      // the filament between two palms: a wavy line that glows with energy and pulses on beats
      const L = lines.data; let m = 0
      if (hands.length === 2) {
        const A = hands[0].palm, B = hands[1].palm, segs = 48, amp = 0.01 + 0.04 * params.energy + 0.03 * params.pulse
        const rgb = HD.hsl(params.hue + 75, params.sat, 0.6)
        let prev = null
        for (let s = 0; s <= segs; s++) {
          const u = s / segs, w = Math.sin(u * Math.PI) * amp
          const p = [A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u + Math.sin(u * 18 - time * 9) * w, A[2] + (B[2] - A[2]) * u + Math.cos(u * 13 - time * 7) * w]
          if (prev) for (const v of [prev, p]) { const o = m * F; L[o] = v[0]; L[o + 1] = v[1]; L[o + 2] = v[2]; L[o + 3] = rgb[0]; L[o + 4] = rgb[1]; L[o + 5] = rgb[2]; L[o + 6] = 0.35 + 0.5 * params.energy; L[o + 7] = 1; m++ }
          prev = p
        }
      }
      lines.n = m
      gl.bindBuffer(gl.ARRAY_BUFFER, pts.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, pts.data, 0, pts.n * F)
      gl.bindBuffer(gl.ARRAY_BUFFER, lines.buf); gl.bufferSubData(gl.ARRAY_BUFFER, 0, lines.data, 0, Math.max(1, lines.n) * F)
    }
    let packedAt = -1
    function draw(proj, view, vpHeight) {
      if (packedAt !== time) { pack(); packedAt = time }  // pack once per frame, draw once per eye
      gl.useProgram(prog)
      gl.disable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE)
      gl.uniformMatrix4fv(uProj, false, proj); gl.uniformMatrix4fv(uView, false, view); gl.uniform1f(uPx, proj[5] * vpHeight / 2)
      gl.uniform1f(uLine, 0); gl.bindVertexArray(pts.vao); gl.drawArrays(gl.POINTS, 0, pts.n)
      if (lines.n && opt.lines !== false) { gl.uniform1f(uLine, 1); gl.bindVertexArray(lines.vao); gl.drawArrays(gl.LINES, 0, lines.n) }
      gl.bindVertexArray(null)
    }
    function alive() { let n = 0; for (let i = 0; i < MAX; i++) if (life[i] > 0) n++; return n }
    function stats() { return { points: pts.n, lines: lines.n, err: gl.getError(), lost: gl.isContextLost() } }
    return { update, draw, hit, burst, alive, stats }
  }

  function perspective(fovY, aspect, near, far) {
    const f = 1 / Math.tan(fovY / 2), nf = 1 / (near - far)
    return new Float32Array([f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) * nf, -1, 0, 0, 2 * far * near * nf, 0])
  }
  const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1])
  root.HandDanceRender = { create, perspective, IDENTITY }
})(window)
