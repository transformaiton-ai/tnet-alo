'use strict';
// The person's own Claude plan (Pro, Max, Team) through their own Claude Code.
// Same rules as the brain's claude-code provider: every tool off, no MCP
// servers, no settings files, an empty temp folder, and no API key in the
// environment, so the plan login is what pays and Claude only writes text.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const DROP_ENV = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SSE_PORT'];

function candidates() {
  const home = os.homedir();
  const win = process.platform === 'win32';
  const out = [path.join(home, '.local', 'bin', win ? 'claude.exe' : 'claude')];
  if (win) {
    if (process.env.LOCALAPPDATA) out.push(path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', 'claude.exe'));
    if (process.env.APPDATA) {
      const pkg = path.join(process.env.APPDATA, 'npm', 'node_modules', '@anthropic-ai', 'claude-code');
      out.push(path.join(pkg, 'bin', 'claude.exe'), path.join(pkg, 'claude.exe'));
    }
  } else {
    out.push(path.join(home, '.claude', 'local', 'claude'), '/opt/homebrew/bin/claude', '/usr/local/bin/claude');
  }
  return out;
}

function onPath() {
  const names = process.platform === 'win32' ? ['claude.exe'] : ['claude'];
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    for (const n of names) {
      const f = path.join(dir, n);
      try { if (dir && fs.statSync(f).isFile()) return f; } catch {}
    }
  }
  return null;
}

/** Full path to claude(.exe), or null when Claude Code is not installed. */
function findClaude() {
  if (process.env.FREEFALL_CLAUDE_BIN && fs.existsSync(process.env.FREEFALL_CLAUDE_BIN)) return process.env.FREEFALL_CLAUDE_BIN;
  for (const f of candidates()) { try { if (fs.statSync(f).isFile()) return f; } catch {} }
  return onPath();
}

function childEnv() {
  const env = { ...process.env, DISABLE_AUTOUPDATER: '1', DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' };
  for (const k of DROP_ENV) delete env[k];
  return env;
}

function plainError(text) {
  const t = String(text || '').toLowerCase();
  if (/login|log in|not logged|authenticat|api key|oauth/.test(t)) {
    return 'Claude Code is not signed in yet. Open PowerShell, type claude, press Enter and sign in with your Claude account.';
  }
  if (/usage limit|rate limit|limit reached/.test(t)) return "Your Claude plan's usage limit is reached for now. It resets later.";
  return `Claude Code said: ${String(text).slice(0, 300)}`;
}

/**
 * Ask Claude through the plan. images: JPEG file paths. Returns the text.
 * model: sonnet | opus | haiku | '' (the person's default).
 */
function askClaude(prompt, { images = [], model = '', system = '', timeoutMs = 180000 } = {}) {
  const claude = findClaude();
  if (!claude) return Promise.reject(new Error('Claude Code is not installed yet. See Set up, step 1.'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-claude-'));
  const sysFile = path.join(dir, 'system.txt');
  const setFile = path.join(dir, 'settings.json');
  fs.writeFileSync(sysFile, system || 'You are Alo, a helpful desktop assistant. Answer exactly what is asked.');
  fs.writeFileSync(setFile, JSON.stringify({ alwaysThinkingEnabled: false }));
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--tools', '', '--disallowedTools', 'mcp__*', '--strict-mcp-config',
    '--system-prompt-file', sysFile, '--settings', setFile, '--no-session-persistence',
    '--disable-slash-commands', '--setting-sources', '', '--max-turns', '1'];
  if (model) args.push('--model', model);
  const content = [
    ...images.map((f) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: fs.readFileSync(f).toString('base64') } })),
    { type: 'text', text: prompt },
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(claude, args, { cwd: dir, env: childEnv(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '', err = '', result = null, done = false;
    const finish = (fn, v) => {
      if (done) return; done = true;
      clearTimeout(timer);
      try { child.kill(); } catch {}
      fs.rmSync(dir, { recursive: true, force: true });
      fn(v);
    };
    const timer = setTimeout(() => finish(reject, new Error('Claude Code took too long to answer')), timeoutMs);
    child.on('error', (e) => finish(reject, new Error(`could not start Claude Code: ${e.message}`)));
    child.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let ev; try { ev = JSON.parse(line); } catch { continue; }
        if (ev && ev.type === 'result') result = ev;
      }
    });
    child.on('close', (code) => {
      if (result) {
        if (result.is_error || (result.subtype && result.subtype !== 'success')) return finish(reject, new Error(plainError(result.result || result.subtype)));
        return finish(resolve, String(result.result || '').trim());
      }
      finish(reject, new Error(err.trim() ? plainError(err.trim()) : `Claude Code stopped (exit ${code})`));
    });
    child.stdin.end(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
  });
}

/** Setup check: installed? signed in? A tiny real question proves both. */
async function checkClaude(model = 'haiku') {
  const bin = findClaude();
  if (!bin) return { installed: false, ok: false, message: 'Claude Code is not installed yet.' };
  try {
    const t = await askClaude('Reply with exactly: Alo is ready', { model, timeoutMs: 90000 });
    return { installed: true, ok: /ready/i.test(t), bin, message: /ready/i.test(t) ? 'Your Claude plan works.' : `Claude answered: ${t.slice(0, 120)}` };
  } catch (e) {
    return { installed: true, ok: false, bin, message: e.message };
  }
}

module.exports = { findClaude, askClaude, checkClaude, plainError };
