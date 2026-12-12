import test from 'node:test';
import assert from 'node:assert/strict';
import {validateMarkers,unpackTransfer,targetCompatible} from '../src/personal-data-transfer.mjs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),M=require('../src/journal-model.js');
const mark={id:1,lat:1,lng:2,type:'camp',title:'Лагерь',description:'Запись'};
test('private handoff preserves NPC notes and personal markers',()=>{
  const doc=M.empty();M.setCharacterNote(doc,3,'Тайная заметка');M.add(doc,'note','a',0,1);
  const grant={from:'old',expiresAt:100,journal:M.encode(doc),markers:JSON.stringify({'1':mark})};
  const parsed=unpackTransfer(grant,'old',99,M);
  assert.equal(M.characterNote(M.decode({revision:1,payload:parsed.journal}).doc,3),'Тайная заметка');
  assert.deepEqual(parsed.markers,{'1':mark});
  assert.throws(()=>unpackTransfer(grant,'other',99,M));
  assert.throws(()=>unpackTransfer(grant,'old',100,M));
});
test('existing different data cannot be silently replaced and identical retry works',()=>{
  assert.equal(targetCompatible('journal',{revision:2,payload:'x'},'y'),false);
  assert.equal(targetCompatible('journal',{revision:2,payload:'x'},'x'),true);
  assert.equal(targetCompatible('markers',{'1':{...mark}}, {'1':mark}),true);
  assert.equal(targetCompatible('markers',{'1':{...mark,title:'other'}},{'1':mark}),false);
  assert.throws(()=>validateMarkers({'2':mark}));
  assert.equal(validateMarkers(null),null);
});

test('quest marker is included in handoff',()=>assert.deepEqual(validateMarkers({'1':{...mark,type:'quest'}}),{'1':{...mark,type:'quest'}}));
