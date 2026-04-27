/**
 * server.js
 * Lightweight Express server powering the local web UI.
 *
 * Routes:
 *   GET  /              → Web UI (single-page HTML)
 *   GET  /api/reviews   → List all saved review JSON files
 *   GET  /api/reviews/:id → Get a specific review result
 *   POST /api/review    → Trigger a new review (body: { source, filePath, mode })
 *   GET  /api/status    → Health check + config summary
 */

import express from 'express';
import { readFileSync, readdirSync, existsSync } from 'fs';
import { join, basename } from 'path';
import { config } from '../config.js';
import { runReview } from '../analyzers/review-engine.js';
import { writeJsonReport } from '../reporters/json-reporter.js';
import { buildMarkdown } from '../reporters/markdown-reporter.js';

export function startServer() {
  const app = express();
  app.use(express.json({ limit: '2mb' }));

  // ── Static UI ───────────────────────────────────────────────────────────────
  app.get('/', (req, res) => {
    res.setHeader('Content-Type', 'text/html');
    res.send(UI_HTML);
  });

  // ── Status ──────────────────────────────────────────────────────────────────
  app.get('/api/status', (req, res) => {
    res.json({
      ok:      true,
      model:   config.anthropic.model,
      profile: config.review.platformProfile,
      outputDir: config.output.dir,
    });
  });

  // ── List reviews ─────────────────────────────────────────────────────────────
  app.get('/api/reviews', (req, res) => {
    if (!existsSync(config.output.dir)) return res.json([]);
    const files = readdirSync(config.output.dir)
      .filter(f => f.endsWith('.review.json'))
      .sort().reverse()
      .slice(0, 50)
      .map(f => ({ id: f.replace('.review.json', ''), name: f }));
    res.json(files);
  });

  // ── Get review ───────────────────────────────────────────────────────────────
  app.get('/api/reviews/:id', (req, res) => {
    const filePath = join(config.output.dir, `${req.params.id}.review.json`);
    if (!existsSync(filePath)) return res.status(404).json({ error: 'Not found' });
    res.json(JSON.parse(readFileSync(filePath, 'utf8')));
  });

  // ── Run review ───────────────────────────────────────────────────────────────
  app.post('/api/review', async (req, res) => {
    const { source, diff, filePath, mode = 'review' } = req.body;
    if (!source && !diff) return res.status(400).json({ error: 'Provide source or diff' });

    try {
      const result = await runReview({ source, diff, filePath, mode });
      const jsonPath = writeJsonReport(result);
      const markdown = buildMarkdown(result);
      res.json({ result, markdown, savedTo: jsonPath });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.listen(config.ui.port, () => {
    console.log(`\n🔍 Code Reviewer UI running at http://localhost:${config.ui.port}`);
    console.log(`   Model: ${config.anthropic.model}`);
    console.log(`   Profile: ${config.review.platformProfile}`);
    console.log(`   Output: ${config.output.dir}\n`);
  });
}

// ─── Embedded single-page UI ──────────────────────────────────────────────────
const UI_HTML = /* html */ `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Code Reviewer</title>
  <style>
    :root {
      --bg: #0d1117; --surface: #161b22; --border: #30363d;
      --text: #c9d1d9; --muted: #8b949e; --accent: #58a6ff;
      --blocker: #f85149; --major: #ff7b72; --minor: #e3b341;
      --nit: #8b949e; --praise: #3fb950; --pass: #3fb950;
      --fail: #f85149; --warn: #e3b341;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, 'Segoe UI', sans-serif; background: var(--bg); color: var(--text); min-height: 100vh; }
    header { background: var(--surface); border-bottom: 1px solid var(--border); padding: 12px 24px; display: flex; align-items: center; gap: 16px; }
    header h1 { font-size: 18px; font-weight: 600; color: var(--accent); }
    header .subtitle { color: var(--muted); font-size: 13px; }
    .layout { display: grid; grid-template-columns: 280px 1fr; height: calc(100vh - 53px); }
    .sidebar { background: var(--surface); border-right: 1px solid var(--border); overflow-y: auto; padding: 16px; }
    .sidebar h2 { font-size: 12px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; margin-bottom: 12px; }
    .review-item { padding: 10px 12px; border-radius: 6px; cursor: pointer; border: 1px solid transparent; margin-bottom: 6px; font-size: 13px; }
    .review-item:hover { background: rgba(88,166,255,.1); border-color: var(--border); }
    .review-item.active { background: rgba(88,166,255,.15); border-color: var(--accent); }
    .review-item .name { color: var(--text); font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .review-item .meta { color: var(--muted); font-size: 11px; margin-top: 2px; }
    .main { overflow-y: auto; padding: 24px; }
    .new-review { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 20px; margin-bottom: 24px; }
    .new-review h2 { font-size: 15px; font-weight: 600; margin-bottom: 16px; }
    .form-row { display: flex; gap: 12px; margin-bottom: 12px; align-items: flex-end; }
    label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
    textarea { width: 100%; background: var(--bg); border: 1px solid var(--border); color: var(--text); border-radius: 6px; padding: 10px; font-family: 'SF Mono', 'Fira Code', monospace; font-size: 12px; resize: vertical; outline: none; }
    textarea:focus { border-color: var(--accent); }
    input[type=text] { background: var(--bg); border: 1px solid var(--border); color: var(--text); border-radius: 6px; padding: 8px 12px; font-size: 13px; outline: none; flex: 1; }
    input:focus { border-color: var(--accent); }
    select { background: var(--bg); border: 1px solid var(--border); color: var(--text); border-radius: 6px; padding: 8px 12px; font-size: 13px; outline: none; }
    button { background: var(--accent); color: #0d1117; border: none; border-radius: 6px; padding: 9px 20px; font-weight: 600; font-size: 13px; cursor: pointer; white-space: nowrap; }
    button:hover { opacity: .9; }
    button:disabled { opacity: .5; cursor: default; }
    .result-card { background: var(--surface); border: 1px solid var(--border); border-radius: 8px; padding: 24px; }
    .result-header { display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 16px; }
    .result-title { font-size: 16px; font-weight: 600; }
    .result-meta { color: var(--muted); font-size: 12px; }
    .summary { background: rgba(255,255,255,.04); border-radius: 6px; padding: 14px 16px; margin-bottom: 20px; font-size: 14px; line-height: 1.6; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 12px; font-size: 11px; font-weight: 600; }
    .badge-BLOCKER { background: rgba(248,81,73,.2); color: var(--blocker); }
    .badge-MAJOR   { background: rgba(255,123,114,.15); color: var(--major); }
    .badge-MINOR   { background: rgba(227,179,65,.15); color: var(--minor); }
    .badge-NIT     { background: rgba(139,148,158,.15); color: var(--nit); }
    .badge-PRAISE  { background: rgba(63,185,80,.15); color: var(--praise); }
    .finding { border-left: 3px solid var(--border); padding: 12px 16px; margin-bottom: 10px; border-radius: 0 6px 6px 0; background: rgba(255,255,255,.02); }
    .finding.BLOCKER { border-color: var(--blocker); }
    .finding.MAJOR   { border-color: var(--major); }
    .finding.MINOR   { border-color: var(--minor); }
    .finding.NIT     { border-color: var(--nit); }
    .finding.PRAISE  { border-color: var(--praise); }
    .finding-title { font-weight: 600; font-size: 13px; margin-bottom: 4px; }
    .finding-desc  { color: var(--muted); font-size: 13px; margin-bottom: 4px; }
    .finding-loc   { font-size: 11px; color: var(--muted); font-family: monospace; }
    .finding-sugg  { font-size: 12px; color: var(--accent); margin-top: 6px; }
    .checklist-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(200px, 1fr)); gap: 8px; margin-bottom: 20px; }
    .check-item { background: rgba(255,255,255,.03); border: 1px solid var(--border); border-radius: 6px; padding: 10px 14px; font-size: 13px; }
    .check-item .check-label { color: var(--muted); font-size: 11px; }
    .check-PASS { color: var(--pass); } .check-FAIL { color: var(--fail); } .check-WARN { color: var(--warn); }
    .rec { display: inline-flex; align-items: center; gap: 8px; padding: 8px 16px; border-radius: 6px; font-weight: 600; }
    .rec-APPROVE          { background: rgba(63,185,80,.2);  color: var(--praise); }
    .rec-REQUEST_CHANGES  { background: rgba(248,81,73,.2);  color: var(--blocker); }
    .rec-COMMENT          { background: rgba(227,179,65,.15); color: var(--minor); }
    .section-title { font-size: 12px; font-weight: 600; color: var(--muted); text-transform: uppercase; letter-spacing: .05em; margin: 20px 0 12px; }
    .loading { color: var(--muted); text-align: center; padding: 48px; }
    .tab-bar { display: flex; gap: 4px; margin-bottom: 20px; }
    .tab { padding: 6px 14px; border-radius: 6px; font-size: 13px; cursor: pointer; color: var(--muted); border: 1px solid transparent; }
    .tab.active { background: rgba(88,166,255,.15); color: var(--accent); border-color: rgba(88,166,255,.3); }
    pre { background: var(--bg); border: 1px solid var(--border); border-radius: 6px; padding: 16px; overflow-x: auto; font-size: 12px; white-space: pre-wrap; line-height: 1.5; }
    .empty { color: var(--muted); font-size: 13px; text-align: center; padding: 24px; }
  </style>
</head>
<body>
<header>
  <h1>🔍 Code Reviewer</h1>
  <span class="subtitle" id="status-line">Loading...</span>
</header>
<div class="layout">
  <div class="sidebar">
    <h2>Recent Reviews</h2>
    <div id="review-list"><div class="empty">No reviews yet</div></div>
  </div>
  <div class="main">
    <div class="new-review">
      <h2>New Review</h2>
      <div class="form-row">
        <div style="flex:1">
          <label>File path (optional label)</label>
          <input type="text" id="filepath-input" placeholder="e.g. PolicyHandler.cs" />
        </div>
        <div>
          <label>Mode</label>
          <select id="mode-select">
            <option value="review">PR Review</option>
            <option value="audit">Stack Audit</option>
          </select>
        </div>
      </div>
      <div style="margin-bottom:12px">
        <label>Paste source code or git diff</label>
        <textarea id="source-input" rows="12" placeholder="Paste .cs / .ts / .py / git diff here..."></textarea>
      </div>
      <button id="run-btn" onclick="runReview()">Run Review</button>
    </div>
    <div id="result-area"></div>
  </div>
</div>
<script>
let currentResult = null;

async function init() {
  const status = await fetch('/api/status').then(r=>r.json());
  document.getElementById('status-line').textContent =
    'Model: ' + status.model + ' · Profile: ' + status.profile;
  loadReviewList();
}

async function loadReviewList() {
  const reviews = await fetch('/api/reviews').then(r=>r.json());
  const el = document.getElementById('review-list');
  if (!reviews.length) { el.innerHTML = '<div class="empty">No reviews yet</div>'; return; }
  el.innerHTML = reviews.map(r => {
    const parts = r.id.split('-');
    const time = parts.slice(0,2).join(' ');
    return \`<div class="review-item" onclick="loadReview('\${r.id}')">
      <div class="name">\${r.name.replace(/\.review\.json$/, '').slice(20)}</div>
      <div class="meta">\${time}</div>
    </div>\`;
  }).join('');
}

async function loadReview(id) {
  document.querySelectorAll('.review-item').forEach(el => {
    el.classList.toggle('active', el.onclick.toString().includes(id));
  });
  const data = await fetch('/api/reviews/' + id).then(r=>r.json());
  renderResult(data, null);
}

async function runReview() {
  const source = document.getElementById('source-input').value.trim();
  if (!source) { alert('Paste source code or a diff first'); return; }
  const btn = document.getElementById('run-btn');
  btn.disabled = true; btn.textContent = 'Reviewing…';
  document.getElementById('result-area').innerHTML = '<div class="loading">⏳ Running review… this takes 10–20 seconds</div>';
  try {
    const resp = await fetch('/api/review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        source,
        filePath: document.getElementById('filepath-input').value || undefined,
        mode: document.getElementById('mode-select').value,
      })
    });
    const data = await resp.json();
    if (!resp.ok) throw new Error(data.error);
    renderResult(data.result, data.markdown);
    loadReviewList();
  } catch(e) {
    document.getElementById('result-area').innerHTML = '<div class="loading" style="color:#f85149">❌ ' + e.message + '</div>';
  } finally {
    btn.disabled = false; btn.textContent = 'Run Review';
  }
}

function renderResult(result, markdown) {
  currentResult = result;
  const ai = result.aiReview || {};
  const findings = result.allFindings || [];
  const cl = ai.checklist || {};
  const rec = ai.mergeRecommendation || 'COMMENT';

  const bySev = {};
  findings.forEach(f => (bySev[f.severity] = bySev[f.severity] || []).push(f));

  const sev = ['BLOCKER','MAJOR','MINOR','NIT','PRAISE'];
  const counts = sev.map(s => (bySev[s]||[]).length);
  const badges = sev.map((s,i) => counts[i] ? \`<span class="badge badge-\${s}">\${s} \${counts[i]}</span>\` : '').join(' ');

  const findingsHtml = sev.flatMap(s => (bySev[s]||[]).map(f => \`
    <div class="finding \${f.severity}">
      <div class="finding-title">\${f.title}</div>
      \${f.description ? \`<div class="finding-desc">\${f.description}</div>\` : ''}
      \${f.file ? \`<div class="finding-loc">\${f.file}\${f.line ? ':'+f.line : ''}</div>\` : ''}
      \${f.suggestion ? \`<div class="finding-sugg">💡 \${f.suggestion}</div>\` : ''}
    </div>
  \`)).join('');

  const checkItems = [
    ['Logic', cl.logicCorrectness], ['Errors', cl.errorHandling],
    ['Tests', cl.testCoverage],     ['OTel', cl.observability],
    ['Security', cl.security],      ['Domain', cl.domainCorrectness],
    ['Breaking', cl.breakingChanges],
  ].map(([l,v]) => \`<div class="check-item"><div class="check-label">\${l}</div><div class="check-\${v}">\${v||'–'}</div></div>\`).join('');

  const mdHtml = markdown
    ? \`<div class="tab-bar"><span class="tab active" onclick="switchTab(this,'rendered')">Rendered</span><span class="tab" onclick="switchTab(this,'raw')">Raw Markdown</span></div>
       <div id="tab-rendered">\${mdToHtml(markdown)}</div>
       <div id="tab-raw" style="display:none"><pre>\${esc(markdown)}</pre></div>\`
    : '';

  document.getElementById('result-area').innerHTML = \`
    <div class="result-card">
      <div class="result-header">
        <div>
          <div class="result-title">\${esc(result.filePath)}</div>
          <div class="result-meta">\${result.stackLabel} · \${(result.durationMs/1000).toFixed(1)}s · \${new Date(result.timestamp).toLocaleString()}</div>
        </div>
        <div>\${badges}</div>
      </div>
      <div class="summary">\${esc(ai.summary || '')}</div>
      <div class="section-title">Checklist</div>
      <div class="checklist-grid">\${checkItems}</div>
      <div class="section-title">Findings (\${findings.length})</div>
      \${findingsHtml || '<div class="empty">No findings</div>'}
      <div class="section-title">Recommendation</div>
      <div class="rec rec-\${rec}">\${rec}\${ai.mergeNote ? ' — ' + ai.mergeNote : ''}</div>
      \${mdHtml ? '<div class="section-title" style="margin-top:24px">Report</div>' + mdHtml : ''}
    </div>
  \`;
}

function switchTab(el, tab) {
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  el.classList.add('active');
  document.getElementById('tab-rendered').style.display = tab === 'rendered' ? '' : 'none';
  document.getElementById('tab-raw').style.display = tab === 'raw' ? '' : 'none';
}

function esc(s) { return (s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;'); }

function mdToHtml(md) {
  // Simple markdown → HTML for the rendered tab
  return md
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^#### (.+)$/gm, '<h4>$1</h4>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\`(.+?)\`/g, '<code>$1</code>')
    .replace(/^- \[ \] (.+)$/gm, '<li>$1</li>')
    .replace(/^> (.+)$/gm, '<blockquote>$1</blockquote>')
    .replace(/\n{2,}/g, '<br><br>')
    .replace(/^---$/gm, '<hr>');
}

init();
</script>
</body>
</html>`;