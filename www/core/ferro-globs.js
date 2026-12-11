(function (root) {
  'use strict'
  // 2026-12-10 Ferro Sim engine "globs": Liquid Globs 3D (incompressible PBD liquid droplets & lava lamp).
  // Built around Position-Based Fluid (PBD) hard incompressibility constraints so parcels NEVER crush onto
  // one point like a rubber ball:
  //   - Slamming into a wall squishes the fluid flat along the glass, converts normal momentum into tangential
  //     splash flow, and breaks off droplets.
  //   - Pulling with a finger/magnet stretches a sleek leading lobe while Stokes-like size- and surface-dependent
  //     carrier drag leaves trailing liquid necks and peeling droplets.
  //   - Short-range breakable surface-tension cohesion fuses nearby globs smoothly and snaps cleanly under shear,
  //     stretching necks, or wall impact.
  //   - Optional 4-cell thermal lava-lamp convection warms globs at the bottom so they bud off, rise, cool & sink.
  // Rendered as a true 3D smooth-min SDF with glass-wall meniscus flattening in render/ferro-globs.js.
  const C = typeof module !== 'undefined' ? Object.assign({}, require('./ferro-sim.js')) : root.VizCore
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
  const MAX_BLOBS = 64
  const Z_HALF = 0.145   // 3D glass chamber depth (plump curved 3D domes, never flat clipped coins)
  const COUNT_BY_QUALITY = { high: 38, medium: 28, low: 20 }

  function rng(seed) {
    let a = seed >>> 0
    return () => {
      a = a + 0x6D2B79F5 | 0
      let t = Math.imul(a ^ a >>> 15, 1 | a)
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t
      return ((t ^ t >>> 14) >>> 0) / 4294967296
    }
  }

  function blobCountForQuality(level) {
    return COUNT_BY_QUALITY[level] || COUNT_BY_QUALITY.high
  }

  class FerroGlobs {
    constructor(seed = 19) {
      this.seed = seed
      this.n = 0
      this.fluidAt = -1
      this.geoKey = ''
      this.time = 0
      this.x = new Float32Array(MAX_BLOBS)
      this.y = new Float32Array(MAX_BLOBS)
      this.z = new Float32Array(MAX_BLOBS)
      this.px = new Float32Array(MAX_BLOBS)       // previous position for PBD velocity update
      this.py = new Float32Array(MAX_BLOBS)
      this.pz = new Float32Array(MAX_BLOBS)
      this.vx = new Float32Array(MAX_BLOBS)
      this.vy = new Float32Array(MAX_BLOBS)
      this.vz = new Float32Array(MAX_BLOBS)
      this.ax = new Float32Array(MAX_BLOBS)
      this.ay = new Float32Array(MAX_BLOBS)
      this.az = new Float32Array(MAX_BLOBS)
      this.r = new Float32Array(MAX_BLOBS)
      this.mass = new Float32Array(MAX_BLOBS)
      this.invM = new Float32Array(MAX_BLOBS)
      this.temp = new Float32Array(MAX_BLOBS)     // -1..+1 thermal buoyancy state (lava lamp)
      this.magGain = new Float32Array(MAX_BLOBS)  // slight per-parcel susceptibility variation
      this.phase = new Float32Array(MAX_BLOBS)
      this.nc = new Float32Array(MAX_BLOBS)       // smoothed local neighbor coordination count
      this.impact = new Float32Array(MAX_BLOBS)   // wall-impact splash timer (s) — weakens cohesion during splat
      this.spVx = new Float32Array(MAX_BLOBS)     // post-projection wall-splash crown impulse
      this.spVy = new Float32Array(MAX_BLOBS)
      // Dynamic 3D stretch axis (unit vector) and volume-preserving elongation ratio (1..1.42)
      this.sx = new Float32Array(MAX_BLOBS)
      this.sy = new Float32Array(MAX_BLOBS)
      this.sz = new Float32Array(MAX_BLOBS)
      this.st = new Float32Array(MAX_BLOBS)
      // Packed GPU arrays: A = (x, y, z, r), B = (sx, sy, sz, stretch)
      this.packA = new Float32Array(MAX_BLOBS * 4)
      this.packB = new Float32Array(MAX_BLOBS * 4)
      this.bMin = new Float32Array(4)
      this.bMax = new Float32Array(4)
      this.resetPending = true
    }

    reset(count = 38, fluid = 0.12, geo = null) {
      const n = clamp(Math.floor(count || 38), 10, MAX_BLOBS)
      const g = geo || null
      this.n = n
      this.fluidAt = fluid
      this.geoKey = g ? g.key : 'round'
      this.time = 0
      this.resetPending = false
      const rand = rng(this.seed + n * 131)
      const area = C.fsimFluidArea(g)
      const fArea = Math.max(0.03, clamp(fluid, 0.04, 0.45)) * area

      // Multi-scale hierarchy: ~26% larger core parcels, ~48% medium fluid parcels, ~26% smaller droplet parcels.
      const raw = new Float32Array(n)
      let sumR2 = 0
      const nBig = Math.max(4, Math.round(n * 0.26))
      const nMed = Math.max(6, Math.round(n * 0.48))
      for (let i = 0; i < n; i++) {
        let w
        if (i < nBig) w = 1.15 + rand() * 0.24
        else if (i < nBig + nMed) w = 0.78 + rand() * 0.28
        else w = 0.42 + rand() * 0.24
        raw[i] = w
        sumR2 += w * w
      }
      // Scale radii so incompressible non-overlapping parcels fill ~0.92 of the fluid area naturally.
      const scale = Math.sqrt((fArea * 0.92) / (Math.PI * sumR2))
      let rAvg = 0
      for (let i = 0; i < n; i++) {
        this.r[i] = clamp(raw[i] * scale, 0.013, 0.056)
        rAvg += this.r[i]
      }
      rAvg /= n

      const by = g ? g.by : 0.5
      const R0 = Math.sqrt(fArea / Math.PI) * 1.28
      const cx = 0.5, cy = 0.5 + 0.02 * by
      for (let i = 0; i < n; i++) {
        const isSat = i >= nBig + nMed
        let px = cx, py = cy, ok = false
        for (let k = 0; k < 28 && !ok; k++) {
          const rad = R0 * (isSat ? 0.65 + 0.8 * Math.sqrt(rand()) : 0.95 * Math.sqrt(rand())) * (1 + k * 0.06)
          const ang = rand() * Math.PI * 2
          px = cx + Math.cos(ang) * rad
          py = cy + Math.sin(ang) * rad
          ok = C.fsimSdf(g, px, py) < -(this.r[i] * 0.75 + 0.008)
        }
        if (!ok) {
          const q = C.fsimPushFree(g, px, py, this.r[i] * 0.75 + 0.008)
          px = q[0]; py = q[1]
        }
        this.x[i] = px; this.px[i] = px
        this.y[i] = py; this.py[i] = py
        this.z[i] = (rand() * 2 - 1) * Math.min(Z_HALF * 0.45, this.r[i] * 0.9)
        this.pz[i] = this.z[i]
        this.vx[i] = (rand() - 0.5) * 0.05
        this.vy[i] = (rand() - 0.5) * 0.05
        this.vz[i] = (rand() - 0.5) * 0.02
        const m = Math.pow(this.r[i] / rAvg, 1.8)
        this.mass[i] = m
        this.invM[i] = 1 / (m + 0.08)
        this.magGain[i] = (isSat ? 1.12 : 0.85) + rand() * 0.34
        this.temp[i] = (i % 2 === 0 ? 1 : -1) * (0.25 + rand() * 0.65)
        this.phase[i] = rand() * Math.PI * 2
        this.nc[i] = 3
        this.impact[i] = 0
        this.sx[i] = 0; this.sy[i] = 1; this.sz[i] = 0; this.st[i] = 1
      }
      // Run 6 initial relaxation passes so seeded parcels start cleanly separated (non-overlapping).
      for (let it = 0; it < 6; it++) this._projectConstraints(g, 0.92, false, 0.01)
      for (let i = 0; i < n; i++) { this.px[i] = this.x[i]; this.py[i] = this.y[i]; this.pz[i] = this.z[i] }
      this._pack()
      return this
    }

    // Step the 3D fluid for simDt simulated seconds.
    step(simDt, U, M = null, K = null, opts = {}) {
      const geo = opts.geo || null
      const wantN = clamp(Math.floor(opts.count || this.n || 38), 10, MAX_BLOBS)
      const fluid = Number.isFinite(opts.fluid) ? opts.fluid : (this.fluidAt > 0 ? this.fluidAt : 0.12)
      const gKey = geo ? geo.key : 'round'
      if (!this.n || wantN !== this.n || Math.abs(fluid - this.fluidAt) > 1e-4 || gKey !== this.geoKey || opts.reset || this.resetPending) {
        this.reset(wantN, fluid, geo)
      }
      if (!(simDt > 0)) { this._pack(); return 0 }
      const dt = Math.min(simDt, 0.06)
      const steps = clamp(Math.ceil(dt * 180 - 1e-6), 1, 6)
      const h = dt / steps
      for (let s = 0; s < steps; s++) this._substep(h, U, M, K, geo, opts)
      this._pack()
      return steps
    }

    // Hard PBD incompressibility & glass-wall constraints:
    // Prevents parcels from ever stacking onto one point; slamming into a wall forces trailing parcels
    // sideways along the glass, creating genuine wall-squish ribbons and splashing breakaway droplets!
    _projectConstraints(geo, minSepRatio, trackImpact, h) {
      const n = this.n
      const x = this.x, y = this.y, z = this.z, r = this.r, invM = this.invM
      const vx = this.vx, vy = this.vy
      const hasObs = !!(geo && geo.obs && geo.obs.length)

      // 1. Pairwise incompressible separation (stiff PBD distance projection)
      for (let i = 0; i < n; i++) {
        const xi = x[i], yi = y[i], zi = z[i], ri = r[i], wi = invM[i]
        for (let j = i + 1; j < n; j++) {
          const dx = x[j] - xi, dy = y[j] - yi, dz = z[j] - zi
          const minD = (ri + r[j]) * minSepRatio
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 >= minD * minD) continue
          let d = Math.sqrt(d2)
          let nx, ny, nz
          if (d < 1e-5) {
            const ang = (i * 2.39996 + j * 1.1) % 6.28318
            nx = Math.cos(ang); ny = Math.sin(ang); nz = 0
            d = 1e-5
          } else {
            nx = dx / d; ny = dy / d; nz = dz / d
          }
          const pen = (minD - d) * 0.84
          const wj = invM[j], wSum = wi + wj
          const ci = pen * (wi / wSum), cj = pen * (wj / wSum)
          // Slightly bias separation into XY when squished in Z so wall impacts spread widely across the window!
          const zScale = 0.72
          x[i] -= nx * ci; y[i] -= ny * ci; z[i] -= nz * ci * zScale
          x[j] += nx * cj; y[j] += ny * cj; z[j] += nz * cj * zScale
        }
      }

      // Compute fluid centroid so fast wall impacts splat cleanly OUTWARD along the wall tangent
      // (top half of a right-wall slam splashes UP along the rim, bottom half splashes DOWN!).
      let cmx = 0, cmy = 0
      if (trackImpact && n > 0) {
        for (let i = 0; i < n; i++) { cmx += x[i]; cmy += y[i] }
        cmx /= n; cmy /= n
      }

      // 2. Container & obstacle glass walls (margin = 0.56 * r so smooth-min SDF visibly flattens against glass!)
      for (let i = 0; i < n; i++) {
        let nx = x[i], ny = y[i], nz = z[i]
        const margin = r[i] * 0.54 + 0.002
        if (hasObs && trackImpact) {
          const ox = this.px[i], oy = this.py[i]
          for (let k = 1; k <= 3; k++) {
            const tx = ox + (nx - ox) * k / 3, ty = oy + (ny - oy) * k / 3
            if (C.fsimSdf(geo, tx, ty) > -margin) { nx = tx; ny = ty; break }
          }
        }
        let ph = C.fsimSdf(geo, nx, ny) + margin
        if (ph > 0) {
          let nn = C.fsimSdfGrad(geo, nx, ny)
          for (let it = 0; it < 3 && ph > 0; it++) {
            nn = C.fsimSdfGrad(geo, nx, ny)
            nx -= nn[0] * ph; ny -= nn[1] * ph
            ph = C.fsimSdf(geo, nx, ny) + margin
          }
          if (trackImpact) {
            const vn = vx[i] * nn[0] + vy[i] * nn[1]
            if (vn > 0.16) {
              // Fast impact on glass triggers genuine liquid splat: weakens cohesion & channels normal momentum sideways!
              const hitStr = clamp((vn - 0.16) * 1.8, 0, 1.5)
              const tx = -nn[1], ty = nn[0]
              const offT = (nx - cmx) * tx + (ny - cmy) * ty
              const vt = vx[i] * tx + vy[i] * ty
              const isFlank = Math.abs(offT) > 0.032 || this.r[i] < 0.030
              this.impact[i] = Math.max(this.impact[i], isFlank ? 0.45 + 0.45 * hitStr : 0.22 + 0.25 * hitStr)
              // Push outward from the impact core along the wall tangent so the glob flattens & flings rim droplets!
              const dir = Math.abs(offT) > 0.005 ? Math.sign(offT) : (Math.abs(vt) > 0.04 ? Math.sign(vt) : (i % 2 === 0 ? 1 : -1))
              const spreadFactor = clamp(0.65 + Math.abs(offT) * 11.0, 0.65, 1.85)
              const splash = vn * 1.15 * spreadFactor
              nx += tx * dir * splash * h
              ny += ty * dir * splash * h
              // Outer crown / flank droplets receive a real splash velocity impulse (tangential + slight inward arc)
              // so they visibly pinch off the squished wall ribbon instead of getting sucked straight back in!
              if (isFlank && hitStr > 0.22) {
                const kick = vn * (0.95 + 0.65 * Math.min(1, Math.abs(offT) * 12))
                this.spVx[i] += tx * dir * kick - nn[0] * vn * 0.55
                this.spVy[i] += ty * dir * kick - nn[1] * vn * 0.55
              }
            }
          }
        }
        // Front / back glass plates (keeps blobs comfortably inside Z_HALF so front face stays curved & glossy)
        const zLim = Math.max(0.02, Z_HALF - r[i] * 0.68)
        if (nz > zLim) nz = zLim
        else if (nz < -zLim) nz = -zLim
        x[i] = nx; y[i] = ny; z[i] = nz
      }
    }

    _substep(h, U, M, K, geo, opts) {
      const n = this.n
      this.time += h
      const t = this.time

      // Unpack shared FerroSim uniforms
      const gPrime = U[0]
      const kDrag = U[1]
      const tension = U[3]
      const cohesion = U[4]
      const viscosity = U[5]
      const A1s1 = U[6]
      const dMag = Math.max(0.08, U[7] || 0.5)
      const m1x = U[8], m1y = U[9], m2x = U[10], m2y = U[11]
      const A2s2p = U[12]
      const spikesK = U[13]
      const physMode = U[15] >= 0.5
      const gx = U[16], gy = U[17]
      const shx = U[18], shy = U[19]
      const swirlW = U[20], stirAmp = U[21], waveAmp = U[22]
      const fcx = U[24], fcy = U[25], pushPull = U[26], fRad = Math.max(0.05, U[27] || 0.25)
      const spOn = U[32] > 0.5, spX = U[33], spY = U[34], spR = Math.max(0.01, U[35] || 0.25), spSoft = clamp(U[36] || 0, 0, 1)
      const s1 = U[37], s2 = U[38]
      const relax = U[45] || 0

      const lava = clamp(Number.isFinite(opts.lavaLamp) ? opts.lavaLamp : 0.45, 0, 1.5)
      const brk = clamp(Number.isFinite(opts.breakup) ? opts.breakup : 0.55, 0, 1)
      const bass = clamp(opts.audio && opts.audio.bass ? opts.audio.bass : 0, 0, 1.5)

      const x = this.x, y = this.y, z = this.z
      const vx = this.vx, vy = this.vy, vz = this.vz
      const ax = this.ax, ay = this.ay, az = this.az
      const r = this.r, invM = this.invM, temp = this.temp, nc = this.nc, imp = this.impact
      const fCore = K && K.core > 0 ? K.core : 0.025

      // Active magnetic / touch / pad / FX pull points
      const mags = []
      if (Math.abs(A1s1) > 1e-4) mags.push([m1x, m1y, -0.028, A1s1, s1, 0])
      if (Math.abs(A2s2p) > 1e-4) mags.push([m2x, m2y, 0.028, A2s2p, s2, 0])
      if (M) {
        for (let k = 0; k < 8; k++) {
          const sw = M[k * 4 + 3]
          if (sw > 0) {
            const zOff = 0.036 * Math.sin(k * 2.17 + t * 0.65)
            mags.push([M[k * 4], M[k * 4 + 1], zOff, M[k * 4 + 2], sw, K ? K[k] : 0])
          }
        }
      }

      const newNc = new Float32Array(n)
      const pullX = new Float32Array(n)
      const pullY = new Float32Array(n)
      const pullZ = new Float32Array(n)
      const bx = geo ? geo.bx : 0.5
      const by = geo ? geo.by : 0.5
      const yBot = 0.5 - by, ySpan = Math.max(0.2, 2 * by)

      // 1. Body forces: gravity + 4-cell lava-lamp convection + spatially varying magnetic pull + extra forces
      for (let i = 0; i < n; i++) {
        if (imp[i] > 0) imp[i] = Math.max(0, imp[i] - h)
        const px = x[i], py = y[i], pz = z[i]
        if (lava > 0.001) {
          const yn = clamp((py - yBot) / ySpan, 0, 1)
          const xn = Math.abs(px - 0.5) / Math.max(0.15, bx)
          const cell = i & 3
          const cellPhase = cell * 1.5708 + 0.35 * Math.sin(this.phase[i])
          const centerHot = Math.exp(-xn * xn * 1.8)
          const heat = yn < 0.38 ? ((0.38 - yn) / 0.38) * (0.45 + 0.85 * centerHot) : 0
          const cool = yn > 0.56 ? ((yn - 0.56) / 0.44) * (0.65 + 0.55 * xn) : (xn > 0.65 ? 0.14 * (xn - 0.65) : 0)
          const wave = Math.sin(t * 0.55 + cellPhase)
          const cellDrive = 0.52 * wave * (0.5 + 0.5 * brk)
          temp[i] = clamp(temp[i] + h * (0.85 * heat + cellDrive - 0.80 * cool - 0.14 * temp[i]), -1, 1)
        } else {
          temp[i] *= Math.max(0, 1 - h * 0.9)
        }
        const gScale = lava > 0.001
          ? (1 - 0.86 * Math.min(1, lava)) - 1.55 * lava * temp[i]
          : 1
        let fx = gx * gPrime * gScale + shx
        let fy = gy * gPrime * gScale + shy
        let fz = -pz * 0.45

        if (lava > 0.01) {
          const cell = i & 3
          fx += Math.sin(t * 0.48 + cell * 1.7 + py * 3.8) * 0.45 * lava
          fz += Math.cos(t * 0.42 + cell * 2.1 - py * 3.4) * 0.20 * lava
        }

        // Magnets & touch/pad/FX pull points:
        // Stronger near-field gradient so the leading face of a glob lunges forward FIRST and stretches
        // a real liquid neck behind it. Freshly splashed droplets (imp > 0.2) briefly resist being vacuumed back!
        const mg = this.magGain[i] * (imp[i] > 0.15 ? clamp(1 - imp[i] * 1.15, 0.22, 1) : 1)
        let magHit = 0
        for (let k = 0; k < mags.length; k++) {
          const m = mags[k]
          const dx = m[0] - px, dy = m[1] - py, dz = m[2] - pz
          const r2d = Math.hypot(dx, dy) + 1e-5
          const r3d = Math.hypot(dx, dy, dz) + 1e-5
          const L = m[5]
          let acc
          if (L > 0) {
            // Finger/pad pull with crisp spatial falloff so nearer parcels accelerate faster than trailing ones
            const prox = 0.65 + 0.75 * Math.exp(-r2d * r2d / 0.055)
            acc = m[3] * C.fsimFingerKernel(r2d, L, fCore) * 0.56 * prox
          } else {
            const kern = physMode ? C.fsimPhysKernel(r2d, dMag) : C.fsimSoftKernel(r2d, dMag)
            const prox = 0.72 + 0.62 * Math.exp(-r2d * r2d / 0.08)
            acc = m[3] * (physMode ? m[4] : 1) * kern * 0.56 * prox
          }
          const a = acc * mg
          const axm = dx / r3d * a, aym = dy / r3d * a, azm = dz / r3d * a * 0.55
          fx += axm; fy += aym; fz += azm
          pullX[i] += axm; pullY[i] += aym; pullZ[i] += azm
          magHit += Math.abs(acc) * 0.02
        }

        // Audio bass radial breathing & 3D agitation
        if (bass > 0.05) {
          const dx = px - 0.5, dy = py - 0.5, dl = Math.hypot(dx, dy) + 0.04
          const pulse = bass * 1.05 * Math.sin(t * 7.0 + this.phase[i])
          fx += (dx / dl) * pulse * 0.45
          fy += (dy / dl) * pulse * 0.45
          fz += Math.cos(t * 5.5 + this.phase[i]) * bass * 0.42
        }

        // Effect spot weight
        let sw = 1
        if (spOn) {
          const sd = Math.hypot(px - spX, py - spY)
          const inn = spR * (1 - spSoft)
          sw = 1 - clamp((sd - inn) / Math.max(1e-4, spR - inn), 0, 1)
          sw = sw * sw * (3 - 2 * sw)
        }

        // Extra forces: swirl, push/pull, pressure wave, curl stir
        const dcx = px - fcx, dcy = py - fcy
        const dc2 = dcx * dcx + dcy * dcy, dl = Math.sqrt(dc2) + 1e-5
        const fall = Math.exp(-dc2 / (fRad * fRad))
        if (Math.abs(swirlW) > 1e-4) {
          fx += swirlW * (-dcy) * fall * 0.38 * sw
          fy += swirlW * dcx * fall * 0.38 * sw
          fz += swirlW * Math.sin(Math.atan2(dcy, dcx) * 2 + t * 2) * 0.03 * fall * sw
        }
        if (Math.abs(pushPull) > 1e-4) {
          fx += pushPull * (-dcx / (dl + 0.03)) * fall * 0.52 * sw
          fy += pushPull * (-dcy / (dl + 0.03)) * fall * 0.52 * sw
        }
        if (Math.abs(waveAmp) > 1e-4) {
          const wv = waveAmp * Math.sin(6.2832 * dl / 0.16 - 6.2832 * 2.4 * t) * Math.exp(-dl / 0.55) * 0.52 * sw
          fx += (dcx / dl) * wv; fy += (dcy / dl) * wv; fz += Math.cos(dl * 28 - t * 14) * waveAmp * 0.08 * sw
        }
        if (stirAmp > 1e-4) {
          const p1 = 6.1 * px + 1.3 * t, p2 = 5.3 * py - 0.9 * t, q = 9.7 * px - 1.7 * py + 1.1 * t + 2
          const gxS = 6.1 * Math.cos(p1) * Math.cos(p2) + 0.6 * 9.7 * Math.cos(q)
          const gyS = -5.3 * Math.sin(p1) * Math.sin(p2) - 0.6 * 1.7 * Math.cos(q)
          const ux = (gyS / 7) * stirAmp * sw, uy = (-gxS / 7) * stirAmp * sw
          fx += kDrag * ux * 1.9
          fy += kDrag * uy * 1.9
          fz += Math.sin(px * 9 + py * 7 + t * 1.8) * stirAmp * kDrag * 0.45 * sw
        }
        if (spikesK > 0.05 && magHit > 0.15) {
          const spA = Math.min(2, spikesK) * Math.min(1.5, magHit) * 0.5
          fx += Math.sin(this.phase[i] * 7 + t * 16) * spA
          fy += Math.cos(this.phase[i] * 5 - t * 14) * spA
        }

        ax[i] = fx; ay[i] = fy; az[i] = fz
      }

      // 2. Breakable short-range liquid surface-tension cohesion + gentle XSPH viscosity
      //    Kept fluid & deformable (never rigid rubber): weakens sharply during wall-impact splat,
      //    stretching necks, high velocity shear, or thermal contrast so real droplets break free!
      const cohScale = (0.36 + 0.065 * cohesion + 16 * tension) * (1.38 - 0.98 * brk) * (1 + 1.4 * relax)
      const rcMul = 2.02 - 0.48 * brk + 0.28 * relax
      const viscK = clamp(0.085 * viscosity, 0.12, 2.8)

      for (let i = 0; i < n; i++) {
        const xi = x[i], yi = y[i], zi = z[i], ri = r[i]
        const vxi = vx[i], vyi = vy[i], vzi = vz[i]
        const impI = imp[i]
        for (let j = i + 1; j < n; j++) {
          const dx = x[j] - xi, dy = y[j] - yi, dz = z[j] - zi
          const s = ri + r[j]
          const rMax = s * rcMul
          const d2 = dx * dx + dy * dy + dz * dz
          if (d2 >= rMax * rMax) continue
          const d = Math.sqrt(d2) + 1e-6
          const nx = dx / d, ny = dy / d, nz = dz / d

          if (d < s * 1.48) {
            const w = 1 - d / (s * 1.48)
            newNc[i] += w; newNc[j] += w
          }

          // Capillary cohesion acts outside the hard incompressible core (d > 0.90 * s)
          const cohStart = s * 0.90
          if (d > cohStart) {
            const u = (d - cohStart) / Math.max(1e-4, rMax - cohStart)
            const bell = 4 * u * (1 - u) * (1 - u)
            let cMul = 1
            const dvx = vx[j] - vxi, dvy = vy[j] - vyi, dvz = vz[j] - vzi
            const vSep = dvx * nx + dvy * ny + dvz * nz
            const vRel = Math.hypot(dvx, dvy, dvz)
            // Rayleigh-Plateau neck pinch-off & high-shear droplet shedding
            if (vSep > 0.04) {
              const neckFactor = (nc[i] < 3.6 && nc[j] < 3.6) ? 1.0 : 0.55
              cMul *= clamp(1 - (0.45 + 0.50 * brk) * neckFactor * Math.min(1, vSep * 3.8), 0.08, 1)
            }
            if (vRel > 0.35) {
              cMul *= clamp(1 - (vRel - 0.35) * (0.45 + 0.45 * brk), 0.15, 1)
            }
            // Wall-impact splat breakup: fluid slamming the glass loses cohesion briefly so rim droplets splash off!
            const impMax = Math.max(impI, imp[j])
            if (impMax > 0.01) {
              cMul *= clamp(1 - impMax * (2.0 + 1.5 * brk), 0.10, 1)
            }
            // Thermal shear breakup for lava-lamp convection
            if (lava > 0.15) {
              const dTemp = Math.abs(temp[i] - temp[j])
              if (dTemp > 0.42) cMul *= clamp(1 - (dTemp - 0.42) * 0.95 * (0.4 + 0.6 * brk), 0.12, 1)
            }
            const fPair = cohScale * bell * cMul
            const fi = fPair * invM[i], fj = fPair * invM[j]
            ax[i] += nx * fi; ay[i] += ny * fi; az[i] += nz * fi
            ax[j] -= nx * fj; ay[j] -= ny * fj; az[j] -= nz * fj
            pullX[i] += nx * fPair * 0.4; pullY[i] += ny * fPair * 0.4; pullZ[i] += nz * fPair * 0.4
            pullX[j] -= nx * fPair * 0.4; pullY[j] -= ny * fPair * 0.4; pullZ[j] -= nz * fPair * 0.4
          }

          // Gentle pairwise viscosity (keeps flowing liquid syrupy without locking droplets into a rigid block)
          const vCut = s * 1.42
          if (d < vCut) {
            const wv = 1 - d / vCut
            const w2 = wv * wv * viscK * (Math.max(impI, imp[j]) > 0.05 ? 0.35 : 1)
            const fvx = (vx[j] - vxi) * w2
            const fvy = (vy[j] - vyi) * w2
            const fvz = (vz[j] - vzi) * w2
            ax[i] += fvx * invM[i]; ay[i] += fvy * invM[i]; az[i] += fvz * invM[i]
            ax[j] -= fvx * invM[j]; ay[j] -= fvy * invM[j]; az[j] -= fvz * invM[j]
            if (lava > 0.001 && d < s * 1.05) {
              const dtT = (temp[j] - temp[i]) * h * 0.42 * wv
              temp[i] += dtT; temp[j] -= dtT
            }
          }
        }
      }

      // 3. Predict positions with size- & surface-dependent Stokes carrier drag (outer/smaller droplets lag behind,
      //    stretching organic liquid tails!), then run 4 hard PBD incompressibility + wall-squish projection passes!
      const baseDrag = kDrag * 0.34 * (1 + 0.65 * relax)
      for (let i = 0; i < n; i++) {
        nc[i] = nc[i] * 0.78 + newNc[i] * 0.22
        let aax = ax[i], aay = ay[i], aaz = az[i]
        const al = Math.hypot(aax, aay, aaz)
        if (al > 95) { const sc = 95 / al; aax *= sc; aay *= sc; aaz *= sc }
        // Exposed surface & smaller satellite parcels feel stronger carrier drag -> real trailing tails & shedding!
        const exposure = clamp(1 - nc[i] / 5.5, 0, 1)
        const stokes = clamp(0.032 / Math.max(0.012, r[i]), 0.65, 1.85)
        const dEff = baseDrag * (0.55 + 0.75 * exposure) * (0.65 + 0.35 * stokes)
        const invD = 1 / (1 + h * dEff)
        let nvx = (vx[i] + h * aax) * invD
        let nvy = (vy[i] + h * aay) * invD
        let nvz = (vz[i] + h * aaz) * invD
        const vl = Math.hypot(nvx, nvy, nvz)
        if (vl > 3.2) { const sc = 3.2 / vl; nvx *= sc; nvy *= sc; nvz *= sc }
        vx[i] = nvx; vy[i] = nvy; vz[i] = nvz
        this.px[i] = x[i]; this.py[i] = y[i]; this.pz[i] = z[i]
        x[i] += nvx * h; y[i] += nvy * h; z[i] += nvz * h
      }

      // 4. Hard PBD constraint solver (4 iterations):
      //    Enforces real liquid volume preservation + converts wall slam into wide sideways squish & splash!
      this.spVx.fill(0, 0, n); this.spVy.fill(0, 0, n)
      for (let it = 0; it < 4; it++) {
        this._projectConstraints(geo, 0.90, it === 0, h)
      }

      // 5. Update true post-projection velocities + crown splash + wall friction + plump 3D elongation
      const invH = 1 / Math.max(1e-5, h)
      const stRelax = 1 - Math.exp(-h * 9.5)
      for (let i = 0; i < n; i++) {
        let nvx = (x[i] - this.px[i]) * invH + this.spVx[i] * (0.45 + 0.85 * brk)
        let nvy = (y[i] - this.py[i]) * invH + this.spVy[i] * (0.45 + 0.85 * brk)
        let nvz = (z[i] - this.pz[i]) * invH
        // Gentle viscous wetting drag right along the glass wall (reduced during fast splash so droplets glide & break off!)
        const phW = C.fsimSdf(geo, x[i], y[i]) + r[i] * 0.65
        if (phW > 0 && imp[i] < 0.08) {
          const fr = Math.min(0.6, 0.08 * h * 60)
          nvx *= (1 - fr); nvy *= (1 - fr)
        }
        const vl = Math.hypot(nvx, nvy, nvz)
        if (vl > 3.2) { const sc = 3.2 / vl; nvx *= sc; nvy *= sc; nvz *= sc }
        vx[i] = nvx; vy[i] = nvy; vz[i] = nvz

        // Plump 3D liquid elongation along velocity/stretch (or flattened tangent to the wall when pressed on glass!)
        let dirX = nvx * 1.4 + pullX[i] * 0.14
        let dirY = nvy * 1.4 + pullY[i] * 0.14
        let dirZ = nvz * 1.4 + pullZ[i] * 0.14
        let wallSquish = 0
        if (phW > 0) {
          const nn = C.fsimSdfGrad(geo, x[i], y[i])
          // Stretch tangentially along the curved glass wall when squished against it!
          dirX += -nn[1] * 0.65; dirY += nn[0] * 0.65
          wallSquish = 0.24
        }
        const dMagS = Math.hypot(dirX, dirY, dirZ)
        if (dMagS > 0.05) {
          const tx = dirX / dMagS, ty = dirY / dMagS, tz = dirZ / dMagS
          const dot = this.sx[i] * tx + this.sy[i] * ty + this.sz[i] * tz
          const sgn = dot < 0 ? -1 : 1
          let rx = this.sx[i] + (tx * sgn - this.sx[i]) * stRelax
          let ry = this.sy[i] + (ty * sgn - this.sy[i]) * stRelax
          let rz = this.sz[i] + (tz * sgn - this.sz[i]) * stRelax
          const rl = Math.hypot(rx, ry, rz) || 1
          this.sx[i] = rx / rl; this.sy[i] = ry / rl; this.sz[i] = rz / rl
        }
        const isolated = nc[i] < 0.45
        const cap = isolated ? 1.18 : 1.42
        const tgtSt = clamp(1 + wallSquish + vl * 0.34, 1, cap)
        this.st[i] += (tgtSt - this.st[i]) * stRelax
      }
    }

    _pack() {
      const n = this.n, A = this.packA, B = this.packB
      let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9
      for (let i = 0; i < n; i++) {
        const px = this.x[i], py = this.y[i], pz = this.z[i], ri = this.r[i], st = this.st[i]
        A[i * 4] = px; A[i * 4 + 1] = py; A[i * 4 + 2] = pz; A[i * 4 + 3] = ri
        B[i * 4] = this.sx[i]; B[i * 4 + 1] = this.sy[i]; B[i * 4 + 2] = this.sz[i]; B[i * 4 + 3] = st
        // Smooth-min SDF influence margin around each blob
        const pad = ri * st + 0.135
        if (px - pad < x0) x0 = px - pad
        if (py - pad < y0) y0 = py - pad
        if (pz - pad < z0) z0 = pz - pad
        if (px + pad > x1) x1 = px + pad
        if (py + pad > y1) y1 = py + pad
        if (pz + pad > z1) z1 = pz + pad
      }
      this.bMin[0] = x0; this.bMin[1] = y0; this.bMin[2] = z0; this.bMin[3] = 0
      this.bMax[0] = x1; this.bMax[1] = y1; this.bMax[2] = z1; this.bMax[3] = 0
    }

    // Connected-component droplet / glob counter and health metrics
    stats(geo = null) {
      const n = this.n
      if (!n) return { count: 0, pieces: 0, spread: 0, finite: true, outside: 0 }
      let sx = 0, sy = 0, finite = true, outside = 0, worst = -1, maxSt = 1
      let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
      for (let i = 0; i < n; i++) {
        const px = this.x[i], py = this.y[i], pz = this.z[i]
        if (!Number.isFinite(px) || !Number.isFinite(py) || !Number.isFinite(pz) || !Number.isFinite(this.vx[i])) finite = false
        sx += px; sy += py
        if (px < x0) x0 = px; if (px > x1) x1 = px
        if (py < y0) y0 = py; if (py > y1) y1 = py
        if (this.st[i] > maxSt) maxSt = this.st[i]
        const d = C.fsimSdf(geo, px, py)
        if (d > worst) worst = d
        if (d > 1e-3) outside++
      }
      const mx = sx / n, my = sy / n
      let v2 = 0
      for (let i = 0; i < n; i++) v2 += (this.x[i] - mx) ** 2 + (this.y[i] - my) ** 2
      const seen = new Uint8Array(n)
      let pieces = 0
      const sizes = []
      for (let i = 0; i < n; i++) {
        if (seen[i]) continue
        pieces++; seen[i] = 1
        const st = [i]; let sz = 0
        while (st.length) {
          const a = st.pop(); sz++
          for (let b = 0; b < n; b++) {
            if (seen[b]) continue
            // Two blobs are visibly fused under smooth-min K = 0.038 when gap < ~0.055 Wh
            const cut = this.r[a] + this.r[b] + 0.052
            const dx = this.x[a] - this.x[b], dy = this.y[a] - this.y[b], dz = this.z[a] - this.z[b]
            if (dx * dx + dy * dy + dz * dz < cut * cut) { seen[b] = 1; st.push(b) }
          }
        }
        sizes.push(sz)
      }
      sizes.sort((a, b) => b - a)
      return {
        count: n, pieces, sizes,
        centroid: [mx, my],
        spread: Math.sqrt(v2 / n),
        box: [(x0 - 0.5) * 2, (y0 - 0.5) * 2, (x1 - 0.5) * 2, (y1 - 0.5) * 2],
        maxStretch: maxSt,
        finite, worst, outside
      }
    }
  }

  const api = { FSIM_GLOBS_MAX: MAX_BLOBS, FSIM_GLOBS_Z: Z_HALF, fsimGlobsCount: blobCountForQuality, FerroGlobs }
  if (typeof module !== 'undefined') module.exports = api
  if (root) Object.assign(root.VizCore = root.VizCore || {}, api)
})(typeof window !== 'undefined' ? window : null)
