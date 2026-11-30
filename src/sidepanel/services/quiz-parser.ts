import { normalizeCjkAndCompatibility } from '../../shared/text-normalize';
import type { DocumentStructure } from '../../types';

export interface ParsedQuestion {
  number: number;
  instruction: string;
  stem: string;
  options: string[];
  passageId?: string;
  correctIndex?: number;
  keyExplanation?: string;
}

export interface ParsedPassage {
  id: string;
  label: string;
  text: string;
  startQuestion: number;
  endQuestion: number;
}

export interface ParsedQuizDocument {
  questions: ParsedQuestion[];
  passages: ParsedPassage[];
  hasAnswerKey: boolean;
  droppedCount: number;
}

// Matches "Questions N–M", "Questions N‒M: <subtitle>", "問題N〜M", "Preguntas N-M", etc.
const PASSAGE_RANGE_HEADER_RE =
  /^(?:#+\s*)?(?:questions|question|preguntas|pregunta|問題|問)\s*(\d{1,3})(?!\d)\s*[\u002D\u2010-\u2015\u2212~\u301C\uFF5E]\s*(\d{1,3})(?!\d)(?:\s*[:：\-–—]\s*(.*))?$/i;

// Matches "Question 1 Choose the correct reading.", "問題1 ...", "Q1 ...", "Pregunta 4 ..." (not ranges)
const EXPLICIT_QUESTION_HEADER_RE =
  /^(?:#+\s*)?(?:question|pregunta|問題|問|Q\.?)\s*(\d{1,3})(?!\d)(?!\s*[\u002D\u2010-\u2015\u2212~\u301C\uFF5E]\s*\d)(?:\s*[:：.)．\-–—]\s*|\s+|$)(.*)$/i;

// Matches "1. ...", "1) ...", "1．..." when explicit "Question N" headers are not used
const DOT_NUMBERED_QUESTION_RE = /^(\d{1,3})[.)．]\s+(.+)$/;

const ANSWER_KEY_TITLE_LINE_RE =
  /^(?:#+\s*)?(?:answer\s*key.*|answers(?:\s+(?:and|&)\s+explanations?)?|解答.*|正解.*|respuestas.*|solutions.*)$/i;

const CIRCLED_DIGITS = ['①', '②', '③', '④', '⑤', '⑥'];
const JP_INSTRUCTION_SUFFIX_RE = /(?:選んでください|選びなさい|えらんでください|えらびなさい)[。．.]?$/;
const CJK_OR_KANA_CHAR_RE = /[\u3000-\u30FF\u3400-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

function visualLineWidth(str: string): number {
  let width = 0;
  for (const ch of str) {
    width += CJK_OR_KANA_CHAR_RE.test(ch) ? 2 : 1;
  }
  return width;
}

/**
 * Joins visually wrapped prose lines inside a passage while keeping short lines
 * (greetings, signatures, schedule rows) separate.
 */
function joinWrappedPassageLines(rawLines: string[]): string[] {
  const nonEmpty = rawLines.filter(Boolean);
  if (nonEmpty.length < 2) return rawLines;

  const maxChars = Math.max(...nonEmpty.map((l) => l.length));
  const maxVisual = Math.max(...nonEmpty.map((l) => visualLineWidth(l)));

  // Short tabular blocks (like schedules where every line is ~18-25 chars) are not page-wrapped prose
  if (maxVisual < 55) {
    return rawLines;
  }

  const out: string[] = [];
  let idx = 0;
  while (idx < rawLines.length) {
    let current = rawLines[idx];
    if (!current) {
      out.push(current);
      idx += 1;
      continue;
    }

    while (
      idx + 1 < rawLines.length &&
      rawLines[idx + 1] &&
      current.length >= maxChars * 0.8 &&
      !/[。！？.!?」』）)]$/.test(current)
    ) {
      const next = rawLines[idx + 1];
      const lastCh = current[current.length - 1];
      const firstNextCh = next[0];
      const joinWithoutSpace =
        CJK_OR_KANA_CHAR_RE.test(lastCh) && CJK_OR_KANA_CHAR_RE.test(firstNextCh);
      current = joinWithoutSpace ? `${current}${next}` : `${current} ${next}`;
      idx += 1;
    }

    out.push(current);
    idx += 1;
  }

  return out;
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function lineStartsNumericOption(line: string, num: number): boolean {
  const re = new RegExp(`^(?:\\(${num}\\)|${num}[.)．:]|${num})\\s+\\S`);
  return re.test(line);
}

function lineStartsAlphaOption(line: string, letterUpper: string): boolean {
  const l = letterUpper.toLowerCase();
  const re = new RegExp(`^(?:\\([${letterUpper}${l}]\\)|[${letterUpper}${l}][.)．:])\\s*\\S`);
  return re.test(line);
}

function lineStartsCircledOption(line: string, idx0: number): boolean {
  const sym = CIRCLED_DIGITS[idx0];
  return Boolean(sym && new RegExp(`^${escapeRegex(sym)}\\s*\\S`).test(line));
}

type OptionStyle = 'numeric' | 'alpha' | 'circled';

function detectFirstOptionLine(lines: string[]): { index: number; style: OptionStyle } | null {
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;

    if (lineStartsNumericOption(trimmed, 1)) {
      const hasOption2Nearby =
        /\s+(?:\(2\)|2[.)．:]|2)\s+\S/.test(trimmed) ||
        lines
          .slice(i + 1, i + 4)
          .some((next) => lineStartsNumericOption(next.trim(), 2));
      if (hasOption2Nearby) {
        return { index: i, style: 'numeric' };
      }
    }

    if (lineStartsAlphaOption(trimmed, 'A')) {
      const hasOptionBNearby =
        /\s+(?:\([Bb]\)|[Bb][.)．:])\s*\S/.test(trimmed) ||
        lines
          .slice(i + 1, i + 4)
          .some((next) => lineStartsAlphaOption(next.trim(), 'B'));
      if (hasOptionBNearby) {
        return { index: i, style: 'alpha' };
      }
    }

    if (lineStartsCircledOption(trimmed, 0)) {
      const hasOption2Nearby =
        trimmed.includes('②') ||
        lines
          .slice(i + 1, i + 4)
          .some((next) => lineStartsCircledOption(next.trim(), 1));
      if (hasOption2Nearby) {
        return { index: i, style: 'circled' };
      }
    }
  }
  return null;
}

function extractSequentialOptions(lines: string[], style: OptionStyle): string[] {
  const options: string[] = [];
  let expectedIdx = 0; // 0-based: 0 -> '1' / 'A' / '①'

  const matchLeadingMarker = (text: string, idx0: number): string | null => {
    if (style === 'numeric') {
      const n = idx0 + 1;
      const m = text.match(new RegExp(`^(?:\\(${n}\\)|${n}[.)．:]|${n})\\s+(.+)$`));
      return m ? m[1].trim() : null;
    }
    if (style === 'alpha') {
      const upper = String.fromCharCode(65 + idx0);
      const lower = upper.toLowerCase();
      const m = text.match(
        new RegExp(`^(?:\\([${upper}${lower}]\\)|[${upper}${lower}][.)．:])\\s*(.+)$`)
      );
      return m ? m[1].trim() : null;
    }
    const sym = CIRCLED_DIGITS[idx0];
    if (!sym) return null;
    const m = text.match(new RegExp(`^${escapeRegex(sym)}\\s*(.+)$`));
    return m ? m[1].trim() : null;
  };

  const splitNextInlineMarker = (
    text: string,
    nextIdx0: number
  ): { current: string; rest: string } | null => {
    let re: RegExp;
    if (style === 'numeric') {
      const n = nextIdx0 + 1;
      re = new RegExp(`^(.*?)\\s+(?:\\(${n}\\)|${n}[.)．:]|${n})\\s+(\\S.*)$`);
    } else if (style === 'alpha') {
      const upper = String.fromCharCode(65 + nextIdx0);
      const lower = upper.toLowerCase();
      re = new RegExp(
        `^(.*?)\\s+(?:\\([${upper}${lower}]\\)|[${upper}${lower}][.)．:])\\s*(\\S.*)$`
      );
    } else {
      const sym = CIRCLED_DIGITS[nextIdx0];
      if (!sym) return null;
      re = new RegExp(`^(.*?)\\s*${escapeRegex(sym)}\\s*(\\S.*)$`);
    }
    const m = text.match(re);
    if (!m || !m[1].trim()) return null;
    return { current: m[1].trim(), rest: m[2].trim() };
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (options.length >= 2) break;
      continue;
    }

    const afterFirst = matchLeadingMarker(line, expectedIdx);
    if (afterFirst === null) {
      if (options.length >= 2) break;
      continue;
    }

    let remainder = afterFirst;
    expectedIdx += 1;

    while (expectedIdx < 6) {
      const split = splitNextInlineMarker(remainder, expectedIdx);
      if (!split) break;
      options.push(split.current);
      remainder = split.rest;
      expectedIdx += 1;
    }

    if (remainder) {
      options.push(remainder);
    }
  }

  return options;
}

function parseChoiceTokenToIndex(token: string): number | undefined {
  const t = token.trim();
  if (/^[1-6]$/.test(t)) {
    return Number(t) - 1;
  }
  if (/^[A-Fa-f]$/.test(t)) {
    return t.toUpperCase().charCodeAt(0) - 65;
  }
  const circledIdx = CIRCLED_DIGITS.indexOf(t);
  if (circledIdx !== -1) {
    return circledIdx;
  }
  return undefined;
}

function matchOptionByText(
  options: string[],
  candidateText: string
): { index: number; inlineExplanation?: string } | null {
  const cleaned = candidateText.trim();
  if (!cleaned) return null;

  // 1. Exact match
  const exactIdx = options.findIndex(
    (opt) => opt.trim().toLowerCase() === cleaned.toLowerCase()
  );
  if (exactIdx !== -1) {
    return { index: exactIdx };
  }

  // 2. Prefix match when answer key line has "optionText — explanation..."
  let bestIdx = -1;
  let bestLen = 0;
  for (let i = 0; i < options.length; i++) {
    const opt = options[i].trim();
    if (
      opt &&
      cleaned.toLowerCase().startsWith(opt.toLowerCase()) &&
      opt.length > bestLen
    ) {
      const tail = cleaned.slice(opt.length).trim();
      if (!tail || /^[\-–—:：.(（]/.test(tail)) {
        bestIdx = i;
        bestLen = opt.length;
      }
    }
  }

  if (bestIdx !== -1) {
    const rest = cleaned
      .slice(bestLen)
      .replace(/^[\s\-–—:：.]+/, '')
      .trim();
    return {
      index: bestIdx,
      inlineExplanation: rest || undefined,
    };
  }

  return null;
}

function attachAnswerKey(
  answerKeyText: string,
  questions: ParsedQuestion[]
): void {
  const byNumber = new Map<number, ParsedQuestion>();
  for (const q of questions) {
    byNumber.set(q.number, q);
  }

  const lines = answerKeyText
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !ANSWER_KEY_TITLE_LINE_RE.test(l));

  // Entry start: e.g. "1 1. <opt>", "9 2. <opt>", "10. <opt>", "Q1: B"
  const ENTRY_START_RE = /^(?:Q\.?\s*|問\s*|問題\s*)?(\d{1,3})(?:[.)．:]|\s+)\s*(.+)$/i;

  interface RawKeyEntry {
    qNum: number;
    headerRest: string;
    extraLines: string[];
  }

  const entries: RawKeyEntry[] = [];
  for (const line of lines) {
    const m = ENTRY_START_RE.exec(line);
    const candidateNum = m ? Number(m[1]) : NaN;
    if (m && byNumber.has(candidateNum)) {
      entries.push({
        qNum: candidateNum,
        headerRest: m[2].trim(),
        extraLines: [],
      });
    } else if (entries.length > 0) {
      entries[entries.length - 1].extraLines.push(line);
    }
  }

  for (const entry of entries) {
    const q = byNumber.get(entry.qNum);
    if (!q) continue;

    let resolvedIndex: number | undefined;
    let inlineNote = '';

    // First check if headerRest directly matches an option text (handles missing K like "10. <option>")
    const directOptionMatch = matchOptionByText(q.options, entry.headerRest);

    // Check if headerRest starts with choice K: "1. <opt>", "2) <opt>", "B — ...", "(3) <opt>", or bare "2"
    const choiceMatch = entry.headerRest.match(
      /^\(?([1-6A-Fa-f①②③④⑤⑥])\)?(?:[.)．:\-–—]\s*|\s+|$)(.*)$/
    );

    if (choiceMatch) {
      const kIdx = parseChoiceTokenToIndex(choiceMatch[1]);
      const afterK = choiceMatch[2].trim();
      if (kIdx !== undefined && kIdx >= 0 && kIdx < q.options.length) {
        // Verify: if afterK is non-empty and matches a DIFFERENT option, prefer option text; otherwise K wins
        const afterKMatch = matchOptionByText(q.options, afterK);
        if (afterKMatch) {
          resolvedIndex = afterKMatch.index;
          inlineNote = afterKMatch.inlineExplanation ?? '';
        } else {
          resolvedIndex = kIdx;
          inlineNote = afterK;
        }
      }
    }

    if (resolvedIndex === undefined && directOptionMatch) {
      resolvedIndex = directOptionMatch.index;
      inlineNote = directOptionMatch.inlineExplanation ?? '';
    }

    if (resolvedIndex !== undefined) {
      q.correctIndex = resolvedIndex;
    }

    const explanationParts = [inlineNote, ...entry.extraLines]
      .map((s) => s.trim())
      .filter(Boolean);
    if (explanationParts.length > 0) {
      q.keyExplanation = explanationParts.join(' ');
    }
  }
}

/**
 * Deterministically parses a cleaned quiz document (`structure.kind === 'quiz'`) into
 * verbatim target-language stems, options, shared reading/schedule passages, and answer-key indices.
 */
export function parseQuizDocument(structure: DocumentStructure): ParsedQuizDocument {
  const questionsSource = normalizeCjkAndCompatibility(structure.questionsText).replace(
    /\r\n?/g,
    '\n'
  );
  const lines = questionsSource.split('\n');

  // Determine whether the document uses explicit "Question N" / "問題N" / "Q N" headers
  let explicitHeaderHits = 0;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!PASSAGE_RANGE_HEADER_RE.test(trimmed) && EXPLICIT_QUESTION_HEADER_RE.test(trimmed)) {
      explicitHeaderHits += 1;
    }
  }
  const useExplicitHeaders = explicitHeaderHits >= 3;

  const isQuestionHeader = (
    trimmed: string
  ): { number: number; remainder: string } | null => {
    if (!trimmed || PASSAGE_RANGE_HEADER_RE.test(trimmed)) return null;
    if (useExplicitHeaders) {
      const m = EXPLICIT_QUESTION_HEADER_RE.exec(trimmed);
      return m ? { number: Number(m[1]), remainder: m[2].trim() } : null;
    }
    const mExp = EXPLICIT_QUESTION_HEADER_RE.exec(trimmed);
    if (mExp) {
      return { number: Number(mExp[1]), remainder: mExp[2].trim() };
    }
    const mDot = DOT_NUMBERED_QUESTION_RE.exec(trimmed);
    if (mDot) {
      return { number: Number(mDot[1]), remainder: mDot[2].trim() };
    }
    return null;
  };

  const rawPassages: ParsedPassage[] = [];
  interface RawQuestionSlice {
    number: number;
    headerRemainder: string;
    bodyLines: string[];
  }
  const questionSlices: RawQuestionSlice[] = [];

  let i = 0;
  while (i < lines.length) {
    const trimmed = lines[i].trim();

    // 1. Check for shared passage range header ("Questions 7–8", "Questions 9–10: ...")
    const pMatch = PASSAGE_RANGE_HEADER_RE.exec(trimmed);
    if (pMatch) {
      const startQ = Number(pMatch[1]);
      const endQ = Number(pMatch[2]);
      const subtitle = (pMatch[3] ?? '').trim();
      const passageBody: string[] = [];
      if (subtitle) {
        passageBody.push(subtitle);
      }

      i += 1;
      while (i < lines.length) {
        const peek = lines[i].trim();
        if (PASSAGE_RANGE_HEADER_RE.test(peek) || isQuestionHeader(peek)) {
          break;
        }
        passageBody.push(lines[i].trim());
        i += 1;
      }

      // Trim leading & trailing empty lines, then join visually wrapped prose lines
      while (passageBody.length > 0 && !passageBody[0]) passageBody.shift();
      while (passageBody.length > 0 && !passageBody[passageBody.length - 1]) passageBody.pop();

      const unwrappedBody = joinWrappedPassageLines(passageBody);
      const text = unwrappedBody.join('\n').replace(/\n{3,}/g, '\n\n');
      if (text && endQ >= startQ) {
        const id = `passage-${startQ}-${endQ}`;
        const normalizedLabel = trimmed.replace(
          /[\u002D\u2010-\u2015\u2212~\u301C\uFF5E]/,
          '–'
        );
        rawPassages.push({
          id,
          label: normalizedLabel,
          text,
          startQuestion: startQ,
          endQuestion: endQ,
        });
      }
      continue;
    }

    // 2. Check for question header
    const qHeader = isQuestionHeader(trimmed);
    if (qHeader) {
      // For dot-numbered headers ("1. Test" in cover instructions), verify options exist ahead before treating as a question
      const bodyLines: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        const peek = lines[j].trim();
        if (PASSAGE_RANGE_HEADER_RE.test(peek) || isQuestionHeader(peek)) {
          break;
        }
        bodyLines.push(lines[j]);
        j += 1;
      }

      if (!useExplicitHeaders && detectFirstOptionLine(bodyLines) === null) {
        // Not a multiple-choice question (e.g. numbered instruction list)
        i += 1;
        continue;
      }

      questionSlices.push({
        number: qHeader.number,
        headerRemainder: qHeader.remainder,
        bodyLines,
      });
      i = j;
      continue;
    }

    i += 1;
  }

  const candidateQuestions: ParsedQuestion[] = [];
  let droppedCount = 0;

  for (const slice of questionSlices) {
    const optStart = detectFirstOptionLine(slice.bodyLines);
    if (!optStart) {
      droppedCount += 1;
      continue;
    }

    const rawStemLines = slice.bodyLines
      .slice(0, optStart.index)
      .map((l) => l.trim());
    while (rawStemLines.length > 0 && !rawStemLines[0]) rawStemLines.shift();
    while (rawStemLines.length > 0 && !rawStemLines[rawStemLines.length - 1]) {
      rawStemLines.pop();
    }

    let instruction = slice.headerRemainder;
    // Step 8: For 問題N headers with no inline instruction, move leading Japanese instruction line to instruction
    if (!instruction && rawStemLines.length >= 2 && JP_INSTRUCTION_SUFFIX_RE.test(rawStemLines[0])) {
      instruction = rawStemLines.shift()!;
      while (rawStemLines.length > 0 && !rawStemLines[0]) rawStemLines.shift();
    }

    let stem = rawStemLines.join('\n').trim();

    // If question header had inline text ("1. 母は台所 ____ 料理をしています。") and no separate stem line, use it as stem
    if (!stem && instruction) {
      stem = instruction;
      instruction = '';
    }

    const options = extractSequentialOptions(
      slice.bodyLines.slice(optStart.index),
      optStart.style
    );

    const matchingPassage = rawPassages.find(
      (p) => slice.number >= p.startQuestion && slice.number <= p.endQuestion
    );

    candidateQuestions.push({
      number: slice.number,
      instruction,
      stem,
      options,
      ...(matchingPassage ? { passageId: matchingPassage.id } : {}),
    });
  }

  if (structure.hasAnswerKey && structure.answerKeyText) {
    attachAnswerKey(normalizeCjkAndCompatibility(structure.answerKeyText), candidateQuestions);
  }

  // Final strict validation: verbatim stem & options in cleaned text, >=2 unique options, and valid correctIndex when answer key exists
  const validatedQuestions: ParsedQuestion[] = [];
  for (const q of candidateQuestions) {
    const hasValidStem = Boolean(q.stem) && questionsSource.includes(q.stem);
    const uniqueOpts = new Set(q.options.map((o) => o.toLowerCase())).size;
    const hasValidOptions =
      q.options.length >= 2 &&
      uniqueOpts >= 2 &&
      q.options.every((opt) => Boolean(opt) && questionsSource.includes(opt));
    const hasValidAnswer = structure.hasAnswerKey
      ? typeof q.correctIndex === 'number' &&
        Number.isInteger(q.correctIndex) &&
        q.correctIndex >= 0 &&
        q.correctIndex < q.options.length
      : true;

    if (!hasValidStem || !hasValidOptions || !hasValidAnswer) {
      droppedCount += 1;
      continue;
    }

    validatedQuestions.push(q);
  }

  const usedPassageIds = new Set(
    validatedQuestions.map((q) => q.passageId).filter(Boolean)
  );
  const passages = rawPassages.filter((p) => usedPassageIds.has(p.id));

  return {
    questions: validatedQuestions,
    passages,
    hasAnswerKey: structure.hasAnswerKey,
    droppedCount,
  };
}
