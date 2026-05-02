/**
 * commit-reporter.js
 * Terminal renderer for CommitReviewResult (multi-file parallel review).
 *
 * Renders in two modes:
 *   streaming: called per-file as results arrive (shows findings immediately)
 *   final:     called once with the full aggregated result (summary + triage table)
 */

import chalk from 'chalk';

const SEVERITY_COLOR = {
  BLOCKER: chalk.bgRed.white.bold,
  MAJOR:   chalk.red.bold,
  MINOR:   chalk.yellow,
  NIT:     chalk.gray,
  PRAISE:  chalk.green,
};

const PRIORITY_COLOR = {
  CRITICAL: chalk.red.bold,
  HIGH:     chalk.yellow.bold,
  MEDIUM:   chalk.cyan,
  LOW:      chalk.gray,
};

const REC_COLOR = {
  APPROVE:         chalk.green.bold,
  REQUEST_CHANGES: chalk.red.bold,
  COMMENT:         chalk.yellow.bold,
};

// ── Streaming: called as each file result arrives ──────────────────────────────

export function renderFileResult(chunk) {
  if (!chunk.allFindings.length && !chunk.aiReview) return; // skip clean static-only

  const name     = chunk.filePath.split('/').slice(-2).join('/');
  const priority = PRIORITY_COLOR[chunk.priority]?.(chunk.priority) ?? chunk.priority;
  const strategy = chunk.strategy === 'full-ai' ? '' : chalk.dim(' [static only]');

  console.log(`\n${chalk.bold('▶')} ${chalk.bold(name)} ${priority}${strategy}`);

  if (chunk.aiReview?.summary) {
    console.log(chalk.dim(`  ${chunk.aiReview.summary}`));
  }

  const bySeverity = {};
  for (const f of chunk.allFindings) {
    (bySeverity[f.severity] ??= []).push(f);
  }

  for (const severity of ['BLOCKER', 'MAJOR', 'MINOR', 'NIT', 'PRAISE']) {
    const items = bySeverity[severity] ?? [];
    if (!items.length) continue;
    const colorFn = SEVERITY_COLOR[severity] ?? chalk.white;
    for (const f of items) {
      const loc = f.line ? chalk.dim(`:${f.line}`) : '';
      console.log(`  ${colorFn(`[${severity}]`)} ${f.title}${loc}`);
      if (f.description) console.log(chalk.dim(`    ${f.description.slice(0, 120)}`));
      if (f.suggestion)  console.log(chalk.dim(`    → ${f.suggestion.slice(0, 100)}`));
    }
  }
}

// ── Final: called once with the full aggregated result ─────────────────────────

export function renderCommitSummary(result) {
  const hr = '─'.repeat(72);

  console.log('\n' + chalk.bold.cyan('╔══ COMMIT REVIEW SUMMARY ════════════════════════════════════════════╗'));
  console.log(chalk.bold.cyan('  ') + result.summary);
  console.log(chalk.bold.cyan('╚═════════════════════════════════════════════════════════════════════╝'));

  // Counts
  console.log('');
  const { blockers, majors, minors, praises, total } = result.counts;
  const countLine = [
    blockers ? chalk.red.bold(`${blockers} BLOCKER`) : null,
    majors   ? chalk.yellow.bold(`${majors} MAJOR`)   : null,
    minors   ? chalk.yellow(`${minors} MINOR`)         : null,
    praises  ? chalk.green(`${praises} PRAISE`)        : null,
    chalk.dim(`${total} total findings`),
  ].filter(Boolean).join(chalk.dim('  ·  '));
  console.log(`  ${countLine}`);

  // Checklist
  console.log(`\n${chalk.bold('Checklist')}  ${hr.slice(10)}`);
  const ICON = { PASS: chalk.green('✓'), FAIL: chalk.red('✗'), WARN: chalk.yellow('⚠'), NA: chalk.gray('–') };
  const cl = result.checklist ?? {};
  [
    ['Logic',     cl.logicCorrectness],
    ['Errors',    cl.errorHandling],
    ['Tests',     cl.testCoverage],
    ['OTel',      cl.observability],
    ['Security',  cl.security],
    ['Domain',    cl.domainCorrectness],
    ['Breaking',  cl.breakingChanges],
  ].forEach(([label, val]) => {
    console.log(`  ${(ICON[val] ?? chalk.gray('?'))}  ${label.padEnd(12)} ${chalk.dim(val ?? 'NA')}`);
  });
  if (cl.docsNeeded) console.log(chalk.yellow('  📄  Documentation recommended'));

  // Triage table
  console.log(`\n${chalk.bold('File Triage')}  ${hr.slice(12)}`);
  console.log(chalk.dim(
    `  ${'Priority'.padEnd(9)} ${'Score'.padEnd(6)} ${'Strategy'.padEnd(12)} ${'Findings'.padEnd(9)} ${'File'}`
  ));
  for (const row of result.triageReport.slice(0, 20)) {
    const priorityStr = (PRIORITY_COLOR[row.priority]?.(row.priority) ?? row.priority).padEnd(9);
    const strategyStr = row.strategy === 'full-ai' ? chalk.cyan('AI review') : chalk.dim('static');
    const findingStr  = row.blockers
      ? chalk.red.bold(`${row.blockers} BLK`)
      : row.findings > 0 ? chalk.yellow(`${row.findings} findings`) : chalk.dim('clean');
    const name = row.filePath.split('/').slice(-2).join('/');
    console.log(
      `  ${priorityStr} ${String(row.riskScore).padStart(3).padEnd(6)} ${strategyStr.padEnd(12)} ${findingStr.padEnd(9)} ${name}`
    );
  }
  if (result.triageReport.length > 20) {
    console.log(chalk.dim(`  ... and ${result.triageReport.length - 20} more files`));
  }

  // Skipped
  if (result.skipped?.length) {
    console.log(chalk.dim(`\n  ${result.skipped.length} file(s) skipped: `) +
      chalk.dim(result.skipped.slice(0, 3).map(s => s.filePath.split('/').pop()).join(', ')) +
      (result.skipped.length > 3 ? chalk.dim(` +${result.skipped.length - 3} more`) : ''));
  }

  // Recommendation
  console.log(`\n${chalk.bold('Merge Recommendation')}  ${hr.slice(21)}`);
  const rec     = result.mergeRecommendation ?? 'COMMENT';
  const recFn   = REC_COLOR[rec] ?? chalk.white;
  console.log(`  ${recFn(rec)}`);
  if (result.mergeNote) console.log(`  ${result.mergeNote}`);

  // Perf stats
  const totalSec = (result.durationMs / 1000).toFixed(1);
  const { aiFilesReviewed, staticOnlyFiles, skippedFiles } = result.meta ?? {};
  console.log(chalk.dim(
    `\n  ${totalSec}s · ${aiFilesReviewed} AI · ${staticOnlyFiles} static · ${skippedFiles} skipped · ` +
    `${result.meta?.provider}/${result.meta?.model}`
  ));
  console.log('');
}