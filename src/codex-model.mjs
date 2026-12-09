/* V63.3: safe, separately published character and image metadata. */
const str=(v,n)=>typeof v==='string'?v.slice(0,n):'';
export const slotId=v=>Number.isInteger(Number(v))&&Number(v)>=1&&Number(v)<=100?String(Number(v)):null;
export const mediaId=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,80}$/.test(v)?v:null;
export const validImage=v=>typeof v==='string'&&v.length<=450000&&/^data:image\/webp;base64,[A-Za-z0-9+/]+={0,2}$/.test(v);
export function publicCharacter(v){
  v=v||{};
  return {name:str(v.name,100).trim(),role:str(v.role,120),location:str(v.location,160),description:str(v.description,8000),portrait:mediaId(v.portrait)||'',revision:Number.isInteger(v.revision)&&v.revision>0?v.revision:0};
}
export function draftCharacter(v){return {...publicCharacter(v),secret:str(v?.secret,12000)};}
export function imageMeta(v){
  if(!v||typeof v.name!=='string'||!Number.isInteger(v.width)||!Number.isInteger(v.height)||v.width<1||v.height<1||v.width>1200||v.height>1200)return null;
  return {name:v.name.slice(0,120),width:v.width,height:v.height,createdAt:Number.isSafeInteger(v.createdAt)?v.createdAt:0};
}
export function readCharacters(raw){
  const out={};
  if(raw&&typeof raw==='object')for(const [id,v] of Object.entries(raw)){
    if(slotId(id)!==id)continue;const record=publicCharacter(v);if(record.name&&record.revision)out[id]=record;
  }
  return out;
}
export function readImages(raw){
  const out={};
  if(raw&&typeof raw==='object')for(const [id,v] of Object.entries(raw)){
    if(!mediaId(id))continue;const record=imageMeta(v);if(record)out[id]=record;
  }
  return out;
}
export function parseReference(token){
  const npc=token.match(/^\[\[npc:(\d+)\]\]$/);
  if(npc&&slotId(npc[1])===npc[1])return {type:'npc',id:npc[1]};
  const img=token.match(/^\[\[image:([A-Za-z0-9_-]{1,80})\]\]$/);
  return img&&mediaId(img[1])?{type:'image',id:img[1]}:null;
}

/* Keep an active value listener during the transaction: get() alone may not
   retain the data in the RTDB transaction cache. Never bypass revision checks. */
export async function characterTransaction({subscribe,transact,expected,canWrite,next}){
  let stop=()=>{};
  try{
    await new Promise((resolve,reject)=>{stop=subscribe(resolve,reject);});
    if(!canWrite())return {committed:false};
    return await transact(old=>{
      if(!canWrite()||(old?.revision||0)!==expected)return;
      return next(old);
    });
  }finally{stop();}
}
export function readDrafts(raw){
  const out={};
  if(raw&&typeof raw==='object')for(const [id,v] of Object.entries(raw)){
    if(slotId(id)!==id)continue;
    const record=publicCharacter(v);
    if(record.revision)out[id]=record;
  }
  return out;
}
