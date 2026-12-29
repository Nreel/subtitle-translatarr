'use strict';
// Select the shortest development track before viewing the episode results.
const {sub,read,write,root,fs,path,base,buildClient,ready}=require('./common.cjs');
const {select}=require('./prepare.cjs');
const {measure}=require('../../bench/continuity');
const {observe}=require('../../bench/thinking-audio');
const {tail,historyTrial}=require('../../bench/context-size');
const {starts,inspect,overlap}=require('../../bench/placement-audit');
async function main() {
  const choices=select('dev').filter(r=>r.language).map(r=>{
    const {text,format}=read('inputs/'+r.id);
    return {...r,subtitle:sub.parse(text,format)};
  }).sort((a,b)=>a.subtitle.events.length-b.subtitle.events.length);
  const {id,subtitle,targetLang}=choices[0];
  const {profile}=read('inputs/'+id+'-profile');
  const cfg={...base,seed:1701};
  const exists=name=>fs.existsSync(path.join(root,'runs/'+name+'.json'));
  for(const mode of ['system','reset']){
    await ready();
    const file='episode-'+mode;
    if(exists(file))continue;
    const stats=[];
    const result=await measure({subtitle,targetLang,profile,observeRequest:x=>stats.push(x)},mode,cfg);
    write('runs/'+file,{id,result,stats});
    console.log(id,mode,result.cues,result.warnings,stats.length);
  }
  const {result}=read('runs/episode-reset');
  const sample=tail(subtitle,result.output);
  for(const n of [2,12,60]){
    const file='episode-tail'+n;
    if(!exists(file))write('runs/'+file,await historyTrial({...cfg,temperature:0},sample,targetLang,n));
  }
  const translated=sub.fromUnits(subtitle,result.output);
  const rows=subtitle.events.map((e,i)=>[e.lines.join(' '),translated.events[i].lines.join(' ')]);
  const records=[];
  for(const i of starts(rows.length)){
    const file='runs/window-'+i;
    if(!exists('window-'+i)){
      const stats=[];
      const c=buildClient(cfg);
      observe(c,x=>stats.push(x));
      const record=await inspect(c,rows,i);
      write(file,{record,stats});
    }
    records.push(read(file).record);
  }
  for(const status of ['same','invalid','rejected','accepted']){
    const items=records.filter(r=>r.status===status);
    console.log(status,items.length,items.filter(x=>x.changed&&overlap(records,x).agree).length);
  }
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1});
