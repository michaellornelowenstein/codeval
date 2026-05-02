#!/usr/bin/env node
/**
 * cli.js — Command Line Interface
 *
 * Commands:
 *   codeval review <file>              Review a single file
 *   codeval review --diff <file>       Review a diff (auto-routes: single-file → review-engine,
 *                                      multi-file → commit-review-engine with parallel scheduler)
 *   codeval audit  <dir>              Full stack audit of a service directory
 *   codeval serve                     Start the web UI
 *
 * Examples:
 *   codeval review src/handlers/PolicyHandler.cs
 *   git diff HEAD~1 | codeval review --diff -
 *   git diff main...feature | codeval review --diff - --concurrency 8
 *   codeval audit src/MSI.Core.Apis/
 */

import { Command }      from 'commander';
import { readFileSync } from 'fs';
import { resolve }      from 'path';

import { runReview }            from './analyzers/review-engine.js';
import { runCommitReview }      from './analyzers/commit-review-engine.js';
import { parseDiff }            from './analyzers/diff-parser.js';
import { renderTerminal }       from './reporters/terminal-reporter.js';
import { renderFileResult,
         renderCommitSummary }  from './reporters/commit-reporter.js';
import { writeJsonReport,
         ciSummary }            from './reporters/json-reporter.js';
import { writeMarkdownReport }  from './reporters/markdown-reporter.js';

const program = new Command();

program
  .name('codeval')
  .description('AI-powered backend code reviewer — .NET, Node/TS, Python')
  .version('0.1.0');

// ─── review command ───────────────────────────────────────────────────────────
program
  .command('review [target]')
  .description('Review a source file or diff')
  .option('--diff <path>',          'Path to a diff/patch file (use "-" for stdin)')
  .option('--out <format>',         'Output: terminal, md, json, all', 'terminal')
  .option('--context <dir>',        'Project root for stack detection')
  .option('--concurrency <n>',      'Parallel AI calls for multi-file diffs (default: provider default)')
  .option('--max-ai-files <n>',     'Max files sent to AI in a commit review (default: 20)')
  .option('--triage-threshold <n>', 'Risk score below which files get static-scan only (default: 40)')
  .option('--ci',                   'Exit 1 on MAJOR, 2 on BLOCKER')
  .action(async (target, opts) => {
    try {
      const formats = opts.out === 'all'
        ? ['terminal', 'md', 'json']
        : opts.out.split(',').map(s => s.trim());

      // ── Diff path ────────────────────────────────────────────────────────────
      if (opts.diff) {
        const diffText = opts.diff === '-'
          ? readFileSync('/dev/stdin', 'utf8')
          : readFileSync(resolve(opts.diff), 'utf8');

        // Route: count files in diff to decide which engine to use
        const fileCount = (diffText.match(/^diff --git /gm) ?? []).length;

        if (fileCount <= 1) {
          // Single-file diff → existing engine (simpler, no overhead)
          const result = await runReview({
            diff:       diffText,
            contextDir: opts.context ? resolve(opts.context) : process.cwd(),
            mode:       'review',
          });
          if (formats.includes('terminal')) renderTerminal(result);
          if (formats.includes('json')) { const p = writeJsonReport(result); console.log(`📄 ${p}`); }
          if (formats.includes('md'))   { const p = writeMarkdownReport(result); console.log(`📝 ${p}`); }
          if (opts.ci) { const s = ciSummary(result); process.exit(s.exitCode); }
        } else {
          // Multi-file diff → parallel commit review engine
          const result = await runCommitReview(diffText, {
            concurrency:          opts.concurrency ? parseInt(opts.concurrency) : undefined,
            maxAiFiles:           opts.maxAiFiles  ? parseInt(opts.maxAiFiles)  : 20,
            staticOnlyThreshold:  opts.triageThreshold ? parseInt(opts.triageThreshold) : 40,
            // Streaming: print each file result as it arrives
            onFileResult: formats.includes('terminal') ? renderFileResult : undefined,
          });

          if (formats.includes('terminal')) renderCommitSummary(result);

          if (formats.includes('json')) {
            const p = writeJsonReport({ ...result, filePath: '(commit diff)', allFindings: result.allFindings, aiReview: { findings: result.allFindings, ...result }, timestamp: result.timestamp, durationMs: result.durationMs });
            console.log(`📄 JSON report saved: ${p}`);
          }

          if (opts.ci) {
            const blockers = result.counts.blockers;
            const majors   = result.counts.majors;
            console.log(`\nCI: ${blockers} blocker(s), ${majors} major(s)`);
            process.exit(blockers > 0 ? 2 : majors > 0 ? 1 : 0);
          }
        }
        return;
      }

      // ── Single file path ─────────────────────────────────────────────────────
      if (target) {
        const resolved = resolve(target);
        const result = await runReview({
          filePath:   resolved,
          contextDir: opts.context ? resolve(opts.context) : resolved.replace(/\/[^/]+$/, ''),
          mode:       'review',
        });
        if (formats.includes('terminal')) renderTerminal(result);
        if (formats.includes('json')) { const p = writeJsonReport(result); console.log(`📄 ${p}`); }
        if (formats.includes('md'))   { const p = writeMarkdownReport(result); console.log(`📝 ${p}`); }
        if (opts.ci) { const s = ciSummary(result); process.exit(s.exitCode); }
        return;
      }

      console.error('Error: Provide a file target or --diff <path>');
      process.exit(1);

    } catch (err) {
      console.error(`\n❌ ${err.message}`);
      if (process.env.DEBUG) console.error(err.stack);
      process.exit(1);
    }
  });

// ─── audit command ────────────────────────────────────────────────────────────
program
  .command('audit <dir>')
  .description('Full stack audit of a service directory')
  .option('--out <format>', 'Output format(s): terminal, md, json, all', 'terminal')
  .action(async (dir, opts) => {
    try {
      const resolved = resolve(dir);
      console.log('⏳ Running stack audit...');

      // For audit mode, read all source files up to size limit
      const { glob } = await import('glob');
      const files = await glob(`${resolved}/**/*.{cs,ts,js,py,csproj}`, {
        ignore: ['**/node_modules/**', '**/bin/**', '**/obj/**', '**/.git/**', '**/dist/**'],
      });

      // Concatenate files with headers (up to 60k chars total)
      let combined = '';
      for (const f of files) {
        const content = readFileSync(f, 'utf8');
        combined += `\n\n// === FILE: ${f.replace(resolved, '')} ===\n${content}`;
        if (combined.length > 55000) { combined += '\n// [truncated — more files not shown]'; break; }
      }

      const result = await runReview({
        source:     combined,
        contextDir: resolved,
        mode:       'audit',
      });

      // Override filePath label for clarity
      result.filePath = dir;

      const formats = opts.out === 'all' ? ['terminal', 'md', 'json'] : opts.out.split(',').map(s => s.trim());
      if (formats.includes('terminal')) renderTerminal(result);
      if (formats.includes('json')) { const p = writeJsonReport(result); console.log(`📄 JSON: ${p}`); }
      if (formats.includes('md'))   { const p = writeMarkdownReport(result); console.log(`📝 MD: ${p}`); }

    } catch (err) {
      console.error(`\n❌ ${err.message}`);
      if (process.env.DEBUG) console.error(err.stack);
      process.exit(1);
    }
  });

// ─── serve command ────────────────────────────────────────────────────────────
program
  .command('serve')
  .description('Start the web UI at http://localhost:3847')
  .action(async () => {
    const { startServer } = await import('./ui/server.js');
    startServer();
  });

program.parse();