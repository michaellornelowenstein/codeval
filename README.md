# codeval

**AI-Powered Backend Code Review Tool**
Version 0.1.0 MVP &nbsp;|&nbsp; .NET &nbsp;·&nbsp; Node.js/TypeScript &nbsp;·&nbsp; Python

---

## What It Is

`codeval` is a local CLI + web UI that runs AI-powered code reviews against backend source files or git diffs. Purpose-built for the MSI platform stack (.NET/C#, Node.js/TypeScript, Python) but works generically for any project in those languages.

Each review runs a deterministic static pre-scan (secrets, code smells) before any AI call, then sends a structured prompt to the Anthropic API and merges both result sets into a single severity-ranked findings report.

---

## Quick Start

### Prerequisites

- Node.js >= 20 (`node --version` to confirm)
- Anthropic API key (claude.ai → Settings → API Keys)

### Setup

```bash
cd judge
npm install
cp .env.example .env
# Set ANTHROPIC_API_KEY=sk-ant-... in .env
```

### Review a file

```bash
node src/cli.js review path/to/MyHandler.cs
```

### Review a git diff (piped from stdin)

```bash
git diff HEAD~1 | node src/cli.js review --diff -
```

### Open the web UI

```bash
node src/cli.js serve
# Navigate to http://localhost:3847
```

### Run all tests

```bash
node --test tests/**/*.test.js
```

---

## Directory Tree & Benchmark State

| Path | Purpose & Status |
| ------ | ----------------- |
| `bin/cr.js` | Shebang entrypoint — npm link ready |
| `src/cli.js` | Commander CLI: `review`, `audit`, `serve` subcommands |
| `src/config.js` | Env config loader — validates API key on startup |
| `src/analyzers/detector.js` | Stack detection: ext map + project root markers. Tests: 6/6 passing |
| `src/analyzers/static-scan.js` | Pre-scan: 10 secret patterns + 12 smell patterns. Tests: 9/9 passing. <5ms on 500-line files |
| `src/analyzers/prompt-builder.js` | System prompt + user message assembly. JSON schema enforced |
| `src/analyzers/anthropic-client.js` | `fetch()` wrapper — no SDK. Handles parse errors gracefully |
| `src/analyzers/review-engine.js` | Orchestrator: 5-step pipeline. Merges static + AI findings |
| `src/reporters/terminal-reporter.js` | Chalk terminal output — severity-colored, checklist table |
| `src/reporters/json-reporter.js` | JSON file output + CI exit codes (0/1/2) |
| `src/reporters/markdown-reporter.js` | GitHub-flavoured Markdown — paste-ready for PR comments |
| `src/ui/server.js` | Express + embedded SPA. No build step. Review history sidebar |
| `rules/conventions.md` | MSI platform conventions injected when `PLATFORM_PROFILE=msi` |
| `tests/static-scan.test.js` | 9 unit tests — all passing |
| `tests/detector.test.js` | 6 unit tests — all passing |
| `.env.example` | Config template — copy to `.env` |

---

## Review Pipeline

### Step 1 — Stack Detection (`detector.js`)

Inspects file extensions and project root markers (`package.json`, `.csproj`, `tsconfig.json`, `requirements.txt`) to identify which stacks are present. For multi-stack monorepos, multiple stacks are returned and used to filter smell patterns and contextualize the AI prompt.

### Step 2 — Static Pre-Scan (`static-scan.js`)

Runs deterministic regex patterns **locally** before any API call.

**Secret patterns** (10 built-in): AWS access/secret keys, Azure Storage keys, Azure SAS tokens, Anthropic/OpenAI API keys, generic JSON password fields, connection strings with embedded passwords, SendGrid keys, Stripe keys, PEM private key blocks, hardcoded Bearer tokens.

**Code smell patterns** (12 built-in, stack-filtered):

| Pattern | Severity | Stack |
| --------- | ---------- | ------- |
| `Thread.Sleep()` | MAJOR | .NET |
| `.Result` / `.Wait()` | MAJOR | .NET |
| Empty `catch` block | MAJOR | All |
| Bare `except:` | MAJOR | Python |
| Hardcoded localhost URL | MAJOR | All |
| `console.log/warn/error` | MINOR | Node/TS |
| `Console.WriteLine` | NIT | .NET |
| `print()` debug | NIT | Python |
| `: any` type | MINOR | Node/TS |
| Non-null assertion `!` | MINOR | Node/TS |
| `TODO` / `FIXME` | MINOR | All |

Secrets are **redacted in excerpts** before any output or API transmission.

### Step 3 — Prompt Assembly (`prompt-builder.js`)

Builds two messages sent to the API:

- **System prompt**: reviewer persona, severity scale, strict JSON output schema, MSI-specific rules addendum (when `PLATFORM_PROFILE=msi`), and team conventions doc (when `TEAM_CONVENTIONS` is set).
- **User message**: stack label, framework hints detected from project files, the static scan metadata block, and the source code truncated at 60,000 characters.

The JSON schema embedded in the system prompt makes every response machine-parseable without heuristics.

### Step 4 — API Call (`anthropic-client.js`)

Single non-streaming `POST` to `/v1/messages` using `fetch()`. Response text is stripped of any accidental markdown fences and parsed as JSON. On parse failure a structured error result is returned — the tool never crashes on a bad model response.

### Step 5 — Merge (`review-engine.js`)

Static scan findings are converted to the same `Finding` schema as AI findings and merged. All findings are tagged with `_source` (`static` or `ai`) and sorted by severity: `BLOCKER → MAJOR → MINOR → NIT → PRAISE`.

---

## Environment Variables

| Variable | Description |
| ---------- | ------------- |
| `ANTHROPIC_API_KEY` | **Required.** Your Anthropic API key (`sk-ant-...`) |
| `ANTHROPIC_MODEL` | Default: `claude-sonnet-4-20250514` |
| `ANTHROPIC_MAX_TOKENS` | Default: `4096`. Increase if reviews truncate. |
| `CR_PORT` | Default: `3847`. Web UI listen port. |
| `CR_OUTPUT_DIR` | Default: `./reviews`. Report save directory. |
| `TEAM_CONVENTIONS` | Optional path to a Markdown conventions doc injected into every prompt. |
| `MIN_COVERAGE` | Default: `80`. Test coverage threshold (prompt context only). |
| `EXTRA_SECRET_PATTERNS` | Comma-separated regex strings added to the built-in secret scanner. |
| `PLATFORM_PROFILE` | Default: `msi`. Set to `generic` to disable MSI-specific prompt rules. |

---

## CLI Reference

### `review` — single file

```bash
node src/cli.js review src/Handler.cs
node src/cli.js review src/Handler.cs --out md,json
```

### `review` — piped diff

```bash
git diff HEAD~1 | node src/cli.js review --diff -
node src/cli.js review --diff patch.diff --context ./src
```

### `audit` — full service directory

Concatenates all source files (up to 55k chars) and asks the model for a holistic assessment rather than a PR review.

```bash
node src/cli.js audit src/MSI.Core.Apis/
```

### `serve` — web UI

```bash
node src/cli.js serve
# http://localhost:3847
```

### Output formats (`--out`)

| Value | Effect |
| ------- | -------- |
| `terminal` | Default. Chalk-colored output to stdout. |
| `md` | Saves `.review.md` to `CR_OUTPUT_DIR`. |
| `json` | Saves `.review.json` to `CR_OUTPUT_DIR`. |
| `all` | All three formats. |

### CI mode (`--ci`)

Exits with code `0` (clean), `1` (MAJOR findings), or `2` (BLOCKER findings). Suitable for blocking merges in ADO pipelines.

```bash
node src/cli.js review src/Handler.cs --ci
```

---

## Web UI

The web UI is an embedded single-page app served by the Express server. No build step required.

Features:

- Paste source code or a diff and click **Run Review**

- Set mode (PR Review or Stack Audit) and file path label
- Findings grouped by severity with inline descriptions and suggestions
- Checklist summary panel with PASS/FAIL/WARN indicators
- Rendered and raw Markdown tabs for the full report
- Sidebar listing all saved reviews from `CR_OUTPUT_DIR`

---

## MSI Platform Profile

When `PLATFORM_PROFILE=msi` (the default), these rules are injected into every AI prompt, grounded in known findings from the current codebase audit:

| Finding | Severity | Rationale |
| --------- | ---------- | ----------- |
| Committed credentials in test JSON files | **BLOCKER** | Active highest-priority security gap |
| Tenant-specific logic in shared core library | **MAJOR** | 41 WebLogging classes anti-pattern |
| Missing MediatR handler DI registration | **BLOCKER** | Silent runtime failure |
| Missing Polly bulkhead/retry on external HTTP | **MAJOR** | All 30+ external integrations affected |
| Queue handler without idempotency check | **MAJOR** | 40+ queue topology |
| AcordBM.cs divergence between repos | **MAJOR** | 18,000 line dual-copy maintenance risk |
| Gen1/Gen2 bypass of Gen3 routing | **MAJOR** | Blocks clean migration path |
| Hardcoded insurance domain values | **BLOCKER** | Regulatory and financial exposure |

---

## Benchmarks (MVP Baseline)

| Metric | Value |
| -------- | ------- |
| Static scan — 500-line file | < 5ms (local, no API) |
| Full review — API round-trip | 10–20 seconds |
| Unit test suite — 15 tests | < 300ms |
| Web UI cold start | < 1 second |
| Max source passed to API | 60,000 characters (hard truncation) |
| Context window headroom | ~175,000 tokens remaining at 60k chars |
| CI exit codes | `0` = clean, `1` = MAJOR found, `2` = BLOCKER found |

---

## Adding a New Stack

Three files to change — nothing else:

1. **`detector.js`** — add extensions to `EXT_MAP` and a new `Stack` constant
2. **`static-scan.js`** — add smell patterns with a `stacks` filter array for the new language
3. **`prompt-builder.js`** — add framework hints and an optional stack-specific prompt addendum

No changes needed to the review engine, reporters, or web UI.

---

## Key Design Decisions

### No SDK — raw `fetch()`

Uses `fetch()` directly instead of the Anthropic TypeScript SDK. Keeps the dependency footprint minimal and the network call trivially readable. The tradeoff is manual handling of API version headers and JSON extraction — both are under 10 lines.

### Static scan before API call — secrets never sent verbatim

Secret detection is always local. Found values are redacted in excerpts before display and before any API transmission. Safe to run against files that may contain live credentials — though those credentials must be rotated immediately upon detection.

### JSON schema in system prompt

Enforcing a strict JSON output schema in the system prompt rather than using function calling / tool use gives consistent structured output without requiring a beta API tier. The parse-error fallback ensures the tool never crashes on a bad model response.

### Merge, not deduplicate

Static findings are merged alongside AI findings rather than deduplicated. The model is instructed not to repeat static findings, but if it does, the duplication is visible and explicit rather than silently dropped. The `_source` tag in JSON output makes provenance unambiguous.

---

## Roadmap

### Near-term

- `npm link` support (`cr` command globally available)
- File watcher mode: auto-review on save (`chokidar` already installed)
- GitHub PR integration: fetch diff from PR URL via GitHub API
- Linear ticket integration: post review as comment via Linear MCP

### Medium-term

- DOCX report output alongside Markdown
- Historical trending: track BLOCKER/MAJOR counts per file over time
- Per-reviewer persona config (junior reviewer vs. security audit vs. architecture review)
- ADO pipeline YAML snippet for CI gate integration

### Longer-term

- Go and Java stack support (3-file change per stack — see Adding a New Stack above)
- Batch review: all changed files in a branch in one run
- Coverage integration: read `dotnet test --collect` or `jest --coverage` output and inject into prompt
