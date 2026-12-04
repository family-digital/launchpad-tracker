// A stand-in for a Slack channel's incoming webhook
// (api.slack.com/messaging/webhooks), on a port of its own: one POST of JSON
// with a `text`, answered 200 and `ok`. Told to, it answers as Slack does when
// it won't take a message: 404 `no_service` (the webhook removed), 500
// `rollup_error` (Slack's own trouble); or, `hang`, it never answers. It
// records every message it took, and every attempt.
import { createServer } from 'node:http';

const REFUSALS = { gone: [404, 'no_service'], down: [500, 'rollup_error'] };

/** `{ url, messages, attempts, refuse(mode | null), close }`. */
export async function slackStandIn() {
  const messages = [];
  let attempts = 0;
  let refusing = null;
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => (body += chunk));
    req.on('end', () => {
      attempts += 1;
      const answer = (status, text) => res.writeHead(status, { 'Content-Type': 'text/plain' }).end(text);
      if (req.method !== 'POST' || !String(req.headers['content-type']).startsWith('application/json')) return answer(400, 'invalid_payload');
      let message;
      try {
        message = JSON.parse(body);
      } catch {
        return answer(400, 'invalid_payload');
      }
      if (!message || typeof message.text !== 'string' || !message.text) return answer(400, 'no_text');
      if (refusing === 'hang') return undefined;
      if (refusing) return answer(...REFUSALS[refusing]);
      messages.push(message);
      return answer(200, 'ok');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/services/T000/B000/stand-in`,
    messages,
    get attempts() {
      return attempts;
    },
    refuse: (mode) => {
      refusing = mode;
    },
    close: () => new Promise((resolve) => {
      server.closeAllConnections();
      server.close(resolve);
    }),
  };
}
