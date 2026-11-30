import { initializeApp, type FirebaseApp } from 'firebase/app';
import { CustomProvider, initializeAppCheck, type AppCheck } from 'firebase/app-check';
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
  InferenceSource,
  type AI,
} from 'firebase/ai';
import {
  analyzeStudyProseLanguage,
  detectSourceLanguageCode,
  estimateTokenCount,
  MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT,
  ON_DEVICE_SELECTION_TOKEN_LIMIT,
  ON_DEVICE_STUDY_DOC_TOKEN_LIMIT,
} from '../../shared/languages';
import { recordUsage } from '../../shared/storage';
import { normalizeCjkAndCompatibility } from '../../shared/text-normalize';
import type {
  DocumentStructure,
  ExplainResult,
  GoDeeperMode,
  GoDeeperResult,
  InferenceRouteInfo,
  StudyPackResult,
  UserSettings,
} from '../../types';
import {
  analyzeDocumentStructure,
  STUDY_FILE_TOO_LARGE_MESSAGE,
} from './document-parser';
import { checkLanguagePairAvailability } from './nano-status';
import {
  applyStudyLanguageRepair,
  buildDegradedQuizPack,
  buildExplainPrompt,
  buildGoDeeperPrompt,
  buildNotesStudyPackPrompt,
  buildQuizEnrichmentPrompt,
  buildStudyLanguageRepairPrompt,
  cleanFlashcardBackForLanguage,
  EXPLAIN_CLOUD_SCHEMA,
  EXPLAIN_JSON_CONSTRAINT,
  GO_DEEPER_CLOUD_SCHEMA,
  mergeQuizEnrichmentPayload,
  normalizeExplainPayload,
  normalizeGoDeeperPayload,
  normalizeNotesStudyPackPayload,
  NOTES_STUDY_PACK_CLOUD_SCHEMA,
  NOTES_STUDY_PACK_JSON_CONSTRAINT,
  QUIZ_ENRICHMENT_NO_KEY_CLOUD_SCHEMA,
  QUIZ_ENRICHMENT_NO_KEY_JSON_CONSTRAINT,
  QUIZ_ENRICHMENT_WITH_KEY_CLOUD_SCHEMA,
  QUIZ_ENRICHMENT_WITH_KEY_JSON_CONSTRAINT,
  STUDY_LANGUAGE_REPAIR_CLOUD_SCHEMA,
  STUDY_LANGUAGE_REPAIR_JSON_CONSTRAINT,
} from './prompts';
import { parseQuizDocument, type ParsedQuizDocument } from './quiz-parser';

declare global {
  interface Window {
    FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string;
  }
}

export interface LoadingRoutePreview {
  label: string;
  sublabel: string;
}

const DEFAULT_CLOUD_MODEL = 'gemini-3.8-flash';

let firebaseAppInstance: FirebaseApp | null = null;
let appCheckInstance: AppCheck | null = null;
let aiInstance: AI | null = null;

function isBrowserOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function buildOfflineCloudError(reason: string): Error {
  return new Error(
    `This needs the cloud (${reason}) and you're offline. Reconnect, or try a shorter selection.`
  );
}

function getEnvConfig() {
  const env = import.meta.env;
  return {
    apiKey: (env.VITE_FIREBASE_API_KEY as string | undefined)?.trim() ?? '',
    authDomain: (env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() ?? '',
    projectId: (env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim() ?? '',
    storageBucket: (env.VITE_FIREBASE_STORAGE_BUCKET as string | undefined)?.trim() ?? '',
    messagingSenderId: (env.VITE_FIREBASE_MESSAGING_SENDER_ID as string | undefined)?.trim() ?? '',
    appId: (env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() ?? '',
    debugToken: (env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN as string | undefined)?.trim() ?? '',
    cloudModel:
      (env.VITE_FIREBASE_CLOUD_MODEL as string | undefined)?.trim() || DEFAULT_CLOUD_MODEL,
  };
}

export function isFirebaseEnvConfigured(): boolean {
  const cfg = getEnvConfig();
  if (!cfg.apiKey || !cfg.projectId || !cfg.appId) {
    return false;
  }
  if (cfg.apiKey === 'your_firebase_api_key' || cfg.projectId === 'your-project-id') {
    return false;
  }
  return true;
}

/**
 * Initializes Firebase App, App Check (using CustomProvider + FIREBASE_APPCHECK_DEBUG_TOKEN
 * so zero external scripts are ever loaded in Manifest V3), and Firebase AI Logic (`GoogleAIBackend`).
 */
function ensureFirebaseAI(): { ai: AI; cloudModel: string } {
  const cfg = getEnvConfig();

  if (!isFirebaseEnvConfigured()) {
    throw new Error(
      'Firebase configuration is missing. Copy .env.example to .env, fill in your VITE_FIREBASE_* values and App Check debug token, then run npm run build.'
    );
  }

  if (!firebaseAppInstance) {
    firebaseAppInstance = initializeApp({
      apiKey: cfg.apiKey,
      authDomain: cfg.authDomain || undefined,
      projectId: cfg.projectId,
      storageBucket: cfg.storageBucket || undefined,
      messagingSenderId: cfg.messagingSenderId || undefined,
      appId: cfg.appId,
    });
  }

  if (!appCheckInstance) {
    const g = self as unknown as { FIREBASE_APPCHECK_DEBUG_TOKEN?: boolean | string };
    if (!cfg.debugToken || cfg.debugToken.toLowerCase() === 'true') {
      g.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    } else if (cfg.debugToken !== '00000000-0000-4000-8000-000000000000') {
      g.FIREBASE_APPCHECK_DEBUG_TOKEN = cfg.debugToken;
    } else {
      g.FIREBASE_APPCHECK_DEBUG_TOKEN = true;
    }

    appCheckInstance = initializeAppCheck(firebaseAppInstance, {
      provider: new CustomProvider({
        getToken: async () => {
          throw new Error(
            'App Check CustomProvider invoked without an active debug token. Set VITE_FIREBASE_APPCHECK_DEBUG_TOKEN in .env.'
          );
        },
      }),
      isTokenAutoRefreshEnabled: true,
    });
  }

  if (!aiInstance) {
    aiInstance = getAI(firebaseAppInstance, { backend: new GoogleAIBackend() });
  }

  return { ai: aiInstance, cloudModel: cfg.cloudModel };
}

function buildPendingSublabel(
  modeToUse: InferenceMode,
  pairAvailability: string | undefined,
  explicitCloudReason: string | undefined,
  offline: boolean
): { isReadyOnDevice: boolean; sublabel: string } {
  if (modeToUse === InferenceMode.PREFER_ON_DEVICE && pairAvailability === 'available') {
    return {
      isReadyOnDevice: true,
      sublabel: offline ? 'Offline · running on this device' : 'Private and offline-friendly',
    };
  }

  if (explicitCloudReason) {
    return {
      isReadyOnDevice: false,
      sublabel: explicitCloudReason,
    };
  }

  if (pairAvailability === 'downloadable') {
    return {
      isReadyOnDevice: false,
      sublabel: "Gemini Nano isn't downloaded yet",
    };
  }

  if (pairAvailability === 'downloading') {
    return {
      isReadyOnDevice: false,
      sublabel: 'Gemini Nano is still downloading',
    };
  }

  return {
    isReadyOnDevice: false,
    sublabel: "Gemini Nano isn't available on this device",
  };
}

function mapResponseRoute(
  rawInferenceSource: string | undefined,
  modeUsed: InferenceMode,
  estimatedTokens: number,
  explicitCloudReason?: string,
  pairAvailability?: string
): InferenceRouteInfo & { source: 'on_device' | 'in_cloud' } {
  const isOnDevice = rawInferenceSource === InferenceSource.ON_DEVICE;
  if (isOnDevice) {
    return {
      source: 'on_device',
      estimatedTokens,
    };
  }

  let reason = explicitCloudReason;
  if (!reason && modeUsed === InferenceMode.PREFER_ON_DEVICE) {
    if (pairAvailability === 'downloadable') {
      reason = "Gemini Nano isn't downloaded yet; automatically fell back to Cloud.";
    } else if (pairAvailability === 'downloading') {
      reason = 'Gemini Nano is still downloading; automatically fell back to Cloud.';
    } else {
      reason = 'Gemini Nano was busy or rejected the prompt; automatically fell back to Cloud.';
    }
  }

  return {
    source: 'in_cloud',
    reason,
    estimatedTokens,
  };
}

/**
 * Hybrid Read & Remember / Subtitle explanation.
 */
export async function explainSelectionWithHybridAI(
  text: string,
  settings: UserSettings,
  onRoutePreview?: (preview: LoadingRoutePreview) => void,
  feature: 'explain' | 'subtitle' = 'explain'
): Promise<ExplainResult> {
  const offline = isBrowserOffline();
  const estimatedTokens = estimateTokenCount(text);
  const inputLang = await detectSourceLanguageCode(text, settings.learningLanguage);
  const outputLang = settings.explainLanguage.toLowerCase().split('-')[0] || 'en';
  const prompt = buildExplainPrompt(text, inputLang, settings);

  let modeToUse: InferenceMode = InferenceMode.PREFER_ON_DEVICE;
  let explicitCloudReason: string | undefined;
  let pairAvailability: string | undefined;

  if (estimatedTokens > ON_DEVICE_SELECTION_TOKEN_LIMIT) {
    modeToUse = InferenceMode.ONLY_IN_CLOUD;
    explicitCloudReason = 'Long passage';
  } else {
    const pairCheck = await checkLanguagePairAvailability(inputLang, outputLang);
    pairAvailability = pairCheck.availability;
    if (!pairCheck.supported) {
      modeToUse = InferenceMode.ONLY_IN_CLOUD;
      explicitCloudReason = pairCheck.reason;
    }
  }

  if (offline) {
    if (modeToUse === InferenceMode.ONLY_IN_CLOUD) {
      throw buildOfflineCloudError(explicitCloudReason || 'cloud model required');
    }
    if (pairAvailability !== 'available') {
      const nanoReason =
        pairAvailability === 'downloading'
          ? 'Gemini Nano is still downloading'
          : "Gemini Nano isn't ready";
      throw buildOfflineCloudError(nanoReason);
    }
  }

  if (onRoutePreview) {
    const { isReadyOnDevice, sublabel } = buildPendingSublabel(
      modeToUse,
      pairAvailability,
      explicitCloudReason,
      offline
    );
    onRoutePreview({
      label: isReadyOnDevice ? 'Thinking on your device…' : 'Asking Gemini in the cloud…',
      sublabel,
    });
  }

  const { ai, cloudModel } = ensureFirebaseAI();

  const model =
    modeToUse === InferenceMode.PREFER_ON_DEVICE
      ? getGenerativeModel(ai, {
          mode: InferenceMode.PREFER_ON_DEVICE,
          onDeviceParams: {
            createOptions: {
              expectedInputs: [{ type: 'text', languages: [inputLang] }],
              expectedOutputs: [{ type: 'text', languages: [outputLang] }],
            },
            promptOptions: {
              responseConstraint: EXPLAIN_JSON_CONSTRAINT,
            },
          },
          inCloudParams: {
            model: cloudModel,
            generationConfig: {
              temperature: 0.3,
              responseMimeType: 'application/json',
              responseSchema: EXPLAIN_CLOUD_SCHEMA,
            },
          },
        })
      : getGenerativeModel(ai, {
          mode: InferenceMode.ONLY_IN_CLOUD,
          inCloudParams: {
            model: cloudModel,
            generationConfig: {
              temperature: 0.3,
              responseMimeType: 'application/json',
              responseSchema: EXPLAIN_CLOUD_SCHEMA,
            },
          },
        });

  const result = await model.generateContent(prompt);
  const rawText = result.response.text();
  const parsed = normalizeExplainPayload(rawText, inputLang);

  const detailedReason =
    explicitCloudReason === 'Long passage'
      ? `Long passage (~${estimatedTokens} tokens) runs in the cloud.`
      : explicitCloudReason;

  const finalRoute = mapResponseRoute(
    result.response.inferenceSource,
    modeToUse,
    estimatedTokens,
    detailedReason,
    pairAvailability
  );

  try {
    await recordUsage({
      at: Date.now(),
      feature,
      source: finalRoute.source,
      chars: text.length,
    });
  } catch {
    // Never fail an explanation if usage storage fails
  }

  return {
    ...parsed,
    route: finalRoute,
  };
}

/**
 * Cloud-only "Go deeper" feature: detailed grammar analysis or level-adapted rewrite.
 */
export async function goDeeperInCloud(
  text: string,
  mode: GoDeeperMode,
  settings: UserSettings
): Promise<GoDeeperResult> {
  if (isBrowserOffline()) {
    throw buildOfflineCloudError(mode === 'rewrite' ? 'level rewrite' : 'detailed grammar');
  }

  const { ai, cloudModel } = ensureFirebaseAI();
  const estimatedTokens = estimateTokenCount(text);
  const inputLang = await detectSourceLanguageCode(text, settings.learningLanguage);
  const prompt = buildGoDeeperPrompt(text, mode, inputLang, settings);

  const cloudModelInstance = getGenerativeModel(ai, {
    mode: InferenceMode.ONLY_IN_CLOUD,
    inCloudParams: {
      model: cloudModel,
      generationConfig: {
        temperature: mode === 'rewrite' ? 0.5 : 0.35,
        responseMimeType: 'application/json',
        responseSchema: GO_DEEPER_CLOUD_SCHEMA,
      },
    },
  });

  const result = await cloudModelInstance.generateContent(prompt);
  const parsed = normalizeGoDeeperPayload(result.response.text(), mode);

  try {
    await recordUsage({
      at: Date.now(),
      feature: 'go_deeper',
      source: 'in_cloud',
      chars: text.length,
    });
  } catch {
    // Never fail a deep-dive result if usage storage fails
  }

  return {
    ...parsed,
    route: {
      source: 'in_cloud',
      reason:
        mode === 'rewrite'
          ? `Level-adapted (${settings.learnerLevel}) rewrite runs in the cloud.`
          : 'Detailed grammar analysis runs in the cloud.',
      estimatedTokens,
    },
  };
}

/**
 * Private Review: Flashcard & Multiple-Choice Quiz generator.
 * - For `kind === 'quiz'`, `parseQuizDocument` extracts verbatim stems, options, passages, and answer-key
 *   indices in code; the model only generates translated instructions, explanations, title/summary, and flashcards.
 * - For `kind === 'notes'`, the model generates structured `{ instruction, stem, options, correctIndex, explanation }`
 *   validated in code.
 * - `sourceLanguage` always comes from `detectSourceLanguageCode` in code, never from the model.
 */
export async function generateStudyPackWithHybridAI(
  documentText: string,
  documentTitle: string,
  settings: UserSettings,
  onRoutePreview?: (preview: LoadingRoutePreview) => void,
  providedStructure?: DocumentStructure
): Promise<StudyPackResult> {
  const offline = isBrowserOffline();
  const normalizedText = normalizeCjkAndCompatibility(documentText);
  if (estimateTokenCount(normalizedText) > MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT) {
    throw new Error(STUDY_FILE_TOO_LARGE_MESSAGE);
  }
  const structure = providedStructure ?? analyzeDocumentStructure(normalizedText);

  let parsedQuiz: ParsedQuizDocument | null = null;
  if (structure.kind === 'quiz') {
    const candidate = parseQuizDocument(structure);
    if (candidate.questions.length > 0) {
      parsedQuiz = candidate;
    }
  }

  const isQuizMode = parsedQuiz !== null;
  const stemsTextForLang = isQuizMode
    ? parsedQuiz!.questions.map((q) => q.stem).join('\n')
    : structure.questionsText || normalizedText;

  // Section 3: sourceLanguage strictly from code on parsed stems (or document text for notes)
  const inputLang = await detectSourceLanguageCode(stemsTextForLang, settings.learningLanguage);
  const outputLang = settings.explainLanguage.toLowerCase().split('-')[0] || 'en';

  const prompt = isQuizMode
    ? buildQuizEnrichmentPrompt(parsedQuiz!, documentTitle, inputLang, settings)
    : buildNotesStudyPackPrompt(structure, documentTitle, inputLang, settings);

  const estimatedTokens = isQuizMode
    ? estimateTokenCount(
        JSON.stringify({
          passages: parsedQuiz!.passages,
          questions: parsedQuiz!.questions.slice(0, 15),
        })
      )
    : estimateTokenCount(structure.questionsText || normalizedText);

  let modeToUse: InferenceMode = InferenceMode.PREFER_ON_DEVICE;
  let explicitCloudReason: string | undefined;
  let pairAvailability: string | undefined;

  if (estimatedTokens > ON_DEVICE_STUDY_DOC_TOKEN_LIMIT) {
    modeToUse = InferenceMode.ONLY_IN_CLOUD;
    explicitCloudReason = 'Long document';
  } else {
    const pairCheck = await checkLanguagePairAvailability(inputLang, outputLang);
    pairAvailability = pairCheck.availability;
    if (!pairCheck.supported) {
      modeToUse = InferenceMode.ONLY_IN_CLOUD;
      explicitCloudReason = pairCheck.reason;
    }
  }

  const canDegradeWithoutAI = isQuizMode && parsedQuiz!.hasAnswerKey;

  if (offline) {
    if (modeToUse === InferenceMode.ONLY_IN_CLOUD) {
      if (canDegradeWithoutAI) {
        console.warn(
          '[Leafwit] Study AI unavailable, showing parsed quiz:',
          new Error('Offline and cloud model required')
        );
        return buildDegradedQuizPack(
          parsedQuiz!,
          documentTitle,
          structure.questionsText,
          inputLang,
          estimatedTokens,
          structure.detectedTitle
        );
      }
      throw buildOfflineCloudError(explicitCloudReason || 'cloud model required');
    }
    if (pairAvailability !== 'available') {
      if (canDegradeWithoutAI) {
        console.warn(
          '[Leafwit] Study AI unavailable, showing parsed quiz:',
          new Error("Offline and Gemini Nano isn't ready")
        );
        return buildDegradedQuizPack(
          parsedQuiz!,
          documentTitle,
          structure.questionsText,
          inputLang,
          estimatedTokens,
          structure.detectedTitle
        );
      }
      const nanoReason =
        pairAvailability === 'downloading'
          ? 'Gemini Nano is still downloading'
          : "Gemini Nano isn't ready";
      throw buildOfflineCloudError(nanoReason);
    }
  }

  if (onRoutePreview) {
    const { sublabel } = buildPendingSublabel(
      modeToUse,
      pairAvailability,
      explicitCloudReason,
      offline
    );
    onRoutePreview({
      label: 'Growing your flashcards…',
      sublabel,
    });
  }

  const onDeviceConstraint = isQuizMode
    ? parsedQuiz!.hasAnswerKey
      ? QUIZ_ENRICHMENT_WITH_KEY_JSON_CONSTRAINT
      : QUIZ_ENRICHMENT_NO_KEY_JSON_CONSTRAINT
    : NOTES_STUDY_PACK_JSON_CONSTRAINT;

  const cloudSchema = isQuizMode
    ? parsedQuiz!.hasAnswerKey
      ? QUIZ_ENRICHMENT_WITH_KEY_CLOUD_SCHEMA
      : QUIZ_ENRICHMENT_NO_KEY_CLOUD_SCHEMA
    : NOTES_STUDY_PACK_CLOUD_SCHEMA;

  const parseModelResult = (rawText: string) =>
    isQuizMode
      ? mergeQuizEnrichmentPayload(
          rawText,
          parsedQuiz!,
          documentTitle,
          inputLang,
          outputLang,
          structure.questionsText,
          structure.detectedTitle
        )
      : normalizeNotesStudyPackPayload(
          rawText,
          documentTitle,
          inputLang,
          structure.questionsText,
          structure.detectedTitle
        );

  let ai: AI;
  let cloudModel: string;
  let parsed: Omit<StudyPackResult, 'route' | 'estimatedTokens'>;
  let finalRoute: InferenceRouteInfo & { source: 'on_device' | 'in_cloud' };
  let qualityNote: string | undefined;

  const createModelWithSchema = (
    mode: InferenceMode,
    constraint: object,
    schema: typeof cloudSchema
  ) =>
    mode === InferenceMode.PREFER_ON_DEVICE
      ? getGenerativeModel(ai, {
          mode: InferenceMode.PREFER_ON_DEVICE,
          onDeviceParams: {
            createOptions: {
              expectedInputs: [{ type: 'text', languages: [inputLang] }],
              expectedOutputs: [{ type: 'text', languages: [outputLang] }],
            },
            promptOptions: {
              responseConstraint: constraint,
            },
          },
          inCloudParams: {
            model: cloudModel,
            generationConfig: {
              temperature: 0.3,
              responseMimeType: 'application/json',
              responseSchema: schema,
            },
          },
        })
      : getGenerativeModel(ai, {
          mode: InferenceMode.ONLY_IN_CLOUD,
          inCloudParams: {
            model: cloudModel,
            generationConfig: {
              temperature: 0.3,
              responseMimeType: 'application/json',
              responseSchema: schema,
            },
          },
        });

  try {
    const firebaseCtx = ensureFirebaseAI();
    ai = firebaseCtx.ai;
    cloudModel = firebaseCtx.cloudModel;

    const model = createModelWithSchema(modeToUse, onDeviceConstraint, cloudSchema);
    const result = await model.generateContent(prompt);
    parsed = parseModelResult(result.response.text());

    const detailedReason =
      explicitCloudReason === 'Long document'
        ? `Long document (~${estimatedTokens} tokens) runs in the cloud.`
        : explicitCloudReason;

    finalRoute = mapResponseRoute(
      result.response.inferenceSource,
      modeToUse,
      estimatedTokens,
      detailedReason,
      pairAvailability
    );

    // Hybrid quality fallback when on-device returns an incomplete quiz
    const expectedQuizCount = isQuizMode
      ? Math.min(15, parsedQuiz!.questions.length)
      : 0;
    const isIncompleteOnDevice =
      finalRoute.source === 'on_device' &&
      (isQuizMode ? parsed.quiz.length < expectedQuizCount / 2 : parsed.quiz.length < 3);

    if (isIncompleteOnDevice) {
      if (!isBrowserOffline()) {
        const incompleteReason =
          'The on-device result was incomplete, so this ran in the cloud.';
        if (onRoutePreview) {
          onRoutePreview({
            label: 'Asking Gemini in the cloud…',
            sublabel: incompleteReason,
          });
        }
        const cloudFallbackModel = createModelWithSchema(
          InferenceMode.ONLY_IN_CLOUD,
          onDeviceConstraint,
          cloudSchema
        );
        const cloudResult = await cloudFallbackModel.generateContent(prompt);
        parsed = parseModelResult(cloudResult.response.text());
        finalRoute = {
          source: 'in_cloud',
          reason: incompleteReason,
          estimatedTokens,
        };
      } else {
        qualityNote = 'Some questions were skipped.';
      }
    }
  } catch (err) {
    if (canDegradeWithoutAI) {
      console.warn('[Leafwit] Study AI unavailable, showing parsed quiz:', err);
      return buildDegradedQuizPack(
        parsedQuiz!,
        documentTitle,
        structure.questionsText,
        inputLang,
        estimatedTokens,
        structure.detectedTitle
      );
    }
    throw err;
  }

  // Section 1, 3, 4: Language-check title, summary, instructions, explanations, flashcard backs, and passage labels
  const hasEmptySeededFlashcards = parsed.flashcards.some((fc) => !fc.back.trim());
  const proseAnalysis = await analyzeStudyProseLanguage(
    {
      title: parsed.title,
      summary: parsed.summary,
      instructions: parsed.quiz.map((q) => q.instruction),
      explanations: parsed.quiz.map((q) => q.explanation),
      flashcardBacks: parsed.flashcards.map((fc) => fc.back),
      passageLabels: parsed.passages?.map((p) => p.label),
    },
    outputLang,
    inputLang
  );

  let repairApplied = false;
  if (proseAnalysis.needsRepair || hasEmptySeededFlashcards) {
    const canRunRepair = finalRoute.source === 'on_device' || !isBrowserOffline();
    if (canRunRepair) {
      try {
        const repairMode =
          finalRoute.source === 'on_device'
            ? InferenceMode.PREFER_ON_DEVICE
            : InferenceMode.ONLY_IN_CLOUD;
        const repairModel = createModelWithSchema(
          repairMode,
          STUDY_LANGUAGE_REPAIR_JSON_CONSTRAINT,
          STUDY_LANGUAGE_REPAIR_CLOUD_SCHEMA as unknown as typeof cloudSchema
        );
        const repairPrompt = buildStudyLanguageRepairPrompt(parsed, outputLang, inputLang);
        const repairRes = await repairModel.generateContent(repairPrompt);
        parsed = applyStudyLanguageRepair(
          parsed,
          repairRes.response.text(),
          outputLang,
          parsedQuiz?.passages,
          proseAnalysis.flaggedFlashcardIndices
        );
        repairApplied = true;
      } catch {
        // Keep validated pack if repair call encounters an unexpected error
      }
    }
  }

  if (!repairApplied) {
    parsed = {
      ...parsed,
      flashcards: parsed.flashcards
        .map((fc, idx) => ({
          ...fc,
          back: cleanFlashcardBackForLanguage(
            fc.back,
            proseAnalysis.flaggedFlashcardIndices.has(idx)
          ),
        }))
        .filter((fc) => fc.front.trim() && fc.back.trim()),
    };
  } else {
    // Re-check any surviving flagged trailing parentheticals after repair and drop empty backs
    const postRepairCheck = await analyzeStudyProseLanguage(
      {
        title: parsed.title,
        summary: parsed.summary,
        instructions: [],
        explanations: [],
        flashcardBacks: parsed.flashcards.map((fc) => fc.back),
      },
      outputLang,
      inputLang
    );
    parsed = {
      ...parsed,
      flashcards: parsed.flashcards
        .map((fc, idx) => ({
          ...fc,
          back: cleanFlashcardBackForLanguage(
            fc.back,
            postRepairCheck.flaggedFlashcardIndices.has(idx)
          ),
        }))
        .filter((fc) => fc.front.trim() && fc.back.trim()),
    };
  }

  try {
    await recordUsage({
      at: Date.now(),
      feature: 'study_pack',
      source: finalRoute.source,
      chars: normalizedText.length,
    });
  } catch {
    // Never fail study pack generation if usage storage fails
  }

  return {
    ...parsed,
    sourceLanguage: inputLang,
    estimatedTokens,
    route: finalRoute,
    ...(qualityNote ? { qualityNote } : {}),
  };
}
