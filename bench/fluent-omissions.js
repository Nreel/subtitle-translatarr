'use strict';

// [source, complete RU, shortened RU, complete FR, shortened FR]
const sets = [
  [
    ['We need another week.', 'Нам нужна ещё неделя.', 'Нам нужна неделя.', 'Il nous faut encore une semaine.', 'Il nous faut une semaine.'],
    ['Only the driver knew.', 'Только водитель знал.', 'Водитель знал.', 'Seul le chauffeur savait.', 'Le chauffeur savait.'],
    ['The gate was almost closed.', 'Ворота были почти закрыты.', 'Ворота были закрыты.', 'La grille était presque fermée.', 'La grille était fermée.'],
    ['They called twice.', 'Они звонили дважды.', 'Они звонили.', 'Ils ont appelé deux fois.', 'Ils ont appelé.'],
  ],
  [
    ['I saw him yesterday.', 'Я видел его вчера.', 'Я видел его.', 'Je l’ai vu hier.', 'Je l’ai vu.'],
    ['He brought the money back.', 'Он принёс деньги обратно.', 'Он принёс деньги.', 'Il a rapporté l’argent.', 'Il a apporté l’argent.'],
    ['We met in secret.', 'Мы встретились тайно.', 'Мы встретились.', 'On s’est vus en secret.', 'On s’est vus.'],
    ['He left without his coat.', 'Он ушёл без пальто.', 'Он ушёл.', 'Il est parti sans son manteau.', 'Il est parti.'],
  ],
  [
    ['Wait until I call.', 'Жди, пока я не позвоню.', 'Жди.', 'Attends que je téléphone.', 'Attends.'],
    ['Bring the red folder.', 'Принеси красную папку.', 'Принеси папку.', 'Apporte le dossier rouge.', 'Apporte le dossier.'],
    ['Leave if you hear the siren.', 'Уходи, если услышишь сирену.', 'Уходи.', 'Pars si tu entends la sirène.', 'Pars.'],
    ['Tell me first.', 'Сначала скажи мне.', 'Скажи мне.', 'Dis-le-moi d’abord.', 'Dis-le-moi.'],
  ],
];

function trials(targetLang) {
  if (!['RU', 'FR'].includes(targetLang)) throw Error('Unsupported language');
  const base = targetLang === 'RU' ? 1 : 3;
  return sets.flatMap(set => [-1, 0, 1, 2, 3].map(omit => ({
    omit, batch: { targetLang, rows: set.map((r, id) => ({ id, source: r[0], draft: r[base + Number(id === omit)] })) },
  })));
}

module.exports = { trials };
