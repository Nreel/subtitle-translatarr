'use strict';
const {fs,path,root,read,write,base,ready,buildClient,sub,hash} = require('./common.cjs');
const {select} = require('./prepare.cjs');
const {measure} = require('../../bench/continuity');
const {screen} = require('../../bench/speech-evidence');
const {observe} = require('../../bench/thinking-audio');
const shortening = require('../../bench/shortening');
const add = instruction => messages => messages.map(m=>m.role==='system'?{...m,content:m.content+'\n'+instruction}:m);
const arms = {
  conversation:{}, every:{mode:'system'}, noPairs:{mode:'split'}, sourceOnly:{sourceHistory:true},
  noBrief:{profile:null}, plain:{mode:'split',profile:null},
  role:{transformMessages:add('You are a professional audiovisual translator. Write idiomatic, natural spoken dialogue.')},
  people:{transformMessages:add('Distinguish the speaker, listener and people discussed. Reconsider agreement and politeness when the audience changes.')},
  cold:{config:{temperature:0}}, repeat:{config:{seed:1702}},
  count:{countHint:true}, joined:{join:'aligned'}, groups:{grouping:true}, quoted:{join:'quoted'},
  soft:{reading:'soft'}, concise:{reading:'concise'}, selective:{reading:'selective'}, intent:{intent:true},
  listener:{listenerTrial:true}, matched:{exampleMode:'matched'}, unrelated:{exampleMode:'unrelated'},
  small:{config:{contextTokens:4096}}, medium:{config:{contextTokens:8192}},
  short:{config:{historyLines:6,contextTokens:4096}}, adaptive:{adaptive:true,config:{contextTokens:4096}},
  speech:{audio:true}, reconcile:{audio:true,reconcileSpeech:true}, screened:{audio:true,filter:true},
  thinking:{config:{reasoning:'low'}}, first:{openingOnly:true,config:{reasoning:'low'}},
  speechLow:{audio:true,config:{reasoning:'low'}}, plainLow:{profile:null,config:{reasoning:'low'}},
};
function metrics(subtitle,output) {
  if (output.length !== sub.toUnits(subtitle).length || output.some(x=>typeof x!=='string'||!x.trim())) throw Error('Invalid lines');
  const result = sub.fromUnits(subtitle,output);
  const events = sub.parse(sub.serialize(result,'srt'),'srt').events;
  if(events.length!==subtitle.events.length || events.some((e,i)=>e.start!==subtitle.events[i].start||
    e.end!==subtitle.events[i].end)) throw Error('Timing changed');
  return {cues:events.length,fast:events.filter(e=>e.lines.join(' ').length*1e6>20*(e.end-e.start)).length,
    long:events.filter(e=>e.lines.some(s=>s.length>42)).length};
}
async function perform(r,arm,custom=arms[arm]) {
  const {id,subtitle,targetLang} = r;
  const file='runs/'+id+'-'+arm;
  const {profile} = read('inputs/'+id+'-profile');
  const {config,mode='reset',audio,filter,...opts} = custom;
  const cfg = {...base,seed:1701,...config}, stats=[];
  let transcript = audio?read('inputs/'+id+'-speech'):null;
  const digest=hash([r,arm,cfg,mode,profile,transcript,opts,String(opts.transformMessages)]);
  if(fs.existsSync(path.join(root,file+'.json'))) {
    if(read(file).digest!==digest) throw Error('Stale '+file);
    return;
  }
  await ready();
  const client=buildClient(cfg);
  observe(client,s=>stats.push(s));
  if(filter) transcript=await screen(client,{subtitle,transcript});
  const result = await measure({subtitle,targetLang,profile,transcript,...opts,observeRequest:s=>stats.push(s)},mode,cfg);
  const scores=metrics(subtitle,result.output);
  const compression=[];
  if(arm==='conversation') {
    for(const row of shortening.sample(subtitle,result).filter(row=>row.selected)) {
      for(const cautious of [false,true]) {
        const text=await shortening.shorten(client,row,cautious);
        compression.push({id:row.id,cautious,text,screen:shortening.screen(row,text),approved:await shortening.verify(client,row,text)});
      }
    }
  }
  write(file,{digest,result,stats,scores,compression});
  console.log(id,arm,stats.length,result.warnings);
}
async function main() {
  const rows=select(process.argv[2]);
  for(const [i,r] of rows.entries()) {
    const names=Object.keys(arms).filter(a=>(!arms[a].audio || r.language) &&
      (arms[a].config?.reasoning!=='low'||['Ren0','Rja0'].includes(r.id)));
    const offset=(i*7)%names.length;
    for(const arm of [...names.slice(offset),...names.slice(0,offset)]) await perform(r,arm);
  }
}
if(require.main===module) main().catch(e=>{console.error(e.stack);process.exitCode=1});
module.exports={arms,add,metrics,perform};
