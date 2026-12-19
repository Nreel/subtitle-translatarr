// Context/glossary presentation and form building for the title detail view.

import { h, makeSelect, badge, formatDate } from '../dom.js';

export function seasonKeyOf(value) {
  if (value === null || value === undefined || value === '') return 'default';
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return 'default';
  return String(Math.trunc(number));
}

export function seasonLabelOf(value, kind = 'series') {
  if (value === null || value === undefined || value === '') return kind === 'movie' ? 'Movie' : 'Title';
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0) return kind === 'movie' ? 'Movie' : 'Title';
  const season = Math.trunc(number);
  if (season === 0) return 'Specials';
  return `Season ${season}`;
}

function termTokens(text) {
  return String(text ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
}

function containsTokenSequence(haystackTokens, needleTokens) {
  if (needleTokens.length === 0) return false;
  const limit = haystackTokens.length - needleTokens.length;
  for (let start = 0; start <= limit; start += 1) {
    let match = true;
    for (let offset = 0; offset < needleTokens.length; offset += 1) {
      if (haystackTokens[start + offset] !== needleTokens[offset]) {
        match = false;
        break;
      }
    }
    if (match) return true;
  }
  return false;
}

function termCoveredBySource(term, source) {
  return containsTokenSequence(termTokens(source), termTokens(term));
}

export function profileTermConflicts(profile) {
  if (!profile || typeof profile !== 'object') return [];
  const glossary = [];
  const glossarySeen = new Set();
  for (const entry of Array.isArray(profile.glossary) ? profile.glossary : []) {
    if (!entry || typeof entry !== 'object') continue;
    const source = typeof entry.source === 'string' ? entry.source.trim() : '';
    const rawTarget = typeof entry.target === 'string' ? entry.target.trim() : '';
    if (!source || !rawTarget) continue;
    const key = source.toLowerCase();
    if (glossarySeen.has(key)) continue;
    glossarySeen.add(key);
    glossary.push({ source, target: entry.preserve === true ? source : rawTarget });
  }
  const characters = [];
  const characterSeen = new Set();
  for (const character of Array.isArray(profile.characters) ? profile.characters : []) {
    if (!character || typeof character !== 'object') continue;
    const source = typeof character.source === 'string' ? character.source.trim() : '';
    const target = typeof character.target === 'string' ? character.target.trim() : '';
    if (!source || !target) continue;
    const key = source.toLowerCase();
    if (characterSeen.has(key)) continue;
    characterSeen.add(key);
    characters.push({ source, target });
  }
  const conflicts = [];
  const seen = new Set();
  for (const item of Array.isArray(profile.noTranslate) ? profile.noTranslate : []) {
    if (typeof item !== 'string') continue;
    const term = item.trim();
    if (!term) continue;
    const key = term.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const glossaryMatch = glossary.find((entry) => termCoveredBySource(term, entry.source));
    if (glossaryMatch) {
      conflicts.push({ term, kind: 'glossary', target: glossaryMatch.target });
      continue;
    }
    const characterMatch = characters.find((entry) => termCoveredBySource(term, entry.source));
    if (characterMatch) {
      conflicts.push({ term, kind: 'character', target: characterMatch.target });
    }
  }
  return conflicts;
}

export function emptyContextRecord() {
  return { profile: null, updatedAt: null, generatedAt: null, metadata: null };
}

export function emptyProfileClient() {
  return {
    synopsis: '', genre: '', tone: '', setting: '',
    characters: [], glossary: [], noTranslate: [],
    style: { formality: 'default', register: '', profanity: 'default', keepLineBreaks: true, maxLineChars: null },
    window: { previousLines: 12, followingLines: 3, maxChars: 4000, sceneGapSeconds: 3, resetContinuityAtScene: true },
    notes: '', targetLang: null, updatedAt: null,
  };
}

export function formatMetadata(metadata) {
  if (metadata === null || metadata === undefined || metadata === '') return '';
  if (typeof metadata === 'string') return metadata;
  if (Array.isArray(metadata)) {
    return metadata.map((item) => (typeof item === 'object' ? JSON.stringify(item) : String(item))).join(', ');
  }
  if (typeof metadata === 'object') {
    return Object.entries(metadata).map(([key, value]) => {
      if (value === null || value === undefined || value === '') return null;
      const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
      return `${key}: ${text}`;
    }).filter(Boolean).join(' · ');
  }
  return String(metadata);
}

function infoItem(label, value, className) {
  const text = value === null || value === undefined || value === '' ? '—' : String(value);
  return h('div', { class: `info-item${className ? ` ${className}` : ''}` }, h('dt', null, label), h('dd', null, text));
}

function contextSeasonJob(options, season) {
  const jobs = Array.isArray(options.contextJobs) ? options.contextJobs : [];
  const matching = jobs.filter((job) => job && typeof job === 'object'
    && seasonKeyOf(job.seasonNumber) === season.key);
  return matching.find((job) => job.state === 'running')
    || matching.find((job) => job.state === 'queued')
    || matching.find((job) => job.state === 'failed')
    || null;
}

function contextSeasonStatus(detail, season, options, job) {
  if (job && (job.state === 'running' || job.state === 'queued')) {
    return {
      text: job.state === 'running' ? 'Generating…' : 'Queued',
      variant: 'active',
    };
  }
  const record = detail?.contexts?.[season.key];
  const profile = record && typeof record === 'object' ? record.profile : null;
  if (!profile) return { text: 'Missing', variant: 'missing' };
  const targetLang = options.targetLang || detail?.targetLang || null;
  const matches = typeof season.contextMatchesTarget === 'boolean'
    ? season.contextMatchesTarget
    : (!targetLang || !profile.targetLang
      ? true
      : String(profile.targetLang).toUpperCase() === String(targetLang).toUpperCase());
  if (targetLang && !matches) {
    return { text: profile.targetLang ? `Stale ${profile.targetLang}` : 'Stale', variant: 'stale' };
  }
  return { text: profile.targetLang || 'Ready', variant: 'ready' };
}

function buildContextTabs(detail, options, seasonNumber) {
  const seasons = options.seasons;
  if (seasons.length <= 1) return null;
  const selectedKey = seasonKeyOf(seasonNumber);
  const tabList = h('div', {
    class: 'context-tabs', role: 'tablist', 'aria-label': 'Context seasons',
  });
  for (const season of seasons) {
    const selected = season.key === selectedKey;
    const job = contextSeasonJob(options, season);
    const status = contextSeasonStatus(detail, season, options, job);
    const selectSeason = () => {
      if (!selected && typeof options.onSeasonChange === 'function') {
        options.onSeasonChange(season.seasonNumber);
      }
    };
    const tab = h('button', {
      type: 'button',
      class: `context-tab${selected ? ' active' : ''}`,
      role: 'tab',
      id: `context-season-tab-${season.key}`,
      'aria-selected': selected ? 'true' : 'false',
      'aria-controls': 'context-season-panel',
      tabindex: selected ? '0' : '-1',
      onclick: selectSeason,
    },
    h('span', { class: 'context-tab-label' }, season.label || seasonLabelOf(season.seasonNumber, detail?.kind)),
    h('span', { class: `context-tab-status ${status.variant}` }, status.text));
    tabList.appendChild(tab);
  }
  tabList.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const currentIndex = Math.max(0, seasons.findIndex((season) => season.key === selectedKey));
    let nextIndex = currentIndex;
    if (event.key === 'ArrowRight') nextIndex = (currentIndex + 1) % seasons.length;
    else if (event.key === 'ArrowLeft') nextIndex = (currentIndex - 1 + seasons.length) % seasons.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = seasons.length - 1;
    const next = seasons[nextIndex];
    if (next && next.key !== selectedKey && typeof options.onSeasonChange === 'function') {
      options.onSeasonChange(next.seasonNumber);
    }
  });
  return tabList;
}

export function buildContextPanel(detail, onEdit, options = {}) {
  const seasons = Array.isArray(options.seasons) ? options.seasons : [];
  const seasonNumber = options.seasonNumber ?? null;
  const seasonLabel = options.seasonLabel || seasonLabelOf(seasonNumber, detail?.kind);
  const context = options.context || detail?.contexts?.[seasonKeyOf(seasonNumber)] || detail?.context || {};
  const profile = context.profile || null;
  const targetLang = options.targetLang || detail?.targetLang || null;
  const contextMatchesTarget = typeof options.contextMatchesTarget === 'boolean'
    ? options.contextMatchesTarget
    : (profile && targetLang && profile.targetLang
      ? String(profile.targetLang).toUpperCase() === String(targetLang).toUpperCase()
      : true);
  const targetMismatch = Boolean(profile && targetLang && !contextMatchesTarget);

  const head = h('div', { class: 'context-head' },
    h('div', { class: 'context-head-info' },
      h('h2', null, `Context & glossary — ${seasonLabel}`),
      profile ? badge(`Target: ${profile.targetLang || targetLang || '—'}`, targetMismatch ? 'badge-warning' : 'badge-muted') : null,
      profile && targetMismatch && targetLang ? badge(`Current: ${targetLang}`, 'badge-muted') : null,
      context.updatedAt ? h('span', { class: 'small muted' }, `Updated ${formatDate(context.updatedAt)}`) : null,
      context.generatedAt ? h('span', { class: 'small muted' }, `Generated ${formatDate(context.generatedAt)}`) : null),
    h('button', {
      type: 'button', class: 'btn btn-sm', id: 'edit-context-btn', onclick: onEdit,
    }, profile ? 'Edit context' : 'Add context manually'));

  const card = h('section', { class: 'card context-panel' });
  const tabList = buildContextTabs(detail, { ...options, seasons }, seasonNumber);
  if (tabList) card.appendChild(tabList);
  const panel = h('div', {
    class: 'context-season-panel',
    id: 'context-season-panel',
    role: seasons.length > 1 ? 'tabpanel' : undefined,
    'aria-labelledby': seasons.length > 1 ? `context-season-tab-${seasonKeyOf(seasonNumber)}` : undefined,
  });
  card.appendChild(panel);
  panel.appendChild(head);
  if (targetMismatch && targetLang) {
    panel.appendChild(h('p', { class: 'banner banner-warning' },
      `${seasonLabel} context targets ${profile.targetLang || 'an unknown language'}, but the current target language is ${targetLang}. Generate this season's context again to rebuild it for ${targetLang}.`));
  }
  if (!profile) {
    panel.appendChild(h('p', { class: 'muted' },
      `No context or glossary for ${seasonLabel} yet. Generate context to build one from title metadata, or add it manually.`));
    const metaLine = formatMetadata(context.metadata);
    if (metaLine) panel.appendChild(h('p', { class: 'small muted' }, `Metadata: ${metaLine}`));
    return card;
  }

  const termConflicts = profileTermConflicts(profile);
  if (termConflicts.length > 0) {
    const details = termConflicts
      .map((conflict) => `"${conflict.term}" (${conflict.kind}: ${conflict.target})`)
      .join(', ');
    panel.appendChild(h('p', { class: 'banner banner-warning', id: 'context-term-conflicts' },
      `No-translate term${termConflicts.length === 1 ? '' : 's'} conflict with Glossary/Characters: ${details}. `
      + `Glossary and Characters take precedence; remove the conflicting no-translate term${termConflicts.length === 1 ? '' : 's'}.`));
  }

  panel.appendChild(h('div', { class: 'context-block' },
    h('h3', null, 'Story'),
    h('dl', { class: 'info-grid story-grid' },
      infoItem('Synopsis', profile.synopsis, 'info-wide'),
      infoItem('Genre', profile.genre),
      infoItem('Tone', profile.tone),
      infoItem('Setting', profile.setting),
      infoItem('Notes', profile.notes))));

  const style = profile.style || {};
  const win = profile.window || {};
  panel.appendChild(h('div', { class: 'context-block' },
    h('h3', null, 'Style & window'),
    h('dl', { class: 'info-grid' },
      infoItem('Formality', style.formality || 'default'),
      infoItem('Register', style.register),
      infoItem('Profanity', style.profanity || 'default'),
      infoItem('Keep line breaks', style.keepLineBreaks === false ? 'no' : 'yes'),
      infoItem('Max line characters', style.maxLineChars == null ? 'no limit' : style.maxLineChars),
      infoItem('Context window', `${win.previousLines ?? '—'} previous / ${win.followingLines ?? '—'} following lines`),
      infoItem('Window max chars', win.maxChars),
      infoItem('Scene gap', win.sceneGapSeconds != null ? `${win.sceneGapSeconds}s` : '—'),
      infoItem('Reset continuity at scene', win.resetContinuityAtScene === false ? 'no' : 'yes'))));

  const characters = Array.isArray(profile.characters) ? profile.characters : [];
  const charBlock = h('div', { class: 'context-block' }, h('h3', null, `Characters (${characters.length})`));
  if (characters.length === 0) {
    charBlock.appendChild(h('p', { class: 'muted small' }, 'No characters defined.'));
  } else {
    const table = h('table', { class: 'table context-table' },
      h('thead', null, h('tr', null,
        ['Character', 'Target', 'Gender', 'Role', 'Relations', 'Speech', 'Notes'].map((label) => h('th', { scope: 'col' }, label)))),
      h('tbody', null, characters.map((character) => h('tr', null,
        h('td', null, character.source || '—'),
        h('td', null, character.target || '—'),
        h('td', null, character.gender || '—'),
        h('td', null, character.role || '—'),
        h('td', null, character.relations || '—'),
        h('td', null, character.speech || '—'),
        h('td', null, character.notes || '—')))));
    charBlock.appendChild(h('div', { class: 'table-wrap' }, table));
  }
  panel.appendChild(charBlock);
  if (profile.addressRules?.length) {
    panel.appendChild(h('div', { class: 'context-block' },
      h('h3', null, 'Russian forms of address'),
      h('div', { class: 'table-wrap' }, h('table', { class: 'table context-table' },
        h('thead', null, h('tr', null, ['Speaker', 'Listener', 'Uses', 'Relationship'].map((label) =>
          h('th', { scope: 'col' }, label)))),
        h('tbody', null, profile.addressRules.map((rule) => h('tr', null,
          h('td', null, rule.speaker), h('td', null, rule.listener),
          h('td', null, h('strong', null, rule.form)), h('td', null, rule.relationship || '—'))))))));
  }

  const glossary = Array.isArray(profile.glossary) ? profile.glossary : [];
  const glossaryBlock = h('div', { class: 'context-block', id: 'context-glossary' }, h('h3', null, `Glossary (${glossary.length})`));
  if (glossary.length === 0) {
    glossaryBlock.appendChild(h('p', { class: 'muted small' }, 'No glossary entries.'));
  } else {
    const table = h('table', { class: 'table context-table' },
      h('thead', null, h('tr', null,
        ['Source', 'Target', 'Preserve', 'Case sensitive'].map((label) => h('th', { scope: 'col' }, label)))),
      h('tbody', null, glossary.map((entry) => h('tr', null,
        h('td', null, entry.source || '—'),
        h('td', null, entry.target || '—'),
        h('td', null, badge(entry.preserve ? 'yes' : 'no', entry.preserve ? 'badge-info' : 'badge-muted')),
        h('td', null, entry.caseSensitive ? 'yes' : 'no')))));
    glossaryBlock.appendChild(h('div', { class: 'table-wrap' }, table));
  }
  panel.appendChild(glossaryBlock);

  const noTranslate = Array.isArray(profile.noTranslate) ? profile.noTranslate : [];
  const noTranslateBlock = h('div', { class: 'context-block' }, h('h3', null, 'No-translate terms'));
  if (noTranslate.length === 0) {
    noTranslateBlock.appendChild(h('p', { class: 'muted small' }, 'No protected terms.'));
  } else {
    noTranslateBlock.appendChild(h('div', { class: 'chips' },
      noTranslate.map((term) => h('span', { class: 'badge badge-muted' }, term))));
  }
  panel.appendChild(noTranslateBlock);

  const metaLine = formatMetadata(context.metadata);
  if (metaLine) panel.appendChild(h('p', { class: 'small muted' }, `Metadata: ${metaLine}`));
  return card;
}

function entryEditor(entries, character) {
  const rows = new Map();
  const limit = character ? 100 : 500;
  const name = character ? 'character' : 'term';
  const list = h('div', { class: 'ctx-list' });
  const count = h('span', { class: 'small muted' });
  const button = h('button', { class: 'btn', type: 'button', onclick: () => add({}, true) }, '+ Add ' + name);
  const update = () => {
    count.textContent = rows.size + ' / ' + limit;
    button.disabled = rows.size >= limit;
  };
  let serial = 0;
  function add(entry, fresh = false) {
    const prefix = 'ctx-' + name + '-' + (++serial) + '-';
    const controls = {};
    const text = (key, label, max, wide = false, placeholder = '') => {
      const control = h(wide ? 'textarea' : 'input', {
        id: prefix + key, class: 'input', maxlength: max, rows: wide ? 2 : null,
        value: entry[key] || '', placeholder, required: key === 'source' || (!character && key === 'target'),
        oninput: () => {
          control.setCustomValidity(control.required && !control.value.trim() ? 'Enter a value or remove this entry.' : '');
          refresh();
        },
      });
      controls[key] = control;
      return field(label, control, { className: wide ? 'ctx-wide' : '' });
    };
    const toggle = (key, label) => {
      controls[key] = h('input', { type: 'checkbox', checked: entry[key], onchange: refresh });
      return h('label', { class: 'checkbox' }, controls[key], label);
    };
    const heading = h('span');
    const summary = h('summary', null, heading);
    const grid = h('div', { class: 'ctx-grid' },
      text('source', character ? 'Original name' : 'Original term', character ? 200 : null),
      text('target', character ? 'Translated name' : 'Translation', character ? 200 : null),
      character ? [
        text('gender', 'Gender', 60, false, 'Leave blank if unknown'),
        text('role', 'Role', 150),
        text('relations', 'Relationships', 400, true, 'Who are they close to? Who do they report to?'),
        text('speech', 'How they speak', 400, true, 'How do they address each person?'),
        text('notes', 'Notes', 400, true),
      ] : [toggle('preserve', 'Keep original wording'), toggle('caseSensitive', 'Match capitalization')]);
    const remove = h('button', { type: 'button', class: 'btn', onclick: () => {
      rows.delete(row);
      row.remove();
      list.dispatchEvent(new Event("change", { bubbles: true }));
      update();
    } }, 'Remove ' + name);
    const row = character
      ? h('details', { class: 'ctx-entry', open: fresh }, summary, grid, remove)
      : h('div', { class: 'ctx-entry ctx-term' }, grid, remove);
    function refresh() {
      if (character) {
        heading.textContent = [controls.source.value || 'New character', controls.target.value,
          controls.gender.value, controls.role.value].filter(Boolean).join(' · ');
      } else {
        controls.target.disabled = controls.preserve.checked;
        controls.target.required = !controls.preserve.checked;
      }
    }
    rows.set(row, controls);
    list.appendChild(row);
    refresh();
    update();
    if (fresh) controls.source.focus();
  }
  for (const entry of entries || []) add(entry);
  update();
  return {
    element: h('fieldset', { class: 'ctx-editor' },
      h('legend', null, character ? 'Characters' : 'Glossary'),
      character ? h('p', { class: 'small muted' }, 'Open a character to edit names, gender, relationships and speech.') : null,
      list, h('div', { class: 'form-actions' }, button, count)),
    names: () => [...rows.values()].map(({ source }) => ({ value: source.id, label: source.value.trim() })),
    read: () => [...rows.values()].map((controls) => {
      const item = Object.fromEntries(Object.entries(controls).map(([key, control]) =>
        [key, control.type === 'checkbox' ? control.checked : control.value.trim()]));
      if (item.preserve) item.target = item.source;
      return item;
    }),
  };
}

function addressEditor(rules, characters) {
  const list = h('div', { class: 'ctx-list' });
  const rows = new Map();
  const addButton = h('button', { type: 'button', class: 'btn', onclick: () => add({}) }, '+ Add rule');
  const choices = () => [{ value: '', label: 'Choose a character' }, ...characters.names().filter((item) => item.label)];
  const refresh = () => {
    const options = choices();
    for (const { speaker, listener } of rows.values()) {
      for (const select of [speaker, listener]) {
        const value = select.value;
        select.replaceChildren(...options.map((o) => h('option', { value: o.value }, o.label)));
        select.value = value;
      }
    }
    addButton.disabled = rows.size >= 200 || options.length < 3;
  };
  function add(rule) {
    const names = choices();
    const person = (label) => makeSelect(names, names.find((o) => o.label === label)?.value || '',
      { class: 'input', required: true });
    const speaker = person(rule.speaker);
    const listener = person(rule.listener);
    const form = makeSelect([{ value: 'ты', label: 'ты · informal' }, { value: 'вы', label: 'вы · formal' }],
      rule.form || 'ты', { class: 'input' });
    const relationship = h('input', { class: 'input', maxlength: 200, value: rule.relationship || '',
      placeholder: 'For example, speaks to a trusted aide' });
    const row = h('div', { class: 'ctx-entry' },
      h('div', { class: 'form-grid cols-3' },
        ...[speaker, listener, form].map((control, i) =>
          h('label', { class: 'field' }, ['Speaker', 'Listener', 'Uses'][i], control))),
      h('div', { class: 'form-actions' },
        h('label', { class: 'field ctx-relationship' }, 'Relationship (optional)', relationship),
        h('button', { class: 'btn', type: 'button', onclick: () => {
          rows.delete(row);
          row.remove();
          refresh();
        } }, 'Remove rule')));
    rows.set(row, { speaker, listener, form, relationship });
    list.appendChild(row);
    addButton.disabled = rows.size >= 200;
    if (!rule.speaker) speaker.focus();
  }
  characters.element.addEventListener('change', refresh);
  characters.element.addEventListener('input', (event) => {
    if (event.target.id.endsWith('-source')) refresh();
  });
  for (const rule of rules || []) add(rule);
  refresh();
  return {
    element: h('fieldset', { class: 'ctx-editor' }, h('legend', null, 'Russian forms of address'),
      h('p', { class: 'small muted' }, 'Add two characters first. Each rule applies in one direction when the speaker and listener are known. Add a second rule for the reply. Leave uncertain pairs out.'),
      list, h('div', { class: 'form-actions' }, addButton)),
    read() {
      const names = characters.names();
      const seen = new Set();
      return [...rows.values()].map((row) => {
        const resolve = (control) => {
          const name = names.find((o) => o.value === control.value)?.label;
          if (!name || names.filter((o) => o.label.toLowerCase() === name.toLowerCase()).length !== 1) {
            throw new Error('Choose characters with unique original names in each address rule.');
          }
          return name;
        };
        const speaker = resolve(row.speaker);
        const listener = resolve(row.listener);
        const key = JSON.stringify([speaker, listener]);
        if (speaker === listener) throw new Error('Choose a different listener for ' + speaker + '.');
        if (seen.has(key)) throw new Error('Keep only one rule for ' + speaker + ' → ' + listener + '.');
        seen.add(key);
        return { speaker, listener, form: row.form.value, relationship: row.relationship.value.trim() };
      });
    },
  };
}

export function parseLines(text) {
  const out = [];
  const seen = new Set();
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(line);
  }
  return out;
}

function field(labelText, control, opts) {
  const options = opts || {};
  const wrap = h('div', { class: `field ${options.className || ''}`.trim() });
  if (control.id) wrap.appendChild(h('label', { for: control.id }, labelText));
  else wrap.appendChild(h('span', { class: 'field-label' }, labelText));
  wrap.appendChild(control);
  if (options.hint) wrap.appendChild(h('span', { class: 'hint' }, options.hint));
  return wrap;
}

export function buildContextForm(profile, handlers, options = {}) {
  const fields = {
    synopsis: h('textarea', { id: 'ctx-synopsis', class: 'input', rows: 3, value: profile.synopsis || '' }),
    genre: h('input', { type: 'text', id: 'ctx-genre', class: 'input', value: profile.genre || '' }),
    tone: h('input', { type: 'text', id: 'ctx-tone', class: 'input', value: profile.tone || '' }),
    setting: h('textarea', { id: 'ctx-setting', class: 'input', rows: 2, value: profile.setting || '' }),
    notes: h('textarea', { id: 'ctx-notes', class: 'input', rows: 3, value: profile.notes || '' }),
    formality: makeSelect([
      { value: 'default', label: 'Default' }, { value: 'formal', label: 'Formal' }, { value: 'informal', label: 'Informal' },
    ], profile.style.formality, { id: 'ctx-formality', class: 'input' }),
    register: h('input', { type: 'text', id: 'ctx-register', class: 'input', value: profile.style.register || '' }),
    profanity: makeSelect([
      { value: 'default', label: 'Default' }, { value: 'keep', label: 'Keep' }, { value: 'soften', label: 'Soften' },
    ], profile.style.profanity, { id: 'ctx-profanity', class: 'input' }),
    maxLineChars: h('input', {
      type: 'number', id: 'ctx-max-line-chars', class: 'input', min: 20, max: 500, step: 1,
      placeholder: 'No limit', value: profile.style.maxLineChars == null ? '' : profile.style.maxLineChars,
    }),
    keepLineBreaks: h('input', { type: 'checkbox', id: 'ctx-keep-line-breaks', checked: profile.style.keepLineBreaks !== false }),
    previousLines: h('input', {
      type: 'number', id: 'ctx-prev-lines', class: 'input', min: 0, max: 30, step: 1, value: profile.window.previousLines ?? 12,
    }),
    followingLines: h('input', {
      type: 'number', id: 'ctx-next-lines', class: 'input', min: 0, max: 30, step: 1, value: profile.window.followingLines ?? 3,
    }),
    maxChars: h('input', {
      type: 'number', id: 'ctx-max-chars', class: 'input', min: 0, max: 20000, step: 1, value: profile.window.maxChars ?? 4000,
    }),
    sceneGapSeconds: h('input', {
      type: 'number', id: 'ctx-scene-gap', class: 'input', min: 0.5, max: 30, step: 0.5, value: profile.window.sceneGapSeconds ?? 3,
    }),
    resetContinuityAtScene: h('input', {
      type: 'checkbox', id: 'ctx-reset-scene', checked: profile.window.resetContinuityAtScene !== false,
    }),
    characters: entryEditor(profile.characters, true),
    glossary: entryEditor(profile.glossary, false),
    noTranslate: h('textarea', {
      id: 'ctx-no-translate', class: 'input', rows: 4, placeholder: 'One term per line', value: profile.noTranslate.join('\n'),
    }),
    formError: h('p', { class: 'form-error', role: 'alert', hidden: true }),
  };

  if (/^ru(?:-ru)?$/i.test(options.targetLang || profile.targetLang || '') || profile.addressRules?.length) {
    fields.addressRules = addressEditor(profile.addressRules, fields.characters);
  }
  fields.form = h('form', {
    class: 'card context-form', id: 'context-edit-form',
    onsubmit: (event) => { event.preventDefault(); handlers.onSubmit(); },
  },
  h('div', { class: 'context-head' },
    h('h2', null, options.seasonLabel ? `Edit context & glossary — ${options.seasonLabel}` : 'Edit context & glossary'),
    h('span', { class: 'small muted' }, 'Changes apply when you save.')),
  h('div', { class: 'form-grid' },
    field('Synopsis', fields.synopsis, { className: 'span-2' }),
    field('Genre', fields.genre),
    field('Tone', fields.tone),
    field('Setting', fields.setting, { className: 'span-2' }),
    field('Notes', fields.notes, { className: 'span-2' })),
  h('fieldset', null,
    h('legend', null, 'Style'),
    h('div', { class: 'form-grid cols-3' },
      field('Formality', fields.formality),
      field('Register', fields.register),
      field('Profanity', fields.profanity),
      field('Max line characters', fields.maxLineChars, { hint: 'Blank means no limit.' }),
      field('Line breaks', h('label', { class: 'checkbox', for: 'ctx-keep-line-breaks' },
        fields.keepLineBreaks, h('span', null, 'Keep line breaks'))))),
  h('fieldset', null,
    h('legend', null, 'Context window'),
    h('div', { class: 'form-grid cols-4' },
      field('Previous lines', fields.previousLines),
      field('Following lines', fields.followingLines),
      field('Max chars', fields.maxChars),
      field('Scene gap (seconds)', fields.sceneGapSeconds),
      field('Scene reset', h('label', { class: 'checkbox', for: 'ctx-reset-scene' },
        fields.resetContinuityAtScene, h('span', null, 'Reset continuity at scene')), { className: 'span-2' }))),
  fields.characters.element,
  fields.addressRules?.element,
  fields.glossary.element,
  field('Keep unchanged (one term per line)', fields.noTranslate, {
    hint: 'Names, brands or phrases that should stay in the original language.',
  }),
  fields.formError,
  h('div', { class: 'form-actions' },
    h('button', { type: 'submit', class: 'btn btn-primary', id: 'save-context-btn' }, 'Save context'),
    h('button', { type: 'button', class: 'btn', id: 'cancel-context-btn', onclick: handlers.onCancel }, 'Cancel')));
  return fields;
}
