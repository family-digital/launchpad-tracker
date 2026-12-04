import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from './client.ts';
import type { LinkSent, ListedPerson, PasswordMade, Person } from './types.ts';

/**
 * An admin's people (`people.invite`): everyone whose access stands, an
 * invite, someone added with a password, a fresh link or password, an invited
 * person's role, and their access taken away. The list is read again after each change.
 */
const PEOPLE = ['people'] as const;

export function usePeople() {
  return useQuery({ queryKey: PEOPLE, queryFn: () => api<{ people: ListedPerson[] }>('/api/people').then((r) => r.people) });
}

/** What an invite sends: who, and what they may do. */
export type InviteFields = { email: string; name: string; role: Person['role'] };

export function useInvite() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (fields: InviteFields) => api<LinkSent & { person: ListedPerson }>('/api/people/invites', { method: 'POST', body: fields }),
    onSettled: () => qc.invalidateQueries({ queryKey: PEOPLE }),
  });
}

/** Someone added with a password the Tracker makes, answered once for the admin to give them. */
export function useAddWithPassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (fields: InviteFields) => api<PasswordMade>('/api/people/passwords', { method: 'POST', body: fields }),
    onSettled: () => qc.invalidateQueries({ queryKey: PEOPLE }),
  });
}

/** A new password for an invited person, answered once; their sessions end. */
export function useGivePassword() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api<PasswordMade>(`/api/people/${encodeURIComponent(id)}/password`, { method: 'POST' }),
    onSettled: () => qc.invalidateQueries({ queryKey: PEOPLE }),
  });
}

/** A fresh one-time link for an invited person. */
export function useNewLink() {
  return useMutation({ mutationFn: (id: string) => api<LinkSent>(`/api/people/${encodeURIComponent(id)}/link`, { method: 'POST' }) });
}

/** An invited person's role changed, or their access taken. */
export function usePersonChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: { id: string; role: Person['role'] } | { remove: string }): Promise<ListedPerson | { removed: true }> =>
      'remove' in change
        ? api<{ removed: true }>(`/api/people/${encodeURIComponent(change.remove)}`, { method: 'DELETE' })
        : api<ListedPerson>(`/api/people/${encodeURIComponent(change.id)}`, { method: 'PATCH', body: { role: change.role } }),
    onSettled: () => qc.invalidateQueries({ queryKey: PEOPLE }),
  });
}
