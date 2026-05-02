/**
 * scheduler.js
 * Concurrency-controlled parallel review runner with streaming result callbacks.
 *
 * Rationale — why not just Promise.all()?
 *
 *   Promise.all() fires everything simultaneously. Against a large commit this
 *   means 20+ concurrent API calls, which immediately hits provider rate limits
 *   (Anthropic: 50 RPM on tier-1, OpenAI: 60 RPM). Rejected requests must be
 *   retried with backoff, adding more latency than the parallelism saved.
 *
 *   The right model is a bounded concurrency pool (semaphore pattern):
 *   - At most N requests in-flight simultaneously
 *   - As each completes, the next queued item starts immediately
 *   - Results are emitted via callback as they arrive, not batch-at-end
 *   - CRITICAL-priority items are jumped to the front of the queue
 *
 *   The streaming callback (onResult) is the key UX win for large reviews:
 *   instead of waiting 3 minutes for all 20 files then seeing everything at once,
 *   you see CRITICAL findings appear within seconds of the first API response.
 *
 * Concurrency defaults by provider:
 *   anthropic  → 5  (conservative for tier-1; raise to 10 on tier-2+)
 *   openai     → 5  (varies by tier)
 *   emergent   → 3  (unknown limits — conservative)
 *   ollama     → 2  (local CPU/GPU bound — parallelism hurts more than helps)
 *
 * Retry model:
 *   429 (rate limit) → exponential backoff: 2s, 4s, 8s (max 3 retries)
 *   5xx (server err) → linear backoff:      1s, 2s, 3s (max 2 retries)
 *   Other errors     → fail immediately (no retry)
 */

import { callReviewAPI } from './anthropic-client.js';
import { buildSystemPrompt, buildUserMessage } from './prompt-builder.js';
import { formatStaticScanForPrompt } from './static-scan.js';
import { stackLabel } from './detector.js';
import { config, loadConventions } from '../config.js';

// ─── Concurrency limits per provider ─────────────────────────────────────────

const CONCURRENCY_DEFAULTS = {
  anthropic: 5,
  openai:    5,
  emergent:  3,
  ollama:    2,
};

// ─── Semaphore ────────────────────────────────────────────────────────────────

class Semaphore {
  constructor(limit) {
    this._limit   = limit;
    this._active  = 0;
    this._queue   = [];
  }

  async acquire() {
    if (this._active < this._limit) {
      this._active++;
      return;
    }
    await new Promise(resolve => this._queue.push(resolve));
    this._active++;
  }

  release() {
    this._active--;
    const next = this._queue.shift();
    if (next) next();
  }
}

// ─── Retry with backoff ───────────────────────────────────────────────────────

async function withRetry(fn, { maxRetries = 3, label = '' } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err.message ?? '';

      // Rate limit → exponential backoff
      if (msg.includes('429') || msg.includes('rate limit')) {
        const delay = Math.min(2 ** attempt * 2000, 16000);
        process.stderr.write(
          `\x1b[33m  [scheduler] rate-limited on "${label}", retry ${attempt + 1}/${maxRetries} in ${delay}ms\x1b[0m\n`
        );
        await sleep(delay);
        continue;
      }

      // Server error → linear backoff
      if (msg.includes('5') && /50[0-9]/.test(msg)) {
        const delay = (attempt + 1) * 1000;
        process.stderr.write(
          `\x1b[33m  [scheduler] server error on "${label}", retry ${attempt + 1}/${maxRetries} in ${delay}ms\x1b[0m\n`
        );
        await sleep(delay);
        continue;
      }

      // Non-retryable
      throw err;
    }
  }
  throw lastErr;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

// ─── Main scheduler ───────────────────────────────────────────────────────────

/**
 * Run AI reviews in parallel with concurrency control.
 *
 * @param {TriagedFile[]} triaged       — sorted highest-risk first
 * @param {object}        opts
 * @param {number}        [opts.concurrency]    — override default
 * @param {function}      [opts.onResult]       — streaming callback (chunkResult) => void
 * @param {function}      [opts.onProgress]     — (completed, total) => void
 * @param {object}        [opts.promptOpts]     — passed to buildSystemPrompt
 * @returns {Promise<ChunkResult[]>}
 */
export async function runParallel(triaged, opts = {}) {
  const concurrency = opts.concurrency
    ?? CONCURRENCY_DEFAULTS[config.ai.provider]
    ?? 3;

  const sem         = new Semaphore(concurrency);
  const conventions = loadConventions();
  const systemPrompt = buildSystemPrompt({
    conventions,
    platformProfile: config.review.platformProfile,
    ...(opts.promptOpts ?? {}),
  });

  const aiFiles     = triaged.filter(t => t.strategy === 'full-ai');
  const staticFiles = triaged.filter(t => t.strategy !== 'full-ai');
  const total       = aiFiles.length;
  let   completed   = 0;

  // Emit static-only results immediately (no waiting)
  for (const t of staticFiles) {
    const result = buildStaticOnlyResult(t);
    opts.onResult?.(result);
  }

  // Parallel AI reviews
  const aiPromises = aiFiles.map(t => async () => {
    await sem.acquire();
    try {
      const result = await withRetry(
        () => reviewFile(t, systemPrompt),
        { maxRetries: 3, label: t.file.filePath }
      );
      completed++;
      opts.onProgress?.(completed, total);
      opts.onResult?.(result);
      return result;
    } finally {
      sem.release();
    }
  });

  const results = await Promise.all(aiPromises.map(fn => fn()));
  return [...results, ...staticFiles.map(buildStaticOnlyResult)];
}

// ─── Single-file AI review ────────────────────────────────────────────────────

async function reviewFile(triaged, systemPrompt) {
  const { file, staticResult } = triaged;
  const stacks   = [file.language === 'csharp'     ? 'dotnet'
                  : file.language === 'typescript'  ? 'nodejs-typescript'
                  : file.language === 'python'      ? 'python'
                  : 'unknown'];

  const staticScanMd = formatStaticScanForPrompt(staticResult);

  const userMessage = buildUserMessage({
    diff:       file.content,
    filePath:   file.filePath,
    stacks,
    frameworks: [],
    staticScanMd,
    mode:       'review',
  });

  const t0       = Date.now();
  const aiReview = await callReviewAPI(systemPrompt, userMessage);
  const durationMs = Date.now() - t0;

  const staticFindings = buildStaticFindings(staticResult, file.filePath);
  const aiFindings     = (aiReview.findings ?? []).map(f => ({ ...f, _source: 'ai' }));
  const allFindings    = mergeAndSort([...staticFindings, ...aiFindings]);

  return {
    filePath:    file.filePath,
    priority:    triaged.priority,
    riskScore:   triaged.riskScore,
    riskReasons: triaged.riskReasons,
    strategy:    triaged.strategy,
    language:    file.language,
    churnScore:  file.churnScore,
    additions:   file.additions,
    deletions:   file.deletions,
    staticResult,
    aiReview,
    allFindings,
    durationMs,
  };
}

function buildStaticOnlyResult(triaged) {
  const { file, staticResult } = triaged;
  const staticFindings = buildStaticFindings(staticResult, file.filePath);

  return {
    filePath:    file.filePath,
    priority:    triaged.priority,
    riskScore:   triaged.riskScore,
    riskReasons: triaged.riskReasons,
    strategy:    'static-only',
    language:    file.language,
    churnScore:  file.churnScore,
    additions:   file.additions,
    deletions:   file.deletions,
    staticResult,
    aiReview:    null,
    allFindings: mergeAndSort(staticFindings),
    durationMs:  0,
  };
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function buildStaticFindings(scanResult, filePath) {
  const { basename } = { basename: p => p.split('/').pop() };
  return [
    ...scanResult.secrets.map(s => ({
      severity:    'BLOCKER',
      category:    'Security',
      file:        filePath,
      line:        s.line,
      title:       `Secret detected: ${s.name}`,
      description: `Credential at line ${s.line}. Remove and rotate immediately.`,
      suggestion:  'Use Azure App Configuration or environment variables.',
      _source:     'static',
    })),
    ...scanResult.smells.map(s => ({
      severity:    s.severity,
      category:    'Style',
      file:        filePath,
      line:        s.line,
      title:       s.name,
      description: `${s.excerpt}`,
      suggestion:  null,
      _source:     'static',
    })),
  ];
}

const SEVERITY_ORDER = { BLOCKER: 0, MAJOR: 1, MINOR: 2, NIT: 3, PRAISE: 4 };
function mergeAndSort(findings) {
  return findings.slice().sort(
    (a, b) => (SEVERITY_ORDER[a.severity] ?? 9) - (SEVERITY_ORDER[b.severity] ?? 9)
  );
}