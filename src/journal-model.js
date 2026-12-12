/* V63: plain-text personal adventure journal, no HTML in stored content. */
(function(root){
  'use strict';
  const MAX_ENTRIES=300,MAX_BODY=12000,MAX_PAYLOAD=1000000;
  const empty=()=>({session:1,entries:[],sessions:[1]});
  const int=(v,min,max,fallback=min)=>Number.isInteger(v)?Math.max(min,Math.min(max,v)):fallback;
  const string=(v,n)=>typeof v==='string'?v.slice(0,n):'';
  function characterKey(slot){const n=Number(slot);return Number.isInteger(n)&&n>=1&&n<=100?String(n):null;}
  function characterNote(doc,slot){const key=characterKey(slot);return key?string(doc.npcNotes?.[key],8000):'';}
  function setCharacterNote(doc,slot,value){
    const key=characterKey(slot);if(!key||typeof value!=='string')return false;
    const body=string(value,8000);
    if(body===characterNote(doc,key))return false;
    if(body){doc.npcNotes??={};doc.npcNotes[key]=body;}
    else if(doc.npcNotes){delete doc.npcNotes[key];if(!Object.keys(doc.npcNotes).length)delete doc.npcNotes;}
    return true;
  }
  function clean(raw){
    const doc=empty(),ids=new Set();
    if(!raw||!Array.isArray(raw.entries))return doc;
    doc.session=int(raw.session,0,9999,1);
    doc.sessions=Array.isArray(raw.sessions)?[...new Set(raw.sessions.filter(n=>Number.isInteger(n)&&n>=1&&n<=9999))]:doc.session?[1,doc.session]:[];
    for(const entry of raw.entries.slice(0,MAX_ENTRIES)){
      if(!entry||typeof entry.id!=='string'||!entry.id||entry.id.length>80||ids.has(entry.id)||!['note','session'].includes(entry.type))continue;
      ids.add(entry.id);
      const e={id:entry.id,type:entry.type,session:int(entry.session,1,9999,1),title:string(entry.title,140),body:entry.type==='note'?string(entry.body,MAX_BODY):'',tags:entry.type==='note'?string(entry.tags,200):'',pinned:entry.type==='note'&&entry.pinned===true,gameMinutes:int(entry.gameMinutes,0,1000000000,null),createdAt:int(entry.createdAt,0,Number.MAX_SAFE_INTEGER,0),updatedAt:int(entry.updatedAt,0,Number.MAX_SAFE_INTEGER,0)};
      doc.entries.push(e);if(!doc.sessions.includes(e.session))doc.sessions.push(e.session);doc.session=Math.max(doc.session,e.session);
    }
    if(raw.sessionTitles&&typeof raw.sessionTitles==='object'){
      const titles={};for(const [k,v] of Object.entries(raw.sessionTitles)){
        const n=Number(k),title=string(v,100).trim();
        if(Number.isInteger(n)&&n>=1&&n<=doc.session&&String(n)===k&&title){titles[k]=title;if(!doc.sessions.includes(n))doc.sessions.push(n);}
      }
      if(Object.keys(titles).length)doc.sessionTitles=titles;
    }
    if(raw.npcNotes&&typeof raw.npcNotes==='object'&&!Array.isArray(raw.npcNotes)){
      for(const [key,value] of Object.entries(raw.npcNotes))if(characterKey(key)===key&&typeof value==='string')setCharacterNote(doc,key,value);
    }
    doc.sessions=[...new Set(doc.sessions)].sort((a,b)=>a-b);doc.session=doc.sessions.at(-1)||0;
    // Keep an independent journal calendar. Old timestamps remain intact.
    const dated=doc.entries.filter(e=>Number.isInteger(e.gameMinutes)&&e.gameMinutes>=0).map(e=>Math.floor(e.gameMinutes/1440));
    if(Number.isInteger(raw.dayOrigin)&&raw.dayOrigin>=0&&raw.dayOrigin<=Math.floor(1000000000/1440))doc.dayOrigin=raw.dayOrigin;
    else if(dated.length)doc.dayOrigin=Math.min(...dated);
    return doc;
  }
  function encode(doc){const payload=JSON.stringify(clean(doc));if(payload.length>MAX_PAYLOAD)throw Error('Журнал достиг лимита хранения.');return payload;}
  function decode(record){
    if(!record||!Number.isInteger(record.revision)||record.revision<1||typeof record.payload!=='string'||record.payload.length>MAX_PAYLOAD)return null;
    try{const parsed=JSON.parse(record.payload);if(!parsed||!Array.isArray(parsed.entries))return null;return {revision:record.revision,doc:clean(parsed)};}catch(e){return null;}
  }
  function add(doc,type,id,gameMinutes,now,session=doc.session){
    if(doc.entries.length>=MAX_ENTRIES||!['note','session'].includes(type)||!id||id.length>80||doc.entries.some(e=>e.id===id))return null;
    if(type==='session'){if(doc.session>=9999)return null;session=++doc.session;doc.sessions.push(session);}else if(!doc.sessions.includes(session))return null;
    const entry={id,type,session,title:type==='session'?'Сессия '+session:'',body:'',tags:'',pinned:false,gameMinutes:Number.isInteger(gameMinutes)?gameMinutes:null,createdAt:now,updatedAt:now};
    if(!Number.isInteger(doc.dayOrigin)&&Number.isInteger(entry.gameMinutes)&&entry.gameMinutes>=0)doc.dayOrigin=Math.floor(entry.gameMinutes/1440);
    doc.entries.push(entry);return entry;
  }
  function timeOfDay(minutes){
    if(!Number.isInteger(minutes)||minutes<0)return '';
    const hour=(minutes%1440)/60;
    if(hour<4)return 'Ночь';
    if(hour<5.5)return 'Перед рассветом';
    if(hour<7.5)return 'Рассвет';
    if(hour<11)return 'Утро';
    if(hour<13)return 'Полдень';
    if(hour<16)return 'День';
    if(hour<17)return 'Вечер';
    if(hour<19)return 'Закат';
    if(hour<20.5)return 'Сумерки';
    return 'Ночь';
  }
  function formatTime(minutes,doc=null){
    if(!Number.isInteger(minutes)||minutes<0)return '';
    const origin=Number.isInteger(doc?.dayOrigin)&&doc.dayOrigin>=0?doc.dayOrigin:0;
    const day=Math.max(1,Math.floor(minutes/1440)-origin+1);
    return 'День '+day+' · '+timeOfDay(minutes);
  }
  function sessionTitle(doc,n){return doc.sessionTitles?.[n]||'Сессия '+n;}
  function renameSession(doc,n,title){
    if(!Number.isInteger(n)||!doc.sessions.includes(n)||typeof title!=='string')return false;
    const value=title.trim().slice(0,100);
    if(value){doc.sessionTitles??={};doc.sessionTitles[n]=value;}
    else if(doc.sessionTitles){delete doc.sessionTitles[n];if(!Object.keys(doc.sessionTitles).length)delete doc.sessionTitles;}
    return true;
  }
  function moveNote(doc,id,n,now){
    const e=doc.entries.find(e=>e.type==='note'&&e.id===id);
    if(!e||!Number.isInteger(n)||!doc.sessions.includes(n))return false;
    e.session=n;e.updatedAt=now;return true;
  }
  function deleteSession(doc,n,removeNotes=false){
    if(!doc.sessions.includes(n))return false;
    const index=doc.sessions.indexOf(n),destination=doc.sessions[index-1]??doc.sessions[index+1]??null;
    const notes=doc.entries.filter(e=>e.type==='note'&&e.session===n);
    if(notes.length&&!removeNotes&&destination===null)return false;
    if(!removeNotes&&destination!==null)for(const e of notes)e.session=destination;
    doc.entries=doc.entries.filter(e=>e.session!==n);
    doc.sessions=doc.sessions.filter(x=>x!==n);
    if(doc.sessionTitles){delete doc.sessionTitles[n];if(!Object.keys(doc.sessionTitles).length)delete doc.sessionTitles;}
    doc.session=doc.sessions.at(-1)||0;
    return true;
  }
  function linkedNotes(doc,slot){
    if(!Number.isInteger(Number(slot))||Number(slot)<1||Number(slot)>100)return [];
    const token='[[npc:'+Number(slot)+']]';
    return doc.entries.filter(e=>e.type==='note'&&e.body.includes(token)).sort((a,b)=>a.session-b.session||a.createdAt-b.createdAt);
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
      else if((!onlyPinned||e.pinned)&&(matches(e,query,onlyPinned)||sessionTitle(doc,e.session).toLocaleLowerCase('ru').includes(String(query||'').trim().toLocaleLowerCase('ru'))))group(e.session).notes.push(e);
    }
    if(!query&&!onlyPinned){for(const n of doc.sessions)group(n);}
    return [...groups.values()].filter(g=>g.notes.length||(!query&&!onlyPinned)).sort((a,b)=>a.session-b.session);
  }
  const api={MAX_ENTRIES,MAX_BODY,MAX_PAYLOAD,empty,clean,encode,decode,add,formatTime,timeOfDay,matches,insert,timeline,sessionTitle,renameSession,moveNote,deleteSession,linkedNotes,characterNote,setCharacterNote};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.DndJournalModel=api;
})(typeof globalThis!=='undefined'?globalThis:this);
