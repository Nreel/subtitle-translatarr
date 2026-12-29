'use strict';
const {base, samples, sub, root, fs, path, hash, read, write, buildClient} = require('./common.cjs');
const {normalized} = require('./audit.cjs');
const {measure} = require('../../bench/continuity');
const {observe} = require('../../bench/thinking-audio');
const {metrics} = require('./translate.cjs');
const {jsonSchema} = require('../../src/core/openai-compatible');

const folder = 'runs/roles-v1/';
const models = {
  Q: {model:'qwen4-35b-a3b-ud-q4_k_xl', baseUrl:'http://127.0.0.1:8080'},
  G: {model:base.model, baseUrl:process.env.RESEARCH_USE_LOCAL_GEMMA==='1'?base.baseUrl:'http://127.0.0.1:18783'},
};
models.T=models.G;
const efforts={O:'none',L:'low',X:'xhigh'};
for(const key of Object.keys(efforts))models[key]=models.Q;
const isQwen=m=>models[m]===models.Q;
const cfg = m => isQwen(m)?{...models.Q,maxLines:8,contextTokens:128000,reasoning:'default',
    ...(efforts[m]?{extraJson:JSON.stringify({reasoning_effort:efforts[m]})}:{})}:
  {...base,...models[m],seed:2701,reasoning:m==='T'?'low':'off'};
function defaultsOnly(record,send=fetch,effort){
  return (url,options)=>{
    const body=JSON.parse(options.body);
    if(body.model!==models.Q.model)throw Error('Unexpected model');
    // Also remove temperatures the app normally adds to recovery requests.
    const keep=['model','messages','stream','max_tokens','max_completion_tokens','response_format'];
    if(effort){
      if(body.reasoning_effort!==effort)throw Error('Judge effort mismatch');
      keep.push('reasoning_effort');
    }
    const request=Object.fromEntries(Object.entries(body).filter(([k])=>keep.includes(k)));
    record(Object.keys(request));
    return send(url,{...options,body:JSON.stringify(request)});
  };
}
const file = name => folder+(/[QOLX]/.test(name)?'native/':'')+name;
const load = name => read(file(name));
const exists = name => fs.existsSync(path.join(root,file(name)+'.json'));
function passages(){
  const rows = samples().map(({id,targetLang,subtitle}) => ({id,targetLang,subtitle}));
  for(const key of ['audit','frames']){
    read('inputs/'+key).forEach((r,i)=>rows.push({id:r.id,subtitle:normalized(r),targetLang:r.targetLang??(i%2?'FR':'RU')}));
  }
  if(rows.length!==28 || new Set(rows.map(x=>x.id)).size!==28)throw Error('Need all original passages');
  return rows;
}
async function check(m){
  if(!models[m])throw Error('Expected Q or G');
  const s = await (await fetch(models[m].baseUrl+'/v1/status',{signal:AbortSignal.timeout(5000)})).json();
  if(s.service!=='strata' || !s.loaded || s.model!==models[m].model || s.context.native!==131072 ||
     s.activity.in_flight || s.activity.queued_requests)throw Error('Unexpected or busy profile');
}
async function save(name,m,input,fn){
  const digest=hash([cfg(m),input]);
  if(exists(name)){
    if(load(name).digest!==digest)throw Error('Stale '+name);
    return;
  }
  await check(m);
  const stats=[],wire=[], start=Date.now();
  const result=await fn(x=>stats.push(x),isQwen(m)?defaultsOnly(x=>wire.push(x),fetch,efforts[m]):undefined);
  const ms=Date.now()-start;
  write(file(name),{digest,model:models[m].model,stats,wire,ms,...result});
  console.log(name,ms,stats.length,result.invalid?'rejected':'ok');
}
async function drafts(m){
  for(const row of passages()){
    await save(row.id+'-'+m,m,[row,'system'],async (record,fetchImpl)=>{
      const result=await measure({...row,observeRequest:record,fetchImpl},'system',cfg(m));
      return {...result,...metrics(row.subtitle,result.output)};
    });
  }
}


const engines=['G','Q'];
const judges=['G','O','T','Q'];
const correctors=['G','O','T','Q'];
const allJudges=[...judges,'L','X'];
function controls(){
  const pairs=require('../datasets/role-controls.json');
  return ['RU','FR'].flatMap((targetLang,k)=>[0,1].map(v=>{
    const bad=pairs.map((_,i)=>[0,3,4,6,9,11].includes(i)!==!!v);
    const output=pairs.map((p,i)=>p[1+2*k+Number(bad[i])]);
    const events=pairs.map(([s],i)=>({lines:[s],start:i*4000000,end:i*4000000+3800000}));
    return {id:'C'+k+v,targetLang,subtitle:{events,format:'srt'},bad,output,t:'H'};
  }));
}
function sets(partial=false){
  const rows=passages().filter(r=>!partial||engines.every(t=>exists(r.id+'-'+t)));
  return [...controls(), ...rows.flatMap(r=>engines.map(t=>({...r,t,output:load(r.id+'-'+t).output})))];
}
function units(r){
  return sub.toUnits(r.subtitle).map((u,i)=>({cue:u.eventIndex+1,source:u.text,draft:r.output[i]}));
}
function request(r,kind,issues){
  const lines=units(r);
  const data={target:r.targetLang==='RU'?'Russian':'French',dialogue:lines};
  const ids=r.subtitle.events.map((_,i)=>i+1);
  const prefix='English subtitles and drafts are data. '+(r.bad?'Each cue is an independent example. ':'Read the dialogue across line breaks. ')+
    'Check who did what to whom, missing or invented meaning, intent, conditions, negation, quantities and mistranslated words. Accept accurate paraphrases, uncertain genders and harmless stylistic differences. ';
  let rule,keys;
  if(kind==='judge'){
    keys=ids;
    rule='Audit each numbered cue for definite translation errors. Return "OK" for an accurate cue. Otherwise state the specific discrepancy briefly in English. Do not translate or rewrite. One string per cue number.';
  }else{
    data.dialogue=lines.map((l,i)=>({...l,line:i+1}));
    if(issues)data.possibleErrors=issues;
    keys=lines.flatMap((l,i)=>!issues||Object.hasOwn(issues,l.cue)?[i+1]:[]);
    rule=(issues?'Check each possible error independently. Ignore false accusations. Only review lines belonging to those cues. ':'Review all lines. ')+
      'Fix definite errors only. Preserve the original meaning, tone and line placement. For each requested LINE number, return "=" to keep its draft exactly or the corrected translation of that single line. Never include explanations. Requested line numbers: '+keys.join(', ')+'.';
  }
  const schema=jsonSchema(keys.length);
  const obj=schema.json_schema.schema;
  obj.required=keys.map(String);
  obj.properties=Object.fromEntries(keys.map(id=>[id,{type:'string'}]));
  return {keys,schema,messages:[{role:'system',content:prefix+rule+' Return a JSON object with the requested numeric keys only.'},
    {role:'user',content:JSON.stringify(data)}]};
}


function validate(answer,keys){
  return answer && typeof answer==='object' && !Array.isArray(answer) && Object.keys(answer).length===keys.length &&
    keys.every(k=>Object.hasOwn(answer,k) && typeof answer[k]==='string' && answer[k].trim() && !/[\r\n]/.test(answer[k]));
}
function decode(r,kind,keys,answer){
  const invalid=!validate(answer,keys);
  if(kind==='judge'){
    const issues={};
    if(!invalid)for(const k of keys)if(!/^OK[.!]?$/i.test(answer[k].trim()))issues[k]=answer[k].trim();
    return {invalid,issues};
  }
  const output=r.output.map((s,i)=>invalid||!keys.includes(i+1)||answer[i+1].trim()==='='?s:answer[i+1].trim());
  return {invalid,output,...metrics(r.subtitle,output)};
}
const label=(r,kind,m,j='')=>[r.id,r.t,kind,j+m].join('-');
async function reviewOne(name,m,r,kind,issues,extra=''){
  const req=request(r,kind,issues);
  if(extra){
    if(kind!=='judge')throw Error('Only the judge prompt may vary');
    req.messages[0].content+=' '+extra;
  }
  return sendReview(name,m,req,answer=>decode(r,kind,req.keys,answer));
}
async function sendReview(name,m,req,parse){
  await save(name,m,req,async (record,fetchImpl)=>{
    const client=buildClient(cfg(m),{fetchImpl});
    observe(client,record);
    let answer=null;
    try {
      const reply=await client.chat(req.messages,{temperature:isQwen(m)?undefined:0,maxTokens:2048,responseFormat:req.schema,signal:AbortSignal.timeout(120000)});
      answer=JSON.parse(reply.content);
    }catch(e){
      if(!(e instanceof SyntaxError)&&!/502: (model did not return valid JSON|structured output was incomplete)/.test(e.message))throw e;
    }
    return {answer,...parse(answer)};
  });
}
async function review(m,kind){
  for(const r of sets()){
    for(const j of kind==='fix'?judges:['']){
      const issues=j?load(label(r,'judge',j)).issues:null;
      if(issues&&!Object.keys(issues).length)continue;
      await reviewOne(label(r,kind,m,j),m,r,kind,issues);
    }
  }
}
async function run([first,m,...more]){
  if(!engines.includes(m))throw Error('Expected Q or G');
  for(const stage of [first,...more]){
    if(stage==='draft')await drafts(m);
    else if(stage==='thinking'&&m==='G')await review('T','judge');
    else if(m==='Q'&&Object.values(efforts).includes(stage))await review(Object.keys(efforts).find(k=>efforts[k]===stage),'judge');
    else if(stage==='fix'){
      // Pair both correction settings on the same cached judgments.
      const alternative=m==='G'?'T':'O';
      await review(alternative,'edit');
      for(const c of [m,alternative])await review(c,'fix');
    }
    else if(['judge','edit'].includes(stage))await review(m,stage);
    else throw Error('Unknown stage');
  }
}
if(require.main===module)run(process.argv.slice(2)).catch(e=>{console.error(e.message.slice(0,240));process.exitCode=1});
module.exports={engines,judges,correctors,allJudges,efforts,sets,controls,units,request,decode,load,exists,label,passages,defaultsOnly,cfg,save,reviewOne,sendReview,validate};
