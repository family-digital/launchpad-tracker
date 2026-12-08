import { useId, useRef, useState, type CSSProperties } from 'react';

import { useAgentChange, useAgents } from '../api/agents.ts';
import { useMe } from '../api/session.ts';
import type { Agent, AgentMade, AgentScope } from '../api/types.ts';
import { AGENTS_MAX, AGENT_NAME_MAX, addedWords, agentDraftOf, cantWords, connectionOf, connectsWords, scopeWordsOf, type AgentDraft } from '../lib/agents.ts';
import { usedWords } from '../lib/keys.ts';
import { messageOf } from '../lib/format.ts';
import { ConfirmDialog, FONT, HouseNote, Press } from '../ui/house.tsx';
import { SelectField } from '../ui/select-field.tsx';
import { INK, TT } from './theme.ts';
import { MODULES } from './modules.ts';
import { LINK_BTN, SMALL_BTN, useTrackerCtx } from './ui.tsx';

const INPUT: CSSProperties = { minHeight: 40, borderRadius: 8, border: `1px solid ${TT.line}`, padding: '0 12px', fontFamily: FONT.sans, fontSize: 14, color: TT.ink, background: TT.surface, width: '100%', boxSizing: 'border-box' };
const HINT: CSSProperties = { fontSize: 12, color: TT.muted };
const CODE: CSSProperties = { display: 'block', fontFamily: FONT.clock, fontSize: 12, padding: '8px 10px', borderRadius: 6, background: TT.head, color: TT.ink, overflowWrap: 'anywhere', userSelect: 'all', minWidth: 0, flex: '1 1 240px' };
/** The scopes in words, with the modules' (`agentScope`, `workAlso`). */
const { scopes: AGENT_SCOPES, label: SCOPE_LABEL, says: SCOPE_SAYS } = scopeWordsOf(
  MODULES.flatMap((m) => (m.agentScope ? [m.agentScope] : [])),
  MODULES.flatMap((m) => (m.workAlso ? [m.workAlso] : [])),
);
const SCOPE_OPTIONS = AGENT_SCOPES.map((s) => ({ value: s, label: SCOPE_LABEL[s] }));

/** A key just made, shown this once: the key, the MCP endpoint, the header and a curl to try, each with Copy. */
function KeyNote({ made, onDone }: { made: AgentMade; onDone: () => void }) {
  const { toast } = useTrackerCtx();
  // Whether this machine alone reaches the Tracker (LOCAL_ONLY), so the program connects over plain HTTP, from here.
  const localOnly = useMe().data?.localOnly === true;
  const c = connectionOf(window.location.origin, made.key);
  const rows: [string, string][] = [['Its key', made.key], ['MCP endpoint', c.url], ['Header', c.header], ['Try it', c.curl]];
  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast(`Copied ${what.toLowerCase()}`);
    } catch {
      toast('Select it and copy it.');
    }
  };
  return (
    <HouseNote tone="accent" role="status">
      <div data-lt-agent-key style={{ display: 'flex', flexDirection: 'column', gap: 10, minWidth: 0 }}>
        <span>
          Copy {made.agent.name}’s key now: it won’t be shown again. {connectsWords(localOnly)} It may {SCOPE_LABEL[made.agent.scope].toLowerCase()}.
        </span>
        {rows.map(([label, text]) => (
          <div key={label} style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: TT.ink }}>{label}</span>
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', flexWrap: 'wrap', minWidth: 0 }}>
              <code data-lt-agent-copy={label} style={CODE}>{text}</code>
              <Press className="lt-press lt-out" aria-label={`Copy ${label.toLowerCase()}`} onClick={() => void copy(label, text)} style={SMALL_BTN}>Copy</Press>
            </div>
          </div>
        ))}
        <div><Press className="lt-press lt-out" onClick={onDone} style={SMALL_BTN}>Done</Press></div>
      </div>
    </HouseNote>
  );
}

/**
 * The Tracker's agents, in People (`agents.manage`, an admin's): programs of the team's own that
 * work with the Tracker on a key of their own, never signing in. Add one with a name and what it
 * may do (its key shown once, with how to connect), change what it may do, give it a new key (the
 * old one stops), or remove it. Each scope is said in plain words. Stacked cards on a phone.
 */
export function AgentsSection({ phone }: { phone: boolean }) {
  const { toast } = useTrackerCtx();
  const agents = useAgents();
  const change = useAgentChange();
  const [draft, setDraftNow] = useState<AgentDraft>({ name: '', scope: 'read' });
  const [error, setError] = useState<string | null>(null);
  const setDraft = (next: AgentDraft) => { setDraftNow(next); setError(null); };
  const [made, setMade] = useState<AgentMade | null>(null);
  const [confirming, setConfirming] = useState<{ agent: Agent; what: 'key' | 'remove' } | null>(null);
  const confirmFrom = useRef<HTMLElement | null>(null);
  const headingId = useId();
  const nameId = useId();
  const hintId = useId();
  const list = agents.data?.agents ?? [];
  const max = agents.data?.max ?? AGENTS_MAX;
  const full = list.length >= max;

  const add = async () => {
    setError(null);
    const asked = agentDraftOf(draft);
    if ('error' in asked) return setError(asked.error);
    try {
      setMade((await change.mutateAsync({ add: asked.fields })) as AgentMade);
      setDraftNow({ name: '', scope: draft.scope });
    } catch (err) {
      setError(messageOf(err, 'The agent wasn’t added. Check your connection and try again.'));
    }
  };
  const setScope = async (a: Agent, scope: AgentScope) => {
    try {
      await change.mutateAsync({ id: a.id, scope });
      toast(`${a.name} may ${SCOPE_LABEL[scope].toLowerCase()} now`);
    } catch (err) {
      toast(messageOf(err, 'That didn’t save. Try again.'));
    }
  };
  const confirmed = async ({ agent, what }: { agent: Agent; what: 'key' | 'remove' }) => {
    setConfirming(null);
    try {
      if (what === 'key') {
        setMade((await change.mutateAsync({ newKey: agent.id })) as AgentMade);
        toast(`${agent.name}’s old key stopped working`);
      } else {
        await change.mutateAsync({ remove: agent.id });
        if (made?.agent.id === agent.id) setMade(null);
        toast(`${agent.name} was removed`);
      }
    } catch (err) {
      toast(messageOf(err, 'That didn’t save. Try again.'));
    }
  };
  const ask = (agent: Agent, what: 'key' | 'remove') => (e: { currentTarget: HTMLElement }) => {
    confirmFrom.current = e.currentTarget;
    setConfirming({ agent, what });
  };

  const scopeCell = (a: Agent) => (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}>
      <SelectField<AgentScope> name={`What ${a.name} may do`} value={a.scope} options={SCOPE_OPTIONS} onChange={(scope) => void setScope(a, scope)} />
      <span style={HINT}>{SCOPE_SAYS[a.scope]}</span>
    </div>
  );
  const keyWords = (a: Agent) => (a.key ? `…${a.key.last4}, ${usedWords(a.key.lastUsedAt, new Date()).toLowerCase()}` : 'No key');
  const actions = (a: Agent) => {
    const look = (danger = false) => (phone ? { ...SMALL_BTN, ...(danger ? { color: TT.bad } : {}) } : { ...LINK_BTN, ...(danger ? { color: TT.bad } : {}) });
    const cls = phone ? 'lt-press lt-out' : 'lt-press lt-bare';
    return (
      <span style={{ display: 'inline-flex', gap: phone ? 8 : 12, flexWrap: phone ? 'wrap' : undefined }}>
        <Press className={cls} aria-label={`New key for ${a.name}`} disabled={change.isPending} onClick={ask(a, 'key')} style={look()}>New key</Press>
        <Press className={cls} aria-label={`Remove ${a.name}`} disabled={change.isPending} onClick={ask(a, 'remove')} style={look(true)}>Remove</Press>
      </span>
    );
  };
  const count = `${list.length} of ${max} agents`;
  // What the chosen scope allows, in words: under the choice on a phone, a row of its own on the desktop.
  const scopeSays = (
    <span id={hintId} data-lt-scope-says style={{ ...HINT, gridColumn: '1 / -1' }}>
      {SCOPE_LABEL[draft.scope]}: {SCOPE_SAYS[draft.scope].charAt(0).toLowerCase()}{SCOPE_SAYS[draft.scope].slice(1)}
    </span>
  );

  return (
    <section aria-labelledby={headingId} data-lt-agents style={{ display: 'flex', flexDirection: 'column', gap: 12, borderTop: `1px solid ${TT.line}`, paddingTop: 14 }}>
      <h3 id={headingId} className="lt-h" style={{ fontSize: 16, fontWeight: 700, color: TT.ink, margin: 0 }}>Agents</h3>
      <span style={HINT}>Programs of your own that work with this Tracker, each on a key of its own. They never sign in, and can’t {cantWords(MODULES.flatMap((m) => m.agentsCant ?? []))}. Each one’s changes and comments carry its name.</span>

      <form
        onSubmit={(e) => { e.preventDefault(); void add(); }}
        noValidate
        data-lt-agent-add
        style={{ ...(phone ? { display: 'flex', flexDirection: 'column', gap: 12 } : { display: 'grid', gridTemplateColumns: 'minmax(0,1.2fr) minmax(0,1fr) auto', gap: 10, alignItems: 'end' }), border: `1px solid ${TT.hair}`, borderRadius: 8, padding: '10px 12px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}>
          <label htmlFor={nameId} style={{ fontSize: 13, fontWeight: 600, color: TT.ink }}>Agent’s name</label>
          <input id={nameId} className="lt-input" value={draft.name} maxLength={AGENT_NAME_MAX} placeholder="Release bot" aria-describedby={hintId} onChange={(e) => setDraft({ ...draft, name: e.target.value })} style={INPUT} />
        </div>
        <SelectField<AgentScope> house name="What it may do" label="What it may do" value={draft.scope} options={SCOPE_OPTIONS} onChange={(scope) => setDraft({ ...draft, scope })} />
        {phone ? scopeSays : null}
        <Press type="submit" className="lt-press lt-primary" disabled={change.isPending || full} aria-busy={change.isPending} style={{ ...SMALL_BTN, height: 40, background: INK, borderColor: INK, color: '#fff', ...(phone ? { width: '100%' } : {}) }}>Add an agent</Press>
        {phone ? null : scopeSays}
      </form>
      {full ? <HouseNote tone="warning">This Tracker has {max} agents, the most it holds: remove one to add another.</HouseNote> : null}
      {error ? <HouseNote tone="danger" role="alert">{error}</HouseNote> : null}
      {made ? <KeyNote made={made} onDone={() => setMade(null)} /> : null}

      {agents.isPending ? <span style={HINT}>Loading the agents…</span> : null}
      {agents.isError ? <HouseNote tone="danger" role="alert">The agents couldn’t be read. Close this and try again.</HouseNote> : null}
      {agents.data && !list.length ? <span style={{ fontSize: 13, color: TT.muted }}>No agents yet.</span> : null}
      {agents.data && list.length > 0 && phone ? (
        <div data-lt-agent-cards style={{ display: 'flex', flexDirection: 'column' }}>
          <span style={{ fontSize: 13, fontWeight: 700, color: TT.ink, padding: '4px 0 8px' }}>{count}</span>
          <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {list.map((a) => (
              <li key={a.id} data-lt-agent={a.id} style={{ borderTop: `1px solid ${TT.hair}`, padding: '12px 0', display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, color: TT.ink }}>
                <div style={{ fontWeight: 600, fontSize: 14, overflowWrap: 'anywhere' }}>{a.name}</div>
                <dl style={{ margin: 0, display: 'grid', gridTemplateColumns: 'max-content minmax(0, 1fr)', gap: '6px 12px', alignItems: 'start' }}>
                  <dt style={{ color: TT.muted, paddingTop: 8 }}>May do</dt>
                  <dd style={{ margin: 0, minWidth: 0 }}>{scopeCell(a)}</dd>
                  <dt style={{ color: TT.muted }}>Added by</dt>
                  <dd style={{ margin: 0 }}>{addedWords(a, new Date())}</dd>
                  <dt style={{ color: TT.muted }}>Key</dt>
                  <dd style={{ margin: 0 }}>{keyWords(a)}</dd>
                </dl>
                {actions(a)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {agents.data && list.length > 0 && !phone ? (
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13, color: TT.ink }}>
          <caption style={{ textAlign: 'left', fontSize: 13, fontWeight: 700, padding: '4px 0 8px' }}>{count}</caption>
          <thead>
            <tr style={{ textAlign: 'left', color: TT.muted }}>
              {['Name', 'What it may do', 'Added by', 'Key', ''].map((h, i) => <th key={i} scope="col" style={{ fontWeight: 600, padding: '6px 8px', borderBottom: `1px solid ${TT.line}` }}>{h || <span style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>Actions</span>}</th>)}
            </tr>
          </thead>
          <tbody>
            {list.map((a) => (
              <tr key={a.id} data-lt-agent={a.id} style={{ borderBottom: `1px solid ${TT.hair}`, verticalAlign: 'top' }}>
                <td style={{ padding: '10px 8px', fontWeight: 600, overflowWrap: 'anywhere' }}>{a.name}</td>
                <td style={{ padding: '8px', width: '36%' }}>{scopeCell(a)}</td>
                <td style={{ padding: '10px 8px' }}>{addedWords(a, new Date())}</td>
                <td style={{ padding: '10px 8px', whiteSpace: 'nowrap', fontFamily: FONT.sans }}>{keyWords(a)}</td>
                <td style={{ padding: '10px 8px', whiteSpace: 'nowrap', textAlign: 'right' }}>{actions(a)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {confirming ? (
        <ConfirmDialog
          title={confirming.what === 'key' ? `Make ${confirming.agent.name} a new key?` : `Remove ${confirming.agent.name}?`}
          says={
            confirming.what === 'key'
              ? `Its current key stops working at once. You’re shown the new one once, to give its program.`
              : `Its key stops working at once, and it leaves People. Its tasks, changes and comments stay. Add it again to give it a new key.`
          }
          confirm={confirming.what === 'key' ? 'Make a new key' : 'Remove'}
          destructive
          onConfirm={() => void confirmed(confirming)}
          onCancel={() => setConfirming(null)}
          returnTo={confirmFrom.current}
        />
      ) : null}
    </section>
  );
}
