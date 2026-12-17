const test = require('node:test');
const assert = require('node:assert');
const { parseJson } = require('../main/ai');

test('JSON is found inside chatty answers', () => {
  assert.deepEqual(parseJson('Sure! {"action":"move","folder":"Receipts"} hope that helps'), { action: 'move', folder: 'Receipts' });
  assert.deepEqual(parseJson('```json\n[{"a":1}]\n```'), [{ a: 1 }]);
  assert.throws(() => parseJson('no json here'));
});
