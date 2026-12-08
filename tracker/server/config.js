// The server's settings, all from the environment, read once at start. A
// deployment that leaves out what it needs is refused at start with every
// missing or wrong setting named, never half-started.
import { createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';

import { ENG_PROJECT_RE, engNamesOf, engTimeZoneOf } from './eng.js';
import { readModuleConfig } from './modules.js';
import { optionalImport } from './optional.js';
import { TRACKER_MODES, emailOf } from './people.js';
import { THIS_MACHINE } from './personalKeys.js';
import { HYBRID, algorithmOf, namesOnce } from './signIn.js';
import { parseTrackerLinks } from './trackerLinks.js';

/** A version 2 key document's members, in the order `npm run keys` writes them; each once, and no other. */
const DOCUMENT_MEMBERS = ['v', 'alg', 'ml-dsa-65', 'ed25519'];
const DOCUMENT_KEYS = { 'ml-dsa-65': 'ML-DSA-65', ed25519: 'Ed25519' };

/**
 * Whether this Node checks ML-DSA's context, which version 2 needs (Node 24.8 and later): a signature made under one
 * context must fail without it. Asked once, when a version 2 document is first read.
 */
let contextChecked = null;
const checksContext = () => {
  if (contextChecked === null) {
    try {
      const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-65');
      const signature = sign(null, Buffer.from('x'), { key: privateKey, context: Buffer.from(HYBRID.label) });
      contextChecked = verify(null, Buffer.from('x'), { key: publicKey, context: Buffer.from(HYBRID.label) }, signature) && !verify(null, Buffer.from('x'), publicKey, signature);
    } catch {
      contextChecked = false;
    }
  }
  return contextChecked;
};

/**
 * A version 2 key document (`{"v":2,"alg":"ML-DSA-65-Ed25519","ml-dsa-65":"<SPKI>","ed25519":"<SPKI>"}`, one line of
 * JSON, what `npm run keys -- --alg ml-dsa-65-ed25519` prints): a frozen `{ v, alg, 'ml-dsa-65', ed25519 }` of
 * KeyObjects, or `{ error }`. The version is the document's, and it must be 2.
 */
function readDocument(raw, name) {
  const not = (why) => ({ error: `${name} isn’t a version 2 key document: ${why}.` });
  let doc;
  try {
    doc = JSON.parse(raw);
  } catch {
    return not('it isn’t JSON');
  }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return not('it isn’t a JSON object');
  if (!namesOnce(raw)) return not('a member is named twice');
  if (doc.v !== 2 && Object.hasOwn(doc, 'v')) return not(`its "v" is ${JSON.stringify(doc.v)}; the Tracker takes 2 (a version 1 key is one key, not a document)`);
  const names = Object.keys(doc);
  if (names.length !== DOCUMENT_MEMBERS.length || !DOCUMENT_MEMBERS.every((m) => names.includes(m))) return not(`its members are ${DOCUMENT_MEMBERS.slice(0, -1).join(', ')} and ${DOCUMENT_MEMBERS.at(-1)}, each once`);
  if (doc.alg !== HYBRID.alg) return not(`its "alg" is ${JSON.stringify(doc.alg)}; version 2 is ${HYBRID.alg}`);
  const keys = {};
  for (const [member, type] of Object.entries(DOCUMENT_KEYS)) {
    try {
      if (typeof doc[member] !== 'string' || !/^[A-Za-z0-9+/]+={0,2}$/.test(doc[member])) throw new Error('not base64');
      keys[member] = createPublicKey({ key: Buffer.from(doc[member], 'base64'), format: 'der', type: 'spki' });
    } catch {
      keys[member] = null;
    }
    if (keys[member]?.asymmetricKeyType !== member) return not(`its "${member}" isn’t an ${type} public key (one line of base64 SPKI)`);
  }
  if (!checksContext()) return { error: `${name} is a version 2 key document, which needs Node 24.8 or later (ML-DSA’s context); this is Node ${process.versions.node}.` };
  return { value: Object.freeze({ v: 2, alg: HYBRID.alg, 'ml-dsa-65': keys['ml-dsa-65'], ed25519: keys.ed25519 }) };
}

/**
 * A host app's public key (`HOST_PUBLIC_KEY`, or `HOST_PUBLIC_KEY_NEXT` as `name`
 * says). Version 1 is one key: the base64 of its SPKI DER (one line, what `npm run
 * keys` prints) or a PEM, Ed25519 or ML-DSA-65 alone, its type fixing the one
 * algorithm its links are checked with (server/signIn.js). Version 2 is a key
 * document, one line of JSON starting with `{` (readDocument, above): an ML-DSA-65
 * key and an Ed25519 key, every link signed by both. A KeyObject, a document, or `{ error }`.
 */
export function readPublicKey(text, name = 'HOST_PUBLIC_KEY') {
  const raw = String(text ?? '').trim().replaceAll('\\n', '\n');
  if (!raw) return { error: `${name} is missing: the host app’s public key, Ed25519 or ML-DSA-65, or a version 2 key document (npm run keys makes a pair).` };
  if (raw.startsWith('{') || raw.startsWith('[')) return readDocument(raw, name);
  try {
    const key = raw.startsWith('-----BEGIN')
      ? createPublicKey(raw)
      : createPublicKey({ key: Buffer.from(raw, 'base64'), format: 'der', type: 'spki' });
    if (!algorithmOf(key)) return { error: `${name} is a ${key.asymmetricKeyType} key; the Tracker takes ML-DSA-65 or Ed25519 alone.` };
    return { value: key };
  } catch {
    return { error: `${name} isn’t a public key: give the one-line base64 npm run keys prints, or a PEM.` };
  }
}

/** The KeyObjects a host key holds: one for a version 1 key, two for a version 2 document. */
const keysIn = (key) => (key?.v === 2 ? [key['ml-dsa-65'], key.ed25519] : key ? [key] : []);

/** A web address's origin (`https://tracker.example.com`), or null. */
const originOf = (text) => {
  try {
    const url = new URL(String(text ?? '').trim());
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.hostname ? url.origin : null;
  } catch {
    return null;
  }
};

const listOf = (text) => String(text ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const DOMAIN_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;
/** An issuer's address: https, or http on this machine alone (the tests' stand-in). */
const issuerOf = (text) => {
  try {
    const url = new URL(String(text).trim());
    const local = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname);
    return (url.protocol === 'https:' || (url.protocol === 'http:' && local)) && !url.search && !url.hash ? url.href.replace(/\/$/, '') : null;
  } catch {
    return null;
  }
};

/**
 * Google sign-in for the team's own people (docs/API.md, "Signing in with Google"): the
 * OAuth client, its secret and our domains, all of them or none. GOOGLE_ADMINS
 * (who is raised to admin here; often none, since roles are set in People) and
 * GOOGLE_ISSUER (Google's unless a test says otherwise) may be left out, but
 * either set alone is a Google setting, so the rest are asked for. None set is
 * `{ value: null }` (no Google on this Tracker); some set is every missing or
 * wrong one named in `errors`.
 */
export function readGoogle(env) {
  const names = ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_DOMAINS', 'GOOGLE_ADMINS', 'GOOGLE_ISSUER'];
  if (!names.some((name) => String(env[name] ?? '').trim())) return { value: null };
  const errors = [];
  const clientId = String(env.GOOGLE_CLIENT_ID ?? '').trim();
  const clientSecret = String(env.GOOGLE_CLIENT_SECRET ?? '').trim();
  if (!clientId) errors.push('GOOGLE_CLIENT_ID is missing: the OAuth client’s id, from Google Cloud (a Google setting is set, so the client, its secret and the domains are needed).');
  if (!clientSecret) errors.push('GOOGLE_CLIENT_SECRET is missing: the OAuth client’s secret.');
  const domains = listOf(env.GOOGLE_DOMAINS).map((d) => d.toLowerCase());
  if (!domains.length || !domains.every((d) => DOMAIN_RE.test(d))) errors.push('GOOGLE_DOMAINS is missing or wrong: our Workspace domains whose people sign in with Google, comma-separated (example.com).');
  const admins = listOf(env.GOOGLE_ADMINS).map(emailOf);
  if (admins.includes(null)) errors.push('GOOGLE_ADMINS must be email addresses, comma-separated, or left out: who of our team Google raises to admin here (roles are set in People).');
  const issuer = issuerOf(env.GOOGLE_ISSUER || 'https://accounts.google.com');
  if (!issuer) errors.push('GOOGLE_ISSUER must be an https address (it is Google’s, https://accounts.google.com, unless a test says otherwise).');
  if (errors.length) return { errors };
  return { value: Object.freeze({ clientId, clientSecret, domains: Object.freeze(domains), admins: Object.freeze(admins), issuer }) };
}

/** A yes-or-no setting: `yes` or `no` (any case), `fallback` when left out or empty (as compose passes one not set), and null for anything else. */
const yesNo = (text, fallback) => {
  const word = String(text ?? '').trim().toLowerCase();
  if (!word) return fallback;
  return word === 'yes' ? true : word === 'no' ? false : null;
};

/** A guide's address: https, a host, no user or password in it; null for anything else. */
function guideAddress(text) {
  try {
    const address = new URL(text);
    return address.protocol === 'https:' && address.hostname && !address.username && !address.password ? address.href : null;
  } catch {
    return null;
  }
}

/**
 * Help (docs/API.md, "Signing in from the host app"): the team guide's address (`HELP_URL`, an
 * https address, or `off` for none; left out or empty, `HELP_URL_DEFAULT`, the guide an image may be
 * built with, `--build-arg HELP_URL_DEFAULT=…`, and none when it wasn't) and whether the sign-in
 * pages show it too (`HELP_ON_SIGN_IN`, `yes` or `no`, `no` when left out). The guide is the team's
 * own, so signed in it is staff's (`help.read`); signed out the Tracker can't tell who is reading, so
 * only a Tracker no client signs in to says `yes`. No guide is `{ value: null }`.
 */
export function readHelp(env) {
  const errors = [];
  const builtIn = String(env.HELP_URL_DEFAULT ?? '').trim();
  let url = builtIn ? guideAddress(builtIn) : null;
  if (builtIn && !url) errors.push('HELP_URL_DEFAULT must be an https address: the team guide the image was built with.');
  const text = String(env.HELP_URL ?? '').trim();
  if (text) {
    const address = guideAddress(text);
    if (text.toLowerCase() === 'off') url = null;
    else if (address) url = address;
    else errors.push('HELP_URL must be the team guide’s https address, or off for no Help link; leave it out for the guide the image was built with, if any.');
  }
  const onSignIn = yesNo(env.HELP_ON_SIGN_IN, false);
  if (onSignIn === null) errors.push('HELP_ON_SIGN_IN must be yes or no: whether the sign-in pages show Help too (yes only where no client signs in).');
  if (errors.length) return { errors };
  return { value: url ? Object.freeze({ url, onSignIn }) : null };
}

/**
 * Mail through SMTP (SES's, or any): `SMTP_URL` and `MAIL_FROM` together, or
 * neither (`{ value: null }`: invites still work, their links handed to the
 * admin to send).
 */
export function readMail(env) {
  const url = String(env.SMTP_URL ?? '').trim();
  const from = String(env.MAIL_FROM ?? '').trim();
  if (!url && !from) return { value: null };
  const errors = [];
  let smtp = null;
  try {
    smtp = new URL(url);
    if (!['smtp:', 'smtps:'].includes(smtp.protocol) || !smtp.hostname) smtp = null;
  } catch {
    smtp = null;
  }
  if (!smtp) errors.push('SMTP_URL is missing or wrong: smtps://user:password@host:465 (SES’s SMTP credentials), set with MAIL_FROM.');
  const address = /<([^<>]+)>\s*$/.exec(from)?.[1] ?? from;
  if (!emailOf(address) || from.length > 200) errors.push('MAIL_FROM is missing or wrong: who the Tracker’s mail is from, "Name <tracker@example.com>", set with SMTP_URL.');
  if (errors.length) return { errors };
  return { value: Object.freeze({ url, from }) };
}

/**
 * Alerts (docs/API.md, "Alerts"): the hour (UTC, 0–23, 13 by default) the
 * daily sweep runs from, and the project's Slack channel's incoming webhook
 * (`SLACK_WEBHOOK_URL`, optional: without it alerts are kept and shown on the
 * page only). The webhook is https, or http on this machine alone (the tests'
 * stand-in).
 */
export function readAlerts(env) {
  const errors = [];
  const hour = Number(env.ALERT_HOUR ?? 13);
  if (String(env.ALERT_HOUR ?? '').trim() === '' && env.ALERT_HOUR !== undefined) errors.push('ALERT_HOUR is empty: leave it out for 13, or give an hour, 0 to 23 (UTC).');
  else if (!Number.isInteger(hour) || hour < 0 || hour > 23) errors.push('ALERT_HOUR must be an hour, 0 to 23 (UTC): when each day’s alerts are swept and sent.');
  const raw = String(env.SLACK_WEBHOOK_URL ?? '').trim();
  let slackWebhookUrl = null;
  if (raw) {
    slackWebhookUrl = issuerOf(raw) ? raw : null;
    if (!slackWebhookUrl) errors.push('SLACK_WEBHOOK_URL must be the channel’s incoming webhook, https://hooks.slack.com/services/…');
  }
  if (errors.length) return { errors };
  return { value: Object.freeze({ hour, slackWebhookUrl }) };
}

/** Engineering's names of this Tracker's own (`server/eng-names.js`'s `ENG_NAMES`, a file a copy may not have), or null. */
export const OWN_ENG_NAMES = (await optionalImport(() => import('./eng-names.js'), 'server/eng-names.js'))?.ENG_NAMES ?? null;

/**
 * Engineering (docs/API.md, "Engineering"): what this Tracker is (`TRACKER_MODE`: `project`, the
 * default, or `company`, which holds every project), and, on a project's Tracker, the one project
 * whose batches it takes (`ENG_PROJECT`; unset: it takes none). The company's takes every project,
 * so it names none. Staff are the team and admins, whatever their email: no setting decides it.
 * Its names (`engNames`, server/eng.js): `ENG_NAMES`, JSON `{ "organizations": [...], "sources": [...] }`, where set;
 * else the Tracker's own (`own`, server/eng-names.js); else the defaults. The time zone work's days are counted in
 * (`engTimeZone`): `ENG_TIME_ZONE`, America/New_York where unset.
 */
export function readEngineering(env, own = OWN_ENG_NAMES) {
  const errors = [];
  const rawMode = String(env.TRACKER_MODE ?? '').trim();
  const mode = rawMode || 'project';
  if (!TRACKER_MODES.includes(mode)) errors.push(`TRACKER_MODE must be one of ${TRACKER_MODES.join(' or ')}: a project’s Tracker (the default) or the company’s.`);
  const engProject = String(env.ENG_PROJECT ?? '').trim() || null;
  if (engProject && mode === 'company') errors.push('ENG_PROJECT is a project’s Tracker’s: the company’s takes every project, so leave it out.');
  else if (engProject && !ENG_PROJECT_RE.test(engProject)) errors.push('ENG_PROJECT must be a project’s id, as the collector names it (lower-case letters, digits, dots, dashes; website).');
  const names = readEngNames(env.ENG_NAMES, own);
  if (names.errors) errors.push(...names.errors);
  const zone = engTimeZoneOf(env.ENG_TIME_ZONE);
  if (zone.errors) errors.push(...zone.errors);
  if (errors.length) return { errors };
  return { value: Object.freeze({ mode, engProject, engNames: names.value, engTimeZone: zone.value }) };
}

/** Engineering's names from `ENG_NAMES` (JSON) where it is set, else the Tracker's own (`own`), else the defaults. */
function readEngNames(setting, own) {
  const raw = String(setting ?? '').trim();
  if (!raw) {
    const names = engNamesOf(own);
    return names.errors ? { errors: names.errors.map((e) => `server/eng-names.js: ${e}`) } : names;
  }
  let given;
  try {
    given = JSON.parse(raw);
  } catch {
    return { errors: ['ENG_NAMES must be JSON: { "organizations": ["Our company"], "sources": ["AWS", …] }, either left out for its default.'] };
  }
  const names = engNamesOf(given);
  return names.errors ? { errors: names.errors.map((e) => `ENG_NAMES: ${e}`) } : names;
}

/** The settings that name a host app: with none of them set, the Tracker has no host. */
const HOST_SETTINGS = ['HOST_URL', 'HOST_NAME', 'HOST_PUBLIC_KEY', 'HOST_PUBLIC_KEY_NEXT', 'HOST_SIGNS_IN'];

/**
 * The host app whose signed link opens the Tracker (docs/API.md, "Signing in from the host app"): its
 * address, its name and its public key, all three, or none of the host's settings at all. With none,
 * there is no host: people sign in on the Tracker's own page alone (a password, Google or an emailed
 * link), and no link opens a session. `{ value }` or `{ errors }`.
 */
export function readHost(env) {
  if (!HOST_SETTINGS.some((name) => String(env[name] ?? '').trim())) {
    return { value: Object.freeze({ name: null, url: null, signsIn: false, publicKey: null, publicKeyNext: null }) };
  }
  const errors = [];
  const hostUrl = originOf(env.HOST_URL) ? String(env.HOST_URL).trim() : null;
  if (!hostUrl) errors.push('HOST_URL is missing or not a web address: where a signed-out person goes to open the Tracker again (the host app).');
  const hostName = String(env.HOST_NAME ?? '').trim();
  if (!hostName || hostName.length > 100) errors.push('HOST_NAME is missing: the host app’s name, as people know it (up to 100 characters).');
  const hostSignsIn = yesNo(env.HOST_SIGNS_IN, true);
  if (hostSignsIn === null) errors.push('HOST_SIGNS_IN must be yes or no: whether HOST_URL is an app whose Tracker link signs its people in (yes, the default) or only the project’s home, a repository say (no).');
  const key = readPublicKey(env.HOST_PUBLIC_KEY);
  if (key.error) errors.push(key.error);
  // A second host key while the host moves to a new one (its Ed25519 key to a version 2 document, say): links
  // signed with either open until the old is taken out. Unset, there is none, and HOST_PUBLIC_KEY alone is checked.
  const nextKey = String(env.HOST_PUBLIC_KEY_NEXT ?? '').trim() ? readPublicKey(env.HOST_PUBLIC_KEY_NEXT, 'HOST_PUBLIC_KEY_NEXT') : { value: null };
  if (nextKey.error) errors.push(nextKey.error);
  // A version 2 document's keys are its own (RFC 10073 forbids reusing a composite's keys anywhere else): one also set
  // as the other setting's version 1 key would open links it signed alone, and both halves would not be required.
  if (!errors.length && [key.value, nextKey.value].some((k) => k?.v === 2) && keysIn(key.value).some((a) => keysIn(nextKey.value).some((b) => a.equals(b)))) {
    errors.push('HOST_PUBLIC_KEY and HOST_PUBLIC_KEY_NEXT share a key: a version 2 document’s two keys are its own alone (RFC 10073), never a version 1 key or another document’s too.');
  }
  if (errors.length) return { errors };
  return { value: Object.freeze({ name: hostName, url: hostUrl, signsIn: hostSignsIn, publicKey: key.value, publicKeyNext: nextKey.value }) };
}

/**
 * Its own TLS listener (server/tls.js), for the proxy in front of it: `TLS_CERT_FILE` and `TLS_KEY_FILE` both, or
 * neither (none); `TLS_PORT`, 3443 unless set; and `PLAIN_HTTP=no` once nothing reaches it over plain HTTP, which
 * needs the listener.
 */
export function readTls(env) {
  const errors = [];
  const certFile = String(env.TLS_CERT_FILE ?? '').trim();
  const keyFile = String(env.TLS_KEY_FILE ?? '').trim();
  if (Boolean(certFile) !== Boolean(keyFile)) errors.push('TLS_CERT_FILE and TLS_KEY_FILE go together: the files of the certificate and its key, both or neither.');
  const port = Number(env.TLS_PORT ?? 3443);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('TLS_PORT must be a port number.');
  const plainHttp = yesNo(env.PLAIN_HTTP, true);
  if (plainHttp === null) errors.push('PLAIN_HTTP must be yes or no: whether it serves plain HTTP on PORT beside its TLS listener (yes, the default).');
  else if (!plainHttp && !(certFile && keyFile)) errors.push('PLAIN_HTTP=no needs TLS_CERT_FILE and TLS_KEY_FILE: without them it would serve nothing.');
  if (errors.length) return { errors };
  return { value: { plainHttp, tls: certFile ? Object.freeze({ port, certFile, keyFile }) : null } };
}

/**
 * Whether this machine alone reaches the Tracker (`LOCAL_ONLY`, `yes` or `no`, `no` when left out): one run on
 * someone's own machine, its port bound to 127.0.0.1, as the repository's compose.yml runs it. A key that works unattended (a
 * session's, an agent's, the collector's) is then taken over plain HTTP from any address, so long as the call names
 * this machine in its `Host` (server/personalKeys.js, `namesThisMachine`): in a container, this machine's calls come
 * from the container network's gateway, not loopback, and a call from across the network names another address. Only
 * where `APP_URL` is plain HTTP on this machine (`appUrl`, null when it is missing and named already).
 */
export function readLocalOnly(env, appUrl) {
  const localOnly = yesNo(env.LOCAL_ONLY, false);
  if (localOnly === null) return { errors: ['LOCAL_ONLY must be yes or no: whether this machine alone reaches the Tracker (no, the default).'] };
  if (localOnly && appUrl && !(appUrl.startsWith('http:') && THIS_MACHINE.includes(new URL(appUrl).hostname))) {
    return { errors: [`LOCAL_ONLY=yes is for a Tracker this machine alone reaches, at http://localhost:<port> (or 127.0.0.1, or [::1]); APP_URL is ${appUrl}.`] };
  }
  return { value: localOnly };
}

/**
 * The settings, from `env`. Answers `{ value }` or `{ errors }` (every one),
 * so a deployment learns all it must fix at once.
 */
export function readConfig(env = process.env) {
  const errors = [];
  const appUrl = originOf(env.APP_URL);
  if (!appUrl) errors.push('APP_URL is missing or not a web address: where this Tracker is reached (https://tracker.example.com).');
  const host = readHost(env);
  if (host.errors) errors.push(...host.errors);
  if (!env.DATABASE_URL) errors.push('DATABASE_URL is missing: the Tracker’s own Postgres (postgres://user:password@host:5432/tracker).');
  const port = Number(env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('PORT must be a port number.');
  const tls = readTls(env);
  if (tls.errors) errors.push(...tls.errors);
  const local = readLocalOnly(env, appUrl);
  if (local.errors) errors.push(...local.errors);
  const sessionHours = Number(env.SESSION_HOURS ?? 12);
  if (!Number.isFinite(sessionHours) || sessionHours <= 0 || sessionHours > 24 * 30) errors.push('SESSION_HOURS must be a number of hours, at most 720.');
  const help = readHelp(env);
  if (help.errors) errors.push(...help.errors);
  const google = readGoogle(env);
  if (google.errors) errors.push(...google.errors);
  const mail = readMail(env);
  if (mail.errors) errors.push(...mail.errors);
  const alerts = readAlerts(env);
  if (alerts.errors) errors.push(...alerts.errors);
  const eng = readEngineering(env);
  if (eng.errors) errors.push(...eng.errors);
  // Every Tracker the team runs, for staff to move between (server/trackerLinks.js): unset, none; a list it can't take is refused here.
  const links = parseTrackerLinks(env.TRACKER_LINKS);
  if (links.errors) errors.push(...links.errors);
  // Each module's own (server/modules.js), by its name.
  const modules = readModuleConfig(env);
  errors.push(...modules.errors);
  if (errors.length) return { errors };
  return {
    value: Object.freeze({
      port,
      // Whether it serves plain HTTP on `port` too (false: over TLS alone), and its TLS listener (null: none).
      plainHttp: tls.value.plainHttp,
      tls: tls.value.tls,
      databaseUrl: env.DATABASE_URL,
      // `DATABASE_SSL=require` for a managed Postgres that insists on TLS; a cluster's own needs none.
      databaseSsl: env.DATABASE_SSL === 'require' ? { rejectUnauthorized: true } : false,
      appUrl,
      hostName: host.value.name,
      hostUrl: host.value.url,
      // Whether the host's link signs its people in (false: HOST_URL is only the project's home, and the sign-in page says so).
      hostSignsIn: host.value.signsIn,
      hostPublicKey: host.value.publicKey,
      // The host's second key during a switch of keys, or null (none).
      hostPublicKeyNext: host.value.publicKeyNext,
      // The team guide's address, for staff, and whether the sign-in pages show it too (null: no Help link here).
      help: help.value,
      sessionMs: sessionHours * 60 * 60 * 1000,
      // Our team's other way in (null: none here), and mail for invites and sign-in links (null: links are handed to the admin).
      google: google.value,
      mail: mail.value,
      // The daily sweep's hour (UTC) and the project's Slack channel (null: alerts are shown on the page only).
      alerts: alerts.value,
      // A project's Tracker or the company's; who is staff (they alone see engineering); the one project whose batches it takes.
      mode: eng.value.mode,
      engProject: eng.value.engProject,
      // Engineering's names: our organizations and the sources of cost (server/eng.js, `engNamesOf`).
      engNames: eng.value.engNames,
      // The time zone work's days are counted in (server/eng.js, `engTimeZoneOf`).
      engTimeZone: eng.value.engTimeZone,
      // Every Tracker the team runs, this one among them, sent to staff alone (null: no list here, so no switcher).
      trackerLinks: links.value,
      // Cookies are Secure, and HSTS sent, wherever the Tracker is served over HTTPS.
      secure: appUrl.startsWith('https:'),
      // This machine alone reaches it (LOCAL_ONLY): a key that works unattended is taken over plain HTTP.
      localOnly: local.value,
      webDir: env.WEB_DIR ?? new URL('../dist/web/', import.meta.url).pathname,
      // Each module's settings, by its name (null: off here).
      modules: Object.freeze(modules.value),
    }),
  };
}
