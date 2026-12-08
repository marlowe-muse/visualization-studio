(function (root) {
  'use strict'
  // 2026-11-04 LAN-XI input: taps on the accelerometers of a B&K LAN-XI module, detected by the
  // LAN-XI DAQ app and received here as the local MIDI device "LAN-XI DAQ" (contract in
  // core/lanxi.js). Each channel is a hit pad: channel N → pad N of the current bank by default,
  // or the effect picked in Settings → 12 / LAN-XI; velocity = how hard the tap was. It fires
  // through app.fire like a key or a Mikro pad, so gate mode, banks and favourites apply, and it
  // plays alongside the keys and the Mikro. Each channel's continuous level can also modulate
  // (level → speed / intensity / size / colour of its effect, or a whole-cloud gesture).
  const C = root.VizCore
  function create(app) {
    const held = new Map()          // LAN-XI channel → effect id it holds
    const level = new Map()         // channel → { v, at (ms) }
    const flash = new Map()         // channel → { at (ms), v }
    const modState = new Map()      // channel → { effect, param, current }
    const perform = new Map()       // channel → { param, current }
    const sized = new Set()         // effects whose size a hit's velocity set
    const pending = []              // hits waiting for their frame (latency)
    const latency = new C.LanxiLatency(), latencyIn = new C.LanxiLatency()
    let channels = [], seen = false, lastMsg = 0, clockOffsetUs = null, lastFrame = 0, hits = 0
    const chip = document.getElementById('lanxi-chip'), bars = new Map()

    const on = () => app.state.lanxi?.on !== false
    function known(ch) {
      if (channels.includes(ch)) return
      channels = channels.concat(ch).sort((a, b) => a - b); buildChip(); app.panel?.renderLanxi?.()
    }
    function markSeen() { if (!seen) { seen = true; buildChip() } lastMsg = performance.now() }

    function hit(ch, velocity, meta) {
      known(ch)
      if (!on()) return
      const m = C.lanxiEffect(app.state, ch); if (!m.effect) return
      const cfg = app.state.lanxi, v = C.lanxiVelocity(velocity, cfg.curve), source = 'lanxi:' + ch
      if (held.has(ch)) { app.release(held.get(ch), source); held.delete(ch) }
      // A harder tap = a bigger sized effect (unless this channel's level already drives Size).
      const lv = cfg.channels[ch - 1]
      if (cfg.velSize && C.sizedEffects.includes(m.effect) && lv?.level !== 'size') { app.engine.setMod(m.effect, 'size', C.lanxiSizeFactor(v)); sized.add(m.effect) }
      if (cfg.drums) { const pad = app.state.kit.pads[C.lanxiPad(ch)]; if (pad) app.drums?.play(pad.sound, v, pad.level) }
      const ok = m.pad ? app.fire(m.effect, v, source, true, m.pad) : app.fire(m.effect, v, source, true)
      if (!ok) return
      held.set(ch, m.effect); hits++
      const t = performance.now()
      flash.set(ch, { at: t, v })
      // Latency: tsUs = the DAQ's estimate of when the tap happened, rxUs = when Android's MIDI
      // receiver got it (both System.nanoTime / 1000 on the phone), mapped to performance.now()
      // through the clock offset measured at start.
      const p = { at: t }
      if (meta && Number.isFinite(meta.tsUs) && clockOffsetUs != null) { p.tap = (meta.tsUs - clockOffsetUs) / 1000; if (Number.isFinite(meta.rxUs)) p.rx = (meta.rxUs - clockOffsetUs) / 1000 }
      pending.push(p); if (pending.length > 64) pending.shift()
    }
    function release(ch) {
      known(ch)
      const id = held.get(ch); if (!id) return
      held.delete(ch); app.release(id, 'lanxi:' + ch)
    }
    function receive(data, meta) {
      const msg = C.parseLanxi(data); markSeen()
      if (!msg) return
      if (msg.type === 'hit') hit(msg.channel, msg.velocity, meta)
      else if (msg.type === 'release') release(msg.channel)
      else if (msg.type === 'levels') { const t = performance.now(); for (const [ch, v] of msg.levels) { known(ch); level.set(ch, { v, at: t }) } }
      else if (msg.type === 'hello') { for (const ch of msg.channels) known(ch) }
    }

    function neutralMod(st) { if (st?.effect) app.engine.setMod(st.effect, st.param, C.modNeutral(st.param)) }
    // Once per animation frame (app.js), before the render: glide the level modulations, undo
    // velocity sizes once their effect has died away, settle latency, draw the chip.
    function frame(nowMs, dtMs) {
      const cfg = app.state.lanxi, engine = app.engine
      for (const ch of channels) {
        const map = cfg.channels[ch - 1], param = map?.level || 'off', l = level.get(ch)
        const lv = l && nowMs - l.at < 500 && on() ? l.v : 0 // stale (stream stopped) = rest
        if (param === 'off') { const st = modState.get(ch); if (st) { neutralMod(st); modState.delete(ch) } perform.delete(ch); continue }
        const target = C.lanxiLevelValue(param, lv, map.depth)
        if (C.isGlobalMod(param)) {
          const st0 = modState.get(ch); if (st0) { neutralMod(st0); modState.delete(ch) }
          let st = perform.get(ch); if (!st || st.param !== param) { st = { param, current: C.modNeutral(param) }; perform.set(ch, st) }
          st.current = C.glide(st.current, target, dtMs, .15); continue
        }
        perform.delete(ch)
        const effect = C.lanxiEffect(app.state, ch).effect
        let st = modState.get(ch)
        if (st && (st.effect !== effect || st.param !== param)) { neutralMod(st); st = null }
        if (!st) { st = { effect, param, current: C.modNeutral(param) }; modState.set(ch, st) }
        if (!effect) continue
        st.current = param === 'colour' ? target : C.glide(st.current, target, dtMs, .15)
        engine.setMod(effect, param, st.current)
      }
      for (const id of sized) {
        const e = engine.byId[id]; if (!e) { sized.delete(id); continue }
        if ([...held.values()].includes(id) || [...modState.values()].some(s => s.effect === id && s.param === 'size')) continue
        if ((engine.values[e.spec.index] || 0) < .01) { engine.setMod(id, 'size', 1); sized.delete(id) }
      }
      lastFrame = nowMs
      drawChip(nowMs)
    }
    // After the renderer drew the frame: hits that made it into this frame → latency.
    function frameDone(doneMs) {
      while (pending.length) {
        const p = pending.shift()
        latencyIn.add(doneMs - p.at)
        if (Number.isFinite(p.tap)) latency.add(doneMs - p.tap)
      }
    }
    function performFx(out, s, shape) { for (const st of perform.values()) C.performApply(out, st.param, st.current, s, shape); return out }

    // Native clock offset: System.nanoTime (µs) − performance.now (µs), from the fastest of 7 pings.
    async function syncClock(native) {
      if (!native?.clock) return
      let best = null
      for (let i = 0; i < 7; i++) {
        try { const t0 = performance.now(), r = await native.clock(), t1 = performance.now(); if (!Number.isFinite(r?.us)) continue; const rtt = t1 - t0, off = r.us - (t0 + t1) / 2 * 1000; if (!best || rtt < best.rtt) best = { rtt, off } } catch (_) { return }
      }
      if (best) clockOffsetUs = best.off
    }

    function buildChip() {
      if (!chip) return
      chip.hidden = !seen; chip.replaceChildren(); bars.clear()
      const label = document.createElement('b'); label.textContent = 'LX'; chip.append(label)
      for (const ch of channels) { const b = document.createElement('i'); b.title = 'LAN-XI channel ' + ch; chip.append(b); bars.set(ch, b) }
      chip.title = 'LAN-XI: ' + (channels.length ? channels.length + ' channels' : 'waiting for the module') + ' (tap = Settings → 12 / LAN-XI)'
    }
    function drawChip(nowMs) {
      if (!chip || chip.hidden) return
      chip.classList.toggle('stale', nowMs - lastMsg > 1500)
      for (const [ch, b] of bars) {
        const l = level.get(ch), f = flash.get(ch), hot = f && nowMs - f.at < 160
        const h = Math.round(Math.max(l && nowMs - l.at < 500 ? l.v : 0, hot ? f.v : 0) * 100)
        if (b._h !== h) { b._h = h; b.style.setProperty('--h', h + '%') }
        if (b._hot !== !!hot) { b._hot = !!hot; b.classList.toggle('hot', !!hot) }
      }
    }
    // The MIDI device list arrived: show the chip as soon as LAN-XI DAQ is there, before any data.
    function devices(names) { if (names.some(C.isLanxiDevice)) { if (!seen) { seen = true; buildChip() } } }
    if (chip) chip.onclick = () => { app.gesture(); app.togglePanel(true); setTimeout(() => { const panel = document.getElementById('panel'), sec = panel?.querySelector('[data-section="lanxi"]'); if (sec) panel.scrollTop = sec.offsetTop - (panel.querySelector('.panel-top')?.offsetHeight || 0) - 4 }, 60) }

    return {
      receive, frame, frameDone, performFx, syncClock, devices,
      // Release every hold (blur, device gone, state load) and put the modulations back.
      releaseAll() { for (const [ch, id] of held) app.release(id, 'lanxi:' + ch); held.clear(); for (const st of modState.values()) neutralMod(st); modState.clear(); perform.clear(); for (const id of sized) app.engine.setMod(id, 'size', 1); sized.clear(); level.clear() },
      get channels() { return channels.slice() }, get seen() { return seen }, get hits() { return hits },
      levelOf: ch => level.get(ch)?.v || 0,
      stats() { return { endToEnd: latency.stats(), receiveToFrame: latencyIn.stats(), clockSynced: clockOffsetUs != null } },
      resetStats() { latency.reset(); latencyIn.reset() },
      setClockOffsetUs(v) { clockOffsetUs = v } // tools/lanxi-smoke.mjs (no native clock in a browser)
    }
  }
  root.VizLanxi = { create }
})(window)
