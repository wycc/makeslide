import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pagesMissingNarration } from './missingNarrationPages';

test('lists pages without a script, skipping linked collection pages', () => {
  assert.deepEqual(
    pagesMissingNarration([
      { page_number: 3, script_url: null },
      { page_number: 1, script_url: 'api/pdfs/x/pages/1/script' },
      { page_number: 2 },
      { page_number: 4, script_url: null, link_pdf_id: 'other' },
    ]),
    [2, 3],
  );
});

test('empty when every page has a script', () => {
  assert.deepEqual(pagesMissingNarration([{ page_number: 1, script_url: 's' }]), []);
});
