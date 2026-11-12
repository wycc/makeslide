/**
 * LLM calls on the shared default key are charged to the weekly quota at the cost the service
 * reports (OpenRouter's `usage.cost`), not the fallback token estimate. 2026-11-12: deck
 * BGwrwes5_N's five OpenRouter `openai/gpt-5.6-luna` calls cost about $0.0043 but the quota
 * charged $0.0319, because the model is missing from the price table and was rated at $1.25/$10.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultSourceLlmCostUsd, reportedUsageCostUsd } from '../src/services/openai';
import { estimateLlmCostForQuotaUsd } from '../src/services/llmUsage';

test('reportedUsageCostUsd reads OpenRouter usage.cost; anything else is no report', () => {
  assert.equal(reportedUsageCostUsd({ prompt_tokens: 8, completion_tokens: 5, cost: 7.524e-6 }), 7.524e-6);
  assert.equal(reportedUsageCostUsd({ prompt_tokens: 8, completion_tokens: 5 }), undefined);
  assert.equal(reportedUsageCostUsd({ cost: 0 }), undefined);
  assert.equal(reportedUsageCostUsd({ cost: 'abc' }), undefined);
  assert.equal(reportedUsageCostUsd(null), undefined);
});

test('the quota charges the reported cost when there is one, the estimate otherwise', () => {
  const tokens = { prompt_tokens: 3502, completion_tokens: 524, total_tokens: 4026 };
  const reported = 3502 * 0.2e-6 + 524 * 1.2e-6;
  assert.equal(defaultSourceLlmCostUsd('openai/gpt-5.6-luna', { ...tokens, cost_usd: reported }), reported);
  const estimated = defaultSourceLlmCostUsd('openai/gpt-5.6-luna', tokens);
  assert.equal(estimated, estimateLlmCostForQuotaUsd('openai/gpt-5.6-luna', tokens));
  assert.ok(estimated > reported * 5, 'the fallback estimate is what overcharged');
});
