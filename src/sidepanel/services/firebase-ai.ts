import { initializeApp, type FirebaseApp } from 'firebase/app';
import { CustomProvider, initializeAppCheck, type AppCheck } from 'firebase/app-check';
import {
  getAI,
  getGenerativeModel,
  GoogleAIBackend,
  InferenceMode,
  InferenceSource,
  type AI,
  type GenerateContentResult,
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
export const FALLBACK_CLOUD_MODEL = 'gemini-3.5-flash-lite';
export const ON_DEVICE_TIMEOUT_MS = 180_000;
export const CLOUD_EXPLAIN_TIMEOUT_MS = 30_000;
export const CLOUD_LONG_TIMEOUT_MS = 90_000;
const RETRY_DELAY_MS = 1_000;

const LOCAL_TIMEOUT_SYMBOL = Symbol('leafwit_local_timeout');
const USER_CANCEL_SYMBOL = Symbol('leafwit_user_cancel');

function createLocalTimeoutError(timeoutMs: number): Error {
  const err = new Error(`Request timed out after ${timeoutMs}ms`);
  err.name = 'TimeoutError';
  (err as Error & { [LOCAL_TIMEOUT_SYMBOL]?: boolean })[LOCAL_TIMEOUT_SYMBOL] = true;
  return err;
}

function isLocalTimeoutError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      (err as { [LOCAL_TIMEOUT_SYMBOL]?: boolean })[LOCAL_TIMEOUT_SYMBOL]
  );
}

function createUserCancelError(): Error {
  const err = new Error('Request cancelled');
  err.name = 'AbortError';
  (err as Error & { [USER_CANCEL_SYMBOL]?: boolean })[USER_CANCEL_SYMBOL] = true;
  return err;
}

function isUserCancelError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      (err as { [USER_CANCEL_SYMBOL]?: boolean })[USER_CANCEL_SYMBOL]
  );
}

interface ResilientModelLike {
  generateContent: (
    prompt: string,
    options?: { signal?: AbortSignal; timeout?: number }
  ) => Promise<GenerateContentResult>;
}

function getErrorMessageAndCode(err: unknown): {
  message: string;
  code: string;
  name: string;
  status?: number;
} {
  if (!err || typeof err !== 'object') {
    return { message: String(err ?? ''), code: '', name: '' };
  }
  const e = err as {
    message?: unknown;
    code?: unknown;
    name?: unknown;
    status?: unknown;
    customErrorData?: { status?: unknown };
  };
  const message = typeof e.message === 'string' ? e.message : String(err);
  const code = typeof e.code === 'string' ? e.code : '';
  const name = typeof e.name === 'string' ? e.name : '';

  let status: number | undefined;
  if (typeof e.customErrorData?.status === 'number') {
    status = e.customErrorData.status;
  } else if (typeof e.status === 'number') {
    status = e.status;
  } else {
    const statusMatch =
      message.match(/\[(\d{3})\b/) ??
      message.match(/\bHTTP\s+status\s*:\s*(\d{3})\b/i) ??
      message.match(/\bstatus\s*[:=]\s*(\d{3})\b/i);
    if (statusMatch) {
      status = Number(statusMatch[1]);
    }
  }

  return { message, code, name, status };
}

function isAppCheckOrPermissionError(err: unknown): boolean {
  const { message, code, status } = getErrorMessageAndCode(err);
  if (status === 401 || status === 403) {
    return true;
  }
  const combined = `${code} ${message}`;
  return /app[\s-]?check|appcheck|permission[_\s-]?denied|unauthenticated|unauthorized|forbidden|api\s*key\s+not\s+valid|invalid\s+api\s*key/i.test(
    combined
  );
}

function isNonRetryableError(err: unknown): boolean {
  const { status } = getErrorMessageAndCode(err);
  if (status === 400 || status === 401 || status === 403 || status === 404) {
    return true;
  }
  return isAppCheckOrPermissionError(err);
}

function isTransientCloudError(err: unknown): boolean {
  if (isUserCancelError(err) || isNonRetryableError(err)) {
    return false;
  }
  if (isLocalTimeoutError(err)) {
    return true;
  }
  const { message, code, name, status } = getErrorMessageAndCode(err);
  if (status === 429 || status === 500 || status === 503) {
    return true;
  }
  if (name === 'TimeoutError' || name === 'AbortError') {
    return true;
  }
  const combined = `${code} ${message}`;
  return /\b(429|500|503)\b|rate[\s-]?limit|resource[\s-]?exhausted|deadline|timed?\s*out|timeout|high\s+demand|overloaded|service\s+unavailable|internal\s+server\s+error|temporarily\s+unavailable/i.test(
    combined
  );
}

function isTimeoutError(err: unknown): boolean {
  if (isUserCancelError(err) || isNonRetryableError(err)) {
    return false;
  }
  if (isLocalTimeoutError(err)) {
    return true;
  }
  const { message, code, name } = getErrorMessageAndCode(err);
  if (name === 'TimeoutError' || name === 'AbortError') {
    return true;
  }
  return /deadline|timed?\s*out|timeout/i.test(`${code} ${message}`);
}

function isNetworkError(err: unknown): boolean {
  if (isBrowserOffline()) {
    return true;
  }
  const { message, code, name, status } = getErrorMessageAndCode(err);
  if (status !== undefined) {
    return false;
  }
  const combined = `${name} ${code} ${message}`;
  return /failed\s+to\s+fetch|fetch\s+failed|network\s*error|networkerror|err_internet_disconnected|err_name_not_resolved|err_network|econnrefused|enotfound|econnreset|load\s+failed|offline/i.test(
    combined
  );
}

export function mapAIErrorToFriendlyMessage(err: unknown): string {
  if (isAppCheckOrPermissionError(err)) {
    return "Leafwit couldn't verify this build with Firebase.";
  }
  if (isTransientCloudError(err)) {
    return 'Gemini is busy right now. Try again in a moment.';
  }
  if (isNetworkError(err)) {
    return "Couldn't reach Gemini. Check your connection and try again.";
  }
  return 'Something went wrong. Try again.';
}

function toFriendlyAIError(err: unknown): Error {
  console.warn('[Leafwit] AI request failed:', err);
  return new Error(mapAIErrorToFriendlyMessage(err));
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createUserCancelError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timerId);
      reject(createUserCancelError());
    };
    const timerId = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function runAttemptWithTimeout<T>(
  attempt: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<T> {
  if (externalSignal?.aborted) {
    throw createUserCancelError();
  }

  const controller = new AbortController();
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let onExternalAbort: (() => void) | undefined;

  const attemptPromise = Promise.resolve().then(() => attempt(controller.signal));
  attemptPromise.catch(() => {});

  const guardPromise = new Promise<never>((_, reject) => {
    timerId = setTimeout(() => {
      controller.abort();
      reject(createLocalTimeoutError(timeoutMs));
    }, timeoutMs);

    if (externalSignal) {
      onExternalAbort = () => {
        controller.abort();
        reject(createUserCancelError());
      };
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  });

  try {
    return await Promise.race([attemptPromise, guardPromise]);
  } finally {
    if (timerId !== undefined) {
      clearTimeout(timerId);
    }
    if (externalSignal && onExternalAbort) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

/**
 * Resilient wrapper used by every `generateContent` call:
 * - PREFER_ON_DEVICE: 180s timeout. If our timeout fires, throw immediately (no retry).
 * - ONLY_IN_CLOUD: 30s (explain) or 90s (Go deeper / study pack / quality fallback / repair).
 *   If a timeout fires, skip the same-model retry and try FALLBACK_CLOUD_MODEL once.
 * - Other transient errors (500, 503, 429/rate limit, "high demand", "overloaded"):
 *   wait 1s and retry once with the same model, then try FALLBACK_CLOUD_MODEL once.
 * - Never retries 400/401/403/404, App Check errors, or user cancellations.
 */
export async function generateContentWithResilience(options: {
  mode: InferenceMode;
  cloudModel: string;
  prompt: string;
  buildModel: (modelName: string) => ResilientModelLike;
  cloudTimeoutMs?: number;
  retryDelayMs?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<GenerateContentResult> {
  const {
    mode,
    cloudModel,
    prompt,
    buildModel,
    cloudTimeoutMs = CLOUD_LONG_TIMEOUT_MS,
    retryDelayMs = RETRY_DELAY_MS,
    timeoutMs,
    signal,
  } = options;

  const effectiveTimeoutMs =
    timeoutMs ??
    (mode === InferenceMode.PREFER_ON_DEVICE ? ON_DEVICE_TIMEOUT_MS : cloudTimeoutMs);

  const callModel = (modelName: string) =>
    runAttemptWithTimeout(
      (attemptSignal) =>
        buildModel(modelName).generateContent(prompt, {
          signal: attemptSignal,
          timeout: effectiveTimeoutMs,
        }),
      effectiveTimeoutMs,
      signal
    );

  try {
    return await callModel(cloudModel);
  } catch (firstErr) {
    if (isUserCancelError(firstErr) || !isTransientCloudError(firstErr)) {
      throw firstErr;
    }
    if (mode === InferenceMode.PREFER_ON_DEVICE && isLocalTimeoutError(firstErr)) {
      console.warn(`[Leafwit] On-device-preferred request timed out after ${effectiveTimeoutMs}ms:`, firstErr);
      throw firstErr;
    }
    if (mode === InferenceMode.ONLY_IN_CLOUD && isTimeoutError(firstErr)) {
      if (cloudModel === FALLBACK_CLOUD_MODEL) {
        throw firstErr;
      }
      console.warn(
        `[Leafwit] Cloud request timed out on ${cloudModel}, switching directly to ${FALLBACK_CLOUD_MODEL}:`,
        firstErr
      );
      return await callModel(FALLBACK_CLOUD_MODEL);
    }
    console.warn(`[Leafwit] Transient error on ${cloudModel}, retrying in ${retryDelayMs}ms:`, firstErr);
  }

  await sleep(retryDelayMs, signal);

  try {
    return await callModel(cloudModel);
  } catch (secondErr) {
    if (isUserCancelError(secondErr) || !isTransientCloudError(secondErr)) {
      throw secondErr;
    }
    if (mode === InferenceMode.PREFER_ON_DEVICE && isLocalTimeoutError(secondErr)) {
      throw secondErr;
    }
    if (cloudModel === FALLBACK_CLOUD_MODEL) {
      throw secondErr;
    }
    console.warn(
      `[Leafwit] Retry failed on ${cloudModel}, trying fallback ${FALLBACK_CLOUD_MODEL}:`,
      secondErr
    );
  }

  return await callModel(FALLBACK_CLOUD_MODEL);
}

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
  feature: 'explain' | 'subtitle' = 'explain',
  signal?: AbortSignal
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

  let result: GenerateContentResult;
  let parsed: Omit<ExplainResult, 'route'>;
  try {
    const { ai, cloudModel } = ensureFirebaseAI();

    result = await generateContentWithResilience({
      mode: modeToUse,
      cloudModel,
      prompt,
      cloudTimeoutMs: CLOUD_EXPLAIN_TIMEOUT_MS,
      signal,
      buildModel: (modelName) =>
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
                model: modelName,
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
                model: modelName,
                generationConfig: {
                  temperature: 0.3,
                  responseMimeType: 'application/json',
                  responseSchema: EXPLAIN_CLOUD_SCHEMA,
                },
              },
            }),
    });
    const rawText = result.response.text();
    parsed = normalizeExplainPayload(rawText, inputLang);
  } catch (err) {
    if (isUserCancelError(err)) throw err;
    throw toFriendlyAIError(err);
  }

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
  settings: UserSettings,
  signal?: AbortSignal
): Promise<GoDeeperResult> {
  if (isBrowserOffline()) {
    throw buildOfflineCloudError(mode === 'rewrite' ? 'level rewrite' : 'detailed grammar');
  }

  const estimatedTokens = estimateTokenCount(text);
  const inputLang = await detectSourceLanguageCode(text, settings.learningLanguage);
  const prompt = buildGoDeeperPrompt(text, mode, inputLang, settings);

  let result: GenerateContentResult;
  let parsed: Omit<GoDeeperResult, 'route'>;
  try {
    const { ai, cloudModel } = ensureFirebaseAI();

    result = await generateContentWithResilience({
      mode: InferenceMode.ONLY_IN_CLOUD,
      cloudModel,
      prompt,
      cloudTimeoutMs: CLOUD_LONG_TIMEOUT_MS,
      signal,
      buildModel: (modelName) =>
        getGenerativeModel(ai, {
          mode: InferenceMode.ONLY_IN_CLOUD,
          inCloudParams: {
            model: modelName,
            generationConfig: {
              temperature: mode === 'rewrite' ? 0.5 : 0.35,
              responseMimeType: 'application/json',
              responseSchema: GO_DEEPER_CLOUD_SCHEMA,
            },
          },
        }),
    });
    parsed = normalizeGoDeeperPayload(result.response.text(), mode);
  } catch (err) {
    if (isUserCancelError(err)) throw err;
    throw toFriendlyAIError(err);
  }

  const finalRoute = mapResponseRoute(
    result.response.inferenceSource,
    InferenceMode.ONLY_IN_CLOUD,
    estimatedTokens,
    mode === 'rewrite'
      ? `Level-adapted (${settings.learnerLevel}) rewrite runs in the cloud.`
      : 'Detailed grammar analysis runs in the cloud.'
  );

  try {
    await recordUsage({
      at: Date.now(),
      feature: 'go_deeper',
      source: finalRoute.source,
      chars: text.length,
    });
  } catch {
    // Never fail a deep-dive result if usage storage fails
  }

  return {
    ...parsed,
    route: finalRoute,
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
  providedStructure?: DocumentStructure,
  signal?: AbortSignal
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
    schema: typeof cloudSchema,
    modelName: string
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
            model: modelName,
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
            model: modelName,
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

    const result = await generateContentWithResilience({
      mode: modeToUse,
      cloudModel,
      prompt,
      cloudTimeoutMs: CLOUD_LONG_TIMEOUT_MS,
      signal,
      buildModel: (modelName) =>
        createModelWithSchema(modeToUse, onDeviceConstraint, cloudSchema, modelName),
    });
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
        const cloudResult = await generateContentWithResilience({
          mode: InferenceMode.ONLY_IN_CLOUD,
          cloudModel,
          prompt,
          cloudTimeoutMs: CLOUD_LONG_TIMEOUT_MS,
          signal,
          buildModel: (modelName) =>
            createModelWithSchema(
              InferenceMode.ONLY_IN_CLOUD,
              onDeviceConstraint,
              cloudSchema,
              modelName
            ),
        });
        parsed = parseModelResult(cloudResult.response.text());
        finalRoute = mapResponseRoute(
          cloudResult.response.inferenceSource,
          InferenceMode.ONLY_IN_CLOUD,
          estimatedTokens,
          incompleteReason
        );
      } else {
        qualityNote = 'Some questions were skipped.';
      }
    }
  } catch (err) {
    if (isUserCancelError(err)) throw err;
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
    throw toFriendlyAIError(err);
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
        const repairPrompt = buildStudyLanguageRepairPrompt(parsed, outputLang, inputLang);
        const repairRes = await generateContentWithResilience({
          mode: repairMode,
          cloudModel,
          prompt: repairPrompt,
          cloudTimeoutMs: CLOUD_LONG_TIMEOUT_MS,
          signal,
          buildModel: (modelName) =>
            createModelWithSchema(
              repairMode,
              STUDY_LANGUAGE_REPAIR_JSON_CONSTRAINT,
              STUDY_LANGUAGE_REPAIR_CLOUD_SCHEMA as unknown as typeof cloudSchema,
              modelName
            ),
        });
        parsed = applyStudyLanguageRepair(
          parsed,
          repairRes.response.text(),
          outputLang,
          parsedQuiz?.passages,
          proseAnalysis.flaggedFlashcardIndices
        );
        repairApplied = true;
      } catch (repairErr) {
        if (isUserCancelError(repairErr)) throw repairErr;
        console.warn('[Leafwit] Study language repair failed, keeping validated pack:', repairErr);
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
