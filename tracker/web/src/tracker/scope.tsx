import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';

import type { TrackerTask } from '../api/types.ts';
import { STATUS, fmt, owedByWeek, owedItems, owedKinds, partsOf, relDays, scopeGroups, scopeMatches, scopeWays, searchWords, taskDue, taskFlags, type Owed, type ScopeBy } from '../lib/tracker.ts';
import { capital } from '../lib/words.ts';
import { navigate } from '../nav.ts';
import { FONT, Press } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { TT } from './theme.ts';
import { Chip, Choice, Empty, Flags, Foot, GoalTag, Head, Pill, SMALL_BTN, SegBar, StatusDot, StatusPill, TCARD, Who, useTrackerCtx } from './ui.tsx';

const COLS = '14px minmax(0,3fr) minmax(0,1fr) 72px 110px';
const OCOLS = '84px minmax(0,3fr) minmax(0,1fr) 72px 120px';
/** On a phone a row is two lines: what it is and its state, then who has it and when. */
const PHONE_COLS = '14px minmax(0,1fr) auto';
const OPHONE_COLS = 'minmax(0,1fr) auto';
const CLOCK: CSSProperties = { fontFamily: FONT.clock, fontSize: 13, color: TT.muted, whiteSpace: 'nowrap' };
const CLIP: CSSProperties = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };
const IN_PROGRESS: readonly TrackerTask['status'][] = ['doing', 'qa', 'approved'];

/** A tick box with its words. */
function Tick({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) {
  const phone = usePhone();
  return (
    <label style={{ display: 'inline-flex', gap: 6, alignItems: 'center', fontSize: 13, color: TT.ink, whiteSpace: 'nowrap', ...(phone ? { minHeight: 40 } : {}) }}>
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

/**
 * Scope: every piece of the work, and what is owed by when.
 *
 * **The pieces** lists each task with its specification, owner, date and status, in groups that
 * break the scope apart one way at a time (`scopeGroups`): by goal, status, owner, risk, a module's
 * way, or the month it is due. A search and "Hide done" leave pieces out; a row opens
 * to the whole specification, its done check and last result, its parts and its flags.
 *
 * **By when** is one list in date order of what a module owes, the milestones and the
 * work (`owedItems`), week by week, so they read together.
 */
export function TrackerScope() {
  const ctx = useTrackerCtx();
  const { m, canWrite } = ctx;
  const [mode, setMode] = useState<'pieces' | 'when'>('pieces');
  const [by, setBy] = useState<ScopeBy>('goal');
  const [q, setQ] = useState('');
  const [hideDone, setHideDone] = useState(false);
  const [hidden, setHidden] = useState<ReadonlySet<string>>(() => new Set());
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const [shut, setShut] = useState<ReadonlyMap<string, boolean>>(() => new Map());
  const toggle = (id: string) => setOpen((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const phone = usePhone();

  const shown = useMemo(() => m.tasks.filter((t) => (!hideDone || t.status !== 'done') && scopeMatches(m, t, q)), [m, q, hideDone]);
  const groups = useMemo(() => scopeGroups(m, by, shown), [m, by, shown]);
  const owed = useMemo(() => owedItems(m), [m]);
  const words = q.trim().toLowerCase();
  const owedShown = owed.filter((o) => !hidden.has(o.kind) && (!hideDone || !o.done) && (!words || `${o.title} ${o.mark ?? ''}`.toLowerCase().includes(words)));
  const kinds = owedKinds(m.cal);
  const weeks = owedByWeek(m, owedShown);
  const n = (f: (t: TrackerTask) => boolean) => m.tasks.filter(f).length;
  const late = owed.filter((o) => o.late).length;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <section aria-labelledby="lt-tracker-scope" data-lt-tracker-section="scope">
        <Head
          id="lt-tracker-scope"
          title="Scope"
          aside={<><Foot>{m.tasks.length} pieces · {n((t) => t.status === 'done')} done · {n((t) => IN_PROGRESS.includes(t.status))} in progress{late ? ` · ${late} past their day` : ''}</Foot>{canWrite ? <Press className="lt-press lt-out" onClick={() => ctx.open('tasks', null)} style={SMALL_BTN}>+ Task</Press> : null}</>}
        />
        <div style={{ ...TCARD, display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12 }}>
          <div role="group" aria-label="What to show" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Choice on={mode === 'pieces'} onClick={() => setMode('pieces')}>The pieces</Choice>
            <Choice on={mode === 'when'} onClick={() => setMode('when')}>By when</Choice>
            <span style={{ flex: 1 }} />
            <input className="lt-input" type="search" aria-label="Search the scope" placeholder={`Search ${searchWords(m.cal)}…`} value={q} onChange={(e) => setQ(e.target.value)} style={{ height: phone ? 40 : 32, minWidth: phone ? 0 : 260, flex: phone ? '1 1 100%' : '0 1 340px', borderRadius: 8, border: `1px solid ${TT.line}`, background: TT.surface, color: TT.ink, padding: '0 10px', fontSize: 13, boxSizing: 'border-box' }} />
            <Tick on={hideDone} onChange={setHideDone}>Hide done</Tick>
          </div>
          {mode === 'pieces' ? (
            <div role="group" aria-label="Break the scope apart by" style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Foot>Break apart by</Foot>
              {scopeWays(m.cal).map(([k, name]) => <Choice key={k} on={by === k} onClick={() => setBy(k)}>{name}</Choice>)}
            </div>
          ) : (
            <div role="group" aria-label="What is owed" style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
              <Foot>Show</Foot>
              {kinds.map((k) => (
                <Tick key={k.kind} on={!hidden.has(k.kind)} onChange={(on) => setHidden((h) => { const n = new Set(h); if (on) n.delete(k.kind); else n.add(k.kind); return n; })}>{k.tick}</Tick>
              ))}
            </div>
          )}
        </div>

        {mode === 'pieces' ? (
          <div data-lt-scope="pieces" style={{ ...TCARD, padding: '4px 16px' }}>
            {!m.tasks.length ? <Empty title="No scope yet" body="Every task in the plan is a piece of the scope: what it is, who has it and when it is due." add={canWrite ? () => ctx.open('tasks', null) : undefined} /> : !groups.length ? <Empty title="Nothing matches" body="No piece of the scope matches the search." /> : (
              <>
                {phone ? null : (
                  <div aria-hidden style={{ display: 'grid', gridTemplateColumns: COLS, gap: 10, padding: '8px 0', fontSize: 11, fontWeight: 700, color: TT.muted }}>
                    <span /><span>Piece</span><span>Owner</span><span>Due</span><span style={{ textAlign: 'right' }}>Status</span>
                  </div>
                )}
                {groups.map((g) => {
                  const key = `${by}:${g.key}`;
                  const isOpen = !(shut.get(key) ?? false);
                  const done = g.tasks.filter((t) => t.status === 'done').length;
                  const doing = g.tasks.filter((t) => IN_PROGRESS.includes(t.status)).length;
                  return (
                    <details key={key} open={isOpen} onToggle={(e) => { const now = (e.currentTarget as HTMLDetailsElement).open; if (now !== isOpen) setShut((mp) => new Map(mp).set(key, !now)); }} data-lt-scope-group={g.label} style={{ borderTop: `1px solid ${TT.hair}` }}>
                      <summary style={{ cursor: 'pointer', display: 'flex', gap: 10, alignItems: 'center', padding: '10px 0', listStyle: 'none' }}>
                        <span aria-hidden style={{ fontSize: 10, color: TT.muted, transform: isOpen ? 'rotate(90deg)' : undefined }}>▸</span>
                        <b style={{ fontSize: 14, color: TT.ink }}>{g.label}</b>
                        <Foot>{done} of {g.tasks.length} done</Foot>
                        <span style={{ flex: 1 }} />
                        <span style={{ width: phone ? 72 : 160, display: 'flex' }}><SegBar done={done} doing={doing} total={g.tasks.length} /></span>
                      </summary>
                      {g.tasks.map((t) => <PieceRow key={t.id} t={t} by={by} open={open.has(t.id)} onToggle={() => toggle(t.id)} />)}
                    </details>
                  );
                })}
              </>
            )}
          </div>
        ) : (
          <div data-lt-scope="when" style={{ ...TCARD, padding: '4px 16px' }}>
            {!owed.length ? <Empty title="Nothing owed yet" body={`${capital(`${kinds.slice(0, -1).map((k) => k.words).join(', ')} and ${kinds.at(-1)!.words}`)} show here in date order.`} /> : !weeks.length ? <Empty title="Nothing matches" body="Nothing owed matches what is shown." /> : (
              <>
                {phone ? null : (
                  <div aria-hidden style={{ display: 'grid', gridTemplateColumns: OCOLS, gap: 10, padding: '8px 0', fontSize: 11, fontWeight: 700, color: TT.muted }}>
                    <span>Kind</span><span>What is owed</span><span>Owner</span><span>By</span><span style={{ textAlign: 'right' }}>State</span>
                  </div>
                )}
                {weeks.map((w) => (
                  <div key={w.week ?? 'none'} data-lt-owed-week={w.week ?? 'none'} style={{ borderTop: `1px solid ${TT.hair}`, padding: '8px 0 4px' }}>
                    <h3 className="lt-h" style={{ fontSize: 14, fontWeight: 700, color: TT.ink, margin: '2px 0 4px', display: 'flex', gap: 8, alignItems: 'baseline' }}>
                      {w.label}
                      {w.week === m.thisWeek ? <Pill tone="info">This week</Pill> : null}
                      <Foot style={{ fontWeight: 400 }}>{w.items.length}</Foot>
                    </h3>
                    {w.items.map((o) => <OwedRow key={`${o.kind}:${o.id}`} o={o} />)}
                  </div>
                ))}
              </>
            )}
          </div>
        )}
      </section>
    </div>
  );
}

/** One piece of the scope: its row (a press opening it), and under it, once opened, the whole of it. */
function PieceRow({ t, by, open, onToggle }: { t: TrackerTask; by: ScopeBy; open: boolean; onToggle: () => void }) {
  const ctx = useTrackerCtx();
  const { m, canWrite } = ctx;
  const due = taskDue(t);
  const goal = t.goal ? m.goalById.get(t.goal) : undefined;
  const parts = partsOf(t);
  const label: CSSProperties = { fontSize: 11, fontWeight: 700, color: TT.muted };
  const phone = usePhone();
  return (
    <div data-lt-piece={t.id} style={{ borderTop: `1px solid ${TT.hair}` }}>
      <Press className="lt-press lt-bare" aria-expanded={open} title={`${t.title} (${STATUS[t.status]})`} onClick={onToggle} style={{ width: '100%', display: 'grid', gridTemplateColumns: phone ? PHONE_COLS : COLS, gap: phone ? '4px 10px' : 10, alignItems: 'center', padding: phone ? '10px 0' : '8px 0', textAlign: 'left' }}>
        <StatusDot status={t.status} />
        <span style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
          <span style={{ fontSize: 14, color: TT.ink, ...(phone ? { overflowWrap: 'anywhere' } : CLIP) }}>{t.title}</span>
          {t.what && !open ? <span style={{ fontSize: 12, color: TT.muted, ...CLIP }}>{t.what}</span> : null}
        </span>
        {phone ? (
          <>
            <span style={{ textAlign: 'right' }}><StatusPill t={t} /></span>
            <span style={{ gridColumn: 2, display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>
              <Who id={t.owner} />
              <span style={CLOCK}>{due ? fmt(due) : '—'}</span>
            </span>
          </>
        ) : (
          <>
            <Who id={t.owner} />
            <span style={CLOCK}>{due ? fmt(due) : '—'}</span>
            <span style={{ textAlign: 'right' }}><StatusPill t={t} /></span>
          </>
        )}
      </Press>
      {open ? (
        <div data-lt-piece-detail={t.id} style={{ padding: phone ? '2px 0 12px 24px' : '2px 0 12px 24px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {t.what ? <p style={{ margin: 0, fontSize: 14, color: TT.ink, whiteSpace: 'pre-wrap' }}>{t.what}</p> : <Foot>No specification written yet.</Foot>}
          {parts.length ? (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, color: TT.ink }}>
              {parts.map((p, i) => <li key={i}>{p.t} <span style={{ color: TT.muted }}>({p.s === 'done' ? 'done' : p.s === 'doing' ? 'in progress' : 'pending'})</span></li>)}
            </ul>
          ) : null}
          {t.doneCheck ? <span style={{ fontSize: 13, color: TT.ink }}><b style={label}>Done when </b>{t.doneCheck}</span> : null}
          {t.result ? <span style={{ fontSize: 13, color: TT.ink }}><b style={label}>Last result{t.resultOn ? ` (${fmt(t.resultOn)})` : ''} </b>{t.result}</span> : null}
          {t.note ? <span style={{ fontSize: 13, color: TT.ink }}><b style={label}>Note </b>{t.note}</span> : null}
          <span style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            {goal && by !== 'goal' ? <GoalTag g={goal} /> : null}
            <Foot>
              {t.start && t.end && t.start !== t.end ? `${fmt(t.start)} to ${fmt(t.end)}` : due ? `Due ${fmt(due)}` : 'No date'}
              {due && t.status !== 'done' ? ` · ${relDays(due, m.today)}` : ''}
              {t.risk ? ` · risk ${t.risk} of 3` : ''}
            </Foot>
            <Flags flags={taskFlags(m, t)} />
          </span>
          <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Press className="lt-press lt-out" onClick={() => ctx.open('tasks', t.id)} style={SMALL_BTN}>{canWrite ? 'Edit' : 'Open'}</Press>
            {(t.start || t.end) && t.goal ? <Press className="lt-press lt-out" onClick={() => ctx.focusTask(t.id)} style={SMALL_BTN}>Show on the road</Press> : null}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** One thing owed: its kind, what it is with a module's mark, who has it, its day and its state. A press opens it. */
function OwedRow({ o }: { o: Owed }) {
  const ctx = useTrackerCtx();
  const go = () => (o.go ? navigate(o.go) : o.kind === 'milestone' ? ctx.open('milestone', o.id) : ctx.open('tasks', o.id));
  const phone = usePhone();
  const k = owedKinds(ctx.m.cal).find((x) => x.kind === o.kind);
  const kind = <span><Pill tone={k?.tone ?? 'mute'}>{k?.name ?? o.kind}</Pill></span>;
  const what = (
    <span style={{ display: 'flex', gap: 6, alignItems: 'center', minWidth: 0 }}>
      {o.mark ? <Chip>{o.mark}</Chip> : null}
      <span style={{ fontSize: 14, color: TT.ink, ...(phone ? { overflowWrap: 'anywhere' } : CLIP) }}>{o.title}</span>
    </span>
  );
  const who = o.task ? <Who id={o.task.owner} /> : null;
  const day = <span style={CLOCK}>{o.day ? fmt(o.day) : '—'}</span>;
  const state = (
    <span style={{ textAlign: 'right' }}>
      {o.late ? <Pill tone="bad">Past its day</Pill> : o.task ? <StatusPill t={o.task} /> : o.state ? <Pill state={o.state} /> : null}
    </span>
  );
  return (
    <Press className="lt-press lt-bare" data-lt-owed={`${o.kind}:${o.id}`} title={`${k?.name ?? o.kind}: ${o.title}${o.why ? `. ${o.why}` : ''}`} onClick={go} style={{ width: '100%', display: 'grid', gridTemplateColumns: phone ? OPHONE_COLS : OCOLS, gap: phone ? '4px 10px' : 10, alignItems: 'center', padding: phone ? '10px 0' : '7px 0', textAlign: 'left', borderTop: `1px solid ${TT.hair}` }}>
      {phone ? (
        <>
          {what}
          {state}
          <span style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 0 }}>{kind}{who}{day}</span>
        </>
      ) : (
        <>
          {kind}
          {what}
          <span>{who}</span>
          {day}
          {state}
        </>
      )}
    </Press>
  );
}
