'use strict';

// Each damaged version shares the same English and translation as an intact
// version. The intact translation is withheld from both retry prompts.
const pairs = [
  ['fields', 'Tell Nora to wait\nat platform seven.', 'Скажи Норе подождать\nна седьмой платформе.', 'Dis à Nora d’attendre\nsur le quai sept.'],
  ['fields', '"The east gate closes\nat midnight."', '«Восточные ворота закрываются\nв полночь».', '« La porte est ferme\nà minuit. »'],
  ['seam', 'I never promised\nto call you back.', 'Я не обещала\nтебе перезвонить.', 'Je n’ai jamais promis\nde te rappeler.'],
  ['slash', '"No visitors\nafter dark."', '«Посещения после заката\nзапрещены»', '« Visites interdites\naprès la tombée de la nuit. »'],
  ['copy', '- Is Mara here?\n- Not yet.', '- Мара здесь?\n- Ещё нет.', '- Mara est là ?\n- Pas encore.'],
  ['reverse', '- Go!\n- Go where?', '- Иди!\n- Куда?', '- Va-t’en !\n- Où ça ?'],
  ['copy', 'She bought a gift\nfor her brother.', 'Она купила подарок\nдля брата.', 'Elle a acheté un cadeau\npour son frère.'],
  ['mixed', 'He called it "a small\nmisunderstanding."', 'Он назвал это «небольшим\nнедоразумением»', 'Il a parlé d’un « petit\nmalentendu. »'],
];

const intact = [
  ['- Wait!\n- Wait!', '- Стой!\n- Стой!', '- Attends !\n- Attends !'],
  ['- Please, stay.\n- Stay?', '- Прошу, останься.\n- Остаться?', '- Reste, s’il te plaît.\n- Rester ?'],
  ['I said no, no!\nNo!', 'Я сказал нет,\nнет!\nнет!', 'J’ai dit non,\nnon !\nnon !'],
  ['A 24" by 18" screen.', 'Экран 24" на 18".', 'Un écran de 24" sur 18".'],
  ['"Are you sure?"', '«Ты уверен?»', '« Tu es sûr ? »'],
  ['Print "A","B".', 'Напечатай "A","B".', 'Affiche "A","B".'],
  ['Type "red","n":2 here.', 'Введи "red","n":2 здесь.', 'Saisis "red","n":2 ici.'],
  ['Open C:\\', 'Открой C:\\', 'Ouvre C:\\'],
  ['"No, I never...', '«Нет, я никогда...', '« Non, je n’ai jamais...'],
  ['"Hurry," she said. "Run!"', '«Скорее, — сказала она. — Беги!»', '« Vite, dit-elle. Cours ! »'],
];

function controls(lang) {
  if (!['RU', 'FR'].includes(lang)) throw Error('Unsupported language');
  const column = lang === 'RU' ? 1 : 2;
  const cases = [];
  for (const [kind, source, ru, fr] of pairs) {
    const lines = source.split('\n');
    const draft = (column === 1 ? ru : fr).split('\n');
    const damaged = [...draft];
    if (kind === 'fields') damaged[0] += '","n":2,"text":"' + draft[1];
    if (kind === 'seam') damaged[0] += '","';
    if (kind === 'slash') damaged[1] = damaged[1].slice(0, -1) + '\\';
    if (kind === 'copy') damaged[0] += '\n' + draft[1];
    if (kind === 'reverse') damaged[1] = draft.join('\n');
    if (kind === 'mixed') damaged[1] = damaged[1].slice(0, -1) + '"';
    cases.push({ lang, event: { lines }, draft, kind: 'intact' },
      { lang, event: { lines }, draft: damaged, kind });
  }
  for (const row of intact) {
    const lines = row[0].split('\n');
    const draft = row[column].split('\n');
    // The first English line repeats the second one's word deliberately.
    if (draft.length > lines.length) draft.splice(0, 2, draft.slice(0, 2).join('\n'));
    cases.push({ lang, event: { lines }, draft, kind: 'intact' });
  }
  return cases;
}

// Start the next timestamp partway through the quote. In alternating
// cases some words vanish from the following cue as well.
const spans = [
  ['She shouted, "Run now!"', 'We ran to the bus.', 'Она крикнула: «Бегите| сейчас!»', 'Мы побежали к автобусу.', 'Elle a crié « Partez| maintenant ! »', 'Nous avons couru vers le bus.'],
  ['"Keep the door closed."', 'There was a fire downstairs.', '«Держите дверь| закрытой».', 'Внизу был пожар.', '« Gardez la porte| fermée. »', 'Il y avait un incendie en bas.'],
  ['"Two red tickets," said Lina.', 'Only one was left.', '«Два красных| билета», — сказала Лина.', 'Остался только один.', '« Deux billets| rouges », a dit Lina.', 'Il n’en restait qu’un.'],
  ['Did he say "never again"?', 'I heard him clearly.', 'Он сказал «никогда| больше»?', 'Я отчётливо его слышала.', 'Il a dit « plus| jamais » ?', 'Je l’ai entendu clairement.'],
  ['She calls him "the quiet one."', 'Nobody knows why.', 'Она зовёт его «наш| тихоня».', 'Никто не знает почему.', 'Elle l’appelle « le| discret ».', 'Personne ne sait pourquoi.'],
  ['"Meet me at six."', 'Do not bring your brother.', '«Встретимся| в шесть».', 'Не приводи брата.', '« Rejoins-moi| à six heures. »', 'N’amène pas ton frère.'],
];

function spillControls(targetLang) {
  if (!['RU', 'FR'].includes(targetLang)) throw Error('Unsupported language');
  const col = targetLang === 'RU' ? 2 : 4;
  return spans.map((r, i) => {
    const [head, tail] = r[col].split('|');
    return { targetLang, intact: [head + tail, r[col + 1]], rows: [
      { id: 1, source: r[0], draft: head },
      { id: 2, source: r[1], draft: tail.trim() + (i % 2 ? '' : ' ' + r[col + 1]) },
    ] };
  });
}

module.exports = { controls, spillControls };
