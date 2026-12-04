// People, the ways they sign in, their sessions, the links used, and the
// project's settings. The rules are `people.js`, `signIn.js`, `google.js`,
// `invites.js` and `project.js`; this is their I/O.
//
// **A person is one person however they come in** (migration 3): each way in
// (the host app's link, Google, an emailed link, a password) is a login, found first by its
// own login, then by the email it vouches for, the login then added to that
// person; only when neither finds one is a person made. Their role is the host's
// link's when it says one, else an admin's (People); Google gives a new person
// theirs and keeps an existing one's, raised to admin for GOOGLE_ADMINS and never
// lowered (`googleRole`); an emailed link or a password keeps the role they have.
import { googleRole } from './google.js';
import { newId } from './ids.js';
import { INVITE_SAYS } from './invites.js';
import { MODULES } from './modules.js';
import { COLLECTOR_ROLE, ROLES, SESSION_ROLE } from './people.js';
import { PROJECT_SAYS, projectAnswer } from './project.js';

/** A person as an admin's list reads them: their ways in, and who invited them. */
const PERSON_ROW = `SELECT p.id, p.name, p.role, p.email, p.signed_in_at, p.invited_by, i.name AS invited_by_name,
         ARRAY(SELECT l.source FROM logins l WHERE l.person_id = p.id ORDER BY l.source) AS via
    FROM people p LEFT JOIN people i ON i.id = p.invited_by`;

/** What a sign-in's transaction throws when its person may not be signed in here, so nothing it did is kept; `why` is its answer's `refused`. */
const REFUSED = 'SignInRefusedError';
const refusal = (why) => Object.assign(new Error(`sign-in refused: ${why}`), { name: REFUSED, why });

/**
 * A sign-in's answer: its own, or `{ refused: why }` when it threw a refusal (everything it did
 * rolled back): `'machine'` when a way in found a session's or the collector's person.
 */
const admitting = (signingIn) =>
  signingIn.catch((err) => {
    if (err.name === REFUSED) return { refused: err.why };
    throw err;
  });

/** The logins that make a person's access the admin's (a new link or password, taking it): an invite's and a password's. */
const INVITED_WAYS = Object.freeze(['email', 'password']);
/** The logins that make a person's role the admin's to change: those, and Google's, which keeps the role it finds. */
const ROLE_WAYS = Object.freeze([...INVITED_WAYS, 'google']);

/** The people and project queries on `db` (`createDb`'s); `modules` the Tracker's, whose settings the project's hold. */
export function createStore(db, { modules = MODULES } = {}) {
  const { pool } = db;

  /** Holds the transaction on each key (a login, an email), in one order, so two first sign-ins at once make one person. */
  const lock = async (c, keys) => {
    for (const key of keys.filter(Boolean).sort()) await c.query('SELECT pg_advisory_xact_lock(hashtext($1))', [key]);
  };

  const sweep = (c) => c.query('DELETE FROM sessions WHERE expires_at < now(); DELETE FROM sign_in_tokens WHERE expires_at < now(); DELETE FROM email_links WHERE expires_at < now()');

  /**
   * The person a way in is: by its login (`source`, `subject`), then by the
   * email it vouches for (the login added to them), else made from `fresh`
   * (`{ name, role }`) with that email. In `c`'s transaction; their row.
   */
  async function personFor(c, { source, subject, email, fresh }) {
    await lock(c, [`login:${source}:${subject}`, email && `email:${email}`]);
    const { rows: [byLogin] } = await c.query('SELECT p.* FROM logins l JOIN people p ON p.id = l.person_id WHERE l.source = $1 AND l.subject = $2', [source, subject]);
    if (byLogin) return byLogin;
    let person = email ? (await c.query('SELECT * FROM people WHERE email = $1', [email])).rows[0] : null;
    if (!person) {
      ({ rows: [person] } = await c.query('INSERT INTO people (id, name, role, email) VALUES ($1, $2, $3, $4) RETURNING *', [newId(), fresh.name, fresh.role, email ?? null]));
    }
    await c.query('INSERT INTO logins (source, subject, person_id) VALUES ($1, $2, $3)', [source, subject, person.id]);
    return person;
  }

  /**
   * A person signed in by a way in: their name and role as it says (null keeps
   * theirs), its email kept where they have none and no one else has it, back
   * if an admin had taken their access (this way in vouches for them), the
   * login and the person stamped, and a session made. Their row as a session reads it.
   * **No way in signs in a person
   * of a role no sign-in gives** (a session, the collector, an agent: not in `ROLES`),
   * whatever login or email led to them: it throws `machine`, and nothing is kept.
   */
  async function signedIn(c, person, { source, subject, name = null, role = null, email = null, tokenHash, sessionMs }) {
    const { rows: [now] } = await c.query(
      `UPDATE people SET name = coalesce($2, name), role = coalesce($3, role),
              email = CASE WHEN email IS NULL AND $4::text IS NOT NULL AND NOT EXISTS (SELECT 1 FROM people o WHERE o.email = $4 AND o.id <> $1) THEN $4 ELSE email END,
              removed_at = NULL, signed_in_at = now()
        WHERE id = $1 AND role = ANY($5::text[]) RETURNING id, name, role, email`,
      [person.id, name, role, email, ROLES],
    );
    if (!now) throw refusal('machine');
    await c.query('UPDATE logins SET signed_in_at = now() WHERE source = $1 AND subject = $2', [source, subject]);
    await c.query('INSERT INTO sessions (token_hash, person_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))', [tokenHash, person.id, sessionMs / 1000]);
    return now;
  }

  /**
   * The host app's link, all or nothing: its `jti` recorded (a second use is
   * refused), the person found or made (`personFor`), their name and role the
   * link's, and a session. `{ person }`, or `{ refused: 'used' }` for a link opened before,
   * or `{ refused: 'machine' }` when its
   * login or email leads to a person no sign-in gives (`signedIn`).
   */
  function signIn({ claims, tokenHash, sessionMs }) {
    return admitting(db.inTransaction(async (c) => {
      await sweep(c);
      const { rowCount } = await c.query('INSERT INTO sign_in_tokens (jti, expires_at) VALUES ($1, to_timestamp($2)) ON CONFLICT (jti) DO NOTHING', [claims.jti, claims.exp]);
      if (rowCount === 0) return { refused: 'used' };
      const login = { source: 'host', subject: claims.sub };
      const person = await personFor(c, { ...login, email: claims.email, fresh: claims });
      return { person: await signedIn(c, person, { ...login, name: claims.name, role: claims.role, email: claims.email, tokenHash, sessionMs }) };
    }));
  }

  /**
   * Google's ID token's person (`{ sub, email, name }`) signed in, their role `googleRole`'s under
   * `admins` (GOOGLE_ADMINS): a new person's from it, an existing one's kept or raised, never
   * lowered. Their row is locked before it is read, so an admin's change of role made meanwhile is
   * kept, not written over. `{ person }`, or `{ refused: 'machine' }` for a session's or the
   * collector's person; a refusal keeps nothing.
   */
  function googleSignIn({ sub, email, name, admins, tokenHash, sessionMs }) {
    return admitting(db.inTransaction(async (c) => {
      await sweep(c);
      const login = { source: 'google', subject: sub };
      const found = await personFor(c, { ...login, email, fresh: { name, role: googleRole(email, admins) } });
      const { rows: [held] } = await c.query('SELECT role, removed_at FROM people WHERE id = $1 FOR UPDATE', [found.id]);
      const role = googleRole(email, admins, held);
      if (!role) throw refusal('machine');
      return { person: await signedIn(c, found, { ...login, name, role, email, tokenHash, sessionMs }) };
    }));
  }

  /** One person as an admin's list reads them, or null. */
  const personRow = async (c, id) => (await c.query(`${PERSON_ROW} WHERE p.id = $1 AND p.removed_at IS NULL`, [id])).rows[0] ?? null;

  const addLink = (c, personId, tokenHash, ttlMs) =>
    c.query('INSERT INTO email_links (token_hash, person_id, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))', [tokenHash, personId, ttlMs / 1000]);

  /**
   * An admin's invite: the person made with an email login, or one whose access
   * was taken given it back (their name and role the invite's), and a one-time
   * link for them. Refused for an email someone here holds already.
   * `{ person }` (the list's row) or `{ refused: { status, error } }`.
   */
  function invite({ email, name, role, by, tokenHash, ttlMs }) {
    return db.inTransaction(async (c) => {
      await lock(c, [`email:${email}`, `login:email:${email}`]);
      const made = await invited(c, { email, name, role, by });
      if (made.refused) return made;
      await c.query("INSERT INTO logins (source, subject, person_id) VALUES ('email', $1, $2) ON CONFLICT (source, subject) DO UPDATE SET person_id = EXCLUDED.person_id", [email, made.id]);
      await addLink(c, made.id, tokenHash, ttlMs);
      return { person: await personRow(c, made.id) };
    });
  }

  /**
   * The person an admin's invite or password is for: made, or one whose access
   * was taken given it back, their name and role the admin's. In `c`'s
   * transaction, its email locked. `{ id }`, or `{ refused }` for an email someone here holds already.
   */
  async function invited(c, { email, name, role, by }) {
    const { rows: [held] } = await c.query('SELECT id, removed_at FROM people WHERE email = $1 FOR UPDATE', [email]);
    if (held && !held.removed_at) return { refused: { status: 409, error: INVITE_SAYS.already(email) } };
    const id = held?.id ?? newId();
    if (held) await c.query('UPDATE people SET name = $2, role = $3, invited_by = $4, removed_at = NULL WHERE id = $1', [id, name, role, by.userId]);
    else await c.query('INSERT INTO people (id, name, role, email, invited_by) VALUES ($1, $2, $3, $4, $5)', [id, name, role, email, by.userId]);
    return { id };
  }

  /** `passwordHash` kept as person `id`'s password for `email`, in place of any they had. In `c`'s transaction. */
  const keepPassword = (c, { email, id, passwordHash }) =>
    c.query(
      `INSERT INTO logins (source, subject, person_id, password_hash) VALUES ('password', $1, $2, $3)
         ON CONFLICT (source, subject) DO UPDATE SET person_id = EXCLUDED.person_id, password_hash = EXCLUDED.password_hash`,
      [email, id, passwordHash],
    );

  /**
   * An admin's teammate with a password (the Tracker's, handed to the admin to
   * give them), made as an invite's person is. `{ person }` or `{ refused }`.
   */
  function addWithPassword({ email, name, role, by, passwordHash }) {
    return db.inTransaction(async (c) => {
      await lock(c, [`email:${email}`, `login:password:${email}`]);
      const made = await invited(c, { email, name, role, by });
      if (made.refused) return made;
      await keepPassword(c, { email, id: made.id, passwordHash });
      return { person: await personRow(c, made.id) };
    });
  }

  /**
   * A new password for an invited person, from an admin (not their own: they
   * change theirs): kept for their email, beside an emailed link if they have
   * one, every session of theirs ended. `{ person }` or `{ refused }`.
   */
  function givePassword({ id, by, passwordHash }) {
    return db.inTransaction(async (c) => {
      const { rows: [named] } = await c.query('SELECT email FROM people WHERE id = $1', [id]);
      if (named?.email) await lock(c, [`email:${named.email}`, `login:password:${named.email}`]);
      await c.query('SELECT 1 FROM people WHERE id = $1 FOR UPDATE', [id]);
      const row = await personRow(c, id);
      const refused = adminRefusal(row, by);
      if (refused) return { refused };
      await keepPassword(c, { email: row.email, id, passwordHash });
      await c.query('DELETE FROM sessions WHERE person_id = $1', [id]);
      return { person: await personRow(c, id) };
    });
  }

  /**
   * Why an admin may not change or take the access of person `id`, or null:
   * gone, themselves, or a person no admin invited (their role is their way
   * in's). `{ status, error?, via? }` (`via` their first way in, for the words).
   * `ways` are the logins that make them the admin's: an invite's and a password's;
   * for a change of role, Google's too (`ROLE_WAYS`), since Google keeps the role it finds.
   */
  const adminRefusal = (row, by, ways = INVITED_WAYS) => {
    if (!row) return { status: 404, error: INVITE_SAYS.gone };
    if (row.id === by.userId) return { status: 409, error: INVITE_SAYS.notYours };
    if (!row.via.some((via) => ways.includes(via))) return { status: 409, via: row.via[0] };
    return null;
  };

  /** A fresh one-time link for an invited person (an admin's own too), made by an admin: `{ person }` or `{ refused }`. */
  function newLink({ id, tokenHash, ttlMs }) {
    return db.inTransaction(async (c) => {
      const row = await personRow(c, id);
      const refused = adminRefusal(row, { userId: null });
      if (refused) return { refused };
      // An emailed link opens only with an email login: someone given a password alone has none.
      if (!row.via.includes('email')) return { refused: { status: 409, error: INVITE_SAYS.noEmailLink } };
      await addLink(c, id, tokenHash, ttlMs);
      return { person: row };
    });
  }

  /**
   * A link asked for from the sign-in page: for an invited person with this
   * email whose access stands, at most one a minute (`everyMs`). Their row, or
   * null when there is no one to send to (said the same to whoever asked).
   */
  function askLink({ email, tokenHash, ttlMs, everyMs }) {
    return db.inTransaction(async (c) => {
      await lock(c, [`email:${email}`]);
      const { rows: [person] } = await c.query(
        `SELECT p.id, p.name, p.email,
                (SELECT max(k.created_at) FROM email_links k WHERE k.person_id = p.id) > now() - make_interval(secs => $2) AS recent
           FROM logins l JOIN people p ON p.id = l.person_id
          WHERE l.source = 'email' AND l.subject = $1 AND p.removed_at IS NULL`,
        [email, everyMs / 1000],
      );
      if (!person || person.recent) return null;
      await addLink(c, person.id, tokenHash, ttlMs);
      return person;
    });
  }

  /**
   * An emailed link used: once, before it expires, by a person whose email
   * access stands; a session made, their role kept. `{ person }`, or `{ refused: true }`.
   */
  function openLink({ linkHash, tokenHash, sessionMs }) {
    return admitting(db.inTransaction(async (c) => {
      const { rows: [link] } = await c.query(
        `SELECT k.person_id, l.subject FROM email_links k
           JOIN people p ON p.id = k.person_id AND p.removed_at IS NULL
           JOIN logins l ON l.person_id = p.id AND l.source = 'email'
          WHERE k.token_hash = $1 AND k.used_at IS NULL AND k.expires_at > now()
          FOR UPDATE OF k`,
        [linkHash],
      );
      if (!link) return { refused: true };
      await c.query('UPDATE email_links SET used_at = now() WHERE token_hash = $1', [linkHash]);
      await sweep(c);
      return { person: await signedIn(c, { id: link.person_id }, { source: 'email', subject: link.subject, tokenHash, sessionMs }) };
    }));
  }

  /**
   * A password set (`scripts/set-password.js`, from its hash): for the person
   * with `email`, or a new one with `name` and `role`; their name and role
   * changed when given, their access back if an admin had taken it, the hash
   * replacing any they had and every session of theirs ended.
   * `{ person, made }`, or `{ refused: 'new' }` for a new person without a name and role.
   */
  function setPassword({ email, name = null, role = null, passwordHash }) {
    return db.inTransaction(async (c) => {
      await lock(c, [`email:${email}`, `login:password:${email}`]);
      let { rows: [person] } = await c.query('SELECT id FROM people WHERE email = $1 FOR UPDATE', [email]);
      if (!person) ({ rows: [person] } = await c.query("SELECT person_id AS id FROM logins WHERE source = 'password' AND subject = $1", [email]));
      const made = !person;
      if (made) {
        if (!name || !role) return { refused: 'new' };
        ({ rows: [person] } = await c.query('INSERT INTO people (id, name, role, email) VALUES ($1, $2, $3, $4) RETURNING id', [newId(), name, role, email]));
      } else {
        await c.query('UPDATE people SET name = coalesce($2, name), role = coalesce($3, role), removed_at = NULL WHERE id = $1', [person.id, name, role]);
        await c.query('DELETE FROM sessions WHERE person_id = $1', [person.id]);
      }
      await keepPassword(c, { email, id: person.id, passwordHash });
      return { person: await personRow(c, person.id), made };
    });
  }

  /**
   * The session of that name (`SESSION_ROLE`), or the collector (`COLLECTOR_ROLE`), made if there is
   * none, its access back if it had been taken. `{ person, made }`. scripts/session-key.js's and
   * scripts/collector-key.js's alone: no sign-in makes either.
   */
  function sessionWorker({ name, role = SESSION_ROLE }) {
    if (![SESSION_ROLE, COLLECTOR_ROLE].includes(role)) throw new Error(`No worker is of the role ${role}.`);
    return db.inTransaction(async (c) => {
      await lock(c, [`${role}:${name}`]);
      let { rows: [person] } = await c.query('SELECT id FROM people WHERE role = $1 AND name = $2 ORDER BY created_at LIMIT 1 FOR UPDATE', [role, name]);
      const made = !person;
      if (made) ({ rows: [person] } = await c.query('INSERT INTO people (id, name, role) VALUES ($1, $2, $3) RETURNING id', [newId(), name, role]));
      else await c.query('UPDATE people SET removed_at = NULL WHERE id = $1', [person.id]);
      return { person: await personRow(c, person.id), made };
    });
  }

  /** The password hash kept for `email`, when its person's access stands; else null. */
  async function passwordOf(email) {
    const { rows } = await pool.query(
      `SELECT l.password_hash FROM logins l JOIN people p ON p.id = l.person_id AND p.removed_at IS NULL
        WHERE l.source = 'password' AND l.subject = $1`,
      [email],
    );
    return rows[0]?.password_hash ?? null;
  }

  /** Person `id`'s own password, `{ email, passwordHash }`, when they have one and their access stands; else null. */
  async function passwordOfPerson(id) {
    const { rows } = await pool.query(
      `SELECT l.subject AS email, l.password_hash AS "passwordHash" FROM logins l JOIN people p ON p.id = l.person_id AND p.removed_at IS NULL
        WHERE l.source = 'password' AND l.person_id = $1 ORDER BY l.subject LIMIT 1`,
      [id],
    );
    return rows[0] ?? null;
  }

  /**
   * A person's own password changed, from the one the route checked
   * (`oldHash`: changed meanwhile, it refuses); every other session of theirs
   * ended, this one (`keep`, its hash) kept. `{ changed: true }` or `{ refused: true }`.
   */
  function changePassword({ id, oldHash, passwordHash, keep }) {
    return db.inTransaction(async (c) => {
      const { rowCount } = await c.query("UPDATE logins SET password_hash = $3 WHERE person_id = $1 AND source = 'password' AND password_hash = $2", [id, oldHash, passwordHash]);
      if (!rowCount) return { refused: true };
      await c.query('DELETE FROM sessions WHERE person_id = $1 AND token_hash IS DISTINCT FROM $2', [id, keep]);
      return { changed: true };
    });
  }

  /**
   * A person signed in by their password, once the route has checked it against
   * `passwordHash`: that hash, still theirs (a password changed meanwhile
   * refuses), and their access standing. `{ person }`, or `{ refused: true }`.
   */
  function passwordSignIn({ email, passwordHash, tokenHash, sessionMs }) {
    return admitting(db.inTransaction(async (c) => {
      const { rows: [login] } = await c.query(
        `SELECT l.person_id FROM logins l JOIN people p ON p.id = l.person_id AND p.removed_at IS NULL
          WHERE l.source = 'password' AND l.subject = $1 AND l.password_hash = $2 FOR UPDATE OF l`,
        [email, passwordHash],
      );
      if (!login) return { refused: true };
      await sweep(c);
      return { person: await signedIn(c, { id: login.person_id }, { source: 'password', subject: email, tokenHash, sessionMs }) };
    }));
  }

  /** Everyone whose access stands, as an admin's list reads them, by name. */
  async function listPeople() {
    const { rows } = await pool.query(`${PERSON_ROW} WHERE p.removed_at IS NULL ORDER BY lower(p.name), p.id`);
    return rows;
  }

  /**
   * The role of an invited person, one given a password, or one who comes in by Google, changed by
   * an admin (not their own): `{ person }` or `{ refused }`. A host app's person alone has theirs
   * from the host's link.
   */
  function changeRole({ id, role, by }) {
    return db.inTransaction(async (c) => {
      await c.query('SELECT 1 FROM people WHERE id = $1 FOR UPDATE', [id]);
      const row = await personRow(c, id);
      const refused = adminRefusal(row, by, ROLE_WAYS);
      if (refused) return { refused };
      await c.query('UPDATE people SET role = $2 WHERE id = $1', [id, role]);
      return { person: await personRow(c, id) };
    });
  }

  /**
   * An invited person's access taken by an admin (not their own): their email
   * and password logins and links gone, their sessions ended, hidden from the list. Their
   * tasks and comments stay theirs; an invite gives access back. `{ removed: true }` or `{ refused }`.
   */
  function removeAccess({ id, by }) {
    return db.inTransaction(async (c) => {
      await c.query('SELECT 1 FROM people WHERE id = $1 FOR UPDATE', [id]);
      const refused = adminRefusal(await personRow(c, id), by);
      if (refused) return { refused };
      await c.query("DELETE FROM logins WHERE person_id = $1 AND source IN ('email', 'password')", [id]);
      await c.query('DELETE FROM email_links WHERE person_id = $1', [id]);
      await c.query('DELETE FROM sessions WHERE person_id = $1', [id]);
      await c.query('UPDATE people SET removed_at = now() WHERE id = $1', [id]);
      return { removed: true };
    });
  }

  /** The person a session's token hash is theirs, while it lasts and their access stands; null otherwise. */
  async function sessionPerson(tokenHash) {
    const { rows } = await pool.query(
      'SELECT p.id, p.name, p.role, p.email FROM sessions s JOIN people p ON p.id = s.person_id WHERE s.token_hash = $1 AND s.expires_at > now() AND p.removed_at IS NULL',
      [tokenHash],
    );
    return rows[0] ?? null;
  }

  /** A session ended. */
  async function endSession(tokenHash) {
    await pool.query('DELETE FROM sessions WHERE token_hash = $1', [tokenHash]);
  }

  /** A person by their id here, any of their logins' ids (the host's, Google's, an email), or their email; or null. */
  async function findPerson(who) {
    const { rows } = await pool.query(
      `SELECT p.id, p.name, p.role FROM people p
        WHERE p.id = $1 OR p.email = lower($1) OR EXISTS (SELECT 1 FROM logins l WHERE l.person_id = p.id AND l.subject = $1)
        ORDER BY p.id = $1 DESC, p.removed_at IS NULL DESC LIMIT 1`,
      [who],
    );
    return rows[0] ?? null;
  }

  /** The project's settings, as the calls answer them. */
  async function getProject() {
    const { rows } = await pool.query('SELECT settings, version, updated_at, updated_by FROM project');
    return projectAnswer(rows[0], modules);
  }

  /**
   * The project's settings replaced, from the version they were read at.
   * `{ project }`, or `{ refused: { status: 409, error, project } }` with them
   * as they are now when someone changed them since.
   */
  function saveProject({ settings, ifVersion, by }) {
    return db.inTransaction(async (c) => {
      const { rows: [row] } = await c.query('SELECT settings, version, updated_at, updated_by FROM project FOR UPDATE');
      if (row.version !== ifVersion) return { refused: { status: 409, error: PROJECT_SAYS.stale, project: projectAnswer(row, modules) } };
      const { rows: [saved] } = await c.query(
        `UPDATE project SET settings = $1, version = version + 1, updated_at = now(), updated_by = $2
          RETURNING settings, version, updated_at, updated_by`,
        [JSON.stringify(settings), by.userId],
      );
      return { project: projectAnswer(saved, modules) };
    });
  }

  return { signIn, googleSignIn, invite, addWithPassword, givePassword, newLink, askLink, openLink, setPassword, sessionWorker, passwordOf, passwordOfPerson, changePassword, passwordSignIn, listPeople, changeRole, removeAccess, sessionPerson, endSession, findPerson, getProject, saveProject };
}
