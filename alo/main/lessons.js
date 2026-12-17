'use strict';
// "Train Alo": you show Alo how you do something, and Alo writes it down as a
// lesson it follows next time.
//
// While training, Alo takes a picture of your screen after each click and
// after you stop typing, and keeps anything you say out loud. It never
// records which keys you press. Pictures and lessons stay on this PC, in your
// Alo folder; you can read and delete every lesson.
const fs = require('fs');
const path = require('path');
const paths = require('./paths');
const ai = require('./ai');

const MAX_STEPS = 40;
const MAX_MS = 10 * 60000;

const slug = (s) => String(s || 'lesson').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'lesson';

class Trainer {
  constructor({ capture, onNews }) {
    this.capture = capture;     // async (point) => {jpeg: Buffer, width, height, display}
    this.onNews = onNews || (() => {});
    this.session = null;
    this.hook = null;
  }

  get on() { return Boolean(this.session); }

  start(name) {
    if (this.session) return;
    const dir = paths.ensureDir(path.join(paths.lessonsDir(), `.recording-${Date.now()}`));
    this.session = { name: name || '', dir, steps: [], said: [], started: Date.now(), typing: null, lastShot: 0 };
    try {
      const { uIOhook } = require('uiohook-napi');
      this.hook = uIOhook;
      uIOhook.on('mousedown', this.onMouse = (e) => this.step('click', { x: e.x, y: e.y, button: e.button }));
      uIOhook.on('keydown', this.onKey = () => this.typed());
      uIOhook.start();
    } catch (e) {
      this.onNews({ type: 'error', message: `Alo cannot watch clicks on this PC: ${e.message}` });
    }
    this.limit = setTimeout(() => this.onNews({ type: 'limit' }), MAX_MS);
  }

  typed() {
    const s = this.session;
    if (!s) return;
    clearTimeout(s.typing);
    s.typing = setTimeout(() => this.step('typed', {}), 1200);
  }

  async step(kind, info) {
    const s = this.session;
    if (!s || s.steps.length >= MAX_STEPS) return;
    if (Date.now() - s.lastShot < 400) return;   // a double click is one step
    s.lastShot = Date.now();
    const n = s.steps.length + 1;
    const step = { n, kind, t: Date.now() - s.started, ...info };
    s.steps.push(step);
    try {
      // Wait a moment so the picture shows what the click did.
      await new Promise((r) => setTimeout(r, kind === 'click' ? 450 : 50));
      const shot = await this.capture(info.x !== undefined ? { x: info.x, y: info.y } : null);
      if (shot) {
        step.image = `step-${String(n).padStart(2, '0')}.jpg`;
        step.width = shot.width;
        step.height = shot.height;
        if (info.x !== undefined && shot.origin) { step.ix = info.x - shot.origin.x; step.iy = info.y - shot.origin.y; }
        fs.writeFileSync(path.join(s.dir, step.image), shot.jpeg);
      }
    } catch {}
    this.onNews({ type: 'step', n });
  }

  said(text) {
    if (this.session && text) this.session.said.push({ t: Date.now() - this.session.started, text });
  }

  cancel() {
    const s = this.stopHooks();
    if (s) fs.rmSync(s.dir, { recursive: true, force: true });
  }

  stopHooks() {
    const s = this.session;
    this.session = null;
    clearTimeout(this.limit);
    if (s) clearTimeout(s.typing);
    if (this.hook) {
      try { this.hook.off?.('mousedown', this.onMouse); this.hook.off?.('keydown', this.onKey); this.hook.stop(); } catch {}
      this.hook = null;
    }
    return s;
  }

  /** Stop and turn the recording into a lesson with the AI. */
  async finish(name, settings, keys) {
    const s = this.stopHooks();
    if (!s) throw new Error('Alo was not training');
    const title = (name || s.name || '').trim() || `lesson from ${new Date().toLocaleDateString()}`;
    if (!s.steps.length && !s.said.length) throw new Error('I did not see you click or type anything, so there is nothing to learn yet. Hold me for 3 seconds and pick Train Alo to try again.');
    const shots = s.steps.filter((x) => x.image);
    // Up to 12 pictures, spread over the whole recording.
    const pickN = Math.min(12, shots.length);
    const picked = Array.from({ length: pickN }, (_, i) => shots[Math.round(i * (shots.length - 1) / Math.max(1, pickN - 1))]);
    const lines = s.steps.map((x) => `Step ${x.n} at ${Math.round(x.t / 1000)}s: ${x.kind === 'click'
      ? `clicked${x.ix !== undefined ? ` at (${x.ix}, ${x.iy}) in picture ${x.image}` : ''}`
      : `typed something (see picture ${x.image || 'none'})`}`);
    const prompt = [
      `The person showed you how they "${title}" on their Windows PC. Write it down as a lesson you can follow next time.`,
      'You get the steps in order, pictures taken right after some steps, and what they said while showing you.',
      'Write Markdown with these parts:',
      '# <short name of the task>',
      'When to use it: one line.',
      'Steps: a numbered list of what to do, by what is on screen (app, menu, button names), not by pixel positions. Put things that change each time in [brackets], like [customer name].',
      'Ask first: list any step that sends, pays, deletes or posts, so you check with the person before doing it.',
      'Keep it short. Do not include passwords, card numbers or anything secret you can see in the pictures.',
      '',
      'STEPS:', ...lines,
      '',
      'WHAT THEY SAID:', ...(s.said.length ? s.said.map((x) => `- ${x.text}`) : ['(nothing)']),
    ].join('\n');
    let lesson;
    try {
      lesson = await ai.ask(settings, keys, prompt, picked.map((x) => path.join(s.dir, x.image)));
    } catch (e) {
      lesson = `# ${title}\n\nAlo could not write this lesson yet (${e.message}). The recording is kept, so you can try again from Settings.\n\n${lines.join('\n')}`;
    }
    const id = slug(title);
    const dest = path.join(paths.lessonsDir(), id);
    fs.rmSync(dest, { recursive: true, force: true });
    fs.renameSync(s.dir, dest);
    fs.writeFileSync(path.join(dest, 'lesson.md'), lesson.trim() + '\n');
    fs.writeFileSync(path.join(dest, 'meta.json'), JSON.stringify({ id, title, created: new Date().toISOString(), steps: s.steps, said: s.said }, null, 2));
    return { id, title, lesson };
  }
}

function list() {
  const dir = paths.lessonsDir();
  return fs.readdirSync(dir).filter((d) => !d.startsWith('.')).map((id) => {
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(dir, id, 'meta.json'), 'utf8'));
      return { id, title: meta.title, created: meta.created, lesson: fs.readFileSync(path.join(dir, id, 'lesson.md'), 'utf8') };
    } catch { return null; }
  }).filter(Boolean);
}

function remove(id) {
  const target = path.join(paths.lessonsDir(), slug(id));
  if (path.dirname(target) === paths.lessonsDir()) fs.rmSync(target, { recursive: true, force: true });
}

function save(id, text) {
  const target = path.join(paths.lessonsDir(), slug(id), 'lesson.md');
  if (fs.existsSync(target)) fs.writeFileSync(target, String(text));
}

const STOP = new Set(['a', 'an', 'the', 'my', 'to', 'for', 'and', 'of', 'in', 'on', 'it', 'this', 'that', 'please', 'with', 'how', 'i', 'me', 'do']);
const words = (t) => String(t || '').toLowerCase().match(/[a-z0-9]+/g)?.filter((w) => !STOP.has(w) && w.length > 1) || [];
const stem = (w) => w.replace(/(ing|es|s|ed)$/, '');

/** The lesson whose name best matches the request, if any fits well. */
function match(request, lessons = list()) {
  const req = new Set(words(request).map(stem));
  let best = null;
  for (const l of lessons) {
    const name = words(l.title).map(stem);
    if (!name.length) continue;
    const hit = name.filter((w) => req.has(w)).length / name.length;
    if (hit >= 0.6 && (!best || hit > best.score)) best = { ...l, score: hit };
  }
  return best;
}

function withLesson(task, lesson) {
  if (!lesson) return task;
  return `${task}\n\nThe person taught you how they do this. Follow their lesson "${lesson.title}":\n${lesson.lesson.slice(0, 4000)}`;
}

module.exports = { Trainer, list, remove, save, match, withLesson, slug };
