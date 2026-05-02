/**
 * terminal-reporter.js
 * Renders a ReviewResult to the terminal using chalk.
 * Respects NO_COLOR env var (chalk auto-detects this).
 */

import chalk from 'chalk';

const SEVERITY_COLOR = {
  BLOCKER: chalk.bgRed.white.bold,
  MAJOR:   chalk.red.bold,
  MINOR:   chalk.yellow,
  NIT:     chalk.gray,
  PRAISE:  chalk.green,
};

const CHECKLIST_ICON = {
  PASS: chalk.green('✓'),
  FAIL: chalk.red('✗'),
  WARN: chalk.yellow('⚠'),
  NA:   chalk.gray('–'),
};

export function renderTerminal(result) {
  const { aiReview, allFindings, filePath, stackLabel, durationMs, timestamp } = result;

  const hr = '─'.repeat(72);

  console.log('\n' + chalk.bold.cyan('╔══ CODE REVIEW ══════════════════════════════════════════════════════╗'));
  console.log(chalk.bold.cyan(`  File:     `) + filePath);
  console.log(chalk.bold.cyan(`  Stack:    `) + stackLabel);
  const providerLabel = aiReview._provider ?? process.env.AI_PROVIDER ?? 'anthropic';
  const modelEnvKey   = `${providerLabel.toUpperCase()}_MODEL`;
  const modelLabel    = process.env[modelEnvKey] ?? process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-20250514';
  console.log(chalk.bold.cyan(`  Provider: `) + providerLabel + chalk.dim(`  (${modelLabel})`));
  console.log(chalk.bold.cyan(`  Time:     `) + `${(durationMs / 1000).toFixed(1)}s  |  ${timestamp.toLocaleTimeString()}`);
  console.log(chalk.bold.cyan('╚═════════════════════════════════════════════════════════════════════╝\n'));

  // Summary
  console.log(chalk.bold('Summary'));
  console.log(hr);
  console.log(aiReview.summary ?? '(no summary)');
  if (aiReview.intentClarity === 'UNCLEAR') {
    console.log(chalk.yellow(`\n⚠  Intent unclear: ${aiReview.intentNote}`));
  }
  console.log('');

  // Findings
  const bySeverity = groupBySeverity(allFindings);
  for (const severity of ['BLOCKER', 'MAJOR', 'MINOR', 'NIT', 'PRAISE']) {
    const items = bySeverity[severity] ?? [];
    if (!items.length) continue;
    const colorFn = SEVERITY_COLOR[severity] ?? chalk.white;
    console.log(colorFn(`\n▶ ${severity} (${items.length})`));
    console.log(hr);
    for (const f of items) {
      const loc = f.line ? `:${f.line}` : '';
      const fileStr = f.file ? chalk.dim(`[${f.file}${loc}] `) : '';
      console.log(`  ${fileStr}${chalk.bold(f.title)}`);
      if (f.description) console.log(`    ${f.description}`);
      if (f.suggestion)  console.log(chalk.dim(`    → ${f.suggestion}`));
      if (f._source === 'static') console.log(chalk.dim('    (static scan)'));
      console.log('');
    }
  }

  // Checklist
  console.log(chalk.bold('Checklist'));
  console.log(hr);
  const cl = aiReview.checklist ?? {};
  const rows = [
    ['Logic Correctness',  cl.logicCorrectness],
    ['Error Handling',     cl.errorHandling],
    ['Test Coverage',      cl.testCoverage],
    ['Observability',      cl.observability],
    ['Security',           cl.security],
    ['Domain Correctness', cl.domainCorrectness],
    ['Breaking Changes',   cl.breakingChanges],
  ];
  for (const [label, val] of rows) {
    const icon = CHECKLIST_ICON[val] ?? chalk.gray('?');
    console.log(`  ${icon}  ${label.padEnd(22)} ${val ?? 'NA'}`);
  }
  if (cl.docsNeeded) console.log(chalk.yellow('\n  📄  Documentation or ADR recommended'));
  console.log('');

  // Recommendation
  const rec = aiReview.mergeRecommendation ?? 'COMMENT';
  const recColor = rec === 'APPROVE' ? chalk.green : rec === 'REQUEST_CHANGES' ? chalk.red : chalk.yellow;
  console.log(chalk.bold('Merge Recommendation'));
  console.log(hr);
  console.log(recColor(`  ${rec}`));
  if (aiReview.mergeNote) console.log(`  ${aiReview.mergeNote}`);
  console.log('');

  // Parse error warning
  if (aiReview._parseError) {
    console.log(chalk.red('⚠  Model response was not valid JSON. Raw response saved in output file.'));
    console.log(chalk.dim(aiReview._rawResponse?.slice(0, 500)));
  }
}

function groupBySeverity(findings) {
  const groups = {};
  for (const f of findings) {
    (groups[f.severity] ??= []).push(f);
  }
  return groups;
}