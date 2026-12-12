import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {inlineTokens,lineTokens,serializeRich,spreadForOffset,ensureEditorSelection,quoteSelection,pageTurnPlan,bookColumnLayout,journalKeyboardOpen,minimumPaperHeight,bindPaperSwipe} from '../src/journal-book.mjs';
const require=createRequire(import.meta.url),M=require('../src/journal-model.js');
test('sessions are explicit; notes may only belong to existing sessions',()=>{
  const d=M.empty();M.add(d,'note','a',null,1);M.add(d,'session','s',null,2);M.add(d,'note','b',null,3,1);
  assert.equal(M.add(d,'note','bad',null,4,99),null);
  M.add(d,'note','keep',null,5,2);M.setCharacterNote(d,3,'NPC');
  M.renameSession(d,1,'Удаляемая');M.renameSession(d,2,'Остающаяся');
  assert.equal(M.deleteSession(d,1),true);
  assert.deepEqual(M.timeline(d).map(g=>[g.session,g.notes.map(n=>n.id)]),[[2,['keep']]]);
  assert.equal(M.sessionTitle(d,2),'Остающаяся');
  assert.equal(d.sessionTitles[1],undefined);
  assert.equal(M.characterNote(d,3),'NPC');
  assert.equal(M.deleteSession(d,1),false);
  assert.equal(M.deleteSession(d,2),true);
  assert.deepEqual(M.timeline(M.clean(d)),[]);assert.equal(M.add(d,'note','bad',null,4),null);
  assert.equal(M.add(d,'session','new',null,5).session,1);
});
test('legacy journal migration preserves implicit first session and NPC notes',()=>{
  const old={session:2,entries:[{id:'a',type:'note',session:1,body:'старое'},{id:'s',type:'session',session:2}],npcNotes:{'3':'секрет'}};
  const d=M.clean(old);assert.deepEqual(d.sessions,[1,2]);assert.equal(M.characterNote(d,3),'секрет');assert.equal(d.entries[0].body,'старое');
  assert.deepEqual(M.decode({revision:1,payload:M.encode(d)}).doc,d);
});
test('legacy and new formatting tokens, nesting, references and literal HTML',()=>{
  const tokens=inlineTokens('**жирный** *курсив* [u][b]оба[/b][/u] ~~зачёркнутый~~ [[npc:3]] <img>');
  assert.equal(tokens[0].tag,'strong');assert.equal(tokens[2].tag,'em');assert.equal(tokens[4].tag,'u');assert.equal(tokens[4].children[0].tag,'strong');
  assert.equal(tokens[6].tag,'s');assert.equal(tokens[8].ref,'[[npc:3]]');assert.equal(tokens[9].text,' <img>');
  assert.deepEqual(inlineTokens('\\*текст\\*'),[{text:'*текст*'}]);
  assert.deepEqual(lineTokens('## Глава\n- пункт\n> цитата\n1. строка').map(l=>l.kind),['h4','ul','blockquote','ol']);
});
test('serializer preserves rich inline marks and references, no raw HTML',()=>{
  const text=nodeValue=>({nodeType:3,nodeValue});
  const element=(tagName,childNodes=[],dataset={})=>({nodeType:1,tagName,childNodes,children:childNodes.filter(n=>n.nodeType===1),dataset,style:{}});
  const root=element('DIV',[element('P',[element('B',[text('жирный')]),text(' '),element('U',[text('линия')]),element('SPAN',[text('имя')],{journalRef:'[[npc:2]]'})]),element('P',[text('<script>')])]);
  assert.equal(serializeRich(root),'[b]жирный[/b] [u]линия[/u][[npc:2]]\n<scr'+'ipt\\>');
});
test('spread calculation selects the pair containing the requested page',()=>{
  assert.equal(spreadForOffset(0,300,2),0);assert.equal(spreadForOffset(300,300,2),0);assert.equal(spreadForOffset(600,300,2),1);assert.equal(spreadForOffset(300,300,1),1);
});

test('live caret is not reinstalled when the editor already owns selection',()=>{
  const text={},range={startContainer:text,endContainer:text};
  const editor={contains:n=>n===text,focus:()=>assert.fail('focus resets typing state'),ownerDocument:{}};
  editor.ownerDocument.activeElement=editor;
  const selection={rangeCount:1,getRangeAt:()=>range,removeAllRanges:()=>assert.fail('range reset'),addRange:()=>assert.fail('range reset')};
  ensureEditorSelection(editor,selection,range);
});
test('empty quote inserts guillemets with caret inside',()=>{
  const text={},pair={nodeValue:'«»'};let caret;
  const range={startContainer:text,endContainer:text,collapsed:true,insertNode:n=>assert.equal(n,pair),setStart:(n,i)=>{caret=[n,i]},collapse:v=>assert.equal(v,true)};
  const editor={contains:n=>n===text,ownerDocument:{createTextNode:v=>{assert.equal(v,'«»');return pair;}}};
  const selection={rangeCount:1,getRangeAt:()=>range,removeAllRanges:()=>{},addRange:r=>assert.equal(r,range)};
  assert.equal(quoteSelection(editor,selection),true);assert.deepEqual(caret,[pair,1]);
});

test('a forward leaf carries the old right and new left faces; backward reverses them',()=>{
  assert.deepEqual(pageTurnPlan(0,800,2,800),{forward:true,front:1,back:0,stationary:0});
  assert.deepEqual(pageTurnPlan(800,0,2,800),{forward:false,front:0,back:1,stationary:1});
  assert.deepEqual(pageTurnPlan(0,240,1,240),{forward:true,front:0,back:0,stationary:null});
  assert.equal(pageTurnPlan(0,1,2,800),null);
  assert.equal(pageTurnPlan(0,800,2,0),null);
  assert.equal(pageTurnPlan(0,800,3,800),null);
});

test('mobile book prioritizes one readable page and restores two on a wide tablet',()=>{
  assert.deepEqual(bookColumnLayout(450,false),{columns:2,gap:48});
  assert.deepEqual(bookColumnLayout(390,true),{columns:1,gap:24});
  assert.deepEqual(bookColumnLayout(550,true),{columns:1,gap:24});
  assert.deepEqual(bookColumnLayout(768,true),{columns:2,gap:36});
  assert.equal(journalKeyboardOpen(310,820,true),true);
  assert.equal(journalKeyboardOpen(530,820,true),true);
  assert.equal(journalKeyboardOpen(820,820,true),false);
  assert.equal(journalKeyboardOpen(310,820,false),false);
});

test('short landscape screens keep full-height paper independently of visible reader height',()=>{
  assert.equal(minimumPaperHeight(800,2),520);
  assert.equal(minimumPaperHeight(390,1),507);
  assert.equal(minimumPaperHeight(1024,2),666);
  assert.equal(minimumPaperHeight(0,2),0);
  assert.equal(minimumPaperHeight(800,3),0);
});

test('vertical paper swipe changes reader scrollTop without treating taps as swipes',()=>{
  const listeners={};let selection={isCollapsed:true};
  const reader={scrollHeight:520,clientHeight:150,scrollTop:0,ownerDocument:{getSelection:()=>selection},addEventListener:(name,fn)=>listeners[name]=fn};
  bindPaperSwipe(reader,()=>true);
  const event=(x,y,time,extra={})=>({target:{closest:()=>null},touches:[{identifier:1,clientX:x,clientY:y}],timeStamp:time,cancelable:true,preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra});
  listeners.touchstart(event(50,130,0));
  const move=event(52,30,40);listeners.touchmove(move);
  assert.equal(move.prevented,true);assert.equal(reader.scrollTop,100);
  listeners.touchend(event(52,30,50));
  const click=event(52,30,55);listeners.click(click);assert.equal(click.stopped,true);
  listeners.touchstart(event(50,30,100));
  const down=event(51,80,140);listeners.touchmove(down);assert.equal(reader.scrollTop,50);
  listeners.touchend(event(51,80,150));
  listeners.touchstart(event(50,60,200));
  const tap=event(51,61,210);listeners.touchmove(tap);assert.equal(tap.prevented,undefined);
  listeners.touchend(tap);listeners.click(tap);assert.equal(tap.prevented,undefined);
  listeners.touchstart(event(50,60,300));
  const horizontal=event(80,61,320);listeners.touchmove(horizontal);assert.equal(horizontal.prevented,undefined);
  selection={isCollapsed:false};listeners.touchstart(event(50,100,400));
  const select=event(50,20,430);listeners.touchmove(select);assert.equal(select.prevented,undefined);
});
