import { normalizeCjkAndCompatibility } from './text-normalize';

export interface LanguageOption {
  code: string;
  name: string;
  nativeName: string;
}

export const SUPPORTED_LANGUAGES: LanguageOption[] = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'ja', name: 'Japanese', nativeName: '日本語' },
  { code: 'es', name: 'Spanish', nativeName: 'Español' },
  { code: 'fr', name: 'French', nativeName: 'Français' },
  { code: 'de', name: 'German', nativeName: 'Deutsch' },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português' },
  { code: 'it', name: 'Italian', nativeName: 'Italiano' },
  { code: 'ko', name: 'Korean', nativeName: '한국어' },
  { code: 'zh', name: 'Chinese', nativeName: '中文' },
  { code: 'ru', name: 'Russian', nativeName: 'Русский' },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية' },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी' },
  { code: 'nl', name: 'Dutch', nativeName: 'Nederlands' },
  { code: 'sv', name: 'Swedish', nativeName: 'Svenska' },
  { code: 'pl', name: 'Polish', nativeName: 'Polski' },
  { code: 'tr', name: 'Turkish', nativeName: 'Türkçe' },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt' },
  { code: 'th', name: 'Thai', nativeName: 'ไทย' },
  { code: 'id', name: 'Indonesian', nativeName: 'Bahasa Indonesia' },
  { code: 'uk', name: 'Ukrainian', nativeName: 'Українська' },
  { code: 'el', name: 'Greek', nativeName: 'Ελληνικά' },
  { code: 'he', name: 'Hebrew', nativeName: 'עברית' },
  { code: 'cs', name: 'Czech', nativeName: 'Čeština' },
  { code: 'fi', name: 'Finnish', nativeName: 'Suomi' },
];

export function getLanguageName(code: string): string {
  if (!code || code === 'auto') return 'Auto-detect';
  const trimmed = code.trim();
  const normalized = trimmed.toLowerCase().split('-')[0];
  const byCode = SUPPORTED_LANGUAGES.find((lang) => lang.code === normalized);
  if (byCode) return byCode.name;
  const lowerFull = trimmed.toLowerCase();
  const byName = SUPPORTED_LANGUAGES.find(
    (lang) =>
      lang.name.toLowerCase() === lowerFull || lang.nativeName.toLowerCase() === lowerFull
  );
  return byName ? byName.name : trimmed;
}

export function detectBrowserExplainLanguage(): string {
  const raw = typeof navigator !== 'undefined' ? navigator.language || 'en' : 'en';
  const base = raw.toLowerCase().split('-')[0];
  const supported = SUPPORTED_LANGUAGES.some((lang) => lang.code === base);
  return supported ? base : 'en';
}

const HIRAGANA_KATAKANA_RE = /[\u3040-\u309F\u30A0-\u30FF\uFF66-\uFF9D]/;
const HANGUL_RE = /[\uAC00-\uD7AF\u1100-\u11FF]/;
const CJK_IDEOGRAPH_RE = /[\u4E00-\u9FFF\u3400-\u4DBF]/;
const CYRILLIC_RE = /[\u0400-\u04FF]/;
const ARABIC_RE = /[\u0600-\u06FF]/;
const DEVANAGARI_RE = /[\u0900-\u097F]/;
const THAI_RE = /[\u0E00-\u0E7F]/;
const GREEK_RE = /[\u0370-\u03FF]/;
const HEBREW_RE = /[\u0590-\u05FF]/;

// Japanese-specific shinjitai / kokuji / iteration mark vs Simplified-Chinese-specific hanzi
const JAPANESE_KANJI_CLUE_RE =
  /[々込畑働峠枠駅図気発読語聞話会社電車円東京大学日本先生今日明日時間世界言葉勉強]/;
const SIMPLIFIED_CHINESE_CLUE_RE =
  /[这们来个说时会对着过发后里么现没进样开从实无与长机已关业两问并应见产东车爱语选红]/;

const LATIN_LETTER_RE = /\p{Script=Latin}/u;

const NON_LATIN_SCRIPT_LANGUAGES = new Set([
  'ja',
  'zh',
  'ko',
  'ar',
  'hi',
  'th',
  'ru',
  'uk',
  'el',
  'he',
]);

/**
 * Script & word heuristic for detecting source language codes.
 */
export function inferSourceLanguageCode(text: string, configuredLearningLanguage: string): string {
  const sample = text.slice(0, 1200);

  if (HIRAGANA_KATAKANA_RE.test(sample)) return 'ja';
  if (HANGUL_RE.test(sample)) return 'ko';
  if (CJK_IDEOGRAPH_RE.test(sample)) {
    if (configuredLearningLanguage === 'ja') return 'ja';
    if (configuredLearningLanguage === 'zh') return 'zh';
    if (SIMPLIFIED_CHINESE_CLUE_RE.test(sample)) return 'zh';
    if (JAPANESE_KANJI_CLUE_RE.test(sample)) return 'ja';
    return 'zh';
  }
  if (ARABIC_RE.test(sample)) return 'ar';
  if (DEVANAGARI_RE.test(sample)) return 'hi';
  if (THAI_RE.test(sample)) return 'th';
  if (GREEK_RE.test(sample)) return 'el';
  if (HEBREW_RE.test(sample)) return 'he';
  if (CYRILLIC_RE.test(sample)) {
    return /[іїєґІЇЄҐ]/.test(sample) ? 'uk' : 'ru';
  }

  if (configuredLearningLanguage && configuredLearningLanguage !== 'auto') {
    const normalized = configuredLearningLanguage.toLowerCase().split('-')[0];
    if (!NON_LATIN_SCRIPT_LANGUAGES.has(normalized) || !LATIN_LETTER_RE.test(sample)) {
      return normalized;
    }
  }

  const scores = scoreLatinLanguages(sample);

  let best = scores[0];
  for (const candidate of scores.slice(1)) {
    if (candidate.hits > best.hits) {
      best = candidate;
    }
  }

  return best.hits > 0 ? best.lang : 'en';
}

interface LanguageScore {
  lang: string;
  hits: number;
}

interface LatinLanguageProfile {
  lang: string;
  distinctiveWords: ReadonlySet<string>;
  sharedWords: ReadonlySet<string>;
  distinctiveChars?: RegExp;
  sharedChars?: RegExp;
}

const DISTINCTIVE_WORD_WEIGHT = 1.5;
const SHARED_WORD_WEIGHT = 0.5;
const DISTINCTIVE_CHAR_WEIGHT = 2;
const SHARED_CHAR_WEIGHT = 0.5;

const LATIN_LANGUAGE_PROFILES: readonly LatinLanguageProfile[] = [
  {
    lang: 'en',
    distinctiveWords: new Set([
      'the', 'and', 'are', 'were', 'of', 'for', 'with', 'from', 'by',
      'that', 'this', 'these', 'those', 'not', 'have', 'has', 'will',
      'would', 'could', 'should', 'can', 'does', 'did', 'been', 'being',
      'she', 'they', 'them', 'their', 'you', 'your', 'our', 'his',
      'its', 'who', 'what', 'which', 'where', 'when', 'why', 'how', 'because',
      'while', 'although', 'about', 'after', 'before', 'between', 'through',
      'into', 'out', 'also', 'very', 'just', 'only', 'now',
      'then', 'here', 'there', 'today', 'yesterday', 'tomorrow', 'always',
      'never', 'more', 'most', 'some', 'many', 'much', 'all', 'both', 'each',
      'every', 'other', 'another', 'such', 'than', 'but', 'however', 'without',
      'during', 'except', 'means', 'used', 'correct', 'choose', 'read', 'use',
      'best', 'answer', 'sentence', 'word', 'blank', 'next', 'last', 'week',
    ]),
    sharedWords: new Set([
      'a', 'an', 'in', 'on', 'at', 'to', 'is', 'as', 'or', 'if', 'so', 'no',
      'be', 'do', 'go', 'up', 'he', 'we', 'it', 'me', 'my', 'us', 'i',
      'was', 'had', 'her', 'over', 'under',
    ]),
  },
  {
    lang: 'es',
    distinctiveWords: new Set([
      'el', 'los', 'las', 'unos', 'unas', 'pero', 'sino', 'aunque',
      'hacia', 'hasta', 'durante', 'según', 'sin',
      'están', 'estoy', 'estaba', 'fueron', 'había', 'tiene', 'tienen',
      'puede', 'pueden', 'hacer', 'hace', 'muy', 'más', 'menos', 'también',
      'tampoco', 'siempre', 'nunca', 'ahora', 'después', 'ayer', 'hoy',
      'mañana', 'todavía', 'aquí', 'allí', 'donde', 'dónde', 'cuando', 'cuándo',
      'quien', 'quién', 'quienes', 'cual', 'cuál', 'qué', 'cómo', 'cuánto',
      'nosotros', 'nosotras', 'ustedes', 'ellos', 'ellas', 'usted', 'ella',
      'él', 'yo', 'nuestro', 'nuestra', 'nuestros', 'nuestras', 'vuestro',
      'esto', 'eso', 'estos', 'estas', 'esos', 'esas', 'aquel', 'aquella',
      'todas', 'toda', 'cada', 'otro', 'otra', 'otros', 'otras',
      'algo', 'alguien', 'nada', 'nadie', 'solo', 'sólo',
      'usa', 'indica', 'opción', 'lectura', 'oración', 'verbo', 'partícula',
      'respuesta', 'correcta', 'elige', 'elija', 'lee', 'lea', 'palabra',
    ]),
    sharedWords: new Set([
      'de', 'del', 'la', 'en', 'un', 'una', 'con', 'al', 'a', 'o', 'y', 'por',
      'para', 'como', 'porque', 'esta', 'está', 'este', 'que', 'se', 'no', 'es',
      'ha', 'me', 'te', 'lo', 'le', 'mi', 'tu', 'su', 'si', 'ni', 'ya', 'va',
      'mas', 'son', 'entre', 'sobre', 'desde', 'antes', 'todo', 'todos', 'significa',
    ]),
    distinctiveChars: /[¿¡ñ]/g,
    sharedChars: /[áéíóúü]/g,
  },
  {
    lang: 'fr',
    distinctiveWords: new Set([
      'les', 'une', 'dans', 'avec', 'pour', 'sur', 'sous', 'vers', 'chez',
      'depuis', 'pendant', 'sans', 'contre', 'avant', 'après', 'mais',
      'donc', 'car', 'quand', 'comment', 'pourquoi', 'combien', 'où', 'dont',
      'est', 'sont', 'était', 'étaient', 'sera', 'seront', 'être', 'avoir',
      'avons', 'avez', 'ont', 'avait', 'fait', 'faire', 'peut', 'peuvent',
      'nous', 'vous', 'ils', 'elles', 'elle', 'lui', 'leur', 'leurs', 'notre',
      'votre', 'mon', 'ton', 'mes', 'tes', 'ses', 'nos', 'vos',
      'ce', 'cet', 'cette', 'ces', 'cela', 'ceci', 'celui', 'celle', 'ceux',
      'pas', 'plus', 'moins', 'très', 'bien', 'aussi', 'toujours', 'jamais',
      'maintenant', 'hier', 'demain', 'aujourd', 'ici', 'alors', 'encore',
      'déjà', 'tout', 'tous', 'toute', 'toutes', 'autre', 'autres', 'même',
      'aux', 'au', 'du', 'et', 'signifie', 'choisissez', 'lisez',
      'meilleure', 'réponse', 'phrase', 'mot', 'lecture',
    ]),
    sharedWords: new Set([
      'de', 'des', 'la', 'le', 'en', 'un', 'a', 'il', 'je', 'tu', 'on', 'se',
      'me', 'te', 'ne', 'ni', 'si', 'qui', 'que', 'non', 'ma', 'va', 'par',
      'ou', 'son', 'entre',
    ]),
    distinctiveChars: /[œæëïÿ]/g,
    sharedChars: /[éèêàâùûôîç]/g,
  },
  {
    lang: 'de',
    distinctiveWords: new Set([
      'der', 'das', 'dem', 'ein', 'eine', 'einer', 'einem', 'einen', 'eines',
      'und', 'oder', 'aber', 'denn', 'weil', 'dass', 'wenn', 'obwohl', 'während',
      'nicht', 'kein', 'keine', 'keinen', 'keinem', 'mit', 'auf', 'für', 'von',
      'aus', 'bei', 'nach', 'vor', 'über', 'unter', 'zwischen', 'durch', 'gegen',
      'ohne', 'seit', 'bis', 'zum', 'zur', 'vom', 'beim', 'ist', 'sind',
      'waren', 'wird', 'werden', 'wurde', 'wurden', 'hat', 'haben', 'hatte',
      'kann', 'können', 'muss', 'müssen', 'soll', 'will', 'wollen', 'ich',
      'wir', 'ihr', 'sie', 'ihn', 'ihm', 'ihnen', 'mein', 'dein', 'sein',
      'unser', 'euer', 'dieser', 'diese', 'dieses', 'diesen', 'jeder',
      'alles', 'sehr', 'auch', 'noch', 'schon', 'immer', 'heute', 'gestern',
      'jetzt', 'hier', 'dort', 'wann', 'warum', 'wie', 'wer', 'wo',
      'bedeutet', 'wählen', 'richtige', 'antwort', 'satz',
    ]),
    sharedWords: new Set([
      'die', 'den', 'des', 'in', 'an', 'am', 'im', 'zu', 'es', 'er', 'so',
      'da', 'ja', 'du', 'man', 'als', 'war', 'was', 'alle', 'morgen',
    ]),
    distinctiveChars: /[ß]/g,
    sharedChars: /[äöü]/g,
  },
  {
    lang: 'pt',
    distinctiveWords: new Set([
      'não', 'uma', 'uns', 'umas', 'com', 'você', 'vocês', 'nós', 'eles', 'elas',
      'ele', 'ela', 'eu', 'meu', 'minha', 'seu', 'sua', 'nosso', 'nossa',
      'isso', 'isto', 'aquilo', 'esse', 'essa', 'esses', 'essas', 'estes',
      'estas', 'aquele', 'aquela', 'pelo', 'pela', 'pelos', 'pelas', 'dos',
      'das', 'nos', 'nas', 'ao', 'aos', 'à', 'às', 'são', 'estão', 'estava',
      'foi', 'foram', 'era', 'eram', 'será', 'tem', 'têm', 'tinha', 'ter',
      'ser', 'fazer', 'fez', 'pode', 'podem', 'muito', 'muita', 'muitos',
      'muitas', 'mais', 'também', 'ainda', 'sempre', 'nunca', 'agora',
      'ontem', 'hoje', 'amanhã', 'depois', 'aqui', 'ali', 'onde',
      'quando', 'quem', 'qual', 'quais', 'quanto', 'embora', 'porém', 'então',
      'assim', 'sem', 'até', 'opção', 'correta', 'escolha', 'leia', 'resposta',
    ]),
    sharedWords: new Set([
      'de', 'da', 'do', 'o', 'a', 'os', 'as', 'e', 'em', 'um', 'na', 'no',
      'para', 'por', 'como', 'porque', 'esta', 'está', 'este', 'que', 'se',
      'mas', 'me', 'te', 'ou', 'entre', 'sobre', 'desde', 'antes', 'contra',
      'menos', 'significa', 'frase',
    ]),
    distinctiveChars: /[ãõ]/g,
    sharedChars: /[áàâéêíóôúç]/g,
  },
  {
    lang: 'it',
    distinctiveWords: new Set([
      'gli', 'che', 'sono', 'siamo', 'siete', 'erano', 'sarà', 'stato',
      'stata', 'stati', 'state', 'essere', 'avere', 'hanno', 'abbiamo', 'aveva',
      'può', 'possono', 'deve', 'devono', 'della', 'dello', 'delle', 'degli',
      'dei', 'nel', 'nella', 'nello', 'nelle', 'negli', 'sul', 'sulla',
      'sulle', 'dal', 'dalla', 'dalle', 'alla', 'agli', 'questo',
      'questa', 'questi', 'queste', 'quello', 'quella', 'quelli', 'quelle',
      'anche', 'molto', 'molti', 'molte', 'più', 'meno', 'sempre', 'mai',
      'oggi', 'ieri', 'domani', 'ora', 'adesso', 'dopo', 'prima', 'ancora',
      'già', 'così', 'però', 'perché', 'quando', 'dove', 'come', 'cosa', 'chi',
      'quale', 'quali', 'tutto', 'tutti', 'tutta', 'tutte', 'altro', 'altra',
      'altri', 'altre', 'noi', 'voi', 'loro', 'mio', 'mia', 'tuo', 'tua',
      'suo', 'sua', 'nostro', 'nostra', 'vostro', 'vostra', 'senza', 'tra',
      'fra', 'verso', 'contro', 'sopra', 'sotto', 'oppure', 'mentre',
      'risposta', 'scegli', 'leggi', 'parola',
    ]),
    sharedWords: new Set([
      'il', 'lo', 'la', 'le', 'i', 'un', 'una', 'di', 'del', 'da', 'in', 'con',
      'per', 'a', 'e', 'o', 'al', 'ha', 'non', 'no', 'ma', 'se', 'si', 'mi',
      'ti', 'ci', 'vi', 'ne', 'su', 'tu', 'qui', 'alle', 'era', 'significa',
      'frase',
    ]),
    distinctiveChars: /[ìò]/g,
    sharedChars: /[àèéù]/g,
  },
  {
    lang: 'nl',
    distinctiveWords: new Set([
      'het', 'een', 'van', 'voor', 'met', 'naar', 'uit', 'door', 'onder',
      'tegen', 'tussen', 'zonder', 'tijdens', 'bij', 'aan', 'tot', 'sinds',
      'zijn', 'bent', 'wordt', 'worden', 'werd', 'werden',
      'heeft', 'hebben', 'hadden', 'kunnen', 'kon', 'moet',
      'moeten', 'zal', 'zullen', 'zou', 'zouden', 'wil', 'willen', 'gaat',
      'gaan', 'ging', 'komt', 'komen', 'ik', 'hij', 'zij', 'wij', 'jij',
      'jullie', 'hun', 'hem', 'haar', 'mijn', 'jouw', 'ons', 'onze', 'dit',
      'dat', 'deze', 'niet', 'geen', 'ook', 'maar', 'want', 'omdat', 'toen',
      'altijd', 'nooit', 'gisteren', 'vandaag', 'daar', 'waar',
      'wanneer', 'waarom', 'hoe', 'wie', 'wat', 'veel', 'meer',
      'nog', 'wel', 'toch', 'weer', 'heel', 'erg', 'nieuwe', 'nieuw',
    ]),
    sharedWords: new Set([
      'de', 'en', 'in', 'is', 'op', 'te', 'er', 'we', 'je', 'ze', 'me', 'al',
      'of', 'na', 'die', 'dan', 'als', 'was', 'waren', 'had', 'kan', 'ben',
      'nu', 'hier', 'alle', 'alles', 'over', 'ja', 'morgen',
    ]),
    sharedChars: /[ëïé]/g,
  },
  {
    lang: 'sv',
    distinctiveWords: new Set([
      'och', 'att', 'det', 'som', 'är', 'inte', 'för', 'med', 'till',
      'på', 'från', 'ett', 'har', 'hade', 'ska', 'skulle', 'kunde',
      'måste', 'vill', 'ville', 'blir', 'blev', 'vara', 'bli', 'jag', 'han',
      'hon', 'dem', 'deras', 'vår', 'vårt', 'våra', 'min', 'mitt', 'mina',
      'din', 'ditt', 'dina', 'sin', 'sitt', 'sina', 'detta', 'dessa', 'denna',
      'men', 'eller', 'också', 'bara', 'redan', 'alltid', 'aldrig', 'idag',
      'igår', 'imorgon', 'här', 'där', 'när', 'varför', 'hur', 'vem', 'vad',
      'vilken', 'vilket', 'vilka', 'mycket', 'många', 'alla', 'allt', 'efter',
      'före', 'över', 'mellan', 'genom', 'utan', 'sedan', 'eftersom',
      'även', 'dock', 'nya',
    ]),
    sharedWords: new Set([
      'en', 'den', 'de', 'i', 'av', 'om', 'vi', 'ni', 'du', 'nu', 'så', 'ha',
      'ja', 'per', 'man', 'var', 'kan', 'under',
    ]),
    distinctiveChars: /[å]/g,
    sharedChars: /[äö]/g,
  },
  {
    lang: 'pl',
    distinctiveWords: new Set([
      'nie', 'się', 'jest', 'są', 'był', 'była', 'było', 'byli', 'będzie',
      'będą', 'być', 'mam', 'masz', 'mają', 'mamy', 'może', 'mogą', 'można',
      'trzeba', 'że', 'oraz', 'albo', 'lub', 'więc', 'jeśli', 'jeżeli',
      'ponieważ', 'gdy', 'kiedy', 'gdzie', 'dlaczego', 'który', 'która',
      'które', 'którzy', 'których', 'przez', 'dla', 'przed', 'między',
      'przy', 'czy', 'już', 'jeszcze', 'bardzo', 'tylko', 'też',
      'także', 'zawsze', 'nigdy', 'teraz', 'wczoraj', 'dzisiaj', 'dziś',
      'jutro', 'tutaj', 'wszystko', 'wszyscy', 'każdy', 'inny', 'inna',
      'tego', 'tej', 'tym', 'tych', 'mnie', 'ciebie', 'jego',
      'jej', 'nasz', 'nasza', 'wasz', 'swój', 'swoje',
    ]),
    sharedWords: new Set([
      'i', 'w', 'z', 'a', 'o', 'do', 'na', 'po', 'za', 'od', 'to', 'ta', 'ten',
      'jak', 'co', 'on', 'ona', 'oni', 'my', 'wy', 'ty', 'ja', 'tu', 'mi', 'je',
      'ze', 'ale', 'bez', 'pod', 'nad', 'tam', 'ich',
    ]),
    distinctiveChars: /[łąęśćńźż]/g,
    sharedChars: /[ó]/g,
  },
  {
    lang: 'tr',
    distinctiveWords: new Set([
      'bir', 'için', 'ama', 'fakat', 'ancak', 'ile', 'değil', 'çok', 'daha',
      'gibi', 'kadar', 'olarak', 'sonra', 'önce', 'şimdi', 'dün', 'bugün',
      'yarın', 'hiç', 'hep', 'bazı', 'tüm', 'bütün', 'diğer', 'başka',
      'sen', 'biz', 'siz', 'onlar', 'benim', 'senin', 'onun', 'bizim',
      'sizin', 'onların', 'bu', 'şu', 'bunlar', 'şunlar', 'burada', 'orada',
      'nerede', 'nasıl', 'neden', 'niçin', 'kim', 'hangi', 'çünkü',
      'eğer', 'veya', 'hem', 'bile', 'artık', 'hala', 'hâlâ', 'yine',
      'yok', 'oldu', 'olan', 'olmak', 'etmek', 'yapmak',
      'dedi', 'göre', 'karşı', 'doğru', 'üzerinde', 'arasında', 'içinde',
    ]),
    sharedWords: new Set([
      've', 'da', 'de', 'o', 'ne', 'ki', 'mi', 'mı', 'mu', 'mü', 'su',
      'en', 'ya', 'ben', 'her', 'var',
    ]),
    distinctiveChars: /[ğış]|i\u0307/g,
    sharedChars: /[çöü]/g,
  },
  {
    lang: 'vi',
    distinctiveWords: new Set([
      'không', 'của', 'và', 'là', 'có', 'trong', 'cho', 'với', 'được', 'một',
      'những', 'các', 'này', 'đó', 'kia', 'khi', 'nhưng', 'vì', 'nếu', 'để',
      'từ', 'đến', 'đã', 'đang', 'sẽ', 'rất', 'nhiều', 'ít', 'tất', 'cả',
      'mỗi', 'khác', 'tôi', 'bạn', 'anh', 'chị', 'chúng', 'họ', 'mình', 'người',
      'hôm', 'ngày', 'mai', 'nay', 'qua', 'luôn', 'chưa', 'rồi', 'cũng', 'chỉ',
      'vẫn', 'lại', 'hơn', 'nhất', 'tại', 'sao', 'đâu', 'nào', 'gì', 'ai',
      'như', 'về', 'theo', 'trên', 'dưới', 'trước', 'sau', 'giữa', 'hay', 'hoặc',
    ]),
    sharedWords: new Set(['vi', 'do', 'ra', 'ma', 'ta', 'ba', 'ca', 'la']),
    distinctiveChars:
      /[đăơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/g,
    sharedChars: /[âêô]/g,
  },
  {
    lang: 'id',
    distinctiveWords: new Set([
      'yang', 'dan', 'tidak', 'bukan', 'ini', 'itu', 'dengan', 'untuk', 'dari',
      'pada', 'adalah', 'ialah', 'akan', 'sudah', 'telah', 'belum', 'sedang',
      'bisa', 'dapat', 'harus', 'mau', 'ingin', 'juga', 'atau', 'tetapi', 'tapi',
      'namun', 'karena', 'sebab', 'jika', 'kalau', 'ketika', 'saat', 'sebelum',
      'sesudah', 'setelah', 'kemarin', 'besok', 'sekarang', 'selalu', 'pernah',
      'saya', 'aku', 'kamu', 'anda', 'dia', 'mereka', 'kami', 'kita', 'sini',
      'sana', 'mana', 'kapan', 'mengapa', 'kenapa', 'bagaimana', 'siapa', 'apa',
      'sangat', 'banyak', 'semua', 'lebih', 'paling', 'baru', 'besar', 'kecil',
      'baik', 'ada', 'menjadi', 'membuat', 'mengatakan', 'pergi', 'datang',
      'lagi', 'masih', 'hanya', 'saja', 'oleh', 'tentang', 'seperti', 'antara',
      'tanpa', 'dalam', 'atas', 'bawah', 'hari',
    ]),
    sharedWords: new Set(['di', 'ke', 'ya', 'mas', 'tak', 'pun']),
  },
  {
    lang: 'cs',
    distinctiveWords: new Set([
      'není', 'jsou', 'jsem', 'jsme', 'jste', 'byl', 'byla', 'bylo', 'byli',
      'bude', 'budou', 'být', 'mám', 'máš', 'mají', 'máme', 'může', 'mohou',
      'musí', 'chce', 'který', 'která', 'které', 'kteří', 'kterých', 'protože',
      'když', 'jestli', 'pokud', 'nebo', 'však', 'také', 'taky', 'velmi',
      'jen', 'pouze', 'už', 'ještě', 'včera', 'dnes', 'zítra', 'teď', 'nyní',
      'vždy', 'nikdy', 'tady', 'zde', 'kde', 'kdy', 'proč', 'kdo',
      'všechno', 'všichni', 'každý', 'jiný', 'tento', 'tato', 'toto', 'tito',
      'jeho', 'její', 'jejich', 'náš', 'naše', 'váš', 'vaše', 'můj', 'moje',
      'svůj', 'svoje', 'před', 'mezi', 'přes', 'pro', 'podle',
      'při', 'ani', 'aby', 'kdyby',
    ]),
    sharedWords: new Set([
      'a', 'i', 'v', 's', 'z', 'k', 'o', 'u', 'na', 'do', 'po', 'za', 'od',
      'je', 'se', 'si', 'to', 'ta', 'ten', 'ne', 've', 'ze', 'co', 'jak',
      'on', 'ona', 'oni', 'my', 'vy', 'ty', 'já', 'tu', 'mi', 'no',
      'ale', 'bez', 'pod', 'nad', 'tam',
    ]),
    distinctiveChars: /[řěůčšžďťň]/g,
    sharedChars: /[áéíóúý]/g,
  },
  {
    lang: 'fi',
    distinctiveWords: new Set([
      'ei', 'oli', 'ovat', 'olla', 'ole', 'olen', 'olet', 'olemme', 'olette',
      'hän', 'minä', 'sinä', 'heidän', 'meidän', 'teidän', 'minun', 'sinun',
      'hänen', 'tämä', 'tuo', 'nämä', 'nuo', 'että', 'mutta', 'kun', 'jos',
      'kuin', 'koska', 'vaikka', 'tai', 'sekä', 'myös', 'nyt', 'aina', 'koskaan',
      'eilen', 'tänään', 'huomenna', 'hyvin', 'paljon', 'vähän', 'kaikki',
      'jokainen', 'muu', 'toinen', 'voi', 'voivat', 'pitää', 'täytyy', 'tulee',
      'menee', 'sanoo', 'joka', 'jotka', 'missä', 'mistä', 'mihin', 'milloin',
      'miksi', 'mitä', 'mikä', 'kuka', 'kuinka', 'miten', 'kanssa', 'ilman',
      'ennen', 'jälkeen', 'täällä', 'siellä', 'vielä', 'vain', 'niin', 'sitten',
      'kuitenkin', 'siksi', 'sillä', 'jotta', 'tässä', 'siinä',
    ]),
    sharedWords: new Set(['ja', 'on', 'se', 'me', 'te', 'he', 'jo', 'ne', 'en']),
    sharedChars: /[äö]/g,
  },
];

function scoreLatinLanguages(sample: string): LanguageScore[] {
  const lower = sample.toLowerCase();
  const words = lower.match(/\p{L}+(?:['’]\p{L}+)*/gu) ?? [];
  const countMatches = (re?: RegExp) => (re ? lower.match(re)?.length ?? 0 : 0);

  return LATIN_LANGUAGE_PROFILES.map((profile) => {
    let hits =
      countMatches(profile.distinctiveChars) * DISTINCTIVE_CHAR_WEIGHT +
      countMatches(profile.sharedChars) * SHARED_CHAR_WEIGHT;

    for (const word of words) {
      if (profile.distinctiveWords.has(word)) {
        hits += DISTINCTIVE_WORD_WEIGHT;
      } else if (profile.sharedWords.has(word)) {
        hits += SHARED_WORD_WEIGHT;
      }
    }

    return { lang: profile.lang, hits };
  });
}

function stripTargetQuotesForProseCheck(
  prose: string,
  expected: string,
  source: string
): string {
  let cleaned = normalizeCjkAndCompatibility(prose)
    .replace(/\b(?:JLPT|N[1-5]|TOPIK|HSK|CEFR)\b/gi, ' ')
    .trim();
  if (!cleaned) return '';

  if (!NON_LATIN_SCRIPT_LANGUAGES.has(expected) && NON_LATIN_SCRIPT_LANGUAGES.has(source)) {
    const stripped = cleaned
      .replace(/「[^」]*」|『[^』]*』|【[^】]*】/g, ' ')
      .replace(/（[^）]*）/g, ' ')
      .replace(
        /[\u3000-\u30FF\u3400-\u9FFF\uAC00-\uD7AF\u0400-\u04FF\u0600-\u06FF\u0900-\u097F\u0E00-\u0E7F\u0370-\u03FF\u0590-\u05FF]+/g,
        ' '
      )
      .replace(/\s+/g, ' ')
      .trim();

    const latinLetters = stripped.match(/[A-Za-zÀ-ÿ]/g)?.length ?? 0;
    if (latinLetters >= 3) {
      cleaned = stripped;
    }
  }

  return cleaned;
}

/**
 * Detects the dominant prose language of explanations/summaries/titles even when they quote
 * target-language words or exam codes.
 */
export async function detectExplanationProseLanguage(
  prose: string,
  expectedExplainLang: string,
  targetSourceLang: string
): Promise<string> {
  const expected = expectedExplainLang.toLowerCase().split('-')[0] || 'en';
  const source = targetSourceLang.toLowerCase().split('-')[0] || 'en';
  const cleaned = stripTargetQuotesForProseCheck(prose, expected, source);
  if (!cleaned) return expected;
  return detectSourceLanguageCode(cleaned, 'auto');
}

/**
 * Detects language with a confidence flag using script and word heuristics.
 * For short snippets (like a parenthetical in a flashcard back), requires >=2 clear hits
 * and 0 expected-language hits; if ambiguous, returns `confident: false`.
 */
export async function detectProseLanguageWithConfidence(
  prose: string,
  expectedExplainLang: string,
  targetSourceLang: string,
  options?: { strictShort?: boolean }
): Promise<{ lang: string; confident: boolean }> {
  const expected = expectedExplainLang.toLowerCase().split('-')[0] || 'en';
  const source = targetSourceLang.toLowerCase().split('-')[0] || 'en';
  const cleaned = stripTargetQuotesForProseCheck(prose, expected, source);
  if (!cleaned) {
    return { lang: expected, confident: false };
  }

  // Unambiguous non-Latin script check
  if (HIRAGANA_KATAKANA_RE.test(cleaned)) return { lang: 'ja', confident: true };
  if (HANGUL_RE.test(cleaned)) return { lang: 'ko', confident: true };
  if (ARABIC_RE.test(cleaned)) return { lang: 'ar', confident: true };
  if (DEVANAGARI_RE.test(cleaned)) return { lang: 'hi', confident: true };
  if (THAI_RE.test(cleaned)) return { lang: 'th', confident: true };
  if (GREEK_RE.test(cleaned)) return { lang: 'el', confident: true };
  if (HEBREW_RE.test(cleaned)) return { lang: 'he', confident: true };
  if (CYRILLIC_RE.test(cleaned)) {
    return { lang: /[іїєґІЇЄҐ]/.test(cleaned) ? 'uk' : 'ru', confident: true };
  }
  if (CJK_IDEOGRAPH_RE.test(cleaned)) {
    return {
      lang: inferSourceLanguageCode(cleaned, source),
      confident: true,
    };
  }

  const scores = scoreLatinLanguages(cleaned);
  const sorted = [...scores].sort((a, b) => b.hits - a.hits);
  const expectedHits = scores.find((s) => s.lang === expected)?.hits ?? 0;

  if (options?.strictShort) {
    // Only flag short parentheticals if heuristic has >=2 clear hits and 0 expected-language hits
    if (sorted[0].hits >= 2 && sorted[0].hits > sorted[1].hits && expectedHits === 0) {
      return { lang: sorted[0].lang, confident: true };
    }
    return { lang: expected, confident: false };
  }

  if (sorted[0].hits >= 2 && sorted[0].hits > sorted[1].hits && sorted[0].hits > expectedHits) {
    return { lang: sorted[0].lang, confident: true };
  }
  if (expectedHits > 0 && sorted[0].lang === expected) {
    return { lang: expected, confident: true };
  }
  return { lang: expected, confident: false };
}

export interface StudyProseCheckInput {
  title: string;
  summary: string;
  instructions: string[];
  explanations: string[];
  flashcardBacks: string[];
  passageLabels?: string[];
}

export interface StudyProseCheckResult {
  needsRepair: boolean;
  /** Indices of flashcards whose trailing parenthetical in the meaning part was confidently flagged as another language */
  flaggedFlashcardIndices: Set<number>;
}

export function extractFlashcardMeaningSegment(back: string): string {
  const sepMatch = back.match(/[·•—–:]\s*(.+)$/);
  if (sepMatch) {
    return sepMatch[1].trim();
  }
  return back
    .replace(/^[\u3040-\u30FFー\s]+\([A-Za-z\s'-]+\)\s*/, '')
    .trim();
}

/**
 * Generic language-detection check across `title`, `summary`, `instructions`, `explanations`,
 * `flashcardBacks` (including trailing parentheticals), and `passageLabels`.
 */
export async function analyzeStudyProseLanguage(
  fields: StudyProseCheckInput,
  expectedExplainLang: string,
  targetSourceLang: string
): Promise<StudyProseCheckResult> {
  const expected = expectedExplainLang.toLowerCase().split('-')[0] || 'en';
  const source = targetSourceLang.toLowerCase().split('-')[0] || 'en';
  const flaggedFlashcardIndices = new Set<number>();
  let needsRepair = false;

  // 1. Title check
  const titleCheck = await detectProseLanguageWithConfidence(fields.title, expected, source);
  if (titleCheck.confident && titleCheck.lang !== expected) {
    needsRepair = true;
  }

  // 2. Summary check
  if (fields.summary.trim()) {
    const summaryCheck = await detectProseLanguageWithConfidence(fields.summary, expected, source);
    if (summaryCheck.confident && summaryCheck.lang !== expected) {
      needsRepair = true;
    }
  }

  // 3. Instructions check (joined + individual so a single untranslated instruction triggers repair)
  const nonEmptyInstructions = fields.instructions.map((s) => s.trim()).filter(Boolean);
  if (nonEmptyInstructions.length > 0) {
    const joinedInst = await detectProseLanguageWithConfidence(
      nonEmptyInstructions.join(' '),
      expected,
      source
    );
    if (joinedInst.confident && joinedInst.lang !== expected) {
      needsRepair = true;
    } else {
      for (const inst of nonEmptyInstructions) {
        const singleInst = await detectProseLanguageWithConfidence(inst, expected, source);
        if (singleInst.confident && singleInst.lang !== expected) {
          needsRepair = true;
          break;
        }
      }
    }
  }

  // 4. Explanations check (joined + individual)
  const nonEmptyExplanations = fields.explanations.map((s) => s.trim()).filter(Boolean);
  if (nonEmptyExplanations.length > 0) {
    const joinedExp = await detectProseLanguageWithConfidence(
      nonEmptyExplanations.join(' '),
      expected,
      source
    );
    if (joinedExp.confident && joinedExp.lang !== expected) {
      needsRepair = true;
    } else {
      for (const exp of nonEmptyExplanations) {
        const singleExp = await detectProseLanguageWithConfidence(exp, expected, source);
        if (singleExp.confident && singleExp.lang !== expected) {
          needsRepair = true;
          break;
        }
      }
    }
  }

  // 5. Passage labels check
  for (const lbl of fields.passageLabels ?? []) {
    const lblCheck = await detectProseLanguageWithConfidence(lbl, expected, source);
    if (lblCheck.confident && lblCheck.lang !== expected) {
      needsRepair = true;
      break;
    }
  }

  // 6. Flashcard backs check (meaning prose + trailing parenthetical check)
  const meanings: string[] = [];
  for (let i = 0; i < fields.flashcardBacks.length; i++) {
    const back = fields.flashcardBacks[i];
    const meaningSeg = extractFlashcardMeaningSegment(back);
    if (meaningSeg) {
      meanings.push(meaningSeg);
      const trailingParenMatch = meaningSeg.match(/\(([^()]+)\)\s*$/);
      if (trailingParenMatch && trailingParenMatch[1].trim()) {
        const parenCheck = await detectProseLanguageWithConfidence(
          trailingParenMatch[1].trim(),
          expected,
          source,
          { strictShort: true }
        );
        if (parenCheck.confident && parenCheck.lang !== expected && parenCheck.lang !== source) {
          flaggedFlashcardIndices.add(i);
          needsRepair = true;
        }
      }
    }
  }

  if (meanings.length > 0) {
    const joinedFc = await detectProseLanguageWithConfidence(
      meanings.join(' '),
      expected,
      source
    );
    if (joinedFc.confident && joinedFc.lang !== expected) {
      needsRepair = true;
    }
  }

  return { needsRepair, flaggedFlashcardIndices };
}

export async function needsStudyLanguageRepair(
  fields: StudyProseCheckInput,
  expectedExplainLang: string,
  targetSourceLang: string
): Promise<boolean> {
  const res = await analyzeStudyProseLanguage(fields, expectedExplainLang, targetSourceLang);
  return res.needsRepair;
}

/**
 * Detects the source language code using local script and word heuristics (`inferSourceLanguageCode`).
 */
export async function detectSourceLanguageCode(
  text: string,
  configuredLearningLanguage: string
): Promise<string> {
  const sample = text.trim().slice(0, 1200);
  if (!sample) {
    return configuredLearningLanguage !== 'auto'
      ? configuredLearningLanguage.toLowerCase().split('-')[0]
      : 'en';
  }

  return inferSourceLanguageCode(sample, configuredLearningLanguage);
}

export function isJapaneseLanguage(code: string, text?: string): boolean {
  if (code.toLowerCase().startsWith('ja')) return true;
  if (text && (HIRAGANA_KATAKANA_RE.test(text) || CJK_IDEOGRAPH_RE.test(text))) {
    return inferSourceLanguageCode(text, code) === 'ja';
  }
  return false;
}

/**
 * Language-aware token estimator.
 * CJK/Kana/Hangul characters carry ~4-5x more token density per character than English prose.
 */
export function estimateTokenCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;

  let cjkChars = 0;
  let otherNonAsciiChars = 0;
  let asciiAlphaNum = 0;
  let asciiPunct = 0;

  for (const ch of trimmed) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 0x7f) {
      if (
        (code >= 48 && code <= 57) ||
        (code >= 65 && code <= 90) ||
        (code >= 97 && code <= 122)
      ) {
        asciiAlphaNum++;
      } else if (code > 32) {
        asciiPunct++;
      }
    } else if (
      (code >= 0x3040 && code <= 0x30ff) ||
      (code >= 0x3400 && code <= 0x4dbf) ||
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0xac00 && code <= 0xd7af) ||
      (code >= 0xff66 && code <= 0xff9d)
    ) {
      cjkChars++;
    } else {
      otherNonAsciiChars++;
    }
  }

  const asciiWords = trimmed.match(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)*/g)?.length ?? 0;
  const latinTokens = Math.max(asciiWords * 1.3, asciiAlphaNum / 3.8) + asciiPunct * 0.35;
  const cjkTokens = cjkChars * 1.3;
  const nonAsciiTokens = otherNonAsciiChars * 0.8;

  return Math.max(1, Math.ceil(latinTokens + cjkTokens + nonAsciiTokens));
}

/**
 * Safe input token budgets for Gemini Nano on-device sessions:
 * - Short/medium study notes (~2,500 est. tokens) run on-device; larger docs fall back to Cloud.
 */
export const ON_DEVICE_SELECTION_TOKEN_LIMIT = 800;
export const ON_DEVICE_STUDY_DOC_TOKEN_LIMIT = 2500;
export const MAX_CLOUD_STUDY_DOC_TOKEN_LIMIT = 30000;
export const MAX_SELECTION_CHARS = 2400;
