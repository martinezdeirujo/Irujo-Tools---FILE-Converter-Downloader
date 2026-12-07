(function () {
  const VERSION = '1.9.2';
  if (typeof window.__irujoTeardownBridge === 'function') {
    try {
      window.__irujoTeardownBridge();
    } catch {
      // ignore
    }
  }
  window.__irujoExtensionInjected = true;

  function isExtensionAlive() {
    try {
      return Boolean(typeof chrome !== 'undefined' && chrome && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function safeSendRuntimeMessage(payload, callback, onDead) {
    if (!isExtensionAlive()) {
      if (typeof onDead === 'function') {
        try {
          onDead();
        } catch {
          // ignore
        }
      }
      return false;
    }
    try {
      if (typeof callback === 'function') {
        chrome.runtime.sendMessage(payload, (resp) => {
          try {
            if (chrome.runtime && chrome.runtime.lastError) {
              callback(null);
              return;
            }
          } catch {
            // ignore
          }
          callback(resp);
        });
      } else {
        const res = chrome.runtime.sendMessage(payload);
        if (res && typeof res.catch === 'function') {
          res.catch(() => {});
        }
      }
      return true;
    } catch {
      if (typeof onDead === 'function') {
        try {
          onDead();
        } catch {
          // ignore
        }
      }
      return false;
    }
  }

  const isIrujoApp =
    document.title.toLowerCase().includes('irujo') ||
    Boolean(document.querySelector('meta[name="application-name"][content*="irujo" i]')) ||
    (window.location.hostname.toLowerCase().includes('irujo') &&
      Boolean(document.getElementById('root')));

  if (isIrujoApp) {
    document.documentElement.dataset.irujoExtension = VERSION;
    window.dispatchEvent(new CustomEvent('irujo-extension-ready', { detail: { version: VERSION } }));

    let appHasMounted = false;
    const deliveredWorkIds = new Set();
    const bridgeAbort = new AbortController();
    let widePort = null;

    function decodeBase64ChunkToUint8(b64) {
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      return bytes;
    }

    function getOrConnectWidePort() {
      if (widePort) return widePort;
      const port = chrome.runtime.connect({ name: 'irujo-wide-bridge' });
      port.onMessage.addListener((msg) => {
        if (!msg || !msg.type) return;
        if (msg.type === 'WIDE_START') {
          window.postMessage(
            {
              type: 'IRUJO_WIDE_START',
              transferId: msg.transferId,
              fileName: msg.fileName || '',
              mimeType: msg.mimeType || 'video/mp4',
              totalBytes: msg.totalBytes || 0,
            },
            '*',
          );
        } else if (msg.type === 'WIDE_CHUNK' && typeof msg.base64Data === 'string') {
          try {
            const bytes = decodeBase64ChunkToUint8(msg.base64Data);
            window.postMessage(
              {
                type: 'IRUJO_WIDE_CHUNK',
                transferId: msg.transferId,
                index: msg.index || 0,
                buffer: bytes.buffer,
                loadedBytes: msg.loadedBytes || 0,
                totalBytes: msg.totalBytes || 0,
              },
              '*',
              [bytes.buffer],
            );
          } catch {
            window.postMessage(
              {
                type: 'IRUJO_WIDE_ERROR',
                transferId: msg.transferId,
                error: 'No se pudo decodificar un fragmento del video.',
              },
              '*',
            );
          }
        } else if (msg.type === 'WIDE_DONE') {
          window.postMessage(
            {
              type: 'IRUJO_WIDE_DONE',
              transferId: msg.transferId,
              fileName: msg.fileName || '',
              mimeType: msg.mimeType || 'video/mp4',
              loadedBytes: msg.loadedBytes || 0,
              totalBytes: msg.totalBytes || 0,
            },
            '*',
          );
        } else if (msg.type === 'WIDE_TOO_LARGE') {
          window.postMessage(
            {
              type: 'IRUJO_WIDE_TOO_LARGE',
              transferId: msg.transferId,
              contentLength: msg.contentLength || 0,
              fileName: msg.fileName || '',
              url: msg.url || '',
            },
            '*',
          );
        } else if (msg.type === 'WIDE_ERROR') {
          window.postMessage(
            {
              type: 'IRUJO_WIDE_ERROR',
              transferId: msg.transferId,
              error: msg.error || 'Error en el puente ancho de video.',
            },
            '*',
          );
        }
      });
      port.onDisconnect.addListener(() => {
        if (widePort === port) widePort = null;
      });
      widePort = port;
      return port;
    }

    function notifyWorkspaceOpened() {
      safeSendRuntimeMessage({ type: 'IRUJO_WORKSPACE_OPENED', url: window.location.href });
    }

    function dispatchPendingWorkToApp(payload) {
      if (!payload) return;
      if (payload.workId) {
        if (deliveredWorkIds.has(payload.workId)) return;
        deliveredWorkIds.add(payload.workId);
      }
      if (payload.type === 'file' && payload.base64Data) {
        window.postMessage(
          {
            type: 'IRUJO_LOAD_FILE',
            fileName: payload.fileName || 'Archivo_Irujo.bin',
            mimeType: payload.mimeType || 'application/octet-stream',
            base64Data: payload.base64Data,
            sourceUrl: payload.sourceUrl || '',
          },
          '*',
        );
      } else if (payload.type === 'resolved_media' && payload.resolved) {
        window.postMessage(
          {
            type: 'IRUJO_RESOLVED_MEDIA',
            resolved: payload.resolved,
            cookies: payload.cookies || '',
            autoFormat: payload.autoFormat || '',
          },
          '*',
        );
      } else if (payload.type === 'url' && payload.url) {
        window.postMessage(
          {
            type: 'IRUJO_INSPECT_URL',
            url: payload.url,
            cookies: payload.cookies || '',
            autoFormat: payload.autoFormat || '',
          },
          '*',
        );
      }
    }

    function requestPendingWork() {
      safeSendRuntimeMessage({ type: 'CONSUME_PENDING_WORK' }, (resp) => {
        if (resp && resp.payload) {
          dispatchPendingWorkToApp(resp.payload);
        }
      });
    }

    notifyWorkspaceOpened();

    window.addEventListener(
      'message',
      (ev) => {
        if (ev.source !== window || !ev.data) return;
        if (ev.data.type === 'IRUJO_PING_EXTENSION') {
          window.postMessage({ type: 'IRUJO_PONG_EXTENSION', version: VERSION }, '*');
        } else if (ev.data.type === 'IRUJO_APP_READY') {
          appHasMounted = true;
          notifyWorkspaceOpened();
          requestPendingWork();
        } else if (ev.data.type === 'IRUJO_WIDE_FETCH_MEDIA' && ev.data.url && ev.data.transferId) {
          try {
            const port = getOrConnectWidePort();
            port.postMessage({
              type: 'WIDE_FETCH_MEDIA',
              transferId: ev.data.transferId,
              url: ev.data.url,
              pageUrl: ev.data.pageUrl || '',
              title: ev.data.title || '',
              kind: ev.data.kind || '',
            });
          } catch (err) {
            window.postMessage(
              {
                type: 'IRUJO_WIDE_ERROR',
                transferId: ev.data.transferId,
                error: String(err || 'No se pudo abrir el puente ancho con Chrome.'),
              },
              '*',
            );
          }
        } else if (ev.data.type === 'IRUJO_WIDE_EXTRACT_SOCIAL' && ev.data.url && ev.data.transferId) {
          try {
            const port = getOrConnectWidePort();
            port.postMessage({
              type: 'WIDE_EXTRACT_SOCIAL',
              transferId: ev.data.transferId,
              url: ev.data.url,
            });
          } catch (err) {
            window.postMessage(
              {
                type: 'IRUJO_WIDE_ERROR',
                transferId: ev.data.transferId,
                error: String(err || 'No se pudo abrir el puente ancho con Chrome.'),
              },
              '*',
            );
          }
        } else if (ev.data.type === 'IRUJO_LIST_CHROME_MEDIA_TABS') {
          const requestId = ev.data.requestId;
          safeSendRuntimeMessage({ type: 'LIST_CHROME_MEDIA_TABS' }, (resp) => {
            window.postMessage(
              {
                type: 'IRUJO_CHROME_MEDIA_TABS_RESULT',
                requestId,
                tabs: (resp && resp.tabs) || [],
              },
              '*',
            );
          });
        } else if (ev.data.type === 'IRUJO_REQUEST_URL_COOKIES' && ev.data.url) {
          const requestId = ev.data.requestId;
          safeSendRuntimeMessage({ type: 'GET_COOKIES_FOR_URL', url: ev.data.url }, (resp) => {
            window.postMessage(
              {
                type: 'IRUJO_URL_COOKIES_RESULT',
                requestId,
                cookies: (resp && resp.cookies) || '',
              },
              '*',
            );
          });
        } else if (ev.data.type === 'IRUJO_EXTRACT_SOCIAL_ASSET' && ev.data.url) {
          const requestId = ev.data.requestId;
          safeSendRuntimeMessage(
            { type: 'DIRECT_CHROME_EXTRACT_AND_FETCH', url: ev.data.url },
            (resp) => {
              window.postMessage(
                {
                  type: 'IRUJO_SOCIAL_ASSET_RESULT',
                  requestId,
                  payload: (resp && resp.payload) || null,
                  downloadStarted: Boolean(resp && resp.downloadStarted),
                  fileName: (resp && resp.fileName) || '',
                  error: (resp && resp.error) || '',
                },
                '*',
              );
            },
          );
        } else if (ev.data.type === 'IRUJO_RESOLVE_MEDIA_URL' && ev.data.url) {
          const requestId = ev.data.requestId;
          safeSendRuntimeMessage({ type: 'RESOLVE_MEDIA_URL', url: ev.data.url }, (resp) => {
            window.postMessage(
              {
                type: 'IRUJO_RESOLVE_MEDIA_RESULT',
                requestId,
                resolved: (resp && resp.resolved) || null,
                error: (resp && resp.error) || '',
              },
              '*',
            );
          });
        } else if (ev.data.type === 'IRUJO_SAFE_DOWNLOAD_URL' && ev.data.url) {
          const requestId = ev.data.requestId;
          safeSendRuntimeMessage(
            {
              type: 'SAFE_DOWNLOAD_URL',
              url: ev.data.url,
              title: ev.data.title || '',
              kind: ev.data.kind || '',
            },
            (resp) => {
              window.postMessage(
                {
                  type: 'IRUJO_SAFE_DOWNLOAD_RESULT',
                  requestId,
                  ok: Boolean(resp && resp.ok),
                  fileName: (resp && resp.fileName) || '',
                  error: (resp && (resp.error || resp.reason)) || '',
                },
                '*',
              );
            },
          );
        } else if (ev.data.type === 'IRUJO_FETCH_MEDIA_BLOB' && ev.data.url) {
          const requestId = ev.data.requestId;
          safeSendRuntimeMessage(
            {
              type: 'FETCH_MEDIA_BLOB_FOR_APP',
              url: ev.data.url,
              pageUrl: ev.data.pageUrl || '',
              kind: ev.data.kind || '',
              title: ev.data.title || '',
            },
            (resp) => {
              window.postMessage(
                {
                  type: 'IRUJO_MEDIA_BLOB_RESULT',
                  requestId,
                  ok: Boolean(resp && resp.ok),
                  payload: (resp && resp.payload) || null,
                  error: (resp && resp.error) || '',
                },
                '*',
              );
            },
          );
        }
      },
      { signal: bridgeAbort.signal },
    );

    function onRuntimeMessage(msg, _sender, sendResponse) {
      if (msg && msg.type === 'IRUJO_BRIDGE_PING') {
        sendResponse({ ok: true, version: VERSION, isIrujoApp: true });
        return false;
      }
      if (msg && msg.type === 'DELIVER_PENDING_WORK' && msg.payload) {
        if (!appHasMounted) {
          // React hasn't registered its listener yet; tell background to keep pending work until IRUJO_APP_READY
          sendResponse({ ok: true, delivered: false });
          return false;
        }
        dispatchPendingWorkToApp(msg.payload);
        sendResponse({ ok: true, delivered: true });
        return false;
      }
      return false;
    }

    chrome.runtime.onMessage.addListener(onRuntimeMessage);
    window.__irujoTeardownBridge = () => {
      bridgeAbort.abort();
      if (widePort) {
        try {
          widePort.disconnect();
        } catch {
          // ignore
        }
        widePort = null;
      }
      try {
        chrome.runtime.onMessage.removeListener(onRuntimeMessage);
      } catch {
        // ignore
      }
    };

    return;
  }

  if (window.location.hostname.includes('aistudio.google.com')) {
    return;
  }

  const CLICK_MENU_ID = 'irujo-legal-click-menu';
  const pageAbort = new AbortController();
  let leftClickMenuEnabled = false;
  let lastDownPos = null;
  let autoCloseTimer = null;

  function onStorageChanged(changes, area) {
    if (area === 'local' && changes.irujoLeftClickMenu) {
      leftClickMenuEnabled = Boolean(changes.irujoLeftClickMenu.newValue);
    }
  }

  try {
    if (isExtensionAlive() && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(['irujoLeftClickMenu'], (res) => {
        if (res && typeof res.irujoLeftClickMenu === 'boolean') {
          leftClickMenuEnabled = res.irujoLeftClickMenu;
        }
      });
      chrome.storage.onChanged.addListener(onStorageChanged);
    }
  } catch {
    // ignore
  }

  function pickBestImageUrl(img) {
    if (!img) return '';
    const srcset = img.getAttribute('srcset') || '';
    if (srcset) {
      let bestUrl = '';
      let bestWidth = -1;
      srcset.split(',').forEach((entry) => {
        const parts = entry.trim().split(/\s+/);
        const url = parts[0];
        const w = parts[1] && parts[1].endsWith('w') ? parseInt(parts[1], 10) : 0;
        if (url && /^https?:\/\//i.test(url) && w >= bestWidth) {
          bestWidth = w;
          bestUrl = url;
        }
      });
      if (bestUrl) return bestUrl;
    }
    const cand = img.currentSrc || img.src || '';
    return /^https?:\/\//i.test(cand) ? cand : '';
  }

  function canonicalizePlatformUrl(rawUrl) {
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return '';
    try {
      const u = new URL(rawUrl, window.location.href);
      const h = u.hostname.toLowerCase();

      if (h.includes('youtube.com')) {
        if (u.pathname === '/watch') {
          const vid = u.searchParams.get('v');
          if (vid) return `https://www.youtube.com/watch?v=${vid}`;
        }
        if (u.pathname.startsWith('/shorts/') || u.pathname.startsWith('/live/')) {
          const seg = u.pathname.split('/')[2];
          if (seg) return `https://www.youtube.com/watch?v=${seg}`;
        }
      }

      if (h === 'youtu.be') {
        const seg = u.pathname.replace(/^\/+/, '').split('/')[0];
        if (seg) return `https://www.youtube.com/watch?v=${seg}`;
      }

      if (h.includes('instagram.com')) {
        const m = u.pathname.match(/^\/(?:[A-Za-z0-9_.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
        if (m) {
          const kind = m[1].toLowerCase() === 'reels' ? 'reel' : m[1].toLowerCase();
          return `https://www.instagram.com/${kind}/${m[2]}/`;
        }
        const st = u.pathname.match(/^\/stories\/([A-Za-z0-9_.]+)\/(\d+)/i);
        if (st) {
          return `https://www.instagram.com/stories/${st[1]}/${st[2]}/`;
        }
      }

      return u.toString();
    } catch {
      return rawUrl;
    }
  }

  function scorePostPermalink(href, anchorEl) {
    if (!href || !/^https?:\/\//i.test(href)) return 0;
    try {
      const u = new URL(href);
      const h = u.hostname.toLowerCase();
      const p = u.pathname;
      let score = 0;

      if (h.includes('instagram.com')) {
        if (/^\/(?:[A-Za-z0-9_.]+\/)?(?:p|reel|reels|tv)\/[A-Za-z0-9_-]+/i.test(p)) score = 100;
        else if (/^\/stories\/[A-Za-z0-9_.]+\/\d+/i.test(p)) score = 95;
      } else if (h.includes('facebook.com') || h === 'fb.watch') {
        if (
          /\/(?:reel|videos|posts|photo)\//i.test(p) ||
          u.searchParams.has('v') ||
          u.searchParams.has('fbid') ||
          u.searchParams.has('story_fbid') ||
          h === 'fb.watch'
        ) {
          score = 100;
        }
      } else if (h.includes('youtube.com') || h === 'youtu.be') {
        if ((p === '/watch' && u.searchParams.has('v')) || /^\/(?:shorts|live)\/[A-Za-z0-9_-]+/.test(p) || h === 'youtu.be') {
          score = 100;
        }
      } else if (h.includes('tiktok.com')) {
        if (/\/@[^/]+\/(?:video|photo)\/\d+/i.test(p)) score = 100;
      } else if (h.includes('twitter.com') || h.includes('x.com')) {
        if (/\/status\/\d+/i.test(p)) score = 100;
      } else if (/\.(mp4|mov|webm|mp3|m4a|pdf|jpg|jpeg|png|webp)(?:$|\?)/i.test(href)) {
        score = 80;
      }

      if (score > 0 && anchorEl && anchorEl.querySelector && anchorEl.querySelector('time')) {
        score += 20;
      }
      return score;
    } catch {
      return 0;
    }
  }

  function isSpecificItemLocation() {
    const canon = canonicalizePlatformUrl(window.location.href);
    return scorePostPermalink(canon, null) >= 80 ? canon : '';
  }

  function findNearbyPostUrl(el) {
    const specificLoc = isSpecificItemLocation();
    if (specificLoc) return specificLoc;

    if (el) {
      const directAnchor = el.closest && el.closest('a[href]');
      if (directAnchor) {
        const s = scorePostPermalink(directAnchor.href, directAnchor);
        if (s >= 80) return canonicalizePlatformUrl(directAnchor.href);
      }

      let cur = el;
      let bestHref = '';
      let bestScore = 0;
      for (let i = 0; i < 16 && cur; i += 1) {
        if (cur.querySelectorAll) {
          const links = cur.querySelectorAll('a[href]');
          for (const a of links) {
            const s = scorePostPermalink(a.href, a);
            if (s > bestScore) {
              bestScore = s;
              bestHref = a.href;
            }
          }
          if (bestScore >= 100) {
            return canonicalizePlatformUrl(bestHref);
          }
        }
        if (
          cur.tagName === 'ARTICLE' ||
          (cur.getAttribute && cur.getAttribute('role') === 'article') ||
          cur.tagName === 'SHREDDIT-POST'
        ) {
          break;
        }
        cur = cur.parentElement;
      }
      if (bestHref) return canonicalizePlatformUrl(bestHref);
    }

    return canonicalizePlatformUrl(window.location.href);
  }

  function isHtmlEmbedOrPageUrl(cleanUrl) {
    const low = cleanUrl.toLowerCase();
    return (
      low.includes('youtube.com/embed/') ||
      low.includes('youtube.com/watch') ||
      low.includes('youtu.be/') ||
      low.includes('player.vimeo.com/') ||
      low.includes('accounts.google.com')
    );
  }

  function collectDirectVideoUrls(targetVideo) {
    const urls = [];
    const seen = new Set();
    const push = (raw) => {
      if (!raw || typeof raw !== 'string') return;
      const clean = raw.replace(/\\u0026/g, '&').replace(/\\\//g, '/').trim();
      if (!/^https?:\/\//i.test(clean) || clean.startsWith('blob:') || isHtmlEmbedOrPageUrl(clean)) return;
      if (seen.has(clean)) return;
      seen.add(clean);
      urls.push(clean);
    };

    if (targetVideo) {
      if (targetVideo.currentSrc) push(targetVideo.currentSrc);
      if (targetVideo.src) push(targetVideo.src);
      targetVideo.querySelectorAll('source').forEach((s) => push(s.src));
      return urls;
    }

    const ogVid = document.querySelector('meta[property="og:video"], meta[property="og:video:secure_url"]');
    if (ogVid && ogVid.content) push(ogVid.content);

    return urls;
  }

  function isThumbnailOfVideoPlayer(imgEl) {
    if (!imgEl || !imgEl.getBoundingClientRect) return false;
    const playerSel =
      '.html5-video-player, [data-testid="videoPlayer"], .video-js, .vjs-poster, .plyr, .jwplayer, ytd-player, [data-e2e="feed-video"], [data-e2e="detail-video"]';
    if (imgEl.closest && imgEl.closest(playerSel)) {
      return true;
    }
    const imgSrc = (imgEl.currentSrc || imgEl.src || '').toLowerCase();
    if (imgSrc.includes('ytimg.com/vi/') || imgSrc.includes('ytimg.com/vi_webp/')) {
      if (window.location.hostname.includes('youtube.com') || document.querySelector('video')) {
        return true;
      }
    }
    const r1 = imgEl.getBoundingClientRect();
    if (r1.width <= 0 || r1.height <= 0) return false;
    const videos = document.querySelectorAll('video');
    for (const v of videos) {
      const r2 = v.getBoundingClientRect();
      if (r2.width < 120 || r2.height < 90) continue;
      const ix = Math.max(0, Math.min(r1.right, r2.right) - Math.max(r1.left, r2.left));
      const iy = Math.max(0, Math.min(r1.bottom, r2.bottom) - Math.max(r1.top, r2.top));
      if (ix * iy > Math.min(r1.width * r1.height, r2.width * r2.height) * 0.45) {
        return true;
      }
    }
    return false;
  }

  function findMediaUnderPoint(x, y) {
    const stack = document.elementsFromPoint(x, y);
    const playerSel =
      '.html5-video-player, [data-testid="videoPlayer"], .video-js, .plyr, .jwplayer, ytd-player, [data-e2e="feed-video"], [data-e2e="detail-video"]';

    // 1. Always prioritize <video> anywhere in the element stack (never confuse a video cover/poster with a photo!)
    for (const el of stack) {
      if (el.id === CLICK_MENU_ID || (el.closest && el.closest('#' + CLICK_MENU_ID))) continue;
      if (el.tagName === 'VIDEO') {
        const rect = el.getBoundingClientRect();
        if (rect.width >= 130 && rect.height >= 100) {
          return { el, kind: 'video', rect };
        }
      }
      if (el.closest) {
        const playerBox = el.closest(playerSel);
        if (playerBox) {
          const innerVid = playerBox.querySelector('video');
          if (innerVid) {
            const rect = innerVid.getBoundingClientRect();
            if (rect.width >= 130 && rect.height >= 100) {
              return { el: innerVid, kind: 'video', rect };
            }
          }
        }
      }
    }

    // 2. Only treat as image if no video overlaps that region
    for (const el of stack) {
      if (el.id === CLICK_MENU_ID || (el.closest && el.closest('#' + CLICK_MENU_ID))) continue;
      if (el.tagName === 'IMG') {
        if (isThumbnailOfVideoPlayer(el)) {
          const container =
            (el.closest && el.closest('article, [role="article"], ' + playerSel)) || el.parentElement;
          const siblingVid = container && container.querySelector && container.querySelector('video');
          if (siblingVid) {
            const vRect = siblingVid.getBoundingClientRect();
            if (vRect.width >= 130 && vRect.height >= 100) {
              return { el: siblingVid, kind: 'video', rect: vRect };
            }
          }
          continue;
        }
        const rect = el.getBoundingClientRect();
        const url = pickBestImageUrl(el);
        const isSmallUiOrAvatar = rect.width < 150 || rect.height < 130;
        if (
          !isSmallUiOrAvatar &&
          url &&
          !url.includes('emoji') &&
          !url.includes('static.xx.fbcdn.net/rsrc')
        ) {
          return { el, kind: 'image', url, rect };
        }
      }
    }
    return null;
  }

  function findMostVisibleViewportMedia() {
    const cx = Math.floor(window.innerWidth / 2);
    const cy = Math.floor(window.innerHeight / 2);
    const centerHit = findMediaUnderPoint(cx, cy);
    if (centerHit && centerHit.kind === 'video') return centerHit;

    // Prioritize any clearly visible playing or large <video> in viewport over thumbnail images
    let bestVideo = null;
    let bestVideoScore = 0;
    for (const v of document.querySelectorAll('video')) {
      const rect = v.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
      if (rect.width < 150 || rect.height < 120) continue;
      const visW = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
      const visH = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
      const area = visW * visH;
      if (area <= 0) continue;
      const playingBoost = !v.paused && !v.ended ? 3.0 : 1.0;
      const score = area * playingBoost;
      if (score > bestVideoScore) {
        bestVideoScore = score;
        bestVideo = { el: v, kind: 'video', rect };
      }
    }
    if (bestVideo) return bestVideo;
    if (centerHit) return centerHit;

    let bestImg = null;
    let bestImgScore = 0;
    for (const el of document.querySelectorAll('img')) {
      if (isThumbnailOfVideoPlayer(el)) continue;
      const rect = el.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) continue;
      if (rect.width < 180 || rect.height < 160) continue;
      const visW = Math.max(0, Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0));
      const visH = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
      const area = visW * visH;
      const url = pickBestImageUrl(el);
      if (url && !url.includes('emoji') && !url.includes('static.xx.fbcdn.net/rsrc') && area > bestImgScore) {
        bestImgScore = area;
        bestImg = { el, kind: 'image', url, rect };
      }
    }
    return bestImg;
  }

  function isInteractiveControlClick(target) {
    if (!target || !target.closest) return false;
    return Boolean(
      target.closest(
        'button, [role="button"], input, textarea, select, [aria-label*="Más" i], [aria-label*="More" i], [aria-label*="Opciones" i], [aria-label*="Sound" i], [aria-label*="Silenciar" i], [aria-label*="Reproducir" i], [aria-label*="Pausar" i]',
      ),
    );
  }

  function closeClickMenu() {
    if (autoCloseTimer) {
      clearTimeout(autoCloseTimer);
      autoCloseTimer = null;
    }
    const existing = document.getElementById(CLICK_MENU_ID);
    if (existing) existing.remove();
  }

  function createMenuAction(label, accentColor, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.style.display = 'flex';
    btn.style.alignItems = 'center';
    btn.style.width = '100%';
    btn.style.textAlign = 'left';
    btn.style.background = '#0f172a';
    btn.style.color = '#f8fafc';
    btn.style.border = '1px solid #1e293b';
    btn.style.borderLeft = `3px solid ${accentColor}`;
    btn.style.borderRadius = '7px';
    btn.style.padding = '7px 10px';
    btn.style.fontSize = '12px';
    btn.style.fontWeight = '600';
    btn.style.cursor = 'pointer';
    btn.addEventListener('mouseenter', () => {
      btn.style.background = '#1e293b';
    });
    btn.addEventListener('mouseleave', () => {
      btn.style.background = '#0f172a';
    });
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      onClick(btn);
    });
    return btn;
  }

  function showClickMenu(clientX, clientY, hit) {
    closeClickMenu();

    const menu = document.createElement('div');
    menu.id = CLICK_MENU_ID;
    menu.style.position = 'fixed';
    menu.style.zIndex = '2147483647';
    menu.style.width = '256px';
    menu.style.background = '#020617';
    menu.style.border = '1px solid #10b981';
    menu.style.borderRadius = '11px';
    menu.style.padding = '8px';
    menu.style.boxShadow = '0 16px 40px rgba(0,0,0,0.72)';
    menu.style.fontFamily = 'system-ui, -apple-system, Segoe UI, sans-serif';
    menu.style.display = 'flex';
    menu.style.flexDirection = 'column';
    menu.style.gap = '5px';

    const header = document.createElement('div');
    header.style.display = 'flex';
    header.style.alignItems = 'center';
    header.style.justifyContent = 'space-between';
    header.style.padding = '1px 2px 4px';

    const title = document.createElement('span');
    title.textContent = hit.kind === 'image' ? 'Irujo · Foto detectada' : 'Irujo · Video detectado';
    title.style.fontSize = '11px';
    title.style.fontWeight = '800';
    title.style.color = '#34d399';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '✕';
    closeBtn.title = 'Cerrar menú';
    closeBtn.style.background = 'transparent';
    closeBtn.style.border = 'none';
    closeBtn.style.color = '#94a3b8';
    closeBtn.style.fontSize = '13px';
    closeBtn.style.cursor = 'pointer';
    closeBtn.style.padding = '0 4px';
    closeBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      closeClickMenu();
    });

    header.appendChild(title);
    header.appendChild(closeBtn);
    menu.appendChild(header);

    const postUrl = findNearbyPostUrl(hit.el);

    if (hit.kind === 'image') {
      menu.appendChild(
        createMenuAction('Guardar foto original', '#0284c7', () => {
          closeClickMenu();
          safeSendRuntimeMessage(
            {
              type: 'UNIFIED_MEDIA_ACTION',
              action: 'download',
              format: 'original',
              mediaUrl: hit.url,
              postUrl,
              pageUrl: window.location.href,
              kind: 'image',
              clientX,
              clientY,
            },
            undefined,
            deactivateOnPage,
          );
        }),
      );
      menu.appendChild(
        createMenuAction('Abrir en Ventana Irujo (Convertir / Recortar)', '#10b981', () => {
          closeClickMenu();
          safeSendRuntimeMessage(
            {
              type: 'UNIFIED_MEDIA_ACTION',
              action: 'workspace',
              mediaUrl: hit.url,
              postUrl,
              pageUrl: window.location.href,
              kind: 'image',
              clientX,
              clientY,
            },
            undefined,
            deactivateOnPage,
          );
        }),
      );
    } else {
      const directUrls = collectDirectVideoUrls(hit.el);
      menu.appendChild(
        createMenuAction('Descargar Video (MP4)', '#7c3aed', () => {
          closeClickMenu();
          safeSendRuntimeMessage(
            {
              type: 'UNIFIED_MEDIA_ACTION',
              action: 'download',
              format: 'mp4',
              mediaUrl: directUrls[0] || '',
              postUrl,
              pageUrl: window.location.href,
              kind: 'video',
              clientX,
              clientY,
            },
            undefined,
            deactivateOnPage,
          );
        }),
      );
      menu.appendChild(
        createMenuAction('Descargar Audio (MP3)', '#059669', () => {
          closeClickMenu();
          safeSendRuntimeMessage(
            {
              type: 'UNIFIED_MEDIA_ACTION',
              action: 'download',
              format: 'mp3',
              mediaUrl: directUrls[0] || '',
              postUrl,
              pageUrl: window.location.href,
              kind: 'video',
              clientX,
              clientY,
            },
            undefined,
            deactivateOnPage,
          );
        }),
      );
      menu.appendChild(
        createMenuAction('Abrir y trabajar en Ventana Irujo', '#0284c7', () => {
          closeClickMenu();
          safeSendRuntimeMessage(
            {
              type: 'UNIFIED_MEDIA_ACTION',
              action: 'workspace',
              mediaUrl: directUrls[0] || '',
              postUrl,
              pageUrl: window.location.href,
              kind: 'video',
              clientX,
              clientY,
            },
            undefined,
            deactivateOnPage,
          );
        }),
      );
    }

    if (postUrl && /^https?:\/\//i.test(postUrl)) {
      menu.appendChild(
        createMenuAction('Copiar enlace de la publicación', '#f59e0b', (btnEl) => {
          navigator.clipboard?.writeText(postUrl).catch(() => {});
          btnEl.textContent = '✓ Enlace copiado';
          setTimeout(closeClickMenu, 700);
        }),
      );
    }

    const toggleOff = document.createElement('button');
    toggleOff.type = 'button';
    toggleOff.textContent = 'Usar solo clic derecho (no mostrar al clic)';
    toggleOff.style.marginTop = '2px';
    toggleOff.style.background = 'transparent';
    toggleOff.style.border = 'none';
    toggleOff.style.color = '#64748b';
    toggleOff.style.fontSize = '10px';
    toggleOff.style.textAlign = 'center';
    toggleOff.style.cursor = 'pointer';
    toggleOff.style.padding = '2px';
    toggleOff.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      leftClickMenuEnabled = false;
      try {
        if (isExtensionAlive() && chrome.storage && chrome.storage.local) {
          chrome.storage.local.set({ irujoLeftClickMenu: false });
        }
      } catch {
        // ignore
      }
      closeClickMenu();
    });
    menu.appendChild(toggleOff);

    document.body.appendChild(menu);

    const menuRect = menu.getBoundingClientRect();
    const left = Math.max(10, Math.min(window.innerWidth - menuRect.width - 10, clientX + 10));
    const top = Math.max(10, Math.min(window.innerHeight - menuRect.height - 10, clientY + 10));
    menu.style.left = `${left}px`;
    menu.style.top = `${top}px`;

    autoCloseTimer = setTimeout(closeClickMenu, 9500);
  }

  document.addEventListener(
    'mousedown',
    (e) => {
      if (e.button === 0) {
        lastDownPos = { x: e.clientX, y: e.clientY };
      }
      const menu = document.getElementById(CLICK_MENU_ID);
      if (menu && !menu.contains(e.target)) {
        closeClickMenu();
      }
    },
    { capture: true, signal: pageAbort.signal },
  );

  // ONLY trigger on explicit left-click (never while scrolling or hovering)
  document.addEventListener(
    'click',
    (e) => {
      if (e.button !== 0) return;
      const menu = document.getElementById(CLICK_MENU_ID);
      if (menu && menu.contains(e.target)) return;

      if (!leftClickMenuEnabled && !e.altKey) return;
      if (!e.altKey && isInteractiveControlClick(e.target)) return;

      if (lastDownPos) {
        const dx = Math.abs(e.clientX - lastDownPos.x);
        const dy = Math.abs(e.clientY - lastDownPos.y);
        if (dx > 8 || dy > 8) return; // Ignore drag/scroll release
      }

      const hit = findMediaUnderPoint(e.clientX, e.clientY);
      if (!hit) return;

      showClickMenu(e.clientX, e.clientY, hit);
    },
    { capture: true, signal: pageAbort.signal },
  );

  document.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') closeClickMenu();
    },
    { capture: true, signal: pageAbort.signal },
  );

  window.addEventListener('scroll', closeClickMenu, {
    passive: true,
    capture: true,
    signal: pageAbort.signal,
  });

  // Track right-clicked media & exact post link even underneath transparent IG/FB blocking overlays
  document.addEventListener(
    'contextmenu',
    (e) => {
      closeClickMenu();
      const hit = findMediaUnderPoint(e.clientX, e.clientY);
      if (hit) {
        const postUrl = findNearbyPostUrl(hit.el);
        const directUrl =
          hit.kind === 'image' ? hit.url : collectDirectVideoUrls(hit.el)[0] || '';
        safeSendRuntimeMessage(
          {
            type: 'SET_CONTEXT_MEDIA',
            postUrl: postUrl || window.location.href,
            pageUrl: window.location.href,
            mediaUrl: directUrl,
            kind: hit.kind,
            clientX: e.clientX,
            clientY: e.clientY,
          },
          undefined,
          deactivateOnPage,
        );
      } else {
        const fallbackPost = findNearbyPostUrl(e.target);
        safeSendRuntimeMessage(
          {
            type: 'SET_CONTEXT_MEDIA',
            postUrl: fallbackPost || window.location.href,
            pageUrl: window.location.href,
            mediaUrl: '',
            kind: '',
            clientX: e.clientX,
            clientY: e.clientY,
          },
          undefined,
          deactivateOnPage,
        );
      }
    },
    { capture: true, signal: pageAbort.signal },
  );

  function deactivateOnPage() {
    closeClickMenu();
    pageAbort.abort();
    try {
      chrome.storage.onChanged.removeListener(onStorageChanged);
    } catch {
      // ignore
    }
    try {
      chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    } catch {
      // ignore
    }
    window.__irujoExtensionInjected = false;
  }

  function onRuntimeMessage(msg, _sender, sendResponse) {
    if (!msg) return false;

    if (msg.type === 'DEACTIVATE_IRUJO_PAGE') {
      deactivateOnPage();
      sendResponse({ ok: true });
      return false;
    }

    if (msg.type === 'GET_VIEWPORT_CONTEXT') {
      let hit = findMostVisibleViewportMedia();
      const specificPost = isSpecificItemLocation();
      if (specificPost && (!hit || hit.kind !== 'video')) {
        const pageVideo = Array.from(document.querySelectorAll('video')).find((v) => {
          const r = v.getBoundingClientRect();
          return r.width >= 150 && r.height >= 100;
        });
        if (pageVideo) {
          hit = { el: pageVideo, kind: 'video', rect: pageVideo.getBoundingClientRect() };
        }
      }
      const postUrl = hit ? findNearbyPostUrl(hit.el) : findNearbyPostUrl(document.body);
      const mediaUrl = hit
        ? hit.kind === 'image'
          ? hit.url
          : collectDirectVideoUrls(hit.el)[0] || ''
        : '';
      sendResponse({
        postUrl: postUrl || canonicalizePlatformUrl(window.location.href),
        pageUrl: window.location.href,
        mediaUrl,
        kind: hit ? hit.kind : '',
        clientX: hit ? Math.round(hit.rect.left + hit.rect.width / 2) : Math.round(window.innerWidth / 2),
        clientY: hit ? Math.round(hit.rect.top + hit.rect.height / 2) : Math.round(window.innerHeight / 2),
      });
      return false;
    }

    if (msg.type === 'COPY_TEXT_TO_CLIPBOARD' && msg.text) {
      navigator.clipboard
        ?.writeText(msg.text)
        .then(() => sendResponse({ ok: true }))
        .catch(() => sendResponse({ ok: false }));
      return true;
    }

    return false;
  }

  chrome.runtime.onMessage.addListener(onRuntimeMessage);
})();
