// Whether a call reached the Tracker readable on the network (server/personalKeys.js): what a
// session's key is refused on.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cameOverPlainHttp, namesThisMachine } from '../server/personalKeys.js';

test('a call came over plain http when the proxy says so, or when no proxy and not this machine', () => {
  const cases = [
    [{ forwardedProto: 'https', remoteAddress: '10.42.0.9' }, false],
    [{ forwardedProto: 'HTTPS', remoteAddress: '10.42.0.9' }, false],
    [{ forwardedProto: 'https, http', remoteAddress: '10.42.0.9' }, false],
    [{ forwardedProto: 'http', remoteAddress: '127.0.0.1' }, true],
    [{ forwardedProto: 'http, https', remoteAddress: '10.42.0.9' }, true],
    [{ forwardedProto: 'ws', remoteAddress: '127.0.0.1' }, true],
    [{ remoteAddress: '127.0.0.1' }, false],
    [{ remoteAddress: '::1' }, false],
    [{ remoteAddress: '::ffff:127.0.0.1' }, false],
    [{ forwardedProto: '', remoteAddress: '::1' }, false],
    [{ forwardedProto: ['https'], remoteAddress: '203.0.113.7' }, true],
    [{ remoteAddress: '203.0.113.7' }, true],
    [{ remoteAddress: '10.42.0.9' }, true],
    [{ remoteAddress: undefined }, true],
    [{}, true],
  ];
  for (const [call, plain] of cases) assert.equal(cameOverPlainHttp(call), plain, JSON.stringify(call));
});

test('a Host names this machine: localhost, 127.0.0.1 or [::1], any case and any port or none; nothing else does', () => {
  for (const host of ['localhost', 'localhost:3000', 'LocalHost:3000', '127.0.0.1', '127.0.0.1:3000', '[::1]', '[::1]:3000', '[0:0:0:0:0:0:0:1]:3000', '127.1:3000']) {
    assert.equal(namesThisMachine(host), true, host);
  }
  // An address on the network, a name of the machine's own, a made-up name, a name that only starts like one, and a
  // Host of any other shape: a caller across the network names one of these.
  for (const host of ['192.0.2.10', '192.0.2.10:3000', '[2001:db8::1]:3000', 'tracker.example.com', 'made-up', 'localhost.example.com', 'localhost.', '127.0.0.2:3000', '[::ffff:127.0.0.1]:3000',
    'localhost:3000@192.0.2.10', 'localhost/x', 'localhost#x', 'localhost:', 'localhost:99999', '::1', ' localhost', '', undefined, null, 3000]) {
    assert.equal(namesThisMachine(host), false, String(host));
  }
});
