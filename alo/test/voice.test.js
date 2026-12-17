'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { wakeIn, stripWake } = require('../main/voice-engine');

test('wake phrase as Whisper writes it', () => {
  assert.strictEqual(wakeIn('Hey Alo, open Notepad'), 'open Notepad');
  assert.strictEqual(wakeIn('Halo, write a note'), 'write a note');
  assert.strictEqual(wakeIn('Hello Alo'), '');
});

test('a bare greeting wakes Alo only before a request', () => {
  assert.strictEqual(wakeIn('Hello, open Outlook and reply to Dana'), 'open Outlook and reply to Dana');
  assert.strictEqual(wakeIn('Hi, can you close my tabs'), 'can you close my tabs');
  assert.strictEqual(wakeIn('Hello.'), '');
  assert.strictEqual(wakeIn('Hey, how are you doing?'), null);
  assert.strictEqual(wakeIn('I said hello to Bob'), null);
});

test('stripWake removes the wake words from a request', () => {
  assert.strictEqual(stripWake('Hey Alo, open QuickBooks'), 'open QuickBooks');
});
