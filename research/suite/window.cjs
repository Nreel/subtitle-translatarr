'use strict';
// Run against a separate local llama.cpp process with the same prompt at each capacity.
const {base,buildClient,write,hash,sub}=require('./common.cjs');
const {select}=require('./prepare.cjs');
async function main(){
  const port=18782;
  const size=Number(process.argv[2]);
  const baseUrl='http://127.0.0.1:'+port;
  const props=await (await fetch(baseUrl+'/props')).json();
  if(props.default_generation_settings.n_ctx!==size)throw Error('Unexpected server size');
  const data=[];
  for(const {id,targetLang,subtitle} of select('dev')){
    const client=buildClient({...base,baseUrl,temperature:0,seed:1701,contextTokens:8192});
    const logs=[];
    const request=client.request.bind(client);
    client.request=async(endpoint,options)=>{
      const reply=await request(endpoint,options);
      logs.push({hash:hash(options.body),tokens:reply.usage?.prompt_tokens});
      return reply;
    };
    const texts=sub.toUnits(subtitle).slice(0,8).map(x=>x.text);
    const result=await client.translate({sourceLang:'EN',sourceName:'English',targetLang,
      targetName:targetLang==='RU'?'Russian':'French',texts,history:[]});
    data.push({id,logs,texts:result.texts});
  }
  write('runs/capacity-'+size,data);
}
if(require.main===module)main().catch(e=>{console.error(e.message);process.exitCode=1});
