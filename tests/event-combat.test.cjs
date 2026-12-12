const test=require('node:test');
const assert=require('node:assert/strict');
const {ordered,restore,matchHero,parseNumber}=require('../src/event-combat.js');
test('initiative descending; zero and negatives before missing; ties stable',()=>{
  const rows=[{order:0,initiative:null},{order:1,initiative:-2},{order:2,initiative:0},{order:3,initiative:20},{order:4,initiative:20},{order:5,initiative:null}];
  assert.deepEqual(ordered(rows).map(x=>x.order),[3,4,2,1,0,5]);
  assert.equal(rows[0].order,0);
});
test('new event cannot inherit previous battle',()=>{
  assert.deepEqual(restore({id:'old',enemies:[{id:1,name:'Волк',max:9,hp:3}]},'new').enemies,[]);
});
test('restore validates HP and preserves zero, names and initiative',()=>{
  const s=restore({id:'a',initiatives:{'Рэйн':0,'Анмор':-2},enemies:[{id:1,name:'Волк',max:9,hp:0,initiative:-3},{id:2,name:'Бандит',max:5,hp:6}]},'a');
  assert.equal(s.enemies.length,1);assert.equal(s.enemies[0].hp,0);assert.equal(s.initiatives['Рэйн'],0);assert.equal(s.next,2);
});
test('hero matching and integer input',()=>{
  assert.equal(matchHero('Рэйн (колдун)','Рэйн'),true);assert.equal(matchHero('Анмор','Анмор'),true);
  assert.equal(matchHero('Анморец','Анмор'),false);
  assert.equal(parseNumber('',-999,999),null);assert.equal(parseNumber('0',-999,999),0);assert.equal(parseNumber('1.5',-999,999),null);
});

const {advance,canStart,removeEnemy}=require('../src/event-combat.js');
function battle(){
  const s=restore(null,'event');
  s.initiatives={'Рэйн':18,'Вениамин':10,'Анмор':0};
  s.enemies=[{id:1,name:'Волк',hp:5,max:5,initiative:15,ac:13},{id:2,name:'Бандит',hp:0,max:10,initiative:20,ac:12}];
  return s;
}
test('all heroes must have initiative before starting; zero is valid',()=>{
  const s=battle();delete s.initiatives['Анмор'];
  assert.equal(canStart(s),false);assert.equal(advance(s),false);
  s.initiatives['Анмор']=0;assert.equal(canStart(s),true);
});
test('round order skips defeated enemies, wraps, and keeps zero initiative',()=>{
  const s=battle();
  const turns=[];
  for(let i=0;i<5;i++){assert.equal(advance(s),true);turns.push([s.round,s.current]);}
  assert.deepEqual(turns,[[1,'hero:Рэйн'],[1,'enemy:1'],[1,'hero:Вениамин'],[1,'hero:Анмор'],[2,'hero:Рэйн']]);
});
test('removing active enemy advances, not repeating completed turns',()=>{
  const s=battle();advance(s);advance(s);
  removeEnemy(s,1);assert.equal(s.current,'hero:Вениамин');assert.equal(s.round,1);
  advance(s);advance(s);assert.equal(s.round,2);assert.equal(s.current,'hero:Рэйн');
});
test('initiative edits during combat do not repeat already completed turns',()=>{
  const s=battle();advance(s);advance(s);s.initiatives['Рэйн']=-5;
  advance(s);assert.equal(s.current,'hero:Вениамин');
  advance(s);assert.equal(s.current,'hero:Анмор');
  advance(s);assert.equal(s.round,2);assert.equal(s.current,'enemy:1');
});
test('restore AC, round, active turn and completed turns; old saves still work',()=>{
  const s=battle();advance(s);advance(s);
  const loaded=restore(JSON.parse(JSON.stringify(s)),'event');
  assert.equal(loaded.enemies[0].ac,13);assert.equal(loaded.round,1);
  assert.equal(loaded.current,'enemy:1');assert.deepEqual(loaded.done,['hero:Рэйн']);
  advance(loaded);assert.equal(loaded.current,'hero:Вениамин');
  const old=restore({id:'event',enemies:[{id:1,name:'Волк',max:5,hp:3}]},'event');
  assert.equal(old.round,0);assert.equal(old.enemies[0].ac,null);
});

const {assignHeroes,editRecord}=require('../src/event-combat.js');
test('third remaining sheet links to Anmor only when two names uniquely match',()=>{
  const roster=[{uid:'a',p:{name:'Рэйн'}},{uid:'b',p:{name:'Вениамин'}},{uid:'c',p:{name:'Другое полное имя'}}];
  assert.equal(assignHeroes(roster)['Анмор'].uid,'c');
  assert.equal(assignHeroes(roster)['Анмор'].inferred,true);
  assert.equal(assignHeroes([...roster,{uid:'d',p:{name:'Другой'}}])['Анмор'],undefined);
  assert.equal(assignHeroes(roster,{'Анмор':'c'})['Анмор'].inferred,undefined);
  assert.equal(matchHero('Лорд Анмор — воин','Анмор'),true);
  assert.equal(matchHero('Anmor','Анмор'),true);
});
test('hero HP and AC updates preserve other data and reject stale revisions',async()=>{
  const M=await import('../src/sheet-model.mjs');
  const p=M.cleanProfile({name:'Анмор',maxHp:30,ac:17,gold:9});
  const profile={revision:2,payload:JSON.stringify({...p,custom:'keep'})};
  const ac=editRecord(M,profile,2,'ac',19,p,null,'uid');
  assert.equal(ac.revision,3);assert.equal(JSON.parse(ac.payload).ac,19);
  assert.equal(JSON.parse(ac.payload).custom,'keep');
  const raw={revision:3,payload:JSON.stringify({...M.cleanState(null,p),hp:20,tempHp:4,gold:7})};
  const hp=editRecord(M,raw,3,'hp',0,p,null,'uid');
  assert.equal(hp.revision,4);assert.equal(JSON.parse(hp.payload).hp,0);
  assert.equal(JSON.parse(hp.payload).tempHp,4);assert.equal(JSON.parse(hp.payload).gold,7);
  assert.equal(editRecord(M,raw,2,'hp',10,p,null,'uid'),undefined);
  assert.equal(editRecord(M,raw,3,'hp',31,p,null,'uid'),undefined);
});
