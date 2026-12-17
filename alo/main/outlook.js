'use strict';
// Talks to classic Outlook through outlook.ps1. One request per call.
const { execFile } = require('child_process');
const path = require('path');
const paths = require('./paths');

function call(req) {
  if (process.platform !== 'win32') return Promise.resolve({ ok: false, error: 'Outlook automation runs on Windows only' });
  const script = paths.unpacked(path.join(__dirname, 'outlook.ps1'));
  return new Promise((resolve) => {
    const child = execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, timeout: 120000, maxBuffer: 32 << 20 }, (err, out) => {
        if (err && !out) return resolve({ ok: false, error: err.message });
        try { resolve(JSON.parse(String(out).trim().split(/\r?\n/).pop())); } catch { resolve({ ok: false, error: 'Outlook gave an answer Alo could not read' }); }
      });
    child.stdin.end(JSON.stringify(req));
  });
}

module.exports = { call };
