'use strict';
const {samples,sub,read,write,root,fs,path}=require('./common.cjs');
for (const {id,language} of samples()) {
  if(!language)continue;
  const raw=read('inputs/'+id);
  const data=raw.events.some(e=>/title/i.test(e.style||'')||/[♪♫♬]/u.test(e.lines.join(' ')));
  if(!data)continue;
  if(fs.existsSync(path.join(root,'inputs/'+id+'-profile.json')))throw Error('Already translated');
  const clip=sub.parse(raw.text,raw.format).events.filter(e => e.start>=60e6 && e.end<270e6 && e.lines.length<=2 &&
    !/song|kara|sign|opening|ending|credit|title/i.test(e.style||'') && !/[♪♫♬]/u.test(e.lines.join(' ')));
  for(const gap of [3,4]){
    const i=clip.findIndex((_,i)=>{
      const w=clip.slice(i,i+9);
      return w.length===9&&w.every((e,k)=>!k||e.start-w[k-1].end<=gap*1e6)&&w.some(e=>e.lines.length===2);
    });
    if(i<0)continue;
    write('inputs/'+id+'-before',raw);
    fs.writeFileSync(path.join(root,'inputs/'+id+'.json'),JSON.stringify({...raw,events:clip.slice(i,i+9),gap}));
    console.log(id,gap);
    break;
  }
}
