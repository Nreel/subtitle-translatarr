'use strict';
const {fs,path,root,base,ready,buildClient,samples,write,read,sub,hash} = require('./common.cjs');
const {randomUUID} = require('node:crypto');
const {transcribe,speechPlan} = require('../../src/core/transcription');
const {TrackLoader} = require('../../src/core/tracks');
const {stripConflictingNoTranslate} = require('../../src/core/context');
const {observe} = require('../../bench/thinking-audio');
const exists = name => fs.existsSync(path.join(root,'inputs/'+name+'.json'));
async function audio(url,token,rows) {
  const group = {id:randomUUID()};
  try {
    for (const {id,language,subtitle} of rows) {
      if (!language || exists(id+'-speech')) continue;
      const {windows,indices} = speechPlan(subtitle.events);
      const words = await transcribe({url,token,language,video:path.join(root,'inputs/'+id+'.flac'),index:0,
        tools:{ffmpeg:'ffmpeg'},signal:AbortSignal.timeout(240000),group,windows,vocabulary:[],cache:{key:()=>null}});
      const byEvent = {};
      words.forEach((row,k)=>{if(row.text.trim()) byEvent[indices[k]]=row.text.trim()});
      write('inputs/'+id+'-speech',{language,byEvent});
      console.log(id,'speech',Object.keys(byEvent).length);
    }
  } finally { if(group.release) await group.release() }
}
async function prepare(rows,url,token) {
  await ready();
  if(url) await audio(url,token,rows);
  for(const {id,targetLang,subtitle,language} of rows) {
    if(exists(id+'-profile')) continue;
    const track = language?read('inputs/'+id):null;
    const source = track?sub.parse(track.text,track.format):subtitle;
    const texts = await TrackLoader.prototype.sampleLines.call({loadTrack:async()=>({subtitle:source})},[{}]);
    const client = buildClient({...base,seed:1701}),stats=[];
    observe(client,s=>stats.push(s));
    const draft = await client.generateContext({texts,targetLang,sourceLang:'EN',sourceName:'English',
      targetName:targetLang==='RU'?'Russian':'French'});
    const profile = stripConflictingNoTranslate({...draft,targetLang});
    write('inputs/'+id+'-profile',{profile,stats,hash:hash(texts)});
    console.log(id,'terms',profile.glossary.length);
  }
}
const select = stage => samples().filter(r=>stage==='synthetic'?!r.language:stage==='confirm'?
  r.language && Number(r.id.at(-1))>=2:!r.language || Number(r.id.at(-1))<2);
if(require.main===module) prepare(select(process.argv[2]),process.env.RESEARCH_AUDIO_URL,process.env.RESEARCH_AUDIO_TOKEN)
  .catch(e=>{console.error(e.message);process.exitCode=1});
module.exports = {prepare,select};
