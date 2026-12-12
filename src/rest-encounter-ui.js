
(function() {
  let lastShownCampEncounterId = null;
  let overlay = null;
  function ensureOverlay() {
    if (overlay) return overlay;
    const style = document.createElement('style');
    style.textContent = `
      #camp-encounter-overlay { position: fixed; inset: 0; z-index: 13000; display: none; align-items: center; justify-content: center; padding: 18px; box-sizing: border-box; background: rgba(0,0,0,.78); }
      #camp-encounter-dialog { width: min(560px, 100%); max-height: min(82vh, 760px); overflow: auto; box-sizing: border-box; padding: 20px; border: 2px solid #b99b62; border-radius: 12px; background: linear-gradient(160deg,#29221b,#171411); color: #eee2c8; box-shadow: 0 12px 40px #000d; font-family: Georgia,serif; }
      #camp-encounter-dialog h2 { margin: 0 0 12px; color: #e4c27b; font-size: 22px; text-align: center; }
      /* Компактное окно предназначено только для игроков; карточка мастера сохраняет прежний размер. */
      #camp-encounter-dialog.player-notice { width: min(380px, calc(100vw - 32px)); max-width: 380px; max-height: none; overflow: visible; padding: 16px 18px 16px; }
      #camp-encounter-dialog.player-notice h2 { margin: 0; font-size: 18px; line-height: 1.22; text-wrap: balance; }
      #camp-encounter-dialog.player-notice .camp-encounter-meta, #camp-encounter-dialog.player-notice .camp-encounter-body { display: none !important; }
      #camp-encounter-dialog.player-notice .camp-encounter-actions { display: none !important; }
      #camp-encounter-dialog .camp-recovery-options{font:13px Georgia,serif;margin:12px 0;color:#d4c3a3}
      #camp-encounter-dialog .camp-encounter-error{color:#e4ae92;margin:4px 0;overflow-wrap:anywhere}
      #camp-encounter-dialog .camp-encounter-actions {flex-wrap:wrap; display: flex; justify-content: center; gap: 9px; margin-top: 16px; }
      #camp-encounter-dialog .camp-encounter-actions button { min-width: 112px; margin: 0; padding: 9px 16px; border: 1px solid #c7a86c; border-radius: 7px; background: #443522; color: #f3e5c4; font: 600 14px Georgia,serif; cursor: pointer; }
      #camp-encounter-dialog .camp-encounter-actions button.primary { background: #755b36; border-color: #b99b62; }
      #camp-encounter-dialog .camp-encounter-actions button:hover { background: #59452a; }
      #camp-encounter-dialog .camp-encounter-meta { color: #cbbd9e; font-size: 13px; text-align: center; margin-bottom: 14px; }
      #camp-encounter-dialog .camp-encounter-group { border: 1px solid #695638; border-radius: 8px; padding: 12px; background: #100e0c88; }
      #camp-encounter-dialog .camp-encounter-group h3 { margin: 0 0 8px; color: #e8d2a4; font-size: 17px; }
      #camp-encounter-dialog .camp-encounter-line { margin: 7px 0; line-height: 1.4; overflow-wrap: anywhere; }
      #camp-encounter-dialog .dnd-loot-panel h3{margin:0 0 8px;color:#e8d2a4;font-size:16px}
      #camp-encounter-dialog .dnd-loot-panel{margin-top:14px;padding:12px;border:1px solid rgba(190,158,103,.42);border-radius:9px;background:rgba(10,9,8,.34)}
      #camp-encounter-dialog .dnd-loot-controls{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:8px 0}
      #camp-encounter-dialog .dnd-loot-controls select,#camp-encounter-dialog .dnd-loot-controls button{min-height:34px;border:1px solid #806b4c;border-radius:7px;padding:6px 9px;background:#28221b;color:#eadfc9;font:12px system-ui,sans-serif}
      #camp-encounter-dialog .dnd-loot-controls button{background:#755b36;border-color:#a88b5d;cursor:pointer;font-weight:700}
      #camp-encounter-dialog .dnd-loot-note{margin:6px 0;color:#b9a98e;font:12px/1.45 system-ui,sans-serif}
      #camp-encounter-dialog .dnd-loot-output{margin:8px 0 0;padding:9px;border-radius:6px;background:#0d0c0a;color:#e5dac6;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.5 system-ui,sans-serif}
      #camp-encounter-dialog .camp-encounter-label { color: #c6a96f; }
      
    `;
    document.head.appendChild(style);
    overlay = document.createElement('div');
    overlay.id = 'camp-encounter-overlay';
    overlay.innerHTML = '<div id="camp-encounter-dialog" role="dialog" aria-modal="true" aria-labelledby="camp-encounter-title"><h2 id="camp-encounter-title"></h2><div class="camp-encounter-meta"></div><div class="camp-encounter-body"></div><div class="camp-recovery-options" hidden><label><input type="checkbox" class="camp-provisions"> Отряд получил пищу и питьё</label><p class="camp-encounter-error" role="status"></p></div><div class="camp-encounter-actions"><button type="button" class="camp-encounter-reroll">Перебросить</button><button type="button" class="camp-encounter-cancel">Без отдыха</button><button type="button" class="camp-encounter-close primary">Завершить событие</button></div></div>'
    document.body.appendChild(overlay);
    let finishing=false;
    async function finish(restore){
      if(finishing||!window.dndFirebase?.isGameMaster||!window.partyPlaybackState?.campEncounter)return;
      if(!restore&&!confirm('Завершить событие без продолжительного отдыха и восстановления?'))return;
      finishing=true;
      const buttons=[...overlay.querySelectorAll('.camp-encounter-actions button')];
      const message=overlay.querySelector('.camp-encounter-error');
      buttons.forEach(b=>b.disabled=true);message.textContent='';
      try{
        await window.finishCampEncounter(restore,overlay.querySelector('.camp-provisions').checked);
        overlay.style.display='none';
      }catch(error){message.textContent=error.message||'Не удалось завершить отдых. Повтори попытку.';}
      finally{finishing=false;buttons.forEach(b=>b.disabled=false);}
    }
    overlay.querySelector('.camp-encounter-close').addEventListener('click',()=>void finish(true));
    overlay.querySelector('.camp-encounter-cancel').addEventListener('click',()=>void finish(false));
    overlay.querySelector('.camp-encounter-reroll').addEventListener('click', async function() {
      if (!window.dndFirebase || !window.dndFirebase.isGameMaster) return;
      const state = window.partyPlaybackState || {};
      const current = state.campEncounter;
      if (!current || !current.attacked) return;
      const pool = Array.isArray(window.dndCampAttackScenarios) ? window.dndCampAttackScenarios : [];
      if (!pool.length) return;
      let scenario = pool[Math.floor(Math.random() * pool.length)];
      if (pool.length > 1 && current.scenario && scenario.id === current.scenario.id) {
        const alternatives = pool.filter(item => item.id !== current.scenario.id);
        scenario = alternatives[Math.floor(Math.random() * alternatives.length)];
      }
      const now = window.getRouteSynchronizedNow ? window.getRouteSynchronizedNow() : Date.now();
      const rerolled = { ...current, id: String(now) + '_reroll_' + Math.random().toString(36).slice(2, 8),
        scenario, attacked: true, rerolled: true, lootResult: null, lootMode: 'individual',
        lootBand: window.DndLoot ? window.DndLoot.defaultBand({scenario,kind:'campAttack'}) : '0–4', createdAt: now };
      const next = { ...state, campEncounter: rerolled };
      window.partyPlaybackState = next;
      window.showCampEncounterResult(rerolled);
      try {
        if (typeof window.publishPartyPlaybackState === 'function') await window.publishPartyPlaybackState({
          status: next.status || 'paused', startDistance: Math.max(0, Number(next.startDistance) || 0),
          startedAt: next.startedAt || null, routeStartedAt: Number(next.routeStartedAt || window.routePlaybackRouteStartedAt) || null,
          campRequired: Boolean(next.campRequired), campHoursElapsed: Math.max(0, Number(next.campHoursElapsed) || 0),
          worldTimeHours: Number(next.worldTimeHours) || 0, campEncounter: rerolled,
          restResetDistances: Array.isArray(next.restResetDistances) ? next.restResetDistances : []
        });
      } catch (error) { console.error('Не удалось сохранить переброс события долгого отдыха:', error); }
    });
    return overlay;
  }
  function addLine(parent, label, value) {
    if (value === undefined || value === null || value === '') return;
    const line = document.createElement('div');
    line.className = 'camp-encounter-line';
    const caption = document.createElement('span');
    caption.className = 'camp-encounter-label';
    caption.textContent = label + ': ';
    const text = document.createElement('span');
    text.textContent = String(value);
    line.append(caption, text);
    parent.appendChild(line);
  }
  function renderCampLoot(parent,result){
    if(!window.dndFirebase||!window.dndFirebase.isGameMaster||!window.DndLoot) return;
    const panel=document.createElement('div');panel.className='dnd-loot-panel';
    const heading=document.createElement('h3');heading.textContent='Случайная добыча';panel.appendChild(heading);
    const controls=document.createElement('div');controls.className='dnd-loot-controls';
    const mode=document.createElement('select');mode.setAttribute('aria-label','Тип добычи');
    [['individual','Индивидуальная добыча'],['hoard','Сокровищница']].forEach(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;mode.appendChild(o);});mode.value=result.lootMode||'individual';
    const band=document.createElement('select');band.setAttribute('aria-label','Диапазон ПО сокровищницы');
    ['0–4','5–10','11–16','17+'].forEach(v=>{const o=document.createElement('option');o.value=v;o.textContent='ПО '+v;band.appendChild(o);});band.value=result.lootBand||window.DndLoot.defaultBand({scenario:result.scenario,kind:'campAttack'});
    const policy=document.createElement('select');policy.setAttribute('aria-label','Категория существ');
    [['auto','Категория: автоматически'],['allow','Разрешить личную добычу'],['none','Без личной добычи']].forEach(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;policy.appendChild(o);});policy.value=result.lootPolicy||'auto';
    const button=document.createElement('button');button.type='button';button.textContent='Перебросить добычу';
    controls.append(mode,band,policy,button);panel.appendChild(controls);
    const note=document.createElement('div');note.className='dnd-loot-note';note.textContent='Автоматически звери, рои и существа без склонности к накоплению не получают личные монеты. Сокровищница — отдельный тайник; в ней могут выпасть как камни, так и предметы искусства.';panel.appendChild(note);
    const output=document.createElement('pre');output.className='dnd-loot-output';panel.appendChild(output);
    function refresh(){output.textContent=!result.lootResult?'Нажми «Перебросить добычу», чтобы получить результат.':(result.lootResult.mode!==mode.value || (mode.value==='hoard' && result.lootResult.band!==band.value) || (mode.value==='individual' && result.lootResult.policy!==policy.value)?'Параметры добычи изменены. Нажми «Перебросить добычу», чтобы получить новый результат.':window.DndLoot.format(result.lootResult));band.style.display=mode.value==='hoard'?'':'none';policy.style.display=mode.value==='hoard'?'none':'';note.style.display='';}
    if(!result.lootResult){
      result.lootMode='individual';result.lootBand=band.value;result.lootPolicy=policy.value;result.lootResult=window.DndLoot.generate({scenario:result.scenario,kind:'campAttack'},'individual',band.value,policy.value);
      const initialState=window.partyPlaybackState||{};const initialNext={...initialState,campEncounter:result};window.partyPlaybackState=initialNext;
      try{if(typeof window.publishPartyPlaybackState==='function')Promise.resolve(window.publishPartyPlaybackState({status:initialNext.status||'paused',startDistance:Math.max(0,Number(initialNext.startDistance)||0),startedAt:initialNext.startedAt||null,routeStartedAt:Number(initialNext.routeStartedAt||window.routePlaybackRouteStartedAt)||null,campRequired:Boolean(initialNext.campRequired),campHoursElapsed:Math.max(0,Number(initialNext.campHoursElapsed)||0),worldTimeHours:Number(initialNext.worldTimeHours)||0,campEncounter:result,restResetDistances:Array.isArray(initialNext.restResetDistances)?initialNext.restResetDistances:[]}).catch(error=>console.error('Не удалось сохранить начальную добычу ночного нападения:',error)));}catch(error){console.error('Не удалось сохранить начальную добычу ночного нападения:',error);}
    }
    mode.addEventListener('change',()=>{result.lootMode=mode.value;refresh();});band.addEventListener('change',()=>{result.lootBand=band.value;});policy.addEventListener('change',()=>{result.lootPolicy=policy.value;refresh();});
    button.addEventListener('click',async()=>{
      if(!window.dndFirebase||!window.dndFirebase.isGameMaster)return;
      result.lootMode=mode.value;result.lootBand=band.value;result.lootPolicy=policy.value;result.lootResult=window.DndLoot.generate({scenario:result.scenario,kind:'campAttack'},mode.value,band.value,policy.value);refresh();
      const state=window.partyPlaybackState||{};const next={...state,campEncounter:result};window.partyPlaybackState=next;
      try{if(typeof window.publishPartyPlaybackState==='function')await window.publishPartyPlaybackState({status:next.status||'paused',startDistance:Math.max(0,Number(next.startDistance)||0),startedAt:next.startedAt||null,routeStartedAt:Number(next.routeStartedAt||window.routePlaybackRouteStartedAt)||null,campRequired:Boolean(next.campRequired),campHoursElapsed:Math.max(0,Number(next.campHoursElapsed)||0),worldTimeHours:Number(next.worldTimeHours)||0,campEncounter:result,restResetDistances:Array.isArray(next.restResetDistances)?next.restResetDistances:[]});}catch(error){console.error('Не удалось сохранить добычу ночного нападения:',error);}
    });
    refresh();parent.appendChild(panel);
  }
  window.showCampEncounterResult = function(result) {
    if (!result || !result.id || String(result.id) === lastShownCampEncounterId) return;
    lastShownCampEncounterId = String(result.id);
    const root = ensureOverlay();
    const title = root.querySelector('#camp-encounter-title');
    const meta = root.querySelector('.camp-encounter-meta');
    const body = root.querySelector('.camp-encounter-body');
    const dialog = root.querySelector('#camp-encounter-dialog');
    body.replaceChildren();

    const isGameMaster = Boolean(window.dndFirebase && window.dndFirebase.isGameMaster);
    dialog.classList.toggle('player-notice', !isGameMaster);
    dialog.classList.remove('has-attack','has-sleep');
    window.mountEventPlayerTools?.(root,isGameMaster);
    const scenario = result.scenario || result.group || null;

    if (!result.attacked || !scenario) {
      title.textContent = 'Ночь прошла спокойно';
      if (isGameMaster) {
        const safe = result.safety === 'safe';
        const chance = Number(result.chancePercent) || (safe ? 5 : 25);
        meta.textContent = (safe ? 'Безопасное место' : 'Небезопасное место') +
          ' · шанс нападения ' + chance + '% · d100: ' + result.roll;
        const paragraph = document.createElement('div');
        paragraph.className = 'camp-encounter-line';
        paragraph.textContent = 'Никто не потревожил лагерь. Подтверди завершение восьмичасового отдыха.';
        body.appendChild(paragraph);
      } else {
        meta.textContent = '';
      }
    } else {
      title.textContent = 'На вас напали!';
      if (isGameMaster) {
        const safe = result.safety === 'safe';
        const chance = Number(result.chancePercent) || (safe ? 5 : 25);
        meta.textContent = (safe ? 'Безопасное место' : 'Небезопасное место') +
          ' · шанс нападения ' + chance + '% · d100: ' + result.roll;

        const card = document.createElement('div');
        card.className = 'camp-encounter-group';
        const heading = document.createElement('h3');
        heading.textContent = (scenario.id ? scenario.id + ' — ' : '') +
          (scenario.name || 'Сценарий нападения');
        card.appendChild(heading);
        addLine(card, 'Тип угрозы', scenario.category);
        addLine(card, 'Противники', scenario.composition);
        addLine(card, 'Опасность', scenario.difficulty);
        addLine(card, 'Мотив нападения', scenario.reason);
        addLine(card, 'Начало', scenario.opening);
        addLine(card, 'Тактика', scenario.tactics);
        addLine(card, 'Отступление', scenario.retreat);
        body.appendChild(card);
        renderCampLoot(body,result);
      } else {
        // Игрокам показываем только факт нападения — без состава,
        // сложности, броска, тактики и остальных сведений для ведущего.
        meta.textContent = '';
      }
    }
    const rerollButton = root.querySelector('.camp-encounter-reroll');
    const closeButton = root.querySelector('.camp-encounter-close');
    rerollButton.style.display = isGameMaster && Boolean(result.attacked && scenario) ? '' : 'none';
    closeButton.style.display = isGameMaster ? '' : 'none';
    closeButton.textContent = 'Завершить событие';
    const options=root.querySelector('.camp-recovery-options'),cancel=root.querySelector('.camp-encounter-cancel'),provisions=root.querySelector('.camp-provisions');
    options.hidden=!isGameMaster||!result.restRequestId;
    cancel.style.display=isGameMaster&&result.restRequestId?'':'none';
    provisions.checked=false;
    root.querySelector('.camp-encounter-error').textContent='';
    if(!isGameMaster)title.textContent='Нити судьбы сплетаются…';
    root.style.display = 'flex';
    if(isGameMaster&&result.restRequestId){
      closeButton.disabled=true;
      Promise.resolve(window.prepareCampRecovery?.(result)).then(()=>{
        if(lastShownCampEncounterId===String(result.id))closeButton.disabled=false;
      }).catch(error=>{
        if(lastShownCampEncounterId!==String(result.id))return;
        root.querySelector('.camp-encounter-error').textContent='Не удалось проверить состояние отряда: '+error.message+'. Повтори завершение.';
        closeButton.disabled=false;
      });
    }
  };
  window.closeCampEncounterOverlay = function() { if (overlay) overlay.style.display = 'none';lastShownCampEncounterId=null; };
})();
