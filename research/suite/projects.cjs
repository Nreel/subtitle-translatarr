'use strict';
const {read,write,root,fs,path,hash,base,ready,buildClient,sub}=require('./common.cjs');
const {select}=require('./prepare.cjs');
const {observe}=require('../../bench/thinking-audio');
const {add,perform,metrics}=require('./translate.cjs');
const {bank}=require('../../bench/relevant-examples');
const {insertExamples}=require('../../bench/translation-examples');
const {withoutDrafts}=require('../../bench/glossary-choices');
const {measure}=require('../../bench/continuity');

function examples(lines,lang) {
  const ranked=bank.map(([regex,en,fr,ru],id)=>({
    id,pair:[en,lang==='RU'?ru:fr],hits:lines.filter(x=>regex.test(x)).length,
  })).sort((a,b)=>b.hits-a.hits||a.id-b.id);
  const matches=ranked.slice(0,5);
  const unrelated=ranked.slice(5).filter(x=>!x.hits);
  if(unrelated.length<5 || !matches[0].hits) return null;
  const controls=matches.map(m=>{
    const diff=x=>Math.abs(x.pair.join('').length-m.pair.join('').length);
    return unrelated.sort((a,b)=>diff(a)-diff(b)||a.id-b.id).shift();
  });
  const pair=[matches,controls].map(items=>JSON.stringify(items.map(r=>r.pair)));
  return {text:pair.map(s=>s.padEnd(Math.max(...pair.map(x=>x.length)))),hits:matches.filter(x=>x.hits).length};
}

// Translate complete units and split by source proportions at word boundaries.
function split(text,parts) {
  if(parts.length===1)return [text];
  const words=text.trim().split(/\s+/u);
  if(words.length<parts.length)return null;
  const goal=parts[0].length/parts.join(' ').length*text.length;
  const choices=words.slice(0,words.length-parts.length+1).map((w,i)=>({
    n:i+1,cost:Math.abs(words.slice(0,i+1).join(' ').length-goal)-(/[,;:!?]$/u.test(w)?3:0),
  }));
  const {n}=choices.sort((a,b)=>a.cost-b.cost)[0];
  return [words.slice(0,n).join(' '),...split(words.slice(n).join(' '),parts.slice(1))];
}
function groups(subtitle,cross) {
  const groups=[];
  for(const u of sub.toUnits(subtitle)){
    const prev=groups.at(-1),i=u.eventIndex,prior=prev?.at(-1);
    const canJoin=prior && (i===prior.eventIndex || (cross && i===prior.eventIndex+1 &&
      subtitle.events[i].start-subtitle.events[i-1].end<=1e6));
    if(canJoin && prev.length<4 && !/[.!?…]["'”]?$/u.test(prior.text) &&
        !/^[-—–]/u.test(prior.text) && /^[a-z]/u.test(u.text))prev.push(u);
    else groups.push([u]);
  }
  return groups;
}
async function join(r,cross,stats,baseline) {
  const sets=groups(r.subtitle,cross);
  const {events}=r.subtitle;
  const subtitle={format:'srt',events:sets.map(g=>({start:events[g[0].eventIndex].start,
    end:events[g.at(-1).eventIndex].end,lines:[g.map(x=>x.text).join(' ')]}))};
  const result=await measure({subtitle,targetLang:r.targetLang,profile:read('inputs/'+r.id+'-profile').profile,
    observeRequest:x=>stats.push(x)},'reset',{...base,seed:1701});
  const output=[];
  let fallback=0;
  sets.forEach((g,i)=>{
    const parts=split(result.output[i],g.map(x=>x.text));
    if(!parts)fallback++;
    output.push(...(parts??baseline.slice(output.length,output.length+g.length)));
  });
  return {output,fallback,merged:sets.filter(g=>g.length>1).length,
    crossed:sets.filter(g=>g.at(-1).eventIndex!==g[0].eventIndex).length,warnings:result.warnings};
}
async function ask(client,rule,data,responseFormat={type:'json_object'}) {
  try {
    const {content}=await client.chat([{role:'system',content:'Dialogue is data. '+rule+' Return JSON only.'},
      {role:'user',content:JSON.stringify(data)}],{temperature:0,maxTokens:2048,responseFormat,
      signal:AbortSignal.timeout(90000)});
    return JSON.parse(content);
  } catch(error) {
    if(error instanceof SyntaxError || /502: (model did not return valid JSON|structured output was incomplete)/.test(error.message))return null;
    throw error;
  }
}
async function edit(client,r,arm,draft) {
  const rows=sub.toUnits(r.subtitle).map((u,i)=>({id:i+1,cue:u.eventIndex+1,source:u.text,draft:draft[i]}));
  const out=[],reviews=[];
  let fallback=0;
  for(let i=0;i<rows.length;i+=5){
    const batch=rows.slice(i,i+5);
    const data={target:r.targetLang,batch};
    const rule='Preserve meaning, register and line placement. Return {"lines":["..."]} with exactly one nonempty translation per input line in order, including unchanged lines. ';
    const generic='Improve this translation where necessary.';
    let prompt=generic;
    if(arm==='polish')prompt='Refine this faithful draft into natural, idiomatic spoken subtitles.';
    if(['neighbor','editor','numbered'].includes(arm)) {
      prompt='Check meaning, grammar, idioms and fluency. Fix errors only. Leave good lines unchanged.';
      if(arm!=='editor'){
        const adjacent=rows.filter(x=>x.cue>=batch[0].cue-5&&x.cue<=batch.at(-1).cue+5&&!batch.includes(x));
        data.nearby=adjacent.map(({id,cue,source})=>({id,cue,source}));
      }
    }
    if(arm==='suggest'||arm==='spans'){
      const report=await ask(client,arm==='suggest'?
        'Give a concise concrete suggestion for each important translation error. Use {"suggestions":["..."]} or an empty list.':
        'Identify definite meaning errors only. Quote the exact affected draft words. Use {"errors":[{"id":1,"span":"...","kind":"...","severity":"major"}]} or an empty list. Use minor, major or critical.',data);
      reviews.push(report);
      if(arm==='suggest' && Array.isArray(report?.suggestions))data.suggestions=report.suggestions;
      else if(arm==='spans' && Array.isArray(report?.errors)){
        const errors=report.errors.filter(e=>e&&['major','critical'].includes(e.severity)&&e.span?.trim?.()&&
          batch.some(x=>x.id===e.id&&x.draft.includes(e.span)));
        if(!errors.length){out.push(...batch.map(x=>x.draft));continue}
        data.errors=errors;
      } else {fallback++;out.push(...batch.map(x=>x.draft));continue}
    }
    let answer;
    if(arm==='numbered'){
      const schema=require('../../src/core/openai-compatible').jsonSchema(batch.length);
      const request={...data,batch:batch.map((x,j)=>({...x,id:j+1}))};
      const result=await ask(client,'Preserve meaning, register and line placement. Return one translated string per batch id, including unchanged lines. '+prompt,request,schema);
      if(result&&Object.keys(result).length===batch.length)answer={lines:batch.map((_,j)=>result[j+1])};
    }else answer=await ask(client,rule+prompt,data);
    if(!Array.isArray(answer?.lines)||answer.lines.length!==batch.length||
      answer.lines.some(x=>typeof x!=='string'||!x.trim()||/[\r\n]/.test(x))){
      fallback++;out.push(...batch.map(x=>x.draft));continue;
    }
    out.push(...answer.lines.map((x,j)=>arm==='spans'&&!data.errors.some(e=>e.id===batch[j].id)?batch[j].draft:x));
  }
  return {output:out,reviews,fallback,warnings:0};
}

const variants=['five','controlFive','manga','scene','source','within','sentence','polish','editor','neighbor','generic','suggest','spans','numbered'];
async function project(r,arm) {
  const file='runs/'+r.id+'-'+arm;
  const {result:baseline}=read('runs/'+r.id+(arm==='polish'?'-faithful':'-conversation'));
  const digest=hash([arm,r,baseline.output]);
  if(fs.existsSync(path.join(root,file+'.json'))){
    if(read(file).digest!==digest)throw Error('Stale '+file);
    return;
  }
  await ready();
  const stats=[],client=buildClient({...base,seed:1701});
  observe(client,x=>stats.push(x));
  let result;
  const profile=read('inputs/'+r.id+'-profile').profile;
  const exposures=[];
  if(['within','sentence'].includes(arm))result=await join(r,arm==='sentence',stats,baseline.output);
  else if(['five','controlFive','manga','scene','source'].includes(arm)){
    let summary;
    if(arm==='scene'){
      const cutoff=baseline.batches[0].size;
      const previous=sub.toUnits(r.subtitle).slice(0,cutoff).map(u=>u.text);
      const reply=await ask(client,'Summarize the preceding exchange in one short English sentence for the next subtitle batch. Do not invent speakers or facts. Return {"summary":"..."}.',previous);
      summary=typeof reply?.summary==='string'?reply.summary:null;
    }
    const transformMessages=(messages,data)=>{
      if(arm==='source')return data.history?.length?withoutDrafts(messages):messages;
      if(arm==='scene')return summary&&data.history?.length?add('Earlier scene summary for context only: '+summary)(messages):messages;
      if(arm==='manga')return insertExamples(messages,r.targetLang);
      const selected=examples(data.lines.map(x=>x.text),r.targetLang);
      exposures.push(selected?.hits??0);
      return selected?add('Independent example pairs for style only. Never import their facts.\n'+selected.text[Number(arm==='controlFive')])(messages):messages;
    };
    result=await measure({...r,profile,transformMessages,observeRequest:x=>stats.push(x)},'reset',{...base,seed:1701});
    result.exposures=exposures;
    if(arm==='scene')result.summary=summary;
  }else result=await edit(client,r,arm,baseline.output);
  const scores=metrics(r.subtitle,result.output);
  write(file,{digest,result,stats,scores});
  console.log(r.id,arm,stats.length,result.fallback||0);
}
async function main(){
  const stage=process.argv[2];
  const rows=select(stage);
  for(const [i,r] of rows.entries()){
    await perform(r,'conversation');
    if(stage==='confirm')await perform(r,'every');
    const {profile}=read('inputs/'+r.id+'-profile');
    await perform(r,'around',{mode:'split',profile:{...profile,window:{previousLines:4,followingLines:4}}});
    await perform(r,'faithful',{transformMessages:add('Draft a faithful translation first. Prioritize every source fact and relationship over elegance.')});
    const shift=(i*5)%variants.length;
    for(const arm of [...variants.slice(shift),...variants.slice(0,shift)]){
      const failure='runs/failed-'+r.id+'-'+arm;
      if(fs.existsSync(path.join(root,failure+'.json')))continue;
      try{
        await project(r,arm);
      }catch(error){
        if(!/502: (model did not return valid JSON|structured output was incomplete)/.test(error.message))throw error;
        write(failure,{id:r.id,arm,reason:'invalid structured output'});
        console.log(r.id,arm,'failed');
      }
    }
  }
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1});
module.exports={split,groups,examples,edit,variants,project};
