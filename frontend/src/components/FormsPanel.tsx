/**
 * 智能表单域（AcroForm）自动识别、生成、在线填写、扁平化锁定与数据导出面板。
 */

import { useEffect, useState } from 'react';
import { CheckSquare, Download, FileSpreadsheet, Sparkles, Trash2 } from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type { DocumentInfo, FontOption, FormFieldItem, OperationResult } from '../types/pdf-studio';

interface FormsPanelProps {
  activeDoc: DocumentInfo | null;
  fonts: FontOption[];
  busy: boolean;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

export function FormsPanel({ activeDoc, fonts, busy, onRunTask }: FormsPanelProps) {
  const [mode, setMode] = useState<'detect' | 'fill'>('detect');
  const [minLineWidth, setMinLineWidth] = useState(45);
  const [pageRange, setPageRange] = useState('');
  const [detectedFields, setDetectedFields] = useState<FormFieldItem[]>([]);
  const [existingFields, setExistingFields] = useState<FormFieldItem[]>([]);
  const [fillValues, setFillValues] = useState<Record<string, string | boolean>>({});
  const [flatten, setFlatten] = useState(true);
  const [fontKey, setFontKey] = useState('yahei');

  useEffect(() => {
    setDetectedFields([]);
    if (!activeDoc?.isPdf) {
      setExistingFields([]);
      setFillValues({});
      return;
    }
    void pdfStudioApi
      .listFormFields(activeDoc.id)
      .then((res) => {
        setExistingFields(res.fields);
        const map: Record<string, string | boolean> = {};
        for (const f of res.fields) {
          map[f.name] = f.value;
        }
        setFillValues(map);
        if (res.fields.length > 0) {
          setMode('fill');
        }
      })
      .catch(() => {
        setExistingFields([]);
      });
  }, [activeDoc?.id, activeDoc?.isPdf]);

  const handleDetect = async () => {
    if (!activeDoc) return;
    const res = await onRunTask('正在分析下划线、横线与勾选方框，自动定位可填表单域…', () =>
      pdfStudioApi.detectForms({
        docId: activeDoc.id,
        pageRange: pageRange.trim() || undefined,
        minLineWidth,
      }),
    );
    if (res?.extra?.fields) {
      setDetectedFields(res.extra.fields);
    }
  };

  const handleCreateForms = async () => {
    if (!activeDoc || detectedFields.length === 0) return;
    await onRunTask('正在写入标准 AcroForm 可填表单控件…', () =>
      pdfStudioApi.applyFormFields({
        docId: activeDoc.id,
        fields: detectedFields,
        clearExisting: false,
      }),
    );
  };

  const handleFillForm = async () => {
    if (!activeDoc) return;
    await onRunTask(flatten ? '正在填写表单并嵌入中文字体扁平化锁定…' : '正在保存表单填写值…', () =>
      pdfStudioApi.fillForm({
        docId: activeDoc.id,
        values: fillValues,
        flatten,
        fontKey,
      }),
    );
  };

  const handleExport = async (fmt: 'json' | 'csv') => {
    if (!activeDoc) return;
    await onRunTask(`正在导出表单数据为 ${fmt.toUpperCase()}…`, () =>
      pdfStudioApi.exportForm(activeDoc.id, fmt),
    );
  };

  return (
    <div className="card">
      <h2 className="card-title">
        <CheckSquare size={18} color="#2563eb" />
        智能表单域自动识别与填写（AcroForm）
      </h2>
      <p className="card-subtitle">
        类似 Acrobat Pro 的「自动准备表单」：自动扫描文档中的下划线（如 姓名：_____）和勾选方框（□），一键生成可填 PDF 表单；支持在线填表、中文字体防乱码扁平化锁定与导出 Excel 兼容 CSV。
      </p>

      <div className="subtabs">
        <button
          type="button"
          className={`subtab ${mode === 'detect' ? 'active' : ''}`}
          onClick={() => setMode('detect')}
        >
          1. 自动识别并创建可填表单
        </button>
        <button
          type="button"
          className={`subtab ${mode === 'fill' ? 'active' : ''}`}
          onClick={() => setMode('fill')}
        >
          2. 填写已有表单与数据导出（{existingFields.length}）
        </button>
      </div>

      {mode === 'detect' ? (
        <div>
          <div className="form-grid">
            <div className="field">
              <label htmlFor="form-min-w">最小横线检测宽度（pt）</label>
              <input
                id="form-min-w"
                type="number"
                className="input"
                min={20}
                max={200}
                value={minLineWidth}
                onChange={(e) => setMinLineWidth(Number(e.target.value))}
              />
            </div>
            <div className="field">
              <label htmlFor="form-pages">检测页码范围（留空全部）</label>
              <input
                id="form-pages"
                className="input"
                placeholder="例如：1-2"
                value={pageRange}
                onChange={(e) => setPageRange(e.target.value)}
              />
            </div>
          </div>

          <div className="actions-row">
            <button
              type="button"
              className="btn"
              disabled={!activeDoc || !activeDoc.isPdf || busy}
              onClick={handleDetect}
            >
              <Sparkles size={15} />
              自动扫描识别表单域
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!activeDoc || detectedFields.length === 0 || busy}
              onClick={handleCreateForms}
            >
              <CheckSquare size={15} />
              一键生成可填 PDF（{detectedFields.length} 个字段）
            </button>
          </div>

          {detectedFields.length > 0 && (
            <table className="data-table">
              <thead>
                <tr>
                  <th>字段名</th>
                  <th>识别标签</th>
                  <th style={{ width: 80 }}>类型</th>
                  <th style={{ width: 58 }}>页码</th>
                  <th style={{ width: 40 }} />
                </tr>
              </thead>
              <tbody>
                {detectedFields.map((field, idx) => (
                  <tr key={`${field.name}-${idx}`}>
                    <td>
                      <input
                        className="input"
                        value={field.name}
                        onChange={(e) => {
                          const next = [...detectedFields];
                          next[idx] = { ...field, name: e.target.value };
                          setDetectedFields(next);
                        }}
                      />
                    </td>
                    <td>{field.label}</td>
                    <td>{field.fieldType === 'checkbox' ? '复选框' : '文本域'}</td>
                    <td>第 {field.page} 页</td>
                    <td>
                      <button
                        type="button"
                        className="icon-btn"
                        title="剔除此候选"
                        onClick={() => setDetectedFields((prev) => prev.filter((_, i) => i !== idx))}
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
      ) : (
        <div>
          {existingFields.length === 0 ? (
            <div className="banner banner-info">
              当前文档不含现有 AcroForm 表单字段。你可以先切换到「自动识别并创建可填表单」，再将生成的 PDF 切换为当前文档进行填写。
            </div>
          ) : (
            <>
              <div className="form-grid" style={{ marginBottom: 12 }}>
                {existingFields.map((field) => (
                  <div className="field" key={field.name}>
                    <label>
                      {field.label || field.name}（第 {field.page} 页）
                    </label>
                    {field.fieldType === 'checkbox' ? (
                      <label className="checkbox-row">
                        <input
                          type="checkbox"
                          checked={Boolean(fillValues[field.name])}
                          onChange={(e) =>
                            setFillValues((prev) => ({ ...prev, [field.name]: e.target.checked }))
                          }
                        />
                        勾选此项
                      </label>
                    ) : (
                      <input
                        className="input"
                        value={String(fillValues[field.name] ?? '')}
                        onChange={(e) =>
                          setFillValues((prev) => ({ ...prev, [field.name]: e.target.value }))
                        }
                      />
                    )}
                  </div>
                ))}
              </div>

              <div className="form-grid">
                <div className="field">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={flatten}
                      onChange={(e) => setFlatten(e.target.checked)}
                    />
                    扁平化锁定（推荐：直接嵌入中文字体防乱码且防他人修改）
                  </label>
                </div>
                <div className="field">
                  <select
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
              </div>

              <div className="actions-row">
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={busy}
                  onClick={handleFillForm}
                >
                  <CheckSquare size={15} />
                  保存填写结果
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => handleExport('csv')}
                >
                  <FileSpreadsheet size={15} />
                  导出 CSV (Excel)
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={busy}
                  onClick={() => handleExport('json')}
                >
                  <Download size={15} />
                  导出 JSON
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
