/* Visualizer Lab · Gallery kit (2026-11-05). One shared harness for every gallery entry:
 *   audio in  — 🎤 mic, ♫ a file, or ◉ Demo (a built-in synth beat at the lab BPM, stereo, no network)
 *   analysis  — spectrum, waveform (mono + L/R), bass/mid/high auto-gained 0..1, onsets, a BPM beat clock
 *   pads      — keys A S D F G H J K L ; Q W E R T Y U I = pads 1–16, Web MIDI notes (Mikro via the
 *               browser), the on-screen pad strip; ↑ ↓ BPM, Enter = tap tempo, ` or F11 = full screen
 *   HUD       — ← Gallery, title, source buttons, BPM, ⓘ info (origin, license, what to try), params panel
 * Usage (plain script, no modules, works offline in the APK):
 *   const kit = VizKit.create({ slug, title, info, stereo, onHit(i, vel), onBeat(n) })
 *   kit.param({ id, label, min, max, step, value })  → { value } (saved per entry)
 *   kit.loop(a => { a.freq, a.wave, a.waveL, a.waveR, a.bass, a.mid, a.high, a.level, a.onset, a.beat, a.phase, a.bpm, a.hits, a.t, a.dt })
 * The lab BPM is read from the lab's own saved state (localStorage 'vizlab.current'), same origin. */
(function (root) {
  'use strict'
  const PAD_KEYS = ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG', 'KeyH', 'KeyJ', 'KeyK', 'KeyL', 'Semicolon', 'KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT', 'KeyY']
  const PAD_LABELS = ['A', 'S', 'D', 'F', 'G', 'H', 'J', 'K', 'L', ';', 'Q', 'W', 'E', 'R', 'T', 'Y']
  const qs = new URLSearchParams(location.search)
  const clamp = (v, a, b) => v < a ? a : v > b ? b : v

  function labBpm() {
    try { const s = JSON.parse(localStorage.getItem('vizlab.current') || 'null'); const b = s && s.metronome && +s.metronome.bpm; if (b >= 40 && b <= 200) return b } catch (_) {}
    return 120
  }

  // ---------- Demo synth: kick / snare / hats / bass / pad, scheduled ahead on the audio clock ----------
  function DemoSynth(ctx, out, getBpm) {
    const noiseBuf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const nd = noiseBuf.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1
    let step = 0, next = 0, timer = 0, running = false
    const bassNotes = [36, 36, 43, 41, 36, 36, 39, 41]
    const chords = [[48, 55, 60, 63], [44, 51, 56, 60], [46, 53, 58, 62], [43, 50, 55, 58]]
    const mtof = n => 440 * Math.pow(2, (n - 69) / 12)
    function pan(node, p) { const s = ctx.createStereoPanner ? ctx.createStereoPanner() : null; if (!s) { node.connect(out); return } s.pan.value = p; node.connect(s); s.connect(out) }
    function kick(t) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.12)
      g.gain.setValueAtTime(1, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.45); o.connect(g); pan(g, 0); o.start(t); o.stop(t + 0.5)
    }
    function noise(t, dur, freq, type, gain, p) {
      const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noiseBuf; s.playbackRate.value = 0.8 + Math.random() * 0.4
      f.type = type; f.frequency.value = freq; g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur)
      s.connect(f); f.connect(g); pan(g, p); s.start(t, Math.random() * 0.5); s.stop(t + dur + 0.05)
    }
    function snare(t) { noise(t, 0.22, 1800, 'bandpass', 0.7, -0.15); const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 190; g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12); o.connect(g); pan(g, -0.1); o.start(t); o.stop(t + 0.15) }
    function hat(t, open) { noise(t, open ? 0.28 : 0.05, 8000, 'highpass', open ? 0.25 : 0.18, 0.35) }
    function bass(t, n, dur) {
      const o = ctx.createOscillator(), f = ctx.createBiquadFilter(), g = ctx.createGain(); o.type = 'sawtooth'; o.frequency.value = mtof(n)
      f.type = 'lowpass'; f.frequency.setValueAtTime(900, t); f.frequency.exponentialRampToValueAtTime(160, t + dur); f.Q.value = 6
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.32, t + 0.01); g.gain.exponentialRampToValueAtTime(0.001, t + dur)
      o.connect(f); f.connect(g); pan(g, 0.05); o.start(t); o.stop(t + dur + 0.05)
    }
    function pad(t, notes, dur) {
      notes.forEach((n, k) => {
        const o = ctx.createOscillator(), g = ctx.createGain(); o.type = k % 2 ? 'triangle' : 'sawtooth'; o.frequency.value = mtof(n + 12); o.detune.value = (k - 1.5) * 7
        const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 1400
        g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(0.045, t + dur * 0.3); g.gain.linearRampToValueAtTime(0.0001, t + dur)
        o.connect(f); f.connect(g); pan(g, (k - 1.5) * 0.5); o.start(t); o.stop(t + dur + 0.05)
      })
    }
    function lead(t, n) {
      const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'square'; o.frequency.value = mtof(n)
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.005); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18)
      o.connect(g); pan(g, Math.sin(t) * 0.8); o.start(t); o.stop(t + 0.2)
    }
    const melody = [72, 75, 79, 82, 79, 75, 77, 74]
    function schedule() {
      const sp16 = 60 / getBpm() / 4
      while (next < ctx.currentTime + 0.15) {
        const s = step % 16, bar = Math.floor(step / 16)
        if (s % 4 === 0) kick(next)
        if (s === 10 && bar % 2) kick(next)
        if (s === 4 || s === 12) snare(next)
        if (s % 2 === 0) hat(next, s === 6 || s === 14)
        else if (Math.random() < 0.3) hat(next, false)
        if (s % 2 === 0) bass(next, bassNotes[(s / 2 + bar * 2) % 8], sp16 * 1.6)
        if (s === 0 && bar % 2 === 0) pad(next, chords[(bar / 2) % 4], sp16 * 32)
        if (bar % 4 >= 2 && (s === 3 || s === 7 || s === 11 || s === 14)) lead(next, melody[(s + bar) % 8])
        next += sp16; step++
      }
    }
    return {
      start() { if (running) return; running = true; step = 0; next = ctx.currentTime + 0.05; schedule(); timer = setInterval(schedule, 25) },
      stop() { running = false; clearInterval(timer) },
      get running() { return running },
    }
  }

  // ---------- Analysis ----------
  function Analysis(ctx, fft) {
    const split = ctx.createChannelSplitter(2), merger = ctx.createGain()
    const an = ctx.createAnalyser(), anL = ctx.createAnalyser(), anR = ctx.createAnalyser()
    an.fftSize = fft; an.smoothingTimeConstant = 0.6; anL.fftSize = anR.fftSize = 2048
    merger.connect(an); merger.connect(split); split.connect(anL, 0); split.connect(anR, 1)
    const bins = an.frequencyBinCount
    const freq = new Uint8Array(bins), freqF = new Float32Array(bins), prev = new Float32Array(bins)
    const wave = new Float32Array(an.fftSize), waveL = new Float32Array(2048), waveR = new Float32Array(2048)
    const peaks = { bass: 0.05, mid: 0.05, high: 0.05, level: 0.05 }
    let fluxAvg = 0, lastOnset = 0
    const binOf = hz => clamp(Math.round(hz / (ctx.sampleRate / 2) * bins), 0, bins - 1)
    const bandMean = (a, b) => { let s = 0; const i0 = binOf(a), i1 = Math.max(i0 + 1, binOf(b)); for (let i = i0; i < i1; i++) s += freqF[i]; return s / (i1 - i0) }
    const res = { freq, freqF, wave, waveL, waveR, bins, sampleRate: ctx.sampleRate, bass: 0, mid: 0, high: 0, level: 0, rawBass: 0, rawMid: 0, rawHigh: 0, onset: false, onsetStrength: 0, binOf }
    return {
      input: merger, node: an, res,
      update(t) {
        an.getByteFrequencyData(freq); an.getFloatTimeDomainData(wave); anL.getFloatTimeDomainData(waveL); anR.getFloatTimeDomainData(waveR)
        let flux = 0
        for (let i = 0; i < bins; i++) { const v = freq[i] / 255; freqF[i] = v; const d = v - prev[i]; if (d > 0 && i < bins * 0.5) flux += d; prev[i] = v }
        let rms = 0; for (let i = 0; i < wave.length; i++) rms += wave[i] * wave[i]; rms = Math.sqrt(rms / wave.length)
        const raw = { bass: bandMean(30, 160), mid: bandMean(160, 2000), high: bandMean(2000, 9000), level: rms }
        for (const k in raw) { peaks[k] = Math.max(raw[k], peaks[k] * 0.9975, k === 'level' ? 0.01 : 0.08); res[k] = clamp(raw[k] / peaks[k], 0, 1) }
        res.rawBass = raw.bass; res.rawMid = raw.mid; res.rawHigh = raw.high
        fluxAvg = fluxAvg * 0.93 + flux * 0.07
        res.onset = flux > fluxAvg * 1.6 + 0.6 && t - lastOnset > 0.11 && rms > 0.004
        if (res.onset) lastOnset = t
        res.onsetStrength = clamp((flux - fluxAvg) / (fluxAvg + 1), 0, 3)
        return res
      },
    }
  }

  function el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e }

  function create(opts = {}) {
    const slug = opts.slug || location.pathname.split('/').filter(Boolean).slice(-1)[0] || 'entry'
    const store = 'vizgallery.' + slug
    let saved = {}; try { saved = JSON.parse(localStorage.getItem(store) || '{}') } catch (_) {}
    let bpm = qs.get('bpm') ? clamp(+qs.get('bpm'), 40, 200) : labBpm()
    let ctx = null, analysis = null, demo = null, demoGain = null, micStream = null, micNode = null, fileEl = null, fileNode = null, source = 'none'
    const params = {}, hits = [], taps = []
    let beatCount = -1, t0 = performance.now() / 1000, lastT = 0, fsOn = false
    const silent = { freq: new Uint8Array(1024), freqF: new Float32Array(1024), wave: new Float32Array(2048), waveL: new Float32Array(2048), waveR: new Float32Array(2048), bins: 1024, sampleRate: 48000, bass: 0, mid: 0, high: 0, level: 0, onset: false, onsetStrength: 0, binOf: () => 0 }

    // ---- HUD ----
    const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = (opts.base || '../shared/') + 'viz-kit.css'; document.head.append(css)
    const hud = el('header', 'vk-hud')
    hud.innerHTML = '<a class="vk-back" href="' + (opts.galleryHref || '../') + '" title="Back to the gallery (Backspace)">← Gallery</a>' +
      '<button class="vk-btn vk-prev" title="Previous visualizer (←)">‹</button><span class="vk-title"></span><button class="vk-btn vk-next" title="Next visualizer (→)">›</button><span class="vk-sp"></span>' +
      '<button class="vk-src" data-src="demo" title="Built-in demo beat at the lab BPM">◉ Demo</button>' +
      '<button class="vk-src" data-src="mic" title="Microphone (needs the https address or the app)">🎤 Mic</button>' +
      '<button class="vk-src" data-src="file" title="Play an audio file">♫ File</button>' +
      '<button class="vk-bpm" title="BPM (↑ ↓, Enter = tap tempo)"></button>' +
      '<button class="vk-btn vk-pads-t" title="On-screen pads">🥁</button>' +
      '<button class="vk-btn vk-params-t" title="Parameters" hidden>⚙</button>' +
      '<button class="vk-btn vk-info-t" title="About this visualizer">ⓘ</button>' +
      '<button class="vk-btn vk-fs" title="Full screen (` or F11)">⛶</button>'
    hud.querySelector('.vk-title').textContent = opts.title || slug
    const info = el('aside', 'vk-info'); info.hidden = true
    const inf = opts.info || {}
    info.innerHTML = '<h2></h2><p class="vk-try"></p><dl></dl><p class="vk-keys">Pads: A S D F G H J K L ; Q W E R T Y (or a MIDI controller) · ↑ ↓ BPM · Enter tap tempo · ` full screen · Backspace gallery</p><button class="vk-close">Close</button>'
    info.querySelector('h2').textContent = opts.title || slug
    info.querySelector('.vk-try').textContent = inf.try || ''
    const dl = info.querySelector('dl')
    for (const [k, v] of [['Origin', inf.origin], ['Author', inf.author], ['License', inf.license], ['Sellable', inf.sellable], ['Upstream', inf.upstream]]) if (v) { dl.append(el('dt', '', k)); const dd = el('dd'); if (/^https?:/.test(v)) { const a = el('a'); a.href = v; a.textContent = v; a.target = '_blank'; a.rel = 'noopener'; dd.append(a) } else dd.textContent = v; dl.append(dd) }
    info.querySelector('.vk-close').onclick = () => { info.hidden = true }
    const paramsEl = el('aside', 'vk-params'); paramsEl.hidden = true
    const padsEl = el('div', 'vk-pads'); padsEl.hidden = !saved.pads
    for (let i = 0; i < 16; i++) { const b = el('button', 'vk-pad', '<b>' + (i + 1) + '</b><small>' + PAD_LABELS[i] + '</small>'); b.addEventListener('pointerdown', e => { e.preventDefault(); hit(i, 0.9, 'touch'); b.classList.add('on'); setTimeout(() => b.classList.remove('on'), 120) }); padsEl.append(b) }
    const start = el('div', 'vk-start')
    start.innerHTML = '<div><h1></h1><p class="vk-start-try"></p><div class="vk-start-btns"><button data-src="demo">◉ Demo beat</button><button data-src="mic">🎤 Microphone</button><button data-src="file">♫ Audio file</button></div><p class="vk-start-hint">The demo is a built-in synth beat at the lab BPM. The mic needs the https address or the app.</p></div>'
    start.querySelector('h1').textContent = opts.title || slug
    start.querySelector('.vk-start-try').textContent = inf.try || ''
    const toast = el('div', 'vk-toast'); toast.hidden = true
    document.body.append(hud, info, paramsEl, padsEl, start, toast)
    let toastTimer = 0
    function notice(msg) { toast.textContent = msg; toast.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => { toast.hidden = true }, 2600) }
    const bpmBtn = hud.querySelector('.vk-bpm')
    function showBpm() { bpmBtn.textContent = Math.round(bpm) + ' BPM' }
    showBpm()

    function ensureCtx() {
      if (ctx) return ctx
      const AC = root.AudioContext || root.webkitAudioContext; ctx = new AC({ latencyHint: 'interactive' })
      analysis = Analysis(ctx, opts.fft || 2048)
      demoGain = ctx.createGain(); demoGain.gain.value = 0.7; demoGain.connect(analysis.input)
      const monitor = ctx.createGain(); monitor.gain.value = qs.has('shot') ? 0 : 0.8; demoGain.connect(monitor); monitor.connect(ctx.destination)
      demo = DemoSynth(ctx, demoGain, () => bpm)
      return ctx
    }
    function stopSources() {
      if (demo) demo.stop()
      if (micNode) { micNode.disconnect(); micNode = null }
      if (micStream) { micStream.getTracks().forEach(t => t.stop()); micStream = null }
      if (fileEl) fileEl.pause()
    }
    async function useSource(src) {
      ensureCtx(); if (ctx.state !== 'running') { try { await ctx.resume() } catch (_) {} }
      if (src === 'file') {
        const pick = el('input'); pick.type = 'file'; pick.accept = 'audio/*,video/*'
        pick.onchange = () => {
          const f = pick.files && pick.files[0]; if (!f) return
          stopSources()
          if (!fileEl) { fileEl = new Audio(); fileEl.loop = true; fileEl.crossOrigin = 'anonymous'; fileNode = ctx.createMediaElementSource(fileEl); fileNode.connect(analysis.input); fileNode.connect(ctx.destination) }
          fileEl.src = URL.createObjectURL(f); fileEl.play(); setSource('file'); notice('♫ ' + f.name)
        }
        pick.click(); return
      }
      stopSources()
      if (src === 'mic') {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { notice('This page cannot use the microphone (needs https or the app).'); return }
        try {
          micStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } })
          micNode = ctx.createMediaStreamSource(micStream); micNode.connect(analysis.input); setSource('mic'); notice('🎤 Listening')
        } catch (e) { notice('Microphone refused: ' + (e && e.message || e)) }
        return
      }
      if (src === 'demo') { demo.start(); setSource('demo') }
    }
    function setSource(s) {
      source = s; start.hidden = true
      for (const b of hud.querySelectorAll('.vk-src')) b.classList.toggle('on', b.dataset.src === s)
      try { saved.source = s; localStorage.setItem(store, JSON.stringify(saved)) } catch (_) {}
    }
    for (const b of document.querySelectorAll('[data-src]')) b.addEventListener('click', () => useSource(b.dataset.src))

    // ---- pads / keys / MIDI ----
    function hit(i, vel = 0.9, src = 'key') { hits.push({ i, vel, src }); if (opts.onHit) try { opts.onHit(i, vel, src) } catch (e) { console.error(e) } }
    function tap() {
      const now = performance.now(); if (taps.length && now - taps[taps.length - 1] > 2000) taps.length = 0
      taps.push(now); if (taps.length > 5) taps.shift()
      if (taps.length >= 3) { const d = (taps[taps.length - 1] - taps[0]) / (taps.length - 1); setBpm(60000 / d) }
    }
    function setBpm(v) { bpm = clamp(Math.round(v), 40, 200); showBpm() }
    bpmBtn.onclick = tap
    function toggleFs() {
      fsOn = !fsOn; document.body.classList.toggle('vk-full', fsOn)
      try { if (fsOn && document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => {}); else if (!fsOn && document.fullscreenElement) document.exitFullscreen() } catch (_) {}
    }
    hud.querySelector('.vk-fs').onclick = toggleFs
    // ← → walk the gallery in index order, keeping the audio source (2026-11-05)
    function go(step) {
      // skip entries archived in the gallery (gallery/prefs.js key; 2026-12-11), but keep this one so the walk has a place to start
      let arch = new Set(); try { arch = new Set(JSON.parse(localStorage.getItem('gallery.archived') || '[]')) } catch (_) {}
      const nav = all => { const list = all.filter(e => e.slug === slug || !arch.has(e.slug)); const i = list.findIndex(e => e.slug === slug), n = list[(i + step + list.length) % list.length]; if (n) location.href = '../' + n.slug + '/?src=' + (source === 'none' ? (saved.source || 'demo') : source) }
      if (root.GALLERY_ENTRIES) return nav(root.GALLERY_ENTRIES)
      const sc = document.createElement('script'); sc.src = '../entries.js'; sc.onload = () => nav(root.GALLERY_ENTRIES || []); document.head.append(sc)
    }
    hud.querySelector('.vk-prev').onclick = () => go(-1)
    hud.querySelector('.vk-next').onclick = () => go(1)
    hud.querySelector('.vk-info-t').onclick = () => { info.hidden = !info.hidden }
    hud.querySelector('.vk-params-t').onclick = () => { paramsEl.hidden = !paramsEl.hidden }
    hud.querySelector('.vk-pads-t').onclick = () => { padsEl.hidden = !padsEl.hidden; saved.pads = !padsEl.hidden; try { localStorage.setItem(store, JSON.stringify(saved)) } catch (_) {} }
    document.addEventListener('dblclick', e => { if (fsOn && !e.target.closest('button,input,a')) toggleFs() })
    addEventListener('keydown', e => {
      if (e.target.closest && e.target.closest('input,textarea,select')) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (embed && (e.code === 'ArrowRight' || e.code === 'ArrowLeft' || e.code === 'Space') && e.isTrusted) { try { parent.postMessage({ vkKey: e.code }, location.origin) } catch (_) {} return }
      const p = PAD_KEYS.indexOf(e.code)
      if (p >= 0 && !start.hidden && !e.repeat) { useSource(saved.source === 'mic' ? 'mic' : 'demo'); e.preventDefault(); return }
      if (p >= 0) { if (!e.repeat) hit(p, e.shiftKey ? 0.5 : 0.9, 'key'); e.preventDefault(); return }
      if (e.code === 'ArrowUp') { setBpm(bpm + (e.shiftKey ? 10 : 1)); e.preventDefault() }
      else if (e.code === 'ArrowDown') { setBpm(bpm - (e.shiftKey ? 10 : 1)); e.preventDefault() }
      else if (e.code === 'Enter') tap()
      else if (e.code === 'Backquote' || e.code === 'F11') { toggleFs(); e.preventDefault() }
      else if (e.code === 'Escape') { if (fsOn) toggleFs(); info.hidden = true; paramsEl.hidden = true }
      else if (e.code === 'Backspace') location.href = opts.galleryHref || '../'
      else if (e.code === 'ArrowRight' && !embed) go(1)
      else if (e.code === 'ArrowLeft' && !embed) go(-1)
      else if (!start.hidden && (e.code === 'Space' || e.code === 'KeyM')) useSource(e.code === 'KeyM' ? 'mic' : (saved.source || 'demo'))
      else if (opts.onKey) opts.onKey(e)
    })
    if (navigator.requestMIDIAccess && !qs.has('shot')) {
      navigator.requestMIDIAccess().then(m => {
        const bind = () => m.inputs.forEach(inp => { inp.onmidimessage = ev => {
          const [st, d1, d2] = ev.data, type = st & 0xf0
          if (type === 0x90 && d2 > 0) { const n = d1 >= 36 ? d1 - 36 : d1; hit(((n % 16) + 16) % 16, d2 / 127, 'midi') }
          else if (type === 0xb0 && opts.onCC) opts.onCC(d1, d2 / 127)
        } })
        bind(); m.onstatechange = bind
      }).catch(() => {})
    }

    // ---- params ----
    function param(def) {
      const p = { ...def, value: saved.params && saved.params[def.id] != null ? saved.params[def.id] : def.value }
      params[def.id] = p
      hud.querySelector('.vk-params-t').hidden = false
      const row = el('label', 'vk-param'), name = el('span', '', ''), out = el('output'), inp = el('input')
      name.textContent = def.label || def.id
      if (def.options) {
        const sel = el('select'); def.options.forEach((o, k) => { const op = el('option'); op.value = k; op.textContent = o; sel.append(op) }); sel.value = p.value
        sel.onchange = () => { p.value = +sel.value; persist(); if (def.onChange) def.onChange(p.value) }; row.append(name, sel)
      } else {
        inp.type = 'range'; inp.min = def.min; inp.max = def.max; inp.step = def.step || (def.max - def.min) / 100; inp.value = p.value; out.textContent = (+p.value).toFixed(2)
        inp.oninput = () => { p.value = +inp.value; out.textContent = p.value.toFixed(2); persist(); if (def.onChange) def.onChange(p.value) }
        row.append(name, inp, out)
      }
      paramsEl.append(row)
      return p
    }
    function persist() { saved.params = {}; for (const k in params) saved.params[k] = params[k].value; try { localStorage.setItem(store, JSON.stringify(saved)) } catch (_) {} }

    // ---- frame ----
    function frame() {
      const now = performance.now() / 1000 - t0, dt = Math.min(0.1, now - lastT || 0.016); lastT = now
      const a = analysis ? analysis.update(now) : silent
      const audioT = ctx ? ctx.currentTime : now, beatPos = audioT * bpm / 60
      const n = Math.floor(beatPos), beat = n !== beatCount && beatCount !== -1
      beatCount = n
      if (beat && opts.onBeat) try { opts.onBeat(n) } catch (e) { console.error(e) }
      a.t = now; a.dt = dt; a.bpm = bpm; a.beat = beat; a.beatCount = n; a.phase = beatPos - n; a.bar = Math.floor(n / 4); a.barPhase = (beatPos / 4) % 1
      a.hits = hits.splice(0); a.source = source
      return a
    }
    let loopFn = null
    function loop(fn) { loopFn = fn; const step = () => { try { loopFn(frame()) } catch (e) { console.error(e); notice('Error: ' + e.message) } requestAnimationFrame(step) }; requestAnimationFrame(step) }

    // headless thumbnails / ?demo=1: start the demo straight away (autoplay flag in the shooter)
    const embed = qs.has('embed'), want = qs.has('shot') || qs.has('demo') ? 'demo' : qs.get('src')
    if (embed) document.body.classList.add('vk-embed')
    if (want === 'demo' || want === 'mic') {
      start.hidden = true; useSource(want).then(() => {
        if (ctx && ctx.state !== 'running' && !qs.has('shot')) { start.hidden = false; start.querySelector('.vk-start-hint').textContent = 'Tap anywhere (or press Space) to start ' + (want === 'mic' ? 'the microphone' : 'the demo beat') + '.'; saved.source = want }
      })
    }
    start.addEventListener('click', e => { if (!e.target.closest('button')) useSource(saved.source === 'mic' ? 'mic' : 'demo') })
    if (qs.has('shot')) document.body.classList.add('vk-shot')
    if (embed) addEventListener('message', ev => { if (ev.origin === location.origin && ev.data && ev.data.vkHit != null) hit(ev.data.vkHit, ev.data.vel || 0.9, 'host') })

    return { loop, frame, param, params, hit, notice, setBpm, get bpm() { return bpm }, get ctx() { return ensureCtx() }, get analyser() { ensureCtx(); return analysis.node }, get source() { return source }, useSource, clamp }
  }

  // Small helpers entries share.
  const util = {
    hsl(h, s, l) { return 'hsl(' + ((h % 360 + 360) % 360).toFixed(1) + ',' + s + '%,' + l + '%)' },
    fit(canvas, dprMax = 2) {
      const dpr = Math.min(dprMax, root.devicePixelRatio || 1), w = Math.round(canvas.clientWidth * dpr), h = Math.round(canvas.clientHeight * dpr)
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; return true } return false
    },
    // Full-screen fragment-shader runner (WebGL1/2): uniforms iTime, iResolution, iBass, iMid, iHigh, iLevel, iBeat, iPhase, iHit, iSpectrum (sampler, 512×2: row 0 spectrum, row 1 waveform)
    shader(canvas, frag, opt = {}) {
      const gl = canvas.getContext('webgl2', { antialias: false, preserveDrawingBuffer: !!opt.preserve }) || canvas.getContext('webgl', { preserveDrawingBuffer: !!opt.preserve })
      if (!gl) throw new Error('WebGL unavailable')
      const v2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext
      const head = v2 ? '#version 300 es\nprecision highp float;\nout vec4 fragColor_;\n#define gl_FragColor fragColor_\n#define texture2D texture\n' : 'precision highp float;\n'
      const vs = v2 ? '#version 300 es\nin vec2 p;void main(){gl_Position=vec4(p,0.,1.);}' : 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'
      const uni = 'uniform float iTime,iBass,iMid,iHigh,iLevel,iBeat,iPhase,iHit,iBpm;uniform vec2 iResolution;uniform vec4 iPads;uniform sampler2D iSpectrum;\n' + (opt.uniforms || '') + '\n'
      const body = /void\s+mainImage/.test(frag) ? frag + '\nvoid main(){vec4 c=vec4(0.);mainImage(c,gl_FragCoord.xy);gl_FragColor=c;}' : frag
      const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s }
      const prog = gl.createProgram(); gl.attachShader(prog, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, head + uni + body)); gl.bindAttribLocation(prog, 0, 'p'); gl.linkProgram(prog)
      if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog))
      const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)
      const tex = gl.createTexture(), texData = new Uint8Array(512 * 2 * 4)
      gl.bindTexture(gl.TEXTURE_2D, tex); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 512, 2, 0, gl.RGBA, gl.UNSIGNED_BYTE, texData)
      const loc = {}; const L = n => loc[n] !== undefined ? loc[n] : (loc[n] = gl.getUniformLocation(prog, n))
      let hitEnv = 0
      return {
        gl, prog,
        draw(a, extra = {}) {
          util.fit(canvas, opt.dpr || 1.5); gl.viewport(0, 0, canvas.width, canvas.height); gl.useProgram(prog)
          const fb = a.freq, wv = a.wave, nb = fb.length
          for (let i = 0; i < 512; i++) {
            const f = fb[Math.floor(Math.pow(i / 512, 1.6) * nb * 0.7)] || 0, w = clamp(Math.round((wv[Math.floor(i / 512 * wv.length)] || 0) * 127 + 128), 0, 255)
            texData[i * 4] = texData[i * 4 + 1] = texData[i * 4 + 2] = f; texData[i * 4 + 3] = 255
            const j = (512 + i) * 4; texData[j] = texData[j + 1] = texData[j + 2] = w; texData[j + 3] = 255
          }
          gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 2, gl.RGBA, gl.UNSIGNED_BYTE, texData)
          if (a.hits && a.hits.length) hitEnv = 1; else hitEnv *= Math.exp(-a.dt * 6)
          gl.uniform1i(L('iSpectrum'), 0); gl.uniform1f(L('iTime'), a.t); gl.uniform2f(L('iResolution'), canvas.width, canvas.height)
          gl.uniform1f(L('iBass'), a.bass); gl.uniform1f(L('iMid'), a.mid); gl.uniform1f(L('iHigh'), a.high); gl.uniform1f(L('iLevel'), a.level)
          gl.uniform1f(L('iBeat'), a.beat ? 1 : 0); gl.uniform1f(L('iPhase'), a.phase); gl.uniform1f(L('iHit'), hitEnv); gl.uniform1f(L('iBpm'), a.bpm)
          for (const k in extra) { const v = extra[k], l = L(k); if (l == null) continue; if (typeof v === 'number') gl.uniform1f(l, v); else if (v.length === 2) gl.uniform2fv(l, v); else if (v.length === 3) gl.uniform3fv(l, v); else if (v.length === 4) gl.uniform4fv(l, v); else gl.uniform1fv(l, v) }
          gl.drawArrays(gl.TRIANGLES, 0, 3)
        },
      }
    },
  }

  root.VizKit = { create, util, labBpm, PAD_LABELS }
})(window)
