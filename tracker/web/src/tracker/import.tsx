import { useId, useRef, useState } from 'react';

import { useImportTracker, type TrackerImported } from '../api/tracker.ts';
import { messageOf } from '../lib/format.ts';
import { REPLACES, exportSummary, holdsData, importKinds, importedSentence, leftEmptySentence, matchPeople, parseArtifactExport, peopleMap, type ArtifactExport } from '../lib/tracker-import.ts';
import { keepTabInside } from '../ui/focus.ts';
import { ConfirmDialog, HouseNote, OverPage, Press, useDialogFrame } from '../ui/house.tsx';
import { SelectField } from '../ui/select-field.tsx';
import { MODULE_COLLECTIONS } from './modules.ts';
import { INK, TT } from './theme.ts';
import { Empty, Foot, SMALL_BTN, TCARD, useTrackerCtx } from './ui.tsx';

/**
 * Import from the artifact: an admin (`tracker.import`) picks one of the artifact's daily copies; it is read
 * and checked in the browser, its people are matched to the Tracker's team by first name (each a picker,
 * "No one" leaving that person's tasks unowned), and it is sent once confirmed. A Tracker that holds anything is
 * replaced, asked first. What came in, and every link left empty, is said in words. `place` is where it is drawn:
 * the Tracker's empty state, or the foot of Overall beside Removed.
 */
export function TrackerImport({ place }: { place: 'empty' | 'foot' }) {
  const { may, m, modules } = useTrackerCtx();
  const [open, setOpen] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const kinds = importKinds(modules.flatMap((x) => x.imports ?? []));
  // The empty state's import stays while its dialog is open: the import itself fills the Tracker.
  if (!may('tracker.import') || (place === 'empty' && holdsData(m.all, kinds) && !open)) return null;
  const button = <Press ref={opener} className="lt-press lt-out" aria-haspopup="dialog" onClick={() => setOpen(true)} style={SMALL_BTN}>Import from the artifact</Press>;
  return (
    <>
      {place === 'empty' && holdsData(m.all, kinds) ? null : place === 'empty' ? (
        <section aria-label="Import" data-lt-tracker-section="import-empty" style={TCARD}>
          <Empty title="Nothing here yet: import the artifact’s latest copy" body="The artifact’s daily copies are one file a weekday, named for its day (YYYY-MM-DD.json)." />
          {button}
        </section>
      ) : (
        <div data-lt-tracker-section="import" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          {button}
          <Foot>Replace the Tracker with one of the artifact’s daily copies.</Foot>
        </div>
      )}
      {open ? <ImportDialog onClose={() => { setOpen(false); if (opener.current?.isConnected) opener.current.focus(); }} /> : null}
    </>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const { m, me, toast, modules } = useTrackerCtx();
  // The kinds an import brings in: the plan's and the shown modules'.
  const kinds = importKinds(modules.flatMap((x) => x.imports ?? []));
  const ink = INK;
  const titleId = useId();
  const imp = useImportTracker();
  const [file, setFile] = useState<{ name: string; ex: ArtifactExport } | null>(null);
  const [matches, setMatches] = useState<{ key: string; name: string; userId: string | null }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<HTMLElement | null>(null);
  const [done, setDone] = useState<TrackerImported | null>(null);
  const replacing = holdsData(m.all, kinds);

  const choose = async (f: File | undefined) => {
    setError(null);
    setFile(null);
    if (!f) return;
    const parsed = parseArtifactExport(await f.text(), [...kinds.flatMap((k) => k.collections), ...MODULE_COLLECTIONS]);
    if ('error' in parsed) return setError(parsed.error);
    setFile({ name: f.name, ex: parsed.value });
    setMatches(matchPeople(parsed.value, m.people, me));
  };
  const send = async () => {
    setAsking(null);
    if (!file) return;
    setError(null);
    try {
      const answer = await imp.mutateAsync({ ...file.ex, people: peopleMap(matches), replace: replacing });
      setDone(answer);
      toast(importedSentence(answer.imported, kinds));
    } catch (err) {
      setError(messageOf(err, 'That didn’t import. Check your connection and try again.'));
    }
  };
  const teamOptions = [{ value: null as string | null, label: 'No one' }, ...m.people.map((p) => ({ value: p.id as string | null, label: p.name }))];

  const frame = useDialogFrame(600);
  return (
    <OverPage>
      <div data-lt-backdrop onClick={(e) => { if (e.target === e.currentTarget) onClose(); }} style={frame.shade}>
        <div role="dialog" aria-modal="true" aria-labelledby={titleId} data-lt-tracker-import onKeyDown={(e) => { if (e.key === 'Escape') onClose(); else keepTabInside(e, e.currentTarget); }} style={{ ...frame.box, background: TT.surface, gap: 14 }}>
          <h2 id={titleId} className="lt-h" style={{ fontSize: 18, fontWeight: 700, color: TT.ink, margin: 0 }}>Import from the artifact</h2>
          {done ? (
            <>
              <HouseNote tone="accent">{importedSentence(done.imported, kinds)}</HouseNote>
              {done.leftEmpty.length ? (
                <div data-lt-left-empty style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  <b style={{ fontSize: 14 }}>Left empty</b>
                  <ul style={{ margin: 0, paddingLeft: 18 }}>{done.leftEmpty.map((l, i) => <li key={i} style={{ fontSize: 13, color: TT.ink }}>{leftEmptySentence(l, kinds)}</li>)}</ul>
                </div>
              ) : <Foot>Every link came in.</Foot>}
              <Press className="lt-press lt-out" onClick={onClose} style={{ ...SMALL_BTN, alignSelf: 'flex-start' }}>Done</Press>
            </>
          ) : (
            <>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 600, color: TT.ink }}>The artifact’s daily copy (.json)</span>
                <input type="file" accept="application/json,.json" onChange={(e) => void choose(e.target.files?.[0])} />
                <span style={{ fontSize: 13, color: TT.muted }}>A YYYY-MM-DD.json daily copy, read here before anything is sent.</span>
              </label>
              {file ? (
                <>
                  <Foot>{file.name}: {exportSummary(file.ex, kinds)}.</Foot>
                  {matches.length ? (
                    <fieldset data-lt-import-people style={{ border: `1px solid ${TT.hair}`, borderRadius: 8, padding: '10px 12px', margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
                      <legend style={{ fontSize: 13, fontWeight: 700, color: TT.ink, padding: '0 4px' }}>The artifact’s people, as the Tracker’s team</legend>
                      {matches.map((p, i) => (
                        <div key={p.key} style={{ display: 'grid', gridTemplateColumns: 'minmax(100px, 160px) minmax(0, 1fr)', gap: 10, alignItems: 'center' }}>
                          <span style={{ fontSize: 14, color: TT.ink }}>{p.name}</span>
                          <SelectField<string | null> name={`${p.name} is`} value={p.userId} options={teamOptions} onChange={(v) => setMatches(matches.map((x, j) => (j === i ? { ...x, userId: v } : x)))} />
                        </div>
                      ))}
                      <Foot>Someone left on No one isn’t sent: their tasks come in with no owner.</Foot>
                    </fieldset>
                  ) : null}
                  {replacing ? <HouseNote tone="warning">{REPLACES}</HouseNote> : null}
                </>
              ) : null}
              {error ? <HouseNote tone="danger" role="alert">{error}</HouseNote> : null}
              <span style={{ display: 'flex', gap: 8 }}>
                <Press
                  className="lt-press lt-primary"
                  disabled={!file || imp.isPending}
                  aria-busy={imp.isPending}
                  aria-haspopup={replacing ? 'dialog' : undefined}
                  onClick={(e) => (replacing ? setAsking(e.currentTarget) : void send())}
                  style={{ ...SMALL_BTN, height: 36, background: file ? ink : TT.surface, color: file ? '#fff' : TT.muted, borderColor: file ? ink : TT.line }}>
                  Import
                </Press>
                <Press className="lt-press lt-out" onClick={onClose} style={{ ...SMALL_BTN, height: 36 }}>Cancel</Press>
              </span>
            </>
          )}
          {asking ? (
            <ConfirmDialog title="Replace the Tracker?" says={REPLACES} confirm="Replace and import" destructive returnTo={asking} onCancel={() => setAsking(null)} onConfirm={() => void send()} />
          ) : null}
        </div>
      </div>
    </OverPage>
  );
}
