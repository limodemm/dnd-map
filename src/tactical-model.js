/* Pure tactical board model. Coordinates are zero-based grid cells. */
(function(root){
  'use strict';
  const COLS=22, ROWS=16, HEROES=['Анмор','Рэйн','Вениамин'];
  const TYPES=['wall','red','yellow','green'];
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  function snap(type,x,y){
    const size=type==='wall'?6:1;
    return {x:clamp(Math.round(Number.isFinite(x)?x:0),0,COLS-size),
      y:clamp(Math.round(Number.isFinite(y)?y:0),0,ROWS-size)};
  }
  function clean(items){
    const result=[], ids=new Set(), heroes=new Set();
    if(!Array.isArray(items))return result;
    for(const i of items.slice(0,1000)){
      if(!i||!TYPES.includes(i.type)||typeof i.id!=='string'||!i.id||ids.has(i.id))continue;
      if(i.type==='green'&&(!HEROES.includes(i.name)||heroes.has(i.name)))continue;
      const name=i.type==='wall'?'':String(i.name??'').slice(0,40);
      result.push({id:i.id,type:i.type,name,...snap(i.type,i.x,i.y)});
      ids.add(i.id);if(i.type==='green')heroes.add(name);
    }
    return result;
  }
  function add(items,type,x,y,name,id){
    if(!TYPES.includes(type)||items.length>=1000||items.some(i=>i.id===id))return null;
    if(type==='green'&&(!HEROES.includes(name)||items.some(i=>i.type==='green'&&i.name===name)))return null;
    const item={id,type,name:type==='wall'?'':String(name??'').slice(0,40),...snap(type,x,y)};
    items.push(item);return item;
  }
  // d8 starts at north-east, then proceeds clockwise.
  const DIRECTIONS=Object.freeze([
    [1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1]
  ].map(Object.freeze));
  function step(item,direction){
    if(!item||item.type==='wall'||!TYPES.includes(item.type)||
       !Number.isInteger(direction)||direction<1||direction>8)return null;
    const [dx,dy]=DIRECTIONS[direction-1];
    const x=item.x+dx,y=item.y+dy;
    if(x<0||x>=COLS||y<0||y>=ROWS)return null;
    return {x,y};
  }
  const api={COLS,ROWS,HEROES,snap,clean,add,DIRECTIONS,step};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.DndTacticalModel=api;
})(typeof globalThis!=='undefined'?globalThis:this);
