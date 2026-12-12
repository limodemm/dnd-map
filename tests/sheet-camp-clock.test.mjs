import test from 'node:test';
import assert from 'node:assert/strict';
import {campAllowed,remainingCampHours,campCompletionHour} from '../src/sheet-rest-clock.mjs';
import * as M from '../src/sheet-model.mjs';
test('camp availability uses world time; exact boundary and first camp',()=>{
  const clock={completedHour:30,eventId:'a'};
  const a=now=>campAllowed({ready:true,clock,now});
  assert.equal(remainingCampHours(clock,38),8);
  assert.equal(a(45.999),false);assert.equal(a(46),true);assert.equal(a(100),true);
  assert.equal(campCompletionHour(46),54);
  assert.equal(campAllowed({ready:true,clock:null,now:0}),true);
  assert.equal(campAllowed({ready:false,clock:null,now:0}),false);
  assert.equal(campAllowed({ready:true,clock,now:46,pending:true}),false);
});
test('confirmed new long rest restores once, no old HP recovery, no zero-HP revival',()=>{
  const p=M.cleanProfile({name:'Test',maxHp:30,pools:[{id:'i',level:1,max:4}],resources:[{id:'r',name:'R',max:2,reset:'long'},{id:'manual',name:'M',max:2,reset:'manual'}]});
  const fresh=()=>{const s=M.cleanState(null,p);s.hp=5;s.exhaustion=2;s.tempHp=3;s.used.i=4;s.resourceUsed.r=2;s.resourceUsed.manual=2;return s;};
  const e={kind:'long',completedAt:100,gameHour:54,eligibleUids:'["p1"]',provisions:true};
  const s=fresh();
  assert.equal(M.applyRests(s,p,{long:100,short:0},[e],'p1'),true);
  assert.equal(s.hp,30);assert.equal(s.exhaustion,1);assert.equal(s.tempHp,0);assert.equal(s.used.i,0);assert.equal(s.resourceUsed.r,0);assert.equal(s.resourceUsed.manual,2);
  s.hp=7;s.used.i=1;
  assert.equal(M.applyRests(s,p,{long:100,short:0},[e],'p1'),false);assert.equal(s.hp,7);assert.equal(s.used.i,1);
  const excluded=fresh();M.applyRests(excluded,p,{long:100},[e],'p2');assert.equal(excluded.hp,5);assert.equal(excluded.used.i,4);
  const zero=fresh();zero.hp=0;M.applyRests(zero,p,{long:100},[e],'p1');assert.equal(zero.hp,0);assert.equal(zero.used.i,4);
  const old=fresh();M.applyRests(old,p,{long:99},[{kind:'long',completedAt:99}],'p1');assert.equal(old.hp,5);assert.equal(old.used.i,0);
  const noFood=fresh();M.applyRests(noFood,p,{long:100},[{...e,provisions:false}],'p1');assert.equal(noFood.exhaustion,2);
});
