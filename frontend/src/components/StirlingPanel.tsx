/**
 * 本机 Stirling-PDF 联动中心面板：
 * 1. 自动探测本地 MSI 安装包、桌面版安装情况与本地 Stirling-PDF 服务状态
 * 2. 提供多 PDF 合并与 AES-256 密码保护（在线优先调用本机 Stirling-PDF，未启动时自动无缝降级为本地引擎）
 */

import { useEffect, useState } from 'react';
import { Layers, Link2, Lock, RefreshCw } from 'lucide-react';
import { pdfStudioApi } from '../services/api-client';
import type { DocumentInfo, OperationResult, StirlingStatus } from '../types/pdf-studio';

interface StirlingPanelProps {
  documents: DocumentInfo[];
  activeDoc: DocumentInfo | null;
  busy: boolean;
  onRunTask: <T = Record<string, unknown>>(
    label: string,
    action: () => Promise<OperationResult<T>>,
  ) => Promise<OperationResult<T> | null>;
}

export function StirlingPanel({ documents, activeDoc, busy, onRunTask }: StirlingPanelProps) {
  const [stirlingUrl, setStirlingUrl] = useState('http://127.0.0.1:8080');
  const [status, setStatus] = useState<StirlingStatus | null>(null);
  const [checking, setChecking] = useState(false);

  const [selectedMergeIds, setSelectedMergeIds] = useState<string[]>([]);
  const [mergeName, setMergeName] = useState('合并文档.pdf');
  const [userPassword, setUserPassword] = useState('');
  const [ownerPassword, setOwnerPassword] = useState('');

  const pdfDocs = documents.filter((d) => d.isPdf && !d.metadata.encrypted);

  const checkStatus = async (url?: string) => {
    setChecking(true);
    try {
      const info = await pdfStudioApi.getStirlingStatus(url);
      setStatus(info);
    } finally {
      setChecking(false);
    }
  };

  useEffect(() => {
    void checkStatus();
  }, []);

  const toggleMergeId = (docId: string) => {
    setSelectedMergeIds((prev) =>
      prev.includes(docId) ? prev.filter((id) => id !== docId) : [...prev, docId],
    );
  };

  const handleMerge = async () => {
    if (selectedMergeIds.length < 2) return;
    await onRunTask('正在合并选中的多份 PDF 文档…', () =>
      pdfStudioApi.mergePdfs({
        docIds: selectedMergeIds,
        stirlingUrl,
        outputName: mergeName.trim() || 'merged.pdf',
      }),
    );
  };

  const handleEncrypt = async () => {
    if (!activeDoc || !userPassword.trim()) return;
    await onRunTask('正在为当前 PDF 施加 AES-256 密码保护…', () =>
      pdfStudioApi.encryptPdf({
        docId: activeDoc.id,
        stirlingUrl,
        userPassword,
        ownerPassword,
      }),
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="card">
        <h2 className="card-title">
          <Link2 size={18} color="#2563eb" />
          Stirling-PDF 本地联动与状态中心
        </h2>
        <p className="card-subtitle">
          工作台自动探测你本机的 Stirling-PDF 桌面版或自托管服务；已启动时互补工具自动联动其 API，未启动时全部功能依然可 100% 本地独立运行。
        </p>

        <div className="form-grid">
          <div className="field full">
            <label htmlFor="stirling-url">本地 Stirling-PDF 服务地址</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                id="stirling-url"
                className="input"
                value={stirlingUrl}
                onChange={(e) => setStirlingUrl(e.target.value)}
              />
              <button
                type="button"
                className="btn"
                disabled={checking}
                onClick={() => void checkStatus(stirlingUrl)}
              >
                <RefreshCw size={14} />
                重新探测
              </button>
            </div>
          </div>
        </div>

        {status && (
          <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <span className={`pill ${status.msiInstallerFound ? 'pill-green' : ''}`}>
                官方 MSI 安装包：{status.msiInstallerFound ? '已就绪' : '未检测到'}
              </span>
              <span className={`pill ${status.desktopAppInstalled ? 'pill-green' : 'pill-amber'}`}>
                桌面版安装状态：{status.desktopAppInstalled ? '已安装' : '尚未安装'}
              </span>
              <span className={`pill ${status.serviceReachable ? 'pill-green' : ''}`}>
                本地 API 服务：{status.serviceReachable ? `在线 (${status.serviceVersion})` : '离线（自动本地引擎）'}
              </span>
            </div>
            <div className="banner banner-info">{status.detail}</div>
          </div>
        )}
      </div>

      <div className="card">
        <h2 className="card-title">
          <Layers size={18} color="#2563eb" />
          多文档无损合并
        </h2>
        <p className="card-subtitle">
          从下方勾选 2 个及以上已上传的 PDF（按勾选顺序拼接合并）。
        </p>

        {pdfDocs.length < 2 ? (
          <div className="banner banner-info">请先在顶部至少上传 2 份 PDF 文件后再进行合并。</div>
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
              {pdfDocs.map((doc) => {
                const order = selectedMergeIds.indexOf(doc.id);
                return (
                  <label className="checkbox-row" key={doc.id}>
                    <input
                      type="checkbox"
                      checked={order !== -1}
                      onChange={() => toggleMergeId(doc.id)}
                    />
                    <span>
                      {order !== -1 ? `[第 ${order + 1} 份] ` : ''}
                      {doc.filename}（{doc.pageCount} 页）
                    </span>
                  </label>
                );
              })}
            </div>
            <div className="field">
              <label htmlFor="merge-name">合并后文件名</label>
              <input
                id="merge-name"
                className="input"
                value={mergeName}
                onChange={(e) => setMergeName(e.target.value)}
              />
            </div>
            <div className="actions-row">
              <button
                type="button"
                className="btn btn-primary"
                disabled={selectedMergeIds.length < 2 || busy}
                onClick={handleMerge}
              >
                <Layers size={15} />
                合并选中的 {selectedMergeIds.length} 份 PDF
              </button>
            </div>
          </>
        )}
      </div>

      <div className="card">
        <h2 className="card-title">
          <Lock size={18} color="#059669" />
          AES-256 密码加密保护
        </h2>
        <div className="form-grid">
          <div className="field">
            <label htmlFor="enc-user-pwd">打开密码（必填）</label>
            <input
              id="enc-user-pwd"
              type="password"
              className="input"
              placeholder="输入打开文档所需密码"
              value={userPassword}
              onChange={(e) => setUserPassword(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="enc-owner-pwd">权限密码（可选，留空同打开密码）</label>
            <input
              id="enc-owner-pwd"
              type="password"
              className="input"
              placeholder="可选"
              value={ownerPassword}
              onChange={(e) => setOwnerPassword(e.target.value)}
            />
          </div>
        </div>
        <div className="actions-row">
          <button
            type="button"
            className="btn btn-success"
            disabled={!activeDoc || !activeDoc.isPdf || !userPassword.trim() || busy}
            onClick={handleEncrypt}
          >
            <Lock size={15} />
            立即加密当前文档
          </button>
        </div>
      </div>
    </div>
  );
}
