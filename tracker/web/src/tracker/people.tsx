import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';

import { useAddWithPassword, useGivePassword, useInvite, useNewLink, usePeople, usePersonChange } from '../api/people.ts';
import { useMe } from '../api/session.ts';
import type { LinkSent, ListedPerson, PasswordMade, Person } from '../api/types.ts';
import { messageOf } from '../lib/format.ts';
import { wordsOf, type Words } from '../lib/words.ts';
import { ROLE_SAYS, adminMayChange, adminMayChangeRole, inviteOf, passwordMessage, roleLabel, roleSource, roleWords, signedInWords, viaWords, type InviteDraft } from '../lib/people.ts';
import { keepTabInside } from '../ui/focus.ts';
import { ConfirmDialog, FONT, HouseNote, OverPage, Press, useDialogFrame } from '../ui/house.tsx';
import { SelectField } from '../ui/select-field.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { AgentsSection } from './agents.tsx';
import { INK, TT } from './theme.ts';
import { LINK_BTN, SMALL_BTN, useTrackerCtx } from './ui.tsx';

const INPUT: CSSProperties = { minHeight: 40, borderRadius: 8, border: `1px solid ${TT.line}`, padding: '0 12px', fontFamily: FONT.sans, fontSize: 14, color: TT.ink, background: TT.surface, width: '100%', boxSizing: 'border-box' };
const HINT: CSSProperties = { fontSize: 12, color: TT.muted };
const ROLES: readonly Person['role'][] = ['client', 'team', 'admin'];
/** The roles to pick from, each named in the project's words, long (with what it may do) or short. */
const roleOptions = (words: Words) => ROLES.map((r) => ({ value: r, label: `${roleLabel(r, words)}: ${ROLE_SAYS[r].toLowerCase()}` }));
const roleShort = (words: Words) => ROLES.map((r) => ({ value: r, label: roleLabel(r, words) }));

/** A link the admin was handed to send, with Copy; or that it was emailed. */
function SentNote({ who, email, sent }: { who: string; email: string | null; sent: LinkSent }) {
  const { toast } = useTrackerCtx();
  if (sent.emailed) return <HouseNote tone="accent" role="status">A sign-in link is on its way to {who}{email ? ` at ${email}` : ''}. It works once, for 7 days.</HouseNote>;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sent.link ?? '');
      toast('Copied');
    } catch {
      toast('Select the link and copy it.');
    }
  };
  return (
    <HouseNote tone="warning" role="status">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span>{sent.mailError ?? 'This Tracker doesn’t send mail,'} {sent.mailError ? '' : `so send ${who} this link yourself.`} It works once, for 7 days.</span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input readOnly aria-label={`${who}’s sign-in link`} data-lt-invite-link value={sent.link ?? ''} onFocus={(e) => e.currentTarget.select()} style={{ ...INPUT, minHeight: 34, fontSize: 12, flex: '1 1 220px', width: 'auto', minWidth: 0 }} />
          <Press className="lt-press lt-out" onClick={() => void copy()} style={SMALL_BTN}>Copy</Press>
        </div>
      </div>
    </HouseNote>
  );
}

/** A password the Tracker made for someone, shown this once, with Copy for the words to send them. */
function PasswordNote({ made }: { made: PasswordMade }) {
  const { toast } = useTrackerCtx();
  const { name, email } = made.person;
  const message = passwordMessage(window.location.origin, email ?? '', made.password);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      toast('Copied');
    } catch {
      toast('Select the password and copy it.');
    }
  };
  return (
    <HouseNote tone="accent" role="status">
      <div data-lt-password-made style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        <span>Give {name} this password: it won’t be shown again. They sign in here with {email} and it, and change it under Password.</span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input readOnly aria-label={`${name}’s password`} data-lt-made-password value={made.password} onFocus={(e) => e.currentTarget.select()} style={{ ...INPUT, minHeight: 34, fontFamily: FONT.clock, fontSize: 14, flex: '1 1 220px', width: 'auto', minWidth: 0 }} />
          <Press className="lt-press lt-out" onClick={() => void copy()} style={SMALL_BTN}>Copy with sign-in words</Press>
        </div>
      </div>
    </HouseNote>
  );
}

/**
 * The Tracker's people (`people.invite`, an admin's): everyone who can open it,
 * how each comes in and when they last did; someone added with a password
 * the Tracker makes (shown once, to give them), or invited by email; for an
 * invited person or one who comes in by Google, their role; and, for an invited
 * person, a fresh link or password, and taking their access away. A host app's
 * people have their role from there, each time they sign in. Under them, for an
 * admin who may (`agents.manage`: never on the company's Tracker), the agents.
 */
export function PeopleDialog({ onClose }: { onClose: () => void }) {
  const { me, may, toast, project } = useTrackerCtx();
  const words = wordsOf(project);
  const people = usePeople();
  // Agents are listed under Agents, not here (they never sign in, and People's presses aren't theirs).
  const listed = people.data?.filter((p) => p.role !== 'agent');
  const host = useMe().data?.host;
  const invite = useInvite();
  const newLink = useNewLink();
  const addWithPassword = useAddWithPassword();
  const givePassword = useGivePassword();
  const change = usePersonChange();
  const [draft, setDraftNow] = useState<InviteDraft>({ name: '', email: '', role: 'client' });
  const [error, setError] = useState<string | null>(null);
  // An error is said after Add or Invite is pressed, and goes once the form is changed.
  const setDraft = (next: InviteDraft) => { setDraftNow(next); setError(null); };
  const phone = usePhone();
  const countId = useId();
  const [sent, setSentNote] = useState<{ who: string; email: string | null; sent: LinkSent } | null>(null);
  const [given, setGivenNote] = useState<PasswordMade | null>(null);
  // One note at a time: the last link sent or password made.
  const setSent = (note: typeof sent) => { setGivenNote(null); setSentNote(note); };
  const setGiven = (note: PasswordMade) => { setSentNote(null); setGivenNote(note); };
  const [removing, setRemoving] = useState<ListedPerson | null>(null);
  const titleId = useId();
  const nameId = useId();
  const emailId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const removeFrom = useRef<HTMLElement | null>(null);
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('input, button')?.focus();
    const back = returnTo.current;
    return () => { if (back?.isConnected) back.focus(); };
  }, []);
  const hostName = host?.name ?? 'the host app';

  const submit = async (how: 'password' | 'email') => {
    setError(null);
    const made = inviteOf(draft);
    if ('error' in made) return setError(made.error);
    try {
      if (how === 'password') setGiven(await addWithPassword.mutateAsync(made.fields));
      else {
        const { person, ...result } = await invite.mutateAsync(made.fields);
        setSent({ who: person.name, email: person.email, sent: result });
      }
      setDraft({ name: '', email: '', role: draft.role });
    } catch (err) {
      setError(messageOf(err, how === 'password' ? 'They weren’t added. Check your connection and try again.' : 'That invite didn’t go. Check your connection and try again.'));
    }
  };
  const newPassword = async (p: ListedPerson) => {
    try {
      setGiven(await givePassword.mutateAsync(p.id));
    } catch (err) {
      toast(messageOf(err, 'No new password was made. Try again.'));
    }
  };
  const adding = addWithPassword.isPending || invite.isPending;
  const resend = async (p: ListedPerson) => {
    try {
      setSent({ who: p.name, email: p.email, sent: await newLink.mutateAsync(p.id) });
    } catch (err) {
      toast(messageOf(err, 'That link didn’t go. Try again.'));
    }
  };
  const setRole = async (p: ListedPerson, role: Person['role']) => {
    try {
      await change.mutateAsync({ id: p.id, role });
      toast(`${p.name} is ${roleLabel(role, words).toLowerCase()} now`);
    } catch (err) {
      toast(messageOf(err, 'That didn’t save. Try again.'));
    }
  };
  const remove = async (p: ListedPerson) => {
    setRemoving(null);
    try {
      await change.mutateAsync({ remove: p.id });
      toast(`${p.name} can’t open the Tracker now`);
    } catch (err) {
      toast(messageOf(err, 'That didn’t save. Try again.'));
    }
  };

  /** A person's role: a choice for one whose role is the admin's to give, else in words with where it comes from. */
  const roleCell = (p: ListedPerson) => {
    const source = roleSource(p, hostName);
    return adminMayChangeRole(p, me ?? '') && p.role !== 'collector' ? (
      <SelectField<Person['role']> name={`${p.name}’s role`} value={p.role} options={roleShort(words)} onChange={(role) => void setRole(p, role)} />
    ) : (
      <span>{roleWords(p.role, words)}{source ? <span style={{ color: TT.muted }}> · {source}</span> : null}</span>
    );
  };
  /** What an admin may do to a person whose role is theirs to give: links in the table, buttons on a phone. */
  const actions = (p: ListedPerson) => {
    if (!adminMayChange(p, me ?? '')) return null;
    const look = (danger = false) => (phone ? { ...SMALL_BTN, ...(danger ? { color: TT.bad } : {}) } : { ...LINK_BTN, ...(danger ? { color: TT.bad } : {}) });
    const cls = phone ? 'lt-press lt-out' : 'lt-press lt-bare';
    return (
      <span style={{ display: 'inline-flex', gap: phone ? 8 : 12, flexWrap: phone ? 'wrap' : undefined }}>
        <Press className={cls} aria-label={`New password for ${p.name}`} disabled={givePassword.isPending} onClick={() => void newPassword(p)} style={look()}>New password</Press>
        {p.via.includes('email') ? (
          <Press className={cls} aria-label={`New link for ${p.name}`} onClick={() => void resend(p)} style={look()}>New link</Press>
        ) : null}
        <Press className={cls} aria-label={`Remove access for ${p.name}`} onClick={(e) => { removeFrom.current = e.currentTarget; setRemoving(p); }} style={look(true)}>Remove access</Press>
      </span>
    );
  };

  const frame = useDialogFrame(820);
  return (
    <OverPage>
      <div data-lt-backdrop onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} style={frame.shade}>
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-lt-people
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); else keepTabInside(e, e.currentTarget); }}
          style={{ ...frame.box, background: TT.surface, gap: 14 }}>
          <h2 id={titleId} className="lt-h" style={{ fontSize: 18, fontWeight: 700, color: TT.ink, margin: 0 }}>People</h2>
          <span style={HINT}>Who can open this Tracker. Add someone with a password (you’re shown it once, to give them), or invite them by email{host?.email ? '' : ' (you’re given a link to send)'}. People can also come in through {hostName}{host?.google ? ', and our team with Google' : ''}.</span>

          <form
            onSubmit={(e) => { e.preventDefault(); void submit('password'); }}
            noValidate
            data-lt-invite
            style={{ ...(phone ? { display: 'flex', flexDirection: 'column', gap: 12 } : { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.3fr) minmax(0,1.4fr) auto', gap: 10, alignItems: 'end' }), border: `1px solid ${TT.hair}`, borderRadius: 8, padding: '10px 12px' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
              <label htmlFor={nameId} style={{ fontSize: 13, fontWeight: 600, color: TT.ink }}>Name</label>
              <input id={nameId} className="lt-input" value={draft.name} maxLength={200} onChange={(e) => setDraft({ ...draft, name: e.target.value })} style={INPUT} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
              <label htmlFor={emailId} style={{ fontSize: 13, fontWeight: 600, color: TT.ink }}>Email</label>
              <input id={emailId} className="lt-input" type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} style={INPUT} />
            </div>
            <SelectField<Person['role']> house name="Role" label="Role" value={draft.role} options={roleOptions(words)} onChange={(role) => setDraft({ ...draft, role })} />
            <span style={{ display: 'flex', gap: 8, ...(phone ? { flexWrap: 'wrap' } : {}) }}>
              <Press type="submit" className="lt-press lt-primary" disabled={adding} aria-busy={addWithPassword.isPending} style={{ ...SMALL_BTN, height: 40, background: INK, borderColor: INK, color: '#fff', ...(phone ? { flex: '1 1 auto' } : {}) }}>Add with password</Press>
              <Press type="button" className="lt-press lt-out" disabled={adding} aria-busy={invite.isPending} onClick={() => void submit('email')} style={{ ...SMALL_BTN, height: 40, ...(phone ? { flex: '1 1 auto' } : {}) }}>Invite by email</Press>
            </span>
          </form>
          {error ? <HouseNote tone="danger" role="alert">{error}</HouseNote> : null}
          {sent ? <SentNote {...sent} /> : null}
          {given ? <PasswordNote made={given} /> : null}

          {people.isPending ? <span style={HINT}>Loading the people…</span> : null}
          {people.isError ? <HouseNote tone="danger" role="alert">The people couldn’t be read. Close this and try again.</HouseNote> : null}
          {listed && phone ? (
            <section aria-labelledby={countId} data-lt-people-cards style={{ display: 'flex', flexDirection: 'column' }}>
              <h3 id={countId} className="lt-h" style={{ fontSize: 13, fontWeight: 700, color: TT.ink, padding: '4px 0 8px' }}>{listed.length === 1 ? '1 person' : `${listed.length} people`}</h3>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {listed.map((p) => (
                  <li key={p.id} data-lt-person={p.id} style={{ borderTop: `1px solid ${TT.hair}`, padding: '12px 0', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, color: TT.ink }}>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{p.name}{p.id === me ? <span style={{ color: TT.muted, fontWeight: 400 }}> (you)</span> : null}</div>
                      {p.email ? <div style={{ color: TT.muted, overflowWrap: 'anywhere' }}>{p.email}</div> : null}
                    </div>
                    <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '6px 12px', alignItems: 'center' }}>
                      <dt style={{ color: TT.muted }}>Role</dt>
                      <dd style={{ margin: 0, minWidth: 0 }}>{roleCell(p)}</dd>
                      <dt style={{ color: TT.muted }}>Comes in by</dt>
                      <dd style={{ margin: 0 }}>{viaWords(p.via, hostName, p.role)}</dd>
                      <dt style={{ color: TT.muted }}>Last signed in</dt>
                      <dd style={{ margin: 0 }}>{signedInWords(p.signedInAt, new Date(), p.role)}</dd>
                    </dl>
                    {actions(p)}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {listed && !phone ? (
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: TT.ink }}>
              <caption style={{ textAlign: 'left', fontSize: 13, fontWeight: 700, padding: '4px 0 8px' }}>{listed.length === 1 ? '1 person' : `${listed.length} people`}</caption>
              <thead>
                <tr style={{ textAlign: 'left', color: TT.muted }}>
                  {['Name', 'Role', 'Comes in by', 'Last signed in', ''].map((h, i) => <th key={i} scope="col" style={{ fontWeight: 600, padding: '6px 8px', borderBottom: `1px solid ${TT.line}` }}>{h || <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>Actions</span>}</th>)}
                </tr>
              </thead>
              <tbody>
                {listed.map((p) => {
                  return (
                    <tr key={p.id} data-lt-person={p.id} style={{ borderBottom: `1px solid ${TT.hair}`, verticalAlign: 'middle' }}>
                      <td style={{ padding: '8px' }}>
                        <div style={{ fontWeight: 600 }}>{p.name}{p.id === me ? <span style={{ color: TT.muted, fontWeight: 400 }}> (you)</span> : null}</div>
                        {p.email ? <div style={{ color: TT.muted, overflowWrap: 'anywhere' }}>{p.email}</div> : null}
                      </td>
                      <td style={{ padding: '8px', minWidth: 120 }}>{roleCell(p)}</td>
                      <td style={{ padding: '8px' }}>{viaWords(p.via, hostName, p.role)}</td>
                      <td style={{ padding: '8px', whiteSpace: 'nowrap' }}>{signedInWords(p.signedInAt, new Date(), p.role)}</td>
                      <td style={{ padding: '8px', whiteSpace: 'nowrap', textAlign: 'right' }}>{actions(p)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          ) : null}
          {may('agents.manage') ? <AgentsSection phone={phone} /> : null}
          <div style={{ display: 'flex', gap: 8 }}>
            <Press className="lt-press lt-out" onClick={onClose} style={{ ...SMALL_BTN, height: 36 }}>Done</Press>
          </div>
        </div>
      </div>
      {removing ? (
        <ConfirmDialog
          title={`Take ${removing.name}’s access away?`}
          says={`${removing.name} is signed out now, and their links and password stop working. Their tasks and comments stay. Add or invite them again to give it back.`}
          confirm="Remove access"
          destructive
          onConfirm={() => void remove(removing)}
          onCancel={() => setRemoving(null)}
          returnTo={removeFrom.current}
        />
      ) : null}
    </OverPage>
  );
}
