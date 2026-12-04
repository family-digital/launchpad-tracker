// A person's keys for their own Claude Code (docs/API.md, "Personal keys"),
// under `/api/me/keys`: made, listed and revoked on the page, signed in; a
// call made with a key is refused here, so a key that leaks can't make more or
// keep itself alive.
import { randomBytes } from 'node:crypto';

import { hashToken } from './ids.js';
import { KEY_SAYS, PERSONAL_KEY_PREFIX, keyAnswer, parseKeyLabel } from './personalKeys.js';

/** The calls, on `app`. `keyStore` is `createPersonalKeyStore`'s; `needs(ability)` the gate. */
export function mountPersonalKeys(app, { keyStore, needs }) {
  const reads = needs('tracker.read');
  const pageOnly = (req, res, next) => (req.viaKey ? res.status(403).json({ error: KEY_SAYS.pageOnly }) : next());

  app.get('/api/me/keys', reads, pageOnly, async (req, res) => {
    res.json({ keys: (await keyStore.keysOf(req.person.id)).map(keyAnswer) });
  });

  // A new key, answered once: only its hash is kept.
  app.post('/api/me/keys', reads, pageOnly, async (req, res) => {
    const label = parseKeyLabel(req.body);
    if (label.error) return res.status(400).json({ error: label.error });
    const key = `${PERSONAL_KEY_PREFIX}${randomBytes(32).toString('hex')}`;
    const made = await keyStore.makeKey({ personId: req.person.id, keyHash: hashToken(key), last4: key.slice(-4), label: label.value });
    if (made.refused) return res.status(made.refused.status).json({ error: made.refused.error });
    res.status(201).json({ key, ...keyAnswer(made.key) });
  });

  app.delete('/api/me/keys/:id', reads, pageOnly, async (req, res) => {
    if (!(await keyStore.revokeKey(req.person.id, req.params.id))) return res.status(404).json({ error: KEY_SAYS.gone });
    res.json({ revoked: true });
  });
}
