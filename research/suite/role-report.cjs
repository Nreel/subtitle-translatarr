'use strict';
const {sets,correctors,judges,efforts,allJudges,load,exists,label}=require('./roles.cjs');
const {sub,read,write,hash,fs,path,root}=require('./common.cjs');
const {metrics}=require('./translate.cjs');
const rendered=(r,output)=>sub.fromUnits(r.subtitle,output).events.map(e=>e.lines.join(' / '));
function choices(r,stage){
  const out=[r.output];
  if(stage==='draft')return out;
  for(const m of correctors){
    for(const name of [label(r,'edit',m),...judges.map(j=>label(r,'fix',m,j))]){
      if(exists(name))out.push(load(name).output);
    }
  }
  return out;
}
function blind(stage){
  const rows=[];
  for(const [id,group] of Map.groupBy(sets(true),r=>r.id)){
    const r=group[0];
    const base=stage==='draft';
    if(base&&r.bad)continue;
    const candidates=group.flatMap(x=>choices(x,stage).map(o=>rendered(x,o)));
    const drafts=group.map(x=>rendered(x,x.output));
    const sources=r.subtitle.events.map(e=>e.lines.join(' / '));
    for(const [i,source] of sources.entries()){
      const prior=new Set(drafts.map(x=>x[i]));
      const items=[...new Set(candidates.map(x=>x[i]))].filter(x=>base||!prior.has(x))
        .map(text=>({key:hash([id,i,text]),text})).sort((a,b)=>a.key.localeCompare(b.key));
      if(items.length)rows.push({id,i,source,items,sources});
    }
  }
  return rows;
}
function print(stage,ids){
  for(const [id,items] of Map.groupBy(blind(stage),x=>x.id)){
    if(ids.length&&!ids.includes(id))continue;
    console.log(id,stage==='draft'||id.startsWith('C')?'':items[0].sources.join(' | '));
    const old='roles-labels/draft-'+id;
    const prior=stage==='draft'&&fs.existsSync(path.join(root,old+'.json'))?read(old):{};
    for(const {i,source,items:options} of items){
      console.log(i+1,source,'|',options.map(x=>Object.hasOwn(prior,x.key)?'['+prior[x.key]+']':x.text).join(' | '));
    }
  }
}
function record(stage,id,grades){
  const rows=blind(stage).filter(x=>x.id===id);
  const result={};
  const values=grades.split(',');
  if(!rows.length||rows.length!==values.length)throw Error('Check grade count '+id+' '+rows.length);
  rows.forEach(({i,items},n)=>{
    if(values[n].length!==items.length||!/^[012]+$/.test(values[n]))throw Error('Check '+id+' cue '+(i+1)+' count '+items.length);
    items.forEach(({key},k)=>result[key]=Number(values[n][k]));
  });
  write('role-grades/'+stage+'-'+id,result);
}
if(require.main===module && process.argv[2]==='blind')print(process.argv[3],process.argv.slice(4));
if(require.main===module && process.argv[2]==='rate'){
  for(const arg of process.argv.slice(4))record(process.argv[3],...arg.split('='));
}


function marked(r,output,grades){
  return rendered(r,output).map((text,i)=>{
    const grade=grades[hash([r.id,i,text])];
    if(![0,1,2].includes(grade))throw Error('Missing grade '+r.id+' '+(i+1));
    return grade;
  });
}
function compare(before,after,old,newText,flags=[]){
  if([old,newText,after].some(x=>x.length!==before.length))throw Error('Missing cue');
  const totals={major:0,minor:0,changed:0,fixed:0,added:0,flags:0,hits:0,cleanFlags:0,cleanDamage:0};
  before.forEach((a,i)=>{
    const b=after[i],changed=old[i]!==newText[i];
    if(!changed&&a!==b)throw Error('Conflicting grades');
    totals.changed+=+changed;
    totals.major+=+(b===2);
    totals.minor+=+(b===1);
    totals.fixed+=+(a===2&&b<2);
    totals.added+=+(a<2&&b===2);
    totals.cleanDamage+=+(a===0&&b>0);
    if(flags.includes(i+1)){
      totals.flags++;
      totals.hits+=+(a===2);
      totals.cleanFlags+=+(a===0);
    }
  });
  return totals;
}
function grades(r){
  const result={};
  if(r.bad)rendered(r,r.output).forEach((s,i)=>result[hash([r.id,i,s])]=r.bad[i]?2:0);
  for(const stage of ['draft','edits']){
    const name='role-grades/'+stage+'-'+r.id;
    if(fs.existsSync(path.join(root,name+'.json')))Object.assign(result,read(name));
  }
  return result;
}
function variants(r,matched=false){
  const out=[{judge:'-',corrector:'-',output:r.output,reject:0,flags:[]}];
  for(const m of correctors){
    const editor=load(label(r,'edit',m));
    out.push({judge:'-',corrector:m,output:editor.output,reject:+editor.invalid,flags:[]});
  }
  for(const m of matched?judges:allJudges){
    const report=load(label(r,'judge',m));
    const flags=Object.keys(report.issues).map(Number);
    if(!judges.includes(m)){
      out.push({judge:m,corrector:'-',flags,output:r.output,reject:+report.invalid});
      continue;
    }
    for(const c of correctors){
      const patch=flags.length?load(label(r,'fix',c,m)):null;
      out.push({judge:m,corrector:c,flags,output:patch?.output??r.output,reject:+report.invalid+Number(!!patch?.invalid)});
    }
  }
  return out;
}
function timing(draft,report,edit){
  const [draftMs,judgeMs,correctionMs]=[draft,report,edit].map(x=>x===null?0:x.ms);
  if(![draftMs,judgeMs,correctionMs].every(n=>Number.isInteger(n)&&n>=0))throw Error('Missing time');
  return {draftMs,judgeMs,correctionMs,totalMs:draftMs+judgeMs+correctionMs};
}
function elapsed(r,judge,corrector,flags){
  const draft=r.bad?null:load(r.id+'-'+r.t);
  const report=judge==='-'?null:load(label(r,'judge',judge));
  const edit=corrector==='-'?null:judge==='-'?load(label(r,'edit',corrector)):
    flags.length?load(label(r,'fix',corrector,judge)):null;
  return timing(draft,report,edit);
}
function score(r,baseOnly,matched=false){
  const ratings=grades(r);
  const before=marked(r,r.output,ratings);
  const old=rendered(r,r.output);
  return (baseOnly?[{judge:'-',corrector:'-',output:r.output,reject:0,flags:[]}]:variants(r,matched))
    .map(({judge,corrector,output,flags,reject})=>{
      const after=marked(r,output,ratings),next=rendered(r,output);
      return {set:r.bad?'control':r.id.startsWith('S')?'authored':'embedded',passage:r.id,lang:r.targetLang,
        translator:r.t,judge,corrector,...metrics(r.subtitle,output),...compare(before,after,old,next,flags),reject,
        ...elapsed(r,judge,corrector,flags),grades:'g'+after.join(''),flagged:flags.join('|'),
        modified:old.flatMap((x,i)=>x===next[i]?[]:[i+1]).join('|')};
    });
}
function summarize(rows){
  const keys=['cues','major','minor','fixed','added','flags','hits','cleanFlags','changed','cleanDamage','fast','long','reject'];
  const group=x=>[x.set,x.translator+x.judge+x.corrector,process.argv.includes('--lang')?x.lang:''].join(' ');
  console.log('group TJC',...keys,'draftSec judgeSec correctionSec totalSec');
  for(const [id,items] of Map.groupBy(rows,group)){
    console.log(id,...keys.map(k=>items.reduce((s,x)=>s+x[k],0)),
      ...['draftMs','judgeMs','correctionMs','totalMs'].map(k=>(items.reduce((s,x)=>s+x[k],0)/1000).toFixed(1)));
  }
}
if(require.main===module&&process.argv[2]==='score'){
  const baseOnly=process.argv.includes('--draft');
  const rows=sets().flatMap(r=>score(r,baseOnly,process.argv.includes('--matched')));
  summarize(rows);
  if(!baseOnly&&process.argv.includes('--csv')){
    if(rows.length!==1380)throw Error('Incomplete matrix');
    const fields=Object.keys(rows[0]);
    fs.writeFileSync(path.join(__dirname,'../roles.csv'),[fields,...rows.map(r=>fields.map(k=>r[k]))]
      .map(r=>r.join(',')).join('\n')+'\n');
  }
}
module.exports={compare,marked,timing,score};


function status(){
  const files=[];
  for(const r of sets(true)){
    if(!r.bad)files.push([r.id+'-'+r.t,'draft']);
    for(const m of allJudges)files.push([label(r,'judge',m),'judge-'+m]);
    for(const m of correctors){
      files.push([label(r,'edit',m),'edit-'+m]);
      for(const j of judges)files.push([label(r,'fix',m,j),'fix-'+m]);
    }
  }
  const results=files.filter(([name])=>exists(name)).map(([name,stage])=>({...load(name),name,stage}));
  const counts=Map.groupBy(results,x=>x.model.split('-')[0]+' '+x.stage);
  console.log('model stage passages invalid warnings okResponses reasoning sent maxReply seconds');
  for(const [id,group] of counts){
    const all=group.flatMap(x=>x.stats);
    const wire=group.flatMap(x=>x.wire??[]);
    const effort=efforts[id.split('-')[1]];
    const allowed=['model','messages','stream','max_tokens','max_completion_tokens','response_format'];
    if(effort)allowed.push('reasoning_effort');
    if(id.startsWith('qwen') && (wire.length<all.length || wire.some(keys=>keys.some(k=>!allowed.includes(k)))||
        all.some(x=>x.effort!==(effort??null))))throw Error('Unexpected Qwen request');
    console.log(id,group.length,group.filter(x=>x.invalid).length,group.reduce((s,x)=>s+(x.warnings??0),0),
      all.length,all.filter(x=>x.reasoning).length,wire.length||'-',Math.max(...all.map(x=>x.completion)),Math.round(group.reduce((a,x)=>a+x.ms,0)/1000));
  }
}
if(require.main===module&&process.argv[2]==='status')status();


function locate(r,m){
  const data=load(label(r,'judge',m)),ratings=grades(r);
  const original=marked(r,r.output,ratings);
  const hits=[],minor=[],falseAlarms=[];
  for(const key of Object.keys(data.issues).map(Number)){
    [falseAlarms,minor,hits][original[key-1]].push(key);
  }
  return {hits,minor,falseAlarms,data};
}
function judgeTotals(){
  for(const [group,rows] of Map.groupBy(sets(),r=>r.bad?'control':r.id[0]==='S'?'authored':'embedded-'+r.t)){
    for(const m of allJudges){
      if(!rows.every(r=>exists(label(r,'judge',m))))continue;
      const results=rows.map(r=>locate(r,m));
      console.log(group,m,...['hits','minor','falseAlarms'].map(k=>results.reduce((s,x)=>s+x[k].length,0)),
        'invalid',results.filter(x=>x.data.invalid).length,'hits',rows.flatMap((r,i)=>results[i].hits.map(n=>r.id+'.'+n)).join(' '));
    }
  }
}
if(require.main===module&&process.argv[2]==='judges')judgeTotals();
