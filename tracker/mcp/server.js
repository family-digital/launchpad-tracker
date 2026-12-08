#!/usr/bin/env node
/**
 * The Tracker for Claude Code, or any MCP client that runs a server on stdio: acting as you with
 * the personal key you made on the Tracker's page (docs/API.md, "Personal keys"), or as an agent
 * with the key an admin made for it in People ("Agents").
 *
 *   claude mcp add tracker -e TRACKER_URL=https://tracker.example.com -e TRACKER_KEY=pmp_… -- node <this repo>/mcp/server.js
 *
 * Every Tracker also serves the same tools itself, at `POST /mcp` ("MCP"), which needs no checkout:
 *
 *   claude mcp add --transport http tracker https://tracker.example.com/mcp --header "Authorization: Bearer pmp_…"
 *
 * The tools are one definition for both (`server/mcp/tools.js`): the plan in brief, the open
 * alerts, finding items, one item with its comments, commenting, and, for whoever works the plan, adding a task,
 * changing an item, their tasks, the next task, taking one and finishing it. And what this Tracker's modules add
 * (server/modules.js, `tools`). What the key doesn't allow isn't offered, and the Tracker refuses it anyway. Node's
 * own modules only. The key goes to the Tracker over https alone, or over plain http to this machine (localhost,
 * 127.0.0.1 or [::1]): any other address is refused before the first call.
 */
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

import { JSONRPC, PROTOCOL_SAYS, PROTOCOL_VERSIONS, answerMessage, errorOf } from '../server/mcp/protocol.js';
import { createTools as toolsOver, httpApi, keyAddressRefusal } from '../server/mcp/tools.js';

export { PROTOCOL_VERSIONS };

/**
 * The tools over a Tracker at `url` reached with `key`. `fetch`, the clock and the module tools'
 * own options (`TRACKER_POLL_MS`, how often a tool that waits looks again) are a test's to give.
 */
export const createTools = ({ url, key, fetch, ...options }) => toolsOver({ ...httpApi({ url, key, fetch }), ...options });

/**
 * The MCP conversation on `input` and `output` (newline-delimited JSON-RPC 2.0), each message
 * answered by `server/mcp/protocol.js`. `tools` is `createTools`'s. Answers a promise that
 * settles when `input` ends.
 */
export function serve({ tools, input = process.stdin, output = process.stdout }) {
  const write = (message) => output.write(`${JSON.stringify(message)}\n`);
  const pending = new Set();
  const lines = createInterface({ input, crlfDelay: Infinity });
  lines.on('line', (line) => {
    if (!line.trim()) return;
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return write(errorOf(null, JSONRPC.parse, PROTOCOL_SAYS.notJson));
    }
    const done = answerMessage(message, { tools, onError: (err) => process.stderr.write(`${err.stack ?? err}\n`) })
      .then((answer) => answer && write(answer))
      .finally(() => pending.delete(done));
    pending.add(done);
  });
  return new Promise((resolve) => lines.on('close', () => Promise.all(pending).then(resolve)));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const url = process.env.TRACKER_URL;
  const key = process.env.TRACKER_KEY;
  if (!url || !/^pm[pa]_[0-9a-f]{64}$/.test(key ?? '')) {
    process.stderr.write('Set TRACKER_URL (the Tracker’s address) and TRACKER_KEY (a key you made on its page, pmp_…, or an agent’s, pma_…).\n');
    process.exit(1);
  }
  // The key goes over https alone, or to this machine: refused before the first call.
  const refused = keyAddressRefusal(url);
  if (refused) {
    process.stderr.write(`${refused}\n`);
    process.exit(1);
  }
  await serve({ tools: createTools({ url, key, pollMs: Number(process.env.TRACKER_POLL_MS ?? 2000) }) });
}
