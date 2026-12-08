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
export function splitOverview(p){
  const lines=(p.skills||'').split('\n').map(s=>s.trim()).filter(Boolean);
  const saves=[],skills=[],extra=[],proficiencies=[];
  for(const line of lines){
    if(/^Спасброски\s*:/iu.test(line)){saves.push(...line.replace(/^Спасброски\s*:\s*/iu,'').replace(/\.$/,'').split(/[,;]\s*/));continue;}
    if(/^(?:Акробатика|Атлетика|Анализ)\s/iu.test(line)){skills.push(...line.replace(/\.$/,'').split(/;\s*/));continue;}
    if(/^(?:Пассивн|Инициатива|Вдохновение|Опыт|Кост[ьи])/iu.test(line)){extra.push(line);continue;}
    proficiencies.push(line);
  }
  return {saves,skills,extra,proficiencies,alignment:p.alignment||p.features?.match(/^Мировоззрение:\s*([^\n]+)/mu)?.[1]||''};
}
export function cleanProfile(v={}){
  const abilities={};for(const k of ABILITIES)abilities[k]=integer(v.abilities?.[k],1,30);
  const pools=unique(v.pools,p=>{if(!p||!safeId(p.id)||!integer(p.level,1,9)||!integer(p.max,1,30))return null;const rain=isRain(v)&&p.id==='pact';return {id:p.id,level:p.level,max:rain&&v.level===4?4:p.max,name:rain?'Магия договора':text(p.name,100),reset:rain||p.reset==='short'?'short':'long',...(rain?{shortRecovery:2}:integer(p.shortRecovery,1,p.max)?{shortRecovery:p.shortRecovery}:{})};},24);
  const resources=unique(v.resources,r=>{
    if(!r||!safeId(r.id)||!text(r.name,160).trim()||!integer(r.max,1,1000))return null;
    return {id:r.id,name:text(r.name,160),max:r.max,initialUsed:integer(r.initialUsed,0,r.max)??0,reset:['short','long','manual'].includes(r.reset)?r.reset:'long',details:text(r.details,2000)};
  },80);
  const spells=unique(v.spells,p=>{if(!p||!safeId(p.id)||!text(p.name,160).trim()||integer(p.level,0,9)===null)return null;return {id:p.id,name:text(p.name,160),level:p.level,school:text(p.school,80),casting:text(p.casting,120),range:text(p.range,120),duration:text(p.duration,120),components:text(p.components,180),description:text(p.description,6000),source:text(p.source,200),ritual:p.ritual===true,concentration:p.concentration===true,atWill:p.atWill===true,poolIds:Array.isArray(p.poolIds)?p.poolIds.filter(id=>pools.some(x=>x.id===id)).slice(0,24):[],resourceIds:Array.isArray(p.resourceIds)?p.resourceIds.filter(id=>resources.some(x=>x.id===id)).slice(0,20):[]};},250);
  return {name:text(v.name,120),race:text(v.race,120),className:text(v.className,120),level:integer(v.level,1,20),background:text(v.background,120),abilities,ac:integer(v.ac,0,99),maxHp:integer(v.maxHp,1,9999),initialHp:integer(v.initialHp,0,integer(v.maxHp,1,9999)??9999),exhaustion:integer(v.exhaustion,0,6)??0,notes:text(v.notes,30000),attacks:readAttacks(v),restSince:integer(v.restSince,0,Number.MAX_SAFE_INTEGER)??0,speedFt:num(v.speedFt,0,500),proficiency:integer(v.proficiency,0,20),spellDC:integer(v.spellDC,0,99),spellAttack:integer(v.spellAttack,-30,30),size:['tiny','small','medium','large','huge','gargantuan'].includes(v.size)?v.size:'medium',carryMultiplier:num(v.carryMultiplier,.125,16)??1,jumpMultiplier:num(v.jumpMultiplier,.125,16)??1,alignment:text(v.alignment,120),backstory:text(v.backstory,30000),features:text(v.features,30000).replace(isRain(v)?/Четыре ячейки магии договора II круга обозначены в листе; стандарт PHB 2014 для колдуна 4 уровня — две\. Сохранены четыре до решения мастера\. Все четыре отметки расхода пустые\./u:/(?!)/,'Магия договора: четыре ячейки II круга; короткий отдых восстанавливает до двух, долгий — все (правило кампании).'),skills:text(v.skills,12000),source:text(v.source,200),inventory:unique(v.inventory,cleanItem,400),gold:integer(v.gold,0,100000000)??0,silver:integer(v.silver,0,100000000)??0,pools,spells,resources};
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
export function applyRests(s,p,latest,history){
  let changed=false;
  if(Array.isArray(history)){
    for(const e of history){
      const at=e.completedAt,kind=e.kind;
      if(at<=Math.max(s.restApplied[kind]||0,p.restSince||0))continue;
      // A newer applied long rest supersedes earlier short rests.
      if(kind!=='short'||at>(s.restApplied.long||0))rest(s,p,kind);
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
