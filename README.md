# Visualizer Lab

Play visual effects with a keyboard, touch pads, or a MIDI controller.
Layer effects on a GPU particle cloud, morph between shapes, or try the
Ferrofluid and Ferro Sim modes. The gallery includes original experiments
that respond to a demo beat, microphone input, or audio files.

## Web

    node tools/serve.mjs

Open http://127.0.0.1:8791/ in a WebGL2-capable browser. Use the menu for
the keyboard legend, pads, inputs, and gallery. Camera, microphone, and
browser MIDI access require localhost or HTTPS and prompt for permission.

## Android

With the Android SDK and Java installed, run npm ci and npm run sync.
From the android directory, run ./gradlew assembleDebug (gradlew.bat
assembleDebug on Windows). Release builds use your own Android signing
configuration in android/app/build.gradle.

## Development

Run npm test for the Node.js tests. See www/gallery/CREDITS.md for gallery
credits and THIRD-PARTY-NOTICES.md for bundled dependencies.

Conversation Demo runs with synthetic data. Live conversation and Live
Link are off by default and require compatible same-origin services.
