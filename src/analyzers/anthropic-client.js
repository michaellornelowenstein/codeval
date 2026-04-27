/**
 * anthropic-client.js
 * Thin wrapper around the Anthropic /v1/messages endpoint.
 *
 * Rationale:
 *   This is intentionally a thin wrapper, not a heavy SDK import. The tool needs
 *   to run in any Node 20+ environment without a compiled SDK. fetch() is built-in.
 *
 *   Streaming is not used because review responses are consumed whole for JSON parsing.
 *   If responses ever exceed the 4096 token budget, increase ANTHROPIC_MAX_TOKENS
 *   in .env — do not switch to streaming (which would complicate JSON extraction).
 */

import { config } from '../config.js';

const API_URL = 'https://api.anthropic.com/v1/messages';

/**
 * Send a review request to the Anthropic API.
 *
 * @param {string} systemPrompt
 * @param {string} userMessage
 * @returns {Promise<ReviewResponse>} Parsed JSON response from the model
 */
export async function callReviewAPI(systemPrompt, userMessage) {
  const body = {
    model:      config.anthropic.model,
    max_tokens: config.anthropic.maxTokens,
    system:     systemPrompt,
    messages: [
      { role: 'user', content: userMessage },
    ],
  };

  let response;
  try {
    response = await fetch(API_URL, {
      method: 'POST',
      headers: {
        'Content-Type':         'application/json',
        'x-api-key':            config.anthropic.apiKey,
        'anthropic-version':    '2023-06-01',
      },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new Error(`Network error contacting Anthropic API: ${err.message}`);
  }

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    throw new Error(`Anthropic API error ${response.status}: ${text.slice(0, 300)}`);
  }

  const data = await response.json();

  // Extract text content — model should return pure JSON
  const rawText = data.content
    ?.filter(b => b.type === 'text')
    .map(b => b.text)
    .join('') ?? '';

  // Strip any accidental markdown fences the model may have added
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/m, '')
    .replace(/\s*```\s*$/m, '')
    .trim();

  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    // Return a structured error result rather than crashing
    return {
      _parseError: true,
      _rawResponse: rawText.slice(0, 2000),
      summary: 'Failed to parse model response as JSON.',
      findings: [],
      checklist: {},
      mergeRecommendation: 'COMMENT',
      mergeNote: 'Manual review required — AI response was not valid JSON.',
    };
  }

  return parsed;
}

/**
 * Estimate token count (rough approximation: ~4 chars/token).
 * Used for pre-flight warnings before sending large diffs.
 */
export function estimateTokens(text) {
  return Math.ceil(text.length / 4);
}

export const MODEL_TOKEN_LIMIT = 200_000; // Claude 3.x context window