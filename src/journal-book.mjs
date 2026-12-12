/* Journal text codec: render only allowlisted DOM nodes, never stored HTML.
   New inline markup uses balanced tags; legacy markdown remains readable. */
const tags={b:'strong',i:'em',u:'u',s:'s'};
const escaped=s=>String(s).replace(/[\\[*_~#>\-]/g,'\\$&');
export function inlineTokens(text){
  function parse(value){
    const out=[];let plain='';
    const flush=()=>{if(plain){out.push({text:plain});plain='';}};
    for(let i=0;i<value.length;){
      if(value[i]==='\\'&&i+1<value.length&&/[\\[*_~#>\-]/.test(value[i+1])){plain+=value[i+1];i+=2;continue;}
      const tail=value.slice(i),ref=tail.match(/^\[\[(?:npc:\d+|image:[A-Za-z0-9_-]{1,80})\]\]/);
      if(ref){flush();out.push({ref:ref[0]});i+=ref[0].length;continue;}
      const custom=tail.match(/^\[([bius])\]/);
      const legacy=tail.match(/^(\*\*\*|\*\*|__|~~|\*)/);
      if(custom||legacy){
        const open=(custom||legacy)[0],close=custom?'[/'+custom[1]+']':open;
        const tag=custom?custom[1]:({'***':'bi','**':'b','*':'i','__':'u','~~':'s'})[open];
        let end=i+open.length;
        while((end=value.indexOf(close,end))!==-1){
          let slash=0;for(let j=end-1;j>=0&&value[j]==='\\';j--)slash++;
          if(slash%2===0)break;end+=close.length;
        }
        if(end>i+open.length){flush();let children=parse(value.slice(i+open.length,end));out.push(tag==='bi'?{tag:'strong',children:[{tag:'em',children}]}:{tag:tags[tag],children});i=end+close.length;continue;}
      }
      plain+=value[i++];
    }
    flush();return out;
  }
  return parse(String(text));
}
export function lineTokens(text){
  return String(text).split('\n').map(line=>{
    const prefix=line.match(/^(#{1,3}|[-•]|>|\d+\.)\s+/);
    let kind='p';
    if(prefix){const p=prefix[1];kind=p[0]==='#'?'h'+(p.length+2):p==='>'?'blockquote':p==='-'||p==='•'?'ul':'ol';line=line.slice(prefix[0].length);}
    return {kind,children:inlineTokens(line)};
  });
}
export function renderRich(root,body,reference){
  const doc=root.ownerDocument;
  const append=(parent,tokens)=>{for(const t of tokens){
    if(t.text!==undefined)parent.append(doc.createTextNode(t.text));
    else if(t.ref)parent.append(reference(t.ref));
    else{const node=doc.createElement(t.tag);append(node,t.children);parent.append(node);}
  }};
  let list=null;
  for(const line of lineTokens(body)){
    let block;
    if(line.kind==='ul'||line.kind==='ol'){
      if(!list||list.tagName.toLowerCase()!==line.kind){list=doc.createElement(line.kind);root.append(list);}
      block=doc.createElement('li');list.append(block);
    }else{list=null;block=doc.createElement(line.kind);root.append(block);}
    append(block,line.children);if(!block.childNodes.length)block.append(doc.createElement('br'));
  }
}
export function serializeRich(root){
  const inline=node=>{
    if(node.nodeType===3)return escaped(node.nodeValue||'');
    if(node.nodeType!==1)return '';
    if(node.dataset?.journalRef)return node.dataset.journalRef;
    const tag=node.tagName.toLowerCase();
    if(tag==='br')return '\n';
    const value=[...node.childNodes].map(inline).join('');
    const style=node.style||{},k=[];
    if(['b','strong'].includes(tag)||style.fontWeight==='bold'||Number(style.fontWeight)>=600)k.push('b');
    if(['i','em'].includes(tag)||style.fontStyle==='italic')k.push('i');
    if(tag==='u'||String(style.textDecoration||style.textDecorationLine||'').includes('underline'))k.push('u');
    if(['s','strike','del'].includes(tag)||String(style.textDecoration||style.textDecorationLine||'').includes('line-through'))k.push('s');
    return value.split('\n').map(line=>line?k.reduceRight((v,t)=>'['+t+']'+v+'[/'+t+']',line):'').join('\n');
  };
  const lines=[];let loose='';
  const flush=()=>{if(loose){lines.push(...loose.split('\n'));loose='';}};
  const block=(n,prefix='')=>{
    let text=[...n.childNodes].map(inline).join('');
    if(text.endsWith('\n'))text=text.slice(0,-1);
    lines.push(...text.split('\n').map(l=>prefix+l));
  };
  for(const n of root.childNodes){
    if(n.nodeType!==1){loose+=inline(n);continue;}
    const tag=n.tagName.toLowerCase();
    if(['ul','ol'].includes(tag)){flush();let i=0;for(const li of n.children)block(li,tag==='ul'?'- ':(++i)+'. ');}
    else if(/^(p|div|h[1-6]|blockquote)$/.test(tag)){
      flush();
      // Browsers sometimes insert div/p blocks inside an existing paragraph.
      if([...n.children].some(c=>/^(P|DIV|UL|OL|H[1-6]|BLOCKQUOTE)$/.test(c.tagName))){
        lines.push(serializeRich(n));continue;
      }
      block(n,tag==='blockquote'?'> ':tag[0]==='h'?'#'.repeat(Math.max(1,Math.min(3,Number(tag[1])-2)))+' ':'');
    }else loose+=inline(n);
  }
  flush();return lines.join('\n');
}
export function spreadForOffset(offset,step,columns=2){return Math.max(0,Math.floor((Math.max(0,offset)+1)/Math.max(1,step*columns)));}

/* Keep the browser's live caret and pending inline style if it already
   belongs to this editor. Reinstalling a Range resets typing style. */
export function ensureEditorSelection(editor,selection,savedRange){
  const valid=range=>range&&editor.contains(range.startContainer)&&editor.contains(range.endContainer);
  if(editor.ownerDocument.activeElement===editor&&selection.rangeCount&&valid(selection.getRangeAt(0)))return;
  editor.focus({preventScroll:true});
  const range=valid(savedRange)?savedRange:editor.ownerDocument.createRange();
  if(!valid(savedRange)){range.selectNodeContents(editor);range.collapse(false);}
  selection.removeAllRanges();selection.addRange(range);
}
export function quoteSelection(editor,selection){
  if(!selection.rangeCount)return false;
  const range=selection.getRangeAt(0);
  if(!editor.contains(range.startContainer)||!editor.contains(range.endContainer))return false;
  const doc=editor.ownerDocument;
  if(range.collapsed){
    const pair=doc.createTextNode('«»');range.insertNode(pair);
    range.setStart(pair,1);range.collapse(true);
  }else{
    // Insert at both boundaries rather than replacing selected rich text.
    const start=range.cloneRange(),end=range.cloneRange();
    start.collapse(true);end.collapse(false);
    const close=doc.createTextNode('»'),open=doc.createTextNode('«');
    end.insertNode(close);start.insertNode(open);
    range.setStartAfter(close);range.collapse(true);
  }
  selection.removeAllRanges();selection.addRange(range);return true;
}

/* A physical leaf: forward turns the old right face onto the new left,
   backward turns the old left face onto the new right. */
export function pageTurnPlan(from,to,columns,width){
  if(![1,2].includes(columns)||!Number.isFinite(width)||width<=0||!Number.isFinite(from)||!Number.isFinite(to)||Math.abs(to-from)<2)return null;
  const forward=to>from;
  return {forward,front:columns===1?0:forward?1:0,back:columns===1?0:forward?0:1,stationary:columns===1?null:forward?0:1};
}

/* The desktop spread keeps its original threshold; touch layouts reserve
   enough space for each page and reclaim the side gutters. */
export function bookColumnLayout(width,compact=false){
  const columns=width<(compact?580:420)?1:2;
  return {columns,gap:compact?(columns===1?24:36):(columns===1?32:48)};
}
export function journalKeyboardOpen(visualHeight,layoutHeight,writing){
  return !!writing&&Number.isFinite(visualHeight)&&visualHeight>0&&
    (visualHeight<360||visualHeight<layoutHeight*.76);
}

/* Paper should keep a portrait-like shape even on a short landscape screen.
   Vertical scrolling belongs to the outer reader, not to the text columns. */
export function minimumPaperHeight(width,columns){
  if(!Number.isFinite(width)||width<=0||![1,2].includes(columns))return 0;
  return Math.ceil(width/columns*1.3);
}

/* A nested horizontal page viewport may swallow native vertical gestures
   (notably mobile Chromium). Handle only deliberate single-finger vertical
   drags, never taps, multitouch or long-press text selection. */
export function bindPaperSwipe(reader,enabled){
  let drag=null,suppressUntil=0;
  const clear=()=>{drag=null;};
  reader.addEventListener('touchstart',event=>{
    clear();suppressUntil=0;
    if(!enabled()||event.touches.length!==1||reader.scrollHeight<=reader.clientHeight+1)return;
    const target=event.target;
    if(target.closest?.('input,textarea,select,button,[role="slider"]'))return;
    if(reader.ownerDocument.getSelection()?.isCollapsed===false)return;
    const t=event.touches[0];
    drag={id:t.identifier,x:t.clientX,y:t.clientY,top:reader.scrollTop,at:event.timeStamp,active:false};
  },{passive:true});
  reader.addEventListener('touchmove',event=>{
    if(!drag||!enabled()||event.touches.length!==1){clear();return;}
    const t=event.touches[0];if(t.identifier!==drag.id){clear();return;}
    const dx=t.clientX-drag.x,dy=t.clientY-drag.y;
    if(!drag.active){
      if(event.timeStamp-drag.at>450||reader.ownerDocument.getSelection()?.isCollapsed===false){clear();return;}
      if(Math.abs(dx)>10&&Math.abs(dx)>=Math.abs(dy)){clear();return;}
      if(Math.abs(dy)<8||Math.abs(dy)<=Math.abs(dx))return;
    }
    // If native scrolling already took ownership, do not fight it.
    if(!event.cancelable){clear();return;}
    drag.active=true;
    event.preventDefault();
    reader.scrollTop=Math.max(0,Math.min(reader.scrollHeight-reader.clientHeight,drag.top-dy));
    suppressUntil=event.timeStamp+450;
  },{passive:false});
  reader.addEventListener('touchend',event=>{
    if(drag?.active)suppressUntil=event.timeStamp+450;
    clear();
  },{passive:true});
  reader.addEventListener('touchcancel',clear,{passive:true});
  reader.addEventListener('click',event=>{
    if(suppressUntil&&event.timeStamp<=suppressUntil){event.preventDefault();event.stopImmediatePropagation();}
    suppressUntil=0;
  },true);
}
