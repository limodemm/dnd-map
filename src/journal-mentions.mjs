/* Automatic NPC mentions are decorations of the original text, not
   rewritten tokens. Editable text and its formatting stay untouched. */
import {lineTokens} from './journal-book.mjs?v=64.18.3';
const fold=s=>s.toLocaleLowerCase('ru');
const escapeRegex=s=>s.replace(/[.*+?^\${}()|[\]\\]/g,'\\$&');
export function makeNpcMatcher(records){
  const names=new Map();
  for(const record of records||[]){
    const slot=Number(record?.slot),name=typeof record?.name==='string'?record.name.trim():'';
    if(!Number.isInteger(slot)||slot<1||slot>100||!name)continue;
    const key=fold(name),previous=names.get(key);
    if(!previous)names.set(key,{name,slot});
    else if(previous.slot!==slot)previous.slot=null;
  }
  if(!names.size)return ()=>[];
  // Longest match wins; ambiguous duplicate names are intentionally skipped.
  const options=[...names.values()].sort((a,b)=>b.name.length-a.name.length).map(x=>escapeRegex(x.name));
  const expression=new RegExp(options.join('|'),'giu');
  return text=>Array.from(String(text).matchAll(expression),match=>({
    start:match.index,end:match.index+match[0].length,slot:names.get(fold(match[0]))?.slot,text:match[0]
  })).filter(m=>m.slot!=null);
}
export function mentionedNpcSlots(body,match){
  const slots=new Set();
  for(const line of lineTokens(body)){
    let plain='';
    const flush=()=>{for(const hit of match(plain))slots.add(hit.slot);plain='';};
    const walk=tokens=>{for(const t of tokens){
      if(t.text!==undefined)plain+=t.text;
      else if(t.ref){flush();const npc=t.ref.match(/^\[\[npc:(\d+)\]\]$/);if(npc)slots.add(Number(npc[1]));}
      else if(t.children)walk(t.children);
    }};
    walk(line.children);flush();
  }
  return slots;
}
const blockTags=new Set(['P','DIV','LI','UL','OL','BLOCKQUOTE','H1','H2','H3','H4','H5','H6','BR','HR']);
export function autoNpcRanges(editor,match){
  const result=[];let segments=[],text='';
  const flush=()=>{
    if(text){
      for(const hit of match(text)){
        const first=segments.find(s=>hit.start<s.end);
        const last=segments.find(s=>hit.end<=s.end);
        if(!first||!last)continue;
        const range=editor.ownerDocument.createRange();
        range.setStart(first.node,hit.start-first.start);
        range.setEnd(last.node,hit.end-last.start);
        result.push({slot:hit.slot,range});
      }
    }
    text='';segments=[];
  };
  const walk=node=>{
    if(node.nodeType===3){
      const value=node.nodeValue||'';
      if(value){const start=text.length;text+=value;segments.push({node,start,end:text.length});}
      return;
    }
    if(node.nodeType!==1)return;
    if(node.hasAttribute('data-journal-ref')||node.getAttribute('contenteditable')==='false'){flush();return;}
    const block=blockTags.has(node.tagName);if(block)flush();
    for(const child of node.childNodes)walk(child);
    if(block)flush();
  };
  // Snapshot editors may be noneditable, but the root itself is not a reference.
  for(const child of editor.childNodes)walk(child);
  flush();return result;
}
export function mentionAtPoint(ranges,x,y){
  for(const hit of ranges||[])for(const rect of hit.range.getClientRects()){
    if(rect.width>0&&rect.height>0&&x>=rect.left&&x<=rect.right&&y>=rect.top&&y<=rect.bottom)return hit.slot;
  }
  return null;
}
export function mentionAtCaret(ranges,node,offset){
  if(!node)return null;
  for(const hit of ranges||[])try{if(hit.range.comparePoint(node,offset)===0)return hit.slot;}catch(e){}
  return null;
}
