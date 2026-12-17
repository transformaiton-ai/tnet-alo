'use strict';
// Alo's local voice models: downloaded once from the sherpa-onnx releases,
// checked against a pinned SHA-256, unpacked with Windows' own tar.exe, then
// trimmed to the files Alo uses. After that, voice works with no network.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');
const paths = require('./paths');

const BASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download';

// name -> what to fetch. `keep` lists the files Alo loads (the rest is deleted).
const MODELS = {
  wake: {
    label: 'Hey Alo wake word', mb: 18,
    url: `${BASE}/kws-models/sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01.tar.bz2`,
    sha256: 'f170013b4716e41b62b9bfd809687c207cef798ef9bc6534d524e17af9b6561a',
    dir: 'sherpa-onnx-kws-zipformer-gigaspeech-3.3M-2024-01-01',
    keep: ['encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx', 'decoder-epoch-12-avg-2-chunk-16-left-64.onnx',
      'joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx', 'tokens.txt', 'bpe.model', 'README.md'],
  },
  vad: {
    label: 'Voice detector', mb: 1,
    url: `${BASE}/asr-models/silero_vad.onnx`,
    sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',
    file: 'silero_vad.onnx',
  },
  hearing: {
    label: 'Speech to text (Whisper base)', mb: 208,
    url: `${BASE}/asr-models/sherpa-onnx-whisper-base.tar.bz2`,
    sha256: '911b2083efd7c0dca2ac3b358b75222660dc09fb716d64fbfc417ba6c99ff3de',
    dir: 'sherpa-onnx-whisper-base',
    keep: ['base-encoder.int8.onnx', 'base-decoder.int8.onnx', 'base-tokens.txt'],
  },
  voice: {
    label: "Alo's voice (Kokoro)", mb: 148,
    url: `${BASE}/tts-models/kokoro-int8-multi-lang-v1_1.tar.bz2`,
    sha256: '259c9c8bc906d6078e4e0570421885dabb68b539c2f970fcbb890a58eeaf3e9c',
    dir: 'kokoro-int8-multi-lang-v1_1',
    keep: ['model.int8.onnx', 'voices.bin', 'tokens.txt', 'lexicon-us-en.txt', 'lexicon-gb-en.txt', 'espeak-ng-data', 'LICENSE'],
  },
};

function where(name) {
  const m = MODELS[name];
  return path.join(paths.modelsDir(), m.dir || m.file);
}

function installed(name) {
  const m = MODELS[name];
  const p = where(name);
  if (!fs.existsSync(p)) return false;
  if (m.file) return true;
  return m.keep.filter((f) => !f.endsWith('.md') && f !== 'LICENSE').every((f) => fs.existsSync(path.join(p, f)));
}

function status() {
  return Object.fromEntries(Object.entries(MODELS).map(([k, m]) => [k, { label: m.label, mb: m.mb, ready: installed(k) }]));
}

async function download(url, dest, sha256, onBytes) {
  const { net } = require('electron');
  const res = await net.fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`download failed: HTTP ${res.status}`);
  const hash = crypto.createHash('sha256');
  const out = fs.createWriteStream(dest);
  const reader = res.body.getReader();
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    hash.update(value);
    got += value.length;
    if (!out.write(Buffer.from(value))) await new Promise((r) => out.once('drain', r));
    onBytes(got);
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
  const actual = hash.digest('hex');
  if (actual !== sha256) {
    fs.rmSync(dest, { force: true });
    throw new Error(`the download did not match its checksum (${actual.slice(0, 12)}...), so Alo deleted it`);
  }
}

function untar(archive, into) {
  return new Promise((resolve, reject) => {
    // tar.exe ships with Windows 10 (1803) and later and reads .tar.bz2.
    execFile('tar', ['-xjf', archive, '-C', into], { windowsHide: true, timeout: 15 * 60000 }, (e) => (e ? reject(e) : resolve()));
  });
}

function prune(name) {
  const m = MODELS[name];
  if (!m.keep) return;
  const dir = where(name);
  for (const f of fs.readdirSync(dir)) {
    if (!m.keep.includes(f)) fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  }
}

/** Fetch every missing model. onProgress({name, label, got, totalMB}). */
async function ensureAll(onProgress, names = Object.keys(MODELS)) {
  for (const name of names) {
    if (installed(name)) continue;
    const m = MODELS[name];
    const dir = paths.modelsDir();
    const tmp = path.join(dir, `${name}.part`);
    await download(m.url, tmp, m.sha256, (got) => onProgress({ name, label: m.label, got, totalMB: m.mb }));
    if (m.file) {
      fs.renameSync(tmp, path.join(dir, m.file));
    } else {
      await untar(tmp, dir);
      fs.rmSync(tmp, { force: true });
      prune(name);
    }
    onProgress({ name, label: m.label, done: true });
  }
}

module.exports = { MODELS, where, installed, status, ensureAll };
