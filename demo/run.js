#!/usr/bin/env node
/**
 * demo/run-demo.js
 * Runs all demo samples and diffs through the code reviewer.
 * Produces terminal output + saves MD + JSON reports to ./reviews/demo/
 *
 * Usage:
 *   node demo/run-demo.js            # all demos, terminal output
 *   node demo/run-demo.js --fast     # skip pauses between reviews
 *   node demo/run-demo.js --md       # also save markdown reports
 *   node demo/run-demo.js --filter bad   # only run 'bad' samples
 */

import { readFileSync } from 'fs';
import { resolve, join } from 'path';
import { runReview }          from '../src/analyzers/review-engine.js';
import { renderTerminal }     from '../src/reporters/terminal-reporter.js';
import { writeJsonReport }    from '../src/reporters/json-reporter.js';
import { writeMarkdownReport } from '../src/reporters/markdown-reporter.js';

const args    = process.argv.slice(2);
const fast    = args.includes('--fast');
const saveMd  = args.includes('--md');
const filter  = args.find(a => a.startsWith('--filter'))?.split('=')[1]
             ?? args[args.indexOf('--filter') + 1];

const DEMOS = [
  // ── Source file samples ────────────────────────────────────────────────────
  {
    label:    '1 — BAD C# handler (blocker + majors)',
    filePath: 'demo/samples/PolicyRenewalHandler.bad.cs',
    mode:     'review',
    expect:   'REQUEST_CHANGES with BLOCKERs',
  },
  {
    label:    '2 — GOOD C# handler (clean)',
    filePath: 'demo/samples/PolicyRenewalHandler.good.cs',
    mode:     'review',
    expect:   'APPROVE',
  },
  {
    label:    '3 — BAD TypeScript service (blocker + majors)',
    filePath: 'demo/samples/quoteService.bad.ts',
    mode:     'review',
    expect:   'REQUEST_CHANGES with BLOCKERs',
  },
  {
    label:    '4 — GOOD TypeScript service (clean)',
    filePath: 'demo/samples/quoteService.good.ts',
    mode:     'review',
    expect:   'APPROVE',
  },
  {
    label:    '5 — Mixed Python script (majors, no blockers)',
    filePath: 'demo/samples/claims_processor.bad.py',
    mode:     'review',
    expect:   'REQUEST_CHANGES',
  },
  // ── Git diff reviews ───────────────────────────────────────────────────────
  {
    label:    '6 — DIFF: security blocker (credential committed)',
    diff:     'demo/diffs/01-security-blocker.diff',
    mode:     'review',
    expect:   'REQUEST_CHANGES with BLOCKERs',
  },
  {
    label:    '7 — DIFF: clean refactor + tests added',
    diff:     'demo/diffs/02-clean-refactor.diff',
    mode:     'review',
    expect:   'APPROVE',
  },
  {
    label:    '8 — DIFF: TS mixed quality PR',
    diff:     'demo/diffs/03-ts-mixed-quality.diff',
    mode:     'review',
    expect:   'REQUEST_CHANGES',
  },
];

const filtered = filter
  ? DEMOS.filter(d => d.label.toLowerCase().includes(filter.toLowerCase()))
  : DEMOS;

const RESET  = '\x1b[0m';
const BOLD   = '\x1b[1m';
const CYAN   = '\x1b[36m';
const YELLOW = '\x1b[33m';
const DIM    = '\x1b[2m';

function banner(label, expect) {
  const line = '═'.repeat(72);
  console.log(`\n${CYAN}${BOLD}╔${line}╗`);
  console.log(`║  DEMO: ${label.padEnd(63)}║`);
  console.log(`║  Expected: ${expect.padEnd(59)}║`);
  console.log(`╚${line}╝${RESET}\n`);
}

async function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function main() {
  console.log(`\n${BOLD}${CYAN}code-reviewer — Demo Run${RESET}`);
  console.log(`${DIM}Running ${filtered.length} of ${DEMOS.length} demo(s)${RESET}\n`);

  const results = [];

  for (const demo of filtered) {
    banner(demo.label, demo.expect);

    const input = { mode: demo.mode };

    if (demo.filePath) {
      input.filePath    = resolve(demo.filePath);
      input.contextDir  = resolve('.');
    } else if (demo.diff) {
      input.diff       = readFileSync(resolve(demo.diff), 'utf8');
      input.filePath   = demo.diff;
      input.contextDir = resolve('.');
    }

    try {
      process.stdout.write('⏳ Reviewing...\r');
      const result = await runReview(input);

      renderTerminal(result);

      writeJsonReport(result);
      if (saveMd) writeMarkdownReport(result);

      const rec = result.aiReview.mergeRecommendation ?? '?';
      const blockers = result.allFindings.filter(f => f.severity === 'BLOCKER').length;
      const majors   = result.allFindings.filter(f => f.severity === 'MAJOR').length;
      results.push({ label: demo.label, rec, blockers, majors, ok: true });
    } catch (err) {
      console.error(`\n❌ Demo failed: ${err.message}`);
      results.push({ label: demo.label, rec: 'ERROR', blockers: 0, majors: 0, ok: false });
    }

    if (!fast && demo !== filtered[filtered.length - 1]) {
      console.log(`\n${YELLOW}Press Enter for next demo (or wait 3s)...${RESET}`);
      await sleep(3000);
    }
  }

  // Summary table
  console.log(`\n${BOLD}${CYAN}═══ Demo Run Summary ════════════════════════════════════════════════${RESET}`);
  console.log(`${'Demo'.padEnd(45)} ${'Rec'.padEnd(18)} ${'BLOCK'.padEnd(6)} ${'MAJOR'.padEnd(6)}`);
  console.log('─'.repeat(78));
  for (const r of results) {
    const recColor = r.rec === 'APPROVE' ? '\x1b[32m'
                   : r.rec === 'REQUEST_CHANGES' ? '\x1b[31m'
                   : '\x1b[33m';
    console.log(
      `${r.label.slice(0, 44).padEnd(45)} ${recColor}${r.rec.padEnd(18)}${RESET} ${String(r.blockers).padEnd(6)} ${String(r.majors).padEnd(6)}`
    );
  }
  console.log('─'.repeat(78));
  console.log(`\nReports saved to: ${resolve('./reviews/')}\n`);
}

main().catch(e => { console.error(e); process.exit(1); });