'use strict';
const {fs,path,read,root,hash,samples}=require('./common.cjs');
const {records}=require('./blind.cjs');
function aggregate(rows,labels) {
  const valid=new Set(['pass','missing','changed','unsupported','moved','unclear']);
  const data=[];
  for(const r of rows){
    const group=!r.language?'synthetic':Number(r.id.at(-1))<2?'development':'confirmation';
    const runs=records(r);
    const baseline=runs.find(x=>x.arm==='conversation');
    if(!baseline)throw Error('Missing control '+r.id);
    for(const x of runs){
      const ratings=x.probes.map(p=>labels[p.id]);
      if(!ratings.every(v=>valid.has(v)))throw Error('Missing or invalid grade for '+r.id);
      const {result}=read('runs/'+r.id+'-'+x.arm);
      const passed=ratings.filter(v=>v==='pass').length;
      data.push({group,id:r.id,language:r.targetLang,sourceHash:hash(r.subtitle),arm:x.arm,
        probes:ratings.join('|'),passed,unclear:ratings.filter(v=>v==='unclear').length,
        changed:x.cues.filter((s,i)=>s!==baseline.cues[i]).length,
        ...x.scores,warnings:x.warnings,fallback:result.fallback??0,
        batches:result.batches?.length??0,requests:x.calls,translationMs:result.ms});
    }
  }
  return data;
}
function summarize(data) {
  for(const group of new Set(data.map(d=>d.group))){
    const rows=data.filter(x=>x.group===group);
    console.log(group,'n,pass,unclear,changed,fast,long,warn,fallback,batches,requests,win,tie,loss');
    for(const arm of new Set(rows.map(r=>r.arm))){
      const a=rows.filter(x=>x.arm===arm);
      const diff=a.map(x=>Math.sign(x.passed-rows.find(y=>y.id===x.id&&y.arm==='conversation').passed));
      const sum=k=>a.reduce((s,r)=>s+r[k],0);
      console.log(arm,[a.length,...['passed','unclear','changed','fast','long','warnings','fallback','batches','requests'].map(sum),
        ...[1,0,-1].map(x=>diff.filter(y=>y===x).length)].join(','));
    }
  }
}
function completedTable(data,rows) {
  const {arms}=require('./translate.cjs');
  const {variants}=require('./projects.cjs');
  if(rows.length!==12)throw Error('Expected four synthetic and eight embedded passages');
  const output=[];
  for(const r of rows){
    const confirm=r.language&&Number(r.id.at(-1))>=2;
    const initial=confirm?['conversation','every','repeat','repeatNumbered']:Object.keys(arms).filter(name=>
      (!arms[name].audio||r.language)&&(arms[name].config?.reasoning!=='low'||['Ren0','Rja0'].includes(r.id)));
    const plan=[...initial,'around','faithful',...variants];
    for(const arm of plan){
      const result=data.find(x=>x.id===r.id&&x.arm===arm);
      const failure=fs.existsSync(path.join(root,'runs/failed-'+r.id+'-'+arm+'.json'));
      if(Boolean(result)===failure)throw Error('Missing or conflicting outcome '+r.id+' '+arm);
      if(result)output.push({...result,status:'complete'});
      else {
        const {group,id,language,sourceHash}=data.find(x=>x.id===r.id);
        output.push({group,id,language,sourceHash,arm,status:'failed'});
      }
    }
  }
  if(output.filter(x=>x.status==='complete').length!==data.length)throw Error('Unexpected arm');
  return output;
}
if(require.main===module){
  const labels=read('grades');
  const data=aggregate(samples().filter(r=>fs.existsSync(path.join(root,'runs/'+r.id+'-conversation.json'))),labels);
  summarize(data);
  if(process.argv.includes('--csv')){
    const table=completedTable(data,samples());
    const fields=Object.keys(table[0]);
    const csv=[fields,...table.map(x=>fields.map(key=>x[key]??''))].map(row=>row.join(',')).join('\n');
    fs.writeFileSync(path.join(__dirname,'../results.csv'),csv+'\n');
  }
}
module.exports={aggregate,summarize};
