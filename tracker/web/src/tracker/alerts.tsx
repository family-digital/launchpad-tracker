import type { MouseEvent } from 'react';

import { useAlerts } from '../api/alerts.ts';
import type { AlertKind, TrackerAlert } from '../api/types.ts';
import { fmt, type Tone } from '../lib/tracker.ts';
import { navigate } from '../nav.ts';
import { FONT } from '../ui/house.tsx';
import { usePhone } from '../ui/use-wide.ts';
import { TT } from './theme.ts';
import { Empty, Foot, Head, Pill, TCARD, useTrackerCtx } from './ui.tsx';

/** Each kind's pill: its tone and its word. */
const KIND: Readonly<Record<AlertKind, readonly [Tone, string]>> = {
  missed: ['bad', 'Missed'],
  'due-soon': ['warn', 'Due soon'],
  late: ['bad', 'Late'],
  behind: ['warn', 'Behind'],
  quiet: ['mute', 'Gone quiet'],
  agent: ['info', 'From the agent'],
};

/**
 * Alerts (docs/API.md, "Alerts"): what the daily rules or the agent found
 * isn't right, open ones first, each a link to its item; under them, what was
 * resolved this week. Beside the heading, when the rules last ran and whether
 * the project's Slack channel hears them.
 */
export function TrackerAlerts() {
  const q = useAlerts();
  const { m } = useTrackerCtx();
  const quiet = m.cal.parts.map((p) => p.quiet?.alerts ?? '').join('');
  const data = q.data;
  const open = data?.alerts.filter((a) => !a.resolvedAt) ?? [];
  const resolved = data?.alerts.filter((a) => a.resolvedAt) ?? [];
  const checked = data?.sweptAt ? `Checked ${fmt(data.sweptAt)}` : 'Not checked yet';
  return (
    <section aria-labelledby="lt-tracker-alerts" data-lt-tracker-section="alerts">
      <Head id="lt-tracker-alerts" title="Alerts" aside={data ? <Foot>{checked} · {data.slack ? 'sent to Slack' : 'no Slack channel set'}</Foot> : null} />
      <div style={{ ...TCARD, padding: '4px 16px' }}>
        {q.isError && !data ? (
          <p role="alert" style={{ margin: '10px 0', fontSize: 13, color: TT.bad }}>The alerts couldn’t be read. They’ll be read again in a moment.</p>
        ) : !data ? (
          <p style={{ margin: '10px 0', fontSize: 13, color: TT.muted }}>Reading the alerts…</p>
        ) : !open.length ? (
          <Empty title="No alerts" body={`Nothing is ${quiet}behind or gone quiet. The checks run each morning${data.slack ? ', and anything they find goes to Slack too' : ''}.`} />
        ) : (
          <ul data-lt-alerts-open style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {open.map((a, i) => <AlertRow key={a.id} a={a} first={i === 0} />)}
          </ul>
        )}
        {resolved.length ? (
          <details data-lt-alerts-resolved style={{ borderTop: `1px solid ${TT.hair}`, padding: '8px 0' }}>
            <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 600, color: TT.muted }}>Resolved this week ({resolved.length})</summary>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {resolved.map((a, i) => <AlertRow key={a.id} a={a} first={i === 0} />)}
            </ul>
          </details>
        ) : null}
      </div>
    </section>
  );
}

/** A link opens its item in this page, as the Tracker's own addresses do; a modified press is the browser's (a new tab). */
const follow = (href: string) => (e: MouseEvent<HTMLAnchorElement>) => {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  navigate(href);
};

function AlertRow({ a, first }: { a: TrackerAlert; first: boolean }) {
  const [tone, word] = KIND[a.kind];
  const done = Boolean(a.resolvedAt);
  // On a phone the kind and the day sit over the words, which take the row's whole width.
  const phone = usePhone();
  return (
    <li data-lt-alert={a.id} data-lt-alert-kind={a.kind} style={{ display: 'grid', gridTemplateColumns: phone ? 'minmax(0,1fr) auto' : '112px minmax(0,1fr) 64px', gap: phone ? '4px 10px' : 10, alignItems: 'baseline', padding: phone ? '10px 0' : '8px 0', borderTop: first ? undefined : `1px solid ${TT.hair}` }}>
      <span style={{ minWidth: 0 }}><Pill tone={done ? 'mute' : tone}>{word}</Pill></span>
      <span style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 2, ...(phone ? { gridRow: 2, gridColumn: '1 / -1' } : {}) }}>
        <a href={a.href} onClick={follow(a.href)} style={{ fontSize: 14, color: done ? TT.muted : TT.ink, textDecoration: 'underline', textUnderlineOffset: 2, overflowWrap: 'anywhere' }}>
          {a.words}
        </a>
        {!done && a.sendError ? <span style={{ fontSize: 12, color: TT.muted }}>Not in Slack yet: {a.sendError} It’s tried again at the next check.</span> : null}
      </span>
      <span style={{ fontFamily: FONT.clock, fontSize: 13, color: TT.muted, textAlign: 'right', ...(phone ? { gridRow: 1, gridColumn: 2 } : {}) }} title={done ? `Resolved ${fmt(a.resolvedAt)}` : `Raised ${fmt(a.raisedAt)}`}>
        {fmt(done ? a.resolvedAt : a.raisedAt)}
      </span>
    </li>
  );
}
