(function (root) {
  'use strict'
  const C = root.VizCore
  function create(app) {
    const el = document.getElementById('pads'), active = new Map(), buttons = []
    function intensity(event, pad) {
      if (app.state.pads.position) { const rect = pad.getBoundingClientRect(); return C.clamp(1 - (event.clientY - rect.top) / rect.height, .05, 1) * app.state.globalIntensity }
      return (event.pressure > 0 && event.pressure !== .5 ? event.pressure : 1) * app.state.globalIntensity
    }
    function release(event) {
      const a = active.get(event.pointerId)
      if (a) {
        if (a.id) app.release(a.id, 'pad:' + event.pointerId); active.delete(event.pointerId)
        if (!Array.from(active.values()).some(other => other.pad === a.pad)) a.pad.classList.remove('pressed')
      }
    }
    function clear() { for (const [pointerId] of active) release({ pointerId }) }
    function render() {
      clear(); el.replaceChildren(); el.hidden = !app.state.pads.visible; buttons.length = 0
      const bank = app.state.bank || 1
      const order = bank > 1 && !C.isFerroBank(bank) ? C.bankOrder(bank) : null
      const count = app.state.pads.count, rows = count / 4
      for (let visual = 0; visual < count; visual++) {
        // MIDI note 36 is bottom-left; number upwards one row at a time.
        // Pads 1–16 are the drum kit (sound + that pad's effect); 17–24 are effect-only.
        const i = (rows - 1 - Math.floor(visual / 4)) * 4 + visual % 4, kitPad = app.state.kit.pads[i], id = kitPad ? (order ? order[i] : kitPad.effect) : app.state.padMap[i], spec = C.effects.find(e => e.id === id)
        const sound = kitPad && C.sounds.find(x => x.id === kitPad.sound)
        // v0.19.0 (task-1313): on the Ferro pull / Ferro FX banks a pad is labelled by its spot or its fluid effect.
        const fb = C.isFerroBank(app.state.bank || 1) && i < 16 ? C.fsimFxInfo(C.bankOrder(app.state.bank)[i]) : null
        const pad = document.createElement('button'); pad.className = 'pad' + (fb ? ' ferro-pad' : !app.state.effects[id].enabled ? ' disabled' : '') + (kitPad && app.state.kit.selected === i ? ' selected' : ''); pad.setAttribute('aria-label', 'Pad ' + (i + 1) + ': ' + (fb ? fb.name : (sound ? sound.name + ', ' : '') + spec.name))
        const name = document.createElement('span'); name.textContent = fb ? fb.short : order ? spec.name : sound ? sound.name : spec.name
        const fxName = document.createElement('i'); fxName.textContent = fb ? fb.name : sound ? (order ? sound.name : spec.name) : ''
        if (fb) pad.title = fb.description
        const detail = document.createElement('small'); detail.textContent = String(i + 1).padStart(2, '0') + ' / ' + (app.state.midi.baseNote + i)
        pad.append(name, fxName, detail); buttons[i] = pad
        pad.onpointerdown = event => {
          event.preventDefault()
          pad.setPointerCapture(event.pointerId); pad.classList.add('pressed')
          app.gesture()
          if (kitPad) { const fired = app.hitPad(i, intensity(event, pad), 'pad:' + event.pointerId, true); active.set(event.pointerId, { id: fired, pad }); return }
          if (!app.state.effects[id].enabled) return
          active.set(event.pointerId, { id, pad }); app.fire(id, intensity(event, pad), 'pad:' + event.pointerId, true)
        }
        pad.onpointermove = event => { const a = active.get(event.pointerId); if (a?.id) app.engine.pressure(a.id, intensity(event, pad), 'pad:' + event.pointerId) }
        pad.onpointerup = release; pad.onpointercancel = release; pad.onlostpointercapture = release
        el.append(pad)
      }
    }
    window.addEventListener('blur', clear)
    function markSelected(i) { buttons.forEach((b, k) => b?.classList[k === i ? 'add' : 'remove']('selected')) }
    render(); return { render, clear, markSelected }
  }
  root.VizPads = { create }
})(window)
