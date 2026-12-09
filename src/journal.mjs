/* V63: private journal. Uses the existing Firebase app; never touches map data. */
import { ref, onValue, runTransaction } from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js';
import { createCodex } from './journal-codex.mjs?v=64.13';
import { parseReference } from './codex-model.mjs?v=63.3';
const M=window.DndJournalModel, wrapper=document.getElementById('map-wrapper');
const el=(tag,attrs={},label='')=>{const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(label)n.textContent=label;return n;};
const btn=(label,action,attrs={})=>{const b=el('button',{type:'button',...attrs},label);b.addEventListener('click',action);return b;};
let uid=null,icon=null,root=null,screen='menu',doc=M.empty(),revision=0,dirty=false,remote=null,cloud='local',pending=false,unsub=null,unsubConnection=null,connected=false,epoch=0,timer=null,selected=null,query='',onlyPinned=false,preview=false,status=null,list=null,detail=null,search=null,syncButton=null,reloadButton=null,localFailure=false,notice='';
let collapsedSessions=new Set(),sessionFilter='all',collectionArea=null,collectionSelected=null,collectionQuery='',collectionDraft=null;
const allowed=()=>Boolean(window.dndFirebase?.ready&&window.dndFirebase?.uid&&window.dndFirebase?.auth?.currentUser?.uid===window.dndFirebase.uid);
const same=()=>allowed()&&window.dndFirebase.uid===uid;
const storageKey=()=> 'dnd-journal-v1:'+uid;
const note=()=>doc.entries.find(e=>e.type==='note'&&e.id===selected);
const lastNote=()=>doc.entries.filter(e=>e.type==='note').at(-1)?.id||null;
let characterSlot=null,returnScreen='characters',codexArea=null,codexPicker=null,galleryInsert=null,gallerySelection=null;
const codex=createCodex({el,btn,same,onChange:()=>{
  if(!root||root.hidden)return;
  if(screen==='characters'&&characterSlot===null&&codexArea)codex.renderGrid(codexArea,openCharacter);
  if(screen==='notes'&&codexPicker)codex.refreshPicker(codexPicker);
  if(screen==='notes'&&preview)renderDetail();
  if(screen==='characters'&&characterSlot!==null&&codexArea)renderCharacterLinks();
  if(screen==='gallery'&&codexArea)codex.renderGallery(codexArea,galleryInsert);
}});
const gameTime=()=>{try{const h=window.partyPlaybackState&&window.getPartyGameTimeHours?.();return Number.isFinite(h)&&h>=0?Math.floor(h*60):null;}catch(e){return null;}};
const id=()=>crypto.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
function persist(){
  if(!same())return;
  try{localStorage.setItem(storageKey(),JSON.stringify({revision,dirty,doc:M.clean(doc)}));localFailure=false;}
  catch(e){localFailure=true;}
  renderStatus();
}
function load(){
  doc=M.empty();revision=0;dirty=false;localFailure=false;notice='';
  try{const saved=JSON.parse(localStorage.getItem(storageKey())||'null');if(saved){doc=M.clean(saved.doc);revision=Number.isInteger(saved.revision)&&saved.revision>=0?saved.revision:0;dirty=saved.dirty===true;}}catch(e){}
}
function renderStatus(){
  if(!status)return;
  const states={local:'Лично · сохранено в браузере',waiting:'Проверяем облачное хранилище…',ready:connected?'Лично · облачная копия':'Нет связи · сохранено в браузере',denied:'Лично · браузер (облако не настроено)',conflict:'Есть другая облачная версия · локальные записи сохранены',error:'Ошибка облака · записи сохранены в браузере'};
  // Normal autosave does not clutter the page. Errors and conflicts remain visible.
  status.textContent=localFailure?'Не удалось сохранить в браузере. Не закрывай журнал.':pending?'Синхронизация…':notice||states[cloud]+(dirty&&cloud==='ready'?' · есть изменения':'');
  status.hidden=!(localFailure||notice||cloud==='denied'||cloud==='conflict'||cloud==='error'||cloud==='ready'&&!connected);
  if(status.parentElement)status.parentElement.hidden=status.hidden&&cloud!=='conflict'&&!localFailure;
  const emergency=status.parentElement?.querySelector('.journal-emergency-export');
  if(emergency)emergency.hidden=!(cloud==='conflict'||localFailure||cloud==='error');
  if(reloadButton)reloadButton.hidden=cloud!=='conflict';
}
function changed(){
  if(!same())return;
  dirty=true;notice='';persist();
  clearTimeout(timer);
  if(cloud==='ready'&&connected&&!pending)timer=setTimeout(()=>void sync(),900);
}
function applyCloud(r){
  doc=r.doc;revision=r.revision;dirty=false;cloud='ready';notice='';persist();
  if(!note())selected=null;
  if(screen==='notes'&&root&&!root.hidden){renderList();renderDetail();}
  if(screen==='characters'&&characterSlot!==null&&root&&!root.hidden)renderCharacterLinks();
  if(['taxidermy','maps'].includes(screen)&&collectionArea&&root&&!root.hidden&&!collectionDraft)renderCollection();
}
function receive(value){
  if(value===null){
    remote=null;
    if(revision>0){cloud='conflict';notice='Облачная копия отсутствует; локальная не удалена.';}
    else{cloud='ready';if(dirty&&connected&&!pending){clearTimeout(timer);timer=setTimeout(()=>void sync(),900);}}
    renderStatus();return;
  }
  const r=M.decode(value);
  if(!r){cloud='error';notice='Некорректная облачная копия. Запись отключена.';renderStatus();return;}
  if(remote&&r.revision<remote.revision)return;
  remote=r;
  if(pending)return;
  if(r.revision===revision){cloud='ready';if(dirty&&connected){clearTimeout(timer);timer=setTimeout(()=>void sync(),900);}renderStatus();return;}
  if(dirty){cloud='conflict';notice='Облако изменилось на другом устройстве; локальный черновик сохранён.';renderStatus();return;}
  applyCloud(r);
}
function connect(){
  if(unsub||!same())return;
  const session=epoch,db=window.dndFirebase.database,owner=uid;
  cloud='waiting';renderStatus();
  unsubConnection=onValue(ref(db,'.info/connected'),s=>{
    if(session!==epoch||!same())return;
    connected=s.val()===true;renderStatus();
    if(connected&&cloud==='ready'&&dirty&&!pending){clearTimeout(timer);timer=setTimeout(()=>void sync(),900);}
  });
  unsub=onValue(ref(db,'journalV1/'+owner),s=>{
    if(session===epoch&&same())receive(s.val());
  },()=>{if(session===epoch&&same()){cloud='denied';notice='';renderStatus();}});
}
async function sync(){
  if(!same()||!connected||pending||!dirty||cloud!=='ready')return;
  const session=epoch,owner=uid,expected=revision;
  let payload;try{payload=M.encode(doc);}catch(e){notice=e.message;renderStatus();return;}
  pending=true;renderStatus();
  try{
    const result=await runTransaction(ref(window.dndFirebase.database,'journalV1/'+owner),current=>{
      if(session!==epoch||!same()||uid!==owner)return undefined;
      const actual=current===null?0:current.revision;
      if(actual!==expected)return undefined;
      return {revision:expected+1,payload};
    },{applyLocally:false});
    if(session!==epoch||!same())return;
    if(!result.committed){remote=M.decode(result.snapshot.val());cloud='conflict';notice='Изменения не перезаписаны: другая облачная версия.';return;}
    revision=expected+1;
    dirty=M.encode(doc)!==payload;
    const newest=remote;
    remote=M.decode(result.snapshot.val());
    if(newest&&newest.revision>revision){remote=newest;if(dirty){cloud='conflict';notice='Облако изменилось; локальный черновик сохранён.';}else applyCloud(newest);}
    else{cloud='ready';notice='';persist();}
  }catch(e){if(session===epoch){cloud='error';notice='Облачное сохранение не удалось; локальная копия сохранена.';}}
  finally{if(session===epoch){pending=false;persist();renderStatus();if(dirty&&cloud==='ready'&&connected){clearTimeout(timer);timer=setTimeout(()=>void sync(),900);}}}
}
function exportBackup(){
  if(!same())return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(M.clean(doc),null,2)],{type:'application/json'}));
  const a=el('a',{href:url,download:'journal-backup.json'});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function acceptRemote(){
  if(!same()||!confirm('Принять облачную версию? Текущие записи будут сохранены отдельным локальным черновиком.'))return;
  try{localStorage.setItem(storageKey()+':recovery:'+Date.now(),JSON.stringify(M.clean(doc)));}catch(e){notice='Не удалось сохранить черновик. Сначала скачай его.';renderStatus();return;}
  if(remote)applyCloud(remote);else{doc=M.empty();revision=0;dirty=false;cloud='ready';notice='';persist();renderList();renderDetail();}if(['taxidermy','maps'].includes(screen)){collectionDraft=null;collectionSelected=null;renderCollection();}
}
function setScreen(next){
  screen=next;preview=false;characterSlot=null;galleryInsert=null;gallerySelection=null;collectionSelected=null;collectionQuery='';collectionDraft=null;render();
  if(['notes','taxidermy','maps'].includes(next))connect();
  if(next!=='menu')codex.start();
}
function openCharacter(slot,fromNote=false){
  if(!same())return;
  returnScreen=fromNote?'notes':'characters';characterSlot=slot;screen='characters';render();
}
function renderCharacterLinks(){
  if(!codexArea||screen!=='characters'||characterSlot===null)return;
  codexArea.querySelector('.journal-character-links')?.remove();
  if(!codex.getCharacter(characterSlot))return;
  const section=el('section',{class:'journal-character-links'}),notes=M.linkedNotes(doc,characterSlot);
  section.append(el('h3',{},'Упоминания в моих записях · '+notes.length));
  if(!notes.length)section.append(el('p',{},'Пока нет записей со ссылкой на этого персонажа.'));
  for(const entry of notes){
    const b=btn('',()=>{selected=entry.id;query='';onlyPinned=false;sessionFilter='all';collapsedSessions.delete(entry.session);setScreen('notes');preview=true;renderDetail();});
    b.append(el('strong',{},entry.title||'Без названия'),el('small',{},M.sessionTitle(doc,entry.session)));section.append(b);
  }
  codexArea.append(section);
}
function renderCollection(){
  if(!collectionArea||!['taxidermy','maps'].includes(screen))return;
  const kind=screen,maps=kind==='maps',area=collectionArea;
  area.replaceChildren();
  const toolbar=el('div',{class:'journal-collection-tools'}),search=el('input',{type:'search',placeholder:maps?'Поиск карт…':'Поиск трофеев…','aria-label':'Поиск в коллекции'});
  search.value=collectionQuery;
  const list=el('div',{class:'journal-collection-list'}),page=el('section',{class:'journal-collection-page'});
  function showList(){
    list.replaceChildren();
    const q=collectionQuery.trim().toLocaleLowerCase('ru'),records=M.collection(doc,kind).filter(v=>[v.name,v.origin,v.description].join(' ').toLocaleLowerCase('ru').includes(q));
    for(const v of records){
      const b=btn('',()=>{collectionSelected=v.id;collectionDraft=null;renderCollection();},{'aria-pressed':String(collectionSelected===v.id)});
      b.append(el('strong',{},v.name),el('small',{},(maps?'':v.quantity+' шт. · ')+(v.origin||'Место не указано')));list.append(b);
    }
    if(!records.length)list.append(el('p',{},q?'Ничего не найдено':maps?'Пока нет карт.':'Пока нет трофеев.'));
  }
  search.addEventListener('input',()=>{collectionQuery=search.value;showList();});
  toolbar.append(btn(maps?'+ Карта':'+ Трофей',()=>{collectionSelected=null;collectionDraft={id:id(),name:'',origin:'',description:'',quantity:1,imageId:'',createdAt:Date.now()};renderCollection();collectionArea.querySelector('.journal-collection-page input')?.focus();}),search);
  if(maps)toolbar.append(btn('Библиотека рисунков',()=>openGallery()));
  area.append(toolbar);
  const workspace=el('div',{class:'journal-collection-workspace'});workspace.append(list,page);area.append(workspace);
  showList();
  const record=M.collection(doc,kind).find(v=>v.id===collectionSelected);
  if(!record&&!collectionDraft){page.append(el('h3',{},maps?'Мои карты':'Мои трофеи'),el('p',{},maps?'Храни названия карт, сведения о местности и рисунки из открытой библиотеки.':'Записывай добытые части существ, ингредиенты и памятные трофеи. Количество вводится вручную.'));return;}
  if(!collectionDraft&&record)collectionDraft={...record,baseRecord:JSON.stringify(record)};
  const draft=collectionDraft;
  const fields=[['Название','name','input',140],[maps?'Местность / источник':'Существо / источник','origin','input',160],['Описание','description','textarea',4000]];
  if(!maps)fields.splice(2,0,['Количество','quantity','input',4]);
  for(const [label,key,tag,max] of fields){
    const wrap=el('label',{class:'journal-collection-field'}),input=el(tag,{'aria-label':label,maxlength:max});
    if(key==='quantity'){input.type='number';input.min=1;input.max=9999;input.step=1;}
    input.value=draft[key];input.addEventListener('input',()=>{draft[key]=key==='quantity'?Number(input.value):input.value;});
    wrap.append(el('span',{},label),input);page.append(wrap);
  }
  if(maps){
    const image=el('div',{class:'journal-collection-image'});
    if(draft.imageId){codex.renderImageReference(image,draft.imageId);page.append(image);}
    page.append(btn(draft.imageId?'Заменить рисунок':'Выбрать рисунок',()=>openGallery(token=>{
      const link=parseReference(token);if(!link||link.type!=='image'||!same())return;
      draft.imageId=link.id;screen='maps';galleryInsert=null;render();
    })));
    if(draft.imageId)page.append(btn('Убрать рисунок',()=>{draft.imageId='';renderCollection();}));
  }
  const message=el('p',{class:'journal-collection-message','aria-live':'polite'}),actions=el('div',{class:'journal-collection-actions'});
  actions.append(btn('Сохранить',()=>{
    if(!same()||!draft.name.trim()||!Number.isInteger(draft.quantity)||draft.quantity<1||draft.quantity>9999){message.textContent='Укажи название и корректное количество.';return;}
    // Do not exceed the existing per-user journal payload limit.
    if(draft.baseRecord!==undefined&&JSON.stringify(M.collection(doc,kind).find(v=>v.id===draft.id))!==draft.baseRecord){message.textContent='Запись изменилась на другом устройстве. Открой её заново.';return;}
    const copy=M.clean(doc);
    if(!M.saveCollectible(copy,kind,draft)){message.textContent='Не удалось сохранить: достигнут предел коллекции.';return;}
    try{M.encode(copy);}catch(e){message.textContent=e.message;return;}
    doc=copy;collectionSelected=draft.id;collectionDraft=null;changed();renderCollection();
    const saved=collectionArea.querySelector('.journal-collection-message');if(saved)saved.textContent='Сохранено.';
  }),btn('Отмена',()=>{collectionDraft=null;collectionSelected=null;renderCollection();}));
  if(record)actions.append(btn('Удалить',()=>{if(!same()||!confirm('Удалить эту запись из коллекции?'))return;if(draft.baseRecord!==undefined&&JSON.stringify(M.collection(doc,kind).find(v=>v.id===draft.id))!==draft.baseRecord){message.textContent='Запись изменилась. Открой её заново.';return;}M.removeCollectible(doc,kind,record.id);collectionSelected=null;collectionDraft=null;changed();renderCollection();}));
  page.append(actions,message);
}
function openGallery(insert=null,selection=null){
  returnScreen=screen;galleryInsert=insert;gallerySelection=selection;screen='gallery';render();codex.start();
}
function backSection(){
  if(screen==='characters'&&characterSlot!==null){
    if(returnScreen==='notes'){screen='notes';preview=true;characterSlot=null;render();}
    else{characterSlot=null;render();}
  }else if(screen==='gallery'){screen=returnScreen;galleryInsert=null;gallerySelection=null;characterSlot=null;render();}
  else setScreen('menu');
}
function open(next='menu'){
  if(!same()||document.body.classList.contains('dnd-tactical-open')||document.body.classList.contains('dnd-sheet-open'))return;
  if(!root)build();
  root.hidden=false;document.body.classList.add('dnd-journal-open');
  icon?.setAttribute('aria-expanded','true');
  setScreen(next);root.querySelector('.journal-close').focus();
}
function close(restore=true){
  if(!root)return;
  root.hidden=true;document.body.classList.remove('dnd-journal-open');icon?.setAttribute('aria-expanded','false');
  if(restore&&icon?.isConnected)icon.focus();
}
function build(){
  root=el('section',{id:'dnd-journal',role:'dialog','aria-modal':'true','aria-label':'Журнал приключений'});root.hidden=true;
  wrapper.append(root);
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close();return;}
    if(e.key==='Tab'){
      const f=[...root.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled)')].filter(n=>!n.hidden&&n.getClientRects().length);
      if(e.shiftKey&&document.activeElement===f[0]){e.preventDefault();f.at(-1)?.focus();}
      else if(!e.shiftKey&&document.activeElement===f.at(-1)){e.preventDefault();f[0]?.focus();}
    }
    e.stopPropagation();
  });
}
function render(){
  if(!root||root.hidden)return;
  root.replaceChildren();status=null;syncButton=null;reloadButton=null;codexArea=null;codexPicker=null;collectionArea=null;
  root.dataset.section=screen;
  const header=el('header',{class:'journal-header'});
  const title=el('h2',{},screen==='notes'?'Личные хроники':screen==='characters'?'Лица этого мира':screen==='gallery'?'Библиотека рисунков':screen==='taxidermy'?'Таксидермия':screen==='maps'?'Карты':'Журнал приключений');
  const back=btn('‹ Назад',backSection,{class:'journal-back'});
  if(screen==='menu')back.style.visibility='hidden';
  header.append(back,title,btn('×',()=>close(),{class:'journal-close','aria-label':'Закрыть журнал'}));
  root.append(header);
  if(screen==='menu'){
    const panel=el('div',{class:'journal-menu'});
    for(const [name,label,sub,symbol] of [['characters','Персонажи','Лица этого мира','◈'],['notes','Записи','Личные хроники приключений','✎'],['taxidermy','Таксидермия','Трофеи и материалы',''],['maps','Карты','Личный атлас','']]){
      const b=btn('',()=>setScreen(name),{class:'journal-menu-card'});
      b.append(el('img',{class:'journal-menu-emblem',src:'assets/ui/v64/'+name+(['taxidermy','maps'].includes(name)?'-2d.svg':'-2d.webp'),alt:'','aria-hidden':'true',draggable:'false'}),el('strong',{},label),el('small',{},sub));panel.append(b);
    }
    root.append(panel);
  }else if(screen==='characters'){
    codexArea=el('div',{class:'journal-character-area'});root.append(codexArea);
    if(characterSlot===null)codex.renderGrid(codexArea,openCharacter);
    else {
      codex.renderCharacter(codexArea,characterSlot,()=>{characterSlot=null;render();});
      connect();
      renderCharacterLinks();
    }
  }else if(['taxidermy','maps'].includes(screen)){
    collectionArea=el('div',{class:'journal-collection-area'});root.append(collectionArea);renderCollection();
  }else if(screen==='gallery'){
    codexArea=el('div',{class:'journal-character-area codex-gallery'});root.append(codexArea);
    codex.renderGallery(codexArea,galleryInsert);
  }else{
    const top=el('div',{class:'journal-note-tools'});
    search=el('input',{type:'search',placeholder:'Поиск по записям…','aria-label':'Поиск записей'});search.value=query;
    search.addEventListener('input',()=>{query=search.value;renderList();});
    const pin=btn('★',()=>{onlyPinned=!onlyPinned;pin.setAttribute('aria-pressed',String(onlyPinned));renderList();},{'aria-label':'Только закладки','aria-pressed':String(onlyPinned)});
    const sessions=el('select',{class:'journal-session-filter','aria-label':'Фильтр по сессии'});
    sessions.append(el('option',{value:'all'},'Все сессии'));
    for(const g of M.timeline(doc))sessions.append(el('option',{value:g.session},M.sessionTitle(doc,g.session)));
    if(!Array.from(sessions.options).some(o=>o.value===String(sessionFilter)))sessionFilter='all';
    sessions.value=String(sessionFilter);
    sessions.addEventListener('change',()=>{sessionFilter=sessions.value==='all'?'all':Number(sessions.value);if(sessionFilter!=='all')collapsedSessions.delete(sessionFilter);renderList();});
    top.append(btn('+ Запись',()=>create('note')),btn('Новая сессия',()=>create('session'),{title:'Поставить разделительную черту и начать следующую сессию'}),search,sessions,pin);
    root.append(top);
    const workspace=el('div',{class:'journal-workspace'});
    list=el('nav',{class:'journal-list','aria-label':'Записи и сессии'});
    detail=el('section',{class:'journal-page','aria-label':'Редактор записи'});
    workspace.append(list,detail);root.append(workspace);
    if(!note())selected=lastNote();
    renderList();renderDetail();
  }
  if(['notes','taxidermy','maps'].includes(screen)){
    const footer=el('footer',{class:'journal-footer'});
    status=el('span',{'aria-live':'polite'});
    reloadButton=btn('Принять облачную версию',acceptRemote);
    const emergency=btn('Скачать черновик',exportBackup,{class:'journal-emergency-export',title:'Только при сбое или конфликте: сохранить свои записи в файл'});
    emergency.hidden=true;
    footer.append(status,reloadButton,emergency);
    root.append(footer);renderStatus();
  }
}
function create(type){
  if(!same())return;
  const entry=M.add(doc,type,id(),gameTime(),Date.now());
  if(!entry){notice='Достигнут предел записей журнала.';renderStatus();return;}
  query='';onlyPinned=false;sessionFilter='all';collapsedSessions.delete(entry.session);
  if(type==='note')selected=entry.id;
  changed();render();
  if(type==='note')detail.querySelector('input')?.focus();
  else list.lastElementChild?.scrollIntoView({block:'nearest',inline:'nearest'});
}
function renderList(){
  if(!list||screen!=='notes')return;
  const scrollTop=list.scrollTop,scrollLeft=list.scrollLeft;
  const sessionSelect=root?.querySelector('.journal-session-filter');
  if(sessionSelect){
    const groups=M.timeline(doc);
    if(sessionFilter!=='all'&&!groups.some(g=>g.session===sessionFilter))sessionFilter='all';
    const signature=JSON.stringify(groups.map(g=>[g.session,M.sessionTitle(doc,g.session)]));
    if(sessionSelect.dataset.signature!==signature){
      sessionSelect.replaceChildren(el('option',{value:'all'},'Все сессии'));
      for(const g of groups)sessionSelect.append(el('option',{value:g.session},M.sessionTitle(doc,g.session)));
      sessionSelect.dataset.signature=signature;
    }
    sessionSelect.value=String(sessionFilter);
  }
  list.replaceChildren();
  let count=0;
  for(const group of M.timeline(doc,query,onlyPinned)){
    if(sessionFilter!=='all'&&group.session!==sessionFilter)continue;
    const section=el('section',{class:'journal-session-group'});
    const line=el('div',{class:'journal-session-heading'});
    const collapsed=!query&&!onlyPinned&&collapsedSessions.has(group.session);
    const toggle=btn((collapsed?'▸ ':'▾ ')+M.sessionTitle(doc,group.session)+' · '+group.notes.length,()=>{
      if(collapsedSessions.has(group.session))collapsedSessions.delete(group.session);else collapsedSessions.add(group.session);renderList();
    },{class:'journal-session-toggle','aria-expanded':String(!collapsed)});
    if(query||onlyPinned)toggle.disabled=true;
    const rename=btn('✎',()=>{
      if(!same())return;
      const title=window.prompt('Название сессии (пусто — стандартное)',doc.sessionTitles?.[group.session]||'');
      if(title===null||!M.renameSession(doc,group.session,title))return;
      changed();render();
    },{class:'journal-session-rename','aria-label':'Переименовать сессию '+group.session});
    line.append(toggle,rename);section.append(line);
    if(group.marker?.gameMinutes!=null)line.title=M.formatTime(group.marker.gameMinutes);
    const notes=el('div',{class:'journal-session-notes'});notes.hidden=collapsed;
    for(const entry of group.notes){
      const b=btn('',()=>{selected=entry.id;preview=false;renderList();renderDetail();},{class:'journal-list-note','aria-pressed':String(selected===entry.id)});
      b.append(el('strong',{},(entry.pinned?'★ ':'')+(entry.title||'Без названия')));
      const sub=M.formatTime(entry.gameMinutes)||(entry.body.trim().slice(0,65)||'Новая запись');
      b.append(el('small',{},sub));notes.append(b);count++;
    }
    section.append(notes);list.append(section);
  }
  if(!count&&(query||onlyPinned))list.append(el('p',{class:'journal-empty-list'},'Ничего не найдено'));
  else if(!doc.entries.length)list.append(el('p',{class:'journal-empty-list'},'Хроники пока пусты.'));
  list.scrollTop=scrollTop;list.scrollLeft=scrollLeft;
}

function formatPreview(container,text){
  // Construct DOM nodes only, never interpolate note text into innerHTML.
  for(const line of text.split('\n')){
    const match=line.match(/^(#{1,3})\s+(.*)$/);
    const node=el(match?'h'+(match[1].length+2):'p');
    let value=match?match[2]:line;
    if(value.startsWith('- '))value='• '+value.slice(2);
    if(value.startsWith('> ')){node.className='journal-quote';value=value.slice(2);}
    const chunks=value.split(/(\[\[(?:npc:\d+|image:[A-Za-z0-9_-]{1,80})\]\]|\*\*[^*]+\*\*|\*[^*]+\*)/g);
    for(const chunk of chunks){
      const link=parseReference(chunk);
      if(link?.type==='npc'){const person=codex.getCharacter(link.id);if(person)node.append(btn(person.name,()=>openCharacter(Number(link.id),true),{class:'journal-inline-link'}));else node.append(document.createTextNode('Неоткрытый персонаж'));}
      else if(link?.type==='image'){const holder=el('span',{class:'journal-inline-image'});node.append(holder);codex.renderImageReference(holder,link.id);}
      else if(chunk.startsWith('**')&&chunk.endsWith('**')&&chunk.length>4)node.append(el('strong',{},chunk.slice(2,-2)));
      else if(chunk.startsWith('*')&&chunk.endsWith('*')&&chunk.length>2)node.append(el('em',{},chunk.slice(1,-1)));
      else node.append(document.createTextNode(chunk));
    }
    container.append(node);
  }
}
function renderDetail(){
  if(!detail||screen!=='notes')return;
  detail.replaceChildren();
  const e=note();
  if(!e){const empty=el('div',{class:'journal-page-empty'});empty.append(el('span',{'aria-hidden':'true'},'✧'),el('h3',{},'Первая страница'),el('p',{},'Запиши события, имена и открытия своего приключения.'),btn('Начать запись',()=>create('note')));detail.append(empty);return;}
  const meta=el('div',{class:'journal-page-meta'});
  const move=el('select',{'aria-label':'Переместить запись в сессию'});
  for(const g of M.timeline(doc))move.append(el('option',{value:g.session},M.sessionTitle(doc,g.session)));
  move.value=String(e.session);
  move.addEventListener('change',()=>{if(!same())return;const n=Number(move.value);if(M.moveNote(doc,e.id,n,Date.now())){collapsedSessions.delete(n);if(sessionFilter!=='all')sessionFilter=n;changed();render();}});
  meta.append(move,el('span',{},M.formatTime(e.gameMinutes)||'Игровое время не указано'));
  const timeButton=btn('Время сейчас',()=>{if(!same())return;const t=gameTime();if(t===null){notice='Игровые часы пока недоступны.';renderStatus();return;}e.gameMinutes=t;e.updatedAt=Date.now();changed();renderDetail();renderList();});
  meta.append(timeButton);detail.append(meta);
  const title=el('input',{class:'journal-title',placeholder:'Название записи',maxlength:140,'aria-label':'Название записи'});title.value=e.title;
  title.addEventListener('input',()=>{if(!same())return;e.title=title.value;e.updatedAt=Date.now();changed();renderList();});detail.append(title);
  {
    const toolbar=el('div',{class:'journal-editor-tools'});
    const body=el('textarea',{placeholder:'Что случилось в этом приключении?',maxlength:M.MAX_BODY,'aria-label':'Текст записи'});
    body.value=e.body;
    body.addEventListener('input',()=>{if(!same())return;e.body=body.value;e.updatedAt=Date.now();changed();renderList();});
    const format=(prefix,suffix='',placeholder='текст')=>{
      if(!same())return;
      const r=M.insert(body.value,body.selectionStart,body.selectionEnd,prefix,suffix,placeholder);
      if(r.value.length>M.MAX_BODY)return;
      body.value=r.value;e.body=r.value;e.updatedAt=Date.now();changed();body.focus();body.setSelectionRange(r.from,r.to);
    };
    if(!preview)for(const [label,p,s,ph,tip] of [['Ж','**','**','текст','Жирный'],['К','*','*','текст','Курсив'],['H','## ','','Заголовок','Заголовок'],['•','- ','','пункт','Список'],['❝','> ','','цитата','Цитата']]){
      toolbar.append(btn(label,()=>format(p,s,ph),{title:tip,'aria-label':tip}));
    }
    toolbar.append(btn(preview?'Редактировать':'Просмотр',()=>{preview=!preview;renderDetail();}),btn(e.pinned?'★ Закладка':'☆ Закладка',()=>{if(!same())return;e.pinned=!e.pinned;e.updatedAt=Date.now();changed();renderList();renderDetail();}));
    detail.append(toolbar);
    codexPicker=null;
    if(!preview){
      const insert=token=>{
        if(!same()||note()?.id!==e.id)return;
        const start=body.selectionStart,end=body.selectionEnd;
        const value=body.value.slice(0,start)+token+body.value.slice(end);
        if(value.length>M.MAX_BODY)return;
        body.value=value;body.dispatchEvent(new Event('input'));body.focus();body.setSelectionRange(start+token.length,start+token.length);
      };
      codexPicker=codex.makePicker(insert);
      codexPicker.append(btn('Рисунки',()=>{
        const start=body.selectionStart,end=body.selectionEnd,entryId=e.id;
        openGallery(token=>{
          const target=doc.entries.find(n=>n.id===entryId&&n.type==='note');
          if(!same()||!target)return;
          const value=target.body.slice(0,start)+token+target.body.slice(end);
          if(value.length>M.MAX_BODY)return;
          target.body=value;target.updatedAt=Date.now();selected=entryId;changed();screen='notes';galleryInsert=null;preview=true;render();
        });
      }));
      detail.append(codexPicker);
    }
    if(preview){const page=el('div',{class:'journal-preview'});formatPreview(page,e.body);detail.append(page);}else detail.append(body);
    const tags=el('input',{class:'journal-tags',placeholder:'Теги: город, квест, персонаж…',maxlength:200,'aria-label':'Теги'});tags.value=e.tags;
    tags.addEventListener('input',()=>{if(!same())return;e.tags=tags.value;e.updatedAt=Date.now();changed();renderList();});detail.append(tags);
  }
  const bottom=el('div',{class:'journal-page-actions'});
  bottom.append(btn('Удалить',()=>{if(!same()||!confirm('Удалить эту запись из своего журнала?'))return;doc.entries=doc.entries.filter(i=>i.id!==e.id);selected=lastNote();changed();renderList();renderDetail();},{class:'journal-delete'}));
  detail.append(bottom);
}
function reset(){
  codex.reset();codexArea=null;codexPicker=null;characterSlot=null;galleryInsert=null;
  clearTimeout(timer);epoch++;unsub?.();unsubConnection?.();unsub=null;unsubConnection=null;connected=false;remote=null;pending=false;cloud='local';close(false);root?.remove();root=null;status=null;syncButton=null;reloadButton=null;list=null;detail=null;selected=null;query='';onlyPinned=false;collapsedSessions.clear();sessionFilter='all';collectionArea=null;collectionSelected=null;collectionDraft=null;collectionQuery='';doc=M.empty();revision=0;dirty=false;
}
function syncAuth(){
  if(!allowed()){
    if(uid!==null)reset();uid=null;icon?.remove();icon=null;return;
  }
  const current=window.dndFirebase.uid;
  if(uid!==current){reset();uid=current;load();}
  const bar=window.map?.zoomControl?.getContainer();if(!bar)return;
  if(!icon||!icon.isConnected){
    icon=el('a',{id:'dnd-journal-icon',href:'#',role:'button','aria-label':'Журнал приключений',title:'Журнал приключений','aria-expanded':'false','aria-controls':'dnd-journal'});
    icon.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();open();});
    icon.addEventListener('keydown',e=>{if(e.key===' '){e.preventDefault();open();}});
    bar.insertBefore(icon,bar.querySelector('#dnd-player-sheet-icon')||bar.querySelector('#dnd-tactical-eye'));
  }
}
const wait=setInterval(()=>{
  syncAuth();
  const auth=window.dndFirebase?.auth;
  if(auth&&typeof auth.onAuthStateChanged==='function'&&window.map?.zoomControl){
    clearInterval(wait);auth.onAuthStateChanged(()=>queueMicrotask(syncAuth));
  }
},300);
syncAuth();
