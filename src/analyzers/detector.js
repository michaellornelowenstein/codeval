/**
 * detector.js
 * Detects the primary language/stack of a file or directory.
 *
 * Design rationale:
 *   Multi-stack detection is done up front so that downstream analyzers and prompt
 *   builders can specialize without branching on raw file extensions everywhere.
 *   A single source can trigger multiple stacks (e.g., an Nx monorepo with .NET + TS).
 */

import { existsSync, readdirSync, readFileSync } from 'fs';
import { extname, basename, join } from 'path';

/** Canonical stack identifiers */
export const Stack = {
  DOTNET:  'dotnet',
  NODE_TS: 'nodejs-typescript',
  PYTHON:  'python',
  UNKNOWN: 'unknown',
};

/** File-extension → stack mapping */
const EXT_MAP = {
  '.cs':    Stack.DOTNET,
  '.csproj': Stack.DOTNET,
  '.sln':   Stack.DOTNET,
  '.fsx':   Stack.DOTNET,
  '.ts':    Stack.NODE_TS,
  '.tsx':   Stack.NODE_TS,
  '.js':    Stack.NODE_TS,
  '.mjs':   Stack.NODE_TS,
  '.cjs':   Stack.NODE_TS,
  '.py':    Stack.PYTHON,
};

/** Project-root marker files → stack */
const ROOT_MARKERS = [
  { file: 'package.json',        stack: Stack.NODE_TS },
  { file: 'tsconfig.json',       stack: Stack.NODE_TS },
  { file: 'pyproject.toml',      stack: Stack.PYTHON },
  { file: 'setup.py',            stack: Stack.PYTHON },
  { file: 'requirements.txt',    stack: Stack.PYTHON },
  { file: 'global.json',         stack: Stack.DOTNET },
  { file: 'Directory.Build.props', stack: Stack.DOTNET },
];

/**
 * Detect stacks present in a directory (shallow scan, max 2 levels).
 * Returns an array of Stack values in priority order.
 */
export function detectDirectory(dir) {
  if (!existsSync(dir)) return [Stack.UNKNOWN];

  const found = new Set();

  // Check root markers first
  for (const { file, stack } of ROOT_MARKERS) {
    if (existsSync(join(dir, file))) found.add(stack);
  }

  // Scan up to 2 levels of files
  scanDir(dir, found, 0, 2);

  return found.size ? [...found] : [Stack.UNKNOWN];
}

function scanDir(dir, found, depth, maxDepth) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch { return; }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || SKIP_DIRS.has(entry.name)) continue;
    if (entry.isDirectory() && depth < maxDepth) {
      scanDir(join(dir, entry.name), found, depth + 1, maxDepth);
    } else if (entry.isFile()) {
      const stack = EXT_MAP[extname(entry.name).toLowerCase()];
      if (stack) found.add(stack);
    }
  }
}

const SKIP_DIRS = new Set([
  'node_modules', 'bin', 'obj', '.git', 'dist', '.next', '__pycache__',
  'coverage', '.nyc_output', 'TestResults',
]);

/**
 * Detect stack for a single file path.
 */
export function detectFile(filePath) {
  return EXT_MAP[extname(filePath).toLowerCase()] ?? Stack.UNKNOWN;
}

/**
 * Build a human-readable stack label for prompts.
 */
export function stackLabel(stacks) {
  const labels = {
    [Stack.DOTNET]:  '.NET / C#',
    [Stack.NODE_TS]: 'Node.js / TypeScript',
    [Stack.PYTHON]:  'Python',
    [Stack.UNKNOWN]: 'unknown',
  };
  return stacks.map(s => labels[s] ?? s).join(' + ');
}

/**
 * Try to extract framework version hints from project files.
 * Used to enrich prompts (e.g., "ASP.NET Core 8", "NestJS 10").
 */
export function detectFrameworks(dir) {
  const hints = [];

  // .NET target framework
  try {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const e of entries) {
      if (e.name.endsWith('.csproj')) {
        const xml = readFileSync(join(dir, e.name), 'utf8');
        const m = xml.match(/<TargetFramework(?:s)?>(.*?)<\/TargetFramework/);
        if (m) hints.push(`Target: ${m[1]}`);
        if (xml.includes('Microsoft.AspNetCore')) hints.push('ASP.NET Core');
        if (xml.includes('MediatR'))              hints.push('MediatR');
        if (xml.includes('Polly'))                hints.push('Polly');
        if (xml.includes('OpenTelemetry'))        hints.push('OpenTelemetry');
      }
    }
  } catch { /* not a .NET project dir */ }

  // Node/TS — check package.json for known frameworks
  const pkgPath = join(dir, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      if (deps['@nestjs/core'])    hints.push('NestJS');
      if (deps['express'])         hints.push('Express');
      if (deps['fastify'])         hints.push('Fastify');
      if (deps['@angular/core'])   hints.push('Angular');
      if (deps['next'])            hints.push('Next.js');
      if (deps['typescript'])      hints.push(`TypeScript ${deps['typescript']}`);
      if (deps['vitest'] || deps['jest']) hints.push('Unit tests present');
      if (deps['playwright'])      hints.push('Playwright E2E');
    } catch { /* malformed package.json */ }
  }

  // Python — check for FastAPI / Django
  const reqPath = join(dir, 'requirements.txt');
  if (existsSync(reqPath)) {
    const req = readFileSync(reqPath, 'utf8').toLowerCase();
    if (req.includes('fastapi')) hints.push('FastAPI');
    if (req.includes('django'))  hints.push('Django');
    if (req.includes('flask'))   hints.push('Flask');
    if (req.includes('pytest'))  hints.push('pytest');
  }

  return hints;
}