// ==UserScript==
// @name         Sub Stream — Imported Subtitle Sync
// @namespace    jondereck.sub-stream
// @version      1.6.5
// @description  Import local .srt or .vtt subtitles or search Subtitle Cat directly in fullscreen, with player control-bar CC integration and fullscreen gestures on Edge Android and Desktop.
// @match        http://*/*
// @match        https://*/*
// @run-at       document-idle
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      www.subtitlecat.com
// @connect      subtitlecat.com
// ==/UserScript==

(function () {
  'use strict';

  // Prevent duplicate initialization in the same frame.
  if (window.__SUB_STREAM_IMPORTED_SYNC_LOADED__) return;
  window.__SUB_STREAM_IMPORTED_SYNC_LOADED__ = true;

  // =========================================================================
  // Constants & Configuration
  // =========================================================================
  const VERSION = '1.6.5';
  const SUBTITLE_CAT_BASE = 'https://www.subtitlecat.com';
  const SUBTITLE_CAT_LIMIT = 12;
  const SEARCH_LANGS = new Set(['en', 'tl', 'orig']);
  const PROTOCOL_KEY = '__subStreamImportedSync';
  const SETTINGS_KEY = 'substream.imported.settings.v1';
  const LAST_SUB_KEY = 'substream.imported.lastSub.v1';
  const OVERLAY_ID = 'sub-stream-imported-overlay';
  const OVERLAY_STYLE_ID = 'sub-stream-imported-overlay-style';
  const CUE_STYLE_ID = 'sub-stream-imported-cue-style';
  const FS_BAR_ID = 'sub-stream-imported-fs-bar';
  const FS_PLAYER_BTN_ID = 'sub-stream-imported-player-cc';
  const FS_HUD_ID = 'sub-stream-imported-fs-hud';
  const UI_HOST_ID = 'sub-stream-imported-ui-host';
  const LIGHT_FILE_INPUT_ID = 'sub-stream-imported-file-input';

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

  function defaultFontSize() {
    try {
      return window.innerWidth && window.innerWidth < 600 ? 22 : 28;
    } catch (_) {
      return 28;
    }
  }

  function defaultSettings() {
    return {
      settingsRev: 2,
      fontSize: defaultFontSize(),
      textColor: '#ffffff',
      position: 'bottom',
      backdrop: 'transparent', // 'transparent' (subtle shadow, no box) | 'box'
      gesturesEnabled: true,   // Fullscreen swipe brightness/volume + horizontal scrub + double-tap 10s
      searchLang: 'en',        // 'en' | 'tl' | 'orig'
      delayMs: 0,
      pillMode: 'auto', // 'auto' | 'always' | 'hidden'
      pillHidden: false, // backward compatibility with v1.0
      pillSide: 'right',
      pillTopPct: 74,
    };
  }

  function currentPageKey() {
    try {
      const loc = window.location || {};
      return `${loc.origin || ''}${loc.pathname || ''}${loc.search || ''}`;
    } catch (_) {
      return '';
    }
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
      delayMs: Math.round(clamp(src.delayMs, MIN_DELAY_MS, MAX_DELAY_MS, base.delayMs)),
      pillMode,
      pillHidden: pillMode === 'hidden',
      pillSide: src.pillSide === 'left' ? 'left' : 'right',
      pillTopPct: clamp(src.pillTopPct, 8, 88, base.pillTopPct),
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

  function loadCachedSubtitle() {
    const cached = storeGetJson(LAST_SUB_KEY, null);
    if (!cached || typeof cached !== 'object' || !cached.fileName || typeof cached.text !== 'string') {
      return null;
    }
    return cached;
  }

  function saveCachedSubtitle(fileName, text, options = {}) {
    if (!fileName || typeof text !== 'string') return false;
    if (text.length > MAX_CACHED_SUB_BYTES) return false;
    return storeSetJson(LAST_SUB_KEY, {
      fileName: String(fileName),
      text,
      pageKey: options.pageKey !== undefined ? String(options.pageKey) : currentPageKey(),
      autoSync: options.autoSync !== undefined ? Boolean(options.autoSync) : true,
      savedAt: Date.now(),
    });
  }

  function updateCachedSubtitleFlags(partial) {
    const existing = loadCachedSubtitle();
    if (!existing) return false;
    return storeSetJson(LAST_SUB_KEY, { ...existing, ...(partial || {}) });
  }

  function clearCachedSubtitle() {
    return storeSetRaw(LAST_SUB_KEY, '');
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

  function gmFetchText(url, timeoutMs = 12000) {
    return new Promise((resolve, reject) => {
      if (typeof GM_xmlhttpRequest === 'function') {
        try {
          GM_xmlhttpRequest({
            method: 'GET',
            url,
            timeout: timeoutMs,
            headers: { Accept: 'text/html,text/plain,*/*' },
            onload(res) {
              if (res.status >= 200 && res.status < 300) {
                resolve(String(res.responseText || ''));
              } else {
                reject(new Error(`Subtitle Cat returned HTTP ${res.status}.`));
              }
            },
            onerror() {
              reject(new Error('Network error reaching Subtitle Cat.'));
            },
            ontimeout() {
              reject(new Error('Timed out reaching Subtitle Cat.'));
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
    const text = await gmFetchText(track.url);
    const fileName = track.fileName || 'subtitlecat.srt';
    const cues = parseSubtitleContent(fileName, text);
    if (!cues.length) throw new Error('Downloaded subtitle contained no valid cues.');
    return { fileName, text, cues };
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
      const meta = `${src} ${frame.id || ''} ${frame.className || ''} ${frame.getAttribute('name') || ''}`;
      const looksEmbedSrc = /embed|player|stream|voe|dood|lulu|vid|watch|filemoon|mixdrop|mp4|sb|jk|roshy|jav/i.test(meta);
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
        '.jwplayer, .video-js, .plyr, .dplayer, .artplayer-app, .fluid_video_wrapper, #player, #video-player, .video-player, .player-container, .player-wrap, .player-box, .embed-responsive, .embed-container, .embed-player, .video-embed, .stream-box, [id*="player"], [class*="video-player"], [class*="stream-player"]'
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
    fsActivityCleanup: null,
    fsActivityIdleTimer: null,
    fsBarExpanded: false,
    fsBarHideTimer: null,
    fsSearchOpen: false,
    fsSearchQuery: '',
    fsSearchLoading: false,
    fsSearchStatus: '',
    fsSearchResults: [],
    fsSearchFallback: null, // { title, detailUrl, readyTracks }
    pageQueryHint: '',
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

  function currentOverlayHost(doc = activeDoc()) {
    const fs = getFullscreenElement(doc);
    if (fs && fs.tagName && fs.tagName.toLowerCase() === 'video') {
      return doc.documentElement || doc.body;
    }
    return fs || doc.documentElement || doc.body;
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
        opacity: 0 !important;
        pointer-events: none !important;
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

  // ---- Pure SVG Icon Factory (zero emojis, zero innerHTML) -----------------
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
    }
    return svg;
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

  function isElementVisiblyShown(el) {
    if (!el || !el.isConnected) return false;
    try {
      const style = window.getComputedStyle ? window.getComputedStyle(el) : null;
      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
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
      if (!isElementVisiblyShown(btn)) continue;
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
      if (!parent || !isElementVisiblyShown(parent) || parent === fs || parent.tagName === 'BODY' || parent.tagName === 'HTML') continue;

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
          if (!isElementVisiblyShown(bar)) continue;
          const before = spec.before && typeof bar.querySelector === 'function' ? bar.querySelector(spec.before) : null;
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
      if (detail.picked) {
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
      overlayState.fsSearchStatus = `${subtitleCatLangLabel(pref)} is not pre-generated yet. Pick an available track or open Subtitle Cat:`;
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
    const doc = activeDoc();
    const fs = getFullscreenElement(doc);
    // Show inside fullscreen containers whenever a video exists (top frame OR child iframe),
    // even before subtitles are loaded, so users can search/load directly in fullscreen!
    const isContainerFs = Boolean(fs && fs.tagName && fs.tagName.toLowerCase() !== 'video');
    const shouldShow = isContainerFs && (overlayState.active || Boolean(pickPrimaryVideoInfo()));
    if (!shouldShow) {
      removeFsBar();
      return;
    }
    ensureOverlayStyles(doc);

    // Prefer injecting the CC button directly into the player's own control bar so it
    // automatically hides and reveals in sync with the player's controls!
    const controlTarget = findPlayerControlBar(fs);
    overlayState.fsDockedToPlayer = Boolean(controlTarget);

    if (controlTarget) {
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
          renderFsBar();
          if (overlayState.fsBarExpanded) scheduleFsBarCollapse();
        });
        if (controlTarget.before && typeof controlTarget.bar.insertBefore === 'function') {
          controlTarget.bar.insertBefore(playerBtn, controlTarget.before);
        } else {
          controlTarget.bar.appendChild(playerBtn);
        }
        overlayState.fsPlayerBtnEl = playerBtn;
      }
      overlayState.fsPlayerBtnEl.classList.toggle('ss-active', Boolean(overlayState.active));

      // When docked inside player controls and collapsed, remove floating popover completely.
      if (!overlayState.fsBarExpanded) {
        if (overlayState.fsBarEl) {
          overlayState.fsBarEl.remove();
          overlayState.fsBarEl = null;
        }
        return;
      }
    } else if (overlayState.fsPlayerBtnEl) {
      overlayState.fsPlayerBtnEl.remove();
      overlayState.fsPlayerBtnEl = null;
    }

    if (!overlayState.fsBarEl || !overlayState.fsBarEl.isConnected || overlayState.fsBarEl.parentNode !== fs) {
      if (overlayState.fsBarEl) overlayState.fsBarEl.remove();
      const bar = doc.createElement('div');
      bar.id = FS_BAR_ID;
      fs.appendChild(bar);
      overlayState.fsBarEl = bar;
      if (!controlTarget) bindFsActivitySync(fs);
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
    }

    const closeBtn = doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close');
    closeBtn.appendChild(createSvgIcon(doc, 'close', 16));
    closeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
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

  function ensureFsBarAlive() {
    const fs = getFullscreenElement();
    if (!fs || !fs.tagName || fs.tagName.toLowerCase() === 'video') return;
    const playerBtnLost = overlayState.fsDockedToPlayer && (!overlayState.fsPlayerBtnEl || !overlayState.fsPlayerBtnEl.isConnected);
    const barLost = !overlayState.fsDockedToPlayer && (!overlayState.fsBarEl || !overlayState.fsBarEl.isConnected);
    if (playerBtnLost || barLost) {
      renderFsBar();
    }
  }

  function renderOverlayTick() {
    if (!overlayState.active) return;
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
    if (overlayState.renderLoopId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(overlayState.renderLoopId);
      overlayState.renderLoopId = null;
    }
    if (overlayState.videoEventCleanup) {
      overlayState.videoEventCleanup();
      overlayState.videoEventCleanup = null;
    }
    hideOverlayText();
    removeFsBar();
    if (overlayState.overlayEl) {
      overlayState.overlayEl.remove();
      overlayState.overlayEl = null;
      overlayState.textEl = null;
    }
    overlayState.trackedVideo = null;
    overlayState.trackedDoc = document;
    overlayState.nativeTrack = null;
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
    if (!fs || !fs.tagName || fs.tagName.toLowerCase() === 'video') return;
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
    const isContainerFs = Boolean(fs && fs.tagName && fs.tagName.toLowerCase() !== 'video');
    const latestSettings = loadSettings();
    const enabled = overlayState.settings.gesturesEnabled !== false && latestSettings.gesturesEnabled !== false;

    if (!isContainerFs) {
      detachFullscreenGestures();
      resetVideoBrightness();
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

      const stepS = finishedSide === 'left' ? -10 : 10;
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
    if (IS_TOP && topController.ui && topController.ui.host) {
      const fs = getFullscreenElement(document);
      const targetRoot = (fs && fs.tagName && fs.tagName.toLowerCase() !== 'video')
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
          if (data.searchLang && SEARCH_LANGS.has(data.searchLang)) {
            overlayState.settings = sanitizeSettings({ ...overlayState.settings, searchLang: data.searchLang });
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
      }
    });

    const onMediaActivity = () => reportChildVideoToTop(true);
    document.addEventListener('play', onMediaActivity, true);
    document.addEventListener('playing', onMediaActivity, true);
    document.addEventListener('loadedmetadata', onMediaActivity, true);
    document.addEventListener('canplay', onMediaActivity, true);

    if (typeof MutationObserver === 'function') {
      let mutTimer = null;
      const observer = new MutationObserver(() => {
        if (mutTimer) return;
        mutTimer = setTimeout(() => {
          mutTimer = null;
          reportChildVideoToTop(false);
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

    // 2-finger quick tap inside fullscreen iframe opens fullscreen CC controls anytime
    let childTwoFinger = null;
    document.addEventListener('touchstart', (e) => {
      if (!e.touches || !getFullscreenElement(document)) return;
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
      } else {
        childTwoFinger = null;
      }
    }, { passive: true });
    document.addEventListener('touchmove', (e) => {
      if (!childTwoFinger || !e.touches || e.touches.length !== 2) return;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const d0 = Math.hypot((Number(t0 && t0.clientX) || 0) - childTwoFinger.x0, (Number(t0 && t0.clientY) || 0) - childTwoFinger.y0);
      const d1 = Math.hypot((Number(t1 && t1.clientX) || 0) - childTwoFinger.x1, (Number(t1 && t1.clientY) || 0) - childTwoFinger.y1);
      if (d0 > 18 || d1 > 18) childTwoFinger.moved = true;
    }, { passive: true });
    document.addEventListener('touchend', (e) => {
      if (!childTwoFinger) return;
      if (e.touches && e.touches.length > 0) return;
      const ok = !childTwoFinger.moved && (Date.now() - childTwoFinger.time) < 320;
      childTwoFinger = null;
      if (ok && getFullscreenElement(document)) {
        overlayState.fsBarExpanded = true;
        renderFsBar();
        scheduleFsBarCollapse();
      }
    }, { passive: true });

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
    drawerOpen: false,
    drawerOpenedAt: 0,
    sheetSearchOpen: false,
    sheetSearchQuery: '',
    sheetSearchLoading: false,
    sheetSearchStatus: '',
    sheetSearchResults: [],
    sheetSearchFallback: null,
    statusMessage: 'Load an .srt or .vtt subtitle file to start.',
    statusKind: 'idle',       // 'idle' | 'ok' | 'error'
    ui: null,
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
      this.setStatus('Saved subtitle cleared.', 'idle');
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

    async runSheetSearch(queryInput) {
      const q = String(queryInput != null ? queryInput : this.sheetSearchQuery).trim();
      this.sheetSearchQuery = q;
      this.sheetSearchFallback = null;
      if (!q) {
        this.sheetSearchStatus = 'Enter a movie code or title.';
        this.sheetSearchResults = [];
        this.renderUi();
        return;
      }
      this.sheetSearchLoading = true;
      this.sheetSearchStatus = `Searching Subtitle Cat for "${q}"...`;
      this.renderUi();
      try {
        const res = await searchSubtitleCat(q);
        this.sheetSearchResults = res.results || [];
        this.sheetSearchStatus = this.sheetSearchResults.length
          ? `${this.sheetSearchResults.length} match(es) found. Tap one to sync.`
          : `No subtitles found for "${q}".`;
      } catch (err) {
        this.sheetSearchResults = [];
        this.sheetSearchStatus = err && err.message ? err.message : 'Subtitle Cat search failed.';
      } finally {
        this.sheetSearchLoading = false;
        this.renderUi();
      }
    },

    async selectSheetSearchResult(result) {
      const pref = this.settings.searchLang || 'en';
      this.sheetSearchLoading = true;
      this.sheetSearchFallback = null;
      this.sheetSearchStatus = `Checking tracks for ${result.title}...`;
      this.renderUi();
      try {
        const detail = await inspectSubtitleCatResult(result, pref);
        if (detail.picked) {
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
        this.sheetSearchStatus = `${subtitleCatLangLabel(pref)} is not pre-generated yet. Pick an available track or open Subtitle Cat:`;
      } catch (err) {
        this.sheetSearchStatus = err && err.message ? err.message : 'Could not fetch subtitle details.';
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
      if (this.ui && this.ui.host && this.ui.host.isConnected) return this.ui;
      const mountRoot = document.documentElement || document.body;
      if (!mountRoot) return null;

      const existing = document.getElementById(UI_HOST_ID);
      if (existing) existing.remove();

      const host = document.createElement('div');
      host.id = UI_HOST_ID;
      host.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;z-index:2147483647;pointer-events:none;';
      const shadow = host.attachShadow({ mode: 'open' });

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
          gap: 6px;
          min-width: 48px;
          height: 48px;
          padding: 0 13px;
          border-radius: 999px;
          border: 1px solid rgba(53, 223, 134, 0.42);
          background: rgba(8, 16, 15, 0.92);
          color: var(--text);
          font-size: 14px;
          font-weight: 700;
          letter-spacing: 0.03em;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.52);
          backdrop-filter: blur(8px);
          -webkit-backdrop-filter: blur(8px);
          cursor: pointer;
          opacity: 1;
          transition: opacity 220ms ease, transform 140ms ease, border-color 180ms ease;
          touch-action: none;
        }
        .ss-pill.dimmed { opacity: 0.48; }
        .ss-pill:hover { opacity: 1; }
        .ss-pill.dragging { transition: none; transform: scale(1.06); opacity: 1; }
        .ss-pill-dot {
          width: 8px;
          height: 8px;
          border-radius: 50%;
          background: var(--muted-soft);
          flex: 0 0 8px;
        }
        .ss-pill.active {
          border-color: var(--accent);
          box-shadow: 0 10px 30px rgba(53, 223, 134, 0.25), 0 6px 18px rgba(0, 0, 0, 0.5);
        }
        .ss-pill.active .ss-pill-dot {
          background: var(--accent);
          box-shadow: 0 0 8px var(--accent);
        }
        .ss-pill.armed .ss-pill-dot {
          background: #ffd166;
          box-shadow: 0 0 8px #ffd166;
        }

        .ss-backdrop {
          position: fixed;
          top: 0; left: 0; right: 0; bottom: 0;
          z-index: 2147483647;
          pointer-events: auto;
          background: rgba(2, 6, 5, 0.62);
          backdrop-filter: blur(3px);
          -webkit-backdrop-filter: blur(3px);
          display: flex;
          align-items: flex-end;
          justify-content: center;
          padding: 0;
        }
        .ss-sheet {
          width: 100%;
          max-width: 460px;
          max-height: 84dvh;
          overflow-y: auto;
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
        }
        .ss-search-row { display: flex; align-items: center; gap: 6px; }
        .ss-text-input {
          flex: 1 1 auto; min-width: 0; min-height: 42px; padding: 6px 10px;
          border-radius: 10px; border: 1px solid var(--stroke-strong);
          background: #060d0c; color: var(--text); font-size: 16px;
        }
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
        .ss-footer {
          display: flex; align-items: center; justify-content: space-between;
          padding-top: 2px; font-size: 12px; color: var(--muted-soft);
        }
      `;

      // Floating CC Pill
      const pill = h('button', {
        type: 'button',
        className: 'ss-pill',
        id: 'ssPill',
        'aria-label': 'Open Sub Stream Imported Sync',
        hidden: true,
      }, [
        h('span', { className: 'ss-pill-dot', 'aria-hidden': 'true' }),
        h('span', { text: 'CC' }),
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
      const statusText = h('p', { className: 'ss-status-text', id: 'ssStatusText', text: 'Load an .srt or .vtt subtitle file to start.' });
      const rescanBtn = h('button', { type: 'button', className: 'ss-link-btn', id: 'ssRescanBtn', text: 'Rescan' });
      const heroCard = h('section', { className: 'ss-card' }, [
        toggleBtn,
        h('div', { className: 'ss-status-row' }, [statusText, rescanBtn]),
      ]);

      // Subtitle File Card (real button triggers Light DOM <input type="file"> + inline Subtitle Cat finder)
      const cueCount = h('span', { className: 'ss-file-meta', id: 'ssCueCount', text: '0 cues' });
      const clearSubBtn = h('button', { type: 'button', className: 'ss-link-btn', id: 'ssClearSubBtn', text: 'Clear', hidden: true });
      const fileBtnLabel = h('span', { id: 'ssFileBtnLabel', text: 'Choose .srt or .vtt file' });
      const filePickBtn = h('button', { type: 'button', className: 'ss-file-btn', id: 'ssFilePickBtn' }, [fileBtnLabel]);
      const toggleSearchBtn = h('button', { type: 'button', className: 'ss-ghost-btn', id: 'ssToggleSearchBtn', text: 'Find Subtitle (Subtitle Cat)' });
      const searchInput = h('input', {
        type: 'search',
        className: 'ss-text-input',
        id: 'ssSheetSearchInput',
        placeholder: 'Code or movie title...',
        'aria-label': 'Subtitle Cat search query',
      });
      const searchGoBtn = h('button', { type: 'button', className: 'ss-search-go', id: 'ssSheetSearchGoBtn', text: 'Find' });
      const searchLangButtons = [
        { label: 'EN', lang: 'en' },
        { label: 'FIL', lang: 'tl' },
        { label: 'ORIG', lang: 'orig' },
      ].map((item) => h('button', { type: 'button', dataset: { searchLang: item.lang }, text: item.label }));
      const searchStatus = h('div', { className: 'ss-file-meta', id: 'ssSheetSearchStatus', text: '' });
      const searchFallbackRow = h('div', { className: 'ss-chip-row', id: 'ssSheetSearchFallback', hidden: true });
      const searchResultsBox = h('div', { className: 'ss-search-results', id: 'ssSheetSearchResults', hidden: true });
      const searchPanel = h('div', { className: 'ss-search-box', id: 'ssSheetSearchPanel', hidden: true }, [
        h('div', { className: 'ss-search-row' }, [searchInput, searchGoBtn]),
        h('div', { className: 'ss-segment', role: 'group', 'aria-label': 'Preferred subtitle language' }, searchLangButtons),
        searchStatus,
        searchFallbackRow,
        searchResultsBox,
      ]);
      const fileMeta = h('div', { className: 'ss-file-meta', id: 'ssFileMeta', text: 'Opens phone Files manager (.srt / .vtt).' });
      const resumeCachedBtn = h('button', { type: 'button', className: 'ss-ghost-btn', id: 'ssResumeCachedBtn', hidden: true });
      const fileCard = h('section', { className: 'ss-card' }, [
        h('div', { className: 'ss-row-between' }, [
          h('span', { className: 'ss-card-title', text: 'Subtitle File' }),
          h('div', { style: 'display:flex;align-items:center;gap:6px;' }, [cueCount, clearSubBtn]),
        ]),
        filePickBtn,
        toggleSearchBtn,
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
      const pillModeButtons = [
        { label: 'Auto', pillMode: 'auto' },
        { label: 'Always', pillMode: 'always' },
        { label: 'Hidden', pillMode: 'hidden' },
      ].map((item) => h('button', { type: 'button', dataset: { pillMode: item.pillMode }, text: item.label }));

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
          h('span', { className: 'ss-card-title', text: 'Floating CC Button' }),
        ]),
        h('div', { className: 'ss-segment', role: 'group', 'aria-label': 'Floating CC button visibility' }, pillModeButtons),
      ]);

      const footer = h('footer', { className: 'ss-footer' }, [
        h('span', { text: '2-finger tap anywhere to open on mobile' }),
        h('span', { text: 'v' + VERSION }),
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
        heroCard,
        fileCard,
        timingCard,
        displayCard,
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
        rescanBtn,
        statusText,
        cueCount,
        clearSubBtn,
        fileBtnLabel,
        filePickBtn,
        toggleSearchBtn,
        searchPanel,
        searchInput,
        searchGoBtn,
        searchLangButtons,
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
        pillModeButtons,
        nudgeButtons,
      };

      this.bindUiEvents();
      this.positionPill();
      return this.ui;
    },

    positionPill() {
      if (!this.ui || !this.ui.pill) return;
      const pill = this.ui.pill;
      pill.style.top = this.settings.pillTopPct + 'vh';
      if (this.settings.pillSide === 'left') {
        pill.style.left = '12px';
        pill.style.right = 'auto';
      } else {
        pill.style.right = '12px';
        pill.style.left = 'auto';
      }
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
          ui.pill.classList.add('dragging');
        }
        if (!dragging) return;
        const vw = window.innerWidth || 360;
        const vh = window.innerHeight || 640;
        const nextLeft = clamp(startRect.left + dx, 8, Math.max(8, vw - startRect.width - 8), 8);
        const nextTop = clamp(startRect.top + dy, 20, Math.max(20, vh - startRect.height - 20), 20);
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
          justDragged = true;
          ui.pill.classList.remove('dragging');
          if (!cancelled) {
            const rect = ui.pill.getBoundingClientRect();
            const vw = window.innerWidth || 360;
            const vh = window.innerHeight || 640;
            const side = (rect.left + rect.width / 2) < vw / 2 ? 'left' : 'right';
            const topPct = clamp((rect.top / vh) * 100, 8, 88, 74);
            this.persistSettings({ pillSide: side, pillTopPct: Math.round(topPct) });
          }
          this.positionPill();
          this.wakePill();
        }
      };

      ui.pill.addEventListener('pointerup', (e) => finishPillDrag(e, false));
      ui.pill.addEventListener('pointercancel', (e) => finishPillDrag(e, true));

      // Open drawer on `click` (never `pointerup`) to eliminate mobile ghost-click tap-through
      // onto the backdrop and stop streaming site click-hijackers from stealing CC taps.
      ui.pill.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (justDragged) {
          justDragged = false;
          return;
        }
        this.setDrawerOpen(!this.drawerOpen);
      });

      ui.backdrop.addEventListener('click', (e) => {
        if (e.target !== ui.backdrop) return;
        if (Date.now() - this.drawerOpenedAt < 650) return;
        this.setDrawerOpen(false);
      });
      ui.closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.setDrawerOpen(false);
      });
      ui.clearSubBtn.addEventListener('click', () => this.clearLoadedSubtitle());

      ui.toggleBtn.addEventListener('click', () => {
        if (this.syncActive || this.armedWaitingForVideo) this.stopSync();
        else this.startSync();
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
      for (const btn of ui.searchLangButtons) {
        btn.addEventListener('click', () => this.setSearchLang(btn.dataset.searchLang));
      }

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

      for (const btn of ui.pillModeButtons) {
        btn.addEventListener('click', () => this.setPillMode(btn.dataset.pillMode));
      }
    },

    renderUi() {
      const target = this.getBestVideoTarget();
      const hasVideo = Boolean(target);
      const hasPresence = hasVideo || this.hasPlayerPresence() || this.cues.length > 0;
      if (hasPresence) this.everSawPlayer = true;
      const pillMode = this.settings.pillMode;

      const hasVisibleFsControl = Boolean(
        (overlayState.fsPlayerBtnEl && overlayState.fsPlayerBtnEl.isConnected) ||
        (overlayState.fsBarEl && overlayState.fsBarEl.isConnected)
      );
      const isDockedInFs = Boolean(getFullscreenElement(document) && hasVisibleFsControl);
      const wantPill =
        !this.drawerOpen &&
        !isDockedInFs &&
        pillMode !== 'hidden' &&
        (pillMode === 'always' || hasPresence || this.everSawPlayer || this.syncActive || this.armedWaitingForVideo);

      const needUiMount = wantPill || this.drawerOpen || this.syncActive || this.armedWaitingForVideo;
      if (!needUiMount && !this.ui) return;

      const ui = this.ensureUi();
      if (!ui) return;

      ui.pill.hidden = !wantPill;
      ui.pill.classList.toggle('active', this.syncActive);
      ui.pill.classList.toggle('armed', !this.syncActive && this.armedWaitingForVideo);
      if (wantPill) this.wakePill();

      ui.backdrop.hidden = !this.drawerOpen;
      if (!this.drawerOpen) return;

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

      ui.statusText.textContent = this.statusMessage;
      ui.statusText.className = 'ss-status-text ' + (this.statusKind || 'idle');

      ui.cueCount.textContent = `${this.cues.length} cues`;
      ui.clearSubBtn.hidden = !this.cues.length;
      ui.fileBtnLabel.textContent = this.fileName ? 'Change subtitle file' : 'Choose .srt or .vtt file';
      ui.toggleSearchBtn.textContent = this.sheetSearchOpen ? 'Hide Subtitle Search' : 'Find Subtitle (Subtitle Cat)';
      ui.searchPanel.hidden = !this.sheetSearchOpen;
      if (this.sheetSearchOpen) {
        if (ui.shadow.activeElement !== ui.searchInput) {
          ui.searchInput.value = this.sheetSearchQuery;
        }
        ui.searchGoBtn.disabled = this.sheetSearchLoading;
        ui.searchGoBtn.textContent = this.sheetSearchLoading ? '...' : 'Find';
        for (const btn of ui.searchLangButtons) {
          btn.classList.toggle('active', btn.dataset.searchLang === this.settings.searchLang);
        }
        ui.searchStatus.textContent = this.sheetSearchStatus;

        ui.searchFallbackRow.textContent = '';
        if (this.sheetSearchFallback) {
          ui.searchFallbackRow.hidden = false;
          for (const track of this.sheetSearchFallback.readyTracks.slice(0, 6)) {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'ss-ghost-btn';
            chip.textContent = track.label;
            chip.addEventListener('click', () => this.loadSheetSearchTrack(track));
            ui.searchFallbackRow.appendChild(chip);
          }
          const openPageBtn = document.createElement('button');
          openPageBtn.type = 'button';
          openPageBtn.className = 'ss-link-btn';
          openPageBtn.textContent = 'Open Subtitle Cat';
          openPageBtn.addEventListener('click', () => {
            try { window.open(this.sheetSearchFallback.detailUrl, '_blank', 'noopener'); } catch (_) { /* ignore */ }
          });
          ui.searchFallbackRow.appendChild(openPageBtn);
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
        ? `Saved locally: ${this.fileName}`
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
      for (const btn of ui.pillModeButtons) {
        btn.classList.toggle('active', btn.dataset.pillMode === pillMode);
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
              // Push auto-detected movie code/title down to the player iframe for fullscreen Search!
              const queryHint = extractPageSearchQuery();
              if (queryHint) {
                postToFrame(event.source, {
                  type: 'frame:page-meta',
                  frameId: data.frameId,
                  queryHint,
                  searchLang: this.settings.searchLang,
                });
              }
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
                  this.setStatus(`Syncing ${cues.length} cues (saved locally).`, 'ok');
                }
              } catch (_) { /* ignore */ }
            }
            break;
          }
        }
      });

      const scanVideos = () => {
        if (!this.tryAttachArmedSession()) this.renderUi();
      };
      document.addEventListener('play', scanVideos, true);
      document.addEventListener('playing', scanVideos, true);
      document.addEventListener('loadedmetadata', scanVideos, true);
      document.addEventListener('canplay', scanVideos, true);

      if (typeof MutationObserver === 'function') {
        let mutTimer = null;
        const observer = new MutationObserver(() => {
          if (mutTimer) return;
          mutTimer = setTimeout(() => {
            mutTimer = null;
            this.pingAllChildIframes();
            scanVideos();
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
        if (fs && fs.tagName && fs.tagName.toLowerCase() !== 'video') {
          overlayState.fsBarExpanded = true;
          renderFsBar();
          scheduleFsBarCollapse();
          return;
        }
        if (!this.drawerOpen) {
          this.everSawPlayer = true;
          this.setDrawerOpen(true);
        }
      };

      document.addEventListener('touchstart', (e) => {
        if (!e.touches) return;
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
        } else {
          twoFingerStart = null;
        }
      }, { passive: true });

      document.addEventListener('touchmove', (e) => {
        if (!twoFingerStart || !e.touches || e.touches.length !== 2) return;
        const t0 = e.touches[0];
        const t1 = e.touches[1];
        const d0 = Math.hypot((Number(t0 && t0.clientX) || 0) - twoFingerStart.x0, (Number(t0 && t0.clientY) || 0) - twoFingerStart.y0);
        const d1 = Math.hypot((Number(t1 && t1.clientX) || 0) - twoFingerStart.x1, (Number(t1 && t1.clientY) || 0) - twoFingerStart.y1);
        if (d0 > 18 || d1 > 18) twoFingerStart.moved = true;
      }, { passive: true });

      document.addEventListener('touchend', (e) => {
        if (!twoFingerStart) return;
        const remaining = e.touches ? e.touches.length : 0;
        if (remaining > 0) return;
        const elapsed = Date.now() - twoFingerStart.time;
        const wasTap = !twoFingerStart.moved && elapsed < 320;
        twoFingerStart = null;
        if (wasTap) openViaMultiFingerTap();
      }, { passive: true });

      if (typeof GM_registerMenuCommand === 'function') {
        try {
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
          GM_registerMenuCommand('Show Floating CC Button', () => {
            try {
              this.everSawPlayer = true;
              this.setPillMode('always');
              this.setDrawerOpen(false);
              const ui = this.ensureUi();
              if (ui && ui.pill) {
                ui.pill.hidden = false;
                this.wakePill();
              }
            } catch (err) {
              console.error('[Sub Stream] Show CC button failed:', err);
            }
          });
        } catch (_) { /* ignore */ }
      }

      this.restoreSubtitleForCurrentPage();
      this.renderUi();
      this.pingAllChildIframes();
      setInterval(() => {
        this.pruneRemoteFrames();
        this.pingAllChildIframes();
        scanVideos();
      }, 2500);
    },
  };

  // =========================================================================
  // Boot
  // =========================================================================
  if (IS_TOP) {
    topController.init();
  } else {
    initChildFrameWorker();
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
      topController,
      reportChildVideoToTop,
    });
  }
})();
