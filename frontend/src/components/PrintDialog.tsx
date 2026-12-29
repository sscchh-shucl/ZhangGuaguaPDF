import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Maximize, Minus, Plus, Printer, RefreshCw, X } from 'lucide-react';
import type { DocumentInfo } from '../types/pdf-studio';
import type { PrinterSettings } from '../services/desktop-bridge';
import './print.css';

function parsePages(text: string, total: number) {
  const result = new Set<number>();
  for (const segment of text.split(/[,，、]/)) {
    const match = segment.trim().match(/^(\d+)(?:\s*[-–—]\s*(\d+))?$/);
    if (!match) return [];
    const start = Number(match[1]), end = Number(match[2] ?? match[1]);
    if (start < 1 || end > total || end < start) return [];
    for (let n = start; n <= end; n++) result.add(n);
  }
  return Array.from(result);
}

const modes = { size: '大小', poster: '海报', multiple: '多页', booklet: '小册子' };
type Mode = keyof typeof modes;
type Preview = {
  key: string; url: string; sides: number; label: string; pages: string;
  width: number; height: number; clipped: boolean;
};

const browserPapers = [
  { key: 'A4', width: 595.28, height: 841.89 },
  { key: 'A3', width: 841.89, height: 1190.55 },
  { key: 'A5', width: 419.53, height: 595.28 },
  { key: 'Letter', width: 612, height: 792 },
];

type Props = { doc: DocumentInfo; currentPage: number; close: () => void; submitted: () => void };

export function PrintDialog({ doc, currentPage, close, submitted }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const api = window.pywebview?.api;
  const [printers, setPrinters] = useState<string[]>([]);
  const [printer, setPrinter] = useState('');
  const [copies, setCopies] = useState('1');
  const [range, setRange] = useState('all');
  const [custom, setCustom] = useState('');
  const [index, setIndex] = useState(0);
  const [mode, setMode] = useState<Mode>('size');
  const [sizing, setSizing] = useState('fit');
  const [customScale, setCustomScale] = useState('100');
  const [posterScale, setPosterScale] = useState('180');
  const [overlap, setOverlap] = useState('5');
  const [orientation, setOrientation] = useState('auto');
  const [binding, setBinding] = useState('left');
  const [nup, setNup] = useState(4);
  const [border, setBorder] = useState(false);
  const [duplex, setDuplex] = useState('single');
  const [reverseBack, setReverseBack] = useState(false);
  const [revision, setRevision] = useState(0);
  const [paperKey, setPaperKey] = useState('');
  const [caps, setCaps] = useState<PrinterSettings | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [loaded, setLoaded] = useState('');
  const [parity, setParity] = useState('all');
  const [reverse, setReverse] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const sheet = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [pdfUrl, setPdfUrl] = useState('');
  const pages = useMemo(() => {
    if (range === 'current') return [currentPage];
    const selected = range === 'custom' ? parsePages(custom, doc.pageCount)
      : Array.from({ length: doc.pageCount }, (_, i) => i + 1);
    const filtered = selected.filter(n => parity === 'all' || n % 2 === Number(parity));
    return reverse ? filtered.reverse() : filtered;
  }, [range, custom, currentPage, doc.pageCount, parity, reverse]);
  const scale = mode === 'poster' ? Number(posterScale)
    : mode === 'size' && sizing === 'custom' ? Number(customScale) : 100;
  const invalid = !pages.length ? '请检查打印页码和奇偶页范围'
    : !(scale >= 10 && scale <= 500) ? '比例应在 10% 至 500% 之间'
    : mode === 'poster' && (!overlap || !(+overlap >= 0 && +overlap <= 30)) ? '重叠应在 0 至 30 毫米之间' : '';
  const options = { mode, sizing, scale, overlap: mode === 'poster' ? Number(overlap) : 0,
    nup, binding, border, orientation, duplex, reverseBack, paper: caps?.paper };
  const body = caps && !invalid ? JSON.stringify({ pages, options }) : '';
  const key = body + ':' + index;
  const current = preview?.key === key ? preview : null;
  const ready = !!current && loaded === current.url;
  const size = { width: (current?.width || 0) * 96 / 72, height: (current?.height || 0) * 96 / 72 };
  const fit = size.width && size.height
    ? Math.max(1, Math.floor(100 * Math.min(viewport.width / size.width, viewport.height / size.height))) : 100;
  const percent = zoom ?? Math.min(300, fit);
  const changeZoom = (value: number) => setZoom(Math.max(10, Math.min(300, value)));
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setViewport({
      width: entry.contentRect.width, height: entry.contentRect.height,
    }));
    observer.observe(sheet.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { sheet.current?.scrollTo(0, 0); }, [key]);
  useEffect(() => { setIndex(0); setPdfUrl(''); }, [body]);
  const invalidCopies = !/^[1-9]\d?$/.test(copies);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  useEffect(() => {
    let cancelled = false;
    if (api) {
      setError('');
      setPrinter('');
      setCaps(null);
      setPaperKey('');
      setDuplex('single');
      api.list_printers().then((res) => {
        if (cancelled) return;
        if (res.error || !res.names.length) {
          setError(res.error || '没有可用的打印机，请先在 Windows 中添加打印机。');
          return;
        }
        setPrinters(res.names);
        setPrinter(res.names.includes(res.default) ? res.default : res.names[0]);
      }).catch(() => !cancelled && setError('无法获取打印机列表'));
    }
    return () => { cancelled = true; };
  }, [api, revision]);

  useEffect(() => {
    if (!api) {
      const paper = browserPapers.find(p => p.key === paperKey) ?? browserPapers[0];
      setCaps({ paper: { ...paper, mx: 0, my: 0 }, duplex: false,
        hasA4: true, papers: browserPapers.map(p => ({ key: p.key, name: p.key,
          width: Math.round(p.width * 25.4 / 72), height: Math.round(p.height * 25.4 / 72) })) });
      return;
    }
    if (!printer) return;
    let cancelled = false;
    setCaps(null);
    api.printer_settings(printer, paperKey).then(result => {
      if (cancelled) return;
      if (result.error) { setError(result.error); return; }
      setCaps(result);
      if (!result.duplex) setDuplex(d => ['short', 'long'].includes(d) ? 'single' : d);
    }).catch(() => !cancelled && setError('读取打印机设置失败，请刷新'));
    return () => { cancelled = true; };
  }, [api, printer, paperKey]);

  const endpoint = '/api/documents/' + doc.id + '/print-layout';
  useEffect(() => {
    setPreviewError('');
    if (!body) { setPreview(null); return; }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(endpoint + '?side=' + index, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: ctrl.signal,
        });
        if (!response.ok) {
          const reason = (await response.json()).detail;
          throw new Error(typeof reason === 'string' ? reason : '请检查打印设置');
        }
        const blob = await response.blob();
        if (ctrl.signal.aborted) return;
        const h = (name: string) => response.headers.get('X-' + name) || '';
        setPreview({ key, url: URL.createObjectURL(blob), sides: Number(h('Sides')),
          width: Number(h('Width')), height: Number(h('Height')), label: decodeURIComponent(h('Label')),
          clipped: h('Clipped') === '1', pages: h('Pages').split(',').map(n => n === '0' ? '空白' : n).join('、') });
      } catch (err) {
        if (!ctrl.signal.aborted) setPreviewError(err instanceof Error ? err.message : '预览生成失败');
      }
    }, 140);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [body, endpoint, index, key]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);

  async function print() {
    setBusy(true);
    setError('');
    try {
      if (api) {
        const result = await api.print_pdf(doc.id, pages, printer, Number(copies), options);
        if (!result.ok) throw new Error(result.error || '打印未完成');
        submitted();
      } else {
        const res = await fetch(endpoint, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
        });
        if (!res.ok) throw new Error('无法生成打印文档，请重新打开 PDF 后重试。');
        setPdfUrl(URL.createObjectURL(await res.blob()));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '打印失败，请检查打印机');
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog className="print-dialog" ref={dialog} aria-label="打印预览"
      onCancel={e => { e.preventDefault(); if (!busy) close(); }}
      onKeyDown={e => {
        e.stopPropagation();
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') e.preventDefault();
      }}>
      <header>
        <Printer size={18} /><strong>打印</strong><span title={doc.filename}>{doc.filename}</span>
        <button disabled={busy} onClick={close} aria-label="关闭"><X size={18} /></button>
      </header>
      <section className="print-settings">
        <fieldset disabled={busy} onChange={() => { setPdfUrl(''); setError(''); }}>
          {api && <>
            <div className="print-row">
              <label>打印机<select aria-label="打印机" value={printer} onChange={e => {
                setCaps(null); setPaperKey(''); setDuplex('single'); setPrinter(e.target.value);
              }}>
                {!printers.length && <option value="">{error ? '暂无可用打印机' : '正在查找打印机…'}</option>}
                {printers.map(name => <option key={name}>{name}</option>)}
              </select></label>
              <button title="刷新打印机列表" onClick={() => setRevision(n => n + 1)}><RefreshCw size={16} /></button>
            </div>
          </>}
          <div className="print-row paper-row">
            <label>纸张尺寸<select aria-label="纸张尺寸" value={caps?.paper.key ?? ''} onChange={e => { setCaps(null); setPaperKey(e.target.value); }}>
              {!caps && <option value="">读取中…</option>}
              {caps?.papers.map(p => <option value={p.key} key={p.key}>{p.name}{p.width && p.height ? '（' + p.width + ' × ' + p.height + ' 毫米）' : ''}</option>)}
            </select></label>
            <label>方向<select disabled={mode === 'booklet'} value={mode === 'booklet' ? 'landscape' : orientation} onChange={e => setOrientation(e.target.value)}>
              <option value="auto">自动</option><option value="portrait">纵向</option><option value="landscape">横向</option>
            </select></label>
          </div>
          {caps && caps.hasA4 === false && !paperKey && <p>当前设备不提供 A4，已选用驱动默认纸张。</p>}
          {api && <>
            <div className="print-row">
              <label className="copies">份数<input type="number" min="1" max="99" value={copies} onChange={e => setCopies(e.target.value)} /></label>
              <label>双面<select aria-label="双面" value={duplex} onChange={e => setDuplex(e.target.value)}>
                <option value="single">单面打印</option>
                <option value="long" disabled={!caps?.duplex}>双面 · 长边翻转</option>
                <option value="short" disabled={!caps?.duplex}>双面 · 短边翻转</option>
                <option value="front">手动 · 仅正面</option>
                <option value="back">手动 · 仅背面</option>
              </select></label>
            </div>
            {invalidCopies && <small>请输入 1 至 99 之间的整数</small>}
            {caps && !caps.duplex && duplex === 'single' && <p>驱动未提供双面选项，可分两次打印正面和背面。</p>}
            {['long', 'short'].includes(duplex) && <p>由驱动控制翻面，如有提示请按说明重新放纸。</p>}
            {['front', 'back'].includes(duplex) && <>
              <p>先打正面，再按出纸方向重新放纸，保持相同设置打印背面。建议先试一张。</p>
              {duplex === 'back' && <label><input type="checkbox" checked={reverseBack} onChange={e => setReverseBack(e.target.checked)} />背面按相反顺序出纸</label>}
            </>}
          </>}
          <h2>打印范围</h2>
          <div className="print-row">
            <select aria-label="打印范围" value={range} onChange={e => setRange(e.target.value)}>
              <option value="all">全部 {doc.pageCount} 页</option>
              <option value="current">当前页（{currentPage}）</option>
              <option value="custom">自定义页码</option>
            </select>
            <input aria-label="自定义页码" placeholder="例如 1-3，5，8" value={range === 'custom' ? custom : ''}
              onChange={e => { setRange('custom'); setCustom(e.target.value); }} />
          </div>
          {range !== 'current' && <div className="print-row">
            <select aria-label="奇偶页" value={parity} onChange={e => setParity(e.target.value)}>
              <option value="all">奇数页和偶数页</option>
              <option value="1">仅奇数页</option>
              <option value="0">仅偶数页</option>
            </select>
            <label className="check"><input type="checkbox" checked={reverse} onChange={e => setReverse(e.target.checked)} />逆序排列原稿</label>
          </div>}
          <h2>页面大小和处理</h2>
          <div className="print-modes">
            {(Object.keys(modes) as Mode[]).map(m => <button key={m} aria-pressed={mode === m} onClick={() => {
              setMode(m);
            }}>{modes[m]}</button>)}
          </div>
          {mode === 'size' && <div className="print-row">
            <select aria-label="缩放方式" value={sizing} onChange={e => setSizing(e.target.value)}>
              <option value="fit">适合可打印区域</option>
              <option value="actual">实际大小</option>
              <option value="shrink">仅缩小过大页面</option>
              <option value="custom">自定义比例</option>
            </select>
            {sizing === 'custom' && <label>比例<input aria-label="自定义比例" type="number" min="10" max="500"
              value={customScale} onChange={e => setCustomScale(e.target.value)} />%</label>}
          </div>}
          {mode === 'poster' && <>
            <div className="print-row">
              <label>平铺比例<input type="number" min="10" max="500" value={posterScale} onChange={e => setPosterScale(e.target.value)} />%</label>
              <label>重叠<input type="number" min="0" max="30" value={overlap} onChange={e => setOverlap(e.target.value)} />毫米</label>
            </div>
            <p>从左到右、从上到下分张打印，按重叠区域拼接。建议使用单面。</p>
          </>}
          {mode === 'multiple' && <div className="print-row">
            <label>每面页数<select value={nup} onChange={e => setNup(Number(e.target.value))}>
              {[2, 4, 6, 9, 16].map(n => <option key={n}>{n}</option>)}
            </select></label>
            <label className="check"><input type="checkbox" checked={border} onChange={e => setBorder(e.target.checked)} />打印页面边框</label>
          </div>}
          {mode === 'booklet' && <>
            <label>装订方向<select value={binding} onChange={e => setBinding(e.target.value)}>
              <option value="left">左侧装订</option><option value="right">右侧装订</option>
            </select></label>
            <p>横向对折，建议双面短边翻转。{pages.length % 4 !== 0 && '末尾补 ' + (4 - pages.length % 4) + ' 个空白页。'}</p>
          </>}
          {!api && <p>请在系统打印窗口中选择相同纸张、实际大小和所需的双面方式。</p>}
        </fieldset>
        {pdfUrl && <>
          <iframe className="print-file" title="打印文件" tabIndex={-1} src={pdfUrl} onLoad={e => e.currentTarget.contentWindow?.print()} />
          <a href={pdfUrl} target="_blank" rel="noreferrer">打开已排版的 PDF</a>
        </>}
      </section>
      <section className="print-preview">
        <header><span>{current?.label || '打印预览'}</span>
          {current && <span>{Math.round(current.width * 25.4 / 72)} × {Math.round(current.height * 25.4 / 72)} 毫米</span>}
        </header>
        <div className="print-sheet" ref={sheet}>
          {current && <img alt="纸面预览" style={{ width: size.width * percent / 100 }}
            src={current.url} onLoad={() => setLoaded(current.url)} onError={() => setPreviewError('无法显示预览')} />}
          {!current && <span role="status">{invalid || previewError || error || '正在生成预览…'}</span>}
        </div>
        <div className="print-source">{current && ('原稿页码　' + current.pages)}</div>
        <div className="print-nav">
          <button disabled={!ready || !index} aria-label="上一页" onClick={() => setIndex(index - 1)}><ChevronLeft size={17} /></button>
          <span>{current ? (index+1) + ' / ' + current.sides : '—'}</span>
          <button disabled={!ready || !current || index+1 >= current.sides} aria-label="下一页" onClick={() => setIndex(index + 1)}><ChevronRight size={17} /></button>
          <span className="print-zoom">{ready ? percent + '%' : '—'}</span>
          <button title="缩小预览" disabled={!ready || percent <= 10} onClick={() => changeZoom(percent - 10)}><Minus size={16} /></button>
          <button title="放大预览" disabled={!ready || percent >= 300} onClick={() => changeZoom(percent + 10)}><Plus size={16} /></button>
          <button title="适合整页" disabled={!ready} onClick={() => setZoom(null)}><Maximize size={16} /></button>
        </div>
      </section>
      <footer>
        {error ? <small role="alert">{error}</small> : current?.clipped ?
          <small>超出可打印区域的内容会被裁切，可改选“适合可打印区域”。</small> :
          <span>已选 {pages.length} 页{current && '　·　每份输出 ' + current.sides + ' 面'}</span>}
        <button disabled={busy} onClick={close}>取消</button>
        <button className="print-submit" onClick={print} disabled={busy || !ready || !!previewError || (!!api && (!printer || invalidCopies))}>
          {busy ? '处理中…' : '打印'}
        </button>
      </footer>
    </dialog>
  );
}
