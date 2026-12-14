/**
 * 高级编辑与页面精修面板：
 * 1. 局部文字查找与真删除替换（中文字体无乱码回填）
 * 2. 内嵌图片预览、批量 ZIP 提取与原地无损替换
 * 3. 统一页面尺寸（矢量无损规整为 A4/A3/Letter）
 * 4. 智能自动去白边
 * 5. 多档位深度压缩（含体积压缩率反馈）
 */

import { useEffect, useState } from 'react';
import {
  Crop,
  Image as ImageIcon,
  Minimize2,
  Replace,
  Scaling,
  Search,
  Upload,
} from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type {
  DocumentInfo,
  EmbeddedImageItem,
  FontOption,
  OperationResult,
} from '../types/pdf-studio';

type EditorTab = 'text' | 'images' | 'standardize' | 'crop' | 'compress';

interface EditorPanelProps {
  activeDoc: DocumentInfo | null;
  fonts: FontOption[];
  busy: boolean;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

export function EditorPanel({ activeDoc, fonts, busy, onRunTask }: EditorPanelProps) {
  const [tab, setTab] = useState<EditorTab>('text');

  // 文字替换状态
  const [searchText, setSearchText] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [textFont, setTextFont] = useState('yahei');
  const [textPageRange, setTextPageRange] = useState('');
  const [searchSummary, setSearchSummary] = useState<string | null>(null);

  // 图片列表状态
  const [images, setImages] = useState<EmbeddedImageItem[]>([]);
  const [loadingImages, setLoadingImages] = useState(false);

  // 页面尺寸标准化状态
  const [preset, setPreset] = useState<'A4' | 'A3' | 'Letter' | 'Legal'>('A4');
  const [orientation, setOrientation] = useState<'portrait' | 'landscape' | 'auto'>('portrait');
  const [marginMm, setMarginMm] = useState(6);

  // 智能去白边状态
  const [paddingMm, setPaddingMm] = useState(4);
  const [whiteThreshold, setWhiteThreshold] = useState(245);

  // 深度压缩状态
  const [compressLevel, setCompressLevel] = useState<'lossless' | 'balanced' | 'strong'>('balanced');
  const [grayscale, setGrayscale] = useState(false);

  useEffect(() => {
    if (tab === 'images' && activeDoc?.isPdf) {
      setLoadingImages(true);
      void pdfStudioApi
        .listImages(activeDoc.id)
        .then((res) => setImages(res.images))
        .catch(() => setImages([]))
        .finally(() => setLoadingImages(false));
    }
  }, [tab, activeDoc?.id, activeDoc?.isPdf]);

  const handleSearchPreview = async () => {
    if (!activeDoc || !searchText.trim()) return;
    const res = await onRunTask('正在全文检索匹配文字…', () =>
      pdfStudioApi.searchText({
        docId: activeDoc.id,
        query: searchText,
        caseSensitive,
        pageRange: textPageRange.trim() || undefined,
      }),
    );
    if (res) {
      setSearchSummary(res.message);
    }
  };

  const handleReplaceText = async () => {
    if (!activeDoc || !searchText.trim()) return;
    await onRunTask('正在真删除旧文字并以中文字体回填新文字…', () =>
      pdfStudioApi.replaceText({
        docId: activeDoc.id,
        searchText,
        replaceText,
        caseSensitive,
        fontKey: textFont,
        pageRange: textPageRange.trim() || undefined,
      }),
    );
  };

  const handleReplaceImageFile = async (xref: number, file: File) => {
    if (!activeDoc) return;
    const form = new FormData();
    form.append('docId', activeDoc.id);
    form.append('targetXref', String(xref));
    form.append('imageFile', file);
    await onRunTask(`正在原地无损替换图片 (xref=${xref})…`, () => pdfStudioApi.replaceImage(form));
  };

  const handleExtractImages = async () => {
    if (!activeDoc) return;
    await onRunTask('正在打包提取文档全部原图…', () => pdfStudioApi.extractImagesZip(activeDoc.id));
  };

  const handleStandardize = async () => {
    if (!activeDoc) return;
    await onRunTask(`正在矢量无损统一页面尺寸为 ${preset}…`, () =>
      pdfStudioApi.standardizePages({
        docId: activeDoc.id,
        preset,
        orientation,
        marginMm,
      }),
    );
  };

  const handleCrop = async () => {
    if (!activeDoc) return;
    await onRunTask('正在逐页扫描内容边界并智能切除白边…', () =>
      pdfStudioApi.cropMargins({
        docId: activeDoc.id,
        paddingMm,
        whiteThreshold,
      }),
    );
  };

  const handleCompress = async () => {
    if (!activeDoc) return;
    await onRunTask('正在执行多档位深度压缩优化…', () =>
      pdfStudioApi.compressPdf({
        docId: activeDoc.id,
        level: compressLevel,
        grayscale,
      }),
    );
  };

  const fontList = fonts.length > 0 ? fonts : [{ key: 'yahei', label: '微软雅黑', fileName: 'msyh.ttc' }];

  return (
    <div className="card">
      <h2 className="card-title">
        <Replace size={18} color="#2563eb" />
        高级编辑与页面精修
      </h2>
      <p className="card-subtitle">
        覆盖局部文字真删除替换、内嵌图片批量提取与原地替换、混杂扫描件一键统一 A4、自动去白边以及多档深度瘦身压缩。
      </p>

      <div className="subtabs">
        <button
          type="button"
          className={`subtab ${tab === 'text' ? 'active' : ''}`}
          onClick={() => setTab('text')}
        >
          局部文字替换
        </button>
        <button
          type="button"
          className={`subtab ${tab === 'images' ? 'active' : ''}`}
          onClick={() => setTab('images')}
        >
          图片提取与替换
        </button>
        <button
          type="button"
          className={`subtab ${tab === 'standardize' ? 'active' : ''}`}
          onClick={() => setTab('standardize')}
        >
          统一页面尺寸
        </button>
        <button
          type="button"
          className={`subtab ${tab === 'crop' ? 'active' : ''}`}
          onClick={() => setTab('crop')}
        >
          智能去白边
        </button>
        <button
          type="button"
          className={`subtab ${tab === 'compress' ? 'active' : ''}`}
          onClick={() => setTab('compress')}
        >
          深度压缩
        </button>
      </div>

      {tab === 'text' && (
        <div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="find-text">查找原文（支持中英文）</label>
              <input
                id="find-text"
                className="input"
                placeholder="输入要修改或删除的精确文字"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="replace-text">替换为（留空即彻底删除该文字）</label>
              <input
                id="replace-text"
                className="input"
                placeholder="输入新文字"
                value={replaceText}
                onChange={(e) => setReplaceText(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="rep-font">回填中文字体</label>
              <select
                id="rep-font"
                className="select"
                value={textFont}
                onChange={(e) => setTextFont(e.target.value)}
              >
                {fontList.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="rep-pages">作用页码（留空全部页）</label>
              <input
                id="rep-pages"
                className="input"
                placeholder="例如：1-2"
                value={textPageRange}
                onChange={(e) => setTextPageRange(e.target.value)}
              />
            </div>
            <div className="field full">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={caseSensitive}
                  onChange={(e) => setCaseSensitive(e.target.checked)}
                />
                区分英文字母大小写（替换时自动取原背景色并物理清除旧文本层，防止残留）
              </label>
            </div>
          </div>

          {searchSummary && (
            <div className="banner banner-info" style={{ marginTop: 10 }}>
              {searchSummary}
            </div>
          )}

          <div className="actions-row">
            <button
              type="button"
              className="btn"
              disabled={!activeDoc || !activeDoc.isPdf || !searchText.trim() || busy}
              onClick={handleSearchPreview}
            >
              <Search size={14} />
              预览命中次数
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeDoc || !activeDoc.isPdf || !searchText.trim() || busy}
              onClick={handleReplaceText}
            >
              <Replace size={14} />
              执行局部文字替换
            </button>
          </div>
        </div>
      )}

      {tab === 'images' && (
        <div>
          <div className="actions-row" style={{ marginTop: 0 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeDoc || !activeDoc.isPdf || images.length === 0 || busy}
              onClick={handleExtractImages}
            >
              <ImageIcon size={15} />
              一键打包提取全部原图（{images.length} 张）
            </button>
          </div>

          {loadingImages ? (
            <p style={{ color: '#64748b' }}>正在扫描文档内嵌图片…</p>
          ) : images.length === 0 ? (
            <div className="banner banner-info" style={{ marginTop: 12 }}>
              当前文档未检测到内嵌位图图片。
            </div>
          ) : (
            <div className="image-grid">
              {images.map((img) => (
                <div className="image-item" key={img.xref}>
                  {img.thumbnailDataUrl && (
                    <img
                      src={img.thumbnailDataUrl}
                      alt={`第 ${img.page} 页图片`}
                      className="image-thumb"
                    />
                  )}
                  <div style={{ fontSize: 11.5, color: '#475569' }}>
                    <strong>第 {img.page} 页</strong> · {img.width}×{img.height}
                    <br />
                    {img.ext.toUpperCase()} · {(img.sizeBytes / 1024).toFixed(1)} KB
                  </div>
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    <Upload size={12} />
                    原地替换此图
                    <input
                      type="file"
                      accept=".png,.jpg,.jpeg,.webp"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleReplaceImageFile(img.xref, file);
                      }}
                    />
                  </label>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'standardize' && (
        <div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="std-preset">目标纸张规格</label>
              <select
                id="std-preset"
                className="select"
                value={preset}
                onChange={(e) => setPreset(e.target.value as 'A4' | 'A3' | 'Letter' | 'Legal')}
              >
                <option value="A4">A4 标准办公纸（210 × 297 mm）</option>
                <option value="A3">A3 大幅面（297 × 420 mm）</option>
                <option value="Letter">Letter 美标信纸</option>
                <option value="Legal">Legal 法律文书纸</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="std-ori">页面方向</label>
              <select
                id="std-ori"
                className="select"
                value={orientation}
                onChange={(e) => setOrientation(e.target.value as 'portrait' | 'landscape' | 'auto')}
              >
                <option value="portrait">全部统一为纵向</option>
                <option value="landscape">全部统一为横向</option>
                <option value="auto">智能随原页长宽自动横竖</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="std-margin">安全页边距（mm）</label>
              <input
                id="std-margin"
                type="number"
                className="input"
                min={0}
                max={30}
                value={marginMm}
                onChange={(e) => setMarginMm(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeDoc || !activeDoc.isPdf || busy}
              onClick={handleStandardize}
            >
              <Scaling size={15} />
              矢量无损统一页面尺寸
            </button>
          </div>
        </div>
      )}

      {tab === 'crop' && (
        <div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="crop-pad">保留四周安全留白（mm）</label>
              <input
                id="crop-pad"
                type="number"
                className="input"
                min={0}
                max={25}
                value={paddingMm}
                onChange={(e) => setPaddingMm(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="crop-th">白底判定阈值（{whiteThreshold}，越高越保守）</label>
              <input
                id="crop-th"
                type="range"
                min={200}
                max={252}
                value={whiteThreshold}
                onChange={(e) => setWhiteThreshold(Number(e.target.value))}
              />
            </div>
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeDoc || !activeDoc.isPdf || busy}
              onClick={handleCrop}
            >
              <Crop size={15} />
              智能切除多余白边
            </button>
          </div>
        </div>
      )}

      {tab === 'compress' && (
        <div>
          <div className="form-grid">
            <div className="field full">
              <label htmlFor="cmp-level">压缩档位</label>
              <select
                id="cmp-level"
                className="select"
                value={compressLevel}
                onChange={(e) => setCompressLevel(e.target.value as 'lossless' | 'balanced' | 'strong')}
              >
                <option value="lossless">轻度无损（对象流重构与去重，100% 保持原画质）</option>
                <option value="balanced">均衡推荐（150 DPI 大图智能优化，显著瘦身且阅读清晰）</option>
                <option value="strong">强力瘦身（100 DPI 高压缩，适合邮件附件/网申提交）</option>
              </select>
            </div>
            <div className="field full">
              <label className="checkbox-row">
                <input
                  type="checkbox"
                  disabled={compressLevel === 'lossless'}
                  checked={grayscale}
                  onChange={(e) => setGrayscale(e.target.checked)}
                />
                同时将彩色大图转为黑白灰度（进一步极限压缩扫描件体积）
              </label>
            </div>
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeDoc || !activeDoc.isPdf || busy}
              onClick={handleCompress}
            >
              <Minimize2 size={15} />
              开始深度压缩
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
