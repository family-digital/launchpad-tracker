import { useState, type CSSProperties } from 'react';

import { useRemoveTrackerItem, useSaveTrackerItem } from '../api/tracker.ts';
import type { TrackerTask } from '../api/types.ts';
import { WEEKDAYS, addDays } from '../lib/dates.ts';
import { messageOf } from '../lib/format.ts';
import {
  STATUS,
  STATUS_ORDER,
  agentStateOf,
  agentWords,
  byWork,
  fmt,
  partsOf,
  prioRank,
  progressText,
  proposalWords,
  proposals,
  taskFlags,
  taskTitle,
  todayIndex,
  waitsOf,
  weekKey,
  weekLanes,
  weekMonday,
  weekName,
  weekTitle,
} from '../lib/tracker.ts';
import { FONT, Press } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { TT } from './theme.ts';
import { Empty, Flags, Foot, GoalTag, Head, LINK_BTN, Pill, PrioPill, SMALL_BTN, SR, StatusPill, TCARD, Who, goalColor, ranOn, statusFill, useTrackerCtx } from './ui.tsx';

/**
 * Current week – n (the artifact's week tab): the Mon–Fri ruler by goal with
 * today's line, each week's targets a clip on its days (← and → to other
 * weeks); who's on what this week; since yesterday (from the agent's latest
 * run); and what Claude proposed, with Accept, Edit and Drop.
 */
export function TrackerWeek() {
  const ctx = useTrackerCtx();
  const { m, canWrite } = ctx;
  const [week, setWeek] = useState(m.thisWeek);
  const isNow = week === m.thisWeek;
  const mon = weekMonday(week);
  const ts = m.tasks.filter((t) => t.week === week);
  const d = ts.filter((t) => t.status === 'done').length;
  const p = ts.filter((t) => t.status === 'doing' || t.status === 'qa' || t.status === 'approved').length;
  const todayIdx = todayIndex(week, m.thisWeek, m.today);
  const lanes = weekLanes(m, week);
  const closed = m.all.weeks.find((w) => w.week === week);
  // One grid for the ruler, the day columns and every goal's lane, with no gap, so the columns' lines fall where the cards' days do.
  const grid: CSSProperties = { display: 'grid', gridTemplateColumns: 'minmax(140px, 200px) repeat(5, minmax(120px, 1fr))', columnGap: 0, padding: '0 12px' };
  // The ruler scrolls sideways on a phone; what it says when empty stays in view, the card's width.
  const phone = usePhone();
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
      <section aria-labelledby="lt-tracker-wk" data-lt-tracker-section="week">
        <Head
          id="lt-tracker-wk"
          title={weekTitle(m.cal, week, m.thisWeek)}
          aside={
            <>
              <Press className="lt-press lt-out" aria-label="Previous week" onClick={() => setWeek(weekKey(addDays(mon, -7)))} style={{ ...SMALL_BTN, width: 32, padding: 0 }}>←</Press>
              <Press className="lt-press lt-out" aria-label="Next week" onClick={() => setWeek(weekKey(addDays(mon, 7)))} style={{ ...SMALL_BTN, width: 32, padding: 0 }}>→</Press>
              {isNow ? null : <Press className="lt-press lt-bare" onClick={() => setWeek(m.thisWeek)} style={LINK_BTN}>Back to this week</Press>}
              {ts.length ? <Foot style={{ fontFamily: FONT.clock }}>{d} done · {p} in progress · {ts.length - d - p} to go</Foot> : null}
              {canWrite ? <Press className="lt-press lt-out" onClick={() => ctx.open('tasks', null, { week })} style={SMALL_BTN}>+ Target</Press> : null}
            </>
          }
        />
        <div style={{ ...TCARD, overflowX: 'auto', padding: 0 }}>
          <div style={{ minWidth: 820, position: 'relative', padding: '0 0 10px' }}>
            <div style={{ ...grid, paddingBlock: 10, borderBottom: `1px solid ${TT.hair}` }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: TT.muted, paddingTop: 2 }}>Goal</span>
              {[0, 1, 2, 3, 4].map((i) => (
                <span key={i} data-lt-week-day={i} style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'baseline', minWidth: 0, margin: '0 3px', padding: '2px 6px', borderRadius: 6, background: i === todayIdx ? `color-mix(in oklch, ${TT.today} 10%, ${TT.surface})` : undefined }}>
                  <b style={{ fontSize: 13, color: i < todayIdx ? TT.faint : TT.ink }}>{WEEKDAYS[(i + 1) % 7]}</b>
                  <span style={{ fontFamily: FONT.clock, fontSize: 13, color: TT.muted }}>{fmt(addDays(mon, i))}</span>
                  {i === todayIdx ? <span style={{ fontSize: 11, fontWeight: 700, color: TT.todayInk, background: TT.todayFill, borderRadius: 999, padding: '0 6px' }}>Today</span> : null}
                </span>
              ))}
            </div>
            {!ts.length ? (
              <div style={{ padding: '6px 12px', ...(phone ? { position: 'sticky', left: 0, maxWidth: 'calc(100vw - 34px)', boxSizing: 'border-box' } : {}) }}>
                <Empty
                  title={closed?.summary?.summary ? 'This week is closed' : `No targets ${isNow ? 'for this week' : 'for that week'} yet`}
                  body={closed?.summary?.summary ? String(closed.summary.summary) : isNow ? agentWords(agentStateOf(m.all), { canWrite }).targets : 'Targets set for that week show here.'}
                  add={canWrite && week >= m.thisWeek ? () => ctx.open('tasks', null, { week }) : undefined}
                />
              </div>
            ) : (
              <div style={{ position: 'relative' }}>
                <DayColumns grid={grid} todayIdx={todayIdx} />
                <TodayLine grid={grid} todayIdx={todayIdx} />
                {lanes.map((lane, li) => (
              <div key={lane.goalId ?? 'none'} data-lt-week-lane={lane.goalId ?? 'none'} style={{ ...grid, position: 'relative', paddingBlock: 10, borderTop: li ? `1px solid ${TT.hair}` : undefined, gridAutoRows: 'minmax(40px, auto)', rowGap: 6 }}>
                <div style={{ gridColumn: 1, gridRow: `1 / span ${Math.max(1, ...lane.clips.map((c) => c.row + 1))}`, display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0, paddingRight: 12 }}>
                  <span style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, fontWeight: 700, color: TT.ink }}>
                    <i aria-hidden style={{ width: 10, height: 10, borderRadius: 3, background: goalColor(lane.goal) }} />{lane.goal?.name ?? 'No goal'}
                  </span>
                  <Foot style={{ fontFamily: FONT.clock }}>{lane.tasks.filter((t) => t.status === 'done').length} of {lane.tasks.length} done</Foot>
                </div>
                {lane.clips.map(({ t, s, e, row }) => <Clip key={t.id} t={t} style={{ gridColumn: `${s + 2} / ${e + 3}`, gridRow: row + 1 }} color={goalColor(lane.goal)} />)}
              </div>
                ))}
              </div>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12, color: TT.muted, margin: '8px 2px 0' }}>
          {STATUS_ORDER.map((s) => <span key={s} style={{ display: 'inline-flex', gap: 5, alignItems: 'center' }}><i aria-hidden style={{ width: 14, height: 8, borderRadius: 2, background: statusFill(s) }} />{STATUS[s]}</span>)}
        </div>
      </section>
      <WeekPeople tasks={ts} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(320px, 100%), 1fr))', gap: 16 }}>
        <Proposed />
        <Since />
      </div>
    </div>
  );
}

/**
 * The week's days drawn under its lanes (the artifact's `.wcols`): a thin line between days, the full height under
 * the ruler; days already past shaded; today tinted, with its red line.
 */
function DayColumns({ grid, todayIdx }: { grid: CSSProperties; todayIdx: number }) {
  return (
    <div aria-hidden data-lt-week-days style={{ ...grid, position: 'absolute', inset: 0, pointerEvents: 'none' }}>
      <span />
      {[0, 1, 2, 3, 4].map((i) => (
        <span
          key={i}
          data-lt-week-col={i}
          data-lt-week-col-state={i === todayIdx ? 'now' : i < todayIdx ? 'was' : 'next'}
          style={{
            borderLeft: `1px solid ${TT.line}`,
            background: i === todayIdx ? `color-mix(in oklch, ${TT.today} 6%, transparent)` : i < todayIdx ? `color-mix(in oklch, ${TT.sunk} 60%, transparent)` : undefined,
          }}
        />
      ))}
    </div>
  );
}

/**
 * Today's red line, over everything in the week, cards included (the artifact's sits behind them), the full height,
 * and never in the way of a press.
 */
function TodayLine({ grid, todayIdx }: { grid: CSSProperties; todayIdx: number }) {
  if (todayIdx < 0 || todayIdx > 4) return null;
  return (
    <div aria-hidden style={{ ...grid, position: 'absolute', inset: 0, zIndex: 3, pointerEvents: 'none' }}>
      <span style={{ gridColumn: todayIdx + 2, position: 'relative' }}>
        <i data-lt-week-today-line style={{ position: 'absolute', top: 0, bottom: 0, left: '45%', width: 2, background: TT.today, pointerEvents: 'none' }} />
      </span>
    </div>
  );
}

/** A week's target on its days: its title, who has it, priority and progress, parts, note, flags and what it waits on. */
function Clip({ t, style, color }: { t: TrackerTask; style: CSSProperties; color: string }) {
  const ctx = useTrackerCtx();
  const { m } = ctx;
  const parts = partsOf(t);
  return (
    // Named by what it shows (WCAG 2.5.3: what is seen is what can be said to it), and its status, which only its look shows.
    <Press
      className="lt-press lt-bare"
      onClick={() => ctx.open('tasks', t.id)}
      data-lt-week-clip={t.id}
      data-lt-week-clip-status={t.status}
      style={{ ...style, ...clipLook(t.status, color), position: 'relative', zIndex: 1, margin: '0 3px', overflow: 'hidden', overflowWrap: 'anywhere', boxSizing: 'border-box', textAlign: 'left', borderRadius: 7, padding: '6px 9px 7px', opacity: t.priority === 'low' ? 0.78 : 1, display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
      <span style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.25, color: TT.ink }}>{t.title}<span style={SR}>, {STATUS[t.status]}</span></span>
      <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, color: TT.muted }}>
        <Who id={t.owner} first /><PrioPill t={t} />{progressText(t) ? ` · ${progressText(t)}` : ''}{t.src ? ` · ${t.src}` : ''}
      </span>
      {parts.length ? (
        <ul data-lt-week-parts style={{ listStyle: 'none', margin: '2px 0 0', padding: 0, display: 'grid', gap: 1 }}>
          {parts.slice(0, 6).map((p, i) => (
            <li key={i} data-lt-part={p.s} style={{ display: 'grid', gridTemplateColumns: '14px minmax(0, 1fr)', gap: 4, fontSize: 12, color: p.s === 'done' ? TT.goodText : p.s === 'doing' ? TT.ink : TT.muted, fontWeight: p.s === 'doing' ? 600 : 400 }}>
              <span aria-hidden>{p.s === 'done' ? '✓' : p.s === 'doing' ? '◐' : '○'}</span>
              <span>{p.t}</span>
            </li>
          ))}
          {parts.length > 6 ? <li style={{ fontSize: 12, color: TT.muted, paddingLeft: 18 }}>+{parts.length - 6} more</li> : null}
        </ul>
      ) : null}
      {t.note ? <span style={{ fontSize: 12, fontStyle: 'italic', color: TT.muted }}>{t.note}</span> : null}
      <Flags flags={taskFlags(m, t)} />
      {waitsOf(t).length ? <span style={{ fontSize: 12, color: TT.muted }}>Waits on: {waitsOf(t).map((w) => taskTitle(m, w)).join(', ')}</span> : null}
    </Press>
  );
}

/**
 * A card's look by its status, as the artifact draws its `.clip`: in progress in its goal's colour in diagonal stripes,
 * done in its goal's tint, not started plain with a border in its goal's colour, a decision dashed amber.
 */
function clipLook(status: TrackerTask['status'], c: string): CSSProperties {
  if (status === 'doing') return { background: `repeating-linear-gradient(135deg, color-mix(in oklch, ${c} 13%, ${TT.surface}) 0 8px, ${TT.surface} 8px 16px)`, border: `1.5px solid ${c}` };
  if (status === 'done') return { background: `color-mix(in oklch, ${c} 22%, ${TT.surface})`, border: `1.5px solid ${c}` };
  if (status === 'qa') return { background: `color-mix(in oklch, ${TT.qa} 14%, ${TT.surface})`, border: `1.5px solid ${TT.qa}` };
  if (status === 'approved') return { background: `color-mix(in oklch, ${TT.approved} 30%, ${TT.surface})`, border: `1.5px solid ${TT.good}` };
  if (status === 'decide') return { background: TT.warnBg, border: `1.5px dashed ${TT.warn}` };
  return { background: TT.surface, border: `1.5px solid color-mix(in oklch, ${c} 55%, transparent)` };
}

/** Who's on what this week: a column per person on the team and one for no owner; a target nobody has taken by Wednesday says so. */
function WeekPeople({ tasks }: { tasks: TrackerTask[] }) {
  const ctx = useTrackerCtx();
  const { m, canWrite } = ctx;
  const known = new Set(m.people.map((p) => p.id));
  const cols = [...m.people.map((p) => ({ id: p.id as string | null, name: p.name })), { id: null, name: 'No owner' }];
  return (
    <section aria-labelledby="lt-tracker-wk-who" data-lt-tracker-section="week-who">
      <Head id="lt-tracker-wk-who" title="Who’s on what this week" aside={<Foot>A target nobody has taken by Wednesday says so</Foot>} />
      {!m.people.length ? <div style={TCARD}><Empty title="No one on the team yet" body="Everyone on the team, Team or Admin, shows here once they are on this Tracker." /></div> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(200px, 100%), 1fr))', gap: 12 }}>
          {cols.map((c) => {
            const mine = tasks.filter((t) => (c.id ? t.owner === c.id : !t.owner || !known.has(t.owner))).sort((p, q) => Number(p.status === 'done') - Number(q.status === 'done') || prioRank(p) - prioRank(q) || byWork(p, q));
            return (
              <div key={c.id ?? 'none'} style={{ ...TCARD, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <h3 className="lt-h" style={{ margin: 0 }}>{c.id ? <Who id={c.id} /> : <span style={{ fontSize: 13, fontWeight: 700, color: TT.muted }}>No owner</span>}</h3>
                {!mine.length ? <span style={{ fontSize: 13, color: TT.faint }}>{c.id ? 'Nothing this week yet.' : 'Every task has an owner.'}</span> : null}
                {mine.map((t) => {
                  const g = t.goal ? m.goalById.get(t.goal) : undefined;
                  return (
                    <div key={t.id} style={{ borderLeft: `3px solid ${goalColor(g)}`, padding: '4px 8px', display: 'flex', flexDirection: 'column', gap: 3, opacity: t.priority === 'low' ? 0.8 : 1 }}>
                      <Press className="lt-press lt-bare" onClick={() => ctx.open('tasks', t.id)} style={{ textAlign: 'left', fontSize: 13, fontWeight: 600, color: TT.ink }}>{t.title}</Press>
                      <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center', fontSize: 12, color: TT.muted }}>
                        {g ? <GoalTag g={g} /> : 'No goal'} <StatusPill t={t} /><PrioPill t={t} />{progressText(t) ? ` · ${progressText(t)}` : ''}{t.end ? ` · ends ${fmt(t.end)}` : ''}
                      </span>
                      {t.note ? <span style={{ fontSize: 12, fontStyle: 'italic', color: TT.muted }}>{t.note}</span> : null}
                      <Flags flags={taskFlags(m, t)} />
                      {canWrite && !c.id && t.status !== 'done' ? <Press className="lt-press lt-bare" onClick={() => ctx.claim(t)} style={{ ...LINK_BTN, alignSelf: 'flex-start' }}>Claim it</Press> : null}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

/** Proposed by Claude: the agent's drafts and the scope changes it noticed, each accepted, edited or dropped. */
function Proposed() {
  const ctx = useTrackerCtx();
  const { m, canWrite, toast } = ctx;
  const save = useSaveTrackerItem();
  const remove = useRemoveTrackerItem();
  const [sure, setSure] = useState<string | null>(null);
  const items = proposals(m);
  const scope = (m.all.run?.scope ?? []).filter((x) => x && x.change);
  const state = agentStateOf(m.all);
  const say = (t: TrackerTask) => {
    const g = t.goal ? m.goalById.get(t.goal) : undefined;
    return `${t.week ? `Target for ${weekName(m.cal, t.week)}` : 'Task'} · ${g ? g.name : 'no goal'}${t.owner ? ` · ${m.name(t.owner)}` : ''}${t.src ? ` · from ${t.src}` : ''}`;
  };
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try { await fn(); toast(ok); } catch (err) { toast(messageOf(err, 'That didn’t save. Check your connection and try again.')); }
  };
  return (
    <section aria-labelledby="lt-tracker-proposed" data-lt-tracker-section="proposed" style={{ ...TCARD, display: 'flex', flexDirection: 'column', gap: 10 }}>
      <Head id="lt-tracker-proposed" level={3} title="Proposed by Claude" />
      {state !== 'off' || items.length || scope.length ? <Foot>Drafted from the latest meeting summary. Nothing counts until someone accepts it.</Foot> : null}
      {scope.length ? (
        <div style={{ border: `1px solid ${TT.line}`, borderRadius: 8, padding: '8px 10px' }}>
          <b style={{ fontSize: 13 }}>Scope changes Claude noticed</b>
          <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
            {scope.slice(0, 12).map((x, i) => <li key={i} style={{ fontSize: 13 }}>{x.change}<span style={{ display: 'block', fontSize: 12, color: TT.muted }}>{x.source ? `From ${x.source}` : ''}{x.item && m.taskById.get(x.item) ? ` · about “${m.taskById.get(x.item)?.title}”` : ''}</span></li>)}
          </ul>
        </div>
      ) : null}
      {!items.length ? <span style={{ fontSize: 13, color: TT.faint }}>{agentWords(state).proposed}</span> : null}
      {items.map((p) => {
        const key = `${p.kind}-${p.item.id}`;
        const own = p.kind === 'tasks' ? null : proposalWords(m, p);
        return (
          <div key={key} data-lt-proposal={p.item.id} style={{ border: `1px dashed ${TT.line}`, borderRadius: 8, padding: '8px 10px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 14, fontWeight: 600, color: TT.ink }}>{p.item.title}</span>
            <Foot>{own ? own.say : say(p.item as TrackerTask)}</Foot>
            {p.kind === 'tasks' ? <Flags flags={taskFlags(m, p.item as TrackerTask)} /> : own?.flags.length ? <span>{own.flags.map((f, i) => <Pill key={i} tone={f.tone === 'chip' ? undefined : f.tone} title={f.title}>{f.text}</Pill>)}</span> : null}
            {canWrite ? (
              <span style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Press className="lt-press lt-out" onClick={() => void act(() => save.mutateAsync({ kind: p.kind, id: p.item.id, fields: { proposed: false }, ifVersion: p.item.version }), 'Accepted')} style={SMALL_BTN}>Accept</Press>
                <Press className="lt-press lt-out" onClick={() => ctx.open(p.kind, p.item.id)} style={SMALL_BTN}>Edit</Press>
                <Press
                  className="lt-press lt-out"
                  onClick={() => (sure === key ? void act(() => remove.mutateAsync({ kind: p.kind, id: p.item.id, note: 'Dropped proposal' }), 'Dropped. It stays in Removed, at the bottom of Overall.') : setSure(key))}
                  style={{ ...SMALL_BTN, ...(sure === key ? { background: TT.bad, borderColor: TT.bad, color: TT.onAccent } : {}) }}>
                  {sure === key ? 'Drop it?' : 'Drop'}
                </Press>
              </span>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

/** Since yesterday: the pull requests the agent saw merged or opened since its last run, each matched to a task or not. */
function Since() {
  const { m } = useTrackerCtx();
  const run = m.all.run;
  const items = run?.since ?? [];
  return (
    <section aria-labelledby="lt-tracker-since" data-lt-tracker-section="since" style={{ ...TCARD, display: 'flex', flexDirection: 'column', gap: 8 }}>
      <Head id="lt-tracker-since" level={3} title="Since yesterday" />
      {!items.length ? <span style={{ fontSize: 13, color: TT.faint }}>{agentWords(agentStateOf(m.all)).since}</span> : null}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.slice(0, 20).map((it, i) => {
          const task = it.task ? m.taskById.get(it.task) : null;
          return (
            <li key={i} style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
              <span style={{ fontSize: 13, color: TT.ink }}>
                <Pill tone={it.kind === 'merged' ? 'good' : 'info'}>{it.kind === 'merged' ? 'Merged' : 'Opened'}</Pill>{' '}
                {it.url ? <a href={it.url} target="_blank" rel="noopener noreferrer" style={{ color: TT.accent }}>{String(it.pr ?? '')}</a> : String(it.pr ?? '')} {it.title ?? ''}
              </span>
              <span style={{ fontSize: 12, color: TT.muted }}>{task ? `→ ${task.title} (matched by Claude)` : 'Matches no task'}</span>
            </li>
          );
        })}
      </ul>
      {run?.ranAt ? <Foot>The agent last ran {ranOn(run.ranAt)}{run.note ? `: ${run.note}` : '.'}</Foot> : null}
    </section>
  );
}
