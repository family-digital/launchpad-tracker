import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from './client.ts';

/** A person's key for their own Claude Code, as the page lists it: never the key (docs/API.md, "Personal keys"). */
export type PersonalKey = { id: string; label: string; last4: string; createdAt: string; lastUsedAt: string | null };

const KEYS = ['me', 'keys'] as const;

export function usePersonalKeys(enabled = true) {
  return useQuery({ queryKey: KEYS, queryFn: () => api<{ keys: PersonalKey[] }>('/api/me/keys').then((r) => r.keys), enabled });
}

/** A new key, answered once with the key itself. */
export function useMakeKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (label: string) => api<PersonalKey & { key: string }>('/api/me/keys', { method: 'POST', body: { label } }),
    onSettled: () => qc.invalidateQueries({ queryKey: KEYS }),
  });
}

export function useRevokeKey() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<{ revoked: true }>(`/api/me/keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    onSettled: () => qc.invalidateQueries({ queryKey: KEYS }),
  });
}
