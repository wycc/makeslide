import test from 'node:test';
import assert from 'node:assert/strict';
import { groupCguAirModels } from './CguAirModelField';

const MODELS = [
  { id: 'gpt-oss-120b', owned_by: 'local' },
  { id: 'gpt-6-sol', owned_by: 'openai' },
  { id: 'gemma-4-e4b', owned_by: 'local' },
  { id: 'gpt-5.6-luna', owned_by: 'openai' },
];

test('OpenAI models come first, then CGU-hosted ones, keeping CGU Air\'s order within a group', () => {
  const { groups, missing } = groupCguAirModels(MODELS, 'gpt-6-sol');
  assert.deepEqual(groups, [['openai', ['gpt-6-sol', 'gpt-5.6-luna']], ['local', ['gpt-oss-120b', 'gemma-4-e4b']]]);
  assert.equal(missing, null);
});

test('a saved model CGU Air no longer lists stays as its own option', () => {
  assert.equal(groupCguAirModels(MODELS, 'gpt-4o').missing, 'gpt-4o');
  assert.equal(groupCguAirModels(MODELS, '').missing, null);
});
