/* GM-only encounter tracker. Hero HP is read from existing character sheets;
   enemies and rolled initiatives stay on this GM's device, not party playback. */
(function(){
  'use strict';
  const HEROES=['Рэйн','Вениамин','Анмор'];
  const number=(v,min,max)=>typeof v==='number'&&Number.isInteger(v)&&v>=min&&v<=max?v:null;
  const parseNumber=(v,min,max)=>String(v).trim()===''?null:number(Number(v),min,max);
  const normalize=s=>String(s||'').trim().toLowerCase().replace(/ё/g,'е');
  function matchHero(name,hero){
    const first=normalize(name).split(/[\s,()]+/)[0];
    return first===normalize(hero)||(hero==='Рэйн'&&['рейн','rain','reyn'].includes(first));
  }
  function ordered(rows){
    return [...rows].sort((a,b)=>(b.initiative??-Infinity)-(a.initiative??-Infinity)||a.order-b.order);
  }
  function restore(raw,id){
    const initial={id,initiatives:{},enemies:[],next:1};
    if(!raw||raw.id!==id)return initial;
    for(const name of HEROES)initial.initiatives[name]=number(raw.initiatives?.[name],-999,999);
    const used=new Set();
    for(const e of Array.isArray(raw.enemies)?raw.enemies.slice(0,100):[]){
      const n=number(e?.id,1,1000000000),max=number(e?.max,1,9999),hp=number(e?.hp,0,max??0);
      if(n===null||max===null||hp===null||used.has(n)||typeof e.name!=='string'||!e.name.trim())continue;
      used.add(n);initial.enemies.push({id:n,name:e.name.trim().slice(0,120),max,hp,initiative:number(e.initiative,-999,999)});
      initial.next=Math.max(initial.next,n+1);
    }
    initial.next=Math.max(initial.next,number(raw.next,1,1000000000)||1);
    return initial;
  }
  if(typeof module==='object'&&module.exports){module.exports={ordered,restore,matchHero,parseNumber};return;}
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
    '.dnd-event-combat .combat-row{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(75px,1fr) 76px 30px;gap:6px;align-items:center;padding:7px 4px;border-bottom:1px solid #544733}',
    '.dnd-event-combat .combat-row input{width:100%;min-width:0}.dnd-event-combat .combat-name{overflow-wrap:anywhere}.dnd-event-combat .combat-name small{display:block;color:#b9a98e;font:11px system-ui,sans-serif}',
    '.dnd-event-combat .combat-enemy .combat-name{color:#e2aa91}.dnd-event-combat .combat-zero .combat-name{opacity:.55;text-decoration:line-through}',
    '.dnd-event-combat .combat-hp{display:flex;align-items:center;gap:3px;min-width:0;overflow-wrap:anywhere}.dnd-event-combat .combat-hp input{max-width:65px}.dnd-event-combat .combat-remove{padding:3px;width:30px;color:#e4ae92}',
    '.dnd-event-combat .combat-add{display:grid;grid-template-columns:minmax(0,1fr) 78px 78px auto;gap:6px;margin-top:12px}.dnd-event-combat .combat-add input{width:100%;min-width:0}',
    '@media(max-width:480px){.dnd-event-combat .combat-row{grid-template-columns:minmax(0,1fr) minmax(64px,.85fr) 60px 30px;gap:4px;padding:5px 0}.dnd-event-combat .combat-add{grid-template-columns:1fr 1fr}.dnd-event-combat .combat-add input:first-child{grid-column:1/-1}.dnd-event-combat .combat-add button{grid-column:1/-1}}'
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
    const box=node('section','dnd-event-combat'),panel=node('div','combat-panel'),status=node('p','combat-note'),error=node('p','combat-note'),list=node('div');
    let active=false,epoch=0,stops=[],heroStops=[],heroData={},connected=null,profileError='',observer=null;
    const permitted=()=>gm()&&window.dndFirebase.uid===owner&&box.isConnected&&root.style.display!=='none'&&String(window.partyPlaybackState?.[kind]?.id||'')===id;
    const save=()=>{try{localStorage.setItem(key,JSON.stringify(state));}catch(e){storageError=true;}paintStatus();};
    function paintStatus(){
      status.textContent=(connected===false?'Нет соединения с Firebase. ХП могут быть неактуальны. ':connected===null?'Загрузка ХП из листов… ': 'ХП героев из листов персонажей. ')+(profileError?profileError+' ':'')+(storageError?'Локальное сохранение недоступно. ':'')+'Инициатива и враги сохраняются на этом устройстве.';
    }
    const fail=msg=>{error.textContent=msg;};
    function stop(){
      active=false;epoch++;
      for(const f of [...stops,...heroStops])try{f();}catch(e){}
      stops=[];heroStops=[];heroData={};connected=null;profileError='';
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
    panel.append(node('h3','','Порядок инициативы'),status,error,list);
    const add=node('form','combat-add'),name=field('Имя врага','text'),hp=field('Максимальные ХП врага','number',null,1,9999),initiative=field('Инициатива врага','number',null,-999,999);
    name.placeholder='Имя врага';name.maxLength=120;hp.placeholder='ХП';initiative.placeholder='Иниц.';
    name.required=true;hp.required=true;
    const submit=button('+ Враг',()=>{});submit.type='submit';add.append(name,hp,initiative,submit);
    add.addEventListener('submit',e=>{
      e.preventDefault();if(!permitted()||!active)return;
      const n=name.value.trim(),max=parseNumber(hp.value,1,9999),i=parseNumber(initiative.value,-999,999);
      if(!n||max===null||(initiative.value.trim()&&i===null)){fail('Укажи имя, целые ХП от 1 до 9999 и корректную инициативу.');return;}
      if(state.enemies.length>=100){fail('Достигнут предел: 100 врагов.');return;}
      state.enemies.push({id:state.next++,name:n,max,hp:max,initiative:i});
      add.reset();fail('');save();render();name.focus();
    });
    panel.append(add,node('p','combat-note','Введи итог инициативы каждого участника. Пустые значения остаются внизу; при равенстве сохраняется исходный порядок. ХП героев изменяются в их листах, ХП врагов — здесь.'));
    box.append(toggle,panel);body.prepend(box);
    observer=new MutationObserver(()=>{
      if(!box.isConnected){dispose();return;}
      if(active&&!permitted())stop();
    });
    observer.observe(root,{attributes:true,attributeFilter:['style','class']});
    observer.observe(body,{childList:true});
    function updateHeroCells(){
      if(!active||!permitted())return;
      for(const cell of list.querySelectorAll('[data-hero]')){
        const h=heroData[cell.dataset.hero];
        cell.textContent=h?.hp!==null&&h?.hp!==undefined?String(h.hp)+' / '+h.max+(h.temp?' (+'+h.temp+' врем.)':''):h?.message||'—';
        cell.closest('.combat-row')?.classList.toggle('combat-zero',h?.hp===0);
      }
    }
    function render(){
      if(!active||!permitted())return;
      const rows=HEROES.map((n,order)=>({name:n,order,hero:true,initiative:state.initiatives[n]??null})).concat(state.enemies.map((e,order)=>({...e,order:order+HEROES.length})));
      list.replaceChildren();
      const header=node('div','combat-row');for(const t of ['Участник','ХП','Иниц.',''])header.append(node('strong','',t));list.append(header);
      for(const item of ordered(rows)){
        const row=node('div','combat-row'+(item.hero?'':' combat-enemy')),label=node('div','combat-name',item.name),health=node('div','combat-hp'),i=field('Инициатива: '+item.name,'number',item.initiative,-999,999);
        label.append(node('small','',item.hero?'Герой':'Враг'));
        i.placeholder='—';
        i.addEventListener('change',()=>{
          if(!active||!permitted())return;
          const v=parseNumber(i.value,-999,999);
          if(i.value.trim()&&v===null){fail('Инициатива должна быть целым числом.');i.value=item.initiative??'';return;}
          if(item.hero)state.initiatives[item.name]=v;else{const e=state.enemies.find(e=>e.id===item.id);if(e)e.initiative=v;}
          fail('');save();render();
        });
        if(item.hero)health.dataset.hero=item.name;
        else{
          const h=field('Текущие ХП: '+item.name,'number',item.hp,0,item.max);
          row.classList.toggle('combat-zero',item.hp===0);
          h.addEventListener('change',()=>{
            if(!active||!permitted())return;
            const v=parseNumber(h.value,0,item.max),e=state.enemies.find(e=>e.id===item.id);
            if(!e)return;
            if(v===null){fail('ХП должны быть целым числом от 0 до '+item.max+'.');h.value=e.hp;return;}
            e.hp=v;row.classList.toggle('combat-zero',v===0);fail('');save();
          });
          health.append(h,node('span','','/ '+item.max));
        }
        row.append(label,health,i);
        if(item.hero)row.append(node('span'));
        else{
          const remove=button('×',()=>{if(!active||!permitted())return;state.enemies=state.enemies.filter(e=>e.id!==item.id);save();render();});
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
        stops.push(F.onValue(F.ref(db,'.info/connected'),s=>{if(valid()){connected=s.val()===true;paintStatus();}}));
        stops.push(F.onValue(F.ref(db,'characterSheetsV1/profiles'),s=>{
          if(!valid())return;
          for(const f of heroStops)f();heroStops=[];heroData={};profileError='';
          const records=Object.entries(s.val()||{}).map(([uid,raw])=>({uid,p:M.decode(raw)?.value})).filter(x=>M.uidValid(x.uid)&&x.p);
          for(const hero of HEROES){
            const matches=records.filter(x=>matchHero(x.p.name,hero));
            if(matches.length!==1){heroData[hero]={message:matches.length?'Несколько листов':'Нет листа'};continue;}
            const {uid,p}=matches[0];
            heroData[hero]={message:'Загрузка…'};
            heroStops.push(F.onValue(F.ref(db,'characterSheetsV1/states/'+uid),snap=>{
              if(!valid())return;
              const raw=snap.val(),decoded=M.decode(raw,p);
              if(raw!==null&&!decoded)heroData[hero]={message:'Ошибка листа'};
              else{const v=decoded?.value||M.cleanState(null,p);heroData[hero]={hp:v.hp,max:p.maxHp,temp:v.tempHp};}
              updateHeroCells();
            },()=>{if(valid()){heroData[hero]={message:'Нет доступа'};updateHeroCells();}}));
          }
          paintStatus();updateHeroCells();
        },()=>{if(valid()){for(const f of heroStops)f();heroStops=[];heroData={};profileError='Нет доступа к листам персонажей.';paintStatus();updateHeroCells();}}));
      }catch(err){if(valid()){profileError='Не удалось загрузить листы персонажей.';paintStatus();}}
    }
  };
})();
