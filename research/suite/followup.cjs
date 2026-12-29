'use strict';
const {read,sub}=require('./common.cjs');
const {series}=require('./controls.cjs');
const {select}=require('./prepare.cjs');
const {ask,compare}=require('../../bench/factual-review');
const {check}=require('../../bench/detail-review');
const {boundaryComparison,boundaryControls}=require('../../bench/replies');
const {sample,reconcile}=require('../../bench/speech-conflicts');
const quotes=require('../../bench/quoted-dialogue');
const languages=['RU','FR'];
const probes=read('inputs/mutations');
async function main(){
  await series('boundary',boundaryControls(),async(c,r)=>{
    const out={};
    for(const {name,request} of boundaryComparison(r)){
      const {reply}=await c.askBatch({...request,languageName:'Russian',sourceName:'English',
        temperature:1,maxTokens:768,signal:AbortSignal.timeout(90000)});
      out[name]=JSON.parse(reply.content)[name==='together'?2:1];
    }
    return out;
  });
  await series('quotes',languages.flatMap(targetLang=>[false,true].map(change=>({targetLang,change}))),async(c,{targetLang,change})=>{
    const texts=quotes.controls.flatMap(t=>change?quotes.typographic(t.split('\n')):t.split('\n'));
    const result=[];
    for(let i=0;i<texts.length;i+=4) result.push(...(await c.translate({texts:texts.slice(i,i+4),
      sourceLang:'EN',sourceName:'English',targetLang,targetName:targetLang==='RU'?'Russian':'French'})).texts);
    return result;
  });
  await series('disagree',languages.flatMap(lang=>[0,1].flatMap(v=>[false,true].map(rev=>sample(v,rev,lang)))),async(c,{request})=>{
    const first=(await c.translate(request)).texts;
    const chat=c.chat.bind(c);
    c.chat=(messages,options)=>chat(reconcile(messages),options);
    try{return [first,(await c.translate(request)).texts]}finally{c.chat=chat}
  });
  const rows=probes.flatMap(([id,i,word,wrong,question])=>{
    const {targetLang:lang,subtitle}=select('dev').find(r=>r.id===id);
    const draft=sub.fromUnits(subtitle,read('runs/'+id+'-conversation').result.output).events[i].lines.join(' ');
    if(!word||!draft.includes(word))throw Error('Check mutation '+id+' '+i);
    const source=subtitle.events[i].lines.join(' ');
    return [false,true].map(bad=>({source,lang,draft:bad?draft.replace(word,wrong):draft,question,bad}));
  });
  await series('embedded',rows,async(c,r)=>({bad:r.bad,direct:await check(c,r,false),
    question:compare(await ask(c,r.source,r.question),await ask(c,r.draft,r.question))}));
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1});
