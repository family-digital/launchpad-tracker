// Its Postgres restarted elsewhere: the connections the pool holds, and any it opens, reach an address that takes
// what is sent and never answers. A relay between the pool and the test Postgres stands in: forwarding, then
// silent (a restart), then forwarding again (the new Postgres). ping (/healthz) fails in its timeout on the
// connection it held and on a new one, never hangs, and answers again once Postgres is back.
import assert from 'node:assert/strict';
import net from 'node:net';
import { test } from 'node:test';
import { createDb } from '../../server/db.js';
import { TEST_DATABASE_URL } from './harness.js';

/** A relay to `url`'s server: `silence()` stops it answering (what is sent is dropped, new connections held), `resume()`. */
function relay(url) {
  const target = new URL(url);
  let silent = false;
  const sockets = new Set();
  const keep = (socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
  };
  const server = net.createServer((client) => {
    keep(client);
    if (silent) return client.on('end', () => client.destroy());
    const upstream = net.connect(Number(target.port || 5432), target.hostname);
    keep(upstream);
    client.on('data', (chunk) => silent || upstream.write(chunk));
    upstream.on('data', (chunk) => silent || client.write(chunk));
    for (const [a, b] of [[client, upstream], [upstream, client]]) a.on('close', () => b.destroy());
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => {
      const via = new URL(url);
      via.hostname = '127.0.0.1';
      via.port = String(server.address().port);
      resolve({
        url: via.toString(),
        silence: () => (silent = true),
        resume: () => (silent = false),
        close: () => {
          for (const socket of sockets) socket.destroy();
          return new Promise((done) => server.close(done));
        },
      });
    }),
  );
}

async function within(ms, promise) {
  const started = Date.now();
  await assert.rejects(promise, /timeout/i);
  const took = Date.now() - started;
  assert.ok(took < ms, `answered in ${took} ms, not under ${ms}`);
}

test('a Postgres that stops answering fails ping in its timeout, on the connection held and a new one, and ping answers again once it is back', async () => {
  const via = await relay(TEST_DATABASE_URL);
  const db = createDb({ databaseUrl: via.url, connectTimeoutMs: 500, pingTimeoutMs: 500 });
  try {
    assert.equal(await db.ping(), true); // a connection made, and left idle in the pool
    via.silence();
    await within(3000, db.ping()); // on the connection it held: the query never answered
    await within(3000, db.ping()); // on a new one: it never opens
    via.resume();
    assert.equal(await db.ping(), true);
  } finally {
    via.resume();
    await db.close();
    await via.close();
  }
});
