#!/usr/bin/env bash
# =============================================================================
# codeval — Demo Shell Script
# Run this file as a walkthrough guide, or paste blocks one at a time.
# Each section is a self-contained demo story.
# =============================================================================
#
# PREREQS (run once, not part of the demo):
#
#   cd /path/to/code-reviewer
#   mv src/analyzers/detector..js src/analyzers/detector.js   # fix typo if present
#   npm install
#   cp .env.example .env
#   # → edit .env: set ANTHROPIC_API_KEY=sk-ant-...
#   npm link
#   codeval --version    # should print 0.1.0
#
# =============================================================================


# ─── 0. Sanity check ──────────────────────────────────────────────────────────

codeval --version
# expected: 0.1.0

codeval --help
# expected: usage + subcommands (review, audit, serve)


# ─── 1. Catch a committed credential ─────────────────────────────────────────
# Story: dev accidentally hardcodes a prod password. Static scan catches it
#        in <5ms before the API is even called.

codeval review demo/samples/quoteService.bad.ts
# expected:
#   ╔══ CODE REVIEW ═══...
#   Provider: anthropic  (claude-sonnet-4-20250514)
#   BLOCKER (2)
#     [BLOCKER] Secret detected: Anthropic API Key  line 8
#     [BLOCKER] Secret detected: OpenAI API Key     line 11
#   MAJOR (3-4)
#     any type, fire-and-forget, no error handling
#   Merge Recommendation: REQUEST_CHANGES


# ─── 2. The clean version passes ──────────────────────────────────────────────
# Story: same feature, written properly — should get approved.

codeval review demo/samples/quoteService.good.ts
# expected:
#   BLOCKER (0)
#   MAJOR   (0)
#   Merge Recommendation: APPROVE


# ─── 3. Bad vs good — side by side (C# edition) ───────────────────────────────
# Story: show the contrast between two implementations of the same handler.

codeval review demo/samples/PolicyRenewalHandler.bad.cs
# expected:
#   BLOCKER: hardcoded password + hardcoded rate factor
#   MAJOR:   Thread.Sleep, .Result, empty catch, no Polly
#   Merge Recommendation: REQUEST_CHANGES

codeval review demo/samples/PolicyRenewalHandler.good.cs
# expected:
#   Result<T> pattern, OTel span, structured logging, injected Polly client
#   Merge Recommendation: APPROVE


# ─── 4. Python — silent failures ──────────────────────────────────────────────
# Story: script that loses claims silently, runs code on import, bare excepts.

codeval review demo/samples/claims_processor.bad.py
# expected:
#   BLOCKER (0) — no secrets
#   MAJOR:  bare except, mutable default arg, script-level execution, no status check
#   Merge Recommendation: REQUEST_CHANGES


# ─── 5. Review a git diff — security blocker ──────────────────────────────────
# Story: PR review workflow — pipe a diff directly into codeval.

codeval review --diff demo/diffs/01-security-blocker.diff
# expected:
#   BLOCKER: production password in AppSettings.cs
#   BLOCKER: LexisNexis secret committed
#   MAJOR:   Console.WriteLine debug, HACK comment / bypass cache
#   Merge Recommendation: REQUEST_CHANGES


# ─── 6. Review a git diff — clean refactor ────────────────────────────────────
# Story: well-structured PR removes antipatterns, adds tests and OTel.

codeval review --diff demo/diffs/02-clean-refactor.diff
# expected:
#   PRAISE: tests added, OTel instrumentation, Result<T> adoption
#   Checklist: Tests=PASS, Observability=PASS, Security=PASS
#   Merge Recommendation: APPROVE


# ─── 7. Review a git diff — mixed quality TS PR ───────────────────────────────
# Story: new feature has good intent but ships a credential and bad tests.

codeval review --diff demo/diffs/03-ts-mixed-quality.diff
# expected:
#   BLOCKER: SendGrid API key committed
#   MAJOR:   fire-and-forget webhook, sequential bulkNotify, no mocks in tests
#   Merge Recommendation: REQUEST_CHANGES


# ─── 8. Real pipe from git diff ───────────────────────────────────────────────
# Story: actual git workflow — works on any real repo.
# (Run this from inside a git repo that has recent changes)

git diff HEAD~1 | codeval review --diff -
# expected: review of whatever changed in the last commit


# ─── 9. Save reports for sharing ──────────────────────────────────────────────
# Story: produce a Markdown report to paste into a Linear ticket or PR comment.

codeval review demo/samples/PolicyRenewalHandler.bad.cs --out md,json
# expected:
#   📝 Markdown report saved: ./reviews/2026-...-PolicyRenewalHandler.bad.cs.review.md
#   📄 JSON report saved:     ./reviews/2026-...-PolicyRenewalHandler.bad.cs.review.json

cat reviews/*.review.md | head -60
# shows the formatted Markdown report


# ─── 10. Full stack audit of a directory ──────────────────────────────────────
# Story: holistic review of an entire service — not just a single file.

codeval audit demo/samples/
# expected: multi-file analysis, summary of overall service health
#           flags patterns across all files in aggregate


# ─── 11. CI mode — non-zero exit on blockers ──────────────────────────────────
# Story: how you'd wire this into an ADO or GitHub Actions pipeline.

codeval review demo/samples/quoteService.bad.ts --ci
echo "Exit code: $?"
# expected: Exit code: 2  (BLOCKER found)

codeval review demo/samples/quoteService.good.ts --ci
echo "Exit code: $?"
# expected: Exit code: 0  (clean)


# ─── 12. Switch AI provider on the fly ────────────────────────────────────────
# Story: codeval is not Anthropic-only — swap provider without changing code.

AI_PROVIDER=openai codeval review demo/samples/quoteService.good.ts
# expected: same review, header shows: Provider: openai  (gpt-4o)

AI_PROVIDER=anthropic codeval review demo/samples/quoteService.good.ts
# expected: header shows: Provider: anthropic  (claude-sonnet-4-20250514)

# FREE option — Ollama runs locally, no API key, no cost
# Prereq: brew install ollama && ollama pull llama3.2
AI_PROVIDER=ollama codeval review demo/samples/quoteService.bad.ts
# expected: same review pipeline, header shows: Provider: ollama  (llama3.2)
#           slower than cloud APIs but completely free and offline-capable


# ─── 13. Web UI ───────────────────────────────────────────────────────────────
# Story: paste-and-click UI for reviewing without the terminal.
# Open http://localhost:3847 in a browser while this runs.

codeval serve
# → paste any content from demo/samples/ into the text area
# → review history appears in the left sidebar
# → rendered Markdown tab shows paste-ready report


# ─── 14. Full automated demo run ──────────────────────────────────────────────
# Story: run all 8 demo scenarios in sequence with a summary table.

node demo/run-demo.js --fast
# expected: 8 reviews, summary table:
#   Demo 1  quoteService.bad       REQUEST_CHANGES   2 blockers
#   Demo 2  quoteService.good      APPROVE           0 blockers
#   Demo 3  PolicyRenewal.bad      REQUEST_CHANGES   2 blockers
#   Demo 4  PolicyRenewal.good     APPROVE           0 blockers
#   Demo 5  claims_processor.bad   REQUEST_CHANGES   0 blockers
#   Demo 6  diff: security         REQUEST_CHANGES   2 blockers
#   Demo 7  diff: clean refactor   APPROVE           0 blockers
#   Demo 8  diff: ts mixed         REQUEST_CHANGES   1 blocker