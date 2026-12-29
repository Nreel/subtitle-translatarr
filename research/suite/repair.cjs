'use strict';
const {series} = require('./controls.cjs');
const batch = require('../../bench/batch-recovery');
const span = require('../../bench/span-recovery');
const {align} = require('../../bench/blind-alignment');
const omission = require('../../bench/omission-evidence');
const {trials} = require('../../bench/fluent-omissions');
const grammar = require('../../bench/grammar-stress');
const {agree} = require('../../bench/context-repair');
const duplicate = require('../../bench/duplicate-study');
const detail = require('../../bench/detail-review');
const questions = require('../../bench/compound-questions');
const {classify} = require('../../bench/question-intent');
const retry = require('../../bench/retry-address');
const address = require('../../bench/history-address');
const rendered = require('../../bench/rendered-dialogue');
const langs = ['RU','FR'];
async function main() {
  await series('owner',[false,true],(c,s)=>require('../../bench/possessives').study(c,s));
  const cache = new Map();
  const placements = langs.flatMap(l=>trials(l).filter(r=>r.omit<0).map(r=>r.batch))
    .flatMap(b=>['original','duplicate','swap','shift','spill','move','omit'].map(kind=>{
      const damaged = batch.damage(b,kind);
      return {kind,damaged,ids:damaged.rows.filter((r,i)=>r.draft!==b.rows[i].draft).map(r=>r.id)};
    }));
  await series('placement',placements,async(c,{kind,damaged,ids})=>({
    kind,ids,located:await span.locate(c,damaged),blind:await align(c,damaged,cache),
    recovery:await batch.recover(c,damaged),size:damaged.rows.length,
  }));
  await series('details',langs.flatMap(detail.cases),async(c,r)=>({
    kind:r.kind,generic:await detail.check(c,r,false),focused:await detail.check(c,r,true),edit:await detail.repair(c,r),
  }));
  await series('requests',langs.flatMap(questions.controls),async(c,r)=>{
    const label = await classify(c,r.source);
    const check = async draft=>questions.compare(c,r.source,draft,label);
    return {full:await check(r.full),short:await check(r.short)};
  });
  await series('omissions',langs.flatMap(targetLang=>[
    ...trials(targetLang).flatMap(({batch,omit})=>(omit<0?batch.rows:[batch.rows[omit]])
      .map(r=>({...r,targetLang,kind:omit<0?'full':'omit'}))),
    ...omission.idiomControls(targetLang).map(r=>({...r,kind:'idiom'})),
  ]),async(c,r)=>({kind:r.kind,...await omission.study(c,r)}));
  await series('duplicate',langs.flatMap(duplicate.holdout),async(c,r)=>{
    const english=await duplicate.judge(c,r,false),both=await duplicate.judge(c,r,true);
    return {expected:r.expected,english,both,decision:duplicate.decision(r,english,both)};
  });
  await series('agreement',langs.flatMap(grammar.controls),async(c,r)=>({
    kind:r.kind,expected:r.expected,...await grammar.compare(c,r.rows),
  }));
  await series('fragment',langs.flatMap(l=>require('../../bench/fragment-controls').trials(l,true)),async(c,r)=>({
    intact:r.intact,expected:r.expected,first:await agree(c,r.rows,r.index),second:await agree(c,r.rows,r.index,true),
  }));
  await series('register',langs.flatMap(lang=>address.controls(lang).map(r=>({...r,lang}))),async(c,r)=>{
    const label=await retry.infer(c,r.history);
    const trial=mode=>retry.replay(c,{...r,duplicate:r.history[1].target},mode);
    return {kind:r.kind,label,plain:await trial('UNKNOWN'),guided:await trial(label)};
  });
  await series('render',langs.flatMap(l=>require('../../bench/rendered-controls').controls(l)),async(c,r)=>({
    kind:r.kind,issues:rendered.screen(r.event.lines,r.draft),patch:rendered.patch(r.event.lines,r.draft),
  }));
}
if(require.main===module) main().catch(e=>{console.error(e.stack);process.exitCode=1});
