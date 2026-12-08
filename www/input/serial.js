(function (root) {
  'use strict'
  // USB-serial MIDI (desktop Chrome / Edge, Web Serial): the ESP32 drum glove has no native USB,
  // so on a PC it prints "MIDI 99 24 5a" lines over its USB-UART bridge and this feeds them to
  // the same receive() path as Web MIDI. Like Web MIDI it needs localhost or HTTPS.
  const BRIDGES = [0x10c4, 0x1a86, 0x0403, 0x303a] // CP210x · CH340 · FTDI · Espressif
  function create(app) {
    const C = root.VizCore, device = 'Drum glove (USB)'
    let port = null, reader = null
    const available = !!navigator.serial
    function status(text) { app.serialStatus = text; app.panel?.updateMidi() }
    async function readLoop() {
      const decoder = new TextDecoderStream(), closed = port.readable.pipeTo(decoder.writable).catch(() => {})
      reader = decoder.readable.getReader()
      let buffer = ''
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += value
          const lines = buffer.split('\n'); buffer = lines.pop()
          for (const line of lines) {
            const bytes = C.parseSerialLine(line.trim())
            if (bytes) app.midi.receive(bytes, device, 'serial')
            else if (line.trim()) status('USB glove: ' + line.trim())
          }
        }
      } catch (e) { status('USB glove: ' + e.message) }
      finally { reader.releaseLock(); reader = null; await closed }
    }
    async function connect() {
      if (!available) { app.notice('USB serial needs desktop Chrome or Edge on localhost or HTTPS.'); return }
      try {
        if (port) { app.notice('USB glove already connected'); return }
        port = await navigator.serial.requestPort({ filters: BRIDGES.map(usbVendorId => ({ usbVendorId })) })
        await port.open({ baudRate: 115200 })
        // DTR/RTS drive the ESP32's EN/BOOT auto-reset circuit; release both so it just runs.
        await port.setSignals({ dataTerminalReady: false, requestToSend: false }).catch(() => {})
        status('USB glove: connected'); app.notice('USB glove connected')
        await readLoop()
        status('USB glove: disconnected')
      } catch (e) {
        if (e.name !== 'NotFoundError') { status('USB glove: ' + e.message); app.notice('USB glove: ' + e.message) }
      } finally { app.midi.releaseAll(); try { await port?.close() } catch (_) {} port = null }
    }
    async function disconnect() { try { await reader?.cancel() } catch (_) {} }
    if (available) navigator.serial.addEventListener('disconnect', () => disconnect())
    return { connect, disconnect, available }
  }
  root.VizSerial = { create }
})(window)
