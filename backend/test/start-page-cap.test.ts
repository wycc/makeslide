/**
 * The PDF page cap (OPENAI_MAX_PAGES) only protects the shared system keys: POST /start refuses an
 * over-cap PDF up front for an account on system quota, and asks an own-key account to confirm the
 * page count first instead of refusing (2026-11-13: a 53-page PDF failed only after rendering,
 * text extraction and the title were done, with "please contact the administrator").
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { buildApp } from '../src/server';
import { db } from '../src/db';
import { config } from '../src/config';
import { accountIdFromOwnerSub } from '../src/services/accountContext';
import { getAccountSettingsLocation, persistEnvSettings, setSystemAuthSettings } from '../src/services/aiSettings';
import { createPdfDir, removePdfDir, sourcePdfPath } from '../src/services/storage';
import { systemQuotaPageCap } from '../src/services/pageCap';
import { giveTestProviderKeys } from './testProviderKeys';

const SYSTEM_SUB = 'page-cap-system-owner';
const OWN_KEY_SUB = 'page-cap-own-key-owner';

function cookieFor(sub: string): string {
  const payload = Buffer.from(JSON.stringify({ provider: 'google', sub, email: `${sub}@example.com` }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', config.authSessionSecret).update(payload).digest('base64url');
  return `makeslide_session=${encodeURIComponent(`${payload}.${signature}`)}`;
}

setSystemAuthSettings({ googleAuthEnabled: false });
// In-memory keys only: they pass the "LLM has a key" gate, but the account owns no key on disk,
// so it runs on system quota (accountHasOwnProviderKey reads the account's settings file).
giveTestProviderKeys(SYSTEM_SUB, OWN_KEY_SUB);

/** A slide-mode PDF deck waiting for its prompt, with `pages` pages. */
function seedPdfDeck(pdfId: string, owner: string, pages: number): void {
  createPdfDir(pdfId);
  fs.writeFileSync(sourcePdfPath(pdfId), '%PDF-1.4 placeholder');
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO pdfs (id, title, original_filename, status, page_count, category, owner_sub, visibility, created_at, updated_at)
     VALUES (?, 'cap deck', 'deck.pdf', 'awaiting_prompt', ?, 'general', ?, 'private', ?, ?)`,
  ).run(pdfId, pages, owner, now, now);
}

async function cleanup(pdfId: string): Promise<void> {
  db.prepare('DELETE FROM pdfs WHERE id = ?').run(pdfId);
  await removePdfDir(pdfId).catch(() => undefined);
}

function statusOf(pdfId: string): string {
  return (db.prepare('SELECT status FROM pdfs WHERE id = ?').get(pdfId) as { status: string }).status;
}

async function withOwnKey<T>(fn: () => Promise<T>): Promise<T> {
  const accountId = accountIdFromOwnerSub(OWN_KEY_SUB);
  await persistEnvSettings(accountId, { openaiApiKey: 'sk-own-key-page-cap', llmProvider: 'openai' });
  try {
    return await fn();
  } finally {
    fs.rmSync(getAccountSettingsLocation(accountId).accountDir, { recursive: true, force: true });
  }
}

test('system quota: an over-cap PDF is refused at /start with its page count, before anything runs', async () => {
  const app = await buildApp();
  const id = 'pagecap-sys1';
  try {
    seedPdfDeck(id, SYSTEM_SUB, config.openaiMaxPages + 3);
    const resp = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/start`,
      headers: { cookie: cookieFor(SYSTEM_SUB), 'content-type': 'application/json' },
      payload: { prompt: '', confirm_page_count: true },
    });
    assert.equal(resp.statusCode, 400);
    const body = resp.json() as { error: { code: string; message: string } };
    assert.equal(body.error.code, 'PAGE_LIMIT_EXCEEDED');
    assert.match(body.error.message, new RegExp(`${config.openaiMaxPages + 3} 頁`));
    assert.equal(statusOf(id), 'awaiting_prompt', 'confirming does not lift the cap on system quota');
  } finally {
    await cleanup(id);
    await app.close();
  }
});

test('own key: an over-cap PDF asks for confirmation first, then starts once confirmed', async () => {
  await withOwnKey(async () => {
    const app = await buildApp();
    const id = 'pagecap-own1';
    try {
      seedPdfDeck(id, OWN_KEY_SUB, config.openaiMaxPages + 3);
      const headers = { cookie: cookieFor(OWN_KEY_SUB), 'content-type': 'application/json' };
      const first = await app.inject({ method: 'POST', url: `/api/pdfs/${id}/start`, headers, payload: { prompt: '' } });
      assert.equal(first.statusCode, 409);
      const body = first.json() as { error: { code: string; message: string } };
      assert.equal(body.error.code, 'PAGE_COUNT_CONFIRMATION_REQUIRED');
      assert.match(body.error.message, new RegExp(`${config.openaiMaxPages + 3} 頁`));
      assert.equal(statusOf(id), 'awaiting_prompt');

      const confirmed = await app.inject({
        method: 'POST',
        url: `/api/pdfs/${id}/start`,
        headers,
        payload: { prompt: '', confirm_page_count: true },
      });
      assert.equal(confirmed.statusCode, 202);
    } finally {
      await cleanup(id);
      await app.close();
    }
  });
});

test('a PDF within the cap starts without any confirmation', async () => {
  const app = await buildApp();
  const id = 'pagecap-sys2';
  try {
    seedPdfDeck(id, SYSTEM_SUB, config.openaiMaxPages);
    const resp = await app.inject({
      method: 'POST',
      url: `/api/pdfs/${id}/start`,
      headers: { cookie: cookieFor(SYSTEM_SUB), 'content-type': 'application/json' },
      payload: { prompt: '' },
    });
    assert.equal(resp.statusCode, 202);
  } finally {
    await cleanup(id);
    await app.close();
  }
});

test('systemQuotaPageCap: capped on system quota, uncapped with an own key for the LLM provider', async () => {
  assert.equal(systemQuotaPageCap(accountIdFromOwnerSub(SYSTEM_SUB)), config.openaiMaxPages);
  await withOwnKey(async () => {
    assert.equal(systemQuotaPageCap(accountIdFromOwnerSub(OWN_KEY_SUB)), null);
  });
});
