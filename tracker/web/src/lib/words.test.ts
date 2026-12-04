import assert from 'node:assert/strict';
import { test } from 'node:test';

import { DEFAULT_WORDS, capital, wordsOf } from './words.ts';

test('a project that sets no words reads today’s; one that sets them reads its own', () => {
  for (const project of [undefined, null, {}, { words: undefined }, { words: { client: '' } }]) {
    assert.deepEqual(wordsOf(project as Parameters<typeof wordsOf>[0]), { client: 'client' }, JSON.stringify(project));
  }
  assert.deepEqual(wordsOf({ words: { client: 'guest' } } as Parameters<typeof wordsOf>[0]), { client: 'guest' });
  assert.deepEqual(DEFAULT_WORDS, { client: 'client' });
  assert.ok(Object.isFrozen(DEFAULT_WORDS));
});

test('a word starts a label with a capital, and only its first letter changes', () => {
  assert.equal(capital('client'), 'Client');
  assert.equal(capital('guest of honour'), 'Guest of honour');
  assert.equal(capital('éclair'), 'Éclair');
  assert.equal(capital(''), '');
});
