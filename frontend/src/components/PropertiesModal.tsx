/**
 * Acrobat 风格「文档属性」弹窗（查看页数/物理毫米尺寸/大小，并支持编辑标题/作者/主题/关键词）。
 */

import { useEffect, useState } from 'react';
import { Info, Save, X } from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type { DocumentInfo, DocumentProperties, OperationResult } from '../types/pdf-studio';

interface PropertiesModalProps {
  open: boolean;
  activeDoc: DocumentInfo | null;
  busy: boolean;
  onClose: () => void;
  onApplied: (newDoc: DocumentInfo) => void;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

export function PropertiesModal({
  open,
  activeDoc,
  busy,
  onClose,
  onApplied,
  onRunTask,
}: PropertiesModalProps) {
  const [props, setProps] = useState<DocumentProperties | null>(null);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [subject, setSubject] = useState('');
  const [keywords, setKeywords] = useState('');

  useEffect(() => {
    if (!open || !activeDoc?.isPdf || activeDoc.metadata.encrypted) return;
    void pdfStudioApi.getProperties(activeDoc.id).then((res) => {
      setProps(res);
      setTitle(res.title);
      setAuthor(res.author);
      setSubject(res.subject);
      setKeywords(res.keywords);
    });
  }, [open, activeDoc?.id, activeDoc?.isPdf, activeDoc?.metadata.encrypted]);

  if (!open || !activeDoc) return null;

  const handleSave = async () => {
    const res = await onRunTask('正在保存 PDF 文档属性元数据…', () =>
      pdfStudioApi.updateProperties({
        docId: activeDoc.id,
        title,
        author,
        subject,
        keywords,
      }),
    );
    if (res?.document) {
      onApplied(res.document);
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Info size={17} color="#2563eb" />
            <strong>文档属性 — {activeDoc.filename}</strong>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        {props ? (
          <>
            <div className="props-summary-grid">
              <div><span>页数</span><strong>{props.pageCount} 页</strong></div>
              <div><span>文件体积</span><strong>{(props.sizeBytes / 1024).toFixed(1)} KB</strong></div>
              <div><span>页面尺寸</span><strong>{props.pageWidthMm} × {props.pageHeightMm} mm</strong></div>
              <div><span>生成程序</span><strong>{props.producer || '—'}</strong></div>
            </div>

            <div className="form-grid" style={{ marginTop: 12 }}>
              <div className="field full">
                <label>标题 (Title)</label>
                <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
              </div>
              <div className="field">
                <label>作者 (Author)</label>
                <input className="input" value={author} onChange={(e) => setAuthor(e.target.value)} />
              </div>
              <div className="field">
                <label>主题 (Subject)</label>
                <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />
              </div>
              <div className="field full">
                <label>关键词 (Keywords)</label>
                <input className="input" value={keywords} onChange={(e) => setKeywords(e.target.value)} />
              </div>
            </div>

            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={onClose}>取消</button>
              <button type="button" className="btn btn-primary" disabled={busy} onClick={handleSave}>
                <Save size={14} />
                保存属性
              </button>
            </div>
          </>
        ) : (
          <p style={{ color: '#64748b' }}>正在读取文档属性…</p>
        )}
      </div>
    </div>
  );
}
