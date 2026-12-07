import { execFile } from 'child_process';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let cachedYtDlpPath: string | null = null;
let cachedFfmpegPath: string | null = null;

function isPrivateIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => parseInt(n, 10));
    if (parts.length !== 4) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const lower = ip.toLowerCase();
    return (
      lower === '::1' ||
      lower === '::' ||
      lower.startsWith('fc') ||
      lower.startsWith('fd') ||
      lower.startsWith('fe80:') ||
      lower.startsWith('::ffff:127.') ||
      lower.startsWith('::ffff:10.') ||
      lower.startsWith('::ffff:192.168.')
    );
  }
  return true;
}

export async function validatePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('El enlace ingresado no es una URL válida.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se admiten enlaces http:// o https://.');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    throw new Error('No se permiten direcciones locales o internas.');
  }

  if (net.isIP(host)) {
    if (isPrivateIp(host)) {
      throw new Error('No se permiten direcciones IP privadas.');
    }
    return parsed;
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIp(r.address))) {
      throw new Error('El destino del enlace resuelve a una red privada no permitida.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('red privada')) {
      throw err;
    }
    throw new Error('No se pudo resolver el dominio del enlace.');
  }

  return parsed;
}

interface PreparedCookies {
  cookieHeader?: string;
  netscapeFilePath?: string;
  cleanup: () => Promise<void>;
}

async function prepareCookies(cookiesText: string | undefined, targetUrl: URL): Promise<PreparedCookies> {
  const clean = (cookiesText || '').trim();
  if (!clean) {
    return { cleanup: async () => {} };
  }

  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'irujo-ck-'));
  const filePath = path.join(tmpDir, 'cookies.txt');

  const looksLikeNetscape =
    clean.includes('# Netscape') ||
    clean.split(/\r?\n/).some((line) => line.split('\t').length >= 7);

  let netscapeBody = '';
  let cookieHeader = '';

  if (looksLikeNetscape) {
    netscapeBody = clean.startsWith('#') ? clean : `# Netscape HTTP Cookie File\n${clean}`;
    const pairs: string[] = [];
    for (const line of clean.split(/\r?\n/)) {
      if (!line || line.startsWith('#')) continue;
      const cols = line.split('\t');
      if (cols.length >= 7 && cols[5] && cols[6] !== undefined) {
        pairs.push(`${cols[5]}=${cols[6]}`);
      }
    }
    cookieHeader = pairs.join('; ');
  } else {
    cookieHeader = clean.replace(/^cookie:\s*/i, '').trim();
    const lines = ['# Netscape HTTP Cookie File'];
    const expiry = Math.floor(Date.now() / 1000) + 86400 * 30;
    const domain = `.${targetUrl.hostname.replace(/^www\./, '')}`;
    for (const part of cookieHeader.split(';')) {
      const idx = part.indexOf('=');
      if (idx > 0) {
        const name = part.slice(0, idx).trim();
        const val = part.slice(idx + 1).trim();
        if (name) {
          lines.push(`${domain}\tTRUE\t/\tTRUE\t${expiry}\t${name}\t${val}`);
        }
      }
    }
    netscapeBody = `${lines.join('\n')}\n`;
  }

  await fs.promises.writeFile(filePath, netscapeBody, { mode: 0o600, encoding: 'utf8' });

  return {
    cookieHeader: cookieHeader || undefined,
    netscapeFilePath: filePath,
    cleanup: async () => {
      await fs.promises.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

async function resolveYtDlpBinary(): Promise<string> {
  if (cachedYtDlpPath && fs.existsSync(cachedYtDlpPath)) {
    return cachedYtDlpPath;
  }

  const localBin = path.resolve(__dirname, 'bin/yt-dlp');
  if (fs.existsSync(localBin)) {
    cachedYtDlpPath = localBin;
    return localBin;
  }

  try {
    const { stdout } = await execFileAsync('which', ['yt-dlp']);
    const sysPath = stdout.trim();
    if (sysPath && fs.existsSync(sysPath)) {
      cachedYtDlpPath = sysPath;
      return sysPath;
    }
  } catch {
    // not installed globally
  }

  const tmpDir = path.join(os.tmpdir(), 'irujo-bin');
  const tmpBin = path.join(tmpDir, 'yt-dlp');
  if (!fs.existsSync(tmpBin)) {
    await fs.promises.mkdir(tmpDir, { recursive: true });
    const resp = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux');
    if (!resp.ok) {
      throw new Error('No se pudo preparar el motor de descarga de video.');
    }
    const buf = Buffer.from(await resp.arrayBuffer());
    await fs.promises.writeFile(tmpBin, buf);
    await fs.promises.chmod(tmpBin, 0o755);
  }

  cachedYtDlpPath = tmpBin;
  return tmpBin;
}

async function resolveFfmpegBinary(): Promise<string | null> {
  if (cachedFfmpegPath && fs.existsSync(cachedFfmpegPath)) {
    return cachedFfmpegPath;
  }
  try {
    const { stdout } = await execFileAsync('which', ['ffmpeg']);
    const p = stdout.trim();
    if (p && fs.existsSync(p)) {
      cachedFfmpegPath = p;
      return p;
    }
  } catch {
    // ignore
  }
  if (fs.existsSync('/usr/bin/ffmpeg')) {
    cachedFfmpegPath = '/usr/bin/ffmpeg';
    return '/usr/bin/ffmpeg';
  }
  return null;
}

function mapYtDlpError(rawErr: string): string {
  const lower = rawErr.toLowerCase();
  if (
    lower.includes('bot') ||
    lower.includes('login') ||
    lower.includes('cookies') ||
    lower.includes('private') ||
    lower.includes('sign in')
  ) {
    return 'YouTube/el sitio solicitó verificación de sesión en el servidor. Usá la Extensión Chrome o tus cookies de sesión para descargarlo directo.';
  }
  if (lower.includes('unsupported url')) {
    return 'No se encontró un video, audio o archivo compatible en ese enlace.';
  }
  if (lower.includes('video unavailable') || lower.includes('not available') || lower.includes('does not exist')) {
    return 'El video no está disponible o fue eliminado.';
  }
  return 'No se pudo procesar el enlace. Verificá que sea público o usá la Extensión Chrome con tu sesión abierta.';
}

function normalizeTargetMediaUrl(parsed: URL): URL {
  const host = parsed.hostname.toLowerCase();
  const listId = parsed.searchParams.get('list') || '';
  const shouldStripList = !listId || listId.startsWith('RD') || parsed.searchParams.has('start_radio');

  if (host === 'youtu.be') {
    const vid = parsed.pathname.replace(/^\/+/, '').split('/')[0];
    if (vid && shouldStripList) {
      const clean = new URL('https://www.youtube.com/watch');
      clean.searchParams.set('v', vid);
      return clean;
    }
  }
  if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
    if (parsed.pathname === '/watch') {
      const vid = parsed.searchParams.get('v');
      // Strip dynamic YouTube Mix playlists (list=RD...) while preserving the single video URL
      if (vid && shouldStripList) {
        const clean = new URL('https://www.youtube.com/watch');
        clean.searchParams.set('v', vid);
        return clean;
      }
    } else if (parsed.pathname.startsWith('/shorts/') || parsed.pathname.startsWith('/live/')) {
      const vid = parsed.pathname.split('/')[2];
      if (vid && shouldStripList) {
        const clean = new URL('https://www.youtube.com/watch');
        clean.searchParams.set('v', vid);
        return clean;
      }
    }
  }
  if (host.includes('instagram.com')) {
    const m = parsed.pathname.match(/^\/(?:[A-Za-z0-9_.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
    if (m) {
      const kind = m[1].toLowerCase() === 'reels' ? 'reel' : m[1].toLowerCase();
      return new URL(`https://www.instagram.com/${kind}/${m[2]}/`);
    }
  }
  return parsed;
}

function isSocialOrVideoPlatformUrl(urlObj: URL): boolean {
  const h = urlObj.hostname.toLowerCase();
  return (
    h.includes('youtube.com') ||
    h === 'youtu.be' ||
    h.includes('accounts.google.com') ||
    h.includes('facebook.com') ||
    h.includes('fb.watch') ||
    h.includes('instagram.com') ||
    h.includes('tiktok.com')
  );
}

async function checkYouTubeOEmbedTitle(videoUrl: string): Promise<string | null> {
  try {
    const resp = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(videoUrl)}&format=json`,
    );
    if (!resp.ok) return null;
    const data = (await resp.json()) as { title?: string };
    return data.title ? data.title.trim() : null;
  } catch {
    return null;
  }
}

export type RemoteResourceKind = 'video' | 'audio' | 'pdf' | 'file';

export interface DiscoveredPageAsset {
  url: string;
  label: string;
  kind: RemoteResourceKind;
}

export interface InspectedMediaResult {
  originalUrl: string;
  resolvedUrl: string;
  title: string;
  extractor: string;
  kind: RemoteResourceKind;
  fileExt?: string;
  durationSeconds?: number;
  thumbnail?: string;
  discoveredAssets?: DiscoveredPageAsset[];
}

function guessExtensionFromContentType(contentType: string, urlPath: string): {
  kind: RemoteResourceKind;
  ext: string;
} | null {
  const ct = contentType.toLowerCase();
  const cleanPath = urlPath.split('?')[0].toLowerCase();

  if (ct.includes('application/pdf') || cleanPath.endsWith('.pdf')) {
    return { kind: 'pdf', ext: 'pdf' };
  }
  if (ct.startsWith('video/') || /\.(mp4|webm|mov|m4v|avi)$/i.test(cleanPath)) {
    const m = cleanPath.match(/\.(mp4|webm|mov|m4v|avi)$/i);
    return { kind: 'video', ext: m ? m[1] : 'mp4' };
  }
  if (ct.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(cleanPath)) {
    const m = cleanPath.match(/\.(mp3|wav|ogg|m4a|aac|flac)$/i);
    return { kind: 'audio', ext: m ? m[1] : 'mp3' };
  }
  if (
    ct.includes('msword') ||
    ct.includes('officedocument') ||
    ct.includes('application/zip') ||
    ct.startsWith('image/') ||
    /\.(doc|docx|xls|xlsx|ppt|pptx|zip|jpg|jpeg|png|webp)$/i.test(cleanPath)
  ) {
    const m = cleanPath.match(/\.([a-z0-9]{2,5})$/i);
    return { kind: 'file', ext: m ? m[1] : 'bin' };
  }
  return null;
}

async function discoverPageOrDirectAsset(
  pageUrl: string,
  cookieHeader?: string,
): Promise<{
  directKind?: RemoteResourceKind;
  directExt?: string;
  mediaUrl?: string;
  title?: string;
  discoveredAssets: DiscoveredPageAsset[];
} | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 11000);
  try {
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      Accept: 'text/html,application/xhtml+xml,application/pdf,video/*,audio/*,*/*;q=0.8',
    };
    if (cookieHeader) {
      headers.Cookie = cookieHeader;
    }

    let res = await fetch(pageUrl, { signal: controller.signal, headers });
    if (res.status === 403 && !cookieHeader) {
      res = await fetch(pageUrl, { signal: controller.signal });
    }
    if (!res.ok) return null;

    const contentType = res.headers.get('content-type') || '';
    const directGuess = guessExtensionFromContentType(contentType, pageUrl);
    if (directGuess && !contentType.includes('text/html')) {
      // Cancel body immediately on direct large binaries
      await res.body?.cancel().catch(() => {});
      const fileName = decodeURIComponent(new URL(pageUrl).pathname.split('/').pop() || '');
      return {
        directKind: directGuess.kind,
        directExt: directGuess.ext,
        mediaUrl: pageUrl,
        title: fileName || `Archivo ${directGuess.ext.toUpperCase()}`,
        discoveredAssets: [
          {
            url: pageUrl,
            label: fileName || `Descargar ${directGuess.ext.toUpperCase()}`,
            kind: directGuess.kind,
          },
        ],
      };
    }

    if (!contentType.includes('text/html')) return null;

    const html = (await res.text()).slice(0, 1_500_000);
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const pageTitle = titleMatch ? titleMatch[1].trim().replace(/\s+/g, ' ') : undefined;

    const discoveredAssets: DiscoveredPageAsset[] = [];
    const seenUrls = new Set<string>();

    const pushCandidate = async (rawCandidate: string, label: string, kind: RemoteResourceKind) => {
      if (discoveredAssets.length >= 10) return;
      try {
        const resolved = new URL(rawCandidate.replace(/&amp;/g, '&'), pageUrl).toString();
        const lowerResolved = resolved.toLowerCase();
        if (
          lowerResolved.includes('accounts.google.com') ||
          lowerResolved.includes('servicelogin') ||
          lowerResolved.includes('/signin') ||
          lowerResolved.includes('/login') ||
          lowerResolved.includes('consent.youtube') ||
          lowerResolved.includes('consent.google')
        ) {
          return;
        }
        if (seenUrls.has(resolved)) return;
        await validatePublicUrl(resolved);
        seenUrls.add(resolved);
        discoveredAssets.push({ url: resolved, label, kind });
      } catch {
        // ignore invalid or private URLs
      }
    };

    const mediaRegexes: Array<{ regex: RegExp; kind: RemoteResourceKind; prefix: string }> = [
      { regex: /<(?:video|source)[^>]+src=["']([^"']+)["']/gi, kind: 'video', prefix: 'Video detectado' },
      { regex: /<audio[^>]+src=["']([^"']+)["']/gi, kind: 'audio', prefix: 'Audio detectado' },
      {
        regex: /<iframe[^>]+src=["']([^"']*(?:youtube\.com\/embed\/|youtu\.be\/|player\.vimeo\.com\/|dailymotion\.com\/embed\/)[^"']*)["']/gi,
        kind: 'video',
        prefix: 'Reproductor incrustado',
      },
      { regex: /href=["']([^"']+\.pdf(?:\?[^"']*)?)["']/gi, kind: 'pdf', prefix: 'Documento PDF' },
      { regex: /(https?:\/\/[^\s"'<>\\]+\.(?:mp4|m3u8|webm)(?:\?[^\s"'<>\\]*)?)/gi, kind: 'video', prefix: 'Flujo de video' },
      { regex: /(https?:\/\/[^\s"'<>\\]+\.(?:mp3|m4a|wav|ogg)(?:\?[^\s"'<>\\]*)?)/gi, kind: 'audio', prefix: 'Flujo de audio' },
    ];

    for (const item of mediaRegexes) {
      let match: RegExpExecArray | null;
      while ((match = item.regex.exec(html)) !== null) {
        if (match[1]) {
          const cleanName = match[1].split('/').pop()?.split('?')[0] || '';
          const label = cleanName ? `${item.prefix}: ${cleanName.slice(0, 42)}` : item.prefix;
          await pushCandidate(match[1], label, item.kind);
        }
      }
    }

    if (discoveredAssets.length === 0) return null;

    return {
      mediaUrl: discoveredAssets[0].url,
      title: pageTitle,
      discoveredAssets,
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function runYtDlpJson(ytDlpBin: string, url: string, netscapeCookiesFile?: string) {
  const args = [
    '--dump-single-json',
    '--no-playlist',
    '--no-warnings',
    '--socket-timeout',
    '15',
    '--js-runtimes',
    `node:${process.execPath}`,
  ];
  if (netscapeCookiesFile) {
    args.push('--cookies', netscapeCookiesFile);
  }
  args.push(url);

  const { stdout } = await execFileAsync(ytDlpBin, args, {
    maxBuffer: 10 * 1024 * 1024,
    timeout: 30000,
  });
  return JSON.parse(stdout) as {
    title?: string;
    ext?: string;
    extractor_key?: string;
    extractor?: string;
    duration?: number;
    thumbnail?: string;
  };
}

export async function inspectMediaUrl(
  rawUrl: string,
  cookiesText?: string,
): Promise<InspectedMediaResult> {
  const parsed = normalizeTargetMediaUrl(await validatePublicUrl(rawUrl));
  const cookies = await prepareCookies(cookiesText, parsed);

  try {
    // Fast-path for direct PDF/document/media URLs
    const cleanPath = parsed.pathname.toLowerCase();
    if (/\.(pdf|mp3|wav|ogg|m4a|doc|docx|xls|xlsx|zip|jpg|jpeg|png|webp)$/i.test(cleanPath)) {
      const direct = await discoverPageOrDirectAsset(parsed.toString(), cookies.cookieHeader);
      if (direct && direct.directKind) {
        return {
          originalUrl: parsed.toString(),
          resolvedUrl: parsed.toString(),
          title: direct.title || `Archivo de ${parsed.hostname}`,
          extractor: parsed.hostname,
          kind: direct.directKind,
          fileExt: direct.directExt,
          discoveredAssets: direct.discoveredAssets,
        };
      }
    }

    const ytDlpBin = await resolveYtDlpBinary();

    try {
      const info = await runYtDlpJson(ytDlpBin, parsed.toString(), cookies.netscapeFilePath);
      const guessedByPath = guessExtensionFromContentType('', cleanPath);
      const extLower = (info.ext || guessedByPath?.ext || '').toLowerCase();
      const resolvedKind: RemoteResourceKind =
        extLower === 'pdf'
          ? 'pdf'
          : ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac'].includes(extLower)
            ? 'audio'
            : ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'zip', 'jpg', 'jpeg', 'png', 'webp'].includes(extLower)
              ? 'file'
              : guessedByPath?.kind || 'video';
      return {
        originalUrl: parsed.toString(),
        resolvedUrl: parsed.toString(),
        title: info.title || `Archivo de ${parsed.hostname}`,
        extractor: info.extractor_key || info.extractor || parsed.hostname,
        kind: resolvedKind,
        fileExt: extLower || undefined,
        durationSeconds: typeof info.duration === 'number' ? Math.round(info.duration) : undefined,
        thumbnail: info.thumbnail,
      };
    } catch (err) {
      if (!isSocialOrVideoPlatformUrl(parsed)) {
        const discovered = await discoverPageOrDirectAsset(parsed.toString(), cookies.cookieHeader);
        if (discovered) {
          if (discovered.directKind) {
            return {
              originalUrl: parsed.toString(),
              resolvedUrl: parsed.toString(),
              title: discovered.title || `Archivo de ${parsed.hostname}`,
              extractor: parsed.hostname,
              kind: discovered.directKind,
              fileExt: discovered.directExt,
              discoveredAssets: discovered.discoveredAssets,
            };
          }

          const primaryUrl = discovered.mediaUrl || parsed.toString();
          const primaryAsset = discovered.discoveredAssets[0];
          if (primaryAsset?.kind === 'video') {
            try {
              const info = await runYtDlpJson(ytDlpBin, primaryUrl, cookies.netscapeFilePath);
              return {
                originalUrl: parsed.toString(),
                resolvedUrl: primaryUrl,
                title: info.title || discovered.title || `Video de ${parsed.hostname}`,
                extractor: info.extractor_key || parsed.hostname,
                kind: 'video',
                durationSeconds: typeof info.duration === 'number' ? Math.round(info.duration) : undefined,
                thumbnail: info.thumbnail,
                discoveredAssets: discovered.discoveredAssets,
              };
            } catch {
              // fallback to direct asset metadata
            }
          }

          return {
            originalUrl: parsed.toString(),
            resolvedUrl: primaryUrl,
            title: discovered.title || primaryAsset?.label || `Contenido de ${parsed.hostname}`,
            extractor: parsed.hostname,
            kind: primaryAsset?.kind || 'file',
            discoveredAssets: discovered.discoveredAssets,
          };
        }
      }

      const stderr =
        err && typeof err === 'object' && 'stderr' in err
          ? String((err as { stderr?: unknown }).stderr)
          : '';
      const hostLow = parsed.hostname.toLowerCase();
      if (hostLow.includes('youtube.com') || hostLow === 'youtu.be') {
        const ytVid =
          hostLow === 'youtu.be'
            ? parsed.pathname.replace(/^\/+/, '').split('/')[0]
            : parsed.searchParams.get('v') || parsed.pathname.split('/')[2] || '';
        if (ytVid) {
          try {
            const vrResp = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'User-Agent':
                  'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
                'X-YouTube-Client-Name': '28',
                'X-YouTube-Client-Version': '1.60.19',
              },
              body: JSON.stringify({
                videoId: ytVid,
                context: {
                  client: {
                    clientName: 'ANDROID_VR',
                    clientVersion: '1.60.19',
                    androidSdkVersion: 32,
                    osName: 'Android',
                    osVersion: '12L',
                  },
                },
              }),
            });
            if (vrResp.ok) {
              const vrJson = (await vrResp.json()) as {
                videoDetails?: { title?: string; lengthSeconds?: string };
                streamingData?: { formats?: Array<{ url?: string }> };
              };
              const hasDirect = (vrJson.streamingData?.formats || []).some((f) => typeof f.url === 'string');
              if (hasDirect && vrJson.videoDetails?.title) {
                return {
                  originalUrl: parsed.toString(),
                  resolvedUrl: `https://www.youtube.com/watch?v=${ytVid}`,
                  title: vrJson.videoDetails.title,
                  extractor: 'YouTube',
                  kind: 'video',
                  durationSeconds: vrJson.videoDetails.lengthSeconds
                    ? parseInt(vrJson.videoDetails.lengthSeconds, 10) || undefined
                    : undefined,
                  thumbnail: `https://i.ytimg.com/vi/${ytVid}/hqdefault.jpg`,
                };
              }
            }
          } catch {
            // fall through to oEmbed check
          }
        }
        const liveTitle = await checkYouTubeOEmbedTitle(parsed.toString());
        if (liveTitle) {
          throw new Error(
            `El video "${liveTitle}" existe, pero YouTube pidió verificación desde el servidor.`,
          );
        }
      }
      throw new Error(mapYtDlpError(stderr));
    }
  } finally {
    await cookies.cleanup();
  }
}

export interface DownloadedMediaFile {
  filePath: string;
  fileName: string;
  mimeType: string;
  tempDir: string;
}

function sanitizeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1F]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 90) || 'archivo';
}

export async function downloadMediaToTempFile(
  rawUrl: string,
  format: 'mp4' | 'mp3' | 'original',
  quality: '720' | '1080' | 'best' = '720',
  cookiesText?: string,
): Promise<DownloadedMediaFile> {
  const parsed = normalizeTargetMediaUrl(await validatePublicUrl(rawUrl));
  const cookies = await prepareCookies(cookiesText, parsed);
  const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'irujo-dl-'));

  try {
    // Direct file / PDF / original asset download
    if (format === 'original') {
      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      };
      if (cookies.cookieHeader) {
        headers.Cookie = cookies.cookieHeader;
      }
      let resp = await fetch(parsed.toString(), { headers });
      if (resp.status === 403 && !cookies.cookieHeader) {
        resp = await fetch(parsed.toString());
      }
      if (!resp.ok) {
        throw new Error(`No se pudo descargar el archivo (HTTP ${resp.status}).`);
      }
      const buf = Buffer.from(await resp.arrayBuffer());
      if (buf.length > 200 * 1024 * 1024) {
        throw new Error('El archivo supera el límite de 200 MB.');
      }

      const contentType = (resp.headers.get('content-type') || 'application/octet-stream')
        .split(';')[0]
        .trim();
      const rawName = decodeURIComponent(parsed.pathname.split('/').pop() || '') || 'archivo';
      const extGuess = guessExtensionFromContentType(contentType, parsed.pathname);
      const hasExt = /\.[a-z0-9]{2,5}$/i.test(rawName);
      const finalName = sanitizeFileName(
        hasExt ? rawName : `${rawName}.${extGuess?.ext || 'bin'}`,
      );
      const fullPath = path.join(tempDir, finalName);
      await fs.promises.writeFile(fullPath, buf);

      return {
        filePath: fullPath,
        fileName: finalName,
        mimeType: contentType,
        tempDir,
      };
    }

    const ytDlpBin = await resolveYtDlpBinary();
    const ffmpegBin = await resolveFfmpegBinary();
    const outputTemplate = path.join(tempDir, '%(title).80B.%(ext)s');

    const args: string[] = [
      '--no-playlist',
      '--no-warnings',
      '--socket-timeout',
      '20',
      '--js-runtimes',
      `node:${process.execPath}`,
    ];
    if (cookies.netscapeFilePath) {
      args.push('--cookies', cookies.netscapeFilePath);
    }
    if (ffmpegBin) {
      args.push('--ffmpeg-location', ffmpegBin);
    }

    if (format === 'mp3') {
      args.push('-x', '--audio-format', 'mp3', '--audio-quality', '192K');
    } else {
      const heightSelector =
        quality === '720'
          ? 'bv*[height<=720][ext=mp4]+ba[ext=m4a]/b[height<=720][ext=mp4]/bv*[height<=720]+ba/b[height<=720]/best'
          : quality === '1080'
            ? 'bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/bv*[height<=1080]+ba/b[height<=1080]/best'
            : 'bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/bv*+ba/best';

      args.push(
        '-f',
        heightSelector,
        '-S',
        'vcodec:h264,acodec:aac,ext:mp4:m4a',
        '--merge-output-format',
        'mp4',
        '--remux-video',
        'mp4',
      );
    }

    args.push('-o', outputTemplate, parsed.toString());

    try {
      await execFileAsync(ytDlpBin, args, { maxBuffer: 10 * 1024 * 1024, timeout: 180_000 });
    } catch (ytErr) {
      const hostLow = parsed.hostname.toLowerCase();
      const isYt = hostLow.includes('youtube.com') || hostLow === 'youtu.be';
      const ytVid =
        hostLow === 'youtu.be'
          ? parsed.pathname.replace(/^\/+/, '').split('/')[0]
          : parsed.searchParams.get('v') || parsed.pathname.split('/')[2] || '';
      if (!isYt || !ytVid) {
        throw ytErr;
      }

      const vrResp = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent':
            'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
          'X-YouTube-Client-Name': '28',
          'X-YouTube-Client-Version': '1.60.19',
        },
        body: JSON.stringify({
          videoId: ytVid,
          context: {
            client: {
              clientName: 'ANDROID_VR',
              clientVersion: '1.60.19',
              androidSdkVersion: 32,
              osName: 'Android',
              osVersion: '12L',
            },
          },
        }),
      });
      if (!vrResp.ok) throw ytErr;

      const vrJson = (await vrResp.json()) as {
        videoDetails?: { title?: string };
        streamingData?: {
          formats?: Array<{ url?: string; mimeType?: string; height?: number }>;
          adaptiveFormats?: Array<{ url?: string; mimeType?: string; bitrate?: number }>;
        };
      };
      const muxed = (vrJson.streamingData?.formats || []).filter((f) => typeof f.url === 'string');
      const audios = (vrJson.streamingData?.adaptiveFormats || []).filter(
        (f) => typeof f.url === 'string' && String(f.mimeType || '').startsWith('audio/'),
      );
      audios.sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      muxed.sort((a, b) => (b.height || 0) - (a.height || 0));

      const chosenUrl = format === 'mp3' ? audios[0]?.url || muxed[0]?.url : muxed[0]?.url;
      if (!chosenUrl) throw ytErr;

      const streamResp = await fetch(chosenUrl);
      if (!streamResp.ok) throw ytErr;

      const buf = Buffer.from(await streamResp.arrayBuffer());
      if (buf.length > 200 * 1024 * 1024) {
        throw new Error('El video supera el límite de 200 MB.');
      }

      const rawTitle = sanitizeFileName(vrJson.videoDetails?.title || `YouTube_${ytVid}`);
      if (format === 'mp3') {
        const rawPath = path.join(tempDir, `${rawTitle}.m4a`);
        const mp3Path = path.join(tempDir, `${rawTitle}.mp3`);
        await fs.promises.writeFile(rawPath, buf);
        if (ffmpegBin) {
          await execFileAsync(ffmpegBin, ['-y', '-i', rawPath, '-vn', '-c:a', 'libmp3lame', '-b:a', '192k', mp3Path], {
            timeout: 120_000,
          });
          await fs.promises.rm(rawPath, { force: true }).catch(() => {});
        }
      } else {
        await fs.promises.writeFile(path.join(tempDir, `${rawTitle}.mp4`), buf);
      }
    }

    const entries = await fs.promises.readdir(tempDir);
    const targetFile =
      entries.find((e) => e.toLowerCase().endsWith(`.${format}`)) ||
      entries.find((e) => !e.endsWith('.part') && !e.endsWith('.ytdl'));

    if (!targetFile) {
      throw new Error('No se generó ningún archivo descargable.');
    }

    const fullPath = path.join(tempDir, targetFile);
    const cleanName = sanitizeFileName(targetFile);
    return {
      filePath: fullPath,
      fileName: cleanName,
      mimeType: format === 'mp3' ? 'audio/mpeg' : 'video/mp4',
      tempDir,
    };
  } catch (err) {
    await fs.promises.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    const stderr =
      err && typeof err === 'object' && 'stderr' in err
        ? String((err as { stderr?: unknown }).stderr)
        : '';
    const message = stderr
      ? mapYtDlpError(stderr)
      : err instanceof Error
        ? err.message
        : 'Error descargando archivo.';
    throw new Error(message);
  } finally {
    await cookies.cleanup();
  }
}
