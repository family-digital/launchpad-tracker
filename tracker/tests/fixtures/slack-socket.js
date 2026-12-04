// A stand-in for Slack's Socket Mode WebSocket, with Node's own modules (node:http, node:crypto): the
// server side of RFC 6455 for what the answerer's tests need. Text frames each way, a close
// handshake, ping and pong, and a dropped TCP connection. Each connection says hello first, as
// Slack's does (docs.slack.dev, "Using Socket Mode"), and keeps every message the client sent it.
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** One frame from the server: never masked (RFC 6455 5.1). */
function frame(opcode, payload = Buffer.alloc(0)) {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len]) : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 0xff]) : null;
  if (!head) {
    const big = Buffer.alloc(10);
    big[0] = 0x80 | opcode;
    big[1] = 127;
    big.writeBigUInt64BE(BigInt(len), 2);
    return Buffer.concat([big, payload]);
  }
  return Buffer.concat([head, payload]);
}

/** Every whole frame at the front of `buf` (the client's, masked): `{ frames, rest }`. */
function parse(buf) {
  const frames = [];
  let at = 0;
  for (;;) {
    if (buf.length - at < 2) break;
    const opcode = buf[at] & 0x0f;
    const masked = (buf[at + 1] & 0x80) !== 0;
    let len = buf[at + 1] & 0x7f;
    let off = at + 2;
    if (len === 126) {
      if (buf.length - off < 2) break;
      len = buf.readUInt16BE(off);
      off += 2;
    } else if (len === 127) {
      if (buf.length - off < 8) break;
      len = Number(buf.readBigUInt64BE(off));
      off += 8;
    }
    const maskAt = off;
    if (masked) off += 4;
    if (buf.length - off < len) break;
    const payload = Buffer.from(buf.subarray(off, off + len));
    if (masked) for (let i = 0; i < len; i += 1) payload[i] ^= buf[maskAt + (i % 4)];
    frames.push({ opcode, payload });
    at = off + len;
  }
  return { frames, rest: buf.subarray(at) };
}

/**
 * Start the stand-in on a free port of this machine. `url()` is the address
 * `apps.connections.open` hands out, its ticket starting `ticket`; `connections` each `{ ticket,
 * received, closed, closeCode, send(obj), ping(), close(code), drop() }`, newest last. `hello(n)`
 * says whether the n-th connection (from 0) is greeted.
 */
export async function startSocketMode({ hello = () => true, ticket = 't' } = {}) {
  const connections = [];
  const server = createServer((req, res) => {
    res.writeHead(426).end();
  });
  server.on('upgrade', (req, socket) => {
    const key = req.headers['sec-websocket-key'];
    const accept = createHash('sha1').update(`${key}${GUID}`).digest('base64');
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const url = new URL(req.url, 'http://127.0.0.1');
    const conn = {
      ticket: url.searchParams.get('ticket'),
      path: url.pathname,
      received: [],
      pongs: 0,
      closed: false,
      closeCode: null,
      send(obj) {
        if (!socket.destroyed) socket.write(frame(0x1, Buffer.from(typeof obj === 'string' ? obj : JSON.stringify(obj))));
      },
      ping(data = 'ping') {
        if (!socket.destroyed) socket.write(frame(0x9, Buffer.from(data)));
      },
      close(code = 1000) {
        const body = Buffer.alloc(2);
        body.writeUInt16BE(code);
        if (!socket.destroyed) socket.write(frame(0x8, body));
        setTimeout(() => socket.destroy(), 20);
      },
      /** The TCP connection lost, with no close handshake: the client sees 1006. */
      drop() {
        socket.destroy();
      },
    };
    connections.push(conn);
    let buf = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk]);
      const { frames, rest } = parse(buf);
      buf = Buffer.from(rest);
      for (const f of frames) {
        if (f.opcode === 0x1) conn.received.push(JSON.parse(f.payload.toString('utf8')));
        else if (f.opcode === 0x9 && !socket.destroyed) socket.write(frame(0xa, f.payload));
        else if (f.opcode === 0xa) conn.pongs += 1;
        else if (f.opcode === 0x8) {
          conn.closeCode = f.payload.length >= 2 ? f.payload.readUInt16BE(0) : 1005;
          if (!socket.destroyed) socket.write(frame(0x8, f.payload.subarray(0, 2)));
          setTimeout(() => socket.destroy(), 10);
        }
      }
    });
    socket.on('error', () => {});
    socket.on('close', () => {
      conn.closed = true;
    });
    if (hello(connections.length - 1)) conn.send({ type: 'hello', num_connections: connections.filter((c) => !c.closed).length, debug_info: { host: 'applink-standin', approximate_connection_time: 18060 }, connection_info: { app_id: 'A0APP' } });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  let tickets = 0;
  return {
    connections,
    url: () => `ws://127.0.0.1:${port}/link/?ticket=${ticket}${++tickets}&app_id=A0APP`,
    /** The newest connection still open. */
    get open() {
      return connections.filter((c) => !c.closed).at(-1);
    },
    async close() {
      for (const c of connections) c.drop();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/** Wait until `check()` is truthy (polled every 5 ms), at most `ms`; throws `what` when it never is. */
export async function until(check, what = 'the condition', ms = 3000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}
