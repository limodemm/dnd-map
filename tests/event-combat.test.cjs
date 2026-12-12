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
