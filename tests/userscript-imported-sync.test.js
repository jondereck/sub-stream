const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const USERSCRIPT_PATH = path.resolve(__dirname, '../userscript/sub-stream-imported-sync.user.js');
const USERSCRIPT_SOURCE = fs.readFileSync(USERSCRIPT_PATH, 'utf8');

function test(name, fn) {
  return Promise.resolve()
    .then(fn)
    .then(() => console.log(`ok - ${name}`))
    .catch((error) => {
      console.error(`not ok - ${name}`);
      console.error(error);
      process.exitCode = 1;
    });
}

// Lightweight DOM & browser environment mock for Node vm tests
function createMockElement(tagName, doc) {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const styles = new Map();
  const children = [];

  let textVal = '';
  const el = {
    tagName: String(tagName || 'div').toUpperCase(),
    id: '',
    className: '',
    get textContent() { return textVal; },
    set textContent(v) {
      textVal = String(v == null ? '' : v);
      children.length = 0;
    },
    innerHTML: '',
    hidden: false,
    disabled: false,
    value: '',
    title: '',
    dataset: {},
    parentNode: null,
    isConnected: false,
    shadowRoot: null,
    children,
    style: new Proxy({}, {
      get(_target, prop) {
        if (prop === 'setProperty') return (k, v) => styles.set(k, String(v));
        if (prop === 'getPropertyValue') return (k) => styles.get(k) || '';
        return styles.get(String(prop)) || '';
      },
      set(_target, prop, val) {
        styles.set(String(prop), String(val));
        return true;
      },
    }),
    classList: {
      add(...names) { names.forEach((n) => classes.add(n)); },
      remove(...names) { names.forEach((n) => classes.delete(n)); },
      toggle(name, force) {
        const next = force === undefined ? !classes.has(name) : Boolean(force);
        if (next) classes.add(name);
        else classes.delete(name);
        return next;
      },
      contains(name) { return classes.has(name); },
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    appendChild(child) {
      if (child.parentNode && child.parentNode.removeChild) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = el;
      child.isConnected = true;
      children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      if (child.parentNode && child.parentNode.removeChild) {
        child.parentNode.removeChild(child);
      }
      child.parentNode = el;
      child.isConnected = true;
      const idx = ref ? children.indexOf(ref) : -1;
      if (idx === -1) children.push(child);
      else children.splice(idx, 0, child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx !== -1) children.splice(idx, 1);
      child.parentNode = null;
      child.isConnected = false;
      return child;
    },
    replaceChildren(...nodes) {
      for (const c of children.slice()) el.removeChild(c);
      for (const n of nodes) {
        if (n == null) continue;
        if (typeof n === 'string') el.textContent = n;
        else el.appendChild(n);
      }
    },
    remove() {
      if (el.parentNode && el.parentNode.removeChild) {
        el.parentNode.removeChild(el);
      }
      el.isConnected = false;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(event) {
      const list = listeners.get(event.type) || [];
      list.forEach((fn) => fn(event));
    },
    getBoundingClientRect() {
      return el._rect || { width: 0, height: 0, left: 0, top: 0 };
    },
    attachShadow() {
      const shadow = createMockShadowRoot(doc);
      el.shadowRoot = shadow;
      return shadow;
    },
    querySelector(sel) {
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        const search = (node) => {
          for (const c of node.children || []) {
            if (c.classList && c.classList.contains(cls)) return c;
            const nested = search(c);
            if (nested) return nested;
          }
          return null;
        };
        return search(el);
      }
      return null;
    },
    querySelectorAll(sel) {
      if (sel.startsWith('.')) {
        const cls = sel.slice(1);
        const out = [];
        const walk = (node) => {
          for (const c of node.children || []) {
            if (c.classList && c.classList.contains(cls)) out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      }
      if (sel === 'button, [role="button"]') {
        const out = [];
        const walk = (node) => {
          for (const c of node.children || []) {
            if (c.tagName === 'BUTTON' || c.getAttribute('role') === 'button') out.push(c);
            walk(c);
          }
        };
        walk(el);
        return out;
      }
      return [];
    },
  };
  return el;
}

function createMockShadowRoot() {
  const children = [];
  return {
    children,
    activeElement: null,
    get innerHTML() { return ''; },
    set innerHTML(_v) {
      throw new TypeError("Failed to set the 'innerHTML' property on 'ShadowRoot': This document requires 'TrustedHTML' assignment.");
    },
    appendChild(child) {
      child.parentNode = this;
      child.isConnected = true;
      children.push(child);
      return child;
    },
  };
}

function createMockVideo({ width = 1280, height = 720, paused = false, currentTime = 0, duration = 120 } = {}) {
  const tracks = [];
  const video = createMockElement('video');
  video.isConnected = true;
  video.paused = paused;
  video.ended = false;
  video.readyState = 4;
  video.currentTime = currentTime;
  video.duration = duration;
  video._rect = { width, height, left: 0, top: 0 };
  video._tracks = tracks;
  video.addTextTrack = (kind, label, lang) => {
    const cues = [];
    const track = {
      kind,
      label,
      lang,
      mode: 'showing',
      cues,
      addCue(cue) { cues.push(cue); },
      removeCue(cue) {
        const idx = cues.indexOf(cue);
        if (idx !== -1) cues.splice(idx, 1);
      },
    };
    tracks.push(track);
    return track;
  };
  return video;
}

function loadFrameSandbox({ isTop = true, simulateProxyMismatch = false, videos = [], iframes = [], gmStore = {}, gmXhrHandler = null, title = '', pathname = '/', topWindow = null, origin = 'https://example.com' } = {}) {
  const windowListeners = new Map();
  const docListeners = new Map();
  const registeredMenu = [];
  const docEl = createMockElement('html');
  docEl.isConnected = true;
  const headEl = createMockElement('head');
  headEl.isConnected = true;

  const doc = {
    title,
    documentElement: docEl,
    head: headEl,
    body: docEl,
    fullscreenElement: null,
    webkitFullscreenElement: null,
    createElement(tag) { return createMockElement(tag, doc); },
    createElementNS(_ns, tag) { return createMockElement(tag, doc); },
    createTextNode(text) { return { nodeType: 3, textContent: String(text || '') }; },
    getElementById(id) {
      const search = (node) => {
        if (node.id === id) return node;
        for (const c of node.children || []) {
          const found = search(c);
          if (found) return found;
        }
        return null;
      };
      return search(docEl) || search(headEl);
    },
    querySelector() { return null; },
    querySelectorAll(sel) {
      if (sel === 'video') return videos;
      if (sel === 'iframe') return iframes;
      if (sel.startsWith('#')) {
        const found = doc.getElementById(sel.slice(1));
        return found ? [found] : [];
      }
      return [];
    },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    dispatchEvent(event) {
      (docListeners.get(event.type) || []).forEach((fn) => fn(event));
    },
  };

  class MockVTTCue {
    constructor(startTime, endTime, text) {
      this.startTime = startTime;
      this.endTime = endTime;
      this.text = text;
      this.snapToLines = true;
      this.line = 'auto';
      this.position = 50;
      this.size = 100;
      this.align = 'center';
    }
  }

  let hookedApi = null;
  const win = {
    innerWidth: 390,
    innerHeight: 844,
    location: { origin, hostname: new URL(origin).hostname, pathname, search: '' },
    VTTCue: MockVTTCue,
    getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }),
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, []);
      windowListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = windowListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    postMessage(data, _origin) {
      // Simulate delivering message to THIS window
      const evt = { data, source: win._lastSender || null };
      (windowListeners.get('message') || []).forEach((fn) => fn(evt));
    },
    _receiveMessage(data, source) {
      const evt = { data, source };
      (windowListeners.get('message') || []).forEach((fn) => fn(evt));
    },
    _dispatchWindowEvent(type, evt = {}) {
      let stoppedImmediate = false;
      let stopped = false;
      let prevented = false;
      const eventObj = {
        type,
        preventDefault() { prevented = true; },
        stopPropagation() { stopped = true; },
        stopImmediatePropagation() { stoppedImmediate = true; stopped = true; },
        get defaultPrevented() { return prevented; },
        get _stopped() { return stopped; },
        get _stoppedImmediate() { return stoppedImmediate; },
        ...evt,
      };
      const listeners = (windowListeners.get(type) || []).slice();
      for (const fn of listeners) {
        if (stoppedImmediate) break;
        fn(eventObj);
      }
      return eventObj;
    },
  };
  win.self = win;
  win.top = isTop ? (simulateProxyMismatch ? {} : win) : topWindow;
  const rawWin = isTop ? { self: null, top: null } : { self: {}, top: topWindow };
  if (isTop) {
    rawWin.self = rawWin;
    rawWin.top = rawWin;
  }

  const sandbox = {
    window: win,
    unsafeWindow: rawWin,
    self: win,
    document: doc,
    location: win.location,
    TextDecoder,
    Uint8Array,
    URL,
    URLSearchParams,
    btoa: typeof btoa === 'function' ? btoa : (s) => Buffer.from(String(s), 'binary').toString('base64'),
    atob: typeof atob === 'function' ? atob : (s) => Buffer.from(String(s), 'base64').toString('binary'),
    console,
    Math,
    Date,
    Set,
    Map,
    Array,
    Number,
    String,
    Boolean,
    Object,
    Error,
    JSON,
    RegExp,
    setTimeout: (fn) => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    GM_getValue: (k, def) => (Object.prototype.hasOwnProperty.call(gmStore, k) ? gmStore[k] : def),
    GM_setValue: (k, v) => { gmStore[k] = v; },
    GM_registerMenuCommand: (label, fn) => { registeredMenu.push({ label, fn }); },
    GM_xmlhttpRequest: gmXhrHandler
      ? (opts) => {
        Promise.resolve().then(() => gmXhrHandler(opts));
      }
      : undefined,
    __SUB_STREAM_USERSCRIPT_TEST_HOOK__: (api) => { hookedApi = api; },
  };
  sandbox.globalThis = sandbox;

  vm.createContext(sandbox);
  vm.runInContext(USERSCRIPT_SOURCE, sandbox);
  assert.ok(hookedApi, 'Userscript test hook did not execute');

  return { api: hookedApi, win, doc, gmStore, registeredMenu };
}

(async function runAll() {
  await test('userscript header has required Tampermonkey metadata and omits @noframes/@require', () => {
    const headerMatch = USERSCRIPT_SOURCE.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/);
    assert.ok(headerMatch, 'Missing UserScript metadata block');
    const header = headerMatch[0];
    assert.ok(header.includes('@match        http://*/*'));
    assert.ok(header.includes('@match        https://*/*'));
    assert.ok(header.includes('@grant        GM_getValue'));
    assert.ok(header.includes('@grant        GM_setValue'));
    assert.ok(header.includes('@grant        GM_registerMenuCommand'));
    assert.ok(header.includes('@grant        GM_xmlhttpRequest'));
    assert.ok(header.includes('@connect      www.subtitlecat.com'));
    assert.ok(header.includes('@connect      subtitlecat.com'));
    assert.ok(!header.includes('@noframes'), 'Must NOT contain @noframes so cross-origin iframes work');
    assert.ok(!header.includes('@require'), 'Must be self-contained with no @require');
  });

  await test('SRT parsing strips BOM, HTML tags, ASS override tags, and sorts cues', () => {
    const { api } = loadFrameSandbox({ isTop: true });
    const srt = '\uFEFF2\r\n00:00:05,000 --> 00:00:07,500\r\n{\\an8}<i>Second line</i>\r\n\r\n1\r\n00:00:01,200 --> 00:00:03,400\r\n<font color="#fff">Hello &amp; welcome</font>\r\nworld';
    const cues = api.parseSrt(srt);
    assert.strictEqual(cues.length, 2);
    assert.strictEqual(cues[0].id, '1');
    assert.strictEqual(cues[0].startMs, 1200);
    assert.strictEqual(cues[0].endMs, 3400);
    assert.strictEqual(cues[0].text, 'Hello & welcome\nworld');
    assert.strictEqual(cues[1].id, '2');
    assert.strictEqual(cues[1].text, 'Second line');
  });

  await test('VTT parsing skips NOTE/STYLE blocks and supports short MM:SS.mmm timestamps', () => {
    const { api } = loadFrameSandbox({ isTop: true });
    const vtt = `WEBVTT

NOTE
This comment should be skipped

STYLE
::cue { color: yellow; }

intro
00:01.500 --> 00:03.250 align:center line:80%
First <b>cue</b>

00:00:04.000 --> 00:00:06.000
Second cue`;
    const cues = api.parseVtt(vtt);
    assert.strictEqual(cues.length, 2);
    assert.strictEqual(cues[0].id, 'intro');
    assert.strictEqual(cues[0].startMs, 1500);
    assert.strictEqual(cues[0].endMs, 3250);
    assert.strictEqual(cues[0].text, 'First cue');
    assert.strictEqual(cues[1].startMs, 4000);
    assert.strictEqual(cues[1].endMs, 6000);
  });

  await test('content sniffing parses SRT/VTT even when Android strips file extension', () => {
    const { api } = loadFrameSandbox({ isTop: true });
    const cues = api.parseSubtitleContent('document.txt', '1\n00:00:01,000 --> 00:00:02,000\nSniffed ok');
    assert.strictEqual(cues.length, 1);
    assert.strictEqual(cues[0].text, 'Sniffed ok');
  });

  await test('decodeSubtitleBuffer falls back to windows-1252 when non-UTF-8 bytes appear', () => {
    const { api } = loadFrameSandbox({ isTop: true });
    // "café" in windows-1252: 0x63 0x61 0x66 0xE9
    const bytes = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);
    const decoded = api.decodeSubtitleBuffer(bytes);
    assert.strictEqual(decoded, 'café');
  });

  await test('active cue lookup uses intuitive delay polarity (Earlier = negative, Later = positive) and joins overlapping cues', () => {
    const { api } = loadFrameSandbox({ isTop: true });
    const cues = [
      { id: '1', startMs: 5000, endMs: 7000, text: 'Speaker A' },
      { id: '2', startMs: 6000, endMs: 8000, text: 'Speaker B' },
    ];

    // No delay: at 4.5s nothing shows; at 5.0s Speaker A; at 6.5s both
    assert.strictEqual(api.getActiveSubtitle(cues, 4500, 0), null);
    assert.strictEqual(api.getActiveSubtitle(cues, 5000, 0).text, 'Speaker A');
    assert.strictEqual(api.getActiveSubtitle(cues, 6500, 0).text, 'Speaker A\nSpeaker B');

    // Earlier (-500ms): cue at 5.0s now appears at 4.5s video time
    assert.strictEqual(api.getActiveSubtitle(cues, 4500, -500).text, 'Speaker A');

    // Later (+500ms): cue at 5.0s does NOT appear at 5.0s yet, appears at 5.5s
    assert.strictEqual(api.getActiveSubtitle(cues, 5000, 500), null);
    assert.strictEqual(api.getActiveSubtitle(cues, 5500, 500).text, 'Speaker A');
  });

  await test('GM_getValue / GM_setValue persists settings and cached subtitle safely', () => {
    const gmStore = {};
    const { api } = loadFrameSandbox({ isTop: true, gmStore });
    api.saveSettings({ fontSize: 34, position: 'top', delayMs: -300, pillHidden: true });
    const loaded = api.loadSettings();
    assert.strictEqual(loaded.fontSize, 34);
    assert.strictEqual(loaded.position, 'top');
    assert.strictEqual(loaded.delayMs, -300);
    assert.strictEqual(loaded.pillHidden, true);

    assert.strictEqual(api.saveCachedSubtitle('ep01.srt', '1\n00:00:01,000 --> 00:00:02,000\nHi'), true);
    const cached = api.loadCachedSubtitle();
    assert.strictEqual(cached.fileName, 'ep01.srt');
    assert.ok(cached.text.includes('Hi'));

    // Reject oversized cache (> 2 MB)
    const huge = 'a'.repeat(2100 * 1024);
    assert.strictEqual(api.saveCachedSubtitle('huge.srt', huge), false);
  });

  await test('overlay renders DOM text normally and switches to native VTTCue when <video> itself is fullscreen', () => {
    const video = createMockVideo({ currentTime: 2.0 });
    const { api, doc } = loadFrameSandbox({ isTop: true, videos: [video] });
    const cues = [{ id: '1', startMs: 1000, endMs: 4000, text: 'Hello fullscreen' }];

    const startRes = api.startOverlaySession(cues, { fontSize: 26, position: 'bottom', delayMs: 0 });
    assert.strictEqual(startRes.ok, true);
    assert.strictEqual(api.overlayState.textEl.textContent, 'Hello fullscreen');
    assert.strictEqual(api.overlayState.overlayEl.classList.contains('ss-visible'), true);
    assert.strictEqual(api.overlayState.overlayEl.classList.contains('ss-backdrop-box'), false);
    assert.strictEqual(video._tracks.length, 0);

    // Optional soft box toggle applies class, transparent removes it
    api.updateOverlaySession(null, { backdrop: 'box' });
    assert.strictEqual(api.overlayState.overlayEl.classList.contains('ss-backdrop-box'), true);
    api.updateOverlaySession(null, { backdrop: 'transparent' });
    assert.strictEqual(api.overlayState.overlayEl.classList.contains('ss-backdrop-box'), false);

    // Enter native <video> fullscreen
    doc.fullscreenElement = video;
    doc.dispatchEvent({ type: 'fullscreenchange' });
    assert.strictEqual(api.overlayState.overlayEl.classList.contains('ss-visible'), false);
    assert.strictEqual(video._tracks.length, 1);
    assert.strictEqual(video._tracks[0].cues.length, 1);
    assert.strictEqual(video._tracks[0].cues[0].text, 'Hello fullscreen');
    assert.strictEqual(video._tracks[0].cues[0].line, 90);

    // Exit fullscreen -> clears native cue, restores DOM overlay
    doc.fullscreenElement = null;
    doc.dispatchEvent({ type: 'fullscreenchange' });
    assert.strictEqual(video._tracks[0].cues.length, 0);
    assert.strictEqual(api.overlayState.overlayEl.classList.contains('ss-visible'), true);

    api.stopOverlaySession();
    assert.strictEqual(api.overlayState.active, false);
  });

  await test('cross-origin iframe video discovery and top -> iframe postMessage sync flow works end-to-end', () => {
    const gmStore = {};
    // 1. Boot top frame (no local videos)
    const top = loadFrameSandbox({ isTop: true, videos: [], gmStore, origin: 'https://streaming-site.example' });
    assert.strictEqual(top.registeredMenu.length, 4);

    // Wire up child -> top postMessage proxy
    let childWinRef = null;
    const topProxyForChild = {
      postMessage(data) {
        top.win._receiveMessage(data, childWinRef);
      },
    };

    // 2. Boot cross-origin embedded player iframe containing a playing <video>
    const embeddedVideo = createMockVideo({ width: 960, height: 540, paused: false, currentTime: 10.0 });
    const child = loadFrameSandbox({
      isTop: false,
      videos: [embeddedVideo],
      gmStore: {},
      topWindow: topProxyForChild,
      origin: 'https://embed-player.other-origin.example',
    });
    childWinRef = {
      postMessage(data) {
        child.win._receiveMessage(data, top.win);
      },
    };

    // Child reports its video to top
    child.api.reportChildVideoToTop(true);

    const target = top.api.topController.getBestVideoTarget();
    assert.ok(target, 'Top frame should detect remote iframe video');
    assert.strictEqual(target.kind, 'remote');
    assert.strictEqual(target.frameId, child.api.FRAME_ID);

    // 3. Load subtitle in top frame -> auto-starts sync & forwards cues to child iframe
    top.api.topController.loadSubtitleText('movie.srt', '1\n00:00:09,000 --> 00:00:12,000\nEmbedded caption works!');
    assert.strictEqual(top.api.topController.syncActive, true);
    assert.strictEqual(child.api.overlayState.active, true);
    assert.strictEqual(child.api.overlayState.textEl.textContent, 'Embedded caption works!');

    // 4. Live delay nudge from top frame propagates to iframe immediately
    top.api.topController.nudgeDelay(2000); // +2.0s later -> cueTime = 10.0 - 2.0 = 8.0s (before 9.0s cue)
    assert.strictEqual(child.api.overlayState.settings.delayMs, 2000);
    assert.strictEqual(child.api.overlayState.textEl.textContent, '');

    // 5. Stop sync from top frame unmounts iframe overlay
    top.api.topController.stopSync();
    assert.strictEqual(child.api.overlayState.active, false);
    assert.strictEqual(top.api.topController.syncActive, false);
  });

  await test('v1.1 detects pre-play hidden JWPlayer <video>, player iframes, and auto-arms until Play', () => {
    // 1. Pre-play hidden JWPlayer <video> (width=0, height=0, paused=true)
    const hiddenJwVideo = createMockVideo({ width: 0, height: 0, paused: true, currentTime: 0, duration: 0 });
    hiddenJwVideo.readyState = 0;
    const jw = loadFrameSandbox({ isTop: true, videos: [hiddenJwVideo] });
    const info = jw.api.pickPrimaryVideoInfo();
    assert.ok(info, 'Pre-play hidden <video> should still be detected');
    assert.strictEqual(info.priority, 1);

    // 2. Top page has a player-sized iframe (before video is created inside iframe)
    const playerIframe = createMockElement('iframe');
    playerIframe.isConnected = true;
    playerIframe._rect = { width: 640, height: 360, left: 0, top: 0 };
    playerIframe.setAttribute('allowfullscreen', '');
    playerIframe.setAttribute('src', 'https://voe.sx/e/abc123');

    const top = loadFrameSandbox({ isTop: true, videos: [], iframes: [playerIframe] });
    assert.strictEqual(top.api.topController.hasPlayerPresence(), true);
    assert.strictEqual(top.api.topController.ui.pill.hidden, false);

    // 3. Loading subtitle before any <video> exists auto-arms -> auto-attaches when iframe reports <video>
    top.api.topController.loadSubtitleText('ep.srt', '1\n00:00:01,000 --> 00:00:05,000\nAuto attached!');
    assert.strictEqual(top.api.topController.armedWaitingForVideo, true);

    let childRef = null;
    const topProxy = { postMessage(data) { top.win._receiveMessage(data, childRef); } };
    const lateVideo = createMockVideo({ width: 854, height: 480, paused: false, currentTime: 2.0 });
    const child = loadFrameSandbox({ isTop: false, videos: [lateVideo], topWindow: topProxy });
    childRef = { postMessage(data) { child.win._receiveMessage(data, top.win); } };

    child.api.reportChildVideoToTop(true);
    assert.strictEqual(top.api.topController.armedWaitingForVideo, false);
    assert.strictEqual(top.api.topController.syncActive, true);
    assert.strictEqual(child.api.overlayState.active, true);
    assert.strictEqual(child.api.overlayState.textEl.textContent, 'Auto attached!');
  });

  await test('v1.1.2 works under Trusted Types CSP (zero innerHTML) and Tampermonkey window Proxy mismatch', () => {
    assert.ok(!USERSCRIPT_SOURCE.includes('.innerHTML'), 'Userscript must not use innerHTML');
    const video = createMockVideo({ width: 360, height: 202, paused: false });
    const top = loadFrameSandbox({ isTop: true, simulateProxyMismatch: true, videos: [video] });
    assert.strictEqual(top.api.IS_TOP, true);
    assert.ok(top.api.topController.ui, 'UI should mount cleanly under Trusted Types CSP');
    assert.strictEqual(top.api.topController.ui.pill.hidden, false);
  });

  await test('v1.2.0 triggers Light DOM file picker (no accept filter) on button click and keeps CC bar in iframe fullscreen', () => {
    const video = createMockVideo({ width: 390, height: 220, paused: false });
    const top = loadFrameSandbox({ isTop: true, videos: [video] });
    top.api.topController.setDrawerOpen(true);

    let clicked = false;
    const origCreate = top.doc.createElement.bind(top.doc);
    top.doc.createElement = (tag) => {
      const node = origCreate(tag);
      if (tag === 'input') {
        node.click = () => { clicked = true; };
      }
      return node;
    };

    top.api.topController.ui.filePickBtn.dispatchEvent({ type: 'click' });
    assert.strictEqual(clicked, true, 'Light DOM file input .click() must be invoked synchronously');
    const lightInput = top.doc.getElementById('sub-stream-imported-file-input');
    assert.ok(lightInput, 'File input must live in Light DOM for Android Edge');
    assert.strictEqual(lightInput.getAttribute('accept'), null, 'Must omit accept filter so Android shows .srt files');

    // Child iframe entering container fullscreen with a player control bar docks CC before subs load
    const fsContainer = createMockElement('div');
    fsContainer.isConnected = true;
    const jwBar = createMockElement('div');
    jwBar.classList.add('jw-button-container');
    fsContainer.appendChild(jwBar);
    const childVideo = createMockVideo({ width: 800, height: 450, paused: false });
    const child = loadFrameSandbox({ isTop: false, videos: [childVideo], topWindow: { postMessage() {} } });
    child.doc.fullscreenElement = fsContainer;
    child.doc.dispatchEvent({ type: 'fullscreenchange' });
    assert.ok(child.api.overlayState.fsPlayerBtnEl && child.api.overlayState.fsPlayerBtnEl.isConnected, 'Docked fullscreen CC button should mount in child iframe even before subs are loaded');
  });

  await test('v1.3.0 auto-restores saved subtitle on same-page refresh, supports fullscreen size/color controls, and prevents CC ghost-click/vanishing', () => {
    const gmStore = {};
    const vid1 = createMockVideo({ currentTime: 2.0 });
    const firstLoad = loadFrameSandbox({ isTop: true, videos: [vid1], gmStore, origin: 'https://watch.example', pathname: '/movie/dldss-596' });
    firstLoad.api.topController.loadSubtitleText('dldss-596.srt', '1\n00:00:01,000 --> 00:00:04,000\nPersisted line!');
    assert.strictEqual(firstLoad.api.topController.syncActive, true);

    // Refreshing the exact same video page auto-restores & auto-starts syncing!
    const vid2 = createMockVideo({ currentTime: 2.0 });
    const refreshed = loadFrameSandbox({ isTop: true, videos: [vid2], gmStore, origin: 'https://watch.example', pathname: '/movie/dldss-596' });
    assert.strictEqual(refreshed.api.topController.fileName, 'dldss-596.srt');
    assert.strictEqual(refreshed.api.topController.syncActive, true);
    assert.strictEqual(refreshed.api.overlayState.textEl.textContent, 'Persisted line!');
    assert.strictEqual(refreshed.api.loadCachedSubtitle().fileName, 'dldss-596.srt');

    // 2. Fullscreen docked CC opens popover with size (A+) and color swatch (#ffe44d) updating overlay + dynamic video::cue style
    const fsDiv = createMockElement('div');
    fsDiv.isConnected = true;
    const jwBar = createMockElement('div');
    jwBar.classList.add('jw-button-container');
    fsDiv.appendChild(jwBar);
    refreshed.doc.fullscreenElement = fsDiv;
    refreshed.doc.dispatchEvent({ type: 'fullscreenchange' });
    assert.ok(refreshed.api.overlayState.fsPlayerBtnEl, 'Docked fullscreen CC button should mount');
    // Expand popover by clicking docked CC button
    refreshed.api.overlayState.fsPlayerBtnEl.dispatchEvent({ type: 'click', stopPropagation() {} });
    const fsBar = refreshed.api.overlayState.fsBarEl;
    assert.ok(fsBar, 'Expanded fullscreen popover should mount');
    assert.strictEqual(fsBar.children.length, 2, 'Expanded fullscreen bar should have 2 rows (timing + size/color)');
    const row2 = fsBar.children[1];
    const startFontSize = refreshed.api.overlayState.settings.fontSize;
    const incBtn = row2.children[2]; // A+
    incBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(refreshed.api.overlayState.settings.fontSize, startFontSize + 2);
    const yellowSwatch = row2.children[4]; // #ffe44d (second swatch)
    yellowSwatch.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(refreshed.api.overlayState.settings.textColor, '#ffe44d');
    assert.strictEqual(refreshed.api.overlayState.overlayEl.style.getPropertyValue('--ss-text-color'), '#ffe44d');
    const cueStyle = refreshed.doc.getElementById('sub-stream-imported-cue-style');
    assert.ok(cueStyle && cueStyle.textContent.includes('#ffe44d'), 'Dynamic video::cue style should use selected textColor');

    // 3. Exit fullscreen -> floating pill launches Unified Player when video exists; drawer resists immediate ghost-click on backdrop, and pill stays latched if video briefly disappears
    refreshed.doc.fullscreenElement = null;
    refreshed.doc.dispatchEvent({ type: 'fullscreenchange' });
    refreshed.api.topController.setDrawerOpen(true);
    assert.strictEqual(refreshed.api.topController.drawerOpen, true);
    refreshed.api.topController.ui.backdrop.dispatchEvent({ type: 'click', target: refreshed.api.topController.ui.backdrop });
    assert.strictEqual(refreshed.api.topController.drawerOpen, true, 'Ghost click within 250ms must not slam drawer closed');
    refreshed.api.topController.setDrawerOpen(false);
    // Simulate temporary video removal during server switch -> pill remains visible because everSawPlayer latched
    vid2.isConnected = false;
    refreshed.api.topController.renderUi();
    assert.strictEqual(refreshed.api.topController.ui.pill.hidden, false, 'CC pill must stay visible during server switch');
  });

  await test('v1.3.1 sets exact VTTCue endTime, clears on timeupdate silence, and ignores short muted ad loops', () => {
    const adLoop = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 3.0, duration: 15 });
    adLoop.muted = true;
    adLoop.loop = true;
    const movie = createMockVideo({ width: 960, height: 540, paused: false, currentTime: 2.0, duration: 5400 });
    movie.muted = false;
    movie.loop = false;

    const { api, doc } = loadFrameSandbox({ isTop: true, videos: [adLoop, movie] });
    const picked = api.pickPrimaryVideoInfo();
    assert.strictEqual(picked.video, movie, 'Main movie should beat short muted looping ad video');

    api.startOverlaySession([{ id: '1', startMs: 1000, endMs: 4000, text: 'Dialogue line' }], { delayMs: 500 });
    doc.fullscreenElement = movie;
    doc.dispatchEvent({ type: 'fullscreenchange' });
    assert.strictEqual(movie._tracks.length, 1);
    assert.strictEqual(movie._tracks[0].cues.length, 1);
    // Exact cue start/end shifted by +500ms delay: 1.5s .. 4.5s (NOT now + 60!)
    assert.strictEqual(movie._tracks[0].cues[0].startTime, 1.5);
    assert.strictEqual(movie._tracks[0].cues[0].endTime, 4.5);

    // Move into silence (5.0s) and trigger timeupdate -> clears immediately even without rAF
    movie.currentTime = 5.0;
    movie.dispatchEvent({ type: 'timeupdate' });
    assert.strictEqual(movie._tracks[0].cues.length, 0);
    assert.strictEqual(api.overlayState.textEl.textContent, '');
  });

  await test('v1.5.0 fullscreen gestures: SVG icons (no emojis), horizontal scrub, ±10s double-tap, and player control-bar CC injection', () => {
    // 0. Ensure zero emoji characters exist in the userscript
    assert.strictEqual(/[\u{1F300}-\u{1FAFF}\u2600-\u26FF\u23E9-\u23EC]/u.test(USERSCRIPT_SOURCE), false, 'Userscript must not use emoji icons');

    const movie = createMockVideo({ width: 800, height: 400, paused: false, currentTime: 30, duration: 120 });
    movie.volume = 0.5;
    movie.muted = true;
    const fsDiv = createMockElement('div');
    fsDiv.isConnected = true;
    fsDiv._rect = { left: 0, top: 0, width: 800, height: 400 };

    // Simulate JWPlayer control bar inside fullscreen element
    const jwBar = createMockElement('div');
    jwBar.classList.add('jw-button-container');
    const jwFsBtn = createMockElement('button');
    jwFsBtn.classList.add('jw-icon-fullscreen');
    jwBar.appendChild(jwFsBtn);
    fsDiv.appendChild(jwBar);

    const { api, doc } = loadFrameSandbox({ isTop: true, videos: [movie] });
    api.startOverlaySession([{ id: '1', startMs: 0, endMs: 60000, text: 'Test line' }], {});
    doc.fullscreenElement = fsDiv;
    doc.dispatchEvent({ type: 'fullscreenchange' });
    assert.strictEqual(api.fsGestureState.host, fsDiv);

    // Player control-bar CC button should be injected right before .jw-icon-fullscreen
    assert.strictEqual(api.overlayState.fsDockedToPlayer, true);
    assert.strictEqual(jwBar.children[0].id, 'sub-stream-imported-player-cc');
    assert.strictEqual(jwBar.children[1], jwFsBtn);
    assert.strictEqual(api.overlayState.fsBarEl, null, 'Docked mode should not float a separate bar while collapsed');

    // Clicking injected CC button opens docked 2-row popover
    jwBar.children[0].dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.ok(api.overlayState.fsBarEl && api.overlayState.fsBarEl.classList.contains('ss-fs-docked'));
    assert.strictEqual(api.overlayState.fsBarEl.children.length, 2);

    const makeTouch = (id, x, y) => ({ identifier: id, clientX: x, clientY: y });
    const fire = (type, x, y, extra = {}) => {
      fsDiv.dispatchEvent({
        type,
        target: fsDiv,
        touches: type === 'touchend' ? [] : [makeTouch(1, x, y)],
        preventDefault() {},
        stopPropagation() {},
        ...extra,
      });
    };

    // 1. Right side (x=700) swipe UP -> increases volume and unmutes, SVG icon in HUD
    fire('touchstart', 700, 220);
    fire('touchmove', 700, 100);
    fire('touchend', 700, 100);
    assert.ok(movie.volume > 0.9, `Expected volume near 1.0, got ${movie.volume}`);
    assert.strictEqual(movie.muted, false, 'Swiping volume up should unmute');
    assert.strictEqual(api.fsGestureState.hudEl.children[0].children[0].tagName, 'SVG');

    // 2. Left side (x=100) swipe DOWN -> dims brightness
    fire('touchstart', 100, 150);
    fire('touchmove', 100, 270);
    fire('touchend', 100, 270);
    assert.ok(api.fsGestureState.brightness < 0.7, `Expected dimmed brightness, got ${api.fsGestureState.brightness}`);
    assert.ok(String(movie.style.filter).includes('brightness('), 'Should apply CSS brightness filter to video');

    // 3. Horizontal swipe RIGHT from center (x=400 -> 560) -> scrubs forward
    fire('touchstart', 400, 200);
    fire('touchmove', 560, 202);
    fire('touchend', 560, 202);
    assert.ok(movie.currentTime > 35, `Expected horizontal scrub forward > 35s, got ${movie.currentTime}`);

    // 4. Horizontal swipe LEFT (x=500 -> 340) -> scrubs backward
    const beforeLeftScrub = movie.currentTime;
    fire('touchstart', 500, 200);
    fire('touchmove', 340, 198);
    fire('touchend', 340, 198);
    assert.ok(movie.currentTime < beforeLeftScrub - 5, 'Expected horizontal scrub backward');

    // 5. Double-tap RIGHT -> +10s scrub, rapid 3rd tap -> +10s again
    movie.currentTime = 30;
    fire('touchstart', 700, 200); fire('touchend', 700, 200);
    fire('touchstart', 702, 201); fire('touchend', 702, 201);
    assert.strictEqual(movie.currentTime, 40);
    fire('touchstart', 701, 200); fire('touchend', 701, 200);
    assert.strictEqual(movie.currentTime, 50);

    // 6. Double-tap LEFT -> -10s scrub (50 -> 40)
    fire('touchstart', 100, 200); fire('touchend', 100, 200);
    fire('touchstart', 101, 202); fire('touchend', 101, 202);
    assert.strictEqual(movie.currentTime, 40);

    // 7. Center double-tap (x=400) and bottom control bar taps (y=380) must NOT scrub
    fire('touchstart', 400, 200); fire('touchend', 400, 200);
    fire('touchstart', 400, 200); fire('touchend', 400, 200);
    assert.strictEqual(movie.currentTime, 40);
    fire('touchstart', 700, 380); fire('touchend', 700, 380);
    fire('touchstart', 700, 380); fire('touchend', 700, 380);
    assert.strictEqual(movie.currentTime, 40);

    // 8. Toggle gestures OFF detaches listeners; exiting fullscreen resets brightness & removes injected CC button
    api.topController.setGesturesEnabled(false);
    assert.strictEqual(api.fsGestureState.host, null);
    api.topController.setGesturesEnabled(true);
    doc.fullscreenElement = null;
    doc.dispatchEvent({ type: 'fullscreenchange' });
    assert.strictEqual(api.fsGestureState.brightness, 1.0);
    assert.strictEqual(movie.style.filter, '');
    assert.strictEqual(api.overlayState.fsPlayerBtnEl, null);
    assert.strictEqual(jwBar.children.length, 1);
  });

  await test('v1.6.0 Subtitle Cat search, smart code/title detection, and end-to-end in-fullscreen iframe fetch', async () => {
    // 1. Smart code & title extraction
    const codeCtx = loadFrameSandbox({ isTop: true, title: 'DLDSS-596 Watch Online 1080p HD', pathname: '/videos/dldss-596' });
    assert.strictEqual(codeCtx.api.extractPageSearchQuery(), 'DLDSS-596');
    const titleCtx = loadFrameSandbox({ isTop: true, title: 'The Boys S05E08 - Watch Online Free HD', pathname: '/watch/the-boys' });
    assert.strictEqual(titleCtx.api.extractPageSearchQuery(), 'The Boys S05E08');

    // 2. Live Subtitle Cat HTML parsing (search table + detail page EN / FIL / English-orig)
    const searchHtml = `
      <table class="table sub-table"><tbody>
        <tr>
          <td><a href="subs/1834/DLDSS-596-javgg.net-en.html">DLDSS-596-javgg.net-en</a> (translated from English)</td>
          <td class="sub-table__stars">&nbsp;</td>
          <td class="sub-table__metric"><span class="sub-table__metric-value">8 KB</span></td>
          <td class="sub-table__metric"><span class="sub-table__metric-value">2 downloads</span></td>
          <td class="sub-table__metric"><span class="sub-table__metric-value">2 languages</span></td>
        </tr>
        <tr>
          <td><a href="subs/1834/DLDSS-596.zh-cn%28by%20transub%29.html">DLDSS-596.zh-cn(by transub)</a> (translated from Chinese)</td>
          <td class="sub-table__stars">&nbsp;</td>
          <td class="sub-table__metric"><span class="sub-table__metric-value">34 KB</span></td>
          <td class="sub-table__metric"><span class="sub-table__metric-value">12 downloads</span></td>
          <td class="sub-table__metric"><span class="sub-table__metric-value">12 languages</span></td>
        </tr>
      </tbody></table>
    `;
    const parsedSearch = codeCtx.api.parseSubtitleCatSearchResults(searchHtml);
    assert.strictEqual(parsedSearch.length, 2);
    assert.strictEqual(parsedSearch[0].title, 'DLDSS-596-javgg.net-en');
    assert.strictEqual(parsedSearch[0].size, '8 KB');
    assert.strictEqual(parsedSearch[1].detailUrl, 'https://www.subtitlecat.com/subs/1834/DLDSS-596.zh-cn%28by%20transub%29.html');

    const detailHtmlZh = `
      <a href="/subs/1834/DLDSS-596.zh-cn(by transub)-en.srt">Download</a>
      <button onclick="translate_from_server_folder('tl', 'DLDSS-596.zh-cn(by transub)-orig.srt', '/subs/1834/')">Translate</button>
    `;
    const parsedDetailZh = codeCtx.api.parseSubtitleCatDetailOptions(detailHtmlZh, 'translated from Chinese');
    assert.strictEqual(parsedDetailZh.pickForLang('en').url, 'https://www.subtitlecat.com/subs/1834/DLDSS-596.zh-cn(by%20transub)-en.srt');
    assert.strictEqual(parsedDetailZh.pickForLang('tl'), null);
    assert.ok(parsedDetailZh.readyTracks.length >= 2);

    const detailHtmlEnOrig = `
      <button onclick="translate_from_server_folder('af', 'DLDSS-596-javgg.net-en-orig.srt', '/subs/1834/')">Translate</button>
    `;
    const parsedDetailEn = codeCtx.api.parseSubtitleCatDetailOptions(detailHtmlEnOrig, 'translated from English');
    assert.strictEqual(parsedDetailEn.pickForLang('en').url, 'https://www.subtitlecat.com/subs/1834/DLDSS-596-javgg.net-en-orig.srt');

    // 3. End-to-end in-fullscreen iframe search via GM_xmlhttpRequest
    const gmStore = {};
    const srtPayload = '1\n00:00:01,000 --> 00:00:06,000\nDirect fullscreen subtitle works!';
    const mockXhr = (opts) => {
      if (opts.url.includes('index.php?search=')) {
        opts.onload({ status: 200, responseText: searchHtml });
      } else if (opts.url.endsWith('.html')) {
        opts.onload({ status: 200, responseText: detailHtmlZh });
      } else if (opts.url.endsWith('.srt')) {
        opts.onload({ status: 200, responseText: srtPayload });
      } else {
        opts.onload({ status: 404, responseText: '' });
      }
    };

    const top = loadFrameSandbox({
      isTop: true,
      title: 'DLDSS-596 Watch Online',
      pathname: '/movie/dldss-596',
      gmStore,
      gmXhrHandler: mockXhr,
      origin: 'https://catalog.example',
    });

    let childRef = null;
    const topProxy = { postMessage(data) { top.win._receiveMessage(data, childRef); } };
    const movie = createMockVideo({ width: 800, height: 450, paused: false, currentTime: 3.0 });
    const child = loadFrameSandbox({
      isTop: false,
      videos: [movie],
      gmStore,
      gmXhrHandler: mockXhr,
      topWindow: topProxy,
      origin: 'https://embed.other.example',
    });
    childRef = { postMessage(data) { child.win._receiveMessage(data, top.win); } };

    // Child reports video -> Top sends frame:page-meta with DLDSS-596!
    child.api.reportChildVideoToTop(true);
    assert.strictEqual(child.api.overlayState.pageQueryHint, 'DLDSS-596');

    // Child enters fullscreen with JWPlayer bar -> click CC -> click Search -> auto-fetches results -> click result
    const fsDiv = createMockElement('div');
    fsDiv.isConnected = true;
    const jwBar = createMockElement('div');
    jwBar.classList.add('jw-button-container');
    fsDiv.appendChild(jwBar);
    child.doc.fullscreenElement = fsDiv;
    child.doc.dispatchEvent({ type: 'fullscreenchange' });

    // Tap injected CC icon
    jwBar.children[0].dispatchEvent({ type: 'click', stopPropagation() {} });
    // Tap Search button (first button in Row 1)
    child.api.overlayState.fsBarEl.children[0].children[0].dispatchEvent({ type: 'click', stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 30));

    assert.strictEqual(child.api.overlayState.fsSearchQuery, 'DLDSS-596');
    assert.strictEqual(child.api.overlayState.fsSearchResults.length, 2);

    // Tap second result (Chinese-origin with pre-generated -en.srt)
    const resultsBox = child.api.overlayState.fsBarEl.children.find((c) => c.className === 'ss-fs-results');
    assert.ok(resultsBox && resultsBox.children.length === 2);
    resultsBox.children[1].dispatchEvent({ type: 'click', stopPropagation() {} });
    await new Promise((r) => setTimeout(r, 40));

    assert.strictEqual(child.api.overlayState.active, true);
    assert.strictEqual(child.api.overlayState.textEl.textContent, 'Direct fullscreen subtitle works!');
    assert.strictEqual(top.api.topController.syncActive, true);
    assert.strictEqual(top.api.topController.fileName, 'DLDSS-596.zh-cn(by transub)-en.srt');
    assert.strictEqual(top.api.loadCachedSubtitle().fileName, 'DLDSS-596.zh-cn(by transub)-en.srt');
  });

  await test('v1.6.1 docks CC into generic custom player control bars before subs load and menu commands always reveal UI', () => {
    // 1. Custom player with unknown class names (e.g. roshy.tv / custom embed), top-frame, NO subtitles loaded yet
    const movie = createMockVideo({ width: 800, height: 450, paused: false });
    const fsDiv = createMockElement('div');
    fsDiv.isConnected = true;
    fsDiv._rect = { left: 0, top: 0, width: 800, height: 450 };
    const customControls = createMockElement('div');
    customControls.className = 'roshy-bottom-bar';
    const customFsBtn = createMockElement('button');
    customFsBtn.setAttribute('aria-label', 'Toggle Fullscreen');
    customFsBtn._rect = { left: 740, top: 400, width: 40, height: 40 };
    customControls.appendChild(customFsBtn);
    fsDiv.appendChild(customControls);

    const { api, doc } = loadFrameSandbox({ isTop: true, videos: [movie] });
    doc.fullscreenElement = fsDiv;
    doc.dispatchEvent({ type: 'fullscreenchange' });

    assert.strictEqual(api.overlayState.fsDockedToPlayer, true, 'Should dock CC into generic custom player bar');
    assert.strictEqual(customControls.children[0].id, 'sub-stream-imported-player-cc');
    assert.strictEqual(customControls.children[1], customFsBtn);
    assert.strictEqual(api.topController.ui.pill.hidden, true, 'Floating pill should hide while docked in fullscreen');

    // 2. Menu commands work even on a catalog page with zero videos (like Jav.Guru)
    const catalog = loadFrameSandbox({ isTop: true, videos: [] });
    const openCmd = catalog.registeredMenu.find((m) => m.label === 'Open Sub Stream Sync');
    const showBtnCmd = catalog.registeredMenu.find((m) => /Show Floating (Expand|CC) Button/.test(m.label));
    assert.ok(openCmd && showBtnCmd);

    openCmd.fn();
    assert.strictEqual(catalog.api.topController.drawerOpen, true);
    assert.strictEqual(catalog.api.topController.ui.backdrop.hidden, false);

    // Calling Show Floating CC Button twice always keeps pillMode === 'always' and pill visible
    showBtnCmd.fn();
    showBtnCmd.fn();
    assert.strictEqual(catalog.api.topController.settings.pillMode, 'always');
    assert.strictEqual(catalog.api.topController.drawerOpen, false);
    assert.strictEqual(catalog.api.topController.ui.pill.hidden, false);
  });

  await test('v1.6.2 detects lazy/hidden embed iframes (data-src) and opens drawer on 3-finger tap', () => {
    const lazyIframe = createMockElement('iframe');
    lazyIframe.isConnected = true;
    lazyIframe._rect = { width: 0, height: 0, left: 0, top: 0 };
    lazyIframe.setAttribute('data-src', 'https://voe.sx/e/xyz789');

    const page = loadFrameSandbox({ isTop: true, videos: [], iframes: [lazyIframe] });
    page.win.getComputedStyle = () => ({ display: 'none', visibility: 'hidden', opacity: '0' });
    assert.strictEqual(page.api.detectPlayerIframes().length, 1, 'Hidden data-src embed iframe should be detected');
    assert.strictEqual(page.api.topController.ui.pill.hidden, false, 'Floating CC pill should be visible immediately');

    // 3-finger tap opens drawer even on a page with zero videos/iframes
    const blank = loadFrameSandbox({ isTop: true, videos: [], iframes: [] });
    blank.doc.dispatchEvent({ type: 'touchstart', touches: [{}, {}, {}] });
    assert.strictEqual(blank.api.topController.drawerOpen, true);
    assert.strictEqual(blank.api.topController.ui.backdrop.hidden, false);
  });

  await test('v1.6.3 auto-unlocks legacy hidden pill on load and opens drawer on 2-finger quick tap (ignores pinch)', () => {
    // 1. Legacy v1.0-v1.6.2 storage with pillHidden:true and no settingsRev -> auto-unlocked to auto
    const gmStore = {
      'substream.imported.settings.v1': JSON.stringify({ pillHidden: true, pillMode: 'hidden', fontSize: 26 }),
    };
    const unlocked = loadFrameSandbox({ isTop: true, videos: [], gmStore });
    assert.strictEqual(unlocked.api.topController.settings.pillMode, 'auto');
    assert.strictEqual(unlocked.api.topController.settings.pillHidden, false);

    // 2. Pinch-zoom (2 fingers moving > 18px) must NOT open drawer
    unlocked.doc.dispatchEvent({ type: 'touchstart', touches: [{ clientX: 100, clientY: 200 }, { clientX: 200, clientY: 200 }] });
    unlocked.doc.dispatchEvent({ type: 'touchmove', touches: [{ clientX: 60, clientY: 200 }, { clientX: 240, clientY: 200 }] });
    unlocked.doc.dispatchEvent({ type: 'touchend', touches: [] });
    assert.strictEqual(unlocked.api.topController.drawerOpen, false);

    // 3. Clean 2-finger quick tap opens drawer immediately and resists 400ms Android delayed click
    unlocked.doc.dispatchEvent({ type: 'touchstart', touches: [{ clientX: 100, clientY: 200 }, { clientX: 200, clientY: 200 }] });
    unlocked.doc.dispatchEvent({ type: 'touchend', touches: [] });
    assert.strictEqual(unlocked.api.topController.drawerOpen, true);
    assert.strictEqual(unlocked.api.topController.ui.backdrop.hidden, false);
    unlocked.api.topController.drawerOpenedAt = Date.now() - 400;
    unlocked.api.topController.ui.backdrop.dispatchEvent({ type: 'click', target: unlocked.api.topController.ui.backdrop });
    assert.strictEqual(unlocked.api.topController.drawerOpen, true, '400ms Android synthetic click must not close drawer');
  });

  await test('v1.6.5 self-heals CC button if player wipes control bar after loading subtitle', () => {
    const movie = createMockVideo({ width: 800, height: 450, paused: false, currentTime: 2 });
    const fsDiv = createMockElement('div');
    fsDiv.isConnected = true;
    const jwBar = createMockElement('div');
    jwBar.classList.add('jw-button-container');
    fsDiv.appendChild(jwBar);

    const { api, doc } = loadFrameSandbox({ isTop: true, videos: [movie] });
    api.startOverlaySession([{ id: '1', startMs: 1000, endMs: 5000, text: 'Active line' }], {});
    doc.fullscreenElement = fsDiv;
    doc.dispatchEvent({ type: 'fullscreenchange' });
    assert.ok(api.overlayState.fsPlayerBtnEl && api.overlayState.fsPlayerBtnEl.isConnected);

    // Simulate player rebuilding its control bar DOM and wiping our injected CC button!
    api.overlayState.fsPlayerBtnEl.remove();
    assert.strictEqual(api.overlayState.fsPlayerBtnEl.isConnected, false);

    // Next overlay tick self-heals and re-injects the CC button into jwBar
    api.renderOverlayTick();
    assert.ok(api.overlayState.fsPlayerBtnEl && api.overlayState.fsPlayerBtnEl.isConnected, 'CC button should auto-reinject after player DOM wipe');
    assert.strictEqual(jwBar.children[0].id, 'sub-stream-imported-player-cc');
  });

  await test('v1.6.6 handles nested fullscreen buttons without NotFoundError and falls back when control bar is hidden by ancestor', () => {
    // 1. Video.js bar where .vjs-fullscreen-control is nested inside a right-group wrapper
    const movie = createMockVideo({ width: 800, height: 450, paused: false, currentTime: 2 });
    const fsDiv = createMockElement('div');
    fsDiv.isConnected = true;
    const vjsBar = createMockElement('div');
    vjsBar.classList.add('vjs-control-bar');
    const rightGroup = createMockElement('div');
    rightGroup.className = 'vjs-right-group';
    const fsBtn = createMockElement('button');
    fsBtn.classList.add('vjs-fullscreen-control');
    rightGroup.appendChild(fsBtn);
    vjsBar.appendChild(rightGroup);
    fsDiv.appendChild(vjsBar);

    const { api, doc, win } = loadFrameSandbox({ isTop: true, videos: [movie] });
    api.startOverlaySession([{ id: '1', startMs: 1000, endMs: 5000, text: 'Loaded subtitle' }], {});
    doc.fullscreenElement = fsDiv;
    doc.dispatchEvent({ type: 'fullscreenchange' });

    assert.strictEqual(api.overlayState.fsDockedToPlayer, true, 'Should dock into nested rightGroup without throwing');
    assert.strictEqual(rightGroup.children[0].id, 'sub-stream-imported-player-cc');
    assert.strictEqual(rightGroup.children[1], fsBtn);

    // 2. If an ancestor of the control bar is display:none (e.g. player hides bar when built-in CC loads),
    // fallback immediately to floating #sub-stream-imported-fs-bar!
    const hiddenWrap = createMockElement('div');
    hiddenWrap.style.display = 'none';
    const hiddenBar = createMockElement('div');
    hiddenBar.classList.add('jw-button-container');
    hiddenWrap.appendChild(hiddenBar);
    const fsDiv2 = createMockElement('div');
    fsDiv2.isConnected = true;
    fsDiv2.appendChild(hiddenWrap);

    win.getComputedStyle = (el) => ({
      display: el === hiddenWrap ? 'none' : 'flex',
      visibility: 'visible',
      opacity: '1',
    });
    doc.fullscreenElement = fsDiv2;
    doc.dispatchEvent({ type: 'fullscreenchange' });

    assert.strictEqual(api.overlayState.fsDockedToPlayer, false, 'Must NOT dock into ancestor-hidden bar');
    assert.strictEqual(api.overlayState.fsPlayerBtnEl, null);
    assert.strictEqual(api.overlayState.fsBarEl, null, 'v2.4.4+ does not stack floating top-right FS overlay (Unified Player owns CC)');
  });

  await test('v1.7.5 auto-restores subtitle on same-page refresh, skips different video URLs, and manual Clear wipes both memory and cache', () => {
    // 1. Saved subtitle on /watch/ep1 auto-restores on /watch/ep1, but NOT on /watch/ep2!
    const gmStore = {
      'substream.imported.lastSub.v1': JSON.stringify({
        fileName: 'ep1.srt',
        text: '1\n00:00:01,000 --> 00:00:05,000\nEpisode 1 line',
        pageKey: 'https://roshy.tv/watch/ep1',
        autoSync: true,
      }),
    };
    const otherMovie = createMockVideo({ width: 800, height: 450, paused: false, currentTime: 2 });
    const otherPage = loadFrameSandbox({ isTop: true, videos: [otherMovie], gmStore, origin: 'https://roshy.tv', pathname: '/watch/ep2' });
    assert.strictEqual(otherPage.api.topController.cues.length, 0, 'Different video URL must NOT auto-load ep1 subtitle');
    assert.strictEqual(otherPage.api.topController.syncActive, false);

    const movie = createMockVideo({ width: 800, height: 450, paused: false, currentTime: 2 });
    const ctx = loadFrameSandbox({ isTop: true, videos: [movie], gmStore, origin: 'https://roshy.tv', pathname: '/watch/ep1' });
    assert.strictEqual(ctx.api.topController.fileName, 'ep1.srt', 'Same video URL must auto-restore saved subtitle on refresh');
    assert.strictEqual(ctx.api.topController.syncActive, true);

    // 2. Clicking Clear in drawer wipes memory AND saved cache so refresh stays clean
    ctx.api.topController.setDrawerOpen(true);
    assert.strictEqual(ctx.api.topController.ui.clearSubBtn.hidden, false, 'Clear button should be visible when subtitle is loaded');
    ctx.api.topController.ui.clearSubBtn.dispatchEvent({ type: 'click' });
    assert.strictEqual(ctx.api.topController.cues.length, 0);
    assert.strictEqual(ctx.api.topController.syncActive, false);
    assert.strictEqual(ctx.api.topController.ui.clearSubBtn.hidden, true);
    assert.strictEqual(ctx.api.loadCachedSubtitle(), null, 'Clear must also wipe cached subtitle so refresh stays clean');

    // 3. Load subtitle in docked fullscreen -> tap Clear in expanded popover -> clears subtitle + cache AND keeps docked CC alive!
    ctx.api.topController.setDrawerOpen(false);
    ctx.api.topController.loadSubtitleText('ep1.srt', '1\n00:00:01,000 --> 00:00:05,000\nHello FS');
    const fsDiv = createMockElement('div');
    fsDiv.isConnected = true;
    const jwBar = createMockElement('div');
    jwBar.classList.add('jw-button-container');
    fsDiv.appendChild(jwBar);
    ctx.doc.fullscreenElement = fsDiv;
    ctx.doc.dispatchEvent({ type: 'fullscreenchange' });
    // Expand fullscreen popover via docked CC button
    ctx.api.overlayState.fsPlayerBtnEl.dispatchEvent({ type: 'click', stopPropagation() {} });
    const row1 = ctx.api.overlayState.fsBarEl.children[0];
    const fsClearBtn = row1.children.find((b) => b.textContent === 'Clear');
    assert.ok(fsClearBtn, 'Fullscreen expanded bar should have a Clear button when subtitle is active');
    fsClearBtn.dispatchEvent({ type: 'click', stopPropagation() {} });

    assert.strictEqual(ctx.api.overlayState.active, false, 'Subtitle overlay should stop');
    assert.strictEqual(ctx.api.topController.cues.length, 0, 'Controller cues should be cleared');
    assert.strictEqual(ctx.api.loadCachedSubtitle(), null, 'Fullscreen Clear must also wipe cached subtitle');
    assert.ok(ctx.api.overlayState.fsPlayerBtnEl && ctx.api.overlayState.fsPlayerBtnEl.isConnected, 'Docked CC button must stay alive after clearing subtitle');
  });

  await test('v1.7.1 suppresses CC pill on non-video apps like Messenger and ignores tracking/captcha iframes', () => {
    // 1. Messenger with a chat video/iframe must NOT auto-show the floating CC pill
    const chatVideo = createMockVideo({ width: 220, height: 140, paused: true });
    const messenger = loadFrameSandbox({ isTop: true, videos: [chatVideo], origin: 'https://www.messenger.com', pathname: '/t/12345' });
    assert.strictEqual(messenger.api.topController.ui, null, 'Should not mount floating CC pill on Messenger in auto mode');

    // 2. Hidden tracking / recaptcha iframes (even with "sb" in name) must NOT trigger detectPlayerIframes()
    const tracker = createMockElement('iframe');
    tracker.isConnected = true;
    tracker._rect = { width: 0, height: 0, left: 0, top: 0 };
    tracker.setAttribute('name', 'fb_sb_frame');
    tracker.setAttribute('src', 'https://www.facebook.com/plugins/chat');
    const captcha = createMockElement('iframe');
    captcha.isConnected = true;
    captcha._rect = { width: 300, height: 250, left: 0, top: 0 };
    captcha.setAttribute('src', 'https://www.google.com/recaptcha/api2/anchor');

    const blog = loadFrameSandbox({ isTop: true, videos: [], iframes: [tracker, captcha], origin: 'https://news.example' });
    assert.strictEqual(blog.api.detectPlayerIframes().length, 0, 'Tracking & captcha iframes should be ignored');
    assert.strictEqual(blog.api.topController.ui, null, 'No CC pill should appear on non-video page');
  });

  await test('v1.7.2 prevents iframe fullscreen from trapping UI host and clamps floating CC inside Mobile Edge visualViewport', () => {
    const movie = createMockVideo({ width: 800, height: 450, paused: false });
    const ctx = loadFrameSandbox({ isTop: true, videos: [movie], origin: 'https://roshy.tv', pathname: '/watch/1' });
    assert.strictEqual(ctx.api.topController.ui.host.tagName, 'SUB-STREAM-UI', 'Should use non-div custom tag to evade anti-adblock overlay killers');

    // 1. Entering fullscreen on an <iframe> element must NEVER append ui.host or fsBarEl inside the <iframe>!
    const embedIframe = createMockElement('iframe');
    embedIframe.isConnected = true;
    ctx.doc.fullscreenElement = embedIframe;
    ctx.doc.dispatchEvent({ type: 'fullscreenchange' });
    assert.notStrictEqual(ctx.api.topController.ui.host.parentNode, embedIframe, 'UI host must NEVER be moved inside <iframe>');
    assert.strictEqual(ctx.api.overlayState.fsBarEl, null, 'Top frame must not mount fsBarEl inside <iframe>');
    assert.strictEqual(ctx.api.topController.ui.pill.hidden, false, 'Floating CC pill must stay alive when <iframe> is fullscreenElement');

    // 2. Mobile Edge wide layout viewport (980px) with 390x740 visualViewport clamps pill inside visible phone screen
    ctx.doc.fullscreenElement = null;
    ctx.doc.dispatchEvent({ type: 'fullscreenchange' });
    ctx.win.innerWidth = 980;
    ctx.win.innerHeight = 1400;
    ctx.win.visualViewport = { offsetLeft: 0, offsetTop: 0, width: 390, height: 740 };
    ctx.api.topController.positionPill();
    const clampedLeft = parseInt(ctx.api.topController.ui.pill.style.left, 10);
    const clampedTop = parseInt(ctx.api.topController.ui.pill.style.top, 10);
    assert.ok(clampedLeft >= 12 && clampedLeft <= 390 - 48, `Expected pill left inside 0..390, got ${clampedLeft}`);
    assert.ok(clampedTop >= 16 && clampedTop <= 740 - 48 - 64, `Expected pill top above bottom toolbar, got ${clampedTop}`);

    // 3. Reset Pos button unlocks hidden mode and snaps pill back to right 64%
    ctx.api.topController.setPillMode('hidden');
    ctx.api.topController.setDrawerOpen(true);
    assert.strictEqual(ctx.api.topController.ui.pillStatusText.textContent, 'Hidden (mode)');
    ctx.api.topController.ui.resetPillPosBtn.dispatchEvent({ type: 'click' });
    assert.strictEqual(ctx.api.topController.settings.pillMode, 'auto');
    assert.strictEqual(ctx.api.topController.settings.pillTopPct, 64);
    assert.strictEqual(ctx.api.topController.settings.pillSide, 'right');
  });

  await test('v1.7.3 docks fullscreen CC cleanly, shows Clear only when sub loaded, and relays child iframe 2-finger tap', () => {
    // 1. Docked fullscreen CC shows Clear button ONLY when a subtitle is actually loaded!
    const movie = createMockVideo({ width: 800, height: 450, paused: false, currentTime: 2 });
    const fsDiv = createMockElement('div');
    fsDiv.isConnected = true;
    const jwBar = createMockElement('div');
    jwBar.classList.add('jw-button-container');
    fsDiv.appendChild(jwBar);

    const mobile = loadFrameSandbox({ isTop: true, videos: [movie], origin: 'https://roshy.tv' });
    mobile.win.matchMedia = () => ({ matches: true }); // coarse pointer = mobile touch
    mobile.doc.fullscreenElement = fsDiv;
    mobile.doc.dispatchEvent({ type: 'fullscreenchange' });

    assert.strictEqual(mobile.api.overlayState.fsDockedToPlayer, true, 'Should dock into player bar instead of floating HUD overlap');
    assert.ok(mobile.api.overlayState.fsPlayerBtnEl && mobile.api.overlayState.fsPlayerBtnEl.isConnected);

    // Expand popover WITHOUT subtitle loaded -> NO Clear button
    mobile.api.overlayState.fsPlayerBtnEl.dispatchEvent({ type: 'click', stopPropagation() {} });
    let row1 = mobile.api.overlayState.fsBarEl.children[0];
    assert.strictEqual(row1.children.find((b) => b.textContent === 'Clear'), undefined, 'Clear must NOT show when no subtitle is loaded');

    // Load subtitle -> popover shows Clear button -> tap Clear -> disappears & docked CC stays visible!
    mobile.api.topController.loadSubtitleText('ep.srt', '1\n00:00:01,000 --> 00:00:05,000\nLine 1');
    row1 = mobile.api.overlayState.fsBarEl.children[0];
    const clearBtn = row1.children.find((b) => b.textContent === 'Clear');
    assert.ok(clearBtn, 'Clear button must appear in fullscreen when a subtitle is loaded');
    clearBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(mobile.api.overlayState.active, false);
    assert.ok(mobile.api.overlayState.fsPlayerBtnEl && mobile.api.overlayState.fsPlayerBtnEl.isConnected, 'Docked CC must remain visible after Clear');
    assert.strictEqual(mobile.api.overlayState.fsBarEl.children[0].children.find((b) => b.textContent === 'Clear'), undefined, 'Clear button must disappear after clearing');

    // 2. 2-finger tap on a non-fullscreen child iframe relays frame:open-drawer to top page!
    const top = loadFrameSandbox({ isTop: true, videos: [], origin: 'https://roshy.tv' });
    let childRef = null;
    const topProxy = { postMessage(data) { top.win._receiveMessage(data, childRef); } };
    const child = loadFrameSandbox({ isTop: false, videos: [createMockVideo()], topWindow: topProxy, origin: 'https://embed.example' });
    childRef = { postMessage(data) { child.win._receiveMessage(data, top.win); } };

    child.win._dispatchWindowEvent('touchstart', { touches: [{ clientX: 100, clientY: 120 }, { clientX: 180, clientY: 120 }] });
    child.win._dispatchWindowEvent('touchend', { touches: [] });
    assert.strictEqual(top.api.topController.drawerOpen, true, '2-finger tap on embedded iframe should open top drawer');
  });

  await test('v1.7.4 evades anti-adblock overlay killers, self-heals host, and blocks delayed ghost clicks on backdrop/close', () => {
    const movie = createMockVideo({ width: 800, height: 450, paused: false });
    const ctx = loadFrameSandbox({ isTop: true, videos: [movie], origin: 'https://roshy.tv' });
    const host = ctx.api.topController.ui.host;
    assert.strictEqual(host.tagName, 'SUB-STREAM-UI');
    assert.ok(host.style.cssText.includes('position:static'), 'Host should be position:static so anti-adblock scripts ignore it');
    assert.ok(host.style.cssText.includes('z-index:auto'), 'Host should be z-index:auto so anti-adblock scripts ignore it');

    // Simulate Anti-AdBlocker script hiding or removing our host -> ensureUi/renderUi heals it!
    host.remove();
    assert.strictEqual(host.isConnected, false);
    ctx.api.topController.renderUi();
    assert.strictEqual(host.isConnected, true, 'Host should auto-reattach if removed by page/userscript');

    // Simulate ghost clicks on backdrop (even 1000ms later without a fresh pointerdown) and immediate closeBtn click
    ctx.api.topController.setDrawerOpen(true);
    ctx.api.topController.drawerOpenedAt = Date.now() - 1000;
    ctx.api.topController.ui.backdrop.dispatchEvent({ type: 'click', target: ctx.api.topController.ui.backdrop });
    assert.strictEqual(ctx.api.topController.drawerOpen, true, 'Ghost click without pointerdown must not close drawer');

    // Genuine pointerdown + click on backdrop DOES close drawer
    ctx.api.topController.ui.backdrop.dispatchEvent({ type: 'pointerdown', target: ctx.api.topController.ui.backdrop });
    ctx.api.topController.ui.backdrop.dispatchEvent({ type: 'click', target: ctx.api.topController.ui.backdrop });
    assert.strictEqual(ctx.api.topController.drawerOpen, false, 'Real pointerdown + click on backdrop should close drawer');
  });

  await test('v2.2.0 OpenSubtitles v3 + Cinemeta routing, S/E extraction, and live track loading work without API keys', async () => {
    const header = USERSCRIPT_SOURCE.match(/\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/)[0];
    assert.ok(header.includes('@connect      strem.io'), 'Must whitelist strem.io for Cinemeta + OpenSubtitles v3');
    assert.ok(header.includes('@updateURL'), 'Must include @updateURL for 1-click updates');
    assert.ok(header.includes('@downloadURL'), 'Must include @downloadURL for 1-click updates');

    const { api } = loadFrameSandbox({
      isTop: true,
      videos: [],
      gmXhrHandler(opts) {
        if (opts.url.includes('v3-cinemeta.strem.io/catalog/movie/top/search=')) {
          opts.onload({
            status: 200,
            responseText: JSON.stringify({
              metas: [{ id: 'tt1375666', type: 'movie', name: 'Inception', releaseInfo: '2010' }],
            }),
          });
        } else if (opts.url.includes('v3-cinemeta.strem.io/catalog/series/top/search=')) {
          opts.onload({
            status: 200,
            responseText: JSON.stringify({
              metas: [{ id: 'tt0903747', type: 'series', name: 'Breaking Bad', releaseInfo: '2008–2013' }],
            }),
          });
        } else if (opts.url.includes('opensubtitles-v3.strem.io/subtitles/series/tt0903747%3A1%3A2.json') || opts.url.includes('opensubtitles-v3.strem.io/subtitles/series/tt0903747:1:2.json')) {
          opts.onload({
            status: 200,
            responseText: JSON.stringify({
              subtitles: [
                { id: '1', lang: 'spa', url: 'https://subs5.strem.io/es/1.srt' },
                { id: '2', lang: 'eng', url: 'https://subs5.strem.io/en/2.srt' },
                { id: '3', lang: 'tgl', url: 'https://subs5.strem.io/tl/3.srt' },
              ],
            }),
          });
        } else if (opts.url.includes('subs5.strem.io/en/2.srt')) {
          opts.onload({ status: 200, responseText: '1\n00:00:01,000 --> 00:00:04,000\nYeah science!' });
        } else {
          opts.onload({ status: 404, responseText: '' });
        }
      },
    });

    assert.strictEqual(api.detectAutoSearchSource('SSIS-123', 'auto'), 'subtitlecat');
    assert.strictEqual(api.detectAutoSearchSource('Inception 2010', 'auto'), 'opensubs');
    assert.strictEqual(api.detectAutoSearchSource('SSIS-123', 'opensubs'), 'opensubs');
    const se1 = api.extractSeasonEpisode('Breaking Bad S01E02 1080p');
    assert.strictEqual(se1.season, 1);
    assert.strictEqual(se1.episode, 2);
    const se2 = api.extractSeasonEpisode('The Office 2x05');
    assert.strictEqual(se2.season, 2);
    assert.strictEqual(se2.episode, 5);
    const se3 = api.extractSeasonEpisode('Lost Season 3 Episode 11');
    assert.strictEqual(se3.season, 3);
    assert.strictEqual(se3.episode, 11);
    assert.strictEqual(api.cleanMovieSearchQuery('Breaking Bad S01E02 (2008) - YouTube'), 'Breaking Bad');

    const searchRes = await api.runUnifiedSubtitleSearch('Breaking Bad S01E02', 'auto');
    assert.strictEqual(searchRes.source, 'opensubs');
    assert.strictEqual(searchRes.results[0].id, 'tt0903747');
    assert.strictEqual(searchRes.results[0].mediaType, 'series');
    assert.strictEqual(searchRes.results[0].season, 1);
    assert.strictEqual(searchRes.results[0].episode, 2);

    const subs = await api.fetchOpenSubtitlesV3('series', 'tt0903747', 1, 2, 'en');
    assert.ok(subs.picked && subs.picked.lang === 'en');
    assert.strictEqual(subs.readyTracks.length, 3);
    const dl = await api.downloadSubtitleCatTrack(subs.picked);
    assert.strictEqual(dl.cues.length, 1);
    assert.strictEqual(dl.cues[0].text, 'Yeah science!');
  });

  await test('v2.2.0 YouTube Native Mode: Shorts guard, json3 captions + tlang translate, live resolution, Hold-to-2x, Resume & Cue Preview', async () => {
    // 1. Shorts page suppresses floating pill in auto mode
    const shortsVid = createMockVideo({ width: 390, height: 690, paused: false });
    const shortsCtx = loadFrameSandbox({ isTop: true, videos: [shortsVid], origin: 'https://www.youtube.com', pathname: '/shorts/abc12345' });
    assert.strictEqual(shortsCtx.api.isYouTubeHost(), true);
    assert.strictEqual(shortsCtx.api.isYouTubeShortsPage(), true);
    shortsCtx.api.topController.renderUi();
    assert.ok(!shortsCtx.api.topController.ui || shortsCtx.api.topController.ui.pill.hidden === true, 'Floating pill must stay hidden on /shorts/ in auto mode');

    // 2. Watch page json3 parser + tlang URL builder
    const watchVid = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 2, duration: 600 });
    watchVid.videoWidth = 1920;
    watchVid.videoHeight = 1080;
    const ytCtx = loadFrameSandbox({ isTop: true, videos: [watchVid], origin: 'https://www.youtube.com', pathname: '/watch' });
    const tUrl = ytCtx.api.buildYouTubeTimedTextUrl('https://www.youtube.com/api/timedtext?v=abc123&lang=ja', 'tl');
    assert.ok(tUrl.includes('fmt=json3') && tUrl.includes('tlang=tl'), 'Timedtext URL should append fmt=json3 and tlang=tl');

    const cues = ytCtx.api.parseYouTubeJson3Cues({
      events: [
        { tStartMs: 1000, dDurationMs: 2500, segs: [{ utf8: 'Hello ' }, { utf8: 'world' }] },
        { tStartMs: 5000, dDurationMs: 3000, segs: [{ utf8: 'Second line' }] },
      ],
    });
    assert.strictEqual(cues.length, 2);
    assert.strictEqual(cues[0].text, 'Hello world');
    assert.strictEqual(cues[0].startMs, 1000);
    assert.strictEqual(cues[0].endMs, 3500);

    // 3. Nearest cue preview + Auto-Resume skipped on YouTube vs saved on movie site
    const preview = ytCtx.api.getNearestCuePreview(cues, 2000, 0);
    assert.strictEqual(preview.active, true);
    assert.strictEqual(preview.cue.text, 'Hello world');
    ytCtx.api.saveResumeTime(120, 600);
    assert.strictEqual(ytCtx.api.loadResumeTime(), 0, 'Auto-resume must skip YouTube');

    // 4. Movie site Auto-Resume saves & clears at >=95%
    const movieCtx = loadFrameSandbox({ isTop: true, videos: [], origin: 'https://movies.example', pathname: '/watch/1' });
    const lsMap = {};
    movieCtx.win.localStorage = {
      getItem: (k) => (k in lsMap ? lsMap[k] : null),
      setItem: (k, v) => { lsMap[k] = String(v); },
      removeItem: (k) => { delete lsMap[k]; },
    };
    movieCtx.api.saveResumeTime(420, 3600);
    assert.strictEqual(movieCtx.api.loadResumeTime(), 420);
    movieCtx.api.saveResumeTime(3500, 3600);
    assert.strictEqual(movieCtx.api.loadResumeTime(), 0, 'Auto-resume must clear when >=95% watched');

    // 5. Volume Boost safely blocks cross-origin video without CORS attribute so audio never mutes
    const crossVid = createMockVideo({ width: 1280, height: 720, paused: false });
    crossVid.src = 'https://cdn.other-host.example/movie.mp4';
    crossVid.currentSrc = crossVid.src;
    movieCtx.api.unifiedPlayer.video = crossVid;
    assert.strictEqual(movieCtx.api.unifiedPlayer.applyVolumeBoost(2, true), false, 'CORS cross-origin video must not attach MediaElementSource');
    assert.strictEqual(movieCtx.api.unifiedPlayer.applyVolumeBoost(1, true), true, '100% boost always succeeds');
  });

  await test('v2.5.0 standard full-width fullscreen control bar removes centered dead space and compacts HUD height', () => {
    const vid = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 6, duration: 1385 });
    const ctx = loadFrameSandbox({ isTop: true, videos: [vid], origin: 'https://www.youtube.com', pathname: '/watch' });
    ctx.win.innerWidth = 1280;
    ctx.win.innerHeight = 720;
    ctx.api.unifiedPlayer.enter(vid, { requestFs: false, titleHint: 'Test Video' });
    assert.strictEqual(ctx.api.unifiedPlayer.active, true);

    const u = ctx.api.unifiedPlayer.ui;
    const dock = u.bottomBar.children[1];
    assert.strictEqual(dock.className, 'ss-up-dock');
    assert.strictEqual(dock.children.length, 2, 'Dock should split cleanly into left and right clusters');
    assert.strictEqual(dock.children[0].className, 'ss-up-bar-left');
    assert.strictEqual(dock.children[1].className, 'ss-up-bar-right');

    // Left cluster starts with Play -> Skip Back -> Skip Fwd -> ... -> Time
    assert.strictEqual(dock.children[0].children[0], u.playBtn);
    assert.strictEqual(dock.children[0].children[1], u.backBtn);
    assert.strictEqual(dock.children[0].children[2], u.fwdBtn);

    // Right cluster ends with Stats -> History -> Settings -> Fullscreen
    const rightItems = dock.children[1].children;
    assert.strictEqual(rightItems[0], u.ccBtn);
    assert.strictEqual(rightItems[1], u.speedBtn);
    assert.strictEqual(rightItems[2], u.resBtn);
    assert.strictEqual(rightItems[3], u.statsBtn);
    assert.strictEqual(rightItems[4], u.historyBtn);
    assert.strictEqual(rightItems[5], u.settingsBtn);
    assert.strictEqual(rightItems[6], u.fsBtn);

    // Compact subtitle clearance in landscape (94px instead of old 150px)
    ctx.api.unifiedPlayer.hudVisible = true;
    ctx.api.unifiedPlayer.renderSubtitle('Compact clearance check');
    assert.strictEqual(u.subsBox.style.bottom, '94px', 'Landscape HUD subtitle clearance should be compact (94px)');

    // Stylesheet uses full-width space-between dock without bulky centered frosted box
    const styleEl = ctx.api.unifiedPlayer.shadow.children.find((c) => c.tagName === 'STYLE');
    assert.ok(styleEl && styleEl.textContent.includes('justify-content: space-between'), 'Dock CSS must use space-between');
    ctx.api.unifiedPlayer.exit({ skipExitFullscreen: true });
  });

  await test('v2.5.0 priority F shortcut launches/exits Sub Stream and blocks site F listeners while respecting inputs & Ctrl+F', () => {
    assert.ok(USERSCRIPT_SOURCE.includes('@run-at       document-start'), 'Header must use @run-at document-start for top shortcut priority');

    // 1. Top frame (YouTube watch page): site registers its own F listener AFTER userscript -> must be bypassed!
    const vid = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 10, duration: 600 });
    const yt = loadFrameSandbox({ isTop: true, videos: [vid], origin: 'https://www.youtube.com', pathname: '/watch' });
    let siteKeyDownCount = 0;
    let siteKeyUpCount = 0;
    yt.win.addEventListener('keydown', (e) => { if (String(e.key).toLowerCase() === 'f') siteKeyDownCount += 1; });
    yt.win.addEventListener('keyup', (e) => { if (String(e.key).toLowerCase() === 'f') siteKeyUpCount += 1; });

    // Press F -> launches Sub Stream Unified Player & blocks YouTube's listener completely
    const downEvt = yt.win._dispatchWindowEvent('keydown', { key: 'f', code: 'KeyF', target: yt.doc.body });
    const upEvt = yt.win._dispatchWindowEvent('keyup', { key: 'f', code: 'KeyF', target: yt.doc.body });
    assert.strictEqual(downEvt.defaultPrevented, true, 'F keydown must call preventDefault()');
    assert.strictEqual(downEvt._stoppedImmediate, true, 'F keydown must call stopImmediatePropagation()');
    assert.strictEqual(upEvt._stoppedImmediate, true, 'Matching F keyup must also be suppressed');
    assert.strictEqual(siteKeyDownCount, 0, 'Site F keydown handler must NEVER run');
    assert.strictEqual(siteKeyUpCount, 0, 'Site F keyup handler must NEVER run');
    assert.strictEqual(yt.api.unifiedPlayer.active, true, 'Pressing F must launch Sub Stream Unified Player');

    // Typing F inside our own search input (closed shadow root) must NOT exit Unified Player!
    const searchInput = yt.api.unifiedPlayer.ui.ccSearchInput;
    yt.api.unifiedPlayer.shadow.activeElement = searchInput;
    yt.win._dispatchWindowEvent('keydown', { key: 'f', code: 'KeyF', target: yt.api.unifiedPlayer.stageHost });
    assert.strictEqual(yt.api.unifiedPlayer.active, true, 'Typing F inside Sub Stream search input must not close player');
    yt.api.unifiedPlayer.shadow.activeElement = null;

    // Pressing F again -> cleanly exits Sub Stream Unified Player & still blocks YouTube's listener
    yt.win._dispatchWindowEvent('keydown', { key: 'f', code: 'KeyF', target: yt.doc.body });
    yt.win._dispatchWindowEvent('keyup', { key: 'f', code: 'KeyF', target: yt.doc.body });
    assert.strictEqual(yt.api.unifiedPlayer.active, false, 'Second F press must exit Sub Stream Unified Player');
    assert.strictEqual(siteKeyDownCount, 0, 'Site F listener must stay bypassed on exit press too');

    // 2. Ctrl+F (browser Find) and typing inside page <input> must pass through untouched!
    const ctrlF = yt.win._dispatchWindowEvent('keydown', { key: 'f', code: 'KeyF', ctrlKey: true, target: yt.doc.body });
    assert.strictEqual(ctrlF.defaultPrevented, false, 'Ctrl+F must NOT be hijacked');
    assert.strictEqual(yt.api.unifiedPlayer.active, false);

    const inputEl = createMockElement('input');
    const inputF = yt.win._dispatchWindowEvent('keydown', { key: 'f', code: 'KeyF', target: inputEl });
    assert.strictEqual(inputF.defaultPrevented, false, 'Typing F inside <input> must NOT be hijacked');
    assert.strictEqual(yt.api.unifiedPlayer.active, false);

    // 3. YouTube Shorts, Messenger, and zero-video pages must NOT hijack F
    const shorts = loadFrameSandbox({ isTop: true, videos: [createMockVideo()], origin: 'https://www.youtube.com', pathname: '/shorts/xyz' });
    const shortsEvt = shorts.win._dispatchWindowEvent('keydown', { key: 'f', code: 'KeyF', target: shorts.doc.body });
    assert.strictEqual(shortsEvt.defaultPrevented, false, 'YouTube Shorts must not hijack F');
    assert.strictEqual(shorts.api.unifiedPlayer.active, false);

    const messenger = loadFrameSandbox({ isTop: true, videos: [createMockVideo()], origin: 'https://www.messenger.com', pathname: '/t/1' });
    const msgEvt = messenger.win._dispatchWindowEvent('keydown', { key: 'f', code: 'KeyF', target: messenger.doc.body });
    assert.strictEqual(msgEvt.defaultPrevented, false, 'Messenger must not hijack F');

    const article = loadFrameSandbox({ isTop: true, videos: [], origin: 'https://news.example', pathname: '/post/1' });
    const artEvt = article.win._dispatchWindowEvent('keydown', { key: 'f', code: 'KeyF', target: article.doc.body });
    assert.strictEqual(artEvt.defaultPrevented, false, 'Zero-video pages must not hijack F');

    // 4. Child iframe video (e.g. focused vloe.tv JWPlayer iframe): F launches Sub Stream & blocks iframe player listener
    const iframeVid = createMockVideo({ width: 800, height: 450, paused: false });
    const child = loadFrameSandbox({ isTop: false, videos: [iframeVid], topWindow: { postMessage() {} }, origin: 'https://vloe.tv' });
    let jwCalls = 0;
    child.win.addEventListener('keydown', () => { jwCalls += 1; });
    child.win._dispatchWindowEvent('keydown', { key: 'f', code: 'KeyF', target: child.doc.body });
    assert.strictEqual(jwCalls, 0, 'Child iframe player F listener must be bypassed');
    assert.strictEqual(child.api.unifiedPlayer.active, true, 'Pressing F in focused video iframe must launch Sub Stream');
    child.api.unifiedPlayer.exit({ skipExitFullscreen: true });
  });

  await test('v2.6.0 fixes Spacebar keyup leak, revamps popovers (4x2 offset grid, compact Speed/Quality, 3-tab Settings), and adds 0-9/< / > shortcuts', () => {
    const vid = createMockVideo({ width: 1280, height: 720, paused: true, currentTime: 20, duration: 1000 });
    vid.play = () => { vid.paused = false; return Promise.resolve(); };
    vid.pause = () => { vid.paused = true; };

    const ctx = loadFrameSandbox({ isTop: true, videos: [vid], origin: 'https://www.youtube.com', pathname: '/watch' });
    let ytSpaceCalls = 0;
    ctx.win.addEventListener('keydown', (e) => { if (e.key === ' ' || e.code === 'Space') ytSpaceCalls += 1; });
    ctx.win.addEventListener('keyup', (e) => { if (e.key === ' ' || e.code === 'Space') ytSpaceCalls += 1; });

    ctx.api.unifiedPlayer.enter(vid, { requestFs: false, titleHint: 'Spacebar Test' });
    assert.strictEqual(vid.paused, true);

    // 1. Spacebar keydown unpauses, keyup is suppressed, and YouTube never sees keydown or keyup!
    const spDown = ctx.win._dispatchWindowEvent('keydown', { key: ' ', code: 'Space', target: ctx.doc.body });
    const spUp = ctx.win._dispatchWindowEvent('keyup', { key: ' ', code: 'Space', target: ctx.doc.body });
    assert.strictEqual(vid.paused, false, 'Space keydown must unpause video');
    assert.strictEqual(spDown._stoppedImmediate, true, 'Space keydown must stopImmediatePropagation');
    assert.strictEqual(spUp._stoppedImmediate, true, 'Space keyup must be suppressed so video stays unpaused');
    assert.strictEqual(ytSpaceCalls, 0, 'Site Spacebar listeners must never fire');

    // Held-down Spacebar repeat must NOT double-toggle back to paused
    ctx.win._dispatchWindowEvent('keydown', { key: ' ', code: 'Space', repeat: true, target: ctx.doc.body });
    assert.strictEqual(vid.paused, false, 'Repeat Spacebar keydown must not re-pause');

    // 2. 0-9 percentage jump & < / > speed step shortcuts
    ctx.win._dispatchWindowEvent('keydown', { key: '5', code: 'Digit5', target: ctx.doc.body });
    assert.strictEqual(vid.currentTime, 500, 'Pressing 5 should jump to 50% (500s)');
    ctx.win._dispatchWindowEvent('keydown', { key: '>', shiftKey: true, code: 'Period', target: ctx.doc.body });
    assert.strictEqual(ctx.api.unifiedPlayer.settings.playerSpeed, 1.25, 'Pressing > should step speed up to 1.25x');
    ctx.win._dispatchWindowEvent('keydown', { key: '<', shiftKey: true, code: 'Comma', target: ctx.doc.body });
    assert.strictEqual(ctx.api.unifiedPlayer.settings.playerSpeed, 1, 'Pressing < should step speed back to 1x');

    // 3. Revamped Popovers: Subtitles 4x2 offset grid, compact Speed/Quality, 3-tab Settings
    const u = ctx.api.unifiedPlayer.ui;
    assert.strictEqual(u.ccDelayButtons.length, 8, 'Timing Offset should be a symmetric 4x2 grid (8 buttons)');
    u.speedBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(ctx.api.unifiedPlayer.panelTab, 'speed');
    assert.strictEqual(u.ccPanel.classList.contains('compact'), true, 'Speed popover should use compact width');

    u.settingsBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(ctx.api.unifiedPlayer.panelTab, 'settings');
    assert.strictEqual(u.stTabCaptions.hidden, false);
    assert.strictEqual(u.stTabPlayback.hidden, true);
    u.stTabButtons[1].dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(u.stTabCaptions.hidden, true);
    assert.strictEqual(u.stTabPlayback.hidden, false, 'Clicking Playback tab should switch in place');

    ctx.api.unifiedPlayer.exit({ skipExitFullscreen: true });
  });

  await test('v2.6.1 auto-loads English subtitle by default when available and respects On/Off toggle', () => {
    // 1. autoLoadSub defaults to true
    const def = loadFrameSandbox({ isTop: true, videos: [] });
    assert.strictEqual(def.api.loadSettings().autoLoadSub, true, 'autoLoadSub should default to true');

    // 2. Non-YouTube HTML5 <video> with English textTrack auto-enables it when autoLoadSub is On
    const vid = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 5, duration: 600 });
    const jaTrack = { kind: 'subtitles', language: 'ja', label: 'Japanese', mode: 'disabled' };
    const enTrack = { kind: 'subtitles', language: 'en', label: 'English', mode: 'disabled' };
    vid.textTracks = [jaTrack, enTrack];

    const site = loadFrameSandbox({ isTop: true, videos: [vid], origin: 'https://roshy.tv', pathname: '/watch/1' });
    site.api.unifiedPlayer.enter(vid, { requestFs: false });
    assert.strictEqual(enTrack.mode, 'showing', 'English <track> should auto-enable when autoLoadSub is On');
    assert.strictEqual(jaTrack.mode, 'disabled');

    // 3. Toggle Off in Settings -> Captions -> updates setting and skips auto-load on next enter
    const u = site.api.unifiedPlayer.ui;
    const offBtn = u.stAutoLoadSubButtons[1];
    offBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(site.api.loadSettings().autoLoadSub, false, 'Clicking Off must persist autoLoadSub: false');
    site.api.unifiedPlayer.exit({ skipExitFullscreen: true });

    enTrack.mode = 'disabled';
    site.api.unifiedPlayer.enter(vid, { requestFs: false });
    assert.strictEqual(enTrack.mode, 'disabled', 'Must NOT auto-load when autoLoadSub is Off');
    site.api.unifiedPlayer.exit({ skipExitFullscreen: true });

    // 4. YouTube json3 rolling/overlapping cues must clamp & deduplicate so text never stacks 2x
    const rolling = site.api.parseYouTubeJson3Cues({
      events: [
        { tStartMs: 1000, dDurationMs: 5000, segs: [{ utf8: 'it wouldn\'t be Mario Kart' }] },
        { tStartMs: 1020, dDurationMs: 5000, segs: [{ utf8: 'it wouldn\'t be Mario Kart\nin real life' }] },
        { tStartMs: 2500, dDurationMs: 4000, segs: [{ utf8: 'if we didn\'t have mystery boxes.' }] },
      ],
    });
    assert.strictEqual(rolling.length, 2, 'Near-simultaneous prefix cue should be deduplicated');
    assert.strictEqual(rolling[0].endMs, 2500, 'First cue endMs must clamp to next cue startMs');
    const activeAt3s = site.api.getActiveSubtitle(rolling, 3000, 0);
    assert.strictEqual(activeAt3s.text, 'if we didn\'t have mystery boxes.', 'Only one cue should be active at 3.0s');

    // 5. YouTube DOM mirror must deduplicate duplicate .caption-window / .ytp-caption-segment nodes
    const ytWin1 = createMockElement('div');
    ytWin1.classList.add('caption-window');
    const seg1a = createMockElement('span'); seg1a.classList.add('ytp-caption-segment'); seg1a.textContent = "it wouldn't be Mario Kart";
    const seg1b = createMockElement('span'); seg1b.classList.add('ytp-caption-segment'); seg1b.textContent = 'in real life';
    const seg1c = createMockElement('span'); seg1c.classList.add('ytp-caption-segment'); seg1c.textContent = "if we didn't have mystery boxes.";
    ytWin1.appendChild(seg1a); ytWin1.appendChild(seg1b); ytWin1.appendChild(seg1c);

    const ytWin2 = createMockElement('div');
    ytWin2.classList.add('caption-window');
    const seg2a = createMockElement('span'); seg2a.classList.add('ytp-caption-segment'); seg2a.textContent = "it wouldn't be Mario Kart";
    const seg2b = createMockElement('span'); seg2b.classList.add('ytp-caption-segment'); seg2b.textContent = 'in real life';
    const seg2c = createMockElement('span'); seg2c.classList.add('ytp-caption-segment'); seg2c.textContent = "if we didn't have mystery boxes.";
    ytWin2.appendChild(seg2a); ytWin2.appendChild(seg2b); ytWin2.appendChild(seg2c);

    const ytContainer = createMockElement('div');
    ytContainer.classList.add('ytp-caption-window-container');
    ytContainer.appendChild(ytWin1);
    ytContainer.appendChild(ytWin2);
    const mockYtDoc = {
      querySelector: (s) => (s === '.ytp-caption-window-container' ? ytContainer : null),
    };
    const mirrored = site.api.readYouTubeDomCaptionText(mockYtDoc);
    assert.strictEqual(
      mirrored,
      "it wouldn't be Mario Kart\nin real life\nif we didn't have mystery boxes.",
      'Duplicate DOM caption windows must collapse into one clean block'
    );
  });

  await test('v2.7.0 Statistics popover collects real video telemetry, info hash, and toggles via Stats button and I shortcut', () => {
    const hash = '682a9af6741245f2ae95768a86ae3b53e0fdaaef';
    const v = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 25, duration: 100 });
    v.videoWidth = 1920;
    v.videoHeight = 1080;
    v.currentSrc = `https://cdn.example.com/torrent/${hash}/video.mp4`;
    v.buffered = {
      length: 1,
      start: (i) => (i === 0 ? 0 : 0),
      end: (i) => (i === 0 ? 45 : 0),
    };
    v.getVideoPlaybackQuality = () => ({ totalVideoFrames: 1000, droppedVideoFrames: 3 });

    const site = loadFrameSandbox({
      isTop: true,
      videos: [v],
      origin: 'https://watch.example.com',
      pathname: `/stream/${hash}`,
    });

    const stats = site.api.collectVideoStats(site.doc, v);
    assert.strictEqual(stats.qualityText, '1080p', 'Quality label should resolve from 1920x1080 videoWidth/Height');
    assert.strictEqual(stats.dimsText, '1920×1080', 'Dimensions should format with multiplication sign');
    assert.strictEqual(stats.droppedText, '3 / 1000 drop', 'Dropped frames should report dropped / total frames');
    assert.strictEqual(stats.bufferedText, '45.0 %', 'Buffered percentage should compute 45/100');
    assert.strictEqual(stats.bufferAheadText, '+20s ahead', 'Buffer ahead should format remaining buffered seconds');
    assert.strictEqual(stats.infoHash, hash, '40-char hex info hash should be extracted from currentSrc');
    assert.strictEqual(stats.sourceLabel, 'Info hash', 'Source label should switch to Info hash when hash is found');
    assert.strictEqual(stats.sourceValue, hash, 'Source value should hold the extracted info hash');

    const up = site.api.unifiedPlayer;
    up.enter(v, { requestFs: false, titleHint: 'Telemetry Test' });
    assert.strictEqual(up.active, true);
    assert.ok(up.ui.statsBtn, 'Unified player dock should include Stats button');
    assert.ok(up.ui.statsSection, 'Unified player panel should include statsSection');

    // Open Statistics popover directly with Stats button
    up.ccOpen = false;
    up.panelTab = 'subs';
    up.ui.statsBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(up.ccOpen, true, 'Clicking Stats button should open popover');
    assert.strictEqual(up.panelTab, 'stats', 'Clicking Stats button should switch panelTab to stats');
    assert.strictEqual(up.ui.panelTitle.textContent, 'Statistics', 'Popover title should say Statistics');
    assert.strictEqual(up.ui.statsCol1Val.textContent, '1080p', 'Stats cell 1 should display 1080p');
    assert.strictEqual(up.ui.statsCol3Val.textContent, '45.0 %', 'Stats cell 3 should display 45.0 % buffered');
    assert.strictEqual(up.ui.statsSrcLbl.textContent, 'Info hash', 'Stats source label should show Info hash');
    assert.strictEqual(up.ui.statsSrcVal.textContent, hash, 'Stats source text should display extracted info hash');

    // Pressing I key while fullscreen closes Stats popover, then re-opens it
    site.win._dispatchWindowEvent('keydown', { key: 'i', code: 'KeyI', target: site.doc.body });
    assert.strictEqual(up.ccOpen, false, 'Pressing I while Stats open should close the popover');
    site.win._dispatchWindowEvent('keydown', { key: 'i', code: 'KeyI', target: site.doc.body });
    assert.strictEqual(up.ccOpen, true, 'Pressing I while closed should open the Statistics popover');
    assert.strictEqual(up.panelTab, 'stats', 'Pressing I should open Statistics tab');
    up.exit({ skipExitFullscreen: true });
  });

  await test('v2.8.0 mobile rotated seekbar & stage scrub, pinch/UI zoom, non-YouTube History, and GitHub Gist sync', async () => {
    // 1. Mobile Portrait Viewport in CSS force-landscape: rotated seekbar maps Y axis cleanly & pinch zoom works
    const v = createMockVideo({ width: 390, height: 844, paused: false, currentTime: 100, duration: 1000 });
    const mob = loadFrameSandbox({
      isTop: true,
      videos: [v],
      origin: 'https://roshy.tv',
      pathname: '/watch/dldss-596',
    });
    mob.win.innerWidth = 390;
    mob.win.innerHeight = 844;
    const up = mob.api.unifiedPlayer;
    up.enter(v, { requestFs: false, titleHint: 'DLDSS-596 - Stream' });

    // Confirm default force-landscape activates on portrait phone viewport
    assert.strictEqual(up.ui.shell.classList.contains('force-landscape'), true, 'Portrait mobile should enter force-landscape CSS');
    // Mock rotated bounding rect of seekWrap (90deg clockwise => bar runs vertically along height 600px, width is ~28px)
    up.ui.seekWrap.getBoundingClientRect = () => ({ left: 20, top: 100, right: 48, bottom: 700, width: 28, height: 600 });
    up.ui.gestures.getBoundingClientRect = () => ({ left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 });

    // Drag along rotated Y midpoint (clientY = 400 -> 50% of 100..700 => 500s) even while clientX stays fixed at 30
    up.ui.seekWrap.dispatchEvent({ type: 'pointerdown', button: 0, pointerId: 1, clientX: 30, clientY: 400, stopPropagation() {} });
    assert.strictEqual(Math.round(v.currentTime), 500, 'Force-landscape seekbar must map clientY along rotated bar height to 50%');
    up.ui.seekWrap.dispatchEvent({ type: 'pointermove', pointerId: 1, clientX: 30, clientY: 550, stopPropagation() {} });
    assert.strictEqual(Math.round(v.currentTime), 750, 'Force-landscape drag to 75% height must seek to 750s');
    up.ui.seekWrap.dispatchEvent({ type: 'pointerup', pointerId: 1, stopPropagation() {} });

    // Switching orientation to Auto clears force-landscape & force-portrait so phone upright orientation works natively
    up.lockScreenOrientation('auto', { silent: true });
    assert.strictEqual(up.ui.shell.classList.contains('force-landscape'), false, 'Auto orientation clears force-landscape');
    assert.strictEqual(up.ui.shell.classList.contains('force-portrait'), false, 'Auto orientation clears force-portrait');

    // Smoothed stage horizontal scrub commits cleanly on pointerup (and aborts safely on pointercancel)
    v.currentTime = 200;
    up.ui.gestures.dispatchEvent({ type: 'pointerdown', pointerType: 'touch', pointerId: 5, clientX: 100, clientY: 300 });
    up.ui.gestures.dispatchEvent({ type: 'pointermove', pointerType: 'touch', pointerId: 5, clientX: 250, clientY: 302 });
    up.ui.gestures.dispatchEvent({ type: 'pointerup', pointerType: 'touch', pointerId: 5, clientX: 250, clientY: 302 });
    assert.ok(v.currentTime > 210 && v.currentTime < 260, 'Horizontal swipe scrub should advance playback time smoothly on release');
    const committedT = v.currentTime;
    up.ui.gestures.dispatchEvent({ type: 'pointerdown', pointerType: 'touch', pointerId: 6, clientX: 100, clientY: 300 });
    up.ui.gestures.dispatchEvent({ type: 'pointermove', pointerType: 'touch', pointerId: 6, clientX: 350, clientY: 300 });
    up.ui.gestures.dispatchEvent({ type: 'pointercancel', pointerType: 'touch', pointerId: 6, clientX: 350, clientY: 300 });
    assert.strictEqual(v.currentTime, committedT, 'Cancelled swipe must not jump video position');

    // 2. Multi-touch pinch zoom (0.75x - 3.00x) + pan + UI Zoom chip + keyboard shortcuts (=, -, Z)
    up.ui.gestures.dispatchEvent({ type: 'pointerdown', pointerType: 'touch', pointerId: 11, clientX: 145, clientY: 422 });
    up.ui.gestures.dispatchEvent({ type: 'pointerdown', pointerType: 'touch', pointerId: 12, clientX: 245, clientY: 422 });
    up.ui.gestures.dispatchEvent({ type: 'pointermove', pointerType: 'touch', pointerId: 12, clientX: 345, clientY: 422 });
    assert.strictEqual(up.videoZoom, 2, 'Doubling pinch finger distance from 100px to 200px must scale zoom to 2.00x');
    assert.strictEqual(up.ui.zoomChipBtn.hidden, false, 'Top-bar Zoom reset chip must appear when zoomed');
    up.ui.gestures.dispatchEvent({ type: 'pointerup', pointerType: 'touch', pointerId: 11 });
    up.ui.gestures.dispatchEvent({ type: 'pointerup', pointerType: 'touch', pointerId: 12 });

    // Tapping Zoom Reset chip returns to 1.00x and hides chip
    up.ui.zoomChipBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(up.videoZoom, 1, 'Clicking Zoom reset chip must reset zoom to 1.00x');
    assert.strictEqual(up.ui.zoomChipBtn.hidden, true, 'Zoom reset chip must hide at 1.00x');

    // Keyboard = / - / Z zoom shortcuts
    mob.win._dispatchWindowEvent('keydown', { key: '=', code: 'Equal', target: mob.doc.body });
    assert.ok(Math.abs(up.videoZoom - 1.15) < 0.01, 'Pressing = should zoom in to 1.15x');
    mob.win._dispatchWindowEvent('keydown', { key: 'z', code: 'KeyZ', target: mob.doc.body });
    assert.strictEqual(up.videoZoom, 1, 'Pressing Z while zoomed should reset to 1.00x');
    mob.win._dispatchWindowEvent('keydown', { key: '-', code: 'Minus', target: mob.doc.body });
    assert.ok(Math.abs(up.videoZoom - 0.85) < 0.01, 'Pressing - should zoom out to 0.85x');

    up.exit({ skipExitFullscreen: true });
    assert.strictEqual(up.videoZoom, 1, 'Exiting Unified Player must reset zoom state to 1.00x');

    // 3. Non-YouTube Watch History records watched videos, renders History drawer, ignores YouTube
    mob.api.recordWatchHistory({
      url: 'https://roshy.tv/watch/ep-7?utm_source=fb&ep=7',
      title: 'DLDSS-596 Watch Online Full HD',
      currentTime: 640,
      duration: 1800,
      subtitleName: 'dldss-596.en.srt',
    });
    const ytMock = loadFrameSandbox({ isTop: true, origin: 'https://www.youtube.com', pathname: '/watch' });
    const ytSaved = ytMock.api.recordWatchHistory({
      url: 'https://www.youtube.com/watch?v=abc123',
      title: 'YouTube Video Should Be Ignored',
      currentTime: 120,
      duration: 600,
    });
    assert.strictEqual(ytSaved, null, 'YouTube videos must be strictly ignored in Watch History');

    const hist = mob.api.getSortedHistoryList();
    assert.strictEqual(hist.length, 2, 'Watch History should contain exited video + recorded episode (stripping tracking params)');
    assert.ok(hist.some((h) => h.url === 'https://roshy.tv/watch/ep-7?ep=7'), 'Tracking params stripped while keeping ep=7');

    // Drawer History Tab + single-row delete updates in place & records tombstone
    const tc = mob.api.topController;
    tc.setDrawerOpen(true);
    tc.ui.navHistoryBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(tc.drawerTab, 'history', 'Clicking History tab switches drawer to History');
    assert.strictEqual(tc.ui.historyView.hidden, false, 'History view must become visible');
    assert.strictEqual(tc.ui.histList.children.length, 2, 'History list renders 2 entries');
    tc.ui.histList.children[0].children[0].children[1].dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(mob.api.getSortedHistoryList().length, 1, 'Deleting one row leaves 1 entry + tombstone');

    // 4. Cross-Device GitHub Gist Sync & Conflict-Free Merge (tombstones & timestamps)
    let patchedGistBody = null;
    const remoteGistStore = {
      v: 1,
      updatedAt: Date.now(),
      items: {
        'https://anime.example/ep-1': {
          url: 'https://anime.example/ep-1',
          title: 'Frieren Ep 1 (from PC)',
          host: 'anime.example',
          currentTime: 910,
          duration: 1420,
          updatedAt: Date.now() - 500,
        },
      },
      deleted: {},
    };
    const syncCtx = loadFrameSandbox({
      isTop: true,
      origin: 'https://roshy.tv',
      pathname: '/watch/1',
      gmXhrHandler: (opts) => {
        if (opts.method === 'GET' && opts.url.includes('/gists/gist123')) {
          opts.onload({
            status: 200,
            responseText: JSON.stringify({
              id: 'gist123',
              files: { 'substream-sync.json': { content: JSON.stringify(remoteGistStore) } },
            }),
          });
          return;
        }
        if (opts.method === 'PATCH' && opts.url.includes('/gists/gist123')) {
          patchedGistBody = JSON.parse(opts.data);
          opts.onload({ status: 200, responseText: JSON.stringify({ id: 'gist123' }) });
          return;
        }
        opts.onload({ status: 404, responseText: '{}' });
      },
    });
    syncCtx.api.recordWatchHistory({
      url: 'https://movies.example/watch/9',
      title: 'Phone Movie',
      currentTime: 300,
      duration: 5400,
    });
    const code = syncCtx.api.encodePairingCode({ provider: 'gist', gistId: 'gist123', token: 'ghp_test_token' });
    const decoded = syncCtx.api.decodePairingCode(code);
    assert.strictEqual(decoded.gistId, 'gist123', 'Pairing code round-trip must preserve gistId');
    assert.strictEqual(decoded.token, 'ghp_test_token', 'Pairing code round-trip must preserve token');
    syncCtx.api.saveSyncConfig(decoded);

    const syncRes = await syncCtx.api.runCloudSyncNow({ reason: 'test' });
    assert.strictEqual(syncRes.ok, true, 'Cloud Gist sync round-trip must succeed');
    assert.strictEqual(syncCtx.api.getSortedHistoryList().length, 2, 'Sync must merge PC Gist entry + Phone local entry');
    assert.ok(patchedGistBody && patchedGistBody.files['substream-sync.json'], 'Sync must PATCH merged JSON back to Gist');

    // 5. Fullscreen History panel + dock shortcuts (C=Subs, D=Speed, Q=Quality, I=Stats, H=History, S=Settings)
    const fsVid = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 60, duration: 1200 });
    const fsCtx = loadFrameSandbox({
      isTop: true,
      videos: [fsVid],
      origin: 'https://roshy.tv',
      pathname: '/watch/1',
      gmStore: syncCtx.gmStore,
    });
    const fsUp = fsCtx.api.unifiedPlayer;
    fsUp.enter(fsVid, { requestFs: false, titleHint: 'Shortcut Test' });

    fsCtx.win._dispatchWindowEvent('keydown', { key: 'd', code: 'KeyD', target: fsCtx.doc.body });
    assert.strictEqual(fsUp.ccOpen, true);
    assert.strictEqual(fsUp.panelTab, 'speed', 'D key must open Playback Speed popover');

    fsCtx.win._dispatchWindowEvent('keydown', { key: 'c', code: 'KeyC', target: fsCtx.doc.body });
    assert.strictEqual(fsUp.panelTab, 'subs', 'C key must switch to Subtitles popover');

    fsCtx.win._dispatchWindowEvent('keydown', { key: 's', code: 'KeyS', target: fsCtx.doc.body });
    assert.strictEqual(fsUp.panelTab, 'settings', 'S key must open Settings popover');

    fsCtx.win._dispatchWindowEvent('keydown', { key: 'h', code: 'KeyH', target: fsCtx.doc.body });
    assert.strictEqual(fsUp.panelTab, 'history', 'H key must open Fullscreen Watch History popover');
    assert.strictEqual(fsUp.ui.panelTitle.textContent, 'Watch History');
    assert.strictEqual(fsUp.ui.fsHistList.children.length, 3, 'Fullscreen History must display current + synced watched items');

    // Press H again closes History popover
    fsCtx.win._dispatchWindowEvent('keydown', { key: 'h', code: 'KeyH', target: fsCtx.doc.body });
    assert.strictEqual(fsUp.ccOpen, false, 'Pressing H again should close Watch History popover');
    fsUp.exit({ skipExitFullscreen: true });
  });

  await test('v2.8.1 History Resume seeks immediately on same page, queues pending auto-seek on navigation, and resolves topUrl inside player iframes', () => {
    const sharedStore = {};
    // 1. Same-page Resume inside Unified Player seeks directly without reloading
    const vidSame = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 12, duration: 2400 });
    const sameCtx = loadFrameSandbox({
      isTop: true,
      videos: [vidSame],
      origin: 'https://roshy.tv',
      pathname: '/watch/ep-5',
      gmStore: sharedStore,
    });
    const upSame = sameCtx.api.unifiedPlayer;
    upSame.enter(vidSame, { requestFs: false, titleHint: 'Episode 5' });
    sameCtx.api.resumeHistoryItem({ url: 'https://roshy.tv/watch/ep-5', currentTime: 845 });
    assert.strictEqual(vidSame.currentTime, 845, 'Clicking Resume on same open video must seek immediately to 845s');
    upSame.exit({ skipExitFullscreen: true });

    // 2. Navigating to another History entry saves Pending Resume and auto-seeks when target <video> reaches readyState >= 1
    sameCtx.api.resumeHistoryItem({ url: 'https://movies.example/watch/99', currentTime: 1240 });
    assert.strictEqual(sameCtx.win.location.href, 'https://movies.example/watch/99', 'Resume must navigate to target URL');

    // Simulate landing on https://movies.example/watch/99 with pre-play video at readyState 0 -> then loadedmetadata
    const targetVid = createMockVideo({ width: 1280, height: 720, paused: true, currentTime: 0, duration: 3600 });
    targetVid.readyState = 0;
    const destCtx = loadFrameSandbox({
      isTop: true,
      videos: [targetVid],
      origin: 'https://movies.example',
      pathname: '/watch/99',
      gmStore: sharedStore,
    });
    const pendingBeforeReady = destCtx.api.getPendingResumeForUrl('https://movies.example/watch/99');
    assert.strictEqual(pendingBeforeReady.currentTime, 1240, 'Destination page must read pending resume timestamp from shared GM store');
    assert.strictEqual(destCtx.api.applyPendingResumeToVideo(targetVid), false, 'Must wait until readyState >= 1 before seeking');

    targetVid.readyState = 4;
    const applied = destCtx.api.applyPendingResumeToVideo(targetVid);
    assert.strictEqual(applied, true, 'Must auto-seek as soon as metadata is loaded');
    assert.strictEqual(targetVid.currentTime, 1240, 'Target video currentTime must automatically jump to 1240s');

    // 3. Cross-origin child iframe uses topUrl from frame:page-meta so History records streaming page URL (not embed CDN URL)
    const embedVid = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 500, duration: 1800 });
    const topMsgs = [];
    const topWinMock = {
      postMessage(data) { topMsgs.push(data); },
    };
    const childCtx = loadFrameSandbox({
      isTop: false,
      videos: [embedVid],
      origin: 'https://cdn-embed.example',
      pathname: '/e/token999',
      topWindow: topWinMock,
      gmStore: sharedStore,
    });
    childCtx.win._receiveMessage({
      [childCtx.api.PROTOCOL_KEY]: true,
      type: 'frame:page-meta',
      frameId: childCtx.api.FRAME_ID,
      topUrl: 'https://anime.example/watch/ep-8?utm_source=test',
      topTitle: 'Frieren Episode 8 Watch Online',
      queryHint: 'Frieren Episode 8',
    }, topWinMock);

    assert.strictEqual(
      childCtx.api.activeHistoryPageUrl(),
      'https://anime.example/watch/ep-8',
      'Child player iframe must resolve activeHistoryPageUrl() to normalized topUrl'
    );
    childCtx.api.saveResumeTime(500, 1800);
    const savedList = childCtx.api.getSortedHistoryList();
    assert.ok(
      savedList.some((h) => h.url === 'https://anime.example/watch/ep-8' && h.currentTime === 500),
      'History from child iframe must save under topUrl so Resume opens the actual page'
    );
    assert.ok(
      !savedList.some((h) => h.url.includes('cdn-embed.example')),
      'Raw embed iframe CDN URL must NOT pollute History when topUrl is known'
    );

    // Clicking Resume from inside child iframe relays history:navigate up to top window
    childCtx.api.resumeHistoryItem({ url: 'https://movies.example/watch/123', currentTime: 400 });
    const navMsg = topMsgs.find((m) => m && m.type === 'history:navigate');
    assert.ok(navMsg && navMsg.url === 'https://movies.example/watch/123', 'Resume clicked inside iframe must navigate top window');
  });

  await test('v2.9.0 3-tier Video & Subtitle Downloader: YouTube, Direct MP4, HLS playlist parser, .srt export, and G shortcut', () => {
    // 1. Direct MP4 video detection & sanitized filename
    const mp4Vid = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 10, duration: 600 });
    mp4Vid.currentSrc = 'https://cdn.example.com/videos/movie.mp4?token=abc';
    const directCtx = loadFrameSandbox({
      isTop: true,
      videos: [mp4Vid],
      origin: 'https://watch.example.com',
      pathname: '/film/1',
      title: 'My Movie: HD/4K?',
    });
    const directInfo = directCtx.api.resolveDownloadInfo(directCtx.doc, mp4Vid);
    assert.strictEqual(directInfo.kind, 'direct');
    assert.strictEqual(directInfo.url, 'https://cdn.example.com/videos/movie.mp4?token=abc');
    assert.strictEqual(directInfo.fileName, 'My Movie HD 4K.mp4');

    // 2. Sniffed HLS .m3u8 fallback when <video> uses blob: MSE URL
    const blobVid = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 10, duration: 600 });
    blobVid.currentSrc = 'blob:https://watch.example.com/12345';
    directCtx.api.recordSniffedMediaUrl('https://stream.cdn.example/hls/master.m3u8?sig=xyz');
    const hlsInfo = directCtx.api.resolveDownloadInfo(directCtx.doc, blobVid);
    assert.strictEqual(hlsInfo.kind, 'hls');
    assert.strictEqual(hlsInfo.url, 'https://stream.cdn.example/hls/master.m3u8?sig=xyz');
    assert.ok(hlsInfo.ytDlpCmd.includes('master.m3u8'));

    // 3. HLS master-to-media parsing & DRM detection
    const master = [
      '#EXTM3U',
      '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=640x360',
      'low/index.m3u8',
      '#EXT-X-STREAM-INF:BANDWIDTH=4800000,RESOLUTION=1920x1080',
      'high/index.m3u8',
    ].join('\n');
    const parsedMaster = directCtx.api.parseHlsPlaylist(master, 'https://stream.cdn.example/hls/master.m3u8');
    assert.strictEqual(parsedMaster.isMaster, true);
    assert.strictEqual(parsedMaster.encrypted, false);
    assert.strictEqual(parsedMaster.bestVariant.url, 'https://stream.cdn.example/hls/high/index.m3u8');
    assert.strictEqual(parsedMaster.bestVariant.resolution, '1920x1080');

    const drmPlaylist = '#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="key.bin"\nseg0.ts\n';
    const parsedDrm = directCtx.api.parseHlsPlaylist(drmPlaylist, 'https://stream.cdn.example/hls/high/index.m3u8');
    assert.strictEqual(parsedDrm.encrypted, true);
    assert.strictEqual(parsedDrm.encryptMethod, 'AES-128');

    // 4. Synced .srt export with timing offset
    const srt = directCtx.api.exportCuesToSrt([
      { startMs: 1000, endMs: 3500, text: 'Hello world' },
      { startMs: 5000, endMs: 7000, text: 'Line two' },
    ], 1500);
    assert.ok(srt.includes('00:00:02,500 --> 00:00:05,000'), 'Delay offset +1.5s must bake into exported .srt');
    assert.ok(srt.includes('00:00:06,500 --> 00:00:08,500'));

    // 5. YouTube detection + evdfrance/Cobalt URL handoff + G shortcut toggle
    const openedUrls = [];
    const ytVid = createMockVideo({ width: 1280, height: 720, paused: false, currentTime: 5, duration: 300 });
    const ytCtx = loadFrameSandbox({
      isTop: true,
      videos: [ytVid],
      origin: 'https://www.youtube.com',
      pathname: '/watch',
      title: 'Test YT Video - YouTube',
    });
    ytCtx.win.location.search = '?v=dQw4w9WgXcQ';
    ytCtx.win.open = (u) => { openedUrls.push(u); };
    const ytInfo = ytCtx.api.resolveDownloadInfo(ytCtx.doc, ytVid);
    assert.strictEqual(ytInfo.kind, 'youtube');
    assert.strictEqual(ytInfo.videoId, 'dQw4w9WgXcQ');

    const up = ytCtx.api.unifiedPlayer;
    up.enter(ytVid, { requestFs: false, titleHint: 'Test YT Video' });
    assert.ok(up.ui.dlBtn, 'Top bar should include Download button');
    ytCtx.win._dispatchWindowEvent('keydown', { key: 'g', code: 'KeyG', target: ytCtx.doc.body });
    assert.strictEqual(up.ccOpen, true);
    assert.strictEqual(up.panelTab, 'download', 'Pressing G must open Download popover');
    assert.strictEqual(up.ui.panelTitle.textContent, 'Download');
    assert.strictEqual(up.ui.dlKindBadge.textContent, 'YouTube · HD/4K');
    up.ui.dlPrimaryBtn.dispatchEvent({ type: 'click', stopPropagation() {} });
    assert.strictEqual(openedUrls[0], 'https://evdfrance.fr/convert/?id=dQw4w9WgXcQ', 'YouTube primary button must open evdfrance.fr like EasyTube V5');
    up.exit({ skipExitFullscreen: true });
  });
})();
