// The modules (server/modules.js), pure: which files in the modules' folder are modules, how they are read, and what
// their settings, their part of /api/me and their running parts come to, over stand-ins. What a module adds to who
// may do what is `people-and-project.test.js`'s, to the MCP tools `mcp-tools.test.js`'s, and to a running Tracker's
// calls and surface `integration/modules.test.js`'s.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { MODULES, loadModules, moduleFiles, moduleMe, readModuleConfig, startModules } from '../server/modules.js';

const STAND_INS = new URL('./fixtures/modules/', import.meta.url);

const IMPORT_RE = /^\s*(?:import|export)\s[^;]*?\sfrom\s+['"](\.{1,2}\/[^'"]+)['"]|^\s*import\s+['"](\.{1,2}\/[^'"]+)['"]/gm;
/** Every file `file` (a URL) imports by a relative path, directly or not; a dynamic import waits for nothing as the Tracker starts. */
function importsOf(file, seen = new Set()) {
  for (const m of readFileSync(file, 'utf8').matchAll(IMPORT_RE)) {
    const next = new URL(m[1] ?? m[2], file);
    if (seen.has(next.href)) continue;
    seen.add(next.href);
    importsOf(next, seen);
  }
  return seen;
}

test('a module is a .js file in the folder, by name; a hidden file or another kind is none, and no folder is no module', () => {
  assert.deepEqual(moduleFiles(STAND_INS), ['anvil.js', 'bell.js']);
  assert.deepEqual(moduleFiles(new URL('./no-such-folder/', STAND_INS)), []);
  assert.throws(() => moduleFiles(new URL('./notes.txt', STAND_INS)), { code: 'ENOTDIR' }, 'what else goes wrong is said');
});

test('each module is its file’s default export, named by its file, frozen, in the files’ order', async () => {
  const modules = await loadModules(STAND_INS);
  assert.deepEqual(modules.map((m) => m.name), ['anvil', 'bell']);
  assert.deepEqual(modules[1].abilities, { client: ['bell.ring'] });
  assert.ok(Object.isFrozen(modules) && Object.isFrozen(modules[1]));
  assert.deepEqual((await loadModules(new URL('./no-such-folder/', STAND_INS))), []);
});

test('no module’s files import, directly or not, the file that loads the modules: the Tracker would wait on itself as it starts', () => {
  const dir = new URL('../server/modules/', import.meta.url);
  const loader = new URL('../server/modules.js', import.meta.url).href;
  for (const file of moduleFiles(dir)) assert.equal(importsOf(new URL(file, dir)).has(loader), false, file);
  // The check finds one two files away, and follows every kind of import.
  const round = new URL('./fixtures/module-imports/', import.meta.url);
  assert.deepEqual([...importsOf(new URL('modules/loop.js', round))], [new URL('rules.js', round).href, new URL('modules.js', round).href]);
  assert.deepEqual([...importsOf(new URL('modules.js', round))], []);
});

test('this Tracker’s modules are the files in server/modules/, whichever are there', () => {
  assert.deepEqual(MODULES.map((m) => m.name), moduleFiles().map((file) => file.replace(/\.js$/, '')));
  assert.ok(Object.isFrozen(MODULES));
});

test('each module’s settings by its name, off without any, and every setting that is wrong, together', () => {
  const lamp = { name: 'lamp', readConfig: (env) => (env.LAMP === 'on' ? { value: { on: true } } : env.LAMP ? { errors: ['LAMP is on or unset.'] } : { value: null }) };
  const bell = { name: 'bell', readConfig: (env) => (env.BELL === 'x' ? { errors: ['BELL is wrong.'] } : {}) };
  const anvil = { name: 'anvil' };
  assert.deepEqual(readModuleConfig({}, [lamp, bell, anvil]), { value: { lamp: null, bell: null, anvil: null }, errors: [] });
  assert.deepEqual(readModuleConfig({ LAMP: 'on' }, [lamp, bell, anvil]).value.lamp, { on: true });
  assert.deepEqual(readModuleConfig({ LAMP: 'dim', BELL: 'x' }, [lamp, bell, anvil]).errors, ['LAMP is on or unset.', 'BELL is wrong.']);
  assert.deepEqual(readModuleConfig({}, []), { value: {}, errors: [] });
});

test('what /api/me adds is every module’s, for the person and the settings; a module with nothing to say adds nothing', () => {
  const lamp = { name: 'lamp', me: ({ person, config }) => ({ lamp: Boolean(person && config.modules?.lamp) }) };
  const anvil = { name: 'anvil' };
  assert.deepEqual(moduleMe({ person: null, config: {} }, [lamp, anvil]), { lamp: false });
  assert.deepEqual(moduleMe({ person: { id: 'p-1' }, config: { modules: { lamp: {} } } }, [lamp, anvil]), { lamp: true });
  assert.deepEqual(moduleMe({ person: null, config: {} }, []), {});
});

test('each module is started once, in order, with the settings and the database; one with no start has no running part', async () => {
  const started = [];
  const lamp = { name: 'lamp', start: async ({ config, db }) => (started.push('lamp'), { config, db }) };
  const anvil = { name: 'anvil' };
  const own = await startModules({ config: { appUrl: 'https://tracker.example.com' }, db: 'the database' }, [lamp, anvil]);
  assert.deepEqual(own, { lamp: { config: { appUrl: 'https://tracker.example.com' }, db: 'the database' }, anvil: null });
  assert.deepEqual(started, ['lamp']);
});
