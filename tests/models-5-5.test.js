'use strict';

/**
 * Claude 5.5 readiness of shared/llm-client.js (2026-11-27). Offline: no DB, no network.
 *   node --test tests/models-5-5.test.js
 * Live (a few cents, real API): LIVE=1 ANTHROPIC_API_KEY=... node --test tests/models-5-5.test.js
 *
 * The default model ids are deliberately NOT switched to 5.5 (they decide trades — trial
 * per agent in paper mode via MODEL_<KEY> env vars). These tests prove that today's
 * requests are byte-for-byte unchanged and that a 5.5 id works when someone sets one.
 */

const test = require('node:test');
const assert = require('node:assert/strict');

const llm = require('../shared/llm-client');
const aiCosts = require('../shared/ai-costs');
const models = require('../shared/models');

function fakeClient() {
  const calls = [];
  return {
    calls,
    messages: {
      async create(params) {
        calls.push(params);
        return { model: params.model, content: [{ type: 'text', text: '{"ok":1}' }], usage: { input_tokens: 10, output_tokens: 5 }, stop_reason: 'end_turn' };
      },
    },
  };
}

function withHarness(fn) {
  return async () => {
    aiCosts._setUsageRecorder(async () => {});
    aiCosts._setSpendProvider(async () => 0);
    llm._setSleep(async () => {});
    try { await fn(); } finally { aiCosts._setUsageRecorder(null); aiCosts._setSpendProvider(null); llm._setClient(null); }
  };
}

const call = (model) => llm.callClaude({ source: 'grid', agentName: 't', model, costTier: 'grid_knowledge', system: 's', user: 'u' });

test('requestExtras: Haiku 5.5 disables thinking, Sonnet 5.5 uses between_tools', () => {
  assert.deepEqual(models.requestExtras('claude-haiku-5-5'), { thinking: { type: 'disabled' } });
  assert.deepEqual(models.requestExtras('claude-sonnet-5-5'), { thinking: { type: 'between_tools' } });
});

test('requestExtras: every model used today, and Opus 5.5, get nothing', () => {
  for (const id of Object.values(models.MODELS)) {
    if (/5-5/.test(id)) continue; // someone set an env override in this shell — not a default
    assert.deepEqual(models.requestExtras(id), {}, id);
  }
  for (const id of ['claude-sonnet-4-6', 'claude-opus-4-6', 'claude-haiku-4-5-20251001', 'claude-sonnet-4-5', 'claude-opus-4-5', 'claude-opus-5-5', '']) {
    assert.deepEqual(models.requestExtras(id), {}, id);
  }
});

test('callClaude: a model used today sends the exact same request as before (no thinking key)', withHarness(async () => {
  const c = fakeClient(); llm._setClient(c);
  await call('claude-sonnet-4-6');
  assert.deepEqual(Object.keys(c.calls[0]).sort(), ['max_tokens', 'messages', 'model', 'system']);
}));

test('callClaude: Haiku 5.5 and Sonnet 5.5 requests carry the thinking switch', withHarness(async () => {
  const c = fakeClient(); llm._setClient(c);
  await call('claude-haiku-5-5');
  await call('claude-sonnet-5-5');
  assert.equal(c.calls[0].thinking.type, 'disabled');
  assert.equal(c.calls[1].thinking.type, 'between_tools');
}));

test('pricing: 5.5 ids are priced, not the most-expensive fallback', () => {
  assert.deepEqual(models.getPricing('claude-haiku-5-5'), { input: 0.10, output: 0.50 });
  assert.deepEqual(models.getPricing('claude-sonnet-5-5'), { input: 2.00, output: 10.00 });
  assert.deepEqual(models.getPricing('claude-opus-5-5'), { input: 4.00, output: 20.00 });
  assert.deepEqual(models.getPricing('claude-opus-4-6'), { input: 15.00, output: 75.00 }); // unchanged
});

test('LIVE: the real SDK client returns text under the tier clamp on Haiku 5.5 and Sonnet 5.5', { skip: !process.env.LIVE }, withHarness(async () => {
  for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5']) {
    const r = await llm.callClaude({
      source: 'grid', agentName: 'live', model, costTier: 'grid_knowledge',
      system: 'Reply with JSON only.', user: 'Give {"trend":"up|down|flat"} for a market that rose 3 days in a row.', maxTokens: 300,
    });
    assert.ok(r.text.length > 2, `${model}: empty text (stop ${r.stopReason})`);
    assert.notEqual(r.stopReason, 'max_tokens', model);
  }
}));
