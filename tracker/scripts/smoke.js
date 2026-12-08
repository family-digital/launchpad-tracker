#!/usr/bin/env node
/**
 * A deployed Tracker, checked from outside: the last step of every deploy.
 *
 *   node scripts/smoke.js https://tracker.example.com
 *   node scripts/smoke.js http://127.0.0.1:3000 --sign-in     # TRACKER_SIGNING_KEY set
 *
 * Its health and database, who it says signs people in, its page and that
 * page's own script, and that a call is refused to no one. `--sign-in` also
 * signs a client in with the host's key and reads the Tracker, which makes a
 * person named "Smoke test": for a fresh deployment (CI's image check), never
 * one people already use. Prints each check; exits 1 at the first that fails.
 */
import { parseArgs } from 'node:util';

import { readPrivateKey, signInLink } from '../host/sign-in-link.mjs';

const { values, positionals } = parseArgs({ allowPositionals: true, options: { 'sign-in': { type: 'boolean' } } });
const base = positionals[0] ? new URL(positionals[0]).origin : null;
if (!base) {
  console.error('usage: node scripts/smoke.js <tracker url> [--sign-in]');
  process.exit(1);
}

const check = async (what, run) => {
  try {
    const said = await run();
    console.log(`ok   ${what}${said ? `: ${said}` : ''}`);
  } catch (err) {
    console.error(`FAIL ${what}: ${err.message}`);
    process.exit(1);
  }
};
const expect = (cond, why) => {
  if (!cond) throw new Error(why);
};

await check('healthy, its database answering', async () => {
  const res = await fetch(`${base}/healthz`);
  expect(res.status === 200 && (await res.json()).ok === true, `healthz answered ${res.status}`);
});
await check('names the host that signs people in', async () => {
  const me = await (await fetch(`${base}/api/me`)).json();
  expect(me.person === null && me.host?.name && me.host?.url, JSON.stringify(me));
  return `${me.host.name}, ${me.host.url}`;
});
await check('serves its page and the page’s own script', async () => {
  const res = await fetch(`${base}/`);
  const html = await res.text();
  expect(res.status === 200 && res.headers.get('content-security-policy')?.includes("default-src 'self'"), `page answered ${res.status}`);
  const src = /<script[^>]+src="([^"]+)"/.exec(html)?.[1];
  expect(src, 'the page names no script');
  const script = await fetch(new URL(src, base));
  expect(script.status === 200, `${src} answered ${script.status}`);
  return src;
});
await check('refuses the Tracker to no one', async () => {
  const res = await fetch(`${base}/api/tracker`);
  expect(res.status === 401, `answered ${res.status}`);
});

if (values['sign-in']) {
  await check('signs a client in from the host’s link and reads the Tracker', async () => {
    const href = signInLink({ appUrl: base, privateKey: readPrivateKey(process.env.TRACKER_SIGNING_KEY), sub: 'smoke-test', name: 'Smoke test', role: 'client' });
    const signed = await fetch(href, { redirect: 'manual' });
    const cookie = signed.headers.get('set-cookie')?.split(';')[0];
    expect(signed.status === 303 && cookie, `sign-in answered ${signed.status} to ${signed.headers.get('location')}`);
    const tracker = await fetch(`${base}/api/tracker`, { headers: { Cookie: cookie } });
    expect(tracker.status === 200, `the Tracker answered ${tracker.status}`);
    const project = await (await fetch(`${base}/api/project`, { headers: { Cookie: cookie } })).json();
    return project.name;
  });
}
