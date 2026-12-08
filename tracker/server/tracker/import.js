// The Tracker's import of a Tracker export (another Tracker's daily copy, or a
// plan's): one export, its people mapped to this Tracker's, written all or nothing. The one
// implementation `POST /api/tracker/import` and `scripts/tracker-import.js`
// both run: the options checked, the people the map names read, the plan worked
// out (`planTrackerImport`), then written in one transaction (`importTracker`).
import { MODULES } from '../modules.js';
import { TRACKER_IMPORT_SAYS, parseTrackerImportOptions, planTrackerImport } from './model.js';

/**
 * Imports `body` (an export, with `people` and `replace`). Answers `{ imported,
 * leftEmpty }`, or `{ error }` in words for a body that can't be one (a `400`);
 * a Tracker holding data already without `replace` throws a `409` refusal.
 * `modules` are the Tracker's: what each adds to a run is read back too.
 */
export async function importTrackerExport(body, { store, modules = MODULES }) {
  const options = parseTrackerImportOptions(body);
  if (options.error) return options;
  const ids = Object.values(options.value.people);
  const users = await store.trackerImportUsers(ids);
  const missing = Object.entries(options.value.people).find(([, id]) => !users.has(id));
  if (missing) return { error: TRACKER_IMPORT_SAYS.noUser(missing[0]) };
  const plan = planTrackerImport({ ...body, people: options.value.people }, users, modules);
  if (plan.error) return plan;
  return store.importTracker(plan.value, { replace: options.value.replace });
}
