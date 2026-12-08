import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { Ability, Me, TrackerLink } from '../api/types.ts';
import { activityWords, hostOf, projectTrackers, readerWords, switcherShown, trackerHref, trackerIdOf, trackersOf } from './trackers.ts';

const LIST: TrackerLink[] = [
  { id: 'company', name: 'Example Studio (Portfolio, Velocity)', url: 'https://tracker.example', client: false, current: false },
  { id: 'juniper', name: 'Juniper', url: 'https://juniper.tracker.example', client: true, current: true },
  { id: 'harbor', name: 'Harbor', url: 'https://harbor.tracker.example', client: false, current: false },
];
const me = (abilities: Ability[], trackers: unknown = LIST): Me =>
  ({ person: { id: 'p1', name: 'Jo', role: 'team', abilities }, host: { name: 'Juniper', url: 'https://www.juniper.example', google: true, email: true, password: true }, mode: 'project', trackers }) as Me;

test('the list is staff’s alone: without trackers.read, none, whatever the answer holds', () => {
  assert.deepEqual(trackersOf(me(['tracker.read', 'eng.read', 'trackers.read'])), LIST);
  assert.deepEqual(trackersOf(me(['tracker.read', 'comment.write'])), [], 'a client’s page shows none even if a list reached it');
  assert.deepEqual(trackersOf({ ...me(['tracker.read', 'trackers.read']), trackers: undefined }), [], 'a Tracker with no list');
  assert.deepEqual(trackersOf(me(['tracker.read', 'trackers.read'], 'nope')), []);
  assert.deepEqual(trackersOf({ person: null, host: me([]).host }), [], 'signed out');
  assert.deepEqual(trackersOf(undefined), []);
});

test('an entry whose address isn’t a link the page may open is left out', () => {
  const odd = [...LIST, { ...LIST[2], id: 'x', url: 'javascript:alert(1)' }, { ...LIST[2], id: 'y', url: 'http://evil.example' }, { ...LIST[2], id: 'z', url: 'not a url' }];
  assert.deepEqual(trackersOf(me(['trackers.read'], odd)).map(trackerIdOf), ['company', 'juniper', 'harbor']);
});

test('a link is a Tracker’s origin, over https, or http on this machine', () => {
  assert.equal(trackerHref('https://harbor.tracker.example'), 'https://harbor.tracker.example');
  assert.equal(trackerHref('http://127.0.0.1:4310'), 'http://127.0.0.1:4310');
  assert.equal(trackerHref('http://localhost:3000'), 'http://localhost:3000');
  for (const url of ['http://harbor.tracker.example', 'javascript:alert(1)', 'data:text/html,x', 'https://u:p@harbor.tracker.example', '', 'harbor']) assert.equal(trackerHref(url), null, url);
});

test('the switcher shows when there is another Tracker; the front door lists every other one, in order', () => {
  assert.equal(switcherShown(LIST), true);
  assert.equal(switcherShown([LIST[1]]), false, 'this Tracker alone: nowhere to go');
  assert.equal(switcherShown([]), false);
  assert.deepEqual(projectTrackers(LIST).map(trackerIdOf), ['company', 'harbor']);
});

test('an address reads as its host; whose people read it, in a word', () => {
  assert.equal(hostOf('https://juniper.tracker.example'), 'juniper.tracker.example');
  assert.equal(hostOf('http://127.0.0.1:4310'), '127.0.0.1:4310');
  assert.equal(hostOf('nope'), 'nope');
  assert.equal(readerWords({ client: true }), 'Client');
  assert.equal(readerWords({ client: false }), 'Internal');
});

test('a project’s activity, by its Tracker’s id: PRs merged in the last 7 days, or nothing for a Tracker with no project', () => {
  const rows = [{ key: 'juniper', prsMerged: 12 }, { key: 'harbor', prsMerged: 1 }, { key: 'ci', prsMerged: 0 }];
  assert.equal(activityWords('juniper', rows), '12 PRs merged in the last 7 days');
  assert.equal(activityWords('harbor', rows), '1 PR merged in the last 7 days');
  assert.equal(activityWords('ci', rows), 'No PRs merged in the last 7 days');
  assert.equal(activityWords('juniper-checks', rows), null);
  assert.equal(activityWords('harbor', undefined), null);
});

test('a Tracker’s id, under the name the list gives it: id, or contract, its first name', () => {
  assert.equal(trackerIdOf({ id: 'harbor', name: 'Harbor', url: 'https://harbor.tracker.example', client: false, current: false }), 'harbor');
  assert.equal(trackerIdOf({ contract: 'harbor', name: 'Harbor', url: 'https://harbor.tracker.example', client: false, current: false }), 'harbor');
});
