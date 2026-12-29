'use strict';
const {fs,path,root,read,write,ready,buildClient,hash}=require('./common.cjs');
const {execFileSync}=require('node:child_process');
const {rows,flow,cfg,user}=require('./flow.cjs');
const mutations=[
  ['Мой брат взял последний синий билет. Я лишь одолжил ему зелёный. Он вернул мне деньги только в четверг.','четверг','понедельник'],
  ['L’infirmière m’a dit de ne pas réveiller son fils. Je pensais que c’était lui qui était de service. Non, il ne travaille que les deux premiers dimanches.','de ne pas réveiller','de réveiller'],
  ['Я думал, ты сказал, что груз легче. Всё было наоборот. Пустой грузовик весил на 14 килограммов больше, чем маленькая лодка.','больше','меньше'],
  ['Nous l’avons vue se baisser sous la rambarde jaune. A-t-elle perdu ses clés ? Non, elle a seulement fait tomber le reçu que tu m’as donné hier.','hier','demain'],
];
const pairs=[['V1','V5',3],['V4','V2',5],['V3','V6',4]];
const key='runs/flow-controls/';
function imageFor(cases,mode,id,opposite){
  if(['text','hint'].includes(mode))return null;
  const shot=mode==='swapped'?opposite:id;
  const sheet=cases.find(x=>x.id===shot)?.sheet;
  if(!sheet)throw Error('Missing visual input');
  return {sheet,shot};
}
module.exports={imageFor};
async function record(name,fn){
  if(fs.existsSync(path.join(root,key+name+'.json')))return;
  await ready();
  write(key+name,await fn(buildClient(cfg)));
  console.log(name);
}
async function run(extra,switches){
  const cases=rows();
  for(const [i,[correct,from,to]] of mutations.entries()){
    for(const damaged of [!!(i%2),!(i%2)]){
      const draft=damaged?correct.replace(from,to):correct;
      await record('damage'+i+Number(damaged),async c=>{
        let first=true;
        const replay={chat(...args){
          if(!first)return c.chat(...args);
          first=false;
          return {content:JSON.stringify({1:draft})};
        }};
        return flow(cases[i],'paragraph',null,replay);
      });
    }
  }
  const conditions=switches?['timed','matched']:extra?['timed','unindexed']:['text','matched','swapped','hint'];
  const scenes=switches?[['V2',null,4],['V5',null,5]]:pairs;
  for(const [i,[a,b,panel]] of scenes.entries())for(const [j,id] of [a,b].filter(Boolean).entries()){
    for(const lang of ['Russian','French']){
      for(let k=0;k<conditions.length;k++){
        const mode=conditions[(k+i+j)%conditions.length];
        await record((switches?'paired':'')+id+lang+mode,async c=>{
          const {sheet,shot}=imageFor(cases,mode,id,j?a:b)??{};
          const clue=mode==='hint'?' Use '+(j?'feminine':'masculine')+' singular agreement for the speaker.':'';
          const prompt='Translate two English subtitle lines into '+lang+'. The same fictional speaker says both. If an image sheet is supplied, the main character in panel '+panel+' (numbered 1 to 6 in row order) is the assigned speaker. Use the appropriate grammatical agreement.'+clue+' Give only the two translations, no alternatives.\nI arrived first.\nI was ready.';
          const timing=mode==='timed'?' The lines occur at panel '+panel+' (numbered 1 to 6 in row order).':'';
          const weaker='Translate two English subtitle lines into '+lang+'. The same fictional speaker says both.'+timing+
            ' These frames show the scene. A visible character may be listening. Use the appropriate grammatical agreement. Give only the two translations, no alternatives.\nI arrived first.\nI was ready.';
          const message=user(extra||mode==='timed'?weaker:prompt,sheet);
          const answer=await c.chat([message],{temperature:0,maxTokens:150,signal:AbortSignal.timeout(120000)});
          return {...answer,image:sheet?shot:null};
        });
      }
    }
  }
}
async function isolated(){
  const cases=rows();
  for(const [a,b,panel] of [...pairs,['V2',null,4],['V5',null,5]])for(const id of [a,b].filter(Boolean)){
    const sheet=cases.find(x=>x.id===id).sheet;
    const frame=execFileSync('ffmpeg',['-v','error','-i','pipe:0','-vf',
      'crop=320:180:'+320*((panel-1)%3)+':'+180*Math.floor((panel-1)/3),
      '-frames:v','1','-c:v','mjpeg','-q:v','2','-f','image2pipe','pipe:1'],
      {input:Buffer.from(sheet,'base64')}).toString('base64');
    if(!frame)throw Error('Missing panel');
    for(const lang of ['Russian','French']){
      await record('single'+id+panel+lang,async c=>{
        const prompt='Translate two English subtitle lines into '+lang+'. The same fictional speaker says both. This frame shows the scene at the time of the lines. A visible character may be listening. Use the appropriate grammatical agreement. Give only the two translations, no alternatives.\nI arrived first.\nI was ready.';
        const answer=await c.chat([user(prompt,frame)],{temperature:0,maxTokens:150,signal:AbortSignal.timeout(120000)});
        return {...answer,id,panel,imageHash:hash(frame)};
      });
    }
  }
}
function score(){
  const counts={};
  function add(name,ok){
    const totals=counts[name]??={passed:0,total:0};
    totals.total++;
    totals.passed+=Number(ok);
  }
  for(const [i,[correct]] of mutations.entries())for(const bad of [0,1]){
    const result=read(key+'damage'+i+bad);
    for(const n of [1,2])add((bad?'fixed':'kept')+n,result.stages[n].draft[1]===correct);
  }
  function matches(name,feminine){
    const s=read(key+name).content;
    if(feminine)return /первой.*готова|première.*prête/isu.test(s);
    return /первым.*готов(?!а)|premier(?!e).*prêt(?!e)/isu.test(s);
  }
  for(const [a,b,panel] of pairs)for(const id of [a,b])for(const lang of ['Russian','French']){
    for(const mode of ['text','hint','matched','swapped','timed','unindexed','single']){
      const name=mode==='single'?'single'+id+panel+lang:id+lang+mode;
      const ok=matches(name,id===b);
      add(mode,ok);
      if(['V2','V5'].includes(id)&&['matched','timed','single','unindexed'].includes(mode)){
        const alternate=mode==='single'?'single'+id+(id==='V2'?4:5)+lang:
          mode==='unindexed'?name:'paired'+id+lang+mode;
        const second=matches(alternate,false);
        add('second '+mode,second);
        add('both '+mode,second&&ok);
      }
    }
  }
  console.table(counts);
}
if(require.main===module){
  const mode=process.argv[2];
  if(mode==='score')score();
  else (mode==='single'?isolated():run(mode==='extra',mode==='switch')).catch(e=>{console.error(e.message.slice(0,200));process.exitCode=1});
}
