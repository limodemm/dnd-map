import assert from 'node:assert/strict';
import {slotId,mediaId,validImage,publicCharacter,draftCharacter,storedCharacter,legacyCharacterText,clearLegacyCharacter,nameplateName,imageMeta,readCharacters,readImages,parseReference} from '../src/codex-model.mjs';
assert.equal(slotId(100),'100');assert.equal(slotId(101),null);assert.equal(slotId(0),null);
assert.equal(mediaId('bad/path'),null);assert.equal(mediaId('a-1'),'a-1');
assert.equal(validImage('data:image/webp;base64,AAAA'),true);assert.equal(validImage('data:image/svg+xml;base64,AAAA'),false);
const d=draftCharacter({name:' NPC ',secret:'secret',portrait:'abc',revision:1});assert.equal(d.name,'NPC');assert.equal(Object.hasOwn(d,'secret'),false);assert.equal(Object.hasOwn(d,'description'),false);
assert.equal(Object.hasOwn(publicCharacter(d),'secret'),false);
assert.deepEqual(Object.keys(readCharacters({'1':d,'101':d,'2':{name:'',revision:1}})),['1']);
assert.equal(imageMeta({name:'x',width:1201,height:10}),null);
assert.deepEqual(Object.keys(readImages({a:{name:'x',width:50,height:50},'x/y':{name:'y',width:10,height:10}})),['a']);
assert.deepEqual(parseReference('[[npc:100]]'),{type:'npc',id:'100'});assert.equal(parseReference('[[npc:101]]'),null);
assert.deepEqual(parseReference('[[image:a-1]]'),{type:'image',id:'a-1'});assert.equal(parseReference('[[image:a/b]]'),null);

import {characterTransaction,readDrafts} from '../src/codex-model.mjs';
import {test} from 'node:test';
test('draft list is distinct and contains no master secret',()=>{
  const drafts=readDrafts({'1':{name:'Draft',secret:'hidden',revision:2},'2':{name:'',revision:1},'101':{name:'invalid',revision:1}});
  assert.deepEqual(Object.keys(drafts),['1','2']);
  assert.equal(Object.hasOwn(drafts['1'],'secret'),false);
});
test('transaction holds subscription until completion and rejects real conflicts',async()=>{
  let server={name:'NPC',revision:3},cached=null,active=false;
  const subscribe=ok=>{active=true;cached=server;queueMicrotask(ok);return ()=>{active=false;cached=null;};};
  const transact=async fn=>{assert.equal(active,true);const next=fn(cached);if(next===undefined)return {committed:false};server=next;return {committed:true,snapshot:{val:()=>server}};};
  const run=expected=>characterTransaction({subscribe,transact,expected,canWrite:()=>true,next:()=>({name:'Edited',revision:expected+1})});
  assert.equal((await run(3)).committed,true);assert.equal(server.revision,4);assert.equal(active,false);
  assert.equal((await run(3)).committed,false);assert.equal(server.revision,4);assert.equal(active,false);
  const closed=await characterTransaction({subscribe,transact,expected:4,canWrite:()=>false,next:()=>null});
  assert.equal(closed.committed,false);assert.equal(server.revision,4);assert.equal(active,false);
});
test('transaction does not skip revision check on server retry',async()=>{
  let stopped=false;
  const r=await characterTransaction({subscribe:ok=>{queueMicrotask(ok);return()=>{stopped=true;}},expected:1,canWrite:()=>true,next:()=>({revision:2}),transact:async fn=>{assert.deepEqual(fn({revision:1}),{revision:2});assert.equal(fn({revision:2}),undefined);return {committed:false};}});
  assert.equal(r.committed,false);assert.equal(stopped,true);
});

test('nameplate is only the first word, and legacy character text is removed',()=>{
  assert.equal(nameplateName('  Марта Верн  '),'Марта');
  assert.equal(nameplateName('Марк\tСолт'),'Марк');
  assert.equal(nameplateName(''),'');
  const old={name:'Марта Верн',role:'Травница',location:'Лагерь',portrait:'abc',description:'old public',secret:'old private',revision:4};
  assert.equal(legacyCharacterText(old,true),true);
  assert.deepEqual(clearLegacyCharacter(old,true),{...old,description:'',secret:'',revision:5});
  assert.equal(clearLegacyCharacter({...old,description:'',secret:''},true),undefined);
  assert.equal(storedCharacter(old,true).secret,'');
  assert.equal(storedCharacter(old).description,'');
  assert.equal(Object.hasOwn(storedCharacter(old),'secret'),false);
  assert.equal(Object.hasOwn(publicCharacter(old),'description'),false);
  assert.equal(old.secret,'old private');
});

import {orderedCharacterSlots} from '../src/codex-model.mjs';
test('gallery: published names first, named drafts second, empty slots last',()=>{
  const published={8:{name:'Марта Верн'},44:{name:'Арвар'},3:{name:'Кройл'},71:{name:'Марк Солт'}};
  const drafts={1:{name:'Бартич'},9:{name:'Элиас Вэль'},22:{name:'Алексей'},2:{name:'   '},8:{name:'Аарон'}};
  const old=JSON.stringify({published,drafts});
  const order=orderedCharacterSlots(published,drafts);
  assert.deepEqual(order.slice(0,7),[44,3,71,8,22,1,9]);
  assert.deepEqual(order.slice(7,11),[2,4,5,6]);
  assert.equal(order.length,100);
  assert.equal(new Set(order).size,100);
  assert.equal(JSON.stringify({published,drafts}),old);
  // Players receive only public data; private draft names cannot affect their order.
  assert.deepEqual(orderedCharacterSlots(published).slice(0,8),[44,3,71,8,1,2,4,5]);
});
test('gallery: Russian collation, full-name ties and publication transitions',()=>{
  const published={6:{name:'Яков'},2:{name:'Егор'},10:{name:'Анна Ярова'},15:{name:'анна Белова'},18:{name:'Ёлка'}};
  const drafts={1:{name:'Адам'},9:{name:'Анна Белова'},7:{name:'   '},12:{name:'Анна Белова'}};
  assert.deepEqual(orderedCharacterSlots(published,drafts).slice(0,8),[15,10,2,18,6,1,9,12]);
  published[1]=drafts[1];
  assert.deepEqual(orderedCharacterSlots(published,drafts).slice(0,8),[1,15,10,2,18,6,9,12]);
  delete published[1];
  assert.deepEqual(orderedCharacterSlots(published,drafts).slice(0,8),[15,10,2,18,6,1,9,12]);
});
