(function (root) {
  'use strict'
  // v0.7 shared mapping applier: a tracker's routed actions (core/sources.js Router) → the kit
  // and the renderer. One per tracker (camera hands, whole body), so each remembers what IT
  // fired last ("the sounding effect"), what it holds, and its own modulations.
  //   trigger → app.hitPad (drum + effect), held until its release
  //   release → app.release
  //   mod on an effect param (Speed / Intensity / Size / Colour) → engine.setMod, gliding
  //   mod on a global param (Morph / Warp / Orbit / Zoom / Slow time) → perform, which
  //       app.js adds on top of the touch strip's gesture every animation frame (performFx)
  // A mapping that goes away (deleted, re-pointed, or its source lost) glides back to neutral.
  const C = root.VizCore
  function create(app, tag) {
    const modState = new Map(), perform = new Map(), held = new Map()
    let sounding = null
    function effectFor(map) {
      if (map.target === 'sounding' && sounding) return sounding
      const k = app.state.kit; return k.pads[k.selected]?.effect || null
    }
    function neutralMod(st) { if (st?.effect) app.engine.setMod(st.effect, st.param, C.modNeutral(st.param)) }
    const ctl = {
      modState, perform, get sounding() { return sounding },
      // Returns the triggers it fired: [{ index, effect, pad, velocity }].
      apply(actions, maps, tMs, smoothing = .5) {
        const engine = app.engine, fired = []
        for (const a of actions) {
          if (a.type === 'trigger') {
            const pad = a.map.pad < 0 ? app.state.kit.selected : a.map.pad
            const id = app.hitPad(pad, a.velocity, tag + ':' + a.index, a.map.hold)
            if (id) { sounding = id; fired.push({ index: a.index, effect: id, pad, velocity: a.velocity, source: a.map.source }) }
            held.set(a.index, id)
          } else if (a.type === 'release') {
            const id = held.get(a.index); held.delete(a.index)
            if (id) app.release(id, tag + ':' + a.index)
          } else if (a.type === 'mod') {
            const map = a.map, param = map.param
            if (C.isGlobalMod(param)) {
              const old = modState.get(a.index); if (old) { neutralMod(old); modState.delete(a.index) }
              let st = perform.get(a.index)
              if (!st || st.param !== param) { st = { param, current: C.modNeutral(param), t: tMs }; perform.set(a.index, st) }
              const target = a.value == null ? C.modNeutral(param) : C.modValue(param, a.value, map.depth)
              st.current = C.glide(st.current, target, tMs - st.t, smoothing); st.t = tMs; st.value = a.value
              continue
            }
            perform.delete(a.index)
            const effect = effectFor(map)
            let st = modState.get(a.index)
            if (st && (st.effect !== effect || st.param !== param)) { neutralMod(st); st = null }
            if (!st) { st = { effect, param, current: C.modNeutral(param), t: tMs }; modState.set(a.index, st) }
            if (!effect) continue
            const target = a.value == null ? C.modNeutral(param) : C.modValue(param, a.value, map.depth)
            if (param === 'colour') st.current = target // a hue does not glide through the wheel
            else st.current = C.glide(st.current, target, tMs - st.t, smoothing)
            st.t = tMs; st.value = a.value
            engine.setMod(effect, param, st.current)
          }
        }
        // Mappings that disappeared put their effect / gesture back to neutral.
        for (const [i, st] of modState) if (!maps[i] || maps[i].action !== 'mod' || C.isGlobalMod(maps[i].param)) { neutralMod(st); modState.delete(i) }
        for (const i of [...perform.keys()]) if (!maps[i] || maps[i].action !== 'mod' || !C.isGlobalMod(maps[i].param)) perform.delete(i)
        return fired
      },
      // Release every hold, put every modulation back to neutral (tracker stopped / remapped).
      releaseAll(router) {
        for (const a of router ? router.releaseAll() : []) { const id = held.get(a.index); if (id) app.release(id, tag + ':' + a.index) }
        held.clear()
        for (const st of modState.values()) neutralMod(st)
        modState.clear(); perform.clear(); sounding = null
      },
      // Once per animation frame (app.js): add the global gestures to the strip block.
      performFx(out, stripSettings, shape) { for (const st of perform.values()) C.performApply(out, st.param, st.current, stripSettings, shape); return out }
    }
    return ctl
  }
  root.VizControl = { create }
})(window)
