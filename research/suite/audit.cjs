'use strict';
const {read,write,root,fs,path,sub,hash,base,ready,buildClient,samples}=require('./common.cjs');
const {execFileSync}=require('node:child_process');
const {measure}=require('../../bench/continuity');
const {metrics}=require('./translate.cjs');
const {edit}=require('./projects.cjs');
const {observe}=require('../../bench/thinking-audio');
const {TrackLoader}=require('../../src/core/tracks');
const {stripConflictingNoTranslate}=require('../../src/core/context');
const exists=name=>fs.existsSync(path.join(root,name+'.json'));
function collect(host){
  if(!host||!/^[a-z0-9][a-z0-9.-]*$/i.test(host))throw Error('Expected SSH host alias');
  const run=execFileSync('ssh',['-T',host,'docker exec -i subtitle-translatarr node -'],{
    input:fs.readFileSync(path.join(__dirname,'audit-sample.cjs')),encoding:'utf8',maxBuffer:5e7,
  });
  const seen=new Set(),titles=new Set();
  const fingerprint=e=>hash([e.start,e.end,e.lines]);
  for(const {id,language} of samples())if(language){
    const {text,format}=read('inputs/'+id);
    for(const e of sub.parse(text,format).events)seen.add(fingerprint(e));
  }
  const selected=[];
  for(const raw of run.trim().split('\n').filter(Boolean)){
    const row=JSON.parse(raw);
    if(titles.has(row.titleHash)||row.events.some(e=>seen.has(fingerprint(e))))continue;
    titles.add(row.titleHash);
    row.events.forEach(e=>seen.add(fingerprint(e)));
    selected.push({...row,id:'A'+(selected.length+1),targetLang:selected.length%2?'FR':'RU'});
    if(selected.length===8)break;
  }
  console.log('selected',selected.length);
  if(selected.length!==8)throw Error('Incomplete sample');
  write('inputs/audit',selected);
}
const normalized=row=>({format:'srt',events:row.events.map(({start,end,lines})=>({start,end,lines}))});
async function run(){
  for(const row of read('inputs/audit')){
    const {id,targetLang}=row,file='runs/audit'+id;
    if(exists(file))continue;
    await ready();
    const cfg={...base,seed:1831};
    const client=buildClient(cfg),stats=[];
    observe(client,x=>stats.push(x));
    const subtitle=normalized(row);
    const source=sub.parse(row.text,row.format);
    const texts=await TrackLoader.prototype.sampleLines.call({loadTrack:async()=>({subtitle:source})},[{}]);
    const draftProfile=await client.generateContext({texts,targetLang,sourceLang:'EN',sourceName:'English',
      targetName:targetLang==='RU'?'Russian':'French'});
    const profile=stripConflictingNoTranslate({...draftProfile,targetLang});
    const draft=await measure({subtitle,targetLang,profile,observeRequest:x=>stats.push(x)},'reset',cfg);
    const editor=await edit(client,{subtitle,targetLang},'numbered',draft.output);
    const scores=[draft,editor].map(r=>metrics(subtitle,r.output));
    write(file,{draft,editor,scores,profile,stats});
    console.log(id,stats.length);
  }
}
if(require.main===module){
  if(process.argv[2]==='collect')collect(process.argv[3]);
  else if(process.argv[2]==='run')run().catch(e=>{console.error(e.message);process.exitCode=1});
}
module.exports={normalized};

function packets(){
  const key='inputs/audit-side';
  if(!exists(key)){
    const {randomInt}=require('node:crypto');
    const sides=[0,0,0,0,1,1,1,1];
    for(let i=7;i>0;i--){
      const j=randomInt(i+1);
      [sides[i],sides[j]]=[sides[j],sides[i]];
    }
    write(key,sides);
  }
  const sides=read(key);
  return read('inputs/audit').flatMap((row,i)=>{
    const file='runs/audit'+row.id;
    if(!exists(file))return [];
    const {draft,editor}=read(file);
    const subtitle=normalized(row);
    const render=x=>sub.fromUnits(subtitle,x.output).events.map(e=>e.lines.join(' / '));
    const options=[render(draft),render(editor)];
    return [{id:row.id,draftSide:sides[i],items:row.events.map((e,k)=>[
      e.lines.join(' / '),options[sides[i]][k],options[1-sides[i]][k],
    ])}];
  });
}
function auditScores(items,labels,draftSide){
  if(!Array.isArray(labels)||labels.length!==items.length||labels.some(x=>!/^[012]{2}$/.test(x)))throw Error('Missing grade');
  const result={changed:0,draftMajor:0,editedMajor:0,fixed:0,introduced:0,draftMinor:0,editedMinor:0};
  labels.forEach((x,j)=>{
    const [a,b]=[x[draftSide],x[1-draftSide]];
    const changed=items[j][1]!==items[j][2];
    if(!changed&&a!==b)throw Error('Different scores for identical text at '+(j+1));
    result.changed+=Number(changed);
    result.draftMajor+=Number(a==='2');
    result.editedMajor+=Number(b==='2');
    result.fixed+=Number(a==='2'&&b!=='2');
    result.introduced+=Number(a!=='2'&&b==='2');
    result.draftMinor+=Number(a==='1');
    result.editedMinor+=Number(b==='1');
  });
  return result;
}
if(require.main===module&&process.argv[2]==='blind'){
  for(const {id,items} of packets()){
    if(process.argv[3]&&!process.argv.slice(3).includes(id))continue;
    console.log(id);
    items.forEach(([s,a,b],i)=>console.log(i+1,s,' | ',a,b===a?'':' | '+b));
  }
}
if(require.main===module&&process.argv[2]==='score'){
  const rows=packets(),labels=read('audit-labels');
  if(rows.length!==8)throw Error('Incomplete audit');
  const table=rows.map(({id,items,draftSide})=>{
    const {editor,scores}=read('runs/audit'+id);
    if(scores.some(r=>r.cues!==10))throw Error('Incomplete timing');
    return {id,...auditScores(items,labels[id],draftSide),fallback:editor.fallback};
  });
  console.table(table);
  console.log(Object.fromEntries(Object.keys(table[0]).slice(1).map(k=>[k,table.reduce((s,r)=>s+r[k],0)])));
}
module.exports.auditScores=auditScores;
