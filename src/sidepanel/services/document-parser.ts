import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import type { DocumentInitParameters } from 'pdfjs-dist/types/src/display/api';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  estimateTokenCount,
  MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT,
} from '../../shared/languages';
import { normalizeCjkAndCompatibility } from '../../shared/text-normalize';
import type { DocumentStructure } from '../../types';

export { normalizeCjkAndCompatibility };

export const MAX_STUDY_FILE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_STUDY_PDF_PAGES = 40;
export const STUDY_FILE_TOO_LARGE_MESSAGE =
  'This file is too large for Leafwit. Try a chapter or up to 40 pages.';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ParsedDocument {
  title: string;
  text: string;
  pageCount?: number;
  structure: DocumentStructure;
}

interface PdfTextItemLike {
  str: string;
  hasEOL?: boolean;
  width?: number;
  transform?: number[];
}

const URL_ONLY_LINE_RE = /^(?:https?:\/\/|www\.)\S+$/i;
const BARE_DOMAIN_FOOTER_RE = /^www\.[a-z0-9.-]+\.[a-z]{2,}\b.*$/i;
const ANSWER_BLANK_LINE_RE =
  /^(?:answer|解答|答え|respuesta)\s*(?:[:：]\s*[_\s＿—–-]*|[_\s＿—–-]*[_＿—–-]{2,}\s*)$/i;
const RAW_SCORE_LINE_RE = /^raw\s+score\s*:\s*[_\s＿—–-]*\/\s*\d+.*$/i;
const PRINT_SETTING_LINE_RE = /^recommended\s+print\s+setting\s*:.*$/i;
const UNDERSCORE_ONLY_LINE_RE = /^[_\s＿—–-]{3,}$/;
const PAGE_NUMBER_LINE_RE =
  /^(?:(?:page|pág\.?|p\.)\s*\d{1,4}(?:\s*(?:\/|of|de)\s*\d{1,4})?|-\s*\d{1,4}\s*-|\d{1,4}\s*\/\s*\d{1,4})$/i;

const ANSWER_KEY_HEADING_RE =
  /^(?:#+\s*)?(?:answer\s*key(?:\s+(?:and|&)\s+explanations?)?|answers(?:\s+(?:and|&)\s+explanations?)?|解答(?:\s*[・･&と]\s*解説|一覧)?|正解(?:\s*[・･&と]\s*解説)?|respuestas(?:\s+y\s+explicaciones)?|solutions(?:\s+(?:and|&)\s+explanations?)?)\s*[:：]?\s*$/im;

const TRAILING_PROMO_HEADING_RE =
  /^(?:#+\s*)?(?:continue\s+your\b.*practice.*|more\s+practice\b.*|download\s+mini\s+mocks\b.*|try\s+the\s+free\b.*sample.*)$/im;

const EXPLICIT_QUESTION_HEADER_RE =
  /^(?:#+\s*)?(?:question|pregunta|問題|問)\s*(\d{1,2})(?!\s*[–—‒~〜-]\s*\d)\b/i;
const SHORT_Q_HEADER_RE = /^Q\.?\s*(\d{1,2})(?!\s*[–—‒~〜-]\s*\d)\b/i;
const NUMBERED_STEM_RE = /^(\d{1,2})[.)．]\s+\S/;

function isQuestionOrOptionLine(line: string): boolean {
  if (EXPLICIT_QUESTION_HEADER_RE.test(line) || SHORT_Q_HEADER_RE.test(line)) {
    return true;
  }
  if (/^[1-4A-Da-d①②③④][.)．\s]\s*\S/.test(line)) {
    return true;
  }
  return false;
}

function isNoiseLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return false;
  if (URL_ONLY_LINE_RE.test(trimmed)) return true;
  if (BARE_DOMAIN_FOOTER_RE.test(trimmed)) return true;
  if (ANSWER_BLANK_LINE_RE.test(trimmed)) return true;
  if (RAW_SCORE_LINE_RE.test(trimmed)) return true;
  if (PRINT_SETTING_LINE_RE.test(trimmed)) return true;
  if (UNDERSCORE_ONLY_LINE_RE.test(trimmed)) return true;
  if (PAGE_NUMBER_LINE_RE.test(trimmed)) return true;
  return false;
}

interface RebuiltPdfLine {
  text: string;
  maxFontHeight: number;
}

const CJK_OR_KANA_RE = /[\u3000-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

function rebuildAnnotatedLinesFromPdfItems(rawItems: unknown[]): RebuiltPdfLine[] {
  const lines: RebuiltPdfLine[] = [];
  let currentLine = '';
  let currentMaxHeight = 0;
  let lastY: number | null = null;
  let lastEndX: number | null = null;

  const flush = () => {
    const normalized = normalizeCjkAndCompatibility(currentLine)
      .replace(/[ \t]+/g, ' ')
      .trim();
    lines.push({ text: normalized, maxFontHeight: currentMaxHeight });
    currentLine = '';
    currentMaxHeight = 0;
    lastY = null;
    lastEndX = null;
  };

  for (const raw of rawItems) {
    if (!raw || typeof raw !== 'object' || !('str' in raw)) continue;
    const item = raw as PdfTextItemLike;
    const str = item.str ?? '';
    const tx = item.transform ?? [1, 0, 0, 10, 0, 0];
    const x = typeof tx[4] === 'number' ? tx[4] : 0;
    const y = typeof tx[5] === 'number' ? tx[5] : 0;
    const fontHeight = Math.abs(typeof tx[3] === 'number' ? tx[3] : 10) || 10;
    const width = typeof item.width === 'number' ? item.width : 0;

    if (str === '') {
      if (item.hasEOL && currentLine.trim()) {
        flush();
      }
      continue;
    }

    if (lastY !== null && Math.abs(y - lastY) > Math.max(5, fontHeight * 0.55)) {
      if (currentLine.trim()) {
        flush();
      } else {
        currentLine = '';
        currentMaxHeight = 0;
        lastEndX = null;
      }
    }

    if (currentLine.length > 0 && !currentLine.endsWith(' ') && !str.startsWith(' ')) {
      const gap = lastEndX !== null ? x - lastEndX : 0;
      if (gap > Math.max(3.5, fontHeight * 0.35)) {
        currentLine += ' ';
      }
    }

    currentLine += str;
    if (str.trim() && fontHeight > currentMaxHeight) {
      currentMaxHeight = fontHeight;
    }
    lastY = y;
    lastEndX = x + width;

    if (item.hasEOL) {
      flush();
    }
  }

  if (currentLine.trim()) {
    flush();
  }

  return lines;
}

/**
 * Rebuilds visual lines on a single PDF page using `hasEOL` and y-coordinate shifts,
 * joining split glyph runs without inserting false intra-word spaces.
 */
export function rebuildLinesFromPdfItems(rawItems: unknown[]): string[] {
  return rebuildAnnotatedLinesFromPdfItems(rawItems).map((l) => l.text);
}

/**
 * Extracts the document title from Page 1 of a PDF by picking the line with the largest
 * font height and joining consecutive lines that share that same font size (e.g. wrapped titles).
 */
export function extractPdfPageTitle(page1Items: unknown[]): string | undefined {
  const nonEmpty = rebuildAnnotatedLinesFromPdfItems(page1Items).filter(
    (l) => l.text.length > 0 && !isNoiseLine(l.text)
  );
  const letterCandidates = nonEmpty.filter((l) => /[\p{L}\u3040-\u9FFF]/u.test(l.text));
  if (letterCandidates.length === 0) {
    return undefined;
  }

  const peakHeight = Math.max(...letterCandidates.map((l) => l.maxFontHeight));
  const tolerance = 0.5;

  const firstIdx = nonEmpty.findIndex(
    (l) =>
      l.maxFontHeight >= peakHeight - tolerance &&
      /[\p{L}\u3040-\u9FFF]/u.test(l.text)
  );
  if (firstIdx === -1) {
    return undefined;
  }

  const titleParts = [nonEmpty[firstIdx].text];
  for (let i = firstIdx + 1; i < nonEmpty.length; i++) {
    if (nonEmpty[i].maxFontHeight >= peakHeight - tolerance) {
      titleParts.push(nonEmpty[i].text);
    } else {
      break;
    }
  }

  let joined = titleParts[0];
  for (let i = 1; i < titleParts.length; i++) {
    const prevChar = joined[joined.length - 1];
    const nextChar = titleParts[i][0];
    const noSpace = CJK_OR_KANA_RE.test(prevChar) && CJK_OR_KANA_RE.test(nextChar);
    joined = noSpace ? `${joined}${titleParts[i]}` : `${joined} ${titleParts[i]}`;
  }

  return joined.replace(/\s+/g, ' ').trim() || undefined;
}

/**
 * Cleans multi-page or single-block lines: NFKC normalization, repeated page headers/footers,
 * URL-only lines, "Answer: ____" blanks, standalone page numbers, and excess blank lines.
 */
export function cleanDocumentPages(pagesLines: string[][]): string {
  const totalPages = pagesLines.length;
  const pageFrequency = new Map<string, number>();

  if (totalPages >= 2) {
    for (const page of pagesLines) {
      const nonEmpty = page
        .map((l) => normalizeCjkAndCompatibility(l).replace(/[ \t]+/g, ' ').trim())
        .filter(Boolean);
      // Headers and footers live near the top or bottom edges of a page
      const edgeCandidates = new Set<string>([
        ...nonEmpty.slice(0, 2),
        ...nonEmpty.slice(Math.max(0, nonEmpty.length - 2)),
      ]);
      for (const line of edgeCandidates) {
        if (!isQuestionOrOptionLine(line)) {
          pageFrequency.set(line, (pageFrequency.get(line) ?? 0) + 1);
        }
      }
    }
  }

  const repeatThreshold =
    totalPages >= 2 ? Math.max(2, Math.ceil(totalPages / 2)) : Infinity;
  const cleanedPages: string[] = [];

  for (const page of pagesLines) {
    const normalizedPage = page.map((l) =>
      normalizeCjkAndCompatibility(l).replace(/[ \t]+/g, ' ').trim()
    );

    // Identify first and last non-empty indices to catch standalone numeric page headers/footers
    let firstNonEmpty = -1;
    let lastNonEmpty = -1;
    normalizedPage.forEach((line, idx) => {
      if (line) {
        if (firstNonEmpty === -1) firstNonEmpty = idx;
        lastNonEmpty = idx;
      }
    });

    const keptLines: string[] = [];
    normalizedPage.forEach((line, idx) => {
      if (!line) {
        keptLines.push('');
        return;
      }
      if ((pageFrequency.get(line) ?? 0) >= repeatThreshold) {
        return;
      }
      if ((idx === firstNonEmpty || idx === lastNonEmpty) && /^\d{1,3}$/.test(line)) {
        return;
      }
      if (isNoiseLine(line)) {
        return;
      }
      keptLines.push(line);
    });

    const joinedPage = keptLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (joinedPage) {
      cleanedPages.push(joinedPage);
    }
  }

  return cleanedPages.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

function countOptionsInBlock(lines: string[]): number {
  let optionHits = 0;
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Matches "1 foo 2 bar", "1. foo", "A) foo", "(1) foo", "① foo", "ア foo"
    const inlineNumbered = trimmed.match(/(?:^|\s)[1-4](?:[.)．]|\s+)\S/g);
    if (inlineNumbered && inlineNumbered.length >= 1) {
      optionHits += inlineNumbered.length;
      continue;
    }
    const inlineAlpha = trimmed.match(/(?:^|\s)[A-Da-d][.)．]\s*\S/g);
    if (inlineAlpha && inlineAlpha.length >= 1) {
      optionHits += inlineAlpha.length;
      continue;
    }
    const inlineCircled = trimmed.match(/[①②③④]\s*\S/g);
    if (inlineCircled) {
      optionHits += inlineCircled.length;
    }
  }
  return optionHits;
}

/**
 * Local heuristic (no AI) that classifies cleaned study text as either a structured
 * practice quiz (splitting out any answer key) or general study notes.
 */
export function analyzeDocumentStructure(rawText: string): DocumentStructure {
  const normalized = normalizeCjkAndCompatibility(rawText).replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim());
  const cleanedLines = lines.filter((line) => !isNoiseLine(line));
  const cleanFullText = cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();

  let questionsText = cleanFullText;
  let answerKeyText: string | undefined;
  let hasAnswerKey = false;

  const keyMatch = ANSWER_KEY_HEADING_RE.exec(cleanFullText);
  if (keyMatch && typeof keyMatch.index === 'number') {
    const before = cleanFullText.slice(0, keyMatch.index).trim();
    let after = cleanFullText.slice(keyMatch.index).trim();

    // Drop trailing promo / CTA link sections after the answer key
    const promoMatch = TRAILING_PROMO_HEADING_RE.exec(after);
    if (promoMatch && typeof promoMatch.index === 'number') {
      after = after.slice(0, promoMatch.index).trim();
    }

    if (before && after) {
      questionsText = before;
      answerKeyText = after;
      hasAnswerKey = true;
    }
  }

  const qLines = questionsText.split('\n');

  // Pass 1: Explicit "Question N" / "問題 N" / "Pregunta N" / "Q1" headers with nearby options
  const explicitNumbers: number[] = [];
  for (let i = 0; i < qLines.length; i++) {
    const line = qLines[i].trim();
    const m = EXPLICIT_QUESTION_HEADER_RE.exec(line) || SHORT_Q_HEADER_RE.exec(line);
    if (m) {
      const lookahead = qLines.slice(i + 1, i + 9);
      if (countOptionsInBlock(lookahead) >= 2) {
        explicitNumbers.push(Number(m[1]));
      }
    }
  }

  let questionCount = explicitNumbers.length;

  // Pass 2: Numbered stems ("1. ...") followed by 2–4 options before the next stem
  if (questionCount < 3) {
    const stemIndices: number[] = [];
    for (let i = 0; i < qLines.length; i++) {
      if (NUMBERED_STEM_RE.test(qLines[i].trim())) {
        stemIndices.push(i);
      }
    }

    let validStems = 0;
    for (let s = 0; s < stemIndices.length; s++) {
      const start = stemIndices[s] + 1;
      const end = s + 1 < stemIndices.length ? Math.min(stemIndices[s + 1], start + 8) : start + 8;
      if (countOptionsInBlock(qLines.slice(start, end)) >= 2) {
        validStems += 1;
      }
    }
    questionCount = Math.max(questionCount, validStems);
  }

  if (questionCount >= 3) {
    return {
      kind: 'quiz',
      questionCount,
      hasAnswerKey,
      questionsText,
      answerKeyText,
    };
  }

  return {
    kind: 'notes',
    questionCount: 0,
    hasAnswerKey: false,
    questionsText: cleanFullText,
  };
}

export function humanizeDocumentSlug(rawName: string): string {
  const withoutExt = normalizeCjkAndCompatibility(rawName.replace(/\.[^.]+$/, ''));
  const spaced = withoutExt.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!spaced) return 'Uploaded document';
  const withAcronyms = spaced
    .replace(/\bjlpt\b/gi, 'JLPT')
    .replace(/\bn([1-5])\b/gi, 'N$1')
    .replace(/\btopik\b/gi, 'TOPIK')
    .replace(/\bhsk\b/gi, 'HSK')
    .replace(/\bpdf\b/gi, 'PDF');
  return withAcronyms.charAt(0).toUpperCase() + withAcronyms.slice(1);
}

export function extractFirstHeadingLine(cleanedText: string): string | undefined {
  const lines = normalizeCjkAndCompatibility(cleanedText)
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  for (const line of lines.slice(0, 6)) {
    if (
      line.length >= 3 &&
      line.length <= 80 &&
      !/[。！？.!?]$/.test(line) &&
      !isQuestionOrOptionLine(line) &&
      !isNoiseLine(line)
    ) {
      return line.replace(/^#+\s*/, '').trim();
    }
  }
  return undefined;
}

/**
 * Extracts and cleans text locally from uploaded .txt/.md or .pdf files inside the Side Panel.
 */
export async function extractTextFromFile(file: File): Promise<ParsedDocument> {
  if (file.size > MAX_STUDY_FILE_BYTES) {
    throw new Error(STUDY_FILE_TOO_LARGE_MESSAGE);
  }

  const cleanTitle = humanizeDocumentSlug(file.name);
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

  if (file.type === 'application/pdf' || ext === 'pdf') {
    const buffer = await file.arrayBuffer();
    const initParams: DocumentInitParameters & { isEvalSupported?: boolean } = {
      data: new Uint8Array(buffer),
      useSystemFonts: true,
      isEvalSupported: false,
    };
    const loadingTask = getDocument(initParams);

    try {
      const pdf = await loadingTask.promise;
      if (pdf.numPages > MAX_STUDY_PDF_PAGES) {
        throw new Error(STUDY_FILE_TOO_LARGE_MESSAGE);
      }

      const pagesLines: string[][] = [];
      let pdfPage1Title: string | undefined;

      for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
        const page = await pdf.getPage(pageNum);
        const content = await page.getTextContent();
        if (pageNum === 1) {
          pdfPage1Title = extractPdfPageTitle(content.items);
        }
        pagesLines.push(rebuildLinesFromPdfItems(content.items));
      }

      const combined = cleanDocumentPages(pagesLines);
      if (!combined) {
        throw new Error(
          'No selectable text found in this PDF. It may be a scanned image-only PDF.'
        );
      }

      if (estimateTokenCount(combined) > MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT) {
        throw new Error(STUDY_FILE_TOO_LARGE_MESSAGE);
      }

      const structure = analyzeDocumentStructure(combined);
      if (pdfPage1Title) {
        structure.detectedTitle = pdfPage1Title;
      }

      return {
        title: pdfPage1Title || cleanTitle,
        text: combined,
        pageCount: pdf.numPages,
        structure,
      };
    } finally {
      void loadingTask.destroy();
    }
  }

  const rawText = normalizeCjkAndCompatibility(await file.text());
  const lines = rawText.replace(/\r\n?/g, '\n').split('\n');
  const combined = cleanDocumentPages([lines]);
  if (!combined) {
    throw new Error('The selected text file is empty.');
  }

  if (estimateTokenCount(combined) > MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT) {
    throw new Error(STUDY_FILE_TOO_LARGE_MESSAGE);
  }

  return {
    title: cleanTitle,
    text: combined,
    structure: analyzeDocumentStructure(combined),
  };
}
