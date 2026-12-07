import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Crop,
  Download,
  Loader2,
  Music,
  Pause,
  Play,
  RotateCcw,
  Scissors,
  Sparkles,
  X,
} from 'lucide-react';
import { formatTimer } from '../utils/fileHelpers';

export interface VideoCropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface VideoExportRequest {
  format: 'mp4' | 'mp3';
  crop?: {
    x: number;
    y: number;
    w: number;
    h: number;
    sourceWidth: number;
    sourceHeight: number;
  };
  trim?: {
    startSec: number;
    endSec: number;
  };
}

interface VideoCropModalProps {
  recordedBlob: Blob;
  durationHintSeconds: number;
  isExporting: boolean;
  onClose: () => void;
  onExport: (request: VideoExportRequest) => void;
}

async function seekVideoAndCapture(
  video: HTMLVideoElement,
  timeSec: number,
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
): Promise<Uint8ClampedArray> {
  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      video.removeEventListener('seeked', onSeeked);
      resolve();
    };
    const onSeeked = () => done();
    video.addEventListener('seeked', onSeeked);
    video.currentTime = Math.max(0, timeSec);
    setTimeout(done, 1200);
  });
  ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

async function detectCleanVideoRegion(
  videoUrl: string,
  durationSec: number,
): Promise<VideoCropRect | null> {
  const probe = document.createElement('video');
  probe.src = videoUrl;
  probe.muted = true;
  probe.playsInline = true;
  probe.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(new Error('No se pudo analizar el video.'));
    };
    const cleanup = () => {
      probe.removeEventListener('loadeddata', onLoaded);
      probe.removeEventListener('error', onErr);
    };
    probe.addEventListener('loadeddata', onLoaded);
    probe.addEventListener('error', onErr);
  });

  const vw = probe.videoWidth || 1280;
  const vh = probe.videoHeight || 720;
  const safeDuration =
    Number.isFinite(probe.duration) && probe.duration > 0.2 ? probe.duration : Math.max(1, durationSec);

  const W = 240;
  const H = Math.max(90, Math.round((W * vh) / vw));
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  const sampleFactors = safeDuration >= 2 ? [0.18, 0.38, 0.58, 0.78] : [0.15, 0.4, 0.65, 0.85];
  const frames: Uint8ClampedArray[] = [];
  for (const factor of sampleFactors) {
    frames.push(await seekVideoAndCapture(probe, safeDuration * factor, canvas, ctx));
  }
  probe.src = '';

  // 1. Motion map across sampled frames (isolates moving player vs static browser UI)
  const motionScore = new Float32Array(W * H);
  for (let f = 1; f < frames.length; f++) {
    const prev = frames[f - 1];
    const curr = frames[f];
    for (let i = 0, p = 0; i < W * H; i++, p += 4) {
      const diff =
        Math.abs(curr[p] - prev[p]) +
        Math.abs(curr[p + 1] - prev[p + 1]) +
        Math.abs(curr[p + 2] - prev[p + 2]);
      motionScore[i] += diff;
    }
  }

  const rowMotion = new Float32Array(H);
  const colMotion = new Float32Array(W);
  const pixelThreshold = 42;

  for (let y = 0; y < H; y++) {
    let activeInRow = 0;
    for (let x = 0; x < W; x++) {
      if (motionScore[y * W + x] > pixelThreshold) {
        activeInRow++;
        colMotion[x]++;
      }
    }
    rowMotion[y] = activeInRow / W;
  }
  for (let x = 0; x < W; x++) {
    colMotion[x] = colMotion[x] / H;
  }

  // Find active bounds where at least 7% of pixels move (ignores stray cursor)
  let top = 0;
  let bottom = H - 1;
  let left = 0;
  let right = W - 1;

  while (top < H && rowMotion[top] < 0.07) top++;
  while (bottom > top && rowMotion[bottom] < 0.07) bottom--;
  while (left < W && colMotion[left] < 0.07) left++;
  while (right > left && colMotion[right] < 0.07) right--;

  const motionValid =
    bottom - top >= H * 0.16 &&
    right - left >= W * 0.16;

  if (!motionValid) {
    top = 0;
    bottom = H - 1;
    left = 0;
    right = W - 1;
  }

  // 2. Strip uniform solid/black letterbox or pillarbox bars around the active box
  const refFrame = frames[Math.min(1, frames.length - 1)];
  const isUniformRow = (y: number, xStart: number, xEnd: number) => {
    const span = Math.max(1, xEnd - xStart);
    let minL = 255;
    let maxL = 0;
    for (let x = xStart; x <= xEnd; x += 2) {
      const p = (y * W + x) * 4;
      const lum = (refFrame[p] + refFrame[p + 1] + refFrame[p + 2]) / 3;
      if (lum < minL) minL = lum;
      if (lum > maxL) maxL = lum;
    }
    return span > 0 && maxL - minL < 20;
  };
  const isUniformCol = (x: number, yStart: number, yEnd: number) => {
    const span = Math.max(1, yEnd - yStart);
    let minL = 255;
    let maxL = 0;
    for (let y = yStart; y <= yEnd; y += 2) {
      const p = (y * W + x) * 4;
      const lum = (refFrame[p] + refFrame[p + 1] + refFrame[p + 2]) / 3;
      if (lum < minL) minL = lum;
      if (lum > maxL) maxL = lum;
    }
    return span > 0 && maxL - minL < 20;
  };

  while (top < bottom - Math.round(H * 0.16) && isUniformRow(top, left, right)) top++;
  while (bottom > top + Math.round(H * 0.16) && isUniformRow(bottom, left, right)) bottom--;
  while (left < right - Math.round(W * 0.16) && isUniformCol(left, top, bottom)) left++;
  while (right > left + Math.round(W * 0.16) && isUniformCol(right, top, bottom)) right--;

  const padX = 0.004;
  const padY = 0.004;
  const normX = Math.max(0, left / W - padX);
  const normY = Math.max(0, top / H - padY);
  const normW = Math.min(1 - normX, (right - left + 1) / W + padX * 2);
  const normH = Math.min(1 - normY, (bottom - top + 1) / H + padY * 2);

  if (normW * normH >= 0.94 || normW < 0.14 || normH < 0.14) {
    return null;
  }

  return { x: normX, y: normY, w: normW, h: normH };
}

export const VideoCropModal: React.FC<VideoCropModalProps> = ({
  recordedBlob,
  durationHintSeconds,
  isExporting,
  onClose,
  onExport,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLDivElement | null>(null);

  const [videoUrl, setVideoUrl] = useState('');
  const [sourceWidth, setSourceWidth] = useState(1280);
  const [sourceHeight, setSourceHeight] = useState(720);
  const [duration, setDuration] = useState(Math.max(1, durationHintSeconds));
  const [currentTime, setCurrentTime] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);

  const [cropRect, setCropRect] = useState<VideoCropRect | null>(null);
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null);
  const [isDetecting, setIsDetecting] = useState(true);
  const [detectionNote, setDetectionNote] = useState('Analizando recuadro del video...');

  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(Math.max(1, durationHintSeconds));

  useEffect(() => {
    const url = URL.createObjectURL(recordedBlob);
    setVideoUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [recordedBlob]);

  const runAutoDetect = useCallback(
    async (url: string, dur: number) => {
      if (!url) return;
      setIsDetecting(true);
      setDetectionNote('Detectando automáticamente el área del video...');
      try {
        const detected = await detectCleanVideoRegion(url, dur);
        if (detected) {
          setCropRect(detected);
          setDetectionNote('Recuadro detectado automáticamente (podés reajustarlo arrastrando)');
        } else {
          setDetectionNote('Arrastrá sobre el video para recortar la zona que quieras conservar');
        }
      } catch {
        setDetectionNote('Arrastrá sobre el video para seleccionar el área del reproductor');
      } finally {
        setIsDetecting(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (videoUrl) {
      runAutoDetect(videoUrl, durationHintSeconds);
    }
  }, [durationHintSeconds, runAutoDetect, videoUrl]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isExporting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isExporting, onClose]);

  const handleLoadedMetadata = async () => {
    const v = videoRef.current;
    if (!v) return;
    setSourceWidth(v.videoWidth || 1280);
    setSourceHeight(v.videoHeight || 720);

    // Chrome MediaRecorder WebM blobs often report Infinity duration until seeked once
    if (!Number.isFinite(v.duration) || v.duration <= 0) {
      const onSeek = () => {
        v.removeEventListener('seeked', onSeek);
        const realDur = Number.isFinite(v.duration) && v.duration > 0 ? v.duration : Math.max(1, durationHintSeconds);
        setDuration(realDur);
        setTrimEnd(realDur);
        v.currentTime = 0;
      };
      v.addEventListener('seeked', onSeek);
      v.currentTime = 1e9;
    } else {
      setDuration(v.duration);
      setTrimEnd(v.duration);
    }
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      if (v.currentTime < trimStart || v.currentTime >= trimEnd) {
        v.currentTime = trimStart;
      }
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const getRelativePoint = (clientX: number, clientY: number) => {
    const rect = overlayRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return { x: 0, y: 0 };
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const outW = cropRect ? Math.floor((cropRect.w * sourceWidth) / 2) * 2 : sourceWidth;
  const outH = cropRect ? Math.floor((cropRect.h * sourceHeight) / 2) * 2 : sourceHeight;
  const hasTrim = trimStart > 0.1 || trimEnd < duration - 0.15;

  const buildRequest = (format: 'mp4' | 'mp3', ignoreCrop = false): VideoExportRequest => ({
    format,
    crop:
      !ignoreCrop && cropRect && cropRect.w >= 0.05 && cropRect.h >= 0.05
        ? {
            x: cropRect.x,
            y: cropRect.y,
            w: cropRect.w,
            h: cropRect.h,
            sourceWidth,
            sourceHeight,
          }
        : undefined,
    trim: hasTrim ? { startSec: trimStart, endSec: trimEnd } : undefined,
  });

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Crop className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="text-sm font-bold text-white font-display whitespace-nowrap">
              Recortar video grabado
            </h3>
            <span className="text-xs font-mono text-emerald-400 tabular-nums whitespace-nowrap">
              {outW} × {outH} px
            </span>
            <span className="text-[11px] text-slate-400 truncate hidden md:inline">
              {detectionNote}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isDetecting || isExporting}
              onClick={() => runAutoDetect(videoUrl, duration)}
              className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/50 text-emerald-200 transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              {isDetecting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>Auto-detectar</span>
            </button>

            {cropRect && (
              <button
                type="button"
                disabled={isExporting}
                onClick={() => setCropRect(null)}
                className="px-2.5 py-1.5 rounded-lg text-xs bg-slate-800 border border-slate-700 text-slate-300 hover:text-white cursor-pointer flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Pantalla completa</span>
              </button>
            )}

            <button
              type="button"
              disabled={isExporting}
              onClick={onClose}
              className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
              title="Descartar grabación"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Video Preview + Drag Crop Stage */}
        <div className="flex-1 min-h-0 overflow-auto p-4 bg-slate-950/80 flex flex-col items-center justify-center gap-3">
          <div
            ref={overlayRef}
            onMouseDown={(e) => {
              if (isExporting) return;
              const pt = getRelativePoint(e.clientX, e.clientY);
              setDragOrigin(pt);
              setCropRect({ x: pt.x, y: pt.y, w: 0, h: 0 });
            }}
            onMouseMove={(e) => {
              if (!dragOrigin) return;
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
                if (cropRect && (cropRect.w < 0.04 || cropRect.h < 0.04)) {
                  setCropRect(null);
                }
              }
            }}
            className="relative inline-block max-w-full select-none cursor-crosshair overflow-hidden rounded-lg border border-slate-800"
          >
            {videoUrl && (
              <video
                ref={videoRef}
                src={videoUrl}
                playsInline
                onLoadedMetadata={handleLoadedMetadata}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onTimeUpdate={() => {
                  const v = videoRef.current;
                  if (!v) return;
                  setCurrentTime(v.currentTime);
                  if (v.currentTime >= trimEnd && !v.paused) {
                    v.pause();
                    v.currentTime = trimStart;
                  }
                }}
                draggable={false}
                className="max-h-[48vh] w-auto object-contain bg-black block pointer-events-none"
              />
            )}

            {cropRect && cropRect.w > 0 && cropRect.h > 0 && (
              <div
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.w * 100}%`,
                  height: `${cropRect.h * 100}%`,
                }}
                className="absolute border-2 border-emerald-400 bg-transparent shadow-[0_0_0_9999px_rgba(2,6,23,0.68)] pointer-events-none"
              />
            )}
          </div>

          {/* Playback & Trim Bar (kept strictly outside the crop surface) */}
          <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-xl px-4 py-2.5 space-y-2">
            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={togglePlay}
                className="w-8 h-8 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-400 flex items-center justify-center cursor-pointer shrink-0"
                title={isPlaying ? 'Pausar' : 'Reproducir'}
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>

              <input
                type="range"
                min={0}
                max={duration}
                step={0.05}
                value={Math.min(currentTime, duration)}
                onChange={(e) => {
                  const next = Number(e.target.value);
                  setCurrentTime(next);
                  if (videoRef.current) videoRef.current.currentTime = next;
                }}
                className="flex-1 accent-emerald-500 cursor-pointer"
              />

              <span className="text-[11px] font-mono tabular-nums text-slate-300 whitespace-nowrap">
                {formatTimer(currentTime)} / {formatTimer(duration)}
              </span>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-slate-800/80 text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5 text-slate-300">
                <Scissors className="w-3.5 h-3.5 text-emerald-400" />
                <span>Recorte de tiempo (para quitar clics de inicio/fin):</span>
              </span>
              <div className="flex items-center gap-3">
                <label className="flex items-center gap-1.5 font-mono tabular-nums">
                  <span>Inicio:</span>
                  <input
                    type="number"
                    min={0}
                    max={Math.max(0, trimEnd - 0.5)}
                    step={0.5}
                    value={Number(trimStart.toFixed(1))}
                    onChange={(e) => {
                      const val = Math.max(0, Math.min(trimEnd - 0.5, Number(e.target.value) || 0));
                      setTrimStart(val);
                      if (videoRef.current) videoRef.current.currentTime = val;
                    }}
                    className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-slate-100 text-xs"
                  />
                  <span>s</span>
                </label>
                <label className="flex items-center gap-1.5 font-mono tabular-nums">
                  <span>Fin:</span>
                  <input
                    type="number"
                    min={Math.min(duration, trimStart + 0.5)}
                    max={Number(duration.toFixed(1))}
                    step={0.5}
                    value={Number(trimEnd.toFixed(1))}
                    onChange={(e) => {
                      const val = Math.min(duration, Math.max(trimStart + 0.5, Number(e.target.value) || duration));
                      setTrimEnd(val);
                    }}
                    className="w-16 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-slate-100 text-xs"
                  />
                  <span>s</span>
                </label>
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-900/95 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isExporting}
              onClick={() => onExport(buildRequest('mp3', true))}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 cursor-pointer flex items-center gap-1.5 transition"
            >
              <Music className="w-3.5 h-3.5 text-emerald-400" />
              <span>Extraer solo MP3</span>
            </button>

            {cropRect && (
              <button
                type="button"
                disabled={isExporting}
                onClick={() => onExport(buildRequest('mp4', true))}
                className="px-3 py-2 rounded-xl text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer transition"
              >
                Guardar sin recortar
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={isExporting}
            onClick={() => onExport(buildRequest('mp4', false))}
            className="px-4 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white cursor-pointer flex items-center gap-1.5 transition shadow-lg shadow-emerald-950/50"
          >
            {isExporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>
              {isExporting
                ? 'Generando MP4 limpio...'
                : cropRect
                  ? 'Guardar MP4 recortado (WhatsApp)'
                  : 'Guardar MP4 (WhatsApp)'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
