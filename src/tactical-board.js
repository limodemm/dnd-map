/* Magical-darkness board; isolated shared room after server activation. */
(function(){
  'use strict';
  const M=window.DndTacticalModel, wrapper=document.getElementById('map-wrapper');
  const mapNode=document.getElementById('map');
  const NS='http://www.w3.org/2000/svg';
  let uid=null, items=[], selected=null, tool='move', hero='', drag=null, serial=0;
  let eye=null, root=null, svg=null, shapes=null, nameInput=null, removeButton=null, hint=null;
  let directionPanel=null, tokenPreview=null, directionButtons=[];
  // Add only explicitly approved player UID; this does not grant GM access.
  const TACTICAL_PLAYER_UIDS=Object.freeze(['GxDHXVutaKS30q4aNJ1KhROHueF3']);
  const permitted=()=>M.canAccess(window.dndFirebase,TACTICAL_PLAYER_UIDS);
  let directionNumbers=[1,2,3,4,5,6,7,8],sizeSelect=null,creationSize=1;
  const directionNames=['вверх-вправо','вправо','вниз-вправо','вниз','вниз-влево','влево','вверх-влево','вверх'];
  const el=(tag,attrs={},label='')=>{const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);if(label)n.textContent=label;return n;};
  const se=(tag,attrs={})=>{const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));return n;};
  const key=()=> 'dnd-tactical-v1:'+uid;
  const isMaster=()=>Boolean(window.dndFirebase?.isGameMaster);
  let stopSync=null, epoch=0, mode='waiting', connected=false, activated=false,
      remote=null, pending=false, syncStatus=null, initButton=null, syncMessage='';
  const editable=()=>permitted()&&window.dndFirebase.uid===uid&&M.canEditRoom(mode,isMaster(),connected,pending,!!remote);
  function loadLocal(){try{items=isMaster()?M.clean(JSON.parse(localStorage.getItem(key())||'[]')):[];}catch(e){items=[];}}
  function refresh(){if(root&&!root.hidden)draw();}
  function renderSync(){
    if(!syncStatus)return;
    const label=mode==='local'?(isMaster()?'Локально · общая комната не включена':'Ожидается настройка общей комнаты'):
      mode==='missing'?'Общая комната · мастер должен перенести расстановку':
      mode==='shared'?(connected?'Общая комната · синхронизация':'Нет связи · редактирование остановлено'):
      mode==='error'?'Нет доступа к общей комнате / ошибка синхронизации':'Подключение общей комнаты…';
    syncStatus.textContent=syncMessage|| (pending?'Сохранение…':label);
    initButton.hidden=!(mode==='missing'&&isMaster());
    initButton.disabled=!connected||pending;
  }
  function applyRemote(record){
    if(record===null){
      remote=null;mode='missing';drag=null;selected=null;items=[];directionNumbers=[1,2,3,4,5,6,7,8];refresh();return;
    }
    const decoded=M.decodeShared(record);
    if(!decoded){mode='error';syncMessage='Неверный формат общей расстановки. Запись остановлена.';refresh();return;}
    if(remote&&decoded.revision<remote.revision)return;
    if(remote&&decoded.revision===remote.revision&&mode==='shared')return;
    remote=decoded;mode='shared';drag=null;
    items=decoded.items.map(i=>({...i}));directionNumbers=decoded.numbers.slice();
    if(!active())selected=null;
    if(nameInput&&document.activeElement===nameInput)nameInput.value=active()?.name||'';
    refresh();
  }
  function restoreRemote(){
    if(remote){items=remote.items.map(i=>({...i}));directionNumbers=remote.numbers.slice();}
    else items=[];
    if(!active())selected=null;
  }
  function disconnectSync(){
    epoch++;if(stopSync)stopSync();stopSync=null;pending=false;connected=false;activated=false;remote=null;mode='waiting';syncMessage='';drag=null;
  }
  function startSync(){
    if(stopSync||!permitted()||!window.dndTacticalSync)return;
    const session=epoch;
    stopSync=window.dndTacticalSync.watch(event=>{
      if(session!==epoch||!permitted())return;
      if(event.type==='connection'){
        connected=event.connected;
        if(!connected&&drag&&mode==='shared'){drag=null;restoreRemote();}
        refresh();return;
      }
      if(event.type==='gate'){
        activated=event.enabled;syncMessage='';drag=null;
        if(activated){mode='waiting';remote=null;items=[];selected=null;}
        else{mode='local';remote=null;selected=null;loadLocal();directionNumbers=[1,2,3,4,5,6,7,8];}
        refresh();return;
      }
      if(event.type==='state'){syncMessage='';applyRemote(event.value);return;}
      if(event.type==='error'){
        drag=null;
        if(!activated&&isMaster()){mode='local';loadLocal();}
        else{mode='error';restoreRemote();}
        syncMessage=mode==='local'?'Локально · серверные правила ещё не настроены':'Общая комната недоступна';
        refresh();
      }
    });
  }
  async function commitShared(initial=false){
    if(pending||!permitted()||!connected||!activated)return;
    if(initial?!(mode==='missing'&&isMaster()):!(mode==='shared'&&remote))return;
    const session=epoch, expected=initial?0:remote.revision;
    let payload;
    if(initial){
      let backup=[];try{backup=M.clean(JSON.parse(localStorage.getItem(key())||'[]'));}catch(e){}
      payload=M.encodeShared(backup,[1,2,3,4,5,6,7,8]);
    }else payload=M.encodeShared(items,directionNumbers);
    pending=true;syncMessage='';refresh();
    try{
      const result=await window.dndTacticalSync.commit(expected,payload);
      if(session!==epoch||!permitted())return;
      if(!result.committed){restoreRemote();applyRemote(result.value);syncMessage='Другой участник изменил поле. Повтори действие.';}
      else {applyRemote(result.value);syncMessage='';}
    }catch(e){
      if(session!==epoch)return;
      restoreRemote();syncMessage='Не сохранено · проверь подключение и права.';
    }finally{
      if(session===epoch){pending=false;refresh();}
    }
  }
  function save(){
    if(!editable())return;
    if(mode==='local'){try{localStorage.setItem(key(),JSON.stringify(items));}catch(e){syncMessage='Не удалось сохранить локальную расстановку';renderSync();}return;}
    void commitShared();
  }
  function isOpen(){return root&&!root.hidden;}
  function active(){return items.find(i=>i.id===selected);}
  function setTool(t,h=''){tool=t;hero=h;renderToolbar();}
  function renderToolbar(){
    if(!root)return;
    const i=active(), canEdit=editable();
    root.querySelectorAll('[data-tool]').forEach(b=>{
      const chosen=b.dataset.tool===tool&&(tool!=='green'||b.dataset.hero===hero);
      b.setAttribute('aria-pressed',String(chosen));
      b.disabled=!canEdit||(b.dataset.tool==='green'&&items.some(i=>i.type==='green'&&i.name===b.dataset.hero));
    });
    const creating=tool==='red'||tool==='yellow';
    const resizing=tool==='move'&&i&&['red','yellow'].includes(i.type);
    sizeSelect.disabled=!canEdit||(!creating&&!resizing);
    sizeSelect.value=String(creating?creationSize:resizing?M.sizeFor(i.type,i.size):1);
    removeButton.disabled=!canEdit||!i;
    nameInput.disabled=!canEdit||!i||!['red','yellow'].includes(i.type);
    if(document.activeElement!==nameInput)nameInput.value=i?.name||'';
    hint.textContent=tool==='move'?'Выбери жетон или область тьмы; перетащи или удали.':tool==='wall'?'Выбери пересечение линий — центр тьмы.':'Нажми на свободную клетку.';
    renderDirections(i);renderSync();
  }
  const TOKEN_COLORS={red:'#a83b40',yellow:'#e1b83d',green:'#477b4a'};
  function renderDirections(i){
    if(!directionPanel)return;
    const token=i&&i.type!=='wall'?i:null;
    tokenPreview.classList.toggle('has-token',Boolean(token));
    tokenPreview.style.setProperty('--token-color',token?TOKEN_COLORS[token.type]:'#352c23');
    tokenPreview.style.color=token?.type==='yellow'?'#251f16':'#fff';
    tokenPreview.textContent=token?(token.name||({red:'Красный',yellow:'Жёлтый',green:'Зелёный'}[token.type])):'Выбери жетон';
    tokenPreview.title=token?((token.name||'Жетон')+' · '+M.sizeFor(token.type,token.size)+'×'+M.sizeFor(token.type,token.size)):'';
    directionButtons.forEach((b,index)=>{
      const label=directionNumbers[index];
      b.querySelector('.tactical-number').textContent=String(label);
      b.setAttribute('aria-label',label+' — '+directionNames[index]);
      b.title=label+' — '+directionNames[index]+(token&&!M.step(token,index+1,items)?' (препятствие)':'');
      b.disabled=!editable()||!token;
    });
  }
  function moveDirection(n){
    if(!editable()||!isOpen())return;
    const i=active();
    if(!i||i.type==='wall')return;
    const next=M.step(i,n,items);
    directionNumbers=M.shuffleDirections(directionNumbers);
    if(next){Object.assign(i,next);draw();save();}
    else {renderToolbar();save();hint.textContent='Движение заблокировано: занятая клетка или край поля.';}
  }
  function buildDirections(){
    directionPanel=el('aside',{class:'tactical-directions','aria-label':'Управление выбранным жетоном'});
    directionPanel.append(el('h3',{},'Направление движения'));
    const wheel=el('div',{class:'tactical-direction-wheel'});
    const arrows=['↗','→','↘','↓','↙','←','↖','↑'];
    const names=['вверх-вправо','вправо','вниз-вправо','вниз','вниз-влево','влево','вверх-влево','вверх'];
    directionButtons=arrows.map((arrow,index)=>{
      const n=index+1;
      const b=el('button',{type:'button',class:'tactical-direction','data-direction':String(n),'aria-label':n+' — '+names[index],title:n+' — '+names[index]});
      b.append(el('span',{class:'tactical-arrow','aria-hidden':'true'},arrow),el('span',{class:'tactical-number'},String(n)));
      b.addEventListener('click',()=>moveDirection(n));wheel.append(b);return b;
    });
    tokenPreview=el('div',{class:'tactical-token-preview','aria-live':'polite'},'Выбери жетон');
    wheel.append(tokenPreview);
    directionPanel.append(wheel,el('p',{class:'tactical-direction-note'},'1 клетка за нажатие · номера перемешиваются'));
    return directionPanel;
  }
  function buildRules(){
    const panel=el('aside',{class:'tactical-rules','aria-label':'Правила магической тьмы'});
    panel.append(el('h3',{},'Магическая тьма'),el('p',{class:'tactical-rule-intro'},'Внимательность · нюх или слух'));
    const rules=[
      ['< 10','Потерялся','Не знаешь, кто и где находится. Брось 1к8 и двигайся по выпавшему направлению, пока не выйдешь из тьмы или не упрёшься в занятую клетку. Останься на последней свободной клетке; знаешь лишь, что во что-то упёрся.'],
      ['10','Направление','Знаешь точное направление к ближайшему персонажу (или каждому, если они равноудалены), но не его личность. Можно спросить, кто там; ответить он может только в свой ход.'],
      ['12','Расположение и личность','Всё как при 10; дополнительно определяешь расположение ближайшего персонажа и предполагаешь, кто находится в известных направлениях.'],
      ['17','Полная ориентировка','Знаешь точное расположение и личность каждого персонажа в радиусе 20 футов.']
    ];
    for(const [dc,title,description] of rules){
      const row=el('section',{class:'tactical-rule'});
      const heading=el('div',{class:'tactical-rule-heading'});
      heading.append(el('span',{class:'tactical-rule-dc'},dc),el('strong',{},title));
      row.append(heading,el('p',{},description));panel.append(row);
    }
    return panel;
  }
  function draw(){
    shapes.replaceChildren();
    const ordered=items.slice().sort((a,b)=>(a.type==='wall'?0:1)-(b.type==='wall'?0:1));
    for(const i of ordered){
      const g=se('g',{'data-piece':i.id,class:'tactical-piece'+(i.id===selected?' selected':'')});
      const title=se('title');title.textContent=i.type==='wall'?'Магическая тьма · 15 футов · 32 клетки':i.name||'Жетон';g.append(title);
      if(i.type==='wall'){
        for(const cell of M.darknessCells(i)){
          g.append(se('rect',{x:cell.x,y:cell.y,width:1,height:1,fill:'#45404e','fill-opacity':.53,stroke:'#151515','stroke-width':.035}));
        }
        const d='M1 0H5V1H6V5H5V6H1V5H0V1H1Z';
        g.append(se('path',{d,transform:'translate('+i.x+' '+i.y+')',fill:'none',stroke:i.id===selected?'#b68a3c':'#3e3549','stroke-width':i.id===selected?.095:.055,'pointer-events':'none'}));
        g.append(se('circle',{cx:i.x+3,cy:i.y+3,r:3,fill:'none',stroke:'#74627f','stroke-width':.045,'stroke-dasharray':'.16 .12','pointer-events':'none'}));
        g.append(se('circle',{cx:i.x+3,cy:i.y+3,r:.10,fill:'#b68a3c',stroke:'#382e25','stroke-width':.035,'pointer-events':'none'}));
      }else{
        const fill=TOKEN_COLORS[i.type],size=M.sizeFor(i.type,i.size),cx=i.x+size/2,cy=i.y+size/2;
        if(size>1)g.append(se('rect',{x:i.x+.025,y:i.y+.025,width:size-.05,height:size-.05,fill, 'fill-opacity':.14,stroke:fill,'stroke-width':.045,'stroke-dasharray':'.12 .08'}));
        g.append(se('circle',{cx,cy,r:.435*size,fill,stroke:i.id===selected?'#2a2115':'#25221e','stroke-width':i.id===selected?.085:.045}));
        if(i.id===selected)g.append(se('circle',{cx,cy,r:.49*size,fill:'none',stroke:'#ba8b37','stroke-width':.045,'pointer-events':'none'}));
        if(i.name){
          const t=se('text',{x:cx,y:cy,'text-anchor':'middle','dominant-baseline':'central','font-size':Math.min(.24,1.18/Math.max(1,i.name.length))*size,'font-weight':700,fill:i.type==='yellow'?'#251f16':'#fff','pointer-events':'none'});
          t.textContent=i.name;g.append(t);
        }
      }
      shapes.append(g);
    }
    renderToolbar();
  }
  function point(e){
    const ctm=svg.getScreenCTM();if(!ctm)return null;
    const p=svg.createSVGPoint();p.x=e.clientX;p.y=e.clientY;
    return p.matrixTransform(ctm.inverse());
  }
  function down(e){
    if(!editable()||!isOpen()||!e.isPrimary||e.button!==0)return;
    const p=point(e);if(!p||p.x<0||p.y<0||p.x>M.COLS||p.y>M.ROWS)return;
    e.preventDefault();
    const hit=e.target.closest('[data-piece]');
    if(tool!=='move'){
      const id=Date.now().toString(36)+'-'+(++serial).toString(36);
      const pos=tool==='wall'?M.darknessOrigin(p.x,p.y):{x:Math.floor(p.x),y:Math.floor(p.y)};
      const i=M.add(items,tool,pos.x,pos.y,tool==='green'?hero:'',id,creationSize);
      if(i){selected=i.id;tool='move';hero='';draw();save();if(i.type==='red'||i.type==='yellow')nameInput.focus();}
      else if(tool!=='wall')hint.textContent='Нет свободного места для жетона этого размера.';
      return;
    }
    const nextSelected=hit?.dataset.piece||null;
    selected=nextSelected;
    const i=active();draw();
    if(!i)return;
    drag={pointer:e.pointerId,id:i.id,dx:p.x-i.x,dy:p.y-i.y};
    svg.setPointerCapture(e.pointerId);
  }
  function move(e){
    if(!drag||e.pointerId!==drag.pointer||!editable())return;
    const i=items.find(i=>i.id===drag.id), p=point(e);if(!i||!p)return;
    const pos=M.moveToward(items,i,p.x-drag.dx,p.y-drag.dy);
    if(i.x!==pos.x||i.y!==pos.y){Object.assign(i,pos);draw();}
  }
  function up(e){if(!drag||e.pointerId!==drag.pointer)return;drag=null;save();}
  function remove(){if(!editable())return;items=items.filter(i=>i.id!==selected);selected=null;draw();save();}
  function close(restore=true){
    if(!root)return;
    const wasOpen=!root.hidden;if(drag&&mode==='shared')restoreRemote();drag=null;root.hidden=true;
    document.body.classList.remove('dnd-tactical-open');
    if(wasOpen&&restore&&eye?.isConnected)eye.focus();
  }
  function open(){
    if(!permitted())return;
    if(!root)build();
    root.hidden=false;document.body.classList.add('dnd-tactical-open');
    selected=null;setTool('move');draw();root.querySelector('.tactical-close').focus();
  }
  function build(){
    root=el('section',{id:'dnd-tactical-board',role:'dialog','aria-modal':'true','aria-label':'Поле магической тьмы'});root.hidden=true;
    const toolbar=el('div',{class:'tactical-toolbar'});
    const tools=el('div',{class:'tactical-tools',role:'group','aria-label':'Инструменты'});
    const specs=[['move','↔ Перемещение'],['wall','Тьма · 15 фт'],['red','Красный'],['yellow','Жёлтый'],...M.HEROES.map(h=>['green',h,h])];
    for(const [t,label,h] of specs){
      const btn=el('button',{type:'button','data-tool':t,'aria-pressed':'false'},label);
      if(h)btn.dataset.hero=h;
      btn.addEventListener('click',()=>setTool(t,h||''));tools.append(btn);
    }
    const closeButton=el('button',{type:'button',class:'tactical-close','aria-label':'Вернуться к карте',title:'Вернуться к карте'},'×');
    closeButton.addEventListener('click',()=>close());
    const editRow=el('div',{class:'tactical-edit'});
    nameInput=el('input',{type:'text',maxlength:'40',placeholder:'Название жетона','aria-label':'Название выбранного жетона'});
    // Commit a completed name edit, not every keystroke.
    nameInput.addEventListener('change',()=>{const i=active();if(editable()&&i&&['red','yellow'].includes(i.type)){i.name=nameInput.value.slice(0,40);draw();save();}});
    nameInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();nameInput.blur();}});
    removeButton=el('button',{type:'button',class:'tactical-remove'},'Удалить');removeButton.addEventListener('click',remove);
    hint=el('span',{class:'tactical-hint','aria-live':'polite'});
    sizeSelect=el('select',{'aria-label':'Размер красного или жёлтого жетона',class:'tactical-size'});
    for(const [value,label] of [[1,'Маленький / Средний · 1×1'],[2,'Большой · 2×2'],[3,'Огромный · 3×3'],[4,'Гигантский · 4×4']]){
      sizeSelect.append(el('option',{value:String(value)},label));
    }
    sizeSelect.addEventListener('change',()=>{
      if(!editable()||!isOpen())return;
      const size=Number(sizeSelect.value);
      if(tool==='red'||tool==='yellow'){creationSize=size;return;}
      const i=active(),next=M.resize(items,i,size);
      if(next){Object.assign(i,next);draw();save();}
      else {renderToolbar();hint.textContent='Недостаточно свободных клеток для увеличения.';}
    });
    editRow.append(nameInput,sizeSelect,removeButton,hint);
    const syncRow=el('div',{class:'tactical-sync-row'});
    syncStatus=el('span',{'aria-live':'polite',class:'tactical-sync-status'});
    initButton=el('button',{type:'button'},'Перенести мою расстановку в общую комнату');
    initButton.hidden=true;initButton.addEventListener('click',()=>commitShared(true));
    syncRow.append(syncStatus,initButton);
    toolbar.append(tools,closeButton,editRow,syncRow);
    svg=se('svg',{class:'tactical-grid',viewBox:'-.025 -.025 22.05 16.05',preserveAspectRatio:'xMidYMid meet','aria-label':'Белое поле: 22 столбца, 16 строк'});
    svg.append(se('rect',{x:0,y:0,width:M.COLS,height:M.ROWS,fill:'#fff'}));
    let d='';for(let x=0;x<=M.COLS;x++)d+='M'+x+' 0V'+M.ROWS;for(let y=0;y<=M.ROWS;y++)d+='M0 '+y+'H'+M.COLS;
    svg.append(se('path',{d,stroke:'#151515','stroke-width':.035,fill:'none','pointer-events':'none'}));
    shapes=se('g');svg.append(shapes);
    svg.addEventListener('pointerdown',down);svg.addEventListener('pointermove',move);svg.addEventListener('pointerup',e=>{move(e);up(e);});svg.addEventListener('pointercancel',up);svg.addEventListener('lostpointercapture',up);
    const workspace=el('div',{class:'tactical-workspace'});
    const gridPane=el('div',{class:'tactical-grid-pane'});
    gridPane.append(svg);
    workspace.append(buildDirections(),gridPane,buildRules());
    root.append(toolbar,workspace);wrapper.append(root);
    root.addEventListener('keydown',e=>{
      if(e.key==='Escape'){e.preventDefault();close();return;}
      if(e.key==='Tab'){
        const f=[...root.querySelectorAll('button:not(:disabled),input:not(:disabled),select:not(:disabled)')];const first=f[0],last=f[f.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
      }
      if(e.target.matches('input,select')||!editable())return;
      if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();remove();}
      if(/^[1-8]$/.test(e.key)&&active()?.type!=='wall'){e.preventDefault();moveDirection(directionNumbers.indexOf(Number(e.key))+1);return;}
      const keys={ArrowLeft:6,ArrowRight:2,ArrowUp:8,ArrowDown:4};
      if(keys[e.key]&&active()){
        e.preventDefault();const i=active(),n=keys[e.key];
        if(i.type==='wall'){const [dx,dy]=M.DIRECTIONS[n-1];Object.assign(i,M.snap(i.type,i.x+dx,i.y+dy));draw();save();}
        else moveDirection(n);
      }
    });
  }
  function syncAuth(){
    if(!permitted()){
      if(uid!==null)disconnectSync();close(false);eye?.remove();eye=null;uid=null;items=[];selected=null;return;
    }
    const current=window.dndFirebase.uid;
    if(uid!==current){disconnectSync();close(false);uid=current;selected=null;loadLocal();}
    startSync();
    const bar=window.map?.zoomControl?.getContainer();
    if(!bar)return;
    if(!eye||!eye.isConnected){
      eye=el('a',{id:'dnd-tactical-eye',class:'leaflet-control-tactical',href:'#',role:'button','aria-label':'Поле магической тьмы',title:'Поле магической тьмы'});
      eye.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();open();});
      eye.addEventListener('keydown',e=>{if(e.key===' '){e.preventDefault();open();}});
      bar.append(eye);
    }
  }
  // Existing auth initializes asynchronously. Subscribe once available and
  // check access again on every open/edit; no new roles or credentials.
  const wait=setInterval(()=>{
    syncAuth();
    const auth=window.dndFirebase?.auth;
    if(auth&&typeof auth.onAuthStateChanged==='function'){
      clearInterval(wait);
      auth.onAuthStateChanged(()=>queueMicrotask(syncAuth));
    }
  },300);
  syncAuth();
})();
