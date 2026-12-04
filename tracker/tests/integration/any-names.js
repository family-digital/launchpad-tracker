// A test database takes the Engineering names its run gives (a suite's invented company, tests/fixtures/eng-week.js),
// whatever names the schema it was made by holds. A Tracker made before the baseline (server/schema.js) was made by
// migrations whose checks list its own organizations, for a project's owner, a person's company and a cost's
// provider; on a test database alone those three checks are dropped, and the server's own check of each batch
// (server/eng.js, `engNamesOf`) is the one the run tests. A database made at the baseline has none of them.

/** The checks a schema made before the baseline may hold on the three columns that name organizations. */
export const ORGANIZATION_CHECKS = Object.freeze([
  ['eng_projects', 'eng_projects_owner_check'],
  ['eng_people', 'eng_people_company_check'],
  ['eng_costs', 'eng_costs_provider_check'],
]);

/** Drops those checks on a test database (`pool`), where it has them; nothing on one made at the baseline. */
export async function takeAnyNames(pool) {
  for (const [table, check] of ORGANIZATION_CHECKS) await pool.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${check}`);
}
