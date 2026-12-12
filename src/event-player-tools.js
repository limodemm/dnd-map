/* Use the actual authorized map controls, never clone or grant their permissions. */
(function(){
  const style=document.createElement('style');
  style.textContent=`
    .dnd-player-event{flex-direction:column;gap:12px}
    .dnd-event-player-tools{display:flex;justify-content:center;gap:10px}
    .dnd-event-player-tools[hidden]{display:none!important}
    .dnd-event-player-tools button{width:44px;height:44px;padding:4px;box-sizing:border-box;border:1px solid #a68a5e;border-radius:6px;background:#30251b;box-shadow:0 3px 8px #0009;cursor:pointer}
    .dnd-event-player-tools button::before{content:'';display:block;width:100%;height:100%;background:var(--event-icon) center/contain no-repeat}
    .dnd-event-player-tools button[data-control="dnd-player-sheet-icon"]{--event-icon:url('assets/ui/v64/player-fantasy.svg')}
    .dnd-event-player-tools button[data-control="dnd-tactical-eye"]{--event-icon:url('assets/ui/v62/eye.svg')}
    body.dnd-sheet-open .dnd-player-event,body.dnd-tactical-open .dnd-player-event{display:none!important}
  `;
  document.head.append(style);
  const mounted=new Set();
  function refresh(root){
    const row=root.querySelector('.dnd-event-player-tools');
    if(!row||!root.classList.contains('dnd-player-event'))return;
    const auth=window.dndFirebase;
    const ids=auth?.ready&&!auth.isGameMaster&&auth.uid===auth.auth?.currentUser?.uid?
      ['dnd-player-sheet-icon','dnd-tactical-eye'].filter(id=>document.getElementById(id)?.isConnected):[];
    const key=ids.join(',');
    if(row.dataset.controls===key)return;
    row.dataset.controls=key;row.replaceChildren();
    for(const id of ids){
      const source=document.getElementById(id),button=document.createElement('button');
      button.type='button';button.dataset.control=id;
      const label=source.getAttribute('aria-label')||source.title;
      button.title=label;button.setAttribute('aria-label',label);
      button.addEventListener('click',()=>{
        const current=document.getElementById(id);
        if(current&&window.dndFirebase?.ready&&!window.dndFirebase?.isGameMaster)current.click();
      });
      row.append(button);
    }
    row.hidden=!ids.length;
  }
  window.mountEventPlayerTools=function(root,gm){
    root.classList.toggle('dnd-player-event',!gm);
    let row=root.querySelector('.dnd-event-player-tools');
    if(!row){row=document.createElement('div');row.className='dnd-event-player-tools';row.hidden=true;root.append(row);}
    if(gm){row.hidden=true;row.dataset.controls='';row.replaceChildren();mounted.delete(root);return;}
    mounted.add(root);refresh(root);
  };
  new MutationObserver(()=>{for(const root of mounted)refresh(root);}).observe(document.body,{childList:true,subtree:true});
})();
