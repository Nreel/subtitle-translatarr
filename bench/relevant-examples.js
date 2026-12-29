'use strict';

// Original parallel examples for English dialogue. Selection uses only the
// requested source lines, never the title, transcript, draft or answer key.
const bank = [
  [/\b(?:never|nothing|nobody|none|no one)\b/i, 'Nobody heard the bell.', 'Personne n’a entendu la cloche.', 'Никто не слышал звонка.'],
  [/\b(?:still|yet|already|again)\b/i, 'The bridge is still closed.', 'Le pont est toujours fermé.', 'Мост всё ещё закрыт.'],
  [/\b(?:first|last|only)\b/i, 'Only the first train stops here.', 'Seul le premier train s’arrête ici.', 'Здесь останавливается только первый поезд.'],
  [/\b(?:before|after|until|since)\b/i, 'The lights went out before dawn.', 'Les lumières se sont éteintes avant l’aube.', 'Свет погас до рассвета.'],
  [/\b(?:more|less|than|twice|half)\b/i, 'The red bag costs less than mine.', 'Le sac rouge coûte moins cher que le mien.', 'Красная сумка дешевле моей.'],
  [/\b(?:if|unless|would|could)\b/i, 'If it rains, the race will be over.', 'S’il pleut, la course sera terminée.', 'Если пойдёт дождь, гонка закончится.'],
  [/\b(?:not|no)\b|n['’]t\b/i, 'The key does not fit.', 'La clé ne convient pas.', 'Ключ не подходит.'],
  [/\b(?:why|how|who|what|where|when)\b/i, 'Why did the boat turn back?', 'Pourquoi le bateau a-t-il fait demi-tour ?', 'Почему лодка повернула назад?'],
  [/\b(?:must|should|need|have to)\b/i, 'We must leave the museum.', 'Nous devons quitter le musée.', 'Нам нужно покинуть музей.'],
  [/\b(?:she|her|his|him|their|them)\b/i, 'She gave him her umbrella.', 'Elle lui a donné son parapluie.', 'Она отдала ему свой зонт.'],
  [/\b(?:my|mine|your|yours|our|ours)\b/i, 'Our tickets are in my coat.', 'Nos billets sont dans mon manteau.', 'Наши билеты у меня в пальто.'],
  [/\b(?:now|soon|today|tomorrow)\b/i, 'The garden opens tomorrow.', 'Le jardin ouvre demain.', 'Сад откроется завтра.'],
];

function select(lines, lang, mode) {
  if (!['RU', 'FR'].includes(lang) || !['matched', 'unrelated', 'none'].includes(mode)) throw Error('Unknown trial');
  if (mode === 'none') return [];
  const entries = bank.map(([pattern, source, fr, ru], id) => {
    const target = lang === 'FR' ? fr : ru;
    return { id, source, target, size: source.length + target.length,
      score: lines.filter(line => pattern.test(line)).length };
  });
  const available = entries.filter(r => !r.score);
  const ranked = entries.filter(r => r.score).sort((a, b) => b.score - a.score || a.id - b.id);
  const chosen = ranked.slice(0, Math.min(2, available.length));
  if (mode === 'matched') return chosen;
  return chosen.map(r => {
    available.sort((a, b) => Math.abs(a.size - r.size) - Math.abs(b.size - r.size) || a.id - b.id);
    return available.shift();
  });
}

function illustrate(messages, lines, lang, mode) {
  const pairs = select(lines, lang, mode);
  if (!pairs.length) return messages;
  const examples = pairs.map(({ source, target }) => [source, target]);
  const note = '\nIndependent translation examples (English, translation). Do not reuse the facts or names.\n' +
    JSON.stringify(examples);
  return messages.map(m => m.role === 'system' ? { ...m, content: m.content + note } : m);
}

// Deliberately include the opposite direction from the demonstrations.
// The keys are for grading only and never enter the subtitle payload.
const contrasts = [
  ['Your suitcase weighs more than his.', 'listener has the heavier suitcase'],
  ['This ticket costs less than hers.', 'her ticket costs more'],
  ['He paid more than I did.', 'he paid more'],
  ['My room is twice as large as yours.', 'speaker has twice the space'],
  ['They arrived after sunset.', 'arrival follows sunset'],
  ['The shop closed before lunch.', 'closure precedes lunch'],
  ['Wait until I get back.', 'wait for return'],
  ['It has been quiet since noon.', 'quiet from noon onward'],
];

function sample(targetLang) {
  if (!['FR', 'RU'].includes(targetLang)) throw Error('Unknown language');
  return { targetLang, subtitle: { format: 'srt', events: contrasts.map(([line], i) => ({
    start: i * 3e6, end: (i + 1) * 3e6, lines: [line],
  })) } };
}

module.exports = { select, illustrate, sample, contrasts, bank };
