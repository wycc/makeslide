/**
 * VoAI ConnectAPI text-to-speech (https://connect.voai.ai/docs/).
 *
 * - `POST {base}/TTS/Speech`, header `x-api-key`, JSON body {version, text, speaker, style, speed, …};
 *   the response body is the audio itself (no JSON wrapper), failures are JSON `{ "msg": "…" }`.
 * - `text` is capped at 1000 characters, so a longer segment is split at sentence boundaries and the
 *   pieces' PCM joined into one WAV.
 * - 529 means "concurrency limit reached" — retryable, like 429.
 * - `GET {base}/TTS/GetSpeaker` lists every model's speakers and their styles.
 *
 * A VoAI voice is a speaker name with an optional style: 「佑希」 or 「佑希:聊天」. The style defaults
 * to 「預設」, which the docs show on every speaker.
 */
import { OPENAI_TTS_VOICES } from '../config';
import { VOAI_DEFAULT_BASE_URL, VOAI_DEFAULT_TTS_MODEL, type RuntimeAiSettings } from './aiSettings';
import { buildWavPcm16, parseWavPcmChunk } from './wav';
import { isGeminiVoiceName } from './gemini';

/** VoAI's own limit on `text` per request. */
export const VOAI_TEXT_MAX_CHARS = 1000;
export const VOAI_DEFAULT_STYLE = '預設';
/** Used when neither the deck nor the settings name a speaker (both appear in VoAI's docs). */
export const VOAI_DEFAULT_SPEAKER1_VOICE = '佑希';
export const VOAI_DEFAULT_SPEAKER2_VOICE = '子墨';
const VOAI_REQUEST_TIMEOUT_MS = 120_000;

export class VoaiApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'VoaiApiError';
    this.status = status;
  }
}

export function voaiBaseUrlOf(settings: Pick<RuntimeAiSettings, 'voaiBaseUrl'>): string {
  return (settings.voaiBaseUrl.trim() || VOAI_DEFAULT_BASE_URL).replace(/\/+$/, '');
}

export function voaiModelOf(settings: Pick<RuntimeAiSettings, 'voaiTtsModel'>): string {
  return settings.voaiTtsModel.trim() || VOAI_DEFAULT_TTS_MODEL;
}

/** 「佑希:聊天」→ {speaker: 佑希, style: 聊天}; the style is optional (full-width colon accepted too). */
export function parseVoaiVoice(voice: string): { speaker: string; style: string } {
  const trimmed = voice.trim();
  const idx = trimmed.search(/[:：]/);
  if (idx < 0) return { speaker: trimmed, style: VOAI_DEFAULT_STYLE };
  const speaker = trimmed.slice(0, idx).trim();
  const style = trimmed.slice(idx + 1).trim();
  return { speaker, style: style || VOAI_DEFAULT_STYLE };
}

/**
 * Whether a voice name can be a VoAI speaker. A deck made under OpenAI or Gemini still carries their
 * voice names (nova, Kore…); sending one to VoAI is a guaranteed 400, so the resolver skips them and
 * falls through to the next candidate. Anything else is let through: the speaker list depends on the
 * account and model, and VoAI itself says which names it does not know.
 */
export function isVoaiVoiceUsable(voice: string | null | undefined): boolean {
  const v = (voice ?? '').trim();
  if (!v) return false;
  const { speaker } = parseVoaiVoice(v);
  if (!speaker) return false;
  const lower = speaker.toLowerCase();
  if ((OPENAI_TTS_VOICES as readonly string[]).includes(lower)) return false;
  if (isGeminiVoiceName(speaker)) return false;
  return true;
}

/** VoAI accepts speed in [0.5, 1.5]. */
export function clampVoaiSpeed(speed: number | null | undefined): number {
  const s = typeof speed === 'number' && Number.isFinite(speed) ? speed : 1;
  return Math.min(1.5, Math.max(0.5, s));
}

/**
 * Split text into pieces of at most `max` characters, preferring sentence ends, then commas, then a
 * hard cut — so a long segment does not get truncated mid-word by the 1000-character cap.
 */
export function splitVoaiText(text: string, max: number = VOAI_TEXT_MAX_CHARS): string[] {
  const pieces: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const window = rest.slice(0, max);
    let cut = -1;
    for (const re of [/[。！？!?\n]/g, /[，、；;,]/g, /\s/g]) {
      let m: RegExpExecArray | null;
      let last = -1;
      while ((m = re.exec(window)) !== null) last = m.index;
      // Do not make absurdly small pieces just to land on punctuation.
      if (last >= max / 2) { cut = last + 1; break; }
    }
    if (cut <= 0) cut = max;
    const piece = rest.slice(0, cut).trim();
    if (piece) pieces.push(piece);
    rest = rest.slice(cut).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

async function voaiErrorFrom(response: Response): Promise<VoaiApiError> {
  const raw = await response.text().catch(() => '');
  let msg = raw.trim();
  try {
    const parsed = JSON.parse(raw) as { msg?: unknown; message?: unknown };
    if (typeof parsed.msg === 'string') msg = parsed.msg;
    else if (typeof parsed.message === 'string') msg = parsed.message;
  } catch {
    // not JSON; keep the body text
  }
  const hint = response.status === 529 ? '（VoAI 同時請求數已達上限）' : '';
  // 529 is "too many concurrent requests", not a server fault; report it as 429 so the shared retry
  // logic treats it as the back-off-and-retry case it is.
  const status = response.status === 529 ? 429 : response.status;
  return new VoaiApiError(status, `VoAI TTS ${response.status}${hint}: ${msg || response.statusText}`);
}

/** One `POST /TTS/Speech` request, text already within the 1000-character limit. Returns WAV bytes. */
async function requestVoaiSpeech(params: {
  baseUrl: string;
  apiKey: string;
  model: string;
  text: string;
  speaker: string;
  style: string;
  speed: number;
  language?: string;
  fetchImpl: typeof fetch;
}): Promise<Buffer> {
  const body: Record<string, unknown> = {
    version: params.model,
    text: params.text,
    speaker: params.speaker,
    style: params.style,
    speed: params.speed,
  };
  // Only Mosa reads `language` (zh-TW or nan-TW); any other model ignores it.
  if (params.language && params.model.toLowerCase() === 'mosa') body.language = params.language;
  const response = await params.fetchImpl(`${params.baseUrl}/TTS/Speech`, {
    method: 'POST',
    headers: {
      'x-api-key': params.apiKey,
      'x-output-format': 'wav',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(VOAI_REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) throw await voaiErrorFrom(response);
  return Buffer.from(await response.arrayBuffer());
}

/**
 * Synthesize `text` with VoAI. Text over the 1000-character cap is spoken in several requests and
 * joined into a single WAV.
 */
export async function synthesizeVoaiSpeech(params: {
  settings: Pick<RuntimeAiSettings, 'voaiApiKey' | 'voaiBaseUrl' | 'voaiTtsModel'>;
  text: string;
  voice: string;
  speed?: number | null;
  /** Only Mosa uses it: 'zh-TW' (Mandarin) or 'nan-TW' (Taiwanese Hokkien). */
  language?: string;
  fetchImpl?: typeof fetch;
}): Promise<Buffer> {
  const apiKey = params.settings.voaiApiKey.trim();
  if (!apiKey) throw new VoaiApiError(401, 'VOAI_API_KEY is not set — cannot synthesize speech with VoAI.');
  const { speaker, style } = parseVoaiVoice(params.voice);
  if (!speaker) throw new VoaiApiError(400, 'No VoAI speaker selected.');
  const common = {
    baseUrl: voaiBaseUrlOf(params.settings),
    apiKey,
    model: voaiModelOf(params.settings),
    speaker,
    style,
    speed: clampVoaiSpeed(params.speed),
    language: params.language,
    fetchImpl: params.fetchImpl ?? fetch,
  };
  const pieces = splitVoaiText(params.text);
  if (pieces.length === 0) throw new VoaiApiError(400, 'VoAI TTS: empty text');
  const buffers: Buffer[] = [];
  for (const text of pieces) buffers.push(await requestVoaiSpeech({ ...common, text }));
  if (buffers.length === 1) return buffers[0]!;
  const parsed = buffers.map((b) => parseWavPcmChunk(b));
  const first = parsed[0];
  if (!first || parsed.some((p) => !p || p.sampleRate !== first.sampleRate || p.channels !== first.channels)) {
    throw new VoaiApiError(502, 'VoAI TTS returned audio that is not consistent 16-bit WAV; cannot join long text.');
  }
  return buildWavPcm16(Buffer.concat(parsed.map((p) => p!.data)), first.sampleRate, first.channels);
}

export interface VoaiSpeaker {
  name: string;
  styles: string[];
  gender?: string;
  age?: number;
  category?: string;
}
export interface VoaiModelSpeakers {
  version: string;
  remark?: string;
  speakers: VoaiSpeaker[];
}

/** `GET /TTS/GetSpeaker`: every model and its speakers, as the account sees them. */
export async function listVoaiSpeakers(params: {
  settings: Pick<RuntimeAiSettings, 'voaiApiKey' | 'voaiBaseUrl'>;
  fetchImpl?: typeof fetch;
}): Promise<VoaiModelSpeakers[]> {
  const apiKey = params.settings.voaiApiKey.trim();
  if (!apiKey) throw new VoaiApiError(401, 'VOAI_API_KEY is not set.');
  const response = await (params.fetchImpl ?? fetch)(`${voaiBaseUrlOf(params.settings)}/TTS/GetSpeaker`, {
    headers: { 'x-api-key': apiKey },
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) throw await voaiErrorFrom(response);
  const json = (await response.json()) as {
    data?: { models?: Array<{ info?: { version?: unknown; remark?: unknown }; speakers?: unknown[] }> };
  };
  const models = Array.isArray(json.data?.models) ? json.data!.models! : [];
  return models.map((m) => ({
    version: typeof m.info?.version === 'string' ? m.info.version : '',
    ...(typeof m.info?.remark === 'string' ? { remark: m.info.remark } : {}),
    speakers: (Array.isArray(m.speakers) ? m.speakers : [])
      .map((raw) => {
        const s = raw as Record<string, unknown>;
        return {
          name: typeof s.name === 'string' ? s.name : '',
          styles: Array.isArray(s.styles) ? s.styles.filter((x): x is string => typeof x === 'string') : [],
          ...(typeof s.gender === 'string' ? { gender: s.gender } : {}),
          ...(typeof s.age === 'number' ? { age: s.age } : {}),
          ...(typeof s.category === 'string' ? { category: s.category } : {}),
        };
      })
      .filter((s) => s.name),
  }));
}
