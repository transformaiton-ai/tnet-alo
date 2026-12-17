'use strict';
// `Alo.exe --smoke-test <result.json>`: the installed app checks itself, then
// quits. Used by CI on a real Windows machine after a silent install. It loads
// the native modules, starts the bundled brain (pretend model) and the real
// Windows agent, runs one dry-run task (plans clicks, presses nothing), and
// loads Alo's two windows. Nothing is sent anywhere.
const fs = require('fs');
const { Brain } = require('./brain');
const { Agent } = require('./agent');

async function run({ windows, out }) {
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
  result.ok = Object.values(result.checks).every((v) => String(v).startsWith('ok'));
  fs.writeFileSync(out, JSON.stringify(result, null, 2));
  return result.ok;
}

module.exports = { run };
