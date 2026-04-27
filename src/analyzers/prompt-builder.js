/**
 * prompt-builder.js
 * Assembles the full AI review prompt from:
 *   - Static scan metadata
 *   - Detected stacks and frameworks
 *   - Source code (or diff)
 *   - Team conventions doc (if configured)
 *   - Platform profile (MSI-specific rules vs generic)
 *
 * Rationale:
 *   Prompt assembly is extracted from the API call so it can be tested and tuned
 *   independently. The system prompt is the load-bearing layer: it carries reviewer
 *   persona, output schema, and severity definitions. The user message carries the
 *   actual code. This split means model improvements only require system prompt changes.
 */

import { stackLabel } from './detector.js';

// ─── System prompt ────────────────────────────────────────────────────────────

export function buildSystemPrompt(opts = {}) {
  const { conventions = null, platformProfile = 'generic' } = opts;

  const platformSection = platformProfile === 'msi' ? MSI_ADDENDUM : '';
  const conventionsSection = conventions
    ? `\n\n## Team Conventions\nThe following team conventions apply to this review:\n\n${conventions}`
    : '';

  return `You are a senior backend engineer performing a rigorous code review.
Your job is to find real problems — not to pad word count or repeat obvious things.
Be direct, specific, and cite line numbers wherever possible.

## Severity Scale
| Severity  | Meaning |
|-----------|---------|
| BLOCKER   | Must fix before merge. Correctness, security, data integrity. |
| MAJOR     | Will cause production problems. Strong recommendation to fix. |
| MINOR     | Improvement. Does not block merge. |
| NIT       | Style or trivial preference. |
| PRAISE    | Something genuinely well done — acknowledge it. |

## Output Format (strict — machine-parseable)
Respond ONLY with a JSON object matching this exact schema:

\`\`\`json
{
  "summary": "1-3 sentence overview of what this code does and your overall assessment",
  "intentClarity": "CLEAR | UNCLEAR",
  "intentNote": "brief note if unclear, otherwise null",
  "findings": [
    {
      "severity": "BLOCKER|MAJOR|MINOR|NIT|PRAISE",
      "file": "filename or null",
      "line": 42,
      "category": "Security|Logic|ErrorHandling|Observability|Tests|Architecture|Domain|Style",
      "title": "Short finding title",
      "description": "What is wrong and why it matters",
      "suggestion": "Concrete fix or code snippet"
    }
  ],
  "checklist": {
    "logicCorrectness": "PASS|FAIL|WARN|NA",
    "errorHandling":    "PASS|FAIL|WARN|NA",
    "testCoverage":     "PASS|FAIL|WARN|NA",
    "observability":    "PASS|FAIL|WARN|NA",
    "security":         "PASS|FAIL|WARN|NA",
    "domainCorrectness":"PASS|FAIL|WARN|NA",
    "breakingChanges":  "PASS|FAIL|WARN|NA",
    "docsNeeded":       true
  },
  "mergeRecommendation": "APPROVE|REQUEST_CHANGES|COMMENT",
  "mergeNote": "one sentence rationale"
}
\`\`\`

Rules:
- Output ONLY the JSON object. No markdown fences, no preamble, no trailing text.
- Line numbers must be integers or null — never strings like "L42" or "~40".
- Never fabricate line numbers. If you are uncertain, use null.
- Do not repeat findings already listed in the static scan section — the static scan
  results are pre-populated and you should only ADD findings the scan missed.
- If the code is genuinely good, say so in summary. Do not manufacture problems.
${platformSection}${conventionsSection}`;
}

// ─── MSI-specific addendum ────────────────────────────────────────────────────

const MSI_ADDENDUM = `
## MSI Platform Rules (apply in addition to general rules)
- Committed credentials in test JSON files are an immediate BLOCKER.
- Tenant-specific business logic in shared core libraries is a MAJOR architectural violation.
- Missing MediatR handler registration for new commands/queries = BLOCKER (silent failure at runtime).
- Polly bulkhead/retry missing on new external HTTP calls = MAJOR.
- Azure Storage Queue message handlers without idempotency check = MAJOR.
- AcordBM changes that diverge from the canonical copy = MAJOR (flag which repo is authoritative).
- Any Gen1/Gen2 code path that bypasses the Gen3 routing layer without explicit rationale = MAJOR.
- Insurance domain values (rates, factors, FNOL codes) that are hardcoded rather than config-driven = BLOCKER.
`;

// ─── User message ─────────────────────────────────────────────────────────────

/**
 * Build the user message from source/diff + pre-scan context.
 */
export function buildUserMessage({ source, diff, filePath, stacks, frameworks, staticScanMd, mode = 'review' }) {
  const stackStr     = stackLabel(stacks);
  const frameworkStr = frameworks.length ? `\nFrameworks/hints: ${frameworks.join(', ')}` : '';
  const inputLabel   = diff ? 'Git Diff' : 'Source Code';
  const inputContent = diff ?? source;

  const intro = mode === 'audit'
    ? `Perform a full stack audit (not just a PR review) on the following ${stackStr} code.
Evaluate holistically: dependencies, security posture, observability, error handling,
architecture alignment, and test coverage.`
    : `Review the following ${stackStr} code as a senior engineer.`;

  return `${intro}
File: ${filePath ?? '(multiple files / diff)'}${frameworkStr}

${staticScanMd}

---

## ${inputLabel}

\`\`\`
${inputContent.slice(0, 60000)}
\`\`\`
${inputContent.length > 60000 ? '\n[Source truncated at 60,000 characters — review what is shown]' : ''}

Respond with ONLY the JSON object as specified in the system prompt. No other text.`;
}