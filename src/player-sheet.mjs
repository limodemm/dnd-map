/* V64: player sheets isolated from map, journal and tactical state. */
import {ref,onValue,get,runTransaction,update} from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js';
import * as M from './sheet-model.mjs?v=64.19.3';
import {EQUIPMENT} from '../data/sheet-equipment.mjs?v=64.7';
import {campaignCatalog,magicValue} from './sheet-magic-values.mjs?v=64.19.1';
import {startRestSync,stopRestSync,restSnapshot,restSyncStatus} from './sheet-rest-sync.mjs?v=64.15.1';
import {planUidTransfer} from './sheet-uid-transfer.mjs?v=64.11';
import {personalTransferPanel} from './personal-data-transfer.mjs?v=64.17.0';
const el=(tag,attrs={},label='')=>{const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(label)n.textContent=label;return n;};
const btn=(label,fn,attrs={})=>{const b=el('button',{type:'button',...attrs},label);b.addEventListener('click',fn);return b;};
const auth=()=>window.dndFirebase,ready=()=>Boolean(auth()?.ready&&auth()?.uid&&auth()?.auth?.currentUser?.uid===auth().uid);
const gm=()=>ready()&&auth().isGameMaster===true;
let icon=null,root=null,owner=null,target=null,tab='overview',profile=null,state=null,profileRev=0,stateRev=0,profiles={},stops=[],sessionStops=[],epoch=0,connected=false,busy=false,error='',profileLoaded=false,stateLoaded=false;
let spellFilter='all',expandedSpell=null;
const same=()=>ready()&&owner===auth().uid;
const db=()=>auth().database;
const path=(key,id)=>ref(db(),'characterSheetsV1/'+key+(id?'/'+id:''));
const view=()=>root&&!root.hidden;
const allowedTarget=()=>same()&&target&&M.uidValid(target)&&(gm()||target===owner);
const fmt=n=>n===null||n===undefined?'—':Number(n.toFixed(2)).toLocaleString('ru-RU');
const makeId=()=>crypto.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
const card=(title,value)=>{const n=el('div',{class:'sheet-stat'});n.append(el('small',{},title),el('strong',{},String(value)));return n;};
const field=(label,value,type='text')=>{const l=el('label',{class:'sheet-field'}),i=el('input',{type,'aria-label':label});i.value=value??'';l.append(el('span',{},label),i);return {l,i};};
function stopTarget(){spellFilter='all';expandedSpell=null;for(const stop of sessionStops)stop();sessionStops=[];profile=null;state=null;profileRev=0;stateRev=0;profileLoaded=false;stateLoaded=false;busy=false;error='';}
function reset(){stopRestSync();epoch++;stopTarget();for(const stop of stops)stop();stops=[];profiles={};connected=false;target=null;close(false);root?.remove();root=null;}
function listen(){
  if(stops.length||!same())return;
  const e=epoch;
  stops.push(onValue(ref(db(),'.info/connected'),s=>{if(e!==epoch||!same())return;const was=connected;connected=s.val()===true;if(view()&&was!==connected&&profile&&tab!=='edit')render();else paintStatus();}));
  if(gm())stops.push(onValue(path('profiles'),s=>{if(e!==epoch||!same())return;profiles=s.val()||{};if(view()&&!target)render();},()=>{if(e===epoch){error='Правила листов ещё не настроены.';render();}}));
}
function selectTarget(id){
  if(!same()||!M.uidValid(id)||(!gm()&&id!==owner))return;
  stopTarget();target=id;tab='overview';const e=++epoch;
  // Global listeners use the account identity, target-specific callbacks use a separate guard.
  for(const stop of stops)stop();stops=[];listen();
  let rawState=null;
  const valid=()=>e===epoch&&allowedTarget()&&target===id;
  function refresh(){if(profile&&stateLoaded){const parsed=M.decode(rawState,profile);state=parsed?.value||M.cleanState(null,profile);stateRev=parsed?.revision||0;if(rawState!==null&&!parsed){error='Некорректное состояние. Редактирование остановлено.';state=null;}}if(view())render();}
  sessionStops.push(onValue(path('profiles',id),s=>{if(!valid())return;const raw=s.val(),p=M.decode(raw);profile=p?.value||null;profileRev=p?.revision||0;profileLoaded=true;if(raw!==null&&!p)error='Некорректный лист персонажа.';refresh();},()=>{if(valid()){error='Нет доступа к листу. Проверь правила Firebase.';profileLoaded=true;render();}}));
  sessionStops.push(onValue(path('states',id),s=>{if(!valid())return;rawState=s.val();stateLoaded=true;refresh();},()=>{if(valid()){error='Нет доступа к состоянию листа.';stateLoaded=false;state=null;render();}}));
  render();
}
function close(restore=true){if(!root)return;root.hidden=true;document.body.classList.remove('dnd-sheet-open');icon?.setAttribute('aria-expanded','false');if(restore&&icon?.isConnected)icon.focus();}
function open(){
  if(!same()||document.body.classList.contains('dnd-journal-open')||document.body.classList.contains('dnd-tactical-open'))return;
  if(!root){root=el('section',{id:'dnd-player-sheet',role:'dialog','aria-modal':'true','aria-label':'Лист персонажа'});root.hidden=true;document.getElementById('map-wrapper').append(root);
    root.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();close();}else if(e.key==='Tab'){const f=[...root.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)')].filter(n=>n.getClientRects().length);if(e.shiftKey&&document.activeElement===f[0]){e.preventDefault();f.at(-1)?.focus();}else if(!e.shiftKey&&document.activeElement===f.at(-1)){e.preventDefault();f[0]?.focus();}}e.stopPropagation();});
  }
  root.hidden=false;document.body.classList.add('dnd-sheet-open');icon.setAttribute('aria-expanded','true');listen();
  if(!gm()&&target!==owner)selectTarget(owner);else render();
  root.querySelector('.sheet-close')?.focus();
}
function paintStatus(){const n=root?.querySelector('.sheet-status');if(n)n.textContent=error||(busy?'Сохранение…':!connected?'Нет соединения с базой':restSyncStatus());const move=root?.querySelector('.sheet-uid-transfer button');if(move)move.disabled=!gm()||!connected||busy||!stateLoaded;}
function canEdit(){return allowedTarget()&&connected&&!busy&&profile&&state&&stateLoaded;}
async function change(mutator){
  if(!canEdit())return;
  const e=epoch,id=target,p=profile,expected=stateRev;
  busy=true;error='';render();
  try{
    const result=await runTransaction(path('states',id),raw=>{
      if(e!==epoch||!allowedTarget()||target!==id)return undefined;
      const parsed=M.decode(raw,p);
      if(raw!==null&&!parsed)return undefined;
      if((parsed?.revision||0)!==expected)return undefined;
      const next=M.cleanState(parsed?.value,p);
      M.applyRests(next,p,restSnapshot());
      if(mutator(next)===false)return undefined;
      return {revision:expected+1,payload:JSON.stringify(M.cleanState(next,p))};
    },{applyLocally:false});
    if(e!==epoch)return;
    if(!result.committed)error='Действие не сохранено: состояние изменилось или достигнут предел. Повтори действие.';
    else{const v=M.decode(result.snapshot.val(),p);if(v&&v.revision>=stateRev){state=v.value;stateRev=v.revision;}}
  }catch(err){if(e===epoch)error='Сохранение не удалось: '+err.message;}
  finally{if(e===epoch){busy=false;render();}}
}
async function saveProfile(id,value,expected){
  if(!gm()||!connected||busy||!M.uidValid(id))return;
  const p=M.cleanProfile(value);if(!p.name.trim()){error='Укажи имя персонажа.';paintStatus();return;}
  if(JSON.stringify(p).length>700000){error='Слишком большой лист.';paintStatus();return;}
  const e=epoch;busy=true;error='';paintStatus();
  try{
    const r=await runTransaction(path('profiles',id),raw=>{
      if(e!==epoch||!gm())return undefined;
      if((raw?.revision||0)!==expected)return undefined;
      // Only a newly assigned sheet skips rests completed before assignment.
      if(!raw)p.restSince=Math.floor(window.getRouteSynchronizedNow?.()||Date.now());
      else p.restSince=M.decode(raw)?.value.restSince||0;
      return {revision:expected+1,payload:JSON.stringify(p)};
    },{applyLocally:false});
    if(e!==epoch)return;
    if(!r.committed)throw Error('Лист уже изменён. Открой актуальную версию.');
    busy=false;selectTarget(id);
  }catch(err){if(e===epoch){error=err.message;busy=false;paintStatus();}}
}
async function saveSpellCombat(id,expected,attack,dc){
  if(!gm()||!allowedTarget()||!connected||busy||!profile||target!==id||profileRev!==expected)return;
  const e=epoch;busy=true;error='';render();
  try{
    const result=await runTransaction(path('profiles',id),raw=>{
      if(e!==epoch||!gm()||!allowedTarget()||target!==id)return undefined;
      return M.patchSpellCombatRecord(raw,expected,attack,dc);
    },{applyLocally:false});
    if(e!==epoch||!same())return;
    if(!result.committed)throw Error('Лист уже изменился. Проверь актуальные значения и повтори.');
    const saved=M.decode(result.snapshot.val());
    if(saved&&saved.revision>=profileRev){profile=saved.value;profileRev=saved.revision;}
  }catch(err){if(e===epoch)error='Не удалось сохранить параметры заклинаний: '+err.message;}
  finally{if(e===epoch){busy=false;render();}}
}
async function transferUid(from,to,button){
  if(!gm()||!connected||busy||target!==from||!profile||!stateLoaded)return;
  if(!M.uidValid(to)||to===from){error='Укажи другой корректный UID.';paintStatus();return;}
  if(!window.confirm('Перенести «'+profile.name+'» на новый UID '+to+'? Старый владелец потеряет доступ к листу. Несохранённые изменения формы не переносятся.'))return;
  const e=epoch;busy=true;button.disabled=true;error='';paintStatus();
  try{
    const [sp,ss,dp,ds]=await Promise.all([get(path('profiles',from)),get(path('states',from)),get(path('profiles',to)),get(path('states',to))]);
    if(e!==epoch||!gm()||!same()||!connected||target!==from)throw Error('Сеанс изменился. Повтори действие.');
    const updates=planUidTransfer({from,to,profile:sp.val(),state:ss.val(),destinationProfile:dp.val(),destinationState:ds.val(),token:makeId()});
    // Rules compare both source revisions and payloads against the server's live
    // values; the multi-location update either moves everything or nothing.
    await update(ref(db(),'characterSheetsV1'),updates);
    if(e!==epoch||!same())return;
    busy=false;selectTarget(to);
    error='Лист успешно перенесён на новый UID.';paintStatus();
  }catch(err){
    if(e===epoch){error=/permission.denied|permission_denied/i.test(String(err?.message||err))?'Перенос отклонён. Проверь правила Firebase V64.11 и отсутствие изменений листа во время переноса; повтори действие.':String(err?.message||err);paintStatus();}
  }finally{if(e===epoch){busy=false;if(button.isConnected)button.disabled=false;paintStatus();}}
}
function importEditor(area,id,existing,expected){
  const form=el('div',{class:'sheet-import'}),user=field('UID владельца',id||''),name=field('Имя персонажа',existing?.name||'');
  user.i.readOnly=!!id;
  const raw=el('textarea',{'aria-label':'Структурированные данные листа',spellcheck:'false'});
  raw.value=JSON.stringify(existing||M.cleanProfile({}),null,2);
  const file=el('input',{type:'file',accept:'.json,application/json','aria-label':'Импорт подготовленного файла персонажа'});
  file.addEventListener('change',async()=>{
    const chosen=file.files?.[0];if(!chosen)return;
    try{
      if(chosen.size>1000000)throw Error('Файл слишком большой.');
      const data=JSON.parse(await chosen.text());
      if(!data||typeof data!=='object'||Array.isArray(data)||typeof data.name!=='string'||!data.name.trim())throw Error('Файл не является листом персонажа.');
      if(!gm()||!file.isConnected)return;
      name.i.value=data.name;raw.value=JSON.stringify(data,null,2);error='';paintStatus();
    }catch(e){if(file.isConnected){error='Импорт: '+e.message;paintStatus();}}
  });
  form.append(el('h3',{},existing?'Редактирование исходных данных':'Назначить лист игроку'),user.l,name.l,el('p',{},'Выбери подготовленный JSON, укажи UID владельца и сохрани лист. При отсутствии исходных данных поля остаются пустыми. Изменение профиля не заменяет уже сохранённое состояние инвентаря.'),file,raw,btn('Сохранить лист',()=>{
    try{const parsed=JSON.parse(raw.value);if(!parsed||typeof parsed!=='object'||Array.isArray(parsed))throw Error('Нужен объект JSON');parsed.name=name.i.value.trim();if(!M.uidValid(user.i.value.trim()))throw Error('Некорректный UID');void saveProfile(user.i.value.trim(),parsed,expected);}
    catch(e){error=e.message;paintStatus();}
  }));
  if(id&&existing&&gm()){
    const section=el('section',{class:'sheet-parchment sheet-uid-transfer'});
    const next=field('Новый UID владельца','');next.i.autocomplete='off';next.i.spellcheck=false;next.i.maxLength=128;
    const move=btn('Перенести на новый UID',()=>void transferUid(id,next.i.value.trim(),move));
    move.disabled=!connected||busy||!stateLoaded;
    section.append(el('h3',{},'Смена владельца листа'),el('p',{},'Переносит сохранённый лист целиком: хиты, инвентарь, деньги, ячейки, ресурсы и историю отдыха. Новый UID должен быть свободен. Личные метки и журнал игрок переносит сам через «Перенос личных данных»; мастер не получает доступа к личным заметкам. Сначала сохрани другие изменения листа.'),next.l,move);
    form.prepend(section);
  }
  area.append(form);
}
function compactValues(title,values,kind){
  const section=el('section',{class:'sheet-overview-block'}),grid=el('div',{class:'sheet-check-grid '+kind});
  section.append(el('h3',{},title));
  for(const value of values){
    const row=el('div',{class:'sheet-check'}),m=value.match(/^(.*?)\s+([+−–-]?\d+)$/u);
    if(m)row.append(el('span',{},m[1]),el('strong',{},m[2]));else row.append(el('span',{},value));
    grid.append(row);
  }
  if(values.length)section.append(grid);else section.append(el('small',{},'Не указаны'));
  return section;
}
function overview(area){
  area.classList.add('sheet-overview');
  const data=M.splitOverview(profile);
  const stats=el('div',{class:'sheet-stats sheet-abilities'});
  for(const k of M.ABILITIES){const v=profile.abilities[k],m=M.modifier(v);stats.append(card(M.LABELS[k],v===null?'—':v+' ('+(m>=0?'+':'')+m+')'));}
  area.append(stats);
  const checks=el('div',{class:'sheet-overview-checks'});checks.append(compactValues('Спасброски',data.saves,'sheet-saves'),compactValues('Навыки',data.skills,'sheet-skills'));area.append(checks);
  const combat=el('div',{class:'sheet-stats combat'});
  combat.append(card('КД',fmt(profile.ac)),card('Хиты',fmt(state?.hp)+' / '+fmt(profile.maxHp)),card('Скорость',fmt(profile.speedFt)+' фт.'),card('Бонус мастерства',fmt(profile.proficiency)));area.append(combat);
  const vitals=el('section',{class:'sheet-overview-vitals'});area.append(vitals);
  const awareness=el('div',{class:'sheet-stats sheet-awareness'});
  awareness.append(card('Инициатива',data.initiative===null?'—':(data.initiative>=0?'+':'')+data.initiative),card('Пассивное восприятие',fmt(data.passivePerception)));vitals.append(awareness);
  const controls=el('div',{class:'sheet-overview-controls'});vitals.append(controls);
  if(state&&profile.maxHp!==null){const row=el('div',{class:'sheet-actions sheet-hp-controls'});const hp=field('Текущие хиты',state.hp,'number'),temp=field('Временные хиты',state.tempHp,'number');hp.i.min=0;hp.i.max=profile.maxHp;temp.i.min=0;row.append(hp.l,temp.l,btn('Изменить хиты',()=>{const h=Number(hp.i.value),t=Number(temp.i.value);if(!Number.isInteger(h)||h<0||h>profile.maxHp||!Number.isInteger(t)||t<0||t>9999)return;void change(s=>{s.hp=h;s.tempHp=t;});},{...(canEdit()?{}:{disabled:''})}));controls.append(row);}
  if(state){
    const row=el('div',{class:'sheet-actions sheet-exhaustion-controls'}),ex=field('Истощение (0–6)',state.exhaustion,'number');ex.i.min=0;ex.i.max=6;
    row.append(ex.l,btn('Изменить истощение',()=>{if(ex.i.value==='')return;const n=Number(ex.i.value);if(Number.isInteger(n)&&n>=0&&n<=6)void change(s=>{s.exhaustion=n;});},{...(canEdit()?{}:{disabled:''})}));
    if(state.exhaustion===1)row.append(el('small',{},'Помеха на проверки характеристик (2014).'));
    controls.append(row);
  }
  const detailsGroup=el('section',{class:'sheet-overview-details-group'});area.append(detailsGroup);
  if(data.extra.length)detailsGroup.append(el('p',{class:'sheet-overview-extra'},data.extra.join(' · ')));
  const details=el('section',{class:'sheet-overview-block sheet-overview-details'});
  if(data.alignment)details.append(el('p',{},'Мировоззрение: '+data.alignment));
  details.append(el('h3',{},'Владения'),el('p',{class:'sheet-description'},data.proficiencies.join('\n')||'Не указаны'));detailsGroup.append(details);
  const j=M.jumps(profile),cap=M.capacity(profile);
  const move=el('div',{class:'sheet-parchment sheet-movement'});move.append(el('h3',{},'Прыжки и нагрузка'));
  if(j){
    const costs=M.jumpCosts(j),jumpRow=el('div',{class:'sheet-stats'});
    for(const [key,label,n] of [['standing','В длину с места',j.standing],['running','В длину с разбегом',j.running],['highStanding','В высоту с места',j.highStanding],['highRunning','В высоту с разбегом',j.highRunning]]){
      const box=card(label,fmt(n)+' фт. / '+fmt(n/5)+' кл.');
      box.append(el('small',{class:'sheet-jump-cost'},'Движение: '+fmt(costs[key])+' фт. / '+fmt(costs[key]/5)+' кл.'));
      jumpRow.append(box);
    }
    move.append(jumpRow,el('p',{},'Разбег: 10 фт. (2 клетки), включён в расход движения. Каждый фут прыжка расходует 1 фут движения.'));
  }else move.append(el('p',{},'Укажи Силу в исходном листе для расчёта прыжков.'));
  const load=state?M.totals(state):null;
  move.append(el('p',{},'Вес: '+(load?fmt(load.weight)+' / ':'')+fmt(cap)+' фн.'+(cap!==null?' ('+(load?fmt(load.weight*.45359237)+' / ':'')+fmt(cap*.45359237)+' кг)':'')+(load?.unknownWeight?' · без веса неуточнённых предметов':'')+'.'));
  area.append(move);
}
function renderResources(area){
  if(!state||!profile.resources?.length)return;
  area.append(el('h3',{},'Особые применения и способности'));
  const grid=el('div',{class:'sheet-pools'});
  for(const r of profile.resources){
    const box=el('div',{class:'sheet-pool'}),available=r.max-state.resourceUsed[r.id],row=el('div',{class:'sheet-actions'});
    box.append(el('strong',{},r.name),el('small',{},r.reset==='short'?'Короткий или долгий отдых':r.reset==='long'?'Долгий отдых':'Ручное восстановление'));
    if(r.details)box.append(el('small',{},r.details));
    row.append(btn('−',()=>void change(s=>M.resourceChange(s,profile,r.id,1)),{'aria-label':'Потратить применение',...(!canEdit()||available===0?{disabled:''}:{})}),el('strong',{},available+' / '+r.max),btn('+',()=>void change(s=>M.resourceChange(s,profile,r.id,-1)),{'aria-label':'Вернуть применение',...(!canEdit()||available===r.max?{disabled:''}:{})}));
    box.append(row);grid.append(box);
  }
  area.append(grid);
}
function spells(area){
  area.classList.add('sheet-battle-page');
  const side=el('section',{class:'sheet-battle-side'});area.append(side);
  side.append(el('h3',{},'Оружие и атаки'));
  if(profile.attacks?.length){
    const weapons=el('div',{class:'sheet-weapon-grid'});
    for(const a of profile.attacks){
      const box=el('article',{class:'sheet-weapon'});
      const heading=el('div',{class:'sheet-weapon-heading'});heading.append(el('h3',{},a.name),card('К атаке',a.bonus===null?'—':(a.bonus>=0?'+':'')+a.bonus));
      box.append(heading,el('small',{},'Урон'),el('strong',{class:'sheet-weapon-damage'},a.damage||'—'));
      if(a.details&&a.details!=='По исходному листу')box.append(el('small',{},a.details));
      weapons.append(box);
    }side.append(weapons);
  }else side.append(el('p',{},'Атаки пока не указаны в листе.'));
  side.append(el('h3',{},'Заклинания'));
  const combat=el('div',{class:'sheet-stats combat'});combat.append(card('СЛ спасброска от заклинаний',fmt(profile.spellDC)),card('Атака заклинанием',profile.spellAttack===null?'—':(profile.spellAttack>=0?'+':'')+profile.spellAttack));side.append(combat);
  if(gm()){
    const id=target,expected=profileRev,edit=el('div',{class:'sheet-actions'});
    const dc=field('СЛ спасброска',profile.spellDC,'number'),attack=field('Бонус атаки заклинаниями',profile.spellAttack,'number');
    dc.i.min=0;dc.i.max=99;dc.i.step=1;attack.i.min=-30;attack.i.max=30;attack.i.step=1;
    const enabled=allowedTarget()&&connected&&!busy&&profileLoaded&&expected>0;
    dc.i.disabled=attack.i.disabled=!enabled;
    edit.append(dc.l,attack.l,btn('Сохранить параметры',()=>{
      if(!gm()||target!==id||profileRev!==expected)return;
      const d=dc.i.value===''?null:dc.i.valueAsNumber,a=attack.i.value===''?null:attack.i.valueAsNumber;
      if((d!==null&&(!Number.isInteger(d)||d<0||d>99))||(a!==null&&(!Number.isInteger(a)||a< -30||a>30))){error='СЛ: целое число 0–99, бонус атаки: целое число от −30 до +30.';paintStatus();return;}
      void saveSpellCombat(id,expected,a,d);
    },enabled?{}:{disabled:''}));side.append(edit);
  }
  if(!state){side.append(el('p',{},'Загрузка состояния…'));return;}
  const pools=el('div',{class:'sheet-pools'});
  for(const p of profile.pools){const box=el('div',{class:'sheet-pool'}),available=p.max-state.used[p.id];box.append(el('strong',{},p.name?(p.id==='pact'?p.name+' · '+p.level+' круг':p.name):'Ячейки '+p.level+' круга'),el('small',{},available+' / '+p.max+' · '+(p.shortRecovery?'короткий отдых: до '+p.shortRecovery+' · долгий: все':p.reset==='short'?'короткий или долгий отдых':'долгий отдых')));
    const dots=el('div',{class:'sheet-slot-dots'});
    for(let i=0;i<p.max;i++){const spent=i>=available;dots.append(btn(spent?'◇':'◆',()=>void change(s=>M.slotChange(s,profile,p.id,spent?-1:1)),{'aria-label':spent?'Вернуть одну ячейку':'Потратить одну ячейку','aria-pressed':String(spent),...(canEdit()?{}:{disabled:''})}));}
    box.append(dots);pools.append(box);}
  side.append(pools);renderResources(side);
  // Rest recovery is triggered by the confirmed party rest, not by sheet buttons.
  if(!profile.spells.length){side.append(el('p',{},'Список заклинаний пока не импортирован.'));return;}
  const catalog=el('section',{class:'sheet-spell-catalog','aria-label':'Список заклинаний'});
  const header=el('div',{class:'sheet-spell-catalog-header'});
  const count=el('small',{'aria-live':'polite'});
  header.append(el('h3',{},'Заклинания'),count);
  const filters=el('div',{class:'sheet-spell-filters',role:'group','aria-label':'Фильтр по кругу'});
  const sorted=profile.spells.slice().sort((a,b)=>a.level-b.level||a.name.localeCompare(b.name,'ru'));
  const levels=[...new Set(sorted.map(sp=>sp.level))];
  if(spellFilter!=='all'&&!levels.includes(spellFilter))spellFilter='all';
  const filterButtons=[];
  const list=el('div',{class:'sheet-spell-list'});
  function selectFilter(value){
    spellFilter=value;
    for(const [v,b] of filterButtons)b.setAttribute('aria-pressed',String(v===value));
    for(const group of list.children)group.hidden=value!=='all'&&Number(group.dataset.level)!==value;
    count.textContent=(value==='all'?sorted.length:sorted.filter(sp=>sp.level===value).length)+' из '+sorted.length;
  }
  for(const [value,label] of [['all','Все'],...levels.map(l=>[l,l===0?'Заговоры':l+' круг'])]){
    const b=btn(label,()=>selectFilter(value),{'aria-pressed':String(spellFilter===value)});
    filters.append(b);filterButtons.push([value,b]);
  }
  catalog.append(header,filters,list);area.append(catalog);
  const entries=[];
  function expand(id){
    expandedSpell=expandedSpell===id?null:id;
    for(const entry of entries){
      const open=entry.id===expandedSpell;
      entry.detail.hidden=!open;entry.toggle.setAttribute('aria-expanded',String(open));entry.article.classList.toggle('is-open',open);
    }
  }
  for(const level of levels){
    const group=el('section',{class:'sheet-spell-group','data-level':level});
    const groupSpells=sorted.filter(sp=>sp.level===level);
    group.append(el('h3',{class:'sheet-spell-level'},(level===0?'Заговоры':level+' круг')+' · '+groupSpells.length));
    for(const sp of groupSpells){
      const article=el('article',{class:'sheet-spell-row'}),line=el('div',{class:'sheet-spell-line'});
      const detailId='sheet-spell-detail-'+sp.id,open=expandedSpell===sp.id;
      const toggle=btn('',()=>expand(sp.id),{class:'sheet-spell-toggle','aria-expanded':String(open),'aria-controls':detailId});
      const name=el('span',{class:'sheet-spell-name'},sp.name);
      const meta=el('small',{class:'sheet-spell-meta'},(sp.level?'Круг '+sp.level:'Заговор')+' · '+(sp.school||'Школа не указана'));
      const text=el('span',{class:'sheet-spell-text'});text.append(name,meta);
      toggle.append(text,el('span',{class:'sheet-spell-chevron','aria-hidden':'true'},'⌄'));
      line.append(toggle);
      const actions=el('div',{class:'sheet-spell-cast',role:'group','aria-label':'Применить: '+sp.name});
      const ps=M.eligiblePools(profile,sp).slice().sort((a,b)=>a.level-b.level||a.id.localeCompare(b.id));
      if(sp.level===0||sp.atWill)actions.append(el('small',{class:'sheet-spell-free'},'Без ячейки'));
      else for(const pool of ps){
        const available=pool.max-state.used[pool.id];
        const description='Потратить ячейку '+pool.level+' круга'+(pool.name?' · '+pool.name:'')+' ('+available+' / '+pool.max+')';
        actions.append(btn(String(pool.level),()=>void change(s=>M.slotChange(s,profile,pool.id,1)),{class:'sheet-spell-cast-btn',title:description,'aria-label':description,...(!canEdit()||available<=0?{disabled:''}:{})}));
      }
      for(const id of sp.resourceIds||[]){
        const r=profile.resources.find(x=>x.id===id);if(!r)continue;
        const available=r.max-state.resourceUsed[id];
        const description='Без ячейки · '+r.name+' ('+available+'/'+r.max+')';
        actions.append(btn('✦ '+available,()=>void change(s=>M.resourceChange(s,profile,id,1)),{class:'sheet-spell-cast-btn',title:description,'aria-label':description,...(!canEdit()||available<=0?{disabled:''}:{})}));
      }
      if(actions.childElementCount)line.append(actions);
      const detail=el('div',{id:detailId,class:'sheet-spell-detail'});
      detail.hidden=!open;article.classList.toggle('is-open',open);
      const tags=[sp.concentration?'Концентрация':'',sp.ritual?'Ритуал':''].filter(Boolean);
      if(tags.length)detail.append(el('small',{class:'sheet-spell-tags'},tags.join(' · ')));
      const facts=el('div',{class:'sheet-spell-facts'});
      for(const [label,v] of [['Накладывание',sp.casting],['Дистанция',sp.range],['Длительность',sp.duration],['Компоненты',sp.components]])if(v){
        const fact=el('div');fact.append(el('small',{},label),el('span',{},v));facts.append(fact);
      }
      if(facts.childElementCount)detail.append(facts);
      if(sp.description)detail.append(el('p',{class:'sheet-description'},sp.description));
      if(sp.source)detail.append(el('small',{},sp.source));
      if(!detail.childElementCount)detail.append(el('small',{},'Дополнительные сведения не внесены в лист.'));
      article.append(line,detail);group.append(article);entries.push({id:sp.id,article,toggle,detail});
    }
    list.append(group);
  }
  selectFilter(spellFilter);
}

let fullEquipmentPromise=null,loadedEquipment=null,includeSettingBooks=false;
function loadEquipment(){
  if(!fullEquipmentPromise)fullEquipmentPromise=import('../data/sheet-equipment-extra.mjs?v=64.19.0').then(m=>loadedEquipment=[...EQUIPMENT,...m.EXTRA_EQUIPMENT].sort((a,b)=>a.name.localeCompare(b.name,'ru'))).catch(e=>{fullEquipmentPromise=null;throw e;});
  return fullEquipmentPromise;
}
function inventory(area){
  area.classList.add('sheet-inventory-page');
  if(!state){area.append(el('p',{},'Загрузка состояния…'));return;}
  const total=M.totals(state),cap=M.capacity(profile),summary=el('div',{class:'sheet-stats sheet-inventory-summary'});
  summary.append(card(total.unknownWeight?'Учтённый вес':'Вес на персонаже',fmt(total.weight)+' / '+fmt(cap)+' фн.'),card('Вес в кг',fmt(total.weight*.45359237)),card(total.unknownValue?'Учтённая стоимость':'Стоимость вещей',M.money(total.value)),card('Кошелёк',state.gold+' зм '+state.silver+' см'));area.append(summary);
  if(cap!==null&&total.weight>cap)area.append(el('p',{class:'sheet-warning'},'Превышена базовая грузоподъёмность.'));
  const coin=el('div',{class:'sheet-actions sheet-wallet'}),gold=field('Золотые',state.gold,'number'),silver=field('Серебряные',state.silver,'number');coin.append(gold.l,silver.l,btn('Изменить кошелёк',()=>{const g=Number(gold.i.value),s=Number(silver.i.value);if([g,s].every(v=>Number.isInteger(v)&&v>=0&&v<=100000000))void change(x=>{x.gold=g;x.silver=s;});},{...(canEdit()?{}:{disabled:''})}));area.append(coin);
  const table=el('div',{class:'sheet-inventory'}),valuationRows=[];
  for(const item of state.inventory){
    const row=el('article',{class:'sheet-item'}),info=el('div',{class:'sheet-item-info'});
    info.append(el('strong',{},item.name));
    const meta=[item.weightLb!==null?fmt(item.weightLb)+' фн.':null,item.priceSp!==null?M.money(item.priceSp):null].filter(Boolean);
    if(meta.length)info.append(el('small',{},meta.join(' · ')));
    if(item.priceSp===null){const value=el('small',{},magicValue(item,loadedEquipment||[])?.label||'');value.hidden=!value.textContent;info.append(value);valuationRows.push([item,value]);}
    if(item.details||item.source)info.title=[item.details,item.source].filter(Boolean).join('\n');
    const qty=el('div',{class:'sheet-item-quantity'}),disabled=canEdit()?{}:{disabled:''};
    qty.append(btn('−',()=>void change(s=>{const i=s.inventory.find(x=>x.id===item.id);if(!i||i.qty<1)return false;i.qty--;}),{...disabled,'aria-label':'Уменьшить количество'}),el('strong',{},String(item.qty)),btn('+',()=>void change(s=>{const i=s.inventory.find(x=>x.id===item.id);if(!i||i.qty>=100000)return false;i.qty++;}),{...disabled,'aria-label':'Увеличить количество'}));
    const carry=btn(item.carried?'С собой':'На хранении',()=>void change(s=>{const i=s.inventory.find(x=>x.id===item.id);if(!i)return false;i.carried=!i.carried;}),{...disabled,class:'sheet-item-carry',title:item.carried?'Убрать на хранение: вес не будет учитываться в нагрузке':'Взять с собой: вес будет учитываться в нагрузке','aria-pressed':String(item.carried)});
    const remove=btn('Удалить',()=>{if(confirm('Удалить '+item.name+'?'))void change(s=>{s.inventory=s.inventory.filter(x=>x.id!==item.id);});},{...disabled,class:'sheet-item-delete'});
    row.append(info,qty,carry,remove);table.append(row);
  }
  area.append(table);
  const add=el('div',{class:'sheet-parchment sheet-add-item'}),search=el('input',{type:'search',placeholder:'Поиск по названию…','aria-label':'Поиск предметов'}),pick=el('select',{'aria-label':'Справочник снаряжения'});
  const catalogToggle=btn('Повторить загрузку справочника',loadAll);
  catalogToggle.hidden=true;
  let loadingAll=false;
  const settingsToggle=btn(includeSettingBooks?'Скрыть другие сеттинги':'Показать другие сеттинги',()=>{if(!gm())return;includeSettingBooks=!includeSettingBooks;settingsToggle.textContent=includeSettingBooks?'Скрыть другие сеттинги':'Показать другие сеттинги';applyCatalog();});
  function applyCatalog(){catalog=campaignCatalog(loadedEquipment||EQUIPMENT,gm()&&includeSettingBooks);fillBooks();fill(true);}
  async function loadAll(){
    if(loadingAll)return;
    loadingAll=true;catalogToggle.disabled=true;catalogStatus.textContent='Загрузка всех книг…';
    try{const full=await loadEquipment();if(!add.isConnected)return;loadingAll=false;catalogToggle.hidden=true;applyCatalog();for(const [item,node] of valuationRows){node.textContent=magicValue(item,full)?.label||'';node.hidden=!node.textContent;}}
    catch(error){loadingAll=false;if(add.isConnected){catalogToggle.hidden=false;catalogToggle.disabled=false;catalogStatus.textContent='Не удалось загрузить все книги. Доступен основной справочник.';}}
  }
  const catalogStatus=el('small',{'aria-live':'polite'}),refWeight=field('Вес (фн.)','','number'),refPrice=field('Цена (см)','','number');refWeight.i.step='any';refPrice.i.step='any';refWeight.i.min=0;refPrice.i.min=0;
  const itemMeta=el('small',{'aria-live':'polite'});

  let catalog=campaignCatalog(loadedEquipment||[...EQUIPMENT].sort((a,b)=>a.name.localeCompare(b.name,'ru')),gm()&&includeSettingBooks),selected=null;
  const book=el('select',{'aria-label':'Книга-источник'});
  const bookName=i=>i.source.split(' · ')[0];
  function fillBooks(){
    const current=book.value,names=[...new Set(catalog.map(bookName))].sort((a,b)=>a.localeCompare(b));
    book.replaceChildren(el('option',{value:''},'Все доступные книги'));
    for(const name of names)book.append(el('option',{value:name},name));
    if(names.includes(current))book.value=current;
  }
  fillBooks();book.addEventListener('change',fill);
  function fill(keep=false){
    const previous=keep===true?selected:null;
    const q=search.value.trim().toLocaleLowerCase('ru'),matches=catalog.filter(i=>(!book.value||bookName(i)===book.value)&&(i.name.toLocaleLowerCase('ru').includes(q)||(i.searchAlias||'').toLocaleLowerCase('en').includes(q)));
    pick.replaceChildren(el('option',{value:''},'Выбрать предмет…'));
    for(const i of matches.slice(0,60))pick.append(el('option',{value:i.id},i.name+(i.priceSp!==null?' · '+M.money(i.priceSp):magicValue(i)?.label?' · '+magicValue(i).label:'')));
    catalogStatus.textContent=(loadingAll?'Загрузка всех книг… · ':'')+(matches.length>60?'Найдено '+matches.length+' · уточни поиск (первые 60)':matches.length?'Найдено: '+matches.length:'Ничего не найдено');
    if(previous&&matches.some(i=>i.id===previous.id)){
      if(![...pick.options].some(o=>o.value===previous.id))pick.append(el('option',{value:previous.id},previous.name));
      pick.value=previous.id;selected=previous;return;
    }
    selected=null;refWeight.i.value='';refPrice.i.value='';itemMeta.textContent='';
  }
  search.addEventListener('input',fill);
  pick.addEventListener('change',()=>{selected=catalog.find(i=>i.id===pick.value)||null;refWeight.i.value=selected?.weightLb??'';refPrice.i.value=selected?.priceSp??'';itemMeta.textContent=selected?[selected.source,selected.details,selected.weightLb===null?'Вес не указан':fmt(selected.weightLb)+' фн.',selected.priceSp===null?magicValue(selected)?.label:M.money(selected.priceSp)].filter(Boolean).join(' · '):'';});
  fill();
  const values=el('div',{class:'sheet-actions'});if(gm())values.append(refWeight.l,refPrice.l);
  add.append(el('h3',{},'Добавить предмет'),catalogToggle);if(gm())add.append(settingsToggle);add.append(book,search,pick,catalogStatus,itemMeta,values,btn('Из справочника',()=>{
    if(!selected)return;
    const weightLb=gm()?(refWeight.i.value===''?null:Number(refWeight.i.value)):selected.weightLb,priceSp=gm()?(refPrice.i.value===''?null:Number(refPrice.i.value)):selected.priceSp;
    const item=M.cleanItem({...selected,id:makeId(),weightLb,priceSp});if(!item)return;
    void change(s=>{if(s.inventory.length>=400)return false;s.inventory.push(item);});
  },{...(canEdit()?{}:{disabled:''})}));
  const n=field('Название своего предмета',''),w=field('Вес (фунты), пусто = неизвестно','','number'),p=field('Цена (серебряные), пусто = неизвестно','','number');w.i.step='any';p.i.step='any';
  add.append(n.l);if(gm())add.append(w.l,p.l);add.append(btn('Добавить свой предмет',()=>{if(!n.i.value.trim())return;const weight=gm()&&w.i.value!==''?Number(w.i.value):null,price=gm()&&p.i.value!==''?Number(p.i.value):null;if(weight!==null&&(!Number.isFinite(weight)||weight<0)||price!==null&&(!Number.isFinite(price)||price<0))return;const item=M.cleanItem({id:makeId(),name:n.i.value,weightLb:weight,priceSp:price,qty:1,source:'Указано пользователем',carried:true});if(item)void change(s=>{if(s.inventory.length>=400)return false;s.inventory.push(item);});},{...(canEdit()?{}:{disabled:''})}));area.append(add);void loadAll();
}
function render(){
  if(!view())return;
  const prior=root.querySelector('.sheet-content')?.scrollTop||0;root.replaceChildren();
  const header=el('header',{class:'sheet-header'}),back=btn('‹ Отряд',()=>{epoch++;stopTarget();target=null;for(const stop of stops)stop();stops=[];listen();render();});if(!gm()||!target)back.style.visibility='hidden';
  header.append(back,el('h2',{},profile?.name||'Листы персонажей'),btn('×',()=>close(),{class:'sheet-close','aria-label':'Закрыть'}));root.append(header);
  if(profile){root.append(el('div',{class:'sheet-subtitle'},[profile.race,profile.className,profile.level?'Уровень '+profile.level:'',profile.background].filter(Boolean).join(' · ')));
    const tabs=el('nav',{class:'sheet-tabs'});for(const [key,label] of [['overview','Основное'],['spells','Бой и заклинания'],['inventory','Инвентарь'],['features','Особенности'],['story','Предыстория'],...(profile.notes?[['notes','Заметки из листа']]:[]),...(gm()?[['edit','Настройка мастера']]:[])])tabs.append(btn(label,()=>{tab=key;render();},{'aria-pressed':String(tab===key)}));root.append(tabs);}
  const area=el('div',{class:'sheet-content','data-tab':profile?tab:'roster'});root.append(area);
  if(!target&&gm()){
    const grid=el('div',{class:'sheet-roster'});for(const [id,raw] of Object.entries(profiles)){const p=M.decode(raw);if(M.uidValid(id)&&p)grid.append(btn(p.value.name||'Без имени',()=>selectTarget(id)));}
    area.append(grid);importEditor(area,null,null,0);
  }else if(!profileLoaded)area.append(el('p',{},'Загружаем лист персонажа…'));
  else if(!profile){area.append(el('p',{},error||'Мастер ещё не назначил тебе лист персонажа.'));if(gm()&&target)importEditor(area,target,null,0);else if(!gm())area.append(el('p',{},'Передай мастеру свой UID: '+owner));}
  else if(tab==='overview')overview(area);
  else if(tab==='spells')spells(area);
  else if(tab==='inventory')inventory(area);
  else if(tab==='features'){renderResources(area);area.append(el('h3',{},'Особенности и способности'),el('p',{class:'sheet-description'},profile.features.replace(/^Мировоззрение:[^\n]*\n?/mu,'')||'Не заполнено.'));}
  else if(tab==='story')area.append(el('div',{class:'sheet-parchment sheet-description'},profile.backstory||'Предыстория ещё не импортирована.'));
  else if(tab==='notes')area.append(el('div',{class:'sheet-parchment sheet-description'},profile.notes));
  else if(tab==='edit'&&gm())importEditor(area,target,profile,profileRev);
  if((!gm()||target===owner||!target)&&(!profile||tab==='overview'))area.append(personalTransferPanel({el,btn,field,auth,ready}));
  const status=el('div',{class:'sheet-status','aria-live':'polite'});root.append(status);paintStatus();area.scrollTop=prior;
}
function syncAuth(){
  if(!ready()){if(owner!==null)reset();owner=null;icon?.remove();icon=null;return;}
  if(owner!==auth().uid){reset();owner=auth().uid;startRestSync(auth(),()=>paintStatus());}
  const bar=window.map?.zoomControl?.getContainer();if(!bar)return;
  if(!icon||!icon.isConnected){
    icon=el('a',{id:'dnd-player-sheet-icon',href:'#',role:'button','aria-label':'Лист персонажа',title:'Лист персонажа','aria-expanded':'false'});
    icon.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();open();});
    icon.addEventListener('keydown',e=>{if(e.key===' '){e.preventDefault();open();}});
    bar.insertBefore(icon,bar.querySelector('#dnd-tactical-eye'));
  }
  const journal=bar.querySelector('#dnd-journal-icon');if(journal&&journal.nextElementSibling!==icon)journal.after(icon);
}
const wait=setInterval(()=>{syncAuth();const a=auth()?.auth;if(a&&typeof a.onAuthStateChanged==='function'&&window.map?.zoomControl){clearInterval(wait);a.onAuthStateChanged(()=>queueMicrotask(syncAuth));}},300);
syncAuth();
