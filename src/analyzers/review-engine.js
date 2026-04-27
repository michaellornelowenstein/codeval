/**
 * review-engine.js
 * Orchestrates a single review run.
 *
 * Pipeline:
 *   1. Read source (file or diff string)
 *   2. Detect stack(s) + frameworks
 *   3. Static pre-scan (secrets, smells, metadata)
 *   4. Build system prompt + user message
 *   5. Call Anthropic API
 *   6. Merge static findings with AI findings
 *   7. Return structured ReviewResult
 *
 * Rationale for merge step (6):
 *   Static scan results are injected into the prompt so the model doesn't
 *   duplicate them, but they are also stored separately and re-merged into the
 *   final result so reporters can render them with guaranteed presence regardless
 *   of whether the model hallucinated or omitted them.
 */

import { readFileSync, existsSync } from 'fs';
import { basename, resolve } from 'path';

import { detectFile, detectDirectory, detectFrameworks, stackLabel } from './detector.js';
import { staticScan, formatStaticScanForPrompt } from './static-scan.js';
import { buildSystemPrompt, buildUserMessage } from './prompt-builder.js';
import { callReviewAPI, estimateTokens, MODEL_TOKEN_LIMIT } from './anthropic-client.js';
import { config, loadConventions } from '../config.js';

/**
 * @typedef {Object} ReviewInput
 * @property {string}   [filePath]    - Path to a single file to review
 * @property {string}   [source]      - Raw source code (alternative to filePath)
 * @property {string}   [diff]        - Raw git diff (alternative to source)
 * @property {string}   [contextDir]  - Project root for stack/framework detection
 * @property {'review'|'audit'} [mode] - Review mode
 */

/**
 * @typedef {Object} ReviewResult
 * @property {string}   filePath
 * @property {string[]} stacks
 * @property {string}   stackLabel
 * @property {Object}   staticScan
 * @property {Object}   aiReview
 * @property {Object[]} allFindings   - Merged and deduplicated findings
 * @property {Date}     timestamp
 * @property {number}   durationMs
 */

/**
 * Run a code review.
 * @param {ReviewInput} input
 * @returns {Promise<ReviewResult>}
 */
export async function runReview(input) {
  const t0 = Date.now();
  const mode = input.mode ?? 'review';

  // 1. Load source
  let source = input.source ?? null;
  const filePath = input.filePath ? resolve(input.filePath) : null;

  if (!source && !input.diff && filePath) {
    if (!existsSync(filePath)) throw new Error(`File not found: ${filePath}`);
    source = readFileSync(filePath, 'utf8');
  }

  if (!source && !input.diff) {
    throw new Error('Provide filePath, source, or diff.');
  }

  // 2. Detect stacks
  const contextDir  = input.contextDir ?? (filePath ? filePath.replace(/\/[^/]+$/, '') : process.cwd());
  const stacks      = filePath
    ? [detectFile(filePath)]
    : detectDirectory(contextDir);
  const frameworks  = detectFrameworks(contextDir);

  // 3. Static scan
  const scanSource  = source ?? input.diff ?? '';
  const scanResult  = staticScan(
    scanSource,
    filePath ?? '(diff)',
    stacks,
    config.review.extraSecretPatterns,
  );
  const staticScanMd = formatStaticScanForPrompt(scanResult);

  // 4. Build prompts
  const conventions  = loadConventions();
  const systemPrompt = buildSystemPrompt({
    conventions,
    platformProfile: config.review.platformProfile,
  });
  const userMessage = buildUserMessage({
    source,
    diff:        input.diff,
    filePath:    filePath ? basename(filePath) : null,
    stacks,
    frameworks,
    staticScanMd,
    mode,
  });

  // Token pre-flight check
  const estimatedTokens = estimateTokens(systemPrompt + userMessage);
  if (estimatedTokens > MODEL_TOKEN_LIMIT * 0.9) {
    console.warn(`⚠️  Estimated ${estimatedTokens} tokens — near context limit. Consider reviewing a smaller chunk.`);
  }

  // 5. Call API
  const aiReview = await callReviewAPI(systemPrompt, userMessage);

  // 6. Merge findings
  const staticFindings = [
    ...scanResult.secrets.map(s => ({
      severity: 'BLOCKER',
      category: 'Security',
      file:     filePath ? basename(filePath) : null,
      line:     s.line,
      title:    `Secret detected: ${s.name}`,
      description: `A credential or secret pattern was found at line ${s.line}. Remove immediately and rotate.`,
      suggestion: 'Use Azure App Configuration, environment variables, or Azure Key Vault. Never commit credentials.',
      _source: 'static',
    })),
    ...scanResult.smells.map(s => ({
      severity:    s.severity,
      category:    'Style',
      file:        filePath ? basename(filePath) : null,
      line:        s.line,
      title:       s.name,
      description: `Static pattern match at line ${s.line}: ${s.excerpt}`,
      suggestion:  null,
      _source:     'static',
    })),
  ];

  const aiFindings = (aiReview.findings ?? []).map(f => ({ ...f, _source: 'ai' }));
  const allFindings = [...staticFindings, ...aiFindings];

  // Sort: BLOCKER → MAJOR → MINOR → NIT → PRAISE
  const SEVERITY_ORDER = { BLOCKER: 0, MAJOR: 1, MINOR: 2, NIT: 3, PRAISE: 4 };
  allFindings.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));

  return {
    filePath:    filePath ?? '(diff)',
    stacks,
    stackLabel:  stackLabel(stacks),
    frameworks,
    staticScan:  scanResult,
    aiReview,
    allFindings,
    timestamp:   new Date(),
    durationMs:  Date.now() - t0,
    mode,
  };
}