/**
 * Acrobat 风格右侧滑出专业工具抽屉：
 * 保持主阅读/编辑画布清爽最大化，仅在调用高阶转换、页眉页脚、对比、密文规则、表单或保护时按需滑出。
 */

import { useState } from 'react';
import {
  FileImage,
  FileSpreadsheet,
  GitCompareArrows,
  Hash,
  Images,
  KeyRound,
  ShieldAlert,
  X,
} from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type {
  DocumentInfo,
  DrawerToolKey,
  FontOption,
  OperationResult,
  PageCompareItem,
  StampPickPoint,
} from '../types/pdf-studio';
import { ConvertPanel } from './ConvertPanel';
import { EditorPanel } from './EditorPanel';
import { FormsPanel } from './FormsPanel';
import { OcrPanel } from './OcrPanel';
import { OfficePanel } from './OfficePanel';
import { StirlingPanel } from './StirlingPanel';

interface ProToolsDrawerProps {
  toolKey: DrawerToolKey;
  activeDoc: DocumentInfo | null;
  documents: DocumentInfo[];
  fonts: FontOption[];
  busy: boolean;
  stampPoint: StampPickPoint | null;
  onClose: () => void;
  onPickStampModeChange: (enabled: boolean) => void;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

const DRAWER_TITLES: Record<Exclude<DrawerToolKey, null>, string> = {
  ocr: '高精度中文 OCR 识别',
  word_excel: 'PDF 转 Word / Excel 表格提取',
  images_convert: '多图合 PDF 与 PDF 转高清图片',
  compare: '两份 PDF 视觉与文本差异对比',
  office_seal: '中文电子公章与智能骑缝章',
  watermark: '中文防乱码矢量水印',
  bookmarks: '智能中文目录与书签',
  forms: '智能表单域识别与填写',
  header_footer: '页眉、页脚与自动页码',
  redact_rules: '一键关键词 / 隐私密文脱敏',
  security: '加密 / 解密与隐私消毒',
  page_polish: '文字替换、图片、统一 A4、去白边与压缩',
  stirling: 'Stirling-PDF 联动与合并',
};

export function ProToolsDrawer({
  toolKey,
  activeDoc,
  documents,
  fonts,
  busy,
  stampPoint,
  onClose,
  onPickStampModeChange,
  onRunTask,
}: ProToolsDrawerProps) {
  // 多图合成 PDF & PDF 转图片状态
  const [imgFiles, setImgFiles] = useState<File[]>([]);
  const [fitA4, setFitA4] = useState(true);
  const [imgOutputName, setImgOutputName] = useState('图片合成文档.pdf');
  const [exportImgFmt, setExportImgFmt] = useState<'png' | 'jpg'>('png');
  const [exportImgDpi, setExportImgDpi] = useState(200);

  // 表格提取转 Excel 状态
  const [tableFmt, setTableFmt] = useState<'xlsx' | 'csv'>('xlsx');
  const [tablePages, setTablePages] = useState('');

  // 两份 PDF 对比状态
  const [compareRightId, setCompareRightId] = useState('');
  const [comparePages, setComparePages] = useState<PageCompareItem[]>([]);

  // 页眉页脚状态
  const [headerLeft, setHeaderLeft] = useState('');
  const [headerCenter, setHeaderCenter] = useState('');
  const [headerRight, setHeaderRight] = useState('{date}');
  const [footerLeft, setFooterLeft] = useState('');
  const [footerCenter, setFooterCenter] = useState('第 {page} 页 / 共 {total} 页');
  const [footerRight, setFooterRight] = useState('');
  const [hfFont, setHfFont] = useState('yahei');
  const [hfSize, setHfSize] = useState(10);
  const [hfSkipFirst, setHfSkipFirst] = useState(false);

  // 一键隐私密文脱敏规则状态
  const [redactKeywords, setRedactKeywords] = useState('');
  const [presetPhone, setPresetPhone] = useState(true);
  const [presetIdCard, setPresetIdCard] = useState(true);
  const [presetEmail, setPresetEmail] = useState(false);
  const [presetBank, setPresetBank] = useState(false);

  // 解密上传状态
  const [decryptFile, setDecryptFile] = useState<File | null>(null);
  const [decryptPwd, setDecryptPwd] = useState('');

  if (!toolKey) return null;

  const fontList = fonts.length > 0 ? fonts : [{ key: 'yahei', label: '微软雅黑', fileName: 'msyh.ttc' }];
  const pdfDocs = documents.filter((d) => d.isPdf && !d.metadata.encrypted);

  const handleImagesToPdf = async () => {
    if (imgFiles.length === 0) return;
    const form = new FormData();
    imgFiles.forEach((f) => form.append('files', f));
    form.append('fitA4', String(fitA4));
    form.append('outputName', imgOutputName || '图片合成文档.pdf');
    await onRunTask(`正在将 ${imgFiles.length} 张图片合成为 PDF…`, () => pdfStudioApi.imagesToPdf(form));
  };

  const handlePdfToImages = async () => {
    if (!activeDoc) return;
    await onRunTask('正在将 PDF 逐页导出为高清图片包…', () =>
      pdfStudioApi.pdfToImages({
        docId: activeDoc.id,
        imageFormat: exportImgFmt,
        dpi: exportImgDpi,
      }),
    );
  };

  const handleExtractTables = async () => {
    if (!activeDoc) return;
    await onRunTask('正在自动识别 PDF 表格并导出 Excel…', () =>
      pdfStudioApi.extractTables({
        docId: activeDoc.id,
        outputFormat: tableFmt,
        pageRange: tablePages.trim() || undefined,
      }),
    );
  };

  const handleCompare = async () => {
    if (!activeDoc || !compareRightId) return;
    const res = await onRunTask('正在逐页比对两份 PDF 的像素与文本差异…', () =>
      pdfStudioApi.comparePdfs({
        leftDocId: activeDoc.id,
        rightDocId: compareRightId,
        dpi: 110,
      }),
    );
    if (res?.extra?.pages) {
      setComparePages(res.extra.pages);
    }
  };

  const handleHeaderFooter = async () => {
    if (!activeDoc) return;
    await onRunTask('正在嵌入中文字体添加页眉页脚与页码…', () =>
      pdfStudioApi.addHeaderFooter({
        docId: activeDoc.id,
        headerLeft,
        headerCenter,
        headerRight,
        footerLeft,
        footerCenter,
        footerRight,
        fontKey: hfFont,
        fontSize: hfSize,
        colorHex: '#475569',
        marginMm: 12,
        startNumber: 1,
        skipFirstPage: hfSkipFirst,
      }),
    );
  };

  const handleAutoRedact = async () => {
    if (!activeDoc) return;
    const presets: Array<'cn_phone' | 'cn_idcard' | 'email' | 'bank_card'> = [];
    if (presetPhone) presets.push('cn_phone');
    if (presetIdCard) presets.push('cn_idcard');
    if (presetEmail) presets.push('email');
    if (presetBank) presets.push('bank_card');
    const keywords = redactKeywords
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    await onRunTask('正在全文档定位敏感词与隐私数据并永久物理涂黑…', () =>
      pdfStudioApi.applyVisualRedactions({
        docId: activeDoc.id,
        boxes: [],
        keywords,
        presets,
        fillColorHex: '#000000',
        redactImagePixels: true,
      }),
    );
  };

  const handleDecrypt = async () => {
    if (!decryptFile || !decryptPwd.trim()) return;
    const form = new FormData();
    form.append('file', decryptFile);
    form.append('password', decryptPwd);
    await onRunTask('正在解除 PDF 密码保护…', () => pdfStudioApi.decryptPdf(form));
  };

  return (
    <aside className="pro-drawer">
      <div className="pro-drawer-header">
        <strong>{DRAWER_TITLES[toolKey]}</strong>
        <button type="button" className="icon-btn" onClick={onClose} title="收起工具栏">
          <X size={16} />
        </button>
      </div>

      <div className="pro-drawer-body">
        {toolKey === 'ocr' && (
          <OcrPanel activeDoc={activeDoc} fonts={fonts} busy={busy} onRunTask={onRunTask} />
        )}

        {toolKey === 'word_excel' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card">
              <h3 className="card-title">
                <FileSpreadsheet size={17} color="#059669" />
                PDF 表格自动提取转 Excel (.xlsx)
              </h3>
              <p className="card-subtitle">自动识别 PDF 内所有结构化表格，分 Sheet 导出带样式与自适应列宽的标准 Excel。</p>
              <div className="form-grid">
                <div className="field">
                  <label>导出格式</label>
                  <select className="select" value={tableFmt} onChange={(e) => setTableFmt(e.target.value as 'xlsx' | 'csv')}>
                    <option value="xlsx">Excel 工作簿 (.xlsx)</option>
                    <option value="csv">CSV 表格 (.csv)</option>
                  </select>
                </div>
                <div className="field">
                  <label>页码范围（留空全部）</label>
                  <input className="input" placeholder="如 1-5" value={tablePages} onChange={(e) => setTablePages(e.target.value)} />
                </div>
              </div>
              <div className="actions-row">
                <button type="button" className="btn btn-success" disabled={!activeDoc || busy} onClick={handleExtractTables}>
                  <FileSpreadsheet size={14} />
                  提取表格导出 {tableFmt.toUpperCase()}
                </button>
              </div>
            </div>
            <ConvertPanel activeDoc={activeDoc} busy={busy} onRunTask={onRunTask} />
          </div>
        )}

        {toolKey === 'images_convert' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card">
              <h3 className="card-title">
                <Images size={17} color="#2563eb" />
                多张图片一键合成 PDF
              </h3>
              <p className="card-subtitle">支持批量选择 JPG/PNG/WEBP 照片、发票或扫描图，自动按横竖匹配 A4 居中生成 PDF。</p>
              <div className="field">
                <label>选择多张图片（可多选）</label>
                <input
                  type="file"
                  multiple
                  accept=".png,.jpg,.jpeg,.webp,.bmp"
                  onChange={(e) => setImgFiles(Array.from(e.target.files ?? []))}
                />
              </div>
              <div className="field" style={{ marginTop: 10 }}>
                <label>输出文件名</label>
                <input className="input" value={imgOutputName} onChange={(e) => setImgOutputName(e.target.value)} />
              </div>
              <label className="checkbox-row" style={{ marginTop: 8 }}>
                <input type="checkbox" checked={fitA4} onChange={(e) => setFitA4(e.target.checked)} />
                自动统一规范为标准 A4 纸张尺寸
              </label>
              <div className="actions-row">
                <button type="button" className="btn btn-primary" disabled={imgFiles.length === 0 || busy} onClick={handleImagesToPdf}>
                  <Images size={14} />
                  合成 {imgFiles.length} 张图片为 PDF
                </button>
              </div>
            </div>

            <div className="card">
              <h3 className="card-title">
                <FileImage size={17} color="#059669" />
                当前 PDF 逐页导出高清图片 (ZIP)
              </h3>
              <div className="form-grid">
                <div className="field">
                  <label>图片格式</label>
                  <select className="select" value={exportImgFmt} onChange={(e) => setExportImgFmt(e.target.value as 'png' | 'jpg')}>
                    <option value="png">PNG 无损高清</option>
                    <option value="jpg">JPG 轻量通用</option>
                  </select>
                </div>
                <div className="field">
                  <label>清晰度 DPI</label>
                  <select className="select" value={exportImgDpi} onChange={(e) => setExportImgDpi(Number(e.target.value))}>
                    <option value={150}>150 DPI（屏幕阅读）</option>
                    <option value={200}>200 DPI（推荐高清）</option>
                    <option value={300}>300 DPI（印刷超清）</option>
                  </select>
                </div>
              </div>
              <div className="actions-row">
                <button type="button" className="btn btn-success" disabled={!activeDoc || busy} onClick={handlePdfToImages}>
                  <FileImage size={14} />
                  导出全部页面图片包
                </button>
              </div>
            </div>
          </div>
        )}

        {toolKey === 'compare' && (
          <div className="card">
            <h3 className="card-title">
              <GitCompareArrows size={17} color="#2563eb" />
              两份 PDF 视觉与文本差异对比
            </h3>
            <p className="card-subtitle">以当前打开文档为「旧版/基准」，选择另一份已打开文档作为「新版」，自动用红框标出像素与文字改动。</p>
            <div className="field">
              <label>选择要对比的另一份 PDF</label>
              <select className="select" value={compareRightId} onChange={(e) => setCompareRightId(e.target.value)}>
                <option value="">请选择对比文档…</option>
                {pdfDocs.filter((d) => d.id !== activeDoc?.id).map((d) => (
                  <option key={d.id} value={d.id}>{d.filename}（{d.pageCount} 页）</option>
                ))}
              </select>
            </div>
            <div className="actions-row">
              <button type="button" className="btn btn-primary" disabled={!activeDoc || !compareRightId || busy} onClick={handleCompare}>
                <GitCompareArrows size={14} />
                开始逐页差异对比
              </button>
            </div>

            {comparePages.length > 0 && (
              <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
                {comparePages.map((pg) => (
                  <div key={pg.page} className="compare-page-item">
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                      <strong>第 {pg.page} 页</strong>
                      <span className={`pill ${pg.isChanged ? 'pill-amber' : 'pill-green'}`}>
                        {pg.isChanged ? `存在差异 (${pg.diffPercent}%)` : '完全一致'}
                      </span>
                    </div>
                    {pg.diffImageDataUrl && pg.isChanged && (
                      <img src={pg.diffImageDataUrl} alt={`第 ${pg.page} 页差异红框标注`} style={{ width: '100%', borderRadius: 6, border: '1px solid #fecaca' }} />
                    )}
                    {pg.textDiffLines.length > 0 && (
                      <pre className="code-preview" style={{ marginTop: 6, maxHeight: 130 }}>
                        {pg.textDiffLines.join('\n')}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {(toolKey === 'office_seal' || toolKey === 'watermark' || toolKey === 'bookmarks') && (
          <OfficePanel
            activeDoc={activeDoc}
            fonts={fonts}
            busy={busy}
            stampPoint={stampPoint}
            initialTab={
              toolKey === 'watermark'
                ? 'watermark'
                : toolKey === 'bookmarks'
                  ? 'bookmarks'
                  : 'cross_seal'
            }
            onPickStampModeChange={onPickStampModeChange}
            onRunTask={onRunTask}
          />
        )}

        {toolKey === 'forms' && (
          <FormsPanel activeDoc={activeDoc} fonts={fonts} busy={busy} onRunTask={onRunTask} />
        )}

        {toolKey === 'header_footer' && (
          <div className="card">
            <h3 className="card-title">
              <Hash size={17} color="#2563eb" />
              添加中文页眉、页脚与自动页码
            </h3>
            <p className="card-subtitle">支持占位符：<code>{'{page}'}</code>（当前页）、<code>{'{total}'}</code>（总页数）、<code>{'{date}'}</code>（今日日期）。</p>
            <div className="form-grid">
              <div className="field"><label>页眉左侧</label><input className="input" value={headerLeft} onChange={(e) => setHeaderLeft(e.target.value)} /></div>
              <div className="field"><label>页眉居中</label><input className="input" value={headerCenter} onChange={(e) => setHeaderCenter(e.target.value)} /></div>
              <div className="field full"><label>页眉右侧</label><input className="input" value={headerRight} onChange={(e) => setHeaderRight(e.target.value)} /></div>
              <div className="field"><label>页脚左侧</label><input className="input" value={footerLeft} onChange={(e) => setFooterLeft(e.target.value)} /></div>
              <div className="field"><label>页脚右侧</label><input className="input" value={footerRight} onChange={(e) => setFooterRight(e.target.value)} /></div>
              <div className="field full"><label>页脚居中（默认页码）</label><input className="input" value={footerCenter} onChange={(e) => setFooterCenter(e.target.value)} /></div>
              <div className="field">
                <label>中文字体</label>
                <select className="select" value={hfFont} onChange={(e) => setHfFont(e.target.value)}>
                  {fontList.map((f) => <option key={f.key} value={f.key}>{f.label}</option>)}
                </select>
              </div>
              <div className="field">
                <label>字号 (pt)</label>
                <input type="number" className="input" min={7} max={24} value={hfSize} onChange={(e) => setHfSize(Number(e.target.value))} />
              </div>
              <div className="field full">
                <label className="checkbox-row">
                  <input type="checkbox" checked={hfSkipFirst} onChange={(e) => setHfSkipFirst(e.target.checked)} />
                  首页（封面）不显示页眉页脚
                </label>
              </div>
            </div>
            <div className="actions-row">
              <button type="button" className="btn btn-primary" disabled={!activeDoc || busy} onClick={handleHeaderFooter}>
                写入页眉页脚与页码
              </button>
            </div>
          </div>
        )}

        {toolKey === 'redact_rules' && (
          <div className="card">
            <h3 className="card-title">
              <ShieldAlert size={17} color="#dc2626" />
              全文档一键隐私密文脱敏
            </h3>
            <p className="card-subtitle">
              除可在左侧画布直接鼠标拖框涂黑外，也可在此勾选常见隐私正则或输入敏感词，全文档物理销毁底层数据。
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
              <label className="checkbox-row"><input type="checkbox" checked={presetPhone} onChange={(e) => setPresetPhone(e.target.checked)} />自动涂黑中国大陆 11 位手机号</label>
              <label className="checkbox-row"><input type="checkbox" checked={presetIdCard} onChange={(e) => setPresetIdCard(e.target.checked)} />自动涂黑 18 位身份证号</label>
              <label className="checkbox-row"><input type="checkbox" checked={presetEmail} onChange={(e) => setPresetEmail(e.target.checked)} />自动涂黑电子邮箱地址</label>
              <label className="checkbox-row"><input type="checkbox" checked={presetBank} onChange={(e) => setPresetBank(e.target.checked)} />自动涂黑 16-19 位银行卡号</label>
            </div>
            <div className="field">
              <label>自定义敏感关键词（多个用逗号或换行分隔）</label>
              <textarea
                rows={3}
                className="textarea"
                placeholder="例如：张三, 报价金额, 机密项目代号"
                value={redactKeywords}
                onChange={(e) => setRedactKeywords(e.target.value)}
              />
            </div>
            <div className="actions-row">
              <button type="button" className="btn btn-primary" style={{ background: '#dc2626', borderColor: '#dc2626' }} disabled={!activeDoc || busy} onClick={handleAutoRedact}>
                <ShieldAlert size={14} />
                全文档一键永久涂黑
              </button>
            </div>
          </div>
        )}

        {toolKey === 'security' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="card">
              <h3 className="card-title">
                <KeyRound size={17} color="#2563eb" />
                PDF 解密（移除打开密码）
              </h3>
              <p className="card-subtitle">选择受密码保护的 PDF 并输入已知密码，导出无密可自由编辑的新文档。</p>
              <div className="field">
                <label>选择加密 PDF 文件</label>
                <input type="file" accept=".pdf" onChange={(e) => setDecryptFile(e.target.files?.[0] ?? null)} />
              </div>
              <div className="field" style={{ marginTop: 8 }}>
                <label>文档密码</label>
                <input type="password" className="input" value={decryptPwd} onChange={(e) => setDecryptPwd(e.target.value)} />
              </div>
              <div className="actions-row">
                <button type="button" className="btn btn-primary" disabled={!decryptFile || !decryptPwd || busy} onClick={handleDecrypt}>
                  <KeyRound size={14} />
                  立即解密并打开
                </button>
              </div>
            </div>
            <ConvertPanel activeDoc={activeDoc} busy={busy} onRunTask={onRunTask} />
            <StirlingPanel documents={documents} activeDoc={activeDoc} busy={busy} onRunTask={onRunTask} />
          </div>
        )}

        {toolKey === 'page_polish' && (
          <EditorPanel activeDoc={activeDoc} fonts={fonts} busy={busy} onRunTask={onRunTask} />
        )}

        {toolKey === 'stirling' && (
          <StirlingPanel documents={documents} activeDoc={activeDoc} busy={busy} onRunTask={onRunTask} />
        )}
      </div>
    </aside>
  );
}
