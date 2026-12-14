/**
 * Adobe Acrobat 经典「组织页面」全屏缩略图网格视图：
 * 支持原生鼠标拖拽重排顺序、批量/单页旋转、删除页、插入空白页、插入另一份 PDF、
 * 提取选中页另存、按页数/分段拆分文档以及一键呼出页眉页脚/页码配置。
 */

import { useEffect, useState } from 'react';
import {
  CheckSquare,
  FilePlus2,
  FileUp,
  FolderOutput,
  GripVertical,
  Hash,
  RotateCcw,
  RotateCw,
  Save,
  Scissors,
  Trash2,
} from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type { DocumentInfo, OperationResult } from '../types/pdf-studio';

interface PageCardState {
  uid: string;
  sourcePage: number | null; // null 表示新插入的空白页
  rotateDelta: 0 | 90 | 180 | 270;
}

interface OrganizePagesViewProps {
  activeDoc: DocumentInfo | null;
  allPdfDocs: DocumentInfo[];
  busy: boolean;
  onOpenHeaderFooter: () => void;
  onDocumentUpdated: (newDoc: DocumentInfo) => void;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

export function OrganizePagesView({
  activeDoc,
  allPdfDocs,
  busy,
  onOpenHeaderFooter,
  onDocumentUpdated,
  onRunTask,
}: OrganizePagesViewProps) {
  const [cards, setCards] = useState<PageCardState[]>([]);
  const [selectedUids, setSelectedUids] = useState<Set<string>>(new Set());
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);

  // 拆分与插入辅助弹窗状态
  const [showSplitBox, setShowSplitBox] = useState(false);
  const [splitMode, setSplitMode] = useState<'every_n' | 'ranges' | 'single'>('every_n');
  const [pagesPerChunk, setPagesPerChunk] = useState(2);
  const [rangesText, setRangesText] = useState('1-2; 3-4');

  const [showInsertBox, setShowInsertBox] = useState(false);
  const [insertDocId, setInsertDocId] = useState('');
  const [insertAfterPage, setInsertAfterPage] = useState(0);

  useEffect(() => {
    if (!activeDoc?.isPdf || activeDoc.metadata.encrypted) {
      setCards([]);
      setSelectedUids(new Set());
      setHasUnsavedChanges(false);
      return;
    }
    const init: PageCardState[] = Array.from({ length: activeDoc.pageCount }, (_, idx) => ({
      uid: `orig-${activeDoc.id}-${idx + 1}`,
      sourcePage: idx + 1,
      rotateDelta: 0,
    }));
    setCards(init);
    setSelectedUids(new Set());
    setHasUnsavedChanges(false);
    setInsertAfterPage(activeDoc.pageCount);
  }, [activeDoc?.id, activeDoc?.pageCount, activeDoc?.isPdf, activeDoc?.metadata.encrypted]);

  if (!activeDoc || !activeDoc.isPdf) {
    return (
      <div className="reader-empty-hero">
        <div className="reader-empty-card">
          <h3>请先打开一份 PDF 文档以组织页面</h3>
          <p>支持缩略图网格拖拽排序、旋转、删除、提取、拆分、插入空白页或其他 PDF。</p>
        </div>
      </div>
    );
  }

  const toggleSelect = (uid: string) => {
    setSelectedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const selectPattern = (mode: 'all' | 'none' | 'odd' | 'even') => {
    if (mode === 'none') {
      setSelectedUids(new Set());
      return;
    }
    const next = new Set<string>();
    cards.forEach((c, idx) => {
      const oneBased = idx + 1;
      if (mode === 'all' || (mode === 'odd' && oneBased % 2 === 1) || (mode === 'even' && oneBased % 2 === 0)) {
        next.add(c.uid);
      }
    });
    setSelectedUids(next);
  };

  const rotateTarget = (delta: 90 | 270, onlyUid?: string) => {
    setCards((prev) =>
      prev.map((card) => {
        if (onlyUid ? card.uid !== onlyUid : !selectedUids.has(card.uid)) return card;
        const nextRot = ((card.rotateDelta + delta) % 360) as 0 | 90 | 180 | 270;
        return { ...card, rotateDelta: nextRot };
      }),
    );
    setHasUnsavedChanges(true);
  };

  const deleteTarget = (onlyUid?: string) => {
    setCards((prev) => {
      const remain = prev.filter((card) => (onlyUid ? card.uid !== onlyUid : !selectedUids.has(card.uid)));
      return remain.length > 0 ? remain : prev;
    });
    if (!onlyUid) setSelectedUids(new Set());
    setHasUnsavedChanges(true);
  };

  const insertBlankPage = (atIndex?: number) => {
    const newCard: PageCardState = {
      uid: `blank-${Date.now()}-${Math.random().toString(16).slice(2)}`,
      sourcePage: null,
      rotateDelta: 0,
    };
    setCards((prev) => {
      const pos = atIndex !== undefined ? atIndex : prev.length;
      return [...prev.slice(0, pos), newCard, ...prev.slice(pos)];
    });
    setHasUnsavedChanges(true);
  };

  const handleDropReorder = (targetIdx: number) => {
    if (dragIndex === null || dragIndex === targetIdx) {
      setDragIndex(null);
      return;
    }
    setCards((prev) => {
      const copy = [...prev];
      const [moved] = copy.splice(dragIndex, 1);
      copy.splice(targetIdx, 0, moved);
      return copy;
    });
    setDragIndex(null);
    setHasUnsavedChanges(true);
  };

  const handleSavePlan = async () => {
    const res = await onRunTask('正在按当前网格顺序与旋转设置重建 PDF…', () =>
      pdfStudioApi.organizePages({
        docId: activeDoc.id,
        plan: cards.map((c) => ({ sourcePage: c.sourcePage, rotateDelta: c.rotateDelta })),
      }),
    );
    if (res?.document) {
      setHasUnsavedChanges(false);
      onDocumentUpdated(res.document);
    }
  };

  const handleExtractSelected = async () => {
    const sourcePages = cards
      .filter((c) => selectedUids.has(c.uid) && c.sourcePage !== null)
      .map((c) => c.sourcePage as number);
    if (sourcePages.length === 0) return;
    const res = await onRunTask(`正在提取选中的 ${sourcePages.length} 页为新 PDF…`, () =>
      pdfStudioApi.extractPages({ docId: activeDoc.id, pages: sourcePages }),
    );
    if (res?.document) {
      onDocumentUpdated(res.document);
    }
  };

  const handleSplit = async () => {
    await onRunTask('正在拆分 PDF 并打包为 ZIP…', () =>
      pdfStudioApi.splitPdf({
        docId: activeDoc.id,
        mode: splitMode,
        pagesPerChunk,
        rangesText: splitMode === 'ranges' ? rangesText : undefined,
      }),
    );
    setShowSplitBox(false);
  };

  const handleInsertPdf = async () => {
    if (!insertDocId) return;
    const res = await onRunTask('正在插入目标 PDF 页面…', () =>
      pdfStudioApi.insertPdf({
        docId: activeDoc.id,
        insertDocId,
        afterPage: insertAfterPage,
      }),
    );
    if (res?.document) {
      setShowInsertBox(false);
      onDocumentUpdated(res.document);
    }
  };

  const selectedCount = selectedUids.size;
  const insertCandidates = allPdfDocs.filter((d) => d.isPdf && !d.metadata.encrypted);

  return (
    <div className="organize-root">
      <div className="organize-toolbar">
        <div className="reader-toolbar-group">
          <button type="button" className="btn btn-sm" onClick={() => selectPattern('all')}>
            <CheckSquare size={13} />
            全选
          </button>
          <button type="button" className="btn btn-sm" onClick={() => selectPattern('odd')}>奇数页</button>
          <button type="button" className="btn btn-sm" onClick={() => selectPattern('even')}>偶数页</button>
          <button type="button" className="btn btn-sm" onClick={() => selectPattern('none')}>取消选择</button>
          <span className="pill">已选 {selectedCount} / {cards.length} 页</span>
        </div>

        <div className="reader-toolbar-group">
          <button type="button" className="btn btn-sm" disabled={selectedCount === 0} onClick={() => rotateTarget(270)}>
            <RotateCcw size={13} />
            左旋
          </button>
          <button type="button" className="btn btn-sm" disabled={selectedCount === 0} onClick={() => rotateTarget(90)}>
            <RotateCw size={13} />
            右旋
          </button>
          <button type="button" className="btn btn-sm" disabled={selectedCount === 0 || selectedCount >= cards.length} onClick={() => deleteTarget()}>
            <Trash2 size={13} />
            删除选中
          </button>
          <button type="button" className="btn btn-sm" disabled={selectedCount === 0 || busy} onClick={handleExtractSelected}>
            <FolderOutput size={13} />
            提取选中页
          </button>
          <button type="button" className="btn btn-sm" onClick={() => insertBlankPage()}>
            <FilePlus2 size={13} />
            插入空白页
          </button>
          <button type="button" className="btn btn-sm" onClick={() => { setShowInsertBox((v) => !v); setShowSplitBox(false); }}>
            <FileUp size={13} />
            插入其他 PDF
          </button>
          <button type="button" className="btn btn-sm" onClick={() => { setShowSplitBox((v) => !v); setShowInsertBox(false); }}>
            <Scissors size={13} />
            拆分文档
          </button>
          <button type="button" className="btn btn-sm" onClick={onOpenHeaderFooter}>
            <Hash size={13} />
            页眉页脚与页码
          </button>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            disabled={!hasUnsavedChanges || busy}
            onClick={handleSavePlan}
          >
            <Save size={13} />
            {hasUnsavedChanges ? '保存页面编排修改*' : '已同步'}
          </button>
        </div>
      </div>

      {showSplitBox && (
        <div className="organize-subbar">
          <strong>拆分文档设置：</strong>
          <select className="select" style={{ width: 170 }} value={splitMode} onChange={(e) => setSplitMode(e.target.value as 'every_n' | 'ranges' | 'single')}>
            <option value="every_n">按每 N 页拆分</option>
            <option value="single">逐页拆分为单页</option>
            <option value="ranges">按自定义分段拆分</option>
          </select>
          {splitMode === 'every_n' && (
            <input type="number" className="input" style={{ width: 88 }} min={1} max={200} value={pagesPerChunk} onChange={(e) => setPagesPerChunk(Number(e.target.value))} />
          )}
          {splitMode === 'ranges' && (
            <input className="input" style={{ width: 220 }} placeholder="如 1-3; 4-6; 7-10" value={rangesText} onChange={(e) => setRangesText(e.target.value)} />
          )}
          <button type="button" className="btn btn-sm btn-primary" disabled={busy} onClick={handleSplit}>开始拆分 (ZIP)</button>
          <button type="button" className="btn btn-sm" onClick={() => setShowSplitBox(false)}>关闭</button>
        </div>
      )}

      {showInsertBox && (
        <div className="organize-subbar">
          <strong>插入其他 PDF：</strong>
          <select className="select" style={{ width: 240 }} value={insertDocId} onChange={(e) => setInsertDocId(e.target.value)}>
            <option value="">请选择已打开的 PDF 文档…</option>
            {insertCandidates.map((d) => (
              <option key={d.id} value={d.id}>{d.filename}（{d.pageCount} 页）</option>
            ))}
          </select>
          <span style={{ fontSize: 12.5 }}>插在第</span>
          <input type="number" className="input" style={{ width: 70 }} min={0} max={activeDoc.pageCount} value={insertAfterPage} onChange={(e) => setInsertAfterPage(Number(e.target.value))} />
          <span style={{ fontSize: 12.5 }}>页后（0=最前）</span>
          <button type="button" className="btn btn-sm btn-primary" disabled={!insertDocId || busy} onClick={handleInsertPdf}>立即插入</button>
          <button type="button" className="btn btn-sm" onClick={() => setShowInsertBox(false)}>关闭</button>
        </div>
      )}

      <div className="organize-grid-scroll">
        <div className="organize-tip">
          提示：直接按住页面卡片拖拽即可自由调整页序；勾选多页后可在顶部批量旋转、删除或提取，全部调整完毕后点击右上角「保存页面编排修改」。
        </div>
        <div className="organize-grid">
          {cards.map((card, idx) => {
            const isSelected = selectedUids.has(card.uid);
            return (
              <div
                key={card.uid}
                draggable
                onDragStart={() => setDragIndex(idx)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDropReorder(idx)}
                className={`org-page-card ${isSelected ? 'selected' : ''}`}
                onClick={() => toggleSelect(card.uid)}
              >
                <div className="org-card-top" onClick={(e) => e.stopPropagation()}>
                  <label className="checkbox-row" style={{ fontSize: 12 }}>
                    <input type="checkbox" checked={isSelected} onChange={() => toggleSelect(card.uid)} />
                    <span>第 {idx + 1} 页</span>
                  </label>
                  <span className="org-drag-handle" title="按住拖拽排序">
                    <GripVertical size={14} />
                  </span>
                </div>

                <div className="org-thumb-box">
                  {card.sourcePage === null ? (
                    <div className="org-blank-preview">新增空白页 (A4)</div>
                  ) : (
                    <img
                      src={`/api/documents/${activeDoc.id}/preview/${card.sourcePage}?scale=0.55`}
                      alt={`第 ${card.sourcePage} 页`}
                      style={{ transform: `rotate(${card.rotateDelta}deg)` }}
                      loading="lazy"
                    />
                  )}
                </div>

                <div className="org-card-actions" onClick={(e) => e.stopPropagation()}>
                  <button type="button" className="icon-btn" title="左旋 90°" onClick={() => rotateTarget(270, card.uid)}>
                    <RotateCcw size={13} />
                  </button>
                  <button type="button" className="icon-btn" title="右旋 90°" onClick={() => rotateTarget(90, card.uid)}>
                    <RotateCw size={13} />
                  </button>
                  <button type="button" className="icon-btn" title="在此页后插空白页" onClick={() => insertBlankPage(idx + 1)}>
                    <FilePlus2 size={13} />
                  </button>
                  <button
                    type="button"
                    className="icon-btn"
                    title="删除此页"
                    disabled={cards.length <= 1}
                    onClick={() => deleteTarget(card.uid)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
