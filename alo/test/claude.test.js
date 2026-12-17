'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

// A stand-in `claude` that checks Alo's flags and answers like Claude Code.
function stub(mode) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'alo-claude-stub-'));
  const js = path.join(dir, 'stub.js');
  fs.writeFileSync(js, `
    const args = process.argv.slice(2);
    let input = '';
    process.stdin.on('data', (d) => (input += d));
    process.stdin.on('end', () => {
      const msg = JSON.parse(input.split('\\n')[0]);
      const ok = args.includes('-p') && args[args.indexOf('--tools') + 1] === '' && args.includes('--strict-mcp-config');
      const keyed = 'ANTHROPIC_API_KEY' in process.env;
      if (${JSON.stringify(mode)} === 'login') {
        console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'Not logged in · Please run /login' }));
        return;
      }
      const text = 'Alo is ready ' + (ok ? 'flags-ok' : 'flags-bad') + (keyed ? ' key-leaked' : '') + ' images=' + msg.message.content.filter((c) => c.type === 'image').length;
      console.log(JSON.stringify({ type: 'system', subtype: 'init' }));
      console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text }));
    });`);
  const bin = path.join(dir, 'claude');
  fs.writeFileSync(bin, `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`);
  fs.chmodSync(bin, 0o755);
  return bin;
}

test('askClaude uses the plan with no tools and no API key', { skip: process.platform === 'win32' }, async () => {
  process.env.FREEFALL_CLAUDE_BIN = stub('ok');
  process.env.ANTHROPIC_API_KEY = 'sk-not-for-claude-code';
  const { askClaude } = require('../main/claude');
  const img = path.join(os.tmpdir(), 'alo-test.jpg');
  fs.writeFileSync(img, Buffer.from([0xff, 0xd8, 0xff]));
  const text = await askClaude('hi', { images: [img] });
  assert.match(text, /flags-ok/);
  assert.doesNotMatch(text, /key-leaked/);
  assert.match(text, /images=1/);
  delete process.env.ANTHROPIC_API_KEY;
});

test('checkClaude explains a missing sign-in in plain words', { skip: process.platform === 'win32' }, async () => {
  process.env.FREEFALL_CLAUDE_BIN = stub('login');
  const { checkClaude } = require('../main/claude');
  const r = await checkClaude();
  assert.equal(r.ok, false);
  assert.match(r.message, /not signed in/);
});

test('brain spec for the Claude plan', () => {
  const { providerSpec } = require('../main/brain');
  assert.equal(providerSpec({ brain: 'claude' }), 'claude-code:sonnet');
  assert.equal(providerSpec({ brain: 'claude', claudeModel: 'opus' }), 'claude-code:opus');
});
