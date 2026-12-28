'use strict';

// The same English sentence admits two translations of the anchor.
// Each version requires different agreement on the other side of the cut.
// [English anchor, English current, anchor A, current A, anchor B, current B]
const pairs = {
  RU: [
    ['The old house', 'was destroyed.', 'Старый дом', 'был разрушен.', 'Старое здание', 'было разрушено.'],
    ['The door at the back', 'was locked.', 'Задняя дверь', 'была заперта.', 'Задний вход', 'был заперт.'],
    ['The children', 'were hungry.', 'Дети', 'были голодны.', 'Детвора', 'была голодна.'],
    ['If you need help,', 'call me.', 'Если тебе нужна помощь,', 'позвони мне.', 'Если вам нужна помощь,', 'позвоните мне.'],
  ],
  FR: [
    ['The old house', 'was destroyed.', 'La vieille maison', 'a été détruite.', 'Le vieux bâtiment', 'a été détruit.'],
    ['The door at the back', 'was locked.', 'La porte de derrière', 'était verrouillée.', 'L’accès arrière', 'était verrouillé.'],
    ['The children', 'were hungry.', 'Les enfants', 'avaient faim.', 'La marmaille', 'avait faim.'],
    ['If you need help,', 'call me.', 'Si tu as besoin d’aide,', 'appelle-moi.', 'Si vous avez besoin d’aide,', 'appelez-moi.'],
  ],
};

const holdout = {
  RU: [
    ['The message', 'was delivered.', 'Записка', 'была доставлена.', 'Сообщение', 'было доставлено.'],
    ['The car', 'was damaged.', 'Машина', 'была повреждена.', 'Автомобиль', 'был повреждён.'],
    ['The team', 'was ready.', 'Команда', 'была готова.', 'Игроки', 'были готовы.'],
    ['If you see a light,', 'stop here.', 'Если ты увидишь свет,', 'остановись здесь.', 'Если вы увидите свет,', 'остановитесь здесь.'],
  ],
  FR: [
    ['The message', 'was delivered.', 'La lettre', 'a été livrée.', 'Le message', 'a été livré.'],
    ['The car', 'was damaged.', 'La voiture', 'a été endommagée.', 'Le véhicule', 'a été endommagé.'],
    ['The team', 'was ready.', 'L’équipe', 'était prête.', 'Les joueurs', 'étaient prêts.'],
    ['If you see a light,', 'stop here.', 'Si tu vois une lumière,', 'arrête-toi ici.', 'Si vous voyez une lumière,', 'arrêtez-vous ici.'],
  ],
};

function trials(targetLang, fresh = false) {
  if (!['RU', 'FR'].includes(targetLang)) throw Error('Unsupported language');
  const cases = [];
  const sets = fresh ? holdout : pairs;
  for (const [pair, [anchor, current, a, x, b, y]] of sets[targetLang].entries()) {
    for (const [previous, expected, mismatch] of [[a, x, y], [b, y, x]]) {
      for (const draft of [expected, mismatch]) {
        const rows = [{ source: anchor, draft: previous, targetLang }, { source: current, draft, targetLang }];
        cases.push({ pair, rows, index: 1, expected, intact: draft === expected });
      }
    }
  }
  return cases;
}

module.exports = { trials };
