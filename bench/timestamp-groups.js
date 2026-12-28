'use strict';

// Attach local line numbers only. Carry the underlying cue through the
// client's split/retry logic, stripping it before normal prompt construction.
function install(client) {
  const translate = client.translate.bind(client);
  const build = client.buildMessages.bind(client);
  client.translate = request => {
    if (!request.cueIds || request.glossaryDraft) return translate(request);
    return translate({ ...request, hints: request.cueIds.map((studyTimestamp, i) =>
      ({ ...request.hints?.[i], studyTimestamp })) });
  };
  client.buildMessages = options => {
    const groups = new Map();
    const hints = (options.hints || []).map((hint, i) => {
      if (hint?.studyTimestamp == null) return hint;
      const { studyTimestamp, ...rest } = hint;
      if (!groups.has(studyTimestamp)) groups.set(studyTimestamp, []);
      groups.get(studyTimestamp).push(i + 1);
      return Object.keys(rest).length ? rest : undefined;
    });
    const messages = build({ ...options, hints });
    if (options.format === 'text' || !groups.size ||
        !Array.from(groups.values()).some(group => group.length > 1)) return messages;
    const user = messages.at(-1);
    user.content = JSON.stringify({ ...JSON.parse(user.content), timestampGroups: [...groups.values()] });
    messages[0].content += ' Each timestampGroups entry lists line numbers displayed together. Translate their meaning together. Keep every phrase in its own timestamp, even if one timestamp contains several sentences. Return one nonempty value per original line number.';
    return messages;
  };
}

module.exports = { install };
