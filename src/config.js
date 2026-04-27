/**
 * config.js
 * Single source of truth for all runtime configuration.
 * Loaded once at startup; all modules import from here.
 */

import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';

// Load .env from cwd or tool directory
const envPath = existsSync('.env') ? '.env' : new URL('../../.env', import.meta.url).pathname;
if (existsSync(envPath)) {
  const lines = readFileSync(envPath, 'utf8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx < 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) process.env[key] = val;
  }
}

function require_env(key) {
  const val = process.env[key];
  if (!val || val.startsWith('sk-ant-...')) {
    throw new Error(
      `Missing required environment variable: ${key}\n` +
      `Copy .env.example → .env and fill in your ANTHROPIC_API_KEY.`
    );
  }
  return val;
}

export const config = {
  anthropic: {
    apiKey: require_env('ANTHROPIC_API_KEY'),
    model:  process.env.ANTHROPIC_MODEL     ?? 'claude-sonnet-4-20250514',
    maxTokens: parseInt(process.env.ANTHROPIC_MAX_TOKENS ?? '4096', 10),
  },
  ui: {
    port: parseInt(process.env.CR_PORT ?? '3847', 10),
  },
  output: {
    dir: resolve(process.env.CR_OUTPUT_DIR ?? './reviews'),
  },
  review: {
    conventionsPath: process.env.TEAM_CONVENTIONS ?? null,
    minCoverage:     parseInt(process.env.MIN_COVERAGE ?? '80', 10),
    extraSecretPatterns: (process.env.EXTRA_SECRET_PATTERNS ?? '')
      .split(',').map(p => p.trim()).filter(Boolean),
    platformProfile: process.env.PLATFORM_PROFILE ?? 'msi',
  },
};

/** Load conventions doc text if configured */
export function loadConventions() {
  const p = config.review.conventionsPath;
  if (!p || !existsSync(p)) return null;
  return readFileSync(p, 'utf8');
}