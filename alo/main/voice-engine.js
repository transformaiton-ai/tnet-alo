'use strict';
// Alo's ears and mouth, all on this PC (sherpa-onnx, Apache 2.0):
// a tiny always-on wake-word spotter, a voice detector, Whisper for what you
// say after "Hey Alo", and Kokoro for Alo's own voice. Nothing here uses the
// network. Audio comes in as 16 kHz mono Float32 chunks.
const path = require('path');
const fs = require('fs');

// "Hey Alo" and friends, as the wake model's BPE tokens (made with its bpe.model).
// :boost #threshold @name
const KEYWORDS = [
  '▁HE Y ▁A LO :1.5 #0.25 @HEY_ALO',
  '▁HE LL O ▁A LO :1.5 #0.25 @HELLO_ALO',
  '▁HI ▁A LO :1.5 #0.25 @HI_ALO',
  '▁HE Y ▁HA LO :1.5 #0.25 @HEY_ALO',
  '▁HE Y ▁A LO E :1.5 #0.25 @HEY_ALO',
].join('\n') + '\n';

// What Whisper may write for the wake words at the start of a request.
const WAKE_PREFIX = /^\s*(hey|hi|hello|ok|okay|yo)?[\s,.!]*(alo|allo|aloe|halo|hello|a\s?low|al+o+)\b[\s,.!]*/i;

// The wake phrase as Whisper writes it at the start of what was said: "Hey
// Alo", "Hello Alo", "Hey, hello", "Halo", "Hi Allo"... Returns what follows
// it (maybe empty), or null when the speech does not start with it.
const WAKE_START = /^\s*(?:(?:hey|hi|hello|ok|okay|yo|here)[\s,.!-]*(?:alo|allo|aloe|alow|a\s?low|alloh|halo|hallo|hello|lo|low)|halo|allo|aloe|alo)\b[\s,.!?-]*/i;

// Whisper often hears "Hey Alo" as just "Hello". A bare greeting counts as
// the wake word only on its own or right before a request ("Hello, open
// Outlook"), so a "hello" in a chat or a call does not wake Alo.
const GREETING = /^\s*(?:hey|hi|hello|hallo|hullo)\b[\s,.!?-]*/i;
const REQUEST_START = /^(?:open|close|start|launch|go|write|reply|answer|send|draft|create|make|build|find|search|show|look|check|read|delete|move|organi[sz]e|clean|sort|enter|add|fill|type|click|play|stop|take|help|can|could|would|please|i\s+need|i\s+want|let's|let\s+us|do)\b/i;

function wakeIn(text) {
  const t = String(text || '').trim();
  const m = t.match(WAKE_START);
  if (m) return t.slice(m[0].length).trim();
  const g = t.match(GREETING);
  if (!g) return null;
  const rest = t.slice(g[0].length).trim();
  if (!rest || /^(?:boss|there|buddy)?[\s.!?]*$/i.test(rest)) return '';
  return REQUEST_START.test(rest) ? rest : null;
}

function stripWake(text) {
  let t = String(text || '').trim();
  for (let i = 0; i < 2; i++) t = t.replace(WAKE_PREFIX, '').trim();
  return t;
}

const SR = 16000;

class VoiceEngine {
  constructor({ models, sherpa, settings, onEvent }) {
    this.sherpa = sherpa || require('sherpa-onnx-node');
    this.models = models;            // {wake, vad, hearing, voice} folders/files
    this.settings = settings || {};
    this.emit = onEvent || (() => {});
    this.state = 'idle';             // idle | capture
    this.muted = false;              // true while Alo is talking
    this.captured = [];
    this.seg = null;                 // speech burst being collected while idle
    this.recent = [];                // last ~1 s of audio, so the start of a request after the wake word is not lost
    this.captureStart = 0;
    this.heardSpeech = false;
    this.reason = 'command';
    this.load();
  }

  load() {
    const S = this.sherpa;
    const m = this.models;
    const kwFile = path.join(path.dirname(m.wake), 'alo-keywords.txt');
    fs.writeFileSync(kwFile, KEYWORDS);
    this.kws = new S.KeywordSpotter({
      featConfig: { sampleRate: SR, featureDim: 80 },
      modelConfig: {
        transducer: {
          encoder: path.join(m.wake, 'encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx'),
          decoder: path.join(m.wake, 'decoder-epoch-12-avg-2-chunk-16-left-64.onnx'),
          joiner: path.join(m.wake, 'joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx'),
        },
        tokens: path.join(m.wake, 'tokens.txt'),
        numThreads: 1,
      },
      keywordsFile: kwFile,
    });
    this.kwStream = this.kws.createStream();
    this.vad = new S.Vad({
      sileroVad: { model: m.vad, threshold: 0.5, minSilenceDuration: 0.8, minSpeechDuration: 0.2, windowSize: 512 },
      sampleRate: SR, numThreads: 1, debug: false,
    }, 30);
    this.vadBuf = new Float32Array(0);
    this.asr = this.makeAsr();
    this.tts = m.voice ? new S.OfflineTts({
      model: {
        kokoro: {
          model: path.join(m.voice, 'model.int8.onnx'),
          voices: path.join(m.voice, 'voices.bin'),
          tokens: path.join(m.voice, 'tokens.txt'),
          lexicon: path.join(m.voice, 'lexicon-us-en.txt'),
          dataDir: path.join(m.voice, 'espeak-ng-data'),
          lang: 'en-us',
        },
        numThreads: 2,
      },
      maxNumSentences: 1,
    }) : null;
  }

  makeAsr() {
    const h = this.models.hearing;
    const lang = this.settings.language && this.settings.language !== 'auto' ? this.settings.language : '';
    return new this.sherpa.OfflineRecognizer({
      featConfig: { sampleRate: SR, featureDim: 80 },
      modelConfig: {
        whisper: { encoder: path.join(h, 'base-encoder.int8.onnx'), decoder: path.join(h, 'base-decoder.int8.onnx'), language: lang, task: 'transcribe' },
        tokens: path.join(h, 'base-tokens.txt'),
        numThreads: 2,
      },
    });
  }

  setSettings(s) {
    const langChanged = s.language !== this.settings.language;
    this.settings = { ...this.settings, ...s };
    if (langChanged) this.asr = this.makeAsr();
  }

  /** Listen now without the wake word (Alo was clicked, or asked yes/no). */
  listen(reason = 'command', seed = []) {
    this.state = 'capture';
    this.reason = reason;
    this.captured = seed.slice();
    this.captureStart = Date.now();
    this.heardSpeech = false;
    this.vad.reset();
    this.emit({ type: 'listening', reason });
  }

  cancel() {
    this.state = 'idle';
    this.captured = [];
    this.kwStream = this.kws.createStream();
  }

  /** One chunk of 16 kHz mono audio from the mic. */
  feed(samples) {
    if (this.muted) return;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / Math.max(1, samples.length));
    this.emit({ type: 'level', rms });
    if (this.state === 'idle') {
      this.recent.push(samples);
      let n = this.recent.reduce((a, c) => a + c.length, 0);
      while (this.recent.length > 1 && n - this.recent[0].length >= SR * 0.7) n -= this.recent.shift().length;
      if (this.settings.wake !== 'hey-alo') return;
      // 1) The tiny wake-word spotter (fast).
      this.kwStream.acceptWaveform({ samples, sampleRate: SR });
      while (this.kws.isReady(this.kwStream)) {
        this.kws.decode(this.kwStream);
        const r = this.kws.getResult(this.kwStream);
        if (r.keyword) {
          this.kws.reset(this.kwStream);
          this.emit({ type: 'wake', keyword: r.keyword });
          this.seg = null;
          this.listen('command', this.recent);
          this.recent = [];
          return;
        }
      }
      // 2) Whisper on short bursts of speech: catches the "Hey Alo"s the
      //    spotter misses. Only runs while someone is talking, on this PC.
      this.pushVad(samples);
      if (this.vad.isDetected() && !this.seg) this.seg = this.recent.slice(0, -1);
      if (this.seg) this.seg.push(samples);
      let done = false;
      while (!this.vad.isEmpty()) { this.vad.pop(); done = true; }
      if (this.seg && (done || this.seg.reduce((a, c) => a + c.length, 0) > SR * 10)) {
        const seg = this.seg;
        this.seg = null;
        const len = seg.reduce((a, c) => a + c.length, 0);
        if (!done || len < SR * 0.4) return;           // too long to be for Alo, or a click
        const text = this.transcribe(seg);
        const rest = wakeIn(text);
        this.emit({ type: 'burst', text, wake: rest !== null });
        if (rest === null) return;
        this.emit({ type: 'wake', keyword: 'whisper' });
        if (rest) {
          this.kwStream = this.kws.createStream();
          this.emit({ type: 'heard', text: rest, raw: text, reason: 'command' });
        } else {
          this.listen('command');
        }
      }
      return;
    }
    // Capturing: keep the audio, let the voice detector say when you stopped.
    this.captured.push(samples);
    this.pushVad(samples);
    if (this.vad.isDetected()) this.heardSpeech = true;
    let ended = false;
    while (!this.vad.isEmpty()) { this.vad.pop(); ended = true; }
    const elapsed = Date.now() - this.captureStart;
    const quietTooLong = !this.heardSpeech && elapsed > (this.reason === 'yesno' ? 6000 : 7000);
    if (ended || quietTooLong || elapsed > 20000) this.finish();
  }

  pushVad(samples) {
    const joined = new Float32Array(this.vadBuf.length + samples.length);
    joined.set(this.vadBuf);
    joined.set(samples, this.vadBuf.length);
    let off = 0;
    while (joined.length - off >= 512) {
      this.vad.acceptWaveform(joined.subarray(off, off + 512));
      off += 512;
    }
    this.vadBuf = joined.slice(off);
  }

  transcribe(chunks) {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    const all = new Float32Array(total);
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; }
    const s = this.asr.createStream();
    s.acceptWaveform({ samples: all, sampleRate: SR });
    this.asr.decode(s);
    return this.asr.getResult(s).text || '';
  }

  finish() {
    const total = this.captured.reduce((n, c) => n + c.length, 0);
    const chunks = this.captured;
    const reason = this.reason;
    this.state = 'idle';
    this.captured = [];
    this.kwStream = this.kws.createStream(); // a fresh spotter after the gap
    let text = '';
    if (this.heardSpeech && total > SR * 0.3) text = this.transcribe(chunks);
    this.vad.reset();
    this.emit({ type: 'heard', text: stripWake(text), raw: text, reason });
  }

  /** Alo's voice: returns {samples, sampleRate}. */
  speak(text) {
    if (!this.tts) return null;
    const a = this.tts.generate({ text, sid: this.settings.voiceId ?? 6, speed: this.settings.voiceSpeed ?? 1.05, enableExternalBuffer: false });
    // sherpa's buffer lives outside V8; Electron refuses to send those between
    // processes ("External buffers are not allowed"), so hand over a copy.
    return { samples: Float32Array.from(a.samples), sampleRate: a.sampleRate };
  }
}

module.exports = { VoiceEngine, stripWake, wakeIn, KEYWORDS, SR };
