'use strict';
// `Alo.exe --smoke-test <result.json>`: the installed app checks itself, then
// quits. Used by CI on a real Windows machine after a silent install. It loads
// the native modules, starts the bundled brain (pretend model) and the real
// Windows agent, runs one dry-run task (plans clicks, presses nothing), and
// loads Alo's two windows. Nothing is sent anywhere.
const fs = require('fs');
const { Brain } = require('./brain');
const { Agent } = require('./agent');

// Voice round trip in the real voice process, the way the app runs it: Alo
// says a sentence with Kokoro, Whisper writes down what it heard.
function voiceRoundTrip() {
  const path = require('path');
  const { utilityProcess } = require('electron');
  const models = require('./models');
  return new Promise((resolve, reject) => {
    const proc = utilityProcess.fork(path.join(__dirname, 'voice-worker.js'), [], { serviceName: 'Alo voice check', stdio: 'pipe' });
    const timer = setTimeout(() => { try { proc.kill(); } catch {} reject(new Error('voice gave no answer in 120 s')); }, 120000);
    const end = (fn, v) => { clearTimeout(timer); try { proc.kill(); } catch {} fn(v); };
    let spoken = 0;
    proc.on('message', (m) => {
      if (m.type === 'ready') proc.postMessage({ type: 'speak', id: 1, text: 'Hey Alo, open Notepad please.', forTest: true });
      else if (m.type === 'speech') {
        if (m.error || !m.samples || !m.samples.length) return end(reject, new Error(m.error || 'no speech samples'));
        spoken = m.samples.length / m.sampleRate;
        const src = m.samples instanceof Float32Array ? m.samples : Float32Array.from(m.samples);
        const ratio = m.sampleRate / 16000;
        const out = new Float32Array(Math.floor(src.length / ratio));
        for (let i = 0; i < out.length; i++) out[i] = src[Math.floor(i * ratio)];
        const pad = new Float32Array(out.length + 16000);
        pad.set(out, 8000);
        proc.postMessage({ type: 'transcribe', samples: pad });
      } else if (m.type === 'transcript') {
        if (m.error) return end(reject, new Error(m.error));
        const heard = String(m.text || '').trim();
        if (!/notepad/i.test(heard)) return end(reject, new Error(`spoke ${spoken.toFixed(1)} s but heard "${heard}"`));
        end(resolve, `ok, spoke ${spoken.toFixed(1)} s, heard "${heard}", wake ${m.wake ? 'yes' : 'no'}`);
      } else if (m.type === 'error') end(reject, new Error(m.message));
    });
    proc.on('exit', (c) => end(reject, new Error(`voice process exited ${c}`)));
    proc.postMessage({
      type: 'init',
      models: { wake: models.where('wake'), vad: models.where('vad'), hearing: models.where('hearing'), voice: models.where('voice') },
      settings: { wake: 'hey-alo', language: 'en', voiceId: 6, voiceSpeed: 1.0 },
    });
  });
}

async function run({ windows, out, withVoice = false }) {
  const result = { ok: false, checks: {} };
  const check = async (name, fn) => {
    try { result.checks[name] = (await fn()) || 'ok'; } catch (e) { result.checks[name] = `FAIL: ${e.message}`; }
  };
  await check('sherpa-onnx-node', () => { const s = require('sherpa-onnx-node'); return typeof s.OnlineRecognizer === 'function' || typeof s.OfflineRecognizer === 'function' ? 'ok' : 'loaded, no recognizer'; });
  await check('uiohook-napi', () => { const { uIOhook } = require('uiohook-napi'); return uIOhook ? 'ok' : 'missing'; });
  await check('windows', () => windows());
  let brain = null;
  let agent = null;
  await check('brain', async () => {
    brain = new Brain({ settings: { brain: 'demo', language: 'en' }, keys: {}, onLog: () => {} });
    await brain.start();
    return `ok ${brain.url()}`;
  });
  await check('agent dry run', () => new Promise((resolve, reject) => {
    if (!brain) return reject(new Error('no brain'));
    agent = new Agent({ brainUrl: brain.url(), fake: false });
    const seen = [];
    const timer = setTimeout(() => reject(new Error(`no finished task in 90 s; saw ${seen.join(',')}`)), 90000);
    agent.on('event', (e) => {
      seen.push(e.ev + (e.state ? `:${e.state}` : ''));
      if (e.ev === 'ready') agent.send({ cmd: 'task', text: 'open Notepad and write hello', mode: 'dry-run', app: null, owner: brain.proof() });
      if (e.ev === 'task' && e.state === 'done') { clearTimeout(timer); resolve(`ok, ${seen.filter((x) => x === 'result').length} planned steps`); }
      if (e.ev === 'error' || e.ev === 'fatal') { clearTimeout(timer); reject(new Error(e.message)); }
    });
  }));
  try { agent && agent.quit(); } catch {}
  try { brain && brain.stop(); } catch {}
  // Claude plan: on a machine where Claude Code is installed but not signed
  // in (CI), the brain must say so in plain words, not fail silently.
  const claude = require('./claude');
  if (claude.findClaude()) {
    await check('claude plan check', async () => {
      const r = await claude.checkClaude('haiku');
      return r.ok || /not signed in/i.test(r.message) ? `ok (${r.message})` : `FAIL: ${r.message}`;
    });
    await check('claude plan brain', () => new Promise((resolve, reject) => {
      const b = new Brain({ settings: { brain: 'claude', claudeModel: 'haiku', language: 'en' }, keys: {}, onLog: () => {} });
      let a = null;
      const stop = () => { try { a && a.quit(); } catch {} try { b.stop(); } catch {} };
      const timer = setTimeout(() => { stop(); reject(new Error('no answer in 120 s')); }, 120000);
      b.start().then(() => {
        a = new Agent({ brainUrl: b.url(), fake: false });
        a.on('event', (e) => {
          if (e.ev === 'ready') a.send({ cmd: 'task', text: 'open Notepad', mode: 'dry-run', app: null, owner: b.proof() });
          if (e.ev === 'task' && e.state === 'done') { clearTimeout(timer); stop(); resolve('ok, planned with the Claude plan'); }
          if (e.ev === 'error' || e.ev === 'fatal') {
            clearTimeout(timer); stop();
            if (/not signed in/i.test(e.message)) resolve(`ok, plain error: ${e.message}`);
            else reject(new Error(e.message));
          }
        });
      }, (e) => { clearTimeout(timer); stop(); reject(e); });
    }));
  } else {
    result.checks['claude plan'] = 'ok skipped (Claude Code not installed here)';
  }
  if (withVoice) {
    await check('voice download', async () => { await require('./models').ensureAll(() => {}); return 'ok'; });
    await check('voice round trip', voiceRoundTrip);
  }
  result.ok = Object.values(result.checks).every((v) => String(v).startsWith('ok'));
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  return result.ok;
}

module.exports = { run };
