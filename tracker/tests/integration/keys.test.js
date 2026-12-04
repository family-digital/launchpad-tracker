// Personal keys, over real HTTP against real Postgres: made on the page and
// shown once, acting as their person with their role through a Bearer header
// and no Origin, never making or ending keys, never opening the agent's
// calls, and dead once revoked or once their person's access is taken.
import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';

import { KEY_SAYS, PERSONAL_KEYS_MAX } from '../../server/personalKeys.js';
import { startTracker } from './harness.js';

let t;
before(async () => {
  t = await startTracker('keys');
});
after(() => t.close());
beforeEach(() => t.reset());

const NOT_ALLOWED = 'Your role in this project doesn’t let you do that.';
const key = (value) => ({ key: value });
/** A call with only a key: no cookie, and no Origin, as Claude Code's MCP server sends one. */
const withKey = (value, method, path, body) => t.send(key(value), method, path, body, { origin: null });

test('a key is made on the page and shown once; only its hash is kept, and the page lists its last 4 characters', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const made = await t.ok(await t.send(dev, 'POST', '/api/me/keys', { label: '  Laptop ' }), 201);
  assert.match(made.key, /^pmp_[0-9a-f]{64}$/);
  assert.deepEqual([made.label, made.last4, made.lastUsedAt], ['Laptop', made.key.slice(-4), null]);
  const { rows } = await t.db.pool.query('SELECT key_hash FROM personal_keys');
  assert.notEqual(rows[0].key_hash, made.key);
  const listed = await t.ok(await t.call(dev, '/api/me/keys'));
  assert.deepEqual(listed.keys.map((k) => [k.id, k.label, k.last4]), [[made.id, 'Laptop', made.key.slice(-4)]]);
  assert.equal(JSON.stringify(listed).includes(made.key), false, 'never answered again');
  assert.deepEqual(await t.json(await t.send(dev, 'POST', '/api/me/keys', { label: '' })), { status: 400, body: { error: KEY_SAYS.label } });
});

test('a key acts as its person with their role, by its header alone: the team’s adds a task, a client’s reads and comments and adds nothing', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const kate = await t.person('Kate Client', 'client');
  const devKey = (await t.ok(await t.send(dev, 'POST', '/api/me/keys', { label: 'Laptop' }), 201)).key;
  const kateKey = (await t.ok(await t.send(kate, 'POST', '/api/me/keys', { label: 'Mac' }), 201)).key;

  const task = await t.ok(await withKey(devKey, 'POST', '/api/tracker/tasks', { title: 'From Claude Code' }), 201);
  assert.deepEqual([task.createdBy, task.setBy], [dev.id, 'person'], 'as the person, not the agent');
  assert.equal((await t.ok(await t.call(key(kateKey), '/api/tracker'))).tasks.length, 1);
  const said = await t.ok(await withKey(kateKey, 'POST', '/api/tracker/comments', { kind: 'tasks', id: task.id, body: 'Thanks.' }), 201);
  assert.equal(said.author, kate.id);
  assert.deepEqual(await t.json(await withKey(kateKey, 'POST', '/api/tracker/tasks', { title: 'Mine' })), { status: 403, body: { error: NOT_ALLOWED } });
  assert.deepEqual((await t.ok(await t.call(key(kateKey), '/api/me'))).person.name, 'Kate Client');
  const used = (await t.ok(await t.call(kate, '/api/me/keys'))).keys[0];
  assert.match(used.lastUsedAt, /^\d{4}-/, 'its use stamped');
});

test('a key never makes, lists or ends keys, and a cookie beside it is never read', async () => {
  const ada = await t.person('Ada Admin', 'admin');
  const kate = await t.person('Kate Client', 'client');
  const made = await t.ok(await t.send(kate, 'POST', '/api/me/keys', { label: 'Mac' }), 201);
  for (const [method, path, body] of [['GET', '/api/me/keys'], ['POST', '/api/me/keys', { label: 'More' }], ['DELETE', `/api/me/keys/${made.id}`]]) {
    assert.deepEqual(await t.json(await withKey(made.key, method, path, body)), { status: 403, body: { error: KEY_SAYS.pageOnly } }, `${method} ${path}`);
  }
  const both = await t.call({ key: made.key, cookie: ada.cookie }, '/api/me');
  assert.equal((await both.json()).person.name, 'Kate Client', 'the key alone says who');
  assert.equal((await t.send({ key: made.key, cookie: ada.cookie }, 'PUT', '/api/project', { ifVersion: 0, name: 'Taken' }, { origin: null })).status, 403, 'not the admin whose cookie rode along');
});

test('a wrong key, a revoked one, or one whose person lost their access is a 401 in words; a key never opens the agent’s calls', async () => {
  const dev = await t.person('Dev Lee', 'team');
  const made = await t.ok(await t.send(dev, 'POST', '/api/me/keys', { label: 'Laptop' }), 201);
  const refused = { status: 401, body: { error: KEY_SAYS.refused } };
  assert.deepEqual(await t.json(await t.call(key(`pmp_${'0'.repeat(64)}`), '/api/tracker')), refused);
  assert.deepEqual(await t.json(await t.call(key('pmp_short'), '/api/tracker')), refused, 'a key of the wrong shape');
  assert.equal((await t.call(key(made.key), '/api/agent/tracker')).status, 401, 'the agent’s calls take the agent’s key alone');
  assert.equal((await t.call(key(made.key), '/api/tracker')).status, 200);
  await t.db.pool.query('UPDATE people SET removed_at = now() WHERE id = $1', [dev.id]);
  assert.deepEqual(await t.json(await t.call(key(made.key), '/api/tracker')), refused, 'their access taken');
  await t.db.pool.query('UPDATE people SET removed_at = NULL WHERE id = $1', [dev.id]);
  assert.deepEqual(await t.ok(await t.send(dev, 'DELETE', `/api/me/keys/${made.id}`)), { revoked: true });
  assert.deepEqual(await t.json(await t.call(key(made.key), '/api/tracker')), refused, 'revoked');
  assert.deepEqual(await t.json(await t.send(dev, 'DELETE', `/api/me/keys/${made.id}`)), { status: 404, body: { error: KEY_SAYS.gone } });
});

test(`a person holds at most ${PERSONAL_KEYS_MAX} live keys, and their keys are theirs alone`, async () => {
  const dev = await t.person('Dev Lee', 'team');
  const other = await t.person('Cy Dev', 'team');
  const ids = [];
  for (let i = 0; i < PERSONAL_KEYS_MAX; i += 1) ids.push((await t.ok(await t.send(dev, 'POST', '/api/me/keys', { label: `Machine ${i}` }), 201)).id);
  assert.deepEqual(await t.json(await t.send(dev, 'POST', '/api/me/keys', { label: 'One more' })), { status: 409, body: { error: KEY_SAYS.tooMany } });
  assert.equal((await t.send(other, 'DELETE', `/api/me/keys/${ids[0]}`)).status, 404, 'another’s key is no key of yours');
  assert.deepEqual((await t.ok(await t.call(other, '/api/me/keys'))).keys, []);
  await t.ok(await t.send(dev, 'DELETE', `/api/me/keys/${ids[0]}`));
  assert.equal((await t.send(dev, 'POST', '/api/me/keys', { label: 'Replacement' })).status, 201);
  assert.equal((await t.call(null, '/api/me/keys')).status, 401);
});
