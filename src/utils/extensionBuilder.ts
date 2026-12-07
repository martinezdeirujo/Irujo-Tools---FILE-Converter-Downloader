import JSZip from 'jszip';
import manifestRaw from '../../chrome-extension/manifest.json?raw';
import backgroundRaw from '../../chrome-extension/background.js?raw';
import contentRaw from '../../chrome-extension/content.js?raw';
import popupHtmlRaw from '../../chrome-extension/popup.html?raw';
import popupJsRaw from '../../chrome-extension/popup.js?raw';
import { getSavedBackendBaseUrl } from './fileHelpers';

async function createFallbackIconPngBlob(): Promise<Blob | null> {
  try {
    if (window.location.protocol.startsWith('http')) {
      const res = await fetch('/pwa-192x192.png');
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      if (res.ok && ctype.includes('image/')) {
        return await res.blob();
      }
    }
  } catch {
    // Fallback to canvas icon below
  }

  return new Promise((resolve) => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      resolve(null);
      return;
    }

    ctx.fillStyle = '#020617';
    ctx.fillRect(0, 0, 128, 128);

    const grad = ctx.createLinearGradient(0, 0, 128, 128);
    grad.addColorStop(0, '#059669');
    grad.addColorStop(1, '#0f766e');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(10, 10, 108, 108, 22);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 48px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('IL', 64, 66);

    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export async function buildClientExtensionZipBlob(): Promise<Blob> {
  const zip = new JSZip();
  const folder = zip.folder('Irujo_Legal_Tools_Extension_Chrome');
  if (!folder) {
    throw new Error('No se pudo inicializar el paquete ZIP de la extensión.');
  }

  const savedBackend = getSavedBackendBaseUrl();
  const origin =
    savedBackend ||
    (typeof window !== 'undefined' && window.location.protocol.startsWith('http')
      ? window.location.origin
      : 'http://localhost:3000');

  folder.file('manifest.json', manifestRaw);
  folder.file('background.js', backgroundRaw);
  folder.file('content.js', contentRaw);
  folder.file('popup.html', popupHtmlRaw);
  folder.file('popup.js', popupJsRaw);
  folder.file('config.json', JSON.stringify({ serverUrl: origin }, null, 2));

  const iconBlob = await createFallbackIconPngBlob();
  if (iconBlob) {
    folder.file('icon128.png', iconBlob);
  }

  return zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}
