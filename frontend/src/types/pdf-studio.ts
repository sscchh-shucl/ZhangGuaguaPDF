/**
 * PDF Studio Pro v2.0 全局 TypeScript 数据类型定义（仿 Acrobat Pro 桌面架构）
 */

export type RibbonTabKey =
  | 'home'
  | 'annotate'
  | 'edit'
  | 'organize'
  | 'sign'
  | 'convert'
  | 'protect';

export type CanvasMode = 'read' | 'annotate' | 'edit' | 'fill_sign' | 'redact';

export type DrawerToolKey =
  | null
  | 'ocr'
  | 'word_excel'
  | 'images_convert'
  | 'compare'
  | 'office_seal'
  | 'watermark'
  | 'bookmarks'
  | 'forms'
  | 'header_footer'
  | 'redact_rules'
  | 'security'
  | 'page_polish'
  | 'stirling';

export interface FontOption {
  key: string;
  label: string;
  fileName: string;
}

export interface HealthInfo {
  status: string;
  appName: string;
  version: string;
  availableFonts: FontOption[];
  ocrEngineReady: boolean;
}

export interface DocumentInfo {
  id: string;
  filename: string;
  mediaType: string;
  sizeBytes: number;
  pageCount: number;
  isPdf: boolean;
  isOutput: boolean;
  sourceDocId?: string | null;
  operation: string;
  summary: string;
  createdAt: string;
  downloadUrl: string;
  metadata: Record<string, unknown>;
}

export interface OperationResult<TExtra = Record<string, unknown>> {
  success: boolean;
  message: string;
  document?: DocumentInfo | null;
  extra: TExtra;
}

export interface BookmarkItem {
  level: number;
  title: string;
  page: number;
}

export interface FormFieldItem {
  name: string;
  label: string;
  fieldType: 'text' | 'checkbox';
  page: number;
  rect: [number, number, number, number];
  value: string | boolean;
}

export interface EmbeddedImageItem {
  xref: number;
  page: number;
  width: number;
  height: number;
  ext: string;
  sizeBytes: number;
  thumbnailDataUrl: string;
}

export interface StirlingStatus {
  msiInstallerFound: boolean;
  msiInstallerPath?: string | null;
  desktopAppInstalled: boolean;
  desktopAppPath?: string | null;
  serviceUrl: string;
  serviceReachable: boolean;
  serviceVersion?: string | null;
  detail: string;
}

export interface StampPickPoint {
  page: number;
  xRatio: number;
  yRatio: number;
}

export interface PageDimension {
  page: number;
  width: number;
  height: number;
  rotation: number;
}

export interface ReaderDocumentMeta {
  docId: string;
  filename: string;
  pageCount: number;
  pages: PageDimension[];
  bookmarks: BookmarkItem[];
}

export interface TextLayerItem {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ReaderSearchMatch {
  id: string;
  page: number;
  snippet: string;
  rect: [number, number, number, number];
}

export type AnnotationToolType =
  | 'select'
  | 'highlight'
  | 'underline'
  | 'rect'
  | 'arrow'
  | 'ink'
  | 'text';

export interface DraftAnnotation {
  id: string;
  type: Exclude<AnnotationToolType, 'select'>;
  page: number;
  colorHex: string;
  opacity: number;
  strokeWidth: number;
  rect?: [number, number, number, number];
  points?: Array<[number, number]>;
  text?: string;
  fontSize?: number;
}

export interface EditableTextBlock {
  fontKey: string;
  baseline: number;
  bold: boolean;
  italic: boolean;
  id: string;
  page: number;
  text: string;
  fontSize: number;
  colorHex: string;
  rect: [number, number, number, number];
}

export interface EditableParagraph extends EditableTextBlock {
  originalRects: [number, number, number, number][];
  sourceIds: string[];
  sourceStarts: number[];
  firstIndent: number;
  lineHeight: number;
}

export interface EditableImageBlock {
  id: string;
  page: number;
  xref: number;
  rect: [number, number, number, number];
}


export interface PendingAddedText {
  id: string;
  page: number;
  rect: [number, number, number, number];
  text: string;
  fontSize: number;
  colorHex: string;
  fontKey: string;
}

export interface PendingAddedImage {
  id: string;
  page: number;
  rect: [number, number, number, number];
  imageDataUrl: string;
  opacity: number;
}


export interface PendingRedactionBox {
  id: string;
  page: number;
  rect: [number, number, number, number];
  overlayText: string;
}

export interface PageCompareItem {
  page: number;
  isChanged: boolean;
  diffPercent: number;
  textDiffLines: string[];
  diffImageDataUrl: string;
}

export interface DocumentProperties {
  docId: string;
  filename: string;
  pageCount: number;
  sizeBytes: number;
  pageWidthMm: number;
  pageHeightMm: number;
  title: string;
  author: string;
  subject: string;
  keywords: string;
  creator: string;
  producer: string;
}
