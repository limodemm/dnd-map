/* Confirmed rest ledger: independent of the currently open sheet or map route.
   Masters recover all assigned sheets; owners can recover their own on reconnect.
   Transactions recompute from the latest state, so duplicate listeners are safe. */
import {ref,onValue,runTransaction} from 'https://www.gstatic.com/firebasejs/13.2.0/firebase-database.js';
import * as M from './sheet-model.mjs?v=64.15.1';
let epoch=0,stops=[],latest={long:0,short:0},history=[],profiles={},connected=false,eventsReady=false,failed=false,notify=()=>{},timer=null,running=new Set(),again=false;
export const restSnapshot=()=>({...latest});
export const restSyncStatus=()=>failed?'Автовосстановление недоступно · проверь правила или соединение':'';
export function stopRestSync(){
  epoch++;for(const stop of stops)stop();stops=[];clearTimeout(timer);timer=null;
  latest={long:0,short:0};history=[];profiles={};connected=false;eventsReady=false;failed=false;running=new Set();again=false;notify=()=>{};
}
export function startRestSync(context,onStatus){
  stopRestSync();notify=onStatus;
  const e=epoch,uid=context.uid,master=context.isGameMaster===true,db=context.database;
  const current=()=>e===epoch&&window.dndFirebase?.ready&&window.dndFirebase.uid===uid&&window.dndFirebase.auth.currentUser?.uid===uid;
  function retry(){
    if(!current()||!connected||timer)return;
    timer=setTimeout(()=>{timer=null;void process();},5000);
  }
  async function process(){
    if(!current()||!connected||!eventsReady||(!latest.long&&!latest.short))return;
    if(running.size){again=true;return;}
    const batch={...latest},events=history,records=Object.entries(profiles);
    let errors=0;
    await Promise.all(records.map(async ([id,record])=>{
      if(!M.uidValid(id)||(!master&&id!==uid))return;
      const decoded=M.decode(record);if(!decoded)return;
      const p=decoded.value;
      if(Math.max(batch.long,batch.short)<=p.restSince)return;
      running.add(id);
      try{
        await runTransaction(ref(db,'characterSheetsV1/states/'+id),raw=>{
          if(!current()||!connected)return;
          const state=M.decode(raw,p);
          if(raw!==null&&!state)throw Error('Invalid character state');
          const next=M.cleanState(state?.value,p);
          if(!M.applyRests(next,p,batch,events,id))return;
          return {revision:(state?.revision||0)+1,payload:JSON.stringify(next)};
        },{applyLocally:false});
      }catch(error){errors++;console.warn('Character rest sync failed',error);}
      finally{if(current())running.delete(id);}
    }));
    if(!current())return;
    failed=errors>0;notify();
    if(errors)retry();
    if(again){again=false;void process();}
  }
  const listenError=()=>{if(current()){failed=true;notify();}};
  stops.push(onValue(ref(db,'.info/connected'),s=>{if(!current())return;connected=s.val()===true;if(connected)void process();}));
  stops.push(onValue(ref(db,'characterSheetsV1/restEvents'),s=>{
    if(!current())return;
    latest=M.latestRests(s.val());history=M.restHistory(s.val());eventsReady=true;failed=false;notify();void process();
  },listenError));
  stops.push(onValue(ref(db,master?'characterSheetsV1/profiles':'characterSheetsV1/profiles/'+uid),s=>{
    if(!current())return;profiles=master?s.val()||{}:{[uid]:s.val()};void process();
  },listenError));
}
