import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

import * as OpenCC from 'opencc-js';

import { AUDIOCPP_BACKENDS, OPENAI_TTS_VOICES, config, isAudioCppBackend, type AudioCppBackend } from '../config';
import { logger } from '../logger';
import { getRuntimeAiSettings, type RuntimeAiSettings } from './aiSettings';
import crypto from 'node:crypto';
import {
  VOICE_FREEZE_TEXT,
  VOICE_FREEZE_TEXT_EN,
  audioCppVoiceRefDir,
  readVoiceRefTranscript,
  writeVoiceRefTranscript,
} from './audiocppVoiceRef';
import { currentAccountId } from './accountContext';
import {
  findBuiltAudioCppCli,
  inferAudioCppFamily,
  listInstalledAudioCppModels,
  pickDefaultAudioCppModel,
  resolveAudioCppCheckout,
  type InstalledAudioCppModel,
} from './audiocppModels';
import { isGeminiVoiceName } from './gemini';

/**
 * Local TTS through audio.cpp (https://github.com/0xShug0/audio.cpp) — a ggml-based C++ engine
 * that runs TTS models on this machine, so a deck can be narrated with no API key, no network
 * and no per-character cost.
 *
 * Two ways to reach it, because audio.cpp ships two front-ends and neither is strictly better:
 *   - 'cli'    — spawn `audiocpp_cli --task tts …` per segment. **This is the mode that can pick
 *                CPU or GPU**, since the backend is a command-line flag (`--backend`). Costs one
 *                process start (and one model load, unless the binary caches) per segment.
 *   - 'server' — POST to a long-running `audiocpp_server`'s OpenAI-compatible `/v1/audio/speech`.
 *                The model stays resident, so it is much faster per page, but the CPU/GPU choice
 *                belongs to that server's `server.json` (`"backend": "cuda"`), not to us.
 *
 * 'auto' picks server when a base URL is configured and CLI otherwise, which is what the two
 * settings already imply — nobody fills in a base URL for a server they don't run.
 */
export type AudioCppMode = 'auto' | 'cli' | 'server';

/** 'auto' is ours — resolved to one of AUDIOCPP_BACKENDS before anything is spawned. */
export type AudioCppBackendSetting = AudioCppBackend | 'auto';
export { AUDIOCPP_BACKENDS, isAudioCppBackend, type AudioCppBackend };

/**
 * Hardware probe for 'auto'. Kept as a pure function over an explicit description of the machine
 * so the decision is unit-testable without an actual GPU (the probing itself is `probeMachine`).
 *
 * Order is deliberate: Apple Silicon always has Metal, so on darwin there is nothing to detect;
 * elsewhere an NVIDIA driver means CUDA, an AMD one means HIP/ROCm, and CPU is the fallback that
 * always works. Vulkan is never auto-selected — it is portable but slower than the vendor
 * backends, so it only makes sense as an explicit choice.
 */
export function detectAudioCppBackend(machine: {
  platform: NodeJS.Platform;
  hasNvidia: boolean;
  hasRocm: boolean;
}): AudioCppBackend {
  if (machine.platform === 'darwin') return 'metal';
  if (machine.hasNvidia) return 'cuda';
  if (machine.hasRocm) return 'hip';
  return 'cpu';
}

/**
 * Whether this machine looks like it has an NVIDIA GPU available to the process.
 *
 * `CUDA_VISIBLE_DEVICES=''`/`-1` is the documented way to hide every GPU from a CUDA process, so
 * it is honoured here: an operator who sets it expects CPU, not a CUDA binary that fails at load.
 */
function hasNvidiaGpu(env: NodeJS.ProcessEnv = process.env): boolean {
  const visible = env.CUDA_VISIBLE_DEVICES?.trim();
  if (visible === '' || visible === '-1') return false;
  if (visible) return true;
  return fs.existsSync('/proc/driver/nvidia/version') || fs.existsSync('/dev/nvidiactl');
}

function hasRocmGpu(): boolean {
  return fs.existsSync('/dev/kfd');
}

/** Cached because it is a filesystem probe consulted once per synthesized segment. */
let detectedBackend: AudioCppBackend | null = null;

export function resolveAudioCppBackend(setting: string): AudioCppBackend {
  const value = setting.trim().toLowerCase();
  if (isAudioCppBackend(value)) return value;
  if (!detectedBackend) {
    detectedBackend = detectAudioCppBackend({
      platform: process.platform,
      hasNvidia: hasNvidiaGpu(),
      hasRocm: hasRocmGpu(),
    });
    logger.info({ backend: detectedBackend }, 'audiocpp: auto-detected compute backend');
  }
  return detectedBackend;
}

/** Test seam: forget the cached probe result. */
export function resetAudioCppBackendCache(): void {
  detectedBackend = null;
}

/**
 * Whether `voice` names a reference audio file (voice cloning, `--voice-ref`) rather than one of
 * the model's built-in voices.
 *
 * audio.cpp has no way to enumerate a family's built-in voice ids over the CLI, so the settings
 * field is free text and this is what tells the two uses apart. A path is the only thing a
 * built-in id can never be — ids are bare tokens like `alba`.
 */
export function looksLikeVoiceReference(voice: string): boolean {
  const v = voice.trim();
  if (!v) return false;
  return v.includes('/') || v.includes('\\') || /\.(wav|mp3|flac|ogg|m4a)$/i.test(v);
}

/**
 * The value stored in a voice field to mean "design the voice from the 人設 text".
 *
 * A sentinel rather than an extra settings field: this is the third answer to the question the
 * voice field already asks (packaged speaker / reference clip / designed), and a parallel boolean
 * would let the two disagree — "voice = vivian AND design = on" has no meaning. The leading space
 * keeps it outside the space of real values: speaker ids are bare tokens and paths never start
 * with one.
 */
export const AUDIOCPP_VOICE_DESIGN = ' voice-design';

/** Every Qwen3-TTS rule below keys off the family name the settings carry. */
export function isQwen3TtsFamily(family: string): boolean {
  return family.trim().toLowerCase().startsWith('qwen3_tts');
}

/**
 * BreezeTTS 2 (`breeze_tts`), the other family this app knows by name.
 *
 * It is the opposite shape to Qwen3-TTS and that is why both need naming: Breeze ships one GGUF
 * package rather than three, has no table of built-in speakers at all, and takes the description
 * of the voice it should use as a *request option* (`instruction`) rather than `--instruct`.
 * Cloning is a different task (`clon`), not a different flag on `tts`.
 */
export function isBreezeTtsFamily(family: string): boolean {
  return family.trim().toLowerCase().startsWith('breeze_tts');
}

/**
 * The built-in speaker used when a Qwen3-TTS segment reaches synthesis with no voice at all.
 *
 * Most families read an empty voice as "use your default", which is why the fallback chain is
 * allowed to end with nothing (see isAudioCppVoiceUsable). Qwen3-TTS CustomVoice has no default:
 * without `--speaker` it aborts with `Qwen3 custom voice prefill requires speaker`, a message that
 * names neither the page nor the setting behind it. One page of a deck can land here on its own —
 * a page written as a single narrator falls back to the deck's voice, which is empty on a deck
 * that only ever had per-speaker voices — so the whole deck synthesizes except that page.
 *
 * `vivian` because it is the first female Mandarin speaker in the package's own table and the one
 * the docs suggest as speaker 1; any of the nine would do, and the point is that the page is
 * produced with *some* voice and a warning rather than failing.
 */
export const AUDIOCPP_QWEN3_FALLBACK_SPEAKER = 'vivian';

/**
 * The two hosts' built-in speakers when a dual-host deck reaches Qwen3-TTS with neither configured:
 * a male and a female Mandarin speaker from the package's own table, matching the pair the other
 * providers ship with (沉穩男聲／活潑女聲). Without this both hosts fell through to
 * AUDIOCPP_QWEN3_FALLBACK_SPEAKER and the dialogue was one person talking to herself.
 */
export const AUDIOCPP_QWEN3_DEFAULT_SPEAKER_VOICES = { speaker1Voice: 'uncle_fu', speaker2Voice: 'vivian' } as const;

/**
 * Global speaker voices with Qwen3-TTS's defaults filled into the empty boxes. A box that is set is
 * kept; an empty one gets its default unless that would make both hosts the same speaker, in which
 * case it gets the other default. Other families are returned unchanged (Breeze has no speaker
 * table; its voice comes from the 人設).
 */
export function withAudioCppDefaultSpeakerVoices(
  family: string,
  voices: { speaker1Voice: string; speaker2Voice: string },
): { speaker1Voice: string; speaker2Voice: string } {
  if (!isQwen3TtsFamily(family)) return voices;
  const { speaker1Voice: d1, speaker2Voice: d2 } = AUDIOCPP_QWEN3_DEFAULT_SPEAKER_VOICES;
  const s1 = voices.speaker1Voice.trim() ? voices.speaker1Voice : '';
  const s2 = voices.speaker2Voice.trim() ? voices.speaker2Voice : '';
  const pick = (own: string, preferred: string, other: string, otherDefault: string): string => {
    if (own) return own;
    return other.trim().toLowerCase() === preferred ? otherDefault : preferred;
  };
  return { speaker1Voice: pick(s1, d1, s2, d2), speaker2Voice: pick(s2, d2, s1, d1) };
}

/**
 * `voice`, or the fallback speaker when this family cannot synthesize without one.
 *
 * Applied at the single entry point (synthesizeAudioCppSpeech) rather than in the CLI argument
 * builder, so the server mode — whose /v1/audio/speech has the same requirement — is covered by
 * the same rule.
 */
export function audioCppEffectiveVoice(params: { voice: string; family: string }): string {
  // Returned verbatim rather than trimmed: the Voice Design sentinel is a value whose leading
  // space is part of it.
  if (params.voice.trim()) return params.voice;
  return isQwen3TtsFamily(params.family) ? AUDIOCPP_QWEN3_FALLBACK_SPEAKER : '';
}

/**
 * Where a voice comes from, which for Qwen3-TTS also decides **which model package and which
 * task** the CLI has to be given:
 *
 * | mode        | package     | task   | voice flag     |
 * |-------------|-------------|--------|----------------|
 * | 'speaker'   | CustomVoice | `tts`  | `--speaker`    |
 * | 'reference' | Base        | `tts`  | `--voice-ref`  |
 * | 'design'    | VoiceDesign | `vdes` | none (`--instruct` carries it) |
 *
 * These are three separate downloads, not three modes of one model: CustomVoice has no cloning
 * path, Base has no packaged speakers, and VoiceDesign only answers to `--task vdes`. Asking the
 * wrong one fails every segment, so the mode picks the package instead of the user having to
 * retype a model path whenever they change a voice.
 */
export type AudioCppVoiceMode = 'speaker' | 'reference' | 'design';

export function audioCppVoiceMode(voice: string): AudioCppVoiceMode {
  const v = voice.trim();
  if (v === AUDIOCPP_VOICE_DESIGN.trim() || voice === AUDIOCPP_VOICE_DESIGN) return 'design';
  return looksLikeVoiceReference(v) ? 'reference' : 'speaker';
}

/**
 * The `--task` a mode runs under, which is family business rather than a property of the mode.
 *
 * Qwen3-TTS keeps cloning on `tts` and moves *design* to its own package and task (`vdes`).
 * BreezeTTS 2 is the mirror image: designing a voice is an ordinary `tts` call carrying an
 * instruction, and it is *cloning* that has its own task (`clon`). Getting this wrong is not a
 * subtle difference in output — the run aborts.
 */
export function audioCppTaskFor(mode: AudioCppVoiceMode, family = ''): 'tts' | 'vdes' | 'clon' {
  if (isBreezeTtsFamily(family)) return mode === 'reference' ? 'clon' : 'tts';
  return mode === 'design' ? 'vdes' : 'tts';
}

/**
 * Whether designing a voice for this family needs the CLI (a task the speech endpoint cannot ask
 * for). True for Qwen3-TTS's `vdes`; false for a family that designs on an ordinary `tts` call.
 */
export function audioCppDesignNeedsCli(family: string): boolean {
  return audioCppTaskFor('design', family) !== 'tts';
}

/**
 * The three Qwen3-TTS package directory names, as `model_manager_v2.py` writes them, and the mode
 * each one serves. The `-GGUF` suffix is part of the downloaded name but not of the upstream
 * documentation's, so both spellings have to be recognised.
 */
const QWEN3_PACKAGE_MARKERS: ReadonlyArray<{ mode: AudioCppVoiceMode; marker: string }> = [
  { mode: 'speaker', marker: 'CustomVoice' },
  { mode: 'design', marker: 'VoiceDesign' },
  { mode: 'reference', marker: 'Base' },
];

/**
 * The model path for `mode`, derived from whichever Qwen3 package the settings point at.
 *
 * Deriving beats asking: the three packages live side by side under the same models root and
 * differ by one word in the directory name, so a user who configured any one of them has already
 * told us where the others are. Returns null when the configured path carries no recognisable
 * package name — then the caller keeps the configured path, which is the only honest answer for a
 * family we know nothing about.
 *
 * `Base` is matched last and only as a whole word: `Qwen3-TTS-…-Base-GGUF` contains no other
 * marker, but a careless substring match on "Base" would also fire on a path that merely has the
 * word inside a longer directory name.
 */
export function audioCppModelPathForMode(model: string, mode: AudioCppVoiceMode): string | null {
  const trimmed = model.trim();
  if (!trimmed) return null;
  const dir = path.dirname(trimmed);
  const base = path.basename(trimmed);
  const target = QWEN3_PACKAGE_MARKERS.find((entry) => entry.mode === mode);
  if (!target) return null;
  for (const { marker } of QWEN3_PACKAGE_MARKERS) {
    const pattern = new RegExp(`(^|[-_])${marker}([-_]|$)`);
    const match = pattern.exec(base);
    if (!match) continue;
    if (marker === target.marker) return trimmed;
    const swapped = base.replace(pattern, `${match[1]}${target.marker}${match[2]}`);
    return dir === '.' ? swapped : path.join(dir, swapped);
  }
  return null;
}

/**
 * Which flag carries a built-in voice name — and it is not the same one for every family.
 *
 * PocketTTS takes `--voice-id`, which the CLI routes to the "cached voice" path. Qwen3-TTS's
 * CustomVoice package instead takes `--speaker` (`Vivian`, `Ryan`, …), looked up in a speaker
 * table baked into the model; handing it `--voice-id` means the speaker option is simply never
 * set, and the model throws "unsupported speaker" — per segment, for the whole deck.
 *
 * 'auto' therefore picks by family. `AUDIOCPP_TTS_VOICE_FLAG` overrides it, because this mapping
 * is a property of each family's loader and new families will keep appearing: getting it wrong
 * should cost one env var, not a code change.
 */
export function audioCppVoiceFlag(params: {
  voice: string;
  family: string;
  setting?: string;
}): '--voice-id' | '--speaker' | '--voice-ref' | null {
  const voice = params.voice.trim();
  if (!voice) return null;
  const setting = (params.setting ?? 'auto').trim().toLowerCase();
  if (setting === 'voice-id') return '--voice-id';
  if (setting === 'speaker') return '--speaker';
  if (setting === 'voice-ref') return '--voice-ref';
  // A path is unambiguous whatever the family is: only voice cloning takes one.
  if (looksLikeVoiceReference(voice)) return '--voice-ref';
  // BreezeTTS 2 has no packaged speakers to name. A bare word here is someone's leftover voice id
  // from another family, and both `--voice-id` and `--speaker` would make the run fail rather than
  // fall back — the voice comes from the instruction instead, so send nothing.
  if (isBreezeTtsFamily(params.family)) return null;
  return isQwen3TtsFamily(params.family) ? '--speaker' : '--voice-id';
}

/**
 * Whether `voice` is a name that belongs to a *hosted* provider (an OpenAI or Gemini prebuilt
 * voice) and therefore means nothing to a local model.
 *
 * The fallback chain a deck walks (services/.../resolveSpeakerVoice) ends at the deck's single
 * voice, which is very often a leftover `alloy`/`Kore` from whichever provider was selected when
 * the deck was made. Passing that to `--voice-id` is not a no-op: the family either errors out or
 * silently picks something arbitrary. Recognising it as foreign lets the chain keep going, and if
 * nothing else is configured, the request simply carries no voice — audio.cpp then uses the
 * family's own default, which is the closest thing to "unset" that exists here.
 */
export function isAudioCppVoiceUsable(voice: string): boolean {
  const v = voice.trim();
  if (!v) return false;
  if (isGeminiVoiceName(v)) return false;
  return !(OPENAI_TTS_VOICES as readonly string[]).includes(v.toLowerCase());
}

/** `voice` if it can be used with audio.cpp, otherwise '' ("let the family choose"). */
export function audioCppVoiceOrEmpty(voice: string | null | undefined): string {
  const v = voice?.trim() ?? '';
  return isAudioCppVoiceUsable(v) ? v : '';
}

export interface AudioCppCliParams {
  binPath: string;
  modelPath: string;
  family: string;
  backend: AudioCppBackend;
  text: string;
  voice: string;
  outPath: string;
  /** GPU ordinal for multi-GPU hosts; omitted from the args when null. */
  device: number | null;
  /** CPU threads (only meaningful for the cpu backend, but harmless elsewhere). */
  threads: number | null;
  /** `key=value` pairs appended as `--load-option`, e.g. `language=spanish`. */
  loadOptions: string[];
  /** Overrides which flag the voice rides on; see audioCppVoiceFlag. */
  voiceFlag?: string;
  /**
   * The speaker's 人設, for families with a real instruction field (`--instruct`). Only sent when
   * `supportsInstruct` says the family reads it — see audioCppSupportsInstruct.
   */
  persona?: string | null;
  /**
   * What the reference clip says, for cloning. Qwen3-TTS Base treats this as required even though
   * upstream lists it as optional; other cloning families accept a clip without one.
   */
  referenceText?: string | null;
  /** The model's own word for the text language (`chinese`, …); '' sends no `--language`. */
  language?: string | null;
  /**
   * Sampling seed. Omitted when empty, which is the engine's own random behaviour; set, it makes
   * the same text reproduce exactly — the difference between a deck that sounds the same on every
   * regeneration and one that drifts.
   */
  seed?: string | null;
}

/**
 * Content language → the word Qwen3-TTS wants on `--language`.
 *
 * Its vocabulary is English words (`chinese`, `english`, …), not BCP-47 tags, so `zh-TW` means
 * nothing to it. `--inspect` on the packages reports: Auto, chinese, english, french, german,
 * italian, japanese, korean, portuguese, russian, spanish.
 */
const QWEN3_LANGUAGE_BY_APP_LANGUAGE: Readonly<Record<string, string>> = {
  'zh-TW': 'chinese',
  'zh-CN': 'chinese',
  zh: 'chinese',
  en: 'english',
};

/**
 * The value for `--language`, or '' to send none.
 *
 * Sending nothing leaves the model to infer the language from the text, and for Chinese input it
 * can land on the wrong variety — a zh-TW deck read in Cantonese is the bug this exists to fix.
 * The deck's own content language is the answer we already have, so it is passed on rather than
 * left to be guessed.
 *
 * Only families whose language vocabulary we actually know are given one. Values differ per
 * family (`chinese` here, `english`/`de`/… elsewhere, and PocketTTS takes it through
 * `--load-option language=…` instead), and a wrong value is a CLI error on every segment — so an
 * unknown family gets nothing unless `AUDIOCPP_TTS_LANGUAGE` says otherwise. That setting is
 * passed through verbatim, which is also how you ask for `Auto` back.
 */
export function audioCppLanguageFor(params: {
  family: string;
  contentLanguage?: string;
  setting?: string;
}): string {
  const setting = (params.setting ?? '').trim();
  if (setting) return setting;
  if (!isQwen3TtsFamily(params.family)) return '';
  return QWEN3_LANGUAGE_BY_APP_LANGUAGE[(params.contentLanguage ?? '').trim()] ?? '';
}

/** Built lazily: opencc-js carries its conversion tables, and most runs never need them. */
let toSimplifiedChinese: ((text: string) => string) | null = null;

/**
 * Rewrite the text into Simplified characters for the model — **not** for anything the user sees.
 *
 * Qwen3 VoiceDesign reads Traditional Chinese as Cantonese: the same sentence, same instruction,
 * same seed comes out in Cantonese in Traditional and in Mandarin in Simplified. Saying
 * 「說標準普通話」 in the instruction does not override it; the character set does. (CustomVoice
 * has no such problem, which is why this is limited to the designed-voice path.)
 *
 * Only the bytes handed to the engine change. Subtitles, transcripts and everything stored keep
 * the deck's own Traditional text — this is a pronunciation cue, not a translation.
 */
export function simplifyChineseForModel(text: string): string {
  if (!toSimplifiedChinese) toSimplifiedChinese = OpenCC.Converter({ from: 'tw', to: 'cn' });
  return toSimplifiedChinese(text);
}

/**
 * Whether this segment's text should be simplified before synthesis.
 *
 * 'auto' limits it to the case that was actually observed to need it (Qwen3 VoiceDesign with a
 * Chinese deck); 'on'/'off' force it, because this is a model quirk and the next package may or
 * may not share it.
 */
export function shouldSimplifyForAudioCpp(params: {
  family: string;
  mode: AudioCppVoiceMode;
  language: string;
  setting?: string;
}): boolean {
  const setting = (params.setting ?? 'auto').trim().toLowerCase();
  if (setting === 'on') return true;
  if (setting === 'off') return false;
  if (!isQwen3TtsFamily(params.family)) return false;
  return params.mode === 'design' && params.language.trim().toLowerCase() === 'chinese';
}

/**
 * Whether this family has a native instruction field for style/emotion (`--instruct`).
 *
 * This is the difference between a persona that works and one that gets read aloud. The hosted
 * providers take steering either in a separate `instructions` field (OpenAI) or in the prompt
 * (Gemini); most audio.cpp families have neither and would simply speak whatever you prepend —
 * which is why AUDIOCPP_TTS_PROMPT_STEERING defaults to off. Qwen3-TTS is the exception: its
 * CustomVoice and VoiceDesign packages take the description on `--instruct`, where it steers
 * delivery and is never spoken.
 */
export function audioCppSupportsInstruct(family: string): boolean {
  return isQwen3TtsFamily(family) || isBreezeTtsFamily(family);
}

/**
 * How this family is handed the persona on the command line.
 *
 * Qwen3-TTS reads `instruct`; BreezeTTS 2 reads `instruction` and has no flag of its own for it,
 * so it rides on `--request-option`. They are one word apart and there is no error for the wrong
 * one: the option is simply never read, and the voice quietly becomes the family's default — the
 * 人設 has no effect and nothing says so.
 */
export function audioCppInstructArgs(family: string, persona: string): string[] {
  const text = persona.trim();
  if (!text || !audioCppSupportsInstruct(family)) return [];
  if (!isBreezeTtsFamily(family)) return ['--instruct', text];
  const guidance = breezeGuidanceScale();
  return [
    '--request-option', `instruction=${text}`,
    // Without it the instruction is little more than a suggestion; see AUDIOCPP_BREEZE_GUIDANCE_SCALE.
    ...(guidance ? ['--request-option', `guidance_scale=${guidance}`] : []),
  ];
}

/** BreezeTTS 2's guidance scale while an instruction is sent, or '' for the engine's own default. */
export function breezeGuidanceScale(): string {
  const value = config.audiocppBreezeGuidanceScale.trim();
  return value && Number.isFinite(Number(value)) && Number(value) >= 0 ? value : '';
}

/**
 * The instruction a Breeze segment is read with: who the speaker is, then how *this* part goes.
 *
 * The `[[ 語氣 ]]` of each segment used to stop at the audio.cpp branch — only the persona was
 * sent — so a script written with a tone per line was read in one flat delivery. Only the reading
 * gets the tone: the designed voice is anchored on the persona alone, or every distinct tone would
 * design a speaker of its own and the deck would change voice at every line again.
 */
export function withSegmentTone(persona: string | null | undefined, tone: string | null | undefined, language: string): string {
  const who = (persona ?? '').trim();
  const how = (tone ?? '').trim();
  if (!how) return who;
  const english = language.trim().toLowerCase().startsWith('en');
  const line = english ? `Delivery for this part: ${how}` : `這一段的語氣：${how}`;
  if (!who) return line;
  return english ? `${who.replace(/[.。]\s*$/, '')}. ${line}` : `${who.replace(/[。.]\s*$/, '')}。${line}`;
}

/**
 * The `audiocpp_cli` argument list for one segment. Pure, so the flag shapes are pinned by tests
 * rather than only discovered when a synthesis run fails.
 */
export function buildAudioCppCliArgs(params: AudioCppCliParams): string[] {
  const mode = audioCppVoiceMode(params.voice);
  const args = ['--task', audioCppTaskFor(mode, params.family), '--model', params.modelPath];
  if (params.family.trim()) args.push('--family', params.family.trim());
  args.push('--backend', params.backend);
  if (params.device != null) args.push('--device', String(params.device));
  if (params.threads != null) args.push('--threads', String(params.threads));
  const language = params.language?.trim();
  if (language) args.push('--language', language);
  const seed = params.seed?.trim();
  if (seed) args.push('--seed', seed);
  for (const option of params.loadOptions) {
    if (option.trim()) args.push('--load-option', option.trim());
  }
  // Design mode has no voice to send — the instruction below *is* the voice, and the sentinel is
  // ours, so passing it on any flag would be handing the model a speaker id that cannot exist.
  if (mode !== 'design') {
    const voice = params.voice.trim();
    const flag = audioCppVoiceFlag({ voice, family: params.family, setting: params.voiceFlag });
    if (flag) args.push(flag, voice);
    const referenceText = params.referenceText?.trim();
    if (flag === '--voice-ref' && referenceText) args.push('--reference-text', referenceText);
  }
  args.push(...audioCppInstructArgs(params.family, params.persona ?? ''));
  // Last, so the (potentially very long) text never sits between two flags in a log line.
  args.push('--text', params.text, '--out', params.outPath);
  return args;
}

/**
 * Body for the server mode's OpenAI-compatible `/v1/audio/speech`.
 *
 * `response_format: 'wav'` rather than the pipeline's usual pcm: audio.cpp families differ in
 * sample rate (24 kHz for PocketTTS, 48 kHz for VoxCPM2), and headerless PCM would leave us
 * guessing which — a wrong guess is not an error, it just plays at the wrong pitch and speed.
 * WAV carries the rate in its header.
 *
 * `speed` is deliberately absent — see `AUDIOCPP_APPLIES_SPEED_IN_FFMPEG` in synthesizeAudio.ts.
 */
export function buildAudioCppSpeechBody(params: {
  model: string;
  text: string;
  voice: string;
  /** The speaker's 人設, forwarded as `instructions` for families that read one. */
  persona?: string | null;
  /** Decides whether the persona is worth sending at all; see audioCppSupportsInstruct. */
  family?: string;
  /** The model's own word for the text language; omitted when empty. */
  language?: string | null;
  /** Sampling seed; omitted when empty. */
  seed?: string | null;
}): Record<string, unknown> {
  const voice = params.voice.trim();
  const persona = params.persona?.trim();
  return {
    model: params.model,
    input: params.text,
    // Omitted rather than sent empty: an empty string is a voice id the family will not find,
    // whereas an absent field is what makes it fall back to its own default voice.
    ...(voice ? { voice } : {}),
    // Named `instructions` after the OpenAI field this endpoint imitates — the server maps it to
    // the same place the CLI's `--instruct` goes. Only sent for families that have one, so a
    // family that would choke on an unknown field never sees it.
    ...(persona && audioCppSupportsInstruct(params.family ?? '') ? { instructions: persona } : {}),
    // The server reads it off the body (app/server/runtime.cpp), as the CLI takes it as an option.
    ...(persona && isBreezeTtsFamily(params.family ?? '') && breezeGuidanceScale()
      ? { guidance_scale: Number(breezeGuidanceScale()) }
      : {}),
    // The server reads this off the request body (app/server/runtime.cpp), so the deck's content
    // language reaches a resident server the same way it reaches the CLI — otherwise the same
    // deck would be read in a different language depending on which transport is configured.
    ...(params.language?.trim() ? { language: params.language.trim() } : {}),
    // The server takes it as a request option (app/server/runtime.cpp), so a resident server
    // reproduces the same audio the CLI would.
    ...(params.seed?.trim() ? { seed: params.seed.trim() } : {}),
    response_format: 'wav',
  };
}

/** `<base>/audio/speech`, tolerating a base URL written with or without a trailing slash. */
export function audioCppSpeechUrl(baseUrl: string): string {
  return `${baseUrl.trim().replace(/\/+$/, '')}/audio/speech`;
}

/**
 * Whether a failed CLI run looks like "this build cannot use that compute backend here" —
 * a missing CUDA driver, no Metal device, a CPU-only build — as opposed to a bad model path or
 * malformed text.
 *
 * Only this class of failure is worth retrying on the CPU: everything else would fail identically
 * there, and silently spending minutes on a second doomed run is worse than reporting the error.
 */
export function isBackendUnavailableError(stderr: string): boolean {
  if (!stderr.trim()) return false;
  // The CLI states its own verdict on one line (`audiocpp_cli failed: …`). When it is there, that
  // line is the whole answer: everything above it is start-up chatter.
  const verdict = stderr.split(/\r?\n/).reverse().find((line) => /audiocpp_cli failed:/i.test(line));
  const s = (verdict ?? withoutBackendBanner(stderr)).toLowerCase();
  return BACKEND_TROUBLE.test(s);
}

const BACKEND_TROUBLE =
  /cuda|cublas|nvidia|no such device|out of memory|metal|vulkan|rocm|hip|device not found|no (gpu|device)|unsupported backend|not compiled/;

/**
 * stderr with the lines every healthy GPU run prints removed.
 *
 * A CUDA build announces itself on every run — `ggml_cuda_init: found 1 CUDA devices`, the device
 * line, `CUDA graph warmup complete` — so matching "cuda" anywhere classified *every* failure on a
 * GPU machine as "the GPU is unavailable" and ran it again on the CPU: a missing transcript, a bad
 * flag, a malformed text, each one twice, the second time on the slow path. Only the announcements
 * are dropped; a real device error still matches.
 */
function withoutBackendBanner(stderr: string): string {
  return stderr
    .split(/\r?\n/)
    .filter((line) => !/^\s*(ggml_cuda_init:\s*found|device \d+:|ggml_backend_cuda_graph_compute:.*warmup complete|ggml_vulkan:\s*found|ggml_metal_init:)/i.test(line))
    .join('\n');
}

interface CliResult {
  code: number | null;
  stderr: string;
}

function runAudioCppCli(binPath: string, args: string[], timeoutMs: number): Promise<CliResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(binPath, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
    }, timeoutMs);
    // Drained rather than ignored: a full stdout pipe would block the child forever.
    child.stdout.on('data', () => {});
    child.stderr.on('data', (d) => {
      stderr += d.toString();
      // Local inference on CPU can take minutes and prints progress here; keeping only the tail
      // bounds memory while still leaving the actual error message (which comes last) intact.
      if (stderr.length > 64_000) stderr = stderr.slice(-32_000);
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`${binPath} timed out after ${timeoutMs}ms and was killed`));
      } else {
        resolve({ code, stderr: stderr.trim() });
      }
    });
  });
}

export interface AudioCppSettings {
  mode: AudioCppMode;
  baseUrl: string;
  binPath: string;
  model: string;
  family: string;
  backend: AudioCppBackendSetting;
  /** Resolved once here so the CLI and the server body cannot disagree about it. */
  language: string;
  /** Sampling seed; '' means the engine's own randomness. */
  seed: string;
}

/** Whether a bare command name resolves on PATH (what spawn would find). */
function isOnPath(command: string, envPath: string = process.env.PATH ?? ''): boolean {
  const exts = process.platform === 'win32' ? ['', '.exe', '.cmd'] : [''];
  return envPath.split(path.delimiter).some((dir) => dir && exts.some((ext) => fs.existsSync(path.join(dir, command + ext))));
}

/** What this machine has installed, for filling in blank settings. */
export interface AudioCppMachineDefaults {
  /** A built CLI to use when the configured one is the bare default and not on PATH. */
  binPath: string | null;
  installed: InstalledAudioCppModel[];
  model: InstalledAudioCppModel | null;
}

const MACHINE_DEFAULTS_TTL_MS = 60_000;
const machineDefaultsCache = new Map<string, { at: number; value: AudioCppMachineDefaults }>();

/**
 * Probes the audio.cpp checkout(s) for a built CLI and the installed models. Cached for a minute:
 * it is consulted per synthesized segment, and a model installed meanwhile shows up soon after
 * without a restart.
 */
export function audioCppMachineDefaults(binPath: string, backend: string): AudioCppMachineDefaults {
  const key = `${binPath}\0${backend}`;
  const hit = machineDefaultsCache.get(key);
  if (hit && Date.now() - hit.at < MACHINE_DEFAULTS_TTL_MS) return hit.value;
  const checkout = resolveAudioCppCheckout(binPath);
  const installed = listInstalledAudioCppModels(checkout);
  const value: AudioCppMachineDefaults = {
    binPath: findBuiltAudioCppCli(checkout, backend),
    installed,
    model: pickDefaultAudioCppModel(installed),
  };
  machineDefaultsCache.set(key, { at: Date.now(), value });
  return value;
}

/** Test seam: forget the cached machine probe. */
export function resetAudioCppMachineDefaultsCache(): void {
  machineDefaultsCache.clear();
}

/**
 * Fills the blanks in raw audio.cpp settings from what the machine has (pure, for tests).
 *
 * Every one of these blanks used to be a failure with nothing to show for it: the default CLI name
 * `audiocpp_cli` is not on PATH after the build script runs (it leaves the binary under
 * `.audiocpp/build/<platform>-<backend>-release/bin/`), and an empty model failed every page with
 * "尚未設定模型路徑" although a model sat installed next to the CLI. Only the CLI transport is filled
 * in — a server's model ids are the server's business — and an explicit value always wins.
 */
export function applyAudioCppMachineDefaults(
  raw: { mode: 'cli' | 'server'; binPath: string; model: string; family: string; backend: AudioCppBackendSetting },
  machine: AudioCppMachineDefaults,
  binOnPath: (bin: string) => boolean = isOnPath,
): { binPath: string; model: string; family: string; backend: AudioCppBackendSetting } {
  let { binPath, model, family, backend } = raw;
  const isBareName = !binPath.includes('/') && !binPath.includes('\\');
  if (raw.mode === 'cli' && isBareName && machine.binPath && !binOnPath(binPath)) {
    binPath = machine.binPath;
    // The build we fell back to is CPU-only (the GPU build is absent or unfinished): asking it for
    // the auto-detected CUDA would fail every segment once before the CPU retry kicks in.
    if (backend === 'auto' && /[\\/][^\\/]*\bcpu\b[^\\/]*[\\/]bin[\\/]/i.test(binPath)) backend = 'cpu';
  }
  if (raw.mode === 'cli' && !model && machine.model) {
    model = machine.model.path;
    if (!family) family = machine.model.family;
  }
  if (!family) family = inferAudioCppFamily(model, machine.installed);
  return { binPath, model, family, backend };
}

/** The account's audio.cpp settings, with the operator-level env defaults and machine defaults filled in. */
export function audioCppSettingsOf(runtime: RuntimeAiSettings): AudioCppSettings {
  const rawMode = runtime.audiocppTtsMode.trim() as AudioCppMode;
  const mode: AudioCppMode = rawMode === 'cli' || rawMode === 'server' ? rawMode : 'auto';
  const baseUrl = runtime.audiocppTtsBaseUrl.trim();
  const backend = (runtime.audiocppTtsBackend.trim() || 'auto') as AudioCppBackendSetting;
  const configuredBin = runtime.audiocppTtsBinPath.trim() || config.audiocppTtsBinPath;
  const transport = mode === 'auto' ? (baseUrl ? 'server' : 'cli') : mode;
  const filled = applyAudioCppMachineDefaults(
    { mode: transport, binPath: configuredBin, model: runtime.audiocppTtsModel.trim(), family: runtime.audiocppTtsFamily.trim(), backend },
    audioCppMachineDefaults(configuredBin, resolveAudioCppBackend(backend)),
  );
  return {
    mode,
    baseUrl,
    binPath: filled.binPath,
    model: filled.model,
    family: filled.family,
    backend: filled.backend,
    language: audioCppLanguageFor({
      family: filled.family,
      contentLanguage: runtime.contentLanguage,
      setting: config.audiocppTtsLanguage,
    }),
    seed: config.audiocppTtsSeed,
  };
}

/** Which transport a given settings object resolves to. */
export function effectiveAudioCppMode(settings: AudioCppSettings): 'cli' | 'server' {
  if (settings.mode === 'cli' || settings.mode === 'server') return settings.mode;
  return settings.baseUrl ? 'server' : 'cli';
}

/**
 * Raised when audio.cpp is selected but not usable yet (no model configured, server unreachable,
 * binary missing). Carries `status` so the retry loop in synthesizeAudio treats it the way it
 * treats an HTTP error: 424 is a permanent "you have to configure/start something", not a blip
 * worth ten retries.
 */
export class AudioCppUnavailableError extends Error {
  readonly status = 424;
  readonly code = 'AUDIOCPP_UNAVAILABLE';
  constructor(message: string) {
    super(message);
    this.name = 'AudioCppUnavailableError';
  }
}

/**
 * Synthesize one segment locally and return it as WAV bytes.
 *
 * `persona` reaches the model only through a real instruction field (`--instruct`), and only on
 * the families that have one — see audioCppSupportsInstruct. Prefixing it to the text instead is
 * the caller's decision (AUDIOCPP_TTS_PROMPT_STEERING, off by default) because a pure acoustic
 * model reads every character it is handed, instruction included.
 */
/**
 * Families whose designed voice is designed once and cloned from then on.
 *
 * Voice Design invents a speaker from a description, and it does so again on every call: each
 * segment is its own CLI run, the description only marks out a region of voices, and a different
 * text samples a different point in it. Measured on BreezeTTS 2 with one persona over four
 * segments: pitch spread 17%, brightness (spectral centroid) spread 78% — four people reading one
 * page. Both families here can clone from a clip, so the voice is designed exactly once and every
 * segment clones that clip. (The 「凍結成音色」 button did this by hand; this is it by default.)
 */
export function audioCppAnchorsDesignedVoice(family: string): boolean {
  return isBreezeTtsFamily(family) || isQwen3TtsFamily(family);
}

/** In-flight anchors, so segments synthesized side by side do not each design their own. */
const anchorsInFlight = new Map<string, Promise<string>>();

/**
 * The clip a designed voice is cloned from, designing it first if this persona has none yet.
 *
 * Keyed by everything that changes the voice — family, model, persona, anchor sentence — so
 * editing the persona designs a new voice, and nothing else does.
 */
export async function designedVoiceAnchor(params: {
  settings: AudioCppSettings;
  persona: string;
  language: string;
  accountId: string;
}): Promise<string> {
  const english = params.language.trim().toLowerCase().startsWith('en');
  const anchorText = english ? VOICE_FREEZE_TEXT_EN : VOICE_FREEZE_TEXT;
  const key = crypto
    .createHash('sha256')
    .update(JSON.stringify([params.settings.family.trim(), params.settings.model.trim(), params.persona.trim(), anchorText]))
    .digest('hex')
    .slice(0, 16);
  const dir = audioCppVoiceRefDir(params.accountId);
  const clipPath = path.join(dir, `designed-${key}.wav`);
  if (fs.existsSync(clipPath) && readVoiceRefTranscript(clipPath)) return clipPath;
  const running = anchorsInFlight.get(clipPath);
  if (running) return running;
  const work = (async () => {
    const audio = await synthesizeAudioCppSpeechDirect({
      text: anchorText,
      voice: AUDIOCPP_VOICE_DESIGN,
      persona: params.persona,
      settings: params.settings,
    });
    await fs.promises.mkdir(dir, { recursive: true });
    // Written aside and renamed in, so a crash mid-write never leaves a clip every later segment
    // would clone a truncated voice from. The transcript goes first: a clip without one is not
    // treated as an anchor, so the reverse order would have a window where it half-exists.
    const tmp = `${clipPath}.${process.pid}.tmp`;
    await fs.promises.writeFile(tmp, audio);
    await writeVoiceRefTranscript(clipPath, anchorText);
    await fs.promises.rename(tmp, clipPath);
    logger.info({ family: params.settings.family, clipPath }, 'audiocpp: designed a voice once; later segments clone it');
    return clipPath;
  })();
  anchorsInFlight.set(clipPath, work);
  try {
    return await work;
  } finally {
    anchorsInFlight.delete(clipPath);
  }
}

export async function synthesizeAudioCppSpeech(params: {
  text: string;
  voice: string;
  /** The speaker's 人設; ignored by families with no instruction field. */
  persona?: string | null;
  /** This segment's `[[ 語氣 ]]`. Read by BreezeTTS 2, which follows delivery instructions. */
  tone?: string | null;
  /** Overrides the account's settings; used by tests and by the preview route. */
  settings?: AudioCppSettings;
  runtime?: RuntimeAiSettings;
}): Promise<Buffer> {
  const runtime = params.runtime ?? (params.settings ? null : getRuntimeAiSettings());
  const settings = params.settings ?? audioCppSettingsOf(runtime ?? getRuntimeAiSettings());
  const language = (runtime ?? getRuntimeAiSettings()).contentLanguage;
  // What this segment is read with. The anchor below is designed from `params.persona` alone.
  const reading = isBreezeTtsFamily(settings.family)
    ? withSegmentTone(params.persona, params.tone, language)
    : params.persona;
  // Only over the CLI: the speech endpoint has no way to send a reference clip from this machine.
  if (
    audioCppVoiceMode(params.voice) === 'design'
    && audioCppAnchorsDesignedVoice(settings.family)
    && effectiveAudioCppMode(settings) === 'cli'
  ) {
    const anchor = await designedVoiceAnchor({
      settings,
      persona: params.persona?.trim() ?? '',
      language,
      accountId: currentAccountId(),
    });
    // The persona still goes along: it is what the clip was designed from, so it agrees with it,
    // and it carries the delivery (pace, warmth, this segment's tone) a clip alone does not pin down.
    return synthesizeAudioCppSpeechDirect({ ...params, persona: reading, voice: anchor, settings });
  }
  return synthesizeAudioCppSpeechDirect({ ...params, persona: reading, settings });
}

async function synthesizeAudioCppSpeechDirect(params: {
  text: string;
  voice: string;
  /** The speaker's 人設; ignored by families with no instruction field. */
  persona?: string | null;
  /** Overrides the account's settings; used by tests and by the preview route. */
  settings?: AudioCppSettings;
  runtime?: RuntimeAiSettings;
}): Promise<Buffer> {
  // Resolved lazily: an explicit `settings` is the whole configuration, so there is no reason to
  // go and read the account's settings (and no reason for a caller that has none to need one).
  const settings = params.settings ?? audioCppSettingsOf(params.runtime ?? getRuntimeAiSettings());
  const mode = effectiveAudioCppMode(settings);
  if (!settings.model) {
    throw new AudioCppUnavailableError(
      mode === 'server'
        ? 'audio.cpp 尚未設定模型 id（AUDIOCPP_TTS_MODEL）。請到「設定 → AI 設定」填入 audiocpp_server 上的模型 id。'
        : 'audio.cpp 尚未設定模型路徑（AUDIOCPP_TTS_MODEL）。請到「設定 → AI 設定」填入本機模型目錄。',
    );
  }
  const voice = audioCppEffectiveVoice({ voice: params.voice, family: settings.family });
  if (voice !== params.voice) {
    logger.warn(
      { family: settings.family, voice },
      'audiocpp: no voice configured for this segment, falling back to the built-in speaker',
    );
  }
  // Voice Design is a different `--task` *for some families*, and the OpenAI-compatible endpoint
  // has no field for one: whatever that server was started with is what you get. Better to say so
  // than to quietly synthesize with the wrong package and hand back a voice nobody asked for.
  // BreezeTTS 2 designs on an ordinary `tts` call, so the server can do it and this does not apply.
  if (mode === 'server' && audioCppVoiceMode(voice) === 'design' && audioCppDesignNeedsCli(settings.family)) {
    throw new AudioCppUnavailableError(
      'Voice Design 需要 audiocpp_cli 的 --task vdes，而 server 模式的 /v1/audio/speech 沒有這個欄位。' +
        '請把「audio.cpp 執行方式」改為 cli，或改選內建講者／參考音檔。',
    );
  }
  return mode === 'server'
    ? synthesizeViaServer(settings, params.text, voice, params.persona)
    : synthesizeViaCli(settings, params.text, voice, params.persona);
}

async function synthesizeViaServer(
  settings: AudioCppSettings,
  text: string,
  voice: string,
  persona?: string | null,
): Promise<Buffer> {
  const baseUrl = settings.baseUrl || config.audiocppTtsBaseUrl;
  if (!baseUrl) {
    throw new AudioCppUnavailableError(
      'audio.cpp 選了 server 模式但沒有 base URL。請填入 audiocpp_server 的位址（例如 http://127.0.0.1:8080/v1），或改用 cli 模式。',
    );
  }
  const url = audioCppSpeechUrl(baseUrl);
  let response: Response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(
        buildAudioCppSpeechBody({
          model: settings.model,
          text,
          voice,
          persona,
          family: settings.family,
          language: settings.language,
          seed: settings.seed,
        }),
      ),
      signal: AbortSignal.timeout(config.audiocppTtsTimeoutMs),
    });
  } catch (err) {
    // A local server that isn't running is the single most likely failure here, and the raw
    // "fetch failed" says nothing about which address was tried.
    throw new AudioCppUnavailableError(
      `無法連上 audiocpp_server（${url}）：${err instanceof Error ? err.message : String(err)}。請確認它已啟動。`,
    );
  }
  if (!response.ok) {
    const detail = (await response.text().catch(() => '')).slice(0, 500);
    const error = new Error(`audiocpp_server ${response.status}: ${detail || response.statusText}`);
    // Mirrors the SDK errors the retry loop already understands (5xx/429 retry, 4xx don't).
    (error as Error & { status?: number }).status = response.status;
    throw error;
  }
  const audio = Buffer.from(await response.arrayBuffer());
  if (audio.byteLength === 0) throw new Error('audiocpp_server returned an empty audio body');
  return audio;
}

async function synthesizeViaCli(
  settings: AudioCppSettings,
  text: string,
  voice: string,
  persona?: string | null,
): Promise<Buffer> {
  const requested = resolveAudioCppBackend(settings.backend);
  const modelPath = resolveModelPathForVoice(settings, voice, persona);
  const referenceText = resolveReferenceText(settings, voice);
  // Only what the engine is handed; the deck keeps its own text for subtitles.
  const spokenText = shouldSimplifyForAudioCpp({
    family: settings.family,
    mode: audioCppVoiceMode(voice),
    language: settings.language,
    setting: config.audiocppTtsSimplifyChinese,
  })
    ? simplifyChineseForModel(text)
    : text;
  const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'makeslide-audiocpp-'));
  const outPath = path.join(dir, 'out.wav');
  try {
    let backend = requested;
    let result = await runOnce(settings, spokenText, voice, backend, outPath, persona, modelPath, referenceText);
    // A GPU backend that isn't actually usable (no driver in this container, CPU-only build, GPU
    // busy) fails every segment identically, and the deck would come back with no audio at all.
    // The CPU backend is always compiled in, so one retry there turns a total failure into a
    // slower run — which is the whole point of having both modes.
    if (result.code !== 0 && backend !== 'cpu' && isBackendUnavailableError(result.stderr)) {
      logger.warn(
        { backend, error: result.stderr.slice(-500) },
        'audiocpp: GPU backend failed, retrying this segment on the CPU backend',
      );
      backend = 'cpu';
      result = await runOnce(settings, spokenText, voice, backend, outPath, persona, modelPath, referenceText);
    }
    if (result.code !== 0) {
      throw new Error(
        `audiocpp_cli exited with code ${result.code} (backend=${backend}): ${result.stderr.slice(-500)}`,
      );
    }
    const audio = await fs.promises.readFile(outPath).catch(() => Buffer.alloc(0));
    if (audio.byteLength === 0) {
      throw new Error(`audiocpp_cli produced no audio at ${outPath} (backend=${backend})`);
    }
    return audio;
  } catch (err) {
    // ENOENT from spawn means the binary isn't on PATH — an install/config problem, not a
    // transient one, so say so instead of retrying it ten times.
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      throw new AudioCppUnavailableError(
        `找不到 audio.cpp 執行檔（${settings.binPath}）。請安裝 audio.cpp 並在設定中填入 audiocpp_cli 的完整路徑。`,
      );
    }
    throw err;
  } finally {
    await fs.promises.rm(dir, { recursive: true, force: true });
  }
}

/**
 * The model directory this segment actually runs against, and a check that it is there.
 *
 * The voice mode picks the package (see audioCppVoiceMode), so choosing 「上傳的參考音檔」 or
 * 「Voice Design」 silently moves the run to a sibling directory the user may never have
 * downloaded. Failing here — with the one command that fixes it — beats failing inside
 * `audiocpp_cli`, whose message for a missing directory says nothing about packages.
 */
function resolveModelPathForVoice(settings: AudioCppSettings, voice: string, persona?: string | null): string {
  const mode = audioCppVoiceMode(voice);
  if (mode === 'design' && !persona?.trim()) {
    throw new AudioCppUnavailableError(
      'Voice Design 需要用文字描述聲音，但這位講者的人設是空的。請到「設定 → AI 設定」填寫人設（例如「沉穩的中年男聲」），或改選內建講者。',
    );
  }
  const derived = audioCppModelPathForMode(settings.model, mode);
  if (!derived || derived === settings.model) return settings.model;
  if (!fs.existsSync(derived)) {
    const pkg = mode === 'design' ? 'qwen3_tts_1_7b_voicedesign_q8_0' : 'qwen3_tts_1_7b_base_q8_0';
    const what = mode === 'design' ? 'Voice Design' : '參考音檔（語音複製）';
    throw new AudioCppUnavailableError(
      `${what} 要用 Qwen3-TTS 的另一個模型套件，但 ${derived} 不存在。請先下載：` +
        `cd .audiocpp && python3 tools/model_manager_v2.py install ${pkg} --models-root ${path.dirname(derived)}`,
    );
  }
  return derived;
}

/**
 * The transcript of the reference clip, read from its sidecar (see audiocppVoiceRef).
 *
 * Qwen3-TTS Base will not clone without one — `audiocpp_cli failed: Qwen3 voice clone ICL mode
 * requires reference text`, which tells a user nothing about where to type it. Other cloning
 * families do not need it, so the demand is limited to the family that actually makes it.
 */
/**
 * Whether cloning a voice with this family needs the reference clip's transcript.
 *
 * Named per family rather than inferred from another capability. It used to piggyback on "has an
 * instruction field", which meant Qwen3 while Qwen3 was the only such family — and would have
 * been wrong the other way round the moment another family gained one. BreezeTTS 2 is on the list
 * because the engine says so (`BreezeTTS clone requires reference_text`), even though its own docs
 * list the field as defaulting to empty: checked here, the answer arrives before a GPU run that
 * was always going to fail.
 */
export function audioCppCloneNeedsTranscript(family: string): boolean {
  return isQwen3TtsFamily(family) || isBreezeTtsFamily(family);
}

function resolveReferenceText(settings: AudioCppSettings, voice: string): string {
  if (audioCppVoiceMode(voice) !== 'reference') return '';
  const transcript = readVoiceRefTranscript(voice.trim());
  if (!transcript && audioCppCloneNeedsTranscript(settings.family)) {
    const name = isBreezeTtsFamily(settings.family) ? 'BreezeTTS 2' : 'Qwen3-TTS';
    throw new AudioCppUnavailableError(
      `${name} 的語音複製需要「參考音檔的逐字稿」（模型要照著它學這段聲音），但這個音檔沒有逐字稿。` +
        '請到「設定 → AI 設定」重新上傳音檔，或補上逐字稿。',
    );
  }
  return transcript;
}

async function runOnce(
  settings: AudioCppSettings,
  text: string,
  voice: string,
  backend: AudioCppBackend,
  outPath: string,
  persona?: string | null,
  modelPath?: string,
  referenceText?: string,
): Promise<CliResult> {
  const args = buildAudioCppCliArgs({
    binPath: settings.binPath,
    modelPath: modelPath ?? settings.model,
    family: settings.family,
    backend,
    text,
    voice,
    outPath,
    device: config.audiocppTtsDevice,
    threads: config.audiocppTtsThreads,
    loadOptions: config.audiocppTtsLoadOptions,
    voiceFlag: config.audiocppTtsVoiceFlag,
    persona,
    referenceText,
    language: settings.language,
    seed: settings.seed,
  });
  logger.debug({ bin: settings.binPath, backend, chars: text.length }, 'audiocpp: running cli');
  return runAudioCppCli(settings.binPath, args, config.audiocppTtsTimeoutMs);
}
