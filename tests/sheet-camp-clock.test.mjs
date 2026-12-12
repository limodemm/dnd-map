import test from 'node:test';
import assert from 'node:assert/strict';
import {campAllowed,remainingCampHours,campCompletionHour,campControlState,elapsedWorldTime,campWaitLabel,campClockDiagnostic,campHoursLabel} from '../src/sheet-rest-clock.mjs';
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
  const e={kind:'long',completedAt:100,gameHour:54,eligibleUids:'["p1"]'};
  const s=fresh();
  assert.equal(M.applyRests(s,p,{long:100,short:0},[e],'p1'),true);
  assert.equal(s.hp,30);assert.equal(s.exhaustion,2);assert.equal(s.tempHp,0);assert.equal(s.used.i,0);assert.equal(s.resourceUsed.r,0);assert.equal(s.resourceUsed.manual,2);
  s.hp=7;s.used.i=1;
  assert.equal(M.applyRests(s,p,{long:100,short:0},[e],'p1'),false);assert.equal(s.hp,7);assert.equal(s.used.i,1);
  const excluded=fresh();M.applyRests(excluded,p,{long:100},[e],'p2');assert.equal(excluded.hp,5);assert.equal(excluded.used.i,4);
  const zero=fresh();zero.hp=0;M.applyRests(zero,p,{long:100},[e],'p1');assert.equal(zero.hp,0);assert.equal(zero.used.i,4);
  const old=fresh();M.applyRests(old,p,{long:99},[{kind:'long',completedAt:99}],'p1');assert.equal(old.hp,5);assert.equal(old.used.i,0);
  const legacyFood=fresh();M.applyRests(legacyFood,p,{long:100},[{...e,provisions:true}],'p1');assert.equal(legacyFood.exhaustion,2);
});

test('required camp is dark and disabled until the exact cooldown expires',()=>{
  const base={ready:true,clock:{completedHour:30},paused:true,campRequired:true};
  assert.deepEqual(campControlState({...base,now:38}),{wait:8,disabled:true,active:false});
  assert.deepEqual(campControlState({...base,now:46}),{wait:0,disabled:false,active:true});
  assert.equal(campControlState({...base,now:46,confirmationOpen:true}).active,false);
  assert.equal(campControlState({...base,now:46,pending:true}).disabled,true);
  assert.equal(campControlState({...base,now:46,ready:false}).active,false);
  assert.equal(campControlState({...base,now:46,paused:false}).active,false);
  assert.equal(campControlState({...base,now:46,campRequired:false}).disabled,false);
  assert.equal(campControlState({...base,now:46,campRequired:false}).active,false);
});
test('time skip reaches exactly the same boundary checked by Firebase',()=>{
  const clock={completedHour:30.123456789};
  const now=38.11234567;
  const wait=remainingCampHours(clock,now);
  const next=elapsedWorldTime(now,wait,clock,true);
  assert.equal(next,clock.completedHour+16);
  assert.equal(campAllowed({ready:true,clock,now:next}),true);
  assert.equal(elapsedWorldTime(now,8,null),now+8);
  assert.equal(elapsedWorldTime(now,0,null),null);
  assert.equal(elapsedWorldTime(now,721,null),null);
  assert.equal(campWaitLabel(8.5),'8 ч. 30 мин.');
});

test('clock diagnostics distinguishes permission failure from waiting even after large skips',()=>{
  const base={ready:false,error:'permission',clock:null,now:1000,paused:true,campRequired:true};
  assert.equal(campClockDiagnostic(base).reason,'permission');
  assert.match(campClockDiagnostic(base).message,/V64.15.1/);
  assert.equal(campControlState(base).disabled,true);
  const ready={...base,ready:true,error:null,clock:{completedHour:1000}};
  assert.equal(campClockDiagnostic({...ready,now:1008}).reason,'cooldown');
  assert.equal(campClockDiagnostic({...ready,now:1016}).reason,'available');
  assert.equal(campClockDiagnostic({...ready,now:1016,pending:true}).reason,'event');
  assert.equal(campClockDiagnostic({...ready,now:1016,confirmationOpen:true}).reason,'confirmation');
  assert.equal(campControlState({...ready,now:1016}).disabled,false);
});

test('camp clock label shows hours only, rounded up until available',()=>{
  assert.equal(campHoursLabel(7.2),'До ночлега: 8 ч.');
  assert.equal(campHoursLabel(0.01),'До ночлега: 1 ч.');
  assert.equal(campHoursLabel(0),'До ночлега: 0 ч.');
  assert.equal(campHoursLabel(Infinity),'До ночлега: — ч.');
});
