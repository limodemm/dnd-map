
(function(){
  const data = window.dndLootData || {};
  const bandNames = data.bands || ['0–4','5–10','11–16','17+'];
  function rnd(n){ return Math.floor(Math.random()*n)+1; }
  function rollDice(count,sides){ let total=0; for(let i=0;i<count;i++) total+=rnd(sides); return total; }
  function crBand(cr){ cr=Number(cr); if(!Number.isFinite(cr)) return '0–4'; if(cr<=4) return '0–4'; if(cr<=10) return '5–10'; if(cr<=16) return '11–16'; return '17+'; }
  function normalizeName(s){return String(s||'').toLocaleLowerCase('ru-RU').replace(/[ё]/g,'е').replace(/[^\p{L}\p{N}]+/gu,' ').trim();}
  function findCreatureInfo(name){
    const map=data.creatureLoot||{}, key=normalizeName(name);
    if(map[name]) return map[name];
    const entries=Object.entries(map).map(([n,v])=>({n,v,k:normalizeName(n)})).filter(x=>x.k && (key.includes(x.k)||x.k.includes(key)));
    entries.sort((a,b)=>b.k.length-a.k.length);
    return entries.length?entries[0].v:null;
  }
  function lootAssessment(group,policy){
    if(policy==='allow') return {allowed:true,label:'Принудительно разрешено мастером',reason:'Мастер разрешил личную добычу для этой группы.'};
    if(policy==='none') return {allowed:false,label:'Принудительно отключено мастером',reason:'Мастер отключил личную добычу для этой группы.'};
    const info=group.lootInfo||findCreatureInfo(group.name);
    if(!info) return {allowed:true,label:'Не классифицировано',reason:'Нет записи в каталоге; в автоматическом режиме бросок оставлен, но категорию стоит проверить.'};
    const type=String(info.type||'');
    const intelligence=String(info.intelligence||'');
    if(['Зверь','Рой','Насекомое'].includes(type)) return {allowed:false,label:type,reason:'Эти существа обычно не собирают и не хранят монеты или предметы.'};
    if(['Разумная','Организованная'].includes(intelligence)) return {allowed:true,label:type+' · '+intelligence,reason:'Существо достаточно разумно или организовано, чтобы хранить добычу.'};
    if(['Простая','Инстинктивная'].includes(intelligence)) return {allowed:false,label:type+' · '+intelligence,reason:'По классификации каталога существо не склонно собирать личное имущество.'};
    return {allowed:true,label:type,reason:'Для этого типа нет строгого запрета на личную добычу.'};
  }
  function parseComposition(text){
    const groups=[];
    String(text||'').split(';').forEach(part=>{
      const m=part.trim().match(/^(.+?)\s*[×xх]\s*(\d+)\s*$/i);
      if(!m) return;
      const name=m[1].trim(), count=Math.max(1,Number(m[2])||1);
      const cr=data.creatureCR ? data.creatureCR[name] : null;
      groups.push({name,count,cr:cr!==null&&cr!==undefined&&Number.isFinite(Number(cr))?Number(cr):null,lootInfo:findCreatureInfo(name)});
    });
    return groups;
  }
  function getGroups(event){
    if(event && event.kind==='camp'){
      const camp=event.camp||{};
      const reward=data.campRewards && data.campRewards[camp.name];
      const cr=reward && reward.leaderCr!==null && reward.leaderCr!==undefined ? reward.leaderCr : (reward && reward.maxCr!==null && reward.maxCr!==undefined ? reward.maxCr : null);
      const leaderName=(reward&&reward.leader)||camp.leader||'Вожак лагеря';
      return [{name:leaderName,count:1,cr:cr!==null&&cr!==undefined&&Number.isFinite(Number(cr))?Number(cr):null,
        lootInfo:findCreatureInfo(leaderName),approximate:Boolean(reward && (reward.leaderCr===null || reward.leaderCr===undefined))}];
    }
    let composition='';
    if(event && (event.kind==='ambush'||event.kind==='encounter')) composition=(event.scenario||{}).groupComposition || (event.group||{}).composition || '';
    else if(event && event.scenario) composition=event.scenario.composition || '';
    return parseComposition(composition);
  }
  function defaultBand(event){
    const groups=getGroups(event).filter(g=>Number.isFinite(g.cr));
    if(event && event.kind==='camp') return crBand(groups[0] ? groups[0].cr : 0);
    return crBand(groups.reduce((m,g)=>Math.max(m,g.cr),0));
  }
  function silverGold(coins){
    // Convert every denomination to silver-piece value. Fractions smaller than one sp
    // are rounded to the nearest sp so the generator never emits copper/electrum/platinum.
    const silverValue={мм:0.1,см:1,эм:5,зм:10,пм:100};
    const total=(coins||[]).reduce((sum,c)=>sum+(Number(c.amount)||0)*(silverValue[c.denom]||0),0);
    const totalSp=Math.max(0,Math.round(total));
    const gp=Math.floor(totalSp/10), sp=totalSp%10;
    const out=[]; if(gp) out.push({denom:'зм',amount:gp}); if(sp) out.push({denom:'см',amount:sp});
    return out;
  }
  function individualForGroups(groups,policy){
    const entries=[], skipped=[], nonLooters=[];
    groups.forEach(group=>{
      if(!Number.isFinite(group.cr)){ skipped.push(group.name); return; }
      const assessment=lootAssessment(group,policy);
      if(!assessment.allowed){nonLooters.push({name:group.name,count:group.count,category:assessment.label,reason:assessment.reason});return;}
      const band=crBand(group.cr), roll=rnd(100);
      const row=(data.individual||[]).find(x=>x.band===band && roll>=x.min && roll<=x.max);
      if(!row){ skipped.push(group.name); return; }
      const rawCoins=[];
      (row.coins||[]).forEach(c=>{
        const rolled=rollDice(c.dice,c.sides)*c.mult*group.count;
        if(rolled) rawCoins.push({denom:c.denom,amount:rolled});
      });
      entries.push({name:group.name,count:group.count,cr:group.cr,band,roll,coins:silverGold(rawCoins),approximate:Boolean(group.approximate),category:assessment.label,categoryReason:assessment.reason});
    });
    return {mode:'individual',entries,skipped,nonLooters,policy:policy||'auto',createdAt:Date.now()};
  }
  function hoardForBand(band){
    const rawCoins=(data.hoardCoins && data.hoardCoins[band] || []).map(c=>({denom:c.denom,amount:rollDice(c.dice,c.sides)*c.mult,dice:c.dice+'к'+c.sides+'×'+c.mult}));
    const coins=silverGold(rawCoins);
    const roll=rnd(100), row=(data.hoards||[]).find(x=>x.band===band && roll>=x.min && roll<=x.max);
    if(!row) return {mode:'hoard',band,roll,coins,values:[],magic:[],createdAt:Date.now()};
    const values=[];
    if(row.valueType && row.valueType!=='Нет' && row.valueDice>0){
      const count=rollDice(row.valueDice,row.valueSides);
      const pool=(data.values||[]).filter(v=>v.type===row.valueType && v.value===row.valueDenom);
      for(let i=0;i<count;i++) if(pool.length){ const v=pool[rnd(pool.length)-1]; values.push(v); }
    }
    const magic=[];
    function rollMagic(table,dice,sides){
      if(!table||!dice||!sides) return;
      const count=rollDice(dice,sides), pool=data.magic && data.magic[table] || [];
      for(let i=0;i<count;i++){
        const r=rnd(100), item=pool.find(x=>r>=x.min&&r<=x.max);
        if(item) magic.push({table,roll:r,name:item.name,rarity:item.rarity,note:item.note});
      }
    }
    rollMagic(row.magic1,row.magic1Dice,row.magic1Sides);
    rollMagic(row.magic2,row.magic2Dice,row.magic2Sides);
    return {mode:'hoard',band,roll,coins,values,magic,createdAt:Date.now(),valueType:row.valueType};
  }
  function generate(event,mode,band,policy){
    if(mode==='hoard') return hoardForBand(band||defaultBand(event));
    return individualForGroups(getGroups(event),policy||'auto');
  }
  function formatCoins(coins){
    const order=['зм','см'];
    return order.filter(k=>coins.some(c=>c.denom===k&&c.amount)).map(k=>coins.filter(c=>c.denom===k).reduce((a,c)=>a+c.amount,0).toLocaleString('ru-RU')+' '+k).join('; ') || 'Монет не выпало';
  }
  function format(result){
    const lines=[];
    if(result.mode==='individual'){
      if(!result.entries.length && !(result.nonLooters||[]).length) lines.push('Не удалось определить ПО существ — проверь состав группы.');
      result.entries.forEach(e=>{
        lines.push(e.name+' × '+e.count+' · ПО '+e.cr+' · d100: '+e.roll);
        lines.push('  Категория: '+e.category);
        lines.push('  '+formatCoins(e.coins));
        if(e.approximate) lines.push('  ПО ориентировочное: точное ПО вожака в справочнике отсутствует.');
      });
      if(result.nonLooters&&result.nonLooters.length){
        lines.push('Личная добыча не генерируется:');
        result.nonLooters.forEach(e=>lines.push('  '+e.name+' × '+e.count+' · '+e.category+' — '+e.reason));
        lines.push('Это не исключает трофеи с туши или отдельную находку в логове (шкура, яд, клыки, припасы и т. п.).');
      }
      if(result.skipped && result.skipped.length) lines.push('Не распознаны / пропущены: '+result.skipped.join(', '));
      lines.push('Для одинаковых существ применён один бросок с умножением результата на их количество.');
      lines.push('Монеты приведены к серебру и золоту; медь, электрум и платина пересчитаны по номиналу. Остаток меньше 1 см округляется до ближайшей серебряной.');
    } else {
      lines.push('Сокровищница · диапазон ПО '+result.band+' · d100: '+result.roll);
      lines.push('Монеты: '+formatCoins(result.coins));
      if(result.values && result.values.length){
        const label=result.valueType==='Предметы искусства'?'Предметы искусства':'Драгоценные камни';
        lines.push(label+': '+result.values.length+' шт.');
        result.values.forEach(v=>lines.push('  '+(v.nameRu||v.name)+' ('+v.name+') — '+v.value.toLocaleString('ru-RU')+' зм'));
      } else lines.push('Драгоценные камни / предметы искусства: не выпали в этом результате d100');
      if(result.magic && result.magic.length){
        lines.push('Магические предметы:');
        result.magic.forEach(m=>{lines.push('  Таблица '+m.table+' · d100 '+m.roll);lines.push('  '+m.name+' ('+m.rarity+')'+(m.note?' — '+m.note:''));});
      } else lines.push('Магические предметы: не выпали');
      lines.push('Примечание: сокровищница — отдельный тайник. Она может находиться в логове зверей, но не означает, что звери сами собрали монеты.');
      lines.push('Монеты приведены к серебру и золоту; медь, электрум и платина пересчитаны по номиналу. Остаток меньше 1 см округляется до ближайшей серебряной.');
    }
    return lines.join('\n');
  }
  window.DndLoot={getGroups,defaultBand,generate,format,crBand,lootAssessment,findCreatureInfo};
})();
