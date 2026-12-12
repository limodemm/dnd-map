/* 2014 DMG p. 135: indicative market value, not a fixed sale price.
   Retain original exact item prices and all saved inventory data. */
const values={
  'обычный':[50,100],'необычный':[101,500],'редкий':[501,5000],
  'очень редкий':[5001,50000],'легендарный':[50001,null]
};
const normalize=s=>String(s||'').trim().toLocaleLowerCase('ru').replace(/ё/g,'е');
const rarityOf=i=>normalize(i?.details?.match(/Редкость:\s*([^·;]+)/i)?.[1]);
const general=new Set(['PHB','DMG','MM','XGE','TCE','FTD','BMT','BGG','MTF','VGM','SCAG']);
export function campaignCatalog(items,includeSettings=false){
  return items.filter(i=>includeSettings||general.has(i.source?.match(/\(([A-Z]+)(?:,\s*\d+)?\)/)?.[1]));
}
export function magicValue(item,catalog=[]){
  let rarity=rarityOf(item),reference=item;
  if(!rarity){
    const name=normalize(item?.name);
    const lookup=name==='дымящийся плащ'?'развевающийся плащ':name;
    const matches=catalog.filter(i=>normalize(i.name)===lookup&&rarityOf(i));
    if(matches.length&&new Set(matches.map(rarityOf)).size===1){reference=matches[0];rarity=rarityOf(reference);}
  }
  if(!rarity)return null;
  if(rarity==='артефакт')return {label:'Бесценный артефакт',minGp:null,maxGp:null};
  if(rarity==='зависит от разновидности')return {label:'Цена зависит от разновидности',minGp:null,maxGp:null};
  if(rarity==='не указана')return {label:'Цена определяется мастером',minGp:null,maxGp:null};
  if(!Object.hasOwn(values,rarity))return null;
  // Potions and spell scrolls are explicitly recognized consumables.
  // Other expendable items require a GM valuation if their type is unclear.
  const half=/^(зелье|зелья|свиток)\s/i.test(reference.name)||/^(potion|potions|spell scroll)\b/i.test(reference.searchAlias||'')||normalize(reference.name)==='таинственный ключ';
  const [lo,hi]=values[rarity],minGp=lo/(half?2:1),maxGp=hi===null?null:hi/(half?2:1);
  const fmt=n=>n.toLocaleString('ru-RU');
  return {minGp,maxGp,label:'Ориентир: '+fmt(minGp)+(maxGp===null?'+':'–'+fmt(maxGp))+' зм'+(half?' (расходуемый)':'')};
}
