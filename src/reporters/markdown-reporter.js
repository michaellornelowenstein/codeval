/**
 * markdown-reporter.js
 * Produces a GitHub-flavoured Markdown review report.
 * Output is ready to paste into a PR comment, Linear ticket, or Slack.
 */

import { writeFileSync, mkdirSync } from 'fs';
import { join, basename } from 'path';
import { config } from '../config.js';

export function buildMarkdown(result) {
  const { aiReview, allFindings, filePath, stackLabel, durationMs, timestamp, mode } = result;

  const bySeverity = {};
  for (const f of allFindings) (bySeverity[f.severity] ??= []).push(f);

  const lines = [];

  // Header
  const modeLabel = mode === 'audit' ? 'Stack Audit' : 'PR Review';
  lines.push(`## ${modeLabel} — \`${basename(filePath)}\``);
  lines.push(`**Reviewer:** AI Review (Senior Consultant)  `);
  lines.push(`**Date:** ${timestamp.toISOString().slice(0, 10)}  `);
  lines.push(`**Stack:** ${stackLabel}  `);
  lines.push(`**Duration:** ${(durationMs / 1000).toFixed(1)}s`);
  lines.push('');

  // Summary
  lines.push('### Summary');
  lines.push(aiReview.summary ?? '*(no summary)*');
  lines.push('');

  if (aiReview.intentClarity === 'UNCLEAR') {
    lines.push(`> ⚠️ **Intent unclear:** ${aiReview.intentNote}`);
    lines.push('');
  }

  // Findings by severity
  for (const severity of ['BLOCKER', 'MAJOR', 'MINOR', 'NIT', 'PRAISE']) {
    const items = bySeverity[severity] ?? [];
    if (!items.length) continue;
    lines.push(`---`);
    lines.push(`### ${severity} (${items.length})`);
    for (const f of items) {
      const loc = f.line ? `:${f.line}` : '';
      const fileStr = f.file ? `**\`${f.file}${loc}\`** — ` : '';
      lines.push(`- [ ] ${fileStr}**${f.title}**`);
      if (f.description) lines.push(`  > ${f.description}`);
      if (f.suggestion)  lines.push(`  > 💡 *${f.suggestion}*`);
      if (f._source === 'static') lines.push(`  > *(detected by static scan)*`);
    }
    lines.push('');
  }

  // Checklist
  lines.push('---');
  lines.push('### Checklist Summary');
  lines.push('| Category | Result |');
  lines.push('|----------|--------|');
  const cl = aiReview.checklist ?? {};
  const checkRows = [
    ['Logic Correctness',  cl.logicCorrectness],
    ['Error Handling',     cl.errorHandling],
    ['Test Coverage',      cl.testCoverage],
    ['Observability',      cl.observability],
    ['Security',           cl.security],
    ['Domain Correctness', cl.domainCorrectness],
    ['Breaking Changes',   cl.breakingChanges],
    ['Docs / ADR Needed',  cl.docsNeeded ? 'YES' : 'NO'],
  ];
  for (const [label, val] of checkRows) {
    const icon = val === 'PASS' || val === 'NO' ? '✅' : val === 'FAIL' || val === 'YES' ? '❌' : val === 'WARN' ? '⚠️' : '–';
    lines.push(`| ${label} | ${icon} ${val ?? 'NA'} |`);
  }
  lines.push('');

  // Merge recommendation
  const rec = aiReview.mergeRecommendation ?? 'COMMENT';
  const recIcon = rec === 'APPROVE' ? '✅' : rec === 'REQUEST_CHANGES' ? '🚫' : '💬';
  lines.push('---');
  lines.push('### Merge Recommendation');
  lines.push(`${recIcon} **${rec}** — ${aiReview.mergeNote ?? ''}`);
  lines.push('');

  if (aiReview._parseError) {
    lines.push('> ⚠️ Model response parse error — review output manually.');
  }

  return lines.join('\n');
}

export function writeMarkdownReport(result) {
  mkdirSync(config.output.dir, { recursive: true });

  const ts       = result.timestamp.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeName = basename(result.filePath).replace(/[^a-zA-Z0-9._-]/g, '_');
  const outPath  = join(config.output.dir, `${ts}-${safeName}.review.md`);

  writeFileSync(outPath, buildMarkdown(result), 'utf8');
  return outPath;
}