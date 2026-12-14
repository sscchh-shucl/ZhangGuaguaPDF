import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Move } from 'lucide-react';
import { boxStyle, clamp, flowStyle, key, layout, manualParagraph, place, textWidth, useEditor,
  type Box, type ObjectEdit, type Picture, type TextItem } from './pageEdits';
import type { EditableImageBlock, EditableParagraph, EditableTextBlock, PageDimension } from '../types/pdf-studio';
import './page-editor.css';

export function TextView({item:t,zoom,editing,width,height}:{item:TextItem;zoom:number;editing:boolean;width:number;height:number}) {
  const e=useEditor();
  const ref=useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(()=>{
    if(!editing||!ref.current)return;
    ref.current.focus({preventScroll:true});
    const pos=e.focus?.caret??t.text.length;
    ref.current.setSelectionRange(pos,pos);
  },[editing,t.id]);
  // 使用 PDF 点作为文字排版单位，缩放只改变显示，不改变换行位置。
  const style={
    ...flowStyle(t),color:t.colorHex,textAlign:t.align,
    width:(t.rect[2]-t.rect[0])*width,height:(t.rect[3]-t.rect[1])*height+.5,
    transform:'scale('+zoom+')',transformOrigin:'top left',
    textDecoration:[t.underline?'underline':'',t.strike?'line-through':''].join(' ').trim()||'none',
    top:((t.baseline??(t.lineHeight/2+.36))-t.lineHeight/2-.36)*t.fontSize*zoom,
  };
  return editing?<textarea className="direct-type" aria-label="原位编辑文字" ref={ref} spellCheck={false}
    style={style} wrap={t.fixedWidth||t.wrapped!==t.text?'hard':'off'} cols={1} value={t.text} maxLength={20000}
    onKeyDown={ev=>{
      if(ev.nativeEvent.isComposing)return;
      if(ev.ctrlKey||ev.metaKey) {
        const prop=({b:'bold',i:'italic',u:'underline'} as const)[ev.key.toLowerCase() as 'b'|'i'|'u'];
        if(prop){ev.stopPropagation();ev.preventDefault();e.change({...t,[prop]:!t[prop]})}
        if(ev.key==='Enter'){ev.preventDefault();e.select(null)}
      }
    }}
    onChange={ev=>e.change({...t,text:ev.target.value})}/>:<div className="direct-copy" style={style}>{t.wrapped??t.text}</div>;
}

function ImageView({item,base,aspect}:{item:Picture;base:string;aspect:number}){
  const e=useEditor();
  const [x0,y0,x1,y1]=item.originalRect??item.rect;
  const src=item.imageDataUrl??base+'/image?'+new URLSearchParams({x0:String(x0),y0:String(y0),x1:String(x1),y1:String(y1)});
  const ratio=item.rotation%180 ? aspect : 1;
  return <img alt="编辑中的图片" className="direct-picture" src={src} draggable={false}
    onError={()=>e.error('无法提取该图片，请还原此对象或用本地图片替换。')}
    style={{width:100/ratio+'%',height:100*ratio+'%',opacity:item.opacity,
      transform:'translate(-50%, -50%) rotate('+item.rotation+'deg)'}}/>;
}

function CleanBackground({base,mask}:{base:string;mask:string}){
  const [src,setSrc]=useState('');
  const {error}=useEditor();
  useEffect(()=>{
    const control=new AbortController();
    let url='';
    void (async()=>{
      try {
        const response=await fetch(base+'/background',{method:'POST',headers:{'Content-Type':'application/json'},body:mask,signal:control.signal});
        if(!response.ok) throw Error((await response.json()).detail||'无法生成编辑预览');
        const blob=await response.blob();
        if(!control.signal.aborted) {url=URL.createObjectURL(blob);setSrc(url)}
      } catch(err){if(!control.signal.aborted)error(String(err))}
    })();
    return ()=>{control.abort();if(url)URL.revokeObjectURL(url)};
  },[base,mask,error]);
  return src?<img className="clean-background" draggable={false} alt="" src={src}/>:null;
}

interface Props {
  docId:string; page:PageDimension; zoom:number; scale:number;
  texts:EditableTextBlock[]; paragraphs:EditableParagraph[]; images:EditableImageBlock[];
  skipped:number; ready:boolean;
}
type Drag = {x:number;y:number;item:ObjectEdit;handle:string;preview?:ObjectEdit};

export function PageEditor({docId,page,zoom,scale,texts,paragraphs,images,skipped,ready}:Props) {
  const e=useEditor(), {width,height,page:num}=page;
  const [drag,setDrag]=useState<Drag|null>(null);
  const active=e.enabled && e.active?.page===num?e.active:null;
  const edits=e.flow?[]:e.history.items.filter(i=>i.page===num);
  const base='/api/wysiwyg/'+docId+'/page/'+num;
  const items=new Map<string,ObjectEdit>();
  if(e.enabled){
    for(const im of images)items.set(im.id,{...im,kind:'image',rotation:0,opacity:1,originalRect:im.rect});
    const grouped = new Set<string>();
    const changed = new Set(edits.map(i=>i.id));
    for(const draft of [...edits,active]){
      if(draft?.kind==='text')draft.sourceIds?.forEach(id=>grouped.add(id));
    }
    for(const p of paragraphs) {
      // 保持已改对象的编辑粒度，切换段落/逐行时不能重复显示或丢掉草稿。
      if(!changed.has(p.id) && (!e.paragraphMode || p.sourceIds.some(id=>changed.has(id)||grouped.has(id))))continue;
      p.sourceIds.forEach(id=>grouped.add(id));
      items.set(p.id,{...p,kind:'text',align:'left',spacing:0,fixedWidth:true,originalRect:p.rect});
    }
    for(const t of texts)if(!grouped.has(t.id))items.set(t.id,{...t,kind:'text',align:'left',spacing:0,lineHeight:1.25,originalRect:t.rect});
  }
  for(const i of edits)items.set(i.id,i);
  if(active)items.set(active.id,active);
  if(drag?.preview)items.set(drag.item.id,drag.preview);
  const masks=edits.filter(i=>i.originalRect);
  if(active?.kind==='text'&&active.originalRect&&!masks.some(i=>i.id===active.id))masks.push(active);
  if(drag?.preview?.kind==='image'&&drag.item.originalRect&&!masks.some(i=>i.id===drag.item.id))masks.push(drag.item);
  const mask=JSON.stringify({scale,text:masks.flatMap(i=>i.kind==='text'?(i.originalRects??[i.originalRect]):[]),
    images:masks.filter(i=>i.kind==='image').map(i=>i.originalRect)});
  const selectMode=e.enabled&&e.tool==='select';
  const focus=(item:ObjectEdit,caret?:number)=>e.select({
    item:item.kind==='text'?layout(item,width,height):item,width,height,caret,
  });
  function start(ev:PointerEvent<HTMLDivElement>,item:ObjectEdit,handle:string) {
    if(ev.button!==0||!selectMode)return;
    ev.stopPropagation();ev.preventDefault();
    if(handle==='type'&&item.kind==='text') {
      if(ev.shiftKey&&!e.paragraphMode&&active?.kind==='text'&&active.id!==item.id){
        const group=manualParagraph(active,item,Array.from(items.values()),width,height);
        if(!group||edits.some(i=>group.sourceIds.includes(i.id))){
          e.error('请在编辑前选择同一栏的首行和末行。已修改的行可先还原。');
          return;
        }
        focus(group,0);
        return;
      }
      const bounds=ev.currentTarget.getBoundingClientRect();
      const original=item.sourceStarts && item.originalRects && !edits.some(i=>i.id===item.id);
      const lines=(item.wrapped??item.text).split('\n');
      const clickY=(ev.clientY-bounds.top)/zoom;
      let index=clamp(Math.floor(clickY/(item.fontSize*item.lineHeight)),0,lines.length-1);
      if(original){
        // 首次点击按原 PDF 行的实际位置定位插入点，不按重排后的行号猜测。
        const y=item.rect[1]+clickY/height;
        const distances=item.originalRects!.map(r=>Math.abs((r[1]+r[3])/2-y));
        index=distances.indexOf(Math.min(...distances));
      }
      const line=original?item.text.slice(item.sourceStarts![index],item.sourceStarts![index+1]).trimEnd():lines[index];
      const margin=original?(item.originalRects![index][0]-item.rect[0])*width:
        (index===0&&item.align==='left'?item.firstIndent??0:0)+(bounds.width/zoom-textWidth(item,line))*({left:0,center:.5,right:1}[item.align]);
      const x=(ev.clientX-bounds.left)/zoom-margin;
      let n=0,prev=0;
      for(const char of line){
        const end=textWidth(item,line.slice(0,n+char.length));
        if((prev+end)/2>x)break;
        n+=char.length;prev=end;
      }
      if(original){focus(item,item.sourceStarts![index]+n);return}
      let offset=0;
      for(const prev of lines.slice(0,index)){
        offset+=prev.length;
        if(item.text[offset]==='\n')offset++;
      }
      focus(item,offset+n);
      return;
    }
    focus(item);
    ev.currentTarget.setPointerCapture(ev.pointerId);
    setDrag({x:ev.clientX,y:ev.clientY,item,handle});
  }
  function move(ev:PointerEvent){
    if(!drag)return;
    const {item,handle}=drag,[l,t,r,b]=item.rect;
    const dx=(ev.clientX-drag.x)/(width*zoom),dy=(ev.clientY-drag.y)/(height*zoom);
    if(!drag.preview&&Math.abs(ev.clientX-drag.x)+Math.abs(ev.clientY-drag.y)<2)return;
    let rect:Box;
    if(handle==='move')rect=place(l+dx,t+dy,r-l,b-t);
    else {
      const left=handle.includes('w'),top=handle.includes('n');
      const maxW=left?r:1-l,maxH=top?b:1-t;
      let w=clamp(r-l+(left?-dx:dx),8/width,maxW);
      let h=clamp(b-t+(top?-dy:dy),8/height,maxH);
      if(item.kind==='text')h=b-t;
      if(item.kind==='image'&&e.locked&&!ev.shiftKey){
        const f=Math.abs(dx/(r-l))>Math.abs(dy/(b-t))?w/(r-l):h/(b-t);
        const scale=Math.min(maxW/(r-l),maxH/(b-t),f);
        w=(r-l)*scale;h=(b-t)*scale;
      }
      rect=place(left?r-w:l,top?b-h:t,w,h);
    }
    const preview=item.kind==='text'?layout({...item,rect,fixedWidth:handle==='e'||item.fixedWidth},width,height):{...item,rect};
    setDrag({...drag,preview});
  }
  function insert(ev:PointerEvent<HTMLDivElement>){
    if(ev.target!==ev.currentTarget||ev.button!==0)return;
    if(e.tool==='select'){e.select(null);return}
    ev.preventDefault();
    const bounds=ev.currentTarget.getBoundingClientRect();
    const x=(ev.clientX-bounds.left)/bounds.width,y=(ev.clientY-bounds.top)/bounds.height;
    const common={id:key(),page:num};
    let item:ObjectEdit;
    if(e.tool==='text') {
      item={...common,kind:'text',text:'',fontSize:13,fontKey:'yahei',colorHex:'#111827',
        align:'left',spacing:0,lineHeight:1.25,fixedWidth:true,rect:place(x,y,.28,16.25/height)};
    } else {
      const w=Math.min(.3,.4*height*e.tool.ratio/width),h=w*width/height/e.tool.ratio;
      item={...common,kind:'image',imageDataUrl:e.tool.url,opacity:1,rotation:0,rect:place(x-w/2,y-h/2,w,h)};
      e.change(item);
    }
    e.changeTool('select');focus(item);
  }
  // 段落增加行数时，提示可能的遮挡，不主动改动其他段落和栏位。
  function overflow(item:TextItem) {
    if(!item.originalRects || !item.originalRect || !item.text.trim())return '';
    const [l,t,r]=item.rect;
    const h=(item.wrapped??item.text).split('\n').length*item.lineHeight*item.fontSize/height;
    const bottom=t+h;
    if(bottom>1.001)return '段落超出页底';
    if(bottom<=item.originalRect[3]+.35*item.fontSize/height)return '';
    for(const other of items.values()){
      if(other.id===item.id || other.deleted)continue;
      const [x,y,right]=other.rect;
      if(y>=item.originalRect[3]-.35*item.fontSize/height && y<bottom-.25*item.fontSize/height &&
        Math.min(r,right)-Math.max(l,x)>.3*item.fontSize/width)return '段落可能与下方内容重叠';
    }
    return '';
  }
  function fit(item:TextItem) {
    const source=item.originalRect!;
    let lo=10, hi=Math.floor(item.fontSize*10), result:TextItem|undefined;
    while(lo<=hi){
      const mid=Math.floor((lo+hi)/2);
      const candidate=layout({...item,rect:source,fontSize:mid/10,firstIndent:(item.firstIndent??0)*mid/10/item.fontSize},width,height);
      const h=(candidate.wrapped??candidate.text).split('\n').length*candidate.lineHeight*candidate.fontSize;
      if(h<=(source[3]-source[1])*height+.25*candidate.fontSize){result=candidate;lo=mid+1}
      else hi=mid-1;
    }
    if(result)e.change(result);
    else e.error('文字过长，请缩短内容或调整文本框位置。');
  }
  return <>
    {masks.length>0&&<CleanBackground base={base} mask={mask}/>}
    <div className={'object-layer '+(e.enabled?(selectMode?'selecting':'placing'):'preview')}
      onPointerDown={insert} onPointerMove={move}
      onPointerUp={()=>{if(drag?.preview)e.change(drag.preview);setDrag(null)}} onPointerCancel={()=>setDrag(null)}>
      {Array.from(items.values()).map(raw=>{
        const selected=active?.id===raw.id;
        const modified=edits.some(i=>i.id===raw.id)||drag?.preview?.id===raw.id;
        if(raw.deleted||(!selected&&raw.kind==='text'&&!raw.text))return null;
        const item=raw;
        const [l,t,r,b]=item.rect;
        const isText=item.kind==='text';
        const conflict=selectMode && isText && modified ? overflow(item) : '';
        return <div key={item.id} data-object={item.id} data-lines={item.kind==='text'?item.originalRects?.length:undefined} className={'page-object '+item.kind+(selected?' selected':'')+(modified?' changed':'')}
          style={boxStyle(item.rect)} onPointerDown={ev=>{
            if(selected&&isText)return;
            start(ev,item,isText?'type':'move')
          }}>
          {isText?(selected||modified?<TextView item={item} zoom={zoom} width={width} height={height} editing={selected}/>:null):
            modified?<ImageView item={item} base={base} aspect={(r-l)*width/((b-t)*height)}/>:null}
          {conflict&&isText&&<div className="flow-warning" style={t*height*zoom<32?{top:'100%'}:{}}
            onPointerDown={ev=>ev.stopPropagation()}>
            {conflict}
            <button type="button" title="缩小字号以适应原段落范围" onClick={()=>{focus(item);fit(item)}}>缩至原框</button>
          </div>}
          {selected&&<>
            {isText&&<div className="move-grip" title="拖动文字" style={t*height*zoom<24?{top:'100%'}:{}} onPointerDown={ev=>start(ev,item,'move')}><Move size={13}/></div>}
            {(isText?['e']:['nw','ne','sw','se']).map(pos=><div key={pos} title={isText?'调整文本框宽度':'拖动缩放，按住 Shift 自由缩放'}
              className={'size-grip '+pos} onPointerDown={ev=>start(ev,item,pos)}/>)}
          </>}
        </div>
      })}
      {e.enabled&&ready&&(!texts.length||skipped>0)&&<span className="edit-page-note">
        {skipped?'竖排或旋转文字暂不支持直接修改':images.length?'未检测到文字层，可先运行 OCR 或添加文字':'此页可添加文字或图片'}
      </span>}
    </div>
  </>;
}
