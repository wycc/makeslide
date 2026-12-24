import fs from 'node:fs';
import path from 'node:path';
import { nanoid } from 'nanoid';
import Database from 'better-sqlite3';
import { config } from './config';
import { logger } from './logger';
import { PDF_STATUSES, PAGE_STATUSES } from './statusMachine';

// Ensure the DB directory exists before opening it. This module is reached via a
// static `import { db } from './db'` in server.ts, which (per the ES module spec)
// is resolved and executed before any of server.ts's own top-level code — including
// the `ensureWorkspaceRuntimePaths()` call inside `startServer()` that this codebase
// previously relied on to create the directory first. That ordering assumption never
// actually held (the static import always wins the race), so on a fresh checkout/volume
// where `data/` doesn't exist yet, `new Database(config.dbPath)` below throws an
// uncaught "Cannot open database because the directory does not exist" error before
// `startServer()`'s try/catch (in main()) ever gets a chance to run — crashing the
// process before any logging happens. Production Docker deployments only avoided this
// because the container CMD happens to `mkdir -p` the data dir before invoking node at
// all (see Dockerfile), masking the bug. Restoring this self-contained mkdir removes the
// dependency on that external ordering entirely.
fs.mkdirSync(path.dirname(config.dbPath), { recursive: true });

export const db = new Database(config.dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

interface ColumnInfoRow {
  name: string;
}

function tableExists(name: string): boolean {
  const row = db
    .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name=?`)
    .get(name) as { name: string } | undefined;
  return !!row;
}

function columnExists(table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as ColumnInfoRow[];
  return rows.some((r) => r.name === column);
}

function migrate(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS pdfs (
      id TEXT PRIMARY KEY,
      title TEXT,
      original_filename TEXT NOT NULL,
      status TEXT NOT NULL,
      page_count INTEGER,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pdfs_created ON pdfs(created_at DESC);
  `);

  // M2 migrations on pdfs: add progress_step column if missing
  if (!columnExists('pdfs', 'progress_step')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN progress_step TEXT`);
    logger.info('Added column pdfs.progress_step');
  }

  // Progress counters per step (e.g. current=3, total=10 for "3/10").
  if (!columnExists('pdfs', 'progress_current')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN progress_current INTEGER`);
    logger.info('Added column pdfs.progress_current');
  }
  if (!columnExists('pdfs', 'progress_total')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN progress_total INTEGER`);
    logger.info('Added column pdfs.progress_total');
  }

  // M3.5: per-PDF user prompt (style / tone hint) collected right after
  // upload. Nullable + free-form; feeds both script and title generation.
  if (!columnExists('pdfs', 'user_prompt')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN user_prompt TEXT`);
    logger.info('Added column pdfs.user_prompt');
  }

  if (!columnExists('pdfs', 'require_script_confirmation')) {
    db.exec(
      `ALTER TABLE pdfs ADD COLUMN require_script_confirmation INTEGER NOT NULL DEFAULT 0`,
    );
    logger.info('Added column pdfs.require_script_confirmation');
  }

  if (!columnExists('pdfs', 'require_split_confirmation')) {
    db.exec(
      `ALTER TABLE pdfs ADD COLUMN require_split_confirmation INTEGER NOT NULL DEFAULT 0`,
    );
    logger.info('Added column pdfs.require_split_confirmation');
  }

  // Per-deck voices for dual-host mode. NULL means "inherit the global speaker voice"
  // (and, failing that, this deck's single tts_voice) — see resolveSpeakerVoice.
  if (!columnExists('pdfs', 'tts_speaker1_voice')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN tts_speaker1_voice TEXT`);
    logger.info('Added column pdfs.tts_speaker1_voice');
  }
  if (!columnExists('pdfs', 'tts_speaker2_voice')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN tts_speaker2_voice TEXT`);
    logger.info('Added column pdfs.tts_speaker2_voice');
  }
  if (!columnExists('pdfs', 'tts_voice')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN tts_voice TEXT`);
    logger.info('Added column pdfs.tts_voice');
  }
  if (!columnExists('pdfs', 'host_mode')) {
    // 'solo' = 單人旁白；'dual' = 雙主持人對話。預設單人最穩定。
    db.exec(`ALTER TABLE pdfs ADD COLUMN host_mode TEXT NOT NULL DEFAULT 'solo'`);
    logger.info('Added column pdfs.host_mode');
  }
  if (!columnExists('pdfs', 'tts_speed')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN tts_speed REAL`);
    logger.info('Added column pdfs.tts_speed');
  }
  if (!columnExists('pdfs', 'script_max_chars_per_page')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN script_max_chars_per_page INTEGER`);
    logger.info('Added column pdfs.script_max_chars_per_page');
  }

  // How long each step of an animated page's narration should be. Separate from the per-page
  // target because a page that builds in 24 steps is a whole explanation delivered in 24 beats,
  // not one page-sized paragraph chopped up: the total has to grow with the step count, which it
  // only does if the number is per step. NULL falls back to the per-page target.
  if (!columnExists('pdfs', 'script_chars_per_step')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN script_chars_per_step INTEGER`);
    logger.info('Added column pdfs.script_chars_per_step');
  }
  if (!columnExists('pdfs', 'image_style_prompt')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN image_style_prompt TEXT`);
    logger.info('Added column pdfs.image_style_prompt');
  }
  if (!columnExists('pdfs', 'source_type')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN source_type TEXT NOT NULL DEFAULT 'pdf'`);
    logger.info('Added column pdfs.source_type');
  }
  if (!columnExists('pdfs', 'source_url')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN source_url TEXT`);
    logger.info('Added column pdfs.source_url');
  }
  if (!columnExists('pdfs', 'source_video_id')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN source_video_id TEXT`);
    logger.info('Added column pdfs.source_video_id');
  }
  if (!columnExists('pdfs', 'source_caption_language')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN source_caption_language TEXT`);
    logger.info('Added column pdfs.source_caption_language');
  }
  // 每份簡報自己的產生語言（圖片提示、逐字稿、標題、語音都跟著它走）。
  // NULL = 沿用帳號設定的 contentLanguage，也就是舊資料的既有行為；新簡報在
  // 上傳畫面就會寫入「當下的系統語言」，使用者可在產生前改掉。
  if (!columnExists('pdfs', 'content_language')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN content_language TEXT`);
    logger.info('Added column pdfs.content_language');
  }
  if (!columnExists('pdfs', 'category')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN category TEXT NOT NULL DEFAULT 'general'`);
    logger.info('Added column pdfs.category');
  }
  if (!columnExists('pdfs', 'owner_sub')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN owner_sub TEXT`);
    logger.info('Added column pdfs.owner_sub');
  }
  if (!columnExists('pdfs', 'visibility')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'`);
    logger.info('Added column pdfs.visibility');
  }
  if (!columnExists('pdfs', 'total_audio_duration_seconds')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN total_audio_duration_seconds REAL`);
    logger.info('Added column pdfs.total_audio_duration_seconds');
  }

  // GitHub sync status: `github_synced_commit` records the local git HEAD hash
  // at the moment of the last successful push, and `github_synced_at` its
  // timestamp. Whether a presentation currently has unsynced changes is derived
  // on read by comparing the working tree / current HEAD against this commit
  // (see services/presentationGit.ts#isGithubSyncDirty) — file writes happen
  // through many code paths and don't all go through commitPresentationFile,
  // so a write-time "dirty" flag would miss changes that are only committed in
  // bulk right before a push.
  if (columnExists('pdfs', 'github_sync_dirty')) {
    db.exec(`ALTER TABLE pdfs DROP COLUMN github_sync_dirty`);
    logger.info('Dropped column pdfs.github_sync_dirty');
  }
  if (!columnExists('pdfs', 'github_synced_commit')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN github_synced_commit TEXT`);
    logger.info('Added column pdfs.github_synced_commit');
  }
  if (!columnExists('pdfs', 'github_synced_at')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN github_synced_at TEXT`);
    logger.info('Added column pdfs.github_synced_at');
  }

  // pages table: drop legacy M1 version (it was never populated) and recreate
  // with the M2 schema. Safe because M1 never wrote rows here.
  if (tableExists('pages')) {
    const cols = db.prepare(`PRAGMA table_info(pages)`).all() as ColumnInfoRow[];
    const hasNewShape =
      cols.some((c) => c.name === 'text_path') &&
      cols.some((c) => c.name === 'script_path') &&
      cols.some((c) => c.name === 'error_message') &&
      cols.some((c) => c.name === 'created_at');
    if (!hasNewShape) {
      db.exec(`DROP TABLE pages`);
      logger.info('Dropped legacy pages table (M1 shape)');
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS pages (
      pdf_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      image_path TEXT,
      text_path TEXT,
      script_path TEXT,
      audio_path TEXT,
      status TEXT NOT NULL,
      error_message TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (pdf_id, page_number),
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pages_pdf ON pages(pdf_id);

    CREATE TABLE IF NOT EXISTS regenerate_jobs (
      pdf_id TEXT PRIMARY KEY,
      job_id TEXT NOT NULL,
      state_json TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      finished_at TEXT,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_regenerate_jobs_status_updated ON regenerate_jobs(status, updated_at DESC);

    CREATE TABLE IF NOT EXISTS page_polls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      question TEXT NOT NULL,
      options_json TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      show_results INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id, page_number) REFERENCES pages(pdf_id, page_number) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_page_polls_pdf_page ON page_polls(pdf_id, page_number, created_at DESC);

    CREATE TABLE IF NOT EXISTS page_poll_votes (
      poll_id INTEGER NOT NULL,
      voter_id TEXT NOT NULL,
      option_index INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (poll_id, voter_id),
      FOREIGN KEY (poll_id) REFERENCES page_polls(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_page_poll_votes_poll ON page_poll_votes(poll_id);

    CREATE TABLE IF NOT EXISTS pdf_shares (
      token TEXT PRIMARY KEY,
      pdf_id TEXT NOT NULL,
      access TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pdf_shares_pdf ON pdf_shares(pdf_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS pdf_sync_sessions (
      pdf_id TEXT PRIMARY KEY,
      master_client_id TEXT,
      master_expires_at TEXT,
      page_number INTEGER NOT NULL DEFAULT 1,
      is_playing INTEGER NOT NULL DEFAULT 0,
      current_time REAL NOT NULL DEFAULT 0,
      follower_audio_unlocked INTEGER NOT NULL DEFAULT 0,
      realtime_poll_started INTEGER NOT NULL DEFAULT 0,
      quiz_mode INTEGER NOT NULL DEFAULT 0,
      active_quiz_id INTEGER,
      quiz_show_answers INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pdf_sync_sessions_master_expires ON pdf_sync_sessions(master_expires_at);

    CREATE TABLE IF NOT EXISTS quiz_sets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      title TEXT NOT NULL,
      prompt TEXT NOT NULL,
      questions_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_quiz_sets_pdf_updated ON quiz_sets(pdf_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS quiz_attempts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      quiz_id INTEGER NOT NULL,
      session_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      code TEXT,
      answers_json TEXT NOT NULL,
      score REAL,
      submitted_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE,
      FOREIGN KEY (quiz_id) REFERENCES quiz_sets(id) ON DELETE CASCADE,
      UNIQUE (session_id, client_id)
    );

    CREATE INDEX IF NOT EXISTS idx_quiz_attempts_quiz_session ON quiz_attempts(quiz_id, session_id, submitted_at DESC);

    -- 學生作答中的草稿（每改一次答案就存一份）：沒交卷就斷線、關分頁、被鎖卷時仍保有部份答案，
    -- 測驗結束時由伺服器把「沒有正式作答」的草稿自動轉成正式作答（docs/quiz-robustness-fixes.md #16）。
    CREATE TABLE IF NOT EXISTS quiz_attempt_drafts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      quiz_id INTEGER NOT NULL,
      session_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      code TEXT,
      sub TEXT,
      answers_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE,
      FOREIGN KEY (quiz_id) REFERENCES quiz_sets(id) ON DELETE CASCADE,
      UNIQUE (session_id, client_id)
    );

    CREATE INDEX IF NOT EXISTS idx_quiz_attempt_drafts_session ON quiz_attempt_drafts(quiz_id, session_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS quiz_recordings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      quiz_id INTEGER NOT NULL,
      session_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      code TEXT,
      sub TEXT,
      file_name TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      mime_type TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE,
      FOREIGN KEY (quiz_id) REFERENCES quiz_sets(id) ON DELETE CASCADE,
      UNIQUE (session_id, client_id)
    );

    CREATE INDEX IF NOT EXISTS idx_quiz_recordings_quiz ON quiz_recordings(quiz_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS quiz_essay_answers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      quiz_id INTEGER NOT NULL,
      question_id TEXT NOT NULL,
      session_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      code TEXT,
      sub TEXT,
      file_names TEXT NOT NULL,
      max_score REAL NOT NULL,
      ai_score REAL,
      ai_feedback TEXT,
      teacher_score REAL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE,
      FOREIGN KEY (quiz_id) REFERENCES quiz_sets(id) ON DELETE CASCADE,
      UNIQUE (session_id, client_id, question_id)
    );

    CREATE INDEX IF NOT EXISTS idx_quiz_essay_answers_quiz ON quiz_essay_answers(quiz_id, updated_at DESC);

    -- 拍照批改的紙本答卷（routes/pdfs/quiz-paper-sheets.ts）：AI 評完、老師還沒確認的先存在這裡，
    -- 手機拍完後其他電腦也看得到、可以在電腦上訂正再存檔。status：pending→saved／discarded。
    CREATE TABLE IF NOT EXISTS quiz_paper_sheets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      quiz_id INTEGER NOT NULL,
      token TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'pending',
      file_names TEXT NOT NULL,
      result_json TEXT NOT NULL,
      attempt_id INTEGER,
      created_by TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE,
      FOREIGN KEY (quiz_id) REFERENCES quiz_sets(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_quiz_paper_sheets_quiz ON quiz_paper_sheets(quiz_id, status, created_at);

    -- 老師對單一得分／扣分項目的修正（services/gradingCorrections.ts）：是修正的證據，
    -- 也是這份試卷之後評分的標準。只新增與撤銷（revoked_at），不改寫、不刪除。
    CREATE TABLE IF NOT EXISTS quiz_grading_corrections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      quiz_id INTEGER NOT NULL,
      question_id TEXT NOT NULL,
      sheet_token TEXT,
      answer_id INTEGER,
      item_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      original_point TEXT NOT NULL,
      original_points REAL NOT NULL,
      original_region TEXT,
      new_point TEXT NOT NULL,
      new_points REAL NOT NULL,
      region TEXT,
      reason TEXT NOT NULL DEFAULT '',
      evidence_file TEXT,
      score_before REAL NOT NULL,
      score_after REAL NOT NULL,
      created_by TEXT,
      created_at TEXT NOT NULL,
      revoked_by TEXT,
      revoked_at TEXT,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE,
      FOREIGN KEY (quiz_id) REFERENCES quiz_sets(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_quiz_grading_corrections_quiz ON quiz_grading_corrections(quiz_id, id);

    CREATE TABLE IF NOT EXISTS pdf_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      source_name TEXT,
      content_text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pdf_sources_pdf_created ON pdf_sources(pdf_id, created_at ASC);

    CREATE TABLE IF NOT EXISTS page_watch_progress (
      pdf_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      viewer_id TEXT NOT NULL,
      listened_ms INTEGER NOT NULL DEFAULT 0,
      tab_hidden_ms INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER,
      completed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (pdf_id, page_number, viewer_id),
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_page_watch_progress_pdf_page ON page_watch_progress(pdf_id, page_number);
  `);

  normalizeLifecycleStatuses();

  // M4: add audio_duration_seconds column if missing
  if (!columnExists('pages', 'audio_duration_seconds')) {
    db.exec(`ALTER TABLE pages ADD COLUMN audio_duration_seconds REAL`);
    logger.info('Added column pages.audio_duration_seconds');
  }
  if (!columnExists('pages', 'chat_history_json')) {
    db.exec(`ALTER TABLE pages ADD COLUMN chat_history_json TEXT`);
    logger.info('Added column pages.chat_history_json');
  }
  if (!columnExists('pages', 'page_prompt')) {
    db.exec(`ALTER TABLE pages ADD COLUMN page_prompt TEXT`);
    logger.info('Added column pages.page_prompt');
  }
  // `page_uid` is a stable per-page identifier generated once at creation time
  // and never changed afterwards. Page artifact files on disk are named after
  // it (e.g. pages/<uid>.jpg) instead of the page number, so reordering pages
  // only updates `page_number` in the DB — no file renames are ever needed,
  // which keeps git history (and `--follow`) tracking each slide's actual
  // content rather than whatever currently occupies a given position.
  if (!columnExists('pages', 'page_uid')) {
    db.exec(`ALTER TABLE pages ADD COLUMN page_uid TEXT`);
    logger.info('Added column pages.page_uid');
  }
  const pagesMissingUid = db
    .prepare(`SELECT pdf_id, page_number FROM pages WHERE page_uid IS NULL`)
    .all() as Array<{ pdf_id: string; page_number: number }>;
  if (pagesMissingUid.length > 0) {
    const setUid = db.prepare(`UPDATE pages SET page_uid = ? WHERE pdf_id = ? AND page_number = ?`);
    const backfill = db.transaction((rows: typeof pagesMissingUid) => {
      for (const row of rows) {
        setUid.run(nanoid(10), row.pdf_id, row.page_number);
      }
    });
    backfill(pagesMissingUid);
    logger.info({ count: pagesMissingUid.length }, 'Backfilled page_uid for existing pages');
  }
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_pages_uid ON pages(pdf_id, page_uid)`);
  // GSAP slide animation V1: per-page render mode + animation spec file path.
  if (!columnExists('pages', 'render_type')) {
    db.exec(`ALTER TABLE pages ADD COLUMN render_type TEXT NOT NULL DEFAULT 'static-image'`);
    logger.info('Added column pages.render_type');
  }
  if (!columnExists('pages', 'animation_spec_path')) {
    db.exec(`ALTER TABLE pages ADD COLUMN animation_spec_path TEXT`);
    logger.info('Added column pages.animation_spec_path');
  }
  // Jupyter notebook page type: per-page `.ipynb` asset path (render_type = 'notebook').
  if (!columnExists('pages', 'notebook_path')) {
    db.exec(`ALTER TABLE pages ADD COLUMN notebook_path TEXT`);
    logger.info('Added column pages.notebook_path');
  }
  // React slide page type: per-page `.slide.jsx` source path (render_type = 'react').
  if (!columnExists('pages', 'react_slide_path')) {
    db.exec(`ALTER TABLE pages ADD COLUMN react_slide_path TEXT`);
    logger.info('Added column pages.react_slide_path');
  }
  // Collection presentation (source_type='collection'): a page that summarizes and links to
  // another presentation. link_pdf_id points at the source pdf whose full content the quiz
  // generator aggregates. NOT a FK — the collection must survive if a source pdf is deleted.
  if (!columnExists('pages', 'link_pdf_id')) {
    db.exec(`ALTER TABLE pages ADD COLUMN link_pdf_id TEXT`);
    logger.info('Added column pages.link_pdf_id');
  }
  if (!columnExists('page_polls', 'show_results')) {
    db.exec(`ALTER TABLE page_polls ADD COLUMN show_results INTEGER NOT NULL DEFAULT 1`);
    logger.info('Added column page_polls.show_results');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS pipeline_runs (
      id TEXT PRIMARY KEY,
      pdf_id TEXT NOT NULL,
      run_type TEXT NOT NULL,
      parent_run_id TEXT,
      triggered_by TEXT NOT NULL,
      status TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_ms INTEGER,
      sla_status TEXT,
      error_code TEXT,
      error_message TEXT,
      metadata_json TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_run_id) REFERENCES pipeline_runs(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_pipeline_runs_pdf_started ON pipeline_runs(pdf_id, started_at DESC);
    CREATE INDEX IF NOT EXISTS idx_pipeline_runs_status_started ON pipeline_runs(status, started_at DESC);

    CREATE TABLE IF NOT EXISTS pipeline_stage_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      pdf_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      event_type TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      occurred_at TEXT NOT NULL,
      duration_ms INTEGER,
      sla_status TEXT,
      error_code TEXT,
      error_message TEXT,
      metadata_json TEXT,
      FOREIGN KEY (run_id) REFERENCES pipeline_runs(id) ON DELETE CASCADE,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_pipeline_stage_events_run_stage ON pipeline_stage_events(run_id, stage, attempt, occurred_at);
    CREATE INDEX IF NOT EXISTS idx_pipeline_stage_events_pdf ON pipeline_stage_events(pdf_id, occurred_at DESC);

    CREATE TABLE IF NOT EXISTS pipeline_stage_summaries (
      run_id TEXT NOT NULL,
      pdf_id TEXT NOT NULL,
      stage TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT,
      duration_ms INTEGER,
      sla_target_ms INTEGER,
      sla_status TEXT NOT NULL DEFAULT 'unknown',
      error_code TEXT,
      error_message TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (run_id, stage),
      FOREIGN KEY (run_id) REFERENCES pipeline_runs(id) ON DELETE CASCADE,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS page_artifact_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id TEXT NOT NULL,
      pdf_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      artifact TEXT NOT NULL,
      event_type TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      reason TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      duration_ms INTEGER,
      sla_status TEXT,
      output_path TEXT,
      error_code TEXT,
      error_message TEXT,
      metadata_json TEXT,
      FOREIGN KEY (run_id) REFERENCES pipeline_runs(id) ON DELETE CASCADE,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_page_artifact_events_pdf_page ON page_artifact_events(pdf_id, page_number, artifact, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_page_artifact_events_run ON page_artifact_events(run_id, page_number, artifact, attempt);

    CREATE TABLE IF NOT EXISTS page_generation_prompts (
      pdf_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      stage TEXT NOT NULL,
      prompt_text TEXT NOT NULL,
      model TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (pdf_id, page_number, stage),
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_page_gen_prompts_pdf ON page_generation_prompts(pdf_id, page_number);

    CREATE TABLE IF NOT EXISTS page_artifact_timings (
      pdf_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      artifact TEXT NOT NULL,
      run_id TEXT NOT NULL,
      attempt INTEGER NOT NULL,
      reason TEXT NOT NULL,
      status TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT,
      duration_ms INTEGER,
      sla_target_ms INTEGER,
      sla_status TEXT NOT NULL DEFAULT 'unknown',
      output_path TEXT,
      error_code TEXT,
      error_message TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (pdf_id, page_number, artifact),
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE,
      FOREIGN KEY (run_id) REFERENCES pipeline_runs(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS page_drawings (
      pdf_id TEXT NOT NULL,
      page_number INTEGER NOT NULL,
      drawing_json TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (pdf_id, page_number),
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_page_drawings_pdf ON page_drawings(pdf_id);

    CREATE TABLE IF NOT EXISTS pipeline_sla_overrides (
      kind TEXT NOT NULL CHECK (kind IN ('stage', 'artifact')),
      name TEXT NOT NULL,
      target_ms INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (kind, name)
    );

    -- 登入時的 Google 帳號基本資料（sub/email/name/picture），讓「其他人擁有的簡報」
    -- 列表可以顯示一個人類可讀的擁有者名稱，而不是只有 owner_sub 這個 Google sub id。
    CREATE TABLE IF NOT EXISTS accounts (
      sub TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      name TEXT,
      picture TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sync_attendees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      pdf_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      user_code TEXT,
      joined_at TEXT NOT NULL,
      FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_sync_attendees_pdf ON sync_attendees(pdf_id, joined_at);
  `);

  if (!columnExists('quiz_sets', 'time_limit_seconds')) {
    db.exec(`ALTER TABLE quiz_sets ADD COLUMN time_limit_seconds INTEGER NOT NULL DEFAULT 0`);
    logger.info('Added column quiz_sets.time_limit_seconds');
  }

  if (!columnExists('pdfs', 'tags')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN tags TEXT NOT NULL DEFAULT ''`);
    logger.info('Added column pdfs.tags');
  }

  if (!columnExists('pdf_shares', 'expires_at')) {
    db.exec(`ALTER TABLE pdf_shares ADD COLUMN expires_at TEXT`);
    logger.info('Added column pdf_shares.expires_at');
  }

  if (!columnExists('pdfs', 'last_played_at')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN last_played_at TEXT`);
    logger.info('Added column pdfs.last_played_at');
  }

  if (!columnExists('pdfs', 'description')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN description TEXT NOT NULL DEFAULT ''`);
    logger.info('Added column pdfs.description');
  }

  // Page element layer (docs/page-elements.md): relative path of `<uid>.elements.json`,
  // NULL when the page has no elements.
  if (!columnExists('pages', 'elements_path')) {
    db.exec(`ALTER TABLE pages ADD COLUMN elements_path TEXT`);
    logger.info('Added column pages.elements_path');
  }
  if (!columnExists('pages', 'page_notes')) {
    db.exec(`ALTER TABLE pages ADD COLUMN page_notes TEXT NOT NULL DEFAULT ''`);
    logger.info('Added column pages.page_notes');
  }
  if (!columnExists('quiz_attempts', 'sub')) {
    db.exec(`ALTER TABLE quiz_attempts ADD COLUMN sub TEXT`);
    logger.info('Added column quiz_attempts.sub');
  }
  // 「合併課後輔導」當下的快照：這位學生在同一份簡報的課後輔導測試做了幾題、能力落點多少。
  // 存在作答列上而不是即時去算，因為老師要的是「合併那一刻」的數字——學生之後繼續練，
  // 成績單上的數字不該跟著變。三欄皆 NULL＝沒合併過；tutor_answered 為 0＝合併時查過但沒做過。
  if (!columnExists('quiz_attempts', 'tutor_answered')) {
    db.exec(`ALTER TABLE quiz_attempts ADD COLUMN tutor_answered INTEGER`);
    db.exec(`ALTER TABLE quiz_attempts ADD COLUMN tutor_level_estimate REAL`);
    db.exec(`ALTER TABLE quiz_attempts ADD COLUMN tutor_merged_at TEXT`);
    logger.info('Added columns quiz_attempts.tutor_answered / tutor_level_estimate / tutor_merged_at');
  }
  // 一位學生一場只算一份作答（docs/quiz-robustness-fixes.md #2、#3）：老師「允許重新進入」時把該學生
  // 的既有作答標成可重交（reopened_at），重交時覆寫同一列；auto_submitted＝測驗結束時由草稿自動提交。
  if (!columnExists('quiz_attempts', 'reopened_at')) {
    db.exec(`ALTER TABLE quiz_attempts ADD COLUMN reopened_at TEXT`);
    logger.info('Added column quiz_attempts.reopened_at');
  }
  // 拍照批改紙本答卷（2026-11-16）：答卷上手寫的姓名。學生沒有帳號（或還沒用帳號作答）時，
  // 作答記錄與問答題列表用它顯示，有帳號名稱時仍以帳號名稱為準。
  if (!columnExists('quiz_attempts', 'student_name')) {
    db.exec(`ALTER TABLE quiz_attempts ADD COLUMN student_name TEXT`);
    logger.info('Added column quiz_attempts.student_name');
  }
  if (!columnExists('quiz_essay_answers', 'student_name')) {
    db.exec(`ALTER TABLE quiz_essay_answers ADD COLUMN student_name TEXT`);
    logger.info('Added column quiz_essay_answers.student_name');
  }
  // 逐項評分明細（2026-12-24，services/essayBreakdown.ts）；NULL 時由評語拆回來。
  if (!columnExists('quiz_essay_answers', 'breakdown_json')) {
    db.exec(`ALTER TABLE quiz_essay_answers ADD COLUMN breakdown_json TEXT`);
    logger.info('Added column quiz_essay_answers.breakdown_json');
  }
  // 選擇題與問答題分開計分（2026-11-16）：答卷照片上沒有選擇題的紙本作答，選擇題算未作答（NULL），
  // 不再留著空白多選題靠逐選項給分拿到的分數。只動紙本場次、而且一題選擇題都沒作答的列；可重複執行。
  {
    const fixed = db
      .prepare(`UPDATE quiz_attempts SET score = NULL WHERE session_id LIKE 'paper-%' AND answers_json = '{}' AND score IS NOT NULL`)
      .run();
    if (fixed.changes > 0) logger.info({ rows: fixed.changes }, 'Cleared choice scores of paper attempts with no choice answers');
  }
  if (!columnExists('quiz_attempts', 'auto_submitted')) {
    db.exec(`ALTER TABLE quiz_attempts ADD COLUMN auto_submitted INTEGER NOT NULL DEFAULT 0`);
    logger.info('Added column quiz_attempts.auto_submitted');
  }
  if (!columnExists('quiz_sets', 'is_public')) {
    // 測驗預設不公開：唯讀學生只看得到 public 或「正在進行」的測驗，讓老師能預先備題。
    db.exec(`ALTER TABLE quiz_sets ADD COLUMN is_public INTEGER NOT NULL DEFAULT 0`);
    // 功能上線前就存在的測驗視為公開，避免既有測驗突然對學生隱形；之後新建的才預設私有。
    db.exec(`UPDATE quiz_sets SET is_public = 1`);
    logger.info('Added column quiz_sets.is_public (existing quizzes set public)');
  }
  if (!columnExists('pdfs', 'play_count')) {
    db.exec(`ALTER TABLE pdfs ADD COLUMN play_count INTEGER NOT NULL DEFAULT 0`);
    logger.info('Added column pdfs.play_count');
  }
  if (!columnExists('quiz_sets', 'shuffle_questions')) {
    db.exec(`ALTER TABLE quiz_sets ADD COLUMN shuffle_questions INTEGER NOT NULL DEFAULT 0`);
    logger.info('Added column quiz_sets.shuffle_questions');
  }
  if (!columnExists('quiz_sets', 'record_camera')) {
    // 監考錄影預設開啟；老師可於編輯測驗時關閉某份測驗的作答錄影。
    db.exec(`ALTER TABLE quiz_sets ADD COLUMN record_camera INTEGER NOT NULL DEFAULT 1`);
    logger.info('Added column quiz_sets.record_camera');
  }
  if (!columnExists('pdf_sync_sessions', 'quiz_session_id')) {
    // 測驗場次 id 原本只存在記憶體，行程重啟後變 null，而 quiz_mode／active_quiz_id 是從這張表
    // 還原的——測驗看起來還在進行，但每個學生的 sessionKey 從 `<quizId>:qs-…` 退化成 `<quizId>:`，
    // 會跟先前任何「沒有場次 id」的場次撞鍵而顯示「你已完成作答」。
    db.exec(`ALTER TABLE pdf_sync_sessions ADD COLUMN quiz_session_id TEXT`);
    logger.info('Added column pdf_sync_sessions.quiz_session_id');
  }
  if (!columnExists('quiz_sets', 'strict_proctor')) {
    // 防弊鎖卷預設開啟；關閉時學生離開作答只警告、不自動交卷，老師端列出離開次數與時間。
    db.exec(`ALTER TABLE quiz_sets ADD COLUMN strict_proctor INTEGER NOT NULL DEFAULT 1`);
    logger.info('Added column quiz_sets.strict_proctor');
  }
  if (!columnExists('quiz_sets', 'exam_duration_minutes')) {
    // 考試時間：老師按「開始測驗」起算，到時伺服器自動結束測驗並提交草稿（老師離開也會結束）。
    db.exec(`ALTER TABLE quiz_sets ADD COLUMN exam_duration_minutes INTEGER NOT NULL DEFAULT 120`);
    logger.info('Added column quiz_sets.exam_duration_minutes');
  }
  if (!columnExists('quiz_sets', 'require_access_code')) {
    // 考場驗證碼：開考後老師畫面顯示每 2 分鐘換一次的六位數，學生輸入後才能開始作答（防止遠端作答）。
    db.exec(`ALTER TABLE quiz_sets ADD COLUMN require_access_code INTEGER NOT NULL DEFAULT 1`);
    logger.info('Added column quiz_sets.require_access_code');
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS quiz_access_sessions (
      session_id TEXT PRIMARY KEY,
      pdf_id TEXT NOT NULL,
      quiz_id INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS quiz_access_grants (
      session_id TEXT NOT NULL,
      client_id TEXT NOT NULL,
      sub TEXT,
      user_code TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY (session_id, client_id)
    );
    CREATE INDEX IF NOT EXISTS idx_quiz_access_grants_sub ON quiz_access_grants(session_id, sub);
  `);
  if (!columnExists('pdf_sync_sessions', 'quiz_ends_at')) {
    // 進行中測驗的自動結束時間（ISO），伺服器重啟後仍會依時結束。
    db.exec(`ALTER TABLE pdf_sync_sessions ADD COLUMN quiz_ends_at TEXT`);
    logger.info('Added column pdf_sync_sessions.quiz_ends_at');
  }
  if (!columnExists('quiz_sets', 'grading_instruction')) {
    // 老師對問答題（essay）AI 閱卷的額外評分指示（收緊／放寬標準）；套用於重新閱卷與後續新上傳的作答。
    db.exec(`ALTER TABLE quiz_sets ADD COLUMN grading_instruction TEXT NOT NULL DEFAULT ''`);
    logger.info('Added column quiz_sets.grading_instruction');
  }

  if (!tableExists('page_comments')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS page_comments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pdf_id TEXT NOT NULL,
        page_number INTEGER NOT NULL,
        author TEXT NOT NULL DEFAULT 'anonymous',
        text TEXT NOT NULL,
        resolved INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_page_comments_pdf_page ON page_comments(pdf_id, page_number, created_at DESC);
    `);
    logger.info('Created table page_comments');
  }

  if (!tableExists('templates')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS templates (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT 'general',
        skill_data TEXT NOT NULL,
        is_public INTEGER NOT NULL DEFAULT 1,
        author TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        apply_count INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_templates_is_public ON templates(is_public, created_at DESC);
    `);
    logger.info('Created table templates');
  }

  // Track how many times each template has been applied (popularity badge).
  if (tableExists('templates') && !columnExists('templates', 'apply_count')) {
    db.exec(`ALTER TABLE templates ADD COLUMN apply_count INTEGER NOT NULL DEFAULT 0`);
    logger.info('Added column templates.apply_count');
  }

  if (!tableExists('page_embeddings')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS page_embeddings (
        id TEXT PRIMARY KEY,
        pdf_id TEXT NOT NULL,
        page_uid TEXT NOT NULL,
        content_hash TEXT NOT NULL,
        embedding TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_page_embeddings_pdf_id ON page_embeddings(pdf_id);
    `);
    logger.info('Created table page_embeddings');
  }

  // Per-presentation identity-based access control list. Grants a specific principal
  // (an individual user by email, or — added later — a named group) read-only or
  // read-write access. Users not listed fall back to the presentation's default access
  // (the existing pdfs.visibility). The owner always has full access regardless.
  if (!tableExists('pdf_permissions')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS pdf_permissions (
        pdf_id TEXT NOT NULL,
        principal_type TEXT NOT NULL,
        principal_id TEXT NOT NULL,
        access TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        PRIMARY KEY (pdf_id, principal_type, principal_id),
        FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_pdf_permissions_pdf ON pdf_permissions(pdf_id);
    `);
    logger.info('Created table pdf_permissions');
  }

  // User-defined groups: a named set of member emails, owned by the account that created it.
  // Used by identity-based sharing so an owner can grant a whole group read-only/read-write access
  // at once (a group principal in pdf_permissions expands to its member emails at access time).
  if (!tableExists('groups')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS groups (
        id TEXT PRIMARY KEY,
        owner_sub TEXT NOT NULL,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_groups_owner ON groups(owner_sub, name);
      CREATE TABLE IF NOT EXISTS group_members (
        group_id TEXT NOT NULL,
        email TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (group_id, email),
        FOREIGN KEY (group_id) REFERENCES groups(id) ON DELETE CASCADE
      );
    `);
    logger.info('Created tables groups / group_members');
  }

  // 課後輔導測試（自適應練習）。刻意不共用 quiz_sets/quiz_attempts：那組是「老師出好一整份、
  // 學生一次交卷」的正式測驗，這裡是「一題一題出、難度跟著答題升降」的個人練習，題目在作答過程中
  // 才逐題產生，兩者的生命週期與資料形狀都不同。
  if (!tableExists('tutor_quiz_sessions')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tutor_quiz_sessions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pdf_id TEXT NOT NULL,
        sub TEXT,
        client_id TEXT NOT NULL,
        topic TEXT NOT NULL DEFAULT '',
        current_level INTEGER NOT NULL DEFAULT 2,
        asked_count INTEGER NOT NULL DEFAULT 0,
        correct_count INTEGER NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT 'active',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tutor_quiz_sessions_pdf_client
        ON tutor_quiz_sessions(pdf_id, client_id, updated_at DESC);

      CREATE TABLE IF NOT EXISTS tutor_quiz_questions (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        level INTEGER NOT NULL,
        question TEXT NOT NULL,
        options_json TEXT NOT NULL,
        correct_index INTEGER NOT NULL,
        explanation TEXT NOT NULL DEFAULT '',
        page_number INTEGER,
        answered_index INTEGER,
        is_correct INTEGER,
        answered_at TEXT,
        created_at TEXT NOT NULL,
        UNIQUE (session_id, seq),
        FOREIGN KEY (session_id) REFERENCES tutor_quiz_sessions(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS tutor_quiz_assessments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id INTEGER NOT NULL,
        through_seq INTEGER NOT NULL,
        level_estimate REAL NOT NULL,
        correct_count INTEGER NOT NULL,
        summary TEXT NOT NULL DEFAULT '',
        weak_topics TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL,
        UNIQUE (session_id, through_seq),
        FOREIGN KEY (session_id) REFERENCES tutor_quiz_sessions(id) ON DELETE CASCADE
      );
    `);
    logger.info('Created tables tutor_quiz_sessions / tutor_quiz_questions / tutor_quiz_assessments');
  }

  // 這份簡報涵蓋的主題清單。第一次開啟課後輔導測試時由 AI 從逐字稿抽出並存下來，之後直接
  // 給使用者挑選（不必自己想關鍵字，也不必每次重打一次 LLM）。
  // 獨立於上面那個區塊判斷：加在裡面的話，已經建過 tutor_quiz_sessions 的資料庫永遠拿不到這張表。
  if (!tableExists('tutor_quiz_topics')) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS tutor_quiz_topics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        pdf_id TEXT NOT NULL,
        topic TEXT NOT NULL,
        sort_order INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        UNIQUE (pdf_id, topic),
        FOREIGN KEY (pdf_id) REFERENCES pdfs(id) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS idx_tutor_quiz_topics_pdf ON tutor_quiz_topics(pdf_id, sort_order);
    `);
    logger.info('Created table tutor_quiz_topics');
  }

  // 每題歸屬的主題（出題時由模型回報並比對到主題清單）。用來統計「這個主題我答得怎麼樣」，
  // 一輪練習可以同時選好幾個主題，所以歸因不能靠 session 層級的主題清單。
  if (tableExists('tutor_quiz_questions') && !columnExists('tutor_quiz_questions', 'topic')) {
    db.exec(`ALTER TABLE tutor_quiz_questions ADD COLUMN topic TEXT`);
    logger.info('Added column tutor_quiz_questions.topic');
  }

  // 練習可以同時聚焦多個主題，所以主題從單一字串改存 JSON 陣列。既有 session 的 topic
  // 搬進來當單元素，避免進行中的練習在升級後突然變成「整份簡報」。
  if (tableExists('tutor_quiz_sessions') && !columnExists('tutor_quiz_sessions', 'topics_json')) {
    db.exec(`ALTER TABLE tutor_quiz_sessions ADD COLUMN topics_json TEXT NOT NULL DEFAULT '[]'`);
    db.exec(`UPDATE tutor_quiz_sessions SET topics_json = json_array(topic) WHERE TRIM(topic) != ''`);
    logger.info('Added column tutor_quiz_sessions.topics_json');
  }

  // 多選題：使用者開始練習前自行選擇是否包含。單選題沿用 correct_index／answered_index；
  // 多選題另把完整的正解與作答集合存成 JSON（correct_index／answered_index 仍填第一個，
  // 讓既有「answered_index IS NOT NULL＝已作答」的查詢與統計不必改）。
  if (tableExists('tutor_quiz_sessions') && !columnExists('tutor_quiz_sessions', 'allow_multi')) {
    db.exec(`ALTER TABLE tutor_quiz_sessions ADD COLUMN allow_multi INTEGER NOT NULL DEFAULT 0`);
    logger.info('Added column tutor_quiz_sessions.allow_multi');
  }
  if (tableExists('tutor_quiz_questions') && !columnExists('tutor_quiz_questions', 'correct_indices_json')) {
    db.exec(`ALTER TABLE tutor_quiz_questions ADD COLUMN correct_indices_json TEXT`);
    db.exec(`ALTER TABLE tutor_quiz_questions ADD COLUMN answered_indices_json TEXT`);
    logger.info('Added columns tutor_quiz_questions.correct_indices_json / answered_indices_json');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS account_weekly_usage (
      account_id TEXT NOT NULL,
      week_start TEXT NOT NULL,
      cost_usd REAL NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (account_id, week_start)
    );
  `);

  // 給 ChatGPT 用的遠端 MCP 端點需要 OAuth：ChatGPT 只肯用 OAuth 或完全不認證，沒有
  // 「填一個 API key」的欄位，所以既有的 MCP auth token 接不上去。這三張表就是最小的
  // OAuth 2.1 授權伺服器狀態。存進 DB 而不是放記憶體，是因為 ChatGPT 那端把 connector
  // 授權一次就長期留著——重啟後端就讓所有既有連線失效，使用者要重新授權才能用，很難察覺。
  db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
      client_id TEXT PRIMARY KEY,
      client_name TEXT NOT NULL,
      redirect_uris TEXT NOT NULL,
      client_secret TEXT,
      created_at TEXT NOT NULL
    );
  `);

  // ChatGPT 期望能拿到 client_secret：宣告只支援公開 client（token_endpoint_auth_method
  // 為 none）時，它會判定伺服器「不支援動態註冊」而拒絕建立 connector。欄位可為 NULL，
  // 舊資料與真正的公開 client 都還是合法的。
  if (tableExists('mcp_oauth_clients') && !columnExists('mcp_oauth_clients', 'client_secret')) {
    db.exec(`ALTER TABLE mcp_oauth_clients ADD COLUMN client_secret TEXT`);
    logger.info('Added column mcp_oauth_clients.client_secret');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
      code TEXT PRIMARY KEY,
      client_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      redirect_uri TEXT NOT NULL,
      code_challenge TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
  `);

  db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
      access_token TEXT PRIMARY KEY,
      refresh_token TEXT,
      client_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  db.exec(`CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_refresh ON mcp_oauth_tokens(refresh_token);`);

  logger.info({ dbPath: config.dbPath }, 'Database migrations applied');
}

function normalizeLifecycleStatuses(): void {
  const now = new Date().toISOString();
  const pdfPlaceholders = PDF_STATUSES.map(() => '?').join(', ');
  const pagePlaceholders = PAGE_STATUSES.map(() => '?').join(', ');

  const invalidPdfs = db
    .prepare(`SELECT COUNT(*) AS count FROM pdfs WHERE status NOT IN (${pdfPlaceholders})`)
    .get(...PDF_STATUSES) as { count: number };
  if (invalidPdfs.count > 0) {
    db.prepare(
      `UPDATE pdfs
          SET status = 'failed',
              error_message = COALESCE(error_message, 'Invalid lifecycle status normalized during migration'),
              updated_at = ?
        WHERE status NOT IN (${pdfPlaceholders})`,
    ).run(now, ...PDF_STATUSES);
    logger.warn({ count: invalidPdfs.count }, 'Normalized invalid PDF lifecycle statuses');
  }

  const invalidPages = db
    .prepare(`SELECT COUNT(*) AS count FROM pages WHERE status NOT IN (${pagePlaceholders})`)
    .get(...PAGE_STATUSES) as { count: number };
  if (invalidPages.count > 0) {
    db.prepare(
      `UPDATE pages
          SET status = 'failed',
              error_message = COALESCE(error_message, 'Invalid lifecycle status normalized during migration'),
              updated_at = ?
        WHERE status NOT IN (${pagePlaceholders})`,
    ).run(now, ...PAGE_STATUSES);
    logger.warn({ count: invalidPages.count }, 'Normalized invalid page lifecycle statuses');
  }
}

migrate();

export function closeDb(): void {
  db.close();
}

export function savePageGenerationPrompt(
  pdfId: string,
  pageNumber: number,
  stage: 'image' | 'script' | 'audio',
  promptText: string,
  model?: string,
): void {
  try {
    db.prepare(
      `INSERT OR REPLACE INTO page_generation_prompts (pdf_id, page_number, stage, prompt_text, model, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(pdfId, pageNumber, stage, promptText, model ?? null, new Date().toISOString());
  } catch {
    // best-effort; never block generation
  }
}

export interface PageGenerationPrompt {
  stage: string;
  prompt_text: string;
  model: string | null;
  created_at: string;
}

export function getPageGenerationPrompts(
  pdfId: string,
  pageNumber: number,
): PageGenerationPrompt[] {
  return db
    .prepare(
      `SELECT stage, prompt_text, model, created_at
         FROM page_generation_prompts
        WHERE pdf_id = ? AND page_number = ?
        ORDER BY CASE stage WHEN 'image' THEN 1 WHEN 'script' THEN 2 WHEN 'audio' THEN 3 ELSE 4 END`,
    )
    .all(pdfId, pageNumber) as PageGenerationPrompt[];
}
