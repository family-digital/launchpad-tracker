// The pool fails a connection it can't open in time, rather than waiting on an address that no longer answers
// (a Postgres that restarted elsewhere): a server that takes the TCP connection and never says anything stands in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createDb, CONNECT_TIMEOUT_MS, PING_TIMEOUT_MS } from '../server/db.js';

function silentServer() {
  const sockets = new Set();
  const server = net.createServer((socket) => sockets.add(socket));
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () =>
      resolve({
        port: server.address().port,
        close: () => {
          for (const socket of sockets) socket.destroy();
          return new Promise((done) => server.close(done));
        },
      }),
    ),
  );
}

test('a connection that never opens fails within the connect timeout, and the next one is tried afresh', async () => {
  const silent = await silentServer();
  const db = createDb({ databaseUrl: `postgres://127.0.0.1:${silent.port}/tracker`, connectTimeoutMs: 300 });
  try {
    for (const attempt of [1, 2]) {
      const started = Date.now();
      await assert.rejects(db.ping(), /timeout/i, `attempt ${attempt} rejects`);
      const took = Date.now() - started;
      assert.ok(took >= 250 && took < 3000, `attempt ${attempt} took ${took} ms`);
    }
  } finally {
    await db.close();
    await silent.close();
  }
});

test('the pool keeps TCP keepalive on from 10 s idle, a 5 s connect timeout and a 2 s ping by default', async () => {
  assert.equal(CONNECT_TIMEOUT_MS, 5000);
  assert.equal(PING_TIMEOUT_MS, 2000);
  const db = createDb({ databaseUrl: 'postgres://127.0.0.1:1/tracker' });
  try {
    assert.equal(db.pool.options.keepAlive, true);
    assert.equal(db.pool.options.keepAliveInitialDelayMillis, 10_000);
    assert.equal(db.pool.options.connectionTimeoutMillis, CONNECT_TIMEOUT_MS);
  } finally {
    await db.close();
  }
});
