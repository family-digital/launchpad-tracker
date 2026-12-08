// Passwords' rules (server/passwords.js): how one is kept and checked, what one
// may be, how one is made, the wrong tries an email may have, and scrypt one at a time. Pure
// but for scrypt itself; signing in with one is integration/passwords.test.js's.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  MADE_LETTERS,
  PASSWORD_HASH_RE,
  PASSWORD_MAX,
  PASSWORD_MIN,
  PASSWORD_SAYS,
  checkPassword,
  createThrottle,
  hashPassword,
  makePassword,
  oneAtATime,
  passwordProblem,
} from '../server/passwords.js';

test('a kept password is scrypt’s, in its one shape, its salt its own: never the password', async () => {
  const [one, two] = await Promise.all([hashPassword('correct horse battery'), hashPassword('correct horse battery')]);
  assert.match(one, PASSWORD_HASH_RE);
  assert.match(one, /^scrypt\$15\$8\$1\$/);
  assert.notEqual(one, two, 'a fresh salt each time');
  assert.ok(!one.includes('correct'));
});

test('the password it was made from matches; any other, or none, doesn’t', async () => {
  const kept = await hashPassword('correct horse battery');
  assert.equal(await checkPassword('correct horse battery', kept), true);
  for (const other of ['correct horse batterY', 'correct horse battery ', '', undefined, 42, 'x'.repeat(PASSWORD_MAX * 4 + 1)]) {
    assert.equal(await checkPassword(other, kept), false, String(other).slice(0, 30));
  }
});

test('a password is the same however its accents were typed (Unicode NFC)', async () => {
  const kept = await hashPassword('café au lait, sür');
  assert.equal(await checkPassword('café au lait, sür', kept), true);
});

test('a kept hash not in the shape is never a match, whatever is tried', async () => {
  const kept = await hashPassword('correct horse battery');
  const [, , , , salt, key] = kept.split('$');
  for (const bad of [null, '', 'plain text', `bcrypt$15$8$1$${salt}$${key}`, `scrypt$13$8$1$${salt}$${key}`, `scrypt$18$8$1$${salt}$${key}`, `scrypt$15$4$1$${salt}$${key}`, `scrypt$15$8$1$${salt}$${key}x`]) {
    assert.equal(await checkPassword('correct horse battery', bad), false, String(bad));
  }
});

test(`a password is ${PASSWORD_MIN} to ${PASSWORD_MAX} characters, counted as people count them`, () => {
  assert.equal(passwordProblem('x'.repeat(PASSWORD_MIN - 1)), PASSWORD_SAYS.short);
  assert.equal(passwordProblem('x'.repeat(PASSWORD_MIN)), null);
  assert.equal(passwordProblem('\u{1F511}'.repeat(PASSWORD_MIN)), null, 'twelve keys are twelve characters, though 24 UTF-16 units');
  assert.equal(passwordProblem('x'.repeat(PASSWORD_MAX)), null);
  assert.equal(passwordProblem('x'.repeat(PASSWORD_MAX + 1)), PASSWORD_SAYS.long);
  assert.equal(passwordProblem(undefined), PASSWORD_SAYS.short);
});

test('an email is refused after its wrong tries, until the window passes; a right one clears them; each email its own', () => {
  let now = 0;
  const throttle = createThrottle({ limit: 3, windowMs: 1000, now: () => now });
  for (let i = 0; i < 2; i++) throttle.failed('a@x.example');
  assert.equal(throttle.refused('a@x.example'), false, 'two of three');
  throttle.failed('a@x.example');
  assert.equal(throttle.refused('a@x.example'), true);
  assert.equal(throttle.refused('b@x.example'), false, 'another email is its own');
  now = 999;
  assert.equal(throttle.refused('a@x.example'), true, 'inside the window');
  now = 1001;
  assert.equal(throttle.refused('a@x.example'), false, 'the window passed');
  throttle.failed('a@x.example');
  throttle.failed('a@x.example');
  throttle.cleared('a@x.example');
  throttle.failed('a@x.example');
  assert.equal(throttle.refused('a@x.example'), false, 'cleared by a right one');
});

test('the throttle forgets what’s past its window, so many emails tried long ago keep nothing', () => {
  let now = 0;
  const throttle = createThrottle({ limit: 2, windowMs: 10, now: () => now });
  for (let i = 0; i <= 10_000; i++) throttle.failed(`p${i}@x.com`);
  now = 100;
  throttle.failed('late@x.example');
  for (let i = 0; i <= 10_000; i += 2500) assert.equal(throttle.refused(`p${i}@x.com`), false);
});

test('one at a time: each call waits for the last, and a failed one doesn’t stop the next', async () => {
  const serially = oneAtATime();
  const order = [];
  const slow = (name, ms, fail = false) => () =>
    new Promise((resolve, reject) =>
      setTimeout(() => {
        order.push(name);
        if (fail) reject(new Error(name));
        else resolve(name);
      }, ms),
    );
  const runs = [serially(slow('a', 30)), serially(slow('b', 5, true)), serially(slow('c', 1))];
  const settled = await Promise.allSettled(runs);
  assert.deepEqual(order, ['a', 'b', 'c']);
  assert.deepEqual(
    settled.map((s) => s.status),
    ['fulfilled', 'rejected', 'fulfilled'],
  );
});

test('one at a time says when its most are running or waiting, and frees a place as each settles, failed or not', async () => {
  const serially = oneAtATime({ most: 2 });
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  assert.equal(serially.full(), false, 'none');
  const a = serially(() => gate);
  assert.equal(serially.full(), false, 'one running');
  const b = serially(() => Promise.reject(new Error('b')));
  assert.equal(serially.full(), true, 'one running and one waiting');
  const c = serially(() => 'c');
  assert.equal(serially.full(), true, 'a call made anyway still waits its turn');
  release('a');
  assert.equal(await a, 'a');
  await assert.rejects(b, /b/);
  assert.equal(await c, 'c');
  assert.equal(serially.full(), false, 'all settled');
  const unbounded = oneAtATime();
  for (let i = 0; i < 50; i++) unbounded(() => null);
  assert.equal(unbounded.full(), false, 'with no most, never full');
});

test('a made password is four groups of five unmistakable letters, fresh each time, and a password by the rules', () => {
  const made = Array.from({ length: 200 }, makePassword);
  for (const password of made) {
    assert.match(password, /^[a-z0-9]{5}(-[a-z0-9]{5}){3}$/);
    assert.ok([...password.replaceAll('-', '')].every((c) => MADE_LETTERS.includes(c)), password);
    assert.equal(passwordProblem(password), null);
  }
  assert.equal(new Set(made).size, made.length);
  assert.doesNotMatch(MADE_LETTERS, /[01ilo]/, 'none read as another');
  assert.equal(new Set(made.join('').replaceAll('-', '')).size, MADE_LETTERS.length, 'every letter used');
});
