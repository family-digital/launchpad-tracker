// Whether a call reached the Tracker readable on the network (server/personalKeys.js): what a
// session's key is refused on.
import assert from 'node:assert/strict';
import { test } from 'node:test';

import { cameOverPlainHttp } from '../server/personalKeys.js';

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
