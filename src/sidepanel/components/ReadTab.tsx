import { useEffect, useRef, useState } from 'react';
import {
  getLanguageName,
  inferSourceLanguageCode,
  MAX_SELECTION_CHARS,
  SUPPORTED_LANGUAGES,
} from '../../shared/languages';
import type {
  ExplainResult,
  GoDeeperMode,
  GoDeeperResult,
  NanoAvailability,
  PendingSelection,
  UserSettings,
} from '../../types';
import {
  explainSelectionWithHybridAI,
  goDeeperInCloud,
  type LoadingRoutePreview,
} from '../services/firebase-ai';
import { formatReadingDot, HighlightedSentence } from './HighlightedSentence';
import { Icon } from './Icons';
import { InferenceBadge } from './InferenceBadge';
import { LeafLoader } from './LeafLoader';
import { LoadingCard } from './LoadingCard';

interface ReadTabProps {
  pendingSelection: PendingSelection | null;
  settings: UserSettings;
  nanoAvailability: NanoAvailability;
  pairSupported: boolean;
  pairReason?: string;
  isOnline: boolean;
  onUpdateSettings: (next: UserSettings) => Promise<void>;
  onSaveSentenceCard: (params: {
    sentence: string;
    result: ExplainResult;
    explainLanguageUsed: string;
    contextTitle?: string;
    contextUrl?: string;
    videoTimestamp?: string;
    sourceType: 'webpage' | 'subtitle';
  }) => Promise<void>;
  onAnnounce: (msg: string) => void;
}

interface PreviousReadSnapshot {
  activeSentence: string;
  contextTitle?: string;
  contextUrl?: string;
  videoTimestamp?: string;
  capturedAt: number;
  sourceType: 'webpage' | 'subtitle';
  explainResult: ExplainResult | null;
  deeperResult: GoDeeperResult | null;
  isSaved: boolean;
}

const LOADING_FADE_OUT_MS = 150;

function capitalize(str: string): string {
  return str ? str.charAt(0).toUpperCase() + str.slice(1) : '';
}

function extractDomainOrSite(url?: string, fallbackTitle?: string): string {
  if (url) {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      // ignore invalid URL
    }
  }
  return fallbackTitle || 'Side panel';
}

function formatShortTime(ts: number): string {
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return 'Now';
  }
}

export function ReadTab({
  pendingSelection,
  settings,
  nanoAvailability,
  pairSupported,
  pairReason,
  isOnline,
  onUpdateSettings,
  onSaveSentenceCard,
  onAnnounce,
}: ReadTabProps) {
  const [activeSentence, setActiveSentence] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [contextTitle, setContextTitle] = useState<string | undefined>(undefined);
  const [contextUrl, setContextUrl] = useState<string | undefined>(undefined);
  const [videoTimestamp, setVideoTimestamp] = useState<string | undefined>(undefined);
  const [capturedAt, setCapturedAt] = useState<number>(() => Date.now());
  const [sourceType, setSourceType] = useState<'webpage' | 'subtitle'>('webpage');
  const [captureNotice, setCaptureNotice] = useState<string | null>(null);

  const [explainResult, setExplainResult] = useState<ExplainResult | null>(null);
  const [explainKey, setExplainKey] = useState(0);
  const [loadingExplain, setLoadingExplain] = useState(false);
  const [exitingExplain, setExitingExplain] = useState(false);
  const [explainPreview, setExplainPreview] = useState<LoadingRoutePreview>(() => ({
    label:
      nanoAvailability === 'available' && pairSupported
        ? 'Thinking on your device…'
        : 'Asking Gemini in the cloud…',
    sublabel:
      nanoAvailability === 'available' && pairSupported
        ? 'Private and offline-friendly'
        : pairReason || 'Gemini Nano unavailable on this device',
  }));
  const [explainError, setExplainError] = useState<string | null>(null);
  const [isSaved, setIsSaved] = useState(false);

  const [deeperResult, setDeeperResult] = useState<GoDeeperResult | null>(null);
  const [deeperKey, setDeeperKey] = useState(0);
  const [loadingDeeper, setLoadingDeeper] = useState<GoDeeperMode | null>(null);
  const [exitingDeeper, setExitingDeeper] = useState(false);
  const [deeperError, setDeeperError] = useState<string | null>(null);

  const lastProcessedIdRef = useRef<string | null>(null);
  const explainReqIdRef = useRef(0);
  const deeperReqIdRef = useRef(0);
  const explainAbortRef = useRef<AbortController | null>(null);
  const deeperAbortRef = useRef<AbortController | null>(null);
  const prevExplainSnapshotRef = useRef<PreviousReadSnapshot | null>(null);
  const prevDeeperResultRef = useRef<GoDeeperResult | null>(null);

  const effectiveExplainLanguage =
    sourceType === 'subtitle' ? settings.subtitleExplainLanguage : settings.explainLanguage;

  const buildEffectiveSettings = (
    kind: 'webpage' | 'subtitle',
    overrideSettings = settings
  ): UserSettings => ({
    ...overrideSettings,
    explainLanguage:
      kind === 'subtitle'
        ? overrideSettings.subtitleExplainLanguage
        : overrideSettings.explainLanguage,
  });

  const runExplanation = async (
    text: string,
    meta?: {
      title?: string;
      url?: string;
      timestamp?: string;
      createdAt?: number;
      kind?: 'webpage' | 'subtitle';
      overrideSettings?: UserSettings;
    }
  ) => {
    const trimmed = text.trim();
    const kind = meta?.kind ?? 'webpage';

    // Snapshot previous state so Cancel restores cleanly
    prevExplainSnapshotRef.current = {
      activeSentence,
      contextTitle,
      contextUrl,
      videoTimestamp,
      capturedAt,
      sourceType,
      explainResult,
      deeperResult,
      isSaved,
    };

    const reqId = ++explainReqIdRef.current;
    explainAbortRef.current?.abort();
    const explainController = new AbortController();
    explainAbortRef.current = explainController;

    setActiveSentence(trimmed);
    setContextTitle(meta?.title);
    setContextUrl(meta?.url);
    setVideoTimestamp(meta?.timestamp);
    setCapturedAt(meta?.createdAt ?? Date.now());
    setSourceType(kind);
    setExplainResult(null);
    setExplainError(null);
    setDeeperResult(null);
    setDeeperError(null);
    setIsSaved(false);

    if (!trimmed) return;

    const initialDeviceReady = nanoAvailability === 'available' && pairSupported;
    setExplainPreview({
      label: initialDeviceReady ? 'Thinking on your device…' : 'Asking Gemini in the cloud…',
      sublabel: initialDeviceReady
        ? !isOnline
          ? 'Offline · running on this device'
          : 'Private and offline-friendly'
        : pairReason || "Gemini Nano isn't available on this device",
    });
    setExitingExplain(false);
    setLoadingExplain(true);

    try {
      const effectiveSettings = buildEffectiveSettings(kind, meta?.overrideSettings ?? settings);
      const res = await explainSelectionWithHybridAI(
        trimmed,
        effectiveSettings,
        (preview) => {
          if (explainReqIdRef.current === reqId) {
            setExplainPreview(preview);
          }
        },
        kind === 'subtitle' ? 'subtitle' : 'explain',
        explainController.signal
      );

      if (explainReqIdRef.current !== reqId) return;

      // Fade loading card out (150ms), then mount result card (200ms fade-in)
      setExitingExplain(true);
      await new Promise((resolve) => window.setTimeout(resolve, LOADING_FADE_OUT_MS));
      if (explainReqIdRef.current !== reqId) return;

      setLoadingExplain(false);
      setExitingExplain(false);
      setExplainKey((k) => k + 1);
      setExplainResult(res);
      onAnnounce(
        `Explanation ready via ${res.route.source === 'on_device' ? 'on-device Gemini Nano' : 'Gemini Cloud'}.`
      );
    } catch (err) {
      if (explainReqIdRef.current !== reqId) return;
      setLoadingExplain(false);
      setExitingExplain(false);
      setExplainError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelExplain = () => {
    explainReqIdRef.current += 1;
    explainAbortRef.current?.abort();
    explainAbortRef.current = null;
    setLoadingExplain(false);
    setExitingExplain(false);
    const snap = prevExplainSnapshotRef.current;
    if (snap) {
      setActiveSentence(snap.activeSentence);
      setContextTitle(snap.contextTitle);
      setContextUrl(snap.contextUrl);
      setVideoTimestamp(snap.videoTimestamp);
      setCapturedAt(snap.capturedAt);
      setSourceType(snap.sourceType);
      setExplainResult(snap.explainResult);
      setDeeperResult(snap.deeperResult);
      setIsSaved(snap.isSaved);
    }
    onAnnounce('Cancelled explanation.');
  };

  useEffect(() => {
    if (!pendingSelection || pendingSelection.id === lastProcessedIdRef.current) {
      return;
    }
    lastProcessedIdRef.current = pendingSelection.id;

    if (pendingSelection.notice && !pendingSelection.text.trim()) {
      setSourceType(pendingSelection.sourceType);
      setContextTitle(pendingSelection.pageTitle);
      setContextUrl(pendingSelection.pageUrl);
      setVideoTimestamp(pendingSelection.videoTimestamp);
      setCapturedAt(pendingSelection.createdAt);
      setActiveSentence('');
      setExplainResult(null);
      setExplainError(null);
      setDeeperResult(null);
      setCaptureNotice(pendingSelection.notice);
      onAnnounce(pendingSelection.notice);
      return;
    }

    setCaptureNotice(pendingSelection.notice ?? null);
    setManualInput(pendingSelection.text);
    void runExplanation(pendingSelection.text, {
      title: pendingSelection.pageTitle,
      url: pendingSelection.pageUrl,
      timestamp: pendingSelection.videoTimestamp,
      createdAt: pendingSelection.createdAt,
      kind: pendingSelection.sourceType,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingSelection]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualInput.trim();
    if (!trimmed) return;
    if (trimmed.length > MAX_SELECTION_CHARS) {
      const msg = 'Select a shorter passage (up to 2,400 characters).';
      setSourceType('webpage');
      setContextTitle('Manual input');
      setContextUrl(undefined);
      setVideoTimestamp(undefined);
      setCaptureNotice(msg);
      onAnnounce(msg);
      return;
    }
    setCaptureNotice(null);
    void runExplanation(manualInput, {
      title: 'Manual input',
      url: undefined,
      createdAt: Date.now(),
      kind: 'webpage',
    });
  };

  const handleSubtitleLanguageChange = async (newCode: string) => {
    const nextSettings: UserSettings = {
      ...settings,
      subtitleExplainLanguage: newCode,
    };
    await onUpdateSettings(nextSettings);
    if (sourceType === 'subtitle' && activeSentence) {
      void runExplanation(activeSentence, {
        title: contextTitle,
        url: contextUrl,
        timestamp: videoTimestamp,
        createdAt: capturedAt,
        kind: 'subtitle',
        overrideSettings: nextSettings,
      });
    }
  };

  const handleSaveCard = async () => {
    if (!explainResult || !activeSentence || isSaved || loadingDeeper !== null) return;
    await onSaveSentenceCard({
      sentence: activeSentence,
      result: explainResult,
      explainLanguageUsed: effectiveExplainLanguage,
      contextTitle,
      contextUrl,
      videoTimestamp,
      sourceType,
    });
    setIsSaved(true);
    onAnnounce(
      sourceType === 'subtitle'
        ? 'Saved subtitle line card to Review Deck.'
        : 'Saved full sentence card to Review Deck.'
    );
  };

  const handleGoDeeper = async (mode: GoDeeperMode) => {
    if (!activeSentence || loadingDeeper !== null) return;
    prevDeeperResultRef.current = deeperResult;
    const reqId = ++deeperReqIdRef.current;
    deeperAbortRef.current?.abort();
    const deeperController = new AbortController();
    deeperAbortRef.current = deeperController;

    setDeeperResult(null);
    setDeeperError(null);
    setExitingDeeper(false);
    setLoadingDeeper(mode);

    try {
      const effectiveSettings = buildEffectiveSettings(sourceType);
      const res = await goDeeperInCloud(
        activeSentence,
        mode,
        effectiveSettings,
        deeperController.signal
      );
      if (deeperReqIdRef.current !== reqId) return;

      setExitingDeeper(true);
      await new Promise((resolve) => window.setTimeout(resolve, LOADING_FADE_OUT_MS));
      if (deeperReqIdRef.current !== reqId) return;

      setLoadingDeeper(null);
      setExitingDeeper(false);
      setDeeperKey((k) => k + 1);
      setDeeperResult(res);
      onAnnounce('Deep explanation ready from Gemini Cloud.');
    } catch (err) {
      if (deeperReqIdRef.current !== reqId) return;
      setLoadingDeeper(null);
      setExitingDeeper(false);
      setDeeperError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelDeeper = () => {
    deeperReqIdRef.current += 1;
    deeperAbortRef.current?.abort();
    deeperAbortRef.current = null;
    setLoadingDeeper(null);
    setExitingDeeper(false);
    setDeeperResult(prevDeeperResultRef.current);
    onAnnounce('Cancelled cloud request.');
  };

  const quoteLang = explainResult
    ? explainResult.sourceLanguage
    : inferSourceLanguageCode(activeSentence || manualInput, settings.learningLanguage);

  const sourceLabel = contextTitle || contextUrl;

  return (
    <div className="tab-stack">
      <div className="subtitle-strip">
        <label htmlFor="quick-subtitle-toggle" className="toggle-label">
          <input
            id="quick-subtitle-toggle"
            type="checkbox"
            className="toggle-checkbox"
            checked={settings.subtitleModeEnabled}
            onChange={(e) =>
              void onUpdateSettings({
                ...settings,
                subtitleModeEnabled: e.target.checked,
              })
            }
          />
          <span>Subtitle mode (⌥L)</span>
        </label>

        {settings.subtitleModeEnabled && (
          <div className="btn-row">
            <label htmlFor="quick-subtitle-lang" className="field-hint">
              To
            </label>
            <div className="inline-select-wrap">
              <select
                id="quick-subtitle-lang"
                className="inline-select"
                value={settings.subtitleExplainLanguage}
                onChange={(e) => void handleSubtitleLanguageChange(e.target.value)}
              >
                {SUPPORTED_LANGUAGES.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.name}
                  </option>
                ))}
              </select>
              <span className="select-chevron">
                <Icon name="chevron-down" size={14} />
              </span>
            </div>
          </div>
        )}
      </div>

      {captureNotice && (
        <div className="warn-banner" role="status">
          <Icon name="alert-circle" size={18} />
          <span>
            <strong>
              {contextTitle || (sourceType === 'subtitle' ? 'Subtitle mode' : 'Selection')}:
            </strong>{' '}
            {captureNotice}
            {videoTimestamp ? ` (${videoTimestamp})` : ''}
          </span>
        </div>
      )}

      <div className="surface-card">
        <h2 className="card-section-title">Read &amp; remember</h2>
        <p className="helper-text">
          Select a sentence on any page and click <strong>Explain</strong>, press{' '}
          <strong>⌥L</strong> on YouTube or Netflix, or paste text below.
        </p>

        <form onSubmit={handleManualSubmit}>
          <div className="field-group">
            <label htmlFor="read-sentence-input" className="field-label">
              Sentence or paragraph
            </label>
            <textarea
              id="read-sentence-input"
              className="textarea-input"
              rows={3}
              placeholder="e.g. 木漏れ日の中をゆっくり歩きながら、新しい言葉を覚えた。"
              value={manualInput}
              onChange={(e) => setManualInput(e.target.value)}
            />
          </div>
          <div className="btn-row">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!manualInput.trim() || loadingExplain}
            >
              Explain sentence
            </button>
          </div>
        </form>
      </div>

      {loadingExplain && (
        <LoadingCard
          label={explainPreview.label}
          sublabel={explainPreview.sublabel}
          exiting={exitingExplain}
          onCancel={handleCancelExplain}
        />
      )}

      {explainError && (
        <div className="error-banner" role="alert">
          <Icon name="alert-circle" size={18} />
          <span>{explainError}</span>
        </div>
      )}

      {explainResult && activeSentence && !loadingExplain && (
        <>
          {/* Primary AI Result Card */}
          <article
            key={`explain-${explainKey}`}
            className="surface-card result-card-enter"
            aria-label="Sentence explanation"
          >
            {/* (a) Grey pill chips on left + Outlined inference badge on right */}
            <div className="chip-row">
              <div className="chip-group">
                <span className="meta-chip">
                  {getLanguageName(explainResult.sourceLanguage)}
                </span>
                <span className="meta-chip">{capitalize(settings.learnerLevel)}</span>
              </div>
              <InferenceBadge route={explainResult.route} />
            </div>

            {/* (b) Full sentence at 20px/600 with highlighted key words + 13px source line */}
            <p className="sentence-title" lang={quoteLang}>
              <HighlightedSentence
                sentence={activeSentence}
                keyWords={explainResult.keyWords}
                sourceLanguage={explainResult.sourceLanguage}
              />
            </p>

            {(sourceLabel || videoTimestamp) && (
              <p className="source-line">
                {contextUrl ? (
                  <a
                    href={contextUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="context-link"
                  >
                    {contextTitle || extractDomainOrSite(contextUrl)}
                  </a>
                ) : (
                  <span>{contextTitle}</span>
                )}
                {videoTimestamp && <span>· {videoTimestamp}</span>}
              </p>
            )}

            {/* (c) 1px --line divider */}
            <hr className="card-divider" />

            {/* (d) Translation at 15px/500 --ink */}
            <p className="translation-text" lang={effectiveExplainLanguage}>
              {explainResult.translation}
            </p>
            {explainResult.meaning && (
              <p className="nuance-text" lang={effectiveExplainLanguage}>
                {explainResult.meaning}
              </p>
            )}

            {/* (e) 2-column meta grid */}
            <div className="meta-grid">
              <div className="meta-item">
                <Icon name="languages" size={18} />
                <span>
                  {getLanguageName(explainResult.sourceLanguage)} →{' '}
                  {getLanguageName(effectiveExplainLanguage)}
                </span>
              </div>
              <div className="meta-item">
                <Icon name="signal" size={18} />
                <span>{capitalize(settings.learnerLevel)}</span>
              </div>
              <div className="meta-item">
                <Icon name={sourceType === 'subtitle' ? 'film' : 'globe'} size={18} />
                <span>
                  {sourceType === 'subtitle'
                    ? contextTitle || 'Video subtitle'
                    : extractDomainOrSite(contextUrl, contextTitle)}
                </span>
              </div>
              <div className="meta-item">
                <Icon name="clock" size={18} />
                <span>{videoTimestamp || formatShortTime(capturedAt)}</span>
              </div>
            </div>

            {/* (f) Three equal action tiles */}
            <div className="action-tiles">
              <button
                type="button"
                className={`action-tile ${isSaved ? 'is-saved' : 'is-primary'}`}
                onClick={handleSaveCard}
                disabled={isSaved || loadingDeeper !== null}
              >
                <Icon name={isSaved ? 'check' : 'bookmark'} size={18} />
                <span>{isSaved ? 'Saved' : 'Save'}</span>
              </button>

              <button
                type="button"
                className="action-tile is-cloud-icon"
                disabled={!isOnline || loadingDeeper !== null}
                onClick={() => handleGoDeeper('grammar')}
                aria-label="Detailed grammar explanation in Cloud"
              >
                {loadingDeeper === 'grammar' ? (
                  <LeafLoader size={18} />
                ) : (
                  <Icon name="book-open" size={18} />
                )}
                <span>
                  {!isOnline
                    ? 'Needs a connection'
                    : loadingDeeper === 'grammar'
                      ? 'Working…'
                      : 'Grammar'}
                </span>
              </button>

              <button
                type="button"
                className="action-tile is-cloud-icon"
                disabled={!isOnline || loadingDeeper !== null}
                onClick={() => handleGoDeeper('rewrite')}
                aria-label={`Rewrite for ${settings.learnerLevel} level in Cloud`}
              >
                {loadingDeeper === 'rewrite' ? (
                  <LeafLoader size={18} />
                ) : (
                  <Icon name="pen-line" size={18} />
                )}
                <span>
                  {!isOnline
                    ? 'Needs a connection'
                    : loadingDeeper === 'rewrite'
                      ? 'Working…'
                      : 'Rewrite'}
                </span>
              </button>
            </div>

            {explainResult.route.reason && (
              <p className="route-reason">{explainResult.route.reason}</p>
            )}
          </article>

          {/* Second Card: Key words + Grammar */}
          {(explainResult.keyWords.length > 0 || explainResult.grammarNote) && (
            <section
              key={`kw-${explainKey}`}
              className="surface-card result-card-enter"
              aria-label="Key words and grammar"
            >
              {explainResult.keyWords.length > 0 && (
                <>
                  <h3 className="section-label">Key words</h3>
                  <ul className="kw-rows" role="list">
                    {explainResult.keyWords.map((kw, idx) => {
                      const dotReading = formatReadingDot(kw.reading);
                      return (
                        <li key={`${kw.term}-${idx}`} className="kw-row">
                          <div className="kw-main">
                            <span className="kw-term" lang={quoteLang}>
                              {kw.term}
                            </span>
                            {dotReading && <span className="kw-reading">{dotReading}</span>}
                            <span className="kw-meaning" lang={effectiveExplainLanguage}>
                              {kw.meaning}
                            </span>
                          </div>
                          {kw.partOfSpeech && (
                            <span className="pos-chip">{kw.partOfSpeech}</span>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}

              {explainResult.keyWords.length > 0 && explainResult.grammarNote && (
                <hr className="card-divider" />
              )}

              {explainResult.grammarNote && (
                <>
                  <h3 className="section-label">Grammar</h3>
                  <p className="grammar-body" lang={effectiveExplainLanguage}>
                    {explainResult.grammarNote}
                  </p>
                </>
              )}
            </section>
          )}
        </>
      )}

      {loadingDeeper && (
        <LoadingCard
          label="Asking Gemini in the cloud…"
          sublabel={
            loadingDeeper === 'rewrite'
              ? `Level-adapted (${settings.learnerLevel}) rewrite runs in the cloud`
              : 'Detailed grammar analysis runs in the cloud'
          }
          exiting={exitingDeeper}
          onCancel={handleCancelDeeper}
        />
      )}

      {deeperError && (
        <div className="error-banner" role="alert">
          <Icon name="alert-circle" size={18} />
          <span>{deeperError}</span>
        </div>
      )}

      {deeperResult && !loadingDeeper && (
        <article
          key={`deeper-${deeperKey}`}
          className="surface-card result-card-enter"
          aria-label="Go deeper result"
        >
          <div className="chip-row">
            <div className="chip-group">
              <span className="meta-chip">
                {deeperResult.mode === 'rewrite' ? 'Rewrite' : 'Deep grammar'}
              </span>
              <span className="meta-chip">{capitalize(settings.learnerLevel)}</span>
            </div>
            <InferenceBadge route={deeperResult.route} />
          </div>

          <h3 className="sentence-title">{deeperResult.title}</h3>

          {deeperResult.rewrittenText && (
            <>
              <hr className="card-divider" />
              <p className="translation-text" lang={quoteLang}>
                {deeperResult.rewrittenText}
              </p>
              {deeperResult.rewrittenTranslation && (
                <p className="nuance-text" lang={effectiveExplainLanguage}>
                  {deeperResult.rewrittenTranslation}
                </p>
              )}
            </>
          )}

          <hr className="card-divider" />

          <p className="grammar-body" lang={effectiveExplainLanguage}>
            {deeperResult.explanation}
          </p>

          {deeperResult.tips.length > 0 && (
            <>
              <hr className="card-divider" />
              <h4 className="section-label">Key takeaways</h4>
              <ul className="kw-rows" role="list">
                {deeperResult.tips.map((tip, idx) => (
                  <li key={idx} className="kw-row">
                    <span className="kw-meaning" lang={effectiveExplainLanguage}>
                      {tip}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {deeperResult.route.reason && (
            <p className="route-reason">{deeperResult.route.reason}</p>
          )}
        </article>
      )}
    </div>
  );
}
