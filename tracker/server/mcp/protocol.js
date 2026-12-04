// The MCP conversation, one JSON-RPC 2.0 message at a time, the same for both ways a client
// reaches the tools (`tools.js`): over stdio (`mcp/server.js`, on the person's machine) and over
// Streamable HTTP (`http.js`, served by every Tracker at `/mcp`). It answers `initialize`, `ping`,
// `tools/list` and `tools/call`, takes notifications and a client's responses quietly, and says
// what is wrong with anything else in words that never repeat an internal error. Node's own
// modules only, so the stdio server runs from a checkout with nothing installed.

import { MODULES } from '../modules.js';

/** The protocol versions spoken, newest first: an `initialize` asking another is answered with the newest. */
export const PROTOCOL_VERSIONS = Object.freeze(['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']);
export const SERVER_INFO = Object.freeze({ name: 'tracker', version: '0.4.0' });
/** What every client is told at the start: the Tracker's own words, then each of its modules' (server/modules.js, `instructions`). */
export const instructionsOf = (modules = MODULES) =>
  ['The project’s Tracker: its plan, alerts and work, acting as the key’s person or agent with what it may do. Start with tracker_overview; one who works the plan starts with tracker_my_tasks and tracker_next_task.', ...modules.flatMap((m) => m.instructions ?? [])].join(' ');
const INSTRUCTIONS = instructionsOf();

/** JSON-RPC's error codes. */
export const JSONRPC = Object.freeze({ parse: -32700, invalid: -32600, method: -32601, params: -32602, internal: -32603 });

export const PROTOCOL_SAYS = Object.freeze({
  notJson: 'That isn’t JSON.',
  notMessage: 'That isn’t a JSON-RPC 2.0 message: send one object with "jsonrpc": "2.0", a method, and an id unless it is a notification.',
  badId: 'A request’s id is a string or a number.',
  noMethod: (method) => `There’s no method ${method.slice(0, 100)}.`,
  badCall: 'tools/call takes { name, arguments }: the tool’s name, and its arguments as an object.',
  ours: 'Something went wrong on our side. Try again in a moment.',
});

/** An error whose words may be said to the client as they are (the Tracker's own, or that it couldn't be reached). */
export const saidError = (message) => Object.assign(new Error(message), { expose: true });

const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** A JSON-RPC error response; `id` null when the message's own can't be read. */
export const errorOf = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

/**
 * One message answered: the response to send, or null for a message that wants none (a
 * notification, or the client's response to a request; the server sends none). `tools` is
 * `createTools`'s; `versions` the protocol versions this way in speaks; `instructions` what the client is told at
 * the start (`instructionsOf` this Tracker's modules); `onError(err)` hears an error of ours before the client is
 * told only that something went wrong.
 */
export async function answerMessage(message, { tools, versions = PROTOCOL_VERSIONS, instructions = INSTRUCTIONS, onError = () => {} }) {
  if (!isObject(message) || message.jsonrpc !== '2.0') return errorOf(null, JSONRPC.invalid, PROTOCOL_SAYS.notMessage);
  const { id, method, params } = message;
  if (typeof method !== 'string') return id !== undefined && ('result' in message || 'error' in message) ? null : errorOf(null, JSONRPC.invalid, PROTOCOL_SAYS.notMessage);
  if (id === undefined) return null;
  if (typeof id !== 'string' && typeof id !== 'number') return errorOf(null, JSONRPC.invalid, PROTOCOL_SAYS.badId);
  const result = (value) => ({ jsonrpc: '2.0', id, result: value });
  try {
    if (method === 'initialize') {
      const asked = params?.protocolVersion;
      return result({ protocolVersion: versions.includes(asked) ? asked : versions[0], capabilities: { tools: {} }, serverInfo: SERVER_INFO, instructions });
    }
    if (method === 'ping') return result({});
    if (method === 'tools/list') return result({ tools: await tools.list() });
    if (method === 'tools/call') {
      if (!isObject(params) || typeof params.name !== 'string' || (params.arguments !== undefined && !isObject(params.arguments))) return errorOf(id, JSONRPC.params, PROTOCOL_SAYS.badCall);
      return result(await tools.call(params.name, params.arguments ?? {}));
    }
    return errorOf(id, JSONRPC.method, PROTOCOL_SAYS.noMethod(method));
  } catch (err) {
    if (err.expose) return errorOf(id, JSONRPC.internal, err.message);
    onError(err);
    return errorOf(id, JSONRPC.internal, PROTOCOL_SAYS.ours);
  }
}
