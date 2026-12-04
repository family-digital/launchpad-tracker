// Engineering's calls (docs/API.md, "Engineering"): the collector's batches, by its key
// (`eng.ingest`), and the pages' reads, staff's alone (`eng.read`). The rules are `eng.js`'s; the
// SQL `engStore.js`'s.
import express from 'express';

import {
  ENG_BATCH_LIMIT,
  ENG_BATCH_PATH,
  batchAnswer,
  costsAnswer,
  coverageAnswer,
  gapsOf,
  parseBatch,
  parseEngQuery,
  prsAnswer,
  summaryAnswer,
  todayOf,
  usageAnswer,
  velocityAnswer,
} from './eng.js';
import { modeOf } from './people.js';

/**
 * The calls, on `app`. `engStore` is `createEngStore`'s; `needs(ability)` the gate; `now` the clock; the Tracker's
 * Engineering names are `config.engNames` (server/config.js), which every Tracker's settings hold.
 */
export function mountEng(app, { config, engStore, needs, now }) {
  const reads = needs('eng.read');
  const names = config.engNames;
  if (!names) throw new Error('The settings hold no Engineering names (config.engNames).');

  // A batch: the gate first, so only the collector's body is ever read at this size.
  app.post(ENG_BATCH_PATH, needs('eng.ingest'), express.json({ limit: ENG_BATCH_LIMIT }), async (req, res) => {
    const batch = parseBatch(req.body, config);
    if (batch.error) return res.status(batch.status).json({ error: batch.error });
    res.json(batchAnswer(await engStore.saveBatch({ batch: batch.value, keyId: req.keyId })));
  });

  /** A read's question, or its refusal answered (and null). */
  const asked = (req, res) => {
    const ask = parseEngQuery(req.query, config, { today: todayOf(now(), config.engTimeZone) });
    if (ask.error) {
      res.status(400).json({ error: ask.error });
      return null;
    }
    return ask.value;
  };

  /** An answer with where its range goes past what a source's data covers (`gaps`), which a page shows as a gap, never as nothing done. */
  const withGaps = async (ask, answer) => ({ ...answer, gaps: gapsOf(await engStore.coverage(), ask) });

  app.get('/api/eng/summary', reads, async (req, res) => {
    const ask = asked(req, res);
    if (!ask) return;
    const [sums, coverage] = await Promise.all([engStore.summary(ask, names), engStore.coverage()]);
    res.json({ ...summaryAnswer({ mode: modeOf(config), ask, names, ...sums }), coverage: coverageAnswer(coverage), gaps: gapsOf(coverage, ask) });
  });

  app.get('/api/eng/costs', reads, async (req, res) => {
    const ask = asked(req, res);
    if (ask) res.json(await withGaps(ask, costsAnswer({ ask, names, ...(await engStore.costs(ask)) })));
  });

  app.get('/api/eng/velocity', reads, async (req, res) => {
    const ask = asked(req, res);
    if (ask) res.json(await withGaps(ask, velocityAnswer({ ask, ...(await engStore.velocity(ask, names)) })));
  });

  app.get('/api/eng/prs', reads, async (req, res) => {
    const ask = asked(req, res);
    if (ask) res.json(await withGaps(ask, prsAnswer({ ask, rows: await engStore.prs(ask) })));
  });

  // A tool's use (Claude Code's): sessions, tokens and their list-price equivalent, which is never a cost.
  app.get('/api/eng/usage', reads, async (req, res) => {
    const ask = asked(req, res);
    if (ask) res.json(await withGaps(ask, usageAnswer({ ask, ...(await engStore.usage(ask)) })));
  });
}
