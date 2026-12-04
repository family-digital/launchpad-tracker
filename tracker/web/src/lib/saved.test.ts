import assert from 'node:assert/strict';
import { test } from 'node:test';

import { readSaved, savedKey, writeSaved, type ChoiceStorage } from './saved.ts';

/** A browser's storage, in memory; `refuses` throws on every call, as a private window's may. */
function storage(kept: Record<string, string> = {}, refuses = false): ChoiceStorage & { kept: Record<string, string> } {
  const no = () => {
    throw new Error('The operation is insecure.');
  };
  return {
    kept,
    getItem: (k) => (refuses ? no() : Object.hasOwn(kept, k) ? kept[k] : null),
    setItem: (k, v) => (refuses ? no() : void (kept[k] = String(v))),
  };
}

test('a choice is kept under tracker-<name> and read back', () => {
  const s = storage();
  assert.equal(savedKey('theme'), 'tracker-theme');
  assert.equal(readSaved(s, 'theme'), null);
  writeSaved(s, 'theme', 'dark');
  assert.deepEqual(s.kept, { 'tracker-theme': 'dark' });
  assert.equal(readSaved(s, 'theme'), 'dark');
});

test('a choice kept under its older name is read, kept under its name, and the older name left as it was', () => {
  const s = storage({ 'old-theme': 'light' });
  assert.equal(readSaved(s, 'theme', { theme: 'old-theme' }), 'light');
  assert.deepEqual(s.kept, { 'old-theme': 'light', 'tracker-theme': 'light' });
  writeSaved(s, 'theme', 'dark');
  assert.equal(readSaved(s, 'theme', { theme: 'old-theme' }), 'dark', 'its own name wins once it holds one');
  assert.equal(s.kept['old-theme'], 'light');
});

test('no older name, or none for this choice, or nothing under it: nothing is read and nothing written', () => {
  const s = storage({ 'old-zoom': '4' });
  assert.equal(readSaved(s, 'theme'), null);
  assert.equal(readSaved(s, 'theme', { zoom: 'old-zoom' }), null);
  assert.equal(readSaved(s, 'theme', { theme: 'old-theme' }), null);
  assert.equal(readSaved(s, 'toString', {}), null, 'a name an object inherits is no older name');
  assert.deepEqual(s.kept, { 'old-zoom': '4' });
});

test('a browser with no storage, or one that refuses it, keeps nothing and nothing fails', () => {
  assert.equal(readSaved(null, 'theme', { theme: 'old-theme' }), null);
  writeSaved(null, 'theme', 'dark');
  const refusing = storage({}, true);
  assert.equal(readSaved(refusing, 'theme', { theme: 'old-theme' }), null);
  writeSaved(refusing, 'theme', 'dark');
  assert.deepEqual(refusing.kept, {});
});
