import type { FileCategory, TargetDefinition, TargetId, WhatsAppProfile } from '../types/converter';

export const ALL_TARGETS: TargetDefinition[] = [
  {
    id: 'pdf',
    label: 'a PDF',
    ext: 'pdf',
    description: 'Documento PDF portátil',
    accentClass: 'text-rose-400',
    borderHoverClass: 'hover:border-rose-400',
  },
  {
    id: 'jpg',
    label: 'a JPG',
    ext: 'jpg',
    description: 'Imagen JPEG optimizada',
    accentClass: 'text-amber-400',
    borderHoverClass: 'hover:border-amber-400',
  },
  {
    id: 'png',
    label: 'a PNG',
    ext: 'png',
    description: 'Imagen sin pérdida',
    accentClass: 'text-sky-400',
    borderHoverClass: 'hover:border-sky-400',
  },
  {
    id: 'webp',
    label: 'a WEBP',
    ext: 'webp',
    description: 'Imagen web liviana',
    accentClass: 'text-teal-400',
    borderHoverClass: 'hover:border-teal-400',
  },
  {
    id: 'txt',
    label: 'a TXT',
    ext: 'txt',
    description: 'Texto plano / Transcripción',
    accentClass: 'text-slate-200',
    borderHoverClass: 'hover:border-slate-300',
  },
  {
    id: 'doc',
    label: 'a DOC',
    ext: 'doc',
    description: 'Documento OpenOffice / Word',
    accentClass: 'text-blue-400',
    borderHoverClass: 'hover:border-blue-400',
  },
  {
    id: 'xls',
    label: 'a XLS',
    ext: 'xls',
    description: 'Planilla OpenOffice / Excel',
    accentClass: 'text-emerald-400',
    borderHoverClass: 'hover:border-emerald-400',
  },
  {
    id: 'ppt',
    label: 'a PPT',
    ext: 'pptx',
    description: 'Presentación de diapositivas',
    accentClass: 'text-orange-400',
    borderHoverClass: 'hover:border-orange-400',
  },
  {
    id: 'html',
    label: 'a HTML',
    ext: 'html',
    description: 'Página web estructurada',
    accentClass: 'text-cyan-400',
    borderHoverClass: 'hover:border-cyan-400',
  },
  {
    id: 'mp4',
    label: 'a MP4',
    ext: 'mp4',
    description: 'Video MP4 compatible WhatsApp',
    accentClass: 'text-violet-400',
    borderHoverClass: 'hover:border-violet-400',
  },
  {
    id: 'avi',
    label: 'a AVI',
    ext: 'avi',
    description: 'Video contenedor AVI',
    accentClass: 'text-indigo-400',
    borderHoverClass: 'hover:border-indigo-400',
  },
  {
    id: 'flv',
    label: 'a FLV',
    ext: 'flv',
    description: 'Video Flash FLV',
    accentClass: 'text-pink-400',
    borderHoverClass: 'hover:border-pink-400',
  },
  {
    id: 'mp3',
    label: 'a MP3',
    ext: 'mp3',
    description: 'Audio MP3 comprimido real',
    accentClass: 'text-emerald-400',
    borderHoverClass: 'hover:border-emerald-400',
  },
  {
    id: 'gif',
    label: 'a GIF',
    ext: 'gif',
    description: 'GIF animado real',
    accentClass: 'text-amber-300',
    borderHoverClass: 'hover:border-amber-300',
  },
  {
    id: 'zip_pack',
    label: 'a ZIP',
    ext: 'zip',
    description: 'Paquete comprimido ZIP',
    accentClass: 'text-purple-400',
    borderHoverClass: 'hover:border-purple-400',
  },
];

export const WHATSAPP_PROFILES: WhatsAppProfile[] = [
  {
    id: 'standard_720p',
    kind: 'video',
    label: 'MP4 · Video 720p (WhatsApp)',
    shortLabel: 'MP4 · 720p',
    width: 1280,
    height: 720,
    fps: 24,
    videoBitsPerSecond: 1_100_000,
    audioBitsPerSecond: 96_000,
    description: 'MP4 fijo en 720p liviano (~8 MB/min), ideal para enviar rápido por WhatsApp.',
  },
  {
    id: 'audio_only',
    kind: 'audio',
    label: 'MP3 · Solo Audio',
    shortLabel: 'MP3 · Audio',
    width: 0,
    height: 0,
    fps: 0,
    videoBitsPerSecond: 0,
    audioBitsPerSecond: 128_000,
    description: 'Graba micrófono y/o audio del sistema y lo exporta en MP3 real.',
  },
];

export function getFileExtension(filename: string): string {
  const parts = filename.split('.');
  return parts.length > 1 ? (parts.pop() || '').toLowerCase() : '';
}

export function getBaseName(filename: string): string {
  return filename.replace(/\.[^/.]+$/, '');
}

export function classifyFileExtension(ext: string): FileCategory {
  if (['mp4', 'webm', 'mov', 'avi', 'mkv', 'flv', 'wmv', 'm4v'].includes(ext)) return 'video';
  if (['mp3', 'wav', 'ogg', 'opus', 'm4a', 'aac', 'flac', 'wma'].includes(ext)) return 'audio';
  if (ext === 'pdf') return 'pdf';
  if (['jpg', 'jpeg', 'png', 'webp', 'bmp', 'gif', 'heic', 'heif', 'avif'].includes(ext)) return 'image';
  if (['doc', 'docx', 'odt', 'rtf'].includes(ext)) return 'word';
  if (['xls', 'xlsx', 'ods', 'csv'].includes(ext)) return 'excel';
  if (['txt', 'md', 'json', 'html', 'htm', 'srt', 'xml', 'log'].includes(ext)) return 'text';
  return 'other';
}

export function getCompatibleTargets(
  files: File[],
  hasRemoteLink = false,
  remoteKind: 'video' | 'audio' | 'pdf' | 'file' = 'video',
): TargetDefinition[] {
  if (hasRemoteLink && files.length === 0) {
    if (remoteKind === 'pdf') {
      const pdfAllowed = new Set<TargetId>(['pdf', 'doc', 'txt', 'jpg', 'png', 'html']);
      return ALL_TARGETS.filter((t) => pdfAllowed.has(t.id));
    }
    if (remoteKind === 'file') {
      const fileAllowed = new Set<TargetId>(['pdf', 'doc', 'txt', 'mp4', 'mp3', 'zip_pack']);
      return ALL_TARGETS.filter((t) => fileAllowed.has(t.id));
    }
    const remoteAllowed = new Set<TargetId>(['mp4', 'mp3', 'txt', 'doc']);
    return ALL_TARGETS.filter((t) => remoteAllowed.has(t.id));
  }

  if (files.length === 0) {
    return ALL_TARGETS;
  }

  const categories = files.map((f) => classifyFileExtension(getFileExtension(f.name)));
  const uniqueCats = new Set(categories);

  const allowedByCategory: Record<FileCategory, TargetId[]> = {
    video: ['mp3', 'mp4', 'avi', 'flv', 'gif', 'txt', 'doc', 'zip_pack'],
    audio: ['mp3', 'txt', 'doc', 'zip_pack'],
    pdf: ['jpg', 'png', 'webp', 'txt', 'doc', 'html', 'ppt', 'zip_pack'],
    image: ['pdf', 'jpg', 'png', 'webp', 'ppt', 'zip_pack'],
    word: ['pdf', 'txt', 'html', 'doc', 'zip_pack'],
    excel: ['xls', 'pdf', 'txt', 'html', 'zip_pack'],
    text: ['pdf', 'doc', 'html', 'txt', 'ppt', 'zip_pack'],
    other: ['zip_pack'],
  };

  const catList = Array.from(uniqueCats);
  let intersection = new Set<TargetId>(allowedByCategory[catList[0]]);
  for (let i = 1; i < catList.length; i++) {
    const nextSet = new Set(allowedByCategory[catList[i]]);
    intersection = new Set([...intersection].filter((id) => nextSet.has(id)));
  }

  return ALL_TARGETS.filter((target) => intersection.has(target.id));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

export function formatTimer(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function triggerDownloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export async function saveBlobWithPicker(blob: Blob, suggestedName: string): Promise<boolean> {
  const win = window as unknown as {
    showSaveFilePicker?: (opts: {
      suggestedName: string;
      types?: Array<{ description: string; accept: Record<string, string[]> }>;
    }) => Promise<{
      createWritable: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }>;
    }>;
  };

  if (typeof win.showSaveFilePicker === 'function') {
    try {
      const ext = getFileExtension(suggestedName);
      const cleanMime = (blob.type || 'application/octet-stream').split(';')[0].trim();
      const handle = await win.showSaveFilePicker({
        suggestedName,
        types: ext
          ? [
              {
                description: `Archivo ${ext.toUpperCase()}`,
                accept: { [cleanMime]: [`.${ext}`] },
              },
            ]
          : undefined,
      });
      const writable = await handle.createWritable();
      await writable.write(blob);
      await writable.close();
      return true;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        return false;
      }
      triggerDownloadBlob(blob, suggestedName);
      return true;
    }
  }

  triggerDownloadBlob(blob, suggestedName);
  return true;
}

/**
 * Generates an OpenOffice Writer & Microsoft Word compatible .doc file (RTF format)
 * with full Spanish Unicode support so there are zero "X" extension issues or format warnings.
 */
export function buildRtfDocBlob(title: string, bodyText: string): Blob {
  const encodeRtf = (str: string): string => {
    let out = '';
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      const ch = str[i];
      if (ch === '\\' || ch === '{' || ch === '}') {
        out += `\\${ch}`;
      } else if (ch === '\n') {
        out += '\\par\n';
      } else if (ch === '\r') {
        // skip CR
      } else if (code > 127) {
        const signed = code > 32767 ? code - 65536 : code;
        out += `\\u${signed}?`;
      } else {
        out += ch;
      }
    }
    return out;
  };

  const rtf = [
    '{\\rtf1\\ansi\\ansicpg1252\\deff0\\nouicompat',
    '{\\fonttbl{\\f0\\fswiss\\fcharset0 Calibri;}{\\f1\\fmodern\\fcharset0 Consolas;}}',
    '\\viewkind4\\uc1',
    `\\pard\\sa160\\sl276\\slmult1\\b\\f0\\fs26 ${encodeRtf(title)}\\b0\\par`,
    `\\pard\\sa140\\sl276\\slmult1\\f0\\fs22 ${encodeRtf(bodyText)}\\par`,
    '}',
  ].join('\n');

  return new Blob([rtf], { type: 'application/msword;charset=utf-8' });
}

/**
 * Extracts clean plain text from an RTF string (.rtf or RTF-based .doc).
 */
export function extractTextFromRtf(rtf: string): string {
  const out = rtf
    .replace(/\{\\\*\\[^}]*\}/g, '')
    .replace(/\{\\(?:fonttbl|colortbl|stylesheet|info|pict|object)[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g, '')
    .replace(/\\par\b/g, '\n')
    .replace(/\\line\b/g, '\n')
    .replace(/\\tab\b/g, '\t')
    .replace(/\\u(-?\d+)\??/g, (_m, num) => {
      const code = parseInt(num, 10);
      return String.fromCharCode(code < 0 ? code + 65536 : code);
    })
    .replace(/\\'([0-9a-fA-F]{2})/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\[a-zA-Z]+-?\d* ?/g, '')
    .replace(/[{}]/g, '');

  return out.replace(/\n{3,}/g, '\n\n').trim();
}

export function extractHttpUrlFromText(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const match = trimmed.match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  try {
    const parsed = new URL(match[0]);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

const BACKEND_URL_STORAGE_KEY = 'irujo_backend_url_v1';
const SAVED_SESSIONS_STORAGE_KEY = 'irujo_saved_sessions_v1';

export function getSavedBackendBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const val = (localStorage.getItem(BACKEND_URL_STORAGE_KEY) || '').trim();
    return val.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

export function setSavedBackendBaseUrl(url: string): string {
  const clean = url.trim().replace(/\/+$/, '');
  try {
    if (clean) {
      localStorage.setItem(BACKEND_URL_STORAGE_KEY, clean);
    } else {
      localStorage.removeItem(BACKEND_URL_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
  return clean;
}

export function buildApiEndpoint(apiPath: string): string {
  const base = getSavedBackendBaseUrl();
  if (!base) return apiPath;
  return `${base}${apiPath.startsWith('/') ? apiPath : `/${apiPath}`}`;
}

export function getSavedCookiesForUrl(targetUrl: string): string | undefined {
  if (typeof window === 'undefined') return undefined;
  try {
    const raw = localStorage.getItem(SAVED_SESSIONS_STORAGE_KEY);
    if (!raw) return undefined;
    const entries = JSON.parse(raw) as Array<{ domain?: string; cookies?: string }>;
    const host = new URL(targetUrl).hostname.toLowerCase();
    const match = entries.find((item) => {
      const dom = (item.domain || '').trim().toLowerCase().replace(/^www\./, '');
      return dom && (host === dom || host.endsWith(`.${dom}`));
    });
    const cookies = match?.cookies?.trim();
    return cookies || undefined;
  } catch {
    return undefined;
  }
}

export async function parseApiJsonSafely<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  if (!contentType.includes('application/json')) {
    const preview = await res.text().catch(() => '');
    if (preview.trim().startsWith('<')) {
      throw new Error(
        'Esta copia estática (Lovable/Netlify/HTML local) no incluye el servidor propio. Activá la Extensión Chrome (v1.9.2) para descargar directo en tu navegador, o configurá la URL del servidor en Ajustes.',
      );
    }
    throw new Error('El servidor devolvió una respuesta no válida (se esperaba JSON).');
  }
  return (await res.json()) as T;
}

export function requestExtensionCookiesForUrl(url: string): Promise<string | undefined> {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !document.documentElement.dataset.irujoExtension ||
    !/^https?:\/\//i.test(url)
  ) {
    return Promise.resolve(undefined);
  }

  return new Promise((resolve) => {
    const requestId = `ck_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMsg);
      resolve(undefined);
    }, 600);

    const onMsg = (ev: MessageEvent) => {
      if (
        ev.source === window &&
        ev.data &&
        ev.data.type === 'IRUJO_URL_COOKIES_RESULT' &&
        ev.data.requestId === requestId
      ) {
        window.clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        const ck = typeof ev.data.cookies === 'string' ? ev.data.cookies.trim() : '';
        resolve(ck || undefined);
      }
    };

    window.addEventListener('message', onMsg);
    window.postMessage({ type: 'IRUJO_REQUEST_URL_COOKIES', requestId, url }, '*');
  });
}

export interface ExtensionSocialAssetResult {
  file: File | null;
  downloadStarted?: boolean;
  fileName?: string;
  tooLarge?: boolean;
  totalBytes?: number;
}

export type WideTransferProgressCallback = (loadedBytes: number, totalBytes: number) => void;

function streamViaWideBridge(
  messageType: 'IRUJO_WIDE_FETCH_MEDIA' | 'IRUJO_WIDE_EXTRACT_SOCIAL',
  payloadArgs: { url: string; pageUrl?: string; title?: string; kind?: string },
  onProgress?: WideTransferProgressCallback,
): Promise<{
  blob: Blob | null;
  fileName: string;
  tooLarge?: boolean;
  totalBytes?: number;
  directUrl?: string;
} | null> {
  return new Promise((resolve) => {
    const transferId = `wide_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const chunks: BlobPart[] = [];
    let fileName = `${payloadArgs.title || 'Video_Irujo'}.mp4`;
    let mimeType = 'video/mp4';
    let settled = false;

    const resetWatchdog = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        finish(null);
      }, 36000);
    };

    const finish = (
      result: {
        blob: Blob | null;
        fileName: string;
        tooLarge?: boolean;
        totalBytes?: number;
        directUrl?: string;
      } | null,
    ) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve(result);
    };

    let timer = window.setTimeout(() => finish(null), 36000);

    const onMsg = (ev: MessageEvent) => {
      if (ev.source !== window || !ev.data || ev.data.transferId !== transferId) return;
      const t = ev.data.type;
      if (t === 'IRUJO_WIDE_START') {
        resetWatchdog();
        if (typeof ev.data.fileName === 'string' && ev.data.fileName) fileName = ev.data.fileName;
        if (typeof ev.data.mimeType === 'string' && ev.data.mimeType) mimeType = ev.data.mimeType;
        if (onProgress) onProgress(0, typeof ev.data.totalBytes === 'number' ? ev.data.totalBytes : 0);
      } else if (t === 'IRUJO_WIDE_CHUNK' && ev.data.buffer instanceof ArrayBuffer) {
        resetWatchdog();
        chunks.push(new Uint8Array(ev.data.buffer));
        if (onProgress) {
          onProgress(
            typeof ev.data.loadedBytes === 'number' ? ev.data.loadedBytes : 0,
            typeof ev.data.totalBytes === 'number' ? ev.data.totalBytes : 0,
          );
        }
      } else if (t === 'IRUJO_WIDE_DONE') {
        const finalName =
          typeof ev.data.fileName === 'string' && ev.data.fileName ? ev.data.fileName : fileName;
        const finalMime =
          typeof ev.data.mimeType === 'string' && ev.data.mimeType ? ev.data.mimeType : mimeType;
        if (chunks.length === 0) {
          finish(null);
          return;
        }
        finish({
          blob: new Blob(chunks, { type: finalMime }),
          fileName: finalName,
          totalBytes: typeof ev.data.loadedBytes === 'number' ? ev.data.loadedBytes : undefined,
        });
      } else if (t === 'IRUJO_WIDE_TOO_LARGE') {
        finish({
          blob: null,
          fileName: typeof ev.data.fileName === 'string' && ev.data.fileName ? ev.data.fileName : fileName,
          tooLarge: true,
          totalBytes: typeof ev.data.contentLength === 'number' ? ev.data.contentLength : undefined,
          directUrl: typeof ev.data.url === 'string' ? ev.data.url : undefined,
        });
      } else if (t === 'IRUJO_WIDE_ERROR') {
        finish(null);
      }
    };

    window.addEventListener('message', onMsg);
    window.postMessage({ type: messageType, transferId, ...payloadArgs }, '*');
  });
}

export async function requestExtensionSocialAsset(
  url: string,
  onProgress?: WideTransferProgressCallback,
): Promise<ExtensionSocialAssetResult> {
  if (
    typeof window === 'undefined' ||
    typeof document === 'undefined' ||
    !document.documentElement.dataset.irujoExtension ||
    !/^https?:\/\//i.test(url)
  ) {
    return { file: null };
  }

  const ver = getExtensionVersion();
  if (ver && isExtensionVersionAtLeast(ver, '1.9.0')) {
    const wide = await streamViaWideBridge('IRUJO_WIDE_EXTRACT_SOCIAL', { url }, onProgress);
    if (wide?.blob) {
      return {
        file: new File([wide.blob], wide.fileName, {
          type: wide.blob.type || 'application/octet-stream',
        }),
      };
    }
    if (wide?.tooLarge && wide.directUrl) {
      const dl = await requestExtensionSafeDownload(wide.directUrl, wide.fileName, 'video');
      if (dl.ok) {
        return {
          file: null,
          downloadStarted: true,
          fileName: dl.fileName || wide.fileName,
          tooLarge: true,
          totalBytes: wide.totalBytes,
        };
      }
    }
  }

  return new Promise((resolve) => {
    const requestId = `soc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMsg);
      resolve({ file: null });
    }, 18000);

    const onMsg = (ev: MessageEvent) => {
      if (
        ev.source === window &&
        ev.data &&
        ev.data.type === 'IRUJO_SOCIAL_ASSET_RESULT' &&
        ev.data.requestId === requestId
      ) {
        window.clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        const payload = ev.data.payload;
        if (payload && typeof payload.base64Data === 'string') {
          try {
            const bin = atob(payload.base64Data);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i += 1) {
              bytes[i] = bin.charCodeAt(i);
            }
            const mime =
              typeof payload.mimeType === 'string' && payload.mimeType
                ? payload.mimeType
                : 'application/octet-stream';
            const name =
              typeof payload.fileName === 'string' && payload.fileName
                ? payload.fileName
                : `Captura_Chrome_${Date.now()}`;
            resolve({ file: new File([bytes], name, { type: mime }) });
            return;
          } catch {
            // fallback
          }
        }
        if (ev.data.downloadStarted) {
          resolve({
            file: null,
            downloadStarted: true,
            fileName: typeof ev.data.fileName === 'string' ? ev.data.fileName : undefined,
          });
          return;
        }
        resolve({ file: null });
      }
    };

    window.addEventListener('message', onMsg);
    window.postMessage({ type: 'IRUJO_EXTRACT_SOCIAL_ASSET', requestId, url }, '*');
  });
}

export async function requestExtensionSocialFile(url: string): Promise<File | null> {
  const res = await requestExtensionSocialAsset(url);
  return res.file;
}

export function getExtensionVersion(): string {
  if (typeof document === 'undefined') return '';
  return (document.documentElement.dataset.irujoExtension || '').trim();
}

export function isExtensionVersionAtLeast(current: string, minRequired: string): boolean {
  const cur = current
    .trim()
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const min = minRequired
    .trim()
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
  const len = Math.max(cur.length, min.length, 3);
  for (let i = 0; i < len; i += 1) {
    const a = cur[i] || 0;
    const b = min[i] || 0;
    if (a > b) return true;
    if (a < b) return false;
  }
  return true;
}

export function waitForExtensionReady(timeoutMs = 800): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  if (document.documentElement.dataset.irujoExtension) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      cleanup();
      resolve(Boolean(document.documentElement.dataset.irujoExtension));
    }, timeoutMs);

    const onReady = () => {
      cleanup();
      resolve(true);
    };
    const onMsg = (ev: MessageEvent) => {
      if (ev.source === window && ev.data && ev.data.type === 'IRUJO_PONG_EXTENSION') {
        if (typeof ev.data.version === 'string' && ev.data.version) {
          document.documentElement.dataset.irujoExtension = ev.data.version;
        }
        cleanup();
        resolve(true);
      }
    };
    const cleanup = () => {
      window.clearTimeout(timer);
      window.removeEventListener('irujo-extension-ready', onReady);
      window.removeEventListener('message', onMsg);
    };

    window.addEventListener('irujo-extension-ready', onReady);
    window.addEventListener('message', onMsg);
    window.postMessage({ type: 'IRUJO_PING_EXTENSION' }, '*');
  });
}

export interface ExtensionResolvedMedia {
  postUrl?: string;
  mediaUrl?: string;
  videoUrl?: string;
  audioUrl?: string;
  imageUrl?: string;
  kind?: string;
  title?: string;
  durationSeconds?: number;
  isDashSplit?: boolean;
}

export async function requestExtensionResolveMedia(
  url: string,
): Promise<ExtensionResolvedMedia | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  const ready = await waitForExtensionReady(800);
  if (!ready) return null;

  return new Promise((resolve) => {
    const requestId = `res_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMsg);
      resolve(null);
    }, 24000);

    const onMsg = (ev: MessageEvent) => {
      if (
        ev.source === window &&
        ev.data &&
        ev.data.type === 'IRUJO_RESOLVE_MEDIA_RESULT' &&
        ev.data.requestId === requestId
      ) {
        window.clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve((ev.data.resolved as ExtensionResolvedMedia | null) || null);
      }
    };

    window.addEventListener('message', onMsg);
    window.postMessage({ type: 'IRUJO_RESOLVE_MEDIA_URL', requestId, url }, '*');
  });
}

export async function requestExtensionSafeDownload(
  url: string,
  title: string,
  kind: string,
): Promise<{ ok: boolean; fileName?: string; error?: string }> {
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'URL inválida.' };
  const ready = await waitForExtensionReady(600);
  if (!ready) return { ok: false, error: 'Extensión no detectada.' };

  return new Promise((resolve) => {
    const requestId = `dl_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMsg);
      resolve({ ok: false, error: 'Tiempo de espera agotado en la descarga.' });
    }, 15000);

    const onMsg = (ev: MessageEvent) => {
      if (
        ev.source === window &&
        ev.data &&
        ev.data.type === 'IRUJO_SAFE_DOWNLOAD_RESULT' &&
        ev.data.requestId === requestId
      ) {
        window.clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        resolve({
          ok: Boolean(ev.data.ok),
          fileName: typeof ev.data.fileName === 'string' ? ev.data.fileName : undefined,
          error: typeof ev.data.error === 'string' ? ev.data.error : undefined,
        });
      }
    };

    window.addEventListener('message', onMsg);
    window.postMessage({ type: 'IRUJO_SAFE_DOWNLOAD_URL', requestId, url, title, kind }, '*');
  });
}

export async function requestExtensionFetchMediaBlob(
  url: string,
  pageUrl: string,
  title: string,
  kind: string,
  onProgress?: WideTransferProgressCallback,
  onTooLarge?: (totalBytes: number, fileName: string) => void,
): Promise<{ blob: Blob; fileName: string } | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  const ready = await waitForExtensionReady(600);
  if (!ready) return null;

  const ver = getExtensionVersion();
  if (ver && isExtensionVersionAtLeast(ver, '1.9.0')) {
    const wide = await streamViaWideBridge(
      'IRUJO_WIDE_FETCH_MEDIA',
      { url, pageUrl, title, kind },
      onProgress,
    );
    if (wide?.blob) {
      return { blob: wide.blob, fileName: wide.fileName };
    }
    if (wide?.tooLarge) {
      if (onTooLarge) onTooLarge(wide.totalBytes || 0, wide.fileName);
      return null;
    }
  }

  return new Promise((resolve) => {
    const requestId = `blob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const timer = window.setTimeout(() => {
      window.removeEventListener('message', onMsg);
      resolve(null);
    }, 35000);

    const onMsg = (ev: MessageEvent) => {
      if (
        ev.source === window &&
        ev.data &&
        ev.data.type === 'IRUJO_MEDIA_BLOB_RESULT' &&
        ev.data.requestId === requestId
      ) {
        window.clearTimeout(timer);
        window.removeEventListener('message', onMsg);
        const payload = ev.data.payload;
        if (ev.data.ok && payload && typeof payload.base64Data === 'string') {
          try {
            const bin = atob(payload.base64Data);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i += 1) {
              bytes[i] = bin.charCodeAt(i);
            }
            const mime =
              typeof payload.mimeType === 'string' && payload.mimeType
                ? payload.mimeType
                : 'application/octet-stream';
            const fileName =
              typeof payload.fileName === 'string' && payload.fileName
                ? payload.fileName
                : `${title || 'Irujo_Media'}.mp4`;
            resolve({ blob: new Blob([bytes], { type: mime }), fileName });
            return;
          } catch {
            // fall through
          }
        }
        resolve(null);
      }
    };

    window.addEventListener('message', onMsg);
    window.postMessage(
      { type: 'IRUJO_FETCH_MEDIA_BLOB', requestId, url, pageUrl, title, kind },
      '*',
    );
  });
}


