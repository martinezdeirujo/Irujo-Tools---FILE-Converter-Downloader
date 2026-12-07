import { FFmpeg } from '@ffmpeg/ffmpeg';
import { fetchFile, toBlobURL } from '@ffmpeg/util';
import type { WhatsAppProfile } from '../types/converter';
import { getFileExtension } from '../utils/fileHelpers';

let ffmpegInstance: FFmpeg | null = null;
let ffmpegLoadingPromise: Promise<FFmpeg> | null = null;

async function getFFmpeg(onStatus?: (msg: string) => void): Promise<FFmpeg> {
  if (ffmpegInstance && ffmpegInstance.loaded) {
    return ffmpegInstance;
  }
  if (ffmpegLoadingPromise) {
    return ffmpegLoadingPromise;
  }

  ffmpegLoadingPromise = (async () => {
    onStatus?.('Inicializando motor FFmpeg local (única vez en la sesión)...');
    const instance = new FFmpeg();

    let coreURL: string;
    let wasmURL: string;
    let classWorkerURL: string | undefined;
    const isFileProtocol = typeof window !== 'undefined' && window.location.protocol === 'file:';

    if (!isFileProtocol) {
      try {
        coreURL = await toBlobURL('/ffmpeg-core/ffmpeg-core.js', 'text/javascript');
        wasmURL = await toBlobURL('/ffmpeg-core/ffmpeg-core.wasm', 'application/wasm');
      } catch {
        coreURL = await toBlobURL(
          'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.js',
          'text/javascript',
        );
        wasmURL = await toBlobURL(
          'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.wasm',
          'application/wasm',
        );
      }
    } else {
      coreURL = await toBlobURL(
        'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.js',
        'text/javascript',
      );
      wasmURL = await toBlobURL(
        'https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/esm/ffmpeg-core.wasm',
        'application/wasm',
      );
      classWorkerURL = createStandaloneWorkerBlobUrl();
    }

    await instance.load(classWorkerURL ? { coreURL, wasmURL, classWorkerURL } : { coreURL, wasmURL });
    ffmpegInstance = instance;
    return instance;
  })();

  try {
    return await ffmpegLoadingPromise;
  } catch (err) {
    ffmpegLoadingPromise = null;
    throw err;
  }
}

function createStandaloneWorkerBlobUrl(): string {
  const workerSource = `
const FFMessageType = {
  LOAD: "LOAD", EXEC: "EXEC", FFPROBE: "FFPROBE", WRITE_FILE: "WRITE_FILE",
  READ_FILE: "READ_FILE", DELETE_FILE: "DELETE_FILE", RENAME: "RENAME",
  CREATE_DIR: "CREATE_DIR", LIST_DIR: "LIST_DIR", DELETE_DIR: "DELETE_DIR",
  ERROR: "ERROR", DOWNLOAD: "DOWNLOAD", PROGRESS: "PROGRESS", LOG: "LOG",
  MOUNT: "MOUNT", UNMOUNT: "UNMOUNT"
};
const ERROR_UNKNOWN_MESSAGE_TYPE = new Error("unknown message type");
const ERROR_NOT_LOADED = new Error("ffmpeg is not loaded");
const ERROR_IMPORT_FAILURE = new Error("failed to import ffmpeg-core.js");
let ffmpeg;
const load = async ({ coreURL: _coreURL, wasmURL: _wasmURL, workerURL: _workerURL }) => {
  const first = !ffmpeg;
  try {
    importScripts(_coreURL);
  } catch {
    self.createFFmpegCore = (await import(_coreURL)).default;
    if (!self.createFFmpegCore) throw ERROR_IMPORT_FAILURE;
  }
  const coreURL = _coreURL;
  const wasmURL = _wasmURL || _coreURL.replace(/.js$/g, ".wasm");
  const workerURL = _workerURL || _coreURL.replace(/.js$/g, ".worker.js");
  ffmpeg = await self.createFFmpegCore({
    mainScriptUrlOrBlob: coreURL + "#" + btoa(JSON.stringify({ wasmURL, workerURL }))
  });
  ffmpeg.setLogger((data) => self.postMessage({ type: FFMessageType.LOG, data }));
  ffmpeg.setProgress((data) => self.postMessage({ type: FFMessageType.PROGRESS, data }));
  return first;
};
const exec = ({ args, timeout = -1 }) => { ffmpeg.setTimeout(timeout); ffmpeg.exec(...args); const r = ffmpeg.ret; ffmpeg.reset(); return r; };
const writeFile = ({ path, data }) => { ffmpeg.FS.writeFile(path, data); return true; };
const readFile = ({ path, encoding }) => ffmpeg.FS.readFile(path, { encoding });
const deleteFile = ({ path }) => { ffmpeg.FS.unlink(path); return true; };
self.onmessage = async ({ data: { id, type, data: _data } }) => {
  const trans = [];
  let data;
  try {
    if (type !== FFMessageType.LOAD && !ffmpeg) throw ERROR_NOT_LOADED;
    switch (type) {
      case FFMessageType.LOAD: data = await load(_data); break;
      case FFMessageType.EXEC: data = exec(_data); break;
      case FFMessageType.WRITE_FILE: data = writeFile(_data); break;
      case FFMessageType.READ_FILE: data = readFile(_data); break;
      case FFMessageType.DELETE_FILE: data = deleteFile(_data); break;
      default: throw ERROR_UNKNOWN_MESSAGE_TYPE;
    }
  } catch (e) {
    self.postMessage({ id, type: FFMessageType.ERROR, data: e.toString() });
    return;
  }
  if (data instanceof Uint8Array) trans.push(data.buffer);
  self.postMessage({ id, type, data }, trans);
};
`;
  return URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
}

function safeInputName(filename: string, fallbackExt = 'bin'): string {
  const ext = getFileExtension(filename) || fallbackExt;
  return `input_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
}

async function cleanupFiles(ff: FFmpeg, names: string[]) {
  for (const name of names) {
    try {
      await ff.deleteFile(name);
    } catch {
      // ignore missing file
    }
  }
}

export async function transcodeMediaWithFFmpeg(
  file: File,
  target: 'mp3' | 'mp4' | 'avi' | 'flv' | 'gif',
  qualityPercent: number,
  onStatus?: (msg: string) => void,
): Promise<{ blob: Blob; ext: string }> {
  const ff = await getFFmpeg(onStatus);
  const inName = safeInputName(file.name, 'mp4');
  const outName = `output_${Date.now()}.${target}`;

  const progressHandler = ({ progress }: { progress: number }) => {
    const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
    if (pct > 0 && pct <= 100) {
      onStatus?.(`Convirtiendo ${file.name} a ${target.toUpperCase()} (${pct}%)...`);
    }
  };

  ff.on('progress', progressHandler);

  try {
    onStatus?.(`Cargando ${file.name} en motor multimedia...`);
    await ff.writeFile(inName, await fetchFile(file));

    if (target === 'mp3') {
      const bitrate = qualityPercent >= 85 ? '256k' : qualityPercent >= 60 ? '192k' : '128k';
      onStatus?.(`Codificando MP3 real (${bitrate})...`);
      const code = await ff.exec(['-i', inName, '-vn', '-c:a', 'libmp3lame', '-b:a', bitrate, outName]);
      if (code !== 0) {
        throw new Error('No se pudo extraer pista MP3 (verificá que el archivo contenga audio).');
      }
      const data = await ff.readFile(outName);
      const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
      return { blob: new Blob([bytes], { type: 'audio/mpeg' }), ext: 'mp3' };
    }

    if (target === 'mp4') {
      const crf = String(Math.round(30 - ((qualityPercent - 30) / 70) * 10)); // 20 (best) to 30 (light)
      onStatus?.(`Convirtiendo a MP4 compatible con WhatsApp...`);
      let code = await ff.exec([
        '-i',
        inName,
        '-c:v',
        'libx264',
        '-preset',
        'ultrafast',
        '-crf',
        crf,
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-movflags',
        '+faststart',
        outName,
      ]);

      if (code !== 0) {
        // Fallback encoder if libx264 rejects odd dimensions or stream
        code = await ff.exec([
          '-i',
          inName,
          '-vf',
          'scale=trunc(iw/2)*2:trunc(ih/2)*2',
          '-c:v',
          'mpeg4',
          '-q:v',
          '5',
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          outName,
        ]);
      }

      if (code !== 0) {
        throw new Error('Error al codificar el video a MP4.');
      }

      const data = await ff.readFile(outName);
      const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
      return { blob: new Blob([bytes], { type: 'video/mp4' }), ext: 'mp4' };
    }

    if (target === 'avi') {
      const qv = qualityPercent >= 80 ? '4' : '7';
      onStatus?.(`Codificando video AVI...`);
      const code = await ff.exec([
        '-i',
        inName,
        '-c:v',
        'mpeg4',
        '-q:v',
        qv,
        '-c:a',
        'libmp3lame',
        '-b:a',
        '128k',
        outName,
      ]);
      if (code !== 0) throw new Error('Error al convertir el video a AVI.');
      const data = await ff.readFile(outName);
      const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
      return { blob: new Blob([bytes], { type: 'video/x-msvideo' }), ext: 'avi' };
    }

    if (target === 'flv') {
      const qv = qualityPercent >= 80 ? '4' : '7';
      onStatus?.(`Codificando video FLV...`);
      const code = await ff.exec([
        '-i',
        inName,
        '-c:v',
        'flv1',
        '-q:v',
        qv,
        '-ar',
        '44100',
        '-c:a',
        'libmp3lame',
        '-b:a',
        '128k',
        outName,
      ]);
      if (code !== 0) throw new Error('Error al convertir el video a FLV.');
      const data = await ff.readFile(outName);
      const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
      return { blob: new Blob([bytes], { type: 'video/x-flv' }), ext: 'flv' };
    }

    // Animated GIF with palettegen + paletteuse
    const fps = qualityPercent >= 75 ? 12 : 8;
    const width = qualityPercent >= 75 ? 480 : 360;
    onStatus?.(`Generando GIF animado (${fps} fps)...`);
    const code = await ff.exec([
      '-i',
      inName,
      '-t',
      '20',
      '-vf',
      `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`,
      '-loop',
      '0',
      outName,
    ]);
    if (code !== 0) throw new Error('Error al generar el GIF animado.');
    const data = await ff.readFile(outName);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    return { blob: new Blob([bytes], { type: 'image/gif' }), ext: 'gif' };
  } finally {
    ff.off('progress', progressHandler);
    await cleanupFiles(ff, [inName, outName]);
  }
}

export interface RecordingTransformOptions {
  crop?: {
    x: number; // normalized 0..1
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

export async function transcodeRecordingToWhatsAppMp4(
  recordedBlob: Blob,
  profile: WhatsAppProfile,
  onStatus?: (msg: string) => void,
  options?: RecordingTransformOptions,
): Promise<Blob> {
  const ff = await getFFmpeg(onStatus);
  const inName = `rec_in_${Date.now()}.webm`;
  const outName = `rec_wa_${Date.now()}.mp4`;

  const progressHandler = ({ progress }: { progress: number }) => {
    const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
    if (pct > 0 && pct <= 100) {
      onStatus?.(`Procesando video limpio para WhatsApp (${pct}%)...`);
    }
  };
  ff.on('progress', progressHandler);

  try {
    await ff.writeFile(inName, await fetchFile(recordedBlob));
    const crf = '25';
    const audioBitrate = '96k';

    let vfChain = 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
    if (options?.crop && options.crop.sourceWidth > 0 && options.crop.sourceHeight > 0) {
      const { x, y, w, h, sourceWidth, sourceHeight } = options.crop;
      const px = Math.max(0, Math.floor((x * sourceWidth) / 2) * 2);
      const py = Math.max(0, Math.floor((y * sourceHeight) / 2) * 2);
      const maxW = Math.max(16, Math.floor((sourceWidth - px) / 2) * 2);
      const maxH = Math.max(16, Math.floor((sourceHeight - py) / 2) * 2);
      const pw = Math.min(maxW, Math.max(16, Math.floor((w * sourceWidth) / 2) * 2));
      const ph = Math.min(maxH, Math.max(16, Math.floor((h * sourceHeight) / 2) * 2));
      vfChain = `crop=${pw}:${ph}:${px}:${py},scale=trunc(iw/2)*2:trunc(ih/2)*2`;
    }

    const trimArgs: string[] = [];
    if (options?.trim) {
      if (options.trim.startSec > 0.05) {
        trimArgs.push('-ss', options.trim.startSec.toFixed(2));
      }
      if (options.trim.endSec > options.trim.startSec + 0.2) {
        trimArgs.push('-to', options.trim.endSec.toFixed(2));
      }
    }

    let code = await ff.exec([
      '-i',
      inName,
      ...trimArgs,
      '-vf',
      vfChain,
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-crf',
      crf,
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      audioBitrate,
      '-movflags',
      '+faststart',
      outName,
    ]);

    if (code !== 0) {
      code = await ff.exec([
        '-i',
        inName,
        ...trimArgs,
        '-vf',
        vfChain,
        '-c:v',
        'mpeg4',
        '-q:v',
        '5',
        '-c:a',
        'aac',
        '-b:a',
        audioBitrate,
        outName,
      ]);
    }

    if (code !== 0) {
      throw new Error('No se pudo convertir la grabación a MP4.');
    }

    const data = await ff.readFile(outName);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    return new Blob([bytes], { type: 'video/mp4' });
  } finally {
    ff.off('progress', progressHandler);
    await cleanupFiles(ff, [inName, outName]);
  }
}

export async function transcodeAudioRecordingToMp3(
  recordedBlob: Blob,
  onStatus?: (msg: string) => void,
  trim?: { startSec: number; endSec: number },
): Promise<Blob> {
  const ff = await getFFmpeg(onStatus);
  const inName = `aud_in_${Date.now()}.webm`;
  const outName = `aud_out_${Date.now()}.mp3`;

  const progressHandler = ({ progress }: { progress: number }) => {
    const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
    if (pct > 0 && pct <= 100) {
      onStatus?.(`Codificando grabación en MP3 (${pct}%)...`);
    }
  };
  ff.on('progress', progressHandler);

  try {
    await ff.writeFile(inName, await fetchFile(recordedBlob));
    const trimArgs: string[] = [];
    if (trim) {
      if (trim.startSec > 0.05) {
        trimArgs.push('-ss', trim.startSec.toFixed(2));
      }
      if (trim.endSec > trim.startSec + 0.2) {
        trimArgs.push('-to', trim.endSec.toFixed(2));
      }
    }
    const code = await ff.exec([
      '-i',
      inName,
      ...trimArgs,
      '-vn',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '192k',
      outName,
    ]);
    if (code !== 0) {
      throw new Error('No se pudo codificar la grabación a MP3.');
    }
    const data = await ff.readFile(outName);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    return new Blob([bytes], { type: 'audio/mpeg' });
  } finally {
    ff.off('progress', progressHandler);
    await cleanupFiles(ff, [inName, outName]);
  }
}

export async function extractCompactAudioForTranscription(
  file: File,
  onStatus?: (msg: string) => void,
): Promise<File> {
  const ff = await getFFmpeg(onStatus);
  const inName = safeInputName(file.name, 'mp4');
  const outName = `speech_${Date.now()}.mp3`;

  try {
    onStatus?.(`Extrayendo pista de audio liviana de ${file.name}...`);
    await ff.writeFile(inName, await fetchFile(file));
    const code = await ff.exec([
      '-i',
      inName,
      '-vn',
      '-ac',
      '1',
      '-ar',
      '16000',
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      outName,
    ]);
    if (code !== 0) {
      return file;
    }
    const data = await ff.readFile(outName);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    const blob = new Blob([bytes], { type: 'audio/mpeg' });
    return new File([blob], `${file.name}.mp3`, { type: 'audio/mpeg' });
  } catch {
    return file;
  } finally {
    await cleanupFiles(ff, [inName, outName]);
  }
}

export async function muxVideoAndAudioBlobs(
  videoBlob: Blob,
  audioBlob: Blob,
  onStatus?: (msg: string) => void,
): Promise<Blob> {
  const ff = await getFFmpeg(onStatus);
  const vIn = `mux_v_${Date.now()}.mp4`;
  const aIn = `mux_a_${Date.now()}.m4a`;
  const outName = `mux_out_${Date.now()}.mp4`;

  try {
    onStatus?.('Uniendo video y audio en MP4...');
    await ff.writeFile(vIn, await fetchFile(videoBlob));
    await ff.writeFile(aIn, await fetchFile(audioBlob));
    let code = await ff.exec([
      '-i',
      vIn,
      '-i',
      aIn,
      '-c',
      'copy',
      '-shortest',
      '-movflags',
      '+faststart',
      outName,
    ]);
    if (code !== 0) {
      code = await ff.exec([
        '-i',
        vIn,
        '-i',
        aIn,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        '-movflags',
        '+faststart',
        outName,
      ]);
    }
    if (code !== 0) {
      throw new Error('No se pudo unir la pista de video y audio.');
    }
    const data = await ff.readFile(outName);
    const bytes = data instanceof Uint8Array ? new Uint8Array(data) : new TextEncoder().encode(String(data));
    return new Blob([bytes], { type: 'video/mp4' });
  } finally {
    await cleanupFiles(ff, [vIn, aIn, outName]);
  }
}
