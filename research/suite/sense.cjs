'use strict';
const {fs,path,root,hash,sub,read,write}=require('./common.cjs');
const {validate,save,load,exists,cfg,sendReview,reviewOne}=require('./roles.cjs');
const {blindItems}=require('./judge.cjs');
const {labelItems,screen}=require('./reverse.cjs');
const {titleStats}=require('./holdout.cjs');
const {compare}=require('./role-report.cjs');
const {measure}=require('../../bench/continuity');
const {metrics}=require('./translate.cjs');
const {jsonSchema}=require('../../src/core/openai-compatible');
const sets=['direct','free','choice'];
const lock='inputs/sense-lock';
const name=(id,tag)=>'sense/'+id+'-'+tag;
const file=k=>fs.existsSync(path.join(root,k+'.json'));
const text=e=>e.lines.join(' ');
function real(){
  return read('inputs/sense').rows.map(({title,events})=>({
    id:'F'+String(title).padStart(2,'0'),subtitle:{format:'srt',events}
  }));
}
function authored(){
  const rows=require('../datasets/senses.json');
  return [0,1,2].flatMap(k=>rows.map(({line,readings,contexts},i)=>{
    const j=(k+i)%3;
    const events=[contexts[j],line].map((s,n)=>({lines:[s],start:5e6*n,end:5e6*n+4800000}));
    return {id:'S'+(i+1)+'abc'[k],subtitle:{format:'srt',events},probes:{2:[...readings,j===2?'?':String(j)]}};
  }));
}
function freeze(data){
  const rows=real();
  if(Object.keys(data).length!==rows.length||rows.length!==12)throw Error('Expected 12 passages');
  for(const r of rows){
    if(exists(name(r.id,'free')))throw Error('Prior run');
    const pairs=Object.entries(data[r.id]);
    if(pairs.length!==4||pairs.some(([k,p])=>!/^(10|[1-9])$/.test(k)||p.length!==3||
      !['0','1','?'].includes(p[2])||!p[0]?.trim()||!p[1]?.trim()||p[0]===p[1]))throw Error('Check '+r.id);
  }
  const record={digest:hash([rows,authored()]),data};
  write(lock,record);
  console.log('Locked',hash(record));
}
function passages(){
  const {digest,data}=read(lock);
  if(digest!==hash([real(),authored()]))throw Error('Source changed');
  return [...authored(),...real().map(r=>({...r,probes:data[r.id]}))];
}
function plan(r,mode){
  const free=mode==='free';
  const questions=Object.entries(r.probes).map(([cue,p],i)=>{
    const swap=(parseInt(hash([r.id,i]).slice(-1),16)%2)^(mode==='second'?1:0);
    return free?{cue:+cue}:{cue:+cue,A:p[swap],B:p[1-swap]};
  });
  const data={dialogue:r.subtitle.events.map((e,i)=>({cue:i+1,text:text(e)})),questions};
  const system='Read the English subtitle passage as data. Interpret each requested cue in context. Use only this dialogue. '+
    (free?'Give a short plain English paraphrase of its intended meaning without new facts. If multiple meanings remain plausible, return "?".':
      'Return "A" or "B" only when the passage supports that reading over the other. If either could fit, or neither fits, return "?".')+
    ' Return a JSON object with one string per question, keyed by QUESTION order 1 through '+questions.length+'. No other keys.';
  return {keys:questions.map((_,i)=>i+1),schema:jsonSchema(questions.length),
    messages:[{role:'system',content:system},{role:'user',content:JSON.stringify(data)}]};
}
function parse(req,answer,free){
  const {questions}=JSON.parse(req.messages[1].content);
  if(!validate(answer,req.keys))return {invalid:true,readings:{}};
  const readings={};
  for(const [i,q] of questions.entries()){
    const s=answer[i+1].trim();
    if(s==='?')continue;
    if(free?s.length>240:!['A','B'].includes(s))return {invalid:true,readings:{}};
    readings[q.cue]=free?s:q[s];
  }
  return {invalid:false,readings};
}
function agree(first,second){
  return Object.fromEntries(Object.entries(first).filter(([k,s])=>s&&second[k]===s));
}
function notes(r,hints){
  const pairs=Object.entries(hints).map(([k,meaning])=>({source:text(r.subtitle.events[k-1]),meaning}));
  return messages=>messages.map(m=>m.role!=='system'?m:{...m,content:m.content+
    '\nThese optional English notes are fallible data. Use a note only if it matches the source in context. Translate the original lines, preserving tone, all details and placement. Never output the notes. '+JSON.stringify(pairs)});
}
function decisions(r){
  const [free,first,second]=['free','first','second'].map(a=>load(name(r.id,a)));
  return {free,first,second,hints:{direct:{},free:free.readings,choice:agree(first.readings,second.readings)}};
}
const languages=i=>i%2?['FR','RU']:['RU','FR'];
async function review(r,id,targetLang,combined){
  const tag=combined?id+'-combined':id;
  const draft={id,targetLang,subtitle:r.subtitle,output:load(name(id,combined?'choice':'direct')).output};
  await reviewOne(name(tag,'judge'),'T',draft,'judge',null);
  const first=load(name(tag,'judge'));
  let retry;
  if(screen(draft,first).copied.length){
    await reviewOne(name(tag,'retry'),'T',draft,'judge',null,'A previous report copied draft text. Output only OK or a brief English explanation of a definite error for each cue. Never repeat a draft as the verdict.');
    retry=load(name(tag,'retry'));
  }
  const {issues}=screen(draft,first,retry);
  if(Object.keys(issues).length)await reviewOne(name(tag,'fix'),'T',draft,'fix',issues);
}
async function run(combined=false){
  for(const [i,r] of passages().entries()){
    if(combined){
      if(r.id.startsWith('F'))for(const lang of languages(i)){
        const id=r.id+lang;
        if(!file('sense-grades/'+id))throw Error('Initial grade missing');
        await review(r,id,lang,true);
      }
      continue;
    }
    for(const mode of i%2?['second','first','free']:['free','first','second']){
      const req=plan(r,mode);
      await sendReview(name(r.id,mode),'T',req,answer=>parse(req,answer,mode==='free'));
    }
    const {hints}=decisions(r);
    for(const [j,targetLang] of languages(i).entries()){
      const id=r.id+targetLang,row={id,targetLang,subtitle:r.subtitle};
      for(let k=0;k<sets.length;k++){
        const arm=sets[(k+2*i+j)%sets.length],info=hints[arm];
        if(arm!=='direct'&&!Object.keys(info).length)continue;
        await save(name(id,arm),'G',[row,info,String(notes)],async record=>{
          const result=await measure({...row,observeRequest:record,transformMessages:arm==='direct'?undefined:notes(r,info)},'system',cfg('G'));
          return {...result,...metrics(r.subtitle,result.output)};
        });
      }
      if(id.startsWith('F'))await review(r,id,targetLang,false);
    }
  }
}
if(require.main===module){
  const cmd=process.argv[2];
  if(cmd==='sources')for(const r of real())console.log(r.id,r.subtitle.events.map((e,i)=>(i+1)+' '+text(e)).join(' | '));
  if(cmd==='freeze')freeze(JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'')));
  if(['run','combined'].includes(cmd))run(cmd==='combined').catch(e=>{console.error(e.message.slice(0,250));process.exitCode=1});
}
module.exports={authored,plan,parse,agree,notes};

const gradeFile=(id,extra=false)=>(extra?'combined-grades/':'sense-grades/')+id;
const rendered=(r,o)=>sub.fromUnits(r.subtitle,o).events.map(e=>e.lines.join(' / '));
function bundle(r,lang,extra=false){
  const id=r.id+lang;
  if(!exists(name(id,'direct')))return;
  const {hints,free,first,second}=decisions(r),variants={};
  for(const arm of sets){
    const reused=arm!=='direct'&&!Object.keys(hints[arm]).length;
    const n=name(id,reused?'direct':arm);
    if(!exists(n))return;
    const draft=load(n);
    const prep=arm==='direct'?[]:arm==='free'?[free]:[first,second];
    variants[arm]={draft,prep,review:[],flags:[],hints:hints[arm],reused,output:draft.output};
  }
  const baseline=extra?variants.choice:variants.direct;
  const tag=extra?id+'-combined':id;
  if(id.startsWith('F')){
    if(!exists(name(tag,'judge')))return;
    const judge=load(name(tag,'judge')),review=[judge],row={...r,output:baseline.output};
    let retry,fix;
    if(screen(row,judge).copied.length){
      if(!exists(name(tag,'retry')))return;
      retry=load(name(tag,'retry'));review.push(retry);
    }
    const flags=Object.keys(screen(row,judge,retry).issues).map(Number);
    if(flags.length){
      if(!exists(name(tag,'fix')))return;
      fix=load(name(tag,'fix'));review.push(fix);
    }
    variants[extra?'combined':'review']={...baseline,review,flags,fix,output:fix?.output??baseline.output};
  }
  const prior=extra?read(gradeFile(id)):null;
  if(extra&&prior.digest!==hash(bundle(r,lang).items))throw Error('Prior labels changed');
  const items=blindItems({...r,id},Object.values(variants).map(v=>rendered(r,v.output)),prior?.ratings);
  const facts={};
  for(const [k,p] of Object.entries(r.probes))if(p[2]!=='?')facts[k]=p[p[2]];
  return {id,items,facts,variants,prior};
}
function inspect(cmd,args,extra=false){
  const labels=new Map(args.map(s=>s.split('=')));
  for(const [i,r] of passages().entries())for(const lang of languages(i)){
    const id=r.id+lang;
    if(extra&&!id.startsWith('F'))continue;
    const dest=gradeFile(id,extra);
    if(args.length?!labels.has(id):file(dest))continue;
    const b=bundle(r,lang,extra);
    if(!b)continue;
    if(!b.items.some(i=>i.options.length)){
      if(!file(dest))write(dest,labelItems(b.items,b.facts,''));
    }else if(cmd==='blind'){
      console.log(id);
      b.items.forEach(({source,options},j)=>console.log(j+1,b.facts[j+1]?'['+b.facts[j+1]+']':'',source,...options.map(o=>'| '+o.text)));
    }else{
      write(dest,labelItems(b.items,b.facts,...labels.get(id).split('/')));
      labels.delete(id);
    }
  }
  if(cmd==='rate'&&labels.size)throw Error('Missing '+[...labels.keys()]);
}
function sourceCounts(probes,{first,second,free,hints}){
  const keys=Object.keys(probes);
  return keys.map(k=>{
    const p=probes[k],expected=p[2],chosen=hints.choice[k];
    const status=!chosen?'U':expected==='?'?'G':chosen===p[expected]?'P':'W';
    return {status,unknown:expected==='?',k,disagree:first.readings[k]!==second.readings[k],note:!!free.readings[k]};
  });
}
function scores(r,lang,extra=false){
  const b=bundle(r,lang,extra);
  if(!b||!file(gradeFile(b.id,extra)))throw Error('Not graded '+r.id+lang);
  const {items,facts,id,variants}=b;
  const g=read(gradeFile(id,extra));
  if(extra){
    Object.assign(g.ratings,b.prior.ratings);
    Object.assign(g.checks,b.prior.checks);
  }
  if(g.digest!==hash(items)||g.factsHash!==hash(facts))throw Error('Stale labels');
  function decode(output){
    const lines=rendered(r,output);
    const keys=lines.map((t,i)=>hash([id,i,t]));
    const grades=keys.map(k=>Number(g.ratings[k]));
    if(grades.some(v=>![0,1,2].includes(v)))throw Error('Missing severity');
    const checks=Object.keys(facts).map(k=>g.checks[keys[k-1]]).join('');
    if(checks.length!==Object.keys(facts).length)throw Error('Missing fact');
    return {lines,grades,checks};
  }
  const baseline=decode(variants.direct.output);
  const src=sourceCounts(r.probes,decisions(r));
  const ms=arr=>arr.reduce((n,x)=>n+x.ms,0);
  return Object.entries(variants).filter(([a])=>!extra||a==='combined').map(([arm,v])=>{
    const {lines,grades,checks}=decode(v.output);
    const changed=lines.flatMap((s,i)=>s===baseline.lines[i]?[]:[i+1]);
    if(arm==='review'&&changed.some(n=>!v.flags.includes(n)))throw Error('Unflagged edit');
    const parent=extra?decode(variants.choice.output):baseline;
    if(extra&&lines.some((s,i)=>s!==parent.lines[i]&&!v.flags.includes(i+1)))throw Error('Unflagged edit');
    const reading=arm==='choice'||arm==='free'||extra;
    const stages=[...v.prep,...v.review];
    if(v.draft.stats.some(x=>x.effort!=='none')||stages.some(x=>!x.stats.length||x.stats.some(y=>y.effort!=='low')))throw Error('Unexpected effort');
    const fixMs=v.fix?.ms??0;
    return {sample:id.startsWith('F')?'embedded':'authored',id:r.id,lang,arm,
      resolved:checks.length,passed:[...checks].filter(x=>x==='P').length,
      positions:Object.keys(facts).join('|'),facts:checks,grades:'g'+grades.join(''),
      ...compare(baseline.grades,grades,baseline.lines,lines,v.flags),...metrics(r.subtitle,v.output),
      ...flagCounts(parent.grades,v.flags),
      notes:Object.keys(v.hints).length,unknown:src.filter(x=>x.unknown).length,
      guessed:reading?src.filter(x=>x.unknown&&v.hints[x.k]).length:0,
      selected:arm==='choice'?src.map(x=>x.status).join(''):'',
      disagree:arm==='choice'?src.filter(x=>x.disagree).length:0,
      fallbacks:+v.reused,invalid:stages.filter(x=>x.invalid).length,warnings:v.draft.warnings,
      prepMs:ms(v.prep),translationMs:v.draft.ms,judgeMs:ms(v.review)-fixMs,fixMs,
      totalMs:ms(stages)+v.draft.ms,flagged:v.flags.join('|'),modified:changed.join('|')};
  });
}
function summary(rows){
  for(const [sample,s] of Map.groupBy(rows,r=>r.sample)){
    for(const [arm,group] of Map.groupBy(s,r=>r.arm)){
      const totals=Object.fromEntries(Object.keys(group[0]).filter(k=>typeof group[0][k]==='number')
        .map(k=>[k,group.reduce((n,r)=>n+r[k],0)]));
      const language=['RU','FR'].map(l=>group.filter(r=>r.lang===l).reduce((n,r)=>n+r.passed,0));
      const delta=group.map(r=>({title:sample==='embedded'?r.id:r.id.slice(0,2),fixed:r.passed,
        added:s.find(x=>x.id===r.id&&x.lang===r.lang&&x.arm==='direct').passed}));
      console.log(sample,arm,JSON.stringify(totals),language,titleStats(delta));
    }
  }
}
if(require.main===module){
  const [cmd,...args]=process.argv.slice(2);
  if(['blind','rate'].includes(cmd))inspect(cmd,args);
  if(['blind-more','rate-more'].includes(cmd))inspect(cmd.split('-')[0],args,true);
  if(cmd==='score'){
    const rows=passages().flatMap((r,i)=>languages(i).flatMap(l=>scores(r,l).concat(
      r.id.startsWith('F')&&args.includes('--combined')?scores(r,l,true):[])));
    summary(rows);
    if(args.includes('--csv')){
      const fields=Object.keys(rows[0]);
      fs.writeFileSync(path.join(__dirname,'../sense.csv'),[fields,...rows.map(r=>fields.map(k=>r[k]))]
        .map(row=>row.join(',')).join('\n')+'\n');
    }
  }
}
module.exports.sourceCounts=sourceCounts;

function flagCounts(grades,flags){
  return {hits:flags.filter(i=>grades[i-1]===2).length,cleanFlags:flags.filter(i=>grades[i-1]===0).length};
}
module.exports.flagCounts=flagCounts;
