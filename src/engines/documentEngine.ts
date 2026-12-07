import JSZip from 'jszip';
import mammoth from 'mammoth';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist';
import PptxGenJS from 'pptxgenjs';
import * as XLSX from 'xlsx';
import heic2any from 'heic2any';
import type {
  ConversionSettings,
  GeneratedOutput,
  TargetId,
  TranscriptSession,
  TranscriptionMode,
} from '../types/converter';
import {
  buildRtfDocBlob,
  classifyFileExtension,
  extractTextFromRtf,
  getBaseName,
  getFileExtension,
} from '../utils/fileHelpers';
import {
  extractCompactAudioForTranscription,
  transcodeMediaWithFFmpeg,
} from './ffmpegEngine';

pdfjsLib.GlobalWorkerOptions.workerSrc =
  typeof window !== 'undefined' && window.location.protocol === 'file:'
    ? `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`
    : '/pdfjs-worker/pdf.worker.min.mjs';

let pdfWorkerReadyPromise: Promise<void> | null = null;

async function ensurePdfWorkerReady(): Promise<void> {
  if (typeof window === 'undefined' || window.location.protocol !== 'file:') return;
  if (!pdfWorkerReadyPromise) {
    pdfWorkerReadyPromise = (async () => {
      try {
        const res = await fetch(
          `https://cdn.jsdelivr.net/npm/pdfjs-dist@${pdfjsLib.version}/build/pdf.worker.min.mjs`,
        );
        if (res.ok) {
          const code = await res.text();
          pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(
            new Blob([code], { type: 'text/javascript' }),
          );
        }
      } catch {
        // Fallback to default pdf.js worker behavior
      }
    })();
  }
  await pdfWorkerReadyPromise;
}

let whisperPipelinePromise: Promise<unknown> | null = null;

async function normalizeImageFileToBlob(file: File): Promise<Blob> {
  const ext = getFileExtension(file.name);
  if (ext === 'heic' || ext === 'heif') {
    const converted = await heic2any({
      blob: file,
      toType: 'image/png',
      quality: 0.92,
    });
    return Array.isArray(converted) ? converted[0] : converted;
  }
  return file;
}

function sanitizeWinAnsiText(input: string): string {
  return input
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\t/g, '  ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/[^\x20-\x7E\xA0-\xFF\n]/g, ' ');
}

async function renderTextToPdfBlob(title: string, bodyText: string): Promise<Blob> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const margin = 52;
  const maxLineWidth = pageWidth - margin * 2;
  const fontSize = 10.5;
  const lineHeight = 15;

  const cleanBody = sanitizeWinAnsiText(bodyText);
  const cleanTitle = sanitizeWinAnsiText(title);

  const wrapParagraph = (paragraph: string): string[] => {
    if (!paragraph.trim()) return [''];
    const words = paragraph.split(/\s+/);
    const lines: string[] = [];
    let current = '';

    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (fontRegular.widthOfTextAtSize(candidate, fontSize) <= maxLineWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  };

  const allLines: string[] = [];
  cleanBody.split('\n').forEach((para) => {
    allLines.push(...wrapParagraph(para));
  });

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  page.drawText(cleanTitle, {
    x: margin,
    y,
    size: 13,
    font: fontBold,
    color: rgb(0.08, 0.12, 0.2),
  });
  y -= 24;

  for (const line of allLines) {
    if (y < margin + lineHeight) {
      page = pdfDoc.addPage([pageWidth, pageHeight]);
      y = pageHeight - margin;
    }
    if (line.length > 0) {
      page.drawText(line, {
        x: margin,
        y,
        size: fontSize,
        font: fontRegular,
        color: rgb(0.12, 0.15, 0.22),
      });
    }
    y -= lineHeight;
  }

  const outBytes = await pdfDoc.save({ useObjectStreams: true });
  return new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' });
}

async function extractOdtText(arrayBuffer: ArrayBuffer): Promise<string> {
  const zip = await JSZip.loadAsync(arrayBuffer);
  const contentFile = zip.file('content.xml');
  if (!contentFile) {
    throw new Error('Archivo ODT sin content.xml legible.');
  }
  const xmlText = await contentFile.async('string');
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const paragraphs = Array.from(doc.getElementsByTagName('text:p'));
  if (paragraphs.length > 0) {
    return paragraphs.map((p) => p.textContent || '').join('\n').trim();
  }
  return (doc.documentElement.textContent || '').trim();
}

async function extractWordLikeTextAndHtml(
  file: File,
): Promise<{ text: string; html: string }> {
  const ext = getFileExtension(file.name);
  const arrayBuffer = await file.arrayBuffer();

  if (ext === 'docx') {
    const [rawRes, htmlRes] = await Promise.all([
      mammoth.extractRawText({ arrayBuffer }),
      mammoth.convertToHtml({ arrayBuffer }),
    ]);
    return { text: rawRes.value.trim(), html: htmlRes.value };
  }

  if (ext === 'odt') {
    const text = await extractOdtText(arrayBuffer);
    const escaped = text
      .split('\n')
      .map((line) => `<p>${line.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
      .join('');
    return { text, html: escaped };
  }

  // RTF or HTML-based .doc
  const rawText = new TextDecoder('utf-8', { fatal: false }).decode(arrayBuffer);
  if (rawText.trimStart().startsWith('{\\rtf')) {
    const text = extractTextFromRtf(rawText);
    const html = text
      .split('\n')
      .map((line) => `<p>${line.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</p>`)
      .join('');
    return { text, html };
  }

  if (/<html|<body|<p/i.test(rawText)) {
    const parsed = new DOMParser().parseFromString(rawText, 'text/html');
    const text = (parsed.body?.innerText || parsed.body?.textContent || rawText).trim();
    return { text, html: parsed.body?.innerHTML || rawText };
  }

  // Fallback: try mammoth in case it's a renamed .docx, otherwise extract printable runs
  try {
    const res = await mammoth.extractRawText({ arrayBuffer });
    if (res.value.trim()) {
      return { text: res.value.trim(), html: `<pre>${res.value}</pre>` };
    }
  } catch {
    // ignore
  }

  const printable = rawText.replace(/[^\x20-\x7E\xA0-\xFF\n\r\t]/g, ' ').replace(/ {3,}/g, '\n').trim();
  return { text: printable, html: `<pre>${printable}</pre>` };
}

async function decodeAudioTo16kMono(file: File): Promise<Float32Array> {
  const arrayBuffer = await file.arrayBuffer();
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioCtx = new AudioCtx({ sampleRate: 16000 });
  try {
    const decoded = await audioCtx.decodeAudioData(arrayBuffer);
    const offlineCtx = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * 16000)), 16000);
    const source = offlineCtx.createBufferSource();
    source.buffer = decoded;
    source.connect(offlineCtx.destination);
    source.start(0);
    const rendered = await offlineCtx.startRendering();
    return rendered.getChannelData(0);
  } finally {
    await audioCtx.close().catch(() => {});
  }
}

async function transcribeWithOfflineWhisper(
  file: File,
  onStatus?: (msg: string) => void,
): Promise<string> {
  onStatus?.('Cargando respaldo local Whisper Small...');
  if (!whisperPipelinePromise) {
    whisperPipelinePromise = (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.allowLocalModels = false;
      if (typeof window !== 'undefined' && window.location.protocol === 'file:' && env.backends?.onnx?.wasm) {
        env.backends.onnx.wasm.wasmPaths = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.21.0/dist/';
      }
      const fileProgress: Record<string, number> = {};
      return pipeline('automatic-speech-recognition', 'Xenova/whisper-small', {
        device: 'wasm',
        dtype: 'q8',
        progress_callback: (p: { status?: string; file?: string; progress?: number }) => {
          if (p.status === 'progress' && p.file && typeof p.progress === 'number') {
            fileProgress[p.file] = p.progress;
            const vals = Object.values(fileProgress);
            const avg = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
            onStatus?.(`Descargando respaldo offline Whisper Small (${avg}%)...`);
          }
        },
      });
    })();
  }

  const transcriber = (await whisperPipelinePromise) as (
    audio: Float32Array,
    opts: Record<string, unknown>,
  ) => Promise<{ text?: string }>;

  onStatus?.(`Decodificando pista de voz de ${file.name}...`);
  const float32Audio = await decodeAudioTo16kMono(file);
  onStatus?.('Transcribiendo audio localmente en español...');
  const output = await transcriber(float32Audio, {
    language: 'spanish',
    task: 'transcribe',
    chunk_length_s: 30,
    stride_length_s: 5,
    return_timestamps: false,
  });

  return (output.text || '').trim();
}

export async function transcribeMediaFile(
  file: File,
  mode: TranscriptionMode,
  outputFormat: 'txt' | 'doc',
  onStatus?: (msg: string) => void,
): Promise<TranscriptSession> {
  const category = classifyFileExtension(getFileExtension(file.name));
  let fileForUpload = file;

  // If video is larger than 8 MB, extract speech-optimized MP3 locally first for faster upload
  if (category === 'video' && file.size > 8 * 1024 * 1024) {
    fileForUpload = await extractCompactAudioForTranscription(file, onStatus);
  }

  if (navigator.onLine && window.location.protocol !== 'file:') {
    try {
      onStatus?.(`Transcribiendo "${file.name}"...`);
      const formData = new FormData();
      formData.append('file', fileForUpload);
      formData.append('mode', mode);
      formData.append('outputFormat', outputFormat);
      formData.append('mimeType', fileForUpload.type || '');

      const res = await fetch('/api/transcribe', {
        method: 'POST',
        body: formData,
      });

      if (res.ok) {
        const data = (await res.json()) as { text: string };
        return {
          sourceName: file.name,
          sourceFile: file,
          text: data.text,
          engine: 'gemini',
          mode,
        };
      }

      const errBody = await res.json().catch(() => ({}));
      console.warn('Transcripción en servidor no disponible, usando respaldo local:', errBody);
    } catch (err) {
      console.warn('Error llamando a /api/transcribe, usando respaldo local:', err);
    }
  }

  onStatus?.('Usando motor local Whisper Small sin conexión...');
  const localText = await transcribeWithOfflineWhisper(fileForUpload, onStatus);
  return {
    sourceName: file.name,
    sourceFile: file,
    text: localText,
    engine: 'whisper-offline',
    mode,
  };
}

export interface ConversionResult {
  outputs: GeneratedOutput[];
  transcripts: TranscriptSession[];
}

export async function runConversionBatch(
  files: File[],
  targetId: TargetId,
  settings: ConversionSettings,
  onStatus?: (msg: string) => void,
): Promise<ConversionResult> {
  const quality = settings.quality / 100;
  const outputs: GeneratedOutput[] = [];
  const transcripts: TranscriptSession[] = [];

  if (targetId === 'zip_pack') {
    onStatus?.(`Empaquetando ${files.length} archivo(s) en ZIP...`);
    const zip = new JSZip();
    for (const f of files) {
      zip.file(f.name, await f.arrayBuffer());
    }
    const zipBlob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
    const base = getBaseName(files[0].name);
    outputs.push({ name: `${base} (comprimido).zip`, blob: zipBlob });
    return { outputs, transcripts };
  }

  // Merge multiple images into a single PDF if requested
  if (
    targetId === 'pdf' &&
    files.every((f) => classifyFileExtension(getFileExtension(f.name)) === 'image')
  ) {
    if (settings.mergeImagesToPdf) {
      onStatus?.('Unificando imágenes en PDF...');
      const pdfDoc = await PDFDocument.create();
      for (const f of files) {
        const normalized = await normalizeImageFileToBlob(f);
        const imgBitmap = await createImageBitmap(normalized);
        const canvas = document.createElement('canvas');
        canvas.width = imgBitmap.width;
        canvas.height = imgBitmap.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.drawImage(imgBitmap, 0, 0);
        }
        const jpgBlob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Error generando JPG'))), 'image/jpeg', quality),
        );
        const jpgBytes = await jpgBlob.arrayBuffer();
        const embedded = await pdfDoc.embedJpg(jpgBytes);
        const page = pdfDoc.addPage([imgBitmap.width, imgBitmap.height]);
        page.drawImage(embedded, { x: 0, y: 0, width: imgBitmap.width, height: imgBitmap.height });
      }
      const outBytes = await pdfDoc.save({ useObjectStreams: true });
      outputs.push({
        name: `${getBaseName(files[0].name)} (convertido).pdf`,
        blob: new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' }),
      });
      return { outputs, transcripts };
    }

    for (const f of files) {
      onStatus?.(`Convirtiendo ${f.name} a PDF...`);
      const pdfDoc = await PDFDocument.create();
      const normalized = await normalizeImageFileToBlob(f);
      const imgBitmap = await createImageBitmap(normalized);
      const canvas = document.createElement('canvas');
      canvas.width = imgBitmap.width;
      canvas.height = imgBitmap.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(imgBitmap, 0, 0);
      }
      const jpgBlob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Error generando JPG'))), 'image/jpeg', quality),
      );
      const embedded = await pdfDoc.embedJpg(await jpgBlob.arrayBuffer());
      const page = pdfDoc.addPage([imgBitmap.width, imgBitmap.height]);
      page.drawImage(embedded, { x: 0, y: 0, width: imgBitmap.width, height: imgBitmap.height });
      const outBytes = await pdfDoc.save({ useObjectStreams: true });
      outputs.push({
        name: `${getBaseName(f.name)} (convertido).pdf`,
        blob: new Blob([new Uint8Array(outBytes)], { type: 'application/pdf' }),
      });
    }
    return { outputs, transcripts };
  }

  if (targetId === 'ppt') {
    onStatus?.('Generando presentación de diapositivas...');
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE';

    for (const f of files) {
      const ext = getFileExtension(f.name);
      const cat = classifyFileExtension(ext);
      if (cat === 'image') {
        const normalized = await normalizeImageFileToBlob(f);
        const dataUrl = await new Promise<string>((res) => {
          const reader = new FileReader();
          reader.onload = () => res(String(reader.result));
          reader.readAsDataURL(normalized);
        });
        const slide = pptx.addSlide();
        slide.addImage({
          data: dataUrl,
          x: 0.5,
          y: 0.4,
          w: 12.3,
          h: 6.7,
          sizing: { type: 'contain', w: 12.3, h: 6.7 },
        });
      } else if (ext === 'pdf') {
        await ensurePdfWorkerReady();
        const bytes = await f.arrayBuffer();
        const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
        for (let p = 1; p <= pdf.numPages; p++) {
          const page = await pdf.getPage(p);
          const vp = page.getViewport({ scale: 1.5 });
          const canvas = document.createElement('canvas');
          canvas.width = vp.width;
          canvas.height = vp.height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
          }
          const imgData = canvas.toDataURL('image/jpeg', quality);
          const slide = pptx.addSlide();
          slide.addImage({
            data: imgData,
            x: 0.5,
            y: 0.4,
            w: 12.3,
            h: 6.7,
            sizing: { type: 'contain', w: 12.3, h: 6.7 },
          });
        }
      } else {
        const txt = await f.text();
        const chunks = txt.match(/[\s\S]{1,1200}/g) || [txt];
        chunks.forEach((chunk) => {
          const slide = pptx.addSlide();
          slide.addText(chunk, {
            x: 0.7,
            y: 0.6,
            w: 11.9,
            h: 6.2,
            fontSize: 16,
            color: '1E293B',
            valign: 'top',
          });
        });
      }
    }

    const pptBlob = (await pptx.write({ outputType: 'blob' })) as Blob;
    outputs.push({
      name: `${getBaseName(files[0].name)} (convertido).pptx`,
      blob: pptBlob,
    });
    return { outputs, transcripts };
  }

  // Per-file conversions
  for (const f of files) {
    const ext = getFileExtension(f.name);
    const cat = classifyFileExtension(ext);
    const base = getBaseName(f.name);

    // 1. FFmpeg multimedia conversions
    if (
      (targetId === 'mp3' && (cat === 'video' || cat === 'audio')) ||
      (['mp4', 'avi', 'flv', 'gif'].includes(targetId) && cat === 'video')
    ) {
      const { blob, ext: outExt } = await transcodeMediaWithFFmpeg(
        f,
        targetId as 'mp3' | 'mp4' | 'avi' | 'flv' | 'gif',
        settings.quality,
        onStatus,
      );
      outputs.push({ name: `${base} (convertido).${outExt}`, blob });
      continue;
    }

    // 2. Audio / Video transcription to TXT or DOC
    if ((cat === 'audio' || cat === 'video') && ['txt', 'doc'].includes(targetId)) {
      const session = await transcribeMediaFile(
        f,
        settings.transcriptionMode,
        targetId as 'txt' | 'doc',
        onStatus,
      );
      transcripts.push(session);

      if (targetId === 'txt') {
        outputs.push({
          name: `${base} (transcripcion).txt`,
          blob: new Blob([session.text], { type: 'text/plain;charset=utf-8' }),
        });
      } else if (targetId === 'doc') {
        outputs.push({
          name: `${base} (transcripcion).doc`,
          blob: buildRtfDocBlob(`TRANSCRIPCIÓN: ${f.name}`, session.text),
        });
      }
      continue;
    }

    // 3. PDF -> Images (JPG / PNG / WEBP)
    if (cat === 'pdf' && ['jpg', 'png', 'webp'].includes(targetId)) {
      onStatus?.(`Renderizando páginas de ${f.name}...`);
      await ensurePdfWorkerReady();
      const bytes = await f.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
      const mime =
        targetId === 'png' ? 'image/png' : targetId === 'webp' ? 'image/webp' : 'image/jpeg';

      for (let p = 1; p <= pdf.numPages; p++) {
        onStatus?.(`Renderizando ${f.name} — pág. ${p}/${pdf.numPages}...`);
        const page = await pdf.getPage(p);
        const vp = page.getViewport({ scale: settings.dpiScale });
        const canvas = document.createElement('canvas');
        canvas.width = vp.width;
        canvas.height = vp.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          if (targetId === 'jpg') {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
          await page.render({ canvas, canvasContext: ctx, viewport: vp }).promise;
        }
        const blob = await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Error exportando página'))), mime, quality),
        );
        const suffix = pdf.numPages > 1 ? `_pag_${String(p).padStart(2, '0')}` : '';
        outputs.push({ name: `${base}${suffix} (convertido).${targetId}`, blob });
      }
      continue;
    }

    // 4. Image -> Image (JPG / PNG / WEBP) including HEIC
    if (cat === 'image' && ['jpg', 'png', 'webp'].includes(targetId)) {
      onStatus?.(`Convirtiendo imagen ${f.name} a ${targetId.toUpperCase()}...`);
      const normalized = await normalizeImageFileToBlob(f);
      const imgBitmap = await createImageBitmap(normalized);
      const canvas = document.createElement('canvas');
      canvas.width = imgBitmap.width;
      canvas.height = imgBitmap.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        if (targetId === 'jpg') {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        ctx.drawImage(imgBitmap, 0, 0);
      }
      const mime =
        targetId === 'png' ? 'image/png' : targetId === 'webp' ? 'image/webp' : 'image/jpeg';
      const blob = await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Error convirtiendo imagen'))), mime, quality),
      );
      outputs.push({ name: `${base} (convertido).${targetId}`, blob });
      continue;
    }

    // 5. PDF -> TXT / DOC / HTML
    if (cat === 'pdf' && ['txt', 'doc', 'html'].includes(targetId)) {
      onStatus?.(`Extrayendo texto de ${f.name}...`);
      await ensurePdfWorkerReady();
      const bytes = await f.arrayBuffer();
      const pdf = await pdfjsLib.getDocument({ data: bytes }).promise;
      let extracted = '';
      for (let p = 1; p <= pdf.numPages; p++) {
        const page = await pdf.getPage(p);
        const content = await page.getTextContent();
        extracted +=
          content.items
            .map((item) => ('str' in item ? item.str : ''))
            .join(' ') + '\n\n';
      }
      extracted = extracted.trim();

      if (targetId === 'txt') {
        outputs.push({
          name: `${base} (convertido).txt`,
          blob: new Blob([extracted], { type: 'text/plain;charset=utf-8' }),
        });
      } else if (targetId === 'doc') {
        outputs.push({
          name: `${base} (convertido).doc`,
          blob: buildRtfDocBlob(base, extracted),
        });
      } else if (targetId === 'html') {
        const safe = extracted.replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${base}</title></head><body style="font-family:sans-serif;max-width:820px;margin:40px auto;line-height:1.6;"><pre style="white-space:pre-wrap;">${safe}</pre></body></html>`;
        outputs.push({
          name: `${base} (convertido).html`,
          blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
        });
      }
      continue;
    }

    // 6. Word / ODT / RTF -> TXT / HTML / DOC / PDF
    if (cat === 'word') {
      onStatus?.(`Procesando documento ${f.name}...`);
      const { text, html } = await extractWordLikeTextAndHtml(f);
      if (targetId === 'txt') {
        outputs.push({
          name: `${base} (convertido).txt`,
          blob: new Blob([text], { type: 'text/plain;charset=utf-8' }),
        });
      } else if (targetId === 'html') {
        const fullHtml = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${base}</title></head><body style="font-family:sans-serif;max-width:820px;margin:40px auto;line-height:1.6;">${html}</body></html>`;
        outputs.push({
          name: `${base} (convertido).html`,
          blob: new Blob([fullHtml], { type: 'text/html;charset=utf-8' }),
        });
      } else if (targetId === 'doc') {
        outputs.push({
          name: `${base} (convertido).doc`,
          blob: buildRtfDocBlob(base, text),
        });
      } else if (targetId === 'pdf') {
        outputs.push({
          name: `${base} (convertido).pdf`,
          blob: await renderTextToPdfBlob(base, text),
        });
      }
      continue;
    }

    // 7. Spreadsheets (XLS / XLSX / ODS / CSV) -> XLS (OpenOffice BIFF8) / TXT / HTML / PDF
    if (cat === 'excel') {
      onStatus?.(`Procesando planilla ${f.name}...`);
      const data = await f.arrayBuffer();
      const wb = XLSX.read(data);
      const firstSheet = wb.Sheets[wb.SheetNames[0]];

      if (targetId === 'xls') {
        const outBuf = XLSX.write(wb, { bookType: 'biff8', type: 'array' });
        outputs.push({
          name: `${base} (convertido).xls`,
          blob: new Blob([outBuf], { type: 'application/vnd.ms-excel' }),
        });
      } else if (targetId === 'txt') {
        const csv = XLSX.utils.sheet_to_csv(firstSheet);
        outputs.push({
          name: `${base} (convertido).txt`,
          blob: new Blob([csv], { type: 'text/plain;charset=utf-8' }),
        });
      } else if (targetId === 'html') {
        const htmlTable = XLSX.utils.sheet_to_html(firstSheet);
        outputs.push({
          name: `${base} (convertido).html`,
          blob: new Blob([htmlTable], { type: 'text/html;charset=utf-8' }),
        });
      } else if (targetId === 'pdf') {
        const csvText = XLSX.utils.sheet_to_csv(firstSheet);
        outputs.push({
          name: `${base} (convertido).pdf`,
          blob: await renderTextToPdfBlob(base, csvText),
        });
      }
      continue;
    }

    // 8. Text / Markdown / JSON / HTML -> DOC / HTML / TXT / PDF
    if (cat === 'text') {
      onStatus?.(`Convirtiendo texto ${f.name}...`);
      const rawContent = await f.text();
      const plainText =
        ext === 'html' || ext === 'htm'
          ? new DOMParser().parseFromString(rawContent, 'text/html').body?.innerText || rawContent
          : rawContent;

      if (targetId === 'doc') {
        outputs.push({
          name: `${base} (convertido).doc`,
          blob: buildRtfDocBlob(base, plainText),
        });
      } else if (targetId === 'html') {
        const safe = plainText.replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${base}</title></head><body style="font-family:sans-serif;max-width:820px;margin:40px auto;line-height:1.6;"><pre style="white-space:pre-wrap;">${safe}</pre></body></html>`;
        outputs.push({
          name: `${base} (convertido).html`,
          blob: new Blob([html], { type: 'text/html;charset=utf-8' }),
        });
      } else if (targetId === 'txt') {
        outputs.push({
          name: `${base} (convertido).txt`,
          blob: new Blob([plainText], { type: 'text/plain;charset=utf-8' }),
        });
      } else if (targetId === 'pdf') {
        outputs.push({
          name: `${base} (convertido).pdf`,
          blob: await renderTextToPdfBlob(base, plainText),
        });
      }
    }
  }

  return { outputs, transcripts };
}
