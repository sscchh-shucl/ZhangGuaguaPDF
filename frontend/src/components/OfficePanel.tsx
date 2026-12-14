/**
 * 中文办公增强面板：
 * 1. 智能骑缝章（支持上传印章或在线实时生成标准圆形中文电子印章）
 * 2. 定点电子盖章（支持直接点击右侧 PDF 预览图拾取精准盖章坐标）
 * 3. 防乱码中文矢量水印（加载 Windows 本机真实中文字体）
 * 4. 智能中文目录/书签自动识别与可视化微调
 */

import { useEffect, useState } from 'react';
import { BookMarked, Droplets, Plus, Sparkles, Stamp, Trash2 } from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type {
  BookmarkItem,
  DocumentInfo,
  FontOption,
  OperationResult,
  StampPickPoint,
} from '../types/pdf-studio';

type OfficeTab = 'cross_seal' | 'page_stamp' | 'watermark' | 'bookmarks';

interface OfficePanelProps {
  activeDoc: DocumentInfo | null;
  fonts: FontOption[];
  busy: boolean;
  stampPoint: StampPickPoint | null;
  initialTab?: OfficeTab;
  onPickStampModeChange: (enabled: boolean) => void;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

export function OfficePanel({
  activeDoc,
  fonts,
  busy,
  stampPoint,
  initialTab = 'cross_seal',
  onPickStampModeChange,
  onRunTask,
}: OfficePanelProps) {
  const [tab, setTab] = useState<OfficeTab>(initialTab);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  // 印章共享状态（在线生成或自定义上传）
  const [sealMode, setSealMode] = useState<'generate' | 'upload'>('generate');
  const [companyName, setCompanyName] = useState('个人文档电子核验专用');
  const [centerText, setCenterText] = useState('专用章');
  const [bottomCode, setBottomCode] = useState('20260001');
  const [sealColor, setSealColor] = useState('#D92121');
  const [sealFont, setSealFont] = useState('simsun');
  const [sealPreviewUrl, setSealPreviewUrl] = useState<string | null>(null);
  const [sealFile, setSealFile] = useState<File | null>(null);
  const [removeWhiteBg, setRemoveWhiteBg] = useState(true);
  const [sealDiameterMm, setSealDiameterMm] = useState(42);
  const [sealOpacity, setSealOpacity] = useState(0.88);

  // 骑缝章参数
  const [edge, setEdge] = useState<'right' | 'left'>('right');
  const [verticalRatio, setVerticalRatio] = useState(0.5);
  const [skipFirstPage, setSkipFirstPage] = useState(false);
  const [sealPageRange, setSealPageRange] = useState('');

  // 定点盖章参数
  const [stampX, setStampX] = useState(0.78);
  const [stampY, setStampY] = useState(0.80);
  const [stampPageRange, setStampPageRange] = useState('');

  // 中文水印参数
  const [wmText, setWmText] = useState('内部资料 · 请勿外传');
  const [wmFont, setWmFont] = useState('yahei');
  const [wmFontSize, setWmFontSize] = useState(30);
  const [wmColor, setWmColor] = useState('#64748B');
  const [wmOpacity, setWmOpacity] = useState(0.22);
  const [wmAngle, setWmAngle] = useState(35);
  const [wmLayout, setWmLayout] = useState<'tile' | 'center'>('tile');
  const [wmPageRange, setWmPageRange] = useState('');

  // 目录书签状态
  const [bookmarks, setBookmarks] = useState<BookmarkItem[]>([]);
  const [maxLevel, setMaxLevel] = useState(3);

  useEffect(() => {
    onPickStampModeChange(tab === 'page_stamp');
    return () => onPickStampModeChange(false);
  }, [tab, onPickStampModeChange]);

  useEffect(() => {
    if (stampPoint) {
      setStampX(stampPoint.xRatio);
      setStampY(stampPoint.yRatio);
      setStampPageRange(String(stampPoint.page));
    }
  }, [stampPoint]);

  useEffect(() => {
    if (tab === 'bookmarks' && activeDoc?.isPdf) {
      void pdfStudioApi
        .getBookmarks(activeDoc.id)
        .then((res) => setBookmarks(res.bookmarks))
        .catch(() => setBookmarks([]));
    }
  }, [tab, activeDoc?.id, activeDoc?.isPdf]);

  useEffect(() => {
    return () => {
      if (sealPreviewUrl) {
        URL.revokeObjectURL(sealPreviewUrl);
      }
    };
  }, [sealPreviewUrl]);

  const fontList = fonts.length > 0 ? fonts : [{ key: 'yahei', label: '微软雅黑', fileName: 'msyh.ttc' }];

  const handleGenerateSealPreview = async () => {
    const blob = await pdfStudioApi.generateSealPreview({
      companyName,
      centerText,
      bottomCode,
      colorHex: sealColor,
      fontKey: sealFont,
    });
    if (sealPreviewUrl) {
      URL.revokeObjectURL(sealPreviewUrl);
    }
    setSealPreviewUrl(URL.createObjectURL(blob));
  };

  const appendSealParams = (form: FormData) => {
    form.append('sealDiameterMm', String(sealDiameterMm));
    form.append('opacity', String(sealOpacity));
    form.append('removeWhiteBg', String(removeWhiteBg));
    if (sealMode === 'upload' && sealFile) {
      form.append('sealFile', sealFile);
    } else {
      form.append('companyName', companyName);
      form.append('centerText', centerText);
      form.append('colorHex', sealColor);
      form.append('fontKey', sealFont);
    }
  };

  const handleApplyCrossSeal = async () => {
    if (!activeDoc) return;
    const form = new FormData();
    form.append('docId', activeDoc.id);
    form.append('edge', edge);
    form.append('verticalRatio', String(verticalRatio));
    form.append('skipFirstPage', String(skipFirstPage));
    if (sealPageRange.trim()) form.append('pageRange', sealPageRange.trim());
    appendSealParams(form);

    await onRunTask('正在自动切分印章并加盖骑缝章…', () => pdfStudioApi.applyCrossPageSeal(form));
  };

  const handleApplyPageStamp = async () => {
    if (!activeDoc) return;
    const form = new FormData();
    form.append('docId', activeDoc.id);
    form.append('xRatio', String(stampX));
    form.append('yRatio', String(stampY));
    if (stampPageRange.trim()) form.append('pageRange', stampPageRange.trim());
    appendSealParams(form);

    await onRunTask('正在指定坐标位置加盖电子印章…', () => pdfStudioApi.applyPageStamp(form));
  };

  const handleApplyWatermark = async () => {
    if (!activeDoc) return;
    await onRunTask('正在嵌入本机中文字体生成矢量水印…', () =>
      pdfStudioApi.applyWatermark({
        docId: activeDoc.id,
        text: wmText,
        fontKey: wmFont,
        fontSize: wmFontSize,
        colorHex: wmColor,
        opacity: wmOpacity,
        angle: wmAngle,
        layout: wmLayout,
        spacingX: 220,
        spacingY: 160,
        pageRange: wmPageRange.trim() || undefined,
      }),
    );
  };

  const handleAutoDetectBookmarks = async () => {
    if (!activeDoc) return;
    const res = await onRunTask('正在分析全文标题字号与中文章节编号…', () =>
      pdfStudioApi.autoDetectBookmarks({
        docId: activeDoc.id,
        maxLevel,
        applyImmediately: false,
      }),
    );
    if (res?.extra?.bookmarks) {
      setBookmarks(res.extra.bookmarks);
    }
  };

  const handleSaveBookmarks = async () => {
    if (!activeDoc) return;
    await onRunTask('正在将目录书签树写入 PDF…', () =>
      pdfStudioApi.saveBookmarks({
        docId: activeDoc.id,
        bookmarks,
      }),
    );
  };

  return (
    <div className="card">
      <h2 className="card-title">
        <Stamp size={18} color="#2563eb" />
        中文办公增强套件
      </h2>
      <p className="card-subtitle">
        全面补齐国产/中文办公高频痛点：自动切分骑缝章、在线生成标准圆形公章、不乱码中文字体水印、智能识别中文多级目录书签。
      </p>

      <div className="subtabs">
        <button
          type="button"
          className={`subtab ${tab === 'cross_seal' ? 'active' : ''}`}
          onClick={() => setTab('cross_seal')}
        >
          智能骑缝章
        </button>
        <button
          type="button"
          className={`subtab ${tab === 'page_stamp' ? 'active' : ''}`}
          onClick={() => setTab('page_stamp')}
        >
          定点电子盖章
        </button>
        <button
          type="button"
          className={`subtab ${tab === 'watermark' ? 'active' : ''}`}
          onClick={() => setTab('watermark')}
        >
          中文防乱码水印
        </button>
        <button
          type="button"
          className={`subtab ${tab === 'bookmarks' ? 'active' : ''}`}
          onClick={() => setTab('bookmarks')}
        >
          智能中文目录书签
        </button>
      </div>

      {(tab === 'cross_seal' || tab === 'page_stamp') && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="form-grid">
            <div className="field full">
              <label>印章图片来源</label>
              <div style={{ display: 'flex', gap: 14 }}>
                <label className="checkbox-row">
                  <input
                    type="radio"
                    checked={sealMode === 'generate'}
                    onChange={() => setSealMode('generate')}
                  />
                  在线生成标准中文圆形章（无需自备图片）
                </label>
                <label className="checkbox-row">
                  <input
                    type="radio"
                    checked={sealMode === 'upload'}
                    onChange={() => setSealMode('upload')}
                  />
                  上传自有印章 PNG/JPG（自动去白底）
                </label>
              </div>
            </div>

            {sealMode === 'generate' ? (
              <>
                <div className="field">
                  <label htmlFor="seal-company">环绕单位/名称</label>
                  <input
                    id="seal-company"
                    className="input"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="seal-center">下方用途文字</label>
                  <input
                    id="seal-center"
                    className="input"
                    value={centerText}
                    onChange={(e) => setCenterText(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="seal-code">底部防伪编码（可选）</label>
                  <input
                    id="seal-code"
                    className="input"
                    value={bottomCode}
                    onChange={(e) => setBottomCode(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="seal-font">印章字体与颜色</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <select
                      id="seal-font"
                      className="select"
                      value={sealFont}
                      onChange={(e) => setSealFont(e.target.value)}
                    >
                      {fontList.map((f) => (
                        <option key={f.key} value={f.key}>
                          {f.label}
                        </option>
                      ))}
                    </select>
                    <input
                      type="color"
                      value={sealColor}
                      onChange={(e) => setSealColor(e.target.value)}
                      style={{ width: 44, height: 36, border: '1px solid #cbd5e1', borderRadius: 6 }}
                    />
                  </div>
                </div>
                <div className="field full">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <button type="button" className="btn btn-sm" onClick={handleGenerateSealPreview}>
                      <Sparkles size={14} />
                      预览生成的电子印章
                    </button>
                    {sealPreviewUrl && (
                      <img
                        src={sealPreviewUrl}
                        alt="电子印章预览"
                        style={{ width: 84, height: 84, objectFit: 'contain' }}
                      />
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="field full">
                <label htmlFor="seal-upload">选择印章图片（PNG/JPG/WEBP）</label>
                <input
                  id="seal-upload"
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp"
                  onChange={(e) => setSealFile(e.target.files?.[0] ?? null)}
                />
                <label className="checkbox-row" style={{ marginTop: 6 }}>
                  <input
                    type="checkbox"
                    checked={removeWhiteBg}
                    onChange={(e) => setRemoveWhiteBg(e.target.checked)}
                  />
                  自动去除印章白色背景转为透明底
                </label>
              </div>
            )}

            <div className="field">
              <label htmlFor="seal-diameter">印章直径（mm，标准公章 40~42mm）</label>
              <input
                id="seal-diameter"
                type="number"
                className="input"
                min={15}
                max={90}
                value={sealDiameterMm}
                onChange={(e) => setSealDiameterMm(Number(e.target.value))}
              />
            </div>

            <div className="field">
              <label htmlFor="seal-opacity">印泥透明度（{Math.round(sealOpacity * 100)}%）</label>
              <input
                id="seal-opacity"
                type="range"
                min={0.2}
                max={1}
                step={0.05}
                value={sealOpacity}
                onChange={(e) => setSealOpacity(Number(e.target.value))}
              />
            </div>

            {tab === 'cross_seal' ? (
              <>
                <div className="field">
                  <label htmlFor="seal-edge">盖章装订边</label>
                  <select
                    id="seal-edge"
                    className="select"
                    value={edge}
                    onChange={(e) => setEdge(e.target.value as 'right' | 'left')}
                  >
                    <option value="right">右侧页边（标准中文骑缝章）</option>
                    <option value="left">左侧页边</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="seal-vratio">纵向高度位置（{Math.round(verticalRatio * 100)}%）</label>
                  <input
                    id="seal-vratio"
                    type="range"
                    min={0.15}
                    max={0.85}
                    step={0.05}
                    value={verticalRatio}
                    onChange={(e) => setVerticalRatio(Number(e.target.value))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="cross-pages">页码范围（留空盖全部页）</label>
                  <input
                    id="cross-pages"
                    className="input"
                    placeholder="如 2-10"
                    value={sealPageRange}
                    onChange={(e) => setSealPageRange(e.target.value)}
                  />
                </div>
                <div className="field" style={{ justifyContent: 'flex-end' }}>
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={skipFirstPage}
                      onChange={(e) => setSkipFirstPage(e.target.checked)}
                    />
                    自动跳过第 1 页（封面不盖骑缝章）
                  </label>
                </div>
              </>
            ) : (
              <>
                <div className="field full">
                  <div className="banner banner-info">
                    提示：直接点击右侧 PDF 预览图任意位置，即可自动拾取精准盖章坐标与页码！
                  </div>
                </div>
                <div className="field">
                  <label htmlFor="stamp-x">横向位置比例（{Math.round(stampX * 100)}%）</label>
                  <input
                    id="stamp-x"
                    type="range"
                    min={0.05}
                    max={0.95}
                    step={0.01}
                    value={stampX}
                    onChange={(e) => setStampX(Number(e.target.value))}
                  />
                </div>
                <div className="field">
                  <label htmlFor="stamp-y">纵向位置比例（{Math.round(stampY * 100)}%）</label>
                  <input
                    id="stamp-y"
                    type="range"
                    min={0.05}
                    max={0.95}
                    step={0.01}
                    value={stampY}
                    onChange={(e) => setStampY(Number(e.target.value))}
                  />
                </div>
                <div className="field full">
                  <label htmlFor="stamp-pages">盖章页码（留空盖全部页，点击右侧预览自动填入当前页）</label>
                  <input
                    id="stamp-pages"
                    className="input"
                    placeholder="例如：1 或 3-5"
                    value={stampPageRange}
                    onChange={(e) => setStampPageRange(e.target.value)}
                  />
                </div>
              </>
            )}
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeDoc || !activeDoc.isPdf || busy || (sealMode === 'upload' && !sealFile)}
              onClick={tab === 'cross_seal' ? handleApplyCrossSeal : handleApplyPageStamp}
            >
              <Stamp size={15} />
              {tab === 'cross_seal' ? '一键加盖智能骑缝章' : '在指定位置盖章'}
            </button>
          </div>
        </div>
      )}

      {tab === 'watermark' && (
        <div>
          <div className="form-grid">
            <div className="field full">
              <label htmlFor="wm-text">中文水印内容</label>
              <input
                id="wm-text"
                className="input"
                value={wmText}
                onChange={(e) => setWmText(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="wm-font">系统真实中文字体</label>
              <select
                id="wm-font"
                className="select"
                value={wmFont}
                onChange={(e) => setWmFont(e.target.value)}
              >
                {fontList.map((f) => (
                  <option key={f.key} value={f.key}>
                    {f.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="wm-layout">布局方式</label>
              <select
                id="wm-layout"
                className="select"
                value={wmLayout}
                onChange={(e) => setWmLayout(e.target.value as 'tile' | 'center')}
              >
                <option value="tile">全页错落平铺（防截图/防裁切）</option>
                <option value="center">页面居中单行水印</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="wm-size">字号（pt）</label>
              <input
                id="wm-size"
                type="number"
                className="input"
                min={10}
                max={96}
                value={wmFontSize}
                onChange={(e) => setWmFontSize(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="wm-angle">倾斜角度（度）</label>
              <input
                id="wm-angle"
                type="number"
                className="input"
                min={-180}
                max={180}
                value={wmAngle}
                onChange={(e) => setWmAngle(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="wm-opacity">透明度（{Math.round(wmOpacity * 100)}%）</label>
              <input
                id="wm-opacity"
                type="range"
                min={0.05}
                max={0.85}
                step={0.03}
                value={wmOpacity}
                onChange={(e) => setWmOpacity(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="wm-color">颜色与页码</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  id="wm-color"
                  type="color"
                  value={wmColor}
                  onChange={(e) => setWmColor(e.target.value)}
                  style={{ width: 44, height: 36, border: '1px solid #cbd5e1', borderRadius: 6 }}
                />
                <input
                  className="input"
                  placeholder="页码范围（留空全部）"
                  value={wmPageRange}
                  onChange={(e) => setWmPageRange(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeDoc || !activeDoc.isPdf || busy || !wmText.trim()}
              onClick={handleApplyWatermark}
            >
              <Droplets size={15} />
              添加防乱码中文水印
            </button>
          </div>
        </div>
      )}

      {tab === 'bookmarks' && (
        <div>
          <div className="actions-row" style={{ marginTop: 0, marginBottom: 12 }}>
            <select
              className="select"
              style={{ width: 170 }}
              value={maxLevel}
              onChange={(e) => setMaxLevel(Number(e.target.value))}
            >
              <option value={2}>最多识别 2 级目录</option>
              <option value={3}>最多识别 3 级目录</option>
              <option value={4}>最多识别 4 级目录</option>
            </select>
            <button
              type="button"
              className="btn"
              disabled={!activeDoc || !activeDoc.isPdf || busy}
              onClick={handleAutoDetectBookmarks}
            >
              <Sparkles size={14} />
              一键智能识别中文标题
            </button>
            <button
              type="button"
              className="btn"
              onClick={() =>
                setBookmarks((prev) => [...prev, { level: 1, title: '新章节标题', page: 1 }])
              }
            >
              <Plus size={14} />
              手动新增条目
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeDoc || !activeDoc.isPdf || busy}
              onClick={handleSaveBookmarks}
            >
              <BookMarked size={14} />
              写入 PDF 目录书签（{bookmarks.length}）
            </button>
          </div>

          {bookmarks.length === 0 ? (
            <div className="banner banner-info">
              当前文档暂无目录书签，点击上方「一键智能识别中文标题」即可自动提取“第一章 / 一、/ 1.1”等层级结构。
            </div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th style={{ width: 76 }}>层级</th>
                  <th>目录标题</th>
                  <th style={{ width: 82 }}>页码</th>
                  <th style={{ width: 44 }} />
                </tr>
              </thead>
              <tbody>
                {bookmarks.map((bm, idx) => (
                  <tr key={`${idx}-${bm.page}`}>
                    <td>
                      <select
                        className="select"
                        value={bm.level}
                        onChange={(e) => {
                          const next = [...bookmarks];
                          next[idx] = { ...bm, level: Number(e.target.value) };
                          setBookmarks(next);
                        }}
                      >
                        <option value={1}>1 级</option>
                        <option value={2}>2 级</option>
                        <option value={3}>3 级</option>
                        <option value={4}>4 级</option>
                      </select>
                    </td>
                    <td>
                      <input
                        className="input"
                        value={bm.title}
                        onChange={(e) => {
                          const next = [...bookmarks];
                          next[idx] = { ...bm, title: e.target.value };
                          setBookmarks(next);
                        }}
                      />
                    </td>
                    <td>
                      <input
                        type="number"
                        className="input"
                        min={1}
                        max={activeDoc?.pageCount ?? 999}
                        value={bm.page}
                        onChange={(e) => {
                          const next = [...bookmarks];
                          next[idx] = { ...bm, page: Number(e.target.value) };
                          setBookmarks(next);
                        }}
                      />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="icon-btn"
                        title="删除"
                        onClick={() => setBookmarks((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </div>
  );
}
