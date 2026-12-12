import test from 'node:test';
import assert from 'node:assert/strict';
import {makeNpcMatcher,mentionedNpcSlots,autoNpcRanges,mentionAtPoint,mentionAtCaret} from '../src/journal-mentions.mjs';
const match=makeNpcMatcher([{slot:1,name:'Арвар'},{slot:2,name:'Кройл'},{slot:3,name:'Ар'},{slot:4,name:'А.н'}]);
test('case-insensitive substring matching without word boundaries; longest wins',()=>{
  assert.deepEqual(match('УАрвара и кройлом, А.н!').map(x=>[x.slot,x.text]),[[1,'Арвар'],[2,'кройл'],[4,'А.н']]);
  assert.deepEqual(match('АРВАРАРВАР').map(x=>x.slot),[1,1]);
  assert.equal(makeNpcMatcher([{slot:1,name:'Арвар'},{slot:2,name:'арвар'}])('Арвар').length,0);
  assert.deepEqual(makeNpcMatcher([])('Арвар'),[]);
});
test('backlinks include rich text names and existing explicit links, not image IDs',()=>{
  assert.deepEqual([...mentionedNpcSlots('[b]Ар[/b]вара и [[npc:12]] [[image:Кройл]]\nКройлом',match)],[1,12,2]);
  assert.deepEqual([...mentionedNpcSlots('Арв\nар',match)],[3]);
  assert.deepEqual([...mentionedNpcSlots('[[image:Arvar]]',match)],[]);
});
test('DOM ranges join adjacent formatted text but never bridge a reference or paragraph',()=>{
  const text=nodeValue=>({nodeType:3,nodeValue});
  const el=(tagName,childNodes=[],attrs={})=>({nodeType:1,tagName,childNodes,hasAttribute:k=>k in attrs,getAttribute:k=>attrs[k]??null});
  const first=text('УАр'),last=text('вара'),manual=el('SPAN',[text('Арвар')],{'data-journal-ref':'[[npc:12]]','contenteditable':'false'});
  const root=el('DIV',[el('P',[first,el('B',[last]),manual,text('Кройлом')]),el('P',[text('Ар')]),el('P',[text('вар')])]);
  root.ownerDocument={createRange:()=>({setStart(n,i){this.start=[n,i]},setEnd(n,i){this.end=[n,i]},getClientRects(){return [{left:0,right:10,top:0,bottom:10,width:10,height:10}]},comparePoint(){return 0;}})};
  const hits=autoNpcRanges(root,match);
  // Both separate paragraphs contain the short name Ар, but cannot form Арвар across the break.
  assert.deepEqual(hits.map(h=>h.slot),[1,2,3,3]);
  assert.deepEqual(hits[0].range.start,[first,1]);assert.deepEqual(hits[0].range.end,[last,3]);
  assert.equal(mentionAtPoint(hits,5,5),1);assert.equal(mentionAtPoint(hits,30,30),null);
  assert.equal(mentionAtCaret(hits,first,1),1);
});
