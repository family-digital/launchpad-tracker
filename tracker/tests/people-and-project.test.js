// Who may do what (`server/people.js`), the project's settings
// (`server/project.js`) and the server's own settings (`server/config.js`).
// Pure; the calls are the integration suites'.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';

import { readConfig } from '../server/config.js';
import { MODULES } from '../server/modules.js';
import { AGENT_ROLE, AGENT_SCOPES, AGENT_SCOPE_ABILITIES, ROLES, ROLE_ABILITIES, SESSION_ROLE, abilitiesOf, abilityTables, admitted, grantOf, grantsThatMay, httpsOnly, isAgent, may, personAnswer, rolesThatMay } from '../server/people.js';
import { PROJECT_DEFAULTS, PROJECT_SAYS, parseProjectSettings, projectAnswer, projectDefaultsOf } from '../server/project.js';

/** Who may do what with no module (server/modules.js): what a copy without any holds. */
const PLAIN = abilityTables([]);
/** What this Tracker's modules add to the tables: none in a copy without modules. */
const named = (tables) => new Set([...Object.values(tables.roles), ...Object.values(tables.scopes)].flat());
const ADDED = new Set([...named(abilityTables(MODULES))].filter((x) => !named(PLAIN).has(x)));
/** `list` without what a module added: the live tables' answers as a copy without modules gives them. */
const plain = (list) => list.filter((x) => !ADDED.has(x));
const plainScopes = (list) => list.filter((x) => PLAIN.scopeNames.includes(x));
const plainGrants = (list) => list.filter((g) => !g.startsWith(`${AGENT_ROLE}:`) || PLAIN.scopeNames.includes(g.slice(AGENT_ROLE.length + 1)));

test('a client reads and comments; the team also changes items and owns tasks; an admin also runs the project, its people and its agents', () => {
  assert.deepEqual(PLAIN.roles.client, ['tracker.read', 'comment.write']);
  assert.deepEqual(PLAIN.roles.team, ['tracker.read', 'comment.write', 'queue.read', 'item.write', 'task.own']);
  assert.deepEqual(PLAIN.roles.admin, ['tracker.read', 'comment.write', 'queue.read', 'item.write', 'task.own', 'agent.key', 'agents.manage', 'tracker.import', 'project.change', 'people.invite']);
  assert.deepEqual(PLAIN.roles.session, ['tracker.read', 'comment.write', 'queue.read', 'item.write', 'task.own']);
  assert.deepEqual(PLAIN.roles.collector, ['eng.ingest']);
  assert.deepEqual(PLAIN.scopeNames, ['read', 'comment', 'work', 'client']);
  assert.deepEqual(PLAIN.scopes.read, ['tracker.read', 'queue.read']);
  assert.deepEqual(PLAIN.scopes.comment, ['tracker.read', 'queue.read', 'comment.write']);
  assert.deepEqual(PLAIN.scopes.work, ['tracker.read', 'queue.read', 'comment.write', 'item.write', 'task.own']);
  assert.deepEqual(PLAIN.scopes.client, ['tracker.read']);
  assert.deepEqual(PLAIN.notOnCompany, ['agents.manage']);
});

test('the tables are the plain ones with what this Tracker’s modules add', () => {
  const tables = abilityTables(MODULES);
  assert.deepEqual(ROLE_ABILITIES, tables.roles);
  assert.deepEqual(AGENT_SCOPES, tables.scopeNames);
  assert.deepEqual(AGENT_SCOPE_ABILITIES, tables.scopes);
  for (const [role, abilities] of Object.entries(PLAIN.roles)) for (const ability of abilities) assert.ok(ROLE_ABILITIES[role].includes(ability), `${role}: ${ability}`);
  assert.ok(Object.isFrozen(ROLE_ABILITIES) && Object.isFrozen(ROLE_ABILITIES.client) && Object.isFrozen(AGENT_SCOPE_ABILITIES.read));
});

test('a module adds abilities where it says: to a client and so to everyone above, to the team, an admin, a session, an agent scope, a scope of its own, and what the company’s Tracker takes away', () => {
  const given = [];
  const ringer = ({ read }) => {
    given.push(read);
    read.push('bell.stolen');
    return { ringer: [...read.slice(0, -1), 'bell.ring'] };
  };
  const bell = { abilities: { client: ['bell.ring'], team: ['bell.hang'], admin: ['bell.cast'], session: ['bell.toll'], scopes: { work: ['bell.toll'], client: ['bell.hear'], ringer: ['bell.toll'] }, newScopes: ringer, notOnCompany: ['bell.hang'] } };
  const clapper = { abilities: { newScopes: () => ({ clapper: ['tracker.read'] }) } };
  const quiet = { name: 'quiet' };
  const tables = abilityTables([bell, clapper, quiet]);
  assert.deepEqual(tables.roles.client, ['tracker.read', 'comment.write', 'bell.ring']);
  assert.deepEqual(tables.roles.team, ['tracker.read', 'comment.write', 'bell.ring', 'queue.read', 'item.write', 'task.own', 'bell.hang']);
  assert.deepEqual(tables.roles.admin, [...tables.roles.team, 'agent.key', 'agents.manage', 'tracker.import', 'project.change', 'people.invite', 'bell.cast']);
  assert.deepEqual(tables.roles.session, ['tracker.read', 'comment.write', 'bell.ring', 'queue.read', 'item.write', 'task.own', 'bell.toll']);
  assert.deepEqual(tables.roles.collector, ['eng.ingest'], 'the collector sends batches and nothing else, whatever a module adds');
  assert.deepEqual(tables.scopes.work, ['tracker.read', 'queue.read', 'comment.write', 'item.write', 'task.own', 'bell.toll']);
  assert.deepEqual(tables.scopes.read, PLAIN.scopes.read, 'a module given what read holds can’t change read');
  assert.deepEqual(given, [['tracker.read', 'queue.read', 'bell.stolen']], 'a scope of its own is built on what the read scope holds, asked once');
  assert.deepEqual(tables.scopes.client, ['tracker.read', 'bell.hear']);
  assert.deepEqual(tables.scopes.ringer, ['tracker.read', 'queue.read', 'bell.ring', 'bell.toll'], 'and takes what a module adds to it');
  assert.deepEqual(tables.scopes.clapper, ['tracker.read']);
  assert.deepEqual(tables.scopeNames, ['read', 'comment', 'work', 'ringer', 'clapper', 'client'], 'the modules’ own scopes, in their order, before client, which is offered last');
  assert.deepEqual(tables.notOnCompany, ['agents.manage', 'bell.hang']);
  assert.deepEqual(abilityTables([quiet]), PLAIN, 'a module that adds none changes none');
});

test('an agent may do what its scope says and no more: never an admin’s ability, engineering, or anything with no scope', () => {
  const agent = (scope) => abilitiesOf({ role: AGENT_ROLE, scope });
  assert.deepEqual(plainScopes(AGENT_SCOPES), ['read', 'comment', 'work', 'client']);
  assert.equal(AGENT_SCOPES.at(-1), 'client', 'offered last, whatever a module adds');
  assert.deepEqual(plain(agent('read')), ['tracker.read', 'queue.read']);
  assert.deepEqual(plain(agent('comment')), ['tracker.read', 'queue.read', 'comment.write']);
  assert.deepEqual(plain(agent('work')), ['tracker.read', 'queue.read', 'comment.write', 'item.write', 'task.own']);
  assert.deepEqual(plain(agent('client')), ['tracker.read']);
  for (const scope of [undefined, null, 'admin', 'everything', '__proto__', 'constructor']) assert.deepEqual(agent(scope), [], String(scope));
  for (const scope of AGENT_SCOPES) {
    for (const ability of ['agent.key', 'agents.manage', 'tracker.import', 'project.change', 'people.invite', 'eng.read', 'eng.ingest']) {
      assert.equal(may({ role: AGENT_ROLE, scope, email: 'bot@studio.example' }, ability, {}), false, `${scope}: ${ability}`);
    }
  }
  assert.equal(ROLES.includes(AGENT_ROLE), false, 'no way in gives the role');
  assert.deepEqual([isAgent({ role: AGENT_ROLE }), isAgent({ role: 'team' }), isAgent(null)], [true, false, false]);
  assert.equal(httpsOnly({ role: AGENT_ROLE, scope: 'read' }), true, 'its key is taken over https alone');
});

test('the company’s Tracker has no agents: an agent may do nothing there, is never admitted, and no one manages agents', () => {
  const company = { mode: 'company' };
  assert.deepEqual(abilitiesOf({ role: AGENT_ROLE, scope: 'work' }, company), []);
  assert.equal(admitted({ role: AGENT_ROLE, scope: 'read' }, company), false);
  assert.equal(admitted({ role: AGENT_ROLE, scope: 'read' }, { mode: 'project' }), true);
  assert.equal(may({ role: 'admin', email: 'ada@studio.example' }, 'agents.manage', company), false);
  assert.equal(may({ role: 'admin', email: 'ada@studio.example' }, 'people.invite', company), true, 'the rest of an admin’s abilities stand');
  assert.equal(may({ role: 'admin' }, 'agents.manage', { mode: 'project' }), true);
});

test('a grant is a role, or an agent’s role and scope; who may own a task is asked by grant', () => {
  assert.deepEqual([grantOf({ role: 'team' }), grantOf({ role: AGENT_ROLE, scope: 'work' }), grantOf(null)], ['team', 'agent:work', null]);
  assert.deepEqual(plainGrants(grantsThatMay('task.own')), ['team', 'admin', 'session', 'agent:work']);
  assert.deepEqual(plainGrants(grantsThatMay('comment.write')), ['client', 'team', 'admin', 'session', 'agent:comment', 'agent:work']);
});

test('each role holds every ability of the one below it', () => {
  for (const ability of ROLE_ABILITIES.client) assert.ok(may({ role: 'team' }, ability), ability);
  for (const ability of ROLE_ABILITIES.team) assert.ok(may({ role: 'admin' }, ability), ability);
});

test('no one, or a role not in the table, may do nothing', () => {
  for (const person of [null, undefined, {}, { role: 'owner' }, { role: '__proto__' }, { role: 'constructor' }, { role: 7 }]) {
    assert.deepEqual(abilitiesOf(person), [], JSON.stringify(person));
    assert.equal(may(person, 'tracker.read'), false);
  }
});

test('the team, an admin and a session may own a task and change items; no ability keeps approved or done from any of them', () => {
  assert.deepEqual(rolesThatMay('task.own'), ['team', 'admin', 'session']);
  assert.deepEqual(rolesThatMay('task.signoff'), []);
  assert.deepEqual(rolesThatMay('tracker.read'), ['client', 'team', 'admin', 'session']);
  assert.deepEqual(rolesThatMay('item.write'), ['team', 'admin', 'session']);
});

test('a session reads, comments, changes items and owns the tasks it takes; it runs nothing, and is no role a way in can give', () => {
  assert.deepEqual(abilitiesOf({ role: SESSION_ROLE }), [...ROLE_ABILITIES.session]);
  assert.deepEqual(PLAIN.roles.session, ['tracker.read', 'comment.write', 'queue.read', 'item.write', 'task.own']);
  assert.deepEqual(plain(abilitiesOf({ role: 'team' }).filter((a) => !abilitiesOf({ role: SESSION_ROLE }).includes(a))), ['eng.read', 'help.read', 'trackers.read'], 'the team’s, but for what staff gain');
  assert.equal(ROLES.includes(SESSION_ROLE), false);
  assert.deepEqual(rolesThatMay('nothing'), []);
});

test('an agent of the client scope, a channel answerer’s key, reads as a client does: tracker.read alone, never the queue, a comment or a write', () => {
  const answerer = { role: AGENT_ROLE, scope: 'client' };
  assert.deepEqual(abilitiesOf(answerer), ['tracker.read']);
  // Every ability it has, a client person has too, and the one that decides what a read holds (`queue.read`) neither has.
  for (const ability of abilitiesOf(answerer)) assert.equal(may({ role: 'client' }, ability), true, ability);
  assert.deepEqual([may(answerer, 'queue.read'), may({ role: 'client' }, 'queue.read')], [false, false]);
  for (const ability of ['queue.read', 'comment.write', 'item.write', 'task.own', 'agent.key', 'agents.manage', 'tracker.import', 'project.change', 'people.invite', 'eng.read', 'eng.ingest', 'help.read', 'trackers.read']) {
    assert.equal(may(answerer, ability), false, ability);
  }
  assert.deepEqual(abilitiesOf({ ...answerer, email: 'bot@studio.example' }, {}), ['tracker.read'], 'no email makes it staff');
  assert.deepEqual(abilitiesOf(answerer, { mode: 'company' }), [], 'none on the company’s Tracker');
  assert.equal(grantOf(answerer), 'agent:client', 'a grant of its own, never the client role’s');
  assert.ok(grantsThatMay('tracker.read').includes('agent:client'));
  for (const ability of ['queue.read', 'comment.write', 'item.write', 'task.own']) assert.equal(grantsThatMay(ability).includes('agent:client'), false, ability);
  assert.equal(httpsOnly(answerer), true, 'its key is taken over https alone');
  assert.deepEqual(personAnswer({ id: 'a1', name: 'Channel answerer', ...answerer }), { id: 'a1', name: 'Channel answerer', role: AGENT_ROLE, abilities: ['tracker.read'] });
});

test('a person is answered with their abilities, a copy the caller can’t change the table through', () => {
  const answer = personAnswer({ id: 'p1', name: 'Kate', role: 'client', email: 'kate@client.example' });
  const before = [...ROLE_ABILITIES.client];
  assert.deepEqual(answer, { id: 'p1', name: 'Kate', role: 'client', abilities: before });
  answer.abilities.push('item.write');
  assert.deepEqual(ROLE_ABILITIES.client, before);
  const agent = personAnswer({ id: 'a1', name: 'Release bot', role: AGENT_ROLE, scope: 'read' });
  agent.abilities.push('item.write');
  assert.deepEqual(abilitiesOf({ role: AGENT_ROLE, scope: 'read' }), ['tracker.read', 'queue.read']);
});

const settings = (change = {}) => parseProjectSettings({ ifVersion: 0, ...change });

test('settings left out take their defaults, and text is trimmed', () => {
  assert.deepEqual(settings({ name: '  Meridian ' }).value, { settings: { ...PROJECT_DEFAULTS, name: 'Meridian' }, ifVersion: 0 });
});

test('the plan’s dates and the holds are kept in date order, a short label from the label when left out', () => {
  const { targets, holds } = settings({
    targets: [{ date: '2027-01-22', label: 'Launch', major: true }, { date: '2026-12-01', label: 'First school', short: 'Dec 1' }],
    holds: [{ from: '2027-07-01', to: '2027-07-07' }, { from: '2026-12-21', to: '2027-01-03', label: 'Holidays' }],
  }).value.settings;
  assert.deepEqual(targets, [{ date: '2026-12-01', label: 'First school', short: 'Dec 1', major: false }, { date: '2027-01-22', label: 'Launch', short: 'Launch', major: true }]);
  assert.deepEqual(holds.map((h) => h.label), ['Holidays', '']);
});

test('every setting is refused in words when it can’t be', () => {
  const cases = [
    [{ ifVersion: undefined }, PROJECT_SAYS.noVersion],
    [{ ifVersion: -1 }, PROJECT_SAYS.noVersion],
    [{ name: '' }, PROJECT_SAYS.name],
    [{ name: 'x'.repeat(101) }, PROJECT_SAYS.name],
    [{ summary: 7 }, 'summary is text, at most 300 characters.'],
    [{ client: 'x'.repeat(101) }, 'client is text, at most 100 characters.'],
    [{ start: '2026-10-20' }, PROJECT_SAYS.startMonday],
    [{ start: '2026-02-30' }, 'start must be a date, YYYY-MM-DD.'],
    [{ paceFrom: 'soon' }, 'paceFrom must be a date, YYYY-MM-DD.'],
    [{ holds: [{ from: '2027-01-03', to: '2026-12-21' }] }, 'Hold 1 ends before it starts. Check the dates.'],
    [{ holds: 'December' }, 'holds is a list of at most 10.'],
    [{ targets: Array.from({ length: 13 }, () => ({ date: '2027-01-01', label: 'x' })) }, 'targets is a list of at most 12.'],
    [{ targets: [{ date: '2027-01-01' }] }, 'target 1 needs a label, up to 100 characters.'],
    [{ targets: [{ date: 'Jan 1', label: 'x' }] }, 'target 1’s date must be a date, YYYY-MM-DD.'],
    [{ targets: [{ date: '2027-01-01', label: 'x', major: 'yes' }] }, 'target 1’s major must be true or false.'],
    [{ targets: [{ date: '2027-01-01', label: 'x', short: 'y'.repeat(31) }] }, 'target 1’s short label is at most 30 characters.'],
    [{ targets: [{ date: '2027-01-01', label: 'x', when: 'soon' }] }, 'when isn’t a field of target 1.'],
    [{ owner: 'Sam' }, 'owner isn’t one of the project’s settings.'],
    [{ peals: [] }, 'peals isn’t one of the project’s settings.'],
    [{ words: 'x' }, 'words is an object: { client }, each a word or a few.'],
    [{ words: { bell: 'x' } }, 'bell isn’t one of the words: client is.'],
    [{ words: { client: '1x' } }, 'words.client is a word or a few, letters first, up to 30 characters.'],
  ];
  for (const [change, error] of cases) assert.deepEqual(settings(change), { error }, JSON.stringify(change));
  assert.deepEqual(parseProjectSettings(['x']), { error: PROJECT_SAYS.shape });
});

test('the project’s words: none until one is set, a word set kept, an empty one today’s word', () => {
  assert.equal('words' in settings({}).value.settings, false);
  assert.deepEqual(settings({ words: { client: ' customer ' } }).value.settings.words, { client: 'customer' });
  assert.equal('words' in settings({ words: { client: '' } }).value.settings, false, 'none set: none kept');
  assert.equal('words' in settings({ words: null }).value.settings, false);
});

test('a module’s text settings: empty unless set, last among the defaults, checked after the project’s own, refused in the same words', () => {
  assert.deepEqual(Object.keys(PROJECT_DEFAULTS), ['name', 'summary', 'client', 'planOwner', 'start', 'paceFrom', 'holds', 'targets']);
  const bell = { name: 'bell', settings: { texts: { bellTone: 20, bellRoom: 50 }, said: 'the bell’s tone and room' } };
  assert.deepEqual(projectDefaultsOf([bell]), { ...PROJECT_DEFAULTS, bellTone: '', bellRoom: '' });
  assert.deepEqual(Object.keys(projectDefaultsOf([bell])).slice(-2), ['bellTone', 'bellRoom']);
  assert.deepEqual(projectDefaultsOf(), PROJECT_DEFAULTS);
  assert.ok(Object.isFrozen(projectDefaultsOf([bell])));
  const ringing = (change) => parseProjectSettings({ ifVersion: 0, ...change }, [bell]);
  assert.deepEqual(ringing({ bellTone: ' C sharp ' }).value.settings, { ...PROJECT_DEFAULTS, bellTone: 'C sharp', bellRoom: '' });
  assert.deepEqual(Object.keys(ringing({}).value.settings), ['name', 'summary', 'client', 'planOwner', 'bellTone', 'bellRoom', 'start', 'paceFrom', 'holds', 'targets'], 'after the project’s texts');
  assert.deepEqual(ringing({ bellTone: 'x'.repeat(21) }), { error: 'bellTone is text, at most 20 characters.' });
  assert.deepEqual(ringing({ bellRoom: 7 }), { error: 'bellRoom is text, at most 50 characters.' });
  assert.deepEqual(ringing({ planOwner: 'x'.repeat(101), bellTone: 'x'.repeat(21) }), { error: 'planOwner is text, at most 100 characters.' }, 'the project’s own first');
  assert.deepEqual(ringing({ bellTone: 'x'.repeat(21), start: '2026-02-30' }), { error: 'bellTone is text, at most 20 characters.' }, 'before the dates');
  assert.deepEqual(parseProjectSettings({ ifVersion: 0, bellTone: 'C' }), { error: 'bellTone isn’t one of the project’s settings.' }, 'without the module, no such setting');
  const answer = projectAnswer({ settings: { name: 'Meridian', bellTone: 'C' }, version: 1 }, [bell]);
  assert.deepEqual(Object.keys(answer), ['name', 'summary', 'client', 'planOwner', 'start', 'paceFrom', 'holds', 'targets', 'bellTone', 'bellRoom', 'version', 'updatedAt', 'updatedBy']);
  assert.deepEqual([answer.bellTone, answer.bellRoom], ['C', '']);
});

test('a module’s lists of dates and words: its lists empty unless set, before its texts, after the project’s lists, rows as a target’s', () => {
  const bell = { name: 'bell', settings: { lists: { peals: { max: 2, label: 'peal' } }, texts: { bellTone: 20 }, words: ['bell'] } };
  assert.deepEqual(projectDefaultsOf([bell]), { ...PROJECT_DEFAULTS, peals: [], bellTone: '' });
  assert.deepEqual(Object.keys(projectDefaultsOf([bell])).slice(-2), ['peals', 'bellTone']);
  const ringing = (change) => parseProjectSettings({ ifVersion: 0, ...change }, [bell]);
  const { peals } = ringing({ peals: [{ date: '2027-03-31', label: 'Easter' }, { date: '2027-01-01', label: 'New year', short: 'NY' }] }).value.settings;
  assert.deepEqual(peals, [{ date: '2027-01-01', label: 'New year', short: 'NY' }, { date: '2027-03-31', label: 'Easter', short: 'Easter' }]);
  assert.deepEqual(Object.keys(ringing({}).value.settings), ['name', 'summary', 'client', 'planOwner', 'bellTone', 'start', 'paceFrom', 'holds', 'targets', 'peals'], 'after the project’s lists');
  const cases = [
    [{ peals: Array.from({ length: 3 }, () => ({ date: '2027-01-01', label: 'x' })) }, 'peals is a list of at most 2.'],
    [{ peals: 'x' }, 'peals is a list of at most 2.'],
    [{ peals: ['x'] }, 'peals 1 must be an object.'],
    [{ peals: [{ date: '2027-01-01', label: 'x', major: true }] }, 'major isn’t a field of peal 1.'],
    [{ peals: [{ date: 'soon', label: 'x' }] }, 'peal 1’s date must be a date, YYYY-MM-DD.'],
    [{ peals: [{ date: '2027-01-01' }] }, 'peal 1 needs a label, up to 100 characters.'],
    [{ peals: [{ date: '2027-01-01', label: 'x', short: 'y'.repeat(31) }] }, 'peal 1’s short label is at most 30 characters.'],
    [{ targets: [{ date: '2027-01-01' }], peals: ['x'] }, 'target 1 needs a label, up to 100 characters.'],
    [{ words: 'x' }, 'words is an object: { client, bell }, each a word or a few.'],
    [{ words: { team: 'x' } }, 'team isn’t one of the words: client and bell are.'],
    [{ words: { bell: '1x' } }, 'words.bell is a word or a few, letters first, up to 30 characters.'],
  ];
  for (const [change, error] of cases) assert.deepEqual(ringing(change), { error }, JSON.stringify(change));
  assert.deepEqual(ringing({ words: { bell: 'chime' } }).value.settings.words, { client: '', bell: 'chime' });
  assert.deepEqual(parseProjectSettings({ ifVersion: 0, peals: [] }), { error: 'peals isn’t one of the project’s settings.' }, 'without the module, no such setting');
  assert.deepEqual(parseProjectSettings({ ifVersion: 0, words: { bell: 'chime' } }), { error: 'bell isn’t one of the words: client is.' });
});

test('the answer is the defaults under what was saved, so a setting added later reads as its default', () => {
  assert.deepEqual(projectAnswer(undefined), { ...PROJECT_DEFAULTS, version: 0, updatedAt: null, updatedBy: null });
  const saved = projectAnswer({ settings: { name: 'Meridian' }, version: 2, updated_at: '2026-11-19T21:00:00Z', updated_by: 'p1' });
  assert.deepEqual([saved.name, saved.targets, saved.version, saved.updatedAt, saved.updatedBy], ['Meridian', [], 2, '2026-11-19T21:00:00.000Z', 'p1']);
});

const publicKey = generateKeyPairSync('ed25519').publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
const env = {
  APP_URL: 'https://tracker.example.com/',
  HOST_URL: 'https://app.example.com/office',
  HOST_NAME: 'Meridian',
  DATABASE_URL: 'postgres://tracker@db/tracker',
  HOST_PUBLIC_KEY: publicKey,
};

test('the server’s settings: APP_URL as its origin, Secure cookies over HTTPS, 12-hour sessions by default', () => {
  const config = readConfig(env).value;
  assert.deepEqual([config.appUrl, config.hostUrl, config.secure, config.sessionMs, config.port, config.databaseSsl], [
    'https://tracker.example.com', 'https://app.example.com/office', true, 12 * 3_600_000, 3000, false,
  ]);
  assert.equal(readConfig({ ...env, APP_URL: 'http://localhost:5173' }).value.secure, false);
  assert.deepEqual(readConfig({ ...env, DATABASE_SSL: 'require' }).value.databaseSsl, { rejectUnauthorized: true });
});

test('a deployment missing its settings is told every one at once; a host app is all its settings or none', () => {
  const { errors } = readConfig({ PORT: 'eighty', SESSION_HOURS: '0' });
  assert.equal(errors.length, 4, errors.join(' | '));
  for (const name of ['APP_URL', 'DATABASE_URL', 'PORT', 'SESSION_HOURS']) assert.ok(errors.some((e) => e.startsWith(name)), name);
  for (const one of ['HOST_URL', 'HOST_NAME', 'HOST_PUBLIC_KEY', 'HOST_PUBLIC_KEY_NEXT', 'HOST_SIGNS_IN']) {
    const named = readConfig({ PORT: 'eighty', SESSION_HOURS: '0', [one]: one === 'HOST_SIGNS_IN' ? 'yes' : 'x' }).errors;
    for (const name of ['HOST_URL', 'HOST_NAME', 'HOST_PUBLIC_KEY'].filter((n) => n !== one)) assert.ok(named.some((e) => e.startsWith(name)), `${one} set: ${name} named too`);
  }
  assert.match(readConfig({ ...env, APP_URL: 'ftp://x' }).errors[0], /^APP_URL/);
});

test('LOCAL_ONLY: no unless set, and yes only where APP_URL is plain HTTP on this machine', () => {
  assert.equal(readConfig(env).value.localOnly, false);
  for (const appUrl of ['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000']) {
    assert.equal(readConfig({ ...env, APP_URL: appUrl, LOCAL_ONLY: 'yes' }).value.localOnly, true, appUrl);
    assert.equal(readConfig({ ...env, APP_URL: appUrl, LOCAL_ONLY: 'No' }).value.localOnly, false, appUrl);
  }
  // Anywhere else other machines may reach it, so a key that works unattended stays https alone.
  for (const appUrl of ['https://tracker.example.com', 'https://localhost:3443', 'http://192.0.2.10:3000', 'http://tracker.localhost:3000']) {
    const { errors } = readConfig({ ...env, APP_URL: appUrl, LOCAL_ONLY: 'yes' });
    assert.deepEqual(errors, [`LOCAL_ONLY=yes is for a Tracker this machine alone reaches, at http://localhost:<port> (or 127.0.0.1, or [::1]); APP_URL is ${new URL(appUrl).origin}.`], appUrl);
  }
  assert.ok(readConfig({ ...env, LOCAL_ONLY: 'maybe' }).errors.some((e) => e.startsWith('LOCAL_ONLY must be yes or no')));
  // With no APP_URL, APP_URL alone is named.
  const { errors } = readConfig({ ...env, APP_URL: '', LOCAL_ONLY: 'yes' });
  assert.deepEqual(errors.map((e) => e.split(' ')[0]), ['APP_URL']);
});
