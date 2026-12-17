'use strict';
// Finds the apps installed on this PC (the Start menu list) so Alo can open
// them by name and say which ones it has skills for. Local only.
const { execFile } = require('child_process');
const path = require('path');
const paths = require('./paths');

// Apps Alo has a skill for today, matched by name.
const SKILLS = [
  { match: /outlook/i, skill: 'Email (Outlook): read, sort, draft replies' },
  { match: /chrome|edge|firefox|brave/i, skill: 'Browser: tabs, sites, forms' },
  { match: /blender/i, skill: 'Blender: build 3D scenes with Python scripts' },
  { match: /word|excel|powerpoint/i, skill: 'Office documents' },
  { match: /photoshop|after effects|premiere|illustrator/i, skill: 'Adobe app (screen control)' },
  { match: /quickbooks/i, skill: 'QuickBooks (screen control)' },
];

// System noise we never offer.
const HIDE = /uninstall|readme|help|documentation|release notes|website|manual|license/i;

function skillFor(name) {
  const s = SKILLS.find((k) => k.match.test(name));
  return s ? s.skill : null;
}

function parse(json) {
  let list = [];
  try { list = JSON.parse(String(json || '').replace(/^\uFEFF/, '').trim() || '[]'); } catch { return []; }
  if (!Array.isArray(list)) list = [list];
  return list
    .filter((a) => a && a.name && a.id && !HIDE.test(a.name))
    .map((a) => ({ name: String(a.name), id: String(a.id), skill: skillFor(String(a.name)) }));
}

function discover() {
  if (process.platform !== 'win32') {
    return Promise.resolve(parse(JSON.stringify([
      { name: 'Notepad', id: 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App' },
      { name: 'Outlook (classic)', id: 'Microsoft.Office.OUTLOOK.EXE.15' },
      { name: 'Google Chrome', id: 'Chrome' },
      { name: 'Blender', id: 'blender' },
    ])));
  }
  const script = paths.unpacked(path.join(__dirname, 'apps.ps1'));
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script],
      { windowsHide: true, timeout: 30000, maxBuffer: 8 << 20 }, (err, out) => resolve(err ? [] : parse(out)));
  });
}

module.exports = { discover, parse, skillFor };
