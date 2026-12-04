// One JSON line per event on stdout, which the cluster keeps. An error is
// written with its message and stack, never a request's body or query (a
// sign-in link's token rides in its query). `LOG_LEVEL` (info, warn, error,
// silent) sets the least that is written; info by default.

const LEVELS = { info: 0, warn: 1, error: 2, silent: 3 };
const writes = (level) => LEVELS[level] >= (LEVELS[process.env.LOG_LEVEL] ?? LEVELS.info);

const line = (level, msg, fields = {}) => {
  const { err, ...rest } = fields;
  const out = { at: new Date().toISOString(), level, msg, ...rest };
  if (err) out.err = { message: err.message ?? String(err), name: err.name, stack: err.stack };
  return JSON.stringify(out);
};

export const log = {
  info: (msg, fields) => writes('info') && process.stdout.write(`${line('info', msg, fields)}\n`),
  warn: (msg, fields) => writes('warn') && process.stdout.write(`${line('warn', msg, fields)}\n`),
  error: (msg, fields) => writes('error') && process.stderr.write(`${line('error', msg, fields)}\n`),
};
