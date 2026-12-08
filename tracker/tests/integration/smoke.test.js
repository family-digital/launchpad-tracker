// The smoke test (scripts/smoke.js), run as the last step of a deploy is, against a real Tracker over real HTTP: one
// with a host app, signing a client in with its key, and one with none, as the repository's compose.yml runs on your
// own machine, whose own page signs people in. The pages are a stand-in: a page and its one script.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { promisify } from 'node:util';

import { startTracker } from './harness.js';

const SCRIPT = new URL('../../scripts/smoke.js', import.meta.url).pathname;
let hosted;
let local;

/** The built pages, as `npm run build` leaves them: a page naming its own script. */
async function pages(t) {
  await mkdir(join(t.config.webDir, 'assets'), { recursive: true });
  await writeFile(join(t.config.webDir, 'index.html'), '<!doctype html><title>Tracker</title><script type="module" src="/assets/index-smoke.js"></script>');
  await writeFile(join(t.config.webDir, 'assets', 'index-smoke.js'), 'export {};');
}

before(async () => {
  hosted = await startTracker('smoke_hosted');
  local = await startTracker('smoke_local', { hostless: true, localOnly: true });
  await pages(hosted);
  await pages(local);
});
after(async () => {
  await hosted.close();
  await local.close();
});

/** smoke.js against `t`: `{ status, out, err }`, its lines as it prints them. */
const smoke = async (t, args = [], env = {}) => {
  try {
    const { stdout, stderr } = await promisify(execFile)(process.execPath, [SCRIPT, t.base, ...args], { env: { PATH: process.env.PATH, ...env } });
    return { status: 0, out: stdout.trim().split('\n'), err: stderr.trim() };
  } catch (err) {
    return { status: err.code, out: err.stdout.trim().split('\n'), err: err.stderr.trim() };
  }
};

test('a Tracker with a host app: it names the host, and --sign-in signs a client in with the host’s key', async () => {
  const run = await smoke(hosted, ['--sign-in'], { TRACKER_SIGNING_KEY: hosted.host.privateText });
  assert.equal(run.status, 0, run.err);
  assert.deepEqual(run.out.map((line) => line.split(':')[0]), [
    'ok   healthy, its database answering',
    'ok   says who signs people in',
    'ok   serves its page and the page’s own script',
    'ok   refuses the Tracker to no one',
    'ok   signs a client in from the host’s link and reads the Tracker',
  ]);
  assert.equal(run.out[1], 'ok   says who signs people in: the host app, Meridian, https://app.example.com/office');
});

test('a Tracker with no host app, on your own machine: its own page signs people in, and --sign-in says there is no host’s link', async () => {
  const run = await smoke(local);
  assert.equal(run.status, 0, run.err);
  assert.equal(run.out.length, 4, run.out.join('\n'));
  assert.equal(run.out[1], 'ok   says who signs people in: no host app: its own page, with a password, for this machine alone');
  const signIn = await smoke(local, ['--sign-in']);
  assert.equal(signIn.status, 1);
  assert.equal(signIn.err, 'FAIL signs a client in from the host’s link and reads the Tracker: this Tracker has no host app, so there is no host’s link to sign in with: leave out --sign-in');
});
