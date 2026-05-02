/**
 * anthropic-client.js
 * Multi-provider AI client — Anthropic, OpenAI, emergent.sh.
 *
 * Rationale:
 *   All three providers return a text completion from a chat-style messages array.
 *   The differences are:
 *     - Endpoint URL and auth header shape
 *     - Request body schema (system prompt placement, role names)
 *     - Response envelope shape (content[].text vs choices[].message.content)
 *
 *   Each provider is handled by a dedicated thin adapter function.
 *   The public callReviewAPI() function dispatches to the correct adapter
 *   based on config.ai.provider and is the only export the rest of the tool uses.
 *
 *   Streaming is not used — review responses are consumed whole for JSON parsing.
 */

import { config } from '../config.js';

// ─── Anthropic ────────────────────────────────────────────────────────────────

async function callAnthropic(systemPrompt, userMessage) {
  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'Content-Type':      'application/json',
      'x-api-key':         config.ai.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model:      config.ai.model,
      max_tokens: config.ai.maxTokens,
      system:     systemPrompt,
      messages: [{ role: 'user', content: userMessage }],
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Anthropic API error ${response.status}: ${text.slice(0, 300)}`);
  }

  const data = await response.json();
  return data.content
    ?.filter(b => b.type === 'text')
    .map(b => b.text)
    .join('') ?? '';
}

// ─── OpenAI ───────────────────────────────────────────────────────────────────

async function callOpenAI(systemPrompt, userMessage) {
  const response = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${config.ai.apiKey}`,
    },
    body: JSON.stringify({
      model:      config.ai.model,
      max_tokens: config.ai.maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userMessage  },
      ],
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`OpenAI API error ${response.status}: ${text.slice(0, 300)}`);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content ?? '';
}

// ─── emergent.sh ──────────────────────────────────────────────────────────────
// emergent.sh uses an OpenAI-compatible chat completions envelope.
// Docs: https://emergent.sh/docs/api

async function callEmergent(systemPrompt, userMessage) {
  const response = await fetch('https://api.emergent.sh/v1/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type':  'application/json',
      'Authorization': `Bearer ${config.ai.apiKey}`,
    },
    body: JSON.stringify({
      model:      config.ai.model,
      max_tokens: config.ai.maxTokens,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user',   content: userMessage  },
      ],
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`emergent.sh API error ${response.status}: ${text.slice(0, 300)}`);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content ?? '';
}

// ─── Ollama (free, local) ─────────────────────────────────────────────────────
// Ollama exposes an OpenAI-compatible /v1/chat/completions endpoint locally.
// No API key. No cost. Install: https://ollama.com
// Pull a model first: ollama pull llama3.2
// Good code review models: llama3.2, mistral, codellama, gemma3, qwen2.5-coder

async function callOllama(systemPrompt, userMessage) {
  const baseUrl = config.providers.ollama.baseUrl ?? 'http://localhost:11434';
  const url     = `${baseUrl}/v1/chat/completions`;

  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model:    config.ai.model,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user',   content: userMessage  },
        ],
        stream: false,
      }),
    });
  } catch (err) {
    throw new Error(
      `Cannot reach Ollama at ${baseUrl}.\n` +
      `Make sure Ollama is running: ollama serve\n` +
      `And the model is pulled:     ollama pull ${config.ai.model}`
    );
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    // Surface a helpful message for the common "model not found" case
    if (response.status === 404 || text.includes('model') && text.includes('not found')) {
      throw new Error(
        `Ollama model "${config.ai.model}" not found locally.\n` +
        `Pull it first: ollama pull ${config.ai.model}\n` +
        `See available models: ollama list`
      );
    }
    throw new Error(`Ollama error ${response.status}: ${text.slice(0, 300)}`);
  }

  const data = await response.json();
  return data.choices?.[0]?.message?.content ?? '';
}

// ─── Dispatcher ───────────────────────────────────────────────────────────────

const ADAPTERS = {
  anthropic: callAnthropic,
  openai:    callOpenAI,
  emergent:  callEmergent,
  ollama:    callOllama,
};

/**
 * Send a review request to the configured AI provider.
 *
 * @param {string} systemPrompt
 * @param {string} userMessage
 * @returns {Promise<ReviewResponse>} Parsed JSON response from the model
 */
export async function callReviewAPI(systemPrompt, userMessage) {
  const adapter = ADAPTERS[config.ai.provider];
  if (!adapter) {
    throw new Error(`No adapter registered for provider: ${config.ai.provider}`);
  }

  let rawText;
  try {
    rawText = await adapter(systemPrompt, userMessage);
  } catch (err) {
    throw new Error(`Network error contacting ${config.ai.provider} API: ${err.message}`);
  }

  // Strip any accidental markdown fences the model may have added
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/m, '')
    .replace(/\s*```\s*$/m, '')
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    // Return a structured error result rather than crashing
    return {
      _parseError:  true,
      _provider:    config.ai.provider,
      _rawResponse: rawText.slice(0, 2000),
      summary:      `Failed to parse ${config.ai.provider} model response as JSON.`,
      findings:     [],
      checklist:    {},
      mergeRecommendation: 'COMMENT',
      mergeNote:    'Manual review required — AI response was not valid JSON.',
    };
  }

  return { ...parsed, _provider: config.ai.provider };
}

/**
 * Estimate token count (rough approximation: ~4 chars/token).
 * Used for pre-flight warnings before sending large diffs.
 */
export function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}

export const MODEL_TOKEN_LIMIT = 200_000;