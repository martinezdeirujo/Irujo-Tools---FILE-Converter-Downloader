import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { GoogleGenAI, createPartFromUri, type Part } from '@google/genai';
import { downloadMediaToTempFile, inspectMediaUrl } from './serverMedia.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const INLINE_THRESHOLD_BYTES = 12 * 1024 * 1024; // 12 MB inline limit; larger files use Files API

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const upload = multer({
  dest: path.join(os.tmpdir(), 'irujo-file-converter-uploads'),
  limits: {
    fileSize: 150 * 1024 * 1024, // 150 MB max per media file
  },
});

type TranscriptionMode = 'literal' | 'timestamps' | 'clean';

function buildTranscriptionPrompt(mode: TranscriptionMode, outputFormat: string): string {
  if (outputFormat === 'srt' || mode === 'timestamps') {
    return [
      'Actuá como un transcriptor judicial profesional en Argentina.',
      'Transcribí de forma fiel y completa el siguiente audio o video en español rioplatense, respetando modismos locales, nombres propios y terminología jurídica.',
      'Incluí marcas de tiempo precisas al inicio de cada intervención o fragmento usando estrictamente el formato [MM:SS] o [HH:MM:SS] seguido del hablante si se distingue (ej. "[00:12] Locutor 1: ...").',
      'Devolvé únicamente la transcripción con sus marcas de tiempo, sin comentarios introductorios ni aclaraciones.',
    ].join(' ');
  }

  if (mode === 'clean') {
    return [
      'Actuá como un transcriptor y corrector judicial profesional en Argentina.',
      'Transcribí el siguiente audio o video en español rioplatense con puntuación prolija, organizando en párrafos claros por hablante o cambio de tema y eliminando muletillas repetitivas sin alterar el sentido ni los hechos.',
      'Devolvé únicamente el texto limpio, sin comentarios introductorios ni aclaraciones.',
    ].join(' ');
  }

  return [
    'Actuá como un transcriptor judicial profesional en Argentina.',
    'Transcribí de forma literal, fiel y completa el siguiente audio o video en español rioplatense, respetando modismos locales, nombres propios, puntuación natural y separando por intervenciones o hablantes cuando corresponda.',
    'Devolvé únicamente la transcripción limpia, sin comentarios introductorios ni aclaraciones.',
  ].join(' ');
}

function parseTimestampSeconds(stamp: string): number {
  const parts = stamp.split(':').map((n) => parseInt(n, 10));
  if (parts.length === 2 && parts.every((n) => !Number.isNaN(n))) {
    return parts[0] * 60 + parts[1];
  }
  if (parts.length === 3 && parts.every((n) => !Number.isNaN(n))) {
    return parts[0] * 3600 + parts[1] * 60 + parts[2];
  }
  return 0;
}

function formatSrtTime(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},000`;
}

function buildSrtFromTranscript(transcript: string): string {
  const lines = transcript
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  const entries: Array<{ start: number; text: string }> = [];
  const regex = /^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.+)$/;

  for (const line of lines) {
    const match = line.match(regex);
    if (match) {
      entries.push({ start: parseTimestampSeconds(match[1]), text: match[2].trim() });
    } else if (entries.length > 0) {
      entries[entries.length - 1].text += ` ${line}`;
    } else {
      entries.push({ start: 0, text: line });
    }
  }

  if (entries.length === 0) {
    return '1\n00:00:00,000 --> 00:00:05,000\n[Sin audio detectable]\n';
  }

  return entries
    .map((entry, idx) => {
      const nextStart =
        idx < entries.length - 1 ? Math.max(entry.start + 1, entries[idx + 1].start) : entry.start + 5;
      return `${idx + 1}\n${formatSrtTime(entry.start)} --> ${formatSrtTime(nextStart)}\n${entry.text}\n`;
    })
    .join('\n');
}

function normalizeMimeType(rawMime: string | undefined, originalName: string): string {
  if (rawMime && rawMime !== 'application/octet-stream') {
    return rawMime.split(';')[0].trim();
  }
  const ext = originalName.split('.').pop()?.toLowerCase() ?? '';
  const map: Record<string, string> = {
    mp3: 'audio/mp3',
    wav: 'audio/wav',
    ogg: 'audio/ogg',
    opus: 'audio/ogg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    flac: 'audio/flac',
    mp4: 'video/mp4',
    webm: 'video/webm',
    mov: 'video/quicktime',
    avi: 'video/x-msvideo',
    mkv: 'video/x-matroska',
    flv: 'video/x-flv',
  };
  return map[ext] || 'audio/mp3';
}

async function startServer() {
  const app = express();

  // Serve local FFmpeg core and PDF.js worker files without relying on external CDNs
  const ffmpegCoreDir = path.resolve(__dirname, 'node_modules/@ffmpeg/core/dist/esm');
  if (fs.existsSync(ffmpegCoreDir)) {
    app.use(
      '/ffmpeg-core',
      express.static(ffmpegCoreDir, {
        maxAge: '1d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.wasm')) {
            res.setHeader('Content-Type', 'application/wasm');
          } else if (filePath.endsWith('.js')) {
            res.setHeader('Content-Type', 'application/javascript');
          }
        },
      }),
    );
  }

  const pdfjsBuildDir = path.resolve(__dirname, 'node_modules/pdfjs-dist/build');
  if (fs.existsSync(pdfjsBuildDir)) {
    app.use(
      '/pdfjs-worker',
      express.static(pdfjsBuildDir, {
        maxAge: '1d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.mjs') || filePath.endsWith('.js')) {
            res.setHeader('Content-Type', 'application/javascript');
          }
        },
      }),
    );
  }

  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Expose-Headers', 'X-Media-Filename, Content-Disposition');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0),
    });
  });

  app.post('/api/media/inspect', async (req, res) => {
    const rawUrl = String(req.body?.url || '').trim();
    const cookiesText = typeof req.body?.cookies === 'string' ? req.body.cookies : undefined;
    if (!rawUrl) {
      res.status(400).json({ error: 'NO_URL', message: 'Pegá un enlace válido para analizar.' });
      return;
    }

    try {
      const info = await inspectMediaUrl(rawUrl, cookiesText);
      res.json(info);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'No se pudo analizar el enlace.';
      res.status(400).json({ error: 'INSPECT_FAILED', message });
    }
  });

  app.post('/api/media/download', async (req, res) => {
    const rawUrl = String(req.body?.url || '').trim();
    const rawFormat = String(req.body?.format || 'mp4');
    const format: 'mp4' | 'mp3' | 'original' =
      rawFormat === 'mp3' ? 'mp3' : rawFormat === 'original' ? 'original' : 'mp4';
    const rawQuality = String(req.body?.quality || '720');
    const quality: '720' | '1080' | 'best' =
      rawQuality === '1080' || rawQuality === 'best' ? rawQuality : '720';
    const cookiesText = typeof req.body?.cookies === 'string' ? req.body.cookies : undefined;

    if (!rawUrl) {
      res.status(400).json({ error: 'NO_URL', message: 'Falta el enlace del contenido.' });
      return;
    }

    let downloaded: Awaited<ReturnType<typeof downloadMediaToTempFile>> | null = null;
    try {
      downloaded = await downloadMediaToTempFile(rawUrl, format, quality, cookiesText);
      const stat = await fs.promises.stat(downloaded.filePath);

      res.setHeader('Content-Type', downloaded.mimeType);
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader(
        'Content-Disposition',
        `attachment; filename*=UTF-8''${encodeURIComponent(downloaded.fileName)}`,
      );
      res.setHeader('X-Media-Filename', encodeURIComponent(downloaded.fileName));

      const stream = fs.createReadStream(downloaded.filePath);
      const cleanup = () => {
        if (downloaded) {
          fs.promises.rm(downloaded.tempDir, { recursive: true, force: true }).catch(() => {});
          downloaded = null;
        }
      };

      res.on('finish', cleanup);
      res.on('close', cleanup);
      stream.on('error', (err) => {
        console.error('Stream error en /api/media/download:', err);
        cleanup();
        if (!res.headersSent) {
          res.status(500).json({ error: 'STREAM_ERROR', message: 'Error enviando el archivo.' });
        }
      });
      stream.pipe(res);
    } catch (err) {
      if (downloaded) {
        await fs.promises.rm(downloaded.tempDir, { recursive: true, force: true }).catch(() => {});
      }
      const message = err instanceof Error ? err.message : 'No se pudo descargar el video.';
      res.status(400).json({ error: 'DOWNLOAD_FAILED', message });
    }
  });

  app.get('/api/export-chrome-extension', async (req, res) => {
    try {
      const extDir = path.resolve(__dirname, 'chrome-extension');
      if (!fs.existsSync(extDir)) {
        res.status(404).json({ error: 'No se encontró la carpeta de la extensión.' });
        return;
      }

      const { default: JSZip } = await import('jszip');
      const proto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
      const host = String(req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`).split(',')[0].trim();
      const origin = `${proto}://${host}`;

      const zip = new JSZip();
      const rootFolder = zip.folder('Irujo_Legal_Tools_Extension_Chrome');
      if (!rootFolder) {
        throw new Error('No se pudo armar el ZIP de la extensión.');
      }

      const files = await fs.promises.readdir(extDir);
      for (const name of files) {
        const full = path.join(extDir, name);
        const stat = await fs.promises.stat(full);
        if (!stat.isFile()) continue;
        if (name === 'config.json') {
          rootFolder.file('config.json', JSON.stringify({ serverUrl: origin }, null, 2));
        } else {
          rootFolder.file(name, await fs.promises.readFile(full));
        }
      }

      const iconPath = path.resolve(__dirname, 'public/pwa-192x192.png');
      if (fs.existsSync(iconPath)) {
        rootFolder.file('icon128.png', await fs.promises.readFile(iconPath));
      }

      const zipBuffer = await zip.generateAsync({
        type: 'nodebuffer',
        compression: 'DEFLATE',
        compressionOptions: { level: 6 },
      });

      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        'attachment; filename="Irujo_Legal_Tools_Extension_Chrome.zip"',
      );
      res.send(zipBuffer);
    } catch (err) {
      console.error('Error exportando extensión de Chrome:', err);
      res.status(500).json({ error: 'Error generando el paquete de extensión Chrome.' });
    }
  });

  app.post('/api/transcribe', upload.single('file'), async (req, res) => {
    const file = req.file;
    if (!file) {
      res.status(400).json({ error: 'NO_FILE', message: 'No se recibió ningún archivo de audio o video.' });
      return;
    }

    if (!process.env.GEMINI_API_KEY || !process.env.GEMINI_API_KEY.trim()) {
      await fs.promises.unlink(file.path).catch(() => {});
      res.status(503).json({
        error: 'GEMINI_NOT_CONFIGURED',
        message: 'La clave de Gemini no está configurada en el servidor.',
      });
      return;
    }

    const rawMode = String(req.body?.mode || 'literal');
    const mode: TranscriptionMode =
      rawMode === 'timestamps' || rawMode === 'clean' ? rawMode : 'literal';
    const outputFormat = String(req.body?.outputFormat || 'txt');
    const mimeType = normalizeMimeType(req.body?.mimeType || file.mimetype, file.originalname);
    const prompt = buildTranscriptionPrompt(mode, outputFormat);

    let uploadedFileName: string | undefined;

    try {
      let mediaPart: Part;

      if (file.size <= INLINE_THRESHOLD_BYTES) {
        const bytes = await fs.promises.readFile(file.path);
        mediaPart = {
          inlineData: {
            mimeType,
            data: bytes.toString('base64'),
          },
        };
      } else {
        const uploaded = await ai.files.upload({
          file: file.path,
          config: { mimeType },
        });
        uploadedFileName = uploaded.name;

        let current = uploaded;
        let attempts = 0;
        while (current.state === 'PROCESSING' && attempts < 30 && current.name) {
          await new Promise((r) => setTimeout(r, 1500));
          current = await ai.files.get({ name: current.name });
          attempts += 1;
        }

        if (current.state === 'FAILED' || !current.uri) {
          throw new Error('No se pudo procesar el archivo multimedia en Gemini.');
        }

        mediaPart = createPartFromUri(current.uri, current.mimeType || mimeType);
      }

      const response = await ai.models.generateContent({
        model: 'gemini-3.5-transcribe',
        contents: {
          parts: [mediaPart, { text: prompt }],
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        res.status(502).json({
          error: 'EMPTY_RESPONSE',
          message: 'El modelo no devolvió texto para este archivo.',
        });
        return;
      }

      const srt = outputFormat === 'srt' || mode === 'timestamps' ? buildSrtFromTranscript(text) : undefined;
      res.json({
        text,
        srt,
        mode,
        engine: 'gemini-3.5-transcribe',
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Error interno al transcribir.';
      console.error('Error en /api/transcribe:', err);
      res.status(500).json({
        error: 'TRANSCRIPTION_FAILED',
        message,
      });
    } finally {
      await fs.promises.unlink(file.path).catch(() => {});
      if (uploadedFileName) {
        await ai.files.delete({ name: uploadedFileName }).catch(() => {});
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { build: viteBuild, createServer: createViteServer } = await import('vite');
    const { default: JSZip } = await import('jszip');

    const buildStandaloneConverterHtml = async (): Promise<string> => {
      const buildResult = await viteBuild({
        root: __dirname,
        mode: 'standalone',
        logLevel: 'silent',
        define: {
          'import.meta.env.DEV': 'false',
          'import.meta.env.PROD': 'true',
          'import.meta.url': 'window.location.href',
        },
        build: {
          write: false,
          cssCodeSplit: false,
          rollupOptions: {
            output: {
              format: 'iife',
            },
          },
        },
      });

      const outputs = Array.isArray(buildResult)
        ? buildResult.flatMap((r) => ('output' in r ? r.output : []))
        : 'output' in buildResult
          ? buildResult.output
          : [];

      const htmlAsset = outputs.find(
        (item) => item.type === 'asset' && item.fileName === 'index.html',
      );
      const jsChunk = outputs.find((item) => item.type === 'chunk' && item.isEntry);
      const cssAssets = outputs.filter(
        (item) => item.type === 'asset' && item.fileName.endsWith('.css'),
      );

      if (!htmlAsset || htmlAsset.type !== 'asset' || !jsChunk || jsChunk.type !== 'chunk') {
        throw new Error('No se pudo generar el HTML autónomo.');
      }

      let html = String(htmlAsset.source);
      const combinedCss = cssAssets
        .map((a) => (a.type === 'asset' ? String(a.source) : ''))
        .join('\n')
        .replace(/<\/style/gi, '<\\/style');

      html = html.replace(/<link[^>]+rel="stylesheet"[^>]+href="\/assets\/[^"]+"[^>]*>/gi, '');
      html = html.replace(/<script[^>]+src="\/assets\/[^"]+"[^>]*><\/script>/gi, '');

      if (combinedCss) {
        html = html.replace('</head>', () => `<style>${combinedCss}</style>\n</head>`);
      }

      const jsBase64 = Buffer.from(jsChunk.code, 'utf-8').toString('base64');
      const loaderScript = `<script>(function(){var b=atob("${jsBase64}"),u=new Uint8Array(b.length);for(var i=0;i<b.length;i++)u[i]=b.charCodeAt(i);var s=document.createElement("script");s.src=URL.createObjectURL(new Blob([u],{type:"text/javascript;charset=utf-8"}));document.body.appendChild(s);})();</script>`;

      return html.replace('</body>', () => `${loaderScript}\n</body>`);
    };

    app.get('/api/export-html', async (_req, res) => {
      try {
        const html = await buildStandaloneConverterHtml();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="Irujo_Legal_FILE_Converter.html"',
        );
        res.send(html);
      } catch (err) {
        console.error('Error exportando HTML autónomo:', err);
        res.status(500).json({
          error: 'Error generando el archivo HTML descargable.',
        });
      }
    });

    app.get('/api/export-netlify-zip', async (req, res) => {
      const tmpOutDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'irujo-netlify-'));
      try {
        await viteBuild({
          root: __dirname,
          mode: 'production',
          logLevel: 'silent',
          define: {
            'import.meta.env.DEV': 'false',
            'import.meta.env.PROD': 'true',
          },
          build: {
            outDir: tmpOutDir,
            emptyOutDir: true,
          },
        });

        // Include local FFmpeg & PDF.js worker assets so Netlify static hosting works without CDN failures
        if (fs.existsSync(ffmpegCoreDir)) {
          await fs.promises.cp(ffmpegCoreDir, path.join(tmpOutDir, 'ffmpeg-core'), {
            recursive: true,
            force: true,
          });
        }
        if (fs.existsSync(pdfjsBuildDir)) {
          await fs.promises.cp(pdfjsBuildDir, path.join(tmpOutDir, 'pdfjs-worker'), {
            recursive: true,
            force: true,
          });
        }
        await fs.promises.writeFile(
          path.join(tmpOutDir, '_redirects'),
          '/* /index.html 200\n',
          'utf8',
        );

        // Include Chrome Extension ZIP directly inside static Netlify deployment
        const extDir = path.resolve(__dirname, 'chrome-extension');
        if (fs.existsSync(extDir)) {
          const proto = String(req.get('x-forwarded-proto') || req.protocol || 'https').split(',')[0].trim();
          const host = String(req.get('x-forwarded-host') || req.get('host') || `localhost:${PORT}`).split(',')[0].trim();
          const origin = `${proto}://${host}`;
          const extZip = new JSZip();
          const extRoot = extZip.folder('Irujo_Legal_Tools_Extension_Chrome');
          if (extRoot) {
            const extFiles = await fs.promises.readdir(extDir);
            for (const name of extFiles) {
              const full = path.join(extDir, name);
              const stat = await fs.promises.stat(full);
              if (!stat.isFile()) continue;
              if (name === 'config.json') {
                extRoot.file('config.json', JSON.stringify({ serverUrl: origin }, null, 2));
              } else {
                extRoot.file(name, await fs.promises.readFile(full));
              }
            }
            const iconPath = path.resolve(__dirname, 'public/pwa-192x192.png');
            if (fs.existsSync(iconPath)) {
              extRoot.file('icon128.png', await fs.promises.readFile(iconPath));
            }
            const extBuf = await extZip.generateAsync({
              type: 'nodebuffer',
              compression: 'DEFLATE',
              compressionOptions: { level: 6 },
            });
            await fs.promises.writeFile(
              path.join(tmpOutDir, 'Irujo_Legal_Tools_Extension_Chrome.zip'),
              extBuf,
            );
          }
        }

        const zip = new JSZip();
        const addDirectoryToZip = async (folder: InstanceType<typeof JSZip>, dir: string) => {
          const entries = await fs.promises.readdir(dir, { withFileTypes: true });
          for (const entry of entries) {
            const fullPath = path.join(dir, entry.name);
            if (entry.isDirectory()) {
              const subFolder = folder.folder(entry.name);
              if (subFolder) {
                await addDirectoryToZip(subFolder, fullPath);
              }
            } else if (entry.isFile()) {
              const data = await fs.promises.readFile(fullPath);
              folder.file(entry.name, data);
            }
          }
        };

        await addDirectoryToZip(zip, tmpOutDir);
        const zipBuffer = await zip.generateAsync({
          type: 'nodebuffer',
          compression: 'DEFLATE',
          compressionOptions: { level: 6 },
        });

        res.setHeader('Content-Type', 'application/zip');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="Irujo_Legal_Tools_Netlify_PWA.zip"',
        );
        res.send(zipBuffer);
      } catch (err) {
        console.error('Error exportando ZIP PWA para Netlify:', err);
        res.status(500).json({
          error: 'Error generando el paquete PWA para Netlify.',
        });
      } finally {
        await fs.promises.rm(tmpOutDir, { recursive: true, force: true }).catch(() => {});
      }
    });

    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'API_NOT_FOUND', message: 'Ruta de API no encontrada.' });
    });

    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.all('/api/*', (_req, res) => {
      res.status(404).json({ error: 'API_NOT_FOUND', message: 'Ruta de API no encontrada.' });
    });

    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Irujo Legal Tools - FILE Converter listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
