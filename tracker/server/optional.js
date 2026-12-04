// A file of a Tracker's own that a copy of the Tracker may not have: the released migrations its database was made by
// (server/migrations.js), Engineering's names (server/eng-names.js). Loaded where it is there; any other failure to
// load it is thrown, so a Tracker never goes without one by mistake.

/**
 * What `load()` gives (the file's exports), or null where the file itself is missing: `file` is its path from the
 * Tracker's folder (`server/migrations.js`). A file it imports, missing, is thrown like any other failure: Node names
 * the missing module first.
 */
export async function optionalImport(load, file) {
  try {
    return await load();
  } catch (err) {
    const missing = new RegExp(`^Cannot find module '[^']*/${file.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}'`);
    if (err?.code === 'ERR_MODULE_NOT_FOUND' && missing.test(String(err.message))) return null;
    throw err;
  }
}
