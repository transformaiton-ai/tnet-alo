'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const u = require('../main/updater');

const base = 'https://github.com/transformaiton-ai/tnet-alo/releases/download';
const rel = (tag, extra = {}) => ({
  tag_name: tag, draft: false,
  assets: [
    { name: `Alo-Setup-${tag.replace(/^v|-.*$/g, '')}-x64.exe`, browser_download_url: `${base}/${tag}/Alo-Setup-x64.exe` },
    { name: 'SHA256SUMS.txt', browser_download_url: `${base}/${tag}/SHA256SUMS.txt` },
  ],
  ...extra,
});

test('versions compare by number, test builds included', () => {
  assert.ok(u.compare('v0.1.10-test', '0.1.9') > 0);
  assert.equal(u.compare('v0.1.1-test', '0.1.1'), 0);
  assert.ok(u.compare('0.1.1', 'v0.2.0') < 0);
});

test('picks the newest non-draft release from our own repo', () => {
  const r = u.pickRelease([rel('v0.1.1-test'), rel('v0.1.3-test', { draft: true }), rel('v0.1.2-test')]);
  assert.equal(r.version, '0.1.2');
  const evil = rel('v9.9.9');
  evil.assets[0].browser_download_url = 'https://example.com/Alo-Setup-x64.exe';
  assert.equal(u.pickRelease([evil]), null);
});

test('check says newer only when GitHub has a higher version', async () => {
  const fetchImpl = async () => ({ ok: true, json: async () => [rel('v0.1.2-test')] });
  assert.equal((await u.check('0.1.1', fetchImpl)).newer, true);
  assert.equal((await u.check('0.1.2', fetchImpl)).newer, false);
});

test('installer is kept only when its checksum matches', async () => {
  const body = Buffer.from('pretend installer');
  const sum = crypto.createHash('sha256').update(body).digest('hex');
  const r = u.pickRelease([rel('v0.1.2-test')]);
  const mk = (sums) => async (url) => url.endsWith('SHA256SUMS.txt')
    ? { ok: true, text: async () => sums }
    : { ok: true, headers: new Map([['content-length', String(body.length)]]), body: new Blob([body]).stream() };
  const file = await u.fetchInstaller(r, mk(`${sum}  ${r.setup.name}\n`));
  assert.deepEqual(fs.readFileSync(file), body);
  await assert.rejects(u.fetchInstaller(r, mk(`${'0'.repeat(64)}  ${r.setup.name}\n`)), /checksum/);
});

test('installs silently into the same folder, then starts Alo again', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-upd-'));
  const installer = path.join(dir, 'Alo-Setup-0.1.2-x64.exe');
  let spawned = null, quit = false;
  u.installAndRestart(installer, {
    spawn: (cmd, args) => { spawned = { cmd, args }; return { unref() {} }; },
    appExe: 'C:\\Users\\me\\AppData\\Local\\Programs\\Alo\\Alo.exe',
    quit: () => { quit = true; },
  });
  const script = fs.readFileSync(path.join(dir, 'update.cmd'), 'utf8');
  assert.match(script, /\/S \/D=C:\\Users\\me\\AppData\\Local\\Programs\\Alo\r\n/);
  assert.match(script, /Alo\.exe" --updated/);
  assert.equal(spawned.cmd, 'cmd.exe');
  assert.ok(quit);
});
