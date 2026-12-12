(function (root) {
  'use strict'
  // v0.8 live link (2026-11-02): Eco tunes this page from the chat with no reload.
  // The page holds an SSE stream open to the bridge it is served from (/viz/live/events),
  // posts its catalogue on connect and after every change (debounced), and applies
  // `set` / `undo` while everything keeps playing. A corner pill shows Eco's status with
  // Undo and Save as preset; a small toast names each applied change. Off (silently)
  // anywhere the bridge is not the origin: the APK, a laptop dev server, ?live=0.
  const C = root.VizCore
  const RESTORE_KEY = 'vizlab.live.restore', STORAGE_KEY = 'vizlab.current'
  function create(app) {
    const params = new URLSearchParams(location.search)
    const wanted = params.get('live')
    const enabled = wanted === '1' && /^https?:$/.test(location.protocol)
    const base = location.origin
    let es = null, connected = false, retryMs = 3000, retryTimer = 0, catTimer = 0, pillTimer = 0, toastTimer = 0, lastStatus = null
    const pill = document.createElement('div'), toast = document.createElement('div')
    pill.id = 'live-pill'; pill.hidden = true; pill.setAttribute('role', 'status')
    pill.innerHTML = '<i class="live-dot"></i><span class="live-text"></span><button type="button" class="live-undo" title="Undo Eco\'s last change">Undo</button><button type="button" class="live-save" title="Save the current look as a preset">Save as preset</button><button type="button" class="live-close" aria-label="Hide">×</button>'
    toast.id = 'live-toast'; toast.hidden = true; toast.setAttribute('aria-live', 'polite')
    document.body.append(pill, toast)
    const textEl = pill.querySelector('.live-text')
    pill.querySelector('.live-undo').onclick = event => { event.currentTarget.blur(); post('/viz/live', { op: 'undo', by: 'lab' }).then(r => { if (r && r.ok === false) showToast(r.error || 'Nothing to undo') }) }
    pill.querySelector('.live-save').onclick = event => {
      event.currentTarget.blur()
      const d = new Date(), name = prompt('Save this look as a preset:', 'Eco ' + d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' + d.toTimeString().slice(0, 5))
      if (name && name.trim()) { app.savePreset(name); app.panel?.render?.() }
    }
    pill.querySelector('.live-close').onclick = () => { clearTimeout(pillTimer); pill.hidden = true }
    const live = {
      enabled, get connected() { return connected }, applied: 0, lastApplied: null,
      apply, catalogue, postCatalogue, status: showStatus, toast: showToast, softReload, sendDiagnostics
    }
    // The catalogue carries the page's diagnostics in its `page` string (the one free-text field the bridge keeps):
    // "diag <compact line> @ <address>", so GET /viz/live/state → catalogue.page tells Eco what this device's GPU is.
    function catalogue() {
      const c = C.buildCatalogue(app.state, root.VIZLAB_VERSION)
      try { const d = app.diagCompact ? app.diagCompact() : ''; if (d) c.page = ('diag ' + d + ' @ ' + c.page).slice(0, 200) } catch (_) {}
      return c
    }
    function sendDiagnostics() {
      if (connected) return Promise.resolve(postCatalogue()).then(r => !!r)
      return Promise.resolve(false)
    }
    // While a ferro mode is on, the diagnostics (with the fluid's health) re-report every 15 s.
    // (v0.21.0: one fresh fluid sample first; the app no longer reads the GPU every second unless Diagnostics is open)
    setInterval(() => { if (connected && app.state.ferro?.on) { try { app.refreshHealth?.() } catch (_) {} postCatalogue() } }, 15000)
    function post(path, body) {
      return fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
        .then(r => r.json().catch(() => null)).catch(() => null)
    }
    function postCatalogue() { clearTimeout(catTimer); catTimer = 0; if (connected) return post('/viz/live/catalogue', live.catalogue()) }
    function catalogueSoon() { if (!connected) return; clearTimeout(catTimer); catTimer = setTimeout(postCatalogue, 1500) }
    // Every app change (a knob, a pad edit, a preset) re-reports the catalogue so Eco's
    // view of the current values stays fresh and its undo restores the real old value.
    const changed = app.changed
    app.changed = function () { changed.apply(this, arguments); catalogueSoon() }
    function apply(effect, values, note, verb) {
      const plan = C.planSet(app.state, effect, values)
      if (plan.errors.length) app.notice('Eco: ' + plan.errors.join('; '))
      if (!plan.ops.length) return plan
      let refresh = false, shape = null, tug = null
      for (const op of plan.ops) {
        if (op.path === 'shape') { shape = op.value; continue }
        if (op.path === 'metronome.on') { app.toggleMetro(!!op.value); continue }
        if (op.path === 'bank') { app.setBank(op.value, 'eco'); continue }
        if (op.path === 'gate.on') { app.setGate(!!op.value, 'eco'); continue }
        if (op.path === 'gate.quantize') { app.setGateQuantize(!!op.value); continue }
        if (op.path === 'audio.listen') { app.listen?.set(!!op.value, 'eco'); continue }
        if (op.path === 'auto.on') { app.setAuto(!!op.value, 'eco'); continue }
        if (op.path === 'spot.on') { app.setSpot(!!op.value, 'eco'); continue }
        if (op.path === 'ferro.on') { app.setFerro(!!op.value, 'eco'); continue }
        if (op.path === 'ferro.preset') { app.setFerroPreset(op.value, 'eco'); continue }
        if (op.path === 'ferro.trigger' || op.path === 'ferro.source' || op.path === 'ferro.backlit') { app.setFerroOption(op.path.slice(6), op.value); continue }
        if (op.path === 'ferro.fire') { if (op.value) app.ferroPulse(1); continue }
        if (op.path === 'fsim.on') { app.setFerroSim(!!op.value, 'eco'); continue }
        if (op.path === 'fsim.engine') { app.setFsimEngine(op.value, 'eco'); continue }
        if (op.path === 'fsim.count') { app.setFsimCount(+op.value); continue }
        if (op.path === 'fsim.pulse2') { if (op.value) app.fsimPulse2(1); continue }
        if (op.path === 'fsim.shakeNow') { if (op.value) app.fsimShake(1); continue }
        if (op.path === 'fsim.flip') { if (op.value) app.fsimFlip(); continue }
        // v0.19.0 Ferro pull spots, a free tug and the Ferro FX
        if (op.path === 'fsim.container') { app.setFsimContainer(op.value, null, 'eco'); continue }
        if (op.path === 'fsim.obstacles') { app.setFsimContainer(null, op.value, 'eco'); continue }
        if (op.path === 'fsim.bank') { app.setBank(op.value === 'fx' ? 10 : 9, 'eco'); continue }
        if (op.path === 'fsim.spot') { if (op.value >= 1) app.fsimSpot(Math.round(op.value) - 1, { hold: false }); continue }
        if (op.path === 'fsim.spotHold') { if (op.value >= 1) app.fsimSpot(Math.round(op.value) - 1, { hold: true }); else app.fsimSpotRelease('all'); continue }
        if (op.path === 'fsim.spotRelease') { app.fsimSpotRelease(Math.round(op.value) - 1); continue }
        // v0.21.0 (task-1329): a held Let go (1 = hold until 0) and the quality level
        if (op.path === 'fsim.letGoHold') { if (op.value) app.fsimLetGo('eco:letgo'); else app.fsimLetGoRelease('eco:letgo'); continue }
        if (op.path === 'fsim.quality') { app.setFsimQuality(op.value, 'eco'); continue }
        if (op.path === 'fsim.tugX' || op.path === 'fsim.tugY' || op.path === 'fsim.tugHold') { tug = tug || {}; tug[op.path.slice(8)] = op.value; continue }
        { const fx = { 'fsim.push': 'push', 'fsim.spikesNow': 'spikes', 'fsim.splitLR': 'split-lr', 'fsim.splitUD': 'split-ud', 'fsim.orbitCW': 'orbit-cw', 'fsim.orbitCCW': 'orbit-ccw', 'fsim.squeeze': 'squeeze', 'fsim.letGo': 'letgo' }[op.path]; if (fx) { if (op.value) app.fsimFx(fx, 1); continue } }
        if (op.path === 'follow.on') { app.setFollow(!!op.value, 'eco'); continue }
        if (op.path === 'spot.source') { app.setSpotSource(op.value); continue }
        { const m = /^effects\.([^.]+)\.favourite$/.exec(op.path); if (m) { app.setFavourite(m[1], !!op.value, 'eco'); continue } }
        if (C.params[op.path]) app.setParam(op.path, op.value)
        else { C.setPath(app.state, op.path, op.value); refresh = true }
        if (op.path.startsWith('kit.pads.')) { app.control.pickup.reset(); refresh = true }
      }
      if (tug && (tug.X != null || tug.Y != null)) app.fsimSpot({ x: +tug.X || 0, y: +tug.Y || 0 }, { hold: !!tug.Hold })
      if (shape != null && shape >= 0) app.setShape(shape)
      if (refresh) app.refresh()
      app.panel?.updateKitValue?.(); app.midi?.leds?.(); app.changed()
      live.applied++; live.lastApplied = { effect: plan.effect, applied: plan.applied, at: Date.now() }
      showToast((verb || 'changed') + ': ' + C.describeLive(plan.name, plan.applied))
      return plan
    }
    function fsHidden() { return app.fullscreen && !app.state.ui.fsOverlay }
    function showStatus(st) {
      lastStatus = st
      clearTimeout(pillTimer)
      if (!st || !st.state) { pill.hidden = true; return }
      pill.dataset.state = st.state
      textEl.textContent = st.state === 'working' ? 'Eco is working…' + (st.text ? ' ' + st.text : '') : st.state === 'done' ? 'Done' + (st.text ? ': ' + st.text : '') : 'Eco: ' + (st.text || 'something went wrong')
      pill.hidden = fsHidden()
      pill.classList.remove('fading')
      const ms = st.state === 'working' ? 120000 : st.state === 'done' ? 6000 : 10000
      pillTimer = setTimeout(() => { pill.classList.add('fading'); pillTimer = setTimeout(() => { pill.hidden = true; pill.classList.remove('fading') }, 600) }, ms)
    }
    function showToast(text) {
      clearTimeout(toastTimer)
      toast.textContent = text; toast.hidden = fsHidden(); toast.classList.remove('fading')
      toastTimer = setTimeout(() => { toast.classList.add('fading'); toastTimer = setTimeout(() => { toast.hidden = true }, 500) }, 2600)
    }
    // Soft reload: flush the full state (and what was open) first, so nothing is lost.
    function softReload(files) {
      try { localStorage.setItem(STORAGE_KEY, C.serialize(app.state)) } catch (_) {}
      try {
        sessionStorage.setItem(RESTORE_KEY, JSON.stringify({
          at: Date.now(), files: files || [], panel: !document.getElementById('panel').hidden, legend: !document.getElementById('legend').hidden,
          hands: !!app.hands?.on, body: !!app.body?.on, ball: !!app.ball?.on, fullscreen: !!app.fullscreen, status: lastStatus
        }))
      } catch (_) {}
      location.reload()
    }
    function onReload(data) {
      const plan = C.reloadPlan(data.files)
      if (plan.kind === 'none') return
      if (plan.kind === 'css') {
        const stamp = Date.now()
        for (const link of document.querySelectorAll('link[rel=stylesheet]')) { const u = new URL(link.href); u.searchParams.set('v', stamp); link.href = u.href }
        showToast('New styles loaded: ' + plan.css.join(', '))
        return
      }
      // A burst of pushes cannot loop the page: at most one reload per 8 s.
      let prev = null; try { prev = JSON.parse(sessionStorage.getItem(RESTORE_KEY) || 'null') } catch (_) {}
      if (prev && Date.now() - prev.at < 8000) { setTimeout(() => softReload(data.files), 8000); return }
      softReload(data.files)
    }
    function restore() {
      let r = null
      try { r = JSON.parse(sessionStorage.getItem(RESTORE_KEY) || 'null'); sessionStorage.removeItem(RESTORE_KEY) } catch (_) {}
      if (!r || Date.now() - r.at > 60000) return
      try { sessionStorage.setItem(RESTORE_KEY, JSON.stringify({ at: r.at })) } catch (_) {} // keeps the loop guard
      if (r.panel) app.togglePanel(true)
      else if (r.legend) app.toggleLegend(true)
      else app.toggleLegend(false)
      for (const k of ['hands', 'body', 'ball']) if (r[k] && app[k] && !app[k].on) { try { app[k].start() } catch (_) {} }
      const files = (r.files || []).slice(0, 4).join(', ')
      showToast('Reloaded with new code' + (files ? ': ' + files : '') + (r.fullscreen ? ' · tap ⛶ for full screen' : ''))
      if (r.status && r.status.state === 'working') showStatus(r.status)
    }
    function connect() {
      clearTimeout(retryTimer)
      try { es = new EventSource(base + '/viz/live/events') } catch (_) { return }
      es.addEventListener('hello', event => {
        connected = true; retryMs = 3000; postCatalogue()
        try { const d = JSON.parse(event.data); if (d.status && d.status.state === 'working' && Date.now() - d.status.at < 120000) showStatus(d.status) } catch (_) {}
      })
      const on = (name, fn) => es.addEventListener(name, event => { let d; try { d = JSON.parse(event.data) } catch (_) { return } try { fn(d) } catch (e) { app.notice('Live link: ' + e.message) } })
      on('set', d => apply(d.effect, d.params, d.note, 'changed'))
      on('undo', d => apply(d.effect, d.params, d.note, 'undone'))
      on('status', showStatus)
      on('reload', onReload)
      on('preset', d => { if (app.savePreset(String(d.name || ''))) app.panel?.render?.() })
      es.onerror = () => {
        connected = false
        // The browser retries an open stream by itself; a stream that failed outright
        // (404 before the bridge restart, a network change) is retried here with back-off.
        if (es.readyState === 2) { es.close(); retryTimer = setTimeout(connect, retryMs); retryMs = Math.min(60000, retryMs * 2) }
      }
    }
    if (enabled && typeof EventSource !== 'undefined') { restore(); connect() }
    return live
  }
  root.VizLive = { create }
})(window)
