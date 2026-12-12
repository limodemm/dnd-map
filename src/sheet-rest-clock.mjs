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
