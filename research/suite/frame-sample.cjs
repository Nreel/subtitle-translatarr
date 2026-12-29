// Run in the Ubuntu container. Read embedded English and midpoint frames only.
const fs=require('node:fs');
const {parse}=require(process.cwd()+'/src/core/subtitle');
const {execFileSync}=require('node:child_process');
const hash=x=>require('node:crypto').createHash('sha256').update('frames-v1:'+x).digest('hex');
const state=()=>JSON.parse(fs.readFileSync('/data/state.json'));
const snapshot=state();
const idle=()=>{if(state().queue.length)throw Error('Queue busy')};
const run=(cmd,args)=>execFileSync(cmd,args,{stdio:['ignore','pipe','pipe'],timeout:60000,maxBuffer:8e6});
const order=(a,b)=>hash(a).localeCompare(hash(b));
let count=0;
for(const id of Object.keys(snapshot.titles).sort(order)){
  if(count===8)break;
  idle();
  const [file]=Object.values(snapshot.titles[id].files).map(x=>x.path).filter(p=>/\.mkv$/i.test(p)&&
    !snapshot.history.some(j=>j.type==='translate'&&j.filePath===p)).sort(order);
  if(!file)continue;
  try{
    const streams=JSON.parse(run('ffprobe',['-v','error','-show_streams','-of','json',file])).streams;
    const track=streams.filter(s=>s.codec_type==='subtitle'&&/^(eng|en)$/i.test(s.tags?.language)&&
      ['subrip','ass'].includes(s.codec_name)&&!s.disposition.forced&&!s.disposition.comment&&
      !/s&s|signs|songs|forced|commentary|translatarr|machine.translat/i.test(s.tags?.title||''))
      .sort((a,b)=>a.disposition.hearing_impaired-b.disposition.hearing_impaired)[0];
    if(!track)continue;
    const format=track.codec_name==='ass'?'ass':'srt';
    const args=['-nostdin','-loglevel','error'];
    const text=run('ffmpeg',[...args,'-i',file,'-t','680','-map','0:'+track.index,'-f',format,'pipe:1']).toString('utf8');
    const all=parse(text,format).events;
    const k=all.findIndex((e,i)=>{
      if(e.start<365e6)return false;
      const w=all.slice(i,i+6);
      return w.length===6&&w.every((r,j)=>r.end>r.start&&r.lines.length<=2&&
        !/song|kara|sign|opening|ending|credit|title/i.test(r.style||'')&&
        !/[♪♫♬]|^\s*[-–—]/u.test(r.lines.join(' '))&&(!j||(r.start>=w[j-1].end&&r.start-w[j-1].end<=3e6)))&&
        w.some((r,j)=>j&&r.start-w[j-1].end<=1e6&&/^[a-z]/.test(r.lines[0])&&!/[.!?…]["'”]?$/.test(w[j-1].lines.at(-1)))&&
        w.some(r=>/\b(I|you|your|my|we|it|that|this)\b/i.test(r.lines.join(' ')));
    });
    if(k<0)continue;
    const events=all.slice(k,k+6).map(({start,end,lines})=>({start,end,lines}));
    const frames=events.map(e=>{
      idle();
      return run('ffmpeg',[...args,'-ss',String((e.start+e.end)/2e6),'-i',file,'-map','0:V:0','-frames:v','1',
        '-vf','scale=320:180:force_original_aspect_ratio=decrease,pad=320:180:(ow-iw)/2:(oh-ih)/2',
        '-c:v','mjpeg','-q:v','3','-f','image2pipe','pipe:1']);
    });
    if(frames.some(x=>x.length<500))continue;
    const sheet=execFileSync('ffmpeg',[...args,'-f','image2pipe','-framerate','1','-c:v','mjpeg','-i','pipe:0',
      '-vf','tile=3x2','-frames:v','1','-c:v','mjpeg','-q:v','3','-f','image2pipe','pipe:1'],
      {input:Buffer.concat(frames),timeout:15000,stdio:['pipe','pipe','pipe']});
    if(!sheet.length)continue;
    console.log(JSON.stringify({id:'V'+(++count),titleHash:hash(id),stream:track.index,events,sheet:sheet.toString('base64')}));
  }catch{idle()}
}
