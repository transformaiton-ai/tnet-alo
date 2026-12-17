'use strict';
// The Windows agent (Rust, from Freefall): one JSON object per line on stdin
// and stdout. It captures the screen, reads app controls, acts, and hands
// every confirmation back here so Alo can ask the person.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const paths = require('./paths');

function agentPath() {
  const exe = process.platform === 'win32' ? 'alo-agent.exe' : 'alo-agent';
  const packaged = path.join(paths.engineDir(), 'bin', exe);
  if (fs.existsSync(packaged)) return packaged;
  for (const p of ['release', 'debug']) {
    const dev = path.join(__dirname, '..', '..', 'clients', 'target', p, exe);
    if (fs.existsSync(dev)) return dev;
  }
  throw new Error('the Windows agent is missing: reinstall Alo');
}

class Agent extends EventEmitter {
  constructor({ brainUrl, fake }) {
    super();
    const args = ['--brain', brainUrl];
    if (fake) args.push('--fake');
    this.proc = spawn(agentPath(), args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let buf = '';
    this.proc.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        try { this.emit('event', JSON.parse(line)); } catch { this.emit('event', { ev: 'log', line }); }
      }
    });
    this.proc.stderr.on('data', (d) => this.emit('event', { ev: 'log', line: String(d).trim() }));
    this.proc.on('exit', (code) => this.emit('exit', code));
  }

  send(obj) {
    if (!this.proc || this.proc.exitCode !== null) return false;
    this.proc.stdin.write(JSON.stringify(obj) + '\n');
    return true;
  }

  stop() { this.send({ cmd: 'stop' }); }

  quit() {
    this.send({ cmd: 'quit' });
    setTimeout(() => { try { this.proc.kill(); } catch {} }, 1500);
  }
}

module.exports = { Agent, agentPath };
