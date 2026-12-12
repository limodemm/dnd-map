/* GM-only encounter tracker. Hero HP and AC sync to existing character sheets;
   enemies and rolled initiatives stay on this GM's device, not party playback. */
(function(){
  'use strict';
  const HEROES=['Рэйн','Вениамин','Анмор'];
  const number=(v,min,max)=>typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max?v:null;
  const parseNumber=(v,min,max)=>String(v).trim()===''?null:number(Number(v),min,max);
  const normalize=s=>String(s||'').trim().toLowerCase().replace(/ё/g,'е');
  function matchHero(name,hero){
    const words=normalize(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
    const aliases=hero==='Рэйн'?['рэйн','рейн','rain','reyn','rayne']:hero==='Анмор'?['анмор','анмoр','anmor','anmour','anmore']:['вениамин','veniamin','venjamin','benjamin'];
    return words.some(w=>aliases.includes(w));
  }
  function assignHeroes(records,choices={}){
    const result={},used=new Set();
    for(const hero of HEROES){
      const chosen=records.find(r=>r.uid===choices[hero]&&!used.has(r.uid));
      if(chosen){result[hero]=chosen;used.add(chosen.uid);}
    }
    for(const hero of HEROES){
      if(result[hero])continue;
      const matches=records.filter(r=>!used.has(r.uid)&&matchHero(r.p.name,hero));
      if(matches.length===1){result[hero]=matches[0];used.add(matches[0].uid);}
    }
    // The party consists of these three sheets. Only infer the last identity
    // when the other two were uniquely resolved and exactly one remains.
    if(records.length===HEROES.length&&used.size===HEROES.length-1){
      const missing=HEROES.find(h=>!result[h]),remaining=records.find(r=>!used.has(r.uid));
      result[missing]={...remaining,inferred:true};
    }
    return result;
  }
  function editRecord(M,raw,expected,kind,value,p,restEvents,uid){
    const decoded=M.decode(raw,kind==='hp'?p:null);
    if((raw!==null&&!decoded)||(decoded?.revision||0)!==expected)return;
    if(kind==='ac'){
      if(!decoded||number(value,0,99)===null)return;
      return {revision:expected+1,payload:JSON.stringify({...JSON.parse(raw.payload),ac:value})};
    }
    if(!p||number(value,0,p.maxHp??-1)===null)return;
    const next=M.cleanState(decoded?.value,p);
    M.applyRests(next,p,M.latestRests(restEvents),M.restHistory(restEvents),uid);
    next.hp=value;
    return {revision:expected+1,payload:JSON.stringify(next)};
  }
  function ordered(rows){
    return [...rows].sort((a,b)=>(b.initiative??-Infinity)-(a.initiative??-Infinity)||a.order-b.order);
  }
  function combatRows(state){
    return HEROES.map((name,order)=>({key:'hero:'+name,name,order,hero:true,initiative:state.initiatives[name]??null}))
      .concat(state.enemies.map((e,order)=>({...e,key:'enemy:'+e.id,order:order+HEROES.length})));
  }
  function eligibleRows(state){
    return ordered(combatRows(state)).filter(r=>r.initiative!==null&&(r.hero||r.hp>0));
  }
  function canStart(state){
    return combatRows(state).filter(r=>r.hero||r.hp>0).every(r=>r.initiative!==null);
  }
  function advance(state){
    const rows=eligibleRows(state);
    if(!rows.length)return false;
    if(!state.round){
      if(!canStart(state))return false;
      state.round=1;state.current=rows[0].key;state.done=[];return true;
    }
    const done=new Set(state.done);
    if(state.current)done.add(state.current);
    const next=rows.find(r=>!done.has(r.key));
    if(next){state.done=[...done];state.current=next.key;}
    else{state.round++;state.done=[];state.current=rows[0].key;}
    return true;
  }
  function removeEnemy(state,id){
    const key='enemy:'+id;
    state.enemies=state.enemies.filter(e=>e.id!==id);
    state.done=state.done.filter(k=>k!==key);
    if(state.current===key){
      state.current=null;
      advance(state);
    }
  }
  function restore(raw,id){
    const initial={id,initiatives:{},enemies:[],next:1,round:0,current:null,done:[]};
    if(!raw||raw.id!==id)return initial;
    for(const name of HEROES)initial.initiatives[name]=number(raw.initiatives?.[name],-999,999);
    const used=new Set();
    for(const e of Array.isArray(raw.enemies)?raw.enemies.slice(0,100):[]){
      const n=number(e?.id,1,1000000000),max=number(e?.max,1,9999),hp=number(e?.hp,0,max??0);
      if(n===null||max===null||hp===null||used.has(n)||typeof e.name!=='string'||!e.name.trim())continue;
      used.add(n);initial.enemies.push({id:n,name:e.name.trim().slice(0,120),max,hp,ac:number(e.ac,0,99),initiative:number(e.initiative,-999,999)});
      initial.next=Math.max(initial.next,n+1);
    }
    initial.next=Math.max(initial.next,number(raw.next,1,1000000000)||1);
    const keys=new Set(combatRows(initial).map(r=>r.key));
    initial.round=number(raw.round,0,Number.MAX_SAFE_INTEGER)||0;
    if(initial.round){
      initial.current=keys.has(raw.current)?raw.current:null;
      initial.done=[...new Set(Array.isArray(raw.done)?raw.done.filter(k=>keys.has(k)&&k!==initial.current):[])];
    }
    return initial;
  }
  if(typeof module==='object'&&module.exports){module.exports={ordered,restore,matchHero,parseNumber,combatRows,eligibleRows,canStart,advance,removeEnemy,assignHeroes,editRecord};return;}
  const gm=()=>{const a=window.dndFirebase;return Boolean(a?.ready&&a.isGameMaster===true&&a.uid&&a.auth?.currentUser?.uid===a.uid);};
  const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=text;return n;};
  const button=(label,fn)=>{const n=node('button','',label);n.type='button';n.addEventListener('click',fn);return n;};
  const field=(label,type,value,min,max)=>{const n=node('input');n.type=type;n.setAttribute('aria-label',label);n.value=value??'';if(min!==undefined)n.min=min;if(max!==undefined)n.max=max;if(type==='number')n.step=1;return n;};
  const style=node('style');
  style.textContent=[
    '.dnd-event-combat{margin:0 0 14px;padding:10px;border:1px solid #806b4c;border-radius:8px;background:#171410;color:#eee2c8;font:14px/1.35 Georgia,serif}',
    '.dnd-event-combat [hidden]{display:none!important}',
    '.dnd-event-combat button,.dnd-event-combat input{box-sizing:border-box;min-height:34px;border:1px solid #806b4c;border-radius:5px;padding:5px 8px;background:#30271e;color:#f0e5d2;font:inherit}',
    '.dnd-event-combat button{cursor:pointer;background:#51402c}.dnd-event-combat button:hover{background:#755b36}.dnd-event-combat button:focus-visible,.dnd-event-combat input:focus-visible{outline:2px solid #e4c27b;outline-offset:2px}',
    '.dnd-event-combat .combat-toggle{width:100%;background:#613a2c;border-color:#ad805a;font-weight:bold;color:#f2d5a5}',
    '.dnd-event-combat .combat-panel{margin-top:12px}.dnd-event-combat h3{margin:0 0 7px;color:#e4c27b;font-size:17px}',
    '.dnd-event-combat .combat-note{font:12px/1.45 system-ui,sans-serif;color:#cbbd9e;margin:6px 0;overflow-wrap:anywhere}',
    '.dnd-event-combat .combat-row{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(75px,1fr) 54px 65px 30px;gap:6px;align-items:center;padding:7px 4px;border-bottom:1px solid #544733}',
    '.dnd-event-combat .combat-row select{max-width:100%;font:11px system-ui,sans-serif;background:#30271e;color:#eee2c8;border:1px solid #806b4c}.dnd-event-combat .combat-row input{width:100%;min-width:0}.dnd-event-combat .combat-name{overflow-wrap:anywhere}.dnd-event-combat .combat-name small{display:block;color:#b9a98e;font:11px system-ui,sans-serif}',
    '.dnd-event-combat .combat-enemy .combat-name{color:#e2aa91}.dnd-event-combat .combat-zero .combat-name{opacity:.55;text-decoration:line-through}',
    '.dnd-event-combat .combat-hp{display:flex;align-items:center;gap:3px;min-width:0;overflow-wrap:anywhere}.dnd-event-combat .combat-hp input{max-width:65px}.dnd-event-combat .combat-remove{padding:3px;width:30px;color:#e4ae92}',
    '.dnd-event-combat .combat-add{display:grid;grid-template-columns:minmax(0,1fr) 64px 54px 64px auto;gap:6px;margin-top:12px}.dnd-event-combat .combat-add input{width:100%;min-width:0}',
    '.dnd-event-combat .combat-round{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:8px 0 12px;padding:9px;border:1px solid #806b4c;border-radius:6px;background:#282018}.dnd-event-combat .combat-round strong{color:#e4c27b}.dnd-event-combat .combat-round button{margin-left:auto;background:#755b36}.dnd-event-combat button:disabled{opacity:.5;cursor:default}',
    '.dnd-event-combat .combat-current{background:#61492e66;box-shadow:inset 3px 0 #e4c27b}.dnd-event-combat .combat-done .combat-name small{color:#9e9685}.dnd-event-combat .combat-current .combat-name small{color:#f6d795;font-weight:bold}',
    '@media(max-width:540px){.dnd-event-combat .combat-row{grid-template-columns:minmax(0,1fr) minmax(64px,.85fr) 45px 54px 25px;gap:3px;padding:5px 0;font-size:12px}.dnd-event-combat .combat-row input{padding:4px 2px}.dnd-event-combat .combat-remove{width:25px}.dnd-event-combat .combat-hp{flex-wrap:wrap}.dnd-event-combat .combat-add{grid-template-columns:repeat(3,minmax(0,1fr))}.dnd-event-combat .combat-add input:first-child{grid-column:1/-1}.dnd-event-combat .combat-add button{grid-column:1/-1}}'
  ].join('\n');
  document.head.append(style);
  window.mountEventCombat=function(body,event,kind){
    if(!gm()||!event?.id||!body?.isConnected)return;
    const owner=window.dndFirebase.uid,id=String(event.id),root=body.closest('[role="dialog"]')?.parentElement;
    if(!root)return;
    const key='dnd-event-combat-v1:'+owner+':'+kind;
    let saved=null,storageError=false;
    try{saved=JSON.parse(localStorage.getItem(key));}catch(e){storageError=true;}
    let state=restore(saved,id);
    const choiceKey='dnd-event-combat-hero-links:'+owner;
    let choices={};
    try{const raw=JSON.parse(localStorage.getItem(choiceKey));if(raw&&typeof raw==='object')choices=raw;}catch(e){}
    let roster=[],assignments={},bindHeroes=null,writeHero=null;
    const writing=new Set();
    const box=node('section','dnd-event-combat'),panel=node('div','combat-panel'),status=node('p','combat-note'),error=node('p','combat-note'),list=node('div');
    let active=false,epoch=0,stops=[],heroStops=[],heroData={},connected=null,profileError='',observer=null;
    const permitted=()=>gm()&&window.dndFirebase.uid===owner&&box.isConnected&&root.style.display!=='none'&&String(window.partyPlaybackState?.[kind]?.id||'')===id;
    const save=()=>{try{localStorage.setItem(key,JSON.stringify(state));}catch(e){storageError=true;}paintStatus();};
    function paintStatus(){
      status.textContent=(connected===false?'Нет соединения с Firebase. ХП могут быть неактуальны. ':connected===null?'Загрузка ХП из листов… ': 'ХП и КД героев синхронизируются с листами персонажей. ')+(profileError?profileError+' ':'')+(storageError?'Локальное сохранение недоступно. ':'')+'Раунды, инициатива и враги сохраняются на этом устройстве.';
    }
    const fail=msg=>{error.textContent=msg;};
    function stop(){
      active=false;epoch++;
      for(const f of [...stops,...heroStops])try{f();}catch(e){}
      stops=[];heroStops=[];heroData={};roster=[];assignments={};bindHeroes=null;writeHero=null;connected=null;profileError='';
      panel.hidden=true;toggle.setAttribute('aria-expanded','false');toggle.textContent='⚔ Бой';
      if(!gm()||window.dndFirebase.uid!==owner)box.hidden=true;
    }
    function dispose(){stop();observer?.disconnect();}
    const toggle=button('⚔ Бой',()=>{
      if(!permitted()){dispose();return;}
      if(active){stop();return;}
      active=true;panel.hidden=false;toggle.setAttribute('aria-expanded','true');toggle.textContent='⚔ Свернуть бой';
      fail('');paintStatus();render();void subscribe(++epoch);
    });
    toggle.className='combat-toggle';toggle.setAttribute('aria-expanded','false');
    panel.hidden=true;status.setAttribute('role','status');error.setAttribute('role','alert');
    const roundBar=node('div','combat-round'),roundTitle=node('strong'),turnLabel=node('span');
    const nextTurn=button('Начать бой',()=>{
      if(!active||!permitted())return;
      if(!advance(state)){fail('Укажи инициативу всех действующих участников.');return;}
      fail('');save();render();
    });
    roundBar.append(roundTitle,turnLabel,nextTurn);
    roundBar.setAttribute('aria-live','polite');
    panel.append(node('h3','','Порядок инициативы'),roundBar,status,error,list);
    const add=node('form','combat-add'),name=field('Имя врага','text'),hp=field('Максимальные ХП врага','number',null,1,9999),ac=field('Класс доспеха врага','number',null,0,99),initiative=field('Инициатива врага','number',null,-999,999);
    name.placeholder='Имя врага';name.maxLength=120;hp.placeholder='ХП';ac.placeholder='КД';initiative.placeholder='Иниц.';
    name.required=true;hp.required=true;
    const submit=button('+ Враг',()=>{});submit.type='submit';add.append(name,hp,ac,initiative,submit);
    add.addEventListener('submit',e=>{
      e.preventDefault();if(!permitted()||!active)return;
      const n=name.value.trim(),max=parseNumber(hp.value,1,9999),armor=parseNumber(ac.value,0,99),i=parseNumber(initiative.value,-999,999);
      if(!n||max===null||(ac.value.trim()&&armor===null)||(initiative.value.trim()&&i===null)){fail('Укажи имя, целые ХП от 1 до 9999, КД от 0 до 99 и корректную инициативу.');return;}
      if(state.enemies.length>=100){fail('Достигнут предел: 100 врагов.');return;}
      state.enemies.push({id:state.next++,name:n,max,hp:max,ac:armor,initiative:i});
      add.reset();fail('');save();render();name.focus();
    });
    panel.append(add,node('p','combat-note','Введи инициативу всех действующих участников и нажми «Начать бой». При равенстве сохраняется исходный порядок. Враги с 0 ХП пропускаются; герои с 0 ХП остаются в очереди для спасбросков от смерти. Новые враги с инициативой могут вступить в текущий раунд. ХП и КД героев можно менять здесь: изменения сохраняются в их листах. КД — постоянное значение листа; временный бонус после боя нужно вернуть вручную.'));
    box.append(toggle,panel);body.prepend(box);
    observer=new MutationObserver(()=>{
      if(!box.isConnected){dispose();return;}
      if(active&&!permitted())stop();
    });
    observer.observe(root,{attributes:true,attributeFilter:['style','class']});
    observer.observe(body,{childList:true});
    function updateHeroCells(){
      if(!active||!permitted())return;
      for(const row of list.querySelectorAll('[data-hero-row]')){
        const hero=row.dataset.heroRow,h=heroData[hero],record=assignments[hero];
        const hpInput=row.querySelector('[data-hero-hp-input]'),acInput=row.querySelector('[data-hero-ac-input]');
        const detail=row.querySelector('[data-hero-detail]'),suffix=row.querySelector('[data-hero-hp-suffix]'),select=row.querySelector('[data-hero-link]');
        const busy=writing.has(hero);
        if(document.activeElement!==hpInput&&!busy)hpInput.value=h?.hp??'';
        if(document.activeElement!==acInput&&!busy)acInput.value=h?.ac??'';
        hpInput.max=h?.max??9999;
        hpInput.disabled=busy||connected!==true||!h||h.hp==null||!writeHero;
        acInput.disabled=busy||connected!==true||!h||h.stateRev==null||!writeHero;
        suffix.textContent=h?.max!=null?' / '+h.max+(h.temp?' (+'+h.temp+' врем.)':''):'';
        row.classList.toggle('combat-zero',h?.hp===0);
        detail.textContent=busy?'Сохранение…':h?.message||(record?.p.name!==hero?record?.p.name||'':'');
        select.hidden=!!record&&!record.inferred;
        if(!select.hidden&&document.activeElement!==select){
          select.replaceChildren();
          const placeholder=node('option','','Выбрать лист');placeholder.value='';select.append(placeholder);
          for(const rec of roster){
            if(Object.entries(assignments).some(([name,r])=>name!==hero&&r.uid===rec.uid))continue;
            const opt=node('option','',rec.p.name||'Без имени');opt.value=rec.uid;select.append(opt);
          }
          select.value=record?.uid||'';
        }
        select.disabled=busy;
      }
    }
    async function submitHero(hero,kind,input){
      if(!active||!permitted()||!writeHero||writing.has(hero))return;
      const h=heroData[hero],v=parseNumber(input.value,0,kind==='hp'?h?.max??-1:99);
      if(v===null){fail('Укажи корректное целое значение.');input.value=h?.[kind]??'';return;}
      if(v===h?.[kind])return;
      writing.add(hero);fail('');updateHeroCells();
      try{await writeHero(hero,kind,v,h);}
      catch(err){if(active&&permitted())fail('Не удалось сохранить '+hero+': '+(err.message||err));}
      finally{writing.delete(hero);if(active&&permitted()){input.value=heroData[hero]?.[kind]??'';updateHeroCells();}}
    }
    function paintRound(){
      const current=combatRows(state).find(r=>r.key===state.current);
      roundTitle.textContent=state.round?'Раунд '+state.round:'Подготовка к бою';
      turnLabel.textContent=state.round?(current?'Ход: '+current.name:'Выбери инициативу участников'):'Введи инициативу';
      nextTurn.textContent=state.round?'Следующий ход →':'Начать бой';
      nextTurn.disabled=state.round?!eligibleRows(state).length:!canStart(state);
    }
    function render(){
      if(!active||!permitted())return;
      const rows=combatRows(state);
      paintRound();
      list.replaceChildren();
      const header=node('div','combat-row');for(const t of ['Участник','ХП','КД','Иниц.',''])header.append(node('strong','',t));list.append(header);
      for(const item of ordered(rows)){
        const row=node('div','combat-row'+(item.hero?'':' combat-enemy')),label=node('div','combat-name',item.name),health=node('div','combat-hp'),armor=node('div'),i=field('Инициатива: '+item.name,'number',item.initiative,-999,999);
        const current=state.round>0&&state.current===item.key,done=state.done.includes(item.key);
        row.classList.toggle('combat-current',current);row.classList.toggle('combat-done',done);
        if(current)row.setAttribute('aria-current','step');
        label.append(node('small','',(item.hero?'Герой':'Враг')+(current?' · Сейчас ходит':done?' · Ход завершён':'')));
        i.placeholder='—';
        i.addEventListener('change',()=>{
          if(!active||!permitted())return;
          const v=parseNumber(i.value,-999,999);
          if(i.value.trim()&&v===null){fail('Инициатива должна быть целым числом.');i.value=item.initiative??'';return;}
          if(item.hero)state.initiatives[item.name]=v;else{const e=state.enemies.find(e=>e.id===item.id);if(e)e.initiative=v;}
          fail('');save();render();
        });
        if(item.hero){
          row.dataset.heroRow=item.name;
          const detail=node('small');detail.dataset.heroDetail='';label.append(detail);
          const select=node('select');select.dataset.heroLink='';select.setAttribute('aria-label','Лист: '+item.name);
          select.addEventListener('change',()=>{
            if(!active||!permitted()||!bindHeroes||!select.value||writing.size)return;
            choices[item.name]=select.value;
            try{localStorage.setItem(choiceKey,JSON.stringify(choices));}catch(e){}
            bindHeroes();
          });label.append(select);
          const h=field('Текущие ХП: '+item.name,'number',null,0,9999),a=field('КД: '+item.name,'number',null,0,99),suffix=node('span');
          h.dataset.heroHpInput='';a.dataset.heroAcInput='';suffix.dataset.heroHpSuffix='';
          h.placeholder='—';a.placeholder='—';h.disabled=true;a.disabled=true;
          h.addEventListener('change',()=>void submitHero(item.name,'hp',h));
          a.addEventListener('change',()=>void submitHero(item.name,'ac',a));
          health.append(h,suffix);armor.append(a);
        }
        else{
          const h=field('Текущие ХП: '+item.name,'number',item.hp,0,item.max);
          row.classList.toggle('combat-zero',item.hp===0);
          h.addEventListener('change',()=>{
            if(!active||!permitted())return;
            const v=parseNumber(h.value,0,item.max),e=state.enemies.find(e=>e.id===item.id);
            if(!e)return;
            if(v===null){fail('ХП должны быть целым числом от 0 до '+item.max+'.');h.value=e.hp;return;}
            e.hp=v;row.classList.toggle('combat-zero',v===0);fail('');save();paintRound();
          });
          health.append(h,node('span','','/ '+item.max));
          const a=field('КД: '+item.name,'number',item.ac,0,99);a.placeholder='—';
          a.addEventListener('change',()=>{
            if(!active||!permitted())return;
            const e=state.enemies.find(e=>e.id===item.id),v=parseNumber(a.value,0,99);if(!e)return;
            if(a.value.trim()&&v===null){fail('КД должен быть целым числом от 0 до 99.');a.value=e.ac??'';return;}
            e.ac=v;fail('');save();
          });armor.append(a);
        }
        row.append(label,health,armor,i);
        if(item.hero)row.append(node('span'));
        else{
          const remove=button('×',()=>{if(!active||!permitted())return;removeEnemy(state,item.id);save();render();});
          remove.className='combat-remove';remove.setAttribute('aria-label','Удалить '+item.name);row.append(remove);
        }
        list.append(row);
      }
      updateHeroCells();
    }
    async function subscribe(e){
      const valid=()=>active&&epoch===e&&permitted();
      try{
        const [F,M]=await Promise.all([import('https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js'),import('./sheet-model.mjs?v=64.15.1')]);
        if(!valid())return;
        const db=window.dndFirebase.database,auth=window.dndFirebase.auth;
        stops.push(auth.onAuthStateChanged(()=>{if(!permitted())stop();}));
        stops.push(F.onValue(F.ref(db,'.info/connected'),s=>{if(valid()){connected=s.val()===true;paintStatus();updateHeroCells();}}));
        const path=(kind,uid)=>F.ref(db,'characterSheetsV1/'+kind+'/'+uid);
        let bindEpoch=0;
        bindHeroes=()=>{
          if(!valid())return;
          const generation=++bindEpoch;
          for(const f of heroStops)f();heroStops=[];heroData={};
          assignments=assignHeroes(roster,choices);
          for(const hero of HEROES){
            const rec=assignments[hero];
            if(!rec){heroData[hero]={message:'Выбери лист'};continue;}
            const {uid,p,revision}=rec;
            heroData[hero]={message:'Загрузка…'};
            heroStops.push(F.onValue(path('states',uid),snap=>{
              if(!valid()||generation!==bindEpoch)return;
              const raw=snap.val(),decoded=M.decode(raw,p);
              if(raw!==null&&!decoded)heroData[hero]={message:'Ошибка листа'};
              else{const v=decoded?.value||M.cleanState(null,p);heroData[hero]={uid,profileRev:revision,stateRev:decoded?.revision||0,hp:v.hp,max:p.maxHp,temp:v.tempHp,ac:p.ac};}
              updateHeroCells();
            },()=>{if(valid()&&generation===bindEpoch){heroData[hero]={message:'Нет доступа'};updateHeroCells();}}));
          }
          paintStatus();updateHeroCells();
        };
        writeHero=async(hero,kind,value,displayed)=>{
          if(!valid()||connected!==true||!displayed?.uid)throw Error('Нет соединения или листа');
          const uid=displayed.uid;
          const still=()=>valid()&&connected===true&&assignments[hero]?.uid===uid;
          const expected=kind==='hp'?displayed.stateRev:displayed.profileRev;
          const [profileSnap,restSnap]=await Promise.all([F.get(path('profiles',uid)),kind==='hp'?F.get(F.ref(db,'characterSheetsV1/restEvents')):Promise.resolve(null)]);
          const p=M.decode(profileSnap.val());
          if(!still()||!p||p.revision!==displayed.profileRev)throw Error('Лист изменился, повтори действие');
          const result=await F.runTransaction(path(kind==='hp'?'states':'profiles',uid),raw=>{
            if(!still())return;
            return editRecord(M,raw,expected,kind,value,p.value,restSnap?.val(),uid);
          },{applyLocally:false});
          if(!result.committed)throw Error('Лист изменился, повтори действие');
          if(!still())return;
          const h=heroData[hero];
          if(h?.uid===uid){
            if(kind==='hp'&&h.stateRev<=result.snapshot.val().revision){
              const d=M.decode(result.snapshot.val(),p.value);
              if(d)Object.assign(h,{hp:d.value.hp,temp:d.value.tempHp,stateRev:d.revision});
            }else if(kind==='ac'&&h.profileRev<=result.snapshot.val().revision){
              h.ac=value;h.profileRev=result.snapshot.val().revision;
            }
          }
        };
        stops.push(F.onValue(F.ref(db,'characterSheetsV1/profiles'),s=>{
          if(!valid())return;
          profileError='';
          roster=Object.entries(s.val()||{}).map(([uid,raw])=>{const d=M.decode(raw);return {uid,p:d?.value,revision:d?.revision};}).filter(x=>M.uidValid(x.uid)&&x.p);
          bindHeroes();
        },()=>{if(valid()){++bindEpoch;for(const f of heroStops)f();heroStops=[];heroData={};roster=[];assignments={};profileError='Нет доступа к листам персонажей.';paintStatus();updateHeroCells();}}));
      }catch(err){if(valid()){profileError='Не удалось загрузить листы персонажей.';paintStatus();}}
    }
  };
})();
