import React, { useEffect, useRef, useState } from 'react';
import { PDFDocument } from 'pdf-lib';
import { Check, Copy, Crop, Download, FilePlus2, RotateCcw, X } from 'lucide-react';
import { saveBlobWithPicker } from '../utils/fileHelpers';

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface ScreenshotModalProps {
  imageDataUrl: string;
  initialWidth: number;
  initialHeight: number;
  onClose: () => void;
  onAddToBatch: (file: File) => void;
  onNotify: (msg: string) => void;
}

export const ScreenshotModal: React.FC<ScreenshotModalProps> = ({
  imageDataUrl,
  initialWidth,
  initialHeight,
  onClose,
  onAddToBatch,
  onNotify,
}) => {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const [currentDataUrl, setCurrentDataUrl] = useState(imageDataUrl);
  const [currentWidth, setCurrentWidth] = useState(initialWidth);
  const [currentHeight, setCurrentHeight] = useState(initialHeight);
  const [isCroppedApplied, setIsCroppedApplied] = useState(false);

  const [cropMode, setCropMode] = useState(false);
  const [cropRect, setCropRect] = useState<CropRect | null>(null); // normalized 0..1
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setCurrentDataUrl(imageDataUrl);
    setCurrentWidth(initialWidth);
    setCurrentHeight(initialHeight);
    setIsCroppedApplied(false);
    setCropRect(null);
    setCropMode(false);
  }, [imageDataUrl, initialHeight, initialWidth]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const getRelativePoint = (clientX: number, clientY: number) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const renderCroppedCanvas = async (): Promise<HTMLCanvasElement> => {
    const img = imgRef.current;
    if (!img) throw new Error('Imagen no cargada.');

    const sx = cropRect ? Math.round(cropRect.x * img.naturalWidth) : 0;
    const sy = cropRect ? Math.round(cropRect.y * img.naturalHeight) : 0;
    const sw = cropRect ? Math.max(10, Math.round(cropRect.w * img.naturalWidth)) : img.naturalWidth;
    const sh = cropRect ? Math.max(10, Math.round(cropRect.h * img.naturalHeight)) : img.naturalHeight;

    const canvas = document.createElement('canvas');
    canvas.width = sw;
    canvas.height = sh;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    }
    return canvas;
  };

  const handleApplyCrop = async () => {
    if (!cropRect || cropRect.w < 0.02 || cropRect.h < 0.02) return;
    try {
      setBusy(true);
      const canvas = await renderCroppedCanvas();
      const nextUrl = canvas.toDataURL('image/png');
      setCurrentDataUrl(nextUrl);
      setCurrentWidth(canvas.width);
      setCurrentHeight(canvas.height);
      setIsCroppedApplied(true);
      setCropRect(null);
      setCropMode(false);
      onNotify(`Recorte aplicado (${canvas.width} × ${canvas.height} px).`);
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    setCurrentDataUrl(imageDataUrl);
    setCurrentWidth(initialWidth);
    setCurrentHeight(initialHeight);
    setIsCroppedApplied(false);
    setCropRect(null);
    setCropMode(false);
  };

  const toPngBlob = async (): Promise<Blob> => {
    const canvas = await renderCroppedCanvas();
    return new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Error generando PNG'))), 'image/png'),
    );
  };

  const handleCopy = async () => {
    try {
      setBusy(true);
      const blob = await toPngBlob();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopied(true);
      onNotify('Captura copiada al portapapeles.');
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('El navegador bloqueó el portapapeles. Probá guardando como PNG.');
    } finally {
      setBusy(false);
    }
  };

  const handleSave = async (format: 'png' | 'jpg' | 'pdf') => {
    try {
      setBusy(true);
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const canvas = await renderCroppedCanvas();

      if (format === 'png') {
        const blob = await new Promise<Blob>((res, rej) =>
          canvas.toBlob((b) => (b ? res(b) : rej(new Error('Error PNG'))), 'image/png'),
        );
        await saveBlobWithPicker(blob, `Captura_${stamp}.png`);
        onNotify(`Captura guardada (Captura_${stamp}.png).`);
      } else if (format === 'jpg') {
        const jpgCanvas = document.createElement('canvas');
        jpgCanvas.width = canvas.width;
        jpgCanvas.height = canvas.height;
        const ctx = jpgCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, jpgCanvas.width, jpgCanvas.height);
          ctx.drawImage(canvas, 0, 0);
        }
        const blob = await new Promise<Blob>((res, rej) =>
          jpgCanvas.toBlob((b) => (b ? res(b) : rej(new Error('Error JPG'))), 'image/jpeg', 0.92),
        );
        await saveBlobWithPicker(blob, `Captura_${stamp}.jpg`);
        onNotify(`Captura guardada (Captura_${stamp}.jpg).`);
      } else {
        const jpgBlob = await new Promise<Blob>((res, rej) =>
          canvas.toBlob((b) => (b ? res(b) : rej(new Error('Error PDF'))), 'image/jpeg', 0.92),
        );
        const pdfDoc = await PDFDocument.create();
        const embedded = await pdfDoc.embedJpg(await jpgBlob.arrayBuffer());
        const page = pdfDoc.addPage([canvas.width, canvas.height]);
        page.drawImage(embedded, { x: 0, y: 0, width: canvas.width, height: canvas.height });
        const pdfBytes = await pdfDoc.save({ useObjectStreams: true });
        await saveBlobWithPicker(
          new Blob([new Uint8Array(pdfBytes)], { type: 'application/pdf' }),
          `Captura_${stamp}.pdf`,
        );
        onNotify(`Captura guardada (Captura_${stamp}.pdf).`);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleAddToBatch = async () => {
    try {
      setBusy(true);
      const blob = await toPngBlob();
      const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
      const file = new File([blob], `Captura_${stamp}.png`, { type: 'image/png' });
      onAddToBatch(file);
      onNotify('Captura agregada al lote en mesa.');
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const hasPendingSelection = Boolean(cropRect && cropRect.w >= 0.02 && cropRect.h >= 0.02);
  const activeDims = hasPendingSelection && cropRect
    ? `${Math.round(cropRect.w * currentWidth)} × ${Math.round(cropRect.h * currentHeight)} px`
    : `${currentWidth} × ${currentHeight} px`;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <h3 className="text-sm font-bold text-white font-display whitespace-nowrap">
              Vista previa de captura
            </h3>
            <span className="text-xs font-mono text-emerald-400 tabular-nums whitespace-nowrap">
              {activeDims}
            </span>
            <span className="text-[11px] text-slate-400 truncate hidden md:inline">
              {hasPendingSelection
                ? 'Tocá "Aplicar recorte" para fijar la selección'
                : cropMode
                  ? 'Arrastrá sobre la imagen para marcar el área'
                  : isCroppedApplied
                    ? 'Recorte aplicado listo para guardar o sumar al lote'
                    : 'Activá el recorte para seleccionar un área, o guardá completa'}
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={busy}
              onClick={() => setCropMode((v) => !v)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                cropMode
                  ? 'bg-emerald-600/25 border-emerald-500 text-emerald-200'
                  : 'bg-slate-800 border-slate-700 text-slate-200 hover:text-white'
              }`}
            >
              <Crop className="w-3.5 h-3.5" />
              <span>Activar recorte</span>
            </button>

            <button
              type="button"
              disabled={busy || !hasPendingSelection}
              onClick={handleApplyCrop}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Aplicar recorte</span>
            </button>

            {(hasPendingSelection || isCroppedApplied) && (
              <button
                type="button"
                disabled={busy}
                onClick={handleReset}
                className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-800 border border-slate-700 text-slate-300 hover:text-white cursor-pointer flex items-center gap-1 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Restablecer</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              title="Cerrar"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Canvas Preview & Interactive Crop */}
        <div className="flex-1 min-h-0 overflow-auto p-5 checkerboard flex items-center justify-center">
          <div
            ref={overlayRef}
            onMouseDown={(e) => {
              if (!cropMode) return;
              const pt = getRelativePoint(e.clientX, e.clientY);
              setDragOrigin(pt);
              setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
            }}
            onMouseMove={(e) => {
              if (!cropMode || !dragOrigin) return;
              const pt = getRelativePoint(e.clientX, e.clientY);
              setCropRect({
                x: Math.min(dragOrigin.x, pt.x),
                y: Math.min(dragOrigin.y, pt.y),
                w: Math.abs(pt.x - dragOrigin.x),
                h: Math.abs(pt.y - dragOrigin.y),
              });
            }}
            onMouseUp={() => {
              if (dragOrigin) {
                setDragOrigin(null);
                if (cropRect && (cropRect.w < 0.02 || cropRect.h < 0.02)) {
                  setCropRect(null);
                }
              }
            }}
            className={`relative inline-block max-w-full max-h-full select-none ${
              cropMode ? 'cursor-crosshair' : ''
            }`}
          >
            <img
              ref={imgRef}
              src={currentDataUrl}
              alt="Captura de pantalla"
              draggable={false}
              className="max-h-[58vh] w-auto object-contain rounded-lg border border-slate-700 shadow-lg block"
            />
            {cropRect && cropRect.w > 0 && cropRect.h > 0 && (
              <div
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.w * 100}%`,
                  height: `${cropRect.h * 100}%`,
                }}
                className="absolute border-2 border-emerald-400 bg-emerald-400/15 shadow-[0_0_0_9999px_rgba(2,6,23,0.55)] pointer-events-none"
              />
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900/95 flex flex-wrap items-center justify-between gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={handleCopy}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer flex items-center gap-2 transition"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-emerald-400" />}
            <span>{copied ? 'Copiado' : 'Copiar imagen'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSave('png')}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-sky-300 border border-slate-700 cursor-pointer flex items-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PNG</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSave('jpg')}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 cursor-pointer flex items-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>JPG</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => handleSave('pdf')}
              className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-rose-300 border border-slate-700 cursor-pointer flex items-center gap-1.5 transition"
            >
              <Download className="w-3.5 h-3.5" />
              <span>PDF</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleAddToBatch}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer flex items-center gap-1.5 transition shadow-lg shadow-emerald-950/50"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              <span>Sumar al Lote</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
