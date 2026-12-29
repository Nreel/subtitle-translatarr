'use strict';
const {read} = require('./common.cjs');
const {cases,prior} = require('../../bench/factual-review');
const terms = require('../../bench/glossary-choices');
const {fresh} = require('../../bench/independent-clues');
const langs = ['RU','FR'];
const get = n=>read('runs/'+n).results;
const count = (a,f)=>a.filter(f).length;
const fraction = (a,f)=>count(a,f)+'/'+a.length;
const review = langs.flatMap(l=>[...cases(l),...prior(l)]);
const results = [];
function pair(name,rows,bad,flag,missing=()=>false) {
  const checks = rows.map((x,i)=>({bad:bad(x,i),flag:flag(x,i),missing:missing(x,i)}));
  const part = b=>fraction(checks.filter(x=>x.bad===b),x=>x.flag);
  results.push([name,part(true),part(false),count(checks,x=>x.missing)]);
}
for (const n of ['direct','explained','manual','generated']) {
  pair(n,get(n),(_,i)=>review[i].incorrect,r=>['propose','flag'].includes(r.action),r=>r.action==='abstain');
}
for(const field of ['generic','focused','edit']) pair('details '+field,get('details'),r=>['added','shift'].includes(r.kind),
  r=>field==='edit'?r.edit.proposed:r[field]==='flag',r=>r[field]==='abstain');
for(const k of ['english','both','decision']) pair('duplicate '+k,get('duplicate'),r=>r.expected==='RETRY',r=>r[k]==='RETRY',r=>!r[k]);
for(const k of ['verdict','quote']) pair('omissions '+k,get('omissions'),r=>r.kind==='omit',
  r=>k==='quote'?!!r.quote:r.verdict==='BAD',r=>r[k]==null);
for(const k of ['alert','verdict']) pair('requests '+k,get('requests').flatMap(r=>[r.full,r.short]),
  (_,i)=>i%2===1,r=>k==='alert'?r.alert:r.verdict==='missing',r=>r[k]==null);
for(const k of ['located','blind']) {
  const items=get('placement').flatMap(r=>Array.from({length:r.size},(_,i)=>({
    bad:r.ids.includes(i), flag:(k==='located'?r.located:r.blind.flags)?.includes(i),
    missing:k==='located'?r.located==null:r.blind.uncertain.includes(i),
  })));
  pair('placement '+k,items,r=>r.bad,r=>r.flag,r=>r.missing);
}
const choices = langs.flatMap(terms.cases);
const reviewed = get('terms').map((r,i)=>({...r,expected:choices[i].expected}));
console.log('terms',fraction(reviewed.filter(r=>r.expected),r=>r.action==='choose' && r.entry.target===r.expected),
  fraction(reviewed.filter(r=>!r.expected),r=>r.action==='choose'),count(reviewed,r=>r.action==='choose'&&r.entry.target!==r.expected));
for(const [i,items] of get('owner').entries()) for(const guided of [false,true]) {
  const a = items.filter(x=>x.guided===guided);
  console.log('owner',i,guided,fraction(a,r=>r.result==='match'),count(a,r=>r.result==='review'));
}
for(const effort of ['off','low']) {
  for(const a of get('evidence-'+effort)) console.log('evidence',effort,
    count(a,(r,i)=>fresh[i][3]!=='unknown'&&fresh[i][3]===r),count(a,(r,i)=>fresh[i][3]==='unknown'&&r==='unknown'));
}
console.table(results);
for(const [n,fields] of [['agreement',['first','second','third','sourceOnly','short','both']],['fragment',['first','second']]]) {
  const rows=get(n);
  for(const key of fields) {
    const damaged=r=>r.kind?r.kind==='mismatch':!r.intact;
    console.log(n,key,...[true,false].map(x=>fraction(rows.filter(r=>damaged(r)===x),r=>r[key]===r.expected)));
  }
}

const {editors,challenges}=require('./editors.cjs');
// These IDs refer to the blinded synthetic review, independent of editor.
// Refuse to reuse these judgments when a future run has different wording.
const wrong=new Set(('05ecc34393e5 0a2c808a3fb9 1dcc7bff8bff 21a55119db9f 245f22bf9afb 2720cd4f8b0b '+
  '3602ac10b8b0 5a1ab04d151b 723b539d939a 8d7ce218660f a18dccfbeed3 b4820d2d7f1c c4c9a1c84995 da866dd4e0ef ea546f33069e ef96ea69cf36').split(' '));
const {hash,fs,path,root}=require('./common.cjs');
if(fs.existsSync(path.join(root,'runs/check-numbered.json'))){
  const variants=require('./editors.cjs').variants();
  const key=hash(variants.map(r=>r.id));
  console.log('editor key',key);
  if(key==='ac2746b01df270edb83800e6ab138cda81c76531298a66bdad21ab84749fb636')for(const arm of editors){
    const outputs=get('check-'+arm);
    let fixed=0,damaged=0,changedGood=0,extra=0;
    challenges().forEach(({rows,targetLang},j)=>rows.forEach((r,i)=>{
      const value=outputs[j].output[i];
      const id=hash([targetLang,r.index,value]).slice(0,12);
      if(r.incorrect&&!wrong.has(id))fixed++;
      if(!r.incorrect&&wrong.has(id))damaged++;
      if(!r.incorrect&&value!==r.draft)changedGood++;
      if(id==='955527bd17c1')extra++;
    }));
    console.log(arm,{fixed,damaged,changedGood,extra,fallback:outputs.reduce((s,r)=>s+r.fallback,0)});
  }
}
