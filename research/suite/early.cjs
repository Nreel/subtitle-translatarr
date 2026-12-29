'use strict';
const {series}=require('./controls.cjs');
const {select}=require('./prepare.cjs');
const {base,read,buildClient,sub,write,fs,path,root,ready}=require('./common.cjs');
const {measure}=require('../../bench/continuity');
const {variants,listenerVariants,wrapVariants,grammarVariants,plainVariants,inlineParticipants}=require('../../bench/prompts');
const {trial}=require('../../bench/join-review');
const {ratings}=require('../../bench/review-controls');
const lines=['I was right.','You were wrong.','I was late.','You arrived first.','She never said','that only he could enter.','We need fifteen more.','They might have left.'];
const hints=lines.map((_,i)=>({speakerGender:i<2?'female':'male',listenerGender:i<2?'male':'female',addressForm:'ты'}));
async function main(){
  const prompts={...variants,...listenerVariants,...grammarVariants,continuous:wrapVariants.continuous};
  const matrix=Array.from({length:3},(_,round)=>[
    ...Object.entries(prompts).map(([name,systemPrompt])=>({name,systemPrompt,temperature:1})),
    ...[0,0.2,0.5,0.8].map(temperature=>({name:'t'+temperature,systemPrompt:variants.baseline,temperature})),
  ].map((_,i,a)=>({...a[(i+round*5)%a.length],round}))).flat();
  await series('promptGrid',matrix,async(c,{name,systemPrompt,temperature,round})=>{
    const client=buildClient({...base,seed:1701+round,systemPrompt,contextMode:'system'});
    const {reply}=await client.askBatch({lines,context:'The first two lines are spoken by a woman to a man. The next two are his reply to her. Both use informal singular address.',
      hints:name==='inline'?inlineParticipants(hints):hints,languageName:'Russian',sourceName:'English',temperature,maxTokens:768,
      signal:AbortSignal.timeout(90000)});
    return {name,round,output:JSON.parse(reply.content)};
  });
  await series('ordinary',Object.entries(plainVariants).flatMap(([name,prompt])=>ratings.map(([s])=>({name,prompt,source:s.replace('|',' ')}))),
    async(c,{name,prompt,source})=>({name,source,text:(await c.chat([{role:'system',content:prompt},
      {role:'user',content:source}],{temperature:1,maxTokens:180})).content}));
  await series('joinedRatings',[0,4,8],async(c,n)=>{
    const groups=ratings.slice(n,n+4).map(([s],i)=>({id:n+i,parts:s.split('|')}));
    const drafts=await trial(c,groups);
    return {drafts,review:drafts.rows?await trial(c,groups,drafts.rows):null};
  });
  for(const r of select('dev')){
    for(const mode of ['split','reset']){
      const file='runs/glossary'+mode+r.id;
      if(fs.existsSync(path.join(root,file+'.json')))continue;
      await ready();
      const {glossary}=read('inputs/'+r.id+'-profile').profile;
      const result=await measure({...r,glossary},mode,{...base,seed:1701});
      write(file,{result,lines:sub.fromUnits(r.subtitle,result.output).events.map(e=>e.lines.join(' '))});
    }
  }
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1});
