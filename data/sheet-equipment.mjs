/* Selected reference equipment: D&D 5e Basic Rules (2014), Equipment.
   Prices in silver pieces; 1 gp = 10 sp, 1 cp = 0.1 sp.
   https://www.dndbeyond.com/sources/dnd/basic-rules-2014/equipment */
const entries=[
['dagger','Кинжал',1,20],['longsword','Длинный меч',3,150],['shortsword','Короткий меч',2,100],['rapier','Рапира',2,250],['quarterstaff','Боевой посох',4,2],['spear','Копьё',3,10],['handaxe','Ручной топор',2,50],['shortbow','Короткий лук',2,250],['longbow','Длинный лук',2,500],['light-crossbow','Лёгкий арбалет',5,250],['mace','Булава',4,50],['greatsword','Двуручный меч',6,500],['rations','Рацион на день',2,5],['rope-hemp','Пеньковая верёвка (50 фт.)',10,10],['rope-silk','Шёлковая верёвка (50 фт.)',5,100],['torch','Факел',1,.1],['waterskin-full','Бурдюк (полный)',5,2],['healing-potion','Зелье лечения',.5,500],['healer-kit','Набор лекаря',3,50],['spellbook','Книга заклинаний',3,500],['quiver','Колчан',1,10],['pouch','Мешочек',1,5],['tinderbox','Огниво',1,5],['tent','Палатка на двоих',20,20],['oil','Масло (фляга)',1,1],['lantern-hooded','Закрытый фонарь',2,50],['crowbar','Лом',5,20]
];
export const EQUIPMENT=Object.freeze(entries.filter(x=>x[0]!=='crowbar').map(([id,name,weightLb,priceSp])=>({id,name,weightLb,priceSp,qty:1,carried:true,source:'Basic Rules 2014 · Equipment',details:''})));
