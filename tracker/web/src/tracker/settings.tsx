import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode } from 'react';

import { ApiError } from '../api/client.ts';
import { useSaveProject } from '../api/session.ts';
import type { ProjectSettings } from '../api/types.ts';
import { messageOf } from '../lib/format.ts';
import { SETTINGS_LIMITS, settingsDraftOf, settingsFieldsOf, type DatedRow, type HoldRow, type SettingsDraft, type TargetRow } from '../lib/project-settings.ts';
import { fmt } from '../lib/tracker.ts';
import { keepTabInside } from '../ui/focus.ts';
import { FONT, HouseNote, OverPage, Press, useDialogFrame } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { capital } from '../lib/words.ts';
import { useShownModules } from './modules.ts';
import { INK, TT } from './theme.ts';
import { LINK_BTN, SMALL_BTN, useTrackerCtx } from './ui.tsx';

const INPUT: CSSProperties = { minHeight: 40, borderRadius: 8, border: `1px solid ${TT.line}`, padding: '0 12px', fontFamily: FONT.sans, fontSize: 14, color: TT.ink, background: TT.surface, width: '100%', boxSizing: 'border-box' };
const HINT: CSSProperties = { fontSize: 12, color: TT.muted };

/** A labelled text or date field, with a line under it. */
function Field({ label, value, onChange, kind = 'text', max, wide = false, hint, placeholder }: {
  label: string; value: string; onChange: (v: string) => void; kind?: 'text' | 'date'; max?: number; wide?: boolean; hint?: string; placeholder?: string;
}) {
  const id = useId();
  const hintId = useId();
  // The hint is outside the label, so it is said as the field's description, never as part of its name.
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0, gridColumn: wide ? '1 / -1' : undefined }}>
      <label htmlFor={id} style={{ fontSize: 13, fontWeight: 600, color: TT.ink }}>{label}</label>
      <input id={id} className="lt-input" type={kind} value={value} maxLength={max} placeholder={placeholder} aria-describedby={hint ? hintId : undefined} onChange={(e) => onChange(e.target.value)} style={INPUT} />
      {hint ? <span id={hintId} style={HINT}>{hint}</span> : null}
    </div>
  );
}

/** One list of the settings (the holds, the plan's dates, a module's): its rows, each with Remove, and + Add. */
function Rows<R>({ title, hint, rows, onRows, max, empty, add, row }: {
  title: string; hint: string; rows: R[]; onRows: (rows: R[]) => void; max: number; empty: R; add: string; row: (r: R, i: number, set: (r: R) => void, remove: () => void) => ReactNode;
}) {
  const id = useId();
  return (
    <fieldset aria-describedby={id} style={{ gridColumn: '1 / -1', border: `1px solid ${TT.hair}`, borderRadius: 8, padding: '10px 12px', margin: 0, display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <legend style={{ fontSize: 13, fontWeight: 700, color: TT.ink, padding: '0 4px' }}>{title}</legend>
      <span id={id} style={HINT}>{hint}</span>
      {rows.map((r, i) => row(r, i, (next) => onRows(rows.map((x, j) => (j === i ? next : x))), () => onRows(rows.filter((_, j) => j !== i))))}
      {rows.length < max ? <Press className="lt-press lt-bare" onClick={() => onRows([...rows, { ...empty }])} style={{ ...LINK_BTN, alignSelf: 'flex-start' }}>{add}</Press> : null}
    </fieldset>
  );
}

/**
 * The project's settings (`project.change`, an admin's): its name, summary,
 * client and whose plan it is, week 1 and the pace's first day, the holds, the
 * plan's dates, each text setting a module here adds, after the field it names, and each list of dates
 * one adds, after the plan's dates. Saved whole from the version it was opened at: a
 * change since (409) shows the settings as they are now, with "Someone changed
 * these; here they are now", for the change to be made again on them.
 */
export function ProjectSettingsDialog({ onClose }: { onClose: () => void }) {
  const { project, toast } = useTrackerCtx();
  // The settings the modules here add: their text settings and their lists of dates.
  const modules = useShownModules();
  const added = modules.flatMap((m) => m.settings ?? []);
  const lists = modules.flatMap((m) => m.lists ?? []);
  const [base, setBase] = useState<ProjectSettings>(project);
  const [draft, setDraft] = useState<SettingsDraft>(() => settingsDraftOf(project, added, lists));
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);
  const save = useSaveProject();
  const titleId = useId();
  const dialog = useRef<HTMLDivElement>(null);
  const returnTo = useRef<HTMLElement | null>(document.activeElement as HTMLElement | null);
  useEffect(() => {
    dialog.current?.querySelector<HTMLElement>('input, button')?.focus();
    const back = returnTo.current;
    return () => { if (back?.isConnected) back.focus(); };
  }, []);

  const set = <K extends keyof SettingsDraft>(k: K) => (v: SettingsDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));

  const submit = async () => {
    setError(null);
    const made = settingsFieldsOf(draft, added, lists);
    if ('error' in made) return setError(made.error);
    try {
      // The project's words aren't in this dialog: they go back as they were read, so a save keeps them.
      await save.mutateAsync({ fields: { ...made.fields, ...(base.words ? { words: base.words } : {}) }, ifVersion: base.version });
      toast('Saved the project’s settings');
      onClose();
    } catch (err) {
      const now = err instanceof ApiError && err.status === 409 ? (err.body as { project?: ProjectSettings } | null)?.project : null;
      if (now) {
        setBase(now);
        setDraft(settingsDraftOf(now, added, lists));
        setConflict(true);
      } else setError(messageOf(err, 'That didn’t save. Check your connection and try again.'));
    }
  };

  const L = SETTINGS_LIMITS;
  // The modules' text settings after the field each names, and any that names one of them after it.
  const more = (after: string): ReactNode[] =>
    added.filter((a) => a.after === after).flatMap((a) => [
      <Field key={a.key} wide={a.wide} label={a.label} value={draft.added[a.key] ?? ''} onChange={(v) => setDraft((d) => ({ ...d, added: { ...d.added, [a.key]: v } }))} max={a.max} hint={a.hint} placeholder={a.placeholder} />,
      ...more(a.key),
    ]);
  const frame = useDialogFrame(760);
  return (
    <OverPage>
      <div data-lt-backdrop onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} style={frame.shade}>
        <div
          ref={dialog}
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          data-lt-project-settings
          onKeyDown={(e) => { if (e.key === 'Escape') onClose(); else keepTabInside(e, e.currentTarget); }}
          style={{ ...frame.box, background: TT.surface, gap: 14 }}>
          <h2 id={titleId} className="lt-h" style={{ fontSize: 18, fontWeight: 700, color: TT.ink, margin: 0 }}>Project settings</h2>
          <span style={HINT}>What every chart and state on the Tracker is measured against, and the words it names the plan and the client with.</span>
          {conflict ? <HouseNote tone="warning" role="alert">Someone changed these; here they are now. Make your change again on them, then save.</HouseNote> : null}
          <form onSubmit={(e) => { e.preventDefault(); void submit(); }} noValidate style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(220px, 100%), 1fr))', gap: 12 }}>
            <Field label="The project’s name" value={draft.name} onChange={set('name')} max={L.name} placeholder="e.g. Northwind booking" />
            {more('name')}
            <Field label="The client" value={draft.client} onChange={set('client')} max={L.client} hint="Who the work is for: “Waiting on …”, “Late from …”." />
            {more('client')}
            <Field wide label="Summary" value={draft.summary} onChange={set('summary')} max={L.summary} hint="A line beside the Tracker’s title." />
            {more('summary')}
            <Field label="Whose plan it is" value={draft.planOwner} onChange={set('planOwner')} max={L.planOwner} hint="“Sam” says “Sam’s plan”; left empty, “the plan”." />
            {more('planOwner')}
            <Field label="Week 1 starts" kind="date" value={draft.start} onChange={set('start')} hint="Its Monday. Left empty, the week of the earliest dated item." />
            {more('start')}
            <Field label="The pace counts finishes from" kind="date" value={draft.paceFrom} onChange={set('paceFrom')} hint="Left empty, week 1." />
            {more('paceFrom')}
              <Rows<HoldRow>
                title="Weeks on hold"
                hint="Weeks that aren’t plan weeks (a holiday): a week whose Monday falls in one isn’t counted, and the estimate skips them."
                rows={draft.holds}
                onRows={set('holds')}
                max={L.holds}
                empty={{ from: '', to: '', label: '' }}
                add="+ Add a hold"
                row={(h, i, setRow, remove) => (
                  <RowGrid key={i} columns="minmax(130px,1fr) minmax(130px,1fr) minmax(0,2fr) auto" onRemove={remove} what={`hold ${i + 1}`}>
                    <input className="lt-input" type="date" aria-label={`Hold ${i + 1} starts`} value={h.from} onChange={(e) => setRow({ ...h, from: e.target.value })} style={INPUT} />
                    <input className="lt-input" type="date" aria-label={`Hold ${i + 1} ends`} value={h.to} onChange={(e) => setRow({ ...h, to: e.target.value })} style={INPUT} />
                    <input className="lt-input" aria-label={`Hold ${i + 1}’s name`} placeholder="e.g. Holiday hold" maxLength={L.label} value={h.label} onChange={(e) => setRow({ ...h, label: e.target.value })} style={INPUT} />
                  </RowGrid>
                )}
              />
              <Rows<TargetRow>
                title="The plan’s dates"
                hint="What the team aims for and is measured against (behind target past one). A major one is named on the band, the chart and the road."
                rows={draft.targets}
                onRows={set('targets')}
                max={L.targets}
                empty={{ date: '', label: '', short: '', major: true }}
                add="+ Add a date of the plan’s"
                row={(t, i, setRow, remove) => (
                  <RowGrid key={i} columns="minmax(130px,1fr) minmax(0,2fr) minmax(0,1fr) auto auto" onRemove={remove} what={`the plan’s date ${i + 1}`}>
                    <input className="lt-input" type="date" aria-label={`The plan’s date ${i + 1}`} value={t.date} onChange={(e) => setRow({ ...t, date: e.target.value })} style={INPUT} />
                    <input className="lt-input" aria-label={`The plan’s date ${i + 1}: its name`} placeholder="e.g. First school" maxLength={L.label} value={t.label} onChange={(e) => setRow({ ...t, label: e.target.value })} style={INPUT} />
                    <input className="lt-input" aria-label={`The plan’s date ${i + 1}: its short name`} placeholder={t.date ? fmt(t.date) : 'e.g. Dec 1'} maxLength={L.short} value={t.short} onChange={(e) => setRow({ ...t, short: e.target.value })} style={INPUT} />
                    <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 13, color: TT.ink, whiteSpace: 'nowrap' }}>
                      <input type="checkbox" checked={t.major} onChange={(e) => setRow({ ...t, major: e.target.checked })} />
                      Major
                    </label>
                  </RowGrid>
                )}
              />
              {lists.map((l) => (
                <Rows<DatedRow>
                  key={l.key}
                  title={l.title}
                  hint={l.hint}
                  rows={draft.lists[l.key] ?? []}
                  onRows={(rows) => setDraft((d) => ({ ...d, lists: { ...d.lists, [l.key]: rows } }))}
                  max={l.max}
                  empty={{ date: '', label: '', short: '' }}
                  add={l.add}
                  row={(c, i, setRow, remove) => (
                    <RowGrid key={i} columns="minmax(130px,1fr) minmax(0,2fr) minmax(0,1fr) auto" onRemove={remove} what={`${l.one} ${i + 1}`}>
                      <input className="lt-input" type="date" aria-label={`${capital(l.one)} ${i + 1}`} value={c.date} onChange={(e) => setRow({ ...c, date: e.target.value })} style={INPUT} />
                      <input className="lt-input" aria-label={`${capital(l.one)} ${i + 1}: its name`} placeholder={l.placeholders.label} maxLength={L.label} value={c.label} onChange={(e) => setRow({ ...c, label: e.target.value })} style={INPUT} />
                      <input className="lt-input" aria-label={`${capital(l.one)} ${i + 1}: its short name`} placeholder={l.placeholders.short} maxLength={L.short} value={c.short} onChange={(e) => setRow({ ...c, short: e.target.value })} style={INPUT} />
                    </RowGrid>
                  )}
                />
              ))}
            <button type="submit" hidden aria-hidden tabIndex={-1} />
          </form>
          {error ? <HouseNote tone="danger" role="alert">{error}</HouseNote> : null}
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <Press className="lt-press lt-primary" disabled={save.isPending} aria-busy={save.isPending} onClick={() => void submit()} style={{ ...SMALL_BTN, height: 36, background: INK, borderColor: INK, color: '#fff' }}>Save</Press>
            <Press className="lt-press lt-out" onClick={onClose} style={{ ...SMALL_BTN, height: 36 }}>Cancel</Press>
          </div>
        </div>
      </div>
    </OverPage>
  );
}

/** One row of a list: its fields side by side, and Remove; on a phone, one field under another. */
function RowGrid({ columns, onRemove, what, children }: { columns: string; onRemove: () => void; what: string; children: ReactNode }) {
  const phone = usePhone();
  return (
    <div style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0,1fr)' : columns, gap: 8, alignItems: 'center', ...(phone ? { justifyItems: 'stretch', paddingTop: 8, borderTop: `1px solid ${TT.hair}` } : {}) }}>
      {children}
      <Press className="lt-press lt-bare" aria-label={`Remove ${what}`} onClick={onRemove} style={phone ? { ...LINK_BTN, justifySelf: 'start', minHeight: 40 } : LINK_BTN}>Remove</Press>
    </div>
  );
}
