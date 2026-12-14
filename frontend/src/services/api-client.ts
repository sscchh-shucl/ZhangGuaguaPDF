/**
 * 统一封装后端 REST API 请求客户端，集中处理 JSON 与二进制响应及中文错误提示。
 */

import type {
  BookmarkItem,
  DocumentInfo,
  DocumentProperties,
  DraftAnnotation,
  EditableImageBlock,
  EditableParagraph,
  EditableTextBlock,
  EmbeddedImageItem,
  FormFieldItem,
  HealthInfo,
  OperationResult,
  PageCompareItem,
  ReaderDocumentMeta,
  ReaderSearchMatch,
  StirlingStatus,
  TextLayerItem,
} from '../types/pdf-studio';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    let detail = `请求失败 (HTTP ${response.status})`;
    try {
      const body = (await response.json()) as { detail?: string };
      if (body.detail) {
        detail = body.detail;
      }
    } catch {
      // 响应体非 JSON 时保持默认状态码提示
    }
    throw new Error(detail);
  }
  return (await response.json()) as T;
}

function postJson<T>(url: string, payload: unknown): Promise<T> {
  return requestJson<T>(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export const pdfStudioApi = {
  /** 获取系统健康状态、本机中文字体和 OCR 就绪状态 */
  getHealth(): Promise<HealthInfo> {
    return requestJson<HealthInfo>('/api/health');
  },

  /** 列出工作区内全部历史文档与产物 */
  listDocuments(): Promise<DocumentInfo[]> {
    return requestJson<DocumentInfo[]>('/api/documents');
  },

  /** 上传 PDF 原件 */
  uploadPdf(file: File): Promise<DocumentInfo> {
    const form = new FormData();
    form.append('file', file);
    return requestJson<DocumentInfo>('/api/documents/upload', {
      method: 'POST',
      body: form,
    });
  },

  /** 删除指定工作区文档 */
  deleteDocument(docId: string): Promise<{ deleted: boolean }> {
    return requestJson<{ deleted: boolean }>(`/api/documents/${docId}`, {
      method: 'DELETE',
    });
  },

  /** 清空全部工作区文档 */
  clearDocuments(): Promise<{ cleared: number }> {
    return requestJson<{ cleared: number }>('/api/documents', {
      method: 'DELETE',
    });
  },

  /** 执行高精度中文 OCR */
  runOcr(payload: {
    docId: string;
    mode: 'searchable_pdf' | 'markdown' | 'txt';
    dpi: number;
    pageRange?: string;
    skipExistingText: boolean;
    fontKey: string;
  }): Promise<OperationResult<{ previewText?: string; recognizedBoxes?: number }>> {
    return postJson('/api/ocr/run', payload);
  },

  /** 高保真 PDF 转 Word */
  pdfToWord(payload: {
    docId: string;
    strategy: 'auto' | 'direct' | 'ocr_docx';
    pageRange?: string;
    dpi: number;
  }): Promise<OperationResult<{ strategyUsed?: string }>> {
    return postJson('/api/convert/pdf-to-word', payload);
  },

  /** 深度清理 PDF 元数据与 JS 并标准化重构 */
  cleanupPdf(payload: {
    docId: string;
    removeMetadata: boolean;
    removeJavaScript: boolean;
    removeAnnotations: boolean;
    linearize: boolean;
  }): Promise<OperationResult> {
    return postJson('/api/convert/cleanup', payload);
  },

  /** 生成透明中文圆形电子印章预览 Blob URL */
  async generateSealPreview(payload: {
    companyName: string;
    centerText: string;
    bottomCode: string;
    colorHex: string;
    fontKey: string;
  }): Promise<Blob> {
    const response = await fetch('/api/office/generate-seal', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!response.ok) {
      throw new Error('电子印章生成失败，请检查印章文字与参数');
    }
    return response.blob();
  },

  /** 智能骑缝章 */
  applyCrossPageSeal(formData: FormData): Promise<OperationResult> {
    return requestJson('/api/office/cross-page-seal', {
      method: 'POST',
      body: formData,
    });
  },

  /** 定点电子盖章 */
  applyPageStamp(formData: FormData): Promise<OperationResult> {
    return requestJson('/api/office/page-stamp', {
      method: 'POST',
      body: formData,
    });
  },

  /** 中文防乱码矢量水印 */
  applyWatermark(payload: {
    docId: string;
    text: string;
    fontKey: string;
    fontSize: number;
    colorHex: string;
    opacity: number;
    angle: number;
    layout: 'tile' | 'center';
    spacingX: number;
    spacingY: number;
    pageRange?: string;
  }): Promise<OperationResult> {
    return postJson('/api/office/watermark', payload);
  },

  /** 获取现有目录书签 */
  getBookmarks(docId: string): Promise<{ bookmarks: BookmarkItem[] }> {
    return requestJson(`/api/office/bookmarks/${docId}`);
  },

  /** 智能识别中文目录 */
  autoDetectBookmarks(payload: {
    docId: string;
    maxLevel: number;
    applyImmediately: boolean;
  }): Promise<OperationResult<{ bookmarks?: BookmarkItem[] }>> {
    return postJson('/api/office/bookmarks/auto-detect', payload);
  },

  /** 保存编辑后的目录书签 */
  saveBookmarks(payload: {
    docId: string;
    bookmarks: BookmarkItem[];
  }): Promise<OperationResult> {
    return postJson('/api/office/bookmarks/save', payload);
  },

  /** 自动识别潜在表单域 */
  detectForms(payload: {
    docId: string;
    pageRange?: string;
    minLineWidth: number;
  }): Promise<OperationResult<{ fields?: FormFieldItem[] }>> {
    return postJson('/api/forms/detect', payload);
  },

  /** 批量创建标准 AcroForm 表单域 */
  applyFormFields(payload: {
    docId: string;
    fields: FormFieldItem[];
    clearExisting: boolean;
  }): Promise<OperationResult> {
    return postJson('/api/forms/apply', payload);
  },

  /** 获取文档已有的表单字段 */
  listFormFields(docId: string): Promise<{ fields: FormFieldItem[] }> {
    return requestJson(`/api/forms/${docId}/fields`);
  },

  /** 填写并可选扁平化表单 */
  fillForm(payload: {
    docId: string;
    values: Record<string, string | boolean>;
    flatten: boolean;
    fontKey: string;
  }): Promise<OperationResult> {
    return postJson('/api/forms/fill', payload);
  },

  /** 导出表单数据为 JSON 或 CSV */
  exportForm(docId: string, fmt: 'json' | 'csv'): Promise<OperationResult> {
    return requestJson(`/api/forms/${docId}/export?fmt=${fmt}`, { method: 'POST' });
  },

  /** 查找文字预览命中 */
  searchText(payload: {
    docId: string;
    query: string;
    caseSensitive: boolean;
    pageRange?: string;
  }): Promise<OperationResult<{ totalMatches?: number; pages?: Array<{ page: number; count: number }> }>> {
    return postJson('/api/editor/search-text', payload);
  },

  /** 局部文字真删除替换 */
  replaceText(payload: {
    docId: string;
    searchText: string;
    replaceText: string;
    caseSensitive: boolean;
    fontKey: string;
    textColorHex?: string | null;
    pageRange?: string;
  }): Promise<OperationResult> {
    return postJson('/api/editor/replace-text', payload);
  },

  /** 列出全部内嵌图片 */
  listImages(docId: string): Promise<{ images: EmbeddedImageItem[] }> {
    return requestJson(`/api/editor/${docId}/images`);
  },

  /** 打包导出全部原图 */
  extractImagesZip(docId: string): Promise<OperationResult> {
    return requestJson(`/api/editor/${docId}/images/extract-zip`, { method: 'POST' });
  },

  /** 原地替换图片 */
  replaceImage(formData: FormData): Promise<OperationResult> {
    return requestJson('/api/editor/replace-image', {
      method: 'POST',
      body: formData,
    });
  },

  /** 统一页面尺寸 */
  standardizePages(payload: {
    docId: string;
    preset: 'A4' | 'A3' | 'Letter' | 'Legal';
    orientation: 'portrait' | 'landscape' | 'auto';
    marginMm: number;
    pageRange?: string;
  }): Promise<OperationResult> {
    return postJson('/api/editor/standardize-pages', payload);
  },

  /** 智能自动去白边 */
  cropMargins(payload: {
    docId: string;
    paddingMm: number;
    whiteThreshold: number;
    pageRange?: string;
  }): Promise<OperationResult> {
    return postJson('/api/editor/crop-margins', payload);
  },

  /** 多档位深度压缩 */
  compressPdf(payload: {
    docId: string;
    level: 'lossless' | 'balanced' | 'strong';
    grayscale: boolean;
  }): Promise<OperationResult<{ savedPercent?: number }>> {
    return postJson('/api/editor/compress', payload);
  },

  /** 检查本机 Stirling-PDF 状态 */
  getStirlingStatus(url?: string): Promise<StirlingStatus> {
    const query = url ? `?url=${encodeURIComponent(url)}` : '';
    return requestJson<StirlingStatus>(`/api/stirling/status${query}`);
  },

  /** 合并多份 PDF */
  mergePdfs(payload: {
    docIds: string[];
    stirlingUrl?: string;
    outputName: string;
  }): Promise<OperationResult> {
    return postJson('/api/stirling/merge', payload);
  },

  /** AES-256 密码保护 */
  encryptPdf(payload: {
    docId: string;
    stirlingUrl?: string;
    userPassword: string;
    ownerPassword: string;
  }): Promise<OperationResult> {
    return postJson('/api/stirling/encrypt', payload);
  },

  /** 获取阅读器全量页面尺寸与目录大纲 */
  getReaderMeta(docId: string): Promise<ReaderDocumentMeta> {
    return requestJson<ReaderDocumentMeta>(`/api/reader/${docId}/meta`);
  },

  /** 获取单页透明可选文字层坐标 */
  getPageTextLayer(docId: string, pageNumber: number): Promise<{ page: number; items: TextLayerItem[] }> {
    return requestJson(`/api/reader/${docId}/page/${pageNumber}/text-layer`);
  },

  /** 阅读器全文搜索高亮 */
  searchInReader(payload: {
    docId: string;
    query: string;
    caseSensitive: boolean;
  }): Promise<{ total: number; matches: ReaderSearchMatch[] }> {
    return postJson('/api/reader/search', payload);
  },

  /** 保存阅读器可视化批注到 PDF */
  saveReaderAnnotations(payload: {
    docId: string;
    annotations: Array<Omit<DraftAnnotation, 'id'>>;
    fontKey: string;
  }): Promise<OperationResult> {
    return postJson('/api/reader/annotate', payload);
  },

  /** 在阅读器中一键旋转当前页 */
  rotateReaderPage(payload: {
    docId: string;
    page: number;
    angle: 90 | 180 | 270;
  }): Promise<OperationResult> {
    return postJson('/api/reader/rotate-page', payload);
  },

  /** 组织页面：拖拽重排、旋转、删页与插空白页 */
  organizePages(payload: {
    docId: string;
    plan: Array<{ sourcePage: number | null; rotateDelta: 0 | 90 | 180 | 270 }>;
  }): Promise<OperationResult> {
    return postJson('/api/organize/apply', payload);
  },

  /** 提取选定页码为新 PDF */
  extractPages(payload: {
    docId: string;
    pages: number[];
    outputName?: string;
  }): Promise<OperationResult> {
    return postJson('/api/organize/extract', payload);
  },

  /** 拆分文档打包 ZIP */
  splitPdf(payload: {
    docId: string;
    mode: 'every_n' | 'ranges' | 'single';
    pagesPerChunk: number;
    rangesText?: string;
  }): Promise<OperationResult> {
    return postJson('/api/organize/split', payload);
  },

  /** 在指定位置插入另一份 PDF */
  insertPdf(payload: {
    docId: string;
    insertDocId: string;
    afterPage: number;
  }): Promise<OperationResult> {
    return postJson('/api/organize/insert', payload);
  },

  /** 添加中文页眉、页脚与自动页码 */
  addHeaderFooter(payload: {
    docId: string;
    headerLeft: string;
    headerCenter: string;
    headerRight: string;
    footerLeft: string;
    footerCenter: string;
    footerRight: string;
    fontKey: string;
    fontSize: number;
    colorHex: string;
    marginMm: number;
    startNumber: number;
    skipFirstPage: boolean;
    pageRange?: string;
  }): Promise<OperationResult> {
    return postJson('/api/organize/header-footer', payload);
  },

  /** 获取单页可编辑文本块与图片外接框 */
  getEditableBlocks(
    docId: string,
    pageNumber: number,
  ): Promise<{ page: number; skipped: number; textBlocks: EditableTextBlock[]; paragraphs: EditableParagraph[]; imageBlocks: EditableImageBlock[] }> {
    return requestJson(`/api/wysiwyg/${docId}/page/${pageNumber}/blocks`);
  },

  /** 批量保存所见即所得页面编辑、点击填字与手写签名 */
  applyWysiwygEdits(payload: {
    docId: string;
    textEdits: Array<{
      page: number;
      originalRect: [number, number, number, number];
      originalRects?: [number, number, number, number][];
      firstIndent?: number;
      newText: string;
      fontSize: number;
      colorHex: string;
      fontKey: string;
    }>;
    addedTexts: Array<{
      page: number;
      rect: [number, number, number, number];
      text: string;
      fontSize: number;
      colorHex: string;
      fontKey: string;
    }>;
    addedImages: Array<{
      page: number;
      rect: [number, number, number, number];
      imageDataUrl?: string;
      sourceRect?: [number, number, number, number];
      rotation?: number;
      stretch?: boolean;
      opacity: number;
    }>;
    deletedImages: Array<{
      page: number;
      rect: [number, number, number, number];
    }>;
  }): Promise<OperationResult> {
    return postJson('/api/wysiwyg/apply', payload);
  },

  /** 永久物理密文涂黑（支持手动框选 + 关键词 + 内置手机号/身份证/邮箱模板） */
  applyVisualRedactions(payload: {
    docId: string;
    boxes: Array<{ page: number; rect: [number, number, number, number]; overlayText: string }>;
    keywords: string[];
    presets: Array<'cn_phone' | 'cn_idcard' | 'email' | 'bank_card'>;
    fillColorHex: string;
    redactImagePixels: boolean;
  }): Promise<OperationResult> {
    return postJson('/api/wysiwyg/redact', payload);
  },

  /** 多张图片合成为高清 PDF */
  imagesToPdf(formData: FormData): Promise<OperationResult> {
    return requestJson('/api/pro/images-to-pdf', { method: 'POST', body: formData });
  },

  /** PDF 逐页导出高清 PNG/JPG 图片包 */
  pdfToImages(payload: {
    docId: string;
    imageFormat: 'png' | 'jpg';
    dpi: number;
    pageRange?: string;
  }): Promise<OperationResult> {
    return postJson('/api/pro/pdf-to-images', payload);
  },

  /** 自动提取 PDF 表格导出 Excel (.xlsx) 或 CSV */
  extractTables(payload: {
    docId: string;
    outputFormat: 'xlsx' | 'csv';
    pageRange?: string;
  }): Promise<OperationResult<{ tableCount?: number }>> {
    return postJson('/api/pro/extract-tables', payload);
  },

  /** 逐页对比两份 PDF 视觉与文本差异 */
  comparePdfs(payload: {
    leftDocId: string;
    rightDocId: string;
    dpi: number;
  }): Promise<OperationResult<{ changedPages?: number; pages?: PageCompareItem[] }>> {
    return postJson('/api/pro/compare', payload);
  },

  /** 获取 PDF 文档属性 */
  getProperties(docId: string): Promise<DocumentProperties> {
    return requestJson<DocumentProperties>(`/api/pro/properties/${docId}`);
  },

  /** 更新 PDF 文档属性 */
  updateProperties(payload: {
    docId: string;
    title: string;
    author: string;
    subject: string;
    keywords: string;
  }): Promise<OperationResult> {
    return postJson('/api/pro/properties', payload);
  },

  /** 解密受密码保护的 PDF */
  decryptPdf(formData: FormData): Promise<OperationResult> {
    return requestJson('/api/pro/decrypt', { method: 'POST', body: formData });
  },
};
