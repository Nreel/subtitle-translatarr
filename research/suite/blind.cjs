'use strict';
const {fs,path,read,root,hash,samples,sub} = require('./common.cjs');
const synthetic = require('../datasets/dialogue.json');
function keys(r) {
  if (!r.language) return synthetic.find(x=>x.id===r.id).facts.map(([n,fact])=>[n>5?n-1:n,fact]);
  return read('inputs/facts')[r.id];
}
function records(r){
  const facts=keys(r);
  if(facts.length!==4||new Set(facts.map(([n])=>n)).size!==4)throw Error('Need four independent cue labels per passage');
  const list=fs.readdirSync(path.join(root,'runs')).filter(f=>f.startsWith(r.id+'-')&&f.endsWith('.json'));
  return list.map(f=>{
    const arm=f.slice(r.id.length+1,-5);
    const {result,scores,stats}=read('runs/'+r.id+'-'+arm);
    const cues=sub.fromUnits(r.subtitle,result.output).events.map(e=>e.lines.join(' ').replace(/\s+/gu,' ').trim());
    const probes=facts.map(([n,fact])=>{
      const text=cues[n-1];
      if(!text) throw Error('Missing cue');
      return {id:hash([r.id,n,text]).slice(0,12),n,text,fact};
    });
    return {arm,scores,cues,probes,calls:stats.length,warnings:result.warnings};
  });
}
function blind(rows) {
  for(const r of rows){
    const all=records(r), seen=new Map();
    for(const {probes} of all)for(const p of probes)seen.set(p.id,p);
    console.log(r.id);
    for(const [n,fact] of keys(r)){
      console.log(n,fact);
      for(const {id,text} of [...seen.values()].filter(p=>p.n===n).sort((a,b)=>a.id.localeCompare(b.id)))
        console.log(id,text);
    }
  }
}
if(require.main===module)blind(samples().filter(r=>process.argv.slice(2).includes(r.id)));
module.exports={keys,records,blind};
