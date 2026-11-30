import { getLanguageName } from '../../shared/languages';
import type { NanoAvailability } from '../../types';

interface PromptLanguageExpected {
  type: 'text';
  languages?: string[];
}

interface PromptAvailabilityOptions {
  expectedInputs?: PromptLanguageExpected[];
  expectedOutputs?: PromptLanguageExpected[];
}

interface PromptMonitorTarget {
  addEventListener(
    type: 'downloadprogress',
    listener: (event: { loaded?: number; total?: number }) => void
  ): void;
}

interface GlobalLanguageModelAPI {
  availability(options?: PromptAvailabilityOptions): Promise<string>;
  create(options?: {
    expectedInputs?: PromptLanguageExpected[];
    expectedOutputs?: PromptLanguageExpected[];
    monitor?: (monitor: PromptMonitorTarget) => void;
  }): Promise<{ destroy(): void }>;
}

function getLanguageModelGlobal(): GlobalLanguageModelAPI | null {
  const g = globalThis as unknown as { LanguageModel?: GlobalLanguageModelAPI };
  return g.LanguageModel ?? null;
}

function normalizeAvailability(raw: string): NanoAvailability {
  switch (raw) {
    case 'available':
    case 'readily':
      return 'available';
    case 'downloadable':
    case 'after-download':
      return 'downloadable';
    case 'downloading':
      return 'downloading';
    default:
      return 'unavailable';
  }
}

export interface LanguagePairCheckResult {
  supported: boolean;
  availability: NanoAvailability;
  inputLang: string;
  outputLang: string;
  reason?: string;
}

/**
 * Checks general Gemini Nano availability on this Chrome installation (using English baseline).
 */
export async function checkBaseNanoAvailability(): Promise<NanoAvailability> {
  const lm = getLanguageModelGlobal();
  if (!lm || typeof lm.availability !== 'function') {
    return 'unsupported-browser';
  }

  try {
    const raw = await lm.availability({
      expectedInputs: [{ type: 'text', languages: ['en'] }],
      expectedOutputs: [{ type: 'text', languages: ['en'] }],
    });
    return normalizeAvailability(raw);
  } catch {
    return 'unavailable';
  }
}

/**
 * Verifies whether Chrome's built-in Gemini Nano supports the requested input -> output language pair
 * before Leafwit attempts `InferenceMode.PREFER_ON_DEVICE`.
 */
export async function checkLanguagePairAvailability(
  inputLanguageCode: string,
  outputLanguageCode: string
): Promise<LanguagePairCheckResult> {
  const inputLang = inputLanguageCode.toLowerCase().split('-')[0] || 'en';
  const outputLang = outputLanguageCode.toLowerCase().split('-')[0] || 'en';
  const pairLabel = `${getLanguageName(inputLang)} → ${getLanguageName(outputLang)}`;

  const lm = getLanguageModelGlobal();
  if (!lm || typeof lm.availability !== 'function') {
    return {
      supported: false,
      availability: 'unsupported-browser',
      inputLang,
      outputLang,
      reason: 'Chrome Prompt API (Gemini Nano) is unavailable in this browser.',
    };
  }

  const baseStatus = await checkBaseNanoAvailability();
  if (baseStatus === 'unavailable' || baseStatus === 'unsupported-browser') {
    return {
      supported: false,
      availability: baseStatus,
      inputLang,
      outputLang,
      reason: 'Gemini Nano is unavailable on this device.',
    };
  }

  try {
    const raw = await lm.availability({
      expectedInputs: [{ type: 'text', languages: [inputLang] }],
      expectedOutputs: [{ type: 'text', languages: [outputLang] }],
    });
    const availability = normalizeAvailability(raw);

    if (availability === 'unavailable') {
      return {
        supported: false,
        availability: 'unavailable',
        inputLang,
        outputLang,
        reason: `${pairLabel} runs in the cloud`,
      };
    }

    return {
      supported: true,
      availability,
      inputLang,
      outputLang,
    };
  } catch {
    return {
      supported: false,
      availability: 'unavailable',
      inputLang,
      outputLang,
      reason: `${pairLabel} runs in the cloud`,
    };
  }
}

/**
 * Triggers Gemini Nano model download on explicit user gesture and reports progress (0..100).
 */
export async function triggerNanoDownload(
  onProgress: (percent: number) => void,
  inputLanguageCode = 'en',
  outputLanguageCode = 'en'
): Promise<NanoAvailability> {
  const lm = getLanguageModelGlobal();
  if (!lm || typeof lm.create !== 'function') {
    return 'unsupported-browser';
  }

  const inputLang = inputLanguageCode === 'auto' ? 'en' : inputLanguageCode.toLowerCase().split('-')[0];
  const outputLang = outputLanguageCode.toLowerCase().split('-')[0] || 'en';

  const session = await lm.create({
    expectedInputs: [{ type: 'text', languages: [inputLang] }],
    expectedOutputs: [{ type: 'text', languages: [outputLang] }],
    monitor(m) {
      m.addEventListener('downloadprogress', (event) => {
        const loaded = typeof event.loaded === 'number' ? event.loaded : 0;
        const total = typeof event.total === 'number' && event.total > 0 ? event.total : 1;
        // Chrome Prompt API reports `loaded` in [0..1] in newer builds, or bytes when `total` > 1
        const ratio = event.total && event.total > 1 ? loaded / total : loaded;
        const pct = Math.max(0, Math.min(100, Math.round(ratio * 100)));
        onProgress(pct);
      });
    },
  });

  session.destroy();
  return checkBaseNanoAvailability();
}
