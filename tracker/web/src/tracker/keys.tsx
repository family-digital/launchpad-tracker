import { useEffect, useId, useRef, useState, type CSSProperties } from 'react';

import { useMakeKey, usePersonalKeys, useRevokeKey, type PersonalKey } from '../api/keys.ts';
import { keyWords, mcpCommand, mcpName, mcpRemoveCommand, usedWords } from '../lib/keys.ts';
import { messageOf } from '../lib/format.ts';
import { keepTabInside } from '../ui/focus.ts';
import { ConfirmDialog, FONT, HouseNote, OverPage, Press, useDialogFrame } from '../ui/house.tsx';
import { INK, TT } from './theme.ts';
import { LINK_BTN, SMALL_BTN, useTrackerCtx } from './ui.tsx';

const INPUT: CSSProperties = { minHeight: 40, borderRadius: 8, border: `1px solid ${TT.line}`, padding: '0 12px', fontFamily: FONT.sans, fontSize: 14, color: TT.ink, background: TT.surface, width: '100%', boxSizing: 'border-box' };
const HINT: CSSProperties = { fontSize: 12, color: TT.muted };
const CODE: CSSProperties = { display: 'block', fontFamily: FONT.clock, fontSize: 12, padding: '8px 10px', borderRadius: 6, background: TT.head, color: TT.ink, overflowWrap: 'anywhere', userSelect: 'all' };

/**
 * The Tracker in your own Claude Code: a key you make here (shown once, with
 * the command that adds the Tracker's MCP server under this Tracker's own name,
 * for every folder), acting as you with your role; your live keys, when each
 * was last used, and Revoke. Keys are made and revoked here alone. It says the
 * key asks the agent only where the agent is set up (`ask`).
 */
export function KeysDialog({ onClose, also = [] }: { onClose: () => void; also?: readonly string[] }) {
  const { toast } = useTrackerCtx();
  const keys = usePersonalKeys();
  const make = useMakeKey();
  const revoke = useRevokeKey();
  const [label, setLabel] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<(PersonalKey & { key: string }) | null>(null);
  const [revoking, setRevoking] = useState<PersonalKey | null>(null);
  const titleId = useId();
  const labelId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  const revokeFrom = useRef<HTMLElement | null>(null);
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('input, button')?.focus();
    const back = returnTo.current;
    return () => { if (back?.isConnected) back.focus(); };
  }, []);
  const command = made ? mcpCommand(window.location.origin, made.key) : '';
  const name = mcpName(window.location.origin);

  const submit = async () => {
    setError(null);
    try {
      setMade(await make.mutateAsync(label.trim()));
      setLabel('');
    } catch (err) {
      setError(messageOf(err, 'That key wasn’t made. Try again.'));
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      toast('Copied');
    } catch {
      toast('Select the command and copy it.');
    }
  };
  const doRevoke = async (k: PersonalKey) => {
    setRevoking(null);
    try {
      await revoke.mutateAsync(k.id);
      if (made?.id === k.id) setMade(null);
      toast(`${k.label}’s key stopped working`);
    } catch (err) {
      toast(messageOf(err, 'That didn’t revoke it. Try again.'));
    }
  };

  const frame = useDialogFrame(720);
  return (
    <OverPage>
      <div data-lt-backdrop onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} style={frame.shade}>
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-lt-keys
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); else keepTabInside(e, e.currentTarget); }}
          style={{ ...frame.box, background: TT.surface, gap: 14 }}>
          <h2 id={titleId} className="lt-h" style={{ fontSize: 18, fontWeight: 700, color: TT.ink, margin: 0 }}>Use the Tracker from Claude Code</h2>
          <span style={HINT} data-lt-keys-says>{keyWords(also)}</span>

          <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, flex: '1 1 240px', minWidth: 0 }}>
              <label htmlFor={labelId} style={{ fontSize: 13, fontWeight: 600, color: TT.ink }}>Which machine it’s for</label>
              <input id={labelId} className="lt-input" value={label} maxLength={60} placeholder="Laptop" onChange={(e) => setLabel(e.target.value)} style={INPUT} />
            </div>
            <Press type="submit" className="lt-press lt-primary" disabled={make.isPending} aria-busy={make.isPending} style={{ ...SMALL_BTN, height: 40, background: INK, borderColor: INK, color: '#fff' }}>Make a key</Press>
          </form>
          {error ? <HouseNote tone="danger" role="alert">{error}</HouseNote> : null}
          {made ? (
            <HouseNote tone="accent" role="status">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
                <span>Copy it now: it won’t be shown again. In a terminal, this adds the Tracker to your Claude Code as <b>{name}</b>, in every folder:</span>
                <code data-lt-mcp-command style={CODE}>{command}</code>
                <span style={{ fontSize: 12 }}>Added it on this machine before, with an older key? Take that out first: <code data-lt-mcp-remove style={{ ...CODE, display: 'inline', padding: '1px 4px' }}>{mcpRemoveCommand(window.location.origin)}</code></span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Press className="lt-press lt-out" onClick={() => void copy()} style={SMALL_BTN}>Copy</Press>
                  <Press className="lt-press lt-out" onClick={() => setMade(null)} style={SMALL_BTN}>Done</Press>
                </div>
              </div>
            </HouseNote>
          ) : null}

          {keys.isPending ? <span style={HINT}>Loading your keys…</span> : null}
          {keys.isError ? <HouseNote tone="danger" role="alert">Your keys couldn’t be read. Close this and try again.</HouseNote> : null}
          {keys.data ? (
            keys.data.length ? (
              <ul style={{ margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {keys.data.map((k) => (
                  <li key={k.id} data-lt-key={k.id} style={{ listStyle: 'none', display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center', borderBottom: `1px solid ${TT.hair}`, padding: '6px 0', fontSize: 13, color: TT.ink }}>
                    <span style={{ fontWeight: 600 }}>{k.label}</span>
                    <span style={{ fontFamily: FONT.clock, color: TT.muted }}>…{k.last4}</span>
                    <span style={{ color: TT.muted }}>{usedWords(k.lastUsedAt, new Date())}</span>
                    <span style={{ flex: 1 }} />
                    <Press className="lt-press lt-bare" aria-label={`Revoke ${k.label}’s key`} onClick={(e) => { revokeFrom.current = e.currentTarget; setRevoking(k); }} style={{ ...LINK_BTN, color: TT.bad }}>Revoke</Press>
                  </li>
                ))}
              </ul>
            ) : (
              <span style={{ fontSize: 13, color: TT.muted }}>No keys yet.</span>
            )
          ) : null}
          <div><Press className="lt-press lt-out" onClick={onClose} style={{ ...SMALL_BTN, height: 36 }}>Close</Press></div>
        </div>
      </div>
      {revoking ? (
        <ConfirmDialog
          title={`Revoke ${revoking.label}’s key?`}
          says="Claude Code on that machine stops reaching the Tracker at once. Make a new key to use it again."
          confirm="Revoke"
          destructive
          onConfirm={() => void doRevoke(revoking)}
          onCancel={() => setRevoking(null)}
          returnTo={revokeFrom.current}
        />
      ) : null}
    </OverPage>
  );
}
