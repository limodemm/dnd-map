/* Owner-authorized private data handoff. No master read access, no public exports. */
const UID=/^[A-Za-z0-9_-]{1,128}$/;
const LIMIT=1000000;
const canonical=value=>value===null||typeof value!=='object'?JSON.stringify(value):Array.isArray(value)?'['+value.map(canonical).join(',')+']':'{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
export function validateMarkers(raw){
  if(raw===null)return null;
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw Error('Некорректные метки');
  for(const [key,m] of Object.entries(raw)){
    if(!m||typeof m!=='object'||String(m.id)!==key||!Number.isSafeInteger(m.id)||!Number.isFinite(m.lat)||!Number.isFinite(m.lng)||typeof m.title!=='string'||typeof m.description!=='string'||!['camp','cave','note','interest','quest'].includes(m.type))throw Error('Некорректная метка');
  }
  return Object.keys(raw).length?raw:null;
}
export function unpackTransfer(raw,from,now,M){
  if(!raw||raw.from!==from||!UID.test(from)||!Number.isFinite(raw.expiresAt)||raw.expiresAt<=now)throw Error('Нет действующего переноса от указанного UID');
  if(typeof raw.journal!=='string'||raw.journal.length>LIMIT||typeof raw.markers!=='string'||raw.markers.length>LIMIT)throw Error('Некорректная копия');
  const markers=validateMarkers(JSON.parse(raw.markers));
  let journal=null;
  if(raw.journal!=='null'){
    if(!M.decode({revision:1,payload:raw.journal}))throw Error('Некорректный журнал');
    journal=raw.journal;
  }
  return {journal,markers};
}
export function targetCompatible(kind,current,source){
  if(source===null||current===null)return true;
  return kind==='journal'?current.payload===source:canonical(current)===canonical(source);
}
const firebase=()=>import('https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js');
const now=()=>Math.floor(window.getRouteSynchronizedNow?.()||Date.now());
async function context(auth,ready){
  if(!ready())throw Error('Нет авторизации');
  const uid=auth().uid,F=await firebase(),db=auth().database;
  const valid=()=>ready()&&auth().uid===uid;
  const guard=()=>{if(!valid())throw Error('UID изменился');};
  guard();
  return {uid,F,db,guard,valid,ref:path=>F.ref(db,path)};
}
async function flush(){
  if(!window.flushPersonalJournal||!window.flushPersonalMarkers)throw Error('Личные данные ещё загружаются');
  await window.flushPersonalJournal();await window.flushPersonalMarkers();
}
async function offer(auth,ready,to){
  const c=await context(auth,ready),{uid,F,ref,guard}=c;
  if(!UID.test(to)||to===uid)throw Error('Укажи другой действующий UID');
  await flush();guard();
  const [j,m]=await Promise.all([F.get(ref('journalV1/'+uid)),F.get(ref('players/'+uid+'/markers'))]);guard();
  const journal=j.val()===null?'null':j.val().payload;
  const markers=JSON.stringify(validateMarkers(m.val()));
  if(typeof journal!=='string'||journal.length>LIMIT||markers.length>LIMIT)throw Error('Копия слишком большая');
  if(journal!=='null'&&!window.DndJournalModel.decode({revision:1,payload:journal}))throw Error('Журнал повреждён');
  await F.set(ref('personalDataTransfers/'+to),{from:uid,expiresAt:now()+23*60*60*1000,journal,markers});
  guard();
}
async function receive(auth,ready,from){
  const c=await context(auth,ready),{uid,F,ref,guard,valid}=c;
  if(!UID.test(from)||from===uid)throw Error('Укажи прежний UID');
  await flush();guard();
  const grant=ref('personalDataTransfers/'+uid),journal=ref('journalV1/'+uid),markers=ref('players/'+uid+'/markers');
  const [g,j,m]=await Promise.all([F.get(grant),F.get(journal),F.get(markers)]);guard();
  const raw=g.val(),data=unpackTransfer(raw,from,now(),window.DndJournalModel);
  if(!targetCompatible('journal',j.val(),data.journal)||!targetCompatible('markers',m.val(),data.markers))throw Error('У нового UID уже есть другие данные. Перезапись запрещена.');
  // Separate revision-checked transactions are intentionally retryable. If one
  // succeeds and the other fails, identical data is accepted on the next try.
  for(const [kind,path,source] of [['journal',journal,data.journal],['markers',markers,data.markers]]){
    if(source===null)continue;
    guard();
    const result=await F.runTransaction(path,current=>{
      if(!valid()||raw.expiresAt<=now()||current!==null)return;
      return kind==='journal'?{revision:1,payload:source}:source;
    },{applyLocally:false});
    if(!result.committed&&(!result.snapshot.exists()||!targetCompatible(kind,result.snapshot.val(),source)))throw Error('Данные изменились во время переноса. Исходная копия сохранена.');
  }
  guard();await F.remove(grant);guard();
}
export function personalTransferPanel({el,btn,field,auth,ready}){
  const panel=el('details',{class:'sheet-parchment'}),label=el('summary',{},'Перенос личных данных');
  const status=el('p',{'role':'status'}),destination=field('UID нового устройства',''),source=field('Прежний UID','');
  for(const f of [destination,source]){f.i.autocomplete='off';f.i.spellcheck=false;f.i.maxLength=128;}
  let busy=false;
  const run=async action=>{if(busy)return;busy=true;send.disabled=claim.disabled=cancel.disabled=true;status.textContent='Сохранение…';
    try{await action();}catch(e){status.textContent=String(e.message||e);}finally{busy=false;send.disabled=claim.disabled=cancel.disabled=false;}};
  const send=btn('Разрешить перенос',()=>void run(async()=>{
    const to=destination.i.value.trim();if(!UID.test(to)||to===auth()?.uid)throw Error('Укажи другой UID');
    if(!confirm('Передать личный журнал, заметки и метки владельцу UID '+to+'? Проверь UID. Доступ к копии действует 23 часа.')){status.textContent='Отменено';return;}
    await offer(auth,ready,to);status.textContent='Копия подготовлена. На новом устройстве введи старый UID и нажми «Принять».';
  }));
  const claim=btn('Принять данные',()=>void run(async()=>{
    if(!confirm('Восстановить личные данные из прежнего UID? Другие данные не перезаписываются.')){status.textContent='Отменено';return;}
    await receive(auth,ready,source.i.value.trim());status.textContent='Метки и журнал перенесены. Старые данные сохранены как резервная копия.';
  }));
  const cancel=btn('Отозвать копию',()=>void run(async()=>{
    const c=await context(auth,ready),to=destination.i.value.trim();if(!UID.test(to))throw Error('Укажи UID получателя');
    const target=c.ref('personalDataTransfers/'+to),snapshot=await c.F.get(target);c.guard();
    if(snapshot.val()?.from!==c.uid)throw Error('Нет твоей активной копии');
    await c.F.remove(target);status.textContent='Копия отозвана.';
  }));
  panel.append(label,el('p',{},'Текущий UID: '+(auth()?.uid||'—')),el('p',{},'На старом устройстве разреши перенос, на новом — прими. Журнал, заметки внутри карточек и метки копируются приватно. Лист персонажа переносит мастер прежней кнопкой. Не редактируй данные на старом устройстве после подготовки копии.'),destination.l,send,cancel,source.l,claim,status);
  return panel;
}
