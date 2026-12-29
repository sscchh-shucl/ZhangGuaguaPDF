/**
 * 张瓜瓜PDF v2.0 核心一体化多模式沉浸文档画布（对标 Adobe Acrobat Pro 主工作区）：
 * 统一承载 5 大交互模式，无需离开文档即可完成全部高频可视化操作：
 * 1. 阅读与批注（连续/单页/双页、Ctrl+滚轮缩放、Ctrl+F高亮、划词浮动高亮条、点选删批注）
 * 2. 所见即所得「编辑 PDF」（直接点页面文字原地改字/改色/改字号/删除、新增文本框、插图与删图）
 * 3. 填写和签名（点击空白处直接打字、放 ✓ / ✗ 符号、放置手写电子签名）
 * 4. 可视化「密文涂黑 (Redact)」（鼠标拖框永久物理清除底层文字与扫描像素）
 * 5. 坐标拾取（配合右侧公章抽屉精准定点盖章）
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  FolderOpen,
  Highlighter,
  IndentDecrease,
  IndentIncrease,
  Pencil,
  Plus,
  Save,
  Sparkles,
  Trash2,
  Underline,
  X,
} from 'lucide-react';
import { PageEditor } from './PageEditor';
import { pdfStudioApi } from '../services/api-client';
import type {
  AnnotationToolType,
  BookmarkItem,
  CanvasMode,
  DocumentInfo,
  DraftAnnotation,
  EditableImageBlock,
  EditableTextBlock,
  EditableParagraph,
  PageDimension,
  PendingAddedImage,
  PendingAddedText,
  PendingRedactionBox,
  ReaderDocumentMeta,
  ReaderSearchMatch,
  StampPickPoint,
  TextLayerItem,
} from '../types/pdf-studio';

export type ReaderViewMode = 'continuous' | 'single' | 'double';
export type FillSignSubTool = 'type' | 'check' | 'cross' | 'signature';

interface SelectionPopoverState {
  page: number;
  rect: [number, number, number, number];
  text: string;
}

interface PageCanvasItemProps {
  docId: string;
  pageMeta: PageDimension;
  zoom: number;
  canvasMode: CanvasMode;
  annotTool: AnnotationToolType;
  annotColor: string;
  fillSubTool: FillSignSubTool;
  activeSignatureUrl: string | null;
  signatureWidthRatio: number;
  defaultFontKey: string;
  pickStampMode: boolean;
  stampPoint: StampPickPoint | null;
  searchMatches: ReaderSearchMatch[];
  activeMatchId: string | null;
  drafts: DraftAnnotation[];
  addedTexts: PendingAddedText[];
  addedImages: PendingAddedImage[];
  redactions: PendingRedactionBox[];
  onAddDraft: (draft: DraftAnnotation) => void;
  onRemoveDraft: (id: string) => void;
  onAddTextBox: (item: PendingAddedText) => void;
  onRemoveAddedText: (id: string) => void;
  onAddImageOverlay: (item: PendingAddedImage) => void;
  onRemoveAddedImage: (id: string) => void;
  onAddRedaction: (box: PendingRedactionBox) => void;
  onRemoveRedaction: (id: string) => void;
  onPickStampPoint?: (pt: StampPickPoint) => void;
  onBecomeVisible: (page: number) => void;
}

function AcrobatPageItem({
  docId,
  pageMeta,
  zoom,
  canvasMode,
  annotTool,
  annotColor,
  fillSubTool,
  activeSignatureUrl,
  signatureWidthRatio,
  defaultFontKey,
  pickStampMode,
  stampPoint,
  searchMatches,
  activeMatchId,
  drafts,
  addedTexts,
  addedImages,
  redactions,
  onAddDraft,
  onRemoveDraft,
  onAddTextBox,
  onRemoveAddedText,
  onAddImageOverlay,
  onRemoveAddedImage,
  onAddRedaction,
  onRemoveRedaction,
  onPickStampPoint,
  onBecomeVisible,
}: PageCanvasItemProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(pageMeta.page <= 2);
  const [textItems, setTextItems] = useState<TextLayerItem[]>([]);
  const [textLoaded, setTextLoaded] = useState(false);

  // 编辑模式数据
  const [paragraphs, setParagraphs] = useState<EditableParagraph[]>([]);
  const [editableTextBlocks, setEditableTextBlocks] = useState<EditableTextBlock[]>([]);
  const [editableImageBlocks, setEditableImageBlocks] = useState<EditableImageBlock[]>([]);
  const [blocksLoaded, setBlocksLoaded] = useState(false);
  const [skipped, setSkipped] = useState(0);

  // 划词浮动批注条
  const [selectionPop, setSelectionPop] = useState<SelectionPopoverState | null>(null);

  // 拖拽绘制状态（批注 / 密文涂黑）
  const [dragStart, setDragStart] = useState<[number, number] | null>(null);
  const [dragCurrent, setDragCurrent] = useState<[number, number] | null>(null);
  const [inkPoints, setInkPoints] = useState<Array<[number, number]>>([]);

  // 页面内联输入框（批注便签 / 编辑新增文字 / 点击填字）
  const [inlineInput, setInlineInput] = useState<{
    x: number;
    y: number;
    text: string;
    purpose: 'annot_note' | 'fill_type';
  } | null>(null);

  useEffect(() => {
    setTextItems([]);
    setTextLoaded(false);
    setParagraphs([]);
    setEditableTextBlocks([]);
    setEditableImageBlocks([]);
    setBlocksLoaded(false);
    setSkipped(0);
    setSelectionPop(null);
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
      { rootMargin: '380px 0px', threshold: [0.05, 0.35] },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [pageMeta.page, onBecomeVisible]);

  // 浏览/批注模式下按需加载透明文本层以支持划词复制与选字一键高亮
  useEffect(() => {
    if (!visible || textLoaded) return;
    setTextLoaded(true);
    void pdfStudioApi
      .getPageTextLayer(docId, pageMeta.page)
      .then((res) => setTextItems(res.items))
      .catch(() => setTextItems([]));
  }, [visible, textLoaded, docId, pageMeta.page]);

  // 进入「编辑 PDF」模式时按需加载当前页所有真实可编辑文本块与图片坐标框
  useEffect(() => {
    if (!visible || canvasMode !== 'edit' || blocksLoaded) return;
    setBlocksLoaded(true);
    void pdfStudioApi
      .getEditableBlocks(docId, pageMeta.page)
      .then((res) => {
        setParagraphs(res.paragraphs ?? []);
        setSkipped(res.skipped);
        setEditableTextBlocks(res.textBlocks);
        setEditableImageBlocks(res.imageBlocks);
      })
      .catch(() => {
        setEditableTextBlocks([]);
        setEditableImageBlocks([]);
      });
  }, [visible, canvasMode, blocksLoaded, docId, pageMeta.page]);

  const displayWidth = Math.round(pageMeta.width * zoom);
  const displayHeight = Math.round(pageMeta.height * zoom);
  const renderScale = Math.min(2.6, Math.max(1.25, Number((zoom * 1.45).toFixed(2))));
  const imageUrl = `/api/documents/${docId}/preview/${pageMeta.page}?scale=${renderScale}`;

  const getNormPos = (clientX: number, clientY: number): [number, number] => {
    const el = containerRef.current;
    if (!el) return [0.5, 0.5];
    const rect = el.getBoundingClientRect();
    const x = Math.min(0.99, Math.max(0.01, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.min(0.99, Math.max(0.01, (clientY - rect.top) / Math.max(1, rect.height)));
    return [Number(x.toFixed(4)), Number(y.toFixed(4))];
  };

  /** 浏览/批注选字模式下，监测用户鼠标拖选文字后弹出 Acrobat 风格浮动快捷高亮条 */
  const handleTextMouseUp = () => {
    if (canvasMode !== 'read' && !(canvasMode === 'annotate' && annotTool === 'select')) {
      return;
    }
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.toString().trim() || !containerRef.current) {
      setSelectionPop(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const selRect = range.getBoundingClientRect();
    const pageRect = containerRef.current.getBoundingClientRect();
    if (
      selRect.width < 4 ||
      selRect.height < 4 ||
      selRect.right < pageRect.left ||
      selRect.left > pageRect.right ||
      selRect.bottom < pageRect.top ||
      selRect.top > pageRect.bottom
    ) {
      setSelectionPop(null);
      return;
    }
    const x0 = Math.max(0, (selRect.left - pageRect.left) / pageRect.width);
    const y0 = Math.max(0, (selRect.top - pageRect.top) / pageRect.height);
    const x1 = Math.min(1, (selRect.right - pageRect.left) / pageRect.width);
    const y1 = Math.min(1, (selRect.bottom - pageRect.top) / pageRect.height);
    setSelectionPop({
      page: pageMeta.page,
      rect: [Number(x0.toFixed(4)), Number(y0.toFixed(4)), Number(x1.toFixed(4)), Number(y1.toFixed(4))],
      text: sel.toString().trim(),
    });
  };

  const applySelectionQuickAnnot = (type: 'highlight' | 'underline', hex: string) => {
    if (!selectionPop) return;
    onAddDraft({
      id: `sel-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      type,
      page: pageMeta.page,
      colorHex: hex,
      opacity: type === 'highlight' ? 0.38 : 0.95,
      strokeWidth: 2.0,
      rect: selectionPop.rect,
    });
    window.getSelection()?.removeAllRanges();
    setSelectionPop(null);
  };

  /** 画布通用点击/拖拽交互（按当前模式路由：定点盖章 / 批注绘制 / 密文涂黑 / 填单签名 / 编辑新增） */
  const handleOverlayMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    const pt = getNormPos(e.clientX, e.clientY);

    if (pickStampMode && onPickStampPoint) {
      onPickStampPoint({ page: pageMeta.page, xRatio: pt[0], yRatio: pt[1] });
      return;
    }

    if (canvasMode === 'redact') {
      e.preventDefault();
      setDragStart(pt);
      setDragCurrent(pt);
      return;
    }

    if (canvasMode === 'annotate' && annotTool !== 'select') {
      e.preventDefault();
      if (annotTool === 'text') {
        setInlineInput({ x: pt[0], y: pt[1], text: '', purpose: 'annot_note' });
        return;
      }
      if (annotTool === 'ink') {
        setInkPoints([pt]);
        return;
      }
      setDragStart(pt);
      setDragCurrent(pt);
      return;
    }

    if (canvasMode === 'fill_sign') {
      e.preventDefault();
      if (fillSubTool === 'type') {
        setInlineInput({ x: pt[0], y: pt[1], text: '', purpose: 'fill_type' });
      } else if (fillSubTool === 'check' || fillSubTool === 'cross') {
        const symbol = fillSubTool === 'check' ? '✓' : '✗';
        onAddTextBox({
          id: `sym-${Date.now()}-${Math.random().toString(16).slice(2)}`,
          page: pageMeta.page,
          rect: [pt[0] - 0.012, pt[1] - 0.015, Math.min(0.98, pt[0] + 0.06), Math.min(0.98, pt[1] + 0.04)],
          text: symbol,
          fontSize: 16,
          colorHex: fillSubTool === 'check' ? '#059669' : '#DC2626',
          fontKey: defaultFontKey,
        });
      } else if (fillSubTool === 'signature' && activeSignatureUrl) {
        const w = signatureWidthRatio;
        const h = Number((w * 0.42).toFixed(4));
        onAddImageOverlay({
          id: `sig-${Date.now()}-${Math.random().toString(16).slice(2)}`,
          page: pageMeta.page,
          rect: [
            Math.max(0.02, pt[0] - w / 2),
            Math.max(0.02, pt[1] - h / 2),
            Math.min(0.98, pt[0] + w / 2),
            Math.min(0.98, pt[1] + h / 2),
          ],
          imageDataUrl: activeSignatureUrl,
          opacity: 0.96,
        });
      }
    }
  };

  const handleOverlayMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    if (canvasMode === 'annotate' && annotTool === 'ink' && inkPoints.length > 0) {
      setInkPoints((prev) => [...prev, getNormPos(e.clientX, e.clientY)]);
      return;
    }
    if (dragStart) {
      setDragCurrent(getNormPos(e.clientX, e.clientY));
    }
  };

  const handleOverlayMouseUp = () => {
    if (canvasMode === 'annotate' && annotTool === 'ink' && inkPoints.length >= 2) {
      onAddDraft({
        id: `ink-${Date.now()}-${Math.random().toString(16).slice(2)}`,
        type: 'ink',
        page: pageMeta.page,
        colorHex: annotColor,
        opacity: 0.92,
        strokeWidth: 2.2,
        points: inkPoints,
      });
      setInkPoints([]);
      return;
    }

    if (dragStart && dragCurrent) {
      const dx = Math.abs(dragCurrent[0] - dragStart[0]);
      const dy = Math.abs(dragCurrent[1] - dragStart[1]);
      if (dx > 0.008 || dy > 0.008) {
        const rect: [number, number, number, number] = [
          Math.min(dragStart[0], dragCurrent[0]),
          Math.min(dragStart[1], dragCurrent[1]),
          Math.max(dragStart[0], dragCurrent[0]),
          Math.max(dragStart[1], dragCurrent[1]),
        ];

        if (canvasMode === 'redact') {
          onAddRedaction({
            id: `red-${Date.now()}-${Math.random().toString(16).slice(2)}`,
            page: pageMeta.page,
            rect,
            overlayText: '',
          });
        } else if (canvasMode === 'annotate' && annotTool !== 'select' && annotTool !== 'text' && annotTool !== 'ink') {
          if (annotTool === 'arrow') {
            onAddDraft({
              id: `arr-${Date.now()}-${Math.random().toString(16).slice(2)}`,
              type: 'arrow',
              page: pageMeta.page,
              colorHex: annotColor,
              opacity: 0.95,
              strokeWidth: 2.2,
              points: [dragStart, dragCurrent],
            });
          } else {
            onAddDraft({
              id: `an-${Date.now()}-${Math.random().toString(16).slice(2)}`,
              type: annotTool,
              page: pageMeta.page,
              colorHex: annotColor,
              opacity: annotTool === 'highlight' ? 0.38 : 0.92,
              strokeWidth: 2.0,
              rect,
            });
          }
        }
      }
    }
    setDragStart(null);
    setDragCurrent(null);
  };

  const commitInlineInput = () => {
    if (!inlineInput) return;
    const val = inlineInput.text.trim();
    if (val) {
      const rect: [number, number, number, number] = [
        inlineInput.x,
        inlineInput.y,
        Math.min(0.96, inlineInput.x + 0.28),
        Math.min(0.96, inlineInput.y + 0.08),
      ];
      if (inlineInput.purpose === 'annot_note') {
        onAddDraft({
          id: `note-${Date.now()}`,
          type: 'text',
          page: pageMeta.page,
          colorHex: annotColor,
          opacity: 0.95,
          strokeWidth: 1.0,
          rect,
          text: val,
          fontSize: 13,
        });
      } else {
        onAddTextBox({
          id: `txt-${Date.now()}`,
          page: pageMeta.page,
          rect,
          text: val,
          fontSize: 13,
          colorHex: '#0F172A',
          fontKey: defaultFontKey,
        });
      }
    }
    setInlineInput(null);
  };

  const svgInteractive =
    pickStampMode ||
    canvasMode === 'redact' ||
    canvasMode === 'fill_sign' ||
    (canvasMode === 'annotate' && annotTool !== 'select');

  return (
    <div
      ref={containerRef}
      data-reader-page={pageMeta.page}
      className="reader-page-card"
      style={{ width: displayWidth, height: displayHeight }}
      onMouseUp={handleTextMouseUp}
    >
      {visible ? (
        <img src={imageUrl} alt={`第 ${pageMeta.page} 页`} className="reader-page-img" draggable={false} />
      ) : (
        <div className="reader-page-placeholder">正在加载第 {pageMeta.page} 页…</div>
      )}

      {/* 1. 透明可选文字层（浏览与选字模式下支持划词复制与弹出高亮条） */}
      {visible && (canvasMode === 'read' || (canvasMode === 'annotate' && annotTool === 'select')) && !pickStampMode && textItems.length > 0 && (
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

      {/* 划词选中后自动弹出的 Acrobat 风格迷你浮动批注条 */}
      {selectionPop && (
        <div
          className="selection-mini-bar"
          style={{
            left: `${Math.min(68, Math.max(2, selectionPop.rect[0] * 100))}%`,
            top: `${Math.max(1, selectionPop.rect[1] * 100 - 6)}%`,
          }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <button type="button" title="黄色高亮" onClick={() => applySelectionQuickAnnot('highlight', '#FACC15')}>
            <Highlighter size={13} color="#ca8a04" /> 高亮
          </button>
          <button type="button" title="绿色高亮" onClick={() => applySelectionQuickAnnot('highlight', '#4ADE80')}>
            <Highlighter size={13} color="#16a34a" /> 绿标
          </button>
          <button type="button" title="红色下划线" onClick={() => applySelectionQuickAnnot('underline', '#EF4444')}>
            <Underline size={13} color="#dc2626" /> 下划线
          </button>
          <button
            type="button"
            title="复制选中文字"
            onClick={() => {
              void navigator.clipboard.writeText(selectionPop.text);
              setSelectionPop(null);
            }}
          >
            <Copy size={13} /> 复制
          </button>
        </div>
      )}

      {/* 2. 全文搜索命中高亮层 */}
      {searchMatches.length > 0 && (
        <div className="reader-search-layer">
          {searchMatches.map((m) => (
            <div
              key={m.id}
              className={`reader-search-hit ${m.id === activeMatchId ? 'active' : ''}`}
              style={{
                left: `${m.rect[0] * 100}%`,
                top: `${m.rect[1] * 100}%`,
                width: `${(m.rect[2] - m.rect[0]) * 100}%`,
                height: `${(m.rect[3] - m.rect[1]) * 100}%`,
              }}
            />
          ))}
        </div>
      )}

      {visible && <PageEditor docId={docId} page={pageMeta} zoom={zoom} scale={renderScale}
        paragraphs={paragraphs} texts={editableTextBlocks} images={editableImageBlocks} skipped={skipped} ready={blocksLoaded} />}

      {/* 4. 新增文本框 / 点击填字 / 手写签名图片可视化预览层 */}
      {(addedTexts.length > 0 || addedImages.length > 0) && (
        <div className="added-overlays-layer">
          {addedTexts.map((at) => (
            <div
              key={at.id}
              className="added-text-chip"
              style={{
                left: `${at.rect[0] * 100}%`,
                top: `${at.rect[1] * 100}%`,
                fontSize: Math.max(10, Math.round(at.fontSize * zoom)),
                color: at.colorHex,
              }}
            >
              <span>{at.text}</span>
              <button type="button" className="chip-del" title="移除" onClick={() => onRemoveAddedText(at.id)}>
                ×
              </button>
            </div>
          ))}
          {addedImages.map((ai) => (
            <div
              key={ai.id}
              className="added-image-chip"
              style={{
                left: `${ai.rect[0] * 100}%`,
                top: `${ai.rect[1] * 100}%`,
                width: `${(ai.rect[2] - ai.rect[0]) * 100}%`,
                height: `${(ai.rect[3] - ai.rect[1]) * 100}%`,
              }}
            >
              <img src={ai.imageDataUrl} alt="叠加签名/图片" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
              <button type="button" className="chip-del" title="移除" onClick={() => onRemoveAddedImage(ai.id)}>
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {/* 5. 矢量批注、密文涂黑与绘制交互 SVG 层 */}
      <svg
        className={`reader-annot-svg ${svgInteractive ? 'active' : 'passive'}`}
        width={displayWidth}
        height={displayHeight}
        onMouseDown={handleOverlayMouseDown}
        onMouseMove={handleOverlayMouseMove}
        onMouseUp={handleOverlayMouseUp}
        onMouseLeave={handleOverlayMouseUp}
      >
        {/* 已绘制的草稿批注（点击可直接单条删除） */}
        {drafts.map((item) => {
          const commonProps = {
            style: { cursor: 'pointer', pointerEvents: 'auto' as const },
            onClick: (e: React.MouseEvent) => {
              if (canvasMode === 'annotate' && annotTool === 'select') {
                e.stopPropagation();
                onRemoveDraft(item.id);
              }
            },
          };
          if (item.type === 'highlight' && item.rect) {
            const [x0, y0, x1, y1] = item.rect;
            return (
              <rect
                key={item.id}
                {...commonProps}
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
                {...commonProps}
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
                {...commonProps}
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
            const ang = Math.atan2(y2 - y1, x2 - x1);
            const hd = 12;
            const lx = x2 - hd * Math.cos(ang - Math.PI / 6);
            const ly = y2 - hd * Math.sin(ang - Math.PI / 6);
            const rx = x2 - hd * Math.cos(ang + Math.PI / 6);
            const ry = y2 - hd * Math.sin(ang + Math.PI / 6);
            return (
              <g key={item.id} {...commonProps} stroke={item.colorHex} strokeWidth={item.strokeWidth} fill="none">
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
                {...commonProps}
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
              <g key={item.id} {...commonProps}>
                <rect
                  x={`${x0 * 100}%`}
                  y={`${y0 * 100}%`}
                  width={`${(x1 - x0) * 100}%`}
                  height={`${(y1 - y0) * 100}%`}
                  fill="#FEFCE8"
                  fillOpacity={0.95}
                  stroke={item.colorHex}
                  strokeWidth={1.2}
                  rx={4}
                />
                <foreignObject x={`${x0 * 100}%`} y={`${y0 * 100}%`} width={`${(x1 - x0) * 100}%`} height={`${(y1 - y0) * 100}%`}>
                  <div style={{ padding: '4px 6px', fontSize: Math.max(11, Math.round((item.fontSize ?? 13) * zoom)), color: item.colorHex }}>
                    {item.text}
                  </div>
                </foreignObject>
              </g>
            );
          }
          return null;
        })}

        {/* 待应用的永久密文涂黑红框预览（点击单个框可撤销） */}
        {redactions.map((rb) => (
          <rect
            key={rb.id}
            x={`${rb.rect[0] * 100}%`}
            y={`${rb.rect[1] * 100}%`}
            width={`${(rb.rect[2] - rb.rect[0]) * 100}%`}
            height={`${(rb.rect[3] - rb.rect[1]) * 100}%`}
            fill="#000000"
            fillOpacity={0.82}
            stroke="#EF4444"
            strokeWidth={2}
            style={{ cursor: 'pointer', pointerEvents: 'auto' }}
            onClick={(e) => {
              e.stopPropagation();
              onRemoveRedaction(rb.id);
            }}
          />
        ))}

        {/* 拖拽实时预览框 */}
        {dragStart && dragCurrent && (
          <rect
            x={`${Math.min(dragStart[0], dragCurrent[0]) * 100}%`}
            y={`${Math.min(dragStart[1], dragCurrent[1]) * 100}%`}
            width={`${Math.abs(dragCurrent[0] - dragStart[0]) * 100}%`}
            height={`${Math.abs(dragCurrent[1] - dragStart[1]) * 100}%`}
            fill={canvasMode === 'redact' ? '#000000' : annotTool === 'highlight' ? annotColor : 'none'}
            fillOpacity={canvasMode === 'redact' ? 0.55 : 0.3}
            stroke={canvasMode === 'redact' ? '#EF4444' : annotColor}
            strokeWidth={1.8}
            strokeDasharray="4 3"
          />
        )}
        {inkPoints.length >= 2 && (
          <polyline
            points={inkPoints.map((pt) => `${pt[0] * displayWidth},${pt[1] * displayHeight}`).join(' ')}
            fill="none"
            stroke={annotColor}
            strokeWidth={2.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>

      {/* 定点盖章坐标红圈标记 */}
      {pickStampMode && stampPoint && stampPoint.page === pageMeta.page && (
        <div
          className="stamp-marker"
          style={{ left: `${stampPoint.xRatio * 100}%`, top: `${stampPoint.yRatio * 100}%` }}
        />
      )}

      {/* 内联文字输入框（便签 / 编辑新增文字 / 点击填字） */}
      {inlineInput && (
        <div
          className="reader-note-popover"
          style={{
            left: `${Math.min(68, inlineInput.x * 100)}%`,
            top: `${Math.min(80, inlineInput.y * 100)}%`,
          }}
        >
          <textarea
            autoFocus
            rows={2}
            className="textarea"
            placeholder={
              inlineInput.purpose === 'annot_note'
                ? '输入中文便签批注…'
                : '直接输入表单填写文字…'
            }
            value={inlineInput.text}
            onChange={(e) => setInlineInput({ ...inlineInput, text: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                commitInlineInput();
              }
              if (e.key === 'Escape') setInlineInput(null);
            }}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => setInlineInput(null)}>取消</button>
            <button type="button" className="btn btn-sm btn-primary" onClick={commitInlineInput}>确定</button>
          </div>
        </div>
      )}

      <span className="reader-page-badge">第 {pageMeta.page} 页</span>
    </div>
  );
}

interface AcrobatCanvasProps {
  activeDoc: DocumentInfo | null;
  meta: ReaderDocumentMeta | null;
  currentPage: number;
  zoom: number;
  viewMode: ReaderViewMode;
  showRail: boolean;
  railTab: 'thumbnails' | 'bookmarks' | 'search' | 'comments';
  onRailTabChange: (tab: 'thumbnails' | 'bookmarks' | 'search' | 'comments') => void;
  canvasMode: CanvasMode;
  annotTool: AnnotationToolType;
  annotColor: string;
  fillSubTool: FillSignSubTool;
  activeSignatureUrl: string | null;
  signatureWidthRatio: number;
  defaultFontKey: string;
  pickStampMode: boolean;
  stampPoint: StampPickPoint | null;
  matches: ReaderSearchMatch[];
  activeMatchIdx: number;
  drafts: DraftAnnotation[];
  addedTexts: PendingAddedText[];
  addedImages: PendingAddedImage[];
  redactions: PendingRedactionBox[];
  onZoomChange: (nextZoom: number) => void;
  onPageChange: (page: number) => void;
  onSelectMatchIdx: (idx: number) => void;
  onOpenFileClick: () => void;
  onOpenToolDrawer: (key: 'bookmarks' | 'ocr') => void;
  bookmarksDraft: BookmarkItem[];
  bookmarksDirty: boolean;
  addBookmarkSignal: number;
  busy: boolean;
  onChangeBookmarksDraft: (next: BookmarkItem[]) => void;
  onSaveBookmarksDraft: () => void;
  onAutoDetectBookmarks: () => void;
  onAddDraft: (draft: DraftAnnotation) => void;
  onRemoveDraft: (id: string) => void;
  onAddTextBox: (item: PendingAddedText) => void;
  onRemoveAddedText: (id: string) => void;
  onAddImageOverlay: (item: PendingAddedImage) => void;
  onRemoveAddedImage: (id: string) => void;
  onAddRedaction: (box: PendingRedactionBox) => void;
  onRemoveRedaction: (id: string) => void;
  onPickStampPoint?: (pt: StampPickPoint) => void;
  viewportRef: React.MutableRefObject<HTMLDivElement | null>;
}

export function AcrobatCanvas({
  activeDoc,
  meta,
  currentPage,
  zoom,
  viewMode,
  showRail,
  railTab,
  onRailTabChange,
  canvasMode,
  annotTool,
  annotColor,
  fillSubTool,
  activeSignatureUrl,
  signatureWidthRatio,
  defaultFontKey,
  pickStampMode,
  stampPoint,
  matches,
  activeMatchIdx,
  drafts,
  addedTexts,
  addedImages,
  redactions,
  onZoomChange,
  onPageChange,
  onSelectMatchIdx,
  onOpenFileClick,
  onOpenToolDrawer,
  bookmarksDraft,
  bookmarksDirty,
  addBookmarkSignal,
  busy,
  onChangeBookmarksDraft,
  onSaveBookmarksDraft,
  onAutoDetectBookmarks,
  onAddDraft,
  onRemoveDraft,
  onAddTextBox,
  onRemoveAddedText,
  onAddImageOverlay,
  onRemoveAddedImage,
  onAddRedaction,
  onRemoveRedaction,
  onPickStampPoint,
  viewportRef,
}: AcrobatCanvasProps) {
  const [railWidth, setRailWidth] = useState(() => {
    try { return Number(localStorage.getItem('readerRailWidth')) || 224; }
    catch { return 224; }
  });
  const resizeRail = (width: number) => {
    const next = Math.round(Math.max(160, Math.min(width, 520, window.innerWidth * 0.5)));
    setRailWidth(next);
    try { localStorage.setItem('readerRailWidth', String(next)); } catch { /* 允许禁用存储 */ }
  };

  // 左侧书签栏原地新增与行内编辑状态
  const [addingBookmark, setAddingBookmark] = useState(false);
  const [newBmTitle, setNewBmTitle] = useState('');
  const [newBmLevel, setNewBmLevel] = useState(1);
  const [newBmPage, setNewBmPage] = useState(1);
  const [editingBmIdx, setEditingBmIdx] = useState<number | null>(null);
  const [editBmTitle, setEditBmTitle] = useState('');
  const [editBmPage, setEditBmPage] = useState(1);

  // 响应顶部按钮或 Ctrl+B 快捷键：立刻打开「将当前页添加为书签」输入框
  useEffect(() => {
    if (addBookmarkSignal > 0 && activeDoc?.isPdf) {
      setAddingBookmark(true);
      setNewBmPage(currentPage);
      setNewBmTitle(`第 ${currentPage} 页书签`);
      setNewBmLevel(1);
    }
  }, [addBookmarkSignal, activeDoc?.isPdf, currentPage]);

  const commitAddBookmark = () => {
    const title = newBmTitle.trim();
    if (!title) return;
    const maxP = meta?.pageCount ?? activeDoc?.pageCount ?? 1;
    const clampedPage = Math.min(maxP, Math.max(1, Number(newBmPage) || currentPage));
    const nextItem: BookmarkItem = {
      level: Math.min(4, Math.max(1, newBmLevel)),
      title,
      page: clampedPage,
    };
    onChangeBookmarksDraft([...bookmarksDraft, nextItem]);
    setAddingBookmark(false);
    setNewBmTitle('');
  };

  const startEditBookmark = (idx: number) => {
    const target = bookmarksDraft[idx];
    if (!target) return;
    setEditingBmIdx(idx);
    setEditBmTitle(target.title);
    setEditBmPage(target.page);
  };

  const commitEditBookmark = (idx: number) => {
    const title = editBmTitle.trim();
    if (!title) return;
    const maxP = meta?.pageCount ?? activeDoc?.pageCount ?? 1;
    const clampedPage = Math.min(maxP, Math.max(1, Number(editBmPage) || 1));
    const next = [...bookmarksDraft];
    next[idx] = { ...next[idx], title, page: clampedPage };
    onChangeBookmarksDraft(next);
    setEditingBmIdx(null);
  };

  const adjustBookmarkLevel = (idx: number, delta: -1 | 1) => {
    const next = [...bookmarksDraft];
    const target = next[idx];
    if (!target) return;
    const nextLevel = Math.min(4, Math.max(1, target.level + delta));
    next[idx] = { ...target, level: nextLevel };
    onChangeBookmarksDraft(next);
  };

  const moveBookmark = (idx: number, delta: -1 | 1) => {
    const swapIdx = idx + delta;
    if (swapIdx < 0 || swapIdx >= bookmarksDraft.length) return;
    const next = [...bookmarksDraft];
    const tmp = next[idx];
    next[idx] = next[swapIdx];
    next[swapIdx] = tmp;
    onChangeBookmarksDraft(next);
  };

  const removeBookmark = (idx: number) => {
    onChangeBookmarksDraft(bookmarksDraft.filter((_, i) => i !== idx));
    if (editingBmIdx === idx) setEditingBmIdx(null);
  };

  // 支持 Acrobat 经典 Ctrl + 鼠标滚轮丝滑缩放
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey) return;
    e.preventDefault();
    const step = e.deltaY < 0 ? 0.12 : -0.12;
    onZoomChange(Number(Math.min(2.6, Math.max(0.45, zoom + step)).toFixed(2)));
  };

  const scrollToPage = useCallback(
    (page: number) => {
      onPageChange(page);
      if (viewMode === 'continuous' && viewportRef.current) {
        const el = viewportRef.current.querySelector(`[data-reader-page="${page}"]`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    },
    [onPageChange, viewMode, viewportRef],
  );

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


  const addedTextByPage = useMemo(() => {
    const map = new Map<number, PendingAddedText[]>();
    for (const item of addedTexts) {
      const list = map.get(item.page) ?? [];
      list.push(item);
      map.set(item.page, list);
    }
    return map;
  }, [addedTexts]);

  const addedImgByPage = useMemo(() => {
    const map = new Map<number, PendingAddedImage[]>();
    for (const item of addedImages) {
      const list = map.get(item.page) ?? [];
      list.push(item);
      map.set(item.page, list);
    }
    return map;
  }, [addedImages]);


  const redactionsByPage = useMemo(() => {
    const map = new Map<number, PendingRedactionBox[]>();
    for (const item of redactions) {
      const list = map.get(item.page) ?? [];
      list.push(item);
      map.set(item.page, list);
    }
    return map;
  }, [redactions]);

  const visiblePages = useMemo(() => {
    if (!meta) return [];
    if (viewMode === 'continuous') return meta.pages;
    if (viewMode === 'single') return meta.pages.slice(currentPage - 1, currentPage);
    const startIdx = Math.floor((currentPage - 1) / 2) * 2;
    return meta.pages.slice(startIdx, startIdx + 2);
  }, [meta, viewMode, currentPage]);

  if (!activeDoc || !activeDoc.isPdf) {
    return (
      <div className="reader-empty-hero">
        <div className="reader-empty-card">
          <img src="/guagua.png" width="88" height="88" alt="" />
          <h2>张瓜瓜PDF</h2>
          <p>
            请点击左上角「<strong>打开</strong>」或<strong>直接将任意 PDF 文件拖入窗口</strong>。
            <br />
            支持多标签页阅读、所见即所得直接改字、缩略图拖拽组织页面、手写签名板、可视化密文涂黑与高精度离线中文 OCR。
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
          <h3>当前文档受 AES-256 密码保护</h3>
          <p>加密输出文件无法免密预览，请点击顶部「另存为」保存到本地，或在「保护与密文 → 解密」中输入密码解除保护。</p>
        </div>
      </div>
    );
  }

  const activeMatchId = matches[activeMatchIdx]?.id ?? null;

  return (
    <div className="reader-body">
      {showRail && (
        <aside className="reader-rail" style={{ width: railWidth }}>
          <div
            role="separator" tabIndex={0} aria-orientation="vertical" aria-label="调整侧栏宽度"
            aria-valuemin={160} aria-valuemax={520} aria-valuenow={railWidth}
            className="rail-resizer" title="拖动调整宽度，双击恢复默认"
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                resizeRail(e.clientX - e.currentTarget.parentElement!.getBoundingClientRect().left);
              }
            }}
            onDoubleClick={() => resizeRail(224)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                e.preventDefault();
                resizeRail(railWidth + (e.key === 'ArrowLeft' ? -12 : 12));
              }
            }}
          />
          <div className="reader-rail-tabs four-cols">
            <button type="button" className={railTab === 'thumbnails' ? 'active' : ''} onClick={() => onRailTabChange('thumbnails')}>
              缩略图
            </button>
            <button type="button" className={railTab === 'bookmarks' ? 'active' : ''} onClick={() => onRailTabChange('bookmarks')}>
              书签
            </button>
            <button type="button" className={railTab === 'search' ? 'active' : ''} onClick={() => onRailTabChange('search')}>
              搜索
            </button>
            <button type="button" className={railTab === 'comments' ? 'active' : ''} onClick={() => onRailTabChange('comments')}>
              批注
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
                    src={`/api/documents/${activeDoc.id}/preview/${pg.page}?scale=0.85`}
                    alt={`第 ${pg.page} 页`}
                    loading="lazy"
                  />
                  <span>第 {pg.page} 页</span>
                </button>
              ))}

            {railTab === 'bookmarks' && (
              <div className="bookmark-rail-wrap">
                {/* 书签常驻顶部快捷栏：随时手动添加当前页为书签、智能识别目录、保存回 PDF */}
                <div className="bookmark-rail-toolbar">
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    title="将当前阅读页加入书签 (Ctrl+B)"
                    onClick={() => {
                      setAddingBookmark(true);
                      setNewBmPage(currentPage);
                      setNewBmTitle(`第 ${currentPage} 页书签`);
                      setNewBmLevel(1);
                    }}
                  >
                    <Plus size={13} />
                    添加当前页
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    disabled={busy}
                    title="自动扫描全文标题生成中文多级目录"
                    onClick={onAutoDetectBookmarks}
                  >
                    <Sparkles size={13} />
                    智能提取
                  </button>
                </div>

                {bookmarksDirty && (
                  <button
                    type="button"
                    className="btn btn-sm btn-success"
                    style={{ width: '100%' }}
                    disabled={busy}
                    onClick={onSaveBookmarksDraft}
                  >
                    <Save size={13} />
                    保存书签更改到 PDF（{bookmarksDraft.length}）
                  </button>
                )}

                {addingBookmark && (
                  <form
                    className="bookmark-add-box"
                    onSubmit={(e) => {
                      e.preventDefault();
                      commitAddBookmark();
                    }}
                  >
                    <input
                      autoFocus
                      className="input"
                      style={{ padding: '5px 7px', fontSize: 12 }}
                      placeholder="输入书签名称…"
                      value={newBmTitle}
                      onChange={(e) => setNewBmTitle(e.target.value)}
                    />
                    <div style={{ display: 'flex', gap: 5, marginTop: 6 }}>
                      <select
                        className="select"
                        style={{ flex: 1, padding: '4px 5px', fontSize: 11.5 }}
                        value={newBmLevel}
                        onChange={(e) => setNewBmLevel(Number(e.target.value))}
                      >
                        <option value={1}>1 级书签</option>
                        <option value={2}>2 级子书签</option>
                        <option value={3}>3 级子书签</option>
                        <option value={4}>4 级子书签</option>
                      </select>
                      <input
                        type="number"
                        className="input"
                        style={{ width: 60, padding: '4px 5px', fontSize: 11.5 }}
                        min={1}
                        max={meta?.pageCount ?? activeDoc.pageCount}
                        value={newBmPage}
                        onChange={(e) => setNewBmPage(Number(e.target.value))}
                        title="跳转页码"
                      />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 5, marginTop: 6 }}>
                      <button type="button" className="btn btn-sm" onClick={() => setAddingBookmark(false)}>
                        取消
                      </button>
                      <button type="submit" className="btn btn-sm btn-primary" disabled={!newBmTitle.trim()}>
                        确定添加
                      </button>
                    </div>
                  </form>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {bookmarksDraft.length > 0 ? (
                    bookmarksDraft.map((bm, idx) => (
                      <div key={`${idx}-${bm.page}-${bm.title}`} className="bookmark-row-card">
                        {editingBmIdx === idx ? (
                          <form
                            style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 5 }}
                            onSubmit={(e) => {
                              e.preventDefault();
                              commitEditBookmark(idx);
                            }}
                          >
                            <input
                              autoFocus
                              className="input"
                              style={{ padding: '4px 6px', fontSize: 12 }}
                              value={editBmTitle}
                              onChange={(e) => setEditBmTitle(e.target.value)}
                            />
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                              <input
                                type="number"
                                className="input"
                                style={{ width: 58, padding: '3px 5px', fontSize: 11.5 }}
                                min={1}
                                max={meta?.pageCount ?? activeDoc.pageCount}
                                value={editBmPage}
                                onChange={(e) => setEditBmPage(Number(e.target.value))}
                              />
                              <div style={{ display: 'flex', gap: 4 }}>
                                <button type="button" className="icon-btn" onClick={() => setEditingBmIdx(null)} title="取消">
                                  <X size={13} />
                                </button>
                                <button type="submit" className="icon-btn" style={{ color: '#059669' }} title="确认">
                                  <Check size={13} />
                                </button>
                              </div>
                            </div>
                          </form>
                        ) : (
                          <>
                            <button
                              type="button"
                              className="bookmark-item-btn"
                              style={{ paddingLeft: `${6 + (bm.level - 1) * 12}px` }}
                              onClick={() => scrollToPage(bm.page)}
                              title={`点击跳转至第 ${bm.page} 页`}
                            >
                              <span className="bookmark-title">{bm.title}</span>
                              <span className="bookmark-page">P{bm.page}</span>
                            </button>
                            <div className="bookmark-row-tools">
                              <button type="button" className="icon-btn" title="编辑名称与页码" onClick={() => startEditBookmark(idx)}>
                                <Pencil size={11} />
                              </button>
                              <button type="button" className="icon-btn" title="升一级" disabled={bm.level <= 1} onClick={() => adjustBookmarkLevel(idx, -1)}>
                                <IndentDecrease size={11} />
                              </button>
                              <button type="button" className="icon-btn" title="降一级为子书签" disabled={bm.level >= 4} onClick={() => adjustBookmarkLevel(idx, 1)}>
                                <IndentIncrease size={11} />
                              </button>
                              <button type="button" className="icon-btn" title="上移" disabled={idx === 0} onClick={() => moveBookmark(idx, -1)}>
                                <ArrowUp size={11} />
                              </button>
                              <button type="button" className="icon-btn" title="下移" disabled={idx === bookmarksDraft.length - 1} onClick={() => moveBookmark(idx, 1)}>
                                <ArrowDown size={11} />
                              </button>
                              <button type="button" className="icon-btn" title="删除书签" onClick={() => removeBookmark(idx)}>
                                <Trash2 size={11} />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    ))
                  ) : (
                    <div className="rail-empty">
                      <p>当前文档暂无书签。</p>
                      <p style={{ fontSize: 11, marginTop: 4 }}>
                        点击上方「<strong>添加当前页</strong>」或按 <strong>Ctrl+B</strong> 即可随时自己加书签！
                      </p>
                    </div>
                  )}
                </div>
              </div>
            )}

            {railTab === 'search' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {matches.length === 0 ? (
                  <div className="rail-empty">
                    <p>按 Ctrl+F 或在顶部输入关键词搜索</p>
                    {Boolean(activeDoc.metadata.isLikelyScanned) && (
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => onOpenToolDrawer('ocr')}>
                        扫描件？先一键 OCR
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
                        onSelectMatchIdx(idx);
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

            {railTab === 'comments' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {drafts.length === 0 ? (
                  <div className="rail-empty">暂无待保存批注，可在画布划选文字或用顶部批注工具添加。</div>
                ) : (
                  drafts.map((d, idx) => (
                    <div key={d.id} className="comment-rail-item">
                      <div style={{ cursor: 'pointer', flex: 1 }} onClick={() => scrollToPage(d.page)}>
                        <strong>#{idx + 1} · 第 {d.page} 页</strong>
                        <div style={{ fontSize: 11.5, color: '#64748b' }}>
                          {d.type === 'text' ? d.text : `图形/高亮批注 (${d.type})`}
                        </div>
                      </div>
                      <button type="button" className="icon-btn" title="删除此条批注" onClick={() => onRemoveDraft(d.id)}>
                        <Trash2 size={13} />
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </aside>
      )}

      <div ref={viewportRef} className="reader-viewport" onWheel={handleWheel}>
        <div className={`reader-pages-stack mode-${viewMode}`}>
          {visiblePages.map((pg) => (
            <AcrobatPageItem
              key={`${activeDoc.id}-${pg.page}`}
              docId={activeDoc.id}
              pageMeta={pg}
              zoom={zoom}
              canvasMode={canvasMode}
              annotTool={annotTool}
              annotColor={annotColor}
              fillSubTool={fillSubTool}
              activeSignatureUrl={activeSignatureUrl}
              signatureWidthRatio={signatureWidthRatio}
              defaultFontKey={defaultFontKey}
              pickStampMode={pickStampMode}
              stampPoint={stampPoint}
              searchMatches={matchesByPage.get(pg.page) ?? []}
              activeMatchId={activeMatchId}
              drafts={draftsByPage.get(pg.page) ?? []}
              addedTexts={addedTextByPage.get(pg.page) ?? []}
              addedImages={addedImgByPage.get(pg.page) ?? []}
              redactions={redactionsByPage.get(pg.page) ?? []}
              onAddDraft={onAddDraft}
              onRemoveDraft={onRemoveDraft}
              onAddTextBox={onAddTextBox}
              onRemoveAddedText={onRemoveAddedText}
              onAddImageOverlay={onAddImageOverlay}
              onRemoveAddedImage={onRemoveAddedImage}
              onAddRedaction={onAddRedaction}
              onRemoveRedaction={onRemoveRedaction}
              onPickStampPoint={onPickStampPoint}
              onBecomeVisible={onPageChange}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
