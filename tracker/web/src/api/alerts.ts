import { useQuery } from '@tanstack/react-query';

import { api } from './client.ts';
import { TRACKER_POLL_MS } from './tracker.ts';
import type { TrackerAlerts } from './types.ts';

/** The alerts (docs/API.md, "Alerts"), read again as often as the Tracker is, so one the agent raises shows without a reload. */
export function useAlerts() {
  return useQuery({ queryKey: ['alerts'], queryFn: () => api<TrackerAlerts>('/api/alerts'), refetchInterval: TRACKER_POLL_MS });
}
