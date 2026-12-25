import { useCallback, useEffect, useRef, useState } from 'react';
import {
  DEFAULT_TTS_VOICE_BY_PROVIDER,
  TTS_VOICES_BY_PROVIDER,
  voiceLabelForProvider,
  type TtsProvider,
} from '../lib/ttsVoices';
import { getImagePromptTemplates, getSystemAiSettings, type ImagePromptTemplate } from '../lib/api';
import { isPageCountConfirmationRequired } from '../lib/api/common';
import { listSkills, type Skill } from '../lib/api/skills';
import { getStoredContentLanguage, useI18n, type AppLanguage, type TranslationKey } from '../i18n';
import ContentLanguagePicker from './ContentLanguagePicker';
import {
  MAX_PROMPT_TO_OUTLINE_CHARS,
  PROMPT_TO_OUTLINE_TEXTAREA_MAX_CHARS,
} from '../lib/promptLimits';
import { COST_TIERS, estimateGenerationCost, formatUsd, type CostTier } from '../lib/costEstimate';
import { SCRIPT_MAX_CHARS_MIN, SCRIPT_MAX_CHARS_MAX } from '../lib/scriptMaxChars';
import { useScriptMaxCharsInput } from '../hooks/useScriptMaxCharsInput';
import { useProviderStatus } from '../lib/providerStatus';

// Compile-safe tier label keys (same pattern as EASE_LABELS): `satisfies Record<...>`
// forces label/desc keys for every CostTier name, instead of building the key by
// capitalising tier.name where a missing label would silently render the raw key.
const COST_TIER_LABEL_KEYS = {
  cheap: { label: 'promptModal.costEstimate.tierCheap', desc: 'promptModal.costEstimate.tierCheapDesc' },
  balanced: { label: 'promptModal.costEstimate.tierBalanced', desc: 'promptModal.costEstimate.tierBalancedDesc' },
  quality: { label: 'promptModal.costEstimate.tierQuality', desc: 'promptModal.costEstimate.tierQualityDesc' },
} as const satisfies Record<CostTier['name'], { label: TranslationKey; desc: TranslationKey }>;

export interface PromptPreset {
  key: string;
  labelKey: TranslationKey;
  promptKey: TranslationKey;
}

/**
 * Built-in style presets — click to fill the textarea. Pure hints; the
 * actual LLM is free to interpret them.
 */
const PRESETS: PromptPreset[] = [
  {
    key: 'teacher',
    labelKey: 'promptModal.presetTeacherLabel',
    promptKey: 'promptModal.presetTeacherPrompt',
  },
  {
    key: 'business',
    labelKey: 'promptModal.presetBusinessLabel',
    promptKey: 'promptModal.presetBusinessPrompt',
  },
  {
    key: 'podcast',
    labelKey: 'promptModal.presetPodcastLabel',
    promptKey: 'promptModal.presetPodcastPrompt',
  },
  {
    key: 'tech',
    labelKey: 'promptModal.presetTechLabel',
    promptKey: 'promptModal.presetTechPrompt',
  },
];

const MAX_PROMPT_CHARS = MAX_PROMPT_TO_OUTLINE_CHARS;

interface PromptModalProps {
  /** Display title for the modal header (usually the PDF filename). */
  pdfTitle: string | null;
  /** Initial prompt text (e.g. a previously submitted prompt). */
  initialValue?: string;
  ttsProvider?: TtsProvider;
  /** The deck's current host mode (chosen at upload); the modal can still change it. */
  hostMode?: 'solo' | 'dual';
  /**
   * 這份簡報在上傳時記下的產生語言。這裡是開始生成前的最後一關，所以照樣可以改；
   * 沒帶（舊資料）就退回目前的系統設定。
   */
  contentLanguage?: AppLanguage;
  showSplitConfirmation?: boolean;
  /** Total page count of the PDF, used for cost estimation. */
  pageCount?: number | null;
  /** Called when user clicks submit. Should throw on failure to show error. */
  onSubmit: (
    prompt: string,
    requireScriptConfirmation: boolean,
    opts: {
      ttsVoice: string;
      ttsSpeed: number;
      scriptMaxCharsPerPage: number;
      tonePrompt?: string;
      imageStylePrompt?: string;
      requireSplitConfirmation?: boolean;
      hostMode: 'solo' | 'dual';
      contentLanguage: AppLanguage;
      /** Set on the resend after the user confirmed an over-threshold page count. */
      confirmPageCount?: boolean;
    },
  ) => Promise<void>;
  /** Called when the user cancels / dismisses the modal. */
  onClose: () => void;
}

export default function PromptModal({
  pdfTitle,
  initialValue = '',
  ttsProvider = 'openai',
  hostMode: initialHostMode = 'solo',
  contentLanguage: initialContentLanguage,
  showSplitConfirmation = true,
  pageCount,
  onSubmit,
  onClose,
}: PromptModalProps) {
  const { language, t } = useI18n();
  const voiceGenderLabels = { male: t('tts.voiceGenderMale'), female: t('tts.voiceGenderFemale') };
  const availableTtsVoices = TTS_VOICES_BY_PROVIDER[ttsProvider];
  const [value, setValue] = useState<string>(initialValue);
  const [submitting, setSubmitting] = useState(false);
  const [requireScriptConfirmation, setRequireScriptConfirmation] = useState(false);
  const [requireSplitConfirmation, setRequireSplitConfirmation] = useState(false);
  const [ttsVoice, setTtsVoice] = useState<string>(DEFAULT_TTS_VOICE_BY_PROVIDER[ttsProvider]);
  const [ttsSpeed, setTtsSpeed] = useState(1);
  const [hostMode, setHostMode] = useState<'solo' | 'dual'>(initialHostMode);
  const [contentLanguage, setContentLanguage] = useState<AppLanguage>(
    () => initialContentLanguage ?? getStoredContentLanguage(),
  );
  const [scriptMaxCharsPerPage, setScriptMaxCharsPerPage] = useState(150);
  const maxChars = useScriptMaxCharsInput(
    scriptMaxCharsPerPage,
    useCallback((value: number | null) => {
      if (value != null) setScriptMaxCharsPerPage(value);
    }, []),
    { allowBlank: false },
  );
  const [tonePrompt, setTonePrompt] = useState(t('promptModal.defaultTonePrompt'));
  const [selectedPresetKey, setSelectedPresetKey] = useState<string>(PRESETS[0]?.key ?? '');
  const [imageTemplates, setImageTemplates] = useState<ImagePromptTemplate[]>([]);
  const [selectedImageTemplateKey, setSelectedImageTemplateKey] = useState<string>('');
  const [imageStylePrompt, setImageStylePrompt] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  // The prompt the user submitted when /start asked to confirm an over-threshold page count; the
  // confirm box resends exactly that (with confirmPageCount) so nothing is generated before it.
  const [pageConfirm, setPageConfirm] = useState<{ prompt: string; message: string } | null>(null);
  const [llmModel, setLlmModel] = useState('gpt-5.6-luna');
  // LLM 停用時，這個對話框的兩顆送出鈕（用預設／開始生成）都會打 POST /api/pdfs/:id/start，
  // 後端會直接回 API_KEY_MISSING，所以先擋在這裡並說明原因。
  const providerStatus = useProviderStatus();
  const llmDisabled = providerStatus.loaded && !providerStatus.llmEnabled;
  const [userSkills, setUserSkills] = useState<Skill[]>([]);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const s = await getSystemAiSettings();
        if (!active) return;
        const model =
          s.llm_provider === 'gemini' ? s.gemini_llm_model :
          s.llm_provider === 'openai' ? s.openai_llm_model :
          s.llm_provider === 'openrouter' ? s.openrouter_llm_model :
          s.llm_provider === 'chatgpt' ? s.chatgpt_llm_model :
          s.cgu_air_llm_model ?? 'gpt-5.6-luna';
        setLlmModel(model || 'gpt-5.6-luna');
      } catch { /* non-fatal */ }
    })();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const skills = await listSkills();
        if (!active) return;
        setUserSkills(skills.filter((s) => !s.isBuiltIn));
      } catch { /* non-fatal */ }
    })();
    return () => { active = false; };
  }, []);

  const applySkillTemplate = (skill: Skill) => {
    if (skill.prompt) setValue(skill.prompt);
    if (skill.imageStylePrompt) setImageStylePrompt(skill.imageStylePrompt);
    const voices = availableTtsVoices as readonly string[];
    if (skill.ttsVoice && voices.includes(skill.ttsVoice)) {
      setTtsVoice(skill.ttsVoice);
    }
  };

  // Autofocus the textarea on open.
  useEffect(() => {
    textareaRef.current?.focus();
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const resp = await getImagePromptTemplates();
        if (!active) return;
        setImageTemplates(resp.templates);
        const key = resp.default_template_key ?? resp.templates[0]?.key ?? '';
        setSelectedImageTemplateKey(key);
        const hit = resp.templates.find((t) => t.key === key) ?? resp.templates[0];
        setImageStylePrompt(hit ? getLocalizedImagePrompt(hit) : '');
      } catch {
        // non-fatal: keep modal usable even if template endpoint fails
      }
    })();
    return () => {
      active = false;
    };
  }, [language]);

  useEffect(() => {
    if (availableTtsVoices.some((voice) => voice === ttsVoice)) return;
    setTtsVoice(DEFAULT_TTS_VOICE_BY_PROVIDER[ttsProvider]);
  }, [availableTtsVoices, ttsProvider, ttsVoice]);

  // Esc closes (only when not submitting).
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape' && !submitting) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, submitting]);

  const handleSubmit = async (prompt: string, confirmPageCount = false) => {
    if (submitting) return;
    if (prompt.length > MAX_PROMPT_CHARS) {
      setError(t('promptModal.errorPromptTooLong').replace('{max}', String(MAX_PROMPT_CHARS)));
      return;
    }
    setSubmitting(true);
    setError(null);
    setPageConfirm(null);
    const normalizedTtsSpeed = Number.isFinite(ttsSpeed)
      ? Math.min(4, Math.max(0.25, ttsSpeed))
      : 1;
    try {
      await onSubmit(prompt, requireScriptConfirmation, {
        ttsVoice,
        ttsSpeed: normalizedTtsSpeed,
        scriptMaxCharsPerPage,
        hostMode,
        contentLanguage,
        tonePrompt: tonePrompt.trim() || undefined,
        imageStylePrompt: imageStylePrompt.trim() || undefined,
        requireSplitConfirmation,
        confirmPageCount: confirmPageCount || undefined,
      });
      // Parent is responsible for closing the modal on success.
    } catch (err) {
      if (isPageCountConfirmationRequired(err)) {
        const message = pageCount != null && pageCount > 0
          ? t('promptModal.pageConfirm.message').replace(/\{pages\}/g, String(pageCount))
          : err.message;
        setPageConfirm({ prompt, message });
        return;
      }
      const msg =
        err instanceof Error ? err.message : typeof err === 'string' ? err : t('promptModal.submitFailed');
      setError(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirm = () => {
    void handleSubmit(value.trim());
  };

  const handleSkip = () => {
    void handleSubmit('');
  };

  const onSelectPreset = (key: string) => {
    setSelectedPresetKey(key);
  };

  const applySelectedPreset = () => {
    const hit = PRESETS.find((p) => p.key === selectedPresetKey);
    if (hit) {
      setValue(t(hit.promptKey));
      textareaRef.current?.focus();
    }
  };

  const onSelectImageTemplate = (key: string) => {
    setSelectedImageTemplateKey(key);
    const hit = imageTemplates.find((t) => t.key === key);
    if (hit) setImageStylePrompt(getLocalizedImagePrompt(hit));
  };

  const getLocalizedImagePrompt = (template: ImagePromptTemplate) =>
    language === 'zh-TW' ? template.prompt_zh : template.prompt_en;

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/70 p-3 backdrop-blur-sm">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('promptModal.dialogLabel')}
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <div className="shrink-0 border-b border-slate-800 bg-slate-900/80 px-4 py-3">
          <h2 className="text-base font-semibold text-slate-100">{t('promptModal.title')}</h2>
          <p className="mt-1 text-xs text-slate-400">
            {(pdfTitle ? t('promptModal.uploadCompleteNamed').replace('{title}', pdfTitle) : t('promptModal.uploadCompleteUnnamed'))}{' '}
            {t('promptModal.description')}
          </p>
        </div>

        {/* 設定區自己捲動：標題與底部按鈕固定，視窗再矮也按得到「開始生成」。 */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3">
          <label
            htmlFor="prompt-textarea"
            className="mb-1 block text-xs font-medium text-slate-300"
          >
            {t('promptModal.promptLabel')}
          </label>
          <textarea
            id="prompt-textarea"
            ref={textareaRef}
            value={value}
            onChange={(ev) => setValue(ev.target.value)}
            disabled={submitting}
            rows={3}
            maxLength={PROMPT_TO_OUTLINE_TEXTAREA_MAX_CHARS}
            placeholder={t('promptModal.promptPlaceholder')}
            className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none focus:ring-1 focus:ring-indigo-400 disabled:opacity-60"
          />
          <div className="mt-1 flex items-center justify-between text-xs text-slate-500">
            <span>{t('promptModal.blankHint')}</span>
            <span
              className={
                value.length > MAX_PROMPT_CHARS ? 'text-rose-400' : undefined
              }
            >
              {value.length} / {MAX_PROMPT_CHARS}
            </span>
          </div>

          {userSkills.length > 0 && (
            <div className="mt-2 rounded-lg border border-violet-500/30 bg-violet-500/5 px-3 py-2">
              <p className="mb-2 text-xs font-medium text-violet-300">{t('promptModal.skillTemplate.title')}</p>
              <div className="flex flex-wrap gap-2">
                {userSkills.map((skill) => (
                  <button
                    key={skill.id}
                    type="button"
                    onClick={() => applySkillTemplate(skill)}
                    disabled={submitting}
                    className="rounded border border-violet-500/40 bg-violet-500/10 px-2 py-1 text-xs text-violet-200 hover:bg-violet-500/20 disabled:opacity-60"
                    title={skill.imageStylePrompt ? t('promptModal.skillTemplate.hasImageStyle') : undefined}
                  >
                    {skill.name}
                    {skill.imageStylePrompt && <span className="ml-1 opacity-60">🎨</span>}
                    {skill.ttsVoice && <span className="ml-1 opacity-60">🔊</span>}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 flex items-center justify-between">
                <p className="text-xs text-violet-200/40">{t('promptModal.skillTemplate.hint')}</p>
                <a href="/templates" target="_blank" rel="noreferrer" className="text-xs text-violet-400/70 hover:text-violet-300">{t('templates.browseCta')} →</a>
              </div>
            </div>
          )}

          <div className="mt-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2">
            <p className="mb-2 text-xs font-medium text-slate-300">{t('promptModal.presetsSection')}</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto]">
              <label className="text-xs text-slate-300">
                {t('promptModal.template')}
                <select
                  className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100"
                  value={selectedPresetKey}
                  onChange={(ev) => onSelectPreset(ev.target.value)}
                  disabled={submitting}
                >
                  {PRESETS.map((p) => (
                    <option key={p.key} value={p.key}>{t(p.labelKey)}</option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                onClick={applySelectedPreset}
                disabled={submitting}
                className="rounded border border-cyan-500/50 bg-cyan-500/15 px-3 py-2 text-sm text-cyan-200 hover:bg-cyan-500/25 disabled:opacity-60"
              >
                {t('promptModal.applyTemplate')}
              </button>
            </div>
          </div>

          <div className="mt-2">
            {showSplitConfirmation ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="flex items-start gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={requireSplitConfirmation}
                    onChange={(ev) => setRequireSplitConfirmation(ev.target.checked)}
                    disabled={submitting}
                  />
                  <span>{t('promptModal.requireSplitConfirmation')}</span>
                </label>

                <label className="flex items-start gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200">
                  <input
                    type="checkbox"
                    className="mt-0.5"
                    checked={requireScriptConfirmation}
                    onChange={(ev) => setRequireScriptConfirmation(ev.target.checked)}
                    disabled={submitting}
                  />
                  <span>{t('promptModal.requireScriptConfirmation')}</span>
                </label>
              </div>
            ) : (
              <label className="flex items-start gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-200">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={requireScriptConfirmation}
                  onChange={(ev) => setRequireScriptConfirmation(ev.target.checked)}
                  disabled={submitting}
                />
                <span>{t('promptModal.requireScriptConfirmation')}</span>
              </label>
            )}
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2">
            <div>
              <span className="block text-xs text-slate-300">{t('promptModal.hostMode')}</span>
              <span className="mt-0.5 block text-[11px] text-slate-500">{t('promptModal.hostModeHint')}</span>
            </div>
            <div className="flex shrink-0 overflow-hidden rounded border border-slate-700">
              {([
                ['solo', t('promptModal.hostModeSolo')],
                ['dual', t('promptModal.hostModeDual')],
              ] as const).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setHostMode(mode)}
                  disabled={submitting}
                  aria-pressed={hostMode === mode}
                  className={`px-3 py-1 text-xs disabled:opacity-60 ${
                    hostMode === mode
                      ? 'bg-indigo-500/25 font-medium text-indigo-100'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2">
            <div>
              <span className="block text-xs text-slate-300">{t('promptModal.contentLanguage')}</span>
              <span className="mt-0.5 block text-[11px] text-slate-500">{t('promptModal.contentLanguageHint')}</span>
            </div>
            <div className="shrink-0">
              <ContentLanguagePicker
                value={contentLanguage}
                onChange={setContentLanguage}
                disabled={submitting}
                showLabel={false}
              />
            </div>
          </div>

          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-xs text-slate-300">
              {t('promptModal.ttsVoice')}
              <select
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100"
                value={ttsVoice}
                onChange={(ev) => setTtsVoice(ev.target.value)}
                disabled={submitting}
              >
                {/* audio.cpp decks can also inherit the family default voice instead of naming
                    one of the packaged speakers below. */}
                {ttsProvider === 'audiocpp' || ttsProvider === 'voai' ? (
                  <option value="">{t('play.ttsDialog.voiceFromSettings')}</option>
                ) : null}
                {availableTtsVoices.map((v) => (
                  <option key={v} value={v}>{voiceLabelForProvider(ttsProvider, v, voiceGenderLabels)}</option>
                ))}
              </select>
            </label>

            <label className="text-xs text-slate-300">
              {t('promptModal.ttsSpeed')}
              <input
                type="number"
                min={0.25}
                max={4}
                step={0.05}
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100"
                value={ttsSpeed}
                onChange={(ev) => setTtsSpeed(Number(ev.target.value) || 1)}
                disabled={submitting}
              />
            </label>

            <label className="text-xs text-slate-300">
              {t('promptModal.maxLengthPerPage')}
              <input
                type="number"
                min={SCRIPT_MAX_CHARS_MIN}
                max={SCRIPT_MAX_CHARS_MAX}
                step={10}
                className={`mt-1 w-full rounded border bg-slate-950 px-2 py-1 text-sm ${
                  maxChars.invalid ? 'border-rose-500 text-rose-300' : 'border-slate-700 text-slate-100'
                }`}
                value={maxChars.raw}
                onChange={(ev) => maxChars.onRawChange(ev.target.value)}
                aria-invalid={maxChars.invalid}
                disabled={submitting}
              />
              {maxChars.invalid ? (
                <span className="mt-1 block text-[11px] text-rose-400">
                  {t('play.scriptMaxCharsInvalid')
                    .replace('{min}', String(SCRIPT_MAX_CHARS_MIN))
                    .replace('{max}', String(SCRIPT_MAX_CHARS_MAX))}
                </span>
              ) : null}
            </label>
          </div>

          <label className="mt-2 block text-xs text-slate-300">
            {t('promptModal.tonePromptLabel')}
            <textarea
              rows={1}
              className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100"
              value={tonePrompt}
              onChange={(ev) => setTonePrompt(ev.target.value)}
              disabled={submitting}
              placeholder={t('promptModal.tonePromptPlaceholder')}
            />
          </label>

          <div className="mt-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2">
            <p className="mb-2 text-xs font-medium text-slate-300">{t('promptModal.imageTemplateSection')}</p>
            <label className="text-xs text-slate-300">
              {t('promptModal.template')}
              <select
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100"
                value={selectedImageTemplateKey}
                onChange={(ev) => onSelectImageTemplate(ev.target.value)}
                disabled={submitting || imageTemplates.length === 0}
              >
                {imageTemplates.map((t) => (
                  <option key={t.key} value={t.key}>{language === 'zh-TW' ? t.label : t.key.replaceAll('_', ' ')}</option>
                ))}
              </select>
            </label>
            <label className="mt-2 block text-xs text-slate-300">
              {t('promptModal.templateContent')}
              <textarea
                rows={2}
                className="mt-1 w-full rounded border border-slate-700 bg-slate-950 px-2 py-1 text-sm text-slate-100"
                value={imageStylePrompt}
                onChange={(ev) => setImageStylePrompt(ev.target.value)}
                disabled={submitting}
              />
            </label>
          </div>

          {error && (
            <div className="mt-2 rounded-md border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
              {error}
            </div>
          )}

          {pageCount != null && pageCount > 0 ? (
            <div className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2">
              <p className="mb-2 text-xs font-medium text-amber-300">{t('promptModal.costEstimate.title')}</p>
              <div className="grid grid-cols-3 gap-1">
                {COST_TIERS.map((tier) => {
                  const est = estimateGenerationCost({ pageCount, charsPerPage: tier.charsPerPage, ttsProvider, llmModel });
                  return (
                    <div key={tier.name} className="rounded border border-amber-500/20 bg-amber-500/5 px-2 py-1.5 text-center">
                      <div className="text-xs font-medium text-amber-200">
                        {t(COST_TIER_LABEL_KEYS[tier.name].label)}
                      </div>
                      <div className="mt-0.5 text-xs text-amber-100/70">
                        {t(COST_TIER_LABEL_KEYS[tier.name].desc)}
                      </div>
                      <div className="mt-1 text-sm font-semibold text-amber-100">{formatUsd(est.totalCostUsd)}</div>
                      <div className="mt-0.5 text-xs text-amber-200/50">
                        {t('promptModal.costEstimate.llm')} {formatUsd(est.llmCostUsd)} · {t('promptModal.costEstimate.tts')} {formatUsd(est.ttsCostUsd)}
                      </div>
                    </div>
                  );
                })}
              </div>
              <p className="mt-1.5 text-xs text-amber-200/40">{t('promptModal.costEstimate.disclaimer')}</p>
            </div>
          ) : pageCount === 0 ? (
            <p className="mt-2 text-xs text-slate-500">{t('promptModal.costEstimate.noPageCount')}</p>
          ) : null}
        </div>

        {llmDisabled ? (
          <div className="shrink-0 border-t border-amber-500/30 bg-amber-500/10 px-4 py-2 text-xs text-amber-200">
            {t('providerDisabled.llmHint')}
          </div>
        ) : null}

        {pageConfirm ? (
          <div
            role="alertdialog"
            aria-labelledby="page-confirm-title"
            className="shrink-0 border-t border-amber-500/40 bg-amber-500/10 px-4 py-3"
          >
            <p id="page-confirm-title" className="text-sm font-medium text-amber-200">{t('promptModal.pageConfirm.title')}</p>
            <p className="mt-1 whitespace-pre-wrap text-xs leading-5 text-amber-100/90">{pageConfirm.message}</p>
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPageConfirm(null)}
                disabled={submitting}
                className="rounded-lg border border-slate-700 px-3 py-1.5 text-sm text-slate-300 transition hover:bg-slate-800 disabled:opacity-60"
              >
                {t('promptModal.pageConfirm.cancel')}
              </button>
              <button
                type="button"
                onClick={() => void handleSubmit(pageConfirm.prompt, true)}
                disabled={submitting}
                className="rounded-lg bg-amber-400 px-3 py-1.5 text-sm font-medium text-slate-950 transition hover:bg-amber-300 disabled:opacity-60"
              >
                {submitting ? t('promptModal.submitting') : t('promptModal.pageConfirm.confirm')}
              </button>
            </div>
          </div>
        ) : null}

        <div className="flex shrink-0 gap-2 border-t border-slate-800 bg-slate-900/80 px-4 py-2.5 sm:justify-end">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="flex-1 rounded-lg border border-slate-700 px-2 py-2 text-sm text-slate-300 transition hover:bg-slate-800 disabled:opacity-60 sm:flex-none sm:px-3"
          >
            {t('promptModal.setLater')}
          </button>
          <button
            type="button"
            onClick={handleSkip}
            disabled={submitting || maxChars.invalid || llmDisabled}
            className="flex-1 rounded-lg border border-slate-700 px-2 py-2 text-sm text-slate-300 transition hover:bg-slate-800 disabled:opacity-60 sm:flex-none sm:px-3"
          >
            {t('promptModal.useDefault')}
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={submitting || maxChars.invalid || llmDisabled}
            className="flex-1 rounded-lg bg-indigo-500 px-2 py-2 text-sm font-medium text-white shadow transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-60 sm:flex-none sm:px-4"
          >
            {submitting ? t('promptModal.submitting') : t('promptModal.startGeneration')}
          </button>
        </div>
      </div>
    </div>
  );
}
