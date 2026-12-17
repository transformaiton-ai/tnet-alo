'use strict';
// "Update to latest": Alo checks Transformaiton's GitHub releases for a newer
// Alo, downloads the installer, checks it against the release's SHA256SUMS,
// installs it silently over himself and starts again.
//
// Only the tnet-alo repo's own release files are downloaded, and only an
// installer whose checksum matches its release's SHA256SUMS.txt is run.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const REPO = 'transformaiton-ai/tnet-alo';
const API = `https://api.github.com/repos/${REPO}/releases?per_page=10`;
const ASSET_PREFIX = `https://github.com/${REPO}/releases/download/`;

/** "v0.1.2-test" or "0.1.2" -> [0,1,2]; null when it is not a version. */
function parseVersion(v) {
  const m = String(v || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)/);
  return m ? m.slice(1, 4).map(Number) : null;
}

/** >0 when a is newer than b. */
function compare(a, b) {
  const x = parseVersion(a), y = parseVersion(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

/** The newest published release (test builds included) and its files. */
function pickRelease(list) {
  const rels = (Array.isArray(list) ? list : []).filter((r) => r && !r.draft && parseVersion(r.tag_name));
  rels.sort((a, b) => compare(b.tag_name, a.tag_name));
  const r = rels[0];
  if (!r) return null;
  const assets = r.assets || [];
  const setup = assets.find((a) => /^Alo-Setup-.*-x64\.exe$/.test(a.name));
  const sums = assets.find((a) => a.name === 'SHA256SUMS.txt');
  if (!setup || !sums) return null;
  for (const a of [setup, sums]) {
    if (!String(a.browser_download_url || '').startsWith(ASSET_PREFIX)) return null;
  }
  return { tag: r.tag_name, version: parseVersion(r.tag_name).join('.'), setup, sums };
}

async function fetchJson(url, fetchImpl) {
  const r = await fetchImpl(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'Alo-updater' } });
  if (!r.ok) throw new Error(`GitHub said ${r.status}`);
  return r.json();
}

/** {newer, current, latest, release} or throws when GitHub can't be reached. */
async function check(current, fetchImpl) {
  const rel = pickRelease(await fetchJson(API, fetchImpl));
  if (!rel) return { newer: false, current, latest: null, release: null };
  return { newer: compare(rel.version, current) > 0, current, latest: rel.version, release: rel };
}

async function download(url, dest, fetchImpl, onProgress) {
  const r = await fetchImpl(url, { headers: { 'user-agent': 'Alo-updater' } });
  if (!r.ok || !r.body) throw new Error(`download failed (${r.status})`);
  const total = Number(r.headers.get('content-length')) || 0;
  const out = fs.createWriteStream(dest);
  const hash = crypto.createHash('sha256');
  let got = 0;
  const reader = r.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const buf = Buffer.from(value);
    hash.update(buf);
    got += buf.length;
    if (!out.write(buf)) await new Promise((res) => out.once('drain', res));
    if (onProgress) onProgress(got, total);
  }
  await new Promise((res, rej) => out.end((e) => (e ? rej(e) : res())));
  return hash.digest('hex');
}

/** Downloads the release's installer and checks it. Returns its path. */
async function fetchInstaller(release, fetchImpl, onProgress) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-update-'));
  const sumsText = await (await fetchImpl(release.sums.browser_download_url, { headers: { 'user-agent': 'Alo-updater' } })).text();
  const line = sumsText.split(/\r?\n/).find((l) => l.trim().endsWith(release.setup.name));
  const want = line && line.trim().split(/\s+/)[0].toLowerCase();
  if (!want || !/^[0-9a-f]{64}$/.test(want)) throw new Error('the new version has no checksum, so I did not install it');
  const dest = path.join(dir, release.setup.name);
  const got = await download(release.setup.browser_download_url, dest, fetchImpl, onProgress);
  if (got !== want) { fs.rmSync(dir, { recursive: true, force: true }); throw new Error('the download did not match its checksum, so I did not install it'); }
  return dest;
}

/**
 * Runs the installer silently over this copy of Alo, then starts Alo again.
 * A small detached cmd waits for the installer, so Alo can quit first.
 */
function installAndRestart(installer, { spawn, appExe, quit }) {
  const installDir = path.win32.dirname(appExe); // Windows only
  // /S = silent, /D = install over this same folder (must be last, unquoted).
  const script = path.join(path.dirname(installer), 'update.cmd');
  fs.writeFileSync(script, [
    '@echo off',
    'ping -n 3 127.0.0.1 >nul',
    `start "" /wait "${installer}" /S /D=${installDir}`,
    `start "" "${appExe}" --updated`,
    '',
  ].join('\r\n'));
  const child = spawn('cmd.exe', ['/d', '/c', script], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  quit();
}

module.exports = { parseVersion, compare, pickRelease, check, fetchInstaller, installAndRestart, REPO };
