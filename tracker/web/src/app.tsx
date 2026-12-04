import { useEffect, useId, useState, type CSSProperties, type FormEvent } from 'react';

import { useAskLink, useMe, useOpenLink, usePasswordSignIn } from './api/session.ts';
import type { Host } from './api/types.ts';
import { messageOf } from './lib/format.ts';
import { engViews, trackerMode, type EngView } from './lib/eng.ts';
import { emailOf } from './lib/people.ts';
import { trackersOf } from './lib/trackers.ts';
import { navigate, useLocation } from './nav.ts';
import { MODULE_TABS } from './tracker/modules.ts';
import { HREF, HelpLink, TrackerPage, type TrackerView } from './tracker/page.tsx';
import { INK } from './tracker/theme.ts';
import { FONT, GREY, LoadFailedCard, LoadingCard, Press, HousePage } from './ui/house.tsx';

const VIEW_OF: Readonly<Record<string, TrackerView>> = Object.fromEntries(Object.entries(HREF).map(([view, path]) => [path, view]));

/** Where an emailed link opens: a page whose Sign in press uses it (`/api/sign-in/email/open`). */
const EMAIL_LINK = '/sign-in/email';

/**
 * The Tracker's pages, by the person signed in (`GET /api/me`). Signed out, a
 * page of the ways in this Tracker offers: the host app it is opened from
 * (whose link signs the person in at `/sign-in`), Google for the team's own people, and
 * an emailed link for invited people. A link that failed lands on
 * `/sign-in-failed`, which says so; an emailed link opens `/sign-in/email`.
 * Signed in, the Tracker's tab for the address; an address that is none of its
 * tabs goes to Overall.
 */
export function App() {
  const me = useMe();
  const { path, search } = useLocation();
  const view = VIEW_OF[path];
  const person = me.data?.person ?? null;
  const mode = trackerMode(me.data);
  // An engineering page of the other kind of Tracker goes to this one's own (a project's Engineering, the company's
  // Portfolio). The company's Tracker holds no plan of its own: its home, and any plan page, is the Portfolio.
  const home = mode === 'company' ? '/portfolio' : '/';
  const elsewhere = view === 'engineering' || view === 'portfolio' || view === 'velocity' ? !engViews(true, mode).includes(view as EngView) : view !== undefined && mode === 'company';
  // A module's tab is for whoever it is shown to (`ModuleTab.shown`): anyone else's address for it goes home.
  const tab = MODULE_TABS.find((t) => t.view === view);
  const notShown = Boolean(tab) && mode === 'project' && Boolean(person) && !tab?.shown(person?.abilities ?? [], mode);

  useEffect(() => {
    if (person && (!view || notShown) && path !== '/sign-in-failed' && path !== EMAIL_LINK) navigate(home, { replace: true });
    else if (person && elsewhere) navigate(mode === 'company' ? '/portfolio' : '/engineering', { replace: true });
  }, [person, view, path, elsewhere, notShown, mode, home]);

  if (me.isPending) return <Plain title="Tracker"><LoadingCard>Opening the Tracker…</LoadingCard></Plain>;
  if (me.isError || !me.data) return <Plain title="Tracker"><LoadFailedCard text="The Tracker couldn’t be reached. Check your connection and try again." onRetry={() => void me.refetch()} /></Plain>;
  const { host } = me.data;
  const help = me.data.help ?? null;
  if (path === EMAIL_LINK) return <EmailLink host={host} token={search.get('token') ?? ''} />;
  if (path === '/sign-in-failed') return <SignedOut host={host} help={help} failed signedIn={Boolean(person)} />;
  if (!person) return <SignedOut host={host} help={help} failed={false} signedIn={false} />;
  if (!person.abilities.includes('tracker.read')) return <SignedOut host={host} help={help} failed={false} signedIn />;
  if (!view || elsewhere || notShown) return null;
  return <TrackerPage view={view} person={person} mode={mode} help={me.data.help ?? null} trackers={trackersOf(me.data)} />;
}

/** A page of a few words, in the house's light look: signed out, a link that failed, loading. */
function Plain({ title, children }: { title: string; children: React.ReactNode }) {
  useEffect(() => {
    document.title = title;
  }, [title]);
  return (
    <HousePage>
      <main style={{ flex: 1, overflow: 'auto', display: 'flex', alignItems: 'flex-start', justifyContent: 'center', padding: 'clamp(24px, 10vh, 120px) 16px' }}>
        <div style={{ width: '100%', maxWidth: 520, background: '#fff', border: `1px solid ${GREY.line}`, borderRadius: 16, padding: '28px 28px 24px', display: 'flex', flexDirection: 'column', gap: 14, fontFamily: FONT.sans }}>
          {children}
        </div>
      </main>
    </HousePage>
  );
}

const BUTTON: CSSProperties = { display: 'inline-flex', alignItems: 'center', justifyContent: 'center', height: 40, padding: '0 16px', borderRadius: 8, fontSize: 14, fontWeight: 700, textDecoration: 'none', boxSizing: 'border-box' };
const PRIMARY: CSSProperties = { ...BUTTON, background: INK, color: '#fff', border: `1px solid ${INK}` };
const OUTLINE: CSSProperties = { ...BUTTON, background: '#fff', color: GREY.text, border: `1px solid ${GREY.line}` };
const TEXT: CSSProperties = { margin: 0, fontSize: 15, lineHeight: '22px', color: GREY.soft };

/** Whether `url` is this very Tracker's own address (the company's host is the company's Tracker itself). */
const isHere = (url: string) => {
  try {
    return new URL(url).origin === window.location.origin;
  } catch {
    return false;
  }
};

/**
 * Where a person goes to sign in: the host app signs its people in and sends
 * them here with a link; the team's own people may sign in with Google; someone given
 * a password signs in with it; someone invited by email asks for a fresh link.
 * Each shows only where this Tracker offers it. Signed in already, a link that
 * failed says so and offers the Tracker. Where the host's link signs no one in
 * (`host.signsIn` false: an internal Tracker's home, a repository say), the
 * page's main action is the Tracker's own sign-in (Google where it is on, else
 * the password), and the host's link says only where it goes; a host that is
 * this Tracker itself isn't offered. Help (`help`) shows where the server sends
 * it: to staff signed in, and signed out only where no client signs in.
 */
function SignedOut({ host, help, failed, signedIn }: { host: Host; help: string | null; failed: boolean; signedIn: boolean }) {
  const { path, search } = useLocation();
  // A host that is this Tracker itself brings no one back signed in, whatever it says.
  const hostShown = host.url !== null && host.name !== null && !isHere(host.url);
  const viaHost = host.signsIn !== false && hostShown;
  const ways = [host.password ? 'a password' : '', host.email ? 'an emailed link' : ''].filter(Boolean).join(' or ');
  const title = failed ? 'That link didn’t work' : signedIn ? 'This Tracker isn’t yours to open' : viaHost ? 'Open the Tracker from ' + host.name : 'Sign in to the Tracker';
  const says = failed
    ? `It may have expired or been used already: each link works once. ${viaHost ? `Open the Tracker again from ${host.name}.` : 'Sign in again below.'}${host.email ? ' Invited by email? Ask for a new link below.' : ''}`
    : signedIn
      ? `Your account can’t open this Tracker. Ask whoever runs ${host.name ?? 'it'} for access.`
      : viaHost
        ? `You sign in to ${host.name}, and it opens the Tracker for you. Your session here has ended, or you haven’t opened it from there yet.`
        : `${host.google ? 'Our team signs in with Google. ' : ''}${ways ? `Anyone an admin added signs in below, with ${ways}.` : ''}`;
  // Google brings the person back to where they were going; without a host that signs people in, it is the main way in.
  const back = path === '/sign-in-failed' ? '/' : `${path}${search.size ? `?${search}` : ''}`;
  const google = host.google && !signedIn;
  return (
    <Plain title={failed ? 'Sign-in failed · Tracker' : 'Tracker'}>
      <h1 className="lt-h" style={{ fontSize: 22, fontWeight: 700, color: GREY.text }}>{title}</h1>
      {says ? <p style={TEXT}>{says}</p> : null}
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', paddingTop: 4 }}>
        {viaHost ? (
          <a data-lt-host-link href={host.url ?? undefined} className="lt-press lt-primary" style={PRIMARY}>
            Open {host.name}
          </a>
        ) : null}
        {google ? (
          <a data-lt-google href={`/sign-in/google?next=${encodeURIComponent(back)}`} className={viaHost ? 'lt-press lt-out' : 'lt-press lt-primary'} style={viaHost ? OUTLINE : PRIMARY}>
            Sign in with Google
          </a>
        ) : null}
        {failed && signedIn ? (
          <a href="/" onClick={(e) => { e.preventDefault(); navigate('/'); }} className="lt-press lt-out" style={OUTLINE}>
            Go to the Tracker
          </a>
        ) : null}
      </div>
      {google ? <p style={{ ...TEXT, fontSize: 13 }}>Google is for the team that runs this project, with its work accounts.</p> : null}
      {host.password && !signedIn ? <PasswordSignIn primary={viaHost || !google} /> : null}
      {host.email && !signedIn ? <AskLink /> : null}
      {!viaHost && hostShown ? (
        <p style={{ ...TEXT, fontSize: 13, paddingTop: 10, borderTop: `1px solid ${GREY.line}` }}>
          <a data-lt-host-link href={host.url ?? undefined} style={{ color: GREY.text, fontWeight: 600 }}>Go to {host.name}</a>: the project’s own page. It doesn’t sign you in here.
        </p>
      ) : null}
      {help ? (
        <div style={{ paddingTop: 10, borderTop: `1px solid ${GREY.line}` }}>
          <HelpLink href={help} style={OUTLINE} />
        </div>
      ) : null}
    </Plain>
  );
}

const FIELD: CSSProperties = { height: 40, borderRadius: 8, border: `1px solid ${GREY.border}`, padding: '0 12px', fontSize: 15, color: GREY.text, background: '#fff', minWidth: 0 };

/**
 * An email and a password, for someone whoever runs the Tracker gave one: a
 * wrong one says only that the two don't match. Signed in, the Tracker opens
 * where the address says (a failed link's page goes to Overall). Its Sign in is
 * the page's main press unless Google is (`primary` false).
 */
function PasswordSignIn({ primary }: { primary: boolean }) {
  const signIn = usePasswordSignIn();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const emailId = useId();
  const passwordId = useId();
  const { path } = useLocation();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const valid = emailOf(email);
    if (!valid || !password) return setError('Give your email address and your password.');
    try {
      await signIn.mutateAsync({ email: valid, password });
      if (path === '/sign-in-failed') navigate('/', { replace: true });
    } catch (err) {
      setPassword('');
      setError(messageOf(err, 'That didn’t go. Check your connection and try again.'));
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} noValidate data-lt-password style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: `1px solid ${GREY.line}` }}>
      <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: GREY.text }}>Have a password here? Sign in with it</p>
      <label htmlFor={emailId} style={{ fontSize: 13, color: GREY.soft }}>Email</label>
      <input id={emailId} className="lt-input" type="email" name="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} style={FIELD} />
      <label htmlFor={passwordId} style={{ fontSize: 13, color: GREY.soft }}>Password</label>
      <input id={passwordId} className="lt-input" type="password" name="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} style={FIELD} />
      <div style={{ paddingTop: 4 }}>
        <Press type="submit" className={primary ? 'lt-press lt-primary' : 'lt-press lt-out'} disabled={signIn.isPending} aria-busy={signIn.isPending} style={primary ? PRIMARY : OUTLINE}>Sign in</Press>
      </div>
      <div aria-live="polite">{error ? <p role="alert" style={{ ...TEXT, fontSize: 14, color: GREY.danger }}>{error}</p> : null}</div>
    </form>
  );
}

/**
 * "Email me a sign-in link", for someone invited by email: the answer is the
 * same whether or not they are, so it says what happens if they are.
 */
function AskLink() {
  const ask = useAskLink();
  const [email, setEmail] = useState('');
  const [sent, setSent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const valid = emailOf(email);
    if (!valid) return setError('Give your email address, name@example.com.');
    try {
      await ask.mutateAsync(valid);
      setSent(valid);
    } catch (err) {
      setError(messageOf(err, 'That didn’t go. Check your connection and try again.'));
    }
  };
  return (
    <form onSubmit={(e) => void submit(e)} noValidate data-lt-ask-link style={{ display: 'flex', flexDirection: 'column', gap: 8, paddingTop: 10, borderTop: `1px solid ${GREY.line}` }}>
      <label htmlFor={id} style={{ fontSize: 14, fontWeight: 600, color: GREY.text }}>Invited by email? Get a new sign-in link</label>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <input id={id} className="lt-input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com"
          style={{ flex: '1 1 220px', minWidth: 0, height: 40, borderRadius: 8, border: `1px solid ${GREY.border}`, padding: '0 12px', fontSize: 15, color: GREY.text, background: '#fff' }} />
        <Press type="submit" className="lt-press lt-out" disabled={ask.isPending} aria-busy={ask.isPending} style={OUTLINE}>Email me a link</Press>
      </div>
      <div aria-live="polite">
        {sent ? <p data-lt-link-sent style={{ ...TEXT, fontSize: 14 }}>If {sent} was invited here, a sign-in link is on its way. It works once, for the next hour.</p> : null}
        {error ? <p role="alert" style={{ ...TEXT, fontSize: 14, color: GREY.danger }}>{error}</p> : null}
      </div>
    </form>
  );
}

/**
 * An emailed link's page: its Sign in press uses the link (once), so a mail
 * scanner that opens the link first uses nothing. A link that didn't work says
 * so, with the way to a new one; one that did goes to the Tracker, the token
 * gone from the address.
 */
function EmailLink({ host, token }: { host: Host; token: string }) {
  const open = useOpenLink();
  const [error, setError] = useState<string | null>(/^[0-9a-f]{64}$/.test(token) ? null : 'That link isn’t whole. Open it again from your email, or ask for a new one.');
  const go = async () => {
    setError(null);
    try {
      await open.mutateAsync(token);
      navigate('/', { replace: true });
    } catch (err) {
      setError(messageOf(err, 'That didn’t work. Check your connection and try again.'));
    }
  };
  return (
    <Plain title="Sign in · Tracker">
      <h1 className="lt-h" style={{ fontSize: 22, fontWeight: 700, color: GREY.text }}>{error ? 'That link didn’t work' : 'Sign in to the Tracker'}</h1>
      {error ? (
        <>
          <p role="alert" style={TEXT}>{error}</p>
          {host.email ? <AskLink /> : null}
        </>
      ) : (
        <>
          <p style={TEXT}>This link signs you in once. Press Sign in to open the Tracker.</p>
          <div style={{ display: 'flex', gap: 10, paddingTop: 4 }}>
            <Press className="lt-press lt-primary" data-lt-use-link disabled={open.isPending} aria-busy={open.isPending} onClick={() => void go()} style={PRIMARY}>Sign in</Press>
          </div>
        </>
      )}
    </Plain>
  );
}
