'use strict';
const {execFileSync}=require('node:child_process');
const {fs,path,root,read,write,sub,hash,samples}=require('./common.cjs');
const {cfg,save,reviewOne,load,exists}=require('./roles.cjs');
const {study,titleStats,result}=require('./holdout.cjs');
const {measure}=require('../../bench/continuity');
const {metrics}=require('./translate.cjs');
const input='inputs/judge';
const recorded=name=>fs.existsSync(path.join(root,name+'.json'));
function fingerprints(events){
  const lines=events.map(e=>e.lines.join(' ').toLowerCase().replace(/[^\p{L}\p{N}]/gu,''));
  return [...events.map(e=>hash([e.start,e.end,e.lines])),...lines.slice(2).map((_,i)=>hash(lines.slice(i,i+3)))];
}
function collect(host,mode){
  const windows=mode==='windows',outside=mode==='outside',lookahead=mode==='lookahead',early=mode==='earlier'||lookahead||windows;
  const destination=windows?'inputs/windows':lookahead?'inputs/lookahead':early?'inputs/sense':outside?'inputs/independent':input;
  if(!/^[a-z0-9][a-z0-9.-]*$/i.test(host||'')||recorded(destination))throw Error('Expected SSH host and fresh input');
  const old=read('inputs/holdout').rows;
  const followup=Object.fromEntries(old.map(r=>[r.titleHash,r.events.at(-1).end]));
  const earlier=Object.fromEntries(old.map(r=>[r.titleHash,windows?850:lookahead?275:Math.min(540,r.events[0].start/1e6-30)]));
  const params=early?{earlier,lookahead}:outside?{outside:Object.keys(followup)}:{followup};
  if(windows){
    const prior=[...old,...[input,'inputs/sense','inputs/lookahead'].flatMap(n=>read(n).rows)];
    params.windows=Object.fromEntries(old.map(({titleHash},i)=>[titleHash,{
      edge:i%2?8:4,blocked:prior.filter(r=>r.titleHash===titleHash).map(r=>[r.events[0].start,r.events.at(-1).end])
    }]));
  }
  const result=execFileSync('ssh',['-T',host,"docker exec -i subtitle-translatarr node - '"+JSON.stringify(params)+"'"],{
    input:fs.readFileSync(path.join(__dirname,'holdout-sample.cjs')),timeout:1200000,encoding:'utf8',maxBuffer:5e6});
  const candidates=result.trim().split('\n').map(s=>JSON.parse(s));
  const summary=candidates.pop();
  console.log(summary,'selected',candidates.length);
  if(!candidates.length||candidates.length!==summary.counts.eligible||new Set(candidates.map(r=>r.titleHash)).size!==candidates.length)throw Error('Check sample');
  const used=new Set();
  for(const r of samples().filter(r=>r.language)){
    const a=read('inputs/'+r.id);
    for(const k of fingerprints(sub.parse(a.text,a.format).events))used.add(k);
  }
  for(const r of [...read('inputs/audit'),...read('inputs/frames'),...old])for(const k of fingerprints(r.events))used.add(k);
  if(outside||early)for(const r of read(input).rows)for(const k of fingerprints(r.events))used.add(k);
  if(early)for(const r of read('inputs/independent').rows)for(const k of fingerprints(r.events))used.add(k);
  if(lookahead||windows)for(const r of read('inputs/sense').rows)for(const k of fingerprints(r.events))used.add(k);
  if(windows)for(const r of read('inputs/lookahead').rows)for(const k of fingerprints(r.events))used.add(k);
  const rows=candidates.filter(r=>{
    const valid=early?earlier[r.titleHash]&&r.events[0].start>=(windows?410:lookahead?75:300)*1e6&&r.events.at(-1).end<=earlier[r.titleHash]*1e6:
      outside?!followup[r.titleHash]:followup[r.titleHash]&&r.events[0].start>=followup[r.titleHash]+60e6;
    if(r.events.length!==(windows?12:10)||!valid)throw Error('Invalid window');
    const k=fingerprints(r.events);
    if(k.some(x=>used.has(x)))return false;
    for(const x of k)used.add(x);
    r.title=outside?candidates.indexOf(r)+1:old.findIndex(o=>o.titleHash===r.titleHash)+1;
    return true;
  });
  console.log('fresh',rows.length);
  if(!rows.length)throw Error('No new material');
  if(lookahead||windows)summary.unique=rows.length;
  write(destination,{summary,rows:early&&!windows?rows.slice(0,lookahead?16:12):rows});
}
if(require.main===module&&['collect','outside','earlier','lookahead','windows'].includes(process.argv[2]))collect(process.argv[3],process.argv[2]);

const prompts={
  control:'',
  facts:'Before deciding, silently compare the facts in each version separately. Identify participants, action, affected parties, scope, time and certainty. Check both directions for additions and omissions. Flag a mismatch only when the passage supports it.',
  reverse:'Before deciding, silently interpret the draft as a native viewer would and restate its meaning in plain English. Compare that reading with the original in context, including idioms and implied intent. Flag a difference only if it materially changes what the viewer understands.'
};
const arms=Object.keys(prompts);
function freshRows(){
  return read(input).rows.flatMap(({title,events},i)=>(i%2?['FR','RU']:['RU','FR']).map(targetLang=>({
    id:'D'+String(title).padStart(2,'0')+targetLang,targetLang,subtitle:{format:'srt',events}
  })));
}
function diagnostic(){
  const misses=study().filter(r=>read('holdout-grades/'+r.id).labels.some(s=>s==='22'));
  if(misses.length!==8)throw Error('Check original misses');
  return misses;
}
const old=r=>r.id.startsWith('B');
const prefix=(r,a)=>old(r)&&(!a||a==='control')?'holdout/'+r.id+'-':'judge2/'+r.id+'-'+(a?a+'-':'');
async function run(group){
  for(const [i,r] of group.entries()){
    const key=prefix(r)+'draft';
    if(!old(r))await save(key,'G',[r,'system'],async record=>{
      const result=await measure({...r,observeRequest:record},'system',cfg('G'));
      return {...result,...metrics(r.subtitle,result.output)};
    });
    const row={...r,output:load(key).output};
    for(let k=0;k<arms.length;k++){
      const a=arms[(k+i)%arms.length],p=prefix(r,a);
      if(old(r)&&a==='control')continue;
      await reviewOne(p+'judge','T',row,'judge',null,prompts[a]);
      const {issues}=load(p+'judge');
      if(Object.keys(issues).length)await reviewOne(p+'fix','T',row,'fix',issues);
    }
  }
}
async function experiment(){
  await run(diagnostic());
  for(let i=0;!recorded(input)&&i<120;i++)await new Promise(resolve=>setTimeout(resolve,5000));
  await run(freshRows());
}
if(require.main===module&&process.argv[2]==='run')experiment().catch(e=>{console.error(e.message.slice(0,250));process.exitCode=1});

const gradeFile=r=>'judge-grades/'+r.id;
function packet(r){
  const name=prefix(r)+'draft';
  if(!exists(name))return;
  const draft=load(name),render=o=>sub.fromUnits(r.subtitle,o).events.map(e=>e.lines.join(' / '));
  const before=render(draft.output),variants={};
  for(const a of arms){
    const p=prefix(r,a);
    if(!exists(p+'judge'))return;
    const judge=load(p+'judge'),flags=Object.keys(judge.issues).map(Number);
    if(flags.length&&!exists(p+'fix'))return;
    const fix=flags.length?load(p+'fix'):null;
    variants[a]={before,after:fix?render(fix.output):before,draft,judge,flags,fix};
  }
  const prior={};
  if(old(r)){
    const {labels,digest}=read('holdout-grades/'+r.id);
    const side=read('inputs/holdout-order')[r.id];
    const items=r.subtitle.events.map((e,i)=>{
      const pair=[before[i],variants.control.after[i]];
      pair.forEach((s,j)=>prior[hash([r.id,i,s])]=labels[i][j^side]);
      return [e.lines.join(' / '),...(side?pair.reverse():pair)];
    });
    if(hash(items)!==digest)throw Error('Stale control');
  }
  const items=blindItems(r,[before,...arms.map(a=>variants[a].after)],prior);
  return {items,variants,prior};
}
function blindItems(r,versions,prior={}){
  return r.subtitle.events.map((e,i)=>{
    const options=[...new Set(versions.map(x=>x[i]))]
      .map(text=>({text,key:hash([r.id,i,text])})).filter(o=>!Object.hasOwn(prior,o.key))
      .sort((a,b)=>a.key.localeCompare(b.key));
    return {source:e.lines.join(' / '),options};
  });
}
function rate(items,labels){
  const groups=items.filter(row=>row.options.length);
  const codes=labels?labels.split(','):[];
  if(codes.length!==groups.length)throw Error('Check cue count '+groups.length);
  const ratings={};
  for(const [i,{options}] of groups.entries()){
    if(!/^[012]+$/.test(codes[i])||codes[i].length!==options.length)throw Error('Check group '+(i+1));
    options.forEach(({key},j)=>ratings[key]=codes[i][j]);
  }
  return {digest:hash(items),ratings};
}
function inspect(cmd,args){
  for(const r of diagnostic().concat(recorded(input)?freshRows():[])){
    const arg=args.find(x=>x.split('=')[0]===r.id);
    if(args.length&&!arg||!arg&&recorded(gradeFile(r)))continue;
    const pkt=packet(r);
    if(!pkt)continue;
    const {items}=pkt;
    if(!items.some(x=>x.options.length)){
      if(!recorded(gradeFile(r)))write(gradeFile(r),rate(items,''));
      continue;
    }
    if(cmd==='blind'){
      console.log(r.id);
      items.forEach(({source,options},i)=>console.log(i+1,source,...options.map(o=>'| '+o.text)));
    }else if(arg)write(gradeFile(r),rate(items,arg.split('=')[1]));
  }
}
// Post-run audit only. Preserve all flags and time charged by the original decoder.
function echoes(r,v){
  const events=sub.fromUnits(r.subtitle,v.draft.output).events;
  return v.flags.filter(k=>v.judge.issues[k]===events[k-1].lines.join(' '));
}
function scores(r){
  const {variants,items,prior}=packet(r);
  const {digest,ratings}=read(gradeFile(r));
  if(digest!==hash(items))throw Error('Stale grades '+r.id);
  const lookup={...prior,...ratings};
  return arms.map(a=>{
    const v=variants[a];
    const labels=v.before.map((s,i)=>[s,v.after[i]].map(t=>{
      const digit=lookup[hash([r.id,i,t])];
      if(!['0','1','2'].includes(digit))throw Error('Missing grade');
      return digit;
    }).join(''));
    const echoed=echoes(r,v);
    return {sample:old(r)?'diagnostic':'fresh',arm:a,...result(r,{...v,side:0,items},{digest,labels}),
      echoed:echoed.join('|'),echoCount:echoed.length,cleanEcho:echoed.filter(k=>labels[k-1][0]==='0').length};
  });
}
function summarize(all,sample,lang){
  const rows=all.filter(r=>r.sample===sample&&(lang==='both'||r.language===lang));
  const controls=rows.filter(r=>r.arm==='control');
  for(const a of arms){
    const group=rows.filter(r=>r.arm===a);
    const totals=Object.fromEntries(Object.keys(group[0]).filter(k=>typeof group[0][k]==='number')
      .map(k=>[k,group.reduce((n,r)=>n+r[k],0)]));
    const vs=group.map((r,i)=>({title:r.title,fixed:controls[i].major,added:r.major}));
    console.log(sample,lang,a,JSON.stringify(totals),titleStats(a==='control'?group:vs));
  }
}
if(require.main===module){
  const [cmd,...args]=process.argv.slice(2);
  if(['blind','rate'].includes(cmd))inspect(cmd,args);
  if(cmd==='score'||cmd==='diagnostic'){
    const all=diagnostic().concat(cmd==='score'?freshRows():[]).flatMap(scores);
    summarize(all,'diagnostic','both');
    if(cmd==='score'){
      for(const lang of ['both','RU','FR'])summarize(all,'fresh',lang);
      if(args.includes('--csv')){
        const fields=Object.keys(all[0]);
        fs.writeFileSync(path.join(__dirname,'../judges.csv'),[fields,...all.map(r=>fields.map(k=>r[k]))]
          .map(row=>row.join(',')).join('\n')+'\n');
      }
    }
  }
}
module.exports={blindItems,rate,prompts,fingerprints,echoes,freshRows,packet};
