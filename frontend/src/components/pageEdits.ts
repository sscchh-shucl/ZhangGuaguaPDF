import { createContext, useContext, useEffect, useState } from 'react';

export type Box = [number, number, number, number];
interface Item {
  id: string;
  page: number;
  rect: Box;
  originalRect?: Box;
  deleted?: boolean;
}
export interface TextItem extends Item {
  kind: 'text';
  text: string;
  fontKey: string;
  fontSize: number;
  colorHex: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  align: 'left' | 'center' | 'right';
  lineHeight: number;
  spacing: number;
  baseline?: number;
  firstIndent?: number;
  originalRects?: Box[];
  sourceIds?: string[];
  joinedIds?: string[];
  sourceStarts?: number[];
  fixedWidth?: boolean;
  wrapped?: string;
}
export interface Picture extends Item {
  kind: 'image';
  imageDataUrl?: string;
  rotation: number;
  opacity: number;
}
export type ObjectEdit = TextItem | Picture;
export const families: Record<string, string> = {
  yahei: 'Microsoft YaHei', simsun: 'SimSun', simhei: 'SimHei', kaiti: 'KaiTi',
  fangsong: 'FangSong', helv: 'Arial', tiro: 'Times New Roman', cour: 'Courier New',
};
export const clamp = (n: number, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, n));
export const key = () => crypto.randomUUID();
export const boxStyle = ([l,t,r,b]: Box) => ({
  left: l*100+'%', top: t*100+'%', width: (r-l)*100+'%', height: (b-t)*100+'%',
});
export function place(x: number, y: number, w: number, h: number): Box {
  const l = clamp(x,0,1-w), t = clamp(y,0,1-h);
  return [l,t,Math.min(1,l+w),Math.min(1,t+h)];
}
const measure = document.createElement('canvas').getContext('2d')!;
export function textWidth(t: TextItem, line: string) {
  measure.font = (t.italic ? 'italic ' : '')+(t.bold ? 'bold ' : '')+t.fontSize+'px "'+families[t.fontKey]+'"';
  return measure.measureText(line).width + t.spacing * Math.max(0,Array.from(line).length-1);
}
// Chromium 的 hard wrap 使用与页面输入框相同的字体排版，把实际软换行带入 PDF。
export function flowStyle(t: TextItem) {
  return {
    fontFamily:'"'+families[t.fontKey]+'","Microsoft YaHei",sans-serif',
    fontWeight:t.bold?'700':'400',fontStyle:t.italic?'italic':'normal',
    fontSize:t.fontSize+'px',letterSpacing:t.spacing+'px',lineHeight:(t.fontSize*t.lineHeight)+'px',
    textIndent:(t.align==='left' ? t.firstIndent??0 : 0)+'px',
    wordBreak:'normal',overflowWrap:'anywhere',lineBreak:'strict',textRendering:'geometricPrecision',fontKerning:'none',
  } as const;
}
function wrapLines(t: TextItem, width: number) {
  const form=document.createElement('form');
  const field=document.createElement('textarea');
  field.name='value';
  field.wrap='hard';
  field.cols=1;
  field.value=t.text;
  form.style.cssText='position:fixed;visibility:hidden;left:-10000px;top:0;pointer-events:none';
  Object.assign(field.style,{
    ...flowStyle(t),width:width+'px',padding:'0',border:'0',overflow:'hidden',whiteSpace:'pre-wrap',
  });
  form.append(field); document.body.append(form);
  try { return String(new FormData(form).get('value')).replace(/\r/g,'') }
  finally {form.remove()}
}
export function layout(t: TextItem, width: number, height: number): TextItem {
  const [x,y,r] = t.rect;
  const indent=t.align==='left'?t.firstIndent??0:0;
  const minWidth=indent+t.fontSize+1;
  const natural=t.fixedWidth?minWidth:Math.max(minWidth,...t.text.split('\n').map(line=>textWidth(t,line)+2));
  const right=Math.min(1,Math.max(r,x+natural/width));
  const wrapped=t.fixedWidth || natural>(right-x)*width+.01 ? wrapLines(t,(right-x)*width) : t.text;
  const h = wrapped.split('\n').length*t.fontSize*t.lineHeight;
  return {...t,wrapped,rect:[x,y,right,Math.min(1,y+h/height)]};
}
// 识别不完整时允许用户在逐行模式下指定段落首尾。只取同一栏的原始行。
export function manualParagraph(first:TextItem,last:TextItem,objects:ObjectEdit[],width:number,height:number) {
  const top=Math.min(first.rect[1],last.rect[1]),bottom=Math.max(first.rect[1],last.rect[1]);
  const start=Math.min(first.rect[0],last.rect[0]);
  const tolerance=3.1*first.fontSize/width;
  const rows=objects.filter((i):i is TextItem=>i.kind==='text' && !!i.originalRect && !i.deleted &&
    i.rect[1]>=top && i.rect[1]<=bottom && Math.abs(i.rect[0]-start)<=tolerance)
    .sort((a,b)=>a.rect[1]-b.rect[1]);
  if(rows.length<2 || !rows.includes(first) || !rows.includes(last) || rows.some(i=>i.sourceIds))return null;
  const head=rows[0],tail=rows[rows.length-1];
  const rect:Box=[Math.min(...rows.map(i=>i.rect[0])),top,Math.max(...rows.map(i=>i.rect[2])),tail.rect[3]];
  const sourceStarts:number[]=[];
  let value='';
  for(const [idx,row] of rows.entries()){
    if(idx && (row.rect[1]-rows[idx-1].rect[1])*height<.45*head.fontSize)return null;
    if(/[a-z0-9,.;:!?)]$/i.test(value) && /^[a-z0-9(]/i.test(row.text))value+=' ';
    sourceStarts.push(value.length);
    value+=row.text;
  }
  return {
    ...head,id:key(),text:value,originalRect:rect,rect,sourceStarts,fixedWidth:true,
    originalRects:rows.map(i=>i.originalRect!),sourceIds:rows.map(i=>i.id),
    firstIndent:(head.rect[0]-rect[0])*width,
    lineHeight:Number(clamp((bottom-top)*height/(rows.length-1)/head.fontSize,.9,2.5).toFixed(2)),
  };
}

export async function loadPicture(file: File) {
  if(file.size > 20*1024*1024) throw Error('图片不能超过 20 MB');
  const reader = new FileReader();
  const url = await new Promise<string>((resolve,reject) => {
    reader.onerror = () => reject(Error('图片读取失败'));
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(file);
  });
  const img = new Image();
  img.src = url;
  await img.decode();
  return {url, ratio: img.naturalWidth/img.naturalHeight};
}

type History = { past: ObjectEdit[][]; items: ObjectEdit[]; future: ObjectEdit[][] };
const empty: History = {past:[],items:[],future:[]};
type Focus = { item: ObjectEdit; width:number; height:number; caret?: number };
export function usePageEdits(doc: string | null, enabled: boolean, error: (message:string)=>void) {
  const [records,setRecords] = useState<Record<string,History>>({});
  const history = records[doc ?? ''] ?? empty;
  const [modes,setModes] = useState<Record<string,boolean>>({});
  const flow = !!doc && !!modes[doc];
  function setFlow(next:boolean) {
    if (!doc || history.items.length) return;
    changeTool('select');
    setParagraphMode(true);
    set(()=>empty);
    setModes(prev=>({...prev,[doc]:next}));
  }
  const [focus,select] = useState<Focus|null>(null);
  const [tool,setTool] = useState<'select'|'text'|{url:string;ratio:number}>('select');
  const [paragraphMode,setParagraphMode]=useState(true);
  const [locked,setLocked] = useState(true);
  const active = focus && (history.items.find(i=>i.id===focus.item.id) ?? focus.item);
  function changeTool(next: typeof tool) { select(null); setTool(next); }
  useEffect(()=>{select(null); setTool('select')},[doc,enabled]);
  function set(update: (h: History)=>History) {
    if (doc) setRecords(prev=>({...prev,[doc]:update(prev[doc]??empty)}));
  }
  function change(next: ObjectEdit, remove=false) {
    const item = next.kind==='text' && focus?.item.id===next.id
      ? layout(next,focus.width,focus.height) : next;
    set(h=>{
      const merged=item.kind==='text'?item.joinedIds:undefined;
      const items=h.items.filter(i=>i.id!==item.id&&!merged?.includes(i.id));
      if(!remove) items.push(item);
      return {past:[...h.past.slice(-79),h.items], items, future:[]};
    });
  }
  function discard() {
    if(!active) return;
    change({...active,deleted:true},!active.originalRect);
    select(null);
  }
  function reset() { if(active) change(active,true); select(null); }
  function step(redo: boolean) {
    const stack=redo?history.future:history.past;
    if(!stack.length) return;
    const items=stack[stack.length-1];
    set(h=>redo ? {past:[...h.past,h.items],items,future:h.future.slice(0,-1)}
      : {past:h.past.slice(0,-1),items,future:[...h.future,h.items]});
    if(active?.kind!=='text'||!items.some(i=>i.id===active.id&&!i.deleted))select(null);
  }
  function clear() {set(()=>empty);select(null)}
  const pending=history.items.filter(i=>i.originalRect || i.kind==='image' || i.text.trim());
  const texts=pending.filter((i):i is TextItem=>i.kind==='text');
  const images=pending.filter((i):i is Picture=>i.kind==='image');
  const payload={
    flow: flow && texts.length>0,
    textEdits:texts.filter(i=>i.originalRect).map(i=>({...i,originalRect:i.originalRect!,newText:i.deleted?'':i.wrapped??i.text})),
    addedTexts:texts.filter(i=>!i.originalRect).map(i=>({...i,text:i.wrapped??i.text})),
    addedImages:images.filter(i=>!i.deleted).map(i=>({...i,sourceRect:i.originalRect,stretch:true})),
    deletedImages:images.filter(i=>i.originalRect).map(i=>({page:i.page,rect:i.originalRect!})),
  };
  return {flow,setFlow,history,active,focus,select,paragraphMode,setParagraphMode,tool,changeTool,locked,setLocked,change,discard,reset,step,clear,
    payload,count:pending.length,error,enabled};
}
export const EditorContext = createContext<ReturnType<typeof usePageEdits>|null>(null);
export const useEditor = () => useContext(EditorContext)!;
