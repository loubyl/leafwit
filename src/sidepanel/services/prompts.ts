import { Schema } from 'firebase/ai';
import { getLanguageName, isJapaneseLanguage } from '../../shared/languages';
import { normalizeCjkAndCompatibility } from '../../shared/text-normalize';
import type {
  DocumentStructure,
  ExplainResult,
  GeneratedFlashcard,
  GoDeeperMode,
  GoDeeperResult,
  KeyWordItem,
  QuizPassage,
  QuizQuestion,
  StudyPackResult,
  UserSettings,
} from '../../types';
import { extractFirstHeadingLine, humanizeDocumentSlug } from './document-parser';
import type { ParsedPassage, ParsedQuizDocument } from './quiz-parser';

/**
 * Standard JSON Schemas for on-device `promptOptions.responseConstraint`
 */
export const EXPLAIN_JSON_CONSTRAINT = {
  type: 'object',
  required: ['sourceLanguage', 'translation', 'meaning', 'keyWords', 'grammarNote'],
  additionalProperties: false,
  properties: {
    sourceLanguage: { type: 'string' },
    translation: { type: 'string' },
    meaning: { type: 'string' },
    keyWords: {
      type: 'array',
      items: {
        type: 'object',
        required: ['term', 'reading', 'meaning'],
        additionalProperties: false,
        properties: {
          term: { type: 'string' },
          reading: { type: 'string' },
          meaning: { type: 'string' },
          partOfSpeech: { type: 'string' },
        },
      },
    },
    grammarNote: { type: 'string' },
  },
} as const;

export const QUIZ_ENRICHMENT_WITH_KEY_JSON_CONSTRAINT = {
  type: 'object',
  required: ['title', 'summary', 'flashcards', 'passages', 'questions'],
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    flashcards: {
      type: 'array',
      items: {
        type: 'object',
        required: ['front', 'back'],
        additionalProperties: false,
        properties: {
          front: { type: 'string' },
          back: { type: 'string' },
          hint: { type: 'string' },
        },
      },
    },
    passages: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'label'],
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
        },
      },
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['number', 'instructionTranslated', 'explanation'],
        additionalProperties: false,
        properties: {
          number: { type: 'integer' },
          instructionTranslated: { type: 'string' },
          explanation: { type: 'string' },
        },
      },
    },
  },
} as const;

export const QUIZ_ENRICHMENT_NO_KEY_JSON_CONSTRAINT = {
  type: 'object',
  required: ['title', 'summary', 'flashcards', 'passages', 'questions'],
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    flashcards: {
      type: 'array',
      items: {
        type: 'object',
        required: ['front', 'back'],
        additionalProperties: false,
        properties: {
          front: { type: 'string' },
          back: { type: 'string' },
          hint: { type: 'string' },
        },
      },
    },
    passages: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'label'],
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
        },
      },
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['number', 'instructionTranslated', 'correctOption', 'explanation'],
        additionalProperties: false,
        properties: {
          number: { type: 'integer' },
          instructionTranslated: { type: 'string' },
          correctOption: { type: 'string' },
          explanation: { type: 'string' },
        },
      },
    },
  },
} as const;

export const NOTES_STUDY_PACK_JSON_CONSTRAINT = {
  type: 'object',
  required: ['title', 'summary', 'flashcards', 'quiz'],
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    flashcards: {
      type: 'array',
      items: {
        type: 'object',
        required: ['front', 'back'],
        additionalProperties: false,
        properties: {
          front: { type: 'string' },
          back: { type: 'string' },
          hint: { type: 'string' },
        },
      },
    },
    quiz: {
      type: 'array',
      items: {
        type: 'object',
        required: ['instruction', 'stem', 'options', 'correctIndex', 'explanation'],
        additionalProperties: false,
        properties: {
          instruction: { type: 'string' },
          stem: { type: 'string' },
          options: {
            type: 'array',
            items: { type: 'string' },
          },
          correctIndex: { type: 'integer' },
          explanation: { type: 'string' },
        },
      },
    },
  },
} as const;

export const STUDY_LANGUAGE_REPAIR_JSON_CONSTRAINT = {
  type: 'object',
  required: ['title', 'summary', 'flashcards', 'passages', 'questions'],
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    summary: { type: 'string' },
    flashcards: {
      type: 'array',
      items: {
        type: 'object',
        required: ['back'],
        additionalProperties: false,
        properties: {
          back: { type: 'string' },
          hint: { type: 'string' },
        },
      },
    },
    passages: {
      type: 'array',
      items: {
        type: 'object',
        required: ['id', 'label'],
        additionalProperties: false,
        properties: {
          id: { type: 'string' },
          label: { type: 'string' },
        },
      },
    },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        required: ['instruction', 'explanation'],
        additionalProperties: false,
        properties: {
          instruction: { type: 'string' },
          explanation: { type: 'string' },
        },
      },
    },
  },
} as const;

/**
 * Firebase AI Logic `Schema` definitions for cloud `generationConfig.responseSchema`
 */
export const EXPLAIN_CLOUD_SCHEMA = Schema.object({
  properties: {
    sourceLanguage: Schema.string({
      description: 'Detected BCP-47 language code of the selected text (e.g. ja, en, es).',
    }),
    translation: Schema.string({
      description: 'Natural translation of the full selected sentence in the explanation language.',
    }),
    meaning: Schema.string({
      description: 'Concise 1-2 sentence explanation of the overall meaning, tone, or context.',
    }),
    keyWords: Schema.array({
      items: Schema.object({
        properties: {
          term: Schema.string({ description: 'Key word or phrase from the sentence.' }),
          reading: Schema.string({
            description:
              'Reading/pronunciation: for Japanese include hiragana and romaji like "たべる (taberu)"; empty string if redundant.',
          }),
          meaning: Schema.string({ description: 'Meaning in the explanation language.' }),
          partOfSpeech: Schema.string({ description: 'Short part of speech label.' }),
        },
        optionalProperties: ['partOfSpeech'],
      }),
    }),
    grammarNote: Schema.string({
      description: 'Clear, friendly grammar note tailored to the learner level.',
    }),
  },
});

export const GO_DEEPER_CLOUD_SCHEMA = Schema.object({
  properties: {
    title: Schema.string({ description: 'Short heading for the deep dive.' }),
    explanation: Schema.string({
      description: 'Detailed explanation of grammar structures, nuances, or rewrite choices.',
    }),
    rewrittenText: Schema.string({
      description: 'Rewritten text in the target learning language when mode is rewrite.',
    }),
    rewrittenTranslation: Schema.string({
      description:
        'Translation of the rewritten text in the explanation language when mode is rewrite.',
    }),
    tips: Schema.array({
      items: Schema.string({ description: 'Actionable takeaway or example sentence.' }),
    }),
  },
  optionalProperties: ['rewrittenText', 'rewrittenTranslation'],
});

const FLASHCARD_CLOUD_ITEM_SCHEMA = Schema.object({
  properties: {
    front: Schema.string({
      description:
        'Tested word, kanji, or grammar pattern in the target language (use kanji when the source has it).',
    }),
    back: Schema.string({
      description:
        'Reading + romanization (when helpful) + meaning strictly in the explanation language ONLY (no English glosses unless the explanation language is English), formatted as "<reading> (<romanization>) · <meaning>".',
    }),
    hint: Schema.string({
      description: 'Optional short memory cue written strictly in the explanation language.',
    }),
  },
  optionalProperties: ['hint'],
});

const PASSAGE_LABEL_CLOUD_ITEM_SCHEMA = Schema.object({
  properties: {
    id: Schema.string({ description: 'Passage ID from the input JSON.' }),
    label: Schema.string({
      description:
        'Passage label translated into the explanation language formatted as "<passage type> · <questions range>".',
    }),
  },
});

export const QUIZ_ENRICHMENT_WITH_KEY_CLOUD_SCHEMA = Schema.object({
  properties: {
    title: Schema.string({
      description:
        'Short topic title written strictly in the explanation language (all words must be in the explanation language except exam level codes like JLPT N5).',
    }),
    summary: Schema.string({
      description:
        'Concise 1-2 sentence summary in the explanation language describing ONLY what grammar/vocabulary/reading skills are practiced (never talk about the document, package, or tool).',
    }),
    flashcards: Schema.array({ items: FLASHCARD_CLOUD_ITEM_SCHEMA }),
    passages: Schema.array({ items: PASSAGE_LABEL_CLOUD_ITEM_SCHEMA }),
    questions: Schema.array({
      items: Schema.object({
        properties: {
          number: Schema.integer({ description: 'Question number matching input.' }),
          instructionTranslated: Schema.string({
            description: 'Question instruction translated strictly into the explanation language.',
          }),
          explanation: Schema.string({
            description:
              'Concise 1-2 sentence explanation in the explanation language (translate/adapt keyExplanation when present, mentioning the reading/particle/form tested).',
          }),
        },
      }),
    }),
  },
});

export const QUIZ_ENRICHMENT_NO_KEY_CLOUD_SCHEMA = Schema.object({
  properties: {
    title: Schema.string({
      description: 'Short topic title written strictly in the explanation language.',
    }),
    summary: Schema.string({
      description:
        'Concise summary in the explanation language describing ONLY what skills/topics are practiced.',
    }),
    flashcards: Schema.array({ items: FLASHCARD_CLOUD_ITEM_SCHEMA }),
    passages: Schema.array({ items: PASSAGE_LABEL_CLOUD_ITEM_SCHEMA }),
    questions: Schema.array({
      items: Schema.object({
        properties: {
          number: Schema.integer({ description: 'Question number matching input.' }),
          instructionTranslated: Schema.string({
            description: 'Question instruction translated strictly into the explanation language.',
          }),
          correctOption: Schema.string({
            description: 'Exact text of the single correct option from the question options.',
          }),
          explanation: Schema.string({
            description:
              'Concise 1-2 sentence explanation in the explanation language explaining why the correct option is right.',
          }),
        },
      }),
    }),
  },
});

export const NOTES_STUDY_PACK_CLOUD_SCHEMA = Schema.object({
  properties: {
    title: Schema.string({
      description: 'Short topic title written strictly in the explanation language.',
    }),
    summary: Schema.string({
      description:
        'Concise summary in the explanation language describing ONLY what topics/skills are practiced.',
    }),
    flashcards: Schema.array({ items: FLASHCARD_CLOUD_ITEM_SCHEMA }),
    quiz: Schema.array({
      items: Schema.object({
        properties: {
          instruction: Schema.string({
            description:
              'Short question instruction written strictly in the explanation language (never leak the answer).',
          }),
          stem: Schema.string({
            description:
              'Non-empty target-language sentence (with ____ blank if fill-in-the-blank) or target-language term being tested. NEVER leak the answer or its reading.',
          }),
          options: Schema.array({
            items: Schema.string({
              description: 'Plausible option in the target language (same type as the answer).',
            }),
          }),
          correctIndex: Schema.integer({
            description: '0-based index (0 to options.length - 1) of the correct option.',
          }),
          explanation: Schema.string({
            description:
              'Concise 1-2 sentence explanation written strictly in the explanation language.',
          }),
        },
      }),
    }),
  },
});

export const STUDY_LANGUAGE_REPAIR_CLOUD_SCHEMA = Schema.object({
  properties: {
    title: Schema.string({
      description: 'Title translated strictly into the explanation language (no foreign words).',
    }),
    summary: Schema.string({
      description:
        'Summary translated strictly into the explanation language describing only what is practiced.',
    }),
    flashcards: Schema.array({
      items: Schema.object({
        properties: {
          back: Schema.string({
            description:
              'Flashcard back with reading + romaji + meaning strictly in the explanation language ONLY (remove any English glosses unless the explanation language is English).',
          }),
          hint: Schema.string({
            description: 'Optional hint in the explanation language.',
          }),
        },
        optionalProperties: ['hint'],
      }),
    }),
    passages: Schema.array({ items: PASSAGE_LABEL_CLOUD_ITEM_SCHEMA }),
    questions: Schema.array({
      items: Schema.object({
        properties: {
          instruction: Schema.string({
            description: 'Question instruction translated strictly into the explanation language.',
          }),
          explanation: Schema.string({
            description:
              'Explanation translated strictly into the explanation language while keeping quoted target-language words intact.',
          }),
        },
      }),
    }),
  },
});

export function buildExplainPrompt(
  text: string,
  inferredSourceLang: string,
  settings: UserSettings
): string {
  const sourceName =
    settings.learningLanguage === 'auto'
      ? `${getLanguageName(inferredSourceLang)} (auto-detected)`
      : getLanguageName(inferredSourceLang);
  const explainName = getLanguageName(settings.explainLanguage);
  const japaneseHint = isJapaneseLanguage(inferredSourceLang, text)
    ? 'Because the text is Japanese, every item in keyWords MUST include both hiragana and romaji in "reading", e.g. "たべる (taberu)".'
    : 'Include pronunciation/reading in "reading" only when helpful (e.g. pinyin, romaji, or tricky reading), otherwise use "".';

  return [
    `You are Leafwit, a calm and accurate language tutor.`,
    `Learner level: ${settings.learnerLevel}.`,
    `Source language: ${sourceName} (code: ${inferredSourceLang}).`,
    `Explain in: ${explainName} (code: ${settings.explainLanguage}).`,
    `Write "translation", "meaning", each keyWord "meaning", and "grammarNote" strictly in ${explainName}.`,
    japaneseHint,
    `Extract 3 to 6 of the most useful key words/expressions from the sentence.`,
    `Keep "grammarNote" concise, clear, and suited for a ${settings.learnerLevel} learner.`,
    `Return valid JSON only.`,
    ``,
    `Selected text:`,
    `"""`,
    text.trim(),
    `"""`,
  ].join('\n');
}

export function buildGoDeeperPrompt(
  text: string,
  mode: GoDeeperMode,
  inferredSourceLang: string,
  settings: UserSettings
): string {
  const sourceName = getLanguageName(inferredSourceLang);
  const explainName = getLanguageName(settings.explainLanguage);

  if (mode === 'rewrite') {
    return [
      `You are Leafwit, an expert language coach.`,
      `Rewrite the following ${sourceName} passage so it fits a ${settings.learnerLevel.toUpperCase()} learner of ${sourceName}, preserving the core meaning while adjusting vocabulary and sentence complexity appropriately.`,
      isJapaneseLanguage(inferredSourceLang, text) && settings.learnerLevel === 'beginner'
        ? `For a beginner Japanese learner, prefer polite/masu forms and include helpful furigana in parentheses for difficult kanji.`
        : ``,
      `Write "title", "explanation" (explaining how you adapted it), "rewrittenTranslation", and "tips" in ${explainName}.`,
      `Write "rewrittenText" in ${sourceName}.`,
      `Include 2 to 3 short learning tips or pattern examples in "tips".`,
      `Return valid JSON only.`,
      ``,
      `Original passage:`,
      `"""`,
      text.trim(),
      `"""`,
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    `You are Leafwit, an expert linguist and patient language tutor.`,
    `Provide a deep grammar and nuance breakdown of the following ${sourceName} text for a ${settings.learnerLevel} learner.`,
    `Explain all explanations, clause structure, register/politeness, idioms, and "tips" in ${explainName}.`,
    isJapaneseLanguage(inferredSourceLang, text)
      ? `Include hiragana and romaji readings whenever referencing Japanese words or particles.`
      : ``,
    `Leave "rewrittenText" and "rewrittenTranslation" omitted or empty.`,
    `Include 2 to 4 concrete example sentences or memory tips in "tips".`,
    `Return valid JSON only.`,
    ``,
    `Selected text:`,
    `"""`,
    text.trim(),
    `"""`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Section 2: Compact prompt for parsed quiz documents (`structure.kind === 'quiz'`).
 * Stems, options, and answer-key `correctIndex` stay in code; the model ONLY performs language work.
 */
export function buildQuizEnrichmentPrompt(
  parsedQuiz: ParsedQuizDocument,
  docTitle: string,
  sourceLangCode: string,
  settings: UserSettings
): string {
  const explainName = getLanguageName(settings.explainLanguage);
  const targetLangName = getLanguageName(sourceLangCode);
  const cappedQuestions = parsedQuiz.questions.slice(0, 15);
  const isJa = isJapaneseLanguage(sourceLangCode);

  const languageRule = `Write title, summary, flashcard backs, hints, passage labels, question instructions and explanations in ${explainName} ONLY. Keep ${targetLangName} words, kanji and sentences in ${targetLangName}.`;

  const compactInput = {
    topicHint: docTitle || undefined,
    passages: parsedQuiz.passages.map((p) => ({
      id: p.id,
      questions: `${p.startQuestion}–${p.endQuestion}`,
      text: p.text,
    })),
    questions: cappedQuestions.map((q) => ({
      number: q.number,
      instruction: q.instruction,
      stem: q.stem,
      options: q.options,
      ...(parsedQuiz.hasAnswerKey && typeof q.correctIndex === 'number'
        ? { correctOption: q.options[q.correctIndex] }
        : {}),
      ...(q.keyExplanation ? { keyExplanation: q.keyExplanation } : {}),
    })),
  };

  return [
    languageRule,
    ``,
    `You are Leafwit, preparing language-learning text fields in ${explainName} for a ${targetLangName} quiz (${cappedQuestions.length} questions, learner level: ${settings.learnerLevel}).`,
    `Code already holds every question stem and option; DO NOT output stems or options.`,
    ``,
    `Return JSON with:`,
    `1. "title": short topic title written strictly in ${explainName} (every word must be in ${explainName} except exam level codes; never leave untranslated English words unless ${explainName} is English).`,
    `2. "summary": 1–2 sentences in ${explainName} listing ONLY the ${targetLangName} grammar, vocabulary, or comprehension skills practiced across these ${cappedQuestions.length} questions. NEVER write meta-sentences about the document, package, or tool.`,
    `3. "flashcards": 5 to 10 items created from the tested words and grammar patterns:`,
    `   - "front": "<tested word or pattern in ${targetLangName}>" (use kanji when the source or keyExplanation has it).`,
    isJa
      ? `   - "back": "<hiragana> (<romaji>) · <meaning in ${explainName} ONLY>" (never add English translations in parentheses unless ${explainName} is English).`
      : `   - "back": "<pronunciation if helpful> · <meaning in ${explainName} ONLY>" (never add English unless ${explainName} is English).`,
    `4. "passages": for each input passage, return { "id", "label" } in ${explainName} formatted as "<passage type in ${explainName}> · <questions range in ${explainName}>".`,
    parsedQuiz.hasAnswerKey
      ? `5. "questions": for EVERY input question (all ${cappedQuestions.length}, matching "number"), return:`
      : `5. "questions": for EVERY input question (all ${cappedQuestions.length}, matching "number"), return "correctOption" (exact winning option text from options) plus:`,
    `   - "instructionTranslated": translate the question's "instruction" into ${explainName} (if empty, write a short natural instruction in ${explainName}).`,
    `   - "explanation": 1–2 clear sentences in ${explainName} based on "keyExplanation" when present (translate and adapt into ${explainName} — never copy English unless ${explainName} is English — and mention the specific reading, particle, or form tested), otherwise explain why the correct option is right.`,
    ``,
    `INPUT QUIZ JSON:`,
    JSON.stringify(compactInput),
    ``,
    languageRule,
    `Return valid JSON only.`,
  ].join('\n');
}

/**
 * Section 2: Prompt for general study notes (`structure.kind === 'notes'`).
 */
export function buildNotesStudyPackPrompt(
  structure: DocumentStructure,
  docTitle: string,
  sourceLangCode: string,
  settings: UserSettings
): string {
  const explainName = getLanguageName(settings.explainLanguage);
  const targetLangName = getLanguageName(sourceLangCode);
  const isJa = isJapaneseLanguage(sourceLangCode, structure.questionsText);

  const languageRule = `Write title, summary, flashcard backs, hints, question instructions and explanations in ${explainName} ONLY. Keep ${targetLangName} words, sentences and options in ${targetLangName}.`;

  return [
    languageRule,
    ``,
    `You are Leafwit, a private study assistant for a ${settings.learnerLevel} learner of ${targetLangName}.`,
    `Topic hint: ${docTitle || 'Study notes'}`,
    `From the notes below, generate:`,
    `1. "title": short topic title strictly in ${explainName}.`,
    `2. "summary": 1–2 sentences in ${explainName} describing ONLY the ${targetLangName} grammar, vocabulary, or concepts practiced (no sentences about the document or tool).`,
    `3. "flashcards": 5 to 8 flashcards:`,
    `   - "front": "<tested word or grammar pattern in ${targetLangName}>".`,
    isJa
      ? `   - "back": "<hiragana> (<romaji>) · <meaning in ${explainName} ONLY>".`
      : `   - "back": "<meaning/explanation in ${explainName} ONLY>".`,
    `4. "quiz": 5 to 8 multiple-choice questions (4 options each):`,
    `   - "instruction": short instruction in ${explainName}.`,
    `   - "stem": REQUIRED non-empty ${targetLangName} sentence (use ____ for blanks) or ${targetLangName} term being tested. NEVER put the correct option or its reading/translation in "stem" or "instruction".`,
    `   - "options": 4 plausible ${targetLangName} options of the exact same type (all particles, all readings, all kanji, or all verb forms). Never use "all of the above".`,
    `   - "correctIndex": 0-based index (0..3) of the correct option.`,
    `   - "explanation": 1–2 sentences in ${explainName} explaining why the answer is right.`,
    ``,
    `=== NOTES ===`,
    structure.questionsText,
    ``,
    languageRule,
    `Return valid JSON only.`,
  ].join('\n');
}

export function buildStudyLanguageRepairPrompt(
  pack: Omit<StudyPackResult, 'route' | 'estimatedTokens'>,
  explainLangCode: string,
  targetLangCode: string
): string {
  const explainName = getLanguageName(explainLangCode);
  const targetLangName = getLanguageName(targetLangCode);
  const isJa = isJapaneseLanguage(targetLangCode);
  const languageRule = `Write title, summary, flashcard backs, hints, passage labels, question instructions and explanations in ${explainName} ONLY. Keep ${targetLangName} words and readings in ${targetLangName}.`;

  const payload = {
    title: pack.title,
    summary: pack.summary,
    flashcards: pack.flashcards.map((fc) => ({
      front: fc.front,
      back: fc.back,
      ...(fc.hint ? { hint: fc.hint } : {}),
    })),
    passages: (pack.passages ?? []).map((p) => ({
      id: p.id,
      label: p.label,
    })),
    questions: pack.quiz.map((q) => ({
      instruction: q.instruction,
      explanation: q.explanation,
    })),
  };

  return [
    languageRule,
    ``,
    `Some fields in the JSON below are missing or contain words in another language instead of ${explainName}.`,
    isJa
      ? `Rewrite "title", "summary", each flashcard "back" (if empty or in another language, provide "<hiragana> (<romaji>) · <meaning in ${explainName} ONLY>" for its "front", removing any foreign glosses), each passage "label", and each question "instruction" and "explanation" strictly in ${explainName}.`
      : `Rewrite "title", "summary", each flashcard "back" (if empty or in another language, provide the meaning in ${explainName} ONLY for its "front"), each passage "label", and each question "instruction" and "explanation" strictly in ${explainName}.`,
    `Keep array lengths and order identical. Describe only what is practiced in "summary".`,
    ``,
    JSON.stringify(payload),
    ``,
    languageRule,
    `Return valid JSON only.`,
  ].join('\n');
}

/**
 * Resilient JSON parser fallback in case a model wraps JSON in markdown fences
 * or emits minor trailing commas.
 */
export function safeParseJsonObject(raw: string): Record<string, unknown> {
  const trimmed = normalizeCjkAndCompatibility(raw).trim();

  try {
    const direct = JSON.parse(trimmed);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Continue to cleanup extraction
  }

  const fenceStripped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsedFence = JSON.parse(fenceStripped);
    if (parsedFence && typeof parsedFence === 'object' && !Array.isArray(parsedFence)) {
      return parsedFence as Record<string, unknown>;
    }
  } catch {
    // Extract first balanced {...} substring
  }

  const firstBrace = fenceStripped.indexOf('{');
  const lastBrace = fenceStripped.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const candidate = fenceStripped
      .slice(firstBrace, lastBrace + 1)
      .replace(/,\s*([}\]])/g, '$1');
    const extracted = JSON.parse(candidate);
    if (extracted && typeof extracted === 'object' && !Array.isArray(extracted)) {
      return extracted as Record<string, unknown>;
    }
  }

  throw new Error('Could not parse structured AI response as JSON.');
}

function normalizeTextField(val: unknown): string {
  return normalizeCjkAndCompatibility(String(val ?? '').replace(/\\n/g, '\n')).trim();
}

export function normalizeExplainPayload(
  raw: string,
  fallbackLang: string
): Omit<ExplainResult, 'route'> {
  const obj = safeParseJsonObject(raw);
  const rawWords = Array.isArray(obj.keyWords) ? obj.keyWords : [];

  const keyWords: KeyWordItem[] = rawWords
    .filter((w): w is Record<string, unknown> => Boolean(w && typeof w === 'object'))
    .map((w) => ({
      term: normalizeTextField(w.term),
      reading: normalizeTextField(w.reading),
      meaning: normalizeTextField(w.meaning),
      partOfSpeech: w.partOfSpeech ? normalizeTextField(w.partOfSpeech) : undefined,
    }))
    .filter((w) => w.term && w.meaning);

  return {
    sourceLanguage: String(obj.sourceLanguage || fallbackLang).trim() || fallbackLang,
    translation: normalizeTextField(obj.translation),
    meaning: normalizeTextField(obj.meaning),
    keyWords,
    grammarNote: normalizeTextField(obj.grammarNote),
  };
}

export function normalizeGoDeeperPayload(
  raw: string,
  mode: GoDeeperMode
): Omit<GoDeeperResult, 'route'> {
  const obj = safeParseJsonObject(raw);
  const tips = Array.isArray(obj.tips)
    ? obj.tips.map((t) => normalizeTextField(t)).filter(Boolean)
    : [];

  return {
    mode,
    title: normalizeTextField(
      obj.title || (mode === 'rewrite' ? 'Level-Adapted Rewrite' : 'Grammar Deep Dive')
    ),
    explanation: normalizeTextField(obj.explanation),
    rewrittenText: obj.rewrittenText ? normalizeTextField(obj.rewrittenText) : undefined,
    rewrittenTranslation: obj.rewrittenTranslation
      ? normalizeTextField(obj.rewrittenTranslation)
      : undefined,
    tips,
  };
}

const KANA_DIGRAPHS: Record<string, string> = {
  きゃ: 'kya', きゅ: 'kyu', きょ: 'kyo',
  しゃ: 'sha', しゅ: 'shu', しょ: 'sho',
  ちゃ: 'cha', ちゅ: 'chu', ちょ: 'cho',
  にゃ: 'nya', にゅ: 'nyu', にょ: 'nyo',
  ひゃ: 'hya', ひゅ: 'hyu', ひょ: 'hyo',
  みゃ: 'mya', みゅ: 'myu', みょ: 'myo',
  りゃ: 'rya', りゅ: 'ryu', りょ: 'ryo',
  ぎゃ: 'gya', ぎゅ: 'gyu', ぎょ: 'gyo',
  じゃ: 'ja', じゅ: 'ju', じょ: 'jo',
  びゃ: 'bya', びゅ: 'byu', びょ: 'byo',
  ぴゃ: 'pya', ぴゅ: 'pyu', ぴょ: 'pyo',
};

const KANA_MONOGRAPHS: Record<string, string> = {
  あ: 'a', い: 'i', う: 'u', え: 'e', お: 'o',
  か: 'ka', き: 'ki', く: 'ku', け: 'ke', こ: 'ko',
  さ: 'sa', し: 'shi', す: 'su', せ: 'se', そ: 'so',
  た: 'ta', ち: 'chi', つ: 'tsu', て: 'te', と: 'to',
  な: 'na', に: 'ni', ぬ: 'nu', ね: 'ne', の: 'no',
  は: 'ha', ひ: 'hi', ふ: 'fu', へ: 'he', ほ: 'ho',
  ま: 'ma', み: 'mi', む: 'mu', め: 'me', も: 'mo',
  や: 'ya', ゆ: 'yu', よ: 'yo',
  ら: 'ra', り: 'ri', る: 'ru', れ: 're', ろ: 'ro',
  わ: 'wa', を: 'wo', ん: 'n',
  が: 'ga', ぎ: 'gi', ぐ: 'gu', げ: 'ge', ご: 'go',
  ざ: 'za', じ: 'ji', ず: 'zu', ぜ: 'ze', ぞ: 'zo',
  だ: 'da', ぢ: 'ji', づ: 'zu', で: 'de', ど: 'do',
  ば: 'ba', び: 'bi', ぶ: 'bu', べ: 'be', ぼ: 'bo',
  ぱ: 'pa', ぴ: 'pi', ぷ: 'pu', ぺ: 'pe', ぽ: 'po',
};

function toHiragana(str: string): string {
  return str.replace(/[\u30A1-\u30F6]/g, (ch) =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  );
}

function kanaToRomajiVariants(input: string): string[] {
  const hira = toHiragana(input.trim());
  if (!/^[\u3041-\u3096ー]+$/.test(hira) || hira.length < 2) {
    return [];
  }

  let out = '';
  for (let i = 0; i < hira.length; i++) {
    if (hira[i] === 'っ' && i + 1 < hira.length) {
      const nextTwo = hira.slice(i + 1, i + 3);
      const rom = KANA_DIGRAPHS[nextTwo] || KANA_MONOGRAPHS[hira[i + 1]] || '';
      if (rom) out += rom[0];
      continue;
    }
    if (hira[i] === 'ー' && out.length > 0) {
      out += out[out.length - 1];
      continue;
    }
    const two = hira.slice(i, i + 2);
    if (KANA_DIGRAPHS[two]) {
      out += KANA_DIGRAPHS[two];
      i += 1;
      continue;
    }
    out += KANA_MONOGRAPHS[hira[i]] ?? '';
  }

  if (out.length < 3) return [];
  const collapsedLong = out.replace(/uu/g, 'u').replace(/ou/g, 'o');
  return collapsedLong !== out ? [out, collapsedLong] : [out];
}

function stripSequentialOptionPrefixes(options: string[]): string[] {
  const numPrefixed = options.every((opt, idx) =>
    new RegExp(`^${idx + 1}[.)．:\\s]\\s*\\S`).test(opt)
  );
  if (numPrefixed) {
    return options.map((opt, idx) =>
      opt.replace(new RegExp(`^${idx + 1}[.)．:\\s]\\s*`), '').trim()
    );
  }

  const alphaPrefixed = options.every((opt, idx) => {
    const letter = String.fromCharCode(65 + idx);
    return new RegExp(`^[${letter}${letter.toLowerCase()}][.)．:]\\s*\\S`).test(opt);
  });
  if (alphaPrefixed) {
    return options.map((opt) => opt.replace(/^[A-Da-d][.)．:]\s*/, '').trim());
  }

  return options;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Step 2: Checks whether `answer` (2+ chars) or its romaji reading (3+ letters, whole-word only)
 * leaks in `text`. Strips leaky `(...)` / `（...）` / `[...]` / `【...】` or exact `「answer」` brackets first;
 * returns `null` if `text` still leaks the answer.
 */
export function sanitizeStemAgainstAnswerLeak(
  text: string,
  answer: string
): string | null {
  const cleanAnswer = normalizeCjkAndCompatibility(answer).trim();
  if (cleanAnswer.length < 2 || !text.trim()) {
    return text;
  }

  const romajiRegexes = kanaToRomajiVariants(cleanAnswer)
    .filter((rom) => rom.length >= 3)
    .map((rom) => new RegExp(`(?<!\\p{L})${escapeRegExp(rom)}(?!\\p{L})`, 'iu'));

  const isPureLatinAnswer = /^\p{L}+$/u.test(cleanAnswer);
  const directAnswerRe = isPureLatinAnswer
    ? new RegExp(`(?<!\\p{L})${escapeRegExp(cleanAnswer)}(?!\\p{L})`, 'iu')
    : null;
  const answerLower = cleanAnswer.toLowerCase();

  const containsLeak = (str: string) => {
    const directHit = directAnswerRe
      ? directAnswerRe.test(str)
      : str.toLowerCase().includes(answerLower);
    if (directHit) return true;
    return romajiRegexes.some((re) => re.test(str));
  };

  let next = text;
  if (containsLeak(next)) {
    next = next
      .replace(/[（(][^）)]*[）)]/g, (group) => (containsLeak(group) ? '' : group))
      .replace(/[［\[【][^］\]】]*[］\]】]/g, (group) => (containsLeak(group) ? '' : group))
      .replace(/[「『]([^」』]+)[」』]/g, (full, inner: string) =>
        inner.trim().toLowerCase() === answerLower ? '' : full
      )
      .replace(/[ \t]{2,}/g, ' ')
      .replace(/\s+([。．.?？!！])/g, '$1')
      .trim();
  }

  if (containsLeak(next) || !next) {
    return null;
  }
  return next;
}

/**
 * Fisher–Yates shuffle on each question's options, remapping `correctIndex`.
 */
export function shuffleQuizQuestionOptions(q: QuizQuestion): QuizQuestion {
  const tagged = q.options.map((text, idx) => ({
    text,
    isCorrect: idx === q.correctIndex,
  }));

  for (let i = tagged.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = tagged[i];
    tagged[i] = tagged[j];
    tagged[j] = tmp;
  }

  const newCorrectIndex = tagged.findIndex((item) => item.isCorrect);
  return {
    ...q,
    options: tagged.map((item) => item.text),
    correctIndex: newCorrectIndex >= 0 ? newCorrectIndex : 0,
  };
}

export function reshuffleQuizQuestions(quiz: QuizQuestion[]): QuizQuestion[] {
  const shuffled = quiz.map((q) => shuffleQuizQuestionOptions(q));

  if (
    shuffled.length >= 2 &&
    shuffled.every((q) => q.correctIndex === shuffled[0].correctIndex) &&
    shuffled[1].options.length >= 2
  ) {
    const second = { ...shuffled[1], options: [...shuffled[1].options] };
    const cIdx = second.correctIndex;
    const swapIdx = (cIdx + 1) % second.options.length;
    const tmp = second.options[cIdx];
    second.options[cIdx] = second.options[swapIdx];
    second.options[swapIdx] = tmp;
    second.correctIndex = swapIdx;
    shuffled[1] = second;
  }

  return shuffled;
}

/**
 * Step 3: Only removes a trailing parenthetical in the meaning part of a flashcard back
 * when `isTrailingParenFlagged` was flagged as another language by language detection.
 * Valid explanation-language parentheticals like `"escuela (lugar de estudio)"` or
 * `"comer (verbo, grupo 2)"` stay intact.
 */
export function cleanFlashcardBackForLanguage(
  back: string,
  isTrailingParenFlagged = false
): string {
  const normalized = normalizeTextField(back);
  if (!isTrailingParenFlagged) return normalized;

  const sepMatch = normalized.match(/^(.+?[·•—–:]\s*)(.+)$/);
  if (sepMatch) {
    const prefix = sepMatch[1];
    const meaning = sepMatch[2].replace(/\s*\([^()]+\)\s*$/, '').trim();
    if (meaning) {
      return `${prefix}${meaning}`;
    }
  }

  const stripped = normalized.replace(/\s*\([^()]+\)\s*$/, '').trim();
  return stripped || normalized;
}

function normalizeFlashcards(rawCards: unknown): GeneratedFlashcard[] {
  if (!Array.isArray(rawCards)) return [];
  return rawCards
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
    .map((f) => ({
      front: normalizeTextField(f.front),
      back: normalizeTextField(f.back),
      hint: f.hint ? normalizeTextField(f.hint) : undefined,
    }))
    .filter((f) => f.front && f.back);
}

const LOCALIZED_PASSAGE_KIND: Record<
  string,
  { message: string; schedule: string; reading: string; questions: string }
> = {
  es: { message: 'Mensaje', schedule: 'Horario', reading: 'Lectura', questions: 'preguntas' },
  en: { message: 'Message', schedule: 'Schedule', reading: 'Reading', questions: 'questions' },
  fr: { message: 'Message', schedule: 'Horaire', reading: 'Lecture', questions: 'questions' },
  de: { message: 'Nachricht', schedule: 'Zeitplan', reading: 'Lesetext', questions: 'Fragen' },
  pt: { message: 'Mensagem', schedule: 'Horário', reading: 'Leitura', questions: 'perguntas' },
  it: { message: 'Messaggio', schedule: 'Orario', reading: 'Lettura', questions: 'domande' },
  ja: { message: 'メッセージ', schedule: 'スケジュール', reading: '読解', questions: '問題' },
};

function inferPassageCategory(passage: ParsedPassage): 'message' | 'schedule' | 'reading' {
  const t = passage.text;
  if (
    /[月火水木金土日]曜日/.test(t) ||
    (/\d{1,2}:\d{2}/.test(t) && /(?:料金|円|クラス|schedule|timetable)/i.test(t))
  ) {
    return 'schedule';
  }
  if (/(?:さんへ|様へ|Dear\s+)/i.test(t)) {
    return 'message';
  }
  return 'reading';
}

export function resolvePassageLabel(
  passage: ParsedPassage,
  modelLabel: string | undefined,
  explainLangCode: string
): string {
  const lang = explainLangCode.toLowerCase().split('-')[0] || 'en';
  const candidate = modelLabel ? normalizeTextField(modelLabel) : '';
  const rangeStr = `${passage.startQuestion}–${passage.endQuestion}`;

  if (
    candidate &&
    (lang === 'en' || !/\bquestions?\b/i.test(candidate)) &&
    candidate.includes(String(passage.startQuestion))
  ) {
    return candidate;
  }

  const dict = LOCALIZED_PASSAGE_KIND[lang];
  if (dict) {
    const cat = inferPassageCategory(passage);
    return `${dict[cat]} · ${dict.questions} ${rangeStr}`;
  }

  return candidate || passage.label;
}

export function resolveCleanStudyTitle(
  modelTitle: unknown,
  cleanedQuestionsText: string,
  rawDocTitle: string,
  detectedPdfTitle?: string
): string {
  const candidate = normalizeTextField(modelTitle);
  // Reject raw slug-like titles ("my-file_name") if echoed back by a model
  if (candidate && !/^[A-Za-z0-9]+(?:[-_][A-Za-z0-9]+)+(?:\.[A-Za-z0-9]+)?$/.test(candidate)) {
    return candidate;
  }
  if (detectedPdfTitle && detectedPdfTitle.trim()) {
    return normalizeTextField(detectedPdfTitle);
  }
  const heading = extractFirstHeadingLine(cleanedQuestionsText);
  if (heading) {
    return heading;
  }
  if (rawDocTitle.trim()) {
    return humanizeDocumentSlug(rawDocTitle);
  }
  return 'Study pack';
}

function resolveAiOptionIndex(options: string[], rawChoice: string): number {
  const cleaned = normalizeTextField(rawChoice);
  if (!cleaned) return -1;

  const exact = options.findIndex((o) => o.toLowerCase() === cleaned.toLowerCase());
  if (exact !== -1) return exact;

  // Strip leading "1. " or "A) " if AI included option marker
  const stripped = cleaned.replace(/^(?:[1-6A-Fa-f][.)．:\s]+)\s*/, '').trim();
  if (stripped) {
    const idx = options.findIndex((o) => o.toLowerCase() === stripped.toLowerCase());
    if (idx !== -1) return idx;
  }
  return -1;
}

/**
 * Merges the model's language-only output into deterministically parsed quiz questions & passages.
 * Stems, options, and answer-key `correctIndex` come strictly from `parsedQuiz`.
 */
export function mergeQuizEnrichmentPayload(
  rawJson: string,
  parsedQuiz: ParsedQuizDocument,
  fallbackTitle: string,
  sourceLangCode: string,
  explainLangCode: string,
  cleanedQuestionsText = '',
  detectedPdfTitle?: string
): Omit<StudyPackResult, 'route' | 'estimatedTokens'> {
  const obj = safeParseJsonObject(rawJson);
  const cappedQuestions = parsedQuiz.questions.slice(0, 15);
  let flashcards = normalizeFlashcards(obj.flashcards);

  // Step 4: If model returns no flashcards for a quiz with an answer key, seed fronts from correct options
  // with empty backs so the language-repair call fills them in (or UI hides section if still empty).
  if (flashcards.length === 0 && parsedQuiz.hasAnswerKey) {
    const seenFronts = new Set<string>();
    const seeded: GeneratedFlashcard[] = [];
    for (const pq of cappedQuestions) {
      if (typeof pq.correctIndex === 'number' && pq.options[pq.correctIndex]) {
        const front = pq.options[pq.correctIndex].trim();
        if (front && !seenFronts.has(front)) {
          seenFronts.add(front);
          seeded.push({ front, back: '' });
          if (seeded.length >= 10) break;
        }
      }
    }
    flashcards = seeded;
  }

  const rawPassages = Array.isArray(obj.passages) ? obj.passages : [];
  const passageMap = new Map<string, string>();
  for (const item of rawPassages) {
    if (item && typeof item === 'object') {
      const rec = item as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      const label = normalizeTextField(rec.label);
      if (id && label) {
        passageMap.set(id, label);
      }
    }
  }

  const passages: QuizPassage[] = parsedQuiz.passages.map((p) => ({
    id: p.id,
    label: resolvePassageLabel(p, passageMap.get(p.id), explainLangCode),
    text: p.text,
  }));

  const rawQuestions = Array.isArray(obj.questions)
    ? obj.questions.filter((q): q is Record<string, unknown> => Boolean(q && typeof q === 'object'))
    : [];
  const byNumber = new Map<number, Record<string, unknown>>();
  for (const rq of rawQuestions) {
    const num = Number(rq.number);
    if (Number.isInteger(num) && num > 0 && !byNumber.has(num)) {
      byNumber.set(num, rq);
    }
  }

  const mergedQuestions: QuizQuestion[] = [];
  let aiDropped = 0;

  cappedQuestions.forEach((pq, idx) => {
    const modelQ =
      byNumber.get(pq.number) ??
      (rawQuestions.length === cappedQuestions.length ? rawQuestions[idx] : undefined);

    let correctIndex = pq.correctIndex;
    if (!parsedQuiz.hasAnswerKey) {
      const aiCorrectOpt = modelQ ? String(modelQ.correctOption ?? '') : '';
      const resolved = resolveAiOptionIndex(pq.options, aiCorrectOpt);
      if (resolved < 0 || resolved >= pq.options.length) {
        aiDropped += 1;
        return;
      }
      correctIndex = resolved;
    }

    if (
      typeof correctIndex !== 'number' ||
      correctIndex < 0 ||
      correctIndex >= pq.options.length
    ) {
      aiDropped += 1;
      return;
    }

    const answer = pq.options[correctIndex];
    const rawTranslatedInst = modelQ ? normalizeTextField(modelQ.instructionTranslated) : '';
    const candidateInst = rawTranslatedInst || pq.instruction;
    const safeInst = candidateInst
      ? (sanitizeStemAgainstAnswerLeak(candidateInst, answer) ?? pq.instruction)
      : '';

    const modelExp = modelQ ? normalizeTextField(modelQ.explanation) : '';
    const explanation = modelExp || pq.keyExplanation || '';

    mergedQuestions.push({
      number: pq.number,
      instruction: safeInst,
      stem: pq.stem,
      ...(pq.passageId ? { passageId: pq.passageId } : {}),
      options: pq.options,
      correctIndex,
      explanation,
    });
  });

  const shuffledQuiz = reshuffleQuizQuestions(mergedQuestions);

  return {
    title: resolveCleanStudyTitle(
      obj.title,
      cleanedQuestionsText,
      fallbackTitle,
      detectedPdfTitle
    ),
    summary: normalizeTextField(obj.summary),
    sourceLanguage: sourceLangCode,
    flashcards,
    ...(passages.length > 0 ? { passages } : {}),
    quiz: shuffledQuiz,
    ...(!parsedQuiz.hasAnswerKey ? { aiCheckedAnswers: true } : {}),
    droppedQuestionsCount: parsedQuiz.droppedCount + aiDropped,
  };
}

/**
 * Step 5: Graceful degradation pack for quiz documents with an answer key when AI is unavailable or throws.
 */
export function buildDegradedQuizPack(
  parsedQuiz: ParsedQuizDocument,
  fallbackTitle: string,
  cleanedQuestionsText: string,
  sourceLangCode: string,
  estimatedTokens: number,
  detectedPdfTitle?: string
): StudyPackResult {
  const cappedQuestions = parsedQuiz.questions.slice(0, 15);
  const questions: QuizQuestion[] = [];

  for (const pq of cappedQuestions) {
    if (
      typeof pq.correctIndex !== 'number' ||
      pq.correctIndex < 0 ||
      pq.correctIndex >= pq.options.length
    ) {
      continue;
    }
    questions.push({
      number: pq.number,
      instruction: pq.instruction,
      stem: pq.stem,
      ...(pq.passageId ? { passageId: pq.passageId } : {}),
      options: pq.options,
      correctIndex: pq.correctIndex,
      explanation: pq.keyExplanation || '',
    });
  }

  const passages: QuizPassage[] = parsedQuiz.passages.map((p) => ({
    id: p.id,
    label: p.label,
    text: p.text,
  }));

  const degradationReason =
    'AI is unavailable right now, so explanations are shown in the original language.';

  return {
    title: resolveCleanStudyTitle('', cleanedQuestionsText, fallbackTitle, detectedPdfTitle),
    summary: '',
    sourceLanguage: sourceLangCode,
    flashcards: [],
    ...(passages.length > 0 ? { passages } : {}),
    quiz: reshuffleQuizQuestions(questions),
    estimatedTokens,
    qualityNote: degradationReason,
    droppedQuestionsCount: parsedQuiz.droppedCount,
    route: {
      source: 'none',
      reason: degradationReason,
      estimatedTokens,
    },
  };
}

/**
 * Validates model-generated quiz questions for general study notes (`structure.kind === 'notes'`).
 * Drops questions with an empty `stem`, `< 2` unique options, invalid `correctIndex`, or unrepairable stem leaks.
 */
export function validateStudyPack(
  pack: Omit<StudyPackResult, 'route' | 'estimatedTokens'>
): Omit<StudyPackResult, 'route' | 'estimatedTokens'> {
  const validatedQuiz: QuizQuestion[] = [];
  let dropped = pack.droppedQuestionsCount ?? 0;

  for (const q of pack.quiz) {
    const rawStem = normalizeTextField(q.stem);
    if (!rawStem) {
      dropped += 1;
      continue;
    }

    const options = stripSequentialOptionPrefixes(
      q.options.map((o) => normalizeTextField(o)).filter(Boolean)
    );
    const uniqueCount = new Set(options.map((o) => o.toLowerCase())).size;
    if (options.length < 2 || uniqueCount < 2) {
      dropped += 1;
      continue;
    }

    if (
      typeof q.correctIndex !== 'number' ||
      !Number.isInteger(q.correctIndex) ||
      q.correctIndex < 0 ||
      q.correctIndex >= options.length
    ) {
      dropped += 1;
      continue;
    }

    const answer = options[q.correctIndex];
    const sanitizedStem = sanitizeStemAgainstAnswerLeak(rawStem, answer);
    if (!sanitizedStem) {
      dropped += 1;
      continue;
    }

    const rawInst = normalizeTextField(q.instruction);
    const sanitizedInst = rawInst
      ? (sanitizeStemAgainstAnswerLeak(rawInst, answer) ?? '')
      : '';

    validatedQuiz.push({
      ...(typeof q.number === 'number' && q.number > 0 ? { number: q.number } : {}),
      instruction: sanitizedInst,
      stem: sanitizedStem,
      ...(q.passageId ? { passageId: q.passageId } : {}),
      options,
      correctIndex: q.correctIndex,
      explanation: normalizeTextField(q.explanation),
    });
  }

  return {
    ...pack,
    quiz: reshuffleQuizQuestions(validatedQuiz),
    droppedQuestionsCount: dropped,
  };
}

/**
 * Parses and validates model-generated study packs for `structure.kind === 'notes'`.
 * `sourceLanguage` is always set from code (`sourceLangCode`), never from the model.
 */
export function normalizeNotesStudyPackPayload(
  raw: string,
  fallbackTitle: string,
  sourceLangCode: string,
  cleanedQuestionsText = '',
  detectedPdfTitle?: string
): Omit<StudyPackResult, 'route' | 'estimatedTokens'> {
  const obj = safeParseJsonObject(raw);
  const flashcards = normalizeFlashcards(obj.flashcards);

  const rawQuiz: QuizQuestion[] = (Array.isArray(obj.quiz) ? obj.quiz : [])
    .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
    .map((q) => ({
      instruction: normalizeTextField(q.instruction),
      stem: normalizeTextField(q.stem),
      options: Array.isArray(q.options)
        ? q.options.map((o) => normalizeTextField(o)).filter(Boolean)
        : [],
      correctIndex:
        typeof q.correctIndex === 'number' && Number.isInteger(q.correctIndex)
          ? q.correctIndex
          : -1,
      explanation: normalizeTextField(q.explanation),
    }));

  return validateStudyPack({
    title: resolveCleanStudyTitle(
      obj.title,
      cleanedQuestionsText,
      fallbackTitle,
      detectedPdfTitle
    ),
    summary: normalizeTextField(obj.summary),
    sourceLanguage: sourceLangCode,
    flashcards,
    quiz: rawQuiz,
    droppedQuestionsCount: 0,
  });
}

/**
 * Applies translated prose from the single language-repair call without touching
 * `sourceLanguage`, `stem`, `options`, `correctIndex`, `number`, or flashcard `front`.
 */
export function applyStudyLanguageRepair(
  original: Omit<StudyPackResult, 'route' | 'estimatedTokens'>,
  repairRawJson: string,
  explainLangCode: string,
  rawPassages?: ParsedPassage[],
  flaggedFlashcardIndices?: Set<number>
): Omit<StudyPackResult, 'route' | 'estimatedTokens'> {
  const repaired = safeParseJsonObject(repairRawJson);
  const repairedCards = Array.isArray(repaired.flashcards) ? repaired.flashcards : [];
  const repairedPassages = Array.isArray(repaired.passages) ? repaired.passages : [];
  const repairedQuestions = Array.isArray(repaired.questions) ? repaired.questions : [];

  const passageById = new Map<string, string>();
  for (const rp of repairedPassages) {
    if (rp && typeof rp === 'object') {
      const rec = rp as Record<string, unknown>;
      const id = String(rec.id ?? '').trim();
      const label = normalizeTextField(rec.label);
      if (id && label) {
        passageById.set(id, label);
      }
    }
  }

  const nextPassages = original.passages?.map((p) => {
    const rawMeta = rawPassages?.find((rp) => rp.id === p.id);
    const candidateLabel = passageById.get(p.id);
    if (rawMeta) {
      return {
        ...p,
        label: resolvePassageLabel(rawMeta, candidateLabel || p.label, explainLangCode),
      };
    }
    return {
      ...p,
      label: candidateLabel || p.label,
    };
  });

  const updatedFlashcards = original.flashcards
    .map((fc, idx) => {
      const r = repairedCards[idx] as Record<string, unknown> | undefined;
      const wasFlagged = Boolean(flaggedFlashcardIndices?.has(idx));
      if (!r || typeof r !== 'object') {
        return {
          ...fc,
          back: cleanFlashcardBackForLanguage(fc.back, wasFlagged),
        };
      }
      return {
        ...fc,
        back:
          typeof r.back === 'string' && r.back.trim()
            ? normalizeTextField(r.back)
            : cleanFlashcardBackForLanguage(fc.back, wasFlagged),
        hint:
          typeof r.hint === 'string' && r.hint.trim()
            ? normalizeTextField(r.hint)
            : fc.hint,
      };
    })
    .filter((fc) => fc.front.trim() && fc.back.trim());

  return {
    ...original,
    title:
      typeof repaired.title === 'string' && repaired.title.trim()
        ? normalizeTextField(repaired.title)
        : original.title,
    summary:
      typeof repaired.summary === 'string' && repaired.summary.trim()
        ? normalizeTextField(repaired.summary)
        : original.summary,
    flashcards: updatedFlashcards,
    ...(nextPassages ? { passages: nextPassages } : {}),
    quiz: original.quiz.map((q, idx) => {
      const r = repairedQuestions[idx] as Record<string, unknown> | undefined;
      if (!r || typeof r !== 'object') return q;
      const answer = q.options[q.correctIndex];
      let nextInst = q.instruction;
      if (typeof r.instruction === 'string' && r.instruction.trim()) {
        const candidateInst = normalizeTextField(r.instruction);
        const sanitized = sanitizeStemAgainstAnswerLeak(candidateInst, answer);
        if (sanitized) {
          nextInst = sanitized;
        }
      }
      return {
        ...q,
        instruction: nextInst,
        explanation:
          typeof r.explanation === 'string' && r.explanation.trim()
            ? normalizeTextField(r.explanation)
            : q.explanation,
      };
    }),
  };
}
