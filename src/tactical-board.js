/* Master-only local tactical scratchpad. Never writes to Firebase. */
(function(){
  'use strict';
  const M=window.DndTacticalModel, wrapper=document.getElementById('map-wrapper');
  const mapNode=document.getElementById('map');
  const NS='http://www.w3.org/2000/svg';
  let uid=null, items=[], selected=null, tool='move', hero='', drag=null, serial=0;
  let eye=null, root=null, svg=null, shapes=null, nameInput=null, removeButton=null, hint=null;
  let directionPanel=null, tokenPreview=null, directionButtons=[];
  const permitted=()=>Boolean(window.dndFirebase?.ready&&window.dndFirebase?.isGameMaster&&window.dndFirebase?.uid);
  const el=(tag,attrs={},label='')=>{const n=document.createElement(tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);if(label)n.textContent=label;return n;};
  const se=(tag,attrs={})=>{const n=document.createElementNS(NS,tag);for(const [k,v] of Object.entries(attrs))n.setAttribute(k,String(v));return n;};
  const key=()=> 'dnd-tactical-v1:'+uid;
  function save(){if(!permitted()||window.dndFirebase.uid!==uid)return;try{localStorage.setItem(key(),JSON.stringify(items));}catch(e){if(hint)hint.textContent='Расстановка хранится до закрытия страницы: браузер не разрешил сохранение.';}}
  function load(){try{items=M.clean(JSON.parse(localStorage.getItem(key())||'[]'));}catch(e){items=[];}}
  function isOpen(){return root&&!root.hidden;}
  function active(){return items.find(i=>i.id===selected);}
  function setTool(t,h=''){tool=t;hero=h;renderToolbar();}
  function renderToolbar(){
    if(!root)return;
    const i=active();
    root.querySelectorAll('[data-tool]').forEach(b=>{
      const chosen=b.dataset.tool===tool&&(tool!=='green'||b.dataset.hero===hero);
      b.setAttribute('aria-pressed',String(chosen));
      b.disabled=b.dataset.tool==='green'&&items.some(i=>i.type==='green'&&i.name===b.dataset.hero);
    });
    removeButton.disabled=!i;
    nameInput.disabled=!i||!['red','yellow'].includes(i.type);
    if(document.activeElement!==nameInput)nameInput.value=i?.name||'';
    hint.textContent=tool==='move'?'Выбери жетон или границу периметра; перетащи или удали.':'Нажми на клетку для размещения.';
    renderDirections(i);
  }
  const TOKEN_COLORS={red:'#a83b40',yellow:'#e1b83d',green:'#477b4a'};
  function renderDirections(i){
    if(!directionPanel)return;
    const token=i&&i.type!=='wall'?i:null;
    tokenPreview.classList.toggle('has-token',Boolean(token));
    tokenPreview.style.setProperty('--token-color',token?TOKEN_COLORS[token.type]:'#352c23');
    tokenPreview.style.color=token?.type==='yellow'?'#251f16':'#fff';
    tokenPreview.textContent=token?(token.name||({red:'Красный',yellow:'Жёлтый',green:'Зелёный'}[token.type])):'Выбери жетон';
    tokenPreview.title=token?.name||'';
    directionButtons.forEach((b,index)=>{b.disabled=!token||!M.step(token,index+1,items);});
  }
  function moveDirection(n){
    if(!permitted()||!isOpen())return;
    const i=active(),next=M.step(i,n,items);
    if(!next)return;
    Object.assign(i,next);draw();save();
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
    wheel.append(tokenPreview);directionPanel.append(wheel,el('p',{class:'tactical-direction-note'},'1к8 · один шаг за нажатие'));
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
      const title=se('title');title.textContent=i.name||'Периметр 6×6';g.append(title);
      if(i.type==='wall'){
        // Keep the outside edges exactly on grid lines; interior remains interactive.
        g.append(se('rect',{x:i.x,y:i.y,width:6,height:6,fill:'none',stroke:'#211e1b','stroke-width':.18,'pointer-events':'stroke'}));
        if(i.id===selected)g.append(se('rect',{x:i.x+.10,y:i.y+.10,width:5.8,height:5.8,fill:'none',stroke:'#b68a3c','stroke-width':.055,'stroke-dasharray':'.18 .12','pointer-events':'none'}));
      }else{
        const fill={red:'#a83b40',yellow:'#e1b83d',green:'#477b4a'}[i.type];
        g.append(se('circle',{cx:i.x+.5,cy:i.y+.5,r:.435,fill,stroke:i.id===selected?'#2a2115':'#25221e','stroke-width':i.id===selected?.085:.045}));
        if(i.id===selected)g.append(se('circle',{cx:i.x+.5,cy:i.y+.5,r:.49,fill:'none',stroke:'#ba8b37','stroke-width':.045,'pointer-events':'none'}));
        if(i.name){
          const t=se('text',{x:i.x+.5,y:i.y+.5,'text-anchor':'middle','dominant-baseline':'central','font-size':Math.min(.24,1.18/Math.max(1,i.name.length)),'font-weight':700,fill:i.type==='yellow'?'#251f16':'#fff','pointer-events':'none'});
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
    if(!permitted()||!isOpen()||!e.isPrimary||e.button!==0)return;
    const p=point(e);if(!p||p.x<0||p.y<0||p.x>M.COLS||p.y>M.ROWS)return;
    e.preventDefault();
    const hit=e.target.closest('[data-piece]');
    if(tool!=='move'){
      const id=Date.now().toString(36)+'-'+(++serial).toString(36);
      const i=M.add(items,tool,tool==='wall'?p.x:Math.floor(p.x),tool==='wall'?p.y:Math.floor(p.y),tool==='green'?hero:'',id);
      if(i){selected=i.id;tool='move';hero='';draw();save();if(i.type==='red'||i.type==='yellow')nameInput.focus();}
      else if(tool!=='wall'&&M.occupied(items,Math.min(M.COLS-1,Math.floor(p.x)),Math.min(M.ROWS-1,Math.floor(p.y))))hint.textContent='Клетка занята. Выбери свободную.';
      return;
    }
    selected=hit?.dataset.piece||null;
    const i=active();draw();
    if(!i)return;
    drag={pointer:e.pointerId,id:i.id,dx:p.x-i.x,dy:p.y-i.y};
    svg.setPointerCapture(e.pointerId);
  }
  function move(e){
    if(!drag||e.pointerId!==drag.pointer||!permitted())return;
    const i=items.find(i=>i.id===drag.id), p=point(e);if(!i||!p)return;
    const pos=M.moveToward(items,i,p.x-drag.dx,p.y-drag.dy);
    if(i.x!==pos.x||i.y!==pos.y){Object.assign(i,pos);draw();}
  }
  function up(e){if(!drag||e.pointerId!==drag.pointer)return;drag=null;save();}
  function remove(){if(!permitted())return;items=items.filter(i=>i.id!==selected);selected=null;draw();save();}
  function close(restore=true){
    if(!root)return;
    const wasOpen=!root.hidden;drag=null;root.hidden=true;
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
    root=el('section',{id:'dnd-tactical-board',role:'dialog','aria-modal':'true','aria-label':'Тактическое поле мастера'});root.hidden=true;
    const toolbar=el('div',{class:'tactical-toolbar'});
    const tools=el('div',{class:'tactical-tools',role:'group','aria-label':'Инструменты'});
    const specs=[['move','↔ Перемещение'],['wall','□ 6×6'],['red','Красный'],['yellow','Жёлтый'],...M.HEROES.map(h=>['green',h,h])];
    for(const [t,label,h] of specs){
      const btn=el('button',{type:'button','data-tool':t,'aria-pressed':'false'},label);
      if(h)btn.dataset.hero=h;
      btn.addEventListener('click',()=>setTool(t,h||''));tools.append(btn);
    }
    const closeButton=el('button',{type:'button',class:'tactical-close','aria-label':'Вернуться к карте',title:'Вернуться к карте'},'×');
    closeButton.addEventListener('click',()=>close());
    const editRow=el('div',{class:'tactical-edit'});
    nameInput=el('input',{type:'text',maxlength:'40',placeholder:'Название жетона','aria-label':'Название выбранного жетона'});
    nameInput.addEventListener('input',()=>{const i=active();if(permitted()&&i&&['red','yellow'].includes(i.type)){i.name=nameInput.value.slice(0,40);draw();save();}});
    nameInput.addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();nameInput.blur();}});
    removeButton=el('button',{type:'button',class:'tactical-remove'},'Удалить');removeButton.addEventListener('click',remove);
    hint=el('span',{class:'tactical-hint','aria-live':'polite'});
    editRow.append(nameInput,removeButton,hint);toolbar.append(tools,closeButton,editRow);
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
        const f=[...root.querySelectorAll('button:not(:disabled),input:not(:disabled)')];const first=f[0],last=f[f.length-1];
        if(e.shiftKey&&document.activeElement===first){e.preventDefault();last?.focus();}
        else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first?.focus();}
      }
      if(e.target.matches('input'))return;
      if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();remove();}
      if(/^[1-8]$/.test(e.key)&&active()?.type!=='wall'){e.preventDefault();moveDirection(Number(e.key));return;}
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
      close(false);eye?.remove();eye=null;uid=null;items=[];selected=null;return;
    }
    const current=window.dndFirebase.uid;
    if(uid!==current){close(false);uid=current;selected=null;load();}
    const bar=window.map?.zoomControl?.getContainer();
    if(!bar)return;
    if(!eye||!eye.isConnected){
      eye=el('a',{id:'dnd-tactical-eye',class:'leaflet-control-tactical',href:'#',role:'button','aria-label':'Тактическое поле мастера',title:'Тактическое поле мастера'});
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
