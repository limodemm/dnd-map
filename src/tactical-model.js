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
  function occupied(items,x,y,exceptId){
    return items.some(i=>i.type!=='wall'&&i.id!==exceptId&&i.x===x&&i.y===y);
  }
  // Old saves may contain stacked tokens. Preserve each in the nearest free
  // cell (row-major tie break), rather than silently deleting a character.
  function nearestFree(items,x,y){
    let best=null,dist=Infinity;
    for(let cy=0;cy<ROWS;cy++)for(let cx=0;cx<COLS;cx++){
      const d=(cx-x)**2+(cy-y)**2;
      if(d<dist&&!occupied(items,cx,cy)){best={x:cx,y:cy};dist=d;}
    }
    return best;
  }
  function clean(items){
    const result=[], ids=new Set(), heroes=new Set();
    if(!Array.isArray(items))return result;
    for(const i of items.slice(0,1000)){
      if(!i||!TYPES.includes(i.type)||typeof i.id!=='string'||!i.id||ids.has(i.id))continue;
      if(i.type==='green'&&(!HEROES.includes(i.name)||heroes.has(i.name)))continue;
      const name=i.type==='wall'?'':String(i.name??'').slice(0,40);
      let pos=snap(i.type,i.x,i.y);
      if(i.type!=='wall'&&occupied(result,pos.x,pos.y)){
        pos=nearestFree(result,pos.x,pos.y);
        if(!pos)continue;
      }
      result.push({id:i.id,type:i.type,name,...pos});
      ids.add(i.id);if(i.type==='green')heroes.add(name);
    }
    return result;
  }
  function add(items,type,x,y,name,id){
    if(!TYPES.includes(type)||items.length>=1000||items.some(i=>i.id===id))return null;
    if(type==='green'&&(!HEROES.includes(name)||items.some(i=>i.type==='green'&&i.name===name)))return null;
    const item={id,type,name:type==='wall'?'':String(name??'').slice(0,40),...snap(type,x,y)};
    if(type!=='wall'&&occupied(items,item.x,item.y))return null;
    items.push(item);return item;
  }
  // d8 starts at north-east, then proceeds clockwise.
  const DIRECTIONS=Object.freeze([
    [1,-1],[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1]
  ].map(Object.freeze));
  function step(item,direction,items=[]){
    if(!item||item.type==='wall'||!TYPES.includes(item.type)||
       !Number.isInteger(direction)||direction<1||direction>8)return null;
    const [dx,dy]=DIRECTIONS[direction-1];
    const x=item.x+dx,y=item.y+dy;
    if(x<0||x>=COLS||y<0||y>=ROWS||occupied(items,x,y,item.id))return null;
    return {x,y};
  }
  // Walk adjacent cells along a Bresenham line. Large pointer jumps
  // cannot tunnel through a token; stop on the last free cell.
  function moveToward(items,item,x,y){
    const target=snap(item.type,x,y);
    if(item.type==='wall')return target;
    let cx=item.x,cy=item.y;
    const dx=Math.abs(target.x-cx),dy=Math.abs(target.y-cy);
    const sx=cx<target.x?1:-1,sy=cy<target.y?1:-1;
    let error=dx-dy;
    while(cx!==target.x||cy!==target.y){
      const e2=2*error;let nx=cx,ny=cy;
      if(e2>-dy){error-=dy;nx+=sx;}
      if(e2<dx){error+=dx;ny+=sy;}
      if(occupied(items,nx,ny,item.id))break;
      cx=nx;cy=ny;
    }
    return {x:cx,y:cy};
  }
  // Legacy wall objects become darkness zones without changing saved coordinates.
  const DARKNESS_OFFSETS=Array.from({length:36},(_,n)=>[n%6,Math.floor(n/6)])
    .filter(([x,y])=>!((x===0||x===5)&&(y===0||y===5)));
  function darknessCells(zone){
    return zone?.type==='wall'?DARKNESS_OFFSETS.map(([x,y])=>({x:zone.x+x,y:zone.y+y})):[];
  }
  function insideDarkness(items,x,y){
    return items.some(z=>{
      if(z.type!=='wall')return false;
      const dx=x-z.x,dy=y-z.y;
      return dx>=0&&dx<6&&dy>=0&&dy<6&&!((dx===0||dx===5)&&(dy===0||dy===5));
    });
  }
  function darknessOrigin(centerX,centerY){return snap('wall',centerX-3,centerY-3);}
  // Stop before occupied cells or at the first free cell outside darkness.
  // Optional movement budget (cells) prevents spending more speed than allowed.
  function lostMove(items,item,direction,budget=COLS+ROWS){
    if(!item||item.type==='wall'||!Number.isInteger(direction)||direction<1||direction>8)return null;
    let x=item.x,y=item.y,steps=0;
    if(!insideDarkness(items,x,y))return {x,y,steps,reason:'outside'};
    const [dx,dy]=DIRECTIONS[direction-1];
    const limit=Math.max(0,Math.min(COLS+ROWS,Math.floor(Number(budget)||0)));
    while(steps<limit){
      const nx=x+dx,ny=y+dy;
      if(nx<0||nx>=COLS||ny<0||ny>=ROWS)return {x,y,steps,reason:'edge'};
      if(occupied(items,nx,ny,item.id))return {x,y,steps,reason:'collision'};
      x=nx;y=ny;steps++;
      if(!insideDarkness(items,x,y))return {x,y,steps,reason:'exit'};
    }
    return {x,y,steps,reason:'budget'};
  }
  function canAccess(auth,allowed=[]){
    return Boolean(auth?.ready&&auth?.uid&&(auth.isGameMaster||allowed.includes(auth.uid)));
  }
  const api={COLS,ROWS,HEROES,snap,clean,add,DIRECTIONS,step,occupied,moveToward,darknessCells,insideDarkness,darknessOrigin,lostMove,canAccess};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.DndTacticalModel=api;
})(typeof globalThis!=='undefined'?globalThis:this);
