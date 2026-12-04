// The schema's order (server/schema.js, server/db.js): each migration's id one more than the last, each name once.
// The migrator skips an id it has applied, so two branches that each add the next id can merge in git with no
// conflict and leave one of them never run where the other already was (it happened once: two branches' 14s
// merged clean).
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { MIGRATIONS } from '../server/db.js';
import { BASELINE, CHANGES, releasedFrom, schemaOf } from '../server/schema.js';

const inOrder = (list) => {
  assert.deepEqual(list.map((m) => m.id), list.map((_, i) => list[0].id + i), 'each id the next');
  assert.equal(new Set(list.map((m) => m.name)).size, list.length, 'each name once');
  for (const m of list) assert.ok(typeof m.sql === 'string' && m.sql.trim(), `${m.id} ${m.name} has SQL`);
};

test('every migration this Tracker runs has the next id and a name of its own, and ends with the changes since the baseline', () => {
  inOrder(MIGRATIONS);
  assert.deepEqual(MIGRATIONS.slice(MIGRATIONS.length - CHANGES.length), CHANGES);
  assert.equal(MIGRATIONS[MIGRATIONS.length - CHANGES.length - 1].id, BASELINE.id, 'the baseline, or the last migration before it, comes first');
});

test('a new database starts at the baseline; one made before it keeps the migrations that made it, which end at the baseline’s id', () => {
  inOrder(schemaOf());
  assert.deepEqual(schemaOf(), [BASELINE, ...CHANGES]);
  const older = [{ id: BASELINE.id - 1, name: 'a', sql: 'SELECT 1' }, { id: BASELINE.id, name: 'b', sql: 'SELECT 2' }];
  assert.deepEqual(schemaOf(older), [...older, ...CHANGES]);
  assert.throws(() => schemaOf(older.slice(0, 1)), new RegExp(`end at ${BASELINE.id - 1}, not the baseline's ${BASELINE.id}`));
  assert.ok(Object.isFrozen(schemaOf()));
});

test('the released migrations are read where this copy has them, none where it hasn’t, and any other failure is said', async () => {
  const list = [{ id: BASELINE.id, name: 'b', sql: 'SELECT 1' }];
  assert.equal(await releasedFrom(async () => ({ MIGRATIONS: list })), list);
  const missing = (file) => Object.assign(new Error(`Cannot find module '/app/server/${file}' imported from /app/server/db.js`), { code: 'ERR_MODULE_NOT_FOUND' });
  assert.equal(await releasedFrom(async () => { throw missing('migrations.js'); }), null);
  await assert.rejects(releasedFrom(async () => { throw missing('log.js'); }), /log\.js/, 'another file missing isn’t a copy without them');
  const inside = Object.assign(new Error("Cannot find module '/app/server/gone.js' imported from /app/server/migrations.js"), { code: 'ERR_MODULE_NOT_FOUND' });
  await assert.rejects(releasedFrom(async () => { throw inside; }), /gone\.js/, 'nor is a file the migrations import, missing');
  await assert.rejects(releasedFrom(async () => { throw new SyntaxError('Unexpected token'); }), SyntaxError);
});
