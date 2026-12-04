// Who is staff (the team and admins, at any email), and what that gives (`server/people.js`); the collector's role and key
// (`people.js`, `personalKeys.js`); a project's Tracker and the company's, and their settings
// (`config.js`). Pure; the calls are integration/eng.test.js's and integration/company.test.js's.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';

import { OWN_ENG_NAMES, readConfig, readEngineering, readHelp } from '../server/config.js';
import { DEFAULT_ENG_NAMES, engNamesOf } from '../server/eng.js';
import { parseInvite, parseRoleChange } from '../server/invites.js';
import {
  COLLECTOR_ROLE,
  ROLES,
  ROLE_ABILITIES,
  SESSION_ROLE,
  abilitiesOf,
  admitted,
  helpFor,
  httpsOnly,
  isStaff,
  may,
  modeOf,
  personAnswer,
  rolesThatMay,
} from '../server/people.js';
import { claimsCollectorKey, claimsPersonalKey, collectorKeyOf, personalKeyOf } from '../server/personalKeys.js';

const OURS = {};
const COMPANY = { mode: 'company' };

test('staff are the team and admins, whatever their email; never a client, a session, the collector or an agent', () => {
  for (const person of [{ role: 'team', email: 'dev@juniper.example' }, { role: 'admin', email: 'pat@mail.example' }, { role: 'team', email: 'rae@alder.example' }, { role: 'team' }]) {
    assert.equal(isStaff(person), true, JSON.stringify(person));
  }
  for (const person of [{ role: 'client', email: 'kate@studio.example' }, { role: SESSION_ROLE, email: 's@studio.example' }, { role: COLLECTOR_ROLE }, { role: 'agent', scope: 'work' }, { role: 'constructor' }, { role: 7 }, null]) {
    assert.equal(isStaff(person), false, JSON.stringify(person));
  }
});

test('the team and admins gain eng.read, help.read and trackers.read on top of their role’s abilities, at any email, on every Tracker; no one else has them', () => {
  assert.deepEqual(abilitiesOf({ role: 'team', email: 'dev@juniper.example' }, OURS), [...ROLE_ABILITIES.team, 'eng.read', 'help.read', 'trackers.read']);
  assert.deepEqual(abilitiesOf({ role: 'admin', email: 'pat@mail.example' }), [...ROLE_ABILITIES.admin, 'eng.read', 'help.read', 'trackers.read']);
  for (const ability of ['eng.read', 'help.read', 'trackers.read']) {
    assert.equal(may({ role: 'team', email: 'pat@mail.example' }, ability, COMPANY), true, `${ability}: the company’s Tracker`);
    assert.equal(may({ role: 'client', email: 'kate@studio.example' }, ability, OURS), false, `${ability}: a client, whatever their email`);
  }
  assert.equal(may({ role: 'team', email: 'rae@alder.example' }, 'eng.ingest', OURS), false, 'staff send no batches');
  assert.deepEqual(rolesThatMay('eng.read'), [], 'no role’s own list reads engineering: it is what the team and admins gain');
  assert.deepEqual(rolesThatMay('help.read'), [], 'nor the team guide');
  const before = [...ROLE_ABILITIES.team];
  const answer = personAnswer({ id: 'p1', name: 'Rae', role: 'team', email: 'rae@mail.example' }, OURS);
  assert.deepEqual(answer, { id: 'p1', name: 'Rae', role: 'team', abilities: [...ROLE_ABILITIES.team, 'eng.read', 'help.read', 'trackers.read'] });
  answer.abilities.push('agent.key');
  assert.deepEqual(ROLE_ABILITIES.team, before);
});

test('the collector sends batches and does nothing else, and is no role a way in can give', () => {
  assert.deepEqual(abilitiesOf({ role: COLLECTOR_ROLE }, OURS), ['eng.ingest']);
  assert.deepEqual(rolesThatMay('eng.ingest'), [COLLECTOR_ROLE]);
  for (const ability of ['tracker.read', 'comment.write', 'item.write', 'eng.read', 'trackers.read']) assert.equal(may({ role: COLLECTOR_ROLE }, ability, OURS), false, ability);
  assert.equal(ROLES.includes(COLLECTOR_ROLE), false);
  assert.ok(parseInvite({ email: 'c@studio.example', name: 'C', role: COLLECTOR_ROLE }).error);
  assert.ok(parseRoleChange({ role: COLLECTOR_ROLE }).error);
});

test('a session’s key and the collector’s are taken over https alone; a person’s is not held to it', () => {
  assert.equal(httpsOnly({ role: SESSION_ROLE }), true);
  assert.equal(httpsOnly({ role: COLLECTOR_ROLE }), true);
  for (const role of ROLES) assert.equal(httpsOnly({ role }), false, role);
  assert.equal(httpsOnly(null), false);
});

test('every Tracker lets in anyone of any role, at any email; the company’s takes no agent', () => {
  assert.equal(modeOf(undefined), 'project');
  assert.equal(modeOf({ mode: 'project' }), 'project');
  assert.equal(modeOf({ mode: 'company' }), 'company');
  assert.equal(modeOf({ mode: 'other' }), 'project');
  for (const person of [{ role: 'client', email: 'kate@client.example' }, { role: 'team', email: 'pat@mail.example' }, { role: 'admin' }, { role: SESSION_ROLE }, { role: COLLECTOR_ROLE }]) {
    for (const config of [OURS, COMPANY, undefined]) assert.equal(admitted(person, config), true, JSON.stringify([person, config]));
  }
  assert.equal(admitted({ role: 'agent', scope: 'work' }, COMPANY), false);
  assert.equal(admitted({ role: 'agent', scope: 'work' }, OURS), true);
});

test('the collector’s key is pmc_ and 64 hex characters; a personal key is never one, nor it a personal key', () => {
  const key = `pmc_${'ab'.repeat(32)}`;
  assert.equal(collectorKeyOf(`Bearer ${key}`), key);
  for (const header of [undefined, '', key, `Bearer pmp_${'ab'.repeat(32)}`, `Bearer ${key}x`, `bearer ${key}`, `Bearer pmc_${'AB'.repeat(32)}`]) assert.equal(collectorKeyOf(header), null, String(header));
  assert.equal(claimsCollectorKey('Bearer pmc_short'), true);
  assert.equal(claimsCollectorKey(`Bearer pmp_${'ab'.repeat(32)}`), false);
  assert.equal(claimsCollectorKey(undefined), false);
  assert.equal(personalKeyOf(`Bearer ${key}`), null);
  assert.equal(claimsPersonalKey(`Bearer ${key}`), false);
});

test('engineering’s settings: a project’s Tracker by default; the company’s names no project; STAFF_DOMAINS is no setting', () => {
  // A Tracker with no names of its own (`null`): the defaults.
  const engNames = DEFAULT_ENG_NAMES;
  const engTimeZone = 'America/New_York';
  assert.deepEqual(readEngineering({}, null).value, { mode: 'project', engProject: null, engNames, engTimeZone });
  assert.deepEqual(readEngineering({ TRACKER_MODE: ' ', ENG_PROJECT: ' juniper ' }, null).value, { mode: 'project', engProject: 'juniper', engNames, engTimeZone });
  assert.deepEqual(readEngineering({ TRACKER_MODE: 'company', STAFF_DOMAINS: 'not even a domain' }, null).value, { mode: 'company', engProject: null, engNames, engTimeZone }, 'an old STAFF_DOMAINS is ignored');
  const errors = (env) => readEngineering(env, null).errors ?? [];
  assert.match(errors({ TRACKER_MODE: 'portfolio' })[0], /^TRACKER_MODE must be one of project or company/);
  assert.match(errors({ TRACKER_MODE: 'company', ENG_PROJECT: 'harbor' })[0], /^ENG_PROJECT is a project’s Tracker’s/);
  assert.match(errors({ ENG_PROJECT: 'Juniper' })[0], /^ENG_PROJECT must be a project’s id/);
  assert.equal(errors({ TRACKER_MODE: 'portfolio', ENG_PROJECT: 'Juniper' }).length, 2, 'every wrong one at once');
  // The time zone work's days are counted in: ENG_TIME_ZONE, the default where unset or empty; a name no zone has refuses.
  assert.equal(readEngineering({ ENG_TIME_ZONE: ' Europe/Berlin ' }, null).value.engTimeZone, 'Europe/Berlin');
  assert.equal(readEngineering({ ENG_TIME_ZONE: '  ' }, null).value.engTimeZone, 'America/New_York');
  assert.deepEqual(errors({ ENG_TIME_ZONE: 'Mars/Olympus' }), ['ENG_TIME_ZONE must be a time zone’s name (America/New_York, Europe/Berlin, UTC): the one work’s days are counted in.']);
  assert.equal(errors({ ENG_PROJECT: 'Juniper', ENG_TIME_ZONE: 'x; DROP' }).length, 2, 'with the rest');
});

test('engineering’s names: ENG_NAMES where it is set, else the Tracker’s own, else the defaults; wrong ones refuse the start', () => {
  const own = { organizations: ['Fernway Studio', 'Ridgeline Labs'], sources: ['AWS', 'Nimbus'] };
  const names = (env, mine = own) => readEngineering(env, mine).value?.engNames;
  assert.deepEqual(names({}), own, 'the Tracker’s own');
  assert.deepEqual(names({}, null), DEFAULT_ENG_NAMES, 'none of its own: the defaults');
  assert.deepEqual(names({ ENG_NAMES: ' ' }), own, 'set to nothing is unset');
  assert.deepEqual(names({ ENG_NAMES: '{"organizations":["Alder Works"]}' }), { organizations: ['Alder Works'], sources: DEFAULT_ENG_NAMES.sources }, 'the setting comes first, either part left out its default');
  assert.deepEqual(names({ ENG_NAMES: '{"sources":["AWS"]}' }, null), { organizations: DEFAULT_ENG_NAMES.organizations, sources: ['AWS'] });
  assert.ok(Object.isFrozen(names({})) && Object.isFrozen(names({}).organizations) && Object.isFrozen(names({}).sources));
  const errors = (env, mine = own) => readEngineering(env, mine).errors ?? [];
  assert.match(errors({ ENG_NAMES: '{' })[0], /^ENG_NAMES must be JSON/);
  assert.match(errors({ ENG_NAMES: '["Alder"]' })[0], /^ENG_NAMES: Engineering’s names are \{ organizations, sources \}/);
  assert.match(errors({ ENG_NAMES: '{"teams":["Alder"]}' })[0], /^ENG_NAMES: Engineering’s names are/);
  assert.match(errors({}, { organizations: [] })[0], /^server\/eng-names\.js: organizations is a list of 1 to 50 distinct names/);
  assert.equal(errors({ ENG_PROJECT: 'Juniper', ENG_NAMES: '{"organizations":["client"],"sources":[]}' }).length, 3, 'every wrong one at once');
  for (const wrong of [[], ['client'], ['other'], ['A', 'A'], [' A'], [''], ['x'.repeat(101)], Array.from({ length: 51 }, (_, i) => `O${i}`), [7], 'A']) {
    assert.match(errors({ ENG_NAMES: JSON.stringify({ organizations: wrong }) })[0] ?? '', /^ENG_NAMES: organizations is a list/, JSON.stringify(wrong));
  }
  for (const wrong of [[], ['AWS', 'AWS'], [''], 'AWS']) {
    assert.match(errors({ ENG_NAMES: JSON.stringify({ sources: wrong }) })[0] ?? '', /^ENG_NAMES: sources is a list/, JSON.stringify(wrong));
  }
  assert.deepEqual(names({ ENG_NAMES: JSON.stringify({ organizations: ['other company'], sources: ['client'] }) }), { organizations: ['other company'], sources: ['client'] }, 'only an organization is never client or other');
});

test('a Tracker’s own names (server/eng-names.js) are read where the copy has them, and are names the server takes', () => {
  assert.equal(OWN_ENG_NAMES === null || engNamesOf(OWN_ENG_NAMES).value !== undefined, true);
  assert.deepEqual(readEngineering({}).value.engNames, engNamesOf(OWN_ENG_NAMES).value);
});

test('the server’s settings carry engineering’s, and a wrong one refuses the start with the rest', () => {
  const { publicKey } = generateKeyPairSync('ed25519');
  const env = {
    APP_URL: 'https://tracker.example',
    HOST_URL: 'https://tracker.example',
    HOST_NAME: 'Launchpad',
    DATABASE_URL: 'postgres://x',
    HOST_PUBLIC_KEY: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  };
  const read = readConfig({ ...env, TRACKER_MODE: 'company' }).value;
  assert.deepEqual([read.mode, read.engProject, Object.hasOwn(read, 'staffDomains')], ['company', null, false]);
  assert.deepEqual(readConfig({ ...env, ENG_NAMES: '{"organizations":["Alder Works"]}' }).value.engNames.organizations, ['Alder Works']);
  assert.match(readConfig({ ...env, ENG_NAMES: '{"organizations":[]}' }).errors[0], /^ENG_NAMES: organizations is a list/);
  assert.match(readConfig({ ...env, TRACKER_MODE: 'portfolio' }).errors[0], /^TRACKER_MODE must be one of/);
  assert.deepEqual([readConfig(env).value.engTimeZone, readConfig({ ...env, ENG_TIME_ZONE: 'UTC' }).value.engTimeZone], ['America/New_York', 'UTC']);
  assert.match(readConfig({ ...env, ENG_TIME_ZONE: 'Nowhere' }).errors[0], /^ENG_TIME_ZONE must be a time zone’s name/);
});

/** A team guide, as an image may be built with one (HELP_URL_DEFAULT) or a deployment may name one (HELP_URL). */
const GUIDE_URL = 'https://guide.example.com/tracker.html';
const GUIDE = { url: GUIDE_URL, onSignIn: false };

test('the team guide is the team’s and admins’, at any email: never a client’s, an agent’s or a session’s; signed out, only where no client signs in', () => {
  const here = { help: GUIDE };
  for (const person of [{ role: 'team', email: 'rae@alder.example' }, { role: 'admin', email: 'pat@mail.example' }, { role: 'team', email: 'dev@juniper.example' }, { role: 'team', email: null }]) {
    assert.equal(helpFor(person, here), GUIDE_URL, JSON.stringify(person));
  }
  for (const person of [{ role: 'client', email: 'kate@studio.example' }, { role: 'agent', scope: 'work' }, { role: SESSION_ROLE }, { role: COLLECTOR_ROLE }]) {
    assert.equal(helpFor(person, here), null, JSON.stringify(person));
  }
  assert.equal(helpFor(null, here), null, 'signed out, the Tracker can’t tell who is reading');
  assert.equal(helpFor(null, { help: { ...GUIDE, onSignIn: true } }), GUIDE_URL, 'unless no client signs in here');
  assert.equal(helpFor({ role: 'admin', email: 'r@studio.example' }, { help: null }), null, 'no guide, no link');
  assert.equal(helpFor(null, { help: null }), null);
  assert.equal(helpFor({ role: 'team', email: 'pat@mail.example' }, { ...COMPANY, help: GUIDE }), GUIDE_URL, 'on the company’s Tracker too');
});

test('the team guide’s settings: the one the image was built with, else none; an https address, or off; the sign-in pages only when asked', () => {
  assert.equal(readHelp({}).value, null, 'an image built with no guide has no Help link');
  assert.equal(readHelp({ HELP_URL: ' ', HELP_URL_DEFAULT: '' }).value, null, 'empty, as compose passes one not set, is left out');
  const built = { HELP_URL_DEFAULT: GUIDE_URL };
  assert.deepEqual(readHelp(built).value, { url: GUIDE_URL, onSignIn: false });
  assert.deepEqual(readHelp({ ...built, HELP_URL: ' ', HELP_ON_SIGN_IN: '' }).value, { url: GUIDE_URL, onSignIn: false }, 'an empty HELP_URL takes the image’s');
  assert.deepEqual(readHelp({ ...built, HELP_URL: ' https://docs.example.com/tracker ', HELP_ON_SIGN_IN: ' YES ' }).value, { url: 'https://docs.example.com/tracker', onSignIn: true });
  assert.deepEqual(readHelp({ HELP_URL: 'https://docs.example.com/tracker' }).value, { url: 'https://docs.example.com/tracker', onSignIn: false });
  assert.deepEqual(readHelp({ ...built, HELP_ON_SIGN_IN: 'no' }).value, { url: GUIDE_URL, onSignIn: false });
  assert.equal(readHelp({ ...built, HELP_URL: 'off' }).value, null);
  assert.equal(readHelp({ ...built, HELP_URL: ' Off ', HELP_ON_SIGN_IN: 'yes' }).value, null);
  const errors = (env) => readHelp(env).errors ?? [];
  for (const bad of ['http://docs.example.com', 'javascript:alert(1)', 'docs.example.com', 'https://user:pw@docs.example.com/']) {
    assert.match(errors({ HELP_URL: bad })[0], /^HELP_URL must be the team guide’s https address/, bad);
    assert.match(errors({ HELP_URL_DEFAULT: bad })[0], /^HELP_URL_DEFAULT must be an https address/, bad);
  }
  for (const bad of ['true', 'y', 'on']) assert.match(errors({ HELP_ON_SIGN_IN: bad })[0], /^HELP_ON_SIGN_IN must be yes or no/, bad);
  assert.equal(errors({ HELP_URL: 'ftp://x', HELP_ON_SIGN_IN: 'maybe' }).length, 2, 'every wrong one at once');
});

test('the server’s settings carry the guide and whether the host signs people in; a wrong one refuses the start', () => {
  const { publicKey } = generateKeyPairSync('ed25519');
  const env = {
    APP_URL: 'https://harbor.tracker.example',
    HOST_URL: 'https://github.com/example-org/harbor',
    HOST_NAME: 'Harbor',
    DATABASE_URL: 'postgres://x',
    HOST_PUBLIC_KEY: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
    HELP_URL_DEFAULT: GUIDE_URL,
  };
  const plain = readConfig(env).value;
  assert.deepEqual([plain.hostSignsIn, plain.help], [true, { url: GUIDE_URL, onSignIn: false }]);
  const internal = readConfig({ ...env, HOST_SIGNS_IN: 'no', HELP_ON_SIGN_IN: 'yes' }).value;
  assert.deepEqual([internal.hostSignsIn, internal.help], [false, { url: GUIDE_URL, onSignIn: true }]);
  assert.equal(readConfig({ ...env, HOST_SIGNS_IN: 'Yes', HELP_URL: 'off' }).value.help, null);
  assert.equal(readConfig({ ...env, HOST_SIGNS_IN: '' }).value.hostSignsIn, true, 'empty is left out');
  assert.deepEqual(readConfig({ ...env, HOST_SIGNS_IN: 'sometimes', HELP_URL: 'http://x' }).errors, [
    'HOST_SIGNS_IN must be yes or no: whether HOST_URL is an app whose Tracker link signs its people in (yes, the default) or only the project’s home, a repository say (no).',
    'HELP_URL must be the team guide’s https address, or off for no Help link; leave it out for the guide the image was built with, if any.',
  ]);
});
