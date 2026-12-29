'use strict';
const {fs,root,path,write}=require('./common.cjs');
const {execFileSync}=require('node:child_process');
const host=process.argv[2];
if(!host||!/^[a-z0-9][a-z0-9.-]*$/i.test(host))throw Error('Provide a configured SSH host alias');
const folder=path.join(root,'inputs');
fs.mkdirSync(folder,{recursive:true});
if(fs.readdirSync(folder).some(x=>/^R(en|ja)/.test(x)))throw Error('Use a new empty dataset');
const raw=execFileSync('ssh',['-T',host,'docker exec -i subtitle-translatarr node -'],{
  input:fs.readFileSync(path.join(__dirname,'sample.cjs')),maxBuffer:150e6,encoding:'utf8',
});
const count={ja:0,en:0};
for(const line of raw.trim().split('\n').filter(Boolean)){
  const {audio,...row}=JSON.parse(line);
  if(!Object.hasOwn(count,row.language))throw Error('Unknown audio');
  const id='R'+row.language+count[row.language]++;
  fs.writeFileSync(path.join(folder,id+'.flac'),Buffer.from(audio,'base64'),{flag:'wx'});
  write('inputs/'+id,row);
}
if(count.ja!==4||count.en!==4)throw Error('Incomplete sample');
require('./clean.cjs');
