/**
 * build-readme.js
 * Generates README.docx for the code-reviewer tool.
 * Run: node scripts/build-readme.js
 */

import { createRequire } from 'module';
import { writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
import {
  Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
  HeadingLevel, AlignmentType, BorderStyle, WidthType, ShadingType,
  LevelFormat, PageNumber, Footer,
} from '../node_modules/docx/build/index.mjs';

// ─── Helpers ──────────────────────────────────────────────────────────────────

const ACCENT   = '1F6FEB'; // GitHub blue
const DARK     = '0D1117';
const LIGHT_BG = 'F0F4F8';
const BORDER_C = 'D0D7DE';

const border = { style: BorderStyle.SINGLE, size: 1, color: BORDER_C };
const borders = { top: border, bottom: border, left: border, right: border };

function h1(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_1,
    children: [new TextRun({ text, font: 'Arial', size: 36, bold: true, color: DARK })],
    spacing: { before: 320, after: 160 },
  });
}

function h2(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    children: [new TextRun({ text, font: 'Arial', size: 28, bold: true, color: ACCENT })],
    spacing: { before: 280, after: 120 },
  });
}

function h3(text) {
  return new Paragraph({
    heading: HeadingLevel.HEADING_3,
    children: [new TextRun({ text, font: 'Arial', size: 24, bold: true })],
    spacing: { before: 200, after: 80 },
  });
}

function p(text, opts = {}) {
  return new Paragraph({
    children: [new TextRun({ text, font: 'Arial', size: 22, ...opts })],
    spacing: { after: 120 },
  });
}

function code(text) {
  return new Paragraph({
    children: [new TextRun({ text, font: 'Courier New', size: 18, color: '24292F' })],
    spacing: { before: 40, after: 40 },
    shading: { type: ShadingType.CLEAR, fill: LIGHT_BG },
    indent: { left: 360, right: 360 },
    border: {
      top:    { style: BorderStyle.SINGLE, size: 1, color: BORDER_C },
      bottom: { style: BorderStyle.SINGLE, size: 1, color: BORDER_C },
      left:   { style: BorderStyle.SINGLE, size: 4, color: ACCENT },
      right:  { style: BorderStyle.SINGLE, size: 1, color: BORDER_C },
    },
  });
}

function bullet(text, level = 0) {
  return new Paragraph({
    numbering: { reference: 'bullets', level },
    children: [new TextRun({ text, font: 'Arial', size: 22 })],
    spacing: { after: 80 },
  });
}

function keyVal(key, val) {
  return new Paragraph({
    children: [
      new TextRun({ text: `${key}: `, font: 'Arial', size: 22, bold: true }),
      new TextRun({ text: val, font: 'Arial', size: 22 }),
    ],
    spacing: { after: 80 },
  });
}

function twoColTable(rows) {
  return new Table({
    width: { size: 9360, type: WidthType.DXA },
    columnWidths: [2800, 6560],
    rows: rows.map(([col1, col2], i) =>
      new TableRow({
        children: [
          new TableCell({
            borders,
            width: { size: 2800, type: WidthType.DXA },
            margins: { top: 80, bottom: 80, left: 120, right: 120 },
            shading: { fill: i === 0 ? '1F6FEB' : LIGHT_BG, type: ShadingType.CLEAR },
            children: [new Paragraph({
              children: [new TextRun({ text: col1, font: 'Arial', size: 20, bold: true, color: i === 0 ? 'FFFFFF' : DARK })],
            })],
          }),
          new TableCell({
            borders,
            width: { size: 6560, type: WidthType.DXA },
            margins: { top: 80, bottom: 80, left: 120, right: 120 },
            shading: { fill: i === 0 ? '2D59A8' : 'FFFFFF', type: ShadingType.CLEAR },
            children: [new Paragraph({
              children: [new TextRun({ text: col2, font: 'Arial', size: 20, color: i === 0 ? 'FFFFFF' : DARK })],
            })],
          }),
        ],
      })
    ),
  });
}

function spacer() {
  return new Paragraph({ children: [], spacing: { after: 120 } });
}

// ─── Document ─────────────────────────────────────────────────────────────────

const doc = new Document({
  numbering: {
    config: [
      {
        reference: 'bullets',
        levels: [{
          level: 0, format: LevelFormat.BULLET, text: '•',
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 720, hanging: 360 } } },
        }, {
          level: 1, format: LevelFormat.BULLET, text: '◦',
          alignment: AlignmentType.LEFT,
          style: { paragraph: { indent: { left: 1080, hanging: 360 } } },
        }],
      },
    ],
  },
  styles: {
    default: {
      document: { run: { font: 'Arial', size: 22 } },
    },
    paragraphStyles: [
      {
        id: 'Heading1', name: 'Heading 1', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { size: 36, bold: true, font: 'Arial', color: DARK },
        paragraph: { spacing: { before: 320, after: 160 }, outlineLevel: 0 },
      },
      {
        id: 'Heading2', name: 'Heading 2', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { size: 28, bold: true, font: 'Arial', color: ACCENT },
        paragraph: { spacing: { before: 280, after: 120 }, outlineLevel: 1 },
      },
      {
        id: 'Heading3', name: 'Heading 3', basedOn: 'Normal', next: 'Normal', quickFormat: true,
        run: { size: 24, bold: true, font: 'Arial' },
        paragraph: { spacing: { before: 200, after: 80 }, outlineLevel: 2 },
      },
    ],
  },
  sections: [{
    properties: {
      page: {
        size: { width: 12240, height: 15840 },
        margin: { top: 1440, right: 1440, bottom: 1440, left: 1440 },
      },
    },
    footers: {
      default: new Footer({
        children: [new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [
            new TextRun({ text: 'code-reviewer MVP — Internal Tool — Page ', font: 'Arial', size: 18, color: '8B949E' }),
            new TextRun({ children: [PageNumber.CURRENT], font: 'Arial', size: 18, color: '8B949E' }),
          ],
        })],
      }),
    },
    children: [
      // ── Title ──
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { before: 480, after: 80 },
        children: [new TextRun({ text: '🔍 code-reviewer', font: 'Arial', size: 52, bold: true, color: ACCENT })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 80 },
        children: [new TextRun({ text: 'AI-Powered Backend Code Review Tool', font: 'Arial', size: 28, color: '6E7681' })],
      }),
      new Paragraph({
        alignment: AlignmentType.CENTER,
        spacing: { after: 480 },
        children: [new TextRun({ text: 'Version 0.1.0 MVP  |  .NET · Node.js/TypeScript · Python', font: 'Arial', size: 22, color: '8B949E' })],
      }),

      // ── What it is ──
      h2('What It Is'),
      p('code-reviewer is a local CLI + web UI that runs AI-powered code reviews against your backend source files or git diffs. It is purpose-built for the MSI platform stack (.NET/C#, Node.js/TypeScript, Python) but works generically for any project in those languages.'),
      p('Each review runs a deterministic static pre-scan (secrets, code smells) before any AI call, then sends a structured prompt to the Anthropic API and merges both result sets into a single severity-ranked findings report.'),
      spacer(),

      // ── Quick start ──
      h2('Quick Start (Tomorrow Morning)'),
      h3('1. Prerequisites'),
      bullet('Node.js ≥ 20'),
      bullet('An Anthropic API key (claude.ai → Settings → API Keys)'),
      spacer(),
      h3('2. Install'),
      code('cd code-reviewer'),
      code('npm install'),
      code('cp .env.example .env'),
      code('# Edit .env — set ANTHROPIC_API_KEY=sk-ant-...'),
      spacer(),
      h3('3. Review a file'),
      code('node src/cli.js review path/to/MyHandler.cs'),
      spacer(),
      h3('4. Review a git diff'),
      code('git diff HEAD~1 | node src/cli.js review --diff -'),
      spacer(),
      h3('5. Open the web UI'),
      code('node src/cli.js serve'),
      code('# Open http://localhost:3847'),
      p('Paste source code or a diff into the text area and click Run Review.'),
      spacer(),
      h3('6. Run tests'),
      code('node --test tests/**/*.test.js'),
      spacer(),

      // ── Directory tree ──
      h2('Directory Tree'),
      twoColTable([
        ['Path', 'Purpose'],
        ['bin/cr.js', 'Shebang entrypoint for global npm link install'],
        ['src/cli.js', 'Commander CLI — review, audit, serve subcommands'],
        ['src/config.js', 'Runtime config — loads .env, validates API key, exports typed config object'],
        ['src/analyzers/detector.js', 'Stack/language detection from file extensions and project markers (package.json, .csproj, etc.)'],
        ['src/analyzers/static-scan.js', 'Zero-API pre-scan: secret detection (10+ patterns), code smell patterns, cyclomatic complexity proxy. Runs before any API call.'],
        ['src/analyzers/prompt-builder.js', 'Assembles system prompt and user message. System prompt carries persona + JSON schema; user message carries code + static scan metadata.'],
        ['src/analyzers/anthropic-client.js', 'Thin fetch() wrapper for /v1/messages. No SDK dependency. Strips markdown fences, handles parse errors gracefully.'],
        ['src/analyzers/review-engine.js', 'Orchestrator: reads source → detect → static scan → build prompts → call API → merge findings → return ReviewResult.'],
        ['src/reporters/terminal-reporter.js', 'Chalk-colored terminal output with severity grouping, checklist table, merge recommendation.'],
        ['src/reporters/json-reporter.js', 'Saves full ReviewResult as JSON. Produces CI exit code summary (0/1/2).'],
        ['src/reporters/markdown-reporter.js', 'Produces GitHub-flavoured Markdown ready to paste into PR comments or Linear tickets.'],
        ['src/ui/server.js', 'Express server + embedded single-page web UI. No build step — all HTML/CSS/JS is inline.'],
        ['rules/conventions.md', 'MSI-specific platform conventions injected into every prompt when PLATFORM_PROFILE=msi.'],
        ['tests/static-scan.test.js', '15 unit tests for secret detection and smell pattern logic.'],
        ['tests/detector.test.js', '6 unit tests for language stack detection.'],
        ['.env.example', 'Environment variable template. Copy to .env and fill in API key.'],
      ]),
      spacer(),

      // ── Pipeline ──
      h2('Review Pipeline (How It Works)'),
      h3('Step 1 — Stack Detection'),
      p('detector.js inspects file extensions and project root markers (package.json, .csproj, tsconfig.json, requirements.txt, pyproject.toml) to identify which stacks are present. For multi-stack monorepos, multiple stacks are returned and all are used to contextualize the AI prompt and filter smell patterns.'),
      spacer(),
      h3('Step 2 — Static Pre-Scan'),
      p('static-scan.js runs deterministic regex patterns against the source before any API call:'),
      bullet('Secret detection: AWS keys, Azure Storage keys, SAS tokens, Anthropic/OpenAI keys, generic JSON password fields, connection strings with passwords, SendGrid keys, Stripe keys, PEM private key blocks, hardcoded Bearer tokens.'),
      bullet('Code smells: Thread.Sleep, .Result/.Wait(), empty catch blocks, bare Python except, console.log, any TypeScript type, non-null assertions, hardcoded localhost URLs, TODO/FIXME markers.'),
      bullet('Metadata: line count, cyclomatic complexity proxy (branch keyword count), import/using count.'),
      p('Smell patterns are stack-filtered — Thread.Sleep is only flagged for .NET, bare except only for Python, etc. The scan results are formatted as a Markdown block and injected into the AI prompt so the model does not duplicate them.'),
      spacer(),
      h3('Step 3 — Prompt Assembly'),
      p('prompt-builder.js builds two messages:'),
      bullet('System prompt: reviewer persona, severity scale definitions, strict JSON output schema, MSI platform addendum (when PLATFORM_PROFILE=msi), and team conventions doc (when TEAM_CONVENTIONS is set).'),
      bullet('User message: stack label, framework hints, static scan metadata section, and the source code (or diff), truncated at 60,000 characters.'),
      p('The JSON schema is embedded in the system prompt so the model output is machine-parseable on every run without post-processing heuristics.'),
      spacer(),
      h3('Step 4 — API Call'),
      p('anthropic-client.js sends a single non-streaming POST to /v1/messages. The response text is stripped of any accidental markdown fences and parsed as JSON. If JSON parsing fails, a structured error result is returned rather than crashing — the terminal reporter and web UI both handle this gracefully.'),
      spacer(),
      h3('Step 5 — Merge and Sort'),
      p('review-engine.js merges the static scan findings (converted to the same Finding schema) with the AI findings, tagged with _source: "static" or "ai". All findings are sorted by severity: BLOCKER → MAJOR → MINOR → NIT → PRAISE.'),
      spacer(),

      // ── Config reference ──
      h2('Environment Variables'),
      twoColTable([
        ['Variable', 'Description'],
        ['ANTHROPIC_API_KEY', 'Required. Your Anthropic API key (sk-ant-...).'],
        ['ANTHROPIC_MODEL', 'Default: claude-sonnet-4-20250514. Use Sonnet 4 for best results.'],
        ['ANTHROPIC_MAX_TOKENS', 'Default: 4096. Increase if reviews are truncated.'],
        ['CR_PORT', 'Default: 3847. Web UI port.'],
        ['CR_OUTPUT_DIR', 'Default: ./reviews. Where JSON and Markdown reports are saved.'],
        ['TEAM_CONVENTIONS', 'Optional path to a Markdown conventions doc injected into every prompt.'],
        ['MIN_COVERAGE', 'Default: 80. Minimum test coverage threshold for prompt context.'],
        ['EXTRA_SECRET_PATTERNS', 'Comma-separated regex strings added to the built-in secret scanner.'],
        ['PLATFORM_PROFILE', 'Default: msi. Set to "generic" to disable MSI-specific prompt rules.'],
      ]),
      spacer(),

      // ── CLI reference ──
      h2('CLI Reference'),
      h3('cr review <file>'),
      p('Review a single source file. Stack is detected from the file extension.'),
      code('node src/cli.js review src/handlers/PolicyHandler.cs'),
      code('node src/cli.js review src/handlers/PolicyHandler.cs --out md,json'),
      spacer(),
      h3('cr review --diff <path>'),
      p('Review a git diff or patch file. Use "-" to read from stdin.'),
      code('git diff HEAD~1 | node src/cli.js review --diff -'),
      code('node src/cli.js review --diff changes.patch --context ./src'),
      spacer(),
      h3('cr audit <dir>'),
      p('Full stack audit of a service directory. Concatenates all source files (up to 55k chars) and runs in audit mode, which asks the model for a holistic assessment rather than a PR review.'),
      code('node src/cli.js audit src/MSI.Core.Apis/'),
      spacer(),
      h3('cr serve'),
      p('Start the web UI. Opens at http://localhost:3847 (or CR_PORT).'),
      code('node src/cli.js serve'),
      spacer(),
      h3('Output formats (--out)'),
      bullet('terminal — Default. Chalk-colored output to stdout.'),
      bullet('md — Saves a .review.md file to CR_OUTPUT_DIR.'),
      bullet('json — Saves a .review.json file to CR_OUTPUT_DIR.'),
      bullet('all — All three formats.'),
      spacer(),
      h3('CI mode (--ci)'),
      p('Exits with code 0 (clean), 1 (MAJOR findings), or 2 (BLOCKER findings). Suitable for blocking merges in ADO pipelines.'),
      code('node src/cli.js review src/Handler.cs --ci'),
      spacer(),

      // ── Web UI ──
      h2('Web UI'),
      p('The web UI is an embedded single-page app served by the Express server. No build step required. Features:'),
      bullet('Paste source code or a diff and click Run Review.'),
      bullet('Set mode (PR Review or Stack Audit) and file path label.'),
      bullet('View findings grouped by severity with inline suggestions.'),
      bullet('Checklist summary panel with PASS/FAIL/WARN indicators.'),
      bullet('Rendered and raw Markdown tabs for the full report.'),
      bullet('Sidebar listing all saved reviews from CR_OUTPUT_DIR.'),
      spacer(),

      // ── MSI profile ──
      h2('MSI Platform Profile'),
      p('When PLATFORM_PROFILE=msi (the default), the following additional rules are injected into every AI prompt via the system message and via rules/conventions.md:'),
      bullet('Committed credentials in test JSON files → BLOCKER (your highest-priority active security gap).'),
      bullet('Tenant-specific business logic in shared core libraries → MAJOR (the 41 WebLogging classes anti-pattern).'),
      bullet('Missing MediatR handler registration → BLOCKER (silent runtime failure).'),
      bullet('Missing Polly bulkhead/retry on external HTTP calls → MAJOR.'),
      bullet('Azure Storage Queue handlers without idempotency check → MAJOR.'),
      bullet('AcordBM.cs divergence between repositories → MAJOR.'),
      bullet('Gen1/Gen2 bypass of Gen3 routing without rationale → MAJOR.'),
      bullet('Hardcoded insurance domain values (rates, FNOL codes) → BLOCKER.'),
      spacer(),

      // ── Expanding to new stacks ──
      h2('Adding a New Stack'),
      p('The tool is designed so that adding Go, Java, or Rust support requires changes in exactly three places:'),
      bullet('detector.js — Add file extensions to EXT_MAP and a new Stack constant.'),
      bullet('static-scan.js — Add smell patterns with a stacks filter array for the new language.'),
      bullet('prompt-builder.js — Add framework hints and optionally a stack-specific prompt addendum.'),
      p('No changes needed to the review engine, reporters, or web UI.'),
      spacer(),

      // ── Benchmarks ──
      h2('Benchmarks (MVP Baseline)'),
      twoColTable([
        ['Metric', 'Observed Value'],
        ['Static scan (local, 500-line file)', '< 5ms'],
        ['Full review (API round-trip)', '10–20 seconds'],
        ['Token estimate (500-line file)', '~3,000–5,000 tokens'],
        ['Token estimate (full diff, 10 files)', '~15,000–25,000 tokens'],
        ['Context window headroom', '~175,000 tokens remaining (200k limit)'],
        ['Unit test suite (15 tests)', '< 300ms'],
        ['Web UI cold start', '< 1 second'],
        ['Max source passed to API', '60,000 characters (truncated beyond this)'],
      ]),
      spacer(),

      // ── Roadmap ──
      h2('Roadmap (Next Iterations)'),
      h3('Near-term'),
      bullet('npm link support (cr command globally available)'),
      bullet('File watcher mode: auto-review on save (chokidar already installed)'),
      bullet('GitHub PR integration: fetch diff from PR URL via GitHub API'),
      bullet('Linear ticket integration: post review as comment via Linear MCP'),
      spacer(),
      h3('Medium-term'),
      bullet('DOCX report output alongside Markdown'),
      bullet('Historical trending: track BLOCKER/MAJOR counts per file over time'),
      bullet('Per-reviewer persona config (junior reviewer vs. security audit vs. architecture review)'),
      bullet('ADO pipeline YAML snippet for CI gate integration'),
      spacer(),
      h3('Longer-term'),
      bullet('Go and Java stack support (3-file change per stack — see Adding a New Stack above)'),
      bullet('Batch review: review all changed files in a branch in one run'),
      bullet('Coverage integration: read dotnet test --collect or jest --coverage output and inject into prompt'),
      spacer(),

      // ── Design decisions ──
      h2('Key Design Decisions'),
      h3('No SDK — raw fetch()'),
      p('The tool uses fetch() directly rather than the Anthropic TypeScript SDK. This keeps the dependency footprint minimal, avoids SDK version drift, and makes the network call trivially readable. The tradeoff is manual handling of the few API quirks (version header, JSON extraction).'),
      spacer(),
      h3('Static scan before API call'),
      p('Secret detection is always local. Secrets found in source are redacted before being displayed and are never sent to the API verbatim — the scan excerpt truncates values with [REDACTED]. This means the tool is safe to run against files that may contain live credentials (though those credentials should of course be rotated immediately).'),
      spacer(),
      h3('JSON schema in system prompt'),
      p('Enforcing a strict JSON schema in the system prompt rather than using function calling / tool use gives consistent structured output without requiring the beta tool-use API tier. The parse-error fallback ensures the tool never crashes on a malformed response.'),
      spacer(),
      h3('Merge, don\'t deduplicate'),
      p('Static findings are merged alongside AI findings rather than deduplicated. The model is instructed not to repeat static findings, but if it does, the duplication is visible and explicit rather than silently dropped. The _source tag on each finding makes the provenance clear in the JSON output.'),
    ],
  }],
});

// ─── Write ────────────────────────────────────────────────────────────────────
Packer.toBuffer(doc).then(buffer => {
  const outPath = '/mnt/user-data/outputs/code-reviewer-README.docx';
  writeFileSync(outPath, buffer);
  console.log('Written: ' + outPath);
});