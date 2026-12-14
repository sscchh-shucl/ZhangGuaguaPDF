import { useEffect, useRef } from 'react';
import { AlignCenter, AlignLeft, AlignRight, Bold, Italic, Underline, Strikethrough,
  Lock, Unlock, RotateCw, RotateCcw, RefreshCcw, Trash2, Undo2, Redo2, ImagePlus,
  MousePointer2, Type, ImageUp, Check } from 'lucide-react';
import { clamp, loadPicture, place, useEditor } from './pageEdits';

export function EditTools({otherEdits,ready}:{otherEdits:boolean;ready:boolean}) {
  const e=useEditor();
  const input=useRef<HTMLInputElement>(null);
  return <div className="rgroup">
    <button className={'rbtn '+(e.flow?'active':'')} aria-pressed={e.flow}
      disabled={!ready || !!e.count || (!e.flow && otherEdits)}
      title={e.count || otherEdits?'请先保存或撤销待处理的修改':'正文和图片随文字增删跨页移动'}
      onClick={()=>e.setFlow(!e.flow)}>跨页重排</button>
    {!e.flow && <><button className={'rbtn '+(e.tool==='select'?'active':'')} onClick={()=>e.changeTool('select')}><MousePointer2 size={15}/>编辑对象</button>
    <div className="edit-unit" aria-label="文字编辑范围" role="group">
      {[true,false].map(mode=><button key={String(mode)} type="button"
        className={'rbtn '+(e.paragraphMode===mode?'active':'')} aria-pressed={e.paragraphMode===mode}
        title={mode?'整段编辑，增删文字自动重排':'仅编辑所点的行，适合表格或独立短句'}
        onClick={()=>{e.changeTool('select');e.setParagraphMode(mode)}}>{mode?'段落':'逐行'}</button>)}
    </div>
    <button className={'rbtn '+(e.tool==='text'?'active':'')} onClick={()=>e.changeTool('text')}><Type size={15}/>添加文字</button>
    <button className={'rbtn '+(typeof e.tool==='object'?'active':'')} onClick={()=>input.current?.click()}><ImagePlus size={15}/>插入图片</button>
    <input hidden type="file" ref={input} accept=".png,.jpg,.jpeg,.webp" onChange={async ev=>{
      const file=ev.target.files?.[0]; ev.target.value='';
      if(file) try {e.changeTool(await loadPicture(file))} catch {e.error('请选择不超过 20 MB 的有效图片')}
    }}/>
    </>}
    <span className="rdiv"/>
    <button className="rbtn" title="撤销 Ctrl+Z" disabled={!e.history.past.length} onClick={()=>e.step(false)}><Undo2 size={15}/>撤销</button>
    <button className="rbtn" title="重做 Ctrl+Y" disabled={!e.history.future.length} onClick={()=>e.step(true)}><Redo2 size={15}/>重做</button>
  </div>;
}

function NumberField({label,value,min,max,step=1,update}:{
  label:string; value:number; min:number; max:number; step?:number; update:(v:number)=>void
}) {
  const field=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if(field.current && field.current!==document.activeElement) field.current.value=String(value);
  },[value]);
  return <label>{label}<input ref={field} type="number" aria-label={label} key={label}
    min={min} max={max} step={step} defaultValue={value}
    onChange={ev=>{const v=ev.currentTarget.valueAsNumber;if(v>=min&&v<=max)update(v)}}
    onBlur={ev=>{ev.target.value=String(value)}}
    onKeyDown={ev=>{if(ev.key==='Enter')ev.currentTarget.blur()}}/></label>;
}

export function EditToolbar({save}:{save:()=>void}) {
  const e=useEditor(), a=e.active;
  const replace=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    function keydown(ev:KeyboardEvent) {
      if(ev.isComposing || ev.defaultPrevented) return;
      const mod=ev.ctrlKey||ev.metaKey, k=ev.key.toLowerCase();
      const input=ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement;
      if(mod && k==='s') {ev.preventDefault();save();return}
      if(input) return;
      if(mod && (k==='z'||k==='y')) {ev.preventDefault();e.step(k==='y'||ev.shiftKey);return}
      if(k==='escape') {e.changeTool('select');return}
      if(a?.kind==='image' && (k==='delete'||k==='backspace')) {ev.preventDefault();e.discard()}
    }
    window.addEventListener('keydown',keydown);
    return ()=>window.removeEventListener('keydown',keydown);
  });
  function rotate(by:number) {
    if(a?.kind!=='image'||!e.focus)return;
    const [l,t,r,b]=a.rect,ratio=e.focus.width/e.focus.height;
    const w=(b-t)/ratio,h=(r-l)*ratio,fit=Math.max(w,h,1);
    e.change({...a,rotation:(a.rotation+by+360)%360,rect:place((l+r-w/fit)/2,(t+b-h/fit)/2,w/fit,h/fit)});
  }
  return <div className="edit-strip" role="toolbar" aria-label="对象格式" key={a?.id}
    onMouseDown={event=>{if((event.target as HTMLElement).closest('button')) event.preventDefault()}}>
    {!a && <span className="edit-help">{e.flow?'跨页段落可点页末正文，再选「接上下一页」。也可按住 Shift 点末段，合并后沿用首段格式。':e.tool==='select'?(e.paragraphMode?'单击段内任意一行，增删文字会自动换行。表格或独立短句可切换到「逐行」。':'单击一行修改。若要手动组合段落，先点首行，再按住 Shift 点同栏末行。'):
      e.tool==='text'?'单击页面放置文本框，按 Enter 换行。':'单击页面放置图片，拖动角点调整大小。'}</span>}
    {a?.kind==='text' && <>
      {!a.originalRects&&!e.paragraphMode&&a.originalRect&&<span className="edit-count">Shift + 点末行合段</span>}
      {a.originalRects && <span className="edit-count">段落 · {(a.wrapped??a.text).split('\n').length} 行</span>}
      <select aria-label="字体" value={a.fontKey} onChange={ev=>e.change({...a,fontKey:ev.target.value})}>
        {Object.entries({yahei:'微软雅黑',simsun:'宋体',simhei:'黑体',kaiti:'楷体',fangsong:'仿宋',helv:'Arial',tiro:'Times New Roman',cour:'Courier New'}).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select>
      <NumberField label="字号" value={a.fontSize} min={1} max={288} step={.5} update={fontSize=>e.change({...a,fontSize,firstIndent:Math.min(1000,(a.firstIndent??0)*fontSize/a.fontSize)})}/>
      <input type="color" aria-label="文字颜色" title="文字颜色" value={a.colorHex} onChange={ev=>e.change({...a,colorHex:ev.target.value})}/>
      <span className="rdiv"/>
      {([['bold','粗体 Ctrl+B',Bold],['italic','斜体 Ctrl+I',Italic],['underline','下划线 Ctrl+U',Underline],['strike','删除线',Strikethrough]] as const)
        .map(([k,title,Icon])=><button key={k} title={title} aria-label={title} aria-pressed={!!a[k]} onClick={()=>e.change({...a,[k]:!a[k]})}><Icon size={16}/></button>)}
      <span className="rdiv"/>
      {([['left','左对齐',AlignLeft],['center','居中',AlignCenter],['right','右对齐',AlignRight]] as const).map(([align,title,Icon])=>
        <button key={align} title={title} aria-label={title} aria-pressed={a.align===align} onClick={()=>e.change({...a,align})}><Icon size={16}/></button>)}
      <NumberField label="字距" value={a.spacing} min={-3} max={30} step={.5} update={spacing=>e.change({...a,spacing})}/>
      <NumberField label="行距" value={a.lineHeight} min={.8} max={3} step={.05} update={lineHeight=>e.change({...a,lineHeight})}/>
    </>}
    {a?.kind==='image' && <>
      <button onClick={()=>replace.current?.click()}><ImageUp size={16}/>替换图片</button>
      <input hidden type="file" ref={replace} accept=".png,.jpg,.jpeg,.webp" onChange={async ev=>{
        const file=ev.target.files?.[0];ev.target.value='';
        if(!file||!e.focus)return;
        try {
          const {url,ratio}=await loadPicture(file);
          const [l,t,r,b]=a.rect,w=Math.min(r-l,(b-t)*e.focus.height*ratio/e.focus.width);
          const h=w*e.focus.width/ratio/e.focus.height;
          e.change({...a,imageDataUrl:url,rotation:0,rect:place((l+r-w)/2,(t+b-h)/2,w,h)});
        } catch {e.error('请选择不超过 20 MB 的有效图片')}
      }}/>
      <button onClick={()=>rotate(-90)}><RotateCcw size={15}/>左转</button>
      <button onClick={()=>rotate(90)}><RotateCw size={15}/>右转</button>
      <button aria-pressed={e.locked} onClick={()=>e.setLocked(!e.locked)}>{e.locked?<Lock size={14}/>:<Unlock size={14}/>}锁定比例</button>
      <label>不透明度<input type="range" min="10" max="100" value={Math.round(a.opacity*100)}
        onChange={ev=>e.change({...a,opacity:clamp(Number(ev.target.value)/100,.1)})}/>{Math.round(a.opacity*100)}%</label>
    </>}
    {a && <><span className="rdiv"/>
      {a.originalRect && <button title="还原此对象" onClick={e.reset}><RefreshCcw size={15}/>还原</button>}
      <button className="remove" onClick={e.discard}><Trash2 size={15}/>删除</button>
      <button className="finish" onClick={()=>e.select(null)}><Check size={15}/>完成</button>
    </>}
  </div>;
}
