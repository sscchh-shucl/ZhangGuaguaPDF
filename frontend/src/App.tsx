/**
 * 张瓜瓜PDF v2.0 主应用（Adobe Acrobat Pro / 福昕经典桌面软件布局）：
 * 顶部多文档标签页 + 经典顶部功能区 Ribbon + 全宽沉浸多模式画布 / 全屏组织页面网格 + 右侧按需滑出专业抽屉 + 底部状态栏。
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  BookMarked,
  BookOpen,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Columns2,
  Download,
  Droplets,
  Eraser,
  FileImage,
  FileOutput,
  FolderOpen,
  GitCompareArrows,
  Hash,
  Highlighter,
  Info,
  KeyRound,
  LayoutGrid,
  Link2,
  Loader2,
  Maximize2,
  MousePointer2,
  PanelLeft,
  Pencil,
  PenTool,
  Printer,
  Replace,
  RotateCw,
  Save,
  ScanText,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Stamp,
  StickyNote,
  Type,
  Underline,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  AcrobatCanvas,
  type FillSignSubTool,
  type ReaderViewMode,
} from './components/AcrobatCanvas';
import { EditorContext, usePageEdits } from './components/pageEdits';
import { FlowCanvas } from './components/FlowCanvas';
import { EditTools, EditToolbar } from './components/EditToolbar';
import { OrganizePagesView } from './components/OrganizePagesView';
import { PrintDialog } from './components/PrintDialog';
import { PropertiesModal } from './components/PropertiesModal';
import { ProToolsDrawer } from './components/ProToolsDrawer';
import { SignaturePadModal } from './components/SignaturePadModal';
import { useWorkspace } from './hooks/use-workspace';
import { pdfStudioApi } from './services/api-client';
import { isDesktopNativeApp } from './services/desktop-bridge';
import type {
  AnnotationToolType,
  BookmarkItem,
  CanvasMode,
  DocumentInfo,
  DraftAnnotation,
  DrawerToolKey,
  PendingAddedImage,
  PendingAddedText,
  PendingRedactionBox,
  ReaderDocumentMeta,
  ReaderSearchMatch,
  RibbonTabKey,
  StampPickPoint,
} from './types/pdf-studio';

const RIBBON_TABS: Array<{ key: RibbonTabKey; label: string }> = [
  { key: 'home', label: '主页' },
  { key: 'annotate', label: '批注' },
  { key: 'edit', label: '编辑 PDF' },
  { key: 'organize', label: '组织页面' },
  { key: 'sign', label: '填写和签名' },
  { key: 'convert', label: '转换与对比' },
  { key: 'protect', label: '保护与密文' },
];

const ANNOT_COLORS = ['#FACC15', '#4ADE80', '#38BDF8', '#EF4444', '#A855F7', '#0F172A'];

export function App() {
  const {
    health,
    documents,
    registerDocument,
    activeDoc,
    activeDocId,
    setActiveDocId,
    uploading,
    busyMessage,
    lastResult,
    setLastResult,
    errorMessage,
    setErrorMessage,
    uploadFile,
    openViaNativeDialog,
    exportDocument,
    runTask,
    removeDocument,
  } = useWorkspace();

  // 顶部功能区与抽屉
  const [ribbonTab, setRibbonTab] = useState<RibbonTabKey>('home');
  const [drawerTool, setDrawerTool] = useState<DrawerToolKey>(null);
  const [dragActive, setDragActive] = useState(false);

  // 阅读器核心状态
  const [readerMeta, setReaderMeta] = useState<ReaderDocumentMeta | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1.1);
  const [viewMode, setViewMode] = useState<ReaderViewMode>('continuous');
  const [showRail, setShowRail] = useState(true);
  const [railTab, setRailTab] = useState<'thumbnails' | 'bookmarks' | 'search' | 'comments'>('thumbnails');

  // 搜索状态
  const [searchQuery, setSearchQuery] = useState('');
  const [matches, setMatches] = useState<ReaderSearchMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  // 批注状态
  const [annotTool, setAnnotTool] = useState<AnnotationToolType>('select');
  const [annotColor, setAnnotColor] = useState('#FACC15');
  const [drafts, setDrafts] = useState<DraftAnnotation[]>([]);

  // 所见即所得「编辑 PDF」与「填写和签名」状态
  const [fillSubTool, setFillSubTool] = useState<FillSignSubTool>('type');
  const [activeSignatureUrl, setActiveSignatureUrl] = useState<string | null>(null);
  const [signatureWidthRatio, setSignatureWidthRatio] = useState(0.22);
  const [addedTexts, setAddedTexts] = useState<PendingAddedText[]>([]);
  const [addedImages, setAddedImages] = useState<PendingAddedImage[]>([]);

  // 可视化密文涂黑状态
  const [redactions, setRedactions] = useState<PendingRedactionBox[]>([]);

  // 左侧书签栏直接编辑与添加状态（支持 Ctrl+B 快速加当前页为书签）
  const [bookmarksDraft, setBookmarksDraft] = useState<BookmarkItem[]>([]);
  const [bookmarksDirty, setBookmarksDirty] = useState(false);
  const [addBookmarkSignal, setAddBookmarkSignal] = useState(0);

  // 弹窗与盖章坐标拾取
  const [showSigModal, setShowSigModal] = useState(false);
  const [showPropsModal, setShowPropsModal] = useState(false);
  const [pickStampMode, setPickStampMode] = useState(false);
  const [stampPoint, setStampPoint] = useState<StampPickPoint | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);

  const openPdfTabs = useMemo(() => documents.filter((d) => d.isPdf), [documents]);
  const nonPdfOutputs = useMemo(() => documents.filter((d) => !d.isPdf), [documents]);
  const fonts = health?.availableFonts ?? [];
  const isBusy = Boolean(busyMessage) || uploading;

  // 根据当前顶部选项卡映射画布交互模式
  const canvasMode: CanvasMode = useMemo(() => {
    if (ribbonTab === 'annotate') return 'annotate';
    if (ribbonTab === 'edit') return 'edit';
    if (ribbonTab === 'sign') return 'fill_sign';
    if (ribbonTab === 'protect') return 'redact';
    return 'read';
  }, [ribbonTab]);

  const editor = usePageEdits(activeDocId, canvasMode === 'edit' && !pickStampMode, setErrorMessage);
  // 切换文档时刷新阅读器元信息并重置未保存草稿
  useEffect(() => {
    setDrafts([]);
    setAddedTexts([]);
    setAddedImages([]);
    setRedactions([]);
    setBookmarksDraft([]);
    setBookmarksDirty(false);
    setMatches([]);
    setActiveMatchIdx(0);
    setCurrentPage(1);
    setPageInput('1');

    if (!activeDoc?.isPdf || activeDoc.metadata.encrypted) {
      setReaderMeta(null);
      return;
    }
    let stale = false;
    void pdfStudioApi
      .getReaderMeta(activeDoc.id)
      .then((meta) => {
        if (stale) return;
        setReaderMeta(meta);
        setBookmarksDraft(meta.bookmarks);
        setBookmarksDirty(false);
        if (viewportRef.current && meta.pages.length > 0) {
          const availW = viewportRef.current.clientWidth - 72;
          const baseW = meta.pages[0].width;
          if (availW > 320 && baseW > 100) {
            setZoom(Math.min(1.55, Math.max(0.75, Number((availW / baseW).toFixed(2)))));
          }
        }
      })
      .catch(() => { if (!stale) setReaderMeta(null); });
    return () => { stale = true; };
  }, [activeDoc?.id, activeDoc?.isPdf, activeDoc?.metadata.encrypted]);

  const triggerQuickAddBookmark = useCallback(() => {
    if (!activeDoc?.isPdf) return;
    if (ribbonTab === 'organize') setRibbonTab('home');
    setShowRail(true);
    setRailTab('bookmarks');
    setAddBookmarkSignal((n) => n + 1);
  }, [activeDoc?.isPdf, ribbonTab]);

  const [printOpen, setPrintOpen] = useState(false);
  // 外部双击打开新标签时，不打断正在编辑或打印的文档。
  useEffect(() => {
    const openExternal = (event: Event) => {
      event.preventDefault();
      const { document: doc, error } = (event as CustomEvent<{ document?: DocumentInfo; error?: string }>).detail;
      if (!doc) {
        setErrorMessage(error || '无法打开 PDF');
        return;
      }
      const keepCurrent = !!activeDoc && (isBusy || printOpen || bookmarksDirty || ribbonTab !== 'home'
        || !!drawerTool || !!document.querySelector('dialog[open]') || !!drafts.length || !!redactions.length
        || !!editor.count || !!addedImages.length || !!addedTexts.length);
      registerDocument(doc, !keepCurrent);
      if (!keepCurrent) {
        setShowPropsModal(false);
        setRibbonTab('home');
      }
      setLastResult({ success: true, message: '已在新标签打开「' + doc.filename + '」', document: doc, extra: {} });
    };
    window.addEventListener('desktop-open-pdf', openExternal);
    return () => window.removeEventListener('desktop-open-pdf', openExternal);
  }, [activeDoc, isBusy, printOpen, bookmarksDirty, ribbonTab, drawerTool, drafts.length,
    redactions.length, editor.count, addedImages.length, addedTexts.length, registerDocument, setErrorMessage, setLastResult]);

  const handlePrint = useCallback(() => {
    if (!activeDoc?.isPdf || isBusy) return;
    if (activeDoc.metadata.encrypted) {
      setErrorMessage('请先解锁 PDF 再打印');
    } else if (drafts.length || redactions.length || editor.count || addedImages.length || addedTexts.length) {
      setErrorMessage('有未保存的修改。请先保存或应用修改，再打印生成的 PDF。');
    } else {
      setPrintOpen(true);
    }
  }, [activeDoc, isBusy, drafts.length, redactions.length, editor.count, addedImages.length, addedTexts.length]);

  // 全局快捷键：Ctrl+F 全文搜索、Ctrl+B 将当前页加入书签、Ctrl+P 打印
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setRibbonTab('home');
        setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 30);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        triggerQuickAddBookmark();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'p') {
        e.preventDefault();
        handlePrint();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [triggerQuickAddBookmark, handlePrint]);

  const handleOpenFileClick = useCallback(() => {
    if (isDesktopNativeApp()) {
      void openViaNativeDialog();
    } else {
      fileInputRef.current?.click();
    }
  }, [openViaNativeDialog]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) void uploadFile(file);
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragActive(false);
    const pdf = Array.from(e.dataTransfer.files).find((f) => f.name.toLowerCase().endsWith('.pdf'));
    if (pdf) void uploadFile(pdf);
    else if (e.dataTransfer.files.length > 0) setErrorMessage('请拖入 .pdf 格式文件');
  };

  const jumpToPage = useCallback(
    (page: number) => {
      const maxP = readerMeta?.pageCount ?? activeDoc?.pageCount ?? 1;
      const clamped = Math.min(maxP, Math.max(1, page));
      setCurrentPage(clamped);
      setPageInput(String(clamped));
      if (viewMode === 'continuous' && viewportRef.current) {
        const target = viewportRef.current.querySelector(`[data-reader-page="${clamped}"]`);
        target?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [readerMeta?.pageCount, activeDoc?.pageCount, viewMode],
  );

  const handleFitWidth = () => {
    if (!viewportRef.current || !readerMeta || readerMeta.pages.length === 0) return;
    const availW = viewportRef.current.clientWidth - (viewMode === 'double' ? 96 : 64);
    const baseW = readerMeta.pages[Math.max(0, currentPage - 1)].width;
    const divisor = viewMode === 'double' ? baseW * 2 : baseW;
    setZoom(Math.min(2.4, Math.max(0.5, Number((availW / Math.max(1, divisor)).toFixed(2)))));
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
    if (res.matches.length > 0) jumpToPage(res.matches[0].page);
  };

  const stepMatch = (delta: number) => {
    if (matches.length === 0) return;
    const next = (activeMatchIdx + delta + matches.length) % matches.length;
    setActiveMatchIdx(next);
    jumpToPage(matches[next].page);
  };

  const switchToResultDoc = useCallback(
    (newDoc: DocumentInfo) => {
      if (newDoc.isPdf) {
        setActiveDocId(newDoc.id);
      }
    },
    [setActiveDocId],
  );

  const handleRotateCurrent = async () => {
    if (!activeDoc) return;
    const res = await runTask(`正在旋转第 ${currentPage} 页…`, () =>
      pdfStudioApi.rotateReaderPage({ docId: activeDoc.id, page: currentPage, angle: 90 }),
    );
    if (res?.document) switchToResultDoc(res.document);
  };

  const handleSaveAnnotations = async () => {
    if (!activeDoc || drafts.length === 0) return;
    const res = await runTask(`正在将 ${drafts.length} 条批注写入 PDF…`, () =>
      pdfStudioApi.saveReaderAnnotations({
        docId: activeDoc.id,
        annotations: drafts.map(({ id: _id, ...rest }) => rest),
        fontKey: 'yahei',
      }),
    );
    if (res?.document) {
      setDrafts([]);
      switchToResultDoc(res.document);
    }
  };

  const totalWysiwygOps = editor.count + addedTexts.length + addedImages.length;

  const handleSaveWysiwyg = async (download = false) => {
    if (!activeDoc || !totalWysiwygOps || isBusy) return;
    const res = await runTask('正在保存编辑到新 PDF…', () =>
      pdfStudioApi.applyWysiwygEdits({
        docId: activeDoc.id,
        ...editor.payload,
        addedTexts: [...editor.payload.addedTexts, ...addedTexts],
        addedImages: [...editor.payload.addedImages, ...addedImages],
      }),
    );
    if (res?.document) {
      editor.clear();
      setAddedTexts([]);
      setAddedImages([]);
      switchToResultDoc(res.document);
      if (download) await exportDocument(res.document);
    }
  };

  const handleApplyRedactions = async () => {
    if (!activeDoc || redactions.length === 0) return;
    const res = await runTask(`正在永久物理销毁并涂黑 ${redactions.length} 处密文区域…`, () =>
      pdfStudioApi.applyVisualRedactions({
        docId: activeDoc.id,
        boxes: redactions.map(({ id: _id, ...rest }) => rest),
        keywords: [],
        presets: [],
        fillColorHex: '#000000',
        redactImagePixels: true,
      }),
    );
    if (res?.document) {
      setRedactions([]);
      switchToResultDoc(res.document);
    }
  };

  const handleSaveBookmarksDraft = async () => {
    if (!activeDoc) return;
    const res = await runTask(`正在将 ${bookmarksDraft.length} 条书签写入 PDF…`, () =>
      pdfStudioApi.saveBookmarks({
        docId: activeDoc.id,
        bookmarks: bookmarksDraft,
      }),
    );
    if (res?.document) {
      setBookmarksDirty(false);
      switchToResultDoc(res.document);
    }
  };

  const handleAutoDetectBookmarks = async () => {
    if (!activeDoc) return;
    const res = await runTask('正在智能扫描全文中文标题生成书签目录…', () =>
      pdfStudioApi.autoDetectBookmarks({
        docId: activeDoc.id,
        maxLevel: 3,
        applyImmediately: false,
      }),
    );
    if (res?.extra?.bookmarks) {
      setBookmarksDraft(res.extra.bookmarks);
      setBookmarksDirty(true);
    }
  };

  const handleRibbonChange = (key: RibbonTabKey) => {
    setRibbonTab(key);
    setPickStampMode(false);
    // 切换至“转换与对比”时自动展开常用转换抽屉，其他模式收起抽屉保持最大画布
    if (key === 'convert' && !drawerTool) {
      setDrawerTool('word_excel');
    } else if (key !== 'convert') {
      setDrawerTool(null);
    }
  };


  const currentDim = readerMeta?.pages[Math.max(0, currentPage - 1)];

  return (
    <EditorContext.Provider value={editor}>
    <div
      className="acrobat-shell"
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        setDragActive(false);
      }}
      onDrop={handleDrop}
    >
      <input ref={fileInputRef} type="file" accept=".pdf,application/pdf" style={{ display: 'none' }} onChange={handleFileChange} />

      {printOpen && activeDoc && (
        <PrintDialog key={activeDoc.id} doc={activeDoc} currentPage={currentPage}
          close={() => setPrintOpen(false)}
          submitted={() => {
            setPrintOpen(false);
            setLastResult({ success: true, message: '已提交到打印队列', extra: {} });
          }} />
      )}
      {dragActive && (
        <div className="drop-overlay">
          <div className="drop-overlay-box">
            <FolderOpen size={44} color="#2563eb" />
            <h3>松开鼠标即可直接打开 PDF 文档</h3>
          </div>
        </div>
      )}

      {/* 第 1 层：经典顶部快速文件栏 + 多文档标签页 (Tabs) */}
      <header className="acrobat-tabstrip">
        <div className="quick-file-actions">
          <span className="acrobat-brand">
            <img src="/guagua.png" width="28" height="28" alt="" />
            张瓜瓜PDF
          </span>
          <button type="button" className="qbtn primary" disabled={uploading} onClick={handleOpenFileClick} title="打开本地 PDF">
            <FolderOpen size={14} /> 打开
          </button>
          <button type="button" className="qbtn" disabled={!activeDoc || isBusy} onClick={() => activeDoc && (totalWysiwygOps ? void handleSaveWysiwyg(true) : void exportDocument(activeDoc))} title="另存为">
            <Download size={14} /> 另存为
          </button>
          <button type="button" className="qbtn" disabled={!activeDoc?.isPdf || isBusy} onClick={handlePrint} title="打印 (Ctrl+P)">
            <Printer size={14} /> 打印
          </button>
          <button type="button" className="qbtn" disabled={!activeDoc || Boolean(activeDoc.metadata.encrypted)} onClick={() => setShowPropsModal(true)} title="查看与修改文档属性">
            <Info size={14} /> 属性
          </button>
        </div>

        <div className="doc-tabs-bar">
          {openPdfTabs.length === 0 ? (
            <span className="doc-tabs-empty">未打开文档（可将 PDF 直接拖入窗口）</span>
          ) : (
            openPdfTabs.map((doc) => (
              <div
                key={doc.id}
                className={`doc-tab ${doc.id === activeDocId ? 'active' : ''}`}
                onClick={() => setActiveDocId(doc.id)}
                title={`${doc.filename}（${doc.pageCount} 页）`}
              >
                <span className="doc-tab-name">{doc.filename}</span>
                <span className="doc-tab-pages">{doc.pageCount}p</span>
                <button
                  type="button"
                  className="doc-tab-close"
                  title="关闭并移除"
                  onClick={(e) => {
                    e.stopPropagation();
                    void removeDocument(doc.id);
                  }}
                >
                  <X size={12} />
                </button>
              </div>
            ))
          )}
        </div>

        {nonPdfOutputs.length > 0 && (
          <button
            type="button"
            className="qbtn"
            style={{ marginRight: 8, background: '#ecfdf5', color: '#047857', borderColor: '#a7f3d0' }}
            onClick={() => void exportDocument(nonPdfOutputs[0])}
            title={`下载最新导出文件：${nonPdfOutputs[0].filename}`}
          >
            <Download size={13} /> 导出产物 ({nonPdfOutputs.length})
          </button>
        )}
      </header>

      {/* 第 2 层：Acrobat 顶部功能区选项卡 (Ribbon Tabs) */}
      <nav className="ribbon-tabs-bar">
        <div className="ribbon-tabs-list">
          {RIBBON_TABS.map((t) => (
            <button
              key={t.key}
              type="button"
              className={`ribbon-tab-btn ${ribbonTab === t.key ? 'active' : ''}`}
              onClick={() => handleRibbonChange(t.key)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* 右侧未保存更改醒目快捷按钮 */}
        <div className="ribbon-quick-right">
          {bookmarksDirty && (
            <button type="button" className="btn btn-sm btn-success" disabled={isBusy} onClick={handleSaveBookmarksDraft}>
              <Save size={13} /> 保存书签 ({bookmarksDraft.length})
            </button>
          )}
          {drafts.length > 0 && (
            <button type="button" className="btn btn-sm btn-success" disabled={isBusy} onClick={handleSaveAnnotations}>
              <Save size={13} /> 保存批注 ({drafts.length})
            </button>
          )}
          {totalWysiwygOps > 0 && (
            <button type="button" className="btn btn-sm btn-primary" disabled={isBusy} onClick={() => void handleSaveWysiwyg()} title="保存到新的 PDF，保留原件 (Ctrl+S)">
              <Save size={13} /> 保存编辑 ({totalWysiwygOps})
            </button>
          )}
          {redactions.length > 0 && (
            <button
              type="button"
              className="btn btn-sm btn-primary"
              style={{ background: '#dc2626', borderColor: '#dc2626' }}
              disabled={isBusy}
              onClick={handleApplyRedactions}
            >
              <ShieldAlert size={13} /> 应用永久涂黑 ({redactions.length})
            </button>
          )}
        </div>
      </nav>

      {/* 第 3 层：当前功能区专属工具栏 (Contextual Ribbon Bar) */}
      {ribbonTab !== 'organize' && (
        <div className="ribbon-toolbar">
          {ribbonTab === 'home' && (
            <>
              <div className="rgroup">
                <button type="button" className={`rbtn ${showRail ? 'active' : ''}`} onClick={() => setShowRail((v) => !v)}>
                  <PanelLeft size={14} /> 导览栏
                </button>
                <button type="button" className="rbtn" disabled={currentPage <= 1} onClick={() => jumpToPage(currentPage - (viewMode === 'double' ? 2 : 1))}>
                  <ChevronLeft size={14} />
                </button>
                <form
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                  onSubmit={(e) => {
                    e.preventDefault();
                    jumpToPage(Number(pageInput) || 1);
                  }}
                >
                  <input className="input" style={{ width: 48, padding: '3px 5px', textAlign: 'center', fontSize: 12 }} value={pageInput} onChange={(e) => setPageInput(e.target.value)} />
                  <span style={{ fontSize: 12, color: '#64748b' }}>/ {readerMeta?.pageCount ?? activeDoc?.pageCount ?? 0}</span>
                </form>
                <button type="button" className="rbtn" disabled={currentPage >= (readerMeta?.pageCount ?? 1)} onClick={() => jumpToPage(currentPage + (viewMode === 'double' ? 2 : 1))}>
                  <ChevronRight size={14} />
                </button>
              </div>

              <div className="rdiv" />
              <div className="rgroup">
                <button type="button" className={`rbtn ${viewMode === 'continuous' ? 'active' : ''}`} onClick={() => setViewMode('continuous')}>连续</button>
                <button type="button" className={`rbtn ${viewMode === 'single' ? 'active' : ''}`} onClick={() => setViewMode('single')}>单页</button>
                <button type="button" className={`rbtn ${viewMode === 'double' ? 'active' : ''}`} onClick={() => setViewMode('double')}><Columns2 size={13} /> 双页</button>
                <button type="button" className="rbtn" onClick={() => setZoom((z) => Number(Math.max(0.5, z - 0.15).toFixed(2)))}><ZoomOut size={14} /></button>
                <span style={{ fontSize: 12, fontWeight: 600, minWidth: 42, textAlign: 'center' }}>{Math.round(zoom * 100)}%</span>
                <button type="button" className="rbtn" onClick={() => setZoom((z) => Number(Math.min(2.5, z + 0.15).toFixed(2)))}><ZoomIn size={14} /></button>
                <button type="button" className="rbtn" onClick={handleFitWidth}><Maximize2 size={13} /> 适宽</button>
                <button type="button" className="rbtn" disabled={!activeDoc || isBusy} onClick={handleRotateCurrent}><RotateCw size={13} /> 旋转页</button>
              </div>

              <div className="rdiv" />
              <form
                className="rgroup"
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleSearch();
                }}
              >
                <input ref={searchInputRef} className="input" style={{ width: 170, padding: '4px 8px', fontSize: 12 }} placeholder="全文搜索 (Ctrl+F)…" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
                <button type="submit" className="rbtn"><Search size={13} /></button>
                {matches.length > 0 && (
                  <>
                    <span style={{ fontSize: 11.5, color: '#475569' }}>{activeMatchIdx + 1}/{matches.length}</span>
                    <button type="button" className="rbtn" onClick={() => stepMatch(-1)}><ChevronUp size={13} /></button>
                    <button type="button" className="rbtn" onClick={() => stepMatch(1)}><ChevronDown size={13} /></button>
                  </>
                )}
              </form>

              <div className="rdiv" />
              <div className="rgroup">
                <button type="button" className="rbtn" disabled={!activeDoc?.isPdf} onClick={triggerQuickAddBookmark} title="将当前页加入书签 (Ctrl+B)">
                  <BookMarked size={14} color="#2563eb" /> 添加书签 (Ctrl+B)
                </button>
                <button type="button" className="rbtn" onClick={() => setDrawerTool(drawerTool === 'ocr' ? null : 'ocr')}><ScanText size={14} /> 中文 OCR</button>
                <button type="button" className="rbtn" onClick={() => setDrawerTool(drawerTool === 'page_polish' ? null : 'page_polish')}><SlidersHorizontal size={14} /> 压缩/裁边</button>
              </div>
            </>
          )}

          {ribbonTab === 'annotate' && (
            <>
              <div className="rgroup">
                <button type="button" className={`rbtn ${annotTool === 'select' ? 'active' : ''}`} onClick={() => setAnnotTool('select')}><MousePointer2 size={14} /> 选字高亮/点删</button>
                <button type="button" className={`rbtn ${annotTool === 'highlight' ? 'active' : ''}`} onClick={() => setAnnotTool('highlight')}><Highlighter size={14} /> 荧光笔</button>
                <button type="button" className={`rbtn ${annotTool === 'underline' ? 'active' : ''}`} onClick={() => setAnnotTool('underline')}><Underline size={14} /> 下划线</button>
                <button type="button" className={`rbtn ${annotTool === 'rect' ? 'active' : ''}`} onClick={() => setAnnotTool('rect')}><Square size={14} /> 矩形框</button>
                <button type="button" className={`rbtn ${annotTool === 'arrow' ? 'active' : ''}`} onClick={() => setAnnotTool('arrow')}><ArrowUpRight size={14} /> 箭头</button>
                <button type="button" className={`rbtn ${annotTool === 'ink' ? 'active' : ''}`} onClick={() => setAnnotTool('ink')}><Pencil size={14} /> 画笔</button>
                <button type="button" className={`rbtn ${annotTool === 'text' ? 'active' : ''}`} onClick={() => setAnnotTool('text')}><StickyNote size={14} /> 中文便签</button>
              </div>
              <div className="rdiv" />
              <div className="color-swatches">
                {ANNOT_COLORS.map((hex) => (
                  <button key={hex} type="button" className={`swatch-dot ${annotColor === hex ? 'selected' : ''}`} style={{ backgroundColor: hex }} onClick={() => setAnnotColor(hex)} />
                ))}
              </div>
              <div className="rdiv" />
              <div className="rgroup">
                <button type="button" className="rbtn" disabled={drafts.length === 0} onClick={() => setDrafts((p) => p.slice(0, -1))}><Undo2 size={14} /> 撤销</button>
                <button type="button" className="rbtn" disabled={drafts.length === 0} onClick={() => setDrafts([])}><Eraser size={14} /> 清空</button>
                <span className="ribbon-hint">提示：选字模式直接划选文字可弹高亮条，点击已有批注可单条删除</span>
              </div>
            </>
          )}

          {ribbonTab === 'edit' && (
            <>
              <EditTools ready={!!activeDoc?.isPdf} otherEdits={!!(addedTexts.length || addedImages.length)} />
              <div className="rdiv" />
              <div className="rgroup">
                <button type="button" className={`rbtn ${drawerTool === 'page_polish' ? 'active' : ''}`} onClick={() => setDrawerTool(drawerTool === 'page_polish' ? null : 'page_polish')}>
                  <Replace size={14} /> 批量工具
                </button>
                <button type="button" className={`rbtn ${drawerTool === 'header_footer' ? 'active' : ''}`} onClick={() => setDrawerTool(drawerTool === 'header_footer' ? null : 'header_footer')}>
                  <Hash size={14} /> 页眉页脚与页码
                </button>
                <button type="button" className={`rbtn ${drawerTool === 'bookmarks' ? 'active' : ''}`} onClick={() => setDrawerTool(drawerTool === 'bookmarks' ? null : 'bookmarks')}>
                  <BookMarked size={14} /> 目录书签
                </button>
              </div>

            </>
          )}

          {ribbonTab === 'sign' && (
            <>
              <div className="rgroup">
                <button type="button" className={`rbtn ${fillSubTool === 'type' ? 'active' : ''}`} onClick={() => setFillSubTool('type')}>
                  <Type size={14} /> 点击直接打字 (Ab)
                </button>
                <button type="button" className={`rbtn ${fillSubTool === 'check' ? 'active' : ''}`} onClick={() => setFillSubTool('check')}>
                  <Check size={14} color="#059669" /> 放对号 ✓
                </button>
                <button type="button" className={`rbtn ${fillSubTool === 'cross' ? 'active' : ''}`} onClick={() => setFillSubTool('cross')}>
                  <X size={14} color="#dc2626" /> 放叉号 ✗
                </button>
                <button
                  type="button"
                  className={`rbtn ${fillSubTool === 'signature' ? 'active' : ''}`}
                  onClick={() => {
                    setFillSubTool('signature');
                    setShowSigModal(true);
                  }}
                >
                  <PenTool size={14} /> {activeSignatureUrl ? '更换/重画手写签名' : '手写电子签名板'}
                </button>
                {activeSignatureUrl && (
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
                    签名大小
                    <input type="range" min={0.12} max={0.42} step={0.02} value={signatureWidthRatio} onChange={(e) => setSignatureWidthRatio(Number(e.target.value))} />
                  </label>
                )}
              </div>
              <div className="rdiv" />
              <div className="rgroup">
                <button type="button" className={`rbtn ${drawerTool === 'office_seal' ? 'active' : ''}`} onClick={() => setDrawerTool(drawerTool === 'office_seal' ? null : 'office_seal')}>
                  <Stamp size={14} /> 中文公章 / 智能骑缝章
                </button>
                <button type="button" className={`rbtn ${drawerTool === 'forms' ? 'active' : ''}`} onClick={() => setDrawerTool(drawerTool === 'forms' ? null : 'forms')}>
                  <CheckSquare size={14} /> 智能表单域 (AcroForm)
                </button>
              </div>
            </>
          )}

          {ribbonTab === 'convert' && (
            <div className="rgroup">
              <button type="button" className={`rbtn ${drawerTool === 'word_excel' ? 'active' : ''}`} onClick={() => setDrawerTool('word_excel')}>
                <FileOutput size={14} /> PDF 转 Word / 表格转 Excel
              </button>
              <button type="button" className={`rbtn ${drawerTool === 'ocr' ? 'active' : ''}`} onClick={() => setDrawerTool('ocr')}>
                <ScanText size={14} /> 高精度中文 OCR（双层 PDF / MD）
              </button>
              <button type="button" className={`rbtn ${drawerTool === 'images_convert' ? 'active' : ''}`} onClick={() => setDrawerTool('images_convert')}>
                <FileImage size={14} /> 多图合 PDF / PDF 转高清图片
              </button>
              <button type="button" className={`rbtn ${drawerTool === 'compare' ? 'active' : ''}`} onClick={() => setDrawerTool('compare')}>
                <GitCompareArrows size={14} /> 两份 PDF 视觉与文本对比
              </button>
              <button type="button" className={`rbtn ${drawerTool === 'stirling' ? 'active' : ''}`} onClick={() => setDrawerTool('stirling')}>
                <LayoutGrid size={14} /> 多 PDF 合并 / Stirling 联动
              </button>
            </div>
          )}

          {ribbonTab === 'protect' && (
            <>
              <div className="rgroup">
                <span className="pill pill-amber">密文框选模式已开启：在页面直接拖框即可标黑敏感区域（点击红框可撤销）</span>
                <button type="button" className={`rbtn ${drawerTool === 'redact_rules' ? 'active' : ''}`} onClick={() => setDrawerTool(drawerTool === 'redact_rules' ? null : 'redact_rules')}>
                  <ShieldAlert size={14} color="#dc2626" /> 一键手机号/身份证/关键词脱敏
                </button>
                <button type="button" className={`rbtn ${drawerTool === 'watermark' ? 'active' : ''}`} onClick={() => setDrawerTool(drawerTool === 'watermark' ? null : 'watermark')}>
                  <Droplets size={14} /> 中文防乱码水印
                </button>
                <button type="button" className={`rbtn ${drawerTool === 'security' ? 'active' : ''}`} onClick={() => setDrawerTool(drawerTool === 'security' ? null : 'security')}>
                  <KeyRound size={14} /> AES 加密 / 密码解密 / 隐私消毒
                </button>
                <button type="button" className={`rbtn ${drawerTool === 'stirling' ? 'active' : ''}`} onClick={() => setDrawerTool(drawerTool === 'stirling' ? null : 'stirling')}>
                  <Link2 size={14} /> Stirling-PDF 联动
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {editor.enabled && activeDoc?.isPdf && <EditToolbar save={() => void handleSaveWysiwyg()} />}

      {/* 轻量通知条（处理中 / 报错 / 成功产物快捷操作） */}
      {(busyMessage || errorMessage || lastResult) && (
        <div className="toast-strip">
          {busyMessage && (
            <div className="banner banner-info" style={{ padding: '7px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Loader2 size={15} className="spin" />
                <span>{busyMessage}</span>
              </div>
            </div>
          )}
          {errorMessage && (
            <div className="banner banner-error" style={{ padding: '7px 14px' }}>
              <span>{errorMessage}</span>
              <button type="button" className="btn btn-sm" onClick={() => setErrorMessage(null)}>关闭</button>
            </div>
          )}
          {lastResult && !busyMessage && !errorMessage && (
            <div className="banner banner-success" style={{ padding: '7px 14px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <CheckCircle2 size={15} />
                <span>{lastResult.message}</span>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                {lastResult.document && (
                  <>
                    <button type="button" className="btn btn-sm btn-success" onClick={() => void exportDocument(lastResult.document!)}>
                      <Download size={12} /> 另存为
                    </button>
                    {lastResult.document.isPdf && !lastResult.document.metadata.encrypted && lastResult.document.id !== activeDocId && (
                      <button type="button" className="btn btn-sm" onClick={() => setActiveDocId(lastResult.document!.id)}>
                        <BookOpen size={12} /> 切换查看新文档
                      </button>
                    )}
                  </>
                )}
                <button type="button" className="icon-btn" onClick={() => setLastResult(null)}>
                  <X size={14} />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* 第 4 层：主工作舞台（全屏组织页面网格 OR 一体化多模式画布 + 右侧滑出工具抽屉） */}
      <div className="acrobat-stage">
        <div className="acrobat-canvas-host">
          {ribbonTab === 'organize' ? (
            <OrganizePagesView
              activeDoc={activeDoc}
              allPdfDocs={documents}
              busy={isBusy}
              onOpenHeaderFooter={() => setDrawerTool('header_footer')}
              onDocumentUpdated={switchToResultDoc}
              onRunTask={runTask}
            />
          ) : editor.enabled && editor.flow && activeDoc?.isPdf ? (
            <FlowCanvas key={activeDoc.id} docId={activeDoc.id} zoom={zoom} initialPage={currentPage}/>
          ) : (
            <AcrobatCanvas
              activeDoc={activeDoc}
              meta={readerMeta}
              currentPage={currentPage}
              zoom={zoom}
              viewMode={viewMode}
              showRail={showRail}
              railTab={railTab}
              onRailTabChange={setRailTab}
              canvasMode={canvasMode}
              annotTool={annotTool}
              annotColor={annotColor}
              fillSubTool={fillSubTool}
              activeSignatureUrl={activeSignatureUrl}
              signatureWidthRatio={signatureWidthRatio}
              defaultFontKey="yahei"
              pickStampMode={pickStampMode}
              stampPoint={stampPoint}
              matches={matches}
              activeMatchIdx={activeMatchIdx}
              drafts={drafts}
              addedTexts={addedTexts}
              addedImages={addedImages}
              redactions={redactions}
              onZoomChange={setZoom}
              onPageChange={(p) => {
                setCurrentPage(p);
                setPageInput(String(p));
              }}
              onSelectMatchIdx={setActiveMatchIdx}
              onOpenFileClick={handleOpenFileClick}
              onOpenToolDrawer={(k) => setDrawerTool(k)}
              bookmarksDraft={bookmarksDraft}
              bookmarksDirty={bookmarksDirty}
              addBookmarkSignal={addBookmarkSignal}
              busy={isBusy}
              onChangeBookmarksDraft={(next) => {
                setBookmarksDraft(next);
                setBookmarksDirty(true);
              }}
              onSaveBookmarksDraft={() => void handleSaveBookmarksDraft()}
              onAutoDetectBookmarks={() => void handleAutoDetectBookmarks()}
              onAddDraft={(d) => setDrafts((prev) => [...prev, d])}
              onRemoveDraft={(id) => setDrafts((prev) => prev.filter((x) => x.id !== id))}
              onAddTextBox={(item) => editor.flow ? setErrorMessage("请先在编辑 PDF 中退出跨页重排") : setAddedTexts((prev) => [...prev, item])}
              onRemoveAddedText={(id) => setAddedTexts((prev) => prev.filter((x) => x.id !== id))}
              onAddImageOverlay={(item) => editor.flow ? setErrorMessage("请先在编辑 PDF 中退出跨页重排") : setAddedImages((prev) => [...prev, item])}
              onRemoveAddedImage={(id) => setAddedImages((prev) => prev.filter((x) => x.id !== id))}
              onAddRedaction={(rb) => setRedactions((prev) => [...prev, rb])}
              onRemoveRedaction={(id) => setRedactions((prev) => prev.filter((x) => x.id !== id))}
              onPickStampPoint={setStampPoint}
              viewportRef={viewportRef}
            />
          )}
        </div>

        <ProToolsDrawer
          toolKey={drawerTool}
          activeDoc={activeDoc}
          documents={documents}
          fonts={fonts}
          busy={isBusy}
          stampPoint={stampPoint}
          onClose={() => {
            setDrawerTool(null);
            setPickStampMode(false);
          }}
          onPickStampModeChange={setPickStampMode}
          onRunTask={runTask}
        />
      </div>

      {/* 第 5 层：底部专业状态栏 */}
      <footer className="acrobat-statusbar">
        <div className="status-left">
          <span>{activeDoc ? `${activeDoc.filename}` : '就绪'}</span>
          {activeDoc && activeDoc.isPdf && (
            <>
              {editor.enabled && editor.flow ? <span>· 跨页重排预览</span> :
                <span>· 第 {currentPage} / {readerMeta?.pageCount ?? activeDoc.pageCount} 页</span>}
              {currentDim && (
                <span>
                  · {(currentDim.width * 25.4 / 72).toFixed(0)} × {(currentDim.height * 25.4 / 72).toFixed(0)} mm
                </span>
              )}
              <span>· {(activeDoc.sizeBytes / 1024).toFixed(1)} KB</span>
              {Boolean(activeDoc.metadata.isLikelyScanned) && (
                <button
                  type="button"
                  className="status-action-pill"
                  onClick={() => setDrawerTool('ocr')}
                >
                  疑似扫描件 · 点此一键 OCR
                </button>
              )}
            </>
          )}
        </div>
        <div className="status-right">
          <span>Ctrl + 滚轮缩放</span>
          <input
            type="range"
            min={0.5}
            max={2.4}
            step={0.05}
            value={zoom}
            onChange={(e) => setZoom(Number(e.target.value))}
            style={{ width: 96 }}
          />
          <span style={{ minWidth: 40, textAlign: 'right' }}>{Math.round(zoom * 100)}%</span>
        </div>
      </footer>

      {/* 手写电子签名板弹窗 */}
      <SignaturePadModal
        open={showSigModal}
        onClose={() => setShowSigModal(false)}
        onSelectSignature={(dataUrl) => {
          setActiveSignatureUrl(dataUrl);
          setFillSubTool('signature');
        }}
      />

      {/* 文档属性弹窗 */}
      <PropertiesModal
        open={showPropsModal}
        activeDoc={activeDoc}
        busy={isBusy}
        onClose={() => setShowPropsModal(false)}
        onApplied={switchToResultDoc}
        onRunTask={runTask}
      />
    </div>
    </EditorContext.Provider>
  );
}

export default App;
