const test = require('node:test');
const assert = require('node:assert');
const { classify } = require('../main/router');

test('controls are matched without AI', () => {
  assert.equal(classify('Stop!').kind, 'stop');
  assert.equal(classify('Alo, stop').kind, 'stop');
  assert.equal(classify('yes please').kind, 'yes');
  assert.equal(classify('Nope.').kind, 'no');
  assert.equal(classify('Take care of my emails').kind, 'email-on');
  assert.equal(classify('take care of my e-mails while I am out').kind, 'email-on');
  assert.equal(classify("I'm back").kind, 'email-off');
  assert.equal(classify('tell me a joke').kind, 'joke');
  assert.equal(classify('Hi boss').kind, 'hello');
});

test('training start and end name the lesson', () => {
  assert.equal(classify('Let me show you').kind, 'train-start');
  const e = classify("That's how I answer lead emails");
  assert.equal(e.kind, 'train-end');
  assert.equal(e.name, 'answer lead emails');
  assert.equal(classify('This is how I do it').name, '');
});

test('anything else is a task', () => {
  const t = classify('Open QuickBooks and make an invoice for Joe');
  assert.equal(t.kind, 'task');
  assert.equal(t.text, 'Open QuickBooks and make an invoice for Joe');
  assert.equal(classify('stop the music in spotify').kind, 'task');
});
