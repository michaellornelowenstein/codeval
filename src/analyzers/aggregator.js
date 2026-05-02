/**
 * aggregator.js
 * Merges per-file ChunkResults into a single CommitReviewResult.
 *
 * Rationale:
 *   After parallel reviews complete, the caller needs a single coherent
 *   result — one summary, one merged findings list, one checklist, one
 *   merge recommendation — not N separate file reports.
 *
 *   The aggregation rules are intentional:
 *
 *   - Merge recommendation: most conservative wins.
 *     If any file says REQUEST_CHANGES, the commit gets REQUEST_CHANGES.
 *     All files must APPROVE for the commit to APPROVE.
 *
 *   - Checklist: most conservative per-category.
 *     If any file has Security=FAIL, the commit checklist shows FAIL.
 *
 *   - Summary: generated from structured metadata, not from AI free-text.
 *     The AI summaries per file are preserved in chunkResults for drill-down,
 *     but the top-level summary is deterministic so it doesn't require
 *     a second "summarise the summaries" API call.
 *
 *   - Findings: deduplicated by (severity, file, line, title) then sorted.
 *     This matters for diffs where the static scanner may have flagged the
 *     same pattern in multiple chunks.
 */

const REC_ORDER = { REQUEST_CHANGES: 0, COMMENT: 1, APPROVE: 2 };
const CHK_ORDER = { FAIL: 0, WARN: 1, NA: 2, PASS: 3 };
const SEVERITY_ORDER = { BLOCKER: 0, MAJOR: 1, MINOR: 2, NIT: 3, PRAISE: 4 };

/**
 * @param {ChunkResult[]} chunkResults  — from runParallel()
 * @param {SkippedFile[]} skipped       — from partitionFiles()
 * @param {object}        meta          — { totalFiles, durationMs, provider, model }
 * @returns {CommitReviewResult}
 */
export function aggregate(chunkResults, skipped = [], meta = {}) {
  const aiChunks     = chunkResults.filter(c => c.aiReview !== null);
  const staticChunks = chunkResults.filter(c => c.aiReview === null);

  // ── Merge recommendation ─────────────────────────────────────────────────
  let mergeRec = 'APPROVE';
  for (const c of aiChunks) {
    const rec = c.aiReview?.mergeRecommendation ?? 'COMMENT';
    if ((REC_ORDER[rec] ?? 99) < (REC_ORDER[mergeRec] ?? 99)) {
      mergeRec = rec;
    }
  }
  // Any static BLOCKER overrides to REQUEST_CHANGES even without AI review
  const hasStaticBlocker = chunkResults.some(c =>
    c.allFindings.some(f => f.severity === 'BLOCKER' && f._source === 'static')
  );
  if (hasStaticBlocker) mergeRec = 'REQUEST_CHANGES';

  // ── Checklist ────────────────────────────────────────────────────────────
  const checklistKeys = [
    'logicCorrectness', 'errorHandling', 'testCoverage',
    'observability', 'security', 'domainCorrectness', 'breakingChanges',
  ];
  const checklist = {};
  for (const key of checklistKeys) {
    let worst = 'NA';
    for (const c of aiChunks) {
      const val = c.aiReview?.checklist?.[key];
      if (val && (CHK_ORDER[val] ?? 99) < (CHK_ORDER[worst] ?? 99)) {
        worst = val;
      }
    }
    checklist[key] = worst;
  }
  checklist.docsNeeded = aiChunks.some(c => c.aiReview?.checklist?.docsNeeded === true);

  // ── Findings ─────────────────────────────────────────────────────────────
  const allFindingsRaw = chunkResults.flatMap(c => c.allFindings);
  const allFindings    = deduplicate(allFindingsRaw)
    .sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));

  const blockers = allFindings.filter(f => f.severity === 'BLOCKER').length;
  const majors   = allFindings.filter(f => f.severity === 'MAJOR').length;
  const minors   = allFindings.filter(f => f.severity === 'MINOR').length;
  const praises  = allFindings.filter(f => f.severity === 'PRAISE').length;

  // ── Summary ───────────────────────────────────────────────────────────────
  const criticalFiles = chunkResults
    .filter(c => c.priority === 'CRITICAL')
    .map(c => c.filePath.split('/').pop());
  const totalChurn = chunkResults.reduce((n, c) => n + c.churnScore, 0);

  let summary = `Reviewed ${chunkResults.length} file(s) across ${meta.totalFiles ?? chunkResults.length + skipped.length} changed`;
  if (skipped.length) summary += ` (${skipped.length} skipped — generated/binary)`;
  summary += `. ${totalChurn} lines changed total.`;
  if (blockers) summary += ` ${blockers} BLOCKER(s) require immediate attention.`;
  if (criticalFiles.length) summary += ` Critical files: ${criticalFiles.slice(0, 3).join(', ')}.`;
  if (!blockers && !majors) summary += ' No blocking issues found.';

  // ── Triage report ─────────────────────────────────────────────────────────
  const triageReport = chunkResults.map(c => ({
    filePath:   c.filePath,
    priority:   c.priority,
    riskScore:  c.riskScore,
    strategy:   c.strategy,
    additions:  c.additions,
    deletions:  c.deletions,
    findings:   c.allFindings.length,
    blockers:   c.allFindings.filter(f => f.severity === 'BLOCKER').length,
    durationMs: c.durationMs,
  })).sort((a, b) => b.riskScore - a.riskScore);

  return {
    summary,
    mergeRecommendation: mergeRec,
    mergeNote: buildMergeNote(mergeRec, blockers, majors),
    checklist,
    allFindings,
    counts: { blockers, majors, minors, praises, total: allFindings.length },
    triageReport,
    chunkResults,
    skipped,
    meta: {
      ...meta,
      aiFilesReviewed:     aiChunks.length,
      staticOnlyFiles:     staticChunks.length,
      skippedFiles:        skipped.length,
    },
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function deduplicate(findings) {
  const seen = new Set();
  return findings.filter(f => {
    const key = `${f.severity}|${f.file}|${f.line}|${f.title}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function buildMergeNote(rec, blockers, majors) {
  if (rec === 'APPROVE')          return 'No blocking issues found across all reviewed files.';
  if (blockers > 0)               return `${blockers} BLOCKER(s) must be resolved before merge.`;
  if (majors > 0)                 return `${majors} MAJOR issue(s) found — review recommended.`;
  return 'Minor issues or comments only.';
}