import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from './client.ts';
import type { TrackerAgentKey, TrackerComment, TrackerData, TrackerItem, TrackerKind } from './types.ts';

/**
 * The Tracker's calls (docs/API.md): one read, asked for again every 10
 * seconds so a change another person or the agent made shows without a
 * reload; each change through its own call, the read asked for again once it
 * has answered. A change names the version it was read at (`ifVersion`): a
 * change since answers 409 with the item as it is now, which the editor shows.
 */
export const TRACKER = ['tracker'] as const;
const COMMENTS = ['tracker', 'comments'] as const;
const AGENT_KEY = ['tracker', 'agent-key'] as const;
/** How often the Tracker is read again while it is open. */
export const TRACKER_POLL_MS = 10_000;

export function useTracker() {
  return useQuery({ queryKey: TRACKER, queryFn: () => api<TrackerData>('/api/tracker'), refetchInterval: TRACKER_POLL_MS });
}

/** What an item's add or change sends: its fields by the calls' names. */
export type TrackerFields = Record<string, unknown>;

/** Adds an item, or changes one from `ifVersion`; answers the item as it is now. */
export function useSaveTrackerItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id, fields, ifVersion }: { kind: TrackerKind; id?: string; fields: TrackerFields; ifVersion?: number }) =>
      id
        ? api<TrackerItem>(`/api/tracker/${kind}/${encodeURIComponent(id)}`, { method: 'PATCH', body: { ...fields, ifVersion } })
        : api<TrackerItem>(`/api/tracker/${kind}`, { method: 'POST', body: fields }),
    onSettled: () => qc.invalidateQueries({ queryKey: TRACKER }),
  });
}

/** Removes an item (kept, with an optional note), or restores one. */
export function useRemoveTrackerItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ kind, id, restore = false, note }: { kind: TrackerKind; id: string; restore?: boolean; note?: string }) =>
      restore
        ? api<TrackerItem>(`/api/tracker/${kind}/${encodeURIComponent(id)}/restore`, { method: 'POST' })
        : api<TrackerItem>(`/api/tracker/${kind}/${encodeURIComponent(id)}`, { method: 'DELETE', ...(note ? { body: { note } } : {}) }),
    onSettled: () => qc.invalidateQueries({ queryKey: TRACKER }),
  });
}

/** An item's comments, oldest first; asked for only while its thread is open. */
export function useTrackerComments(kind: TrackerKind, id: string | null) {
  return useQuery({
    queryKey: [...COMMENTS, kind, id],
    queryFn: () => api<{ comments: TrackerComment[] }>(`/api/tracker/comments?kind=${kind}&id=${encodeURIComponent(id ?? '')}`).then((r) => r.comments),
    enabled: id !== null,
    refetchInterval: TRACKER_POLL_MS,
  });
}

export type CommentChange = { add: { kind: TrackerKind; id: string; body: string } } | { id: string; body?: string; resolved?: boolean } | { remove: string };

/** A comment added, changed, resolved or removed; the thread asked for again. */
export function useTrackerComment() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: CommentChange) =>
      'add' in change
        ? api<TrackerComment>('/api/tracker/comments', { method: 'POST', body: change.add })
        : 'remove' in change
          ? api<TrackerComment>(`/api/tracker/comments/${encodeURIComponent(change.remove)}`, { method: 'DELETE' })
          : api<TrackerComment>(`/api/tracker/comments/${encodeURIComponent(change.id)}`, {
              method: 'PATCH',
              body: { ...(change.body !== undefined ? { body: change.body } : {}), ...(change.resolved !== undefined ? { resolved: change.resolved } : {}) },
            }),
    onSettled: () => qc.invalidateQueries({ queryKey: COMMENTS }),
  });
}

/** The agent's live key, never the key itself. Asked for only by someone who may make one. */
export function useAgentKey(enabled: boolean) {
  return useQuery({ queryKey: AGENT_KEY, queryFn: () => api<{ key: TrackerAgentKey | null }>('/api/tracker/agent-key').then((r) => r.key), enabled });
}

/** A new key (the live one revoked), answered once; or the live key revoked. */
export function useAgentKeyChange() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (change: 'make' | 'revoke') =>
      change === 'make'
        ? api<TrackerAgentKey & { key: string }>('/api/tracker/agent-key', { method: 'POST' })
        : api<{ revoked: true }>('/api/tracker/agent-key', { method: 'DELETE' }).then(() => null),
    onSettled: () => qc.invalidateQueries({ queryKey: AGENT_KEY }),
  });
}

/** What `POST /api/tracker/import` answers: how many of each came in, and what was left empty. */
export type TrackerImported = {
  /** How many of each kind of item came in (`goals`, `tasks`, `dates` and each a module adds), and `runs`. */
  imported: Record<string, number> & { runs: number };
  leftEmpty: { kind: string; id: string; field: string; value: string; why: string }[];
};

/** An artifact export imported from the page; the read asked for again once it has answered. */
export function useImportTracker() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: Record<string, unknown>) => api<TrackerImported>('/api/tracker/import', { method: 'POST', body }),
    onSettled: () => qc.invalidateQueries({ queryKey: TRACKER }),
  });
}
