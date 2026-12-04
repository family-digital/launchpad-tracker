import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { ProjectSettings } from '../api/types.ts';
import { SETTINGS_LIMITS, settingsDraftOf, settingsFieldsOf, type AddedList, type SettingsDraft } from './project-settings.ts';
import { DEFAULT_SETTINGS } from './tracker.ts';

/** A stand-in module's list of dates, as a module adds one (src/modules, `lists`). */
const PEALS: AddedList = { key: 'peals', what: 'the peals’ dates', max: 3, title: 'The peals’ dates', hint: 'When the bells ring.', add: '+ Add a peal', one: 'the peals’ date', placeholders: { label: 'e.g. Easter', short: 'e.g. E' }, of: 'the peals', mark: 'Peals' };
const draft = (over: Partial<SettingsDraft> = {}): SettingsDraft => ({ ...settingsDraftOf(DEFAULT_SETTINGS), name: 'Northwind', ...over });
const saved: ProjectSettings = {
  ...DEFAULT_SETTINGS,
  name: 'Northwind',
  client: 'Northwind',
  start: '2026-10-19',
  holds: [{ from: '2026-12-21', to: '2027-01-03', label: 'Holiday hold' }],
  targets: [{ date: '2026-12-01', label: 'First school', short: 'Dec 1', major: true }],
  version: 2,
};

test('the dialog opens on the settings as saved, and a never-saved project with no name', () => {
  const d = settingsDraftOf(saved);
  assert.deepEqual([d.name, d.start, d.paceFrom, d.holds, d.targets[0].major], ['Northwind', '2026-10-19', '', saved.holds, true]);
  assert.notEqual(d.holds, saved.holds, 'its own copy of each list');
  assert.equal(settingsDraftOf(DEFAULT_SETTINGS).name, '', 'not “The project”: the admin names it');
});

test('a save sends every field, trimmed, an empty date as null and blank rows dropped', () => {
  const made = settingsFieldsOf(draft({
    name: '  Northwind ',
    summary: ' Road to launch ',
    start: '2026-10-19',
    holds: [{ from: '2026-12-21', to: '2027-01-03', label: ' Holiday hold ' }, { from: '', to: '', label: '' }],
    targets: [{ date: '2026-12-01', label: 'First school', short: 'Dec 1', major: true }, { date: '', label: '', short: '', major: false }],
  }));
  assert.ok('fields' in made);
  assert.deepEqual(made.fields, {
    name: 'Northwind',
    summary: 'Road to launch',
    client: '',
    planOwner: '',
    start: '2026-10-19',
    paceFrom: null,
    holds: [{ from: '2026-12-21', to: '2027-01-03', label: 'Holiday hold' }],
    targets: [{ date: '2026-12-01', label: 'First school', short: 'Dec 1', major: true }],
  });
});

test('a module’s list of dates: opened as saved, each its own copy, checked after the plan’s dates, sent after them', () => {
  const withPeals = { ...saved, peals: [{ date: '2027-04-04', label: 'Easter', short: 'E' }] } as ProjectSettings;
  const d = settingsDraftOf(withPeals, [], [PEALS]);
  assert.deepEqual(d.lists, { peals: [{ date: '2027-04-04', label: 'Easter', short: 'E' }] });
  assert.notEqual(d.lists.peals[0], (withPeals as unknown as { peals: object[] }).peals[0], 'its own copy of each row');
  assert.deepEqual(settingsDraftOf(saved, [], [PEALS]).lists, { peals: [] }, 'none saved: empty');
  assert.deepEqual(settingsDraftOf(withPeals).lists, {}, 'no module: none');
  const made = settingsFieldsOf({ ...d, lists: { peals: [{ date: '2027-04-04', label: ' Easter Sunday ', short: '' }, { date: '', label: '', short: '' }] } }, [], [PEALS]);
  assert.ok('fields' in made);
  assert.deepEqual(Object.keys(made.fields).slice(-2), ['targets', 'peals'], 'after the plan’s dates');
  assert.deepEqual(made.fields.peals, [{ date: '2027-04-04', label: 'Easter Sunday', short: 'Easter Sunday' }], 'trimmed, a blank row dropped, the short name the label’s');
  const said = (rows: SettingsDraft['lists']['peals'], over: Partial<SettingsDraft> = {}) => {
    const out = settingsFieldsOf({ ...d, ...over, lists: { peals: rows } }, [], [PEALS]);
    return 'error' in out ? out.error : null;
  };
  assert.equal(said([{ date: '', label: 'Easter', short: 'E' }]), 'The peals’ date 1 needs a date.');
  assert.equal(said([{ date: '2027-04-04', label: '', short: 'E' }]), 'The peals’ date 1 needs a name.');
  assert.equal(said([{ date: '2027-04-04', label: 'Easter', short: 'x'.repeat(31) }]), 'The peals’ date 1’s short name is at most 30 characters.');
  assert.equal(said(Array.from({ length: 4 }, (_, i) => ({ date: `2027-04-0${i + 1}`, label: `P${i}`, short: '' }))), 'At most 3 of the peals’ dates.');
  assert.equal(said([{ date: '', label: 'Easter', short: 'E' }], { targets: [{ date: '2026-12-01', label: '', short: '', major: true }] }), 'The plan’s date 1 needs a name.', 'the plan’s dates first');
  assert.ok('fields' in settingsFieldsOf({ ...d, lists: { peals: [{ date: '', label: 'x', short: '' }] } }), 'no module: not checked, not sent');
});

test('a module’s text setting: opened as saved, checked after the project’s own, sent last and trimmed', () => {
  const bell = [{ key: 'bellTone', label: 'The bell’s tone', max: 20 }];
  const withTone = { ...saved, bellTone: 'C sharp' } as ProjectSettings;
  assert.deepEqual(settingsDraftOf(withTone, bell).added, { bellTone: 'C sharp' });
  assert.deepEqual(settingsDraftOf(saved, bell).added, { bellTone: '' }, 'none saved: empty');
  assert.deepEqual(settingsDraftOf(withTone).added, {}, 'no module: none');
  const made = settingsFieldsOf({ ...settingsDraftOf(withTone, bell), added: { bellTone: '  D ' } }, bell);
  assert.ok('fields' in made);
  assert.deepEqual(Object.entries(made.fields).at(-1), ['bellTone', 'D']);
  const long = { ...settingsDraftOf(withTone, bell), added: { bellTone: 'x'.repeat(21) } };
  assert.deepEqual(settingsFieldsOf(long, bell), { error: 'The bell’s tone is at most 20 characters.' });
  assert.deepEqual(settingsFieldsOf({ ...long, planOwner: 'x'.repeat(101) }, bell), { error: 'Whose plan it is is at most 100 characters.' }, 'the project’s own first');
  assert.deepEqual(settingsFieldsOf({ ...long, start: '19 Oct' }, bell), { error: 'The bell’s tone is at most 20 characters.' }, 'before the dates');
  assert.ok('fields' in settingsFieldsOf(long), 'no module: not checked, not sent');
});

test('what the server would refuse is said in words before anything is sent', () => {
  const said = (d: SettingsDraft) => {
    const made = settingsFieldsOf(d);
    return 'error' in made ? made.error : null;
  };
  assert.equal(said(draft({ name: '  ' })), 'Give the project a name.');
  assert.equal(said(draft({ summary: 'x'.repeat(SETTINGS_LIMITS.summary + 1) })), 'The summary is at most 300 characters.');
  assert.equal(said(draft({ start: '19 Oct' })), 'Week 1 must be a date.');
  assert.equal(said(draft({ holds: [{ from: '2027-01-03', to: '2026-12-21', label: '' }] })), 'Hold 1 ends before it starts.');
  assert.equal(said(draft({ holds: [{ from: '2026-12-21', to: '', label: 'Holiday' }] })), 'Hold 1 needs the day it starts and the day it ends.');
  assert.equal(said(draft({ targets: [{ date: '2026-12-01', label: '', short: 'Dec 1', major: true }] })), 'The plan’s date 1 needs a name.');
  assert.equal(said(draft({ targets: [{ date: '', label: 'GA', short: 'GA', major: false }] })), 'The plan’s date 1 needs a date.');
  assert.equal(said(draft({ targets: [{ date: '2027-03-31', label: 'GA', short: 'x'.repeat(31), major: false }] })), 'The plan’s date 1’s short name is at most 30 characters.');
  const many = Array.from({ length: SETTINGS_LIMITS.holds + 1 }, (_, i) => ({ from: `2027-02-${String(i + 1).padStart(2, '0')}`, to: `2027-02-${String(i + 1).padStart(2, '0')}`, label: '' }));
  assert.equal(said(draft({ holds: many })), 'At most 10 holds.');
  assert.equal(said(draft()), null);
});

test('a date left with no short name takes the label’s first 30 characters, as the server makes it', () => {
  const long = 'First school-facing use, with every family signed in';
  const made = settingsFieldsOf(draft({
    targets: [{ date: '2026-12-01', label: 'First school', short: '', major: true }, { date: '2027-01-15', label: long, short: '  ', major: false }],
  }));
  assert.ok('fields' in made);
  assert.deepEqual(made.fields.targets.map((x) => x.short), ['First school', long.slice(0, 30)]);
});
