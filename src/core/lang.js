'use strict';

/**
 * Language handling: subtitle tags -> engine codes, script heuristics, and a
 * static fallback list used before an API key is available.
 */

// Core target languages.
const BASE_TARGETS = [
  { code: 'AR', name: 'Arabic' },
  { code: 'BG', name: 'Bulgarian' },
  { code: 'CS', name: 'Czech' },
  { code: 'DA', name: 'Danish' },
  { code: 'DE', name: 'German' },
  { code: 'EL', name: 'Greek' },
  { code: 'EN', name: 'English' },
  { code: 'EN-GB', name: 'English (British)' },
  { code: 'EN-US', name: 'English (American)' },
  { code: 'ES', name: 'Spanish' },
  { code: 'ET', name: 'Estonian' },
  { code: 'FI', name: 'Finnish' },
  { code: 'FR', name: 'French' },
  { code: 'HE', name: 'Hebrew' },
  { code: 'HU', name: 'Hungarian' },
  { code: 'ID', name: 'Indonesian' },
  { code: 'IT', name: 'Italian' },
  { code: 'JA', name: 'Japanese' },
  { code: 'KO', name: 'Korean' },
  { code: 'LT', name: 'Lithuanian' },
  { code: 'LV', name: 'Latvian' },
  { code: 'NB', name: 'Norwegian (Bokmål)' },
  { code: 'NL', name: 'Dutch' },
  { code: 'PL', name: 'Polish' },
  { code: 'PT', name: 'Portuguese' },
  { code: 'PT-BR', name: 'Portuguese (Brazilian)' },
  { code: 'PT-PT', name: 'Portuguese (European)' },
  { code: 'RO', name: 'Romanian' },
  { code: 'RU', name: 'Russian' },
  { code: 'SK', name: 'Slovak' },
  { code: 'SL', name: 'Slovenian' },
  { code: 'SV', name: 'Swedish' },
  { code: 'TR', name: 'Turkish' },
  { code: 'UK', name: 'Ukrainian' },
  { code: 'ZH', name: 'Chinese' },
  { code: 'ZH-HANS', name: 'Chinese (Simplified)' },
  { code: 'ZH-HANT', name: 'Chinese (Traditional)' },
];

/** Additional languages supported for model translation beyond the core list. */
const LM_EXTRA_TARGETS = [
  { code: 'FA', name: 'Persian' },
  { code: 'MS', name: 'Malay' },
  { code: 'YUE', name: 'Cantonese' },
  { code: 'AF', name: 'Afrikaans' },
  { code: 'BS', name: 'Bosnian' },
  { code: 'CA', name: 'Catalan' },
  { code: 'EU', name: 'Basque' },
  { code: 'GA', name: 'Irish' },
  { code: 'GL', name: 'Galician' },
  { code: 'HR', name: 'Croatian' },
  { code: 'IS', name: 'Icelandic' },
  { code: 'MT', name: 'Maltese' },
  { code: 'NN', name: 'Norwegian (Nynorsk)' },
  { code: 'SR', name: 'Serbian' },
  { code: 'SQ', name: 'Albanian' },
  { code: 'MK', name: 'Macedonian' },
  { code: 'TH', name: 'Thai' },
  { code: 'VI', name: 'Vietnamese' },
  { code: 'TL', name: 'Tagalog' },
  { code: 'KM', name: 'Khmer' },
  { code: 'LA', name: 'Lao' },
  { code: 'MY', name: 'Burmese' },
  { code: 'HI', name: 'Hindi' },
  { code: 'BN', name: 'Bengali' },
  { code: 'GU', name: 'Gujarati' },
  { code: 'TA', name: 'Tamil' },
  { code: 'TE', name: 'Telugu' },
  { code: 'UR', name: 'Urdu' },
  { code: 'NE', name: 'Nepali' },
  { code: 'SW', name: 'Swahili' },
];

/** Full target list offered to model translation. */
const LM_TARGETS = [...BASE_TARGETS, ...LM_EXTRA_TARGETS].sort((a, b) => a.name.localeCompare(b.name));

/** Extended language tags mapped for model translation; keyed like TAG_TO_CODE. */
const LM_TAG_TO_CODE = {
  fa: 'FA', fas: 'FA', per: 'FA',
  ms: 'MS', msa: 'MS', may: 'MS',
  yue: 'YUE', cmn: 'ZH',
  nn: 'NN', nno: 'NN',
  th: 'TH', tha: 'TH',
  vi: 'VI', vie: 'VI',
  tl: 'TL', fil: 'TL', tgl: 'TL',
  sq: 'SQ', alb: 'SQ', sqi: 'SQ',
  hr: 'HR', hrv: 'HR',
  sr: 'SR', srp: 'SR',
  bs: 'BS', bos: 'BS',
  mk: 'MK', mac: 'MK', mkd: 'MK',
  ca: 'CA', cat: 'CA',
  af: 'AF', afr: 'AF',
  is: 'IS', isl: 'IS', ice: 'IS',
  mt: 'MT', mlt: 'MT',
  gl: 'GL', glg: 'GL',
  eu: 'EU', baq: 'EU', eus: 'EU',
  ga: 'GA', gle: 'GA',
  km: 'KM', khm: 'KM',
  lo: 'LA', lao: 'LA',
  my: 'MY', bur: 'MY', mya: 'MY',
  hi: 'HI', hin: 'HI',
  bn: 'BN', ben: 'BN',
  gu: 'GU', guj: 'GU',
  ta: 'TA', tam: 'TA',
  te: 'TE', tel: 'TE',
  ur: 'UR', urd: 'UR',
  ne: 'NE', nep: 'NE',
  sw: 'SW', swa: 'SW',
};

/** Source codes drop the regional variants. */
function toSourceCode(code) {
  if (!code) return null;
  const upper = String(code).trim().toUpperCase();
  if (upper === 'EN-US' || upper === 'EN-GB') return 'EN';
  if (upper === 'PT-BR' || upper === 'PT-PT') return 'PT';
  if (upper === 'ZH-HANS' || upper === 'ZH-HANT') return 'ZH';
  return upper;
}

/**
 * ISO-639-1/2/B3 and BCP-47 tags as found in Matroska/MP4 stream tags or in
 * sidecar filenames. `null` means "recognised, but only mapped in extended mode".
 */
const TAG_TO_CODE = {
  ar: 'AR', ara: 'AR',
  bg: 'BG', bul: 'BG',
  cs: 'CS', cze: 'CS', ces: 'CS',
  da: 'DA', dan: 'DA',
  de: 'DE', deu: 'DE', ger: 'DE',
  el: 'EL', ell: 'EL', gre: 'EL',
  en: 'EN', eng: 'EN',
  es: 'ES', spa: 'ES',
  et: 'ET', est: 'ET',
  fi: 'FI', fin: 'FI',
  fr: 'FR', fre: 'FR', fra: 'FR',
  he: 'HE', heb: 'HE',
  hu: 'HU', hun: 'HU',
  id: 'ID', ind: 'ID', in: 'ID',
  it: 'IT', ita: 'IT',
  ja: 'JA', jpn: 'JA', jap: 'JA',
  ko: 'KO', kor: 'KO',
  lt: 'LT', lit: 'LT',
  lv: 'LV', lav: 'LV',
  nb: 'NB', nob: 'NB',
  nn: null, nno: null,
  nl: 'NL', dut: 'NL', ned: 'NL',
  pl: 'PL', pol: 'PL',
  pt: 'PT', por: 'PT',
  ro: 'RO', rum: 'RO', ron: 'RO',
  ru: 'RU', rus: 'RU',
  sk: 'SK', slo: 'SK', slk: 'SK',
  sl: 'SL', slv: 'SL',
  sv: 'SV', swe: 'SV',
  tr: 'TR', tur: 'TR',
  uk: 'UK', ukr: 'UK',
  zh: 'ZH', chi: 'ZH', zho: 'ZH', chs: 'ZH-HANS', cht: 'ZH-HANT',
  th: null, tha: null,
  vi: null, vie: null,
  tl: null, fil: null, tgl: null,
  sq: null, alb: null, sqi: null,
  hr: null, hrv: null,
  sr: null, srp: null,
  ca: null, cat: null,
  af: null, afr: null,
};

// `code` is the direct mapping; `lmCode` is the extended mapping.
// Scripts shared by multiple languages list `candidates`; `extendedCandidates`
// are codes that only exist in extended mode (e.g. Urdu within Arabic script).
const URDU_DISTINCTIVE = /[\u0679\u0686\u0688\u0691\u0698\u06a9\u06af\u06ba\u06be\u06c1\u06cc\u06d2]/;

const SCRIPTS = [
  { test: /[\u3040-\u30ff]/, code: 'JA', name: 'Japanese' },
  { test: /[\uac00-\ud7af]/, code: 'KO', name: 'Korean' },
  { test: /[\u3400-\u4dbf\u4e00-\u9fff]/, code: 'ZH', name: 'Chinese' },
  {
    test: /[\u0400-\u04ff]/,
    code: 'RU',
    name: 'Russian (Cyrillic)',
    candidates: ['RU', 'UK', 'BG', 'SR', 'MK'],
    candidateConfidence: 'medium',
    fallbackConfidence: 'low',
  },
  { test: /[\u0370-\u03ff]/, code: 'EL', name: 'Greek' },
  {
    test: /[\u0600-\u06ff]/,
    code: 'AR',
    name: 'Arabic',
    candidates: ['AR', 'UR', 'FA'],
    extendedCandidates: ['UR', 'FA'],
    candidateConfidence: 'high',
    fallbackConfidence: 'high',
  },
  { test: /[\u0590-\u05ff]/, code: 'HE', name: 'Hebrew' },
  { test: /[\u0e00-\u0e7f]/, code: null, lmCode: 'TH', name: 'Thai' },
  { test: /[\u0e80-\u0eff]/, code: null, lmCode: 'LA', name: 'Lao' },
  { test: /[\u1000-\u109f]/, code: null, lmCode: 'MY', name: 'Burmese' },
  { test: /[\u1780-\u17ff]/, code: null, lmCode: 'KM', name: 'Khmer' },
  {
    test: /[\u0900-\u097f]/,
    code: null,
    lmCode: 'HI',
    name: 'Hindi (Devanagari)',
    candidates: ['HI', 'NE'],
  },
  { test: /[\u0980-\u09ff]/, code: null, lmCode: 'BN', name: 'Bengali' },
  { test: /[\u0a80-\u0aff]/, code: null, lmCode: 'GU', name: 'Gujarati' },
  { test: /[\u0b80-\u0bff]/, code: null, lmCode: 'TA', name: 'Tamil' },
  { test: /[\u0c00-\u0c7f]/, code: null, lmCode: 'TE', name: 'Telugu' },
];

// Distinctive words, matched with word boundaries for Latin/Cyrillic disambiguation.
const WORDS = {
  EN: ['the', 'you', 'and', 'this', 'was', 'with', 'about', "it's"],
  DE: ['und', 'ist', 'der', 'die', 'das', 'nicht', 'ich', 'mit'],
  FR: ['je', 'ne', 'pas', 'suis', 'là', 'les', 'est', 'vous', 'pour', 'avec', 'mais'],
  ES: ['que', 'está', 'para', 'pero', 'más', 'como'],
  PT: ['você', 'não', 'porque', 'isso', 'está'],
  IT: ['che', 'è', 'non', 'per', 'come', 'anche', 'sono', 'grazie', 'ciao'],
  NL: ['het', 'niet', 'met', 'voor', 'maar'],
  PL: ['jest', 'nie', 'się', 'tego', 'że'],
  CS: ['jsem', 'pro', 'ale', 'jak'],
  SK: ['som', 'że', 'pro', 'ale'],
  SL: ['bi', 'ki', 'tem', 'se', 'z'],
  RO: ['nu', 'pentru', 'că', 'dar', 'cu'],
  HU: ['az', 'nem', 'van', 'hogy', 'ez'],
  SV: ['och', 'inte', 'jag', 'med'],
  DA: ['og', 'ikke', 'jeg', 'med', 'af', 'den'],
  NB: ['og', 'ikke', 'jeg', 'med', 'av', 'den'],
  FI: ['on', 'ei', 'minä', 'että'],
  ET: ['on', 'ei', 'saab', 'väga'],
  TR: ['ve', 'bir', 'için', 'değil'],
  RU: [
    'это', 'этот', 'этого', 'этой', 'этом', 'эту', 'эти', 'как', 'но', 'для', 'тебя',
    'что', 'чтобы', 'чтоб', 'кто', 'какой', 'какая', 'какое', 'какие', 'когда', 'если',
    'его', 'она', 'они', 'он', 'был', 'была', 'были', 'быть', 'будет', 'только', 'уже',
    'ещё', 'еще', 'меня', 'тебе', 'нас', 'вас', 'себя', 'свой', 'свою', 'очень', 'может',
    'можно', 'нельзя', 'хорошо', 'спасибо', 'привет', 'пожалуйста', 'я', 'ты', 'мы',
    'вы', 'нет', 'даже', 'теперь', 'тут', 'где', 'есть', 'надо', 'потом', 'потому',
    'почему', 'зачем', 'через', 'после', 'перед', 'между', 'больше', 'меньше', 'лучше',
    'всегда', 'никогда', 'ничего', 'тоже', 'сам', 'сама', 'сами', 'знаю', 'знаешь',
    'понимаю', 'понимаешь', 'хочу', 'хочешь', 'говорить', 'сказать', 'сказал', 'странно',
    'вместе', 'здесь', 'такой', 'такая', 'такое', 'такие', 'того', 'тому', 'этого',
  ],
  UK: ['як', 'але', 'цьому', 'що', 'це', 'ті', 'вона', 'вони', 'був', 'була', 'були', 'буде', 'тільки', 'вже', 'ще', 'коли', 'якщо', 'мене', 'тебе', 'нас', 'вас', 'себе', 'свій', 'своя', 'дуже', 'може', 'добре', 'дякую', 'привіт', 'будь ласка'],
  BG: ['това', 'имам', 'няма', 'тук', 'какво', 'защо', 'къде', 'съм', 'ще', 'този', 'тази', 'тези', 'още', 'сега', 'моля', 'благодаря', 'добре', 'искам', 'можеш', 'знам', 'кажи', 'дори', 'всичко', 'никой', 'нещо'],
  AF: ['ek', 'het', 'baie', 'goed', 'hulle', 'dit', 'sê', 'hierdie'],
  BS: ['šta', 'hoću', 'baš', 'ovdje', 'nema', 'gdje'],
  CA: ['això', 'també', 'però', 'molt', 'aquí', 'amb', 'és'],
  EU: ['eta', 'dira', 'baina', 'nire', 'hau', 'oso', 'ondo', 'zer'],
  GA: ['agus', 'tá', 'níl', 'bhfuil', 'mé', 'anois', 'seo', 'leis'],
  GL: ['non', 'moi', 'unha', 'tamén', 'iso', 'aquí', 'con', 'dos'],
  HR: ['tko', 'što', 'želim', 'uvijek', 'gledati', 'nije', 'sada'],
  IS: ['ég', 'ekki', 'þetta', 'hér', 'að', 'með', 'fyrir', 'það'],
  MT: ['jien', 'inti', 'huwa', 'hija', 'tajjeb', 'ħafna', 'biex', 'għax', 'għand'],
  NN: ['eg', 'ikkje', 'kva', 'korleis', 'frå', 'vere', 'mykje', 'nokon'],
  SR: ['је', 'није', 'што', 'сам', 'али', 'ово', 'врло', 'хвала', 'молим'],
  MK: ['дека', 'ова', 'ќе', 'сум', 'многу', 'добро', 'како'],
  SQ: ['është', 'nuk', 'dhe', 'çfarë', 'unë', 'shumë', 'mirë', 'këtu', 'për'],
  VI: ['không', 'của', 'và', 'là', 'có', 'tôi', 'bạn', 'được', 'này', 'đó', 'một', 'những', 'cho', 'với', 'rất', 'ở'],
  TL: ['ang', 'mga', 'ako', 'ikaw', 'siya', 'hindi', 'ito', 'kung', 'naman', 'mahal'],
  SW: ['mimi', 'wewe', 'yeye', 'hii', 'kwa', 'sana', 'asante', 'karibu', 'habari', 'hapana', 'ndiyo'],
  MS: ['awak', 'mahu', 'sahaja', 'kerana', 'bolehkah', 'hendak', 'bilik', 'sebabnya', 'bagaimanakah'],
  FA: ['این', 'است', 'برای', 'شما', 'هستم', 'نیست', 'چرا', 'دارم', 'می‌شود'],
  ID: ['yang', 'tidak', 'ini', 'itu', 'untuk', 'dengan', 'saya', 'kamu', 'sudah', 'belum', 'dari', 'apa'],
  LT: ['yra', 'kad', 'tai', 'labai', 'gerai', 'čia', 'aš', 'su'],
  LV: ['ir', 'kas', 'tā', 'ļoti', 'labi', 'šeit', 'es', 'nav'],
  AR: ['مرحبا', 'كيف', 'هذا', 'هذه', 'الذي', 'التي', 'على', 'إلى', 'نعم', 'شكرا', 'أنا', 'أنت', 'كان', 'ليس'],
  UR: ['یہ', 'کیا', 'ہے', 'ہیں', 'میں', 'کے', 'کی', 'کا', 'نہیں', 'اور', 'کو', 'سے', 'نے', 'آپ', 'بہت', 'اچھا', 'کیوں'],
  HI: ['है', 'हैं', 'और', 'नहीं', 'मैं', 'यह', 'कि', 'के', 'से', 'पर', 'भी', 'क्या', 'था', 'थी'],
  NE: ['छ', 'छन्', 'गर्न', 'नेपाली', 'मा', 'पनि', 'लाई', 'भयो', 'हामी', 'तिमी', 'यो', 'त्यो', 'राम्रो', 'धेरै'],
};

function escapeWord(word) {
  return word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Count whole-word hits; substring matching would score 'az' inside "grazie". */
function countWords(text, words) {
  let score = 0;
  for (const word of words) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeWord(word)}(?![\\p{L}\\p{N}])`, 'giu');
    score += (text.match(re)?.length ?? 0);
  }
  return score;
}

function scoreWords(text, codes) {
  const scores = codes.map((code) => ({ code, score: countWords(text, WORDS[code] ?? []) }));
  scores.sort((a, b) => b.score - a.score);
  return scores;
}

function languageName(code) {
  const known = LM_TARGETS.find((entry) => entry.code === code);
  return known ? known.name : code;
}

/**
 * Resolve the source language handed to the LLM. `mode` 'guess' prefers the
 * app-detected language (`guess.code`, or `guess.lmCode` for extended-only
 * scripts); 'tag' prefers the track language tag. Each falls back to the other.
 */
function resolveSourceLanguage(mode, tagCode, guess) {
  const tag = tagCode ? toSourceCode(tagCode) : null;
  const guessRaw = guess && typeof guess === 'object' ? (guess.code || guess.lmCode) : null;
  const guessed = guessRaw ? toSourceCode(guessRaw) : null;
  if (mode === 'guess') return guessed || tag || null;
  return tag || guessed || null;
}

/**
 * Guess the language of subtitle text. `code` may be `null` when the script is
 * recognised but only mapped in extended mode (`lmCode`).
 */
function detectLanguage(lines) {
  const text = lines.join('\n');
  if (text.trim().length === 0) return null;

  for (const entry of SCRIPTS) {
    if (!entry.test.test(text)) continue;
    if (entry.code === 'ZH' && new Set(text.match(/[佢哋喺嘅冇唔咗咩嚟嗰啲]/gu)).size >= 2) {
      return { code: null, lmCode: 'YUE', name: 'Cantonese', confidence: 'medium' };
    }
    if (entry.candidates) {
      const scores = scoreWords(text, entry.candidates);
      const best = scores[0];
      const second = scores[1] ?? { score: 0 };
      if (entry.code === null) {
        if (best && best.code !== entry.lmCode && best.score >= 2 && best.score > second.score) {
          return {
            code: null,
            lmCode: best.code,
            name: languageName(best.code),
            confidence: best.score - second.score >= 2 ? 'high' : 'medium',
          };
        }
        return { code: null, lmCode: entry.lmCode ?? null, name: entry.name, confidence: 'high' };
      }
      if (best && entry.extendedCandidates?.includes(best.code)) {
        const distinctive = best.code === 'UR' && URDU_DISTINCTIVE.test(text);
        if (best.score >= 2 || (best.score >= 1 && distinctive)) {
          return {
            code: null,
            lmCode: best.code,
            name: languageName(best.code),
            confidence: best.score >= 2 ? 'high' : 'medium',
          };
        }
      }
      if (best && best.score >= 2) {
        return {
          code: best.code,
          name: languageName(best.code),
          confidence: entry.candidateConfidence ?? 'medium',
        };
      }
      return { code: entry.code, name: entry.name, confidence: entry.fallbackConfidence ?? 'low' };
    }
    if (entry.code === null) return { code: null, lmCode: entry.lmCode ?? null, name: entry.name, confidence: 'high' };
    return { code: entry.code, name: entry.name, confidence: 'high' };
  }

  const scores = scoreWords(text, Object.keys(WORDS));
  const best = scores[0];
  if (!best || best.score < 1) return null;
  const second = scores[1] ?? { score: 0 };
  // One hit is only usable when no other language scored at all; a tie needs
  // more evidence, otherwise short tracks would be mislabelled.
  if (best.score < 2 && second.score > 0) return null;
  return {
    code: best.code,
    name: languageName(best.code),
    confidence: best.score - second.score >= 2 ? 'high' : 'medium',
  };
}

/**
 * Normalize a subtitle language tag (ffprobe `Language`, MP4 `lang`, or a
 * sidecar filename token) to an engine code. Returns null when the tag is
 * absent or unrecognised; `{ code: null, ... }` when recognised but only mapped
 * in extended mode. `extended: true` also maps the extended tag list.
 */
function fromTag(tag, { extended = false } = {}) {
  if (!tag) return null;
  const raw = String(tag).trim();
  if (!raw || /^(und|none|n\/a|unknown)$/i.test(raw)) return null;

  const lower = raw.toLowerCase();
  const parts = lower.split(/[-_]/).filter(Boolean);
  if (parts.length === 0) return null;
  const base = parts[0];
  const subtags = parts.slice(1).map((part) => part.toUpperCase());

  if (subtags.length > 0) {
    if (['zh', 'chi', 'zho', 'cmn'].includes(base)) {
      const script = subtags.find(part => ['HANS', 'HANT', 'CHS', 'CHT'].includes(part));
      if (script) return { code: ['HANT', 'CHT'].includes(script) ? 'ZH-HANT' : 'ZH-HANS', tag: raw };
      if (subtags.some(part => ['TW', 'HK', 'MO'].includes(part))) return { code: 'ZH-HANT', tag: raw };
      if (subtags.some(part => ['CN', 'SG'].includes(part))) return { code: 'ZH-HANS', tag: raw };
      return { code: 'ZH', tag: raw };
    }
    if (base === 'pt') return { code: subtags.includes('BR') ? 'PT-BR' : 'PT-PT', tag: raw };
    if (base === 'en') return { code: subtags.includes('GB') ? 'EN-GB' : 'EN-US', tag: raw };
  }

  const hasOwn = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const mapped = hasOwn(TAG_TO_CODE, base) ? { found: true, value: TAG_TO_CODE[base] } : { found: false };
  const extendedMap = hasOwn(LM_TAG_TO_CODE, base) ? { found: true, value: LM_TAG_TO_CODE[base] } : { found: false };

  if (mapped.found && mapped.value !== null) return { code: mapped.value, tag: raw };
  if (mapped.found || extendedMap.found) {
    if (extended && extendedMap.found) return { code: extendedMap.value, tag: raw };
    return { code: null, tag: raw };
  }
  return null;
}

/** Chinese variant hint from a stream title such as "Simplified"/"Traditional". */
function variantFromTitle(title) {
  if (!title) return null;
  const lower = String(title).toLowerCase();
  const simplified = /simplified|\bsimpl\b|\bhans\b|\bchs\b|简体|簡體/.test(lower);
  const traditional = /traditional|\btrad\b|\bhant\b|\bcht\b|\btw\b|\bhk\b|繁体|繁體/.test(lower);
  if (simplified && traditional) return null;
  if (simplified) return 'ZH-HANS';
  if (traditional) return 'ZH-HANT';
  return null;
}

/** Primary ISO subtag for player-facing filenames ("EN-US" -> "en"). */
function filenameCode(code) {
  if (!code) return 'und';
  const primary = String(code).trim().toLowerCase().split(/[-_]/)[0];
  return /^[a-z]{2,8}$/.test(primary) ? primary : 'und';
}

// Engine code -> ISO-639-2/B3 tag, used for Matroska stream language tags.
const CODE_TO_ISO3 = {
  EN: 'eng', DE: 'deu', FR: 'fra', ES: 'spa', PT: 'por', IT: 'ita', NL: 'ned',
  PL: 'pol', CS: 'cze', SK: 'slk', SL: 'slv', RO: 'ron', HU: 'hun', SV: 'swe',
  DA: 'dan', NB: 'nob', FI: 'fin', ET: 'est', TR: 'tur', RU: 'rus', UK: 'ukr',
  BG: 'bul', EL: 'ell', AR: 'ara', HE: 'heb', JA: 'jpn', KO: 'kor', ZH: 'zho',
  ID: 'ind', LT: 'lit', LV: 'lav',
  NN: 'nno', AF: 'afr', CA: 'cat', EU: 'eus', GL: 'glg', GA: 'gle', HR: 'hrv',
  SR: 'srp', BS: 'bos', SQ: 'alb', MK: 'mkd', FA: 'fas', MS: 'msa', YUE: 'yue', MT: 'mlt', IS: 'isl', TH: 'tha',
  VI: 'vie', TL: 'tgl', KM: 'khm', LA: 'lao', MY: 'bur', HI: 'hin', BN: 'ben',
  GU: 'guj', TA: 'tam', TE: 'tel', UR: 'urd', NE: 'nep', SW: 'swa',
};

/** ISO-639-2/B3 tag for a language code, e.g. "EN" -> "eng". */
function iso3ForCode(code) {
  const base = String(code ?? '').trim().toUpperCase().split('-')[0];
  if (!base) return 'und';
  return CODE_TO_ISO3[base] ?? base.toLowerCase();
}

module.exports = {
  BASE_TARGETS,
  LM_TARGETS,
  LM_EXTRA_TARGETS,
  LM_TAG_TO_CODE,
  fromTag,
  detectLanguage,
  resolveSourceLanguage,
  toSourceCode,
  filenameCode,
  variantFromTitle,
  languageName,
  iso3ForCode,
};
