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
import { createProgress, STEPS } from '../utils/progress.js';
 
/**
 * @typedef {Object} ReviewInput
 * @property {string}   [filePath]    - Path to a single file to review
 * @property {string}   [source]      - Raw source code (alternative to filePath)
 * @property {string}   [diff]        - Raw git diff (alternative to source)
 * @property {string}   [contextDir]  - Project root for stack/framework detection
 * @property {'review'|'audit'} [mode] - Review mode
 * @property {boolean}  [quiet]       - Suppress progress output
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
  const t0   = Date.now();
  const mode = input.mode ?? 'review';
 
  const progress = createProgress({
    provider: config.ai.provider,
    model:    config.ai.model,
  });
 
  // ── Step 1: Load source ────────────────────────────────────────────────────
  progress.step(STEPS.LOAD);
 
  let source = input.source ?? null;
  const filePath = input.filePath ? resolve(input.filePath) : null;
 
  if (!source && !input.diff && filePath) {
    if (!existsSync(filePath)) {
      progress.fail(`File not found: ${filePath}`);
      throw new Error(`File not found: ${filePath}`);
    }
    source = readFileSync(filePath, 'utf8');
  }
 
  if (!source && !input.diff) {
    progress.fail('No source provided.');
    throw new Error('Provide filePath, source, or diff.');
  }
 
  // ── Step 2: Detect stacks ──────────────────────────────────────────────────
  progress.step(STEPS.DETECT);
 
  const contextDir = input.contextDir ?? (filePath ? filePath.replace(/\/[^/]+$/, '') : process.cwd());
  const stacks     = filePath
    ? [detectFile(filePath)]
    : detectDirectory(contextDir);
  const frameworks = detectFrameworks(contextDir);
 
  // ── Step 3: Static scan ────────────────────────────────────────────────────
  progress.step(STEPS.SCAN);
 
  const scanSource  = source ?? input.diff ?? '';
  const scanResult  = staticScan(
    scanSource,
    filePath ?? '(diff)',
    stacks,
    config.review.extraSecretPatterns,
  );
  const staticScanMd = formatStaticScanForPrompt(scanResult);
 
  // Early-exit hint: surface static blockers immediately in stderr
  // before waiting for the API — gives instant feedback on secrets.
  if (scanResult.hasSecrets) {
    process.stderr.write(
      `\x1b[33m  ⚠  Static scan found ${scanResult.secrets.length} secret(s) — ` +
      `flagged as BLOCKER regardless of AI response\x1b[0m\n`
    );
  }
 
  // ── Step 4: Build prompt ───────────────────────────────────────────────────
  progress.step(STEPS.PROMPT);
 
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
 
  // Token pre-flight — warn on stderr, don't interrupt the pipeline
  const estimatedTokens = estimateTokens(systemPrompt + userMessage);
  if (estimatedTokens > MODEL_TOKEN_LIMIT * 0.9) {
    process.stderr.write(
      `\x1b[33m  ⚠  ~${estimatedTokens.toLocaleString()} tokens estimated — ` +
      `near context limit. Consider a smaller chunk.\x1b[0m\n`
    );
  } else {
    process.stderr.write(
      `\x1b[2m  ~${estimatedTokens.toLocaleString()} tokens · ` +
      `${stackLabel(stacks)} · ${config.ai.provider}/${config.ai.model}\x1b[0m\n`
    );
  }
 
  // ── Step 5: Call AI ────────────────────────────────────────────────────────
  progress.step(STEPS.API);
 
  let aiReview;
  try {
    aiReview = await callReviewAPI(systemPrompt, userMessage);
  } catch (err) {
    progress.fail(err.message);
    throw err;
  }
 
  // ── Step 6: Merge findings ─────────────────────────────────────────────────
  progress.step(STEPS.MERGE);
 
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
 
  const aiFindings  = (aiReview.findings ?? []).map(f => ({ ...f, _source: 'ai' }));
  const allFindings = [...staticFindings, ...aiFindings];
 
  const SEVERITY_ORDER = { BLOCKER: 0, MAJOR: 1, MINOR: 2, NIT: 3, PRAISE: 4 };
  allFindings.sort((a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9));
 
  // ── Done ───────────────────────────────────────────────────────────────────
  progress.done({
    findings: allFindings.length,
    blockers: allFindings.filter(f => f.severity === 'BLOCKER').length,
    majors:   allFindings.filter(f => f.severity === 'MAJOR').length,
  });
 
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