'use strict';
const {execFileSync}=require('node:child_process');
const {fs,path,root,read,write,sub,hash,samples}=require('./common.cjs');
const {compare,timing}=require('./role-report.cjs');
const {cfg,save,reviewOne}=require('./roles.cjs');
const {measure}=require('../../bench/continuity');
const {metrics}=require('./translate.cjs');
const inputs='inputs/holdout';
const key=e=>hash([e.start,e.end,e.lines]);
const exists=name=>fs.existsSync(path.join(root,name+'.json'));
function collect(host){
  if(!/^[a-z0-9][a-z0-9.-]*$/i.test(host||'')||exists(inputs))throw Error('Expected SSH host and fresh input');
  const original=samples().filter(x=>x.language);
  const audit=read('inputs/audit'),frames=read('inputs/frames');
  if([original,audit,frames].some(a=>a.length!==8))throw Error('Missing previous samples');
  const prior={original:original.map(r=>r.subtitle.events.map(key)),audit:audit.map(x=>x.titleHash),frames:frames.map(x=>x.titleHash)};
  const result=execFileSync('ssh',['-T',host,"docker exec -i subtitle-translatarr node - '"+JSON.stringify(prior)+"'"],{
    input:fs.readFileSync(path.join(__dirname,'holdout-sample.cjs')),timeout:1200000,encoding:'utf8',maxBuffer:5e6});
  const rows=result.trim().split('\n').map(s=>JSON.parse(s));
  const summary=rows.pop();
  console.log(summary,'selected',rows.length);
  const used=new Set([...original.flatMap(r=>sub.parse(read('inputs/'+r.id).text,read('inputs/'+r.id).format).events),
    ...audit.flatMap(r=>r.events),...frames.flatMap(r=>r.events)].map(key));
  if(rows.length!==Math.min(32,summary.counts.eligible)||new Set(rows.map(x=>x.titleHash)).size!==rows.length)throw Error('Incomplete sample');
  for(const r of rows)for(const e of r.events){
    if(used.has(key(e)))throw Error('Repeated timed cue');
    used.add(key(e));
  }
  if(!rows.length||summary.originalMatched!==8)throw Error('Check original title exclusions');
  write(inputs,{summary,rows});
}
if(require.main===module&&process.argv[2]==='collect')collect(process.argv[3]);


const {load,exists:hasRun}=require('./roles.cjs');
const {randomInt}=require('node:crypto');
function study(){
  const {rows}=read(inputs);
  return rows.flatMap(({events},i)=>(i%2?['FR','RU']:['RU','FR']).map(targetLang=>({
    id:'B'+String(i+1).padStart(2,'0')+targetLang,targetLang,subtitle:{format:'srt',events},
  })));
}
const prefix=r=>'holdout/'+r.id+'-';
function sides(rows){
  const name='inputs/holdout-order';
  if(!exists(name)){
    const a=rows.map((_,i)=>i%2);
    for(let i=a.length-1;i>0;i--){
      const j=randomInt(i+1);
      [a[i],a[j]]=[a[j],a[i]];
    }
    write(name,Object.fromEntries(rows.map((r,i)=>[r.id,a[i]])));
  }
  return read(name);
}
async function run(){
  const rows=study();
  sides(rows);
  for(const r of rows){
    const p=prefix(r);
    await save(p+'draft','G',[r,'system'],async record=>{
      const result=await measure({...r,observeRequest:record},'system',cfg('G'));
      return {...result,...metrics(r.subtitle,result.output)};
    });
    const row={...r,output:load(p+'draft').output};
    await reviewOne(p+'judge','T',row,'judge',null);
    const {issues}=load(p+'judge');
    if(Object.keys(issues).length)await reviewOne(p+'fix','T',row,'fix',issues);
  }
}
function packet(r,order){
  const p=prefix(r);
  if(!hasRun(p+'judge'))return;
  const draft=load(p+'draft'),judge=load(p+'judge'),flags=Object.keys(judge.issues).map(Number);
  if(flags.length&&!hasRun(p+'fix'))return;
  const fix=flags.length?load(p+'fix'):null;
  const render=output=>sub.fromUnits(r.subtitle,output).events.map(e=>e.lines.join(' / '));
  const before=render(draft.output),after=fix?render(fix.output):before;
  const side=order[r.id];
  if(![0,1].includes(side))throw Error('Missing blind order');
  const items=r.subtitle.events.map((e,i)=>[e.lines.join(' / '),before[i],after[i]]);
  if(side)for(const a of items)[a[1],a[2]]=[a[2],a[1]];
  return {items,side,before,after,flags,draft,judge,fix};
}
const gradeFile=r=>'holdout-grades/'+r.id;
function grades(items,labels){
  const split=labels.split(',');
  if(split.length!==items.length)throw Error('Check cue count');
  return items.map(([,a,b],i)=>{
    const s=split[i];
    if(!/^[012]{1,2}$/.test(s)||s.length!==(a===b?1:2))throw Error('Check cue '+(i+1));
    return a===b?s+s:s;
  });
}
function inspect(cmd,args){
  const rows=study(),order=sides(rows);
  for(const r of rows){
    const arg=args.find(x=>x.split('=')[0]===r.id);
    if(args.length&&!arg)continue;
    const pkt=packet(r,order);
    if(!pkt)continue;
    const {items}=pkt;
    if(cmd==='blind'){
      if(!arg&&exists(gradeFile(r)))continue;
      console.log(r.id);
      for(const [i,[s,a,b]] of items.entries())console.log(i+1,s,'|',a,b===a?'':'| '+b);
    }else if(arg){
      write(gradeFile(r),{digest:hash(items),labels:grades(items,arg.split('=')[1])});
    }
  }
}
if(require.main===module){
  const [cmd,...args]=process.argv.slice(2);
  if(cmd==='run')run().catch(e=>{console.error(e.message.slice(0,250));process.exitCode=1});
  if(['blind','rate'].includes(cmd))inspect(cmd,args);
}


function signTest(wins,losses){
  const n=wins+losses;
  let prob=2**-n,tail=prob;
  for(let k=1;k<=Math.min(wins,losses);k++){
    prob*=(n-k+1)/k;
    tail+=prob;
  }
  return Math.min(1,2*tail);
}
function titleStats(rows){
  let wins=0,losses=0,ties=0;
  for(const group of Map.groupBy(rows,r=>r.title).values()){
    const delta=group.reduce((n,r)=>n+r.fixed-r.added,0);
    if(delta>0)wins++;else if(delta<0)losses++;else ties++;
  }
  return {wins,losses,ties,p:signTest(wins,losses)};
}
function result(r,pkt,grade){
  const {items,side,before,after,flags,draft,judge,fix}=pkt;
  if(grade.digest!==hash(items)||grade.labels.length!==items.length)throw Error('Grades out of date');
  const a=grade.labels.map(s=>Number(s[side])),b=grade.labels.map(s=>Number(s[1-side]));
  const orig=metrics(r.subtitle,draft.output),edited=metrics(r.subtitle,fix?.output??draft.output);
  const changed=before.flatMap((s,i)=>s===after[i]?[]:[i+1]);
  if(changed.some(i=>!flags.includes(i)))throw Error('Edit outside findings');
  const checked=[judge,fix].filter(Boolean);
  for(const stage of checked){
    if(stage.stats.some(s=>s.effort!=='low'))throw Error('Review settings changed');
  }
  if(draft.stats.some(s=>s.effort!=='none'))throw Error('Draft settings changed');
  return {title:r.id.slice(0,-2),language:r.targetLang,cues:orig.cues,draftMajor:a.filter(v=>v===2).length,
    draftMinor:a.filter(v=>v===1).length,...compare(a,b,before,after,flags),
    draftFast:orig.fast,fast:edited.fast,draftLong:orig.long,long:edited.long,
    warnings:draft.warnings,judgeFail:+judge.invalid,fixFail:+!!fix?.invalid,fixCalls:+!!fix,
    thinking:checked.flatMap(x=>x.stats).filter(x=>x.reasoning).length,
    ...timing(draft,judge,fix),draftGrades:'g'+a.join(''),reviewGrades:'g'+b.join(''),
    flagged:flags.join('|'),modified:changed.join('|')};
}
function score(){
  const rows=study(),order=sides(rows);
  const results=rows.map(r=>{
    const pkt=packet(r,order);
    if(!pkt||!exists(gradeFile(r)))throw Error('Incomplete '+r.id);
    return result(r,pkt,read(gradeFile(r)));
  });
  for(const lang of ['RU','FR','all']){
    const group=results.filter(r=>lang==='all'||r.language===lang);
    const totals=Object.fromEntries(Object.keys(group[0]).filter(k=>typeof group[0][k]==='number')
      .map(k=>[k,group.reduce((n,r)=>n+r[k],0)]));
    console.log(lang,totals,titleStats(group));
  }
  if(process.argv.includes('--csv')){
    const fields=Object.keys(results[0]);
    fs.writeFileSync(path.join(__dirname,'../holdout.csv'),[fields,...results.map(r=>fields.map(k=>r[k]))]
      .map(row=>row.join(',')).join('\n')+'\n');
  }
}
if(require.main===module&&process.argv[2]==='score')score();
module.exports={grades,result,titleStats,signTest,study};
