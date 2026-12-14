/**
 * 沉浸式专业 PDF 阅读与交互式批注工作台（对标 Adobe Acrobat / 福昕阅读体验）。
 * 核心特性：
 * - 连续滚动 / 单页 / 双页对开三种阅读视图 + 适应页宽与缩放（50% ~ 250%）
 * - 左侧可折叠导览栏（页面缩略图 / 多级目录书签跳转 / 全文搜索命中列表）
 * - 基于 IntersectionObserver 的按需懒加载高清页面与透明可选文字层（支持直接划词复制）
 * - 完整交互批注工具栏（荧光笔高亮 / 下划线 / 矩形 / 箭头 / 自由画笔 / 中文文字便签）与一键保存回 PDF
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookOpen,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns2,
  FileText,
  FolderOpen,
  Highlighter,
  Maximize2,
  MousePointer2,
  PanelLeft,
  Pencil,
  RotateCw,
  Save,
  Search,
  Square,
  StickyNote,
  Trash2,
  Underline,
  Undo2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type {
  AnnotationToolType,
  DocumentInfo,
  DraftAnnotation,
  OperationResult,
  PageDimension,
  ReaderDocumentMeta,
  ReaderSearchMatch,
  TextLayerItem,
} from '../types/pdf-studio';

type ReaderViewMode = 'continuous' | 'single' | 'double';
type LeftRailTab = 'thumbnails' | 'bookmarks' | 'search';

const COLOR_SWATCHES = [
  { hex: '#FACC15', label: '亮黄' },
  { hex: '#4ADE80', label: '荧光绿' },
  { hex: '#38BDF8', label: '天蓝' },
  { hex: '#EF4444', label: '朱红' },
  { hex: '#A855F7', label: '紫色' },
  { hex: '#0F172A', label: '深墨' },
];

interface ReaderPageCanvasProps {
  docId: string;
  pageMeta: PageDimension;
  zoom: number;
  tool: AnnotationToolType;
  colorHex: string;
  searchMatches: ReaderSearchMatch[];
  activeMatchId: string | null;
  drafts: DraftAnnotation[];
  onAddDraft: (draft: DraftAnnotation) => void;
  onBecomeVisible: (page: number) => void;
}

/**
 * 单个 PDF 渲染页组件：负责可视区懒加载高清 PNG、叠加透明可选文字层、搜索高亮框与交互式 SVG 批注画布。
 */
function ReaderPageCanvas({
  docId,
  pageMeta,
  zoom,
  tool,
  colorHex,
  searchMatches,
  activeMatchId,
  drafts,
  onAddDraft,
  onBecomeVisible,
}: ReaderPageCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(pageMeta.page <= 2);
  const [textItems, setTextItems] = useState<TextLayerItem[]>([]);
  const [textLoaded, setTextLoaded] = useState(false);

  // 绘制草稿交互状态
  const [drawingStart, setDrawingStart] = useState<[number, number] | null>(null);
  const [drawingCurrent, setDrawingCurrent] = useState<[number, number] | null>(null);
  const [inkPoints, setInkPoints] = useState<Array<[number, number]>>([]);
  const [pendingNote, setPendingNote] = useState<{ x: number; y: number; text: string } | null>(null);

  useEffect(() => {
    setTextItems([]);
    setTextLoaded(false);
  }, [docId, pageMeta.page]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            if (entry.intersectionRatio >= 0.35) {
              onBecomeVisible(pageMeta.page);
            }
          }
        }
      },
      { rootMargin: '360px 0px', threshold: [0.05, 0.4] },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [pageMeta.page, onBecomeVisible]);

  // 仅当页面进入可视区且处于浏览划词模式时，按需拉取透明文本层支持划词复制
  useEffect(() => {
    if (!visible || textLoaded) return;
    setTextLoaded(true);
    void pdfStudioApi
      .getPageTextLayer(docId, pageMeta.page)
      .then((res) => setTextItems(res.items))
      .catch(() => setTextItems([]));
  }, [visible, textLoaded, docId, pageMeta.page]);

  const displayWidth = Math.round(pageMeta.width * zoom);
  const displayHeight = Math.round(pageMeta.height * zoom);
  // 按显示缩放自适应渲染清晰度（高分屏清晰不发虚）
  const renderScale = Math.min(2.6, Math.max(1.2, Number((zoom * 1.45).toFixed(2))));
  const imageUrl = `/api/documents/${docId}/preview/${pageMeta.page}?scale=${renderScale}`;

  const getNormalizedPoint = (e: React.MouseEvent<SVGSVGElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = Math.min(1, Math.max(0, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.min(1, Math.max(0, (e.clientY - rect.top) / Math.max(1, rect.height)));
    return [Number(x.toFixed(4)), Number(y.toFixed(4))];
  };

  const handleSvgMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool === 'select') return;
    e.preventDefault();
    const pt = getNormalizedPoint(e);
    if (tool === 'text') {
      setPendingNote({ x: pt[0], y: pt[1], text: '' });
      return;
    }
    if (tool === 'ink') {
      setInkPoints([pt]);
      return;
    }
    setDrawingStart(pt);
    setDrawingCurrent(pt);
  };

  const handleSvgMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (tool === 'ink' && inkPoints.length > 0) {
      const pt = getNormalizedPoint(e);
      setInkPoints((prev) => [...prev, pt]);
      return;
    }
    if (drawingStart) {
      setDrawingCurrent(getNormalizedPoint(e));
    }
  };

  const handleSvgMouseUp = () => {
    if (tool === 'ink' && inkPoints.length >= 2) {
      onAddDraft({
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        type: 'ink',
        page: pageMeta.page,
        colorHex,
        opacity: 0.9,
        strokeWidth: 2.2,
        points: inkPoints,
      });
      setInkPoints([]);
      return;
    }

    if (drawingStart && drawingCurrent && tool !== 'select' && tool !== 'text' && tool !== 'ink') {
      const dx = Math.abs(drawingCurrent[0] - drawingStart[0]);
      const dy = Math.abs(drawingCurrent[1] - drawingStart[1]);
      if (dx > 0.008 || dy > 0.008) {
        if (tool === 'arrow') {
          onAddDraft({
            id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            type: 'arrow',
            page: pageMeta.page,
            colorHex,
            opacity: 0.95,
            strokeWidth: 2.2,
            points: [drawingStart, drawingCurrent],
          });
        } else {
          const x0 = Math.min(drawingStart[0], drawingCurrent[0]);
          const y0 = Math.min(drawingStart[1], drawingCurrent[1]);
          const x1 = Math.max(drawingStart[0], drawingCurrent[0]);
          const y1 = Math.max(drawingStart[1], drawingCurrent[1]);
          onAddDraft({
            id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
            type: tool,
            page: pageMeta.page,
            colorHex,
            opacity: tool === 'highlight' ? 0.38 : 0.92,
            strokeWidth: 2.0,
            rect: [x0, y0, x1, y1],
          });
        }
      }
    }
    setDrawingStart(null);
    setDrawingCurrent(null);
  };

  const commitTextNote = () => {
    if (!pendingNote) return;
    const content = pendingNote.text.trim();
    if (content) {
      onAddDraft({
        id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
        type: 'text',
        page: pageMeta.page,
        colorHex,
        opacity: 0.95,
        strokeWidth: 1.0,
        rect: [
          pendingNote.x,
          pendingNote.y,
          Math.min(0.96, pendingNote.x + 0.24),
          Math.min(0.96, pendingNote.y + 0.09),
        ],
        text: content,
        fontSize: 13,
      });
    }
    setPendingNote(null);
  };

  const renderAnnotationShape = (item: DraftAnnotation) => {
    if (item.type === 'highlight' && item.rect) {
      const [x0, y0, x1, y1] = item.rect;
      return (
        <rect
          key={item.id}
          x={`${x0 * 100}%`}
          y={`${y0 * 100}%`}
          width={`${(x1 - x0) * 100}%`}
          height={`${(y1 - y0) * 100}%`}
          fill={item.colorHex}
          fillOpacity={item.opacity}
        />
      );
    }
    if (item.type === 'underline' && item.rect) {
      const [x0, , x1, y1] = item.rect;
      return (
        <line
          key={item.id}
          x1={`${x0 * 100}%`}
          y1={`${y1 * 100}%`}
          x2={`${x1 * 100}%`}
          y2={`${y1 * 100}%`}
          stroke={item.colorHex}
          strokeWidth={Math.max(2, item.strokeWidth)}
        />
      );
    }
    if (item.type === 'rect' && item.rect) {
      const [x0, y0, x1, y1] = item.rect;
      return (
        <rect
          key={item.id}
          x={`${x0 * 100}%`}
          y={`${y0 * 100}%`}
          width={`${(x1 - x0) * 100}%`}
          height={`${(y1 - y0) * 100}%`}
          fill="none"
          stroke={item.colorHex}
          strokeWidth={item.strokeWidth}
        />
      );
    }
    if (item.type === 'arrow' && item.points && item.points.length >= 2) {
      const [p1, p2] = [item.points[0], item.points[item.points.length - 1]];
      const x1 = p1[0] * displayWidth;
      const y1 = p1[1] * displayHeight;
      const x2 = p2[0] * displayWidth;
      const y2 = p2[1] * displayHeight;
      const angle = Math.atan2(y2 - y1, x2 - x1);
      const head = 12;
      const lx = x2 - head * Math.cos(angle - Math.PI / 6);
      const ly = y2 - head * Math.sin(angle - Math.PI / 6);
      const rx = x2 - head * Math.cos(angle + Math.PI / 6);
      const ry = y2 - head * Math.sin(angle + Math.PI / 6);
      return (
        <g key={item.id} stroke={item.colorHex} strokeWidth={item.strokeWidth} fill="none">
          <line x1={x1} y1={y1} x2={x2} y2={y2} />
          <polyline points={`${lx},${ly} ${x2},${y2} ${rx},${ry}`} />
        </g>
      );
    }
    if (item.type === 'ink' && item.points && item.points.length >= 2) {
      const pts = item.points.map((pt) => `${pt[0] * displayWidth},${pt[1] * displayHeight}`).join(' ');
      return (
        <polyline
          key={item.id}
          points={pts}
          fill="none"
          stroke={item.colorHex}
          strokeWidth={item.strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    if (item.type === 'text' && item.rect && item.text) {
      const [x0, y0, x1, y1] = item.rect;
      return (
        <g key={item.id}>
          <rect
            x={`${x0 * 100}%`}
            y={`${y0 * 100}%`}
            width={`${(x1 - x0) * 100}%`}
            height={`${(y1 - y0) * 100}%`}
            fill="#FEFCE8"
            fillOpacity={0.94}
            stroke={item.colorHex}
            strokeWidth={1.2}
            rx={4}
          />
          <foreignObject
            x={`${x0 * 100}%`}
            y={`${y0 * 100}%`}
            width={`${(x1 - x0) * 100}%`}
            height={`${(y1 - y0) * 100}%`}
          >
            <div
              style={{
                padding: '4px 6px',
                fontSize: Math.max(11, Math.round((item.fontSize ?? 13) * zoom)),
                color: item.colorHex,
                lineHeight: 1.35,
                wordBreak: 'break-word',
              }}
            >
              {item.text}
            </div>
          </foreignObject>
        </g>
      );
    }
    return null;
  };

  return (
    <div
      ref={containerRef}
      data-reader-page={pageMeta.page}
      className="reader-page-card"
      style={{ width: displayWidth, height: displayHeight }}
    >
      {visible ? (
        <img
          src={imageUrl}
          alt={`第 ${pageMeta.page} 页`}
          className="reader-page-img"
          draggable={false}
        />
      ) : (
        <div className="reader-page-placeholder">正在加载第 {pageMeta.page} 页…</div>
      )}

      {/* 透明可选中文字层：在默认浏览模式下可直接拖选任意中英文文字并 Ctrl+C 复制 */}
      {visible && tool === 'select' && textItems.length > 0 && (
        <div className="reader-text-layer">
          {textItems.map((item, idx) => (
            <span
              key={idx}
              className="reader-text-span"
              style={{
                left: `${item.x * 100}%`,
                top: `${item.y * 100}%`,
                width: `${item.w * 100}%`,
                height: `${item.h * 100}%`,
                fontSize: `${Math.max(8, item.h * displayHeight * 0.85)}px`,
              }}
            >
              {item.text}
            </span>
          ))}
        </div>
      )}

      {/* 全文搜索命中高亮层 */}
      {searchMatches.length > 0 && (
        <div className="reader-search-layer">
          {searchMatches.map((m) => {
            const [x0, y0, x1, y1] = m.rect;
            const isActive = m.id === activeMatchId;
            return (
              <div
                key={m.id}
                className={`reader-search-hit ${isActive ? 'active' : ''}`}
                style={{
                  left: `${x0 * 100}%`,
                  top: `${y0 * 100}%`,
                  width: `${(x1 - x0) * 100}%`,
                  height: `${(y1 - y0) * 100}%`,
                }}
              />
            );
          })}
        </div>
      )}

      {/* 矢量可视化批注层 */}
      <svg
        className={`reader-annot-svg ${tool === 'select' ? 'passive' : 'active'}`}
        width={displayWidth}
        height={displayHeight}
        onMouseDown={handleSvgMouseDown}
        onMouseMove={handleSvgMouseMove}
        onMouseUp={handleSvgMouseUp}
        onMouseLeave={handleSvgMouseUp}
      >
        {drafts.map(renderAnnotationShape)}

        {/* 正在拖拽绘制的实时预览 */}
        {drawingStart && drawingCurrent && tool === 'arrow' && (
          <line
            x1={drawingStart[0] * displayWidth}
            y1={drawingStart[1] * displayHeight}
            x2={drawingCurrent[0] * displayWidth}
            y2={drawingCurrent[1] * displayHeight}
            stroke={colorHex}
            strokeWidth={2.2}
            strokeDasharray="5 3"
          />
        )}
        {drawingStart && drawingCurrent && (tool === 'highlight' || tool === 'rect' || tool === 'underline') && (
          <rect
            x={`${Math.min(drawingStart[0], drawingCurrent[0]) * 100}%`}
            y={`${Math.min(drawingStart[1], drawingCurrent[1]) * 100}%`}
            width={`${Math.abs(drawingCurrent[0] - drawingStart[0]) * 100}%`}
            height={`${Math.abs(drawingCurrent[1] - drawingStart[1]) * 100}%`}
            fill={tool === 'highlight' ? colorHex : 'none'}
            fillOpacity={0.32}
            stroke={colorHex}
            strokeWidth={1.6}
            strokeDasharray="4 3"
          />
        )}
        {inkPoints.length >= 2 && (
          <polyline
            points={inkPoints.map((pt) => `${pt[0] * displayWidth},${pt[1] * displayHeight}`).join(' ')}
            fill="none"
            stroke={colorHex}
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>

      {/* 中文便签批注内联输入框 */}
      {pendingNote && (
        <div
          className="reader-note-popover"
          style={{
            left: `${Math.min(72, pendingNote.x * 100)}%`,
            top: `${Math.min(82, pendingNote.y * 100)}%`,
          }}
        >
          <textarea
            autoFocus
            rows={2}
            className="textarea"
            placeholder="输入中文批注内容…"
            value={pendingNote.text}
            onChange={(e) => setPendingNote({ ...pendingNote, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || !e.shiftKey)) {
                e.preventDefault();
                commitTextNote();
              }
              if (e.key === 'Escape') setPendingNote(null);
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => setPendingNote(null)}>
              取消
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={commitTextNote}>
              确定添加
            </button>
          </div>
        </div>
      )}

      <span className="reader-page-badge">第 {pageMeta.page} 页</span>
    </div>
  );
}

interface PdfReaderWorkspaceProps {
  activeDoc: DocumentInfo | null;
  busy: boolean;
  onOpenFileClick: () => void;
  onJumpToModule: (moduleKey: 'office' | 'ocr') => void;
  onSelectDocument: (docId: string) => void;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

export function PdfReaderWorkspace({
  activeDoc,
  busy,
  onOpenFileClick,
  onJumpToModule,
  onSelectDocument,
  onRunTask,
}: PdfReaderWorkspaceProps) {
  const [meta, setMeta] = useState<ReaderDocumentMeta | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1.15);
  const [viewMode, setViewMode] = useState<ReaderViewMode>('continuous');
  const [showRail, setShowRail] = useState(true);
  const [railTab, setRailTab] = useState<LeftRailTab>('thumbnails');

  // 搜索状态
  const [searchQuery, setSearchQuery] = useState('');
  const [matches, setMatches] = useState<ReaderSearchMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // 批注工具状态
  const [tool, setTool] = useState<AnnotationToolType>('select');
  const [colorHex, setColorHex] = useState('#FACC15');
  const [drafts, setDrafts] = useState<DraftAnnotation[]>([]);

  const viewportRef = useRef<HTMLDivElement | null>(null);

  // 文档切换时拉取全量页面尺寸与目录大纲
  useEffect(() => {
    setDrafts([]);
    setMatches([]);
    setActiveMatchIdx(0);
    setCurrentPage(1);
    setPageInput('1');
    if (!activeDoc?.isPdf || activeDoc.metadata.encrypted) {
      setMeta(null);
      return;
    }
    void pdfStudioApi
      .getReaderMeta(activeDoc.id)
      .then((res) => {
        setMeta(res);
        // 首次打开时根据阅读视口宽度自动计算舒适适应页宽缩放比
        if (viewportRef.current && res.pages.length > 0) {
          const availW = viewportRef.current.clientWidth - 64;
          const baseW = res.pages[0].width;
          if (availW > 300 && baseW > 100) {
            const fit = Math.min(1.6, Math.max(0.75, Number((availW / baseW).toFixed(2))));
            setZoom(fit);
          }
        }
      })
      .catch(() => setMeta(null));
  }, [activeDoc?.id, activeDoc?.isPdf, activeDoc?.metadata.encrypted]);

  // 注册 Ctrl+F 聚焦阅读器搜索框
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const scrollToPage = useCallback(
    (page: number) => {
      if (!meta) return;
      const clamped = Math.min(meta.pageCount, Math.max(1, page));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      if (viewMode === 'continuous' && viewportRef.current) {
        const target = viewportRef.current.querySelector(`[data-reader-page="${clamped}"]`);
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [meta, viewMode],
  );

  const handleBecomeVisible = useCallback((page: number) => {
    setCurrentPage(page);
    setPageInput(String(page));
  }, []);

  const handleFitWidth = () => {
    if (!viewportRef.current || !meta || meta.pages.length === 0) return;
    const availW = viewportRef.current.clientWidth - (viewMode === 'double' ? 88 : 56);
    const baseW = meta.pages[Math.max(0, currentPage - 1)].width;
    const divisor = viewMode === 'double' ? baseW * 2 : baseW;
    const fit = Math.min(2.4, Math.max(0.5, Number((availW / Math.max(1, divisor)).toFixed(2))));
    setZoom(fit);
  };

  const handleSearch = async () => {
    if (!activeDoc || !searchQuery.trim()) {
      setMatches([]);
      return;
    }
    const res = await pdfStudioApi.searchInReader({
      docId: activeDoc.id,
      query: searchQuery.trim(),
      caseSensitive: false,
    });
    setMatches(res.matches);
    setActiveMatchIdx(0);
    setShowRail(true);
    setRailTab('search');
    if (res.matches.length > 0) {
      scrollToPage(res.matches[0].page);
    }
  };

  const stepMatch = (delta: number) => {
    if (matches.length === 0) return;
    const next = (activeMatchIdx + delta + matches.length) % matches.length;
    setActiveMatchIdx(next);
    scrollToPage(matches[next].page);
  };

  const handleSaveAnnotations = async () => {
    if (!activeDoc || drafts.length === 0) return;
    const res = await onRunTask(`正在将 ${drafts.length} 条批注写入 PDF…`, () =>
      pdfStudioApi.saveReaderAnnotations({
        docId: activeDoc.id,
        annotations: drafts.map(({ id: _id, ...rest }) => rest),
        fontKey: 'yahei',
      }),
    );
    if (res?.document) {
      setDrafts([]);
      setTool('select');
      onSelectDocument(res.document.id);
    }
  };

  const handleRotateCurrentPage = async () => {
    if (!activeDoc) return;
    const res = await onRunTask(`正在将第 ${currentPage} 页顺时针旋转 90°…`, () =>
      pdfStudioApi.rotateReaderPage({
        docId: activeDoc.id,
        page: currentPage,
        angle: 90,
      }),
    );
    if (res?.document) {
      onSelectDocument(res.document.id);
    }
  };

  const matchesByPage = useMemo(() => {
    const map = new Map<number, ReaderSearchMatch[]>();
    for (const m of matches) {
      const list = map.get(m.page) ?? [];
      list.push(m);
      map.set(m.page, list);
    }
    return map;
  }, [matches]);

  const draftsByPage = useMemo(() => {
    const map = new Map<number, DraftAnnotation[]>();
    for (const d of drafts) {
      const list = map.get(d.page) ?? [];
      list.push(d);
      map.set(d.page, list);
    }
    return map;
  }, [drafts]);

  const visiblePages = useMemo(() => {
    if (!meta) return [];
    if (viewMode === 'continuous') return meta.pages;
    if (viewMode === 'single') {
      return meta.pages.slice(currentPage - 1, currentPage);
    }
    // 双页对开：成对展示当前页和下一页
    const startIdx = Math.floor((currentPage - 1) / 2) * 2;
    return meta.pages.slice(startIdx, startIdx + 2);
  }, [meta, viewMode, currentPage]);

  if (!activeDoc || !activeDoc.isPdf) {
    return (
      <div className="reader-empty-hero">
        <div className="reader-empty-card">
          <BookOpen size={46} color="#2563eb" strokeWidth={1.6} />
          <h2>打开 PDF 开始流畅阅读与批注</h2>
          <p>
            支持<strong>直接将 PDF 拖入此窗口</strong>，或点击下方按钮打开本地文档。内置连续滚动、双页对开、目录大纲跳转、全文搜索高亮、直接划词复制与高亮/画笔/中文批注。
          </p>
          <button type="button" className="btn btn-primary" onClick={onOpenFileClick}>
            <FolderOpen size={16} />
            打开本地 PDF 文件
          </button>
        </div>
      </div>
    );
  }

  if (activeDoc.metadata.encrypted) {
    return (
      <div className="reader-empty-hero">
        <div className="reader-empty-card">
          <FileText size={42} color="#64748b" />
          <h3>该文档已受 AES-256 密码保护</h3>
          <p>加密输出文件无法免密预览，请点击顶部「另存为」保存到本地并用密码打开，或在左侧切换回原文档继续阅读。</p>
        </div>
      </div>
    );
  }

  const activeMatchId = matches[activeMatchIdx]?.id ?? null;

  return (
    <div className="reader-root">
      {/* 第一行：阅读导航、缩放、布局与全文搜索工具栏 */}
      <div className="reader-toolbar">
        <div className="reader-toolbar-group">
          <button
            type="button"
            className={`btn btn-sm ${showRail ? 'btn-primary' : ''}`}
            onClick={() => setShowRail((v) => !v)}
            title="显示/隐藏缩略图与目录栏"
          >
            <PanelLeft size={14} />
            导览
          </button>

          <button
            type="button"
            className="btn btn-sm"
            disabled={currentPage <= 1}
            onClick={() => scrollToPage(currentPage - (viewMode === 'double' ? 2 : 1))}
            title="上一页"
          >
            <ChevronLeft size={14} />
          </button>
          <form
            style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
            onSubmit={(e) => {
              e.preventDefault();
              scrollToPage(Number(pageInput) || 1);
            }}
          >
            <input
              className="input"
              style={{ width: 52, padding: '4px 6px', textAlign: 'center', fontSize: 12.5 }}
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
            />
            <span style={{ fontSize: 12.5, color: '#64748b' }}>/ {meta?.pageCount ?? activeDoc.pageCount}</span>
          </form>
          <button
            type="button"
            className="btn btn-sm"
            disabled={currentPage >= (meta?.pageCount ?? activeDoc.pageCount)}
            onClick={() => scrollToPage(currentPage + (viewMode === 'double' ? 2 : 1))}
            title="下一页"
          >
            <ChevronRight size={14} />
          </button>
        </div>

        <div className="reader-toolbar-group">
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'continuous' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('continuous')}
            title="连续滚动阅读"
          >
            连续
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'single' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('single')}
            title="单页阅读"
          >
            单页
          </button>
          <button
            type="button"
            className={`btn btn-sm ${viewMode === 'double' ? 'btn-primary' : ''}`}
            onClick={() => setViewMode('double')}
            title="双页对开"
          >
            <Columns2 size={13} />
            双页
          </button>

          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setZoom((z) => Number(Math.max(0.5, z - 0.15).toFixed(2)))}
            title="缩小"
          >
            <ZoomOut size={14} />
          </button>
          <span style={{ fontSize: 12, fontWeight: 600, minWidth: 44, textAlign: 'center' }}>
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setZoom((z) => Number(Math.min(2.5, z + 0.15).toFixed(2)))}
            title="放大"
          >
            <ZoomIn size={14} />
          </button>
          <button type="button" className="btn btn-sm" onClick={handleFitWidth} title="适应窗口宽度">
            <Maximize2 size={13} />
            适宽
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={handleRotateCurrentPage}
            title="将当前页顺时针旋转 90°"
          >
            <RotateCw size={13} />
            旋转
          </button>
        </div>

        <form
          className="reader-toolbar-group"
          onSubmit={(e) => {
            e.preventDefault();
            void handleSearch();
          }}
        >
          <input
            ref={searchInputRef}
            className="input"
            style={{ width: 165, padding: '5px 8px', fontSize: 12.5 }}
            placeholder="全文搜索 (Ctrl+F)…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
          />
          <button type="submit" className="btn btn-sm" title="搜索">
            <Search size={13} />
          </button>
          {matches.length > 0 && (
            <>
              <span style={{ fontSize: 12, color: '#475569' }}>
                {activeMatchIdx + 1}/{matches.length}
              </span>
              <button type="button" className="btn btn-sm" onClick={() => stepMatch(-1)}>
                <ChevronUp size={13} />
              </button>
              <button type="button" className="btn btn-sm" onClick={() => stepMatch(1)}>
                <ChevronDown size={13} />
              </button>
            </>
          )}
        </form>
      </div>

      {/* 第二行：交互式批注工具栏 */}
      <div className="reader-annot-bar">
        <div className="reader-toolbar-group">
          <button
            type="button"
            className={`btn btn-sm ${tool === 'select' ? 'btn-primary' : ''}`}
            onClick={() => setTool('select')}
            title="浏览并直接划选复制页面文字"
          >
            <MousePointer2 size={13} />
            浏览/选字
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tool === 'highlight' ? 'btn-primary' : ''}`}
            onClick={() => setTool('highlight')}
            title="拖选区域添加半透明高亮"
          >
            <Highlighter size={13} />
            高亮
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tool === 'underline' ? 'btn-primary' : ''}`}
            onClick={() => setTool('underline')}
          >
            <Underline size={13} />
            下划线
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tool === 'rect' ? 'btn-primary' : ''}`}
            onClick={() => setTool('rect')}
          >
            <Square size={13} />
            方框
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tool === 'arrow' ? 'btn-primary' : ''}`}
            onClick={() => setTool('arrow')}
          >
            <ArrowUpRight size={13} />
            箭头
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tool === 'ink' ? 'btn-primary' : ''}`}
            onClick={() => setTool('ink')}
          >
            <Pencil size={13} />
            画笔
          </button>
          <button
            type="button"
            className={`btn btn-sm ${tool === 'text' ? 'btn-primary' : ''}`}
            onClick={() => setTool('text')}
          >
            <StickyNote size={13} />
            文字批注
          </button>
        </div>

        <div className="reader-toolbar-group">
          <div className="color-swatches">
            {COLOR_SWATCHES.map((swatch) => (
              <button
                key={swatch.hex}
                type="button"
                className={`swatch-dot ${colorHex === swatch.hex ? 'selected' : ''}`}
                style={{ backgroundColor: swatch.hex }}
                title={swatch.label}
                onClick={() => setColorHex(swatch.hex)}
              />
            ))}
          </div>

          {drafts.length > 0 && (
            <>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDrafts((prev) => prev.slice(0, -1))}
                title="撤销上一条批注"
              >
                <Undo2 size={13} />
                撤销
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setDrafts([])}
                title="清空未保存批注"
              >
                <Trash2 size={13} />
              </button>
              <button
                type="button"
                className="btn btn-sm btn-success"
                disabled={busy}
                onClick={handleSaveAnnotations}
              >
                <Save size={13} />
                保存批注到 PDF（{drafts.length}）
              </button>
            </>
          )}
        </div>
      </div>

      {/* 主体：左侧导览栏（缩略图/目录/搜索）+ 右侧沉浸阅读视口 */}
      <div className="reader-body">
        {showRail && (
          <aside className="reader-rail">
            <div className="reader-rail-tabs">
              <button
                type="button"
                className={railTab === 'thumbnails' ? 'active' : ''}
                onClick={() => setRailTab('thumbnails')}
              >
                缩略图
              </button>
              <button
                type="button"
                className={railTab === 'bookmarks' ? 'active' : ''}
                onClick={() => setRailTab('bookmarks')}
              >
                目录 ({meta?.bookmarks.length ?? 0})
              </button>
              <button
                type="button"
                className={railTab === 'search' ? 'active' : ''}
                onClick={() => setRailTab('search')}
              >
                搜索 ({matches.length})
              </button>
            </div>

            <div className="reader-rail-content">
              {railTab === 'thumbnails' &&
                (meta?.pages ?? []).map((pg) => (
                  <button
                    key={pg.page}
                    type="button"
                    className={`thumb-card ${currentPage === pg.page ? 'active' : ''}`}
                    onClick={() => scrollToPage(pg.page)}
                  >
                    <img
                      src={`/api/documents/${activeDoc.id}/preview/${pg.page}?scale=0.45`}
                      alt={`第 ${pg.page} 页缩略图`}
                      loading="lazy"
                    />
                    <span>第 {pg.page} 页</span>
                  </button>
                ))}

              {railTab === 'bookmarks' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {meta && meta.bookmarks.length > 0 ? (
                    meta.bookmarks.map((bm, idx) => (
                      <button
                        key={`${idx}-${bm.page}`}
                        type="button"
                        className="bookmark-item-btn"
                        style={{ paddingLeft: `${8 + (bm.level - 1) * 14}px` }}
                        onClick={() => scrollToPage(bm.page)}
                      >
                        <span className="bookmark-title">{bm.title}</span>
                        <span className="bookmark-page">{bm.page}</span>
                      </button>
                    ))
                  ) : (
                    <div className="rail-empty">
                      <p>当前文档暂无目录书签。</p>
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => onJumpToModule('office')}
                      >
                        去一键智能生成中文目录
                      </button>
                    </div>
                  )}
                </div>
              )}

              {railTab === 'search' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {matches.length === 0 ? (
                    <div className="rail-empty">
                      <p>在顶部输入关键词并回车搜索。</p>
                      {Boolean(activeDoc.metadata.isLikelyScanned) && (
                        <button
                          type="button"
                          className="btn btn-sm btn-primary"
                          onClick={() => onJumpToModule('ocr')}
                        >
                          扫描件？先一键 OCR 转可搜索
                        </button>
                      )}
                    </div>
                  ) : (
                    matches.map((m, idx) => (
                      <button
                        key={m.id}
                        type="button"
                        className={`search-result-btn ${idx === activeMatchIdx ? 'active' : ''}`}
                        onClick={() => {
                          setActiveMatchIdx(idx);
                          scrollToPage(m.page);
                        }}
                      >
                        <strong>第 {m.page} 页</strong>
                        <span>{m.snippet}</span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </div>
          </aside>
        )}

        <div ref={viewportRef} className="reader-viewport">
          <div className={`reader-pages-stack mode-${viewMode}`}>
            {visiblePages.map((pg) => (
              <ReaderPageCanvas
                key={`${activeDoc.id}-${pg.page}`}
                docId={activeDoc.id}
                pageMeta={pg}
                zoom={zoom}
                tool={tool}
                colorHex={colorHex}
                searchMatches={matchesByPage.get(pg.page) ?? []}
                activeMatchId={activeMatchId}
                drafts={draftsByPage.get(pg.page) ?? []}
                onAddDraft={(draft) => setDrafts((prev) => [...prev, draft])}
                onBecomeVisible={handleBecomeVisible}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
