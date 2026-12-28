'use strict';

// The grammatical gender of the translation does not identify the person.
const examples = [
  ['When the victim arrives,', 'ask him to wait.', 'Когда прибудет жертва,', 'попроси его подождать.', 'Quand la victime arrivera,', 'demande-lui d’attendre.'],
  ['If you see the star,', 'tell him the truth.', 'Если увидишь звезду,', 'скажи ему правду.', 'Si tu vois la vedette,', 'dis-lui la vérité.'],
  ['When the doctor calls,', 'thank her for me.', 'Когда позвонит врач,', 'поблагодари её от меня.', 'Quand le médecin appellera,', 'remercie-la de ma part.'],
  ['If you find the witness,', 'bring her here.', 'Если найдёшь свидетеля,', 'приведи её сюда.', 'Si tu trouves le témoin,', 'amène-la ici.'],
  ['When the new recruit gets here,', 'show him around.', 'Когда прибудет новобранец,', 'покажи ему здесь всё.', 'Quand la nouvelle recrue arrivera,', 'fais-lui visiter les lieux.'],
  ['When the guide comes back,', 'wait for her outside.', 'Когда вернётся гид,', 'жди её снаружи.', 'Quand le guide reviendra,', 'attends-la dehors.'],
  ['If you meet the victim,', 'do not photograph him.', 'Если встретишь жертву,', 'не фотографируй его.', 'Si tu rencontres la victime,', 'ne le photographie pas.'],
  ['If the celebrity comes,', 'let him in.', 'Если придёт знаменитость,', 'впусти его.', 'Si la célébrité vient,', 'laisse-le entrer.'],
];

function referents(targetLang) {
  if (!['RU', 'FR'].includes(targetLang)) throw Error('Unsupported language');
  const start = targetLang === 'RU' ? 2 : 4;
  return examples.map(pair => [0, 1].map(i => ({ source: pair[i], draft: pair[start + i], targetLang })));
}

module.exports = { referents };
