'use strict';
// Alo: the app around the Freefall engine. It owns Alo's window (the living
// character), the panel (setup, settings, lessons, email rules), the voice
// process, the brain and the Windows agent, and decides what each thing the
// person says means.
const { app, BrowserWindow, ipcMain, Menu, Tray, screen, globalShortcut, desktopCapturer, shell, utilityProcess, nativeImage, clipboard, net } = require('electron');
const path = require('path');
const fs = require('fs');

const paths = require('./paths');
const settingsStore = require('./settings');
const { Brain } = require('./brain');
const { Agent } = require('./agent');
const appsMod = require('./apps');
const models = require('./models');
const router = require('./router');
const lessons = require('./lessons');
const { EmailCare, loadReport } = require('./email-care');
const { line } = require('./lines');
const ai = require('./ai');

const FAKE = process.argv.includes('--fake');
const VERSION = app.getVersion();
if (process.env.ALO_USER_DIR) app.setPath('userData', process.env.ALO_USER_DIR);

if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('net.transformaiton.alo');

// One bad event must never put an error box in front of the person: log it,
// and keep Alo alive. Settings > Copy report carries the log.
process.on('uncaughtException', (e) => { try { log('UNCAUGHT', e && e.stack || e); } catch {} });
process.on('unhandledRejection', (e) => { try { log('UNHANDLED', e && e.stack || e); } catch {} });

// ---------------------------------------------------------------- logging
let logStream = null;
function log(...a) {
  const lineText = `[${new Date().toISOString()}] ${a.join(' ')}`;
  try {
    if (!logStream) {
      const f = path.join(paths.logsDir(), 'alo.log');
      if (fs.existsSync(f) && fs.statSync(f).size > 5 << 20) fs.renameSync(f, f + '.old');
      logStream = fs.createWriteStream(f, { flags: 'a' });
    }
    logStream.write(lineText + '\n');
  } catch {}
  if (!app.isPackaged) console.log(lineText);
}

// ---------------------------------------------------------------- state
let overlay = null;
let panel = null;
let tray = null;
let brain = null;
let agent = null;
let voice = null;
let voiceReady = false;
let apps = [];
let busy = false;          // a task is running
let lastSay = '';
let pendingConfirm = null; // {id, summary}
let sleeping = false;
let lastActivity = Date.now();
let engineError = null;
const S = () => settingsStore.load();

const trainer = new lessons.Trainer({
  capture: captureScreen,
  onNews: (n) => {
    if (n.type === 'step') toOverlay('training', { on: true, steps: n.n });
    if (n.type === 'limit') say('That is ten minutes, boss. Say "that is how I do it" to finish.');
    if (n.type === 'error') say(n.message);
  },
});

const emailCare = new EmailCare({
  getSettings: S,
  getKeys: () => settingsStore.readKeys(),
  onNews: (n) => {
    if (n.type === 'error') log('email care:', n.message);
    if (n.type === 'mail') { log('email care:', n.item.action, n.item.subject || ''); toPanel('email-news', n.item); }
  },
});

// ---------------------------------------------------------------- windows
const OW = 400, OH = 460;

function defaultPosition() {
  const wa = screen.getPrimaryDisplay().workArea;
  return { x: wa.x + wa.width - OW - 12, y: wa.y + wa.height - OH };
}

function createOverlay() {
  const pos = S().position || defaultPosition();
  overlay = new BrowserWindow({
    x: pos.x, y: pos.y, width: OW, height: OH,
    transparent: true, frame: false, resizable: false, skipTaskbar: true, hasShadow: false,
    alwaysOnTop: true, focusable: true, show: false, backgroundColor: '#00000000',
    webPreferences: { preload: path.join(__dirname, '..', 'preload', 'overlay.js'), contextIsolation: true, sandbox: false },
  });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true);
  // Alo never shows up in the screenshots the AI sees, so it never clicks Alo.
  overlay.setContentProtection(true);
  overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.loadFile(path.join(__dirname, '..', 'renderer', 'overlay.html'));
  overlay.once('ready-to-show', () => overlay.showInactive());
  overlay.on('closed', () => { overlay = null; });
}

function openPanel(section = 'home') {
  if (panel) {
    panel.webContents.send('section', section);
    panel.show();
    panel.focus();
    keepAloOnTop();
    return;
  }
  panel = new BrowserWindow({
    width: 960, height: 700, minWidth: 760, minHeight: 560, title: 'Alo', show: false,
    icon: paths.assets('icon.png'), backgroundColor: '#070c17', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, '..', 'preload', 'panel.js'), contextIsolation: true, sandbox: false },
  });
  panel.setMenu(null);
  panel.loadFile(path.join(__dirname, '..', 'renderer', 'panel.html'), { hash: section });
  panel.once('ready-to-show', () => { panel.show(); keepAloOnTop(); });
  panel.on('focus', keepAloOnTop);
  panel.on('closed', () => { panel = null; });
}

// Alo always floats above every window, the panel included.
function keepAloOnTop() {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.moveTop();
}

function toOverlay(ch, data) { if (overlay && !overlay.isDestroyed()) overlay.webContents.send(ch, data); }
function toPanel(ch, data) { if (panel && !panel.isDestroyed()) panel.webContents.send(ch, data); }

function mood(m, extra = {}) { toOverlay('mood', { mood: m, ...extra }); }

// ---------------------------------------------------------------- speaking
let speakId = 0;
function say(text, { speak = true, keep = false, spoken = null } = {}) {
  if (!text) return;
  lastSay = spoken || text;
  log('alo says:', spoken || text);
  toOverlay('say', { text, keep });
  toPanel('say', { text });
  if (speak && S().voiceOn && voiceReady) {
    const id = ++speakId;
    const words = (spoken || text).slice(0, 400);
    voiceMute(true, 3000 + words.length * 90);
    voiceSend({ type: 'speak', text: words, id });
  }
}

// ---------------------------------------------------------------- engine
async function startEngine() {
  engineError = null;
  stopEngine();
  try {
    apps = await appsMod.discover();
    log(`apps found: ${apps.length}`);
  } catch (e) { log('apps:', e.message); }
  const s = S();
  if (!s.onboarded) return;
  if (process.platform === 'win32' && s.brain === 'chatgpt' && !FAKE) {
    engineError = "The ChatGPT plan does not work on Windows yet. Right-click me, open Settings, go to Set up and pick My Claude plan.";
    log('engine:', engineError);
    mood('error');
    say(engineError, { speak: false, keep: true });
    startVoice();
    return;
  }
  try {
    brain = new Brain({ settings: FAKE ? { ...s, brain: 'demo' } : s, keys: settingsStore.readKeys(), onLog: (l) => log(l) });
    await brain.start();
    agent = new Agent({ brainUrl: brain.url(), fake: FAKE });
    agent.on('event', onAgentEvent);
    const me = agent;
    agent.on('exit', (code) => {
      log('agent exited', code);
      if (agent !== me) return;
      agent = null;
      if (busy) { busy = false; setWorking(false); mood('error'); say(`${line('error')} My hands stopped; I am restarting them.`, { speak: false }); }
      setTimeout(() => { if (!agent && S().onboarded) startEngine(); }, 2000);
    });
    agent.send({ cmd: 'apps', apps: apps.map((a) => ({ name: a.name, id: a.id })) });
    mood('idle');
  } catch (e) {
    engineError = e.message;
    log('engine:', e.message);
    mood('error');
    say(`I cannot start my brain: ${e.message}`, { speak: false, keep: true });
  }
  startVoice();
}

function stopEngine() {
  try { agent && agent.quit(); } catch {}
  agent = null;
  try { brain && brain.stop(); } catch {}
  brain = null;
}

// The voice process (wake word, hearing, Alo's voice). Each process gets its
// own handlers, so a process that was replaced and exits late can never knock
// out the one that took its place (the v0.1.0-test crash).
let voiceRestarts = 0;
let unmuteTimer = null;
function voiceSend(msg) {
  if (!voice || !voiceReady) return false;
  try { voice.postMessage(msg); return true; } catch (e) { log('voice send:', e.message); return false; }
}
function voiceMute(on, ms = 0) {
  clearTimeout(unmuteTimer);
  if (!voice) return;
  try { voice.postMessage({ type: 'mute', on }); } catch {}
  // Never stay deaf: if the speech never finishes playing, listen again anyway.
  if (on) unmuteTimer = setTimeout(() => voiceMute(false), Math.max(4000, ms));
}

function startVoice() {
  if (voice) { const old = voice; voice = null; voiceReady = false; try { old.kill(); } catch {} }
  const s = S();
  const need = ['vad', 'hearing'].concat(s.wake === 'hey-alo' ? ['wake'] : []);
  if (!need.every((m) => models.installed(m))) { log('voice: models missing'); toOverlay('voice', { ready: false }); toPanel('voice-state', { ready: false, why: 'models' }); return; }
  const proc = utilityProcess.fork(path.join(__dirname, 'voice-worker.js'), [], { serviceName: 'Alo voice', stdio: 'pipe' });
  voice = proc;
  const tag = (d) => String(d).split(/\r?\n/).filter(Boolean).forEach((l) => log('voice:', l));
  if (proc.stdout) proc.stdout.on('data', tag);
  if (proc.stderr) proc.stderr.on('data', tag);
  proc.on('message', (m) => { if (voice === proc) onVoice(m); });
  proc.on('exit', (c) => {
    log('voice exited', c);
    if (voice !== proc) return; // an old process: someone already replaced it
    voice = null; voiceReady = false;
    toOverlay('voice', { ready: false });
    toPanel('voice-state', { ready: false, why: 'exited' });
    if (voiceRestarts < 3) { voiceRestarts += 1; setTimeout(() => { if (!voice) startVoice(); }, 1500 * voiceRestarts); }
    else say("My ears stopped working, boss. Open Settings and press Copy report so Transformaiton can fix it.", { speak: false, keep: true });
  });
  proc.postMessage({
    type: 'init',
    models: {
      wake: models.where('wake'), vad: models.where('vad'), hearing: models.where('hearing'),
      voice: models.installed('voice') ? models.where('voice') : null,
    },
    settings: { wake: s.wake, language: s.language, voiceId: s.voiceId, voiceSpeed: s.voiceSpeed },
  });
}

function onVoice(m) {
  switch (m.type) {
    case 'ready':
      voiceReady = true;
      voiceRestarts = 0;
      if (S().onboarded) setTimeout(greet, 500);
      log('voice ready', JSON.stringify(m.info || {}));
      toOverlay('voice', { ready: true, wake: S().wake });
      toPanel('voice-state', { ready: true, info: m.info || {} });
      break;
    case 'level': toOverlay('level', m.rms); toPanel('level', m.rms); break;
    case 'burst': log('voice burst:', JSON.stringify(m.text), m.wake ? '(wake)' : '(not for me)'); break;
    case 'wake':
      log('wake:', m.keyword);
      wakeUp();
      if (!busy) { mood('listening'); }
      break;
    case 'listening': mood('listening'); break;
    case 'heard': onHeard(m.text, m.reason); break;
    case 'speech':
      if (m.forTest) {
        // Test sound plays in the Sound & mic page, through the speaker picked there.
        toPanel('test-sound', { ok: Boolean(m.samples && m.samples.length), samples: m.samples, sampleRate: m.sampleRate, error: m.error || null });
        break;
      }
      if (m.samples && m.samples.length) toOverlay('audio', { samples: m.samples, sampleRate: m.sampleRate, id: m.id });
      else voiceMute(false);
      break;
    case 'transcript': log('test mic heard:', JSON.stringify(m.text)); toPanel('test-mic', { text: m.text, wake: m.wake, seconds: m.seconds, error: m.error || null }); break;
    case 'error':
      log('voice error:', m.message);
      voiceMute(false);
      if (m.forTest) toPanel('test-sound', { ok: false, error: m.message });
      break;
  }
}

let greeted = false;
function greet() {
  if (greeted) return;
  greeted = true;
  mood('hello');
  say(line('hello'));
}

function wakeUp() {
  lastActivity = Date.now();
  if (sleeping) { sleeping = false; mood('idle'); }
}

function onHeard(text, reason) {
  log('heard:', JSON.stringify(text), reason);
  if (trainer.on && text) trainer.said(text);
  if (!text) {
    if (reason === 'command' && !busy) { say(line('hello')); voiceSend({ type: 'listen', reason: 'command' }); }
    else if (!busy) mood('idle');
    return;
  }
  handle(text, 'voice');
}

// ---------------------------------------------------------------- what was said
async function handle(text, source) {
  wakeUp();
  const c = router.classify(text);
  log('request:', source, c.kind, JSON.stringify(text));
  toOverlay('heard', { text });
  toPanel('heard', { text, source });
  if (pendingConfirm && (c.kind === 'yes' || c.kind === 'no')) return answerConfirm(c.kind === 'yes');
  switch (c.kind) {
    case 'empty': return;
    case 'stop': return stopAll();
    case 'yes': case 'no': return say(c.kind === 'yes' ? 'Yes to what, boss?' : 'Okay, nothing to cancel.');
    case 'hello': mood('hello'); return say(line('hello'));
    case 'sleep': return goSleep();
    case 'joke': mood('celebrate'); return say(line('joke'));
    case 'dance': mood('dance'); return say(line('dance'));
    case 'fart': mood('fart'); return say(line('fart'));
    case 'train-start': return trainStart(c.name);
    case 'train-end': return trainEnd(c.name);
    case 'email-on': return emailOn();
    case 'email-off': return emailOff();
    default: return runTask(c.text || text);
  }
}

function modeNow() {
  const s = S();
  if (FAKE || s.brain === 'demo') return { mode: 'dry-run', app: null }; // the pretend brain only plans
  if (s.howAloWorks === 'watch') return { mode: 'dry-run', app: null };
  if (s.howAloWorks === 'quiet' && s.quietApp) return { mode: 'background', app: s.quietApp };
  if (s.howAloWorks === 'do-it' && s.driveConsent) return { mode: 'drive', app: null };
  return { mode: 'dry-run', app: null };
}

function runTask(text) {
  if (trainer.on) { trainer.said(text); return; }
  if (!agent || !brain) { say(engineError ? `My brain is not running: ${engineError}` : 'Finish setting me up first, boss.', { keep: true }); openPanel(engineError ? 'settings' : 'setup'); return; }
  if (busy) { say('Still on the last one, boss. Say stop to cancel it.'); return; }
  const lesson = lessons.match(text);
  const m = modeNow();
  const full = lessons.withLesson(text, lesson);
  busy = true;
  mood('thinking');
  say(lesson ? `${line('onIt')} I will do it the way you showed me.` : line('onIt'));
  if (m.mode === 'drive') setWorking(true);
  log('task:', m.mode, m.app || '', lesson ? `lesson ${lesson.id}` : '', JSON.stringify(text));
  agent.send({ cmd: 'task', text: full, mode: m.mode, app: m.app, owner: brain.proof() });
  if (m.mode === 'dry-run' && S().howAloWorks !== 'watch') say('I am in Watch only mode until you allow me to use the mouse and keyboard in Settings.', { speak: false });
}

function setWorking(on) {
  // While Alo drives the mouse, its window lets every click through, so it can
  // never get in the way. Esc twice or Ctrl+Alt+S still stop it.
  if (!overlay) return;
  if (on) overlay.setIgnoreMouseEvents(true);
  else overlay.setIgnoreMouseEvents(true, { forward: true });
  toOverlay('working', { on });
}

function onAgentEvent(e) {
  if (e.ev !== 'log') log('agent:', JSON.stringify(e));
  switch (e.ev) {
    case 'label':
      if (e.label === 'Thinking') mood('thinking');
      else if (e.label === 'Working') mood('working');
      else if (e.label === 'Waiting for you') mood('asking');
      break;
    case 'say': say(e.text); break;
    case 'confirm':
      pendingConfirm = { id: e.id, summary: e.summary };
      setWorking(false);
      mood('asking');
      toOverlay('confirm', { id: e.id, summary: e.summary, countdown: e.countdown_s });
      say(line('ask'), { spoken: `${line('ask')} ${plainSummary(e.summary)}` });
      setTimeout(() => voiceSend({ type: 'listen', reason: 'yesno' }), 2500);
      break;
    case 'task':
      if (e.state === 'done') finishTask(true);
      else if (e.state === 'stopped') finishTask(false);
      break;
    case 'stopped':
      busy = false; pendingConfirm = null; setWorking(false);
      mood('idle'); toOverlay('confirm', null);
      say(line('stopped'));
      break;
    case 'error':
      log('agent error:', e.code, e.message);
      if (busy) { busy = false; setWorking(false); mood('error'); say(`${line('error')} ${friendly(e.message)}`, { keep: true }); }
      break;
    case 'fatal':
      engineError = e.message; mood('error'); say(`I cannot work on this PC yet: ${e.message}`, { keep: true });
      break;
  }
}

function finishTask(ok) {
  busy = false;
  pendingConfirm = null;
  setWorking(false);
  toOverlay('confirm', null);
  mood(ok ? 'celebrate' : 'idle');
  say(ok ? line('done') : 'I stopped that task, boss.');
}

function plainSummary(s) {
  return String(s || '').replace(/^press /, 'press ').replace(/ \(the focused element is unknown\)/, '');
}

function friendly(msg) {
  const m = String(msg || '');
  if (/cannot reach the brain|brain closed/.test(m)) return 'I lost my brain for a second. Try again.';
  if (/no visible window/.test(m)) return 'I cannot see that app. Open it first.';
  const model = m.match(/^Model call failed \([^)]*\): (.+)$/s);
  if (model) return model[1].slice(0, 240);
  if (/^Model call failed/.test(m)) return 'My brain did not answer. Open Settings, Set up, and test your brain.';
  return m.slice(0, 240);
}

function answerConfirm(yes) {
  if (!pendingConfirm || !agent) return;
  log('confirm', pendingConfirm.id, yes ? 'YES' : 'NO');
  agent.send({ cmd: 'confirm', id: pendingConfirm.id, approved: Boolean(yes) });
  pendingConfirm = null;
  toOverlay('confirm', null);
  if (yes) { mood('working'); if (modeNow().mode === 'drive') setWorking(true); say('Doing it.', { speak: false }); }
  else say('Okay, I will not do that.');
}

function stopAll() {
  log('STOP');
  if (agent) agent.stop();
  busy = false;
  pendingConfirm = null;
  setWorking(false);
  toOverlay('confirm', null);
  if (trainer.on) { trainer.cancel(); toOverlay('training', { on: false }); }
  mood('idle');
  say(line('stopped'));
}

function goSleep() {
  sleeping = true;
  mood('sleeping');
  say(line('sleep'));
}

// ---------------------------------------------------------------- Train Alo
async function captureScreen(point) {
  const d = point ? screen.getDisplayNearestPoint(point) : screen.getPrimaryDisplay();
  const scale = Math.min(1, 1600 / (d.size.width * d.scaleFactor));
  const size = { width: Math.round(d.size.width * d.scaleFactor * scale), height: Math.round(d.size.height * d.scaleFactor * scale) };
  const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: size });
  const src = sources.find((s) => String(s.display_id) === String(d.id)) || sources[0];
  if (!src) return null;
  // uiohook reports physical pixels; the picture is scaled by `scale`.
  return {
    jpeg: src.thumbnail.toJPEG(72), width: size.width, height: size.height,
    origin: { x: d.bounds.x * d.scaleFactor, y: d.bounds.y * d.scaleFactor },
    scale,
  };
}

function trainStart(name) {
  if (busy) return say('Let me finish this task first, boss.');
  trainer.start(name);
  mood('watching');
  toOverlay('training', { on: true, steps: 0, name });
  say(line('trainStart'));
}

async function trainEnd(name) {
  if (!trainer.on) return say('I was not watching, boss. Hold me for 1 second and pick Train Alo.');
  toOverlay('training', { on: false });
  mood('thinking');
  say('Writing it down...', { speak: false });
  try {
    const r = await trainer.finish(name, S(), settingsStore.readKeys());
    mood('celebrate');
    say(`${line('trainDone')} I saved "${r.title}". Next time just ask.`);
    openPanel('lessons');
  } catch (e) {
    mood('error');
    say(`I could not save that lesson: ${e.message}`, { keep: true });
  }
}

// ---------------------------------------------------------------- email care
function emailOn() {
  try {
    emailCare.start();
    mood('celebrate');
    say(line('emailOn'));
    toOverlay('email', { on: true });
  } catch (e) {
    say(e.message, { keep: true });
    openPanel('email');
  }
}

function emailOff() {
  if (!emailCare.on) return say('I was not watching your emails, boss.');
  const report = emailCare.stop();
  toOverlay('email', { on: false });
  const n = (k) => report.items.filter((i) => i.action === k).length;
  const drafts = report.items.filter((i) => i.status === 'needs-yes' && i.draftId).length;
  say(`${line('emailBack')} ${report.items.length} new emails: ${n('move')} moved, ${n('delete')} in Deleted Items, ${drafts} replies waiting for your yes.`);
  openPanel('email');
}

// ---------------------------------------------------------------- menus
function contextMenu() {
  const s = S();
  const set = (patch) => { settingsStore.save(patch); toPanel('settings', S()); };
  return Menu.buildFromTemplate([
    { label: 'Ask Alo...', click: () => toOverlay('ask', true) },
    { label: 'Stop now  (Esc twice)', click: stopAll },
    { type: 'separator' },
    { label: 'How Alo works', submenu: [
      { label: 'Watch only (shows what it would do)', type: 'radio', checked: s.howAloWorks === 'watch', click: () => set({ howAloWorks: 'watch' }) },
      { label: 'Do it for me (uses your mouse)', type: 'radio', checked: s.howAloWorks === 'do-it', click: () => { if (!S().driveConsent) openPanel('setup'); else set({ howAloWorks: 'do-it' }); } },
      { label: 'Do it quietly in one app...', type: 'radio', checked: s.howAloWorks === 'quiet', click: () => openPanel('settings') },
    ] },
    { label: 'Where Alo works', submenu: [
      { label: 'This screen', type: 'radio', checked: true },
      { label: 'Monitor 2 (Side Desk) — coming in 0.2', enabled: false },
    ] },
    { label: 'Listening', submenu: [
      { label: 'Hey Alo', type: 'radio', checked: s.wake === 'hey-alo', click: () => { set({ wake: 'hey-alo' }); startVoice(); } },
      { label: 'Only when I click Alo or press Ctrl+Alt+A', type: 'radio', checked: s.wake === 'push-to-talk', click: () => { set({ wake: 'push-to-talk' }); startVoice(); } },
      { label: 'Mic off', type: 'radio', checked: s.wake === 'off', click: () => { set({ wake: 'off' }); startVoice(); } },
    ] },
    { label: "Alo's voice", type: 'checkbox', checked: s.voiceOn, click: (i) => set({ voiceOn: i.checked }) },
    { type: 'separator' },
    { label: 'Train Alo', click: () => trainStart('') },
    { label: emailCare.on ? "I'm back (stop email care)" : 'Take care of my emails', click: () => (emailCare.on ? emailOff() : emailOn()) },
    { label: 'My apps', click: () => openPanel('apps') },
    { label: 'What Alo learned', click: () => openPanel('lessons') },
    { label: 'Email rules', click: () => openPanel('email') },
    { type: 'separator' },
    { label: 'Stay put', type: 'checkbox', checked: !s.wander, click: (i) => set({ wander: !i.checked }) },
    { label: 'Go to sleep', click: goSleep },
    { label: 'Settings', click: () => openPanel('settings') },
    { label: 'Update to latest', click: () => updateToLatest({ auto: false }) },
    { label: 'Help', click: () => shell.openExternal('https://www.transformaiton.net/tools') },
    { label: 'transformaiton.net', click: () => shell.openExternal('https://www.transformaiton.net') },
    { label: 'Quit Alo', click: () => app.quit() },
  ]);
}

function createTray() {
  tray = new Tray(nativeImage.createFromPath(paths.assets('icon.png')).resize({ width: 16, height: 16 }));
  tray.setToolTip('Alo');
  tray.on('click', () => { if (overlay) overlay.showInactive(); });
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show Alo', click: () => overlay && overlay.showInactive() },
    { label: 'Stop now', click: stopAll },
    { label: 'Settings', click: () => openPanel('settings') },
    { label: 'Update to latest', click: () => updateToLatest({ auto: false }) },
    { label: 'Quit Alo', click: () => app.quit() },
  ]));
}

// ---------------------------------------------------------------- living
let wanderTimer = null;
function scheduleWander() {
  clearTimeout(wanderTimer);
  wanderTimer = setTimeout(() => { wander(); scheduleWander(); }, 25000 + Math.random() * 45000);
}

function wander() {
  const s = S();
  if (!overlay || busy || sleeping || pendingConfirm || trainer.on) return;
  if (Date.now() - lastActivity > 15 * 60000) return goSleep();
  if (s.sillyStuff && Math.random() < 0.25) {
    const gag = ['dance', 'yawn', 'fart', 'wave'][Math.floor(Math.random() * 4)];
    return mood(gag, { quiet: true });
  }
  if (!s.wander) return;
  const [x, y] = overlay.getPosition();
  const wa = screen.getDisplayNearestPoint({ x, y }).workArea;
  const dx = (Math.random() < 0.5 ? -1 : 1) * (80 + Math.random() * 220);
  const tx = Math.max(wa.x, Math.min(wa.x + wa.width - OW, x + dx));
  toOverlay('walk', { dir: tx < x ? 'left' : 'right' });
  const steps = 60;
  let i = 0;
  const t = setInterval(() => {
    if (!overlay || busy) return clearInterval(t);
    i++;
    overlay.setPosition(Math.round(x + (tx - x) * (i / steps)), y);
    if (i >= steps) { clearInterval(t); toOverlay('walk', null); settingsStore.save({ position: { x: tx, y } }); }
  }, 30);
}

let eyesTimer = null;
function followCursor() {
  clearInterval(eyesTimer);
  eyesTimer = setInterval(() => {
    if (!overlay) return;
    const p = screen.getCursorScreenPoint();
    const [x, y] = overlay.getPosition();
    toOverlay('cursor', { dx: p.x - (x + OW - 110), dy: p.y - (y + OH - 150) });
  }, 120);
}

// ---------------------------------------------------------------- IPC
ipcMain.on('overlay:hover', (_e, on) => {
  if (!overlay || busy && modeNow().mode === 'drive') return;
  overlay.setIgnoreMouseEvents(!on, { forward: true });
});
ipcMain.on('overlay:drag', (_e, { dx, dy }) => {
  if (!overlay) return;
  const [x, y] = overlay.getPosition();
  overlay.setPosition(Math.round(x + dx), Math.round(y + dy));
});
ipcMain.on('overlay:drag-end', () => {
  if (!overlay) return;
  const [x, y] = overlay.getPosition();
  settingsStore.save({ position: { x, y } });
});
ipcMain.on('overlay:context', () => { wakeUp(); contextMenu().popup({ window: overlay }); });
ipcMain.on('overlay:click', () => {
  wakeUp();
  if (voiceReady && S().wake !== 'off' && voiceSend({ type: 'listen', reason: 'command' })) mood('listening');
  else toOverlay('ask', true);
});
ipcMain.on('overlay:power', (_e, id) => {
  wakeUp();
  const actions = {
    train: () => trainStart(''), email: () => (emailCare.on ? emailOff() : emailOn()), stop: stopAll,
    watch: () => { settingsStore.save({ howAloWorks: 'watch' }); say('Watch only. I will show you, not touch.'); },
    doit: () => { if (!S().driveConsent) openPanel('setup'); else { settingsStore.save({ howAloWorks: 'do-it' }); say('Do it mode. I will use the mouse when you ask.'); } },
    dance: () => handle('dance', 'menu'), sleep: goSleep, settings: () => openPanel('settings'), lessons: () => openPanel('lessons'),
    trainEnd: () => trainEnd(''),
  };
  (actions[id] || (() => {}))();
});
ipcMain.on('overlay:ask', (_e, text) => handle(String(text || ''), 'typed'));
ipcMain.on('overlay:confirm', (_e, yes) => answerConfirm(yes));
ipcMain.on('overlay:stop', stopAll);
ipcMain.on('overlay:mic', (_e, samples) => { voiceSend({ type: 'audio', samples }); });
ipcMain.on('overlay:audio-done', () => voiceMute(false));
ipcMain.handle('overlay:state', () => ({ voiceReady, wake: S().wake, onboarded: S().onboarded, version: VERSION, fake: FAKE, micId: S().micId, speakerId: S().speakerId }));

ipcMain.handle('panel:get', () => ({
  settings: S(), version: VERSION, fake: FAKE, platform: process.platform,
  keys: Object.fromEntries(['openai', 'anthropic', 'gemini', 'openrouter'].map((k) => [k, settingsStore.hasKey(k)])),
  models: models.status(), apps, lessons: lessons.list(), email: { on: emailCare.on, report: loadReport() },
  engine: { running: Boolean(agent && brain), error: engineError }, codex: ai.codexInstalled(),
  claude: Boolean(require('./claude').findClaude()),
}));
ipcMain.handle('panel:save', async (_e, patch) => {
  const before = S();
  const s = settingsStore.save(patch || {});
  const restart = ['brain', 'model', 'claudeModel', 'language'].some((k) => k in patch && patch[k] !== before[k]) || ('onboarded' in patch && patch.onboarded && !before.onboarded);
  if (restart) await startEngine();
  if (['wake', 'language', 'voiceId', 'voiceSpeed'].some((k) => k in patch)) voiceSend({ type: 'settings', settings: { wake: s.wake, language: s.language, voiceId: s.voiceId, voiceSpeed: s.voiceSpeed } });
  if ('micId' in patch) toOverlay('mic-device', s.micId || '');
  if ('speakerId' in patch) toOverlay('speaker-device', s.speakerId || '');
  if ('wake' in patch && patch.wake !== before.wake) startVoice();
  return s;
});
ipcMain.handle('panel:set-key', async (_e, { vendor, value }) => { settingsStore.setKey(vendor, value); if (S().onboarded) await startEngine(); return true; });
ipcMain.handle('panel:models', async () => {
  try {
    await models.ensureAll((p) => toPanel('models-progress', p));
    startVoice();
    return { ok: true };
  } catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('panel:claude-check', async (_e, model) => require('./claude').checkClaude(model || 'haiku'));
ipcMain.handle('panel:restart', async () => { await startEngine(); return { running: Boolean(agent && brain), error: engineError }; });
ipcMain.handle('panel:lesson-delete', (_e, id) => { lessons.remove(id); return lessons.list(); });
ipcMain.handle('panel:lesson-save', (_e, { id, text }) => { lessons.save(id, text); return lessons.list(); });
ipcMain.handle('panel:email-send', async (_e, ids) => {
  const sent = await emailCare.sendDrafts(ids || []);
  return { sent: sent.length, report: loadReport() };
});
ipcMain.handle('panel:email-test', async () => require('./outlook').call({ op: 'ping' }));
ipcMain.handle('panel:try', (_e, text) => { handle(String(text || ''), 'panel'); return true; });
ipcMain.handle('panel:open', (_e, what) => {
  if (what === 'logs') return shell.openPath(paths.logsDir());
  if (what === 'lessons') return shell.openPath(paths.lessonsDir());
  if (what === 'codex') return shell.openExternal('https://developers.openai.com/codex/cli');
  if (what === 'node') return shell.openExternal('https://nodejs.org/en/download');
  if (what === 'claude') return shell.openExternal('https://code.claude.com/docs/en/setup');
  if (what === 'claude-plans') return shell.openExternal('https://claude.com/pricing');
  if (what === 'tools') return shell.openExternal('https://www.transformaiton.net/tools');
  if (what === 'site') return shell.openExternal('https://www.transformaiton.net');
  if (what === 'repo') return shell.openExternal('https://github.com/transformaiton-ai/tnet-alo');
  return null;
});
function voiceStatus() {
  if (voiceReady) return { ready: true };
  const st = models.status();
  const missing = Object.values(st).filter((m) => !m.ready).map((m) => m.label);
  if (missing.length) return { ready: false, error: `Download my voice first (Set up, step 2). Missing: ${missing.join(', ')}.` };
  if (S().wake === 'off') return { ready: false, error: 'The mic is off. Turn Listening on in Settings.' };
  return { ready: false, error: 'My ears are starting or stopped. Wait 10 seconds and try again; if it keeps failing, press Copy report in Settings.' };
}
ipcMain.handle('panel:voice-state', () => voiceStatus());
ipcMain.handle('panel:test-sound', () => {
  const st = voiceStatus();
  if (!st.ready) { if (!voice) startVoice(); return st; }
  voiceSend({ type: 'speak', text: "Hi boss! It's Alo. If you can hear me, my voice works.", id: `test-${Date.now()}`, forTest: true });
  return { ready: true, pending: true };
});
ipcMain.handle('panel:test-mic', (_e, samples) => {
  const st = voiceStatus();
  if (!st.ready) { if (!voice) startVoice(); return st; }
  voiceSend({ type: 'transcribe', samples });
  return { ready: true, pending: true };
});
ipcMain.handle('panel:copy-report', () => {
  let tail = '';
  try { tail = fs.readFileSync(path.join(paths.logsDir(), 'alo.log'), 'utf8').split('\n').slice(-200).join('\n'); } catch {}
  const s = { ...S(), emailRules: `${(S().emailRules || []).length} rules` };
  clipboard.writeText(`Alo ${VERSION} on ${process.platform} ${process.getSystemVersion()}\nsettings: ${JSON.stringify(s)}\nmodels: ${JSON.stringify(models.status())}\n\n${tail}`);
  return true;
});

// ---------------------------------------------------------------- update to latest
// On every start Alo looks for a newer release on GitHub. If there is one he
// says so, downloads it, checks its checksum, installs it over himself and
// starts again. Settings > About has an "Update to latest" button too.
const updater = require('./updater');
let updating = false;
const UPDATE_LINE = 'I need to update myself. Transformaiton has released a new version. I will be right back.';
const UPDATE_SPOKEN = 'I need to update myself. Transformation has released a new version. I will be right back.';
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));

async function updateToLatest({ auto = false } = {}) {
  if (updating) return { state: 'updating' };
  if (!app.isPackaged || process.platform !== 'win32') return { state: 'dev', current: VERSION, message: 'Updates work in the installed Alo on Windows.' };
  let info;
  try { info = await updater.check(VERSION, (u, o) => net.fetch(u, o)); } catch (e) {
    log('update check:', e.message);
    return { state: 'error', current: VERSION, message: `I could not reach GitHub to check for updates (${e.message}).` };
  }
  toPanel('update', { state: 'checked', current: VERSION, latest: info.latest, newer: info.newer });
  if (!info.newer) {
    log(`update: ${VERSION} is the newest (latest ${info.latest || 'none'})`);
    if (!auto) say(`I'm the newest Alo already, version ${VERSION}.`);
    return { state: 'latest', current: VERSION, latest: info.latest };
  }
  // Never in the middle of a job: wait until Alo is free.
  for (let i = 0; i < 120 && (busy || pendingConfirm || trainer.on); i++) await sleepMs(5000);
  updating = true;
  log(`update: ${VERSION} -> ${info.latest} (${info.release.tag})`);
  if (auto) for (let i = 0; i < 30 && !voiceReady; i++) await sleepMs(1000); // so he can say it out loud
  wakeUp();
  mood('working');
  say(UPDATE_LINE, { spoken: UPDATE_SPOKEN, keep: true });
  try {
    let last = 0;
    const file = await updater.fetchInstaller(info.release, (u, o) => net.fetch(u, o), (got, total) => {
      const pct = total ? Math.floor((got / total) * 100) : 0;
      if (pct >= last + 5) { last = pct; toPanel('update', { state: 'downloading', pct, latest: info.latest }); }
    });
    toPanel('update', { state: 'installing', latest: info.latest });
    await sleepMs(4000); // let him finish the sentence
    let writable = true;
    try { const t = path.join(path.dirname(process.execPath), '.alo-write-test'); fs.writeFileSync(t, ''); fs.rmSync(t); } catch { writable = false; }
    if (!writable) {
      // Installed for all users (Program Files): Windows must ask for permission, so run the normal installer.
      log('update: install folder is not writable, opening the installer');
      say('Windows needs your OK to update me. Click Yes, then Next until it finishes.', { keep: true });
      shell.openPath(file);
      updating = false;
      return { state: 'installer-opened', latest: info.latest };
    }
    updater.installAndRestart(file, {
      spawn: require('child_process').spawn,
      appExe: process.execPath,
      quit: () => { stopEngine(); try { voice && voice.kill(); } catch {} setTimeout(() => app.quit(), 300); },
    });
    return { state: 'restarting', latest: info.latest };
  } catch (e) {
    updating = false;
    log('update failed:', e.message);
    mood('error');
    say(`The update did not work: ${e.message}. I will keep using this version.`, { keep: true });
    return { state: 'error', current: VERSION, message: e.message };
  }
}

ipcMain.handle('panel:update', () => updateToLatest({ auto: false }));

// ---------------------------------------------------------------- lifecycle
// Test hook for the screenshot and video scripts (never set in the installed app).
if (process.env.ALO_TEST === '1') global.aloTest = { onAgentEvent: (e) => onAgentEvent(e), say: (t) => say(t), mood: (m) => mood(m), handle: (t) => handle(t, 'typed') };

const SMOKE = process.argv.indexOf('--smoke-test');

app.whenReady().then(async () => {
  if (SMOKE >= 0) {
    const out = process.argv[SMOKE + 1] || path.join(paths.logsDir(), 'smoke.json');
    const windows = () => new Promise((resolve, reject) => {
      createOverlay();
      openPanel('setup');
      let n = 0;
      const done = () => { if (++n === 2) resolve('ok'); };
      overlay.webContents.once('did-finish-load', done);
      panel.webContents.once('did-finish-load', done);
      overlay.webContents.once('did-fail-load', (_e, c, d) => reject(new Error(`overlay ${d}`)));
      setTimeout(() => reject(new Error('windows did not load in 20 s')), 20000);
    });
    const ok = await require('./smoke').run({ windows, out, withVoice: process.argv.includes('--with-voice') }).catch(() => false);
    app.exit(ok ? 0 : 1);
    return;
  }
  log(`Alo ${VERSION} starting${FAKE ? ' (fake)' : ''}`);
  createOverlay();
  createTray();
  scheduleWander();
  followCursor();
  globalShortcut.register('Control+Alt+A', () => ipcMain.emit('overlay:click'));
  globalShortcut.register('Control+Alt+S', stopAll);
  if (!S().onboarded) openPanel('setup');
  await startEngine();
  // Say hello once the voice is up (it takes a few seconds to load), or after 25 s without it.
  if (process.argv.includes('--updated')) { greeted = true; setTimeout(() => { mood('celebrate'); say(`I'm back, boss. Now I'm version ${VERSION}.`); }, voiceReady ? 1500 : 20000); }
  else if (S().onboarded) setTimeout(greet, voiceReady ? 1500 : 25000);
  if (!FAKE) setTimeout(() => updateToLatest({ auto: true }).catch((e) => log('update:', e.message)), 8000);
});

app.on('second-instance', () => { if (overlay) overlay.showInactive(); openPanel('home'); });
app.on('window-all-closed', (e) => e.preventDefault && e.preventDefault());
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  try { emailCare.stop(); } catch {}
  try { trainer.cancel(); } catch {}
  stopEngine();
  try { voice && voice.kill(); } catch {}
});
