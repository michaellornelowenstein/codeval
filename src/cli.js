#!/usr/bin/env node
/**
 * cli.js — Command Line Interface
 *
 * Commands:
 *   cr review <file|dir>           Review a single file or directory
 *   cr review --diff <patch-file>  Review a git diff / patch
 *   cr audit  <dir>                Full stack audit of a service directory
 *   cr serve                       Start the web UI
 *
 * Examples:
 *   cr review src/handlers/PolicyHandler.cs
 *   git diff HEAD~1 | cr review --diff -
 *   cr audit src/MSI.Core.Apis/
 *   cr review src/ --out md         Save markdown report
 */

import { Command } from 'commander';
import { readFileSync } from 'fs';
import { resolve } from 'path';

import { runReview } from './analyzers/review-engine.js';
import { renderTerminal } from './reporters/terminal-reporter.js';
import { writeJsonReport, ciSummary } from './reporters/json-reporter.js';
import { writeMarkdownReport } from './reporters/markdown-reporter.js';

const program = new Command();

program
  .name('cr')
  .description('AI-powered backend code reviewer — .NET, Node/TS, Python')
  .version('0.1.0');

// ─── review command ───────────────────────────────────────────────────────────
program
  .command('review [target]')
  .description('Review a source file, directory, or piped diff')
  .option('--diff <path>', 'Path to a diff/patch file (use "-" for stdin)')
  .option('--out <format>', 'Output format(s): terminal, md, json, all', 'terminal')
  .option('--context <dir>', 'Project root for stack detection')
  .option('--ci', 'CI mode: exit with code 1 on MAJOR, 2 on BLOCKER')
  .action(async (target, opts) => {
    try {
      let input = { mode: 'review' };

      if (opts.diff) {
        const diffText = opts.diff === '-'
          ? readFileSync('/dev/stdin', 'utf8')
          : readFileSync(resolve(opts.diff), 'utf8');
        input.diff = diffText;
        input.contextDir = opts.context ? resolve(opts.context) : process.cwd();
      } else if (target) {
        const resolved = resolve(target);
        input.filePath   = resolved;
        input.contextDir = opts.context ? resolve(opts.context) : resolved.replace(/\/[^/]+$/, '');
      } else {
        console.error('Error: Provide a file/directory target or --diff <path>');
        process.exit(1);
      }

      console.log('⏳ Running review...');
      const result = await runReview(input);

      const formats = opts.out === 'all' ? ['terminal', 'md', 'json'] : opts.out.split(',').map(s => s.trim());

      if (formats.includes('terminal')) renderTerminal(result);

      if (formats.includes('json')) {
        const p = writeJsonReport(result);
        console.log(`📄 JSON report saved: ${p}`);
      }

      if (formats.includes('md')) {
        const p = writeMarkdownReport(result);
        console.log(`📝 Markdown report saved: ${p}`);
      }

      if (opts.ci) {
        const summary = ciSummary(result);
        console.log(`\nCI Summary: ${summary.blockers} blocker(s), ${summary.majors} major(s)`);
        process.exit(summary.exitCode);
      }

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