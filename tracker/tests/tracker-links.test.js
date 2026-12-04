// Every Tracker you run (`server/trackerLinks.js`): the list as TRACKER_LINKS gives it, checked at start, and who
// may be sent it (`trackers.read`, staff alone). Pure; the calls are integration/tracker-links.test.js's.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';

import { readConfig } from '../server/config.js';
import { AGENT_ROLE, AGENT_SCOPES, COLLECTOR_ROLE, SESSION_ROLE, may, rolesThatMay } from '../server/people.js';
import { TRACKER_LINKS_MAX, isTrackerOrigin, parseTrackerLinks, trackersAnswer } from '../server/trackerLinks.js';

const OURS = {};

const link = (over = {}) => ({ id: 'juniper', name: 'Juniper', url: 'https://juniper.tracker.example', client: true, ...over });
const parse = (list) => parseTrackerLinks(JSON.stringify(list));

test('unset or empty, there is no list; an empty array is a list of none', () => {
  for (const text of [undefined, null, '', '   \n']) assert.deepEqual(parseTrackerLinks(text), { value: null }, String(text));
  assert.deepEqual(parseTrackerLinks('[]'), { value: [] });
});

test('a good list is taken in its order, each entry its four keys, frozen', () => {
  const read = parse([link({ id: 'company', name: 'The company', url: 'https://tracker.example', client: false }), link()]);
  assert.deepEqual(read.value, [
    { id: 'company', name: 'The company', url: 'https://tracker.example', client: false },
    { id: 'juniper', name: 'Juniper', url: 'https://juniper.tracker.example', client: true },
  ]);
  assert.ok(Object.isFrozen(read.value) && Object.isFrozen(read.value[1]));
  // The browser flows' Trackers are on this machine, over http.
  assert.ok(parse([link({ url: 'http://127.0.0.1:4310' }), link({ id: 'b', url: 'http://localhost:4311' }), link({ id: 'c', url: 'http://[::1]:4312' })]).value);
});

test('a list that isn’t JSON, isn’t an array, or is too long is refused in words', () => {
  assert.deepEqual(parseTrackerLinks('[{"id": '), { errors: ['TRACKER_LINKS isn’t JSON: give the text of trackers.json, an array of {"id", "name", "url", "client"}.'] });
  for (const text of ['{}', '"juniper"', '7', 'null']) assert.deepEqual(parseTrackerLinks(text), { errors: ['TRACKER_LINKS must be a JSON array of {"id", "name", "url", "client"}, one for each Tracker.'] }, text);
  const many = Array.from({ length: TRACKER_LINKS_MAX + 1 }, (_, i) => link({ id: `t${i}`, url: `https://t${i}.tracker.example` }));
  assert.deepEqual(parse(many).errors, [`TRACKER_LINKS holds ${TRACKER_LINKS_MAX + 1} Trackers: at most ${TRACKER_LINKS_MAX}.`]);
  assert.ok(parse(many.slice(0, TRACKER_LINKS_MAX)).value, 'at the most, taken');
});

test('every wrong entry is named by its place and id, every fault at once', () => {
  assert.deepEqual(parse([link(), 'harbor', null, [1]]).errors, [
    'TRACKER_LINKS entry 2 isn’t an object: {"id", "name", "url", "client"}.',
    'TRACKER_LINKS entry 3 isn’t an object: {"id", "name", "url", "client"}.',
    'TRACKER_LINKS entry 4 isn’t an object: {"id", "name", "url", "client"}.',
  ]);
  assert.deepEqual(parse([link({ namespace: 'tracker-juniper', note: 'x' })]).errors, ['TRACKER_LINKS entry 1 (juniper) has keys no Tracker reads (namespace, note): give id, name, url and client alone.']);
  const { errors } = parse([link({ id: 'Juniper', name: '', url: 'juniper.tracker.example', client: 'yes' })]);
  assert.deepEqual(errors, [
    'TRACKER_LINKS entry 1: id must be the Tracker’s id, a short name of its own (lower-case letters, digits and dashes; website).',
    'TRACKER_LINKS entry 1: name must be what staff call the Tracker, 1 to 100 characters, with no space at either end.',
    'TRACKER_LINKS entry 1: url must be the Tracker’s APP_URL, an https origin with no path or trailing slash (https://tracker.example.com).',
    'TRACKER_LINKS entry 1: client must be true (a Tracker a client’s people read) or false.',
  ]);
  const missing = parse([{}]).errors;
  assert.equal(missing.length, 4, 'each key missing is its own fault');
});

test('an id is a short lower-case name; a name is a short line; client is a boolean', () => {
  for (const id of ['', 'Larch', '9lives', '-x', 'a_b', 'a'.repeat(41), 7, null]) assert.equal(parse([link({ id })]).errors?.length, 1, String(id));
  for (const id of ['a', 'juniper-checks', 'larch', 'a'.repeat(40)]) assert.ok(parse([link({ id })]).value, id);
  for (const name of ['', '   ', ' Harbor', 'Harbor ', 'a'.repeat(101), 'Harbor\nMeridian', 'Harbor\u0000', 7, null]) assert.equal(parse([link({ name })]).errors?.length, 1, JSON.stringify(name));
  for (const name of ['R', 'a'.repeat(100), 'Juniper checks (internal)', 'Família']) assert.ok(parse([link({ name })]).value, name);
  for (const client of ['true', 1, 0, null]) assert.equal(parse([link({ client })]).errors?.length, 1, String(client));
});

test('a url is a Tracker’s origin over https alone, or over http on this machine', () => {
  const refused = [
    'http://juniper.tracker.example',
    'https://juniper.tracker.example/',
    'https://juniper.tracker.example/week',
    'https://juniper.tracker.example?x=1',
    'https://juniper.tracker.example#top',
    'https://user:pass@juniper.tracker.example',
    'HTTPS://Juniper.tracker.example',
    'javascript:alert(1)',
    'ftp://juniper.tracker.example',
    'http://10.0.0.5:3000',
    '//juniper.tracker.example',
    '',
    7,
    null,
  ];
  for (const url of refused) {
    assert.equal(isTrackerOrigin(url), false, String(url));
    assert.equal(parse([link({ url })]).errors?.length, 1, String(url));
  }
  for (const url of ['https://tracker.example', 'https://juniper.tracker.example', 'https://tracker.example.com:8443', 'http://127.0.0.1:4310', 'http://localhost:3000']) assert.equal(isTrackerOrigin(url), true, url);
});

test('each id and each address once', () => {
  assert.deepEqual(parse([link(), link({ url: 'https://other.tracker.example' })]).errors, ['TRACKER_LINKS names the id juniper twice: each Tracker once.']);
  assert.deepEqual(parse([link(), link({ id: 'other' })]).errors, ['TRACKER_LINKS names the url https://juniper.tracker.example twice: each Tracker once.']);
});

test('the settings carry the list, and a bad one refuses the start beside every other wrong setting', () => {
  const { publicKey } = generateKeyPairSync('ed25519');
  const env = {
    APP_URL: 'https://harbor.tracker.example',
    HOST_URL: 'https://github.com/example-org/harbor',
    HOST_NAME: 'Harbor',
    DATABASE_URL: 'postgres://x',
    HOST_PUBLIC_KEY: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  };
  assert.equal(readConfig(env).value.trackerLinks, null, 'no TRACKER_LINKS: no list, and the Tracker starts as it did');
  const text = JSON.stringify([link(), link({ id: 'harbor', name: 'Harbor', url: 'https://harbor.tracker.example', client: false })]);
  assert.equal(readConfig({ ...env, TRACKER_LINKS: text }).value.trackerLinks.length, 2);
  assert.deepEqual(readConfig({ ...env, TRACKER_LINKS: '[{"id": "harbor"}]', ALERT_HOUR: '25' }).errors, [
    'ALERT_HOUR must be an hour, 0 to 23 (UTC): when each day’s alerts are swept and sent.',
    'TRACKER_LINKS entry 1 (harbor): name must be what staff call the Tracker, 1 to 100 characters, with no space at either end.',
    'TRACKER_LINKS entry 1 (harbor): url must be the Tracker’s APP_URL, an https origin with no path or trailing slash (https://tracker.example.com).',
    'TRACKER_LINKS entry 1 (harbor): client must be true (a Tracker a client’s people read) or false.',
  ]);
});

test('staff are sent every Tracker in its order, this one marked; a list without this Tracker marks none', () => {
  const list = parse([link({ id: 'company', name: 'The company', url: 'https://tracker.example', client: false }), link()]).value;
  assert.deepEqual(trackersAnswer(list, 'https://juniper.tracker.example').map((l) => [l.id, l.current]), [['company', false], ['juniper', true]]);
  assert.deepEqual(trackersAnswer(list, 'https://tracker.example.com').map((l) => l.current), [false, false]);
  assert.deepEqual(Object.keys(trackersAnswer(list, 'https://tracker.example')[0]), ['id', 'name', 'url', 'client', 'current']);
});

test('the id’s first name, contract, is still read, and each entry is taken and answered under the name it gave', () => {
  const first = (over = {}) => ({ contract: 'juniper', name: 'Juniper', url: 'https://juniper.tracker.example', client: true, ...over });
  const read = parse([first({ contract: 'company', name: 'The company', url: 'https://tracker.example', client: false }), first(), link({ id: 'harbor', url: 'https://harbor.tracker.example' })]);
  assert.deepEqual(read.value, [
    { contract: 'company', name: 'The company', url: 'https://tracker.example', client: false },
    { contract: 'juniper', name: 'Juniper', url: 'https://juniper.tracker.example', client: true },
    { id: 'harbor', name: 'Juniper', url: 'https://harbor.tracker.example', client: true },
  ]);
  assert.deepEqual(Object.keys(trackersAnswer(read.value, 'https://tracker.example')[0]), ['contract', 'name', 'url', 'client', 'current']);
  assert.deepEqual(parse([first({ contract: 'Juniper' })]).errors, ['TRACKER_LINKS entry 1: contract must be the Tracker’s id, a short name of its own (lower-case letters, digits and dashes; website).']);
  // Both names in one entry: refused, the id given once; an id under one name and another's under the other, twice.
  assert.deepEqual(parse([link({ contract: 'juniper' })]).errors, ['TRACKER_LINKS entry 1 (juniper) gives both id and contract, the id’s first name: give id alone.']);
  assert.deepEqual(parse([first(), link({ url: 'https://other.tracker.example' })]).errors, ['TRACKER_LINKS names the id juniper twice: each Tracker once.']);
});

test('the team and admins are sent the list, at any email; never a client (whatever their email), a session, an agent or the collector', () => {
  assert.equal(may({ role: 'team', email: 'jo@studio.example' }, 'trackers.read', OURS), true);
  assert.equal(may({ role: 'team', email: 'dev@juniper.example' }, 'trackers.read', OURS), true);
  assert.equal(may({ role: 'admin', email: 'r@mail.example' }, 'trackers.read'), true);
  assert.equal(may({ role: 'admin', email: 'r@alder.example' }, 'trackers.read', { mode: 'company' }), true, 'on the company’s Tracker too');
  assert.equal(may({ role: 'client', email: 'kate@studio.example' }, 'trackers.read', OURS), false);
  assert.equal(may({ role: SESSION_ROLE, email: 'reader@studio.example' }, 'trackers.read', OURS), false);
  assert.equal(may({ role: COLLECTOR_ROLE, email: 'collector@studio.example' }, 'trackers.read', OURS), false);
  for (const scope of AGENT_SCOPES) assert.equal(may({ role: AGENT_ROLE, scope, email: 'bot@studio.example' }, 'trackers.read', OURS), false, scope);
  assert.deepEqual(rolesThatMay('trackers.read'), [], 'no role alone is sent it');
});
