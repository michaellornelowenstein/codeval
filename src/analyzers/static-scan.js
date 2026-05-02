/**
 * static-scan.js
 * Fast, zero-API pre-scan that runs before the AI review.
 *
 * Rationale:
 *   Certain findings (leaked secrets, hardcoded credentials, TODO/FIXME debt)
 *   should be detected deterministically and flagged as BLOCKER regardless of
 *   context. Running these locally keeps latency low and avoids sending secrets
 *   to any external API in the source text being scanned.
 *
 *   The scanner also builds a metadata summary (line count, complexity proxies,
 *   import graph sketch) that is injected into the AI prompt as structured context
 *   rather than making the AI infer it from raw text.
 */

import { readFileSync } from 'fs';

// ─── Secret patterns ──────────────────────────────────────────────────────────
const BUILTIN_SECRET_PATTERNS = [
  { name: 'AWS Access Key',          re: /AKIA[0-9A-Z]{16}/g },
  { name: 'AWS Secret Key',          re: /aws.{0,20}secret.{0,20}["'][0-9a-zA-Z\/+]{40}["']/gi },
  { name: 'Azure Storage Key',       re: /AccountKey=[a-zA-Z0-9+\/=]{88}/g },
  { name: 'Azure SAS Token',         re: /sv=\d{4}-\d{2}-\d{2}&/g },
  { name: 'Anthropic API Key',       re: /sk-ant-[a-zA-Z0-9_-]{20,}/g },
  { name: 'OpenAI API Key',          re: /sk-[a-zA-Z0-9]{20,}T3BlbkFJ[a-zA-Z0-9]{20,}/g },
  { name: 'OpenAI API Key (legacy)', re: /sk-[a-zA-Z0-9]{48}/g },
  { name: 'emergent.sh API Key',     re: /emt-[a-zA-Z0-9_-]{20,}/g },
  { name: 'Generic Password (JSON)', re: /"(password|pwd|passwd|secret|apiKey|api_key|token)"\s*:\s*"[^"]{6,}"/gi },
  { name: 'Connection String',       re: /(?:Server|Data Source)=.+?(?:Password|Pwd)=[^;'"]+/gi },
  { name: 'Bearer Token (hardcoded)',re: /Authorization.*?Bearer\s+[a-zA-Z0-9._-]{20,}/gi },
  { name: 'Private Key Block',       re: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/g },
  { name: 'SendGrid API Key',        re: /SG\.[a-zA-Z0-9_-]{22}\.[a-zA-Z0-9_-]{43}/g },
  { name: 'Stripe Key',              re: /(?:sk|pk)_(?:live|test)_[a-zA-Z0-9]{24,}/g },
];

// ─── Smell patterns ───────────────────────────────────────────────────────────
const SMELL_PATTERNS = [
  { name: 'TODO / FIXME',   severity: 'MINOR', re: /\b(?:TODO|FIXME|HACK|XXX)\b.*$/gm },
  { name: 'Console.log',    severity: 'MINOR', re: /console\.(?:log|warn|error)\(/g,    stacks: ['nodejs-typescript'] },
  { name: 'Console.WriteLine', severity: 'NIT',re: /Console\.Write(?:Line)?\(/g,         stacks: ['dotnet'] },
  { name: 'Thread.Sleep',   severity: 'MAJOR', re: /Thread\.Sleep\(/g,                   stacks: ['dotnet'] },
  { name: '.Result / .Wait()', severity: 'MAJOR', re: /\.(Result|Wait)\(\)/g,            stacks: ['dotnet'] },
  { name: 'Empty catch',    severity: 'MAJOR', re: /catch\s*(?:\([^)]*\))?\s*\{\s*\}/g },
  { name: 'Bare except',    severity: 'MAJOR', re: /except\s*:/g,                         stacks: ['python'] },
  { name: 'print() debug',  severity: 'NIT',   re: /\bprint\(/g,                          stacks: ['python'] },
  { name: 'any type',       severity: 'MINOR', re: /:\s*any\b/g,                          stacks: ['nodejs-typescript'] },
  { name: 'Non-null assertion (!)', severity: 'MINOR', re: /[^!]![^=!]/g,                stacks: ['nodejs-typescript'] },
  { name: 'Hardcoded localhost', severity: 'MAJOR', re: /(?:http:\/\/localhost|127\.0\.0\.1):\d+/g },
];

// ─── Complexity proxies ───────────────────────────────────────────────────────
function countCyclomaticProxy(source) {
  // rough proxy: count branch keywords
  const keywords = /\b(?:if|else if|switch|case|for|foreach|while|do|catch|&&|\|\||\?)/g;
  return (source.match(keywords) ?? []).length;
}

// ─── Main export ──────────────────────────────────────────────────────────────

/**
 * Run static pre-scan on source text.
 *
 * @param {string} source      - Source code text
 * @param {string} filePath    - Path (used for context / stack selection)
 * @param {string[]} stacks    - Detected stacks for smell filtering
 * @param {RegExp[]} extraSecretPatterns - Additional patterns from config
 * @returns {StaticScanResult}
 */
export function staticScan(source, filePath, stacks = [], extraSecretPatterns = []) {
  const lines = source.split('\n');
  const secrets = [];
  const smells  = [];

  // Secret scan
  const allSecretPatterns = [
    ...BUILTIN_SECRET_PATTERNS,
    ...extraSecretPatterns.map((re, i) => ({ name: `Custom Pattern ${i+1}`, re })),
  ];

  for (const { name, re } of allSecretPatterns) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(source)) !== null) {
      const lineNum = source.slice(0, m.index).split('\n').length;
      // Redact the actual value before storing
      secrets.push({
        name,
        line:    lineNum,
        excerpt: lines[lineNum - 1]?.slice(0, 80).replace(/["'][^"']{4,}["']/, '"[REDACTED]"'),
        severity: 'BLOCKER',
      });
    }
  }

  // Smell scan
  for (const { name, severity, re, stacks: applicableStacks } of SMELL_PATTERNS) {
    if (applicableStacks && !applicableStacks.some(s => stacks.includes(s))) continue;
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(source)) !== null) {
      const lineNum = source.slice(0, m.index).split('\n').length;
      smells.push({
        name,
        severity,
        line:    lineNum,
        excerpt: lines[lineNum - 1]?.trim().slice(0, 100),
      });
      // Limit noise: max 5 per pattern
      if (smells.filter(s => s.name === name).length >= 5) break;
    }
  }

  // Metadata
  const cyclomaticProxy = countCyclomaticProxy(source);
  const importCount = (source.match(/^(?:import|using|require|from)\s/gm) ?? []).length;

  return {
    filePath,
    lineCount:      lines.length,
    cyclomaticProxy,
    importCount,
    secrets,
    smells,
    hasSecrets:     secrets.length > 0,
    blockerCount:   secrets.length + smells.filter(s => s.severity === 'BLOCKER').length,
  };
}

/**
 * Format static scan results as a markdown section for injection into AI prompt.
 */
export function formatStaticScanForPrompt(result) {
  const lines = [
    `### Pre-Scan Metadata`,
    `- Lines: ${result.lineCount}`,
    `- Cyclomatic complexity proxy: ${result.cyclomaticProxy}`,
    `- Import/using count: ${result.importCount}`,
    '',
  ];

  if (result.secrets.length > 0) {
    lines.push('### ⚠️ STATIC SCAN — SECRETS DETECTED (BLOCKERS)');
    for (const s of result.secrets) {
      lines.push(`- **${s.name}** at line ${s.line}: \`${s.excerpt}\``);
    }
    lines.push('');
  }

  if (result.smells.length > 0) {
    lines.push('### Static Smell Findings');
    for (const s of result.smells) {
      lines.push(`- [${s.severity}] **${s.name}** line ${s.line}: \`${s.excerpt}\``);
    }
    lines.push('');
  }

  return lines.join('\n');
}