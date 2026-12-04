import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { api } from './client.ts';
import type { Me, ProjectSettings } from './types.ts';

/** Who is signed in, and the host app they sign in from. */
export const ME = ['me'] as const;
const PROJECT = ['project'] as const;

/** `GET /api/me`: answers whether signed in or not, so it never refuses for a session that ended. */
export function useMe() {
  return useQuery({ queryKey: ME, queryFn: () => api<Me>('/api/me'), staleTime: 60_000 });
}

/** Ends the session; the page then shows the way back in through the host app. */
export function useSignOut() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ signedOut: true }>('/api/sign-out', { method: 'POST' }),
    onSettled: () => {
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== ME[0] });
      return qc.invalidateQueries({ queryKey: ME });
    },
  });
}

/** The project's settings: its words and its calendar (`version: 0` before the first save). */
export function useProject(enabled = true) {
  return useQuery({ queryKey: PROJECT, queryFn: () => api<ProjectSettings>('/api/project'), enabled, refetchInterval: 60_000 });
}

/** What a save of the settings sends: every field, and the version it was read at. */
export type ProjectFields = Omit<ProjectSettings, 'version' | 'updatedAt' | 'updatedBy'> & { readonly [key: string]: unknown };

/** Replaces the settings from `ifVersion`; a change since answers 409 with the settings as they are now. */
export function useSaveProject() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ fields, ifVersion }: { fields: ProjectFields; ifVersion: number }) => api<ProjectSettings>('/api/project', { method: 'PUT', body: { ...fields, ifVersion } }),
    onSuccess: (saved) => qc.setQueryData(PROJECT, saved),
    onSettled: () => qc.invalidateQueries({ queryKey: PROJECT }),
  });
}

/** "Email me a sign-in link": the same answer whether or not the email is an invited person's. */
export function useAskLink() {
  return useMutation({ mutationFn: (email: string) => api<{ sent: true }>('/api/sign-in/email', { method: 'POST', body: { email } }) });
}

/** An email and password signed in (`/api/sign-in/password`): the session made, who is signed in read again. */
export function usePasswordSignIn() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { email: string; password: string }) => api<{ signedIn: true }>('/api/sign-in/password', { method: 'POST', body }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ME }),
  });
}

/** Whether the person signed in has a password here, to change. */
export function useMyPassword() {
  return useQuery({ queryKey: ['my-password'], queryFn: () => api<{ has: boolean }>('/api/me/password'), staleTime: Infinity });
}

/** One's own password changed from the current one; one's other sessions end, this one stays. */
export function useChangePassword() {
  return useMutation({ mutationFn: (body: { current: string; password: string }) => api<{ changed: true }>('/api/me/password', { method: 'POST', body }) });
}

/** An emailed link used, from its page's Sign in press: the session made, who is signed in read again. */
export function useOpenLink() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (token: string) => api<{ signedIn: true }>('/api/sign-in/email/open', { method: 'POST', body: { token } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ME }),
  });
}
