/* Pure tactical board model. Coordinates are zero-based grid cells. */
(function(root){
  'use strict';
  const COLS=22, ROWS=16, HEROES=['Анмор','Рэйн','Вениамин'];
  const TYPES=['wall','red','yellow','green'];
  const clamp=(n,min,max)=>Math.max(min,Math.min(max,n));
  function sizeFor(type,size=1){
    return type==='wall'?6:((type==='red'||type==='yellow')&&[1,2,3,4].includes(Number(size))?Number(size):1);
  }
  function snap(type,x,y,tokenSize=1){
    const size=sizeFor(type,tokenSize);
    return {x:clamp(Math.round(Number.isFinite(x)?x:0),0,COLS-size),
      y:clamp(Math.round(Number.isFinite(y)?y:0),0,ROWS-size)};
  }
  function occupied(items,x,y,exceptId,size=1){
    return items.some(i=>{
      if(i.type==='wall'||i.id===exceptId)return false;
      const n=sizeFor(i.type,i.size);
      return x<i.x+n&&x+size>i.x&&y<i.y+n&&y+size>i.y;
    });
  }
  function fits(items,item,x,y,size=sizeFor(item.type,item.size)){
    return x>=0&&y>=0&&x+size<=COLS&&y+size<=ROWS&&
      (item.type==='wall'||!occupied(items,x,y,item.id,size));
  }
  function resize(items,item,newSize){
    if(!item||!['red','yellow'].includes(item.type))return null;
    const size=sizeFor(item.type,newSize);
    return fits(items,item,item.x,item.y,size)?{size}:null;
  }
  // Old saves may contain stacked tokens. Preserve each in the nearest free
  // cell (row-major tie break), rather than silently deleting a character.
  function nearestFree(items,x,y,size=1){
    let best=null,dist=Infinity;
    for(let cy=0;cy<=ROWS-size;cy++)for(let cx=0;cx<=COLS-size;cx++){
      const d=(cx-x)**2+(cy-y)**2;
      if(d<dist&&!occupied(items,cx,cy,undefined,size)){best={x:cx,y:cy};dist=d;}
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
      const size=sizeFor(i.type,i.size);
      let pos=snap(i.type,i.x,i.y,size);
      if(i.type!=='wall'&&occupied(result,pos.x,pos.y,undefined,size)){
        pos=nearestFree(result,pos.x,pos.y,size);
        if(!pos)continue;
      }
      const item={id:i.id,type:i.type,name,...pos};
      if(i.type==='red'||i.type==='yellow')item.size=size;
      result.push(item);
      ids.add(i.id);if(i.type==='green')heroes.add(name);
    }
    return result;
  }
  function add(items,type,x,y,name,id,tokenSize=1){
    if(!TYPES.includes(type)||items.length>=1000||items.some(i=>i.id===id))return null;
    if(type==='green'&&(!HEROES.includes(name)||items.some(i=>i.type==='green'&&i.name===name)))return null;
    const size=sizeFor(type,tokenSize);
    const item={id,type,name:type==='wall'?'':String(name??'').slice(0,40),...snap(type,x,y,size)};
    if(type==='red'||type==='yellow')item.size=size;
    if(!fits(items,item,item.x,item.y,size))return null;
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
    if(!fits(items,item,x,y))return null;
    return {x,y};
  }
  // Walk adjacent cells along a Bresenham line. Large pointer jumps
  // cannot tunnel through a token; stop on the last free cell.
  function moveToward(items,item,x,y){
    const target=snap(item.type,x,y,item.size);
    if(item.type==='wall')return target;
    let cx=item.x,cy=item.y;
    const dx=Math.abs(target.x-cx),dy=Math.abs(target.y-cy);
    const sx=cx<target.x?1:-1,sy=cy<target.y?1:-1;
    let error=dx-dy;
    while(cx!==target.x||cy!==target.y){
      const e2=2*error;let nx=cx,ny=cy;
      if(e2>-dy){error-=dy;nx+=sx;}
      if(e2<dx){error+=dx;ny+=sy;}
      if(!fits(items,item,nx,ny))break;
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
  function darknessOrigin(centerX,centerY){return snap('wall',centerX-3,centerY-3);}
  // Uniform random permutation conditioned on every label changing.
  // Bounded retry avoids hanging if the random source is pathological.
  function shuffleDirections(previous=[1,2,3,4,5,6,7,8],random=Math.random){
    for(let attempt=0;attempt<128;attempt++){
      const values=[1,2,3,4,5,6,7,8];
      for(let j=7;j>0;j--){
        const k=Math.floor(random()*(j+1));
        [values[j],values[k]]=[values[k],values[j]];
      }
      if(values.every((n,i)=>n!==previous[i]))return values;
    }
    return previous.slice(1).concat(previous[0]);
  }
  function canAccess(auth,allowed=[]){
    return Boolean(auth?.ready&&auth?.uid&&(auth.isGameMaster||allowed.includes(auth.uid)));
  }
  function encodeShared(items,numbers){
    const labels=Array.isArray(numbers)&&numbers.length===8&&numbers.every(n=>Number.isInteger(n)&&n>=1&&n<=8)&&new Set(numbers).size===8?numbers:[1,2,3,4,5,6,7,8];
    return JSON.stringify({items:clean(items),numbers:labels});
  }
  function decodeShared(record){
    if(!record||!Number.isInteger(record.revision)||record.revision<1||typeof record.payload!=='string'||record.payload.length>200000)return null;
    try{
      const data=JSON.parse(record.payload);
      if(!data||!Array.isArray(data.items)||!Array.isArray(data.numbers)||data.numbers.length!==8||!data.numbers.every(n=>Number.isInteger(n)&&n>=1&&n<=8)||new Set(data.numbers).size!==8)return null;
      return {revision:record.revision,items:clean(data.items),numbers:data.numbers.slice()};
    }catch(e){return null;}
  }
  function canEditRoom(mode,isMaster,connected,pending,hasState){
    return !pending&&(mode==='local'&&isMaster||mode==='shared'&&connected&&hasState);
  }
  const api={COLS,ROWS,HEROES,sizeFor,snap,clean,add,DIRECTIONS,step,occupied,moveToward,darknessCells,darknessOrigin,canAccess,shuffleDirections,resize,fits,encodeShared,decodeShared,canEditRoom};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;
  else root.DndTacticalModel=api;
})(typeof globalThis!=='undefined'?globalThis:this);
