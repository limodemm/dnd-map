/* V63.3: independent codex and image library. Never reads private nodes for players. */
import { ref, get, set, update, onValue, runTransaction } from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js';
import {slotId,mediaId,validImage,publicCharacter,draftCharacter,imageMeta,readCharacters,readImages,readDrafts,characterTransaction} from './codex-model.mjs?v=64.13.5';
import { PORTRAITS } from './portrait-catalog.mjs?v=64.13.13';
const APPROVED=Object.fromEntries(PORTRAITS.map(p=>[p.id,p]));
const UNKNOWN='assets/ui/v63-2/unknown.webp';
export function createCodex({el,btn,same,onChange}){
  let owner=null,epoch=0,stops=[],people={},drafts={},images={},privateImages={},ready={characters:false,drafts:false,images:false,privateImages:false},errors={},cache=new Map();
  const master=()=>same()&&window.dndFirebase.isGameMaster===true;
  const db=()=>window.dndFirebase.database;
  const path=p=>ref(db(),'codexV1/'+p);
  const current=()=>same()&&owner===window.dndFirebase.uid;
  function reset(){
    epoch++;for(const stop of stops)stop();stops=[];owner=null;people={};drafts={};images={};privateImages={};ready={characters:false,drafts:false,images:false,privateImages:false};errors={};cache.clear();gridQuery='';knownOnly=false;
  }
  function start(){
    if(!same())return;
    if(owner===window.dndFirebase.uid&&stops.length)return;
    reset();owner=window.dndFirebase.uid;const session=epoch;
    function watch(node,key,reader,assign){
      stops.push(onValue(path(node),snapshot=>{
        if(session!==epoch||!current())return;assign(reader(snapshot.val()));ready[key]=true;delete errors[key];onChange();
      },()=>{
        if(session!==epoch||!current())return;ready[key]=false;errors[key]=true;assign({});onChange();
      }));
    }
    watch('publicCharacters','characters',readCharacters,v=>people=v);
    watch('publicImageIndex','images',readImages,v=>images=v);
    if(master()){
      watch('privateCharacters','drafts',readDrafts,v=>drafts=v);
      watch('privateImageIndex','privateImages',readImages,v=>privateImages=v);
    }
  }
  const getCharacter=slot=>people[slotId(slot)]||null;
  const getImage=id=>images[mediaId(id)]||null;
  function getImageData(id,hidden=false){
    id=mediaId(id);
    if(!current()||!id||(hidden?!master()||!privateImages[id]:!images[id]))return Promise.resolve(null);
    const key=(hidden?'private:':'public:')+id,session=epoch;
    if(!cache.has(key)){
      const promise=get(path((hidden?'privateImageFiles':'publicImageFiles')+'/'+id)).then(s=>{
        if(session!==epoch||!current()||hidden&&!master())return null;
        return validImage(s.val())?s.val():null;
      }).catch(()=>null);
      cache.set(key,promise);
      promise.then(v=>{if(!v&&cache.get(key)===promise)cache.delete(key);});
    }
    return cache.get(key);
  }
  function portrait(id,attrs={},hidden=false){
    const img=el('img',{src:UNKNOWN,alt:'',width:384,height:512,loading:'lazy',decoding:'async',draggable:'false',...attrs});
    if(APPROVED[id])img.src=APPROVED[id].src;
    else if(id)getImageData(id,hidden).then(src=>{if(src&&img.isConnected)img.src=src;});
    const frame=el('span',{class:'journal-portrait-frame'});
    frame.append(img);
    return frame;
  }
  let gridQuery='',knownOnly=false;
  function renderGrid(area,open){
    const scroll=area.scrollTop;area.replaceChildren();
    const tools=el('div',{class:'codex-grid-tools'});
    const search=el('input',{type:'search',placeholder:'Имя, роль, местонахождение…','aria-label':'Поиск персонажей'});search.value=gridQuery;
    const count=el('small',{'aria-live':'polite'}),known=btn('Только открытые',()=>{knownOnly=!knownOnly;known.setAttribute('aria-pressed',String(knownOnly));filter();},{'aria-pressed':String(knownOnly)});
    tools.append(search,known,count);area.append(tools);
    const grid=el('div',{class:'journal-character-grid'}),cards=[];
    for(let n=1;n<=100;n++){
      const published=getCharacter(n),draft=master()?drafts[String(n)]:null,record=published||draft,canOpen=!!published||master()&&ready.characters&&ready.drafts;
      const card=canOpen?btn('',()=>open(n),{class:'journal-character-card','data-slot':n,'aria-label':record?.name||'Редактировать слот '+n}):el('div',{class:'journal-character-card','data-slot':n});
      card.append(portrait(record?.portrait,{class:'journal-portrait',loading:n<=20?'eager':'lazy'},!published&&!!draft&&!images[draft.portrait]),el('div',{class:'journal-nameplate'},published?published.name:draft?'Черновик: '+(draft.name||'№'+n):''));
      grid.append(card);cards.push({card,record,published,n});
    }
    const empty=el('p',{class:'codex-empty-search'},'Персонажи не найдены.');
    function filter(){
      const q=gridQuery.trim().toLocaleLowerCase('ru');let visible=0;
      for(const {card,record,published,n} of cards){
        const matches=record?[record.name,record.role,record.location].join(' ').toLocaleLowerCase('ru').includes(q):master()&&String(n)===q;
        const show=(!knownOnly||!!published)&&(!q||matches);card.hidden=!show;if(show)visible++;
      }
      count.textContent=errors.characters||master()&&errors.drafts?'База недоступна':ready.characters&&(!master()||ready.drafts)?'Открыто: '+Object.keys(people).length+' / 100'+(master()?' · Черновики: '+Object.keys(drafts).filter(id=>!people[id]).length:''):'Загрузка…';
      empty.hidden=visible!==0;
    }
    search.addEventListener('input',()=>{gridQuery=search.value;filter();});
    area.append(grid,empty);filter();area.scrollTop=scroll;
  }

  function field(label,tag,value,limit){
    const box=el('label',{class:'codex-field'}),input=el(tag,{maxlength:limit});
    if(tag==='input')input.type='text';
    input.value=value||'';box.append(el('span',{},label),input);return {box,input};
  }
  function renderCharacter(area,slot,back){
    const key=slotId(slot);area.replaceChildren();
    if(!key||!current()){area.append(el('p',{},'Карточка недоступна.'));return;}
    const visible=getCharacter(slot),session=epoch;
    const frame=el('div',{class:'codex-profile'}),left=el('aside',{class:'codex-profile-portrait'}),right=el('section',{class:'codex-profile-page'});
    left.append(portrait(visible?.portrait,{class:'journal-portrait'}));frame.append(left,right);area.append(frame);
    if(!master()){
      if(!visible){right.append(el('p',{},'Этот персонаж пока не открыт.'));return;}
      right.append(el('h3',{},visible.name));
      for(const [label,value] of [['Род занятий',visible.role],['Местонахождение',visible.location]])if(value)right.append(el('p',{},label+': '+value));
      right.append(el('p',{class:'codex-description'},visible.description||'Сведения пока не записаны.'));
      return;
    }
    right.append(el('p',{},'Загрузка карточки…'));
    Promise.all([get(path('privateCharacters/'+key)),get(path('publicCharacters/'+key))]).then(([snapshot,publicSnapshot])=>{
      if(session!==epoch||!current()||!master()||!right.isConnected)return;
      const raw=snapshot.val(),published=publicSnapshot.val(),draft=draftCharacter(raw||published),draftRevision=raw?.revision||0;
      let expectedDraft=draftRevision,expectedPublic=published?.revision||0,busy=false;
      right.replaceChildren();
      right.append(el('h3',{},'Карточка '+key),el('p',{class:'codex-publish-status'},published?'Открыт игрокам':'Не открыт игрокам'));
      const fields={name:field('Имя','input',draft.name,100),role:field('Род занятий / роль','input',draft.role,120),location:field('Местонахождение','input',draft.location,160),description:field('Сведения для игроков','textarea',draft.description,8000),secret:field('Только мастер · скрытые сведения','textarea',draft.secret,12000)};
      for(const f of Object.values(fields))right.append(f.box);
      const portraitLabel=el('label',{class:'codex-field'}),select=el('select',{'aria-label':'Портрет'});
      select.append(el('option',{value:''},'Без портрета'));
      const available=Object.fromEntries(PORTRAITS.map(p=>[p.id,{name:p.name}]));
      for(const [id,meta] of Object.entries(available))select.append(el('option',{value:id},meta.name));
      if(draft.portrait&&!available[draft.portrait])select.append(el('option',{value:draft.portrait},'Текущий портрет'));
      select.value=draft.portrait;portraitLabel.append(el('span',{},'Утверждённый портрет'),select);right.append(portraitLabel);
      function showPortrait(){left.replaceChildren(portrait(select.value,{class:'journal-portrait'},!images[select.value]));}
      showPortrait();select.addEventListener('change',showPortrait);
      const message=el('p',{class:'codex-message','aria-live':'polite'}),actions=el('div',{class:'codex-actions'});
      const inputs=[...Object.values(fields).map(f=>f.input),select];
      const data=()=>draftCharacter({name:fields.name.input.value,role:fields.role.input.value,location:fields.location.input.value,description:fields.description.input.value,secret:fields.secret.input.value,portrait:select.value});
      function lock(value){busy=value;for(const x of [...inputs,...actions.querySelectorAll('button')])x.disabled=value;}
      const canWrite=()=>session===epoch&&current()&&master();
      function commit(node,expected,next){
        const target=path(node+'/'+key);
        return characterTransaction({subscribe:(ok,fail)=>onValue(target,ok,fail),transact:fn=>runTransaction(target,fn,{applyLocally:false}),expected,canWrite,next});
      }
      async function saveDraft(v){
        const result=await commit('privateCharacters',expectedDraft,()=>({...v,revision:expectedDraft+1}));
        if(!result.committed)throw Error('Версия черновика изменилась. Скопируй несохранённый текст и открой карточку заново.');
        expectedDraft=result.snapshot.val().revision;
        if(canWrite()){drafts[key]=publicCharacter(result.snapshot.val());onChange();}
      }
      async function action(kind){
        if(busy||!current()||!master())return;
        const v=data();
        if(kind==='publish'&&!v.name){message.textContent='Укажи имя персонажа.';return;}
        if(kind==='publish'&&v.portrait&&!APPROVED[v.portrait]&&!images[v.portrait]&&!privateImages[v.portrait]){message.textContent='Портрет отсутствует в библиотеке.';return;}
        if(kind==='publish'&&!confirm('Открыть указанные сведения всем игрокам?'+(v.portrait&&!APPROVED[v.portrait]&&!images[v.portrait]?' Выбранный закрытый портрет также станет доступен.':'')))return;
        if(kind==='hide'&&!confirm('Снова скрыть карточку от игроков? Уже увиденные сведения и изображения не будут отозваны с их устройств.'))return;
        lock(true);message.textContent='Сохранение…';
        try{
          if(kind==='hide'){
            const result=await commit('publicCharacters',expectedPublic,()=>null);
            if(!result.committed)throw Error('Карточка изменилась. Открой её заново.');
            expectedPublic=0;if(canWrite()){delete people[key];onChange();}message.textContent='Карточка скрыта.';right.querySelector('.codex-publish-status').textContent='Не открыт игрокам';
          }else{
            await saveDraft(v);
            if(session!==epoch||!current())return;
            if(kind==='publish'){
              if(v.portrait&&!APPROVED[v.portrait]&&!images[v.portrait])await publishImage(v.portrait);
              if(session!==epoch||!current())return;
              const result=await commit('publicCharacters',expectedPublic,()=>({...publicCharacter(v),revision:expectedPublic+1}));
              if(!result.committed)throw Error('Черновик сохранён, но открытая карточка уже изменилась. Открой её заново.');
              expectedPublic=result.snapshot.val().revision;if(canWrite()){people[key]=publicCharacter(result.snapshot.val());onChange();}right.querySelector('.codex-publish-status').textContent='Открыт игрокам';
            }
            message.textContent=kind==='publish'?'Карточка открыта игрокам. Публикация подтверждена сервером.':'Черновик сохранён только для мастера.';
          }
        }catch(e){if(session===epoch)message.textContent=e.message||'Не удалось сохранить карточку.';}
        finally{if(session===epoch)lock(false);}
      }
      actions.append(btn('Сохранить черновик',()=>void action('draft')),btn('Открыть игрокам',()=>void action('publish')),btn('Скрыть карточку',()=>void action('hide')));
      right.append(actions,message);
    }).catch(()=>{if(right.isConnected)right.replaceChildren(el('p',{},'Доступ к карточкам мастера ещё не настроен.'));});
  }
  async function encodeUpload(file){
    if(!file||!['image/png','image/jpeg','image/webp'].includes(file.type)||file.size>20*1024*1024)throw Error('Выбери PNG, JPEG или WebP до 20 МБ.');
    const url=URL.createObjectURL(file),img=new Image();
    try{
      img.src=url;await img.decode();
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
      if(!ctx||!img.naturalWidth||!img.naturalHeight)throw Error('Не удалось открыть изображение.');
      let scale=Math.min(1,1200/Math.max(img.naturalWidth,img.naturalHeight));
      for(let attempt=0;attempt<7;attempt++){
        canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
        for(const q of [.88,.76,.62,.48]){
          const data=canvas.toDataURL('image/webp',q);
          if(validImage(data))return {data,width:canvas.width,height:canvas.height};
        }
        scale*=.75;
      }
      throw Error('Изображение слишком большое или WebP не поддерживается.');
    }finally{URL.revokeObjectURL(url);}
  }
  async function upload(file,name){
    if(!master()||!ready.privateImages)throw Error('Хранилище мастера недоступно.');
    const session=epoch,encoded=await encodeUpload(file);
    if(session!==epoch||!current()||!master())throw Error('Сеанс завершён.');
    const id=crypto.randomUUID?.()||Date.now().toString(36)+'-'+Math.random().toString(36).slice(2);
    const meta=imageMeta({name:(name.trim()||file.name).slice(0,120),width:encoded.width,height:encoded.height,createdAt:Date.now()});
    await update(ref(db(),'codexV1'),{['privateImageIndex/'+id]:meta,['privateImageFiles/'+id]:encoded.data});
    return id;
  }
  async function publishImage(id){
    if(!master()||!mediaId(id)||!privateImages[id])throw Error('Закрытый рисунок недоступен.');
    const session=epoch,data=await getImageData(id,true);
    if(session!==epoch||!current()||!master()||!data)throw Error('Не удалось прочитать рисунок.');
    await update(ref(db(),'codexV1'),{['publicImageIndex/'+id]:privateImages[id],['publicImageFiles/'+id]:data});
  }
  function renderGallery(area,onInsert){
    area.replaceChildren();
    const message=el('p',{class:'codex-message','aria-live':'polite'}),grid=el('div',{class:'codex-gallery-grid'});
    area.append(message,grid);
    const available=master()?{...privateImages,...images}:images;
    if(!Object.keys(available).length)grid.append(el('p',{},errors.images?'Библиотека ещё не настроена.':'В библиотеке пока нет доступных рисунков.'));
    for(const [id,meta] of Object.entries(available).sort((a,b)=>a[1].name.localeCompare(b[1].name,'ru'))){
      const card=el('article',{class:'codex-gallery-card'}),isPublic=!!images[id],pic=el('div',{class:'codex-gallery-image'});
      pic.append(btn('Просмотреть',async()=>{
        const data=await getImageData(id,!isPublic);
        if(data&&pic.isConnected)pic.replaceChildren(el('img',{src:data,alt:meta.name,decoding:'async'}));
        else if(pic.isConnected)pic.textContent='Рисунок недоступен.';
      }));
      card.append(pic,el('strong',{},meta.name));
      if(isPublic&&onInsert)card.append(btn('Вставить в запись',()=>onInsert('[[image:'+id+']]')));
      if(master()&&!isPublic)card.append(btn('Открыть рисунок игрокам',async()=>{
        if(!confirm('Сделать рисунок доступным всем игрокам?'))return;
        try{await publishImage(id);message.textContent='Рисунок открыт игрокам.';}
        catch(e){message.textContent=e.message;}
      }));
      if(master())card.append(el('small',{},isPublic?'Открыт':'Только мастер'));
      grid.append(card);
    }
  }
  function makePicker(insert){
    const row=el('div',{class:'codex-picker'}),select=el('select',{'aria-label':'Известный персонаж'});
    const button=btn('Связать персонажа',()=>{if(select.value&&getCharacter(select.value))insert('[[npc:'+select.value+']]');});
    row.append(select,button);refreshPicker(row);return row;
  }
  function refreshPicker(row){
    const select=row.querySelector('select'),old=select.value;
    select.replaceChildren(el('option',{value:''},'Выбрать персонажа…'));
    for(const [slot,person] of Object.entries(people).sort((a,b)=>a[1].name.localeCompare(b[1].name,'ru')))select.append(el('option',{value:slot},person.name));
    if(getCharacter(old))select.value=old;
    row.querySelector('button').disabled=!Object.keys(people).length;
  }
  function renderImageReference(holder,id){
    const meta=getImage(id);
    if(!meta){holder.textContent='Недоступный рисунок';return;}
    holder.textContent=meta.name;
    getImageData(id).then(data=>{
      if(!data||!holder.isConnected)return;
      holder.replaceChildren(el('img',{src:data,alt:meta.name,loading:'lazy'}),el('small',{},meta.name));
    });
  }
  return {start,reset,getCharacter,getImage,renderGrid,renderCharacter,renderGallery,makePicker,refreshPicker,renderImageReference};
}
