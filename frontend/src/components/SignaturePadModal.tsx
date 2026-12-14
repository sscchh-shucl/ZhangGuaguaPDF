/**
 * Acrobat 风格手写电子签名板弹窗组件：
 * 支持鼠标手绘流畅笔迹、输入姓名生成楷体签字、上传签名图片，并本地保存签名库以便重复调用。
 */

import { useEffect, useRef, useState } from 'react';
import { Eraser, PenTool, Trash2, X } from 'lucide-react';

const SAVED_SIGNATURES_KEY = 'pdf_studio_saved_signatures_v1';

interface SignaturePadModalProps {
  open: boolean;
  onClose: () => void;
  onSelectSignature: (dataUrl: string) => void;
}

export function SignaturePadModal({
  open,
  onClose,
  onSelectSignature,
}: SignaturePadModalProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [tab, setTab] = useState<'draw' | 'type' | 'saved'>('draw');
  const [inkColor, setInkColor] = useState('#0F172A');
  const [lineWidth, setLineWidth] = useState(3.2);
  const [isDrawing, setIsDrawing] = useState(false);
  const [typedName, setTypedName] = useState('');
  const [savedList, setSavedList] = useState<string[]>([]);

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SAVED_SIGNATURES_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        if (Array.isArray(parsed)) {
          setSavedList(parsed.filter((s): s is string => typeof s === 'string'));
        }
      }
    } catch {
      setSavedList([]);
    }
  }, [open]);

  if (!open) return null;

  const persistSignature = (dataUrl: string) => {
    const next = [dataUrl, ...savedList.filter((item) => item !== dataUrl)].slice(0, 8);
    setSavedList(next);
    try {
      localStorage.setItem(SAVED_SIGNATURES_KEY, JSON.stringify(next));
    } catch {
      // 忽略本地存储空间不足
    }
  };

  const getCanvasPoint = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pt.x, pt.y);
    setIsDrawing(true);
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!isDrawing) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pt = getCanvasPoint(e);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
  };

  const handleMouseUp = () => {
    setIsDrawing(false);
  };

  const clearCanvas = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx?.clearRect(0, 0, canvas.width, canvas.height);
  };

  const trimTransparentCanvas = (source: HTMLCanvasElement): string => {
    const ctx = source.getContext('2d');
    if (!ctx) return source.toDataURL('image/png');
    const { width, height } = source;
    const imgData = ctx.getImageData(0, 0, width, height).data;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alpha = imgData[(y * width + x) * 4 + 3];
        if (alpha > 10) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX <= minX || maxY <= minY) return '';
    const pad = 12;
    const sx = Math.max(0, minX - pad);
    const sy = Math.max(0, minY - pad);
    const sw = Math.min(width - sx, maxX - minX + pad * 2);
    const sh = Math.min(height - sy, maxY - minY + pad * 2);
    const out = document.createElement('canvas');
    out.width = sw;
    out.height = sh;
    out.getContext('2d')?.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
    return out.toDataURL('image/png');
  };

  const handleConfirmDraw = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dataUrl = trimTransparentCanvas(canvas);
    if (!dataUrl) return;
    persistSignature(dataUrl);
    onSelectSignature(dataUrl);
    onClose();
  };

  const handleConfirmTyped = () => {
    const name = typedName.trim();
    if (!name) return;
    const canvas = document.createElement('canvas');
    canvas.width = 520;
    canvas.height = 180;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.font = 'italic 68px KaiTi, STKaiti, FangSong, serif';
    ctx.fillStyle = inkColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(name, canvas.width / 2, canvas.height / 2);
    const dataUrl = trimTransparentCanvas(canvas);
    if (!dataUrl) return;
    persistSignature(dataUrl);
    onSelectSignature(dataUrl);
    onClose();
  };

  const deleteSaved = (idx: number) => {
    const next = savedList.filter((_, i) => i !== idx);
    setSavedList(next);
    try {
      localStorage.setItem(SAVED_SIGNATURES_KEY, JSON.stringify(next));
    } catch {
      // 忽略异常
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <PenTool size={17} color="#2563eb" />
            <strong>创建或选择手写电子签名</strong>
          </div>
          <button type="button" className="icon-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="subtabs" style={{ marginBottom: 12 }}>
          <button type="button" className={`subtab ${tab === 'draw' ? 'active' : ''}`} onClick={() => setTab('draw')}>
            手绘签名
          </button>
          <button type="button" className={`subtab ${tab === 'type' ? 'active' : ''}`} onClick={() => setTab('type')}>
            输入楷体签名
          </button>
          <button type="button" className={`subtab ${tab === 'saved' ? 'active' : ''}`} onClick={() => setTab('saved')}>
            已保存签名（{savedList.length}）
          </button>
        </div>

        {(tab === 'draw' || tab === 'type') && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 10 }}>
            <span style={{ fontSize: 12.5, color: '#475569' }}>签字颜色：</span>
            {['#0F172A', '#1D4ED8', '#DC2626'].map((c) => (
              <button
                key={c}
                type="button"
                className={`swatch-dot ${inkColor === c ? 'selected' : ''}`}
                style={{ backgroundColor: c }}
                onClick={() => setInkColor(c)}
              />
            ))}
            {tab === 'draw' && (
              <>
                <span style={{ fontSize: 12.5, color: '#475569', marginLeft: 8 }}>笔锋：</span>
                <input
                  type="range"
                  min={1.5}
                  max={6}
                  step={0.5}
                  value={lineWidth}
                  onChange={(e) => setLineWidth(Number(e.target.value))}
                />
              </>
            )}
          </div>
        )}

        {tab === 'draw' && (
          <div>
            <canvas
              ref={canvasRef}
              width={640}
              height={220}
              className="signature-canvas"
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
            />
            <div className="actions-row" style={{ justifyContent: 'space-between' }}>
              <button type="button" className="btn btn-sm" onClick={clearCanvas}>
                <Eraser size={14} />
                清除重写
              </button>
              <button type="button" className="btn btn-primary" onClick={handleConfirmDraw}>
                保存并放置到 PDF 页面
              </button>
            </div>
          </div>
        )}

        {tab === 'type' && (
          <div>
            <input
              className="input"
              placeholder="输入你的中文或英文姓名，例如：张三"
              value={typedName}
              onChange={(e) => setTypedName(e.target.value)}
              style={{ fontSize: 16, padding: '10px 12px' }}
            />
            <div
              className="signature-type-preview"
              style={{ color: inkColor }}
            >
              {typedName.trim() || '签名样式预览'}
            </div>
            <div className="actions-row" style={{ justifyContent: 'flex-end' }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!typedName.trim()}
                onClick={handleConfirmTyped}
              >
                生成签名并放置到页面
              </button>
            </div>
          </div>
        )}

        {tab === 'saved' && (
          <div>
            {savedList.length === 0 ? (
              <div className="banner banner-info">尚未保存过手写签名，请先切换到「手绘签名」或「输入楷体签名」创建。</div>
            ) : (
              <div className="saved-sig-grid">
                {savedList.map((sigUrl, idx) => (
                  <div className="saved-sig-card" key={idx}>
                    <img
                      src={sigUrl}
                      alt={`已保存签名 ${idx + 1}`}
                      onClick={() => {
                        onSelectSignature(sigUrl);
                        onClose();
                      }}
                    />
                    <button
                      type="button"
                      className="icon-btn"
                      title="删除此签名"
                      onClick={() => deleteSaved(idx)}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
