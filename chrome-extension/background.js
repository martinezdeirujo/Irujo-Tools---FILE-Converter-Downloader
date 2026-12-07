let lastContextMedia = {
  postUrl: '',
  pageUrl: '',
  mediaUrl: '',
  kind: '',
  tabId: 0,
  clientX: 0,
  clientY: 0,
  updatedAt: 0,
};

const DYNAMIC_SCRIPT_ID = 'irujo-live-bridge';
const activeWorkspaceTabs = new Set();
let workspaceWindowId = null;
let pendingWorkspaceWork = null;
let integrationActive = false;
let lifecycleQueue = Promise.resolve();

async function ensureYouTubeHeaderRules() {
  if (
    typeof chrome === 'undefined' ||
    !chrome.declarativeNetRequest ||
    !chrome.declarativeNetRequest.updateSessionRules
  ) {
    return;
  }
  const extId = chrome.runtime.id;
  try {
    await chrome.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [9101, 9102, 9103],
      addRules: [
        {
          id: 9101,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'Origin', operation: 'remove' },
              { header: 'Referer', operation: 'remove' },
              {
                header: 'User-Agent',
                operation: 'set',
                value:
                  'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
              },
            ],
          },
          condition: {
            urlFilter: '||youtube.com/youtubei/v1/player*__irujo=vr',
            resourceTypes: ['xmlhttprequest', 'other'],
          },
        },
        {
          id: 9102,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'Origin', operation: 'remove' },
              { header: 'Referer', operation: 'remove' },
              {
                header: 'User-Agent',
                operation: 'set',
                value:
                  'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
              },
            ],
          },
          condition: {
            urlFilter: '||youtube.com/youtubei/v1/player*__irujo=ios',
            resourceTypes: ['xmlhttprequest', 'other'],
          },
        },
        {
          id: 9103,
          priority: 1,
          action: {
            type: 'modifyHeaders',
            requestHeaders: [
              { header: 'Origin', operation: 'remove' },
              { header: 'Referer', operation: 'remove' },
            ],
          },
          condition: {
            urlFilter: '||googlevideo.com/videoplayback',
            initiatorDomains: [extId],
            resourceTypes: ['xmlhttprequest', 'other'],
          },
        },
      ],
    });
  } catch {
    // Fallback without initiatorDomains if unsupported
    try {
      await chrome.declarativeNetRequest.updateSessionRules({
        removeRuleIds: [9101, 9102, 9103],
        addRules: [
          {
            id: 9101,
            priority: 1,
            action: {
              type: 'modifyHeaders',
              requestHeaders: [
                { header: 'Origin', operation: 'remove' },
                { header: 'Referer', operation: 'remove' },
                {
                  header: 'User-Agent',
                  operation: 'set',
                  value:
                    'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip',
                },
              ],
            },
            condition: {
              urlFilter: '||youtube.com/youtubei/v1/player*__irujo=vr',
              resourceTypes: ['xmlhttprequest', 'other'],
            },
          },
          {
            id: 9102,
            priority: 1,
            action: {
              type: 'modifyHeaders',
              requestHeaders: [
                { header: 'Origin', operation: 'remove' },
                { header: 'Referer', operation: 'remove' },
                {
                  header: 'User-Agent',
                  operation: 'set',
                  value:
                    'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
                },
              ],
            },
            condition: {
              urlFilter: '||youtube.com/youtubei/v1/player*__irujo=ios',
              resourceTypes: ['xmlhttprequest', 'other'],
            },
          },
        ],
      });
    } catch {
      // ignore
    }
  }
}

ensureYouTubeHeaderRules();

function queueLifecycleTask(fn) {
  lifecycleQueue = lifecycleQueue
    .then(() => fn())
    .catch(() => {});
  return lifecycleQueue;
}

async function readSessionState() {
  try {
    if (chrome.storage && chrome.storage.session) {
      return await chrome.storage.session.get([
        'irujoWorkspaceWindowId',
        'irujoActiveTabIds',
        'irujoIntegrationActive',
      ]);
    }
  } catch {
    // ignore
  }
  return {};
}

async function writeSessionState() {
  try {
    if (chrome.storage && chrome.storage.session) {
      await chrome.storage.session.set({
        irujoWorkspaceWindowId: workspaceWindowId,
        irujoActiveTabIds: Array.from(activeWorkspaceTabs),
        irujoIntegrationActive: integrationActive,
      });
    }
  } catch {
    // ignore
  }
}

async function getServerUrl() {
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

function extractYouTubeVideoId(rawUrl) {
  if (!rawUrl) return '';
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    if (h === 'youtu.be') {
      return u.pathname.replace(/^\/+/, '').split('/')[0] || '';
    }
    if (h.includes('youtube.com')) {
      if (u.pathname === '/watch') {
        return u.searchParams.get('v') || '';
      }
      if (
        u.pathname.startsWith('/shorts/') ||
        u.pathname.startsWith('/embed/') ||
        u.pathname.startsWith('/live/')
      ) {
        return u.pathname.split('/')[2] || '';
      }
    }
  } catch {
    // ignore
  }
  return '';
}

function extractInstagramTarget(rawUrl) {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    const h = u.hostname.toLowerCase();
    if (!h.includes('instagram.com')) return null;

    const postMatch = u.pathname.match(
      /^\/(?:[A-Za-z0-9_.]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i,
    );
    if (postMatch) {
      const type = postMatch[1].toLowerCase() === 'reels' ? 'reel' : postMatch[1].toLowerCase();
      const shortcode = postMatch[2];
      return {
        kind: 'post',
        shortcode,
        mediaId: igShortcodeToMediaId(shortcode),
        canonicalUrl: `https://www.instagram.com/${type}/${shortcode}/`,
      };
    }

    const storyMatch = u.pathname.match(/^\/stories\/([A-Za-z0-9_.]+)\/(\d+)/i);
    if (storyMatch) {
      return {
        kind: 'story',
        username: storyMatch[1],
        mediaId: storyMatch[2],
        canonicalUrl: `https://www.instagram.com/stories/${storyMatch[1]}/${storyMatch[2]}/`,
      };
    }
  } catch {
    // ignore
  }
  return null;
}

function igShortcodeToMediaId(shortcode) {
  if (!shortcode || typeof shortcode !== 'string') return '';
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  let id = 0n;
  for (let i = 0; i < shortcode.length; i += 1) {
    const idx = alphabet.indexOf(shortcode[i]);
    if (idx === -1) return '';
    id = id * 64n + BigInt(idx);
  }
  return id.toString();
}

function normalizeTargetUrl(rawUrl) {
  if (!rawUrl) return '';
  const ytId = extractYouTubeVideoId(rawUrl);
  if (ytId) return `https://www.youtube.com/watch?v=${ytId}`;

  const ig = extractInstagramTarget(rawUrl);
  if (ig) return ig.canonicalUrl;

  return rawUrl;
}

function isHtmlPageOrEmbedUrl(url) {
  const low = (url || '').toLowerCase();
  return (
    low.includes('youtube.com/embed/') ||
    low.includes('youtube.com/watch') ||
    low.includes('youtu.be/') ||
    low.includes('player.vimeo.com/') ||
    low.includes('accounts.google.com')
  );
}

function isKnownVideoPlatformUrl(rawUrl) {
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
      (h.includes('facebook.com') &&
        (/\/(?:watch|reel|reels|videos|share\/[vr]|story\.php)\b/.test(p) || u.searchParams.has('v')))
    ) {
      return true;
    }
    if (h.includes('instagram.com') && /^\/(?:[A-Za-z0-9_.]+\/)?(?:reel|reels|tv|share\/reel)\//.test(p)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

function isGenericFeedUrl(url) {
  if (!url) return true;
  try {
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    const p = u.pathname.replace(/\/+$/, '') || '/';
    if (h.includes('instagram.com')) {
      return !extractInstagramTarget(url) && (p === '/' || p === '/reels' || p === '/explore');
    }
    if (h.includes('facebook.com')) {
      return (
        p === '/' &&
        !u.searchParams.has('v') &&
        !u.searchParams.has('fbid') &&
        !u.searchParams.has('story_fbid')
      );
    }
    return false;
  } catch {
    return false;
  }
}

function guessImageExtension(url, mimeType) {
  const m = (mimeType || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('gif')) return 'gif';
  if (m.includes('jpeg') || m.includes('jpg')) return 'jpg';
  const lower = (url || '').toLowerCase();
  if (lower.includes('.png')) return 'png';
  if (lower.includes('.webp')) return 'webp';
  if (lower.includes('.gif')) return 'gif';
  return 'jpg';
}

function guessExtFromMimeOrUrl(url, mimeType, kind) {
  const m = (mimeType || '').toLowerCase();
  if (m.includes('pdf')) return 'pdf';
  if (m.includes('mp4') || m.includes('video/')) return 'mp4';
  if (m.includes('mpeg') || m.includes('mp3') || m.includes('audio/')) return 'mp3';
  if (m.includes('image/')) return guessImageExtension(url, m);
  if (kind === 'video') return 'mp4';
  if (kind === 'audio') return 'mp3';
  if (kind === 'pdf') return 'pdf';
  if (kind === 'image') return guessImageExtension(url, m);
  const low = (url || '').toLowerCase();
  const match = low.match(/\.(mp4|mov|webm|mp3|m4a|pdf|jpg|jpeg|png|webp|gif)(?:$|\?)/i);
  return match ? match[1] : 'bin';
}

function sanitizeFilenameBase(name, fallback) {
  const clean = (name || '')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 68);
  return clean || fallback;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, chunk);
  }
  return btoa(binary);
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

function decodeExtractedUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  return raw
    .replace(/\\u0026/g, '&')
    .replace(/\\u0025/g, '%')
    .replace(/\\u003d/gi, '=')
    .replace(/&amp;/g, '&')
    .replace(/\\\//g, '/')
    .trim();
}

async function exportCookiesForUrl(targetUrl, extraUrl) {
  const urls = [];
  const domains = [];
  if (targetUrl && /^https?:\/\//i.test(targetUrl)) urls.push(targetUrl);
  if (extraUrl && /^https?:\/\//i.test(extraUrl) && !urls.includes(extraUrl)) {
    urls.push(extraUrl);
  }
  const joined = urls.join(' ').toLowerCase();
  if (joined.includes('youtube.com') || joined.includes('youtu.be')) {
    urls.push('https://www.youtube.com/', 'https://accounts.google.com/', 'https://google.com/');
    domains.push('youtube.com', 'google.com');
  }
  if (joined.includes('instagram.com')) {
    urls.push('https://www.instagram.com/');
    domains.push('instagram.com');
  }
  if (joined.includes('facebook.com') || joined.includes('fb.watch')) {
    urls.push('https://www.facebook.com/');
    domains.push('facebook.com');
  }
  if (urls.length === 0) return '';

  try {
    const seen = new Set();
    const allCookies = [];
    const addCookie = (c) => {
      if (!c) return;
      const k = `${c.domain}|${c.path}|${c.name}`;
      if (!seen.has(k)) {
        seen.add(k);
        allCookies.push(c);
      }
    };
    for (const u of urls) {
      const list = await chrome.cookies.getAll({ url: u });
      (list || []).forEach(addCookie);
    }
    for (const d of domains) {
      const list = await chrome.cookies.getAll({ domain: d });
      (list || []).forEach(addCookie);
    }
    if (allCookies.length === 0) return '';
    const lines = ['# Netscape HTTP Cookie File'];
    for (const c of allCookies) {
      const domain = c.domain;
      const includeSub = domain.startsWith('.') ? 'TRUE' : 'FALSE';
      const secure = c.secure ? 'TRUE' : 'FALSE';
      const expiry = c.expirationDate ? Math.floor(c.expirationDate) : 0;
      lines.push(
        [domain, includeSub, c.path || '/', secure, String(expiry), c.name, c.value].join('\t'),
      );
    }
    return lines.join('\n');
  } catch {
    return '';
  }
}

// Verify a candidate media URL actually returns binary media (NEVER saves an HTML login/error page as .mp4/.jpg!)
async function probeDirectMediaUrl(url) {
  if (!url || !/^https?:\/\//i.test(url) || url.startsWith('blob:') || isHtmlPageOrEmbedUrl(url)) {
    return { ok: false, reason: 'invalid-url' };
  }
  const isGoogleVideo = url.toLowerCase().includes('googlevideo.com');
  const attempts = isGoogleVideo
    ? [
        { credentials: 'omit', headers: { Range: 'bytes=0-1023' } },
        { credentials: 'omit', headers: {} },
        { credentials: 'include', headers: { Range: 'bytes=0-1023' } },
      ]
    : [
        { credentials: 'include', headers: { Range: 'bytes=0-1023' } },
        { credentials: 'omit', headers: { Range: 'bytes=0-1023' } },
        { credentials: 'include', headers: {} },
      ];

  let lastReason = 'network-error';
  for (const att of attempts) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(url, {
        method: 'GET',
        credentials: att.credentials,
        headers: att.headers,
        signal: ctrl.signal,
      });
      const ctype = (res.headers.get('content-type') || '').toLowerCase();
      const len = parseInt(res.headers.get('content-length') || '0', 10);
      try {
        await res.body?.cancel();
      } catch {
        // ignore
      }
      if (!res.ok) {
        lastReason = `http-${res.status}`;
        continue;
      }
      if (
        ctype.includes('text/html') ||
        ctype.includes('application/xhtml') ||
        ctype.includes('application/json') ||
        ctype.includes('text/plain')
      ) {
        return { ok: false, reason: 'html-or-text', contentType: ctype };
      }
      return { ok: true, contentType: ctype, contentLength: len, credentials: att.credentials };
    } catch {
      lastReason = 'network-error';
    } finally {
      clearTimeout(timer);
    }
  }
  return { ok: false, reason: lastReason };
}

// Safely inspect MAIN world of the active tab (YouTube player response + React Fiber shortcode/CDN URLs)
async function probeTabMainWorld(tabId, clientX, clientY) {
  if (!tabId) return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      world: 'MAIN',
      args: [typeof clientX === 'number' ? clientX : 0, typeof clientY === 'number' ? clientY : 0],
      func: (px, py) => {
        try {
          if (window.location.hostname.includes('youtube.com')) {
            const mp = document.getElementById('movie_player');
            const pr =
              (mp && typeof mp.getPlayerResponse === 'function' && mp.getPlayerResponse()) ||
              window.ytInitialPlayerResponse ||
              null;
            const sdata = pr && pr.streamingData;
            const vd = pr && pr.videoDetails;
            const pageVid =
              new URLSearchParams(window.location.search).get('v') ||
              (window.location.pathname.startsWith('/shorts/') ? window.location.pathname.split('/')[2] : '');
            if (pr && (!pageVid || !vd || vd.videoId === pageVid)) {
              const formats = (sdata && Array.isArray(sdata.formats) ? sdata.formats : [])
                .filter((f) => typeof f.url === 'string' && (f.mimeType || '').includes('video/mp4'))
                .sort((a, b) => (b.height || 0) - (a.height || 0));
              const audios = (sdata && Array.isArray(sdata.adaptiveFormats) ? sdata.adaptiveFormats : [])
                .filter((f) => typeof f.url === 'string' && (f.mimeType || '').startsWith('audio/mp4'))
                .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
              if (formats.length > 0 || audios.length > 0 || (vd && vd.title)) {
                return {
                  shortcode: '',
                  mediaId: (vd && vd.videoId) || pageVid || '',
                  videoUrl: formats[0] ? formats[0].url : '',
                  audioUrl: audios[0] ? audios[0].url : '',
                  imageUrl: '',
                  title: (vd && vd.title) || '',
                };
              }
            }
          }

          const x = px > 0 ? px : Math.floor(window.innerWidth / 2);
          const y = py > 0 ? py : Math.floor(window.innerHeight / 2);
          const stack = document.elementsFromPoint(x, y);
          let targetEl = null;
          for (const el of stack) {
            if (el.tagName === 'VIDEO' || el.tagName === 'IMG' || el.tagName === 'ARTICLE') {
              targetEl = el;
              break;
            }
          }
          if (!targetEl) {
            targetEl = document.querySelector('video') || document.querySelector('article') || document.body;
          }

          let fiber = null;
          const inspectElList = [targetEl, targetEl && targetEl.closest && targetEl.closest('article')];
          for (const node of inspectElList) {
            if (!node) continue;
            const keys = Object.keys(node);
            const fk = keys.find(
              (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'),
            );
            if (fk && node[fk]) {
              fiber = node[fk];
              break;
            }
          }

          const out = {
            shortcode: '',
            mediaId: '',
            videoUrl: '',
            audioUrl: '',
            imageUrl: '',
            title: '',
          };

          const visited = new Set();
          function scanObj(obj, depth) {
            if (!obj || typeof obj !== 'object' || depth > 4 || visited.has(obj)) return;
            if (visited.size > 120) return;
            visited.add(obj);

            if (!out.shortcode && typeof obj.code === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(obj.code)) {
              out.shortcode = obj.code;
            }
            if (!out.mediaId && (typeof obj.pk === 'string' || typeof obj.pk === 'number')) {
              const pkStr = String(obj.pk);
              if (/^\d{10,25}$/.test(pkStr)) out.mediaId = pkStr;
            }
            if (!out.videoUrl && Array.isArray(obj.video_versions) && obj.video_versions.length > 0) {
              const bestVid = obj.video_versions
                .filter((v) => v && typeof v.url === 'string')
                .sort((a, b) => (b.width || 0) - (a.width || 0))[0];
              if (bestVid) out.videoUrl = bestVid.url;
            }
            if (!out.videoUrl && typeof obj.video_url === 'string' && obj.video_url.startsWith('http')) {
              out.videoUrl = obj.video_url;
            }
            if (!out.videoUrl && typeof obj.playable_url_quality_hd === 'string') {
              out.videoUrl = obj.playable_url_quality_hd;
            }
            if (!out.videoUrl && typeof obj.browser_native_hd_url === 'string') {
              out.videoUrl = obj.browser_native_hd_url;
            }
            if (!out.videoUrl && typeof obj.hd_src === 'string' && obj.hd_src.startsWith('http')) {
              out.videoUrl = obj.hd_src;
            }
            if (!out.videoUrl && typeof obj.playable_url === 'string' && obj.playable_url.startsWith('http')) {
              out.videoUrl = obj.playable_url;
            }
            if (!out.videoUrl && typeof obj.browser_native_sd_url === 'string') {
              out.videoUrl = obj.browser_native_sd_url;
            }
            if (!out.videoUrl && typeof obj.sd_src === 'string' && obj.sd_src.startsWith('http')) {
              out.videoUrl = obj.sd_src;
            }
            if (
              !out.mediaId &&
              (typeof obj.video_id === 'string' || typeof obj.videoId === 'string')
            ) {
              const vid = obj.video_id || obj.videoId;
              if (/^\d{8,25}$/.test(vid)) out.mediaId = vid;
            }
            if (
              !out.imageUrl &&
              obj.image_versions2 &&
              Array.isArray(obj.image_versions2.candidates) &&
              obj.image_versions2.candidates.length > 0
            ) {
              const bestImg = obj.image_versions2.candidates
                .filter((c) => c && typeof c.url === 'string')
                .sort((a, b) => (b.width || 0) - (a.width || 0))[0];
              if (bestImg) out.imageUrl = bestImg.url;
            }
            if (!out.title && obj.caption && typeof obj.caption.text === 'string') {
              out.title = obj.caption.text.slice(0, 70);
            }

            if (out.shortcode && out.videoUrl) return;

            const keys = Array.isArray(obj) ? [] : Object.keys(obj);
            for (const k of keys) {
              if (
                k === 'media' ||
                k === 'post' ||
                k === 'item' ||
                k === 'node' ||
                k === 'storyItem' ||
                k === 'carouselMedia' ||
                k === 'clip' ||
                k === 'value' ||
                k === 'props' ||
                k === 'story' ||
                k === 'attachment' ||
                k === 'attachments' ||
                k === 'media_renderer' ||
                k === 'video' ||
                k === 'videoData' ||
                k === 'delegate' ||
                k === 'videoDeliveryResponseResult'
              ) {
                scanObj(obj[k], depth + 1);
              }
            }
          }

          let curFiber = fiber;
          for (let step = 0; step < 22 && curFiber; step += 1) {
            if (curFiber.memoizedProps) scanObj(curFiber.memoizedProps, 0);
            if (curFiber.memoizedState) scanObj(curFiber.memoizedState, 0);
            if (out.shortcode && (out.videoUrl || out.imageUrl)) break;
            curFiber = curFiber.return;
          }

          return out.shortcode || out.mediaId || out.videoUrl || out.imageUrl ? out : null;
        } catch {
          return null;
        }
      },
    });
    return (results && results[0] && results[0].result) || null;
  } catch {
    return null;
  }
}

async function extractSocialViaChromeTab(postUrl, platform) {
  if (!postUrl || !/^https?:\/\//i.test(postUrl) || !chrome.tabs || !chrome.webRequest) return null;

  let tempTabId = 0;
  let listener = null;
  const capturedVideos = [];
  let foundTitle = '';

  const pushVideoCandidate = (raw) => {
    const clean = decodeExtractedUrl(raw);
    if (!clean || !/^https?:\/\//i.test(clean) || clean.startsWith('blob:')) return;
    if (!capturedVideos.includes(clean)) capturedVideos.push(clean);
  };

  try {
    const urlFilter =
      platform === 'instagram'
        ? ['*://*.cdninstagram.com/*', '*://*.fbcdn.net/*']
        : ['*://*.fbcdn.net/*', '*://*.fbsbx.com/*'];

    listener = (details) => {
      if (!details || !details.url) return;
      if (tempTabId && details.tabId !== tempTabId) return;
      const low = details.url.toLowerCase();
      if (low.includes('.mp4') || low.includes('mime_type=video')) {
        // Strip byte-range query params when present so full MP4 downloads instead of a 10KB slice
        try {
          const u = new URL(details.url);
          if (!u.searchParams.has('_nc_cat') || u.searchParams.has('bytestart')) {
            u.searchParams.delete('bytestart');
            u.searchParams.delete('byteend');
          }
          pushVideoCandidate(u.toString());
        } catch {
          pushVideoCandidate(details.url);
        }
      }
    };

    chrome.webRequest.onBeforeRequest.addListener(listener, { urls: urlFilter });

    const created = await chrome.tabs.create({ url: postUrl, active: false });
    if (!created || !created.id) return null;
    tempTabId = created.id;
    await chrome.tabs.update(tempTabId, { muted: true }).catch(() => {});

    const start = Date.now();
    let bestValidatedVideo = '';
    while (Date.now() - start < 10500) {
      await new Promise((r) => setTimeout(r, 600));
      const tabInfo = await chrome.tabs.get(tempTabId).catch(() => null);
      if (!tabInfo) break;

      if (tabInfo.status === 'complete' || Date.now() - start > 2200) {
        try {
          const mainHit = await probeTabMainWorld(tempTabId, 0, 0);
          if (mainHit) {
            if (mainHit.title && !foundTitle) foundTitle = mainHit.title;
            if (mainHit.videoUrl) pushVideoCandidate(mainHit.videoUrl);
          }
          const domRes = await chrome.scripting
            .executeScript({
              target: { tabId: tempTabId },
              world: 'MAIN',
              func: () => {
                try {
                  const v = document.querySelector('video');
                  if (v) {
                    v.muted = true;
                    if (v.paused) v.play().catch(() => {});
                    const src = v.currentSrc || v.src || '';
                    return {
                      src: /^https?:\/\//i.test(src) && !src.startsWith('blob:') ? src : '',
                      title: document.title || '',
                    };
                  }
                  return { src: '', title: document.title || '' };
                } catch {
                  return null;
                }
              },
            })
            .catch(() => null);
          const d = domRes && domRes[0] && domRes[0].result;
          if (d) {
            if (d.title && !foundTitle) foundTitle = d.title;
            if (d.src) pushVideoCandidate(d.src);
          }
        } catch {
          // ignore
        }
      }

      if (capturedVideos.length > 0 && !bestValidatedVideo) {
        for (const cand of [...capturedVideos]) {
          const probe = await probeDirectMediaUrl(cand);
          const ctype = (probe.contentType || '').toLowerCase();
          if (probe.ok && (ctype.startsWith('video/') || ctype.includes('mp4') || probe.contentLength > 60000)) {
            bestValidatedVideo = cand;
            break;
          }
        }
      }

      if (bestValidatedVideo) break;
    }

    if (bestValidatedVideo) {
      return {
        postUrl,
        title: foundTitle || (platform === 'instagram' ? 'Instagram_Video' : 'Facebook_Video'),
        videoUrl: bestValidatedVideo,
        imageUrl: '',
        videos: [bestValidatedVideo],
        images: [],
        kind: 'video',
      };
    }
  } catch {
    // ignore
  } finally {
    if (listener && chrome.webRequest && chrome.webRequest.onBeforeRequest) {
      try {
        chrome.webRequest.onBeforeRequest.removeListener(listener);
      } catch {
        // ignore
      }
    }
    if (tempTabId) {
      chrome.tabs.remove(tempTabId).catch(() => {});
    }
  }
  return null;
}

async function resolveInstagramPost(postUrl) {
  let effectiveUrl = postUrl;
  let ig = extractInstagramTarget(effectiveUrl);

  // Follow /share/reel/... redirects first
  if (!ig && effectiveUrl.toLowerCase().includes('instagram.com')) {
    try {
      const redir = await fetchWithTimeout(
        effectiveUrl,
        { credentials: 'include', redirect: 'follow' },
        7000,
      );
      if (redir && redir.url) {
        effectiveUrl = redir.url;
        ig = extractInstagramTarget(effectiveUrl);
      }
    } catch {
      // ignore
    }
  }

  let csrfToken = '';
  try {
    const ck = await chrome.cookies.get({ url: 'https://www.instagram.com/', name: 'csrftoken' });
    if (ck && ck.value) csrfToken = ck.value;
  } catch {
    // ignore
  }

  // Strategy 1: Official Instagram web API endpoint using Chrome's logged-in session
  if (ig && ig.mediaId) {
    try {
      const headers = {
        'X-IG-App-ID': '936619743392459',
        'X-Requested-With': 'XMLHttpRequest',
      };
      if (csrfToken) headers['X-CSRFToken'] = csrfToken;

      const res = await fetchWithTimeout(
        `https://www.instagram.com/api/v1/media/${ig.mediaId}/info/`,
        {
          method: 'GET',
          credentials: 'include',
          headers,
        },
        7000,
      );
      if (res.ok) {
        const json = await res.json();
        const item = json && Array.isArray(json.items) ? json.items[0] : null;
        if (item) {
          const videos = [];
          const images = [];
          const owner = (item.user && item.user.username) || 'instagram';
          const caption = (item.caption && item.caption.text) || '';
          const title = caption
            ? `${owner} - ${caption.slice(0, 50)}`
            : `Instagram_${owner}_${ig.shortcode || ig.mediaId}`;

          const collectFromMediaObj = (m) => {
            if (!m) return;
            if (Array.isArray(m.video_versions) && m.video_versions.length > 0) {
              const bestV = [...m.video_versions]
                .filter((v) => v && v.url)
                .sort((a, b) => (b.width || 0) - (a.width || 0))[0];
              if (bestV && bestV.url && !videos.includes(bestV.url)) videos.push(bestV.url);
            }
            if (
              m.image_versions2 &&
              Array.isArray(m.image_versions2.candidates) &&
              m.image_versions2.candidates.length > 0
            ) {
              const bestI = [...m.image_versions2.candidates]
                .filter((c) => c && c.url)
                .sort((a, b) => (b.width || 0) - (a.width || 0))[0];
              if (bestI && bestI.url && !images.includes(bestI.url)) images.push(bestI.url);
            }
          };

          collectFromMediaObj(item);
          if (Array.isArray(item.carousel_media)) {
            item.carousel_media.forEach(collectFromMediaObj);
          }

          if (videos.length > 0 || images.length > 0) {
            return {
              postUrl: ig.canonicalUrl,
              title,
              videoUrl: videos[0] || '',
              imageUrl: images[0] || '',
              videos,
              images,
              kind: videos.length > 0 ? 'video' : 'image',
            };
          }
        }
      }
    } catch {
      // fall through to HTML parsing
    }
  }

  // Strategy 2: Post HTML + Embed HTML fetch with Chrome's logged-in cookies
  const htmlTargets = ig
    ? [
        ig.canonicalUrl,
        ...(ig.shortcode ? [`https://www.instagram.com/p/${ig.shortcode}/embed/captioned/`] : []),
      ]
    : [effectiveUrl];

  for (const htmlUrl of htmlTargets) {
    try {
      const res = await fetchWithTimeout(htmlUrl, { credentials: 'include' }, 7000);
      const html = await res.text();
      const videos = [];
      const images = [];

      const vidPatterns = [
        /"video_versions"\s*:\s*\[\s*\{[^}]*"url"\s*:\s*"([^"]+)"/g,
        /"video_url"\s*:\s*"([^"]+)"/g,
        /"playback_url"\s*:\s*"([^"]+)"/g,
        /<meta[^>]+property=["']og:video(?::secure_url)?["'][^>]+content=["']([^"']+)["']/gi,
      ];
      for (const re of vidPatterns) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(html)) !== null) {
          const u = decodeExtractedUrl(m[1]);
          if (/^https?:\/\//i.test(u) && !isHtmlPageOrEmbedUrl(u) && !videos.includes(u)) {
            videos.push(u);
          }
          if (videos.length >= 4) break;
        }
      }

      const imgPatterns = [
        /"display_url"\s*:\s*"([^"]+)"/g,
        /"image_versions2"\s*:\s*\{\s*"candidates"\s*:\s*\[\s*\{[^}]*"url"\s*:\s*"([^"]+)"/g,
        /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/gi,
      ];
      for (const re of imgPatterns) {
        re.lastIndex = 0;
        let m;
        while ((m = re.exec(html)) !== null) {
          const u = decodeExtractedUrl(m[1]);
          if (/^https?:\/\//i.test(u) && !images.includes(u)) images.push(u);
          if (images.length >= 4) break;
        }
      }

      if (videos.length > 0) {
        return {
          postUrl: ig ? ig.canonicalUrl : effectiveUrl,
          title: `Instagram_${(ig && (ig.shortcode || ig.mediaId)) || 'Media'}`,
          videoUrl: videos[0] || '',
          imageUrl: images[0] || '',
          videos,
          images,
          kind: 'video',
        };
      }
      if (images.length > 0 && htmlUrl === htmlTargets[0] && !effectiveUrl.includes('/reel')) {
        return {
          postUrl: ig ? ig.canonicalUrl : effectiveUrl,
          title: `Instagram_${(ig && (ig.shortcode || ig.mediaId)) || 'Foto'}`,
          videoUrl: '',
          imageUrl: images[0] || '',
          videos: [],
          images,
          kind: 'image',
        };
      }
    } catch {
      // try next HTML target
    }
  }

  // Strategy 3: Real Chrome tab React Fiber + webRequest fallback (handles reels & logged-in posts)
  return await extractSocialViaChromeTab(ig ? ig.canonicalUrl : effectiveUrl, 'instagram');
}

async function resolveFacebookPost(postUrl) {
  let effectiveUrl = postUrl;
  try {
    const res = await fetchWithTimeout(postUrl, { credentials: 'include', redirect: 'follow' }, 9000);
    if (res && res.url) effectiveUrl = res.url;
    const html = await res.text();
    const normalizedHtml = html
      .replace(/&quot;/g, '"')
      .replace(/&amp;/g, '&')
      .replace(/\\\//g, '/');
    const videos = [];
    const images = [];

    const vidPatterns = [
      /"browser_native_hd_url"\s*:\s*"([^"]+)"/g,
      /"playable_url_quality_hd"\s*:\s*"([^"]+)"/g,
      /"hd_src_no_ratelimit"\s*:\s*"([^"]+)"/g,
      /"hd_src"\s*:\s*"([^"]+)"/g,
      /"browser_native_sd_url"\s*:\s*"([^"]+)"/g,
      /"playable_url"\s*:\s*"([^"]+)"/g,
      /"sd_src_no_ratelimit"\s*:\s*"([^"]+)"/g,
      /"sd_src"\s*:\s*"([^"]+)"/g,
      /"base_url"\s*:\s*"(https?:\/\/video[^"]+\.mp4[^"]*)"/g,
      /<BaseURL[^>]*>(https?:\/\/[^<]+)<\/BaseURL>/gi,
      /<meta[^>]+property=["']og:video(?::secure_url)?["'][^>]+content=["']([^"']+)["']/gi,
    ];
    for (const re of vidPatterns) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(normalizedHtml)) !== null) {
        const u = decodeExtractedUrl(m[1]);
        if (/^https?:\/\//i.test(u) && !isHtmlPageOrEmbedUrl(u) && !videos.includes(u)) {
          videos.push(u);
        }
        if (videos.length >= 6) break;
      }
    }

    const imgPatterns = [
      /"display_url"\s*:\s*"([^"]+)"/g,
      /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/gi,
    ];
    for (const re of imgPatterns) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(normalizedHtml)) !== null) {
        const u = decodeExtractedUrl(m[1]);
        if (/^https?:\/\//i.test(u) && !images.includes(u)) images.push(u);
        if (images.length >= 4) break;
      }
    }

    for (const cand of videos) {
      const probe = await probeDirectMediaUrl(cand);
      if (probe.ok) {
        return {
          postUrl: effectiveUrl,
          title: 'Facebook_Video',
          videoUrl: cand,
          imageUrl: images[0] || '',
          videos,
          images,
          kind: 'video',
        };
      }
    }
  } catch {
    // ignore and fall back to live Chrome tab
  }

  // Fallback: Real Chrome tab React Fiber + webRequest capture (handles modern Reels, /share/r/, /watch/, and logged-in videos)
  return await extractSocialViaChromeTab(effectiveUrl, 'facebook');
}

function cleanYouTubePlaybackUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const sparams = new Set(
      (u.searchParams.get('sparams') || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    for (const key of ['range', 'rn', 'rbuf', 'ump', 'srfvp', 'alr', 'rqh']) {
      if (!sparams.has(key)) {
        u.searchParams.delete(key);
      }
    }
    return u.toString();
  } catch {
    return rawUrl;
  }
}

async function extractYouTubeViaChromeTab(videoId) {
  if (!videoId || !chrome.tabs || !chrome.webRequest) return null;

  let tempTabId = 0;
  let muxedUrl = '';
  let dashVideoMp4 = '';
  let dashVideoAny = '';
  let dashAudioMp4 = '';
  let dashAudioAny = '';
  let foundTitle = '';
  let foundDuration = 0;

  let targetTabId = 0;
  let listener = null;

  try {
    // Check if user already has a YouTube tab open for this videoId
    try {
      const existingTabs = await chrome.tabs.query({ url: ['*://*.youtube.com/*', '*://youtu.be/*'] });
      const match = existingTabs.find((t) => t.id && (t.url || '').includes(videoId));
      if (match && match.id) {
        targetTabId = match.id;
        const mainProbe = await probeTabMainWorld(targetTabId, 0, 0);
        if (mainProbe) {
          if (mainProbe.title) foundTitle = mainProbe.title;
          const directCand = mainProbe.videoUrl || mainProbe.audioUrl || '';
          if (directCand) {
            const directProbe = await probeDirectMediaUrl(directCand);
            if (directProbe.ok) {
              return {
                videoId,
                title: foundTitle || `YouTube_${videoId}`,
                durationSeconds: foundDuration || undefined,
                thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
                videoUrl: mainProbe.videoUrl || '',
                audioUrl: mainProbe.audioUrl || '',
                isDashSplit: Boolean(
                  !mainProbe.videoUrl ||
                    (mainProbe.videoUrl &&
                      mainProbe.audioUrl &&
                      !mainProbe.videoUrl.includes('itag=18') &&
                      !mainProbe.videoUrl.includes('itag=22')),
                ),
                canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
              };
            }
          }
        }
      }
    } catch {
      // ignore
    }

    listener = (details) => {
      if (!details || !details.url) return;
      if (targetTabId && details.tabId !== targetTabId) return;
      try {
        const u = new URL(details.url);
        if (u.searchParams.get('sabr') === '1' || u.searchParams.get('ump') === '1') return;
        const itag = u.searchParams.get('itag') || '';
        const mime = decodeURIComponent(u.searchParams.get('mime') || '').toLowerCase();
        if (mime.includes('application/')) return;
        const cleaned = cleanYouTubePlaybackUrl(details.url);
        if (itag === '18' || itag === '22' || itag === '37') {
          if (!muxedUrl) muxedUrl = cleaned;
        } else if (mime.startsWith('video/mp4')) {
          if (!dashVideoMp4) dashVideoMp4 = cleaned;
        } else if (mime.startsWith('video/')) {
          if (!dashVideoAny) dashVideoAny = cleaned;
        } else if (mime.startsWith('audio/mp4')) {
          if (!dashAudioMp4) dashAudioMp4 = cleaned;
        } else if (mime.startsWith('audio/')) {
          if (!dashAudioAny) dashAudioAny = cleaned;
        }
      } catch {
        // ignore
      }
    };

    chrome.webRequest.onBeforeRequest.addListener(listener, {
      urls: ['*://*.googlevideo.com/videoplayback*'],
    });

    if (!targetTabId) {
      const created = await chrome.tabs.create({
        url: `https://www.youtube.com/watch?v=${videoId}`,
        active: false,
      });
      if (!created || !created.id) return null;
      tempTabId = created.id;
      targetTabId = created.id;
      await chrome.tabs.update(tempTabId, { muted: true }).catch(() => {});
    }

    const startTime = Date.now();
    let nudged = false;
    while (Date.now() - startTime < 9500) {
      await new Promise((r) => setTimeout(r, 450));

      const hasVideo = Boolean(muxedUrl || dashVideoMp4 || dashVideoAny);
      const hasAudio = Boolean(muxedUrl || dashAudioMp4 || dashAudioAny);
      if (muxedUrl || (hasVideo && hasAudio && foundTitle)) {
        break;
      }

      try {
        const tabInfo = await chrome.tabs.get(targetTabId).catch(() => null);
        if (!tabInfo) break;
        if (tabInfo.status === 'complete' || (!nudged && Date.now() - startTime > 1800)) {
          nudged = true;
          const res = await chrome.scripting
            .executeScript({
              target: { tabId: targetTabId },
              world: 'MAIN',
              func: () => {
                try {
                  const v = document.querySelector('video');
                  if (v) {
                    v.muted = true;
                    if (v.paused) v.play().catch(() => {});
                  }
                  const mp = document.getElementById('movie_player');
                  const pr =
                    (mp && typeof mp.getPlayerResponse === 'function' && mp.getPlayerResponse()) ||
                    window.ytInitialPlayerResponse ||
                    null;
                  const vd = pr && pr.videoDetails;
                  const sdata = pr && pr.streamingData;
                  const formats = (sdata && Array.isArray(sdata.formats) ? sdata.formats : []).filter(
                    (f) => typeof f.url === 'string' && (f.mimeType || '').includes('video/mp4'),
                  );
                  return {
                    title: (vd && vd.title) || document.title.replace(/\s*-\s*YouTube$/i, '').trim(),
                    durationSeconds:
                      vd && vd.lengthSeconds ? parseInt(String(vd.lengthSeconds), 10) || 0 : 0,
                    muxedUrl: formats[0] ? formats[0].url : '',
                  };
                } catch {
                  return null;
                }
              },
            })
            .catch(() => null);
          const info = res && res[0] && res[0].result;
          if (info) {
            if (info.title && !foundTitle) foundTitle = info.title;
            if (info.durationSeconds && !foundDuration) foundDuration = info.durationSeconds;
            if (info.muxedUrl && !muxedUrl) muxedUrl = info.muxedUrl;
          }
        }
      } catch {
        // ignore
      }
    }

    const bestVid = muxedUrl || dashVideoMp4 || dashVideoAny || '';
    const bestAud = dashAudioMp4 || dashAudioAny || '';
    if (bestVid || bestAud) {
      return {
        videoId,
        title: foundTitle || `YouTube_${videoId}`,
        durationSeconds: foundDuration || undefined,
        thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        videoUrl: bestVid,
        audioUrl: bestAud,
        isDashSplit: !muxedUrl && Boolean(bestVid && bestAud),
        canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      };
    }
  } catch {
    // ignore
  } finally {
    if (listener && chrome.webRequest && chrome.webRequest.onBeforeRequest) {
      try {
        chrome.webRequest.onBeforeRequest.removeListener(listener);
      } catch {
        // ignore
      }
    }
    if (tempTabId) {
      chrome.tabs.remove(tempTabId).catch(() => {});
    }
  }
  return null;
}

async function extractYouTubeStreamInChrome(rawUrl) {
  const videoId = extractYouTubeVideoId(rawUrl);
  if (!videoId) return null;

  await ensureYouTubeHeaderRules();

  const clientConfigs = [
    {
      endpoint: 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false&__irujo=vr',
      headers: {
        'Content-Type': 'application/json',
        'X-YouTube-Client-Name': '28',
        'X-YouTube-Client-Version': '1.60.19',
      },
      context: {
        client: {
          clientName: 'ANDROID_VR',
          clientVersion: '1.60.19',
          androidSdkVersion: 32,
          osName: 'Android',
          osVersion: '12L',
        },
      },
    },
    {
      endpoint: 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false&__irujo=ios',
      headers: {
        'Content-Type': 'application/json',
        'X-YouTube-Client-Name': '5',
        'X-YouTube-Client-Version': '20.10.4',
      },
      context: {
        client: {
          clientName: 'IOS',
          clientVersion: '20.10.4',
          deviceMake: 'Apple',
          deviceModel: 'iPhone16,2',
          osName: 'iPhone',
          osVersion: '18.3.2.22D82',
        },
      },
    },
  ];

  let foundTitle = '';
  let foundDuration = 0;
  let fallbackAdaptiveVideo = '';
  let fallbackAudioUrl = '';

  for (const cfg of clientConfigs) {
    try {
      const res = await fetchWithTimeout(
        cfg.endpoint,
        {
          method: 'POST',
          credentials: 'omit',
          headers: cfg.headers,
          body: JSON.stringify({ videoId, context: cfg.context }),
        },
        5500,
      );
      if (!res.ok) continue;
      const data = await res.json();
      if (!foundTitle && data && data.videoDetails && data.videoDetails.title) {
        foundTitle = data.videoDetails.title;
      }
      if (!foundDuration && data && data.videoDetails && data.videoDetails.lengthSeconds) {
        foundDuration = parseInt(String(data.videoDetails.lengthSeconds), 10) || 0;
      }
      const sdata = data && data.streamingData;
      if (!sdata) continue;

      const title = (data.videoDetails && data.videoDetails.title) || foundTitle || `YouTube_${videoId}`;
      const muxedMp4 = (sdata.formats || [])
        .filter((f) => typeof f.url === 'string' && (f.mimeType || '').includes('video/mp4'))
        .sort((a, b) => (b.height || 0) - (a.height || 0));
      const audioStreams = (sdata.adaptiveFormats || [])
        .filter((f) => typeof f.url === 'string' && (f.mimeType || '').startsWith('audio/mp4'))
        .sort((a, b) => (b.bitrate || 0) - (a.bitrate || 0));
      const adaptiveVideoMp4 = (sdata.adaptiveFormats || [])
        .filter(
          (f) =>
            typeof f.url === 'string' &&
            (f.mimeType || '').startsWith('video/mp4') &&
            (f.height || 0) <= 1080,
        )
        .sort((a, b) => (b.height || 0) - (a.height || 0));

      if (!fallbackAudioUrl && audioStreams[0]) {
        fallbackAudioUrl = audioStreams[0].url;
      }
      if (!fallbackAdaptiveVideo && adaptiveVideoMp4[0]) {
        fallbackAdaptiveVideo = adaptiveVideoMp4[0].url;
      }

      if (muxedMp4.length > 0) {
        const probeVid = await probeDirectMediaUrl(muxedMp4[0].url);
        if (probeVid.ok) {
          return {
            videoId,
            title,
            durationSeconds: foundDuration || undefined,
            thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            videoUrl: muxedMp4[0].url,
            audioUrl: (audioStreams[0] && audioStreams[0].url) || fallbackAudioUrl || '',
            isDashSplit: false,
            canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
          };
        }
      }
    } catch {
      // try next client
    }
  }

  if (fallbackAdaptiveVideo && fallbackAudioUrl) {
    const probeVid = await probeDirectMediaUrl(fallbackAdaptiveVideo);
    if (probeVid.ok) {
      return {
        videoId,
        title: foundTitle || `YouTube_${videoId}`,
        durationSeconds: foundDuration || undefined,
        thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        videoUrl: fallbackAdaptiveVideo,
        audioUrl: fallbackAudioUrl,
        isDashSplit: true,
        canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      };
    }
  }

  // Fallback: real Chrome tab capture (works even for age-gated / login-gated / BotGuard videos!)
  const tabCaptured = await extractYouTubeViaChromeTab(videoId);
  if (tabCaptured && (tabCaptured.videoUrl || tabCaptured.audioUrl)) {
    const checkUrl = tabCaptured.videoUrl || tabCaptured.audioUrl;
    const probeCap = await probeDirectMediaUrl(checkUrl);
    if (probeCap.ok) {
      if (!tabCaptured.title && foundTitle) tabCaptured.title = foundTitle;
      if (!tabCaptured.durationSeconds && foundDuration) tabCaptured.durationSeconds = foundDuration;
      return tabCaptured;
    }
  }

  if (!foundTitle) {
    try {
      const oemb = await fetchWithTimeout(
        `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`,
        { credentials: 'omit' },
        5000,
      );
      if (oemb.ok) {
        const od = await oemb.json();
        if (od && od.title) foundTitle = od.title;
      }
    } catch {
      // ignore
    }
  }

  return foundTitle || fallbackAudioUrl
    ? {
        videoId,
        title: foundTitle || `YouTube_${videoId}`,
        durationSeconds: foundDuration || undefined,
        thumbnail: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
        videoUrl: '',
        audioUrl: fallbackAudioUrl || '',
        isDashSplit: false,
        canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      }
    : null;
}

async function resolveGenericWebUrl(rawUrl, expectedKind = '') {
  // Never scrape video platforms or AI Studio / Lovable / Irujo app pages as generic media pages
  if (
    isKnownVideoPlatformUrl(rawUrl) ||
    isEditorWrapperHostUrl(rawUrl) ||
    isIrujoAppUrl(rawUrl, '') ||
    (rawUrl || '').toLowerCase().includes('ai.google.dev/')
  ) {
    return null;
  }

  const expectVideoOrAudio = expectedKind === 'video' || expectedKind === 'audio';

  const probe = await probeDirectMediaUrl(rawUrl);
  if (probe.ok) {
    const ctype = probe.contentType || '';
    const kind = ctype.includes('pdf')
      ? 'pdf'
      : ctype.startsWith('video/')
        ? 'video'
        : ctype.startsWith('audio/')
          ? 'audio'
          : 'image';
    if (expectVideoOrAudio && kind === 'image') return null;
    return {
      postUrl: rawUrl,
      title: decodeURIComponent(new URL(rawUrl).pathname.split('/').pop() || '') || 'Archivo_Irujo',
      videoUrl: kind === 'video' ? rawUrl : '',
      audioUrl: kind === 'audio' ? rawUrl : '',
      imageUrl: kind === 'image' ? rawUrl : '',
      directFileUrl: rawUrl,
      kind,
    };
  }

  try {
    const res = await fetch(rawUrl, { credentials: 'include' });
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (!ctype.includes('text/html')) return null;

    const html = (await res.text()).slice(0, 1_200_000);
    const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = titleMatch ? titleMatch[1].trim().replace(/\s+/g, ' ') : 'Contenido_Web';

    const pickFirst = (re) => {
      re.lastIndex = 0;
      const m = re.exec(html);
      if (!m || !m[1]) return '';
      try {
        const resolved = new URL(decodeExtractedUrl(m[1]), rawUrl).toString();
        return isHtmlPageOrEmbedUrl(resolved) ? '' : resolved;
      } catch {
        return '';
      }
    };

    const videoUrl =
      pickFirst(/<meta[^>]+property=["']og:video(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i) ||
      pickFirst(/<(?:video|source)[^>]+src=["']([^"']+)["']/i) ||
      pickFirst(/(https?:\/\/[^\s"'<>\\]+\.(?:mp4|webm|m3u8)(?:\?[^\s"'<>\\]*)?)/i);
    const audioUrl =
      pickFirst(/<audio[^>]+src=["']([^"']+)["']/i) ||
      pickFirst(/(https?:\/\/[^\s"'<>\\]+\.(?:mp3|m4a)(?:\?[^\s"'<>\\]*)?)/i);
    const pdfUrl = expectVideoOrAudio ? '' : pickFirst(/href=["']([^"']+\.pdf(?:\?[^"']*)?)["']/i);
    const imageUrl = expectVideoOrAudio
      ? ''
      : pickFirst(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i);

    if (videoUrl || audioUrl || pdfUrl || imageUrl) {
      return {
        postUrl: rawUrl,
        title,
        videoUrl,
        audioUrl,
        directFileUrl: pdfUrl,
        imageUrl,
        kind: videoUrl ? 'video' : pdfUrl ? 'pdf' : audioUrl ? 'audio' : 'image',
      };
    }
  } catch {
    // ignore
  }
  return null;
}

// Unified resolver across ALL platforms (Instagram, Facebook, YouTube, generic sites, direct files)
async function resolveUniversalMedia({
  targetUrl = '',
  mediaUrl = '',
  kind = '',
  tabId = 0,
  clientX = 0,
  clientY = 0,
}) {
  let cleanPostUrl = normalizeTargetUrl(targetUrl || '');
  let fiberMedia = null;

  const isVideoPlatform = isKnownVideoPlatformUrl(cleanPostUrl);
  const forceVideoOrAudio = kind === 'video' || kind === 'audio' || isVideoPlatform;

  // On dynamic feeds (IG Home / IG Reels / FB Feed / YouTube), consult MAIN-world state to grab permalink + CDN URL
  if (
    tabId &&
    (isGenericFeedUrl(cleanPostUrl) ||
      !mediaUrl ||
      cleanPostUrl.includes('instagram.com') ||
      cleanPostUrl.includes('facebook.com') ||
      cleanPostUrl.includes('fb.watch') ||
      cleanPostUrl.includes('youtube.com'))
  ) {
    fiberMedia = await probeTabMainWorld(tabId, clientX, clientY);
    if (fiberMedia) {
      if (isGenericFeedUrl(cleanPostUrl)) {
        if (fiberMedia.shortcode) {
          const isReel = cleanPostUrl.includes('/reel') || Boolean(fiberMedia.videoUrl) || kind === 'video';
          cleanPostUrl = `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${fiberMedia.shortcode}/`;
        } else if (fiberMedia.mediaId && cleanPostUrl.includes('instagram.com')) {
          const stMatch = (targetUrl || '').match(/instagram\.com\/stories\/([A-Za-z0-9_.]+)/i);
          if (stMatch) {
            cleanPostUrl = `https://www.instagram.com/stories/${stMatch[1]}/${fiberMedia.mediaId}/`;
          }
        } else if (fiberMedia.mediaId && cleanPostUrl.includes('facebook.com')) {
          cleanPostUrl = `https://www.facebook.com/watch/?v=${fiberMedia.mediaId}`;
        }
      }
    }
  }

  let resolvedTitle = (fiberMedia && fiberMedia.title) || '';

  // 1. Validate direct mediaUrl from DOM if available and not a webpage/HTML
  if (mediaUrl && !isHtmlPageOrEmbedUrl(mediaUrl)) {
    const probe = await probeDirectMediaUrl(mediaUrl);
    if (probe.ok) {
      const ctype = (probe.contentType || '').toLowerCase();
      if (!(forceVideoOrAudio && ctype.startsWith('image/'))) {
        const detectedKind =
          kind || (ctype.startsWith('video/') ? 'video' : ctype.startsWith('audio/') ? 'audio' : 'image');
        return {
          postUrl: cleanPostUrl,
          mediaUrl,
          videoUrl: detectedKind === 'video' ? mediaUrl : '',
          imageUrl: detectedKind === 'image' ? mediaUrl : '',
          audioUrl: detectedKind === 'audio' ? mediaUrl : '',
          kind: detectedKind,
          title: resolvedTitle,
        };
      }
    }
  }

  // 2. Validate media found in MAIN world (YouTube movie_player or React Fiber for IG/FB)
  if (fiberMedia) {
    const candidate = forceVideoOrAudio
      ? fiberMedia.videoUrl || fiberMedia.audioUrl || ''
      : kind === 'image'
        ? fiberMedia.imageUrl || fiberMedia.videoUrl
        : fiberMedia.videoUrl || fiberMedia.imageUrl;
    if (candidate) {
      const probe = await probeDirectMediaUrl(candidate);
      if (probe.ok) {
        const ctype = (probe.contentType || '').toLowerCase();
        if (!(forceVideoOrAudio && ctype.startsWith('image/'))) {
          const isVid = Boolean(fiberMedia.videoUrl && candidate === fiberMedia.videoUrl);
          const isAud = Boolean(fiberMedia.audioUrl && candidate === fiberMedia.audioUrl);
          return {
            postUrl: cleanPostUrl,
            mediaUrl: candidate,
            videoUrl: isVid ? candidate : '',
            audioUrl: isAud ? candidate : fiberMedia.audioUrl || '',
            imageUrl: forceVideoOrAudio ? '' : isVid ? fiberMedia.imageUrl || '' : candidate,
            kind: isVid ? 'video' : isAud ? 'audio' : 'image',
            title: resolvedTitle,
          };
        }
      }
    }
  }

  // 3. Platform-specific authenticated resolvers using Chrome's logged-in cookies
  if (cleanPostUrl && cleanPostUrl.toLowerCase().includes('instagram.com')) {
    const igResolved = await resolveInstagramPost(cleanPostUrl);
    if (igResolved) {
      if (forceVideoOrAudio && !igResolved.videoUrl) {
        return {
          postUrl: igResolved.postUrl,
          mediaUrl: '',
          videoUrl: '',
          imageUrl: '',
          audioUrl: '',
          kind: 'video',
          title: igResolved.title || resolvedTitle,
        };
      }
      return {
        postUrl: igResolved.postUrl,
        mediaUrl:
          kind === 'image' && !forceVideoOrAudio
            ? igResolved.imageUrl || igResolved.videoUrl
            : igResolved.videoUrl || igResolved.imageUrl,
        videoUrl: igResolved.videoUrl,
        imageUrl: forceVideoOrAudio ? '' : igResolved.imageUrl,
        audioUrl: '',
        kind: forceVideoOrAudio ? 'video' : igResolved.kind,
        title: igResolved.title || resolvedTitle,
      };
    }
  }

  if (
    cleanPostUrl &&
    (cleanPostUrl.toLowerCase().includes('facebook.com') || cleanPostUrl.toLowerCase().includes('fb.watch'))
  ) {
    const fbResolved = await resolveFacebookPost(cleanPostUrl);
    if (fbResolved) {
      if (forceVideoOrAudio && !fbResolved.videoUrl) {
        return {
          postUrl: fbResolved.postUrl,
          mediaUrl: '',
          videoUrl: '',
          imageUrl: '',
          audioUrl: '',
          kind: 'video',
          title: fbResolved.title || resolvedTitle,
        };
      }
      return {
        postUrl: fbResolved.postUrl,
        mediaUrl: fbResolved.videoUrl || (forceVideoOrAudio ? '' : fbResolved.imageUrl),
        videoUrl: fbResolved.videoUrl,
        imageUrl: forceVideoOrAudio ? '' : fbResolved.imageUrl,
        audioUrl: '',
        kind: forceVideoOrAudio ? 'video' : fbResolved.kind,
        title: fbResolved.title || resolvedTitle,
      };
    }
  }

  if (cleanPostUrl && extractYouTubeVideoId(cleanPostUrl)) {
    const yt = await extractYouTubeStreamInChrome(cleanPostUrl);
    if (yt) {
      if (yt.title && !resolvedTitle) resolvedTitle = yt.title;
      if (yt.videoUrl || yt.audioUrl) {
        return {
          postUrl: yt.canonicalUrl,
          mediaUrl: yt.videoUrl || yt.audioUrl,
          videoUrl: yt.videoUrl,
          audioUrl: yt.audioUrl,
          imageUrl: yt.thumbnail || '',
          durationSeconds: yt.durationSeconds,
          isDashSplit: Boolean(yt.isDashSplit),
          kind: yt.videoUrl ? 'video' : 'audio',
          title: yt.title || resolvedTitle,
        };
      }
      return {
        postUrl: yt.canonicalUrl,
        mediaUrl: '',
        videoUrl: '',
        audioUrl: '',
        imageUrl: yt.thumbnail || '',
        durationSeconds: yt.durationSeconds,
        kind: kind || 'video',
        title: yt.title || resolvedTitle,
      };
    }
    return {
      postUrl: cleanPostUrl,
      mediaUrl: '',
      videoUrl: '',
      audioUrl: '',
      imageUrl: '',
      kind: kind || 'video',
      title: resolvedTitle,
    };
  }

  if (cleanPostUrl && /^https?:\/\//i.test(cleanPostUrl) && !isVideoPlatform) {
    const webResolved = await resolveGenericWebUrl(cleanPostUrl, forceVideoOrAudio ? (kind || 'video') : kind);
    if (webResolved) {
      const primary = forceVideoOrAudio
        ? webResolved.videoUrl || webResolved.audioUrl
        : webResolved.videoUrl || webResolved.directFileUrl || webResolved.audioUrl || webResolved.imageUrl;
      if (primary) {
        const probe = await probeDirectMediaUrl(primary);
        if (probe.ok) {
          const ctype = (probe.contentType || '').toLowerCase();
          if (!(forceVideoOrAudio && ctype.startsWith('image/'))) {
            return {
              postUrl: webResolved.postUrl,
              mediaUrl: primary,
              videoUrl: webResolved.videoUrl || '',
              audioUrl: webResolved.audioUrl || '',
              imageUrl: forceVideoOrAudio ? '' : webResolved.imageUrl || '',
              kind: forceVideoOrAudio ? (webResolved.videoUrl ? 'video' : 'audio') : webResolved.kind,
              title: webResolved.title || resolvedTitle,
            };
          }
        }
      }
    }
  }

  return {
    postUrl: cleanPostUrl,
    mediaUrl: '',
    videoUrl: '',
    audioUrl: '',
    imageUrl: '',
    kind: forceVideoOrAudio ? kind || 'video' : kind || '',
    title: resolvedTitle,
  };
}

async function tryFetchDirectAssetAsPayload(mediaUrl, pageUrl, kind, suggestedTitle) {
  if (
    !mediaUrl ||
    !/^https?:\/\//i.test(mediaUrl) ||
    mediaUrl.startsWith('blob:') ||
    isHtmlPageOrEmbedUrl(mediaUrl)
  ) {
    return null;
  }
  try {
    const isGoogleVideo = mediaUrl.toLowerCase().includes('googlevideo.com');
    const credOrder = isGoogleVideo ? ['omit', 'include'] : ['include', 'omit'];
    let res = null;
    for (const creds of credOrder) {
      try {
        const attempt = await fetchWithTimeout(mediaUrl, { credentials: creds }, 30000);
        if (attempt.ok) {
          res = attempt;
          break;
        }
      } catch {
        // try next
      }
    }
    if (!res || !res.ok) return null;
    const ctype = (res.headers.get('content-type') || '').toLowerCase();
    if (
      ctype.includes('text/html') ||
      ctype.includes('application/xhtml') ||
      ctype.includes('application/json') ||
      ctype.includes('text/plain')
    ) {
      return null;
    }

    const lenHeader = parseInt(res.headers.get('content-length') || '0', 10);
    if (lenHeader > 36 * 1024 * 1024) return null;

    const buffer = await res.arrayBuffer();
    if (buffer.byteLength === 0 || buffer.byteLength > 36 * 1024 * 1024) return null;

    const ext = guessExtFromMimeOrUrl(mediaUrl, ctype, kind);
    const cleanTitle = sanitizeFilenameBase(suggestedTitle, '');
    const prefix =
      ext === 'pdf'
        ? 'Irujo_Doc_'
        : ext === 'mp4' || ext === 'webm' || ext === 'mov'
          ? 'Irujo_Video_'
          : ext === 'mp3' || ext === 'm4a'
            ? 'Irujo_Audio_'
            : 'Irujo_Foto_';

    return {
      type: 'file',
      fileName: cleanTitle ? `${cleanTitle}.${ext}` : `${prefix}${Date.now()}.${ext}`,
      mimeType:
        ctype || (ext === 'pdf' ? 'application/pdf' : ext === 'mp4' ? 'video/mp4' : 'image/jpeg'),
      base64Data: arrayBufferToBase64(buffer),
      sourceUrl: pageUrl || mediaUrl,
      createdAt: Date.now(),
    };
  } catch {
    return null;
  }
}

function isSupportedBridgeTabUrl(url) {
  return Boolean(url && (/^https?:\/\//i.test(url) || url.toLowerCase().startsWith('file://')));
}

function isIrujoAppUrl(url, base) {
  if (!url) return false;
  const low = url.toLowerCase();
  if (low.startsWith('file://')) {
    return low.includes('irujo') && (low.includes('.html') || low.includes('.htm'));
  }
  if (!/^https?:\/\//i.test(url)) return false;
  try {
    const cleanBase = (base || '').replace(/\/+$/, '').toLowerCase();
    if (cleanBase && (low === cleanBase || low.startsWith(`${cleanBase}/`) || low.startsWith(`${cleanBase}?`))) {
      return true;
    }
    const u = new URL(url);
    const h = u.hostname.toLowerCase();
    if (
      h.endsWith('.run.app') &&
      (h.includes('ais-dev-') || h.includes('ais-pre-') || h.includes('qmisgfnfbg4vus3etetob6'))
    ) {
      return true;
    }
    if ((h.endsWith('.lovable.app') && h.includes('irujo')) || h.endsWith('.lovableproject.com')) {
      return true;
    }
    if (h.endsWith('.netlify.app') && h.includes('irujo')) {
      return true;
    }
    if ((h === 'localhost' || h === '127.0.0.1') && (u.port === '3000' || !cleanBase)) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

function isEditorWrapperHostUrl(url) {
  if (!url) return false;
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h === 'aistudio.google.com' || h === 'lovable.dev' || h.endsWith('.lovable.dev');
  } catch {
    return false;
  }
}

function isIrujoHostTabUrl(url, base) {
  if (isIrujoAppUrl(url, base)) return true;
  if (isEditorWrapperHostUrl(url)) return true;
  try {
    const h = new URL(url).hostname.toLowerCase();
    return h.endsWith('.lovable.app') || h.endsWith('.netlify.app');
  } catch {
    return false;
  }
}

async function rememberDesktopAppIfStandalone(tabId, windowId, tabUrl) {
  if (!tabUrl || !windowId) return;
  try {
    const win = await chrome.windows.get(windowId);
    if (win && win.type === 'app' && /^https?:\/\//i.test(tabUrl)) {
      const cleanOriginUrl = tabUrl.split('#')[0].split('?')[0].replace(/\/+$/, '');
      await chrome.storage.local.set({ irujoDesktopAppUrl: cleanOriginUrl });
    }
  } catch {
    // ignore
  }
}

async function ensureWorkspaceBridge(tabId, tabUrl, allFrames = false) {
  if (!tabId || !isSupportedBridgeTabUrl(tabUrl)) return null;
  try {
    const pong = await chrome.tabs.sendMessage(tabId, { type: 'IRUJO_BRIDGE_PING' }).catch(() => null);
    if (pong && pong.ok && pong.version === '1.9.2') {
      return pong;
    }
    const useAllFrames = Boolean(allFrames || isIrujoHostTabUrl(tabUrl, ''));
    await chrome.scripting.executeScript({
      target: { tabId, allFrames: useAllFrames },
      files: ['content.js'],
    });
    const afterPong = await chrome.tabs.sendMessage(tabId, { type: 'IRUJO_BRIDGE_PING' }).catch(() => null);
    return afterPong || null;
  } catch {
    // ignore protected pages or file:// without toggle
    return null;
  }
}

function ensureContextMenus() {
  return new Promise((resolve) => {
    try {
      chrome.contextMenus.removeAll(() => {
        chrome.contextMenus.create({
          id: 'irujo-save-media',
          title: 'Guardar foto o video con Irujo',
          contexts: ['page', 'image', 'video', 'audio', 'link'],
        });
        chrome.contextMenus.create({
          id: 'irujo-download-mp3',
          title: 'Descargar audio MP3 con Irujo',
          contexts: ['page', 'video', 'audio', 'link'],
        });
        chrome.contextMenus.create({
          id: 'irujo-copy-link',
          title: 'Copiar enlace original (IG / FB / YT / Web)',
          contexts: ['page', 'image', 'video', 'audio', 'link'],
        });
        chrome.contextMenus.create({
          id: 'irujo-open-workspace',
          title: 'Abrir y trabajar en Ventana Irujo (Maximizada)',
          contexts: ['page', 'image', 'video', 'audio', 'link'],
        });
        resolve();
      });
    } catch {
      resolve();
    }
  });
}

function clearContextMenus() {
  return new Promise((resolve) => {
    try {
      chrome.contextMenus.removeAll(() => resolve());
    } catch {
      resolve();
    }
  });
}

async function getAllKnownWorkspaceTabIds() {
  const sess = await readSessionState();
  const ids = new Set(activeWorkspaceTabs);
  if (Array.isArray(sess.irujoActiveTabIds)) {
    sess.irujoActiveTabIds.forEach((id) => {
      if (typeof id === 'number' && id > 0) ids.add(id);
    });
  }
  return ids;
}

async function recordWorkspaceTab(tabId, windowId) {
  if (tabId && tabId > 0) activeWorkspaceTabs.add(tabId);
  if (windowId && windowId > 0) workspaceWindowId = windowId;
  await writeSessionState();
}

async function activateIrujoBrowserIntegration() {
  return queueLifecycleTask(async () => {
    const base = await getServerUrl();
    const sess = await readSessionState();
    const alreadyActive = integrationActive && Boolean(sess.irujoIntegrationActive);

    if (!alreadyActive) {
      await ensureContextMenus();
    }

    let registered = [];
    try {
      registered = await chrome.scripting.getRegisteredContentScripts({ ids: [DYNAMIC_SCRIPT_ID] });
    } catch {
      registered = [];
    }

    if (!registered || registered.length === 0) {
      try {
        await chrome.scripting.unregisterContentScripts({ ids: [DYNAMIC_SCRIPT_ID] }).catch(() => {});
        await chrome.scripting.registerContentScripts([
          {
            id: DYNAMIC_SCRIPT_ID,
            matches: ['https://*/*', 'http://*/*'],
            excludeMatches: [
              'https://*.run.app/*',
              'https://*.lovable.app/*',
              'https://*.lovableproject.com/*',
              'https://*.netlify.app/*',
              'https://aistudio.google.com/*',
              'http://localhost/*',
              'http://127.0.0.1/*',
            ],
            js: ['content.js'],
            runAt: 'document_idle',
            persistAcrossSessions: false,
          },
        ]);
      } catch {
        // ignore
      }
    }

    // Only inject into Irujo host tabs + currently active visible tabs (never lag Chrome by flooding background tabs!)
    if (!alreadyActive || !registered || registered.length === 0) {
      try {
        const [activeTabs, allTabs] = await Promise.all([
          chrome.tabs.query({ active: true }),
          chrome.tabs.query({}),
        ]);
        const targetTabs = new Map();
        activeTabs.forEach((t) => {
          if (t.id && !t.discarded && t.url && /^https?:\/\//i.test(t.url)) {
            targetTabs.set(t.id, t);
          }
        });
        allTabs.forEach((t) => {
          if (t.id && !t.discarded && t.url && isIrujoHostTabUrl(t.url, base)) {
            targetTabs.set(t.id, t);
          }
        });
        await Promise.allSettled(
          Array.from(targetTabs.values()).map((t) =>
            ensureWorkspaceBridge(t.id, t.url, isIrujoHostTabUrl(t.url, base)),
          ),
        );
      } catch {
        // ignore
      }
    }

    integrationActive = true;
    await writeSessionState();
  });
}

async function deactivateIrujoBrowserIntegrationIfNoneOpen() {
  return queueLifecycleTask(async () => {
    const base = await getServerUrl();
    const knownIds = await getAllKnownWorkspaceTabIds();
    const allTabs = await chrome.tabs.query({});
    const liveTabIdSet = new Set(allTabs.map((t) => t.id).filter(Boolean));

    for (const oldId of Array.from(activeWorkspaceTabs)) {
      if (!liveTabIdSet.has(oldId)) activeWorkspaceTabs.delete(oldId);
    }

    let openIrujoTabs = allTabs.filter(
      (t) => t.id && (activeWorkspaceTabs.has(t.id) || knownIds.has(t.id) || isIrujoAppUrl(t.url, base)),
    );

    // Double-check host wrapper tabs (AI Studio / Lovable) before shutting down
    if (openIrujoTabs.length === 0) {
      const hostCandidates = allTabs.filter(
        (t) => t.id && !t.discarded && t.url && isIrujoHostTabUrl(t.url, base),
      );
      for (const t of hostCandidates) {
        const pong = await ensureWorkspaceBridge(t.id, t.url, true);
        if (pong && pong.isIrujoApp && t.id) {
          activeWorkspaceTabs.add(t.id);
          openIrujoTabs.push(t);
        }
      }
    }

    if (openIrujoTabs.length > 0) {
      openIrujoTabs.forEach((t) => {
        if (t.id) activeWorkspaceTabs.add(t.id);
      });
      if (!workspaceWindowId && openIrujoTabs[0].windowId) {
        workspaceWindowId = openIrujoTabs[0].windowId;
      }
      await writeSessionState();
      return;
    }

    workspaceWindowId = null;
    integrationActive = false;
    activeWorkspaceTabs.clear();
    await writeSessionState();

    await clearContextMenus();
    try {
      await chrome.scripting.unregisterContentScripts({ ids: [DYNAMIC_SCRIPT_ID] });
    } catch {
      // ignore
    }

    for (const t of allTabs) {
      if (!t.id || t.discarded || !t.url || !/^https?:\/\//i.test(t.url)) continue;
      chrome.tabs.sendMessage(t.id, { type: 'DEACTIVATE_IRUJO_PAGE' }).catch(() => {});
    }
  });
}

async function syncWorkspaceLifecycle() {
  const base = await getServerUrl();
  const knownIds = await getAllKnownWorkspaceTabIds();
  const allTabs = await chrome.tabs.query({});

  const candidateHostTabs = allTabs.filter(
    (t) => t.id && !t.discarded && t.url && isIrujoHostTabUrl(t.url, base),
  );
  for (const t of candidateHostTabs) {
    const pong = await ensureWorkspaceBridge(t.id, t.url, true);
    if (pong && pong.isIrujoApp && t.id) {
      activeWorkspaceTabs.add(t.id);
    }
  }

  const openIrujo = allTabs.filter(
    (t) => t.id && (activeWorkspaceTabs.has(t.id) || knownIds.has(t.id) || isIrujoAppUrl(t.url, base)),
  );
  if (openIrujo.length > 0) {
    for (const t of openIrujo) {
      if (t.id) activeWorkspaceTabs.add(t.id);
    }
    workspaceWindowId = openIrujo[0].windowId || workspaceWindowId;
    await writeSessionState();
    await activateIrujoBrowserIntegration();
  } else {
    await deactivateIrujoBrowserIntegrationIfNoneOpen();
  }
}

async function findOpenIrujoWorkspaceTab(baseUrl) {
  const knownIds = await getAllKnownWorkspaceTabIds();
  const sess = await readSessionState();
  const savedWinId = workspaceWindowId || sess.irujoWorkspaceWindowId || null;

  const allTabs = await chrome.tabs.query({}).catch(() => []);
  const winCache = new Map();
  try {
    const wins = await chrome.windows.getAll({
      populate: false,
      windowTypes: ['normal', 'popup', 'app'],
    });
    wins.forEach((w) => {
      if (w && w.id) winCache.set(w.id, w);
    });
  } catch {
    const wins = await chrome.windows.getAll({ populate: false }).catch(() => []);
    wins.forEach((w) => {
      if (w && w.id) winCache.set(w.id, w);
    });
  }

  let best = null;
  let bestScore = -1;
  for (const t of allTabs) {
    if (!t || !t.id) continue;
    // Never hijack the AI Studio or Lovable editor tab when opening Ventana Irujo or Desktop App!
    if (isEditorWrapperHostUrl(t.url)) continue;
    const titleLower = (t.title || '').toLowerCase();
    const matches =
      activeWorkspaceTabs.has(t.id) ||
      knownIds.has(t.id) ||
      isIrujoAppUrl(t.url, baseUrl) ||
      (titleLower.includes('irujo') && titleLower.includes('converter'));
    if (!matches) continue;

    let win = t.windowId ? winCache.get(t.windowId) : null;
    if (!win && t.windowId) {
      win = await chrome.windows.get(t.windowId).catch(() => null);
      if (win) winCache.set(t.windowId, win);
    }
    if (!win || !win.id) continue;

    let score = 10;
    if (win.type === 'app') score += 500; // Always prioritize installed Windows Desktop App / PWA window!
    if ((t.url || '').includes('extWindow=1')) score += 100;
    if (savedWinId && win.id === savedWinId) score += 50;
    if (t.active) score += 25;
    if (win.focused) score += 15;

    if (score > bestScore) {
      bestScore = score;
      best = { win, tab: t };
    }
  }
  return best;
}

// Lazily attach content bridge ONLY when user switches to a tab while Ventana Irujo / Desktop App is open
chrome.tabs.onActivated.addListener(async (activeInfo) => {
  try {
    const sess = await readSessionState();
    const isActiveNow = integrationActive || Boolean(sess.irujoIntegrationActive);
    if (!isActiveNow || !activeInfo || !activeInfo.tabId) return;
    const tab = await chrome.tabs.get(activeInfo.tabId).catch(() => null);
    if (tab && tab.id && isSupportedBridgeTabUrl(tab.url)) {
      await ensureWorkspaceBridge(tab.id, tab.url, isIrujoHostTabUrl(tab.url, ''));
    }
  } catch {
    // ignore
  }
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!tab || !isSupportedBridgeTabUrl(tab.url)) return;
  try {
    const base = await getServerUrl();
    const titleLow = (tab.title || '').toLowerCase();
    const isSelf =
      isIrujoAppUrl(tab.url, base) ||
      (titleLow.includes('irujo') && (titleLow.includes('converter') || titleLow.includes('legal tools')));

    if (changeInfo.status === 'complete') {
      if (isSelf) {
        await recordWorkspaceTab(tabId, tab.windowId);
        await rememberDesktopAppIfStandalone(tabId, tab.windowId, tab.url);
        const pong = await ensureWorkspaceBridge(tabId, tab.url, true);
        if (pong && pong.isIrujoApp) {
          await activateIrujoBrowserIntegration();
        } else if (isIrujoAppUrl(tab.url, base)) {
          await activateIrujoBrowserIntegration();
        }
      } else if (activeWorkspaceTabs.has(tabId)) {
        activeWorkspaceTabs.delete(tabId);
        await writeSessionState();
        await deactivateIrujoBrowserIntegrationIfNoneOpen();
      }
    } else if (changeInfo.url && activeWorkspaceTabs.has(tabId) && !isSelf) {
      activeWorkspaceTabs.delete(tabId);
      await writeSessionState();
      await deactivateIrujoBrowserIntegrationIfNoneOpen();
    }
  } catch {
    // ignore
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  if (activeWorkspaceTabs.has(tabId)) {
    activeWorkspaceTabs.delete(tabId);
    await writeSessionState();
    await deactivateIrujoBrowserIntegrationIfNoneOpen();
  }
});

function persistPendingWork(payload) {
  if (!payload) {
    pendingWorkspaceWork = null;
    chrome.storage.local.remove(['irujoPendingWork']).catch(() => {});
    return null;
  }
  const withId = payload.workId
    ? payload
    : { ...payload, workId: `w_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` };
  pendingWorkspaceWork = withId;
  const approxSize = withId.base64Data ? withId.base64Data.length : 1024;
  if (approxSize < 3 * 1024 * 1024) {
    chrome.storage.local.set({ irujoPendingWork: withId }).catch(() => {});
  } else {
    chrome.storage.local.remove(['irujoPendingWork']).catch(() => {});
  }
  return withId;
}

async function enforceMaximizedWindow(winId) {
  if (!winId) return;
  const delays = [60, 220, 500, 950];
  for (const ms of delays) {
    await new Promise((r) => setTimeout(r, ms));
    try {
      const win = await chrome.windows.get(winId);
      if (!win) return;
      if (win.state === 'minimized') {
        await chrome.windows.update(winId, { state: 'normal' }).catch(() => {});
      }
      if (!win.focused) {
        await chrome.windows.update(winId, { focused: true }).catch(() => {});
      }
      if (win.state !== 'maximized' && win.state !== 'fullscreen') {
        await chrome.windows.update(winId, { state: 'maximized' }).catch(() => {});
      }
      const check = await chrome.windows.get(winId).catch(() => null);
      if (check && check.state === 'maximized' && check.focused) return;
    } catch {
      return;
    }
  }
}

async function sendPayloadWithRetries(tabId, tabUrl, trackedPayload) {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (!pendingWorkspaceWork || pendingWorkspaceWork.workId !== trackedPayload.workId) {
      return true; // Already consumed by CONSUME_PENDING_WORK
    }
    await ensureWorkspaceBridge(tabId, tabUrl, true);
    try {
      const ack = await chrome.tabs.sendMessage(tabId, {
        type: 'DELIVER_PENDING_WORK',
        payload: trackedPayload,
      });
      if (ack && ack.delivered) {
        pendingWorkspaceWork = null;
        chrome.storage.local.remove(['irujoPendingWork']).catch(() => {});
        return true;
      }
    } catch {
      // Tab still loading; retry shortly
    }
    await new Promise((r) => setTimeout(r, 450));
  }
  return false;
}

async function deliverWorkToWorkspaceWindow(baseUrl, payload) {
  if (!payload) return;
  const trackedPayload = persistPendingWork(payload);
  const found = await findOpenIrujoWorkspaceTab(baseUrl);
  if (found && found.win && found.win.id && found.tab && found.tab.id) {
    workspaceWindowId = found.win.id;
    await recordWorkspaceTab(found.tab.id, found.win.id);
    await chrome.windows.update(found.win.id, { focused: true }).catch(() => {});
    await chrome.windows.update(found.win.id, { state: 'maximized' }).catch(() => {});
    await chrome.tabs.update(found.tab.id, { active: true }).catch(() => {});
    enforceMaximizedWindow(found.win.id);
    await sendPayloadWithRetries(found.tab.id, found.tab.url || baseUrl, trackedPayload);
  } else {
    await focusOrCreateWorkspaceWindow(baseUrl, trackedPayload);
  }
}

async function focusOrCreateWorkspaceWindow(baseUrl, payload) {
  const trackedPayload = payload ? persistPendingWork(payload) : null;

  const found = await findOpenIrujoWorkspaceTab(baseUrl);
  if (found && found.win && found.win.id && found.tab && found.tab.id) {
    workspaceWindowId = found.win.id;
    await recordWorkspaceTab(found.tab.id, found.win.id);
    if (found.win.state === 'minimized') {
      await chrome.windows.update(found.win.id, { state: 'normal' }).catch(() => {});
    }
    await chrome.windows.update(found.win.id, { focused: true }).catch(() => {});
    await chrome.windows.update(found.win.id, { state: 'maximized' }).catch(() => {});
    await chrome.tabs.update(found.tab.id, { active: true }).catch(() => {});
    enforceMaximizedWindow(found.win.id);
    activateIrujoBrowserIntegration();
    if (trackedPayload) {
      await sendPayloadWithRetries(found.tab.id, found.tab.url || baseUrl, trackedPayload);
    }
    return;
  }

  let created = null;
  try {
    created = await chrome.windows.create({
      url: `${baseUrl}/?extWindow=1`,
      type: 'normal',
      state: 'maximized',
    });
  } catch {
    created = await chrome.windows.create({
      url: `${baseUrl}/?extWindow=1`,
      type: 'normal',
      focused: true,
    });
  }
  if (created && created.id) {
    const createdTabId = created.tabs && created.tabs[0] ? created.tabs[0].id : 0;
    await recordWorkspaceTab(createdTabId, created.id);
    await chrome.windows.update(created.id, { focused: true }).catch(() => {});
    await chrome.windows.update(created.id, { state: 'maximized' }).catch(() => {});
    enforceMaximizedWindow(created.id);
    if (trackedPayload && createdTabId) {
      void sendPayloadWithRetries(createdTabId, `${baseUrl}/?extWindow=1`, trackedPayload);
    }
  }
  activateIrujoBrowserIntegration();
}

async function openInIrujoWorkspace({
  mediaUrl = '',
  pageUrl = '',
  postUrl = '',
  kind = '',
  autoFormat = '',
  tabId = 0,
  clientX = 0,
  clientY = 0,
  skipInitialFocus = false,
}) {
  const base = await getServerUrl();

  // Always open and maximize Ventana Irujo IMMEDIATELY so UI never stalls waiting on network extraction
  if (!skipInitialFocus) {
    await focusOrCreateWorkspaceWindow(base, null);
  }

  const isVideoContext =
    kind === 'video' || kind === 'audio' || isKnownVideoPlatformUrl(postUrl || pageUrl);

  let resolved = null;
  try {
    resolved = await resolveUniversalMedia({
      targetUrl: postUrl || pageUrl,
      mediaUrl,
      kind: isVideoContext ? kind || 'video' : kind,
      tabId,
      clientX,
      clientY,
    });
  } catch {
    resolved = null;
  }

  let payload = null;
  const candidateBinaryUrl = resolved
    ? kind === 'image' && !isVideoContext
      ? resolved.imageUrl || resolved.mediaUrl
      : isVideoContext
        ? resolved.videoUrl ||
          (resolved.kind === 'video' || resolved.kind === 'audio' ? resolved.mediaUrl : '') ||
          resolved.audioUrl
        : resolved.videoUrl || resolved.mediaUrl || resolved.imageUrl || resolved.audioUrl
    : '';

  // For videos/audio or large files, hand resolved_media straight to Desktop App / Ventana Irujo so it streams over the Wide Chunked Port Bridge
  if (resolved && (resolved.videoUrl || resolved.audioUrl) && isVideoContext) {
    const cleanUrl = (resolved && resolved.postUrl) || normalizeTargetUrl(postUrl || pageUrl || mediaUrl);
    const cookies = cleanUrl ? await exportCookiesForUrl(cleanUrl, pageUrl) : '';
    payload = {
      type: 'resolved_media',
      resolved,
      cookies,
      autoFormat: autoFormat || '',
      createdAt: Date.now(),
    };
  } else if (candidateBinaryUrl && !(resolved && resolved.isDashSplit)) {
    const preProbe = await probeDirectMediaUrl(candidateBinaryUrl);
    const knownHeavy = preProbe.ok && preProbe.contentLength > 20 * 1024 * 1024;
    if (knownHeavy) {
      const cleanUrl = (resolved && resolved.postUrl) || normalizeTargetUrl(postUrl || pageUrl || mediaUrl);
      const cookies = cleanUrl ? await exportCookiesForUrl(cleanUrl, pageUrl) : '';
      payload = {
        type: 'resolved_media',
        resolved: {
          ...(resolved || {}),
          postUrl: cleanUrl,
          videoUrl: (resolved && resolved.videoUrl) || candidateBinaryUrl,
          mediaUrl: candidateBinaryUrl,
        },
        cookies,
        autoFormat: autoFormat || '',
        createdAt: Date.now(),
      };
    } else {
      const fetched = await tryFetchDirectAssetAsPayload(
        candidateBinaryUrl,
        (resolved && resolved.postUrl) || postUrl || pageUrl,
        (resolved && resolved.kind) || kind,
        resolved && resolved.title,
      );
      if (fetched && !(isVideoContext && (fetched.mimeType || '').startsWith('image/'))) {
        payload = fetched;
      }
    }
  }

  if (!payload && resolved && (resolved.videoUrl || resolved.audioUrl)) {
    const cleanUrl = (resolved && resolved.postUrl) || normalizeTargetUrl(postUrl || pageUrl || mediaUrl);
    const cookies = cleanUrl ? await exportCookiesForUrl(cleanUrl, pageUrl) : '';
    payload = {
      type: 'resolved_media',
      resolved,
      cookies,
      autoFormat: autoFormat || '',
      createdAt: Date.now(),
    };
  }

  if (!payload) {
    const cleanUrl =
      (resolved && resolved.postUrl) || normalizeTargetUrl(postUrl || pageUrl || mediaUrl);
    if (cleanUrl && /^https?:\/\//i.test(cleanUrl)) {
      const cookies = await exportCookiesForUrl(cleanUrl, pageUrl);
      payload = {
        type: 'url',
        url: cleanUrl,
        cookies,
        autoFormat: autoFormat || '',
        createdAt: Date.now(),
      };
    }
  }

  if (payload) {
    await deliverWorkToWorkspaceWindow(base, payload);
  }
}

async function runUnifiedDownload({
  format = 'mp4',
  mediaUrl = '',
  postUrl = '',
  pageUrl = '',
  kind = '',
  tabId = 0,
  clientX = 0,
  clientY = 0,
}) {
  const isVideoOrAudioRequest =
    format === 'mp4' ||
    format === 'mp3' ||
    kind === 'video' ||
    kind === 'audio' ||
    isKnownVideoPlatformUrl(postUrl || pageUrl);

  const resolved = await resolveUniversalMedia({
    targetUrl: postUrl || pageUrl,
    mediaUrl,
    kind: isVideoOrAudioRequest ? (format === 'mp3' ? 'audio' : 'video') : kind,
    tabId,
    clientX,
    clientY,
  });

  if (format !== 'mp3') {
    const directUrl =
      format === 'original' && !isVideoOrAudioRequest
        ? resolved.imageUrl || resolved.mediaUrl
        : isVideoOrAudioRequest
          ? resolved.videoUrl || (resolved.kind === 'video' ? resolved.mediaUrl : '')
          : resolved.videoUrl || resolved.mediaUrl || resolved.imageUrl;

    if (directUrl) {
      const probe = await probeDirectMediaUrl(directUrl);
      const ctype = (probe.contentType || '').toLowerCase();
      if (probe.ok && !(isVideoOrAudioRequest && ctype.startsWith('image/'))) {
        const resolvedExt = guessExtFromMimeOrUrl(directUrl, ctype, resolved.kind || kind);
        const safeBase = sanitizeFilenameBase(
          resolved.title,
          resolvedExt === 'pdf'
            ? `Irujo_Doc_${Date.now()}`
            : resolvedExt === 'mp4'
              ? `Irujo_Video_${Date.now()}`
              : `Irujo_Foto_${Date.now()}`,
        );
        await chrome.downloads.download({
          url: directUrl,
          filename: `${safeBase}.${resolvedExt}`,
          saveAs: true,
        });
        return { ok: true, mode: 'direct', resolved };
      }
    }
  }

  // Fallback directly into maximized Ventana Irujo (no mini-popup windows!)
  await openInIrujoWorkspace({
    mediaUrl,
    postUrl: resolved.postUrl || normalizeTargetUrl(postUrl || pageUrl),
    pageUrl,
    kind: isVideoOrAudioRequest ? (format === 'mp3' ? 'audio' : 'video') : resolved.kind || kind,
    autoFormat: isVideoOrAudioRequest && format === 'original' ? 'mp4' : format,
    tabId,
    clientX,
    clientY,
  });
  return { ok: true, mode: 'workspace', resolved };
}

chrome.windows.onRemoved.addListener(async (winId) => {
  if (winId === workspaceWindowId) {
    workspaceWindowId = null;
    await writeSessionState();
  }
  await deactivateIrujoBrowserIntegrationIfNoneOpen();
});

async function probeTabOnDemand(tabId, info) {
  if (!tabId) return null;
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      args: [info.srcUrl || '', info.linkUrl || '', info.mediaType || ''],
      func: (srcUrl, linkUrl, mediaType) => {
        try {
          const canon = (rawUrl) => {
            if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) return '';
            try {
              const u = new URL(rawUrl, window.location.href);
              const h = u.hostname.toLowerCase();
              if (h.includes('youtube.com')) {
                if (u.pathname === '/watch' && u.searchParams.get('v')) {
                  return `https://www.youtube.com/watch?v=${u.searchParams.get('v')}`;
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
                if (st) return `https://www.instagram.com/stories/${st[1]}/${st[2]}/`;
              }
              return u.toString();
            } catch {
              return rawUrl;
            }
          };

          const scoreLink = (href, aEl) => {
            if (!href || !/^https?:\/\//i.test(href)) return 0;
            try {
              const u = new URL(href);
              const h = u.hostname.toLowerCase();
              const p = u.pathname;
              let s = 0;
              if (h.includes('instagram.com')) {
                if (/^\/(?:[A-Za-z0-9_.]+\/)?(?:p|reel|reels|tv)\/[A-Za-z0-9_-]+/i.test(p)) s = 100;
                else if (/^\/stories\/[A-Za-z0-9_.]+\/\d+/i.test(p)) s = 95;
              } else if (h.includes('facebook.com') || h === 'fb.watch') {
                if (/\/(?:reel|videos|posts|photo)\//i.test(p) || u.searchParams.has('v') || u.searchParams.has('fbid') || h === 'fb.watch') {
                  s = 100;
                }
              } else if (h.includes('youtube.com') || h === 'youtu.be') {
                if ((p === '/watch' && u.searchParams.has('v')) || /^\/(?:shorts|live)\/[A-Za-z0-9_-]+/.test(p) || h === 'youtu.be') {
                  s = 100;
                }
              } else if (h.includes('tiktok.com') && /\/@[^/]+\/(?:video|photo)\/\d+/i.test(p)) {
                s = 100;
              } else if ((h.includes('twitter.com') || h.includes('x.com')) && /\/status\/\d+/i.test(p)) {
                s = 100;
              }
              if (s > 0 && aEl && aEl.querySelector && aEl.querySelector('time')) s += 20;
              return s;
            } catch {
              return 0;
            }
          };

          const findContainerPost = (startEl) => {
            const locCanon = canon(window.location.href);
            if (scoreLink(locCanon, null) >= 80) return locCanon;
            let cur = startEl;
            let best = '';
            let bestScore = 0;
            for (let i = 0; i < 16 && cur; i += 1) {
              if (cur.querySelectorAll) {
                for (const a of cur.querySelectorAll('a[href]')) {
                  const s = scoreLink(a.href, a);
                  if (s > bestScore) {
                    bestScore = s;
                    best = a.href;
                  }
                }
                if (bestScore >= 100) return canon(best);
              }
              if (cur.tagName === 'ARTICLE' || (cur.getAttribute && cur.getAttribute('role') === 'article')) break;
              cur = cur.parentElement;
            }
            return best ? canon(best) : locCanon;
          };

          // Try to locate the exact DOM node matching right-clicked srcUrl or linkUrl
          let matchedEl = null;
          if (srcUrl) {
            const imgs = document.querySelectorAll('img');
            for (const im of imgs) {
              if (im.currentSrc === srcUrl || im.src === srcUrl) {
                matchedEl = im;
                break;
              }
            }
            if (!matchedEl) {
              for (const v of document.querySelectorAll('video')) {
                if (v.currentSrc === srcUrl || v.src === srcUrl) {
                  matchedEl = v;
                  break;
                }
              }
            }
          }
          if (!matchedEl && linkUrl) {
            for (const a of document.querySelectorAll('a[href]')) {
              if (a.href === linkUrl) {
                matchedEl = a;
                break;
              }
            }
          }

          // Detect if matched element is actually a video or inside a video player (never confuse poster/thumbnail with photo!)
          let detectedKind = mediaType || '';
          let detectedMediaUrl = srcUrl && !srcUrl.startsWith('blob:') ? srcUrl : '';
          let clientX = Math.round(window.innerWidth / 2);
          let clientY = Math.round(window.innerHeight / 2);

          const playerSel = '.html5-video-player, [data-testid="videoPlayer"], .video-js, .plyr, .jwplayer, ytd-player';
          const isImgThumb =
            matchedEl &&
            matchedEl.tagName === 'IMG' &&
            ((matchedEl.closest && Boolean(matchedEl.closest(playerSel))) ||
              ((srcUrl || '').toLowerCase().includes('ytimg.com/vi/') && (window.location.hostname.includes('youtube.com') || Boolean(document.querySelector('video')))));

          if (isImgThumb || (matchedEl && matchedEl.tagName === 'VIDEO')) {
            detectedKind = 'video';
            detectedMediaUrl = '';
          }

          if (!matchedEl) {
            let bestVid = null;
            let bestScore = 0;
            for (const v of document.querySelectorAll('video')) {
              const r = v.getBoundingClientRect();
              if (r.width < 140 || r.height < 100 || r.bottom < 0 || r.top > window.innerHeight) continue;
              const visW = Math.max(0, Math.min(r.right, window.innerWidth) - Math.max(r.left, 0));
              const visH = Math.max(0, Math.min(r.bottom, window.innerHeight) - Math.max(r.top, 0));
              const score = visW * visH * (!v.paused && !v.ended ? 3 : 1);
              if (score > bestScore) {
                bestScore = score;
                bestVid = v;
              }
            }
            if (bestVid) {
              matchedEl = bestVid;
              detectedKind = 'video';
              const directV = [bestVid.currentSrc, bestVid.src].find((u) => u && /^https?:\/\//i.test(u) && !u.startsWith('blob:'));
              detectedMediaUrl = directV || '';
            }
          }

          if (matchedEl && matchedEl.getBoundingClientRect) {
            const r = matchedEl.getBoundingClientRect();
            if (r.width > 0 && r.height > 0) {
              clientX = Math.round(r.left + r.width / 2);
              clientY = Math.round(r.top + r.height / 2);
            }
          }

          return {
            postUrl: findContainerPost(matchedEl || document.body),
            mediaUrl: detectedMediaUrl,
            kind: detectedKind,
            clientX,
            clientY,
          };
        } catch {
          return null;
        }
      },
    });
    return (results && results[0] && results[0].result) || null;
  } catch {
    return null;
  }
}

async function copyTextViaScripting(tabId, text) {
  if (!tabId || !text) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      args: [text],
      func: async (txt) => {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(txt);
            return;
          }
        } catch {
          // fallback below
        }
        try {
          const ta = document.createElement('textarea');
          ta.value = txt;
          ta.style.position = 'fixed';
          ta.style.opacity = '0';
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
        } catch {
          // ignore
        }
      },
    });
  } catch {
    // ignore
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  try {
    const res = await fetch(chrome.runtime.getURL('config.json'));
    const cfg = await res.json();
    if (cfg && cfg.serverUrl && /^https?:\/\//i.test(cfg.serverUrl)) {
      await chrome.storage.local.set({ irujoServerUrl: cfg.serverUrl });
    }
    await chrome.storage.local.set({ irujoLeftClickMenu: false });
  } catch {
    // ignore
  }
  await ensureYouTubeHeaderRules();
  await syncWorkspaceLifecycle();
});

chrome.runtime.onStartup.addListener(async () => {
  await ensureYouTubeHeaderRules();
  await syncWorkspaceLifecycle();
});

chrome.action.onClicked.addListener(async (tab) => {
  const base = await getServerUrl();
  const tabUrl = (tab && tab.url) || '';
  const isWebTab = Boolean(tab && tab.id && /^https?:\/\//i.test(tabUrl));
  const isSelfApp = !isWebTab || isIrujoAppUrl(tabUrl, base) || isEditorWrapperHostUrl(tabUrl);

  // Open & maximize Ventana Irujo IMMEDIATELY on toolbar click (never delay waiting for page probing or scripts!)
  await focusOrCreateWorkspaceWindow(base, null);

  if (isWebTab && !isSelfApp) {
    try {
      const onDemand = await probeTabOnDemand(tab.id, { pageUrl: tabUrl });
      await openInIrujoWorkspace({
        mediaUrl: (onDemand && onDemand.mediaUrl) || '',
        postUrl: (onDemand && onDemand.postUrl) || tabUrl,
        pageUrl: tabUrl,
        kind: (onDemand && onDemand.kind) || '',
        tabId: tab.id,
        clientX: (onDemand && onDemand.clientX) || 0,
        clientY: (onDemand && onDemand.clientY) || 0,
        skipInitialFocus: true,
      });
    } catch {
      // Ventana Irujo is already open
    }
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const base = await getServerUrl();
  const tabId = (tab && tab.id) || 0;

  // When user asks to open in Ventana Irujo, bring up the maximized window IMMEDIATELY before any probing/fetching
  let alreadyFocusedWorkspace = false;
  if (info.menuItemId === 'irujo-open-workspace') {
    alreadyFocusedWorkspace = true;
    await focusOrCreateWorkspaceWindow(base, null);
  }

  try {
    const ctxMatch = lastContextMedia.tabId === tabId ? lastContextMedia : null;
    const isCtxFresh = Boolean(ctxMatch && Date.now() - (ctxMatch.updatedAt || 0) < 15000);

    // Inspect active tab on-demand at right-click time if needed (zero refresh required!)
    const onDemand =
      !isCtxFresh && tabId && /^https?:\/\//i.test(info.pageUrl || (tab && tab.url) || '')
        ? await probeTabOnDemand(tabId, info)
        : null;

    const candidatePostUrl =
      (isCtxFresh && ctxMatch.postUrl) ||
      (onDemand && onDemand.postUrl) ||
      info.linkUrl ||
      info.pageUrl ||
      (tab && tab.url) ||
      '';
    const isVideoPage = isKnownVideoPlatformUrl(candidatePostUrl);

    // Content script / on-demand <video> detection beats Chrome's native thumbnail <img> hit on paused/overlay video players
    const kind =
      (isCtxFresh && ctxMatch.kind === 'video') ||
      (onDemand && onDemand.kind === 'video') ||
      isVideoPage
        ? 'video'
        : info.mediaType || (isCtxFresh && ctxMatch.kind) || (onDemand && onDemand.kind) || '';

    const directSrc =
      kind === 'image' && info.mediaType === 'image' && info.srcUrl
        ? info.srcUrl
        : isCtxFresh && ctxMatch.mediaUrl
          ? ctxMatch.mediaUrl
          : onDemand && onDemand.mediaUrl
            ? onDemand.mediaUrl
            : kind === 'video' && info.mediaType === 'image'
              ? ''
              : info.srcUrl || '';

    const clientX = (isCtxFresh && ctxMatch.clientX) || (onDemand && onDemand.clientX) || 0;
    const clientY = (isCtxFresh && ctxMatch.clientY) || (onDemand && onDemand.clientY) || 0;

    if (info.menuItemId === 'irujo-copy-link') {
      const resolved = await resolveUniversalMedia({
        targetUrl: candidatePostUrl,
        mediaUrl: directSrc,
        kind,
        tabId,
        clientX,
        clientY,
      });
      const bestLink = resolved.postUrl || candidatePostUrl;
      if (bestLink && tabId) {
        await copyTextViaScripting(tabId, bestLink);
      }
      return;
    }

    if (info.menuItemId === 'irujo-open-workspace') {
      await openInIrujoWorkspace({
        mediaUrl: directSrc,
        postUrl: candidatePostUrl,
        pageUrl: info.pageUrl || (tab && tab.url) || '',
        kind,
        tabId,
        clientX,
        clientY,
        skipInitialFocus: alreadyFocusedWorkspace,
      });
      return;
    }

    if (info.menuItemId === 'irujo-download-mp3') {
      await runUnifiedDownload({
        format: 'mp3',
        mediaUrl: directSrc,
        postUrl: candidatePostUrl,
        pageUrl: info.pageUrl || (tab && tab.url) || '',
        kind: 'video',
        tabId,
        clientX,
        clientY,
      });
      return;
    }

    if (info.menuItemId === 'irujo-save-media') {
      await runUnifiedDownload({
        format: kind === 'image' ? 'original' : 'mp4',
        mediaUrl: directSrc,
        postUrl: candidatePostUrl,
        pageUrl: info.pageUrl || (tab && tab.url) || '',
        kind,
        tabId,
        clientX,
        clientY,
      });
    }
  } catch {
    if (info.menuItemId === 'irujo-open-workspace') {
      const fallbackUrl = info.linkUrl || info.pageUrl || (tab && tab.url) || '';
      if (fallbackUrl && /^https?:\/\//i.test(fallbackUrl)) {
        const cookies = await exportCookiesForUrl(fallbackUrl, fallbackUrl);
        await deliverWorkToWorkspaceWindow(base, {
          type: 'url',
          url: normalizeTargetUrl(fallbackUrl),
          cookies,
          autoFormat: '',
          createdAt: Date.now(),
        });
      }
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg) return false;
  const senderTabId = (sender.tab && sender.tab.id) || 0;

  if (msg.type === 'SET_CONTEXT_MEDIA') {
    lastContextMedia = {
      postUrl: msg.postUrl || msg.pageUrl || '',
      pageUrl: msg.pageUrl || '',
      mediaUrl: msg.mediaUrl || '',
      kind: msg.kind || '',
      tabId: senderTabId,
      clientX: msg.clientX || 0,
      clientY: msg.clientY || 0,
      updatedAt: Date.now(),
    };
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === 'GET_ACTIVE_CONTEXT') {
    const isFresh =
      lastContextMedia.tabId === msg.tabId && Date.now() - lastContextMedia.updatedAt < 25000;
    sendResponse({ context: isFresh ? lastContextMedia : null });
    return false;
  }

  if (msg.type === 'IRUJO_WORKSPACE_OPENED') {
    (async () => {
      if (sender.tab && sender.tab.id) {
        await recordWorkspaceTab(sender.tab.id, sender.tab.windowId);
        await rememberDesktopAppIfStandalone(sender.tab.id, sender.tab.windowId, sender.tab.url || msg.url);
      }
      await activateIrujoBrowserIntegration();
      sendResponse({ ok: true });
    })().catch(() => sendResponse({ ok: false }));
    return true;
  }

  if (msg.type === 'LIST_CHROME_MEDIA_TABS') {
    (async () => {
      const allTabs = await chrome.tabs.query({}).catch(() => []);
      const mediaTabs = allTabs
        .filter((t) => t && t.id && t.url && isKnownVideoPlatformUrl(t.url))
        .map((t) => ({
          tabId: t.id,
          title: t.title || 'Video en Chrome',
          url: normalizeTargetUrl(t.url) || t.url,
          active: Boolean(t.active),
        }))
        .slice(0, 12);
      sendResponse({ tabs: mediaTabs });
    })().catch(() => sendResponse({ tabs: [] }));
    return true;
  }

  if (msg.type === 'CONSUME_PENDING_WORK') {
    (async () => {
      if (sender.tab && sender.tab.id) {
        await recordWorkspaceTab(sender.tab.id, sender.tab.windowId);
        await rememberDesktopAppIfStandalone(sender.tab.id, sender.tab.windowId, sender.tab.url);
        await activateIrujoBrowserIntegration();
      }
      if (sender.tab && isEditorWrapperHostUrl(sender.tab.url)) {
        sendResponse({ payload: null });
        return;
      }
      if (pendingWorkspaceWork && Date.now() - (pendingWorkspaceWork.createdAt || 0) < 120000) {
        const out = pendingWorkspaceWork;
        pendingWorkspaceWork = null;
        chrome.storage.local.remove(['irujoPendingWork']).catch(() => {});
        sendResponse({ payload: out });
        return;
      }
      const stored = await chrome.storage.local.get(['irujoPendingWork']);
      const pending = stored.irujoPendingWork;
      if (pending && Date.now() - (pending.createdAt || 0) < 120000) {
        await chrome.storage.local.remove(['irujoPendingWork']);
        sendResponse({ payload: pending });
      } else {
        sendResponse({ payload: null });
      }
    })();
    return true;
  }

  if (msg.type === 'UNIFIED_MEDIA_ACTION') {
    if (msg.action === 'workspace') {
      openInIrujoWorkspace({
        mediaUrl: msg.mediaUrl || '',
        postUrl: msg.postUrl || '',
        pageUrl: msg.pageUrl || '',
        kind: msg.kind || '',
        tabId: senderTabId,
        clientX: msg.clientX || 0,
        clientY: msg.clientY || 0,
      })
        .then(() => sendResponse({ ok: true }))
        .catch((err) => sendResponse({ ok: false, error: String(err) }));
      return true;
    }

    runUnifiedDownload({
      format: msg.format || 'mp4',
      mediaUrl: msg.mediaUrl || '',
      postUrl: msg.postUrl || '',
      pageUrl: msg.pageUrl || '',
      kind: msg.kind || '',
      tabId: senderTabId,
      clientX: msg.clientX || 0,
      clientY: msg.clientY || 0,
    })
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'RESOLVE_MEDIA_URL') {
    (async () => {
      const targetUrl = msg.url || '';
      let tabId = msg.tabId || 0;
      if (!tabId) {
        const ytId = extractYouTubeVideoId(targetUrl);
        if (ytId) {
          try {
            const tabs = await chrome.tabs.query({ url: ['*://*.youtube.com/*', '*://youtu.be/*'] });
            const match = tabs.find((t) => t.id && (t.url || '').includes(ytId));
            if (match && match.id) tabId = match.id;
          } catch {
            // ignore
          }
        } else if (/instagram\.com|facebook\.com|fb\.watch/i.test(targetUrl)) {
          try {
            const normTarget = normalizeTargetUrl(targetUrl).toLowerCase();
            const igInfo = extractInstagramTarget(targetUrl);
            const tabs = await chrome.tabs.query({
              url: ['*://*.instagram.com/*', '*://*.facebook.com/*', '*://fb.watch/*'],
            });
            const match = tabs.find((t) => {
              if (!t.id || !t.url) return false;
              const tabNorm = normalizeTargetUrl(t.url).toLowerCase();
              if (tabNorm === normTarget) return true;
              if (igInfo && igInfo.shortcode && t.url.includes(igInfo.shortcode)) return true;
              return false;
            });
            if (match && match.id) tabId = match.id;
          } catch {
            // ignore
          }
        }
      }
      const resolved = await resolveUniversalMedia({
        targetUrl,
        mediaUrl: msg.mediaUrl || '',
        kind: msg.kind || '',
        tabId,
        clientX: msg.clientX || 0,
        clientY: msg.clientY || 0,
      });
      sendResponse({ resolved });
    })().catch((err) => sendResponse({ resolved: null, error: String(err) }));
    return true;
  }

  if (msg.type === 'SAFE_DOWNLOAD_URL' && msg.url) {
    (async () => {
      const probe = await probeDirectMediaUrl(msg.url);
      if (!probe.ok) {
        sendResponse({ ok: false, reason: probe.reason || 'not-media' });
        return;
      }
      const ext = guessExtFromMimeOrUrl(msg.url, probe.contentType, msg.kind);
      const base = sanitizeFilenameBase(msg.title, `Irujo_${ext.toUpperCase()}_${Date.now()}`);
      await chrome.downloads.download({
        url: msg.url,
        filename: `${base}.${ext}`,
        saveAs: true,
      });
      sendResponse({ ok: true, fileName: `${base}.${ext}` });
    })().catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'FETCH_MEDIA_BLOB_FOR_APP' && msg.url) {
    (async () => {
      const payload = await tryFetchDirectAssetAsPayload(
        msg.url,
        msg.pageUrl || msg.url,
        msg.kind || '',
        msg.title || '',
      );
      if (payload) {
        sendResponse({ ok: true, payload });
      } else {
        sendResponse({ ok: false, error: 'El archivo requiere transferencia por puente ancho o descarga directa.' });
      }
    })().catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'OPEN_IRUJO_WORKSPACE') {
    openInIrujoWorkspace({
      mediaUrl: msg.mediaUrl || '',
      postUrl: msg.postUrl || msg.pageUrl || '',
      pageUrl: msg.pageUrl || '',
      kind: msg.kind || '',
      autoFormat: msg.autoFormat || '',
      tabId: msg.tabId || senderTabId,
      clientX: msg.clientX || 0,
      clientY: msg.clientY || 0,
    })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'OPEN_IRUJO_CAPTURE' && msg.url) {
    openInIrujoWorkspace({ pageUrl: msg.url, tabId: senderTabId })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.type === 'GET_COOKIES_FOR_URL' && msg.url) {
    exportCookiesForUrl(normalizeTargetUrl(msg.url))
      .then((cookies) => sendResponse({ cookies }))
      .catch(() => sendResponse({ cookies: '' }));
    return true;
  }

  if (msg.type === 'DIRECT_CHROME_EXTRACT_AND_FETCH' && msg.url) {
    (async () => {
      const targetUrl = normalizeTargetUrl(msg.url);
      const isVideoTarget = isKnownVideoPlatformUrl(targetUrl);
      let tabId = 0;
      const ytId = extractYouTubeVideoId(targetUrl);
      if (ytId) {
        try {
          const tabs = await chrome.tabs.query({ url: ['*://*.youtube.com/*', '*://youtu.be/*'] });
          const match = tabs.find((t) => t.id && (t.url || '').includes(ytId));
          if (match && match.id) tabId = match.id;
        } catch {
          // ignore
        }
      }
      const resolved = await resolveUniversalMedia({
        targetUrl,
        kind: isVideoTarget ? 'video' : '',
        tabId,
      });
      const candidate = isVideoTarget
        ? resolved.videoUrl ||
          resolved.audioUrl ||
          (resolved.kind === 'video' || resolved.kind === 'audio' ? resolved.mediaUrl : '')
        : resolved.videoUrl || resolved.mediaUrl || resolved.imageUrl || resolved.audioUrl;
      if (!candidate) {
        sendResponse({ payload: null, error: 'No se encontró un archivo directo compatible.' });
        return;
      }
      const payload = await tryFetchDirectAssetAsPayload(
        candidate,
        resolved.postUrl || targetUrl,
        resolved.kind,
        resolved.title,
      );
      if (payload && !(isVideoTarget && (payload.mimeType || '').startsWith('image/'))) {
        sendResponse({ payload, mediaUrl: candidate, kind: resolved.kind });
        return;
      }

      const probe = await probeDirectMediaUrl(candidate);
      const ctype = (probe.contentType || '').toLowerCase();
      if (probe.ok && !(isVideoTarget && ctype.startsWith('image/'))) {
        const ext = guessExtFromMimeOrUrl(candidate, ctype, resolved.kind || (isVideoTarget ? 'video' : ''));
        const safeBase = sanitizeFilenameBase(resolved.title, `Irujo_Video_${Date.now()}`);
        const fileName = `${safeBase}.${ext}`;
        await chrome.downloads.download({
          url: candidate,
          filename: fileName,
          saveAs: true,
        });
        sendResponse({ payload: null, downloadStarted: true, fileName });
        return;
      }

      sendResponse({
        payload: null,
        error: 'El video requiere descarga completa en servidor o es muy grande para carga directa.',
      });
    })().catch((err) => sendResponse({ payload: null, error: String(err) }));
    return true;
  }

  return false;
});

const WIDE_CHUNK_BYTES = 3 * 1024 * 1024;
const WIDE_MAX_BYTES = 550 * 1024 * 1024;

function concatUint8List(chunks, totalLength) {
  const out = new Uint8Array(totalLength);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

async function streamUrlOverWidePort(port, { transferId, url, pageUrl, kind, title, getIsDisconnected }) {
  if (!url || !/^https?:\/\//i.test(url) || url.startsWith('blob:') || isHtmlPageOrEmbedUrl(url)) {
    port.postMessage({ type: 'WIDE_ERROR', transferId, error: 'URL multimedia no válida para puente ancho.' });
    return;
  }

  const isGoogleVideo = url.toLowerCase().includes('googlevideo.com');
  const credOrder = isGoogleVideo ? ['omit', 'include'] : ['include', 'omit'];
  let res = null;
  let activeCtrl = null;

  for (const creds of credOrder) {
    if (getIsDisconnected()) return;
    const ctrl = new AbortController();
    const headerTimer = setTimeout(() => ctrl.abort(), 20000);
    try {
      const attempt = await fetch(url, { method: 'GET', credentials: creds, signal: ctrl.signal });
      clearTimeout(headerTimer);
      if (attempt.ok) {
        res = attempt;
        activeCtrl = ctrl;
        break;
      }
      try {
        await attempt.body?.cancel();
      } catch {
        // ignore
      }
    } catch {
      clearTimeout(headerTimer);
    }
  }

  if (!res || !res.ok || !activeCtrl) {
    port.postMessage({
      type: 'WIDE_ERROR',
      transferId,
      error: 'No se pudo iniciar la lectura directa del video en Chrome.',
    });
    return;
  }

  const ctype = (res.headers.get('content-type') || '').toLowerCase();
  if (
    ctype.includes('text/html') ||
    ctype.includes('application/xhtml') ||
    ctype.includes('application/json') ||
    ctype.includes('text/plain')
  ) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    port.postMessage({ type: 'WIDE_ERROR', transferId, error: 'El servidor devolvió una página web en lugar de video.' });
    return;
  }

  const ext = guessExtFromMimeOrUrl(url, ctype, kind);
  const cleanTitle = sanitizeFilenameBase(title, '');
  const prefix =
    ext === 'pdf'
      ? 'Irujo_Doc_'
      : ext === 'mp4' || ext === 'webm' || ext === 'mov'
        ? 'Irujo_Video_'
        : ext === 'mp3' || ext === 'm4a'
          ? 'Irujo_Audio_'
          : 'Irujo_Foto_';
  const fileName = cleanTitle ? `${cleanTitle}.${ext}` : `${prefix}${Date.now()}.${ext}`;
  const mimeType =
    ctype || (ext === 'pdf' ? 'application/pdf' : ext === 'mp4' ? 'video/mp4' : 'application/octet-stream');

  const totalBytes = parseInt(res.headers.get('content-length') || '0', 10) || 0;
  if (totalBytes > WIDE_MAX_BYTES) {
    try {
      await res.body?.cancel();
    } catch {
      // ignore
    }
    port.postMessage({
      type: 'WIDE_TOO_LARGE',
      transferId,
      contentLength: totalBytes,
      fileName,
      url,
    });
    return;
  }

  try {
    port.postMessage({ type: 'WIDE_START', transferId, fileName, mimeType, totalBytes });
  } catch {
    activeCtrl.abort();
    return;
  }

  let chunkIndex = 0;
  let receivedBytes = 0;

  const emitRawSlice = (u8Slice) => {
    if (getIsDisconnected()) return false;
    const copyBuf = u8Slice.buffer.slice(u8Slice.byteOffset, u8Slice.byteOffset + u8Slice.byteLength);
    port.postMessage({
      type: 'WIDE_CHUNK',
      transferId,
      index: chunkIndex,
      base64Data: arrayBufferToBase64(copyBuf),
      loadedBytes: receivedBytes,
      totalBytes,
    });
    chunkIndex += 1;
    return true;
  };

  try {
    if (res.body && res.body.getReader) {
      const reader = res.body.getReader();
      let pendingChunks = [];
      let pendingLen = 0;

      while (true) {
        if (getIsDisconnected()) {
          await reader.cancel().catch(() => {});
          return;
        }
        const readTimer = setTimeout(() => activeCtrl.abort(), 32000);
        let readResult;
        try {
          readResult = await reader.read();
        } finally {
          clearTimeout(readTimer);
        }
        if (readResult.done) break;
        const val = readResult.value;
        if (!val || val.byteLength === 0) continue;

        receivedBytes += val.byteLength;
        if (receivedBytes > WIDE_MAX_BYTES) {
          await reader.cancel().catch(() => {});
          port.postMessage({
            type: 'WIDE_TOO_LARGE',
            transferId,
            contentLength: receivedBytes,
            fileName,
            url,
          });
          return;
        }

        pendingChunks.push(val);
        pendingLen += val.byteLength;

        if (pendingLen >= WIDE_CHUNK_BYTES) {
          const merged = concatUint8List(pendingChunks, pendingLen);
          let offset = 0;
          while (merged.byteLength - offset >= WIDE_CHUNK_BYTES) {
            const slice = merged.subarray(offset, offset + WIDE_CHUNK_BYTES);
            if (!emitRawSlice(slice)) return;
            offset += WIDE_CHUNK_BYTES;
          }
          const remaining = merged.subarray(offset);
          pendingChunks = remaining.byteLength > 0 ? [remaining] : [];
          pendingLen = remaining.byteLength;
        }
      }

      if (pendingLen > 0) {
        const tail = concatUint8List(pendingChunks, pendingLen);
        if (!emitRawSlice(tail)) return;
      }
    } else {
      const fullBuf = await res.arrayBuffer();
      receivedBytes = fullBuf.byteLength;
      if (receivedBytes > WIDE_MAX_BYTES) {
        port.postMessage({
          type: 'WIDE_TOO_LARGE',
          transferId,
          contentLength: receivedBytes,
          fileName,
          url,
        });
        return;
      }
      const all = new Uint8Array(fullBuf);
      for (let off = 0; off < all.byteLength; off += WIDE_CHUNK_BYTES) {
        const slice = all.subarray(off, Math.min(off + WIDE_CHUNK_BYTES, all.byteLength));
        if (!emitRawSlice(slice)) return;
      }
    }

    if (!getIsDisconnected()) {
      port.postMessage({
        type: 'WIDE_DONE',
        transferId,
        fileName,
        mimeType,
        loadedBytes: receivedBytes,
        totalBytes: totalBytes || receivedBytes,
      });
    }
  } catch (err) {
    if (!getIsDisconnected()) {
      try {
        port.postMessage({
          type: 'WIDE_ERROR',
          transferId,
          error: (err && err.message) || 'Se interrumpió la transmisión por el puente ancho.',
        });
      } catch {
        // ignore
      }
    }
  }
}

chrome.runtime.onConnect.addListener((port) => {
  if (!port || port.name !== 'irujo-wide-bridge') return;
  let disconnected = false;
  port.onDisconnect.addListener(() => {
    disconnected = true;
  });

  port.onMessage.addListener(async (msg) => {
    if (!msg || !msg.type || !msg.transferId || disconnected) return;
    if (msg.type === 'WIDE_FETCH_MEDIA' && msg.url) {
      await streamUrlOverWidePort(port, {
        transferId: msg.transferId,
        url: msg.url,
        pageUrl: msg.pageUrl || msg.url,
        kind: msg.kind || '',
        title: msg.title || '',
        getIsDisconnected: () => disconnected,
      });
      return;
    }

    if (msg.type === 'WIDE_EXTRACT_SOCIAL' && msg.url) {
      try {
        const targetUrl = normalizeTargetUrl(msg.url);
        const isVideoTarget = isKnownVideoPlatformUrl(targetUrl);
        let tabId = 0;
        const ytId = extractYouTubeVideoId(targetUrl);
        if (ytId) {
          const tabs = await chrome.tabs.query({ url: ['*://*.youtube.com/*', '*://youtu.be/*'] }).catch(() => []);
          const match = tabs.find((t) => t.id && (t.url || '').includes(ytId));
          if (match && match.id) tabId = match.id;
        }
        const resolved = await resolveUniversalMedia({
          targetUrl,
          kind: isVideoTarget ? 'video' : '',
          tabId,
        });
        const candidate = isVideoTarget
          ? resolved.videoUrl ||
            resolved.audioUrl ||
            (resolved.kind === 'video' || resolved.kind === 'audio' ? resolved.mediaUrl : '')
          : resolved.videoUrl || resolved.mediaUrl || resolved.imageUrl || resolved.audioUrl;
        if (!candidate) {
          if (!disconnected) {
            port.postMessage({
              type: 'WIDE_ERROR',
              transferId: msg.transferId,
              error: 'No se encontró un archivo multimedia directo compatible.',
            });
          }
          return;
        }
        await streamUrlOverWidePort(port, {
          transferId: msg.transferId,
          url: candidate,
          pageUrl: resolved.postUrl || targetUrl,
          kind: resolved.kind || (isVideoTarget ? 'video' : ''),
          title: resolved.title || '',
          getIsDisconnected: () => disconnected,
        });
      } catch (err) {
        if (!disconnected) {
          port.postMessage({
            type: 'WIDE_ERROR',
            transferId: msg.transferId,
            error: String(err || 'Error extrayendo el video por puente ancho.'),
          });
        }
      }
    }
  });
});
