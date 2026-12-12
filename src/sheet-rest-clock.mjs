export const CAMP_HOURS=8,CAMP_WAIT_HOURS=16;
export function remainingCampHours(clock,now){
  if(!clock||!Number.isFinite(clock.completedHour))return 0;
  if(!Number.isFinite(now))return Infinity;
  return Math.max(0,clock.completedHour+CAMP_WAIT_HOURS-now);
}
export function campAllowed({ready,clock,now,pending=false}){
  return ready===true&&!pending&&Number.isFinite(now)&&remainingCampHours(clock,now)===0;
}
export function campCompletionHour(start){
  if(!Number.isFinite(start)||start<0)throw Error('Invalid game hour');
  return start+CAMP_HOURS;
}

/* One source of truth for both clickability and visual highlighting. */
export function campControlState({ready,clock,now,paused,campRequired,animationRunning=false,confirmationOpen=false,pending=false}){
  const wait=ready===true&&Number.isFinite(now)?remainingCampHours(clock,now):Infinity;
  const disabled=!paused||animationRunning||confirmationOpen||!campAllowed({ready,clock,now,pending});
  return {wait,disabled,active:!!campRequired&&!disabled};
}
export function campWaitLabel(wait){
  if(!Number.isFinite(wait))return 'синхронизация';
  const minutes=Math.ceil(Math.max(0,wait)*60);
  const h=Math.floor(minutes/60),m=minutes%60;
  return (h?h+' ч. ':'')+(m||!h?m+' мин.':'');
}
/* Exact server boundary, without rounding it below completedHour + 16. */
export function elapsedWorldTime(now,hours,clock,untilCamp=false){
  if(!Number.isFinite(now)||now<0||!Number.isFinite(hours)||hours<=0)return null;
  if(untilCamp){
    const target=clock?.completedHour+CAMP_WAIT_HOURS;
    return Number.isFinite(target)?Math.max(now,target):null;
  }
  const next=now+hours;
  return hours<=720&&Number.isFinite(next)&&next>now?next:null;
}

export function campClockDiagnostic({ready,error,clock,now,paused=true,animationRunning=false,confirmationOpen=false,pending=false}){
  const fmt=v=>Number.isFinite(v)?String(Math.round(v*1000000)/1000000):'—';
  const details=['Игровое время: '+fmt(now)+' ч.'];
  let reason='available',message='Долгий отдых доступен';
  if(!ready){
    details.push('Последний отдых: не удалось проверить');
    reason=error||'loading';
    message=reason==='permission'?'Firebase: нет доступа к longRestClock. Нужны правила V64.15.1.':reason==='invalid'?'Некорректная запись часов отдыха в Firebase.':reason==='network'?'Не удалось прочитать часы отдыха. Проверь соединение.':'Ожидается чтение часов отдыха из Firebase.';
  }else{
    const last=clock?.completedHour;
    if(Number.isFinite(last))details.push('Последний отдых: '+fmt(last)+' ч.','Следующий доступен с: '+fmt(last+CAMP_WAIT_HOURS)+' ч.');
    else details.push('Предыдущий отдых не записан');
    const wait=remainingCampHours(clock,now);
    if(!Number.isFinite(now)){reason='time';message='Игровое время не синхронизировано.';}
    else if(wait>0){reason='cooldown';message='До ночлега: '+campWaitLabel(wait);}
    else if(!paused){reason='moving';message='Сначала останови отряд.';}
    else if(pending){reason='event';message='Сначала заверши текущее событие.';}
    else if(animationRunning){reason='animation';message='Дождись построения маршрута.';}
    else if(confirmationOpen){reason='confirmation';message='Закрой текущее подтверждение.';}
  }
  return {reason,message,details:details.join('\n')};
}

/* Display only whole hours; round up without changing the exact cooldown. */
export function campHoursLabel(wait){
  return 'До ночлега: '+(Number.isFinite(wait)?Math.ceil(Math.max(0,wait)):'—')+' ч.';
}
