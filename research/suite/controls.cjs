'use strict';
const {fs,path,root,read,write,hash,base,ready,buildClient} = require('./common.cjs');
const q = require('../../bench/quantities');
const facts = require('../../bench/factual-review');
const terms = require('../../bench/glossary-choices');
const clues = require('../../bench/independent-clues');
const {observe} = require('../../bench/thinking-audio');
const {sample} = require('../../bench/distant-history');
const {screen,control} = require('../../bench/speech-evidence');
const seed = 1701;
async function series(name, rows, fn, reasoning='off') {
  const file = 'runs/'+name;
  const digest = hash([base,seed,rows,reasoning,fn.toString()]);
  if (fs.existsSync(path.join(root,file+'.json'))) {
    if (read(file).digest !== digest) throw Error('Stale '+name);
    return;
  }
  await ready();
  const results = [], stats = [];
  const client = buildClient({...base,seed,reasoning,contextMode:'window'});
  observe(client,x=>stats.push(x));
  for (const row of rows) results.push(await fn(client,row));
  write(file,{digest,results,stats});
  console.log(name,results.length,stats.length);
}
async function main() {
  const langs = ['RU','FR'];
  const tests = langs.flatMap(l=>[...facts.cases(l),...facts.prior(l)]);
  await series('direct',tests,(c,r)=>q.review(c,r));
  const sources = [...new Map(tests.map(r=>[r.source,r])).values()];
  await series('notes',sources,(c,r)=>q.explain(c,r));
  const note = r=>read('runs/notes').results[sources.findIndex(s=>s.source===r.source)];
  await series('explained',tests,(c,r)=>q.review(c,r,note(r)));
  await series('questions',sources,(c,r)=>facts.generate(c,r.source));
  for (const type of ['manual','generated']) {
    const question = r=>type==='manual'?r.question:read('runs/questions').results[sources.findIndex(s=>s.source===r.source)];
    await series(type+'Source',sources,(c,r)=>question(r)?facts.ask(c,r.source,question(r)):'UNKNOWN');
    await series(type,tests,async(c,r)=>{
      const a = read('runs/'+type+'Source').results[sources.findIndex(s=>s.source===r.source)];
      const b = question(r)?await facts.ask(c,r.draft,question(r)):'UNKNOWN';
      return {a,b,action:facts.compare(a,b)};
    });
  }
  await series('terms',langs.flatMap(terms.cases),(c,r)=>terms.review(c,r));
  for (const effort of ['off','low']) {
    await series('evidence-'+effort,[false,true],async(c,infer)=>{
      const next = clues.fresh.map(x=>x[2]);
      const evidence = infer?await clues.infer(c,next):next;
      return clues.consensus(await clues.decide(c,clues.fresh,evidence,false),await clues.decide(c,clues.fresh,evidence,true));
    },effort);
    await series('screen-'+effort,[0,1,2,3],(c,i)=>screen(c,control(i%2,'RU',i>=2)),effort);
    await series('distance-'+effort,['recent','distant','clipped','selected','eight'].flatMap(mode=>
      (mode==='clipped'?[0]:[0,1]).map(v=>sample(v,mode))),async(c,{historyLines,...request})=>{
        c.historyLines=historyLines;
        return (await c.translate(request)).texts;
      },effort);
  }
}
if (require.main === module) main().catch(e=>{console.error(e.message);process.exitCode=1});
module.exports={series};
