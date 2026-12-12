/* Campaign item values must come from an existing sheet or an explicit GM input. */
const normalize=s=>String(s||'').trim().toLocaleLowerCase('ru').replace(/ё/g,'е');
export function replacementReference(item,state,profile){
  if(normalize(item?.name)!=='дымящийся плащ')return null;
  for(const list of [state?.inventory,profile?.inventory]){
    const matches=(list||[]).filter(i=>normalize(i.name)==='развевающийся плащ'&&i.id!==item.id&&Number.isFinite(i.weightLb)&&Number.isFinite(i.priceSp));
    if(matches.length===1)return {weightLb:matches[0].weightLb,priceSp:matches[0].priceSp};
  }
  return null;
}
export function parseItemNumber(value,max){
  const s=String(value).trim().replace(',','.');
  if(!s)return null;
  if(!/^\d+(?:\.\d+)?$/.test(s))throw Error('Введите неотрицательное число или оставьте поле пустым.');
  const n=Number(s);
  if(!Number.isFinite(n)||n>max)throw Error('Число вне допустимого диапазона.');
  return n;
}
