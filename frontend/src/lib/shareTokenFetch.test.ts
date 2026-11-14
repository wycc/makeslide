import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { shareTokenForApiUrl } from './shareTokenFetch';

const tokens: Record<string, string> = { abc: 'tok-123', 'a b': 'tok-space' };
const read = (id: string) => tokens[id] ?? '';

test('adds the remembered token only to API requests of that presentation', () => {
  assert.equal(shareTokenForApiUrl('api/pdfs/abc/quizzes', read), 'tok-123');
  assert.equal(shareTokenForApiUrl('/api/pdfs/abc', read), 'tok-123');
  assert.equal(shareTokenForApiUrl('https://host/app/api/pdfs/abc/quizzes/3/attempts', read), 'tok-123');
  assert.equal(shareTokenForApiUrl('api/pdfs/a%20b/sync/state?client_id=x', read), 'tok-space');
  assert.equal(shareTokenForApiUrl('api/pdfs/zzz/quizzes', read), null, 'no token remembered for that deck');
  assert.equal(shareTokenForApiUrl('api/settings', read), null, 'not a presentation API');
  assert.equal(shareTokenForApiUrl('api/pdfs/abc?share=other', read), null, 'an explicit ?share= wins');
});

test('the wrapper is installed before the app renders', () => {
  const main = fs.readFileSync(path.join(path.dirname(new URL(import.meta.url).pathname), '../main.tsx'), 'utf8');
  assert.ok(main.indexOf('installShareTokenFetch();') > -1);
  assert.ok(main.indexOf('installShareTokenFetch();') < main.indexOf('ReactDOM.createRoot'));
});
