/* 5e (2014) calculations and bounded character data. */
const text=(v,n)=>typeof v==='string'?v.slice(0,n):'';
const num=(v,min,max)=>typeof v==='number'&&Number.isFinite(v)&&v>=min&&v<=max?v:null;
const integer=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max?v:null;
const safeId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v)&&!['__proto__','constructor','prototype'].includes(v)?v:null;
export const uidValid=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v);
export const ABILITIES=['str','dex','con','int','wis','cha'];
export const LABELS={str:'Сила',dex:'Ловкость',con:'Телосложение',int:'Интеллект',wis:'Мудрость',cha:'Харизма'};
export const modifier=v=>Number.isFinite(v)?Math.floor((v-10)/2):null;
export function cleanItem(v){
  if(!v||!text(v.name,160).trim()||!safeId(v.id))return null;
  return {id:v.id,name:text(v.name,160).trim(),qty:integer(v.qty,0,100000)??1,weightLb:num(v.weightLb,0,100000),priceSp:num(v.priceSp,0,100000000),source:text(v.source,200),details:text(v.details,2000),carried:v.carried!==false};
}
const unique=(arr,fn,max)=>{const seen=new Set(),out=[];if(Array.isArray(arr))for(const raw of arr.slice(0,max)){const v=fn(raw);if(v&&!seen.has(v.id)){seen.add(v.id);out.push(v);}}return out;};
// Existing V64.1 imports already contain the weapon lines in features.
export function readAttacks(v){
  const supplied=unique(v.attacks,a=>{
    if(!a||!safeId(a.id)||!text(a.name,160).trim())return null;
    return {id:a.id,name:text(a.name,160),bonus:integer(a.bonus,-30,30),damage:text(a.damage,300),details:text(a.details,1000)};
  },80);
  if(supplied.length)return supplied;
  const out=[];
  for(const line of text(v.features,30000).split(/[\n;]/)){
    const match=line.trim().match(/^([^,\n]{1,100}?)\s+([+-]\d{1,2}),\s*(\d+[кkKdD]\d+[^\n;]*)$/u);
    if(!match)continue;
    const damage=match[3].split(/\.\s+(?=[А-ЯЁA-Z])/u)[0].replace(/\.$/,'');
    out.push({id:'attack-'+(out.length+1),name:match[1].trim(),bonus:Number(match[2]),damage,details:'По исходному листу'});
    if(out.length>=80)break;
  }
  return out;
}
// Campaign-specific pact magic; the imported four slots are already doubled.
export function isRain(v){return /^(?:rain|рэйн|рейн|рэйна|рейна)(?:\s|$|\()/iu.test(v?.name||'')&&/колдун|warlock/iu.test(v?.className||'');}
// PHB 2014 warlock table: campaign doubles slots, short rest restores the base count.
export function warlockSlots(level){return Number.isInteger(level)&&level>=1&&level<=20?(level===1?1:level<=10?2:level<=16?3:4):null;}
const SKILL_NAMES=['Акробатика','Анализ','Расследование','Атлетика','Восприятие','Внимательность','Выживание','Выступление','Запугивание','История','Ловкость рук','Магия','Медицина','Обман','Природа','Проницательность','Религия','Скрытность','Убеждение','Уход за животными','Обращение с животными','Уход за зверями'];
const skillPattern=new RegExp('(?:^|[\\s;,.•])('+SKILL_NAMES.join('|')+')\\s*[:=]?\\s*([+−–—-]?\\s*\\d{1,2})(?=$|[\\s;,.•])','giu');
const passivePattern=/Пассивн(?:ое|ая|ый)\s+(?:восприятие|внимательность|мудрость(?:\s*\((?:восприятие|внимательность)\))?)\s*[:=]?\s*([+−–—-]?\s*\d{1,2})/iu;
const initiativePattern=/Инициатива\s*[:=]?\s*([+−–—-]?\s*\d{1,2})/iu;
const signedNumber=v=>Number(String(v).replace(/[−–—]/g,'-').replace(/\s/g,''));
const scoreText=v=>v<0?'−'+Math.abs(v):'+'+v;
export function splitOverview(p){
  const source=(p.skills||'').replace(/\r/g,''),lines=source.split('\n').map(s=>s.trim()).filter(Boolean);
  const saves=[],skills=[],extra=[],proficiencies=[],seen=new Set();
  for(let line of lines){
    if(/^Спасброски\s*:/iu.test(line)){
      // Separate a following skills/proficiency heading if the importer used one line.
      const match=line.match(/^Спасброски\s*:\s*([\s\S]*?)(?=\s*(?:Навыки|Владения)\s*:|$)/iu);
      saves.push(...(match?.[1]||'').replace(/[.;]+$/,'').split(/[,;]\s*/).filter(Boolean));
      line=line.slice(match?.[0].length||line.length).trim();if(!line)continue;
    }
    line=line.replace(passivePattern,' ').replace(initiativePattern,' ');
    const matches=[...line.matchAll(skillPattern)];
    for(const m of matches){const key=m[1].toLocaleLowerCase('ru');if(!seen.has(key)){seen.add(key);skills.push(m[1]+' '+scoreText(signedNumber(m[2])));}}
    const remaining=line.replace(skillPattern,' ').replace(/(?:^|\s)Навыки\s*:\s*/giu,' ').replace(passivePattern,' ').replace(initiativePattern,' ').replace(/^\s*[;,.•:\s]+|[;,.•:\s]+$/g,'').trim();
    if(!remaining||/^(?:Навыки|Владения)$/iu.test(remaining))continue;
    // Passive/initiative lines may also carry hit dice, inspiration or XP.
    if(matches.length&&/^[\s;,.•:+−–—-]*$/u.test(remaining))continue;
    if(/^(?:Пассивн|Инициатива|Вдохновение|Опыт|Кост[ьи]|\d+\/\d+\s*к\d+)/iu.test(remaining))extra.push(remaining);
    else proficiencies.push(remaining);
  }
  const statSource=source+'\n'+(p.features||'');
  const ini=statSource.match(initiativePattern),pass=statSource.match(passivePattern);
  const perception=skills.find(s=>/^(?:Восприятие|Внимательность)\s/iu.test(s));
  const perceptionBonus=perception?.match(/([+−–—-]\d+)$/u);
  const initiative=integer(p.initiative,-30,50)??(ini?signedNumber(ini[1]):modifier(p.abilities?.dex));
  const passivePerception=integer(p.passivePerception,0,99)??(pass?signedNumber(pass[1]):perceptionBonus?10+signedNumber(perceptionBonus[1]):null);
  return {saves,skills,extra,proficiencies,initiative,passivePerception,alignment:p.alignment||p.features?.match(/^Мировоззрение:\s*([^\n]+)/mu)?.[1]||''};
}
export function cleanFeatures(v){
  let s=text(v.features,30000);
  const rain=isRain(v),ven=/^(?:вениамин|veniamin|venjamin)(?:\s|$|\()/iu.test(v.name||'');
  if(ven||rain){
    // Imported editorial notes are not game abilities. Preserve earlier actual character text.
    s=s.replace(/(?:^|\n)\s*Уточнения по исходному листу\s*:[\s\S]*$/iu,'');
  }
  if(rain){
    s=s.replace(/Истощение\s*1\s*:\s*помеха\s+(?:на|при)\s+провер(?:ки|ках|ку|ка)\s+характеристик(?:\s*\([^)]*\))?\.?\s*/giu,'')
      .replace(/Кости хитов\s*(?::|\s+к\d+\s*,?)\s*(?:0 доступных|в листе записано, что осталось 0)[^.\n]*(?:\.(?=\s|$))?/giu,'')
      .replace(/(?:^|\n)\s*Плащ защиты отдан Анмору;[^\n]*/giu,'')
      .replace(/(?:^|\n)\s*(?:В листе 4 отметки магии договора II|Четыре ячейки магии договора II круга обозначены в листе|Магия договора: четыре ячейки II круга; короткий отдых)[^\n]*/giu,'');
  }
  if(ven){
    s=s.replace(/(?:^|\n)\s*Ячейки I:\s*4,\s*II:\s*3\.[^\n]*/giu,'')
      .replace(/(?:^|\n)\s*Кольчуга учтена как обычная[^\n]*/giu,'')
      .replace(/(?:^|\n)\s*Предыстория сохранена полностью из предыдущего PDF[^\n]*/giu,'');
  }
  return s.replace(/\n[ \t]*\n[ \t]*\n/g,'\n\n').trim();
}
export function cleanProfile(v={}){
  const abilities={};for(const k of ABILITIES)abilities[k]=integer(v.abilities?.[k],1,30);
  const pools=unique(v.pools,p=>{if(!p||!safeId(p.id)||!integer(p.level,1,9)||!integer(p.max,1,30))return null;const rain=isRain(v)&&p.id==='pact',base=rain?warlockSlots(v.warlockLevel??v.level):null,max=base?base*2:p.max;return {id:p.id,level:p.level,max,name:rain?'Магия договора':text(p.name,100),reset:rain||p.reset==='short'?'short':'long',...(rain?{shortRecovery:base??Math.floor(max/2)}:integer(p.shortRecovery,1,max)?{shortRecovery:p.shortRecovery}:{})};},24);
  const resources=unique(v.resources,r=>{
    if(!r||!safeId(r.id)||!text(r.name,160).trim()||!integer(r.max,1,1000))return null;
    return {id:r.id,name:text(r.name,160),max:r.max,initialUsed:integer(r.initialUsed,0,r.max)??0,reset:['short','long','manual'].includes(r.reset)?r.reset:'long',details:text(r.details,2000)};
  },80);
  const spells=unique(v.spells,p=>{if(!p||!safeId(p.id)||!text(p.name,160).trim()||integer(p.level,0,9)===null)return null;return {id:p.id,name:text(p.name,160),level:p.level,school:text(p.school,80),casting:text(p.casting,120),range:text(p.range,120),duration:text(p.duration,120),components:text(p.components,180),description:text(p.description,6000),source:text(p.source,200),ritual:p.ritual===true,concentration:p.concentration===true,atWill:p.atWill===true,poolIds:Array.isArray(p.poolIds)?p.poolIds.filter(id=>pools.some(x=>x.id===id)).slice(0,24):[],resourceIds:Array.isArray(p.resourceIds)?p.resourceIds.filter(id=>resources.some(x=>x.id===id)).slice(0,20):[]};},250);
  return {name:text(v.name,120),race:text(v.race,120),className:text(v.className,120),level:integer(v.level,1,20),warlockLevel:integer(v.warlockLevel,1,20),initiative:integer(v.initiative,-30,50),passivePerception:integer(v.passivePerception,0,99),background:text(v.background,120),abilities,ac:integer(v.ac,0,99),maxHp:integer(v.maxHp,1,9999),initialHp:integer(v.initialHp,0,integer(v.maxHp,1,9999)??9999),exhaustion:integer(v.exhaustion,0,6)??0,notes:text(v.notes,30000),attacks:readAttacks(v),restSince:integer(v.restSince,0,Number.MAX_SAFE_INTEGER)??0,speedFt:num(v.speedFt,0,500),proficiency:integer(v.proficiency,0,20),spellDC:integer(v.spellDC,0,99),spellAttack:integer(v.spellAttack,-30,30),size:['tiny','small','medium','large','huge','gargantuan'].includes(v.size)?v.size:'medium',carryMultiplier:num(v.carryMultiplier,.125,16)??1,jumpMultiplier:num(v.jumpMultiplier,.125,16)??1,alignment:text(v.alignment,120),backstory:text(v.backstory,30000),features:cleanFeatures(v),skills:text(v.skills,12000),source:text(v.source,200),inventory:unique(v.inventory,cleanItem,400),gold:integer(v.gold,0,100000000)??0,silver:integer(v.silver,0,100000000)??0,pools,spells,resources};
}
export function cleanState(raw,p){
  const used={};for(const pool of p.pools)used[pool.id]=integer(raw?.used?.[pool.id],0,pool.max)??0;
  const resourceUsed={};for(const r of p.resources||[])resourceUsed[r.id]=integer(raw?.resourceUsed?.[r.id],0,r.max)??r.initialUsed;
  return {hp:p.maxHp===null?null:integer(raw?.hp,0,p.maxHp)??integer(p.initialHp,0,p.maxHp)??p.maxHp,exhaustion:integer(raw?.exhaustion,0,6)??p.exhaustion??0,resourceUsed,restApplied:{long:integer(raw?.restApplied?.long,0,Number.MAX_SAFE_INTEGER)??p.restSince??0,short:integer(raw?.restApplied?.short,0,Number.MAX_SAFE_INTEGER)??p.restSince??0},tempHp:integer(raw?.tempHp,0,9999)??0,inventory:unique(Array.isArray(raw?.inventory)?raw.inventory:p.inventory,cleanItem,400),gold:integer(raw?.gold,0,100000000)??p.gold,silver:integer(raw?.silver,0,100000000)??p.silver,used};
}
export function decode(raw,p=null){if(!raw||!Number.isInteger(raw.revision)||raw.revision<1||typeof raw.payload!=='string'||raw.payload.length>700000)return null;try{const v=JSON.parse(raw.payload);return {revision:raw.revision,value:p?cleanState(v,p):cleanProfile(v)};}catch(e){return null;}}
export function capacity(p){const strength=p.abilities.str;if(strength===null)return null;const factor={tiny:.5,small:1,medium:1,large:2,huge:4,gargantuan:8}[p.size]??1;return strength*15*factor*p.carryMultiplier;}
export function jumps(p){const strength=p.abilities.str;if(strength===null)return null;const long=strength*p.jumpMultiplier,high=Math.max(0,3+modifier(strength))*p.jumpMultiplier;return {standing:long/2,running:long,highStanding:high/2,highRunning:high,runup:10};}
export function totals(s){let weight=0,value=0,unknownWeight=0,unknownValue=0;for(const i of s.inventory){if(!i.qty)continue;if(i.carried){if(i.weightLb===null)unknownWeight++;else weight+=i.qty*i.weightLb;}if(i.priceSp===null)unknownValue++;else value+=i.qty*i.priceSp;}return {weight:weight+(s.gold+s.silver)/50,value,unknownWeight,unknownValue};}
export function money(sp){if(sp===null)return '—';const g=Math.floor(sp/10),s=Math.round((sp-g*10)*100)/100;return (g?g+' зм':'')+(g&&s?' ':'')+(s||!g?s+' см':'');}
export function slotChange(s,p,id,delta){const pool=p.pools.find(x=>x.id===id);if(!pool||![1,-1].includes(delta))return false;const n=s.used[id]+delta;if(n<0||n>pool.max)return false;s.used[id]=n;return true;}
export function resourceChange(s,p,id,delta){const r=(p.resources||[]).find(x=>x.id===id);if(!r||![1,-1].includes(delta))return false;const n=s.resourceUsed[id]+delta;if(n<0||n>r.max)return false;s.resourceUsed[id]=n;return true;}
export function rest(s,p,kind){if(!['short','long'].includes(kind))return false;for(const pool of p.pools)if(kind==='long'||pool.reset==='short')s.used[pool.id]=kind==='short'&&pool.shortRecovery?Math.max(0,s.used[pool.id]-pool.shortRecovery):0;for(const r of p.resources||[])if(r.reset!=='manual'&&(kind==='long'||r.reset==='short'))s.resourceUsed[r.id]=0;return true;}
export function applyRestEvent(s,p,e,uid){
  if(e.kind==='long'&&Number.isFinite(e.gameHour)){
    let eligible=[];try{eligible=JSON.parse(e.eligibleUids);}catch{}
    if(!Array.isArray(eligible)||!eligible.includes(uid)||s.hp===0)return false;
    rest(s,p,'long');
    if(p.maxHp!==null)s.hp=p.maxHp;
    s.tempHp=0;
    // Exhaustion is managed manually by players, including after long rests.
    return true;
  }
  return rest(s,p,e.kind);
}
export function eligiblePools(p,spell){if(spell.level===0||spell.atWill)return [];return p.pools.filter(x=>x.level>=spell.level&&(!spell.poolIds.length||spell.poolIds.includes(x.id)));}

// A durable per-kind cursor makes repeated snapshots and two devices idempotent.
export function latestRests(raw){
  const result={long:0,short:0};
  if(raw&&typeof raw==='object')for(const e of Object.values(raw)){
    if(e&&['long','short'].includes(e.kind)&&Number.isSafeInteger(e.completedAt)&&e.completedAt>0)result[e.kind]=Math.max(result[e.kind],e.completedAt);
  }
  return result;
}
export function restHistory(raw){
  return Object.values(raw||{}).filter(e=>e&&['long','short'].includes(e.kind)&&Number.isSafeInteger(e.completedAt)&&e.completedAt>0).sort((a,b)=>a.completedAt-b.completedAt);
}
export function applyRests(s,p,latest,history,uid=null){
  let changed=false;
  if(Array.isArray(history)){
    for(const e of history){
      const at=e.completedAt,kind=e.kind;
      if(at<=Math.max(s.restApplied[kind]||0,p.restSince||0))continue;
      // A newer applied long rest supersedes earlier short rests.
      if(kind!=='short'||at>(s.restApplied.long||0))applyRestEvent(s,p,e,uid);
      s.restApplied[kind]=at;changed=true;
    }
    return changed;
  }
  for(const kind of ['long','short']){
    const at=latest?.[kind]||0;
    if(at>Math.max(s.restApplied[kind]||0,p.restSince||0)){
      rest(s,p,kind);s.restApplied[kind]=at;changed=true;
    }
  }
  return changed;
}
export function jumpCosts(j){
  return {standing:j.standing,running:j.running+j.runup,highStanding:j.highStanding,highRunning:j.highRunning+j.runup};
}

/* Update only the two GM-controlled spell statistics, preserving the raw
   profile payload and checking its revision. Never touch dynamic state. */
export function patchSpellCombatRecord(raw,expected,spellAttack,spellDC){
  if(!decode(raw)||raw.revision!==expected||expected>=2147483647)return undefined;
  if(spellAttack!==null&&integer(spellAttack,-30,30)===null)return undefined;
  if(spellDC!==null&&integer(spellDC,0,99)===null)return undefined;
  const original=JSON.parse(raw.payload);
  if(!original||typeof original!=='object'||Array.isArray(original))return undefined;
  const payload=JSON.stringify({...original,spellAttack,spellDC});
  if(payload.length>700000)return undefined;
  return {revision:expected+1,payload};
}
