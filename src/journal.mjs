/* V63: private journal. Uses the existing Firebase app; never touches map data. */
import { ref, onValue, runTransaction } from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js';
import { createCodex } from './journal-codex.mjs?v=64.18.6';
import { parseReference } from './codex-model.mjs?v=64.14.11';
import {renderRich,serializeRich,spreadForOffset,ensureEditorSelection,quoteSelection,pageTurnPlan,bookColumnLayout,journalKeyboardOpen,minimumPaperHeight,bindPaperSwipe} from './journal-book.mjs?v=64.18.10';
import {makeNpcMatcher,mentionedNpcSlots,autoNpcRanges,mentionAtPoint,mentionAtCaret} from './journal-mentions.mjs?v=64.18.6';
const M=window.DndJournalModel, wrapper=document.getElementById('map-wrapper');
const el=(tag,attrs={},label='')=>{const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));if(label)n.textContent=label;return n;};
const btn=(label,action,attrs={})=>{const b=el('button',{type:'button',...attrs},label);b.addEventListener('click',action);return b;};
let uid=null,icon=null,root=null,screen='menu',doc=M.empty(),revision=0,dirty=false,remote=null,cloud='local',pending=false,unsub=null,unsubConnection=null,connected=false,epoch=0,timer=null,selected=null,query='',onlyPinned=false,preview=false,status=null,list=null,detail=null,search=null,syncButton=null,reloadButton=null,localFailure=false,notice='';
let collapsedSessions=new Set(),sessionFilter='all',activeSession=null,bookViewport=null,bookFlow=null,bookFooter=null,bookToolbar=null,bookRange=null,bookEditor=null,bookResize=null,bookTurn=null;
const allowed=()=>Boolean(window.dndFirebase?.ready&&window.dndFirebase?.uid&&window.dndFirebase?.auth?.currentUser?.uid===window.dndFirebase.uid);
const same=()=>allowed()&&window.dndFirebase.uid===uid;
const storageKey=()=> 'dnd-journal-v1:'+uid;
const note=()=>doc.entries.find(e=>e.type==='note'&&e.id===selected);
const lastNote=()=>doc.entries.filter(e=>e.type==='note').at(-1)?.id||null;
let characterSlot=null,returnScreen='characters',codexArea=null,codexPicker=null,galleryInsert=null,gallerySelection=null;
let npcMatcher=makeNpcMatcher([]),mentionRanges=new Map();
const compactMedia=matchMedia('(max-width: 760px), (pointer: coarse) and (max-width: 1400px), (pointer: coarse) and (max-height: 680px)');
function syncCompactPanels(){
  if(!root)return;
  const compact=compactMedia.matches;
  root.dataset.compact=String(compact);
  const toc=root.dataset.tocOpen==='true',tools=root.dataset.toolsOpen==='true';
  const tocButton=root.querySelector('.journal-toc-toggle'),more=root.querySelector('.journal-tools-toggle');
  if(tocButton){tocButton.setAttribute('aria-expanded',String(toc));tocButton.textContent=toc?'‹ Книга':'Оглавление';}
  if(more){more.setAttribute('aria-expanded',String(tools));more.textContent=tools?'Свернуть':'Ещё';}
  if(screen==='notes'&&detail&&list){detail.inert=compact&&toc;list.inert=compact&&!toc;}
}
function setJournalPanel(panel,open){
  if(!root)return;
  root.dataset[panel==='toc'?'tocOpen':'toolsOpen']=String(open);
  if(open)root.dataset[panel==='toc'?'toolsOpen':'tocOpen']='false';
  syncCompactPanels();
}
function syncJournalViewport(){
  if(!root||root.hidden)return;
  syncCompactPanels();
  const active=document.activeElement,writing=!!active?.closest?.('#dnd-journal .journal-book-editor,#dnd-journal .journal-book-title');
  const h=window.visualViewport?.height||window.innerHeight;
  const keyboard=compactMedia.matches&&screen==='notes'&&journalKeyboardOpen(h,Math.max(window.innerHeight,document.documentElement.clientHeight),writing);
  if(keyboard&&root.dataset.keyboard!=='true')setJournalPanel('tools',false);
  root.dataset.keyboard=String(keyboard);
}
compactMedia.addEventListener?.('change',syncJournalViewport);
window.addEventListener('resize',syncJournalViewport,{passive:true});
window.visualViewport?.addEventListener('resize',syncJournalViewport,{passive:true});
const codex=createCodex({el,btn,same,getNote:slot=>M.characterNote(doc,slot),setNote:(slot,value)=>{if(same()&&M.setCharacterNote(doc,slot,value))changed();},onChange:()=>{
  if(!root||root.hidden)return;
  if(screen==='characters'&&characterSlot===null&&codexArea)codex.renderGrid(codexArea,openCharacter);
  if(screen==='notes'&&codexPicker){codex.refreshPicker(codexPicker);paintBookToolbar();}
  if(screen==='notes'&&bookFlow)refreshBookReferences();
  if(screen==='characters'&&characterSlot!==null&&codexArea){
    if(window.dndFirebase?.isGameMaster!==true)codex.refreshCharacter(codexArea,characterSlot,()=>{characterSlot=null;render();});
    renderCharacterLinks();
  }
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
  if(!note())selected=activeSession===null?lastNote():null;
  if(!doc.sessions.includes(activeSession))activeSession=note()?.session??doc.session;
  if(screen==='notes'&&root&&!root.hidden){renderList();renderDetail();}
  if(screen==='characters'&&characterSlot!==null&&root&&!root.hidden){codex.refreshPersonalNote(codexArea);renderCharacterLinks();}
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
window.flushPersonalJournal=async function(){
  if(!same())throw Error("Журнал ещё не привязан к текущему UID");
  connect();
  if(pending)throw Error("Журнал синхронизируется. Повтори действие.");
  if(dirty&&cloud==='ready'&&connected)await sync();
  if(dirty||pending||['conflict','error','denied'].includes(cloud)||localFailure)throw Error("Есть несохранённые записи журнала. Сначала реши конфликт или дождись синхронизации.");
};
function exportBackup(){
  if(!same())return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(M.clean(doc),null,2)],{type:'application/json'}));
  const a=el('a',{href:url,download:'journal-backup.json'});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),2000);
}
function acceptRemote(){
  if(!same()||!confirm('Принять облачную версию? Текущие записи будут сохранены отдельным локальным черновиком.'))return;
  try{localStorage.setItem(storageKey()+':recovery:'+Date.now(),JSON.stringify(M.clean(doc)));}catch(e){notice='Не удалось сохранить черновик. Сначала скачай его.';renderStatus();return;}
  if(remote)applyCloud(remote);else{doc=M.empty();revision=0;dirty=false;cloud='ready';notice='';persist();if(screen==='notes'){renderList();renderDetail();}else if(screen==='characters'){codex.refreshPersonalNote(codexArea);renderCharacterLinks();}}
}
function setScreen(next){
  setJournalPanel('toc',false);setJournalPanel('tools',false);
  screen=next;preview=false;characterSlot=null;galleryInsert=null;gallerySelection=null;render();
  if(next==='notes')connect();
  if(next!=='menu')codex.start();
}
function openCharacter(slot,fromNote=false){
  if(!same())return;
  setJournalPanel('toc',false);setJournalPanel('tools',false);
  returnScreen=fromNote?'notes':'characters';characterSlot=slot;screen='characters';render();
}
function renderCharacterLinks(){
  if(!codexArea||screen!=='characters'||characterSlot===null)return;
  codexArea.querySelector('.journal-character-links')?.remove();
  if(!codex.getCharacter(characterSlot))return;
  const match=makeNpcMatcher(codex.publicNameplates()),slot=Number(characterSlot);
  const section=el('section',{class:'journal-character-links'}),notes=doc.entries.filter(e=>e.type==='note'&&mentionedNpcSlots(e.body,match).has(slot)).sort((a,b)=>a.session-b.session||a.createdAt-b.createdAt);
  section.append(el('h3',{},'Упоминания в моих записях · '+notes.length));
  if(!notes.length)section.append(el('p',{},'Пока нет записей со ссылкой на этого персонажа.'));
  for(const entry of notes){
    const b=btn('',()=>{selected=entry.id;query='';onlyPinned=false;sessionFilter='all';collapsedSessions.delete(entry.session);setScreen('notes');});
    b.append(el('strong',{},entry.title||'Без названия'),el('small',{},M.sessionTitle(doc,entry.session)));section.append(b);
  }
  codexArea.append(section);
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
  cancelBookTurn();clearMentionHighlights();setJournalPanel('toc',false);setJournalPanel('tools',false);root.dataset.keyboard='false';
  root.hidden=true;document.body.classList.remove('dnd-journal-open');icon?.setAttribute('aria-expanded','false');
  if(restore&&icon?.isConnected)icon.focus();
}
function build(){
  root=el('section',{id:'dnd-journal',role:'dialog','aria-modal':'true','aria-label':'Журнал приключений',spellcheck:'false'});root.hidden=true;
  root.dataset.tocOpen='false';root.dataset.toolsOpen='false';root.dataset.keyboard='false';
  wrapper.append(root);
  root.addEventListener('focusin',syncJournalViewport);
  root.addEventListener('focusout',()=>requestAnimationFrame(syncJournalViewport));
  root.addEventListener('keydown',e=>{
    if(e.key==='Escape'){e.preventDefault();e.stopPropagation();if(compactMedia.matches&&root.dataset.tocOpen==='true')setJournalPanel('toc',false);else if(compactMedia.matches&&root.dataset.toolsOpen==='true')setJournalPanel('tools',false);else close();return;}
    if(e.key==='Tab'){
      const f=[...root.querySelectorAll('button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),[contenteditable=true]')].filter(n=>!n.hidden&&n.getClientRects().length);
      if(e.shiftKey&&document.activeElement===f[0]){e.preventDefault();f.at(-1)?.focus();}
      else if(!e.shiftKey&&document.activeElement===f.at(-1)){e.preventDefault();f[0]?.focus();}
    }
    e.stopPropagation();
  });
}
function render(){
  if(!root||root.hidden)return;
  cancelBookTurn();clearMentionHighlights();bookResize?.disconnect();bookResize=null;bookViewport=null;bookFlow=null;bookRange=null;bookEditor=null;
  root.replaceChildren();status=null;syncButton=null;reloadButton=null;codexArea=null;codexPicker=null;
  root.dataset.section=screen;
  const header=el('header',{class:'journal-header'});
  const title=el('h2',{},screen==='notes'?'Личные хроники':screen==='characters'?'Лица этого мира':screen==='gallery'?'Библиотека рисунков':'Журнал приключений');
  const back=btn('‹ Назад',backSection,{class:'journal-back'});
  if(screen==='menu')back.style.visibility='hidden';
  header.append(back,title,btn('×',()=>close(),{class:'journal-close','aria-label':'Закрыть журнал'}));
  root.append(header);
  if(screen==='menu'){
    const panel=el('div',{class:'journal-menu'});
    for(const [name,label,sub,symbol] of [['notes','Записи','Личные хроники приключений','✎'],['characters','Персонажи','Лица этого мира','◈']]){
      const b=btn('',()=>setScreen(name),{class:'journal-menu-card'});
      b.append(el('img',{class:'journal-menu-emblem',src:'assets/ui/v64/'+name+'-2d.webp',alt:'','aria-hidden':'true',draggable:'false'}),el('strong',{},label),el('small',{},sub));panel.append(b);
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
    const newNote=btn('+ Запись',()=>create('note'),{class:'journal-new-note'});newNote.disabled=!doc.sessions.length;
    const filters=el('div',{class:'journal-filters'});filters.append(search,sessions,pin);
    const toc=btn('Оглавление',()=>setJournalPanel('toc',root.dataset.tocOpen!=='true'),{class:'journal-toc-toggle','aria-controls':'journal-toc','aria-expanded':'false'});
    top.append(toc,newNote,btn('Новая сессия',()=>create('session'),{class:'journal-new-session',title:'Поставить разделительную черту и начать следующую сессию'}),filters);
    root.append(top);
    const workspace=el('div',{class:'journal-workspace'});
    list=el('nav',{id:'journal-toc',class:'journal-list','aria-label':'Записи и сессии'});
    detail=el('section',{class:'journal-page','aria-label':'Редактор записи'});
    workspace.append(list,detail);root.append(workspace);
    if(!note())selected=activeSession===null?lastNote():null;
    if(note())activeSession=note().session;
    else if(!doc.sessions.includes(activeSession))activeSession=doc.session;
    renderList();renderDetail();
  }
  if(screen==='notes'||screen==='characters'&&characterSlot!==null&&window.dndFirebase?.isGameMaster!==true){
    const footer=el('footer',{class:'journal-footer'});
    status=el('span',{'aria-live':'polite'});
    reloadButton=btn('Принять облачную версию',acceptRemote);
    const emergency=btn('Скачать черновик',exportBackup,{class:'journal-emergency-export',title:'Только при сбое или конфликте: сохранить свои записи в файл'});
    emergency.hidden=true;
    footer.append(status,reloadButton,emergency);
    root.append(footer);renderStatus();
  }
  syncJournalViewport();
}
function create(type){
  if(!same())return;
  const entry=M.add(doc,type,id(),gameTime(),Date.now(),activeSession??doc.session);
  if(!entry){notice='Достигнут предел записей журнала.';renderStatus();return;}
  query='';onlyPinned=false;sessionFilter='all';collapsedSessions.delete(entry.session);
  activeSession=entry.session;selected=type==='note'?entry.id:null;
  setJournalPanel('toc',false);changed();render();
  requestAnimationFrame(()=>{jumpBook(type==='note'?entry.id:null,entry.session,false);if(type==='note')findBookNote(entry.id)?.querySelector('.journal-book-title')?.focus({preventScroll:true});});
}
function renderList(){
  if(!list||screen!=='notes')return;
  const newNote=root?.querySelector('.journal-new-note');if(newNote)newNote.disabled=!doc.sessions.length;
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
      activeSession=group.session;selected=null;bookRange=null;bookEditor=null;if(collapsedSessions.has(group.session))collapsedSessions.delete(group.session);else collapsedSessions.add(group.session);renderList();jumpBook(null,group.session);paintBookToolbar();
    },{class:'journal-session-toggle','aria-expanded':String(!collapsed)});
    if(query||onlyPinned)toggle.disabled=true;
    const rename=btn('✎',()=>{
      if(!same())return;
      const title=window.prompt('Название сессии (пусто — стандартное)',doc.sessionTitles?.[group.session]||'');
      if(title===null||!M.renameSession(doc,group.session,title))return;
      changed();render();
    },{class:'journal-session-rename','aria-label':'Переименовать сессию '+group.session});
    const addNote=btn('+',()=>{activeSession=group.session;create('note');},{class:'journal-session-rename','aria-label':'Добавить запись в сессию '+group.session});
    const remove=btn('×',()=>removeSession(group.session),{class:'journal-session-rename','aria-label':'Удалить сессию '+group.session});
    line.append(toggle,rename,addNote,remove);section.append(line);
    if(group.marker?.gameMinutes!=null)line.title=M.formatTime(group.marker.gameMinutes,doc);
    const notes=el('div',{class:'journal-session-notes'});notes.hidden=collapsed;
    for(const entry of group.notes){
      const b=btn('',()=>{selected=entry.id;activeSession=entry.session;bookRange=null;bookEditor=null;setJournalPanel('toc',false);renderList();jumpBook(entry.id);paintBookToolbar();},{class:'journal-list-note','aria-pressed':String(selected===entry.id)});
      b.append(el('strong',{},(entry.pinned?'★ ':'')+(entry.title||'Без названия')));
      const sub=M.formatTime(entry.gameMinutes,doc)||(entry.body.trim().slice(0,65)||'Новая запись');
      b.append(el('small',{},sub));notes.append(b);count++;
    }
    section.append(notes);list.append(section);
  }
  if(!count&&(query||onlyPinned))list.append(el('p',{class:'journal-empty-list'},'Ничего не найдено'));
  else if(!doc.entries.length)list.append(el('p',{class:'journal-empty-list'},'Хроники пока пусты.'));
  list.scrollTop=scrollTop;list.scrollLeft=scrollLeft;
}

function removeSession(session){
  if(!same())return;
  const groups=M.timeline(doc),group=groups.find(g=>g.session===session);if(!group)return;
  const i=groups.indexOf(group),neighbor=groups[i-1]||groups[i+1];
  const count=group.notes.length;
  const message='Удалить «'+M.sessionTitle(doc,session)+'»? '+(count?'Все записи этой сессии ('+count+') будут удалены вместе с ней.':'Сессия пуста.');
  if(!confirm(message))return;
  // Retain a recoverable local snapshot before a destructive action.
  try{localStorage.setItem(storageKey()+':recovery:'+Date.now(),JSON.stringify(M.clean(doc)));}catch(e){alert('Не удалось создать резервную копию. Сессия не удалена.');return;}
  if(!M.deleteSession(doc,session))return;
  if(!note())selected=null;activeSession=note()?.session??neighbor?.session??doc.session;
  collapsedSessions.delete(session);if(sessionFilter===session)sessionFilter='all';
  changed();render();
}
function findBookNote(id){return bookFlow&&[...bookFlow.querySelectorAll('[data-book-note]')].find(n=>n.dataset.bookNote===id);}
function findBookSession(session){return bookFlow&&[...bookFlow.querySelectorAll('[data-book-session]')].find(n=>Number(n.dataset.bookSession)===session);}
function bookMetrics(){
  if(!bookViewport||!bookFlow)return null;
  const width=bookViewport.clientWidth,{columns,gap}=bookColumnLayout(width,compactMedia.matches),step=width/columns;
  const total=Math.max(columns,Math.ceil(bookFlow.scrollWidth/Math.max(1,step)-0.02));
  return {width,columns,gap,step,spread:width,total,max:Math.max(0,bookViewport.scrollWidth-width)};
}
function bookLayout(){
  if(!bookViewport||!bookFlow)return;
  let m=bookMetrics();if(!m||m.width<1)return;
  const reader=bookViewport.closest('.journal-book-scroll');
  if(reader){
    const height=compactMedia.matches?minimumPaperHeight(m.width,m.columns):0;
    const value=height+'px';
    if(reader.style.getPropertyValue('--journal-paper-height')!==value)reader.style.setProperty('--journal-paper-height',value);
    m=bookMetrics();if(!m||m.width<1)return;
  }
  if(bookTurn&&(bookTurn.width!==m.width||bookTurn.height!==bookViewport.clientHeight))cancelBookTurn();
  const oldWidth=Number(bookViewport.dataset.layoutWidth)||m.width,oldHeight=Number(bookViewport.dataset.layoutHeight)||bookViewport.clientHeight;
  const previousSpread=Math.round(bookViewport.scrollLeft/Math.max(1,oldWidth));
  const resized=oldWidth!==m.width||oldHeight!==bookViewport.clientHeight||bookViewport.dataset.columns!==String(m.columns);
  const readerHeight=reader?.clientHeight||0,readerResized=Number(bookViewport.dataset.readerHeight)!==readerHeight;
  bookViewport.dataset.readerHeight=String(readerHeight);
  bookViewport.dataset.columns=String(m.columns);
  bookViewport.dataset.layoutWidth=String(m.width);bookViewport.dataset.layoutHeight=String(bookViewport.clientHeight);
  bookFlow.style.columnCount=String(m.columns);bookFlow.style.columnGap=m.gap+'px';bookFlow.style.paddingInline=(m.gap/2)+'px';
  // A full-width pair of paper columns; extra columns overflow horizontally.
  bookFlow.style.width=m.width+'px';
  padBookEnd();
  if((resized||readerResized)&&compactMedia.matches&&!bookTurn){
    const active=document.activeElement;
    if(active?.classList.contains('journal-book-editor')&&bookFlow.contains(active))keepBookCaretVisible(active);
    else{
      if(resized)bookViewport.scrollLeft=Math.max(0,Math.min(bookViewport.scrollWidth-m.width,previousSpread*m.width));
      if(active?.classList.contains('journal-book-title')&&bookFlow.contains(active))revealPaperRect(active.getBoundingClientRect());
    }
  }
  updateBookFooter();
}
function revealPaperRect(rect){
  if(!compactMedia.matches||!bookViewport||!rect)return;
  const reader=bookViewport.closest('.journal-book-scroll');if(!reader||reader.clientHeight<1)return;
  const bounds=reader.getBoundingClientRect(),margin=10;
  if(rect.top<bounds.top+margin)reader.scrollTop+=rect.top-bounds.top-margin;
  else if(rect.bottom>bounds.bottom-margin)reader.scrollTop+=rect.bottom-bounds.bottom+margin;
}
function keepBookCaretVisible(editor){
  if(!compactMedia.matches||!bookViewport||!bookFlow||bookTurn||document.activeElement!==editor)return;
  const selection=window.getSelection();
  if(!selection?.rangeCount||!editor.contains(selection.focusNode))return;
  const range=editor.ownerDocument.createRange();
  try{range.setStart(selection.focusNode,selection.focusOffset);range.collapse(true);}catch(e){return;}
  const rect=range.getBoundingClientRect(),base=bookFlow.getBoundingClientRect(),m=bookMetrics();
  if(!m||m.width<1||(!rect.height&&!rect.width))return;
  const index=spreadForOffset(rect.left-base.left,m.step,m.columns);
  bookViewport.scrollLeft=Math.max(0,Math.min(m.max,index*m.spread));
  revealPaperRect(rect);
  updateBookFooter();
}
function padBookEnd(){
  if(!bookViewport||!bookFlow)return;
  const m=bookMetrics();if(!m||m.width<1)return;
  const tail=bookViewport.querySelector('.journal-book-tail');
  if(tail)tail.style.left=(Math.ceil(m.total/m.columns)*m.width-1)+'px';
}
function updateBookFooter(){
  if(!bookFooter||!bookViewport)return;
  const m=bookMetrics();if(!m)return;
  const total=m.total;
  const index=Math.min(Math.ceil(m.max/Math.max(1,m.spread)),Math.round(bookViewport.scrollLeft/Math.max(1,m.spread)));
  const first=Math.min(total,index*m.columns+1),last=Math.min(total,first+m.columns-1);
  bookFooter.querySelector('span').textContent=(m.columns===2?first+' — '+Math.max(first,last):String(first))+' / '+total;
  const buttons=bookFooter.querySelectorAll('button');buttons[0].disabled=!!bookTurn||bookViewport.scrollLeft<2;buttons[1].disabled=!!bookTurn||bookViewport.scrollLeft>=m.max-2;
}
function cancelBookTurn(){
  const turn=bookTurn;if(!turn)return;
  bookTurn=null;
  turn.animation?.cancel();
  turn.overlay.remove();
  turn.viewport.inert=false;
  publishMentionHighlights();
  if(bookViewport===turn.viewport)updateBookFooter();
}
function snapshotPaper(source,offset,side,m,height){
  // Use the real, already paginated DOM as a clipped paper face. No HTML
  // interpolation, network fetch, cloned event handlers or editable copies.
  const face=el('div',{class:'journal-paper-face journal-paper-'+side,'aria-hidden':'true'});
  const clone=source.cloneNode(true);
  clone.removeAttribute('id');
  const originals=source.querySelectorAll('input,textarea,select'),copies=clone.querySelectorAll('input,textarea,select');
  for(let i=0;i<copies.length;i++){copies[i].value=originals[i].value;copies[i].tabIndex=-1;}
  for(const n of clone.querySelectorAll('[id]'))n.removeAttribute('id');
  for(const n of clone.querySelectorAll('[contenteditable]'))n.setAttribute('contenteditable','false');
  for(const n of clone.querySelectorAll('[tabindex],button,input,textarea,select,a'))n.tabIndex=-1;
  clone.inert=true;clone.setAttribute('aria-hidden','true');
  Object.assign(clone.style,{position:'absolute',top:'0',left:-offset+'px',width:m.width+'px',height:height+'px',margin:'0',pointerEvents:'none'});
  face.append(clone);return face;
}
function turnBookTo(target,animate=true){
  if(!bookViewport||!bookFlow)return;
  cancelBookTurn();
  const viewport=bookViewport,flow=bookFlow,m=bookMetrics();
  if(!m||m.width<1)return;
  const from=viewport.scrollLeft,to=Math.max(0,Math.min(m.max,target));
  if(Math.abs(to-from)<2){viewport.scrollLeft=to;updateBookFooter();return;}
  const stage=viewport.parentElement,height=viewport.clientHeight;
  const plan=pageTurnPlan(from,to,m.columns,m.width);
  if(!animate||!plan||!height||matchMedia('(prefers-reduced-motion: reduce)').matches||typeof Element.prototype.animate!=='function'){
    viewport.scrollLeft=to;updateBookFooter();return;
  }
  const overlay=el('div',{class:'journal-page-turn'+(plan.forward?' is-forward':' is-backward')+(m.columns===1?' is-single':''),'aria-hidden':'true'});
  // Stationary old page is covered by the back of the turning leaf.
  // The actual new spread is revealed under the moving paper.
  if(plan.stationary!==null){
    const fixed=snapshotPaper(flow,from+plan.stationary*m.step,plan.stationary===0?'left':'right',m,height);
    fixed.classList.add('journal-turn-fixed');
    fixed.style.left=plan.stationary*m.step+'px';fixed.style.width=m.step+'px';overlay.append(fixed);
  }
  const leaf=el('div',{class:'journal-turn-leaf'});
  leaf.style.width=m.step+'px';leaf.style.left=plan.front*m.step+'px';
  leaf.style.transformOrigin=plan.forward?'left center':'right center';
  const front=snapshotPaper(flow,from+plan.front*m.step,plan.front===0?'left':'right',m,height);
  front.classList.add('journal-turn-front');
  const back=snapshotPaper(flow,to+plan.back*m.step,plan.back===0?'left':'right',m,height);
  back.classList.add('journal-turn-back');
  leaf.append(front,back);overlay.append(leaf);
  stage.append(overlay);
  const turn={viewport,overlay,animation:null,width:m.width,height};
  bookTurn=turn;
  publishMentionHighlights();
  // No horizontal sliding: while the old leaf covers the new paper,
  // position the live manuscript at the destination immediately.
  viewport.inert=true;viewport.scrollLeft=to;updateBookFooter();
  try{
    const angle=plan.forward?-180:180;
    turn.animation=leaf.animate([
      {transform:'rotateY(0deg)'},
      {transform:'rotateY('+angle+'deg)'}
    ],{duration:760,easing:'cubic-bezier(.42,.12,.34,1)',fill:'forwards'});
    turn.animation.finished.then(()=>{if(bookTurn===turn)cancelBookTurn();},()=>{if(bookTurn===turn)cancelBookTurn();});
  }catch(e){cancelBookTurn();}
}
function flipBook(direction){
  const m=bookMetrics();if(!m||bookTurn)return;
  const current=Math.round(bookViewport.scrollLeft/m.spread);
  const destination=Math.max(0,Math.min(m.max,(current+direction)*m.spread));
  if(Math.abs(destination-bookViewport.scrollLeft)<2)return;
  const reader=bookViewport.closest('.journal-book-scroll');if(reader&&compactMedia.matches)reader.scrollTop=0;
  turnBookTo(destination);
}
function jumpBook(id,session=activeSession,animate=true){
  if(!bookViewport||!bookFlow)return;
  const target=id?findBookNote(id)?.querySelector('.journal-book-title'):findBookSession(session);
  if(!target)return;
  bookLayout();
  const m=bookMetrics(),rect=target.getClientRects()[0],base=bookFlow.getBoundingClientRect();
  if(!rect||!m)return;
  const offset=rect.left-base.left;
  const index=spreadForOffset(offset,m.step,m.columns);
  turnBookTo(index*m.spread,animate);
  revealPaperRect(rect);
}
function clearMentionHighlights(){
  mentionRanges.clear();globalThis.CSS?.highlights?.delete('dnd-npc-mention');
}
function publishMentionHighlights(){
  const registry=globalThis.CSS?.highlights;
  if(!registry||typeof globalThis.Highlight!=='function')return;
  const highlight=new Highlight();
  for(const [editor,ranges] of mentionRanges){if(editor.isConnected)for(const hit of ranges)highlight.add(hit.range);}
  if(bookTurn?.overlay.isConnected)for(const editor of bookTurn.overlay.querySelectorAll('.journal-book-editor'))for(const hit of autoNpcRanges(editor,npcMatcher))highlight.add(hit.range);
  if(highlight.size)registry.set('dnd-npc-mention',highlight);else registry.delete('dnd-npc-mention');
}
function updateEditorMentions(editor,publish=true){
  mentionRanges.set(editor,autoNpcRanges(editor,npcMatcher));
  if(publish)publishMentionHighlights();
}
function refreshBookReferences(){
  if(!bookFlow)return;
  for(const holder of bookFlow.querySelectorAll('[data-journal-ref]')){
    const link=parseReference(holder.dataset.journalRef);
    if(link?.type==='npc')holder.textContent=codex.getCharacter(link.id)?.name||'Неоткрытый персонаж';
    else if(link?.type==='image'&&!holder.querySelector('img')&&codex.getImage(link.id))codex.renderImageReference(holder,link.id);
  }
  npcMatcher=makeNpcMatcher(codex.publicNameplates());
  for(const editor of bookFlow.querySelectorAll('.journal-book-editor'))updateEditorMentions(editor,false);
  publishMentionHighlights();
}
function referenceNode(token){
  const link=parseReference(token),holder=el('span',{'data-journal-ref':token,contenteditable:'false',class:link?.type==='image'?'journal-inline-image':'journal-book-reference'});
  if(link?.type==='npc'){
    holder.textContent=codex.getCharacter(link.id)?.name||'Неоткрытый персонаж';
    holder.setAttribute('role','link');holder.tabIndex=0;
    const open=()=>{if(codex.getCharacter(link.id))openCharacter(Number(link.id),true);};
    holder.addEventListener('click',e=>{e.preventDefault();open();});
    holder.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();open();}});
  }else if(link?.type==='image')codex.renderImageReference(holder,link.id);
  return holder;
}
function rememberBookRange(editor){
  const sel=window.getSelection();
  if(sel?.rangeCount&&editor.contains(sel.anchorNode)&&editor.contains(sel.focusNode))bookRange=sel.getRangeAt(0).cloneRange();
}
function selectBookNote(entry,editor){
  if(selected!==entry.id){selected=entry.id;activeSession=entry.session;bookRange=null;renderList();}
  bookEditor=editor;paintBookToolbar();
}
function restoreBookSelection(){
  if(!same()||!note())return null;
  const editor=findBookNote(selected)?.querySelector('.journal-book-editor');
  if(!editor)return null;
  ensureEditorSelection(editor,window.getSelection(),bookRange);
  bookEditor=editor;return editor;
}
function saveBookEditor(editor,entry){
  if(!same()||!editor.isConnected||!doc.entries.includes(entry))return false;
  const value=serializeRich(editor);
  if(value.length>M.MAX_BODY){
    alert('Запись достигла лимита. Последнее изменение не сохранено.');
    editor.replaceChildren();renderRich(editor,entry.body,referenceNode);updateEditorMentions(editor);bookRange=null;return false;
  }
  if(value!==entry.body){entry.body=value;entry.updatedAt=Date.now();changed();renderList();}
  if(!editor.dataset.composing)updateEditorMentions(editor);
  rememberBookRange(editor);padBookEnd();if(!editor.dataset.composing)keepBookCaretVisible(editor);updateBookFooter();return true;
}
function formatBook(command,value=null){
  const editor=restoreBookSelection();if(!editor)return;
  const selection=window.getSelection(),wasCollapsed=selection.isCollapsed;
  try{
    if(command==='quote')quoteSelection(editor,selection);
    else document.execCommand(command,false,value);
  }catch(e){console.warn('Форматирование',e);}
  // A collapsed inline toggle changes the browser's typing state, not the
  // document. Do not serialize/reapply a range before the first character.
  const entry=note();
  if(entry&&(!wasCollapsed||!['bold','italic','underline','strikeThrough'].includes(command)))saveBookEditor(editor,entry);
  rememberBookRange(editor);paintBookToolbar();
}
function insertBookReference(token){
  const editor=restoreBookSelection(),entry=note();if(!editor||!entry)return;
  const sel=window.getSelection(),range=sel.getRangeAt(0);
  range.deleteContents();const node=referenceNode(token);range.insertNode(node);range.setStartAfter(node);range.collapse(true);sel.removeAllRanges();sel.addRange(range);
  saveBookEditor(editor,entry);rememberBookRange(editor);
}
function paintBookToolbar(){
  if(!bookToolbar)return;
  const entry=note();
  for(const b of bookToolbar.querySelectorAll('button:not(.journal-tools-toggle):not(.journal-keyboard-done)'))b.disabled=!entry;
  const label=bookToolbar.querySelector('.journal-book-current');if(label)label.textContent=entry?M.sessionTitle(doc,entry.session):activeSession&&doc.sessions.includes(activeSession)?M.sessionTitle(doc,activeSession):'Выбери сессию';
  const move=bookToolbar.querySelector('.journal-book-move');if(move){move.disabled=!entry;move.value=entry?String(entry.session):'';}
  const pin=bookToolbar.querySelector('.journal-book-pin');if(pin){pin.textContent=entry?.pinned?'★':'☆';pin.setAttribute('aria-pressed',String(!!entry?.pinned));}
  for(const b of bookToolbar.querySelectorAll('[data-format-command]')){
    let active=false;try{active=!!entry&&bookEditor===document.activeElement&&document.queryCommandState(b.dataset.formatCommand);}catch(e){}
    b.setAttribute('aria-pressed',String(active));
  }
  if(codexPicker){const select=codexPicker.querySelector('select');if(select)select.disabled=!entry;const first=codexPicker.querySelector('button');if(first)first.disabled=!entry||!select?.options?.length||select.options.length<2;}
}
function renderDetail(){
  if(!detail||screen!=='notes')return;
  cancelBookTurn();clearMentionHighlights();npcMatcher=makeNpcMatcher(codex.publicNameplates());bookResize?.disconnect();bookRange=null;bookEditor=null;detail.replaceChildren();detail.className='journal-page journal-book';
  bookToolbar=el('div',{class:'journal-book-toolbar'});
  const formatRow=el('div',{class:'journal-editor-tools'});
  for(const [label,cmd,val,tip] of [['Ж','bold',null,'Жирный'],['К','italic',null,'Курсив'],['Ч','underline',null,'Подчёркнутый'],['З','strikeThrough',null,'Зачёркнутый'],['H','formatBlock','h3','Заголовок'],['¶','formatBlock','p','Обычный абзац'],['•','insertUnorderedList',null,'Список'],['❝','quote',null,'Цитата в кавычках']]){
    const b=btn(label,()=>formatBook(cmd,val),{title:tip,'aria-label':tip,'data-format-command':cmd});
    b.addEventListener('pointerdown',e=>e.preventDefault());b.addEventListener('mousedown',e=>e.preventDefault());formatRow.append(b);
  }
  const more=btn('Ещё',()=>setJournalPanel('tools',root.dataset.toolsOpen!=='true'),{class:'journal-tools-toggle','aria-expanded':'false','aria-controls':'journal-book-extra'});
  const done=btn('Готово',()=>{document.activeElement?.blur();syncJournalViewport();},{class:'journal-keyboard-done','aria-label':'Скрыть клавиатуру'});
  done.addEventListener('pointerdown',e=>e.preventDefault());
  bookToolbar.append(formatRow,more,done);
  const extra=el('div',{id:'journal-book-extra',class:'journal-book-extra'});
  codexPicker=codex.makePicker(insertBookReference);
  codexPicker.append(btn('Рисунки',()=>{
    const entry=note();if(!entry)return;
    const entryId=entry.id;
    openGallery(token=>{
      const target=doc.entries.find(n=>n.id===entryId&&n.type==='note');if(!same()||!target)return;
      // Gallery is a separate screen; append on return instead of guessing at a stale DOM caret.
      if((target.body+'\n'+token).length>M.MAX_BODY)return;
      target.body+=(target.body?'\n':'')+token;target.updatedAt=Date.now();selected=entryId;activeSession=target.session;
      changed();screen='notes';galleryInsert=null;render();
    });
  }));
  extra.append(codexPicker);
  const controls=el('div',{class:'journal-book-controls'});
  const move=el('select',{class:'journal-book-move','aria-label':'Переместить запись в сессию'});
  move.append(el('option',{value:''},'Сессия'));
  for(const g of M.timeline(doc))move.append(el('option',{value:g.session},M.sessionTitle(doc,g.session)));
  move.addEventListener('change',()=>{const entry=note(),n=Number(move.value);if(!same()||!entry||!M.moveNote(doc,entry.id,n,Date.now()))return;activeSession=n;collapsedSessions.delete(n);if(sessionFilter!=='all')sessionFilter=n;changed();render();});
  const pin=btn('☆',()=>{const entry=note();if(!same()||!entry)return;entry.pinned=!entry.pinned;entry.updatedAt=Date.now();changed();renderList();paintBookToolbar();},{class:'journal-book-pin','aria-label':'Закладка'});
  const del=btn('Удалить запись',()=>{const entry=note();if(!same()||!entry||!confirm('Удалить эту запись из своего журнала?'))return;doc.entries=doc.entries.filter(n=>n.id!==entry.id);selected=null;activeSession=entry.session;changed();render();},{class:'journal-delete'});
  controls.append(el('span',{class:'journal-book-current'}),move,pin,del);extra.append(controls);bookToolbar.append(extra);detail.append(bookToolbar);
  bookViewport=el('div',{class:'journal-book-viewport','aria-label':'Разворот книги'});
  bookFlow=el('div',{class:'journal-book-flow'});bookViewport.append(bookFlow,el('div',{class:'journal-book-tail','aria-hidden':'true'}));
  const stage=el('div',{class:'journal-book-stage'});stage.append(bookViewport);
  const reader=el('div',{class:'journal-book-scroll','aria-label':'Страницы книги, вертикальная прокрутка'});reader.append(stage);detail.append(reader);
  bindPaperSwipe(reader,()=>compactMedia.matches&&!bookTurn);
  for(const g of M.timeline(doc)){
    const divider=el('div',{class:'journal-book-session','data-book-session':g.session});
    divider.append(el('span',{},'✧'),el('strong',{},M.sessionTitle(doc,g.session)),el('span',{},'✧'));bookFlow.append(divider);
    if(!g.notes.length)bookFlow.append(el('p',{class:'journal-book-empty'},'Пока нет записей в этой сессии.'));
    for(const entry of g.notes){
      const article=el('article',{class:'journal-book-note','data-book-note':entry.id});
      const heading=el('div',{class:'journal-book-heading'});
      const title=el('input',{class:'journal-book-title',maxlength:140,placeholder:'Название записи','aria-label':'Название записи',spellcheck:'false'});title.value=entry.title;
      const editor=el('div',{class:'journal-book-editor',contenteditable:'true',role:'textbox','aria-multiline':'true','aria-label':'Текст: '+(entry.title||'Без названия'),spellcheck:'false'});
      heading.append(title,el('small',{class:'journal-book-time'},M.formatTime(entry.gameMinutes,doc)));article.append(heading,editor);bookFlow.append(article);
      renderRich(editor,entry.body,referenceNode);updateEditorMentions(editor,false);
      const focus=()=>selectBookNote(entry,editor);
      const follow=slot=>{if(same()&&slot&&codex.getCharacter(slot)){focus();openCharacter(slot,true);}};
      editor.addEventListener('pointermove',e=>{
        const manual=e.target.closest?.('[data-journal-ref]');
        editor.style.cursor=!manual&&!e.altKey&&mentionAtPoint(mentionRanges.get(editor),e.clientX,e.clientY)?'pointer':'';
      });
      editor.addEventListener('pointerleave',()=>{editor.style.cursor='';});
      editor.addEventListener('click',e=>{
        if(e.altKey||e.target.closest?.('[data-journal-ref]')||!window.getSelection()?.isCollapsed)return;
        const slot=mentionAtPoint(mentionRanges.get(editor),e.clientX,e.clientY);
        if(slot){e.preventDefault();follow(slot);}
      });
      editor.addEventListener('compositionstart',()=>{editor.dataset.composing='1';});
      editor.addEventListener('compositionend',()=>{delete editor.dataset.composing;saveBookEditor(editor,entry);});
      editor.addEventListener('keydown',e=>{
        if(e.altKey&&e.key==='Enter'){
          const sel=window.getSelection(),slot=mentionAtCaret(mentionRanges.get(editor),sel?.anchorNode,sel?.anchorOffset);
          if(slot){e.preventDefault();follow(slot);}
        }
      });
      title.addEventListener('focus',()=>{focus();bookRange=null;});
      title.addEventListener('input',()=>{if(!same())return;entry.title=title.value;entry.updatedAt=Date.now();changed();renderList();});
      editor.addEventListener('focus',focus);
      editor.addEventListener('input',()=>saveBookEditor(editor,entry));
      for(const event of ['keyup','pointerup','focusout'])editor.addEventListener(event,()=>{rememberBookRange(editor);paintBookToolbar();});
      editor.addEventListener('paste',e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData?.getData('text/plain')||'');saveBookEditor(editor,entry);});
      editor.addEventListener('drop',e=>e.preventDefault());
      editor.addEventListener('keydown',e=>{
        if((e.ctrlKey||e.metaKey)&&!e.altKey&&['b','i','u'].includes(e.key.toLowerCase())){
          e.preventDefault();rememberBookRange(editor);formatBook({b:'bold',i:'italic',u:'underline'}[e.key.toLowerCase()]);
        }
      });
    }
  }
  publishMentionHighlights();
  if(!doc.sessions.length)bookFlow.append(el('p',{class:'journal-book-empty'},'Создай первую сессию, чтобы начать писать.'));
  bookFooter=el('div',{class:'journal-book-footer'});
  bookFooter.append(btn('‹',()=>flipBook(-1),{'aria-label':'Предыдущий разворот'}),el('span',{'aria-live':'polite'}),btn('›',()=>flipBook(1),{'aria-label':'Следующий разворот'}));detail.append(bookFooter);
  bookViewport.addEventListener('scroll',updateBookFooter,{passive:true});
  bookViewport.addEventListener('load',()=>{padBookEnd();updateBookFooter();},true);
  bookResize=new ResizeObserver(()=>bookLayout());bookResize.observe(bookViewport);bookResize.observe(reader);
  const viewport=bookViewport;document.fonts?.ready.then(()=>{if(bookViewport===viewport&&viewport.isConnected){bookLayout();if(!bookTurn)jumpBook(selected,activeSession,false);}});
  paintBookToolbar();syncJournalViewport();requestAnimationFrame(()=>{bookLayout();jumpBook(selected,activeSession,false);});
}
function reset(){
  cancelBookTurn();clearMentionHighlights();bookResize?.disconnect();bookResize=null;bookViewport=null;bookFlow=null;bookRange=null;bookEditor=null;activeSession=null;npcMatcher=makeNpcMatcher([]);
  codex.reset();codexArea=null;codexPicker=null;characterSlot=null;galleryInsert=null;
  clearTimeout(timer);epoch++;unsub?.();unsubConnection?.();unsub=null;unsubConnection=null;connected=false;remote=null;pending=false;cloud='local';close(false);root?.remove();root=null;status=null;syncButton=null;reloadButton=null;list=null;detail=null;selected=null;query='';onlyPinned=false;collapsedSessions.clear();sessionFilter='all';doc=M.empty();revision=0;dirty=false;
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
