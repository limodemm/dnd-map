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
