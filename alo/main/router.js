'use strict';
// What did the person ask for? Alo's own controls are matched here, with no
// AI call; anything else is a task for the brain.
const norm = (t) => String(t || '').toLowerCase().replace(/[^\p{L}\p{N}' ]+/gu, ' ').replace(/\s+/g, ' ').trim();

const RULES = [
  ['stop', /^(alo )?(stop|stop it|cancel|abort|halt|enough|stop stop)( now| alo| please)?$/],
  ['yes', /^(yes|yeah|yep|yup|sure|ok|okay|do it|go ahead|go for it|confirm|approved?|send it)( please| alo)?$/],
  ['no', /^(no|nope|nah|don't|do not|cancel that|not now|deny)( please| alo)?$/],
  ['sleep', /^(go to sleep|sleep|take a nap|nap time|be quiet|shut up|quiet)( alo| please)?$/],
  ['email-off', /^(i'?m back|i am back|stop (taking care of|watching) my e ?mails?|stop email care)$/],
  ['email-on', /^(please )?(take care of|watch|handle|look after|mind) my e ?mails?( while i('?m| am) (out|away|gone))?( please)?$/],
  ['joke', /^(tell me a joke|say something funny|make me laugh|joke)( please)?$/],
  ['dance', /^(dance|do a dance|show me your moves|party time)( please)?$/],
  ['fart', /^(fart|did you fart|who farted)$/],
  ['hello', /^(hi|hello|hey|yo|hi alo|hello alo|hey alo|good morning|good evening)( boss)?$/],
];

// "that's how I answer lead emails" ends a training and names the lesson.
const TRAIN_END = /^(that'?s|that is|this is) (how|the way) (i|we) (do|did|usually do)?\s*(it|this|that)?\s*(.*)$/;
const TRAIN_START = /^(train alo|let me (show|teach) you|watch (me|how i do (this|it|that))|learn (this|how i do this)|i'?ll show you)(.*)$/;

function classify(text) {
  const t = norm(text);
  if (!t) return { kind: 'empty' };
  const end = t.match(TRAIN_END);
  if (end) return { kind: 'train-end', name: cleanName(end[6]) };
  const start = t.match(TRAIN_START);
  if (start) return { kind: 'train-start', name: cleanName(start[start.length - 1]) };
  for (const [kind, re] of RULES) if (re.test(t)) return { kind };
  return { kind: 'task', text: String(text).trim() };
}

function cleanName(s) {
  return norm(s).replace(/^(how to|to|how i|how)\s+/, '').replace(/\s+(please|alo)$/, '').trim();
}

module.exports = { classify, norm };
