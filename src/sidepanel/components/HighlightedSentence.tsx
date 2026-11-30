import type { KeyWordItem } from '../../types';
import { isJapaneseLanguage } from '../../shared/languages';

/**
 * Formats a reading string such as "しずか (shizuka)" or "しずか / shizuka"
 * into clean dot-separated format: "しずか · shizuka".
 */
export function formatReadingDot(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Match "kana (romaji)" -> "kana · romaji"
  const parenMatch = trimmed.match(/^([^(（]+?)\s*[（(]([^)）]+)[)）]$/);
  if (parenMatch) {
    return `${parenMatch[1].trim()} · ${parenMatch[2].trim()}`;
  }

  // Normalize slash or middot separators
  return trimmed.replace(/\s*[/／・|]\s*/g, ' · ');
}

/**
 * Extracts the primary kana/phonetic reading before romaji for `<ruby><rt>` annotations.
 * Example: "しずか (shizuka)" -> "しずか", "しずか · shizuka" -> "しずか".
 */
function extractRubyAnnotation(reading: string, term: string): string {
  const formatted = formatReadingDot(reading);
  if (!formatted) return '';
  const primary = formatted.split('·')[0].trim();
  // Avoid redundant ruby if the term is already identical hiragana/katakana
  if (!primary || primary === term.trim()) return '';
  return primary;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface HighlightedSentenceProps {
  sentence: string;
  keyWords?: KeyWordItem[];
  sourceLanguage: string;
}

export function HighlightedSentence({
  sentence,
  keyWords,
  sourceLanguage,
}: HighlightedSentenceProps) {
  const validWords = (keyWords ?? [])
    .filter((kw) => kw.term.trim().length > 0)
    // Match longer compounds before shorter substrings
    .sort((a, b) => b.term.trim().length - a.term.trim().length);

  if (validWords.length === 0) {
    return <>{sentence}</>;
  }

  const isJapanese = isJapaneseLanguage(sourceLanguage, sentence);
  const byLowerTerm = new Map<string, KeyWordItem>();
  const patterns: string[] = [];

  for (const kw of validWords) {
    const clean = kw.term.trim();
    const key = clean.toLowerCase();
    if (!byLowerTerm.has(key)) {
      byLowerTerm.set(key, kw);
      patterns.push(escapeRegExp(clean));
    }
  }

  if (patterns.length === 0) {
    return <>{sentence}</>;
  }

  const regex = new RegExp(`(${patterns.join('|')})`, isJapanese ? 'g' : 'gi');
  const segments = sentence.split(regex);

  return (
    <>
      {segments.map((part, idx) => {
        if (!part) return null;
        const matched = byLowerTerm.get(part.toLowerCase());
        if (!matched) {
          return <span key={idx}>{part}</span>;
        }

        const rubyText = isJapanese ? extractRubyAnnotation(matched.reading, part) : '';
        if (rubyText) {
          return (
            <mark key={idx} className="kw-mark">
              <ruby>
                {part}
                <rt>{rubyText}</rt>
              </ruby>
            </mark>
          );
        }

        return (
          <mark key={idx} className="kw-mark">
            {part}
          </mark>
        );
      })}
    </>
  );
}
