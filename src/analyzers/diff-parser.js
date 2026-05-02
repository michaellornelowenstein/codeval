/**
 * diff-parser.js
 * Splits a raw multi-file git diff into structured per-file chunks.
 *
 * Rationale:
 *   A large commit diff is not a single reviewable unit — it is N files, each
 *   with its own language, risk profile, and size. Treating the whole diff as
 *   one prompt wastes context on boilerplate changes (lockfiles, generated code,
 *   assets) and truncates the files that actually matter at the 60k char limit.
 *
 *   Splitting by file also unlocks parallelism: files can be reviewed concurrently
 *   rather than sequentially. The triage ranker then determines which files get
 *   a full AI review and which are skipped or static-scan-only.
 *
 * Output schema (FileDiff[]):
 *   {
 *     filePath:    string        — "src/handlers/PolicyHandler.cs"
 *     oldPath:     string|null   — for renames
 *     status:      'modified' | 'added' | 'deleted' | 'renamed' | 'binary'
 *     language:    string        — detected from extension
 *     additions:   number        — lines added (+)
 *     deletions:   number        — lines removed (-)
 *     churnScore:  number        — additions + deletions (raw change volume)
 *     content:     string        — the raw diff hunk(s) for this file
 *     isGenerated: boolean       — lockfiles, migrations, generated code
 *     isBinary:    boolean
 *   }
 */

import { extname, basename } from 'path';

// Extensions we never bother sending to the AI
const GENERATED_PATTERNS = [
  /package-lock\.json$/,
  /yarn\.lock$/,
  /pnpm-lock\.yaml$/,
  /\.snap$/,                     // Jest snapshots
  /\.min\.(js|css)$/,            // minified assets
  /migrations\/\d+_.*\.cs$/,     // EF Core migrations (auto-generated)
  /Migrations\/\d+_.*\.cs$/,
  /\.Designer\.cs$/,
  /\.g\.cs$/,                    // source generators
  /\.generated\./,
  /AssemblyInfo\.cs$/,
  /GlobalUsings\.cs$/,
  /\.(png|jpg|jpeg|gif|ico|svg|woff|woff2|ttf|eot|pdf|zip)$/i,
];

const LANG_MAP = {
  '.cs':    'csharp',
  '.ts':    'typescript',
  '.tsx':   'typescript',
  '.js':    'javascript',
  '.mjs':   'javascript',
  '.py':    'python',
  '.go':    'go',
  '.java':  'java',
  '.rs':    'rust',
  '.json':  'json',
  '.yaml':  'yaml',
  '.yml':   'yaml',
  '.xml':   'xml',
  '.md':    'markdown',
  '.sh':    'bash',
  '.sql':   'sql',
};

/**
 * Parse a raw git diff string into an array of FileDiff objects.
 * @param {string} rawDiff
 * @returns {FileDiff[]}
 */
export function parseDiff(rawDiff) {
  if (!rawDiff?.trim()) return [];

  // Split on 'diff --git' boundaries
  const segments = rawDiff.split(/^(?=diff --git )/m).filter(Boolean);

  return segments.map(parseSegment).filter(Boolean);
}

function parseSegment(segment) {
  // Header line: diff --git a/foo b/foo
  const headerMatch = segment.match(/^diff --git a\/(.*?) b\/(.*?)$/m);
  if (!headerMatch) return null;

  const oldPath = headerMatch[1];
  const newPath = headerMatch[2];
  const filePath = newPath || oldPath;

  // Status
  let status = 'modified';
  if (/^new file mode/m.test(segment))     status = 'added';
  if (/^deleted file mode/m.test(segment)) status = 'deleted';
  if (/^rename/m.test(segment))            status = 'renamed';
  if (/^Binary files/m.test(segment))      status = 'binary';

  const isBinary = status === 'binary';

  // Count additions/deletions
  const addMatches = segment.match(/^\+[^+]/gm);
  const delMatches = segment.match(/^-[^-]/gm);
  const additions  = addMatches?.length ?? 0;
  const deletions  = delMatches?.length ?? 0;

  const ext         = extname(filePath).toLowerCase();
  const language    = LANG_MAP[ext] ?? 'unknown';
  const isGenerated = GENERATED_PATTERNS.some(p => p.test(filePath));

  return {
    filePath,
    oldPath: oldPath !== newPath ? oldPath : null,
    status,
    language,
    additions,
    deletions,
    churnScore: additions + deletions,
    content:    segment,
    isGenerated,
    isBinary,
  };
}

/**
 * Filter out files that should never be reviewed.
 * Separates the skipped list so the aggregator can report why.
 *
 * @param {FileDiff[]} files
 * @returns {{ reviewable: FileDiff[], skipped: SkippedFile[] }}
 */
export function partitionFiles(files) {
  const reviewable = [];
  const skipped    = [];

  for (const f of files) {
    if (f.isBinary) {
      skipped.push({ filePath: f.filePath, reason: 'binary file' });
    } else if (f.isGenerated) {
      skipped.push({ filePath: f.filePath, reason: 'generated/lock file' });
    } else if (f.status === 'deleted') {
      skipped.push({ filePath: f.filePath, reason: 'deleted file' });
    } else if (f.language === 'unknown' && f.churnScore < 5) {
      skipped.push({ filePath: f.filePath, reason: 'unknown type + trivial change' });
    } else if (f.churnScore === 0) {
      skipped.push({ filePath: f.filePath, reason: 'no diff content' });
    } else {
      reviewable.push(f);
    }
  }

  return { reviewable, skipped };
}