import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';

import { useChangePassword } from '../api/session.ts';
import { messageOf } from '../lib/format.ts';
import { PASSWORD_MIN, passwordChangeOf, type PasswordDraft } from '../lib/people.ts';
import { keepTabInside } from '../ui/focus.ts';
import { FONT, HouseNote, OverPage, Press, useDialogFrame } from '../ui/house.tsx';
import { INK, TT } from './theme.ts';
import { SMALL_BTN, useTrackerCtx } from './ui.tsx';

const INPUT: CSSProperties = { minHeight: 40, borderRadius: 8, border: `1px solid ${TT.line}`, padding: '0 12px', fontFamily: FONT.sans, fontSize: 14, color: TT.ink, background: TT.surface, width: '100%', boxSizing: 'border-box' };
const LABEL: CSSProperties = { fontSize: 13, fontWeight: 600, color: TT.ink };

/**
 * One's own password changed, for someone who signs in with one: the current
 * one, and the new one twice. Changed, one's other sessions end; this one stays.
 */
export function PasswordDialog({ onClose }: { onClose: () => void }) {
  const { toast } = useTrackerCtx();
  const change = useChangePassword();
  const [draft, setDraft] = useState<PasswordDraft>({ current: '', password: '', again: '' });
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const currentId = useId();
  const newId = useId();
  const againId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('input')?.focus();
    const back = returnTo.current;
    return () => { if (back?.isConnected) back.focus(); };
  }, []);

  const submit = async () => {
    setError(null);
    const made = passwordChangeOf(draft);
    if ('error' in made) return setError(made.error);
    try {
      await change.mutateAsync(made.fields);
      toast('Your password is changed');
      onClose();
    } catch (err) {
      setError(messageOf(err, 'Your password wasn’t changed. Check your connection and try again.'));
    }
  };
  const field = (id: string, label: string, key: keyof PasswordDraft, autoComplete: string) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <label htmlFor={id} style={LABEL}>{label}</label>
      <input id={id} className="lt-input" type="password" autoComplete={autoComplete} value={draft[key]} onChange={(e) => setDraft({ ...draft, [key]: e.target.value })} style={INPUT} />
    </div>
  );

  const frame = useDialogFrame(440);
  return (
    <OverPage>
      <div data-lt-backdrop onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} style={frame.shade}>
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-lt-password-dialog
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); else keepTabInside(e, e.currentTarget); }}
          style={{ ...frame.box, background: TT.surface, gap: 14 }}>
          <h2 id={titleId} className="lt-h" style={{ fontSize: 18, fontWeight: 700, color: TT.ink, margin: 0 }}>Change your password</h2>
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {field(currentId, 'Current password', 'current', 'current-password')}
            {field(newId, `New password (${PASSWORD_MIN} characters at least)`, 'password', 'new-password')}
            {field(againId, 'New password again', 'again', 'new-password')}
            {error ? <HouseNote tone="danger" role="alert">{error}</HouseNote> : null}
            <span style={{ fontSize: 12, color: TT.muted }}>You stay signed in here; anywhere else you’re signed in, you’re signed out.</span>
            <div style={{ display: 'flex', gap: 8 }}>
              <Press type="submit" className="lt-press lt-primary" disabled={change.isPending} aria-busy={change.isPending} style={{ ...SMALL_BTN, height: 36, background: INK, borderColor: INK, color: '#fff' }}>Change password</Press>
              <Press type="button" className="lt-press lt-out" onClick={onClose} style={{ ...SMALL_BTN, height: 36 }}>Cancel</Press>
            </div>
          </form>
        </div>
      </div>
    </OverPage>
  );
}
