// Read-only script sent to the Ubuntu app container with prior sample fingerprints.
'use strict';
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {parse,toUnits}=require(process.cwd()+'/src/core/subtitle');
const hash=s=>createHash('sha256').update(s).digest('hex');
const order=s=>hash('holdout-1:'+s);
const state=()=>JSON.parse(fs.readFileSync('/data/state.json'));
const index=state();
const run=(cmd,args)=>execFileSync(cmd,args,{timeout:90000,maxBuffer:1e7,stdio:['ignore','pipe','pipe']});
const known=JSON.parse(process.argv[2]);
const counts={titles:0,missing:0,ineligible:0,excluded:0,noWindow:0,failed:0,eligible:0};
const matched=new Set(),seen=new Set();
const idle=()=>{if(state().queue.length)throw Error('Queue busy')};
const prior=x=>hash('sample-v1:'+x);
const clean=e=>e.lines.length<=2&&e.end>e.start&&e.lines.every(s=>s.trim())&&
  !/kara|song|sign|opening|ending|credit|title/i.test(e.style||'')&&!/[♪♫♬]/u.test(e.lines.join(' '));
for(const id of Object.keys(index.titles).sort((a,b)=>order(a).localeCompare(order(b)))){
  if(known.outside?.includes(order(id)))continue;
  const until=known.earlier?.[order(id)];
  if(known.earlier&&!until)continue;
  const last=known.outside||until?1:known.followup?.[order(id)];
  if(known.followup&&!last)continue;
  idle();
  counts.titles++;
  const [f]=Object.values(index.titles[id].files).filter(f=>/\.mkv$/i.test(f.path)&&
    !index.history.some(j=>j.type==='translate'&&j.filePath===f.path))
    .sort((a,b)=>prior(a.path).localeCompare(prior(b.path)));
  if(!f){counts.missing++;continue}
  try{
    const streams=JSON.parse(run('ffprobe',['-v','error','-show_streams','-of','json',f.path])).streams;
    const track=streams.filter(s=>s.codec_type==='subtitle'&&/^(eng|en)$/i.test(s.tags?.language)&&
      ['subrip','ass'].includes(s.codec_name)&&!s.disposition.forced&&!s.disposition.comment&&
      !/s&s|signs|songs|forced|commentary|translatarr|machine.translat/i.test(s.tags?.title||''))
      .sort((a,b)=>a.disposition.hearing_impaired-b.disposition.hearing_impaired)[0];
    if(!track){counts.ineligible++;continue}
    const format=track.codec_name==='ass'?'ass':'srt';
    const old=!last&&(known.audit.includes(prior(id))||known.frames.includes(hash('frames-v1:'+id)));
    const plan=known.windows?.[order(id)];
    const offset=plan?410:known.lookahead?75:until?300:known.outside?570+parseInt(order(id).slice(8,12),16)%180:
      last?Math.max(Math.ceil(last/1e6)+60,840+parseInt(order(id).slice(4,8),16)%120):0;
    const seek=last?['-ss',String(offset),'-copyts']:[];
    const endAt=until||(last?offset+350:1080);
    const limit=last?['-to',String(endAt)]:['-t',old?'280':'1080'];
    const text=run('ffmpeg',['-nostdin','-v','error',...seek,'-i',f.path,...limit,
      '-map','0:'+track.index,'-f',format,'pipe:1']).toString('utf8');
    const events=parse(text,format).events;
    const fingerprints=new Set(events.map(e=>hash(JSON.stringify([e.start,e.end,e.lines]))));
    const hits=last?[]:known.original.filter(list=>list.filter(x=>fingerprints.has(x)).length>=4);
    hits.forEach(list=>matched.add(list[0]));
    if(old||hits.length){counts.excluded++;continue}
    const from=(offset||480+parseInt(order(id).slice(0,4),16)%300)*1e6;
    const size=plan?12:10;
    const match=(e,i)=>{
      if(e.start<from)return false;
      const w=events.slice(i,i+size);
      if(plan&&plan.blocked.some(([a,b])=>e.start<b&&w.at(-1).end>a))return false;
      if(known.lookahead&&w.slice(0,6).flatMap(x=>x.lines).length>8)return false;
      return w.length===size&&w.every((x,k)=>clean(x)&&x.end<=endAt*1e6&&
        (!k||x.start>=w[k-1].end&&x.start-w[k-1].end<=(plan?(k>4&&k<8?3:60):6)*1e6))&&
        !seen.has(hash(JSON.stringify(w.map(x=>x.lines))))&&
        toUnits({format:'srt',events:w}).length===w.flatMap(x=>x.lines).length;
    };
    const gap=(i,k)=>events[i+k].start-events[i+k-1].end>3e6;
    const start=plan?[ [plan.edge],[12-plan.edge],[1,2,3,9,10,11],null ]
      .map(edges=>events.findIndex((e,i)=>match(e,i)&&(!edges||edges.some(k=>gap(i,k)))))
      .find(i=>i>=0)??-1:events.findIndex(match);
    if(start<0){counts.noWindow++;continue}
    counts.eligible++;
    const clip=events.slice(start,start+size).map(({start,end,lines})=>({start,end,lines}));
    seen.add(hash(JSON.stringify(clip.map(x=>x.lines))));
    if(counts.eligible<=32)console.log(JSON.stringify({titleHash:order(id),stream:track.index,format,events:clip}));
  }catch{counts.failed++}
}
idle();
console.log(JSON.stringify({counts,originalMatched:matched.size}));
