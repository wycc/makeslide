import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  ApiError,
  confirmScript,
  deleteCategory,
  deletePdf,
  duplicatePdf,
  fetchPdfs,
  getAuthStatus,
  importPdfZip,
  isAlreadyProcessingConflict,
  logoutAuth,
  retryFailedPdf,
  startProcessing,
  updatePdfCategory,
  updatePdfTags,
  startBatchExport,
  pollBatchExport,
  batchExportDownloadUrl,
  createCollection,
  type AuthStatus,
} from '../lib/api';
import type { PdfListItem, UploadResponse } from '../types';
import PdfCard from '../components/PdfCard';
import ShareStatusBadges from '../components/ShareStatusBadges';
import PromptModal from '../components/PromptModal';
import UploadButton from '../components/UploadButton';
import GlobalSearchBox from '../components/GlobalSearchBox';
import Menu from '../components/Menu';
import LoginQrDialog from '../components/LoginQrDialog';
import HomeSelectionBar from '../components/HomeSelectionBar';
import { getStoredContentLanguage, normalizeLanguage, useI18n, type AppLanguage } from '../i18n';
import { formatRelativeTime, buildRelativeTimeLabels } from '../lib/relativeTime';
import { useBudgetWarning } from '../hooks/useBudgetWarning';
import { formatAudioDuration } from '../lib/audioDuration';
import { getReviewItems } from '../lib/reviewList';
import { groupItemsByCategory } from '../lib/groupItemsByCategory';
import { roundToTwoDecimals } from '../lib/roundTo';
import { uploadProgressPercent } from '../lib/uploadProgress';
import { promptTargetPageCount } from '../lib/promptTargetPageCount';
import { summarizeHomeStats } from '../lib/homeStats';
import { progressPercent } from '../lib/progressPercent';
import { compareZhHant } from '../lib/compareZhHant';
import { parseTags } from '../lib/parseTags';
import { triggerDownload } from '../lib/download';
import { readJsonArrayFromStorage } from '../lib/storageNumberArray';
import { CATEGORY_FILTER_STORAGE_KEY, categoryForNewItem } from '../lib/activeCategory';
import type { TtsProvider } from '../lib/ttsVoices';
import { getRecentSearches, addRecentSearch, removeRecentSearch, clearRecentSearches } from '../lib/recentSearches';

const POLL_INTERVAL_ACTIVE_MS = 5000;
const POLL_INTERVAL_IDLE_MS = 30000;
const DEFAULT_PROMPT_TTS_PROVIDER = 'gemini' as const;
const DEFAULT_CATEGORY = 'general';
const ADD_CATEGORY_OPTION_VALUE = '__add_category__';
const CUSTOM_CATEGORIES_STORAGE_KEY = 'makeslide.home.customCategories';
const TITLE_FILTER_STORAGE_KEY = 'makeslide.home.titleFilter';
const SORT_MODE_STORAGE_KEY = 'makeslide.home.sortMode';
const FAVORITES_STORAGE_KEY = 'makeslide.favorites';
const VIEW_MODE_STORAGE_KEY = 'makeslide.home.viewMode';

type ViewMode = 'grid' | 'list';


type SortMode = 'title_asc' | 'title_desc' | 'created_desc' | 'updated_desc' | 'page_count_desc' | 'page_count_asc' | 'audio_desc' | 'audio_asc' | 'last_played_desc';

const SORT_MODES: SortMode[] = ['title_asc', 'title_desc', 'created_desc', 'updated_desc', 'page_count_desc', 'page_count_asc', 'audio_desc', 'audio_asc', 'last_played_desc'];

const compareByTitle = (a: PdfListItem, b: PdfListItem) => {
  const titleA = a.title?.trim() || a.id;
  const titleB = b.title?.trim() || b.id;
  return titleA.localeCompare(titleB, 'zh-Hant', { numeric: true, sensitivity: 'base' });
};

const compareByTitleDesc = (a: PdfListItem, b: PdfListItem) => compareByTitle(b, a);

const compareByCreatedAtDesc = (a: PdfListItem, b: PdfListItem) => {
  const timeA = Date.parse(a.created_at);
  const timeB = Date.parse(b.created_at);
  return (Number.isNaN(timeB) ? 0 : timeB) - (Number.isNaN(timeA) ? 0 : timeA);
};

const compareByUpdatedAtDesc = (a: PdfListItem, b: PdfListItem) => {
  const timeA = Date.parse(a.updated_at);
  const timeB = Date.parse(b.updated_at);
  return (Number.isNaN(timeB) ? 0 : timeB) - (Number.isNaN(timeA) ? 0 : timeA);
};

const compareByPageCountDesc = (a: PdfListItem, b: PdfListItem) => {
  const countA = a.page_count ?? 0;
  const countB = b.page_count ?? 0;
  return countB - countA;
};

const compareByPageCountAsc = (a: PdfListItem, b: PdfListItem) => {
  // 缺頁數的項目以 Infinity 排到最後（與 audio_asc 的 null 處理一致）。
  const countA = a.page_count ?? Infinity;
  const countB = b.page_count ?? Infinity;
  return countA - countB;
};

const compareByAudioDurationDesc = (a: PdfListItem, b: PdfListItem) => {
  const durA = a.total_audio_duration_seconds ?? -1;
  const durB = b.total_audio_duration_seconds ?? -1;
  return durB - durA;
};

const compareByAudioDurationAsc = (a: PdfListItem, b: PdfListItem) => {
  const durA = a.total_audio_duration_seconds ?? Infinity;
  const durB = b.total_audio_duration_seconds ?? Infinity;
  return durA - durB;
};

const compareByLastPlayedAtDesc = (a: PdfListItem, b: PdfListItem) => {
  const timeA = a.last_played_at ? Date.parse(a.last_played_at) : 0;
  const timeB = b.last_played_at ? Date.parse(b.last_played_at) : 0;
  return (Number.isNaN(timeB) ? 0 : timeB) - (Number.isNaN(timeA) ? 0 : timeA);
};

/**
 * Whether a deck matches the home search box. `normalizedQuery` must already be
 * trimmed and lower-cased. Matches the title, comma-separated tags, or the
 * description so a deck can be found by any of those. Pure for unit testing.
 */
export const pdfMatchesSearch = (pdf: PdfListItem, normalizedQuery: string): boolean => {
  if (!normalizedQuery) return true;
  const title = (pdf.title?.trim() || '').toLocaleLowerCase();
  const tags = (pdf.tags ?? '').toLocaleLowerCase();
  const description = (pdf.description ?? '').toLocaleLowerCase();
  return title.includes(normalizedQuery)
    || tags.includes(normalizedQuery)
    || description.includes(normalizedQuery);
};

const RECENT_DAYS = 14;
/** 卡片右上角綠點用：這份簡報最近播放過。與「最近的簡報」檢視無關。 */
const isRecentlyPlayed = (pdf: PdfListItem): boolean => {
  if (!pdf.last_played_at) return false;
  const t = Date.parse(pdf.last_played_at);
  if (Number.isNaN(t)) return false;
  return Date.now() - t <= RECENT_DAYS * 24 * 60 * 60 * 1000;
};

/** 「最近的簡報」檢視最多顯示幾份。 */
export const RECENT_VIEW_LIMIT = 50;

/**
 * 「最近的簡報」檢視的內容：**最近生成的** N 份簡報。
 *
 * 原本這裡篩的是「14 天內播放過」，於是清單同時漏掉兩批東西——剛生成但還沒播過的
 * （最該出現在這裡的那些），以及久未播放的舊簡報；名字叫「最近的簡報」卻兩者皆非。
 * 改以 `created_at` 排序取前 N 份：一個只跟生成時間有關、不會因為有沒有播過而變動的
 * 固定大小清單。沒有 `created_at`（或格式壞掉）的排到最後，不會擠掉真的有時間的簡報。
 */
export const selectRecentlyCreated = (
  items: PdfListItem[],
  limit: number = RECENT_VIEW_LIMIT,
): PdfListItem[] => [...items].sort(compareByCreatedAtDesc).slice(0, limit);

export const getComparatorForSortMode = (sortMode: SortMode) => {
  switch (sortMode) {
    case 'created_desc':
      return compareByCreatedAtDesc;
    case 'updated_desc':
      return compareByUpdatedAtDesc;
    case 'page_count_desc':
      return compareByPageCountDesc;
    case 'page_count_asc':
      return compareByPageCountAsc;
    case 'audio_desc':
      return compareByAudioDurationDesc;
    case 'audio_asc':
      return compareByAudioDurationAsc;
    case 'last_played_desc':
      return compareByLastPlayedAtDesc;
    case 'title_desc':
      return compareByTitleDesc;
    case 'title_asc':
    default:
      return compareByTitle;
  }
};

interface PromptTarget {
  id: string;
  title: string | null;
  initialValue: string;
  ttsProvider: TtsProvider;
  pageCount: number | null;
  hasSourceText: boolean;
  hostMode: 'solo' | 'dual';
  /** 上傳時就記在這份簡報上的產生語言；提示詞對話框可以在開始生成前改掉。 */
  contentLanguage: AppLanguage;
}

const readStoredCategoryFilter = () => {
  if (typeof window === 'undefined') return '__all__';
  return window.localStorage.getItem(CATEGORY_FILTER_STORAGE_KEY) || '__all__';
};

const readStoredCustomCategories = (): string[] =>
  readJsonArrayFromStorage(CUSTOM_CATEGORIES_STORAGE_KEY)
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter((value) => Boolean(value));

const readStoredTitleFilter = () => {
  if (typeof window === 'undefined') return '';
  return window.localStorage.getItem(TITLE_FILTER_STORAGE_KEY) || '';
};


const readStoredSortMode = (): SortMode | null => {
  if (typeof window === 'undefined') return null;
  const stored = window.localStorage.getItem(SORT_MODE_STORAGE_KEY);
  return SORT_MODES.includes(stored as SortMode) ? (stored as SortMode) : null;
};

export const getDefaultSortModeForCategory = (categoryFilter: string): SortMode =>
  categoryFilter === '__recent__' ? 'created_desc' : 'title_asc';

export default function HomePage() {
  const { t } = useI18n();
  const relativeTimeLabels = buildRelativeTimeLabels(t);
  const budgetWarning = useBudgetWarning();
  const RECENT_CATEGORY = t('home.recentCategory');
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [items, setItems] = useState<PdfListItem[]>([]);
  const [authStatus, setAuthStatus] = useState<AuthStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [promptTarget, setPromptTarget] = useState<PromptTarget | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>(readStoredCategoryFilter);
  const [customCategories, setCustomCategories] = useState<string[]>(readStoredCustomCategories);
  const [titleFilter, setTitleFilter] = useState<string>(readStoredTitleFilter);
  const [recentSearches, setRecentSearches] = useState<string[]>(getRecentSearches);
  const [searchFocused, setSearchFocused] = useState(false);
  const [explicitSortMode, setExplicitSortMode] = useState<SortMode | null>(readStoredSortMode);
  const [tagFilter, setTagFilter] = useState<Set<string>>(new Set());
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [favorites, setFavorites] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem(FAVORITES_STORAGE_KEY);
      return raw ? new Set(JSON.parse(raw) as string[]) : new Set();
    } catch { return new Set(); }
  });
  const [viewMode, setViewMode] = useState<ViewMode>(() =>
    localStorage.getItem(VIEW_MODE_STORAGE_KEY) === 'list' ? 'list' : 'grid'
  );
  const updateViewMode = (mode: ViewMode) => {
    localStorage.setItem(VIEW_MODE_STORAGE_KEY, mode);
    setViewMode(mode);
  };
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [batchMoving, setBatchMoving] = useState(false);
  const [batchTagging, setBatchTagging] = useState(false);
  const [batchCollecting, setBatchCollecting] = useState(false);

  const toggleSelected = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) { next.delete(id); } else { next.add(id); }
      return next;
    });
  }, []);
  const [continuingPdfId, setContinuingPdfId] = useState<string | null>(null);
  const [loginQrOpen, setLoginQrOpen] = useState(false);
  const [isImportingZip, setIsImportingZip] = useState(false);
  const [zipImportProgress, setZipImportProgress] = useState(0);
  const zipImportInputRef = useRef<HTMLInputElement | null>(null);
  const [batchExportJobId, setBatchExportJobId] = useState<string | null>(null);
  const [batchExportProgress, setBatchExportProgress] = useState(0);
  const [batchExportTotal, setBatchExportTotal] = useState(0);
  const batchExportPollRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const [renamingCategory, setRenamingCategory] = useState<string | null>(null);

  // Category new presentations are filed under: the one currently being browsed.
  // Null while a view filter (__all__ / __recent__) is active — those are not real
  // categories, so the backend default applies.
  const categoryForNewPresentation = categoryForNewItem(categoryFilter);

  const itemCategories = items.reduce<string[]>((categories, pdf) => {
    const category = pdf.category?.trim() || DEFAULT_CATEGORY;
    if (!categories.includes(category)) categories.push(category);
    return categories;
  }, []).sort(compareZhHant);
  const allCategories = Array.from(new Set([...itemCategories, ...customCategories]))
    .sort(compareZhHant);
  const categoryFilteredItems = categoryFilter === '__all__'
    ? items
    : categoryFilter === '__recent__'
      ? selectRecentlyCreated(items)
      : items.filter((pdf) => (pdf.category?.trim() || DEFAULT_CATEGORY) === categoryFilter);
  const allTags = Array.from(new Set(
    items.flatMap((pdf) => parseTags(pdf.tags))
  )).sort((a, b) => compareZhHant(a, b, { numeric: false }));

  const normalizedTitleFilter = titleFilter.trim().toLocaleLowerCase();
  const tagFilteredItems = tagFilter.size > 0
    ? categoryFilteredItems.filter((pdf) => {
        const pdfTags = parseTags(pdf.tags);
        return [...tagFilter].every((t) => pdfTags.includes(t));
      })
    : categoryFilteredItems;
  const favFilteredItems = favoritesOnly
    ? tagFilteredItems.filter((pdf) => favorites.has(pdf.id))
    : tagFilteredItems;
  const filteredItems = normalizedTitleFilter
    ? favFilteredItems.filter((pdf) => pdfMatchesSearch(pdf, normalizedTitleFilter))
    : favFilteredItems;
  const visibleSummary = t('home.resultSummary')
    .replace('{shown}', String(filteredItems.length))
    .replace('{total}', String(categoryFilteredItems.length));
  const sortMode = explicitSortMode ?? getDefaultSortModeForCategory(categoryFilter);
  const sortItems = useCallback((list: PdfListItem[]) => [...list].sort((a, b) => {
    const primary = getComparatorForSortMode(sortMode)(a, b);
    return primary === 0 ? compareByTitle(a, b) : primary;
  }), [sortMode]);
  // 最近檢視刻意不照類別分組——它跨類別取最新的那幾份，拆成一堆類別小標題就看不出
  // 「最新」這條軸線了。排序交給使用者選的 sortMode（預設 created_desc，見
  // getDefaultSortModeForCategory）；原本這裡寫死照播放時間排，等於讓上方的排序選單
  // 在這個檢視裡無聲失效。
  const categoryGroups = categoryFilter === '__recent__'
    ? [{ category: RECENT_CATEGORY, items: sortItems(filteredItems) }]
    : groupItemsByCategory(filteredItems, DEFAULT_CATEGORY, sortItems);

  const usageBarMaxValues = useMemo(() => {
    let maxPlay = 1, maxPages = 1, maxAudio = 1;
    for (const group of categoryGroups) {
      for (const pdf of group.items) {
        if ((pdf.play_count ?? 0) > maxPlay) maxPlay = pdf.play_count ?? 0;
        if ((pdf.page_count ?? 0) > maxPages) maxPages = pdf.page_count ?? 0;
        if ((pdf.total_audio_duration_seconds ?? 0) > maxAudio) maxAudio = pdf.total_audio_duration_seconds ?? 0;
      }
    }
    return { maxPlay, maxPages, maxAudio };
  }, [categoryGroups]);

  // 統計要跟著篩選走：選了某個分類卻仍看到「共 108 份簡報」，那個數字對當下的畫面
  // 沒有任何意義，反而會讓人以為篩選沒生效。用 filteredItems（分類＋標籤＋標題篩選
  // 全部套用後的結果），與上方「顯示 X / Y 份簡報」說的是同一批東西。
  const homeStats = useMemo(() => summarizeHomeStats(filteredItems), [filteredItems]);

  const reviewCount = useMemo(() => getReviewItems().length, []);

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current != null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2500);
  }, []);

  const handleBatchDelete = useCallback(async () => {
    if (selectedIds.size === 0 || batchDeleting) return;
    setBatchDeleting(true);
    const ids = [...selectedIds];
    let failed = 0;
    for (const id of ids) {
      try {
        await deletePdf(id);
        setItems((prev) => prev.filter((p) => p.id !== id));
      } catch { failed++; }
    }
    setSelectedIds(new Set());
    setBatchDeleting(false);
    if (failed > 0) {
      showToast(t('home.batchDeletePartial').replace('{failed}', String(failed)));
    } else {
      showToast(t('home.batchDeleteDone').replace('{count}', String(ids.length)));
    }
  }, [selectedIds, batchDeleting, showToast, t]);

  const handleBatchMoveCategory = useCallback(async (targetCategory: string) => {
    if (selectedIds.size === 0 || batchMoving) return;
    setBatchMoving(true);
    const ids = [...selectedIds];
    let failed = 0;
    for (const id of ids) {
      try {
        await updatePdfCategory(id, targetCategory);
        setItems((prev) => prev.map((p) => p.id === id ? { ...p, category: targetCategory } : p));
      } catch { failed++; }
    }
    setSelectedIds(new Set());
    setBatchMoving(false);
    if (failed > 0) {
      showToast(t('home.batchMoveFailed').replace('{failed}', String(failed)));
    } else {
      showToast(t('home.batchMoveDone').replace('{count}', String(ids.length)).replace('{category}', targetCategory));
    }
  }, [selectedIds, batchMoving, showToast, t]);

  const handleBatchSetTags = useCallback(async (newTag: string) => {
    const tag = newTag.trim();
    if (!tag || selectedIds.size === 0 || batchTagging) return;
    setBatchTagging(true);
    const ids = [...selectedIds];
    let failed = 0;
    for (const id of ids) {
      const current = items.find((p) => p.id === id);
      const existingTags = current?.tags ?? '';
      const tagList = parseTags(existingTags);
      if (!tagList.includes(tag)) tagList.push(tag);
      const next = tagList.join(',');
      try {
        await updatePdfTags(id, next);
        setItems((prev) => prev.map((p) => p.id === id ? { ...p, tags: next } : p));
      } catch { failed++; }
    }
    setBatchTagging(false);
    if (failed > 0) {
      showToast(t('home.batchSetTagsFailed').replace('{failed}', String(failed)));
    } else {
      showToast(t('home.batchSetTagsDone').replace('{count}', String(ids.length)).replace('{tag}', tag));
    }
  }, [selectedIds, batchTagging, items, setItems, showToast, t]);

  const handleBatchCreateCollection = useCallback(async () => {
    if (selectedIds.size === 0 || batchCollecting) return;
    const ids = [...selectedIds];
    setBatchCollecting(true);
    try {
      const result = await createCollection(ids, undefined, categoryForNewPresentation);
      setSelectedIds(new Set());
      showToast(t('home.batchCollectionDone').replace('{count}', String(ids.length)));
      navigate(`/play/${encodeURIComponent(result.id)}`);
    } catch {
      showToast(t('home.batchCollectionFailed'));
    } finally {
      setBatchCollecting(false);
    }
  }, [selectedIds, batchCollecting, categoryForNewPresentation, showToast, navigate, t]);

  const updateCategoryFilter = useCallback((nextFilter: string) => {
    setCategoryFilter(nextFilter);
    window.localStorage.setItem(CATEGORY_FILTER_STORAGE_KEY, nextFilter);
  }, []);

  const updateTitleFilter = useCallback((nextFilter: string) => {
    setTitleFilter(nextFilter);
    window.localStorage.setItem(TITLE_FILTER_STORAGE_KEY, nextFilter);
  }, []);

  const commitSearchTerm = useCallback((term: string) => {
    if (term.trim()) {
      setRecentSearches(addRecentSearch(term));
    }
  }, []);

  const updateSortMode = useCallback((nextSortMode: SortMode) => {
    setExplicitSortMode(nextSortMode);
    window.localStorage.setItem(SORT_MODE_STORAGE_KEY, nextSortMode);
  }, []);

  const clearAllFilters = useCallback(() => {
    updateCategoryFilter('__all__');
    updateTitleFilter('');
    setTagFilter(new Set());
    setExplicitSortMode(null);
    window.localStorage.removeItem(SORT_MODE_STORAGE_KEY);
  }, [updateCategoryFilter, updateTitleFilter]);

  const persistCustomCategories = useCallback((next: string[]) => {
    setCustomCategories(next);
    window.localStorage.setItem(CUSTOM_CATEGORIES_STORAGE_KEY, JSON.stringify(next));
  }, []);

  const handleCategoryFilterSelect = useCallback((value: string) => {
    if (value !== ADD_CATEGORY_OPTION_VALUE) {
      updateCategoryFilter(value);
      return;
    }

    const input = window.prompt(t('home.newCategoryPlaceholder'));
    const category = input?.trim() || '';
    if (!category) return;

    if (allCategories.includes(category)) {
      showToast(t('home.categoryAlreadyExists').replace('{category}', category));
      updateCategoryFilter(category);
      return;
    }

    const next = [...customCategories, category]
      .sort(compareZhHant);
    persistCustomCategories(next);
    updateCategoryFilter(category);
    showToast(t('home.categoryAdded').replace('{category}', category));
  }, [allCategories, customCategories, persistCustomCategories, showToast, t, updateCategoryFilter]);

  const load = useCallback(async (opts: { silent?: boolean } = {}) => {
    if (!opts.silent) setLoading(true);
    try {
      const list = await fetchPdfs();
      setItems(list);
      setError(null);
    } catch (err) {
      const msg =
        err instanceof ApiError
          ? err.message
          : err instanceof Error
            ? err.message
          : t('home.loadFailed');
      setError(msg);
    } finally {
      if (!opts.silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const auth = await getAuthStatus();
        if (alive) setAuthStatus(auth);
      } catch {
        if (alive) setAuthStatus(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Adaptive polling: 5s while any item is still processing, 30s otherwise.
  // `awaiting_prompt` is *not* considered active (server is idle waiting for
  // the user), so we stay on the slow cadence when all outstanding PDFs are
  // blocked on prompt input.
  useEffect(() => {
    const hasActive = items.some(
      (p) => p.status === 'uploaded' || p.status === 'processing',
    );
    const interval = hasActive ? POLL_INTERVAL_ACTIVE_MS : POLL_INTERVAL_IDLE_MS;
    const timer = window.setInterval(() => {
      void load({ silent: true });
    }, interval);
    return () => {
      window.clearInterval(timer);
    };
  }, [items, load]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current != null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleDelete = useCallback(
    async (id: string) => {
      try {
        await deletePdf(id);
        setItems((prev) => prev.filter((p) => p.id !== id));
        showToast(t('home.deleted'));
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t('home.deleteFailed');
        showToast(`${t('home.deleteFailed')}：${msg}`);
      }
    },
    [showToast],
  );

  const handleDuplicate = useCallback(
    async (id: string) => {
      try {
        const copied = await duplicatePdf(id);
        setItems((prev) => [copied, ...prev]);
        showToast(t('home.duplicated'));
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t('home.duplicateFailed');
        showToast(`${t('home.duplicateFailed')}：${msg}`);
      }
    },
    [showToast],
  );

  const handleExport = useCallback(
    async (id: string) => {
      try {
        triggerDownload(`api/pdfs/${encodeURIComponent(id)}/export.zip`, `${id}.zip`);
        showToast(t('home.exported'));
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t('home.exportFailed');
        showToast(`${t('home.exportFailed')}：${msg}`);
      }
    },
    [showToast, t],
  );

  const handleCategoryChange = useCallback(
    async (id: string, category: string) => {
      try {
        const updated = await updatePdfCategory(id, category);
        setItems((prev) => prev.map((p) => (p.id === id ? { ...p, category: updated.category } : p)));
        showToast(t('home.movedToCategory').replace('{category}', updated.category));
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t('home.updateCategoryFailed');
        showToast(`${t('home.updateCategoryFailed')}：${msg}`);
      }
    },
    [showToast],
  );

  const handleTagsEdit = useCallback(
    async (id: string, tags: string) => {
      const result = await updatePdfTags(id, tags);
      setItems((prev) => prev.map((p) => (p.id === id ? { ...p, tags: result.tags } : p)));
    },
    [],
  );

  const handleToggleFavorite = useCallback((id: string) => {
    setFavorites((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      window.localStorage.setItem(FAVORITES_STORAGE_KEY, JSON.stringify([...next]));
      return next;
    });
  }, []);

  const handleImportZipClick = useCallback(() => {
    zipImportInputRef.current?.click();
  }, []);

  const openPromptFor = useCallback((pdf: PdfListItem | UploadResponse) => {
    const title = 'title' in pdf ? pdf.title : null;
    const initial =
      'user_prompt' in pdf && typeof pdf.user_prompt === 'string'
        ? pdf.user_prompt
        : '';
    setPromptTarget({
      id: pdf.id,
      title,
      initialValue: initial,
      ttsProvider:
        'tts_provider' in pdf && pdf.tts_provider
          ? pdf.tts_provider
          : DEFAULT_PROMPT_TTS_PROVIDER,
      pageCount: promptTargetPageCount(pdf),
      hasSourceText: 'has_source_text' in pdf ? Boolean(pdf.has_source_text) : false,
      // Pre-select what was chosen at upload time; the modal can still change it.
      hostMode: 'host_mode' in pdf && pdf.host_mode === 'dual' ? 'dual' : 'solo',
      // 同理，語言也照著上傳時記下的來；舊資料沒有這個欄位，退回目前的系統設定。
      contentLanguage:
        'content_language' in pdf && pdf.content_language
          ? normalizeLanguage(pdf.content_language, getStoredContentLanguage())
          : getStoredContentLanguage(),
    });
  }, []);

  const handleImportZipChange = useCallback(
    async (event: React.ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      setIsImportingZip(true);
      setZipImportProgress(0);
      try {
        const imported = await importPdfZip(file, {
          category: categoryForNewPresentation,
          onProgress: (loaded, total) => {
            if (total > 0) setZipImportProgress(uploadProgressPercent(loaded, total));
          },
        });
        setItems((prev) => [imported, ...prev]);
        openPromptFor(imported);
        showToast(t('home.imported'));
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t('home.importFailed');
        showToast(`${t('home.importFailed')}：${msg}`);
      } finally {
        setIsImportingZip(false);
        setZipImportProgress(0);
      }
    },
    [categoryForNewPresentation, openPromptFor, showToast, t],
  );

  const handleBatchExportAll = useCallback(async () => {
    if (batchExportJobId) return;
    try {
      const { jobId } = await startBatchExport();
      setBatchExportJobId(jobId);
      setBatchExportProgress(0);
      setBatchExportTotal(0);
      batchExportPollRef.current = setInterval(() => {
        void pollBatchExport(jobId).then((res) => {
          setBatchExportProgress(res.progress);
          setBatchExportTotal(res.total);
          if (res.status === 'done') {
            if (batchExportPollRef.current != null) {
              clearInterval(batchExportPollRef.current);
              batchExportPollRef.current = null;
            }
            setBatchExportJobId(null);
            triggerDownload(batchExportDownloadUrl(jobId), 'batch-export.zip');
            showToast(t('home.batchExportDone'));
          } else if (res.status === 'failed') {
            if (batchExportPollRef.current != null) {
              clearInterval(batchExportPollRef.current);
              batchExportPollRef.current = null;
            }
            setBatchExportJobId(null);
            showToast(t('home.batchExportFailed'));
          }
        }).catch(() => {
          if (batchExportPollRef.current != null) {
            clearInterval(batchExportPollRef.current);
            batchExportPollRef.current = null;
          }
          setBatchExportJobId(null);
          showToast(t('home.batchExportFailed'));
        });
      }, 2000);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('home.batchExportFailed');
      showToast(`${t('home.batchExportFailed')}：${msg}`);
    }
  }, [batchExportJobId, showToast, t]);

  const handleDeleteCategory = useCallback(
    async (category: string) => {
      if (category === DEFAULT_CATEGORY) {
        showToast(t('home.defaultCategoryCannotDelete'));
        return;
      }
      const hasProcessingItem = items.some((pdf) => {
        const pdfCategory = pdf.category?.trim() || DEFAULT_CATEGORY;
        return pdfCategory === category && (pdf.status === 'uploaded' || pdf.status === 'processing');
      });
      if (hasProcessingItem) {
        showToast(t('home.categoryHasProcessingItems'));
        return;
      }
      const ok = window.confirm(t('home.confirmDeleteCategory').replace('{category}', category));
      if (!ok) return;
      try {
        const resp = await deleteCategory(category);
        setItems((prev) => prev.map((p) => (p.category === category ? { ...p, category: resp.reassigned_to } : p)));
        setCategoryFilter((prev) => {
          if (prev !== category) return prev;
          window.localStorage.setItem(CATEGORY_FILTER_STORAGE_KEY, '__all__');
          return '__all__';
        });
        showToast(
          t('home.categoryDeletedAndReassigned')
            .replace('{count}', String(resp.affected_count))
            .replace('{category}', resp.reassigned_to),
        );
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t('home.deleteCategoryFailed');
        showToast(`${t('home.deleteCategoryFailed')}：${msg}`);
      }
    },
    [items, showToast],
  );

  const handleRenameCategory = useCallback(
    async (category: string) => {
      if (category === DEFAULT_CATEGORY || category === RECENT_CATEGORY) return;
      const input = window.prompt(t('home.renameCategoryPrompt').replace('{category}', category), category);
      const nextCategory = input?.trim() || '';
      if (!nextCategory || nextCategory === category) return;
      if (allCategories.includes(nextCategory)) {
        showToast(t('home.categoryAlreadyExists').replace('{category}', nextCategory));
        return;
      }

      const affectedItems = items.filter((pdf) => (pdf.category?.trim() || DEFAULT_CATEGORY) === category);
      setRenamingCategory(category);
      try {
        const nextCustomCategories = Array.from(
          new Set([
            ...customCategories.map((value) => (value === category ? nextCategory : value)),
            nextCategory,
          ]),
        ).sort(compareZhHant);
        persistCustomCategories(nextCustomCategories);

        const results = await Promise.allSettled(
          affectedItems.map((pdf) => updatePdfCategory(pdf.id, nextCategory)),
        );
        const updatedItems = results.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
        const failedCount = results.filter((result) => result.status === 'rejected').length;

        setItems((prev) => prev.map((pdf) => {
          const updated = updatedItems.find((item) => item.id === pdf.id);
          if (updated) return { ...pdf, category: updated.category };
          return pdf;
        }));
        setCategoryFilter((prev) => {
          if (prev !== category) return prev;
          window.localStorage.setItem(CATEGORY_FILTER_STORAGE_KEY, nextCategory);
          return nextCategory;
        });

        if (failedCount > 0) {
          showToast(
            t('home.categoryRenamePartialFailed')
              .replace('{category}', nextCategory)
              .replace('{failed}', String(failedCount)),
          );
          await load({ silent: true });
          return;
        }

        showToast(
          t('home.categoryRenamed')
            .replace('{from}', category)
            .replace('{to}', nextCategory)
            .replace('{count}', String(affectedItems.length)),
        );
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t('home.renameCategoryFailed');
        showToast(`${t('home.renameCategoryFailed')}：${msg}`);
        await load({ silent: true });
      } finally {
        setRenamingCategory(null);
      }
    },
    [RECENT_CATEGORY, allCategories, customCategories, items, load, persistCustomCategories, showToast, t],
  );

  useEffect(() => {
    const openPromptId = searchParams.get('openPrompt')?.trim();
    if (!openPromptId) return;
    const target = items.find((p) => p.id === openPromptId);
    if (!target) return;
    openPromptFor(target);
    const next = new URLSearchParams(searchParams);
    next.delete('openPrompt');
    setSearchParams(next, { replace: true });
  }, [items, openPromptFor, searchParams, setSearchParams]);

  const handleUploaded = useCallback(
    (resp: UploadResponse, source?: 'pdf' | 'pptx') => {
      // The upload itself already carries the active category (see UploadButton's
      // `category` prop), so the new item shows up in the right group right away.
      void load({ silent: true });
      // A pptx brings its own pages, so there is no prompt to ask for: the import is already
      // running and the dialog would be asking how to generate a deck that exists.
      if (source === 'pptx') return;
      openPromptFor(resp);
    },
    [load, openPromptFor],
  );

  const handlePromptSubmit = useCallback(
    async (
      prompt: string,
      requireScriptConfirmation: boolean,
      opts: {
        ttsVoice: string;
        ttsSpeed: number;
        scriptMaxCharsPerPage: number;
        tonePrompt?: string;
        hostMode: 'solo' | 'dual';
        contentLanguage: AppLanguage;
        confirmPageCount?: boolean;
      },
    ) => {
      if (!promptTarget) return;
      try {
        await startProcessing(promptTarget.id, prompt, requireScriptConfirmation, opts);
        showToast(prompt ? t('home.promptSubmitted') : t('home.defaultStyleStarted'));
      } catch (err) {
        // A slow/dropped first request can leave the client retrying after the backend
        // already moved the PDF past 'uploaded' (e.g. into 'processing' or 'ready'); the
        // resubmit then hits this 409 even though the original request already succeeded.
        // Treat it as a benign no-op instead of a failure so the user isn't stuck retrying
        // a prompt that was already applied.
        if (isAlreadyProcessingConflict(err)) {
          setPromptTarget(null);
          showToast(t('home.alreadyProcessing'));
          void load({ silent: true });
          return;
        }
        throw err;
      }
      setPromptTarget(null);
      void load({ silent: true });
    },
    [promptTarget, showToast, load],
  );

  const handlePromptClose = useCallback(() => {
    setPromptTarget(null);
  }, []);

  const handleLogout = useCallback(async () => {
    try {
      await logoutAuth();
      setAuthStatus((prev) => (prev ? { ...prev, authenticated: false, user: null } : prev));
      showToast(t('home.logoutSuccess'));
      navigate('/settings', { replace: true });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : t('home.logoutFailed');
      showToast(`${t('home.logoutFailed')}：${msg}`);
    }
  }, [navigate, showToast]);

  const handleCardClick = useCallback(
    (pdf: PdfListItem) => {
      const readOnlyShared = pdf.visibility === 'public';
      if (pdf.status === 'awaiting_prompt') {
        if (readOnlyShared) {
          navigate(`/play/${pdf.id}`);
          return;
        }
        openPromptFor(pdf);
        return;
      }
      if (
        pdf.status === 'uploaded' ||
        pdf.status === 'processing' ||
        pdf.status === 'awaiting_script_confirmation'
      ) {
        navigate(`/play/${pdf.id}`);
        return;
      }
      if (pdf.status !== 'ready') {
        if (pdf.status === 'failed') {
          void (async () => {
            try {
              await retryFailedPdf(pdf.id);
              showToast(t('home.retryQueued'));
              await load({ silent: true });
            } catch (err) {
              const msg = err instanceof ApiError ? err.message : t('home.retryFailed');
              showToast(`${t('home.retryFailed')}：${msg}`);
            }
          })();
          return;
        }
        showToast(t('home.notReadyYet'));
        return;
      }
      navigate(`/play/${pdf.id}`);
    },
    [navigate, openPromptFor, showToast, load],
  );

  const handleContinueGeneration = useCallback(
    async (pdf: PdfListItem) => {
      if (pdf.status !== 'awaiting_script_confirmation') return;
      setContinuingPdfId(pdf.id);
      try {
        await confirmScript(pdf.id);
        showToast(t('home.continueQueued'));
        await load({ silent: true });
      } catch (err) {
        const msg = err instanceof ApiError ? err.message : t('home.continueFailed');
        showToast(`${t('home.continueFailed')}：${msg}`);
      } finally {
        setContinuingPdfId(null);
      }
    },
    [load, showToast, t],
  );

  return (
    <div className="min-h-screen bg-slate-100 text-text dark:bg-bg">
      <header className="border-b border-border bg-surface/40 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-4 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-xl font-semibold tracking-tight">makeslide</h1>
          <GlobalSearchBox />
          <div className="flex flex-col items-end gap-2">
            <div className="flex items-center gap-2">
            <input
              ref={zipImportInputRef}
              type="file"
              accept=".zip,application/zip"
              className="hidden"
              onChange={(event) => void handleImportZipChange(event)}
            />
            <UploadButton onUploaded={handleUploaded} category={categoryForNewPresentation} />
            {/*
              帳號與資料搬運的動作收在一顆選單裡。它們既不高頻，也不是「建立簡報」這條主線的
              一部分；平鋪出來的結果是這一列在 1440px 下就擠到四顆按鈕折行，而「匯出全部 ZIP」
              （會打包整個帳號）看起來和「上傳 PDF」一樣顯眼。
              見 docs/home-toolbar-redesign.md。
            */}
            <Menu
              label={t('home.accountMenu')}
              trigger={<span aria-hidden="true">👤 ▾</span>}
              items={[
                {
                  key: 'settings',
                  icon: '⚙️',
                  label: t('home.apiKeySettings'),
                  onSelect: () => navigate('/settings'),
                },
                {
                  key: 'login-qr',
                  icon: '📱',
                  label: t('home.loginQr'),
                  onSelect: () => setLoginQrOpen(true),
                },
                {
                  key: 'import-zip',
                  icon: '📥',
                  label: t('home.importZip'),
                  disabled: isImportingZip,
                  onSelect: handleImportZipClick,
                  separatorBefore: true,
                },
                {
                  key: 'export-all',
                  icon: '📦',
                  label: batchExportJobId !== null
                    ? t('home.batchExporting').replace('{progress}', String(batchExportProgress)).replace('{total}', String(batchExportTotal))
                    : t('home.batchExportAll'),
                  disabled: batchExportJobId !== null,
                  onSelect: () => void handleBatchExportAll(),
                },
                ...(authStatus?.authenticated
                  ? [{
                      key: 'logout',
                      icon: '🚪',
                      // 帳號在選單裡才說得清楚是「哪個帳號」——原本只能塞進按鈕的 title，
                      // 滑鼠停留才看得到。
                      label: authStatus.user?.email
                        ? `${t('home.logout')}（${authStatus.user.email}）`
                        : t('home.logoutGoogle'),
                      onSelect: () => void handleLogout(),
                      separatorBefore: true,
                    }]
                  : []),
              ]}
            />
            </div>
            {isImportingZip && (
              <div className="w-full max-w-sm rounded-lg border border-indigo-400/40 bg-indigo-500/10 p-2">
                <div className="mb-1 flex items-center justify-between text-xs text-indigo-100">
                  <span>{t('home.importingZip')}</span>
                  <span>{zipImportProgress}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                  <div
                    className="h-full rounded-full bg-indigo-400 transition-all duration-200"
                    style={{ width: `${zipImportProgress}%` }}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={zipImportProgress}
                    aria-label={t('home.importZipProgressAriaLabel')}
                  />
                </div>
              </div>
            )}
            {batchExportJobId !== null && batchExportTotal > 0 && (
              <div className="w-full max-w-sm rounded-lg border border-emerald-400/40 bg-emerald-500/10 p-2">
                <div className="mb-1 flex items-center justify-between text-xs text-emerald-100">
                  <span>{t('home.batchExporting').replace('{progress}', String(batchExportProgress)).replace('{total}', String(batchExportTotal))}</span>
                  <span>{progressPercent(batchExportProgress, batchExportTotal)}%</span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-border">
                  <div
                    className="h-full rounded-full bg-emerald-400 transition-all duration-200"
                    style={{ width: `${progressPercent(batchExportProgress, batchExportTotal)}%` }}
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progressPercent(batchExportProgress, batchExportTotal)}
                    aria-label={t('home.batchExportProgressAriaLabel')}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">
        {budgetWarning?.exceeded ? (
          <div className="mb-4 rounded-md border border-amber-500/50 bg-amber-500/15 px-3 py-2 text-sm text-amber-100">
            {t('budget.exceeded')
              .replace('${cost}', String(roundToTwoDecimals(budgetWarning.costUsd)))
              .replace('${limit}', String(budgetWarning.limitUsd))}
          </div>
        ) : null}
        {!loading && items.length === 0 && !error && (
          <section className="mb-6 rounded-xl border border-border bg-surface/50 p-4">
            <h2 className="text-sm font-semibold text-text">{t('home.firstTimeGuide')}</h2>
            <ol className="mt-2 list-decimal space-y-1 pl-5 text-sm text-text">
              <li>{t('home.step1')}</li>
              <li>{t('home.step2')}</li>
              <li>{t('home.step3')}</li>
              <li>{t('home.step4')}</li>
            </ol>
            <div className="mt-3 flex flex-wrap gap-3 text-xs text-muted">
              <a className="underline underline-offset-2 hover:text-text" href="/docs/error-codes.md" target="_blank" rel="noreferrer">
                {t('home.errorCodeGuide')}
              </a>
              <a className="underline underline-offset-2 hover:text-text" href="/docs/userguide.md" target="_blank" rel="noreferrer">
                {t('home.userGuide')}
              </a>
            </div>
          </section>
        )}

        {loading && items.length === 0 && (
          <p className="text-sm text-muted">{t('home.loading')}</p>
        )}

        {error && (
          <div className="mb-4 rounded-md border border-rose-500/50 bg-rose-500/10 px-3 py-2 text-sm text-danger">
            {error}
          </div>
        )}

        {!loading && items.length === 0 && !error && (
          <div className="rounded-xl border border-dashed border-border bg-surface/40 p-10 text-center">
            <p className="text-text">{t('home.noPdf')}</p>
            <p className="mt-1 text-sm text-muted">{t('home.clickUpload')}</p>
          </div>
        )}

        {items.length > 0 && (
          <section className="mb-6 rounded-xl border border-border bg-surface/50 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <label className="contents">
                <span className="sr-only">{t('home.showCategory')}</span>
                <select
                  value={categoryFilter}
                  onChange={(ev) => handleCategoryFilterSelect(ev.target.value)}
                  className="rounded-md border border-border bg-bg px-3 py-2 text-sm text-text outline-none transition hover:border-primary"
                >
                  <option value="__all__">{t('home.allCategories')}</option>
                  <option value="__recent__">{RECENT_CATEGORY}（{Math.min(items.length, RECENT_VIEW_LIMIT)}）</option>
                  <option value={ADD_CATEGORY_OPTION_VALUE}>{t('home.addCategory')}…</option>
                  {allCategories.map((category) => {
                    const count = items.filter((pdf) => (pdf.category?.trim() || DEFAULT_CATEGORY) === category).length;
                    return <option key={category} value={category}>{category}（{count}）</option>;
                  })}
                </select>
              </label>
              <label className="contents">
                <span className="sr-only">{t('home.filterByTitle')}</span>
                <div className="relative min-w-[12rem] flex-1 sm:max-w-xs">
                  <input
                    type="text"
                    value={titleFilter}
                    onChange={(ev) => updateTitleFilter(ev.target.value)}
                    onFocus={() => setSearchFocused(true)}
                    onBlur={() => { commitSearchTerm(titleFilter); setSearchFocused(false); }}
                    onKeyDown={(e) => { if (e.key === 'Enter') { commitSearchTerm(titleFilter); (e.target as HTMLInputElement).blur(); } }}
                    placeholder={t('home.filterByTitlePlaceholder')}
                    className="w-full rounded-md border border-border bg-bg px-3 py-2 pr-16 text-sm text-text outline-none transition hover:border-primary focus:border-indigo-400"
                  />
                  {titleFilter.length > 0 && (
                    <button
                      type="button"
                      onClick={() => updateTitleFilter('')}
                      className="absolute right-1 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-xs text-muted transition hover:bg-border hover:text-text focus:outline-none focus:ring-1 focus:ring-indigo-400"
                      aria-label={t('home.clearTitleFilter')}
                    >
                      {t('home.clearTitleFilter')}
                    </button>
                  )}
                  {searchFocused && recentSearches.length > 0 && titleFilter.length === 0 && (
                    <ul className="absolute left-0 top-full z-20 mt-1 w-full rounded-md border border-border bg-surface py-1 shadow-lg">
                      <li className="flex items-center justify-between px-3 py-1 text-xs text-muted">
                        <span>{t('home.search.recent')}</span>
                        <button
                          type="button"
                          onMouseDown={(e) => { e.preventDefault(); clearRecentSearches(); setRecentSearches([]); }}
                          className="text-muted hover:text-text"
                        >
                          {t('home.search.clearRecent')}
                        </button>
                      </li>
                      {recentSearches.map((term) => (
                        <li key={term} className="group flex items-center hover:bg-border">
                          <button
                            type="button"
                            onMouseDown={(e) => { e.preventDefault(); updateTitleFilter(term); setSearchFocused(false); }}
                            className="min-w-0 flex-1 truncate px-3 py-1.5 text-left text-sm text-text"
                          >
                            {term}
                          </button>
                          <button
                            type="button"
                            aria-label={t('home.search.removeRecent')}
                            title={t('home.search.removeRecent')}
                            onMouseDown={(e) => { e.preventDefault(); setRecentSearches(removeRecentSearch(term)); }}
                            className="shrink-0 px-2 py-1.5 text-muted hover:text-text"
                          >
                            ✕
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </label>
              <label className="contents">
                <span className="sr-only">{t('home.sortBy')}</span>
                <select
                  value={sortMode}
                  onChange={(ev) => updateSortMode(ev.target.value as SortMode)}
                  className="rounded-md border border-border bg-bg px-3 py-2 text-sm text-text outline-none transition hover:border-primary focus:border-indigo-400"
                >
                  <option value="title_asc">{t('home.sort.titleAsc')}</option>
                  <option value="title_desc">{t('home.sort.titleDesc')}</option>
                  <option value="created_desc">{t('home.sort.createdDesc')}</option>
                  <option value="updated_desc">{t('home.sort.updatedDesc')}</option>
                  <option value="page_count_desc">{t('home.sort.pageCountDesc')}</option>
                  <option value="page_count_asc">{t('home.sort.pageCountAsc')}</option>
                  <option value="audio_desc">{t('home.sort.audioDurationDesc')}</option>
                  <option value="audio_asc">{t('home.sort.audioDurationAsc')}</option>
                  <option value="last_played_desc">{t('home.sort.lastPlayedDesc')}</option>
                </select>
              </label>
              <div className="ml-auto flex items-center gap-1">
                {(categoryFilter !== '__all__' || tagFilter.size > 0 || titleFilter.length > 0 || explicitSortMode !== null) && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="rounded px-2 py-1.5 text-xs text-danger transition hover:bg-border hover:text-danger"
                    title={t('home.clearAllFilters')}
                  >
                    {t('home.clearAllFilters')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => updateViewMode('grid')}
                  className={`rounded p-2 text-sm transition ${viewMode === 'grid' ? 'bg-primary text-bg dark:text-white' : 'text-muted hover:bg-border'}`}
                  title={t('home.viewGrid')}
                  aria-label={t('home.viewGrid')}
                >
                  ⊞
                </button>
                <button
                  type="button"
                  onClick={() => updateViewMode('list')}
                  className={`rounded p-2 text-sm transition ${viewMode === 'list' ? 'bg-primary text-bg dark:text-white' : 'text-muted hover:bg-border'}`}
                  title={t('home.viewList')}
                  aria-label={t('home.viewList')}
                >
                  ☰
                </button>
              </div>
            </div>
            <p className="mt-3 text-xs text-muted" aria-live="polite">
              {visibleSummary}
            </p>
            {/*
              「共 N 份簡報」刻意不再列出：統計改為跟著篩選走之後，它與上一行的
              「顯示 X / Y 份簡報」講的是同一個數字。這裡只留 visibleSummary 沒說的部分。
            */}
            <div className="mt-2 flex flex-wrap gap-3 text-xs text-muted">
              <span>{t('home.stats.totalPages').replace('{n}', String(homeStats.totalPages))}</span>
              <span>·</span>
              <span>{t('home.stats.totalPlays').replace('{n}', String(homeStats.totalPlays))}</span>
              {homeStats.totalAudioMin > 0 && (
                <>
                  <span>·</span>
                  <span>{t('home.stats.totalAudio').replace('{n}', String(homeStats.totalAudioMin))}</span>
                </>
              )}
            </div>
            {reviewCount > 0 && (
              <div className="mt-2 flex items-center gap-2 rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-danger">
                <span>📝</span>
                <span>{t('home.reviewListBanner').replace('{n}', String(reviewCount))}</span>
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setFavoritesOnly((v) => !v)}
                className={`rounded-full border px-3 py-0.5 text-xs transition ${favoritesOnly ? 'border-amber-400 bg-amber-500/20 text-amber-800 dark:text-amber-200' : 'border-border bg-border text-text hover:border-primary'}`}
              >
                {favoritesOnly ? '★' : '☆'} {t('home.filter.favoritesOnly')}{favorites.size > 0 && <span className="ml-1.5 rounded-full bg-amber-500/30 px-1.5 text-[10px] text-amber-800 dark:text-amber-300">{favorites.size}</span>}
              </button>
              {filteredItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const allSelected = filteredItems.every((pdf) => selectedIds.has(pdf.id));
                    setSelectedIds(allSelected ? new Set() : new Set(filteredItems.map((pdf) => pdf.id)));
                  }}
                  className={`rounded-full border px-3 py-0.5 text-xs transition ${
                    filteredItems.every((pdf) => selectedIds.has(pdf.id))
                      ? 'border-violet-400 bg-violet-500/20 text-violet-700 dark:text-violet-200'
                      : 'border-border bg-border text-text hover:border-primary'
                  }`}
                >
                  {filteredItems.every((pdf) => selectedIds.has(pdf.id)) ? t('home.deselectAll') : t('home.selectAll')}
                </button>
              )}
            </div>
            {allTags.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTagFilter(new Set())}
                  className={`rounded-full border px-3 py-0.5 text-xs transition ${tagFilter.size === 0 ? 'border-indigo-400 bg-indigo-500/20 text-indigo-700 dark:text-indigo-200' : 'border-border bg-border text-text hover:border-primary'}`}
                >
                  {t('home.tagAll')}
                </button>
                {allTags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => setTagFilter((prev) => { const next = new Set(prev); next.has(tag) ? next.delete(tag) : next.add(tag); return next; })}
                    className={`rounded-full border px-3 py-0.5 text-xs transition ${tagFilter.has(tag) ? 'border-indigo-400 bg-indigo-500/20 text-indigo-700 dark:text-indigo-200' : 'border-border bg-border text-text hover:border-primary'}`}
                  >
                    {tag}
                  </button>
                ))}
              </div>
            )}
            {/* custom category management UI removed; category creation is only via dropdown option */}
          </section>
        )}

        <HomeSelectionBar
          selectedCount={selectedIds.size}
          categories={allCategories.filter((c: string) => c !== '__recent__')}
          onClear={() => setSelectedIds(new Set())}
          onDelete={() => void handleBatchDelete()}
          onCreateCollection={() => void handleBatchCreateCollection()}
          onMoveCategory={(c) => void handleBatchMoveCategory(c)}
          onSetTags={(tags) => void handleBatchSetTags(tags)}
          deleting={batchDeleting}
          collecting={batchCollecting}
          moving={batchMoving}
          tagging={batchTagging}
        />

        {items.length > 0 && categoryGroups.length === 0 && (
          <div className="rounded-xl border border-dashed border-border bg-surface/40 p-10 text-center">
            <p className="text-text">{t('home.noSlidesInCategory')}</p>
            {(tagFilter.size > 0 || titleFilter.length > 0) && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="mt-3 rounded-md border border-indigo-500/40 px-3 py-1.5 text-xs text-indigo-700 dark:text-indigo-300 transition hover:bg-indigo-500/10"
              >
                {t('home.clearAllFilters')}
              </button>
            )}
            {categoryFilter !== '__all__' &&
              categoryFilter !== '__recent__' &&
              categoryFilter !== DEFAULT_CATEGORY && (
                <button
                  type="button"
                  onClick={() => void handleDeleteCategory(categoryFilter)}
                  className="mt-4 rounded-md border border-rose-500/40 px-3 py-1.5 text-xs text-danger transition hover:bg-rose-500/10"
                >
                  {t('home.deleteCategory')}
                </button>
              )}
          </div>
        )}

        {categoryGroups.length > 0 && (
          <div className="space-y-8">
            {categoryGroups.map((group) => (
              <section key={group.category} aria-labelledby={`category-${group.category}`}>
                <div className="mb-3 flex flex-wrap items-center gap-3">
                  <h2 id={`category-${group.category}`} className="text-lg font-semibold text-text">
                    {group.category}
                  </h2>
                  <span className="rounded-full border border-border px-2 py-0.5 text-xs text-muted">
                    {t('home.slideCount').replace('{count}', String(group.items.length))}
                  </span>
                  {group.category !== DEFAULT_CATEGORY && group.category !== RECENT_CATEGORY && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleRenameCategory(group.category)}
                        disabled={renamingCategory === group.category}
                        className="rounded-md border border-indigo-500/40 px-2 py-1 text-xs text-indigo-700 dark:text-indigo-200 transition hover:bg-indigo-500/10 disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {renamingCategory === group.category ? t('home.renamingCategory') : t('home.renameCategory')}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteCategory(group.category)}
                        className="rounded-md border border-rose-500/40 px-2 py-1 text-xs text-danger transition hover:bg-rose-500/10"
                      >
                        {t('home.deleteCategory')}
                      </button>
                    </>
                  )}
                </div>
                {viewMode === 'list' ? (
                  <div className="flex flex-col divide-y divide-border rounded-lg border border-border">
                    {group.items.map((pdf) => (
                      <div
                        key={pdf.id}
                        className="flex cursor-pointer items-center gap-3 px-4 py-3 transition hover:bg-border/50 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-indigo-500"
                        role="button"
                        tabIndex={0}
                        onClick={() => handleCardClick(pdf)}
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); handleCardClick(pdf); } }}
                      >
                        <input
                          type="checkbox"
                          checked={selectedIds.has(pdf.id)}
                          onChange={(e) => { e.stopPropagation(); toggleSelected(pdf.id); }}
                          onClick={(e) => e.stopPropagation()}
                          className="h-4 w-4 shrink-0 cursor-pointer accent-indigo-500"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="flex items-center gap-1.5 truncate text-sm font-medium text-text">
                            {isRecentlyPlayed(pdf) && (
                              <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-400" title={t('home.recentlyPlayedBadge')} />
                            )}
                            {pdf.title ?? pdf.id}
                          </p>
                          <p className="text-xs text-muted">
                            {t('home.listPages').replace('{count}', String(pdf.page_count))} · {pdf.category ?? t('home.listUncategorized')}
                            {pdf.total_audio_duration_seconds != null && pdf.total_audio_duration_seconds > 0 && (
                              <span className="ml-2">{formatAudioDuration(pdf.total_audio_duration_seconds)}</span>
                            )}
                            {(pdf.play_count ?? 0) > 0 && (
                              <span className="ml-2 text-sky-400/70">{t('home.listPlayCount').replace('{count}', String(pdf.play_count ?? 0))}</span>
                            )}
                            {pdf.last_played_at && (
                              <span className="ml-2 text-muted">
                                {t('home.listLastPlayed').replace('{time}', formatRelativeTime(pdf.last_played_at, relativeTimeLabels))}
                              </span>
                            )}
                            {pdf.description?.trim() && (
                              <span className="ml-2 truncate text-muted" title={pdf.description}>— {pdf.description}</span>
                            )}
                            {pdf.updated_at && (
                              <span className="ml-2 text-muted">{formatRelativeTime(pdf.updated_at, relativeTimeLabels)}</span>
                            )}
                          </p>
                          <ShareStatusBadges pdf={pdf} showWhenPrivate className="mt-1" />
                          {(pdf.tags ?? '').trim() && (
                            <div className="mt-1 flex flex-wrap gap-1">
                              {parseTags(pdf.tags).map((tag) => (
                                <button
                                  key={tag}
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); setTagFilter((prev) => { const next = new Set(prev); next.has(tag) ? next.delete(tag) : next.add(tag); return next; }); }}
                                  className={`rounded-full border px-2 py-0.5 text-[10px] transition active:scale-95 ${tagFilter.has(tag) ? 'border-indigo-400 bg-indigo-500/30 text-indigo-700 dark:text-indigo-200' : 'border-indigo-500/40 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 hover:border-indigo-400 hover:bg-indigo-500/25'}`}
                                >
                                  {tag}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                        {/* Mini usage bar chart */}
                        <div className="hidden shrink-0 flex-col gap-0.5 sm:flex" style={{ width: 80 }}>
                          {[
                            { value: pdf.play_count ?? 0, max: usageBarMaxValues.maxPlay, color: 'bg-sky-500', label: `▶ ${pdf.play_count ?? 0}` },
                            { value: pdf.page_count ?? 0, max: usageBarMaxValues.maxPages, color: 'bg-emerald-500', label: `📄 ${pdf.page_count ?? 0}` },
                            { value: pdf.total_audio_duration_seconds ?? 0, max: usageBarMaxValues.maxAudio, color: 'bg-amber-500', label: `🎵 ${Math.round((pdf.total_audio_duration_seconds ?? 0) / 60)}m` },
                          ].map(({ value, max, color, label }) => (
                            <div key={label} className="group/bar relative h-1.5 w-full rounded-full bg-primary" title={label}>
                              <div
                                className={`h-full rounded-full ${color} opacity-70`}
                                style={{ width: `${progressPercent(value, max)}%` }}
                              />
                              <span className="pointer-events-none absolute -top-5 left-0 hidden whitespace-nowrap rounded bg-surface px-1 py-0.5 text-[10px] text-text shadow group-hover/bar:block">
                                {label}
                              </span>
                            </div>
                          ))}
                        </div>
                        <button
                          type="button"
                          className={`shrink-0 rounded p-1 transition ${favorites.has(pdf.id) ? 'text-amber-400 hover:text-amber-800 dark:text-amber-300' : 'text-muted hover:bg-primary hover:text-amber-400'}`}
                          onClick={(e) => { e.stopPropagation(); handleToggleFavorite(pdf.id); }}
                          aria-label={favorites.has(pdf.id) ? t('card.unfavorite') : t('card.favorite')}
                        >
                          {favorites.has(pdf.id) ? '★' : '☆'}
                        </button>
                        <button
                          type="button"
                          className="shrink-0 rounded p-1 text-muted transition hover:bg-primary hover:text-danger"
                          onClick={(e) => { e.stopPropagation(); void handleDelete(pdf.id); }}
                          aria-label={t('card.delete')}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4">
                    {group.items.map((pdf) => (
                      <div key={pdf.id} className="group/sel relative">
                        <input
                          type="checkbox"
                          checked={selectedIds.has(pdf.id)}
                          onChange={() => toggleSelected(pdf.id)}
                          className="absolute left-2 top-2 z-10 h-4 w-4 cursor-pointer accent-indigo-500 opacity-0 transition group-hover/sel:opacity-100 data-[checked=true]:opacity-100"
                          data-checked={selectedIds.has(pdf.id)}
                          onClick={(e) => e.stopPropagation()}
                        />
                        <PdfCard
                          pdf={pdf}
                          categories={allCategories}
                          onDelete={handleDelete}
                          onDuplicate={handleDuplicate}
                          onExport={handleExport}
                          onCategoryChange={handleCategoryChange}
                          onTagsEdit={authStatus?.user?.sub === pdf.owner_sub ? handleTagsEdit : undefined}
                          onContinue={handleContinueGeneration}
                          continuing={continuingPdfId === pdf.id}
                          onClick={handleCardClick}
                          currentUserSub={authStatus?.user?.sub ?? null}
                          isFavorited={favorites.has(pdf.id)}
                          onToggleFavorite={handleToggleFavorite}
                          onTagFilter={(tag) => setTagFilter((prev) => { const next = new Set(prev); next.has(tag) ? next.delete(tag) : next.add(tag); return next; })}
                          activeTagFilters={tagFilter}
                        />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            ))}
          </div>
        )}
      </main>

      {toast && (
        <div className="fixed bottom-6 left-1/2 z-50 -translate-x-1/2 rounded-full bg-border px-4 py-2 text-sm text-text shadow-lg ring-1 ring-slate-700">
          {toast}
        </div>
      )}

      {promptTarget && (
        <PromptModal
          pdfTitle={promptTarget.title}
          initialValue={promptTarget.initialValue}
          ttsProvider={promptTarget.ttsProvider}
          hostMode={promptTarget.hostMode}
          contentLanguage={promptTarget.contentLanguage}
          showSplitConfirmation={promptTarget.hasSourceText}
          pageCount={promptTarget.pageCount}
          onSubmit={handlePromptSubmit}
          onClose={handlePromptClose}
        />
      )}
      {loginQrOpen && <LoginQrDialog onClose={() => setLoginQrOpen(false)} />}
    </div>
  );
}
