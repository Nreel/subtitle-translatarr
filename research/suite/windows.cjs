'use strict';
const {fs,path,root,sub,read,write,hash}=require('./common.cjs');
const {cfg,save,load,exists}=require('./roles.cjs');
const {measure}=require('../../bench/continuity');
const {metrics}=require('./translate.cjs');
const {compare}=require('./role-report.cjs');
const {titleStats}=require('./holdout.cjs');
const {blindItems}=require('./judge.cjs');
const {labelItems}=require('./reverse.cjs');

const input='inputs/windows',lock=input+'-lock';
const file=n=>fs.existsSync(path.join(root,n+'.json'));
const text=e=>e.lines.join(' ');
const langs=i=>i%2?['FR','RU']:['RU','FR'];
const arms={p0f0:[0,0],p2f0:[2,0],p4f0:[4,0],p0f2:[0,2],p0f4:[0,4],
  p2f2:[2,2],p4f4:[4,4],gap3:[4,4,3],gap6:[4,4,6]};
function split(id,events){
  return {id,prior:events.slice(0,4),subtitle:{format:'srt',events:events.slice(4,-4)},later:events.slice(-4)};
}
const real=()=>read(input).rows.map(r=>split('H'+String(r.title).padStart(2,'0'),r.events));
function controls(){
  return require('../datasets/windows.json').flatMap(([target,a,b,x,y],i)=>[0,1].flatMap(j=>{
    const before=(j+Math.floor(i/2))%2===0,distance=i%2?3:1;
    const lines=['I see.','Is that so?','Yes.','What happened?',target,'Are you sure?','Yes.','I see.','All right.'];
    lines[4-distance]=before?[a,b][j]:[b,a][j];
    lines[4+distance]=before?[b,a][j]:[a,b][j];
    return ['cut8','cut4','pause8'].map((scenario,k)=>{
      const longBefore=before===(scenario==='pause8'),gap=scenario==='cut4'?4:8;
      const events=lines.map((s,n)=>{
        // Fix the target timestamp even as the adjacent gaps change.
        const offset=n<4&&longBefore?1-gap:n>4&&!longBefore?gap-1:0;
        const start=(30+4*(n-4)+offset)*1e6;
        return {start,end:start+3e6,lines:[s]};
      });
      return {...split('C'+(i+1)+'ab'[j]+k,events),scenario,side:before?'prior':'later',
        distance,facts:{1:[x,y][j]}};
    });
  }));
}
function gaps(r){
  const e=[...r.prior,...r.subtitle.events,...r.later];
  return e.flatMap((v,i)=>i&&v.start-e[i-1].end>3e6?[i]:[]);
}
function freeze(data){
  const rows=real();
  if(Object.keys(data).length!==rows.length)throw Error('Passage count');
  for(const r of rows){
    const {facts,cuts}=data[r.id];
    if(Object.keys(facts).join('')!=='1234'||Object.values(facts).some(s=>!s.trim())||
      !/^[CSU]*$/.test(cuts)||cuts.length!==gaps(r).length)throw Error('Check annotations '+r.id);
  }
  const frozen={digest:hash([rows,controls(),arms]),data};
  write(lock,frozen);
  console.log(hash(frozen));
}
function passages(){
  const rows=real(),control=controls(),frozen=read(lock);
  if(frozen.digest!==hash([rows,control,arms]))throw Error('Stale sources');
  return [...rows.map(r=>({...r,...frozen.data[r.id]})),...control];
}
function select(r,arm){
  const [p,f,limit=Infinity]=arm==='known'?(r.side==='prior'?[4,0]:[0,4]):arms[arm];
  const {events}=r.subtitle,earlier=[],later=[];
  let edge=events[0].start;
  for(const e of r.prior.slice().reverse().slice(0,p)){
    if(edge-e.end>limit*1e6)break;
    earlier.unshift(text(e));
    edge=e.start;
  }
  edge=events.at(-1).end;
  for(const e of r.later.slice(0,f)){
    if(e.start-edge>limit*1e6)break;
    later.push(text(e));
    edge=e.end;
  }
  return {earlier,later};
}
function plan(r,targetLang,arm){
  const ctx=select(r,arm),row={subtitle:r.subtitle,targetLang};
  const suffix=ctx.earlier.length+ctx.later.length?
    '\nRead-only English dialogue before and after the target lines follows in chronological order. Use it only to resolve meaning. Never translate this context, add its information or change line placement.\n'+JSON.stringify(ctx):'';
  const name='windows/'+hash([row,suffix]).slice(0,24);
  return {name,row,suffix,ctx};
}
const conditions=r=>Object.keys(arms).concat(r.scenario?['known']:[]);
async function run(){
  for(const [i,r] of passages().entries())for(const [j,lang] of langs(i).entries()){
    const list=conditions(r);
    for(let k=0;k<list.length;k++){
      const {name,row,suffix}=plan(r,lang,list[(i*2+j+k)%list.length]);
      const transformMessages=messages=>messages.map(m=>m.role==='system'?{...m,content:m.content+suffix}:m);
      await save(name,'G',[row,suffix],async record=>{
        const res=await measure({...row,observeRequest:record,transformMessages},'system',cfg('G'));
        return {...res,...metrics(row.subtitle,res.output)};
      });
    }
  }
}
module.exports={select,plan,controls,conditions,gaps,split};
if(require.main===module){
  const cmd=process.argv[2];
  if(cmd==='sources')for(const r of real()){
    const all=[...r.prior,...r.subtitle.events,...r.later];
    console.log(r.id,all.map((e,i)=>(gaps(r).includes(i)?' ['+((e.start-all[i-1].end)/1e6).toFixed(2)+'s] ':'')+
      (i>=4&&i<8?'*'+(i-3)+' ':'')+text(e)).join(' | '));
  }
  if(cmd==='freeze')freeze(JSON.parse(fs.readFileSync(0,'utf8').replace(/^\uFEFF/,'')));
  if(cmd==='run')run().catch(e=>{console.error(e.message.slice(0,200));process.exitCode=1});
}

const gradeFile=id=>'windows-grades/'+id;
function bundle(r,lang){
  const id=r.id+lang,variants={};
  for(const arm of conditions(r)){
    const {name,ctx}=plan(r,lang,arm);
    if(!exists(name))return;
    const draft=load(name);
    const lines=sub.fromUnits(r.subtitle,draft.output).events.map(e=>e.lines.join(' / '));
    variants[arm]={name,ctx,draft,lines};
  }
  const items=blindItems({...r,id},Object.values(variants).map(v=>v.lines));
  return {id,items,variants,lock:hash([items,r])};
}
function inspect(cmd,args){
  const todo=new Map(args.map(a=>a.split('=')));
  let count=0;
  const sameText=new Map();
  for(const [i,r] of passages().entries())for(const lang of langs(i)){
    const id=r.id+lang,group=r.id.slice(0,-1)+lang;
    if(r.scenario&&cmd==='blind'&&!args.length&&!r.id.endsWith('0'))continue;
    if(r.scenario&&cmd==='rate'&&sameText.has(group)){
      const b=bundle(r,lang),prior=sameText.get(group);
      if(!b)throw Error('Wait for all timing variants');
      const codes=b.items[0].options.map(o=>prior.get(o.text));
      if(codes.some(x=>!x))throw Error('Unseen rendering');
      todo.set(id,codes.map(c=>c[0]).join('')+'/'+codes.map(c=>c[1]).join(''));
    }
    if(args.length?!todo.has(id):file(gradeFile(id)))continue;
    const b=bundle(r,lang);
    if(!b)continue;
    if(cmd==='blind'){
      if(!args.length&&count++>=8)return;
      console.log(id,r.prior.map(text).join(' / '),' >>> ',r.later.map(text).join(' / '));
      b.items.forEach(({source,options},i)=>console.log(i+1,'['+r.facts[i+1]+']',source,...options.map(o=>'| '+o.text)));
    }else{
      const grade=labelItems(b.items,r.facts,...todo.get(id).split('/'));
      if(r.scenario&&r.id.endsWith('0'))sameText.set(group,new Map(b.items[0].options.map(o=>
        [o.text,[grade.ratings[o.key],grade.checks[o.key]]])));
      write(gradeFile(id),{...grade,lock:b.lock});
      todo.delete(id);
    }
  }
  if(cmd==='rate'&&todo.size)throw Error('Not ready '+[...todo.keys()]);
}
if(require.main===module&&['blind','rate'].includes(process.argv[2]))inspect(process.argv[2],process.argv.slice(3));


function score(r,lang){
  const b=bundle(r,lang);
  if(!b||!file(gradeFile(b.id)))throw Error('Incomplete '+r.id+lang);
  const g=read(gradeFile(b.id));
  if(g.lock!==b.lock||g.digest!==hash(b.items)||g.factsHash!==hash(r.facts))throw Error('Stale grade');
  function annotated({lines}){
    const keys=lines.map((s,i)=>hash([b.id,i,s]));
    const grades=keys.map(k=>Number(g.ratings[k])),facts=keys.map(k=>g.checks[k]).join('');
    if(grades.some(n=>![0,1,2].includes(n))||facts.length!==grades.length)throw Error('Missing label');
    return {lines,grades,facts};
  }
  return Object.entries(b.variants).map(([arm,v])=>{
    const {name,draft,ctx}=v;
    const ref=arm.startsWith('gap')||arm==='known'?'p4f4':'p0f4';
    const base=annotated(b.variants[ref]),{lines,grades,facts}=annotated(v);
    if(!draft.stats.length||draft.stats.some(s=>s.effort!=='none'))throw Error('Unexpected decoding');
    const {major,minor,changed,fixed,added,cleanDamage}=compare(base.grades,grades,base.lines,lines);
    return {sample:r.scenario??'embedded',id:r.id,lang,arm,ref,
      prior:ctx.earlier.length,later:ctx.later.length,contextChanged:Number(name!==b.variants[ref].name),
      side:r.side??'',distance:r.distance??'',gaps:gaps(r).join('|'),cuts:r.cuts??'',
      passed:[...facts].filter(x=>x==='P').length,facts,grades:'g'+grades.join(''),
      changed,fixed,added,cleanDamage,major,minor,...metrics(r.subtitle,draft.output),
      request:name.slice(8),calls:draft.stats.length,warnings:draft.warnings,ms:draft.ms};
  });
}
function report(rows){
  const unique=new Map(rows.map(r=>[r.request,r]));
  const sum=(group,k)=>group.reduce((n,r)=>n+r[k],0);
  console.log('unique',unique.size,'ms',sum([...unique.values()],'ms'));
  for(const [sample,group] of Map.groupBy(rows,r=>r.sample)){
    const ref=new Map(group.map(r=>[r.id+r.lang+r.arm,r]));
    for(const [arm,rs] of Map.groupBy(group,r=>r.arm)){
      const pairs=rs.map(r=>({title:r.id.slice(0,sample==='embedded'?3:2),fixed:r.passed,added:ref.get(r.id+r.lang+r.ref).passed}));
      const counts=['RU','FR'].map(l=>sum(rs.filter(r=>r.lang===l),'passed'));
      const totals=['passed','contextChanged','changed','major','minor','fixed','added','cleanDamage','fast','long','ms'].map(k=>sum(rs,k));
      console.log(sample,arm,...counts,...totals,titleStats(pairs));
    }
  }
}
if(require.main===module&&process.argv[2]==='score'){
  const rows=passages().flatMap((r,i)=>langs(i).flatMap(l=>score(r,l)));
  report(rows);
  if(process.argv.includes('--csv')){
    const fields=Object.keys(rows[0]);
    fs.writeFileSync(path.join(__dirname,'../windows.csv'),[fields,...rows.map(r=>fields.map(k=>r[k]))]
      .map(row=>row.join(',')).join('\n')+'\n');
  }
}
