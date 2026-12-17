'use strict';
// Runs the voice engine in its own process (Electron utilityProcess), so
// listening never slows Alo's window down.
const { VoiceEngine } = require('./voice-engine');
let engine = null;
const post = (m) => process.parentPort.postMessage(m);

process.parentPort.on('message', (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      engine = new VoiceEngine({ models: m.models, settings: m.settings, onEvent: post });
      post({ type: 'ready' });
      return;
    }
    if (!engine) return;
    if (m.type === 'audio') engine.feed(m.samples instanceof Float32Array ? m.samples : new Float32Array(m.samples));
    else if (m.type === 'listen') engine.listen(m.reason);
    else if (m.type === 'cancel') engine.cancel();
    else if (m.type === 'mute') engine.muted = Boolean(m.on);
    else if (m.type === 'settings') engine.setSettings(m.settings);
    else if (m.type === 'speak') {
      const a = engine.speak(m.text);
      if (a) post({ type: 'speech', id: m.id, samples: a.samples, sampleRate: a.sampleRate });
      else post({ type: 'speech', id: m.id, samples: [], sampleRate: 24000 });
    }
  } catch (err) {
    post({ type: 'error', message: String(err && err.message || err) });
  }
});
