'use strict';
/* global alo */
// Alo's living window: the character, its moods, the speech bubble, the
// Yes/No sign, the long-press menu, the mic and Alo's voice.
const $ = (id) => document.getElementById(id);
const stage = $('stage'), aloEl = $('alo'), pose = $('pose'), face = $('face'), fx = $('fx');
const bubble = $('bubble'), textEl = $('text'), heardEl = $('heard');

const POSES = {
  idle: 'alo-blank.png', listening: 'alo-blank.png', asking: 'alo-blank.png', watching: 'alo-blank.png', error: 'alo-blank.png',
  yawn: 'alo-blank.png', fart: 'alo-blank.png', wave: 'alo-hello.png', hello: 'alo-hello.png',
  thinking: 'alo-thinking.png', working: 'alo-flying.png', celebrate: 'alo-celebrate.png', dance: 'alo-celebrate.png',
  sleeping: 'alo-sleeping.png', typing: 'alo-typing.png',
};
const DRAWN_FACE = new Set(['idle', 'listening', 'asking', 'watching', 'error', 'yawn', 'fart']);
const BACK_TO_IDLE = { hello: 4000, celebrate: 3500, dance: 4000, yawn: 2600, fart: 1800, wave: 3000, error: 4000 };

let currentMood = 'idle';
let moodTimer = null;
let fxTimer = null;

function setMood(m, quiet) {
  currentMood = m;
  clearTimeout(moodTimer);
  clearInterval(fxTimer);
  aloEl.className = `mood-${m}`;
  stage.classList.toggle('listening', m === 'listening');
  pose.src = `../assets/${POSES[m] || POSES.idle}`;
  face.style.display = DRAWN_FACE.has(m) ? '' : 'none';
  setEyes(m);
  if (m === 'sleeping') fxTimer = setInterval(() => puff('Z', 70 + Math.random() * 30, 140), 1400);
  if (m === 'thinking') fxTimer = setInterval(() => puff('•', 110, 150), 700);
  if (m === 'fart') { const c = document.createElement('div'); c.className = 'cloud'; fx.appendChild(c); setTimeout(() => c.remove(), 1700); }
  if (m === 'celebrate' || m === 'dance') for (let i = 0; i < 6; i++) setTimeout(() => puff(['✨', '🎉', '⭐'][i % 3], 20 + Math.random() * 120, 120), i * 180);
  if (BACK_TO_IDLE[m]) moodTimer = setTimeout(() => setMood('idle'), BACK_TO_IDLE[m]);
  if (quiet) return;
}

function puff(ch, x, y) {
  const s = document.createElement('span');
  s.className = 'fx';
  s.textContent = ch;
  s.style.left = `${x}px`;
  s.style.top = `${y - 120}px`;
  s.style.color = '#cfefff';
  fx.appendChild(s);
  setTimeout(() => s.remove(), 2500);
}

function setEyes(m) {
  const happy = m === 'yawn';
  ['eyeL', 'eyeR'].forEach((id) => $(id).classList.toggle('hidden', happy));
  ['happyL', 'happyR'].forEach((id) => $(id).classList.toggle('hidden', !happy));
  $('mouth').setAttribute('d', m === 'error' ? 'M200 318 q24 -16 48 0' : m === 'yawn' ? 'M212 300 a12 14 0 1 0 24 0 a12 14 0 1 0 -24 0' : 'M200 308 q24 18 48 0');
}

// Blinking and looking at your cursor: small things that make Alo feel alive.
function blinkLoop() {
  setTimeout(() => {
    if (DRAWN_FACE.has(currentMood)) {
      aloEl.classList.add('blink');
      setTimeout(() => aloEl.classList.remove('blink'), 130);
    }
    blinkLoop();
  }, 2200 + Math.random() * 4200);
}
blinkLoop();

alo.onCursor(({ dx, dy }) => {
  const d = Math.hypot(dx, dy) || 1;
  const k = Math.min(1, d / 600);
  $('eyes').style.transform = `translate(${(dx / d) * 14 * k}px, ${(dy / d) * 10 * k}px)`;
});

alo.onWalk((w) => {
  stage.classList.remove('walk-left', 'walk-right');
  if (w) stage.classList.add(`walk-${w.dir}`);
});

// ---------------------------------------------------------------- bubble
let bubbleTimer = null;
function showBubble(keep) {
  bubble.classList.remove('hidden');
  clearTimeout(bubbleTimer);
  if (!keep && !busyBubble()) bubbleTimer = setTimeout(hideBubbleIfIdle, 9000);
}
function busyBubble() {
  return ['confirm', 'working', 'training'].some((id) => !$(id).classList.contains('hidden')) || !$('ask').classList.contains('hidden');
}
function hideBubbleIfIdle() {
  if (busyBubble()) return;
  bubble.classList.add('hidden');
  heardEl.classList.add('hidden');
}

alo.onSay(({ text, keep }) => { textEl.textContent = text; showBubble(keep); });
alo.onHeard(({ text }) => { heardEl.textContent = `You: ${text}`; heardEl.classList.remove('hidden'); showBubble(); });
alo.onMood((m) => {
  setMood(m.mood, m.quiet);
  if (m.mood === 'thinking' || m.mood === 'working') $('stop').classList.remove('hidden');
  if (m.mood === 'idle' || m.mood === 'celebrate') $('stop').classList.add('hidden');
});

// ---------------------------------------------------------------- Yes / No
let countdownTimer = null;
alo.onConfirm((c) => {
  clearInterval(countdownTimer);
  if (!c) { $('confirm').classList.add('hidden'); showBubble(); return; }
  $('confirm-what').textContent = c.summary;
  $('confirm').classList.remove('hidden');
  let left = Math.round(c.countdown || 60);
  $('countdown').textContent = `(${left})`;
  countdownTimer = setInterval(() => {
    left--;
    $('countdown').textContent = `(${left})`;
    if (left <= 0) { clearInterval(countdownTimer); alo.confirm(false); }
  }, 1000);
  showBubble(true);
});
$('yes').onclick = () => { clearInterval(countdownTimer); alo.confirm(true); };
$('no').onclick = () => { clearInterval(countdownTimer); alo.confirm(false); };
$('stop').onclick = () => alo.stop();

alo.onWorking(({ on }) => { $('working').classList.toggle('hidden', !on); if (on) showBubble(true); else showBubble(); });
alo.onTraining((t) => {
  $('training').classList.toggle('hidden', !t.on);
  if (t.on) { $('steps').textContent = t.steps || 0; showBubble(true); } else showBubble();
});
$('train-done').onclick = () => alo.power('trainEnd');
$('train-cancel').onclick = () => alo.stop();
alo.onEmail(({ on }) => $('email-badge').classList.toggle('hidden', !on));

// ---------------------------------------------------------------- typing to Alo
alo.onAsk(() => {
  $('ask').classList.remove('hidden');
  showBubble(true);
  setTimeout(() => $('ask-input').focus(), 50);
});
$('ask').onsubmit = (e) => {
  e.preventDefault();
  const t = $('ask-input').value.trim();
  $('ask-input').value = '';
  $('ask').classList.add('hidden');
  if (t) alo.ask(t);
  showBubble();
};
$('ask-input').addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('ask').classList.add('hidden'); hideBubbleIfIdle(); } });

// ---------------------------------------------------------------- mouse: click, drag, hold, right-click
// Only Alo, the bubble and the menu catch the mouse; the rest of the window
// lets clicks through to whatever is behind it.
document.querySelectorAll('.interactive').forEach((el) => {
  el.addEventListener('mouseenter', () => alo.hover(true));
  el.addEventListener('mouseleave', () => alo.hover(false));
});

const HOLD_MS = 1000; // press and hold Alo this long for the power menu (keep overlay.css #ring in step)
let press = null;
stage.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  stage.setPointerCapture(e.pointerId);
  press = { x: e.screenX, y: e.screenY, moved: false, at: Date.now() };
  stage.classList.add('pressing');
  press.timer = setTimeout(() => {
    if (!press || press.moved) return;
    press.long = true;
    stage.classList.remove('pressing');
    $('power').classList.remove('hidden');
    $('power-email').innerHTML = emailOn ? '<i>&#127968;</i>I am back' : '<i>&#9993;&#65039;</i>Take care of my emails';
  }, HOLD_MS);
});
stage.addEventListener('pointermove', (e) => {
  if (!press) return;
  const dx = e.screenX - press.x, dy = e.screenY - press.y;
  if (!press.moved && Math.hypot(dx, dy) < 6) return;
  press.moved = true;
  stage.classList.remove('pressing');
  alo.drag(dx, dy);
  press.x = e.screenX;
  press.y = e.screenY;
});
stage.addEventListener('pointerup', () => {
  if (!press) return;
  clearTimeout(press.timer);
  stage.classList.remove('pressing');
  if (press.moved) alo.dragEnd();
  else if (!press.long) alo.click();
  press = null;
});
stage.addEventListener('contextmenu', (e) => { e.preventDefault(); alo.context(); });
let emailOn = false;
alo.onEmail(({ on }) => { emailOn = on; });

$('power').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  $('power').classList.add('hidden');
  alo.power(b.dataset.id);
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $('power').classList.add('hidden'); });
document.addEventListener('pointerdown', (e) => { if (!e.target.closest('#power') && !e.target.closest('#stage')) $('power').classList.add('hidden'); });

// ---------------------------------------------------------------- mic (16 kHz chunks to the voice process)
let micStarted = false;
let micId = '';
let speakerId = '';
let micNow = null; // { stream, ctx }
function stopMic() {
  if (micNow) { try { micNow.stream.getTracks().forEach((t) => t.stop()); micNow.ctx.close(); } catch {} }
  micNow = null;
  micStarted = false;
}
async function startMic() {
  if (micStarted) return;
  micStarted = true;
  try {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: micId ? { exact: micId } : undefined, channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch (e) {
      if (!micId) throw e; // the picked mic is gone: fall back to Windows' default
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    }
    const ctx = new AudioContext({ sampleRate: 16000 });
    micNow = { stream, ctx };
    const worklet = `class Chunker extends AudioWorkletProcessor {
      constructor(){ super(); this.buf = new Float32Array(1600); this.n = 0; }
      process(inputs){ const ch = inputs[0] && inputs[0][0]; if (!ch) return true;
        for (let i = 0; i < ch.length; i++) { this.buf[this.n++] = ch[i]; if (this.n === 1600) { this.port.postMessage(this.buf.slice(0)); this.n = 0; } }
        return true; } }
      registerProcessor('chunker', Chunker);`;
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([worklet], { type: 'application/javascript' })));
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'chunker');
    node.port.onmessage = (ev) => alo.mic(ev.data);
    src.connect(node);
    $('mic-off').classList.add('hidden');
  } catch (err) {
    micStarted = false;
    $('mic-off').classList.remove('hidden');
    $('mic-off').title = `No microphone: ${err.message}`;
  }
}

alo.onVoice((v) => {
  $('mic-off').classList.toggle('hidden', Boolean(v.ready));
  if (v.ready && v.wake !== 'off') startMic();
});
alo.onLevel(() => {});
alo.onSpeaker((id) => { speakerId = id || ''; if (playCtx && playCtx.setSinkId) playCtx.setSinkId(speakerId).catch(() => {}); });
alo.onMicDevice((id) => { micId = id || ''; if (micStarted) { stopMic(); startMic(); } });

// ---------------------------------------------------------------- Alo's voice
let playCtx = null;
alo.onAudio(({ samples, sampleRate }) => {
  if (!playCtx) {
    playCtx = new AudioContext();
    if (speakerId && playCtx.setSinkId) playCtx.setSinkId(speakerId).catch(() => {});
  }
  const data = samples instanceof Float32Array ? samples : new Float32Array(samples);
  const buf = playCtx.createBuffer(1, data.length, sampleRate);
  buf.copyToChannel(data, 0);
  const src = playCtx.createBufferSource();
  src.buffer = buf;
  src.connect(playCtx.destination);
  aloEl.classList.add('talking');
  src.onended = () => { aloEl.classList.remove('talking'); alo.audioDone(); };
  src.start();
});

// ---------------------------------------------------------------- start
alo.state().then((s) => {
  micId = s.micId || '';
  speakerId = s.speakerId || '';
  setMood('idle');
  if (s.voiceReady && s.wake !== 'off') startMic();
  else if (!s.voiceReady) $('mic-off').classList.remove('hidden');
});
