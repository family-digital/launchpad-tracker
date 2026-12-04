import { Fragment, useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { ApiError } from '../api/client.ts';
import { useRemoveTrackerItem, useSaveTrackerItem, useTrackerComment, useTrackerComments, type CommentChange, type TrackerFields } from '../api/tracker.ts';
import type { TrackerDate, TrackerGoal, TrackerItem, TrackerKind, TrackerTask } from '../api/types.ts';
import { addDays } from '../lib/dates.ts';
import { messageOf } from '../lib/format.ts';
import { STATUS, fmt, live, msDate, taskTitle, weekKey, weekMonday, weekName, type Calendar, type Model } from '../lib/tracker.ts';
import { keepTabInside } from '../ui/focus.ts';
import { FONT, HouseNote, OverPage, Press, useDialogFrame } from '../ui/house.tsx';
import { SelectField, type SelectOption } from '../ui/select-field.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { INK, TT } from './theme.ts';
import { LINK_BTN, SMALL_BTN, useTrackerCtx } from './ui.tsx';

export type Draft = Record<string, string | boolean | { t: string; s: 'todo' | 'doing' | 'done' }[] | string[]>;

/**
 * What a kind's fields in the form are handed: the draft and its setters, whether it is read-only, the model, the item
 * as it was read (`base`), the plan's and the client's words, whether on a phone, and the goals to choose from.
 */
export type ItemFieldsProps = {
  draft: Draft;
  set: (k: string) => (v: Draft[string]) => void;
  str: (k: string) => string;
  ro: boolean;
  m: Model;
  base: TrackerItem | null;
  plan: string;
  client: string;
  phone: boolean;
  goalOpts: (none: string) => SelectOption<string>[];
};

/** An item's fields as the form holds them, from the item or the preset (`v`), each as text (`s`, '' for none). */
export type DraftOf = (v: Record<string, unknown>, s: (k: string) => string, at: { item: TrackerItem | null; m: Model; client: string }) => Draft;

/**
 * A kind of item the editor edits: its key (what `open` names), the kind of item its calls name (`api`), its label, its
 * place in + Add's row (`rank`), whether an item of its `api` is one of its (`owns`; the kind without one takes the
 * rest), its fields as the form holds them (`draft`), as a save sends them or a refusal in words (`send`, handed the
 * title), and the form's fields, each under a key another's may follow (`rows`). A module adds kinds of its own
 * (`TrackerModule.items`).
 */
export type ItemKind = {
  key: string;
  api: TrackerKind;
  label: string;
  rank: number;
  owns?: (item: TrackerItem | null) => boolean;
  draft: DraftOf;
  send: (d: Draft, title: string) => { fields: TrackerFields } | { error: string };
  rows: (p: ItemFieldsProps) => [string, ReactNode][];
};

/**
 * Fields a module adds to a kind of the editor's (`TrackerModule.items`): in the form after the field `after` (`row`),
 * in the draft (`draft`), and in what a save sends after the field `after`, one it sends already keeping its place (`send`).
 */
export type ItemFields = {
  kind: string;
  after: string;
  draft?: DraftOf;
  send?: (d: Draft) => TrackerFields;
  row?: (p: ItemFieldsProps) => ReactNode;
};

/** A module's kinds of item and its fields on the editor's kinds. */
export type ItemParts = { kinds?: readonly ItemKind[]; fields?: readonly ItemFields[] };

export const text = (v: unknown) => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);

/** The plan's kinds: a task, a goal, a milestone. */
const PLAN_KINDS: readonly ItemKind[] = [
  {
    key: 'task',
    api: 'tasks',
    label: 'task',
    rank: 10,
    draft: (v, s, { item, m }) => ({
      title: s('title'), what: s('what'), goal: item ? s('goal') : s('goal') || (m.goals[0]?.id ?? ''), owner: s('owner'), status: s('status') || 'todo', week: s('week'),
      start: s('start'), end: s('end'), priority: s('priority'), note: s('note'), src: s('src'), risk: s('risk'),
      doneCheck: s('doneCheck'), result: s('result'),
      parts: ((v.parts as TrackerTask['parts']) ?? []).map((p) => ({ ...p })), waitsOn: [...((v.waitsOn as string[]) ?? [])],
    }),
    send: (d, title) => {
      if (d.start && d.end && (d.end as string) < (d.start as string)) return { error: 'It ends before it starts. Check the dates.' };
      return {
        fields: {
          title, what: text(d.what), goal: text(d.goal), owner: text(d.owner), status: d.status, week: text(d.week), start: text(d.start), end: text(d.end), priority: text(d.priority),
          note: text(d.note), parts: (d.parts as TrackerTask['parts']).filter((p) => p.t.trim()).map((p) => ({ t: p.t.trim(), s: p.s })), waitsOn: d.waitsOn,
          src: text(d.src), risk: d.risk ? Number(d.risk) : null,
          doneCheck: text(d.doneCheck), result: text(d.result),
        },
      };
    },
    rows: ({ draft, set, str, ro, m, base, plan, phone, goalOpts }) => {
      const waits = draft.waitsOn as string[];
      const parts = draft.parts as TrackerTask['parts'];
      const choices = m.tasks.filter((t) => t.id !== base?.id && !waits.includes(t.id) && t.status !== 'done').sort((p, q) => p.title.localeCompare(q.title));
      const ownerOpts: SelectOption<string>[] = [{ value: '', label: 'No owner' }, ...m.people.map((p) => ({ value: p.id, label: p.name }))];
      return [
        ['title', <Field wide label="What" value={str('title')} onChange={set('title')} max={300} disabled={ro} />],
        ['what', <Field wide label="Details" kind="long" value={str('what')} onChange={set('what')} max={4000} disabled={ro} />],
        ['doneCheck', <Field wide label="Done check" kind="long" value={str('doneCheck')} onChange={set('doneCheck')} max={2000} disabled={ro} />],
        ['result', <Field wide label="Last result" value={str('result')} onChange={set('result')} max={1000} disabled={ro} />],
        ['goal', <SelectField<string> disabled={ro} house name="Goal" label="Goal" value={str('goal')} options={goalOpts('No goal')} onChange={set('goal')} />],
        ['owner', <SelectField<string> disabled={ro} house name="Owner" label="Owner" value={str('owner')} options={ownerOpts} onChange={set('owner')} />],
        ['status', <SelectField<string> disabled={ro} house name="Status" label="Status" value={str('status')} options={Object.entries(STATUS).map(([value, label]) => ({ value, label }))} onChange={set('status')} />],
        ['week', <SelectField<string> disabled={ro} house name="This week’s target?" label="This week’s target?" value={str('week')} options={weekOptions(m.cal, m.today, str('week'))} onChange={set('week')} />],
        ['start', <Field label="Starts" kind="date" value={str('start')} onChange={set('start')} disabled={ro} />],
        ['end', <Field label="Ends" kind="date" value={str('end')} onChange={set('end')} disabled={ro} />],
        ['priority', <SelectField<string> disabled={ro} house name="Priority" label="Priority" value={str('priority')} options={[{ value: '', label: 'Normal' }, { value: 'high', label: 'High' }, { value: 'low', label: 'Low' }]} onChange={set('priority')} />],
        ['note', <Field label="Note on the card" value={str('note')} onChange={set('note')} max={1000} disabled={ro} />],
        ['parts', (
          <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 13, color: TT.muted }}>Parts (optional): break the task into pieces, each done, in progress or pending</span>
            {parts.map((p, i) => (
              <div key={i} style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0,1fr) auto' : 'minmax(0,1fr) 160px auto', gap: 8, alignItems: 'end' }}>
                <input className="lt-input" aria-label="Part" value={p.t} maxLength={100} placeholder="e.g. The Scheduler screen" disabled={ro} onChange={(e) => set('parts')(parts.map((x, j) => (j === i ? { ...x, t: e.target.value } : x)))} style={{ ...INPUT, ...(phone ? { gridColumn: '1 / -1' } : {}) }} />
                <SelectField<'todo' | 'doing' | 'done'> disabled={ro} name={`Part ${i + 1} status`} value={p.s} options={[{ value: 'todo', label: 'Pending' }, { value: 'doing', label: 'In progress' }, { value: 'done', label: 'Done' }]} onChange={(st) => set('parts')(parts.map((x, j) => (j === i ? { ...x, s: st } : x)))} />
                {ro ? <span /> : <Press className="lt-press lt-bare" aria-label={`Remove part ${i + 1}`} onClick={() => set('parts')(parts.filter((_, j) => j !== i))} style={LINK_BTN}>Remove</Press>}
              </div>
            ))}
            {ro ? null : <Press className="lt-press lt-bare" onClick={() => set('parts')([...parts, { t: '', s: 'todo' }])} style={{ ...LINK_BTN, alignSelf: 'flex-start' }}>+ Add a part</Press>}
          </div>
        )],
        ['src', <Field wide label="Source (pull request, branch or meeting)" value={str('src')} onChange={set('src')} max={500} disabled={ro} />],
        ['risk', <SelectField<string> disabled={ro} house name={`Risk (${plan})`} label={`Risk (${plan})`} value={str('risk')} options={[{ value: '', label: '—' }, { value: '1', label: '1 (low)' }, { value: '2', label: '2' }, { value: '3', label: '3 (high)' }]} onChange={set('risk')} />],
        ['waitsOn', (
          <div style={{ gridColumn: '1 / -1', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span style={{ fontSize: 13, color: TT.muted }}>Waits on (optional): tasks that must finish first. They show as arrows on the road.</span>
            {waits.map((w) => (
              <div key={w} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}>
                <span>{taskTitle(m, w)}{m.taskById.get(w)?.status === 'done' ? ' ✓' : ''}</span>
                {ro ? null : <Press className="lt-press lt-bare" aria-label={`Stop waiting on ${taskTitle(m, w)}`} onClick={() => set('waitsOn')(waits.filter((x) => x !== w))} style={LINK_BTN}>Remove</Press>}
              </div>
            ))}
            {ro ? null : (
              <SelectField<string> disabled={ro} name="Add a task it waits on" value="" options={[{ value: '', label: choices.length ? '+ Add a task it waits on…' : 'No other open tasks' }, ...choices.map((t) => ({ value: t.id, label: t.title }))]} onChange={(v) => { if (v) set('waitsOn')([...waits, v]); }} />
            )}
          </div>
        )],
      ];
    },
  },
  {
    key: 'goal',
    api: 'goals',
    label: 'goal',
    rank: 30,
    draft: (v, s, { m }) => {
      const used = new Set(live(m.all.goals).map((g) => g.color));
      const color = v.color ? String(v.color) : String([1, 2, 3, 4, 5, 6, 7, 8].find((c) => !used.has(c)) ?? 8);
      return { name: s('name'), means: s('means'), from: s('from'), to: s('to'), color, order: s('order'), note: s('note') };
    },
    send: (d, title) => {
      if (d.from && d.to && (d.to as string) < (d.from as string)) return { error: 'It ends before it starts. Check the dates.' };
      return { fields: { name: title, means: text(d.means), from: text(d.from), to: text(d.to), color: Number(d.color) || 8, order: d.order === '' ? null : Number(d.order), note: text(d.note) } };
    },
    rows: ({ set, str, ro }) => [
      ['name', <Field wide label="Goal" value={str('name')} onChange={set('name')} max={200} disabled={ro} />],
      ['means', <Field wide label="What it means" kind="long" value={str('means')} onChange={set('means')} max={4000} disabled={ro} />],
      ['from', <Field label="From" kind="date" value={str('from')} onChange={set('from')} disabled={ro} />],
      ['to', <Field label="To" kind="date" value={str('to')} onChange={set('to')} disabled={ro} />],
      ['color', <SelectField<string> disabled={ro} house name="Colour" label="Colour" value={str('color')} options={[1, 2, 3, 4, 5, 6, 7, 8].map((c) => ({ value: String(c), label: `Colour ${c}` }))} onChange={set('color')} />],
      ['order', <Field label="Order" kind="number" value={str('order')} onChange={set('order')} disabled={ro} />],
      ['note', <Field wide label="Note" value={str('note')} onChange={set('note')} max={1000} disabled={ro} />],
    ],
  },
  {
    key: 'milestone',
    api: 'dates',
    label: 'milestone',
    rank: 40,
    draft: (_v, s, { item, m }) => {
      const d = item as TrackerDate | null;
      return { title: s('title'), date: d ? msDate(m.cal, d) : '', status: s('status') || 'open', goal: s('goal'), notes: s('notes'), until: s('until') };
    },
    send: (d, title) => {
      if (!d.date) return { error: 'A milestone needs a date.' };
      return { fields: { kind: 'milestone', title, target: d.date, until: text(d.until), status: d.status, goal: text(d.goal), notes: text(d.notes) } };
    },
    rows: ({ set, str, ro, goalOpts }) => [
      ['title', <Field wide label="Milestone" value={str('title')} onChange={set('title')} max={300} disabled={ro} />],
      ['date', <Field label="Date" kind="date" value={str('date')} onChange={set('date')} disabled={ro} />],
      ['until', <Field label="Until (for a span)" kind="date" value={str('until')} onChange={set('until')} disabled={ro} />],
      ['status', <SelectField<string> disabled={ro} house name="Status" label="Status" value={str('status')} options={[{ value: 'open', label: 'Ahead' }, { value: 'hit', label: 'Hit' }]} onChange={set('status')} />],
      ['goal', <SelectField<string> disabled={ro} house name="Goal" label="Goal" value={str('goal')} options={goalOpts('None')} onChange={set('goal')} />],
      ['notes', <Field wide label="Notes" value={str('notes')} onChange={set('notes')} max={4000} disabled={ro} />],
    ],
  },
];

/** The editor's kinds, the plan's and the modules' (`parts`), in + Add's order. */
export const itemKindsOf = (parts: readonly ItemParts[]): ItemKind[] => [...PLAN_KINDS, ...parts.flatMap((p) => p.kinds ?? [])].sort((a, b) => a.rank - b.rank);

/** The editor's kind for an item of `api`: the one that owns it, else the one that owns no item in particular. */
export function editKindOf(kinds: readonly ItemKind[], api: TrackerKind, item?: TrackerItem | null): ItemKind {
  const of = kinds.filter((k) => k.api === api);
  return of.find((k) => k.owns?.(item ?? null)) ?? of.find((k) => !k.owns) ?? of[0];
}

/** The item an editor shows, from the latest read. */
export function itemOf(m: Model, kind: ItemKind, id: string): TrackerItem | null {
  const list = ((m.all as unknown as Record<string, TrackerItem[] | undefined>)[kind.api] ?? []);
  return list.find((x) => x.id === id) ?? null;
}

/** An item's fields as the form holds them: the kind's, then the fields modules add to it. */
function draftOf(kind: ItemKind, added: readonly ItemFields[], item: TrackerItem | null, preset: Record<string, unknown>, m: Model, client: string): Draft {
  const v = { ...preset, ...(item ?? {}) } as Record<string, unknown>;
  const s = (k: string) => (v[k] === null || v[k] === undefined ? '' : String(v[k]));
  const at = { item, m, client };
  return Object.assign(kind.draft(v, s, at), ...added.map((f) => f.draft?.(v, s, at) ?? {}));
}

/** The form's fields as a save sends them, the modules' after the field each follows, or a refusal in words. */
function fieldsOf(kind: ItemKind, added: readonly ItemFields[], d: Draft): { fields: TrackerFields } | { error: string } {
  const title = text('name' in d && !('title' in d) ? d.name : d.title);
  if (!title) return { error: 'Give it a name first.' };
  const made = kind.send(d, title);
  if ('error' in made) return made;
  const out: [string, unknown][] = [];
  for (const [k, v] of Object.entries(made.fields)) {
    out.push([k, v]);
    for (const f of added.filter((x) => x.after === k && x.send)) {
      for (const [k2, v2] of Object.entries(f.send!(d))) {
        const at = out.findIndex(([x]) => x === k2);
        if (at >= 0) out[at] = [k2, v2];
        else out.push([k2, v2]);
      }
    }
  }
  return { fields: Object.fromEntries(out) };
}

const INPUT: CSSProperties = { minHeight: 40, borderRadius: 8, border: `1px solid ${TT.line}`, padding: '0 12px', fontFamily: FONT.sans, fontSize: 14, color: TT.ink, background: TT.surface, width: '100%', boxSizing: 'border-box' };

/** A labelled text, long text or date field. */
export function Field({ label, value, onChange, kind = 'text', max, wide = false, placeholder, disabled }: {
  label: string; value: string; onChange: (v: string) => void; kind?: 'text' | 'long' | 'date' | 'number'; max?: number; wide?: boolean; placeholder?: string; disabled: boolean;
}) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, gridColumn: wide ? '1 / -1' : undefined }}>
      <span style={{ fontSize: 13, fontWeight: 600, color: TT.ink }}>{label}</span>
      {kind === 'long' ? (
        <textarea className="lt-input" value={value} maxLength={max} disabled={disabled} onChange={(e) => onChange(e.target.value)} style={{ ...INPUT, minHeight: 72, padding: '8px 12px', resize: 'vertical' }} />
      ) : (
        <input className="lt-input" type={kind} value={value} maxLength={max} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange(e.target.value)} style={INPUT} />
      )}
    </label>
  );
}

/** A tick with its words. */
export const Tick = ({ label, on, onChange, disabled }: { label: string; on: boolean; onChange: (v: boolean) => void; disabled: boolean }) => (
  <label style={{ gridColumn: '1 / -1', display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, color: TT.ink }}>
    <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    {label}
  </label>
);

/** The weeks a target may be set for: two back to eight ahead, and the one it has. */
function weekOptions(cal: Calendar, today: string, current: string): SelectOption<string>[] {
  const thisWeek = weekKey(today);
  const keys = new Set<string>();
  for (let i = -2; i <= 8; i++) keys.add(weekKey(addDays(today, i * 7)));
  if (current) keys.add(current);
  return [
    { value: '', label: 'Not in a week (on the road)' },
    ...[...keys].sort().map((k) => ({ value: k, label: `${weekName(cal, k)}${k === thisWeek ? ' (this week)' : ''}, from ${fmt(weekMonday(k))}` })),
  ];
}

/**
 * An item's editor (the artifact's dialog): every field of its
 * kind, with Save (or Add), Cancel, Claim it for a task not yours, Remove (asked
 * twice; it can be restored), its comment thread (a new one's comes once it is
 * added), and who added it, assigned it and last changed it. **A change since
 * it was opened** (409) shows the item as it is now, with "Someone changed
 * this; here it is now", for the change to be made again on it.
 */
export function TrackerEditor({ kind: start, id, preset, onClose }: { kind: string; id: string | null; preset: Record<string, unknown>; onClose: () => void }) {
  const ctx = useTrackerCtx();
  const { m, canWrite, me, project } = ctx;
  const ink = INK;
  const phone = usePhone();
  const client = project.client.trim();
  const { plan } = m.cal.words;
  // The kinds it edits, the plan's and the shown modules', and the fields those modules add to each.
  const parts = ctx.modules.flatMap((x) => (x.items ? [x.items] : []));
  const kinds = itemKindsOf(parts);
  const [key, setKey] = useState<string>(start);
  const kind = kinds.find((k) => k.key === key) ?? kinds[0];
  const added = parts.flatMap((x) => x.fields ?? []).filter((f) => f.kind === kind.key);
  const addedTo = (k: ItemKind) => parts.flatMap((x) => x.fields ?? []).filter((f) => f.kind === k.key);
  const fromRead = id ? itemOf(m, kind, id) : null;
  const [base, setBase] = useState<TrackerItem | null>(fromRead);
  const [draft, setDraft] = useState<Draft>(() => draftOf(kind, added, fromRead, preset, m, client));
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const [sure, setSure] = useState(false);
  const save = useSaveTrackerItem();
  const remove = useRemoveTrackerItem();
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(typeof document === 'undefined' ? null : (document.activeElement as HTMLElement | null));
  const ro = !canWrite;
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('input, textarea, button')?.focus();
    const back = returnTo.current;
    return () => { if (back?.isConnected) back.focus(); };
  }, []);

  const set = (k: string) => (v: Draft[string]) => setDraft((d) => ({ ...d, [k]: v }));
  const str = (k: string) => String(draft[k] ?? '');
  const goalOpts = (none: string): SelectOption<string>[] => [{ value: '', label: none }, ...m.goals.map((g) => ({ value: g.id, label: g.name }))];

  const submit = async () => {
    setError(null);
    const made = fieldsOf(kind, added, draft);
    if ('error' in made) return setError(made.error);
    try {
      await save.mutateAsync({ kind: kind.api, id: base?.id, fields: made.fields, ifVersion: base?.version });
      ctx.toast(base ? 'Saved' : `Added ${kind.label}`);
      onClose();
    } catch (err) {
      const now = err instanceof ApiError && err.status === 409 ? (err.body as { item?: TrackerItem } | null)?.item : null;
      if (now) {
        setBase(now);
        setDraft(draftOf(kind, added, now, {}, m, client));
        setConflict(true);
      } else setError(messageOf(err, 'That didn’t save. Check your connection and try again.'));
    }
  };
  const doRemove = async () => {
    if (!base) return;
    if (!sure) return setSure(true);
    try {
      await remove.mutateAsync({ kind: kind.api, id: base.id });
      ctx.toast(`Removed ${kind.label}. Restore it from Removed, at the bottom of Overall.`);
      onClose();
    } catch (err) {
      setError(messageOf(err, 'That didn’t save. Check your connection and try again.'));
    }
  };
  const claim = async () => {
    if (!base || !me) return;
    try {
      await save.mutateAsync({ kind: 'tasks', id: base.id, fields: { owner: me }, ifVersion: base.version });
      ctx.toast(`It’s yours: ${(base as TrackerTask).title}`);
      onClose();
    } catch (err) {
      setError(messageOf(err, 'That didn’t save. Check your connection and try again.'));
    }
  };

  // The kind's fields, each a module adds after the one it follows. Keyed by place, as a form's fields always were: a
  // field in the same place as the last kind's is the same field, changed.
  const props: ItemFieldsProps = { draft, set, str, ro, m, base, plan, client, phone, goalOpts };
  const fields = kind.rows(props)
    .flatMap(([k, node]) => [node, ...added.filter((f) => f.after === k && f.row).map((f) => f.row!(props))])
    .map((node, i) => <Fragment key={i}>{node}</Fragment>);

  const name = base ? ((base as TrackerGoal).name ?? (base as TrackerTask).title) : '';
  const busy = save.isPending || remove.isPending;
  const frame = useDialogFrame(680);
  return (
    <OverPage>
      <div data-lt-backdrop onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} style={frame.shade}>
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-lt-tracker-editor
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); else keepTabInside(e, e.currentTarget); }}
          style={{ ...frame.box, background: TT.surface, gap: 14 }}>
          <h2 id={titleId} className="lt-h" style={{ fontSize: 18, fontWeight: 700, color: TT.ink, margin: 0 }}>
            {ro ? name : `${base ? 'Edit' : 'Add'} a ${kind.label}`}
          </h2>
          {!base && !ro ? (
            <div role="group" aria-label="What to add" style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {kinds.map((k) => (
                <Press key={k.key} className="lt-press lt-out" aria-pressed={k === kind} onClick={() => { setKey(k.key); setDraft(draftOf(k, addedTo(k), null, preset, m, client)); }} style={{ ...SMALL_BTN, borderRadius: 999, background: k === kind ? ink : TT.surface, color: k === kind ? '#fff' : TT.ink, borderColor: k === kind ? ink : TT.line }}>
                  {k.label[0].toUpperCase() + k.label.slice(1)}
                </Press>
              ))}
            </div>
          ) : null}
          {base?.proposed ? <HouseNote tone="warning">{ro ? 'Proposed by Claude: it counts once someone on the team accepts it.' : 'Proposed by Claude: accept it under Current week, or edit it here.'}</HouseNote> : null}
          {conflict ? <HouseNote tone="warning" role="alert">Someone changed this; here it is now. Make your change again on it, then save.</HouseNote> : null}
          <form
            onSubmit={(e) => { e.preventDefault(); void submit(); }}
            noValidate
            style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12 }}>
            {fields}
            <button type="submit" hidden aria-hidden tabIndex={-1} />
          </form>
          {error ? <HouseNote tone="danger" role="alert">{error}</HouseNote> : null}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {ro ? null : (
              <Press className="lt-press lt-primary" disabled={busy} aria-busy={save.isPending} onClick={() => void submit()} style={{ ...SMALL_BTN, height: 36, background: ink, borderColor: ink, color: '#fff' }}>
                {base ? 'Save' : 'Add'}
              </Press>
            )}
            <Press className="lt-press lt-out" onClick={onClose} style={{ ...SMALL_BTN, height: 36 }}>{ro ? 'Close' : 'Cancel'}</Press>
            {kind.key === 'task' && base && !ro && (base as TrackerTask).owner !== me ? (
              <Press className="lt-press lt-out" disabled={busy} onClick={() => void claim()} style={{ ...SMALL_BTN, height: 36 }}>Claim it</Press>
            ) : null}
            <span style={{ flex: 1 }} />
            {base && !ro ? (
              <Press className="lt-press lt-out" disabled={busy} onClick={() => void doRemove()} style={{ ...SMALL_BTN, height: 36, ...(sure ? { background: TT.bad, borderColor: TT.bad, color: TT.onAccent } : {}) }}>
                {sure ? 'Remove it? (it can be restored)' : 'Remove'}
              </Press>
            ) : null}
          </div>
          {base ? <MetaLines item={base} /> : null}
          {base ? <TrackerThread kind={kind.api} id={base.id} /> : null}
        </div>
      </div>
    </OverPage>
  );
}

/** Who added it, assigned it and last changed it, by name, and Claude's part. */
export function MetaLines({ item }: { item: TrackerItem }) {
  const { m } = useTrackerCtx();
  const nm = (id: string | null) => (id ? m.name(id) : 'Claude');
  const lines: string[] = [];
  if (item.createdAt) lines.push(`Added by ${nm(item.createdBy)} on ${fmt(item.createdAt)}`);
  const t = item as TrackerTask;
  if (t.owner && 'assignedBy' in t) lines.push(`Assigned to ${m.name(t.owner)} by ${nm(t.assignedBy)}`);
  if (item.updatedAt) lines.push(`Last changed by ${nm(item.updatedBy)} on ${fmt(item.updatedAt)}`);
  if (item.setBy === 'agent') lines.push('Set by Claude from the pull requests. Change it and Claude leaves it alone.');
  return (
    <div data-lt-tracker-meta style={{ display: 'flex', flexDirection: 'column', gap: 2, fontSize: 12, color: TT.muted, borderTop: `1px solid ${TT.hair}`, paddingTop: 10 }}>
      {lines.map((l) => <span key={l}>{l}</span>)}
    </div>
  );
}

/**
 * An item's comment thread (the artifact's were claude.ai's): each with
 * its author and when, resolved or not; anyone resolves or reopens one, only
 * its author changes or removes it; a box to add one.
 */
export function TrackerThread({ kind, id }: { kind: TrackerKind; id: string }) {
  const { m, me, canComment, toast } = useTrackerCtx();
  const ink = INK;
  const comments = useTrackerComments(kind, id);
  const change = useTrackerComment();
  const [body, setBody] = useState('');
  const [editing, setEditing] = useState<{ id: string; body: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const run = async (c: CommentChange, ok: string) => {
    setError(null);
    try {
      await change.mutateAsync(c);
      toast(ok);
      return true;
    } catch (err) {
      setError(messageOf(err, 'That didn’t save. Check your connection and try again.'));
      return false;
    }
  };
  const list = comments.data ?? [];
  return (
    <section aria-label="Comments" data-lt-tracker-thread style={{ display: 'flex', flexDirection: 'column', gap: 8, borderTop: `1px solid ${TT.hair}`, paddingTop: 10 }}>
      <h3 className="lt-h" style={{ fontSize: 14, fontWeight: 700, color: TT.ink, margin: 0 }}>Comments{list.length ? ` (${list.length})` : ''}</h3>
      {comments.isPending ? <span style={{ fontSize: 13, color: TT.muted }}>Loading…</span> : null}
      {!comments.isPending && !list.length ? <span style={{ fontSize: 13, color: TT.muted }}>No comments yet.</span> : null}
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {list.map((c) => (
          <li key={c.id} data-lt-tracker-comment style={{ display: 'flex', flexDirection: 'column', gap: 4, padding: '8px 10px', borderRadius: 8, background: c.resolved ? TT.head : TT.surface, border: `1px solid ${TT.hair}`, opacity: c.resolved ? 0.75 : 1 }}>
            <span style={{ fontSize: 12, color: TT.muted }}>
              <b style={{ color: TT.ink }}>{c.author ? m.name(c.author) : 'Someone'}</b> · {fmt(c.createdAt)}{c.resolved ? ` · resolved${c.resolvedBy ? ` by ${m.name(c.resolvedBy)}` : ''}` : ''}
            </span>
            {editing?.id === c.id ? (
              <textarea className="lt-input" aria-label="Your comment" value={editing.body} maxLength={2000} onChange={(e) => setEditing({ id: c.id, body: e.target.value })} style={{ ...INPUT, minHeight: 60, padding: '8px 12px' }} />
            ) : (
              <span style={{ fontSize: 14, color: TT.ink, whiteSpace: 'pre-wrap' }}>{c.body}</span>
            )}
            {canComment ? (
              <span style={{ display: 'flex', gap: 12 }}>
                <Press className="lt-press lt-bare" onClick={() => void run({ id: c.id, resolved: !c.resolved }, c.resolved ? 'Reopened' : 'Resolved')} style={LINK_BTN}>{c.resolved ? 'Reopen' : 'Resolve'}</Press>
                {c.author === me ? (
                  editing?.id === c.id ? (
                    <>
                      <Press className="lt-press lt-bare" onClick={async () => { if (await run({ id: c.id, body: editing.body }, 'Saved')) setEditing(null); }} style={LINK_BTN}>Save</Press>
                      <Press className="lt-press lt-bare" onClick={() => setEditing(null)} style={LINK_BTN}>Cancel</Press>
                    </>
                  ) : (
                    <>
                      <Press className="lt-press lt-bare" onClick={() => setEditing({ id: c.id, body: c.body })} style={LINK_BTN}>Edit</Press>
                      <Press className="lt-press lt-bare" onClick={() => void run({ remove: c.id }, 'Comment removed')} style={LINK_BTN}>Remove</Press>
                    </>
                  )
                ) : null}
              </span>
            ) : null}
          </li>
        ))}
      </ul>
      {canComment ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 13, fontWeight: 600, color: TT.ink }}>Add a comment</span>
            <textarea className="lt-input" value={body} maxLength={2000} onChange={(e) => setBody(e.target.value)} style={{ ...INPUT, minHeight: 60, padding: '8px 12px' }} />
          </label>
          <Press
            className="lt-press lt-out"
            disabled={!body.trim() || change.isPending}
            onClick={async () => { if (await run({ add: { kind, id, body: body.trim() } }, 'Commented')) setBody(''); }}
            style={{ ...SMALL_BTN, alignSelf: 'flex-start', background: body.trim() ? ink : TT.surface, color: body.trim() ? '#fff' : TT.muted, borderColor: body.trim() ? ink : TT.line }}>
            Comment
          </Press>
        </div>
      ) : null}
      {error ? <HouseNote tone="danger" role="alert">{error}</HouseNote> : null}
    </section>
  );
}
