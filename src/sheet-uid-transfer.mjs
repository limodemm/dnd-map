import {uidValid,decode} from './sheet-model.mjs?v=64.4.1';
// Preserve exact serialized payloads, including current rest ledger and inventory.
export function planUidTransfer({from,to,profile,state,destinationProfile,destinationState,token}){
  if(!uidValid(from)||!uidValid(to)||from===to||!uidValid(token))throw Error('Укажи другой корректный UID.');
  if(destinationProfile!==null||destinationState!==null)throw Error('Новый UID уже занят листом или состоянием. Перезапись запрещена.');
  const p=decode(profile);
  if(!p||!p.value.name)throw Error('Исходный лист не найден или повреждён.');
  if(state!==null&&!decode(state,p.value))throw Error('Исходное состояние повреждено.');
  const updates={
    ['profiles/'+from]:null,
    ['profiles/'+to]:{revision:1,payload:profile.payload},
    ['uidTransfers/'+from]:{to,token,profileRevision:profile.revision,stateRevision:state?.revision||0}
  };
  if(state!==null){updates['states/'+from]=null;updates['states/'+to]={revision:1,payload:state.payload};}
  return updates;
}
