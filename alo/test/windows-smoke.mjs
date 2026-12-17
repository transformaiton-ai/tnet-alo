// Windows smoke test, run by CI on a real Windows machine (never on the
// person's PC). It starts the packaged brain with the scripted demo model and
// the real Windows agent (real screen capture and UI reading, no fake
// backends), gives it a dry-run task, and checks the task finishes. Dry run
// means the agent plans every click and presses nothing.
//
//   node alo/test/windows-smoke.mjs <engine folder>
import { spawn, execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import { createHmac, randomBytes } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const engine = path.resolve(process.argv[2] || 'engine');
const here = path.dirname(fileURLToPath(import.meta.url));
const fail = (m) => { console.error(`SMOKE FAIL: ${m}`); process.exit(1); };

const port = await new Promise((res) => { const s = createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); }); });

// 1. The Start-menu app finder Alo uses.
const appsJson = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(here, '..', 'main', 'apps.ps1')], { encoding: 'utf8' });
let apps = JSON.parse(appsJson.replace(/^\uFEFF/, '').trim() || '[]');
if (!Array.isArray(apps)) apps = [apps];
console.log(`apps found: ${apps.length}`);
if (apps.length < 3) console.log('warning: the Start-menu app finder found almost nothing on this machine');

// 2. The brain. Started with an owner token, it serves only the owner app,
// so the task carries the same proof Alo sends (main/brain.js).
const TOKEN = randomBytes(24).toString('hex');
const owner = () => { const nonce = randomBytes(24).toString('hex'); return { nonce, proof: createHmac('sha256', TOKEN).update(`freefall owner app\n${nonce}`).digest('hex') }; };
const python = path.join(engine, 'brain', 'python', 'python.exe');
const brain = spawn(python, ['-I', '-B', '-m', 'freefall.cli', 'serve', '--host', '127.0.0.1', '--port', String(port), '--provider', 'fake:demo', '--decider', 'local'],
  { env: { ...process.env, FREEFALL_OWNER_TOKEN: TOKEN, PYTHONIOENCODING: 'utf-8' } });
let brainOut = '';
brain.stdout.on('data', (d) => { brainOut += d; process.stdout.write(`brain: ${d}`); });
brain.stderr.on('data', (d) => { brainOut += d; process.stdout.write(`brain: ${d}`); });
const t0 = Date.now();
while (!/listening on ws:/.test(brainOut)) {
  if (Date.now() - t0 > 60000) fail('the brain did not start in 60 seconds');
  if (brain.exitCode !== null) fail(`the brain exited with ${brain.exitCode}`);
  await new Promise((r) => setTimeout(r, 250));
}

// 3. The real Windows agent, dry run.
const agent = spawn(path.join(engine, 'bin', 'alo-agent.exe'), ['--brain', `ws://127.0.0.1:${port}/v1/session`]);
const events = [];
let buf = '';
agent.stdout.on('data', (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    console.log(`agent: ${line}`);
    try { events.push(JSON.parse(line)); } catch {}
  }
});
agent.stderr.on('data', (d) => process.stdout.write(`agent err: ${d}`));
const send = (o) => agent.stdin.write(`${JSON.stringify(o)}\n`);
const waitFor = async (pred, ms, what) => {
  const start = Date.now();
  while (!events.some(pred)) {
    if (Date.now() - start > ms) fail(`no ${what} in ${ms / 1000} seconds`);
    if (agent.exitCode !== null) fail(`the agent exited with ${agent.exitCode}`);
    await new Promise((r) => setTimeout(r, 200));
  }
};
await waitFor((e) => e.ev === 'ready', 20000, 'ready event from the agent');
if (events.find((e) => e.ev === 'ready').fake) fail('the agent started its fake backends');
send({ cmd: 'apps', apps: apps.slice(0, 200).map((a) => ({ name: a.name, id: a.id })) });
send({ cmd: 'task', text: 'open Notepad and write a thank-you note', mode: 'dry-run', app: null, owner: owner() });
await waitFor((e) => e.ev === 'session', 30000, 'session');
await waitFor((e) => (e.ev === 'task' && (e.state === 'done' || e.state === 'stopped')) || e.ev === 'error' || e.ev === 'fatal', 90000, 'end of the task');
const end = events.find((e) => e.ev === 'error' || e.ev === 'fatal' || (e.ev === 'task' && e.state !== 'active'));
if (end.ev !== 'task' || end.state !== 'done') fail(`the task ended with ${JSON.stringify(end)}`);
const results = events.filter((e) => e.ev === 'result');
console.log(`task done with ${results.length} planned commands`);
send({ cmd: 'quit' });
setTimeout(() => { agent.kill(); brain.kill(); console.log('SMOKE OK'); process.exit(0); }, 1500);
