import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from './client.ts';
import { TRACKER } from './tracker.ts';
import type { Agent, AgentMade, AgentScope } from './types.ts';

/**
 * An admin's agents (`agents.manage`, docs/API.md "Agents"): the list, one added (its key
 * answered once), its scope changed, a new key (the old stops), and removed. After each change
 * the list is read again, and the Tracker too: an agent that works the plan is in its owner picker.
 */
const AGENTS = ['agents'] as const;

export function useAgents(enabled = true) {
  return useQuery({ queryKey: AGENTS, queryFn: () => api<{ agents: Agent[]; max: number }>('/api/agents'), enabled });
}

/** A change to the agents: one added, its scope, a new key, or removed. */
export type AgentChange = { add: { name: string; scope: AgentScope } } | { id: string; scope: AgentScope } | { newKey: string } | { remove: string };

export function useAgentChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: AgentChange): Promise<AgentMade | Agent | { removed: true }> => {
      if ('add' in change) return api<AgentMade>('/api/agents', { method: 'POST', body: change.add });
      if ('newKey' in change) return api<AgentMade>(`/api/agents/${encodeURIComponent(change.newKey)}/key`, { method: 'POST' });
      if ('remove' in change) return api<{ removed: true }>(`/api/agents/${encodeURIComponent(change.remove)}`, { method: 'DELETE' });
      return api<Agent>(`/api/agents/${encodeURIComponent(change.id)}`, { method: 'PATCH', body: { scope: change.scope } });
    },
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: AGENTS }), qc.invalidateQueries({ queryKey: TRACKER })]),
  });
}
