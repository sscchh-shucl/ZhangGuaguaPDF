import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, FileText, Maximize, Minus, Plus, Printer, Scan } from 'lucide-react';
import type { DocumentInfo } from '../types/pdf-studio';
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
  const [loaded, setLoaded] = useState(0);
  const [parity, setParity] = useState('all');
  const [reverse, setReverse] = useState(false);
  const [zoom, setZoom] = useState<number | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const sheet = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(0);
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
  const page = pages[index];
  const ready = !!page && loaded === page && failed !== page;
  // 预览图采用每点 1.5 像素，100% 对应屏幕每英寸 96 像素。
  const fit = size.width && size.height
    ? Math.max(1, Math.floor(100 * Math.min(viewport.width / size.width, viewport.height / size.height))) : 100;
  const percent = zoom ?? fit;
  const changeZoom = (value: number) => setZoom(Math.max(10, Math.min(300, value)));
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setViewport({
      width: entry.contentRect.width, height: entry.contentRect.height,
    }));
    observer.observe(sheet.current!);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { sheet.current?.scrollTo(0, 0); }, [page]);
  const invalidCopies = !/^[1-9]\d?$/.test(copies);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    let cancelled = false;
    if (api) {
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
    return () => { cancelled = true; el.close(); };
  }, [api]);

  useEffect(() => () => { if (pdfUrl) URL.revokeObjectURL(pdfUrl); }, [pdfUrl]);

  async function print() {
    setBusy(true);
    setError('');
    try {
      if (api) {
        const result = await api.print_pdf(doc.id, pages, printer, Number(copies));
        if (!result.ok) throw new Error(result.error || '打印未完成');
        submitted();
      } else {
        const res = await fetch('/api/documents/' + doc.id + '/print', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(pages),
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
      <section className="print-settings">
        <header>
          <button disabled={busy} onClick={close} title="返回文档 (Esc)" aria-label="返回文档"><ArrowLeft size={22} /></button>
          <h1>打印</h1>
        </header>
        <fieldset disabled={busy} onChange={() => setPdfUrl('')}>
          <div className="print-command">
            <button className="print-submit" onClick={print}
              disabled={busy || !ready || (!!api && (!printer || invalidCopies))}>
              <Printer size={31} strokeWidth={1.45} />
              {busy ? '正在处理…' : '打印'}
            </button>
            {api && <label>份数<input type="number" min="1" max="99" value={copies} onChange={e => setCopies(e.target.value)} /></label>}
            <span>已选 {pages.length} 页</span>
          </div>
          {invalidCopies && <small>请输入 1 至 99 之间的整数</small>}
          {error && <small role="alert">{error}</small>}
          {pdfUrl && <>
            <iframe className="print-file" title="打印文件" tabIndex={-1} src={pdfUrl} onLoad={e => e.currentTarget.contentWindow?.print()} />
            <a href={pdfUrl} target="_blank" rel="noreferrer">未弹出打印窗口？打开所选页面打印</a>
          </>}
          <h2>打印机</h2>
          {api ? <label className="print-picker">
            <Printer size={22} strokeWidth={1.5} />
            <select aria-label="打印机" value={printer} onChange={e => setPrinter(e.target.value)}>
              {!printers.length && <option value="">{error ? '暂无可用打印机' : '正在读取打印机…'}</option>}
              {printers.map(name => <option key={name}>{name}</option>)}
            </select>
          </label> : <p>在下一步选择打印机、纸张和份数。</p>}
          <h2>打印范围</h2>
          <label className="print-picker">
            <FileText size={22} strokeWidth={1.5} />
            <select aria-label="打印范围" value={range} onChange={e => { setRange(e.target.value); setIndex(0); }}>
              <option value="all">全部页面（共 {doc.pageCount} 页）</option>
              <option value="current">当前页（第 {currentPage} 页）</option>
              <option value="custom">自定义页码</option>
            </select>
          </label>
          <label className="print-row">页码
            <input aria-label="自定义页码" placeholder="例如 1-3，5，8" value={range === 'custom' ? custom : ''}
              onChange={e => { setRange('custom'); setCustom(e.target.value); setIndex(0); }} />
          </label>
          {range !== 'current' && <div className="print-row">
            <select aria-label="奇偶页" value={parity} onChange={e => { setParity(e.target.value); setIndex(0); }}>
              <option value="all">奇数页和偶数页</option>
              <option value="1">仅奇数页</option>
              <option value="0">仅偶数页</option>
            </select>
            <label><input type="checkbox" checked={reverse} onChange={e => { setReverse(e.target.checked); setIndex(0); }} />逆序打印</label>
          </div>}
          {!pages.length && <small>没有可打印的页面，请检查页码范围和奇偶页设置。</small>}
          {api && <>
            <h2>纸张与缩放</h2>
            <div className="print-paper"><Scan size={22} strokeWidth={1.5} />
              <div>适合可打印区域<p>默认纸张，自动匹配横向或纵向</p></div>
            </div>
          </>}
        </fieldset>
        <button className="print-cancel" disabled={busy} onClick={close}>取消</button>
      </section>
      <section className="print-preview">
        <header>
          <span title={doc.filename}>{doc.filename}</span>
          {ready && <span>原稿　{Math.round(size.width * 25.4 / 96)} × {Math.round(size.height * 25.4 / 96)} 毫米</span>}
        </header>
        <div className="print-sheet" ref={sheet}>
          {page && <img key={page} alt={'第 ' + page + ' 页'}
            style={{ display: ready ? 'block' : 'none', width: size.width * percent / 100 }}
            src={'/api/documents/' + doc.id + '/preview/' + page + '?scale=1.5'}
            onLoad={e => {
              const { naturalWidth, naturalHeight } = e.currentTarget;
              setSize({ width: naturalWidth * 96 / 108, height: naturalHeight * 96 / 108 });
              setLoaded(page);
              setFailed(0);
            }} onError={() => setFailed(page)} />}
          {!ready && <span role="status">
            {!page ? '未选择页面' : failed === page ? '预览加载失败，请重新打开文件' : '正在加载预览…'}
          </span>}
        </div>
        <footer className="print-nav">
          <button disabled={index === 0 || !page} aria-label="上一页" onClick={() => setIndex(index - 1)}><ChevronLeft size={18} /></button>
          <span>{page ? '第 ' + page + ' 页' : '—'}</span>
          <button disabled={index >= pages.length - 1} aria-label="下一页" onClick={() => setIndex(index + 1)}><ChevronRight size={18} /></button>
          <span className="print-zoom">{ready ? percent + '%' : '—'}</span>
          <button title="缩小预览" disabled={!ready || percent <= 10} onClick={() => changeZoom(percent - 10)}><Minus size={16} /></button>
          <input type="range" aria-label="预览缩放" min="10" max="300" value={percent} disabled={!ready}
            onChange={e => changeZoom(Number(e.target.value))} />
          <button title="放大预览" disabled={!ready || percent >= 300} onClick={() => changeZoom(percent + 10)}><Plus size={16} /></button>
          <button title="适合整页" disabled={!ready} onClick={() => setZoom(null)}><Maximize size={17} /></button>
        </footer>
      </section>
    </dialog>
  );
}
