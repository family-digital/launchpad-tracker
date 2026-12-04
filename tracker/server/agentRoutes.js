// Agents (docs/API.md, "Agents"), under `/api/agents`: an admin (`agents.manage`) adds one with a
// name and a scope, sees each one's scope, who made it and when and when its key was last used,
// changes its scope, makes it a new key (the old one stops at once) and removes it. A key is
// answered once, when it is made; only its SHA-256 is kept. All of it on the page alone: a call
// made with a key is refused, so a key that leaks can't make more. The company's Tracker has no
// agents. The rules are `agents.js`'s, the SQL `agentStore.js`'s.
import { randomBytes } from 'node:crypto';

import { AGENTS_MAX, AGENT_SAYS, agentAnswer, parseAgent, parseAgentScope } from './agents.js';
import { hashToken } from './ids.js';
import { modeOf } from './people.js';
import { AGENT_KEY_PREFIX } from './personalKeys.js';

/** A new agent's key, and what is kept of it. */
const newKey = () => {
  const key = `${AGENT_KEY_PREFIX}${randomBytes(32).toString('hex')}`;
  return { key, keyHash: hashToken(key), last4: key.slice(-4) };
};

/** The calls, on `app`. `agentStore` is `createAgentStore`'s; `needs(ability)` the gate. */
export function mountAgents(app, { config, agentStore, needs }) {
  const BASE = '/api/agents';
  const manage = needs('agents.manage');
  // The company's Tracker refuses them in words before anything else is asked.
  const projectOnly = (req, res, next) => (modeOf(config) === 'company' ? res.status(403).json({ error: AGENT_SAYS.company }) : next());
  const pageOnly = (req, res, next) => (req.viaKey ? res.status(403).json({ error: AGENT_SAYS.pageOnly }) : next());
  const gate = [projectOnly, manage, pageOnly];
  const refuse = (res, refused) => res.status(refused.status).json({ error: refused.error });

  app.get(BASE, gate, async (req, res) => {
    res.json({ agents: (await agentStore.listAgents()).map(agentAnswer), max: AGENTS_MAX });
  });

  // An agent, with its key shown this once.
  app.post(BASE, gate, async (req, res) => {
    const asked = parseAgent(req.body);
    if (asked.error) return res.status(400).json({ error: asked.error });
    const { key, keyHash, last4 } = newKey();
    const made = await agentStore.addAgent({ ...asked.value, by: { userId: req.person.id }, keyHash, last4 });
    if (made.refused) return refuse(res, made.refused);
    res.status(201).json({ agent: agentAnswer(made.agent), key });
  });

  // Its scope: what its key may do, from its next call.
  app.patch(`${BASE}/:id`, gate, async (req, res) => {
    const scope = parseAgentScope(req.body);
    if (scope.error) return res.status(400).json({ error: scope.error });
    const changed = await agentStore.changeAgentScope({ id: req.params.id, scope: scope.value });
    if (changed.refused) return refuse(res, changed.refused);
    res.json(agentAnswer(changed.agent));
  });

  // A new key, shown this once; the one it had stops working now.
  app.post(`${BASE}/:id/key`, gate, async (req, res) => {
    const { key, keyHash, last4 } = newKey();
    const made = await agentStore.newAgentKey({ id: req.params.id, keyHash, last4 });
    if (made.refused) return refuse(res, made.refused);
    res.status(201).json({ agent: agentAnswer(made.agent), key });
  });

  // Removed: its key ends; what it did stays its.
  app.delete(`${BASE}/:id`, gate, async (req, res) => {
    const removed = await agentStore.removeAgent({ id: req.params.id });
    if (removed.refused) return refuse(res, removed.refused);
    res.json({ removed: true });
  });
}
