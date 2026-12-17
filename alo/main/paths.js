'use strict';
// Where Alo keeps things. Packaged: the engine (brain + agent) sits in
// resources/engine. Development: ../engine (built by scripts) or the
// Freefall checkout next to this folder.
const path = require('path');
const fs = require('fs');
const electronApp = () => require('electron').app;

function engineDir() {
  if (electronApp().isPackaged) return path.join(process.resourcesPath, 'engine');
  return path.join(__dirname, '..', '..', 'engine');
}

function userDir(...parts) {
  const p = path.join(electronApp().getPath('userData'), ...parts);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  return p;
}

function ensureDir(p) {
  fs.mkdirSync(p, { recursive: true });
  return p;
}

module.exports = {
  engineDir,
  userDir,
  ensureDir,
  modelsDir: () => ensureDir(path.join(electronApp().getPath('userData'), 'models')),
  lessonsDir: () => ensureDir(path.join(electronApp().getPath('userData'), 'lessons')),
  emailDir: () => ensureDir(path.join(electronApp().getPath('userData'), 'email')),
  logsDir: () => ensureDir(path.join(electronApp().getPath('userData'), 'logs')),
  assets: (f) => path.join(__dirname, '..', 'assets', f),
  unpacked: (p) => p.replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep),
};
