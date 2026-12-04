// The Tracker's own TLS listener (server/tls.js), against clients of the test's own on this machine: TLS 1.3 and
// X25519MLKEM768 alone agreed, a classical-only and a TLS 1.2 client refused, a renewed certificate served with no
// restart (and still the hybrid alone), a renewal it can't read leaving the one before; and its settings (readTls).
// The CA and certificates are throwaway ones made here (openssl), for the name the proxy checks, `tracker`.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { connect } from 'node:tls';
import { readConfig, readTls } from '../server/config.js';
import { serveTls, TLS_GROUPS, TLS_MIN_VERSION, TLS_WATCH_MS } from '../server/tls.js';

const NAME = 'tracker';
let dir;
let ca;
const ssl = (...args) => execFileSync('openssl', args, { stdio: 'ignore' });
/** A certificate for NAME from the test's CA, its files `<label>.crt` and `<label>.key`: answers its serial. */
function issue(label) {
  const key = join(dir, `${label}.key`);
  ssl('req', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-subj', `/CN=${NAME}`, '-keyout', key, '-out', join(dir, `${label}.csr`));
  writeFileSync(join(dir, `${label}.ext`), `subjectAltName=DNS:${NAME}\n`);
  ssl('x509', '-req', '-in', join(dir, `${label}.csr`), '-CA', join(dir, 'ca.crt'), '-CAkey', join(dir, 'ca.key'), '-CAcreateserial',
    '-days', '1', '-extfile', join(dir, `${label}.ext`), '-out', join(dir, `${label}.crt`));
  return execFileSync('openssl', ['x509', '-in', join(dir, `${label}.crt`), '-noout', '-serial']).toString().trim().split('=')[1];
}
const serials = {};
before(() => {
  dir = mkdtempSync(join(tmpdir(), 'pm-tls-'));
  ssl('req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256', '-nodes', '-subj', '/CN=test CA', '-days', '1',
    '-keyout', join(dir, 'ca.key'), '-out', join(dir, 'ca.crt'));
  ca = readFileSync(join(dir, 'ca.crt'));
  for (const label of ['first', 'renewed']) serials[label] = issue(label);
});
after(() => rmSync(dir, { recursive: true, force: true }));

const app = (req, res) => res.end('served');
/** The listener on a port of its own, its files `serving.crt` and `serving.key` (a copy of `label`'s). */
async function listener(label, options = {}) {
  const certFile = join(dir, `serving-${label}.crt`);
  const keyFile = join(dir, `serving-${label}.key`);
  copyFileSync(join(dir, `${label}.crt`), certFile);
  copyFileSync(join(dir, `${label}.key`), keyFile);
  const served = await new Promise((resolve) => {
    const made = serveTls(app, { port: 0, host: '127.0.0.1', certFile, keyFile, ...options }, () => resolve(made));
  });
  return { ...served, certFile, keyFile, port: served.server.address().port };
}
const closed = (server) => new Promise((done) => server.close(done));

/** One TLS connection to `port` as `options` ask, then a request: what was agreed and answered, or `refused <code>`. */
function hello(port, options = {}) {
  return new Promise((resolve) => {
    const socket = connect({ host: '127.0.0.1', port, servername: NAME, ca, ...options }, () => {
      const agreed = {
        protocol: socket.getProtocol(),
        group: socket.getEphemeralKeyInfo()?.name,
        authorized: socket.authorized,
        serial: socket.getPeerCertificate().serialNumber,
      };
      let body = '';
      socket.on('data', (chunk) => (body += chunk));
      socket.on('end', () => resolve({ ...agreed, answered: body.split('\r\n\r\n')[1] }));
      socket.end(`GET / HTTP/1.1\r\nHost: ${NAME}\r\nConnection: close\r\n\r\n`);
    });
    socket.on('error', (err) => resolve(`refused ${err.code ?? err.message}`));
  });
}

test('it speaks TLS 1.3 and X25519MLKEM768 alone, and the app answers over it', async () => {
  assert.equal(TLS_GROUPS, 'X25519MLKEM768');
  assert.equal(TLS_MIN_VERSION, 'TLSv1.3');
  const { server, port } = await listener('first');
  try {
    const said = await hello(port, { ecdhCurve: 'X25519MLKEM768:X25519:P-256' });
    assert.deepEqual(said, { protocol: 'TLSv1.3', group: 'X25519MLKEM768', authorized: true, serial: serials.first, answered: 'served' });
  } finally {
    await closed(server);
  }
});

test('a client offering no hybrid, or TLS 1.2 at most, is refused, never served classically', async () => {
  const { server, port } = await listener('first');
  try {
    assert.match(await hello(port, { ecdhCurve: 'X25519:P-256:P-384' }), /^refused /);
    // Refused for its version, before any group is asked about.
    assert.match(await hello(port, { maxVersion: 'TLSv1.2' }), /^refused .*PROTOCOL_VERSION/);
  } finally {
    await closed(server);
  }
});

test('a renewed certificate is served with no restart, and the hybrid alone still', async () => {
  const { server, port, certFile, keyFile } = await listener('first', { watchMs: 20 });
  try {
    assert.equal((await hello(port)).serial, serials.first);
    copyFileSync(join(dir, 'renewed.key'), keyFile);
    copyFileSync(join(dir, 'renewed.crt'), certFile);
    let said;
    for (let i = 0; i < 100; i++) {
      said = await hello(port);
      if (said.serial === serials.renewed) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(said.serial, serials.renewed, 'the renewed certificate is served');
    assert.equal(said.group, 'X25519MLKEM768');
    assert.match(await hello(port, { ecdhCurve: 'X25519:P-256' }), /^refused /, 'a classical-only client is still refused');
  } finally {
    await closed(server);
  }
});

test("a renewal as a Secret's volume makes it, its directory swapped, is served even with the same times", async () => {
  // The kubelet's layout: tls.crt -> ..data/tls.crt, ..data -> the directory of the moment, swapped in one rename.
  const vol = join(dir, 'volume');
  mkdirSync(vol);
  const version = (label) => {
    const at = join(vol, `..${label}`);
    mkdirSync(at);
    for (const ext of ['crt', 'key']) copyFileSync(join(dir, `${label}.${ext}`), join(at, `tls.${ext}`));
    return at;
  };
  const sameTime = 1_700_000_000; // whole seconds, so both files' times are exactly equal
  const first = version('first');
  utimesSync(join(first, 'tls.crt'), sameTime, sameTime);
  symlinkSync(first, join(vol, '..data'));
  for (const ext of ['crt', 'key']) symlinkSync(join('..data', `tls.${ext}`), join(vol, `tls.${ext}`));
  const served = await new Promise((resolve) => {
    const made = serveTls(app, { port: 0, host: '127.0.0.1', certFile: join(vol, 'tls.crt'), keyFile: join(vol, 'tls.key'), watchMs: 20 }, () =>
      resolve(made),
    );
  });
  const port = served.server.address().port;
  try {
    assert.equal((await hello(port)).serial, serials.first);
    const next = version('renewed');
    utimesSync(join(next, 'tls.crt'), sameTime, sameTime);
    assert.equal(statSync(join(next, 'tls.crt')).mtimeMs, statSync(join(first, 'tls.crt')).mtimeMs);
    symlinkSync(next, join(vol, '..data_tmp'));
    renameSync(join(vol, '..data_tmp'), join(vol, '..data'));
    let said;
    for (let i = 0; i < 100; i++) {
      said = await hello(port);
      if (said.serial === serials.renewed) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    assert.equal(said.serial, serials.renewed);
  } finally {
    await closed(served.server);
  }
});

test("a renewal it can't read leaves the certificate before it served, and says so", async () => {
  const { server, port, keyFile, reload } = await listener('first', { watchMs: 60_000 });
  try {
    writeFileSync(keyFile, 'not a key');
    assert.equal(reload(), false);
    assert.equal((await hello(port)).serial, serials.first);
    copyFileSync(join(dir, 'first.key'), keyFile);
    assert.equal(reload(), true);
  } finally {
    await closed(server);
  }
});

test('it looks at its certificate every 30 s unless told otherwise', () => {
  assert.equal(TLS_WATCH_MS, 30_000);
});

test('its settings: both files or neither, a port, and plain HTTP closed only with TLS there', () => {
  assert.deepEqual(readTls({}).value, { plainHttp: true, tls: null });
  assert.deepEqual(readTls({ TLS_CERT_FILE: '/t/tls.crt', TLS_KEY_FILE: '/t/tls.key', PLAIN_HTTP: 'no' }).value, {
    plainHttp: false,
    tls: { port: 3443, certFile: '/t/tls.crt', keyFile: '/t/tls.key' },
  });
  assert.equal(readTls({ TLS_CERT_FILE: '/t/c', TLS_KEY_FILE: '/t/k', TLS_PORT: '8443' }).value.tls.port, 8443);
  const errorsOf = (env) => readTls(env).errors ?? [];
  assert.ok(errorsOf({ TLS_CERT_FILE: '/t/c' }).some((e) => e.startsWith('TLS_CERT_FILE and TLS_KEY_FILE')));
  assert.ok(errorsOf({ TLS_KEY_FILE: '/t/k' }).some((e) => e.startsWith('TLS_CERT_FILE and TLS_KEY_FILE')));
  for (const port of ['0', '65536', 'https', '1.5']) assert.ok(errorsOf({ TLS_PORT: port }).some((e) => e.startsWith('TLS_PORT')), port);
  assert.ok(errorsOf({ PLAIN_HTTP: 'maybe' }).some((e) => e.startsWith('PLAIN_HTTP must be yes or no')));
  assert.ok(errorsOf({ PLAIN_HTTP: 'no' }).some((e) => e.startsWith('PLAIN_HTTP=no needs')));
  // readConfig carries them, and names them among every other problem.
  assert.ok(readConfig({ PLAIN_HTTP: 'no' }).errors.some((e) => e.startsWith('PLAIN_HTTP=no needs')));
});
