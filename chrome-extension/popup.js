const statusEl = document.getElementById('status');
const authHelperEl = document.getElementById('auth-helper');
const btnAuthServer = document.getElementById('btn-auth-server');
const targetUrlEl = document.getElementById('target-url');
const btnUseCurrent = document.getElementById('btn-use-current');
const btnCopyUrl = document.getElementById('btn-copy-url');
const serverInputEl = document.getElementById('server-url');
const useCookiesEl = document.getElementById('use-session-cookies');
const detectedCardEl = document.getElementById('detected-card');
const detectedLabelEl = document.getElementById('detected-label');
const assetListEl = document.getElementById('asset-list');
const btnMp4 = document.getElementById('btn-dl-mp4');
const btnMp3 = document.getElementById('btn-dl-mp3');
const btnOriginal = document.getElementById('btn-dl-original');
const btnOpenConverter = document.getElementById('btn-open-converter');
const btnOpenFullWindow = document.getElementById('btn-open-full-window');
const toggleLeftClickEl = document.getElementById('toggle-left-click');

let currentTab = null;
let detectedTabAssets = [];
let resolvedTabContext = null;

function setStatus(text, kind) {
  statusEl.textContent = text;
  statusEl.className = 'status visible' + (kind ? ' ' + kind : '');
  if (kind !== 'error' && authHelperEl) {
    authHelperEl.style.display = 'none';
  }
}

async function resolveDefaultServerUrl() {
  const stored = await chrome.storage.local.get(['irujoServerUrl']);
  if (stored.irujoServerUrl && /^https?:\/\//i.test(stored.irujoServerUrl)) {
    return stored.irujoServerUrl.replace(/\/+$/, '');
  }
  try {
    const res = await fetch(chrome.runtime.getURL('config.json'));
    const cfg = await res.json();
    if (cfg && cfg.serverUrl && /^https?:\/\//i.test(cfg.serverUrl)) {
      return cfg.serverUrl.replace(/\/+$/, '');
    }
  } catch {
    // ignore
  }
  return 'http://localhost:3000';
}

function getCleanServerBase() {
  return (serverInputEl.value || '').trim().replace(/\/+$/, '');
}

function getActiveTargetUrl() {
  return (targetUrlEl.value || '').trim();
}

async function exportTabCookiesNetscape(url) {
  if (!useCookiesEl.checked) return '';
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'GET_COOKIES_FOR_URL', url });
    return (resp && resp.cookies) || '';
  } catch {
    return '';
  }
}

function isKnownVideoUrl(rawUrl) {
  if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return false;
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    const p = u.pathname.toLowerCase();
    if (h.includes('youtube.com') || h === 'youtu.be') return true;
    if (h.includes('tiktok.com') || h.includes('vm.tiktok.com')) return true;
    if (h.includes('vimeo.com') || h.includes('dailymotion.com') || h === 'dai.ly') return true;
    if (h.includes('twitch.tv')) return true;
    if (
      h === 'fb.watch' ||
      (h.includes('facebook.com') && (/\/(?:watch|reel|reels|videos)\b/.test(p) || u.searchParams.has('v')))
    ) {
      return true;
    }
    if (h.includes('instagram.com') && /^\/(?:[A-Za-z0-9_.]+\/)?(?:reel|reels|tv)\//.test(p)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

// Executed inside the active Chrome tab DOM to find visible videos, high-res photos, and PDFs
function scanActivePageMedia() {
  const found = [];
  const seen = new Set();

  function pickBestSrcset(img) {
    const srcset = img.getAttribute('srcset') || '';
    if (srcset) {
      let bestUrl = '';
      let bestW = -1;
      srcset.split(',').forEach((entry) => {
        const parts = entry.trim().split(/\s+/);
        const u = parts[0];
        const w = parts[1] && parts[1].endsWith('w') ? parseInt(parts[1], 10) : 0;
        if (u && /^https?:\/\//i.test(u) && w >= bestW) {
          bestW = w;
          bestUrl = u;
        }
      });
      if (bestUrl) return bestUrl;
    }
    return img.currentSrc || img.src || '';
  }

  function pushItem(url, label, kind, thumb) {
    if (!url || typeof url !== 'string') return;
    const clean = url
      .replace(/\\u0026/g, '&')
      .replace(/\\\//g, '/')
      .trim();
    if (!/^https?:\/\//i.test(clean) || clean.startsWith('blob:')) return;
    const low = clean.toLowerCase();
    if (
      low.includes('youtube.com/embed/') ||
      low.includes('youtube.com/watch') ||
      low.includes('youtu.be/') ||
      low.includes('player.vimeo.com/') ||
      low.includes('accounts.google.com')
    ) {
      return;
    }
    if (seen.has(clean)) return;
    seen.add(clean);
    found.push({ url: clean, label: label || kind.toUpperCase(), kind, thumb: thumb || '' });
  }

  document.querySelectorAll('video').forEach((v, i) => {
    if (v.currentSrc) pushItem(v.currentSrc, 'Video en página #' + (i + 1), 'video');
    if (v.src) pushItem(v.src, 'Video en página #' + (i + 1), 'video');
    v.querySelectorAll('source').forEach((s) => {
      if (s.src) pushItem(s.src, 'Fuente video #' + (i + 1), 'video');
    });
  });

  document.querySelectorAll('audio').forEach((a, i) => {
    if (a.currentSrc) pushItem(a.currentSrc, 'Audio en página #' + (i + 1), 'audio');
    if (a.src) pushItem(a.src, 'Audio en página #' + (i + 1), 'audio');
  });

  document.querySelectorAll('a[href]').forEach((a) => {
    const href = a.href || '';
    if (/\.pdf(?:$|\?)/i.test(href)) {
      const txt = (a.textContent || '').trim() || 'Documento PDF';
      pushItem(href, txt.slice(0, 48), 'pdf');
    }
  });

  const playerImgSel =
    '.html5-video-player, [data-testid="videoPlayer"], .video-js, .vjs-poster, .plyr, .jwplayer, ytd-player, ytd-thumbnail, [data-e2e="feed-video"], [data-e2e="detail-video"]';
  const videosOnPage = Array.from(document.querySelectorAll('video')).map((v) => v.getBoundingClientRect());
  const isVideoPlayerThumbnailImg = (img, url) => {
    if (img.closest && img.closest(playerImgSel)) return true;
    const low = (url || '').toLowerCase();
    if (
      (low.includes('ytimg.com/vi/') || low.includes('ytimg.com/vi_webp/')) &&
      (window.location.hostname.includes('youtube.com') || videosOnPage.length > 0)
    ) {
      return true;
    }
    const r1 = img.getBoundingClientRect();
    if (r1.width <= 0 || r1.height <= 0) return false;
    for (const r2 of videosOnPage) {
      if (r2.width < 120 || r2.height < 90) continue;
      const ix = Math.max(0, Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left));
      const iy = Math.max(0, Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top));
      if (ix * iy > Math.min(r1.width * r1.height, r2.width * r2.height) * 0.45) {
        return true;
      }
    }
    return false;
  };

  const imgs = Array.from(document.querySelectorAll('img'));
  let photoIndex = 0;
  for (const img of imgs) {
    const rect = img.getBoundingClientRect();
    const natW = img.naturalWidth || 0;
    const natH = img.naturalHeight || 0;
    const isContentSize =
      (rect.width >= 190 && rect.height >= 170) || (natW >= 420 && natH >= 320);
    if (!isContentSize) continue;
    const bestUrl = pickBestSrcset(img);
    if (!bestUrl || bestUrl.includes('emoji') || bestUrl.includes('static.xx.fbcdn.net/rsrc')) {
      continue;
    }
    if (isVideoPlayerThumbnailImg(img, bestUrl)) continue;
    photoIndex += 1;
    const altText = (img.alt || '').trim();
    const label = altText ? altText.slice(0, 38) : `Foto HD #${photoIndex}`;
    pushItem(bestUrl, label, 'image', bestUrl);
    if (found.length >= 24) break;
  }

  return found.slice(0, 24);
}

function setButtonsBusy(busy) {
  btnMp4.disabled = busy;
  btnMp3.disabled = busy;
  btnOriginal.disabled = busy;
}

function guessExtFromAsset(asset) {
  if (asset.kind === 'video') return 'mp4';
  if (asset.kind === 'audio') return 'mp3';
  if (asset.kind === 'pdf') return 'pdf';
  const low = (asset.url || '').toLowerCase();
  if (low.includes('.png')) return 'png';
  if (low.includes('.webp')) return 'webp';
  return 'jpg';
}

// Single unified download pipeline across ALL platforms (uses background resolver + verified non-HTML check + server fallback)
async function downloadViaUnifiedPipeline(targetUrl, format) {
  if (!/^https?:\/\//i.test(targetUrl)) {
    setStatus('Pegá un enlace válido http:// o https:// arriba.', 'error');
    return;
  }

  setButtonsBusy(true);
  setStatus(
    format === 'mp3'
      ? 'Extrayendo audio MP3 con tu sesión...'
      : format === 'original'
        ? 'Buscando foto / archivo original con tu sesión...'
        : 'Buscando video MP4 real con tu sesión...',
    '',
  );

  try {
    const tabMatchesTarget =
      Boolean(currentTab && currentTab.id) &&
      (targetUrl === currentTab.url ||
        (resolvedTabContext && resolvedTabContext.postUrl === targetUrl));

    const isVideoRequest =
      format === 'mp4' ||
      format === 'mp3' ||
      isKnownVideoUrl(targetUrl) ||
      Boolean(tabMatchesTarget && resolvedTabContext && resolvedTabContext.kind === 'video');

    const effectiveFormat = isVideoRequest && format === 'original' ? 'mp4' : format;

    // 1. Ask unified Chrome resolver (supports Instagram API v1 + Fiber, Facebook, YouTube, generic sites, direct files)
    const resolveResp = await chrome.runtime.sendMessage({
      type: 'RESOLVE_MEDIA_URL',
      url: targetUrl,
      mediaUrl: tabMatchesTarget && resolvedTabContext ? resolvedTabContext.mediaUrl : '',
      kind: isVideoRequest
        ? effectiveFormat === 'mp3'
          ? 'audio'
          : 'video'
        : effectiveFormat === 'original'
          ? 'image'
          : 'video',
      tabId: tabMatchesTarget && currentTab ? currentTab.id : 0,
      clientX: tabMatchesTarget && resolvedTabContext ? resolvedTabContext.clientX : 0,
      clientY: tabMatchesTarget && resolvedTabContext ? resolvedTabContext.clientY : 0,
    });

    const resolved = resolveResp && resolveResp.resolved;
    if (resolved && resolved.postUrl && resolved.postUrl !== targetUrl) {
      targetUrlEl.value = resolved.postUrl;
    }

    if (resolved && effectiveFormat !== 'mp3') {
      const candidateUrl =
        effectiveFormat === 'original' && !isVideoRequest
          ? resolved.imageUrl || resolved.mediaUrl || resolved.videoUrl
          : isVideoRequest
            ? resolved.videoUrl || (resolved.kind === 'video' ? resolved.mediaUrl : '')
            : resolved.videoUrl || resolved.mediaUrl || resolved.imageUrl;

      if (candidateUrl) {
        const dlResp = await chrome.runtime.sendMessage({
          type: 'SAFE_DOWNLOAD_URL',
          url: candidateUrl,
          kind: isVideoRequest ? 'video' : resolved.kind || (effectiveFormat === 'original' ? 'image' : 'video'),
          title: resolved.title || '',
        });
        if (dlResp && dlResp.ok) {
          setStatus('¡Descarga real iniciada en Chrome!', 'ok');
          return;
        }
      }
    }

    // 2. Fallback to Irujo backend server (MP3 transcoding, HLS streams, TikTok/X/Vimeo/SCBA)
    const base = getCleanServerBase();
    if (!/^https?:\/\//i.test(base)) {
      setStatus('Configurá primero la URL del servidor Irujo abajo.', 'error');
      return;
    }

    const effectiveUrl = (resolved && resolved.postUrl) || targetUrl;
    const cookies = await exportTabCookiesNetscape(effectiveUrl);
    const res = await fetch(`${base}/api/media/download`, {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        url: effectiveUrl,
        format: effectiveFormat,
        quality: '720',
        cookies,
      }),
    });

    const resType = (res.headers.get('content-type') || '').toLowerCase();
    if (resType.includes('text/html')) {
      if (authHelperEl) authHelperEl.style.display = 'block';
      throw new Error(
        'El servidor pidió autorizar tu sesión de Chrome primero. Tocá el botón azul de abajo para abrirlo una vez.',
      );
    }

    if (!res.ok) {
      // If YouTube server hit bot verification for MP3, offer direct .m4a audio stream from Chrome
      if (resolved && resolved.audioUrl && effectiveFormat === 'mp3') {
        const dlAudio = await chrome.runtime.sendMessage({
          type: 'SAFE_DOWNLOAD_URL',
          url: resolved.audioUrl,
          kind: 'audio',
          title: resolved.title || 'Audio_Irujo',
        });
        if (dlAudio && dlAudio.ok) {
          setStatus('Audio directo descargado. Para pasarlo a MP3 exacto, abrí Ventana Irujo.', 'ok');
          return;
        }
      }

      const txt = await res.text();
      let msg = 'No se pudo descargar desde este enlace.';
      try {
        const parsed = JSON.parse(txt);
        if (parsed.message) msg = parsed.message;
      } catch {
        // ignore
      }
      throw new Error(msg);
    }

    const headerName = res.headers.get('X-Media-Filename');
    const ext = effectiveFormat === 'original' ? 'jpg' : effectiveFormat;
    const fileName = headerName
      ? decodeURIComponent(headerName)
      : `Irujo_Captura_${Date.now()}.${ext}`;
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);

    await chrome.downloads.download({
      url: blobUrl,
      filename: fileName.replace(/[<>:"/\\|?*]/g, '_'),
      saveAs: false,
    });
    setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    setStatus(`¡Descargado en tu carpeta Descargas! (${fileName})`, 'ok');
  } catch (err) {
    setStatus(err instanceof Error ? err.message : 'Error descargando el archivo.', 'error');
  } finally {
    setButtonsBusy(false);
  }
}

function renderDetectedAssets(assets, sourcePageUrl) {
  if (!assets || assets.length === 0) return;
  detectedCardEl.style.display = 'block';
  detectedLabelEl.textContent = `Detectados en la página (${assets.length})`;
  assetListEl.innerHTML = '';

  assets.forEach((asset) => {
    const row = document.createElement('div');
    row.className = 'asset-item';

    if (asset.kind === 'image' && asset.thumb) {
      const img = document.createElement('img');
      img.className = 'thumb';
      img.src = asset.thumb;
      img.alt = asset.label;
      row.appendChild(img);
    }

    const meta = document.createElement('div');
    meta.className = 'asset-meta';

    const name = document.createElement('div');
    name.className = 'asset-name';
    name.textContent = asset.label;
    name.title = asset.url;

    const kindEl = document.createElement('div');
    kindEl.className = 'asset-kind';
    kindEl.textContent =
      asset.kind === 'image'
        ? 'Foto alta resolución'
        : asset.kind === 'pdf'
          ? 'Documento PDF'
          : asset.kind === 'audio'
            ? 'Audio'
            : 'Video directo';

    meta.appendChild(name);
    meta.appendChild(kindEl);

    const actionsWrap = document.createElement('div');
    actionsWrap.className = 'asset-actions';

    const dlBtn = document.createElement('button');
    dlBtn.type = 'button';
    dlBtn.className = asset.kind === 'image' ? 'btn-sky asset-btn' : 'btn-emerald asset-btn';
    dlBtn.textContent = asset.kind === 'image' ? 'Guardar' : 'Bajar';
    dlBtn.addEventListener('click', async () => {
      setStatus('Verificando y descargando archivo...', '');
      const dlResp = await chrome.runtime.sendMessage({
        type: 'SAFE_DOWNLOAD_URL',
        url: asset.url,
        kind: asset.kind,
        title: asset.label,
      });
      if (dlResp && dlResp.ok) {
        setStatus('¡Descarga iniciada en Chrome!', 'ok');
      } else {
        downloadViaUnifiedPipeline(
          sourcePageUrl || asset.url,
          asset.kind === 'audio' ? 'mp3' : asset.kind === 'video' ? 'mp4' : 'original',
        );
      }
    });

    const workBtn = document.createElement('button');
    workBtn.type = 'button';
    workBtn.className = 'btn-slate asset-btn';
    workBtn.title = 'Abrir en Ventana Irujo para convertir, recortar o transcribir';
    workBtn.textContent = 'Trabajar';
    workBtn.addEventListener('click', () => {
      setStatus('Abriendo en Ventana Irujo...', '');
      chrome.runtime.sendMessage({
        type: 'OPEN_IRUJO_WORKSPACE',
        mediaUrl: asset.url,
        postUrl: sourcePageUrl || getActiveTargetUrl(),
        pageUrl: (currentTab && currentTab.url) || '',
        kind: asset.kind,
        tabId: (currentTab && currentTab.id) || 0,
      });
    });

    actionsWrap.appendChild(dlBtn);
    actionsWrap.appendChild(workBtn);

    row.appendChild(meta);
    row.appendChild(actionsWrap);
    assetListEl.appendChild(row);
  });
}

async function init() {
  const defaultServer = await resolveDefaultServerUrl();
  serverInputEl.value = defaultServer;
  serverInputEl.addEventListener('change', () => {
    chrome.storage.local.set({ irujoServerUrl: getCleanServerBase() });
  });

  if (btnAuthServer) {
    btnAuthServer.addEventListener('click', () => {
      const base = getCleanServerBase();
      if (/^https?:\/\//i.test(base)) {
        chrome.tabs.create({ url: base });
      }
    });
  }

  const params = new URLSearchParams(window.location.search);
  const tabIdParam = parseInt(params.get('tabId') || '', 10);
  const customUrlParam = params.get('customUrl');
  const autoAction = params.get('auto');

  let tab = null;
  if (!Number.isNaN(tabIdParam) && tabIdParam > 0) {
    try {
      tab = await chrome.tabs.get(tabIdParam);
    } catch {
      tab = null;
    }
  }
  if (!tab) {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tab = activeTab || null;
  }
  currentTab = tab;

  // Determine exact post permalink (customUrl -> recent right-click -> visible viewport post -> tab.url)
  let initialTarget = '';
  if (customUrlParam && /^https?:\/\//i.test(customUrlParam)) {
    initialTarget = customUrlParam;
  }

  if (tab && tab.id && tab.url && /^https?:\/\//i.test(tab.url)) {
    if (!initialTarget) {
      try {
        const ctxResp = await chrome.runtime.sendMessage({ type: 'GET_ACTIVE_CONTEXT', tabId: tab.id });
        if (ctxResp && ctxResp.context) {
          resolvedTabContext = ctxResp.context;
          if (ctxResp.context.postUrl && /^https?:\/\//i.test(ctxResp.context.postUrl)) {
            initialTarget = ctxResp.context.postUrl;
          }
        }
      } catch {
        // ignore
      }
    }

    if (!initialTarget || initialTarget === tab.url) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
      } catch {
        // ignore on protected pages
      }
      try {
        const vp = await chrome.tabs.sendMessage(tab.id, { type: 'GET_VIEWPORT_CONTEXT' });
        if (vp) {
          resolvedTabContext = vp;
          if (vp.postUrl && /^https?:\/\//i.test(vp.postUrl)) {
            initialTarget = vp.postUrl;
          }
        }
      } catch {
        // ignore if content script not ready on page
      }
    }

    // Upgrade feed URL or YouTube player context via unified resolver (MAIN-world + API)
    if (
      initialTarget &&
      (initialTarget.includes('instagram.com') ||
        initialTarget.includes('facebook.com') ||
        isKnownVideoUrl(initialTarget))
    ) {
      try {
        const isVideoPage =
          isKnownVideoUrl(initialTarget) ||
          Boolean(resolvedTabContext && resolvedTabContext.kind === 'video');
        const r = await chrome.runtime.sendMessage({
          type: 'RESOLVE_MEDIA_URL',
          url: initialTarget,
          mediaUrl: resolvedTabContext ? resolvedTabContext.mediaUrl : '',
          kind: isVideoPage ? 'video' : resolvedTabContext ? resolvedTabContext.kind : '',
          tabId: tab.id,
          clientX: resolvedTabContext ? resolvedTabContext.clientX : 0,
          clientY: resolvedTabContext ? resolvedTabContext.clientY : 0,
        });
        if (r && r.resolved) {
          if (r.resolved.postUrl) initialTarget = r.resolved.postUrl;
          if (r.resolved.videoUrl || (!isVideoPage && r.resolved.imageUrl)) {
            const items = [];
            if (r.resolved.videoUrl) {
              items.push({
                url: r.resolved.videoUrl,
                label: r.resolved.title || 'Video HD detectado',
                kind: 'video',
                thumb: '',
              });
            }
            if (!isVideoPage && !r.resolved.videoUrl && r.resolved.imageUrl) {
              items.push({
                url: r.resolved.imageUrl,
                label: r.resolved.title || 'Foto HD detectada',
                kind: 'image',
                thumb: r.resolved.imageUrl,
              });
            }
            detectedTabAssets = items;
          }
        }
      } catch {
        // ignore
      }
    }
  }

  if (initialTarget) {
    targetUrlEl.value = initialTarget;
  } else if (tab && tab.url && /^https?:\/\//i.test(tab.url)) {
    targetUrlEl.value = tab.url;
  }

  btnUseCurrent.addEventListener('click', async () => {
    if (currentTab && currentTab.id) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: currentTab.id }, files: ['content.js'] });
      } catch {
        // ignore
      }
      try {
        const vp = await chrome.tabs.sendMessage(currentTab.id, { type: 'GET_VIEWPORT_CONTEXT' });
        if (vp && vp.postUrl && /^https?:\/\//i.test(vp.postUrl)) {
          targetUrlEl.value = vp.postUrl;
          return;
        }
      } catch {
        // fallback below
      }
    }
    if (currentTab && currentTab.url && /^https?:\/\//i.test(currentTab.url)) {
      targetUrlEl.value = currentTab.url;
    }
  });

  if (btnCopyUrl) {
    btnCopyUrl.addEventListener('click', () => {
      const u = getActiveTargetUrl();
      if (!u) return;
      navigator.clipboard?.writeText(u);
      setStatus('Enlace copiado al portapapeles.', 'ok');
    });
  }

  const storedPrefs = await chrome.storage.local.get(['irujoLeftClickMenu']);
  if (toggleLeftClickEl) {
    toggleLeftClickEl.checked =
      typeof storedPrefs.irujoLeftClickMenu === 'boolean' ? storedPrefs.irujoLeftClickMenu : false;
    toggleLeftClickEl.addEventListener('change', async () => {
      await chrome.storage.local.set({ irujoLeftClickMenu: toggleLeftClickEl.checked });
      if (toggleLeftClickEl.checked && currentTab && currentTab.id) {
        try {
          await chrome.scripting.executeScript({ target: { tabId: currentTab.id }, files: ['content.js'] });
        } catch {
          // ignore
        }
      }
      setStatus(
        toggleLeftClickEl.checked
          ? 'Menú de clic izquierdo activado en esta pestaña.'
          : 'Modo Ultra-Liviano activo (usá clic derecho o este panel sin recargar páginas).',
        'ok',
      );
    });
  }

  if (btnOpenFullWindow) {
    btnOpenFullWindow.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'OPEN_IRUJO_WORKSPACE' });
    });
  }

  btnMp4.addEventListener('click', () => downloadViaUnifiedPipeline(getActiveTargetUrl(), 'mp4'));
  btnMp3.addEventListener('click', () => downloadViaUnifiedPipeline(getActiveTargetUrl(), 'mp3'));
  btnOriginal.addEventListener('click', () =>
    downloadViaUnifiedPipeline(getActiveTargetUrl(), 'original'),
  );
  btnOpenConverter.addEventListener('click', () => {
    const targetUrl = getActiveTargetUrl();
    if (!/^https?:\/\//i.test(targetUrl)) {
      setStatus('Pegá un enlace válido para enviarlo a la Ventana Irujo.', 'error');
      return;
    }
    const tabMatches =
      Boolean(currentTab && currentTab.id) &&
      (targetUrl === currentTab.url ||
        (resolvedTabContext && resolvedTabContext.postUrl === targetUrl));
    const effectiveKind =
      (tabMatches && resolvedTabContext && resolvedTabContext.kind) ||
      (isKnownVideoUrl(targetUrl) ? 'video' : '');
    setStatus('Abriendo en Ventana Irujo...', '');
    chrome.runtime.sendMessage({
      type: 'OPEN_IRUJO_WORKSPACE',
      mediaUrl: tabMatches && resolvedTabContext ? resolvedTabContext.mediaUrl : '',
      postUrl: targetUrl,
      pageUrl: (currentTab && currentTab.url) || targetUrl,
      kind: effectiveKind,
      tabId: tabMatches && currentTab ? currentTab.id : 0,
      clientX: tabMatches && resolvedTabContext ? resolvedTabContext.clientX : 0,
      clientY: tabMatches && resolvedTabContext ? resolvedTabContext.clientY : 0,
    });
  });

  if (tab && tab.id && tab.url && /^https?:\/\//i.test(tab.url)) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: scanActivePageMedia,
      });
      const domAssets = (results && results[0] && results[0].result) || [];
      const merged = [...detectedTabAssets];
      domAssets.forEach((a) => {
        if (!merged.some((ex) => ex.url === a.url)) merged.push(a);
      });
      detectedTabAssets = merged.slice(0, 24);
    } catch {
      // ignore if script injection is blocked
    }
    if (detectedTabAssets.length > 0) {
      renderDetectedAssets(detectedTabAssets, getActiveTargetUrl());
    }
  }

  const finalTarget = getActiveTargetUrl();
  if ((autoAction === 'mp4' || autoAction === 'mp3' || autoAction === 'original') && /^https?:\/\//i.test(finalTarget)) {
    void downloadViaUnifiedPipeline(finalTarget, autoAction);
  }
}

init();
