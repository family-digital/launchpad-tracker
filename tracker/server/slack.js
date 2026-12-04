// Slack, the one module that speaks to it: a message posted to a channel's
// incoming webhook (api.slack.com/messaging/webhooks). Slack answers 200 and
// `ok` when it took the message; anything else is a refusal in its body
// (`no_service`, `channel_is_archived`, `invalid_payload`, …). The webhook's
// address is a secret: it is never in what this answers or logs.

/** How long Slack has to answer before the send counts as failed (and is tried again at the next sweep). */
export const SLACK_TIMEOUT_MS = 10_000;

/** `message` posted to `webhookUrl`: `{ ok: true }`, or `{ error }` in words that never hold the address. */
export async function postToSlack(webhookUrl, message, { timeoutMs = SLACK_TIMEOUT_MS } = {}) {
  let res;
  try {
    res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
      redirect: 'error',
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    if (err.name === 'TimeoutError') return { error: 'Slack didn’t answer in time.' };
    return { error: `Slack couldn’t be reached (${err.cause?.code ?? err.name}).` };
  }
  const said = (await res.text().catch(() => '')).trim().slice(0, 100);
  if (res.ok && said === 'ok') return { ok: true };
  return { error: `Slack refused the message: ${res.status}${said ? ` ${said}` : ''}.` };
}
