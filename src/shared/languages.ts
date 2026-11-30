import { normalizeCjkAndCompatibility } from './text-normalize';

export interface LanguageOption {
  code: string;
  name: string;
  nativeName: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code: 'es', name: 'Spanish', nativeName: 'Español' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
  { code: 'de', name: 'German', nativeName: 'Deutsch' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano' },
  { code: 'ko', name: 'Korean', nativeName: '한국어' },
  { code: 'zh', name: 'Chinese', nativeName: '中文' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά' },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi' },
];

export function getLanguageName(code: string): string {
  if (!code || code === 'auto') return 'Auto-detect';
  const trimmed = code.trim();
  const normalized = trimmed.toLowerCase().split('-')[0];
  const byCode = SUPPORTED_LANGUAGES.find((lang) => lang.code === normalized);
  if (byCode) return byCode.name;
  const lowerFull = trimmed.toLowerCase();
  const byName = SUPPORTED_LANGUAGES.find(
    (lang) =>
      lang.name.toLowerCase() === lowerFull || lang.nativeName.toLowerCase() === lowerFull
  );
  return byName ? byName.name : trimmed;
}

export function detectBrowserExplainLanguage(): string {
  const raw = typeof navigator !== 'undefined' ? navigator.language || 'en' : 'en';
  const base = raw.toLowerCase().split('-')[0];
  const supported = SUPPORTED_LANGUAGES.some((lang) => lang.code === base);
  return supported ? base : 'en';
}

const HIRAGANA_KATAKANA_RE = /[\u3040-\u309F\u30A0-\u30FF\uFF66-\uFF9D]/;
const HANGUL_RE = /[\uAC00-\uD7AF\u1100-\u11FF]/;
const CJK_IDEOGRAPH_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;
const CYRILLIC_RE = /[\u0400-\u04FF]/;
const ARABIC_RE = /[\u0600-\u06FF]/;
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const THAI_RE = /[\u0E00-\u0E7F]/;
const GREEK_RE = /[\u0370-\u03FF]/;
const HEBREW_RE = /[\u0590-\u05FF]/;

// Japanese-specific shinjitai / kokuji / iteration mark vs Simplified-Chinese-specific hanzi
const JAPANESE_KANJI_CLUE_RE =
  /[々込畑働峠枠駅図気発読語聞話会社電車円東京大学日本先生今日明日時間世界言葉勉強]/;
const SIMPLIFIED_CHINESE_CLUE_RE =
  /[这们来个说时会对着过发后里么现没进样开从实无与长机已关业两问并应见产东车爱语选红]/;

interface ChromeLanguageDetectionResult {
  detectedLanguage?: string;
  confidence?: number;
}

interface ChromeLanguageDetectorInstance {
  detect(text: string): Promise<ChromeLanguageDetectionResult[]>;
}

interface ChromeLanguageDetectorStatic {
  availability(): Promise<string>;
  create(): Promise<ChromeLanguageDetectorInstance>;
}

let cachedDetectorPromise: Promise<ChromeLanguageDetectorInstance> | null = null;

function getChromeLanguageDetectorGlobal(): ChromeLanguageDetectorStatic | null {
  const g = globalThis as unknown as { LanguageDetector?: ChromeLanguageDetectorStatic };
  return g.LanguageDetector ?? null;
}

/**
 * Synchronous script & lexical heuristic fallback (used for immediate UI `lang` tags
 * and when Chrome's built-in `LanguageDetector` API is unavailable or not yet downloaded).
 */
export function inferSourceLanguageCode(text: string, configuredLearningLanguage: string): string {
  const sample = text.slice(0, 1200);

  if (HIRAGANA_KATAKANA_RE.test(sample)) return 'ja';
  if (HANGUL_RE.test(sample)) return 'ko';
  if (CJK_IDEOGRAPH_RE.test(sample)) {
    if (configuredLearningLanguage === 'ja') return 'ja';
    if (configuredLearningLanguage === 'zh') return 'zh';
    if (SIMPLIFIED_CHINESE_CLUE_RE.test(sample)) return 'zh';
    if (JAPANESE_KANJI_CLUE_RE.test(sample)) return 'ja';
    return 'zh';
  }
  if (ARABIC_RE.test(sample)) return 'ar';
  if (DEVANAGARI_RE.test(sample)) return 'hi';
  if (THAI_RE.test(sample)) return 'th';
  if (GREEK_RE.test(sample)) return 'el';
  if (HEBREW_RE.test(sample)) return 'he';
  if (CYRILLIC_RE.test(sample)) {
    return /[іїєґІЇЄҐ]/.test(sample) ? 'uk' : 'ru';
  }

  if (configuredLearningLanguage && configuredLearningLanguage !== 'auto') {
    return configuredLearningLanguage.toLowerCase().split('-')[0];
  }

  const scores = scoreLatinLanguages(sample);

  let best = scores[0];
  for (const candidate of scores.slice(1)) {
    if (candidate.hits > best.hits) {
      best = candidate;
    }
  }

  return best.hits > 0 ? best.lang : 'en';
}

interface LanguageScore {
  lang: string;
  hits: number;
}

function scoreLatinLanguages(sample: string): LanguageScore[] {
  const lower = ` ${sample.toLowerCase()} `;
  const countMatches = (re: RegExp) => lower.match(re)?.length ?? 0;

  return [
    {
      lang: 'en',
      hits: countMatches(
        /\b(the|and|is|are|was|were|to|of|in|on|at|for|with|from|by|that|this|not|have|has|will|would|can|all|except|means|used|correct|choose|read|use|best|answer|sentence|word|blank|next|last)\b/g
      ),
    },
    {
      lang: 'es',
      hits:
        countMatches(/[¿¡ñáéíóúü]/g) +
        countMatches(
          /\b(de|del|al|el|la|los|las|un|una|en|con|sobre|pero|porque|esta|está|están|qué|como|cómo|para|por|significa|son|se|usa|indica|opción|lectura|oración|verbo|partícula|más|respuesta|correcta|elige|elija|lee|lea)\b/g
        ),
    },
    {
      lang: 'fr',
      hits:
        countMatches(/[éèêëàâùûôîïçœ]/g) +
        countMatches(
          /\b(de|du|des|le|la|les|un|une|dans|avec|pour|par|sur|est|sont|pas|plus|qui|que|aux|cette|ces|son|ses|signifie|choisissez|lisez|meilleure|réponse|phrase|mot|lecture)\b/g
        ),
    },
    {
      lang: 'de',
      hits:
        countMatches(/[ßäöü]/g) +
        countMatches(
          /\b(der|die|das|den|dem|des|und|nicht|ein|eine|einer|mit|auf|für|von|ist|sind|wird|bedeutet|wählen|richtige|antwort|satz)\b/g
        ),
    },
    {
      lang: 'pt',
      hits:
        countMatches(/[ãõç]/g) * 2 +
        countMatches(
          /\b(não|uma|para|com|você|está|isso|pelos|pelas|opção|correta|frase|significa|são|dos|das|escolha|leia|resposta)\b/g
        ),
    },
    {
      lang: 'it',
      hits:
        countMatches(/[ìò]/g) * 2 +
        countMatches(
          /\b(il|lo|gli|che|non|una|per|con|sono|della|dello|delle|questo|questa|anche|significa|frase|risposta|scegli)\b/g
        ),
    },
  ];
}

const NON_LATIN_SCRIPT_LANGUAGES = new Set([
  'ja',
  'zh',
  'ko',
  'ar',
  'hi',
  'th',
  'ru',
  'uk',
  'el',
  'he',
]);

function stripTargetQuotesForProseCheck(
  prose: string,
  expected: string,
  source: string
): string {
  let cleaned = normalizeCjkAndCompatibility(prose)
    .replace(/\b(?:JLPT|N[1-5]|TOPIK|HSK|CEFR)\b/gi, ' ')
    .trim();
  if (!cleaned) return '';

  if (!NON_LATIN_SCRIPT_LANGUAGES.has(expected) && NON_LATIN_SCRIPT_LANGUAGES.has(source)) {
    const stripped = cleaned
      .replace(/「[^」]*」|『[^』]*』|【[^】]*】/g, ' ')
      .replace(/（[^）]*）/g, ' ')
      .replace(
        /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u0370-\u03FF\u0590-\u05FF]+/g,
        ' '
      )
      .replace(/\s+/g, ' ')
      .trim();

    const latinLetters = stripped.match(/[A-Za-zÀ-ÿ]/g)?.length ?? 0;
    if (latinLetters >= 3) {
      cleaned = stripped;
    }
  }

  return cleaned;
}

/**
 * Detects the dominant prose language of explanations/summaries/titles even when they quote
 * target-language words or exam codes.
 */
export async function detectExplanationProseLanguage(
  prose: string,
  expectedExplainLang: string,
  targetSourceLang: string
): Promise<string> {
  const expected = expectedExplainLang.toLowerCase().split('-')[0] || 'en';
  const source = targetSourceLang.toLowerCase().split('-')[0] || 'en';
  const cleaned = stripTargetQuotesForProseCheck(prose, expected, source);
  if (!cleaned) return expected;
  return detectSourceLanguageCode(cleaned, 'auto');
}

/**
 * Detects language with a confidence flag.
 * For short snippets (like a parenthetical in a flashcard back), uses Chrome's `LanguageDetector`
 * with a strict confidence threshold (`>= 0.6`), or requires clear multi-cue separation; if
 * detection is unavailable or ambiguous, returns `confident: false`.
 */
export async function detectProseLanguageWithConfidence(
  prose: string,
  expectedExplainLang: string,
  targetSourceLang: string,
  options?: { requireDetectorForShort?: boolean }
): Promise<{ lang: string; confident: boolean }> {
  const expected = expectedExplainLang.toLowerCase().split('-')[0] || 'en';
  const source = targetSourceLang.toLowerCase().split('-')[0] || 'en';
  const cleaned = stripTargetQuotesForProseCheck(prose, expected, source);
  if (!cleaned) {
    return { lang: expected, confident: false };
  }

  // Unambiguous non-Latin script check
  if (HIRAGANA_KATAKANA_RE.test(cleaned)) return { lang: 'ja', confident: true };
  if (HANGUL_RE.test(cleaned)) return { lang: 'ko', confident: true };
  if (ARABIC_RE.test(cleaned)) return { lang: 'ar', confident: true };
  if (DEVANAGARI_RE.test(cleaned)) return { lang: 'hi', confident: true };
  if (THAI_RE.test(cleaned)) return { lang: 'th', confident: true };
  if (GREEK_RE.test(cleaned)) return { lang: 'el', confident: true };
  if (HEBREW_RE.test(cleaned)) return { lang: 'he', confident: true };
  if (CYRILLIC_RE.test(cleaned)) {
    return { lang: /[іїєґІЇЄҐ]/.test(cleaned) ? 'uk' : 'ru', confident: true };
  }
  if (CJK_IDEOGRAPH_RE.test(cleaned)) {
    return {
      lang: inferSourceLanguageCode(cleaned, source),
      confident: true,
    };
  }

  // Try Chrome's built-in LanguageDetector API first
  const detectorApi = getChromeLanguageDetectorGlobal();
  if (detectorApi && typeof detectorApi.availability === 'function') {
    try {
      const avail = await detectorApi.availability();
      const hasUserGesture =
        typeof navigator !== 'undefined' && Boolean(navigator.userActivation?.isActive);
      if (
        avail === 'available' ||
        avail === 'readily' ||
        (avail === 'downloadable' && hasUserGesture)
      ) {
        if (!cachedDetectorPromise) {
          cachedDetectorPromise = detectorApi.create().catch((err) => {
            cachedDetectorPromise = null;
            throw err;
          });
        }
        const detector = await cachedDetectorPromise;
        const predictions = await detector.detect(cleaned);
        const top = predictions?.[0];
        if (top?.detectedLanguage && top.detectedLanguage !== 'und') {
          const conf = typeof top.confidence === 'number' ? top.confidence : 0;
          if (conf >= 0.6) {
            return {
              lang: top.detectedLanguage.toLowerCase().split('-')[0],
              confident: true,
            };
          }
          return { lang: expected, confident: false };
        }
      }
    } catch {
      // Fall through when LanguageDetector is unavailable
    }
  }

  if (options?.requireDetectorForShort) {
    // When LanguageDetector is unavailable, only flag short parentheticals if heuristic has >=2 clear hits and 0 expected-language hits
    const scores = scoreLatinLanguages(cleaned);
    const sorted = [...scores].sort((a, b) => b.hits - a.hits);
    const expectedHits = scores.find((s) => s.lang === expected)?.hits ?? 0;
    if (sorted[0].hits >= 2 && sorted[0].hits > sorted[1].hits && expectedHits === 0) {
      return { lang: sorted[0].lang, confident: true };
    }
    return { lang: expected, confident: false };
  }

  const scores = scoreLatinLanguages(cleaned);
  const sorted = [...scores].sort((a, b) => b.hits - a.hits);
  const expectedHits = scores.find((s) => s.lang === expected)?.hits ?? 0;
  if (sorted[0].hits >= 2 && sorted[0].hits > sorted[1].hits && sorted[0].hits > expectedHits) {
    return { lang: sorted[0].lang, confident: true };
  }
  if (expectedHits > 0 && sorted[0].lang === expected) {
    return { lang: expected, confident: true };
  }
  return { lang: expected, confident: false };
}

export interface StudyProseCheckInput {
  title: string;
  summary: string;
  instructions: string[];
  explanations: string[];
  flashcardBacks: string[];
  passageLabels?: string[];
}

export interface StudyProseCheckResult {
  needsRepair: boolean;
  /** Indices of flashcards whose trailing parenthetical in the meaning part was confidently flagged as another language */
  flaggedFlashcardIndices: Set<number>;
}

export function extractFlashcardMeaningSegment(back: string): string {
  const sepMatch = back.match(/[·•—–:]\s*(.+)$/);
  if (sepMatch) {
    return sepMatch[1].trim();
  }
  return back
    .replace(/^[\u3040-\u30FFー\s]+\([A-Za-z\s'-]+\)\s*/, '')
    .trim();
}

/**
 * Generic language-detection check across `title`, `summary`, `instructions`, `explanations`,
 * `flashcardBacks` (including trailing parentheticals), and `passageLabels`.
 */
export async function analyzeStudyProseLanguage(
  fields: StudyProseCheckInput,
  expectedExplainLang: string,
  targetSourceLang: string
): Promise<StudyProseCheckResult> {
  const expected = expectedExplainLang.toLowerCase().split('-')[0] || 'en';
  const source = targetSourceLang.toLowerCase().split('-')[0] || 'en';
  const flaggedFlashcardIndices = new Set<number>();
  let needsRepair = false;

  // 1. Title check
  const titleCheck = await detectProseLanguageWithConfidence(fields.title, expected, source);
  if (titleCheck.confident && titleCheck.lang !== expected) {
    needsRepair = true;
  }

  // 2. Summary check
  if (fields.summary.trim()) {
    const summaryCheck = await detectProseLanguageWithConfidence(fields.summary, expected, source);
    if (summaryCheck.confident && summaryCheck.lang !== expected) {
      needsRepair = true;
    }
  }

  // 3. Instructions check (joined + individual so a single untranslated instruction triggers repair)
  const nonEmptyInstructions = fields.instructions.map((s) => s.trim()).filter(Boolean);
  if (nonEmptyInstructions.length > 0) {
    const joinedInst = await detectProseLanguageWithConfidence(
      nonEmptyInstructions.join(' '),
      expected,
      source
    );
    if (joinedInst.confident && joinedInst.lang !== expected) {
      needsRepair = true;
    } else {
      for (const inst of nonEmptyInstructions) {
        const singleInst = await detectProseLanguageWithConfidence(inst, expected, source);
        if (singleInst.confident && singleInst.lang !== expected) {
          needsRepair = true;
          break;
        }
      }
    }
  }

  // 4. Explanations check (joined + individual)
  const nonEmptyExplanations = fields.explanations.map((s) => s.trim()).filter(Boolean);
  if (nonEmptyExplanations.length > 0) {
    const joinedExp = await detectProseLanguageWithConfidence(
      nonEmptyExplanations.join(' '),
      expected,
      source
    );
    if (joinedExp.confident && joinedExp.lang !== expected) {
      needsRepair = true;
    } else {
      for (const exp of nonEmptyExplanations) {
        const singleExp = await detectProseLanguageWithConfidence(exp, expected, source);
        if (singleExp.confident && singleExp.lang !== expected) {
          needsRepair = true;
          break;
        }
      }
    }
  }

  // 5. Passage labels check
  for (const lbl of fields.passageLabels ?? []) {
    const lblCheck = await detectProseLanguageWithConfidence(lbl, expected, source);
    if (lblCheck.confident && lblCheck.lang !== expected) {
      needsRepair = true;
      break;
    }
  }

  // 6. Flashcard backs check (meaning prose + trailing parenthetical check)
  const meanings: string[] = [];
  for (let i = 0; i < fields.flashcardBacks.length; i++) {
    const back = fields.flashcardBacks[i];
    const meaningSeg = extractFlashcardMeaningSegment(back);
    if (meaningSeg) {
      meanings.push(meaningSeg);
      const trailingParenMatch = meaningSeg.match(/\(([^()]+)\)\s*$/);
      if (trailingParenMatch && trailingParenMatch[1].trim()) {
        const parenCheck = await detectProseLanguageWithConfidence(
          trailingParenMatch[1].trim(),
          expected,
          source,
          { requireDetectorForShort: true }
        );
        if (parenCheck.confident && parenCheck.lang !== expected && parenCheck.lang !== source) {
          flaggedFlashcardIndices.add(i);
          needsRepair = true;
        }
      }
    }
  }

  if (meanings.length > 0) {
    const joinedFc = await detectProseLanguageWithConfidence(
      meanings.join(' '),
      expected,
      source
    );
    if (joinedFc.confident && joinedFc.lang !== expected) {
      needsRepair = true;
    }
  }

  return { needsRepair, flaggedFlashcardIndices };
}

export async function needsStudyLanguageRepair(
  fields: StudyProseCheckInput,
  expectedExplainLang: string,
  targetSourceLang: string
): Promise<boolean> {
  const res = await analyzeStudyProseLanguage(fields, expectedExplainLang, targetSourceLang);
  return res.needsRepair;
}

/**
 * Asynchronous language detection that uses Chrome's built-in `LanguageDetector` API
 * when available (accurately distinguishing kanji-only Japanese like "東京大学" from Chinese,
 * as well as any Latin/world language), with `inferSourceLanguageCode` as a fast fallback.
 */
export async function detectSourceLanguageCode(
  text: string,
  configuredLearningLanguage: string
): Promise<string> {
  const sample = text.trim().slice(0, 1200);
  if (!sample) {
    return configuredLearningLanguage !== 'auto'
      ? configuredLearningLanguage.toLowerCase().split('-')[0]
      : 'en';
  }

  // Unambiguous kana or hangul needs no async model call
  if (HIRAGANA_KATAKANA_RE.test(sample)) return 'ja';
  if (HANGUL_RE.test(sample)) return 'ko';

  // If the user explicitly chose a target learning language (not 'auto'), honor it unless script clearly differs
  if (configuredLearningLanguage && configuredLearningLanguage !== 'auto') {
    const explicit = configuredLearningLanguage.toLowerCase().split('-')[0];
    if (CJK_IDEOGRAPH_RE.test(sample) && (explicit === 'ja' || explicit === 'zh')) {
      return explicit;
    }
  }

  const detectorApi = getChromeLanguageDetectorGlobal();
  if (detectorApi && typeof detectorApi.availability === 'function') {
    try {
      const avail = await detectorApi.availability();
      const hasUserGesture =
        typeof navigator !== 'undefined' && Boolean(navigator.userActivation?.isActive);

      if (avail === 'available' || avail === 'readily' || (avail === 'downloadable' && hasUserGesture)) {
        if (!cachedDetectorPromise) {
          cachedDetectorPromise = detectorApi.create().catch((err) => {
            cachedDetectorPromise = null;
            throw err;
          });
        }
        const detector = await cachedDetectorPromise;
        const predictions = await detector.detect(sample);
        const top = predictions?.[0];
        if (
          top?.detectedLanguage &&
          top.detectedLanguage !== 'und' &&
          (typeof top.confidence !== 'number' || top.confidence >= 0.3)
        ) {
          return top.detectedLanguage.toLowerCase().split('-')[0];
        }
      }
    } catch {
      // Fall through cleanly to heuristic fallback
    }
  }

  return inferSourceLanguageCode(sample, configuredLearningLanguage);
}

export function isJapaneseLanguage(code: string, text?: string): boolean {
  if (code.toLowerCase().startsWith('ja')) return true;
  if (text && (HIRAGANA_KATAKANA_RE.test(text) || CJK_IDEOGRAPH_RE.test(text))) {
    return inferSourceLanguageCode(text, code) === 'ja';
  }
  return false;
}

/**
 * Language-aware token estimator.
 * CJK/Kana/Hangul characters carry ~4-5x more token density per character than English prose.
 */
export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;

  let cjkChars = 0;
  let otherNonAsciiChars = 0;
  let asciiAlphaNum = 0;
  let asciiPunct = 0;

  for (const ch of trimmed) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x7f) {
      if (
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122)
      ) {
        asciiAlphaNum++;
      } else if (code > 32) {
        asciiPunct++;
      }
    } else if (
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xff66 && code <= 0xff9d)
    ) {
      cjkChars++;
    } else {
      otherNonAsciiChars++;
    }
  }

  const asciiWords = trimmed.match(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)*/g)?.length ?? 0;
  const latinTokens = Math.max(asciiWords * 1.3, asciiAlphaNum / 3.8) + asciiPunct * 0.35;
  const cjkTokens = cjkChars * 1.3;
  const nonAsciiTokens = otherNonAsciiChars * 0.8;

  return Math.max(1, Math.ceil(latinTokens + cjkTokens + nonAsciiTokens));
}

/**
 * Safe input token budgets for Gemini Nano on-device sessions:
 * - Short/medium study notes (~2,500 est. tokens) run on-device; larger docs fall back to Cloud.
 */
export const ON_DEVICE_SELECTION_TOKEN_LIMIT = 800;
export const ON_DEVICE_STUDY_DOC_TOKEN_LIMIT = 2500;
export const MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT = 30000;
export const MAX_SELECTION_CHARS = 2400;
