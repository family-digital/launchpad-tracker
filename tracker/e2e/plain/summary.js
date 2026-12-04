#!/usr/bin/env node
// The done-state checks' results (Playwright's JSON report, test-results/done-state.json) as Markdown, for a CI run's
// summary: each check, whether it holds, and for one that doesn't the first lines of why.
//
//   node e2e/plain/summary.js test-results/done-state.json >> "$GITHUB_STEP_SUMMARY"
import { readFileSync } from 'node:fs';

const file = process.argv[2] ?? 'test-results/done-state.json';
let report;
try {
  report = JSON.parse(readFileSync(file, 'utf8'));
} catch (err) {
  console.log(`### The done state of a plain install\n\nNo report at \`${file}\`: the checks did not run (${err.message}).\n`);
  process.exit(0);
}

/** Every check in the report, in order: its title, how it ended, and why when it failed. */
function checks(suite) {
  const found = [];
  for (const spec of suite.specs ?? []) {
    for (const t of spec.tests) {
      const last = t.results.at(-1) ?? { status: 'skipped' };
      found.push({ title: spec.title, status: last.status, why: last.error?.message ?? '' });
    }
  }
  for (const inner of suite.suites ?? []) found.push(...checks(inner));
  return found;
}

const plain = (text) => text.replace(/\u001b\[[0-9;]*m/g, '');
const all = (report.suites ?? []).flatMap(checks);
const held = all.filter((c) => c.status === 'passed').length;
const out = ['### The done state of a plain install (`tracker/e2e/plain`)', '', `**${held}** of ${all.length} checks hold.`, '', '| Check | |', '|---|---|'];
for (const c of all) out.push(`| ${c.title} | ${c.status === 'passed' ? 'holds' : c.status === 'skipped' ? 'skipped' : '**not yet**'} |`);
const failing = all.filter((c) => c.status !== 'passed' && c.status !== 'skipped');
if (failing.length) {
  out.push('', '#### Why each is not there yet', '');
  for (const c of failing) {
    const lines = plain(c.why).split('\n').map((l) => l.trimEnd()).filter(Boolean).slice(0, 12);
    out.push(`**${c.title}**`, '', '```text', ...lines, '```', '');
  }
}
console.log(out.join('\n'));
