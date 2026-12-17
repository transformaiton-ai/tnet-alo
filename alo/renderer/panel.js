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
  const brainChoice = s.brain === 'chatgpt' ? 'chatgpt' : s.brain === 'demo' ? 'demo' : 'key';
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
  return s.brain === 'chatgpt' ? 'your ChatGPT plan' : s.brain === 'demo' ? 'demo (pretend)' : `${s.brain} ${s.model}`;
}

// ---------------------------------------------------------------- setup
function brainBoxes() {
  const v = (document.querySelector('input[name=brain]:checked') || {}).value;
  $('codex-box').classList.toggle('hidden', v !== 'chatgpt');
  $('key-box').classList.toggle('hidden', v !== 'key');
  if (v === 'chatgpt' && state) {
    const ok = state.codex;
    $('codex-state').innerHTML = ok ? '<b class="ok">Codex is installed.</b> If you have not signed in yet, do steps 2 and 4.' : '<b class="bad">Codex is not installed yet.</b> Five minutes, once:';
  }
}
document.querySelectorAll('input[name=brain]').forEach((r) => (r.onchange = brainBoxes));
$('codex-check').onclick = refresh;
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
