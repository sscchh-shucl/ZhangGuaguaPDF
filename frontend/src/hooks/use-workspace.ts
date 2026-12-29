/**
 * 工作区状态管理自定义 Hook：
 * 集中管理文档列表、当前选中文档、桌面原生文件打开/另存为、初始双击加载及任务通知。
 */

import { useCallback, useEffect, useState } from 'react';
import { pdfStudioApi } from '../services/api-client';
import {
  fetchInitialDesktopDocument,
  nativeOpenPdfDialog,
  saveOrDownloadDocument,
} from '../services/desktop-bridge';
import type { DocumentInfo, HealthInfo, OperationResult } from '../types/pdf-studio';

export function useWorkspace() {
  const [health, setHealth] = useState<HealthInfo | null>(null);
  const [documents, setDocuments] = useState<DocumentInfo[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [busyMessage, setBusyMessage] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<OperationResult | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  // 工作区会跨启动保留文件，标签只记录本窗口打开和生成的文档。
  const registerDocument = useCallback((doc: DocumentInfo, activate = true) => {
    setDocuments((prev) => [doc, ...prev.filter((item) => item.id !== doc.id)]);
    if (activate) setActiveDocId(doc.id);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [healthInfo, initialDoc] = await Promise.all([
          pdfStudioApi.getHealth(),
          fetchInitialDesktopDocument(),
        ]);
        setHealth(healthInfo);
        if (initialDoc) {
          registerDocument(initialDoc);
          setLastResult({
            success: true,
            message: `已打开本地文档「${initialDoc.filename}」（共 ${initialDoc.pageCount} 页）`,
            document: initialDoc,
            extra: {},
          });
        }
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : '无法连接本地服务，请重启软件');
      }
    })();
  }, [registerDocument]);

  // 监听 pywebview 就绪事件：处理桌面窗口延迟注入 api 后拉取初始双击打开的文档
  useEffect(() => {
    const onPywebviewReady = () => {
      void fetchInitialDesktopDocument().then((doc) => {
        if (doc) {
          registerDocument(doc);
        }
      });
    };
    window.addEventListener('pywebviewready', onPywebviewReady);
    return () => window.removeEventListener('pywebviewready', onPywebviewReady);
  }, [registerDocument]);

  const activeDoc = documents.find((d) => d.id === activeDocId) ?? null;

  const uploadFile = useCallback(
    async (file: File) => {
      setErrorMessage(null);
      setUploading(true);
      try {
        const created = await pdfStudioApi.uploadPdf(file);
        registerDocument(created);
        setLastResult({
          success: true,
          message: `已打开文档「${created.filename}」（共 ${created.pageCount} 页）`,
          document: created,
          extra: {},
        });
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : '打开 PDF 失败');
      } finally {
        setUploading(false);
      }
    },
    [registerDocument],
  );

  const openViaNativeDialog = useCallback(async (): Promise<boolean> => {
    setErrorMessage(null);
    setUploading(true);
    try {
      const doc = await nativeOpenPdfDialog();
      if (doc) {
        registerDocument(doc);
        setLastResult({
          success: true,
          message: `已打开文档「${doc.filename}」（共 ${doc.pageCount} 页）`,
          document: doc,
          extra: {},
        });
      }
      return true;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '打开本地文件失败');
      return true;
    } finally {
      setUploading(false);
    }
  }, [registerDocument]);

  const exportDocument = useCallback(async (doc: DocumentInfo) => {
    setErrorMessage(null);
    try {
      const savedMsg = await saveOrDownloadDocument(doc.id, doc.filename, doc.downloadUrl);
      if (savedMsg) {
        setLastResult({
          success: true,
          message: savedMsg,
          document: doc,
          extra: {},
        });
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '保存文件失败');
    }
  }, []);

  const runTask = useCallback(
    async <TExtra = Record<string, unknown>>(
      label: string,
      action: () => Promise<OperationResult<TExtra>>,
    ): Promise<OperationResult<TExtra> | null> => {
      setErrorMessage(null);
      setBusyMessage(label);
      try {
        const res = await action();
        setLastResult(res as OperationResult);
        if (res.document) {
          registerDocument(res.document, false);
        }
        return res;
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : '处理任务失败');
        return null;
      } finally {
        setBusyMessage(null);
      }
    },
    [registerDocument],
  );

  const removeDocument = useCallback(
    async (docId: string) => {
      setErrorMessage(null);
      try {
        await pdfStudioApi.deleteDocument(docId);
        setDocuments((prev) => prev.filter((item) => item.id !== docId));
        setActiveDocId((prev) => prev === docId
          ? documents.find((item) => item.isPdf && item.id !== docId)?.id ?? null
          : prev);
        setLastResult((prev) => prev?.document?.id === docId ? null : prev);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : '删除文档失败');
      }
    },
    [documents],
  );

  const clearWorkspace = useCallback(async () => {
    setErrorMessage(null);
    try {
      await pdfStudioApi.clearDocuments();
      setDocuments([]);
      setActiveDocId(null);
      setLastResult(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : '清空工作区失败');
    }
  }, []);

  return {
    health,
    documents,
    registerDocument,
    activeDoc,
    activeDocId,
    setActiveDocId,
    uploading,
    busyMessage,
    lastResult,
    setLastResult,
    errorMessage,
    setErrorMessage,
    uploadFile,
    openViaNativeDialog,
    exportDocument,
    runTask,
    removeDocument,
    clearWorkspace,
  };
}
