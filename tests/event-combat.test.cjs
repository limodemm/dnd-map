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
