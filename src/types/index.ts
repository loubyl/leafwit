export type LearnerLevel = 'beginner' | 'intermediate' | 'advanced';

export type InferenceSourceBadge = 'on_device' | 'in_cloud' | 'none';

export interface InferenceRouteInfo {
  source: InferenceSourceBadge;
  /** Human-readable explanation when cloud was chosen or fallen back to */
  reason?: string;
  estimatedTokens?: number;
}

export interface UserSettings {
  /** BCP-47 language code (e.g. 'ja', 'en', 'es') or 'auto' */
  learningLanguage: string;
  /** BCP-47 language code for web-page explanations (defaults to browser language) */
  explainLanguage: string;
  learnerLevel: LearnerLevel;
  onboardingComplete: boolean;
  /** Phase 2: Subtitle Mode toggle on YouTube / Netflix */
  subtitleModeEnabled: boolean;
  /** Phase 2: Target translation/explanation language for Subtitle Mode (defaults to browser language, configurable) */
  subtitleExplainLanguage: string;
}

export interface KeyWordItem {
  term: string;
  /** Reading/pronunciation (hiragana + romaji for Japanese, pinyin/phonetics when helpful, or empty if redundant) */
  reading: string;
  meaning: string;
  partOfSpeech?: string;
}

export interface ExplainResult {
  sourceLanguage: string;
  translation: string;
  meaning: string;
  keyWords: KeyWordItem[];
  grammarNote: string;
  route: InferenceRouteInfo;
}

export type GoDeeperMode = 'grammar' | 'rewrite';

export interface GoDeeperResult {
  mode: GoDeeperMode;
  title: string;
  explanation: string;
  rewrittenText?: string;
  rewrittenTranslation?: string;
  tips: string[];
  route: InferenceRouteInfo;
}

export interface PendingSelection {
  id: string;
  text: string;
  pageTitle: string;
  pageUrl: string;
  createdAt: number;
  sourceType: 'webpage' | 'subtitle';
  videoTimestamp?: string;
  /** Optional warning/notice (e.g. when Netflix renders Japanese subtitles as SVG/images) */
  notice?: string;
}

export type SrsRating = 'again' | 'good' | 'easy';

export interface ReviewCard {
  id: string;
  /** Full selected sentence, subtitle line, or flashcard front */
  front: string;
  /** Translation or flashcard answer */
  back: string;
  meaning?: string;
  keyWords?: KeyWordItem[];
  grammarNote?: string;
  sourceLanguage: string;
  explainLanguage: string;
  contextTitle?: string;
  contextUrl?: string;
  videoTimestamp?: string;
  cardType: 'sentence' | 'flashcard' | 'subtitle';
  createdAt: number;
  dueAt: number;
  intervalDays: number;
  easeFactor: number;
  repetitions: number;
  lapses: number;
}

export interface GeneratedFlashcard {
  front: string;
  back: string;
  hint?: string;
}

export interface QuizPassage {
  id: string;
  label: string;
  text: string;
}

export interface QuizQuestion {
  /** 1-based question number from the source practice test when available */
  number?: number;
  /** Question instruction written in the explanation language */
  instruction: string;
  /** Verbatim target-language sentence, blank sentence, or tested term */
  stem: string;
  /** Optional ID referencing a shared passage in `StudyPackResult.passages` */
  passageId?: string;
  options: string[];
  correctIndex: number;
  explanation: string;
}

export interface DocumentStructure {
  kind: 'quiz' | 'notes';
  questionCount: number;
  hasAnswerKey: boolean;
  questionsText: string;
  answerKeyText?: string;
  detectedTitle?: string;
}

export interface StudyPackResult {
  title: string;
  summary: string;
  sourceLanguage: string;
  flashcards: GeneratedFlashcard[];
  passages?: QuizPassage[];
  quiz: QuizQuestion[];
  estimatedTokens: number;
  route: InferenceRouteInfo;
  qualityNote?: string;
  aiCheckedAnswers?: boolean;
  droppedQuestionsCount?: number;
}

export type NanoAvailability =
  | 'available'
  | 'downloadable'
  | 'downloading'
  | 'unavailable'
  | 'unsupported-browser';

export type UsageFeature = 'explain' | 'subtitle' | 'go_deeper' | 'study_pack';

export interface UsageLogEntry {
  at: number;
  feature: UsageFeature;
  source: 'on_device' | 'in_cloud';
  chars: number;
}

export interface UsageSummary {
  onDevice: number;
  cloud: number;
  total: number;
  charsOnDevice: number;
}

export interface NanoStatusState {
  availability: NanoAvailability;
  downloadProgress?: number;
  pairSupported?: boolean;
  pairMessage?: string;
}

export type ExtensionMessage =
  | {
      type: 'LEAFWIT_OPEN_WITH_SELECTION';
      payload: {
        text: string;
        pageTitle: string;
        pageUrl: string;
        sourceType: 'webpage' | 'subtitle';
        videoTimestamp?: string;
        notice?: string;
      };
    }
  | {
      type: 'LEAFWIT_OPEN_SUBTITLE_NOTICE';
      payload: {
        pageTitle: string;
        pageUrl: string;
        videoTimestamp?: string;
        notice: string;
      };
    }
  | {
      type: 'LEAFWIT_SELECTION_SAVED';
      payload: PendingSelection;
    }
  | {
      type: 'LEAFWIT_CONTEXT_MENU_FEEDBACK';
      payload: {
        text: string;
      };
    };
