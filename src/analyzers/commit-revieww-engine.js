/**
 * commit-review-engine.js
 * Orchestrates a full commit review: parse → triage → parallel AI → aggregate.
 *
 * This is the entry point for `codeval review --diff` when the diff spans
 * multiple files. Single-file reviews still use review-engine.js directly.
 *
 * Pipeline:
 *   1. Parse diff into FileDiff[]          (diff-parser.js)
 *   2. Partition into reviewable/skipped   (diff-parser.js)
 *   3. Triage — score and prioritise       (triage.js)
 *   4. Run parallel AI + static reviews    (scheduler.js)
 *   5. Aggregate into CommitReviewResult   (aggregator.js)
 *   6. Render                              (commit-reporter.js)
 */

import { parseDiff, partitionFiles } from './diff-parser.js';
import { triageFiles }               from './triage.js';
import { runParallel }               from './scheduler.js';
import { aggregate }                 from './aggregator.js';
import { createProgress, STEPS }     from '../utils/progress.js';
import { config }                    from '../config.js';

/**
 * @param {string}   rawDiff
 * @param {object}   opts
 * @param {number}   [opts.concurrency]          — override provider default
 * @param {number}   [opts.staticOnlyThreshold]  — risk score below which = no AI call
 * @param {number}   [opts.maxAiFiles]           — hard cap on AI-reviewed files
 * @param {function} [opts.onFileResult]         — streaming callback per file
 * @returns {Promise<CommitReviewResult>}
 */
export async function runCommitReview(rawDiff, opts = {}) {
  const t0       = Date.now();
  const progress = createProgress({ provider: config.ai.provider, model: config.ai.model });

  // ── 1. Parse ───────────────────────────────────────────────────────────────
  progress.step({ id: 'parse', label: 'Parsing diff' });
  const allFiles = parseDiff(rawDiff);

  if (!allFiles.length) {
    progress.fail('No files found in diff.');
    throw new Error('Empty or unparseable diff.');
  }

  // ── 2. Partition ───────────────────────────────────────────────────────────
  const { reviewable, skipped } = partitionFiles(allFiles);

  process.stderr.write(
    `\x1b[2m  ${allFiles.length} files in diff · ` +
    `${reviewable.length} reviewable · ` +
    `${skipped.length} skipped\x1b[0m\n`
  );

  // ── 3. Triage ──────────────────────────────────────────────────────────────
  progress.step({ id: 'triage', label: 'Triaging files by risk' });

  const triaged = triageFiles(reviewable, {
    staticOnlyThreshold: opts.staticOnlyThreshold ?? 40,
    maxAiFiles:          opts.maxAiFiles          ?? 20,
  });

  const aiCount     = triaged.filter(t => t.strategy === 'full-ai').length;
  const staticCount = triaged.filter(t => t.strategy !== 'full-ai').length;
  const critCount   = triaged.filter(t => t.priority === 'CRITICAL').length;

  process.stderr.write(
    `\x1b[2m  Triage: ${critCount} CRITICAL · ${aiCount} AI reviews · ` +
    `${staticCount} static-only\x1b[0m\n`
  );

  // Print triage table to stderr so the user sees priority order before waiting
  printTriageTable(triaged);

  // ── 4. Parallel review ─────────────────────────────────────────────────────
  progress.step({ id: 'api', label: `Reviewing ${aiCount} files in parallel` });

  let completedAi = 0;

  const chunkResults = await runParallel(triaged, {
    concurrency: opts.concurrency,
    onResult:    opts.onFileResult,
    onProgress:  (done, total) => {
      completedAi = done;
      const pct = Math.round((done / total) * 100);
      process.stderr.write(
        `\r\x1b[2K\x1b[36m⠿\x1b[0m Reviewing files... \x1b[2m${done}/${total} (${pct}%)\x1b[0m`
      );
    },
  });

  process.stderr.write('\r\x1b[2K'); // clear progress line

  // ── 5. Aggregate ───────────────────────────────────────────────────────────
  progress.step({ id: 'aggregate', label: 'Aggregating results' });

  const result = aggregate(chunkResults, skipped, {
    totalFiles:  allFiles.length,
    durationMs:  Date.now() - t0,
    provider:    config.ai.provider,
    model:       config.ai.model,
  });

  // ── Done ───────────────────────────────────────────────────────────────────
  progress.done({
    findings: result.counts.total,
    blockers: result.counts.blockers,
    majors:   result.counts.majors,
  });

  return { ...result, durationMs: Date.now() - t0, timestamp: new Date() };
}

// ─── Triage table (stderr) ────────────────────────────────────────────────────

function printTriageTable(triaged) {
  const PRIORITY_COLOR = {
    CRITICAL: '\x1b[31m', HIGH: '\x1b[33m', MEDIUM: '\x1b[36m', LOW: '\x1b[2m',
  };
  const RESET = '\x1b[0m';
  const DIM   = '\x1b[2m';

  process.stderr.write(`\n${DIM}  ┌─ Triage ────────────────────────────────────────────────────────┐${RESET}\n`);

  for (const t of triaged.slice(0, 15)) {
    const color    = PRIORITY_COLOR[t.priority] ?? '';
    const name     = t.file.filePath.split('/').slice(-2).join('/').padEnd(42);
    const priority = t.priority.padEnd(8);
    const score    = String(t.riskScore).padStart(3);
    const strategy = t.strategy === 'full-ai' ? '  AI' : ' STA';
    const churn    = `+${t.file.additions}/-${t.file.deletions}`.padEnd(10);
    process.stderr.write(
      `${DIM}  │${RESET} ${color}${priority}${RESET} ${DIM}${score}${RESET}  ${name} ${DIM}${churn} ${strategy}${RESET}\n`
    );
  }

  if (triaged.length > 15) {
    process.stderr.write(`${DIM}  │  ... and ${triaged.length - 15} more${RESET}\n`);
  }

  process.stderr.write(`${DIM}  └────────────────────────────────────────────────────────────────┘${RESET}\n\n`);
}