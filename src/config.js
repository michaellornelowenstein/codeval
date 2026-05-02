/**
 * config.js
 * Single source of truth for all runtime configuration.
 * Loaded once at startup; all modules import from here.
 *
 * Supported AI providers: anthropic | openai | emergent
 * Set AI_PROVIDER in .env to switch. Each provider requires its own API key.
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

// ─── Provider validation ──────────────────────────────────────────────────────

const SUPPORTED_PROVIDERS = ['anthropic', 'openai', 'emergent', 'ollama'];
const provider = (process.env.AI_PROVIDER ?? 'anthropic').toLowerCase();

if (!SUPPORTED_PROVIDERS.includes(provider)) {
  throw new Error(
    `Unsupported AI_PROVIDER: "${provider}". Must be one of: ${SUPPORTED_PROVIDERS.join(', ')}`
  );
}

// Placeholder sentinels per provider — used to detect unconfigured keys
const KEY_SENTINELS = {
  anthropic: ['sk-ant-...', ''],
  openai:    ['sk-...', ''],
  emergent:  ['emt-...', ''],
  ollama:    [],            // no key required
};

const KEY_ENV_VARS = {
  anthropic: 'ANTHROPIC_API_KEY',
  openai:    'OPENAI_API_KEY',
  emergent:  'EMERGENT_API_KEY',
  ollama:    null,          // no key
};

function requireProviderKey(p) {
  if (p === 'ollama') return null;   // free, local, no key needed
  const envVar = KEY_ENV_VARS[p];
  const val    = process.env[envVar];
  const sentinels = KEY_SENTINELS[p];
  if (!val || sentinels.includes(val)) {
    throw new Error(
      `Missing API key for provider "${p}".\n` +
      `Set ${envVar} in your .env file.\n` +
      `Copy .env.example → .env if you haven't already.`
    );
  }
  return val;
}

// Only validate the key for the active provider — don't throw on unconfigured
// keys for providers that aren't being used.
const activeApiKey = requireProviderKey(provider);

// ─── Model defaults per provider ─────────────────────────────────────────────

const DEFAULT_MODELS = {
  anthropic: 'claude-sonnet-4-20250514',
  openai:    'gpt-4o',
  emergent:  'emergent-1',
  ollama:    'llama3.2',
};

const MODEL_ENV_VARS = {
  anthropic: 'ANTHROPIC_MODEL',
  openai:    'OPENAI_MODEL',
  emergent:  'EMERGENT_MODEL',
  ollama:    'OLLAMA_MODEL',
};

const activeModel = process.env[MODEL_ENV_VARS[provider]] ?? DEFAULT_MODELS[provider];

// ─── Exported config ──────────────────────────────────────────────────────────

export const config = {
  // Active provider settings — what the client modules actually use
  ai: {
    provider:  provider,
    apiKey:    activeApiKey,
    model:     activeModel,
    maxTokens: parseInt(process.env.ANTHROPIC_MAX_TOKENS ?? '4096', 10),
  },

  // Per-provider keys — available if a module needs to switch providers at runtime
  providers: {
    anthropic: {
      apiKey: process.env.ANTHROPIC_API_KEY ?? null,
      model:  process.env.ANTHROPIC_MODEL   ?? DEFAULT_MODELS.anthropic,
    },
    openai: {
      apiKey: process.env.OPENAI_API_KEY ?? null,
      model:  process.env.OPENAI_MODEL   ?? DEFAULT_MODELS.openai,
    },
    emergent: {
      apiKey: process.env.EMERGENT_API_KEY ?? null,
      model:  process.env.EMERGENT_MODEL   ?? DEFAULT_MODELS.emergent,
    },
    ollama: {
      apiKey:   null,
      model:    process.env.OLLAMA_MODEL    ?? DEFAULT_MODELS.ollama,
      baseUrl:  process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434',
    },
  },

  // Legacy alias — keeps existing modules that reference config.anthropic working
  // without a breaking change while the multi-provider migration settles.
  anthropic: {
    apiKey:    process.env.ANTHROPIC_API_KEY ?? null,
    model:     process.env.ANTHROPIC_MODEL   ?? DEFAULT_MODELS.anthropic,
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