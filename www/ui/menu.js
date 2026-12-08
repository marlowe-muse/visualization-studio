(function (root) {
  'use strict'
  // 2026-11-04 (v0.13.0) the ☰ menu. 
  // The top bar keeps only BPM, 🥁 Pads, the bank chip and ☰; everything else lives here in three
  // sections (Inputs, Play, View). The input buttons keep their ids, so input/*.js, the live link
  // and the smokes still find them; their on/off text comes from aria-pressed (app.css).
  const C = root.VizCore
  function create(app) {
    const menu = document.getElementById('menu'), toggle = document.getElementById('menu-toggle'), actions = document.querySelector('.hud-actions')
    const banksEl = document.getElementById('menu-banks'), badge = document.getElementById('inputs-badge')
    const el = id => document.getElementById(id)
    const version = el('menu-version'); if (version) version.textContent = root.VIZLAB_VERSION ? 'v' + root.VIZLAB_VERSION : ''
    // (v0.19.0: + 9 · Ferro pull and 10 · Ferro FX, the Ferro Sim pad banks)
    const bankButtons = C.banks.concat(C.ferroBanks).map(b => {
      const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'menu-bank'; btn.dataset.bank = String(b.id)
      btn.setAttribute('role', 'menuitemradio'); btn.title = 'Bank ' + b.id + ' · ' + b.name + (C.isFerroBank(b.id) ? ' (the Ferro Sim pads; chosen by itself when the sim turns on)' : ' (Alt+' + b.id + ')')
      btn.innerHTML = '<b>' + b.id + '</b><span></span>'; btn.lastChild.textContent = b.name
      btn.onclick = () => { app.gesture(); app.setBank(b.id, 'menu'); refresh(); btn.blur() }
      banksEl.append(btn); return btn
    })
    // Where the menu drops from: just under the top bar, inside the safe area, scrolling when tall.
    function place() {
      const r = actions.getBoundingClientRect(), top = Math.round(r.bottom + 6)
      menu.style.top = top + 'px'
      menu.style.maxHeight = 'calc(100% - ' + top + 'px - var(--safe-bottom) - 10px)'
    }
    function open(on = menu.hidden) {
      on = !!on && !app.fullscreen
      if (on === !menu.hidden) { if (on) { place(); refresh() } return }
      menu.hidden = !on; toggle.setAttribute('aria-expanded', String(on)); document.body.classList.toggle('menu-open', on)
      if (on) { place(); refresh(); menu.scrollTop = 0 }
    }
    function close() { open(false) }
    // On/off text for the rows that are not plain input toggles, plus the badges in the status line.
    function refresh() {
      const s = app.state, b = s.bank || 1
      for (const btn of bankButtons) btn.setAttribute('aria-checked', String(+btn.dataset.bank === b))
      const g = s.gate, gb = el('gate-badge')
      if (gb) { gb.hidden = !g.on; gb.textContent = '⊓ Gate' + (g.quantize ? ' ·16' : '') }
      const q = el('menu-quantize'); if (q) q.setAttribute('aria-pressed', String(!!g.quantize))
      app.autoChip?.()
      const id = s.lastPlayed?.id, fx = id && s.effects[id], name = fx ? (C.effects.find(e => e.id === id)?.name || id) : ''
      el('menu-fav-icon').textContent = fx?.favourite ? '★' : '☆'
      el('menu-fav-state').textContent = fx ? (fx.favourite ? '★ ' : '☆ ') + name : 'play an effect first'
      const lx = el('menu-lanxi-state'), chip = el('lanxi-chip')
      if (lx) lx.textContent = s.lanxi?.on === false ? 'off' : chip && !chip.hidden ? 'receiving' : 'waiting'
      badges()
    }
    // The inputs that are on, as a compact line of icons under the top bar (glanceable, never a row of buttons).
    function badges() {
      const on = ['hands-toggle', 'body-toggle', 'ball-toggle', 'listen-toggle', 'conv-toggle'].filter(i => el(i)?.getAttribute('aria-pressed') === 'true').map(i => el(i).querySelector('.mi-i')?.textContent || '')
      if (badge) { badge.hidden = !on.length; badge.textContent = on.join(' ') }
    }
    toggle.onclick = event => { app.gesture(); open(); event.currentTarget.blur() }
    el('menu-close').onclick = () => close()
    // A row whose control is the pill on the right (gate, strip): the whole row taps it.
    for (const row of menu.querySelectorAll('.mi-row')) row.addEventListener('click', event => { const pill = el(row.dataset.for); if (pill && !pill.contains(event.target)) pill.click() })
    // Inputs and Play rows keep the menu open (see the state change); View rows open something else.
    menu.addEventListener('click', event => {
      const t = event.target.closest('button'); if (!t) return
      if (['fs-toggle', 'legend-toggle', 'panel-toggle', 'menu-lanxi', 'menu-midi'].includes(t.id)) close()
      else setTimeout(refresh, 0)
    })
    el('menu-quantize').onclick = event => { app.gesture(); app.setGateQuantize(!app.state.gate.quantize); event.currentTarget.blur() }
    el('menu-fav').onclick = event => { app.gesture(); app.toggleFavourite('menu'); event.currentTarget.blur() }
    // 2026-11-09 AUTO VJ: the pill in the Play section (the same toggle as the status-line chip and Alt+A).
    el('auto-pill').onclick = event => { app.gesture(); app.toggleAuto('menu'); event.currentTarget.blur() }
    const openSection = name => { app.gesture(); app.togglePanel(true); setTimeout(() => { const panel = el('panel'), sec = panel?.querySelector('[data-section="' + name + '"]'); if (sec) panel.scrollTo({ top: sec.offsetTop - (panel.querySelector('.panel-top')?.offsetHeight || 0) - 6 }) }, 30) }
    el('menu-lanxi').onclick = () => openSection('lanxi')
    el('menu-midi').onclick = () => openSection('midi')
    // Tap anywhere outside closes it (the tap still reaches what is under it).
    document.addEventListener('pointerdown', event => { if (!menu.hidden && !menu.contains(event.target) && !toggle.contains(event.target)) close() }, true)
    window.addEventListener('resize', () => { if (!menu.hidden) place() })
    // The input modules flip aria-pressed on their buttons; keep the badge line in step.
    new MutationObserver(badges).observe(menu, { subtree: true, attributes: true, attributeFilter: ['aria-pressed'] })
    return { open, close, refresh, get isOpen() { return !menu.hidden }, bankButtons }
  }
  root.VizMenu = { create }
})(window)
