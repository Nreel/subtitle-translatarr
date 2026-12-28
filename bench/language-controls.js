'use strict';

// No translations of library material. The second column is a planted
// English paraphrase. Some are deliberately short or share no content words.
const errors = [
  ['We never told him the truth.', 'We did not tell him the truth.'],
  ['You have to wait for me.', 'You must wait for me.'],
  ['Is this the last bus?', 'Is it the last bus?'],
  ['They have already left the building.', 'They are out of the building now.'],
  ['It was her decision, not his.', 'She made the decision, not him.'],
  ['The children were here yesterday.', 'The kids were here yesterday.'],
  ['Nobody has seen my brother.', 'No one has seen my brother.'],
  ['Can I borrow your coat?', 'Could I use your coat?'],
  ['I paid 14 euros for it.', 'It cost me 14 euros.'],
  ['There was no time to call.', 'We had no time for a call.'],
  ['This is where I grew up.', 'I spent my childhood here.'],
  ['Please stay outside.', 'Wait out here.'],
  ['Leave now!', 'Go away!'],
  ['The train stopped.', 'The train halted.'],
  ['Close the door.', 'Shut the door.'],
  ['She came back.', 'She returned.'],
];

const intentional = [
  ['We Can Do It!', 'slogan'], ['The Last of Us.', 'title'],
  ['I Will Be There.', 'title'], ['You Are Here.', 'sign'],
  ['Good morning, everyone!', 'language lesson'],
  ['She said, “I have no idea.”', 'quotation'],
  ['The New York Times.', 'publication'], ['New York City.', 'place'],
  ['“We have to leave.”', 'quotation'], ['I am the captain.', 'language lesson'],
  ['The Who.', 'name'], ['All right!', 'borrowed phrase'],
];

const native = {
  FR: [['We have a problem.', 'On a un problème.'], ['We have time.', 'On a le temps.'],
    ['There are people here.', 'Il y a du monde.'], ['Just coffee, thanks.', 'Juste un café, merci.'],
    ['A weekend in New York.', 'Un week-end à New York.'], ['The train is late.', 'Le train est en retard.'],
    ['We already have a plan.', 'On a déjà un plan.'], ['We said no.', 'On a dit non.']],
  RU: [['I work in IT.', 'Я работаю в IT.'], ['He lives in New York.', 'Он живёт в Нью-Йорке.'],
    ['I have an iPhone.', 'У меня iPhone.'], ['Turn on Wi-Fi.', 'Включи Wi-Fi.'],
    ['That was my last chance.', 'Это был мой последний шанс.'], ['We are fine.', 'У нас всё хорошо.'],
    ['She reads The Times.', 'Она читает The Times.'], ['Is everything okay?', 'Всё в порядке?']],
};

function controls(lang) {
  if (!['RU', 'FR'].includes(lang)) throw Error('Unsupported language');
  return [
    ...errors.map(([source, draft]) => ({ source: [source], draft: [draft], lang, kind: 'error' })),
    ...intentional.map(([line, kind]) => ({
      source: [line], draft: [line], lang, kind, before: ['The following is a ' + kind + ' in English.'],
    })),
    ...native[lang].map(([source, line]) => ({ source: [source], draft: [line], lang, kind: 'native' })),
  ];
}

// Written after the first run. No case is an exact copy. The category is
// withheld from the model, including when the intended use is a title.
function holdout(lang) {
  return [
    ['The keys are under my chair.', 'I left the keys under my seat.'],
    ['When did you hear about this?', 'When did you find out about it?'],
    ['We were not at the meeting.', "We weren't there for the meeting."],
    ['She gave me the blue one.', 'I got the blue one from her.'],
    ['He sold it for 60 euros.', 'He got 60 euros for it.'],
    ['You can leave now.', 'You may go now.'],
    ['Nobody noticed.', 'No one saw.'],
    ['I never called her.', 'I did not phone her.', 'He said it in English.', 'translate'],
    ['I am ready.', "I'm ready.", 'Repeat after me.', 'keep'],
    ['What is your name?', "What's your name?", 'The next phrase is in English.', 'keep'],
    ['We are the champions!', "We're the champions!", 'That is the team slogan.', 'keep'],
    ['We are here.', "We're here.", 'Read the sign aloud.', 'keep'],
    ['I will be back.', "I'll be back.", 'That is the name of the show.', 'keep'],
    ['Where is my home?', "Where's my home?", 'Spell it slowly.', 'keep'],
    ['The end of the road.', 'The End of the Road!', 'Pick a book.', 'keep'],
    ['Go to the station.', 'Go to the station. Now!', 'Another drill.', 'keep'],
  ].map(([source, draft, prior, action]) => ({
    source: [source], draft: [draft], lang, before: prior ? [prior] : [],
    kind: action === 'keep' ? 'protected' : 'error',
  }));
}

module.exports = { controls, holdout };
