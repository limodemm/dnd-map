
(function() {
  let lastShownId = null;
  let root = null;
  function isGM() { return Boolean(window.dndFirebase && window.dndFirebase.isGameMaster); }
  function addLine(parent, label, value) {
    if (value === null || value === undefined || value === '') return;
    const line = document.createElement('div'); line.className = 'dnd-travel-event-line';
    const key = document.createElement('b'); key.textContent = label + ': ';
    const val = document.createElement('span'); val.textContent = String(value);
    line.append(key, val); parent.appendChild(line);
  }
  function section(parent, heading) {
    const h = document.createElement('h3'); h.className = 'dnd-travel-event-section'; h.textContent = heading; parent.appendChild(h);
  }
  function renderLootPanel(parent, event, persist) {
    if (!isGM() || !window.DndLoot) return;
    const panel=document.createElement('div'); panel.className='dnd-loot-panel';
    const heading=document.createElement('h3'); heading.className='dnd-travel-event-section'; heading.textContent='Случайная добыча'; panel.appendChild(heading);
    const controls=document.createElement('div'); controls.className='dnd-loot-controls';
    const mode=document.createElement('select'); mode.setAttribute('aria-label','Тип добычи');
    [['individual','Индивидуальная добыча'],['hoard','Сокровищница']].forEach(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;mode.appendChild(o);});
    mode.value=event.lootMode||'individual';
    const band=document.createElement('select'); band.setAttribute('aria-label','Диапазон ПО сокровищницы');
    ['0–4','5–10','11–16','17+'].forEach(v=>{const o=document.createElement('option');o.value=v;o.textContent='ПО '+v;band.appendChild(o);});
    band.value=event.lootBand||window.DndLoot.defaultBand(event);
    const policy=document.createElement('select'); policy.setAttribute('aria-label','Категория существ');
    [['auto','Категория: автоматически'],['allow','Разрешить личную добычу'],['none','Без личной добычи']].forEach(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;policy.appendChild(o);});policy.value=event.lootPolicy||'auto';
    const button=document.createElement('button'); button.type='button'; button.className='dnd-loot-reroll'; button.textContent='Перебросить добычу';
    controls.append(mode,band,policy,button); panel.appendChild(controls);
    const note=document.createElement('div'); note.className='dnd-loot-note';
    note.textContent='Автоматическая категория учитывает тип и поведение существ: звери и рои обычно не собирают личную добычу. Сокровищница — отдельный тайник; при броске d100 могут выпасть драгоценные камни или предметы искусства.';
    panel.appendChild(note);
    const output=document.createElement('pre'); output.className='dnd-loot-output'; panel.appendChild(output);
    function refresh(){
      const result=event.lootResult;
      output.textContent=!result?'Нажми «Перебросить добычу», чтобы получить результат.':(result.mode!==mode.value || (mode.value==='hoard' && result.band!==band.value) || (mode.value==='individual' && result.policy!==policy.value)?'Параметры добычи изменены. Нажми «Перебросить добычу», чтобы получить новый результат.':window.DndLoot.format(result));
      band.style.display=mode.value==='hoard'?'':'none';
      policy.style.display=mode.value==='hoard'?'none':'';
      note.style.display='';
    }
    if(!event.lootResult){
      event.lootMode='individual'; event.lootBand=band.value;
      event.lootPolicy=policy.value; event.lootResult=window.DndLoot.generate(event,'individual',band.value,policy.value);
      if(typeof persist==='function') Promise.resolve(persist(event));
    }
    mode.addEventListener('change',()=>{event.lootMode=mode.value; refresh();});
    band.addEventListener('change',()=>{event.lootBand=band.value;});
    policy.addEventListener('change',()=>{event.lootPolicy=policy.value; refresh();});
    button.addEventListener('click',async()=>{
      if(!isGM()) return;
      event.lootMode=mode.value; event.lootBand=band.value; event.lootPolicy=policy.value;
      event.lootResult=window.DndLoot.generate(event,mode.value,band.value,policy.value);
      refresh();
      if(typeof persist==='function') await persist(event);
    });
    refresh(); parent.appendChild(panel);
  }
  async function persistTravelLoot(event){
    const state=window.partyPlaybackState||{}; const next={...state,travelEvent:event}; window.partyPlaybackState=next;
    try{if(typeof window.publishPartyPlaybackState==='function') await window.publishPartyPlaybackState({
      status:next.status,startDistance:next.startDistance,startedAt:next.startedAt||null,
      routeStartedAt:Number(next.routeStartedAt||window.routePlaybackRouteStartedAt)||null,
      campRequired:Boolean(next.campRequired),worldTimeHours:Number(next.worldTimeHours)||0,
      travelElapsedHours:Number(next.travelElapsedHours)||0,
      travelEventBlockStartHour:Number(next.travelEventBlockStartHour)||0,
      travelEventChecksCount:Number(next.travelEventChecksCount)||0,
      travelEventCheckIndex:Number(next.travelEventCheckIndex)||0,
      nextTravelEventAtHour:Number(next.nextTravelEventAtHour)||null,
      travelEvent:event,restResetDistances:Array.isArray(next.restResetDistances)?next.restResetDistances:[]
    });}catch(error){console.error('Не удалось сохранить добычу дорожного события:',error);}
  }
  function ensure() {
    if (root) return root;
    const style = document.createElement('style');
    style.textContent = `
      #dnd-travel-event-overlay{position:fixed;inset:0;z-index:100500;display:none;align-items:center;justify-content:center;padding:18px;background:rgba(5,7,10,.78);backdrop-filter:blur(4px)}
      #dnd-travel-event-dialog{width:min(720px,94vw);max-height:min(86vh,900px);display:flex;flex-direction:column;overflow:hidden;color:#e9e1d1;background:linear-gradient(145deg,#28231e,#171614 72%);border:1px solid rgba(190,158,103,.55);border-radius:14px;box-shadow:0 18px 70px rgba(0,0,0,.65);font-family:Georgia,serif}
      #dnd-travel-event-header{padding:18px 22px 12px;border-bottom:1px solid rgba(190,158,103,.28)}
      #dnd-travel-event-title{margin:0;color:#ead7b3;font-size:23px;line-height:1.25;font-weight:700}
      #dnd-travel-event-meta{margin-top:7px;color:#b9a98e;font:12px/1.4 system-ui,sans-serif}
      #dnd-travel-event-body{padding:16px 22px;overflow:auto;line-height:1.5;font-size:14px}
      .dnd-travel-event-section{margin:16px 0 7px;color:#d9bd8b;font-size:15px}
      .dnd-travel-event-section:first-child{margin-top:0}
      .dnd-travel-event-line{margin:5px 0;color:#ddd4c4;white-space:pre-wrap;overflow-wrap:anywhere}
      .dnd-travel-event-line b{color:#c6ad82}
      .dnd-loot-panel{margin-top:16px;padding:12px;border:1px solid rgba(190,158,103,.42);border-radius:9px;background:rgba(10,9,8,.34)}
      .dnd-loot-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}
      .dnd-loot-controls select,.dnd-loot-controls button{min-height:34px;border:1px solid #806b4c;border-radius:7px;padding:6px 9px;background:#28221b;color:#eadfc9;font:12px system-ui,sans-serif}
      .dnd-loot-controls button{background:#755b36;border-color:#a88b5d;cursor:pointer;font-weight:700}
      .dnd-loot-note{margin:6px 0;color:#b9a98e;font:12px/1.45 system-ui,sans-serif}
      .dnd-loot-output{margin:8px 0 0;padding:9px;border-radius:6px;background:#0d0c0a;color:#e5dac6;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 system-ui,sans-serif}
      #dnd-travel-event-footer{display:flex;justify-content:flex-end;gap:9px;padding:12px 18px 16px;border-top:1px solid rgba(190,158,103,.25)}
      #dnd-travel-event-footer button{border:1px solid #806b4c;border-radius:8px;padding:9px 16px;background:#403629;color:#f0e5d2;font:600 13px system-ui,sans-serif;cursor:pointer}
      #dnd-travel-event-footer button.primary{background:#755b36;border-color:#a88b5d}
      #dnd-travel-event-footer button:hover{filter:brightness(1.15)}
      /* Игрокам показывается только короткое уведомление в рамке — по образцу окна долгого отдыха. */
      #dnd-travel-event-dialog.player-notice{width:min(380px,calc(100vw - 32px));max-width:380px;max-height:none;overflow:visible;padding:16px 18px;box-sizing:border-box;border:2px solid #b99b62;border-radius:12px;background:linear-gradient(160deg,#29221b,#171411);box-shadow:0 12px 40px #000d}
      #dnd-travel-event-dialog.player-notice #dnd-travel-event-header{padding:0;border:0}
      #dnd-travel-event-dialog.player-notice #dnd-travel-event-title{margin:0;color:#e4c27b;font-size:18px;line-height:1.22;text-align:center;text-wrap:balance}
      #dnd-travel-event-dialog.player-notice #dnd-travel-event-meta,#dnd-travel-event-dialog.player-notice #dnd-travel-event-body,#dnd-travel-event-dialog.player-notice #dnd-travel-event-footer{display:none!important}
      @media(max-width:600px){#dnd-travel-event-overlay{padding:8px}#dnd-travel-event-dialog{width:96vw;max-height:90vh}#dnd-travel-event-header{padding:15px 16px 10px}#dnd-travel-event-title{font-size:20px}#dnd-travel-event-body{padding:13px 16px}#dnd-travel-event-footer{padding:10px 12px 13px}#dnd-travel-event-dialog.player-notice{width:min(380px,calc(100vw - 32px));max-height:none;padding:16px 18px}#dnd-travel-event-dialog.player-notice #dnd-travel-event-header{padding:0}#dnd-travel-event-dialog.player-notice #dnd-travel-event-title{font-size:18px}}
    `;
    document.head.appendChild(style);
    root = document.createElement('div'); root.id = 'dnd-travel-event-overlay';
    root.innerHTML = '<div id="dnd-travel-event-dialog" role="dialog" aria-modal="true" aria-labelledby="dnd-travel-event-title"><div id="dnd-travel-event-header"><h2 id="dnd-travel-event-title"></h2><div id="dnd-travel-event-meta"></div></div><div id="dnd-travel-event-body"></div><div id="dnd-travel-event-footer"><button type="button" id="dnd-travel-event-reroll">Перебросить</button><button type="button" class="primary" id="dnd-travel-event-action">Понятно</button></div></div>';
    document.body.appendChild(root);
    root.querySelector('#dnd-travel-event-action').addEventListener('click', async function() {
      if (!isGM()) return;
      const state = window.partyPlaybackState;
      if (!state || !state.travelEvent) { window.closeDndTravelEventOverlay(); return; }
      const next = { ...state, travelEvent: null };
      window.partyPlaybackState = next;
      window.closeDndTravelEventOverlay();
      if (typeof window.applyPartyPlaybackState === 'function') window.applyPartyPlaybackState(next);
      try {
        if (typeof window.publishPartyPlaybackState === 'function') await window.publishPartyPlaybackState({
          status: next.status, startDistance: next.startDistance, startedAt: next.startedAt || null,
          routeStartedAt: Number(next.routeStartedAt || window.routePlaybackRouteStartedAt) || null,
          campRequired: Boolean(next.campRequired), worldTimeHours: Number(next.worldTimeHours) || 0,
          travelElapsedHours: Number(next.travelElapsedHours) || 0,
          travelEventBlockStartHour: Number(next.travelEventBlockStartHour) || 0,
          travelEventChecksCount: Number(next.travelEventChecksCount) || 0,
          travelEventCheckIndex: Number(next.travelEventCheckIndex) || 0,
          nextTravelEventAtHour: Number(next.nextTravelEventAtHour) || null,
          travelEvent: null, restResetDistances: Array.isArray(next.restResetDistances) ? next.restResetDistances : []
        });
      } catch (error) { console.error('Не удалось сохранить завершение дорожного события:', error); }
    });
    root.querySelector('#dnd-travel-event-reroll').addEventListener('click', async function() {
      if (!isGM()) return;
      const state = window.partyPlaybackState;
      if (!state || !state.travelEvent || typeof window.createDndTravelEvent !== 'function') return;
      const rerolled = window.rerollDndTravelEvent(state.travelEvent, window.getSynchronizedRouteNow ? window.getSynchronizedRouteNow() : Date.now());
      const next = { ...state, travelEvent: rerolled || null };
      window.partyPlaybackState = next;
      if (rerolled) window.showDndTravelEventResult(rerolled);
      else {
        window.closeDndTravelEventOverlay();
        if (typeof window.applyPartyPlaybackState === 'function') window.applyPartyPlaybackState(next);
      }
      try {
        if (typeof window.publishPartyPlaybackState === 'function') await window.publishPartyPlaybackState({
          status: next.status, startDistance: next.startDistance, startedAt: next.startedAt || null,
          routeStartedAt: Number(next.routeStartedAt || window.routePlaybackRouteStartedAt) || null,
          campRequired: Boolean(next.campRequired), worldTimeHours: Number(next.worldTimeHours) || 0,
          travelElapsedHours: Number(next.travelElapsedHours) || 0,
          travelEventBlockStartHour: Number(next.travelEventBlockStartHour) || 0,
          travelEventChecksCount: Number(next.travelEventChecksCount) || 0,
          travelEventCheckIndex: Number(next.travelEventCheckIndex) || 0,
          nextTravelEventAtHour: Number(next.nextTravelEventAtHour) || null,
          travelEvent: rerolled || null, restResetDistances: Array.isArray(next.restResetDistances) ? next.restResetDistances : []
        });
      } catch (error) { console.error('Не удалось сохранить переброс дорожного события:', error); }
    });
    return root;
  }
  window.closeDndTravelEventOverlay = function() { const el = ensure(); el.style.display = 'none'; };
  function playerHeadline(event) {
    if (event.kind === 'ambush') return 'На вас напали из засады!';
    if (event.kind === 'encounter') return 'Вы встретили противников!';
    if (event.kind === 'camp') return 'Вы обнаружили лагерь врагов!';
    if (event.kind === 'trader') return event.item && event.item.name === 'Стычка караванщиков' ? 'На дороге происходит стычка караванщиков' : 'На пути появились бродячие торговцы';
    if (event.kind === 'bad') return 'В пути произошло неприятное событие';
    if (event.kind === 'good') return 'В пути произошло удачное событие';
    if (event.kind === 'continue') return 'Продолжение движения';
    return event.title || 'Событие в пути';
  }
  function renderDetails(body, event) {
    if (event.kind === 'ambush' || event.kind === 'encounter') {
      const s = event.scenario || {}, g = event.group || {};
      section(body, 'Встреча');
      addLine(body, 'Сценарий', s.id);
      addLine(body, 'Тип', s.eventType);
      addLine(body, 'Опасность', s.difficulty || g.difficulty);
      addLine(body, 'Противники', s.groupComposition || g.composition);
      addLine(body, 'Ситуация', s.situation);
      addLine(body, 'Что можно заметить', s.clues);
      addLine(body, 'Начало сцены', s.opening);
      addLine(body, 'Поведение противников', s.enemyReaction);
      addLine(body, 'Как избежать боя', s.alternatives);
      addLine(body, 'Если начинается бой', s.combat);
      addLine(body, 'Зацепки', s.consequences);
      renderLootPanel(body,event,persistTravelLoot);
    } else if (event.kind === 'bad') {
      const x = event.item || {}; section(body, 'Неудачное событие');
      addLine(body, 'Событие', x.name);
      addLine(body, 'Спасбросок', x.save && x.dc ? x.save + ' · Сл ' + x.dc : x.save || x.dc);
    } else if (event.kind === 'good') {
      const x = event.item || {}; section(body, 'Удачное событие');
      addLine(body, 'Событие', x.name); addLine(body, 'Эффект', x.effect);
    } else if (event.kind === 'trader') {
      const x = event.item || {}; section(body, 'Бродячие торговцы');
      addLine(body, 'Торговец / событие', x.name); addLine(body, 'Спутники', x.companions);
      addLine(body, 'Товары', x.goods); addLine(body, 'Особые товары', x.specialGoods);
      addLine(body, 'Отношения', x.relations);
    } else if (event.kind === 'continue') {
      section(body, 'Продолжение движения');
      addLine(body, 'Результат', event.description || 'Проверка не выявила происшествий.');
    } else if (event.kind === 'camp') {
      const c = event.camp || {}; section(body, 'Обнаруженный лагерь');
      addLine(body, 'Тип / опасность', [event.campType, event.difficulty].filter(Boolean).join(' · '));
      addLine(body, 'Лагерь', c.name);
      addLine(body, 'Местность', c.terrain);
      addLine(body, 'Полный состав', c.fullComposition);
      addLine(body, 'Первая волна', c.firstWave);
      addLine(body, 'Вожак', c.leader);
      addLine(body, 'Охрана', c.guards);
      addLine(body, 'Осложнение', c.complication);
      addLine(body, 'Добыча', c.loot);
      addLine(body, 'Особенности', c.notes);
      renderLootPanel(body,event,persistTravelLoot);
    }
  }
  window.showDndTravelEventResult = function(event) {
    if (!event || !event.id || String(event.id) === lastShownId) return;
    lastShownId = String(event.id);
    const el = ensure(), gm = isGM();
    const title = el.querySelector('#dnd-travel-event-title');
    const meta = el.querySelector('#dnd-travel-event-meta');
    const body = el.querySelector('#dnd-travel-event-body');
    const action = el.querySelector('#dnd-travel-event-action');
    const reroll = el.querySelector('#dnd-travel-event-reroll');
    const dialog = el.querySelector('#dnd-travel-event-dialog');
    dialog.classList.toggle('player-notice', !gm);
    body.replaceChildren();
    title.textContent = gm ? (event.title || 'Событие в пути') : playerHeadline(event);
    meta.textContent = gm ? 'Бросок d100: ' + event.mainRoll : '';
    if (gm) renderDetails(body, event);
    else if (event.kind === 'continue') {
      section(body, 'Проверка завершена');
      addLine(body, 'Результат', 'Ничего не произошло. Отряд остановился; после подтверждения ведущего движение продолжится.');
    }
    action.textContent = 'Завершить событие';
    action.style.display = gm ? '' : 'none';
    reroll.style.display = gm ? '' : 'none';
    el.style.display = 'flex';
  };
  if (window.partyPlaybackState && window.partyPlaybackState.travelEvent) {
    window.showDndTravelEventResult(window.partyPlaybackState.travelEvent);
  }
})();
