import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { GroupsManager } from '../components/GroupsManager';
import { AudioCppVoiceField } from './settings/AudioCppVoiceField';
import { AudioCppModelField } from './settings/AudioCppModelField';
import { ChatGptLoginField } from './settings/ChatGptLoginField';
import { CguAirModelField } from './settings/CguAirModelField';
import SettingsSavedDialog from './settings/SettingsSavedDialog';
import { VoaiVoiceField, useVoaiSpeakers, voaiVoiceOptions } from './settings/VoaiVoiceField';
import { providerFieldVisibility } from './settings/providerFieldVisibility';
import {
  ApiError,
  getAuthStatus,
  getSlaSettings,
  getSystemAiSettings,
  generateMcpAuthToken,
  revealMcpAuthToken,
  listSkills,
  createSkill,
  updateSkill,
  deleteSkill,
  deleteAccount,
  deleteMyAccount,
  toggleBuiltInSkill,
  logoutAuth,
  transferAdminAccount,
  updateSlaTargetOverride,
  updateSystemAiSettings,
  type AuthStatus,
  KEYLESS_PROVIDERS,
  type AudioCppMode,
  type AudioCppBackendSetting,
  type LlmProvider,
  type ImageProvider,
  type CguAirImageFallback,
  type SubtitleSyncMode,
  type SystemAiSettings,
  type TtsProvider,
  type DefaultSourceWeeklyUsage,
  type Skill,
  getEmbeddingStats,
  type EmbeddingStats,
  clearThumbnailCache,
  clearArtifactCache,
} from '../lib/api';
import type { SlaSettingsResponse, SlaTargetKind, SlaTargetSetting } from '../types';
import {
  CONTENT_LANGUAGE_STORAGE_KEY,
  PLAYBACK_SPEED_STORAGE_KEY,
  LANGUAGE_OPTIONS,
  UI_LANGUAGE_STORAGE_KEY,
  type AppLanguage,
  getStoredContentLanguage,
  getStoredPlaybackSpeed,
  getStoredUiLanguage,
  storeLanguageSettings,
  useI18n,
} from '../i18n';
import {
  type ThemePreference,
  getStoredThemePreference,
  setStoredThemePreference,
  applyThemePreference,
} from '../lib/theme';
import {
  AUDIOCPP_FAMILIES,
  audioCppFamilyOf,
  audioCppModelPathForFamily,
  GEMINI_TTS_VOICES,
  OPENAI_TTS_VOICES,
  geminiVoiceLabel,
  openaiVoiceLabel,
} from '../lib/ttsVoices';
import { formatSlaOverrideRangeMessage, validateSlaOverrideSecondsInput } from '../lib/slaOverrideValidation';
import { progressPercent } from '../lib/progressPercent';
import { copyTextToClipboard } from '../lib/clipboard';
import { bytesToRoundedKb } from '../lib/bytesFreed';
import { LOCAL_USER_CODE_KEY } from './play/utils';
import { LLM_PRICE_PER_1M_TOKENS, TTS_PRICE_PER_1K_CHARS, formatUsd } from '../lib/costEstimate';
import { createTemplate } from '../lib/api/templates';
import { refreshProviderStatus } from '../lib/providerStatus';
import { SpeakerPersonaField } from './settings/SpeakerPersonaField';
import { useSpeakerPreview } from './settings/useSpeakerPreview';

type SettingsCategory = 'account' | 'ai' | 'sync' | 'skills' | 'groups' | 'admin';

// MCP 設定範本用的來源：直接抓 GitHub master 上的 mcp-server.ts，與 docs/mcp-guide.md 的建議做法一致。
const MCP_SERVER_SOURCE_URL = 'https://raw.githubusercontent.com/wycc/makeslide/master/backend/src/mcp-server.ts';
const MCP_SERVER_LOCAL_PATH = '/tmp/makeslide-mcp-server.ts';

/** Display names for the image providers in the「CGU Air 圖片替代」automatic option. */
const IMAGE_PROVIDER_NAMES: Record<ImageProvider, string> = {
  openai: 'OpenAI',
  gemini: 'Gemini',
  qwen: 'Qwen-Image',
  openrouter: 'OpenRouter',
  chatgpt: 'ChatGPT',
};

export default function SettingsPage() {
  const { t } = useI18n();
  const voiceGenderLabels = { male: t('tts.voiceGenderMale'), female: t('tts.voiceGenderFemale') };
  const speakerPreview = useSpeakerPreview();
  const previewLabels = {
    play: t('settings.speakerPreviewPlay'),
    playing: t('settings.speakerPreviewStop'),
    loading: t('settings.speakerPreviewLoading'),
  };
  const [activeCategory, setActiveCategory] = useState<SettingsCategory>('account');
  // 後端記錄的「這個 provider 已經存過 key」——存檔成功後輸入框會被清空（見 onSave），
  // 只看輸入框的話，剛存好的 key 會馬上被標成「未設定」。
  const [savedProviderKeys, setSavedProviderKeys] = useState<Record<string, boolean>>({});
  const [openaiApiKey, setOpenaiApiKey] = useState('');
  const [geminiApiKey, setGeminiApiKey] = useState('');
  const [cguAirApiKey, setCguAirApiKey] = useState('');
  const [cguAirBaseUrl, setCguAirBaseUrl] = useState('https://air.cgu.edu.tw/cgullmapi/v1');
  const [openrouterApiKey, setOpenrouterApiKey] = useState('');
  const [voaiApiKey, setVoaiApiKey] = useState('');
  const [voaiBaseUrl, setVoaiBaseUrl] = useState('');
  const [openrouterBaseUrl, setOpenrouterBaseUrl] = useState('https://openrouter.ai/api/v1');
  const [llmProvider, setLlmProvider] = useState<LlmProvider>('openai');
  const [ttsProvider, setTtsProvider] = useState<TtsProvider>('openai');
  const [secondaryLlmProvider, setSecondaryLlmProvider] = useState<LlmProvider | ''>('');
  const [secondaryTtsProvider, setSecondaryTtsProvider] = useState<TtsProvider | ''>('');
  // Reveal every provider's fields, not just the selected ones (see providerFieldVisibility).
  const [showAllProviderFields, setShowAllProviderFields] = useState(false);
  const [defaultSourceUsage, setDefaultSourceUsage] = useState<DefaultSourceWeeklyUsage | null>(null);
  const [uiLanguage, setUiLanguage] = useState<AppLanguage>(() => getStoredUiLanguage());
  const [contentLanguage, setContentLanguage] = useState<AppLanguage>(() => getStoredContentLanguage());
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(() => getStoredPlaybackSpeed());
  // Theme 偏好為純本機設定（尚未納入後端 SystemAiSettings），切換後立即套用、不經 Save。
  const [themePreference, setThemePreference] = useState<ThemePreference>(() => getStoredThemePreference());
  const handleThemeChange = (next: ThemePreference) => {
    setThemePreference(next);
    setStoredThemePreference(next);
    applyThemePreference(next);
  };
  const [openaiLlmModel, setOpenaiLlmModel] = useState('gpt-5.6-luna');
  const [geminiLlmModel, setGeminiLlmModel] = useState('gemini-2.0-flash');
  const [cguAirLlmModel, setCguAirLlmModel] = useState('gpt-5.6-luna');
  // 存檔後（可能剛換了 CGU Air 金鑰）重新讀一次 CGU Air 的模型清單。
  const [cguAirModelsReload, setCguAirModelsReload] = useState(0);
  const [cguAirImageModel, setCguAirImageModel] = useState('');
  // 圖片供應商：'' = 跟著 LLM 供應商走（原本的行為）；否則固定用該服務產圖。
  const [imageProvider, setImageProvider] = useState<'' | ImageProvider>('');
  // 選 CGU Air 當 LLM 時圖片改走哪裡（CGU Air 已沒有 gpt-image）；'' = 自動，'cgu-air' = 仍用 CGU Air。
  const [cguAirImageFallback, setCguAirImageFallback] = useState<CguAirImageFallback>('');
  // 自動模式目前實際選到的供應商（後端依已儲存的金鑰算出）；null＝仍走 CGU Air。
  const [cguAirImageFallbackEffective, setCguAirImageFallbackEffective] = useState<ImageProvider | null>(null);
  // 存下來的 TTS 供應商與它沒有金鑰時自動改用的那一家（只在選單仍是存下來的值時顯示）。
  const [ttsFallback, setTtsFallback] = useState<{ selected: TtsProvider; fallback: TtsProvider } | null>(null);
  const [openrouterImageModel, setOpenrouterImageModel] = useState('');
  const [openrouterImageModelDefault, setOpenrouterImageModelDefault] = useState('openai/gpt-image-2');
  const [openaiImageModel, setOpenaiImageModel] = useState('');
  const [geminiImageModel, setGeminiImageModel] = useState('');
  const [qwenImageBackend, setQwenImageBackend] = useState<'local' | 'dashscope'>('local');
  const [qwenApiKey, setQwenApiKey] = useState('');
  const [qwenBaseUrl, setQwenBaseUrl] = useState('');
  const [qwenImageModel, setQwenImageModel] = useState('');
  const [openrouterLlmModel, setOpenrouterLlmModel] = useState('openai/gpt-5.6-luna');
  const [chatgptLlmModel, setChatgptLlmModel] = useState('gpt-6-luna');
  const [openaiTtsModel, setOpenaiTtsModel] = useState('gpt-4o-mini-tts');
  const [geminiTtsModel, setGeminiTtsModel] = useState('gemini-3.1-flash-tts-preview');
  const [geminiTtsSpeaker1, setGeminiTtsSpeaker1] = useState('');
  const [geminiTtsSpeaker2, setGeminiTtsSpeaker2] = useState('');
  const [geminiTtsSpeaker1Voice, setGeminiTtsSpeaker1Voice] = useState('');
  const [geminiTtsSpeaker2Voice, setGeminiTtsSpeaker2Voice] = useState('');
  const [openaiTtsSpeaker1, setOpenaiTtsSpeaker1] = useState('');
  const [openaiTtsSpeaker2, setOpenaiTtsSpeaker2] = useState('');
  const [openaiTtsSpeaker1Voice, setOpenaiTtsSpeaker1Voice] = useState('');
  const [cguAirTtsModel, setCguAirTtsModel] = useState('');
  const [cguAirTtsSpeaker1, setCguAirTtsSpeaker1] = useState('');
  const [cguAirTtsSpeaker2, setCguAirTtsSpeaker2] = useState('');
  const [cguAirTtsSpeaker1Voice, setCguAirTtsSpeaker1Voice] = useState('');
  const [cguAirTtsSpeaker2Voice, setCguAirTtsSpeaker2Voice] = useState('');
  const [voaiTtsModel, setVoaiTtsModel] = useState('');
  const [voaiTtsSpeaker1, setVoaiTtsSpeaker1] = useState('');
  const [voaiTtsSpeaker2, setVoaiTtsSpeaker2] = useState('');
  const [voaiTtsSpeaker1Voice, setVoaiTtsSpeaker1Voice] = useState('');
  const [voaiTtsSpeaker2Voice, setVoaiTtsSpeaker2Voice] = useState('');
  const [openrouterTtsModel, setOpenrouterTtsModel] = useState('');
  const [openrouterTtsSpeaker1, setOpenrouterTtsSpeaker1] = useState('');
  const [openrouterTtsSpeaker2, setOpenrouterTtsSpeaker2] = useState('');
  const [openrouterTtsSpeaker1Voice, setOpenrouterTtsSpeaker1Voice] = useState('');
  const [openrouterTtsSpeaker2Voice, setOpenrouterTtsSpeaker2Voice] = useState('');
  const [audiocppTtsMode, setAudiocppTtsMode] = useState<AudioCppMode>('auto');
  const [audiocppTtsBaseUrl, setAudiocppTtsBaseUrl] = useState('');
  const [audiocppTtsBin, setAudiocppTtsBin] = useState('');
  const [audiocppTtsModel, setAudiocppTtsModel] = useState('');
  const [audiocppTtsFamily, setAudiocppTtsFamily] = useState('');
  const [audiocppTtsBackend, setAudiocppTtsBackend] = useState<AudioCppBackendSetting>('auto');
  const [audiocppTtsSpeaker1, setAudiocppTtsSpeaker1] = useState('');
  const [audiocppTtsSpeaker2, setAudiocppTtsSpeaker2] = useState('');
  const [audiocppTtsSpeaker1Voice, setAudiocppTtsSpeaker1Voice] = useState('');
  const [audiocppTtsSpeaker2Voice, setAudiocppTtsSpeaker2Voice] = useState('');
  const [openaiTtsSpeaker2Voice, setOpenaiTtsSpeaker2Voice] = useState('');
  const [accountId, setAccountId] = useState('default');
  const [userCode, setUserCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  // Set after a successful save: a confirmation dialog, and the page stays where it is.
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const closeSavedNotice = useCallback(() => setSavedNotice(null), []);
  const [err, setErr] = useState<string | null>(null);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [settingsIsAdmin, setSettingsIsAdmin] = useState(false);
  const [googleAuthEnabled, setGoogleAuthEnabled] = useState(false);
  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  const [googleRedirectUri, setGoogleRedirectUri] = useState('');
  const [adminAccountIds, setAdminAccountIds] = useState<string[]>([]);
  const [adminTransferAccountId, setAdminTransferAccountId] = useState('');
  const [adminTransferBusy, setAdminTransferBusy] = useState(false);
  const [adminDeleteAccountId, setAdminDeleteAccountId] = useState('');
  const [adminDeleteConfirm, setAdminDeleteConfirm] = useState('');
  const [adminDeleteBusy, setAdminDeleteBusy] = useState(false);
  const [thumbnailCacheBusy, setThumbnailCacheBusy] = useState(false);
  const [thumbnailCacheMsg, setThumbnailCacheMsg] = useState<string | null>(null);
  const [artifactCacheBusy, setArtifactCacheBusy] = useState(false);
  const [artifactCacheMsg, setArtifactCacheMsg] = useState<string | null>(null);
  const [selfDeleteConfirm, setSelfDeleteConfirm] = useState('');
  const [selfDeleteBusy, setSelfDeleteBusy] = useState(false);
  const [hasMcpAuthToken, setHasMcpAuthToken] = useState(false);
  const [mcpRemoteUrl, setMcpRemoteUrl] = useState('');
  const [generatedMcpAuthToken, setGeneratedMcpAuthToken] = useState('');
  // true 代表畫面上的明文來自「顯示目前 token」而非剛剛新產生的，兩者提示文案不同。
  const [mcpTokenRevealed, setMcpTokenRevealed] = useState(false);
  const [mcpTokenBusy, setMcpTokenBusy] = useState(false);
  const [mcpTokenRevealBusy, setMcpTokenRevealBusy] = useState(false);
  const [githubRepoUrl, setGithubRepoUrl] = useState('');
  const [githubToken, setGithubToken] = useState('');
  const [autoGenerateAnimation, setAutoGenerateAnimation] = useState(false);
  const [subtitleSyncMode, setSubtitleSyncMode] = useState<SubtitleSyncMode>('estimate');
  const [monthlyBudgetUsd, setMonthlyBudgetUsd] = useState<string>('');
  const [semanticSearchMaxPdfs, setSemanticSearchMaxPdfs] = useState<string>('');
  const [slaSettings, setSlaSettings] = useState<SlaSettingsResponse | null>(null);
  const [slaOverrideInputs, setSlaOverrideInputs] = useState<Record<string, string>>({});
  const [slaLoading, setSlaLoading] = useState(false);
  const [slaBusyKey, setSlaBusyKey] = useState<string | null>(null);

  const [skills, setSkills] = useState<Skill[]>([]);
  const [skillsLoading, setSkillsLoading] = useState(false);
  const [embeddingStats, setEmbeddingStats] = useState<EmbeddingStats | null>(null);
  const [newSkillName, setNewSkillName] = useState('');
  const [newSkillPrompt, setNewSkillPrompt] = useState('');
  const [newSkillApplyTo, setNewSkillApplyTo] = useState<'script' | 'all'>('script');
  const [addingSkill, setAddingSkill] = useState(false);
  const [editingSkillId, setEditingSkillId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPrompt, setEditPrompt] = useState('');
  const [editApplyTo, setEditApplyTo] = useState<'script' | 'all'>('script');
  const [savingSkillId, setSavingSkillId] = useState<string | null>(null);
  const [publishingSkillId, setPublishingSkillId] = useState<string | null>(null);
  const [publishedSkillId, setPublishedSkillId] = useState<string | null>(null);

  const DEFAULT_CGU_AIR_BASE_URL = 'https://air.cgu.edu.tw/cgullmapi/v1';
  const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const s: SystemAiSettings = await getSystemAiSettings();
      const auth = await getAuthStatus();
      setAuthStatus(auth);
      setSettingsIsAdmin(Boolean(s.is_admin));
      setOpenaiApiKey(s.openai_api_key ?? '');
      setGeminiApiKey(s.gemini_api_key ?? '');
      setCguAirApiKey(s.cgu_air_api_key ?? '');
      setCguAirBaseUrl(s.cgu_air_base_url ?? DEFAULT_CGU_AIR_BASE_URL);
      setOpenrouterApiKey(s.openrouter_api_key ?? '');
      setOpenrouterBaseUrl(s.openrouter_base_url ?? DEFAULT_OPENROUTER_BASE_URL);
      setLlmProvider(s.llm_provider);
      setTtsProvider(s.tts_provider);
      setSecondaryLlmProvider(s.secondary_llm_provider ?? '');
      setSecondaryTtsProvider(s.secondary_tts_provider ?? '');
      setDefaultSourceUsage(s.default_source_weekly_usage ?? null);
      setOpenaiLlmModel(s.openai_llm_model);
      setGeminiLlmModel(s.gemini_llm_model);
      setCguAirLlmModel(s.cgu_air_llm_model ?? 'gpt-5.6-luna');
      setCguAirImageModel(s.cgu_air_image_model ?? '');
      setImageProvider(s.image_provider ?? '');
      setCguAirImageFallback(s.cgu_air_image_fallback ?? '');
      setCguAirImageFallbackEffective(s.cgu_air_image_fallback_effective ?? null);
      setTtsFallback(s.tts_provider_fallback ? { selected: s.tts_provider, fallback: s.tts_provider_fallback } : null);
      setOpenrouterImageModel(s.openrouter_image_model ?? '');
      if (s.openrouter_image_model_default) setOpenrouterImageModelDefault(s.openrouter_image_model_default);
      setOpenaiImageModel(s.openai_image_model ?? '');
      setGeminiImageModel(s.gemini_image_model ?? '');
      setQwenImageBackend(s.qwen_image_backend ?? 'local');
      setQwenApiKey(s.qwen_api_key ?? '');
      setQwenBaseUrl(s.qwen_base_url ?? '');
      setQwenImageModel(s.qwen_image_model ?? '');
      setOpenrouterLlmModel(s.openrouter_llm_model ?? 'openai/gpt-5.6-luna');
      setChatgptLlmModel(s.chatgpt_llm_model || 'gpt-6-luna');
      setOpenaiTtsModel(s.openai_tts_model);
      setGeminiTtsModel(s.gemini_tts_model);
      setGeminiTtsSpeaker1(s.gemini_tts_speaker1 ?? '');
      setGeminiTtsSpeaker2(s.gemini_tts_speaker2 ?? '');
      setGeminiTtsSpeaker1Voice(s.gemini_tts_speaker1_voice ?? '');
      setGeminiTtsSpeaker2Voice(s.gemini_tts_speaker2_voice ?? '');
      setOpenaiTtsSpeaker1(s.openai_tts_speaker1 ?? '');
      setOpenaiTtsSpeaker2(s.openai_tts_speaker2 ?? '');
      setOpenaiTtsSpeaker1Voice(s.openai_tts_speaker1_voice ?? '');
      setCguAirTtsModel(s.cgu_air_tts_model ?? '');
      setCguAirTtsSpeaker1(s.cgu_air_tts_speaker1 ?? '');
      setCguAirTtsSpeaker2(s.cgu_air_tts_speaker2 ?? '');
      setCguAirTtsSpeaker1Voice(s.cgu_air_tts_speaker1_voice ?? '');
      setCguAirTtsSpeaker2Voice(s.cgu_air_tts_speaker2_voice ?? '');
      setVoaiApiKey(s.voai_api_key ?? '');
      setVoaiBaseUrl(s.voai_base_url ?? '');
      setVoaiTtsModel(s.voai_tts_model ?? '');
      setVoaiTtsSpeaker1(s.voai_tts_speaker1 ?? '');
      setVoaiTtsSpeaker2(s.voai_tts_speaker2 ?? '');
      setVoaiTtsSpeaker1Voice(s.voai_tts_speaker1_voice ?? '');
      setVoaiTtsSpeaker2Voice(s.voai_tts_speaker2_voice ?? '');
      setOpenrouterTtsModel(s.openrouter_tts_model ?? '');
      setOpenrouterTtsSpeaker1(s.openrouter_tts_speaker1 ?? '');
      setOpenrouterTtsSpeaker2(s.openrouter_tts_speaker2 ?? '');
      setOpenrouterTtsSpeaker1Voice(s.openrouter_tts_speaker1_voice ?? '');
      setOpenrouterTtsSpeaker2Voice(s.openrouter_tts_speaker2_voice ?? '');
      setAudiocppTtsMode(s.audiocpp_tts_mode ?? 'auto');
      setAudiocppTtsBaseUrl(s.audiocpp_tts_base_url ?? '');
      setAudiocppTtsBin(s.audiocpp_tts_bin ?? '');
      setAudiocppTtsModel(s.audiocpp_tts_model ?? '');
      setAudiocppTtsFamily(s.audiocpp_tts_family ?? '');
      setAudiocppTtsBackend(s.audiocpp_tts_backend ?? 'auto');
      setAudiocppTtsSpeaker1(s.audiocpp_tts_speaker1 ?? '');
      setAudiocppTtsSpeaker2(s.audiocpp_tts_speaker2 ?? '');
      setAudiocppTtsSpeaker1Voice(s.audiocpp_tts_speaker1_voice ?? '');
      setAudiocppTtsSpeaker2Voice(s.audiocpp_tts_speaker2_voice ?? '');
      setOpenaiTtsSpeaker2Voice(s.openai_tts_speaker2_voice ?? '');
      setSavedProviderKeys({
        openai: Boolean(s.has_openai_key),
        gemini: Boolean(s.has_gemini_key),
        'cgu-air': Boolean(s.has_cgu_air_key),
        openrouter: Boolean(s.has_openrouter_key),
        qwen: Boolean(s.has_qwen_key),
        voai: Boolean(s.has_voai_key),
        chatgpt: Boolean(s.has_chatgpt_login),
      });
      setAccountId(s.account_id ?? 'default');
      const loadedUiLanguage = s.ui_language ?? getStoredUiLanguage();
      const loadedContentLanguage = s.content_language ?? getStoredContentLanguage();
      setUiLanguage(loadedUiLanguage);
      setContentLanguage(loadedContentLanguage);
      window.localStorage.setItem(UI_LANGUAGE_STORAGE_KEY, loadedUiLanguage);
      window.localStorage.setItem(CONTENT_LANGUAGE_STORAGE_KEY, loadedContentLanguage);
      setPlaybackSpeed(getStoredPlaybackSpeed());
      setGoogleAuthEnabled(Boolean(s.google_auth_enabled));
      setGoogleClientId(s.google_client_id ?? '');
      setGoogleClientSecret(s.google_client_secret ?? '');
      setGoogleRedirectUri(s.google_redirect_uri ?? '');
      setAdminAccountIds(s.admin_account_ids ?? []);
      setHasMcpAuthToken(Boolean(s.has_mcp_auth_token));
      setMcpRemoteUrl(s.mcp_remote_url ?? '');
      setGeneratedMcpAuthToken('');
      setGithubRepoUrl(s.github_repo_url ?? '');
      setGithubToken(s.github_token ?? '');
      setAutoGenerateAnimation(Boolean(s.auto_generate_animation));
      setSubtitleSyncMode(s.subtitle_sync_mode ?? 'estimate');
      setMonthlyBudgetUsd(typeof s.monthly_budget_usd === 'number' ? String(s.monthly_budget_usd) : '');
      setSemanticSearchMaxPdfs(typeof s.semantic_search_max_pdfs === 'number' ? String(s.semantic_search_max_pdfs) : '');
      const cachedUserCode = window.localStorage.getItem(LOCAL_USER_CODE_KEY)?.trim() ?? '';
      setUserCode((auth?.authenticated ? s.user_code : cachedUserCode) ?? '');
      if (s.has_openai_key || s.has_gemini_key) {
        setMsg(t('settings.loaded'));
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.loadError'));
    } finally {
      setLoading(false);
    }
  }, [t]);

  const isAdmin = Boolean(authStatus?.is_admin || settingsIsAdmin);

  const onLogout = useCallback(async () => {
    setErr(null);
    setMsg(null);
    try {
      await logoutAuth();
      const auth = await getAuthStatus();
      setAuthStatus(auth);
      setMsg(t('settings.logoutSuccess'));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.logoutError'));
    }
  }, [t]);

  useEffect(() => {
    void loadStatus();
    setSkillsLoading(true);
    listSkills().then(setSkills).catch(() => {}).finally(() => setSkillsLoading(false));
    getEmbeddingStats().then(setEmbeddingStats).catch(() => setEmbeddingStats(null));
  }, [loadStatus]);

  // Deliberately NOT a useCallback. It reads ~46 pieces of state, and the hand-maintained
  // dependency array silently went stale: the five OpenRouter TTS fields were never added when
  // that provider was, so editing only one of them and pressing Save sent the value from the
  // last render that happened to refresh the callback — the edit vanished with no error. Nothing
  // depends on this function's identity (it is only ever an onClick handler), so memoizing it
  // bought nothing and cost correctness for every field anyone adds next.
  const onSave = async () => {
    setErr(null);
    setMsg(null);
    // 不再因「選定的 provider 對應 API key 未填」而擋下儲存：尚未設定任何金鑰的帳號
    // 也應該能存 user_code／語言等其他欄位，也可能正在用系統預設金鑰。缺金鑰留待實際
    // 呼叫 AI 時再回報即可。
    setSaving(true);
    try {
      const updated = await updateSystemAiSettings({
        // 金鑰欄位顯示的就是帳號自己存的金鑰（不含系統預設），所以照實送出：
        // 清空＝移除自己的金鑰、改回系統預設。以前空白會變成 undefined（不更動），清不掉。
        openai_api_key: openaiApiKey.trim(),
        openai_base_url: '',
        gemini_api_key: geminiApiKey.trim(),
        cgu_air_api_key: cguAirApiKey.trim(),
        cgu_air_base_url: cguAirBaseUrl.trim() || DEFAULT_CGU_AIR_BASE_URL,
        openrouter_api_key: openrouterApiKey.trim(),
        voai_api_key: voaiApiKey.trim(),
        voai_base_url: voaiBaseUrl.trim(),
        openrouter_base_url: openrouterBaseUrl.trim() || DEFAULT_OPENROUTER_BASE_URL,
        llm_provider: llmProvider,
        tts_provider: ttsProvider,
        secondary_llm_provider: secondaryLlmProvider,
        secondary_tts_provider: secondaryTtsProvider,
        openai_llm_model: openaiLlmModel.trim(),
        gemini_llm_model: geminiLlmModel.trim(),
        cgu_air_llm_model: cguAirLlmModel.trim(),
        cgu_air_image_model: cguAirImageModel.trim(),
        image_provider: imageProvider,
        cgu_air_image_fallback: cguAirImageFallback,
        openrouter_image_model: openrouterImageModel.trim(),
        openai_image_model: openaiImageModel.trim(),
        gemini_image_model: geminiImageModel.trim(),
        qwen_image_backend: qwenImageBackend,
        qwen_api_key: qwenApiKey.trim(),
        qwen_base_url: qwenBaseUrl.trim(),
        qwen_image_model: qwenImageModel.trim(),
        openrouter_llm_model: openrouterLlmModel.trim(),
        chatgpt_llm_model: chatgptLlmModel.trim(),
        openai_tts_model: openaiTtsModel.trim(),
        gemini_tts_model: geminiTtsModel.trim(),
        gemini_tts_speaker1: geminiTtsSpeaker1.trim(),
        gemini_tts_speaker2: geminiTtsSpeaker2.trim(),
        gemini_tts_speaker1_voice: geminiTtsSpeaker1Voice.trim(),
        gemini_tts_speaker2_voice: geminiTtsSpeaker2Voice.trim(),
        openai_tts_speaker1: openaiTtsSpeaker1.trim(),
        openai_tts_speaker2: openaiTtsSpeaker2.trim(),
        openai_tts_speaker1_voice: openaiTtsSpeaker1Voice.trim(),
        cgu_air_tts_model: cguAirTtsModel.trim(),
        cgu_air_tts_speaker1: cguAirTtsSpeaker1.trim(),
        cgu_air_tts_speaker2: cguAirTtsSpeaker2.trim(),
        cgu_air_tts_speaker1_voice: cguAirTtsSpeaker1Voice.trim(),
        cgu_air_tts_speaker2_voice: cguAirTtsSpeaker2Voice.trim(),
        voai_tts_model: voaiTtsModel.trim(),
        voai_tts_speaker1: voaiTtsSpeaker1.trim(),
        voai_tts_speaker2: voaiTtsSpeaker2.trim(),
        voai_tts_speaker1_voice: voaiTtsSpeaker1Voice.trim(),
        voai_tts_speaker2_voice: voaiTtsSpeaker2Voice.trim(),
        openrouter_tts_model: openrouterTtsModel.trim(),
        openrouter_tts_speaker1: openrouterTtsSpeaker1.trim(),
        openrouter_tts_speaker2: openrouterTtsSpeaker2.trim(),
        openrouter_tts_speaker1_voice: openrouterTtsSpeaker1Voice.trim(),
        openrouter_tts_speaker2_voice: openrouterTtsSpeaker2Voice.trim(),
        audiocpp_tts_mode: audiocppTtsMode,
        audiocpp_tts_base_url: audiocppTtsBaseUrl.trim(),
        audiocpp_tts_bin: audiocppTtsBin.trim(),
        audiocpp_tts_model: audiocppTtsModel.trim(),
        audiocpp_tts_family: audiocppTtsFamily.trim(),
        audiocpp_tts_backend: audiocppTtsBackend,
        audiocpp_tts_speaker1: audiocppTtsSpeaker1.trim(),
        audiocpp_tts_speaker2: audiocppTtsSpeaker2.trim(),
        audiocpp_tts_speaker1_voice: audiocppTtsSpeaker1Voice.trim(),
        audiocpp_tts_speaker2_voice: audiocppTtsSpeaker2Voice.trim(),
        openai_tts_speaker2_voice: openaiTtsSpeaker2Voice.trim(),
        user_code: authStatus?.authenticated ? userCode.trim() : undefined,
        ui_language: uiLanguage,
        content_language: contentLanguage,
        ...(isAdmin
          ? {
              google_auth_enabled: googleAuthEnabled,
              google_client_id: googleClientId.trim(),
              google_client_secret: googleClientSecret.trim(),
              google_redirect_uri: googleRedirectUri.trim(),
            }
          : {}),
        github_repo_url: githubRepoUrl.trim(),
        github_token: githubToken.trim(),
        auto_generate_animation: autoGenerateAnimation,
        subtitle_sync_mode: subtitleSyncMode,
        monthly_budget_usd: monthlyBudgetUsd.trim() === '' ? null : Number(monthlyBudgetUsd.trim()),
        // 空白＝不更動（schema 不接受 null）；有值才送整數
        ...(semanticSearchMaxPdfs.trim() === ''
          ? {}
          : { semantic_search_max_pdfs: Math.round(Number(semanticSearchMaxPdfs.trim())) }),
      });
      setDefaultSourceUsage(updated.default_source_weekly_usage ?? null);
      storeLanguageSettings(uiLanguage, contentLanguage);
      window.localStorage.setItem(PLAYBACK_SPEED_STORAGE_KEY, String(playbackSpeed));
      if (authStatus?.authenticated) {
        window.localStorage.removeItem(LOCAL_USER_CODE_KEY);
      } else {
        window.localStorage.setItem(LOCAL_USER_CODE_KEY, userCode.trim());
      }
      setSavedProviderKeys({
        openai: Boolean(updated.has_openai_key),
        gemini: Boolean(updated.has_gemini_key),
        'cgu-air': Boolean(updated.has_cgu_air_key),
        openrouter: Boolean(updated.has_openrouter_key),
        qwen: Boolean(updated.has_qwen_key),
        voai: Boolean(updated.has_voai_key),
        chatgpt: Boolean(updated.has_chatgpt_login),
      });
      // 剛補上（或清掉）key，其他畫面上被停用的 AI 按鈕要立刻跟著解鎖／鎖上。
      void refreshProviderStatus();
      setSavedNotice(t('settings.saved'));
      // 欄位要反映存下來的狀態；以前存完一律清空，畫面上看不出金鑰到底還在不在。
      setOpenaiApiKey(updated.openai_api_key ?? '');
      setGeminiApiKey(updated.gemini_api_key ?? '');
      setCguAirApiKey(updated.cgu_air_api_key ?? '');
      setOpenrouterApiKey(updated.openrouter_api_key ?? '');
      setQwenApiKey(updated.qwen_api_key ?? '');
      setVoaiApiKey(updated.voai_api_key ?? '');
      setCguAirModelsReload((n) => n + 1);
      setTtsFallback(updated.tts_provider_fallback ? { selected: updated.tts_provider, fallback: updated.tts_provider_fallback } : null);
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.saveError'));
    } finally {
      setSaving(false);
    }
  };

  const onTransferAdmin = useCallback(async () => {
    const target = adminTransferAccountId.trim();
    if (!target) return;
    setErr(null);
    setMsg(null);
    setAdminTransferBusy(true);
    try {
      const result = await transferAdminAccount(target);
      setAdminAccountIds(result.admin_account_ids);
      setAdminTransferAccountId('');
      setMsg(t('settings.adminTransferred'));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.adminTransferError'));
    } finally {
      setAdminTransferBusy(false);
    }
  }, [adminTransferAccountId, t]);

  const onClearThumbnailCache = useCallback(async () => {
    setThumbnailCacheBusy(true);
    setThumbnailCacheMsg(null);
    try {
      const data = await clearThumbnailCache();
      const kb = bytesToRoundedKb(data.bytes_freed);
      setThumbnailCacheMsg(t('settings.clearThumbnailCacheDone').replace('{files}', String(data.files_deleted)).replace('{kb}', String(kb)));
    } catch {
      setThumbnailCacheMsg(t('settings.clearThumbnailCacheButton'));
    } finally {
      setThumbnailCacheBusy(false);
    }
  }, [t]);

  const onClearArtifactCache = useCallback(async () => {
    setArtifactCacheBusy(true);
    setArtifactCacheMsg(null);
    try {
      const data = await clearArtifactCache();
      const kb = bytesToRoundedKb(data.bytes_freed);
      setArtifactCacheMsg(t('settings.clearArtifactCacheDone').replace('{dirs}', String(data.dirs_cleared)).replace('{kb}', String(kb)));
    } catch {
      setArtifactCacheMsg(t('settings.clearArtifactCacheButton'));
    } finally {
      setArtifactCacheBusy(false);
    }
  }, [t]);

  const onDeleteAccount = useCallback(async () => {
    const target = adminDeleteAccountId.trim();
    if (!target) return;
    if (adminDeleteConfirm.trim() !== target) {
      setErr(t('settings.accountDeleteConfirmMismatch'));
      return;
    }
    setErr(null);
    setMsg(null);
    setAdminDeleteBusy(true);
    try {
      const result = await deleteAccount(target);
      setAdminDeleteAccountId('');
      setAdminDeleteConfirm('');
      setMsg(t('settings.accountDeleted').replace('{account}', result.account_id).replace('{count}', String(result.deleted_pdf_count)));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.accountDeleteError'));
    } finally {
      setAdminDeleteBusy(false);
    }
  }, [adminDeleteAccountId, adminDeleteConfirm, t]);

  const onDeleteMyAccount = useCallback(async () => {
    if (selfDeleteConfirm.trim() !== accountId) {
      setErr(t('settings.selfDeleteConfirmMismatch'));
      return;
    }
    setErr(null);
    setMsg(null);
    setSelfDeleteBusy(true);
    try {
      const result = await deleteMyAccount();
      setSelfDeleteConfirm('');
      setMsg(t('settings.selfDeleted').replace('{count}', String(result.deleted_pdf_count)));
      await loadStatus();
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.selfDeleteError'));
    } finally {
      setSelfDeleteBusy(false);
    }
  }, [selfDeleteConfirm, accountId, t, loadStatus]);

  const onGenerateMcpAuthToken = useCallback(async () => {
    setErr(null);
    setMsg(null);
    setMcpTokenBusy(true);
    try {
      const result = await generateMcpAuthToken();
      setHasMcpAuthToken(result.has_mcp_auth_token);
      setGeneratedMcpAuthToken(result.token);
      setMcpTokenRevealed(false);
      setMsg(t('settings.mcpTokenGenerated'));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.mcpTokenGenerateError'));
    } finally {
      setMcpTokenBusy(false);
    }
  }, [t]);

  // 只顯示既有 token，不會輪替——避免使用者為了看一眼 token 而作廢已經設定好的 MCP client。
  const onRevealMcpAuthToken = useCallback(async () => {
    setErr(null);
    setMsg(null);
    setMcpTokenRevealBusy(true);
    try {
      const result = await revealMcpAuthToken();
      setHasMcpAuthToken(result.has_mcp_auth_token);
      if (result.token) {
        setGeneratedMcpAuthToken(result.token);
        setMcpTokenRevealed(true);
        setMsg(t('settings.mcpTokenRevealed'));
      } else {
        setGeneratedMcpAuthToken('');
        setMcpTokenRevealed(false);
        setErr(t('settings.mcpTokenNotConfigured'));
      }
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.mcpTokenRevealError'));
    } finally {
      setMcpTokenRevealBusy(false);
    }
  }, [t]);

  const onCopyMcpRemoteUrl = useCallback(async () => {
    if (!mcpRemoteUrl) return;
    const result = await copyTextToClipboard(mcpRemoteUrl);
    if (result.ok) {
      setMsg(t('settings.mcpRemoteCopied'));
    } else {
      setErr(t('settings.mcpRemoteCopyError'));
    }
  }, [mcpRemoteUrl, t]);

  const onCopyGeneratedMcpToken = useCallback(async () => {
    if (!generatedMcpAuthToken) return;
    const result = await copyTextToClipboard(generatedMcpAuthToken);
    if (result.ok) {
      setMsg(t('settings.mcpTokenCopied'));
    } else {
      setErr(t('settings.mcpTokenCopyError'));
    }
  }, [generatedMcpAuthToken, t]);

  // 沒填 key 的 provider 仍可選（常見順序是先選 provider 再貼 key），但要在選項上講清楚，
  // 否則使用者選完就走、之後才發現整組 AI 功能是灰的。本機引擎不在此列（見下方註解）。
  const providerKeyByName: Record<string, string> = {
    openai: openaiApiKey,
    gemini: geminiApiKey,
    'cgu-air': cguAirApiKey,
    openrouter: openrouterApiKey,
    qwen: qwenApiKey,
    voai: voaiApiKey,
  };
  // 欄位空白但這家仍可用＝目前走系統預設金鑰；講清楚，免得使用者以為沒有金鑰。
  const apiKeyPlaceholder = (provider: string, example: string) =>
    !(providerKeyByName[provider] ?? '').trim() && savedProviderKeys[provider] ? t('settings.apiKeyUsingSystemDefault') : example;
  // Labels for the audio.cpp voice picker; the notes are the model's own language/dialect tags.
  const audiocppVoiceLabels = {
    inherit: t('settings.audiocppSpeakerVoiceInherit'),
    male: t('tts.voiceGenderMale'),
    female: t('tts.voiceGenderFemale'),
    custom: t('settings.audiocppSpeakerVoiceCustom'),
    customPlaceholder: t('settings.audiocppSpeakerVoicePlaceholder'),
    hint: t('settings.audiocppSpeakerVoiceHint'),
    voiceDesign: t('settings.audiocppVoiceDesign'),
    voiceDesignHint: t('settings.audiocppVoiceDesignHint'),
    freeze: t('settings.audiocppVoiceFreeze'),
    freezing: t('settings.audiocppVoiceFreezing'),
    freezeHint: t('settings.audiocppVoiceFreezeHint'),
    freezeDone: (seconds: number) => t('settings.audiocppVoiceFreezeDone').replace('{seconds}', String(seconds)),
    upload: t('settings.audiocppVoiceRefUpload'),
    uploading: t('settings.audiocppVoiceRefUploading'),
    uploadHint: t('settings.audiocppVoiceRefHint'),
    uploadDone: (seconds: number) => t('settings.audiocppVoiceRefDone').replace('{seconds}', String(seconds)),
    transcript: t('settings.audiocppVoiceRefTranscript'),
    transcriptPlaceholder: t('settings.audiocppVoiceRefTranscriptPlaceholder'),
    transcriptHint: t('settings.audiocppVoiceRefTranscriptHint'),
    transcriptSaved: t('settings.audiocppVoiceRefTranscriptSaved'),
    note: {
      zh: t('settings.audiocppVoiceNoteZh'),
      'zh-beijing': t('settings.audiocppVoiceNoteBeijing'),
      'zh-sichuan': t('settings.audiocppVoiceNoteSichuan'),
      en: t('settings.audiocppVoiceNoteEn'),
      ja: t('settings.audiocppVoiceNoteJa'),
      ko: t('settings.audiocppVoiceNoteKo'),
    },
  };

  // The sign-in lives outside the form (it saves itself), so the 「缺 key」 suffix and the AI
  // buttons elsewhere follow it as soon as it changes, without waiting for 「儲存」.
  const onChatGptConnectedChange = useCallback((connected: boolean) => {
    setSavedProviderKeys((prev) => (prev.chatgpt === connected ? prev : { ...prev, chatgpt: connected }));
    void refreshProviderStatus();
  }, []);

  const providerOptionLabel = (provider: string, label: string): string => {
    // audio.cpp runs locally and has no key to miss; the 「缺 key」 suffix would be a lie that
    // makes the one provider you can always use look like the broken one.
    if (KEYLESS_PROVIDERS.includes(provider)) return label;
    // The local Qwen-Image service needs no key (a --token is optional), so 「缺 key」 would be wrong.
    if (provider === 'qwen' && qwenImageBackend === 'local') return label;
    return (providerKeyByName[provider] ?? '').trim() || savedProviderKeys[provider]
      ? label
      : `${label}${t('providerDisabled.missingKeySuffix')}`;
  };

  // Only the providers picked in the four selects above get their key/model fields rendered;
  // the state (and the save payload) still carries every provider, so hidden values survive.
  const visibleFields = providerFieldVisibility({
    llmProvider,
    ttsProvider,
    secondaryLlmProvider,
    secondaryTtsProvider,
    imageProvider,
    cguAirImageSubstitute: cguAirImageFallback === 'cgu-air' ? '' : cguAirImageFallback || cguAirImageFallbackEffective || '',
    showAll: showAllProviderFields,
  });
  // VoAI 的講者清單依帳號與模型而定，只有真的選了 VoAI 時才去問（存檔後重抓，金鑰可能剛填）。
  const voaiSpeakers = useVoaiSpeakers(visibleFields.tts('voai') && Boolean(voaiApiKey.trim() || savedProviderKeys.voai), cguAirModelsReload);
  const voaiOptions = voaiVoiceOptions(voaiSpeakers, voaiTtsModel || 'Sota+');

  const getMcpConfigJson = useCallback(() => {
    const backendUrl = window.location.origin;
    // 每次啟動都從 GitHub master 抓最新的 mcp-server.ts 執行（不快取），使用者不必先 clone
    // 這個 repo，也不會用到過期的版本；mcp-server.ts 本身沒有任何外部套件依賴。
    const config = {
      makeslide: {
        command: 'sh',
        args: [
          '-c',
          `curl -fsSL ${MCP_SERVER_SOURCE_URL} -o ${MCP_SERVER_LOCAL_PATH} && exec npx -y tsx ${MCP_SERVER_LOCAL_PATH}`,
        ],
        env: {
          MAKESLIDE_URL: backendUrl,
          MAKESLIDE_MCP_TOKEN: generatedMcpAuthToken,
          ...(backendUrl.startsWith('https://') ? { MAKESLIDE_ALLOW_SELF_SIGNED_CERT: 'true' } : {}),
        },
        alwaysAllow: ['list_presentations'],
      },
    };
    return JSON.stringify(config, null, 2);
  }, [generatedMcpAuthToken]);

  const onCopyMcpConfigTemplate = useCallback(async () => {
    const result = await copyTextToClipboard(getMcpConfigJson());
    if (result.ok) {
      setMsg(t('settings.mcpConfigCopied'));
    } else {
      setErr(t('settings.mcpConfigCopyError'));
    }
  }, [getMcpConfigJson, t]);

  const applySlaSettingsResponse = useCallback((result: SlaSettingsResponse) => {
    setSlaSettings(result);
    const inputs: Record<string, string> = {};
    for (const item of [...result.stages, ...result.artifacts]) {
      inputs[`${item.kind}:${item.name}`] = item.override_ms != null ? String(item.override_ms / 1000) : '';
    }
    setSlaOverrideInputs(inputs);
  }, []);

  const loadSlaSettings = useCallback(async () => {
    setSlaLoading(true);
    try {
      applySlaSettingsResponse(await getSlaSettings());
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.slaLoadError'));
    } finally {
      setSlaLoading(false);
    }
  }, [applySlaSettingsResponse, t]);

  useEffect(() => {
    if (isAdmin) {
      void loadSlaSettings();
    }
  }, [isAdmin, loadSlaSettings]);

  const onSlaOverrideSave = useCallback(async (kind: SlaTargetKind, name: string, targetMs: number | null) => {
    const key = `${kind}:${name}`;
    setErr(null);
    setMsg(null);
    setSlaBusyKey(key);
    try {
      applySlaSettingsResponse(await updateSlaTargetOverride(kind, name, targetMs));
      setMsg(t('settings.slaSaved'));
    } catch (e) {
      setErr(e instanceof ApiError ? e.message : t('settings.slaSaveError'));
    } finally {
      setSlaBusyKey(null);
    }
  }, [applySlaSettingsResponse, t]);

  const onSlaOverrideApply = useCallback((item: SlaTargetSetting) => {
    const key = `${item.kind}:${item.name}`;
    const validation = validateSlaOverrideSecondsInput(slaOverrideInputs[key] ?? '', slaSettings?.bounds);
    if (!validation.ok) {
      setErr(
        validation.reason === 'out-of-range'
          ? formatSlaOverrideRangeMessage(t('settings.slaOutOfRange'), validation.minSeconds ?? 0, validation.maxSeconds ?? 0)
          : t('settings.slaInvalidValue'),
      );
      return;
    }
    void onSlaOverrideSave(item.kind, item.name, validation.targetMs);
  }, [onSlaOverrideSave, slaOverrideInputs, slaSettings, t]);

  const renderSlaRow = (item: SlaTargetSetting) => {
    const key = `${item.kind}:${item.name}`;
    const busy = slaBusyKey === key;
    return (
      <tr key={key}>
        <td className="whitespace-nowrap px-3 py-2 font-mono text-text">{item.name}</td>
        <td className="whitespace-nowrap px-3 py-2 text-muted">{item.default_ms / 1000}</td>
        <td className="whitespace-nowrap px-3 py-2 text-text">{item.effective_ms / 1000}</td>
        <td className="whitespace-nowrap px-3 py-2">
          <input
            type="number"
            min={slaSettings ? slaSettings.bounds.min_ms / 1000 : undefined}
            max={slaSettings ? slaSettings.bounds.max_ms / 1000 : undefined}
            step="any"
            value={slaOverrideInputs[key] ?? ''}
            onChange={(e) => setSlaOverrideInputs((prev) => ({ ...prev, [key]: e.target.value }))}
            placeholder={String(item.default_ms / 1000)}
            className="w-24 rounded-md border border-border bg-bg px-2 py-1 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"
          />
        </td>
        <td className="whitespace-nowrap px-3 py-2 text-xs text-muted">
          {item.updated_at ? new Date(item.updated_at).toLocaleString() : '-'}
        </td>
        <td className="whitespace-nowrap px-3 py-2">
          <div className="flex gap-2">
            <button type="button" onClick={() => onSlaOverrideApply(item)} disabled={busy} className="rounded-md border border-border px-2 py-1 text-xs text-text hover:bg-border disabled:opacity-50">
              {t('settings.slaApply')}
            </button>
            <button type="button" onClick={() => void onSlaOverrideSave(item.kind, item.name, null)} disabled={busy || item.override_ms == null} className="rounded-md border border-border px-2 py-1 text-xs text-text hover:bg-border disabled:opacity-50">
              {t('settings.slaClear')}
            </button>
          </div>
        </td>
      </tr>
    );
  };

  const settingsCategories: Array<{ id: SettingsCategory; label: string; description: string; adminOnly?: boolean }> = [
    { id: 'account', label: t('settings.nav.account'), description: t('settings.nav.accountDesc') },
    { id: 'ai', label: t('settings.nav.ai'), description: t('settings.nav.aiDesc') },
    { id: 'sync', label: t('settings.nav.sync'), description: t('settings.nav.syncDesc') },
    { id: 'skills', label: t('settings.nav.skills'), description: t('settings.nav.skillsDesc') },
    { id: 'groups', label: t('settings.nav.groups'), description: t('settings.nav.groupsDesc') },
    { id: 'admin', label: t('settings.nav.admin'), description: t('settings.nav.adminDesc'), adminOnly: true },
  ];

  const visibleSettingsCategories = settingsCategories.filter((category) => !category.adminOnly || isAdmin);
  const activeCategoryInfo = (visibleSettingsCategories.find((category) => category.id === activeCategory) ?? settingsCategories[0])!;

  useEffect(() => {
    if (!isAdmin && activeCategory === 'admin') {
      setActiveCategory('account');
    }
  }, [activeCategory, isAdmin]);

  return (
    <div className="min-h-screen bg-bg text-text">
      <header className="border-b border-border bg-surface/40 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4">
          {/* 標題在手機上會折成兩行，右邊的「系統儀表／返回首頁」也跟著被擠成兩行；
              窄畫面縮一級字並讓連結不換行，header 就回到一行高度。 */}
          <h1 className="min-w-0 text-base font-semibold sm:text-lg">{t('settings.title')}</h1>
          <div className="flex shrink-0 items-center gap-3 whitespace-nowrap text-sm">
            <Link className="text-text hover:text-text" to="/system">
              {t('settings.systemDashboard')}
            </Link>
            <Link className="text-text hover:text-text" to="/">
              {t('settings.backHome')}
            </Link>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        {loading ? <p className="mb-3 text-sm text-muted">{t('settings.loading')}</p> : null}
        {err ? (
          <div className="mb-3 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-sm text-danger">
            {err}
          </div>
        ) : null}
        {msg ? (
          <div className="mb-3 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-200">
            {msg}
          </div>
        ) : null}

        <div className="grid gap-5 lg:grid-cols-[16rem_minmax(0,1fr)]">
          {/*
            min-w-0：手機是單欄 grid，grid item 的自動最小尺寸等於內容的 min-content，
            而下面那條 nav 的 min-content 是六個 min-w-44 按鈕橫排的總和（overflow-x-auto
            不會縮小 intrinsic size）。少了這個，整個設定頁會被撐到 ~950px，連 fixed 定位的
            對話框都跟著跑出畫面。
          */}
          <aside className="min-w-0 rounded-xl border border-border bg-surface/40 p-3 lg:sticky lg:top-4 lg:self-start">
            <div className="mb-3 px-2 text-xs font-semibold uppercase tracking-wide text-muted">
              {t('settings.navTitle')}
            </div>
            <nav className="flex gap-2 overflow-x-auto lg:flex-col lg:overflow-visible" aria-label={t('settings.navTitle')}>
              {visibleSettingsCategories.map((category) => {
                const active = category.id === activeCategoryInfo.id;
                return (
                  <button
                    key={category.id}
                    type="button"
                    onClick={() => setActiveCategory(category.id)}
                    className={`min-w-44 rounded-lg px-3 py-2 text-left transition lg:min-w-0 ${active ? 'border border-indigo-400/60 bg-indigo-500/15 text-text' : 'border border-transparent text-text hover:border-border hover:bg-border/60 hover:text-text'}`}
                    aria-current={active ? 'page' : undefined}
                  >
                    <span className="block text-sm font-medium">{category.label}</span>
                    <span className="mt-1 block text-xs text-muted">{category.description}</span>
                  </button>
                );
              })}
            </nav>
          </aside>

          <section className="min-w-0 space-y-4">
            <div className="rounded-xl border border-border bg-surface/40 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-base font-semibold text-text">{activeCategoryInfo.label}</h2>
                {activeCategoryInfo.id === 'account' ? (
                  <button type="button" onClick={() => void onSave()} disabled={saving} className="shrink-0 rounded-md bg-text px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">
                    {saving ? t('settings.saving') : t('settings.save')}
                  </button>
                ) : null}
              </div>
              <p className="mt-1 text-sm text-muted">{activeCategoryInfo.description}</p>
            </div>

            {activeCategoryInfo.id === 'account' ? (
              <div className="space-y-4 rounded-xl border border-border bg-surface/40 p-4">
                {authStatus?.google_enabled || authStatus?.authenticated ? (
                  <div className="rounded-lg border border-border bg-bg/60 p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <h3 className="text-base font-semibold text-text">{t('settings.googleAccount')}</h3>
                        {authStatus?.authenticated && authStatus.user ? (
                          <p className="mt-1 text-sm text-text">
                            {t('settings.signedInAs')}{authStatus.user.name ? `${authStatus.user.name}（${authStatus.user.email}）` : authStatus.user.email}
                          </p>
                        ) : (
                          <p className="mt-1 text-sm text-muted">{t('settings.googleLoginHint')}</p>
                        )}
                      </div>
                      {authStatus?.authenticated ? (
                        <button type="button" onClick={() => void onLogout()} className="rounded-md border border-border px-4 py-2 text-sm text-text hover:bg-border">
                          {t('settings.logout')}
                        </button>
                      ) : (
                        <a
                          href={`api/auth/google/start?redirect=${encodeURIComponent(window.location.hash || '#/')}`}
                          className="rounded-md bg-text px-4 py-2 text-center text-sm font-medium text-bg hover:bg-slate-200 dark:hover:bg-white"
                        >
                          {t('settings.googleLogin')}
                        </a>
                      )}
                    </div>
                  </div>
                ) : null}
                <div className="rounded-lg border border-border bg-bg/60 px-3 py-2 text-xs text-muted">
                  <div>{t('settings.currentAccount')}<span className="font-mono text-text">{accountId}</span></div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-sm text-text sm:col-span-2">
                    {t('settings.userCode')}
                    <input value={userCode} onChange={(e) => setUserCode(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder={t('settings.userCodePlaceholder')} maxLength={128} />
                    <span className="mt-1 block text-xs text-muted">{authStatus?.authenticated ? t('settings.userCodeAccount') : t('settings.userCodeLocal')}</span>
                  </label>
                  <label className="block text-sm text-text">
                    {t('settings.uiLanguage')}
                    <select value={uiLanguage} onChange={(e) => setUiLanguage(e.target.value as AppLanguage)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      {LANGUAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.nativeLabel}</option>)}
                    </select>
                  </label>
                  <label className="block text-sm text-text">
                    {t('settings.contentLanguage')}
                    <select value={contentLanguage} onChange={(e) => setContentLanguage(e.target.value as AppLanguage)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      {LANGUAGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.nativeLabel}</option>)}
                    </select>
                    <span className="mt-1 block text-xs text-muted">{t('settings.contentLanguageHint')}</span>
                  </label>
                  <label className="block text-sm text-text">
                    {t('settings.playbackSpeed')}
                    <select value={String(playbackSpeed)} onChange={(e) => setPlaybackSpeed(Number(e.target.value))} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      {[0.5, 0.75, 1, 1.25, 1.5, 2].map((speed) => <option key={speed} value={String(speed)}>{speed}x</option>)}
                    </select>
                  </label>
                  <label className="block text-sm text-text">
                    {t('settings.theme')}
                    <select value={themePreference} onChange={(e) => handleThemeChange(e.target.value as ThemePreference)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      <option value="system">{t('settings.themeSystem')}</option>
                      <option value="light">{t('settings.themeLight')}</option>
                      <option value="dark">{t('settings.themeDark')}</option>
                    </select>
                    <span className="mt-1 block text-xs text-muted">{t('settings.themeHint')}</span>
                  </label>
                </div>
                <div className="rounded-lg border border-border bg-bg/60 p-3">
                  <div className="mb-1 text-sm font-medium text-text">{t('settings.mcpSectionTitle')}</div>
                  <p className="mb-3 text-xs text-muted">{t('settings.mcpSectionHint')}</p>

                  {/* 遠端連線（ChatGPT）。刻意排在前面而且不藏在 token 後面：它走 OAuth，
                      完全不需要下面那組 token，使用者只要複製一個網址就能開始。 */}
                  <div className="mb-4 rounded-md border border-emerald-500/30 bg-emerald-500/10 p-3">
                    <div className="mb-1 text-xs font-medium text-emerald-800 dark:text-emerald-100">{t('settings.mcpRemoteTitle')}</div>
                    <p className="mb-2 text-xs text-muted">{t('settings.mcpRemoteHint')}</p>
                    <div className="mb-1 text-xs font-medium text-text">{t('settings.mcpRemoteUrlLabel')}</div>
                    <code className="mb-2 block break-all rounded bg-bg px-2 py-1 font-mono text-xs text-text">{mcpRemoteUrl || '—'}</code>
                    {mcpRemoteUrl && !mcpRemoteUrl.startsWith('https://') ? (
                      <p className="mb-2 text-xs font-medium text-amber-700 dark:text-amber-200">{t('settings.mcpRemoteInsecureWarning')}</p>
                    ) : null}
                    <p className="mb-2 text-xs text-muted">{t('settings.mcpRemoteAuthNotice')}</p>
                    <button type="button" onClick={() => void onCopyMcpRemoteUrl()} disabled={!mcpRemoteUrl} className="rounded-md border border-emerald-500/50 px-3 py-1.5 text-xs text-emerald-800 hover:bg-emerald-500/20 disabled:opacity-50 dark:text-emerald-100">
                      {t('settings.mcpRemoteCopyButton')}
                    </button>
                  </div>

                  <div className="mb-1 text-xs font-medium text-text">{t('settings.mcpLocalTitle')}</div>
                  <p className="mb-3 text-xs text-muted">{t('settings.mcpTokenHint')}</p>
                  <div className="mb-3 text-xs text-muted">{hasMcpAuthToken ? t('settings.mcpTokenConfigured') : t('settings.mcpTokenNotConfigured')}</div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button type="button" onClick={() => void onGenerateMcpAuthToken()} disabled={mcpTokenBusy} className="rounded-md border border-border px-4 py-2 text-sm text-text hover:bg-border disabled:opacity-50">
                      {mcpTokenBusy ? t('settings.saving') : t('settings.mcpTokenGenerateButton')}
                    </button>
                    {hasMcpAuthToken ? (
                      <button type="button" onClick={() => void onRevealMcpAuthToken()} disabled={mcpTokenRevealBusy} className="rounded-md border border-border px-4 py-2 text-sm text-text hover:bg-border disabled:opacity-50">
                        {mcpTokenRevealBusy ? t('settings.saving') : t('settings.mcpTokenRevealButton')}
                      </button>
                    ) : null}
                    {generatedMcpAuthToken ? <button type="button" onClick={() => void onCopyGeneratedMcpToken()} className="rounded-md bg-text px-4 py-2 text-sm font-medium text-bg hover:bg-slate-200 dark:hover:bg-white">{t('settings.mcpTokenCopyButton')}</button> : null}
                  </div>
                  {generatedMcpAuthToken ? (
                    <>
                        <div className="mt-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-3">
                          <div className="mb-1 text-xs font-medium text-amber-800 dark:text-amber-100">{mcpTokenRevealed ? t('settings.mcpTokenCurrentNotice') : t('settings.mcpTokenOneTimeNotice')}</div>
                          <code className="block break-all rounded bg-bg px-2 py-1 font-mono text-xs text-text">{generatedMcpAuthToken}</code>
                        </div>
                        <div className="mt-3 rounded-md border border-indigo-500/30 bg-indigo-500/10 p-3">
                          <div className="mb-1 text-xs font-medium text-indigo-800 dark:text-indigo-100">{t('settings.mcpConfigTemplateTitle')}</div>
                          <p className="mb-2 text-xs text-muted">{t('settings.mcpConfigTemplateHint')}</p>
                          <pre className="mb-2 overflow-x-auto rounded bg-bg px-2 py-2 font-mono text-xs text-text">{getMcpConfigJson()}</pre>
                          <button type="button" onClick={() => void onCopyMcpConfigTemplate()} className="rounded-md border border-indigo-500/50 px-3 py-1.5 text-xs text-indigo-200 hover:bg-indigo-500/20">
                            {t('settings.mcpConfigCopyButton')}
                          </button>
                        </div>
                    </>
                  ) : null}
                </div>
                {authStatus?.authenticated ? (
                  <div className="rounded-lg border border-rose-500/30 bg-rose-950/20 p-3">
                    <div className="mb-1 text-sm font-medium text-danger">{t('settings.selfDeleteTitle')}</div>
                    <p className="mb-3 text-xs text-danger/80">{t('settings.selfDeleteHint')}</p>
                    {isAdmin ? (
                      <p className="text-xs text-amber-800 dark:text-amber-200">{t('settings.selfDeleteAdminBlocked')}</p>
                    ) : (
                      <>
                        <label className="block text-xs text-text">
                          {t('settings.selfDeleteConfirmLabel')}
                          <input
                            value={selfDeleteConfirm}
                            onChange={(e) => setSelfDeleteConfirm(e.target.value)}
                            className="mt-1 w-full rounded-md border border-rose-500/40 bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"
                            placeholder={accountId}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => void onDeleteMyAccount()}
                          disabled={selfDeleteBusy || selfDeleteConfirm.trim() !== accountId}
                          className="mt-3 rounded-md bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-50"
                        >
                          {selfDeleteBusy ? t('settings.accountDeleting') : t('settings.selfDeleteButton')}
                        </button>
                      </>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            {activeCategoryInfo.id === 'ai' ? (
              <div className="space-y-4 rounded-xl border border-border bg-surface/40 p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-sm text-text">
                    {t('settings.llmProvider')}
                    <select value={llmProvider} onChange={(e) => setLlmProvider(e.target.value as LlmProvider)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      <option value="openai">{providerOptionLabel('openai', 'OpenAI')}</option>
                      <option value="gemini">{providerOptionLabel('gemini', 'Gemini')}</option>
                      <option value="cgu-air">{providerOptionLabel('cgu-air', 'CGU Air')}</option>
                      <option value="openrouter">{providerOptionLabel('openrouter', 'OpenRouter')}</option>
                      <option value="chatgpt">{providerOptionLabel('chatgpt', t('settings.chatgptProviderLabel'))}</option>
                    </select>
                  </label>
                  <label className="block text-sm text-text">
                    {t('settings.ttsProvider')}
                    <select value={ttsProvider} onChange={(e) => setTtsProvider(e.target.value as TtsProvider)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      <option value="openai">{providerOptionLabel('openai', 'OpenAI')}</option>
                      <option value="gemini">{providerOptionLabel('gemini', 'Gemini')}</option>
                      <option value="cgu-air">{providerOptionLabel('cgu-air', 'CGU Air（OpenAI TTS）')}</option>
                      <option value="openrouter">{providerOptionLabel('openrouter', 'OpenRouter（Gemini TTS）')}</option>
                      <option value="voai">{providerOptionLabel('voai', 'VoAI')}</option>
                      <option value="audiocpp">{providerOptionLabel('audiocpp', t('settings.audiocppProviderLabel'))}</option>
                    </select>
                    {ttsFallback && ttsFallback.selected === ttsProvider ? (
                      <span className="mt-1 block text-xs text-amber-600 dark:text-amber-300">
                        {t('settings.ttsProviderAutoFallback')
                          .replace('{selected}', ttsFallback.selected)
                          .replace('{fallback}', ttsFallback.fallback)}
                      </span>
                    ) : null}
                  </label>
                  <label className="block text-sm text-text">
                    {t('settings.secondaryLlmProvider')}
                    <select value={secondaryLlmProvider} onChange={(e) => setSecondaryLlmProvider(e.target.value as LlmProvider | '')} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      <option value="">{t('settings.secondaryProviderNone')}</option>
                      <option value="openai">{providerOptionLabel('openai', 'OpenAI')}</option>
                      <option value="gemini">{providerOptionLabel('gemini', 'Gemini')}</option>
                      <option value="cgu-air">{providerOptionLabel('cgu-air', 'CGU Air')}</option>
                      <option value="openrouter">{providerOptionLabel('openrouter', 'OpenRouter')}</option>
                      <option value="chatgpt">{providerOptionLabel('chatgpt', t('settings.chatgptProviderLabel'))}</option>
                    </select>
                    <span className="mt-1 block text-xs text-muted">{t('settings.secondaryLlmProviderHint')}</span>
                  </label>
                  <label className="block text-sm text-text">
                    {t('settings.secondaryTtsProvider')}
                    <select value={secondaryTtsProvider} onChange={(e) => setSecondaryTtsProvider(e.target.value as TtsProvider | '')} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      <option value="">{t('settings.secondaryProviderNone')}</option>
                      <option value="openai">{providerOptionLabel('openai', 'OpenAI')}</option>
                      <option value="gemini">{providerOptionLabel('gemini', 'Gemini')}</option>
                      <option value="cgu-air">{providerOptionLabel('cgu-air', 'CGU Air（OpenAI TTS）')}</option>
                      <option value="openrouter">{providerOptionLabel('openrouter', 'OpenRouter（Gemini TTS）')}</option>
                      <option value="voai">{providerOptionLabel('voai', 'VoAI')}</option>
                      <option value="audiocpp">{providerOptionLabel('audiocpp', t('settings.audiocppProviderLabel'))}</option>
                    </select>
                    <span className="mt-1 block text-xs text-muted">{t('settings.secondaryTtsProviderHint')}</span>
                  </label>
                  <label className="block text-sm text-text">
                    {t('settings.imageProvider')}
                    <select value={imageProvider} onChange={(e) => setImageProvider(e.target.value as '' | ImageProvider)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      <option value="">{t('settings.imageProviderAuto')}</option>
                      <option value="openai">{providerOptionLabel('openai', 'OpenAI（gpt-image-2.5）')}</option>
                      <option value="gemini">{providerOptionLabel('gemini', 'Gemini（Nano Banana 2）')}</option>
                      <option value="qwen">{providerOptionLabel('qwen', 'Qwen-Image 2.1')}</option>
                      <option value="openrouter">{providerOptionLabel('openrouter', `OpenRouter（${openrouterImageModel.trim() || openrouterImageModelDefault}）`)}</option>
                      <option value="chatgpt">{providerOptionLabel('chatgpt', t('settings.imageProviderChatgpt'))}</option>
                    </select>
                    <span className="mt-1 block text-xs text-muted">{t('settings.imageProviderHint')}</span>
                  </label>
                  {imageProvider === '' && (llmProvider === 'cgu-air' || secondaryLlmProvider === 'cgu-air') ? (
                    <label className="block text-sm text-text">
                      {t('settings.cguAirImageFallback')}
                      <select value={cguAirImageFallback} onChange={(e) => setCguAirImageFallback(e.target.value as CguAirImageFallback)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                        <option value="">
                          {t('settings.cguAirImageFallbackAuto').replace(
                            '{current}',
                            cguAirImageFallbackEffective ? IMAGE_PROVIDER_NAMES[cguAirImageFallbackEffective] : 'CGU Air',
                          )}
                        </option>
                        <option value="openrouter">{providerOptionLabel('openrouter', `OpenRouter（${openrouterImageModel.trim() || openrouterImageModelDefault}）`)}</option>
                        <option value="openai">{providerOptionLabel('openai', 'OpenAI')}</option>
                        <option value="gemini">{providerOptionLabel('gemini', 'Gemini（Nano Banana 2）')}</option>
                        <option value="qwen">{providerOptionLabel('qwen', 'Qwen-Image 2.1')}</option>
                        <option value="chatgpt">{providerOptionLabel('chatgpt', t('settings.imageProviderChatgpt'))}</option>
                        <option value="cgu-air">{t('settings.cguAirImageFallbackKeep')}</option>
                      </select>
                      <span className="mt-1 block text-xs text-muted">{t('settings.cguAirImageFallbackHint')}</span>
                    </label>
                  ) : null}
                  <label className="block text-sm text-text sm:col-span-2">
                    <span className="inline-flex items-center gap-2">
                      <input type="checkbox" checked={showAllProviderFields} onChange={(e) => setShowAllProviderFields(e.target.checked)} />
                      {t('settings.showAllProviderFields')}
                    </span>
                    <span className="mt-1 block text-xs text-muted">{t('settings.showAllProviderFieldsHint')}</span>
                  </label>
                  {defaultSourceUsage ? (
                    <div className="block text-sm text-text sm:col-span-2 rounded-md border border-border bg-surface-muted px-3 py-2">
                      <div className="font-medium">{t('settings.defaultSourceQuotaTitle')}</div>
                      <div className="mt-1 text-xs text-muted">
                        {t('settings.defaultSourceQuotaRemaining')
                          .replace('{used}', defaultSourceUsage.costUsd.toFixed(2))
                          .replace('{remaining}', defaultSourceUsage.remainingUsd.toFixed(2))
                          .replace('{quota}', defaultSourceUsage.quotaUsd.toFixed(2))}
                      </div>
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded bg-border">
                        <div
                          className={`h-full ${defaultSourceUsage.remainingUsd <= 0 ? 'bg-rose-500' : 'bg-primary'}`}
                          style={{ width: `${defaultSourceUsage.quotaUsd > 0 ? Math.min(100, (defaultSourceUsage.costUsd / defaultSourceUsage.quotaUsd) * 100) : 100}%` }}
                        />
                      </div>
                      <div className="mt-0.5 text-xs text-muted">
                        {t('settings.defaultSourceQuotaReset').replace('{date}', defaultSourceUsage.nextReset)}
                      </div>
                    </div>
                  ) : null}
                  <label className="block text-sm text-text sm:col-span-2">
                    <span className="inline-flex items-center gap-2">
                      <input type="checkbox" checked={autoGenerateAnimation} onChange={(e) => setAutoGenerateAnimation(e.target.checked)} />
                      {t('settings.autoGenerateAnimation')}
                    </span>
                    <span className="mt-1 block text-xs text-muted">{t('settings.autoGenerateAnimationHint')}</span>
                  </label>
                  <label className="block text-sm text-text sm:col-span-2">
                    {t('settings.subtitleSyncMode')}
                    <select value={subtitleSyncMode} onChange={(e) => setSubtitleSyncMode(e.target.value as SubtitleSyncMode)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                      <option value="estimate">{t('settings.subtitleSyncModeEstimate')}</option>
                      <option value="whisper">{t('settings.subtitleSyncModeWhisper')}</option>
                    </select>
                    <span className="mt-1 block text-xs text-muted">
                      {subtitleSyncMode === 'whisper' ? t('settings.subtitleSyncModeWhisperHint') : t('settings.subtitleSyncModeEstimateHint')}
                    </span>
                  </label>
                  <label className="block text-sm text-text sm:col-span-2">
                    {t('settings.monthlyBudgetUsd')}
                    <input
                      type="number"
                      min={0}
                      step="0.5"
                      value={monthlyBudgetUsd}
                      onChange={(e) => setMonthlyBudgetUsd(e.target.value)}
                      placeholder={t('settings.monthlyBudgetUsdPlaceholder')}
                      className="mt-1 w-48 rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"
                    />
                    <span className="mt-1 block text-xs text-muted">{t('settings.monthlyBudgetUsdHint')}</span>
                  </label>
                  <label className="block text-sm text-text sm:col-span-2">
                    {t('settings.semanticSearchMaxPdfs')}
                    <input
                      type="number"
                      min={1}
                      max={200}
                      step="1"
                      value={semanticSearchMaxPdfs}
                      onChange={(e) => setSemanticSearchMaxPdfs(e.target.value)}
                      placeholder={t('settings.semanticSearchMaxPdfsPlaceholder')}
                      className="mt-1 w-48 rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"
                    />
                    <span className="mt-1 block text-xs text-muted">{t('settings.semanticSearchMaxPdfsHint')}</span>
                  </label>
                  <div className="block text-sm text-text sm:col-span-2">
                    <span>{t('settings.priceReferenceTitle')}</span>
                    <span className="mt-1 block text-xs text-muted">{t('settings.priceReferenceHint')}</span>
                    <div className="mt-2 grid grid-cols-1 gap-3 rounded-md border border-border bg-bg/40 p-3 text-xs sm:grid-cols-2">
                      <div>
                        <p className="mb-1 font-medium text-muted">{t('settings.priceReferenceLlm')}</p>
                        <ul className="space-y-0.5">
                          {Object.entries(LLM_PRICE_PER_1M_TOKENS).map(([model, price]) => (
                            <li key={model} className="flex items-baseline justify-between gap-2">
                              <span className="truncate font-mono text-muted">{model}</span>
                              <span className="shrink-0 tabular-nums text-muted">
                                {t('settings.priceReferenceInOut').replace('{in}', formatUsd(price.input)).replace('{out}', formatUsd(price.output))}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <p className="mb-1 font-medium text-muted">{t('settings.priceReferenceTts')}</p>
                        <ul className="space-y-0.5">
                          {Object.entries(TTS_PRICE_PER_1K_CHARS).map(([provider, price]) => (
                            <li key={provider} className="flex items-baseline justify-between gap-2">
                              <span className="truncate font-mono text-muted">{provider}</span>
                              <span className="shrink-0 tabular-nums text-muted">{formatUsd(price)}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  </div>
                  {visibleFields.credentials('openai') ? (
                    <>
                      <label className="block text-sm text-text sm:col-span-2">
                        <span className="flex items-center gap-1.5">
                          OPENAI_API_KEY
                          {openaiApiKey.trim() === '' ? (
                            <span className="text-xs text-muted" title={t('settings.apiKeyEmpty')}>—</span>
                          ) : openaiApiKey.trim().startsWith('sk-') ? (
                            <span className="text-xs text-emerald-400" title={t('settings.apiKeyValid')}>✓</span>
                          ) : (
                            <span className="text-xs text-amber-400" title={t('settings.apiKeyInvalid')}>?</span>
                          )}
                        </span>
                        <input type="password" value={openaiApiKey} onChange={(e) => setOpenaiApiKey(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted outline-none ring-0 focus:border-primary" placeholder={apiKeyPlaceholder('openai', "sk-...")} />
                      </label>
                    </>
                  ) : null}
                  {visibleFields.credentials('gemini') ? (
                    <>
                      <label className="block text-sm text-text sm:col-span-2">
                        <span className="flex items-center gap-1.5">
                          GEMINI_API_KEY
                          {geminiApiKey.trim() === '' ? (
                            <span className="text-xs text-muted" title={t('settings.apiKeyEmpty')}>—</span>
                          ) : geminiApiKey.trim().startsWith('AIza') ? (
                            <span className="text-xs text-emerald-400" title={t('settings.apiKeyValid')}>✓</span>
                          ) : (
                            <span className="text-xs text-amber-400" title={t('settings.apiKeyInvalid')}>?</span>
                          )}
                        </span>
                        <input type="password" value={geminiApiKey} onChange={(e) => setGeminiApiKey(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted outline-none ring-0 focus:border-primary" placeholder={apiKeyPlaceholder('gemini', "AIza...")} />
                      </label>
                    </>
                  ) : null}
                  {visibleFields.credentials('cgu-air') ? (
                    <>
                      <label className="block text-sm text-text sm:col-span-2">CGU_AIR_API_KEY<input type="password" value={cguAirApiKey} onChange={(e) => setCguAirApiKey(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted outline-none ring-0 focus:border-primary" placeholder={apiKeyPlaceholder('cgu-air', "cgusk-...")} /></label>
                      <label className="block text-sm text-text sm:col-span-2">CGU_AIR_BASE_URL<input value={cguAirBaseUrl} onChange={(e) => setCguAirBaseUrl(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder={DEFAULT_CGU_AIR_BASE_URL} /></label>
                    </>
                  ) : null}
                  {visibleFields.credentials('qwen') ? (
                    <>
                      <label className="block text-sm text-text sm:col-span-2">
                        {t('settings.qwenImageBackend')}
                        <select value={qwenImageBackend} onChange={(e) => setQwenImageBackend(e.target.value as 'local' | 'dashscope')} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted">
                          <option value="local">{t('settings.qwenImageBackendLocal')}</option>
                          <option value="dashscope">{t('settings.qwenImageBackendDashscope')}</option>
                        </select>
                        <span className="mt-1 block text-xs text-muted">{qwenImageBackend === 'local' ? t('settings.qwenLocalHint') : t('settings.qwenDashscopeHint')}</span>
                      </label>
                      <label className="block text-sm text-text sm:col-span-2">QWEN_BASE_URL<input value={qwenBaseUrl} onChange={(e) => setQwenBaseUrl(e.target.value)} placeholder={qwenImageBackend === 'local' ? 'http://127.0.0.1:8765' : 'https://dashscope-intl.aliyuncs.com/api/v1'} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /><span className="mt-1 block text-xs text-muted">{qwenImageBackend === 'local' ? t('settings.qwenBaseUrlHintLocal') : t('settings.qwenBaseUrlHintDashscope')}</span></label>
                      <label className="block text-sm text-text sm:col-span-2">QWEN_API_KEY<input type="password" value={qwenApiKey} onChange={(e) => setQwenApiKey(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted outline-none ring-0 focus:border-primary" placeholder={qwenImageBackend === 'local' ? '' : 'sk-...'} /><span className="mt-1 block text-xs text-muted">{qwenImageBackend === 'local' ? t('settings.qwenApiKeyHintLocal') : t('settings.qwenApiKeyHint')}</span></label>
                    </>
                  ) : null}
                  {visibleFields.credentials('openrouter') ? (
                    <>
                      <label className="block text-sm text-text sm:col-span-2">OPENROUTER_API_KEY<input type="password" value={openrouterApiKey} onChange={(e) => setOpenrouterApiKey(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted outline-none ring-0 focus:border-primary" placeholder={apiKeyPlaceholder('openrouter', "sk-or-...")} /></label>
                      <label className="block text-sm text-text sm:col-span-2">OPENROUTER_BASE_URL<input value={openrouterBaseUrl} onChange={(e) => setOpenrouterBaseUrl(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder={DEFAULT_OPENROUTER_BASE_URL} /></label>
                    </>
                  ) : null}
                  {visibleFields.credentials('voai') ? (
                    <>
                      <label className="block text-sm text-text sm:col-span-2">VOAI_API_KEY<input type="password" value={voaiApiKey} onChange={(e) => setVoaiApiKey(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted outline-none ring-0 focus:border-primary" placeholder={apiKeyPlaceholder('voai', 'x-api-key')} /><span className="mt-1 block text-xs text-muted">{t('settings.voaiApiKeyHint')}</span></label>
                      <label className="block text-sm text-text sm:col-span-2">VOAI_BASE_URL<input value={voaiBaseUrl} onChange={(e) => setVoaiBaseUrl(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="https://connect.voai.ai" /></label>
                    </>
                  ) : null}
                  {visibleFields.llm('openai') ? (
                    <>
                      <label className="block text-sm text-text">OpenAI LLM Model<input value={openaiLlmModel} onChange={(e) => setOpenaiLlmModel(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /></label>
                    </>
                  ) : null}
                  {visibleFields.image('openai') ? (
                    <label className="block text-sm text-text">{t('settings.openaiImageModelLabel')}<input value={openaiImageModel} onChange={(e) => setOpenaiImageModel(e.target.value)} placeholder={t('settings.openaiImageModelPlaceholder')} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /></label>
                  ) : null}
                  {visibleFields.llm('gemini') ? (
                    <>
                      <label className="block text-sm text-text">Gemini LLM Model<input value={geminiLlmModel} onChange={(e) => setGeminiLlmModel(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /></label>
                    </>
                  ) : null}
                  {visibleFields.image('gemini') ? (
                    <label className="block text-sm text-text">{t('settings.geminiImageModelLabel')}<input value={geminiImageModel} onChange={(e) => setGeminiImageModel(e.target.value)} placeholder={t('settings.geminiImageModelPlaceholder')} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /><span className="mt-1 block text-xs text-muted">{t('settings.geminiImageModelHint')}</span></label>
                  ) : null}
                  {visibleFields.image('qwen') ? (
                    <label className="block text-sm text-text">{t('settings.qwenImageModelLabel')}<input value={qwenImageModel} onChange={(e) => setQwenImageModel(e.target.value)} placeholder={t('settings.qwenImageModelPlaceholder')} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /><span className="mt-1 block text-xs text-muted">{t('settings.qwenImageModelHint')}</span></label>
                  ) : null}
                  {visibleFields.llm('cgu-air') ? (
                    <>
                      <CguAirModelField
                        value={cguAirLlmModel}
                        onChange={setCguAirLlmModel}
                        reloadKey={cguAirModelsReload}
                        labels={{
                          groupOpenai: t('settings.cguAirModelGroupOpenai'),
                          groupLocal: t('settings.cguAirModelGroupLocal'),
                          missing: t('settings.cguAirModelMissing'),
                          loading: t('settings.cguAirModelLoading'),
                          fallback: t('settings.cguAirModelFallback'),
                        }}
                      />
                      <label className="block text-sm text-text">{t('settings.cguAirImageModelLabel')}<input value={cguAirImageModel} onChange={(e) => setCguAirImageModel(e.target.value)} placeholder={t('settings.cguAirImageModelPlaceholder')} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /><span className="mt-1 block text-xs text-muted">{t('settings.cguAirImageModelHint')}</span></label>
                    </>
                  ) : null}
                  {visibleFields.llm('chatgpt') || visibleFields.image('chatgpt') ? (
                    <>
                      <ChatGptLoginField onConnectedChange={onChatGptConnectedChange} />
                      <label className="block text-sm text-text">ChatGPT LLM Model<input value={chatgptLlmModel} onChange={(e) => setChatgptLlmModel(e.target.value)} placeholder="gpt-6-luna" className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /><span className="mt-1 block text-xs text-muted">{t('settings.chatgptLlmModelHint')}</span></label>
                    </>
                  ) : null}
                  {visibleFields.llm('openrouter') ? (
                    <>
                      <label className="block text-sm text-text">OpenRouter LLM Model<input value={openrouterLlmModel} onChange={(e) => setOpenrouterLlmModel(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /></label>
                    </>
                  ) : null}
                  {visibleFields.image('openrouter') && (imageProvider === 'openrouter' || (imageProvider === '' && (cguAirImageFallback === 'openrouter' || (cguAirImageFallback === '' && cguAirImageFallbackEffective === 'openrouter')))) ? (
                    <label className="block text-sm text-text">{t('settings.openrouterImageModelLabel')}<input value={openrouterImageModel} onChange={(e) => setOpenrouterImageModel(e.target.value)} placeholder={openrouterImageModelDefault} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /><span className="mt-1 block text-xs text-muted">{t('settings.openrouterImageModelHint')}</span></label>
                  ) : null}
                  {visibleFields.tts('gemini') ? (
                    <>
                      <label className="block text-sm text-text">Gemini TTS Model<input value={geminiTtsModel} onChange={(e) => setGeminiTtsModel(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /></label>
                      <SpeakerPersonaField label={t('settings.geminiSpeaker1')} placeholder={t('settings.geminiSpeaker1Placeholder')} value={geminiTtsSpeaker1} onChange={setGeminiTtsSpeaker1} voice={geminiTtsSpeaker1Voice} provider="gemini" speaker="1" preview={speakerPreview} labels={previewLabels} />
                      <label className="block text-sm text-text">{t('settings.geminiSpeaker1Voice')}<select value={geminiTtsSpeaker1Voice} onChange={(e) => setGeminiTtsSpeaker1Voice(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="">{t('settings.geminiSpeakerVoiceInherit')}</option>{GEMINI_TTS_VOICES.map((v) => <option key={v} value={v}>{geminiVoiceLabel(v, voiceGenderLabels)}</option>)}</select></label>
                      <SpeakerPersonaField label={t('settings.geminiSpeaker2')} placeholder={t('settings.geminiSpeaker2Placeholder')} value={geminiTtsSpeaker2} onChange={setGeminiTtsSpeaker2} voice={geminiTtsSpeaker2Voice} provider="gemini" speaker="2" preview={speakerPreview} labels={previewLabels} />
                      <label className="block text-sm text-text">{t('settings.geminiSpeaker2Voice')}<select value={geminiTtsSpeaker2Voice} onChange={(e) => setGeminiTtsSpeaker2Voice(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="">{t('settings.geminiSpeakerVoiceInherit')}</option>{GEMINI_TTS_VOICES.map((v) => <option key={v} value={v}>{geminiVoiceLabel(v, voiceGenderLabels)}</option>)}</select></label>
                    </>
                  ) : null}
                  {visibleFields.tts('openai') ? (
                    <>
                      <label className="block text-sm text-text">OpenAI TTS Model<input value={openaiTtsModel} onChange={(e) => setOpenaiTtsModel(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" /></label>
                      <SpeakerPersonaField label={t('settings.openaiSpeaker1')} placeholder={t('settings.openaiSpeaker1Placeholder')} value={openaiTtsSpeaker1} onChange={setOpenaiTtsSpeaker1} voice={openaiTtsSpeaker1Voice} provider="openai" speaker="1" preview={speakerPreview} labels={previewLabels} />
                      <label className="block text-sm text-text">{t('settings.openaiSpeaker1Voice')}<select value={openaiTtsSpeaker1Voice} onChange={(e) => setOpenaiTtsSpeaker1Voice(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="">{t('settings.openaiSpeakerVoiceInherit')}</option>{OPENAI_TTS_VOICES.map((v) => <option key={v} value={v}>{openaiVoiceLabel(v, voiceGenderLabels)}</option>)}</select></label>
                      <SpeakerPersonaField label={t('settings.openaiSpeaker2')} placeholder={t('settings.openaiSpeaker2Placeholder')} value={openaiTtsSpeaker2} onChange={setOpenaiTtsSpeaker2} voice={openaiTtsSpeaker2Voice} provider="openai" speaker="2" preview={speakerPreview} labels={previewLabels} />
                      <label className="block text-sm text-text">{t('settings.openaiSpeaker2Voice')}<select value={openaiTtsSpeaker2Voice} onChange={(e) => setOpenaiTtsSpeaker2Voice(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="">{t('settings.openaiSpeakerVoiceInherit')}</option>{OPENAI_TTS_VOICES.map((v) => <option key={v} value={v}>{openaiVoiceLabel(v, voiceGenderLabels)}</option>)}</select></label>
                    </>
                  ) : null}
                  {visibleFields.tts('cgu-air') ? (
                    <>
                      <label className="block text-sm text-text sm:col-span-2">{t('settings.cguAirTtsModelLabel')}<input value={cguAirTtsModel} onChange={(e) => setCguAirTtsModel(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="gpt-4o-mini-tts" /><span className="mt-1 block text-xs text-muted">{t('settings.cguAirTtsModelHint')}</span></label>
                      <SpeakerPersonaField label={t('settings.cguAirSpeaker1')} placeholder={t('settings.openaiSpeaker1Placeholder')} value={cguAirTtsSpeaker1} onChange={setCguAirTtsSpeaker1} voice={cguAirTtsSpeaker1Voice} provider="cgu-air" speaker="1" preview={speakerPreview} labels={previewLabels} />
                      <label className="block text-sm text-text">{t('settings.cguAirSpeaker1Voice')}<select value={cguAirTtsSpeaker1Voice} onChange={(e) => setCguAirTtsSpeaker1Voice(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="">{t('settings.cguAirSpeakerVoiceInherit')}</option>{OPENAI_TTS_VOICES.map((v) => <option key={v} value={v}>{openaiVoiceLabel(v, voiceGenderLabels)}</option>)}</select></label>
                      <SpeakerPersonaField label={t('settings.cguAirSpeaker2')} placeholder={t('settings.openaiSpeaker2Placeholder')} value={cguAirTtsSpeaker2} onChange={setCguAirTtsSpeaker2} voice={cguAirTtsSpeaker2Voice} provider="cgu-air" speaker="2" preview={speakerPreview} labels={previewLabels} />
                      <label className="block text-sm text-text">{t('settings.cguAirSpeaker2Voice')}<select value={cguAirTtsSpeaker2Voice} onChange={(e) => setCguAirTtsSpeaker2Voice(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="">{t('settings.cguAirSpeakerVoiceInherit')}</option>{OPENAI_TTS_VOICES.map((v) => <option key={v} value={v}>{openaiVoiceLabel(v, voiceGenderLabels)}</option>)}</select></label>
                    </>
                  ) : null}
                  {visibleFields.tts('voai') ? (
                    <>
                      <label className="block text-sm text-text sm:col-span-2">{t('settings.voaiTtsModelLabel')}<select value={voaiTtsModel} onChange={(e) => setVoaiTtsModel(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="">{t('settings.voaiTtsModelDefault')}</option>{['Classic', 'Neo', 'Sota+', 'Mosa'].map((m) => <option key={m} value={m}>{m}</option>)}</select><span className="mt-1 block text-xs text-muted">{voaiSpeakers?.error ? t('settings.voaiSpeakersUnavailable').replace('{error}', voaiSpeakers.error) : t('settings.voaiTtsModelHint')}</span></label>
                      <SpeakerPersonaField label={t('settings.voaiSpeaker1')} placeholder={t('settings.openaiSpeaker1Placeholder')} value={voaiTtsSpeaker1} onChange={setVoaiTtsSpeaker1} voice={voaiTtsSpeaker1Voice} provider="voai" speaker="1" preview={speakerPreview} labels={previewLabels} />
                      <VoaiVoiceField id="voai-speaker1-voice" label={t('settings.voaiSpeaker1Voice')} value={voaiTtsSpeaker1Voice} onChange={setVoaiTtsSpeaker1Voice} placeholder="佑希" hint={t('settings.voaiSpeakerVoiceHint')} options={voaiOptions} />
                      <SpeakerPersonaField label={t('settings.voaiSpeaker2')} placeholder={t('settings.openaiSpeaker2Placeholder')} value={voaiTtsSpeaker2} onChange={setVoaiTtsSpeaker2} voice={voaiTtsSpeaker2Voice} provider="voai" speaker="2" preview={speakerPreview} labels={previewLabels} />
                      <VoaiVoiceField id="voai-speaker2-voice" label={t('settings.voaiSpeaker2Voice')} value={voaiTtsSpeaker2Voice} onChange={setVoaiTtsSpeaker2Voice} placeholder="子墨" hint={t('settings.voaiSpeakerVoiceHint')} options={voaiOptions} />
                    </>
                  ) : null}
                  {visibleFields.tts('openrouter') ? (
                    <>
                      <label className="block text-sm text-text sm:col-span-2">{t('settings.openrouterTtsModelLabel')}<input value={openrouterTtsModel} onChange={(e) => setOpenrouterTtsModel(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="google/gemini-3.1-flash-tts-preview" /><span className="mt-1 block text-xs text-muted">{t('settings.openrouterTtsModelHint')}</span></label>
                      <SpeakerPersonaField label={t('settings.openrouterSpeaker1')} placeholder={t('settings.openaiSpeaker1Placeholder')} value={openrouterTtsSpeaker1} onChange={setOpenrouterTtsSpeaker1} voice={openrouterTtsSpeaker1Voice} provider="openrouter" speaker="1" preview={speakerPreview} labels={previewLabels} />
                      <label className="block text-sm text-text">{t('settings.openrouterSpeaker1Voice')}<select value={openrouterTtsSpeaker1Voice} onChange={(e) => setOpenrouterTtsSpeaker1Voice(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="">{t('settings.geminiSpeakerVoiceInherit')}</option>{GEMINI_TTS_VOICES.map((v) => <option key={v} value={v}>{geminiVoiceLabel(v, voiceGenderLabels)}</option>)}</select></label>
                      <SpeakerPersonaField label={t('settings.openrouterSpeaker2')} placeholder={t('settings.openaiSpeaker2Placeholder')} value={openrouterTtsSpeaker2} onChange={setOpenrouterTtsSpeaker2} voice={openrouterTtsSpeaker2Voice} provider="openrouter" speaker="2" preview={speakerPreview} labels={previewLabels} />
                      <label className="block text-sm text-text">{t('settings.openrouterSpeaker2Voice')}<select value={openrouterTtsSpeaker2Voice} onChange={(e) => setOpenrouterTtsSpeaker2Voice(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="">{t('settings.geminiSpeakerVoiceInherit')}</option>{GEMINI_TTS_VOICES.map((v) => <option key={v} value={v}>{geminiVoiceLabel(v, voiceGenderLabels)}</option>)}</select></label>
                    </>
                  ) : null}
                  {visibleFields.tts('audiocpp') ? (
                    <>
                      <div className="sm:col-span-2 mt-2 border-t border-border pt-3">
                        <p className="text-sm font-medium text-text">{t('settings.audiocppSectionTitle')}</p>
                        <p className="mt-1 text-xs text-muted">{t('settings.audiocppSectionHint')}</p>
                      </div>
                      <label className="block text-sm text-text">{t('settings.audiocppMode')}<select value={audiocppTtsMode} onChange={(e) => setAudiocppTtsMode(e.target.value as AudioCppMode)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="auto">{t('settings.audiocppModeAuto')}</option><option value="cli">{t('settings.audiocppModeCli')}</option><option value="server">{t('settings.audiocppModeServer')}</option></select><span className="mt-1 block text-xs text-muted">{t('settings.audiocppModeHint')}</span></label>
                      <label className="block text-sm text-text">{t('settings.audiocppBackend')}<select value={audiocppTtsBackend} onChange={(e) => setAudiocppTtsBackend(e.target.value as AudioCppBackendSetting)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"><option value="auto">{t('settings.audiocppBackendAuto')}</option><option value="cpu">CPU</option><option value="cuda">CUDA（NVIDIA GPU）</option><option value="hip">HIP／ROCm（AMD GPU）</option><option value="vulkan">Vulkan</option><option value="metal">Metal（Apple）</option><option value="best">{t('settings.audiocppBackendBest')}</option></select><span className="mt-1 block text-xs text-muted">{t('settings.audiocppBackendHint')}</span></label>
                      <AudioCppModelField
                        label={t('settings.audiocppModel')}
                        value={audiocppTtsModel}
                        onPick={({ model, family }) => {
                          setAudiocppTtsModel(model);
                          // An installed model knows its own family; setting one without the other
                          // would configure a family to load a different family's package.
                          if (family) setAudiocppTtsFamily(family);
                        }}
                        labels={{
                          custom: t('settings.audiocppModelCustom'),
                          customPlaceholder: '/models/pocket-tts',
                          hint: t('settings.audiocppModelHint'),
                          loading: t('settings.audiocppModelLoading'),
                          none: t('settings.audiocppModelNone'),
                        }}
                      />
                      <label className="block text-sm text-text">{t('settings.audiocppFamily')}
                        <select
                          value={audioCppFamilyOf(audiocppTtsFamily)?.id ?? ''}
                          onChange={(e) => {
                            const picked = AUDIOCPP_FAMILIES.find((f) => f.id === e.target.value);
                            setAudiocppTtsFamily(picked?.id ?? '');
                            // The model path belongs to the family — the packages live in different
                            // places — so switching families without it leaves one family loading
                            // the other's file, which fails on the first segment. The new path is
                            // built under the same models/ directory the current one uses (see
                            // audioCppModelPathForFamily); a path to somewhere unknown is left alone.
                            if (!picked) return;
                            const next = audioCppModelPathForFamily({ family: picked.id, currentModel: audiocppTtsModel, binPath: audiocppTtsBin });
                            if (next) setAudiocppTtsModel(next);
                          }}
                          className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"
                        >
                          {AUDIOCPP_FAMILIES.map((f) => (
                            <option key={f.id} value={f.id}>{f.label}</option>
                          ))}
                          <option value="">{t('settings.audiocppFamilyOther')}</option>
                        </select>
                        {audioCppFamilyOf(audiocppTtsFamily) ? null : (
                          <input value={audiocppTtsFamily} onChange={(e) => setAudiocppTtsFamily(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="pocket_tts" />
                        )}
                        <span className="mt-1 block text-xs text-muted">{t('settings.audiocppFamilyHint')}</span>
                      </label>
                      <label className="block text-sm text-text">{t('settings.audiocppBin')}<input value={audiocppTtsBin} onChange={(e) => setAudiocppTtsBin(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="audiocpp_cli" /><span className="mt-1 block text-xs text-muted">{t('settings.audiocppBinHint')}</span></label>
                      <label className="block text-sm text-text sm:col-span-2">{t('settings.audiocppBaseUrl')}<input value={audiocppTtsBaseUrl} onChange={(e) => setAudiocppTtsBaseUrl(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="http://127.0.0.1:8080/v1" /><span className="mt-1 block text-xs text-muted">{t('settings.audiocppBaseUrlHint')}</span></label>
                      <SpeakerPersonaField label={t('settings.audiocppSpeaker1')} placeholder={t('settings.audiocppSpeakerPersonaPlaceholder')} value={audiocppTtsSpeaker1} onChange={setAudiocppTtsSpeaker1} voice={audiocppTtsSpeaker1Voice} provider="audiocpp" speaker="1" preview={speakerPreview} labels={previewLabels} />
                      <AudioCppVoiceField label={t('settings.audiocppSpeaker1Voice')} value={audiocppTtsSpeaker1Voice} onChange={setAudiocppTtsSpeaker1Voice} persona={audiocppTtsSpeaker1} family={audiocppTtsFamily} labels={audiocppVoiceLabels} />
                      <SpeakerPersonaField label={t('settings.audiocppSpeaker2')} placeholder={t('settings.audiocppSpeakerPersonaPlaceholder')} value={audiocppTtsSpeaker2} onChange={setAudiocppTtsSpeaker2} voice={audiocppTtsSpeaker2Voice} provider="audiocpp" speaker="2" preview={speakerPreview} labels={previewLabels} />
                      <AudioCppVoiceField label={t('settings.audiocppSpeaker2Voice')} value={audiocppTtsSpeaker2Voice} onChange={setAudiocppTtsSpeaker2Voice} persona={audiocppTtsSpeaker2} family={audiocppTtsFamily} labels={audiocppVoiceLabels} />
                    </>
                  ) : null}
                </div>
                <div className="flex justify-end"><button type="button" onClick={() => void onSave()} disabled={saving} className="rounded-md bg-text px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">{saving ? t('settings.saving') : t('settings.save')}</button></div>
              </div>
            ) : null}

            {activeCategoryInfo.id === 'sync' ? (
              <div className="space-y-4 rounded-xl border border-border bg-surface/40 p-4">
                <div>
                  <h2 className="mb-1 text-base font-semibold text-text">{t('settings.githubSync')}</h2>
                  <p className="mb-3 text-sm text-muted">{t('settings.githubSyncHint')}</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm text-text sm:col-span-2">GITHUB_REPO_URL<input value={githubRepoUrl} onChange={(e) => setGithubRepoUrl(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="https://github.com/your-name/your-repo.git" /></label>
                  <label className="block text-sm text-text sm:col-span-2">GITHUB_TOKEN<input type="password" value={githubToken} onChange={(e) => setGithubToken(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="ghp_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" /></label>
                </div>
                <div className="flex justify-end"><button type="button" onClick={() => void onSave()} disabled={saving} className="rounded-md bg-text px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">{saving ? t('settings.saving') : t('settings.save')}</button></div>
              </div>
            ) : null}

            {activeCategoryInfo.id === 'admin' && isAdmin ? (
              <div className="space-y-4 rounded-xl border border-border bg-surface/40 p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <label className="block text-sm text-text sm:col-span-2"><span className="inline-flex items-center gap-2"><input type="checkbox" checked={googleAuthEnabled} onChange={(e) => setGoogleAuthEnabled(e.target.checked)} />{t('settings.googleAuthEnabled')}</span></label>
                  {googleAuthEnabled ? <>
                    <label className="block text-sm text-text sm:col-span-2">GOOGLE_CLIENT_ID<input value={googleClientId} onChange={(e) => setGoogleClientId(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="xxxxxxxxxx-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx.apps.googleusercontent.com" /></label>
                    <label className="block text-sm text-text sm:col-span-2">GOOGLE_CLIENT_SECRET<input type="password" value={googleClientSecret} onChange={(e) => setGoogleClientSecret(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="GOCSPX-..." /></label>
                    <label className="block text-sm text-text sm:col-span-2">GOOGLE_REDIRECT_URI<input value={googleRedirectUri} onChange={(e) => setGoogleRedirectUri(e.target.value)} className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder="https://your-domain.example/api/auth/google/callback" /></label>
                  </> : null}
                  <div className="sm:col-span-2 rounded-lg border border-border bg-bg/60 p-3">
                    <div className="mb-2 text-sm font-medium text-text">{t('settings.adminTransfer')}</div>
                    <div className="mb-2 text-xs text-muted">{t('settings.currentAdmins')}<span className="font-mono text-text">{adminAccountIds.join(', ') || accountId}</span></div>
                    <div className="flex flex-col gap-2 sm:flex-row"><input value={adminTransferAccountId} onChange={(e) => setAdminTransferAccountId(e.target.value)} className="min-w-0 flex-1 rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder={t('settings.adminTransferPlaceholder')} /><button type="button" onClick={() => void onTransferAdmin()} disabled={adminTransferBusy || !adminTransferAccountId.trim()} className="rounded-md border border-border px-4 py-2 text-sm text-text hover:bg-border disabled:opacity-50">{adminTransferBusy ? t('settings.saving') : t('settings.adminTransferButton')}</button></div>
                  </div>
                  <div className="sm:col-span-2 rounded-lg border border-rose-500/30 bg-rose-950/20 p-3">
                    <div className="mb-1 text-sm font-medium text-danger">{t('settings.accountDeleteTitle')}</div>
                    <p className="mb-3 text-xs text-danger/80">{t('settings.accountDeleteHint')}</p>
                    <div className="grid gap-2 sm:grid-cols-2">
                      <label className="block text-xs text-text">
                        {t('settings.accountDeleteTarget')}
                        <input value={adminDeleteAccountId} onChange={(e) => setAdminDeleteAccountId(e.target.value)} className="mt-1 w-full rounded-md border border-rose-500/40 bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder={t('settings.accountDeletePlaceholder')} />
                      </label>
                      <label className="block text-xs text-text">
                        {t('settings.accountDeleteConfirmLabel')}
                        <input value={adminDeleteConfirm} onChange={(e) => setAdminDeleteConfirm(e.target.value)} className="mt-1 w-full rounded-md border border-rose-500/40 bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted" placeholder={adminDeleteAccountId.trim() || t('settings.accountDeleteConfirmPlaceholder')} />
                      </label>
                    </div>
                    <button type="button" onClick={() => void onDeleteAccount()} disabled={adminDeleteBusy || !adminDeleteAccountId.trim() || adminDeleteConfirm.trim() !== adminDeleteAccountId.trim()} className="mt-3 rounded-md bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500 disabled:opacity-50">
                      {adminDeleteBusy ? t('settings.accountDeleting') : t('settings.accountDeleteButton')}
                    </button>
                  </div>
                </div>
                <div className="flex justify-end"><button type="button" onClick={() => void onSave()} disabled={saving} className="rounded-md bg-text px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">{saving ? t('settings.saving') : t('settings.save')}</button></div>
                <div className="rounded-lg border border-border bg-bg/60 p-3">
                  <div className="mb-1 text-sm font-medium text-text">{t('settings.clearThumbnailCache')}</div>
                  <p className="mb-2 text-xs text-muted">{t('settings.clearThumbnailCacheHint')}</p>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void onClearThumbnailCache()}
                      disabled={thumbnailCacheBusy}
                      className="rounded-md border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-sm text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {thumbnailCacheBusy ? t('settings.clearThumbnailCacheClearing') : t('settings.clearThumbnailCacheButton')}
                    </button>
                    {thumbnailCacheMsg ? <span className="text-xs text-emerald-300">{thumbnailCacheMsg}</span> : null}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-bg/60 p-3">
                  <div className="mb-1 text-sm font-medium text-text">{t('settings.clearArtifactCache')}</div>
                  <p className="mb-2 text-xs text-muted">{t('settings.clearArtifactCacheHint')}</p>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={() => void onClearArtifactCache()}
                      disabled={artifactCacheBusy}
                      className="rounded-md border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-sm text-amber-800 dark:text-amber-200 hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {artifactCacheBusy ? t('settings.clearArtifactCacheClearing') : t('settings.clearArtifactCacheButton')}
                    </button>
                    {artifactCacheMsg ? <span className="text-xs text-emerald-300">{artifactCacheMsg}</span> : null}
                  </div>
                </div>
                <div className="rounded-xl border border-border bg-bg/40 p-4">
                  <h2 className="mb-1 text-base font-semibold text-text">{t('settings.slaSettings')}</h2>
                  <p className="mb-3 text-sm text-muted">{t('settings.slaSettingsHint')}</p>
                  {slaLoading ? <p className="text-sm text-muted">{t('settings.loading')}</p> : slaSettings ? <>
                    <p className="mb-3 text-xs text-muted">{t('settings.slaBoundsHint')}：{slaSettings.bounds.min_ms / 1000} - {slaSettings.bounds.max_ms / 1000} {t('settings.slaSecondsUnit')}</p>
                    <h3 className="mb-1 text-sm font-semibold text-text">{t('settings.slaStages')}</h3>
                    <div className="mb-4 overflow-x-auto rounded-md border border-border"><table className="min-w-full divide-y divide-border text-left text-xs"><thead className="bg-surface/70 text-muted"><tr><th className="px-3 py-2">{t('settings.slaColName')}</th><th className="px-3 py-2">{t('settings.slaColDefault')}</th><th className="px-3 py-2">{t('settings.slaColEffective')}</th><th className="px-3 py-2">{t('settings.slaColOverride')}</th><th className="px-3 py-2">{t('settings.slaColUpdatedAt')}</th><th className="px-3 py-2">{t('settings.slaColAction')}</th></tr></thead><tbody className="divide-y divide-border bg-bg/40">{slaSettings.stages.map(renderSlaRow)}</tbody></table></div>
                    <h3 className="mb-1 text-sm font-semibold text-text">{t('settings.slaArtifacts')}</h3>
                    <div className="overflow-x-auto rounded-md border border-border"><table className="min-w-full divide-y divide-border text-left text-xs"><thead className="bg-surface/70 text-muted"><tr><th className="px-3 py-2">{t('settings.slaColName')}</th><th className="px-3 py-2">{t('settings.slaColDefault')}</th><th className="px-3 py-2">{t('settings.slaColEffective')}</th><th className="px-3 py-2">{t('settings.slaColOverride')}</th><th className="px-3 py-2">{t('settings.slaColUpdatedAt')}</th><th className="px-3 py-2">{t('settings.slaColAction')}</th></tr></thead><tbody className="divide-y divide-border bg-bg/40">{slaSettings.artifacts.map(renderSlaRow)}</tbody></table></div>
                  </> : null}
                </div>
              </div>
            ) : null}

            {activeCategoryInfo.id === 'skills' ? (
              <div className="space-y-4 rounded-xl border border-border bg-surface/40 p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-text">{t('settings.skills')}</h2>
                  <Link to="/templates" className="text-xs text-indigo-400 hover:text-indigo-300">{t('templates.browseCta')} →</Link>
                </div>
                <p className="text-xs text-muted">{t('settings.skillsDesc')}</p>
                {skillsLoading ? <div className="text-xs text-muted">{t('settings.loading')}</div> : (
                  <div className="space-y-2">
                    {skills.map((skill) => (
                      <div key={skill.id} className="rounded-lg border border-border bg-bg/60 p-3">
                        {editingSkillId === skill.id ? (
                          <div className="space-y-2">
                            <input type="text" value={editName} onChange={(e) => setEditName(e.target.value)} maxLength={80} className="w-full rounded border border-border bg-surface px-2 py-1.5 text-xs text-text placeholder:text-muted" />
                            <textarea value={editPrompt} onChange={(e) => setEditPrompt(e.target.value)} rows={3} maxLength={2000} className="w-full rounded border border-border bg-surface px-2 py-1.5 text-xs text-text placeholder:text-muted" />
                            <div className="flex items-center gap-2"><select value={editApplyTo} onChange={(e) => setEditApplyTo(e.target.value as 'script' | 'all')} className="rounded border border-border bg-surface px-2 py-1 text-xs text-text"><option value="script">{t('settings.skillApplyToScript')}</option><option value="all">{t('settings.skillApplyToAll')}</option></select><button type="button" disabled={savingSkillId === skill.id || !editName.trim() || !editPrompt.trim()} onClick={() => { setSavingSkillId(skill.id); void updateSkill(skill.id, { name: editName.trim(), prompt: editPrompt.trim(), applyTo: editApplyTo }).then((updated) => { setSkills((prev) => prev.map((s) => s.id === skill.id ? updated : s)); setEditingSkillId(null); }).finally(() => setSavingSkillId(null)); }} className="ml-auto rounded bg-indigo-600 px-2.5 py-1 text-xs font-medium text-white disabled:opacity-50 hover:bg-indigo-500">{savingSkillId === skill.id ? t('settings.saving') : t('settings.skillSave')}</button><button type="button" onClick={() => setEditingSkillId(null)} className="rounded border border-border px-2.5 py-1 text-xs text-muted hover:text-text">{t('settings.skillCancel')}</button></div>
                          </div>
                        ) : (
                          <div className="flex items-start gap-3">
                            <input type="checkbox" checked={skill.enabled} onChange={() => { if (skill.isBuiltIn) { void toggleBuiltInSkill(skill.id).then((res) => { setSkills((prev) => prev.map((s) => s.id === skill.id ? { ...s, enabled: res.enabled } : s)); }); } else { void updateSkill(skill.id, { enabled: !skill.enabled }).then((updated) => { setSkills((prev) => prev.map((s) => s.id === skill.id ? updated : s)); }); } }} className="mt-0.5 h-4 w-4 rounded border-border bg-border accent-indigo-500" />
                            <div className="min-w-0 flex-1"><div className="flex items-center gap-2"><span className="text-sm font-medium text-text">{skill.isBuiltIn ? (t('settings.skillLangZh') === 'zh-TW' ? skill.nameZh ?? skill.name : skill.name) : skill.name}</span>{skill.isBuiltIn && <span className="rounded bg-border px-1.5 py-0.5 text-xs text-muted">{t('settings.skillBuiltIn')}</span>}<span className="rounded bg-border px-1.5 py-0.5 text-xs text-muted">{skill.applyTo}</span></div>{skill.isBuiltIn && skill.descriptionZh && <p className="mt-1 text-xs text-muted">{skill.descriptionZh}</p>}{!skill.isBuiltIn && <p className="mt-1 text-xs text-muted line-clamp-2">{skill.prompt}</p>}</div>
                            {!skill.isBuiltIn && <div className="flex shrink-0 flex-wrap gap-2"><button type="button" onClick={() => { setEditingSkillId(skill.id); setEditName(skill.name); setEditPrompt(skill.prompt); setEditApplyTo(skill.applyTo); }} className="text-xs text-muted hover:text-text">{t('settings.skillEdit')}</button><button type="button" disabled={publishingSkillId === skill.id} onClick={() => { setPublishingSkillId(skill.id); void createTemplate({ name: skill.name, description: '', category: 'general', skill_data: { prompt: skill.prompt, applyTo: skill.applyTo, imageStylePrompt: skill.imageStylePrompt, quizPrompt: skill.quizPrompt, ttsProvider: skill.ttsProvider, ttsVoice: skill.ttsVoice } }).then(() => { setPublishedSkillId(skill.id); setTimeout(() => setPublishedSkillId(null), 2000); }).catch(() => {}).finally(() => setPublishingSkillId(null)); }} className="text-xs text-indigo-400 hover:text-indigo-300 disabled:opacity-50">{publishingSkillId === skill.id ? '…' : publishedSkillId === skill.id ? t('templates.publishDone') : t('settings.publishSkillAsTemplate')}</button><button type="button" onClick={() => { void deleteSkill(skill.id).then(() => { setSkills((prev) => prev.filter((s) => s.id !== skill.id)); }); }} className="text-xs text-red-400 hover:text-red-300">{t('settings.delete')}</button></div>}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
                <div className="space-y-2 rounded-lg border border-border bg-bg/40 p-3">
                  <h3 className="text-xs font-medium text-text">{t('settings.addSkill')}</h3>
                  <input type="text" value={newSkillName} onChange={(e) => setNewSkillName(e.target.value)} placeholder={t('settings.skillNamePlaceholder')} maxLength={80} className="w-full rounded border border-border bg-surface px-2 py-1.5 text-xs text-text placeholder:text-muted" />
                  <textarea value={newSkillPrompt} onChange={(e) => setNewSkillPrompt(e.target.value)} placeholder={t('settings.skillPromptPlaceholder')} rows={3} maxLength={2000} className="w-full rounded border border-border bg-surface px-2 py-1.5 text-xs text-text placeholder:text-muted" />
                  <div className="flex items-center gap-3"><label className="flex items-center gap-1.5 text-xs text-muted">{t('settings.skillApplyTo')}<select value={newSkillApplyTo} onChange={(e) => setNewSkillApplyTo(e.target.value as 'script' | 'all')} className="rounded border border-border bg-surface px-2 py-1 text-xs text-text"><option value="script">{t('settings.skillApplyToScript')}</option><option value="all">{t('settings.skillApplyToAll')}</option></select></label><button type="button" disabled={addingSkill || !newSkillName.trim() || !newSkillPrompt.trim()} onClick={() => { setAddingSkill(true); void createSkill({ name: newSkillName.trim(), prompt: newSkillPrompt.trim(), applyTo: newSkillApplyTo }).then((skill) => { setSkills((prev) => [...prev, skill]); setNewSkillName(''); setNewSkillPrompt(''); }).finally(() => setAddingSkill(false)); }} className="ml-auto rounded-md bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 hover:bg-indigo-500">{addingSkill ? t('settings.saving') : t('settings.addSkillBtn')}</button></div>
                </div>
                {embeddingStats ? (
                  <div className="space-y-1 rounded-lg border border-border bg-bg/40 p-3">
                    <h3 className="text-xs font-medium text-text">{t('settings.embeddingIndex')}</h3>
                    <p className="text-xs text-muted">
                      {t('settings.embeddingIndexStats')
                        .replace('{pages}', String(embeddingStats.indexed_pages))
                        .replace('{pdfs}', String(embeddingStats.indexed_pdfs))}
                    </p>
                    {embeddingStats.total_pages > 0 ? (() => {
                      const pct = progressPercent(embeddingStats.indexed_pages, embeddingStats.total_pages);
                      return (
                        <div className="space-y-1">
                          <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct}%` }} />
                          </div>
                          <p className="text-[11px] text-muted">
                            {t('settings.embeddingIndexCoverage')
                              .replace('{percent}', String(pct))
                              .replace('{indexed}', String(embeddingStats.indexed_pages))
                              .replace('{total}', String(embeddingStats.total_pages))}
                          </p>
                        </div>
                      );
                    })() : null}
                    <p className="text-[11px] text-muted">{t('settings.embeddingIndexHint')}</p>
                  </div>
                ) : null}
              </div>
            ) : null}

            {activeCategoryInfo.id === 'groups' ? (
              <div className="rounded-xl border border-border bg-surface/40 p-4">
                <p className="mb-3 text-xs text-muted">{t('settings.groups.hint')}</p>
                <GroupsManager />
              </div>
            ) : null}
          </section>
        </div>
      </main>
      {savedNotice ? <SettingsSavedDialog message={savedNotice} onClose={closeSavedNotice} /> : null}
    </div>
  );
}
