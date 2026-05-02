/**
 * triage.js
 * Risk-scores each file in a diff to determine review priority and strategy.
 *
 * Rationale:
 *   In a large commit, not all files carry equal review risk. A modified
 *   test helper and a modified payment handler both show up as "changed",
 *   but they have completely different blast radii. Spending an API call
 *   on the test helper at the expense of the payment handler is the wrong
 *   trade-off.
 *
 *   The triage pass runs in <1ms per file using heuristics and the static
 *   scanner's findings. No API call is made at this stage.
 *
 * Scoring model:
 *   Each file receives a riskScore (0-100). Files are then bucketed:
 *
 *     CRITICAL  (80-100)  — Full AI review, highest priority in parallel queue
 *     HIGH      (60-79)   — Full AI review
 *     MEDIUM    (40-59)   — Full AI review (may be batched if queue is long)
 *     LOW       (20-39)   — Static scan only, no AI call
 *     SKIP      (0-19)    — Already filtered by partitionFiles, or trivial
 *
 *   The STATIC_ONLY threshold is configurable. Default: anything scoring
 *   below 40 does not get an AI call — it only appears in the report if the
 *   static scanner found something.
 *
 * Score factors:
 *   + Secrets found by static scan:        +50 (immediate CRITICAL floor)
 *   + File is in a security-sensitive path: +25
 *   + High churn (>100 lines changed):      +20
 *   + Medium churn (>30 lines):             +10
 *   + Language is high-risk for MSI:        +15 (C#, TS — primary platform stacks)
 *   + Path contains 'handler','command',
 *     'service','middleware','auth':         +15
 *   + File is new (added):                  +10
 *   + Path contains 'test','spec','mock':   -20
 *   + Path contains 'migration','scaffold': -15
 *   + Path contains 'config' but not
 *     'appsettings' (low risk config):      -5
 */

import { staticScan } from './static-scan.js';
import { detectFile } from './detector.js';

// Risk path patterns
const HIGH_RISK_PATHS = [
  /auth/i, /payment/i, /billing/i, /credential/i, /secret/i,
  /handler/i, /command/i, /service/i, /middleware/i, /gateway/i,
  /policy/i, /claim/i, /quote/i, /renewal/i, /underwriting/i,
  /tenant/i, /rate/i, /premium/i, /fnol/i,
];

const LOW_RISK_PATHS = [
  /test/i, /spec/i, /mock/i, /fake/i, /stub/i,
  /migration/i, /scaffold/i, /seed/i,
  /\.md$/i, /readme/i, /changelog/i,
];

const HIGH_RISK_LANGS = new Set(['csharp', 'typescript', 'python', 'javascript']);

/**
 * @typedef {Object} TriagedFile
 * @property {FileDiff}     file
 * @property {number}       riskScore       — 0–100
 * @property {string}       priority        — 'CRITICAL'|'HIGH'|'MEDIUM'|'LOW'|'SKIP'
 * @property {string}       strategy        — 'full-ai'|'static-only'|'skip'
 * @property {string[]}     riskReasons     — human-readable explanation of score
 * @property {StaticResult} staticResult    — pre-scan result (always run)
 */

/**
 * Triage an array of FileDiff objects.
 * Returns them sorted highest-risk first.
 *
 * @param {FileDiff[]} files
 * @param {object}     opts
 * @param {number}     [opts.staticOnlyThreshold=40]  — files below this get no AI call
 * @param {number}     [opts.maxAiFiles=20]            — cap AI-reviewed files
 * @returns {TriagedFile[]}
 */
export function triageFiles(files, opts = {}) {
  const { staticOnlyThreshold = 40, maxAiFiles = 20 } = opts;

  const triaged = files.map(file => scoreFile(file, staticOnlyThreshold));
  triaged.sort((a, b) => b.riskScore - a.riskScore);

  // Enforce maxAiFiles cap — demote overflow files to static-only
  let aiCount = 0;
  for (const t of triaged) {
    if (t.strategy === 'full-ai') {
      if (aiCount < maxAiFiles) {
        aiCount++;
      } else {
        t.strategy  = 'static-only';
        t.priority  = t.priority === 'CRITICAL' ? 'HIGH' : 'MEDIUM';
        t.riskReasons.push(`Demoted to static-only: AI file cap (${maxAiFiles}) reached`);
      }
    }
  }

  return triaged;
}

function scoreFile(file, staticOnlyThreshold) {
  const reasons = [];
  let score     = 0;

  // Always run static scan — free, <1ms, informs score
  const stack       = detectFile(file.filePath);
  const staticResult = staticScan(file.content, file.filePath, [stack], []);

  // Secrets → immediate floor at 80 (CRITICAL)
  if (staticResult.hasSecrets) {
    score = Math.max(score, 80);
    reasons.push(`🔴 Secret detected (${staticResult.secrets.length}) — CRITICAL floor`);
  }

  // Smells contribution (capped at 20)
  const smellScore = Math.min(staticResult.smells.length * 4, 20);
  if (smellScore > 0) {
    score += smellScore;
    reasons.push(`Static smells: +${smellScore} (${staticResult.smells.length} found)`);
  }

  // Churn
  if (file.churnScore > 100) {
    score += 20;
    reasons.push(`High churn (${file.churnScore} lines): +20`);
  } else if (file.churnScore > 30) {
    score += 10;
    reasons.push(`Medium churn (${file.churnScore} lines): +10`);
  }

  // Language risk
  if (HIGH_RISK_LANGS.has(file.language)) {
    score += 15;
    reasons.push(`High-risk language (${file.language}): +15`);
  }

  // Path: high-risk signals
  for (const pattern of HIGH_RISK_PATHS) {
    if (pattern.test(file.filePath)) {
      score += 15;
      reasons.push(`High-risk path pattern (${pattern.source}): +15`);
      break; // one signal enough
    }
  }

  // New file — added surface area
  if (file.status === 'added') {
    score += 10;
    reasons.push('New file: +10');
  }

  // Path: low-risk discounts
  for (const pattern of LOW_RISK_PATHS) {
    if (pattern.test(file.filePath)) {
      score -= 20;
      reasons.push(`Low-risk path pattern (${pattern.source}): -20`);
      break;
    }
  }

  score = Math.max(0, Math.min(100, score));

  let priority, strategy;

  if (score >= 80)                          { priority = 'CRITICAL'; strategy = 'full-ai'; }
  else if (score >= 60)                     { priority = 'HIGH';     strategy = 'full-ai'; }
  else if (score >= staticOnlyThreshold)    { priority = 'MEDIUM';   strategy = 'full-ai'; }
  else if (score > 0 && staticResult.smells.length > 0) {
                                              priority = 'LOW';      strategy = 'static-only'; }
  else                                      { priority = 'LOW';      strategy = 'static-only'; }

  return { file, riskScore: score, priority, strategy, riskReasons: reasons, staticResult };
}