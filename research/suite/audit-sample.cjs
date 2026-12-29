// Read only embedded text from one file per title. Run inside the app container.
const fs=require('node:fs');
const {execFileSync}=require('node:child_process');
const {createHash}=require('node:crypto');
const {parse}=require(process.cwd()+'/src/core/subtitle');
const state=()=>JSON.parse(fs.readFileSync('/data/state.json'));
const hash=s=>createHash('sha256').update('sample-v1:'+s).digest('hex');
const run=(cmd,args)=>execFileSync(cmd,args,{timeout:45000,maxBuffer:8000000,stdio:['ignore','pipe','pipe']});
const snapshot=state();
let count=0;
for(const id of Object.keys(snapshot.titles).sort((a,b)=>hash(b).localeCompare(hash(a)))){
  if(count===14)break;
  if(state().queue.length)throw Error('Queue busy');
  const f=Object.values(snapshot.titles[id].files).filter(f=>/\.mkv$/i.test(f.path)&&
    !snapshot.history.some(j=>j.type==='translate'&&j.filePath===f.path))
    .sort((a,b)=>hash(a.path).localeCompare(hash(b.path)))[0];
  if(!f)continue;
  try{
    const streams=JSON.parse(run('ffprobe',['-v','error','-show_streams','-of','json',f.path])).streams;
    const track=streams.filter(s=>s.codec_type==='subtitle'&&/^(eng|en)$/i.test(s.tags?.language)&&
      ['subrip','ass'].includes(s.codec_name)&&!s.disposition.forced&&!s.disposition.comment&&
      !/s&s|signs|songs|forced|commentary|translatarr|machine.translat/i.test(s.tags?.title||''))
      .sort((a,b)=>a.disposition.hearing_impaired-b.disposition.hearing_impaired)[0];
    if(!track)continue;
    const format=track.codec_name==='ass'?'ass':'srt';
    const text=run('ffmpeg',['-nostdin','-v','error','-i',f.path,'-t','360','-map','0:'+track.index,'-f',format,'pipe:1']).toString('utf8');
    const events=parse(text,format).events;
    const start=events.findIndex((e,i)=>{
      if(e.start<150e6)return false;
      const w=events.slice(i,i+10);
      return w.length===10&&w.every((r,k)=>r.lines.length<=2&&r.end>r.start&&
        !/song|kara|sign|opening|ending|credit|title/i.test(r.style||'')&&!/[♪♫♬]/u.test(r.lines.join(' '))&&
        (!k||r.start-w[k-1].end<=6e6));
    });
    if(start<0)continue;
    console.log(JSON.stringify({format,stream:track.index,events:events.slice(start,start+10),text,titleHash:hash(id)}));
    count++;
  }catch{ /* skip extraction failures without exposing paths */ }
}
