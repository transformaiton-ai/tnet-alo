'use strict';
// One-off AI calls Alo makes outside a screen task: writing a lesson from a
// training, sorting an email against your rules, drafting a reply. They use
// the same brain you picked: your Claude plan through Claude Code, your
// ChatGPT plan through the Codex CLI, or the API key you saved. Nothing is sent anywhere else.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

// The Codex CLI from npm (npm i -g @openai/codex): run its launcher with
// Electron's own Node, so no shell and no quoting games with spaces.
function codexCommand(args) {
  const js = path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js');
  if (process.platform === 'win32' && fs.existsSync(js)) {
    return { file: process.execPath, args: [js, ...args], env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } };
  }
  return { file: 'codex', args, env: process.env };
}

function codexInstalled() {
  if (process.platform !== 'win32') return true;
  return fs.existsSync(path.join(process.env.APPDATA || '', 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js'));
}

function codex(prompt, images = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-ai-'));
  const out = path.join(dir, 'answer.txt');
  const args = ['exec', '--skip-git-repo-check', '--sandbox', 'read-only', '--output-last-message', out];
  for (const img of images) args.push('--image', img);
  args.push('-');
  return new Promise((resolve, reject) => {
    const cmd = codexCommand(args);
    const child = execFile(cmd.file, cmd.args, { cwd: dir, env: cmd.env, windowsHide: true, timeout: 180000, maxBuffer: 16 << 20 },
      (err) => {
        let text = '';
        try { text = fs.readFileSync(out, 'utf8'); } catch {}
        fs.rmSync(dir, { recursive: true, force: true });
        if (text.trim()) resolve(text.trim());
        else reject(new Error(err ? `ChatGPT (Codex) did not answer: ${err.message}` : 'ChatGPT (Codex) gave no answer'));
      });
    child.stdin.end(prompt);
  });
}

const b64 = (f) => fs.readFileSync(f).toString('base64');

async function api(settings, keys, prompt, images) {
  const { net } = require('electron');
  const model = (settings.model || '').trim();
  const post = async (url, headers, body) => {
    const r = await net.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(`${settings.brain} said ${r.status}: ${(j.error && (j.error.message || j.error)) || 'error'}`);
    return j;
  };
  switch (settings.brain) {
    case 'anthropic': {
      const content = [...images.map((f) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: b64(f) } })), { type: 'text', text: prompt }];
      const j = await post('https://api.anthropic.com/v1/messages', { 'x-api-key': keys.anthropic, 'anthropic-version': '2023-06-01' },
        { model, max_tokens: 2000, messages: [{ role: 'user', content }] });
      return (j.content || []).map((c) => c.text || '').join('').trim();
    }
    case 'gemini': {
      const parts = [...images.map((f) => ({ inline_data: { mime_type: 'image/jpeg', data: b64(f) } })), { text: prompt }];
      const j = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': keys.gemini },
        { contents: [{ parts }] });
      return (((j.candidates || [])[0] || {}).content || { parts: [] }).parts.map((p) => p.text || '').join('').trim();
    }
    case 'openai':
    case 'openrouter': {
      const url = settings.brain === 'openai' ? 'https://api.openai.com/v1/chat/completions' : 'https://openrouter.ai/api/v1/chat/completions';
      const content = [{ type: 'text', text: prompt }, ...images.map((f) => ({ type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b64(f)}` } }))];
      const j = await post(url, { authorization: `Bearer ${keys[settings.brain]}` }, { model, messages: [{ role: 'user', content }] });
      return (((j.choices || [])[0] || {}).message || {}).content?.trim() || '';
    }
    default:
      throw new Error(`Alo cannot write with the ${settings.brain} brain yet; pick ChatGPT or an API key in Settings`);
  }
}

/** Ask the AI. Returns text. */
async function ask(settings, keys, prompt, images = []) {
  if (settings.brain === 'demo') return demoAnswer(prompt);
  if (settings.brain === 'claude') return require('./claude').askClaude(prompt, { images, model: (settings.claudeModel || 'sonnet').trim() });
  if (settings.brain === 'chatgpt') return codex(prompt, images);
  return api(settings, keys, prompt, images);
}

/** Ask for JSON and parse the first object or array in the answer. */
async function askJson(settings, keys, prompt, images = []) {
  const text = await ask(settings, keys, prompt + '\n\nAnswer with JSON only.', images);
  return parseJson(text);
}

function parseJson(text) {
  const s = String(text || '');
  const start = s.search(/[[{]/);
  if (start < 0) throw new Error('the AI did not answer with JSON');
  for (let end = s.length; end > start; end--) {
    const c = s[end - 1];
    if (c !== '}' && c !== ']') continue;
    try { return JSON.parse(s.slice(start, end)); } catch {}
  }
  throw new Error('the AI answer was not valid JSON');
}

function demoAnswer(prompt) {
  if (/lesson/i.test(prompt)) return '# Demo lesson\n\n1. Open the app.\n2. Do the thing you showed me.\n3. Check it worked.';
  return JSON.stringify({ action: 'keep', reason: 'demo brain' });
}

module.exports = { ask, askJson, parseJson, codexInstalled, codexCommand };
