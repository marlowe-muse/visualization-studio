(function (root) {
  'use strict'
  // 2026-11-04 💬 Conversation visualizer (2026-11-04). The mic records the
  // room; every ~6 s a chunk goes to the bridge (/conv/transcribe: OpenAI's diarizing transcription,
  // or Groq + this page's voice-pitch split), and every few seconds the recent transcript goes to
  // /conv/analyze (Claude Haiku) for a small state vector per speaker and for the pair. The orbs
  // (core/conv-state.js → render/cloud.js) show it; every reading is kept on a timeline that can
  // be replayed with the scrubber. Sessions stay in this browser (IndexedDB) until "Save to server".
  // Keys never reach the page: everything provider-side goes through the bridge.
  const C = root.VizCore
  const SETTINGS_KEY = 'vizlab.conversation.v1'
  const COL = C.CONV_IDENTITY.map(c => `rgb(${c.map(v => Math.round(v * 255)).join(',')})`)
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
  const fmt = t => { t = Math.max(0, Math.floor(t || 0)); return Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0') }
  const n2 = v => (v == null || !Number.isFinite(v) ? '–' : (Math.round(v * 100) / 100).toFixed(2))
  const avg = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null)

  const remoteEnabled = new URLSearchParams(location.search).get('conversation') === '1'
    && location.protocol === 'https:'

  // ── IndexedDB: sessions stay in this browser until Save ──────────────────────────────────
  const DB = {
    db: null,
    open() {
      if (this.db) return Promise.resolve(this.db)
      return new Promise((res, rej) => {
        if (!root.indexedDB) { rej(new Error('no IndexedDB')); return }
        const r = indexedDB.open('vizlab-conversations', 1)
        r.onupgradeneeded = () => r.result.createObjectStore('sessions', { keyPath: 'id' })
        r.onsuccess = () => { this.db = r.result; res(this.db) }; r.onerror = () => rej(r.error)
      })
    },
    async tx(mode, fn) { const db = await this.open(); return new Promise((res, rej) => { const t = db.transaction('sessions', mode), st = t.objectStore('sessions'), out = fn(st); t.oncomplete = () => res(out && out.result !== undefined ? out.result : out); t.onerror = () => rej(t.error) }) },
    put(s) { return this.tx('readwrite', st => st.put(s)) },
    get(id) { return this.tx('readonly', st => st.get(id)) },
    del(id) { return this.tx('readwrite', st => st.delete(id)) },
    async all() { const r = await this.tx('readonly', st => st.getAll()); return (r || []).sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))) },
  }

  function loadSettings() {
    let s = {}
    try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') || {} } catch (_) {}
    return {
      names: Array.isArray(s.names) && s.names.length === 2 ? s.names.map(x => String(x).slice(0, 24)) : ['Speaker A', 'Speaker B'],
      provider: s.provider === 'groq' ? 'groq' : 'diarize',
      chunkSec: Math.min(12, Math.max(4, Number(s.chunkSec) || 6)),
      analyzeSec: Math.min(30, Math.max(3, Number(s.analyzeSec) || 5)),
      language: typeof s.language === 'string' && /^[a-z]{2}$/.test(s.language) ? s.language : 'en',
      mapping: C.convCleanMapping(s.mapping),
      tab: ['live', 'debug', 'mapping', 'sessions'].includes(s.tab) ? s.tab : 'live',
    }
  }

  function create(app) {
    const settings = loadSettings()
    const saveSettings = () => { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)) } catch (_) {} }
    const vis = new C.ConvOrbVisual()
    const btn = document.getElementById('conv-toggle')
    const el = id => document.getElementById(id)
    // Live capture state.
    let stream = null, ctx = null, analyser = null, proc = null, mute = null, freq = null, resampler = null, chunker = null, local = null
    let live = false, starting = false, audioT = 0, startWall = 0, lastFrameT = -1, seq = 0, applied = 0
    const pending = new Map(), inflight = { transcribe: 0, analyze: false }
    let frameLog = [], speakerPitch = [null, null], refs = [null, null], flip = { agree: 0, disagree: 0 }
    let lastAnalyzeAt = -1e9, dirty = false, uiClock = 0, statsClock = 0, statsCache = null, autosaveClock = 0
    const perf = { transcribeMs: [], analyzeMs: [], speechToShape: [], chunkSec: [], errors: [] }
    // The session on screen (live or replayed) and the playhead.
    let session = null, showing = false, replay = { on: false, t: 0, playing: false, speed: 1 }

    // ── DOM ──────────────────────────────────────────────────────────────────────────────
    const panel = el('conv'), rec = el('conv-rec'), topic = el('conv-topic'), names = el('conv-names'), tl = el('conv-timeline'), consent = el('conv-consent')
    function setButton() { if (rec) rec.hidden = !live; document.body.classList.toggle('conv-rec', live); if (!btn) return; btn.classList.toggle('on', showing); btn.classList.toggle('rec', live); btn.setAttribute('aria-pressed', String(showing)) }

    function buildPanel() {
      panel.innerHTML = `<div class="conv-head"><b>💬 Conversation</b><span class="conv-sub" id="conv-state-line">not listening</span><button id="conv-x" aria-label="Close the conversation view" title="Close (Alt+C)">×</button></div>
        <div class="conv-tabs" role="tablist">${['live', 'debug', 'mapping', 'sessions'].map(t => `<button data-tab="${t}" role="tab">${{ live: 'Live', debug: 'Debug', mapping: 'Mapping', sessions: 'Sessions' }[t]}</button>`).join('')}</div>
        <div class="conv-body" id="conv-body"></div>`
      panel.querySelector('#conv-x').onclick = () => convo.close()
      for (const b of panel.querySelectorAll('[data-tab]')) b.onclick = () => { settings.tab = b.dataset.tab; saveSettings(); renderTab() }
      tl.innerHTML = `<canvas id="conv-course" height="28" aria-label="The course of the conversation: colour = mood, height = tension"></canvas>
        <div class="conv-tl-row"><button id="conv-play" aria-label="Play / pause the replay">▶</button><input id="conv-scrub" type="range" min="0" max="1" step="0.1" value="0" aria-label="Replay position"><span id="conv-tl-time">0:00 / 0:00</span>
        <select id="conv-speed" aria-label="Replay speed"><option value="1">1×</option><option value="4">4×</option><option value="16">16×</option><option value="60">60×</option></select><button id="conv-golive" hidden>● Live</button></div>`
      el('conv-play').onclick = () => { if (!session) return; if (!replay.on) { replay.on = true; replay.t = live ? Math.max(0, audioT - 30) : 0 } replay.playing = !replay.playing; if (replay.t >= C.convSessionSeconds(session) - .1) replay.t = 0; vis.reset(); paintTimeline() }
      el('conv-scrub').oninput = e => { if (!session) return; replay.on = true; replay.t = Number(e.target.value); statsCache = null; paintTimeline() }
      el('conv-speed').onchange = e => { replay.speed = Number(e.target.value) || 1 }
      el('conv-golive').onclick = () => { replay.on = false; replay.playing = false; statsCache = null; paintTimeline() }
      rec.innerHTML = `<span class="dot"></span><b>Listening to both of you</b><span id="conv-rec-time">0:00</span><button id="conv-stop">■ Stop</button>`
      el('conv-stop').onclick = () => convo.stop()
    }
    function tabButtons() { for (const b of panel.querySelectorAll('[data-tab]')) b.setAttribute('aria-selected', String(b.dataset.tab === settings.tab)) }

    function renderTab() {
      tabButtons()
      const body = el('conv-body'); if (!body) return
      const tab = settings.tab
      if (tab === 'live') {
        body.innerHTML = `<div class="conv-start">${live ? '<button id="conv-stop2" class="danger">■ Stop listening</button>' : '<button id="conv-start" class="go">● Start listening…</button>'}
          <button id="conv-demo" title="Play a made-up conversation through the orbs (no mic, nothing sent)">Demo</button></div>
          <div class="conv-who"><span style="color:${COL[0]}">● ${esc(settings.names[0])}</span><span style="color:${COL[1]}">● ${esc(settings.names[1])}</span></div>
          <div class="conv-bar"><i id="conv-bar-a" style="background:${COL[0]}"></i><i id="conv-bar-b" style="background:${COL[1]}"></i></div>
          <div class="conv-readout" id="conv-readout"></div>
          <div class="conv-lines" id="conv-lines"></div>
          <p class="conv-hint">Two orbs, one per person. <b>Apart and drifting past each other</b> = talking past each other; <b>drawn together, threads between them</b> = engaged and picking each other up. <b>Warm and soft</b> = going well, <b>blue</b> = sad, <b>red and spiky</b> = tense. Size = who talks more. The shape lags speech by ~10 s (transcription + analysis). Everything is a slider under Mapping.</p>`
        const s = el('conv-start'); if (s) s.onclick = () => askConsent()
        const s2 = el('conv-stop2'); if (s2) s2.onclick = () => convo.stop()
        el('conv-demo').onclick = () => demo()
      } else if (tab === 'debug') {
        body.innerHTML = `<div class="conv-debug" id="conv-debug"></div>`
      } else if (tab === 'mapping') {
        body.innerHTML = `<p class="conv-hint">Each line maps one reading to one part of the shape. 1 = the default, 0 = off, 2 = double. Changes apply live and to replays.</p>
          ${C.CONV_MAPPING_DEFS.map(d => `<label class="conv-slider" title="${esc(d.hint)}"><span>${esc(d.name)}</span><input type="range" data-map="${d.key}" min="${d.min}" max="${d.max}" step="${d.step}" value="${settings.mapping[d.key]}"><output>${settings.mapping[d.key]}</output><small>${esc(d.hint)}</small></label>`).join('')}
          <button id="conv-map-reset">Reset to the default</button>
          <h4>Pipeline</h4>
          <label class="conv-field">Person A <input id="conv-name-a" value="${esc(settings.names[0])}" maxlength="24"></label>
          <label class="conv-field">Person B <input id="conv-name-b" value="${esc(settings.names[1])}" maxlength="24"></label>
          <label class="conv-field">Transcription <select id="conv-provider"><option value="diarize">OpenAI, speakers by voice (gpt-4o-transcribe-diarize)</option><option value="groq">Groq Whisper (cheapest) + this page's pitch split</option></select></label>
          <label class="conv-field">Chunk length (s) <input id="conv-chunk" type="number" min="4" max="12" step="1" value="${settings.chunkSec}"></label>
          <label class="conv-field">Analysis at most every (s) <input id="conv-every" type="number" min="3" max="30" step="1" value="${settings.analyzeSec}"></label>
          <label class="conv-field">Language <input id="conv-lang" value="${esc(settings.language)}" maxlength="2" size="2"></label>`
        for (const r of body.querySelectorAll('[data-map]')) r.oninput = e => { settings.mapping[r.dataset.map] = Number(e.target.value); r.nextElementSibling.textContent = e.target.value; saveSettings(); paintTimeline() }
        el('conv-map-reset').onclick = () => { settings.mapping = C.convDefaultMapping(); saveSettings(); renderTab(); paintTimeline() }
        el('conv-provider').value = settings.provider
        el('conv-provider').onchange = e => { settings.provider = e.target.value; saveSettings() }
        el('conv-name-a').onchange = e => { settings.names[0] = e.target.value.trim() || 'A'; saveSettings() }
        el('conv-name-b').onchange = e => { settings.names[1] = e.target.value.trim() || 'B'; saveSettings() }
        el('conv-chunk').onchange = e => { settings.chunkSec = Math.min(12, Math.max(4, Number(e.target.value) || 6)); saveSettings() }
        el('conv-every').onchange = e => { settings.analyzeSec = Math.min(30, Math.max(3, Number(e.target.value) || 5)); saveSettings() }
        el('conv-lang').onchange = e => { settings.language = /^[a-z]{2}$/.test(e.target.value) ? e.target.value : ''; saveSettings() }
      } else {
        body.innerHTML = `<div class="conv-sess-now">${session ? `<b>${esc(session.id)}</b> · ${fmt(C.convSessionSeconds(session))}${live ? ' · recording' : ''}<br><button id="conv-save-nas" ${remoteEnabled ? '' : 'hidden'}>Save to server</button><button id="conv-dl">⬇ JSON</button>` : 'No session open.'}</div>
          <h4>In this browser</h4><div id="conv-local">…</div><div ${remoteEnabled ? '' : 'hidden'}><h4>Saved on the server</h4><div id="conv-nas">…</div></div>
          <p class="conv-hint">Sessions stay in this browser until you press Save to server.</p>`
        const sv = el('conv-save-nas'); if (sv) sv.onclick = () => saveNas(session)
        const dl = el('conv-dl'); if (dl) dl.onclick = () => download(session)
        listSessions()
      }
      refresh(true)
    }
    async function listSessions() {
      const box = el('conv-local'), nas = el('conv-nas')
      try {
        const all = await DB.all()
        if (box) box.innerHTML = all.length ? all.map(s => `<div class="conv-sess"><span>${esc(s.startedAt?.slice(0, 16).replace('T', ' '))} · ${fmt(C.convSessionSeconds(s))} · ${esc((s.names || []).join(' & '))}${s.savedToNas ? ' · ✓ NAS' : ''}</span><button data-open="${esc(s.id)}">Replay</button><button data-nas="${esc(s.id)}" ${remoteEnabled ? '' : 'hidden'}>Save to server</button><button data-del="${esc(s.id)}" aria-label="Delete">🗑</button></div>`).join('') : '<p class="conv-hint">None yet.</p>'
        if (box) {
          for (const b of box.querySelectorAll('[data-open]')) b.onclick = async () => openSession(await DB.get(b.dataset.open))
          for (const b of box.querySelectorAll('[data-nas]')) b.onclick = async () => saveNas(await DB.get(b.dataset.nas))
          for (const b of box.querySelectorAll('[data-del]')) b.onclick = async () => { if (!confirm('Delete this session from this browser?')) return; await DB.del(b.dataset.del); listSessions() }
        }
      } catch (e) { if (box) box.textContent = 'This browser cannot store sessions (' + e.message + ').' }
      if (!remoteEnabled) { if (nas) nas.textContent = ''; return }
      try {
        const r = await fetch('/conv/sessions'), j = await r.json()
        if (nas) nas.innerHTML = (j.sessions || []).length ? j.sessions.map(s => `<div class="conv-sess"><span>${esc(s.startedAt?.slice(0, 16).replace('T', ' '))} · ${fmt(s.seconds)} · ${esc((s.names || []).join(' & '))}</span><button data-nopen="${esc(s.id)}">Replay</button></div>`).join('') : '<p class="conv-hint">None yet.</p>'
        if (nas) for (const b of nas.querySelectorAll('[data-nopen]')) b.onclick = async () => { const r2 = await fetch('/conv/sessions/' + encodeURIComponent(b.dataset.nopen)); openSession(await r2.json()) }
      } catch (e) { if (nas) nas.textContent = 'The server did not answer (' + e.message + ').' }
    }
    function openSession(s) {
      if (!s) return
      if (live) { app.notice('💬 Stop listening before replaying another session.'); return }
      session = s; replay = { on: true, t: 0, playing: true, speed: replay.speed || 1 }; statsCache = null; vis.reset(); show(true); renderTab(); paintTimeline()
    }
    async function saveNas(s) {
      if (!remoteEnabled || !s) return
      try {
        const r = await fetch('/conv/sessions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ session: { ...s, seconds: C.convSessionSeconds(s) } }) })
        const j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error || r.status)
        s.savedToNas = new Date().toISOString(); try { await DB.put(s) } catch (_) {}
        app.notice('💬 Saved on the server: ' + j.path); if (settings.tab === 'sessions') listSessions()
      } catch (e) { app.notice('💬 Save failed: ' + e.message) }
    }
    function download(s) {
      if (!s) return
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(s, null, 1)], { type: 'application/json' })); a.download = s.id + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000)
    }

    // ── Consent, start, stop ─────────────────────────────────────────────────────────────
    function askConsent() {
      if (live || starting) return
      if (!remoteEnabled) { app.notice('Live conversation requires a configured HTTPS server. Try Demo.'); return }
      if (root.isSecureContext === false) { app.notice('The microphone needs a secure HTTPS page.'); return }
      consent.innerHTML = `<div class="conv-card" role="dialog" aria-modal="true" aria-label="Start listening">
        <h3>💬 Listen to a conversation</h3>
        <p><b>This records both of you.</b> Ask the other person before you start.</p>
        <p class="conv-hint">While it listens, ~6-second pieces of audio go from this page to the server and on to <b>${settings.provider === 'groq' ? 'Groq' : 'OpenAI'}</b> for the transcript, and the transcript goes to <b>Claude Haiku</b> for the mood. The session stays in this browser; nothing is kept on the server unless you press <b>Save to server</b>. A red bar shows the whole time, with Stop.</p>
        <label class="conv-field">Person A <input id="cc-a" value="${esc(settings.names[0])}" maxlength="24"></label>
        <label class="conv-field">Person B <input id="cc-b" value="${esc(settings.names[1])}" maxlength="24"></label>
        <label class="conv-check"><input type="checkbox" id="cc-ok"> We both agree to be recorded</label>
        <div class="conv-start"><button id="cc-go" class="go" disabled>● Start listening</button><button id="cc-cancel">Cancel</button></div></div>`
      consent.hidden = false
      el('cc-ok').onchange = e => { el('cc-go').disabled = !e.target.checked }
      el('cc-cancel').onclick = () => { consent.hidden = true }
      el('cc-go').onclick = () => { settings.names = [el('cc-a').value.trim() || 'A', el('cc-b').value.trim() || 'B']; saveSettings(); consent.hidden = true; start() }
    }
    function refNames() { const a = clean(settings.names[0]) || 'A'; let b = clean(settings.names[1]) || 'B'; if (b.toLowerCase() === a.toLowerCase()) b += ' 2'; return [a, b] }
    function clean(s) { return String(s || '').replace(/[^\p{L}\p{N} ._-]/gu, '').trim().slice(0, 40) }
    async function start() {
      if (live || starting) return
      if (!remoteEnabled) { app.notice('Live conversation requires a configured HTTPS server. Try Demo.'); return }
      if (!navigator.mediaDevices?.getUserMedia) { app.notice('💬 This browser has no microphone access.'); return }
      starting = true
      if (app.listen?.on) await app.listen.stop() // one mic user at a time
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 }, video: false })
        const Audio = root.AudioContext || root.webkitAudioContext
        ctx = new Audio(); if (ctx.state === 'suspended') await ctx.resume().catch(() => {})
        const src = ctx.createMediaStreamSource(stream)
        analyser = ctx.createAnalyser(); analyser.fftSize = 2048; analyser.smoothingTimeConstant = .2; analyser.minDecibels = -100; analyser.maxDecibels = -10
        proc = ctx.createScriptProcessor(4096, 1, 1); mute = ctx.createGain(); mute.gain.value = 0
        src.connect(analyser); src.connect(proc); proc.connect(mute); mute.connect(ctx.destination) // silent: no feedback
        freq = new Float32Array(analyser.frequencyBinCount)
        resampler = new C.ConvResampler(ctx.sampleRate); chunker = new C.ConvChunker(); local = new C.Conversation()
        audioT = 0; startWall = performance.now(); lastFrameT = -1; seq = 0; applied = 0; pending.clear(); inflight.transcribe = 0; inflight.analyze = false
        frameLog = []; speakerPitch = [null, null]; refs = [null, null]; flip = { agree: 0, disagree: 0 }; lastAnalyzeAt = -1e9; dirty = false
        for (const k of Object.keys(perf)) perf[k] = []
        session = { id: C.convNewSessionId(), version: 1, startedAt: new Date().toISOString(), names: settings.names.slice(), provider: settings.provider, seconds: 0, segments: [], analyses: [], frames: [], cost: { transcribe: 0, analyze: 0 }, chunks: 0, mapping: { ...settings.mapping } }
        replay = { on: false, t: 0, playing: false, speed: replay.speed || 1 }; vis.reset(); statsCache = null
        proc.onaudioprocess = onAudio
        live = true; show(true)
        app.notice('💬 Listening. The shape follows ~10 s behind what is said.')
      } catch (e) {
        const n = e && e.name
        app.notice('💬 ' + (n === 'NotAllowedError' ? 'Microphone permission was refused.' : n === 'NotFoundError' ? 'No microphone found.' : (e.message || String(e))))
        await teardown()
      }
      starting = false; setButton(); renderTab()
    }
    async function teardown() {
      try { proc && (proc.onaudioprocess = null) } catch (_) {}
      try { stream?.getTracks().forEach(t => t.stop()) } catch (_) {}
      try { await ctx?.close() } catch (_) {}
      stream = ctx = analyser = proc = mute = null
    }
    async function stopLive() {
      if (!live) return
      live = false
      // The audio still in the chunker goes out as a last chunk.
      if (chunker && chunker.seconds() > 1) sendChunk(chunker.take())
      await teardown()
      session.seconds = audioT
      await persist()
      setButton(); renderTab(); paintTimeline()
      app.notice('💬 Stopped. The session is in this browser (Sessions → Save to server to keep it there). Scrub the timeline to replay.')
    }
    async function persist() { if (!session) return; try { await DB.put(JSON.parse(JSON.stringify(session))) } catch (_) {} }

    // ── The audio path (runs on the audio thread's callback, also with the screen off) ──
    function onAudio(e) {
      if (!live) return
      const x = e.inputBuffer.getChannelData(0), sr = ctx.sampleRate, dt = x.length / sr
      analyser.getFloatFrequencyData(freq)
      const f = C.convFrameFeatures(x, freq, sr), r = local.update(f, dt)
      const voiced = r.speaking && f.f0 > 0 && f.clarity >= .6
      frameLog.push({ t: audioT, p: voiced ? Math.log2(f.f0 / 100) : null, sp: r.speaker, db: f.db })
      while (frameLog.length && frameLog[0].t < audioT - 240) frameLog.shift()
      chunker.push(resampler.push(x), r.speaking)
      audioT += dt
      if (audioT - lastFrameT >= .25) { lastFrameT = audioT; recordFrame() }
      if (chunker.due(settings.chunkSec, settings.chunkSec + 4)) sendChunk(chunker.take())
    }
    const flipped = k => (k === 0 || k === 1) && flip.disagree > flip.agree + 2 ? 1 - k : k
    function liveLevels() { const lv = [0, 0]; const k = flipped(local.speaker); if (k >= 0) lv[k] = local.vad.level; return lv }
    function recordFrame() {
      const st = statsNow(), lv = liveLevels(), k = flipped(local.speaker)
      session.frames.push({ t: Math.round(audioT * 100) / 100, sp: k, lv: lv.map(v => Math.round(v * 100) / 100), share: Math.round((st ? st.share : localShare()) * 1000) / 1000 })
    }
    function localShare() { const s = local.share(); return flip.disagree > flip.agree + 2 ? 1 - s : s }
    const pitchOf = (t0, t1) => { let s = 0, n = 0; for (const f of frameLog) if (f.t >= t0 && f.t <= t1 && f.p != null) { s += f.p; n++ } return n >= 3 ? s / n : null }
    const localVote = (t0, t1) => { const c = [0, 0]; for (const f of frameLog) if (f.t >= t0 && f.t <= t1 && f.sp >= 0) c[f.sp]++; if (!c[0] && !c[1]) return -1; return flipped(c[1] > c[0] ? 1 : 0) }

    async function sendChunk(chunk) {
      session.chunks++
      perf.chunkSec.push(chunk.t1 - chunk.t0); if (perf.chunkSec.length > 30) perf.chunkSec.shift()
      const my = ++seq
      if (chunk.voiced < .4) { pending.set(my, { chunk, segments: [] }); drain(); return } // silence: nothing to send
      const body = { audio: C.convBase64(C.convEncodeWav(chunk.pcm)), provider: settings.provider, language: settings.language || undefined }
      if (settings.provider === 'diarize') {
        const nm = refNames(), rs = []
        for (const k of [0, 1]) if (refs[k] && refs[k].pcm.length >= C.CONV_RATE * 2) rs.push({ name: nm[k], data: 'data:audio/wav;base64,' + C.convBase64(C.convEncodeWav(refs[k].pcm)) })
        if (rs.length) body.refs = rs
      }
      inflight.transcribe++
      const t0 = performance.now()
      try {
        const r = await fetch('/conv/transcribe', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status)
        perf.transcribeMs.push(performance.now() - t0); if (perf.transcribeMs.length > 30) perf.transcribeMs.shift()
        session.cost.transcribe += j.costUsd || 0
        pending.set(my, { chunk, segments: j.segments || [] })
      } catch (e) { err('transcribe: ' + e.message); pending.set(my, { chunk, segments: [] }) }
      finally { inflight.transcribe-- }
      drain()
    }
    // Chunks are applied in the order they were recorded, whatever order the answers arrive in.
    function drain() {
      while (pending.has(applied + 1)) { const p = pending.get(applied + 1); pending.delete(applied + 1); applied++; applyChunk(p.chunk, p.segments) }
    }
    function applyChunk(chunk, segs) {
      if (!segs.length) return
      const mapped = C.convMapSegments(segs, chunk, { names: settings.provider === 'diarize' ? refNames() : null, pitchOf, speakerPitch, localVote })
      for (const m of mapped) {
        session.segments.push({ t0: m.t0, t1: m.t1, speaker: m.speaker, text: m.text })
        // What each person sounds like (for mapping later chunks) and whether the local split agrees.
        if (m.speaker === 0 || m.speaker === 1) {
          const p = pitchOf(m.t0, m.t1); if (p != null) speakerPitch[m.speaker] = speakerPitch[m.speaker] == null ? p : speakerPitch[m.speaker] * .7 + p * .3
          const c = [0, 0]; for (const f of frameLog) if (f.t >= m.t0 && f.t <= m.t1 && f.sp >= 0) c[f.sp]++
          if (c[0] + c[1] >= 4) { const raw = c[1] > c[0] ? 1 : 0; if (raw === m.speaker) flip.agree++; else flip.disagree++ }
        }
      }
      session.segments.sort((a, b) => a.t0 - b.t0)
      // Known-speaker references: up to 8 s of clean speech per person (diarize mode only).
      if (settings.provider === 'diarize') {
        const cands = C.convRefCandidates(mapped, chunk)
        for (const k of [0, 1]) {
          const c = cands[k]; if (!c || (refs[k] && refs[k].pcm.length >= C.CONV_RATE * 6)) continue
          const piece = chunk.pcm.subarray(c.a, c.b), old = refs[k] ? refs[k].pcm : new Int16Array(0)
          const both = new Int16Array(old.length + piece.length); both.set(old); both.set(piece, old.length)
          refs[k] = { pcm: both.subarray(0, Math.min(both.length, C.CONV_RATE * 8)) }
        }
      }
      statsCache = null; dirty = true; maybeAnalyze()
    }
    async function maybeAnalyze() {
      if (!session || !dirty || inflight.analyze || audioT - lastAnalyzeAt < settings.analyzeSec) return
      dirty = false; inflight.analyze = true; lastAnalyzeAt = audioT
      const now = audioT, lines = C.convAnalyzeLines(session.segments, now), st = C.convStats(session.segments, now)
      const newest = session.segments.length ? session.segments[session.segments.length - 1].t1 : now
      const prev = session.analyses.length ? session.analyses[session.analyses.length - 1].state : null
      const t0 = performance.now()
      try {
        const r = await fetch('/conv/analyze', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ names: settings.names, lines, previous: prev, stats: { shareA: st.share, turnsPerMin: st.turnsPerMin, interruptsPerMin: st.interruptsPerMin, overlapSec: st.overlapSec, wordsPerMin: st.wordsPerMin, ...(st.lexicalPickup != null ? { lexicalPickup: st.lexicalPickup } : {}) } }) })
        const j = await r.json().catch(() => ({}))
        if (!r.ok || !j.ok) throw new Error(j.error || 'HTTP ' + r.status)
        const ms = performance.now() - t0, at = live ? audioT : now
        // Speech → shape: from when the newest line covered was spoken to now (the orbs then glide).
        const lag = (performance.now() - (startWall + newest * 1000)) / 1000
        perf.analyzeMs.push(ms); perf.speechToShape.push(lag); for (const k of ['analyzeMs', 'speechToShape']) if (perf[k].length > 30) perf[k].shift()
        session.cost.analyze += j.costUsd || 0
        session.analyses.push({ t: Math.round(at * 100) / 100, state: j.state, ms: Math.round(ms), lag: Math.round(lag * 10) / 10, model: j.model, billing: j.billing })
        session.analyses.sort((a, b) => a.t - b.t)
      } catch (e) { err('analyze: ' + e.message) }
      finally { inflight.analyze = false }
      if (dirty) setTimeout(maybeAnalyze, 500)
    }
    function err(m) { perf.errors.push(new Date().toLocaleTimeString() + ' ' + m); if (perf.errors.length > 6) perf.errors.shift(); if (session) { session.errors = session.errors || []; session.errors.push(m.slice(0, 200)) } }

    // ── Demo: a scripted conversation through the same mapping (no mic, nothing sent) ─────
    function demo() {
      if (live) return
      const L = (t, k, text) => ({ t0: t, t1: t + 4, speaker: k, text })
      const S = (t, v, te, w, e, p, a0, a1, topic, summary) => ({ t, state: { topic, summary, pair: { valence: v, tension: te, warmth: w, engagement: e, pickup: p }, speakers: [{ valence: v, arousal: a0, warmth: w, engagement: e }, { valence: v, arousal: a1, warmth: w, engagement: e }], confidence: .8 } })
      const segs = [L(0, 0, 'How was your day?'), L(5, 1, 'Long. The meeting ran over again.'), L(10, 0, 'Oh no, the one with Mark?'), L(15, 1, 'Yes, he kept talking past everyone.'), L(25, 0, 'I need to fix the bike tomorrow.'), L(30, 1, 'Did you even hear what I said?'), L(35, 0, 'The chain keeps slipping, it is so annoying.'), L(40, 1, 'You never listen when I talk about work.'), L(45, 0, 'That is not fair, I asked about your day!'), L(52, 1, 'Okay. Sorry. I am just tired.'), L(58, 0, 'I know. Come here. Tell me about Mark.'), L(64, 1, 'He is just... it made me feel invisible.'), L(70, 0, 'That sounds really hard. I am here.'), L(76, 1, 'Thank you. That helps.')]
      const an = [S(4, .3, .05, .65, .7, .6, .4, .4, 'how the day went', 'Easy check-in'), S(20, -.2, .1, .55, .65, .7, .4, .5, 'work meeting', 'Shared frustration about work'), S(32, -.1, .35, .35, .2, .1, .6, .5, 'bike vs. work', 'Talking past each other'), S(46, -.5, .85, .15, .3, .4, .9, .9, 'not being heard', 'An argument'), S(56, -.4, .35, .45, .6, .6, .4, .3, 'apology', 'Repair begins'), S(66, -.5, .1, .8, .9, .85, .3, .3, 'feeling invisible', 'Sad but close'), S(78, .4, .05, .9, .95, .9, .3, .3, 'support', 'Warm and connected')]
      const frames = []; for (let t = 0; t <= 80; t += .25) { const s = segs.find(x => t >= x.t0 && t < x.t1); frames.push({ t, sp: s ? s.speaker : -1, lv: s ? (s.speaker ? [0, .5 + .3 * Math.sin(t * 9)] : [.5 + .3 * Math.sin(t * 7), 0]) : [0, 0], share: .5 + .1 * Math.sin(t / 15) }) }
      openSession({ id: 'conv-demo', startedAt: new Date().toISOString(), names: settings.names.slice(), provider: 'demo', seconds: 80, segments: segs, analyses: an, frames, cost: { transcribe: 0, analyze: 0 }, demo: true })
      replay.speed = 1; el('conv-speed').value = '1'
    }

    // ── Per frame: targets → orbs; UI at 5 Hz ────────────────────────────────────────────
    function statsNow() {
      if (statsCache && performance.now() - statsClock < 500) return statsCache
      statsClock = performance.now()
      if (!session) return null
      const t = replay.on ? replay.t : audioT
      const segs = replay.on ? session.segments.filter(s => s.t0 <= t) : session.segments
      statsCache = C.convStats(segs, t, 180)
      return statsCache
    }
    function currentReading() {
      if (!session) return { state: null, frame: null }
      if (replay.on) { const r = C.convTimelineAt(session, replay.t); return { state: r.analysis ? r.analysis.state : null, frame: r.frame, analysis: r.analysis } }
      const a = session.analyses[session.analyses.length - 1], st = statsNow()
      return { state: a ? a.state : null, frame: { t: audioT, sp: flipped(local ? local.speaker : -1), lv: local ? liveLevels() : [0, 0], share: st && st.talk[0] + st.talk[1] > 1 ? st.share : local ? localShare() : .5 }, analysis: a }
    }
    function frame(dt) {
      if (!showing || !session) return null
      if (replay.on && replay.playing) { replay.t += dt * replay.speed; const end = C.convSessionSeconds(session); if (replay.t >= end) { replay.t = end; replay.playing = false } }
      const r = currentReading(), targets = C.convTargets(r.state, r.frame, statsNow(), settings.mapping)
      const out = vis.step(targets, dt, settings.mapping, settings.mapping.labMix)
      placeNames(out)
      uiClock += dt
      if (uiClock >= .2) { uiClock = 0; refresh(); maybeAnalyze(); autosaveClock += .2; if (live && autosaveClock >= 20) { autosaveClock = 0; session.seconds = audioT; persist() } }
      return out
    }
    function placeNames(out) {
      if (!names || !app.convProject) return
      for (const k of [0, 1]) {
        const lab = names.children[k]; if (!lab) continue
        const p = app.convProject(out[4 + k * 4], out[5 + k * 4] - out[7 + k * 4] * 1.25)
        if (!p) { lab.hidden = true; continue }
        lab.hidden = false; lab.style.transform = `translate(${Math.round(p[0])}px,${Math.round(p[1])}px) translate(-50%,0)`
      }
    }
    let lastTopic = ''
    function refresh(force) {
      if (!session) return
      const r = currentReading(), st = statsNow(), s = r.state
      if (live) { const t = el('conv-rec-time'); if (t) t.textContent = fmt(audioT) }
      const line = el('conv-state-line'); if (line) line.textContent = live ? `listening · ${fmt(audioT)}` + (replay.on ? ' · replaying ' + fmt(replay.t) : '') : replay.on ? `replay · ${fmt(replay.t)} / ${fmt(C.convSessionSeconds(session))}` : 'stopped'
      const tp = s && s.topic ? s.topic : ''
      if (tp !== lastTopic || force) { lastTopic = tp; topic.classList.remove('fresh'); void topic.offsetWidth; topic.classList.add('fresh') }
      topic.innerHTML = tp ? `<b>${esc(tp)}</b>${s.summary ? `<span>${esc(s.summary)}</span>` : ''}` : (live ? '<span>listening…</span>' : '')
      const share = r.frame ? r.frame.share : .5, a = el('conv-bar-a'), b = el('conv-bar-b')
      if (a) { a.style.width = Math.round(share * 100) + '%'; b.style.width = Math.round((1 - share) * 100) + '%' }
      const ro = el('conv-readout')
      if (ro) ro.innerHTML = s ? `<span>mood <b>${n2(s.pair.valence)}</b></span><span>tension <b>${n2(s.pair.tension)}</b></span><span>warmth <b>${n2(s.pair.warmth)}</b></span><span>engaged <b>${n2(s.pair.engagement)}</b></span><span>pick-up <b>${n2(s.pair.pickup)}</b></span>` : '<span>waiting for the first reading…</span>'
      const lines = el('conv-lines')
      if (lines) {
        const t = replay.on ? replay.t : audioT, segs = session.segments.filter(x => x.t0 <= t).slice(-6)
        lines.innerHTML = segs.map(x => `<p><b style="color:${x.speaker >= 0 ? COL[x.speaker] : '#aaa'}">${esc(x.speaker >= 0 ? session.names[x.speaker] : '?')}</b> ${esc(x.text)}</p>`).join('')
      }
      const dbg = el('conv-debug')
      if (dbg) debugView(dbg, r, st)
      paintTimeline()
    }
    function debugView(dbg, r, st) {
      const s = r.state, mins = Math.max(1 / 60, (live ? audioT : C.convSessionSeconds(session)) / 60), cost = session.cost || { transcribe: 0, analyze: 0 }
      const sp = k => s ? `<tr><th style="color:${COL[k]}">${esc(session.names[k])}</th><td>${n2(s.speakers[k].valence)}</td><td>${n2(s.speakers[k].arousal)}</td><td>${n2(s.speakers[k].warmth)}</td><td>${n2(s.speakers[k].engagement)}</td><td>${st ? fmt(st.talk[k]) : '–'}</td></tr>` : ''
      const c = vis.cur, orb = k => c ? `r ${n2(c.orbs[k].radius)} · spikes ${n2(c.orbs[k].spike)} · soft ${n2(c.orbs[k].soft)} · wobble ${n2(c.orbs[k].wobble)} · swell ${n2(c.orbs[k].swell)}` : '–'
      dbg.innerHTML = `<h4>Analysis ${r.analysis ? `at ${fmt(r.analysis.t)} (${r.analysis.ms} ms, ${esc(r.analysis.model || '')})` : '(none yet)'}</h4>
        <p><b>${esc(s ? s.topic : '')}</b> ${esc(s ? s.summary : '')} ${s ? `· confidence ${n2(s.confidence)}` : ''}</p>
        <table><tr><th></th><th>valence</th><th>tension</th><th>warmth</th><th>engaged</th><th>pick-up</th></tr>${s ? `<tr><th>pair</th><td>${n2(s.pair.valence)}</td><td>${n2(s.pair.tension)}</td><td>${n2(s.pair.warmth)}</td><td>${n2(s.pair.engagement)}</td><td>${n2(s.pair.pickup)}</td></tr>` : ''}</table>
        <table><tr><th></th><th>valence</th><th>energy</th><th>warmth</th><th>engaged</th><th>talk</th></tr>${sp(0)}${sp(1)}</table>
        <h4>Measured (last 3 min)</h4><p>${st ? `share A ${n2(st.share)} · turns/min ${n2(st.turnsPerMin)} · interrupts/min ${n2(st.interruptsPerMin)} · overlap ${n2(st.overlapSec)} s · lexical pick-up ${n2(st.lexicalPickup)} · words/min ${Math.round(st.wordsPerMin)}` : '–'}</p>
        <h4>Shape now</h4><p>engagement ${n2(c?.engagement)} · apart ${n2(c?.separation)} · drift ${n2(c?.wander)} · threads ${n2(c?.bridge)}<br><span style="color:${COL[0]}">A</span> ${orb(0)}<br><span style="color:${COL[1]}">B</span> ${orb(1)}</p>
        <h4>Pipeline</h4><p>${esc(session.provider)} · chunks ${session.chunks || 0} (avg ${n2(avg(perf.chunkSec))} s) · transcribe ${Math.round(avg(perf.transcribeMs) || 0)} ms · analyse ${Math.round(avg(perf.analyzeMs) || 0)} ms · <b>speech → reading ${n2(avg(perf.speechToShape))} s</b> (+ ${settings.mapping.smoothing} s glide)<br>
        voice refs: ${[0, 1].map(k => `${esc(session.names[k])} ${refs[k] ? n2(refs[k].pcm.length / C.CONV_RATE) : 0} s`).join(' · ')} · pitch ${speakerPitch.map(p => p == null ? '–' : Math.round(100 * Math.pow(2, p)) + ' Hz').join(' / ')} · local split ${local ? esc(local.split.separation().label) : '–'}${flip.disagree > flip.agree + 2 ? ' (flipped)' : ''}<br>
        cost so far $${(cost.transcribe + cost.analyze).toFixed(3)} (transcribe $${cost.transcribe.toFixed(3)}, analysis $${cost.analyze.toFixed(3)} API-equivalent, billed to the subscription) · ≈ $${((cost.transcribe + cost.analyze) / mins * 60).toFixed(2)}/hour</p>
        ${perf.errors.length ? `<h4>Errors</h4><p class="warn">${perf.errors.map(esc).join('<br>')}</p>` : ''}
        <h4>Transcript</h4><div class="conv-lines">${session.segments.slice(-12).map(x => `<p><small>${fmt(x.t0)}</small> <b style="color:${x.speaker >= 0 ? COL[x.speaker] : '#aaa'}">${esc(x.speaker >= 0 ? session.names[x.speaker] : '?')}</b> ${esc(x.text)}</p>`).join('')}</div>`
    }
    // The course strip: one band per reading, colour = the mood, height = tension (spiky = tall).
    function paintTimeline() {
      if (!session || tl.hidden) return
      const cv = el('conv-course'), sc = el('conv-scrub'), end = Math.max(1, live ? audioT : C.convSessionSeconds(session))
      if (sc) { sc.max = String(end); sc.value = String(replay.on ? replay.t : end) }
      const tt = el('conv-tl-time'); if (tt) tt.textContent = `${fmt(replay.on ? replay.t : end)} / ${fmt(end)}`
      const gl = el('conv-golive'); if (gl) gl.hidden = !(live && replay.on)
      const pl = el('conv-play'); if (pl) pl.textContent = replay.playing ? '❚❚' : '▶'
      if (!cv) return
      const w = cv.clientWidth || 300, h = 28; if (cv.width !== w) cv.width = w
      const g = cv.getContext('2d'); g.clearRect(0, 0, w, h)
      const an = session.analyses || []
      for (let i = 0; i < an.length; i++) {
        const a = an[i], x0 = a.t / end * w, x1 = (i + 1 < an.length ? an[i + 1].t : end) / end * w, col = C.convCourseColour(a.state, settings.mapping), te = a.state.pair.tension, eng = a.state.pair.engagement
        g.fillStyle = `rgb(${col.map(v => Math.round(Math.min(1, v) * 255)).join(',')})`
        const hh = 6 + 20 * te; g.globalAlpha = .45 + .55 * eng; g.fillRect(x0, h - hh, Math.max(1, x1 - x0), hh)
      }
      g.globalAlpha = 1
      for (const s of session.segments || []) { if (s.speaker < 0) continue; g.fillStyle = COL[s.speaker]; g.fillRect(s.t0 / end * w, s.speaker ? 3 : 0, Math.max(1, (s.t1 - s.t0) / end * w), 2) }
      const px = (replay.on ? replay.t : end) / end * w; g.fillStyle = '#fff'; g.fillRect(px - 1, 0, 2, h)
    }

    function show(on) {
      showing = !!on
      panel.hidden = !showing; tl.hidden = !showing; topic.hidden = !showing; names.hidden = !showing; rec.hidden = !live
      document.body.classList.toggle('conv-open', showing)
      if (showing && !panel.firstChild) buildPanel()
      if (showing) { names.innerHTML = [0, 1].map(k => `<span style="color:${COL[k]}">${esc(session ? session.names[k] : settings.names[k])}</span>`).join(''); renderTab() }
      setButton()
    }

    const convo = {
      get on() { return showing }, get live() { return live }, get session() { return session }, settings, perf,
      toggle() { if (showing) convo.close(); else { if (!panel.firstChild) buildPanel(); show(true); if (!session) renderTab() } },
      open() { if (!showing) convo.toggle() },
      close() { if (live) { app.notice('💬 Still listening: press ■ Stop first.'); return } replay.playing = false; show(false) },
      start: askConsent, startNow: start, stop: stopLive, demo, frame, openSession,
      // For tools / smoke tests: feed a synthetic transcript chunk or analysis while live.
      _applyChunk: (chunk, segs) => applyChunk(chunk, segs), _state: () => ({ refs: refs.map(r => r ? r.pcm.length / C.CONV_RATE : 0), speakerPitch: speakerPitch.slice(), flip: { ...flip }, audioT, replay: { ...replay } }),
      suspend() {}, resume() {},
    }
    if (btn) btn.onclick = event => { app.gesture?.(); convo.toggle(); event.currentTarget.blur() }
    window.addEventListener('beforeunload', e => { if (live) { e.preventDefault(); e.returnValue = '' } })
    return convo
  }
  root.VizConversation = { create }
})(typeof window !== 'undefined' ? window : globalThis)
