import type {
  PendingSelection,
  ReviewCard,
  UsageLogEntry,
  UsageSummary,
  UserSettings,
} from '../types';
import { detectBrowserExplainLanguage } from './languages';
import { normalizeCjkAndCompatibility } from './text-normalize';

export const STORAGE_KEYS = {
  SETTINGS: 'leafwit_settings',
  CARDS: 'leafwit_cards',
  PENDING_SELECTION: 'leafwit_pending_selection',
  USAGE_LOG: 'leafwit_usage_log',
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;
const USAGE_RETENTION_DAYS = 30;
const USAGE_MAX_ENTRIES = 1000;

export function getDefaultSettings(): UserSettings {
  return {
    learningLanguage: 'auto',
    explainLanguage: detectBrowserExplainLanguage(),
    learnerLevel: 'intermediate',
    onboardingComplete: false,
    subtitleModeEnabled: true,
    subtitleExplainLanguage: detectBrowserExplainLanguage(),
  };
}

export async function loadSettings(): Promise<UserSettings> {
  const data = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
  const stored = data[STORAGE_KEYS.SETTINGS] as Partial<UserSettings> | undefined;
  return {
    ...getDefaultSettings(),
    ...stored,
  };
}

export async function saveSettings(settings: UserSettings): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: settings });
}

export async function loadCards(): Promise<ReviewCard[]> {
  const data = await chrome.storage.local.get(STORAGE_KEYS.CARDS);
  const stored = data[STORAGE_KEYS.CARDS];
  return Array.isArray(stored) ? (stored as ReviewCard[]) : [];
}

export async function saveCards(cards: ReviewCard[]): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.CARDS]: cards });
}

/**
 * Adds new review cards or updates existing matching cards (same `front` + `cardType`)
 * WITHOUT resetting their spaced-repetition progress (`dueAt`, `intervalDays`, `easeFactor`,
 * `repetitions`, `lapses`).
 */
export async function addCards(
  newCards: Array<
    Omit<
      ReviewCard,
      'id' | 'createdAt' | 'dueAt' | 'intervalDays' | 'easeFactor' | 'repetitions' | 'lapses'
    >
  >
): Promise<ReviewCard[]> {
  const existing = await loadCards();
  const now = Date.now();

  const updatedExisting = [...existing];
  const brandNewCards: ReviewCard[] = [];

  newCards.forEach((item, idx) => {
    const cleanFront = normalizeCjkAndCompatibility(item.front).trim();
    const cleanBack = normalizeCjkAndCompatibility(item.back).trim();
    const cleanMeaning = item.meaning
      ? normalizeCjkAndCompatibility(item.meaning).trim()
      : undefined;
    const cleanGrammar = item.grammarNote
      ? normalizeCjkAndCompatibility(item.grammarNote).trim()
      : undefined;
    const cleanTitle = item.contextTitle
      ? normalizeCjkAndCompatibility(item.contextTitle).trim()
      : undefined;
    const cleanKeyWords = item.keyWords?.map((kw) => ({
      ...kw,
      term: normalizeCjkAndCompatibility(kw.term).trim(),
      reading: normalizeCjkAndCompatibility(kw.reading).trim(),
      meaning: normalizeCjkAndCompatibility(kw.meaning).trim(),
      partOfSpeech: kw.partOfSpeech
        ? normalizeCjkAndCompatibility(kw.partOfSpeech).trim()
        : undefined,
    }));

    const matchIdx = updatedExisting.findIndex(
      (c) => normalizeCjkAndCompatibility(c.front).trim() === cleanFront && c.cardType === item.cardType
    );

    if (matchIdx !== -1) {
      const prev = updatedExisting[matchIdx];
      updatedExisting[matchIdx] = {
        ...prev,
        front: cleanFront,
        back: cleanBack,
        meaning: cleanMeaning ?? prev.meaning,
        keyWords: cleanKeyWords ?? prev.keyWords,
        grammarNote: cleanGrammar ?? prev.grammarNote,
        sourceLanguage: item.sourceLanguage,
        explainLanguage: item.explainLanguage,
        contextTitle: cleanTitle ?? prev.contextTitle,
        contextUrl: item.contextUrl ?? prev.contextUrl,
        videoTimestamp: item.videoTimestamp ?? prev.videoTimestamp,
      };
    } else {
      brandNewCards.push({
        ...item,
        front: cleanFront,
        back: cleanBack,
        meaning: cleanMeaning,
        keyWords: cleanKeyWords,
        grammarNote: cleanGrammar,
        contextTitle: cleanTitle,
        id:
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `card-${now}-${idx}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: now + idx,
        dueAt: now,
        intervalDays: 0,
        easeFactor: 2.5,
        repetitions: 0,
        lapses: 0,
      });
    }
  });

  const merged = [...brandNewCards, ...updatedExisting];
  await saveCards(merged);
  return merged;
}

export async function updateCard(updatedCard: ReviewCard): Promise<ReviewCard[]> {
  const existing = await loadCards();
  const next = existing.map((c) => (c.id === updatedCard.id ? updatedCard : c));
  await saveCards(next);
  return next;
}

export async function deleteCard(cardId: string): Promise<ReviewCard[]> {
  const existing = await loadCards();
  const next = existing.filter((c) => c.id !== cardId);
  await saveCards(next);
  return next;
}

export async function loadPendingSelection(): Promise<PendingSelection | null> {
  const data = await chrome.storage.local.get(STORAGE_KEYS.PENDING_SELECTION);
  return (data[STORAGE_KEYS.PENDING_SELECTION] as PendingSelection | undefined) ?? null;
}

export async function savePendingSelection(selection: PendingSelection | null): Promise<void> {
  if (selection === null) {
    await chrome.storage.local.remove(STORAGE_KEYS.PENDING_SELECTION);
  } else {
    await chrome.storage.local.set({ [STORAGE_KEYS.PENDING_SELECTION]: selection });
  }
}

function sanitizeUsageLog(raw: unknown): UsageLogEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .filter(
      (item) =>
        typeof item.at === 'number' &&
        (item.feature === 'explain' ||
          item.feature === 'subtitle' ||
          item.feature === 'go_deeper' ||
          item.feature === 'study_pack') &&
        (item.source === 'on_device' || item.source === 'in_cloud') &&
        typeof item.chars === 'number'
    )
    .map((item) => ({
      at: item.at as number,
      feature: item.feature as UsageLogEntry['feature'],
      source: item.source as UsageLogEntry['source'],
      chars: Math.max(0, Math.floor(item.chars as number)),
    }));
}

/**
 * Appends a usage count entry (counts & char length only — never text, URL, or page title).
 * Drops entries older than 30 days and caps the log at 1,000 entries.
 */
export async function recordUsage(
  entry: Omit<UsageLogEntry, 'at'> & { at?: number }
): Promise<void> {
  const now = typeof entry.at === 'number' ? entry.at : Date.now();
  const cutoff = now - USAGE_RETENTION_DAYS * DAY_MS;

  const data = await chrome.storage.local.get(STORAGE_KEYS.USAGE_LOG);
  const existing = sanitizeUsageLog(data[STORAGE_KEYS.USAGE_LOG]);

  const cleanEntry: UsageLogEntry = {
    at: now,
    feature: entry.feature,
    source: entry.source,
    chars: Math.max(0, Math.floor(entry.chars)),
  };

  const recent = existing.filter((e) => e.at >= cutoff);
  recent.push(cleanEntry);

  const capped =
    recent.length > USAGE_MAX_ENTRIES
      ? recent.slice(recent.length - USAGE_MAX_ENTRIES)
      : recent;

  await chrome.storage.local.set({ [STORAGE_KEYS.USAGE_LOG]: capped });
}

export async function loadUsageSummary(days = 7): Promise<UsageSummary> {
  const cutoff = Date.now() - days * DAY_MS;
  const data = await chrome.storage.local.get(STORAGE_KEYS.USAGE_LOG);
  const entries = sanitizeUsageLog(data[STORAGE_KEYS.USAGE_LOG]).filter((e) => e.at >= cutoff);

  let onDevice = 0;
  let cloud = 0;
  let charsOnDevice = 0;

  for (const e of entries) {
    if (e.source === 'on_device') {
      onDevice += 1;
      charsOnDevice += e.chars;
    } else {
      cloud += 1;
    }
  }

  return {
    onDevice,
    cloud,
    total: onDevice + cloud,
    charsOnDevice,
  };
}

export async function clearUsageLog(): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.USAGE_LOG]: [] });
}
