'use strict';
const {series}=require('./controls.cjs');
const {edit}=require('./projects.cjs');
const {cases}=require('../../bench/factual-review');
const {hash}=require('./common.cjs');
// The valid paraphrase and damaged draft never appear in the same prompt.
function challenges(){
  return ['RU','FR'].flatMap(targetLang=>[0,1].map(round=>{
    const rows=cases(targetLang).filter(r=>r.index<8&&Number(r.incorrect)===(round+r.index)%2);
    const events=rows.map(({source},i)=>({start:i*3e6,end:(i+1)*3e6,lines:[source]}));
    return {targetLang,subtitle:{format:'srt',events},draft:rows.map(r=>r.draft),rows};
  }));
}
const editors=['generic','suggest','editor','neighbor','spans','numbered'];
async function main(){
  for(const arm of editors)await series('check-'+arm,challenges(),(client,r)=>edit(client,r,arm,r.draft));
}
function variants(){
  const {read}=require('./common.cjs');
  const output=new Map();
  for(const arm of editors){
    const results=read('runs/check-'+arm).results;
    challenges().forEach(({rows,targetLang},j)=>rows.forEach((r,i)=>{
      const target=results[j].output[i];
      const id=hash([targetLang,r.index,target]).slice(0,12);
      output.set(id,{id,source:r.source,target,original:target===r.draft});
    }));
  }
  return [...output.values()].sort((a,b)=>a.id.localeCompare(b.id));
}
if(require.main===module){
  if(process.argv.includes('--blind')) for(const r of variants())console.log(r.id,r.source,r.target);
  else main().catch(e=>{console.error(e.stack);process.exitCode=1});
}
module.exports={editors,challenges,variants};
