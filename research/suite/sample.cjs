// Run inside the server container with stdin from the collector. Read-only.
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const state = () => JSON.parse(fs.readFileSync('/data/state.json'));
const hash = s => createHash('sha256').update('sample-v1:' + s).digest('hex');
const run = (cmd, args) => execFileSync(cmd, args, {
  timeout: 90000, maxBuffer: 14000000, stdio: ['ignore', 'pipe', 'pipe'],
});
const seen = { ja: 0, en: 0 };
const snapshot = state();
for (const id of Object.keys(snapshot.titles).sort((a, b) => hash(a).localeCompare(hash(b)))) {
  if (seen.ja + seen.en >= 8) break;
  const files = Object.values(snapshot.titles[id].files).filter(f =>
    /\.mkv$/i.test(f.path) && !snapshot.history.some(j => j.type === 'translate' && j.filePath === f.path));
  for (const f of files.sort((a,b) => hash(a.path).localeCompare(hash(b.path))).slice(0,1)) {
    if (state().queue.length) throw Error('Queue busy');
    try {
      const streams = JSON.parse(run('ffprobe', ['-v','error','-show_streams','-of','json',f.path])).streams;
      const s = streams.filter(s => s.codec_type === 'subtitle' && /^(eng|en)$/i.test(s.tags?.language)
        && ['subrip','ass'].includes(s.codec_name) && !s.disposition.forced && !s.disposition.comment
        && !/s&s|signs|songs|forced|commentary|translatarr|machine.translat/i.test(s.tags?.title || ''))
        .sort((a,b) => a.disposition.hearing_impaired - b.disposition.hearing_impaired)[0];
      const a = streams.find(a => a.codec_type === 'audio' && /^(ja|jpn|eng|en)$/i.test(a.tags?.language)
        && !a.disposition.comment && !a.disposition.visual_impaired && !/comment|descript/i.test(a.tags?.title || ''));
      if (!s || !a) continue;
      const language = /^j/i.test(a.tags.language) ? 'ja' : 'en';
      if (seen[language] >= 4) continue;
      const format = s.codec_name === 'ass' ? 'ass' : 'srt';
      const args = ['-nostdin','-v','error','-i',f.path];
      const text = run('ffmpeg',[...args,'-map','0:'+s.index,'-f',format,'pipe:1']).toString('utf8');
      const { parse } = require(process.cwd() + '/src/core/subtitle');
      const events = parse(text, format).events;
      if (events.length < 100) continue;
      const clip = events.filter(e => e.start >= 60e6 && e.end < 270e6 && e.lines.length <= 2
        && !/song|kara|sign|opening|ending|credit/i.test(e.style || ''));
      const i = clip.findIndex((_,i) => {
        const w = clip.slice(i,i+9);
        return w.length === 9 && w.every((e,k) => !k || e.start - w[k-1].end <= 3e6)
          && w.some(e => e.lines.length === 2);
      });
      if (i < 0) continue;
      const audio = run('ffmpeg',[...args,'-t','272','-map','0:'+a.index,'-af','aresample=16000:async=1:first_pts=0',
        '-ac','1','-ar','16000','-c:a','flac','-f','flac','pipe:1']).toString('base64');
      console.log(JSON.stringify({ format, text, language, stream: s.index, audioIndex: a.index,
        codec: s.codec_name, events: clip.slice(i,i+9), audio }));
      seen[language]++;
    } catch { /* unavailable file or codec */ }
  }
}
