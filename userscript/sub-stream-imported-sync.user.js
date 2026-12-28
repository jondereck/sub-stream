// ==UserScript==
// @name         Sub Stream — Imported Subtitle Sync
// @namespace    jondereck.sub-stream
// @version      2.9.1
// @description  Unified HTML5 video takeover player for YouTube & streaming sites: 3-tier video/subtitle downloader (Direct MP4, HLS .m3u8, YouTube evdfrance/Cobalt, .srt export), fixed mobile scrubbing, pinch/UI zoom, non-YouTube Watch History + GitHub Gist sync, Statistics, priority F & Spacebar shortcuts.
// @author       Jon
// @icon         data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%2064%2064%22%3E%3Crect%20width%3D%2264%22%20height%3D%2264%22%20rx%3D%2216%22%20fill%3D%22%23071412%22%2F%3E%3Cpath%20d%3D%22M23%2018v28l24-14z%22%20fill%3D%22%2335df86%22%2F%3E%3Crect%20x%3D%2216%22%20y%3D%2250%22%20width%3D%2232%22%20height%3D%224%22%20rx%3D%222%22%20fill%3D%22%237ce8ff%22%2F%3E%3C%2Fsvg%3E
// @updateURL    https://raw.githubusercontent.com/jondereck/sub-stream/main/userscript/sub-stream-imported-sync.user.js
// @downloadURL  https://raw.githubusercontent.com/jondereck/sub-stream/main/userscript/sub-stream-imported-sync.user.js
// @match        http://*/*
// @match        https://*/*
// @run-at       document-start
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @grant        unsafeWindow
// @connect      www.subtitlecat.com
// @connect      subtitlecat.com
// @connect      strem.io
// @connect      opensubtitles.org
// @connect      dl.opensubtitles.org
// @connect      api.github.com
// @connect      *
// ==/UserScript==

(function () {
  'use strict';

  // Prevent duplicate initialization in the same frame.
  if (window.__SUB_STREAM_IMPORTED_SYNC_LOADED__) return;
  window.__SUB_STREAM_IMPORTED_SYNC_LOADED__ = true;

  // =========================================================================
  // Constants & Configuration
  // =========================================================================
  const VERSION = '2.9.1';
  const SUBTITLE_CAT_BASE = 'https://www.subtitlecat.com';
  const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
  const OPENSUBS_V3_BASE = 'https://opensubtitles-v3.strem.io';
  const GITHUB_API_BASE = 'https://api.github.com';
  const SUBTITLE_CAT_LIMIT = 12;
  const SEARCH_LANGS = new Set(['en', 'tl', 'orig']);
  const SEARCH_SOURCES = new Set(['auto', 'opensubs', 'subtitlecat']);
  const VOLUME_BOOSTS = new Set([1, 1.5, 2]);
  const SEEK_STEPS = new Set([5, 10, 15, 30]);
  const SCREEN_ORIENTATIONS = new Set(['auto', 'landscape', 'portrait']);
  const MIN_ZOOM = 0.75;
  const MAX_ZOOM = 3.0;
  const DEFAULT_ZOOM = 1.0;
  const PROTOCOL_KEY = '__subStreamImportedSync';
  const SETTINGS_KEY = 'substream.imported.settings.v1';
  const LAST_SUB_KEY = 'substream.imported.lastSub.v1';
  const RESUME_POS_KEY = 'substream.imported.resumePos.v1';
  const HISTORY_KEY = 'substream.imported.history.v1';
  const PENDING_RESUME_KEY = 'substream.imported.pendingResume.v1';
  const SYNC_CFG_KEY = 'substream.imported.syncCfg.v1';
  const MAX_RESUME_ENTRIES = 80;
  const MAX_HISTORY_ENTRIES = 100;
  const HISTORY_TOMBSTONE_TTL_MS = 30 * 86400 * 1000;
  const SYNC_GIST_FILENAME = 'substream-sync.json';
  const OVERLAY_ID = 'sub-stream-imported-overlay';
  const OVERLAY_STYLE_ID = 'sub-stream-imported-overlay-style';
  const CUE_STYLE_ID = 'sub-stream-imported-cue-style';
  const FS_BAR_ID = 'sub-stream-imported-fs-bar';
  const FS_PLAYER_BTN_ID = 'sub-stream-imported-player-cc';
  const FS_HUD_ID = 'sub-stream-imported-fs-hud';
  const UI_HOST_ID = 'sub-stream-imported-ui-host';
  const STAGE_HOST_ID = 'sub-stream-unified-stage';
  const LIGHT_FILE_INPUT_ID = 'sub-stream-imported-file-input';

  const PLAYER_FITS = new Set(['contain', 'cover', 'fill']);
  const PLAYER_RATES = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];

  const MIN_DELAY_MS = -300000;
  const MAX_DELAY_MS = 300000;
  const MIN_FONT_SIZE = 14;
  const MAX_FONT_SIZE = 56;
  const MAX_VISIBLE_CHARS = 260;
  const MAX_CACHED_SUB_BYTES = 2 * 1024 * 1024;
  const REMOTE_FRAME_TTL_MS = 9000;
  const FRAME_REPORT_INTERVAL_MS = 2000;
  const POSITIONS = new Set(['top', 'middle', 'bottom']);
  const PILL_MODES = new Set(['auto', 'always', 'hidden']);
  const BACKDROPS = new Set(['transparent', 'box']);
  const SUBTITLE_COLORS = [
    { label: 'White', hex: '#ffffff' },
    { label: 'Yellow', hex: '#ffe44d' },
    { label: 'Cyan', hex: '#7ce8ff' },
    { label: 'Green', hex: '#6bff95' },
    { label: 'Amber', hex: '#ffb347' },
  ];
  const SUBTITLE_COLOR_RE = /^#[0-9a-f]{6}$/i;
  const TIMESTAMP_RE = /(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[,.](\d{1,3})/;

  const RAW_WINDOW = (function () {
    try {
      return typeof unsafeWindow !== 'undefined' && unsafeWindow ? unsafeWindow : window;
    } catch (_) {
      return window;
    }
  })();

  const IS_TOP = (function () {
    try {
      if (RAW_WINDOW.self === RAW_WINDOW.top) return true;
      if (window.self === window.top) return true;
      return false;
    } catch (_) {
      return false;
    }
  })();

  const FRAME_ID = 'ss_' + Math.random().toString(36).slice(2, 10) + '_' + Date.now().toString(36);

  function isTouchMobileDevice() {
    try {
      const nav = typeof navigator !== 'undefined' ? navigator : (window && window.navigator);
      const ua = String((nav && nav.userAgent) || '');
      if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
      if (typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches) return true;
      if (nav && Number(nav.maxTouchPoints) > 0 && (Number(window.innerWidth) || 0) < 1024) return true;
    } catch (_) { /* ignore */ }
    return false;
  }

  function defaultFontSize() {
    try {
      return window.innerWidth && window.innerWidth < 600 ? 22 : 28;
    } catch (_) {
      return 28;
    }
  }

  function isPortraitViewport() {
    try {
      return Number(window.innerHeight || 0) >= Number(window.innerWidth || 0);
    } catch (_) {
      return true;
    }
  }

  function adaptiveDisplayFontSize(baseFont, options = {}) {
    const base = Math.round(clamp(baseFont, MIN_FONT_SIZE, MAX_FONT_SIZE, defaultFontSize()));
    const forceLand = Boolean(options.forceLandscape);
    const forcePort = Boolean(options.forcePortrait);
    const w = Number(window.innerWidth) || 390;
    const h = Number(window.innerHeight) || 844;
    const short = Math.min(w, h) || 390;

    // CSS force-landscape: phone held upright, shell rotated 90°.
    // Usable video "height" is the phone short side — scale like a tight phone HUD.
    if (forceLand) {
      const scale = short <= 360 ? 0.48 : short <= 400 ? 0.52 : short <= 480 ? 0.58 : 0.64;
      return Math.round(clamp(base * scale, 12, 20, 14));
    }
    if (forcePort) {
      const scale = short <= 360 ? 0.55 : short <= 400 ? 0.6 : 0.68;
      return Math.round(clamp(base * scale, 12, 22, 15));
    }

    const portraitUi = Boolean(options.preferPortrait || isPortraitViewport());
    if (!portraitUi) {
      // True OS landscape on a phone (short side ≈ height).
      if (short <= 500) {
        const scale = short <= 360 ? 0.52 : short <= 420 ? 0.58 : 0.68;
        return Math.round(clamp(base * scale, 12, 22, 14));
      }
      return base;
    }
    const scale = short <= 360 ? 0.55 : short <= 400 ? 0.62 : short <= 480 ? 0.7 : 0.78;
    return Math.round(clamp(base * scale, 12, 26, 16));
  }

  function defaultSettings() {
    return {
      settingsRev: 2,
      fontSize: defaultFontSize(),
      textColor: '#ffe44d',
      position: 'bottom',
      backdrop: 'transparent', // 'transparent' (subtle shadow, no box) | 'box'
      gesturesEnabled: true,   // Fullscreen swipe brightness/volume + horizontal scrub + double-tap seek
      searchLang: 'en',        // 'en' | 'tl' | 'orig'
      searchSource: 'auto',    // 'auto' | 'opensubs' | 'subtitlecat'
      autoSelectBestSub: true, // auto-download best matching track when available
      seekStepS: 10,           // skip back/forward seconds (buttons, arrows, double-tap)
      delayMs: 0,
      pillMode: 'auto', // 'auto' | 'always' | 'hidden'
      pillHidden: false, // backward compatibility with v1.0
      pillSide: 'right',
      pillTopPct: 74,
      playerFit: 'contain', // 'contain' | 'cover' | 'fill'
      playerSpeed: 1,
      volumeBoost: 1, // 1 | 1.5 | 2
      autoTakeoverFullscreen: false,
      autoLoadSub: true,
      preferredOrientation: 'landscape', // 'auto' | 'landscape' | 'portrait'
    };
  }

  function getSeekStepS(settings) {
    const n = Math.round(Number((settings || {}).seekStepS));
    return SEEK_STEPS.has(n) ? n : 10;
  }

  function shouldAutoSelectBestSub(settings) {
    const s = settings || overlayState.settings || loadSettings();
    return s.autoSelectBestSub !== false;
  }

  function currentPageKey() {
    try {
      const loc = window.location || {};
      return `${loc.origin || ''}${loc.pathname || ''}${loc.search || ''}`;
    } catch (_) {
      return '';
    }
  }

  function isYouTubeHost(hostname) {
    try {
      const host = String(hostname != null ? hostname : (window.location && window.location.hostname) || '').toLowerCase();
      return /(?:^|\.)youtube\.com$/i.test(host);
    } catch (_) {
      return false;
    }
  }

  function isYouTubeShortsPage() {
    try {
      if (!isYouTubeHost()) return false;
      const path = String((window.location && window.location.pathname) || '');
      return /^\/shorts(?:\/|$)/i.test(path);
    } catch (_) {
      return false;
    }
  }

  function getYouTubeVideoId() {
    try {
      if (!isYouTubeHost()) return '';
      const loc = window.location || {};
      const search = String(loc.search || '');
      const mV = search.match(/[?&]v=([A-Za-z0-9_-]{6,})/);
      if (mV) return mV[1];
      const path = String(loc.pathname || '');
      const mPath = path.match(/^\/(?:live|embed|shorts)\/([A-Za-z0-9_-]{6,})/i);
      return mPath ? mPath[1] : '';
    } catch (_) {
      return '';
    }
  }

  function loadResumeMap() {
    try {
      const raw = window.localStorage ? window.localStorage.getItem(RESUME_POS_KEY) : null;
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function writeResumeMap(map) {
    try {
      if (!window.localStorage) return;
      const keys = Object.keys(map);
      if (keys.length > MAX_RESUME_ENTRIES) {
        keys.sort((a, b) => (Number(map[b] && map[b].at) || 0) - (Number(map[a] && map[a].at) || 0));
        for (let i = MAX_RESUME_ENTRIES; i < keys.length; i += 1) {
          delete map[keys[i]];
        }
      }
      window.localStorage.setItem(RESUME_POS_KEY, JSON.stringify(map));
    } catch (_) { /* ignore */ }
  }

  function loadResumeTime(urlKey = activeHistoryPageUrl()) {
    if (!urlKey || isYouTubeHost()) return 0;
    const histRec = getHistoryEntryForUrl(urlKey);
    if (histRec && Number.isFinite(Number(histRec.currentTime)) && Number(histRec.currentTime) >= 15) {
      const d = Number(histRec.duration) || 0;
      if (!d || (Number(histRec.currentTime) / d) < 0.95) {
        return Number(histRec.currentTime);
      }
    }
    const norm = normalizeHistoryUrl(urlKey) || urlKey;
    const map = loadResumeMap();
    const rec = map[urlKey] || map[norm];
    if (!rec || !Number.isFinite(Number(rec.t))) return 0;
    return Number(rec.t) >= 15 ? Number(rec.t) : 0;
  }

  function saveResumeTime(timeS, durS, urlKey = activeHistoryPageUrl(), meta = {}) {
    if (!urlKey || isYouTubeHost()) return;
    const t = Number(timeS) || 0;
    const d = Number(durS) || 0;
    if (!Number.isFinite(d) || d < 30) return;
    recordWatchHistory({
      url: urlKey,
      title: meta.title || activeHistoryTitle(),
      currentTime: t,
      duration: d,
      subtitleName: meta.subtitleName || '',
    });
    if (d < 90) return;
    const map = loadResumeMap();
    if (t < 15 || t / d >= 0.95) {
      if (urlKey in map) {
        delete map[urlKey];
        writeResumeMap(map);
      }
      return;
    }
    map[urlKey] = { t: Math.floor(t), d: Math.floor(d), at: Date.now() };
    writeResumeMap(map);
  }

  function clearResumeTime(urlKey = currentPageKey()) {
    if (!urlKey) return;
    const map = loadResumeMap();
    if (urlKey in map) {
      delete map[urlKey];
      writeResumeMap(map);
    }
  }

  function activeHistoryPageUrl() {
    if (!IS_TOP && typeof overlayState !== 'undefined' && overlayState && overlayState.topPageUrl) {
      return overlayState.topPageUrl;
    }
    return normalizeHistoryUrl(currentPageKey()) || currentPageKey();
  }

  function activeHistoryTitle() {
    if (!IS_TOP && typeof overlayState !== 'undefined' && overlayState && overlayState.topPageTitle) {
      return overlayState.topPageTitle;
    }
    try { return (typeof document !== 'undefined' && document.title) || ''; } catch (_) { return ''; }
  }

  function setPendingResume(entry) {
    if (!entry || !entry.url) return false;
    const normUrl = normalizeHistoryUrl(entry.url);
    const t = Math.floor(Number(entry.currentTime) || 0);
    if (!normUrl || t < 5) {
      storeSetJson(PENDING_RESUME_KEY, null);
      return false;
    }
    return storeSetJson(PENDING_RESUME_KEY, {
      url: normUrl,
      currentTime: t,
      at: Date.now(),
    });
  }

  function getPendingResumeForUrl(targetUrl = activeHistoryPageUrl()) {
    const raw = storeGetJson(PENDING_RESUME_KEY, null);
    if (!raw || typeof raw !== 'object' || !raw.url) return null;
    const age = Date.now() - (Number(raw.at) || 0);
    if (age < 0 || age > 5 * 60 * 1000) {
      storeSetJson(PENDING_RESUME_KEY, null);
      return null;
    }
    const normTarget = normalizeHistoryUrl(targetUrl);
    if (!normTarget || normalizeHistoryUrl(raw.url) !== normTarget) return null;
    const t = Math.floor(Number(raw.currentTime) || 0);
    return t >= 5 ? { url: normTarget, currentTime: t, at: Number(raw.at) || Date.now() } : null;
  }

  function clearPendingResume() {
    storeSetJson(PENDING_RESUME_KEY, null);
  }

  let lastPassiveHistSaveAt = 0;
  function recordPassiveVideoProgress(ev) {
    const vid = ev && ev.target && ev.target.tagName === 'VIDEO' ? ev.target : null;
    if (!vid || isYouTubeHost() || (unifiedPlayer && unifiedPlayer.active)) return;
    const cur = Number(vid.currentTime) || 0;
    const dur = Number(vid.duration) || 0;
    const now = Date.now();
    if (dur >= 30 && cur >= 5 && now - lastPassiveHistSaveAt >= 5000) {
      lastPassiveHistSaveAt = now;
      saveResumeTime(cur, dur, activeHistoryPageUrl(), {
        title: overlayState.pageQueryHint || activeHistoryTitle(),
      });
    }
  }

  function trySeekVideoElement(video, targetTimeS) {
    if (!video || !Number.isFinite(Number(targetTimeS)) || Number(targetTimeS) < 1) return false;
    const dur = Number(video.duration);
    if (Number.isFinite(dur) && dur > 0) {
      const clamped = clamp(Number(targetTimeS), 0, Math.max(0, dur - 2), 0);
      try {
        video.currentTime = clamped;
        return true;
      } catch (_) {
        return false;
      }
    }
    return false;
  }

  function applyPendingResumeToVideo(video, onApplied) {
    if (!video || isYouTubeHost()) return false;
    const pending = getPendingResumeForUrl(activeHistoryPageUrl());
    if (!pending) return false;

    const attempt = () => {
      const livePending = getPendingResumeForUrl(activeHistoryPageUrl());
      if (!livePending) return false;
      const cur = Number(video.currentTime) || 0;
      const dur = Number(video.duration);
      if (!Number.isFinite(dur) || dur <= 0 || Number(video.readyState || 0) < 1) {
        return false;
      }
      if (Math.abs(cur - livePending.currentTime) <= 5) {
        clearPendingResume();
        if (typeof onApplied === 'function') onApplied(livePending.currentTime);
        return true;
      }
      if (cur < 15 || !video.__ssPendingAppliedAt) {
        const ok = trySeekVideoElement(video, livePending.currentTime);
        if (ok) {
          video.__ssPendingAppliedAt = Date.now();
          if (typeof onApplied === 'function') onApplied(livePending.currentTime);
        }
        return ok;
      }
      clearPendingResume();
      return true;
    };

    if (!video.__ssPendingHooked) {
      video.__ssPendingHooked = true;
      const onReady = () => {
        attempt();
        // Clear pending lock cleanly once playback settles past seek target
        const live = getPendingResumeForUrl(activeHistoryPageUrl());
        if (live && video.__ssPendingAppliedAt && !video.paused && (Date.now() - video.__ssPendingAppliedAt > 2500)) {
          clearPendingResume();
        }
      };
      try {
        video.addEventListener('loadedmetadata', onReady);
        video.addEventListener('canplay', onReady);
        video.addEventListener('playing', onReady);
        video.addEventListener('seeked', () => {
          const live = getPendingResumeForUrl(activeHistoryPageUrl());
          if (live && Math.abs((Number(video.currentTime) || 0) - live.currentTime) <= 5) {
            clearPendingResume();
          }
        });
      } catch (_) { /* ignore */ }
    }
    return attempt();
  }

  function resumeHistoryItem(item) {
    if (!item || !item.url) return false;
    const targetUrl = normalizeHistoryUrl(item.url) || String(item.url);
    const targetTime = Math.floor(Number(item.currentTime) || 0);
    const curPage = activeHistoryPageUrl();

    // 1. Same page already open -> seek active video directly without reloading page!
    if (curPage && targetUrl === curPage) {
      if (unifiedPlayer && unifiedPlayer.active && unifiedPlayer.video) {
        if (trySeekVideoElement(unifiedPlayer.video, targetTime)) {
          unifiedPlayer.resumeOfferTime = 0;
          unifiedPlayer.ccOpen = false;
          unifiedPlayer.showToast(`Resumed ${formatClockTime(targetTime)}`);
          unifiedPlayer.renderUi();
          return true;
        }
      }
      if (IS_TOP && topController) {
        const best = topController.getBestVideoTarget();
        if (best && best.kind === 'remote' && best.frameId) {
          const remote = topController.remoteFrames.get(best.frameId);
          if (remote && remote.source) {
            postToFrame(remote.source, { type: 'frame:seek-to', frameId: best.frameId, time: targetTime });
            topController.setDrawerOpen(false);
            return true;
          }
        } else if (best && best.kind === 'local' && best.video) {
          if (trySeekVideoElement(best.video, targetTime)) {
            topController.setStatus(`Resumed at ${formatClockTime(targetTime)}.`, 'ok');
            topController.setDrawerOpen(false);
            return true;
          }
        }
      }
      const localInfo = pickPrimaryVideoInfo();
      if (localInfo && localInfo.video && trySeekVideoElement(localInfo.video, targetTime)) {
        if (!IS_TOP && unifiedPlayer) {
          unifiedPlayer.ccOpen = false;
          unifiedPlayer.showToast(`Resumed ${formatClockTime(targetTime)}`);
          unifiedPlayer.renderUi();
        }
        return true;
      }
    }

    // 2. Navigate to target URL and arm automatic seek once the video loads
    setPendingResume({ url: targetUrl, currentTime: targetTime });
    if (!IS_TOP) {
      postToTop({ type: 'history:navigate', url: targetUrl });
      return true;
    }
    try {
      window.location.href = targetUrl;
    } catch (_) {
      if (typeof window.open === 'function') window.open(targetUrl, '_blank', 'noopener');
    }
    return true;
  }

  // =========================================================================
  // Non-YouTube Watch History & Cross-Device Cloud Sync (Private GitHub Gist)
  // =========================================================================
  const HISTORY_KEEP_QUERY_KEYS = new Set(['v', 'id', 'ep', 'episode', 's', 'e', 'p', 'part', 'url', 'src', 'viewkey', 'list']);

  function isYouTubeUrlHostname(hostname) {
    return /(?:^|\.)youtube(?:-nocookie)?\.com$|(?:^|\.)youtu\.be$/i.test(String(hostname || ''));
  }

  function normalizeHistoryUrl(rawUrl) {
    try {
      const base = (typeof window !== 'undefined' && window.location && window.location.href) || 'https://example.com/';
      const u = new URL(String(rawUrl || base), base);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
      if (isYouTubeUrlHostname(u.hostname)) return '';
      const kept = new URLSearchParams();
      u.searchParams.forEach((val, key) => {
        const lk = String(key || '').toLowerCase();
        if (HISTORY_KEEP_QUERY_KEYS.has(lk)) kept.set(key, val);
      });
      const qs = kept.toString();
      return `${u.origin}${u.pathname}${qs ? '?' + qs : ''}`;
    } catch (_) {
      return '';
    }
  }

  function cleanHistoryTitle(rawTitle, rawUrl) {
    const cleaned = String(rawTitle || '')
      .replace(/\s*[\|\-–—]\s*(watch|stream|free|online|hd|full|movie|episode|video).*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (cleaned) return cleaned.slice(0, 96);
    try {
      const u = new URL(rawUrl);
      return (u.hostname + (u.pathname && u.pathname !== '/' ? u.pathname : '')).slice(0, 72);
    } catch (_) {
      return 'Watched Video';
    }
  }

  function loadHistoryStore() {
    const raw = storeGetJson(HISTORY_KEY, null);
    const items = raw && typeof raw === 'object' && raw.items && typeof raw.items === 'object' ? { ...raw.items } : {};
    const deleted = raw && typeof raw === 'object' && raw.deleted && typeof raw.deleted === 'object' ? { ...raw.deleted } : {};
    return {
      v: 1,
      updatedAt: Number(raw && raw.updatedAt) || 0,
      items,
      deleted,
    };
  }

  function pruneAndWriteHistoryStore(store) {
    const now = Date.now();
    const items = {};
    const rawItems = store && store.items && typeof store.items === 'object' ? store.items : {};
    const validEntries = [];
    for (const [k, rec] of Object.entries(rawItems)) {
      const normKey = normalizeHistoryUrl((rec && rec.url) || k);
      if (!normKey || !rec || typeof rec !== 'object') continue;
      const updatedAt = Number(rec.updatedAt) || 0;
      const dur = Math.max(0, Math.floor(Number(rec.duration) || 0));
      const cur = clamp(Math.floor(Number(rec.currentTime) || 0), 0, dur || 864000, 0);
      validEntries.push({
        key: normKey,
        entry: {
          url: normKey,
          title: cleanHistoryTitle(rec.title, normKey),
          host: String(rec.host || '').slice(0, 64) || (() => { try { return new URL(normKey).hostname; } catch (_) { return ''; } })(),
          currentTime: cur,
          duration: dur,
          subtitleName: String(rec.subtitleName || '').slice(0, 80),
          updatedAt: updatedAt || now,
        },
      });
    }
    validEntries.sort((a, b) => b.entry.updatedAt - a.entry.updatedAt);
    for (const row of validEntries.slice(0, MAX_HISTORY_ENTRIES)) {
      items[row.key] = row.entry;
    }

    const deleted = {};
    const rawDeleted = store && store.deleted && typeof store.deleted === 'object' ? store.deleted : {};
    for (const [k, ts] of Object.entries(rawDeleted)) {
      const t = Number(ts) || 0;
      const normKey = normalizeHistoryUrl(k);
      if (normKey && t > 0 && (now - t) <= HISTORY_TOMBSTONE_TTL_MS) {
        deleted[normKey] = t;
      }
    }

    const out = {
      v: 1,
      updatedAt: Number(store && store.updatedAt) || now,
      items,
      deleted,
    };
    storeSetJson(HISTORY_KEY, out);
    return out;
  }

  function getHistoryEntryForUrl(rawUrl) {
    const key = normalizeHistoryUrl(rawUrl || (typeof window !== 'undefined' && window.location && window.location.href));
    if (!key) return null;
    const store = loadHistoryStore();
    return store.items[key] || null;
  }

  function recordWatchHistory(input = {}) {
    try {
      if (isYouTubeHost()) return null;
      const rawUrl = input.url || (typeof window !== 'undefined' && window.location && window.location.href) || '';
      const urlKey = normalizeHistoryUrl(rawUrl);
      if (!urlKey) return null;
      const dur = Math.floor(Number(input.duration) || 0);
      const cur = Math.floor(Number(input.currentTime) || 0);
      if (!Number.isFinite(dur) || dur < 30 || cur < 5) return null;

      const store = loadHistoryStore();
      const prev = store.items[urlKey] || {};
      const now = Date.now();
      let host = '';
      try { host = new URL(urlKey).hostname.replace(/^www\./i, ''); } catch (_) { /* ignore */ }
      const rawTitle = input.title || prev.title || (typeof document !== 'undefined' ? document.title : '');
      const title = cleanHistoryTitle(rawTitle, urlKey);
      const subtitleName = String(input.subtitleName || prev.subtitleName || '').slice(0, 80);

      store.items[urlKey] = {
        url: urlKey,
        title,
        host: host || prev.host || '',
        currentTime: clamp(cur, 0, dur, 0),
        duration: dur,
        subtitleName,
        updatedAt: now,
      };
      if (store.deleted && (urlKey in store.deleted)) {
        delete store.deleted[urlKey];
      }
      store.updatedAt = now;
      const written = pruneAndWriteHistoryStore(store);
      scheduleAutoSyncPush(15000);
      return written.items[urlKey] || null;
    } catch (_) {
      return null;
    }
  }

  function deleteHistoryEntry(urlKey) {
    const key = normalizeHistoryUrl(urlKey);
    if (!key) return loadHistoryStore();
    const store = loadHistoryStore();
    const now = Date.now();
    delete store.items[key];
    store.deleted[key] = now;
    store.updatedAt = now;
    const written = pruneAndWriteHistoryStore(store);
    scheduleAutoSyncPush(800);
    return written;
  }

  function clearAllHistoryEntries() {
    const store = loadHistoryStore();
    const now = Date.now();
    for (const k of Object.keys(store.items)) {
      store.deleted[k] = now;
    }
    store.items = {};
    store.updatedAt = now;
    const written = pruneAndWriteHistoryStore(store);
    scheduleAutoSyncPush(800);
    return written;
  }

  function getSortedHistoryList(filterQuery = '') {
    const store = loadHistoryStore();
    const q = String(filterQuery || '').trim().toLowerCase();
    const list = Object.values(store.items).filter((item) => {
      if (!item || !item.url) return false;
      if (!q) return true;
      const hay = `${item.title || ''} ${item.host || ''} ${item.subtitleName || ''} ${item.url}`.toLowerCase();
      return hay.includes(q);
    });
    list.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    return list;
  }

  function formatRelativeTime(ms) {
    const diff = Math.max(0, Date.now() - (Number(ms) || 0));
    if (diff < 60000) return 'Just now';
    const min = Math.floor(diff / 60000);
    if (min < 60) return `${min}m ago`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h ago`;
    const d = Math.floor(hr / 24);
    if (d < 30) return `${d}d ago`;
    return `${Math.floor(d / 30)}mo ago`;
  }

  function mergeSyncPayloads(localStore, remoteStore) {
    const loc = localStore && typeof localStore === 'object' ? localStore : { items: {}, deleted: {}, updatedAt: 0 };
    const rem = remoteStore && typeof remoteStore === 'object' ? remoteStore : { items: {}, deleted: {}, updatedAt: 0 };
    const now = Date.now();
    const mergedDeleted = {};
    const collectDeleted = (src) => {
      if (!src) return;
      for (const [k, ts] of Object.entries(src)) {
        const key = normalizeHistoryUrl(k);
        const t = Number(ts) || 0;
        if (key && t > 0 && (now - t) <= HISTORY_TOMBSTONE_TTL_MS) {
          mergedDeleted[key] = Math.max(mergedDeleted[key] || 0, t);
        }
      }
    };
    collectDeleted(loc.deleted);
    collectDeleted(rem.deleted);

    const candidateItems = {};
    const collectItems = (src) => {
      if (!src) return;
      for (const [k, item] of Object.entries(src)) {
        if (!item || typeof item !== 'object') continue;
        const key = normalizeHistoryUrl(item.url || k);
        if (!key) continue;
        const ts = Number(item.updatedAt) || 0;
        const delTs = mergedDeleted[key] || 0;
        if (delTs > ts) continue;
        const cur = candidateItems[key];
        if (!cur || ts > (Number(cur.updatedAt) || 0)) {
          candidateItems[key] = { ...item, url: key, updatedAt: ts };
        }
      }
    };
    collectItems(loc.items);
    collectItems(rem.items);

    const merged = {
      v: 1,
      updatedAt: Math.max(Number(loc.updatedAt) || 0, Number(rem.updatedAt) || 0, now),
      items: candidateItems,
      deleted: mergedDeleted,
    };

    const locSig = JSON.stringify({ items: loc.items || {}, deleted: loc.deleted || {} });
    const remSig = JSON.stringify({ items: rem.items || {}, deleted: rem.deleted || {} });
    const mergedSig = JSON.stringify({ items: merged.items, deleted: merged.deleted });
    return {
      store: merged,
      localChanged: mergedSig !== locSig,
      remoteNeedsPush: mergedSig !== remSig,
    };
  }

  function loadSyncConfig() {
    const raw = storeGetJson(SYNC_CFG_KEY, null);
    const src = raw && typeof raw === 'object' ? raw : {};
    const provider = src.provider === 'gist' || src.provider === 'custom' ? src.provider : 'none';
    return {
      provider,
      token: String(src.token || '').trim(),
      gistId: String(src.gistId || '').trim(),
      customUrl: String(src.customUrl || '').trim(),
      autoSync: src.autoSync !== false,
      lastSyncAt: Number(src.lastSyncAt) || 0,
      lastSyncStatus: String(src.lastSyncStatus || ''),
      lastSyncError: String(src.lastSyncError || ''),
    };
  }

  function saveSyncConfig(next) {
    const cur = loadSyncConfig();
    const merged = {
      ...cur,
      ...(next && typeof next === 'object' ? next : {}),
    };
    merged.token = String(merged.token || '').trim();
    merged.gistId = String(merged.gistId || '').trim();
    merged.customUrl = String(merged.customUrl || '').trim();
    if (merged.provider !== 'gist' && merged.provider !== 'custom') merged.provider = 'none';
    storeSetJson(SYNC_CFG_KEY, merged);
    return merged;
  }

  function encodePairingCode(cfg) {
    const payload = JSON.stringify({
      p: cfg.provider === 'custom' ? 'custom' : 'gist',
      g: String(cfg.gistId || '').trim(),
      u: String(cfg.customUrl || '').trim(),
      t: String(cfg.token || '').trim(),
    });
    try {
      const b64 = btoa(unescape(encodeURIComponent(payload)));
      return `SSYNC1:${b64}`;
    } catch (_) {
      return `SSYNC1:${payload}`;
    }
  }

  function decodePairingCode(rawCode) {
    const txt = String(rawCode || '').trim();
    if (!txt) return null;
    try {
      let jsonStr = txt;
      if (txt.startsWith('SSYNC1:')) {
        const body = txt.slice(7).trim();
        jsonStr = body.startsWith('{') ? body : decodeURIComponent(escape(atob(body)));
      }
      const parsed = JSON.parse(jsonStr);
      if (!parsed || typeof parsed !== 'object') return null;
      const provider = parsed.p === 'custom' ? 'custom' : 'gist';
      const gistId = String(parsed.g || '').trim();
      const customUrl = String(parsed.u || '').trim();
      const token = String(parsed.t || '').trim();
      if (provider === 'gist' && (!gistId || !token)) return null;
      if (provider === 'custom' && !customUrl) return null;
      return { provider, gistId, customUrl, token, autoSync: true };
    } catch (_) {
      return null;
    }
  }

  function gmHttpJsonRequest({ method = 'GET', url, headers = {}, body = null, timeoutMs = 12000 }) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method,
          url,
          headers,
          data: body == null ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
          timeout: timeoutMs,
          onload: (res) => {
            const status = Number(res.status) || 0;
            let data = null;
            try { data = res.responseText ? JSON.parse(res.responseText) : null; } catch (_) { data = null; }
            if (status >= 200 && status < 300) {
              resolve({ status, data, text: res.responseText || '' });
            } else {
              const msg = (data && (data.message || data.error)) || `HTTP ${status}`;
              reject(new Error(String(msg)));
            }
          },
          onerror: () => reject(new Error('Network error during sync')),
          ontimeout: () => reject(new Error('Sync request timed out')),
        });
        return;
      }
      reject(new Error('GM_xmlhttpRequest unavailable'));
    });
  }

  const syncRuntime = {
    inFlight: null,
    pushTimer: null,
    listeners: new Set(),
  };

  function subscribeSyncUpdates(fn) {
    if (typeof fn === 'function') syncRuntime.listeners.add(fn);
    return () => syncRuntime.listeners.delete(fn);
  }

  function notifySyncListeners() {
    for (const fn of syncRuntime.listeners) {
      try { fn(); } catch (_) { /* ignore */ }
    }
  }

  function scheduleAutoSyncPush(delayMs = 15000) {
    try {
      const cfg = loadSyncConfig();
      if (cfg.provider === 'none' || !cfg.autoSync) return;
      if (cfg.provider === 'gist' && (!cfg.token || !cfg.gistId)) return;
      if (cfg.provider === 'custom' && !cfg.customUrl) return;
      if (syncRuntime.pushTimer) clearTimeout(syncRuntime.pushTimer);
      syncRuntime.pushTimer = setTimeout(() => {
        syncRuntime.pushTimer = null;
        runCloudSyncNow({ reason: 'auto-push' }).catch(() => {});
      }, Math.max(400, Number(delayMs) || 15000));
    } catch (_) { /* ignore */ }
  }

  async function createSyncGist(token, initialStore = loadHistoryStore()) {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) throw new Error('Enter a GitHub token with gist scope.');
    const content = JSON.stringify(pruneAndWriteHistoryStore(initialStore), null, 2);
    const res = await gmHttpJsonRequest({
      method: 'POST',
      url: `${GITHUB_API_BASE}/gists`,
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: {
        description: 'Sub Stream Cross-Device Sync (Private)',
        public: false,
        files: {
          [SYNC_GIST_FILENAME]: { content },
        },
      },
    });
    const gistId = res && res.data && res.data.id ? String(res.data.id) : '';
    if (!gistId) throw new Error('GitHub did not return a Gist ID.');
    const nextCfg = saveSyncConfig({
      provider: 'gist',
      token: cleanToken,
      gistId,
      autoSync: true,
      lastSyncAt: Date.now(),
      lastSyncStatus: 'Synced',
      lastSyncError: '',
    });
    notifySyncListeners();
    return nextCfg;
  }

  async function runCloudSyncNow(options = {}) {
    if (syncRuntime.inFlight) return syncRuntime.inFlight;
    const cfg = loadSyncConfig();
    if (cfg.provider === 'none') {
      return { ok: false, skipped: true, reason: 'Sync not configured' };
    }
    if (cfg.provider === 'gist' && (!cfg.token || !cfg.gistId)) {
      return { ok: false, error: 'Missing GitHub token or Gist ID' };
    }
    if (cfg.provider === 'custom' && !cfg.customUrl) {
      return { ok: false, error: 'Missing custom sync URL' };
    }

    const work = (async () => {
      try {
        saveSyncConfig({ lastSyncStatus: 'Syncing...', lastSyncError: '' });
        notifySyncListeners();

        let remoteStore = null;
        if (cfg.provider === 'gist') {
          const getRes = await gmHttpJsonRequest({
            method: 'GET',
            url: `${GITHUB_API_BASE}/gists/${encodeURIComponent(cfg.gistId)}`,
            headers: {
              Authorization: `Bearer ${cfg.token}`,
              Accept: 'application/vnd.github+json',
            },
          });
          const fileObj = getRes && getRes.data && getRes.data.files ? getRes.data.files[SYNC_GIST_FILENAME] : null;
          if (fileObj && typeof fileObj.content === 'string' && fileObj.content.trim()) {
            try { remoteStore = JSON.parse(fileObj.content); } catch (_) { remoteStore = null; }
          }
        } else if (cfg.provider === 'custom') {
          const headers = { Accept: 'application/json' };
          if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
          const getRes = await gmHttpJsonRequest({ method: 'GET', url: cfg.customUrl, headers });
          remoteStore = getRes && getRes.data && typeof getRes.data === 'object' ? getRes.data : null;
        }

        const localStore = loadHistoryStore();
        const { store: mergedStore, localChanged, remoteNeedsPush } = mergeSyncPayloads(localStore, remoteStore);
        const finalStore = pruneAndWriteHistoryStore(mergedStore);

        if (remoteNeedsPush || !remoteStore) {
          const payloadText = JSON.stringify(finalStore, null, 2);
          if (cfg.provider === 'gist') {
            await gmHttpJsonRequest({
              method: 'PATCH',
              url: `${GITHUB_API_BASE}/gists/${encodeURIComponent(cfg.gistId)}`,
              headers: {
                Authorization: `Bearer ${cfg.token}`,
                Accept: 'application/vnd.github+json',
                'Content-Type': 'application/json',
              },
              body: {
                files: {
                  [SYNC_GIST_FILENAME]: { content: payloadText },
                },
              },
            });
          } else if (cfg.provider === 'custom') {
            const headers = { 'Content-Type': 'application/json' };
            if (cfg.token) headers.Authorization = `Bearer ${cfg.token}`;
            await gmHttpJsonRequest({ method: 'PUT', url: cfg.customUrl, headers, body: payloadText });
          }
        }

        saveSyncConfig({
          lastSyncAt: Date.now(),
          lastSyncStatus: 'Synced',
          lastSyncError: '',
        });
        notifySyncListeners();
        return {
          ok: true,
          localChanged,
          pushed: Boolean(remoteNeedsPush || !remoteStore),
          count: Object.keys(finalStore.items).length,
        };
      } catch (err) {
        const msg = err && err.message ? err.message : 'Sync failed';
        saveSyncConfig({
          lastSyncStatus: 'Error',
          lastSyncError: msg,
        });
        notifySyncListeners();
        return { ok: false, error: msg };
      } finally {
        syncRuntime.inFlight = null;
      }
    })();

    syncRuntime.inFlight = work;
    return work;
  }

  // =========================================================================
  // Storage Helpers (GM_* with graceful localStorage fallback)
  // =========================================================================
  function storeGetRaw(key) {
    try {
      if (typeof GM_getValue === 'function') {
        const val = GM_getValue(key, null);
        return val === undefined ? null : val;
      }
    } catch (_) { /* ignore */ }
    try {
      return window.localStorage ? window.localStorage.getItem(key) : null;
    } catch (_) {
      return null;
    }
  }

  function storeSetRaw(key, value) {
    try {
      if (typeof GM_setValue === 'function') {
        GM_setValue(key, value);
        return true;
      }
    } catch (_) { /* ignore */ }
    try {
      if (window.localStorage) {
        window.localStorage.setItem(key, value);
        return true;
      }
    } catch (_) { /* ignore */ }
    return false;
  }

  function storeGetJson(key, fallback) {
    const raw = storeGetRaw(key);
    if (raw == null || raw === '') return fallback;
    if (typeof raw === 'object') return raw;
    try {
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function storeSetJson(key, value) {
    try {
      return storeSetRaw(key, JSON.stringify(value));
    } catch (_) {
      return false;
    }
  }

  function clamp(num, min, max, fallback) {
    const n = Number(num);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function sanitizeSettings(raw) {
    const base = defaultSettings();
    const src = raw && typeof raw === 'object' ? raw : {};
    const prevRev = Number(src.settingsRev) || 0;
    let pillMode = base.pillMode;
    if (PILL_MODES.has(src.pillMode)) {
      pillMode = src.pillMode;
    } else if (src.pillHidden === true) {
      pillMode = 'hidden';
    }
    // One-time unlock for v1.6.3 happens in loadSettings() for legacy rev < 2 data.
    const rawColor = typeof src.textColor === 'string' ? src.textColor.trim().toLowerCase() : '';
    return {
      settingsRev: 2,
      fontSize: Math.round(clamp(src.fontSize, MIN_FONT_SIZE, MAX_FONT_SIZE, base.fontSize)),
      textColor: SUBTITLE_COLOR_RE.test(rawColor) ? rawColor : base.textColor,
      position: POSITIONS.has(src.position) ? src.position : base.position,
      backdrop: BACKDROPS.has(src.backdrop) ? src.backdrop : base.backdrop,
      gesturesEnabled: typeof src.gesturesEnabled === 'boolean' ? src.gesturesEnabled : base.gesturesEnabled,
      searchLang: SEARCH_LANGS.has(src.searchLang) ? src.searchLang : base.searchLang,
      searchSource: SEARCH_SOURCES.has(src.searchSource) ? src.searchSource : base.searchSource,
      autoSelectBestSub: typeof src.autoSelectBestSub === 'boolean'
        ? src.autoSelectBestSub
        : base.autoSelectBestSub,
      seekStepS: getSeekStepS({ seekStepS: src.seekStepS != null ? src.seekStepS : base.seekStepS }),
      delayMs: Math.round(clamp(src.delayMs, MIN_DELAY_MS, MAX_DELAY_MS, base.delayMs)),
      pillMode,
      pillHidden: pillMode === 'hidden',
      pillSide: src.pillSide === 'left' ? 'left' : 'right',
      pillTopPct: clamp(src.pillTopPct, 8, 88, base.pillTopPct),
      playerFit: PLAYER_FITS.has(src.playerFit) ? src.playerFit : base.playerFit,
      playerSpeed: clamp(src.playerSpeed, 0.5, 2.0, base.playerSpeed),
      volumeBoost: VOLUME_BOOSTS.has(Number(src.volumeBoost)) ? Number(src.volumeBoost) : base.volumeBoost,
      autoTakeoverFullscreen: typeof src.autoTakeoverFullscreen === 'boolean'
        ? src.autoTakeoverFullscreen
        : base.autoTakeoverFullscreen,
      autoLoadSub: typeof src.autoLoadSub === 'boolean'
        ? src.autoLoadSub
        : base.autoLoadSub,
      preferredOrientation: SCREEN_ORIENTATIONS.has(src.preferredOrientation)
        ? src.preferredOrientation
        : base.preferredOrientation,
    };
  }

  function loadSettings() {
    const raw = storeGetJson(SETTINGS_KEY, null);
    const clean = sanitizeSettings(raw);
    if (raw && typeof raw === 'object' && (Number(raw.settingsRev) || 0) < 2 && clean.pillMode === 'hidden') {
      clean.pillMode = 'auto';
      clean.pillHidden = false;
      storeSetJson(SETTINGS_KEY, clean);
    }
    return clean;
  }

  function saveSettings(next) {
    const clean = sanitizeSettings(next);
    storeSetJson(SETTINGS_KEY, clean);
    return clean;
  }

  // Store cached per-page subtitles in localStorage first (keeps GM_setValue tiny so
  // Tampermonkey Google Drive Sync stays fast!), falling back to GM_* when needed.
  function subStoreGetRaw(key) {
    try {
      if (window.localStorage) {
        const val = window.localStorage.getItem(key);
        if (val != null) return val;
      }
    } catch (_) { /* ignore */ }
    return storeGetRaw(key);
  }

  function subStoreSetRaw(key, value) {
    let savedLocally = false;
    try {
      if (window.localStorage) {
        if (value === '') window.localStorage.removeItem(key);
        else window.localStorage.setItem(key, value);
        savedLocally = true;
      }
    } catch (_) { /* ignore */ }
    if (savedLocally) {
      // Keep Tampermonkey GM storage clean so cloud sync never chokes on large .srt text.
      try { if (typeof GM_setValue === 'function') GM_setValue(key, ''); } catch (_) { /* ignore */ }
      return true;
    }
    return storeSetRaw(key, value);
  }

  function loadCachedSubtitle() {
    const raw = subStoreGetRaw(LAST_SUB_KEY);
    if (raw == null || raw === '') return null;
    let cached = raw;
    if (typeof raw === 'string') {
      try { cached = JSON.parse(raw); } catch (_) { return null; }
    }
    if (!cached || typeof cached !== 'object' || !cached.fileName || typeof cached.text !== 'string') {
      return null;
    }
    return cached;
  }

  function saveCachedSubtitle(fileName, text, options = {}) {
    if (!fileName || typeof text !== 'string') return false;
    if (text.length > MAX_CACHED_SUB_BYTES) return false;
    try {
      return subStoreSetRaw(LAST_SUB_KEY, JSON.stringify({
        fileName: String(fileName),
        text,
        pageKey: options.pageKey !== undefined ? String(options.pageKey) : currentPageKey(),
        autoSync: options.autoSync !== undefined ? Boolean(options.autoSync) : true,
        savedAt: Date.now(),
      }));
    } catch (_) {
      return false;
    }
  }

  function updateCachedSubtitleFlags(partial) {
    const existing = loadCachedSubtitle();
    if (!existing) return false;
    try {
      return subStoreSetRaw(LAST_SUB_KEY, JSON.stringify({ ...existing, ...(partial || {}) }));
    } catch (_) {
      return false;
    }
  }

  function clearCachedSubtitle() {
    return subStoreSetRaw(LAST_SUB_KEY, '');
  }

  // =========================================================================
  // Subtitle Parsing, Decoding & Fast Sync Lookup
  // =========================================================================
  function decodeHtmlEntities(text) {
    return String(text || '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'");
  }

  function cleanCueText(text) {
    const stripped = String(text || '')
      .replace(/\r/g, '')
      .replace(/\{\\[^}]*\}/g, '')
      .replace(/<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{1,3}>/g, '')
      .replace(/<\/?[a-zA-Z][^>]*>/g, '');

    return decodeHtmlEntities(stripped)
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function decodeSubtitleBuffer(buffer) {
    const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer || 0);
    if (!bytes.length) return '';

    if (bytes.length >= 2) {
      if (bytes[0] === 0xff && bytes[1] === 0xfe) {
        try { return new TextDecoder('utf-16le').decode(bytes); } catch (_) { /* fallback below */ }
      }
      if (bytes[0] === 0xfe && bytes[1] === 0xff) {
        try { return new TextDecoder('utf-16be').decode(bytes); } catch (_) { /* fallback below */ }
      }
    }

    if (typeof TextDecoder === 'undefined') {
      let out = '';
      for (let i = 0; i < bytes.length; i += 1) out += String.fromCharCode(bytes[i]);
      return out;
    }

    const utf8 = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
    const badUtf8Count = (utf8.match(/\uFFFD/g) || []).length;
    if (badUtf8Count === 0) return utf8;

    for (const enc of ['windows-1252', 'iso-8859-1']) {
      try {
        const alt = new TextDecoder(enc, { fatal: false }).decode(bytes);
        const badAltCount = (alt.match(/\uFFFD/g) || []).length;
        if (badAltCount < badUtf8Count) return alt;
      } catch (_) { /* unsupported encoding */ }
    }
    return utf8;
  }

  function parseTimestamp(value) {
    const match = String(value || '').trim().match(TIMESTAMP_RE);
    if (!match) return null;
    const hours = Number(match[1] || 0);
    const minutes = Number(match[2] || 0);
    const seconds = Number(match[3] || 0);
    const millis = Number(String(match[4] || '0').padEnd(3, '0').slice(0, 3));
    return (((hours * 60 + minutes) * 60 + seconds) * 1000) + millis;
  }

  function stripVttSettings(value) {
    return String(value || '').trim().split(/\s+/)[0];
  }

  function sortCues(cues) {
    return cues.sort((a, b) => (a.startMs - b.startMs) || (a.endMs - b.endMs));
  }

  function parseSrt(input) {
    const blocks = String(input || '')
      .replace(/^\uFEFF/, '')
      .replace(/\r/g, '')
      .split(/\n{2,}/);
    const cues = [];

    for (const block of blocks) {
      const lines = block.split('\n').map((line) => line.trimEnd()).filter(Boolean);
      if (!lines.length) continue;
      const timingIndex = lines.findIndex((line) => line.includes('-->'));
      if (timingIndex === -1) continue;
      const parts = lines[timingIndex].split('-->');
      if (parts.length < 2) continue;
      const startMs = parseTimestamp(parts[0]);
      const endMs = parseTimestamp(stripVttSettings(parts[1]));
      if (startMs === null || endMs === null || endMs < startMs) continue;
      const text = cleanCueText(lines.slice(timingIndex + 1).join('\n'));
      if (!text) continue;
      cues.push({
        id: lines[0] && timingIndex > 0 ? lines[0].trim() : String(cues.length + 1),
        startMs,
        endMs,
        text,
      });
    }

    return sortCues(cues);
  }

  function parseVtt(input) {
    const lines = String(input || '')
      .replace(/^\uFEFF/, '')
      .replace(/\r/g, '')
      .split('\n');
    const cues = [];
    let i = 0;

    while (i < lines.length) {
      let line = lines[i].trim();
      if (!line || line === 'WEBVTT' || line.startsWith('WEBVTT ') || line.startsWith('WEBVTT\t')) {
        i += 1;
        continue;
      }
      if (line.startsWith('NOTE') || line.startsWith('STYLE') || line.startsWith('REGION')) {
        while (i < lines.length && lines[i].trim() !== '') i += 1;
        i += 1;
        continue;
      }

      let id = '';
      if (!line.includes('-->') && i + 1 < lines.length && lines[i + 1].includes('-->')) {
        id = line;
        i += 1;
        line = lines[i].trim();
      }
      if (!line.includes('-->')) {
        i += 1;
        continue;
      }

      const parts = line.split('-->');
      const startMs = parseTimestamp(parts[0]);
      const endMs = parseTimestamp(stripVttSettings(parts[1]));
      i += 1;
      const textLines = [];
      while (i < lines.length && lines[i].trim() !== '') {
        textLines.push(lines[i].trimEnd());
        i += 1;
      }
      const text = cleanCueText(textLines.join('\n'));
      if (startMs !== null && endMs !== null && endMs >= startMs && text) {
        cues.push({
          id: id || String(cues.length + 1),
          startMs,
          endMs,
          text,
        });
      }
    }

    return sortCues(cues);
  }

  function parseSubtitleContent(filename, text) {
    const lower = String(filename || '').trim().toLowerCase();
    const cleaned = String(text || '').replace(/^\uFEFF/, '');
    const trimmed = cleaned.trimStart();

    if (lower.endsWith('.vtt') || trimmed.startsWith('WEBVTT')) {
      const cues = parseVtt(cleaned);
      if (cues.length) return cues;
    }
    if (lower.endsWith('.srt') || cleaned.includes('-->')) {
      const srtCues = parseSrt(cleaned);
      if (srtCues.length) return srtCues;
      const vttFallback = parseVtt(cleaned);
      if (vttFallback.length) return vttFallback;
    }
    throw new Error('Only valid .srt and .vtt subtitle files are supported.');
  }

  /**
   * Standard media-player delay polarity:
   *   cueTimeMs = videoTimeMs - delayMs
   * Negative delayMs ("Earlier -0.1s") increases cueTimeMs so subtitles appear sooner.
   * Positive delayMs ("Later +0.1s") decreases cueTimeMs so subtitles appear later.
   */
  function getActiveCues(cues, videoTimeMs, delayMs = 0) {
    if (!Array.isArray(cues) || !cues.length) return [];
    const t = Number(videoTimeMs || 0) - Number(delayMs || 0);

    let lo = 0;
    let hi = cues.length - 1;
    let upper = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].startMs <= t) {
        upper = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (upper === -1) return [];

    const active = [];
    for (let i = upper; i >= 0; i -= 1) {
      const cue = cues[i];
      if (cue.startMs <= t && t <= cue.endMs) {
        active.push(cue);
      } else if (t - cue.startMs > 60000) {
        break;
      }
    }
    active.reverse();
    return active;
  }

  function getActiveSubtitle(cues, videoTimeMs, delayMs = 0) {
    const active = getActiveCues(cues, videoTimeMs, delayMs);
    if (!active.length) return null;
    const seen = new Set();
    const lines = [];
    const ids = [];
    let minStartMs = active[0].startMs;
    let maxEndMs = active[0].endMs;
    for (const cue of active) {
      ids.push(cue.id);
      if (cue.startMs < minStartMs) minStartMs = cue.startMs;
      if (cue.endMs > maxEndMs) maxEndMs = cue.endMs;
      if (cue.text && !seen.has(cue.text)) {
        seen.add(cue.text);
        lines.push(cue.text);
      }
    }
    const text = lines.join('\n').trim();
    if (!text) return null;
    return { key: ids.join('|'), text, startMs: minStartMs, endMs: maxEndMs };
  }

  function getNearestCuePreview(cues, videoTimeMs, delayMs = 0) {
    if (!Array.isArray(cues) || !cues.length) return null;
    const t = Number(videoTimeMs || 0) - Number(delayMs || 0);
    let lo = 0;
    let hi = cues.length - 1;
    let idx = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].startMs <= t) {
        idx = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (idx >= 0 && t <= cues[idx].endMs) {
      return { index: idx, active: true, cue: cues[idx] };
    }
    const nextIdx = Math.min(cues.length - 1, idx + 1);
    return { index: nextIdx, active: false, cue: cues[nextIdx] };
  }

  function formatClockTime(seconds) {
    const s = Math.max(0, Math.floor(Number(seconds) || 0));
    const hrs = Math.floor(s / 3600);
    const mins = Math.floor((s % 3600) / 60);
    const secs = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  }

  function formatDelaySeconds(ms) {
    const sec = clamp(ms, MIN_DELAY_MS, MAX_DELAY_MS, 0) / 1000;
    if (Math.abs(sec) < 0.001) return '0.0s';
    return (sec > 0 ? '+' : '') + sec.toFixed(1) + 's';
  }

  function subtitleDirection(text) {
    return /[\u0590-\u08ff]/.test(text || '') ? 'rtl' : 'ltr';
  }

  // =========================================================================
  // Direct Subtitle Finder (Subtitle Cat via GM_xmlhttpRequest + Smart Query)
  // =========================================================================
  const CODE_BLACKLIST = new Set(['UTF', 'ISO', 'MP4', 'WEB', 'HDR', 'DVD', 'AAC', 'AVC', 'HEVC', 'H264', 'X264', 'X265', 'HD']);

  function extractPageSearchQuery() {
    const parts = [];
    try {
      const h1 = document.querySelector('h1');
      if (h1 && h1.textContent) parts.push(h1.textContent.trim());
    } catch (_) { /* ignore */ }
    try {
      if (document.title) parts.push(document.title.trim());
    } catch (_) { /* ignore */ }
    try {
      if (window.location && window.location.pathname) {
        parts.push(decodeURIComponent(window.location.pathname).replace(/[/_+]+/g, ' '));
      }
    } catch (_) { /* ignore */ }

    const combined = parts.join(' ');

    // 1. Prefer catalog/release codes such as DLDSS-596, SSIS-123, IPX-456
    const codeMatches = combined.matchAll(/\b([A-Za-z]{2,6})-(\d{2,5})\b/g);
    for (const m of codeMatches) {
      const prefix = m[1].toUpperCase();
      if (!CODE_BLACKLIST.has(prefix)) {
        return `${prefix}-${m[2]}`;
      }
    }

    // 2. Otherwise clean the first non-empty heading or title
    const raw = (parts[0] || parts[1] || '').trim();
    if (!raw) return '';
    return raw
      .replace(/\s*-\s*YouTube\s*$/i, '')
      .replace(/\s*[\|\-–—]\s*(watch|stream|free|online|hd|full|jav|movie|episode|video).*$/i, '')
      .replace(/\b(1080p|720p|480p|4k|uhd|hd|web-?dl|bluray|watch online|english sub|eng sub|subbed|dubbed)\b/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 64);
  }

  function absoluteSubtitleCatUrl(href) {
    const raw = String(href || '').trim();
    if (!raw) return SUBTITLE_CAT_BASE;
    if (/^https?:\/\//i.test(raw)) return raw;
    try {
      return new URL(raw, SUBTITLE_CAT_BASE + '/').toString();
    } catch (_) {
      return SUBTITLE_CAT_BASE + '/' + raw.replace(/^\/+/, '');
    }
  }

  function stripHtmlToText(html) {
    return decodeHtmlEntities(String(html || '').replace(/<[^>]*>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
  }

  function gmFetchText(url, timeoutMs = 12000, providerLabel = 'subtitle server') {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        try {
          GM_xmlhttpRequest({
            method: 'GET',
            url,
            timeout: timeoutMs,
            headers: { Accept: 'application/json,text/html,text/plain,*/*' },
            onload(res) {
              if (res.status >= 200 && res.status < 300) {
                resolve(String(res.responseText || ''));
              } else {
                reject(new Error(`${providerLabel} returned HTTP ${res.status}.`));
              }
            },
            onerror() {
              reject(new Error(`Network error reaching ${providerLabel}.`));
            },
            ontimeout() {
              reject(new Error(`Timed out reaching ${providerLabel}.`));
            },
          });
          return;
        } catch (err) {
          reject(err);
          return;
        }
      }
      if (typeof fetch === 'function') {
        fetch(url)
          .then((r) => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
          .then(resolve, reject);
        return;
      }
      reject(new Error('GM_xmlhttpRequest is unavailable in this environment.'));
    });
  }

  async function gmFetchJson(url, timeoutMs = 12000, providerLabel = 'OpenSubtitles') {
    const raw = await gmFetchText(url, timeoutMs, providerLabel);
    try {
      return JSON.parse(raw);
    } catch (_) {
      throw new Error(`Invalid JSON from ${providerLabel}.`);
    }
  }

  function parseSubtitleCatSearchResults(html) {
    const results = [];
    const rows = String(html || '').matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi);
    for (const rowMatch of rows) {
      const rowHtml = rowMatch[1];
      const linkMatch = rowHtml.match(/<a\s+href="([^"]*subs\/[^"]+\.html)"[^>]*>([\s\S]*?)<\/a>(?:\s*\(([^)]*)\))?/i);
      if (!linkMatch) continue;
      const detailUrl = absoluteSubtitleCatUrl(linkMatch[1]);
      const title = stripHtmlToText(linkMatch[2]);
      if (!title) continue;
      const sourceNote = stripHtmlToText(linkMatch[3] || '');

      const metricValues = Array.from(rowHtml.matchAll(/<span\s+class="sub-table__metric-value"[^>]*>([\s\S]*?)<\/span>/gi))
        .map((m) => stripHtmlToText(m[1]));

      let size = metricValues[0] || '';
      let downloads = metricValues[1] || '';
      let languages = metricValues[2] || '';

      if (!size) {
        const tds = Array.from(rowHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)).map((m) => stripHtmlToText(m[1]));
        size = tds[2] || '';
        downloads = tds[3] || '';
        languages = tds[4] || '';
      }

      results.push({
        id: linkMatch[1],
        title,
        detailUrl,
        sourceNote,
        size,
        downloads,
        languages,
      });
      if (results.length >= SUBTITLE_CAT_LIMIT) break;
    }
    return results;
  }

  function inferSubtitleCatLangFromHref(href) {
    const clean = decodeURIComponent(String(href || '')).trim();
    const match = clean.match(/-([a-z]{2,4}(?:-[a-zA-Z0-9]{2,4})?)\.srt$/i);
    if (!match) return '';
    return match[1].toLowerCase();
  }

  function subtitleCatLangLabel(code) {
    const c = String(code || '').toLowerCase();
    if (c === 'en') return 'English';
    if (c === 'tl' || c === 'fil') return 'Filipino';
    if (c === 'orig') return 'Original';
    if (c === 'ja') return 'Japanese';
    if (c === 'ko') return 'Korean';
    if (c === 'zh-cn' || c === 'zh') return 'Chinese (S)';
    if (c === 'zh-tw') return 'Chinese (T)';
    if (c === 'es' || c === 'es-419') return 'Spanish';
    if (c === 'id') return 'Indonesian';
    if (c === 'vi') return 'Vietnamese';
    if (c === 'th') return 'Thai';
    return c ? c.toUpperCase() : 'Subtitle';
  }

  function parseSubtitleCatDetailOptions(html, sourceNote = '') {
    const src = String(html || '');
    const byLang = new Map();
    const directMatches = src.matchAll(/href="([^"]+\.srt)"/gi);
    for (const m of directMatches) {
      const href = m[1];
      const url = absoluteSubtitleCatUrl(href);
      const lang = inferSubtitleCatLangFromHref(href) || 'srt';
      if (!byLang.has(lang)) {
        byLang.set(lang, {
          lang,
          label: subtitleCatLangLabel(lang),
          url,
          fileName: decodeURIComponent(url.split('/').pop() || `subtitle-${lang}.srt`),
        });
      }
    }

    let origTrack = null;
    const origMatch = src.match(/translate_from_server_folder\(\s*'[^']*'\s*,\s*'([^']+?\.srt)'\s*,\s*'([^']+)'\s*\)/i);
    if (origMatch) {
      const origUrl = absoluteSubtitleCatUrl(`${origMatch[2]}${origMatch[1]}`);
      origTrack = {
        lang: 'orig',
        label: sourceNote ? `Original (${sourceNote.replace(/^translated from\s*/i, '')})` : 'Original',
        url: origUrl,
        fileName: decodeURIComponent(origMatch[1] || 'subtitle-orig.srt'),
      };
      if (!byLang.has('orig')) byLang.set('orig', origTrack);
    }

    const sourceIsEnglish = /\benglish\b/i.test(sourceNote);
    const sourceIsFilipino = /\b(filipino|tagalog)\b/i.test(sourceNote);

    const pickForLang = (preferredLang) => {
      const pref = String(preferredLang || 'en').toLowerCase();
      if (pref === 'en') {
        if (byLang.has('en')) return byLang.get('en');
        if (sourceIsEnglish && origTrack) return origTrack;
        return null;
      }
      if (pref === 'tl' || pref === 'fil') {
        if (byLang.has('tl')) return byLang.get('tl');
        if (byLang.has('fil')) return byLang.get('fil');
        if (sourceIsFilipino && origTrack) return origTrack;
        return null;
      }
      if (pref === 'orig') {
        return origTrack || byLang.values().next().value || null;
      }
      return byLang.get(pref) || null;
    };

    // Order ready tracks: EN, FIL, ORIG first, then remaining languages
    const priorityOrder = ['en', 'tl', 'fil', 'orig'];
    const readyTracks = Array.from(byLang.values()).sort((a, b) => {
      const ia = priorityOrder.indexOf(a.lang);
      const ib = priorityOrder.indexOf(b.lang);
      if (ia !== -1 || ib !== -1) {
        if (ia === -1) return 1;
        if (ib === -1) return -1;
        return ia - ib;
      }
      return a.lang.localeCompare(b.lang);
    });

    return {
      readyTracks,
      origTrack,
      pickForLang,
    };
  }

  async function searchSubtitleCat(query) {
    const trimmed = String(query || '').trim();
    if (!trimmed) throw new Error('Enter a movie code or title first.');
    const url = `${SUBTITLE_CAT_BASE}/index.php?search=${encodeURIComponent(trimmed)}`;
    const html = await gmFetchText(url);
    return {
      query: trimmed,
      results: parseSubtitleCatSearchResults(html),
    };
  }

  async function inspectSubtitleCatResult(result, preferredLang = 'en') {
    const detailHtml = await gmFetchText(result.detailUrl);
    const parsed = parseSubtitleCatDetailOptions(detailHtml, result.sourceNote || '');
    const picked = parsed.pickForLang(preferredLang);
    return {
      picked,
      readyTracks: parsed.readyTracks,
      detailUrl: result.detailUrl,
    };
  }

  async function downloadSubtitleCatTrack(track) {
    if (!track || !track.url) throw new Error('Subtitle download URL is missing.');
    const text = await gmFetchText(track.url, 12000, track.provider === 'opensubs' ? 'OpenSubtitles' : 'Subtitle Cat');
    const fileName = track.fileName || 'subtitlecat.srt';
    const cues = parseSubtitleContent(fileName, text);
    if (!cues.length) throw new Error('Downloaded subtitle contained no valid cues.');
    return { fileName, text, cues };
  }

  // =========================================================================
  // Free Movie & TV Series Subtitles (Cinemeta + OpenSubtitles v3 — Zero Key)
  // =========================================================================
  const OPENSUBS_LANG_MAP = {
    eng: 'en',
    en: 'en',
    tgl: 'tl',
    fil: 'tl',
    tl: 'tl',
    jpn: 'ja',
    kor: 'ko',
    chi: 'zh-cn',
    zho: 'zh-cn',
    spa: 'es',
    ind: 'id',
    vie: 'vi',
    tha: 'th',
    fre: 'fr',
    fra: 'fr',
    ger: 'de',
    deu: 'de',
    por: 'pt',
    pob: 'pt',
    ita: 'it',
    rus: 'ru',
    ara: 'ar',
  };

  function isCatalogCodeQuery(query) {
    const str = String(query || '').trim();
    if (!str) return false;
    const matches = str.matchAll(/\b([A-Za-z]{2,6})-(\d{2,5})\b/g);
    for (const m of matches) {
      if (!CODE_BLACKLIST.has(m[1].toUpperCase())) return true;
    }
    return false;
  }

  function detectAutoSearchSource(query, prefSource = 'auto') {
    if (prefSource === 'opensubs' || prefSource === 'subtitlecat') return prefSource;
    return isCatalogCodeQuery(query) ? 'subtitlecat' : 'opensubs';
  }

  function extractSeasonEpisode(text) {
    const s = String(text || '');
    let m = s.match(/\bS(\d{1,2})\s*[.\-_ ]?\s*E(\d{1,3})\b/i);
    if (m) return { season: Math.max(1, Number(m[1])), episode: Math.max(1, Number(m[2])) };
    m = s.match(/\b(\d{1,2})x(\d{1,3})\b/i);
    if (m) return { season: Math.max(1, Number(m[1])), episode: Math.max(1, Number(m[2])) };
    m = s.match(/\bseason\s*(\d{1,2})\b[\s,\-:]*\b(?:episode|ep\.?)\s*(\d{1,3})\b/i);
    if (m) return { season: Math.max(1, Number(m[1])), episode: Math.max(1, Number(m[2])) };
    return null;
  }

  function cleanMovieSearchQuery(query) {
    return String(query || '')
      .replace(/\s*-\s*YouTube\s*$/i, '')
      .replace(/\bS\d{1,2}\s*[.\-_ ]?\s*E\d{1,3}\b/gi, ' ')
      .replace(/\b\d{1,2}x\d{1,3}\b/gi, ' ')
      .replace(/\bseason\s*\d{1,2}\b[\s,\-:]*\b(?:episode|ep\.?)\s*\d{1,3}\b/gi, ' ')
      .replace(/\b(?:19|20)\d{2}\b/g, ' ')
      .replace(/[()\[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeOpenSubsLang(code) {
    const c = String(code || '').toLowerCase().trim();
    return OPENSUBS_LANG_MAP[c] || c || 'sub';
  }

  async function searchCinemeta(query) {
    const raw = String(query || '').trim();
    if (!raw) throw new Error('Enter a movie or series title first.');
    const se = extractSeasonEpisode(raw) || extractSeasonEpisode(`${document.title || ''} ${(window.location && window.location.pathname) || ''}`);
    const cleaned = cleanMovieSearchQuery(raw) || raw;
    const encoded = encodeURIComponent(cleaned);
    const movieUrl = `${CINEMETA_BASE}/catalog/movie/top/search=${encoded}.json`;
    const seriesUrl = `${CINEMETA_BASE}/catalog/series/top/search=${encoded}.json`;

    const [movieRes, seriesRes] = await Promise.all([
      gmFetchJson(movieUrl, 10000, 'Cinemeta').catch(() => ({ metas: [] })),
      gmFetchJson(seriesUrl, 10000, 'Cinemeta').catch(() => ({ metas: [] })),
    ]);

    const movies = Array.isArray(movieRes && movieRes.metas) ? movieRes.metas : [];
    const series = Array.isArray(seriesRes && seriesRes.metas) ? seriesRes.metas : [];

    // If SxxExx was detected, surface Series first; otherwise interleave top Movie & Series results
    const ordered = se
      ? [...series.slice(0, 8), ...movies.slice(0, 4)]
      : [...movies.slice(0, 8), ...series.slice(0, 4)];

    const seen = new Set();
    const results = [];
    for (const meta of ordered) {
      if (!meta || !meta.id || seen.has(meta.id)) continue;
      seen.add(meta.id);
      const mediaType = meta.type === 'series' ? 'series' : 'movie';
      const year = String(meta.releaseInfo || '').replace(/–.*$/, '').trim();
      results.push({
        provider: 'opensubs',
        id: String(meta.id),
        mediaType,
        title: String(meta.name || meta.id),
        year,
        sourceNote: `${mediaType === 'series' ? 'Series' : 'Movie'}${year ? ' · ' + year : ''}`,
        season: se ? se.season : 1,
        episode: se ? se.episode : 1,
        hasExplicitSe: Boolean(se),
      });
      if (results.length >= SUBTITLE_CAT_LIMIT) break;
    }

    return { query: raw, cleanedQuery: cleaned, detectedSe: se, results };
  }

  async function fetchOpenSubtitlesV3(mediaType, imdbId, season, episode, preferredLang = 'en') {
    const cleanId = String(imdbId || '').trim();
    if (!cleanId) throw new Error('Missing IMDb ID.');
    const typePath = mediaType === 'series' ? 'series' : 'movie';
    const epSuffix = typePath === 'series'
      ? `:${Math.max(1, Number(season) || 1)}:${Math.max(1, Number(episode) || 1)}`
      : '';
    const url = `${OPENSUBS_V3_BASE}/subtitles/${typePath}/${encodeURIComponent(cleanId + epSuffix)}.json`;
    const data = await gmFetchJson(url, 12000, 'OpenSubtitles');
    const subs = Array.isArray(data && data.subtitles) ? data.subtitles : [];
    if (!subs.length) return { picked: null, readyTracks: [], totalCount: 0 };

    const pref = String(preferredLang || 'en').toLowerCase();
    const langCounts = {};
    const mapped = subs
      .filter((s) => s && s.url)
      .map((s) => {
        const normLang = normalizeOpenSubsLang(s.lang);
        langCounts[normLang] = (langCounts[normLang] || 0) + 1;
        const idx = langCounts[normLang];
        const baseLbl = subtitleCatLangLabel(normLang);
        return {
          provider: 'opensubs',
          id: String(s.id || idx),
          lang: normLang,
          rawLang: String(s.lang || ''),
          label: `${baseLbl} #${idx}`,
          url: String(s.url),
          fileName: `${cleanId}${epSuffix.replace(/:/g, '-')}-${normLang}-${idx}.srt`,
        };
      });

    const rank = (track) => {
      if (pref !== 'orig' && track.lang === pref) return 0;
      if (track.lang === 'en') return 1;
      if (track.lang === 'tl') return 2;
      return 3;
    };
    mapped.sort((a, b) => rank(a) - rank(b));

    const filtered = pref === 'orig'
      ? mapped.slice(0, 12)
      : [
        ...mapped.filter((t) => t.lang === pref).slice(0, 8),
        ...mapped.filter((t) => t.lang !== pref).slice(0, 4),
      ];

    const picked = pref === 'orig'
      ? (filtered[0] || null)
      : (filtered.find((t) => t.lang === pref) || null);

    return {
      picked,
      readyTracks: filtered,
      totalCount: mapped.length,
    };
  }

  async function runUnifiedSubtitleSearch(query, prefSource = 'auto') {
    const source = detectAutoSearchSource(query, prefSource);
    if (source === 'opensubs') {
      const res = await searchCinemeta(query);
      return { source: 'opensubs', ...res };
    }
    const res = await searchSubtitleCat(query);
    return {
      source: 'subtitlecat',
      query: res.query,
      results: (res.results || []).map((r) => ({ ...r, provider: 'subtitlecat' })),
    };
  }

  // =========================================================================
  // YouTube Native Mode Helpers (Captions + json3 + Translate + DOM Mirror)
  // =========================================================================
  function getYouTubePlayer(doc = document) {
    try {
      const pageDoc = (RAW_WINDOW && RAW_WINDOW.document) || doc;
      const el = pageDoc && pageDoc.getElementById ? pageDoc.getElementById('movie_player') : null;
      return unwrapPageObject(el);
    } catch (_) {
      return null;
    }
  }

  function getYouTubeCaptionTracks(doc = document) {
    if (!isYouTubeHost()) return [];
    const tracks = [];
    const seen = new Set();
    const pushTrack = (t) => {
      if (!t || !t.baseUrl) return;
      const lang = String(t.languageCode || '').toLowerCase();
      const vssId = String(t.vssId || t.vss_id || `${t.kind || ''}:${lang}`);
      const key = `${vssId}|${lang}`;
      if (seen.has(key)) return;
      seen.add(key);
      const rawName = (t.name && (t.name.simpleText || (Array.isArray(t.name.runs) && t.name.runs.map((r) => r.text).join(''))))
        || t.displayName
        || subtitleCatLangLabel(lang);
      const isAuto = t.kind === 'asr' || vssId.startsWith('a.');
      tracks.push({
        vssId,
        lang: lang || 'und',
        label: String(rawName || lang || 'CC').trim(),
        baseUrl: String(t.baseUrl),
        isAuto,
        isTranslatable: t.isTranslatable !== false,
      });
    };

    try {
      const yt = getYouTubePlayer(doc);
      const pr = yt && typeof yt.getPlayerResponse === 'function' ? unwrapPageObject(yt.getPlayerResponse()) : null;
      const list = pr && pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks;
      if (Array.isArray(list)) list.forEach(pushTrack);
    } catch (_) { /* ignore */ }

    if (!tracks.length) {
      try {
        const rw = unwrapPageObject(RAW_WINDOW);
        const pr = rw && unwrapPageObject(rw.ytInitialPlayerResponse);
        const list = pr && pr.captions && pr.captions.playerCaptionsTracklistRenderer && pr.captions.playerCaptionsTracklistRenderer.captionTracks;
        if (Array.isArray(list)) list.forEach(pushTrack);
      } catch (_) { /* ignore */ }
    }

    if (!tracks.length) {
      try {
        const yt = getYouTubePlayer(doc);
        const list = yt && typeof yt.getOption === 'function' ? yt.getOption('captions', 'tracklist') : null;
        if (Array.isArray(list)) {
          for (const item of list) {
            if (!item || !item.languageCode) continue;
            pushTrack({
              vssId: item.vss_id || item.languageCode,
              languageCode: item.languageCode,
              displayName: item.displayName || item.languageName || item.languageCode,
              kind: item.kind,
              baseUrl: item.url || `https://www.youtube.com/api/timedtext?v=${encodeURIComponent(getYouTubeVideoId())}&lang=${encodeURIComponent(item.languageCode)}${item.kind ? '&kind=' + encodeURIComponent(item.kind) : ''}`,
              isTranslatable: true,
            });
          }
        }
      } catch (_) { /* ignore */ }
    }

    return tracks;
  }

  function getYouTubeActiveTrack(doc = document) {
    if (!isYouTubeHost()) return null;
    try {
      const yt = getYouTubePlayer(doc);
      if (!yt || typeof yt.getOption !== 'function') return null;
      const active = unwrapPageObject(yt.getOption('captions', 'track'));
      if (active && active.languageCode) {
        return {
          lang: String(active.languageCode).toLowerCase(),
          vssId: String(active.vss_id || active.vssId || ''),
          tlang: active.translationLanguage && active.translationLanguage.languageCode
            ? String(active.translationLanguage.languageCode).toLowerCase()
            : '',
        };
      }
    } catch (_) { /* ignore */ }
    return null;
  }

  function parseYouTubeJson3Cues(jsonObj) {
    const events = Array.isArray(jsonObj && jsonObj.events) ? jsonObj.events : [];
    const cues = [];
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (!ev || !Array.isArray(ev.segs)) continue;
      const startMs = Number(ev.tStartMs);
      if (!Number.isFinite(startMs)) continue;
      const text = ev.segs
        .map((seg) => (seg && typeof seg.utf8 === 'string' ? seg.utf8 : ''))
        .join('')
        .replace(/\r\n?/g, '\n')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      if (!text) continue;
      let durMs = Number(ev.dDurationMs);
      if (!Number.isFinite(durMs) || durMs <= 0) {
        const nextStart = events[i + 1] && Number.isFinite(Number(events[i + 1].tStartMs))
          ? Number(events[i + 1].tStartMs)
          : startMs + 3000;
        durMs = Math.max(400, Math.min(6000, nextStart - startMs));
      }
      cues.push({
        id: `yt-${cues.length + 1}`,
        startMs,
        endMs: startMs + durMs,
        text,
      });
    }
    cues.sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
    // Deduplicate & clamp overlapping YouTube rolling/ASR cues so the same line never stacks 2x-4x.
    const cleaned = [];
    for (let i = 0; i < cues.length; i += 1) {
      const cur = cues[i];
      const prev = cleaned[cleaned.length - 1];
      if (prev && Math.abs(cur.startMs - prev.startMs) <= 80) {
        if (cur.text === prev.text || cur.text.includes(prev.text)) {
          cleaned[cleaned.length - 1] = cur;
          continue;
        }
        if (prev.text.includes(cur.text)) continue;
      }
      cleaned.push(cur);
    }
    for (let i = 0; i < cleaned.length - 1; i += 1) {
      if (cleaned[i].endMs > cleaned[i + 1].startMs) {
        cleaned[i].endMs = cleaned[i + 1].startMs;
      }
    }
    return cleaned.filter((c) => c.endMs > c.startMs);
  }

  function buildYouTubeTimedTextUrl(baseUrl, tlang = '') {
    try {
      const u = new URL(baseUrl, (window.location && window.location.origin) || 'https://www.youtube.com');
      u.searchParams.set('fmt', 'json3');
      if (tlang) u.searchParams.set('tlang', tlang);
      else u.searchParams.delete('tlang');
      return u.toString();
    } catch (_) {
      const sep = String(baseUrl || '').includes('?') ? '&' : '?';
      return `${baseUrl}${sep}fmt=json3${tlang ? '&tlang=' + encodeURIComponent(tlang) : ''}`;
    }
  }

  async function fetchYouTubeCaptionTrack(track, tlang = '') {
    if (!track || !track.baseUrl) throw new Error('YouTube caption URL missing.');
    const url = buildYouTubeTimedTextUrl(track.baseUrl, tlang);
    let body = '';
    if (typeof fetch === 'function') {
      try {
        const res = await fetch(url, { credentials: 'include' });
        if (res && res.ok) body = await res.text();
      } catch (_) { /* fall back to gmFetchText */ }
    }
    if (!body) {
      try {
        body = await gmFetchText(url, 10000, 'YouTube captions');
      } catch (_) {
        body = '';
      }
    }
    const trimmed = String(body || '').trim();
    if (!trimmed) {
      return { ok: false, empty: true, cues: [], label: tlang ? `${track.label} → ${tlang.toUpperCase()}` : track.label };
    }
    let cues = [];
    if (trimmed.startsWith('{')) {
      try {
        cues = parseYouTubeJson3Cues(JSON.parse(trimmed));
      } catch (_) {
        cues = [];
      }
    } else {
      cues = parseSubtitleContent('youtube.vtt', trimmed);
    }
    const label = tlang ? `${track.label} → ${subtitleCatLangLabel(tlang)}` : track.label;
    return {
      ok: cues.length > 0,
      empty: cues.length === 0,
      fileName: `YouTube - ${label}.srt`,
      label,
      cues,
    };
  }

  function dedupeSubtitleText(rawText) {
    const clean = String(rawText || '').replace(/\r\n?/g, '\n').trim();
    if (!clean) return '';
    // Split into lines and collapse consecutive duplicate blocks or duplicate lines
    const rawLines = clean.split('\n').map((l) => l.trim());
    const out = [];
    for (let i = 0; i < rawLines.length; i += 1) {
      const line = rawLines[i];
      if (!line) {
        if (out.length && out[out.length - 1] !== '') out.push('');
        continue;
      }
      // If adding this line would repeat the exact non-empty lines seen already in a repeated block, skip it
      const nonEmpty = out.filter(Boolean);
      if (nonEmpty.includes(line)) continue;
      out.push(line);
    }
    while (out.length && out[out.length - 1] === '') out.pop();
    return out.join('\n').trim();
  }

  function readYouTubeDomCaptionText(doc = document) {
    try {
      const pageDoc = (RAW_WINDOW && RAW_WINDOW.document) || doc;
      const container = pageDoc && pageDoc.querySelector ? pageDoc.querySelector('.ytp-caption-window-container') : null;
      if (!container) return '';

      // Prefer active, visible caption window(s) instead of mixing offscreen/duplicate aria windows
      let windows = container.querySelectorAll ? Array.from(container.querySelectorAll('.caption-window')) : [];
      if (windows.length > 1 && pageDoc.defaultView && typeof pageDoc.defaultView.getComputedStyle === 'function') {
        const visibleWins = windows.filter((w) => {
          try {
            const st = pageDoc.defaultView.getComputedStyle(w);
            return st.display !== 'none' && st.visibility !== 'hidden' && Number(st.opacity || 1) > 0;
          } catch (_) {
            return true;
          }
        });
        if (visibleWins.length) windows = visibleWins;
      }

      const extractFromRoot = (root) => {
        const segs = root && root.querySelectorAll ? root.querySelectorAll('.ytp-caption-segment') : null;
        if (segs && segs.length) {
          const lines = [];
          for (let i = 0; i < segs.length; i += 1) {
            const txt = String(segs[i].textContent || '').trim();
            if (txt) lines.push(txt);
          }
          return dedupeSubtitleText(lines.join('\n'));
        }
        return dedupeSubtitleText(root ? root.textContent : '');
      };

      if (windows.length) {
        // When multiple windows exist simultaneously, keep unique text blocks only (newest/non-empty first)
        const blocks = [];
        for (let i = 0; i < windows.length; i += 1) {
          const txt = extractFromRoot(windows[i]);
          if (txt && !blocks.includes(txt)) blocks.push(txt);
        }
        return dedupeSubtitleText(blocks.join('\n'));
      }

      return extractFromRoot(container);
    } catch (_) {
      return '';
    }
  }

  // =========================================================================
  // Video & Player Iframe Discovery (Light DOM + Shadow DOM + Same-Origin Iframes)
  // =========================================================================
  function collectVideos(root, out, visitedDocs, depth = 0) {
    if (!root || depth > 4) return;
    if (visitedDocs.has(root)) return;
    visitedDocs.add(root);

    if (typeof root.querySelectorAll !== 'function') return;
    const list = root.querySelectorAll('video');
    for (let i = 0; i < list.length; i += 1) {
      out.push({ video: list[i], doc: root.ownerDocument || root });
    }

    // Check open Shadow Roots on custom elements
    const all = root.querySelectorAll('*');
    const limit = Math.min(all.length, 2500);
    for (let i = 0; i < limit; i += 1) {
      const el = all[i];
      if (el && el.shadowRoot) {
        collectVideos(el.shadowRoot, out, visitedDocs, depth + 1);
      }
    }

    // Check same-origin iframes (e.g., about:blank / srcdoc player wrappers)
    const iframes = root.querySelectorAll('iframe');
    for (let i = 0; i < iframes.length; i += 1) {
      try {
        const subDoc = iframes[i].contentDocument;
        if (subDoc) collectVideos(subDoc, out, visitedDocs, depth + 1);
      } catch (_) { /* cross-origin iframe handled via postMessage worker */ }
    }
  }

  function inspectVideo(entry) {
    const video = entry && entry.video ? entry.video : entry;
    const ownerDoc = (entry && entry.doc) || (video && video.ownerDocument) || document;
    if (!video || !video.isConnected) return null;

    let rect = { width: 0, height: 0 };
    try {
      rect = video.getBoundingClientRect();
    } catch (_) { /* ignore */ }
    const width = Math.max(0, Number(rect.width) || 0);
    const height = Math.max(0, Number(rect.height) || 0);
    const area = width * height;

    let visible = area > 0;
    try {
      const view = ownerDoc.defaultView || window;
      const style = view.getComputedStyle ? view.getComputedStyle(video) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) === 0)) {
        visible = false;
      }
    } catch (_) { /* ignore */ }

    const readyState = Number(video.readyState || 0);
    const playing = Boolean(!video.paused && !video.ended && readyState >= 2);
    const duration = Number(video.duration) || 0;
    const safeDuration = Number.isFinite(duration) ? duration : 0;
    const currentTime = Number(video.currentTime) || 0;
    const playerSized = width >= 100 && height >= 60;
    const isLikelyAdLoop = Boolean(video.loop && video.muted && safeDuration > 0 && safeDuration < 45);

    // Rank priority so main movie beats short muted ad loops, while pre-play JWPlayer <video> still registers!
    // 4 = playing & visible (not an ad loop), 3 = visible player-sized / playing ad loop,
    // 2 = visible loaded or hidden playing, 1 = pre-play/hidden <video> in DOM
    let priority = 1;
    if (visible && playing && !isLikelyAdLoop) priority = 4;
    else if (visible && (playerSized || readyState >= 1) && !isLikelyAdLoop) priority = 3;
    else if (visible && playing) priority = 2;
    else if (playing) priority = 2;

    return {
      video,
      ownerDoc,
      width,
      height,
      area,
      visible,
      playing,
      priority,
      isLikelyAdLoop,
      currentTime: Number.isFinite(currentTime) ? currentTime : 0,
      duration: safeDuration,
    };
  }

  function pickPrimaryVideoInfo() {
    const entries = [];
    collectVideos(document, entries, new Set(), 0);
    if (!entries.length) return null;

    let best = null;
    for (const entry of entries) {
      const info = inspectVideo(entry);
      if (!info) continue;
      if (!best) {
        best = info;
        continue;
      }
      if (info.priority !== best.priority) {
        if (info.priority > best.priority) best = info;
        continue;
      }
      // Prefer real movies (>= 60s) over short ad/preview clips (< 45s) at equal priority
      const infoLong = info.duration >= 60;
      const bestLong = best.duration >= 60;
      if (infoLong !== bestLong) {
        if (infoLong) best = info;
        continue;
      }
      if (info.area > best.area) best = info;
    }
    return best;
  }

  const NON_VIDEO_APP_HOST_RE = /(?:^|\.)(?:messenger\.com|mail\.google\.com|docs\.google\.com|sheets\.google\.com|slides\.google\.com|drive\.google\.com|calendar\.google\.com|contacts\.google\.com|maps\.google\.com|translate\.google\.com|accounts\.google\.com|chatgpt\.com|claude\.ai|gemini\.google\.com|notion\.so|slack\.com|web\.whatsapp\.com|web\.telegram\.org|github\.com|gitlab\.com|stackoverflow\.com|linkedin\.com)$/i;

  function isNonVideoAppHost() {
    try {
      const host = String((window.location && window.location.hostname) || '').toLowerCase();
      return Boolean(host && NON_VIDEO_APP_HOST_RE.test(host));
    } catch (_) {
      return false;
    }
  }

  /**
   * Detects likely embedded video player iframes on the top page (even before
   * the user presses play or before the iframe injects its <video> tag).
   */
  function detectPlayerIframes() {
    const iframes = document.querySelectorAll('iframe');
    const found = [];
    for (let i = 0; i < iframes.length; i += 1) {
      const frame = iframes[i];
      if (!frame || !frame.isConnected) continue;
      let rect = { width: 0, height: 0 };
      try { rect = frame.getBoundingClientRect(); } catch (_) { /* ignore */ }
      const w = Math.max(0, Number(rect.width) || 0);
      const h = Math.max(0, Number(rect.height) || 0);
      const area = w * h;

      let hidden = false;
      try {
        const style = window.getComputedStyle ? window.getComputedStyle(frame) : null;
        if (style && (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity || 1) === 0)) {
          hidden = true;
        }
      } catch (_) { /* ignore */ }

      const allowFs =
        frame.hasAttribute('allowfullscreen') ||
        frame.hasAttribute('webkitallowfullscreen') ||
        frame.hasAttribute('mozallowfullscreen') ||
        /fullscreen/i.test(frame.getAttribute('allow') || '');
      const src = String(frame.getAttribute('src') || frame.getAttribute('data-src') || frame.getAttribute('data-litespeed-src') || '');
      if (/recaptcha|hcaptcha|turnstile|doubleclick|googlesyndication|facebook\.com\/plugins|accounts\.google\.com|stripe\.com|paypal\.com/i.test(src)) {
        continue;
      }
      const meta = `${src} ${frame.id || ''} ${frame.className || ''} ${frame.getAttribute('name') || ''}`;
      const looksEmbedSrc = /embed|player|streamsb|sbembed|sbplay|sbfull|watchsb|streamwish|wishfast|vidhide|earnvids|filelions|vloe\.|voe\.|dood|lulu|filemoon|mixdrop|mp4|m3u8|roshy|jav|streamtape|vidsrc|vidplay|vidcloud|vidstream/i.test(meta);
      const isPlayerSized = !hidden && w >= 200 && h >= 110;

      // Catch lazy-loaded / initially-hidden embed iframes (e.g. Jav.Guru, roshy.tv) too!
      if (isPlayerSized || allowFs || looksEmbedSrc) {
        found.push({ frame, width: w, height: h, area, allowFs, src });
      }
    }
    found.sort((a, b) => b.area - a.area);
    return found;
  }

  function hasPlayerContainerHint() {
    try {
      return Boolean(document.querySelector(
        '.jwplayer, .video-js, .plyr, .dplayer, .artplayer-app, .fluid_video_wrapper, .shaka-video-container, .mejs__container, .xgplayer, .flowplayer, .bitmovinplayer-container, #video-player, .video-player, .embed-player, .video-embed, [class*="video-player"], [class*="stream-player"]'
      ));
    } catch (_) {
      return false;
    }
  }

  // =========================================================================
  // Subtitle Overlay Engine + Native VTTCue Fullscreen Fallback
  // =========================================================================
  const overlayState = {
    active: false,
    cues: [],
    settings: loadSettings(),
    trackedVideo: null,
    trackedDoc: document,
    overlayEl: null,
    textEl: null,
    fsBarEl: null,
    fsPlayerBtnEl: null,
    fsDockedToPlayer: false,
    lastFsAliveCheckAt: 0,
    fsActivityCleanup: null,
    fsActivityIdleTimer: null,
    fsBarExpanded: false,
    fsBarExpandedAt: 0,
    fsBarHideTimer: null,
    fsSearchOpen: false,
    fsSearchQuery: '',
    fsSearchLoading: false,
    fsSearchStatus: '',
    fsSearchResults: [],
    fsSearchFallback: null, // { title, detailUrl, readyTracks }
    pageQueryHint: '',
    topPageUrl: '',
    topPageTitle: '',
    renderLoopId: null,
    videoEventCleanup: null,
    lastRenderedKey: '',
    lastRenderedText: '',
    nativeTrack: null,
    nativeCue: null,
    nativeCueKey: '',
    nativeText: '',
  };

  function activeDoc() {
    return overlayState.trackedDoc || document;
  }

  function getFullscreenElement(doc = activeDoc()) {
    return doc.fullscreenElement || doc.webkitFullscreenElement || document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function isVideoElementFullscreen(doc = activeDoc()) {
    const fs = getFullscreenElement(doc);
    if (fs && fs.tagName && fs.tagName.toLowerCase() === 'video') return true;
    const v = overlayState.trackedVideo;
    if (v && (v.webkitDisplayingFullscreen === true)) return true;
    return false;
  }

  const REPLACED_FS_TAGS = new Set(['video', 'iframe', 'embed', 'object', 'img', 'canvas']);

  function isContainerFullscreenElement(el) {
    if (!el || !el.tagName) return false;
    return !REPLACED_FS_TAGS.has(String(el.tagName).toLowerCase());
  }

  function currentOverlayHost(doc = activeDoc()) {
    const fs = getFullscreenElement(doc);
    if (isContainerFullscreenElement(fs)) return fs;
    return doc.body || doc.documentElement;
  }

  function ensureOverlayStyles(doc = activeDoc()) {
    if (doc.getElementById(OVERLAY_STYLE_ID)) return;
    const style = doc.createElement('style');
    style.id = OVERLAY_STYLE_ID;
    style.textContent = `
      #${OVERLAY_ID} {
        position: fixed !important;
        left: 50% !important;
        transform: translateX(-50%) !important;
        z-index: 2147483647 !important;
        pointer-events: none !important;
        display: flex !important;
        justify-content: center !important;
        align-items: center !important;
        max-width: min(92vw, 1100px) !important;
        padding: 4px 12px !important;
        border-radius: 0 !important;
        background: transparent !important;
        color: var(--ss-text-color, #ffffff) !important;
        font-family: Arial, "Helvetica Neue", "Segoe UI", Roboto, sans-serif !important;
        font-size: var(--ss-font-size, 24px) !important;
        font-weight: 500 !important;
        line-height: 1.24 !important;
        letter-spacing: 0.01em !important;
        text-align: center !important;
        text-shadow:
          0 1px 3px rgba(0, 0, 0, 0.92),
          0 2px 6px rgba(0, 0, 0, 0.78),
          0 0 2px rgba(0, 0, 0, 0.88) !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        opacity: 0 !important;
        transition: opacity 140ms ease-out !important;
        box-sizing: border-box !important;
        unicode-bidi: plaintext !important;
      }
      #${OVERLAY_ID}.ss-backdrop-box {
        padding: 8px 16px !important;
        border-radius: 10px !important;
        background: rgba(2, 6, 5, 0.72) !important;
        backdrop-filter: blur(3px) !important;
        -webkit-backdrop-filter: blur(3px) !important;
      }
      #${OVERLAY_ID}.ss-visible {
        opacity: 1 !important;
      }
      #${OVERLAY_ID} .ss-overlay-text {
        display: inline-block !important;
        white-space: pre-line !important;
        word-break: break-word !important;
        unicode-bidi: plaintext !important;
      }
      video::cue {
        background-color: transparent !important;
        color: #ffffff !important;
        font-family: Arial, "Helvetica Neue", "Segoe UI", Roboto, sans-serif !important;
        text-shadow:
          0 1px 3px rgba(0, 0, 0, 0.92),
          0 2px 6px rgba(0, 0, 0, 0.78),
          0 0 2px rgba(0, 0, 0, 0.88) !important;
      }
      #${FS_BAR_ID} {
        position: fixed !important;
        top: max(12px, env(safe-area-inset-top, 0px)) !important;
        right: max(12px, env(safe-area-inset-right, 0px)) !important;
        z-index: 2147483647 !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: flex-end !important;
        gap: 6px !important;
        padding: 6px !important;
        border-radius: 18px !important;
        background: rgba(8, 16, 15, 0.9) !important;
        border: 1px solid rgba(53, 223, 134, 0.38) !important;
        color: #f3fff8 !important;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        font-size: 13px !important;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5) !important;
        opacity: 0.42 !important;
        transition: opacity 180ms ease !important;
        touch-action: manipulation !important;
        user-select: none !important;
        -webkit-user-select: none !important;
        max-width: calc(100vw - 24px) !important;
      }
      #${FS_BAR_ID}:not(.ss-fs-expanded) {
        border-radius: 999px !important;
      }
      #${FS_BAR_ID}.ss-fs-expanded,
      #${FS_BAR_ID}:hover {
        opacity: 1 !important;
      }
      #${FS_BAR_ID} .ss-fs-row {
        display: flex !important;
        flex-wrap: wrap !important;
        align-items: center !important;
        justify-content: flex-end !important;
        gap: 6px !important;
      }
      #${FS_BAR_ID} button {
        all: unset !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        min-width: 34px !important;
        height: 34px !important;
        padding: 0 9px !important;
        border-radius: 999px !important;
        background: rgba(255, 255, 255, 0.09) !important;
        color: #f3fff8 !important;
        font-size: 12.5px !important;
        font-weight: 600 !important;
        cursor: pointer !important;
        touch-action: manipulation !important;
        -webkit-tap-highlight-color: transparent !important;
      }
      #${FS_BAR_ID} button:active {
        background: rgba(53, 223, 134, 0.34) !important;
      }
      #${FS_BAR_ID} button.ss-fs-danger {
        background: rgba(255, 93, 108, 0.2) !important;
        color: #ff9aa3 !important;
      }
      #${FS_BAR_ID} button.ss-fs-danger:active {
        background: rgba(255, 93, 108, 0.4) !important;
      }
      #${FS_BAR_ID} button.ss-fs-swatch {
        min-width: 26px !important;
        width: 26px !important;
        height: 26px !important;
        padding: 0 !important;
        border-radius: 50% !important;
        border: 2px solid rgba(255, 255, 255, 0.25) !important;
        box-sizing: border-box !important;
      }
      #${FS_BAR_ID} button.ss-fs-swatch.active {
        border-color: #35df86 !important;
        box-shadow: 0 0 0 2px rgba(53, 223, 134, 0.45) !important;
      }
      #${FS_BAR_ID} .ss-fs-offset {
        min-width: 42px !important;
        text-align: center !important;
        font-weight: 700 !important;
        color: #35df86 !important;
        font-variant-numeric: tabular-nums !important;
      }
      #${FS_BAR_ID}.ss-fs-search-mode {
        width: min(92vw, 410px) !important;
        align-items: stretch !important;
        padding: 10px !important;
        gap: 8px !important;
      }
      #${FS_BAR_ID} .ss-fs-search-head {
        display: flex !important;
        align-items: center !important;
        gap: 6px !important;
        width: 100% !important;
      }
      #${FS_BAR_ID} .ss-fs-search-input {
        all: unset !important;
        flex: 1 1 auto !important;
        min-width: 0 !important;
        height: 36px !important;
        padding: 0 10px !important;
        border-radius: 10px !important;
        background: rgba(2, 6, 5, 0.9) !important;
        border: 1px solid rgba(53, 223, 134, 0.35) !important;
        color: #f3fff8 !important;
        font-size: 16px !important;
        box-sizing: border-box !important;
      }
      #${FS_BAR_ID} .ss-fs-lang-row {
        display: flex !important;
        align-items: center !important;
        justify-content: space-between !important;
        gap: 6px !important;
      }
      #${FS_BAR_ID} .ss-fs-lang-group {
        display: flex !important;
        align-items: center !important;
        gap: 4px !important;
      }
      #${FS_BAR_ID} button.ss-fs-chip {
        height: 28px !important;
        min-width: 36px !important;
        padding: 0 10px !important;
        font-size: 11.5px !important;
        border: 1px solid rgba(255, 255, 255, 0.14) !important;
      }
      #${FS_BAR_ID} button.ss-fs-chip.active {
        background: rgba(53, 223, 134, 0.24) !important;
        border-color: #35df86 !important;
        color: #35df86 !important;
      }
      #${FS_BAR_ID} .ss-fs-status {
        font-size: 12px !important;
        color: #9eb0a7 !important;
        line-height: 1.35 !important;
      }
      #${FS_BAR_ID} .ss-fs-results {
        display: flex !important;
        flex-direction: column !important;
        gap: 6px !important;
        max-height: 36vh !important;
        overflow-y: auto !important;
        overscroll-behavior: contain !important;
        width: 100% !important;
      }
      #${FS_BAR_ID} button.ss-fs-result-item {
        display: flex !important;
        flex-direction: column !important;
        align-items: flex-start !important;
        justify-content: center !important;
        height: auto !important;
        min-height: 44px !important;
        width: 100% !important;
        padding: 8px 10px !important;
        border-radius: 10px !important;
        background: rgba(255, 255, 255, 0.06) !important;
        border: 1px solid rgba(255, 255, 255, 0.1) !important;
        text-align: left !important;
        box-sizing: border-box !important;
        gap: 2px !important;
      }
      #${FS_BAR_ID} .ss-fs-result-title {
        font-size: 12.5px !important;
        font-weight: 700 !important;
        color: #f3fff8 !important;
        word-break: break-word !important;
      }
      #${FS_BAR_ID} .ss-fs-result-meta {
        font-size: 11px !important;
        font-weight: 500 !important;
        color: #9eb0a7 !important;
      }
      #${FS_HUD_ID} {
        position: fixed !important;
        top: 50% !important;
        left: 50% !important;
        transform: translate(-50%, -50%) !important;
        z-index: 2147483647 !important;
        pointer-events: none !important;
        display: flex !important;
        flex-direction: column !important;
        align-items: center !important;
        gap: 8px !important;
        min-width: 120px !important;
        padding: 12px 18px !important;
        border-radius: 16px !important;
        background: rgba(8, 16, 15, 0.84) !important;
        border: 1px solid rgba(53, 223, 134, 0.35) !important;
        color: #f3fff8 !important;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
        font-size: 16px !important;
        font-weight: 700 !important;
        font-variant-numeric: tabular-nums !important;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.5) !important;
        backdrop-filter: blur(6px) !important;
        -webkit-backdrop-filter: blur(6px) !important;
        opacity: 0 !important;
        transition: opacity 150ms ease-out !important;
      }
      #${FS_HUD_ID}.ss-hud-visible {
        opacity: 1 !important;
      }
      #${FS_HUD_ID}.ss-hud-left {
        left: 22% !important;
      }
      #${FS_HUD_ID}.ss-hud-right {
        left: 78% !important;
      }
      #${FS_BAR_ID}.ss-fs-docked {
        top: auto !important;
        bottom: max(62px, calc(54px + env(safe-area-inset-bottom, 0px))) !important;
        right: max(12px, env(safe-area-inset-right, 0px)) !important;
      }
      #${FS_BAR_ID}.ss-fs-idle:not(.ss-fs-expanded) {
        opacity: 0.45 !important;
        pointer-events: auto !important;
      }
      #${FS_PLAYER_BTN_ID} {
        all: unset !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        width: 36px !important;
        height: 36px !important;
        min-width: 32px !important;
        padding: 0 4px !important;
        margin: 0 2px !important;
        border-radius: 8px !important;
        color: #ffffff !important;
        opacity: 0.9 !important;
        cursor: pointer !important;
        vertical-align: middle !important;
        box-sizing: border-box !important;
        touch-action: manipulation !important;
        -webkit-tap-highlight-color: transparent !important;
        flex: 0 0 auto !important;
      }
      #${FS_PLAYER_BTN_ID}:hover,
      #${FS_PLAYER_BTN_ID}:active {
        opacity: 1 !important;
        background: rgba(255, 255, 255, 0.14) !important;
      }
      #${FS_PLAYER_BTN_ID}.ss-active {
        color: #35df86 !important;
      }
      #${FS_HUD_ID} .ss-hud-head {
        display: inline-flex !important;
        align-items: center !important;
        gap: 8px !important;
      }
      #${FS_HUD_ID} .ss-hud-sub {
        font-size: 12px !important;
        font-weight: 600 !important;
        color: #35df86 !important;
      }
      #${FS_HUD_ID} .ss-hud-bar {
        width: 112px !important;
        height: 5px !important;
        border-radius: 999px !important;
        background: rgba(255, 255, 255, 0.18) !important;
        overflow: hidden !important;
      }
      #${FS_HUD_ID} .ss-hud-fill {
        height: 100% !important;
        border-radius: 999px !important;
        background: #35df86 !important;
      }
    `;
    (doc.head || doc.documentElement).appendChild(style);
  }

  function updateCueDynamicStyle(doc = activeDoc()) {
    const s = overlayState.settings;
    let cueStyle = doc.getElementById(CUE_STYLE_ID);
    if (!cueStyle) {
      cueStyle = doc.createElement('style');
      cueStyle.id = CUE_STYLE_ID;
      (doc.head || doc.documentElement).appendChild(cueStyle);
    }
    const bg = s.backdrop === 'box' ? 'rgba(2, 6, 5, 0.72)' : 'transparent';
    cueStyle.textContent = `video::cue { color: ${s.textColor} !important; background-color: ${bg} !important; font-size: ${s.fontSize}px !important; }`;
  }

  function applyOverlayPosition() {
    const el = overlayState.overlayEl;
    if (!el) return;
    const s = overlayState.settings;
    el.style.setProperty('--ss-font-size', s.fontSize + 'px');
    el.style.setProperty('--ss-text-color', s.textColor || '#ffffff');
    el.classList.toggle('ss-backdrop-box', s.backdrop === 'box');
    updateCueDynamicStyle(activeDoc());
    if (s.position === 'top') {
      el.style.top = 'max(6vh, calc(16px + env(safe-area-inset-top)))';
      el.style.bottom = '';
      el.style.transform = 'translateX(-50%)';
    } else if (s.position === 'middle') {
      el.style.top = '50%';
      el.style.bottom = '';
      el.style.transform = 'translate(-50%, -50%)';
    } else {
      el.style.bottom = 'max(7vh, calc(20px + env(safe-area-inset-bottom)))';
      el.style.top = '';
      el.style.transform = 'translateX(-50%)';
    }
  }

  function ensureOverlayElement() {
    const doc = activeDoc();
    ensureOverlayStyles(doc);
    const host = currentOverlayHost(doc);
    if (overlayState.overlayEl && overlayState.overlayEl.isConnected) {
      if (overlayState.overlayEl.parentNode !== host) host.appendChild(overlayState.overlayEl);
      applyOverlayPosition();
      return overlayState.overlayEl;
    }
    const stale = doc.querySelectorAll('#' + OVERLAY_ID);
    stale.forEach((n) => n.remove());

    const el = doc.createElement('div');
    el.id = OVERLAY_ID;
    el.setAttribute('dir', 'auto');
    const text = doc.createElement('span');
    text.className = 'ss-overlay-text';
    text.setAttribute('dir', 'auto');
    el.appendChild(text);
    host.appendChild(el);

    overlayState.overlayEl = el;
    overlayState.textEl = text;
    applyOverlayPosition();
    return el;
  }

  function ensureNativeTrack() {
    const video = overlayState.trackedVideo;
    if (!video || typeof video.addTextTrack !== 'function') return null;
    if (overlayState.nativeTrack) {
      if (overlayState.nativeTrack.mode !== 'showing') overlayState.nativeTrack.mode = 'showing';
      return overlayState.nativeTrack;
    }
    try {
      const track = video.addTextTrack('captions', 'Sub Stream', 'en');
      track.mode = 'showing';
      overlayState.nativeTrack = track;
      return track;
    } catch (_) {
      return null;
    }
  }

  function clearNativeSubtitle() {
    const track = overlayState.nativeTrack;
    if (track && track.cues) {
      try {
        const list = Array.from(track.cues);
        for (const cue of list) track.removeCue(cue);
      } catch (_) { /* ignore */ }
    }
    overlayState.nativeCue = null;
    overlayState.nativeText = '';
  }

  function nativeCueLinePercent() {
    const pos = overlayState.settings.position;
    if (pos === 'top') return 8;
    if (pos === 'middle') return 50;
    return 90;
  }

  function showNativeSubtitle(text, activeCue) {
    if (!isVideoElementFullscreen() || !overlayState.trackedVideo) {
      clearNativeSubtitle();
      return;
    }
    const track = ensureNativeTrack();
    if (!track) return;
    const clean = String(text || '').trim();
    if (!clean) {
      clearNativeSubtitle();
      return;
    }
    const now = Number(overlayState.trackedVideo.currentTime) || 0;
    const delayMs = Number(overlayState.settings.delayMs) || 0;
    const cueStartS = activeCue && Number.isFinite(activeCue.startMs)
      ? Math.max(0, (activeCue.startMs + delayMs) / 1000)
      : Math.max(0, now - 0.05);
    const cueEndS = activeCue && Number.isFinite(activeCue.endMs)
      ? Math.max(cueStartS + 0.1, (activeCue.endMs + delayMs) / 1000)
      : now + 3;
    const cueKey = `${activeCue ? activeCue.key : ''}:${cueStartS.toFixed(2)}:${cueEndS.toFixed(2)}`;

    if (overlayState.nativeCue && overlayState.nativeCueKey === cueKey && overlayState.nativeText === clean) {
      return;
    }

    clearNativeSubtitle();
    const view = activeDoc().defaultView || window;
    const CueCtor = view.VTTCue || window.VTTCue || view.TextTrackCue || window.TextTrackCue;
    if (typeof CueCtor !== 'function') return;
    try {
      // Use exact cue start/end times so native fullscreen automatically clears
      // the subtitle at the exact end of dialogue even if rAF is throttled on Android.
      const cue = new CueCtor(cueStartS, cueEndS, clean);
      if ('snapToLines' in cue) cue.snapToLines = false;
      cue.line = nativeCueLinePercent();
      if ('position' in cue) cue.position = 50;
      if ('size' in cue) cue.size = 90;
      if ('align' in cue) cue.align = 'center';
      track.addCue(cue);
      overlayState.nativeCue = cue;
      overlayState.nativeCueKey = cueKey;
      overlayState.nativeText = clean;
    } catch (_) {
      overlayState.nativeCue = null;
      overlayState.nativeCueKey = '';
      overlayState.nativeText = '';
    }
  }

  function hideOverlayText() {
    if (overlayState.overlayEl) overlayState.overlayEl.classList.remove('ss-visible');
    if (overlayState.textEl) overlayState.textEl.textContent = '';
    overlayState.lastRenderedKey = '';
    overlayState.lastRenderedText = '';
    clearNativeSubtitle();
  }

  // ---- Pure DOM & SVG Helpers (zero innerHTML, Trusted Types safe) ----------
  function createUiEl(doc, tag, props, children) {
    const node = doc.createElement(tag);
    if (props) {
      for (const key of Object.keys(props)) {
        const val = props[key];
        if (val === undefined || val === null) continue;
        if (key === 'className') node.className = val;
        else if (key === 'text') node.textContent = val;
        else if (key === 'hidden') node.hidden = Boolean(val);
        else if (key === 'disabled') node.disabled = Boolean(val);
        else if (key === 'style' && typeof val === 'string') node.style.cssText = val;
        else if (key === 'dataset' && typeof val === 'object') {
          for (const dk of Object.keys(val)) node.dataset[dk] = String(val[dk]);
        } else {
          node.setAttribute(key, String(val));
        }
      }
    }
    if (Array.isArray(children)) {
      for (const child of children) {
        if (child == null) continue;
        node.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
      }
    }
    return node;
  }

  function createSvgIcon(doc, name, size = 18) {
    const NS = 'http://www.w3.org/2000/svg';
    const make = (tag, attrs) => {
      const el = typeof doc.createElementNS === 'function'
        ? doc.createElementNS(NS, tag)
        : doc.createElement(tag);
      for (const k of Object.keys(attrs || {})) el.setAttribute(k, String(attrs[k]));
      return el;
    };
    const svg = make('svg', {
      viewBox: '0 0 24 24',
      width: size,
      height: size,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': '2',
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    });
    svg.style.display = 'block';
    svg.style.flex = '0 0 auto';

    if (name === 'sun') {
      svg.appendChild(make('circle', { cx: 12, cy: 12, r: 4 }));
      const rays = [
        [12, 2, 12, 4], [12, 20, 12, 22], [4.93, 4.93, 6.34, 6.34], [17.66, 17.66, 19.07, 19.07],
        [2, 12, 4, 12], [20, 12, 22, 12], [4.93, 19.07, 6.34, 17.66], [17.66, 6.34, 19.07, 4.93],
      ];
      for (const [x1, y1, x2, y2] of rays) svg.appendChild(make('line', { x1, y1, x2, y2 }));
    } else if (name === 'volume') {
      svg.appendChild(make('polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5', fill: 'currentColor', stroke: 'none' }));
      svg.appendChild(make('path', { d: 'M15.54 8.46a5 5 0 0 1 0 7.07' }));
      svg.appendChild(make('path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' }));
    } else if (name === 'mute') {
      svg.appendChild(make('polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5', fill: 'currentColor', stroke: 'none' }));
      svg.appendChild(make('line', { x1: 22, y1: 9, x2: 16, y2: 15 }));
      svg.appendChild(make('line', { x1: 16, y1: 9, x2: 22, y2: 15 }));
    } else if (name === 'rewind') {
      svg.appendChild(make('polyline', { points: '11 17 6 12 11 7' }));
      svg.appendChild(make('polyline', { points: '18 17 13 12 18 7' }));
    } else if (name === 'forward') {
      svg.appendChild(make('polyline', { points: '13 17 18 12 13 7' }));
      svg.appendChild(make('polyline', { points: '6 17 11 12 6 7' }));
    } else if (name === 'cc') {
      svg.appendChild(make('rect', { x: 2, y: 4, width: 20, height: 16, rx: 3 }));
      svg.appendChild(make('path', { d: 'M10 9.5a2.5 2.5 0 1 0 0 5' }));
      svg.appendChild(make('path', { d: 'M17 9.5a2.5 2.5 0 1 0 0 5' }));
    } else if (name === 'close') {
      svg.appendChild(make('line', { x1: 18, y1: 6, x2: 6, y2: 18 }));
      svg.appendChild(make('line', { x1: 6, y1: 6, x2: 18, y2: 18 }));
    } else if (name === 'search') {
      svg.appendChild(make('circle', { cx: 11, cy: 11, r: 7 }));
      svg.appendChild(make('line', { x1: 21, y1: 21, x2: 16.65, y2: 16.65 }));
    } else if (name === 'play') {
      svg.appendChild(make('polygon', { points: '6 4 20 12 6 20 6 4', fill: 'currentColor', stroke: 'none' }));
    } else if (name === 'pause') {
      svg.appendChild(make('rect', { x: 6, y: 4, width: 4, height: 16, rx: 1, fill: 'currentColor', stroke: 'none' }));
      svg.appendChild(make('rect', { x: 14, y: 4, width: 4, height: 16, rx: 1, fill: 'currentColor', stroke: 'none' }));
    } else if (name === 'fullscreen') {
      svg.appendChild(make('polyline', { points: '14 4 20 4 20 10' }));
      svg.appendChild(make('polyline', { points: '10 20 4 20 4 14' }));
      svg.appendChild(make('line', { x1: 20, y1: 4, x2: 14, y2: 10 }));
      svg.appendChild(make('line', { x1: 4, y1: 20, x2: 10, y2: 14 }));
    } else if (name === 'settings') {
      svg.appendChild(make('circle', { cx: 12, cy: 12, r: 3 }));
      svg.appendChild(make('path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }));
    } else if (name === 'exitfs') {
      svg.appendChild(make('polyline', { points: '4 14 10 14 10 20' }));
      svg.appendChild(make('polyline', { points: '20 10 14 10 14 4' }));
      svg.appendChild(make('line', { x1: 14, y1: 10, x2: 21, y2: 3 }));
      svg.appendChild(make('line', { x1: 3, y1: 21, x2: 10, y2: 14 }));
    } else if (name === 'lock') {
      svg.appendChild(make('rect', { x: 4, y: 11, width: 16, height: 10, rx: 2 }));
      svg.appendChild(make('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }));
    } else if (name === 'unlock') {
      svg.appendChild(make('rect', { x: 4, y: 11, width: 16, height: 10, rx: 2 }));
      svg.appendChild(make('path', { d: 'M8 11V7a4 4 0 0 1 7.8-1' }));
    } else if (name === 'fit') {
      svg.appendChild(make('rect', { x: 3, y: 5, width: 18, height: 14, rx: 2 }));
      svg.appendChild(make('polyline', { points: '8 9 11 9 11 12' }));
      svg.appendChild(make('polyline', { points: '16 15 13 15 13 12' }));
    } else if (name === 'rotate') {
      svg.appendChild(make('polyline', { points: '23 4 23 10 17 10' }));
      svg.appendChild(make('path', { d: 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10' }));
    } else if (name === 'gear') {
      svg.appendChild(make('circle', { cx: 12, cy: 12, r: 3 }));
      svg.appendChild(make('path', { d: 'M12 2.5v3M12 18.5v3M4.4 4.4l2.1 2.1M17.5 17.5l2.1 2.1M2.5 12h3M18.5 12h3M4.4 19.6l2.1-2.1M17.5 6.5l2.1-2.1' }));
      svg.appendChild(make('circle', { cx: 12, cy: 12, r: 6.6 }));
    } else if (name === 'orient') {
      svg.appendChild(make('rect', { x: 3, y: 9, width: 13, height: 10, rx: 2 }));
      svg.appendChild(make('path', { d: 'M10 5.5h4.5A4.5 4.5 0 0 1 19 10v1' }));
      svg.appendChild(make('polyline', { points: '16.8 8.8 19 11 21.2 8.8' }));
    } else if (name === 'sliders') {
      svg.appendChild(make('line', { x1: 4, y1: 21, x2: 4, y2: 14 }));
      svg.appendChild(make('line', { x1: 4, y1: 10, x2: 4, y2: 3 }));
      svg.appendChild(make('line', { x1: 12, y1: 21, x2: 12, y2: 12 }));
      svg.appendChild(make('line', { x1: 12, y1: 8, x2: 12, y2: 3 }));
      svg.appendChild(make('line', { x1: 20, y1: 21, x2: 20, y2: 16 }));
      svg.appendChild(make('line', { x1: 20, y1: 12, x2: 20, y2: 3 }));
      svg.appendChild(make('line', { x1: 1, y1: 14, x2: 7, y2: 14 }));
      svg.appendChild(make('line', { x1: 9, y1: 8, x2: 15, y2: 8 }));
      svg.appendChild(make('line', { x1: 17, y1: 16, x2: 23, y2: 16 }));
    } else if (name === 'monitor') {
      svg.appendChild(make('rect', { x: 2, y: 3, width: 20, height: 14, rx: 2 }));
      svg.appendChild(make('line', { x1: 8, y1: 21, x2: 16, y2: 21 }));
      svg.appendChild(make('line', { x1: 12, y1: 17, x2: 12, y2: 21 }));
    } else if (name === 'prev') {
      svg.appendChild(make('polygon', { points: '19 20 9 12 19 4 19 20', fill: 'currentColor', stroke: 'none' }));
      svg.appendChild(make('line', { x1: 5, y1: 19, x2: 5, y2: 5 }));
    } else if (name === 'next') {
      svg.appendChild(make('polygon', { points: '5 4 15 12 5 20 5 4', fill: 'currentColor', stroke: 'none' }));
      svg.appendChild(make('line', { x1: 19, y1: 5, x2: 19, y2: 19 }));
    } else if (name === 'skipback') {
      svg.appendChild(make('path', { d: 'M1 4v6h6' }));
      svg.appendChild(make('path', { d: 'M3.51 15a9 9 0 1 0 2.13-9.36L1 10' }));
    } else if (name === 'skipfwd') {
      svg.appendChild(make('path', { d: 'M23 4v6h-6' }));
      svg.appendChild(make('path', { d: 'M20.49 15a9 9 0 1 1-2.12-9.36L23 10' }));
    } else if (name === 'check') {
      svg.appendChild(make('polyline', { points: '20 6 9 17 4 12' }));
    } else if (name === 'stats') {
      svg.appendChild(make('path', { d: 'M12 14l4-4' }));
      svg.appendChild(make('path', { d: 'M3.34 19a10 10 0 1 1 17.32 0' }));
    } else if (name === 'history') {
      svg.appendChild(make('path', { d: 'M3 12a9 9 0 1 0 3-6.7L3 8' }));
      svg.appendChild(make('polyline', { points: '3 3 3 8 8 8' }));
      svg.appendChild(make('polyline', { points: '12 7 12 12 15.5 14' }));
    } else if (name === 'download') {
      svg.appendChild(make('path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }));
      svg.appendChild(make('polyline', { points: '7 10 12 15 17 10' }));
      svg.appendChild(make('line', { x1: 12, y1: 15, x2: 12, y2: 3 }));
    }
    return svg;
  }

  function createSkipButtonContent(doc, dir, seconds) {
    const wrap = doc.createElement('span');
    wrap.className = 'ss-up-skip-face';
    wrap.appendChild(createSvgIcon(doc, dir === 'back' ? 'skipback' : 'skipfwd', 26));
    const num = doc.createElement('span');
    num.className = 'ss-up-skip-num';
    num.textContent = String(seconds);
    wrap.appendChild(num);
    return wrap;
  }

  // ---- Container-Fullscreen Player Control-Bar CC & Quick Popover ----------
  const PLAYER_CONTROL_TARGETS = [
    { bar: '.jw-button-container', before: '.jw-icon-fullscreen' },
    { bar: '.vjs-control-bar', before: '.vjs-fullscreen-control' },
    { bar: '.plyr__controls', before: '[data-plyr="fullscreen"]' },
    { bar: '.ytp-right-controls', before: '.ytp-fullscreen-button' },
    { bar: '.art-controls-right', before: '.art-control-fullscreen' },
    { bar: '.dplayer-icons-right', before: '.dplayer-full' },
    { bar: '.fluid_controls_right', before: '.fluid_button_fullscreen' },
    { bar: '.shaka-controls-button-panel', before: '.shaka-fullscreen-button' },
    { bar: '.media-control-right-panel', before: '[data-fullscreen]' },
    { bar: '.mejs__controls', before: '.mejs__fullscreen-button' },
    { bar: '.xgplayer-controls', before: '.xgplayer-fullscreen' },
    { bar: '.fp-controls', before: '.fp-fullscreen' },
    { bar: '.bmpui-ui-controlbar', before: '.bmpui-ui-fullscreentogglebutton' },
    { bar: 'media-control-bar', before: 'media-fullscreen-button' },
  ];

  function isElementVisiblyShown(el, root) {
    if (!el || !el.isConnected) return false;
    try {
      // Walk up ancestors to root so bars inside display:none / visibility:hidden parents are rejected.
      let cur = el;
      let steps = 0;
      while (cur && steps < 18) {
        if (window.getComputedStyle) {
          const style = window.getComputedStyle(cur);
          if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
        }
        if (cur === root || cur.tagName === 'BODY' || cur.tagName === 'HTML') break;
        cur = cur.parentNode;
        steps += 1;
      }
      // In real browsers (elements implementing getClientRects), reject display:none ancestors,
      // 0x0 / collapsed bars, or buttons clipped/pushed completely outside the fullscreen root.
      if (typeof el.getClientRects === 'function') {
        const rects = el.getClientRects();
        if (!rects || rects.length === 0) return false;
        if (root && typeof root.getBoundingClientRect === 'function' && typeof el.getBoundingClientRect === 'function') {
          const rootRect = root.getBoundingClientRect();
          if (rootRect && rootRect.width > 0 && rootRect.height > 0) {
            const r = el.getBoundingClientRect();
            if (!r || r.width < 14 || r.height < 14) return false;
            if (r.right <= rootRect.left || r.left >= rootRect.right || r.bottom <= rootRect.top || r.top >= rootRect.bottom) {
              return false;
            }
          }
        }
      }
    } catch (_) { /* ignore */ }
    return true;
  }

  function findGenericFullscreenControlBar(fs) {
    if (!fs || typeof fs.querySelectorAll !== 'function') return null;
    let fsRect = { top: 0, height: 0 };
    try { fsRect = fs.getBoundingClientRect(); } catch (_) { /* ignore */ }
    const candidates = fs.querySelectorAll('button, [role="button"]');
    const limit = Math.min(candidates.length, 120);
    for (let i = 0; i < limit; i += 1) {
      const btn = candidates[i];
      if (!isElementVisiblyShown(btn, fs)) continue;
      if (btn.id === FS_PLAYER_BTN_ID) continue;
      if (typeof btn.closest === 'function' && btn.closest(`#${FS_BAR_ID}, #${UI_HOST_ID}`)) continue;

      const hint = [
        btn.getAttribute('aria-label') || '',
        btn.getAttribute('title') || '',
        btn.getAttribute('data-title') || '',
        btn.getAttribute('data-tooltip') || '',
        btn.className || '',
      ].join(' ');
      if (!/full[\s_-]?screen|maximize/i.test(hint)) continue;

      const parent = btn.parentNode;
      if (!parent || !isElementVisiblyShown(parent, fs) || parent === fs || parent.tagName === 'BODY' || parent.tagName === 'HTML') continue;

      if (fsRect.height > 0 && typeof btn.getBoundingClientRect === 'function') {
        try {
          const r = btn.getBoundingClientRect();
          if (r.height > 0 && r.top < fsRect.top + fsRect.height * 0.65) continue;
        } catch (_) { /* ignore */ }
      }
      return { bar: parent, before: btn };
    }
    return null;
  }

  function findPlayerControlBar(fs) {
    if (!fs || typeof fs.querySelector !== 'function') return null;
    for (const spec of PLAYER_CONTROL_TARGETS) {
      try {
        const bars = typeof fs.querySelectorAll === 'function' ? fs.querySelectorAll(spec.bar) : [];
        const list = bars && bars.length ? bars : [fs.querySelector(spec.bar)].filter(Boolean);
        for (const bar of list) {
          if (!isElementVisiblyShown(bar, fs)) continue;
          const before = spec.before && typeof bar.querySelector === 'function' ? bar.querySelector(spec.before) : null;
          if (before && before.parentNode && before.parentNode !== bar) {
            // Avoid NotFoundError when `before` is wrapped in a nested group inside `bar`
            if (isElementVisiblyShown(before.parentNode, fs) && before.parentNode !== fs) {
              return { bar: before.parentNode, before };
            }
            return { bar, before: null };
          }
          return { bar, before };
        }
      } catch (_) { /* ignore */ }
    }
    return findGenericFullscreenControlBar(fs);
  }

  function clearFsActivitySync() {
    if (overlayState.fsActivityIdleTimer) {
      clearTimeout(overlayState.fsActivityIdleTimer);
      overlayState.fsActivityIdleTimer = null;
    }
    if (overlayState.fsActivityCleanup) {
      overlayState.fsActivityCleanup();
      overlayState.fsActivityCleanup = null;
    }
  }

  function bindFsActivitySync(fs) {
    clearFsActivitySync();
    if (!fs || typeof fs.addEventListener !== 'function') return;
    const wake = () => {
      if (overlayState.fsBarEl) overlayState.fsBarEl.classList.remove('ss-fs-idle');
      if (overlayState.fsActivityIdleTimer) clearTimeout(overlayState.fsActivityIdleTimer);
      overlayState.fsActivityIdleTimer = setTimeout(() => {
        if (overlayState.fsBarEl && !overlayState.fsBarExpanded) {
          overlayState.fsBarEl.classList.add('ss-fs-idle');
        }
      }, 3500);
    };
    const events = ['touchstart', 'pointerdown', 'mousemove'];
    for (const ev of events) fs.addEventListener(ev, wake, { capture: true, passive: true });
    overlayState.fsActivityCleanup = () => {
      if (typeof fs.removeEventListener === 'function') {
        for (const ev of events) fs.removeEventListener(ev, wake, true);
      }
    };
    wake();
  }

  function removeFsBar() {
    clearFsActivitySync();
    if (overlayState.fsBarHideTimer) {
      clearTimeout(overlayState.fsBarHideTimer);
      overlayState.fsBarHideTimer = null;
    }
    if (overlayState.fsPlayerBtnEl) {
      overlayState.fsPlayerBtnEl.remove();
      overlayState.fsPlayerBtnEl = null;
    }
    if (overlayState.fsBarEl) {
      overlayState.fsBarEl.remove();
      overlayState.fsBarEl = null;
    }
    overlayState.fsDockedToPlayer = false;
    overlayState.fsBarExpanded = false;
    overlayState.fsSearchOpen = false;
  }

  function scheduleFsBarCollapse() {
    if (overlayState.fsBarHideTimer) clearTimeout(overlayState.fsBarHideTimer);
    if (overlayState.fsSearchOpen) return; // Never auto-collapse while searching in fullscreen!
    overlayState.fsBarHideTimer = setTimeout(() => {
      overlayState.fsBarExpanded = false;
      renderFsBar();
    }, 7000);
  }

  function currentAutoQueryHint() {
    if (overlayState.pageQueryHint) return overlayState.pageQueryHint;
    if (IS_TOP) return extractPageSearchQuery();
    return '';
  }

  async function runFsSubtitleSearch(queryInput) {
    const q = String(queryInput != null ? queryInput : overlayState.fsSearchQuery).trim();
    overlayState.fsSearchQuery = q;
    overlayState.fsSearchFallback = null;
    if (!q) {
      overlayState.fsSearchStatus = 'Enter a movie code or title.';
      overlayState.fsSearchResults = [];
      renderFsBar();
      return;
    }
    overlayState.fsSearchLoading = true;
    overlayState.fsSearchStatus = `Searching Subtitle Cat for "${q}"...`;
    renderFsBar();
    try {
      const res = await searchSubtitleCat(q);
      overlayState.fsSearchResults = res.results || [];
      overlayState.fsSearchStatus = overlayState.fsSearchResults.length
        ? `${overlayState.fsSearchResults.length} match(es) found. Tap one to sync.`
        : `No subtitles found for "${q}". Try a shorter title or code.`;
    } catch (err) {
      overlayState.fsSearchResults = [];
      overlayState.fsSearchStatus = err && err.message ? err.message : 'Subtitle Cat search failed.';
    } finally {
      overlayState.fsSearchLoading = false;
      renderFsBar();
    }
  }

  async function applyDownloadedSubtitleInFs(downloaded) {
    if (IS_TOP) {
      topController.loadSubtitleText(downloaded.fileName, downloaded.text, false, true);
    } else {
      startOverlaySession(downloaded.cues, overlayState.settings);
      postToTop({
        type: 'frame:subtitle-loaded',
        frameId: FRAME_ID,
        fileName: downloaded.fileName,
        text: downloaded.text,
      });
      postToTop({ type: 'frame:sync-state', frameId: FRAME_ID, active: true, ok: true });
    }
    overlayState.fsSearchOpen = false;
    overlayState.fsSearchFallback = null;
    overlayState.fsBarExpanded = false;
    renderFsBar();
  }

  async function loadFsSubtitleTrack(track) {
    overlayState.fsSearchLoading = true;
    overlayState.fsSearchStatus = `Downloading ${track.label}...`;
    renderFsBar();
    try {
      const downloaded = await downloadSubtitleCatTrack(track);
      await applyDownloadedSubtitleInFs(downloaded);
    } catch (err) {
      overlayState.fsSearchStatus = err && err.message ? err.message : 'Failed to load subtitle track.';
      overlayState.fsSearchLoading = false;
      renderFsBar();
    }
  }

  async function selectFsSubtitleResult(result) {
    const pref = overlayState.settings.searchLang || 'en';
    overlayState.fsSearchLoading = true;
    overlayState.fsSearchFallback = null;
    overlayState.fsSearchStatus = `Checking tracks for ${result.title}...`;
    renderFsBar();
    try {
      const detail = await inspectSubtitleCatResult(result, pref);
      if (shouldAutoSelectBestSub() && detail.picked) {
        overlayState.fsSearchStatus = `Downloading ${detail.picked.label}...`;
        renderFsBar();
        const downloaded = await downloadSubtitleCatTrack(detail.picked);
        await applyDownloadedSubtitleInFs(downloaded);
        return;
      }
      overlayState.fsSearchFallback = {
        title: result.title,
        detailUrl: detail.detailUrl,
        readyTracks: detail.readyTracks || [],
      };
      overlayState.fsSearchStatus = detail.picked && !shouldAutoSelectBestSub()
        ? `Pick a track (${(detail.readyTracks || []).length} found):`
        : `${subtitleCatLangLabel(pref)} is not pre-generated yet. Pick an available track or open Subtitle Cat:`;
    } catch (err) {
      overlayState.fsSearchStatus = err && err.message ? err.message : 'Could not fetch subtitle details.';
    } finally {
      overlayState.fsSearchLoading = false;
      renderFsBar();
    }
  }

  function updateSettingsFromFsBar(partial) {
    overlayState.settings = sanitizeSettings({ ...overlayState.settings, ...(partial || {}) });
    applyOverlayPosition();
    renderFsBar();
    scheduleFsBarCollapse();
    renderOverlayTick();

    if (IS_TOP) {
      topController.applySettingsFromExternal(partial);
    } else {
      postToTop({ type: 'frame:settings-adjusted', frameId: FRAME_ID, partial });
    }
  }

  function nudgeDelayFromFsBar(deltaMs) {
    const nextDelay = Math.round(clamp(overlayState.settings.delayMs + deltaMs, MIN_DELAY_MS, MAX_DELAY_MS, 0));
    updateSettingsFromFsBar({ delayMs: nextDelay });
  }

  function createLightDomFilePicker(onFileSelected) {
    const doc = activeDoc();
    const mount = doc.body || doc.documentElement;
    if (!mount) return null;
    let input = doc.getElementById(LIGHT_FILE_INPUT_ID);
    if (!input) {
      input = doc.createElement('input');
      input.type = 'file';
      input.id = LIGHT_FILE_INPUT_ID;
      // Intentionally omit `accept` so Android Edge always opens the full Files app
      // where .srt and .vtt downloads are selectable instead of grayed out.
      input.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0.01;pointer-events:none;';
      mount.appendChild(input);
    }
    input.onchange = async () => {
      const file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      await onFileSelected(file);
    };
    return input;
  }

  function renderFsBar() {
    // Unified Player owns CC in its dock — never stack the old floating FS CC on top.
    if (typeof unifiedPlayer !== 'undefined' && unifiedPlayer.active) {
      removeFsBar();
      return;
    }
    if (IS_TOP && typeof topController !== 'undefined' && topController.takeoverActive) {
      removeFsBar();
      return;
    }
    const doc = activeDoc();
    const fs = getFullscreenElement(doc);
    // Show inside fullscreen containers whenever a video exists (top frame OR child iframe),
    // even before subtitles are loaded, so users can search/load directly in fullscreen!
    const isContainerFs = isContainerFullscreenElement(fs);
    const shouldShow = isContainerFs && (overlayState.active || Boolean(pickPrimaryVideoInfo()));
    if (!shouldShow) {
      removeFsBar();
      return;
    }
    ensureOverlayStyles(doc);

    // Dock into the player's own control bar only. No floating top-right CC overlay —
    // mobile uses Unified Player / expand pill instead (floating CC was covering the HUD).
    let controlTarget = findPlayerControlBar(fs);
    overlayState.fsDockedToPlayer = Boolean(controlTarget);

    if (!controlTarget) {
      removeFsBar();
      return;
    }

    clearFsActivitySync();
    if (!overlayState.fsPlayerBtnEl || !overlayState.fsPlayerBtnEl.isConnected || overlayState.fsPlayerBtnEl.parentNode !== controlTarget.bar) {
      if (overlayState.fsPlayerBtnEl) overlayState.fsPlayerBtnEl.remove();
      const playerBtn = doc.createElement('button');
      playerBtn.type = 'button';
      playerBtn.id = FS_PLAYER_BTN_ID;
      playerBtn.title = overlayState.active ? 'Sub Stream controls' : 'Load .srt/.vtt subtitle';
      playerBtn.setAttribute('aria-label', 'Sub Stream captions');
      playerBtn.appendChild(createSvgIcon(doc, 'cc', 20));
      playerBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        overlayState.fsBarExpanded = !overlayState.fsBarExpanded;
        if (overlayState.fsBarExpanded) overlayState.fsBarExpandedAt = Date.now();
        renderFsBar();
        if (overlayState.fsBarExpanded) scheduleFsBarCollapse();
      });
      try {
        if (controlTarget.before && controlTarget.before.parentNode === controlTarget.bar && typeof controlTarget.bar.insertBefore === 'function') {
          controlTarget.bar.insertBefore(playerBtn, controlTarget.before);
        } else {
          controlTarget.bar.appendChild(playerBtn);
        }
      } catch (_) {
        try { controlTarget.bar.appendChild(playerBtn); } catch (__) { /* ignore */ }
      }
      overlayState.fsPlayerBtnEl = playerBtn;
    }

    // If the player's CSS hides the docked button, do not fall back to a floating overlay.
    if (!overlayState.fsPlayerBtnEl.isConnected || !isElementVisiblyShown(overlayState.fsPlayerBtnEl, fs)) {
      removeFsBar();
      return;
    }

    overlayState.fsPlayerBtnEl.classList.toggle('ss-active', Boolean(overlayState.active));

    // When docked and collapsed, keep only the in-bar button (no floating popover host).
    if (!overlayState.fsBarExpanded) {
      if (overlayState.fsBarEl) {
        overlayState.fsBarEl.remove();
        overlayState.fsBarEl = null;
      }
      return;
    }

    if (!overlayState.fsBarEl || !overlayState.fsBarEl.isConnected || overlayState.fsBarEl.parentNode !== fs) {
      if (overlayState.fsBarEl) overlayState.fsBarEl.remove();
      const bar = doc.createElement('div');
      bar.id = FS_BAR_ID;
      fs.appendChild(bar);
      overlayState.fsBarEl = bar;
    }

    const bar = overlayState.fsBarEl;
    bar.classList.toggle('ss-fs-expanded', overlayState.fsBarExpanded);
    bar.classList.toggle('ss-fs-docked', overlayState.fsDockedToPlayer);
    bar.classList.toggle('ss-fs-search-mode', overlayState.fsBarExpanded && overlayState.fsSearchOpen);
    bar.classList.remove('ss-fs-idle');
    bar.textContent = '';

    if (!overlayState.fsBarExpanded) {
      const toggleBtn = doc.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.appendChild(createSvgIcon(doc, 'cc', 18));
      toggleBtn.title = overlayState.active ? 'Adjust subtitle settings' : 'Load .srt/.vtt subtitle';
      toggleBtn.setAttribute('aria-label', 'Sub Stream captions');
      toggleBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        overlayState.fsBarExpanded = true;
        overlayState.fsBarExpandedAt = Date.now();
        renderFsBar();
        scheduleFsBarCollapse();
      });
      bar.appendChild(toggleBtn);
      return;
    }

    // ---- Fullscreen Direct Subtitle Search View ----------------------------
    if (overlayState.fsSearchOpen) {
      if (overlayState.fsBarHideTimer) {
        clearTimeout(overlayState.fsBarHideTimer);
        overlayState.fsBarHideTimer = null;
      }
      const head = doc.createElement('div');
      head.className = 'ss-fs-search-head';

      const input = doc.createElement('input');
      input.type = 'search';
      input.className = 'ss-fs-search-input';
      input.placeholder = 'Code or movie title...';
      input.value = overlayState.fsSearchQuery;
      ['keydown', 'keyup', 'keypress'].forEach((ev) => {
        input.addEventListener(ev, (e) => {
          e.stopPropagation();
          if (ev === 'keydown' && e.key === 'Enter') {
            e.preventDefault();
            runFsSubtitleSearch(input.value);
          }
        });
      });
      input.addEventListener('input', () => {
        overlayState.fsSearchQuery = input.value;
      });
      head.appendChild(input);

      const goBtn = doc.createElement('button');
      goBtn.type = 'button';
      goBtn.textContent = 'Go';
      goBtn.disabled = overlayState.fsSearchLoading;
      goBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        runFsSubtitleSearch(input.value);
      });
      head.appendChild(goBtn);

      const backBtn = doc.createElement('button');
      backBtn.type = 'button';
      backBtn.textContent = 'Back';
      backBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        overlayState.fsSearchOpen = false;
        overlayState.fsSearchFallback = null;
        renderFsBar();
        scheduleFsBarCollapse();
      });
      head.appendChild(backBtn);

      const closeSearchBtn = doc.createElement('button');
      closeSearchBtn.type = 'button';
      closeSearchBtn.setAttribute('aria-label', 'Close');
      closeSearchBtn.appendChild(createSvgIcon(doc, 'close', 16));
      closeSearchBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        overlayState.fsSearchOpen = false;
        overlayState.fsBarExpanded = false;
        renderFsBar();
      });
      head.appendChild(closeSearchBtn);
      bar.appendChild(head);

      const langRow = doc.createElement('div');
      langRow.className = 'ss-fs-lang-row';
      const langLabel = doc.createElement('span');
      langLabel.className = 'ss-fs-status';
      langLabel.textContent = 'Subtitle Cat';
      langRow.appendChild(langLabel);

      const langGroup = doc.createElement('div');
      langGroup.className = 'ss-fs-lang-group';
      for (const item of [{ code: 'en', label: 'EN' }, { code: 'tl', label: 'FIL' }, { code: 'orig', label: 'ORIG' }]) {
        const chip = doc.createElement('button');
        chip.type = 'button';
        chip.className = 'ss-fs-chip' + (overlayState.settings.searchLang === item.code ? ' active' : '');
        chip.textContent = item.label;
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          updateSettingsFromFsBar({ searchLang: item.code });
        });
        langGroup.appendChild(chip);
      }
      langRow.appendChild(langGroup);
      bar.appendChild(langRow);

      if (overlayState.fsSearchStatus) {
        const statusEl = doc.createElement('div');
        statusEl.className = 'ss-fs-status';
        statusEl.textContent = overlayState.fsSearchStatus;
        bar.appendChild(statusEl);
      }

      if (overlayState.fsSearchFallback) {
        const fbRow = doc.createElement('div');
        fbRow.className = 'ss-fs-row';
        for (const track of overlayState.fsSearchFallback.readyTracks.slice(0, 6)) {
          const tBtn = doc.createElement('button');
          tBtn.type = 'button';
          tBtn.className = 'ss-fs-chip';
          tBtn.textContent = track.label;
          tBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            loadFsSubtitleTrack(track);
          });
          fbRow.appendChild(tBtn);
        }
        const openBtn = doc.createElement('button');
        openBtn.type = 'button';
        openBtn.className = 'ss-fs-chip active';
        openBtn.textContent = 'Open Page';
        openBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          try { window.open(overlayState.fsSearchFallback.detailUrl, '_blank', 'noopener'); } catch (_) { /* ignore */ }
        });
        fbRow.appendChild(openBtn);
        bar.appendChild(fbRow);
      }

      if (overlayState.fsSearchResults.length) {
        const list = doc.createElement('div');
        list.className = 'ss-fs-results';
        for (const item of overlayState.fsSearchResults) {
          const rBtn = doc.createElement('button');
          rBtn.type = 'button';
          rBtn.className = 'ss-fs-result-item';
          rBtn.disabled = overlayState.fsSearchLoading;
          const titleSpan = doc.createElement('span');
          titleSpan.className = 'ss-fs-result-title';
          titleSpan.textContent = item.title;
          rBtn.appendChild(titleSpan);

          const metaParts = [item.size, item.languages, item.sourceNote].filter(Boolean);
          if (metaParts.length) {
            const metaSpan = doc.createElement('span');
            metaSpan.className = 'ss-fs-result-meta';
            metaSpan.textContent = metaParts.join(' • ');
            rBtn.appendChild(metaSpan);
          }
          rBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            selectFsSubtitleResult(item);
          });
          list.appendChild(rBtn);
        }
        bar.appendChild(list);
      }
      return;
    }

    const row1 = doc.createElement('div');
    row1.className = 'ss-fs-row';

    const searchBtn = doc.createElement('button');
    searchBtn.type = 'button';
    searchBtn.title = 'Search Subtitle Cat';
    searchBtn.appendChild(createSvgIcon(doc, 'search', 14));
    const searchLbl = doc.createElement('span');
    searchLbl.style.marginLeft = '5px';
    searchLbl.textContent = 'Search';
    searchBtn.appendChild(searchLbl);
    searchBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      overlayState.fsSearchOpen = true;
      overlayState.fsSearchFallback = null;
      if (!overlayState.fsSearchQuery) {
        overlayState.fsSearchQuery = currentAutoQueryHint();
      }
      renderFsBar();
      if (overlayState.fsSearchQuery && !overlayState.fsSearchResults.length) {
        runFsSubtitleSearch(overlayState.fsSearchQuery);
      }
    });
    row1.appendChild(searchBtn);

    const loadBtn = doc.createElement('button');
    loadBtn.type = 'button';
    loadBtn.textContent = overlayState.active ? 'File' : 'Load .srt/.vtt';
    loadBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const picker = createLightDomFilePicker(async (file) => {
        try {
          const buffer = await file.arrayBuffer();
          const text = decodeSubtitleBuffer(buffer);
          const cues = parseSubtitleContent(file.name || 'subtitles.srt', text);
          if (!cues.length) return;
          if (IS_TOP) {
            topController.loadSubtitleText(file.name || 'subtitles.srt', text, false, true);
          } else {
            startOverlaySession(cues, overlayState.settings);
            postToTop({
              type: 'frame:subtitle-loaded',
              frameId: FRAME_ID,
              fileName: file.name || 'subtitles.srt',
              text,
            });
            postToTop({ type: 'frame:sync-state', frameId: FRAME_ID, active: true, ok: true });
          }
          renderFsBar();
        } catch (_) { /* ignore invalid file in fs quick bar */ }
      });
      if (picker) picker.click();
    });
    row1.appendChild(loadBtn);

    if (overlayState.active) {
      for (const item of [{ label: '-1s', delta: -1000 }, { label: '-0.1s', delta: -100 }]) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.textContent = item.label;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          nudgeDelayFromFsBar(item.delta);
        });
        row1.appendChild(btn);
      }

      const offsetSpan = doc.createElement('span');
      offsetSpan.className = 'ss-fs-offset';
      offsetSpan.textContent = formatDelaySeconds(overlayState.settings.delayMs);
      row1.appendChild(offsetSpan);

      for (const item of [{ label: '+0.1s', delta: 100 }, { label: '+1s', delta: 1000 }]) {
        const btn = doc.createElement('button');
        btn.type = 'button';
        btn.textContent = item.label;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          nudgeDelayFromFsBar(item.delta);
        });
        row1.appendChild(btn);
      }

      const clearFsBtn = doc.createElement('button');
      clearFsBtn.type = 'button';
      clearFsBtn.className = 'ss-fs-danger';
      clearFsBtn.textContent = 'Clear';
      clearFsBtn.title = 'Clear loaded subtitle';
      clearFsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (IS_TOP) {
          topController.clearLoadedSubtitle();
        } else {
          stopOverlaySession();
          postToTop({ type: 'frame:subtitle-cleared', frameId: FRAME_ID });
        }
        overlayState.fsBarExpanded = true;
        renderFsBar();
        scheduleFsBarCollapse();
      });
      row1.appendChild(clearFsBtn);
    }

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.appendChild(createSvgIcon(doc, 'close', 16));
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (Date.now() - overlayState.fsBarExpandedAt < 450) return;
      overlayState.fsBarExpanded = false;
      renderFsBar();
    });
    row1.appendChild(closeBtn);
    bar.appendChild(row1);

    // Row 2: Subtitle Size (A- / A+) and Text Color swatches in fullscreen
    const row2 = doc.createElement('div');
    row2.className = 'ss-fs-row';

    const decSizeBtn = doc.createElement('button');
    decSizeBtn.type = 'button';
    decSizeBtn.textContent = 'A-';
    decSizeBtn.title = 'Smaller subtitle';
    decSizeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      updateSettingsFromFsBar({ fontSize: clamp(overlayState.settings.fontSize - 2, MIN_FONT_SIZE, MAX_FONT_SIZE, defaultFontSize()) });
    });
    row2.appendChild(decSizeBtn);

    const sizeLabel = doc.createElement('span');
    sizeLabel.className = 'ss-fs-offset';
    sizeLabel.textContent = overlayState.settings.fontSize + 'px';
    row2.appendChild(sizeLabel);

    const incSizeBtn = doc.createElement('button');
    incSizeBtn.type = 'button';
    incSizeBtn.textContent = 'A+';
    incSizeBtn.title = 'Larger subtitle';
    incSizeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      updateSettingsFromFsBar({ fontSize: clamp(overlayState.settings.fontSize + 2, MIN_FONT_SIZE, MAX_FONT_SIZE, defaultFontSize()) });
    });
    row2.appendChild(incSizeBtn);

    for (const color of SUBTITLE_COLORS) {
      const swatch = doc.createElement('button');
      swatch.type = 'button';
      swatch.className = 'ss-fs-swatch' + (overlayState.settings.textColor === color.hex ? ' active' : '');
      swatch.title = color.label;
      swatch.setAttribute('aria-label', 'Subtitle color ' + color.label);
      swatch.style.setProperty('background', color.hex, 'important');
      swatch.addEventListener('click', (e) => {
        e.stopPropagation();
        updateSettingsFromFsBar({ textColor: color.hex });
      });
      row2.appendChild(swatch);
    }

    bar.appendChild(row2);
  }

  function bindTrackedVideoEvents(video) {
    if (overlayState.videoEventCleanup) {
      overlayState.videoEventCleanup();
      overlayState.videoEventCleanup = null;
    }
    if (!video || typeof video.addEventListener !== 'function') return;
    const onVideoTick = () => renderOverlayTick();
    const events = ['timeupdate', 'seeked', 'play', 'pause', 'ended'];
    for (const ev of events) video.addEventListener(ev, onVideoTick);
    overlayState.videoEventCleanup = () => {
      if (typeof video.removeEventListener === 'function') {
        for (const ev of events) video.removeEventListener(ev, onVideoTick);
      }
    };
  }

  function ensureFsBarAlive(force = false) {
    if (typeof unifiedPlayer !== 'undefined' && unifiedPlayer.active) {
      removeFsBar();
      return;
    }
    if (IS_TOP && typeof topController !== 'undefined' && topController.takeoverActive) {
      removeFsBar();
      return;
    }
    const fs = getFullscreenElement();
    if (!isContainerFullscreenElement(fs)) return;
    // Fast O(1) DOM-disconnect check runs every call (zero layout thrash).
    const disconnected = overlayState.fsDockedToPlayer
      ? (!overlayState.fsPlayerBtnEl || !overlayState.fsPlayerBtnEl.isConnected)
      : (!overlayState.fsBarEl || !overlayState.fsBarEl.isConnected);
    if (disconnected) {
      overlayState.lastFsAliveCheckAt = Date.now();
      renderFsBar();
      if (IS_TOP) topController.renderUi();
      return;
    }
    // Throttled layout/visibility check rescues buttons hidden/collapsed by player CSS.
    const now = Date.now();
    if (!force && now - overlayState.lastFsAliveCheckAt < 350) return;
    overlayState.lastFsAliveCheckAt = now;
    if (overlayState.fsDockedToPlayer && !isElementVisiblyShown(overlayState.fsPlayerBtnEl, fs)) {
      renderFsBar();
      if (IS_TOP) topController.renderUi();
    }
  }

  function renderOverlayTick() {
    if (!overlayState.active) return;
    if (typeof unifiedPlayer !== 'undefined' && unifiedPlayer.active) {
      if (overlayState.overlayEl) overlayState.overlayEl.classList.remove('ss-visible');
      clearNativeSubtitle();
      const uv = unifiedPlayer.video;
      if (uv && uv.isConnected) {
        const currentTimeMs = (Number(uv.currentTime) || 0) * 1000;
        const active = getActiveSubtitle(overlayState.cues, currentTimeMs, overlayState.settings.delayMs);
        if (!active) {
          unifiedPlayer.renderSubtitle('', 'auto');
        } else {
          let text = active.text;
          if (text.length > MAX_VISIBLE_CHARS) text = '…' + text.slice(-MAX_VISIBLE_CHARS);
          unifiedPlayer.renderSubtitle(text, subtitleDirection(text));
        }
      }
      return;
    }
    ensureFsBarAlive();

    // Re-pick if tracked video disconnected OR if a higher-priority playing video appeared.
    const info = pickPrimaryVideoInfo();
    if (!overlayState.trackedVideo || !overlayState.trackedVideo.isConnected || (info && info.playing && !info.isLikelyAdLoop && info.video !== overlayState.trackedVideo)) {
      if (info && info.video !== overlayState.trackedVideo) {
        clearNativeSubtitle();
        overlayState.nativeTrack = null;
        overlayState.trackedVideo = info.video;
        overlayState.trackedDoc = info.ownerDoc || document;
        bindTrackedVideoEvents(info.video);
        ensureOverlayElement();
        renderFsBar();
      } else if (!info) {
        hideOverlayText();
        return;
      }
    }

    const currentTimeMs = (Number(overlayState.trackedVideo.currentTime) || 0) * 1000;
    const active = getActiveSubtitle(overlayState.cues, currentTimeMs, overlayState.settings.delayMs);
    if (!active) {
      if (overlayState.lastRenderedText || overlayState.nativeCue) hideOverlayText();
      return;
    }

    let text = active.text;
    if (text.length > MAX_VISIBLE_CHARS) {
      text = '…' + text.slice(-MAX_VISIBLE_CHARS);
    }

    if (overlayState.lastRenderedKey !== active.key || overlayState.lastRenderedText !== text) {
      overlayState.lastRenderedKey = active.key;
      overlayState.lastRenderedText = text;
      if (overlayState.textEl) {
        overlayState.textEl.textContent = text;
        const dir = subtitleDirection(text);
        overlayState.textEl.setAttribute('dir', dir);
        if (overlayState.overlayEl) overlayState.overlayEl.setAttribute('dir', dir);
      }
    }

    showNativeSubtitle(text, active);

    if (overlayState.overlayEl) {
      const shouldShowDom = !isVideoElementFullscreen();
      overlayState.overlayEl.classList.toggle('ss-visible', shouldShowDom);
    }
  }

  function loopOverlay() {
    if (!overlayState.active) {
      overlayState.renderLoopId = null;
      return;
    }
    renderOverlayTick();
    overlayState.renderLoopId = requestAnimationFrame(loopOverlay);
  }

  function startOverlaySession(cues, settings) {
    const info = pickPrimaryVideoInfo();
    if (!info || !info.video) {
      return { ok: false, error: 'No HTML5 video found in this frame.' };
    }
    if (overlayState.trackedVideo !== info.video) {
      clearNativeSubtitle();
      overlayState.nativeTrack = null;
      overlayState.trackedVideo = info.video;
      overlayState.trackedDoc = info.ownerDoc || document;
      bindTrackedVideoEvents(info.video);
    }
    overlayState.cues = Array.isArray(cues) ? cues : [];
    overlayState.settings = sanitizeSettings(settings);
    overlayState.active = true;
    overlayState.lastRenderedKey = '';
    overlayState.lastRenderedText = '';

    ensureOverlayElement();
    renderFsBar();
    syncFullscreenGestures();
    renderOverlayTick();

    if (!overlayState.renderLoopId && typeof requestAnimationFrame === 'function') {
      overlayState.renderLoopId = requestAnimationFrame(loopOverlay);
    }
    return { ok: true, cueCount: overlayState.cues.length };
  }

  function updateOverlaySession(cues, settings) {
    if (settings) overlayState.settings = sanitizeSettings({ ...overlayState.settings, ...settings });
    if (Array.isArray(cues)) overlayState.cues = cues;
    syncFullscreenGestures();
    if (!overlayState.active) return { ok: true };
    applyOverlayPosition();
    overlayState.lastRenderedKey = '';
    renderFsBar();
    renderOverlayTick();
    return { ok: true };
  }

  function stopOverlaySession() {
    overlayState.active = false;
    overlayState.cues = [];
    if (overlayState.renderLoopId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(overlayState.renderLoopId);
      overlayState.renderLoopId = null;
    }
    if (overlayState.videoEventCleanup) {
      overlayState.videoEventCleanup();
      overlayState.videoEventCleanup = null;
    }
    hideOverlayText();
    if (overlayState.overlayEl) {
      overlayState.overlayEl.remove();
      overlayState.overlayEl = null;
      overlayState.textEl = null;
    }
    overlayState.trackedVideo = null;
    overlayState.trackedDoc = document;
    overlayState.nativeTrack = null;
    // Keep fullscreen CC control alive if still in fullscreen; otherwise remove it.
    renderFsBar();
    return { ok: true };
  }

  // =========================================================================
  // Fullscreen Touch Gestures (L: Brightness, R: Volume, H-Swipe: Scrub, 2xTap: ±10s)
  // =========================================================================
  const fsGestureState = {
    host: null,
    cleanup: null,
    hudEl: null,
    hudTimer: null,
    brightness: 1.0,
    brightnessVideo: null,
    lastTapTime: 0,
    lastTapSide: '',
    lastTapX: 0,
    lastTapY: 0,
    accumulatedSeekS: 0,
    accumulatedSeekSide: '',
    accumulatedSeekTimer: null,
  };

  function applyVideoBrightness(video, level) {
    if (!video || !video.style) return;
    const clamped = clamp(level, 0.2, 1.5, 1.0);
    fsGestureState.brightness = clamped;
    fsGestureState.brightnessVideo = video;
    const prev = String(video.style.filter || '').replace(/brightness\([^)]*\)/gi, '').trim();
    if (Math.abs(clamped - 1.0) < 0.01) {
      video.style.filter = prev;
    } else {
      video.style.filter = (prev ? prev + ' ' : '') + `brightness(${clamped.toFixed(2)})`;
    }
  }

  function resetVideoBrightness() {
    if (fsGestureState.brightnessVideo) {
      applyVideoBrightness(fsGestureState.brightnessVideo, 1.0);
      fsGestureState.brightnessVideo = null;
    } else {
      fsGestureState.brightness = 1.0;
    }
  }

  function removeFsHud() {
    if (fsGestureState.hudTimer) {
      clearTimeout(fsGestureState.hudTimer);
      fsGestureState.hudTimer = null;
    }
    if (fsGestureState.hudEl) {
      fsGestureState.hudEl.remove();
      fsGestureState.hudEl = null;
    }
  }

  function showFsHud(label, options = {}) {
    const doc = activeDoc();
    const fs = getFullscreenElement(doc);
    if (!isContainerFullscreenElement(fs)) return;
    ensureOverlayStyles(doc);

    if (!fsGestureState.hudEl || !fsGestureState.hudEl.isConnected || fsGestureState.hudEl.parentNode !== fs) {
      removeFsHud();
      const hud = doc.createElement('div');
      hud.id = FS_HUD_ID;
      fs.appendChild(hud);
      fsGestureState.hudEl = hud;
    }

    const hud = fsGestureState.hudEl;
    hud.textContent = '';
    hud.classList.remove('ss-hud-left', 'ss-hud-right');
    if (options.align === 'left') hud.classList.add('ss-hud-left');
    else if (options.align === 'right') hud.classList.add('ss-hud-right');

    const head = doc.createElement('div');
    head.className = 'ss-hud-head';
    if (options.icon) {
      head.appendChild(createSvgIcon(doc, options.icon, 20));
    }
    const textSpan = doc.createElement('span');
    textSpan.textContent = label;
    head.appendChild(textSpan);
    hud.appendChild(head);

    if (options.subLabel) {
      const sub = doc.createElement('span');
      sub.className = 'ss-hud-sub';
      sub.textContent = options.subLabel;
      hud.appendChild(sub);
    }

    if (typeof options.pct === 'number' && Number.isFinite(options.pct)) {
      const bar = doc.createElement('div');
      bar.className = 'ss-hud-bar';
      const fill = doc.createElement('div');
      fill.className = 'ss-hud-fill';
      fill.style.width = Math.round(clamp(options.pct, 0, 100, 0)) + '%';
      bar.appendChild(fill);
      hud.appendChild(bar);
    }

    hud.classList.add('ss-hud-visible');
    if (fsGestureState.hudTimer) clearTimeout(fsGestureState.hudTimer);
    fsGestureState.hudTimer = setTimeout(() => {
      if (fsGestureState.hudEl) fsGestureState.hudEl.classList.remove('ss-hud-visible');
      fsGestureState.hudTimer = null;
    }, options.durationMs || 750);
  }

  function isGestureIgnoredTarget(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(target.closest(
      `#${FS_BAR_ID}, #${FS_PLAYER_BTN_ID}, #${UI_HOST_ID}, button, input, select, textarea, a, [role="slider"], [role="button"], .jw-controlbar, .vjs-control-bar, .plyr__controls, .ytp-chrome-bottom`
    ));
  }

  function detachFullscreenGestures() {
    if (fsGestureState.cleanup) {
      fsGestureState.cleanup();
      fsGestureState.cleanup = null;
    }
    fsGestureState.host = null;
    if (fsGestureState.accumulatedSeekTimer) {
      clearTimeout(fsGestureState.accumulatedSeekTimer);
      fsGestureState.accumulatedSeekTimer = null;
    }
    fsGestureState.accumulatedSeekS = 0;
    fsGestureState.accumulatedSeekSide = '';
    removeFsHud();
  }

  function syncFullscreenGestures() {
    const doc = activeDoc();
    const fs = getFullscreenElement(doc);
    const isContainerFs = isContainerFullscreenElement(fs);
    const latestSettings = loadSettings();
    const enabled = overlayState.settings.gesturesEnabled !== false && latestSettings.gesturesEnabled !== false;

    if (!isContainerFs || (typeof unifiedPlayer !== 'undefined' && unifiedPlayer.active)) {
      detachFullscreenGestures();
      if (!isContainerFs) resetVideoBrightness();
      return;
    }
    if (!enabled) {
      detachFullscreenGestures();
      return;
    }

    const videoInfo = overlayState.trackedVideo && overlayState.trackedVideo.isConnected
      ? { video: overlayState.trackedVideo }
      : pickPrimaryVideoInfo();
    if (!videoInfo || !videoInfo.video) {
      detachFullscreenGestures();
      return;
    }
    if (fsGestureState.host === fs && fsGestureState.cleanup) return;

    detachFullscreenGestures();
    fsGestureState.host = fs;

    let activeTouchId = null;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let side = '';
    let mode = ''; // 'pending' | 'brightness' | 'volume' | 'scrub'
    let startVolume = 1;
    let startBrightness = 1;
    let startScrubTime = 0;

    const getVideo = () => {
      if (overlayState.trackedVideo && overlayState.trackedVideo.isConnected) return overlayState.trackedVideo;
      const info = pickPrimaryVideoInfo();
      return info ? info.video : null;
    };

    const getContainerRect = () => {
      try {
        const r = fs.getBoundingClientRect();
        if (r && r.width > 0 && r.height > 0) return r;
      } catch (_) { /* ignore */ }
      return { left: 0, top: 0, width: window.innerWidth || 800, height: window.innerHeight || 400 };
    };

    const onTouchStart = (e) => {
      if (!e.touches || e.touches.length !== 1) {
        activeTouchId = null;
        mode = '';
        return;
      }
      if (isGestureIgnoredTarget(e.target)) return;
      const touch = e.touches[0];
      const rect = getContainerRect();
      const relX = (touch.clientX - rect.left) / Math.max(1, rect.width);
      const relY = (touch.clientY - rect.top) / Math.max(1, rect.height);

      // Leave top 14% and bottom 18% (seek/control bars) untouched.
      if (relY < 0.14 || relY > 0.82) return;
      if (relX <= 0.35) side = 'left';
      else if (relX >= 0.65) side = 'right';
      else side = 'center';

      activeTouchId = touch.identifier;
      startX = touch.clientX;
      startY = touch.clientY;
      lastX = startX;
      lastY = startY;
      mode = 'pending';
    };

    const onTouchMove = (e) => {
      if (activeTouchId === null || !e.touches) return;
      if (e.touches.length !== 1) {
        activeTouchId = null;
        mode = '';
        return;
      }
      let touch = null;
      for (let i = 0; i < e.touches.length; i += 1) {
        if (e.touches[i].identifier === activeTouchId) {
          touch = e.touches[i];
          break;
        }
      }
      if (!touch) return;

      lastX = touch.clientX;
      lastY = touch.clientY;
      const dx = lastX - startX;
      const dy = lastY - startY;

      if (mode === 'pending') {
        if (Math.abs(dx) >= 18 && Math.abs(dx) > Math.abs(dy) * 1.35) {
          const video = getVideo();
          if (!video) return;
          mode = 'scrub';
          startScrubTime = Number(video.currentTime) || 0;
        } else if (Math.abs(dy) >= 16 && Math.abs(dy) > Math.abs(dx) * 1.35) {
          if (side !== 'left' && side !== 'right') {
            mode = '';
            activeTouchId = null;
            return;
          }
          const video = getVideo();
          if (!video) return;
          mode = side === 'left' ? 'brightness' : 'volume';
          startVolume = Number.isFinite(Number(video.volume)) ? Number(video.volume) : 1;
          startBrightness = fsGestureState.brightness;
        } else {
          return;
        }
      }

      const video = getVideo();
      if (!video) return;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();

      const rect = getContainerRect();

      if (mode === 'scrub') {
        const dur = Number(video.duration);
        const hasDur = Number.isFinite(dur) && dur > 0;
        const maxDur = hasDur ? dur : Infinity;
        const secondsPerWidth = hasDur ? clamp(dur * 0.12, 45, 120, 90) : 90;
        const deltaS = Math.round((dx / Math.max(160, rect.width)) * secondsPerWidth);
        const nextTime = clamp(startScrubTime + deltaS, 0, maxDur, 0);
        try { video.currentTime = nextTime; } catch (_) { /* ignore */ }
        renderOverlayTick();

        const signedDelta = (deltaS >= 0 ? '+' : '') + deltaS + 's';
        const timeText = hasDur
          ? `${formatClockTime(nextTime)} / ${formatClockTime(dur)}`
          : formatClockTime(nextTime);
        showFsHud(timeText, {
          icon: deltaS < 0 ? 'rewind' : 'forward',
          subLabel: signedDelta,
          pct: hasDur ? (nextTime / dur) * 100 : undefined,
        });
      } else if (mode === 'volume') {
        const rangePx = Math.max(120, rect.height * 0.6);
        const deltaNorm = -dy / rangePx; // swipe UP -> positive
        const nextVol = clamp(startVolume + deltaNorm, 0, 1, 1);
        try {
          video.volume = nextVol;
          if (nextVol > 0 && video.muted) video.muted = false;
        } catch (_) { /* ignore */ }
        const pct = Math.round(nextVol * 100);
        showFsHud(`${pct}%`, { icon: pct === 0 ? 'mute' : 'volume', pct });
      } else if (mode === 'brightness') {
        const rangePx = Math.max(120, rect.height * 0.6);
        const deltaNorm = -dy / rangePx;
        const nextBr = clamp(startBrightness + (deltaNorm * 1.3), 0.2, 1.5, 1.0);
        applyVideoBrightness(video, nextBr);
        const pctDisplay = Math.round(nextBr * 100);
        const barPct = ((nextBr - 0.2) / 1.3) * 100;
        showFsHud(`${pctDisplay}%`, { icon: 'sun', pct: barPct });
      }
    };

    const onTouchEnd = (e) => {
      if (activeTouchId === null) return;
      const finishedMode = mode;
      const finishedSide = side;
      const moved = Math.hypot(lastX - startX, lastY - startY);
      const endX = lastX;
      const endY = lastY;
      activeTouchId = null;
      mode = '';

      if (finishedMode !== 'pending' || moved >= 18) return;
      if (finishedSide !== 'left' && finishedSide !== 'right') return;

      const now = Date.now();
      const continuingChain =
        fsGestureState.accumulatedSeekSide === finishedSide &&
        fsGestureState.accumulatedSeekS !== 0 &&
        (now - fsGestureState.lastTapTime) < 550;
      const isDoubleTap =
        fsGestureState.lastTapSide === finishedSide &&
        (now - fsGestureState.lastTapTime) < 320 &&
        Math.hypot(endX - fsGestureState.lastTapX, endY - fsGestureState.lastTapY) < 85;

      fsGestureState.lastTapTime = now;
      fsGestureState.lastTapSide = finishedSide;
      fsGestureState.lastTapX = endX;
      fsGestureState.lastTapY = endY;

      if (!isDoubleTap && !continuingChain) return;

      const video = getVideo();
      if (!video) return;
      if (typeof e.preventDefault === 'function') e.preventDefault();
      if (typeof e.stopPropagation === 'function') e.stopPropagation();

      const stepS = finishedSide === 'left' ? -getSeekStepS(loadSettings()) : getSeekStepS(loadSettings());
      const maxDur = Number.isFinite(Number(video.duration)) && Number(video.duration) > 0
        ? Number(video.duration)
        : Infinity;
      const nextTime = clamp((Number(video.currentTime) || 0) + stepS, 0, maxDur, 0);
      try { video.currentTime = nextTime; } catch (_) { /* ignore */ }

      fsGestureState.accumulatedSeekSide = finishedSide;
      fsGestureState.accumulatedSeekS = continuingChain ? (fsGestureState.accumulatedSeekS + stepS) : stepS;
      if (fsGestureState.accumulatedSeekTimer) clearTimeout(fsGestureState.accumulatedSeekTimer);
      fsGestureState.accumulatedSeekTimer = setTimeout(() => {
        fsGestureState.accumulatedSeekS = 0;
        fsGestureState.accumulatedSeekSide = '';
        fsGestureState.accumulatedSeekTimer = null;
      }, 650);

      const total = fsGestureState.accumulatedSeekS;
      const label = total < 0 ? `${total}s` : `+${total}s`;
      showFsHud(label, {
        icon: total < 0 ? 'rewind' : 'forward',
        align: finishedSide,
        durationMs: 750,
      });
      renderOverlayTick();
    };

    const onTouchCancel = () => {
      activeTouchId = null;
      mode = '';
    };

    fs.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    fs.addEventListener('touchmove', onTouchMove, { capture: true, passive: false });
    fs.addEventListener('touchend', onTouchEnd, { capture: true, passive: false });
    fs.addEventListener('touchcancel', onTouchCancel, { capture: true, passive: true });

    fsGestureState.cleanup = () => {
      if (typeof fs.removeEventListener === 'function') {
        fs.removeEventListener('touchstart', onTouchStart, true);
        fs.removeEventListener('touchmove', onTouchMove, true);
        fs.removeEventListener('touchend', onTouchEnd, true);
        fs.removeEventListener('touchcancel', onTouchCancel, true);
      }
    };
  }

  function handleFullscreenChange() {
    if (typeof unifiedPlayer !== 'undefined') {
      unifiedPlayer.onFullscreenChange();
    }
    if (IS_TOP && topController.ui && topController.ui.host) {
      const fs = getFullscreenElement(document);
      const targetRoot = isContainerFullscreenElement(fs)
        ? fs
        : (document.documentElement || document.body);
      if (targetRoot && topController.ui.host.parentNode !== targetRoot) {
        targetRoot.appendChild(topController.ui.host);
      }
    }
    if (overlayState.active) {
      ensureOverlayElement();
      renderOverlayTick();
    }
    renderFsBar();
    syncFullscreenGestures();
    if (IS_TOP) topController.renderUi();

    // Auto-takeover on fullscreen when user opted into autoTakeoverFullscreen (never hijack YouTube Shorts)
    const fsNow = getFullscreenElement(document);
    if (
      fsNow &&
      !isYouTubeShortsPage() &&
      typeof unifiedPlayer !== 'undefined' &&
      !unifiedPlayer.active &&
      fsNow !== unifiedPlayer.stageHost &&
      isContainerFullscreenElement(fsNow)
    ) {
      const latestSettings = loadSettings();
      if (latestSettings.autoTakeoverFullscreen) {
        const info = pickPrimaryVideoInfo();
        if (info && info.video && fsNow.contains(info.video)) {
          unifiedPlayer.enter(info.video, { requestFs: false, fromAutoFs: true });
          return;
        }
      }
    }

    // Retry docking shortly after fullscreenchange for players that build their
    // fullscreen control bar asynchronously (JWPlayer / Video.js / Plyr / Voe / Dood).
    if (getFullscreenElement()) {
      setTimeout(() => {
        if (getFullscreenElement()) {
          renderFsBar();
          syncFullscreenGestures();
          if (IS_TOP) topController.renderUi();
        }
      }, 350);
      setTimeout(() => {
        if (getFullscreenElement() && !overlayState.fsDockedToPlayer) {
          renderFsBar();
          if (IS_TOP) topController.renderUi();
        }
      }, 1000);
    }
  }

  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

  // =========================================================================
  // Unified Sub Stream Takeover Player (v2.0)
  // =========================================================================
  const YT_QUALITY_LABELS = {
    highres: '8K',
    hd2160: '4K',
    hd1440: '1440p',
    hd1080: '1080p',
    hd720: '720p',
    large: '480p',
    medium: '360p',
    small: '240p',
    tiny: '144p',
    auto: 'Auto',
  };

  function formatVideoResLabel(video) {
    if (!video) return '';
    const w = Number(video.videoWidth) || 0;
    const h = Number(video.videoHeight) || 0;
    if (!w || !h) return '';
    if (h >= 4320) return '8K';
    if (h >= 2160) return '4K';
    return `${h}p`;
  }

  function unwrapPageObject(obj) {
    try {
      return (obj && obj.wrappedJSObject) ? obj.wrappedJSObject : obj;
    } catch (_) {
      return obj;
    }
  }

  function detectQualityController(doc, video) {
    const liveRes = formatVideoResLabel(video);
    const liveDims = video && video.videoWidth && video.videoHeight ? `${video.videoWidth}×${video.videoHeight}` : '';

    // 1. YouTube (#movie_player)
    try {
      const pageDoc = (RAW_WINDOW && RAW_WINDOW.document) || doc;
      const yt = unwrapPageObject(pageDoc && pageDoc.getElementById ? pageDoc.getElementById('movie_player') : null);
      if (yt && typeof yt.getAvailableQualityLevels === 'function') {
        const rawLevels = yt.getAvailableQualityLevels() || [];
        if (Array.isArray(rawLevels) && rawLevels.length > 0) {
          const curCode = typeof yt.getPlaybackQuality === 'function' ? String(yt.getPlaybackQuality() || 'auto') : 'auto';
          const curLabel = typeof yt.getPlaybackQualityLabel === 'function' ? String(yt.getPlaybackQualityLabel() || '') : '';
          const options = rawLevels.map((q) => ({
            id: String(q),
            label: YT_QUALITY_LABELS[q] || String(q),
          }));
          const activeLabel = curLabel || (curCode !== 'auto' ? YT_QUALITY_LABELS[curCode] : '') || liveRes || 'Auto';
          return {
            source: 'YouTube',
            current: curCode,
            chipLabel: activeLabel,
            badge: curCode === 'auto' && liveRes ? `Auto (${liveRes})` : activeLabel,
            options,
            setQuality(id) {
              try {
                if (id === 'auto') {
                  if (typeof yt.setPlaybackQualityRange === 'function') yt.setPlaybackQualityRange('tiny', 'highres');
                } else {
                  if (typeof yt.setPlaybackQualityRange === 'function') yt.setPlaybackQualityRange(id, id);
                  if (typeof yt.setPlaybackQuality === 'function') yt.setPlaybackQuality(id);
                }
              } catch (_) { /* ignore */ }
            },
          };
        }
      }
    } catch (_) { /* ignore */ }

    // 2. HLS.js instance (direct on <video> or common player globals)
    try {
      const rw = unwrapPageObject(RAW_WINDOW) || {};
      const vRaw = unwrapPageObject(video) || {};
      const candidates = [
        vRaw.hls,
        vRaw._hls,
        rw.hls,
        rw.hlsPlayer,
        rw.player && rw.player.hls,
        rw.art && rw.art.hls,
        rw.dp && rw.dp.plugins && rw.dp.plugins.hls,
      ];
      const hls = candidates.find((c) => c && Array.isArray(c.levels) && c.levels.length > 1);
      if (hls) {
        const seenHeights = new Set();
        const levelOpts = [];
        hls.levels.forEach((lv, idx) => {
          const h = Number(lv && lv.height) || 0;
          const key = h >= 4320 ? '8K' : (h >= 2160 ? '4K' : (h ? `${h}p` : `L${idx + 1}`));
          if (h && seenHeights.has(key)) return;
          if (h) seenHeights.add(key);
          levelOpts.push({ id: String(idx), label: key, height: h || idx });
        });
        levelOpts.sort((a, b) => b.height - a.height);
        const options = [{ id: '-1', label: 'Auto' }, ...levelOpts];
        const isAuto = Boolean(hls.autoLevelEnabled) || Number(hls.currentLevel) < 0;
        const curId = isAuto ? '-1' : String(hls.currentLevel);
        const activeLevel = hls.levels[hls.currentLevel];
        const activeH = Number(activeLevel && activeLevel.height) || 0;
        const activeRes = activeH >= 4320 ? '8K' : (activeH >= 2160 ? '4K' : (activeH ? `${activeH}p` : liveRes));
        const badge = isAuto
          ? (activeRes ? `Auto (${activeRes})` : 'Auto')
          : (activeRes || 'Auto');
        return {
          source: 'HLS',
          current: curId,
          chipLabel: activeRes || 'Auto',
          badge,
          options,
          setQuality(id) {
            const idx = Number(id);
            try {
              hls.currentLevel = idx;
              if ('nextLevel' in hls) hls.nextLevel = idx;
              if ('loadLevel' in hls) hls.loadLevel = idx;
            } catch (_) { /* ignore */ }
          },
        };
      }
    } catch (_) { /* ignore */ }

    // 3. JWPlayer / Plyr
    try {
      const rw = unwrapPageObject(RAW_WINDOW) || {};
      if (typeof rw.jwplayer === 'function') {
        const jw = rw.jwplayer();
        if (jw && typeof jw.getQualityLevels === 'function') {
          const qLevels = jw.getQualityLevels() || [];
          if (Array.isArray(qLevels) && qLevels.length > 1) {
            const curIdx = typeof jw.getCurrentQuality === 'function' ? Number(jw.getCurrentQuality()) : 0;
            const options = qLevels.map((q, idx) => ({
              id: String(idx),
              label: String((q && q.label) || (q && q.height ? `${q.height}p` : `Q${idx + 1}`)),
            }));
            const curLbl = (options[curIdx] && options[curIdx].label) || '';
            const isAutoLbl = /^auto$/i.test(curLbl);
            return {
              source: 'JW',
              current: String(curIdx),
              chipLabel: isAutoLbl ? (liveRes || 'Auto') : (curLbl || liveRes || 'Auto'),
              badge: isAutoLbl && liveRes ? `Auto (${liveRes})` : (curLbl || liveRes || 'Auto'),
              options,
              setQuality(id) {
                try { if (typeof jw.setCurrentQuality === 'function') jw.setCurrentQuality(Number(id)); } catch (_) { /* ignore */ }
              },
            };
          }
        }
      }
      const plyr = unwrapPageObject(video && video._plyr) || rw.plyr;
      const pOpts = plyr && plyr.options && plyr.options.quality && Array.isArray(plyr.options.quality.options)
        ? plyr.options.quality.options
        : null;
      if (pOpts && pOpts.length > 1) {
        const curQ = Number(plyr.quality) || pOpts[0];
        const curLbl = curQ >= 4320 ? '8K' : (curQ >= 2160 ? '4K' : `${curQ}p`);
        const options = [...pOpts].sort((a, b) => Number(b) - Number(a)).map((q) => ({
          id: String(q),
          label: Number(q) >= 4320 ? '8K' : (Number(q) >= 2160 ? '4K' : `${q}p`),
        }));
        return {
          source: 'Plyr',
          current: String(curQ),
          chipLabel: curLbl,
          badge: curLbl,
          options,
          setQuality(id) {
            try { plyr.quality = Number(id); } catch (_) { /* ignore */ }
          },
        };
      }
    } catch (_) { /* ignore */ }

    // 4. Multi-<source> <video> element
    try {
      if (video && typeof video.querySelectorAll === 'function') {
        const sources = Array.from(video.querySelectorAll('source')).filter((s) => s && s.src);
        if (sources.length > 1) {
          const options = sources.map((s, idx) => {
            const lbl = s.getAttribute('label') || s.getAttribute('data-res') || s.getAttribute('size') || '';
            const cleanLbl = /^\d+$/.test(lbl.trim()) ? `${lbl.trim()}p` : (lbl.trim() || `Stream ${idx + 1}`);
            return { id: String(idx), label: cleanLbl, src: s.src };
          });
          const curSrc = video.currentSrc || video.src;
          const curIdx = Math.max(0, options.findIndex((o) => o.src === curSrc));
          const curLbl = (options[curIdx] && options[curIdx].label) || liveRes || 'Stream';
          return {
            source: 'Source',
            current: String(curIdx),
            chipLabel: curLbl,
            badge: curLbl,
            options,
            setQuality(id) {
              const picked = options[Number(id)];
              if (!picked || !picked.src || picked.src === video.currentSrc) return;
              const t = Number(video.currentTime) || 0;
              const wasPlaying = !video.paused && !video.ended;
              const onMeta = () => {
                try { video.currentTime = t; } catch (_) { /* ignore */ }
                if (wasPlaying && typeof video.play === 'function') {
                  const p = video.play();
                  if (p && typeof p.catch === 'function') p.catch(() => {});
                }
              };
              video.addEventListener('loadedmetadata', onMeta, { once: true });
              video.src = picked.src;
              if (typeof video.load === 'function') video.load();
            },
          };
        }
      }
    } catch (_) { /* ignore */ }

    return {
      source: 'Stream',
      current: '',
      chipLabel: liveRes || 'Res',
      badge: liveRes ? (liveDims ? `${liveRes} (${liveDims})` : liveRes) : 'Fixed by site',
      options: [],
      setQuality: null,
    };
  }

  function formatTransferSpeed(bytesPerSec) {
    const bps = Number(bytesPerSec);
    if (!Number.isFinite(bps) || bps <= 0) return '';
    if (bps >= 1024 * 1024) return `${(bps / (1024 * 1024)).toFixed(2)} MB/s`;
    return `${Math.max(1, Math.round(bps / 1024))} KB/s`;
  }

  function collectVideoStats(doc, video) {
    const cur = video ? (Number(video.currentTime) || 0) : 0;
    const dur = video && Number.isFinite(Number(video.duration)) && Number(video.duration) > 0 ? Number(video.duration) : 0;
    const resLabel = formatVideoResLabel(video) || '—';
    const dims = video && video.videoWidth && video.videoHeight ? `${video.videoWidth}×${video.videoHeight}` : '';

    let bufferedPct = 0;
    let bufferAheadS = 0;
    try {
      if (video && video.buffered && video.buffered.length > 0) {
        let maxEnd = 0;
        for (let i = 0; i < video.buffered.length; i += 1) {
          const s = video.buffered.start(i);
          const e = video.buffered.end(i);
          if (e > maxEnd) maxEnd = e;
          if (cur >= s && cur <= e) bufferAheadS = Math.max(bufferAheadS, e - cur);
        }
        if (dur > 0) bufferedPct = clamp((maxEnd / dur) * 100, 0, 100, 0);
        if (!bufferAheadS && maxEnd > cur) bufferAheadS = maxEnd - cur;
      }
    } catch (_) { /* ignore */ }

    let totalFrames = 0;
    let droppedFrames = 0;
    try {
      if (video && typeof video.getVideoPlaybackQuality === 'function') {
        const q = video.getVideoPlaybackQuality();
        if (q) {
          totalFrames = Number(q.totalVideoFrames) || 0;
          droppedFrames = Number(q.droppedVideoFrames) || 0;
        }
      }
    } catch (_) { /* ignore */ }

    let speedText = '';
    try {
      const perf = (typeof performance !== 'undefined' && performance) || (RAW_WINDOW && RAW_WINDOW.performance);
      if (perf && typeof perf.getEntriesByType === 'function') {
        const entries = perf.getEntriesByType('resource') || [];
        for (let i = entries.length - 1; i >= 0 && i >= entries.length - 40; i -= 1) {
          const e = entries[i];
          if (!e || !(e.transferSize > 0) || !(e.duration > 0)) continue;
          const n = String(e.name || '');
          if (/\.(mp4|m4s|ts|webm|mkv|m3u8|mpd)(?:$|\?)|videoplayback|range=/i.test(n)) {
            speedText = formatTransferSpeed((e.transferSize * 1000) / Math.max(10, e.duration));
            break;
          }
        }
      }
      if (!speedText) {
        const nav = (typeof navigator !== 'undefined' && navigator) || (RAW_WINDOW && RAW_WINDOW.navigator);
        const downlinkMbps = Number(nav && nav.connection && nav.connection.downlink) || 0;
        if (downlinkMbps > 0) speedText = `${(downlinkMbps / 8).toFixed(2)} MB/s`;
      }
    } catch (_) { /* ignore */ }

    const src = String((video && (video.currentSrc || video.src)) || '').trim();
    const hashMatch = src.match(/\/([a-f0-9]{40})(?:\/|$|\?)/i) || src.match(/btih:([a-f0-9]{40})/i);
    const infoHash = hashMatch ? hashMatch[1].toLowerCase() : '';

    return {
      qualityText: resLabel,
      dimsText: dims,
      droppedText: totalFrames > 0 ? `${droppedFrames} / ${totalFrames} drop` : `${droppedFrames} dropped`,
      speedText: speedText || '—',
      bufferedText: `${bufferedPct.toFixed(1)} %`,
      bufferAheadText: `+${Math.round(bufferAheadS)}s ahead`,
      infoHash,
      sourceLabel: infoHash ? 'Info hash' : 'Stream URL',
      sourceValue: infoHash || src || '—',
    };
  }

  function copyTextToClipboard(text) {
    const val = String(text || '');
    if (!val || val === '—') return false;
    try {
      const nav = typeof navigator !== 'undefined' ? navigator : (window && window.navigator);
      if (nav && nav.clipboard && typeof nav.clipboard.writeText === 'function') {
        nav.clipboard.writeText(val).catch(() => {});
        return true;
      }
    } catch (_) { /* fallback below */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = val;
      ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      (document.body || document.documentElement).appendChild(ta);
      ta.select();
      const ok = document.execCommand ? document.execCommand('copy') : false;
      ta.remove();
      return Boolean(ok);
    } catch (_) {
      return false;
    }
  }

  // =========================================================================
  // Passive Media Stream Sniffer & 3-Tier Video / Subtitle Downloader (v2.9.0)
  // =========================================================================
  const MAX_SNIFFED_STREAMS = 12;
  const HLS_MOBILE_WARN_BYTES = 450 * 1024 * 1024;
  const sniffedStreams = []; // { url, kind: 'hls' | 'direct', at }
  let mediaSnifferInstalled = false;

  function classifyMediaUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s || /^blob:|^data:|^javascript:/i.test(s)) return '';
    if (!/^https?:\/\//i.test(s)) return '';
    if (/\.m3u8(?:$|\?|#)/i.test(s) || /\/manifest\.m3u8|master\.m3u8|playlist\.m3u8/i.test(s)) return 'hls';
    if (/\.(mp4|webm|m4v|mov)(?:$|\?|#)/i.test(s)) return 'direct';
    return '';
  }

  function recordSniffedMediaUrl(rawUrl) {
    try {
      const base = (typeof window !== 'undefined' && window.location && window.location.href) || '';
      const abs = base ? new URL(String(rawUrl || ''), base).href : String(rawUrl || '');
      const kind = classifyMediaUrl(abs);
      if (!kind) return false;
      // Skip tiny ad/tracking fragments or duplicate entries
      if (/doubleclick|googlesyndication|googleads|analytics|previews?\.mp4/i.test(abs)) return false;
      const idx = sniffedStreams.findIndex((it) => it.url === abs);
      if (idx !== -1) sniffedStreams.splice(idx, 1);
      sniffedStreams.unshift({ url: abs, kind, at: Date.now() });
      if (sniffedStreams.length > MAX_SNIFFED_STREAMS) sniffedStreams.length = MAX_SNIFFED_STREAMS;
      return true;
    } catch (_) {
      return false;
    }
  }

  function installPassiveMediaSniffer() {
    if (mediaSnifferInstalled) return;
    mediaSnifferInstalled = true;
    try {
      const win = (typeof RAW_WINDOW !== 'undefined' && RAW_WINDOW) || window;
      if (win && typeof win.fetch === 'function') {
        const origFetch = win.fetch;
        win.fetch = function (input, init) {
          try {
            const url = typeof input === 'string' ? input : (input && input.url) || '';
            if (url) recordSniffedMediaUrl(url);
          } catch (_) { /* ignore */ }
          return origFetch.call(this, input, init);
        };
      }
      if (win && win.XMLHttpRequest && win.XMLHttpRequest.prototype && typeof win.XMLHttpRequest.prototype.open === 'function') {
        const origOpen = win.XMLHttpRequest.prototype.open;
        win.XMLHttpRequest.prototype.open = function (method, url) {
          try {
            if (url) recordSniffedMediaUrl(url);
          } catch (_) { /* ignore */ }
          return origOpen.apply(this, arguments);
        };
      }
    } catch (_) { /* ignore */ }
  }

  function scanPerformanceMediaEntries() {
    try {
      const perf = (typeof performance !== 'undefined' && performance) || (RAW_WINDOW && RAW_WINDOW.performance);
      if (!perf || typeof perf.getEntriesByType !== 'function') return;
      const entries = perf.getEntriesByType('resource') || [];
      for (let i = Math.max(0, entries.length - 80); i < entries.length; i += 1) {
        const name = entries[i] && entries[i].name;
        if (name) recordSniffedMediaUrl(name);
      }
    } catch (_) { /* ignore */ }
  }

  function sanitizeDownloadFilename(rawTitle, ext = 'mp4') {
    const cleanExt = String(ext || 'mp4').replace(/^\.+/, '').toLowerCase() || 'mp4';
    const base = String(rawTitle || 'sub-stream-video')
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/\.+$/, '')
      .slice(0, 72)
      .trim() || 'sub-stream-video';
    return `${base}.${cleanExt}`;
  }

  function formatSrtTimestamp(ms) {
    const safe = Math.max(0, Math.round(Number(ms) || 0));
    const h = Math.floor(safe / 3600000);
    const m = Math.floor((safe % 3600000) / 60000);
    const s = Math.floor((safe % 60000) / 1000);
    const rem = safe % 1000;
    const pad2 = (n) => String(n).padStart(2, '0');
    return `${pad2(h)}:${pad2(m)}:${pad2(s)},${String(rem).padStart(3, '0')}`;
  }

  function exportCuesToSrt(cues, delayMs = 0) {
    if (!Array.isArray(cues) || !cues.length) return '';
    const offset = Number(delayMs) || 0;
    const blocks = [];
    for (let i = 0; i < cues.length; i += 1) {
      const c = cues[i];
      if (!c) continue;
      const start = Math.max(0, (Number(c.startMs) || 0) + offset);
      const end = Math.max(start + 100, (Number(c.endMs) || 0) + offset);
      const text = String(c.text || '').trim();
      if (!text) continue;
      blocks.push(`${blocks.length + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${text}`);
    }
    return blocks.join('\n\n') + (blocks.length ? '\n' : '');
  }

  function parseHlsPlaylist(text, baseUrl) {
    const raw = String(text || '');
    const lines = raw.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const resolve = (rel) => {
      try { return new URL(rel, baseUrl).href; } catch (_) { return rel; }
    };

    // Detect non-NONE DRM/AES encryption
    let encrypted = false;
    let encryptMethod = '';
    for (const line of lines) {
      if (line.startsWith('#EXT-X-KEY:')) {
        const m = line.match(/METHOD=([^,]+)/i);
        const method = m ? m[1].trim().toUpperCase() : '';
        if (method && method !== 'NONE') {
          encrypted = true;
          encryptMethod = method;
          break;
        }
      }
    }

    // Master playlist -> select highest bandwidth variant
    if (raw.includes('#EXT-X-STREAM-INF')) {
      const variants = [];
      for (let i = 0; i < lines.length; i += 1) {
        if (!lines[i].startsWith('#EXT-X-STREAM-INF:')) continue;
        const bwMatch = lines[i].match(/BANDWIDTH=(\d+)/i);
        const resMatch = lines[i].match(/RESOLUTION=(\d+x\d+)/i);
        let nextUri = '';
        for (let j = i + 1; j < lines.length; j += 1) {
          if (!lines[j].startsWith('#')) {
            nextUri = lines[j];
            i = j;
            break;
          }
        }
        if (nextUri) {
          variants.push({
            url: resolve(nextUri),
            bandwidth: bwMatch ? Number(bwMatch[1]) : 0,
            resolution: resMatch ? resMatch[1] : '',
          });
        }
      }
      variants.sort((a, b) => b.bandwidth - a.bandwidth);
      return {
        isMaster: true,
        encrypted,
        encryptMethod,
        variants,
        bestVariant: variants[0] || null,
        segments: [],
      };
    }

    // Media playlist -> collect segment URLs
    const segments = [];
    for (const line of lines) {
      if (line.startsWith('#')) continue;
      segments.push(resolve(line));
    }
    return {
      isMaster: false,
      encrypted,
      encryptMethod,
      variants: [],
      bestVariant: null,
      segments,
    };
  }

  function resolveDownloadInfo(doc, video) {
    scanPerformanceMediaEntries();
    const title = (typeof unifiedPlayer !== 'undefined' && unifiedPlayer.active)
      ? unifiedPlayer.getTitleLabel()
      : (activeHistoryTitle() || (doc && doc.title) || 'sub-stream-video');

    const ytId = getYouTubeVideoId();
    if (isYouTubeHost() && ytId) {
      const watchUrl = `https://www.youtube.com/watch?v=${ytId}`;
      return {
        kind: 'youtube',
        videoId: ytId,
        url: watchUrl,
        title,
        fileName: sanitizeDownloadFilename(title, 'mp4'),
        ytDlpCmd: `yt-dlp -f "bv*+ba/b" --merge-output-format mp4 "${watchUrl}"`,
      };
    }

    const src = String((video && (video.currentSrc || video.src)) || '').trim();
    const srcKind = classifyMediaUrl(src);
    if (srcKind === 'direct') {
      const extMatch = src.match(/\.(mp4|webm|m4v|mov)(?:$|\?|#)/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
      return {
        kind: 'direct',
        url: src,
        title,
        fileName: sanitizeDownloadFilename(title, ext),
        ytDlpCmd: `yt-dlp "${src}"`,
      };
    }
    if (srcKind === 'hls') {
      return {
        kind: 'hls',
        url: src,
        title,
        fileName: sanitizeDownloadFilename(title, 'ts'),
        ytDlpCmd: `yt-dlp "${src}"`,
      };
    }

    // Fallback to sniffed streams (prefer latest HLS, then latest direct)
    const bestHls = sniffedStreams.find((it) => it.kind === 'hls');
    if (bestHls) {
      return {
        kind: 'hls',
        url: bestHls.url,
        title,
        fileName: sanitizeDownloadFilename(title, 'ts'),
        ytDlpCmd: `yt-dlp "${bestHls.url}"`,
      };
    }
    const bestDirect = sniffedStreams.find((it) => it.kind === 'direct');
    if (bestDirect) {
      const extMatch = bestDirect.url.match(/\.(mp4|webm|m4v|mov)(?:$|\?|#)/i);
      const ext = extMatch ? extMatch[1].toLowerCase() : 'mp4';
      return {
        kind: 'direct',
        url: bestDirect.url,
        title,
        fileName: sanitizeDownloadFilename(title, ext),
        ytDlpCmd: `yt-dlp "${bestDirect.url}"`,
      };
    }

    const fallbackUrl = activeHistoryPageUrl() || (typeof location !== 'undefined' && location.href) || '';
    return {
      kind: 'unknown',
      url: fallbackUrl,
      title,
      fileName: sanitizeDownloadFilename(title, 'mp4'),
      ytDlpCmd: fallbackUrl ? `yt-dlp "${fallbackUrl}"` : '',
    };
  }

  function triggerBlobDownload(blob, fileName) {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      a.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      (document.body || document.documentElement).appendChild(a);
      a.click();
      setTimeout(() => {
        try { a.remove(); } catch (_) { /* ignore */ }
        try { URL.revokeObjectURL(url); } catch (_) { /* ignore */ }
      }, 1500);
      return true;
    } catch (_) {
      return false;
    }
  }

  function triggerDirectVideoDownload(url, fileName, onStatus) {
    if (!url) return false;
    if (typeof GM_download === 'function') {
      try {
        GM_download({
          url,
          name: fileName || 'video.mp4',
          headers: { Referer: (typeof location !== 'undefined' && location.href) || '' },
          onload: () => { if (typeof onStatus === 'function') onStatus('Download complete'); },
          onerror: () => {
            if (typeof onStatus === 'function') onStatus('Direct download blocked — opened link');
            try { window.open(url, '_blank', 'noopener'); } catch (_) { /* ignore */ }
          },
        });
        if (typeof onStatus === 'function') onStatus(`Downloading ${fileName}...`);
        return true;
      } catch (_) { /* fallback below */ }
    }
    try {
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName || 'video.mp4';
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      (document.body || document.documentElement).appendChild(a);
      a.click();
      a.remove();
      if (typeof onStatus === 'function') onStatus('Opened direct download');
      return true;
    } catch (_) {
      try { window.open(url, '_blank', 'noopener'); return true; } catch (__) { return false; }
    }
  }

  function openYouTubeDownloader(videoId, provider = 'evdfrance') {
    if (!videoId) return false;
    if (provider === 'cobalt') {
      const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
      copyTextToClipboard(watchUrl);
      try { window.open('https://cobalt.tools/', '_blank', 'noopener'); } catch (_) { /* ignore */ }
      return true;
    }
    try {
      window.open(`https://evdfrance.fr/convert/?id=${encodeURIComponent(videoId)}`, '_blank', 'noopener');
      return true;
    } catch (_) {
      return false;
    }
  }

  function gmFetchTextSimple(url) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          headers: { Referer: (typeof location !== 'undefined' && location.href) || '' },
          timeout: 15000,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300) resolve(res.responseText || '');
            else reject(new Error(`HTTP ${res.status}`));
          },
          onerror: () => reject(new Error('Network error')),
          ontimeout: () => reject(new Error('Request timed out')),
        });
        return;
      }
      reject(new Error('GM_xmlhttpRequest unavailable'));
    });
  }

  function gmFetchArrayBufferSimple(url) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        GM_xmlhttpRequest({
          method: 'GET',
          url,
          responseType: 'arraybuffer',
          headers: { Referer: (typeof location !== 'undefined' && location.href) || '' },
          timeout: 20000,
          onload: (res) => {
            if (res.status >= 200 && res.status < 300 && res.response) resolve(res.response);
            else reject(new Error(`HTTP ${res.status}`));
          },
          onerror: () => reject(new Error('Network error')),
          ontimeout: () => reject(new Error('Segment timeout')),
        });
        return;
      }
      reject(new Error('GM_xmlhttpRequest unavailable'));
    });
  }

  async function downloadHlsStream(m3u8Url, fileName, options = {}) {
    const onProgress = typeof options.onProgress === 'function' ? options.onProgress : () => {};
    const isCancelled = typeof options.isCancelled === 'function' ? options.isCancelled : () => false;

    onProgress({ phase: 'playlist', pct: 0, text: 'Reading HLS playlist...' });
    let playlistUrl = m3u8Url;
    let parsed = parseHlsPlaylist(await gmFetchTextSimple(playlistUrl), playlistUrl);
    if (parsed.isMaster && parsed.bestVariant) {
      playlistUrl = parsed.bestVariant.url;
      const label = parsed.bestVariant.resolution || 'best';
      onProgress({ phase: 'playlist', pct: 2, text: `Selected ${label} variant...` });
      parsed = parseHlsPlaylist(await gmFetchTextSimple(playlistUrl), playlistUrl);
    }
    if (parsed.encrypted) {
      throw new Error(`Stream encrypted (${parsed.encryptMethod}). Use Copy .m3u8 / yt-dlp instead.`);
    }
    const segs = parsed.segments;
    if (!segs.length) throw new Error('No HLS segments found.');

    const chunks = new Array(segs.length);
    let nextIdx = 0;
    let doneCount = 0;
    let totalBytes = 0;
    let warnedLarge = false;

    const worker = async () => {
      while (!isCancelled()) {
        const idx = nextIdx;
        nextIdx += 1;
        if (idx >= segs.length) return;
        const buf = await gmFetchArrayBufferSimple(segs[idx]);
        chunks[idx] = buf;
        doneCount += 1;
        totalBytes += buf.byteLength || 0;
        const pct = Math.round((doneCount / segs.length) * 100);
        const mb = (totalBytes / (1024 * 1024)).toFixed(1);
        const warn = !warnedLarge && isTouchMobileDevice() && totalBytes > HLS_MOBILE_WARN_BYTES;
        if (warn) warnedLarge = true;
        onProgress({
          phase: 'downloading',
          pct,
          bytes: totalBytes,
          text: `${pct}% (${doneCount}/${segs.length}) · ${mb} MB${warn ? ' · Large file' : ''}`,
        });
      }
    };

    const workers = [worker(), worker(), worker()];
    await Promise.all(workers);
    if (isCancelled()) throw new Error('Download cancelled');

    onProgress({ phase: 'saving', pct: 100, bytes: totalBytes, text: 'Saving .ts file...' });
    const blob = new Blob(chunks, { type: 'video/mp2t' });
    triggerBlobDownload(blob, fileName || 'video.ts');
    return { ok: true, bytes: totalBytes, segments: segs.length };
  }

  function exportCurrentSubtitlesAsSrt() {
    const cues = overlayState && Array.isArray(overlayState.cues) ? overlayState.cues : [];
    if (!cues.length) return false;
    const delayMs = overlayState.settings ? Number(overlayState.settings.delayMs) || 0 : 0;
    const srt = exportCuesToSrt(cues, delayMs);
    if (!srt) return false;
    const title = (typeof unifiedPlayer !== 'undefined' && unifiedPlayer.active)
      ? unifiedPlayer.getTitleLabel()
      : (activeHistoryTitle() || 'subtitles');
    const blob = new Blob([srt], { type: 'text/plain;charset=utf-8' });
    return triggerBlobDownload(blob, sanitizeDownloadFilename(title, 'srt'));
  }

  installPassiveMediaSniffer();

  const unifiedPlayer = {
    active: false,
    video: null,
    doc: document,
    stageHost: null,
    shadow: null,
    ui: null,
    savedState: null,
    settings: loadSettings(),
    titleHint: '',
    locked: false,
    hudVisible: true,
    hudTimer: null,
    toastTimer: null,
    ccOpen: false,
    panelTab: 'subs',
    settingsTab: 'captions',
    subsHidden: false, // 'subs' | 'quality' | 'settings'
    lastResDims: '',
    lastQualityPollAt: 0,
    lastResumeSaveAt: 0,
    resumeOfferTime: 0,
    resumeTimer: null,
    ytVideoId: '',
    ytTracks: [],
    ytSelectedKey: '', // '' | '<vssId>' | '<vssId>:en' | '<vssId>:tl'
    ytDomMirrorActive: false,
    searchOpen: false,
    searchQuery: '',
    searchLoading: false,
    searchStatus: '',
    searchResults: [],
    searchFallback: null,
    searchPendingSeries: null,
    seeking: false,
    screenOrientation: 'landscape',
    brightness: 1.0,
    videoZoom: DEFAULT_ZOOM,
    videoPanX: 0,
    videoPanY: 0,
    requestedFs: false,
    enteredFsAt: 0,
    hadFullscreen: false,
    fromAutoFs: false,
    tickLoopId: null,
    cleanupList: [],
    lastSubText: '',
    lastSubDir: 'auto',

    getTitleLabel() {
      if (this.titleHint) return this.titleHint;
      const q = extractPageSearchQuery();
      if (q) return q;
      try {
        return (document.title || window.location.hostname || 'Unified Player')
          .replace(/\s*-\s*YouTube\s*$/i, '')
          .slice(0, 48);
      } catch (_) {
        return 'Unified Player';
      }
    },

    findVideoByHint(videoEl) {
      if (videoEl && videoEl.isConnected) return videoEl;
      const info = pickPrimaryVideoInfo();
      return info && info.video ? info.video : null;
    },

    enter(videoEl, options = {}) {
      const video = this.findVideoByHint(videoEl);
      if (!video) {
        return { ok: false, error: 'No active HTML5 video found.' };
      }
      if (this.active && this.video === video) {
        this.showHud(true);
        this.renderUi();
        return { ok: true, alreadyActive: true };
      }
      if (this.active) {
        this.exit({ skipExitFullscreen: true, silent: true });
      }

      const doc = video.ownerDocument || document;
      this.doc = doc;
      this.video = video;
      this.settings = loadSettings();
      if (options.settings && typeof options.settings === 'object') {
        this.settings = sanitizeSettings({ ...this.settings, ...options.settings });
      }
      this.screenOrientation = SCREEN_ORIENTATIONS.has(this.settings.preferredOrientation)
        ? this.settings.preferredOrientation
        : 'landscape';
      if (typeof options.titleHint === 'string' && options.titleHint.trim()) {
        this.titleHint = options.titleHint.trim();
      } else if (overlayState.pageQueryHint) {
        this.titleHint = overlayState.pageQueryHint;
      } else {
        this.titleHint = '';
      }
      this.locked = false;
      this.hudVisible = true;
      this.ccOpen = false;
      this.panelTab = 'subs';
      this.settingsTab = 'captions';
      this.subsHidden = false;
      this.lastResDims = '';
      this.lastQualityPollAt = 0;
      this.lastResumeSaveAt = 0;
      this.resumeOfferTime = 0;
      this.ytVideoId = getYouTubeVideoId();
      this.ytTracks = [];
      this.ytSelectedKey = '';
      this.ytDomMirrorActive = false;
      this.searchOpen = false;
      this.searchPendingSeries = null;
      this.seeking = false;
      this.brightness = 1.0;
      this.videoZoom = DEFAULT_ZOOM;
      this.videoPanX = 0;
      this.videoPanY = 0;
      this.fromAutoFs = Boolean(options.fromAutoFs);
      this.requestedFs = false;
      this.hadFullscreen = Boolean(getFullscreenElement(doc));
      this.enteredFsAt = 0;

      // Save exact DOM origin & inline video attributes for lossless exit()
      const parent = video.parentNode;
      const nextSibling = video.nextSibling;
      const placeholder = typeof doc.createComment === 'function' ? doc.createComment(' ss-video-home ') : null;
      const wasPlaying = !video.paused && !video.ended;
      const prevCssText = video.style ? video.style.cssText : '';
      const prevControls = video.hasAttribute('controls');
      const prevControlsProp = Boolean(video.controls);
      const prevPlaysInline = video.getAttribute('playsinline');
      const prevWebkitPlaysInline = video.getAttribute('webkit-playsinline');
      const prevRate = Number(video.playbackRate) || 1;

      if (parent) {
        try {
          parent.insertBefore(placeholder, nextSibling || null);
        } catch (_) { /* ignore */ }
      }

      this.savedState = {
        parent,
        nextSibling,
        placeholder,
        prevCssText,
        prevControls,
        prevControlsProp,
        prevPlaysInline,
        prevWebkitPlaysInline,
        prevRate,
        mode: 'reparent',
      };

      this.mountStage(doc);
      this.attachVideoToStage(video, wasPlaying);

      this.active = true;
      overlayState.trackedVideo = video;
      overlayState.trackedDoc = doc;

      // Apply saved speed, volume boost & fit
      try {
        video.playbackRate = clamp(this.settings.playerSpeed, 0.5, 2.0, 1);
      } catch (_) { /* ignore */ }
      this.applyVideoFit();
      this.applyVolumeBoost(this.settings.volumeBoost, true);

      // Pull cross-device resume/history on non-YouTube video open if due
      if (!isYouTubeHost()) {
        const cfg = loadSyncConfig();
        if (cfg.provider !== 'none' && cfg.autoSync && (Date.now() - (cfg.lastSyncAt || 0) > 30000)) {
          runCloudSyncNow({ reason: 'player-enter' }).then((res) => {
            if (res && res.ok && this.active && this.video) {
              const syncedT = loadResumeTime();
              if (syncedT >= 15 && (Number(this.video.currentTime) || 0) < 10 && (!this.resumeOfferTime || syncedT > this.resumeOfferTime)) {
                this.resumeOfferTime = syncedT;
                this.renderUi();
              }
            }
          }).catch(() => {});
        }
      }

      // Auto-seek if user navigated here via a History "Resume" click, otherwise offer 1-tap Resume pill
      const appliedPending = applyPendingResumeToVideo(video, (t) => {
        this.resumeOfferTime = 0;
        this.showToast(`Resumed ${formatClockTime(t)}`);
      });

      // Offer 1-tap Resume when reopening a movie/episode mid-way (skipped on YouTube)
      const savedT = !appliedPending ? loadResumeTime() : 0;
      const curT = Number(video.currentTime) || 0;
      if (savedT >= 15 && curT < 10) {
        this.resumeOfferTime = savedT;
        if (this.resumeTimer) clearTimeout(this.resumeTimer);
        this.resumeTimer = setTimeout(() => {
          this.resumeOfferTime = 0;
          if (this.ui && this.ui.resumeBtn) this.ui.resumeBtn.hidden = true;
        }, 6500);
      }

      // YouTube Native Mode: discover caption tracks & auto-load English (or active YT CC)
      if (isYouTubeHost()) {
        this.refreshYouTubeCaptions(true);
      } else {
        this.autoLoadNativeTextTrack();
      }

      this.bindStageEvents();
      this.applyOrientationLayout(this.screenOrientation || 'landscape');
      this.renderUi();
      this.scheduleHudHide();
      this.startTickLoop();

      if (overlayState.active) {
        renderOverlayTick();
      }

      if (options.requestFs && this.stageHost && typeof this.stageHost.requestFullscreen === 'function' && !getFullscreenElement(doc)) {
        try {
          const p = this.stageHost.requestFullscreen({ navigationUI: 'hide' });
          this.requestedFs = true;
          this.enteredFsAt = Date.now();
          if (p && typeof p.then === 'function') {
            p.then(() => {
              this.hadFullscreen = true;
              this.tryLockLandscape();
              this.renderUi();
            }).catch(() => {
              this.requestedFs = false;
            });
          }
        } catch (_) {
          try {
            this.stageHost.requestFullscreen();
            this.requestedFs = true;
            this.enteredFsAt = Date.now();
          } catch (__) {
            this.requestedFs = false;
          }
        }
      } else if (getFullscreenElement(doc)) {
        this.hadFullscreen = true;
        this.tryLockLandscape();
      }

      removeFsBar();
      detachFullscreenGestures();
      if (!IS_TOP) {
        postToTop({ type: 'takeover:state', frameId: FRAME_ID, active: true, ok: true });
      } else {
        topController.renderUi();
      }
      return { ok: true, mode: this.savedState.mode };
    },

    tryLockLandscape() {
      if (this.screenOrientation === 'auto') {
        this.applyOrientationLayout('auto');
        return;
      }
      this.lockScreenOrientation(this.screenOrientation === 'portrait' ? 'portrait' : 'landscape', { silent: true });
    },

    tryUnlockOrientation() {
      try {
        if (window.screen && window.screen.orientation && typeof window.screen.orientation.unlock === 'function') {
          window.screen.orientation.unlock();
        }
      } catch (_) { /* ignore */ }
    },

    isPortraitViewport() {
      return isPortraitViewport();
    },

    isPortraitUi() {
      const shell = this.ui && this.ui.shell;
      if (shell && shell.classList.contains('force-landscape')) return false;
      if (shell && shell.classList.contains('force-portrait')) return true;
      if (this.screenOrientation === 'portrait') return true;
      // On PC/desktop, avoid flashing portrait layout on narrow/tiled windows entering fullscreen.
      if (!isTouchMobileDevice()) return false;
      // Width / aspect driven: narrow or taller-than-wide player => portrait layout.
      const w = shell ? shell.clientWidth : 0;
      const h = shell ? shell.clientHeight : 0;
      if (w > 0 && h > 0) return h > w || w < 560;
      return this.isPortraitViewport();
    },

    displayFontSize() {
      const shell = this.ui && this.ui.shell;
      return adaptiveDisplayFontSize(overlayState.settings.fontSize, {
        forceLandscape: Boolean(shell && shell.classList.contains('force-landscape')),
        forcePortrait: Boolean(shell && shell.classList.contains('force-portrait')),
        preferPortrait: this.screenOrientation === 'portrait',
      });
    },

    applyOrientationLayout(mode = this.screenOrientation) {
      const shell = this.ui && this.ui.shell;
      if (!shell) return;
      const next = SCREEN_ORIENTATIONS.has(mode) ? mode : 'landscape';
      const isMobile = isTouchMobileDevice();
      const portraitVp = this.isPortraitViewport();
      // Only force 90deg CSS rotation on mobile touch devices (prevents PC portrait flicker on fullscreen).
      shell.classList.toggle('force-landscape', isMobile && next === 'landscape' && portraitVp);
      shell.classList.toggle('force-portrait', isMobile && next === 'portrait' && !portraitVp);
      shell.classList.toggle('portrait-ui', this.isPortraitUi());
      if (this.ui && this.ui.stOrientButtons) {
        for (const btn of this.ui.stOrientButtons) btn.classList.toggle('active', btn.dataset.orient === next);
      }
      this.applyVideoTransform();
      // Font / clearance depend on force-* classes — refresh live cue box.
      if (this.lastSubText) this.renderSubtitle(this.lastSubText, this.lastSubDir || 'auto');
    },

    lockScreenOrientation(mode, options = {}) {
      const next = SCREEN_ORIENTATIONS.has(mode) ? mode : 'landscape';
      this.screenOrientation = next;
      // Always apply CSS layout fallback (works even when OS orientation.lock is blocked).
      this.applyOrientationLayout(next);
      if (next === 'auto') {
        this.tryUnlockOrientation();
        if (!options.silent) this.showToast('Orient: Auto');
        return true;
      }
      if (isTouchMobileDevice()) {
        try {
          if (window.screen && window.screen.orientation && typeof window.screen.orientation.lock === 'function') {
            const p = window.screen.orientation.lock(next);
            if (p && typeof p.then === 'function') {
              p.then(() => {
                // Real lock succeeded — viewport should match; clear CSS force.
                this.applyOrientationLayout(next);
              }).catch(() => {
                // Keep CSS forced layout; no scary toast.
              });
            }
          }
        } catch (_) { /* ignore — CSS fallback already applied */ }
      }
      if (!options.silent) {
        this.showToast(next === 'portrait' ? 'Portrait' : 'Landscape');
      }
      return true;
    },

    toggleScreenOrientation() {
      const next = this.screenOrientation === 'portrait'
        ? 'landscape'
        : (this.screenOrientation === 'auto' ? (this.isPortraitViewport() ? 'landscape' : 'portrait') : 'portrait');
      this.lockScreenOrientation(next);
    },

    mountStage(doc) {
      const existing = doc.getElementById(STAGE_HOST_ID);
      if (existing) existing.remove();

      const host = doc.createElement('sub-stream-stage');
      host.id = STAGE_HOST_ID;
      host.style.cssText = 'display:block !important;position:fixed !important;inset:0 !important;top:0 !important;left:0 !important;width:100% !important;height:100% !important;z-index:2147483646 !important;background:#000 !important;margin:0 !important;padding:0 !important;border:0 !important;';

      const shadow = host.attachShadow({ mode: 'closed' });
      const el = (tag, props, children) => createUiEl(doc, tag, props, children);

      const styleEl = doc.createElement('style');
      styleEl.textContent = `
        :host {
          --accent: #1ed760;
          --accent-press: #17b84e;
          --text: #f3fff8;
          --muted: #a8bab1;
          --surface: rgba(8, 16, 15, 0.88);
          --stroke: rgba(255, 255, 255, 0.14);
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
          color: var(--text);
          user-select: none;
          -webkit-user-select: none;
        }
        * { box-sizing: border-box; }
        [hidden] { display: none !important; }
        button {
          all: unset;
          display: inline-flex; align-items: center; justify-content: center; gap: 5px;
          cursor: pointer; touch-action: manipulation; -webkit-tap-highlight-color: transparent;
          border-radius: 10px; color: var(--text); font: inherit;
        }
        .ss-up-shell {
          position: relative; width: 100%; height: 100%; background: #000;
          display: flex; align-items: center; justify-content: center; overflow: hidden;
        }
        /* Forced orientation when OS screen.orientation.lock is blocked (common on YouTube / desktop). */
        .ss-up-shell.force-landscape,
        .ss-up-shell.force-portrait {
          position: absolute; top: 50%; left: 50%;
          width: 100vh; width: 100dvh; height: 100vw; height: 100dvw;
          max-width: none; max-height: none;
          transform-origin: center center;
        }
        .ss-up-shell.force-landscape { transform: translate(-50%, -50%) rotate(90deg); }
        .ss-up-shell.force-portrait { transform: translate(-50%, -50%) rotate(-90deg); }
        .ss-up-shell.css-mode { background: transparent; pointer-events: none; }
        .ss-up-shell.css-mode .ss-up-gestures,
        .ss-up-shell.css-mode .ss-up-top,
        .ss-up-shell.css-mode .ss-up-bottom,
        .ss-up-shell.css-mode .ss-up-cc-panel,
        .ss-up-shell.css-mode .ss-up-unlock { pointer-events: auto; }
        .ss-up-slot {
          width: 100%; height: 100%; display: flex; align-items: center; justify-content: center;
        }
        .ss-up-slot::slotted(video) {
          width: 100% !important; height: 100% !important;
          max-width: 100% !important; max-height: 100% !important;
          position: static !important; inset: auto !important;
          margin: 0 !important; padding: 0 !important;
          background: #000 !important;
        }
        .ss-up-gestures {
          position: absolute; inset: 0; z-index: 2; touch-action: none;
        }
        .ss-up-subs {
          position: absolute; left: 50%; transform: translateX(-50%);
          z-index: 3; pointer-events: none;
          max-width: min(92%, 1100px); text-align: center;
          padding: 4px 12px; color: #ffffff; font-weight: 600; line-height: 1.25;
          text-shadow: 0 1px 3px rgba(0,0,0,0.95), 0 2px 8px rgba(0,0,0,0.85), 0 0 2px rgba(0,0,0,0.95);
          transition: opacity 120ms ease, font-size 120ms ease, bottom 120ms ease;
        }
        .ss-up-subs.box {
          padding: 8px 16px; border-radius: 10px; background: rgba(2, 6, 5, 0.76);
        }
        .ss-up-subs-text { white-space: pre-line; word-break: break-word; }
        /* force-* shells swap width/height + rotate; % is shell-relative (vw is still phone upright). */
        .ss-up-shell.force-landscape .ss-up-subs,
        .ss-up-shell.force-portrait .ss-up-subs {
          max-width: min(90%, 920px);
          padding: 2px 8px;
          line-height: 1.12;
          font-weight: 600;
        }
        .ss-up-shell.force-landscape .ss-up-subs.box,
        .ss-up-shell.force-portrait .ss-up-subs.box {
          padding: 4px 10px; border-radius: 8px;
        }
        .ss-up-shell.portrait-ui .ss-up-subs {
          max-width: min(92%, 420px);
          padding: 3px 10px;
          line-height: 1.2;
        }
        .ss-up-shell.portrait-ui .ss-up-subs.box { padding: 6px 12px; border-radius: 8px; }
        .ss-up-toast {
          position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%);
          z-index: 5; pointer-events: none;
          display: flex; flex-direction: column; align-items: center; gap: 6px;
          padding: 12px 18px; border-radius: 14px;
          background: rgba(8, 16, 15, 0.88); border: 1px solid rgba(53, 223, 134, 0.35);
          font-size: 16px; font-weight: 800; opacity: 0; transition: opacity 150ms ease;
        }
        .ss-up-toast.show { opacity: 1; }
        .ss-up-toast-bar {
          width: 110px; height: 5px; border-radius: 999px;
          background: rgba(255, 255, 255, 0.18); overflow: hidden;
        }
        .ss-up-toast-fill { height: 100%; background: var(--accent); border-radius: 999px; }
        .ss-up-top {
          position: absolute; top: 0; left: 0; right: 0; z-index: 4;
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          padding: max(12px, env(safe-area-inset-top, 0px)) max(14px, env(safe-area-inset-right, 0px)) 14px max(14px, env(safe-area-inset-left, 0px));
          background: linear-gradient(180deg, rgba(2, 6, 5, 0.86) 0%, rgba(2, 6, 5, 0) 100%);
          transition: opacity 200ms ease, transform 200ms ease;
        }
        .ss-up-top.hidden-hud { opacity: 0; pointer-events: none; transform: translateY(-10px); }
        .ss-up-title-wrap { min-width: 0; display: flex; align-items: center; gap: 8px; }
        .ss-up-brand {
          font-size: 11px; font-weight: 800; letter-spacing: 0.04em;
          padding: 3px 8px; border-radius: 999px;
          background: rgba(53, 223, 134, 0.16); color: var(--accent);
          border: 1px solid rgba(53, 223, 134, 0.38); flex: 0 0 auto;
        }
        .ss-up-title {
          font-size: 13.5px; font-weight: 700; color: var(--text);
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: min(72vw, 720px);
        }
        .ss-up-top-acts { display: flex; align-items: center; gap: 6px; flex: 0 0 auto; }
        .ss-up-chip-btn {
          height: 34px; padding: 0 10px; border-radius: 999px;
          background: rgba(255, 255, 255, 0.1); border: 1px solid var(--stroke);
          font-size: 12px; font-weight: 700; white-space: nowrap; flex: 0 0 auto;
        }
        .ss-up-res-btn { font-variant-numeric: tabular-nums; }
        .ss-up-chip-btn:hover, .ss-up-chip-btn:active { background: rgba(255, 255, 255, 0.2); }
        .ss-up-chip-btn.active { background: rgba(53, 223, 134, 0.22); border-color: var(--accent); color: var(--accent); }
        .ss-up-icon-btn {
          width: 36px; height: 36px; border-radius: 999px;
          background: rgba(255, 255, 255, 0.1); border: 1px solid var(--stroke);
        }
        .ss-up-icon-btn:hover, .ss-up-icon-btn:active { background: rgba(255, 255, 255, 0.2); }
        .ss-up-icon-btn.danger { background: rgba(255, 93, 108, 0.22); border-color: rgba(255, 93, 108, 0.45); color: #ffb3ba; }

        .ss-up-bottom {
          position: absolute; bottom: 0; left: 0; right: 0; z-index: 4;
          display: flex; flex-direction: column; gap: 2px;
          touch-action: none;
          padding: 18px max(16px, env(safe-area-inset-right, 0px)) max(10px, env(safe-area-inset-bottom, 0px)) max(16px, env(safe-area-inset-left, 0px));
          background: linear-gradient(0deg, rgba(2, 6, 5, 0.90) 0%, rgba(2, 6, 5, 0.44) 58%, rgba(2, 6, 5, 0) 100%);
          transition: opacity 200ms ease, transform 200ms ease;
        }
        .ss-up-bottom.hidden-hud { opacity: 0; pointer-events: none; transform: translateY(10px); }

        .ss-up-seek-row {
          display: flex; align-items: center; width: 100%;
        }
        .ss-up-seek-wrap {
          position: relative; flex: 1 1 auto; min-width: 0; height: 30px;
          display: flex; align-items: center; cursor: pointer; touch-action: none;
        }
        .ss-up-seek-track {
          position: relative; width: 100%; height: 4px; border-radius: 999px;
          background: rgba(255, 255, 255, 0.28); overflow: hidden;
          transition: height 120ms ease;
        }
        .ss-up-seek-wrap:hover .ss-up-seek-track,
        .ss-up-seek-wrap:active .ss-up-seek-track { height: 6px; }
        .ss-up-seek-buf {
          position: absolute; top: 0; left: 0; bottom: 0; width: 0%;
          background: rgba(255, 255, 255, 0.36);
        }
        .ss-up-seek-fill {
          position: absolute; top: 0; left: 0; bottom: 0; width: 0%;
          background: var(--accent);
        }
        .ss-up-seek-thumb {
          position: absolute; top: 50%; left: 0%; width: 13px; height: 13px;
          border-radius: 50%; background: var(--accent);
          transform: translate(-50%, -50%); box-shadow: 0 0 0 3px rgba(30, 215, 96, 0.25);
          transition: transform 120ms ease;
        }
        .ss-up-seek-wrap:hover .ss-up-seek-thumb,
        .ss-up-seek-wrap:active .ss-up-seek-thumb { transform: translate(-50%, -50%) scale(1.15); }

        /* Standard edge-to-edge control bar: playback + volume + time on left, tools + fullscreen on right. */
        .ss-up-dock {
          display: flex; align-items: center; justify-content: space-between; gap: 12px;
          width: 100%; min-height: 44px; padding: 0;
          background: transparent; border: 0; box-shadow: none;
        }
        .ss-up-dock svg { stroke-width: 1.8; }
        .ss-up-bar-left, .ss-up-bar-right {
          display: flex; align-items: center; gap: 2px; min-width: 0;
        }
        .ss-up-bar-left { flex: 1 1 auto; }
        .ss-up-bar-right { flex: 0 0 auto; gap: 4px; }
        .ss-up-dock-btn {
          flex: 0 0 auto;
          box-sizing: border-box;
          min-width: 38px; height: 38px; padding: 0 7px;
          border-radius: 8px;
          background: transparent; border: 0;
          color: #fff;
          display: inline-flex; align-items: center; justify-content: center; gap: 5px;
          transition: background 120ms ease, color 120ms ease;
        }
        .ss-up-dock-btn:hover, .ss-up-dock-btn:active { background: rgba(255, 255, 255, 0.14); }
        .ss-up-dock-btn.active { color: var(--accent); }
        .ss-up-dock-btn.play {
          width: 40px; height: 40px; min-width: 40px; padding: 0;
          border-radius: 10px;
          color: #fff;
        }
        .ss-up-dock-btn.play:hover, .ss-up-dock-btn.play:active { background: rgba(30, 215, 96, 0.22); color: var(--accent); }
        .ss-up-skip-face {
          position: relative; display: inline-flex; align-items: center; justify-content: center;
          width: 24px; height: 24px;
        }
        .ss-up-skip-num {
          position: absolute; inset: 0; display: grid; place-items: center;
          font-size: 8px; font-weight: 700; line-height: 1; pointer-events: none; padding-top: 1px;
        }
        .ss-up-time-group {
          display: inline-flex; align-items: center; gap: 4px; margin-left: 6px;
          white-space: nowrap; flex: 0 0 auto;
        }
        .ss-up-time {
          font-size: 12.5px; font-weight: 600; color: rgba(255, 255, 255, 0.96);
          font-variant-numeric: tabular-nums; white-space: nowrap;
        }
        .ss-up-time-sep { font-size: 12px; color: rgba(255, 255, 255, 0.45); }
        .ss-up-time.dur { color: rgba(255, 255, 255, 0.68); }
        .ss-up-pill-btn {
          height: 34px; min-width: 36px; padding: 0 9px; border-radius: 8px;
          background: rgba(255, 255, 255, 0.08);
          border: 1px solid rgba(255, 255, 255, 0.12);
        }
        .ss-up-pill-btn:hover, .ss-up-pill-btn:active {
          background: rgba(255, 255, 255, 0.18);
          border-color: rgba(255, 255, 255, 0.24);
        }
        .ss-up-pill-btn.active {
          background: rgba(30, 215, 96, 0.18);
          border-color: rgba(30, 215, 96, 0.48);
          color: var(--accent);
        }
        .ss-up-dock-val {
          font-size: 12.5px; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap;
          max-width: 5.5em; overflow: hidden; text-overflow: ellipsis;
        }
        .ss-up-cc-state { display: none; font-size: 11px; font-weight: 700; }
        .ss-up-vol-wrap {
          flex: 0 0 auto; display: inline-flex; align-items: center; gap: 4px; margin-left: 2px;
        }
        .ss-up-vol-range {
          -webkit-appearance: none; appearance: none; background: transparent;
          width: 74px; height: 18px; margin: 0; cursor: pointer; --vol: 100%;
        }
        .ss-up-vol-range::-webkit-slider-runnable-track {
          height: 3px; border-radius: 999px;
          background: linear-gradient(90deg, var(--accent) var(--vol), rgba(255, 255, 255, 0.28) var(--vol));
        }
        .ss-up-vol-range::-webkit-slider-thumb {
          -webkit-appearance: none; appearance: none; width: 12px; height: 12px; margin-top: -4.5px;
          border-radius: 50%; background: #fff; border: 0; box-shadow: 0 0 0 2px rgba(0, 0, 0, 0.28);
        }
        .ss-up-vol-range::-moz-range-track { height: 3px; border-radius: 999px; background: rgba(255, 255, 255, 0.28); }
        .ss-up-vol-range::-moz-range-progress { height: 3px; border-radius: 999px; background: var(--accent); }
        .ss-up-vol-range::-moz-range-thumb { width: 12px; height: 12px; border-radius: 50%; background: #fff; border: 0; }

        /* ---- Portrait / narrow phone: slim 2-row standard stack without side overflow ---- */
        .ss-up-shell.portrait-ui .ss-up-bottom {
          gap: 6px;
          padding: 14px max(12px, env(safe-area-inset-right, 0px)) max(12px, env(safe-area-inset-bottom, 0px)) max(12px, env(safe-area-inset-left, 0px));
        }
        .ss-up-shell.portrait-ui .ss-up-dock {
          flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 6px; min-height: 0;
        }
        .ss-up-shell.portrait-ui .ss-up-bar-left {
          width: 100%; justify-content: space-between;
        }
        .ss-up-shell.portrait-ui .ss-up-bar-right {
          width: 100%; justify-content: space-between;
          padding: 4px 6px; border-radius: 12px;
          background: rgba(16, 18, 22, 0.68);
          border: 1px solid rgba(255, 255, 255, 0.10);
        }
        .ss-up-shell.portrait-ui .ss-up-vol-range { display: none; }
        .ss-up-shell.portrait-ui .ss-up-time-group { margin-left: auto; }
        .ss-up-shell.portrait-ui .ss-up-time { font-size: 12px; }
        .ss-up-shell.portrait-ui .ss-up-cc-state { display: inline; }
        .ss-up-shell.portrait-ui .ss-up-brand { display: none; }
        .ss-up-shell.portrait-ui .ss-up-title { max-width: min(78vw, 280px); font-size: 12.5px; }
        .ss-up-shell.portrait-ui .ss-up-cc-panel {
          left: max(10px, env(safe-area-inset-left, 0px));
          right: max(10px, env(safe-area-inset-right, 0px));
          width: auto;
          bottom: max(130px, calc(env(safe-area-inset-bottom, 0px) + 124px));
          max-height: min(56vh, calc(100vh - 180px));
        }
        .ss-up-shell.portrait-ui .ss-up-resume {
          bottom: max(130px, calc(env(safe-area-inset-bottom, 0px) + 124px));
        }
        @media (pointer: coarse) {
          .ss-up-shell:not(.portrait-ui) .ss-up-dock-btn { min-width: 42px; height: 42px; }
          .ss-up-shell:not(.portrait-ui) .ss-up-pill-btn { height: 36px; }
        }

        .ss-up-unlock {
          position: absolute; top: max(16px, env(safe-area-inset-top, 0px)); left: 50%;
          transform: translateX(-50%); z-index: 6;
          height: 38px; padding: 0 14px; border-radius: 999px;
          background: rgba(8, 16, 15, 0.92); border: 1px solid var(--accent);
          color: var(--accent); font-size: 12.5px; font-weight: 800;
        }

        .ss-up-cc-panel {
          position: absolute; bottom: max(92px, calc(env(safe-area-inset-bottom, 0px) + 86px));
          right: max(16px, env(safe-area-inset-right, 0px)); z-index: 6;
          width: min(336px, calc(100vw - 28px)); max-height: min(74vh, calc(100vh - 120px)); overflow-y: auto;
          overscroll-behavior: contain;
          background: rgba(13, 16, 20, 0.94);
          -webkit-backdrop-filter: blur(18px); backdrop-filter: blur(18px);
          border: 1px solid rgba(255, 255, 255, 0.12);
          border-radius: 14px; padding: 12px; display: flex; flex-direction: column; gap: 10px;
          box-shadow: 0 20px 48px rgba(0, 0, 0, 0.72);
        }
        .ss-up-cc-panel.compact {
          width: min(228px, calc(100vw - 28px));
          padding: 8px;
          gap: 6px;
        }
        .ss-up-panel-head {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          padding-bottom: 8px; border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        }
        .ss-up-cc-panel.compact .ss-up-panel-head { padding: 2px 4px 6px; }
        .ss-up-panel-title-wrap { display: flex; align-items: center; gap: 6px; min-width: 0; }
        .ss-up-panel-title { font-size: 13px; font-weight: 800; letter-spacing: 0.01em; color: var(--text); }
        .ss-up-panel-badge {
          font-size: 10.5px; font-weight: 700; color: var(--muted);
          padding: 2px 6px; border-radius: 999px;
          background: rgba(255, 255, 255, 0.07);
        }
        .ss-up-panel-head-acts { display: flex; align-items: center; gap: 6px; }
        .ss-up-section { display: flex; flex-direction: column; gap: 10px; }
        .ss-up-cc-panel.compact .ss-up-section { gap: 4px; }
        .ss-up-cc-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
        .ss-up-cc-lbl { font-size: 11.5px; font-weight: 600; color: rgba(255, 255, 255, 0.68); }
        .ss-up-cc-val { font-size: 12px; font-weight: 800; color: var(--accent); font-variant-numeric: tabular-nums; }
        .ss-up-range { width: 100%; accent-color: var(--accent); height: 22px; cursor: pointer; margin: 0; }
        .ss-up-menu-list {
          display: flex; flex-direction: column; gap: 2px;
          max-height: 220px; overflow-y: auto; overscroll-behavior: contain;
        }
        .ss-up-menu-item {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          width: 100%; height: 34px; padding: 0 10px; border-radius: 8px;
          background: transparent; color: rgba(255, 255, 255, 0.9);
          font-size: 12.5px; font-weight: 600; text-align: left;
          transition: background 110ms ease, color 110ms ease;
        }
        .ss-up-menu-item:hover, .ss-up-menu-item:active { background: rgba(255, 255, 255, 0.08); }
        .ss-up-menu-item.active {
          background: rgba(53, 223, 134, 0.14);
          color: var(--accent);
        }
        .ss-up-menu-left { display: flex; align-items: center; gap: 6px; min-width: 0; }
        .ss-up-menu-left > span:first-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ss-up-menu-tag {
          font-size: 9.5px; font-weight: 800; letter-spacing: 0.03em;
          padding: 1px 5px; border-radius: 4px;
          background: rgba(255, 255, 255, 0.1); color: rgba(255, 255, 255, 0.72);
          flex: 0 0 auto;
        }
        .ss-up-menu-item.active .ss-up-menu-tag {
          background: rgba(53, 223, 134, 0.22); color: var(--accent);
        }
        .ss-up-menu-check { display: none; flex: 0 0 auto; color: var(--accent); }
        .ss-up-menu-item.active .ss-up-menu-check { display: inline-flex; }
        .ss-up-offset-grid {
          display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px;
        }
        .ss-up-offset-grid .ss-up-chip-btn {
          width: 100%; height: 30px; padding: 0 4px; border-radius: 8px;
          font-size: 11.5px; font-variant-numeric: tabular-nums;
          background: rgba(255, 255, 255, 0.07); border: 1px solid rgba(255, 255, 255, 0.08);
        }
        .ss-up-actions-grid {
          display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
        }
        .ss-up-actions-grid .ss-up-chip-btn {
          width: 100%; height: 34px; border-radius: 9px;
          background: rgba(255, 255, 255, 0.08); border: 1px solid rgba(255, 255, 255, 0.1);
        }
        .ss-up-danger-btn {
          width: 100%; height: 32px; border-radius: 9px;
          background: rgba(255, 93, 108, 0.14); border: 1px solid rgba(255, 93, 108, 0.34);
          color: #ffb3ba; font-size: 12px; font-weight: 700;
        }
        .ss-up-danger-btn:hover, .ss-up-danger-btn:active { background: rgba(255, 93, 108, 0.24); }
        .ss-up-yt-quick {
          display: grid; grid-template-columns: 1fr 1fr; gap: 6px;
        }
        .ss-up-yt-quick .ss-up-chip-btn {
          width: 100%; height: 30px; border-radius: 8px; font-size: 11.5px;
        }
        .ss-up-swatch {
          width: 24px; height: 24px; border-radius: 50%;
          border: 2px solid rgba(255, 255, 255, 0.24);
          transition: transform 110ms ease;
        }
        .ss-up-swatch.active {
          border-color: var(--accent);
          box-shadow: 0 0 0 2px rgba(53, 223, 134, 0.4);
          transform: scale(1.08);
        }
        .ss-up-seg {
          display: grid; grid-template-columns: repeat(3, 1fr); gap: 4px;
          background: rgba(255, 255, 255, 0.05); padding: 3px; border-radius: 9px;
          border: 1px solid rgba(255, 255, 255, 0.08);
        }
        .ss-up-seg.two { grid-template-columns: repeat(2, 1fr); }
        .ss-up-seg.four { grid-template-columns: repeat(4, 1fr); }
        .ss-up-seg button {
          min-height: 28px; border-radius: 6px; font-size: 11px; font-weight: 700; color: rgba(255, 255, 255, 0.62);
        }
        .ss-up-seg button.active {
          background: rgba(53, 223, 134, 0.2); color: var(--accent);
          box-shadow: inset 0 0 0 1px rgba(53, 223, 134, 0.36);
        }
        .ss-up-kbd-row {
          display: flex; flex-wrap: wrap; gap: 6px; padding-top: 6px;
          border-top: 1px solid rgba(255, 255, 255, 0.08);
          font-size: 10.5px; color: rgba(255, 255, 255, 0.56);
        }
        .ss-up-kbd {
          display: inline-flex; align-items: center; gap: 3px;
        }
        .ss-up-kbd kbd {
          font-family: inherit; font-size: 10px; font-weight: 700;
          padding: 1px 5px; border-radius: 4px;
          background: rgba(255, 255, 255, 0.1); color: rgba(255, 255, 255, 0.88);
        }
        .ss-up-seek-tip {
          position: absolute; bottom: 22px; left: 0; transform: translateX(-50%);
          padding: 3px 7px; border-radius: 6px; pointer-events: none;
          background: rgba(13, 16, 20, 0.94); border: 1px solid rgba(255, 255, 255, 0.14);
          font-size: 11px; font-weight: 700; font-variant-numeric: tabular-nums; color: #fff;
          white-space: nowrap; box-shadow: 0 4px 12px rgba(0, 0, 0, 0.5);
        }
        .ss-up-stats-grid {
          display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px;
          padding: 4px 0 6px;
        }
        .ss-up-stats-cell { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
        .ss-up-stats-lbl { font-size: 11px; font-weight: 600; color: rgba(255, 255, 255, 0.58); }
        .ss-up-stats-val {
          font-size: 14.5px; font-weight: 800; color: #ffffff;
          font-variant-numeric: tabular-nums; white-space: nowrap;
        }
        .ss-up-stats-sub {
          font-size: 10.5px; font-weight: 600; color: rgba(255, 255, 255, 0.48);
          font-variant-numeric: tabular-nums; white-space: nowrap;
        }
        .ss-up-stats-hash-box {
          display: flex; flex-direction: column; gap: 6px;
          padding-top: 8px; border-top: 1px solid rgba(255, 255, 255, 0.08);
        }
        .ss-up-stats-hash-row {
          display: flex; align-items: center; justify-content: space-between; gap: 10px;
          padding: 6px 8px; border-radius: 8px;
          background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.08);
        }
        .ss-up-stats-hash {
          flex: 1 1 auto; min-width: 0;
          font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
          font-size: 11.5px; color: rgba(255, 255, 255, 0.86);
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .ss-up-hist-list {
          display: flex; flex-direction: column; gap: 6px;
          max-height: 220px; overflow-y: auto; overscroll-behavior: contain;
        }
        .ss-up-hist-card {
          display: flex; flex-direction: column; gap: 5px;
          padding: 8px 9px; border-radius: 10px;
          background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.09);
        }
        .ss-up-hist-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px; }
        .ss-up-hist-title {
          font-size: 12px; font-weight: 700; color: var(--text); line-height: 1.25;
          word-break: break-word; flex: 1 1 auto; min-width: 0;
        }
        .ss-up-hist-meta {
          font-size: 10.5px; color: var(--muted); font-variant-numeric: tabular-nums;
        }
        .ss-up-hist-bar {
          width: 100%; height: 3px; border-radius: 999px;
          background: rgba(255, 255, 255, 0.14); overflow: hidden;
        }
        .ss-up-hist-fill { height: 100%; background: var(--accent); border-radius: 999px; }
        .ss-up-hist-foot { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
        .ss-up-cc-input {
          all: unset; flex: 1 1 auto; min-width: 0; height: 34px; padding: 0 10px;
          border-radius: 9px; background: rgba(2, 6, 5, 0.92); border: 1px solid var(--stroke);
          color: var(--text); font-size: 14px;
        }
        .ss-up-cc-results { display: flex; flex-direction: column; gap: 5px; max-height: 180px; overflow-y: auto; }
        .ss-up-cc-item {
          display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
          width: 100%; padding: 7px 9px; border-radius: 9px;
          background: rgba(255, 255, 255, 0.06); border: 1px solid var(--stroke);
          text-align: left; font-size: 12.5px; font-weight: 600;
        }
        .ss-up-cc-item-meta { font-size: 11px; font-weight: 500; color: var(--muted); }
        .ss-up-cue-preview {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
          padding: 7px 9px; border-radius: 10px;
          background: rgba(53, 223, 134, 0.08); border: 1px solid rgba(53, 223, 134, 0.24);
        }
        .ss-up-cue-text {
          min-width: 0; flex: 1 1 auto; font-size: 11.5px; line-height: 1.3; color: var(--text);
          overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
        }
        .ss-up-cue-ts { font-size: 10.5px; font-weight: 800; color: var(--accent); font-variant-numeric: tabular-nums; margin-right: 6px; }
        .ss-up-resume {
          position: absolute; bottom: max(92px, calc(env(safe-area-inset-bottom, 0px) + 86px));
          left: max(16px, env(safe-area-inset-left, 0px)); z-index: 6;
          height: 36px; padding: 0 14px; border-radius: 999px;
          background: rgba(8, 16, 15, 0.94); border: 1px solid var(--accent);
          color: var(--accent); font-size: 12.5px; font-weight: 800;
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.5);
        }
        .ss-up-se-input {
          all: unset; width: 48px; height: 30px; padding: 0 6px; text-align: center;
          border-radius: 8px; background: rgba(2, 6, 5, 0.92); border: 1px solid var(--stroke);
          color: var(--text); font-size: 12.5px; font-weight: 700; font-variant-numeric: tabular-nums;
        }
      `;

      const slot = el('slot', { className: 'ss-up-slot' });
      const gestures = el('div', { className: 'ss-up-gestures' });
      const subText = el('span', { className: 'ss-up-subs-text', dir: 'auto' });
      const subsBox = el('div', { className: 'ss-up-subs', hidden: true }, [subText]);

      const toastLabel = el('span');
      const toastFill = el('div', { className: 'ss-up-toast-fill' });
      const toastBar = el('div', { className: 'ss-up-toast-bar', hidden: true }, [toastFill]);
      const toast = el('div', { className: 'ss-up-toast' }, [toastLabel, toastBar]);

      const titleSpan = el('span', { className: 'ss-up-title', text: this.getTitleLabel() });
      const zoomChipBtn = el('button', { type: 'button', className: 'ss-up-chip-btn active', hidden: true, title: 'Reset Zoom (Z)', text: '1.00× · Reset' });
      const dlBtn = el('button', { type: 'button', className: 'ss-up-icon-btn', title: 'Download Video (G)', 'aria-label': 'Download Video' }, [createSvgIcon(doc, 'download', 17)]);
      const lockBtn = el('button', { type: 'button', className: 'ss-up-icon-btn', title: 'Lock controls' }, [createSvgIcon(doc, 'lock', 17)]);
      const exitBtn = el('button', { type: 'button', className: 'ss-up-icon-btn danger', title: 'Exit Unified Player' }, [createSvgIcon(doc, 'close', 18)]);

      const topBar = el('div', { className: 'ss-up-top' }, [
        el('div', { className: 'ss-up-title-wrap' }, [
          el('span', { className: 'ss-up-brand', text: 'SUB STREAM' }),
          titleSpan,
        ]),
        el('div', { className: 'ss-up-top-acts' }, [zoomChipBtn, dlBtn, lockBtn, exitBtn]),
      ]);

      const seekBuf = el('div', { className: 'ss-up-seek-buf' });
      const seekFill = el('div', { className: 'ss-up-seek-fill' });
      const seekThumb = el('div', { className: 'ss-up-seek-thumb' });
      const seekTip = el('div', { className: 'ss-up-seek-tip', hidden: true, text: '0:00' });
      const seekWrap = el('div', { className: 'ss-up-seek-wrap' }, [
        el('div', { className: 'ss-up-seek-track' }, [seekBuf, seekFill]),
        seekThumb,
        seekTip,
      ]);
      const seekRow = el('div', { className: 'ss-up-seek-row' }, [seekWrap]);
      const timeCur = el('span', { className: 'ss-up-time', text: '0:00' });
      const timeDur = el('span', { className: 'ss-up-time dur', text: '0:00' });
      const timeGroup = el('div', { className: 'ss-up-time-group' }, [
        timeCur,
        el('span', { className: 'ss-up-time-sep', text: '/', 'aria-hidden': 'true' }),
        timeDur,
      ]);

      const playBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn play',
        title: 'Play / Pause (Space / K)',
        'aria-label': 'Play / Pause',
      });
      const backBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn',
        title: 'Seek back',
        'aria-label': 'Seek back',
      }, [createSkipButtonContent(doc, 'back', getSeekStepS(this.settings))]);
      const fwdBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn',
        title: 'Seek forward',
        'aria-label': 'Seek forward',
      }, [createSkipButtonContent(doc, 'fwd', getSeekStepS(this.settings))]);
      const cuePrevBtnDock = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn',
        title: 'Previous subtitle cue',
        'aria-label': 'Previous subtitle cue',
      }, [createSvgIcon(doc, 'prev', 20)]);
      const cueNextBtnDock = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn',
        title: 'Next subtitle cue',
        'aria-label': 'Next subtitle cue',
      }, [createSvgIcon(doc, 'next', 20)]);

      const muteBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn',
        title: 'Mute / Unmute (M)',
        'aria-label': 'Mute / Unmute',
      });
      const volRange = el('input', {
        type: 'range', className: 'ss-up-vol-range', min: '0', max: '1', step: '0.02', value: '1', 'aria-label': 'Volume',
      });
      const volWrap = el('div', { className: 'ss-up-vol-wrap' }, [muteBtn, volRange]);

      const ccState = el('span', { className: 'ss-up-cc-state', text: 'Off' });
      const ccBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn ss-up-pill-btn',
        title: 'Subtitles (C)',
        'aria-label': 'Subtitles',
      }, [createSvgIcon(doc, 'cc', 20), ccState]);

      const speedVal = el('span', { className: 'ss-up-dock-val ss-up-speed-val', text: '1.0×' });
      const speedBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn ss-up-pill-btn ss-up-speed-btn',
        title: 'Playback speed (D)',
        'aria-label': 'Playback speed',
      }, [speedVal]);

      const resVal = el('span', { className: 'ss-up-dock-val', text: 'Auto' });
      const resBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn ss-up-pill-btn ss-up-res-btn',
        title: 'Resolution (Q)',
        'aria-label': 'Video Resolution',
      }, [resVal]);

      const statsBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn',
        title: 'Statistics (I)',
        'aria-label': 'Stream Statistics',
      }, [createSvgIcon(doc, 'stats', 19)]);

      const historyBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn',
        title: 'Watch History (H)',
        'aria-label': 'Watch History',
      }, [createSvgIcon(doc, 'history', 19)]);

      const settingsBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn',
        title: 'Settings (S)',
        'aria-label': 'Player Settings',
      }, [createSvgIcon(doc, 'sliders', 20)]);

      const fsBtn = el('button', {
        type: 'button',
        className: 'ss-up-dock-btn ss-up-fs-btn',
        title: 'Toggle Fullscreen (F)',
        'aria-label': 'Toggle Fullscreen',
      });

      // Standard full-width player layout (v2.5.0+):
      // Left: Play | Skip Back | Skip Fwd | Prev/Next Cue | Volume | Time
      // Right: CC (C) | Speed (D) | Resolution (Q) | Stats (I) | History (H) | Settings (S) | Fullscreen (F)
      const barLeft = el('div', { className: 'ss-up-bar-left' }, [
        playBtn,
        backBtn,
        fwdBtn,
        cuePrevBtnDock,
        cueNextBtnDock,
        volWrap,
        timeGroup,
      ]);
      const barRight = el('div', { className: 'ss-up-bar-right' }, [
        ccBtn,
        speedBtn,
        resBtn,
        statsBtn,
        historyBtn,
        settingsBtn,
        fsBtn,
      ]);
      const dock = el('div', { className: 'ss-up-dock' }, [barLeft, barRight]);

      const bottomBar = el('div', { className: 'ss-up-bottom' }, [seekRow, dock]);

      const unlockBtn = el('button', { type: 'button', className: 'ss-up-unlock', hidden: true }, [
        createSvgIcon(doc, 'unlock', 15),
        'Unlock',
      ]);
      const resumeBtn = el('button', { type: 'button', className: 'ss-up-resume', hidden: true, text: 'Resume' });

      // Inline Subtitles / Quality / Speed / Settings Panel inside Unified Player
      const panelTitle = el('span', { className: 'ss-up-panel-title', text: 'Subtitles' });
      const panelBadge = el('span', { className: 'ss-up-panel-badge', hidden: true, text: '' });
      const ccVisBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:26px;padding:0 8px;font-size:11px;', hidden: true, text: 'Hide' });
      const panelCloseBtn = el('button', { type: 'button', className: 'ss-up-icon-btn', style: 'width:28px;height:28px;', title: 'Close Panel' }, [createSvgIcon(doc, 'close', 14)]);

      // YouTube Native Captions bar (clean scrollable list + 2-button quick bar)
      const ytCcStatus = el('span', { className: 'ss-up-cc-val', text: 'Off' });
      const ytCcRow = el('div', { className: 'ss-up-menu-list', style: 'max-height:144px;' });
      const ytCcQuickRow = el('div', { className: 'ss-up-yt-quick' });
      const ytCcBox = el('div', { hidden: true, style: 'display:flex;flex-direction:column;gap:6px;border-bottom:1px solid rgba(255,255,255,0.08);padding-bottom:8px;' }, [
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'YouTube Captions' }),
          ytCcStatus,
        ]),
        ytCcRow,
        ytCcQuickRow,
      ]);

      // Live Cue Preview + Prev/Next Cue Jump (visible when cues loaded)
      const cuePreviewTs = el('span', { className: 'ss-up-cue-ts', text: '0:00' });
      const cuePreviewLine = el('span', { className: 'ss-up-cue-text', text: '' });
      const cuePrevBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:26px;padding:0 7px;font-size:11px;', title: 'Jump to previous cue', text: '‹' });
      const cueNextBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:26px;padding:0 7px;font-size:11px;', title: 'Jump to next cue', text: '›' });
      const cuePreviewBox = el('div', { className: 'ss-up-cue-preview', hidden: true }, [
        el('div', { style: 'display:flex;align-items:center;min-width:0;flex:1 1 auto;' }, [cuePreviewTs, cuePreviewLine]),
        el('div', { style: 'display:flex;align-items:center;gap:4px;flex:0 0 auto;' }, [cuePrevBtn, cueNextBtn]),
      ]);

      const ccDelayVal = el('span', { className: 'ss-up-cc-val', text: '0.0s' });
      const ccDelayResetBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:24px;padding:0 8px;font-size:11px;', text: 'Reset' });
      const ccDelayButtons = [
        { label: '-5s', d: -5000 },
        { label: '-1s', d: -1000 },
        { label: '-0.5s', d: -500 },
        { label: '-0.1s', d: -100 },
        { label: '+0.1s', d: 100 },
        { label: '+0.5s', d: 500 },
        { label: '+1s', d: 1000 },
        { label: '+5s', d: 5000 },
      ].map((b) => el('button', { type: 'button', className: 'ss-up-chip-btn', dataset: { delta: String(b.d) }, text: b.label }));
      const ccFileBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', text: 'Load .srt/.vtt' });
      const ccSearchToggleBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', text: 'Search Subs' });
      const ccClearBtn = el('button', { type: 'button', className: 'ss-up-danger-btn', hidden: true, text: 'Clear Subtitle' });
      const ccSearchSourceButtons = [
        { label: 'Auto', source: 'auto' },
        { label: 'Movies/TV', source: 'opensubs' },
        { label: 'Sub Cat', source: 'subtitlecat' },
      ].map((item) => el('button', { type: 'button', dataset: { searchSource: item.source }, text: item.label }));
      const ccSearchInput = el('input', { type: 'search', className: 'ss-up-cc-input', placeholder: 'Movie, S01E01, or code...' });
      const ccSearchGo = el('button', { type: 'button', className: 'ss-up-chip-btn active', text: 'Find' });
      const ccSearchLangButtons = [
        { label: 'EN', lang: 'en' },
        { label: 'FIL', lang: 'tl' },
        { label: 'ALL', lang: 'orig' },
      ].map((item) => el('button', { type: 'button', dataset: { searchLang: item.lang }, text: item.label }));
      const ccSeriesSeasonInput = el('input', { type: 'number', className: 'ss-up-se-input', min: '1', max: '99', value: '1', 'aria-label': 'Season' });
      const ccSeriesEpInput = el('input', { type: 'number', className: 'ss-up-se-input', min: '1', max: '999', value: '1', 'aria-label': 'Episode' });
      const ccSeriesLoadBtn = el('button', { type: 'button', className: 'ss-up-chip-btn active', style: 'height:30px;', text: 'Load Ep' });
      const ccSeriesRow = el('div', { className: 'ss-up-cc-row', hidden: true }, [
        el('div', { style: 'display:flex;align-items:center;gap:6px;' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'S' }),
          ccSeriesSeasonInput,
          el('span', { className: 'ss-up-cc-lbl', text: 'E' }),
          ccSeriesEpInput,
        ]),
        ccSeriesLoadBtn,
      ]);
      const ccSearchStatus = el('div', { className: 'ss-up-cc-lbl', text: '' });
      const ccSearchResults = el('div', { className: 'ss-up-cc-results' });
      const ccSearchBox = el('div', { hidden: true, style: 'display:flex;flex-direction:column;gap:6px;border-top:1px solid rgba(255,255,255,0.12);padding-top:8px;' }, [
        el('div', { className: 'ss-up-seg' }, ccSearchSourceButtons),
        el('div', { className: 'ss-up-cc-row' }, [ccSearchInput, ccSearchGo]),
        el('div', { className: 'ss-up-seg' }, ccSearchLangButtons),
        ccSeriesRow,
        ccSearchStatus,
        ccSearchResults,
      ]);
      const subsSection = el('div', { className: 'ss-up-section' }, [
        ytCcBox,
        cuePreviewBox,
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Timing Offset' }),
          el('div', { style: 'display:flex;align-items:center;gap:6px;' }, [ccDelayVal, ccDelayResetBtn]),
        ]),
        el('div', { className: 'ss-up-offset-grid' }, ccDelayButtons),
        el('div', { className: 'ss-up-actions-grid' }, [ccFileBtn, ccSearchToggleBtn]),
        ccClearBtn,
        ccSearchBox,
      ]);

      // Settings Tab Controls (manage all settings inside fullscreen)
      const ccSizeVal = el('span', { className: 'ss-up-cc-val', text: '24px' });
      const ccSizeDown = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:30px;', text: 'A-' });
      const ccSizeUp = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:30px;', text: 'A+' });
      const stSizeRange = el('input', { type: 'range', className: 'ss-up-range', min: String(MIN_FONT_SIZE), max: String(MAX_FONT_SIZE), step: '2', value: '24', 'aria-label': 'Subtitle font size' });
      const stColorButtons = SUBTITLE_COLORS.map((c) => el('button', {
        type: 'button',
        className: 'ss-up-swatch',
        title: c.label,
        'aria-label': 'Color ' + c.label,
        style: `background:${c.hex};`,
        dataset: { color: c.hex },
      }));
      const stPosButtons = [
        { label: 'Top', pos: 'top' },
        { label: 'Middle', pos: 'middle' },
        { label: 'Bottom', pos: 'bottom' },
      ].map((p) => el('button', { type: 'button', dataset: { pos: p.pos }, text: p.label }));
      const stBackdropButtons = [
        { label: 'Transparent', backdrop: 'transparent' },
        { label: 'Soft Box', backdrop: 'box' },
      ].map((b) => el('button', { type: 'button', dataset: { backdrop: b.backdrop }, text: b.label }));
      const stFitButtons = [
        { label: 'Contain', fit: 'contain' },
        { label: 'Cover', fit: 'cover' },
        { label: 'Fill', fit: 'fill' },
      ].map((f) => el('button', { type: 'button', dataset: { fit: f.fit }, text: f.label }));
      const stZoomDown = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:28px;padding:0 10px;', title: 'Zoom Out (-)', text: '−' });
      const stZoomVal = el('span', { className: 'ss-up-cc-val', style: 'min-width:44px;text-align:center;', text: '1.00×' });
      const stZoomUp = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:28px;padding:0 10px;', title: 'Zoom In (+)', text: '+' });
      const stZoomReset = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:28px;padding:0 8px;font-size:11px;', title: 'Reset Zoom (Z)', text: 'Reset' });
      const stSpeedButtons = [0.75, 1, 1.25, 1.5, 2].map((r) => el('button', {
        type: 'button',
        className: 'ss-up-chip-btn',
        style: 'height:30px;padding:0 9px;font-size:11.5px;',
        dataset: { rate: String(r) },
        text: `${r}×`,
      }));
      const stBoostButtons = [
        { label: '100%', boost: '1' },
        { label: '150%', boost: '1.5' },
        { label: '200%', boost: '2' },
      ].map((b) => el('button', { type: 'button', dataset: { boost: b.boost }, text: b.label }));
      const stGestureButtons = [
        { label: 'On', gestures: 'on' },
        { label: 'Off', gestures: 'off' },
      ].map((g) => el('button', { type: 'button', dataset: { gestures: g.gestures }, text: g.label }));
      const stAutoFsButtons = [
        { label: 'On', takeover: 'on' },
        { label: 'Off', takeover: 'off' },
      ].map((t) => el('button', { type: 'button', dataset: { takeover: t.takeover }, text: t.label }));
      const stOrientButtons = [
        { label: 'Auto', orient: 'auto' },
        { label: 'Landscape', orient: 'landscape' },
        { label: 'Portrait', orient: 'portrait' },
      ].map((o) => el('button', { type: 'button', dataset: { orient: o.orient }, text: o.label }));
      const stAutoBestSubButtons = [
        { label: 'On', autoBest: 'on' },
        { label: 'Off', autoBest: 'off' },
      ].map((t) => el('button', { type: 'button', dataset: { autoBest: t.autoBest }, text: t.label }));
      const stAutoLoadSubButtons = [
        { label: 'On', autoLoad: 'on' },
        { label: 'Off', autoLoad: 'off' },
      ].map((t) => el('button', { type: 'button', dataset: { autoLoad: t.autoLoad }, text: t.label }));
      const stSeekStepButtons = [5, 10, 15, 30].map((s) => el('button', {
        type: 'button',
        className: 'ss-up-chip-btn',
        style: 'height:30px;padding:0 9px;font-size:11.5px;',
        dataset: { seekStep: String(s) },
        text: `${s}s`,
      }));
      const stPillModeButtons = [
        { label: 'Auto', pillMode: 'auto' },
        { label: 'Always', pillMode: 'always' },
        { label: 'Hidden', pillMode: 'hidden' },
      ].map((m) => el('button', { type: 'button', dataset: { pillMode: m.pillMode }, text: m.label }));
      const stQualitySource = el('span', { className: 'ss-up-cc-lbl', hidden: true, text: 'Active' });
      const stQualityVal = el('span', { className: 'ss-up-cc-val', hidden: true, text: 'Auto' });
      const stQualityRow = el('div', { className: 'ss-up-menu-list' });
      const qualitySection = el('div', { className: 'ss-up-section', hidden: true }, [
        stQualityRow,
      ]);

      const stSpeedList = el('div', { className: 'ss-up-menu-list' }, PLAYER_RATES.map((r) => el('button', {
        type: 'button',
        className: 'ss-up-menu-item',
        dataset: { rate: String(r) },
      }, [
        el('span', { className: 'ss-up-menu-left' }, [
          el('span', { text: r === 1 ? '1.0× · Normal' : `${r}×` }),
        ]),
        el('span', { className: 'ss-up-menu-check' }, [createSvgIcon(doc, 'check', 15)]),
      ])));
      const speedSection = el('div', { className: 'ss-up-section', hidden: true }, [
        stSpeedList,
      ]);

      const stTabButtons = [
        { label: 'Captions', tab: 'captions' },
        { label: 'Playback', tab: 'playback' },
        { label: 'Controls', tab: 'controls' },
      ].map((t) => el('button', { type: 'button', dataset: { settingsTab: t.tab }, text: t.label }));

      const stTabCaptions = el('div', { className: 'ss-up-section' }, [
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Font Size' }),
          el('div', { style: 'display:flex;align-items:center;gap:6px;' }, [ccSizeDown, ccSizeVal, ccSizeUp]),
        ]),
        stSizeRange,
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Color' }),
          el('div', { style: 'display:flex;align-items:center;gap:7px;' }, stColorButtons),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Position' }),
          el('div', { className: 'ss-up-seg', style: 'width:186px;' }, stPosButtons),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Backdrop' }),
          el('div', { className: 'ss-up-seg two', style: 'width:186px;' }, stBackdropButtons),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Auto-Load English Sub' }),
          el('div', { className: 'ss-up-seg two', style: 'width:128px;' }, stAutoLoadSubButtons),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Auto Best Subtitle' }),
          el('div', { className: 'ss-up-seg two', style: 'width:128px;' }, stAutoBestSubButtons),
        ]),
      ]);

      const stTabPlayback = el('div', { className: 'ss-up-section', hidden: true }, [
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Video Fit' }),
          el('div', { className: 'ss-up-seg', style: 'width:196px;' }, stFitButtons),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Zoom' }),
          el('div', { style: 'display:flex;align-items:center;gap:6px;' }, [stZoomDown, stZoomVal, stZoomUp, stZoomReset]),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Volume Boost' }),
          el('div', { className: 'ss-up-seg', style: 'width:196px;' }, stBoostButtons),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Seek Skip' }),
          el('div', { className: 'ss-up-seg four', style: 'width:196px;' }, stSeekStepButtons),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Orientation' }),
          el('div', { className: 'ss-up-seg', style: 'width:196px;', role: 'group', 'aria-label': 'Screen orientation' }, stOrientButtons),
        ]),
      ]);

      const stTabControls = el('div', { className: 'ss-up-section', hidden: true }, [
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Touch Gestures' }),
          el('div', { className: 'ss-up-seg two', style: 'width:128px;' }, stGestureButtons),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Auto Fullscreen' }),
          el('div', { className: 'ss-up-seg two', style: 'width:128px;' }, stAutoFsButtons),
        ]),
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Floating Button' }),
          el('div', { className: 'ss-up-seg', style: 'width:196px;' }, stPillModeButtons),
        ]),
        el('div', { className: 'ss-up-kbd-row' }, [
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'F' }), 'Full']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'Space' }), 'Play']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'J/L' }), 'Skip']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'C' }), 'Subs']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'D' }), 'Speed']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'Q' }), 'Quality']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'I' }), 'Stats']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'H' }), 'History']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'G' }), 'Download']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'S' }), 'Settings']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: '+/-' }), 'Zoom']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: 'Z' }), 'Reset']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: '</>' }), 'Rate']),
          el('span', { className: 'ss-up-kbd' }, [el('kbd', { text: '0-9' }), 'Jump']),
        ]),
      ]);

      const statsCol1Lbl = el('span', { className: 'ss-up-stats-lbl', text: 'Quality' });
      const statsCol1Val = el('span', { className: 'ss-up-stats-val', text: '—' });
      const statsCol1Sub = el('span', { className: 'ss-up-stats-sub', text: '' });
      const statsCol2Val = el('span', { className: 'ss-up-stats-val', text: '—' });
      const statsCol3Val = el('span', { className: 'ss-up-stats-val', text: '0.0 %' });
      const statsCol3Sub = el('span', { className: 'ss-up-stats-sub', text: '+0s ahead' });
      const statsSrcLbl = el('span', { className: 'ss-up-stats-lbl', text: 'Stream URL' });
      const statsSrcVal = el('span', { className: 'ss-up-stats-hash', text: '—' });
      const statsCopyBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:24px;padding:0 9px;font-size:11px;', text: 'Copy' });
      const statsSection = el('div', { className: 'ss-up-section', hidden: true }, [
        el('div', { className: 'ss-up-stats-grid' }, [
          el('div', { className: 'ss-up-stats-cell' }, [statsCol1Lbl, statsCol1Val, statsCol1Sub]),
          el('div', { className: 'ss-up-stats-cell' }, [el('span', { className: 'ss-up-stats-lbl', text: 'Speed' }), statsCol2Val]),
          el('div', { className: 'ss-up-stats-cell' }, [el('span', { className: 'ss-up-stats-lbl', text: 'Buffered' }), statsCol3Val, statsCol3Sub]),
        ]),
        el('div', { className: 'ss-up-stats-hash-box' }, [
          statsSrcLbl,
          el('div', { className: 'ss-up-stats-hash-row' }, [statsSrcVal, statsCopyBtn]),
        ]),
      ]);

      const fsHistSyncBadge = el('span', { className: 'ss-up-cc-lbl', text: 'Local Only' });
      const fsHistSyncBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:26px;padding:0 10px;font-size:11px;', text: 'Sync Now' });
      const fsHistInput = el('input', {
        type: 'search',
        className: 'ss-up-cc-input',
        placeholder: 'Filter watched videos...',
        'aria-label': 'Filter fullscreen watch history',
      });
      const fsHistEmpty = el('span', { className: 'ss-up-cc-lbl', text: 'No non-YouTube history yet.' });
      const fsHistList = el('div', { className: 'ss-up-hist-list' });
      const historySection = el('div', { className: 'ss-up-section', hidden: true }, [
        el('div', { className: 'ss-up-cc-row' }, [
          fsHistSyncBadge,
          fsHistSyncBtn,
        ]),
        fsHistInput,
        fsHistEmpty,
        fsHistList,
      ]);

      const dlKindBadge = el('span', { className: 'ss-up-cc-val', text: 'Detecting...' });
      const dlFileName = el('span', { className: 'ss-up-stats-hash', text: '—' });
      const dlPrimaryBtn = el('button', { type: 'button', className: 'ss-up-chip-btn active', style: 'height:34px;flex:1 1 0%;min-width:0;padding:0 8px;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;', text: 'Download Video' });
      const dlAltBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:34px;flex:1 1 0%;min-width:0;padding:0 8px;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;', hidden: true, text: 'Cobalt' });
      const dlCopyUrlBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:30px;flex:1 1 0%;min-width:0;padding:0 8px;font-size:11.5px;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;', text: 'Copy Stream URL' });
      const dlCopyCmdBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:30px;flex:1 1 0%;min-width:0;padding:0 8px;font-size:11.5px;box-sizing:border-box;overflow:hidden;text-overflow:ellipsis;', text: 'Copy yt-dlp' });
      const dlSrtBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:30px;width:100%;min-width:0;padding:0 8px;font-size:11.5px;box-sizing:border-box;', text: 'Download Synced .srt' });
      const dlProgFill = el('div', { className: 'ss-up-hist-fill', style: 'width:0%;' });
      const dlProgBar = el('div', { className: 'ss-up-hist-bar', hidden: true }, [dlProgFill]);
      const dlStatusText = el('span', { className: 'ss-up-cc-lbl', text: '' });
      const dlCancelBtn = el('button', { type: 'button', className: 'ss-up-chip-btn', style: 'height:26px;padding:0 10px;font-size:11px;', hidden: true, text: 'Cancel' });
      const downloadSection = el('div', { className: 'ss-up-section', hidden: true }, [
        el('div', { className: 'ss-up-cc-row' }, [
          el('span', { className: 'ss-up-cc-lbl', text: 'Source' }),
          dlKindBadge,
        ]),
        el('div', { className: 'ss-up-stats-hash-row' }, [dlFileName]),
        el('div', { style: 'display:flex;gap:8px;width:100%;min-width:0;' }, [dlPrimaryBtn, dlAltBtn]),
        dlProgBar,
        el('div', { className: 'ss-up-cc-row' }, [dlStatusText, dlCancelBtn]),
        el('div', { style: 'display:flex;gap:8px;width:100%;min-width:0;' }, [dlCopyUrlBtn, dlCopyCmdBtn]),
        dlSrtBtn,
      ]);

      const settingsSection = el('div', { className: 'ss-up-section', hidden: true }, [
        el('div', { className: 'ss-up-seg', role: 'tablist', 'aria-label': 'Settings sections' }, stTabButtons),
        stTabCaptions,
        stTabPlayback,
        stTabControls,
      ]);

      const ccPanel = el('div', { className: 'ss-up-cc-panel', hidden: true }, [
        el('div', { className: 'ss-up-panel-head' }, [
          el('div', { className: 'ss-up-panel-title-wrap' }, [panelTitle, panelBadge]),
          el('div', { className: 'ss-up-panel-head-acts' }, [ccVisBtn, panelCloseBtn]),
        ]),
        subsSection,
        qualitySection,
        speedSection,
        statsSection,
        historySection,
        downloadSection,
        settingsSection,
      ]);

      const shell = el('div', { className: 'ss-up-shell' }, [
        slot,
        gestures,
        subsBox,
        toast,
        topBar,
        bottomBar,
        resumeBtn,
        unlockBtn,
        ccPanel,
      ]);

      // Apply orientation classes before mounting to DOM to prevent a brief portrait flicker on fullscreen enter
      const initOrient = SCREEN_ORIENTATIONS.has(this.screenOrientation) ? this.screenOrientation : 'landscape';
      const initIsMobile = isTouchMobileDevice();
      const initPortraitVp = this.isPortraitViewport();
      shell.classList.toggle('force-landscape', initIsMobile && initOrient === 'landscape' && initPortraitVp);
      shell.classList.toggle('force-portrait', initIsMobile && initOrient === 'portrait' && !initPortraitVp);
      shell.classList.toggle('portrait-ui', initIsMobile ? (initOrient === 'portrait' || (initOrient === 'auto' && initPortraitVp)) : (initOrient === 'portrait'));

      shadow.appendChild(styleEl);
      shadow.appendChild(shell);
      (doc.documentElement || doc.body).appendChild(host);

      this.stageHost = host;
      this.shadow = shadow;
      this.ui = {
        doc,
        shell,
        gestures,
        subsBox,
        subText,
        toast,
        toastLabel,
        toastBar,
        toastFill,
        topBar,
        titleSpan,
        zoomChipBtn,
        dlBtn,
        resBtn,
        resVal,
        speedBtn,
        speedVal,
        lockBtn,
        ccBtn,
        ccState,
        statsBtn,
        historyBtn,
        settingsBtn,
        exitBtn,
        bottomBar,
        seekRow,
        seekWrap,
        seekBuf,
        seekFill,
        seekThumb,
        seekTip,
        timeCur,
        timeDur,
        dock,
        playBtn,
        backBtn,
        fwdBtn,
        cuePrevBtnDock,
        cueNextBtnDock,
        muteBtn,
        volRange,
        volWrap,
        fsBtn,
        resumeBtn,
        unlockBtn,
        ccPanel,
        panelTitle,
        panelBadge,
        ccVisBtn,
        panelCloseBtn,
        subsSection,
        ytCcBox,
        ytCcStatus,
        ytCcRow,
        ytCcQuickRow,
        lastYtSig: '',
        cuePreviewBox,
        cuePreviewTs,
        cuePreviewLine,
        cuePrevBtn,
        cueNextBtn,
        qualitySection,
        speedSection,
        statsSection,
        statsCol1Lbl,
        statsCol1Val,
        statsCol1Sub,
        statsCol2Val,
        statsCol3Val,
        statsCol3Sub,
        statsSrcLbl,
        statsSrcVal,
        statsCopyBtn,
        lastStatsPollAt: 0,
        historySection,
        fsHistSyncBadge,
        fsHistSyncBtn,
        fsHistInput,
        fsHistEmpty,
        fsHistList,
        lastFsHistSig: '',
        downloadSection,
        dlKindBadge,
        dlFileName,
        dlPrimaryBtn,
        dlAltBtn,
        dlCopyUrlBtn,
        dlCopyCmdBtn,
        dlSrtBtn,
        dlProgBar,
        dlProgFill,
        dlStatusText,
        dlCancelBtn,
        stSpeedList,
        settingsSection,
        stTabButtons,
        stTabCaptions,
        stTabPlayback,
        stTabControls,
        stQualitySource,
        stQualityVal,
        stQualityRow,
        lastQualitySig: '',
        ccDelayVal,
        ccDelayResetBtn,
        ccDelayButtons,
        ccSizeVal,
        ccSizeDown,
        ccSizeUp,
        stSizeRange,
        stColorButtons,
        stPosButtons,
        stBackdropButtons,
        stFitButtons,
        stZoomDown,
        stZoomVal,
        stZoomUp,
        stZoomReset,
        stSpeedButtons,
        stBoostButtons,
        stGestureButtons,
        stAutoFsButtons,
        stOrientButtons,
        stAutoBestSubButtons,
        stAutoLoadSubButtons,
        stSeekStepButtons,
        stPillModeButtons,
        ccFileBtn,
        ccSearchToggleBtn,
        ccClearBtn,
        ccSearchBox,
        ccSearchSourceButtons,
        ccSearchInput,
        ccSearchGo,
        ccSearchLangButtons,
        ccSeriesRow,
        ccSeriesSeasonInput,
        ccSeriesEpInput,
        ccSeriesLoadBtn,
        ccSearchStatus,
        ccSearchResults,
      };
    },

    attachVideoToStage(video, wasPlaying) {
      if (!this.stageHost || !video) return;
      try {
        video.controls = false;
        video.setAttribute('playsinline', '');
        video.setAttribute('webkit-playsinline', '');
      } catch (_) { /* ignore */ }

      try {
        if (typeof this.stageHost.moveBefore === 'function') {
          this.stageHost.moveBefore(video, null);
        } else {
          this.stageHost.appendChild(video);
        }
        if (wasPlaying && video.paused && typeof video.play === 'function') {
          const p = video.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch (_) {
        this.enableCssFallbackMode();
        return;
      }

      // Guard against SPA frameworks disconnecting/replacing reparented <video>
      setTimeout(() => {
        if (!this.active || this.video !== video) return;
        if (!video.isConnected || video.parentNode !== this.stageHost) {
          this.restoreVideoToOrigin();
          const fresh = this.findVideoByHint(null);
          if (fresh) {
            this.video = fresh;
            this.enableCssFallbackMode();
          }
        }
      }, 220);
    },

    enableCssFallbackMode() {
      if (!this.savedState || !this.video) return;
      this.savedState.mode = 'css';
      this.restoreVideoToOrigin();
      if (this.ui && this.ui.shell) this.ui.shell.classList.add('css-mode');
      if (this.stageHost) {
        this.stageHost.style.background = 'transparent';
        this.stageHost.style.pointerEvents = 'none';
      }
      try {
        this.video.controls = false;
        this.video.style.cssText = 'position:fixed !important;inset:0 !important;top:0 !important;left:0 !important;width:100vw !important;height:100vh !important;max-width:none !important;max-height:none !important;z-index:2147483645 !important;background:#000 !important;';
      } catch (_) { /* ignore */ }
      this.applyVideoFit();
    },

    applyVideoTransform() {
      const v = this.video;
      if (!v || !v.style) return;
      const scale = clamp(this.videoZoom, MIN_ZOOM, MAX_ZOOM, DEFAULT_ZOOM);
      let panX = Number(this.videoPanX) || 0;
      let panY = Number(this.videoPanY) || 0;
      if (scale <= 1.001) {
        panX = 0;
        panY = 0;
      } else {
        const shell = this.ui && this.ui.shell;
        let rect = { width: 0, height: 0 };
        try { rect = shell && shell.getBoundingClientRect ? shell.getBoundingClientRect() : rect; } catch (_) { /* ignore */ }
        const forceLand = Boolean(shell && shell.classList.contains('force-landscape'));
        const forcePort = Boolean(shell && shell.classList.contains('force-portrait'));
        const stageW = Math.max(240, (forceLand || forcePort ? rect.height : rect.width) || (window && window.innerWidth) || 640);
        const stageH = Math.max(180, (forceLand || forcePort ? rect.width : rect.height) || (window && window.innerHeight) || 360);
        const maxPanX = Math.max(0, (stageW * (scale - 1)) / 2);
        const maxPanY = Math.max(0, (stageH * (scale - 1)) / 2);
        panX = clamp(panX, -maxPanX, maxPanX, 0);
        panY = clamp(panY, -maxPanY, maxPanY, 0);
      }
      this.videoZoom = scale;
      this.videoPanX = panX;
      this.videoPanY = panY;
      try {
        v.style.setProperty('transform-origin', 'center center', 'important');
        if (Math.abs(scale - 1) < 0.005 && Math.abs(panX) < 0.5 && Math.abs(panY) < 0.5) {
          v.style.setProperty('transform', 'none', 'important');
        } else {
          v.style.setProperty(
            'transform',
            `translate3d(${panX.toFixed(1)}px, ${panY.toFixed(1)}px, 0) scale(${scale.toFixed(3)})`,
            'important'
          );
        }
      } catch (_) { /* ignore */ }
    },

    setVideoZoom(nextZoom, nextPanX = this.videoPanX, nextPanY = this.videoPanY, options = {}) {
      let target = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM, DEFAULT_ZOOM);
      if (!options.noSnap && Math.abs(target - 1) <= 0.04) {
        target = DEFAULT_ZOOM;
        nextPanX = 0;
        nextPanY = 0;
      }
      this.videoZoom = target;
      this.videoPanX = target <= 1.001 ? 0 : (Number(nextPanX) || 0);
      this.videoPanY = target <= 1.001 ? 0 : (Number(nextPanY) || 0);
      this.applyVideoTransform();
      if (this.ui) {
        const zStr = `${this.videoZoom.toFixed(2)}×`;
        if (this.ui.stZoomVal) this.ui.stZoomVal.textContent = zStr;
        if (this.ui.zoomChipBtn) {
          const isZoomed = Math.abs(this.videoZoom - 1) > 0.02;
          this.ui.zoomChipBtn.hidden = !isZoomed;
          if (isZoomed) this.ui.zoomChipBtn.textContent = `${zStr} · Reset`;
        }
      }
      if (!options.silent) {
        this.showToast(Math.abs(this.videoZoom - 1) <= 0.02 ? 'Zoom 1.00×' : `Zoom ${this.videoZoom.toFixed(2)}×`);
      }
      return this.videoZoom;
    },

    applyVideoFit() {
      if (!this.video || !this.video.style) return;
      const fit = PLAYER_FITS.has(this.settings.playerFit) ? this.settings.playerFit : 'contain';
      try {
        this.video.style.setProperty('object-fit', fit, 'important');
        if (this.savedState && this.savedState.mode === 'reparent') {
          this.video.style.setProperty('width', '100%', 'important');
          this.video.style.setProperty('height', '100%', 'important');
          this.video.style.setProperty('position', 'static', 'important');
        }
      } catch (_) { /* ignore */ }
      this.applyVideoTransform();
    },

    applyVolumeBoost(gainVal, silent = false) {
      const v = this.video;
      const target = VOLUME_BOOSTS.has(Number(gainVal)) ? Number(gainVal) : 1;
      if (!v) return false;
      const existing = v.__ssAudioBoost;
      if (target <= 1) {
        if (existing && existing.gainNode) {
          try { existing.gainNode.gain.value = 1; } catch (_) { /* ignore */ }
        }
        return true;
      }
      // Guard against browser CORS silencing: never attach MediaElementSource to cross-origin media without CORS attr
      try {
        const src = String(v.currentSrc || v.src || '');
        if (src && /^https?:/i.test(src) && !src.startsWith('blob:')) {
          const srcOrigin = new URL(src, window.location.href).origin;
          if (srcOrigin !== window.location.origin && !v.crossOrigin) {
            if (!silent) this.showToast('Boost blocked by site CORS');
            return false;
          }
        }
      } catch (_) { /* ignore */ }
      try {
        if (existing && existing.gainNode) {
          if (existing.ctx && existing.ctx.state === 'suspended' && typeof existing.ctx.resume === 'function') {
            existing.ctx.resume().catch(() => {});
          }
          existing.gainNode.gain.value = target;
          return true;
        }
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (typeof AudioCtx !== 'function') {
          if (!silent) this.showToast('Audio boost unavailable');
          return false;
        }
        const ctx = new AudioCtx();
        const source = ctx.createMediaElementSource(v);
        const gainNode = ctx.createGain();
        gainNode.gain.value = target;
        source.connect(gainNode);
        gainNode.connect(ctx.destination);
        v.__ssAudioBoost = { ctx, source, gainNode };
        return true;
      } catch (_) {
        if (!silent) this.showToast('Boost unavailable on stream');
        return false;
      }
    },

    autoLoadNativeTextTrack() {
      if (this.settings.autoLoadSub === false || overlayState.active) return false;
      const v = this.video;
      if (!v || !v.textTracks || !v.textTracks.length) return false;
      const tracks = Array.from(v.textTracks).filter((t) => t && (t.kind === 'subtitles' || t.kind === 'captions'));
      if (!tracks.length) return false;
      const enTrack = tracks.find((t) => /^(en|eng|english)/i.test(String(t.language || t.label || ''))) || tracks[0];
      if (!enTrack) return false;
      try {
        for (const t of tracks) {
          if (t !== enTrack && t.mode === 'showing') t.mode = 'disabled';
        }
        enTrack.mode = 'showing';
        return true;
      } catch (_) {
        return false;
      }
    },

    refreshYouTubeCaptions(autoAttachIfActive = false) {
      if (!isYouTubeHost()) {
        this.ytTracks = [];
        return;
      }
      this.ytTracks = getYouTubeCaptionTracks(this.doc || document);
      if (this.ui) this.ui.lastYtSig = '';
      if (autoAttachIfActive && !overlayState.active && this.ytTracks.length) {
        const active = getYouTubeActiveTrack(this.doc || document);
        if (active && active.lang) {
          const matched = this.ytTracks.find((t) => (active.vssId && t.vssId === active.vssId) || t.lang === active.lang)
            || this.ytTracks[0];
          if (matched) {
            this.selectYouTubeCaption(matched, active.tlang || '', true);
          }
          return;
        }
        if (this.settings.autoLoadSub !== false) {
          const manualEn = this.ytTracks.find((t) => t.lang === 'en' && !t.isAuto);
          const autoEn = this.ytTracks.find((t) => t.lang === 'en');
          if (manualEn || autoEn) {
            this.selectYouTubeCaption(manualEn || autoEn, '', true);
            return;
          }
          const translatable = this.ytTracks.find((t) => t.isTranslatable);
          if (translatable) {
            this.selectYouTubeCaption(translatable, 'en', true);
          }
        }
      }
    },

    async selectYouTubeCaption(track, tlang = '', silent = false) {
      if (!track) return;
      const selKey = tlang ? `${track.vssId}:${tlang}` : track.vssId;
      this.ytSelectedKey = selKey;
      this.ytDomMirrorActive = false;
      if (!silent) this.showToast(tlang ? `CC: ${track.label} → ${tlang.toUpperCase()}` : `CC: ${track.label}`);
      if (this.ui) this.renderUi();
      try {
        const res = await fetchYouTubeCaptionTrack(track, tlang);
        if (!this.active || this.ytSelectedKey !== selKey) return;
        if (res.ok && res.cues.length) {
          startOverlaySession(res.cues, overlayState.settings);
          this.renderUi();
          if (overlayState.active) renderOverlayTick();
          return;
        }
        // Fallback: activate YouTube native caption track and mirror .ytp-caption-window-container live
        const yt = getYouTubePlayer(this.doc || document);
        if (yt && typeof yt.setOption === 'function') {
          try {
            if (typeof yt.loadModule === 'function') yt.loadModule('captions');
            const trackOpt = { languageCode: track.lang, vss_id: track.vssId };
            if (tlang) trackOpt.translationLanguage = { languageCode: tlang };
            yt.setOption('captions', 'track', trackOpt);
            stopOverlaySession();
            this.ytDomMirrorActive = true;
            if (!silent) this.showToast(`YT Live CC: ${tlang ? tlang.toUpperCase() : track.label}`);
            this.renderUi();
            return;
          } catch (_) { /* ignore */ }
        }
        if (!silent) this.showToast('YouTube captions unavailable');
      } catch (_) {
        if (!silent) this.showToast('Failed to load YouTube captions');
      }
    },

    clearYouTubeCaption() {
      this.ytSelectedKey = '';
      this.ytDomMirrorActive = false;
      try {
        const yt = getYouTubePlayer(this.doc || document);
        if (yt && typeof yt.setOption === 'function') yt.setOption('captions', 'track', {});
      } catch (_) { /* ignore */ }
      if (IS_TOP) topController.clearLoadedSubtitle();
      else stopOverlaySession();
      this.renderSubtitle('', 'auto');
      this.renderUi();
    },

    handleYouTubeVideoChange() {
      if (!this.active || !isYouTubeHost()) return;
      const nextId = getYouTubeVideoId();
      if (!nextId || nextId === this.ytVideoId) return;
      const prevSelected = this.ytSelectedKey;
      this.ytVideoId = nextId;
      this.titleHint = '';
      this.ytDomMirrorActive = false;
      this.ytSelectedKey = '';
      if (overlayState.active) stopOverlaySession();
      this.renderSubtitle('', 'auto');
      if (this.ui) {
        this.ui.lastQualitySig = '';
        this.ui.lastYtSig = '';
      }
      this.refreshYouTubeCaptions(false);
      // If user had YouTube CC active before autoplay, try restoring same language on the next video;
      // otherwise auto-load English if autoLoadSub is enabled.
      if (prevSelected && this.ytTracks.length) {
        const parts = prevSelected.split(':');
        const lang = parts[0] || '';
        const tlang = parts[1] || '';
        const matched = this.ytTracks.find((t) => t.vssId === lang || t.lang === lang) || this.ytTracks[0];
        if (matched) this.selectYouTubeCaption(matched, tlang, true);
      } else if (this.settings.autoLoadSub !== false && this.ytTracks.length) {
        this.refreshYouTubeCaptions(true);
      }
      this.renderUi();
    },

    jumpToRelativeCue(step) {
      const v = this.video;
      if (!v || !overlayState.active || !overlayState.cues.length) return;
      const curMs = (Number(v.currentTime) || 0) * 1000;
      const preview = getNearestCuePreview(overlayState.cues, curMs, overlayState.settings.delayMs);
      if (!preview) return;
      const targetIdx = clamp(preview.index + step, 0, overlayState.cues.length - 1, preview.index);
      const targetCue = overlayState.cues[targetIdx];
      if (!targetCue) return;
      const targetSec = Math.max(0, (targetCue.startMs + (Number(overlayState.settings.delayMs) || 0)) / 1000);
      try { v.currentTime = targetSec; } catch (_) { /* ignore */ }
      this.showToast(formatClockTime(targetSec));
      this.renderProgress();
      renderOverlayTick();
    },

    syncCuePreview() {
      const u = this.ui;
      const v = this.video;
      if (!u || !v || !u.cuePreviewBox) return;
      if (!overlayState.active || !overlayState.cues.length) {
        u.cuePreviewBox.hidden = true;
        return;
      }
      const preview = getNearestCuePreview(overlayState.cues, (Number(v.currentTime) || 0) * 1000, overlayState.settings.delayMs);
      if (!preview || !preview.cue) {
        u.cuePreviewBox.hidden = true;
        return;
      }
      u.cuePreviewBox.hidden = false;
      const ts = formatClockTime((preview.cue.startMs + (Number(overlayState.settings.delayMs) || 0)) / 1000);
      const txt = String(preview.cue.text || '').replace(/\s+/g, ' ').trim();
      if (u.cuePreviewTs.textContent !== ts) u.cuePreviewTs.textContent = ts;
      if (u.cuePreviewLine.textContent !== txt) u.cuePreviewLine.textContent = txt;
    },

    restoreVideoToOrigin() {
      const s = this.savedState;
      const v = this.video;
      if (!s || !v) return;
      const wasPlaying = !v.paused && !v.ended;

      if (s.mode === 'reparent' && s.parent && s.parent.isConnected) {
        try {
          const anchor = s.placeholder && s.placeholder.parentNode === s.parent ? s.placeholder : null;
          if (typeof s.parent.moveBefore === 'function') {
            s.parent.moveBefore(v, anchor);
          } else {
            s.parent.insertBefore(v, anchor);
          }
        } catch (_) { /* ignore */ }
      }
      if (s.placeholder && s.placeholder.parentNode) {
        try { s.placeholder.remove(); } catch (_) { /* ignore */ }
      }
      try {
        if (v.style) v.style.cssText = s.prevCssText || '';
        v.controls = Boolean(s.prevControls || s.prevControlsProp);
        if (s.prevControls) v.setAttribute('controls', '');
        else v.removeAttribute('controls');
        if (s.prevPlaysInline === null) v.removeAttribute('playsinline');
        else v.setAttribute('playsinline', s.prevPlaysInline);
        if (s.prevWebkitPlaysInline === null) v.removeAttribute('webkit-playsinline');
        else v.setAttribute('webkit-playsinline', s.prevWebkitPlaysInline);
        v.playbackRate = s.prevRate || 1;
      } catch (_) { /* ignore */ }

      if (wasPlaying && v.paused && typeof v.play === 'function') {
        try {
          const p = v.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) { /* ignore */ }
      }
    },

    exit(options = {}) {
      if (!this.active) return { ok: true };
      const doc = this.doc || document;
      this.active = false;

      if (this.tickLoopId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.tickLoopId);
        this.tickLoopId = null;
      }
      if (this.hudTimer) {
        clearTimeout(this.hudTimer);
        this.hudTimer = null;
      }
      if (this.toastTimer) {
        clearTimeout(this.toastTimer);
        this.toastTimer = null;
      }
      if (this.resumeTimer) {
        clearTimeout(this.resumeTimer);
        this.resumeTimer = null;
      }
      if (this.video) {
        saveResumeTime(this.video.currentTime, this.video.duration, activeHistoryPageUrl(), {
          title: this.getTitleLabel() || activeHistoryTitle(),
          subtitleName: IS_TOP ? topController.fileName : '',
        });
        if (!isYouTubeHost()) scheduleAutoSyncPush(600);
      }
      this.videoZoom = DEFAULT_ZOOM;
      this.videoPanX = 0;
      this.videoPanY = 0;
      this.ytDomMirrorActive = false;
      this.resumeOfferTime = 0;
      while (this.cleanupList.length) {
        const fn = this.cleanupList.pop();
        try { fn(); } catch (_) { /* ignore */ }
      }

      this.restoreVideoToOrigin();
      this.savedState = null;
      this.tryUnlockOrientation();

      if (this.stageHost) {
        if (!options.skipExitFullscreen && this.requestedFs && getFullscreenElement(doc) === this.stageHost) {
          try {
            const p = (doc.exitFullscreen || doc.webkitExitFullscreen || function () {}).call(doc);
            if (p && typeof p.catch === 'function') p.catch(() => {});
          } catch (_) { /* ignore */ }
        }
        try { this.stageHost.remove(); } catch (_) { /* ignore */ }
      }

      this.stageHost = null;
      this.shadow = null;
      this.ui = null;
      this.requestedFs = false;

      if (!options.silent) {
        if (!IS_TOP) {
          postToTop({ type: 'takeover:exit', frameId: FRAME_ID });
          postToTop({ type: 'takeover:state', frameId: FRAME_ID, active: false, ok: true });
        } else {
          topController.renderUi();
        }
        if (overlayState.active) {
          ensureOverlayElement();
          renderOverlayTick();
        }
        renderFsBar();
        syncFullscreenGestures();
      }
      return { ok: true };
    },

    onFullscreenChange() {
      if (!this.active) return;
      const fs = getFullscreenElement(this.doc || document);
      if (fs) {
        this.hadFullscreen = true;
        this.renderUi();
        return;
      }
      // If we entered fullscreen for Unified Player and user pressed system Back/Esc to leave FS, exit cleanly.
      if (this.hadFullscreen && (this.requestedFs || this.fromAutoFs || !IS_TOP)) {
        if (Date.now() - this.enteredFsAt > 250) {
          this.exit({ skipExitFullscreen: true });
        }
      } else {
        this.renderUi();
      }
    },

    showToast(label, pct, sticky = false) {
      if (!this.ui) return;
      this.ui.toastLabel.textContent = label;
      if (typeof pct === 'number' && Number.isFinite(pct)) {
        this.ui.toastBar.hidden = false;
        this.ui.toastFill.style.width = Math.round(clamp(pct, 0, 100, 0)) + '%';
      } else {
        this.ui.toastBar.hidden = true;
      }
      this.ui.toast.classList.add('show');
      if (this.toastTimer) {
        clearTimeout(this.toastTimer);
        this.toastTimer = null;
      }
      if (!sticky) {
        this.toastTimer = setTimeout(() => {
          if (this.ui && this.ui.toast) this.ui.toast.classList.remove('show');
          this.toastTimer = null;
        }, 800);
      }
    },

    hideToast() {
      if (this.toastTimer) {
        clearTimeout(this.toastTimer);
        this.toastTimer = null;
      }
      if (this.ui && this.ui.toast) this.ui.toast.classList.remove('show');
    },

    showHud(show) {
      this.hudVisible = Boolean(show);
      if (this.ui) {
        this.ui.topBar.classList.toggle('hidden-hud', !this.hudVisible || this.locked);
        this.ui.bottomBar.classList.toggle('hidden-hud', !this.hudVisible || this.locked);
      }
      if (this.hudVisible && !this.locked) this.scheduleHudHide();
    },

    scheduleHudHide() {
      if (this.hudTimer) clearTimeout(this.hudTimer);
      if (!this.video || this.video.paused || this.ccOpen || this.seeking) return;
      this.hudTimer = setTimeout(() => {
        if (!this.active || !this.video || this.video.paused || this.ccOpen || this.seeking) return;
        this.showHud(false);
      }, 3200);
    },

    togglePlay() {
      const v = this.video;
      if (!v) return;
      const yt = isYouTubeHost() ? getYouTubePlayer(this.doc || document) : null;
      if (v.paused || v.ended) {
        if (yt && typeof yt.playVideo === 'function') {
          try { yt.playVideo(); } catch (_) { /* ignore */ }
        }
        if (v.paused && typeof v.play === 'function') {
          const p = v.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
        this.showToast('Play');
      } else {
        if (yt && typeof yt.pauseVideo === 'function') {
          try { yt.pauseVideo(); } catch (_) { /* ignore */ }
        }
        if (!v.paused && typeof v.pause === 'function') v.pause();
        this.showToast('Pause');
      }
      this.showHud(true);
      this.renderUi();
    },

    seekBy(deltaS) {
      const v = this.video;
      if (!v) return;
      const maxDur = Number.isFinite(Number(v.duration)) && Number(v.duration) > 0 ? Number(v.duration) : Infinity;
      const next = clamp((Number(v.currentTime) || 0) + deltaS, 0, maxDur, 0);
      try { v.currentTime = next; } catch (_) { /* ignore */ }
      this.showToast(deltaS < 0 ? `${deltaS}s` : `+${deltaS}s`);
      this.renderProgress();
      if (overlayState.active) renderOverlayTick();
    },

    cycleFit() {
      const order = ['contain', 'cover', 'fill'];
      const cur = PLAYER_FITS.has(this.settings.playerFit) ? this.settings.playerFit : 'contain';
      const next = order[(order.indexOf(cur) + 1) % order.length];
      this.settings = saveSettings({ ...this.settings, playerFit: next });
      if (IS_TOP) topController.applySettingsFromExternal({ playerFit: next });
      this.applyVideoFit();
      this.showToast(`Fit: ${next.toUpperCase()}`);
      this.renderUi();
      this.scheduleHudHide();
    },

    setSpeed(rate) {
      const next = clamp(Number(rate) || 1, 0.5, 2.0, 1);
      this.settings = saveSettings({ ...this.settings, playerSpeed: next });
      if (IS_TOP) topController.applySettingsFromExternal({ playerSpeed: next });
      try { if (this.video) this.video.playbackRate = next; } catch (_) { /* ignore */ }
      this.showToast(`${next}×`);
      this.renderUi();
      this.scheduleHudHide();
    },

    stepSpeed(dir) {
      const cur = Number(this.settings.playerSpeed) || 1;
      let idx = PLAYER_RATES.findIndex((r) => Math.abs(r - cur) < 0.01);
      if (idx === -1) idx = PLAYER_RATES.indexOf(1);
      const nextIdx = clamp(idx + (dir > 0 ? 1 : -1), 0, PLAYER_RATES.length - 1, idx);
      this.setSpeed(PLAYER_RATES[nextIdx]);
    },

    cycleSpeed() {
      const cur = Number(this.settings.playerSpeed) || 1;
      const idx = PLAYER_RATES.findIndex((r) => Math.abs(r - cur) < 0.01);
      const next = PLAYER_RATES[(idx + 1) % PLAYER_RATES.length];
      this.setSpeed(next);
    },

    toggleMute() {
      const v = this.video;
      if (!v) return;
      v.muted = !v.muted;
      this.showToast(v.muted ? 'Muted' : `Vol ${Math.round((Number(v.volume) || 0) * 100)}%`);
      this.renderUi();
      this.scheduleHudHide();
    },

    toggleFullscreen() {
      const doc = this.doc || document;
      const fs = getFullscreenElement(doc);
      if (fs) {
        if (!IS_TOP && fs !== this.stageHost) {
          postToTop({ type: 'takeover:exit', frameId: FRAME_ID });
          this.exit({ skipExitFullscreen: true });
          return;
        }
        try {
          const p = (doc.exitFullscreen || doc.webkitExitFullscreen || function () {}).call(doc);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) { /* ignore */ }
      } else if (this.stageHost && typeof this.stageHost.requestFullscreen === 'function') {
        try {
          const p = this.stageHost.requestFullscreen({ navigationUI: 'hide' });
          this.requestedFs = true;
          this.enteredFsAt = Date.now();
          if (p && typeof p.then === 'function') {
            p.then(() => this.tryLockLandscape()).catch(() => {});
          }
        } catch (_) { /* ignore */ }
      }
      this.scheduleHudHide();
    },

    updateSubSettings(partial) {
      this.settings = saveSettings({ ...this.settings, ...(partial || {}) });
      overlayState.settings = sanitizeSettings({ ...overlayState.settings, ...(partial || {}) });
      if (IS_TOP) topController.applySettingsFromExternal(partial);
      else postToTop({ type: 'frame:settings-adjusted', frameId: FRAME_ID, partial });
      this.renderUi();
      if (overlayState.active) renderOverlayTick();
    },

    renderSubtitle(text, dir = 'auto') {
      if (!this.ui) return;
      const clean = this.subsHidden ? '' : dedupeSubtitleText(text);
      if (!clean) {
        this.ui.subsBox.hidden = true;
        if (this.lastSubText !== '') {
          this.ui.subText.textContent = '';
          this.lastSubText = '';
        }
        return;
      }
      if (this.lastSubText !== clean || this.lastSubDir !== dir) {
        this.lastSubText = clean;
        this.lastSubDir = dir;
        this.ui.subText.textContent = clean;
        this.ui.subText.setAttribute('dir', dir);
      }
      const s = overlayState.settings;
      const fontPx = this.displayFontSize();
      const portraitUi = this.isPortraitUi();
      this.ui.subsBox.style.fontSize = fontPx + 'px';
      this.ui.subsBox.style.color = s.textColor || '#ffffff';
      this.ui.subsBox.classList.toggle('box', s.backdrop === 'box');
      if (s.position === 'top') {
        this.ui.subsBox.style.top = portraitUi ? '10%' : '12%';
        this.ui.subsBox.style.bottom = '';
        this.ui.subsBox.style.transform = 'translateX(-50%)';
      } else if (s.position === 'middle') {
        this.ui.subsBox.style.top = portraitUi ? '42%' : '50%';
        this.ui.subsBox.style.bottom = '';
        this.ui.subsBox.style.transform = 'translate(-50%, -50%)';
      } else {
        // force-landscape shell height ≈ phone width (~360–430px); keep clearance tight.
        const shell = this.ui.shell;
        const forceLand = Boolean(shell && shell.classList.contains('force-landscape'));
        const forcePort = Boolean(shell && shell.classList.contains('force-portrait'));
        let hudClearance;
        if (forceLand) {
          hudClearance = this.hudVisible && !this.locked ? '74px' : '16px';
        } else if (forcePort) {
          hudClearance = this.hudVisible && !this.locked ? '118px' : '20px';
        } else if (portraitUi) {
          hudClearance = this.hudVisible && !this.locked ? '126px' : '24px';
        } else {
          hudClearance = this.hudVisible && !this.locked ? '94px' : '24px';
        }
        this.ui.subsBox.style.top = '';
        this.ui.subsBox.style.bottom = hudClearance;
        this.ui.subsBox.style.transform = 'translateX(-50%)';
      }
      this.ui.subsBox.hidden = false;
    },

    renderProgress() {
      const u = this.ui;
      const v = this.video;
      if (!u || !v) return;
      const cur = Number(v.currentTime) || 0;
      const dur = Number.isFinite(Number(v.duration)) && Number(v.duration) > 0 ? Number(v.duration) : 0;
      const pct = dur > 0 ? clamp((cur / dur) * 100, 0, 100, 0) : 0;
      u.seekFill.style.width = pct.toFixed(2) + '%';
      u.seekThumb.style.left = pct.toFixed(2) + '%';

      let bufPct = 0;
      try {
        if (dur > 0 && v.buffered && v.buffered.length > 0) {
          bufPct = clamp((v.buffered.end(v.buffered.length - 1) / dur) * 100, 0, 100, 0);
        }
      } catch (_) { /* ignore */ }
      u.seekBuf.style.width = bufPct.toFixed(2) + '%';
      if (u.timeCur) u.timeCur.textContent = formatClockTime(cur);
      if (u.timeDur) u.timeDur.textContent = formatClockTime(dur);

      // Keep active resolution chip synced on adaptive stream switches without rebuilding controls
      const dimsKey = `${Number(v.videoWidth) || 0}x${Number(v.videoHeight) || 0}`;
      const now = Date.now();
      if (dimsKey !== this.lastResDims || ((this.hudVisible || (this.ccOpen && this.panelTab === 'quality')) && now - this.lastQualityPollAt >= 1500)) {
        this.lastResDims = dimsKey;
        this.lastQualityPollAt = now;
        this.syncQualityUi(this.ccOpen && this.panelTab === 'quality');
      }

      // Throttled Auto-Resume & Watch History bookmark save (non-YouTube, every 5s)
      if (!isYouTubeHost() && dur >= 30 && now - this.lastResumeSaveAt >= 5000) {
        this.lastResumeSaveAt = now;
        saveResumeTime(cur, dur, activeHistoryPageUrl(), {
          title: this.getTitleLabel() || activeHistoryTitle(),
          subtitleName: IS_TOP ? topController.fileName : '',
        });
      }

      // YouTube SPA video transition check (autoplay / playlist next)
      if (isYouTubeHost()) {
        const curYtId = getYouTubeVideoId();
        if (curYtId && this.ytVideoId && curYtId !== this.ytVideoId) {
          this.handleYouTubeVideoChange();
        }
      }

      // Live Cue Preview in open CC panel / Live Statistics refresh
      if (this.ccOpen && this.panelTab === 'subs') {
        this.syncCuePreview();
      } else if (this.ccOpen && this.panelTab === 'stats' && now - (u.lastStatsPollAt || 0) >= 800) {
        u.lastStatsPollAt = now;
        this.syncStatsUi();
      }
    },

    syncStatsUi() {
      const u = this.ui;
      const v = this.video;
      if (!u || !v) return;
      const stats = collectVideoStats(u.doc, v);
      u.statsCol1Lbl.textContent = stats.dimsText ? `Quality (${stats.dimsText})` : 'Quality';
      u.statsCol1Val.textContent = stats.qualityText;
      u.statsCol1Sub.textContent = stats.droppedText;
      u.statsCol2Val.textContent = stats.speedText;
      u.statsCol3Val.textContent = stats.bufferedText;
      u.statsCol3Sub.textContent = stats.bufferAheadText;
      u.statsSrcLbl.textContent = stats.sourceLabel;
      u.statsSrcVal.textContent = stats.sourceValue;
    },

    syncHistoryUi(forceRebuild = false) {
      const u = this.ui;
      if (!u || !u.historySection) return;
      const cfg = loadSyncConfig();
      if (cfg.provider === 'none') {
        u.fsHistSyncBadge.textContent = 'Sync: Local Only';
      } else if (cfg.lastSyncStatus === 'Error') {
        u.fsHistSyncBadge.textContent = 'Sync Error';
      } else if (cfg.lastSyncStatus === 'Syncing...') {
        u.fsHistSyncBadge.textContent = 'Syncing...';
      } else if (cfg.lastSyncAt > 0) {
        u.fsHistSyncBadge.textContent = `Synced · ${formatRelativeTime(cfg.lastSyncAt)}`;
      } else {
        u.fsHistSyncBadge.textContent = 'Ready to Sync';
      }

      const q = u.fsHistInput ? u.fsHistInput.value : '';
      const list = getSortedHistoryList(q);
      u.fsHistEmpty.hidden = list.length > 0;
      const sig = list.map((it) => `${it.url}@${it.currentTime}:${it.updatedAt}`).join('|');
      if (!forceRebuild && sig === u.lastFsHistSig) return;
      u.lastFsHistSig = sig;
      u.fsHistList.textContent = '';

      const doc = u.doc || document;
      for (const item of list) {
        const pct = item.duration > 0 ? clamp((item.currentTime / item.duration) * 100, 0, 100, 0) : 0;
        const delBtn = createUiEl(doc, 'button', {
          type: 'button',
          className: 'ss-up-chip-btn',
          style: 'height:22px;padding:0 7px;font-size:11px;flex:0 0 auto;',
          title: 'Remove from history',
          text: '✕',
        });
        const resumeBtn = createUiEl(doc, 'button', {
          type: 'button',
          className: 'ss-up-chip-btn active',
          style: 'height:24px;padding:0 9px;font-size:11px;',
          text: item.currentTime >= 15 ? `Resume ${formatClockTime(item.currentTime)}` : 'Open',
        });
        const metaParts = [item.host || 'web', formatRelativeTime(item.updatedAt), `${formatClockTime(item.currentTime)} / ${formatClockTime(item.duration)}`];
        if (item.subtitleName) metaParts.push(item.subtitleName);
        const card = createUiEl(doc, 'div', { className: 'ss-up-hist-card', dataset: { fsHistUrl: item.url } }, [
          createUiEl(doc, 'div', { className: 'ss-up-hist-head' }, [
            createUiEl(doc, 'span', { className: 'ss-up-hist-title', text: item.title }),
            delBtn,
          ]),
          createUiEl(doc, 'span', { className: 'ss-up-hist-meta', text: metaParts.join(' · ') }),
          createUiEl(doc, 'div', { className: 'ss-up-hist-bar' }, [
            createUiEl(doc, 'div', { className: 'ss-up-hist-fill', style: `width:${pct.toFixed(1)}%;` }),
          ]),
          createUiEl(doc, 'div', { className: 'ss-up-hist-foot' }, [
            createUiEl(doc, 'span', { className: 'ss-up-hist-meta', text: `${Math.round(pct)}%` }),
            resumeBtn,
          ]),
        ]);
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteHistoryEntry(item.url);
          card.remove();
          const remaining = getSortedHistoryList(u.fsHistInput ? u.fsHistInput.value : '');
          u.lastFsHistSig = remaining.map((it) => `${it.url}@${it.currentTime}:${it.updatedAt}`).join('|');
          u.fsHistEmpty.hidden = remaining.length > 0;
        });
        resumeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          resumeHistoryItem(item);
        });
        u.fsHistList.appendChild(card);
      }
    },

    syncDownloadUi() {
      const u = this.ui;
      const v = this.video;
      if (!u || !u.downloadSection) return;
      const info = resolveDownloadInfo(u.doc, v);
      this.currentDownloadInfo = info;
      u.dlFileName.textContent = info.fileName;
      if (info.kind === 'youtube') {
        u.dlKindBadge.textContent = 'YouTube · HD/4K';
        u.dlPrimaryBtn.textContent = 'Download (evdfrance)';
        u.dlPrimaryBtn.disabled = false;
        u.dlAltBtn.textContent = 'Open in Cobalt';
        u.dlAltBtn.hidden = false;
        u.dlCopyUrlBtn.textContent = 'Copy Video URL';
      } else if (info.kind === 'direct') {
        u.dlKindBadge.textContent = 'Direct Video';
        u.dlPrimaryBtn.textContent = 'Download MP4';
        u.dlPrimaryBtn.disabled = false;
        u.dlAltBtn.hidden = true;
        u.dlCopyUrlBtn.textContent = 'Copy MP4 URL';
      } else if (info.kind === 'hls') {
        u.dlKindBadge.textContent = 'HLS Stream (.m3u8)';
        u.dlPrimaryBtn.textContent = 'Download HLS (.ts)';
        u.dlPrimaryBtn.disabled = Boolean(this.hlsDlActive);
        u.dlAltBtn.textContent = 'Open .m3u8';
        u.dlAltBtn.hidden = false;
        u.dlCopyUrlBtn.textContent = 'Copy .m3u8';
      } else {
        u.dlKindBadge.textContent = 'No Direct URL';
        u.dlPrimaryBtn.textContent = 'No Direct Stream';
        u.dlPrimaryBtn.disabled = true;
        u.dlAltBtn.hidden = true;
        u.dlCopyUrlBtn.textContent = 'Copy Page URL';
      }
      u.dlCopyCmdBtn.disabled = !info.ytDlpCmd;
      const hasCues = Boolean(overlayState && Array.isArray(overlayState.cues) && overlayState.cues.length);
      u.dlSrtBtn.disabled = !hasCues;
      u.dlSrtBtn.textContent = hasCues ? `Download Synced .srt (${overlayState.cues.length} cues)` : 'Download .srt (No sub loaded)';
      u.dlProgBar.hidden = !this.hlsDlActive;
      u.dlCancelBtn.hidden = !this.hlsDlActive;
    },

    togglePanelTab(tab) {
      if (this.ccOpen && this.panelTab === tab) {
        this.ccOpen = false;
      } else {
        this.panelTab = tab;
        this.ccOpen = true;
        if (tab === 'stats') this.syncStatsUi();
        else if (tab === 'download') this.syncDownloadUi();
        else if (tab === 'history') {
          const cfg = loadSyncConfig();
          if (cfg.provider !== 'none' && cfg.autoSync && (Date.now() - (cfg.lastSyncAt || 0) > 15000)) {
            runCloudSyncNow({ reason: 'fs-history' }).then(() => {
              if (this.active && this.ccOpen && this.panelTab === 'history') this.syncHistoryUi(true);
            }).catch(() => {});
          }
          this.syncHistoryUi(true);
        }
      }
      this.showHud(true);
      this.renderUi();
    },

    syncQualityUi(includePanel) {
      const u = this.ui;
      const v = this.video;
      if (!u || !v) return;
      const doc = u.doc;
      const qCtrl = detectQualityController(doc, v);
      const chipText = qCtrl.chipLabel || qCtrl.badge || 'Res';
      if (u.resVal) {
        if (u.resVal.textContent !== chipText) u.resVal.textContent = chipText;
      } else if (u.resBtn && u.resBtn.textContent !== chipText) {
        u.resBtn.textContent = chipText;
      }
      const nextTitle = `Resolution: ${qCtrl.badge || chipText}`;
      if (u.resBtn.title !== nextTitle) u.resBtn.title = nextTitle;
      u.resBtn.classList.toggle('active', this.ccOpen && this.panelTab === 'quality');

      if (!includePanel) return;

      u.stQualitySource.textContent = qCtrl.source || 'Stream';
      u.stQualityVal.textContent = qCtrl.badge || chipText;
      if (this.panelTab === 'quality' && u.panelBadge) {
        u.panelBadge.textContent = qCtrl.source || 'Stream';
        u.panelBadge.hidden = false;
      }
      const sig = `${qCtrl.source}:${qCtrl.options.map((o) => `${o.id}=${o.label}`).join(',')}`;
      if (u.lastQualitySig !== sig) {
        u.lastQualitySig = sig;
        u.stQualityRow.textContent = '';
        if (qCtrl.options.length && typeof qCtrl.setQuality === 'function') {
          for (const opt of qCtrl.options) {
            const tag = /4k|2160|1440|8k|4320/i.test(opt.label)
              ? '4K'
              : (/1080|720/i.test(opt.label) ? 'HD' : '');
            const left = createUiEl(doc, 'span', { className: 'ss-up-menu-left' }, [
              createUiEl(doc, 'span', { text: opt.label }),
              tag ? createUiEl(doc, 'span', { className: 'ss-up-menu-tag', text: tag }) : null,
            ]);
            const check = createUiEl(doc, 'span', { className: 'ss-up-menu-check' }, [createSvgIcon(doc, 'check', 15)]);
            const qb = createUiEl(doc, 'button', {
              type: 'button',
              className: 'ss-up-menu-item',
              dataset: { qualityId: opt.id },
            }, [left, check]);
            qb.addEventListener('click', (e) => {
              e.stopPropagation();
              const liveCtrl = detectQualityController(doc, v);
              if (typeof liveCtrl.setQuality === 'function') {
                liveCtrl.setQuality(opt.id);
                this.showToast(`Resolution: ${opt.label}`);
                this.syncQualityUi(true);
                setTimeout(() => { if (this.active) this.syncQualityUi(this.ccOpen && this.panelTab === 'quality'); }, 250);
                setTimeout(() => { if (this.active) this.syncQualityUi(this.ccOpen && this.panelTab === 'quality'); }, 900);
              }
            });
            u.stQualityRow.appendChild(qb);
          }
        } else {
          u.stQualityRow.appendChild(createUiEl(doc, 'span', {
            className: 'ss-up-cc-lbl',
            style: 'padding:6px 4px;',
            text: 'Fixed by site',
          }));
        }
      }
      for (const qb of u.stQualityRow.querySelectorAll('[data-quality-id]')) {
        qb.classList.toggle('active', qb.dataset.qualityId === qCtrl.current);
      }
    },

    renderUi() {
      const u = this.ui;
      const v = this.video;
      if (!u || !v) return;
      const doc = u.doc;

      u.titleSpan.textContent = this.getTitleLabel();
      const fit = PLAYER_FITS.has(this.settings.playerFit) ? this.settings.playerFit : 'contain';
      const speedNum = String(Number(this.settings.playerSpeed) || 1);
      const speedLabel = `${speedNum.includes('.') ? speedNum : speedNum + '.0'}×`;
      if (u.speedVal) u.speedVal.textContent = speedLabel;
      else u.speedBtn.textContent = speedLabel;
      u.lockBtn.classList.toggle('active', this.locked);
      u.ccBtn.classList.toggle('active', (this.ccOpen && this.panelTab === 'subs') || overlayState.active || this.ytDomMirrorActive);
      if (u.ccState) {
        const ccOn = Boolean(overlayState.active || this.ytDomMirrorActive);
        const ccTxt = ccOn ? 'On' : 'Off';
        if (u.ccState.textContent !== ccTxt) u.ccState.textContent = ccTxt;
      }
      u.settingsBtn.classList.toggle('active', this.ccOpen && this.panelTab === 'settings');
      u.resBtn.classList.toggle('active', this.ccOpen && this.panelTab === 'quality');
      u.speedBtn.classList.toggle('active', this.ccOpen && this.panelTab === 'speed');
      u.statsBtn.classList.toggle('active', this.ccOpen && this.panelTab === 'stats');
      if (u.historyBtn) u.historyBtn.classList.toggle('active', this.ccOpen && this.panelTab === 'history');
      if (u.dlBtn) u.dlBtn.classList.toggle('active', this.ccOpen && this.panelTab === 'download');

      u.topBar.classList.toggle('hidden-hud', !this.hudVisible || this.locked);
      u.bottomBar.classList.toggle('hidden-hud', !this.hudVisible || this.locked);
      u.unlockBtn.hidden = !(this.locked && this.hudVisible);
      if (u.resumeBtn) {
        u.resumeBtn.hidden = !(this.resumeOfferTime >= 15 && !this.locked);
        if (!u.resumeBtn.hidden) u.resumeBtn.textContent = `Resume ${formatClockTime(this.resumeOfferTime)}`;
      }
      u.ccPanel.hidden = !this.ccOpen || this.locked;
      u.ccPanel.classList.toggle('compact', this.panelTab === 'quality' || this.panelTab === 'speed');
      u.panelTitle.textContent = this.panelTab === 'settings'
        ? 'Settings'
        : (this.panelTab === 'quality'
          ? 'Resolution'
          : (this.panelTab === 'speed'
            ? 'Playback Speed'
            : (this.panelTab === 'stats'
              ? 'Statistics'
              : (this.panelTab === 'history'
                ? 'Watch History'
                : (this.panelTab === 'download' ? 'Download' : 'Subtitles')))));
      if (this.panelTab === 'quality') {
        u.panelBadge.textContent = u.stQualitySource.textContent || 'Stream';
        u.panelBadge.hidden = false;
      } else {
        u.panelBadge.hidden = true;
      }
      const hasActiveSubs = Boolean(overlayState.active || this.ytDomMirrorActive);
      u.ccVisBtn.hidden = !(this.panelTab === 'subs' && hasActiveSubs);
      u.ccVisBtn.textContent = this.subsHidden ? 'Show' : 'Hide';
      u.ccVisBtn.classList.toggle('active', !this.subsHidden && hasActiveSubs);

      u.subsSection.hidden = this.panelTab !== 'subs';
      u.qualitySection.hidden = this.panelTab !== 'quality';
      u.speedSection.hidden = this.panelTab !== 'speed';
      u.statsSection.hidden = this.panelTab !== 'stats';
      if (u.historySection) u.historySection.hidden = this.panelTab !== 'history';
      if (u.downloadSection) u.downloadSection.hidden = this.panelTab !== 'download';
      u.settingsSection.hidden = this.panelTab !== 'settings';
      if (this.ccOpen && this.panelTab === 'stats') this.syncStatsUi();
      else if (this.ccOpen && this.panelTab === 'history') this.syncHistoryUi();
      else if (this.ccOpen && this.panelTab === 'download') this.syncDownloadUi();
      const activeStTab = this.settingsTab || 'captions';
      for (const tb of u.stTabButtons) {
        tb.classList.toggle('active', tb.dataset.settingsTab === activeStTab);
      }
      u.stTabCaptions.hidden = activeStTab !== 'captions';
      u.stTabPlayback.hidden = activeStTab !== 'playback';
      u.stTabControls.hidden = activeStTab !== 'controls';

      const playing = !v.paused && !v.ended;
      u.playBtn.replaceChildren(createSvgIcon(doc, playing ? 'pause' : 'play', 22));
      u.muteBtn.replaceChildren(createSvgIcon(doc, v.muted || v.volume === 0 ? 'mute' : 'volume', 20));
      u.volRange.value = String(v.muted ? 0 : clamp(v.volume, 0, 1, 1));
      u.volRange.style.setProperty('--vol', `${Math.round((v.muted ? 0 : clamp(v.volume, 0, 1, 1)) * 100)}%`);
      u.fsBtn.replaceChildren(createSvgIcon(doc, getFullscreenElement(doc) ? 'exitfs' : 'fullscreen', 22));

      const hasCues = Boolean(overlayState.active && overlayState.cues && overlayState.cues.length);
      if (u.cuePrevBtnDock) u.cuePrevBtnDock.hidden = !hasCues;
      if (u.cueNextBtnDock) u.cueNextBtnDock.hidden = !hasCues;

      // Subtitles tab fields
      if (isYouTubeHost()) {
        if (!this.ytTracks.length) this.ytTracks = getYouTubeCaptionTracks(doc);
        u.ytCcBox.hidden = false;
        u.ytCcStatus.textContent = this.ytSelectedKey
          ? (this.ytDomMirrorActive ? 'Live Mirror' : 'Active')
          : (this.ytTracks.length ? 'Off' : 'None');
        const ytSig = this.ytTracks.map((t) => `${t.vssId}:${t.label}`).join('|');
        if (u.lastYtSig !== ytSig) {
          u.lastYtSig = ytSig;
          u.ytCcRow.textContent = '';
          u.ytCcQuickRow.textContent = '';
          if (this.ytTracks.length) {
            for (const tr of this.ytTracks.slice(0, 8)) {
              const btn = createUiEl(doc, 'button', {
                type: 'button',
                className: 'ss-up-menu-item',
                dataset: { ytKey: tr.vssId },
              }, [
                createUiEl(doc, 'span', { className: 'ss-up-menu-left' }, [createUiEl(doc, 'span', { text: tr.label })]),
                createUiEl(doc, 'span', { className: 'ss-up-menu-check' }, [createSvgIcon(doc, 'check', 15)]),
              ]);
              btn.addEventListener('click', (e) => { e.stopPropagation(); this.selectYouTubeCaption(tr, ''); });
              u.ytCcRow.appendChild(btn);
            }
            const offBtn = createUiEl(doc, 'button', {
              type: 'button',
              className: 'ss-up-chip-btn',
              dataset: { ytKey: '' },
              text: 'Off',
            });
            offBtn.addEventListener('click', (e) => { e.stopPropagation(); this.clearYouTubeCaption(); });
            u.ytCcQuickRow.appendChild(offBtn);

            const baseTr = this.ytTracks[0];
            if (baseTr && baseTr.isTranslatable) {
              const wantFil = !this.ytTracks.some((t) => t.lang === 'tl' || t.lang === 'fil');
              const trLang = wantFil ? 'tl' : (!this.ytTracks.some((t) => t.lang === 'en') ? 'en' : '');
              if (trLang) {
                const trBtn = createUiEl(doc, 'button', {
                  type: 'button',
                  className: 'ss-up-chip-btn',
                  dataset: { ytKey: `${baseTr.vssId}:${trLang}` },
                  text: trLang === 'tl' ? 'Translate → FIL' : 'Translate → EN',
                });
                trBtn.addEventListener('click', (e) => { e.stopPropagation(); this.selectYouTubeCaption(baseTr, trLang); });
                u.ytCcQuickRow.appendChild(trBtn);
              }
            }
          } else {
            u.ytCcRow.appendChild(createUiEl(doc, 'span', { className: 'ss-up-cc-lbl', text: 'No YouTube captions on this video' }));
          }
        }
        for (const qb of u.ytCcRow.querySelectorAll('[data-yt-key]')) {
          qb.classList.toggle('active', qb.dataset.ytKey === this.ytSelectedKey);
        }
        for (const qb of u.ytCcQuickRow.querySelectorAll('[data-yt-key]')) {
          qb.classList.toggle('active', qb.dataset.ytKey === this.ytSelectedKey);
        }
      } else {
        u.ytCcBox.hidden = true;
      }

      this.syncCuePreview();
      u.ccDelayVal.textContent = formatDelaySeconds(overlayState.settings.delayMs);
      u.ccClearBtn.hidden = !(overlayState.active || this.ytDomMirrorActive);
      u.ccSearchBox.hidden = !this.searchOpen;
      if (this.searchOpen) {
        const curSrc = this.settings.searchSource || 'auto';
        for (const btn of u.ccSearchSourceButtons) {
          btn.classList.toggle('active', btn.dataset.searchSource === curSrc);
        }
        for (const btn of u.ccSearchLangButtons) {
          btn.classList.toggle('active', btn.dataset.searchLang === overlayState.settings.searchLang);
        }
        u.ccSeriesRow.hidden = !this.searchPendingSeries;
        if (this.searchPendingSeries && u.doc.activeElement !== u.ccSeriesSeasonInput && u.doc.activeElement !== u.ccSeriesEpInput) {
          u.ccSeriesSeasonInput.value = String(this.searchPendingSeries.season || 1);
          u.ccSeriesEpInput.value = String(this.searchPendingSeries.episode || 1);
        }
        u.ccSearchStatus.textContent = this.searchStatus;
        u.ccSearchGo.disabled = this.searchLoading;
        u.ccSearchGo.textContent = this.searchLoading ? '...' : 'Find';
        u.ccSearchResults.textContent = '';
        if (this.searchFallback && this.searchFallback.readyTracks && this.searchFallback.readyTracks.length) {
          for (const tr of this.searchFallback.readyTracks.slice(0, 8)) {
            const b = createUiEl(doc, 'button', { type: 'button', className: 'ss-up-cc-item', text: `Track: ${tr.label}` });
            b.addEventListener('click', () => this.loadCcSearchTrack(tr));
            u.ccSearchResults.appendChild(b);
          }
        } else {
          for (const item of this.searchResults) {
            const children = [createUiEl(doc, 'span', { text: item.title })];
            const meta = [item.sourceNote, item.size, item.languages].filter(Boolean).join(' · ');
            if (meta) children.push(createUiEl(doc, 'span', { className: 'ss-up-cc-item-meta', text: meta }));
            const b = createUiEl(doc, 'button', { type: 'button', className: 'ss-up-cc-item' }, children);
            b.addEventListener('click', () => this.selectCcSearchResult(item));
            u.ccSearchResults.appendChild(b);
          }
        }
      }

      // Fullscreen Settings tab fields (live state in place)
      u.ccSizeVal.textContent = overlayState.settings.fontSize + 'px';
      u.stSizeRange.value = String(overlayState.settings.fontSize);
      for (const btn of u.stColorButtons) {
        btn.classList.toggle('active', btn.dataset.color === overlayState.settings.textColor);
      }
      for (const btn of u.stPosButtons) {
        btn.classList.toggle('active', btn.dataset.pos === overlayState.settings.position);
      }
      for (const btn of u.stBackdropButtons) {
        btn.classList.toggle('active', btn.dataset.backdrop === overlayState.settings.backdrop);
      }
      for (const btn of u.stFitButtons) {
        btn.classList.toggle('active', btn.dataset.fit === fit);
      }
      const zoomStr = `${clamp(this.videoZoom, MIN_ZOOM, MAX_ZOOM, DEFAULT_ZOOM).toFixed(2)}×`;
      if (u.stZoomVal) u.stZoomVal.textContent = zoomStr;
      if (u.zoomChipBtn) {
        const isZoomed = Math.abs((Number(this.videoZoom) || 1) - 1) > 0.02;
        u.zoomChipBtn.hidden = !isZoomed;
        if (isZoomed) u.zoomChipBtn.textContent = `${zoomStr} · Reset`;
      }
      const curSpeed = Number(this.settings.playerSpeed) || 1;
      for (const btn of u.stSpeedList.querySelectorAll('[data-rate]')) {
        btn.classList.toggle('active', Math.abs(Number(btn.dataset.rate) - curSpeed) < 0.01);
      }
      const curBoost = Number(this.settings.volumeBoost) || 1;
      for (const btn of u.stBoostButtons) {
        btn.classList.toggle('active', Math.abs(Number(btn.dataset.boost) - curBoost) < 0.01);
      }
      for (const btn of u.stGestureButtons) {
        btn.classList.toggle('active', (btn.dataset.gestures === 'on') === Boolean(overlayState.settings.gesturesEnabled));
      }
      for (const btn of u.stAutoFsButtons) {
        btn.classList.toggle('active', (btn.dataset.takeover === 'on') === Boolean(this.settings.autoTakeoverFullscreen));
      }
      for (const btn of u.stAutoLoadSubButtons) {
        btn.classList.toggle('active', (btn.dataset.autoLoad === 'on') === (this.settings.autoLoadSub !== false));
      }
      for (const btn of u.stAutoBestSubButtons) {
        btn.classList.toggle('active', (btn.dataset.autoBest === 'on') === shouldAutoSelectBestSub(this.settings));
      }
      const seekStep = getSeekStepS(this.settings);
      for (const btn of u.stSeekStepButtons) {
        btn.classList.toggle('active', Number(btn.dataset.seekStep) === seekStep);
      }
      if (u.backBtn) {
        const backNum = u.backBtn.querySelector('.ss-up-skip-num');
        if (!backNum || backNum.textContent !== String(seekStep)) {
          u.backBtn.replaceChildren(createSkipButtonContent(doc, 'back', seekStep));
        }
        u.backBtn.title = `Seek back ${seekStep}s`;
        u.backBtn.setAttribute('aria-label', `Seek back ${seekStep}s`);
      }
      if (u.fwdBtn) {
        const fwdNum = u.fwdBtn.querySelector('.ss-up-skip-num');
        if (!fwdNum || fwdNum.textContent !== String(seekStep)) {
          u.fwdBtn.replaceChildren(createSkipButtonContent(doc, 'fwd', seekStep));
        }
        u.fwdBtn.title = `Seek forward ${seekStep}s`;
        u.fwdBtn.setAttribute('aria-label', `Seek forward ${seekStep}s`);
      }
      if (u.stOrientButtons) {
        const curOrient = SCREEN_ORIENTATIONS.has(this.screenOrientation) ? this.screenOrientation : 'landscape';
        for (const btn of u.stOrientButtons) btn.classList.toggle('active', btn.dataset.orient === curOrient);
      }
      for (const btn of u.stPillModeButtons) {
        btn.classList.toggle('active', btn.dataset.pillMode === this.settings.pillMode);
      }

      // Live Resolution button + Resolution panel (updates in-place without full rebuild)
      this.syncQualityUi(this.ccOpen && this.panelTab === 'quality');

      this.renderProgress();
    },

    async runCcSearch() {
      const q = String(this.ui && this.ui.ccSearchInput ? this.ui.ccSearchInput.value : this.searchQuery).trim();
      this.searchQuery = q;
      this.searchFallback = null;
      this.searchPendingSeries = null;
      if (!q) {
        this.searchStatus = 'Enter a movie title, S01E01, or code.';
        this.searchResults = [];
        this.renderUi();
        return;
      }
      const src = detectAutoSearchSource(q, this.settings.searchSource || 'auto');
      this.searchLoading = true;
      this.searchStatus = `Searching ${src === 'opensubs' ? 'Movies/TV' : 'Subtitle Cat'} for "${q}"...`;
      this.renderUi();
      try {
        const res = await runUnifiedSubtitleSearch(q, this.settings.searchSource || 'auto');
        this.searchResults = res.results || [];
        const label = res.source === 'opensubs' ? 'Movies/TV' : 'Subtitle Cat';
        this.searchStatus = this.searchResults.length
          ? `${this.searchResults.length} ${label} match(es)`
          : `No ${label} results for "${q}".`;
      } catch (err) {
        this.searchResults = [];
        this.searchStatus = err && err.message ? err.message : 'Search failed.';
      } finally {
        this.searchLoading = false;
        this.renderUi();
      }
    },

    async selectCcSearchResult(result) {
      const pref = overlayState.settings.searchLang || 'en';
      if (result && result.provider === 'opensubs') {
        if (result.mediaType === 'series' && !result.hasExplicitSe) {
          this.searchPendingSeries = { ...result, season: result.season || 1, episode: result.episode || 1 };
          this.searchFallback = null;
          this.searchStatus = `${result.title} — pick Season & Episode:`;
          this.renderUi();
          return;
        }
        await this.loadCcOpenSubsForItem(result, result.season || 1, result.episode || 1);
        return;
      }
      this.searchPendingSeries = null;
      this.searchLoading = true;
      this.searchStatus = `Checking ${result.title}...`;
      this.renderUi();
      try {
        const detail = await inspectSubtitleCatResult(result, pref);
        if (shouldAutoSelectBestSub(this.settings) && detail.picked) {
          const downloaded = await downloadSubtitleCatTrack(detail.picked);
          this.applyDownloadedCc(downloaded);
          return;
        }
        this.searchFallback = { detailUrl: detail.detailUrl, readyTracks: detail.readyTracks || [] };
        this.searchStatus = 'Pick an available track:';
      } catch (err) {
        this.searchStatus = err && err.message ? err.message : 'Lookup failed.';
      } finally {
        this.searchLoading = false;
        this.renderUi();
      }
    },

    async loadCcOpenSubsForItem(item, season, episode) {
      const pref = overlayState.settings.searchLang || 'en';
      this.searchLoading = true;
      const epTag = item.mediaType === 'series' ? ` S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : '';
      this.searchStatus = `Fetching OpenSubtitles for ${item.title}${epTag}...`;
      this.renderUi();
      try {
        const res = await fetchOpenSubtitlesV3(item.mediaType, item.id, season, episode, pref);
        if (!res.readyTracks.length) {
          this.searchFallback = null;
          this.searchStatus = `No OpenSubtitles found for ${item.title}${epTag}.`;
          return;
        }
        this.searchFallback = { provider: 'opensubs', title: `${item.title}${epTag}`, readyTracks: res.readyTracks };
        if (shouldAutoSelectBestSub(this.settings) && res.picked) {
          const downloaded = await downloadSubtitleCatTrack(res.picked);
          this.applyDownloadedCc(downloaded, true);
          this.searchStatus = `Loaded ${res.picked.label} (${res.readyTracks.length} tracks — tap another if out of sync)`;
          return;
        }
        this.searchStatus = `Pick a track (${res.readyTracks.length} found):`;
      } catch (err) {
        this.searchStatus = err && err.message ? err.message : 'OpenSubtitles lookup failed.';
      } finally {
        this.searchLoading = false;
        this.renderUi();
      }
    },

    async loadCcSearchTrack(track) {
      this.searchLoading = true;
      this.searchStatus = `Downloading ${track.label}...`;
      this.renderUi();
      try {
        const downloaded = await downloadSubtitleCatTrack(track);
        const keepOpen = track.provider === 'opensubs';
        this.applyDownloadedCc(downloaded, keepOpen);
        if (keepOpen) {
          this.searchStatus = `Loaded ${track.label} — tap another if out of sync`;
          this.renderUi();
        }
      } catch (err) {
        this.searchStatus = err && err.message ? err.message : 'Download failed.';
        this.searchLoading = false;
        this.renderUi();
      }
    },

    applyDownloadedCc(downloaded, keepSearchOpen = false) {
      this.ytSelectedKey = '';
      this.ytDomMirrorActive = false;
      this.searchLoading = false;
      if (!keepSearchOpen) {
        this.searchOpen = false;
        this.ccOpen = false;
      }
      if (IS_TOP) {
        topController.loadSubtitleText(downloaded.fileName, downloaded.text, false, true);
        if (this.active && !overlayState.active && downloaded && Array.isArray(downloaded.cues) && downloaded.cues.length) {
          startOverlaySession(downloaded.cues, overlayState.settings);
          renderOverlayTick();
        }
      } else {
        startOverlaySession(downloaded.cues, overlayState.settings);
        postToTop({ type: 'frame:subtitle-loaded', frameId: FRAME_ID, fileName: downloaded.fileName, text: downloaded.text });
        postToTop({ type: 'frame:sync-state', frameId: FRAME_ID, active: true, ok: true });
      }
      this.showToast(`CC: ${downloaded.cues.length} cues`);
      this.renderUi();
    },

    bindStageEvents() {
      const u = this.ui;
      const v = this.video;
      const doc = u.doc;

      const addListen = (target, ev, fn, opts) => {
        if (!target || typeof target.addEventListener !== 'function') return;
        target.addEventListener(ev, fn, opts);
        this.cleanupList.push(() => {
          try { target.removeEventListener(ev, fn, opts); } catch (_) { /* ignore */ }
        });
      };

      addListen(u.exitBtn, 'click', (e) => { e.stopPropagation(); this.exit(); });
      addListen(u.resBtn, 'click', (e) => { e.stopPropagation(); this.togglePanelTab('quality'); });
      addListen(u.statsBtn, 'click', (e) => { e.stopPropagation(); this.togglePanelTab('stats'); });
      if (u.dlBtn) addListen(u.dlBtn, 'click', (e) => { e.stopPropagation(); this.togglePanelTab('download'); });
      if (u.dlPrimaryBtn) {
        addListen(u.dlPrimaryBtn, 'click', async (e) => {
          e.stopPropagation();
          const info = this.currentDownloadInfo || resolveDownloadInfo(doc, v);
          if (info.kind === 'youtube') {
            openYouTubeDownloader(info.videoId, 'evdfrance');
            u.dlStatusText.textContent = 'Opened evdfrance.fr downloader';
            this.showToast('Opening download…');
          } else if (info.kind === 'direct') {
            triggerDirectVideoDownload(info.url, info.fileName, (msg) => {
              if (this.ui && this.ui.dlStatusText) this.ui.dlStatusText.textContent = msg;
              this.showToast(msg);
            });
          } else if (info.kind === 'hls') {
            if (this.hlsDlActive) return;
            this.hlsDlActive = true;
            this.hlsDlCancelled = false;
            u.dlProgBar.hidden = false;
            u.dlCancelBtn.hidden = false;
            u.dlPrimaryBtn.disabled = true;
            try {
              await downloadHlsStream(info.url, info.fileName, {
                isCancelled: () => Boolean(this.hlsDlCancelled),
                onProgress: (p) => {
                  if (!this.ui) return;
                  this.ui.dlProgFill.style.width = `${p.pct || 0}%`;
                  this.ui.dlStatusText.textContent = p.text || '';
                },
              });
              if (this.ui) this.ui.dlStatusText.textContent = 'Saved .ts file!';
              this.showToast('HLS download complete');
            } catch (err) {
              const msg = err && err.message ? err.message : 'HLS download failed';
              if (this.ui) this.ui.dlStatusText.textContent = msg;
              this.showToast(msg);
            } finally {
              this.hlsDlActive = false;
              this.hlsDlCancelled = false;
              if (this.ui) {
                this.ui.dlProgBar.hidden = true;
                this.ui.dlCancelBtn.hidden = true;
                this.ui.dlPrimaryBtn.disabled = false;
              }
            }
          }
        });
      }
      if (u.dlAltBtn) {
        addListen(u.dlAltBtn, 'click', (e) => {
          e.stopPropagation();
          const info = this.currentDownloadInfo || resolveDownloadInfo(doc, v);
          if (info.kind === 'youtube') {
            openYouTubeDownloader(info.videoId, 'cobalt');
            u.dlStatusText.textContent = 'Copied URL & opened Cobalt';
            this.showToast('URL copied · Opening Cobalt');
          } else if (info.kind === 'hls' && info.url) {
            try { window.open(info.url, '_blank', 'noopener'); } catch (_) { /* ignore */ }
          }
        });
      }
      if (u.dlCancelBtn) {
        addListen(u.dlCancelBtn, 'click', (e) => {
          e.stopPropagation();
          this.hlsDlCancelled = true;
          u.dlStatusText.textContent = 'Cancelling...';
        });
      }
      if (u.dlCopyUrlBtn) {
        addListen(u.dlCopyUrlBtn, 'click', (e) => {
          e.stopPropagation();
          const info = this.currentDownloadInfo || resolveDownloadInfo(doc, v);
          if (copyTextToClipboard(info.url)) {
            u.dlStatusText.textContent = 'Stream URL copied';
            this.showToast('Copied stream URL');
          }
        });
      }
      if (u.dlCopyCmdBtn) {
        addListen(u.dlCopyCmdBtn, 'click', (e) => {
          e.stopPropagation();
          const info = this.currentDownloadInfo || resolveDownloadInfo(doc, v);
          if (info.ytDlpCmd && copyTextToClipboard(info.ytDlpCmd)) {
            u.dlStatusText.textContent = 'yt-dlp command copied';
            this.showToast('Copied yt-dlp cmd');
          }
        });
      }
      if (u.dlSrtBtn) {
        addListen(u.dlSrtBtn, 'click', (e) => {
          e.stopPropagation();
          const ok = exportCurrentSubtitlesAsSrt();
          u.dlStatusText.textContent = ok ? 'Saved synced .srt!' : 'No loaded subtitles to export';
          this.showToast(ok ? 'Downloaded .srt' : 'No subtitles loaded');
        });
      }
      if (u.historyBtn) addListen(u.historyBtn, 'click', (e) => { e.stopPropagation(); this.togglePanelTab('history'); });
      if (u.fsHistInput) {
        addListen(u.fsHistInput, 'input', () => this.syncHistoryUi(true));
        addListen(u.fsHistInput, 'keydown', (e) => e.stopPropagation());
      }
      if (u.fsHistSyncBtn) {
        addListen(u.fsHistSyncBtn, 'click', async (e) => {
          e.stopPropagation();
          const cfg = loadSyncConfig();
          if (cfg.provider === 'none') {
            this.showToast('Setup Gist sync in Sub Stream Sync drawer');
            return;
          }
          u.fsHistSyncBtn.textContent = '...';
          const res = await runCloudSyncNow({ reason: 'fs-manual' });
          if (this.ui && this.ui.fsHistSyncBtn) this.ui.fsHistSyncBtn.textContent = 'Sync Now';
          this.syncHistoryUi(true);
          this.showToast(res && res.ok ? `Synced (${res.count})` : ((res && res.error) || 'Sync error'));
        });
      }
      addListen(u.statsCopyBtn, 'click', (e) => {
        e.stopPropagation();
        const stats = collectVideoStats(doc, v);
        if (copyTextToClipboard(stats.sourceValue)) {
          u.statsCopyBtn.textContent = 'Copied';
          this.showToast(`Copied ${stats.sourceLabel}`);
          setTimeout(() => {
            if (this.ui && this.ui.statsCopyBtn) this.ui.statsCopyBtn.textContent = 'Copy';
          }, 1400);
        }
      });
      addListen(u.speedBtn, 'click', (e) => { e.stopPropagation(); this.togglePanelTab('speed'); });
      for (const btn of u.stSpeedList.querySelectorAll('[data-rate]')) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          this.setSpeed(Number(btn.dataset.rate) || 1);
          this.ccOpen = false;
          this.renderUi();
        });
      }
      for (const btn of u.stTabButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          this.settingsTab = btn.dataset.settingsTab || 'captions';
          this.renderUi();
        });
      }
      addListen(u.ccVisBtn, 'click', (e) => {
        e.stopPropagation();
        this.subsHidden = !this.subsHidden;
        if (this.subsHidden) this.renderSubtitle('', 'auto');
        else if (overlayState.active) renderOverlayTick();
        this.showToast(this.subsHidden ? 'Subtitles Hidden' : 'Subtitles Visible');
        this.renderUi();
      });
      addListen(u.ccDelayResetBtn, 'click', (e) => {
        e.stopPropagation();
        this.updateSubSettings({ delayMs: 0 });
      });
      // Blur dock buttons after click so Spacebar never re-triggers a focused button
      [u.playBtn, u.backBtn, u.fwdBtn, u.cuePrevBtnDock, u.cueNextBtnDock, u.muteBtn, u.ccBtn, u.speedBtn, u.resBtn, u.statsBtn, u.historyBtn, u.settingsBtn, u.fsBtn].forEach((btn) => {
        if (btn) addListen(btn, 'click', () => { if (typeof btn.blur === 'function') btn.blur(); });
      });
      addListen(u.lockBtn, 'click', (e) => {
        e.stopPropagation();
        this.locked = true;
        this.ccOpen = false;
        this.showHud(true);
        this.renderUi();
        setTimeout(() => { if (this.active && this.locked) this.showHud(false); }, 1800);
      });
      addListen(u.unlockBtn, 'click', (e) => {
        e.stopPropagation();
        this.locked = false;
        this.showHud(true);
        this.renderUi();
      });
      addListen(u.resumeBtn, 'click', (e) => {
        e.stopPropagation();
        const t = Number(this.resumeOfferTime) || 0;
        this.resumeOfferTime = 0;
        if (this.resumeTimer) { clearTimeout(this.resumeTimer); this.resumeTimer = null; }
        if (t > 0 && v) {
          try { v.currentTime = t; } catch (_) { /* ignore */ }
          this.showToast(`Resumed ${formatClockTime(t)}`);
        }
        this.renderUi();
      });
      addListen(u.cuePrevBtn, 'click', (e) => { e.stopPropagation(); this.jumpToRelativeCue(-1); });
      addListen(u.cueNextBtn, 'click', (e) => { e.stopPropagation(); this.jumpToRelativeCue(1); });
      addListen(u.cuePrevBtnDock, 'click', (e) => { e.stopPropagation(); this.jumpToRelativeCue(-1); });
      addListen(u.cueNextBtnDock, 'click', (e) => { e.stopPropagation(); this.jumpToRelativeCue(1); });
      addListen(u.ccBtn, 'click', (e) => { e.stopPropagation(); this.togglePanelTab('subs'); });
      addListen(u.settingsBtn, 'click', (e) => { e.stopPropagation(); this.togglePanelTab('settings'); });
      addListen(u.panelCloseBtn, 'click', (e) => {
        e.stopPropagation();
        this.ccOpen = false;
        this.renderUi();
        this.scheduleHudHide();
      });
      addListen(u.playBtn, 'click', (e) => { e.stopPropagation(); this.togglePlay(); });
      addListen(u.backBtn, 'click', (e) => {
        e.stopPropagation();
        this.seekBy(-getSeekStepS(this.settings));
      });
      addListen(u.fwdBtn, 'click', (e) => {
        e.stopPropagation();
        this.seekBy(getSeekStepS(this.settings));
      });
      addListen(u.muteBtn, 'click', (e) => { e.stopPropagation(); this.toggleMute(); });
      addListen(u.volRange, 'input', () => {
        v.muted = false;
        v.volume = clamp(u.volRange.value, 0, 1, 1);
        this.renderUi();
      });
      for (const btn of (u.stOrientButtons || [])) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          const want = SCREEN_ORIENTATIONS.has(btn.dataset.orient) ? btn.dataset.orient : 'landscape';
          this.updateSubSettings({ preferredOrientation: want });
          this.lockScreenOrientation(want);
          this.showHud(true);
          this.renderUi();
        });
      }
      if (u.zoomChipBtn) {
        addListen(u.zoomChipBtn, 'click', (e) => {
          e.stopPropagation();
          this.setVideoZoom(DEFAULT_ZOOM, 0, 0);
          this.showHud(true);
        });
      }
      if (u.stZoomDown) {
        addListen(u.stZoomDown, 'click', (e) => {
          e.stopPropagation();
          this.setVideoZoom((Number(this.videoZoom) || 1) - 0.15);
          this.showHud(true);
        });
      }
      if (u.stZoomUp) {
        addListen(u.stZoomUp, 'click', (e) => {
          e.stopPropagation();
          this.setVideoZoom((Number(this.videoZoom) || 1) + 0.15);
          this.showHud(true);
        });
      }
      if (u.stZoomReset) {
        addListen(u.stZoomReset, 'click', (e) => {
          e.stopPropagation();
          this.setVideoZoom(DEFAULT_ZOOM, 0, 0);
          this.showHud(true);
        });
      }
      addListen(u.fsBtn, 'click', (e) => { e.stopPropagation(); this.toggleFullscreen(); });

      // CC Popover actions
      for (const b of u.ccDelayButtons) {
        addListen(b, 'click', (e) => {
          e.stopPropagation();
          const d = Number(b.dataset.delta) || 0;
          const next = d === 0 ? 0 : Math.round(clamp(overlayState.settings.delayMs + d, MIN_DELAY_MS, MAX_DELAY_MS, 0));
          this.updateSubSettings({ delayMs: next });
        });
      }
      addListen(u.ccSizeDown, 'click', (e) => {
        e.stopPropagation();
        this.updateSubSettings({ fontSize: clamp(overlayState.settings.fontSize - 2, MIN_FONT_SIZE, MAX_FONT_SIZE, 24) });
      });
      addListen(u.ccSizeUp, 'click', (e) => {
        e.stopPropagation();
        this.updateSubSettings({ fontSize: clamp(overlayState.settings.fontSize + 2, MIN_FONT_SIZE, MAX_FONT_SIZE, 24) });
      });
      addListen(u.stSizeRange, 'input', () => {
        this.updateSubSettings({ fontSize: clamp(Number(u.stSizeRange.value), MIN_FONT_SIZE, MAX_FONT_SIZE, 24) });
      });
      for (const btn of u.stColorButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          this.updateSubSettings({ textColor: btn.dataset.color });
        });
      }
      for (const btn of u.stPosButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          this.updateSubSettings({ position: btn.dataset.pos });
        });
      }
      for (const btn of u.stBackdropButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          this.updateSubSettings({ backdrop: btn.dataset.backdrop });
        });
      }
      for (const btn of u.stFitButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          const fit = btn.dataset.fit;
          if (!PLAYER_FITS.has(fit)) return;
          this.updateSubSettings({ playerFit: fit });
          this.applyVideoFit();
          this.showToast(`Fit: ${fit.toUpperCase()}`);
        });
      }
      for (const btn of u.stSpeedButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          const rate = clamp(Number(btn.dataset.rate), 0.5, 2.0, 1);
          this.updateSubSettings({ playerSpeed: rate });
          try { if (this.video) this.video.playbackRate = rate; } catch (_) { /* ignore */ }
          this.showToast(`${rate}×`);
        });
      }
      for (const btn of u.stBoostButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          const boost = Number(btn.dataset.boost) || 1;
          if (!VOLUME_BOOSTS.has(boost)) return;
          const ok = this.applyVolumeBoost(boost, false);
          if (ok || boost === 1) {
            this.updateSubSettings({ volumeBoost: boost });
            this.showToast(`Boost ${Math.round(boost * 100)}%`);
          }
        });
      }
      for (const btn of u.stGestureButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          this.updateSubSettings({ gesturesEnabled: btn.dataset.gestures === 'on' });
        });
      }
      for (const btn of u.stAutoFsButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          this.updateSubSettings({ autoTakeoverFullscreen: btn.dataset.takeover === 'on' });
        });
      }
      for (const btn of u.stAutoLoadSubButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          const enabled = btn.dataset.autoLoad === 'on';
          this.updateSubSettings({ autoLoadSub: enabled });
          if (enabled && isYouTubeHost() && !overlayState.active) {
            this.refreshYouTubeCaptions(true);
          } else if (enabled && !isYouTubeHost() && !overlayState.active) {
            this.autoLoadNativeTextTrack();
          }
        });
      }
      for (const btn of u.stAutoBestSubButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          this.updateSubSettings({ autoSelectBestSub: btn.dataset.autoBest === 'on' });
          this.showToast(btn.dataset.autoBest === 'on' ? 'Auto Best Sub On' : 'Auto Best Sub Off');
        });
      }
      for (const btn of u.stSeekStepButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          const step = Math.round(Number(btn.dataset.seekStep) || 10);
          if (!SEEK_STEPS.has(step)) return;
          this.updateSubSettings({ seekStepS: step });
          this.showToast(`Seek ±${step}s`);
        });
      }
      for (const btn of u.stPillModeButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          const mode = btn.dataset.pillMode;
          if (!PILL_MODES.has(mode)) return;
          this.updateSubSettings({ pillMode: mode, pillHidden: mode === 'hidden' });
        });
      }
      for (const btn of u.ccSearchSourceButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          const src = btn.dataset.searchSource;
          if (!SEARCH_SOURCES.has(src)) return;
          this.updateSubSettings({ searchSource: src });
          if (this.searchQuery) this.runCcSearch();
        });
      }
      for (const btn of u.ccSearchLangButtons) {
        addListen(btn, 'click', (e) => {
          e.stopPropagation();
          this.updateSubSettings({ searchLang: btn.dataset.searchLang });
        });
      }
      addListen(u.ccSeriesLoadBtn, 'click', (e) => {
        e.stopPropagation();
        if (!this.searchPendingSeries) return;
        const s = Math.max(1, Number(u.ccSeriesSeasonInput.value) || 1);
        const ep = Math.max(1, Number(u.ccSeriesEpInput.value) || 1);
        this.searchPendingSeries.season = s;
        this.searchPendingSeries.episode = ep;
        this.loadCcOpenSubsForItem(this.searchPendingSeries, s, ep);
      });
      addListen(u.ccFileBtn, 'click', (e) => {
        e.stopPropagation();
        const picker = createLightDomFilePicker(async (file) => {
          try {
            const buffer = await file.arrayBuffer();
            const text = decodeSubtitleBuffer(buffer);
            const cues = parseSubtitleContent(file.name, text);
            if (!cues.length) return;
            this.applyDownloadedCc({ fileName: file.name, text, cues });
          } catch (_) { /* ignore */ }
        });
        if (picker) picker.click();
      });
      addListen(u.ccSearchToggleBtn, 'click', (e) => {
        e.stopPropagation();
        this.searchOpen = !this.searchOpen;
        if (this.searchOpen && !this.searchQuery) {
          this.searchQuery = this.getTitleLabel();
          u.ccSearchInput.value = this.searchQuery;
          this.runCcSearch();
        }
        this.renderUi();
      });
      addListen(u.ccSearchGo, 'click', (e) => { e.stopPropagation(); this.runCcSearch(); });
      addListen(u.ccSearchInput, 'keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          this.runCcSearch();
        }
      });
      addListen(u.ccClearBtn, 'click', (e) => {
        e.stopPropagation();
        this.ytSelectedKey = '';
        this.ytDomMirrorActive = false;
        if (isYouTubeHost()) {
          try {
            const yt = getYouTubePlayer(doc);
            if (yt && typeof yt.setOption === 'function') yt.setOption('captions', 'track', {});
          } catch (_) { /* ignore */ }
        }
        if (IS_TOP) topController.clearLoadedSubtitle();
        else {
          stopOverlaySession();
          postToTop({ type: 'frame:subtitle-cleared', frameId: FRAME_ID });
        }
        this.renderSubtitle('', 'auto');
        this.renderUi();
      });

      // Seekbar pointer scrubbing (rotation-aware for CSS force-landscape / force-portrait)
      const resolveSeekRatio = (clientX, clientY) => {
        const rect = u.seekWrap.getBoundingClientRect();
        if (!rect) return 0;
        const forceLand = Boolean(u.shell && u.shell.classList.contains('force-landscape'));
        const forcePort = Boolean(u.shell && u.shell.classList.contains('force-portrait'));
        if (forceLand && rect.height > 0) {
          return clamp((clientY - rect.top) / rect.height, 0, 1, 0);
        }
        if (forcePort && rect.height > 0) {
          return clamp((rect.bottom - clientY) / rect.height, 0, 1, 0);
        }
        if (rect.width <= 0) return 0;
        return clamp((clientX - rect.left) / rect.width, 0, 1, 0);
      };
      this.resolveSeekRatio = resolveSeekRatio;

      const updateSeekTip = (clientX, clientY) => {
        if (!u.seekTip) return;
        const dur = Number(v.duration);
        if (!Number.isFinite(dur) || dur <= 0) {
          u.seekTip.hidden = true;
          return;
        }
        const ratio = resolveSeekRatio(clientX, clientY);
        u.seekTip.textContent = formatClockTime(ratio * dur);
        u.seekTip.style.left = (ratio * 100).toFixed(2) + '%';
        u.seekTip.hidden = false;
      };
      const seekToPointer = (clientX, clientY) => {
        const dur = Number(v.duration);
        if (!Number.isFinite(dur) || dur <= 0) return;
        const ratio = resolveSeekRatio(clientX, clientY);
        try { v.currentTime = ratio * dur; } catch (_) { /* ignore */ }
        this.renderProgress();
        if (overlayState.active) renderOverlayTick();
      };
      addListen(u.seekWrap, 'pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        e.stopPropagation();
        this.seeking = true;
        if (this.hudTimer) { clearTimeout(this.hudTimer); this.hudTimer = null; }
        try { u.seekWrap.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        seekToPointer(e.clientX, e.clientY);
        updateSeekTip(e.clientX, e.clientY);
      });
      addListen(u.seekWrap, 'pointermove', (e) => {
        updateSeekTip(e.clientX, e.clientY);
        if (!this.seeking) return;
        seekToPointer(e.clientX, e.clientY);
      });
      addListen(u.seekWrap, 'pointerleave', () => {
        if (!this.seeking && u.seekTip) u.seekTip.hidden = true;
      });
      const finishSeek = (e) => {
        if (u.seekTip) u.seekTip.hidden = true;
        if (!this.seeking) return;
        try { if (e && e.pointerId != null) u.seekWrap.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        this.seeking = false;
        this.scheduleHudHide();
      };
      addListen(u.seekWrap, 'pointerup', finishSeek);
      addListen(u.seekWrap, 'pointercancel', finishSeek);

      // Gesture surface:
      // - 2-finger pinch = Zoom (0.75x - 3.00x) + pan
      // - 1-finger: tap HUD, double-tap ±seek, hold 2x, L=Bright, R=Vol, H=Throttled Scrub
      const activePointers = new Map();
      let gMode = '';
      let gStartX = 0;
      let gStartY = 0;
      let gStartVal = 0;
      let gPointerId = null;
      let scrubTargetS = 0;
      let lastScrubCommitAt = 0;
      let lastScrubCommitS = 0;
      let pinchStartDist = 0;
      let pinchStartZoom = DEFAULT_ZOOM;
      let pinchStartMidX = 0;
      let pinchStartMidY = 0;
      let pinchStartPanX = 0;
      let pinchStartPanY = 0;
      let lastTapAt = 0;
      let lastTapSide = '';
      let tapTimer = null;
      let hold2xTimer = null;
      let holdPrevRate = 1;

      const cancelHold2x = (restoreRate) => {
        if (hold2xTimer) {
          clearTimeout(hold2xTimer);
          hold2xTimer = null;
        }
        if (restoreRate) {
          try { v.playbackRate = holdPrevRate || Number(this.settings.playerSpeed) || 1; } catch (_) { /* ignore */ }
          this.hideToast();
        }
      };

      const projectDeltaForShell = (rawDx, rawDy) => {
        const forceLand = Boolean(u.shell && u.shell.classList.contains('force-landscape'));
        const forcePort = Boolean(u.shell && u.shell.classList.contains('force-portrait'));
        return {
          forceLand,
          forcePort,
          dx: forceLand ? rawDy : (forcePort ? -rawDy : rawDx),
          dy: forceLand ? -rawDx : (forcePort ? rawDx : rawDy),
        };
      };

      const beginPinchGesture = () => {
        const pts = Array.from(activePointers.values());
        if (pts.length < 2) return;
        cancelHold2x(gMode === 'hold2x');
        gPointerId = null;
        gMode = 'pinch';
        const p0 = pts[0];
        const p1 = pts[1];
        pinchStartDist = Math.max(12, Math.hypot(p1.x - p0.x, p1.y - p0.y));
        pinchStartZoom = clamp(this.videoZoom, MIN_ZOOM, MAX_ZOOM, DEFAULT_ZOOM);
        pinchStartMidX = (p0.x + p1.x) * 0.5;
        pinchStartMidY = (p0.y + p1.y) * 0.5;
        pinchStartPanX = Number(this.videoPanX) || 0;
        pinchStartPanY = Number(this.videoPanY) || 0;
      };

      addListen(u.gestures, 'pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        try { u.gestures.setPointerCapture(e.pointerId); } catch (_) { /* ignore */ }

        if (activePointers.size >= 2 && !this.locked) {
          beginPinchGesture();
          return;
        }
        if (activePointers.size > 1) return;

        gPointerId = e.pointerId;
        gStartX = e.clientX;
        gStartY = e.clientY;
        gMode = this.locked ? 'locked' : 'pending';
        cancelHold2x(false);
        if (!this.locked && !this.ccOpen && v && !v.paused && !v.ended) {
          hold2xTimer = setTimeout(() => {
            hold2xTimer = null;
            if (!this.active || gMode !== 'pending' || gPointerId === null || activePointers.size !== 1) return;
            gMode = 'hold2x';
            holdPrevRate = Number(v.playbackRate) || Number(this.settings.playerSpeed) || 1;
            try { v.playbackRate = 2; } catch (_) { /* ignore */ }
            this.showToast('2× »', undefined, true);
          }, 380);
        }
      });

      addListen(u.gestures, 'pointermove', (e) => {
        if (activePointers.has(e.pointerId)) {
          activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }

        if (gMode === 'pinch') {
          const pts = Array.from(activePointers.values());
          if (pts.length < 2) return;
          const p0 = pts[0];
          const p1 = pts[1];
          const dist = Math.max(12, Math.hypot(p1.x - p0.x, p1.y - p0.y));
          const midX = (p0.x + p1.x) * 0.5;
          const midY = (p0.y + p1.y) * 0.5;
          const nextZoom = pinchStartZoom * (dist / pinchStartDist);
          const { dx, dy } = projectDeltaForShell(midX - pinchStartMidX, midY - pinchStartMidY);
          this.setVideoZoom(nextZoom, pinchStartPanX + dx, pinchStartPanY + dy, { silent: false });
          return;
        }

        if (gPointerId === null || e.pointerId !== gPointerId || gMode === 'locked' || gMode === 'hold2x' || gMode === 'pinch-end') return;
        const rect = u.gestures.getBoundingClientRect();
        const { forceLand, forcePort, dx, dy } = projectDeltaForShell(e.clientX - gStartX, e.clientY - gStartY);
        const width = Math.max(240, (forceLand || forcePort ? rect.height : rect.width) || window.innerWidth || 360);
        const height = Math.max(200, (forceLand || forcePort ? rect.width : rect.height) || window.innerHeight || 640);
        const isLandscape = width > height;

        if (gMode === 'pending') {
          if (Math.hypot(dx, dy) < 22) return;
          cancelHold2x(false);
          if (Math.abs(dx) > Math.abs(dy) * 1.45) {
            gMode = 'scrub';
            gStartVal = Number(v.currentTime) || 0;
            scrubTargetS = gStartVal;
            lastScrubCommitS = gStartVal;
            lastScrubCommitAt = Date.now();
          } else {
            const isLeft = forceLand
              ? (gStartY - rect.top) < Math.max(1, rect.height) * 0.5
              : (forcePort ? (rect.bottom - gStartY) < Math.max(1, rect.height) * 0.5 : (gStartX - rect.left) < width * 0.5);
            gMode = isLeft ? 'brightness' : 'volume';
            gStartVal = isLeft ? this.brightness : (v.muted ? 0 : clamp(v.volume, 0, 1, 1));
          }
        }

        if (gMode === 'scrub') {
          const dur = Number.isFinite(Number(v.duration)) && Number(v.duration) > 0 ? Number(v.duration) : Infinity;
          const spanS = Math.min(90, Math.max(40, (dur === Infinity ? 90 : dur * (isLandscape ? 0.32 : 0.25))));
          const deltaS = (dx / width) * spanS;
          scrubTargetS = clamp(gStartVal + deltaS, 0, dur, 0);
          const relDelta = Math.round(scrubTargetS - gStartVal);
          const relStr = relDelta === 0 ? '' : ` (${relDelta > 0 ? '+' : ''}${relDelta}s)`;
          this.showToast(`${formatClockTime(scrubTargetS)}${relStr}`);

          // Live preview seekbar fill/thumb without thrashing MSE/HLS keyframes
          if (dur > 0 && Number.isFinite(dur) && u.seekFill && u.seekThumb) {
            const pct = clamp((scrubTargetS / dur) * 100, 0, 100, 0);
            u.seekFill.style.width = pct.toFixed(2) + '%';
            u.seekThumb.style.left = pct.toFixed(2) + '%';
            if (u.timeCur) u.timeCur.textContent = formatClockTime(scrubTargetS);
          }

          const now = Date.now();
          if (now - lastScrubCommitAt >= 180 && Math.abs(scrubTargetS - lastScrubCommitS) >= 1.5) {
            lastScrubCommitAt = now;
            lastScrubCommitS = scrubTargetS;
            try { v.currentTime = scrubTargetS; } catch (_) { /* ignore */ }
            if (overlayState.active) renderOverlayTick();
          }
        } else if (gMode === 'volume') {
          const vertSpan = Math.max(160, height * (isLandscape ? 0.65 : 0.48));
          const nextVol = clamp(gStartVal + (-dy / vertSpan), 0, 1, 1);
          v.muted = nextVol <= 0.01;
          v.volume = nextVol;
          this.showToast(`Vol ${Math.round(nextVol * 100)}%`, nextVol * 100);
          this.renderUi();
        } else if (gMode === 'brightness') {
          const vertSpan = Math.max(160, height * (isLandscape ? 0.65 : 0.48));
          const nextBr = clamp(gStartVal + (-dy / vertSpan) * 1.1, 0.2, 1.5, 1.0);
          this.brightness = nextBr;
          const prev = String(v.style.filter || '').replace(/brightness\([^)]*\)/gi, '').trim();
          v.style.filter = Math.abs(nextBr - 1.0) < 0.01 ? prev : (prev ? prev + ' ' : '') + `brightness(${nextBr.toFixed(2)})`;
          this.showToast(`Bright ${Math.round(nextBr * 100)}%`, ((nextBr - 0.2) / 1.3) * 100);
        }
      });

      const finishGesture = (e) => {
        if (e && e.pointerId != null) {
          activePointers.delete(e.pointerId);
          try { u.gestures.releasePointerCapture(e.pointerId); } catch (_) { /* ignore */ }
        }
        if (gMode === 'pinch') {
          if (activePointers.size < 2) {
            gMode = activePointers.size === 1 ? 'pinch-end' : '';
            gPointerId = null;
          }
          return;
        }
        if (gMode === 'pinch-end') {
          if (activePointers.size === 0) gMode = '';
          return;
        }
        if (gPointerId === null || (e && e.pointerId != null && e.pointerId !== gPointerId)) return;
        const finished = gMode;
        const isCancel = e && e.type === 'pointercancel';
        gPointerId = null;
        gMode = '';
        if (finished === 'hold2x') {
          cancelHold2x(true);
          return;
        }
        cancelHold2x(false);
        if (finished === 'scrub') {
          if (!isCancel) {
            try { v.currentTime = scrubTargetS; } catch (_) { /* ignore */ }
          }
          this.renderProgress();
          if (overlayState.active) renderOverlayTick();
          return;
        }
        if (finished === 'locked') {
          this.showHud(!this.hudVisible);
          return;
        }
        if (finished !== 'pending' || isCancel) return;

        // Mouse click toggles play/pause (double-click toggles fullscreen/exit)
        if (e.pointerType === 'mouse') {
          if (this.ccOpen) {
            this.ccOpen = false;
            this.renderUi();
            return;
          }
          const now = Date.now();
          if (lastTapSide === 'mouse' && (now - lastTapAt) < 280) {
            if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
            lastTapAt = 0;
            lastTapSide = '';
            this.toggleFullscreen();
            return;
          }
          lastTapAt = now;
          lastTapSide = 'mouse';
          if (tapTimer) clearTimeout(tapTimer);
          tapTimer = setTimeout(() => {
            tapTimer = null;
            if (this.active) this.togglePlay();
          }, 220);
          return;
        }

        // Touch tap: single tap toggles HUD, double-tap left/right seeks ±10s
        const rect = u.gestures.getBoundingClientRect();
        const forceLand = Boolean(u.shell && u.shell.classList.contains('force-landscape'));
        const forcePort = Boolean(u.shell && u.shell.classList.contains('force-portrait'));
        const ratio = forceLand
          ? (e.clientY - rect.top) / Math.max(1, rect.height || 360)
          : (forcePort
            ? (rect.bottom - e.clientY) / Math.max(1, rect.height || 360)
            : (e.clientX - rect.left) / Math.max(1, rect.width || 360));
        const side = ratio < 0.35 ? 'left' : (ratio > 0.65 ? 'right' : 'center');
        const now = Date.now();

        if (side !== 'center' && lastTapSide === side && (now - lastTapAt) < 300) {
          if (tapTimer) { clearTimeout(tapTimer); tapTimer = null; }
          lastTapAt = now;
          const step = getSeekStepS(this.settings);
          this.seekBy(side === 'left' ? -step : step);
          return;
        }
        lastTapAt = now;
        lastTapSide = side;
        if (tapTimer) clearTimeout(tapTimer);
        tapTimer = setTimeout(() => {
          tapTimer = null;
          if (!this.active) return;
          if (this.ccOpen) {
            this.ccOpen = false;
            this.renderUi();
          } else {
            this.showHud(!this.hudVisible);
          }
        }, 220);
      };
      addListen(u.gestures, 'pointerup', finishGesture);
      addListen(u.gestures, 'pointercancel', finishGesture);

      // Video sync events
      const onVideoEvent = () => {
        if (!this.active) return;
        this.renderUi();
        if (overlayState.active) renderOverlayTick();
      };
      ['play', 'pause', 'ended', 'ratechange', 'volumechange', 'seeked', 'resize', 'loadedmetadata'].forEach((ev) => addListen(v, ev, onVideoEvent));
      addListen(v, 'timeupdate', () => {
        if (this.active) this.renderProgress();
      });

      if (isYouTubeHost()) {
        addListen(window, 'yt-navigate-finish', () => {
          setTimeout(() => this.handleYouTubeVideoChange(), 200);
        });
      }

      // Keep forced portrait/landscape layout + adaptive sub size in sync on rotate/resize.
      const onViewportOrient = () => {
        if (!this.active) return;
        this.applyOrientationLayout(this.screenOrientation || 'landscape');
        this.renderUi();
      };
      addListen(window, 'resize', onViewportOrient);
      if (typeof ResizeObserver === 'function' && u.shell) {
        let lastPortrait = this.isPortraitUi();
        const ro = new ResizeObserver(() => {
          if (!this.active || !this.ui) return;
          const nowPortrait = this.isPortraitUi();
          if (nowPortrait === lastPortrait) return;
          lastPortrait = nowPortrait;
          this.applyOrientationLayout(this.screenOrientation || 'landscape');
          this.renderUi();
        });
        try { ro.observe(u.shell); } catch (_) { /* ignore */ }
        this.cleanupList.push(() => { try { ro.disconnect(); } catch (_) { /* ignore */ } });
      }
      addListen(window, 'orientationchange', onViewportOrient);
      if (window.screen && window.screen.orientation && typeof window.screen.orientation.addEventListener === 'function') {
        addListen(window.screen.orientation, 'change', onViewportOrient);
      }

      // Desktop keyboard shortcuts while Unified Player is active (window capture on
      // keydown + keypress + keyup so YouTube's movie_player & focused buttons never
      // re-pause Spacebar or double-execute shortcuts behind our player).
      const claimedKeys = new Map();
      const keyToken = (e) => String((e && (e.code || e.key)) || '').toLowerCase();
      const claimKey = (e, suppressFollowup = true) => {
        if (typeof e.preventDefault === 'function') e.preventDefault();
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        if (suppressFollowup) {
          claimedKeys.set(keyToken(e), Date.now() + 1200);
          if (e.key) claimedKeys.set(String(e.key).toLowerCase(), Date.now() + 1200);
        }
      };
      this._handleActiveKeyDown = (e) => {
        if (!this.active) return;
        if (this.shadow && isEditableNode(this.shadow.activeElement)) {
          // Let typing work inside our own search/season inputs, while blocking site shortcuts behind us.
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          return;
        }
        if (isEditableEventTarget(e)) return;
        const k = String(e.key || '');
        const kl = k.toLowerCase();
        // Ctrl+L toggles control Lock / Unlock (override browser address-bar focus while player is active).
        if (e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && kl === 'l') {
          claimKey(e);
          if (e.repeat) return;
          if (this.locked) {
            this.locked = false;
            this.showHud(true);
            this.renderUi();
            this.showToast('Unlocked');
          } else {
            this.locked = true;
            this.ccOpen = false;
            this.showHud(true);
            this.renderUi();
            this.showToast('Locked');
            setTimeout(() => { if (this.active && this.locked) this.showHud(false); }, 1800);
          }
          return;
        }
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        const isSpace = k === ' ' || e.code === 'Space';
        const isToggleKey = isSpace || k === 'Escape' || kl === 'k' || kl === 'm' || kl === 'q' || kl === 'c' || kl === 'd' || kl === 'i' || kl === 'h' || kl === 'g' || kl === 's' || kl === 'r' || kl === 'b' || kl === 'z';
        if (e.repeat && isToggleKey) {
          claimKey(e, true);
          return;
        }

        if (k === 'Escape') {
          claimKey(e);
          if (this.ccOpen) {
            this.ccOpen = false;
            this.renderUi();
            this.scheduleHudHide();
          } else {
            this.exit();
          }
        } else if (isSpace || kl === 'k') {
          claimKey(e);
          this.togglePlay();
        } else if (k === 'ArrowLeft') {
          claimKey(e);
          this.seekBy(-getSeekStepS(this.settings));
        } else if (k === 'ArrowRight') {
          claimKey(e);
          this.seekBy(getSeekStepS(this.settings));
        } else if (kl === 'j') {
          claimKey(e);
          this.seekBy(-getSeekStepS(this.settings));
        } else if (kl === 'l') {
          claimKey(e);
          this.seekBy(getSeekStepS(this.settings));
        } else if (kl === 'r') {
          claimKey(e);
          this.toggleScreenOrientation();
        } else if (k === 'ArrowUp') {
          claimKey(e);
          v.muted = false;
          v.volume = clamp((Number(v.volume) || 0) + 0.05, 0, 1, 1);
          this.showToast(`Vol ${Math.round(v.volume * 100)}%`, v.volume * 100);
          this.renderUi();
        } else if (k === 'ArrowDown') {
          claimKey(e);
          v.volume = clamp((Number(v.volume) || 0) - 0.05, 0, 1, 0);
          this.showToast(`Vol ${Math.round(v.volume * 100)}%`, v.volume * 100);
          this.renderUi();
        } else if (kl === 'm') {
          claimKey(e);
          this.toggleMute();
        } else if (kl === 'q') {
          claimKey(e);
          this.togglePanelTab('quality');
        } else if (kl === 'c') {
          claimKey(e);
          this.togglePanelTab('subs');
        } else if (kl === 'd') {
          claimKey(e);
          this.togglePanelTab('speed');
        } else if (kl === 'i') {
          claimKey(e);
          this.togglePanelTab('stats');
        } else if (kl === 'h') {
          claimKey(e);
          this.togglePanelTab('history');
        } else if (kl === 'g') {
          claimKey(e);
          this.togglePanelTab('download');
        } else if (kl === 's') {
          claimKey(e);
          this.togglePanelTab('settings');
        } else if (kl === 'b') {
          claimKey(e);
          this.updateSubSettings({ delayMs: 0 });
          this.showToast('Offset 0.0s');
        } else if (k === '=' || k === '+') {
          claimKey(e);
          this.setVideoZoom((Number(this.videoZoom) || 1) + 0.15);
        } else if (k === '-' || k === '_') {
          claimKey(e);
          this.setVideoZoom((Number(this.videoZoom) || 1) - 0.15);
        } else if (kl === 'z') {
          claimKey(e);
          const isZoomed = Math.abs((Number(this.videoZoom) || 1) - 1) > 0.02;
          this.setVideoZoom(isZoomed ? DEFAULT_ZOOM : 1.35, 0, 0);
        } else if (k === '<' || (e.shiftKey && k === ',')) {
          claimKey(e);
          this.stepSpeed(-1);
        } else if (k === '>' || (e.shiftKey && k === '.')) {
          claimKey(e);
          this.stepSpeed(1);
        } else if (!e.shiftKey && (k === ',' || k === '.') && v.paused) {
          claimKey(e);
          const step = k === ',' ? -0.04 : 0.04;
          const maxDur = Number.isFinite(Number(v.duration)) && Number(v.duration) > 0 ? Number(v.duration) : Infinity;
          try { v.currentTime = clamp((Number(v.currentTime) || 0) + step, 0, maxDur, 0); } catch (_) { /* ignore */ }
          this.showToast(k === ',' ? '-1 frame' : '+1 frame');
          this.renderProgress();
          if (overlayState.active) renderOverlayTick();
        } else if (!e.shiftKey && /^[0-9]$/.test(k)) {
          const dur = Number(v.duration);
          if (Number.isFinite(dur) && dur > 0) {
            claimKey(e);
            const pct = Number(k) * 10;
            const targetT = (pct / 100) * dur;
            try { v.currentTime = targetT; } catch (_) { /* ignore */ }
            this.showToast(`${pct}% · ${formatClockTime(targetT)}`);
            this.renderProgress();
            if (overlayState.active) renderOverlayTick();
          }
        } else if (e.shiftKey && kl === 'n' && isYouTubeHost()) {
          claimKey(e);
          const yt = getYouTubePlayer(doc);
          if (yt && typeof yt.nextVideo === 'function') {
            try { yt.nextVideo(); this.showToast('Next Video'); } catch (_) { /* ignore */ }
          }
        } else if (e.shiftKey && kl === 'p' && isYouTubeHost()) {
          claimKey(e);
          const yt = getYouTubePlayer(doc);
          if (yt && typeof yt.previousVideo === 'function') {
            try { yt.previousVideo(); this.showToast('Prev Video'); } catch (_) { /* ignore */ }
          }
        } else if (k === '[') {
          claimKey(e);
          this.updateSubSettings({ delayMs: Math.round(clamp(overlayState.settings.delayMs - 250, MIN_DELAY_MS, MAX_DELAY_MS, 0)) });
        } else if (k === ']') {
          claimKey(e);
          this.updateSubSettings({ delayMs: Math.round(clamp(overlayState.settings.delayMs + 250, MIN_DELAY_MS, MAX_DELAY_MS, 0)) });
        }
      };

      this._handleActiveKeyFollowup = (e) => {
        if (!this.active) return;
        const tok = keyToken(e);
        const kl = String(e.key || '').toLowerCase();
        const now = Date.now();
        const exp = Math.max(claimedKeys.get(tok) || 0, claimedKeys.get(kl) || 0);
        if (exp > now) {
          if (typeof e.preventDefault === 'function') e.preventDefault();
          if (typeof e.stopPropagation === 'function') e.stopPropagation();
          if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
          if (e.type === 'keyup') {
            claimedKeys.delete(tok);
            claimedKeys.delete(kl);
          }
        }
      };
      this.cleanupList.push(() => {
        this._handleActiveKeyDown = null;
        this._handleActiveKeyFollowup = null;
      });
    },

    startTickLoop() {
      if (this.tickLoopId && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.tickLoopId);
      }
      const step = () => {
        if (!this.active) {
          this.tickLoopId = null;
          return;
        }
        this.renderProgress();
        if (overlayState.active) {
          renderOverlayTick();
        } else if (this.ytDomMirrorActive) {
          const ytText = readYouTubeDomCaptionText(this.doc || document);
          this.renderSubtitle(ytText, subtitleDirection(ytText));
        }
        this.tickLoopId = requestAnimationFrame(step);
      };
      if (typeof requestAnimationFrame === 'function') {
        this.tickLoopId = requestAnimationFrame(step);
      }
    },
  };

  window.addEventListener('pagehide', () => {
    if (unifiedPlayer.active) unifiedPlayer.exit({ skipExitFullscreen: true, silent: true });
  });

  // =========================================================================
  // Cross-Origin Iframe Bridge (postMessage + Nested Iframe Relay)
  // =========================================================================
  function postToTop(payload) {
    if (IS_TOP) return;
    try {
      RAW_WINDOW.top.postMessage({ [PROTOCOL_KEY]: true, ...payload }, '*');
    } catch (_) {
      try { window.top.postMessage({ [PROTOCOL_KEY]: true, ...payload }, '*'); } catch (__) { /* ignore */ }
    }
  }

  function postToFrame(targetWindow, payload) {
    if (!targetWindow || typeof targetWindow.postMessage !== 'function') return false;
    try {
      targetWindow.postMessage({ [PROTOCOL_KEY]: true, ...payload }, '*');
      return true;
    } catch (_) {
      return false;
    }
  }

  function pingNestedIframes() {
    const frames = document.querySelectorAll('iframe');
    for (let i = 0; i < frames.length; i += 1) {
      try {
        if (frames[i].contentWindow) {
          postToFrame(frames[i].contentWindow, { type: 'frame:ping' });
        }
      } catch (_) { /* ignore */ }
    }
  }

  // Child iframe worker lifecycle
  let lastReportedVideoState = null;

  function reportChildVideoToTop(force = false) {
    if (IS_TOP) return;
    const info = pickPrimaryVideoInfo();
    const playerHint = hasPlayerContainerHint();
    const hasVideo = Boolean(info);
    const signature = info
      ? `${info.priority}:${Math.round(info.area)}:${info.playing ? 1 : 0}:${Math.round(info.duration)}`
      : (playerHint ? 'player-hint' : 'none');
    if (!force && signature === lastReportedVideoState && signature === 'none') return;
    lastReportedVideoState = signature;

    postToTop({
      type: 'frame:video-report',
      frameId: FRAME_ID,
      hasVideo,
      playerHint,
      priority: info ? info.priority : 0,
      area: info ? info.area : 0,
      playing: info ? info.playing : false,
      currentTime: info ? info.currentTime : 0,
      duration: info ? info.duration : 0,
      origin: (function () { try { return location.origin; } catch (_) { return ''; } })(),
    });
  }

  function initChildFrameWorker() {
    window.addEventListener('message', (event) => {
      const data = event && event.data;
      if (!data || !data[PROTOCOL_KEY]) return;
      if (data.type === 'frame:ping') {
        reportChildVideoToTop(true);
        pingNestedIframes();
        return;
      }
      if (data.frameId && data.frameId !== FRAME_ID) return;

      switch (data.type) {
        case 'frame:page-meta': {
          if (typeof data.queryHint === 'string' && data.queryHint.trim()) {
            overlayState.pageQueryHint = data.queryHint.trim();
          }
          if (typeof data.topUrl === 'string' && data.topUrl.trim()) {
            overlayState.topPageUrl = normalizeHistoryUrl(data.topUrl) || data.topUrl.trim();
          }
          if (typeof data.topTitle === 'string' && data.topTitle.trim()) {
            overlayState.topPageTitle = data.topTitle.trim();
          }
          if (data.searchLang && SEARCH_LANGS.has(data.searchLang)) {
            overlayState.settings = sanitizeSettings({ ...overlayState.settings, searchLang: data.searchLang });
          }
          const pendingInfo = pickPrimaryVideoInfo();
          if (pendingInfo && pendingInfo.video) {
            applyPendingResumeToVideo(pendingInfo.video);
          }
          break;
        }
        case 'frame:open-download': {
          const info = pickPrimaryVideoInfo();
          if (unifiedPlayer.active) {
            unifiedPlayer.panelTab = 'download';
            unifiedPlayer.ccOpen = true;
            unifiedPlayer.syncDownloadUi();
            unifiedPlayer.showHud(true);
            unifiedPlayer.renderUi();
          } else if (info && info.video) {
            const dl = resolveDownloadInfo(document, info.video);
            if (dl.kind === 'direct') triggerDirectVideoDownload(dl.url, dl.fileName);
            else if (dl.kind === 'hls') {
              copyTextToClipboard(dl.url);
              unifiedPlayer.enter(info.video, { requestFs: false, settings: overlayState.settings });
              unifiedPlayer.panelTab = 'download';
              unifiedPlayer.ccOpen = true;
              unifiedPlayer.syncDownloadUi();
              unifiedPlayer.renderUi();
            }
          }
          break;
        }
        case 'frame:seek-to': {
          const info = pickPrimaryVideoInfo();
          const vid = (unifiedPlayer.active && unifiedPlayer.video) || (info && info.video);
          if (vid && Number.isFinite(Number(data.time))) {
            trySeekVideoElement(vid, Number(data.time));
            if (unifiedPlayer.active) unifiedPlayer.showToast(`Resumed ${formatClockTime(Number(data.time))}`);
          }
          break;
        }
        case 'imported:start': {
          const res = startOverlaySession(data.cues || [], data.settings || {});
          postToTop({
            type: 'frame:sync-state',
            frameId: FRAME_ID,
            active: Boolean(res.ok),
            ok: Boolean(res.ok),
            error: res.error || '',
          });
          break;
        }
        case 'imported:update':
          updateOverlaySession(data.cues, data.settings);
          break;
        case 'imported:stop':
          stopOverlaySession();
          postToTop({
            type: 'frame:sync-state',
            frameId: FRAME_ID,
            active: false,
            ok: true,
          });
          break;
        case 'takeover:enter': {
          if (Array.isArray(data.cues) && data.cues.length) {
            startOverlaySession(data.cues, data.settings || overlayState.settings);
          } else if (data.settings) {
            overlayState.settings = sanitizeSettings({ ...overlayState.settings, ...data.settings });
          }
          const res = unifiedPlayer.enter(null, {
            requestFs: Boolean(data.requestFs),
            titleHint: typeof data.titleHint === 'string' ? data.titleHint : '',
            settings: data.settings,
          });
          postToTop({
            type: 'takeover:state',
            frameId: FRAME_ID,
            active: Boolean(res.ok),
            ok: Boolean(res.ok),
            error: res.error || '',
          });
          break;
        }
        case 'takeover:update': {
          if (Array.isArray(data.cues) || data.settings) {
            updateOverlaySession(data.cues, data.settings);
          }
          if (unifiedPlayer.active) {
            if (data.settings) {
              unifiedPlayer.settings = sanitizeSettings({ ...unifiedPlayer.settings, ...data.settings });
            }
            if (typeof data.titleHint === 'string' && data.titleHint.trim()) {
              unifiedPlayer.titleHint = data.titleHint.trim();
            }
            unifiedPlayer.renderUi();
          }
          break;
        }
        case 'takeover:exit':
          unifiedPlayer.exit({ skipExitFullscreen: true, silent: true });
          postToTop({
            type: 'takeover:state',
            frameId: FRAME_ID,
            active: false,
            ok: true,
          });
          break;
      }
    });

    const onMediaActivity = (ev) => {
      reportChildVideoToTop(true);
      const vid = (ev && ev.target && ev.target.tagName === 'VIDEO') ? ev.target : null;
      if (vid) {
        applyPendingResumeToVideo(vid);
        if (!isYouTubeHost() && Number(vid.duration) >= 30 && Number(vid.currentTime) >= 5 && (!unifiedPlayer || !unifiedPlayer.active)) {
          saveResumeTime(vid.currentTime, vid.duration, activeHistoryPageUrl(), {
            title: overlayState.pageQueryHint || activeHistoryTitle(),
          });
        }
      }
    };
    document.addEventListener('play', onMediaActivity, true);
    document.addEventListener('playing', onMediaActivity, true);
    document.addEventListener('loadedmetadata', onMediaActivity, true);
    document.addEventListener('canplay', onMediaActivity, true);
    document.addEventListener('timeupdate', recordPassiveVideoProgress, true);

    if (typeof MutationObserver === 'function') {
      let mutTimer = null;
      const observer = new MutationObserver(() => {
        if (mutTimer) return;
        mutTimer = setTimeout(() => {
          mutTimer = null;
          reportChildVideoToTop(false);
          ensureFsBarAlive(true);
        }, 350);
      });
      if (document.documentElement) {
        observer.observe(document.documentElement, { childList: true, subtree: true });
      }
    }

    reportChildVideoToTop(true);
    setInterval(() => {
      reportChildVideoToTop(false);
      ensureFsBarAlive();
    }, FRAME_REPORT_INTERVAL_MS);

    // 2-finger quick tap (capture phase on window so video players can't swallow it):
    // opens fullscreen CC controls when in fullscreen, or tells top frame to open the drawer!
    let childTwoFinger = null;
    const childTouchTarget = typeof window.addEventListener === 'function' ? window : document;
    childTouchTarget.addEventListener('touchstart', (e) => {
      if (!e.touches) return;
      if (e.touches.length === 2) {
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        childTwoFinger = {
          time: Date.now(),
          x0: Number(t0 && t0.clientX) || 0,
          y0: Number(t0 && t0.clientY) || 0,
          x1: Number(t1 && t1.clientX) || 0,
          y1: Number(t1 && t1.clientY) || 0,
          moved: false,
        };
      } else if (e.touches.length > 2) {
        childTwoFinger = null;
      }
    }, { capture: true, passive: true });
    childTouchTarget.addEventListener('touchmove', (e) => {
      if (!childTwoFinger || !e.touches || e.touches.length !== 2) return;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const d0 = Math.hypot((Number(t0 && t0.clientX) || 0) - childTwoFinger.x0, (Number(t0 && t0.clientY) || 0) - childTwoFinger.y0);
      const d1 = Math.hypot((Number(t1 && t1.clientX) || 0) - childTwoFinger.x1, (Number(t1 && t1.clientY) || 0) - childTwoFinger.y1);
      if (d0 > 36 || d1 > 36) childTwoFinger.moved = true;
    }, { capture: true, passive: true });
    childTouchTarget.addEventListener('touchend', (e) => {
      if (!childTwoFinger) return;
      if (e.touches && e.touches.length > 0) return;
      const ok = !childTwoFinger.moved && (Date.now() - childTwoFinger.time) < 600;
      childTwoFinger = null;
      if (!ok) return;
      if (isContainerFullscreenElement(getFullscreenElement(document))) {
        overlayState.fsBarExpanded = true;
        overlayState.fsBarExpandedAt = Date.now();
        renderFsBar();
        scheduleFsBarCollapse();
      } else {
        postToTop({ type: 'frame:open-drawer', frameId: FRAME_ID });
      }
    }, { capture: true, passive: true });

    window.addEventListener('pagehide', () => {
      stopOverlaySession();
      postToTop({ type: 'frame:video-report', frameId: FRAME_ID, hasVideo: false, playerHint: false, priority: 0, area: 0, playing: false });
    });
  }

  // =========================================================================
  // Top-Frame Controller & Touch-First Shadow DOM UI
  // =========================================================================
  const topController = {
    settings: loadSettings(),
    remoteFrames: new Map(), // frameId -> { source, hasVideo, playerHint, priority, area, playing, duration, origin, lastSeen }
    fileName: '',
    cues: [],
    syncActive: false,
    armedWaitingForVideo: false,
    everSawPlayer: false,
    activeTargetKind: null,   // 'local' | 'remote' | null
    activeRemoteFrameId: null,
    takeoverActive: false,
    takeoverRemoteFrameId: null,
    takeoverFullscreenIframe: null,
    drawerOpen: false,
    drawerOpenedAt: 0,
    drawerTab: 'controls',    // 'controls' | 'history'
    historyQuery: '',
    syncSetupOpen: false,
    syncNotice: '',
    lastHistorySig: '',
    sheetSearchOpen: false,
    sheetSearchQuery: '',
    sheetSearchLoading: false,
    sheetSearchStatus: '',
    sheetSearchResults: [],
    sheetSearchFallback: null,
    statusMessage: 'Load an .srt or .vtt subtitle file to start.',
    statusKind: 'idle',       // 'idle' | 'ok' | 'error'
    ui: null,
    pillDragging: false,
    pillDimTimer: null,
    nudgeHoldTimeout: null,
    nudgeHoldInterval: null,

    pruneRemoteFrames() {
      const now = Date.now();
      for (const [id, entry] of this.remoteFrames.entries()) {
        if (now - entry.lastSeen > REMOTE_FRAME_TTL_MS) {
          this.remoteFrames.delete(id);
          if (this.activeRemoteFrameId === id) {
            this.activeRemoteFrameId = null;
            if (this.activeTargetKind === 'remote') {
              this.syncActive = false;
              this.activeTargetKind = null;
            }
          }
        }
      }
    },

    getBestVideoTarget() {
      this.pruneRemoteFrames();
      const localInfo = pickPrimaryVideoInfo();
      let best = localInfo
        ? {
          kind: 'local',
          video: localInfo.video,
          priority: localInfo.priority,
          area: localInfo.area,
          playing: localInfo.playing,
          currentTime: localInfo.currentTime,
          duration: localInfo.duration,
        }
        : null;

      for (const [frameId, entry] of this.remoteFrames.entries()) {
        if (!entry || !entry.source || !entry.hasVideo) continue;
        const candidate = {
          kind: 'remote',
          frameId,
          source: entry.source,
          priority: Number(entry.priority) || (entry.playing ? 3 : 1),
          area: entry.area || 0,
          playing: Boolean(entry.playing),
          currentTime: Number(entry.currentTime) || 0,
          duration: Number(entry.duration) || 0,
          origin: entry.origin || '',
        };
        if (!best) {
          best = candidate;
          continue;
        }
        if (candidate.priority !== best.priority) {
          if (candidate.priority > best.priority) best = candidate;
          continue;
        }
        const candLong = candidate.duration >= 60;
        const bestLong = (best.duration || 0) >= 60;
        if (candLong !== bestLong) {
          if (candLong) best = candidate;
          continue;
        }
        if (candidate.area > best.area) best = candidate;
      }
      return best;
    },

    hasPlayerPresence() {
      if (this.getBestVideoTarget()) return true;
      for (const entry of this.remoteFrames.values()) {
        if (entry && entry.playerHint) return true;
      }
      if (detectPlayerIframes().length > 0) return true;
      if (hasPlayerContainerHint()) return true;
      return false;
    },

    setStatus(msg, kind = 'idle') {
      this.statusMessage = msg;
      this.statusKind = kind;
      this.renderUi();
    },

    persistSettings(partial) {
      this.settings = saveSettings({ ...this.settings, ...(partial || {}) });
      return this.settings;
    },

    applyDelayFromExternal(delayMs) {
      this.applySettingsFromExternal({ delayMs });
    },

    applySettingsFromExternal(partial) {
      this.persistSettings(partial);
      this.renderUi();
    },

    broadcastSettingsToActiveTarget() {
      if (this.takeoverActive && this.takeoverRemoteFrameId) {
        const entry = this.remoteFrames.get(this.takeoverRemoteFrameId);
        if (entry && entry.source) {
          postToFrame(entry.source, {
            type: 'takeover:update',
            frameId: this.takeoverRemoteFrameId,
            settings: this.settings,
          });
        }
      }
      if (!this.syncActive) return;
      if (this.activeTargetKind === 'local') {
        updateOverlaySession(null, this.settings);
      } else if (this.activeTargetKind === 'remote' && this.activeRemoteFrameId) {
        const entry = this.remoteFrames.get(this.activeRemoteFrameId);
        if (entry && entry.source) {
          postToFrame(entry.source, {
            type: 'imported:update',
            frameId: this.activeRemoteFrameId,
            settings: this.settings,
          });
        }
      }
    },

    findTargetIframeElement(frameId) {
      const entry = frameId ? this.remoteFrames.get(frameId) : null;
      const iframes = Array.from(document.querySelectorAll('iframe'));
      if (entry && entry.source) {
        for (const f of iframes) {
          try {
            if (f.contentWindow === entry.source) return f;
          } catch (_) { /* ignore */ }
        }
        if (entry.origin) {
          for (const f of iframes) {
            const src = String(f.getAttribute('src') || f.src || '');
            if (src && src.startsWith(entry.origin)) return f;
          }
        }
      }
      const detected = detectPlayerIframes();
      return detected.length ? detected[0].frame : null;
    },

    launchUnifiedPlayer() {
      const target = this.getBestVideoTarget();
      if (!target) {
        this.pingAllChildIframes();
        this.setStatus('No active video found yet. Press Play on the video first.', 'error');
        return { ok: false, error: 'No video found.' };
      }
      this.setDrawerOpen(false);
      const titleHint = extractPageSearchQuery() || (document.title || '').slice(0, 48);

      if (target.kind === 'local') {
        const res = unifiedPlayer.enter(target.video, {
          requestFs: true,
          titleHint,
          settings: this.settings,
        });
        if (!res.ok) {
          this.setStatus(res.error || 'Could not launch Unified Player.', 'error');
        }
        return res;
      }

      const iframeEl = this.findTargetIframeElement(target.frameId);
      if (iframeEl) {
        try {
          iframeEl.setAttribute('allowfullscreen', '');
          const allow = iframeEl.getAttribute('allow') || '';
          if (!/fullscreen/i.test(allow)) {
            iframeEl.setAttribute('allow', allow ? `${allow}; fullscreen` : 'fullscreen; autoplay');
          }
          if (typeof iframeEl.requestFullscreen === 'function' && !getFullscreenElement(document)) {
            const p = iframeEl.requestFullscreen({ navigationUI: 'hide' });
            this.takeoverFullscreenIframe = iframeEl;
            if (p && typeof p.catch === 'function') {
              p.catch(() => { this.takeoverFullscreenIframe = null; });
            }
          }
        } catch (_) {
          this.takeoverFullscreenIframe = null;
        }
      }

      const sent = postToFrame(target.source, {
        type: 'takeover:enter',
        frameId: target.frameId,
        requestFs: !iframeEl,
        cues: this.cues,
        settings: this.settings,
        titleHint,
      });
      if (!sent) {
        this.setStatus('Could not reach embedded video player.', 'error');
        return { ok: false, error: 'Failed to postMessage to iframe.' };
      }
      this.takeoverActive = true;
      this.takeoverRemoteFrameId = target.frameId;
      removeFsBar();
      this.renderUi();
      return { ok: true, target: 'remote', frameId: target.frameId };
    },

    exitUnifiedPlayer() {
      if (unifiedPlayer.active) {
        unifiedPlayer.exit();
      }
      if (this.takeoverActive && this.takeoverRemoteFrameId) {
        const entry = this.remoteFrames.get(this.takeoverRemoteFrameId);
        if (entry && entry.source) {
          postToFrame(entry.source, {
            type: 'takeover:exit',
            frameId: this.takeoverRemoteFrameId,
          });
        }
      }
      if (this.takeoverFullscreenIframe && getFullscreenElement(document) === this.takeoverFullscreenIframe) {
        try {
          const p = (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch (_) { /* ignore */ }
      }
      this.takeoverActive = false;
      this.takeoverRemoteFrameId = null;
      this.takeoverFullscreenIframe = null;
      this.renderUi();
    },

    setAutoTakeoverFullscreen(enabled) {
      this.persistSettings({ autoTakeoverFullscreen: Boolean(enabled) });
      overlayState.settings = sanitizeSettings({ ...overlayState.settings, autoTakeoverFullscreen: Boolean(enabled) });
      this.broadcastSettingsToActiveTarget();
      this.renderUi();
    },

    tryAttachArmedSession() {
      if (!this.armedWaitingForVideo || this.syncActive || !this.cues.length) return false;
      const target = this.getBestVideoTarget();
      if (!target) return false;
      const res = this.startSync();
      return Boolean(res && res.ok);
    },

    loadSubtitleText(fileName, text, fromCache = false, autoStart = true) {
      const cues = parseSubtitleContent(fileName, text);
      if (!cues.length) {
        throw new Error('No subtitle cues found in this file.');
      }
      this.fileName = String(fileName || 'subtitles.srt');
      this.cues = cues;
      if (!fromCache) {
        saveCachedSubtitle(this.fileName, text, { pageKey: currentPageKey(), autoSync: true });
      } else {
        updateCachedSubtitleFlags({ pageKey: currentPageKey(), autoSync: true });
      }

      if (autoStart || this.syncActive || this.armedWaitingForVideo) {
        this.startSync();
      } else {
        this.setStatus(`${this.fileName} (${cues.length} cues) ready.`, 'ok');
      }
      return cues;
    },

    clearLoadedSubtitle() {
      this.stopSync();
      this.fileName = '';
      this.cues = [];
      clearCachedSubtitle();
      this.setStatus('Subtitle cleared. Ready to load a new file or search.', 'idle');
    },

    restoreSubtitleForCurrentPage() {
      const cached = loadCachedSubtitle();
      if (!cached || !cached.text || !cached.fileName) return false;
      const key = currentPageKey();
      if (!cached.pageKey || cached.pageKey !== key) return false;
      try {
        const shouldAuto = cached.autoSync !== false;
        this.loadSubtitleText(cached.fileName, cached.text, true, shouldAuto);
        if (!shouldAuto) {
          this.setStatus(`Restored ${this.fileName} (${this.cues.length} cues). Tap Start to sync.`, 'ok');
        }
        return true;
      } catch (_) {
        return false;
      }
    },

    async loadSubtitleFile(file) {
      if (!file) return;
      const buffer = await file.arrayBuffer();
      const text = decodeSubtitleBuffer(buffer);
      return this.loadSubtitleText(file.name || 'subtitles.srt', text, false, true);
    },

    startSync() {
      if (!this.cues.length) {
        this.setStatus('Import an .srt or .vtt file first.', 'error');
        return { ok: false, error: 'No cues loaded.' };
      }

      const target = this.getBestVideoTarget();
      if (!target) {
        // Arm the session so as soon as user clicks Play on a lazy embed (Voe/Dood/StreamSB), it attaches!
        this.armedWaitingForVideo = true;
        this.syncActive = false;
        this.pingAllChildIframes();
        this.setStatus('Armed — press Play on the video and subtitles will attach automatically.', 'ok');
        return { ok: true, armed: true };
      }

      this.armedWaitingForVideo = false;

      if (this.syncActive) {
        if (this.activeTargetKind === 'local' && target.kind !== 'local') {
          stopOverlaySession();
        } else if (this.activeTargetKind === 'remote' && this.activeRemoteFrameId && this.activeRemoteFrameId !== target.frameId) {
          const prev = this.remoteFrames.get(this.activeRemoteFrameId);
          if (prev && prev.source) {
            postToFrame(prev.source, { type: 'imported:stop', frameId: this.activeRemoteFrameId });
          }
        }
      }

      if (target.kind === 'local') {
        const res = startOverlaySession(this.cues, this.settings);
        if (!res.ok) {
          this.setStatus(res.error || 'Could not attach overlay to video.', 'error');
          return res;
        }
        this.syncActive = true;
        this.activeTargetKind = 'local';
        this.activeRemoteFrameId = null;
        this.setStatus(`Syncing ${this.cues.length} cues to video.`, 'ok');
        return { ok: true, target: 'local' };
      }

      const sent = postToFrame(target.source, {
        type: 'imported:start',
        frameId: target.frameId,
        cues: this.cues,
        settings: this.settings,
      });
      if (!sent) {
        this.setStatus('Could not reach embedded video player.', 'error');
        return { ok: false, error: 'Failed to postMessage to iframe.' };
      }
      this.syncActive = true;
      this.activeTargetKind = 'remote';
      this.activeRemoteFrameId = target.frameId;
      this.setStatus(`Syncing ${this.cues.length} cues to embedded player.`, 'ok');
      return { ok: true, target: 'remote', frameId: target.frameId };
    },

    stopSync() {
      if (this.activeTargetKind === 'local') {
        stopOverlaySession();
      } else if (this.activeTargetKind === 'remote' && this.activeRemoteFrameId) {
        const entry = this.remoteFrames.get(this.activeRemoteFrameId);
        if (entry && entry.source) {
          postToFrame(entry.source, {
            type: 'imported:stop',
            frameId: this.activeRemoteFrameId,
          });
        }
      }
      this.syncActive = false;
      this.armedWaitingForVideo = false;
      this.activeTargetKind = null;
      this.activeRemoteFrameId = null;
      updateCachedSubtitleFlags({ autoSync: false });
      this.setStatus(this.cues.length ? 'Sync stopped. Ready to resume.' : 'Load an .srt or .vtt subtitle file to start.', 'idle');
      return { ok: true };
    },

    rescanVideos() {
      this.pingAllChildIframes();
      const target = this.getBestVideoTarget();
      if (target) {
        if (this.armedWaitingForVideo && !this.syncActive) {
          this.startSync();
          return;
        }
        this.setStatus(
          target.kind === 'remote' ? 'Detected embedded iframe video.' : 'Detected HTML5 video on page.',
          'ok'
        );
      } else {
        const iframes = detectPlayerIframes();
        if (iframes.length) {
          this.setStatus(`Found ${iframes.length} player iframe(s). Tap Play inside the player so <video> loads.`, 'idle');
        } else {
          this.setStatus('No video or player iframe found yet. Pick a stream server or tap Play first.', 'idle');
        }
      }
      this.renderUi();
    },

    nudgeDelay(deltaMs) {
      const next = Math.round(clamp(this.settings.delayMs + deltaMs, MIN_DELAY_MS, MAX_DELAY_MS, 0));
      this.persistSettings({ delayMs: next });
      this.broadcastSettingsToActiveTarget();
      this.setStatus(`Timing offset set to ${formatDelaySeconds(next)}.`, 'ok');
    },

    setDelayMs(ms) {
      const next = Math.round(clamp(ms, MIN_DELAY_MS, MAX_DELAY_MS, 0));
      this.persistSettings({ delayMs: next });
      this.broadcastSettingsToActiveTarget();
      this.renderUi();
    },

    setFontSize(px) {
      const next = Math.round(clamp(px, MIN_FONT_SIZE, MAX_FONT_SIZE, defaultFontSize()));
      this.persistSettings({ fontSize: next });
      this.broadcastSettingsToActiveTarget();
      this.renderUi();
    },

    setTextColor(hex) {
      const clean = String(hex || '').trim().toLowerCase();
      if (!SUBTITLE_COLOR_RE.test(clean)) return;
      this.persistSettings({ textColor: clean });
      this.broadcastSettingsToActiveTarget();
      this.renderUi();
    },

    setPosition(pos) {
      if (!POSITIONS.has(pos)) return;
      this.persistSettings({ position: pos });
      this.broadcastSettingsToActiveTarget();
      this.renderUi();
    },

    setBackdrop(backdrop) {
      if (!BACKDROPS.has(backdrop)) return;
      this.persistSettings({ backdrop });
      this.broadcastSettingsToActiveTarget();
      this.renderUi();
    },

    setGesturesEnabled(enabled) {
      this.persistSettings({ gesturesEnabled: Boolean(enabled) });
      overlayState.settings = sanitizeSettings({ ...overlayState.settings, gesturesEnabled: Boolean(enabled) });
      syncFullscreenGestures();
      this.broadcastSettingsToActiveTarget();
      this.renderUi();
    },

    setSearchLang(lang) {
      if (!SEARCH_LANGS.has(lang)) return;
      this.persistSettings({ searchLang: lang });
      overlayState.settings = sanitizeSettings({ ...overlayState.settings, searchLang: lang });
      this.broadcastPageMetaToFrames();
      this.renderUi();
    },

    broadcastPageMetaToFrames() {
      const queryHint = extractPageSearchQuery();
      overlayState.pageQueryHint = queryHint;
      for (const [frameId, entry] of this.remoteFrames.entries()) {
        if (entry && entry.source) {
          postToFrame(entry.source, {
            type: 'frame:page-meta',
            frameId,
            queryHint,
            searchLang: this.settings.searchLang,
          });
        }
      }
    },

    setSearchSource(source) {
      if (!SEARCH_SOURCES.has(source)) return;
      this.persistSettings({ searchSource: source });
      overlayState.settings = sanitizeSettings({ ...overlayState.settings, searchSource: source });
      this.renderUi();
    },

    async runSheetSearch(queryInput) {
      const q = String(queryInput != null ? queryInput : this.sheetSearchQuery).trim();
      this.sheetSearchQuery = q;
      this.sheetSearchFallback = null;
      this.sheetPendingSeries = null;
      if (!q) {
        this.sheetSearchStatus = 'Enter a movie title, S01E01, or code.';
        this.sheetSearchResults = [];
        this.renderUi();
        return;
      }
      const src = detectAutoSearchSource(q, this.settings.searchSource || 'auto');
      this.sheetSearchLoading = true;
      this.sheetSearchStatus = `Searching ${src === 'opensubs' ? 'Movies/TV (OpenSubtitles)' : 'Subtitle Cat'} for "${q}"...`;
      this.renderUi();
      try {
        const res = await runUnifiedSubtitleSearch(q, this.settings.searchSource || 'auto');
        this.sheetSearchResults = res.results || [];
        const label = res.source === 'opensubs' ? 'Movies/TV' : 'Subtitle Cat';
        this.sheetSearchStatus = this.sheetSearchResults.length
          ? `${this.sheetSearchResults.length} ${label} match(es) found. Tap one to sync.`
          : `No ${label} subtitles found for "${q}".`;
      } catch (err) {
        this.sheetSearchResults = [];
        this.sheetSearchStatus = err && err.message ? err.message : 'Subtitle search failed.';
      } finally {
        this.sheetSearchLoading = false;
        this.renderUi();
      }
    },

    async selectSheetSearchResult(result) {
      const pref = this.settings.searchLang || 'en';
      if (result && result.provider === 'opensubs') {
        if (result.mediaType === 'series' && !result.hasExplicitSe) {
          this.sheetPendingSeries = { ...result, season: result.season || 1, episode: result.episode || 1 };
          this.sheetSearchFallback = null;
          this.sheetSearchStatus = `${result.title} — pick Season & Episode:`;
          this.renderUi();
          return;
        }
        await this.loadSheetOpenSubsForItem(result, result.season || 1, result.episode || 1);
        return;
      }
      this.sheetPendingSeries = null;
      this.sheetSearchLoading = true;
      this.sheetSearchFallback = null;
      this.sheetSearchStatus = `Checking tracks for ${result.title}...`;
      this.renderUi();
      try {
        const detail = await inspectSubtitleCatResult(result, pref);
        if (shouldAutoSelectBestSub(this.settings) && detail.picked) {
          this.sheetSearchStatus = `Downloading ${detail.picked.label}...`;
          this.renderUi();
          const downloaded = await downloadSubtitleCatTrack(detail.picked);
          this.loadSubtitleText(downloaded.fileName, downloaded.text, false, true);
          this.sheetSearchOpen = false;
          this.sheetSearchStatus = '';
          this.renderUi();
          return;
        }
        this.sheetSearchFallback = {
          title: result.title,
          detailUrl: detail.detailUrl,
          readyTracks: detail.readyTracks || [],
        };
        this.sheetSearchStatus = detail.picked && !shouldAutoSelectBestSub(this.settings)
          ? `Pick a track (${(detail.readyTracks || []).length} found):`
          : `${subtitleCatLangLabel(pref)} is not pre-generated yet. Pick an available track or open Subtitle Cat:`;
      } catch (err) {
        this.sheetSearchStatus = err && err.message ? err.message : 'Could not fetch subtitle details.';
      } finally {
        this.sheetSearchLoading = false;
        this.renderUi();
      }
    },

    async loadSheetOpenSubsForItem(item, season, episode) {
      const pref = this.settings.searchLang || 'en';
      this.sheetSearchLoading = true;
      const epTag = item.mediaType === 'series' ? ` S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}` : '';
      this.sheetSearchStatus = `Fetching OpenSubtitles for ${item.title}${epTag}...`;
      this.renderUi();
      try {
        const res = await fetchOpenSubtitlesV3(item.mediaType, item.id, season, episode, pref);
        if (!res.readyTracks.length) {
          this.sheetSearchFallback = null;
          this.sheetSearchStatus = `No OpenSubtitles found for ${item.title}${epTag}.`;
          return;
        }
        this.sheetSearchFallback = {
          provider: 'opensubs',
          title: `${item.title}${epTag}`,
          readyTracks: res.readyTracks,
        };
        if (shouldAutoSelectBestSub(this.settings) && res.picked) {
          const downloaded = await downloadSubtitleCatTrack(res.picked);
          this.loadSubtitleText(downloaded.fileName, downloaded.text, false, true);
          this.sheetSearchStatus = `Loaded ${res.picked.label} (${res.readyTracks.length} tracks — tap another if out of sync)`;
          return;
        }
        this.sheetSearchStatus = `Pick an OpenSubtitles track (${res.readyTracks.length} found):`;
      } catch (err) {
        this.sheetSearchStatus = err && err.message ? err.message : 'Could not fetch OpenSubtitles.';
      } finally {
        this.sheetSearchLoading = false;
        this.renderUi();
      }
    },

    async loadSheetSearchTrack(track) {
      this.sheetSearchLoading = true;
      this.sheetSearchStatus = `Downloading ${track.label}...`;
      this.renderUi();
      try {
        const downloaded = await downloadSubtitleCatTrack(track);
        this.loadSubtitleText(downloaded.fileName, downloaded.text, false, true);
        this.sheetSearchOpen = false;
        this.sheetSearchFallback = null;
        this.sheetSearchStatus = '';
      } catch (err) {
        this.sheetSearchStatus = err && err.message ? err.message : 'Failed to load subtitle track.';
      } finally {
        this.sheetSearchLoading = false;
        this.renderUi();
      }
    },

    setPillMode(mode) {
      if (!PILL_MODES.has(mode)) return;
      this.persistSettings({ pillMode: mode, pillHidden: mode === 'hidden' });
      this.renderUi();
    },

    setDrawerOpen(open) {
      const next = Boolean(open);
      this.drawerOpen = next;
      if (this.drawerOpen) {
        this.drawerOpenedAt = Date.now();
        this.ensureUi();
        this.pingAllChildIframes();
        const cfg = loadSyncConfig();
        if (cfg.provider !== 'none' && cfg.autoSync && (Date.now() - (cfg.lastSyncAt || 0) > 30000)) {
          runCloudSyncNow({ reason: 'drawer-open' }).catch(() => {});
        }
      }
      this.renderUi();
    },

    pingAllChildIframes() {
      pingNestedIframes();
    },

    stopNudgeHold() {
      if (this.nudgeHoldTimeout) {
        clearTimeout(this.nudgeHoldTimeout);
        this.nudgeHoldTimeout = null;
      }
      if (this.nudgeHoldInterval) {
        clearInterval(this.nudgeHoldInterval);
        this.nudgeHoldInterval = null;
      }
    },

    wakePill() {
      if (!this.ui || !this.ui.pill) return;
      this.ui.pill.classList.remove('dimmed');
      if (this.pillDimTimer) clearTimeout(this.pillDimTimer);
      this.pillDimTimer = setTimeout(() => {
        if (this.ui && this.ui.pill && !this.drawerOpen) {
          this.ui.pill.classList.add('dimmed');
        }
      }, 3200);
    },

    ensureUi() {
      const fs = getFullscreenElement(document);
      const mountRoot = isContainerFullscreenElement(fs)
        ? fs
        : (document.documentElement || document.body);
      if (!mountRoot) return null;

      // Stealth host: non-div custom tag + static/inline/0x0/auto z-index + closed Shadow DOM
      // so anti-adblock / overlay-killer userscripts (like Anti-AdBlocker Fuckoff) never nuke it!
      const HOST_CSS = 'display:inline !important;position:static !important;width:0 !important;height:0 !important;margin:0 !important;padding:0 !important;border:0 !important;z-index:auto !important;visibility:visible !important;opacity:1 !important;pointer-events:none !important;';

      if (this.ui && this.ui.host) {
        if (this.ui.host.style.display === 'none' || this.ui.host.style.visibility === 'hidden' || this.ui.host.style.opacity === '0') {
          this.ui.host.style.cssText = HOST_CSS;
        }
        if (!this.ui.host.isConnected || this.ui.host.parentNode !== mountRoot) {
          mountRoot.appendChild(this.ui.host);
        }
        return this.ui;
      }

      const existing = document.getElementById(UI_HOST_ID);
      if (existing) existing.remove();

      const host = document.createElement('sub-stream-ui');
      host.id = UI_HOST_ID;
      host.style.cssText = HOST_CSS;
      const shadow = host.attachShadow({ mode: 'closed' });

      // Pure DOM builder (zero innerHTML -> safe under strict Trusted Types CSP such as YouTube Mobile)
      const h = (tag, props, children) => {
        const node = document.createElement(tag);
        if (props) {
          for (const key of Object.keys(props)) {
            const val = props[key];
            if (val === undefined || val === null) continue;
            if (key === 'className') node.className = val;
            else if (key === 'text') node.textContent = val;
            else if (key === 'hidden') node.hidden = Boolean(val);
            else if (key === 'disabled') node.disabled = Boolean(val);
            else if (key === 'style' && typeof val === 'string') node.style.cssText = val;
            else if (key === 'dataset' && typeof val === 'object') {
              for (const dk of Object.keys(val)) node.dataset[dk] = String(val[dk]);
            } else {
              node.setAttribute(key, String(val));
            }
          }
        }
        if (Array.isArray(children)) {
          for (const child of children) {
            if (child == null) continue;
            node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
          }
        }
        return node;
      };

      const styleEl = document.createElement('style');
      styleEl.textContent = `
        :host {
          --bg: #020605;
          --panel: #08100f;
          --card: #0d1715;
          --stroke: #20332e;
          --stroke-strong: #2d4940;
          --accent: #35df86;
          --accent-press: #24bf6e;
          --danger: #ff5d6c;
          --text: #f3fff8;
          --muted: #9eb0a7;
          --muted-soft: #75897f;
          font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
          color: var(--text);
          -webkit-font-smoothing: antialiased;
        }
        * { box-sizing: border-box; }
        [hidden] { display: none !important; }
        button, input { font: inherit; color: inherit; }
        button {
          -webkit-tap-highlight-color: transparent;
          touch-action: manipulation;
          user-select: none;
          -webkit-user-select: none;
        }

        .ss-pill {
          position: fixed;
          z-index: 2147483647;
          pointer-events: auto;
          display: inline-flex;
          align-items: center;
          justify-content: center;
          width: 44px;
          height: 44px;
          padding: 0;
          border-radius: 999px;
          border: 1px solid rgba(255, 255, 255, 0.24);
          background: rgba(18, 28, 25, 0.44);
          backdrop-filter: blur(18px) saturate(180%);
          -webkit-backdrop-filter: blur(18px) saturate(180%);
          color: #f3fff8;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.28), 0 8px 24px rgba(0, 0, 0, 0.28);
          cursor: pointer;
          opacity: 1;
          transform: translate3d(0, 0, 0);
          will-change: transform, opacity;
          isolation: isolate;
          transition: opacity 220ms ease, transform 120ms ease-out, border-color 180ms ease, background 180ms ease, box-shadow 180ms ease;
          touch-action: none;
        }
        .ss-pill.dimmed { opacity: 0.78; }
        .ss-pill:hover {
          opacity: 1;
          background: rgba(18, 32, 28, 0.58);
          border-color: rgba(53, 223, 134, 0.72);
          color: var(--accent);
        }
        .ss-pill:active {
          transform: translate3d(0, 0, 0) scale(0.95);
          transition: transform 100ms ease-out;
        }
        .ss-pill.dragging { transition: none; transform: translate3d(0, 0, 0) scale(1.06); opacity: 1; }
        .ss-pill.active {
          background: rgba(12, 34, 26, 0.52);
          border-color: rgba(53, 223, 134, 0.65);
          box-shadow: inset 0 1px 0 rgba(124, 232, 255, 0.22), 0 8px 26px rgba(53, 223, 134, 0.24);
        }
        .ss-pill.armed {
          border-color: rgba(255, 209, 102, 0.65);
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.24), 0 8px 24px rgba(255, 209, 102, 0.2);
        }
        @media (prefers-reduced-transparency: reduce) {
          .ss-pill {
            background: rgba(12, 20, 18, 0.94);
            backdrop-filter: none;
            -webkit-backdrop-filter: none;
          }
        }

        .ss-backdrop {
          position: fixed;
          top: 0; left: 0; right: 0; bottom: 0;
          z-index: 2147483647;
          pointer-events: auto;
          background: rgba(2, 6, 5, 0.68);
          display: flex;
          align-items: flex-end;
          justify-content: center;
          padding: 0;
        }
        .ss-sheet {
          width: 100%;
          min-width: 0;
          max-width: min(100%, 460px);
          max-height: 84dvh;
          overflow-y: auto;
          overflow-x: hidden;
          overscroll-behavior: contain;
          background: linear-gradient(160deg, rgba(10, 19, 18, 0.98), rgba(3, 8, 7, 0.99));
          border: 1px solid var(--stroke);
          border-bottom: none;
          border-radius: 22px 22px 0 0;
          padding: 12px 14px calc(18px + env(safe-area-inset-bottom, 0px));
          box-shadow: 0 -16px 50px rgba(0, 0, 0, 0.65);
          display: flex;
          flex-direction: column;
          gap: 12px;
        }
        @media (min-width: 640px) {
          .ss-backdrop { align-items: center; padding: 16px; }
          .ss-sheet {
            border-bottom: 1px solid var(--stroke);
            border-radius: 20px;
            max-height: 86vh;
            padding-bottom: 16px;
          }
        }
        .ss-handle {
          width: 38px;
          height: 4px;
          border-radius: 999px;
          background: var(--stroke-strong);
          margin: 0 auto 2px;
        }

        .ss-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
        .ss-title-group { display: flex; align-items: center; gap: 10px; min-width: 0; }
        .ss-badge-icon {
          width: 36px; height: 36px; border-radius: 10px;
          background: rgba(53, 223, 134, 0.14);
          border: 1px solid rgba(53, 223, 134, 0.35);
          color: var(--accent);
          display: flex; align-items: center; justify-content: center;
          font-weight: 800; font-size: 13px; flex: 0 0 36px;
        }
        .ss-title { font-size: 16px; font-weight: 700; margin: 0; line-height: 1.2; }
        .ss-subtitle { font-size: 12px; color: var(--muted); margin: 2px 0 0; }
        .ss-header-right { display: flex; align-items: center; gap: 6px; }
        .ss-state-pill {
          padding: 4px 10px; border-radius: 999px; font-size: 11px; font-weight: 700;
          border: 1px solid var(--stroke-strong);
          background: rgba(255, 255, 255, 0.04); color: var(--muted); white-space: nowrap;
        }
        .ss-state-pill.live {
          border-color: rgba(53, 223, 134, 0.5);
          background: rgba(53, 223, 134, 0.14); color: var(--accent);
        }
        .ss-state-pill.warn { border-color: rgba(255, 179, 26, 0.45); color: #ffd166; }
        .ss-close-btn {
          width: 38px; height: 38px; border-radius: 12px;
          border: 1px solid var(--stroke); background: var(--card); color: var(--muted);
          font-size: 16px; display: inline-flex; align-items: center; justify-content: center; cursor: pointer;
        }
        .ss-close-btn:active { background: var(--stroke); color: var(--text); }

        .ss-card {
          background: var(--card); border: 1px solid var(--stroke); border-radius: 16px;
          padding: 12px; display: flex; flex-direction: column; gap: 10px;
          width: 100%; min-width: 0;
        }
        .ss-row-between { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .ss-card-title { font-size: 13px; font-weight: 700; color: var(--text); letter-spacing: 0.01em; }

        .ss-primary-btn {
          width: 100%; min-height: 48px; border-radius: 14px; border: none;
          background: linear-gradient(135deg, #35df86, #24bf6e); color: #02140b;
          font-size: 15px; font-weight: 800; cursor: pointer;
          display: inline-flex; align-items: center; justify-content: center; gap: 8px;
          box-shadow: 0 8px 22px rgba(53, 223, 134, 0.24);
        }
        .ss-primary-btn:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }
        .ss-primary-btn.stop {
          background: linear-gradient(135deg, #ff6b78, #e04655); color: #fff;
          box-shadow: 0 8px 22px rgba(255, 93, 108, 0.24);
        }
        .ss-status-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .ss-status-text { font-size: 12.5px; line-height: 1.4; color: var(--muted); margin: 0; }
        .ss-status-text.ok { color: #8af0b8; }
        .ss-status-text.error { color: #ff8c96; }

        .ss-file-btn {
          position: relative; width: 100%; min-height: 46px; border-radius: 12px;
          border: 1px dashed var(--stroke-strong); background: rgba(53, 223, 134, 0.06);
          color: var(--text); font-size: 14px; font-weight: 600;
          display: flex; align-items: center; justify-content: center; gap: 8px;
          cursor: pointer; padding: 10px 12px; text-align: center;
        }
        .ss-file-btn:active { background: rgba(53, 223, 134, 0.14); }
        .ss-file-input { position: absolute; top: 0; left: 0; right: 0; bottom: 0; opacity: 0; width: 100%; height: 100%; cursor: pointer; }
        .ss-file-meta { font-size: 12px; color: var(--muted); word-break: break-word; }
        .ss-ghost-btn {
          min-height: 40px; padding: 0 12px; border-radius: 10px;
          border: 1px solid var(--stroke-strong); background: rgba(255, 255, 255, 0.04);
          color: var(--text); font-size: 13px; font-weight: 600; cursor: pointer;
        }
        .ss-ghost-btn:active { background: rgba(53, 223, 134, 0.14); }
        .ss-danger-btn {
          width: 100%; min-height: 42px; padding: 0 12px; border-radius: 10px;
          border: 1px solid rgba(255, 93, 108, 0.42); background: rgba(255, 93, 108, 0.12);
          color: #ff9aa3; font-size: 13px; font-weight: 700; cursor: pointer;
        }
        .ss-danger-btn:active { background: rgba(255, 93, 108, 0.24); }
        .ss-link-btn {
          border: none; background: transparent; color: var(--accent);
          font-size: 12.5px; font-weight: 700; padding: 4px 6px; cursor: pointer; white-space: nowrap;
        }

        .ss-offset-val { font-size: 15px; font-weight: 800; color: var(--accent); font-variant-numeric: tabular-nums; }
        .ss-nudge-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; }
        .ss-nudge-btn {
          min-height: 46px; border-radius: 12px; border: 1px solid var(--stroke-strong);
          background: rgba(255, 255, 255, 0.05); color: var(--text);
          font-size: 13px; font-weight: 700; cursor: pointer;
          display: flex; flex-direction: column; align-items: center; justify-content: center; line-height: 1.15;
        }
        .ss-nudge-btn small { font-size: 10px; font-weight: 500; color: var(--muted); }
        .ss-nudge-btn:active { background: rgba(53, 223, 134, 0.22); border-color: var(--accent); }
        .ss-manual-row { display: flex; align-items: center; gap: 8px; }
        .ss-number-input {
          width: 110px; min-height: 42px; padding: 6px 10px; border-radius: 10px;
          border: 1px solid var(--stroke-strong); background: #060d0c; color: var(--text);
          font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums;
        }
        .ss-range { width: 100%; accent-color: var(--accent); height: 28px; cursor: pointer; }
        .ss-unit { font-size: 12.5px; color: var(--muted); }

        .ss-segment {
          display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px;
          background: #060d0c; padding: 4px; border-radius: 12px; border: 1px solid var(--stroke);
        }
        .ss-segment--two { grid-template-columns: repeat(2, 1fr); }
        .ss-segment button {
          min-height: 40px; border: none; border-radius: 9px; background: transparent;
          color: var(--muted); font-size: 12.5px; font-weight: 700; cursor: pointer;
        }
        .ss-segment button.active {
          background: rgba(53, 223, 134, 0.18); color: var(--accent);
          box-shadow: inset 0 0 0 1px rgba(53, 223, 134, 0.4);
        }
        .ss-color-row {
          display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
        }
        .ss-color-swatch {
          width: 34px; height: 34px; border-radius: 50%;
          border: 2px solid rgba(255, 255, 255, 0.22);
          cursor: pointer; padding: 0;
        }
        .ss-color-swatch.active {
          border-color: var(--accent);
          box-shadow: 0 0 0 3px rgba(53, 223, 134, 0.35);
          transform: scale(1.06);
        }
        .ss-search-box {
          display: flex; flex-direction: column; gap: 8px;
          padding-top: 6px; border-top: 1px solid var(--stroke);
          width: 100%; min-width: 0;
        }
        .ss-search-row { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; }
        .ss-text-input {
          width: 100%; min-width: 0; min-height: 42px; padding: 6px 10px;
          border-radius: 10px; border: 1px solid var(--stroke-strong);
          background: #060d0c; color: var(--text); font-size: 14.5px; box-sizing: border-box;
        }
        .ss-search-row .ss-text-input { width: auto; flex: 1 1 0%; min-width: 0; }
        .ss-search-go {
          min-height: 42px; padding: 0 14px; border-radius: 10px; border: none;
          background: var(--accent); color: #02140b; font-size: 13px; font-weight: 800; cursor: pointer;
        }
        .ss-search-go:disabled { opacity: 0.5; cursor: not-allowed; }
        .ss-search-results {
          display: flex; flex-direction: column; gap: 6px;
          max-height: 200px; overflow-y: auto; overscroll-behavior: contain;
        }
        .ss-search-item {
          width: 100%; text-align: left; padding: 8px 10px; border-radius: 10px;
          border: 1px solid var(--stroke-strong); background: rgba(255, 255, 255, 0.04);
          display: flex; flex-direction: column; gap: 2px; cursor: pointer;
        }
        .ss-search-item:active { background: rgba(53, 223, 134, 0.16); border-color: var(--accent); }
        .ss-search-item-title { font-size: 13px; font-weight: 700; color: var(--text); word-break: break-word; }
        .ss-search-item-meta { font-size: 11px; color: var(--muted); }
        .ss-chip-row { display: flex; flex-wrap: wrap; gap: 6px; }
        .ss-hist-list {
          display: flex; flex-direction: column; gap: 8px;
          max-height: 46vh; overflow-y: auto; overscroll-behavior: contain;
        }
        .ss-hist-item {
          display: flex; flex-direction: column; gap: 6px;
          padding: 10px 11px; border-radius: 12px;
          background: rgba(255, 255, 255, 0.04); border: 1px solid var(--stroke);
        }
        .ss-hist-top {
          display: flex; align-items: flex-start; justify-content: space-between; gap: 8px;
        }
        .ss-hist-title {
          font-size: 13.5px; font-weight: 700; color: var(--text); line-height: 1.3;
          word-break: break-word; flex: 1 1 auto; min-width: 0;
        }
        .ss-hist-del {
          width: 26px; height: 26px; flex: 0 0 auto; border-radius: 8px;
          border: 1px solid var(--stroke); background: rgba(255, 255, 255, 0.06);
          color: var(--muted); font-size: 13px; cursor: pointer;
          display: inline-flex; align-items: center; justify-content: center;
        }
        .ss-hist-del:hover { color: #ffb3ba; border-color: rgba(255, 93, 108, 0.45); }
        .ss-hist-meta {
          display: flex; align-items: center; flex-wrap: wrap; gap: 6px;
          font-size: 11.5px; color: var(--muted); font-variant-numeric: tabular-nums;
        }
        .ss-hist-bar {
          width: 100%; height: 4px; border-radius: 999px;
          background: rgba(255, 255, 255, 0.14); overflow: hidden;
        }
        .ss-hist-fill { height: 100%; background: var(--accent); border-radius: 999px; }
        .ss-hist-actions {
          display: flex; align-items: center; justify-content: space-between; gap: 8px;
        }
        .ss-hist-resume {
          min-height: 34px; padding: 0 12px; border-radius: 9px;
          background: rgba(53, 223, 134, 0.16); border: 1px solid rgba(53, 223, 134, 0.42);
          color: var(--accent); font-size: 12px; font-weight: 800;
          text-decoration: none; cursor: pointer;
          display: inline-flex; align-items: center; justify-content: center;
        }
        .ss-sync-status {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 4px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700;
          background: rgba(255, 255, 255, 0.08); border: 1px solid var(--stroke); color: var(--muted);
        }
        .ss-sync-status.ok { background: rgba(53, 223, 134, 0.14); border-color: rgba(53, 223, 134, 0.38); color: var(--accent); }
        .ss-sync-status.err { background: rgba(255, 93, 108, 0.14); border-color: rgba(255, 93, 108, 0.4); color: #ff8e99; }
        .ss-footer {
          display: flex; align-items: center; justify-content: space-between;
          padding-top: 2px; font-size: 12px; color: var(--muted-soft);
        }
      `;

      // Floating Expand Button (launches Unified Fullscreen Player directly when video is ready)
      const pill = h('button', {
        type: 'button',
        className: 'ss-pill',
        id: 'ssPill',
        title: 'Launch Unified Fullscreen Player',
        'aria-label': 'Launch Unified Fullscreen Player',
        hidden: true,
      }, [
        createSvgIcon(document, 'fullscreen', 19),
      ]);

      // Header
      const statePill = h('span', { className: 'ss-state-pill', id: 'ssStatePill', text: 'No Video' });
      const closeBtn = h('button', { type: 'button', className: 'ss-close-btn', id: 'ssCloseBtn', 'aria-label': 'Close', text: '✕' });
      const header = h('header', { className: 'ss-header' }, [
        h('div', { className: 'ss-title-group' }, [
          h('div', { className: 'ss-badge-icon', 'aria-hidden': 'true', text: 'CC' }),
          h('div', null, [
            h('h2', { className: 'ss-title', text: 'Sub Stream Sync' }),
            h('p', { className: 'ss-subtitle', text: 'Imported SRT / VTT Overlay' }),
          ]),
        ]),
        h('div', { className: 'ss-header-right' }, [statePill, closeBtn]),
      ]);

      // Hero Sync Card
      const toggleBtn = h('button', { type: 'button', className: 'ss-primary-btn', id: 'ssToggleBtn', disabled: true, text: 'Start Imported Sync' });
      const launchPlayerBtn = h('button', { type: 'button', className: 'ss-ghost-btn', id: 'ssLaunchPlayerBtn', disabled: true, text: 'Unified Player (Takeover)', style: 'width:100%;border-color:rgba(53,223,134,0.42);color:#35df86;' });
      const drawerDownloadBtn = h('button', { type: 'button', className: 'ss-ghost-btn', id: 'ssDrawerDownloadBtn', text: 'Download Video', style: 'width:100%;' });
      const statusText = h('p', { className: 'ss-status-text', id: 'ssStatusText', text: 'Load an .srt or .vtt subtitle file to start.' });
      const rescanBtn = h('button', { type: 'button', className: 'ss-link-btn', id: 'ssRescanBtn', text: 'Rescan' });
      const heroCard = h('section', { className: 'ss-card' }, [
        toggleBtn,
        launchPlayerBtn,
        drawerDownloadBtn,
        h('div', { className: 'ss-status-row' }, [statusText, rescanBtn]),
      ]);

      // Subtitle File Card (real button triggers Light DOM <input type="file"> + inline Subtitle Cat finder)
      const cueCount = h('span', { className: 'ss-file-meta', id: 'ssCueCount', text: '0 cues' });
      const clearSubBtn = h('button', { type: 'button', className: 'ss-danger-btn', id: 'ssClearSubBtn', text: 'Clear Loaded Subtitle', hidden: true });
      const fileBtnLabel = h('span', { id: 'ssFileBtnLabel', text: 'Choose .srt or .vtt file' });
      const filePickBtn = h('button', { type: 'button', className: 'ss-file-btn', id: 'ssFilePickBtn' }, [fileBtnLabel]);
      const toggleSearchBtn = h('button', { type: 'button', className: 'ss-ghost-btn', id: 'ssToggleSearchBtn', text: 'Find Subtitle (OpenSubs / Sub Cat)' });
      const searchSourceButtons = [
        { label: 'Auto', source: 'auto' },
        { label: 'Movies/TV', source: 'opensubs' },
        { label: 'Sub Cat', source: 'subtitlecat' },
      ].map((item) => h('button', { type: 'button', dataset: { searchSource: item.source }, text: item.label }));
      const searchInput = h('input', {
        type: 'search',
        className: 'ss-text-input',
        id: 'ssSheetSearchInput',
        placeholder: 'Movie title, S01E01, or code...',
        'aria-label': 'Subtitle search query',
      });
      const searchGoBtn = h('button', { type: 'button', className: 'ss-search-go', id: 'ssSheetSearchGoBtn', text: 'Find' });
      const searchLangButtons = [
        { label: 'EN', lang: 'en' },
        { label: 'FIL', lang: 'tl' },
        { label: 'ALL', lang: 'orig' },
      ].map((item) => h('button', { type: 'button', dataset: { searchLang: item.lang }, text: item.label }));
      const searchSeriesSeason = h('input', { type: 'number', className: 'ss-number-input', style: 'width:68px;min-height:36px;', min: '1', max: '99', value: '1', 'aria-label': 'Season' });
      const searchSeriesEp = h('input', { type: 'number', className: 'ss-number-input', style: 'width:68px;min-height:36px;', min: '1', max: '999', value: '1', 'aria-label': 'Episode' });
      const searchSeriesLoadBtn = h('button', { type: 'button', className: 'ss-search-go', style: 'min-height:36px;padding:0 12px;', text: 'Load Ep' });
      const searchSeriesRow = h('div', { className: 'ss-row-between', hidden: true }, [
        h('div', { style: 'display:flex;align-items:center;gap:6px;' }, [
          h('span', { className: 'ss-unit', text: 'S' }),
          searchSeriesSeason,
          h('span', { className: 'ss-unit', text: 'E' }),
          searchSeriesEp,
        ]),
        searchSeriesLoadBtn,
      ]);
      const searchStatus = h('div', { className: 'ss-file-meta', id: 'ssSheetSearchStatus', text: '' });
      const searchFallbackRow = h('div', { className: 'ss-chip-row', id: 'ssSheetSearchFallback', hidden: true });
      const searchResultsBox = h('div', { className: 'ss-search-results', id: 'ssSheetSearchResults', hidden: true });
      const searchPanel = h('div', { className: 'ss-search-box', id: 'ssSheetSearchPanel', hidden: true }, [
        h('div', { className: 'ss-segment', role: 'group', 'aria-label': 'Subtitle search provider' }, searchSourceButtons),
        h('div', { className: 'ss-search-row' }, [searchInput, searchGoBtn]),
        h('div', { className: 'ss-segment', role: 'group', 'aria-label': 'Preferred subtitle language' }, searchLangButtons),
        searchSeriesRow,
        searchStatus,
        searchFallbackRow,
        searchResultsBox,
      ]);
      const fileMeta = h('div', { className: 'ss-file-meta', id: 'ssFileMeta', text: 'Opens phone Files manager (.srt / .vtt).' });
      const resumeCachedBtn = h('button', { type: 'button', className: 'ss-ghost-btn', id: 'ssResumeCachedBtn', hidden: true });
      const fileCard = h('section', { className: 'ss-card' }, [
        h('div', { className: 'ss-row-between' }, [
          h('span', { className: 'ss-card-title', text: 'Subtitle File' }),
          cueCount,
        ]),
        filePickBtn,
        toggleSearchBtn,
        clearSubBtn,
        searchPanel,
        fileMeta,
        resumeCachedBtn,
      ]);

      // Timing Card
      const videoTimeBadge = h('span', { className: 'ss-file-meta', id: 'ssVideoTimeBadge', text: '' });
      const offsetVal = h('span', { className: 'ss-offset-val', id: 'ssOffsetVal', text: '0.0s' });
      const resetOffsetBtn = h('button', { type: 'button', className: 'ss-link-btn', id: 'ssResetOffsetBtn', text: 'Reset' });
      const coarseNudgeButtons = [
        { label: '-5s', sub: 'Earlier', val: '-5000' },
        { label: '-1s', sub: 'Earlier', val: '-1000' },
        { label: '+1s', sub: 'Later', val: '1000' },
        { label: '+5s', sub: 'Later', val: '5000' },
      ].map((item) => h('button', {
        type: 'button',
        className: 'ss-nudge-btn',
        dataset: { nudge: item.val },
      }, [item.label, h('small', { text: item.sub })]));
      const fineNudgeButtons = [
        { label: '-0.5s', sub: 'Earlier', val: '-500' },
        { label: '-0.1s', sub: 'Earlier', val: '-100' },
        { label: '+0.1s', sub: 'Later', val: '100' },
        { label: '+0.5s', sub: 'Later', val: '500' },
      ].map((item) => h('button', {
        type: 'button',
        className: 'ss-nudge-btn',
        dataset: { nudge: item.val },
      }, [item.label, h('small', { text: item.sub })]));
      const nudgeButtons = [...coarseNudgeButtons, ...fineNudgeButtons];
      const offsetInput = h('input', {
        type: 'number',
        className: 'ss-number-input',
        id: 'ssOffsetInput',
        min: '-300',
        max: '300',
        step: '0.1',
        value: '0.0',
        'aria-label': 'Timing offset in seconds',
      });
      const offsetRange = h('input', {
        type: 'range',
        className: 'ss-range',
        id: 'ssOffsetRange',
        min: '-60000',
        max: '60000',
        step: '100',
        value: '0',
        'aria-label': 'Timing offset slider',
      });
      const timingCard = h('section', { className: 'ss-card' }, [
        h('div', { className: 'ss-row-between' }, [
          h('div', { style: 'display:flex;align-items:center;gap:8px;' }, [
            h('span', { className: 'ss-card-title', text: 'Timing Offset' }),
            videoTimeBadge,
          ]),
          h('div', { style: 'display:flex;align-items:center;gap:8px;' }, [offsetVal, resetOffsetBtn]),
        ]),
        h('div', { className: 'ss-nudge-grid' }, coarseNudgeButtons),
        h('div', { className: 'ss-nudge-grid' }, fineNudgeButtons),
        h('div', { className: 'ss-manual-row' }, [
          offsetInput,
          h('span', { className: 'ss-unit', text: 'seconds (neg = earlier, pos = later)' }),
        ]),
        offsetRange,
      ]);

      // Display Card
      const fontSizeVal = h('span', { className: 'ss-offset-val', id: 'ssFontSizeVal', text: '24px' });
      const fontSizeRange = h('input', {
        type: 'range',
        className: 'ss-range',
        id: 'ssFontSizeRange',
        min: '14',
        max: '56',
        step: '2',
        value: '24',
        'aria-label': 'Subtitle font size',
      });
      const colorButtons = SUBTITLE_COLORS.map((color) => h('button', {
        type: 'button',
        className: 'ss-color-swatch',
        title: color.label,
        'aria-label': 'Subtitle color ' + color.label,
        style: `background:${color.hex};`,
        dataset: { color: color.hex },
      }));
      const posButtons = [
        { label: 'Top', pos: 'top' },
        { label: 'Middle', pos: 'middle' },
        { label: 'Bottom', pos: 'bottom' },
      ].map((item) => h('button', { type: 'button', dataset: { pos: item.pos }, text: item.label }));
      const backdropButtons = [
        { label: 'Transparent', backdrop: 'transparent' },
        { label: 'Soft Box', backdrop: 'box' },
      ].map((item) => h('button', { type: 'button', dataset: { backdrop: item.backdrop }, text: item.label }));
      const gestureButtons = [
        { label: 'On', gestures: 'on' },
        { label: 'Off', gestures: 'off' },
      ].map((item) => h('button', { type: 'button', dataset: { gestures: item.gestures }, text: item.label }));
      const autoTakeoverButtons = [
        { label: 'On', takeover: 'on' },
        { label: 'Off', takeover: 'off' },
      ].map((item) => h('button', { type: 'button', dataset: { takeover: item.takeover }, text: item.label }));
      const pillModeButtons = [
        { label: 'Auto', pillMode: 'auto' },
        { label: 'Always', pillMode: 'always' },
        { label: 'Hidden', pillMode: 'hidden' },
      ].map((item) => h('button', { type: 'button', dataset: { pillMode: item.pillMode }, text: item.label }));

      const pillStatusText = h('span', { className: 'ss-file-meta', id: 'ssPillStatusText', text: '' });
      const resetPillPosBtn = h('button', { type: 'button', className: 'ss-link-btn', id: 'ssResetPillPosBtn', text: 'Reset Pos' });
      const displayCard = h('section', { className: 'ss-card' }, [
        h('div', { className: 'ss-row-between' }, [
          h('span', { className: 'ss-card-title', text: 'Font Size' }),
          fontSizeVal,
        ]),
        fontSizeRange,
        h('div', { className: 'ss-row-between', style: 'margin-top:4px;' }, [
          h('span', { className: 'ss-card-title', text: 'Text Color' }),
        ]),
        h('div', { className: 'ss-color-row', role: 'group', 'aria-label': 'Subtitle text color' }, colorButtons),
        h('div', { className: 'ss-row-between', style: 'margin-top:4px;' }, [
          h('span', { className: 'ss-card-title', text: 'Position' }),
        ]),
        h('div', { className: 'ss-segment', role: 'group', 'aria-label': 'Subtitle position' }, posButtons),
        h('div', { className: 'ss-row-between', style: 'margin-top:4px;' }, [
          h('span', { className: 'ss-card-title', text: 'Background' }),
        ]),
        h('div', { className: 'ss-segment ss-segment--two', role: 'group', 'aria-label': 'Subtitle background style' }, backdropButtons),
        h('div', { className: 'ss-row-between', style: 'margin-top:4px;' }, [
          h('span', { className: 'ss-card-title', text: 'Fullscreen Gestures' }),
          h('span', { className: 'ss-file-meta', text: 'L:Bright • R:Vol • H:Scrub • 2xTap:±10s' }),
        ]),
        h('div', { className: 'ss-segment ss-segment--two', role: 'group', 'aria-label': 'Fullscreen touch gestures' }, gestureButtons),
        h('div', { className: 'ss-row-between', style: 'margin-top:4px;' }, [
          h('span', { className: 'ss-card-title', text: 'Auto Unified Player' }),
          h('span', { className: 'ss-file-meta', text: 'Replace site player on fullscreen' }),
        ]),
        h('div', { className: 'ss-segment ss-segment--two', role: 'group', 'aria-label': 'Auto Unified Player on Fullscreen' }, autoTakeoverButtons),
        h('div', { className: 'ss-row-between', style: 'margin-top:4px;' }, [
          h('span', { className: 'ss-card-title', text: 'Floating Expand Button' }),
          h('div', { style: 'display:flex;align-items:center;gap:6px;' }, [pillStatusText, resetPillPosBtn]),
        ]),
        h('div', { className: 'ss-segment', role: 'group', 'aria-label': 'Floating expand button visibility' }, pillModeButtons),
      ]);

      const footer = h('footer', { className: 'ss-footer' }, [
        h('span', { text: '2-finger tap anywhere to open on mobile' }),
        h('span', { text: 'v' + VERSION }),
      ]);

      // Drawer Tab Switcher: Controls vs Watch History (non-YouTube) & Cloud Sync
      const navControlsBtn = h('button', { type: 'button', dataset: { drawerTab: 'controls' }, text: 'Controls' });
      const navHistoryBtn = h('button', { type: 'button', dataset: { drawerTab: 'history' }, text: 'History' });
      const drawerTabBar = h('div', { className: 'ss-segment ss-segment--two', role: 'tablist', 'aria-label': 'Drawer views' }, [
        navControlsBtn,
        navHistoryBtn,
      ]);

      const controlsView = h('div', { style: 'display:flex;flex-direction:column;gap:12px;' }, [
        heroCard,
        fileCard,
        timingCard,
        displayCard,
      ]);

      // Watch History & Cross-Device Cloud Sync View
      const syncStatusPill = h('span', { className: 'ss-sync-status', id: 'ssSyncStatus', text: 'Local Only' });
      const syncNowBtn = h('button', { type: 'button', className: 'ss-search-go', style: 'min-height:36px;padding:0 12px;', text: 'Sync Now' });
      const syncSetupToggleBtn = h('button', { type: 'button', className: 'ss-link-btn', text: 'Setup' });
      const syncProviderButtons = [
        { label: 'GitHub Gist', provider: 'gist' },
        { label: 'Custom URL', provider: 'custom' },
        { label: 'Off', provider: 'none' },
      ].map((p) => h('button', { type: 'button', dataset: { syncProvider: p.provider }, text: p.label }));
      const syncTokenInput = h('input', {
        type: 'password',
        className: 'ss-text-input',
        placeholder: 'GitHub token (gist scope) or Bearer token',
        'aria-label': 'Sync token',
      });
      const syncIdOrUrlInput = h('input', {
        type: 'text',
        className: 'ss-text-input',
        placeholder: 'Gist ID (blank = create private Gist) or https://...',
        'aria-label': 'Gist ID or Custom URL',
      });
      const syncConnectBtn = h('button', { type: 'button', className: 'ss-primary-btn', style: 'min-height:40px;font-size:13px;', text: 'Save & Sync' });
      const syncCopyPairBtn = h('button', { type: 'button', className: 'ss-ghost-btn', style: 'min-height:36px;font-size:12px;', text: 'Copy Pairing Code' });
      const syncPairInput = h('input', {
        type: 'text',
        className: 'ss-text-input',
        placeholder: 'Paste SSYNC1:... pairing code from PC',
        'aria-label': 'Pairing code',
      });
      const syncApplyPairBtn = h('button', { type: 'button', className: 'ss-search-go', style: 'min-height:40px;padding:0 12px;', text: 'Pair' });
      const syncExportBtn = h('button', { type: 'button', className: 'ss-ghost-btn', style: 'min-height:36px;font-size:12px;flex:1;', text: 'Export JSON' });
      const syncImportBtn = h('button', { type: 'button', className: 'ss-ghost-btn', style: 'min-height:36px;font-size:12px;flex:1;', text: 'Import JSON' });
      const syncNoticeText = h('span', { className: 'ss-file-meta', text: 'Private Gist syncs & merges history automatically across PC and Mobile Edge.' });
      const syncSetupBox = h('div', { className: 'ss-search-box', hidden: true }, [
        h('div', { className: 'ss-segment', role: 'group', 'aria-label': 'Cloud sync provider' }, syncProviderButtons),
        syncTokenInput,
        syncIdOrUrlInput,
        syncConnectBtn,
        syncCopyPairBtn,
        h('div', { className: 'ss-search-row' }, [syncPairInput, syncApplyPairBtn]),
        h('div', { style: 'display:flex;gap:8px;' }, [syncExportBtn, syncImportBtn]),
        syncNoticeText,
      ]);
      const syncCard = h('section', { className: 'ss-card' }, [
        h('div', { className: 'ss-row-between' }, [
          h('span', { className: 'ss-card-title', text: 'Cross-Device Sync' }),
          syncStatusPill,
        ]),
        h('div', { className: 'ss-row-between' }, [
          syncNowBtn,
          syncSetupToggleBtn,
        ]),
        syncSetupBox,
      ]);

      const histFilterInput = h('input', {
        type: 'search',
        className: 'ss-text-input',
        placeholder: 'Filter watched videos...',
        'aria-label': 'Filter watch history',
      });
      const histClearBtn = h('button', { type: 'button', className: 'ss-link-btn', style: 'color:#ff8e99;', text: 'Clear All' });
      const histCountMeta = h('span', { className: 'ss-file-meta', text: 'YouTube videos ignored automatically' });
      const histList = h('div', { className: 'ss-hist-list' });
      const histEmpty = h('p', { className: 'ss-file-meta', text: 'No non-YouTube watch history yet.' });
      const histCard = h('section', { className: 'ss-card' }, [
        h('div', { className: 'ss-row-between' }, [
          h('span', { className: 'ss-card-title', text: 'Watch History' }),
          histClearBtn,
        ]),
        histFilterInput,
        histCountMeta,
        histEmpty,
        histList,
      ]);

      const historyView = h('div', { style: 'display:flex;flex-direction:column;gap:12px;', hidden: true }, [
        syncCard,
        histCard,
      ]);

      const sheet = h('section', {
        className: 'ss-sheet',
        id: 'ssSheet',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': 'Sub Stream Imported Sync',
      }, [
        h('div', { className: 'ss-handle', 'aria-hidden': 'true' }),
        header,
        drawerTabBar,
        controlsView,
        historyView,
        footer,
      ]);

      const backdrop = h('div', { className: 'ss-backdrop', id: 'ssBackdrop', hidden: true }, [sheet]);

      shadow.appendChild(styleEl);
      shadow.appendChild(pill);
      shadow.appendChild(backdrop);
      mountRoot.appendChild(host);

      this.ui = {
        host,
        shadow,
        pill,
        backdrop,
        sheet,
        statePill,
        closeBtn,
        toggleBtn,
        launchPlayerBtn,
        drawerDownloadBtn,
        rescanBtn,
        statusText,
        cueCount,
        clearSubBtn,
        fileBtnLabel,
        filePickBtn,
        toggleSearchBtn,
        searchPanel,
        searchSourceButtons,
        searchInput,
        searchGoBtn,
        searchLangButtons,
        searchSeriesRow,
        searchSeriesSeason,
        searchSeriesEp,
        searchSeriesLoadBtn,
        searchStatus,
        searchFallbackRow,
        searchResultsBox,
        fileMeta,
        resumeCachedBtn,
        videoTimeBadge,
        offsetVal,
        resetOffsetBtn,
        offsetInput,
        offsetRange,
        fontSizeVal,
        fontSizeRange,
        colorButtons,
        posButtons,
        backdropButtons,
        gestureButtons,
        autoTakeoverButtons,
        pillModeButtons,
        pillStatusText,
        resetPillPosBtn,
        nudgeButtons,
        navControlsBtn,
        navHistoryBtn,
        controlsView,
        historyView,
        syncStatusPill,
        syncNowBtn,
        syncSetupToggleBtn,
        syncSetupBox,
        syncProviderButtons,
        syncTokenInput,
        syncIdOrUrlInput,
        syncConnectBtn,
        syncCopyPairBtn,
        syncPairInput,
        syncApplyPairBtn,
        syncExportBtn,
        syncImportBtn,
        syncNoticeText,
        histFilterInput,
        histClearBtn,
        histCountMeta,
        histList,
        histEmpty,
      };

      this.bindUiEvents();
      this.positionPill();
      subscribeSyncUpdates(() => {
        if (this.drawerOpen && this.drawerTab === 'history') {
          this.renderHistoryView();
        }
      });
      return this.ui;
      return this.ui;
    },

    getVisibleViewportBox() {
      const vv = window.visualViewport;
      if (vv && Number(vv.width) > 0 && Number(vv.height) > 0) {
        return {
          left: Number(vv.offsetLeft) || 0,
          top: Number(vv.offsetTop) || 0,
          width: Number(vv.width),
          height: Number(vv.height),
          hasVisualViewport: true,
        };
      }
      return {
        left: 0,
        top: 0,
        width: Number(window.innerWidth) || 360,
        height: Number(window.innerHeight) || 640,
        hasVisualViewport: false,
      };
    },

    positionPill() {
      if (!this.ui || !this.ui.pill || this.pillDragging) return;
      const pill = this.ui.pill;
      const vp = this.getVisibleViewportBox();
      let pillW = 68;
      let pillH = 48;
      try {
        const r = pill.getBoundingClientRect();
        if (r && r.width >= 32) pillW = r.width;
        if (r && r.height >= 32) pillH = r.height;
      } catch (_) { /* ignore */ }

      if (vp.hasVisualViewport) {
        // Clamp strictly inside the real visible screen on Mobile Edge (resists wide
        // desktop-layout pages, horizontal overflow, pinch-zoom, and Edge's bottom bar).
        const minTop = vp.top + 16;
        const maxTop = Math.max(minTop, vp.top + vp.height - pillH - 64);
        const targetTop = vp.top + (clamp(this.settings.pillTopPct, 10, 82, 66) / 100) * vp.height;
        const clampedTop = Math.round(clamp(targetTop, minTop, maxTop, minTop));
        const clampedLeft = this.settings.pillSide === 'left'
          ? Math.round(vp.left + 12)
          : Math.round(Math.max(vp.left + 12, vp.left + vp.width - pillW - 12));
        pill.style.top = clampedTop + 'px';
        pill.style.left = clampedLeft + 'px';
        pill.style.right = 'auto';
        pill.style.bottom = 'auto';
        return;
      }

      pill.style.top = clamp(this.settings.pillTopPct, 10, 82, 66) + 'vh';
      pill.style.bottom = 'auto';
      if (this.settings.pillSide === 'left') {
        pill.style.left = '12px';
        pill.style.right = 'auto';
      } else {
        pill.style.right = '12px';
        pill.style.left = 'auto';
      }
    },

    resetPillPosition() {
      const nextMode = this.settings.pillMode === 'hidden' ? 'auto' : this.settings.pillMode;
      this.persistSettings({ pillSide: 'right', pillTopPct: 64, pillMode: nextMode, pillHidden: false });
      this.everSawPlayer = true;
      this.positionPill();
      this.renderUi();
    },

    bindUiEvents() {
      const ui = this.ui;
      if (!ui) return;

      let dragStartX = 0;
      let dragStartY = 0;
      let startRect = null;
      let dragging = false;
      let justDragged = false;
      let pointerId = null;

      ui.pill.addEventListener('pointerdown', (e) => {
        if (e.button != null && e.button !== 0) return;
        e.stopPropagation();
        pointerId = e.pointerId;
        dragStartX = e.clientX;
        dragStartY = e.clientY;
        startRect = ui.pill.getBoundingClientRect();
        dragging = false;
        justDragged = false;
        this.wakePill();
        try { ui.pill.setPointerCapture(pointerId); } catch (_) { /* ignore */ }
      });

      ui.pill.addEventListener('pointermove', (e) => {
        if (pointerId === null || e.pointerId !== pointerId || !startRect) return;
        const dx = e.clientX - dragStartX;
        const dy = e.clientY - dragStartY;
        if (!dragging && Math.hypot(dx, dy) >= 16) {
          dragging = true;
          this.pillDragging = true;
          ui.pill.classList.add('dragging');
        }
        if (!dragging) return;
        const vp = this.getVisibleViewportBox();
        const minLeft = vp.left + 8;
        const maxLeft = Math.max(minLeft, vp.left + vp.width - startRect.width - 8);
        const minTop = vp.top + 16;
        const maxTop = Math.max(minTop, vp.top + vp.height - startRect.height - 20);
        const nextLeft = clamp(startRect.left + dx, minLeft, maxLeft, minLeft);
        const nextTop = clamp(startRect.top + dy, minTop, maxTop, minTop);
        ui.pill.style.left = nextLeft + 'px';
        ui.pill.style.right = 'auto';
        ui.pill.style.top = nextTop + 'px';
      });

      const finishPillDrag = (e, cancelled) => {
        if (pointerId === null || (e.pointerId != null && e.pointerId !== pointerId)) return;
        e.stopPropagation();
        try { ui.pill.releasePointerCapture(pointerId); } catch (_) { /* ignore */ }
        pointerId = null;
        if (dragging) {
          dragging = false;
          this.pillDragging = false;
          justDragged = true;
          ui.pill.classList.remove('dragging');
          if (!cancelled) {
            const rect = ui.pill.getBoundingClientRect();
            const vp = this.getVisibleViewportBox();
            const side = (rect.left + rect.width / 2) < (vp.left + vp.width / 2) ? 'left' : 'right';
            const topPct = clamp(((rect.top - vp.top) / Math.max(1, vp.height)) * 100, 10, 82, 66);
            this.persistSettings({ pillSide: side, pillTopPct: Math.round(topPct) });
          }
          this.positionPill();
          this.wakePill();
        }
      };

      ui.pill.addEventListener('pointerup', (e) => finishPillDrag(e, false));
      ui.pill.addEventListener('pointercancel', (e) => finishPillDrag(e, true));

      // Direct fullscreen launch when clicking floating expand button; opens drawer if no video detected yet.
      ui.pill.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (justDragged) {
          justDragged = false;
          return;
        }
        const target = this.getBestVideoTarget();
        if (target) {
          this.launchUnifiedPlayer();
        } else {
          this.pingAllChildIframes();
          this.setDrawerOpen(!this.drawerOpen);
        }
      });

      let backdropArmed = false;
      ui.backdrop.addEventListener('pointerdown', (e) => {
        backdropArmed = e.target === ui.backdrop && (Date.now() - this.drawerOpenedAt >= 350);
      });
      ui.backdrop.addEventListener('click', (e) => {
        if (e.target !== ui.backdrop) return;
        const armed = backdropArmed;
        backdropArmed = false;
        if (Date.now() - this.drawerOpenedAt < 650) return;
        // Require a genuine pointerdown on the backdrop (blocks all delayed mobile ghost clicks)
        if (!armed && Date.now() - this.drawerOpenedAt < 1800) return;
        this.setDrawerOpen(false);
      });
      ui.closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (Date.now() - this.drawerOpenedAt < 450) return;
        this.setDrawerOpen(false);
      });
      ui.clearSubBtn.addEventListener('click', () => this.clearLoadedSubtitle());

      ui.toggleBtn.addEventListener('click', () => {
        if (this.syncActive || this.armedWaitingForVideo) this.stopSync();
        else this.startSync();
      });

      ui.launchPlayerBtn.addEventListener('click', () => {
        if (unifiedPlayer.active || this.takeoverActive) this.exitUnifiedPlayer();
        else this.launchUnifiedPlayer();
      });

      ui.drawerDownloadBtn.addEventListener('click', () => {
        const best = this.getBestVideoTarget();
        if (best && best.kind === 'remote' && best.frameId) {
          const remote = this.remoteFrames.get(best.frameId);
          if (remote && remote.source) {
            this.setStatus('Opening download options in player frame...', 'ok');
            postToFrame(remote.source, { type: 'frame:open-download', frameId: best.frameId });
            return;
          }
        }
        const vid = (best && best.video) || null;
        const info = resolveDownloadInfo(document, vid);
        if (info.kind === 'youtube') {
          openYouTubeDownloader(info.videoId, 'evdfrance');
          this.setStatus('Opened YouTube HD/4K downloader (evdfrance.fr).', 'ok');
        } else if (info.kind === 'direct') {
          triggerDirectVideoDownload(info.url, info.fileName, (msg) => this.setStatus(msg, 'ok'));
        } else if (info.kind === 'hls') {
          copyTextToClipboard(info.url);
          this.setStatus('HLS (.m3u8) URL copied! Use Unified Player (G) for direct .ts save.', 'ok');
        } else {
          this.setStatus('No direct video stream detected yet. Play video first or open Unified Player (G).', 'idle');
        }
      });

      ui.rescanBtn.addEventListener('click', () => this.rescanVideos());

      ui.filePickBtn.addEventListener('click', () => {
        const picker = createLightDomFilePicker(async (file) => {
          try {
            await this.loadSubtitleFile(file);
          } catch (err) {
            this.setStatus(err && err.message ? err.message : 'Failed to parse subtitle file.', 'error');
          }
        });
        if (picker) {
          picker.click();
        } else {
          this.setStatus('Could not open file picker on this page.', 'error');
        }
      });

      ui.toggleSearchBtn.addEventListener('click', () => {
        this.sheetSearchOpen = !this.sheetSearchOpen;
        if (this.sheetSearchOpen) {
          if (!this.sheetSearchQuery) this.sheetSearchQuery = extractPageSearchQuery();
          this.renderUi();
          if (this.sheetSearchQuery && !this.sheetSearchResults.length) {
            this.runSheetSearch(this.sheetSearchQuery);
          }
        } else {
          this.renderUi();
        }
      });

      ui.searchInput.addEventListener('input', () => {
        this.sheetSearchQuery = ui.searchInput.value;
      });
      ui.searchInput.addEventListener('keydown', (e) => {
        e.stopPropagation();
        if (e.key === 'Enter') {
          e.preventDefault();
          this.runSheetSearch(ui.searchInput.value);
        }
      });
      ui.searchGoBtn.addEventListener('click', () => this.runSheetSearch(ui.searchInput.value));
      for (const btn of ui.searchSourceButtons) {
        btn.addEventListener('click', () => {
          this.setSearchSource(btn.dataset.searchSource);
          if (this.sheetSearchQuery) this.runSheetSearch(this.sheetSearchQuery);
        });
      }
      for (const btn of ui.searchLangButtons) {
        btn.addEventListener('click', () => this.setSearchLang(btn.dataset.searchLang));
      }
      ui.searchSeriesLoadBtn.addEventListener('click', () => {
        if (!this.sheetPendingSeries) return;
        const s = Math.max(1, Number(ui.searchSeriesSeason.value) || 1);
        const ep = Math.max(1, Number(ui.searchSeriesEp.value) || 1);
        this.sheetPendingSeries.season = s;
        this.sheetPendingSeries.episode = ep;
        this.loadSheetOpenSubsForItem(this.sheetPendingSeries, s, ep);
      });

      ui.resumeCachedBtn.addEventListener('click', () => {
        const cached = loadCachedSubtitle();
        if (!cached) return;
        try {
          this.loadSubtitleText(cached.fileName, cached.text, true);
        } catch (err) {
          this.setStatus(err && err.message ? err.message : 'Could not restore cached subtitle.', 'error');
        }
      });

      for (const btn of ui.nudgeButtons) {
        const delta = Number(btn.dataset.nudge) || 0;
        btn.addEventListener('pointerdown', (e) => {
          if (e.button != null && e.button !== 0) return;
          e.preventDefault();
          this.stopNudgeHold();
          this.nudgeDelay(delta);
          this.nudgeHoldTimeout = setTimeout(() => {
            this.nudgeHoldInterval = setInterval(() => this.nudgeDelay(delta), 95);
          }, 280);
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => {
          btn.addEventListener(ev, () => this.stopNudgeHold());
        });
      }

      ui.resetOffsetBtn.addEventListener('click', () => {
        this.setDelayMs(0);
        this.setStatus('Timing offset reset to 0.0s.', 'ok');
      });

      ui.offsetInput.addEventListener('change', () => {
        const sec = Number(ui.offsetInput.value);
        if (Number.isFinite(sec)) this.setDelayMs(Math.round(sec * 1000));
      });

      ui.offsetRange.addEventListener('input', () => {
        this.setDelayMs(Number(ui.offsetRange.value) || 0);
      });

      ui.fontSizeRange.addEventListener('input', () => {
        this.setFontSize(Number(ui.fontSizeRange.value) || defaultFontSize());
      });

      for (const btn of ui.colorButtons) {
        btn.addEventListener('click', () => this.setTextColor(btn.dataset.color));
      }

      for (const btn of ui.posButtons) {
        btn.addEventListener('click', () => this.setPosition(btn.dataset.pos));
      }

      for (const btn of ui.backdropButtons) {
        btn.addEventListener('click', () => this.setBackdrop(btn.dataset.backdrop));
      }

      for (const btn of ui.gestureButtons) {
        btn.addEventListener('click', () => this.setGesturesEnabled(btn.dataset.gestures === 'on'));
      }

      for (const btn of ui.autoTakeoverButtons) {
        btn.addEventListener('click', () => this.setAutoTakeoverFullscreen(btn.dataset.takeover === 'on'));
      }

      for (const btn of ui.pillModeButtons) {
        btn.addEventListener('click', () => this.setPillMode(btn.dataset.pillMode));
      }
      ui.resetPillPosBtn.addEventListener('click', () => {
        this.resetPillPosition();
        this.setStatus('Floating CC position reset to visible screen edge.', 'ok');
      });

      // Drawer Controls / History Tab Switcher + Sync Controls
      const setDrawerTab = (tab) => {
        this.drawerTab = tab === 'history' ? 'history' : 'controls';
        if (this.drawerTab === 'history') {
          const cfg = loadSyncConfig();
          if (cfg.provider !== 'none' && cfg.autoSync && (Date.now() - (cfg.lastSyncAt || 0) > 15000)) {
            runCloudSyncNow({ reason: 'history-tab' }).catch(() => {});
          }
        }
        this.renderUi();
      };
      ui.navControlsBtn.addEventListener('click', () => setDrawerTab('controls'));
      ui.navHistoryBtn.addEventListener('click', () => setDrawerTab('history'));

      ui.syncSetupToggleBtn.addEventListener('click', () => {
        this.syncSetupOpen = !this.syncSetupOpen;
        this.renderHistoryView();
      });

      for (const btn of ui.syncProviderButtons) {
        btn.addEventListener('click', () => {
          const nextProv = btn.dataset.syncProvider;
          saveSyncConfig({ provider: nextProv });
          this.syncNotice = nextProv === 'none' ? 'Cloud sync turned off.' : `Provider: ${nextProv === 'gist' ? 'Private GitHub Gist' : 'Custom URL'}`;
          this.renderHistoryView();
        });
      }

      ui.syncConnectBtn.addEventListener('click', async () => {
        const cfg = loadSyncConfig();
        const token = String(ui.syncTokenInput.value || '').trim();
        const idOrUrl = String(ui.syncIdOrUrlInput.value || '').trim();
        const prov = cfg.provider === 'custom' ? 'custom' : 'gist';
        if (prov === 'gist') {
          if (!token) {
            this.syncNotice = 'Paste your GitHub Personal Access Token (gist scope).';
            this.renderHistoryView();
            return;
          }
          if (!idOrUrl) {
            this.syncNotice = 'Creating private GitHub Gist...';
            this.renderHistoryView();
            try {
              const created = await createSyncGist(token);
              ui.syncIdOrUrlInput.value = created.gistId;
              this.syncNotice = `Connected! Gist ${created.gistId.slice(0, 8)}... created & synced.`;
            } catch (err) {
              this.syncNotice = err && err.message ? err.message : 'Failed to create Gist';
            }
            this.renderHistoryView();
            return;
          }
          saveSyncConfig({ provider: 'gist', token, gistId: idOrUrl, autoSync: true });
        } else {
          if (!idOrUrl) {
            this.syncNotice = 'Enter your custom HTTPS sync endpoint URL.';
            this.renderHistoryView();
            return;
          }
          saveSyncConfig({ provider: 'custom', customUrl: idOrUrl, token, autoSync: true });
        }
        this.syncNotice = 'Syncing...';
        this.renderHistoryView();
        const res = await runCloudSyncNow({ reason: 'connect' });
        this.syncNotice = res && res.ok ? `Synced (${res.count} items).` : (res && res.error ? res.error : 'Sync failed');
        this.renderHistoryView();
      });

      ui.syncNowBtn.addEventListener('click', async () => {
        const cfg = loadSyncConfig();
        if (cfg.provider === 'none') {
          this.syncSetupOpen = true;
          this.syncNotice = 'Configure GitHub Gist or Custom URL first.';
          this.renderHistoryView();
          return;
        }
        this.syncNotice = 'Syncing across devices...';
        this.renderHistoryView();
        const res = await runCloudSyncNow({ reason: 'manual' });
        this.syncNotice = res && res.ok ? `Synced (${res.count} items).` : (res && res.error ? res.error : 'Sync failed');
        this.renderHistoryView();
      });

      ui.syncCopyPairBtn.addEventListener('click', async () => {
        const cfg = loadSyncConfig();
        if (cfg.provider === 'none' || (cfg.provider === 'gist' && (!cfg.gistId || !cfg.token))) {
          this.syncNotice = 'Connect sync on this device first before copying pairing code.';
          this.renderHistoryView();
          return;
        }
        const code = encodePairingCode(cfg);
        const copied = await copyTextToClipboard(code);
        this.syncNotice = copied ? 'Pairing code copied! Paste it in Mobile Edge Setup.' : `Pairing code: ${code}`;
        this.renderHistoryView();
      });

      ui.syncApplyPairBtn.addEventListener('click', async () => {
        const decoded = decodePairingCode(ui.syncPairInput.value);
        if (!decoded) {
          this.syncNotice = 'Invalid pairing code (expected SSYNC1:...).';
          this.renderHistoryView();
          return;
        }
        saveSyncConfig(decoded);
        ui.syncPairInput.value = '';
        ui.syncTokenInput.value = decoded.token || '';
        ui.syncIdOrUrlInput.value = decoded.provider === 'custom' ? (decoded.customUrl || '') : (decoded.gistId || '');
        this.syncNotice = 'Paired! Pulling remote history...';
        this.renderHistoryView();
        const res = await runCloudSyncNow({ reason: 'pair' });
        this.syncNotice = res && res.ok ? `Paired & synced (${res.count} items).` : (res && res.error ? res.error : 'Sync error');
        this.renderHistoryView();
      });

      ui.syncExportBtn.addEventListener('click', async () => {
        const json = JSON.stringify(loadHistoryStore(), null, 2);
        const copied = await copyTextToClipboard(json);
        this.syncNotice = copied ? 'History JSON copied to clipboard!' : 'Copy unavailable in this frame.';
        this.renderHistoryView();
      });

      ui.syncImportBtn.addEventListener('click', () => {
        const raw = typeof window.prompt === 'function' ? window.prompt('Paste exported History JSON:') : '';
        if (!raw) return;
        try {
          const parsed = JSON.parse(raw);
          const { store } = mergeSyncPayloads(loadHistoryStore(), parsed);
          pruneAndWriteHistoryStore(store);
          this.lastHistorySig = '';
          this.syncNotice = 'Imported & merged history JSON.';
          scheduleAutoSyncPush(600);
          this.renderHistoryView();
        } catch (_) {
          this.syncNotice = 'Invalid JSON backup.';
          this.renderHistoryView();
        }
      });

      ui.histFilterInput.addEventListener('input', () => {
        this.historyQuery = ui.histFilterInput.value;
        this.renderHistoryView(true);
      });

      ui.histClearBtn.addEventListener('click', () => {
        clearAllHistoryEntries();
        this.lastHistorySig = '';
        this.renderHistoryView(true);
      });
    },

    renderHistoryView(forceListRebuild = false) {
      const ui = this.ui;
      if (!ui || !ui.historyView) return;
      const cfg = loadSyncConfig();
      const allCount = getSortedHistoryList('').length;

      if (ui.navHistoryBtn) {
        ui.navHistoryBtn.textContent = allCount > 0 ? `History (${allCount})` : 'History';
      }

      if (cfg.provider === 'none') {
        ui.syncStatusPill.textContent = 'Local Only';
        ui.syncStatusPill.className = 'ss-sync-status';
      } else if (cfg.lastSyncStatus === 'Error') {
        ui.syncStatusPill.textContent = 'Sync Error';
        ui.syncStatusPill.className = 'ss-sync-status err';
      } else if (cfg.lastSyncStatus === 'Syncing...') {
        ui.syncStatusPill.textContent = 'Syncing...';
        ui.syncStatusPill.className = 'ss-sync-status';
      } else if (cfg.lastSyncAt > 0) {
        ui.syncStatusPill.textContent = `Synced · ${formatRelativeTime(cfg.lastSyncAt)}`;
        ui.syncStatusPill.className = 'ss-sync-status ok';
      } else {
        ui.syncStatusPill.textContent = 'Ready to Sync';
        ui.syncStatusPill.className = 'ss-sync-status ok';
      }

      ui.syncSetupBox.hidden = !this.syncSetupOpen;
      ui.syncSetupToggleBtn.textContent = this.syncSetupOpen ? 'Hide Setup' : 'Setup';
      if (this.syncSetupOpen) {
        for (const btn of ui.syncProviderButtons) {
          btn.classList.toggle('active', btn.dataset.syncProvider === cfg.provider);
        }
        if (ui.shadow.activeElement !== ui.syncTokenInput && !ui.syncTokenInput.value && cfg.token) {
          ui.syncTokenInput.value = cfg.token;
        }
        if (ui.shadow.activeElement !== ui.syncIdOrUrlInput && !ui.syncIdOrUrlInput.value) {
          ui.syncIdOrUrlInput.value = cfg.provider === 'custom' ? cfg.customUrl : cfg.gistId;
        }
        ui.syncNoticeText.textContent = this.syncNotice || cfg.lastSyncError || 'Private Gist syncs & merges history automatically across PC and Mobile Edge.';
      }

      const list = getSortedHistoryList(this.historyQuery);
      ui.histCountMeta.textContent = list.length
        ? `${list.length} video${list.length === 1 ? '' : 's'} · YouTube ignored automatically`
        : 'YouTube videos ignored automatically';
      ui.histClearBtn.hidden = allCount === 0;
      ui.histEmpty.hidden = list.length > 0;

      const sig = list.map((it) => `${it.url}@${it.currentTime}:${it.updatedAt}`).join('|');
      if (!forceListRebuild && sig === this.lastHistorySig) return;
      this.lastHistorySig = sig;
      ui.histList.textContent = '';

      const h = (tag, props, children) => createUiEl(document, tag, props, children);
      for (const item of list) {
        const pct = item.duration > 0 ? clamp((item.currentTime / item.duration) * 100, 0, 100, 0) : 0;
        const delBtn = h('button', { type: 'button', className: 'ss-hist-del', title: 'Remove from history', 'aria-label': 'Remove from history', text: '✕' });
        const resumeLink = h('a', {
          className: 'ss-hist-resume',
          href: item.url,
          rel: 'noopener noreferrer',
          text: item.currentTime >= 15 ? `Resume ${formatClockTime(item.currentTime)}` : 'Open',
        });
        const metaParts = [item.host || 'web', formatRelativeTime(item.updatedAt), `${formatClockTime(item.currentTime)} / ${formatClockTime(item.duration)}`];
        if (item.subtitleName) metaParts.push(item.subtitleName);
        const rowEl = h('div', { className: 'ss-hist-item', dataset: { histUrl: item.url } }, [
          h('div', { className: 'ss-hist-top' }, [
            h('span', { className: 'ss-hist-title', text: item.title }),
            delBtn,
          ]),
          h('div', { className: 'ss-hist-meta', text: metaParts.join(' · ') }),
          h('div', { className: 'ss-hist-bar' }, [
            h('div', { className: 'ss-hist-fill', style: `width:${pct.toFixed(1)}%;` }),
          ]),
          h('div', { className: 'ss-hist-actions' }, [
            h('span', { className: 'ss-file-meta', text: `${Math.round(pct)}% watched` }),
            resumeLink,
          ]),
        ]);
        // Mutate only this row in place on delete (no full-list repaint flicker)
        delBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteHistoryEntry(item.url);
          rowEl.remove();
          const remaining = getSortedHistoryList('').length;
          if (ui.navHistoryBtn) ui.navHistoryBtn.textContent = remaining > 0 ? `History (${remaining})` : 'History';
          ui.histEmpty.hidden = ui.histList.children.length > 0;
          ui.histClearBtn.hidden = remaining === 0;
        });
        resumeLink.addEventListener('click', (e) => {
          e.preventDefault();
          resumeHistoryItem(item);
        });
        ui.histList.appendChild(rowEl);
      }
    },

    renderUi() {
      const target = this.getBestVideoTarget();
      const hasVideo = Boolean(target);
      const hasPresence = hasVideo || this.hasPlayerPresence() || this.cues.length > 0;
      if (hasPresence) this.everSawPlayer = true;
      const pillMode = this.settings.pillMode;

      const fsEl = getFullscreenElement(document);
      const isContainerFs = isContainerFullscreenElement(fsEl);
      const hasVisibleFsControl = Boolean(
        isContainerFs && (
          (overlayState.fsPlayerBtnEl && isElementVisiblyShown(overlayState.fsPlayerBtnEl, fsEl)) ||
          (overlayState.fsBarEl && overlayState.fsBarEl.isConnected)
        )
      );
      const isDockedInFs = Boolean(isContainerFs && hasVisibleFsControl);
      const suppressedNonVideoSite = pillMode === 'auto' && (isNonVideoAppHost() || isYouTubeShortsPage()) && !this.syncActive && !this.armedWaitingForVideo;
      const wantPill =
        !unifiedPlayer.active &&
        !this.takeoverActive &&
        !this.drawerOpen &&
        !isDockedInFs &&
        !suppressedNonVideoSite &&
        pillMode !== 'hidden' &&
        (pillMode === 'always' || hasPresence || this.everSawPlayer || this.syncActive || this.armedWaitingForVideo);

      const needUiMount = wantPill || this.drawerOpen || this.syncActive || this.armedWaitingForVideo;
      if (!needUiMount && !this.ui) return;

      const ui = this.ensureUi();
      if (!ui) return;

      ui.pill.hidden = !wantPill;
      ui.pill.classList.toggle('active', this.syncActive);
      ui.pill.classList.toggle('armed', !this.syncActive && this.armedWaitingForVideo);
      if (wantPill) {
        this.positionPill();
        this.wakePill();
      }

      ui.backdrop.hidden = !this.drawerOpen;
      if (!this.drawerOpen) return;

      const isHistory = this.drawerTab === 'history';
      ui.navControlsBtn.classList.toggle('active', !isHistory);
      ui.navHistoryBtn.classList.toggle('active', isHistory);
      ui.controlsView.hidden = isHistory;
      ui.historyView.hidden = !isHistory;
      const totalHist = getSortedHistoryList('').length;
      ui.navHistoryBtn.textContent = totalHist > 0 ? `History (${totalHist})` : 'History';
      if (isHistory) {
        this.renderHistoryView();
      }

      if (this.syncActive) {
        ui.statePill.textContent = this.activeTargetKind === 'remote' ? 'Syncing (Iframe)' : 'Syncing';
        ui.statePill.className = 'ss-state-pill live';
      } else if (this.armedWaitingForVideo) {
        ui.statePill.textContent = 'Waiting for Play';
        ui.statePill.className = 'ss-state-pill warn';
      } else if (hasVideo) {
        ui.statePill.textContent = target.kind === 'remote' ? 'Iframe Video' : 'Video Ready';
        ui.statePill.className = 'ss-state-pill';
      } else if (hasPresence) {
        ui.statePill.textContent = 'Player Frame';
        ui.statePill.className = 'ss-state-pill';
      } else {
        ui.statePill.textContent = 'No Video';
        ui.statePill.className = 'ss-state-pill warn';
      }

      const activeOrArmed = this.syncActive || this.armedWaitingForVideo;
      ui.toggleBtn.disabled = !activeOrArmed && !this.cues.length;
      ui.toggleBtn.classList.toggle('stop', activeOrArmed);
      if (this.syncActive) ui.toggleBtn.textContent = 'Stop Imported Sync';
      else if (this.armedWaitingForVideo) ui.toggleBtn.textContent = 'Cancel Waiting';
      else if (hasVideo) ui.toggleBtn.textContent = 'Start Imported Sync';
      else ui.toggleBtn.textContent = 'Arm Sync (Wait for Play)';

      const playerLive = unifiedPlayer.active || this.takeoverActive;
      ui.launchPlayerBtn.disabled = !playerLive && !hasVideo;
      ui.launchPlayerBtn.textContent = playerLive ? 'Exit Unified Player' : 'Unified Player (Takeover)';

      ui.statusText.textContent = this.statusMessage;
      ui.statusText.className = 'ss-status-text ' + (this.statusKind || 'idle');

      ui.cueCount.textContent = `${this.cues.length} cues`;
      ui.clearSubBtn.hidden = !(this.cues.length > 0 || this.syncActive || this.armedWaitingForVideo);
      ui.fileBtnLabel.textContent = this.fileName ? 'Change subtitle file' : 'Choose .srt or .vtt file';
      ui.toggleSearchBtn.textContent = this.sheetSearchOpen ? 'Hide Subtitle Search' : 'Find Subtitle (OpenSubs / Sub Cat)';
      ui.searchPanel.hidden = !this.sheetSearchOpen;
      if (this.sheetSearchOpen) {
        if (ui.shadow.activeElement !== ui.searchInput) {
          ui.searchInput.value = this.sheetSearchQuery;
        }
        ui.searchGoBtn.disabled = this.sheetSearchLoading;
        ui.searchGoBtn.textContent = this.sheetSearchLoading ? '...' : 'Find';
        for (const btn of ui.searchSourceButtons) {
          btn.classList.toggle('active', btn.dataset.searchSource === (this.settings.searchSource || 'auto'));
        }
        for (const btn of ui.searchLangButtons) {
          btn.classList.toggle('active', btn.dataset.searchLang === this.settings.searchLang);
        }
        ui.searchSeriesRow.hidden = !this.sheetPendingSeries;
        if (this.sheetPendingSeries && ui.shadow.activeElement !== ui.searchSeriesSeason && ui.shadow.activeElement !== ui.searchSeriesEp) {
          ui.searchSeriesSeason.value = String(this.sheetPendingSeries.season || 1);
          ui.searchSeriesEp.value = String(this.sheetPendingSeries.episode || 1);
        }
        ui.searchStatus.textContent = this.sheetSearchStatus;

        ui.searchFallbackRow.textContent = '';
        if (this.sheetSearchFallback) {
          ui.searchFallbackRow.hidden = false;
          for (const track of this.sheetSearchFallback.readyTracks.slice(0, 8)) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'ss-ghost-btn';
            chip.textContent = track.label;
            chip.addEventListener('click', () => this.loadSheetSearchTrack(track));
            ui.searchFallbackRow.appendChild(chip);
          }
          if (this.sheetSearchFallback.detailUrl) {
            const openPageBtn = document.createElement('button');
            openPageBtn.type = 'button';
            openPageBtn.className = 'ss-link-btn';
            openPageBtn.textContent = 'Open Subtitle Cat';
            openPageBtn.addEventListener('click', () => {
              try { window.open(this.sheetSearchFallback.detailUrl, '_blank', 'noopener'); } catch (_) { /* ignore */ }
            });
            ui.searchFallbackRow.appendChild(openPageBtn);
          }
        } else {
          ui.searchFallbackRow.hidden = true;
        }

        ui.searchResultsBox.textContent = '';
        if (this.sheetSearchResults.length) {
          ui.searchResultsBox.hidden = false;
          for (const item of this.sheetSearchResults) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'ss-search-item';
            btn.disabled = this.sheetSearchLoading;
            const t = document.createElement('span');
            t.className = 'ss-search-item-title';
            t.textContent = item.title;
            btn.appendChild(t);
            const metaParts = [item.size, item.languages, item.sourceNote].filter(Boolean);
            if (metaParts.length) {
              const m = document.createElement('span');
              m.className = 'ss-search-item-meta';
              m.textContent = metaParts.join(' • ');
              btn.appendChild(m);
            }
            btn.addEventListener('click', () => this.selectSheetSearchResult(item));
            ui.searchResultsBox.appendChild(btn);
          }
        } else {
          ui.searchResultsBox.hidden = true;
        }
      }
      ui.fileMeta.textContent = this.fileName
        ? `Saved for this page: ${this.fileName}`
        : 'Opens phone Files manager (.srt / .vtt).';

      const cached = !this.cues.length ? loadCachedSubtitle() : null;
      if (cached) {
        ui.resumeCachedBtn.hidden = false;
        ui.resumeCachedBtn.textContent = `Resume last: ${cached.fileName}`;
      } else {
        ui.resumeCachedBtn.hidden = true;
      }

      ui.videoTimeBadge.textContent = target ? `Video ${formatClockTime(target.currentTime)}` : '';
      ui.offsetVal.textContent = formatDelaySeconds(this.settings.delayMs);
      if (ui.shadow.activeElement !== ui.offsetInput) {
        ui.offsetInput.value = (this.settings.delayMs / 1000).toFixed(1);
      }
      ui.offsetRange.value = String(clamp(this.settings.delayMs, -60000, 60000, 0));

      ui.fontSizeVal.textContent = this.settings.fontSize + 'px';
      ui.fontSizeRange.value = String(this.settings.fontSize);
      for (const btn of ui.colorButtons) {
        btn.classList.toggle('active', btn.dataset.color === this.settings.textColor);
      }
      for (const btn of ui.posButtons) {
        btn.classList.toggle('active', btn.dataset.pos === this.settings.position);
      }
      for (const btn of ui.backdropButtons) {
        btn.classList.toggle('active', btn.dataset.backdrop === this.settings.backdrop);
      }
      for (const btn of ui.gestureButtons) {
        btn.classList.toggle('active', (btn.dataset.gestures === 'on') === this.settings.gesturesEnabled);
      }
      for (const btn of ui.autoTakeoverButtons) {
        btn.classList.toggle('active', (btn.dataset.takeover === 'on') === Boolean(this.settings.autoTakeoverFullscreen));
      }
      for (const btn of ui.pillModeButtons) {
        btn.classList.toggle('active', btn.dataset.pillMode === pillMode);
      }
      if (ui.pillStatusText) {
        if (pillMode === 'hidden') ui.pillStatusText.textContent = 'Hidden (mode)';
        else if (isDockedInFs) ui.pillStatusText.textContent = 'Docked in FS';
        else if (suppressedNonVideoSite) ui.pillStatusText.textContent = 'Ignored site';
        else if (pillMode === 'always' || hasPresence || this.everSawPlayer || this.syncActive || this.armedWaitingForVideo) {
          ui.pillStatusText.textContent = `Visible (${this.settings.pillSide})`;
        } else {
          ui.pillStatusText.textContent = 'Waiting for video';
        }
      }
    },

    init() {
      window.addEventListener('message', (event) => {
        const data = event && event.data;
        if (!data || !data[PROTOCOL_KEY]) return;

        switch (data.type) {
          case 'frame:video-report': {
            if (!data.frameId) return;
            if ((data.hasVideo || data.playerHint) && event.source) {
              this.remoteFrames.set(data.frameId, {
                source: event.source,
                hasVideo: Boolean(data.hasVideo),
                playerHint: Boolean(data.playerHint),
                priority: Number(data.priority) || 0,
                area: Number(data.area) || 0,
                playing: Boolean(data.playing),
                currentTime: Number(data.currentTime) || 0,
                duration: Number(data.duration) || 0,
                origin: String(data.origin || ''),
                lastSeen: Date.now(),
              });
              // Push top page URL/title + auto-detected movie code/title down to player iframe!
              const queryHint = extractPageSearchQuery();
              const topUrl = normalizeHistoryUrl(currentPageKey());
              const topTitle = (typeof document !== 'undefined' && document.title) || '';
              postToFrame(event.source, {
                type: 'frame:page-meta',
                frameId: data.frameId,
                queryHint: queryHint || '',
                topUrl: topUrl || '',
                topTitle,
                searchLang: this.settings.searchLang,
              });
            } else {
              this.remoteFrames.delete(data.frameId);
            }
            if (data.hasVideo && this.armedWaitingForVideo) {
              this.tryAttachArmedSession();
            } else {
              this.renderUi();
            }
            break;
          }
          case 'frame:sync-state': {
            if (data.frameId && data.frameId === this.activeRemoteFrameId) {
              if (!data.ok && data.error) {
                this.syncActive = false;
                this.activeTargetKind = null;
                this.activeRemoteFrameId = null;
                this.setStatus(data.error, 'error');
              } else {
                this.syncActive = Boolean(data.active);
                this.renderUi();
              }
            }
            break;
          }
          case 'frame:delay-adjusted': {
            if (Number.isFinite(Number(data.delayMs))) {
              this.applyDelayFromExternal(Number(data.delayMs));
            }
            break;
          }
          case 'frame:settings-adjusted': {
            if (data.partial && typeof data.partial === 'object') {
              this.applySettingsFromExternal(data.partial);
            }
            break;
          }
          case 'frame:subtitle-loaded': {
            if (data.fileName && typeof data.text === 'string') {
              try {
                const cues = parseSubtitleContent(data.fileName, data.text);
                if (cues.length) {
                  this.fileName = String(data.fileName);
                  this.cues = cues;
                  this.activeTargetKind = 'remote';
                  if (data.frameId) this.activeRemoteFrameId = data.frameId;
                  this.syncActive = true;
                  saveCachedSubtitle(this.fileName, data.text, { pageKey: currentPageKey(), autoSync: true });
                  this.setStatus(`Syncing ${cues.length} cues (auto-saved for this page).`, 'ok');
                }
              } catch (_) { /* ignore */ }
            }
            break;
          }
          case 'frame:subtitle-cleared': {
            this.fileName = '';
            this.cues = [];
            this.syncActive = false;
            this.armedWaitingForVideo = false;
            this.activeTargetKind = null;
            this.activeRemoteFrameId = null;
            clearCachedSubtitle();
            this.setStatus('Subtitle cleared. Ready to load a new file or search.', 'idle');
            break;
          }
          case 'history:navigate': {
            if (typeof data.url === 'string' && /^https?:\/\//i.test(data.url)) {
              try {
                window.location.href = data.url;
              } catch (_) {
                if (typeof window.open === 'function') window.open(data.url, '_blank', 'noopener');
              }
            }
            break;
          }
          case 'frame:open-drawer': {
            this.everSawPlayer = true;
            if (!this.drawerOpen) this.setDrawerOpen(true);
            break;
          }
          case 'takeover:state': {
            this.takeoverActive = Boolean(data.active);
            if (!this.takeoverActive) {
              this.takeoverRemoteFrameId = null;
              if (this.takeoverFullscreenIframe && getFullscreenElement(document) === this.takeoverFullscreenIframe) {
                try {
                  const p = (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
                  if (p && typeof p.catch === 'function') p.catch(() => {});
                } catch (_) { /* ignore */ }
              }
              this.takeoverFullscreenIframe = null;
            }
            if (!data.ok && data.error) {
              this.setStatus(data.error, 'error');
            } else {
              this.renderUi();
            }
            break;
          }
          case 'takeover:exit': {
            this.takeoverActive = false;
            this.takeoverRemoteFrameId = null;
            if (this.takeoverFullscreenIframe && getFullscreenElement(document) === this.takeoverFullscreenIframe) {
              try {
                const p = (document.exitFullscreen || document.webkitExitFullscreen || function () {}).call(document);
                if (p && typeof p.catch === 'function') p.catch(() => {});
              } catch (_) { /* ignore */ }
            }
            this.takeoverFullscreenIframe = null;
            this.renderUi();
            break;
          }
        }
      });

      const scanVideos = (ev) => {
        const vid = (ev && ev.target && ev.target.tagName === 'VIDEO') ? ev.target : null;
        if (vid) {
          applyPendingResumeToVideo(vid);
        } else {
          const localInfo = pickPrimaryVideoInfo();
          if (localInfo && localInfo.video) applyPendingResumeToVideo(localInfo.video);
        }
        if (!this.tryAttachArmedSession()) this.renderUi();
      };
      document.addEventListener('play', scanVideos, true);
      document.addEventListener('playing', scanVideos, true);
      document.addEventListener('loadedmetadata', scanVideos, true);
      document.addEventListener('canplay', scanVideos, true);
      document.addEventListener('timeupdate', recordPassiveVideoProgress, true);

      if (typeof MutationObserver === 'function') {
        let mutTimer = null;
        const observer = new MutationObserver(() => {
          if (mutTimer) return;
          mutTimer = setTimeout(() => {
            mutTimer = null;
            this.pingAllChildIframes();
            scanVideos();
            ensureFsBarAlive(true);
          }, 450);
        });
        if (document.documentElement) {
          observer.observe(document.documentElement, { childList: true, subtree: true });
        }
      }

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && this.drawerOpen) {
          this.setDrawerOpen(false);
        }
      });

      // Mobile fallback shortcut: 2-finger quick tap (not pinch-zoom) or 3-finger tap
      // opens Sub Stream Sync drawer (or fullscreen CC popover when in fullscreen).
      let twoFingerStart = null;
      const openViaMultiFingerTap = () => {
        const fs = getFullscreenElement(document);
        if (isContainerFullscreenElement(fs)) {
          overlayState.fsBarExpanded = true;
          overlayState.fsBarExpandedAt = Date.now();
          renderFsBar();
          scheduleFsBarCollapse();
          return;
        }
        if (!this.drawerOpen) {
          this.everSawPlayer = true;
          this.setDrawerOpen(true);
        }
      };

      const topTouchTarget = typeof window.addEventListener === 'function' ? window : document;
      const onTwoFingerStart = (e) => {
        if (!e || !e.touches || e.__ss2fStart) return;
        e.__ss2fStart = true;
        if (e.touches.length === 3) {
          twoFingerStart = null;
          openViaMultiFingerTap();
          return;
        }
        if (e.touches.length === 2) {
          const t0 = e.touches[0];
          const t1 = e.touches[1];
          twoFingerStart = {
            time: Date.now(),
            x0: Number(t0 && t0.clientX) || 0,
            y0: Number(t0 && t0.clientY) || 0,
            x1: Number(t1 && t1.clientX) || 0,
            y1: Number(t1 && t1.clientY) || 0,
            moved: false,
          };
        } else if (e.touches.length > 2) {
          twoFingerStart = null;
        }
      };
      const onTwoFingerMove = (e) => {
        if (!twoFingerStart || !e.touches || e.touches.length !== 2) return;
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const d0 = Math.hypot((Number(t0 && t0.clientX) || 0) - twoFingerStart.x0, (Number(t0 && t0.clientY) || 0) - twoFingerStart.y0);
        const d1 = Math.hypot((Number(t1 && t1.clientX) || 0) - twoFingerStart.x1, (Number(t1 && t1.clientY) || 0) - twoFingerStart.y1);
        if (d0 > 36 || d1 > 36) twoFingerStart.moved = true;
      };
      const onTwoFingerEnd = (e) => {
        if (!twoFingerStart) return;
        const remaining = e.touches ? e.touches.length : 0;
        if (remaining > 0) return;
        const elapsed = Date.now() - twoFingerStart.time;
        const wasTap = !twoFingerStart.moved && elapsed < 600;
        twoFingerStart = null;
        if (wasTap) openViaMultiFingerTap();
      };
      topTouchTarget.addEventListener('touchstart', onTwoFingerStart, { capture: true, passive: true });
      topTouchTarget.addEventListener('touchmove', onTwoFingerMove, { capture: true, passive: true });
      topTouchTarget.addEventListener('touchend', onTwoFingerEnd, { capture: true, passive: true });
      if (topTouchTarget !== document) {
        document.addEventListener('touchstart', onTwoFingerStart, { capture: true, passive: true });
        document.addEventListener('touchmove', onTwoFingerMove, { capture: true, passive: true });
        document.addEventListener('touchend', onTwoFingerEnd, { capture: true, passive: true });
      }

      if (typeof GM_registerMenuCommand === 'function') {
        try {
          GM_registerMenuCommand('Open Unified Player', () => {
            try {
              this.everSawPlayer = true;
              this.launchUnifiedPlayer();
            } catch (err) {
              console.error('[Sub Stream] Unified Player failed:', err);
            }
          });
          GM_registerMenuCommand('Open Sub Stream Sync', () => {
            try {
              this.everSawPlayer = true;
              const ui = this.ensureUi();
              const mountRoot = document.documentElement || document.body;
              if (ui && ui.host && mountRoot && ui.host.parentNode !== mountRoot) {
                mountRoot.appendChild(ui.host);
              }
              this.setDrawerOpen(true);
            } catch (err) {
              console.error('[Sub Stream] Menu open failed:', err);
            }
          });
          GM_registerMenuCommand('Show Floating Expand Button', () => {
            try {
              this.everSawPlayer = true;
              this.persistSettings({ pillSide: 'right', pillTopPct: 64, pillMode: 'always', pillHidden: false });
              this.setDrawerOpen(false);
              const ui = this.ensureUi();
              if (ui && ui.pill) {
                ui.pill.hidden = false;
                this.positionPill();
                this.wakePill();
              }
            } catch (err) {
              console.error('[Sub Stream] Show CC button failed:', err);
            }
          });
          GM_registerMenuCommand('Clear Loaded Subtitle', () => {
            try {
              this.clearLoadedSubtitle();
            } catch (err) {
              console.error('[Sub Stream] Clear subtitle failed:', err);
            }
          });
        } catch (_) { /* ignore */ }
      }

      // Keep floating CC pill clamped inside real visible viewport on Mobile Edge
      // across pinch-zoom, toolbar hide/show, scroll, and landscape/portrait rotations.
      const syncViewportPosition = () => {
        if (this.ui && this.ui.pill && !this.ui.pill.hidden) {
          this.positionPill();
        }
      };
      window.addEventListener('resize', syncViewportPosition, { passive: true });
      window.addEventListener('orientationchange', syncViewportPosition, { passive: true });
      if (window.visualViewport && typeof window.visualViewport.addEventListener === 'function') {
        window.visualViewport.addEventListener('resize', syncViewportPosition, { passive: true });
        window.visualViewport.addEventListener('scroll', syncViewportPosition, { passive: true });
      }

      // Restore saved subtitle automatically when refreshing the same video page.
      this.restoreSubtitleForCurrentPage();
      this.renderUi();
      this.pingAllChildIframes();
      setInterval(() => {
        this.pruneRemoteFrames();
        this.pingAllChildIframes();
        scanVideos();
        ensureFsBarAlive(true);
      }, 2500);
    },
  };

  // =========================================================================
  // Priority Global `F` Shortcut (v2.5.0)
  // Registered immediately at @run-at document-start on window capture so it
  // runs BEFORE YouTube, JWPlayer, Video.js, Plyr, and any site key handler.
  // =========================================================================
  function isEditableNode(node) {
    if (!node || typeof node !== 'object') return false;
    const tag = node.tagName ? String(node.tagName).toLowerCase() : '';
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (node.isContentEditable === true) return true;
    if (typeof node.getAttribute === 'function') {
      const ce = node.getAttribute('contenteditable');
      if (ce === '' || ce === 'true' || ce === 'plaintext-only') return true;
      const role = String(node.getAttribute('role') || '').toLowerCase();
      if (role === 'textbox' || role === 'searchbox' || role === 'combobox') return true;
    }
    return false;
  }

  function isEditableEventTarget(e) {
    if (!e) return false;
    if (isEditableNode(e.target)) return true;
    if (typeof e.composedPath === 'function') {
      try {
        const path = e.composedPath();
        if (Array.isArray(path)) {
          for (let i = 0; i < path.length; i += 1) {
            if (isEditableNode(path[i])) return true;
          }
        }
      } catch (_) { /* ignore */ }
    }
    try {
      if (unifiedPlayer.shadow && isEditableNode(unifiedPlayer.shadow.activeElement)) return true;
      if (IS_TOP && topController.ui && topController.ui.shadow && isEditableNode(topController.ui.shadow.activeElement)) return true;
      let active = document.activeElement;
      let guard = 0;
      while (active && guard < 6) {
        if (isEditableNode(active)) return true;
        active = active.shadowRoot && active.shadowRoot.activeElement ? active.shadowRoot.activeElement : null;
        guard += 1;
      }
    } catch (_) { /* ignore */ }
    return false;
  }

  function isFShortcutKey(e) {
    if (!e) return false;
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
    const key = String(e.key || '').toLowerCase();
    return key === 'f' || e.code === 'KeyF';
  }

  function stopKeyEvent(e) {
    if (!e) return;
    if (typeof e.preventDefault === 'function') e.preventDefault();
    if (typeof e.stopPropagation === 'function') e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
  }

  function registerPriorityShortcutInterceptor() {
    let claimedF = false;
    let claimedFUntil = 0;

    const onKeyDown = (e) => {
      if (!isFShortcutKey(e)) {
        if (unifiedPlayer.active && typeof unifiedPlayer._handleActiveKeyDown === 'function') {
          unifiedPlayer._handleActiveKeyDown(e);
        }
        return;
      }
      // Typing inside Sub Stream's own Shadow DOM inputs (e.g. Subtitle Search): let the
      // character type normally, while preventing YouTube/site listeners from firing on F.
      if (
        (unifiedPlayer.shadow && isEditableNode(unifiedPlayer.shadow.activeElement)) ||
        (IS_TOP && topController.ui && topController.ui.shadow && isEditableNode(topController.ui.shadow.activeElement))
      ) {
        if (typeof e.stopPropagation === 'function') e.stopPropagation();
        if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();
        return;
      }
      if (isEditableEventTarget(e)) return;

      const isActiveNow = Boolean(unifiedPlayer.active || (IS_TOP && topController.takeoverActive));

      // Swallow key-repeat while F is held after we already claimed it.
      if (e.repeat) {
        if (claimedF && Date.now() < claimedFUntil) stopKeyEvent(e);
        return;
      }

      if (isActiveNow) {
        claimedF = true;
        claimedFUntil = Date.now() + 1200;
        stopKeyEvent(e);
        if (IS_TOP) topController.exitUnifiedPlayer();
        else unifiedPlayer.exit();
        return;
      }

      // Do not hijack F on non-video utility apps (Messenger, Gmail, etc.) or YouTube Shorts.
      if (isNonVideoAppHost() || isYouTubeShortsPage()) return;

      if (IS_TOP) {
        const target = topController.getBestVideoTarget();
        if (!target) return;
        claimedF = true;
        claimedFUntil = Date.now() + 1200;
        stopKeyEvent(e);
        topController.launchUnifiedPlayer();
        return;
      }

      const info = pickPrimaryVideoInfo();
      if (!info || !info.video) return;
      claimedF = true;
      claimedFUntil = Date.now() + 1200;
      stopKeyEvent(e);
      unifiedPlayer.enter(info.video, {
        requestFs: true,
        settings: overlayState.settings,
      });
    };

    const onFollowupKey = (e) => {
      if (unifiedPlayer.active && typeof unifiedPlayer._handleActiveKeyFollowup === 'function') {
        unifiedPlayer._handleActiveKeyFollowup(e);
      }
      if (!claimedF) return;
      if (Date.now() > claimedFUntil) {
        claimedF = false;
        return;
      }
      if (!isFShortcutKey(e)) return;
      stopKeyEvent(e);
      if (e.type === 'keyup') claimedF = false;
    };

    if (typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', onKeyDown, true);
      window.addEventListener('keypress', onFollowupKey, true);
      window.addEventListener('keyup', onFollowupKey, true);
    }
  }

  // =========================================================================
  // Boot
  // =========================================================================
  registerPriorityShortcutInterceptor();

  const bootRuntime = () => {
    if (IS_TOP) {
      topController.init();
    } else {
      initChildFrameWorker();
    }
  };
  if (document.readyState === 'loading' && typeof document.addEventListener === 'function') {
    document.addEventListener('DOMContentLoaded', bootRuntime, { once: true });
  } else {
    bootRuntime();
  }

  if (typeof globalThis !== 'undefined' && typeof globalThis.__SUB_STREAM_USERSCRIPT_TEST_HOOK__ === 'function') {
    globalThis.__SUB_STREAM_USERSCRIPT_TEST_HOOK__({
      VERSION,
      IS_TOP,
      FRAME_ID,
      PROTOCOL_KEY,
      parseTimestamp,
      parseSrt,
      parseVtt,
      parseSubtitleContent,
      decodeSubtitleBuffer,
      cleanCueText,
      extractPageSearchQuery,
      parseSubtitleCatSearchResults,
      parseSubtitleCatDetailOptions,
      searchSubtitleCat,
      inspectSubtitleCatResult,
      downloadSubtitleCatTrack,
      isCatalogCodeQuery,
      detectAutoSearchSource,
      extractSeasonEpisode,
      cleanMovieSearchQuery,
      searchCinemeta,
      fetchOpenSubtitlesV3,
      runUnifiedSubtitleSearch,
      isYouTubeHost,
      isYouTubeShortsPage,
      getYouTubeVideoId,
      getYouTubeCaptionTracks,
      parseYouTubeJson3Cues,
      buildYouTubeTimedTextUrl,
      fetchYouTubeCaptionTrack,
      readYouTubeDomCaptionText,
      detectQualityController,
      collectVideoStats,
      sniffedStreams,
      classifyMediaUrl,
      recordSniffedMediaUrl,
      sanitizeDownloadFilename,
      exportCuesToSrt,
      parseHlsPlaylist,
      resolveDownloadInfo,
      openYouTubeDownloader,
      loadResumeTime,
      saveResumeTime,
      clearResumeTime,
      activeHistoryPageUrl,
      setPendingResume,
      getPendingResumeForUrl,
      clearPendingResume,
      applyPendingResumeToVideo,
      resumeHistoryItem,
      normalizeHistoryUrl,
      recordWatchHistory,
      deleteHistoryEntry,
      clearAllHistoryEntries,
      getSortedHistoryList,
      mergeSyncPayloads,
      loadHistoryStore,
      loadSyncConfig,
      saveSyncConfig,
      encodePairingCode,
      decodePairingCode,
      createSyncGist,
      runCloudSyncNow,
      getNearestCuePreview,
      getActiveCues,
      getActiveSubtitle,
      formatDelaySeconds,
      subtitleDirection,
      sanitizeSettings,
      loadSettings,
      saveSettings,
      loadCachedSubtitle,
      saveCachedSubtitle,
      pickPrimaryVideoInfo,
      detectPlayerIframes,
      startOverlaySession,
      updateOverlaySession,
      stopOverlaySession,
      renderOverlayTick,
      overlayState,
      fsGestureState,
      unifiedPlayer,
      topController,
      reportChildVideoToTop,
    });
  }
})();
