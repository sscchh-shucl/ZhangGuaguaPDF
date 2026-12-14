/**
 * 右侧 PDF 实时高清预览面板组件。
 * 支持翻页、缩放、显示文档特征徽标（是否扫描件/书签数/表单域数），
 * 并在“定点盖章”模式下支持鼠标点击精准拾取页面坐标。
 */

import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, FileText, ZoomIn, ZoomOut } from 'lucide-react';
import type { DocumentInfo, StampPickPoint } from '../types/pdf-studio';

interface PdfPreviewPaneProps {
  activeDoc: DocumentInfo | null;
  pickStampMode: boolean;
  stampPoint: StampPickPoint | null;
  onPickStampPoint?: (point: StampPickPoint) => void;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function PdfPreviewPane({
  activeDoc,
  pickStampMode,
  stampPoint,
  onPickStampPoint,
}: PdfPreviewPaneProps) {
  const [pageNumber, setPageNumber] = useState(1);
  const [scale, setScale] = useState(1.25);

  useEffect(() => {
    setPageNumber(1);
  }, [activeDoc?.id]);

  if (!activeDoc || !activeDoc.isPdf) {
    return (
      <aside className="preview-pane">
        <div className="preview-toolbar">
          <strong>PDF 实时预览</strong>
        </div>
        <div className="preview-canvas">
          <div className="empty-state">
            <FileText size={42} strokeWidth={1.5} />
            <p>请在上方上传或从左侧选择一个 PDF 文件</p>
            <p style={{ fontSize: 12 }}>支持实时渲染页面、检查排版与点击拾取印章位置</p>
          </div>
        </div>
      </aside>
    );
  }

  const isEncrypted = Boolean(activeDoc.metadata.encrypted);
  const isLikelyScanned = Boolean(activeDoc.metadata.isLikelyScanned);
  const bookmarkCount = Number(activeDoc.metadata.bookmarkCount ?? 0);
  const formFieldCount = Number(activeDoc.metadata.formFieldCount ?? 0);
  const previewUrl = `/api/documents/${activeDoc.id}/preview/${pageNumber}?scale=${scale}`;

  const handleImageClick = (event: React.MouseEvent<HTMLImageElement>) => {
    if (!pickStampMode || !onPickStampPoint) return;
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const xRatio = Math.min(0.96, Math.max(0.04, (event.clientX - rect.left) / rect.width));
    const yRatio = Math.min(0.96, Math.max(0.04, (event.clientY - rect.top) / rect.height));
    onPickStampPoint({
      page: pageNumber,
      xRatio: Number(xRatio.toFixed(3)),
      yRatio: Number(yRatio.toFixed(3)),
    });
  };

  return (
    <aside className="preview-pane">
      <div className="preview-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={pageNumber <= 1 || isEncrypted}
            onClick={() => setPageNumber((p) => Math.max(1, p - 1))}
            title="上一页"
          >
            <ChevronLeft size={14} />
          </button>
          <span style={{ fontSize: 12.5, fontWeight: 600 }}>
            第 {pageNumber} / {activeDoc.pageCount} 页
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={pageNumber >= activeDoc.pageCount || isEncrypted}
            onClick={() => setPageNumber((p) => Math.min(activeDoc.pageCount, p + 1))}
            title="下一页"
          >
            <ChevronRight size={14} />
          </button>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <button
            type="button"
            className="btn btn-sm"
            disabled={scale <= 0.7 || isEncrypted}
            onClick={() => setScale((s) => Number(Math.max(0.6, s - 0.2).toFixed(2)))}
            title="缩小"
          >
            <ZoomOut size={14} />
          </button>
          <span style={{ fontSize: 12, color: '#475569' }}>{Math.round(scale * 100)}%</span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={scale >= 2.2 || isEncrypted}
            onClick={() => setScale((s) => Number(Math.min(2.2, s + 0.2).toFixed(2)))}
            title="放大"
          >
            <ZoomIn size={14} />
          </button>
        </div>
      </div>

      <div className="preview-meta-bar">
        <span className="pill">{formatFileSize(activeDoc.sizeBytes)}</span>
        <span className="pill">{activeDoc.pageCount} 页</span>
        {isLikelyScanned && <span className="pill pill-amber">疑似扫描件 · 建议 OCR</span>}
        {bookmarkCount > 0 && <span className="pill pill-green">已有书签 {bookmarkCount} 条</span>}
        {formFieldCount > 0 && <span className="pill pill-green">已有表单域 {formFieldCount} 个</span>}
        {pickStampMode && <span className="pill pill-amber">点击下方页面可精准定位印章</span>}
      </div>

      <div className="preview-canvas">
        {isEncrypted ? (
          <div className="empty-state">
            <p>该文档已受 AES-256 密码保护，无法直接免密预览，请点击下载后用密码打开。</p>
          </div>
        ) : (
          <div className={`preview-page-wrap ${pickStampMode ? 'pick-mode' : ''}`}>
            <img
              src={previewUrl}
              alt={`第 ${pageNumber} 页预览`}
              className="preview-page-img"
              onClick={handleImageClick}
            />
            {pickStampMode && stampPoint && stampPoint.page === pageNumber && (
              <div
                className="stamp-marker"
                style={{
                  left: `${stampPoint.xRatio * 100}%`,
                  top: `${stampPoint.yRatio * 100}%`,
                }}
              />
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
