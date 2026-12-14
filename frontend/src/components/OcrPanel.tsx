/**
 * 高精度中英文 OCR 面板（基于 RapidOCR / PaddleOCR 本地离线引擎）。
 */

import { useState } from 'react';
import { Copy, ScanText } from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type { DocumentInfo, FontOption, OperationResult } from '../types/pdf-studio';

interface OcrPanelProps {
  activeDoc: DocumentInfo | null;
  fonts: FontOption[];
  busy: boolean;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

export function OcrPanel({ activeDoc, fonts, busy, onRunTask }: OcrPanelProps) {
  const [mode, setMode] = useState<'searchable_pdf' | 'markdown' | 'txt'>('searchable_pdf');
  const [dpi, setDpi] = useState(200);
  const [pageRange, setPageRange] = useState('');
  const [skipExistingText, setSkipExistingText] = useState(false);
  const [fontKey, setFontKey] = useState('yahei');
  const [previewText, setPreviewText] = useState('');
  const [copied, setCopied] = useState(false);

  const handleSubmit = async () => {
    if (!activeDoc) return;
    const res = await onRunTask('正在执行本地高精度中文 OCR 识别，请稍候…', () =>
      pdfStudioApi.runOcr({
        docId: activeDoc.id,
        mode,
        dpi,
        pageRange: pageRange.trim() || undefined,
        skipExistingText,
        fontKey,
      }),
    );
    if (res?.extra?.previewText) {
      setPreviewText(res.extra.previewText);
      setCopied(false);
    }
  };

  const handleCopyPreview = async () => {
    if (!previewText) return;
    await navigator.clipboard.writeText(previewText);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="card">
      <h2 className="card-title">
        <ScanText size={18} color="#2563eb" />
        高精度中英文 OCR（离线 RapidOCR / PaddleOCR 引擎）
      </h2>
      <p className="card-subtitle">
        相比 Stirling-PDF 默认的 Tesseract，本模块内置离线 PaddleOCR 模型，中文识别准确度大幅提升；支持在保留扫描原图的同时合成精准透明文字层，实现 Ctrl+F 搜索与划词复制。
      </p>

      <div className="form-grid">
        <div className="field">
          <label htmlFor="ocr-mode">输出模式</label>
          <select
            id="ocr-mode"
            className="select"
            value={mode}
            onChange={(e) => setMode(e.target.value as 'searchable_pdf' | 'markdown' | 'txt')}
          >
            <option value="searchable_pdf">双层可搜索 PDF（保留原图 + 透明可复制文字层）</option>
            <option value="markdown">Markdown 文档（.md，按页与段落整理）</option>
            <option value="txt">纯文本文件（.txt）</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="ocr-dpi">渲染分辨率（DPI）</label>
          <select
            id="ocr-dpi"
            className="select"
            value={dpi}
            onChange={(e) => setDpi(Number(e.target.value))}
          >
            <option value={150}>150 DPI（快速，适合清晰打印稿）</option>
            <option value={200}>200 DPI（推荐均衡，兼顾精度与速度）</option>
            <option value={280}>280 DPI（精细，适合小字号或模糊扫描件）</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="ocr-pages">页码范围（留空表示全部页）</label>
          <input
            id="ocr-pages"
            className="input"
            placeholder="例如：1-3, 5（留空处理全部页）"
            value={pageRange}
            onChange={(e) => setPageRange(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="ocr-font">透明层中文字体</label>
          <select
            id="ocr-font"
            className="select"
            value={fontKey}
            onChange={(e) => setFontKey(e.target.value)}
          >
            {(fonts.length > 0 ? fonts : [{ key: 'yahei', label: '微软雅黑', fileName: 'msyh.ttc' }]).map((f) => (
              <option key={f.key} value={f.key}>
                {f.label}
              </option>
            ))}
          </select>
        </div>

        <div className="field full">
          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={skipExistingText}
              onChange={(e) => setSkipExistingText(e.target.checked)}
            />
            智能跳过已有足够可选文字的页面（混合文档可显著加速）
          </label>
        </div>
      </div>

      <div className="actions-row">
        <button
          type="button"
          className="btn btn-primary"
          disabled={!activeDoc || !activeDoc.isPdf || busy}
          onClick={handleSubmit}
        >
          <ScanText size={15} />
          开始高精度 OCR 识别
        </button>
      </div>

      {previewText && (
        <div style={{ marginTop: 16 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
            <strong style={{ fontSize: 13 }}>识别文本预览</strong>
            <button type="button" className="btn btn-sm" onClick={handleCopyPreview}>
              <Copy size={13} />
              {copied ? '已复制' : '复制预览文本'}
            </button>
          </div>
          <pre className="code-preview">{previewText}</pre>
        </div>
      )}
    </div>
  );
}
