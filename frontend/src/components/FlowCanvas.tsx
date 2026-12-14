import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { layout, textWidth, useEditor, type TextItem } from './pageEdits';
import { TextView } from './PageEditor';
import './flow.css';

interface Strip {
  id:string; src:number; top:number; bottom:number; y:number;
  size?:number; start?:number; end?:number; digits?:TextItem; pageLabel?:string;
}
interface Plan {
  nextIds:Record<string,string>; width:number; height:number; fields:Record<string,TextItem>; pages:Strip[][]; sourceCount:number;
}
type Props = {docId:string; zoom:number; initialPage:number};

// Match a click on a wrapped line to its character offset in the unwrapped textarea.
function caret(t:TextItem, line:number, x:number) {
  const rows=(t.wrapped??t.text).split('\n');
  const i=Math.min(rows.length-1,Math.max(0,line));
  let start=0;
  for (let n=0;n<i;n++) {
    start+=rows[n].length;
    if(t.text[start]==='\n')start++;
  }
  if(!i)x-=t.firstIndent??0;
  let offset=0;
  for(const ch of rows[i]){
    const size=textWidth(t,ch)+t.spacing;
    if(x<size/2)break;
    x-=size;
    offset+=ch.length;
  }
  return start+offset;
}

export function FlowCanvas({docId,zoom,initialPage}:Props) {
  const e=useEditor();
  const [plan,setPlan]=useState<Plan>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(true);
  const [position,setPosition]=useState(0);
  const view=useRef<HTMLDivElement>(null);
  const opened=useRef(false);
  const body=JSON.stringify({docId,...e.payload});
  useEffect(()=>{
    const ctrl=new AbortController();
    setBusy(true);
    const timer=setTimeout(async()=>{
      try {
        const response=await fetch('/api/wysiwyg/flow',{method:'POST',body,
          headers:{'Content-Type':'application/json'},signal:ctrl.signal});
        const result=await response.json();
        if(!response.ok) throw Error(typeof result.detail==='string'?result.detail:result.message||'排版失败，请检查文字长度和格式');
        if(!ctrl.signal.aborted){setPlan(result);setError('')}
      } catch(err) {
        if(!ctrl.signal.aborted)setError(err instanceof Error?err.message:'无法获取排版预览');
      } finally {if(!ctrl.signal.aborted)setBusy(false)}
    },120);
    return ()=>{clearTimeout(timer);ctrl.abort()};
  },[body]);

  const stride=(plan?.height??0)*zoom+32;
  useLayoutEffect(()=>{
    if(plan && view.current && !opened.current){
      view.current.scrollTop=(initialPage-1)*stride;
      opened.current=true;
    }
  },[plan,initialPage,stride]);

  const changes=new Map(e.history.items.map(t=>[t.id,t]));
  const width=plan?.width??0,height=plan?.height??0;
  const selected=e.active?.kind==='text'?e.active:null;
  let row=0;
  if(selected){
    const current=changes.has(selected.id)?selected.wrapped:null;
    if(current){
      let offset=0;
      for(const part of current.split('\n')){
        offset+=part.length;
        if(offset>=position)break;
        if(selected.text[offset]==='\n')offset++;
        row++;
      }
    } else if(selected.sourceStarts)row=selected.sourceStarts.filter(n=>n<=position).length-1;
  }
  const fragments=selected?plan?.pages.flat().filter(s=>s.id===selected.id):[];
  const focusStrip=fragments?.find(s=>s.end===undefined||s.end>row)??fragments?.[fragments.length-1];
  const focusLine=focusStrip?.start??0;
  useLayoutEffect(()=>{
    const input=view.current?.querySelector<HTMLTextAreaElement>('textarea');
    if(!input||!selected||!focusStrip||!view.current)return;
    const step=selected.lineHeight*selected.fontSize;
    if(focusStrip.end!==undefined && row>=focusStrip.end)return;
    input.scrollTop=focusLine*step;
    const box=input.getBoundingClientRect();
    const frame=view.current.getBoundingClientRect();
    const y=box.top+(row-focusLine)*step*zoom;
    if(y<frame.top||y+step*zoom>frame.bottom)
      view.current.scrollTop+=y-frame.top-frame.height/2;
  },[focusLine,focusStrip,selected,zoom,row]);

  const tail=selected?.joinedIds?.slice(-1)[0]??selected?.id;
  const next=tail&&plan?.nextIds[tail];
  const across=tail&&next&&plan&&plan.fields[tail].page!==plan.fields[next].page;
  function joinTo(target:string) {
    if(!selected||!plan||!next)return;
    const ids=[...(selected.joinedIds??[])];
    let text=selected.text;
    let key:string|undefined=next;
    let right=selected.rect[2];
    while(key){
      const draft=changes.get(key);
      const part=draft?.kind==='text'?draft:plan.fields[key];
      if(part.deleted||!part.text.trim())return e.error('请先还原中间已删除的段落');
      ids.push(key,...(part.joinedIds??[]));
      const left=text.trimEnd(), suffix=part.text.trimStart();
      const space=/[a-z0-9,.;:!?)]$/i.test(left)&&/^[a-z0-9(]/i.test(suffix);
      text=left+(space?' ':'')+suffix;
      right=Math.max(right,part.rect[2]);
      if(key===target)break;
      key=plan.nextIds[ids[ids.length-1]];
    }
    if(!key)return e.error('请选择当前段之后的正文，不能跨过图片、表格或空白页');
    if(text.length>20000||ids.length>1500)return e.error('所选文字过长，请分段合并');
    const [x,y,,bottom]=selected.rect;
    e.change({...selected,text,joinedIds:ids,rect:[x,y,right,bottom]});
    const input=view.current?.querySelector('textarea');
    if(input){
      const pos=selected.text.length;
      setPosition(pos);
      input.focus({preventScroll:true});
      input.setSelectionRange(pos,pos);
    }
  }

  function band(s:Strip,p:number) {
    const source=plan!.fields[s.id];
    const draft=changes.get(s.id);
    const active=e.active?.id===s.id;
    const editing=active && s===focusStrip;
    const size=s.size??s.bottom-s.top;
    if(size===0&&!editing)return null;
    const top=p*stride+s.y*zoom;
    const text=source && (draft?.kind==='text'?draft:active&&e.active?.kind==='text'?e.active:source);
    const base={top,height:size*zoom};
    const key=s.id+'-'+(s.start??0);
    if(s.pageLabel&&s.digits)return <div key={p+'-'+key} style={{position:'absolute',top,
      left:s.digits.rect[0]*width*zoom,fontSize:s.digits.fontSize*zoom,color:s.digits.colorHex}}>{s.pageLabel}</div>;
    if(!text)return <div className="flow-native" key={p+'-'+key} style={base}>
      {image(s)}
    </div>;
    const [left,,right]=text.rect;
    const viewHeight=editing?Math.max(text.fontSize*text.lineHeight,size):size;
    const item:TextItem={...text,rect:[left,0,right,viewHeight/height],
      firstIndent:s.start&&!editing?0:text.firstIndent,
      wrapped:editing?text.wrapped:(text.wrapped??text.text).split('\n').slice(s.start,s.end).join('\n')};
    return <div className={'flow-block'+(editing?' is-writing':active?' is-linked':'')} key={editing?'input-'+s.id:key} data-flow-id={key}
      onSelect={ev=>{if(ev.target instanceof HTMLTextAreaElement)setPosition(ev.target.selectionEnd)}}
      onInput={ev=>{if(ev.target instanceof HTMLTextAreaElement)setPosition(ev.target.selectionEnd)}}
      style={{top,left:left*width*zoom,width:(right-left)*width*zoom,height:viewHeight*zoom}}
      onPointerDown={ev=>{
        ev.stopPropagation();
        if(ev.shiftKey && selected && !active && ev.button===0){
          ev.preventDefault();
          if(!next)return e.error('后面没有可合并的连续正文');
          joinTo(s.id);
          return;
        }
        if(editing || ev.button!==0)return;
        ev.preventDefault();
        const box=ev.currentTarget.getBoundingClientRect();
        const t=layout(text,width,height);
        const line=Math.floor((ev.clientY-box.top)/zoom/(text.fontSize*text.lineHeight))+(s.start??0);
        const x=(ev.clientX-box.left)/zoom;
        const starts=source.sourceStarts;
        const pos=!draft && starts && starts[line]!==undefined
          ? starts[line]+caret({...t,wrapped:t.text.slice(starts[line],starts[line+1]),firstIndent:line?0:t.firstIndent},0,x)
          : caret(t,line,x);
        setPosition(pos);
        e.select({item:t,width,height,caret:pos});
        if(active)requestAnimationFrame(()=>{
          const input=view.current?.querySelector('textarea');
          input?.focus({preventScroll:true});
          input?.setSelectionRange(pos,pos);
        });
      }}>
      {editing||draft?<TextView item={item} editing={editing} width={width} height={height} zoom={zoom}/>:
        <div className="flow-native" style={{left:-left*width*zoom,width:width*zoom,height:size*zoom}}>{image(s)}</div>}
    </div>;
  }
  function image(s:Strip){
    return <img alt="" draggable={false} loading="lazy" style={{top:-s.top*zoom,height:height*zoom,width:width*zoom}}
      src={'/api/documents/'+docId+'/preview/'+s.src+'?scale=1.6'}/>;
  }
  return <>
    <div className={'flow-info'+(error?' flow-error':'')} role="status">
      {selected&&next&&<button type="button" className="flow-join" disabled={busy}
        onMouseDown={ev=>ev.preventDefault()} onClick={()=>joinTo(next)}
        title="按首段格式连续编辑，可按 Ctrl+Z 撤销">{across?'接上下一页':'合并下一段'}</button>}
      {selected?.joinedIds?.length ? '已合并 '+(selected.joinedIds.length+1)+' 个正文块　':''}
      {error || (busy?'正在重排…':plan&&'原稿 '+plan.sourceCount+' 页　→　重排后 '+plan.pages.length+' 页　·　先点首段，再按住 Shift 点末段合并，自动跳过页眉和页码')}
    </div>
    <div className="flow-scroll" ref={view} onPointerDown={()=>e.select(null)}>
      {plan&&<div className="flow-paper" style={{width:width*zoom,height:plan.pages.length*stride}}>
        {plan.pages.map((_,p)=><div key={p} className="flow-sheet" style={{height:height*zoom,top:p*stride}}>
          <span>第 {p+1} 页</span>
        </div>)}
        {plan.pages.flatMap((items,p)=>items.map(s=>band(s,p)))}
      </div>}
    </div>
  </>;
}

