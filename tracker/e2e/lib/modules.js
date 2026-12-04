// The browser flows' part of each module this copy has (e2e/modules/, one file a module; none in a copy without that
// folder), as the flows ask it. A module's file may export, beside its stand-ins' settings (its default, e2e/serve.js):
//
// - `tables`: tables of its own, emptied with the plan's before each flow (`resetTracker`).
// - `importWords`: what the import's summary and its sentence say of its kinds after the plan's, for the flows' copy.
// - `phone`: what the phone flow (11-phone) shows of the module: `settings`, what it adds to the project's settings
//   the flow saves; `task`, fields it adds to the flow's first task; `run({ item })`, what it adds to the agent's run
//   the flow sends (`item` a task of the plan); `seed(page, { call, item })`, what it makes on a project's Tracker
//   before the flow opens it (`call` the flows' own); and `pages`, each `[path, selector]`, a page of the module's and
//   what shows once it is drawn.
import { moduleFiles } from '../../server/modules.js';

const FOLDER = new URL('../modules/', import.meta.url);

/** Each module's flow part, in its file's order by name. */
export async function flowModules() {
  return Promise.all(moduleFiles(FOLDER).map((file) => import(new URL(file, FOLDER).href)));
}
