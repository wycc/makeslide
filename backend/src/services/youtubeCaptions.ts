import { getSubtitles } from 'youtube-caption-extractor';
import { spawn } from 'node:child_process';
import ffmpegStatic from 'ffmpeg-static';

const FFMPEG = ffmpegStatic ?? 'ffmpeg';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { logger } from '../logger';
import { transcribeAudioBuffer } from './openai';

export interface YoutubeCaptionLine {
  start: number;
  dur: number;
  text: string;
}

export interface YoutubeCaptionResult {
  language: string | null;
  lines: YoutubeCaptionLine[];
  normalizedText: string;
}

const YT_DLP_DOWNLOAD_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

// yt-dlp requires Python >= 3.10. The bundled zipapp's shebang (#!/usr/bin/env
// python3) may resolve to an older interpreter (e.g. Anaconda 3.8), so we run it
// with an explicitly resolved interpreter instead of relying on the shebang.
// YT_DLP_PYTHON (in .env) names one explicitly, for machines whose system Python is too old —
// Ubuntu 20.04 ships 3.8 and nothing newer, so neither yt-dlp layer ever ran on such a host.
function pythonCandidates(): string[] {
  const explicit = process.env.YT_DLP_PYTHON?.trim();
  return [...(explicit ? [explicit] : []), 'python3.12', 'python3.11', 'python3.10', 'python3'];
}

let cachedPython: string | null | undefined;
async function resolvePython(): Promise<string | null> {
  if (cachedPython !== undefined) return cachedPython;
  for (const py of pythonCandidates()) {
    const ok = await new Promise<boolean>((resolve) => {
      const p = spawn(
        py,
        ['-c', 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)'],
        { stdio: 'ignore' },
      );
      p.on('close', (code) => resolve(code === 0));
      p.on('error', () => resolve(false));
    });
    if (ok) {
      cachedPython = py;
      return py;
    }
  }
  cachedPython = null;
  return null;
}

async function canRun(python: string, bin: string): Promise<boolean> {
  return await new Promise<boolean>((resolve) => {
    const p = spawn(python, [bin, '--version'], { stdio: 'ignore' });
    p.on('close', (code) => resolve(code === 0));
    p.on('error', () => resolve(false));
  });
}

// Captions-only yt-dlp runs (--skip-download) are small and fast; the full audio
// download in transcribeByStt() needs more headroom for long videos.
const YT_DLP_CAPTIONS_TIMEOUT_MS = 2 * 60_000;
const YT_DLP_AUDIO_TIMEOUT_MS = 10 * 60_000;
const FFMPEG_TIMEOUT_MS = 2 * 60_000;

interface SpawnCaptureResult {
  code: number | null;
  signal: NodeJS.Signals | null;
  timedOut: boolean;
  stdout: string;
  stderr: string;
  spawnError: Error | null;
}

/**
 * Runs `command`, capturing stdout/stderr, and kills it (SIGTERM) if it hasn't exited within
 * `timeoutMs`. `spawn()` has no native timeout option (unlike `execFile`, see
 * presentationGit.ts's `gitOpts()`), so without this a hung yt-dlp/ffmpeg process — a network
 * stall, a YouTube anti-bot challenge that never resolves — blocks forever; with
 * `PROCESS_CONCURRENCY` defaulting to 2, just one or two stuck YouTube imports is enough to
 * starve the entire processing queue, including unrelated PDF uploads.
 */
/** Exported for unit testing; not part of this module's public extraction API. */
export function spawnWithTimeout(
  command: string,
  args: string[],
  options: Parameters<typeof spawn>[2],
  timeoutMs: number,
): Promise<SpawnCaptureResult> {
  return new Promise((resolve) => {
    const p = spawn(command, args, options);
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      p.kill('SIGTERM');
    }, timeoutMs);
    p.stdout?.on('data', (buf) => {
      stdout += String(buf);
    });
    p.stderr?.on('data', (buf) => {
      stderr += String(buf);
    });
    p.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, timedOut, stdout, stderr, spawnError: null });
    });
    p.on('error', (err) => {
      clearTimeout(timer);
      resolve({ code: null, signal: null, timedOut, stdout, stderr, spawnError: err });
    });
  });
}

// Run yt-dlp through the resolved Python interpreter and resolve to true on exit
// code 0. stdout/stderr are captured and logged (truncated) for diagnostics.
async function runYtDlp(
  python: string,
  ytDlpBin: string,
  cmdArgs: string[],
  videoId: string,
  timeoutMs: number,
): Promise<boolean> {
  // Recent yt-dlp needs a JavaScript runtime to solve YouTube's player
  // challenges; without one extraction fails with "This video is not
  // available". Point it at the same Node binary running this backend.
  const spawnArgs = [ytDlpBin, '--js-runtimes', `node:${process.execPath}`, ...cmdArgs];
  const cmdline = `${python} ${spawnArgs.map((a) => (/\s/.test(a) ? JSON.stringify(a) : a)).join(' ')}`;
  logger.info({ videoId, command: cmdline }, 'yt-dlp spawn');

  const { code, signal, timedOut, stdout, stderr, spawnError } = await spawnWithTimeout(
    python,
    spawnArgs,
    { stdio: ['ignore', 'pipe', 'pipe'] },
    timeoutMs,
  );
  if (spawnError) {
    logger.error({ err: spawnError, videoId, command: cmdline }, 'yt-dlp spawn error');
    return false;
  }
  const outShort = stdout.length > 4000 ? `${stdout.slice(0, 4000)}\n...[truncated]` : stdout;
  const errShort = stderr.length > 4000 ? `${stderr.slice(0, 4000)}\n...[truncated]` : stderr;
  if (timedOut) {
    logger.error({ videoId, timeoutMs }, 'yt-dlp timed out and was killed');
  }
  logger.info(
    { videoId, exitCode: code, signal, timedOut, stdout: outShort, stderr: errShort },
    'yt-dlp finished',
  );
  return code === 0 && !timedOut;
}

async function runFfmpeg(args: string[], videoId: string): Promise<boolean> {
  const { code, timedOut, stderr, spawnError } = await spawnWithTimeout(
    FFMPEG,
    args,
    { stdio: ['ignore', 'ignore', 'pipe'] },
    FFMPEG_TIMEOUT_MS,
  );
  if (spawnError) {
    logger.error({ err: spawnError, videoId }, 'ffmpeg spawn error');
    return false;
  }
  if (timedOut) {
    logger.error({ videoId, timeoutMs: FFMPEG_TIMEOUT_MS }, 'ffmpeg timed out and was killed');
  }
  if (code !== 0) {
    const errShort = stderr.length > 2000 ? `${stderr.slice(0, 2000)}\n...[truncated]` : stderr;
    logger.warn({ videoId, exitCode: code, timedOut, stderr: errShort }, 'ffmpeg finished with error');
  }
  return code === 0 && !timedOut;
}

async function downloadFile(url: string, dest: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = https.get(url, (res) => {
      const status = res.statusCode ?? 0;
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume();
        downloadFile(res.headers.location, dest).then(resolve).catch(reject);
        return;
      }
      if (status < 200 || status >= 300) {
        res.resume();
        reject(new Error(`Download yt-dlp failed with status ${status}`));
        return;
      }

      const out = fs.createWriteStream(dest, { mode: 0o755 });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve()));
      out.on('error', (err) => reject(err));
    });
    req.on('error', reject);
  });
}

async function ensureYtDlpBinary(python: string): Promise<string | null> {
  const workspaceYtDlpPath = path.resolve(process.cwd(), 'yt-dlp');
  const localCandidates = [
    workspaceYtDlpPath,
    path.resolve(process.cwd(), '../yt-dlp'),
  ];

  for (const p of localCandidates) {
    if (await canRun(python, p)) return p;
  }

  const binPath: string = workspaceYtDlpPath;
  try {
    await fs.promises.access(binPath, fs.constants.X_OK);
    return binPath;
  } catch {
    // continue
  }

  try {
    await downloadFile(YT_DLP_DOWNLOAD_URL, binPath);
    await fs.promises.chmod(binPath, 0o755);
    if (await canRun(python, binPath)) return binPath;
  } catch {
    return null;
  }
  return null;
}

async function fetchByYtDlp(videoId: string, language?: string | null): Promise<YoutubeCaptionResult | null> {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ms-ytcap-'));
  const base = path.join(tmpDir, 'cap');
  const preferred = (language?.trim() || 'zh-TW');
  const url = `https://www.youtube.com/watch?v=${videoId}`;
  const python = await resolvePython();
  if (!python) {
    logger.error({ videoId }, 'no Python >= 3.10 interpreter found for yt-dlp');
    return null;
  }
  const ytDlpBin = await ensureYtDlpBinary(python);
  if (!ytDlpBin) return null;

  const langCandidates = Array.from(
    new Set([preferred, 'zh-TW', 'zh-Hant', 'zh', 'ja', 'en-US', 'en']),
  );

  for (const lang of langCandidates) {
    const args = [
      '--skip-download',
      '--write-auto-subs',
      '--write-subs',
      '--sub-langs', lang,
      '--sub-format', 'vtt',
      '--ignore-errors',
      '-o', `${base}.%(ext)s`,
      url,
    ];

    const ok = await runYtDlp(python, ytDlpBin, args, videoId, YT_DLP_CAPTIONS_TIMEOUT_MS);
    if (!ok) continue;

    const files = await fs.promises.readdir(tmpDir);
    const vtt = files
      .filter((f) => f.endsWith('.vtt'))
      .sort((a, b) => b.localeCompare(a))[0];
    if (!vtt) continue;

    const raw = await fs.promises.readFile(path.join(tmpDir, vtt), 'utf8');
    const lines = raw
      .split('\n')
      .map((s) => s.trim())
      // Drop VTT structural lines
      .filter((s) => s && !s.startsWith('WEBVTT') && !s.includes('-->') && !/^\d+$/.test(s))
      // Strip inline timing markers emitted by YouTube auto-captions: <00:00:04.095><c>word</c>
      .map((s) => s.replace(/<[^>]+>/g, '').trim())
      .filter((s) => s.length > 0);

    // Deduplicate consecutive identical lines (auto-captions repeat each phrase 2-3×)
    const deduped: string[] = [];
    for (const line of lines) {
      if (deduped[deduped.length - 1] !== line) deduped.push(line);
    }

    const normalized = deduped.join('\n').trim();
    if (!normalized) continue;

    return {
      language: lang,
      lines: deduped.map((t, i) => ({ start: i, dur: 0, text: t })),
      normalizedText: normalized,
    };
  }
  return null;
}

// OpenAI's transcription endpoint caps uploads at 25 MB. We download a low
// bitrate mono mp3 and split it into time-based chunks so even long videos stay
// comfortably under the limit (48 kbps mono ≈ 7 MB / 20 min).
const STT_CHUNK_SECONDS = 20 * 60;

// Fallback when no subtitle track is available at all: download the audio with
// yt-dlp and transcribe it with OpenAI speech-to-text. Returns null (rather than
// throwing) so the caller can fall through to a NO_CAPTION_AVAILABLE error.
async function transcribeByStt(
  videoId: string,
  language?: string | null,
  onProgress?: (step: YoutubeProgressStep) => void,
  audioSavePath?: string,
): Promise<YoutubeCaptionResult | null> {
  const python = await resolvePython();
  if (!python) {
    logger.error({ videoId }, 'no Python >= 3.10 interpreter found for yt-dlp (STT fallback)');
    return null;
  }
  const ytDlpBin = await ensureYtDlpBinary(python);
  if (!ytDlpBin) return null;

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'ms-ytstt-'));
  try {
    const url = `https://www.youtube.com/watch?v=${videoId}`;
    logger.info({ videoId }, 'youtube STT fallback: downloading audio');
    const downloaded = await runYtDlp(
      python,
      ytDlpBin,
      [
        '-x',
        '--audio-format', 'mp3',
        // Downmix to mono 16 kHz at a low bitrate — plenty for speech and keeps
        // chunks small enough for the transcription endpoint.
        '--ffmpeg-location', FFMPEG,
        '--postprocessor-args', 'ffmpeg:-ac 1 -ar 16000 -b:a 48k',
        '--ignore-errors',
        '-o', path.join(tmpDir, 'audio.%(ext)s'),
        url,
      ],
      videoId,
      YT_DLP_AUDIO_TIMEOUT_MS,
    );
    if (!downloaded) return null;

    const mp3 = (await fs.promises.readdir(tmpDir)).find((f) => f.endsWith('.mp3'));
    if (!mp3) {
      logger.warn({ videoId }, 'youtube STT fallback: no audio file produced');
      return null;
    }
    const audioPath = path.join(tmpDir, mp3);

    // Persist the downloaded audio so it can be reviewed as a source later —
    // do this before segmenting/cleanup removes the temp directory.
    if (audioSavePath) {
      try {
        await fs.promises.copyFile(audioPath, audioSavePath);
      } catch (err) {
        logger.warn({ err, videoId }, 'youtube STT fallback: failed to persist source audio');
      }
    }

    // Split into chunks; mp3 frames are self-contained so a stream copy is safe.
    const segmented = await runFfmpeg(
      [
        '-i', audioPath,
        '-f', 'segment',
        '-segment_time', String(STT_CHUNK_SECONDS),
        '-c', 'copy',
        path.join(tmpDir, 'chunk_%03d.mp3'),
      ],
      videoId,
    );
    let chunkFiles = segmented
      ? (await fs.promises.readdir(tmpDir)).filter((f) => /^chunk_\d+\.mp3$/.test(f)).sort()
      : [];
    if (chunkFiles.length === 0) chunkFiles = [mp3];

    onProgress?.('transcribing_audio');
    const texts: string[] = [];
    for (const chunk of chunkFiles) {
      const buf = await fs.promises.readFile(path.join(tmpDir, chunk));
      if (buf.length === 0) continue;
      try {
        const text = await transcribeAudioBuffer(buf, chunk, 'audio/mpeg');
        if (text) texts.push(text);
      } catch (err) {
        logger.error({ err, videoId, chunk }, 'youtube STT fallback: transcription failed');
        return null;
      }
    }

    const normalized = texts.join('\n').trim();
    if (!normalized) return null;
    const lines = normalized
      .split('\n')
      .map((s) => s.trim())
      .filter(Boolean);
    logger.info(
      { videoId, chunks: chunkFiles.length, lines: lines.length },
      'youtube STT fallback: transcription succeeded',
    );
    return {
      language: language ?? null,
      lines: lines.map((t, i) => ({ start: i, dur: 0, text: t })),
      normalizedText: normalized,
    };
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

/** The language of the caption track a timedtext URL fetches (`tlang` for a translation, else `lang`). */
export function captionUrlLanguage(url: string): string | null {
  try {
    const params = new URL(url).searchParams;
    return params.get('tlang') || params.get('lang') || null;
  } catch {
    return null;
  }
}

const TRADITIONAL_CHINESE = new Set(['zh-tw', 'zh-hant', 'zh-hk', 'zh-hant-tw', 'zh-hant-hk']);

/**
 * Whether a track in `actual` answers a request for `requested`: the same code, a regional
 * variant of it (`en` ← `en-US`, `zh` ← `zh-TW`), or Traditional Chinese under either name.
 */
export function captionLanguageMatches(requested: string, actual: string): boolean {
  const r = requested.trim().toLowerCase();
  const a = actual.trim().toLowerCase();
  if (r === a || a.startsWith(`${r}-`)) return true;
  return TRADITIONAL_CHINESE.has(r) && TRADITIONAL_CHINESE.has(a);
}

/**
 * Subtitles in `lang`, or null when the video has no track in that language.
 *
 * youtube-caption-extractor quietly falls back to the video's first track when the requested
 * language is missing: asking an English talk for `zh-TW` returned its Arabic auto-captions, which
 * would have become the deck's script. Its fetch is ours, so the track URL it ends up fetching
 * tells which language it really picked. `lang` undefined means "any track" and accepts whatever
 * comes back; the language reported is then the real one.
 */
async function fetchSubtitlesInLanguage(
  videoId: string,
  lang: string | undefined,
): Promise<{ raw: Awaited<ReturnType<typeof getSubtitles>>; language: string | null } | null> {
  let trackLanguage: string | null = null;
  const fetchImpl: typeof fetch = (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (/\/api\/timedtext\b/.test(url)) trackLanguage = captionUrlLanguage(url);
    return fetch(input, init);
  };
  const raw = await getSubtitles({ videoID: videoId, lang, fetch: fetchImpl });
  if (lang && trackLanguage && !captionLanguageMatches(lang, trackLanguage)) {
    logger.info({ videoId, requested: lang, got: trackLanguage }, 'youtube captions: no track in the requested language');
    return null;
  }
  return { raw, language: trackLanguage ?? lang ?? null };
}

function normalizeLineText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export type YoutubeProgressStep = 'downloading_captions' | 'downloading_audio' | 'transcribing_audio';

export async function fetchYoutubeCaptions(
  videoId: string,
  language?: string | null,
  onProgress?: (step: YoutubeProgressStep) => void,
  audioSavePath?: string,
): Promise<YoutubeCaptionResult> {
  onProgress?.('downloading_captions');
  const byYtDlp = await fetchByYtDlp(videoId, language);
  if (byYtDlp) return byYtDlp;
  const candidates = Array.from(
    new Set([
      language ?? undefined,
      undefined,
      'zh-TW',
      'zh-Hant',
      'zh',
      'en',
      'ja',
    ]),
  );

  let lastErr: unknown = null;
  for (const lang of candidates) {
    try {
      const fetched = await fetchSubtitlesInLanguage(videoId, lang);
      if (!fetched) continue;
      const lines: YoutubeCaptionLine[] = (fetched.raw ?? [])
        .map((r) => ({
          start: Number((r as { start?: string | number }).start ?? 0),
          dur: Number((r as { dur?: string | number }).dur ?? 0),
          text: normalizeLineText(String((r as { text?: string }).text ?? '')),
        }))
        .filter((r) => r.text.length > 0);

      if (lines.length === 0) continue;

      return {
        language: fetched.language,
        lines,
        normalizedText: lines.map((l) => l.text).join('\n'),
      };
    } catch (err) {
      lastErr = err;
    }
  }

  // No subtitle track of any kind — fall back to download + speech-to-text.
  logger.info({ videoId }, 'no caption track available, falling back to download + STT');
  onProgress?.('downloading_audio');
  try {
    const byStt = await transcribeByStt(videoId, language, onProgress, audioSavePath);
    if (byStt) return byStt;
  } catch (err) {
    logger.error({ err, videoId }, 'STT fallback threw');
  }

  if (lastErr instanceof Error) {
    throw new Error(`NO_CAPTION_AVAILABLE: ${lastErr.message}`);
  }
  throw new Error('NO_CAPTION_AVAILABLE');
}
