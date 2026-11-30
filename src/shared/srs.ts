import type { ReviewCard, SrsRating } from '../types';

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

/**
 * Applies lightweight SM-2 inspired spaced repetition scheduling for Again / Good / Easy.
 */
export function scheduleCardReview(card: ReviewCard, rating: SrsRating, now = Date.now()): ReviewCard {
  let { intervalDays, easeFactor, repetitions, lapses } = card;

  if (rating === 'again') {
    repetitions = 0;
    lapses += 1;
    intervalDays = 0;
    easeFactor = Math.max(1.3, easeFactor - 0.2);
    return {
      ...card,
      repetitions,
      lapses,
      intervalDays,
      easeFactor,
      dueAt: now + 10 * MINUTE_MS,
    };
  }

  if (rating === 'good') {
    if (repetitions === 0) {
      intervalDays = 1;
    } else if (repetitions === 1) {
      intervalDays = 3;
    } else {
      intervalDays = Math.max(1, Math.round(intervalDays * easeFactor));
    }
    repetitions += 1;
    return {
      ...card,
      repetitions,
      intervalDays,
      easeFactor,
      dueAt: now + intervalDays * DAY_MS,
    };
  }

  // rating === 'easy'
  if (repetitions === 0) {
    intervalDays = 4;
  } else if (repetitions === 1) {
    intervalDays = 7;
  } else {
    intervalDays = Math.max(4, Math.round(intervalDays * easeFactor * 1.3));
  }
  repetitions += 1;
  easeFactor = Math.min(3.0, easeFactor + 0.15);

  return {
    ...card,
    repetitions,
    intervalDays,
    easeFactor,
    dueAt: now + intervalDays * DAY_MS,
  };
}

/**
 * Returns human-friendly button interval previews (e.g. "10m", "1d", "4d").
 */
export function getIntervalPreview(card: ReviewCard, rating: SrsRating): string {
  if (rating === 'again') return '10m';
  const next = scheduleCardReview(card, rating, 0);
  return `${next.intervalDays}d`;
}
