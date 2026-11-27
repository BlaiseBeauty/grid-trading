'use strict';

/**
 * Single source of truth for Claude model ids and token pricing.
 *
 * Every agent imports its model id from here; each id can be overridden by an
 * env var (MODEL_<KEY>) without a code change. Pricing lives in ONE table and is
 * used by shared/ai-costs.js (and should be used by any other cost calculation).
 *
 * !! PRICING VALUES MUST BE VERIFIED against current Anthropic pricing by the
 * !! operator. They are best-effort defaults. Unknown models are priced at the
 * !! most expensive tier so budget gates fail safe (over-estimate, not under).
 */

function envStr(name, fallback) {
  const v = process.env[name];
  return v && v.trim() ? v.trim() : fallback;
}

// ── MODEL IDS ────────────────────────────────────────────────────────────────
const MODELS = {
  // GRID
  grid_knowledge:   envStr('MODEL_GRID_KNOWLEDGE',   'claude-sonnet-4-6'),
  grid_synthesizer: envStr('MODEL_GRID_SYNTHESIZER', 'claude-opus-4-6'),
  grid_strategy:    envStr('MODEL_GRID_STRATEGY',    'claude-sonnet-4-6'), // risk manager, regime classifier
  grid_analysis:    envStr('MODEL_GRID_ANALYSIS',    'claude-sonnet-4-6'), // performance analyst, pattern discovery
  grid_explainer:   envStr('MODEL_GRID_EXPLAINER',   'claude-haiku-4-5-20251001'),
  // ORACLE
  oracle_domain:    envStr('MODEL_ORACLE_DOMAIN',    'claude-sonnet-4-5'),
  oracle_synthesis: envStr('MODEL_ORACLE_SYNTHESIS', 'claude-opus-4-5'),
  oracle_auditor:   envStr('MODEL_ORACLE_AUDITOR',   'claude-opus-4-5'),
  // COMPASS — MODEL_COMPASS sets both; the specific vars win when set.
  compass_portfolio: envStr('MODEL_COMPASS_PORTFOLIO', envStr('MODEL_COMPASS', 'claude-sonnet-4-6')),
  compass_risk:      envStr('MODEL_COMPASS_RISK',      envStr('MODEL_COMPASS', 'claude-sonnet-4-6')),
};

// ── PRICING (USD per 1M tokens) ──────────────────────────────────────────────
// Matched by longest id prefix, so dated ids ('claude-haiku-4-5-20251001') resolve.
// VERIFY BEFORE RELYING ON THESE NUMBERS.
const PRICING_TABLE = {
  // Claude 5.5 family (prices from Anthropic's list, 2026-11; Haiku 5.5 = prompts up to 100K tokens)
  'claude-opus-5-5':   { input: 4.00,  output: 20.00 },
  'claude-sonnet-5-5': { input: 2.00,  output: 10.00 },
  'claude-haiku-5-5':  { input: 0.10,  output: 0.50 },
  'claude-opus-4-6':   { input: 15.00, output: 75.00 },
  'claude-opus-4-5':   { input: 5.00,  output: 25.00 },
  'claude-opus-4':     { input: 15.00, output: 75.00 },
  'claude-sonnet-4-6': { input: 3.00,  output: 15.00 },
  'claude-sonnet-4-5': { input: 3.00,  output: 15.00 },
  'claude-sonnet-4':   { input: 3.00,  output: 15.00 },
  'claude-haiku-4-5':  { input: 1.00,  output: 5.00 },
  'claude-haiku-3-5':  { input: 0.80,  output: 4.00 },
};

// Fail-safe price for ids not in the table: the most expensive known tier.
const UNKNOWN_MODEL_PRICE = { input: 15.00, output: 75.00 };

const _warnedUnknown = new Set();

function getPricing(model) {
  const id = String(model || '');
  let bestKey = null;
  for (const key of Object.keys(PRICING_TABLE)) {
    if (id.startsWith(key) && (!bestKey || key.length > bestKey.length)) bestKey = key;
  }
  if (bestKey) return PRICING_TABLE[bestKey];
  if (!_warnedUnknown.has(id)) {
    _warnedUnknown.add(id);
    console.warn(`[MODELS] No pricing for model "${id}" — using most-expensive tier. Add it to shared/models.js.`);
  }
  return UNKNOWN_MODEL_PRICE;
}

function calculateCost(model, inputTokens, outputTokens) {
  const p = getPricing(model);
  const inTok = Number(inputTokens) || 0;
  const outTok = Number(outputTokens) || 0;
  return (inTok * p.input + outTok * p.output) / 1_000_000;
}

// ── CLAUDE 5.5 REQUEST EXTRAS ────────────────────────────────────────────────
// The defaults above are NOT switched to 5.5 on purpose: these models decide trades
// (regime classifier, synthesizer, risk manager), so a model change is a behaviour
// change and should be trialled per agent in paper mode first — set MODEL_<KEY> on
// Railway (e.g. MODEL_GRID_EXPLAINER=claude-haiku-5-5) and compare. shared/llm-client.js
// already works with 5.5 ids through requestExtras():
//   Haiku 5.5 / Sonnet 5.5 think by default and thinking tokens count against max_tokens,
//   which the per-tier max_output clamp would silently eat (tested: Haiku 5.5 with a
//   small max_tokens returned only a thinking block). Haiku accepts thinking "disabled";
//   Sonnet 5.5 rejects it with a 400 and needs "between_tools" instead.
//   Opus 5.5 can NOT turn thinking off (always adaptive), so it is deliberately not
//   handled: an Opus 5.5 agent needs its tier's max_output raised first.
function requestExtras(model) {
  const id = String(model || '');
  if (/^claude-haiku-5/.test(id)) return { thinking: { type: 'disabled' } };
  if (/^claude-sonnet-5-5/.test(id)) return { thinking: { type: 'between_tools' } };
  return {};
}

module.exports = { MODELS, PRICING_TABLE, UNKNOWN_MODEL_PRICE, getPricing, calculateCost, requestExtras };
