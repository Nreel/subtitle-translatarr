'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {split,groups,examples,edit}=require('../research/suite/projects.cjs');
const {metrics}=require('../research/suite/translate.cjs');
const {challenges}=require('../research/suite/editors.cjs');
const {keys}=require('../research/suite/blind.cjs');
const {sub}=require('../research/suite/common.cjs');

test('word allocation preserves words and rejects impossible layout',()=>{
  assert.deepEqual(split('un deux trois quatre',['one two','three four']),['un deux','trois quatre']);
  assert.equal(split('court',['one','two']),null);
  const words='Я не могу поверить в это';
  const out=split(words,['I','cannot believe','it']);
  assert.equal(out.length,3);
  assert.equal(out.join(' '),words);
  assert.ok(out.every(Boolean));
});

test('joining crosses only close, unfinished subtitle boundaries',()=>{
  const events=['We can','wait here.','stay here','or go','- No.'].map((text,i)=>({
    lines:[text],start:i*2e6,end:(i+1)*2e6,
  }));
  events[2].end-=1.5e6;
  const subtitle={format:'srt',events};
  assert.equal(groups(subtitle,false).length,5);
  assert.deepEqual(groups(subtitle,true).map(g=>g.length),[2,1,1,1]);
});

test('examples have disjoint entries, equal character length and a genuine keyword match',()=>{
  assert.equal(examples(['Good evening.'],'RU'),null);
  for(const lang of ['FR','RU']){
    const {hits,text}=examples(['Why do they have to leave now?'],lang);
    assert.ok(hits>0);
    assert.equal(text[0].length,text[1].length);
    const [a,b]=text.map(t=>JSON.parse(t));
    assert.equal(a.length,5);
    assert.equal(b.length,5);
    assert.ok(a.every(([en])=>!b.some(([other])=>en===other)));
  }
});

test('all synthetic probes refer to the intended timestamp after folding lines',()=>{
  for(const item of require('../research/datasets/dialogue.json')){
    assert.deepEqual(keys(item).map(x=>x[0]),item.facts.map(([n])=>n===6?5:n>6?n-1:n));
  }
});

test('a saved subtitle must keep every line and timestamp',()=>{
  const {subtitle,draft}=challenges()[0];
  assert.equal(metrics(subtitle,draft).cues,subtitle.events.length);
  assert.throws(()=>metrics(subtitle,draft.slice(1)));
  assert.throws(()=>metrics(subtitle,draft.with(0,' ')));
  assert.equal(sub.toUnits(subtitle).length,8);
});

test('no challenge shows both versions of a sentence in one request',()=>{
  for(const {rows} of challenges()){
    assert.equal(new Set(rows.map(r=>r.source)).size,8);
    assert.equal(rows.filter(x=>x.incorrect).length,4);
  }
});

test('malformed editor replies retain the original batch',async()=>{
  const row=challenges()[0];
  const client={chat:async()=>({content:'{"lines":["only one"]}'})};
  const result=await edit(client,row,'generic',row.draft);
  assert.deepEqual(result.output,row.draft);
  assert.equal(result.fallback,2);
});

test('span reviewer can only edit a quoted line with a serious issue',async()=>{
  const row=challenges()[0];
  const answers=[{errors:[{id:1,span:row.draft[0],severity:'major'},{id:2,span:'invented',severity:'critical'}]},
    {lines:Array(5).fill('change')},{errors:[]}];
  const client={chat:async()=>({content:JSON.stringify(answers.shift())})};
  const result=await edit(client,row,'spans',row.draft);
  assert.deepEqual(result.output,row.draft.with(0,'change'));
});

test('numbered editing rejects missing IDs and keeps the draft on response errors',async()=>{
  const row=challenges()[0];
  let called=0;
  const client={chat:async(messages,opts)=>{
    const {batch}=JSON.parse(messages.at(-1).content);
    assert.equal(opts.responseFormat.json_schema.schema.required.length,batch.length);
    if(++called===1)throw Error('server returned 502: structured output was incomplete');
    return {content:JSON.stringify({1:'one',2:'two',4:'four'})};
  }};
  const result=await edit(client,row,'numbered',row.draft);
  assert.equal(result.fallback,2);
  assert.deepEqual(result.output,row.draft);
  await assert.rejects(edit({chat:async()=>{throw Error('offline')}},row,'numbered',row.draft),/offline/);
});

test('blinded audit separates major repairs, new major errors and minor edits',()=>{
  const {auditScores}=require('../research/suite/audit.cjs');
  const items=[['a','bad','good'],['b','okay','bad'],['c','same','same'],['d','bad','rough']];
  const labels=['20','02','11','21'];
  const result=auditScores(items,labels,0);
  assert.deepEqual(result,{changed:3,draftMajor:2,editedMajor:1,fixed:2,introduced:1,draftMinor:1,editedMinor:2});
  assert.deepEqual(auditScores(items.map(([s,a,b])=>[s,b,a]),labels.map(s=>s[1]+s[0]),1),result);
  assert.throws(()=>auditScores(items,labels.slice(1),0));
  assert.throws(()=>auditScores(items,labels.with(2,'20'),0));
  assert.throws(()=>auditScores(items,labels.with(1,'3?'),0));
});

const flow=require('../research/suite/flow.cjs');
function stretch(){
  return {format:'srt',events:['Ask her','to check both gates.','Come back.'].map((s,i)=>({
    start:i*2e6,end:i*2e6+1800000,lines:i===1?['to check','both gates.']:[s],
  }))};
}

test('continuous modes distinguish individual cues, continuations and paragraphs',()=>{
  const s=stretch();
  assert.equal(flow.segment(s.events,'cue').length,3);
  assert.deepEqual(flow.segment(s.events,'sentence').map(g=>g.source),['Ask her to check both gates.','Come back.']);
  assert.equal(flow.segment(s.events,'paragraph').length,1);
  s.events[0].end=900000;
  assert.equal(flow.segment(s.events,'sentence').length,3);
});

test('two levels of splitting preserve words, line counts and exact timestamps',()=>{
  const s=stretch(),groups=flow.segment(s.events,'paragraph');
  const text='Demande-lui de vérifier les deux portes. Reviens.';
  const result=flow.restore(s,groups,{1:text});
  assert.equal(result.cues,3);
  assert.equal(result.output.length,4);
  assert.equal(result.output.join(' '),text);
  assert.equal(result.output.at(-1),'Reviens.');
  assert.equal(flow.distribute('one',['a','b']),null);
  assert.match(flow.restore(s,groups,{1:'Un deux trois.'}).failure,/words/);
});

test('a flagged passage alone is corrected, then checked independently without previous grades',async()=>{
  const s=stretch(),calls=[];
  const answers=[{1:'Demande-lui de vérifier trois portes.',2:'Reviens.'},
    {1:{score:2,issue:'Wrong number.'},2:{score:5,issue:''}},
    {1:'Demande-lui de vérifier les deux portes.'},
    {1:{score:5,issue:''},2:{score:4,issue:''}}];
  const client={async chat(messages){calls.push(messages);return {content:JSON.stringify(answers.shift())}}};
  const {stages}=await flow.flow({subtitle:s,targetLang:'FR'},'sentence','test',client);
  assert.equal(calls.length,4);
  assert.equal(calls[0][1].content[1].type,'image_url');
  assert.ok(calls.slice(1).every(x=>typeof x[1].content==='string'));
  assert.deepEqual(JSON.parse(calls[2][1].content).issues,{1:'Wrong number.'});
  assert.deepEqual(Object.keys(JSON.parse(calls[3][1].content)),['source','draft']);
  assert.match(stages[0].draft[1],/trois/);
  assert.match(stages[2].draft[1],/deux/);
  assert.equal(stages[0].draft[2],stages[2].draft[2]);
});

test('malformed assessments and overbroad patches retain the exact draft',async()=>{
  const answers=[{1:'Demande-lui de vérifier trois portes.',2:'Reviens.'},null,
    {1:{score:2,issue:'Wrong number.'},2:{score:5,issue:''}},{1:'Repair',2:'Unrequested'}];
  const client={async chat(){return {content:JSON.stringify(answers.shift())}}};
  const {stages,log}=await flow.flow({subtitle:stretch(),targetLang:'FR'},'sentence',null,client);
  assert.deepEqual(log.map(x=>x.ok),[true,false,true,false]);
  assert.deepEqual(stages[0].output,stages[2].output);
});

test('timed and unindexed trials always carry the assigned image even when switching roles',()=>{
  const {imageFor}=require('../research/suite/flow-controls.cjs');
  const samples=[{id:'a',sheet:'blue'},{id:'b',sheet:'orange'}];
  for(const arm of ['matched','timed','unindexed']){
    const frame=imageFor(samples,arm,'a');
    assert.equal(flow.user('subtitle',frame.sheet).content[1].image_url.url,'data:image/jpeg;base64,blue');
    assert.throws(()=>imageFor([],arm,'a'),/Missing visual/);
  }
  assert.equal(imageFor(samples,'swapped','a','b').sheet,'orange');
  for(const arm of ['text','hint'])assert.equal(imageFor(samples,arm,'a'),null);
});

const roles=require('../research/suite/roles.cjs');
const roleReport=require('../research/suite/role-report.cjs');

test('Qwen research requests leave thinking and sampling to PolyStrata, including retry temperatures',async()=>{
  const sent=[],log=[];
  const send=roles.defaultsOnly(k=>log.push(k),async(url,options)=>sent.push(JSON.parse(options.body)));
  const base={model:'qwen4-35b-a3b-ud-q4_k_xl',messages:[],stream:false,max_tokens:2048,response_format:{type:'json_object'}};
  for(const temperature of [0,0.5,1]){
    await send('local',{body:JSON.stringify({...base,temperature,top_p:0.9,top_k:64,seed:55,
      reasoning_effort:'none',chat_template_kwargs:{enable_thinking:false},cache_prompt:true})});
  }
  assert.deepEqual(sent,[base,base,base]);
  assert.ok(log.every(k=>k.length===5));
  assert.throws(()=>send('local',{body:'{}'}),/Unexpected model/);
});

test('planted controls alternate each source and keep target labels out of the prompt',()=>{
  const [a,b,c,d]=roles.controls();
  for(const [left,right] of [[a,b],[c,d]]){
    assert.deepEqual(left.bad,right.bad.map(x=>!x));
    assert.equal(left.bad.filter(Boolean).length,6);
    assert.deepEqual(left.subtitle,right.subtitle);
    const req=roles.request(left,'judge');
    const data=JSON.parse(req.messages[1].content);
    assert.deepEqual(Object.keys(data),['target','dialogue']);
    assert.deepEqual(Object.keys(data.dialogue[0]),['cue','source','draft']);
    assert.equal(req.keys.length,12);
  }
});

test('a single issue opens only its own display lines and rejects a surplus key',()=>{
  const r={targetLang:'FR',subtitle:{format:'srt',events:[
    {start:0,end:1e6,lines:['Go!']},{start:1e6,end:3e6,lines:['Three','ships!']},
  ]},output:['Vas-y !','Deux','navires !']};
  const {issues}=roles.decode(r,'judge',[1,2],{1:'OK',2:'Wrong quantity.'});
  const {keys,schema}=roles.request(r,'fix',issues);
  assert.deepEqual(keys,[2,3]);
  assert.deepEqual(schema.json_schema.schema.required,['2','3']);
  assert.deepEqual(roles.decode(r,'fix',keys,{2:'Trois',3:'='}).output,['Vas-y !','Trois','navires !']);
  for(const bad of [null,{2:'Trois'},{1:'Non',2:'Trois',3:'='},{2:'Trois\nnavires',3:'='}]){
    const result=roles.decode(r,'fix',keys,bad);
    assert.equal(result.invalid,true);
    assert.deepEqual(result.output,r.output);
  }
  assert.deepEqual(roles.decode(r,'judge',[1,2],{2:'Wrong'}).issues,{});
});

test('role scores separate repaired and newly introduced errors even with unchanged totals',()=>{
  const counts=roleReport.compare([0,1,2,0],[2,1,0,0],['a','b','c','d'],['e','b','f','d'],[1,3,4]);
  assert.deepEqual(counts,{major:1,minor:1,changed:2,fixed:1,added:1,flags:3,hits:1,cleanFlags:2,cleanDamage:1});
  assert.throws(()=>roleReport.compare([0],[2],['a'],['a']),/Conflicting/);
});


test('effort-only comparisons keep Qwen sampling unset and use the same Gemma judge prompt',async()=>{
  const {buildClient}=require('../research/suite/common.cjs');
  const [row]=roles.controls();
  const req=roles.request(row,'judge');
  const bodies={};
  for(const m of roles.allJudges){
    const send=async(url,{body})=>{
      bodies[m]=JSON.parse(body);
      return Response.json({choices:[{message:{content:'{}'}}]});
    };
    const qwen=['O','Q','L','X'].includes(m);
    const fetchImpl=qwen?roles.defaultsOnly(()=>{},send,roles.efforts[m]):send;
    const c=buildClient(roles.cfg(m),{fetchImpl});
    await c.chat(req.messages,{temperature:qwen?undefined:0,responseFormat:req.schema,maxTokens:2048});
    assert.equal(bodies[m].max_tokens,2048);
    assert.deepEqual(bodies[m].messages,req.messages);
    assert.deepEqual(bodies[m].response_format,req.schema);
    if(qwen){
      assert.equal(bodies[m].reasoning_effort,roles.efforts[m]);
      for(const k of ['temperature','top_p','top_k','seed','chat_template_kwargs'])assert.ok(!(k in bodies[m]));
    }
  }
  assert.equal(bodies.T.reasoning_effort,'low');
  assert.equal(bodies.G.reasoning_effort,'none');
  assert.equal(bodies.G.temperature,bodies.T.temperature);
  assert.throws(()=>roles.defaultsOnly(()=>{},fetch,'xhigh')('local',{body:JSON.stringify(bodies.Q)}),/effort mismatch/);
});


test('workflow time includes rejected calls but skips unrequested corrections and hand-authored drafts',()=>{
  const {timing}=roleReport;
  assert.deepEqual(timing({ms:210},{ms:198,invalid:true},null),{draftMs:210,judgeMs:198,correctionMs:0,totalMs:408});
  assert.deepEqual(timing(null,null,{ms:10}),{draftMs:0,judgeMs:0,correctionMs:10,totalMs:10});
  assert.equal(timing({ms:20},{ms:30},{ms:50}).totalMs,100);
  assert.throws(()=>timing({ms:20},{},null),/Missing time/);
});


const holdout=require('../research/suite/holdout.cjs');
test('fresh sample grading requires a grade for every distinct version',()=>{
  const cues=[['Wait!','Attends !','Attends !'],['She saw me.','Je la vois.','Elle m’a vu.']];
  assert.deepEqual(holdout.grades(cues,'0,20'),['00','20']);
  for(const bad of ['0,2','10,20','0,23','0,01,1'])assert.throws(()=>holdout.grades(cues,bad));
});
test('a title is one observation even when its languages differ',()=>{
  const row=(title,fixed,added)=>({title,fixed,added});
  assert.deepEqual(holdout.titleStats([row('B01',2,0),row('B01',0,2),row('B02',1,0),row('B02',1,0)]),
    {wins:1,losses:0,ties:1,p:1});
  assert.equal(holdout.signTest(0,0),1);
  assert.equal(holdout.signTest(0,6),0.03125);
  assert.equal(holdout.signTest(5,1),14/64);
});
test('holdout scores reverse the hidden order and retain failed patches',()=>{
  const {hash}=require('../research/suite/common.cjs');
  const r={id:'B01FR',targetLang:'FR',subtitle:{format:'srt',events:[{start:0,end:1e6,lines:['Yes.']}]}};
  const stage={ms:100,stats:[{effort:'low',reasoning:true}],invalid:false};
  const pkt={items:[['Yes.','Oui.','Non.']],side:1,before:['Non.'],after:['Oui.'],flags:[1],
    draft:{ms:50,stats:[{effort:'none'}],output:['Non.'],warnings:0},judge:stage,fix:{...stage,output:['Oui.']}};
  const grade={digest:hash(pkt.items),labels:['02']};
  const result=holdout.result(r,pkt,grade);
  assert.equal(result.fixed,1);
  assert.equal(result.totalMs,250);
  assert.throws(()=>holdout.result(r,{...pkt,flags:[]},grade),/outside/);
  assert.throws(()=>holdout.result(r,pkt,{...grade,digest:'other'}),/out of date/);
  const items=[['Yes.','Non.','Non.']];
  const rejected=holdout.result(r,{...pkt,items,after:pkt.before,fix:{...stage,invalid:true,output:['Non.']}},
    {digest:hash(items),labels:['22']});
  assert.equal(rejected.fixFail,1);
  assert.equal(rejected.fixed,0);
  assert.equal(rejected.major,1);
});


const judgeStudy=require('../research/suite/judge.cjs');
test('the judge comparison hides arm order, reuses locked grades and rejects partial ratings',()=>{
  const {hash}=require('../research/suite/common.cjs');
  const r={id:'D01FR',subtitle:{events:[{lines:['Hello']},{lines:['Yes']},{lines:['Wait']}] }};
  const a=['Bonjour','Oui','Patientez'],b=['Salut','Oui','Attends'],c=['Bonjour','Non','Attends'];
  const prior={[hash([r.id,1,'Oui'])]:'0',[hash([r.id,1,'Non'])]:'2'};
  const items=judgeStudy.blindItems(r,[a,a,b,c],prior);
  assert.deepEqual(items,judgeStudy.blindItems(r,[c,b,a],prior));
  assert.deepEqual(items.map(x=>x.options.length),[2,0,2]);
  const {ratings,digest}=judgeStudy.rate(items,'02,10');
  assert.equal(digest,hash(items));
  assert.equal(ratings[items[2].options[0].key],'1');
  assert.equal(Object.keys(ratings).length,4);
  for(const codes of ['0,01','00,0,10','02,31',''])assert.throws(()=>judgeStudy.rate(items,codes));
  assert.deepEqual(judgeStudy.rate([items[1]],'').ratings,{});
});

test('the passage check detects repeated text even after retiming and rewrapping',()=>{
  const cues=(texts,t)=>texts.map((s,i)=>({start:t+i,end:t+i+1,lines:s.split('/')}));
  const first=cues(['Who/said?','He did.',"It's fine."],0);
  const again=cues(['New','who said','HE DID!',"It’s/fine"],10);
  const keys=new Set(judgeStudy.fingerprints(first));
  assert.equal(judgeStudy.fingerprints(again).filter(k=>keys.has(k)).length,1);
  assert.equal(judgeStudy.fingerprints(again.slice(1,3)).some(k=>keys.has(k)),false);
  assert.ok(judgeStudy.fingerprints(first.slice(0,1)).some(k=>keys.has(k)));
});

test('copied drafts are audited separately without dropping any recorded flags',()=>{
  const r={subtitle:{format:'srt',events:[{start:0,end:1e6,lines:['One','Two']},{start:1e6,end:2e6,lines:['Three']}]}};
  const v={flags:[1,2],judge:{issues:{1:'Un Deux',2:'Wrong quantity'}},draft:{output:['Un','Deux','Quatre']}};
  assert.deepEqual(judgeStudy.echoes(r,v),[1]);
  assert.deepEqual(v.flags,[1,2]);
});

const backStudy=require('../research/suite/reverse.cjs');
test('separate back-translation sees only target text and a numbered schema',()=>{
  const r={targetLang:'RU',subtitle:{format:'srt',events:[{start:0,end:1000000,lines:['Private','source123']}]},output:['Добрый','день']};
  const req=backStudy.reading(r);
  assert.doesNotMatch(JSON.stringify(req),/Private|source123/);
  assert.deepEqual(JSON.parse(req.messages[1].content).cues,[{cue:1,text:'Добрый день'}]);
  const back={answer:{1:'Good afternoon'},invalid:false};
  const plain=roles.request(r,'judge');
  assert.deepEqual(backStudy.judgeRequest(r,'control'),plain);
  assert.deepEqual(backStudy.judgeRequest(r,'separate',{invalid:true}),plain);
  const augmented=backStudy.judgeRequest(r,'separate',back);
  const {reading,...data}=JSON.parse(augmented.messages[1].content);
  assert.deepEqual(data,JSON.parse(plain.messages[1].content));
  assert.deepEqual(reading,back.answer);
  assert.deepEqual(augmented.schema,plain.schema);
  assert.ok(backStudy.judgeRequest(r,'reverse').messages[0].content.endsWith(judgeStudy.prompts.reverse));
});
test('one retry only replaces exact copies and keeps genuine findings',()=>{
  const r={targetLang:'FR',subtitle:{format:'srt',events:['One','Two','Three'].map((s,i)=>({start:i*1e6,end:(i+1)*1e6,lines:[s]}))},output:['Un','Quatre','Trois']};
  const first={issues:{1:'Un',2:'Wrong number'}};
  const check=retry=>backStudy.screen(r,first,retry);
  assert.deepEqual(check(),{issues:{2:'Wrong number'},copied:[1],unresolved:[1]});
  assert.deepEqual(check({invalid:true,issues:{}}),check());
  assert.deepEqual(check({issues:{1:'Un'}}),check());
  assert.deepEqual(check({issues:{3:'invented'}}),{issues:{2:'Wrong number'},copied:[1],unresolved:[]});
  assert.deepEqual(check({issues:{1:'Wrong sense',2:'different',3:'extra'}}).issues,{1:'Wrong sense',2:'Wrong number'});
});

test('back-translation grades cover every distinct version of the prespecified facts',()=>{
  const items=[{options:[{key:'a'}]},{options:[{key:'b'},{key:'c'}]},{options:[{key:'d'}]}];
  const facts={2:'An earlier appointment',3:'A different day'};
  const scored=backStudy.labelItems(items,facts,'0,02,2','PRD');
  assert.deepEqual(scored.checks,{b:'P',c:'R',d:'D'});
  for(const checks of ['PP','PPPZ','PXP','PPPP'])assert.throws(()=>backStudy.labelItems(items,facts,'0,02,2',checks));
  assert.throws(()=>backStudy.labelItems(items,facts,'0,0,2','PRD'));
  assert.deepEqual(backStudy.labelItems([{options:[]}],{},'').checks,{});
});

test('the English-only comparison withholds the target draft and detects copies of the visible reading',()=>{
  const r={targetLang:'RU',subtitle:{format:'srt',events:[{start:0,end:1e6,lines:['Three','hours.']}]},output:['Три','дня.']};
  const back={invalid:false,answer:{1:'Three days.'}};
  const req=backStudy.judgeRequest(r,'english',back);
  assert.deepEqual(JSON.parse(req.messages[1].content),[{cue:1,source:'Three hours.',reading:'Three days.'}]);
  assert.doesNotMatch(JSON.stringify(req),/Russian|Три|дня/);
  assert.throws(()=>backStudy.judgeRequest(r,'english',{invalid:true}));
  assert.deepEqual(backStudy.screen(r,{issues:{1:'Three days.'}},null,back.answer).copied,[1]);
});

const sense=require('../research/suite/sense.cjs');
test('source meaning choices swap order without revealing expected labels',()=>{
  const rows=sense.authored();
  assert.equal(rows.length,18);
  for(const group of Map.groupBy(rows,r=>r.id.slice(0,2)).values()){
    assert.deepEqual(group.map(r=>r.probes[2][2]).sort(),['0','1','?']);
    assert.equal(new Set(group.map(r=>r.subtitle.events[1].lines[0])).size,1);
  }
  const r=rows[0],first=sense.plan(r,'first'),second=sense.plan(r,'second');
  const data=req=>JSON.parse(req.messages[1].content);
  assert.deepEqual(data(sense.plan(r,'free')).questions,[{cue:2}]);
  assert.deepEqual(data(first).questions.map(q=>[q.A,q.B]),data(second).questions.map(q=>[q.B,q.A]));
  const changed={...r,probes:{2:[...r.probes[2].slice(0,2),'?']}};
  assert.deepEqual(sense.plan(changed,'first'),first);
  const a=sense.parse(first,{1:'A'},false).readings;
  assert.deepEqual(sense.agree(a,sense.parse(second,{1:'B'},false).readings),a);
  for(const digit of ['A','?','bad'])assert.deepEqual(sense.agree(a,sense.parse(second,{1:digit},false).readings),{});
  assert.equal(sense.parse(first,{1:'A',2:'B'},false).invalid,true);
  const msgs=[{role:'system',content:'rules'},{role:'user',content:'dialogue'}];
  const hinted=sense.notes(r,a)(msgs);
  assert.deepEqual(hinted[1],msgs[1]);
  assert.ok(hinted[0].content.includes(a[2]));
  assert.ok(!hinted[0].content.includes(data(first).questions[0].B));
});

test('source audit separates disagreement, unsupported commitment, missing hints and wrong decisions',()=>{
  const r={1:['one','two','0'],2:['one','two','1'],3:['one','two','?'],4:['one','two','?']};
  const a={1:'one',2:'one',3:'two',4:'one'},b={1:'one',2:'one',3:'two'};
  const rows=sense.sourceCounts(r,{first:{readings:a},second:{readings:b},free:{readings:{}},hints:{choice:sense.agree(a,b)}});
  assert.equal(rows.map(x=>x.status).join(''),'PWGU');
  assert.equal(rows.filter(x=>x.unknown).length,2);
  assert.deepEqual(rows.filter(x=>x.disagree).map(x=>x.k),['4']);
});

test('review flags refer to the draft the judge actually received, using one-based cue numbers',()=>{
  assert.deepEqual(sense.flagCounts([0,1,0,2],[1,2,4]),{hits:1,cleanFlags:1});
  assert.deepEqual(sense.flagCounts([2,1,0,2],[1,2,4]),{hits:2,cleanFlags:0});
});

const lookahead=require('../research/suite/lookahead.cjs');
test('later dialogue and detector receive the same evidence with no frozen answers or targets marked',()=>{
  const examples=lookahead.controls();
  assert.equal(examples.length,24);
  for(const group of Map.groupBy(examples,r=>r.id.slice(0,2)).values()){
    assert.deepEqual(group.map(r=>r.expected.length).sort(),[0,1,1]);
    assert.equal(new Set(group.map(r=>JSON.stringify(r.subtitle))).size,1);
  }
  const r=examples[0], req=lookahead.detectRequest(r);
  assert.deepEqual(lookahead.detectRequest({...r,expected:[3],facts:{1:'hidden'}}),req);
  const {targets,laterDialogue}=JSON.parse(req.messages[1].content);
  assert.equal(targets.length,3);
  assert.deepEqual(laterDialogue.map(x=>x.text),r.later);
  const msgs=[{role:'system',content:'rules'},{role:'user',content:'text'}];
  const base=lookahead.context(r)(msgs),withHint=lookahead.context(r,{2:{meaning:'an animal'}})(msgs);
  assert.equal(base[1],msgs[1]);
  assert.equal(base[0].content.split('\n').at(-1),JSON.stringify({laterDialogue}));
  assert.equal(withHint[0].content.split('\n').at(-1),JSON.stringify({laterDialogue,possibleMeanings:[{meaning:'an animal'}]}));
});
test('a detector must cite the matching cue and a valid future cue, and uncertainty never authorizes an edit',()=>{
  const r=lookahead.controls()[0];
  const check=s=>lookahead.parseDetection(r,[1,2,3],{1:'-',2:s,3:'?'});
  const good=check('mole | 1 | a burrowing animal');
  assert.deepEqual(Object.keys(good.notes),['2']);
  assert.deepEqual(good.unresolved,[3]);
  for(const s of ['news | 1 | an animal','mole | 0 | an animal','mole | 5 | an animal','mole | 1 | mole','mole | 1 | ','mole | 1 | a | b']){
    assert.deepEqual(check(s).rejected,[2]);
    assert.deepEqual(check(s).notes,{});
  }
  assert.equal(lookahead.parseDetection(r,[1,2,3],{1:'-'}).invalid,true);
});
test('selective merge accepts both lines of a flagged cue and preserves neighboring cues byte for byte',()=>{
  const r=lookahead.controls()[0];
  r.subtitle.events[1].lines=['They found','the mole.'];
  const base=[' A','B','C','D!'],next=['1','2','3','4'];
  assert.deepEqual(lookahead.merge(r.subtitle,base,next,{2:{}}),[' A','2','3','D!']);
  assert.deepEqual(lookahead.merge(r.subtitle,base,next,{}),base);
  assert.throws(()=>lookahead.merge(r.subtitle,base,next.slice(1),{2:{}}));
});

const windows=require('../research/suite/windows.cjs');
test('dialogue windows count cues in chronological order and stop separately at the first strict gap',()=>{
  const e=Array.from({length:12},(_,i)=>({start:i*10e6,end:i*10e6+9e6,lines:[String(i)]}));
  const r=windows.split('test',e);
  e[3].lines=['three','wrapped'];
  e[3].end=37e6;
  e[2].end=24e6;
  e[1].end=12e6;
  e[7].end=73e6;
  assert.deepEqual(windows.gaps(r),[2,3,8]);
  assert.deepEqual(windows.select(r,'p0f0'),{earlier:[],later:[]});
  assert.deepEqual(windows.select(r,'p2f2'),{earlier:['2','three wrapped'],later:['8','9']});
  assert.deepEqual(windows.select(r,'gap3'),{earlier:['three wrapped'],later:[]});
  assert.deepEqual(windows.select(r,'gap6'),{earlier:['2','three wrapped'],later:[]});
  assert.deepEqual(windows.plan(r,'RU','gap3').row.subtitle.events,e.slice(4,8));
  assert.equal(windows.plan(r,'RU','p0f0').suffix,'');
});
test('controlled cuts isolate the pause from the text and hide grading data from Gemma',()=>{
  const rows=windows.controls();
  assert.equal(rows.length,48);
  for(const triple of Map.groupBy(rows,r=>r.id.slice(0,3)).values()){
    const [long,short,misleading]=triple;
    const key=(r,arm)=>windows.plan(r,'FR',arm).name;
    assert.equal(new Set(triple.map(r=>key(r,'p4f4'))).size,1);
    assert.equal(key(long,'known'),key(long,'gap3'));
    assert.equal(key(long,'known'),key(long,'gap6'));
    assert.equal(key(short,'known'),key(short,'gap3'));
    assert.equal(key(short,'p4f4'),key(short,'gap6'));
    assert.notEqual(key(misleading,'known'),key(misleading,'gap3'));
    assert.equal(key(long,'p4f4'),key({...long,facts:{1:'hidden'},cuts:'S'},'p4f4'));
    assert.deepEqual(new Set(windows.conditions(long).map(a=>key(long,a))),
      new Set(triple.flatMap(t=>windows.conditions(t).map(a=>key(t,a)))));
  }
});
