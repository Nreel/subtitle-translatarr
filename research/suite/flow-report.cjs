'use strict';
const {fs,path,root,sub,hash,read}=require('./common.cjs');
const {rows,file}=require('./flow.cjs');
function packets(r){
  const results=[];
  for(const view of r.sheet?['none','matched','other']:['none']){
    const modes=view==='none'?['app','cue','sentence','paragraph']:['sentence','paragraph'];
    for(const mode of modes){
      const key=file(r,mode,view);
      if(!fs.existsSync(path.join(root,key+'.json')))continue;
      const {log,stages,failure,ms}=read(key);
      for(let round=0;round<(mode==='app'?1:3);round++){
        const stage=stages[round];
        const error=failure||stage.failure;
        const cues=error?null:sub.fromUnits(r.subtitle,stage.output).events.map(e=>e.lines.join(' ').replace(/\s+/g,' ').trim());
        const id=cues?hash([r.id,cues]).slice(0,8):'';
        const bad=log.filter(x=>!x.ok&&(!round?x.kind==='draft':x.kind.endsWith(String(round)))).length;
        const calls=log.filter(x=>round===0?x.kind==='draft':x.kind.endsWith(String(round)));
        const stageMs=mode==='app'?ms:calls.length?calls.reduce((s,x)=>s+x.ms,0):undefined;
        results.push({passage:r.id,lang:r.targetLang,mode,view,round,id,cues,stageMs,runMs:round===0?ms:undefined,bad,
          flagged:stage?.flagged?.length??0,patched:Number(!!stage?.patched),fast:stage?.fast,long:stage?.long,error});
      }
    }
  }
  return results;
}
function blind(r){
  console.log(r.id,r.subtitle.events.map(e=>e.lines.join(' ')).join(' | '));
  const seen=new Map();
  for(const x of packets(r))if(x.id)seen.set(x.id,x.cues.join(' | '));
  for(const [id,target] of [...seen.entries()].sort())console.log(id,target);
}
function summarize(){
  const ratings=read('flow-labels');
  const all=rows().flatMap(packets);
  if(all.length!==216)throw Error('Incomplete study '+all.length);
  for(const x of all){
    if(!x.id)continue;
    const grade=ratings[x.id];
    if(!grade||!/^([1-6]*):([1-5]*)$/.test(grade))throw Error('Missing grade '+x.id);
    [x.major,x.moved]=grade.split(':');
  }
  const families=Map.groupBy(all,x=>[x.passage[0],x.mode,x.view,x.round].join(' '));
  console.log('set mode view round | usable major moved fast long invalid flags patch changes fixed new wins ties losses');
  for(const [key,items] of families){
    const usable=items.filter(x=>x.id);
    const sum=field=>items.reduce((s,x)=>s+(x[field]||0),0);
    let changed=0,fixed=0,created=0,win=0,tie=0,loss=0;
    for(const x of usable){
      const before=all.find(y=>y.passage===x.passage&&y.mode===x.mode&&y.view===x.view&&y.round===0);
      if(before.id){
        changed+=Number(before.id!==x.id);
        fixed+=[...before.major].filter(n=>!x.major.includes(n)).length;
        created+=[...x.major].filter(n=>!before.major.includes(n)).length;
      }
      const control=all.find(y=>y.passage===x.passage&&y.mode===(x.view==='none'?'app':x.mode)&&
        y.view==='none'&&y.round===(x.view==='none'?0:x.round));
      if(!control.id)continue;
      const d=x.major.length-control.major.length;
      if(d<0)win++;else if(d===0)tie++;else loss++;
    }
    console.log(key,'|',usable.length,...['major','moved'].map(k=>usable.reduce((s,x)=>s+x[k].length,0)),
      ...['fast','long','bad','flagged','patched'].map(sum),changed,fixed,created,win,tie,loss);
  }
  if(process.argv.includes('--csv')){
    const fields=['passage','lang','mode','view','round','id','major','moved','fast','long','bad','flagged','patched','error','stageMs','runMs'];
    const csv=[fields,...all.map(x=>fields.map(k=>x[k]??''))].map(x=>x.join(',')).join('\n');
    fs.writeFileSync(path.join(__dirname,'../flow.csv'),csv+'\n');
  }
}
if(process.argv[2]==='blind')rows().filter(r=>process.argv.slice(3).includes(r.id)).forEach(blind);
if(process.argv[2]==='score')summarize();
