/**
 * progress.js
 * Terminal progress indicator for the review pipeline.
 *
 * Design decisions:
 *
 * 1. Writes to STDERR, not STDOUT.
 *    This keeps stdout clean for CI consumers, piped JSON, and --out flags.
 *    The spinner will not appear in redirected output (codeval review file.cs > out.txt).
 *
 * 2. ANSI-only, no dependencies.
 *    No ora, no listr, no chalk dependency here — raw ANSI codes so this module
 *    is safe to import from the engine without adding the chalk dep to non-reporter paths.
 *
 * 3. Auto-disabled when not a TTY.
 *    process.stderr.isTTY is false in CI pipelines, redirected output, and non-interactive
 *    shells. In those contexts the spinner is silently skipped; structured log lines are
 *    emitted instead so CI logs stay readable.
 *
 * 4. Step timing is tracked and reported.
 *    Each step records its own start time so the final summary line shows per-step
 *    durations — useful for spotting whether latency is in the static scan, the prompt
 *    build, or the API call.
 */
 
const IS_TTY = process.stderr.isTTY === true;
 
// ─── ANSI helpers (stderr-safe) ───────────────────────────────────────────────
const ESC   = '\x1b[';
const CLEAR_LINE  = `\r${ESC}2K`;           // carriage return + erase line
const HIDE_CURSOR = `${ESC}?25l`;
const SHOW_CURSOR = `${ESC}?25h`;
const CYAN   = IS_TTY ? `${ESC}36m` : '';
const GREEN  = IS_TTY ? `${ESC}32m` : '';
const YELLOW = IS_TTY ? `${ESC}33m` : '';
const RED    = IS_TTY ? `${ESC}31m` : '';
const DIM    = IS_TTY ? `${ESC}2m`  : '';
const BOLD   = IS_TTY ? `${ESC}1m`  : '';
const RESET  = IS_TTY ? `${ESC}0m`  : '';
 
const SPINNER_FRAMES = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'];
 
// ─── Step definitions — matches review-engine.js pipeline order ───────────────
export const STEPS = {
  LOAD:       { id: 'load',       label: 'Reading source'          },
  DETECT:     { id: 'detect',     label: 'Detecting stack'         },
  SCAN:       { id: 'scan',       label: 'Static scan'             },
  PROMPT:     { id: 'prompt',     label: 'Building prompt'         },
  API:        { id: 'api',        label: 'Waiting for AI response' },
  MERGE:      { id: 'merge',      label: 'Merging findings'        },
};
 
// ─── Progress tracker ─────────────────────────────────────────────────────────
 
export class ReviewProgress {
  constructor({ provider = 'anthropic', model = '', filePath = '' } = {}) {
    this._provider  = provider;
    this._model     = model;
    this._filePath  = filePath;
    this._steps     = [];       // { id, label, startMs, endMs, status }
    this._current   = null;
    this._frame     = 0;
    this._timer     = null;
    this._startMs   = Date.now();
  }
 
  /** Start tracking a pipeline step. */
  step(stepDef) {
    this._finishCurrent('done');
 
    const entry = {
      id:      stepDef.id,
      label:   stepDef.label,
      startMs: Date.now(),
      endMs:   null,
      status:  'running',
    };
    this._steps.push(entry);
    this._current = entry;
 
    if (IS_TTY) {
      if (!this._timer) this._startSpinner();
      this._render();
    } else {
      // Non-TTY: emit a plain log line so CI logs show progress
      process.stderr.write(`[codeval] ${stepDef.label}...\n`);
    }
 
    return this;
  }
 
  /** Mark current step as failed and stop the spinner. */
  fail(message) {
    this._finishCurrent('error');
    this._stopSpinner();
    if (IS_TTY) {
      process.stderr.write(`${CLEAR_LINE}${RED}✗${RESET} ${message}\n`);
    } else {
      process.stderr.write(`[codeval] ERROR: ${message}\n`);
    }
  }
 
  /** Mark all done, print final summary line. */
  done({ findings = 0, blockers = 0, majors = 0 } = {}) {
    this._finishCurrent('done');
    this._stopSpinner();
 
    const totalMs  = Date.now() - this._startMs;
    const apiStep  = this._steps.find(s => s.id === 'api');
    const apiMs    = apiStep ? (apiStep.endMs - apiStep.startMs) : 0;
    const scanStep = this._steps.find(s => s.id === 'scan');
    const scanMs   = scanStep ? (scanStep.endMs - scanStep.startMs) : 0;
 
    if (IS_TTY) {
      // Clear spinner line
      process.stderr.write(CLEAR_LINE);
 
      // Summary line
      const findingStr = blockers > 0
        ? `${RED}${blockers} blocker${blockers !== 1 ? 's' : ''}${RESET}`
        : majors > 0
          ? `${YELLOW}${majors} major${majors !== 1 ? 's' : ''}${RESET}`
          : `${GREEN}clean${RESET}`;
 
      process.stderr.write(
        `${GREEN}✓${RESET} ${BOLD}Review complete${RESET} ` +
        `${DIM}(${(totalMs / 1000).toFixed(1)}s total · ` +
        `scan ${scanMs}ms · api ${(apiMs / 1000).toFixed(1)}s)${RESET} ` +
        `— ${findingStr}\n`
      );
    } else {
      // Non-TTY summary
      const totalSec = (totalMs / 1000).toFixed(1);
      process.stderr.write(
        `[codeval] Done in ${totalSec}s — ` +
        `${findings} finding(s), ${blockers} blocker(s), ${majors} major(s)\n`
      );
    }
 
    return this;
  }
 
  // ── Private ──────────────────────────────────────────────────────────────────
 
  _finishCurrent(status) {
    if (this._current && this._current.status === 'running') {
      this._current.endMs  = Date.now();
      this._current.status = status;
      this._current = null;
    }
  }
 
  _startSpinner() {
    process.stderr.write(HIDE_CURSOR);
    this._timer = setInterval(() => {
      this._frame = (this._frame + 1) % SPINNER_FRAMES.length;
      this._render();
    }, 80);
  }
 
  _stopSpinner() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
    if (IS_TTY) process.stderr.write(SHOW_CURSOR);
  }
 
  _render() {
    if (!this._current) return;
 
    const spinner  = SPINNER_FRAMES[this._frame];
    const elapsed  = ((Date.now() - this._current.startMs) / 1000).toFixed(1);
    const label    = this._current.label;
 
    // Build completed steps mini-trail (last 3, dimmed)
    const done = this._steps
      .filter(s => s.status === 'done')
      .slice(-3)
      .map(s => `${DIM}${s.label} ${((s.endMs - s.startMs) / 1000).toFixed(1)}s${RESET}`)
      .join(` ${DIM}›${RESET} `);
 
    const trail = done ? `${done} ${DIM}›${RESET} ` : '';
 
    process.stderr.write(
      `${CLEAR_LINE}${CYAN}${spinner}${RESET} ${trail}${BOLD}${label}${RESET} ` +
      `${DIM}${elapsed}s${RESET}`
    );
  }
}
 
/**
 * Create a ReviewProgress instance pre-configured from the current config.
 * Import this in review-engine.js — avoids passing config through manually.
 */
export function createProgress(opts = {}) {
  return new ReviewProgress(opts);
}