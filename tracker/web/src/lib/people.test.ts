import assert from 'node:assert/strict';
import { test } from 'node:test';

import { PASSWORD_MAX, PASSWORD_MIN, ROLE_LABEL, adminMayChange, adminMayChangeRole, automated, emailOf, inviteOf, passwordChangeOf, passwordMessage, roleSource, roleWords, signedInWords, viaWords } from './people.ts';

test('a person’s ways in are said by name, the host app by its own', () => {
  assert.equal(viaWords(['host'], 'Meridian'), 'Meridian');
  assert.equal(viaWords(['google', 'host'], 'Meridian'), 'Google and Meridian');
  assert.equal(viaWords(['email', 'google', 'host'], 'Meridian'), 'an emailed link, Google and Meridian');
  assert.equal(viaWords(['password'], 'Meridian'), 'a password');
  assert.equal(viaWords([], 'Meridian'), 'Not yet');
});

test('the collector and a session are said as what they are: automated, on their own key, never signed in', () => {
  assert.equal(roleWords('collector'), 'Collector (automated)');
  assert.equal(roleWords('session'), 'Session (automated)');
  assert.equal(roleWords('agent'), 'Agent (automated)');
  assert.equal(signedInWords(null, new Date('2026-11-19T15:00:00Z'), 'agent'), 'Doesn’t sign in');
  assert.equal(roleWords('admin'), 'Admin');
  assert.equal(automated('collector'), true);
  assert.equal(automated('client'), false);
  assert.equal(viaWords([], 'Meridian', 'collector'), 'Its own key');
  assert.equal(viaWords(['host'], 'Meridian', 'team'), 'Meridian');
  assert.equal(roleSource({ via: [], role: 'collector' }, 'Meridian'), null, 'no “From Meridian” for a key');
  assert.equal(roleSource({ via: [], role: 'team' }, 'Meridian'), 'From Meridian');
  assert.equal(signedInWords(null, new Date('2026-11-19T15:00:00Z'), 'collector'), 'Doesn’t sign in');
  assert.equal(signedInWords(null, new Date('2026-11-19T15:00:00Z'), 'client'), 'Not yet');
  assert.equal(adminMayChange({ id: 'c1', via: [] }, 'p1'), false, 'no removal for a key’s person here');
  assert.equal(adminMayChangeRole({ id: 'c1', via: [] }, 'p1'), false, 'no role change for a key’s person here');
});

test('an admin may give an invited person a new link or password, or take their access; never themselves, a host app’s person or a Google one', () => {
  assert.equal(adminMayChange({ id: 'p2', via: ['email'] }, 'p1'), true);
  assert.equal(adminMayChange({ id: 'p2', via: ['email', 'host'] }, 'p1'), true, 'invited, and come in by the host since');
  assert.equal(adminMayChange({ id: 'p2', via: ['google', 'password'] }, 'p1'), true, 'given a password, and come in by Google since');
  assert.equal(adminMayChange({ id: 'p1', via: ['email'] }, 'p1'), false);
  assert.equal(adminMayChange({ id: 'p2', via: ['host'] }, 'p1'), false);
  assert.equal(adminMayChange({ id: 'p2', via: ['google'] }, 'p1'), false, 'Google lets them in: no link, password or removal of theirs here');
  assert.equal(adminMayChange({ id: 'p2', via: ['password'] }, 'p1'), true, 'given a password by whoever runs the Tracker');
  assert.equal(adminMayChange({ id: 'p1', via: ['password'] }, 'p1'), false);
});

test('an admin may change the role of an invited person or a Google one (Google keeps it), never their own nor a host app’s person’s', () => {
  for (const via of [['email'], ['password'], ['google'], ['google', 'host'], ['email', 'host']] as const) assert.equal(adminMayChangeRole({ id: 'p2', via: [...via] }, 'p1'), true, via.join());
  assert.equal(adminMayChangeRole({ id: 'p2', via: ['host'] }, 'p1'), false);
  assert.equal(adminMayChangeRole({ id: 'p1', via: ['google'] }, 'p1'), false, 'not your own');
});

test('where a role comes from, for those whose role isn’t the admin’s', () => {
  assert.equal(roleSource({ via: ['host'] }, 'Meridian'), 'From Meridian');
  assert.equal(roleSource({ via: ['google'] }, 'Meridian'), null, 'a Google person’s role is the admin’s');
  assert.equal(roleSource({ via: ['google', 'host'] }, 'Meridian'), null);
  assert.equal(roleSource({ via: ['email', 'host'] }, 'Meridian'), null);
  assert.equal(roleSource({ via: ['password'] }, 'Meridian'), null);
  assert.equal(ROLE_LABEL.client, 'Client');
});

test('when someone last signed in, in words', () => {
  const now = new Date('2026-11-19T15:00:00Z');
  assert.equal(signedInWords(null, now), 'Not yet');
  assert.equal(signedInWords('2026-11-19T01:00:00Z', now), 'Today');
  assert.equal(signedInWords('2026-11-18T23:00:00Z', now), 'Yesterday');
  assert.equal(signedInWords('2026-11-15T10:00:00Z', now), '4 days ago');
  assert.equal(signedInWords('2026-10-01T10:00:00Z', now), 'Oct 1');
  assert.equal(signedInWords('2025-10-01T10:00:00Z', now), 'Oct 1, 2025');
});

test('an invite is checked as the server checks it: a name, an email kept lower-cased, a role', () => {
  assert.deepEqual(inviteOf({ name: ' Kate ', email: ' Kate@Client.Example ', role: 'client' }), { fields: { name: 'Kate', email: 'kate@client.example', role: 'client' } });
  assert.deepEqual(inviteOf({ name: '', email: 'k@c.example', role: 'client' }), { error: 'Give their name.' });
  assert.deepEqual(inviteOf({ name: 'x'.repeat(201), email: 'k@c.example', role: 'client' }), { error: 'A name is at most 200 characters.' });
  assert.deepEqual(inviteOf({ name: 'Kate', email: 'kate', role: 'team' }), { error: 'Give their email address, name@example.com.' });
  for (const bad of ['', 'a@b', 'a b@c.example', 'Kate <k@c.example>']) assert.equal(emailOf(bad), null, bad);
});

test('the page’s email check is the server’s, case for case', async () => {
  const server = (await import(new URL('../../../server/people.js', import.meta.url).href)) as { emailOf: (text: unknown) => string | null };
  const serverEmailOf = server.emailOf;
  for (const text of [' A@B.example ', 'a@b', 'x@y.example', 'a b@c.example', 'k@c.example,', `${'k'.repeat(250)}@c.example`, 'kate@client.example']) {
    assert.equal(emailOf(text), serverEmailOf(text), text);
  }
});

test('a change of one’s password needs the current one, a new one by the server’s rules, and it again', () => {
  const draft = { current: 'the old one', password: 'a new passphrase', again: 'a new passphrase' };
  assert.deepEqual(passwordChangeOf(draft), { fields: { current: 'the old one', password: 'a new passphrase' } });
  assert.deepEqual(passwordChangeOf({ ...draft, current: '' }), { error: 'Give your current password.' });
  const short = 'x'.repeat(PASSWORD_MIN - 1);
  assert.deepEqual(passwordChangeOf({ ...draft, password: short, again: short }), { error: `A new password is at least ${PASSWORD_MIN} characters.` });
  const accents = 'é'.repeat(PASSWORD_MIN);
  assert.ok('fields' in passwordChangeOf({ ...draft, password: accents, again: accents }), 'characters as people count them');
  const long = 'x'.repeat(PASSWORD_MAX + 1);
  assert.deepEqual(passwordChangeOf({ ...draft, password: long, again: long }), { error: `A new password is at most ${PASSWORD_MAX} characters.` });
  assert.deepEqual(passwordChangeOf({ ...draft, again: 'a new passphrasE' }), { error: 'The new password and its repeat don’t match.' });
});

test('the words an admin sends someone given a password: where, with what email, and the password', () => {
  assert.equal(
    passwordMessage('http://203.0.113.10:8001', 'kate@example.com', 'abcde-fghjk-mnpqr-stuvw'),
    'The Tracker: http://203.0.113.10:8001\nSign in with kate@example.com and this password: abcde-fghjk-mnpqr-stuvw\nChange it under Password once you\'re in.',
  );
});
