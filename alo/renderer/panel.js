'use strict';
/* global alo */
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
let state = null;

const MODEL_HINTS = {
  openrouter: 'anthropic/claude-haiku-5.5', anthropic: 'claude-haiku-5-5', openai: 'your model name', gemini: 'gemini-3.1-flash-lite',
};

function show(section) {
  document.querySelectorAll('section').forEach((s) => s.classList.toggle('on', s.id === section));
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('on', a.dataset.s === section));
  location.hash = section;
}
document.querySelectorAll('nav a').forEach((a) => (a.onclick = () => show(a.dataset.s)));
document.querySelectorAll('[data-open]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); alo.open(a.dataset.open); }));
alo.onSection(show);

let pickedKeep = false;
async function refresh() {
  state = await alo.get();
  const s = state.settings;
  $('ver').textContent = `v${state.version}${state.fake ? ' (fake)' : ''}`;
  $('ver2').textContent = state.version;
  const es = $('engine-state');
  if (!s.onboarded) { es.textContent = 'Not set up yet. Go to Set up.'; es.className = 'state bad'; }
  else if (state.engine.running) { es.textContent = `I'm awake and ready. Brain: ${brainName(s)}.`; es.className = 'state ok'; }
  else { es.textContent = `My brain is not running: ${state.engine.error || 'unknown problem'}`; es.className = 'state bad'; }
  $('engine-detail').textContent = state.engine.running ? 'Brain and agent are running.' : (state.engine.error || 'Not running.');
  // setup
  // Keep a choice the person just clicked but has not saved yet (Check / Test buttons refresh).
  const picked = (document.querySelector('input[name=brain]:checked') || {}).value;
  const brainChoice = pickedKeep && picked ? picked : ['claude', 'chatgpt', 'demo'].includes(s.brain) ? s.brain : 'key';
  pickedKeep = false;
  $('claude-model').value = s.claudeModel || 'sonnet';
  document.querySelectorAll('input[name=brain]').forEach((r) => (r.checked = r.value === brainChoice));
  brainBoxes();
  if (brainChoice === 'key') { $('key-vendor').value = s.brain; $('key-model').value = s.model || ''; }
  $('key-model').placeholder = MODEL_HINTS[$('key-vendor').value];
  $('language').value = s.language;
  $('drive-consent').checked = s.driveConsent;
  renderModels(state.models);
  // settings
  $('how').value = s.howAloWorks; $('quiet-app').value = s.quietApp || ''; $('wake').value = s.wake;
  $('voice-id').value = s.voiceId; $('voice-on').checked = s.voiceOn; $('wander').checked = s.wander; $('silly').checked = s.sillyStuff;
  $('drive-consent-2').checked = s.driveConsent;
  renderApps(); renderLessons(); renderRules(); renderReport();
  $('care-toggle').textContent = state.email.on ? "I'm back: stop email care" : 'Take care of my emails now';
  $('signature').value = s.emailSignature || ''; $('every').value = (s.emailCare && s.emailCare.everyMin) || 5;
}

function brainName(s) {
  if (s.brain === 'claude') return `your Claude plan (${s.claudeModel || 'sonnet'})`;
  return s.brain === 'chatgpt' ? 'your ChatGPT plan' : s.brain === 'demo' ? 'demo (pretend)' : `${s.brain} ${s.model}`;
}

// ---------------------------------------------------------------- setup
function brainBoxes() {
  const v = (document.querySelector('input[name=brain]:checked') || {}).value;
  $('codex-box').classList.toggle('hidden', v !== 'chatgpt');
  $('claude-box').classList.toggle('hidden', v !== 'claude');
  if (v === 'claude' && state) {
    $('claude-state').innerHTML = state.claude ? '<b class="ok">Claude Code is installed.</b> If you have not signed in yet, do steps 1, 4 and 5.' : '<b class="bad">Claude Code is not installed yet.</b> Five minutes, once:';
  }
  const winChatgpt = state && state.platform === 'win32';
  $('chatgpt-tag').textContent = winChatgpt ? 'not on Windows yet' : 'no API key';
  $('chatgpt-text').textContent = winChatgpt ? "Freefall's ChatGPT connection does not run on Windows yet. Pick My Claude plan or an API key for now." : 'Uses the free Codex app from OpenAI, signed in with your ChatGPT account.';
  $('chatgpt-choice').querySelector('input').disabled = Boolean(winChatgpt);
  $('key-box').classList.toggle('hidden', v !== 'key');
  if (v === 'chatgpt' && state) {
    const ok = state.codex;
    $('codex-state').innerHTML = ok ? '<b class="ok">Codex is installed.</b> If you have not signed in yet, do steps 2 and 4.' : '<b class="bad">Codex is not installed yet.</b> Five minutes, once:';
  }
}
document.querySelectorAll('input[name=brain]').forEach((r) => (r.onchange = brainBoxes));
$('codex-check').onclick = () => { pickedKeep = true; refresh(); };
$('claude-model').onchange = () => alo.save({ claudeModel: $('claude-model').value });
$('claude-check').onclick = async () => {
  const el = $('claude-check-state');
  el.textContent = 'Asking Claude a tiny question... (up to a minute)';
  $('claude-check').disabled = true;
  try {
    const r = await alo.claudeCheck('haiku');
    el.innerHTML = r.ok ? '<b class="ok">It works! Alo can think with your Claude plan.</b>' : `<b class="bad">Not yet:</b> ${esc(r.message)}`;
  } catch (e) { el.textContent = e.message; }
  $('claude-check').disabled = false;
  pickedKeep = true;
  refresh();
};
$('key-vendor').onchange = () => { $('key-model').placeholder = MODEL_HINTS[$('key-vendor').value]; };
$('key-save').onclick = async () => {
  const vendor = $('key-vendor').value, value = $('key-value').value.trim(), model = $('key-model').value.trim();
  if (!model) { $('key-state').textContent = 'Type the model name too.'; return; }
  try {
    if (value) await alo.setKey(vendor, value);
    await alo.save({ brain: vendor, model });
    $('key-value').value = '';
    $('key-state').textContent = 'Saved.';
    refresh();
  } catch (e) { $('key-state').textContent = e.message; }
};

function renderModels(m) {
  $('models-list').innerHTML = Object.entries(m).map(([k, v]) => `<div class="m" id="m-${k}"><span>${esc(v.label)} <span class="small">(${v.mb} MB)</span></span><span class="${v.ready ? 'ok' : 'small'}">${v.ready ? 'ready' : 'not yet'}</span></div><div class="bar hidden" id="bar-${k}"><i></i></div>`).join('');
  const all = Object.values(m).every((x) => x.ready);
  $('models-get').textContent = all ? 'Voice is ready' : 'Download my voice';
  $('models-get').disabled = all;
}
$('models-get').onclick = async () => {
  $('models-get').disabled = true;
  $('models-state').textContent = 'Downloading... keep this window open.';
  const r = await alo.models();
  $('models-state').textContent = r.ok ? 'Done! I can hear you now.' : `That did not work: ${r.error}`;
  refresh();
};
alo.onModels((p) => {
  const bar = $(`bar-${p.name}`);
  if (!bar) return;
  bar.classList.remove('hidden');
  bar.firstElementChild.style.width = p.done ? '100%' : `${Math.min(100, (p.got / (p.totalMB * 1e6)) * 100)}%`;
});
$('language').onchange = () => alo.save({ language: $('language').value });

$('finish').onclick = async () => {
  const v = (document.querySelector('input[name=brain]:checked') || {}).value;
  if (!v) { $('finish-state').textContent = 'Pick my brain in step 1 first.'; return; }
  const patch = { driveConsent: $('drive-consent').checked, language: $('language').value };
  if (v === 'claude') { patch.brain = 'claude'; patch.claudeModel = $('claude-model').value; }
  if (v === 'chatgpt') patch.brain = 'chatgpt';
  if (v === 'demo') patch.brain = 'demo';
  if (v === 'key' && !['openrouter', 'anthropic', 'openai', 'gemini'].includes(state.settings.brain)) {
    $('finish-state').textContent = 'Save your API key and model first.'; return;
  }
  patch.howAloWorks = patch.driveConsent ? 'do-it' : 'watch';
  patch.onboarded = true;
  $('finish-state').textContent = 'Waking up my brain...';
  await alo.save(patch);
  await refresh();
  $('finish-state').textContent = state.engine.running ? "I'm up! Say Hey Alo, or click me." : `Something is off: ${state.engine.error}`;
  if (state.engine.running) show('home');
};

// ---------------------------------------------------------------- home
$('try').onsubmit = (e) => { e.preventDefault(); const t = $('try-input').value.trim(); if (t) alo.tryTask(t); $('try-input').value = ''; };

// ---------------------------------------------------------------- apps
function renderApps() {
  const f = $('apps-filter').value.toLowerCase();
  const list = state.apps.filter((a) => a.name.toLowerCase().includes(f));
  list.sort((a, b) => (b.skill ? 1 : 0) - (a.skill ? 1 : 0) || a.name.localeCompare(b.name));
  $('apps-list').innerHTML = list.map((a) => `<div class="app">${esc(a.name)}${a.skill ? `<small>${esc(a.skill)}</small>` : ''}</div>`).join('') || '<p class="small">No apps found yet.</p>';
}
$('apps-filter').oninput = renderApps;

// ---------------------------------------------------------------- lessons
function renderLessons() {
  $('lessons-list').innerHTML = state.lessons.length ? state.lessons.map((l) => `
    <div class="lesson"><h3>${esc(l.title)}</h3><p class="small">Learned ${esc(new Date(l.created).toLocaleString())}</p>
    <textarea data-id="${esc(l.id)}">${esc(l.lesson)}</textarea>
    <button data-save="${esc(l.id)}">Save changes</button><button class="danger" data-del="${esc(l.id)}">Forget this</button></div>`).join('')
    : '<p class="small">Nothing yet. Teach me something!</p>';
  document.querySelectorAll('[data-del]').forEach((b) => (b.onclick = async () => { await alo.lessonDelete(b.dataset.del); refresh(); }));
  document.querySelectorAll('[data-save]').forEach((b) => (b.onclick = async () => {
    const t = document.querySelector(`textarea[data-id="${CSS.escape(b.dataset.save)}"]`).value;
    await alo.lessonSave(b.dataset.save, t); b.textContent = 'Saved'; setTimeout(() => (b.textContent = 'Save changes'), 1500);
  }));
}

// ---------------------------------------------------------------- email rules
const ACTIONS = [['reply', 'Write a reply (I ask before sending)'], ['move', 'Move to a folder'], ['delete', 'Delete (goes to Deleted Items)'], ['mark-read', 'Mark as read'], ['unsubscribe', 'Unsubscribe (I ask first)'], ['keep', 'Leave it alone']];
let rules = [];
function renderRules() {
  rules = (state.settings.emailRules || []).map((r) => ({ ...r }));
  if (!rules.length) rules = [
    { when: 'it is a newsletter or promotion I never open', do: 'move', folder: 'Newsletters' },
    { when: 'it is a receipt, invoice or order confirmation', do: 'move', folder: 'Receipts' },
    { when: 'someone asks for a quote or about my services', do: 'reply', howToReply: 'Thank them, say I am out today and will call them tomorrow morning.' },
  ];
  drawRules();
}
function drawRules() {
  $('rules').innerHTML = rules.map((r, i) => `<div class="rule">
    <label>When<input data-i="${i}" data-k="when" value="${esc(r.when)}"></label>
    <label>Do<select data-i="${i}" data-k="do">${ACTIONS.map(([v, t]) => `<option value="${v}"${r.do === v ? ' selected' : ''}>${t}</option>`).join('')}</select></label>
    <label>Folder<input data-i="${i}" data-k="folder" value="${esc(r.folder || '')}" placeholder="for Move"></label>
    <label>How to reply<input data-i="${i}" data-k="howToReply" value="${esc(r.howToReply || '')}" placeholder="for Reply"></label>
    <button class="ghost" data-rm="${i}">Remove</button></div>`).join('');
  $('rules').querySelectorAll('[data-k]').forEach((el) => (el.oninput = el.onchange = () => { rules[+el.dataset.i][el.dataset.k] = el.value; }));
  $('rules').querySelectorAll('[data-rm]').forEach((b) => (b.onclick = () => { rules.splice(+b.dataset.rm, 1); drawRules(); }));
}
$('rule-add').onclick = () => { rules.push({ when: '', do: 'move', folder: '' }); drawRules(); };
$('rules-save').onclick = async () => {
  const clean = rules.filter((r) => r.when.trim());
  await alo.save({ emailRules: clean, emailSignature: $('signature').value.trim(), emailCare: { ...(state.settings.emailCare || {}), everyMin: Number($('every').value) || 5 } });
  $('email-state').textContent = `Saved ${clean.length} rules.`;
  refresh();
};
$('outlook-test').onclick = async () => {
  $('email-state').textContent = 'Asking Outlook...';
  const r = await alo.emailTest();
  $('email-state').textContent = r.ok ? `Outlook works: ${r.account || ''} ${r.inbox || ''}` : `Outlook did not answer: ${r.error}`;
};
$('care-toggle').onclick = async () => {
  await $('rules-save').onclick();
  alo.tryTask(state.email.on ? "I'm back" : 'take care of my emails');
  setTimeout(refresh, 1500);
};

function renderReport() {
  const items = (state.email.report && state.email.report.items) || [];
  if (!items.length) { $('report').innerHTML = '<p class="small">Nothing yet.</p>'; $('send-drafts').classList.add('hidden'); return; }
  $('report').innerHTML = `<table><tr><th></th><th>From</th><th>Subject</th><th>What I did</th></tr>${items.map((it) => `
    <tr><td>${it.status === 'needs-yes' && it.draftId ? `<input type="checkbox" data-send="${esc(it.id)}">` : ''}</td>
    <td>${esc(it.fromName || it.from)}</td><td>${esc(it.subject)}</td>
    <td>${esc(doneText(it))}${it.reply ? `<div class="small">Reply: ${esc(it.reply.slice(0, 300))}</div>` : ''}</td></tr>`).join('')}</table>`;
  $('send-drafts').classList.toggle('hidden', !items.some((it) => it.status === 'needs-yes' && it.draftId));
}
function doneText(it) {
  if (it.status === 'sent') return 'Reply sent';
  return ({ move: `Moved to ${it.folder}`, delete: 'Deleted (in Deleted Items)', 'mark-read': 'Marked as read', reply: 'Reply saved in Drafts, waiting for your yes', unsubscribe: 'Wants to unsubscribe, waiting for your yes', keep: 'Left alone' })[it.action] || it.action;
}
$('send-drafts').onclick = async () => {
  const ids = [...document.querySelectorAll('[data-send]:checked')].map((c) => c.dataset.send);
  if (!ids.length) return;
  if (!confirm(`Send ${ids.length} replies now? They go out from your Outlook.`)) return;
  const r = await alo.emailSend(ids);
  $('email-state').textContent = `Sent ${r.sent} replies.`;
  refresh();
};
alo.onEmailNews(() => refresh());

// ---------------------------------------------------------------- settings
$('settings-save').onclick = async () => {
  await alo.save({
    howAloWorks: $('how').value, quietApp: $('quiet-app').value.trim(), wake: $('wake').value, voiceId: Number($('voice-id').value) || 6,
    voiceOn: $('voice-on').checked, wander: $('wander').checked, sillyStuff: $('silly').checked, driveConsent: $('drive-consent-2').checked,
  });
  $('settings-state').textContent = 'Saved.';
  refresh();
};
$('restart').onclick = async () => { $('engine-detail').textContent = 'Restarting...'; await alo.restart(); refresh(); };
$('copy-report').onclick = async () => { await alo.copyReport(); $('engine-detail').textContent = 'Copied. Paste it in your message to us.'; };
$('open-logs').onclick = () => alo.open('logs');

refresh().then(() => show((location.hash || '#home').slice(1)));

// ---------------------------------------------------------------- sound & mic
document.querySelectorAll('[data-goto]').forEach((a) => (a.onclick = (e) => { e.preventDefault(); show(a.dataset.goto); }));
let meter = null; // { stream, ctx }
async function listDevices() {
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    const fill = (sel, kind, current) => {
      const opts = devs.filter((d) => d.kind === kind && d.deviceId !== 'default' && d.deviceId !== 'communications');
      sel.innerHTML = '<option value="">Windows default</option>' + opts.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || `${kind === 'audioinput' ? 'Microphone' : 'Speaker'} ${i + 1}`)}</option>`).join('');
      sel.value = opts.some((d) => d.deviceId === current) ? current : '';
    };
    fill($('mic-pick'), 'audioinput', state.settings.micId);
    fill($('spk-pick'), 'audiooutput', state.settings.speakerId);
  } catch (e) { $('voice-status').textContent = `I can't list your sound devices: ${e.message}`; }
}
function micConstraints() {
  const id = $('mic-pick').value;
  return { audio: { deviceId: id ? { exact: id } : undefined, channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } };
}
async function startMeter() {
  stopMeter();
  try {
    const stream = await navigator.mediaDevices.getUserMedia(micConstraints());
    const ctx = new AudioContext();
    const an = ctx.createAnalyser();
    an.fftSize = 1024;
    ctx.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    meter = { stream, ctx, timer: setInterval(() => {
      an.getFloatTimeDomainData(buf);
      let sum = 0; for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      $('mic-level').style.width = `${Math.min(100, rms * 400)}%`;
    }, 80) };
    if (!$('mic-pick').options[1]) listDevices(); // labels appear once the mic is allowed
  } catch (e) {
    $('voice-status').textContent = `I can't open the microphone: ${e.message}. In Windows Settings > Privacy & security > Microphone, turn on "Let desktop apps access your microphone".`;
    $('voice-status').className = 'state bad';
  }
}
function stopMeter() {
  if (!meter) return;
  clearInterval(meter.timer);
  meter.stream.getTracks().forEach((t) => t.stop());
  meter.ctx.close();
  meter = null;
  $('mic-level').style.width = '0';
}
async function refreshVoiceStatus() {
  const st = await alo.voiceState();
  $('voice-status').textContent = st.ready ? 'My ears and voice are running.' : st.error;
  $('voice-status').className = st.ready ? 'state ok' : 'state bad';
  return st;
}
const origShow = show;
// eslint-disable-next-line no-global-assign
show = (section) => { origShow(section); if (section === 'sound') { refreshVoiceStatus(); listDevices().then(startMeter); } else stopMeter(); };
document.querySelectorAll('nav a').forEach((a) => (a.onclick = () => show(a.dataset.s)));
alo.onSection(show);
$('mic-pick').onchange = async () => { await alo.save({ micId: $('mic-pick').value }); startMeter(); };
$('spk-pick').onchange = () => alo.save({ speakerId: $('spk-pick').value });
alo.onVoiceState(() => { if (location.hash === '#sound') refreshVoiceStatus(); });

$('test-sound').onclick = async () => {
  $('test-sound-state').textContent = 'Getting my voice ready...';
  const r = await alo.testSound();
  if (!r.ready) $('test-sound-state').textContent = r.error;
};
alo.onTestSound(async (r) => {
  if (!r.ok) { $('test-sound-state').textContent = `I couldn't make a sound: ${r.error || 'unknown problem'}. Press Copy report in Settings and send it to us.`; return; }
  try {
    const ctx = new AudioContext();
    const spk = $('spk-pick').value;
    if (spk && ctx.setSinkId) await ctx.setSinkId(spk);
    const data = r.samples instanceof Float32Array ? r.samples : new Float32Array(r.samples);
    const buf = ctx.createBuffer(1, data.length, r.sampleRate);
    buf.copyToChannel(data, 0);
    const src = ctx.createBufferSource();
    src.buffer = buf; src.connect(ctx.destination); src.start();
    $('test-sound-state').textContent = `Playing ${(data.length / r.sampleRate).toFixed(1)} seconds of my voice. Did you hear "Hi boss! It's Alo"? If not, pick another speaker above and try again.`;
    src.onended = () => ctx.close();
  } catch (e) { $('test-sound-state').textContent = `Your speaker would not play: ${e.message}`; }
});

$('test-mic').onclick = async () => {
  const btn = $('test-mic');
  btn.disabled = true;
  $('test-mic-text').classList.add('hidden');
  try {
    const stream = await navigator.mediaDevices.getUserMedia(micConstraints());
    const ctx = new AudioContext({ sampleRate: 16000 });
    const worklet = `class Rec extends AudioWorkletProcessor { process(i){ const c = i[0] && i[0][0]; if (c) this.port.postMessage(c.slice(0)); return true; } } registerProcessor('rec', Rec);`;
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([worklet], { type: 'application/javascript' })));
    const node = new AudioWorkletNode(ctx, 'rec');
    const parts = [];
    node.port.onmessage = (ev) => parts.push(ev.data);
    ctx.createMediaStreamSource(stream).connect(node);
    for (let s = 5; s > 0; s--) { $('test-mic-state').textContent = `Talk now... ${s}`; await new Promise((r) => setTimeout(r, 1000)); }
    stream.getTracks().forEach((t) => t.stop());
    await ctx.close();
    const total = parts.reduce((n, p) => n + p.length, 0);
    const all = new Float32Array(total);
    let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
    let peak = 0; for (const v of all) peak = Math.max(peak, Math.abs(v));
    if (peak < 0.01) { $('test-mic-state').textContent = 'I got silence from this mic. Pick another microphone above, or check it is not muted.'; return; }
    $('test-mic-state').textContent = 'Listening to what you said...';
    const r = await alo.testMic(all);
    if (!r.ready) $('test-mic-state').textContent = r.error;
  } catch (e) {
    $('test-mic-state').textContent = `I can't open the microphone: ${e.message}`;
  } finally { btn.disabled = false; }
};
alo.onTestMic((r) => {
  if (r.error) { $('test-mic-state').textContent = `I couldn't understand the recording: ${r.error}`; return; }
  const t = (r.text || '').trim();
  $('test-mic-text').textContent = t ? `I heard: "${t}"` : 'I heard sound but no words. Speak a bit louder or closer to the mic.';
  $('test-mic-text').classList.remove('hidden');
  $('test-mic-state').textContent = r.wake ? 'I caught "Hey Alo" too, so the wake word works with this mic.' : (t ? 'I did not catch "Hey Alo" at the start. Try once more, a little slower, with "Hey Alo" first.' : '');
});
alo.onHeard(({ text, source }) => { $('last-heard').textContent = `${source === 'voice' ? 'You said' : 'You typed'}: "${text}"`; });

// ---------------------------------------------------------------- update to latest
function updateText(m) {
  switch (m.state) {
    case 'checked': return m.newer ? `Version ${m.latest} is out. Getting it...` : `You have the newest Alo (${m.current}).`;
    case 'downloading': return `Downloading version ${m.latest}: ${m.pct}%`;
    case 'installing': return `Installing version ${m.latest}. I will close and come back in about a minute.`;
    case 'restarting': return `Installing version ${m.latest}. I will close and come back in about a minute.`;
    case 'installer-opened': return 'Windows needs your OK: click Yes, then Next until it finishes.';
    case 'latest': return `You have the newest Alo (${m.current}).`;
    case 'updating': return 'Already updating...';
    default: return m.message || '';
  }
}
$('update-now').onclick = async () => {
  $('update-now').disabled = true;
  $('update-state').textContent = 'Checking GitHub...';
  const r = await alo.update();
  $('update-state').textContent = updateText(r);
  if (!['restarting', 'installer-opened'].includes(r.state)) $('update-now').disabled = false;
};
alo.onUpdate((m) => { $('update-state').textContent = updateText(m); });
