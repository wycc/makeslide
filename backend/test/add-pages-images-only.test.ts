import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { db } from '../src/db';
import { config } from '../src/config';
import {
  abortAddPagesJob,
  clearAddPagesJob,
  getAddPagesJob,
  startAddPagesFromPrompt,
} from '../src/worker/addPagesFromPrompt';

function seed(pdfId: string): void {
  const t = new Date().toISOString();
  db.prepare(`DELETE FROM pages WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(pdfId);
  db.prepare(
    `INSERT INTO pdfs (id,title,original_filename,status,page_count,owner_sub,visibility,created_at,updated_at)
     VALUES (?,?,?,'ready',1,'account-1','private',?,?)`,
  ).run(pdfId, 't', `${pdfId}.pdf`, t, t);
  db.prepare(
    `INSERT INTO pages (pdf_id,page_number,page_uid,status,created_at,updated_at)
     VALUES (?,1,'uid-1','audio_ready',?,?)`,
  ).run(pdfId, t, t);
}

function cleanup(pdfId: string): void {
  clearAddPagesJob(pdfId);
  db.prepare(`DELETE FROM pages WHERE pdf_id = ?`).run(pdfId);
  db.prepare(`DELETE FROM pdfs WHERE id = ?`).run(pdfId);
  fs.rmSync(path.join(config.storageRoot, pdfId), { recursive: true, force: true });
}

async function waitSettled(pdfId: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const s = getAddPagesJob(pdfId)?.status;
    if (s && s !== 'pending' && s !== 'running') return;
    await new Promise((r) => setTimeout(r, 20));
  }
}

const OUTLINE = '新頁\n- 重點一\n- 重點二';

test('images_only is recorded on the add-pages job state', async () => {
  const pdfId = 'add-pages-images-only-01';
  seed(pdfId);
  try {
    const state = await startAddPagesFromPrompt(pdfId, { prompt: '', outlineText: OUTLINE, imagesOnly: true });
    assert.equal(state.imagesOnly, true);
    abortAddPagesJob(pdfId);
    await waitSettled(pdfId);
  } finally {
    cleanup(pdfId);
  }
});

test('add-pages defaults to generating scripts and audio', async () => {
  const pdfId = 'add-pages-images-only-02';
  seed(pdfId);
  try {
    const state = await startAddPagesFromPrompt(pdfId, { prompt: '', outlineText: OUTLINE });
    assert.equal(state.imagesOnly, false);
    abortAddPagesJob(pdfId);
    await waitSettled(pdfId);
  } finally {
    cleanup(pdfId);
  }
});
