/**
 * json-reporter.js
 * Saves the full ReviewResult as a JSON file.
 * Used for CI integration, diff-over-time tracking, and feeding into the web UI.
 */

import { writeFileSync, mkdirSync } from 'fs';
import { join, basename } from 'path';
import { config } from '../config.js';

/**
 * Write result to {outputDir}/{timestamp}-{filename}.review.json
 * Returns the path written.
 */
export function writeJsonReport(result) {
  mkdirSync(config.output.dir, { recursive: true });

  const ts       = result.timestamp.toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const safeName = basename(result.filePath).replace(/[^a-zA-Z0-9._-]/g, '_');
  const outPath  = join(config.output.dir, `${ts}-${safeName}.review.json`);

  // Strip _source internal tag from output
  const exportResult = {
    ...result,
    allFindings: result.allFindings.map(({ _source, ...f }) => f),
  };

  writeFileSync(outPath, JSON.stringify(exportResult, null, 2), 'utf8');
  return outPath;
}

/**
 * Produce a minimal CI-exit-friendly summary object.
 * Used by CI scripts that check for blockers.
 */
export function ciSummary(result) {
  const blockers = result.allFindings.filter(f => f.severity === 'BLOCKER').length;
  const majors   = result.allFindings.filter(f => f.severity === 'MAJOR').length;
  return {
    file:                result.filePath,
    mergeRecommendation: result.aiReview.mergeRecommendation,
    blockers,
    majors,
    exitCode:            blockers > 0 ? 2 : majors > 0 ? 1 : 0,
  };
}