import { useMemo, useState } from 'react';
import { getLanguageName } from '../../shared/languages';
import { getIntervalPreview, scheduleCardReview } from '../../shared/srs';
import type { ReviewCard, SrsRating } from '../../types';
import { formatReadingDot, HighlightedSentence } from './HighlightedSentence';
import { Icon } from './Icons';
import { LoadingCard } from './LoadingCard';

interface DeckTabProps {
  cards: ReviewCard[];
  loading?: boolean;
  onUpdateCard: (updated: ReviewCard) => Promise<void>;
  onDeleteCard: (cardId: string) => Promise<void>;
  onAnnounce: (msg: string) => void;
}

export function DeckTab({
  cards,
  loading = false,
  onUpdateCard,
  onDeleteCard,
  onAnnounce,
}: DeckTabProps) {
  const [showBack, setShowBack] = useState(false);
  const [nowTs, setNowTs] = useState(() => Date.now());

  const dueCards = useMemo(
    () =>
      cards
        .filter((c) => c.dueAt <= nowTs)
        .sort((a, b) => a.dueAt - b.dueAt),
    [cards, nowTs]
  );

  const currentCard = dueCards[0] ?? null;

  const handleRate = async (rating: SrsRating) => {
    if (!currentCard) return;
    const now = Date.now();
    const nextCard = scheduleCardReview(currentCard, rating, now);
    setShowBack(false);
    await onUpdateCard(nextCard);
    setNowTs(Date.now());
    onAnnounce(`Card scheduled (${rating}).`);
  };

  const cardTypeLabel = (type: ReviewCard['cardType']) => {
    if (type === 'subtitle') return 'Subtitle';
    if (type === 'sentence') return 'Sentence';
    return 'Flashcard';
  };

  return (
    <div className="tab-stack">
      {loading ? (
        <LoadingCard label="Opening your deck…" />
      ) : cards.length === 0 ? (
        <div className="surface-card">
          <h2 className="card-section-title">Review deck</h2>
          <p className="helper-text mb-0">
            Your deck is empty. Save a sentence from <strong>Read</strong> or generate flashcards in{' '}
            <strong>Study</strong> to start spaced-repetition reviews.
          </p>
        </div>
      ) : currentCard ? (
        <>
          <article className="surface-card" aria-label="Due review card">
            {/* Top chips + due count */}
            <div className="chip-row">
              <div className="chip-group">
                <span className="meta-chip">{cardTypeLabel(currentCard.cardType)}</span>
                <span className="meta-chip">{getLanguageName(currentCard.sourceLanguage)}</span>
              </div>
              <span className="meta-chip">
                {dueCards.length} due · {cards.length} total
              </span>
            </div>

            {/* Sentence / Front Title */}
            <p className="sentence-title" lang={currentCard.sourceLanguage}>
              {showBack && currentCard.keyWords?.length ? (
                <HighlightedSentence
                  sentence={currentCard.front}
                  keyWords={currentCard.keyWords}
                  sourceLanguage={currentCard.sourceLanguage}
                />
              ) : (
                currentCard.front
              )}
            </p>

            {/* Source line */}
            {(currentCard.contextTitle || currentCard.contextUrl || currentCard.videoTimestamp) && (
              <p className="source-line">
                {currentCard.contextUrl ? (
                  <a
                    href={currentCard.contextUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="context-link"
                  >
                    {currentCard.contextTitle || currentCard.contextUrl}
                  </a>
                ) : (
                  <span>{currentCard.contextTitle}</span>
                )}
                {currentCard.videoTimestamp && <span>· {currentCard.videoTimestamp}</span>}
              </p>
            )}

            {!showBack ? (
              <div className="mt-4">
                <button
                  type="button"
                  className="btn btn-secondary w-full"
                  onClick={() => setShowBack(true)}
                >
                  Show answer
                </button>
              </div>
            ) : (
              <>
                <hr className="card-divider" />

                <p className="translation-text" lang={currentCard.explainLanguage}>
                  {currentCard.back}
                </p>

                {currentCard.meaning && (
                  <p className="nuance-text" lang={currentCard.explainLanguage}>
                    {currentCard.meaning}
                  </p>
                )}

                {/* Again / Good / Easy 3-column Action Tiles */}
                <div className="action-tiles">
                  <button
                    type="button"
                    className="action-tile is-danger"
                    onClick={() => handleRate('again')}
                  >
                    <Icon name="rotate-ccw" size={18} />
                    <span>Again</span>
                    <span className="tile-sub">{getIntervalPreview(currentCard, 'again')}</span>
                  </button>

                  <button
                    type="button"
                    className="action-tile is-primary"
                    onClick={() => handleRate('good')}
                  >
                    <Icon name="check" size={18} />
                    <span>Good</span>
                    <span className="tile-sub">{getIntervalPreview(currentCard, 'good')}</span>
                  </button>

                  <button
                    type="button"
                    className="action-tile"
                    onClick={() => handleRate('easy')}
                  >
                    <Icon name="check-check" size={18} />
                    <span>Easy</span>
                    <span className="tile-sub">{getIntervalPreview(currentCard, 'easy')}</span>
                  </button>
                </div>
              </>
            )}
          </article>

          {/* Optional Key Words + Grammar Card when revealed */}
          {showBack &&
            ((currentCard.keyWords && currentCard.keyWords.length > 0) ||
              currentCard.grammarNote) && (
              <section className="surface-card" aria-label="Card notes">
                {currentCard.keyWords && currentCard.keyWords.length > 0 && (
                  <>
                    <h3 className="section-label">Key words</h3>
                    <ul className="kw-rows" role="list">
                      {currentCard.keyWords.map((kw, idx) => {
                        const dotReading = formatReadingDot(kw.reading);
                        return (
                          <li key={idx} className="kw-row">
                            <div className="kw-main">
                              <span className="kw-term" lang={currentCard.sourceLanguage}>
                                {kw.term}
                              </span>
                              {dotReading && <span className="kw-reading">{dotReading}</span>}
                              <span className="kw-meaning" lang={currentCard.explainLanguage}>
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

                {currentCard.keyWords &&
                  currentCard.keyWords.length > 0 &&
                  currentCard.grammarNote && <hr className="card-divider" />}

                {currentCard.grammarNote && (
                  <>
                    <h3 className="section-label">Grammar</h3>
                    <p className="grammar-body" lang={currentCard.explainLanguage}>
                      {currentCard.grammarNote}
                    </p>
                  </>
                )}
              </section>
            )}
        </>
      ) : (
        <div className="surface-card">
          <div className="chip-row">
            <span className="meta-chip">0 due</span>
            <span className="meta-chip">{cards.length} saved</span>
          </div>
          <h2 className="card-section-title">All caught up</h2>
          <p className="helper-text">
            You&apos;ve finished every review due right now. Keep reading on the web or practice
            ahead anytime.
          </p>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setNowTs(Date.now() + 365 * 24 * 60 * 60 * 1000)}
          >
            Practice ahead
          </button>
        </div>
      )}

      {cards.length > 0 && (
        <details className="surface-card disclosure-card">
          <summary>
            <span>All saved cards ({cards.length})</span>
            <span className="chevron-rot">
              <Icon name="chevron-down" size={16} />
            </span>
          </summary>
          <ul className="kw-rows mt-3" role="list">
            {cards.map((card) => (
              <li key={card.id} className="kw-row">
                <div className="kw-main">
                  <span className="kw-term" lang={card.sourceLanguage}>
                    {card.front}
                  </span>
                  <span className="kw-meaning" lang={card.explainLanguage}>
                    {card.back}
                  </span>
                  {card.contextTitle && (
                    <span className="field-hint">
                      {card.contextTitle}
                      {card.videoTimestamp ? ` · ${card.videoTimestamp}` : ''}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  aria-label={`Delete card: ${card.front.slice(0, 32)}`}
                  onClick={() => void onDeleteCard(card.id)}
                >
                  <Icon name="x" size={14} />
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
