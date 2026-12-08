/* Temporary self-UID display. No tokens, credentials or other accounts.
   Remove this script and the single auth callback hook when no longer needed. */
(function(){
  'use strict';
  const panel=document.createElement('div');
  panel.id='dnd-temporary-uid';
  panel.hidden=true;
  panel.style.cssText='position:absolute;left:8px;bottom:8px;z-index:2100;max-width:calc(100% - 16px);box-sizing:border-box;padding:4px 6px;display:none;align-items:center;gap:5px;border:1px solid #78644f;border-radius:4px;background:#211e1a;color:#d4c6a9;font:11px system-ui,sans-serif;';
  const label=document.createElement('span');label.textContent='UID';
  const field=document.createElement('input');field.type='text';field.readOnly=true;
  field.setAttribute('aria-label','Ваш UID Firebase');
  field.style.cssText='min-width:0;width:29ch;max-width:45vw;color:inherit;background:transparent;border:0;padding:2px;font:10px monospace;user-select:all;-webkit-user-select:all;';
  const copy=document.createElement('button');copy.type='button';copy.textContent='Копировать';
  copy.style.cssText='background:#382f25;color:inherit;border:1px solid #78644f;border-radius:3px;padding:4px 6px;font:inherit;white-space:nowrap;cursor:pointer;';
  panel.append(label,field,copy);document.body.append(panel);
  let current=null,timer=0;
  window.dndTemporaryUid=function(value){
    current=typeof value==='string'&&value?value:null;
    field.value=current||'';panel.hidden=!current;panel.style.display=current?'flex':'none';
    clearTimeout(timer);copy.textContent='Копировать';
  };
  copy.addEventListener('click',async()=>{
    if(!current)return;
    const value=current;let ok=false;
    try{if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(value);ok=true;}}catch(e){}
    if(current!==value)return;
    if(!ok){field.focus();field.select();field.setSelectionRange(0,value.length);try{ok=document.execCommand('copy');}catch(e){}}
    copy.textContent=ok?'Скопировано':'Выделено';
    clearTimeout(timer);timer=setTimeout(()=>{copy.textContent='Копировать';},2000);
  });
})();
