import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  CheckCheck,
  CloudUpload,
  FileCode2,
  FileImage,
  FileSpreadsheet,
  FileText,
  FileType,
  Film,
  Image as ImageIcon,
  Link2,
  Loader2,
  Music,
  Presentation,
  Video,
  X,
} from 'lucide-react';
import type { RemoteMediaInfo, TargetDefinition, TargetId } from '../types/converter';
import { extractHttpUrlFromText, formatTimer } from '../utils/fileHelpers';

interface RadialWorkspaceProps {
  loadedFiles: File[];
  remoteMedia: RemoteMediaInfo | null;
  compatibleTargets: TargetDefinition[];
  isConverting: boolean;
  isInspectingUrl: boolean;
  onTriggerFilePicker: () => void;
  onDropFiles: (files: FileList, autoTargetId?: TargetId) => void;
  onSubmitUrl: (url: string, autoTargetId?: TargetId) => void;
  onClearRemoteMedia: () => void;
  onSelectTarget: (targetId: TargetId) => void;
}

function getTargetIcon(id: TargetId) {
  switch (id) {
    case 'pdf':
      return FileType;
    case 'jpg':
      return FileImage;
    case 'png':
    case 'webp':
      return ImageIcon;
    case 'txt':
    case 'doc':
      return FileText;
    case 'xls':
      return FileSpreadsheet;
    case 'ppt':
      return Presentation;
    case 'html':
      return FileCode2;
    case 'mp4':
    case 'avi':
      return Video;
    case 'flv':
    case 'gif':
      return Film;
    case 'mp3':
      return Music;
    case 'zip_pack':
      return Archive;
    default:
      return FileText;
  }
}

export const RadialWorkspace: React.FC<RadialWorkspaceProps> = ({
  loadedFiles,
  remoteMedia,
  compatibleTargets,
  isConverting,
  isInspectingUrl,
  onTriggerFilePicker,
  onDropFiles,
  onSubmitUrl,
  onClearRemoteMedia,
  onSelectTarget,
}) => {
  const areaRef = useRef<HTMLDivElement | null>(null);
  const wheelRef = useRef<HTMLDivElement | null>(null);

  const [wheelSize, setWheelSize] = useState(460);
  const [rotationOffset, setRotationOffset] = useState(0);
  const [isDraggingCore, setIsDraggingCore] = useState(false);
  const [hoveredTargetId, setHoveredTargetId] = useState<TargetId | null>(null);
  const [urlInput, setUrlInput] = useState('');

  const dragStateRef = useRef({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    startAngle: 0,
    initialOffset: 0,
  });

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const minDim = Math.min(rect.width, rect.height);
      const next = Math.max(320, Math.min(490, Math.floor(minDim - 24)));
      setWheelSize(next);
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const getPointerAngle = (clientX: number, clientY: number) => {
    const rect = wheelRef.current?.getBoundingClientRect();
    if (!rect) return 0;
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    return Math.atan2(clientY - cy, clientX - cx);
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!dragStateRef.current.active) return;
      const dist = Math.hypot(
        e.clientX - dragStateRef.current.startX,
        e.clientY - dragStateRef.current.startY,
      );
      if (dist > 8) {
        dragStateRef.current.moved = true;
        const currentAngle = getPointerAngle(e.clientX, e.clientY);
        const delta = currentAngle - dragStateRef.current.startAngle;
        setRotationOffset(dragStateRef.current.initialOffset + delta);
      }
    };

    const handleMouseUp = () => {
      if (dragStateRef.current.active) {
        dragStateRef.current.active = false;
        setTimeout(() => {
          dragStateRef.current.moved = false;
        }, 50);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.removeEventListener('mouseup', handleMouseUp);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, []);

  const handleWheel = (e: React.WheelEvent) => {
    setRotationOffset((prev) => prev + e.deltaY * 0.0025);
  };

  const extractDroppedUrl = (dt: DataTransfer): string | null => {
    const uriList = dt.getData('text/uri-list');
    const plain = dt.getData('text/plain');
    return extractHttpUrlFromText(uriList || plain || '');
  };

  const center = wheelSize / 2;
  const radius = Math.round(wheelSize * 0.39);
  const coreDiameter = Math.round(wheelSize * 0.37);
  const petalDiameter =
    compatibleTargets.length > 12 ? Math.round(wheelSize * 0.155) : Math.round(wheelSize * 0.17);

  const positionedTargets = useMemo(() => {
    const total = Math.max(1, compatibleTargets.length);
    return compatibleTargets.map((target, idx) => {
      const angle = (idx / total) * (2 * Math.PI) - Math.PI / 2 + rotationOffset;
      return {
        target,
        x: center + radius * Math.cos(angle),
        y: center + radius * Math.sin(angle),
      };
    });
  }, [compatibleTargets, center, radius, rotationOffset]);

  const hasLoadedItem = loadedFiles.length > 0 || Boolean(remoteMedia);

  const handleUrlSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const valid = extractHttpUrlFromText(urlInput);
    if (!valid) return;
    onSubmitUrl(valid);
    setUrlInput('');
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
      {/* Radial Wheel Stage */}
      <div
        ref={areaRef}
        onWheel={handleWheel}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDraggingCore(true);
        }}
        onDragLeave={() => setIsDraggingCore(false)}
        onDrop={(e) => {
          e.preventDefault();
          setIsDraggingCore(false);
          if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            onDropFiles(e.dataTransfer.files);
            return;
          }
          const droppedUrl = extractDroppedUrl(e.dataTransfer);
          if (droppedUrl) {
            onSubmitUrl(droppedUrl);
          }
        }}
        className="flex-1 flex items-center justify-center min-h-0 relative overflow-hidden p-2"
      >
        <div
          ref={wheelRef}
          style={{ width: wheelSize, height: wheelSize }}
          className="relative shrink-0 select-none"
        >
          {/* Concentric dashed orbit tracks */}
          <div
            style={{ width: radius * 2, height: radius * 2 }}
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-dashed border-slate-700/80 pointer-events-none"
          />
          <div
            style={{ width: Math.round(wheelSize * 0.56), height: Math.round(wheelSize * 0.56) }}
            className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-emerald-500/20 pointer-events-none"
          />

          {/* Strictly compatible petals */}
          {positionedTargets.map(({ target, x, y }) => {
            const Icon = getTargetIcon(target.id);
            const isDropHovered = hoveredTargetId === target.id;
            return (
              <button
                key={target.id}
                type="button"
                disabled={isConverting || isInspectingUrl}
                style={{
                  left: x,
                  top: y,
                  width: petalDiameter,
                  height: petalDiameter,
                }}
                title={
                  !hasLoadedItem
                    ? `${target.label} — ${target.description}`
                    : `Convertir / descargar ${target.label}`
                }
                onMouseDown={(e) => {
                  if (e.button !== 0) return;
                  e.stopPropagation();
                  dragStateRef.current = {
                    active: true,
                    moved: false,
                    startX: e.clientX,
                    startY: e.clientY,
                    startAngle: getPointerAngle(e.clientX, e.clientY),
                    initialOffset: rotationOffset,
                  };
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (dragStateRef.current.moved) return;
                  if (!hasLoadedItem) {
                    onTriggerFilePicker();
                  } else {
                    onSelectTarget(target.id);
                  }
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setHoveredTargetId(target.id);
                }}
                onDragLeave={() => setHoveredTargetId(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setHoveredTargetId(null);
                  setIsDraggingCore(false);
                  if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                    onDropFiles(e.dataTransfer.files, target.id);
                    return;
                  }
                  const droppedUrl = extractDroppedUrl(e.dataTransfer);
                  if (droppedUrl) {
                    onSubmitUrl(droppedUrl, target.id);
                    return;
                  }
                  if (hasLoadedItem) {
                    onSelectTarget(target.id);
                  }
                }}
                className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full bg-slate-900/95 border-2 shadow-xl flex flex-col items-center justify-center p-1.5 transition-transform cursor-pointer group z-20 ${
                  isDropHovered
                    ? 'scale-115 border-emerald-400 bg-slate-800'
                    : `border-slate-700 ${target.borderHoverClass} hover:scale-110 active:scale-95`
                } ${isConverting || isInspectingUrl ? 'opacity-60 cursor-wait' : ''}`}
              >
                <Icon
                  className={`w-5 h-5 mb-1 transition-transform group-hover:scale-110 pointer-events-none ${target.accentClass}`}
                />
                <span className="text-[11px] font-bold text-slate-100 leading-tight text-center pointer-events-none">
                  {target.label}
                </span>
              </button>
            );
          })}

          {/* Central Drop Core */}
          <div
            role="button"
            tabIndex={0}
            onClick={(e) => {
              e.stopPropagation();
              if (!remoteMedia) {
                onTriggerFilePicker();
              }
            }}
            onKeyDown={(e) => {
              if ((e.key === 'Enter' || e.key === ' ') && !remoteMedia) {
                onTriggerFilePicker();
              }
            }}
            style={{ width: coreDiameter, height: coreDiameter }}
            className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 z-10 rounded-full border-2 border-dashed shadow-2xl flex flex-col items-center justify-center text-center p-3.5 cursor-pointer transition-all group overflow-hidden ${
              isDraggingCore
                ? 'border-emerald-400 bg-slate-800/95 scale-105'
                : hasLoadedItem
                  ? 'border-emerald-500/60 bg-slate-900/95 hover:border-emerald-400'
                  : 'border-slate-600 bg-slate-900/95 hover:border-emerald-400'
            }`}
          >
            {isInspectingUrl ? (
              <>
                <Loader2 className="w-7 h-7 text-emerald-400 animate-spin mb-2" />
                <h2 className="text-xs font-bold text-white font-display">Analizando enlace...</h2>
                <p className="text-[10px] text-slate-400 mt-1">Buscando video y audio</p>
              </>
            ) : remoteMedia && loadedFiles.length === 0 ? (
              <div className="w-full h-full flex flex-col items-center justify-center relative px-1">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onClearRemoteMedia();
                  }}
                  title="Quitar enlace"
                  className="absolute top-1 right-1 p-1 rounded-full bg-slate-800/90 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
                {remoteMedia.thumbnail ? (
                  <img
                    src={remoteMedia.thumbnail}
                    alt={remoteMedia.title}
                    className="w-16 h-10 object-cover rounded-lg border border-slate-700 mb-1.5"
                  />
                ) : (
                  <div className="w-10 h-10 rounded-xl bg-emerald-500/20 text-emerald-300 border border-emerald-400/40 flex items-center justify-center mb-1.5">
                    <Link2 className="w-4 h-4" />
                  </div>
                )}
                <p
                  className="text-[11px] font-bold text-white leading-tight line-clamp-2 max-w-[138px]"
                  title={remoteMedia.title}
                >
                  {remoteMedia.title}
                </p>
                <span className="text-[10px] text-emerald-400 font-mono mt-1">
                  {remoteMedia.extractor}
                  {remoteMedia.durationSeconds
                    ? ` · ${formatTimer(remoteMedia.durationSeconds)}`
                    : ''}
                </span>
              </div>
            ) : (
              <>
                <div
                  className={`w-11 h-11 rounded-2xl flex items-center justify-center mb-2 border transition-transform group-hover:scale-105 ${
                    loadedFiles.length > 0
                      ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/50'
                      : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                  }`}
                >
                  {loadedFiles.length > 0 ? (
                    <CheckCheck className="w-5 h-5" />
                  ) : (
                    <CloudUpload className="w-5 h-5" />
                  )}
                </div>
                <h2 className="text-xs sm:text-sm font-bold text-white leading-snug font-display">
                  {loadedFiles.length > 0
                    ? `${loadedFiles.length} archivo${loadedFiles.length === 1 ? '' : 's'} listo${loadedFiles.length === 1 ? '' : 's'}`
                    : 'Suelta archivos o link'}
                </h2>
                <p className="text-[11px] text-slate-400 mt-1 leading-tight max-w-[140px]">
                  {loadedFiles.length > 0
                    ? 'Elegí un pétalo de salida'
                    : 'Clic, arrastrá o Ctrl+V'}
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Bottom URL Paste Bar or Direct Download Bar */}
      <div className="px-4 pb-3 pt-1 flex flex-col items-center justify-center gap-2 shrink-0 z-20">
        {remoteMedia && loadedFiles.length === 0 && (
          <div className="w-full max-w-xl bg-slate-900/95 border border-emerald-500/40 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 shadow-xl">
            <span className="text-[11px] font-semibold text-emerald-300">
              Descarga directa sin convertir:
            </span>
            <div className="flex flex-wrap items-center gap-1.5">
              {remoteMedia.kind === 'pdf' || remoteMedia.kind === 'file' ? (
                <button
                  type="button"
                  disabled={isConverting}
                  onClick={() => onSelectTarget('pdf')}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white cursor-pointer"
                >
                  Descargar {(remoteMedia.fileExt || 'PDF').toUpperCase()}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={isConverting}
                    onClick={() => onSelectTarget('mp4')}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-white cursor-pointer flex items-center gap-1"
                  >
                    <Video className="w-3.5 h-3.5" />
                    <span>Descargar MP4</span>
                  </button>
                  <button
                    type="button"
                    disabled={isConverting}
                    onClick={() => onSelectTarget('mp3')}
                    className="px-3 py-1.5 rounded-lg text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer flex items-center gap-1"
                  >
                    <Music className="w-3.5 h-3.5" />
                    <span>Descargar MP3</span>
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        <form
          onSubmit={handleUrlSubmit}
          className="w-full max-w-xl bg-slate-900/95 border border-slate-800 rounded-xl p-1.5 flex items-center gap-2 shadow-xl"
        >
          <div className="pl-2 text-emerald-400 shrink-0">
            <Link2 className="w-4 h-4" />
          </div>
          <input
            type="url"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="Pegá un enlace de YouTube, Instagram, Facebook, SCBA o PDF..."
            className="flex-1 bg-transparent text-xs text-slate-100 placeholder-slate-500 focus:outline-none select-text min-w-0"
          />
          <button
            type="submit"
            disabled={!extractHttpUrlFromText(urlInput) || isInspectingUrl || isConverting}
            className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white transition cursor-pointer whitespace-nowrap shrink-0"
          >
            {isInspectingUrl ? 'Cargando...' : 'Cargar enlace'}
          </button>
        </form>
      </div>
    </div>
  );
};
