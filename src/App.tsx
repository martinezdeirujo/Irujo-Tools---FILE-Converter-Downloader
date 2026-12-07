import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import JSZip from 'jszip';
import {
  AlertCircle,
  AppWindow,
  Camera,
  CheckCircle2,
  ChevronDown,
  Download,
  FileAudio,
  FileCode2,
  History,
  Loader2,
  Monitor,
  MonitorDown,
  PanelTop,
  Plus,
  Puzzle,
  Scale,
  Scissors,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import { InstallCenterModal, type InstallModalTab } from './components/InstallCenterModal';
import { OfflineIndicator } from './components/PWAInstallButton';
import { usePWAInstall } from './hooks/usePWAInstall';
import { RadialWorkspace } from './components/RadialWorkspace';
import { LiveRecordingBar, ScreenRecorderPopover } from './components/ScreenRecorderBar';
import { ScreenshotModal } from './components/ScreenshotModal';
import { TranscriptionModal } from './components/TranscriptionModal';
import { VideoCropModal, type VideoExportRequest } from './components/VideoCropModal';
import { runConversionBatch } from './engines/documentEngine';
import {
  muxVideoAndAudioBlobs,
  transcodeAudioRecordingToMp3,
  transcodeRecordingToWhatsAppMp4,
} from './engines/ffmpegEngine';
import type {
  ConversionSettings,
  HistoryEntry,
  MediaDownloadQuality,
  RemoteMediaInfo,
  TargetId,
  TranscriptSession,
  TranscriptionMode,
  WhatsAppProfile,
  WhatsAppProfileId,
} from './types/converter';
import { buildClientExtensionZipBlob } from './utils/extensionBuilder';
import {
  buildApiEndpoint,
  extractHttpUrlFromText,
  formatBytes,
  formatTimer,
  getBaseName,
  getCompatibleTargets,
  getExtensionVersion,
  getSavedBackendBaseUrl,
  getSavedCookiesForUrl,
  isExtensionVersionAtLeast,
  parseApiJsonSafely,
  requestExtensionCookiesForUrl,
  requestExtensionFetchMediaBlob,
  requestExtensionResolveMedia,
  requestExtensionSafeDownload,
  requestExtensionSocialAsset,
  saveBlobWithPicker,
  setSavedBackendBaseUrl,
  triggerDownloadBlob,
  waitForExtensionReady,
  WHATSAPP_PROFILES,
  type ExtensionResolvedMedia,
} from './utils/fileHelpers';

interface StatusBanner {
  text: string;
  kind: 'loading' | 'success' | 'error';
}

interface CapturedScreenshot {
  dataUrl: string;
  width: number;
  height: number;
}

interface PendingRecordedVideo {
  blob: Blob;
  mimeType: string;
  profile: WhatsAppProfile;
  durationHintSeconds: number;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [loadedFiles, setLoadedFiles] = useState<File[]>([]);
  const [settings, setSettings] = useState<ConversionSettings>({
    quality: 85,
    dpiScale: 2.0,
    mergeImagesToPdf: true,
    autoZip: true,
    autoSaveCapture: true,
    transcriptionMode: 'literal',
  });

  const [isConverting, setIsConverting] = useState(false);
  const [statusBanner, setStatusBanner] = useState<StatusBanner | null>(null);
  const statusTimeoutRef = useRef<number | null>(null);

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [activeTranscript, setActiveTranscript] = useState<TranscriptSession | null>(null);
  const [lastTranscript, setLastTranscript] = useState<TranscriptSession | null>(null);

  // Remote URL media downloader states (YouTube, IG, FB, SCBA, etc.)
  const [remoteMedia, setRemoteMedia] = useState<RemoteMediaInfo | null>(null);
  const [isInspectingUrl, setIsInspectingUrl] = useState(false);
  const [remoteQuality, setRemoteQuality] = useState<MediaDownloadQuality>('720');

  // Screenshot states
  const [showScreenshotMenu, setShowScreenshotMenu] = useState(false);
  const [capturedScreenshot, setCapturedScreenshot] = useState<CapturedScreenshot | null>(null);

  // Screen Recording states (WhatsApp profiles only)
  const [showRecorderPopover, setShowRecorderPopover] = useState(false);
  const [recWithMic, setRecWithMic] = useState(true);
  const [recWithSysAudio, setRecWithSysAudio] = useState(true);
  const [recProfileId, setRecProfileId] = useState<WhatsAppProfileId>('standard_720p');

  const [isRecording, setIsRecording] = useState(false);
  const [isRecordingPaused, setIsRecordingPaused] = useState(false);
  const [recElapsedSeconds, setRecElapsedSeconds] = useState(0);
  const [recEstimatedBytes, setRecEstimatedBytes] = useState(0);

  const [isExportingHtml, setIsExportingHtml] = useState(false);
  const [isExportingNetlifyZip, setIsExportingNetlifyZip] = useState(false);
  const [isExportingChromeExtension, setIsExportingChromeExtension] = useState(false);
  const [extensionAutoDownloaded, setExtensionAutoDownloaded] = useState(false);
  const [isChromeExtensionInstalled, setIsChromeExtensionInstalled] = useState(
    () => typeof document !== 'undefined' && Boolean(document.documentElement.dataset.irujoExtension),
  );
  const [extensionVersion, setExtensionVersion] = useState(() => getExtensionVersion());
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [installModalTab, setInstallModalTab] = useState<InstallModalTab>('app');
  const [backendUrlInput, setBackendUrlInput] = useState(() => getSavedBackendBaseUrl());
  const [pendingRecordedVideo, setPendingRecordedVideo] = useState<PendingRecordedVideo | null>(null);
  const [isExportingRecordedVideo, setIsExportingRecordedVideo] = useState(false);
  const {
    isInstallable: isAppInstallable,
    isInstalled: isAppInstalled,
    install: installPWA,
  } = usePWAInstall();

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const recordedBytesRef = useRef(0);
  const timerIntervalRef = useRef<number | null>(null);
  const recordingPausedRef = useRef(false);
  const recElapsedRef = useRef(0);
  const extensionCookiesRef = useRef<string>('');

  const showStatus = useCallback(
    (text: string, kind: 'loading' | 'success' | 'error' = 'loading', autoHideMs?: number) => {
      if (statusTimeoutRef.current) {
        window.clearTimeout(statusTimeoutRef.current);
        statusTimeoutRef.current = null;
      }
      setStatusBanner({ text, kind });
      if (kind !== 'loading') {
        statusTimeoutRef.current = window.setTimeout(() => {
          setStatusBanner(null);
        }, autoHideMs ?? (kind === 'error' ? 14000 : 4500));
      }
    },
    [],
  );

  const compatibleTargets = useMemo(
    () => getCompatibleTargets(loadedFiles, Boolean(remoteMedia), remoteMedia?.kind || 'video'),
    [loadedFiles, remoteMedia],
  );

  const addFilesToBatch = useCallback((incoming: FileList | File[]) => {
    const arr = Array.from(incoming);
    if (arr.length === 0) return;
    setRemoteMedia(null);
    setLoadedFiles((prev) => {
      const next = [...prev];
      for (const f of arr) {
        if (!next.some((ex) => ex.name === f.name && ex.size === f.size)) {
          next.push(f);
        }
      }
      return next;
    });
  }, []);

  const fetchRemoteMediaBlob = useCallback(
    async (
      media: RemoteMediaInfo,
      format: 'mp4' | 'mp3' | 'original',
      quality: MediaDownloadQuality,
      transcodeToMp3ForAudio = false,
    ): Promise<{ blob: Blob; fileName: string }> => {
      const tryExtensionBlobFetch = async (): Promise<{ blob: Blob; fileName: string } | null> => {
        if (format === 'original') return null;
        let extUrl =
          format === 'mp3'
            ? media.clientAudioUrl || media.clientVideoUrl
            : media.clientVideoUrl || media.clientAudioUrl;
        let extTitle = media.title;
        if (!extUrl) {
          const resolved = await requestExtensionResolveMedia(media.resolvedUrl || media.originalUrl);
          if (resolved) {
            extUrl =
              format === 'mp3'
                ? resolved.audioUrl || resolved.videoUrl || resolved.mediaUrl
                : resolved.videoUrl || resolved.mediaUrl || resolved.audioUrl;
            if (resolved.title) extTitle = resolved.title;
          }
        }
        if (!extUrl) return null;

        let lastUiUpdate = 0;
        const extRes = await requestExtensionFetchMediaBlob(
          extUrl,
          media.resolvedUrl || media.originalUrl,
          extTitle,
          format === 'mp3' ? 'audio' : 'video',
          (loadedBytes, totalBytes) => {
            const now = Date.now();
            if (now - lastUiUpdate < 250 && loadedBytes > 0) return;
            lastUiUpdate = now;
            const pct =
              totalBytes > 0 ? ` · ${Math.min(100, Math.round((loadedBytes / totalBytes) * 100))}%` : '';
            const totalText = totalBytes > 0 ? ` / ${formatBytes(totalBytes)}` : '';
            showStatus(
              `Puente ancho: recibiendo "${extTitle}" (${formatBytes(loadedBytes)}${totalText}${pct})...`,
              'loading',
            );
          },
        );
        if (!extRes) return null;

        if (
          format === 'mp3' &&
          transcodeToMp3ForAudio &&
          !extRes.blob.type.toLowerCase().includes('mpeg')
        ) {
          showStatus(`Convirtiendo audio de "${extTitle}" a MP3...`, 'loading');
          const mp3Blob = await transcodeAudioRecordingToMp3(extRes.blob, (msg) =>
            showStatus(msg, 'loading'),
          );
          const baseName = extRes.fileName.replace(/\.[^.]+$/, '') || 'Audio_Irujo';
          return { blob: mp3Blob, fileName: `${baseName}.mp3` };
        }

        return extRes;
      };

      if (
        media.resolvedByExtension &&
        (media.clientVideoUrl || media.clientAudioUrl) &&
        format !== 'original'
      ) {
        const extDirect = await tryExtensionBlobFetch();
        if (extDirect) return extDirect;
      }

      if (window.location.protocol === 'file:' && !getSavedBackendBaseUrl()) {
        throw new Error(
          'Usá la Extensión Chrome (v1.9.2) con acceso a archivos activado para descargar este video desde el HTML local.',
        );
      }

      const targetUrl = media.resolvedUrl || media.originalUrl;
      const cookies =
        getSavedCookiesForUrl(targetUrl) ||
        extensionCookiesRef.current ||
        (await requestExtensionCookiesForUrl(targetUrl));
      const res = await fetch(buildApiEndpoint('/api/media/download'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url: targetUrl,
          format,
          quality,
          cookies,
        }),
      });
      if (!res.ok) {
        const extFallback = await tryExtensionBlobFetch();
        if (extFallback) return extFallback;

        const errData = await parseApiJsonSafely<{ message?: string }>(res).catch((err) => ({
          message: err instanceof Error ? err.message : undefined,
        }));
        throw new Error(errData.message || 'No se pudo descargar el enlace.');
      }
      const resType = (res.headers.get('content-type') || '').toLowerCase();
      if (resType.includes('text/html')) {
        throw new Error(
          'Esta copia estática no incluye servidor de descargas propio. Usá la Extensión Chrome (v1.9.2) o configurá la URL del servidor en Ajustes.',
        );
      }
      const headerName = res.headers.get('X-Media-Filename');
      const fallbackExt = format === 'original' ? media.fileExt || 'pdf' : format;
      const fallbackName = `${media.title.replace(/[<>:"/\\|?*]/g, '_').slice(0, 60)}.${fallbackExt}`;
      const fileName = headerName ? decodeURIComponent(headerName) : fallbackName;
      const blob = await res.blob();
      return { blob, fileName };
    },
    [showStatus],
  );

  const executeRemoteTarget = useCallback(
    async (media: RemoteMediaInfo, targetId: TargetId) => {
      if (
        window.location.protocol === 'file:' &&
        !getSavedBackendBaseUrl() &&
        !getExtensionVersion()
      ) {
        showStatus(
          'Activá "Permitir acceso a URL de archivo" en la Extensión Chrome o usá la app web principal.',
          'error',
        );
        return;
      }

      setIsConverting(true);
      const timeLabel = new Date().toLocaleTimeString('es-AR', {
        hour: '2-digit',
        minute: '2-digit',
      });

      try {
        // Direct original download when a PDF/file is inspected and user picks PDF or original
        if ((media.kind === 'pdf' || media.kind === 'file') && targetId === 'pdf' && media.fileExt === 'pdf') {
          showStatus(`Descargando PDF "${media.title}"...`, 'loading');
          const { blob, fileName } = await fetchRemoteMediaBlob(media, 'original', remoteQuality);
          triggerDownloadBlob(blob, fileName);
          setHistory((prev) => [
            {
              id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: fileName,
              size: blob.size,
              targetLabel: 'PDF',
              createdAt: timeLabel,
              blob,
            },
            ...prev.slice(0, 7),
          ]);
          showStatus(`PDF descargado (${formatBytes(blob.size)}): ${fileName}`, 'success');
          return;
        }

        if (media.kind === 'pdf' || media.kind === 'file') {
          showStatus(`Descargando "${media.title}" para convertir a ${targetId.toUpperCase()}...`, 'loading');
          const { blob, fileName } = await fetchRemoteMediaBlob(media, 'original', remoteQuality);
          const remoteFile = new File([blob], fileName, {
            type: blob.type || (media.kind === 'pdf' ? 'application/pdf' : 'application/octet-stream'),
          });
          const { outputs } = await runConversionBatch([remoteFile], targetId, settings, (msg) =>
            showStatus(msg, 'loading'),
          );
          for (const item of outputs) {
            triggerDownloadBlob(item.blob, item.name);
            setHistory((prev) => [
              {
                id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: item.name,
                size: item.blob.size,
                targetLabel: targetId.toUpperCase(),
                createdAt: timeLabel,
                blob: item.blob,
              },
              ...prev.slice(0, 7),
            ]);
          }
          showStatus('Archivo descargado y convertido con éxito.', 'success');
          return;
        }

        if (targetId === 'mp4' || targetId === 'mp3') {
          if (targetId === 'mp4' && media.resolvedByExtension && media.clientVideoUrl) {
            showStatus(`Iniciando descarga MP4 directa de "${media.title}"...`, 'loading');
            const directDl = await requestExtensionSafeDownload(
              media.clientVideoUrl,
              media.title,
              'video',
            );
            if (directDl.ok) {
              showStatus(
                `Descarga directa iniciada en Chrome${directDl.fileName ? ` ("${directDl.fileName}")` : ''}.`,
                'success',
                6000,
              );
              return;
            }
          }

          showStatus(
            targetId === 'mp3'
              ? `Extrayendo audio MP3 de "${media.title}"...`
              : `Descargando video MP4 (${remoteQuality === 'best' ? 'Máxima' : remoteQuality + 'p'})...`,
            'loading',
          );
          let downloaded: { blob: Blob; fileName: string } | null = null;
          try {
            downloaded = await fetchRemoteMediaBlob(
              media,
              targetId,
              remoteQuality,
              targetId === 'mp3',
            );
          } catch (dlErr) {
            if (targetId === 'mp4') {
              const resolved = await requestExtensionResolveMedia(
                media.resolvedUrl || media.originalUrl,
              );
              const directUrl = resolved?.videoUrl || resolved?.mediaUrl;
              if (directUrl) {
                const directDl = await requestExtensionSafeDownload(
                  directUrl,
                  resolved?.title || media.title,
                  'video',
                );
                if (directDl.ok) {
                  showStatus(
                    `Descarga directa iniciada en Chrome${directDl.fileName ? ` ("${directDl.fileName}")` : ''}.`,
                    'success',
                    6000,
                  );
                  return;
                }
              }
            }
            throw dlErr;
          }
          const { blob, fileName } = downloaded;
          triggerDownloadBlob(blob, fileName);
          setHistory((prev) => [
            {
              id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: fileName,
              size: blob.size,
              targetLabel: targetId.toUpperCase(),
              createdAt: timeLabel,
              blob,
            },
            ...prev.slice(0, 7),
          ]);
          showStatus(`Descarga lista (${formatBytes(blob.size)}): ${fileName}`, 'success');
          return;
        }

        // Transcription targets (TXT / DOC) from online video link
        if (['txt', 'doc'].includes(targetId)) {
          showStatus(`Obteniendo pista de audio de "${media.title}" para transcribir...`, 'loading');
          const { blob, fileName } = await fetchRemoteMediaBlob(media, 'mp3', '720', false);
          const audioFile = new File([blob], fileName, { type: blob.type || 'audio/mp4' });
          const { outputs, transcripts } = await runConversionBatch(
            [audioFile],
            targetId,
            settings,
            (msg) => showStatus(msg, 'loading'),
          );

          if (transcripts.length > 0) {
            setLastTranscript(transcripts[0]);
            setActiveTranscript(transcripts[0]);
          }
          for (const item of outputs) {
            setHistory((prev) => [
              {
                id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: item.name,
                size: item.blob.size,
                targetLabel: targetId.toUpperCase(),
                createdAt: timeLabel,
                blob: item.blob,
              },
              ...prev.slice(0, 7),
            ]);
          }
          showStatus('Transcripción lista para revisar y exportar.', 'success');
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Error descargando desde el enlace.';
        showStatus(message, 'error');
      } finally {
        setIsConverting(false);
      }
    },
    [fetchRemoteMediaBlob, remoteQuality, settings, showStatus],
  );

  const applyExtensionResolvedMedia = useCallback(
    async (
      extResolved: ExtensionResolvedMedia,
      rawUrl: string,
      autoTargetId?: TargetId,
    ): Promise<boolean> => {
      if (!extResolved || (!extResolved.videoUrl && !extResolved.audioUrl)) {
        return false;
      }

      const targetUrl = extResolved.postUrl || rawUrl;
      const lowerRaw = targetUrl.toLowerCase();
      const isYt = lowerRaw.includes('youtube.com') || lowerRaw.includes('youtu.be');
      const cleanTitle = extResolved.title || (isYt ? 'Video de YouTube' : 'Video de Chrome');

      // Prefer pulling the extracted video directly into the app's local file deck so all tools (crop, convert, transcribe) work even offline/without server access
      const shouldPullFullVideoFile =
        Boolean(extResolved.videoUrl) && (!autoTargetId || autoTargetId === 'mp4');

      if (shouldPullFullVideoFile && extResolved.videoUrl) {
        showStatus(
          `Conectando puente ancho para "${cleanTitle}"...`,
          'loading',
        );
        let tooLargeBytes = 0;
        let lastProgressUi = 0;
        const vidRes = await requestExtensionFetchMediaBlob(
          extResolved.videoUrl,
          targetUrl,
          cleanTitle,
          'video',
          (loadedBytes, totalBytes) => {
            const now = Date.now();
            if (now - lastProgressUi < 250 && loadedBytes > 0) return;
            lastProgressUi = now;
            const pct =
              totalBytes > 0 ? ` · ${Math.min(100, Math.round((loadedBytes / totalBytes) * 100))}%` : '';
            const totalText = totalBytes > 0 ? ` / ${formatBytes(totalBytes)}` : '';
            showStatus(
              `Puente ancho: recibiendo "${cleanTitle}" (${formatBytes(loadedBytes)}${totalText}${pct})...`,
              'loading',
            );
          },
          (totalBytes) => {
            tooLargeBytes = totalBytes;
          },
        );
        if (tooLargeBytes > 0 && extResolved.videoUrl) {
          const directDl = await requestExtensionSafeDownload(
            extResolved.videoUrl,
            cleanTitle,
            'video',
          );
          setIsInspectingUrl(false);
          if (directDl.ok) {
            showStatus(
              `Video muy pesado (${formatBytes(tooLargeBytes)}): descarga directa iniciada en Chrome${directDl.fileName ? ` ("${directDl.fileName}")` : ''}.`,
              'success',
              7000,
            );
            return true;
          }
        }
        if (vidRes) {
          let finalBlob = vidRes.blob;
          let finalName = vidRes.fileName;

          if (extResolved.isDashSplit && extResolved.audioUrl) {
            const audRes = await requestExtensionFetchMediaBlob(
              extResolved.audioUrl,
              targetUrl,
              cleanTitle,
              'audio',
              (loadedBytes, totalBytes) => {
                const now = Date.now();
                if (now - lastProgressUi < 250 && loadedBytes > 0) return;
                lastProgressUi = now;
                const totalText = totalBytes > 0 ? ` / ${formatBytes(totalBytes)}` : '';
                showStatus(
                  `Puente ancho: recibiendo pista de audio (${formatBytes(loadedBytes)}${totalText})...`,
                  'loading',
                );
              },
            );
            if (audRes) {
              try {
                finalBlob = await muxVideoAndAudioBlobs(vidRes.blob, audRes.blob, (m) =>
                  showStatus(m, 'loading'),
                );
                const baseName = vidRes.fileName.replace(/\.[^.]+$/, '') || 'Video_Irujo';
                finalName = `${baseName}.mp4`;
              } catch {
                // Keep video blob if mux fails
              }
            }
          }

          const finalFile = new File([finalBlob], finalName, {
            type: finalBlob.type || 'video/mp4',
          });
          setRemoteMedia(null);
          addFilesToBatch([finalFile]);
          setIsInspectingUrl(false);

          if (autoTargetId === 'mp4') {
            triggerDownloadBlob(finalBlob, finalName);
            showStatus(`Video descargado (${formatBytes(finalBlob.size)}): ${finalName}`, 'success');
          } else {
            showStatus(
              `Video recibido por puente ancho (${formatBytes(finalFile.size)}): "${finalFile.name}". Ya podés guardarlo, recortarlo o convertirlo a MP3/TXT.`,
              'success',
              6000,
            );
          }
          return true;
        }
      }

      const info: RemoteMediaInfo = {
        originalUrl: rawUrl || targetUrl,
        resolvedUrl: targetUrl,
        title: cleanTitle,
        extractor: isYt ? 'YouTube (Sesión Chrome)' : 'Sesión Chrome',
        kind: extResolved.kind === 'audio' && !extResolved.videoUrl ? 'audio' : 'video',
        durationSeconds: extResolved.durationSeconds,
        thumbnail: extResolved.imageUrl || undefined,
        clientVideoUrl: extResolved.videoUrl || undefined,
        clientAudioUrl: extResolved.audioUrl || undefined,
        isDashSplit: Boolean(extResolved.isDashSplit),
        resolvedByExtension: true,
      };
      setLoadedFiles([]);
      setRemoteMedia(info);
      setIsInspectingUrl(false);

      if (autoTargetId) {
        await executeRemoteTarget(info, autoTargetId);
      } else {
        showStatus(
          `Enlace listo (Sesión Chrome): ${info.title}. Elegí descargar MP4, MP3 o transcribir.`,
          'success',
        );
      }
      return true;
    },
    [addFilesToBatch, executeRemoteTarget, showStatus],
  );

  const handleInspectUrl = useCallback(
    async (rawUrl: string, autoTargetId?: TargetId, overrideCookies?: string) => {
      if (overrideCookies) {
        extensionCookiesRef.current = overrideCookies;
      }

      setIsInspectingUrl(true);
      showStatus('Analizando enlace web...', 'loading');

      const lowerUrl = rawUrl.toLowerCase();
      const isYtUrl = lowerUrl.includes('youtube.com') || lowerUrl.includes('youtu.be');
      const isSocialPrivate =
        lowerUrl.includes('facebook.com') ||
        lowerUrl.includes('fb.watch') ||
        lowerUrl.includes('instagram.com');

      const extReadyNow =
        Boolean(document.documentElement.dataset.irujoExtension) || (await waitForExtensionReady(600));
      const extVer = getExtensionVersion();
      if (extReadyNow && extVer) {
        setIsChromeExtensionInstalled(true);
        setExtensionVersion(extVer);
      }
      const hostname = window.location.hostname.toLowerCase();
      const isLocalFileMode = window.location.protocol === 'file:' && !getSavedBackendBaseUrl();
      const isStaticHostNoBackend =
        !getSavedBackendBaseUrl() &&
        (isLocalFileMode ||
          hostname.endsWith('.lovable.app') ||
          hostname.endsWith('.lovableproject.com') ||
          hostname.endsWith('.netlify.app'));
      const isModernExt = Boolean(extVer) && isExtensionVersionAtLeast(extVer, '1.9.2');
      const isLegacyExt = Boolean(extVer) && !isModernExt;

      // For YouTube / Facebook / Instagram, or on static/local-HTML hosts without backend, extract directly via Extension v1.9.2+ FIRST
      let triedExtResolveFirst = false;
      if ((isYtUrl || isSocialPrivate || isStaticHostNoBackend) && extReadyNow && isModernExt) {
        triedExtResolveFirst = true;
        showStatus(
          isYtUrl
            ? 'Extrayendo video de YouTube desde tu navegador Chrome...'
            : 'Extrayendo multimedia con tu sesión Chrome...',
          'loading',
        );
        const extResolved = await requestExtensionResolveMedia(rawUrl);
        if (extResolved && (extResolved.videoUrl || extResolved.audioUrl)) {
          const handled = await applyExtensionResolvedMedia(extResolved, rawUrl, autoTargetId);
          if (handled) return;
        }
      }

      try {
        if (isLocalFileMode) {
          throw new Error(
            extReadyNow
              ? 'No se pudo extraer este enlace desde Chrome.'
              : 'En HTML local (file://), activá "Permitir acceso a las URL de archivo" en la Extensión Chrome (chrome://extensions) o usá Instalar App.',
          );
        }
        const cookies =
          overrideCookies ||
          getSavedCookiesForUrl(rawUrl) ||
          (await requestExtensionCookiesForUrl(rawUrl)) ||
          extensionCookiesRef.current;
        if (cookies) {
          extensionCookiesRef.current = cookies;
        }
        const res = await fetch(buildApiEndpoint('/api/media/inspect'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url: rawUrl, cookies }),
        });
        const data = await parseApiJsonSafely<RemoteMediaInfo & { message?: string }>(res);
        if (!res.ok) {
          throw new Error(data.message || 'No se pudo leer el enlace.');
        }

        const info = data as RemoteMediaInfo;
        setLoadedFiles([]);
        setRemoteMedia(info);
        setIsInspectingUrl(false);

        if (autoTargetId) {
          await executeRemoteTarget(info, autoTargetId);
        } else {
          showStatus(
            info.kind === 'pdf'
              ? `PDF listo: ${info.title}. Tocá Descargar PDF o elegí formato.`
              : `Enlace listo: ${info.title}. Elegí descargar MP4, MP3 o transcribir.`,
            'success',
          );
        }
      } catch (err) {
        if (!isLegacyExt && !triedExtResolveFirst) {
          const extResolved = await requestExtensionResolveMedia(rawUrl);
          if (extResolved && (extResolved.videoUrl || extResolved.audioUrl)) {
            const handled = await applyExtensionResolvedMedia(extResolved, rawUrl, autoTargetId);
            if (handled) return;
          }
        }

        let lastSocProgress = 0;
        const assetRes = await requestExtensionSocialAsset(rawUrl, (loadedBytes, totalBytes) => {
          const now = Date.now();
          if (now - lastSocProgress < 250 && loadedBytes > 0) return;
          lastSocProgress = now;
          const totalText = totalBytes > 0 ? ` / ${formatBytes(totalBytes)}` : '';
          showStatus(
            `Puente ancho: recibiendo archivo (${formatBytes(loadedBytes)}${totalText})...`,
            'loading',
          );
        });
        setIsInspectingUrl(false);
        if (assetRes.file) {
          addFilesToBatch([assetRes.file]);
          showStatus(
            `Cargado por puente ancho (${formatBytes(assetRes.file.size)}): "${assetRes.file.name}". Elegí formato o tocá Recortar.`,
            'success',
            5500,
          );
          return;
        }
        if (assetRes.downloadStarted) {
          showStatus(
            `Descarga directa iniciada en Chrome${assetRes.fileName ? ` ("${assetRes.fileName}")` : ''}. Cuando termine podés arrastrarlo aquí si querés convertirlo.`,
            'success',
            6000,
          );
          return;
        }
        const msg = err instanceof Error ? err.message : 'No se pudo analizar el enlace.';
        const extPresent =
          isChromeExtensionInstalled ||
          Boolean(document.documentElement.dataset.irujoExtension) ||
          (await waitForExtensionReady(350));
        const finalVer = getExtensionVersion();
        if (extPresent) {
          setIsChromeExtensionInstalled(true);
          if (finalVer) setExtensionVersion(finalVer);
        }

        if ((isYtUrl || isSocialPrivate || isStaticHostNoBackend) && !extPresent) {
          showStatus(
            isLocalFileMode
              ? msg
              : `${msg} Instalá la Extensión Chrome (v1.9.2) arriba; si ya la cargaste en chrome://extensions, recargá esta pestaña (F5).`,
            'error',
          );
        } else if ((isYtUrl || isSocialPrivate || isStaticHostNoBackend) && extPresent) {
          showStatus(
            isLegacyExt
              ? `Tenés la extensión v${finalVer || extVer} instalada. Actualizala a v1.9.2 (tocá Actualizar Ext. arriba y recargala en chrome://extensions) para habilitar el puente ancho para videos pesados.`
              : `${msg} Verificá que el video sea reproducible en tu Chrome y que tengas sesión abierta si es privado.`,
            'error',
          );
        } else {
          showStatus(msg, 'error');
        }
      }
    },
    [
      addFilesToBatch,
      applyExtensionResolvedMedia,
      executeRemoteTarget,
      isChromeExtensionInstalled,
      showStatus,
    ],
  );

  // Detect live presence of Irujo Legal Tools Chrome Extension & receive files/links sent to Ventana Irujo
  useEffect(() => {
    const markInstalled = (ver?: string) => {
      setIsChromeExtensionInstalled(true);
      const detected = (ver || getExtensionVersion()).trim();
      if (detected) {
        document.documentElement.dataset.irujoExtension = detected;
        setExtensionVersion(detected);
      }
    };
    if (document.documentElement.dataset.irujoExtension) {
      markInstalled(document.documentElement.dataset.irujoExtension);
    }
    const onReady = (ev: Event) => {
      const detailVer = (ev as CustomEvent<{ version?: string }>).detail?.version;
      markInstalled(detailVer);
      window.postMessage({ type: 'IRUJO_APP_READY' }, '*');
    };
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== window || !ev.data) return;
      if (ev.data.type === 'IRUJO_PONG_EXTENSION') {
        markInstalled(typeof ev.data.version === 'string' ? ev.data.version : undefined);
        window.postMessage({ type: 'IRUJO_APP_READY' }, '*');
        return;
      }
      if (ev.data.type === 'IRUJO_LOAD_FILE' && typeof ev.data.base64Data === 'string') {
        try {
          const bin = atob(ev.data.base64Data);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i += 1) {
            bytes[i] = bin.charCodeAt(i);
          }
          const mime =
            typeof ev.data.mimeType === 'string' && ev.data.mimeType
              ? ev.data.mimeType
              : 'application/octet-stream';
          const name =
            typeof ev.data.fileName === 'string' && ev.data.fileName
              ? ev.data.fileName
              : `Captura_Irujo_${Date.now()}`;
          const loaded = new File([bytes], name, { type: mime });
          addFilesToBatch([loaded]);
          showStatus(
            `Cargado en Ventana Irujo: "${loaded.name}". Elegí formato para convertir o tocá Recortar.`,
            'success',
            5500,
          );
        } catch {
          showStatus('No se pudo leer el archivo enviado desde la extensión.', 'error');
        }
        return;
      }
      if (ev.data.type === 'IRUJO_RESOLVED_MEDIA' && ev.data.resolved) {
        const autoFmt =
          typeof ev.data.autoFormat === 'string' && ev.data.autoFormat
            ? (ev.data.autoFormat as TargetId)
            : undefined;
        void applyExtensionResolvedMedia(
          ev.data.resolved as ExtensionResolvedMedia,
          String((ev.data.resolved as ExtensionResolvedMedia).postUrl || ''),
          autoFmt,
        );
        return;
      }
      if (ev.data.type === 'IRUJO_INSPECT_URL' && typeof ev.data.url === 'string') {
        const autoFmt =
          typeof ev.data.autoFormat === 'string' && ev.data.autoFormat
            ? (ev.data.autoFormat as TargetId)
            : undefined;
        const cookies = typeof ev.data.cookies === 'string' ? ev.data.cookies : undefined;
        void handleInspectUrl(ev.data.url, autoFmt, cookies);
      }
    };
    const pingExtension = () => {
      window.postMessage({ type: 'IRUJO_PING_EXTENSION' }, '*');
    };
    window.addEventListener('irujo-extension-ready', onReady);
    window.addEventListener('message', onMessage);
    window.addEventListener('focus', pingExtension);
    pingExtension();
    window.postMessage({ type: 'IRUJO_APP_READY' }, '*');
    return () => {
      window.removeEventListener('irujo-extension-ready', onReady);
      window.removeEventListener('message', onMessage);
      window.removeEventListener('focus', pingExtension);
    };
  }, [addFilesToBatch, applyExtensionResolvedMedia, handleInspectUrl, showStatus]);

  // Support deep-link ?capture=<url> or ?extWindow=1 from Chrome Extension
  const initialCaptureHandledRef = useRef(false);
  useEffect(() => {
    if (initialCaptureHandledRef.current) return;
    initialCaptureHandledRef.current = true;
    const params = new URLSearchParams(window.location.search);
    const captureParam = (params.get('capture') || params.get('url') || '').trim();
    const isExtWin = params.get('extWindow') === '1';
    if (captureParam && /^https?:\/\//i.test(captureParam)) {
      window.history.replaceState({}, '', window.location.pathname);
      void handleInspectUrl(captureParam);
    } else if (isExtWin) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [handleInspectUrl]);

  // Paste images, files, or video URLs from clipboard (Ctrl+V)
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;

      const items = e.clipboardData?.items;
      if (items) {
        const pastedFiles: File[] = [];
        for (const item of Array.from(items)) {
          if (item.kind === 'file') {
            const file = item.getAsFile();
            if (file) {
              const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '-');
              const renamed =
                file.name === 'image.png'
                  ? new File([file], `Pegado_${stamp}.png`, { type: file.type })
                  : file;
              pastedFiles.push(renamed);
            }
          }
        }
        if (pastedFiles.length > 0) {
          addFilesToBatch(pastedFiles);
          showStatus(`${pastedFiles.length} archivo(s) pegado(s) al lote.`, 'success');
          return;
        }
      }

      const pastedText = e.clipboardData?.getData('text/plain') || '';
      const url = extractHttpUrlFromText(pastedText);
      if (url) {
        handleInspectUrl(url);
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, [addFilesToBatch, handleInspectUrl, showStatus]);

  const executeConversion = useCallback(
    async (targetId: TargetId, overrideFiles?: File[]) => {
      const filesToProcess = overrideFiles ?? loadedFiles;
      if (filesToProcess.length === 0) {
        if (remoteMedia && !isConverting) {
          await executeRemoteTarget(remoteMedia, targetId);
        }
        return;
      }
      if (isConverting) return;

      setIsConverting(true);
      showStatus(`Preparando conversión (${targetId.toUpperCase()})...`, 'loading');

      try {
        const { outputs, transcripts } = await runConversionBatch(
          filesToProcess,
          targetId,
          settings,
          (msg) => showStatus(msg, 'loading'),
        );

        if (outputs.length === 0) {
          showStatus('No se generaron archivos para esa combinación.', 'error');
          return;
        }

        const timeLabel = new Date().toLocaleTimeString('es-AR', {
          hour: '2-digit',
          minute: '2-digit',
        });

        // If this produced transcription(s), open the interactive editor modal on the first one
        if (transcripts.length > 0) {
          setLastTranscript(transcripts[0]);
          setActiveTranscript(transcripts[0]);
        }

        if (outputs.length === 1 || !settings.autoZip) {
          for (const item of outputs) {
            // Skip auto-download if transcript modal opened for single transcript so user can edit first,
            // while still recording it in session history for instant download.
            if (transcripts.length === 0) {
              triggerDownloadBlob(item.blob, item.name);
            }
            setHistory((prev) => [
              {
                id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                name: item.name,
                size: item.blob.size,
                targetLabel: targetId.toUpperCase(),
                createdAt: timeLabel,
                blob: item.blob,
              },
              ...prev.slice(0, 7),
            ]);
          }
        } else {
          const zip = new JSZip();
          outputs.forEach((item) => zip.file(item.name, item.blob));
          const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
          const zipName = `${getBaseName(filesToProcess[0].name)} (convertidos).zip`;
          triggerDownloadBlob(zipBlob, zipName);
          setHistory((prev) => [
            {
              id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              name: zipName,
              size: zipBlob.size,
              targetLabel: 'ZIP',
              createdAt: timeLabel,
              blob: zipBlob,
            },
            ...prev.slice(0, 7),
          ]);
        }

        showStatus(
          transcripts.length > 0
            ? 'Transcripción lista para revisar y exportar.'
            : `Listo: ${outputs.length} archivo(s) convertido(s).`,
          'success',
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Error durante la conversión.';
        console.error(err);
        showStatus(message, 'error');
      } finally {
        setIsConverting(false);
      }
    },
    [executeRemoteTarget, isConverting, loadedFiles, remoteMedia, settings, showStatus],
  );

  // --- SCREENSHOT TOOL (Pestaña / Ventana / Pantalla, captura inmediata para recortar) ---
  const handleStartScreenshot = async (surface: 'browser' | 'window' | 'monitor') => {
    setShowScreenshotMenu(false);
    let stream: MediaStream | null = null;
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.style.position = 'fixed';
    video.style.left = '-9999px';
    video.style.top = '-9999px';
    video.style.width = '4px';
    video.style.height = '4px';
    video.style.opacity = '0.001';
    video.style.pointerEvents = 'none';

    const hasNonBlackContent = (source: CanvasImageSource, w: number, h: number): boolean => {
      if (!w || !h) return false;
      const probe = document.createElement('canvas');
      probe.width = 48;
      probe.height = 27;
      const pCtx = probe.getContext('2d', { willReadFrequently: true });
      if (!pCtx) return true;
      pCtx.drawImage(source, 0, 0, 48, 27);
      const data = pCtx.getImageData(0, 0, 48, 27).data;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] > 5 || data[i + 1] > 5 || data[i + 2] > 5) {
          return true;
        }
      }
      return false;
    };

    try {
      stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          displaySurface: surface,
        } as MediaTrackConstraints,
        audio: false,
      });

      const videoTrack = stream.getVideoTracks()[0];
      document.body.appendChild(video);
      video.srcObject = stream;

      await new Promise<void>((resolve) => {
        if (video.readyState >= 2) {
          resolve();
          return;
        }
        const onReady = () => {
          video.removeEventListener('loadeddata', onReady);
          resolve();
        };
        video.addEventListener('loadeddata', onReady);
        setTimeout(resolve, 1200);
      });

      await video.play().catch(() => {});

      const ImageCaptureCtor = (
        window as unknown as {
          ImageCapture?: new (track: MediaStreamTrack) => { grabFrame: () => Promise<ImageBitmap> };
        }
      ).ImageCapture;

      let capturedSource: CanvasImageSource | null = null;
      let width = 0;
      let height = 0;

      // Retry briefly until the browser tab/window delivers an actual non-black frame
      for (let attempt = 0; attempt < 10; attempt++) {
        if (ImageCaptureCtor && videoTrack) {
          try {
            const ic = new ImageCaptureCtor(videoTrack);
            const bitmap = await ic.grabFrame();
            if (bitmap.width > 0 && bitmap.height > 0 && hasNonBlackContent(bitmap, bitmap.width, bitmap.height)) {
              capturedSource = bitmap;
              width = bitmap.width;
              height = bitmap.height;
              break;
            }
            if (!capturedSource && bitmap.width > 0) {
              capturedSource = bitmap;
              width = bitmap.width;
              height = bitmap.height;
            } else {
              bitmap.close();
            }
          } catch {
            // fallback to <video> frame
          }
        }

        if (video.videoWidth > 0 && video.videoHeight > 0) {
          if (hasNonBlackContent(video, video.videoWidth, video.videoHeight)) {
            capturedSource = video;
            width = video.videoWidth;
            height = video.videoHeight;
            break;
          }
          if (!capturedSource) {
            capturedSource = video;
            width = video.videoWidth;
            height = video.videoHeight;
          }
        }

        await new Promise((r) => setTimeout(r, 150));
      }

      if (!capturedSource || width === 0 || height === 0) {
        showStatus('No se pudo capturar imagen de esa fuente. Probá nuevamente.', 'error');
        return;
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.drawImage(capturedSource, 0, 0, width, height);
      }
      if ('close' in capturedSource && typeof capturedSource.close === 'function') {
        capturedSource.close();
      }

      const dataUrl = canvas.toDataURL('image/png');
      setCapturedScreenshot({ dataUrl, width, height });
    } catch {
      // User cancelled picker
    } finally {
      stream?.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
      video.remove();
    }
  };

  // --- SCREEN RECORDER (Option 3, WhatsApp profiles only) ---
  const stopRecordingTimer = () => {
    if (timerIntervalRef.current) {
      window.clearInterval(timerIntervalRef.current);
      timerIntervalRef.current = null;
    }
  };

  const handleStartRecording = async () => {
    setShowRecorderPopover(false);
    const profile = WHATSAPP_PROFILES.find((p) => p.id === recProfileId) || WHATSAPP_PROFILES[0];
    const isAudioOnly = profile.kind === 'audio';

    try {
      let displayStream: MediaStream | null = null;
      let micStream: MediaStream | null = null;
      let audioCtx: AudioContext | null = null;
      let finalStream: MediaStream;

      const needsDisplayStream = !isAudioOnly || recWithSysAudio;

      if (needsDisplayStream) {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: isAudioOnly
            ? true
            : {
                width: { ideal: profile.width, max: profile.width },
                height: { ideal: profile.height, max: profile.height },
                frameRate: { ideal: profile.fps, max: profile.fps },
              },
          audio: recWithSysAudio
            ? {
                echoCancellation: false,
                noiseSuppression: false,
                autoGainControl: false,
              }
            : false,
        });
      }

      const hasSystemAudioTrack =
        Boolean(displayStream) && recWithSysAudio && (displayStream?.getAudioTracks().length || 0) > 0;

      if (isAudioOnly && !hasSystemAudioTrack && !recWithMic) {
        displayStream?.getTracks().forEach((t) => t.stop());
        showStatus('No se detectó pista de audio para grabar.', 'error');
        return;
      }

      if (recWithMic) {
        try {
          micStream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: false,
              sampleRate: 44100,
              channelCount: 1,
            },
          });
        } catch {
          if (isAudioOnly && !hasSystemAudioTrack) {
            displayStream?.getTracks().forEach((t) => t.stop());
            showStatus('No se pudo acceder al micrófono.', 'error');
            return;
          }
        }
      }

      const videoTracks = isAudioOnly ? [] : displayStream?.getVideoTracks() || [];
      if (isAudioOnly && displayStream) {
        // Stop unneeded video track in solo-audio mode so browser doesn't hold screen capture frame
        displayStream.getVideoTracks().forEach((t) => t.stop());
      }

      if (hasSystemAudioTrack && micStream && displayStream) {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioCtx = new AudioCtx({ sampleRate: 44100, latencyHint: 'playback' });
        if (audioCtx.state === 'suspended') {
          await audioCtx.resume();
        }
        const dest = audioCtx.createMediaStreamDestination();
        const sysSrc = audioCtx.createMediaStreamSource(
          new MediaStream(displayStream.getAudioTracks()),
        );
        const micSrc = audioCtx.createMediaStreamSource(micStream);
        sysSrc.connect(dest);
        micSrc.connect(dest);
        finalStream = new MediaStream([...videoTracks, ...dest.stream.getAudioTracks()]);
      } else if (micStream) {
        finalStream = new MediaStream([...videoTracks, ...micStream.getAudioTracks()]);
      } else if (hasSystemAudioTrack && displayStream) {
        finalStream = new MediaStream([...videoTracks, ...displayStream.getAudioTracks()]);
      } else {
        finalStream = new MediaStream([...videoTracks]);
      }

      const preferredMimes = isAudioOnly
        ? ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']
        : [
            'video/mp4;codecs=avc1,mp4a.40.2',
            'video/mp4',
            'video/webm;codecs=vp8,opus',
            'video/webm',
          ];
      const mimeType =
        preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) ||
        (isAudioOnly ? 'audio/webm' : 'video/webm');

      recordedChunksRef.current = [];
      recordedBytesRef.current = 0;
      recordingPausedRef.current = false;
      recElapsedRef.current = 0;
      setRecElapsedSeconds(0);
      setRecEstimatedBytes(0);
      setIsRecordingPaused(false);

      const recorder = new MediaRecorder(
        finalStream,
        isAudioOnly
          ? { mimeType, audioBitsPerSecond: profile.audioBitsPerSecond }
          : {
              mimeType,
              videoBitsPerSecond: profile.videoBitsPerSecond,
              audioBitsPerSecond: profile.audioBitsPerSecond,
            },
      );

      mediaRecorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
          recordedBytesRef.current += ev.data.size;
          setRecEstimatedBytes(recordedBytesRef.current);
        }
      };

      recorder.onstop = async () => {
        stopRecordingTimer();
        setIsRecording(false);
        setIsRecordingPaused(false);
        recordingPausedRef.current = false;

        finalStream.getTracks().forEach((t) => t.stop());
        displayStream?.getTracks().forEach((t) => t.stop());
        if (micStream) micStream.getTracks().forEach((t) => t.stop());
        if (audioCtx && audioCtx.state !== 'closed') {
          audioCtx.close().catch(() => {});
        }

        const rawBlob = new Blob(recordedChunksRef.current, { type: mimeType });
        if (rawBlob.size === 0) return;

        if (isAudioOnly) {
          const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
          let finalBlob = rawBlob;
          let finalFileName = `Grabacion_Audio_${stamp}.mp3`;
          try {
            showStatus('Convirtiendo grabación a MP3 real...', 'loading');
            finalBlob = await transcodeAudioRecordingToMp3(rawBlob, (msg) =>
              showStatus(msg, 'loading'),
            );
          } catch (err) {
            console.warn('Error codificando MP3:', err);
            finalFileName = `Grabacion_Audio_${stamp}.webm`;
          }

          const recordedFile = new File([finalBlob], finalFileName, { type: finalBlob.type });
          addFilesToBatch([recordedFile]);

          if (settings.autoSaveCapture) {
            await saveBlobWithPicker(finalBlob, finalFileName);
          }

          showStatus(
            `Grabación lista (${formatBytes(finalBlob.size)}): ${finalFileName}`,
            'success',
          );
          return;
        }

        // Open interactive auto-crop & trim modal so only the video player area is saved
        setPendingRecordedVideo({
          blob: rawBlob,
          mimeType,
          profile,
          durationHintSeconds: Math.max(1, recElapsedRef.current),
        });
        showStatus('Grabación detenida. Revisá o ajustá el recorte del video.', 'success');
      };

      if (!isAudioOnly && displayStream && displayStream.getVideoTracks()[0]) {
        displayStream.getVideoTracks()[0].onended = () => {
          if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
          }
        };
      }

      recorder.start(1000);
      setIsRecording(true);
      timerIntervalRef.current = window.setInterval(() => {
        if (!recordingPausedRef.current) {
          recElapsedRef.current += 1;
          setRecElapsedSeconds(recElapsedRef.current);
        }
      }, 1000);
    } catch {
      // User cancelled picker
    }
  };

  const handleExportPendingRecordedVideo = async (request: VideoExportRequest) => {
    if (!pendingRecordedVideo || isExportingRecordedVideo) return;
    setIsExportingRecordedVideo(true);

    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    const timeLabel = new Date().toLocaleTimeString('es-AR', {
      hour: '2-digit',
      minute: '2-digit',
    });

    try {
      let finalBlob: Blob;
      let finalFileName: string;

      if (request.format === 'mp3') {
        showStatus('Extrayendo audio MP3 limpio de la grabación...', 'loading');
        finalBlob = await transcodeAudioRecordingToMp3(
          pendingRecordedVideo.blob,
          (msg) => showStatus(msg, 'loading'),
          request.trim,
        );
        finalFileName = `Audio_Extraido_${stamp}.mp3`;
      } else {
        finalFileName = `Video_Recortado_${stamp}.mp4`;
        const needsTranscode =
          Boolean(request.crop) ||
          Boolean(request.trim) ||
          !pendingRecordedVideo.mimeType.includes('mp4');

        if (needsTranscode) {
          showStatus(
            request.crop
              ? 'Recortando área del video y optimizando MP4 para WhatsApp...'
              : 'Optimizando video a MP4 compatible con WhatsApp...',
            'loading',
          );
          finalBlob = await transcodeRecordingToWhatsAppMp4(
            pendingRecordedVideo.blob,
            pendingRecordedVideo.profile,
            (msg) => showStatus(msg, 'loading'),
            { crop: request.crop, trim: request.trim },
          );
        } else {
          finalBlob = pendingRecordedVideo.blob;
        }
      }

      const outFile = new File([finalBlob], finalFileName, { type: finalBlob.type });
      addFilesToBatch([outFile]);
      setHistory((prev) => [
        {
          id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: finalFileName,
          size: finalBlob.size,
          targetLabel: request.format.toUpperCase(),
          createdAt: timeLabel,
          blob: finalBlob,
        },
        ...prev.slice(0, 7),
      ]);

      await saveBlobWithPicker(finalBlob, finalFileName);
      setPendingRecordedVideo(null);
      showStatus(`Listo (${formatBytes(finalBlob.size)}): ${finalFileName}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al recortar o exportar el video.';
      showStatus(msg, 'error');
    } finally {
      setIsExportingRecordedVideo(false);
    }
  };

  const handleToggleRecordingPause = () => {
    const rec = mediaRecorderRef.current;
    if (!rec) return;
    if (rec.state === 'recording') {
      rec.pause();
      recordingPausedRef.current = true;
      setIsRecordingPaused(true);
    } else if (rec.state === 'paused') {
      rec.resume();
      recordingPausedRef.current = false;
      setIsRecordingPaused(false);
    }
  };

  const handleStopRecording = () => {
    const rec = mediaRecorderRef.current;
    if (rec && rec.state !== 'inactive') {
      rec.stop();
    }
  };

  const handleExportStandaloneHtml = async () => {
    if (isExportingHtml) return;
    setIsExportingHtml(true);
    showStatus('Compilando versión HTML autónoma para descargar...', 'loading');
    try {
      const res = await fetch('/api/export-html');
      if (!res.ok) {
        throw new Error('No se pudo generar el HTML.');
      }
      const htmlText = await res.text();
      if (
        htmlText.includes('Action required to load your app') ||
        htmlText.includes('Authenticate in new window')
      ) {
        throw new Error(
          'Tu navegador bloqueó la cookie en vista previa. Abrí la app en pestaña propia y descargalo desde ahí.',
        );
      }
      const htmlBlob = new Blob([htmlText], { type: 'text/html;charset=utf-8' });
      triggerDownloadBlob(htmlBlob, 'Irujo_Legal_FILE_Converter.html');
      showStatus('HTML autónomo descargado. Abrilo en tu navegador para usarlo.', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error descargando HTML.';
      showStatus(msg, 'error');
    } finally {
      setIsExportingHtml(false);
    }
  };

  const handleExportNetlifyZip = async () => {
    if (isExportingNetlifyZip) return;
    setIsExportingNetlifyZip(true);
    showStatus('Compilando paquete PWA listo para Netlify Drop...', 'loading');
    try {
      const res = await fetch('/api/export-netlify-zip');
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (!res.ok || ctype.includes('text/html')) {
        throw new Error(
          'No se pudo descargar el ZIP desde vista previa. Abrí la app en pestaña propia y volvé a intentarlo.',
        );
      }
      const zipBlob = await res.blob();
      triggerDownloadBlob(zipBlob, 'Irujo_Legal_Tools_Netlify_PWA.zip');
      showStatus(
        'ZIP listo. Descomprimilo y arrastrá la carpeta en app.netlify.com/drop.',
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error generando ZIP para Netlify.';
      showStatus(msg, 'error');
    } finally {
      setIsExportingNetlifyZip(false);
    }
  };

  const handleOpenFileEditor = useCallback(
    (file: File) => {
      const lower = file.name.toLowerCase();
      const isImg =
        file.type.startsWith('image/') || /\.(jpg|jpeg|png|webp|gif|bmp)$/i.test(lower);
      const isVid =
        file.type.startsWith('video/') || /\.(mp4|webm|mov|mkv|avi)$/i.test(lower);

      if (isImg) {
        const reader = new FileReader();
        reader.onload = () => {
          const dataUrl = typeof reader.result === 'string' ? reader.result : '';
          if (!dataUrl) return;
          const img = new Image();
          img.onload = () => {
            setCapturedScreenshot({
              dataUrl,
              width: img.naturalWidth || 1280,
              height: img.naturalHeight || 720,
            });
          };
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
        return;
      }

      if (isVid) {
        const objUrl = URL.createObjectURL(file);
        const probe = document.createElement('video');
        probe.preload = 'metadata';
        probe.src = objUrl;
        probe.onloadedmetadata = () => {
          const dur = Number.isFinite(probe.duration) ? Math.max(1, Math.round(probe.duration)) : 10;
          URL.revokeObjectURL(objUrl);
          setPendingRecordedVideo({
            blob: file,
            mimeType: file.type || 'video/mp4',
            profile: WHATSAPP_PROFILES[0],
            durationHintSeconds: dur,
          });
        };
        probe.onerror = () => {
          URL.revokeObjectURL(objUrl);
          setPendingRecordedVideo({
            blob: file,
            mimeType: file.type || 'video/mp4',
            profile: WHATSAPP_PROFILES[0],
            durationHintSeconds: 10,
          });
        };
      }
    },
    [],
  );

  const handleExportChromeExtension = async () => {
    if (isExportingChromeExtension) return;
    setIsExportingChromeExtension(true);
    showStatus('Armando ZIP oficial de la extensión Chrome...', 'loading');
    try {
      const zipBlob = await buildClientExtensionZipBlob();
      triggerDownloadBlob(zipBlob, 'Irujo_Legal_Tools_Extension_Chrome.zip');
      showStatus(
        'Extensión v1.9.2 descargada (.zip). Descomprimila y cargala en chrome://extensions.',
        'success',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error generando la extensión Chrome.';
      showStatus(msg, 'error');
    } finally {
      setIsExportingChromeExtension(false);
    }
  };

  const extUpToDate =
    isChromeExtensionInstalled && isExtensionVersionAtLeast(extensionVersion, '1.9.2');

  const handleFluidInstallApp = async () => {
    if (isAppInstalled) {
      showStatus(
        'Irujo Legal Tools ya está instalada como aplicación. Podés fijarla en la barra de tareas.',
        'success',
      );
      return;
    }
    if (isAppInstallable) {
      const ok = await installPWA();
      if (ok) {
        showStatus('¡Irujo Legal Tools quedó instalada en tu PC!', 'success');
      }
      return;
    }
    setExtensionAutoDownloaded(false);
    setInstallModalTab('app');
    setShowInstallModal(true);
  };

  const handleFluidInstallExtension = () => {
    setInstallModalTab('extension');
    if (extUpToDate) {
      setExtensionAutoDownloaded(false);
      setShowInstallModal(true);
      return;
    }
    navigator.clipboard?.writeText('chrome://extensions').catch(() => {});
    setExtensionAutoDownloaded(true);
    setShowInstallModal(true);
    void handleExportChromeExtension();
  };

  const activeProfile = WHATSAPP_PROFILES.find((p) => p.id === recProfileId) || WHATSAPP_PROFILES[0];
  const activeProfileLabel = activeProfile.shortLabel;

  return (
    <div className="h-screen w-screen flex flex-col bg-slate-950 text-slate-100 overflow-hidden select-none">
      {/* Header Institucional */}
      <header className="bg-slate-900 border-b border-slate-800 px-5 py-3 flex items-center justify-between gap-4 z-30 shrink-0">
        <div className="flex items-center gap-3 min-w-0 lg:w-[19rem] shrink-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-800 via-emerald-700 to-teal-600 text-white flex items-center justify-center border border-emerald-400/20 shadow-lg shadow-emerald-950/50 shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div className="min-w-0 hidden sm:block">
            <div className="flex items-center gap-2">
              <h1 className="text-sm sm:text-base font-bold tracking-tight text-white truncate font-display">
                Irujo Legal Tools
              </h1>
              <span className="text-[11px] font-bold text-emerald-400 tracking-wide whitespace-nowrap">
                · Suite Jurídica
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate">
              Conversor universal y descarga multimedia
            </p>
          </div>
        </div>

        {/* Left-aligned above canvas: Fluid App & Extension installers */}
        <div className="flex items-center gap-2 mr-auto shrink-0">
          <button
            type="button"
            onClick={handleFluidInstallApp}
            title={
              isAppInstalled
                ? 'App instalada en modo escritorio'
                : isAppInstallable
                  ? 'Instalar app en Windows con 1 clic'
                  : 'Instalar Irujo Legal Tools como aplicación de escritorio'
            }
            className={`px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 border ${
              isAppInstalled
                ? 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-200 border-emerald-500/40'
                : 'bg-emerald-600/20 hover:bg-emerald-600/35 text-emerald-300 border-emerald-500/40'
            }`}
          >
            {isAppInstalled ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <MonitorDown className="w-3.5 h-3.5 text-emerald-400" />
            )}
            <span>{isAppInstalled ? 'App instalada ✓' : 'Instalar App'}</span>
          </button>

          <button
            type="button"
            onClick={handleFluidInstallExtension}
            title={
              isChromeExtensionInstalled
                ? extUpToDate
                  ? `Extensión Chrome v${extensionVersion} activa: puente ancho listo para YouTube, Facebook e Instagram`
                  : `Extensión v${extensionVersion} detectada: actualizala en 1 clic a v1.9.0`
                : 'Descargar extensión y copiar acceso a chrome://extensions en 1 clic'
            }
            className={`px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0 border ${
              isChromeExtensionInstalled
                ? extUpToDate
                  ? 'bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-200 border-emerald-500/40'
                  : 'bg-amber-600/20 hover:bg-amber-600/30 text-amber-200 border-amber-500/40'
                : 'bg-violet-600/20 hover:bg-violet-600/35 text-violet-200 border-violet-500/40'
            }`}
          >
            <Puzzle
              className={`w-3.5 h-3.5 ${
                isChromeExtensionInstalled
                  ? extUpToDate
                    ? 'text-emerald-400'
                    : 'text-amber-400'
                  : 'text-violet-400'
              }`}
            />
            <span>
              {isChromeExtensionInstalled
                ? extUpToDate
                  ? `Extensión v${extensionVersion} ✓`
                  : `Actualizar Ext. (v${extensionVersion})`
                : 'Instalar Extensión'}
            </span>
          </button>
        </div>

        {/* Top Bar Right Actions */}
        <div className="flex items-center gap-2 relative shrink-0">

          {import.meta.env.DEV && (
            <button
              type="button"
              disabled={isExportingHtml}
              onClick={handleExportStandaloneHtml}
              title="Descargar versión en HTML autónoma para probar en tu PC (este botón no aparece en la versión final)"
              className="bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-amber-300 border border-amber-500/35 px-3 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              {isExportingHtml ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FileCode2 className="w-3.5 h-3.5" />
              )}
              <span>{isExportingHtml ? 'Generando HTML...' : 'Descargar HTML'}</span>
            </button>
          )}

          {/* Screenshot Dropdown Trigger (solo 2 opciones: 0s y 5s) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowRecorderPopover(false);
                setShowScreenshotMenu((v) => !v);
              }}
              className="bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <Camera className="w-4 h-4 text-emerald-400" />
              <span>Screenshot</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {showScreenshotMenu && (
              <div className="absolute right-0 top-12 w-64 bg-slate-900 border border-slate-700 rounded-xl p-1.5 shadow-2xl z-50 space-y-0.5">
                <button
                  type="button"
                  onClick={() => handleStartScreenshot('browser')}
                  className="w-full text-left px-3 py-2 rounded-lg text-xs text-slate-200 hover:bg-slate-800 cursor-pointer flex items-center gap-2.5"
                >
                  <PanelTop className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Pestaña del navegador</div>
                    <div className="text-[10px] text-slate-400">Trae la vista completa para recortar</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleStartScreenshot('window')}
                  className="w-full text-left px-3 py-2 rounded-lg text-xs text-slate-200 hover:bg-slate-800 cursor-pointer flex items-center gap-2.5"
                >
                  <AppWindow className="w-4 h-4 text-sky-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Ventana</div>
                    <div className="text-[10px] text-slate-400">Captura una aplicación abierta</div>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => handleStartScreenshot('monitor')}
                  className="w-full text-left px-3 py-2 rounded-lg text-xs text-slate-200 hover:bg-slate-800 cursor-pointer flex items-center gap-2.5"
                >
                  <Monitor className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <div className="font-semibold text-white">Pantalla completa</div>
                    <div className="text-[10px] text-slate-400">Todo el monitor visible</div>
                  </div>
                </button>
              </div>
            )}
          </div>

          {/* Recorder Trigger (WhatsApp video + Solo Audio MP3) */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                setShowScreenshotMenu(false);
                if (isRecording) {
                  handleStopRecording();
                } else {
                  setShowRecorderPopover((v) => !v);
                }
              }}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold transition cursor-pointer flex items-center gap-2 whitespace-nowrap shrink-0 border ${
                isRecording
                  ? 'bg-red-950/90 hover:bg-red-900 text-red-100 border-red-500'
                  : 'bg-emerald-600 hover:bg-emerald-500 text-white border-emerald-500 shadow-lg shadow-emerald-950/40'
              }`}
            >
              <Video className="w-4 h-4" />
              <span>{isRecording ? 'Detener Grabación' : 'Grabar Pantalla'}</span>
            </button>

            {showRecorderPopover && !isRecording && (
              <ScreenRecorderPopover
                withMic={recWithMic}
                withSystemAudio={recWithSysAudio}
                profileId={recProfileId}
                onChangeMic={setRecWithMic}
                onChangeSystemAudio={setRecWithSysAudio}
                onChangeProfile={setRecProfileId}
                onStart={handleStartRecording}
                onClose={() => setShowRecorderPopover(false)}
              />
            )}
          </div>
        </div>
      </header>

      {/* Main Layout */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left Sidebar */}
        <aside className="w-full lg:w-80 bg-slate-900 border-r border-slate-800 flex flex-col min-h-0 overflow-y-auto shrink-0 divide-y divide-slate-800">
          {/* Section 1: Lote en Mesa */}
          <section className="p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                Lote en Mesa
              </span>
              <span className="text-xs font-mono tabular-nums text-emerald-400 font-semibold">
                {remoteMedia && loadedFiles.length === 0
                  ? '1 enlace web'
                  : `${loadedFiles.length} ${loadedFiles.length === 1 ? 'archivo' : 'archivos'}`}
              </span>
            </div>

            <div className="max-h-40 overflow-y-auto space-y-1.5 pr-1">
              {remoteMedia && loadedFiles.length === 0 ? (
                <div className="bg-slate-950 border border-emerald-500/35 p-2.5 rounded-xl space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-white line-clamp-2" title={remoteMedia.title}>
                        {remoteMedia.title}
                      </p>
                      <span className="text-[10px] text-emerald-400 font-mono">
                        {remoteMedia.extractor}
                        {remoteMedia.durationSeconds
                          ? ` · ${formatTimer(remoteMedia.durationSeconds)}`
                          : ''}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setRemoteMedia(null)}
                      className="text-slate-500 hover:text-red-400 p-1 cursor-pointer shrink-0"
                      title="Quitar enlace"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <div className="space-y-1">
                    <label className="text-[10px] text-slate-400 block">
                      Calidad al bajar MP4:
                    </label>
                    <select
                      value={remoteQuality}
                      onChange={(e) => setRemoteQuality(e.target.value as MediaDownloadQuality)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-200 focus:outline-none focus:border-emerald-500"
                    >
                      <option value="720">720p (Ideal WhatsApp)</option>
                      <option value="1080">1080p (Alta Nitidez)</option>
                      <option value="best">Máxima disponible</option>
                    </select>
                  </div>
                </div>
              ) : loadedFiles.length === 0 ? (
                <p className="text-[11px] text-slate-500 py-2 text-center">
                  Arrastrá archivos o pegá un enlace de video para comenzar.
                </p>
              ) : (
                loadedFiles.map((f, idx) => {
                  const low = f.name.toLowerCase();
                  const canEditCrop =
                    f.type.startsWith('image/') ||
                    f.type.startsWith('video/') ||
                    /\.(jpg|jpeg|png|webp|gif|bmp|mp4|webm|mov|mkv|avi)$/i.test(low);
                  return (
                    <div
                      key={`${f.name}-${f.size}-${idx}`}
                      className="flex items-center justify-between bg-slate-950 border border-slate-800 px-2.5 py-1.5 rounded-lg"
                    >
                      <div className="min-w-0 flex-1 pr-2">
                        <p className="text-xs font-medium text-slate-200 truncate" title={f.name}>
                          {f.name}
                        </p>
                        <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                          {formatBytes(f.size)}
                        </span>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => triggerDownloadBlob(f, f.name)}
                          className="text-slate-400 hover:text-sky-300 p-1 cursor-pointer"
                          title="Guardar copia directa del archivo"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        {canEditCrop && (
                          <button
                            type="button"
                            onClick={() => handleOpenFileEditor(f)}
                            className="text-slate-400 hover:text-emerald-300 p-1 cursor-pointer"
                            title="Recortar o editar archivo"
                          >
                            <Scissors className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() =>
                            setLoadedFiles((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="text-slate-500 hover:text-red-400 p-1 cursor-pointer"
                          title="Quitar archivo"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => {
                  if (fileInputRef.current) {
                    fileInputRef.current.value = '';
                    fileInputRef.current.click();
                  }
                }}
                className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-semibold py-2 rounded-xl border border-slate-700 transition cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5 text-emerald-400" />
                <span>Agregar</span>
              </button>
              <button
                type="button"
                disabled={loadedFiles.length === 0}
                onClick={() => setLoadedFiles([])}
                className="bg-slate-800 hover:bg-red-950/60 disabled:opacity-40 text-slate-400 hover:text-red-300 text-xs px-3 py-2 rounded-xl border border-slate-700 transition cursor-pointer"
                title="Vaciar lote"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </section>

          {/* Section 2: Ajustes de Conversión */}
          <section className="p-4 space-y-3">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 block">
              Ajustes de Conversión
            </span>

            <div className="space-y-1">
              <div className="flex justify-between text-xs text-slate-300">
                <span>Calidad / Compresión</span>
                <span className="font-mono tabular-nums text-emerald-400 font-semibold">
                  {settings.quality}%
                </span>
              </div>
              <input
                type="range"
                min={30}
                max={100}
                value={settings.quality}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, quality: parseInt(e.target.value, 10) }))
                }
                className="w-full accent-emerald-500 cursor-pointer bg-slate-800 h-1.5 rounded-lg"
              />
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-slate-300 block">
                Resolución PDF a Imagen
              </label>
              <select
                value={settings.dpiScale}
                onChange={(e) =>
                  setSettings((s) => ({ ...s, dpiScale: parseFloat(e.target.value) }))
                }
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              >
                <option value={1.5}>150 DPI (Ligero)</option>
                <option value={2.0}>200 DPI (Estándar Alta Nitidez)</option>
                <option value={3.0}>300 DPI (Impresión / Pericial)</option>
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] text-slate-300 block">
                Estilo de Transcripción
              </label>
              <select
                value={settings.transcriptionMode}
                onChange={(e) =>
                  setSettings((s) => ({
                    ...s,
                    transcriptionMode: e.target.value as TranscriptionMode,
                  }))
                }
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-2 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              >
                <option value="literal">Literal judicial (verbatim)</option>
                <option value="timestamps">Con marcas de tiempo [MM:SS]</option>
                <option value="clean">Párrafos limpios por hablante</option>
              </select>
            </div>

            <div className="pt-2 border-t border-slate-800/80 space-y-2">
              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[11px] text-slate-300">Unificar imágenes en 1 PDF</span>
                <input
                  type="checkbox"
                  checked={settings.mergeImagesToPdf}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, mergeImagesToPdf: e.target.checked }))
                  }
                  className="accent-emerald-500 w-4 h-4 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[11px] text-slate-300">Empaquetar múltiples en .ZIP</span>
                <input
                  type="checkbox"
                  checked={settings.autoZip}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, autoZip: e.target.checked }))
                  }
                  className="accent-emerald-500 w-4 h-4 cursor-pointer"
                />
              </label>

              <label className="flex items-center justify-between cursor-pointer">
                <span className="text-[11px] text-slate-300">
                  Guardar grabaciones al detener
                </span>
                <input
                  type="checkbox"
                  checked={settings.autoSaveCapture}
                  onChange={(e) =>
                    setSettings((s) => ({ ...s, autoSaveCapture: e.target.checked }))
                  }
                  className="accent-emerald-500 w-4 h-4 cursor-pointer"
                />
              </label>
            </div>

            <div className="pt-2 border-t border-slate-800/80 space-y-1">
              <label className="text-[10px] text-slate-400 block">
                Servidor para descargas web (opcional para Netlify)
              </label>
              <input
                type="url"
                value={backendUrlInput}
                onChange={(e) => {
                  const val = e.target.value;
                  setBackendUrlInput(val);
                  setSavedBackendBaseUrl(val);
                }}
                placeholder="Automático (o URL https://...)"
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2 py-1 text-[11px] text-slate-200 placeholder-slate-600 focus:outline-none focus:border-emerald-500 select-text"
              />
            </div>
          </section>

          {/* Section 3: Historial de Sesión */}
          <section className="p-4 space-y-2.5 flex-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-emerald-400" />
                <span>Salidas Recientes</span>
              </span>
              {lastTranscript && (
                <button
                  type="button"
                  onClick={() => setActiveTranscript(lastTranscript)}
                  className="text-[11px] font-semibold text-emerald-400 hover:text-emerald-300 cursor-pointer flex items-center gap-1"
                >
                  <FileAudio className="w-3 h-3" />
                  <span>Ver texto</span>
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                Tus archivos convertidos aparecerán aquí para volver a descargarlos al instante.
              </p>
            ) : (
              <div className="space-y-1.5">
                {history.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-2 bg-slate-950 border border-slate-800 px-2.5 py-2 rounded-lg"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-medium text-slate-200 truncate" title={item.name}>
                        {item.name}
                      </p>
                      <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                        {item.targetLabel} · {formatBytes(item.size)} · {item.createdAt}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => saveBlobWithPicker(item.blob, item.name)}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-emerald-600 text-slate-300 hover:text-white transition cursor-pointer shrink-0"
                      title="Descargar nuevamente"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>
        </aside>

        {/* Central Radial Workspace */}
        <main className="flex-1 checkerboard flex flex-col min-h-0 overflow-hidden relative">
          {isRecording && (
            <LiveRecordingBar
              elapsedSeconds={recElapsedSeconds}
              estimatedBytes={recEstimatedBytes}
              isPaused={isRecordingPaused}
              isAudioOnly={activeProfile.kind === 'audio'}
              profileLabel={activeProfileLabel}
              onTogglePause={handleToggleRecordingPause}
              onStop={handleStopRecording}
            />
          )}

          <RadialWorkspace
            loadedFiles={loadedFiles}
            remoteMedia={remoteMedia}
            compatibleTargets={compatibleTargets}
            isConverting={isConverting}
            isInspectingUrl={isInspectingUrl}
            onTriggerFilePicker={() => {
              if (fileInputRef.current) {
                fileInputRef.current.value = '';
                fileInputRef.current.click();
              }
            }}
            onDropFiles={(files, autoTargetId) => {
              const incoming = Array.from(files);
              addFilesToBatch(incoming);
              if (autoTargetId) {
                executeConversion(autoTargetId, incoming);
              }
            }}
            onSubmitUrl={(url, autoTargetId) => handleInspectUrl(url, autoTargetId)}
            onClearRemoteMedia={() => setRemoteMedia(null)}
            onSelectTarget={(targetId) => executeConversion(targetId)}
          />

          {/* Status Toast */}
          {statusBanner && (
            <div
              className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-30 bg-slate-900 border px-4 py-2.5 rounded-xl shadow-2xl flex items-start gap-2.5 text-xs max-w-[min(92%,38rem)] ${
                statusBanner.kind === 'error'
                  ? 'border-red-500/50 text-red-200'
                  : 'border-emerald-500/40 text-slate-100'
              }`}
            >
              {statusBanner.kind === 'loading' && (
                <Loader2 className="w-4 h-4 text-emerald-400 animate-spin shrink-0 mt-0.5" />
              )}
              {statusBanner.kind === 'success' && (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              )}
              {statusBanner.kind === 'error' && (
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              )}
              <span className="whitespace-normal break-words leading-relaxed select-text">
                {statusBanner.text}
              </span>
              {statusBanner.kind !== 'loading' && (
                <button
                  type="button"
                  onClick={() => setStatusBanner(null)}
                  className="text-slate-400 hover:text-white ml-1 cursor-pointer shrink-0 mt-0.5"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}
        </main>
      </div>

      {/* Hidden File Input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            addFilesToBatch(e.target.files);
          }
        }}
        className="sr-only"
      />

      {/* Modals */}
      {capturedScreenshot && (
        <ScreenshotModal
          imageDataUrl={capturedScreenshot.dataUrl}
          initialWidth={capturedScreenshot.width}
          initialHeight={capturedScreenshot.height}
          onClose={() => setCapturedScreenshot(null)}
          onAddToBatch={(file) => addFilesToBatch([file])}
          onNotify={(msg) => showStatus(msg, 'success')}
        />
      )}

      {activeTranscript && (
        <TranscriptionModal
          session={activeTranscript}
          onClose={() => setActiveTranscript(null)}
          onNotify={(msg) => showStatus(msg, 'success')}
        />
      )}

      {pendingRecordedVideo && (
        <VideoCropModal
          recordedBlob={pendingRecordedVideo.blob}
          durationHintSeconds={pendingRecordedVideo.durationHintSeconds}
          isExporting={isExportingRecordedVideo}
          onClose={() => {
            if (!isExportingRecordedVideo) setPendingRecordedVideo(null);
          }}
          onExport={handleExportPendingRecordedVideo}
        />
      )}

      {showInstallModal && (
        <InstallCenterModal
          initialTab={installModalTab}
          isExtensionInstalled={isChromeExtensionInstalled}
          extensionVersion={extensionVersion}
          extensionAutoDownloaded={extensionAutoDownloaded}
          onClose={() => setShowInstallModal(false)}
          onNotify={(msg) => showStatus(msg, 'success')}
          onExportHtml={import.meta.env.DEV ? handleExportStandaloneHtml : undefined}
          isExportingHtml={isExportingHtml}
          onExportNetlifyZip={import.meta.env.DEV ? handleExportNetlifyZip : undefined}
          isExportingNetlifyZip={isExportingNetlifyZip}
          onExportChromeExtension={handleExportChromeExtension}
          isExportingChromeExtension={isExportingChromeExtension}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
