/**
 * 桌面原生窗口（pywebview）与普通浏览器环境双兼容桥接工具。
 * 当运行在独立原生 Windows 桌面窗口内时，直接调用 Windows 原生「打开文件 / 另存为」对话框；
 * 在开发浏览器模式下自动降级为标准文件选择与下载链接，两套环境零缝隙兼容。
 */

import type { DocumentInfo } from '../types/pdf-studio';

export type Paper = { key: string; width: number; height: number; mx: number; my: number };
export type PrinterSettings = {
  paper: Paper;
  duplex: boolean;
  hasA4: boolean;
  papers: { key: string; name: string; width: number; height: number }[];
};

interface PyWebviewApi {
  printer_settings: (printer: string, paper: string) => Promise<PrinterSettings & { error?: string }>;
  list_printers: () => Promise<{ names: string[]; default: string; error?: string }>;
  print_pdf: (docId: string, pages: number[], printer: string, copies: number, options: object) =>
    Promise<{ ok?: boolean; error?: string }>;
  open_pdf_dialog: () => Promise<{ cancelled?: boolean; document?: DocumentInfo; error?: string }>;
  save_document_as: (
    docId: string,
    suggestedName: string,
  ) => Promise<{ saved?: boolean; cancelled?: boolean; path?: string; error?: string }>;
  get_initial_doc: () => Promise<{ document?: DocumentInfo | null }>;
  open_output_folder: () => Promise<{ ok: boolean }>;
}

declare global {
  interface Window {
    pywebview?: {
      api?: PyWebviewApi;
    };
  }
}

export function isDesktopNativeApp(): boolean {
  return Boolean(window.pywebview?.api);
}

/**
 * 触发桌面原生打开 PDF 对话框（仅原生桌面端返回结果，浏览器模式返回 null）。
 */
export async function nativeOpenPdfDialog(): Promise<DocumentInfo | null> {
  const api = window.pywebview?.api;
  if (!api) return null;
  const result = await api.open_pdf_dialog();
  if (result.error) {
    throw new Error(result.error);
  }
  return result.document ?? null;
}

/**
 * 优先调用 Windows 原生「另存为」对话框保存结果文件；在浏览器环境下自动触发标准下载。
 */
export async function saveOrDownloadDocument(
  docId: string,
  filename: string,
  downloadUrl: string,
): Promise<string | null> {
  const api = window.pywebview?.api;
  if (api) {
    const res = await api.save_document_as(docId, filename);
    if (res.error) {
      throw new Error(res.error);
    }
    if (res.saved && res.path) {
      return `已保存到：${res.path}`;
    }
    return null;
  }

  // 浏览器模式降级
  const link = document.createElement('a');
  link.href = downloadUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return null;
}

/**
 * 获取双击 .pdf 或右键打开方式传入的初始预加载文档。
 */
export async function fetchInitialDesktopDocument(): Promise<DocumentInfo | null> {
  const api = window.pywebview?.api;
  if (!api) return null;
  try {
    const res = await api.get_initial_doc();
    return res.document ?? null;
  } catch {
    return null;
  }
}
