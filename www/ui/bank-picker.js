// Shared direct bank chooser for the main HUD and the standalone Globs page.
(function (root) {
  'use strict'
  function create(button, options) {
    const panel = document.createElement('div')
    panel.id = 'bank-choices'
    panel.hidden = true
    panel.setAttribute('role', 'group')
    panel.setAttribute('aria-label', 'Choose effect bank')
    document.body.append(panel)
    button.setAttribute('aria-controls', panel.id)
    button.setAttribute('aria-expanded', 'false')
    button.classList.add('bank-trigger')
    function close() {
      panel.hidden = true
      button.setAttribute('aria-expanded', 'false')
    }
    function open() {
      options.beforeOpen?.()
      const bounds = button.getBoundingClientRect()
      panel.replaceChildren()
      for (const id of options.ids()) {
        const choice = document.createElement('button')
        choice.type = 'button'
        choice.dataset.bank = id
        choice.setAttribute('aria-pressed', String(id === options.current()))
        const number = document.createElement('span')
        number.textContent = String(id).padStart(2, '0')
        choice.append(number, options.name(id))
        choice.onclick = () => {
          close()
          options.select(id)
          button.focus({ preventScroll: true })
        }
        panel.append(choice)
      }
      panel.hidden = false
      button.setAttribute('aria-expanded', 'true')
      panel.style.top = bounds.bottom + 7 + 'px'
      panel.style.maxHeight = Math.max(100, innerHeight - bounds.bottom - 20) + 'px'
      panel.style.left = Math.max(8, Math.min(bounds.right - panel.offsetWidth, innerWidth - panel.offsetWidth - 8)) + 'px'
      panel.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true })
    }
    button.onclick = () => panel.hidden ? open() : close()
    const outside = e => { if (!panel.contains(e.target) && !button.contains(e.target)) close() }
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('focusin', outside)
    window.addEventListener('blur', close)
    window.addEventListener('resize', close)
    window.addEventListener('keydown', e => {
      if (panel.hidden) return
      if (e.key === 'Escape') { close(); button.focus() }
      else {
        const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: -2, ArrowDown: 2 }[e.key]
        if (!step) return
        const items = Array.from(panel.children)
        items[(items.indexOf(document.activeElement) + step + items.length) % items.length].focus()
      }
      e.preventDefault()
      e.stopImmediatePropagation()
    }, true)
    return { close }
  }
  root.VizBankPicker = { create }
})(window)
