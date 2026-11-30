import { useMemo, useRef, useState } from 'react';
import {
  estimateTokenCount,
  getLanguageName,
  MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT,
  ON_DEVICE_STUDY_DOC_TOKEN_LIMIT,
} from '../../shared/languages';
import type {
  GeneratedFlashcard,
  NanoAvailability,
  StudyPackResult,
  UserSettings,
} from '../../types';
import {
  analyzeDocumentStructure,
  extractTextFromFile,
  normalizeCjkAndCompatibility,
  STUDY_FILE_TOO_LARGE_MESSAGE,
} from '../services/document-parser';
import {
  generateStudyPackWithHybridAI,
  type LoadingRoutePreview,
} from '../services/firebase-ai';
import { reshuffleQuizQuestions } from '../services/prompts';
import { Icon } from './Icons';
import { InferenceBadge } from './InferenceBadge';
import { LoadingCard } from './LoadingCard';

interface PrivateReviewTabProps {
  settings: UserSettings;
  nanoAvailability: NanoAvailability;
  pairSupported: boolean;
  pairReason?: string;
  isOnline: boolean;
  onSaveFlashcards: (
    cards: GeneratedFlashcard[],
    packTitle: string,
    sourceLanguage: string
  ) => Promise<void>;
  onAnnounce: (msg: string) => void;
}

interface PreviousStudySnapshot {
  pack: StudyPackResult | null;
  savedCardIndices: Record<number, boolean>;
  savedAll: boolean;
  selectedAnswers: Record<number, number>;
}

const LOADING_FADE_OUT_MS = 150;

function capitalize(str: string): string {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

/**
 * Step 7: When a stem ends with a quoted target `「X」` and `X` also appears earlier in the sentence,
 * wraps `X` in `<mark className="kw-mark">` and drops the trailing `「X」`.
 */
export function renderStemWithHighlight(stem: string): React.ReactNode {
  const trailingQuoteMatch = stem.match(/^([\s\S]+?)\s*「([^」]+)」\s*$/);
  if (!trailingQuoteMatch) {
    return stem;
  }
  const sentence = trailingQuoteMatch[1];
  const target = trailingQuoteMatch[2];
  if (!target) {
    return stem;
  }
  const idx = sentence.indexOf(target);
  if (idx === -1) {
    return stem;
  }

  return (
    <>
      {sentence.slice(0, idx)}
      <mark className="kw-mark">{target}</mark>
      {sentence.slice(idx + target.length)}
    </>
  );
}

export function PrivateReviewTab({
  settings,
  nanoAvailability,
  pairSupported,
  pairReason,
  isOnline,
  onSaveFlashcards,
  onAnnounce,
}: PrivateReviewTabProps) {
  const [docTitle, setDocTitle] = useState('');
  const [pdfDetectedTitle, setPdfDetectedTitle] = useState<string | undefined>(undefined);
  const [notesText, setNotesText] = useState('');
  const [parsingFile, setParsingFile] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [exitingStudy, setExitingStudy] = useState(false);
  const [studyPreview, setStudyPreview] = useState<LoadingRoutePreview>({
    label: 'Growing your flashcards…',
    sublabel: 'Private and offline-friendly',
  });
  const [error, setError] = useState<string | null>(null);
  const [pack, setPack] = useState<StudyPackResult | null>(null);
  const [packKey, setPackKey] = useState(0);

  const [savedCardIndices, setSavedCardIndices] = useState<Record<number, boolean>>({});
  const [savedAll, setSavedAll] = useState(false);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<number, number>>({});

  const studyReqIdRef = useRef(0);
  const studyAbortRef = useRef<AbortController | null>(null);
  const prevStudySnapshotRef = useRef<PreviousStudySnapshot | null>(null);

  const structure = useMemo(() => {
    const base = analyzeDocumentStructure(notesText);
    return pdfDetectedTitle ? { ...base, detectedTitle: pdfDetectedTitle } : base;
  }, [notesText, pdfDetectedTitle]);
  const rawEstimatedTokens = useMemo(
    () => (notesText.trim() ? estimateTokenCount(notesText) : 0),
    [notesText]
  );
  const estimatedTokens = useMemo(() => {
    if (!notesText.trim()) return 0;
    const effective =
      structure.hasAnswerKey && structure.answerKeyText
        ? `${structure.questionsText}\n\n${structure.answerKeyText}`
        : structure.questionsText;
    return estimateTokenCount(effective || notesText);
  }, [notesText, structure]);
  const exceedsMaxCloudBudget =
    Math.max(rawEstimatedTokens, estimatedTokens) > MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT;
  const willExceedOnDeviceBudget = estimatedTokens > ON_DEVICE_STUDY_DOC_TOKEN_LIMIT;

  const detectionChipLabel = useMemo(() => {
    if (!notesText.trim()) return null;
    if (structure.kind === 'quiz') {
      const countText = `${structure.questionCount} ${
        structure.questionCount === 1 ? 'question' : 'questions'
      }`;
      return `Practice test · ${countText}${
        structure.hasAnswerKey ? ' · answer key found' : ''
      }`;
    }
    return 'Notes';
  }, [notesText, structure]);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setParsingFile(true);
    setError(null);
    try {
      const extracted = await extractTextFromFile(file);
      setDocTitle(extracted.title);
      setPdfDetectedTitle(extracted.structure.detectedTitle);
      setNotesText(extracted.text);
      onAnnounce(
        `Loaded ${file.name}${extracted.pageCount ? ` (${extracted.pageCount} pages)` : ''} locally.`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not read uploaded file.');
    } finally {
      setParsingFile(false);
      e.target.value = '';
    }
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!notesText.trim() || generating) return;

    if (exceedsMaxCloudBudget) {
      setError(STUDY_FILE_TOO_LARGE_MESSAGE);
      onAnnounce(STUDY_FILE_TOO_LARGE_MESSAGE);
      return;
    }

    prevStudySnapshotRef.current = {
      pack,
      savedCardIndices,
      savedAll,
      selectedAnswers,
    };

    const reqId = ++studyReqIdRef.current;
    studyAbortRef.current?.abort();
    const studyController = new AbortController();
    studyAbortRef.current = studyController;

    const initialDeviceReady =
      !willExceedOnDeviceBudget && nanoAvailability === 'available' && pairSupported;
    setStudyPreview({
      label: 'Growing your flashcards…',
      sublabel: willExceedOnDeviceBudget
        ? 'Long document'
        : initialDeviceReady
          ? !isOnline
            ? 'Offline · running on this device'
            : 'Private and offline-friendly'
          : pairReason || "Gemini Nano isn't available on this device",
    });

    setExitingStudy(false);
    setGenerating(true);
    setError(null);
    setPack(null);
    setSavedCardIndices({});
    setSavedAll(false);
    setSelectedAnswers({});

    try {
      const res = await generateStudyPackWithHybridAI(
        notesText,
        docTitle || 'Study notes',
        settings,
        (preview) => {
          if (studyReqIdRef.current === reqId) {
            setStudyPreview(preview);
          }
        },
        structure,
        studyController.signal
      );

      if (studyReqIdRef.current !== reqId) return;

      setExitingStudy(true);
      await new Promise((resolve) => window.setTimeout(resolve, LOADING_FADE_OUT_MS));
      if (studyReqIdRef.current !== reqId) return;

      setGenerating(false);
      setExitingStudy(false);
      setPackKey((k) => k + 1);
      setPack(res);
      onAnnounce(
        `Generated ${res.flashcards.length} flashcards and ${res.quiz.length} quiz questions.`
      );
    } catch (err) {
      if (studyReqIdRef.current !== reqId) return;
      setGenerating(false);
      setExitingStudy(false);
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelGenerate = () => {
    studyReqIdRef.current += 1;
    studyAbortRef.current?.abort();
    studyAbortRef.current = null;
    setGenerating(false);
    setExitingStudy(false);
    const snap = prevStudySnapshotRef.current;
    if (snap) {
      setPack(snap.pack);
      setSavedCardIndices(snap.savedCardIndices);
      setSavedAll(snap.savedAll);
      setSelectedAnswers(snap.selectedAnswers);
    }
    onAnnounce('Cancelled study pack generation.');
  };

  const handleSaveSingleCard = async (card: GeneratedFlashcard, idx: number) => {
    if (!pack) return;
    await onSaveFlashcards([card], pack.title, pack.sourceLanguage);
    setSavedCardIndices((prev) => ({ ...prev, [idx]: true }));
    onAnnounce('Flashcard saved to deck.');
  };

  const handleSaveAllCards = async () => {
    if (!pack || pack.flashcards.length === 0) return;
    await onSaveFlashcards(pack.flashcards, pack.title, pack.sourceLanguage);
    setSavedAll(true);
    onAnnounce(`Saved all ${pack.flashcards.length} flashcards to deck.`);
  };

  const handleTryQuizAgain = () => {
    if (!pack || pack.quiz.length === 0) return;
    setSelectedAnswers({});
    setPack((prev) =>
      prev
        ? {
            ...prev,
            quiz: reshuffleQuizQuestions(prev.quiz),
          }
        : prev
    );
    onAnnounce('Quiz reset with reshuffled options.');
  };

  const answeredCount = Object.keys(selectedAnswers).length;
  const correctCount = pack
    ? pack.quiz.reduce(
        (acc, q, idx) => (selectedAnswers[idx] === q.correctIndex ? acc + 1 : acc),
        0
      )
    : 0;

  return (
    <div className="tab-stack">
      <div className="surface-card">
        <h2 className="card-section-title">Private review</h2>
        <p className="helper-text">
          Paste notes or upload a PDF or TXT file. Compact documents stay on-device with Gemini
          Nano; larger documents fall back to Gemini Cloud.
        </p>

        <form onSubmit={handleGenerate}>
          <div className="field-group">
            <label htmlFor="study-file-upload" className="field-label">
              Upload PDF or TXT
            </label>
            <input
              id="study-file-upload"
              type="file"
              accept=".pdf,.txt,.md,text/plain,application/pdf"
              className="text-input file-input"
              onChange={handleFileChange}
              disabled={parsingFile || generating}
            />
          </div>

          <div className="field-group">
            <label htmlFor="study-doc-title" className="field-label">
              Topic title (optional)
            </label>
            <input
              id="study-doc-title"
              type="text"
              className="text-input"
              placeholder="e.g. JLPT N3 particles"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
            />
          </div>

          <div className="field-group">
            <label htmlFor="study-notes-textarea" className="field-label">
              Study notes
            </label>
            <span id="study-token-hint" className="field-hint">
              {notesText.trim() ? (
                <>
                  ~{Math.max(rawEstimatedTokens, estimatedTokens)} est. tokens ·{' '}
                  {exceedsMaxCloudBudget
                    ? `Above ${MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT.toLocaleString()} token limit — try a shorter section`
                    : willExceedOnDeviceBudget
                      ? `Above ${ON_DEVICE_STUDY_DOC_TOKEN_LIMIT} token limit → Cloud`
                      : pairSupported
                        ? 'Fits on-device Gemini Nano budget'
                        : 'Language pair routes to Cloud'}
                </>
              ) : (
                `Up to ${ON_DEVICE_STUDY_DOC_TOKEN_LIMIT} est. tokens prefers On-device.`
              )}
            </span>
            <textarea
              id="study-notes-textarea"
              className="textarea-input"
              rows={5}
              aria-describedby="study-token-hint"
              placeholder="Paste your study notes, vocabulary list, or article excerpt…"
              value={notesText}
              onChange={(e) => {
                setPdfDetectedTitle(undefined);
                setNotesText(normalizeCjkAndCompatibility(e.target.value));
              }}
            />
          </div>

          {detectionChipLabel && (
            <div className="mb-3">
              <span className="meta-chip" data-testid="study-detection-chip">
                {detectionChipLabel}
              </span>
            </div>
          )}

          <div className="btn-row">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!notesText.trim() || parsingFile || generating}
            >
              {parsingFile ? 'Reading file…' : 'Generate flashcards & quiz'}
            </button>
            {notesText && (
              <button
                type="button"
                className="btn btn-ghost"
                disabled={generating}
                onClick={() => {
                  setNotesText('');
                  setDocTitle('');
                  setPdfDetectedTitle(undefined);
                  setPack(null);
                }}
              >
                Clear
              </button>
            )}
          </div>
        </form>
      </div>

      {generating && (
        <LoadingCard
          label={studyPreview.label}
          sublabel={studyPreview.sublabel}
          exiting={exitingStudy}
          onCancel={handleCancelGenerate}
        />
      )}

      {error && (
        <div className="error-banner" role="alert">
          <Icon name="alert-circle" size={18} />
          <span>{error}</span>
        </div>
      )}

      {pack && !generating && (
        <>
          <article
            key={`pack-${packKey}`}
            className="surface-card result-card-enter"
            aria-labelledby="pack-summary-heading"
          >
            <div className="chip-row">
              <div className="chip-group">
                <span className="meta-chip">
                  {getLanguageName(pack.sourceLanguage)} →{' '}
                  {getLanguageName(settings.explainLanguage)}
                </span>
                <span className="meta-chip">{capitalize(settings.learnerLevel)}</span>
              </div>
              <InferenceBadge route={pack.route} />
            </div>

            <h3 id="pack-summary-heading" className="sentence-title">
              {pack.title}
            </h3>
            <p className="source-line">
              {pack.flashcards.length > 0
                ? `${pack.flashcards.length} flashcards · ${pack.quiz.length} quiz questions`
                : `${pack.quiz.length} quiz questions`}
            </p>

            {pack.summary && (
              <>
                <hr className="card-divider" />
                <p className="translation-text">{pack.summary}</p>
              </>
            )}

            <div className="meta-grid">
              <div className="meta-item">
                <Icon name="languages" size={18} />
                <span>
                  {getLanguageName(pack.sourceLanguage)} →{' '}
                  {getLanguageName(settings.explainLanguage)}
                </span>
              </div>
              <div className="meta-item">
                <Icon name="signal" size={18} />
                <span>~{pack.estimatedTokens} tokens</span>
              </div>
            </div>

            {pack.route.reason && <p className="route-reason">{pack.route.reason}</p>}
            {pack.qualityNote && pack.qualityNote !== pack.route.reason && (
              <p className="route-reason">{pack.qualityNote}</p>
            )}
          </article>

          {pack.flashcards.length > 0 && (
            <section
              key={`fc-${packKey}`}
              className="surface-card result-card-enter"
              aria-labelledby="pack-flashcards-heading"
            >
              <div className="row-between mb-3">
                <h3 id="pack-flashcards-heading" className="section-label mb-0">
                  Flashcards ({pack.flashcards.length})
                </h3>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  disabled={savedAll}
                  onClick={handleSaveAllCards}
                >
                  {savedAll ? (
                    <>
                      <Icon name="check" size={14} />
                      <span>Saved all</span>
                    </>
                  ) : (
                    <>
                      <Icon name="bookmark" size={14} />
                      <span>Save all</span>
                    </>
                  )}
                </button>
              </div>

              <ul className="kw-rows" role="list">
                {pack.flashcards.map((fc, idx) => {
                  const saved = savedAll || Boolean(savedCardIndices[idx]);
                  return (
                    <li key={idx} className="kw-row">
                      <div className="kw-main">
                        <span className="kw-term">{fc.front}</span>
                        {fc.hint && <span className="kw-reading">{fc.hint}</span>}
                        <span className="kw-meaning">{fc.back}</span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={saved}
                        aria-label={`Save flashcard: ${fc.front}`}
                        onClick={() => handleSaveSingleCard(fc, idx)}
                      >
                        {saved ? (
                          <>
                            <Icon name="check" size={14} />
                            <span>Saved</span>
                          </>
                        ) : (
                          'Save'
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          )}

          {pack.quiz.length > 0 && (
            <section
              key={`quiz-${packKey}`}
              className="surface-card result-card-enter"
              aria-labelledby="pack-quiz-heading"
            >
              <div className="row-between mb-3">
                <h3 id="pack-quiz-heading" className="section-label mb-0">
                  Quiz ({pack.quiz.length})
                </h3>
                {answeredCount > 0 && (
                  <span className="meta-chip">
                    {correctCount} / {pack.quiz.length}
                  </span>
                )}
              </div>

              {(() => {
                const renderedPassageIds = new Set<string>();
                const passageById = new Map(
                  (pack.passages ?? []).map((p) => [p.id, p])
                );

                return pack.quiz.map((q, qIdx) => {
                  const picked = selectedAnswers[qIdx];
                  const hasAnswered = picked !== undefined;
                  const questionNumber = q.number ?? qIdx + 1;

                  const passageToRender =
                    q.passageId && !renderedPassageIds.has(q.passageId)
                      ? passageById.get(q.passageId)
                      : undefined;
                  if (passageToRender && q.passageId) {
                    renderedPassageIds.add(q.passageId);
                  }

                  return (
                    <div key={qIdx} className="quiz-block">
                      {passageToRender && (
                        <div className="quiz-passage-box">
                          <span className="quiz-passage-label">{passageToRender.label}</span>
                          <p className="quiz-passage-text" lang={pack.sourceLanguage}>
                            {passageToRender.text}
                          </p>
                        </div>
                      )}

                      <span className="quiz-question-number">Question {questionNumber}</span>
                      {q.instruction && <p className="quiz-instruction">{q.instruction}</p>}
                      <p className="sentence-title quiz-stem" lang={pack.sourceLanguage}>
                        {renderStemWithHighlight(q.stem)}
                      </p>

                      <div className="quiz-options">
                        {q.options.map((opt, optIdx) => {
                          const isCorrectOpt = hasAnswered && optIdx === q.correctIndex;
                          const isWrongOpt =
                            hasAnswered && optIdx === picked && optIdx !== q.correctIndex;
                          let cls = 'quiz-option';
                          if (isCorrectOpt) cls += ' is-correct';
                          else if (isWrongOpt) cls += ' is-wrong';

                          return (
                            <button
                              key={optIdx}
                              type="button"
                              className={cls}
                              disabled={hasAnswered}
                              lang={pack.sourceLanguage}
                              onClick={() =>
                                setSelectedAnswers((prev) => ({ ...prev, [qIdx]: optIdx }))
                              }
                            >
                              <span>{opt}</span>
                              {isCorrectOpt && <Icon name="check" size={18} />}
                              {isWrongOpt && <Icon name="x" size={18} />}
                            </button>
                          );
                        })}
                      </div>
                      {hasAnswered && q.explanation && (
                        <p className="field-hint mt-2">{q.explanation}</p>
                      )}
                    </div>
                  );
                });
              })()}

              {pack.aiCheckedAnswers && (
                <p className="route-reason">Answers checked by AI</p>
              )}

              <div className="btn-row mt-4">
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={handleTryQuizAgain}
                >
                  <Icon name="rotate-ccw" size={14} />
                  <span>Try again</span>
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
