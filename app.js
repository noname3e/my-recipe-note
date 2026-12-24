'use strict';
/* ============================================================
   나의 레시피 노트 — app.js
   자유 배치(free-form) 레시피 캔버스 PWA · 의존성 없는 바닐라 JS
   데이터는 모두 이 기기의 IndexedDB에만 저장됩니다.
   ============================================================ */
(function () {

  /* ==========================================================
     1. 상수 & 유틸
     ========================================================== */
  var DB_NAME = 'recipe_canvas_db';
  var DB_VERSION = 1;
  var STORE = 'recipes';
  var LS_FALLBACK_KEY = 'recipe_canvas_fallback_v1';
  var LS_PROBE_KEY = 'recipe_canvas_fallback_probe';
  var LS_SEEDED_KEY = 'recipe_canvas_seeded_v1';

  var CANVAS_W = 360;          // 논리 캔버스 너비 (CSS px, 화면 너비에 맞춰 배율 적용)
  var DEFAULT_H = 560;
  var ADD_SPACE_STEP = 300;
  var MAX_HISTORY = 40;
  var MAX_IMAGE_EDGE = 1400;
  var JPEG_QUALITY = 0.82;

  var CATEGORIES = ['한식', '양식', '중식', '일식', '디저트/베이킹', '기타'];
  var CATEGORY_EMOJI = { '한식': '🍚', '양식': '🍝', '중식': '🥟', '일식': '🍣', '디저트/베이킹': '🍰', '기타': '🍳' };
  var PAPER_STYLES = [{ id: 'plain', label: '무지' }, { id: 'dots', label: '점선' }, { id: 'grid', label: '모눈' }];
  var TEXT_BGS = [
    { id: 'none', label: '투명', color: '' },
    { id: 'cream', label: '크림', color: '#F6EFE3' },
    { id: 'yellow', label: '노랑', color: '#FBF0C4' },
    { id: 'mint', label: '민트', color: '#DDEFE6' },
    { id: 'peach', label: '피치', color: '#F9DFD2' }
  ];
  var BG_IDS = ['none', 'cream', 'yellow', 'mint', 'peach'];
  var MIN_SIZES = { text: { w: 70, h: 44 }, image: { w: 56, h: 40 }, checklist: { w: 130, h: 72 } };

  var SVG_GRIP = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="8.5" cy="6" r="2.1"/><circle cx="15.5" cy="6" r="2.1"/><circle cx="8.5" cy="12" r="2.1"/><circle cx="15.5" cy="12" r="2.1"/><circle cx="8.5" cy="18" r="2.1"/><circle cx="15.5" cy="18" r="2.1"/></svg>';
  var SVG_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12.6l5 5 10-11"/></svg>';
  var SVG_STAR = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.6l2.86 5.9 6.5.9-4.73 4.56 1.16 6.46L12 17.34l-5.79 3.08 1.16-6.46L2.64 9.4l6.5-.9z"/></svg>';

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  var escAttr = esc;

  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function numOr(v, d) { var n = Number(v); return isFinite(n) ? n : d; }
  function genId(prefix) {
    return prefix + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }
  function round1(n) { return Math.round(n * 10) / 10; }
  function normRot(deg) {
    var r = deg % 360;
    if (r > 180) r -= 360;
    if (r <= -180) r += 360;
    return r;
  }
  function rotateVec(x, y, rad) {
    var c = Math.cos(rad), s = Math.sin(rad);
    return { x: x * c - y * s, y: x * s + y * c };
  }
  function safeId(v, prefix) {
    var s = (typeof v === 'string' ? v : '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 60);
    return s || genId(prefix);
  }

  function fmtDate(iso) {
    var d = iso ? new Date(iso) : null;
    if (!d || isNaN(d.getTime())) return '';
    var now = new Date();
    var sod = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    var dd = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    var days = Math.round((sod - dd) / 86400000);
    if (days === 0) return '오늘 ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (days === 1) return '어제';
    if (days > 1 && days < 7) return days + '일 전';
    if (d.getFullYear() === now.getFullYear()) return (d.getMonth() + 1) + '월 ' + d.getDate() + '일';
    return d.getFullYear() + '. ' + (d.getMonth() + 1) + '. ' + d.getDate() + '.';
  }

  function fmtBytes(n) {
    if (n == null || !isFinite(n)) return '';
    if (n < 1024) return Math.round(n) + ' B';
    if (n < 1024 * 1024) return (n / 1024).toFixed(0) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function readFileText(file) {
    if (file && typeof file.text === 'function') return file.text();
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '')); };
      fr.onerror = function () { reject(fr.error || new Error('read error')); };
      fr.readAsText(file);
    });
  }
  function fileToDataURL(file) {
    return new Promise(function (resolve, reject) {
      var fr = new FileReader();
      fr.onload = function () { resolve(String(fr.result || '')); };
      fr.onerror = function () { reject(fr.error || new Error('read error')); };
      fr.readAsDataURL(file);
    });
  }
  function downloadBlob(blob, filename) {
    if (typeof URL === 'undefined' || !URL.createObjectURL) return false;
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.rel = 'noopener';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    if (a.parentNode) a.parentNode.removeChild(a);
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 30000);
    return true;
  }

  /* ==========================================================
     2. 데이터 정규화 & 복제
     ========================================================== */
  function cloneBlock(b) {
    var o = {
      id: b.id, type: b.type,
      x: b.x || 0, y: b.y || 0, w: b.w || 100, h: b.h || 60,
      rotation: b.rotation || 0, z: b.z || 1
    };
    if (b.type === 'text') {
      o.text = b.text || '';
      o.fontSize = b.fontSize || 16;
      o.bold = !!b.bold;
      o.bg = b.bg || 'none';
    } else if (b.type === 'image') {
      o.src = b.src || '';           // 문자열은 불변 → 복제본끼리 참조 공유(메모리 절약)
      o.naturalW = b.naturalW || 1;
      o.naturalH = b.naturalH || 1;
      o.aspectLocked = b.aspectLocked !== false;
    } else if (b.type === 'checklist') {
      o.title = b.title || '재료';
      o.items = (b.items || []).map(function (it) { return { id: it.id, text: it.text || '', done: !!it.done }; });
      o.fontSize = b.fontSize || 15;
      o.bg = b.bg || 'cream';
    }
    return o;
  }

  function cloneRecipe(r) {
    return {
      id: r.id,
      title: r.title || '',
      category: r.category || '기타',
      rating: r.rating || 0,
      servings: r.servings || '',
      cookTime: r.cookTime || '',
      tags: Array.isArray(r.tags) ? r.tags.slice() : [],
      canvasBg: r.canvasBg || 'dots',
      canvasHeight: r.canvasHeight || DEFAULT_H,
      createdAt: r.createdAt || new Date().toISOString(),
      updatedAt: r.updatedAt || new Date().toISOString(),
      blocks: (r.blocks || []).map(cloneBlock)
    };
  }

  function normalizeBlock(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var type = raw.type;
    if (type !== 'text' && type !== 'image' && type !== 'checklist') return null;
    var b = {
      id: safeId(raw.id, 'b'),
      type: type,
      x: numOr(raw.x, 20), y: numOr(raw.y, 20),
      w: clamp(numOr(raw.w, 200), 20, CANVAS_W),
      h: clamp(numOr(raw.h, 80), 20, 6000),
      rotation: numOr(raw.rotation, 0),
      z: Math.round(numOr(raw.z, 1))
    };
    if (type === 'text') {
      b.text = typeof raw.text === 'string' ? raw.text : '';
      b.fontSize = clamp(numOr(raw.fontSize, 16), 10, 48);
      b.bold = !!raw.bold;
      b.bg = BG_IDS.indexOf(raw.bg) >= 0 ? raw.bg : 'none';
    } else if (type === 'image') {
      if (typeof raw.src !== 'string' || raw.src.indexOf('data:image/') !== 0) return null;
      b.src = raw.src;
      b.naturalW = numOr(raw.naturalW, 1) || 1;
      b.naturalH = numOr(raw.naturalH, 1) || 1;
      b.aspectLocked = raw.aspectLocked !== false;
    } else {
      b.title = (typeof raw.title === 'string' && raw.title.trim()) ? raw.title.slice(0, 40) : '재료';
      b.items = Array.isArray(raw.items) ? raw.items.filter(function (it) { return it && typeof it === 'object'; }).map(function (it) {
        return {
          id: safeId(it.id, 'i'),
          text: typeof it.text === 'string' ? it.text.slice(0, 200) : '',
          done: !!it.done
        };
      }) : [];
      b.fontSize = clamp(numOr(raw.fontSize, 15), 10, 40);
      b.bg = BG_IDS.indexOf(raw.bg) >= 0 ? raw.bg : 'cream';
    }
    return b;
  }

  function normalizeRecipe(raw) {
    if (!raw || typeof raw !== 'object') return null;
    var blocks = Array.isArray(raw.blocks) ? raw.blocks.map(normalizeBlock).filter(Boolean) : [];
    var title = typeof raw.title === 'string' ? raw.title.slice(0, 80) : '';
    if (!title && !blocks.length) return null;
    var now = new Date().toISOString();
    return {
      id: safeId(raw.id, 'r'),
      title: title || '제목 없음',
      category: CATEGORIES.indexOf(raw.category) >= 0 ? raw.category : '기타',
      rating: clamp(Math.round(numOr(raw.rating, 0)), 0, 5),
      servings: typeof raw.servings === 'string' ? raw.servings.slice(0, 30) : '',
      cookTime: typeof raw.cookTime === 'string' ? raw.cookTime.slice(0, 30) : '',
      tags: Array.isArray(raw.tags) ? raw.tags.filter(function (t) { return typeof t === 'string' && t.trim(); })
        .map(function (t) { return t.trim().slice(0, 24); }).slice(0, 12) : [],
      canvasBg: (raw.canvasBg === 'plain' || raw.canvasBg === 'dots' || raw.canvasBg === 'grid') ? raw.canvasBg : 'dots',
      canvasHeight: clamp(numOr(raw.canvasHeight, DEFAULT_H), 320, 8000),
      createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
      blocks: blocks
    };
  }

  function sanitizeImported(arr) {
    var seen = {};
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var r = normalizeRecipe(arr[i]);
      if (!r) continue;
      if (seen[r.id]) continue;
      seen[r.id] = true;
      out.push(r);
    }
    return out;
  }

  /* ==========================================================
     3. 첫 실행 예시 레시피
     ========================================================== */
  function seedRecipe() {
    var now = new Date().toISOString();
    return {
      id: 'seed_ganjang_gyeranbap',
      title: '간장 계란밥 (예시)',
      category: '한식',
      rating: 5,
      servings: '1인분',
      cookTime: '5분',
      tags: ['간단', '자취', '5분'],
      canvasBg: 'dots',
      canvasHeight: 440,
      createdAt: now,
      updatedAt: now,
      blocks: [
        { id: 'sb1', type: 'text', x: 22, y: 22, w: 218, h: 86, rotation: -2, z: 1, text: '간장 계란밥\n5분 완성', fontSize: 24, bold: true, bg: 'none' },
        { id: 'sb2', type: 'text', x: 236, y: 28, w: 108, h: 64, rotation: 3, z: 2, text: '노른자는 살짝 반숙으로! 🍳', fontSize: 12.5, bold: false, bg: 'yellow' },
        { id: 'sb3', type: 'text', x: 22, y: 120, w: 168, h: 130, rotation: 0, z: 3, text: '① 따뜻한 밥에 간장 1큰술, 참기름 1작은술을 넣고 비벼요.\n② 약불에서 흰자를 살짝 익힌 계란을 올려요.\n③ 김가루와 쪽파를 솔솔 뿌리면 완성!', fontSize: 13.5, bold: false, bg: 'cream' },
        { id: 'sb4', type: 'checklist', x: 202, y: 118, w: 140, h: 196, rotation: 2, z: 4, title: '재료', fontSize: 13, bg: 'mint', items: [
          { id: 'si1', text: '따뜻한 밥 1공기', done: false },
          { id: 'si2', text: '계란 1개', done: false },
          { id: 'si3', text: '간장 1큰술', done: false },
          { id: 'si4', text: '참기름 1작은술', done: false },
          { id: 'si5', text: '김가루·쪽파 조금', done: false }
        ] },
        { id: 'sb5', type: 'text', x: 34, y: 272, w: 164, h: 46, rotation: 1.5, z: 5, text: '💡 싱거우면 진간장 반 큰술만 더!', fontSize: 12.5, bold: true, bg: 'peach' }
      ]
    };
  }

  /* ==========================================================
     4. 저장소: IndexedDB (+ localStorage / 메모리 폴백)
     ========================================================== */
  function openDB() {
    return new Promise(function (resolve, reject) {
      if (typeof indexedDB === 'undefined' || !indexedDB) { reject(new Error('IndexedDB unavailable')); return; }
      var settled = false;
      var timer = setTimeout(function () {
        if (!settled) { settled = true; reject(new Error('IndexedDB timeout')); }
      }, 3500);
      var req;
      try { req = indexedDB.open(DB_NAME, DB_VERSION); } catch (e) { clearTimeout(timer); reject(e); return; }
      req.onupgradeneeded = function () {
        var db = req.result;
        try {
          if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
        } catch (e) {}
      };
      req.onsuccess = function () {
        if (settled) { try { req.result.close(); } catch (e) {} return; }
        settled = true; clearTimeout(timer); resolve(req.result);
      };
      req.onerror = function () {
        if (settled) return; settled = true; clearTimeout(timer);
        reject(req.error || new Error('IndexedDB open failed'));
      };
      req.onblocked = function () {
        if (settled) return; settled = true; clearTimeout(timer);
        reject(new Error('IndexedDB blocked'));
      };
    });
  }

  function idbOp(db, mode, fn) {
    return new Promise(function (resolve, reject) {
      var tx;
      try { tx = db.transaction(STORE, mode); } catch (e) { reject(e); return; }
      var result;
      var req;
      try { req = fn(tx.objectStore(STORE)); } catch (e) { reject(e); return; }
      if (req) req.onsuccess = function () { result = req.result; };
      tx.oncomplete = function () { resolve(result); };
      tx.onerror = function () { reject(tx.error || new Error('IndexedDB tx error')); };
      tx.onabort = function () { reject(tx.error || new Error('IndexedDB tx aborted')); };
    });
  }

  var Store = {
    mode: 'idb',
    db: null,
    mem: [],
    init: function () {
      var self = this;
      return openDB().then(function (db) {
        self.db = db; self.mode = 'idb';
        return db;
      }).catch(function () {
        self.db = null;
        try {
          var raw = localStorage.getItem(LS_FALLBACK_KEY);
          var parsed = raw ? JSON.parse(raw) : [];
          if (!Array.isArray(parsed)) throw new Error('bad fallback data');
          localStorage.setItem(LS_PROBE_KEY, '1');
          localStorage.removeItem(LS_PROBE_KEY);
          self.mem = parsed; self.mode = 'local';
        } catch (e2) {
          self.mem = []; self.mode = 'memory';
        }
        return null;
      });
    },
    getAll: function () {
      var self = this;
      if (self.mode === 'idb' && self.db) {
        return idbOp(self.db, 'readonly', function (s) { return s.getAll(); }).then(function (arr) {
          return Array.isArray(arr) ? arr : [];
        });
      }
      return Promise.resolve(self.mem.map(cloneRecipe));
    },
    put: function (recipe) {
      var self = this;
      if (self.mode === 'idb' && self.db) {
        return idbOp(self.db, 'readwrite', function (s) { return s.put(cloneRecipe(recipe)); });
      }
      var copy = cloneRecipe(recipe);
      var old = self.mem.slice();
      var i = -1;
      for (var k = 0; k < self.mem.length; k++) if (self.mem[k].id === copy.id) { i = k; break; }
      if (i >= 0) self.mem[i] = copy; else self.mem.push(copy);
      try { self._persist(); } catch (e) { self.mem = old; return Promise.reject(e); }
      return Promise.resolve();
    },
    remove: function (id) {
      var self = this;
      if (self.mode === 'idb' && self.db) {
        return idbOp(self.db, 'readwrite', function (s) { return s.delete(id); });
      }
      var old = self.mem.slice();
      self.mem = self.mem.filter(function (r) { return r.id !== id; });
      try { self._persist(); } catch (e) { self.mem = old; return Promise.reject(e); }
      return Promise.resolve();
    },
    clear: function () {
      var self = this;
      if (self.mode === 'idb' && self.db) {
        return idbOp(self.db, 'readwrite', function (s) { return s.clear(); });
      }
      self.mem = [];
      try { self._persist(); } catch (e) { return Promise.reject(e); }
      return Promise.resolve();
    },
    _persist: function () {
      if (this.mode !== 'local') return;
      localStorage.setItem(LS_FALLBACK_KEY, JSON.stringify(this.mem));
    }
  };

  /* ==========================================================
     5. 상태 & DOM 참조
     ========================================================== */
  var state = {
    recipes: [],
    loaded: false,
    filterCategory: '전체',
    searchQuery: '',
    storageMode: 'idb',
    deferredPrompt: null,
    // 편집기
    current: null,
    isNewUnsaved: false,
    mode: 'edit',
    selectedId: null,
    undoStack: [],
    redoStack: [],
    saveTimer: null,
    dirty: false,
    scale: 1,
    titleArmed: false,
    rotArmed: false,
    addCounter: 0,
    pendingTap: null,
    drag: null,
    lastTap: { id: null, t: 0 },
    replaceTargetId: null,
    closing: false
  };

  var els = {
    screenHome: document.getElementById('screenHome'),
    screenEditor: document.getElementById('screenEditor'),
    btnSettings: document.getElementById('btnSettings'),
    searchInput: document.getElementById('searchInput'),
    searchClear: document.getElementById('searchClear'),
    categoryChips: document.getElementById('categoryChips'),
    storageBanner: document.getElementById('storageBanner'),
    recipeCount: document.getElementById('recipeCount'),
    recipeGrid: document.getElementById('recipeGrid'),
    emptyState: document.getElementById('emptyState'),
    emptyEmoji: document.getElementById('emptyEmoji'),
    emptyTitle: document.getElementById('emptyTitle'),
    emptyDesc: document.getElementById('emptyDesc'),
    emptyAction: document.getElementById('emptyAction'),
    fabNew: document.getElementById('fabNew'),

    btnBack: document.getElementById('btnBack'),
    titleInput: document.getElementById('titleInput'),
    btnInfo: document.getElementById('btnInfo'),
    btnModeEdit: document.getElementById('btnModeEdit'),
    btnModeView: document.getElementById('btnModeView'),
    saveStatus: document.getElementById('saveStatus'),
    btnUndo: document.getElementById('btnUndo'),
    btnRedo: document.getElementById('btnRedo'),
    canvasArea: document.getElementById('canvasArea'),
    canvasScaler: document.getElementById('canvasScaler'),
    stage: document.getElementById('stage'),
    blocksLayer: document.getElementById('blocksLayer'),
    canvasEmptyHint: document.getElementById('canvasEmptyHint'),
    btnAddSpace: document.getElementById('btnAddSpace'),
    editorDock: document.getElementById('editorDock'),
    createDock: document.getElementById('createDock'),
    selectDock: document.getElementById('selectDock'),
    photoInput: document.getElementById('photoInput'),
    replacePhotoInput: document.getElementById('replacePhotoInput'),

    toastRoot: document.getElementById('toastRoot'),
    modalRoot: document.getElementById('modalRoot'),
    lightbox: document.getElementById('lightbox'),
    lightboxImg: document.getElementById('lightboxImg'),
    lightboxClose: document.getElementById('lightboxClose')
  };

  var recipeGrid = els.recipeGrid;
  var categoryChips = els.categoryChips;
  var searchInput = els.searchInput;
  var searchClear = els.searchClear;
  var storageBanner = els.storageBanner;
  var screenHome = els.screenHome;
  var editorScreen = els.screenEditor;
  var titleInput = els.titleInput;
  var saveStatus = els.saveStatus;
  var canvasArea = els.canvasArea;
  var canvasScaler = els.canvasScaler;
  var stage = els.stage;
  var blocksLayer = els.blocksLayer;
  var canvasEmptyHint = els.canvasEmptyHint;
  var editorDock = els.editorDock;
  var createDock = els.createDock;
  var selectDock = els.selectDock;
  var photoInput = els.photoInput;
  var replacePhotoInput = els.replacePhotoInput;
  var toastRoot = els.toastRoot;
  var modalRoot = els.modalRoot;
  var lightbox = els.lightbox;
  var lightboxImg = els.lightboxImg;
  var btnUndo = els.btnUndo;
  var btnRedo = els.btnRedo;

  /* ==========================================================
     6. 토스트 · 모달 · 확인창 · 라이트박스
     ========================================================== */
  function toast(msg, opts) {
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    toastRoot.appendChild(el);
    while (toastRoot.children.length > 3) toastRoot.removeChild(toastRoot.firstChild);
    var dur = (opts && opts.duration) || 2200;
    setTimeout(function () {
      el.className = 'toast out';
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, dur);
  }

  var layerStack = [];
  var uiDepth = 0;

  function pushHistoryState() {
    try { history.pushState({ rc: 1 }, ''); uiDepth++; } catch (e) { /* ignore */ }
  }
  function pushLayer(layer) {
    layerStack.push(layer);
    pushHistoryState();
  }

  function closeTopLayer() {
    if (!layerStack.length) return;
    var top = layerStack[layerStack.length - 1];
    if (top._closing) return;   // 같은 레이어에 대한 중복 닫기 요청 방지
    if (uiDepth > 0) {
      top._closing = true;
      try { history.back(); return; } catch (e) { top._closing = false; }
    }
    layerStack.pop();
    if (top.type === 'modal') top.destroy(); else closeEditorInternal();
  }

  function forceCloseModals() {
    var modals = layerStack.filter(function (l) { return l.type === 'modal'; });
    modals.forEach(function (l) { try { l.destroy(); } catch (e) {} });
    modalRoot.innerHTML = '';
  }

  function openModal(config) {
    var backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop' + (config.variant === 'dialog' ? ' modal-center' : '');
    var panel = document.createElement('div');
    panel.className = config.variant === 'dialog' ? 'dialog' : ('sheet' + (config.className ? ' ' + config.className : ''));
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    if (config.title) panel.setAttribute('aria-label', config.title);
    backdrop.appendChild(panel);
    modalRoot.appendChild(backdrop);

    var destroyed = false;
    var layer = { type: 'modal', el: backdrop, destroy: null };
    layer.destroy = function () {
      if (destroyed) return;
      destroyed = true;
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      if (config.onClose) { try { config.onClose(); } catch (e) { console.error(e); } }
    };
    pushLayer(layer);

    var api = {
      panel: panel,
      layer: layer,
      close: function () {
        if (destroyed) return;
        if (layerStack[layerStack.length - 1] === layer) {
          closeTopLayer();
        } else {
          var i = layerStack.indexOf(layer);
          if (i >= 0) layerStack.splice(i, 1);
          if (uiDepth > 0) uiDepth--;
          layer.destroy();
        }
      }
    };

    backdrop.addEventListener('pointerdown', function (e) {
      if (e.target === backdrop && config.dismissible !== false) api.close();
    });

    config.build(panel, api);

    // 열리면 패널로 포커스 이동
    try {
      var auto = panel.querySelector('[data-autofocus]');
      if (auto && auto.focus) auto.focus();
    } catch (e) {}

    return api;
  }

  function closeModalByDom(domEl) {
    var layer = null;
    for (var i = 0; i < layerStack.length; i++) {
      if (layerStack[i].type === 'modal' && layerStack[i].el === domEl) { layer = layerStack[i]; break; }
    }
    if (layer) layer.destroy();
    else if (domEl && domEl.parentNode) domEl.parentNode.removeChild(domEl);
  }

  function showConfirm(opts) {
    return new Promise(function (resolve) {
      var result = false;
      var api;
      api = openModal({
        variant: 'dialog',
        title: opts.title || '확인',
        dismissible: true,
        onClose: function () { resolve(result); },
        build: function (panel) {
          var msg = esc(opts.message || '').replace(/\n/g, '<br>');
          panel.innerHTML =
            '<h2 class="dialog-title">' + esc(opts.title || '확인') + '</h2>' +
            '<p class="dialog-msg">' + msg + '</p>' +
            '<div class="dialog-actions">' +
              '<button type="button" class="btn btn-ghost" data-r="0">' + esc(opts.cancelText || '취소') + '</button>' +
              '<button type="button" class="btn ' + (opts.danger ? 'btn-danger' : 'btn-primary') + '" data-r="1">' + esc(opts.confirmText || '확인') + '</button>' +
            '</div>';
          panel.querySelector('[data-r="0"]').addEventListener('click', function () { result = false; api.close(); });
          panel.querySelector('[data-r="1"]').addEventListener('click', function () { result = true; api.close(); });
        }
      });
    });
  }

  function openLightbox(src) {
    if (!src) return;
    lightboxImg.src = src;
    lightbox.hidden = false;
  }
  function closeLightbox() {
    lightbox.hidden = true;
    lightboxImg.removeAttribute('src');
  }

  /* ==========================================================
     7. 홈 화면
     ========================================================== */
  function catSlug(cat) {
    switch (cat) {
      case '한식': return 'hansik';
      case '양식': return 'yangsik';
      case '중식': return 'jungsik';
      case '일식': return 'ilsik';
      case '디저트/베이킹': return 'desserteu';
      default: return 'gita';
    }
  }
  function coverEmoji(cat) { return CATEGORY_EMOJI[cat] || '🍳'; }

  function starsHtml(rating) {
    var s = '';
    for (var i = 1; i <= 5; i++) s += '<span class="star' + (i <= rating ? ' on' : '') + '" aria-hidden="true">★</span>';
    return '<span class="stars" role="img" aria-label="별점 5점 만점에 ' + rating + '점">' + s + '</span>';
  }

  function cardHtml(r) {
    var imgBlock = null;
    var blocks = r.blocks || [];
    for (var k = 0; k < blocks.length; k++) {
      if (blocks[k].type === 'image' && blocks[k].src) { imgBlock = blocks[k]; break; }
    }
    var cover = imgBlock
      ? '<img src="' + imgBlock.src + '" alt="" loading="lazy" decoding="async">'
      : '<div class="cover-ph cat-' + catSlug(r.category) + '" aria-hidden="true">' + coverEmoji(r.category) + '</div>';
    var metaParts = [];
    if (r.cookTime) metaParts.push('<span>⏱ ' + esc(r.cookTime) + '</span>');
    if (r.servings) metaParts.push('<span>👥 ' + esc(r.servings) + '</span>');
    var tags = '';
    if (r.tags && r.tags.length) {
      tags = '<div class="card-tags">' + r.tags.slice(0, 3).map(function (t) { return '#' + esc(t); }).join(' ') + '</div>';
    }
    return '<button type="button" class="recipe-card" data-id="' + escAttr(r.id) + '" aria-label="' + escAttr((r.title || '제목 없음') + ' 레시피 열기') + '">' +
      '<div class="card-cover">' + cover + '<span class="cover-cat">' + esc(r.category || '기타') + '</span></div>' +
      '<div class="card-body">' +
        '<h3 class="card-title">' + esc(r.title || '제목 없음') + '</h3>' +
        (r.rating > 0 ? starsHtml(r.rating) : '') +
        (metaParts.length ? '<div class="card-meta">' + metaParts.join('') + '</div>' : '') +
        tags +
        '<div class="card-date">' + fmtDate(r.updatedAt) + ' 수정</div>' +
      '</div></button>';
  }

  function recipeMatches(r, q) {
    var hay = [r.title || '', r.category || '', (r.tags || []).join(' ')].join(' ').toLowerCase();
    if (hay.indexOf(q) >= 0) return true;
    var blocks = r.blocks || [];
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b.type === 'text' && String(b.text || '').toLowerCase().indexOf(q) >= 0) return true;
      if (b.type === 'checklist') {
        if (String(b.title || '').toLowerCase().indexOf(q) >= 0) return true;
        var items = b.items || [];
        for (var j = 0; j < items.length; j++) {
          if (String(items[j].text || '').toLowerCase().indexOf(q) >= 0) return true;
        }
      }
    }
    return false;
  }

  function visibleRecipes() {
    var q = state.searchQuery.trim().toLowerCase();
    var cat = state.filterCategory;
    var list = state.recipes.filter(function (r) {
      if (cat !== '전체' && r.category !== cat) return false;
      if (!q) return true;
      return recipeMatches(r, q);
    });
    list.sort(function (a, b) {
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
    return list;
  }

  function renderCategoryChips() {
    var counts = { '전체': state.recipes.length };
    CATEGORIES.forEach(function (c) {
      counts[c] = state.recipes.filter(function (r) { return r.category === c; }).length;
    });
    var list = ['전체'].concat(CATEGORIES);
    var html = '';
    list.forEach(function (c) {
      var active = state.filterCategory === c;
      html += '<button type="button" class="chip' + (active ? ' active' : '') + '" data-cat="' + escAttr(c) + '" aria-pressed="' + (active ? 'true' : 'false') + '">' +
        esc(c) + '<span class="chip-n">' + (counts[c] || 0) + '</span></button>';
    });
    categoryChips.innerHTML = html;
  }

  function showEmpty(emoji, title, descHtml, actionText) {
    els.emptyEmoji.textContent = emoji;
    els.emptyTitle.textContent = title;
    els.emptyDesc.innerHTML = descHtml;
    els.emptyAction.textContent = actionText;
    els.emptyState.hidden = false;
  }
  function hideEmpty() { els.emptyState.hidden = true; }

  function renderRecipeGrid() {
    var q = state.searchQuery.trim().toLowerCase();
    var list = visibleRecipes();
    var filtering = q || state.filterCategory !== '전체';
    els.recipeCount.textContent = filtering ? '찾은 레시피 ' + list.length + '개' : '레시피 ' + list.length + '개';

    if (!state.recipes.length) {
      recipeGrid.innerHTML = '';
      showEmpty('🍳', '아직 레시피가 없어요', '도화지처럼 자유롭게 사진과 메모를 배치해서<br>나만의 최종 레시피를 만들어 보세요.', '＋ 첫 레시피 만들기');
      return;
    }
    if (!list.length) {
      recipeGrid.innerHTML = '';
      showEmpty('🔎', '찾는 레시피가 없어요', '다른 검색어를 입력하거나 카테고리를 바꿔 보세요.', '＋ 새 레시피 만들기');
      return;
    }
    hideEmpty();
    recipeGrid.innerHTML = list.map(cardHtml).join('');
  }

  function refreshHome() {
    renderCategoryChips();
    renderRecipeGrid();
  }

  function updateStorageBanner() {
    state.storageMode = Store.mode;
    if (Store.mode === 'idb') { storageBanner.hidden = true; storageBanner.textContent = ''; return; }
    storageBanner.hidden = false;
    storageBanner.textContent = Store.mode === 'local'
      ? '이 브라우저에서는 IndexedDB를 쓸 수 없어 간이 저장소에 보관 중이에요. 사진을 많이 넣으면 저장이 제한될 수 있어요.'
      : '저장소를 사용할 수 없어 앱을 닫으면 내용이 사라질 수 있어요. 브라우저 저장 공간 설정을 확인해 주세요.';
  }

  function onSearchInput() {
    state.searchQuery = searchInput.value || '';
    searchClear.hidden = !searchInput.value;
    renderRecipeGrid();
  }

  function openRecipeById(id) {
    var r = null;
    for (var i = 0; i < state.recipes.length; i++) if (state.recipes[i].id === id) { r = state.recipes[i]; break; }
    if (!r) return;
    openEditor(r, { isNew: false, mode: 'view' });
  }

  function createNewRecipe() {
    var now = new Date().toISOString();
    var r = {
      id: genId('r'), title: '새 레시피', category: '기타', rating: 0,
      servings: '', cookTime: '', tags: [],
      canvasBg: 'dots', canvasHeight: DEFAULT_H,
      createdAt: now, updatedAt: now, blocks: []
    };
    openEditor(r, { isNew: true, mode: 'edit' });
  }

  /* ==========================================================
     8. 편집기 코어: 열기/닫기 · 모드 · 저장 · 실행 취소
     ========================================================== */
  function getBlock(id) {
    if (!state.current || !id) return null;
    var arr = state.current.blocks || [];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }

  function openEditor(recipe, opts) {
    opts = opts || {};
    var isNew = !!opts.isNew;
    state.current = cloneRecipe(recipe);
    state.isNewUnsaved = isNew && !state.recipes.some(function (x) { return x.id === recipe.id; });
    state.undoStack = [];
    state.redoStack = [];
    state.selectedId = null;
    state.dirty = false;
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    state.titleArmed = false;
    state.rotArmed = false;
    state.addCounter = 0;
    state.pendingTap = null;
    state.drag = null;
    state.lastTap = { id: null, t: 0 };
    state.replaceTargetId = null;

    screenHome.hidden = true;
    editorScreen.hidden = false;
    document.body.classList.add('in-editor');

    setMode(opts.mode || (isNew ? 'edit' : 'view'));
    syncEditorChrome();
    setSaveStatus(isNew ? '' : 'saved');
    try { if (canvasArea.scrollTo) canvasArea.scrollTo(0, 0); else canvasArea.scrollTop = 0; } catch (e) {}

    pushLayer({ type: 'editor' });
  }

  function flushSaveNow() {
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    if (state.current && state.dirty) saveCurrent();
  }

  function closeEditorInternal() {
    flushSaveNow();
    state.current = null;
    state.selectedId = null;
    state.pendingTap = null;
    state.drag = null;
    state.undoStack = [];
    state.redoStack = [];
    state.dirty = false;
    editorScreen.hidden = true;
    screenHome.hidden = false;
    document.body.classList.remove('in-editor');
    refreshHome();
  }

  function returnHomeAfterDelete() {
    var steps = uiDepth;
    forceCloseModals();
    layerStack.length = 0;
    uiDepth = 0;
    state.current = null;
    state.selectedId = null;
    state.undoStack = [];
    state.redoStack = [];
    state.dirty = false;
    if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
    editorScreen.hidden = true;
    screenHome.hidden = false;
    document.body.classList.remove('in-editor');
    updateStorageBanner();
    refreshHome();
    try { if (steps > 0) history.go(-steps); } catch (e) {}
  }

  function setMode(mode) {
    if (!state.current) return;
    var m = mode === 'view' ? 'view' : 'edit';
    state.mode = m;
    editorScreen.dataset.mode = m;
    els.btnModeEdit.setAttribute('aria-pressed', m === 'edit' ? 'true' : 'false');
    els.btnModeView.setAttribute('aria-pressed', m === 'view' ? 'true' : 'false');
    titleInput.readOnly = m !== 'edit';
    if (m === 'view') {
      state.pendingTap = null;
      state.drag = null;
      if (state.selectedId) deselectBlock();
    }
    updateDock();
    updateEmptyHint();
    updateLayoutScale();
  }

  function syncEditorChrome() {
    var r = state.current;
    if (!r) return;
    if (state.selectedId && !getBlock(state.selectedId)) state.selectedId = null;
    if (document.activeElement !== titleInput) titleInput.value = r.title || '';
    stage.className = 'stage bg-' + (r.canvasBg || 'dots');
    updateLayoutScale();
    renderBlocks();
    updateDock();
    updateEmptyHint();
    updateUndoButtons();
  }

  function updateLayoutScale() {
    var rawW = canvasArea.clientWidth;
    var areaW = Math.max(240, (rawW > 0 ? rawW : 360) - 16);
    var stageW = Math.min(areaW, 460);
    var S = stageW / CANVAS_W;
    state.scale = S;
    canvasScaler.style.width = stageW + 'px';
    stage.style.transform = 'scale(' + S + ')';
    if (state.current) {
      stage.style.height = state.current.canvasHeight + 'px';
      canvasScaler.style.height = Math.round(state.current.canvasHeight * S) + 'px';
    }
  }

  function setCanvasHeight(h) {
    if (!state.current) return;
    state.current.canvasHeight = Math.max(320, Math.round(h));
    stage.style.height = state.current.canvasHeight + 'px';
    canvasScaler.style.height = Math.round(state.current.canvasHeight * (state.scale || 1)) + 'px';
  }

  function updateEmptyHint() {
    var empty = !state.current || !(state.current.blocks || []).length;
    canvasEmptyHint.hidden = !(empty && state.mode === 'edit');
  }

  function setSaveStatus(kind) {
    saveStatus.className = 'save-status' + (kind === 'saving' ? ' is-saving' : kind === 'saved' ? ' is-saved' : kind === 'error' ? ' is-error' : '');
    if (kind === 'saving') saveStatus.textContent = '저장 중…';
    else if (kind === 'saved') saveStatus.textContent = '저장됨';
    else if (kind === 'error') saveStatus.textContent = '저장 실패';
    else saveStatus.textContent = '';
  }

  function scheduleSave() {
    if (!state.current) return;
    state.dirty = true;
    setSaveStatus('saving');
    if (state.saveTimer) clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(function () {
      state.saveTimer = null;
      saveCurrent();
    }, 450);
  }

  function saveCurrent() {
    var r = state.current;
    if (!r) return Promise.resolve();
    r.updatedAt = new Date().toISOString();
    state.dirty = false;
    var copy = cloneRecipe(r);
    var id = copy.id;
    return Store.put(copy).then(function () {
      var i = -1;
      for (var k = 0; k < state.recipes.length; k++) if (state.recipes[k].id === id) { i = k; break; }
      if (i >= 0) state.recipes[i] = copy; else state.recipes.push(copy);
      state.isNewUnsaved = false;
      if (state.current && state.current.id === id) {
        setSaveStatus(state.dirty ? 'saving' : 'saved');
      }
      if (editorScreen.hidden) refreshHome();   // 편집기를 닫는 중에 저장이 끝난 경우 목록 갱신
    }).catch(function () {
      if (state.current && state.current.id === id) setSaveStatus('error');
      toast('저장하지 못했어요. 저장 공간을 확인해 주세요.');
    });
  }

  function onTitleInput() {
    if (!state.current || state.mode !== 'edit') return;
    if (!state.titleArmed) { state.titleArmed = true; pushUndo(); }
    state.current.title = titleInput.value;
    scheduleSave();
  }

  function onAddSpace() {
    if (!state.current || state.mode !== 'edit') return;
    pushUndo();
    setCanvasHeight((state.current.canvasHeight || DEFAULT_H) + ADD_SPACE_STEP);
    scheduleSave();
    updateUndoButtons();
    try {
      var target = canvasArea.scrollHeight - canvasArea.clientHeight;
      if (canvasArea.scrollTo) canvasArea.scrollTo({ top: target, behavior: 'smooth' });
      else canvasArea.scrollTop = target;
    } catch (e) {}
  }

  function snapshotRecipe(r) { return cloneRecipe(r); }

  function pushUndo() {
    if (!state.current) return;
    state.undoStack.push(snapshotRecipe(state.current));
    if (state.undoStack.length > MAX_HISTORY) state.undoStack.shift();
    state.redoStack.length = 0;
    updateUndoButtons();
  }

  function undo() {
    if (!state.current || !state.undoStack.length) return;
    state.redoStack.push(snapshotRecipe(state.current));
    var prev = state.undoStack.pop();
    applySnapshot(prev);
  }

  function redo() {
    if (!state.current || !state.redoStack.length) return;
    state.undoStack.push(snapshotRecipe(state.current));
    var next = state.redoStack.pop();
    applySnapshot(next);
  }

  function applySnapshot(snap) {
    state.current = snapshotRecipe(snap);
    if (state.selectedId && !getBlock(state.selectedId)) state.selectedId = null;
    state.pendingTap = null;
    state.drag = null;
    syncEditorChrome();
    scheduleSave();
    updateUndoButtons();
  }

  function updateUndoButtons() {
    btnUndo.disabled = !state.undoStack.length;
    btnRedo.disabled = !state.redoStack.length;
  }

  /* ==========================================================
     9. 블록 렌더링
     ========================================================== */
  function blockEl(id) {
    return blocksLayer.querySelector('.block[data-id="' + id + '"]');
  }

  function nextZ() {
    var arr = (state.current && state.current.blocks) || [];
    var m = 0;
    for (var i = 0; i < arr.length; i++) m = Math.max(m, arr[i].z || 0);
    return m + 1;
  }

  function buildBlockEl(b) {
    var el = document.createElement('div');
    el.className = 'block block-' + b.type;
    el.dataset.id = b.id;
    el.style.left = (b.x || 0) + 'px';
    el.style.top = (b.y || 0) + 'px';
    el.style.width = Math.max(8, b.w || 80) + 'px';
    el.style.zIndex = String(Math.round(b.z || 1));
    if (b.rotation) el.style.transform = 'rotate(' + b.rotation + 'deg)';
    if (state.selectedId === b.id) el.classList.add('selected');

    if (b.type === 'text') {
      el.classList.add('bg-' + (b.bg || 'none'));
      el.style.fontSize = (b.fontSize || 16) + 'px';
      if (b.bold) el.classList.add('is-bold');
      var body = document.createElement('div');
      body.className = 'text-body';
      body.textContent = b.text || '';
      el.appendChild(body);
    } else if (b.type === 'image') {
      el.style.height = Math.max(20, b.h || 120) + 'px';
      var img = document.createElement('img');
      img.src = b.src || '';
      img.alt = '레시피 사진';
      img.draggable = false;
      el.appendChild(img);
    } else if (b.type === 'checklist') {
      el.classList.add('bg-' + (b.bg || 'cream'));
      el.style.height = Math.max(40, b.h || 120) + 'px';
      el.style.fontSize = (b.fontSize || 15) + 'px';
      var items = Array.isArray(b.items) ? b.items : [];
      var doneCount = 0;
      for (var i = 0; i < items.length; i++) if (items[i].done) doneCount++;
      var html = '<div class="cl-inner">' +
        '<div class="cl-head"><span class="cl-title">' + esc(b.title || '재료') + '</span>' +
        '<span class="cl-count">' + doneCount + '/' + items.length + '</span></div>' +
        '<div class="cl-items">';
      for (var j = 0; j < items.length; j++) {
        var it = items[j];
        html += '<button type="button" class="cl-item' + (it.done ? ' done' : '') + '" data-item="' + escAttr(it.id) + '">' +
          '<span class="cl-box">' + (it.done ? SVG_CHECK : '') + '</span>' +
          '<span class="cl-text">' + (it.text ? esc(it.text) : '<span class="cl-empty">항목 입력…</span>') + '</span>' +
          '</button>';
      }
      if (!items.length) html += '<div class="cl-empty-row">항목이 없어요</div>';
      html += '</div></div>';
      var inner = document.createElement('div');
      inner.innerHTML = html;
      while (inner.firstChild) el.appendChild(inner.firstChild);
    }

    var move = document.createElement('div');
    move.className = 'move-handle';
    move.setAttribute('aria-hidden', 'true');
    move.innerHTML = SVG_GRIP;
    el.appendChild(move);

    var rz = document.createElement('div');
    rz.className = 'resize-handle';
    rz.setAttribute('aria-hidden', 'true');
    el.appendChild(rz);

    return el;
  }

  function naturalHeightAuto(el) {
    var prev = el.style.height;
    el.style.height = 'auto';
    var h = el.offsetHeight;
    el.style.height = prev;
    return h;
  }

  function syncBlockAfterRender(block) {
    var el = blockEl(block.id);
    if (!el) return;
    if (block.type === 'text') {
      var h = el.offsetHeight;
      if (h > 0) block.h = h;
    } else if (block.type === 'checklist') {
      var nat = naturalHeightAuto(el);
      if (nat > 0 && nat > (block.h || 0)) {
        block.h = nat;
        el.style.height = nat + 'px';
      }
    }
  }

  function fitChecklistHeight(block) {
    var el = blockEl(block.id);
    if (!el) return;
    var nat = naturalHeightAuto(el);
    if (nat > 0 && nat > (block.h || 0)) {
      block.h = nat;
      el.style.height = nat + 'px';
    }
  }

  function renderBlocks() {
    var r = state.current;
    if (!r) return;
    blocksLayer.innerHTML = '';
    var blocks = (r.blocks || []).slice().sort(function (a, b) {
      return (a.z || 0) - (b.z || 0);
    });
    for (var i = 0; i < blocks.length; i++) {
      blocksLayer.appendChild(buildBlockEl(blocks[i]));
    }
    for (var j = 0; j < blocks.length; j++) {
      syncBlockAfterRender(blocks[j]);
    }
    updateEmptyHint();
  }

  function refreshBlock(block) {
    var old = blockEl(block.id);
    if (!old) return null;
    var el = buildBlockEl(block);
    old.parentNode.replaceChild(el, old);
    syncBlockAfterRender(block);
    return el;
  }

  /* ==========================================================
     10. 선택 · 상황별 도구 막대
     ========================================================== */
  var TYPE_LABEL = { text: '텍스트', image: '사진', checklist: '재료 체크' };

  function dockSwatchHtml(bg, on) {
    var style = bg.id === 'none' ? '' : ' style="background:' + bg.color + ';"';
    return '<button type="button" class="chip-swatch' + (on ? ' on' : '') + '" data-act="bg" data-bg="' + bg.id + '" aria-label="배경 ' + bg.label + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
      '<span class="swatch-dot" data-bg="' + bg.id + '"' + style + '>' + (on ? '✓' : '') + '</span></button>';
  }

  function renderSelectDock(block) {
    var rot = Math.round(block.rotation || 0);
    var chips = [];
    var i;
    if (block.type === 'text') {
      chips.push('<button type="button" class="chip-btn" data-act="edit">✎ 편집</button>');
      chips.push('<button type="button" class="chip-btn" data-act="font-dec" aria-label="글자 작게">가−</button>');
      chips.push('<span class="chip-btn" aria-hidden="true" style="pointer-events:none;min-width:56px;">' + Math.round(block.fontSize || 16) + 'px</span>');
      chips.push('<button type="button" class="chip-btn" data-act="font-inc" aria-label="글자 크게">가＋</button>');
      chips.push('<button type="button" class="chip-btn' + (block.bold ? ' on' : '') + '" data-act="bold" aria-pressed="' + (block.bold ? 'true' : 'false') + '">굵게</button>');
      chips.push('<span class="sel-sep"></span>');
      for (i = 0; i < TEXT_BGS.length; i++) chips.push(dockSwatchHtml(TEXT_BGS[i], block.bg === TEXT_BGS[i].id));
    } else if (block.type === 'checklist') {
      chips.push('<button type="button" class="chip-btn" data-act="items">✎ 항목 편집</button>');
      chips.push('<button type="button" class="chip-btn" data-act="add-item">＋ 항목</button>');
      chips.push('<span class="sel-sep"></span>');
      for (i = 0; i < TEXT_BGS.length; i++) chips.push(dockSwatchHtml(TEXT_BGS[i], block.bg === TEXT_BGS[i].id));
    } else if (block.type === 'image') {
      chips.push('<button type="button" class="chip-btn" data-act="replace">🔄 사진 교체</button>');
      var locked = block.aspectLocked !== false;
      chips.push('<button type="button" class="chip-btn' + (locked ? ' on' : '') + '" data-act="aspect" aria-pressed="' + (locked ? 'true' : 'false') + '">' + (locked ? '🔒 비율 고정' : '↔ 비율 자유') + '</button>');
    }
    chips.push('<span class="sel-sep"></span>');
    chips.push('<button type="button" class="chip-btn" data-act="front">↑ 앞으로</button>');
    chips.push('<button type="button" class="chip-btn" data-act="back">↓ 뒤로</button>');
    chips.push('<button type="button" class="chip-btn" data-act="rot-left" aria-label="왼쪽으로 90도 회전">↺ 90°</button>');
    chips.push('<button type="button" class="chip-btn" data-act="rot-right" aria-label="오른쪽으로 90도 회전">↻ 90°</button>');
    chips.push('<span class="sel-sep"></span>');
    chips.push('<button type="button" class="chip-btn" data-act="dup">⧉ 복제</button>');
    chips.push('<button type="button" class="chip-btn danger" data-act="del">삭제</button>');

    selectDock.innerHTML =
      '<div class="sel-head"><span class="sel-type">' + (TYPE_LABEL[block.type] || '블록') + '</span>' +
      '<button type="button" class="sel-close" data-act="deselect">✕ 선택 해제</button></div>' +
      '<div class="sel-chips">' + chips.join('') + '</div>' +
      '<div class="sel-rotate"><span>회전</span>' +
      '<input type="range" id="rotSlider" min="-180" max="180" step="1" value="' + rot + '" aria-label="회전 각도">' +
      '<span class="deg" id="rotDeg">' + rot + '°</span></div>';
    state.rotArmed = false;
  }

  function updateDock() {
    var edit = state.mode === 'edit';
    var sel = (edit && state.selectedId) ? getBlock(state.selectedId) : null;
    createDock.hidden = !(edit && !sel);
    selectDock.hidden = !(edit && !!sel);
    if (edit && sel) {
      renderSelectDock(sel);
    } else {
      selectDock.innerHTML = '';
    }
  }

  function ensureBlockVisible(el) {
    if (!el || !el.getBoundingClientRect) return;
    var r = el.getBoundingClientRect();
    if (!r.height) return;
    var a = canvasArea.getBoundingClientRect();
    var dockH = editorDock ? editorDock.offsetHeight : 0;
    var limitBottom = a.bottom - dockH - 10;
    if (r.bottom > limitBottom && limitBottom > a.top + 60) {
      canvasArea.scrollTop += (r.bottom - limitBottom + 18);
    } else if (r.top < a.top + 10) {
      canvasArea.scrollTop -= (a.top + 10 - r.top + 18);
    }
  }

  function selectBlock(id) {
    if (state.mode !== 'edit') return;
    if (!getBlock(id)) return;
    var prev = state.selectedId;
    state.selectedId = id;
    if (prev && prev !== id) {
      var p = blockEl(prev);
      if (p) p.classList.remove('selected');
    }
    var el = blockEl(id);
    if (el) el.classList.add('selected');
    updateDock();
    if (el) ensureBlockVisible(el);
  }

  function deselectBlock() {
    if (!state.selectedId) return;
    var prev = blockEl(state.selectedId);
    if (prev) prev.classList.remove('selected');
    state.selectedId = null;
    updateDock();
  }

  function afterBlockMetaChange() {
    renderBlocks();
    updateDock();
    scheduleSave();
    updateUndoButtons();
  }

  function canMoveForward(block) {
    var blocks = state.current.blocks;
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i] !== block && (blocks[i].z || 0) > (block.z || 0)) return true;
    }
    return false;
  }
  function canMoveBackward(block) {
    var blocks = state.current.blocks;
    for (var i = 0; i < blocks.length; i++) {
      if (blocks[i] !== block && (blocks[i].z || 0) < (block.z || 0)) return true;
    }
    return false;
  }
  function moveForward(block) {
    var blocks = state.current.blocks;
    var next = null;
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b === block) continue;
      if ((b.z || 0) > (block.z || 0) && (!next || (b.z || 0) < (next.z || 0))) next = b;
    }
    if (!next) return false;
    var t = block.z; block.z = next.z; next.z = t;
    return true;
  }
  function moveBackward(block) {
    var blocks = state.current.blocks;
    var prev = null;
    for (var i = 0; i < blocks.length; i++) {
      var b = blocks[i];
      if (b === block) continue;
      if ((b.z || 0) < (block.z || 0) && (!prev || (b.z || 0) > (prev.z || 0))) prev = b;
    }
    if (!prev) return false;
    var t = block.z; block.z = prev.z; prev.z = t;
    return true;
  }

  function duplicateBlock(block) {
    pushUndo();
    var copy = cloneBlock(block);
    copy.id = genId('b');
    copy.z = nextZ();
    copy.x = clamp((block.x || 0) + 14, 3, Math.max(3, CANVAS_W - (block.w || 100) - 3));
    copy.y = (block.y || 0) + 14;
    if (copy.type === 'checklist') {
      copy.items = (copy.items || []).map(function (it) { return { id: genId('i'), text: it.text, done: it.done }; });
    }
    state.current.blocks.push(copy);
    ensureCanvasFits(copy);
    state.selectedId = copy.id;
    renderBlocks();
    updateDock();
    scheduleSave();
    updateUndoButtons();
    toast('복제했어요');
  }

  function deleteBlock(block) {
    pushUndo();
    state.current.blocks = state.current.blocks.filter(function (b) { return b.id !== block.id; });
    if (state.selectedId === block.id) state.selectedId = null;
    renderBlocks();
    updateDock();
    scheduleSave();
    updateUndoButtons();
  }

  function handleSelectAction(act, btn) {
    var block = getBlock(state.selectedId);
    if (!block) return;
    var r = state.current;

    if (act === 'deselect') { deselectBlock(); return; }
    if (act === 'edit') { openTextEditor(block.id); return; }
    if (act === 'items') { openChecklistEditor(block.id); return; }
    if (act === 'add-item') {
      pushUndo();
      if (!Array.isArray(block.items)) block.items = [];
      block.items.push({ id: genId('i'), text: '', done: false });
      afterBlockMetaChange();
      openChecklistEditor(block.id, { focusLast: true });
      return;
    }
    if (act === 'font-dec') {
      pushUndo();
      block.fontSize = clamp(Math.round(block.fontSize || 16) - 1, 10, 48);
      afterBlockMetaChange();
      return;
    }
    if (act === 'font-inc') {
      pushUndo();
      block.fontSize = clamp(Math.round(block.fontSize || 16) + 1, 10, 48);
      afterBlockMetaChange();
      return;
    }
    if (act === 'bold') {
      pushUndo();
      block.bold = !block.bold;
      afterBlockMetaChange();
      return;
    }
    if (act === 'bg') {
      var bg = btn.dataset.bg;
      if (BG_IDS.indexOf(bg) < 0 || block.bg === bg) return;
      pushUndo();
      block.bg = bg;
      afterBlockMetaChange();
      return;
    }
    if (act === 'front') {
      if (!canMoveForward(block)) { toast('이미 맨 앞에 있어요'); return; }
      pushUndo();
      moveForward(block);
      afterBlockMetaChange();
      return;
    }
    if (act === 'back') {
      if (!canMoveBackward(block)) { toast('이미 맨 뒤에 있어요'); return; }
      pushUndo();
      moveBackward(block);
      afterBlockMetaChange();
      return;
    }
    if (act === 'rot-left') {
      pushUndo();
      block.rotation = normRot((block.rotation || 0) - 90);
      afterBlockMetaChange();
      return;
    }
    if (act === 'rot-right') {
      pushUndo();
      block.rotation = normRot((block.rotation || 0) + 90);
      afterBlockMetaChange();
      return;
    }
    if (act === 'dup') { duplicateBlock(block); return; }
    if (act === 'del') { deleteBlock(block); return; }
    if (act === 'aspect') {
      pushUndo();
      block.aspectLocked = !(block.aspectLocked !== false);
      if (block.aspectLocked && block.naturalW) {
        block.h = Math.max(MIN_SIZES.image.h, Math.round(block.w * block.naturalH / block.naturalW));
      }
      afterBlockMetaChange();
      return;
    }
    if (act === 'replace') {
      state.replaceTargetId = block.id;
      replacePhotoInput.value = '';
      replacePhotoInput.click();
      return;
    }
  }

  function onSelectDockClick(e) {
    var btn = e.target && e.target.closest ? e.target.closest('[data-act]') : null;
    if (!btn) return;
    handleSelectAction(btn.dataset.act, btn);
  }

  function armRotUndo() {
    if (!state.rotArmed) { state.rotArmed = true; pushUndo(); }
  }
  function onSelectDockPointerDown(e) {
    if (e.target && e.target.id === 'rotSlider') armRotUndo();
  }
  function onSelectDockKeyDown(e) {
    if (!e.target || e.target.id !== 'rotSlider') return;
    var k = e.key || '';
    if (k.indexOf('Arrow') === 0 || k === 'Home' || k === 'End' || k.indexOf('Page') === 0) armRotUndo();
  }
  function onSelectDockInput(e) {
    if (!e.target || e.target.id !== 'rotSlider') return;
    var block = getBlock(state.selectedId);
    if (!block) return;
    var val = Number(e.target.value) || 0;
    block.rotation = val;
    var el = blockEl(block.id);
    if (el) el.style.transform = val ? 'rotate(' + val + 'deg)' : '';
    var deg = document.getElementById('rotDeg');
    if (deg) deg.textContent = val + '°';
  }
  function onSelectDockChange(e) {
    if (!e.target || e.target.id !== 'rotSlider') return;
    state.rotArmed = false;
    scheduleSave();
    updateUndoButtons();
  }

  function ensureCanvasFits(block) {
    if (!state.current || !block) return;
    var y = block.y || 0;
    var h = block.h || 60;
    var need = y + h + 48;
    if (need > state.current.canvasHeight) {
      setCanvasHeight(Math.ceil(need / 10) * 10);
    }
  }

  function viewportLogicalY() {
    var s = state.scale || 1;
    var top = (canvasArea.scrollTop || 0) / s;
    return Math.max(14, Math.round(top + 46));
  }

  /* ==========================================================
     11. 포인터 상호작용 (선택 · 이동 · 크기 조절 · 자동 확장)
     ========================================================== */
  function capturePointer(pointerId) {
    try { if (blocksLayer.setPointerCapture) blocksLayer.setPointerCapture(pointerId); } catch (err) {}
  }
  function releasePointer(pointerId) {
    try { if (blocksLayer.releasePointerCapture) blocksLayer.releasePointerCapture(pointerId); } catch (err) {}
  }

  function onPointerDown(e) {
    if (!state.current || state.mode !== 'edit') return;
    if (e.pointerType === 'mouse' && typeof e.button === 'number' && e.button !== 0) return;
    var t = e.target;
    var blockNode = (t && t.closest) ? t.closest('.block') : null;
    if (!blockNode) {
      if (state.selectedId) deselectBlock();
      return;
    }
    var id = blockNode.dataset.id;
    var block = getBlock(id);
    if (!block) return;

    if (t.closest('.resize-handle')) {
      if (state.selectedId !== id) selectBlock(id);
      startResize(e, block, blockNode);
      return;
    }
    if (t.closest('.cl-item')) {
      // 체크 토글은 click 핸들러에서 처리 (선택/드래그 방해 금지)
      return;
    }
    if (t.closest('.move-handle')) {
      if (state.selectedId !== id) selectBlock(id);
      startDrag(e, block, blockNode);
      return;
    }
    if (state.selectedId === id) {
      startDrag(e, block, blockNode);
      return;
    }
    // 선택되지 않은 블록: 탭하면 선택, 스크롤하면 그대로 스크롤
    state.pendingTap = { id: id, x: e.clientX, y: e.clientY, pointerId: e.pointerId, moved: false };
    capturePointer(e.pointerId);
  }

  function onPointerMove(e) {
    if (state.drag && state.drag.pointerId === e.pointerId) {
      handleDragMove(e);
      return;
    }
    var pt = state.pendingTap;
    if (pt && pt.pointerId === e.pointerId) {
      var dx = e.clientX - pt.x, dy = e.clientY - pt.y;
      if (Math.sqrt(dx * dx + dy * dy) > 8) pt.moved = true;
    }
  }

  function onPointerUp(e) {
    if (state.drag && state.drag.pointerId === e.pointerId) {
      endDrag(e, false);
      return;
    }
    var pt = state.pendingTap;
    if (pt && pt.pointerId === e.pointerId) {
      state.pendingTap = null;
      releasePointer(e.pointerId);
      if (!pt.moved) handleBlockTap(pt.id);
    }
  }

  function onPointerCancel(e) {
    if (state.drag && state.drag.pointerId === e.pointerId) {
      endDrag(e, true);
      return;
    }
    if (state.pendingTap && state.pendingTap.pointerId === e.pointerId) {
      state.pendingTap = null;
      releasePointer(e.pointerId);
    }
  }

  function handleBlockTap(id) {
    if (!state.current || state.mode !== 'edit') return;
    var block = getBlock(id);
    if (!block) return;
    var now = Date.now();
    var isDouble = state.lastTap && state.lastTap.id === id && (now - state.lastTap.t) < 360;
    if (isDouble) {
      state.lastTap = { id: null, t: 0 };
      selectBlock(id);
      if (block.type === 'text') openTextEditor(id);
      else if (block.type === 'checklist') openChecklistEditor(id);
      return;
    }
    state.lastTap = { id: id, t: now };
    selectBlock(id);
  }

  function startDrag(e, block, blockNode) {
    state.pendingTap = null;
    state.drag = {
      kind: 'move', id: block.id, pointerId: e.pointerId,
      startX: e.clientX, startY: e.clientY,
      blockX: block.x || 0, blockY: block.y || 0,
      el: blockNode, moved: false
    };
    capturePointer(e.pointerId);
  }

  function startResize(e, block, blockNode) {
    state.pendingTap = null;
    var h0 = blockNode.offsetHeight || block.h || 60;
    state.drag = {
      kind: 'resize', id: block.id, pointerId: e.pointerId,
      startX: e.clientX, startY: e.clientY,
      x0: block.x || 0, y0: block.y || 0,
      w0: block.w || 100, h0: h0,
      rot: block.rotation || 0,
      el: blockNode, moved: false
    };
    capturePointer(e.pointerId);
  }

  function autoScrollDuringDrag(e) {
    var area = canvasArea;
    if (!area.getBoundingClientRect) return;
    var r = area.getBoundingClientRect();
    if (!r.height) return;
    var edge = 64;
    if (e.clientY > r.bottom - edge) {
      area.scrollTop += Math.min(26, 6 + (e.clientY - (r.bottom - edge)) / 2);
    } else if (e.clientY < r.top + edge) {
      area.scrollTop -= Math.min(26, 6 + ((r.top + edge) - e.clientY) / 2);
    }
  }

  function handleDragMove(e) {
    var d = state.drag;
    if (!d) return;
    var block = getBlock(d.id);
    if (!block) { state.drag = null; return; }
    var s = state.scale || 1;
    var dxCss = e.clientX - d.startX;
    var dyCss = e.clientY - d.startY;
    if (!d.moved) {
      if (Math.sqrt(dxCss * dxCss + dyCss * dyCss) < 4) return;
      d.moved = true;
      pushUndo();
      if (d.kind === 'move') state.lastTap = { id: null, t: 0 };
    }
    var dx = dxCss / s, dy = dyCss / s;
    var el = d.el;

    if (d.kind === 'move') {
      var w = block.w || 100;
      var h = block.type === 'text' ? (el.offsetHeight || block.h || 40) : (block.h || 60);
      var nx = clamp(d.blockX + dx, 3, Math.max(3, CANVAS_W - w - 3));
      var ny = Math.max(0, d.blockY + dy);
      var need = ny + h + 36;
      if (need > state.current.canvasHeight) setCanvasHeight(Math.ceil((need + 90) / 10) * 10);
      block.x = round1(nx);
      block.y = round1(ny);
      el.style.left = block.x + 'px';
      el.style.top = block.y + 'px';
      autoScrollDuringDrag(e);
      return;
    }

    // 크기 조절 (회전각을 고려해 블록 로컬 축으로 환산)
    var rad = (d.rot || 0) * Math.PI / 180;
    var cos = Math.cos(rad), sin = Math.sin(rad);
    var lx = dx * cos + dy * sin;
    var ly = -dx * sin + dy * cos;
    var minS = MIN_SIZES[block.type] || { w: 60, h: 40 };
    var nw = d.w0 + lx;
    var nh = d.h0 + ly;

    if (block.type === 'text') {
      nw = clamp(nw, minS.w, CANVAS_W - 8);
      nh = d.h0;
    } else if (block.type === 'image' && block.aspectLocked !== false) {
      var k = (Math.abs(lx) >= Math.abs(ly)) ? (nw / d.w0) : (nh / d.h0);
      k = Math.max(0.05, k);
      nw = d.w0 * k; nh = d.h0 * k;
      if (nw < minS.w) { var k1 = minS.w / nw; nw *= k1; nh *= k1; }
      if (nw > CANVAS_W - 8) { var k2 = (CANVAS_W - 8) / nw; nw *= k2; nh *= k2; }
    } else {
      nw = clamp(nw, minS.w, CANVAS_W - 8);
      el.style.width = nw + 'px';
      var prevH = el.style.height;
      el.style.height = 'auto';
      var nat = el.offsetHeight || 0;
      el.style.height = prevH;
      nh = Math.max(minS.h, nh, nat);
    }

    nw = round1(nw);
    nh = round1(nh);

    // 로컬 왼쪽 위 꼭짓점을 화면에 고정
    var c0x = d.x0 + d.w0 / 2, c0y = d.y0 + d.h0 / 2;
    var tl = rotateVec(-d.w0 / 2, -d.h0 / 2, rad);
    var px = c0x + tl.x, py = c0y + tl.y;
    var nv = rotateVec(nw / 2, nh / 2, rad);
    var nx2 = px + nv.x - nw / 2;
    var ny2 = py + nv.y - nh / 2;
    if (!d.rot) {
      nx2 = clamp(nx2, 2, Math.max(2, CANVAS_W - nw - 2));
      ny2 = Math.max(0, ny2);
    }

    block.w = nw;
    block.x = round1(nx2);
    block.y = round1(ny2);
    el.style.width = nw + 'px';
    el.style.left = block.x + 'px';
    el.style.top = block.y + 'px';

    if (block.type === 'text') {
      block.h = el.offsetHeight || block.h || 40;
    } else {
      block.h = nh;
      el.style.height = nh + 'px';
    }

    var need2 = block.y + (block.type === 'text' ? (el.offsetHeight || block.h) : block.h) + 30;
    if (need2 > state.current.canvasHeight) setCanvasHeight(Math.ceil((need2 + 60) / 10) * 10);
  }

  function endDrag(e, cancelled) {
    var d = state.drag;
    state.drag = null;
    releasePointer(d.pointerId);
    var el = blockEl(d.id);
    if (d.kind === 'move') {
      if (!d.moved) {
        handleBlockTap(d.id);
        return;
      }
      scheduleSave();
      updateUndoButtons();
    } else if (d.kind === 'resize') {
      if (d.moved) {
        var block = getBlock(d.id);
        if (block && block.type === 'text' && el && el.offsetHeight) block.h = el.offsetHeight;
        scheduleSave();
        updateUndoButtons();
      }
    }
  }

  function onCanvasAreaPointerDown(e) {
    if (!state.current || state.mode !== 'edit') return;
    var t = e.target;
    if (t && t.closest && (t.closest('.block') || t.closest('button'))) return;
    if (state.selectedId) deselectBlock();
  }

  /* ==========================================================
     12. 블록 추가: 텍스트 · 재료 체크 · 사진
     ========================================================== */
  function addTextBlock() {
    var r = state.current;
    if (!r) return;
    pushUndo();
    var off = (state.addCounter++ % 4) * 12;
    var block = {
      id: genId('b'), type: 'text',
      x: clamp(22 + off, 6, 120), y: viewportLogicalY() + off,
      w: 240, h: 44, rotation: 0, z: nextZ(),
      text: '새 메모', fontSize: 16, bold: false, bg: 'cream'
    };
    r.blocks.push(block);
    ensureCanvasFits(block);
    renderBlocks();
    selectBlock(block.id);
    scheduleSave();
    updateUndoButtons();
    openTextEditor(block.id, { fresh: true });
  }

  function addChecklistBlock() {
    var r = state.current;
    if (!r) return;
    pushUndo();
    var off = (state.addCounter++ % 4) * 12;
    var block = {
      id: genId('b'), type: 'checklist',
      x: clamp(28 + off, 6, 100), y: viewportLogicalY() + off,
      w: 190, h: 110, rotation: 0, z: nextZ(),
      title: '재료',
      items: [{ id: genId('i'), text: '', done: false }],
      fontSize: 14.5, bg: 'mint'
    };
    r.blocks.push(block);
    ensureCanvasFits(block);
    renderBlocks();
    selectBlock(block.id);
    scheduleSave();
    updateUndoButtons();
    openChecklistEditor(block.id, { focusLast: true });
  }

  function loadImageFromFile(file) {
    return new Promise(function (resolve, reject) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { resolve({ img: img, url: url }); };
      img.onerror = function () { try { URL.revokeObjectURL(url); } catch (e) {} reject(new Error('decode failed')); };
      img.src = url;
    });
  }

  function hasTransparency(src, w, h) {
    try {
      var probe = document.createElement('canvas');
      probe.width = 24; probe.height = 24;
      var pctx = probe.getContext('2d');
      pctx.drawImage(src, 0, 0, 24, 24);
      var data = pctx.getImageData(0, 0, 24, 24).data;
      for (var i = 3; i < data.length; i += 4) if (data[i] < 250) return true;
      return false;
    } catch (e) { return false; }
  }

  // 사진 압축: 긴 변이 1400px를 넘으면 축소 → JPEG 0.82.
  // 작은 원본(≤900KB, 1400px 이하)은 재압축 없이 그대로 보관,
  // 큰 PNG/WebP 중 투명한 사진은 PNG로 유지한다.
  function compressImage(file) {
    var useBitmap = (typeof createImageBitmap === 'function');
    var sourcePromise = useBitmap
      ? createImageBitmap(file, { imageOrientation: 'from-image' }).catch(function () { return null; })
      : Promise.resolve(null);

    return sourcePromise.then(function (bmp) {
      if (bmp) return { source: bmp, w: bmp.width, h: bmp.height, objUrl: null };
      return loadImageFromFile(file).then(function (res) {
        return { source: res.img, w: res.img.naturalWidth || res.img.width, h: res.img.naturalHeight || res.img.height, objUrl: res.url };
      });
    }).then(function (src) {
      var w = src.w, h = src.h;
      if (!w || !h) throw new Error('empty image');
      var scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(w, h));
      var outW = Math.max(1, Math.round(w * scale));
      var outH = Math.max(1, Math.round(h * scale));

      function cleanup() {
        if (src.objUrl) { try { URL.revokeObjectURL(src.objUrl); } catch (e) {} }
        if (src.source && src.source.close) { try { src.source.close(); } catch (e) {} }
      }

      // 작은 원본은 재압축 손실 없이 그대로 저장
      if (scale === 1 && file.size <= 900 * 1024) {
        return fileToDataURL(file).then(function (d) {
          cleanup();
          return { dataUrl: d, width: w, height: h };
        });
      }

      var canvas = document.createElement('canvas');
      canvas.width = outW; canvas.height = outH;
      var ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas unavailable');
      try { ctx.imageSmoothingQuality = 'high'; } catch (e) {}
      ctx.drawImage(src.source, 0, 0, outW, outH);

      var isPngLike = (file.type === 'image/png' || file.type === 'image/webp');
      var keepPng = isPngLike && hasTransparency(src.source, w, h);

      var resultPromise = keepPng
        ? Promise.resolve(canvas.toDataURL('image/png'))
        : Promise.resolve(canvas.toDataURL('image/jpeg', JPEG_QUALITY));

      return resultPromise.then(function (dataUrl) {
        cleanup();
        return { dataUrl: dataUrl, width: outW, height: outH };
      });
    });
  }

  function addImageBlock(img) {
    var r = state.current;
    if (!r) return null;
    pushUndo();
    var maxW = Math.min(270, CANVAS_W - 36);
    var w = maxW;
    var h = Math.round(w * img.height / img.width);
    if (h > 380) { h = 380; w = Math.round(h * img.width / img.height); }
    var off = (state.addCounter++ % 4) * 12;
    var x = clamp(Math.round((CANVAS_W - w) / 2) + off - 18, 6, Math.max(6, CANVAS_W - w - 6));
    var y = viewportLogicalY() + off;
    var block = {
      id: genId('b'), type: 'image',
      x: x, y: y, w: w, h: h, rotation: 0, z: nextZ(),
      src: img.dataUrl, naturalW: img.width, naturalH: img.height, aspectLocked: true
    };
    r.blocks.push(block);
    ensureCanvasFits(block);
    renderBlocks();
    selectBlock(block.id);
    scheduleSave();
    updateUndoButtons();
    return block;
  }

  function addPhotosFromFiles(files) {
    if (!state.current || state.mode !== 'edit') return Promise.resolve();
    var imgs = files.filter(function (f) { return !f.type || f.type.indexOf('image/') === 0; });
    if (!imgs.length) { toast('사진 파일만 추가할 수 있어요'); return Promise.resolve(); }
    toast('사진을 준비하는 중…', { duration: 1300 });
    var chain = Promise.resolve();
    var added = 0, failed = 0;
    imgs.forEach(function (f) {
      chain = chain.then(function () {
        if (!state.current) return null;
        return compressImage(f).then(function (img) {
          if (!state.current) return;
          addImageBlock(img);
          added++;
        }).catch(function () { failed++; });
      });
    });
    return chain.then(function () {
      if (added) toast(added + '장의 사진을 추가했어요');
      if (failed) toast(failed + '장은 불러오지 못했어요');
    });
  }

  function onPhotoInputChange() {
    var files = photoInput.files ? Array.prototype.slice.call(photoInput.files) : [];
    photoInput.value = '';
    if (!files.length) return;
    addPhotosFromFiles(files);
  }

  function onReplacePhotoChange() {
    var file = replacePhotoInput.files && replacePhotoInput.files[0];
    replacePhotoInput.value = '';
    var id = state.replaceTargetId;
    state.replaceTargetId = null;
    if (!file || !id) return;
    var block = getBlock(id);
    if (!block || block.type !== 'image') return;
    if (file.type && file.type.indexOf('image/') !== 0) { toast('사진 파일만 사용할 수 있어요'); return; }
    toast('사진을 준비하는 중…', { duration: 1300 });
    compressImage(file).then(function (img) {
      var cur = getBlock(id);
      if (!cur) return;
      pushUndo();
      cur.src = img.dataUrl;
      cur.naturalW = img.width;
      cur.naturalH = img.height;
      if (cur.aspectLocked !== false) cur.h = Math.max(MIN_SIZES.image.h, Math.round(cur.w * img.height / img.width));
      renderBlocks();
      updateDock();
      scheduleSave();
      updateUndoButtons();
      toast('사진을 교체했어요');
    }).catch(function () { toast('사진을 불러오지 못했어요'); });
  }

  function onBlocksClick(e) {
    if (!state.current) return;
    var t = e.target;
    var itemBtn = (t && t.closest) ? t.closest('.cl-item') : null;
    if (itemBtn) {
      var blockNode = itemBtn.closest('.block');
      var block = blockNode ? getBlock(blockNode.dataset.id) : null;
      if (!block) return;
      var items = block.items || [];
      var item = null;
      for (var i = 0; i < items.length; i++) if (items[i].id === itemBtn.dataset.item) { item = items[i]; break; }
      if (!item) return;
      pushUndo();
      item.done = !item.done;
      refreshBlock(block);
      scheduleSave();
      updateUndoButtons();
      return;
    }
    if (state.mode === 'view') {
      var imgEl = (t && t.closest) ? t.closest('.block-image') : null;
      if (imgEl) {
        var b2 = getBlock(imgEl.dataset.id);
        if (b2) openLightbox(b2.src);
      }
    }
  }

  /* ==========================================================
     13. 텍스트 편집 시트 · 재료 체크 편집 시트
     ========================================================== */
  function bgOptionHtml(bg, on) {
    var bubbleStyle;
    if (bg.id === 'none') bubbleStyle = '';
    else bubbleStyle = ' style="background:' + bg.color + ';"';
    return '<button type="button" class="bg-option' + (on ? ' on' : '') + '" data-bg="' + bg.id + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
      '<span class="swatch-bubble" data-bg="' + bg.id + '"' + bubbleStyle + '>' + (on ? '✓' : '') + '</span>' + bg.label + '</button>';
  }

  function openTextEditor(id, opts) {
    opts = opts || {};
    var block = getBlock(id);
    if (!block || block.type !== 'text') return;
    var undoPushed = false;

    openModal({
      variant: 'sheet',
      className: 'sheet-text',
      title: '텍스트 편집',
      build: function (panel, api) {
        function ensureUndo() { if (!undoPushed) { undoPushed = true; pushUndo(); } }

        panel.innerHTML =
          '<div class="sheet-grip"></div>' +
          '<div class="sheet-head">' +
            '<h2 class="sheet-title">텍스트 편집</h2>' +
            '<button type="button" class="icon-btn" data-close aria-label="닫기">✕</button>' +
          '</div>' +
          '<div class="sheet-body">' +
            '<label class="field">' +
              '<span class="field-label">내용</span>' +
              '<textarea id="teText" class="input" rows="3" placeholder="레시피 메모를 입력하세요"></textarea>' +
            '</label>' +
            '<div class="field">' +
              '<span class="field-label">글자 스타일</span>' +
              '<div class="chip-wrap">' +
                '<button type="button" class="chip-btn" id="teMinus" aria-label="글자 작게">가−</button>' +
                '<span class="chip-btn on" id="teSize" style="pointer-events:none;min-width:60px;">' + Math.round(block.fontSize || 16) + 'px</span>' +
                '<button type="button" class="chip-btn" id="tePlus" aria-label="글자 크게">가＋</button>' +
                '<button type="button" class="chip-btn' + (block.bold ? ' on' : '') + '" id="teBold" aria-pressed="' + (block.bold ? 'true' : 'false') + '">가 굵게</button>' +
              '</div>' +
            '</div>' +
            '<div class="field">' +
              '<span class="field-label">배경색</span>' +
              '<div class="chip-wrap" id="teBgs">' + TEXT_BGS.map(function (bg) { return bgOptionHtml(bg, block.bg === bg.id); }).join('') + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="sheet-foot"><button type="button" class="btn btn-primary btn-block" data-close>완료</button></div>';

        var ta = panel.querySelector('#teText');
        var sizeEl = panel.querySelector('#teSize');
        var boldBtn = panel.querySelector('#teBold');
        var bgsEl = panel.querySelector('#teBgs');

        function autoGrow() {
          ta.style.height = 'auto';
          var sh = ta.scrollHeight || 0;
          ta.style.height = Math.max(96, Math.min(240, sh)) + 'px';
        }

        ta.value = block.text || '';
        autoGrow();

        panel.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', api.close); });

        ta.addEventListener('input', function () {
          ensureUndo();
          block.text = ta.value;
          refreshBlock(block);
          scheduleSave();
          updateUndoButtons();
          autoGrow();
        });

        panel.querySelector('#teMinus').addEventListener('click', function () {
          ensureUndo();
          block.fontSize = clamp(Math.round(block.fontSize || 16) - 1, 10, 48);
          sizeEl.textContent = Math.round(block.fontSize) + 'px';
          refreshBlock(block);
          scheduleSave();
          updateUndoButtons();
        });
        panel.querySelector('#tePlus').addEventListener('click', function () {
          ensureUndo();
          block.fontSize = clamp(Math.round(block.fontSize || 16) + 1, 10, 48);
          sizeEl.textContent = Math.round(block.fontSize) + 'px';
          refreshBlock(block);
          scheduleSave();
          updateUndoButtons();
        });
        boldBtn.addEventListener('click', function () {
          ensureUndo();
          block.bold = !block.bold;
          boldBtn.classList.toggle('on', !!block.bold);
          boldBtn.setAttribute('aria-pressed', block.bold ? 'true' : 'false');
          refreshBlock(block);
          scheduleSave();
          updateUndoButtons();
        });
        bgsEl.addEventListener('click', function (e) {
          var btn = e.target && e.target.closest ? e.target.closest('[data-bg]') : null;
          if (!btn) return;
          var bg = btn.dataset.bg;
          if (block.bg === bg) return;
          ensureUndo();
          block.bg = bg;
          bgsEl.innerHTML = TEXT_BGS.map(function (b) { return bgOptionHtml(b, block.bg === b.id); }).join('');
          refreshBlock(block);
          scheduleSave();
          updateUndoButtons();
        });

        setTimeout(function () {
          try {
            ta.focus();
            if (opts.fresh) ta.setSelectionRange(0, ta.value.length);
            else ta.setSelectionRange(ta.value.length, ta.value.length);
            autoGrow();
          } catch (e) {}
        }, 80);
      }
    });
  }

  function finalizeChecklist(block) {
    if (!state.current || !getBlock(block.id)) return;
    if (!Array.isArray(block.items)) block.items = [];
    var prevCount = block.items.length;
    block.items = block.items.filter(function (it) { return String(it.text || '').trim() !== ''; });
    if (!block.items.length) {
      pushUndo();
      state.current.blocks = state.current.blocks.filter(function (b) { return b.id !== block.id; });
      if (state.selectedId === block.id) state.selectedId = null;
      renderBlocks();
      updateDock();
      scheduleSave();
      updateUndoButtons();
      return;
    }
    if (block.items.length !== prevCount) {
      fitChecklistHeight(block);
      scheduleSave();
      updateUndoButtons();
    }
    refreshBlock(block);
    fitChecklistHeight(block);
    updateDock();
  }

  function openChecklistEditor(id, opts) {
    opts = opts || {};
    var block = getBlock(id);
    if (!block || block.type !== 'checklist') return;
    if (!Array.isArray(block.items)) block.items = [];
    var undoPushed = false;

    openModal({
      variant: 'sheet',
      className: 'sheet-checklist',
      title: '재료 체크 편집',
      onClose: function () { finalizeChecklist(block); },
      build: function (panel, api) {
        function ensureUndo() { if (!undoPushed) { undoPushed = true; pushUndo(); } }

        panel.innerHTML =
          '<div class="sheet-grip"></div>' +
          '<div class="sheet-head">' +
            '<h2 class="sheet-title">재료 체크 편집</h2>' +
            '<button type="button" class="icon-btn" data-close aria-label="닫기">✕</button>' +
          '</div>' +
          '<div class="sheet-body">' +
            '<label class="field"><span class="field-label">제목</span>' +
              '<input id="ceTitle" class="input" type="text" maxlength="30" placeholder="예: 재료" value="' + escAttr(block.title || '재료') + '">' +
            '</label>' +
            '<div class="field">' +
              '<span class="field-label">항목 <span id="ceCount" class="cl-count"></span></span>' +
              '<div id="ceItems" style="display:flex;flex-direction:column;gap:8px;"></div>' +
              '<button type="button" class="btn btn-ghost btn-block" id="ceAdd">＋ 항목 추가</button>' +
            '</div>' +
          '</div>' +
          '<div class="sheet-foot"><button type="button" class="btn btn-primary btn-block" data-close>완료</button></div>';

        var ceTitle = panel.querySelector('#ceTitle');
        var ceItems = panel.querySelector('#ceItems');
        var ceCount = panel.querySelector('#ceCount');

        function renderItems() {
          var h = '';
          block.items.forEach(function (it, i) {
            h += '<div class="chip-edit-row" data-iid="' + escAttr(it.id) + '">' +
              '<input class="input" type="text" maxlength="80" placeholder="예: 간장 1큰술" aria-label="항목 ' + (i + 1) + '" value="' + escAttr(it.text || '') + '">' +
              '<button type="button" class="cl-remove" data-remove="' + escAttr(it.id) + '" aria-label="항목 삭제">✕</button>' +
            '</div>';
          });
          if (!block.items.length) h = '<p class="hint">항목이 없어요. 아래 버튼으로 추가해 보세요.</p>';
          ceItems.innerHTML = h;
          ceCount.textContent = block.items.length + '개';
        }
        renderItems();

        panel.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', api.close); });

        ceTitle.addEventListener('input', function () {
          ensureUndo();
          block.title = ceTitle.value || '재료';
          refreshBlock(block);
          fitChecklistHeight(block);
          scheduleSave();
          updateUndoButtons();
        });

        ceItems.addEventListener('input', function (e) {
          var row = e.target && e.target.closest ? e.target.closest('.chip-edit-row') : null;
          if (!row) return;
          var item = null;
          for (var i = 0; i < block.items.length; i++) if (block.items[i].id === row.dataset.iid) { item = block.items[i]; break; }
          if (!item) return;
          ensureUndo();
          item.text = e.target.value;
          refreshBlock(block);
          fitChecklistHeight(block);
          scheduleSave();
          updateUndoButtons();
        });

        ceItems.addEventListener('click', function (e) {
          var rm = e.target && e.target.closest ? e.target.closest('[data-remove]') : null;
          if (!rm) return;
          ensureUndo();
          block.items = block.items.filter(function (it) { return it.id !== rm.dataset.remove; });
          renderItems();
          refreshBlock(block);
          fitChecklistHeight(block);
          scheduleSave();
          updateUndoButtons();
        });

        panel.querySelector('#ceAdd').addEventListener('click', function () {
          ensureUndo();
          block.items.push({ id: genId('i'), text: '', done: false });
          renderItems();
          refreshBlock(block);
          fitChecklistHeight(block);
          scheduleSave();
          updateUndoButtons();
          var inputs = ceItems.querySelectorAll('input');
          var last = inputs[inputs.length - 1];
          if (last) last.focus();
        });

        if (opts.focusLast) {
          setTimeout(function () {
            var inputs = ceItems.querySelectorAll('input');
            var last = inputs[inputs.length - 1];
            if (last) last.focus();
          }, 90);
        }
      }
    });
  }

  /* ==========================================================
     14. 레시피 정보 시트
     ========================================================== */
  function openInfoModal() {
    var r = state.current;
    if (!r) return;
    var armed = {};

    openModal({
      variant: 'sheet',
      className: 'sheet-info',
      title: '레시피 정보',
      build: function (panel, api) {
        var catHtml = CATEGORIES.map(function (c) {
          return '<button type="button" class="chip' + (r.category === c ? ' active' : '') + '" data-cat="' + escAttr(c) + '" aria-pressed="' + (r.category === c ? 'true' : 'false') + '">' + esc(c) + '</button>';
        }).join('');
        var starHtml = '';
        for (var n = 1; n <= 5; n++) {
          starHtml += '<button type="button" class="star-btn' + (n <= (r.rating || 0) ? ' on' : '') + '" data-star="' + n + '" aria-label="별점 ' + n + '점">' + SVG_STAR + '</button>';
        }
        var paperHtml = PAPER_STYLES.map(function (p) {
          var on = (r.canvasBg || 'dots') === p.id;
          return '<button type="button" class="paper-option' + (on ? ' on' : '') + '" data-paper="' + p.id + '" aria-pressed="' + (on ? 'true' : 'false') + '">' +
            '<span class="paper-prev prev-' + p.id + '"></span>' + p.label + '</button>';
        }).join('');

        panel.innerHTML =
          '<div class="sheet-grip"></div>' +
          '<div class="sheet-head">' +
            '<h2 class="sheet-title">레시피 정보</h2>' +
            '<button type="button" class="icon-btn" data-close aria-label="닫기">✕</button>' +
          '</div>' +
          '<div class="sheet-body">' +
            '<section class="section-card">' +
              '<h3 class="section-title">분류</h3>' +
              '<div class="chips-sm" id="infoCat">' + catHtml + '</div>' +
              '<div class="field">' +
                '<span class="field-label">별점 (같은 별을 다시 누르면 지워져요)</span>' +
                '<div class="stars-pick" id="infoStars">' + starHtml + '</div>' +
              '</div>' +
            '</section>' +
            '<section class="section-card">' +
              '<h3 class="section-title">요약 정보</h3>' +
              '<div class="field-row">' +
                '<label class="field"><span class="field-label">인원</span><input class="input" id="infoServings" type="text" maxlength="20" placeholder="예: 2인분" value="' + escAttr(r.servings || '') + '"></label>' +
                '<label class="field"><span class="field-label">조리 시간</span><input class="input" id="infoCook" type="text" maxlength="20" placeholder="예: 20분" value="' + escAttr(r.cookTime || '') + '"></label>' +
              '</div>' +
              '<label class="field"><span class="field-label">태그 (쉼표로 구분)</span><input class="input" id="infoTags" type="text" maxlength="80" placeholder="예: 매콤, 간단, 저녁" value="' + escAttr((r.tags || []).join(', ')) + '"></label>' +
            '</section>' +
            '<section class="section-card">' +
              '<h3 class="section-title">캔버스 종이</h3>' +
              '<div class="paper-options" id="infoPaper">' + paperHtml + '</div>' +
              '<p class="hint">캔버스 높이는 편집 화면 아래의 <b>＋ 아래 공간 늘리기</b> 버튼으로도 늘릴 수 있어요.</p>' +
            '</section>' +
            '<section class="section-card">' +
              '<h3 class="section-title">관리</h3>' +
              '<button type="button" class="btn btn-ghost btn-block" id="infoDelete" style="color:var(--danger-ink);border-color:#EBC5BF;">이 레시피 삭제</button>' +
            '</section>' +
          '</div>' +
          '<div class="sheet-foot"><button type="button" class="btn btn-primary btn-block" data-close>완료</button></div>';

        panel.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', api.close); });

        panel.querySelector('#infoCat').addEventListener('click', function (e) {
          var b = e.target && e.target.closest ? e.target.closest('[data-cat]') : null;
          if (!b) return;
          var c = b.dataset.cat;
          if (r.category === c) return;
          pushUndo();
          r.category = c;
          var all = panel.querySelectorAll('#infoCat .chip');
          for (var i = 0; i < all.length; i++) {
            var on = all[i].dataset.cat === c;
            all[i].className = 'chip' + (on ? ' active' : '');
            all[i].setAttribute('aria-pressed', on ? 'true' : 'false');
          }
          scheduleSave();
          updateUndoButtons();
        });

        panel.querySelector('#infoStars').addEventListener('click', function (e) {
          var b = e.target && e.target.closest ? e.target.closest('[data-star]') : null;
          if (!b) return;
          var n = Number(b.dataset.star) || 0;
          pushUndo();
          r.rating = (r.rating === n) ? 0 : n;
          var all = panel.querySelectorAll('#infoStars .star-btn');
          for (var i = 0; i < all.length; i++) {
            var starN = Number(all[i].dataset.star) || 0;
            all[i].className = 'star-btn' + (starN <= (r.rating || 0) ? ' on' : '');
          }
          scheduleSave();
          updateUndoButtons();
        });

        function bindField(input, key, setter) {
          input.addEventListener('focus', function () { armed[key] = false; });
          input.addEventListener('blur', function () { armed[key] = false; });
          input.addEventListener('input', function () {
            if (!armed[key]) { armed[key] = true; pushUndo(); }
            setter(input.value);
            scheduleSave();
          });
        }
        bindField(panel.querySelector('#infoServings'), 'servings', function (v) { r.servings = v.slice(0, 30); });
        bindField(panel.querySelector('#infoCook'), 'cook', function (v) { r.cookTime = v.slice(0, 30); });
        bindField(panel.querySelector('#infoTags'), 'tags', function (v) {
          r.tags = v.split(',').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 12);
        });

        panel.querySelector('#infoPaper').addEventListener('click', function (e) {
          var b = e.target && e.target.closest ? e.target.closest('[data-paper]') : null;
          if (!b) return;
          var p = b.dataset.paper;
          if (r.canvasBg === p) return;
          pushUndo();
          r.canvasBg = p;
          stage.className = 'stage bg-' + p;
          var all = panel.querySelectorAll('#infoPaper .paper-option');
          for (var i = 0; i < all.length; i++) {
            var on = all[i].dataset.paper === p;
            all[i].className = 'paper-option' + (on ? ' on' : '');
            all[i].setAttribute('aria-pressed', on ? 'true' : 'false');
          }
          scheduleSave();
          updateUndoButtons();
        });

        panel.querySelector('#infoDelete').addEventListener('click', function () {
          handleDeleteRecipe();
        });
      }
    });
  }

  function handleDeleteRecipe() {
    var r = state.current;
    if (!r) return;
    var title = r.title || '제목 없음';
    showConfirm({
      title: '레시피를 삭제할까요?',
      message: "'" + title + "' 레시피가 영구히 삭제돼요.\n이 작업은 되돌릴 수 없어요.",
      confirmText: '삭제',
      cancelText: '취소',
      danger: true
    }).then(function (ok) {
      if (!ok) return;
      var id = r.id;
      var existed = state.recipes.some(function (x) { return x.id === id; });
      if (state.saveTimer) { clearTimeout(state.saveTimer); state.saveTimer = null; }
      state.current = null;
      state.dirty = false;
      if (!existed) {
        returnHomeAfterDelete();
        toast('레시피를 삭제했어요');
        return;
      }
      return Store.remove(id).then(function () {
        state.recipes = state.recipes.filter(function (x) { return x.id !== id; });
        returnHomeAfterDelete();
        toast('레시피를 삭제했어요');
      }).catch(function () {
        state.current = r;
        toast('삭제하지 못했어요. 다시 시도해 주세요.');
      });
    });
  }

  /* ==========================================================
     15. 설정 & 백업 모달
     ========================================================== */
  function isStandalone() {
    try {
      if (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) return true;
    } catch (e) {}
    return navigator.standalone === true;
  }

  function canShareBackup() {
    try {
      return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' &&
        typeof File === 'function' && navigator.canShare({ files: [new File(['{}'], 'a.json', { type: 'application/json' })] });
    } catch (e) { return false; }
  }

  function renderInstallBox(el) {
    if (!el) return;
    var parts = [];
    if (isStandalone()) {
      parts.push('<p class="hint">✅ 지금 <b>홈 화면 앱</b>으로 실행 중이에요. 앱처럼 전체 화면으로 열려요.</p>');
    } else if (state.deferredPrompt) {
      parts.push('<button type="button" class="btn btn-primary btn-block" id="btnInstallApp">📲 지금 앱으로 설치하기</button>');
      parts.push('<p class="hint">버튼을 누르면 Chrome 설치 창이 열려요.</p>');
    } else {
      parts.push('<ol class="install-steps">' +
        '<li>Chrome에서 이 페이지를 열어요.</li>' +
        '<li>오른쪽 위 <b>⋮</b> 메뉴를 눌러요.</li>' +
        '<li><b>홈 화면에 추가</b> → <b>설치</b>를 선택해요.</li>' +
        '<li>홈 화면에 생긴 <b>레시피노트</b> 아이콘으로 열면 전체 화면 앱처럼 써요.</li>' +
        '</ol>');
      parts.push('<p class="hint">설치 메뉴는 <b>HTTPS</b> 주소(GitHub Pages 등)에서만 나타나요. 이미 설치했다면 Chrome 메뉴의 <b>앱 설치</b>를 눌러도 돼요.</p>');
    }
    el.innerHTML = parts.join('');
    var b = el.querySelector('#btnInstallApp');
    if (b) {
      b.addEventListener('click', function () {
        var ev = state.deferredPrompt;
        if (!ev) return;
        state.deferredPrompt = null;
        try {
          ev.prompt();
          if (ev.userChoice && ev.userChoice.then) {
            ev.userChoice.then(function (res) {
              if (res && res.outcome === 'accepted') toast('설치를 시작했어요');
              renderInstallBox(el);
            }).catch(function () { renderInstallBox(el); });
          } else {
            renderInstallBox(el);
          }
        } catch (e) { renderInstallBox(el); }
      });
    }
  }

  async function buildBackup() {
    try {
      var recipes = await Store.getAll();
      var payload = { app: 'recipe-canvas-pwa', appName: '나의 레시피 노트', version: 1, exportedAt: new Date().toISOString(), recipes: recipes };
      var blob = new Blob([JSON.stringify(payload)], { type: 'application/json' });
      var d = new Date();
      var filename = '나의-레시피-노트-백업-' + d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()) + '-' + pad2(d.getHours()) + pad2(d.getMinutes()) + '.json';
      return { blob: blob, filename: filename, count: recipes.length };
    } catch (e) {
      toast('백업 파일을 만들지 못했어요');
      return null;
    }
  }

  async function applyImport(list, mode) {
    try {
      var added = 0, updated = 0, total = 0;
      var i;
      if (mode === 'replace') {
        await Store.clear();
        var seen = {};
        for (i = 0; i < list.length; i++) {
          if (seen[list[i].id]) continue;
          seen[list[i].id] = true;
          await Store.put(list[i]);
          total++;
        }
      } else {
        var cur = await Store.getAll();
        var map = {};
        for (i = 0; i < cur.length; i++) map[cur[i].id] = cur[i];
        for (i = 0; i < list.length; i++) {
          var r = list[i];
          var ex = map[r.id];
          if (!ex) { await Store.put(r); map[r.id] = r; added++; }
          else if (String(r.updatedAt || '') > String(ex.updatedAt || '')) { await Store.put(r); map[r.id] = r; updated++; }
        }
        total = added + updated;
      }
      state.recipes = await Store.getAll();
      refreshHome();
      return { added: added, updated: updated, total: total, mode: mode };
    } catch (e) {
      toast('불러오지 못했어요. 저장 공간을 확인해 주세요.');
      return null;
    }
  }

  function renderImportChoice(list, importArea, closeSettings) {
    importArea.innerHTML = '<div class="import-box">' +
      '<p><b>백업에서 레시피 ' + list.length + '개</b>를 찾았어요.<br>지금 이 기기에는 <b>' + state.recipes.length + '개</b>가 있어요. 어떻게 불러올까요?</p>' +
      '<button type="button" class="btn btn-primary btn-block" id="impMerge">합치기 — 기존 유지 + 백업 추가</button>' +
      '<button type="button" class="btn btn-ghost btn-block" id="impReplace" style="color:var(--danger-ink);border-color:#EBC5BF;">통째로 교체 — 모두 덮어쓰기</button>' +
      '<button type="button" class="btn btn-text btn-block" id="impCancel">취소</button>' +
    '</div>';

    importArea.querySelector('#impCancel').addEventListener('click', function () { importArea.innerHTML = ''; });

    importArea.querySelector('#impMerge').addEventListener('click', function () {
      showConfirm({
        title: '백업과 합칠까요?',
        message: '기존 레시피는 그대로 두고, 백업의 레시피 ' + list.length + '개를 더해요.\n같은 레시피(ID)는 더 최근에 수정된 쪽을 남겨요.',
        confirmText: '합치기',
        cancelText: '취소'
      }).then(function (ok) {
        if (!ok) return;
        return applyImport(list, 'merge').then(function (res) {
          if (!res) return;
          if (closeSettings) closeSettings();
          if (res.added === 0 && res.updated === 0) toast('새로 추가할 레시피가 없어요 (이미 최신이에요)');
          else toast('레시피 ' + res.added + '개 추가, ' + res.updated + '개 업데이트했어요');
        });
      });
    });

    importArea.querySelector('#impReplace').addEventListener('click', function () {
      showConfirm({
        title: '통째로 교체할까요?',
        danger: true,
        message: '이 기기의 레시피 ' + state.recipes.length + '개가 모두 사라지고,\n백업의 레시피 ' + list.length + '개로 바뀌어요.\n이 작업은 되돌릴 수 없어요.',
        confirmText: '교체하기',
        cancelText: '취소'
      }).then(function (ok) {
        if (!ok) return;
        return applyImport(list, 'replace').then(function (res) {
          if (!res) return;
          if (closeSettings) closeSettings();
          toast('백업의 레시피 ' + res.total + '개로 교체했어요');
        });
      });
    });
  }

  function openSettingsModal() {
    var closeSettings = null;
    openModal({
      variant: 'sheet',
      className: 'sheet-settings',
      title: '설정 및 백업',
      build: function (panel, api) {
        closeSettings = api.close;
        panel.innerHTML =
          '<div class="sheet-grip"></div>' +
          '<div class="sheet-head">' +
            '<h2 class="sheet-title">설정 및 백업</h2>' +
            '<button type="button" class="icon-btn" data-close aria-label="닫기">✕</button>' +
          '</div>' +
          '<div class="sheet-body">' +
            '<section class="section-card">' +
              '<h3 class="section-title">💾 백업 & 복원</h3>' +
              '<p class="hint">레시피와 사진이 모두 들어 있는 <b>JSON 파일</b>로 저장해요. 기기를 바꾸거나 앱 데이터를 지우기 전에 꼭 백업해 두세요.</p>' +
              '<button type="button" class="btn btn-primary btn-block" id="btnExport">⬇ 내보내기 (백업 파일 저장)</button>' +
              '<button type="button" class="btn btn-soft btn-block" id="btnShare" hidden>📤 공유로 백업 저장</button>' +
              '<button type="button" class="btn btn-ghost btn-block" id="btnImport">⬆ 불러오기 (백업 파일 선택)</button>' +
              '<input type="file" id="importFile" accept="application/json,.json" hidden>' +
              '<div id="importArea"></div>' +
            '</section>' +
            '<section class="section-card">' +
              '<h3 class="section-title">📲 홈 화면에 앱으로 설치 (Android)</h3>' +
              '<div id="installBox"></div>' +
            '</section>' +
            '<section class="section-card">' +
              '<h3 class="section-title">🔒 개인정보 & 저장 공간</h3>' +
              '<p class="hint">모든 레시피와 사진은 <b>이 기기의 브라우저 저장소(IndexedDB)</b>에만 저장돼요. 서버로 전송되지 않고, 로그인도 필요 없어요.</p>' +
              '<p class="usage-line" id="storageEstimate"></p>' +
            '</section>' +
            '<p class="hint" style="text-align:center;">나의 레시피 노트 · 버전 1.0</p>' +
          '</div>';

        panel.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', api.close); });

        var importArea = panel.querySelector('#importArea');
        var importFile = panel.querySelector('#importFile');
        var btnExport = panel.querySelector('#btnExport');
        var btnShare = panel.querySelector('#btnShare');
        var btnImport = panel.querySelector('#btnImport');

        renderInstallBox(panel.querySelector('#installBox'));
        if (canShareBackup()) btnShare.hidden = false;

        btnExport.addEventListener('click', function () {
          buildBackup().then(function (out) {
            if (!out) return;
            var ok = downloadBlob(out.blob, out.filename);
            toast(ok ? ('백업 파일을 저장했어요 (' + out.count + '개)') : '이 브라우저에서는 파일 저장이 지원되지 않아요');
          });
        });

        btnShare.addEventListener('click', function () {
          buildBackup().then(function (out) {
            if (!out) return;
            try {
              var file = new File([out.blob], out.filename, { type: 'application/json' });
              navigator.share({ files: [file], title: '나의 레시피 노트 백업' }).catch(function (e) {
                if (e && e.name !== 'AbortError') toast('공유하지 못했어요');
              });
            } catch (e) { toast('공유하지 못했어요'); }
          });
        });

        btnImport.addEventListener('click', function () {
          importFile.value = '';
          importFile.click();
        });

        importFile.addEventListener('change', function () {
          var f = importFile.files && importFile.files[0];
          importFile.value = '';
          if (!f) return;
          importArea.innerHTML = '';
          readFileText(f).then(function (text) {
            var data;
            try { data = JSON.parse(text); }
            catch (e) {
              importArea.innerHTML = '<p class="import-error">파일을 읽을 수 없어요. 내보내기로 저장한 JSON 백업 파일인지 확인해 주세요.</p>';
              return;
            }
            var arr = Array.isArray(data) ? data : ((data && Array.isArray(data.recipes)) ? data.recipes : null);
            if (!arr) {
              importArea.innerHTML = '<p class="import-error">올바른 백업 파일이 아니에요. (recipes 목록이 없어요)</p>';
              return;
            }
            var list = sanitizeImported(arr);
            if (!list.length) {
              importArea.innerHTML = '<p class="import-error">백업 파일에서 불러올 수 있는 레시피를 찾지 못했어요.</p>';
              return;
            }
            renderImportChoice(list, importArea, closeSettings);
          }).catch(function () {
            importArea.innerHTML = '<p class="import-error">파일을 읽지 못했어요.</p>';
          });
        });

        // 저장 공간 사용량 (가능한 경우)
        try {
          if (navigator.storage && navigator.storage.estimate) {
            navigator.storage.estimate().then(function (est) {
              var el = panel.querySelector('#storageEstimate');
              if (el && est && est.usage != null) el.textContent = '이 사이트가 쓰는 저장 공간: 약 ' + fmtBytes(est.usage);
            }).catch(function () {});
          }
        } catch (e) {}
      }
    });
  }

  /* ==========================================================
     16. 이벤트 연결
     ========================================================== */
  function onDockAdd(kind) {
    if (state.mode !== 'edit' || !state.current) return;
    if (kind === 'text') addTextBlock();
    else if (kind === 'checklist') addChecklistBlock();
    else if (kind === 'photo') {
      photoInput.value = '';
      photoInput.click();
    }
  }

  function onEmptyAction() {
    if (state.searchQuery || state.filterCategory !== '전체') {
      state.searchQuery = '';
      searchInput.value = '';
      searchClear.hidden = true;
      state.filterCategory = '전체';
      renderCategoryChips();
      renderRecipeGrid();
    }
    createNewRecipe();
  }

  function onWindowKeyDown(e) {
    if (e.key === 'Escape') {
      if (!lightbox.hidden) { closeLightbox(); return; }
      if (layerStack.length) { closeTopLayer(); return; }
    }
    if (!editorScreen.hidden && !layerStack.some(function (l) { return l.type === 'modal'; })) {
      var t = e.target;
      var typing = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable);
      if (typing) return;
      if (e.ctrlKey || e.metaKey) {
        var k = String(e.key || '').toLowerCase();
        if (k === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
        else if (k === 'y') { e.preventDefault(); redo(); }
      }
    }
  }

  function onWindowResize() {
    if (editorScreen.hidden) return;
    if (window.requestAnimationFrame) window.requestAnimationFrame(updateLayoutScale);
    else updateLayoutScale();
  }

  function bindStaticEvents() {
    // 홈
    els.btnSettings.addEventListener('click', openSettingsModal);
    searchInput.addEventListener('input', onSearchInput);
    searchClear.addEventListener('click', function () {
      searchInput.value = '';
      state.searchQuery = '';
      searchClear.hidden = true;
      renderRecipeGrid();
      try { searchInput.focus(); } catch (e) {}
    });
    categoryChips.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-cat]') : null;
      if (!b) return;
      state.filterCategory = b.dataset.cat;
      renderCategoryChips();
      renderRecipeGrid();
    });
    recipeGrid.addEventListener('click', function (e) {
      var card = e.target && e.target.closest ? e.target.closest('.recipe-card') : null;
      if (!card) return;
      openRecipeById(card.dataset.id);
    });
    els.fabNew.addEventListener('click', createNewRecipe);
    els.emptyAction.addEventListener('click', onEmptyAction);

    // 편집기
    els.btnBack.addEventListener('click', function () { flushSaveNow(); closeTopLayer(); });
    els.btnModeEdit.addEventListener('click', function () { setMode('edit'); });
    els.btnModeView.addEventListener('click', function () { setMode('view'); });
    btnUndo.addEventListener('click', undo);
    btnRedo.addEventListener('click', redo);
    els.btnInfo.addEventListener('click', openInfoModal);
    titleInput.addEventListener('focus', function () { state.titleArmed = false; });
    titleInput.addEventListener('blur', function () { state.titleArmed = false; });
    titleInput.addEventListener('input', onTitleInput);
    titleInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); titleInput.blur(); } });
    els.btnAddSpace.addEventListener('click', onAddSpace);

    createDock.addEventListener('click', function (e) {
      var b = e.target && e.target.closest ? e.target.closest('[data-add]') : null;
      if (!b) return;
      onDockAdd(b.dataset.add);
    });
    selectDock.addEventListener('click', onSelectDockClick);
    selectDock.addEventListener('pointerdown', onSelectDockPointerDown);
    selectDock.addEventListener('keydown', onSelectDockKeyDown);
    selectDock.addEventListener('input', onSelectDockInput);
    selectDock.addEventListener('change', onSelectDockChange);

    photoInput.addEventListener('change', onPhotoInputChange);
    replacePhotoInput.addEventListener('change', onReplacePhotoChange);

    canvasArea.addEventListener('pointerdown', onCanvasAreaPointerDown);
    blocksLayer.addEventListener('pointerdown', onPointerDown);
    blocksLayer.addEventListener('pointermove', onPointerMove);
    blocksLayer.addEventListener('pointerup', onPointerUp);
    blocksLayer.addEventListener('pointercancel', onPointerCancel);
    blocksLayer.addEventListener('click', onBlocksClick);

    lightbox.addEventListener('click', closeLightbox);

    window.addEventListener('resize', onWindowResize);
    window.addEventListener('keydown', onWindowKeyDown);
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushSaveNow(); });
    window.addEventListener('pagehide', flushSaveNow);
    window.addEventListener('popstate', function () {
      if (uiDepth > 0 && layerStack.length) {
        uiDepth--;
        var layer = layerStack.pop();
        if (layer.type === 'modal') layer.destroy();
        else closeEditorInternal();
      }
    });
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      state.deferredPrompt = e;
    });
    window.addEventListener('appinstalled', function () {
      state.deferredPrompt = null;
      toast('홈 화면에 앱으로 설치했어요 🎉');
    });
  }

  /* ==========================================================
     17. 초기화
     ========================================================== */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    var proto = location.protocol;
    var isLocal = (location.hostname === 'localhost' || location.hostname === '127.0.0.1');
    if (proto !== 'https:' && !isLocal) return;
    window.addEventListener('load', function () {
      try {
        navigator.serviceWorker.register('./sw.js').catch(function (err) {
          if (window.console) console.warn('[SW] 등록 실패:', err);
        });
      } catch (e) {}
    });
  }

  function init() {
    bindStaticEvents();
    registerServiceWorker();
    return Store.init().then(function () {
      return Store.getAll().catch(function () { return []; });
    }).then(function (all) {
      state.recipes = Array.isArray(all) ? all : [];
      var seeded = false;
      try { seeded = localStorage.getItem(LS_SEEDED_KEY) === '1'; } catch (e) {}
      if (!state.recipes.length && !seeded) {
        var seed = seedRecipe();
        return Store.put(seed).catch(function () {}).then(function () {
          state.recipes = [seed];
          try { localStorage.setItem(LS_SEEDED_KEY, '1'); } catch (e) {}
        });
      }
    }).then(function () {
      updateStorageBanner();
      refreshHome();
      state.loaded = true;
      try {
        if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {});
      } catch (e) {}
    }).catch(function (err) {
      // 마지막 안전망: 그래도 홈은 그려 준다
      state.recipes = state.recipes || [];
      updateStorageBanner();
      refreshHome();
      state.loaded = true;
      if (window.console) console.warn('[init]', err);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  /* 테스트/디버깅용 최소 핸들 (선택적) */
  window.__rc = {
    state: state,
    Store: Store,
    openEditor: openEditor,
    openRecipeById: openRecipeById,
    createNewRecipe: createNewRecipe,
    refreshHome: refreshHome,
    renderBlocks: renderBlocks,
    selectBlock: selectBlock,
    deselectBlock: deselectBlock,
    handleSelectAction: handleSelectAction,
    addTextBlock: addTextBlock,
    addChecklistBlock: addChecklistBlock,
    addImageBlock: addImageBlock,
    compressImage: compressImage,
    undo: undo,
    redo: redo,
    closeTopLayer: closeTopLayer,
    setMode: setMode,
    updateLayoutScale: updateLayoutScale,
    saveCurrent: saveCurrent,
    flushSaveNow: flushSaveNow
  };

})();
