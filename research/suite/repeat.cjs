'use strict';
// Exploratory sensitivity check after grading the original confirmation cells.
const {fs,path,root,base,buildClient,read,write,hash}=require('./common.cjs');
const {select}=require('./prepare.cjs');
const {observe}=require('../../bench/thinking-audio');
const {perform,metrics}=require('./translate.cjs');
const {edit}=require('./projects.cjs');
async function main() {
  for(const r of select('confirm')){
    await perform(r,'repeat',{config:{seed:1702}});
    const {result:baseline}=read('runs/'+r.id+'-repeat');
    const file='runs/'+r.id+'-repeatNumbered';
    if(fs.existsSync(path.join(root,file+'.json')))continue;
    const stats=[],client=buildClient({...base,seed:1702});
    observe(client,x=>stats.push(x));
    const result=await edit(client,r,'numbered',baseline.output);
    write(file,{digest:hash([r,baseline.output,1702]),result,stats,scores:metrics(r.subtitle,result.output)});
    console.log(r.id,result.fallback);
  }
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1});
