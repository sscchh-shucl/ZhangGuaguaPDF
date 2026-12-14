/**
 * 高保真 PDF 转 Word（.docx）与 PDF 深度清理重构面板。
 */

import { useState } from 'react';
import { FileOutput, ShieldCheck } from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type { DocumentInfo, OperationResult } from '../types/pdf-studio';

interface ConvertPanelProps {
  activeDoc: DocumentInfo | null;
  busy: boolean;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

export function ConvertPanel({ activeDoc, busy, onRunTask }: ConvertPanelProps) {
  const [strategy, setStrategy] = useState<'auto' | 'direct' | 'ocr_docx'>('auto');
  const [pageRange, setPageRange] = useState('');
  const [dpi, setDpi] = useState(200);

  const [removeMetadata, setRemoveMetadata] = useState(true);
  const [removeJavaScript, setRemoveJavaScript] = useState(true);
  const [removeAnnotations, setRemoveAnnotations] = useState(false);

  const handleToWord = async () => {
    if (!activeDoc) return;
    await onRunTask('正在将 PDF 转换为可编辑 Word (.docx)…', () =>
      pdfStudioApi.pdfToWord({
        docId: activeDoc.id,
        strategy,
        pageRange: pageRange.trim() || undefined,
        dpi,
      }),
    );
  };

  const handleCleanup = async () => {
    if (!activeDoc) return;
    await onRunTask('正在深度清理元数据与潜在脚本并重构 PDF…', () =>
      pdfStudioApi.cleanupPdf({
        docId: activeDoc.id,
        removeMetadata,
        removeJavaScript,
        removeAnnotations,
        linearize: false,
      }),
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card">
        <h2 className="card-title">
          <FileOutput size={18} color="#2563eb" />
          高保真 PDF 转 Word（.docx）
        </h2>
        <p className="card-subtitle">
          纯本地转换，无需安装 LibreOffice。电子版 PDF 自动保留段落、图片与表格排版；纯扫描件自动调用高精度中文 OCR 生成真正可编辑的 Word 正文。
        </p>

        <div className="form-grid">
          <div className="field">
            <label htmlFor="word-strategy">转换策略</label>
            <select
              id="word-strategy"
              className="select"
              value={strategy}
              onChange={(e) => setStrategy(e.target.value as 'auto' | 'direct' | 'ocr_docx')}
            >
              <option value="auto">智能自动判断（电子版保排版 / 扫描件走 OCR）</option>
              <option value="direct">高保真排版直解析（适合文字版 PDF）</option>
              <option value="ocr_docx">强制 OCR 识别转 Word（适合扫描件/截图 PDF）</option>
            </select>
          </div>

          <div className="field">
            <label htmlFor="word-dpi">扫描件 OCR 分辨率</label>
            <select
              id="word-dpi"
              className="select"
              value={dpi}
              onChange={(e) => setDpi(Number(e.target.value))}
            >
              <option value={180}>180 DPI（较快）</option>
              <option value={200}>200 DPI（推荐）</option>
              <option value={260}>260 DPI（高精度）</option>
            </select>
          </div>

          <div className="field full">
            <label htmlFor="word-pages">页码范围（留空转换全部页）</label>
            <input
              id="word-pages"
              className="input"
              placeholder="例如：1-5（留空表示全部页）"
              value={pageRange}
              onChange={(e) => setPageRange(e.target.value)}
            />
          </div>
        </div>

        <div className="actions-row">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!activeDoc || !activeDoc.isPdf || busy}
            onClick={handleToWord}
          >
            <FileOutput size={15} />
            立即转为 Word (.docx)
          </button>
        </div>
      </div>

      <div className="card">
        <h2 className="card-title">
          <ShieldCheck size={18} color="#059669" />
          PDF 深度清理与隐私消毒重构
        </h2>
        <p className="card-subtitle">
          一键剥离文档作者/软件痕迹元数据、移除潜在恶意 JavaScript 动作并回收垃圾对象，生成干净标准的 PDF。
        </p>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={removeMetadata}
              onChange={(e) => setRemoveMetadata(e.target.checked)}
            />
            清除文档属性元数据与 XMP 隐私信息（作者、创建软件、修改记录等）
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={removeJavaScript}
              onChange={(e) => setRemoveJavaScript(e.target.checked)}
            />
            清除内嵌 JavaScript 脚本、OpenAction 及自动触发动作（防恶意 PDF）
          </label>
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={removeAnnotations}
              onChange={(e) => setRemoveAnnotations(e.target.checked)}
            />
            同时移除所有评论与高亮批注（适合对外发送定稿前清理）
          </label>
        </div>

        <div className="actions-row">
          <button
            type="button"
            className="btn btn-success"
            disabled={!activeDoc || !activeDoc.isPdf || busy}
            onClick={handleCleanup}
          >
            <ShieldCheck size={15} />
            执行隐私清理与结构重构
          </button>
        </div>
      </div>
    </div>
  );
}
