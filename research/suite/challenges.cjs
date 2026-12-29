'use strict';
const {series}=require('./controls.cjs');
const {read,base}=require('./common.cjs');
const {measure}=require('../../bench/continuity');
const {calibration,persistence}=require('../../bench/review-controls');
const {samples,compare}=require('../../bench/coverage-study');
const {controls,retry}=require('../../bench/repair-study');
const {factControls}=require('../../bench/history-address');
const wrong=require('../../bench/wrong-language');
const location=require('../../bench/meaning-location');
const placement=require('../../bench/cue-placement');
const terms=require('../../bench/glossary-choices');
const langs=['RU','FR'];
async function main(){
  await series('compression',[0],c=>require('../../bench/shortening-controls').controls(c));
  await series('persistence',[0],c=>persistence(c));
  await series('coverage',langs.flatMap(l=>samples(l).map(r=>({...r,l}))),async(c,r)=>({
    expected:r.expected,...await compare(c,r,r.l),
  }));
  await series('targeted',controls.flatMap(r=>[true,false].map(bad=>({...r,bad,draft:bad?r.bad:r.good}))),
    async(c,r)=>({damaged:r.draft!==r.good,expected:r.good,draft:r.draft,
      review:await retry(c,r,'review'),pronoun:await retry(c,r,'pronoun')}));
  await series('english',langs.flatMap(l=>require('../../bench/language-controls').holdout(l)),async(c,r)=>{
    const flagged=wrong.paraphrases(r).length>0;
    return {kind:r.kind,flagged,edit:flagged&&await wrong.retry(c,r,0)};
  });
  const timing=langs.flatMap(lang=>location.controls(lang).filter(r=>r.kind==='order').flatMap(({rows},i)=>
    Object.entries(location.variants(rows,1,i%2===0)).map(([kind,r])=>({kind,rows:r}))));
  await series('timing',timing,async(c,{kind,rows})=>{
    const result=await location.review(c,rows);
    return {kind,...result,alert:await placement.check(c,rows,1),
      verified:!!result.split&&await location.verifyChanges(c,rows,result.split)};
  });
  await series('historyDamage',langs.flatMap(targetLang=>[false,true].flatMap(bad=>factControls(targetLang,bad)
    .map(row=>({...row,bad,targetLang})))),async(c,{bad,targetLang,texts,history})=>({
    bad,history,result:(await c.translate({history,texts,targetLang,sourceLang:'EN',sourceName:'English',
      targetName:targetLang==='FR'?'French':'Russian'})).texts,
  }));
  await series('alternatives',langs.flatMap(lang=>[0,1].flatMap(v=>['omit','original','review'].map(mode=>({lang,v,mode})))),
    async(c,{lang,v,mode})=>{
      const picks=read('runs/terms').results.slice(lang==='RU'?0:18).slice(0,18).filter((_,i)=>i%3===v);
      const p=terms.passage(lang,v,mode,new Map(picks.map(d=>[d.entry.source,d])));
      const result=await measure(p,'reset',{...base,seed:1701,maxLines:6});
      return {lang,v,mode,output:result.output,warnings:result.warnings};
    });
  await series('ratings',[false,true],async(c,offset)=>calibration(c,offset));
}
if(require.main===module)main().catch(e=>{console.error(e.stack);process.exitCode=1});
