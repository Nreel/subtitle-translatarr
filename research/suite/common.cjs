'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const sub = require('../../src/core/subtitle');
const { buildClient } = require('../../src/core/backends');
const root = path.resolve(__dirname,'../../data/research-v1');
const hash = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const read = file => JSON.parse(fs.readFileSync(path.join(root,file+'.json'),'utf8'));
const write = (file,data) => {
  const destination = path.join(root,file+'.json');
  fs.mkdirSync(path.dirname(destination),{recursive:true});
  fs.writeFileSync(destination,JSON.stringify(data),{flag:'wx'});
};
const base = {baseUrl:'http://127.0.0.1:8780',model:'gemma-4-26b-a4b-qat-ud-q4_k_xl',
  maxLines:8, historyLines:12, contextTokens:128000, temperature:1, topP:0.95, topK:64, reasoning:'off'};
async function ready() {
  const models = await (await fetch(base.baseUrl+'/v1/models',{signal:AbortSignal.timeout(5000)})).json();
  if (!models.data.some(m => m.id === base.model && m.max_model_len >= base.contextTokens)) throw Error('Check Gemma profile');
}
function samples() {
  const rows = require('../datasets/dialogue.json').map(({id,lines,targetLang}) => {
    const events = [];
    for (let i=0;i<lines.length;i++) {
      const start = events.length * 2400000;
      events.push({start,end:start+2000000,lines:i===4 ? [lines[i],lines[++i]] : [lines[i]]});
    }
    return {id,targetLang,subtitle:{format:'srt',events}};
  });
  if (!fs.existsSync(path.join(root,'inputs'))) return rows;
  for (const file of fs.readdirSync(path.join(root,'inputs')).sort()) {
    if (!/^R(en|ja)\d\.json$/.test(file)) continue;
    const id = file.split('.')[0];
    const {events,language} = read('inputs/'+id);
    const targetLang = (Number(id.at(-1)) + Number(language==='ja'))%2 ? 'FR' : 'RU';
    rows.push({id,targetLang,language,subtitle:{format:'srt',events:events.map(({start,end,lines})=>({start,end,lines}))}});
  }
  return rows;
}
module.exports = {fs,path,sub,root,read,write,hash,base,ready,buildClient,samples};
