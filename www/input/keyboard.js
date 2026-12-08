(function (root) {
  'use strict'
  function install(app) {
    const C = root.VizCore, held = new Map()
    let stripKey = null
    const typing = target => target && (target.isContentEditable || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' && !['range', 'checkbox', 'radio', 'button'].includes(target.type))
    window.addEventListener('keydown', event => {
      const code = event.code
      if (code === 'Escape') { event.preventDefault(); document.activeElement?.blur(); if (app.fullscreen) app.setFullscreen(false, 'escape'); else app.close(); return }
      // v0.5: F11 = full screen on/off (the app's own mode, not the browser's).
      if (code === 'F11') { event.preventDefault(); if (!event.repeat) app.toggleFullscreen('key'); return }
      // 2026-11-02 effect banks: Alt+1 … Alt+8 (Alt+Shift too) on the web, Ctrl+1 … Ctrl+8 where
      // the browser lets them through (the APK, full screen). Chrome keeps Ctrl+1…8 for tabs.
      const bank = C.bankForKey(event)
      if (bank != null && !typing(event.target)) { event.preventDefault(); if (!event.repeat) app.setBank(bank, 'key'); return }
      // 2026-11-03 gate mode: Alt+G (Ctrl+G where it arrives, the APK) = Gate ↔ Trigger mode;
      // Alt+Q / Ctrl+Q = gate quantize to the 1/16 grid. G and Q stay effect keys without Alt.
      if ((event.altKey || event.ctrlKey) && !event.metaKey && (code === 'KeyG' || code === 'KeyQ') && !typing(event.target)) {
        event.preventDefault(); if (!event.repeat) code === 'KeyG' ? app.toggleGate('key') : app.setGateQuantize(!app.state.gate.quantize); return
      }
      // 2026-11-09 AUTO VJ: Alt+A (Ctrl+A where it arrives, the APK) = auto on / off. A stays an effect key without Alt.
      if (C.autoForKey?.(event) && !typing(event.target)) { event.preventDefault(); if (!event.repeat) { app.gesture?.(); app.toggleAuto?.('key') } return }
      // 2026-11-04 💬 Conversation visualizer: Alt+C opens / closes its panel (Ctrl+C stays copy).
      if (event.altKey && !event.ctrlKey && !event.metaKey && event.code === 'KeyC' && !typing(event.target)) { event.preventDefault(); if (!event.repeat) { app.gesture?.(); app.conversation?.toggle() } return }
      // 2026-11-28 Effect spot: Alt+P (Ctrl+P where it arrives, the APK) = Spot on / off; Alt+O = Follow hands.
      if (C.spotForKey?.(event) && !typing(event.target)) { event.preventDefault(); if (!event.repeat) { app.gesture?.(); app.toggleSpot?.('key') } return }
      if (C.followForKey?.(event) && !typing(event.target)) { event.preventDefault(); if (!event.repeat) { app.gesture?.(); app.toggleFollow?.('key') } return }
      // 2026-11-28 Ferrofluid: Alt+M (Ctrl+M where it arrives, the APK) = Ferrofluid mode on / off. M stays an effect key without Alt.
      // 2026-11-28 (v0.18.0) Ferro Sim: Alt+Shift+M (Ctrl+Shift+M in the APK) = the particle fluid on / off.
      if ((event.altKey || event.ctrlKey) && !event.metaKey && event.shiftKey && event.code === 'KeyM' && !typing(event.target)) { event.preventDefault(); if (!event.repeat) { app.gesture?.(); app.toggleFerroSim?.('key') } return }
      if ((event.altKey || event.ctrlKey) && !event.metaKey && !event.shiftKey && event.code === 'KeyM' && !typing(event.target)) { event.preventDefault(); if (!event.repeat) { app.gesture?.(); app.toggleFerro?.('key') } return }
      // 2026-11-03 favourites: Alt+S / Ctrl+S (APK) / Numpad * = star the last effect played.
      if (C.favouriteForKey(event) && !typing(event.target)) { event.preventDefault(); if (!event.repeat) app.toggleFavourite('key'); return }
      if (typing(event.target) || event.ctrlKey || event.metaKey || event.altKey) return
      if (app.remapping) {
        event.preventDefault()
        if (event.repeat) return
        if (!C.isEffectCode(code)) { app.notice('Choose a letter or digit. Escape cancels.'); return }
        C.remap(C.keymapFor(app.state, app.remappingBank || app.state.bank), app.remapping, code); app.remapping = null; app.remappingBank = null; app.refresh(); app.changed(); app.notice('Key map updated'); return
      }
      const mapped = C.activeKeymap(app.state)[code], command = C.reserved.includes(code)
      if (!mapped && !command) return
      event.preventDefault()
      if (event.repeat) return
      app.gesture()
      if (mapped) {
        held.set(code, mapped.id); if (app.fire(mapped.id, mapped.intensity * app.state.globalIntensity, 'key:' + code, true)) app.markInput?.(mapped.id, event.timeStamp, 'press'); return
      }
      switch (code) {
        case 'Space': app.toggleMetro(); break
        case 'ArrowUp': app.setParam('metronome.bpm', app.state.metronome.bpm + (event.shiftKey ? 10 : 1)); break
        case 'ArrowDown': app.setParam('metronome.bpm', app.state.metronome.bpm - (event.shiftKey ? 10 : 1)); break
        case 'Tab': case 'Backquote': app.togglePanel(); break
        case 'Slash': app.toggleLegend(); break
        case 'BracketLeft': app.nextShape(-1); break
        case 'BracketRight': app.nextShape(1); break
        // Bank 8 · Groove: Shift+Enter = "this is the one" (the bar starts now); elsewhere Enter taps as before.
        case 'Enter': event.shiftKey && (app.state.bank || 1) === 8 ? app.downbeat() : app.tap(); break
        case 'Minus': app.setParam('globalIntensity', app.state.globalIntensity - .05); break
        case 'Equal': app.setParam('globalIntensity', app.state.globalIntensity + .05); break
        case 'Backspace': app.resetEffects(); break
        // v0.2 keyboard stand-ins for the Mikro encoder / strip (BT keyboard at work):
        // , . step the selected pad's parameter (Shift: change its effect); ; ' nudge it.
        case 'Comma': event.shiftKey ? app.kitEffect(-1) : app.kitStep(-1); break
        case 'Period': event.shiftKey ? app.kitEffect(1) : app.kitStep(1); break
        case 'Semicolon': app.kitNudge(event.shiftKey ? -.1 : -.03); break
        case 'Quote': app.kitNudge(event.shiftKey ? .1 : .03); break
        // v0.4 strip stand-ins: \ = next strip mode (Shift: back); hold → = strip full, ← = half.
        case 'Backslash': app.stripCycle(event.shiftKey ? -1 : 1); break
        case 'ArrowRight': case 'ArrowLeft': stripKey = code; app.stripTouch(); app.stripMove(code === 'ArrowRight' ? 1 : .5); break
      }
    })
    window.addEventListener('keyup', event => {
      if (event.code === stripKey) { stripKey = null; event.preventDefault(); app.stripLift(); return }
      const id = held.get(event.code)
      if (id) { event.preventDefault(); app.release(id, 'key:' + event.code); held.delete(event.code); app.markInput?.(id, event.timeStamp, 'release') }
    })
    const releaseAll = () => { for (const [code, id] of held) app.release(id, 'key:' + code); held.clear(); if (stripKey) { stripKey = null; app.stripLift() } }
    window.addEventListener('blur', releaseAll)
    document.addEventListener('visibilitychange', () => { if (document.hidden) releaseAll() })
  }
  root.VizKeyboard = { install }
})(window)
