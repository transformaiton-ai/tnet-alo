'use strict';
// Runs the voice engine in its own process (Electron utilityProcess), so
// listening never slows Alo's window down.
const { VoiceEngine, wakeIn } = require('./voice-engine');
let engine = null;
const post = (m) => process.parentPort.postMessage(m);

process.parentPort.on('message', (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      engine = new VoiceEngine({ models: m.models, settings: m.settings, onEvent: post });
      post({ type: 'ready', info: { wake: Boolean(m.models.wake), voice: Boolean(engine.tts), language: m.settings.language || 'auto' } });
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
      if (a) post({ type: 'speech', id: m.id, samples: a.samples, sampleRate: a.sampleRate, forTest: Boolean(m.forTest) });
      else post({ type: 'speech', id: m.id, samples: [], sampleRate: 24000, forTest: Boolean(m.forTest), error: m.forTest ? "Alo's voice is not downloaded yet" : null });
    } else if (m.type === 'transcribe') {
      // Test mic: a whole recording at 16 kHz, transcribed as it is.
      const samples = m.samples instanceof Float32Array ? m.samples : new Float32Array(m.samples);
      const text = engine.transcribe([samples]);
      post({ type: 'transcript', text, wake: wakeIn(text) !== null, seconds: samples.length / 16000 });
    }
  } catch (err) {
    post({ type: 'error', message: String(err && err.message || err), forTest: Boolean(m && m.forTest) });
    if (m && m.type === 'transcribe') post({ type: 'transcript', text: '', error: String(err && err.message || err) });
  }
});
