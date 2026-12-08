/* V63: plain-text personal adventure journal, no HTML in stored content. */
(function(root){
  'use strict';
  const MAX_ENTRIES=300,MAX_BODY=12000,MAX_PAYLOAD=1000000;
  const empty=()=>({session:1,entries:[]});
  const int=(v,min,max,fallback=min)=>Number.isInteger(v)?Math.max(min,Math.min(max,v)):fallback;
  const string=(v,n)=>typeof v==='string'?v.slice(0,n):'';
  function clean(raw){
    const doc=empty(),ids=new Set();
    if(!raw||!Array.isArray(raw.entries))return doc;
    doc.session=int(raw.session,1,9999,1);
    for(const entry of raw.entries.slice(0,MAX_ENTRIES)){
      if(!entry||typeof entry.id!=='string'||!entry.id||entry.id.length>80||ids.has(entry.id)||!['note','session'].includes(entry.type))continue;
      ids.add(entry.id);
      const e={id:entry.id,type:entry.type,session:int(entry.session,1,9999,1),title:string(entry.title,140),body:entry.type==='note'?string(entry.body,MAX_BODY):'',tags:entry.type==='note'?string(entry.tags,200):'',pinned:entry.type==='note'&&entry.pinned===true,gameMinutes:int(entry.gameMinutes,0,1000000000,null),createdAt:int(entry.createdAt,0,Number.MAX_SAFE_INTEGER,0),updatedAt:int(entry.updatedAt,0,Number.MAX_SAFE_INTEGER,0)};
      doc.entries.push(e);doc.session=Math.max(doc.session,e.session);
    }
    return doc;
  }
  function encode(doc){const payload=JSON.stringify(clean(doc));if(payload.length>MAX_PAYLOAD)throw Error('Журнал достиг лимита хранения.');return payload;}
  function decode(record){
    if(!record||!Number.isInteger(record.revision)||record.revision<1||typeof record.payload!=='string'||record.payload.length>MAX_PAYLOAD)return null;
    try{const parsed=JSON.parse(record.payload);if(!parsed||!Array.isArray(parsed.entries))return null;return {revision:record.revision,doc:clean(parsed)};}catch(e){return null;}
  }
  function add(doc,type,id,gameMinutes,now){
    if(doc.entries.length>=MAX_ENTRIES||!['note','session'].includes(type)||!id||id.length>80||doc.entries.some(e=>e.id===id))return null;
    if(type==='session'){if(doc.session>=9999)return null;doc.session++;}
    const entry={id,type,session:doc.session,title:type==='session'?'Сессия '+doc.session:'',body:'',tags:'',pinned:false,gameMinutes:Number.isInteger(gameMinutes)?gameMinutes:null,createdAt:now,updatedAt:now};
    doc.entries.push(entry);return entry;
  }
  function formatTime(minutes){
    if(!Number.isInteger(minutes)||minutes<0)return '';
    const hh=Math.floor(minutes/60)%24,mm=minutes%60;
    return 'День '+(Math.floor(minutes/1440)+1)+' · '+String(hh).padStart(2,'0')+':'+String(mm).padStart(2,'0');
  }
  function matches(entry,q,pinned=false){
    return (!pinned||entry.pinned)&&[entry.title,entry.body,entry.tags,'сессия '+entry.session].join(' ').toLocaleLowerCase('ru').includes(String(q||'').trim().toLocaleLowerCase('ru'));
  }
  function insert(text,start,end,prefix,suffix='',placeholder='текст'){
    const selected=text.slice(start,end)||placeholder;
    const value=text.slice(0,start)+prefix+selected+suffix+text.slice(end);
    return {value,from:start+prefix.length,to:start+prefix.length+selected.length};
  }
  function timeline(doc,query='',onlyPinned=false){
    const groups=new Map();
    const group=n=>{if(!groups.has(n))groups.set(n,{session:n,marker:null,notes:[]});return groups.get(n);};
    for(const e of doc.entries){
      if(e.type==='session')group(e.session).marker=e;
      else if(matches(e,query,onlyPinned))group(e.session).notes.push(e);
    }
    if(!query&&!onlyPinned)group(doc.session);
    return [...groups.values()].filter(g=>g.notes.length||(!query&&!onlyPinned)).sort((a,b)=>a.session-b.session);
  }
  const api={MAX_ENTRIES,MAX_BODY,MAX_PAYLOAD,empty,clean,encode,decode,add,formatTime,matches,insert,timeline};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DndJournalModel=api;
})(typeof globalThis!=='undefined'?globalThis:this);
