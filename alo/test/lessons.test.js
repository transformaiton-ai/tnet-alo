const test = require('node:test');
const assert = require('node:assert');
const { match, withLesson, slug } = require('../main/lessons');

const lessons = [
  { id: 'answer-lead-emails', title: 'answer lead emails', lesson: '# Answer lead emails\n1. Open Outlook' },
  { id: 'make-an-invoice-in-quickbooks', title: 'make an invoice in QuickBooks', lesson: '# Invoice' },
];

test('a request finds the lesson it was taught', () => {
  assert.equal(match('Alo, answer the new lead email from Joe', lessons).id, 'answer-lead-emails');
  assert.equal(match('make an invoice for Dana in QuickBooks', lessons).id, 'make-an-invoice-in-quickbooks');
  assert.equal(match('organize my chrome tabs', lessons), null);
});

test('the lesson rides along with the task', () => {
  const t = withLesson('answer the lead', lessons[0]);
  assert.match(t, /Follow their lesson "answer lead emails"/);
  assert.equal(withLesson('x', null), 'x');
  assert.equal(slug('Answer Lead E-mails!'), 'answer-lead-e-mails');
});
