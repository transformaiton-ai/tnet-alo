'use strict';
// Starts Freefall's brain (the planner and safety gate) on a free loopback
// port, with a fresh owner token so only Alo's own agent gets a session.
const { spawn } = require('child_process');
const crypto = require('crypto');
const net = require('net');
const fs = require('fs');
const path = require('path');
const paths = require('./paths');

const KEY_ENV = {
  openai: 'OPENAI_API_KEY',
  anthropic: 'ANTHROPIC_API_KEY',
  gemini: 'GEMINI_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
};

function providerSpec(s) {
  const m = (s.model || '').trim();
  switch (s.brain) {
    case 'claude': return `claude-code:${(s.claudeModel || 'sonnet').trim()}`;
    case 'chatgpt': return m ? `chatgpt:${m}` : 'chatgpt:';
    case 'demo': return 'fake:demo';
    case 'openrouter':
    case 'anthropic':
    case 'openai':
    case 'gemini':
    case 'ollama':
      if (!m) throw new Error(`pick a model for ${s.brain} in Settings`);
      return `${s.brain}:${m}`;
    default: throw new Error(`unknown brain ${s.brain}`);
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function listening(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port }, () => { s.destroy(); resolve(true); });
    s.on('error', () => resolve(false));
  });
}

function pythonPath() {
  const engine = paths.engineDir();
  const packaged = path.join(engine, 'brain', 'python', process.platform === 'win32' ? 'python.exe' : 'python');
  if (fs.existsSync(packaged)) return packaged;
  // Development: the Freefall checkout's .venv next to the app folder.
  const dev = path.join(__dirname, '..', '..', '.venv', process.platform === 'win32' ? 'Scripts\\python.exe' : 'bin/python');
  if (fs.existsSync(dev)) return dev;
  throw new Error('the brain is missing: reinstall Alo');
}

class Brain {
  constructor({ settings, keys, onLog }) {
    this.settings = settings;
    this.keys = keys;
    this.onLog = onLog || (() => {});
    this.token = crypto.randomBytes(32).toString('hex');
    this.proc = null;
    this.port = null;
  }

  url() { return `ws://127.0.0.1:${this.port}/v1/session`; }

  /** A fresh owner proof for one session.create (the token is never sent). */
  proof() {
    const nonce = crypto.randomBytes(24).toString('hex');
    const proof = crypto.createHmac('sha256', this.token).update(`freefall owner app\n${nonce}`).digest('hex');
    return { nonce, proof };
  }

  async start() {
    const spec = providerSpec(this.settings);
    this.port = await freePort();
    const env = { ...process.env, FREEFALL_OWNER_TOKEN: this.token, PYTHONIOENCODING: 'utf-8' };
    for (const v of Object.values(KEY_ENV)) delete env[v];
    if (this.settings.brain === 'claude') {
      const bin = require('./claude').findClaude();
      if (bin) env.FREEFALL_CLAUDE_BIN = bin;
    }
    for (const [vendor, value] of Object.entries(this.keys || {})) {
      if (KEY_ENV[vendor] && value) env[KEY_ENV[vendor]] = value;
    }
    const args = ['-I', '-B', '-m', 'freefall.cli', 'serve', '--host', '127.0.0.1', '--port', String(this.port),
      '--provider', spec, '--decider', 'local'];
    if (this.settings.language && this.settings.language !== 'auto') args.push('--stt-language', this.settings.language);
    this.onLog(`brain: starting ${spec} on port ${this.port}`);
    this.proc = spawn(pythonPath(), args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    const log = (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => this.onLog(`brain: ${l}`));
    this.proc.stdout.on('data', log);
    this.proc.stderr.on('data', log);
    let exited = null;
    this.proc.on('exit', (code) => { exited = code; this.onLog(`brain: exited ${code}`); });
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      if (exited !== null) throw new Error(`the brain stopped (code ${exited}); see the log in Settings`);
      if (await listening(this.port)) return this;
      await new Promise((r) => setTimeout(r, 300));
    }
    throw new Error('the brain did not start within a minute');
  }

  stop() {
    if (this.proc && this.proc.exitCode === null) {
      try { this.proc.stdin.end(); } catch {}
      try { this.proc.kill(); } catch {}
    }
    this.proc = null;
  }
}

module.exports = { Brain, providerSpec, KEY_ENV };
